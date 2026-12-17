CREATE TABLE IF NOT EXISTS system_config (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    max_master_load SMALLINT NOT NULL CHECK (max_master_load > 0)
);

INSERT INTO system_config (singleton, max_master_load)
VALUES (TRUE, 10)
ON CONFLICT (singleton) DO UPDATE
    SET max_master_load = excluded.max_master_load;

CREATE TABLE IF NOT EXISTS difficulty_levels (
    id SMALLINT PRIMARY KEY CHECK (id > 0),
    code VARCHAR(32) NOT NULL UNIQUE,
    title VARCHAR(120) NOT NULL UNIQUE,
    units SMALLINT NOT NULL CHECK (units > 0),
    sort_order SMALLINT NOT NULL UNIQUE CHECK (sort_order > 0)
);

INSERT INTO difficulty_levels (id, code, title, units, sort_order)
VALUES
    (1, 'standard_mkd', 'Стандартное подключение в МКД', 1, 1),
    (2, 'cable_router', 'Прокладка кабеля и настройка роутера', 2, 2),
    (3, 'riser_mount', 'Сложный монтаж через слаботочные стояки', 3, 3),
    (4, 'private_gpon', 'Частный сектор / протяжка оптики (GPON)', 5, 4)
ON CONFLICT (id) DO UPDATE
    SET
        code = excluded.code,
        title = excluded.title,
        units = excluded.units,
        sort_order = excluded.sort_order;

CREATE TABLE IF NOT EXISTS masters (
    id UUID PRIMARY KEY DEFAULT uuidv7(),
    full_name VARCHAR(200) NOT NULL CHECK (btrim(full_name) <> ''),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS requests (
    id UUID PRIMARY KEY DEFAULT uuidv7(),
    master_id UUID NOT NULL REFERENCES masters (
        id
    ) ON UPDATE RESTRICT ON DELETE RESTRICT,
    difficulty_id SMALLINT NOT NULL REFERENCES difficulty_levels (
        id
    ) ON UPDATE RESTRICT ON DELETE RESTRICT,
    address VARCHAR(300) NOT NULL CHECK (btrim(address) <> ''),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Индекс для быстрого расчёта суммарной сложности по мастеру (Index-Only Scan)
CREATE INDEX IF NOT EXISTS idx_requests_master_difficulty
ON requests (master_id)
INCLUDE (difficulty_id);

CREATE OR REPLACE FUNCTION enforce_master_load_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_max_load INTEGER;
  v_new_units INTEGER;
  v_current_other_load INTEGER;
  v_projected_load INTEGER;
BEGIN
  -- Исключает гонку (write skew) при параллельных назначениях
  PERFORM 1 FROM masters WHERE id = NEW.master_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Мастер с указанным ID не найден'
      USING ERRCODE = 'foreign_key_violation',
            CONSTRAINT = 'requests_master_id_fkey';
  END IF;

  SELECT units INTO v_new_units
  FROM difficulty_levels
  WHERE id = NEW.difficulty_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Уровень сложности с указанным ID не найден'
      USING ERRCODE = 'foreign_key_violation',
            CONSTRAINT = 'requests_difficulty_id_fkey';
  END IF;

  SELECT max_master_load INTO v_max_load
  FROM system_config
  WHERE singleton = TRUE;

  v_max_load := COALESCE(v_max_load, 10);

  SELECT COALESCE(SUM(dl.units), 0)::INTEGER INTO v_current_other_load
  FROM requests AS r
  JOIN difficulty_levels AS dl ON dl.id = r.difficulty_id
  WHERE r.master_id = NEW.master_id
    AND (TG_OP = 'INSERT' OR r.id <> OLD.id);

  v_projected_load := v_current_other_load + v_new_units;

  IF v_projected_load > v_max_load THEN
    RAISE EXCEPTION 'Невозможно назначить заявку мастеру: суммарная сложность (%) превышает лимит (%)',
      v_projected_load, v_max_load
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'chk_master_max_load',
            DETAIL = json_build_object(
              'code', 'LOAD_LIMIT_EXCEEDED',
              'masterId', NEW.master_id,
              'currentLoad', v_current_other_load,
              'addedUnits', v_new_units,
              'projectedLoad', v_projected_load,
              'maxLoad', v_max_load
            )::text;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_master_load_limit ON requests;

CREATE TRIGGER trg_enforce_master_load_limit
BEFORE INSERT OR UPDATE OF master_id, difficulty_id ON requests
FOR EACH ROW
EXECUTE FUNCTION enforce_master_load_limit();
