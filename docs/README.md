# Портал документации DENTE CRM

Центральный навигатор по пользовательской, эксплуатационной и архитектурной документации монорепозитория `marko1olo/dental-crm`. Все ссылки ниже используют относительные пути репозитория и открываются на GitHub и локально.

---

## Обзор и архитектура

| Документ | Назначение |
| --- | --- |
| [README.md](../README.md) | Главная витрина проекта, обзор возможностей, скриншоты и Quickstart |
| [README_ARCHITECTURE.md](../README_ARCHITECTURE.md) | Краткая карта модулей монорепозитория, БД (`305` таблиц) и контуров |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Подробное описание архитектуры UI, API, БД, 3D КЛКТ/MPR и защиты данных |
| [00-product-architecture.md](00-product-architecture.md) | Продуктовая архитектура, роли сотрудников и клинические потоки |
| [CLINICAL_USER_MANUAL.md](CLINICAL_USER_MANUAL.md) | Клиническое руководство по работе врача с ЭМК, одонтограммой, сметами и КЛКТ |

---

## Развёртывание, CLI и пакеты

| Документ | Назначение |
| --- | --- |
| [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md) | Развёртывание локального сервера клиники, Docker/VPS и мобильных рабочих мест |
| [CLI_REFERENCE.md](CLI_REFERENCE.md) | Справочник команд CLI (`npm run dente:doctor`, `preflight`, `info`) |
| [deploy/README.md](../deploy/README.md) | Продакшен-стек облачного шлюза (`caddy`, `cloud-relay`, `booking-server`, `redis`) |
| [installer/README.md](../installer/README.md) | Установщики локальных служб для macOS (`LaunchAgent`) и Windows (`WinSW`) |
| [apps/api/README.md](../apps/api/README.md) | Бэкенд `@dental/api` (Fastify 5, Drizzle ORM, PostgreSQL 18) |
| [apps/api/drizzle/README.md](../apps/api/drizzle/README.md) | Регламент и каталог активных SQL-миграций |
| [apps/web/README.md](../apps/web/README.md) | Веб-клиент и PWA `@dental/web` (React 19, Vite 6, Cornerstone3D) |
| [apps/website/README.md](../apps/website/README.md) | Статический сайт-витрина `@dental/website` (SSG) |
| [apps/cloud-relay/README.md](../apps/cloud-relay/README.md) | WebSocket-ретранслятор `@dental/cloud-relay` |
| [packages/shared/README.md](../packages/shared/README.md) | Общие доменные схемы, типы и арифметика в целых копейках `@dental/shared` |

---

## Веб-витрина и участие в проекте

- **GitHub Pages витрина:** [`docs/index.html`](index.html)
- **Участие в разработке:** [`CONTRIBUTING.md`](../CONTRIBUTING.md)
- **Политика безопасности:** [`SECURITY.md`](../SECURITY.md)
- **Лицензирование:** [`LICENSE.md`](../LICENSE.md) (обратите внимание на расхождение с полем `license` в корневом `package.json`, указанное в разделе лицензии)

---

## Внутренние спецификации (`.agents/`)

Для разработчиков и сопровождающих систему внутренние спецификации хранятся в `.agents/`:

- [Индекс спецификаций](../.agents/INDEX.md)
- [Схема базы данных PostgreSQL 18](../.agents/DATABASE.md)
- [Команды и проверки](../.agents/COMMANDS_AND_TESTS.md)
- [Финансы и биллинг](../.agents/BILLING_AND_FINANCE.md)
- [Склад и расходники](../.agents/WAREHOUSE_AND_SUPPLY.md)
- [Жизненный цикл документов](../.agents/DOCUMENTS_LIFECYCLE.md)
- [Мобильная эргономика (Apple HIG)](../.agents/MOBILE_DESIGN_APPLE_HIG.md)
- [Одонтограмма Wheeler 2.5D](../.agents/ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md)
- [Очередь архитектурных эшелонов](../.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md)
- [Дорожная карта интернационализации и мультирегиональности (i18n/l10n)](../.agents/architecture/v2-horizon/GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md)
