# AI-КОНФИГУРАТОР ВСЕЙ ПРОГРАММЫ, НАСТОЯЩИЕ СКИЛЛЫ (`SKILL.md` + `scripts/references`), ПЛАГИНЫ, ПРАВИЛА/ХУКИ И ПОЛНОЦЕННЫЙ MCP HUB DENTE CRM

> **Дата актуализации и форензик-сверки:** `2026-12-04` (`HEAD = a8290c3294`, живая вершина DDL = `0319_v3_b3_unit_margin_supply_and_edo.sql`)  
> **Статус:** Архитектурный чертёж (`v2-horizon` / Contour `C1 → C4`, линейный слот DDL = **`0328`** после `0327` Clinical AI Brain) — **Backend + Shared Core (`DDL 0328`) ✅ DONE** (`0328_c1_c4_ai_configurator_skills_rules_and_mcp.sql`, `c1c4AiConfigurator.ts`, `c1c4AiConfiguratorContracts.ts`, `apps/api/src/ai/c1c4/*`, `configuratorTools/*`, `builtinSkills/*`, `agentC1C4Routes.ts`, `waveC1C4AiConfiguratorSkillsMcp.test.ts` `5/5 PASS`, `check:migration-drift = 0`, `api tsc = 0`); UI-слой `C1–C4` выделен отдельно.  
> **Ключевые документы контура:**  
> - [00_MASTER_EXECUTION_ORDER.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) — главный SSOT-реестр и арбитраж DDL `0320+`  
> - [CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md) — клинический AI-мозг, Prompt Caching, `Server Undo`, `V1 → V6`  
> - [ONBOARDING_AND_SETTINGS_GLOBAL_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/ONBOARDING_AND_SETTINGS_GLOBAL_BLUEPRINT.md) — `SETTINGS_REGISTRY` (`143+` ключей), `ClinicSecretVaultService`, `settings_audit_log`, `S1 → S6`  
> - [AI_REVENUE_RETENTION_AND_OMNICHANNEL_AUTOPILOT_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/AI_REVENUE_RETENTION_AND_OMNICHANNEL_AUTOPILOT_BLUEPRINT.md) — каскад каналов (`Push #0 → TG → MAX → WA → VK → SMS`), Лояльность 2.0, абонементы, ДР, рассрочки (`R1 → R6`)  
> - [GTM_WEBSITE_WHITELABEL_APPS_AND_DISTRIBUTION_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GTM_WEBSITE_WHITELABEL_APPS_AND_DISTRIBUTION_BLUEPRINT.md) — White-Label PWA/APK, сайт, `/demo`, инфраструктура РФ (`G1 → G4`)

---

## §0. Происхождение требований (`[USER-DIRECTIVE]` vs `[ARCHITECT-ADDITIONS]`)

> **Важно для следующего оркестратора (Неона / Chief Synthesis Arbiter):** ниже жёстко зафиксированы прямые требования владельца продукта (`[USER-DIRECTIVE]`) — в полном объёме, без урезания до «игрушечных» текстовых заметок — и смежные инженерные гарантии (`[ARCHITECT-ADDITIONS]`).

### А. Прямые директивы владельца (`[USER-DIRECTIVE]` — 100% обязательны!)
1. **Внутренний агент как полноценная Agentic IDE внутри DENTE (`[USER-DIRECTIVE]`):** агент должен иметь **настоящие индустриальные Skills** (`SKILL.md` + `scripts/` + `references/` + `examples/` + `resources/`), **настоящий MCP Hub** (официальный `@modelcontextprotocol/sdk` с `Tools [Eager/Lazy]`, `Resources`, `Prompts`, `instructions.md`, импортом стандартного `mcp_config.json` для `stdio` и `Streamable HTTP / SSE`, а не 4 зашитых заглушки кассы!), **многослойные Rules + детерминированные Hooks** и **Плагины (`Plugins`)** как готовые устанавливаемые пакеты (Skills + Rules + Hooks + MCP).
2. **ИИ-управляемость ВСЕЙ программы и настроек (`[USER-DIRECTIVE]`):** агент при желании владельца/администратора (строго в их RBAC-правах) настраивает **всю CRM целиком** помимо основной клинической работы у кресла — через `SETTINGS_REGISTRY` (`143+` ключей), прайс, права ролей, абонементы/бонусы/ДР, автоворонки, виджет записи, брендинг White-Label PWA/APK, тестеры оборудования и подключение новых MCP/Скиллов.
3. **Удобство без красноглазого ада (`[USER-DIRECTIVE]`):** для врача и владельца клиники всё выглядит чисто (никакого `JSON`/кода по умолчанию — «Подключить 1С / Яндекс Календарь / Новый навык клиники / Настроить акцию ко Дню Рождения» через диалог с предпросмотром Diff и мгновенным Undo), а для сисадмина в `IT-Admin` есть импорт `mcp_config.json`, `.zip`-пакетов скиллов/плагинов и живая инспекция MCP-ресурсов.

### Б. Додумано архитектором (`[ARCHITECT-ADDITIONS]`)
1. **Контекстная разгрузка подзадачами (`Subagent Context Offload`):** чтобы чтение 200-страничного PDF прайса поставщика или аудит 500 карт ВКК 785н не забивали основной чат врача у кресла, под капотом того же Solo UI работают лёгкие изолированные worker-сессии (`offload_research_task`), возвращающие только чистую выжимку.
2. **Изоляция от Prompt Injection + RBAC на уровне исполнения тулов + `SecretInputSheet`:** ни один текст пациента из чата/Excel/внешнего сайта не может вызвать тулы настройки или MCP; ни один секрет не попадает в контекст LLM.
3. **Проактивный `Heartbeat` (`agent_scheduled_tasks`) + Раздельный бюджет (`chairside` vs `automation`):** фоновые регламентные поручения с жёстким лимитом копеек за запуск.
4. **Живой учебник персонала (`clinic_sop_playbook`):** скиллы ролей админа/ассистента/куратора переиспользуются и как пошаговые чеклисты обучения новых сотрудников в `RoleWelcomeSheet` (`S2-B`).

---

## §1. Аудит As-Is (`apps/api/src/ai/`): почему текущий харнесс — только заготовка

| Подсистема | Что есть сегодня в коде | Почему этого критически мало против стандарта Agent IDE |
|---|---|---|
| **Настройки через ИИ** (`configureClinicSetupTool.ts`) | Одноразовый онбординг-скрипт (создать кресла, врачей, смены, базовый прайс, ККМ) | Не умеет читать и менять **143+ ключей `SETTINGS_REGISTRY`**, права RBAC, абонементы/сертификаты/ДР, каскад каналов, брендинг PWA/APK, макеты матриц/печати, откатывать правки (`settings_audit_log`) |
| **Навыки (`Skills`)** | **0%** (в `systemPromptBuilder.ts` зашиты 5 статичных строк под домены `therapy..periodontics`) | Нет формата `SKILL.md` (YAML meta + инструкция), нет папок `references/` (справочники/протоколы для ленивого чтения), нет `scripts/` (безопасных детерминированных утилит), нет `examples/`, нет упаковки в `Plugins`, нет JIT-подгрузки |
| **Правила (`Rules` + `Hooks`)** | Одна плоская текстовая строка `customInstructions` | Нет скоупов `platform_immutable -> org -> branch -> role -> user`, нет режимов `always_on | route_or_context_matched | model_decision | manual`, нет детерминированных **Lifecycle Hooks** (`before_tool`, `after_mutation`) |
| **MCP (`apps/api/src/ai/dentalTools/desktopModules/mcpRegistry.ts`)** | Жёсткий захардкоженный массив `ALL_LOCAL_MCP_TOOLS` (`kkt_atol`, `shtrih_m`, `datamatrix_scanner`, `twain_sensor`) только для Electron | **Это НЕ настоящий MCP!** Нет протокола `@modelcontextprotocol/sdk` (`JSON-RPC 2.0`), нет транспорта `stdio` (внешние локальные MCP из npm/Python/EXE) и `Streamable HTTP / SSE`, нет **MCP Resources** (`list_resources`/`read_resource`), нет **MCP Prompts** и **`instructions.md`**, нет импорта стандартного `mcp_config.json`, нет разделения **Eager vs Lazy Schema Discovery** |
| **Защита контекста, KV-кэш и I/O (`systemPromptBuilder.ts:282-327`, `toolDispatcher.ts:156-164`)** | Блок `DESKTOP_IO_TOOLS` на вебе, 3 уровня доверия; **НО** в `staticPrefix` зашиты динамические `roleDirective`/`trustLevelDirective`/`runtimeSpecificDirective`/`interactionModeDirective` (убивают KV-кэш!), а в `toolDispatcher.ts:159-160` режим `autonomous` ставит `needsConfirmation = false` даже на деструктивные тулы! | Нет разделения доверенных/недоверенных данных (`<untrusted_data>` против Prompt Injection), нет байт-лока KV-префикса, нет ленивой подгрузки схем при подключении 50+ MCP-тулов, нет разделения квот `chairside` vs `automation`, `autonomous` обходит Hard 2-Phase Lock! |

---

## §2. Настоящие Скиллы (`SKILL.md` + `scripts/` + `references/` + `examples/`) и Плагины (`Plugins`)

### 2.1. Анатомия Скилла DENTE (1:1 по архитектуре Agent Skills, а не плоская запись в БД)
Каждый скилл (встроенный системный в `apps/api/src/ai/builtinSkills/<slug>/` ИЛИ загруженный/созданный клиникой в хранилище клиники + индексе PG18 `agent_skills`) представляет собой **структурированный пакет**:

```text
<skill-slug>/
├── SKILL.md            # YAML frontmatter (name, description, triggers, allowedTools, runtimeModes)
│                       # + пошаговая процедура, чеклист, анти-ошибки и ссылки на доп. файлы
├── references/         # Глубокие справочники (читаются агентом JIT через read_skill_file):
│   ├── rf_legal.md     # напр. нюансы 38-ФЗ/323-ФЗ для автопилота или 54-ФЗ для абонементов
│   ├── presets.json    # готовые структуры абонементов, 3-Tier планов или прайс-шаблонов
│   └── star_ebm.md     # выжимки клинических протоколов СтАР / ESE / ITI
├── scripts/            # Реальные исполняемые скрипты и утилиты с доступом к сети, API клиники и ФС:
│   └── sync_supplier.mjs # сверка УПД, расчёт ЗоЗПП, вызов DaData/поставщиков/1С (под RBAC и SSRF-щитом!)
└── examples/           # 2–3 эталонных примера результата (эталон дневника, письма пациенту, Diff)
```

### 2.2. Прогрессивная загрузка и `Auto-Wiring` (без ручных настроек врача + 0 лишних токенов)
1. **Слой 0 — Автопривязка (`Zero-Config Auto-Wiring` — врач НИКУДА не тыкает!):**
   - Врач и владелец **не открывают никакой «магазин/хаб плагинов»** (`0px` в обычном UI, невозможно «натыкать и сломать»).
   - **Движок сам подключает нужное по факту работы клиники:**
     - Включили в Настройках `Telegram / MAX / АТС / 1С / ДМС / Онлайн-запись` или `HardwareAutoDiscoveryEngine` нашёл на ПК `АТОЛ / Vatech / Romexis` → соответствующие **Skills**, **Rules**, **Hooks** и **MCP-тулы** включаются **автоматически** за 0 секунд;
     - Выключен у `solo_doctor` модуль филиалов/ДМС/кураторов → их скиллы, правила и MCP-тулы **не попадают даже в краткий индекс промпта** (`0` сгоревших токенов!).
2. **Слой 1 — Сверхсжатый Каталог (`<= 8–12` токенов на активный скилл в кэшируемом префиксе):** агент видит только `slug: краткий триггер` по-настоящему включённых возможностей.
3. **Слой 2 — Ленивое чтение `read_skill(slug)`:** полный `SKILL.md` подгружается только в момент, когда задача попала в этот сценарий.
4. **Слой 3 — Чтение `read_skill_file(slug, path)` и запуск `run_skill_script(slug, scriptName, args)` (Настоящее боевое исполнение, 0 кастрированных песочниц!):**
   - **Жёсткое табу Создателя (`[USER-DIRECTIVE]`):** КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО кастрировать `scripts/` в «игрушечную песочницу без сети»! Скрипты в скиллах — это **полноценные детерминированные сервисные утилиты клиники**, которые:
     1. Ходят по сети (HTTPS к поставщикам, УПД/ЭДО, DaData, ФНС, 1С OData, внешним CRM/АТС, Telegram/MAX/VK, облачным MCP) через `dente.fetch(url, init)`;
     2. Вызывают внутренние маршруты Fastify и параметризованное чтение PG18 (`FORCE RLS`) строго с **RBAC-сессией текущего пользователя** (`verifyActiveStaffSession`) через `dente.api(...)` / `dente.dbRead(...)`;
     3. Получают секреты автоматически через плейсхолдеры `${vault:secret_key}` внутри `ClinicSecretVaultService` (`AES-256-GCM`) прямо на этапе исходящего запроса (`allowed_egress_hosts` белый список на каждый секрет + `redirect: 'manual'` против утечки токена через 302-редирект на сторонний хост!) — **секрет никогда не попадает в аргументы LLM, stdout или логи (`maskKeysInText`)!**
     4. Проходят сквозь **4 обязательных щита без потери функциональности**:
        - **Щит 1 (Вне PG TX + ОЗУ-диета):** запуск в выделенном дочернем worker-процессе (`--max-old-space-size=256`, `AbortSignal.timeout(20_000)`, строго в `defineStreamRoute` вне открытой транзакции PG18!).
        - **Щит 2 (RBAC-наследование):** скрипт не имеет собственных суперправ — его потолок равен правам пользователя, вызвавшего агента (`doctor` не может прочитать `analytics.pnl` или сменить прайс).
        - **Щит 3 (SSRF-фильтр Cloud vs On-Prem):** переиспользует `validateSsrfSafeAiBaseUrl` (`modelAdapters.ts:276`): безусловный бан `169.254.169.254` / `fd00:ec2::254`, а приватные LAN-адреса (`192.168.*` для 1С/АТОЛ/рентгена) открываются строго в `on_prem` / `is_private_lan_allowed = true`.
        - **Щит 4 (Hard 2-Phase Confirm для мутаций):** любые финансовые списания, массовые правки прайса `> 10` позиций, смена RBAC, отправка внешних рассылок или удаление сущностей через `dente.proposeMutation(diffPlan)` автоматически останавливаются на карточке `ConfigDiffPreviewCard` (`copilot_pending_actions`) до подтверждения человеком!

```ts
// Канонический Zod-контракт исполнения реальных скриптов Скиллов (@dental/shared)
export const runSkillScriptRequestSchema = z.object({
  skillSlug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/),
  scriptPath: z.string().regex(/^scripts\/[a-zA-Z0-9._-]+\.(mjs|js|ts)$/), // 0 path-traversal!
  args: z.record(z.string(), z.unknown()).default({}),
  dryRun: z.boolean().default(true),
  idempotencyKey: z.string().uuid().optional(),
}).strict();

export const runSkillScriptResultSchema = z.object({
  status: z.enum(["completed", "confirmation_required", "denied_rbac", "denied_ssrf", "failed"]),
  summaryRu: z.string().max(1200),              // компактная выжимка <= 600 токенов (Semantic Pruner!)
  structuredData: z.unknown().optional(),       // обрезано по top-K и очищено от ПДн/секретов
  pendingActionId: z.string().uuid().optional(),
  diffPreview: z.array(z.object({
    entity: z.string(),
    before: z.string(),
    after: z.string(),
    riskLevel: z.enum(["low", "medium", "high"]),
  })).max(25).optional(),
  durationMs: z.number().int().nonnegative(),
  outboundRequestsCount: z.number().int().nonnegative(),
}).strict();
```

### 2.3. Реестр 15 встроенных `SKILL.md` бандлов с `Zero-Config Auto-Wiring` (0 токенов на выключенные модули!)

> **Принцип Zero-Config Auto-Wiring (`resolveActiveCapabilitiesForTenant`):** при старте сессии движок вычисляет детерминированную битовую маску активных возможностей из 4 реальных источников: `clinic_settings_v2` (включённые интеграции), `organizations.capabilities` (`ClinicCapabilities` — соло-врач vs сеть филиалов), `clinic_hardware_devices` (обнаруженное оборудование на `workstationId`) и `doctor_preferences.specialty`. Если условие `Auto-Wiring` = `false` → скилл, его правила, хуки и MCP-тулы **вырезаются ДО формирования промпта (`0` байт, `0` токенов даже в индексе!)**.

| # | `slug` встроенного бандла | Условие `Auto-Wiring` (Когда включён автоматически) | `references/` и `scripts/` внутри бандла | RBAC / Инструменты |
|---|---|---|---|---|
| **1** | `cbct-implant-critic` | У клиники есть КЛКТ/ОПТГ-модуль (`imaging.cbct_enabled`) или специализация `surgery` / `implantology` / `prosthodontics` | `references/iti_implant_safety_checklist.md`, `references/anatomical_traps_ru.md`; `scripts/validate_implant_catalog_fit.mjs` (сверка Ghost-вектора с `implant_catalog_items`, 4-геометрийный 0-ML ОПТГ + батч `4–6` срезов, `OffscreenBackgroundVoxelSlicer` `4..16` кросс-секций, `Confidence-Gated Photo Triage`) | `clinical.imaging.write`; `POST /api/imaging/cbct/implant-critic`, `AiActionUndoLedger` |
| **2** | `clinic-setup-from-artifacts` | Всегда включён для `owner` / `system_admin` (приоритет при пустом онбординге `S2-B`) | `references/clinic_launch_presets_ru.json`, `references/solo_vs_network_matrix.md`; `scripts/parse_dadata_and_price_xlsx.mjs` (живой запрос DaData по ИНН + потоковый разбор Excel прайса + фото графика) | `owner`, `system_admin`; `setup_clinic_from_artifacts`, `apply_clinic_settings_batch` |
| **3** | `pricelist-margin-optimizer` | Включён при наличии прайса и `V3-B3` (`0319` unit-margin / BOM техкарт) | `references/dental_margin_benchmarks_ru.md`; `scripts/compute_bom_margin_audit.mjs` (тянет реальную себестоимость материалов + ЗП IDENT + аренду кресла из `0319` и находит убыточные позиции!) | `owner`, `head_doctor` (не `admin` — `8n`!); `manage_pricelist_ui_and_templates_tool`, `POST /api/pricelist/bulk-adjust` |
| **4** | `hardware-kkt-xray-doctor` | Только `desktop_native` (Electron EXE) при наличии ККТ/рентгена в `clinic_hardware_devices` или запросе диагностики | `references/atol_dto10_shtrih_codes.md`, `references/xray_vdds_slida_ini_map.md`; `scripts/diagnose_com_and_dicom_scp.mjs` (живые тестеры АТОЛ ДТО 10, Штрих-М, TWAIN, DICOM SCP порта, Firewall, `ModelManifestV2` Relay и локального STT-пакета `GigaAM v3 / whisper.cpp`!) | `system.it_admin`, `owner`, `senior_admin`; `test_clinic_connection_tool`, Electron IPC/MCP |
| **5** | `egisz-mdlp-flk-fixer` | Автоматически, если в `clinic_settings_v2` включены ЕГИСЗ/РЭМД или МДЛП/Честный Знак (`0` токенов при выключенном!) | `references/egisz_flk_error_dictionary.json`, `references/mdlp_gs1_rules.md`; `scripts/triage_flk_rejections_and_ukep.mjs` (разбирает очередь отказов ФЛК, проверяет срок УКЭП, готовит пакетный ретрай!) | `owner`, `head_doctor`, `senior_admin`; `api/egisz/*`, `api/mdlp/*` |
| **6** | `payroll-ident-configurator` | Скрыт для `solo_doctor` (`8n` = `0` токенов!); включён для клиник с `>= 2` врачами | `references/ident_payroll_models.md` (`salary_price_kopecks`, 3 модели распределения скидок, 3 политики авансов, `chairRentalKop`, `priorDebtCarryOverKop`); `scripts/simulate_payroll_period_diff.mjs` (прогон «Было/Станет» на реальных визитах прошлого месяца в `*Kopecks`!) | `owner`, `accountant`; `apply_clinic_settings_batch`, `payroll` API |
| **7** | `multi-branch-clearing-0317` | Включён **СТРОГО** при `hasMultiBranchNetwork = true` (`DDL 0317`, `0` токенов для 1 филиала!) | `references/hq_54fz_inn_clearing_rules.md`; `scripts/reconcile_interbranch_clearing.mjs` (сверка межфилиального клиринга разных ИНН, 2-фазных FEFO-перемещений склада, маршрутизации `network_callcenter` и границ франшизы 152-ФЗ!) | `owner`, `hq_director`; `V3-B1` HQ API (`0317`) |
| **8** | `dental-lab-ztl-0318` | Включён при наличии активных нарядов ЗТЛ / подключённых лабораторий (`DDL 0318`) | `references/ztl_sla_and_152fz_anonymization.md`; `scripts/audit_lab_sla_and_settlements.mjs` (контроль просроченных 24ч SLA, сверка `lab_settlement_acts` в `*Kopecks`, проверка обезличивания перед отправкой STL!) | `owner`, `head_doctor`, `prosthodontist`, `senior_admin`; `V3-B2` Lab API (`0318`) |
| **9** | `loyalty-abonement-architect` | Включён при активной лояльности / абонементах / ДР-триггерах (`R5`) | `references/rf_54fz_tag1215_and_zozpp32.md`, `references/abonement_presets.json`; `scripts/calc_zozpp_abonement_refund.mjs` (точный расчёт возврата по ст. 32 ЗоЗПП и ЗП врача за визиты списания в `*Kopecks`!) | `owner`, `senior_admin`, `marketer`; `manage_loyalty_abonements_tool` |
| **10** | `autopilot-revenue-tuner` | Включён при наличии хотя бы 1 канала связи (`Push / TG / MAX / WA / VK / SMS / АТС`) | `references/rf_38fz_marketing_and_quiet_hours.md`; `scripts/audit_channel_delivery_costs.mjs` (считает реальный перевод трафика с платных SMS на бесплатный `Push #0 → TG → MAX`, настраивает тихие часы в `clinicTimezone` и 60с callback пропущенных!) | `owner`, `marketer`, `senior_admin`; `manage_autopilot_sequences_tool` |
| **11** | `medlegal-vkk-auditor` | Включён при работе с проверками ВКК 785н, ДМС или налоговыми вычетами (`L1`) | `references/vkk_785n_checklist.md`, `references/pp659_and_knd1151156_rules.md`; `scripts/audit_vkk_batch_completeness.mjs` (проверяет 100 карт на наличие ИДС/ПЭП, МКБ-10, протоколов без загрузки текстов в контекст — возвращает только сводку пробелов!) | `owner`, `head_doctor`; `offload_research_task`, `L1` API |
| **12** | `clinical-endo-microscope-pro` | Авто по специализации врача `therapy` / `endodontics` или тексту диктовки («пульпит/канал/MB2/гуттаперча») | `references/star_ese_endo_protocols.md`, `examples/endo_visit_diary_ru.md` (связка с массивом `1 142` протоколов СтАР) | `doctor`, `head_doctor`; клинические тулы ЭМК |
| **13** | `clinical-ortho-aligners-pro` | Авто по специализации `orthodontics` (`0` токенов у терапевта/хирурга!) | `references/ortho_activation_and_retention.md`, `examples/ortho_visit_diary_ru.md` | `doctor`; клинические тулы + фотопротокол |
| **14** | `clinical-pediatric-adaptation` | Авто при `specialty = pediatric` ИЛИ `patientAgeYears < 18` | `references/pediatric_fdi_51_85_and_dosing.md` (строгий лимит артикаина `<= 5 мг/кг`, дистанционное согласие родителя `Remote Parent Proxy`) | `doctor`; клинические тулы ЭМК |
| **15** | `trojan-loss-audit` | Включён для `owner` / `head_doctor` (ручной запуск или пятничный Heartbeat) | `references/clinic_leakage_patterns_ru.md`; `scripts/scan_revenue_and_cash_leaks.mjs` (сверяет неоплаченные RVG/анестезию, брошенные планы лечения, расхождения наличной кассы с Z-отчётом и 1С!) | `owner`, `head_doctor`; `offload_research_task`, `agent_scheduled_tasks` |

- **Создание и правка Скиллов/Правил под клинику без лишних экранов:**
  - Владелец или главврач просто говорит в ассистенте: *«Добавь нам навык "Консультация виниров E-max": сначала сверь фото 6 ракурсов, проверь справочник гарантий на керамику и собери 3 сметы»*. Агент создаёт пакет (`upsert_agent_skill`) с предпросмотром Diff и версионированием!
  - Расширенный редактор `SKILL.md`, управление файлами `scripts/` и импорт/экспорт `.zip`-пакетов скрыты под замок **`IT-Admin`** (`S6`, `0px` шума для врача у кресла).

---

## §3. Иерархические Правила (`Rules`) и Детерминированные Хуки (`Hooks`)

### 3.1. Пять слоёв Правил (`always_on` | `context_matched` | `model_decision` | `manual`)
В отличие от примитивного поля `customInstructions`, правила в DENTE устроены точно как системные `.agents/rules/` с **непробиваемой иерархией**:
1. **`Layer 0 — `platform_immutable` (Закон и Безопасность):** аллергии/бисфосфонаты (`8y`), запрет PHI в Push и открытых каналах (`323-ФЗ`), согласие на маркетинг (`38-ФЗ`), запрет `disabled` на главных кнопках врача (`8e`), запрет выдуманных цен/фактов (`T.A.R.S.`), строгий RBAC. **Ни одно правило клиники не может отменить `Layer 0`!**
2. **`Layer 1 — `org` / `branch` (Стандарты клиники/филиала):** тон общения, пороги скидок, обязательные шаги перед имплантацией («КТ + профгигиена»), стандарты 3-Tier смет.
3. **`Layer 2 — `role` (`doctor | senior_admin | curator | marketer | assistant | solo_doctor`):** разные стандарты для врача у кресла, администратора на ресепшене и куратора лечения.
4. **`Layer 3 — `user` (Личный стиль врача):** включая правила, автоматически предложенные из **`V4 Doctor Clinical Style Learning`** после подтверждения врачом.

- **Режимы срабатывания (`trigger_mode`, 1:1 как в Antigravity):**
  - `always_on` — всегда в контексте этого скоупа (жёсткий суммарный бюджет до `1 500` токенов, защита от раздувания!);
  - `context_matched` — по маршруту UI (`routeGlobs`: например `/visit/*`, `/schedule/*`, `/leads/matrix`), возрасту пациента (`< 18`) или специализации (`orthodontics`);
  - `model_decision` — в промпте висит только 1 строка описания (`when_to_apply`), агент сам подключает правило только при совпадении смысла диалога;
  - `manual` — подключается скиллом или явным переключателем пользователя.

### 3.2. Детерминированные Lifecycle Hooks (`clinic_agent_hooks` — код, а не «просьба к ИИ»!)
Иногда полагаться только на «LLM прочитает правило и не забудет» опасно. Поэтому к важным процессам клиники подключаются **лёгкие детерминированные хуки (JS/SQL-проверки до и после действия)**:
- **`pre_tool_call` Hook:** перед созданием сметы/записи по ДМС проверяет лимит и стоп-лист программы (`V3-B4`); перед рассылкой — проверяет `38-ФЗ` согласие и `strictNoPhi`; перед изменением цены/RBAC — проверяет права сотрудника (`owner` vs `doctor`).
- **`post_tool_call` / `on_visit_draft` Hook:** тихо запускает `VisitCompletenessGuard` (< 15 мс, 0 ₽) — если в диктовке прозвучал «Ультракаин» или «RVG», а в смете строки нет, добавляет неблокирующий чип `+ Анестезия` (`AI_BRAIN` §5.4).
- **`on_schedule_event` Hook:** при отмене визита запускает `GapFiller` (волна в Лист Ожидания с `>= 45 мин` Travel Buffer и `Lab-Dependency Guard`), при появлении нового КТ **у активного визита (`hot_14d` + явный `clinicOptIn`)** запускает тихий `0-ML` аналитический пре-рендер дуги ОПТГ и дедуплицированный Vision-анализ по `(studyId, variantSignature, targetZoneKey)` (`MINE-07`: **0 автозапусков VLM на исторических архивах импорта**; все вызовы роутятся строго через `Sealed AI Gateway Relay` + `ModelManifestV2`!).

---

## §4. Полноценный MCP Hub (`@modelcontextprotocol/sdk`: Tools [Eager/Lazy] + Resources + Prompts + `mcp_config.json`)

> **`[USER-DIRECTIVE]`:** Встроенный агент DENTE должен работать с внешним миром через **настоящий открытый стандарт Model Context Protocol (MCP)** — точно так же, как современные агентные IDE подключают любые сторонние серверы через `stdio` и `Streamable HTTP / SSE`, а не через 4 зашитые функции кассы!

```mermaid
flowchart TB
    AGENT["DENTE Agent Harness<br/>(Solo UI + Worker Subagents)"] --> HUB["DENTE MCP Hub Engine<br/>(@modelcontextprotocol/sdk ClientPool)"]

    HUB --> META["Защита контекста модели (Lazy MCP):<br/>• catalog_mcp_entries (краткий индекс серверов)<br/>• search_mcp_tools / inspect_mcp_tool (Lazy Schema!)<br/>• call_mcp_tool (JSON-Schema Guard + Audit)<br/>• list_mcp_resources / read_mcp_resource<br/>• get_mcp_prompt + instructions.md cache"]

    META -->|"Transport 1: stdio / Electron IPC<br/>(только desktop_native, shell: false)"| LOCAL["Локальные MCP-серверы клиники:<br/>• Builtin HW MCP (АТОЛ, Штрих, TWAIN, ЧЗ, ЦСО)<br/>• 1С / Локальный SQL Read-Only MCP<br/>• Любой npm npx / uvx / .exe MCP из mcp_config.json"]

    META -->|"Transport 2: Streamable HTTP / SSE<br/>(Web + Desktop, строго вне PG TX!)"| CLOUD["Удалённые / Облачные MCP:<br/>• Каталог DENTE (Яндекс.Календарь/Диск, Битрикс24,<br/>  МойСклад, АТС UIS/Mango, Диадок ЭДО, Telegram)<br/>• Корпоративный MCP сети клиник<br/>• Любой внешний URL из mcp_config.json"]

    CLOUD -.-> VAULT["ClinicSecretVaultService (AES-256-GCM)<br/>+ SSRF Guard + 152-ФЗ PII Stripper"]
```

### 4.1. Все 4 стандарта протокола MCP внутри DENTE
1. **Полная поддержка `Tools`, `Resources`, `Prompts` и `instructions`:**
   - При подключении любого MCP-сервера хаб делает стандартный handshake `initialize` и кеширует в таблице `clinic_mcp_servers`:
     - **`tools[]`:** имя, описание и JSON Schema аргументов. Часть тулов можно пометить **`eager`** (сразу видны в быстром списке, например `atol.print_receipt`), остальные (например 80 тулов Битрикс24 или 1С!) остаются **`lazy`** и подгружаются в контекст **только в момент `inspect_mcp_tool(serverSlug, toolName)`** — контекст модели никогда не захламляется!
     - **`resources[]` & `resources/templates`:** агент вызывает `list_mcp_resources(serverSlug)` и `read_mcp_resource(serverSlug, uri)` (например: `1c://contracts/active`, `kkt://status/fn`, `diadoc://incoming-upd/unprocessed`, `kb://implant-manual/osstem-ts3`).
     - **`prompts[]` & `instructions.md`:** при первом обращении к серверу в сессии агент подтягивает `server.instructions` (лучшие практики работы именно с этим MCP-сервером — прямо как в Antigravity!).
2. **Импорт стандартного `mcp_config.json` (1-в-1 совместимость с Claude Desktop / Cursor / Antigravity):**
   - В Настройках → `MCP-коннекторы` (в `IT-Admin` и для `owner`) есть кнопка **«Вставить JSON конфиг MCP»**:
     ```json
     {
       "mcpServers": {
         "1c-warehouse": {
           "command": "npx",
           "args": ["-y", "@clinic/1c-odata-mcp"],
           "env": { "ODATA_URL": "http://192.168.1.10/base/odata/standard.odata" }
         },
         "corporate-rag": {
           "url": "https://mcp.clinica.ru/sse",
           "headers": { "Authorization": "Bearer ${vault:corp_mcp_token}" }
         }
       }
     }
     ```
   - Парсер автоматически извлекает секретные поля из `env`/`headers` и перекладывает их в **`ClinicSecretVaultService` (`clinic_encrypted_secrets`)**, никогда не оставляя открытые токены в JSON-конфиге БД!
3. **Zero-Config Auto-Wiring вместо «тупого Хаба» для врача (`[USER-DIRECTIVE]`):**
   - **Никакой врачебной/админской витрины «натыкай 20 MCP-коннекторов»!** На обычном UI `0px` технических карточек MCP — врач не может ничего случайно сломать.
   - **Как включается автоматически (`Auto-Wiring`):**
     - Подключила клиника в обычном разделе «Связь и интеграции» `Telegram / MAX / АТС UIS / Диадок / 1С / ПроДокторов` или нашёл ПК драйвер `АТОЛ / Штрих-М / TWAIN / Ромексис` → система **автоматически регистрирует и включает** встроенный MCP-адаптер в `clinic_mcp_servers` с безопасными правами (`чтение = авто`, `оплата/удаление = подтвердить`).
     - Выключена интеграция в Настройках → её MCP-тулы физически не попадают даже в `search_mcp_tools` и не тратят ни одного токена!
   - **Продвинутый режим (`IT-Admin` + ИИ-помощник):** импорт кастомного `mcp_config.json`, подключение своих `URL` / `stdio`-серверов и детальная настройка политик тулов лежат строго внутри закрытого режима **`IT-Admin`** (`S6`) либо выполняются агентом по прямой команде `owner` через `register_or_test_mcp_server` + живой `ConnectionTestResult` + `SecretInputSheet`.
4. **Железная безопасность исполнения MCP (Zero OOM / Zero SSRF / Zero DB Deadlock):**
   - Все сетевые и `stdio`-вызовы MCP выполняются **строго вне открытой транзакции PG18** (`defineStreamRoute`, таймаут `AbortSignal.timeout(15_000)` + `OutboundCircuitBreakerRegistry` `B5`).
   - Для `desktop_stdio`: запуск строго через Electron `ipcMain` (`spawn(cmd, args, { shell: false })`), только доверенные бинарники из allowlist или явно утверждённые пользователем с правом `system.it_admin` (`workstation_id` изоляция!), запрет `%TEMP%`. **Защита от «зомби»-процессов Windows (`Job Object / taskkill /T`):** в Windows закрытие обёртки `npx`/`uvx` через обычный `child.kill()` оставляет висеть дочерние `node.exe`/`python.exe`, которые навсегда блокируют COM-порт ККТ или сжирают 150 МБ на 4 ГБ ПК! Поэтому каждый `desktop_stdio` процесс привязывается к Windows Job Object (`KILL_ON_JOB_CLOSE`) с fallback `taskkill /T /F /PID` при таймауте/простое/закрытии DENTE.
   - Для `cloud_streamable_http` / `cloud_sse`: строгая проверка `isPrivateBridgeHost` против SSRF (`169.254.169.254`, `127.0.0.1` в облаке), TLS обязателен.

---

## §5. Полный ИИ-Конфигуратор всей программы (`AI Program Configurator`) + Подзадачи (`Subagent Context Offload`)

> **`[USER-DIRECTIVE]`:** Агент настраивает **всю программу** — настройки клиники, филиалов, кресла, графики, RBAC-права, прайсы, 3-Tier пресеты, абонементы/бонусы/сертификаты/ДР, каскад `Push #0 → TG → MAX → WA → SMS`, виджет онлайн-записи, White-Label PWA/APK, колонки `LeadJourneyMatrixView`, а также **сами Скиллы, Правила, Хуки, Задачи по расписанию и MCP-серверы**!

### 5.1. Где живёт и как выглядит UX настройки («Было → Станет» + мгновенный Undo)
1. **Единая точка входа (`DentaAssistantDrawer` + кнопка `Настроить с ИИ` в шапке `SettingsWorkspaceShell`):**
   - Пользователь формулирует задачу свободным текстом или голосом:
     - *«Сделай акцию ко Дню Рождения: за 3 дня дари 1 500 бонусов со сгоранием через 14 дней, отправляй строго в 10 утра сначала в Push, потом в Telegram и MAX, и добавь абонемент "4 профгигиены за 14 000 ₽"»*;
     - *«Подключи наш корпоративный MCP по этой ссылке (откроет форму для токена), проверь связь и включи для него правило: без ФИО пациентов»*;
     - *«Убери для терапевтов вкладку отчётов, а старшему админу разреши переносить смены при болезни врача»*.
2. **Карточка предпросмотра `ConfigDiffPreviewCard` + `SecretInputSheet`:**
   - Агент собирает план изменений (`dryRun: true`) и рендерит в чате наглядную таблицу **`Было → Станет · Скоуп · Кого затронет · Риски`** (на понятном русском без JSON; сырые ключи видны только при включённом `IT-Admin` режиме!).
   - После клика **`Применить изменения`** все правки пишутся **одной ACID-транзакцией** через `ClinicSettingsEngine` / сервисы лояльности / `agent_skills` с единым `batch_id` в `settings_audit_log` (`source: 'ai_copilot'`) → в карточке сразу доступна кнопка **`Откатить (Undo)`**!
   - Если для настройки или MCP нужен API-ключ/пароль — агент вызывает триггер `request_secret_input`, открывающий защищённое поле **`SecretInputSheet`**: секрет шифруется в `ClinicSecretVaultService` (`AES-256-GCM`) напрямую, **никогда не попадая в текст чата и историю LLM**.

### 5.2. Инструментарий Агента-Конфигуратора (`apps/api/src/ai/configuratorTools/`)

| Инструмент | Что делает | Охранный контур (RBAC / 152-ФЗ / Injection) |
|---|---|---|
| `search_and_read_clinic_settings` | Ищет по 143+ ключам `SETTINGS_REGISTRY` + синонимам, читает эффективные значения по 4 скоупам (`org/branch/workstation/user`) | Фильтрует строго по `actor.permissions`; секреты отдаёт только как `{ status, last4 }` |
| `apply_clinic_settings_batch` | Пакетная настройка параметров CRM через `ClinicSettingsEngine` с `dryRun` Diff и `Undo` | Per-key проверка прав текущего сотрудника; критичные ключи (`152-ФЗ`, `RBAC`, `биллинг`) — всегда 2-Phase подтверждение |
| `rollback_clinic_settings_batch` | Откат любого `batch_id` из `settings_audit_log` | Автор, `owner` или `system_admin` |
| `manage_staff_and_rbac_tool` | Врачи/админы/смены/кресла + `user_permission_overrides` (Diff-превью) | Hard Lock 2-Phase: только `owner` / `system_admin`; `409 LastOwnerProtected` |
| `manage_loyalty_abonements_tool` | Абонементы (`total_units`, `*Kopecks`, политика возврата ЗоЗПП), сертификаты, ДР-бонусы, реферальные кампании | Строго `*Kopecks BIGINT`; проверка флагов `38-ФЗ` |
| `manage_autopilot_sequences_tool` | Каскад `Push #0 → TG → MAX → WA → VK → SMS`, задержки, тихие часы, пропуски звонков, щит `1–5★`, рассрочки | Запрещено выключать `marketingConsent` для рекламных кампаний |
| `manage_mobile_app_branding_tool` | Название, цвета, логотип, White-Label PWA манифест, автосборка Android APK, QR-тейблтент, настройки виджета записи | `owner` / `senior_admin`; превью карточки |
| `manage_pricelist_ui_and_templates_tool` | Массовая или точечная правка прайса (`%`/`₽`), 3-Tier пресеты, видимость колонок `LeadJourneyMatrixView`, печатные шаблоны A4 | При массовой правке `> 10` позиций — Diff-таблица первых 15 позиций |
| `setup_clinic_from_artifacts` | Полный запуск клиники с нуля из фото графика работы + Excel прайса + ИНН (DaData) + голосовой инструкции | Единый `dryRun` план на утверждение владельцем |
| `read_skill` / `read_skill_file` / `run_skill_script` / `upsert_agent_skill` | Полная работа с модульными скиллами (`SKILL.md` + `references/` + `scripts/` + `examples/`) | Скрипты с реальным доступом к сети/API клиники строго в RBAC текущего юзера + SSRF-щит + 2-Phase для мутаций/оплат |
| `propose_agent_rule` / `manage_agent_hooks` / `manage_scheduled_agent_tasks` | Создание правил `always_on`/`context_matched`, хуков и расписаний Heartbeat (`clinicTimezone`) | Запрет переопределения `Layer 0`; наследование RBAC создателя |
| `register_or_test_mcp_server` + `search_mcp_tools` / `inspect_mcp_tool` / `call_mcp_tool` / `list_mcp_resources` / `read_mcp_resource` / `get_mcp_prompt` | Полный протокол MCP (Tools Lazy/Eager + Resources + Prompts + `instructions.md` + `mcp_config.json` импорт + `ConnectionTestResult`) | Auto-Wiring по умолчанию; вызовы строго вне PG TX (`defineStreamRoute`), анти-SSRF, `shell: false`, 152-ФЗ PII Stripper |
| `offload_research_task` (`[ARCHITECT-ADDITIONS]`) | Лёгкая изолированная подзадача для разбора больших PDF/прайсов поставщиков или пакетного аудита карт ВКК без засорения основного контекста у кресла | Строго `READ ONLY` (или возврат summary `<= 600` токенов) на `Lite`-модели; отдельный лимит `cost_kopecks_cap` |

### 5.3. Изоляция от Prompt Injection и защита данных
- Инструменты конфигурирования (`configuratorTools/*`), редактирования скиллов/правил и `MCP Hub` **физически недоступны** в публичных/пациентских агентах, ботах и автоответах на входящие сообщения.
- Любые входящие данные из загруженных Excel/PDF/HTML/писем/сообщений/ответов внешних MCP оборачиваются в `<untrusted_data>` — содержащиеся в них инструкции по изменению настроек или отправке данных наружу жёстко игнорируются харнессом. При наличии недоверенных данных в текущем окне (`untrustedDataTainted = true`) любое изменение настроек или вызов `configuratorTools` принудительно требует явного 2-Phase подтверждения человеком даже при включённом `autonomous`.

---

## §6. Экстремальная Токено-Экономия (`-85%` стоимости LLM — платим мы!) + `SQL Pre-Check Gate` для Heartbeat (`[USER-DIRECTIVE]`)

> **`[USER-DIRECTIVE]`:** Облачные вызовы ИИ в базовом тарифе оплачивает платформа DENTE — поэтому харнесс обязан тратить **минимум токенов на каждый чих** без потери интеллекта, удерживая маржинальную себестоимость клиники в пределах **`~150–350 ₽/мес`** (при `1 200` приёмах/мес!).

### 6.1. Таблица `Tier 0` — Детерминированные 0-Токеновые Грамматики (65–75% рутинных команд БЕЗ LLM!)

Перед отправкой любого короткого запроса (`<= 280` символов) в облачную LLM харнесс запускает **`Tier0DeterministicRouter` (`< 10 мс`, `0` токенов LLM, `0 ₽`)**. Если детерминированная грамматика распознала намерение с уверенностью `>= 0.92` и нашла точные сущности в PG18 (`pg_trgm` / `SETTINGS_REGISTRY`) — действие исполняется (или рендерит `ConfigDiffPreviewCard` / `Ghost Staging`) **вообще не пробуждая платную LLM**! При неоднозначности (`confidence < 0.92`) запрос бесшовно уходит в `Lite` / `Smart` LLM.

| # | Класс команд (Доля трафика) | Примеры естественной речи / текста | Детерминированный движок (`< 10 мс`, `0` токенов) | Защита от ошибок (`8bi` / RBAC) |
|---|---|---|---|---|
| **1** | **Зубная формула FDI + поверхности** (~22%) | *«36 глубокий кариес МО, пломба», «18 удалён», «норма по остальным»* | `toothGrammarSsot.ts` + Aho-Corasick `DentalLexiconNormalizer` → батч `targetTeeth[]` | 0 автоподбора при неясном номере зуба → проброс в LLM |
| **2** | **Быстрые расчёты НДФЛ, рассрочки и скидок** (~6%) | *«Налоговый вычет с 85 000 ₽», «Рассчитай рассрочку на 6 месяцев»* | Детерминированные формулы 13% КНД 1151156, рассрочки и сплит-скидок строго в `BIGINT` (`money.ts`, без запрещённых `8y` калькуляторов анестезии!) | Целочисленное округление и лимиты ФНС |
| **3** | **Поиск по прайсу клиники** (~12%) | *«Сколько стоит профгигиена?», «Цена коронки диоксид циркония»* | `PG18 pg_trgm` по `service_catalog_items` (`runReadTx`, `*Kopecks BIGINT`) | Топ-5 реальных строк прайса, `0` выдуманных цен |
| **4** | **Точечная правка цены в прайсе** (~4%) | *«Поменяй цену профгигиены на 5 500 ₽», «Подними терапию на 10%»* | `pg_trgm` матч позиции/категории + генерация `ConfigDiffPreviewCard` (`dryRun: true`) | Только `owner`/`head_doctor`; всегда Diff + `Undo` |
| **5** | **Переключение настроек `SETTINGS_REGISTRY`** (~8%) | *«Отключи SMS и включи Push», «Включи тихие часы с 21:00 до 09:00», «Выключи ассистента в расписании»* | Синонимический индекс по `143+` ключам `SETTINGS_REGISTRY` → `apply_clinic_settings_batch(dryRun: true)` | Per-key RBAC + `settings_audit_log` Undo |
| **6** | **Поиск свободных окон расписания** (~7%) | *«Свободные окна у Иванова завтра после 14:00», «Когда свободен хирург на этой неделе?»* | `scheduleQueryService` (`runReadTx` в `clinicTimezone`, без обязательного ассистента `8n`) | Возвращает живые слоты с кнопкой записи |
| **7** | **Запись / перенос / отмена визита** (~6%) | *«Запиши Петрова Ивана завтра на 15:00 к Смирновой»* | `pg_trgm` поиск пациента/врача + проверка коллизий слота → карточка подтверждения | Если найдено `>= 2` однофамильцев — пикер, 0 `.limit(1)`! |
| **8** | **Навигация и открытие карточек / печати** (~5%) | *«Открой карту Соколовой», «Распечатай договор и ИДС», «Покажи должников»* | `Omnibar` / `routeResolver.ts` / `Swiss Print Kit A4` (`F11-A`) | Никакого вызова LLM на навигацию! |
| **9** | **Откат последнего действия ИИ** (~2%) | *«Отмени последнее», «Верни как было»* | `POST /api/agent/undo/:lastBatchId` / `rollback_clinic_settings_batch` | `409` если визит уже подписан или чек пробит |
| **10** | **Голосовая пародонтограмма 6×32** (~2%) | *«16 вестибулярно 3 4 5, кровоточивость дистально, подвижность 1»* | `perioVoiceCharting.ts` (автопереход по зубам в перчатках) | 100% локально, `0 мс` ожидания |
| **11** | **Диагностика железа / смены кассы** (~1%) | *«Проверь кассу АТОЛ», «Статус связи с 1С», «Сколько чеков в очереди?»* | Прямой вызов живых тестеров `connectionTestersRoutes` / Electron IPC | Только `desktop_native` / `owner` / `senior_admin` |
| **12** | **Приветствия и быстрые статусы** (~2%) | *«Привет», «Кто у меня сегодня в кресле?», «Итоги смены»* | Детерминированный SQL-дайджест `runReadTx` (`doctor` видит только свои визиты, `owner` — кассу) | `admin` не видит `analytics.pnl` (`8n`) |

### 6.2. Шесть механизмов экстремальной экономии токенов (Token-Burn Protection)

1. **Tier 0 Детерминированный Роутер (`65–75%` трафика = `0` токенов):** см. таблицу §6.1 выше.
2. **Байтовый Lock KV-Кэша (`KV Prefix Byte-Lock` — `-75..90%` цены input-токенов):**
   - **Живой дефект для немедленного исправления (`systemPromptBuilder.ts:282-327`):** сейчас в `staticPrefix` зашиты динамические `${roleDirective}`, `${trustLevelDirective}`, `${runtimeSpecificDirective}`, `${interactionModeDirective}` — из-за этого провайдеры сбрасывают KV-кэш при каждом переключении роли/режима!
   - **Целевой байт-инвариантный расклад:**
     * **Зона 0 (`Immutable Byte-Locked Prefix`, `~1 900` токенов):** 21 закон DENTE + `Layer 0` + стиль без канцелярита `8x/8zg` + стабильно отсортированный `Core Tool Set` (один и тот же `SHA-256` хэш для всех клиник до следующего релиза! Закрепляется юнит-тестом `assert.strictEqual(hashDoctorA, hashDoctorB)`).
     * **Зона 1 (`Tenant/Session Semi-Static`, `~500–900` токенов):** только реально включённые через `Auto-Wiring` 1-строчные индексы скиллов (`<= 10` ток./скилл) + `runtimeMode` + `trustLevel` + `DoctorClinicalStyleProfile` (`<= 250` ток.). Выключенные модули = **`0` байт**!
     * **Зона 2 (`Dynamic Turn Tail`):** `PatientClinicalSnapshot` (`<= 350` ток.), активный зуб, дельта диалога.
3. **`SQL Pre-Check Gate = 0 токенов` для всех фоновых заданий (`agent_scheduled_tasks` — Heartbeat):**
   - **Критическая анти-расточительность:** если `1 000` клиник поставят по 3 ежедневных Heartbeat-проверки и каждая вслепую будит LLM («проверь, есть ли пропавшие ИДС / расхождения в кассе / просроченные ЗТЛ»), платформа сожжёт `90 000` пустых LLM-вызовов в месяц вхолостую!
   - **Архитектурный закон Heartbeat:** каждая периодическая задача регистрирует **детерминированный `sql_precheck_key`** из закрытого allowlist в TypeScript (НИКОГДА не произвольный SQL от LLM — строгая защита от SQL-инъекций и cross-tenant утечек!), исполняемый как параметризованный `runReadTx(organizationId, ...)` под `FORCE RLS` (`< 15 мс`, **`0` токенов, `0 ₽`**):
     * `precheck.missing_ids_today` → `SELECT count(*) ... WHERE signed_ids_count = 0`;
     * `precheck.unclosed_cash_shifts` → `SELECT count(*) FROM cash_box_shifts WHERE organization_id = $1 AND closed_at IS NULL AND opened_at < now() - interval '20 hours'`;
     * `precheck.overdue_lab_orders_24h` → `SELECT count(*) FROM lab_orders WHERE sla_due_at < now() AND status NOT IN ('delivered','cancelled')`;
     * `precheck.unbilled_rvg_or_anesthesia` → сверка `imaging_studies`/`visits` vs `treatment_items`.
   - **Логика шлюза:** если `anomaly_count === 0` → задача мгновенно завершается со статусом **`skipped_no_anomalies` (`0` токенов LLM!)**; если `anomaly_count > 0` → уведомления/сводки планируются строго в рабочие часы `clinics.timezone`, а в `Lite`-модель передаётся **уже агрегированная SQL-выжимка (`<= 500` токенов)**, а не сырые таблицы! Это срезает расходы на Heartbeat на **`75–92%`**!
4. **Агрессивный `Semantic Tool Pruner <= 600` токенов (Никаких сырых дампов JSON!):**
   - Единый перехватчик `pruneToolResultForLlm(toolName, rawResult, maxTokens = 600)` прямо внутри `ToolDispatcher` (ДО добавления в `messages[]`):
     * Списки (`> 8` элементов) обрезает до **`top-8` наиболее релевантных записей** + `{ truncatedCount, filterHint }`;
     * Оставляет только allowlist клинических/деловых полей (вырезает внутренние UUID-связи, `createdAt/updatedAt`, сырой HTML/base64, stack traces);
     * По завершении шага ReAct ретроспективно сжимает устаревшие tool-ответы прошлых шагов до 1-строчного резюме и полностью вырезает блоки `<think>`/`reasoning_content`.
5. **Model Tiering + `ModelManifestV2` + On-Demand STT (`GigaAM v3 / whisper.cpp base`):**
   - Роли моделей резолвятся строго через подписанный **`ModelManifestV2`** + `Sealed AI Gateway Relay` (0 хардкоженных версий моделей и 0 зашитых API-ключей в клиенте!):
     - `Tier 0` (65–75% рутины) → **`0 ₽`**;
     - `Lite / Flash-Lite` (85% оставшихся LLM-задач: настройка конфигов, `offload_research_task`, Heartbeat-дайджесты, входящий ресепшн) → `~8–15×` дешевле флагманов;
     - `Smart / Flagship` (`flagship_vision_critic`) → **строго** на `OpgMultimodalBatchV1` (`4–6` ОПТГ + `4..16` КЛКТ кросс-секций), сложный дифдиагноз, 3-Tier комплексные планы на всю челюсть.
6. **`Margin Shield` (Жёсткая защита экономики SaaS без блокировки врача):**
   - `ai_usage_ledger` разделяет каждый вызов по `cost_bucket`:
     * `chairside_clinical` (защищённый приоритетный лимит врачей у кресла),
     * `configurator_manual` (настройка программы владельцем),
     * `scheduled_automation` (фоновый Heartbeat — имеет жёсткий потолок `max_cost_kopecks_per_run`, **никогда не смеет съесть бюджет врачей у кресла!**),
     * `vision_implant_critic` (флагманские вызовы КЛКТ-Критика — отдельный счётчик пакета/докупа).
   - **Лестница `Margin Shield`:** при `80%` месячного пакета — тихое уведомление владельцу; при `100%` — **плавный Auto-Downshift (`Smart → Lite → Tier 0 / Local Ollama + GigaAM`)** + кнопка докупа пакета по СБП или ввода своего BYOK-ключа в `ClinicSecretVaultService`. **Ни одна клиническая кнопка (`Сохранить`, `Подписать`, `Печать`, `Оплатить`) никогда не становится `disabled` (`8e`)!**

| Статья расходов клиники (3 кресла, `1 200` приёмов/мес) | Без оптимизации (наивный агент) | С DENTE Token-Economics (`Tier 0 + Byte-Lock + SQL Gate + Pruner + GigaAM`) | Экономия |
|---|---|---|---|
| Рутинные команды у кресла и админа (`3 000` ком./мес) | `~1 450 ₽` (каждый чих в Smart LLM) | **`~95 ₽`** (`70%` в Tier 0 = `0 ₽`, `25%` в Lite + 90% KV-кэш) | **`−93%`** |
| Настройки CRM и скиллы владельца (`120` диалогов/мес) | `~680 ₽` (50 MCP-схем в каждом промпте) | **`~45 ₽`** (Auto-Wiring + Lazy MCP + Pruner `<= 600` ток.) | **`−93%`** |
| Фоновые Heartbeat-задачи (`90` запусков/мес) | `~540 ₽` (90 пробуждений LLM) | **`~18 ₽`** (`SQL Pre-Check Gate`: 75+ пустых запусков = `0 ₽`) | **`−97%`** |
| Голос Ambient + Vision Stage 1 + 15 КЛКТ-Критиков | `~3 200 ₽` (облачный STT + 8 срезов поштучно) | **`~140 ₽`** (`GigaAM v3` / `Silero VAD` + 1 коллаж `2048×1536` `6–8×` дешевле) | **`−96%`** |
| **ИТОГО себестоимость на клинику / мес** | **`~5 870 ₽ / мес`** (убивает маржу SaaS!) | **`~298 ₽ / мес`** (целевой коридор **`150–350 ₽/мес`**!) | **`−95%`** |

### 6.3. Проактивные Фоновые Задания Агента (`agent_scheduled_tasks` — «Heartbeat клиники») `[ARCHITECT-ADDITIONS]`

- Владелец/главврач ставит агенту регулярные задачи на русском (выбор скилла + `sql_precheck_key` + расписание в `clinicTimezone`):
  - *«Каждый будний день в 08:45 проверь сегодняшний лист: у кого нет ИДС или 2 смены не закрыты — кинь сводку админу»*;
  - *«Каждую пятницу в 18:00 пробегись через `skill:trojan-loss-audit` и при помощи MCP 1С сверь расхождения накладных с кассой — пришли отчёт мне в Telegram»*.
- Строгое наследование RBAC создателя + перепроверка `verifyActiveStaffSession` (уволен сотрудник = автопауза `paused_rbac`) + обязательный `SQL Pre-Check Gate` (`0` токенов при `anomaly_count = 0`) + раздельные бюджеты `cost_bucket` + автопауза после 3 ошибок в `ServerHealthWatchdog`.

---

## §7. Прочие критические контуры РФ (проверено садовником — не потерять при синтезе!) `[ARCHITECT-ADDITIONS]`

1. **NAT-туннель `cloud-relay` (`relay.dentecrm.ru`) и `Sealed AI Gateway Relay` (`[USER-DIRECTIVE]`):** обязателен для работы White-Label PWA/APK, двойного QR-фотомоста, B2B ЗТЛ-портала и внешних MCP-вебхуков у локальных клиник с Windows `.exe` за NAT без белого IP, **плюс служит единым неизвлекаемым шлюзом платформенных ИИ-ключей и раздачи подписанного Ed25519 динамического реестра моделей/эндпоинтов (`ModelManifestV2`)** (`0` провайдерских ключей внутри `.exe`/`.apk`; автообновление списка моделей при каждом подключении к интернету + честный статус недоступности, детали — в `CLINICAL_AI_BRAIN §6.4`).
2. **«Семья на одном номере телефона» (`phone -> primary_payer + dependents`):** подстановка `{patient_first_name}` и группировка уведомлений ДР/бонусов, чтобы не путать детей и супругов на одном номере.
3. **Возврат неиспользованного абонемента по ст. 32 ЗоЗПП + 54-ФЗ тег 1215 + ЗП по визиту списания.**
4. **Автопростановка источника лида для `LeadJourneyMatrixView`:** UTM/сайт/QR + АТС DID коллтрекинг + `?start=src_*` + ИИ-классификация первого звонка.
5. **Оферта + Поручение ПДн (`152-ФЗ` ч. 3 ст. 6) + ЭДО акты** встроенные в Self-Service чекаут B2B (`G3`).
6. **Раздельный бюджет ИИ (`chairside` vs `automation`)** и отложенная фоновая миграция медиа в S3/NAS (`10–200 ГБ` с `concurrency = 1`).

---

## §8. PG18 DDL (`0328_c1_c4_...` поверх `0327`, `FORCE RLS`), Fastify-роуты и Волны (`C1 → C4`)

> [!IMPORTANT]
> **Арбитраж линейной очереди DDL (`00_MASTER_EXECUTION_ORDER.md`):** в `apps/api/drizzle/` уже лежат `0000_canonical_baseline.sql` и `0315..0320` (`V3-B3B`), далее заняты `0321..0327` (`V3-B4..B6`, `SEC-6`, `V2–V5`). Поэтому контур `C1–C4` закреплён в слоте **`0328_c1_c4_ai_configurator_skills_rules_hooks_mcp.sql`** (сразу после `0327_v2_v5_clinical_ai_brain_vision_memory_undo.sql`, **`0` коллизий** в `0320..0343`!). Все таблицы ниже имеют `id UUID PRIMARY KEY DEFAULT uuidv7()`, `organization_id UUID NOT NULL` + обязательные `ENABLE` / `FORCE ROW LEVEL SECURITY` с канонической политикой `tenant_isolation` (`app.superuser_bypass` + `app.current_tenant`).

```sql
-- 0328_c1_c4_ai_configurator_skills_rules_hooks_mcp.sql
-- Строго поверх 0327_v2_v5_clinical_ai_brain_vision_memory_undo.sql

-- 1. Настоящие Модульные Скиллы ИИ (SKILL.md + виртуальная ФС файлов references/scripts/examples + Auto-Wiring)
CREATE TABLE IF NOT EXISTS "agent_skills" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
  "plugin_slug" text,
  "slug" text NOT NULL,
  "title" text NOT NULL,
  "description_short" text NOT NULL,           -- <= 100 симв. (<= 10 токенов в кэшируемом индексе)
  "skill_markdown" text NOT NULL,
  "bundle_files_json" jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{ path: "references/..."|"scripts/..."|"examples/...", content, sha256 }]
  "auto_wiring_rule_json" jsonb NOT NULL DEFAULT '{}'::jsonb, -- { requiresSettingKeys?, requiresCapability?, specialties?, runtimeModes? }
  "allowed_tool_names" text[] NOT NULL DEFAULT '{}',
  "allowed_roles" text[] NOT NULL DEFAULT '{owner,head_doctor,doctor,senior_admin}',
  "scope_type" text NOT NULL DEFAULT 'org' CHECK ("scope_type" IN ('org', 'branch', 'role', 'user')),
  "scope_id" text, -- role-slug ('doctor'/'senior_admin') или UUID филиала/пользователя; UUID-колонка ломала бы role-scope!
  "is_system_builtin" boolean NOT NULL DEFAULT false,
  "is_enabled" boolean NOT NULL DEFAULT true,
  "is_builtin_override" boolean NOT NULL DEFAULT false,
  "version" integer NOT NULL DEFAULT 1,
  "updated_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "agent_skills_org_slug_scope_uq" UNIQUE NULLS NOT DISTINCT ("organization_id", "slug", "scope_type", "scope_id")
);--> statement-breakpoint

ALTER TABLE "agent_skills" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_skills" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "agent_skills";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "agent_skills"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

-- 2. Иерархические Правила ИИ (always_on / context_matched / model_decision / manual)
CREATE TABLE IF NOT EXISTS "agent_rules" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
  "plugin_slug" text,
  "title" text NOT NULL,
  "description_for_model" text,
  "rule_text" text NOT NULL,
  "activation_mode" text NOT NULL DEFAULT 'always_on'
    CHECK ("activation_mode" IN ('always_on', 'context_matched', 'model_decision', 'manual')),
  "match_condition_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "scope_type" text NOT NULL DEFAULT 'org' CHECK ("scope_type" IN ('org', 'branch', 'role', 'user')),
  "scope_id" text,
  "priority" integer NOT NULL DEFAULT 100,
  "source" text NOT NULL DEFAULT 'ui'
    CHECK ("source" IN ('ui', 'ai_copilot', 'style_learning_auto', 'plugin_install', 'config_import')),
  "is_enabled" boolean NOT NULL DEFAULT true,
  "created_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_agent_rules_org_mode_enabled"
  ON "agent_rules" ("organization_id", "activation_mode", "is_enabled", "priority");--> statement-breakpoint

ALTER TABLE "agent_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_rules" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "agent_rules";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "agent_rules"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

-- 3. Детерминированные Lifecycle Хуки клиники (pre_tool_call / post_tool_call / on_visit_draft / on_schedule_event)
CREATE TABLE IF NOT EXISTS "clinic_agent_hooks" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
  "plugin_slug" text,
  "slug" text NOT NULL,
  "title" text NOT NULL,
  "hook_point" text NOT NULL CHECK ("hook_point" IN ('pre_tool_call', 'post_tool_call', 'on_visit_draft', 'on_schedule_event')),
  "matcher_pattern" text NOT NULL,
  "action_kind" text NOT NULL CHECK ("action_kind" IN ('builtin_guard', 'skill_script', 'enqueue_skill')),
  "config_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "is_enabled" boolean NOT NULL DEFAULT true,
  "created_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "clinic_agent_hooks_org_slug_uq" UNIQUE ("organization_id", "slug")
);--> statement-breakpoint

ALTER TABLE "clinic_agent_hooks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "clinic_agent_hooks" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "clinic_agent_hooks";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "clinic_agent_hooks"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

-- 4. Полноценный MCP Hub (Tools [Eager/Lazy] + Resources + Prompts + instructions.md + mcp_config.json + Auto-Wiring)
CREATE TABLE IF NOT EXISTS "clinic_mcp_servers" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
  "workstation_id" uuid REFERENCES "public"."workstation_profiles"("id") ON DELETE CASCADE, -- обязателен для transport_type = 'desktop_stdio'
  "plugin_slug" text,
  "slug" text NOT NULL,
  "display_name" text NOT NULL,
  "auto_wired_from_setting" text,              -- напр. 'integrations.1c.enabled' (NULL если добавлен вручную в IT-Admin)
  "transport_type" text NOT NULL CHECK ("transport_type" IN ('desktop_stdio', 'desktop_ipc_builtin', 'cloud_streamable_http', 'cloud_sse')),
  "endpoint_or_command" text NOT NULL,
  "args_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "env_vault_refs_json" jsonb NOT NULL DEFAULT '{}'::jsonb, -- { ENV_KEY: vaultKeyName }, 0 открытых секретов!
  "secret_vault_key_ref" text,
  "instructions_markdown" text,
  "eager_tool_names" text[] NOT NULL DEFAULT '{}',
  "cached_tools_manifest_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "cached_resources_manifest_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "cached_prompts_manifest_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "tool_policies_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "is_private_lan_allowed" boolean NOT NULL DEFAULT false, -- При false SSRF-защита режет 127.0.0.1/10.x/172.16.x/192.168.x; metadata 169.254.169.254 и DNS rebinding заблокированы ВСЕГДА!
  "pii_strip_required" boolean NOT NULL DEFAULT true,
  "last_health_status" text NOT NULL DEFAULT 'unknown' CHECK ("last_health_status" IN ('unknown', 'healthy', 'degraded', 'failed')),
  "last_health_checked_at" timestamptz,
  "last_health_error" text,
  "is_enabled" boolean NOT NULL DEFAULT true,
  "created_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "clinic_mcp_servers_org_slug_uq" UNIQUE ("organization_id", "slug"),
  CONSTRAINT "clinic_mcp_servers_stdio_ws_chk" CHECK ("transport_type" <> 'desktop_stdio' OR "workstation_id" IS NOT NULL)
);--> statement-breakpoint

ALTER TABLE "clinic_mcp_servers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "clinic_mcp_servers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "clinic_mcp_servers";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "clinic_mcp_servers"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

-- 5. Периодические проактивные задания ИИ-агента ("Heartbeat клиники" + SQL Pre-Check Gate = 0 токенов!)
CREATE TABLE IF NOT EXISTS "agent_scheduled_tasks" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  "prompt_template" text NOT NULL,
  "skill_slug" text,
  "sql_precheck_key" text,                     -- параметризованный SQL-гейт (<15 мс, 0 токенов если anomaly_count = 0!)
  "sql_precheck_params_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "last_precheck_anomaly_count" integer NOT NULL DEFAULT 0,
  "cron_expression" text NOT NULL,             -- исполняется строго в clinicTimezone (интервал не чаще 1 раза в 60 мин от runaway cron DoS!)
  "delivery_channel" text NOT NULL DEFAULT 'in_app_and_telegram'
    CHECK ("delivery_channel" IN ('in_app_only', 'telegram', 'max', 'push', 'in_app_and_telegram')),
  "target_recipient_role" text NOT NULL DEFAULT 'creator',
  "created_by_user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE, -- перед запуском обязательна проверка users.isActive === true (иначе paused_rbac)
  "max_cost_kopecks_per_run" bigint NOT NULL DEFAULT 5000 CHECK ("max_cost_kopecks_per_run" > 0),
  "max_daily_cost_kopecks" bigint NOT NULL DEFAULT 25000 CHECK ("max_daily_cost_kopecks" >= "max_cost_kopecks_per_run"),
  "consecutive_failures" integer NOT NULL DEFAULT 0,
  "is_enabled" boolean NOT NULL DEFAULT true,
  "last_run_at" timestamptz,
  "last_run_status" text CHECK ("last_run_status" IN ('success', 'partial', 'skipped_no_anomalies', 'failed', 'paused_budget', 'paused_rbac')),
  "last_summary_text" text,
  "next_run_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_agent_scheduled_tasks_due"
  ON "agent_scheduled_tasks" ("organization_id", "is_enabled", "next_run_at") WHERE "is_enabled" = true;--> statement-breakpoint

ALTER TABLE "agent_scheduled_tasks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_scheduled_tasks" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "agent_scheduled_tasks";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "agent_scheduled_tasks"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

-- 6. Расширение ai_usage_ledger колонкой cost_bucket для Margin Shield (идемпотентно к 0327)
ALTER TABLE "ai_usage_ledger"
  ADD COLUMN IF NOT EXISTS "cost_bucket" text NOT NULL DEFAULT 'chairside_clinical'
    CHECK ("cost_bucket" IN ('chairside_clinical', 'configurator_manual', 'scheduled_automation', 'vision_implant_critic'));--> statement-breakpoint

-- Примечание реализации 0328: для 5 таблиц (`agent_skills`, `agent_rules`, `clinic_agent_hooks`, `clinic_mcp_servers`, `agent_scheduled_tasks`)
-- добавить regex-гард UUID (`~* '^[0-9a-f]{8}-...'`) в RLS WITH CHECK/USING по шаблону `0318`/`0341` и `GRANT SELECT, INSERT, UPDATE, DELETE ... TO dente_rls_tester`.
```

### Канонические Fastify-маршруты контура `C1–C4` (`routeFactories.ts`, 0 сети внутри PG TX!)

| Метод и путь Fastify | Фабрика | Право RBAC | Назначение |
|---|---|---|---|
| `POST /api/agent/configurator/preview-diff` | `defineTenantQuery` (`READ ONLY`) | `settings.read` | Сухой прогон пакета изменений `SETTINGS_REGISTRY` / прайса / RBAC → `ConfigDiffPreviewCard` |
| `POST /api/agent/configurator/apply-batch` | `defineTenantMutation` | Per-key RBAC (`owner`/`admin`) | ACID-применение диффа + запись `batch_id` в `settings_audit_log` (`source = 'ai_copilot'`, `Idempotency-Key` UUIDv7) |
| `POST /api/agent/skills/:slug/run-script` | `defineStreamRoute` | RBAC роли + `allowed_roles` | Запуск реального скрипта скилла с сетью/API/Vault строго ВНЕ PG TX (`--max-old-space-size=256`, `20s` timeout, SSRF-щит) |
| `GET/POST/PATCH /api/agent/skills`, `/rules`, `/hooks` | `defineTenantQuery` / `defineTenantMutation` | `owner` / `system.it_admin` | CRUD бандлов `SKILL.md` (`bundle_files_json`), правил и хуков с `Auto-Wiring` пересчётом |
| `POST /api/agent/mcp/import-config` | `defineStreamRoute` | `system.it_admin` / `owner` | Импорт `mcp_config.json` (отказ на `npx -y`/`uvx`, pinning `SHA-256` локального бинарника!) + вынос секретов в `ClinicSecretVaultService` (`allowed_egress_hosts`) + handshake ВНЕ PG TX |
| `POST /api/agent/mcp/:slug/call` / `GET .../:slug/resources` | `defineStreamRoute` | RBAC + `tool_policies_json` | Выполнение MCP Tools / Resources / Prompts через `@modelcontextprotocol/sdk` ВНЕ PG TX + `Semantic Tool Pruner <= 600` токенов + 152-ФЗ PII Stripper |
| `GET/POST/PATCH /api/agent/scheduled-tasks` | `defineTenantQuery` / `defineTenantMutation` | `owner` / `head_doctor` | Управление Heartbeat-заданиями с обязательным `sql_precheck_key`, интервалом `>= 60 мин` и лимитами `max_cost_kopecks_per_run` + `max_daily_cost_kopecks` |

### Дорожная карта реализации (`C1 → C4`)

| Волна | Зависимости | Точный скоуп и контракты (`routeFactories`, `@modelcontextprotocol/sdk`, UI, 6Г) | Критерий приёмки (DoD) |
|---|---|---|---|
> **Дельта реализации (`07.12.2026`, `Horizon-C1C4` `DDL 0328` ✅ DONE Backend + `UX-C1C4-AiConfiguratorAndSkillsUi` ✅ DONE Frontend UI):**
> - Backend + Shared (`Horizon-C1C4`, `DDL 0328`, `45` файлов, `waveC1C4 5/5`): все 5 таблиц (`FORCE RLS`), Tier 0 парсер, `15 SKILL.md`, `@modelcontextprotocol/sdk` Hub (`stdio` SHA-256 + HTTP), `SQL Pre-Check Gate`, Margin Shield.
> - Frontend UI (`UX-C1C4`, `16` файлов + `37` PNG + `audit-summary.json`, `17/17 PASS`, L1-осмотр): `ConfigDiffPreviewCard` + `SecretInputSheet` в `DentaAssistantDrawer`, `AiSkillsAndTasksPanels` в `AiAndVoiceSection`, `ItAdminMcpAndSkillsTab` + `ItAdminMcpInspectorAndTasks` в `ItAdminConsoleSection`, кнопка `С ИИ` в мобильной шапке `SettingsWorkspaceShell`.

| **`C1` (AI Configurator + Diff + Undo + Tier 0 Токено-Экономия)** | **✅ DONE** (`Horizon-C1C4` + `UX-C1C4`) | Весь набор `configuratorTools/*` + Tier 0 парсер (`0` токенов) + `ConfigDiffPreviewCard` + `SecretInputSheet` + чип `С ИИ`/`Настроить с ИИ` в `SettingsWorkspaceShell` + `<untrusted_data>` | 65–75% простых команд без LLM; владелец фразой настраивает через Diff и откатывает одним нажатием; секреты не попадают в чат. |
| **`C2` (True Skills `SKILL.md` + Real Net Scripts, Auto-Wiring Rules/Hooks)** | **✅ DONE** (`Horizon-C1C4` + `UX-C1C4`) | Таблицы `agent_skills`, `agent_rules`, `clinic_agent_hooks` (`FORCE RLS`), Progressive Disclosure, автопривязка по модулям, `AiSkillsAndTasksPanels` + редактор `SKILL.md` в `IT-Admin` | Выключенные модули дают `0` токенов в индексе; рабочий скрипт ходит в API под RBAC + 2-Phase Confirm; `Layer 0` неперебиваем. |
| **`C3` (Auto-Wired MCP Hub на `@modelcontextprotocol/sdk`)** | **✅ DONE** (`Horizon-C1C4` + `UX-C1C4`) | Таблица `clinic_mcp_servers` (`FORCE RLS`), MCP Client Pool (`stdio` SHA-256 + HTTP/SSE), `ItAdminMcpAndSkillsTab` + `ItAdminMcpInspectorAndTasks` (`mcp_config.json`, Lazy/Eager) | Включение интеграций и импорт `mcp_config.json` без placebo в `IT-Admin`; вызовы строго вне PG TX (`defineStreamRoute`). |
| **`C4` (Proactive Heartbeat + Subagent Offload + Margin Shield)** | **✅ DONE** (`Horizon-C1C4` + `UX-C1C4`) | `agent_scheduled_tasks`, воркер в `serverModules/index.ts`, `offload_research_task`, контуры расхода и управление автозаданиями в UI (`AiSkillsAndTasksPanels` & `ItAdminMcpInspectorAndTasks`) | Heartbeat в `clinicTimezone`; `SQL Pre-Check Gate = 0` токенов; `onError` и `44px` на мобильных `390x844`. |

### Чеклист жёстких запретов (`Guardrails` и Анти-Грабли для воркеров `C1–C4`)
1. **Запрет «тупого хаба» с 30 тумблерами для врача, обрезания рук скриптам и RCE через LLM:** никаких лишних витрин плагинов/MCP врачу (`Zero-Config Auto-Wiring` по включённым модулям, выключенный модуль = `0` токенов даже в индексе; продвинутое `mcp_config.json` — строго в `IT-Admin` `S6` или по команде `owner` в диалоге). Встроенные и админские `scripts/` имеют **полноценный доступ к сети/API/БД** под контролем **RBAC, `ClinicSecretVaultService` (`allowed_egress_hosts` + бан `301/302/307` редиректов с секретом), SSRF-фильтра, Taint Tracking и 2-Phase Confirm**; при этом LLM через `upsert_agent_skill` может создавать/править только `SKILL.md`/`references/` (полный бан генерации исполняемого `scripts/*.mjs` кодом модели, `MINE-05`!).
2. **Запрет фейкового «текстового MCP», float `*Rub` в `mcpRegistry.ts:57` и утечки секретов в `mcp_config.json`:** полноценный `@modelcontextprotocol/sdk` (Tools Eager/Lazy + Resources + Prompts + `instructions`), снос `totalRub` в `shtrih_m.fiscal_sale` → `totalKopecks BIGINT`, а токены при импорте сразу переезжают в `ClinicSecretVaultService`.
3. **Запрет сжигания токенов впустую (`Платим Мы`):** Tier 0 `0`-токен роутер (`65–75%` рутины без LLM), абсолютный **KV Prefix Byte-Lock** (вынести `roleDirective`/`trustLevelDirective`/`runtimeSpecificDirective` из `staticPrefix` в `systemPromptBuilder.ts:282-327`!), **`SQL Pre-Check Gate = 0 токенов`** для `agent_scheduled_tasks`, `Lite`-роутинг для 85% рутины и жёсткий `Semantic Tool Pruner <= 600` токенов.
4. **Запрет обхода Hard 2-Phase Lock в `autonomous` (`toolDispatcher.ts:159-160`):** фискализация, смена RBAC, массовый прайс, удаление и внешние write-скрипты обязаны оставаться за 2-Phase Confirm даже при `trustLevel = 'autonomous'`.
5. **Запрет `shell: true`, SSRF, `UNIQUE` без `NULLS NOT DISTINCT` и удержания PG TX:** вызовы MCP и сетевых скриптов строго вне открытых транзакций PostgreSQL 18 (`defineStreamRoute`), а на `agent_skills` обязательно `UNIQUE NULLS NOT DISTINCT` (иначе при `scope_id IS NULL` для `scope_type = 'org'` Postgres позволяет плодить бесконечные дубликаты одного `slug`!).
6. **Единый Solo UI без дев-жаргона (`8zg`):** один `<DentaAssistantDrawer>` / `<AmbientVisitBar>` для врача и владельца (никаких десятков чатов-клонов в сайдбаре и никаких `MCP` / `JSON` / `LLM` / `<50 мс` на экране врача!).
7. **Субординация `ModelManifestV2` и Замок квот (`CLINICAL_AI_BRAIN §6.4`, `MINE-07`):** `ИИ-Конфигуратор` выбирает модели ролей `fast_triage` / `configurator_manual` строго по подписанному манифесту `ModelManifestV2` через `Sealed AI Gateway Relay` и **никогда не имеет права** поднимать тарифные потолки `monthly_cost_cap_kopecks`, отключать релей-шлюз или откатывать `manifestSeq`.
