DO $$
DECLARE
  v_m1 UUID;
  v_m2 UUID;
  v_m3 UUID;
BEGIN
  IF EXISTS (SELECT 1 FROM masters) THEN
    RETURN;
  END IF;

  INSERT INTO masters (full_name) VALUES ('Соколов Алексей Владимирович') RETURNING id INTO v_m1;
  INSERT INTO masters (full_name) VALUES ('Кузнецова Марина Сергеевна') RETURNING id INTO v_m2;
  INSERT INTO masters (full_name) VALUES ('Морозов Дмитрий Игоревич') RETURNING id INTO v_m3;
  INSERT INTO masters (full_name) VALUES ('Новикова Елена Андреевна');

  -- Мастер 1: сложность 3 + 5 = 8 / 10
  INSERT INTO requests (master_id, difficulty_id, address) VALUES
    (v_m1, 3, 'ул. Профсоюзная, д. 42, кв. 18'),
    (v_m1, 4, 'СНТ Берёзка, уч. 14');

  -- Мастер 2: сложность 2 + 3 + 5 = 10 / 10
  INSERT INTO requests (master_id, difficulty_id, address) VALUES
    (v_m2, 2, 'пр-т Вернадского, д. 105, кв. 74'),
    (v_m2, 3, 'ул. Академика Волгина, д. 19, корп. 2, кв. 112'),
    (v_m2, 4, 'д. Рассказовка, ул. Луговая, д. 7');

  -- Мастер 3: сложность 1 + 3 = 4 / 10
  INSERT INTO requests (master_id, difficulty_id, address) VALUES
    (v_m3, 1, 'ул. Миклухо-Маклая, д. 28, кв. 5'),
    (v_m3, 3, 'Ленинский пр-т, д. 88, кв. 41');
END $$;
