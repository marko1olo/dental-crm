# `@dental/api` — Backend & Clinical Core

Серверная часть DENTE CRM на **Fastify 5**, **Drizzle ORM** и **PostgreSQL 18**. Обслуживает REST/WebSocket API клиники, работу с электронной медицинской картой, сметы и кассовые расчёты в целых копейках (`*Kopecks BIGINT`), 3D КЛКТ / DICOM-конвейер, аудит, синхронизацию и голосовой/ИИ-контур.

---

## Стек

| Компонент | Версия / пакет | Назначение |
| --- | --- | --- |
| HTTP & WebSocket | `fastify` (`^5.3.3`), `@fastify/cors`, `@fastify/helmet`, `@fastify/multipart`, `@fastify/rate-limit`, `@fastify/websocket` | API-маршруты, загрузка файлов, live-события |
| ORM & Миграции | `drizzle-orm` (`^0.45.2`), `drizzle-kit` (`^0.31.10`) | Схемы БД и управление SQL-миграциями |
| Драйвер БД | `pg` (`^8.15.6`) | Пул соединений к PostgreSQL 18 (порт `5432`, локальный fallback `5438`) |
| Валидация | `zod` (`^3.24.4`) | Валидация входных payload и контрактов |
| Медиа / DICOM | `dicom-parser`, `sharp` | Разбор DICOM-исследований и обработка изображений |
| Рантайм & TS | Node.js `>=22.0.0`, `typescript` (`^5.8.3`), `tsx` | Строгая типизация и запуск в dev |

---

## База данных и миграции

- Схемы описаны в `src/db/schema/` (**105** файлов, **323** таблицы Drizzle / **324** таблицы PG18, **5 081** колонка, **49** enum).
- Активные SQL-миграции находятся в `drizzle/` (**30** актуальных `.sql`-файлов от `0000_canonical_baseline.sql` до `0347_payroll_statement_carry_over_columns.sql`, плюс `meta/` и `_archive/`; вершину очереди проверяйте `ls drizzle/*.sql | sort | tail -1`). Подробности — в [drizzle/README.md](drizzle/README.md).
- Денежные суммы и расчёты ведутся в целых копейках (`BIGINT`) через единые хелперы из `@dental/shared`.

---

## Порты и окружение

- **Dev-режим:** `http://127.0.0.1:4100` (фронтенд `@dental/web` на `http://127.0.0.1:5173` проксирует `/api` на этот порт).
- **Упакованный/инсталляторный сервис:** порт `4000` (обслуживает API и собранный SPA).
- Ключевые переменные окружения описаны в корневом [`.env.example`](../../.env.example), включая `DATABASE_URL` и `AUTH_TOKEN_SECRET` (для продакшена обязательно задавать собственные криптографически стойкие секреты, без дефолтных значений).

---

## Команды

Запуск из корня монорепозитория:

```bash
# Dev-сервер API (порт 4100)
npm run dev -w @dental/api

# Сборка TypeScript
npm run build -w @dental/api

# Применить SQL-миграции к PostgreSQL
npm run db:migrate

# Проверка типов и тесты пакета
npm run typecheck -w @dental/api
npm run test -w @dental/api
```

---

## Связанная документация

- [Корень репозитория](../../README.md)
- [Архитектура системы](../../README_ARCHITECTURE.md)
- [Документация БД и миграций](drizzle/README.md)
- [Справочник CLI](../../docs/CLI_REFERENCE.md)
