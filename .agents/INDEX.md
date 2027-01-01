# 🗺️ DENTE Dental CRM — Master Documentation Index & Cross-Linking Highway

> ГЛАВНЫЙ ИНТЕРТЕКСТУАЛЬНЫЙ НАВИГАЦИОННЫЙ ХАБ СИСТЕМЫ  
> ⚠️ Высшая Конституция (Supreme Law): **[THE_HAMMER_MASTER_PROMPT.md](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md)**  
> 📜 Системная Конституция: **[.agents/AGENTS.md](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md)** (Мандаты 1..11: Mandate 8d — Бремя доказательства и 7 смертных грехов UI, Mandate 8e — Запрет на палки в колёса врачам, Mandates 8f–8n — Догматы T.A.R.S. честности, Rule != Task, динамического синхрона, стоматологического домена, «Работает — не трогай» со стоп-линией DoD, ЦРМ != симулятор реальности, свежий контекст субагентов, Red Team аудит, суверенитет масштаба; Mandates 8o–8s — Анти-карго-культ секции «НЕ ПРОВЕРЕНО», Закон Слона в комнате 160-180px, Десант Red Team, Запрет на циклическое чтение транскриптов и реактивное пробуждение, Вселенский анти-блоат догмат: запрет на клонирование, симуляторы и доменное заражение)  
> 🎯 СТРАТЕГИЧЕСКИЙ ПРИОРИТЕТ №1: Соло-врач (1–2 кресла, аренда, ИП/самозанятый) и небольшая частная клиника (1–3 кресла). До больших сетей нам ещё расти и расти! Вся первичная эргономика, 0-клик сценарии, 100% автономия, касса без ИНН физлиц, расписание без обязательного ассистента — строго под соло-врача и маленькую клинику. Сети закладываются «на вырост» без тупиков (Zero Dead-Ends), но НИКОГДА не усложняют жизнь соло-врачу.  
> 🚪 Корневой входной файл: **[AGENTS.md (Root)](file:///C:/Clinic_MVP/dental-crm/AGENTS.md)**  
> ⚙️ **Шимы платформ:** **[GEMINI.md](file:///C:/Clinic_MVP/dental-crm/GEMINI.md)** | **[CLAUDE.md](file:///C:/Clinic_MVP/dental-crm/CLAUDE.md)**  
> 📚 Портал документации docs/: **[docs/README.md](file:///C:/Clinic_MVP/dental-crm/docs/README.md)**  
> ⚡ **Актуальный срез (`2027-01-01`, `HEAD = 81c128f16e`, `DocsSync-Wave51`):** `+21` коммит поверх `69cb4f1d46` (`B505`, `B508..B522`, `B524`, `B526`, `B527`, `0d325fb654`, `954b0ebc09`) + полные `Audit35-RO`/`Audit36-RO`/`Audit37-RO` + `VisualQA Waves A..D` (`64/64 PNG`: `50 REJECT, 13 WARN, 1 ACCEPT` с `DISAGREEMENT navLastItemClipped=true`) + **новый том [`08U_ORTHOGONAL_CLINIC_CAPABILITIES_AND_PRESETS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08U_ORTHOGONAL_CLINIC_CAPABILITIES_AND_PRESETS.md)** *(с матрицей `Audit37-RO` §6; соседний `08U_PREMIUM_UI_PRIMITIVES_AND_INTERACTIVE_CHARTS_SPEC.md` сохранён без изменений)*. Живой срез `allowClinicTokenWithoutStaff: true` non-test = **`18 ф. / 21 х.`**, `rub_inventory = 0`, `rub_lab = 0`, `rub_web_all = 190/424`. Вершина DDL: **`0364`** (`47` top-level + `302` `_archive` = `349` SQL, `109` journal entries; следующий **`0365`**). Запущены `B534`/`B535`, в WT черновик **`B528`**. Подробности — [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) и [`SYSTEMIC_ROT_RATCHET.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET.md).  

---

## ⚡ AI Agent Navigation Matrix (Матрица Быстрого Перехода)

> ПРАВИЛО ДЛЯ ВСЕХ ИИ-АГЕНТОВ: Не блуждай по дереву файлов наугад. Найди свою задачу в таблице ниже, прочитай указанные документы целиком от первого до последнего символа, и только после этого открывай файлы кодовой базы.

| Если твоя задача (Task Domain) | Читай обязательные документы (Target Docs) | Ключевые файлы кода в репозитории |
|:---|:---|:---|
| **Архитектура монорепо, шина WS, прокси, Мастер-планы `v3→v4`** | 1. **[00_MASTER_EXECUTION_ORDER.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md)**<br>2. **[08_RELEASE_MASTERPLAN_42_WAVES.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md)** *(42 волны к релизу!)*<br>3. **[04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md)**<br>4. **[05_DEEP_SLIPPERY_EDGES_I18N_AND_SYSTEM_BLINDSPOTS_AUDIT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05_DEEP_SLIPPERY_EDGES_I18N_AND_SYSTEM_BLINDSPOTS_AUDIT.md)**<br>5. **[06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md)**<br>6. **[07_HYDROGEN_READY_TASK_CARDS.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md)** *(обойма для Гидрогенов)*<br>7. **[GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md)**<br>8. **[01_EXISTING_PLANS_PROGRESS_AUDIT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/01_EXISTING_PLANS_PROGRESS_AUDIT.md)** *(архив v1/v2 → [`_archive/README_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/_archive/README_ARCHIVE.md))* | `apps/api/src/server.ts`<br>`apps/api/src/services/websocketBroker.ts`<br>`packages/shared/` |
| **Сетевая инфраструктура, VPN, WinRM, топология** | 1. **[NETWORK_TOPOLOGY.md](file:///C:/Clinic_MVP/dental-crm/.agents/NETWORK_TOPOLOGY.md)**<br>2. **[ARCHITECTURE.md](file:///C:/Clinic_MVP/dental-crm/.agents/ARCHITECTURE.md)** | `apps/web/src/services/offline/lanP2PDispatcher.ts` |
| **База данных PostgreSQL, Drizzle, RLS, миграции** | 1. **[DATABASE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DATABASE.md)**<br>2. **[DATABASE_DEEP_MAP.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/DATABASE_DEEP_MAP.md)** | `apps/api/src/db/schema.ts`<br>`apps/api/src/db/client.ts`<br>`drizzle/*.sql` |
| **Развёртывание локальной БД, `uuidv7()`** | 1. **[DATABASE_SETUP.md](file:///C:/Clinic_MVP/dental-crm/.agents/DATABASE_SETUP.md)**<br>2. **[DATABASE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DATABASE.md)** | `apps/api/src/scripts/migrate.ts`<br>`apps/api/drizzle.config.ts` |
| **Бэкенд-маршруты Fastify, контроллеры, API** | 1. **[API_ROUTES_CATALOG.md](file:///C:/Clinic_MVP/dental-crm/.agents/API_ROUTES_CATALOG.md)**<br>2. **[API_ROUTES_DEEP_MAP.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/API_ROUTES_DEEP_MAP.md)**<br>3. **[ARCHITECTURE.md](file:///C:/Clinic_MVP/dental-crm/.agents/ARCHITECTURE.md)** | `apps/api/src/routes/*.ts`<br>`apps/api/src/services/` |
| **Фронтенд React 19, экраны, вьюпорты, модалки** | 1. **[DESIGNER_VISUAL_INQUISITION_BIBLE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DESIGNER_VISUAL_INQUISITION_BIBLE.md)**<br>2. **[FRONTEND_VIEWS_MAP.md](file:///C:/Clinic_MVP/dental-crm/.agents/FRONTEND_VIEWS_MAP.md)**<br>3. **[UI_STANDARDS.md](file:///C:/Clinic_MVP/dental-crm/.agents/UI_STANDARDS.md)**<br>4. **[FRONTEND_COMPONENTS_DEEP_MAP.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/FRONTEND_COMPONENTS_DEEP_MAP.md)** | `apps/web/src/*.tsx`<br>`apps/web/src/components/` |
| **Мобильный дизайн, тач 44px, Apple HIG, iOS** | 1. **[MOBILE_DESIGN_APPLE_HIG.md](file:///C:/Clinic_MVP/dental-crm/.agents/MOBILE_DESIGN_APPLE_HIG.md)**<br>2. **[DESIGNER_VISUAL_INQUISITION_BIBLE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DESIGNER_VISUAL_INQUISITION_BIBLE.md)** | `apps/web/src/styles/`<br>`apps/web/src/components/` |
| **God Context (`useAppLogic.tsx`), стейты** | 1. **[UI_STANDARDS.md](file:///C:/Clinic_MVP/dental-crm/.agents/UI_STANDARDS.md)**<br>2. **[.agents/AGENTS.md (Правило 11)](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md)** | `apps/web/src/useAppLogic.tsx`<br>`apps/web/src/contexts/AppLogicContext.tsx`<br>`apps/web/src/store/` |
| **Декомпозиция монолитов (>800 строк), распил файлов** | 1. **[decomposer/SKILL.md](file:///C:/Users/Admin/.gemini/config/skills/decomposer/SKILL.md)** (`/decomposer`)<br>2. **[AGENTS.md (Мандат 8zi)](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md)**<br>3. **[engineering.md](file:///C:/Users/Admin/.gemini/config/rules/engineering.md)** | `apps/web/src/useAppLogic.tsx`<br>`apps/api/src/db/schema/`<br>`apps/web/src/components/` |
| **Клинический контур, ЭМК, дневник приёма (SOAP), МКБ-10** | 1. **[CLINICAL_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_RULES.md)**<br>2. **[CLINICAL_PROTOCOLS_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_PROTOCOLS_REGISTRY.md)**<br>3. **[01_CLINICAL_RAILS.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/01_CLINICAL_EHR_AND_ODONTOGRAM_RAILS.md)**<br>4. **[THE_HAMMER_MASTER_PROMPT.md (Разд. VII)](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md)** | `apps/web/src/VisitView.tsx`<br>`apps/web/src/components/visit/`<br>`apps/api/src/routes/clinical.ts` |
| **Зубная формула (FDI 11–48), одонтограмма, эндо** | 1. **[ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md](file:///C:/Clinic_MVP/dental-crm/.agents/ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md)**<br>2. **[CLINICAL_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_RULES.md)**<br>3. **[ARCHITECTURE.md (docs)](file:///C:/Clinic_MVP/dental-crm/docs/ARCHITECTURE.md)**<br>4. **[01_CLINICAL_RAILS.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/01_CLINICAL_EHR_AND_ODONTOGRAM_RAILS.md)** | `apps/web/src/components/odontogram/`<br>`apps/web/src/components/odontogram/ToothChart.tsx` |
| **Планы лечения, сметы, 3 тарифа лечения** | 1. **[STOM_PLAN_PREMIUM_SPEC.md](file:///C:/Clinic_MVP/dental-crm/docs/architecture/STOM_PLAN_PREMIUM_SPEC.md)**<br>2. **[CLINICAL_USER_MANUAL.md](file:///C:/Clinic_MVP/dental-crm/docs/CLINICAL_USER_MANUAL.md)**<br>3. **[CLINICAL_PROTOCOLS_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_PROTOCOLS_REGISTRY.md)** | `apps/web/src/components/treatment-plans/`<br>`apps/api/src/routes/treatmentPlanRoutes.ts` |
| **Касса, чеки ОФД, платежи, скидки, авансы** | 1. **[BILLING_AND_FINANCE.md](file:///C:/Clinic_MVP/dental-crm/.agents/BILLING_AND_FINANCE.md)**<br>2. **[02_FINANCIAL_RAILS.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/02_FINANCIAL_CASHBOXES_INSTALLMENTS_AND_PAYROLL_RAILS.md)**<br>3. **[THE_HAMMER_MASTER_PROMPT.md (Разд. VII)](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md)** | `apps/web/src/components/finance/`<br>`apps/api/src/routes/billingRoutes/`<br>`apps/api/src/routes/fiscal/` |
| **Семейные балансы, кошельки, списание средств** | 1. **[BILLING_AND_FINANCE.md](file:///C:/Clinic_MVP/dental-crm/.agents/BILLING_AND_FINANCE.md)** | `apps/api/src/routes/finance_family.ts`<br>`apps/web/src/components/patients/family/FamilyWalletModal.tsx` |
| **Зарплата врачей Т-51 Net Revenue, наряды и заказы** | 1. **[02_FINANCIAL_RAILS.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/02_FINANCIAL_CASHBOXES_INSTALLMENTS_AND_PAYROLL_RAILS.md)**<br>2. **[STOMX_BIBLE.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/STOMX_REVERSE_ENGINEERING_BIBLE.md)** | `apps/api/src/routes/payroll.ts`<br>`apps/api/src/routes/lab/` |
| **Склад, санитарный контроль, автоклавирование, автосписание** | 1. **[WAREHOUSE_AND_SUPPLY.md](file:///C:/Clinic_MVP/dental-crm/.agents/WAREHOUSE_AND_SUPPLY.md)**<br>2. **[03_LEGAL_AND_WAREHOUSE_RAILS.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/03_LEGAL_DOCUMENTS_UKEP_AND_WAREHOUSE_RAILS.md)**<br>3. **[docs/proofs/sanpin/README.md](file:///C:/Clinic_MVP/dental-crm/docs/proofs/sanpin/README.md)**<br>4. **[THE_HAMMER_MASTER_PROMPT.md (Разд. VII)](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md)** | `apps/web/src/components/sanpin/`<br>`apps/web/src/components/warehouse/`<br>`apps/api/src/routes/warehouse/` |
| **Печать документов, PDF, ИДС, 13% НДФЛ** | 1. **[DOCUMENTS_LIFECYCLE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DOCUMENTS_LIFECYCLE.md)**<br>2. **[RUSSIAN_BUREAUCRATIC_DOCUMENTS_STANDARD.md](file:///C:/Clinic_MVP/dental-crm/.agents/RUSSIAN_BUREAUCRATIC_DOCUMENTS_STANDARD.md)**<br>3. **[12-document-generation-forms.md](file:///C:/Clinic_MVP/dental-crm/docs/12-document-generation-forms.md)** | `apps/api/src/routes/documents.ts`<br>`apps/web/src/DocumentsView.tsx`<br>`apps/api/src/services/documents/` |
| **3D DICOM PACS, томограммы КЛКТ, MPR срезы** | 1. **[DICOM_3D_MPR_SPEC.md](file:///C:/Clinic_MVP/dental-crm/docs/architecture/DICOM_3D_MPR_SPEC.md)**<br>2. **[CLINICAL_USER_MANUAL.md](file:///C:/Clinic_MVP/dental-crm/docs/CLINICAL_USER_MANUAL.md)** | `apps/web/src/ImagingView.tsx`<br>`apps/web/src/components/imaging/`<br>`apps/web/src/workers/mprWorker.ts` |
| **Телефония (Mango/Zadarma/UIS), софтфон, звонки** | 1. **[TELEPHONY_AND_PORTAL.md](file:///C:/Clinic_MVP/dental-crm/.agents/TELEPHONY_AND_PORTAL.md)** | `apps/api/src/routes/telephony/`<br>`apps/web/src/components/telephony/`<br>`apps/web/src/components/telephony/IncomingCallPopup.tsx` |
| **Пациентский портал PWA, OTP-авторизация, оформление под брендом клиники и встраивание на сайт** | 1. **[TELEPHONY_AND_PORTAL.md](file:///C:/Clinic_MVP/dental-crm/.agents/TELEPHONY_AND_PORTAL.md)**<br>2. **[WHITE_LABEL_BRANDING_PWA_AND_WEBSITE_EMBED_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/WHITE_LABEL_BRANDING_PWA_AND_WEBSITE_EMBED_BLUEPRINT.md)** | `apps/web/src/components/portal/`<br>`apps/api/src/routes/portal/`<br>`apps/api/src/routes/whitelabel/`<br>`apps/api/src/services/settings/clinicBrandingService.ts` |
| **Мессенджеры (WhatsApp WABA, VK MAX, Telegram)** | 1. **[MESSENGERS.md](file:///C:/Clinic_MVP/dental-crm/.agents/MESSENGERS.md)** | `apps/api/src/routes/whatsapp.ts`<br>`apps/api/src/routes/max.ts`<br>`apps/api/src/routes/telegram.ts` |
| **Голосовой ввод, Whisper STT, Мудрый соло-ассистент DENTE Copilot, Десктопный харнесс и MCP** | 1. **[AI_ASSISTANT_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_RULES.md)**<br>2. **[AI_ASSISTANT_DESKTOP_MCP.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_DESKTOP_MCP.md)**<br>3. **[AI_ASSISTANT_HARNESS_SPEC.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_HARNESS_SPEC.md)**<br>4. **[AI_ASSISTANT_TOOL_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_TOOL_REGISTRY.md)**<br>5. **[AI_ASSISTANT_CHAIRSIDE_SENTINEL.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_CHAIRSIDE_SENTINEL.md)**<br>6. **[AI_ASSISTANT_ARCHITECTURE.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_ARCHITECTURE.md)**<br>7. **[ai_assistant.md](file:///C:/Clinic_MVP/dental-crm/.agents/rules/ai_assistant.md)**<br>8. **[CLINICAL_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_RULES.md)** | `apps/api/src/ai/`<br>`apps/api/src/routes/ai/`<br>`apps/web/src/services/ai/`<br>`packages/shared/src/ai/` |
| **Паритет фич конкурентов (IDENT, DentalPRO, iStom)** | 1. **[FEATURES_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/FEATURES_REGISTRY.md)**<br>2. **[OUR_CRM_MAP.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/OUR_CRM_MAP.md)**<br>3. **[BACKLOG.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/BACKLOG.md)** | Все модули репозитория |
| **Библия реверс-инжиниринга StomX** | 1. **[STOMX_BIBLE.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/STOMX_REVERSE_ENGINEERING_BIBLE.md)** | 133 API, 68 RBAC, 89 дефектов, 448 клинических протоколов |
| **Тестирование, тайпчек, сборка, линтеры** | 1. **[COMMANDS_AND_TESTS.md](file:///C:/Clinic_MVP/dental-crm/.agents/COMMANDS_AND_TESTS.md)**<br>2. **[SCRIPTS_AND_CLI_DEEP_MAP.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/SCRIPTS_AND_CLI_DEEP_MAP.md)** | `scripts/*.mjs`<br>`scripts/*.cjs`<br>`package.json` |
| **Инквизиция интерфейса, аудит тем, ликвидация блоата** | 1. **[inquisition/00_INDEX.md](file:///C:/Clinic_MVP/dental-crm/docs/inquisition/00_INDEX.md)**<br>2. **[BLOAT_CENSUS_PHASE_3.md](file:///C:/Clinic_MVP/dental-crm/docs/audit/BLOAT_CENSUS_PHASE_3.md)**<br>3. **[THE_HAMMER_MASTER_PROMPT.md (Разд. IV, VI)](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md)**<br>4. **[Visual Audit Pipeline (SKILL.md)](file:///C:/Clinic_MVP/dental-crm/.agents/skills/visual-audit-pipeline/SKILL.md)** | `apps/web/src/styles/`<br>`.agents/skills/visual-audit-pipeline/`<br>`docs/audits/visual-pipeline/` |
| **Предрелизные волны (Security/Perf/SSOT/Связи), Ролевой онбординг & База знаний (`W78–W82`)** | 1. **[08T_PRE_RELEASE_MULTI_WAVE_AUDIT_ONBOARDING_AND_ILLUSTRATED_KB.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08T_PRE_RELEASE_MULTI_WAVE_AUDIT_ONBOARDING_AND_ILLUSTRATED_KB.md)**<br>2. **[dente-editorial-copy/SKILL.md](file:///C:/Clinic_MVP/dental-crm/.agents/skills/dente-editorial-copy/SKILL.md)** | `apps/web/src/components/help/`<br>`apps/web/src/components/knowledge/`<br>`apps/web/src/components/onboarding/` |

---

## 🗺️ Полная Карта Документации Репозитория

### 1. Конституция и Системное Управление (`.agents/`)
1. **[THE_HAMMER_MASTER_PROMPT.md](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md)** — Высшая Конституция проекта (CTO Supremacy, бремя доказательства и 7 смертных грехов UI, запрет сикофантии, стандарты macOS/iOS HIG, мандат автономии врачей 8e, стоп-линия DoD).
2. **[MASTER_PROMPT.md](file:///C:/Clinic_MVP/dental-crm/.agents/MASTER_PROMPT.md)** — *(удалён; единый канон — `THE_HAMMER_MASTER_PROMPT.md`)*
3. **[AGENTS.md (.agents)](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md)** — Системный закон монорепозитория: мандаты 1..11, PostgreSQL 18 на 127.0.0.1:5432, правила компиляторов, ast-grep read/write split, пофайловый git add, точность денег до копейки.
4. **[AGENTS.md (Корневой)](file:///C:/Clinic_MVP/dental-crm/AGENTS.md)** — Точка входа для агентов (Codex, Copilot, Windsurf, Claude).
5. **[AI_ASSISTANT_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_RULES.md)** — Мудрый соло-ассистент врача DENTE: клинические законы, T.A.R.S. 100% честность, автономия врача (Мандат 8e), 2-фазный Guard деструктивных тулзов, суверенитет соло-врача (Мандат 8n), ноль внутренних роев.
6. **[AI_ASSISTANT_ARCHITECTURE.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_ARCHITECTURE.md)** — Архитектура единого соло-ассистента у кресла (Web Copilot vs Desktop Native Harness).
7. **[ai_assistant.md (Rules)](file:///C:/Clinic_MVP/dental-crm/.agents/rules/ai_assistant.md)** — Проектный файл правил поведения мудрого соло-ассистента DENTE.
8. **[GEMINI.md](file:///C:/Clinic_MVP/dental-crm/GEMINI.md)** — Платформенный шим для агентов Google Gemini / Antigravity.
9. **[CLAUDE.md](file:///C:/Clinic_MVP/dental-crm/CLAUDE.md)** — Платформенный шим для агентов Anthropic Claude Code.
10. **[BRIEFING.md](file:///C:/Clinic_MVP/dental-crm/.agents/BRIEFING.md)** — Исторический брифинг Wave 200 (`2026-11-22`; кандидат на перенос в `.agents/_archive/`).
11. **[ORIGINAL_REQUEST.md](file:///C:/Clinic_MVP/dental-crm/.agents/ORIGINAL_REQUEST.md)** — *(в корне `.agents/` отсутствует; корневой файл — `ORIGINAL_REQUEST.md`)*
12. **[MOBILE_DESIGN_APPLE_HIG.md](file:///C:/Clinic_MVP/dental-crm/.agents/MOBILE_DESIGN_APPLE_HIG.md)** — Высший стандарт мобильного дизайна Apple iOS HIG, сенсорная эргономика 44x44px, запрет гнилого зерна «ужатого десктопа», нативные Bottom Sheets и Grouped Cards.
13. **[RUSSIAN_BUREAUCRATIC_DOCUMENTS_STANDARD.md](file:///C:/Clinic_MVP/dental-crm/.agents/RUSSIAN_BUREAUCRATIC_DOCUMENTS_STANDARD.md)** — Стандарт российского медицинского документооборота A4 (ГОСТ Р 7.0.97-2016, ПП РФ № 736, 1051н, 804н, 152-ФЗ, запрет карго-культа, запрет мультяшных бланков, железный барьер против протекания мок-данных в прод).
14. **[ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md](file:///C:/Clinic_MVP/dental-crm/.agents/ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md)** — Канонический стандарт клинической художественной оцифровки одонтограммы 2.5D Apple HIG: анатомический атлас зуба 46 (Wheeler Ch. 11/12), матрица 40+ стоматологических патологий и степеней, протоколы Red Team инквизиции и универсальная параметрическая архитектура.

### 2. Техническая Архитектура, API и База Данных (`.agents/`)
14. **[ARCHITECTURE.md](file:///C:/Clinic_MVP/dental-crm/.agents/ARCHITECTURE.md)** — Архитектура монорепозитория (`apps/api`, `apps/web`, `packages/shared`), Fastify API, React 19, WebSocket-брокер, ALS тенант-контекст `withTenantCtx`.
15. **[AI_ASSISTANT_HARNESS_SPEC.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_HARNESS_SPEC.md)** — Спецификация ReAct харнесса ИИ: конечный автомат, потоковый SSE протокол, мгновенная отмена AbortSignal, Max Iterations Guard, двухфазный Guard подтверждения, маскирование API-ключей.
16. **[AI_ASSISTANT_TOOL_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_TOOL_REGISTRY.md)** — Исторический каталог базовых инструментов (актуальный динамический реестр — `apps/api/src/ai/dentalTools/index.ts`, `85` прод `.ts`-файлов, `67` уникальных `snake_case` имён, плюс `crm_discover`/`crm_call`; Part 20 — без хардкода счётчиков в промптах и UI; архив 1:1 удалённых 8y-инструментов — **[AI_ASSISTANT_TOOL_REGISTRY_ARCHIVE.md](file:///C:/Clinic_MVP/dental-crm/.agents/_archive/AI_ASSISTANT_TOOL_REGISTRY_ARCHIVE.md)**).
17. **[AI_ASSISTANT_ARCHITECTURE.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_ARCHITECTURE.md)** — Архитектура и инструментальный харнесс ИИ-ассистента: динамический реестр `dentalToolsRegistry`, `modelManifestV2.ts`, речевой стенографист FDI, копайлот планов лечения, анализ снимков RVG/CBCT, таблицы PostgreSQL 18 (`copilot_*`, `ai_usage_ledger`, `ai_jobs`).
18. **[AI_ASSISTANT_CHAIRSIDE_SENTINEL.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_CHAIRSIDE_SENTINEL.md)** — Стенографист приёма, грамматика зубной формулы FDI (11–48 / 51–85), акустическая очистка шума и синтез дневника визита.
19. **[AI_ASSISTANT_DESKTOP_MCP.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_DESKTOP_MCP.md)** — Архитектура десктопного харнесса (Electron: Windows / macOS / Linux, `127.0.0.1:4190`), файловый движок клиники, фоновые задачи (`schedule`/`manage_task`), запуск ПО томографов, захват экрана визиографа и аппаратный MCP-мост.
20. **[DATABASE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DATABASE.md)** — Drizzle ORM PostgreSQL 18 (`.data/pg18`, порт 5432), пул соединений, RLS `withTenantReadCtx`/`withTenantWriteCtx`, `105` прод `.ts`-файлов схем, **`313` `pgTable(`** (`49` `pgEnum(`), `47` корневых SQL-миграций (`0000_canonical_baseline.sql` .. `0364_sync_tombstone_seq_trigger_and_hot_fks.sql`) и DR `DENTETB2`.
20a. **[GLOBAL_ARCHITECTURAL_REMEDIATION_PLAN.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/GLOBAL_ARCHITECTURAL_REMEDIATION_PLAN.md)** — Генеральный план и актуальный `Live Execution Tracker`.
20b. **[DATABASE_SETUP.md](file:///C:/Clinic_MVP/dental-crm/.agents/DATABASE_SETUP.md)** — Развёртывание PostgreSQL, обход ошибки `0040`, PL/pgSQL полифилл `uuidv7()`.
21. **[COMMANDS_AND_TESTS.md](file:///C:/Clinic_MVP/dental-crm/.agents/COMMANDS_AND_TESTS.md)** — Справочник команд сборки, typecheck, проверка кодировок UTF-8 и E2E smoke-тесты.
22. **[API_ROUTES_CATALOG.md](file:///C:/Clinic_MVP/dental-crm/.agents/API_ROUTES_CATALOG.md)** — Каталог маршрутов Fastify (`1 535` фабричных вызовов `define*Route` в `1 143` прод `.ts`-файлах `apps/api/src/routes/`: Query `440` / Mutation `544` / Stream `285` / Public `227` / Webhook `39`).
23. **[UI_STANDARDS.md](file:///C:/Clinic_MVP/dental-crm/.agents/UI_STANDARDS.md)** — Стандарты компоновки, 6-слойного CSS DAG, токенов и интерфейсных примитивов `Dente*`.
24. **[FRONTEND_VIEWS_MAP.md](file:///C:/Clinic_MVP/dental-crm/.agents/FRONTEND_VIEWS_MAP.md)** — Карта экранов, контекстных шторок и модальных окон (`WorkspaceStudioOverlayHost` → `ModalOrchestrator.tsx`; прежние `DirectPerioLauncher.tsx` / `DirectPricelistLauncher.tsx` удалены).
25. **[NETWORK_TOPOLOGY.md](file:///C:/Clinic_MVP/dental-crm/.agents/NETWORK_TOPOLOGY.md)** — Санитизированный шаблон сетевой топологии клиники (WireGuard/AmneziaWG, WinRM/SMB, плейсхолдеры вместо реальных кредов; `2026-12-30`).

### 3. Функциональные Модули CRM (`.agents/`)
17. **[CLINICAL_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_RULES.md)** — Движок клинических правил, проверка противопоказаний, триггеры услуг и связывание с Мандатом 8e (Zero-Friction для врача).
18. **[CLINICAL_PROTOCOLS_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_PROTOCOLS_REGISTRY.md)** — Реестр протоколов ЭМК (K02–K08), клинических пакетов услуг прейскуранта «под ключ», клинических протоколов и анестезии.
19. **[BILLING_AND_FINANCE.md](file:///C:/Clinic_MVP/dental-crm/.agents/BILLING_AND_FINANCE.md)** — Идемпотентность платежей по `clientMutationId`, касса без ИНН у физлиц, комбинированные оплаты, семейные кошельки, справка ФНС 1151156.
20. **[WAREHOUSE_AND_SUPPLY.md](file:///C:/Clinic_MVP/dental-crm/.agents/WAREHOUSE_AND_SUPPLY.md)** — Складской учёт, техкарты процедур (BOM), 1-клик списание расходников без комиссий, мягкий овердрафт при задержке накладных.
21. **[DOCUMENTS_LIFECYCLE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DOCUMENTS_LIFECYCLE.md)** — Жизненный цикл документов (draft / issued / voided), headless Chromium/Edge генератор PDF, SHA-256 подпись, водяной знак ЧЕРНОВИК, штампы УКЭП.
22. **[TELEPHONY_AND_PORTAL.md](file:///C:/Clinic_MVP/dental-crm/.agents/TELEPHONY_AND_PORTAL.md)** — Вебхуки АТС Mango/Zadarma/UIS, тихий режим софтфона для врача, ambient-баннер для регистратуры, OTP-авторизация и PWA портал саморегистрации.
23. **[MESSENGERS.md](file:///C:/Clinic_MVP/dental-crm/.agents/MESSENGERS.md)** — WhatsApp Cloud API WABA, VK MAX bot, маршруты и конфигурации каналов связи.

### 4. Реестры Архитектуры Тестирования и Инженерной Верификации (`docs/testing/`)
24. **[MASTER_TESTING_ARCHITECTURE.md](file:///C:/Clinic_MVP/dental-crm/docs/testing/MASTER_TESTING_ARCHITECTURE.md)** — Канонический SSOT архитектуры тестирования DENTE CRM: 6 эшелонов тестов, 9 машинных гейтов DoD, CLI-команды и каталог всех тест-сьютов.
25. **[E2E_CLINICAL_TESTING_STANDARD.md](file:///C:/Clinic_MVP/dental-crm/docs/testing/E2E_CLINICAL_TESTING_STANDARD.md)** — Сквозной E2E Master Lifecycle (`master-clinical-lifecycle.spec.ts`) и кросс-модульные тесты кассы, склада и одонтограммы.
26. **[CHAOS_AND_IDEMPOTENCY_TEST_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/docs/testing/CHAOS_AND_IDEMPOTENCY_TEST_REGISTRY.md)** — Реестр хаос-тестов идемпотентности (20-поточный шторм UUIDv7, Double-Spend defense, FIFO офлайн-очередь, CRDT LWW).
27. **[API_ROUTES_INQUISITION_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/docs/testing/API_ROUTES_INQUISITION_REGISTRY.md)** — Реестр контрактов Fastify API: защита от CWE-209 и SQL 22P02, валидация параметров UUID.
28. **[ACID_CONCURRENCY_TEST_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/docs/testing/ACID_CONCURRENCY_TEST_REGISTRY.md)** — Реестр стресс-тестов PostgreSQL 18: 20-поточный захват слотов расписания, дебет семейного депозита с `SELECT ... FOR UPDATE`, дедлок-иммунитет склада через `ORDER BY id ASC`.
29. **[CLINICAL_MATH_FUZZING_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/docs/testing/CLINICAL_MATH_FUZZING_REGISTRY.md)** — Реестр фаззинга: 10 000 мутаций ввода FDI, нормализация поверхностей Wheeler, 10 000 сплитов и скидок Мандата 8e (`sum === totalKopecks`).
30. **[CLINICAL_EMR_TEST_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/docs/testing/CLINICAL_EMR_TEST_REGISTRY.md)** — Реестр жизненного цикла ЭМК: протоколы SOAP, дебаунс-автосейв черновиков (Мандат 8e), ПЭП криптохеш SHA-256, аудит «Исправленному верить», печать A4.
31. **[WEB_COMPONENTS_TEST_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/docs/testing/WEB_COMPONENTS_TEST_REGISTRY.md)** — Реестр поведенческих тестов React 19 и Zustand: изоляция сессий пациентов, реактивная гидратация 0-F5, тач-таргеты Apple HIG $\ge 44\times 44$px.
32. **[TEST_SUITES_INQUISITION_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/docs/testing/TEST_SUITES_INQUISITION_REGISTRY.md)** — Реестр очищения тестовой базы: ликвидация псевдотестов с `fs.readFileSync` и проглоченных `catch {}`.
33. **[RADIOLOGY_LAB_ORDERS_TEST_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/docs/testing/RADIOLOGY_LAB_ORDERS_TEST_REGISTRY.md)** — Реестр тестирования радиологии (DICOM / RVG PACS), денситометрии HU (Misch D1..D5) и жизненного цикла нарядов ЗТЛ (шкала VITA, копейки BigInt).

### 4. Реестр Конкурентного Аудита и Реверс-Инжиниринг (`docs/competitive-audit/`)
19. **[FEATURES_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/FEATURES_REGISTRY.md)** — Таблица 63 канонических фич конкурентов (IDENT, DentalPRO, iStom) с оценкой ценности и строками доказательств.
20. **[OUR_CRM_MAP.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/OUR_CRM_MAP.md)** — Детальная карта возможностей нашей CRM по всем 10 функциональным доменам.
21. **[BACKLOG.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/BACKLOG.md)** — Архитектурные спецификации и файлы реализации для фич со статусами `[НЕТ]` и `[ЧАСТИЧНО]`.
22. **[GAP_REPORT_2026-07-27.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/GAP_REPORT_2026-07-27.md)** — Отчёт по закрытию функциональных разрывов с конкурентами.
23. **[STOMX_REVERSE_ENGINEERING_BIBLE.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/STOMX_REVERSE_ENGINEERING_BIBLE.md)** — Библия реверс-инжиниринга StomX (133 API, 68 RBAC, 89 дефектов, 448 шаблонов 043/у, 49 бланков, УКЭП).
24. **[01_CLINICAL_RAILS.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/01_CLINICAL_EHR_AND_ODONTOGRAM_RAILS.md)** — Рельсы клинического контура (55 зубов/челюстей, 91 дефект, 1841 статья МКБ-10).
25. **[02_FINANCIAL_RAILS.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/02_FINANCIAL_CASHBOXES_INSTALLMENTS_AND_PAYROLL_RAILS.md)** — Рельсы финансового контура (6 счетов, рассрочки, заказы лаборатории, зарплата Т-51).
26. **[03_LEGAL_AND_WAREHOUSE_RAILS.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/03_LEGAL_DOCUMENTS_UKEP_AND_WAREHOUSE_RAILS.md)** — Рельсы склада и документов (49 бланков, техкарты BOM, МДЛП, автоматическое списание ресурсов).
27. **[API_ROUTES_DEEP_MAP.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/API_ROUTES_DEEP_MAP.md)** — Полный каталог 48 файлов эндпоинтов Fastify.
28. **[DATABASE_DEEP_MAP.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/DATABASE_DEEP_MAP.md)** — Полный каталог таблиц, энумов и связей PostgreSQL 18.
29. **[FRONTEND_COMPONENTS_DEEP_MAP.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/FRONTEND_COMPONENTS_DEEP_MAP.md)** — Каталог компонентов фронтенда на React 19.
30. **[ALGORITHMS_AND_SHARED_DEEP_MAP.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/ALGORITHMS_AND_SHARED_DEEP_MAP.md)** — Алгоритмы пакета `@dental/shared`, валидаторы Zod, WebWorker 3D DICOM.
31. **[SCRIPTS_AND_CLI_DEEP_MAP.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/SCRIPTS_AND_CLI_DEEP_MAP.md)** — Каталог свыше 170 скриптов E2E и валидаторов качества.
32. **[ARCHITECT_HANDOVER.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/ARCHITECT_HANDOVER.md)** — Передача архитектурного контроля.
33. **[FEATURE_SPECS/](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/FEATURE_SPECS)** — Карточки детальных спецификаций по 13 полям.

### 5. База Знаний и Спецификации Проекта (`docs/`)
34. **[docs/README.md](file:///C:/Clinic_MVP/dental-crm/docs/README.md)** — Главный шлюз документации папки `docs/`.
35. **[00-product-architecture.md](file:///C:/Clinic_MVP/dental-crm/docs/00-product-architecture.md)** — Архитектура продукта и целевые пользовательские потоки.
36. **[05-speech-transcription-plan.md](file:///C:/Clinic_MVP/dental-crm/docs/05-speech-transcription-plan.md)** — Архитектура голосовой диктовки и медицинского транскрибирования.
37. **[07-competitive-voice-and-crm-audit.md](file:///C:/Clinic_MVP/dental-crm/docs/07-competitive-voice-and-crm-audit.md)** — Индекс конкурентного аудита речевых и CRM-модулей.
38. **[12-document-generation-forms.md](file:///C:/Clinic_MVP/dental-crm/docs/12-document-generation-forms.md)** — Шаблоны медицинских бланков и юридических актов.
39. **[CLINICAL_USER_MANUAL.md](file:///C:/Clinic_MVP/dental-crm/docs/CLINICAL_USER_MANUAL.md)** — Клиническое руководство пользователя: КЛКТ, Хаунсфилд (D1–D4), сметы, Dental UX.
40. **[docs/ARCHITECTURE.md](file:///C:/Clinic_MVP/dental-crm/docs/ARCHITECTURE.md)** — Автомат состояний зуба FDI 11–48 и финансовые инварианты.
41. **[DEEP_SYSTEM_AUDIT_REPORT.md](file:///C:/Clinic_MVP/dental-crm/docs/architecture/DEEP_SYSTEM_AUDIT_REPORT.md)** — Глубокий аудит бэкенда, фронтенда, клиники и финансов.
42. **[DICOM_3D_MPR_SPEC.md](file:///C:/Clinic_MVP/dental-crm/docs/architecture/DICOM_3D_MPR_SPEC.md)** — Архитектурная спецификация 3D DICOM MPR.
43. **[STOM_PLAN_PREMIUM_SPEC.md](file:///C:/Clinic_MVP/dental-crm/docs/architecture/STOM_PLAN_PREMIUM_SPEC.md)** — Спецификация 3-уровневого интерактивного плана лечения.
44. **[SYSTEM_AUDIT_AND_DEBT_SPEC.md](file:///C:/Clinic_MVP/dental-crm/docs/architecture/SYSTEM_AUDIT_AND_DEBT_SPEC.md)** — Спецификация техдолга и производительности.
45. **[BLOAT_CENSUS_PHASE_3.md](file:///C:/Clinic_MVP/dental-crm/docs/audit/BLOAT_CENSUS_PHASE_3.md)** — Перепись и ликвидация академического блоата (~9 140 строк).
46. **[CODEBASE_BLOAT_CENSUS_V2.md](file:///C:/Clinic_MVP/dental-crm/docs/audit/CODEBASE_BLOAT_CENSUS_V2.md)** — Вторая фаза ликвидации мертвого кода.
47. **[NIGHT_WATCH_DEFECT_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/docs/audits/NIGHT_WATCH_DEFECT_REGISTRY.md)** — Реестр устранённых дефектов верстки и эргономики.
48. **[inquisition/00_INDEX.md](file:///C:/Clinic_MVP/dental-crm/docs/inquisition/00_INDEX.md)** — Реестр инквизиции интерфейса (12 стандартов проверки).
50. **[AgentTasks/TASK_BACKLOG_AND_SPECIFICATIONS.md](file:///C:/Clinic_MVP/dental-crm/docs/AgentTasks/TASK_BACKLOG_AND_SPECIFICATIONS.md)** — Общий реестр задач агентов.
51. **[TASK_BACKLOG_SPRINT_5.md](file:///C:/Clinic_MVP/dental-crm/docs/AgentTasks/TASK_BACKLOG_SPRINT_5.md)** | **[TASK_BACKLOG_SPRINT_6.md](file:///C:/Clinic_MVP/dental-crm/docs/AgentTasks/TASK_BACKLOG_SPRINT_6.md)** — Задачи спринтов 5 и 6.
52. **[HANDOFF_2026-07-31_current.md](file:///C:/Clinic_MVP/dental-crm/docs/AgentTasks/HANDOFF_2026-07-31_current.md)** — Передачи задач (L40..L43).
53. **[handoff.md (.agents)](file:///C:/Clinic_MVP/dental-crm/.agents/handoff.md)** — Оперативный журнал передачи смены агентов.

---


### 6. Системные Документы и Политики Репозитория
54. **[README.md (Root)](file:///C:/Clinic_MVP/dental-crm/README.md)** — Техническая спецификация движка и руководство проекта.
55. **[README_ARCHITECTURE.md](file:///C:/Clinic_MVP/dental-crm/README_ARCHITECTURE.md)** — Обзорная архитектура репозитория.
56. **[ARCHITECTURE.md (Root)](file:///C:/Clinic_MVP/dental-crm/ARCHITECTURE.md)** — Корневая архитектурная спецификация.
57. **[BACKLOG.md (Root)](file:///C:/Clinic_MVP/dental-crm/BACKLOG.md)** — Корневой бэклог задач.
58. **[CLINICAL_USER_MANUAL.md (Root)](file:///C:/Clinic_MVP/dental-crm/CLINICAL_USER_MANUAL.md)** — Корневое клиническое руководство.
59. **[SECURITY.md](file:///C:/Clinic_MVP/dental-crm/SECURITY.md)** — Политика безопасности и модели угроз.
60. **[CONTRIBUTING.md](file:///C:/Clinic_MVP/dental-crm/CONTRIBUTING.md)** — Руководство контрибьютора и архитектурные инварианты.
61. **[CODE_OF_CONDUCT.md](file:///C:/Clinic_MVP/dental-crm/CODE_OF_CONDUCT.md)** — Кодекс профессионального поведения и этики разработки.
62. **[LICENSE.md](file:///C:/Clinic_MVP/dental-crm/LICENSE.md)** — Лицензия проекта.
63. **[PORTABILITY_GUIDE.md](file:///C:/Clinic_MVP/dental-crm/PORTABILITY_GUIDE.md)** — Руководство по портированию (Web, Desktop, Mobile).
64. **[PROJECT.md](file:///C:/Clinic_MVP/dental-crm/PROJECT.md)** — Паспорт проекта и глобальное видение.
65. **[TEST_INFRA.md](file:///C:/Clinic_MVP/dental-crm/TEST_INFRA.md)** — Спецификация тестовой инфраструктуры.
66. **[TEST_READY.md](file:///C:/Clinic_MVP/dental-crm/TEST_READY.md)** — Чек-лист готовности тестов.
67. **[API_DISCREPANCY_REPORT.md](file:///C:/Clinic_MVP/dental-crm/API_DISCREPANCY_REPORT.md)** — Отчёт о расхождениях в API.
68. **[ARCHITECT_HANDOVER.md (Root)](file:///C:/Clinic_MVP/dental-crm/ARCHITECT_HANDOVER.md)** — Акт передачи архитектурного контроля.
69. **[FINAL_INVESTIGATION_REPORT.md](file:///C:/Clinic_MVP/dental-crm/FINAL_INVESTIGATION_REPORT.md)** — Финальный отчёт о расследовании системы.
70. **[HANDOVER_AUDIT_2026-07-26.md](file:///C:/Clinic_MVP/dental-crm/HANDOVER_AUDIT_2026-07-26.md)** — Аудит передачи полномочий.
71. **[ORIGINAL_REQUEST.md (Root)](file:///C:/Clinic_MVP/dental-crm/ORIGINAL_REQUEST.md)** — Исходные требования и исторический бриф.
72. **[task.md](file:///C:/Clinic_MVP/dental-crm/task.md)** | **[implementation_plan.md](file:///C:/Clinic_MVP/dental-crm/implementation_plan.md)** — Текущие операционные планы и задачи.

---

## 🚨 КРИТИЧЕСКИЕ ИНВАРИАНТЫ АРХИТЕКТУРЫ (THE IRON GATES)

1. Никаких моков (Zero-Mocks Policy):
   - Запрещено писать фиктивные API-ответы, симуляторы на Canvas или плейсхолдеры в UI.
   - Всё подключается строго к реальной базе данных PostgreSQL 18 через типизированные запросы Drizzle ORM.
2. Мандат 8e: Запрет на палки в колёса врачам и персоналу (Doctor Autonomy):
   - Софт обязан помогать врачу лечить людей, а не служить бюрократическим цербером.
   - Кнопки «Сохранить», «Завершить приём», «Добавить услугу», «Печать» НИКОГДА не блокируются (`disabled`) из-за незаполненных второстепенных полей.
   - Физиологическая норма («Соматически здоров / Осмотр в норме») выставляется одним действием.
   - Свобода черновиков ЭМК с debounced autosave. Смена вкладки или звонок никогда не уничтожают черновик.
   - Печать документов в любой момент (незакрытый приём — штамп «ЧЕРНОВИК», закрытый — «ПОДПИСАНО ВРАЧОМ»).
   - Врач свободно применяет скидки до 100% на переделки и персонал без мастер-паролей администратора.
   - Касса не требует ИНН с физических лиц при оплате налом/картой; принимает комбинированную оплату.
   - Списание ресурсов и расходников идёт автоматически или пакетно на смену без бюрократических комиссий.
3. Стандарты Эргономики и Верстки Apple & Mac (Studio Clinical HIG):
   - 80% Десктоп ПК: Плотная профессиональная вёрстка (панель пилота), компактные тулбары 32–36px, быстрые хоткеи (`Cmd/Ctrl+K`, `Esc`), 150ms Hover HUD, 0-клик касса клиники.
   - 10% Планшет у кресла: Тач-таргеты строго >= 44x44px, нативный Segmented Control вместо 2500px скролла смет.
   - 10% Портал пациента: Стандарт Apple Health, 1-тап запись, 1-клик справка 13% НДФЛ (ФНС КНД 1151156).
   - Анти-Матрёшка: Максимальная глубина модальных окон — СТРОГО 1. Никаких карточек внутри карточек.
   - Строгая медицинская типографика: Никаких эмодзи в медицинских картах (ЭМК), актах, чеках — только векторные иконки Lucide.
4. Технологический Стек и Окружение:
   - Фронтенд: React 19 (19.2.7) + Vite + Tailwind CSS. (Не React 18!).
   - Бэкенд: Node.js + Fastify 5+ (5.3.3) + TypeScript.
   - СУБД: Нативный PostgreSQL 18.4 по TCP на `127.0.0.1:5432` (`.data/pg18`). (PGlite НЕ установлен!).
   - Бизнес-логика: Пакет `packages/shared/` (@dental/shared).
5. **Ограничения God Context (`apps/web/src/useAppLogic.tsx`):**
   - Монолитный хук состояния экспортирует массивный объект контекста `AppLogicContext`.
   - Запрещено удалять или менять сигнатуры существующих полей без обновления всех зависимых UI-компонентов.
6. Финансовая и Юридическая Точность (ACID):
   - Все денежные суммы хранятся и рассчитываются ИСКЛЮЧИТЕЛЬНО в целочисленных копейках (типы `BIGINT`). Запрещен `float`/`double`.
   - Все транзакции, изменяющие финансовый или клинический статус, выполняются в строгих ACID-транзакциях.
7. Кодировка UTF-8 и Пофайловый Git:
   - Запрет моджибаке: PowerShell here-strings и `node -e` для ЗАПИСИ кириллицы запрещены. Все файлы — строгий UTF-8.
   - `git add <файл>` строго по конкретным изменённым файлам. Запрещено использовать `git add .`, чтобы не затереть работу соседних агентов роя.
8. Архивные рабочие заметки агентов (.agents/<role>/) и исторических бэклогов:
   - Папки `.agents/<role>/` (`orchestrator_*`, `worker_*`, `reviewer_*`, `sentinel_*`, `m1_*`, `r4_*` и др.) содержат исторические рабочие заметки прошлых сессий.
   - Файлы `plan.md`, `BRIEFING.md`, `DISPATCH.md` в этих подпапках являются архивными следами. Они НЕ являются действующими планами, бэклогами или задачами!
   - КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО брать задачи из старых `plan.md`, `BRIEFING.md` или файлов `HANDOFF_*.md`!
   - Единственным источником актуального статуса системы являются: живой исходный код, компилятор (`npm run typecheck`), тесты и реестр [`docs/competitive-audit/FEATURES_REGISTRY.md`](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/FEATURES_REGISTRY.md).

