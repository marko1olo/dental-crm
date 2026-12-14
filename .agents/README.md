# 🧭 .agents/ — Системный Каталог и Архитектурный Центр Управления

> 🧭 **Навигация:** [🗺️ Главный Индекс (.agents/INDEX.md)](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) | [📚 Портал Документации (docs/README.md)](file:///C:/Clinic_MVP/dental-crm/docs/README.md) | [⚖️ Высшая Конституция (THE_HAMMER)](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md)

---

## ⛔ СТРОЖАЙШЕЕ ПРЕДУПРЕЖДЕНИЕ ДЛЯ ВСЕХ ИИ-АГЕНТОВ (CRITICAL WARNING)

> ⚠️ АРХИВНЫЙ СТАТУС ВЛОЖЕННЫХ ПАПОК:
> Все поддиректории вида `.agents/orchestrator_r*`, `.agents/worker_r*`, `.agents/sentinel_r*`, `.agents/archon*`, `.agents/reviewer_*` представляют собой ИСТОРИЧЕСКИЙ РАБОЧИЙ АРХИВ (SCRATCHPADS & AUDIT LOGS) ПРОШЛЫХ РАУНДОВ.
> 
> КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО:
> 1. Брать задачи, «незавершенные» бэклоги или требования из старых файлов `plan.md`, `BRIEFING.md`, `TODO.md` или `handoff.md` внутри этих папок!
> 2. Считать описанные там промежуточные проблемы актуальными дефектами без живой инструментальной проверки (Мандат 8f — Запрет на выдумывание дефектов по памяти).
> 3. Запускать повторную реализацию уже внедренных фич (Мандат 8h — No duplicate work).
>
> АКТУАЛЬНЫЙ СТАТУС ПРОЕКТА (срез `2026-12-14`, `HEAD = b8efdf752d`):
> - Живая очередь и статусы волн — ТОЛЬКО [`architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) и [`SYSTEMIC_ROT_RATCHET.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET.md). Цифры в профильных документах ниже могут быть историческими — сверять с кодом.
> - База данных: нативный PostgreSQL 18 на `127.0.0.1:5432` (`.data/pg18`), `316` определений `pgTable` в `105` файлах `apps/api/src/db/schema`, вершина DDL в `main` = `0343`, `FORCE RLS`.
> - Бэкенд: Fastify 5 + 5 фабрик маршрутов (`apps/api/src/core/routeFactories.ts`), OpenAPI 3.1 (`apps/api/openapi.generated.json`, `npm run openapi:generate -- --check`).
> - Фронтенд: React 19 + Vite 6 + Tailwind v4 + Zustand v5 (5 доменных сторов после `W22`), 3-Shell роутер `routeResolver.ts`, UI Kit 2.0 (`components/ui/`).
> - Старые цифры этого файла (`203` таблицы, `771` маршрут, `5 388` тестов, «63 фичи конкурентов 100%») устарели и не должны цитироваться; статус конкурентных фич — в [`FEATURES_REGISTRY.md`](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/FEATURES_REGISTRY.md) и томе `08M` (подтверждённые разрывы `DF-BUG-01..06`).

---

## 📖 Действующие Канонические Документы (Sources of Truth)

1. **[THE_HAMMER_MASTER_PROMPT.md](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md)** — Высшая Конституция проекта (сжатый свод 46 мандатов и 15 гейтов — в корневом [`GEMINI.md`](file:///C:/Clinic_MVP/dental-crm/GEMINI.md)): CTO Supremacy, zero mocks, презумпция дефекта, Мандат 8e (автономия врача), Мандат 8k (CRM != Simulator), Мандат 8l (Fresh Context), Мандат 8m (Mandatory Red Teaming).
2. **[AGENTS.md](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md)** — Системная конституция проекта, правила взаимодействия агентов, инструментальное бремя доказательства (Мандат 8d).
3. **[INDEX.md](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md)** — Главный навигационный шлюз и матрица быстрого перехода для ИИ-агентов.
4. **[ARCHITECTURE.md](file:///C:/Clinic_MVP/dental-crm/.agents/ARCHITECTURE.md)** — Архитектура монорепозитория, Fastify API, React 19 client, WebSocket broker.
5. **[DATABASE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DATABASE.md)** — Реестр схемы PostgreSQL 18 (Drizzle ORM, `FORCE RLS`, фабрики маршрутов, DR `DENTETB2`).
6. **[DATABASE_SETUP.md](file:///C:/Clinic_MVP/dental-crm/.agents/DATABASE_SETUP.md)** — Инструкции локального развертывания PostgreSQL и полифилл `uuidv7()`.
7. **[API_ROUTES_CATALOG.md](file:///C:/Clinic_MVP/dental-crm/.agents/API_ROUTES_CATALOG.md)** — Каталог маршрутов Fastify API (сверять с сгенерированным `apps/api/openapi.generated.json` — он первичен).
8. **[FRONTEND_VIEWS_MAP.md](file:///C:/Clinic_MVP/dental-crm/.agents/FRONTEND_VIEWS_MAP.md)** — Карта 14 представлений фронтенда и 3-tier архитектура.
9. **[UI_STANDARDS.md](file:///C:/Clinic_MVP/dental-crm/.agents/UI_STANDARDS.md)** — Стандарты Apple/Mac HIG, Tailwind/Vanilla CSS токены, эргономика тач-таргетов >= 44x44px.
10. **[CLINICAL_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_RULES.md)** — Движок клинических правил и мягкие предупреждения без блокировок.
11. **[CLINICAL_PROTOCOLS_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_PROTOCOLS_REGISTRY.md)** — Клинические протоколы 043/у, номенклатура 804н, формуляр анестезии.
12. **[BILLING_AND_FINANCE.md](file:///C:/Clinic_MVP/dental-crm/.agents/BILLING_AND_FINANCE.md)** — Финансы в копейках, касса 54-ФЗ без ИНН физлиц, семейные балансы.
13. **[DOCUMENTS_LIFECYCLE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DOCUMENTS_LIFECYCLE.md)** — PDF-генерация, штамп ЧЕРНОВИК, форма 043/у, справки НДФЛ КНД 1151156.
14. **[WAREHOUSE_AND_SUPPLY.md](file:///C:/Clinic_MVP/dental-crm/.agents/WAREHOUSE_AND_SUPPLY.md)** — Складской учет, 1-клик списание расходников, мягкий овердрафт.
15. **[TELEPHONY_AND_PORTAL.md](file:///C:/Clinic_MVP/dental-crm/.agents/TELEPHONY_AND_PORTAL.md)** — Телефония UIS/Mango/Zadarma, тихий режим для врача, портал пациента.
16. **[MESSENGERS.md](file:///C:/Clinic_MVP/dental-crm/.agents/MESSENGERS.md)** — WhatsApp WABA, Telegram Bot, VK MAX.
17. **[COMMANDS_AND_TESTS.md](file:///C:/Clinic_MVP/dental-crm/.agents/COMMANDS_AND_TESTS.md)** — Команды компиляции, typecheck, pre-commit гейты и E2E смоук-тесты.
18. **[NETWORK_TOPOLOGY.md](file:///C:/Clinic_MVP/dental-crm/.agents/NETWORK_TOPOLOGY.md)** — Сетевая топология клиники, маршрутизация WireGuard/AmneziaWG, карта IP-адресов, порты WinRM/SMB, регламент удаленного доступа.
19. **[ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md](file:///C:/Clinic_MVP/dental-crm/.agents/ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md)** — Wheeler 2.0 / 2.5D, молочный прикус `51–85`, изоляция SVG `#id` через `useId()`.
20. **[MOBILE_DESIGN_APPLE_HIG.md](file:///C:/Clinic_MVP/dental-crm/.agents/MOBILE_DESIGN_APPLE_HIG.md)** — мобильная эргономика (`<= 768px`, `>= 44px`, BottomSheet, 0px x-scroll).
21. **[AI_ASSISTANT_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_RULES.md)** + `AI_ASSISTANT_*` — соло-ассистент, три среды полномочий, реестр инструментов, харнесс.
22. **[DESIGNER_VISUAL_INQUISITION_BIBLE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DESIGNER_VISUAL_INQUISITION_BIBLE.md)** — критерии визуальной приёмки скриншотов.

## 🗺️ Планы и исполнение (`architecture/v2-horizon/`)

1. **[00_MASTER_EXECUTION_ORDER.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md)** — единый диспетчер: очередь DDL `0344..0371`, активные слоты, SSOT-владельцы.
2. **[08_RELEASE_MASTERPLAN_42_WAVES.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md)** — 65 волн в 13 томах `08A..08M` + таблица прогресса по эшелонам.
3. **[07_HYDROGEN_READY_TASK_CARDS.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md)** — карточки `H-1..H-46`.
4. **[GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md)** — реестр мин `MINE-01..36`.
5. Архив закрытых планов — `architecture/v2-horizon/_archive/` (в рутине не читать).
