# Project: DENTE Dental CRM — Clinical MIS & Dental Practice Operating System

> 🧭 **Навигация:** [Главный README](README.md) · [Портал Документации (docs/README.md)](docs/README.md) · [Архитектура (docs/ARCHITECTURE.md)](docs/ARCHITECTURE.md) · [Индекс `.agents`](.agents/INDEX.md)

## 1. Project Passport & Identity
- **Официальное название:** DENTE Dental CRM & Clinical MIS.
- **Назначение:** Высокопроизводительная локально-первичная медицинская информационная система (МИС) и CRM для частной амбулаторной стоматологии.
- **Стратегический приоритет №1:** Соло-врач (1–2 кресла, аренда, ИП/самозанятый) и малая частная клиника (1–3 кресла) с плавным масштабированием до сетевых филиалов (Zero Dead-Ends).
- **Ключевой принцип:** Автономия врача и персонала у кресла — главные клинические действия (*Сохранить*, *Печать*, *Оплатить*) никогда не блокируются второстепенными полями, физиологическая норма выставляется мгновенно, черновики сохраняются автоматически на лету.

## 2. Core Technical Architecture
- **Frontend (`@dental/web`):** React 19 (`react: ^19.2.7`), Vite 6, Tailwind CSS v4, Zustand v5, React Query v5, Cornerstone3D & Three.js. Плотная профессиональная вёрстка на ПК (`h-9` 36px) и сенсорная мобильная эргономика (`<= 768px`, хитбоксы `>= 44×44px`, `0px` горизонтального скролла).
- **Backend (`@dental/api`):** Node.js Fastify v5 (`fastify: ^5.3.3`), TypeScript 5.8+, Zod v3.24, `1 651` API-операций (`1 429` уникальных пути, OpenAPI 3.1.0 + сгенерированный клиент в `@dental/shared`), тенантные транзакции через 5 фабрик `routeFactories` (`READ ONLY` для `GET`, `READ WRITE` для мутаций, короткие TX для стримов/LLM).
- **Database Engine (PostgreSQL 18):** Нативный PostgreSQL 18 (TCP `127.0.0.1:5432` / fallback `5438`), Drizzle ORM 0.45: **`323` таблицы Drizzle / `324` таблицы PG18**, **`5 081` колонка**, **`49` enum** в **`105` файлах схем**, базовый `0000` + `30` актуальных SQL-миграций до **`0347`** (`check:migration-drift = 0`; вершину очереди проверять `ls apps/api/drizzle/*.sql | sort | tail -1`), `FORCE ROW LEVEL SECURITY` (`DENTE_STRICT_TENANT_DB_TRAP=1`), `RESTRICT` FK в финансовом и клиническом ядре, нативные `DATE`/`TIMESTAMPTZ`, Батчи A+B (`136` колонок) переведены на `bigint({ mode: "bigint" })`.
- **Shared Domain Core (`@dental/shared`):** Денежная арифметика строго в целых копейках (`BIGINT`, `*Kopecks`), 3-уровневые планы лечения (*Эконом*, *★ Оптимум*, *Премиум*), движок зубной формулы FDI (`11–48` / `51–85`), классификатор вычета 13% НДФЛ (КНД 1151156 Код 1 / Код 2), SHA-256 целостность.

## 3. Subsystem Status & Shipped Milestones (`2026-12-14`, `main`)
| Домен | Что уже в `main` и боевом UI | Статус | Документация |
|---|---|---|---|
| **Анатомическая Одонтограмма** | 2.5D векторная формула Wheeler + гибридный 3D-слой (взрослый прикус `11–48` и детский сменный `51–85`), 5 поверхностей `M/O/D/V/L`, 40+ состояний, мобильный HIG (`W57AB`, `W57C`) | **SHIPPED** *(в работе доп. слои `H-49P2`)* | [.agents/ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md](.agents/ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md) |
| **Клинический контур ЭМК** | Структурированный дневник приёма по МКБ-10, пресеты нормы, автосейв черновиков, пассивная индикация аллергий без блокировок (`W12A`) | **SHIPPED** | [.agents/CLINICAL_RULES.md](.agents/CLINICAL_RULES.md) |
| **3D КЛКТ Darkroom & Визиограф** | Браузерный 3D DICOM/КЛКТ вьюпорт, Zero-Copy WebWorker, ортогональные срезы MPR, панорама ОПТГ + кросс-секции, Darkroom режим с профилем для 4 ГБ RAM (`W11`) | **SHIPPED** | [docs/architecture/DICOM_3D_MPR_SPEC.md](docs/architecture/DICOM_3D_MPR_SPEC.md) |
| **Касса, СБП, Клиринг и 1С** | Сплит-оплата (нал + карта + СБП QR + семейный депозит + рассрочка), `BIGINT` копейки, аллокатор смешанного НДС (ст. 149 + УСН 5%/7%), `PaymentFiscalSaga`, межфилиальный клиринг (`W18`, `DDL 0344`) | **SHIPPED** | [.agents/BILLING_AND_FINANCE.md](.agents/BILLING_AND_FINANCE.md) |
| **Расписание, Пациенты, Документы** | UI Kit 2.0 для расписания (`W07`/`W07R`), картотеки пациентов и семейного баланса (`W10`), печатные бланки А4 / ИДС / ФНС КНД 1151156 + УКЭП (`W09`, `W12B`) | **SHIPPED** *(UI Kit дожиг `W12B2`/`W12C` в работе)* | [.agents/DOCUMENTS_LIFECYCLE.md](.agents/DOCUMENTS_LIFECYCLE.md) |
| **Склад и Журналы автоклава** | Мягкое списание расходников по техкартам без остановки приёма, журналы автоклавирования, интеграция МДЛП (`10531`) | **SHIPPED** | [.agents/WAREHOUSE_AND_SUPPLY.md](.agents/WAREHOUSE_AND_SUPPLY.md) |
| **Офлайн-синк и Гибридный LAN** | IndexedDB outbox + `sync_tombstones` (`DDL 0345`), 12 апкастеров, `TempIdChainCoordinator`, `DENTETB2` бэкап/восстановление (`W20`, `W21`), локальный TLS + Warm Standby (`W29`) | **SHIPPED** | [deploy/README.md](deploy/README.md) |
| **ИИ-Ассистент и Голос** | Соло-ассистент врача (режим Агент по умолчанию, Чат вторичен), сквозной голос Gemini Live BiDi (+ офлайн STT фолбэк), двухфазное подтверждение (`W04`, `W05`) | **SHIPPED** *(доработки `H-43` и `MINE-38` в очереди)* | [.agents/AI_ASSISTANT_RULES.md](.agents/AI_ASSISTANT_RULES.md) |
| **Интеграции РФ / СНГ / Мир** | Эквайринг, ВАТС телефония, мессенджеры, облачные ККТ, 1С/ЭДО, агрегаторы (`W50`), CalDAV, FHIR, `n8n` (`W49–W52`), мультивалютность СНГ (`DDL 0343`) | **SHIPPED** | [08H](.agents/architecture/v2-horizon/08H_INTEGRATIONS_ECOSYSTEM_RF_CIS_GLOBAL_OUT_OF_THE_BOX.md) |

> Честное уточнение: `SHIPPED` означает наличие рабочего контура в `main` и боевом UI; оставшиеся волны полировки UI (`W12B2`, `W12C`, `W08`, 70-экранный E2E `W30`) и техдолга (`H-53 C+D`, `check:ratchet`, `check:route-callers`) открыты и отслеживаются в [`SYSTEMIC_ROT_RATCHET.md`](SYSTEMIC_ROT_RATCHET.md) и [`00_MASTER_EXECUTION_ORDER.md`](.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md).

## 4. Machine Gates & Quality Ratchet (Definition of Done)
> Полный список из 15 гейтов — в [`GEMINI.md`](GEMINI.md); ниже — базовый контур проверок.
1. **Санитарный храповик (`npm run check:ratchet -- --no-tighten`):** контроль `any` (`0`), кастов, пустых/тихих `catch` и качества тестов.
2. **Миграции (`npm run check:migration-drift`):** 100% двусторонняя синхронизация Drizzle-схемы и DDL-миграций Postgres 18 (`= 0`).
3. **Бэкенд-инквизитор и двери (`check:backend-rot`, `check:doors`, `check:route-factories`):** `0` обходов тенантной транзакции, `0` невалидированных мутаций.
4. **Безопасность диффа и кодировка (`check:diff`, `check:encoding`, `check:fetch-response`, `check:buttons`, `check:css-tokens`, `check:react-hooks`):** UTF-8 без BOM, честная обработка `fetch`, отсутствие хардкодных токенов.
5. **Типы и контракты (`openapi:generate -- --check`, `typecheck -w @dental/shared`, `typecheck -w @dental/api`, scoped `web`):** актуальная OpenAPI 3.1 схема; общий `typecheck:raw = 0` добивается после закрытия текущих волн `H-53`/`W12B2`/`W12C`/`H-49P2`.
6. **Визуальный пруф (UI-волны):** 4-State PNG (`1440×900` / `390×844` × Light / Dark) на живом `http://127.0.0.1:5173/` + проверка двумя независимыми критиками.
