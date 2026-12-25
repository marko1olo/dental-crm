# Портал документации DENTE CRM

Центральный навигатор по пользовательской, эксплуатационной и архитектурной документации монорепозитория `marko1olo/dental-crm`. Все ссылки ниже используют относительные пути репозитория и открываются на GitHub и локально.

---

## Обзор и архитектура

| Документ | Назначение |
| --- | --- |
| [README.md](../README.md) | Главная витрина проекта, обзор возможностей, актуальные скриншоты и Quickstart |
| [README_ARCHITECTURE.md](../README_ARCHITECTURE.md) | Карта модулей монорепозитория, БД (`327` `pgTable` / `49` `pgEnum` в коде, `39` SQL-миграций `0000..0356`) и OpenAPI (`1 598` ops) |
| [PROJECT.md](../PROJECT.md) | Паспорт проекта: назначение, стек, статус подсистем, машинные гейты |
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
| [apps/control-plane/package.json](../apps/control-plane/package.json) | Zero-PHI сервис лицензий, подписок и тарифов `@dental/control-plane` (`dente_control_plane`) |
| [packages/shared/README.md](../packages/shared/README.md) | Общие доменные схемы, типы и арифметика в целых копейках `@dental/shared` |

---

## Веб-витрина и участие в проекте

- **GitHub Pages витрина:** [`docs/index.html`](index.html)
- **Архив закрытых отчётов и хэндоффов:** [`docs/archive/README.md`](archive/README.md)
- **Участие в разработке:** [`CONTRIBUTING.md`](../CONTRIBUTING.md)
- **Доступность (Accessibility):** [`ACCESSIBILITY.md`](../ACCESSIBILITY.md)
- **Политика безопасности:** [`SECURITY.md`](../SECURITY.md)
- **Лицензирование:** [`LICENSE.md`](../LICENSE.md) — Source-Available Commercial License. Поле `license` в `package.json` (корень, `apps/web`, `apps/website`, `electron`) указывает на `LICENSE.md`; `packages/n8n-nodes-dente` сохраняет `MIT` для реестра community-нод n8n.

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
- [Очередь исполнения и DDL-арбитраж](../.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md)
- [Мастер-план релиза: 67 волн, тома `08A..08P`](../.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md)
- [Карточки задач `H-1..H-68`](../.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md)
- [Живой реестр долга и активных замков](../SYSTEMIC_ROT_RATCHET.md)
- [Дорожная карта интернационализации и мультирегиональности (i18n/l10n)](../.agents/architecture/v2-horizon/GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md)
