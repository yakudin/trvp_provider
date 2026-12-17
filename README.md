# Личный кабинет менеджера интернет-провайдера

Клиент-серверное веб-приложение для распределения заявок на подключение интернета между мастерами на конечный период времени с контролем суммарной сложности.

## Стек

- **Клиент:** HTML5, CSS3, JavaScript.
- **Сервер:** Node.js v26 (TypeScript), `pnpm`.
- **БД:** PostgreSQL 18.7 (нужна версия 18 и новее), `postgres.js`.

## Структура проекта

- `sql/001_schema.sql` — схема БД, индексы, триггеры.
- `sql/002_seed_demo.sql` — тестовые данные.
- `src/` — серверная логика.
- `public/` — статические файлы.
- `tests/api.test.ts` — тесты REST API на `node:test`.
- `scripts/pg-local.sh` — скрипт запуска PostgreSQL 18.7 в `.pgdata/`.

## Быстрый запуск

### 1. Установка зависимостей

```bash
pnpm install
```

### 2. База данных PostgreSQL

**Вариант A — локальный кластер проекта (без `sudo`):**

```bash
pnpm db:start
```

Скрипт инициализирует `.pgdata/`, поднимает PostgreSQL  и создает базы `provider` и `provider_test`. 
Для остановки кластера: `pnpm db:stop`.

**Вариант B — системный PostgreSQL:**

Создайте базы `provider` и `provider_test` и передайте строку подключения через переменную окружения `DATABASE_URL` (пример в `.env.example`):

```bash
export DATABASE_URL="postgres://postgres@127.0.0.1:5432/provider"
```

### 3. Миграции, демо-данные и запуск сервера

```bash
pnpm db:migrate
pnpm db:seed
pnpm start
```

Для разработки:

```bash
pnpm dev
```

После запуска откройте в браузере: `http://127.0.0.1:3000`.

## Проверки

```bash
pnpm typecheck
pnpm test
```

## REST API

| Метод и путь | Назначение |
|---|---|
| `GET /api/config` | Лимит `maxMasterLoad` (`10`) и справочник уровней сложности (`1 / 2 / 3 / 5`) |
| `GET /api/masters` | Список мастеров с нагрузкой и назначенными заявками |
| `POST /api/masters` | Добавление мастера (`{ fullName }`) |
| `PATCH /api/masters/:id` | Редактирование ФИО мастера |
| `DELETE /api/masters/:id` | Удаление мастера (`409 Conflict`, если у него есть заявки) |
| `POST /api/requests` | Назначение новой заявки (`{ masterId, address, difficultyId }`) |
| `PATCH /api/requests/:id` | Изменение адреса, сложности или мастера заявки |
| `POST /api/requests/:id/transfer` | Перевод заявки другому мастеру (`{ targetMasterId }`) |
| `DELETE /api/requests/:id` | Удаление заявки |
