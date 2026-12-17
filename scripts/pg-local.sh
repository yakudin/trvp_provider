#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PGDATA_DIR="${PGDATA_DIR:-$PROJECT_DIR/.pgdata}"
PGHOST="${PGHOST:-127.0.0.1}"
PGPORT="${PGPORT:-5432}"
PGSOCKET_DIR="${PGSOCKET_DIR:-/tmp}"

ensure_databases() {
  for db_name in provider provider_test; do
    if ! psql -h "$PGHOST" -p "$PGPORT" -U postgres -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$db_name'" | grep -q 1; then
      psql -h "$PGHOST" -p "$PGPORT" -U postgres -d postgres -c "CREATE DATABASE $db_name;"
    fi
  done
}

case "${1:-status}" in
  start)
    if pg_isready -h "$PGHOST" -p "$PGPORT" >/dev/null 2>&1; then
      echo "PostgreSQL уже запущен на $PGHOST:$PGPORT"
      ensure_databases
      exit 0
    fi

    if [ ! -f "$PGDATA_DIR/PG_VERSION" ]; then
      echo "Инициализация локального кластера PostgreSQL в $PGDATA_DIR..."
      mkdir -p "$PGDATA_DIR"
      initdb -D "$PGDATA_DIR" --encoding=UTF8 --locale=C.UTF-8 -U postgres --auth=trust >/dev/null
    fi

    echo "Запуск PostgreSQL на $PGHOST:$PGPORT..."
    pg_ctl -D "$PGDATA_DIR" -l "$PGDATA_DIR/postgres.log" -o "-h $PGHOST -p $PGPORT -k $PGSOCKET_DIR" start
    ensure_databases
    echo "PostgreSQL готов: postgres://postgres@$PGHOST:$PGPORT/provider"
    ;;
  stop)
    if [ -f "$PGDATA_DIR/postmaster.pid" ]; then
      pg_ctl -D "$PGDATA_DIR" stop -m fast
    else
      echo "Локальный кластер в $PGDATA_DIR не запущен."
    fi
    ;;
  status)
    pg_isready -h "$PGHOST" -p "$PGPORT"
    if [ -f "$PGDATA_DIR/postmaster.pid" ]; then
      pg_ctl -D "$PGDATA_DIR" status
    fi
    ;;
  *)
    echo "Использование: $0 {start|stop|status}" >&2
    exit 1
    ;;
esac
