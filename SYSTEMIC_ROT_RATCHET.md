# 🚨 SYSTEMIC ROT RATCHET — ЖИВОЙ РЕЕСТР СИСТЕМНОЙ ГНИЛИ 🚨

> СТАТУС ДОКУМЕНТА: БОЕВОЙ РЕЕСТР. Каждый агент и субагент ОБЯЗАН свериться с этим файлом перед работой.
> Единый Диспетчер: [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) | Стратегия Будущего: [`04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md) | Реестр 47 мин: [`GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md)
> Починил пункт → лично обнови статус (`✅ FIXED` + дата + коммит + инструментальное доказательство). Нашёл новую гниль → впиши сюда.
> Последнее обновление: **2026-12-27 (00:36)** (`HEAD = 6de553baf8` + `ZeroAts R3` готов `4/4 ×2`, `origin/main`, **`DDL 0356`** — `101` запись в `_journal.json`, следующий слот **`0357`**).
> 📦 **АРХИВ ЗАКРЫТЫХ ОТЧЁТОВ:** Вся история закрытых Claim-замков, старые метрики (`20.11–26.12`, `HEAD = 142e8cc57f`), закрытые `ROT-001/003..006/011..014/022..025/028/031/032/034/038/039/042/047/055..059/061..071` и дубли среза `2026-12-27` перенесены **1:1 без потерь** в [`SYSTEMIC_ROT_RATCHET_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET_ARCHIVE.md). В рутинной работе архив **НЕ читать** (Закон №0 `1..EOF` на него НЕ распространяется).

---

## 🔒 АКТИВНЫЕ CLAIM-ЗАМКИ И ОЧЕРЕДЬ НА ДИСКЕ (`2026-12-27 00:28`, `HEAD = ea7ef47471`, `DDL 0356`)

### Опубликовано в `origin/main` (последние волны, все `PASSED WITH SKIPS: gitleaks`)
- `ea7ef47471` (`Website R2`, `18` ф., `ACCEPT 9.7/10 | 9.6/10`, `websiteG2 21/21 ×2`, `47` стр., eager КЛКТ на `HomePage`+`AbVariantPages`, `/download`, BigInt money, CSP)
- `15eb4fdfb6` (`RT-8` клиническое ядро, `32` ф., `72/72` PG18, `rt8 9/9 ×2`, `escapeLikePattern 10→1`, `parent_table_for_update 24→13`)
- `36214c67d1` (`Batch 4 ROT-061 W2`, `183` ф., `+1627/-15107L`, снос симуляторов MDLP/EGISZ + сплит `remdStyles`)
- `4fa73b79a7` (`B2B-Wave1`, `16` ф., `7` клонов `escapeLikePattern → sqlLike`, `demoAnalyticsHistorySeeder` `0` расхождений, 2FP `callTracking`)
- `d0f94de85f` (`DarkTealTokens R2`, `272` ф., `color:--teal-dark 175→0`, `G1 382→0`, `ghost-bg 8→0`, `ACCEPT 9.7/10 | 9.6/10`)
- `05ba906352` (`Batch 3 ROT-061 W1+W3`, `176` ф., `+431/-20921L`, `dead 11→10`, `multiple 246→232`)
- `30945ee947` (`RT-7` касса/ЗТЛ/ЗП, `18` ф.) | `785e551210` (`CyrillicWordBoundary 97→3`) | `df72d6d008` (`RT-6`) | `b8b30f359d` (`RT-5b`) | `dca61c2593` (`Sec-ProxyCreds+Decisions #8/#9/#12`) | `da5e523196` (`Batch 1`) | `fb14f040c3` (`BatchTransformer+undici`) | `bb787faa60` (`V9`, `205/205`) | `e32ea5b656` (`Wave M8`) | `30d65a6b26` (`HelpOrphans R2`, `9.7/10`) | `d8aa059348` (`RT-5`) | `aa7a87461e` (`SettingsPrefs R3`, `9.7/10`) | `b1f8cf39cf` (`RT-3`) | `e2943a631a` (`RT-4`) | `1d4b02930c` (`AI-Speed+Decisions`) | `e87eebb981` (`PrivacyCritic+SilentDb`) | `da627497af` (`RT-2`) | `47a5076e9b` (`Detox-F`) | `946f0f09f4` (`RT-1`) | `0470ce3c6e` (`V8`) | `54aa98d0cc` (`Detox-B`, `9.7/10`) | `8696d713de` (`Detox-E`, `9.7/10`).

### Активный пул субагентов (`7/9` — `2` слота свободны под `EyesOnly-Flash`!)
1. **`B2B-CFO-AntiFraud R2` (`befec956` + тёплый критик `c76f9283`):** R1 `REJECT (6.0/10 | 4.5/10)` — единый журнал, русский форматтер без `amountKopecks`/`paymentId`, возврат `-12 500,00 ₽`, `25% → 40%`, мобильная шапка, шеврон, `AuditLogRowItem.tsx:65` (`TS2345`).
2. **`B2B-AlertsAndUnlinkedInbox` (`b1021db3`):** проводка 5 `alertDomain` из `Decisions #9` и `needsPatientLink` из `RT-6` в живой UI (пропиздон на 0 утечек слагов, `solo_doctor 0px`, `Idempotency-Key`, `maxBorderDepth <= 2`).
3. **`CyrillicRegex-152Fz` (`20772571`):** все `14` живых `cyrillic_followed_by_ascii_word_class` (вкл. P1 152-ФЗ `webPushService.ts:25` и аллергии `patientFormatters.ts:36` / `useMobilePatientSafetyAlerts.ts:82`) + последние `3` `cyrillic_ascii_word_boundary` (`portalOdontogramRoutes:164`, `staffCockpit/sanitizers:103`, `radiology/mpr/cbctHumanErrorMessages:126`).
4. **`WebTsc-Zero` (`007acc6f`):** `11` чужих `apps/web tsc` файлов (`inventoryApi.ts` `z.output`, `patientCabinet`, `SpecialtyProtocolDrawer`, `FinanceLedger` и др.) + `useBookingSlotsQuery.ts:84` (`prodUnresolved 17 → 16`, без слепого `as`).
5. **`B2bSettingsAndDarkG2` (`c1f2bbc9`):** `G2 background: var(--teal-dark)` (`19` CSS-файлов), коллизия `dente_reminder_cadence_v1`, `ProductProofSwitcher.tsx:163,199` (`loading="lazy"`), демо `403 dadata` (`ConnectionTesterCard.tsx:80`).
6. **`RT8-SsrfAndLedger` (`a082ca9b`):** `allowTestLoopback` SSRF в 7 прод-файлах, коллизия `webhook_refund:${refundKop}`, `STAFF_COMMISSION_UPDATED` `oldState/newState`, XSS `cl.logoUrl`, оставшиеся `13/24` `parent_table_for_update_without_delete`.

### Готово на диске к сериализованному `--only` коммиту (`Single-Writer L1`)
- **В `origin/main`:** `56e4127c3e` (`10` L1-фиксов, `escapeLikePattern 10→0`), `6de553baf8` (`Guard-Hardener V10`, `205/205`, `3.14×` быстрее `check-staged-safety`).
- **Готово к коммиту:** `ZeroAtsMobile-PcComms R3` (`22` ф., `ACCEPT 9.6/10 | 9.7/10`, ESM-импорт в `pcCommsDiscovery.test.mjs` `4/4 ×2`) → затем **`Batch 5` (`ROT-059`, `503` ф.)** → **`DDL 0357`**!
- **Pre-staged (НЕ трогать и НЕ коммитить):** `MODEL_LICENSE_MANIFEST.json`, `scripts/check-model-licenses.mjs`, `scripts/smoke-import-contracts.mjs`, `scripts/tests/check-model-licenses.test.mjs` (+ untracked `scripts/art/`).

---

## 📊 АКТУАЛЬНЫЙ ТРЕКЕР МЕТРИК (`2026-12-27 00:28`, `HEAD = ea7ef47471`, `DDL 0356`)

| **Метрика / Машинный гейт** | **Факт `2026-12-27`** | **Цель** |
|---|---|---|
| `escapeLikePattern` клоны по монорепо | **`0 / 10`** ✅ (после `MdlpDisposalService.ts:16`; SSOT `sqlLike.ts`) | 0 |
| `color: var(--teal-dark)` / `G1_TOTAL` / `V9_GHOST_BG` | **`0/175` · `0/382` · `0/8`** ✅ (`d0f94de85f`, `css_important = 1955`) | 0 |
| `check-route-callers` `dead` / `multiple` / `prodUnresolved` | **`dead: 10`**, **`multiple: 232`** (`05ba906352`), **`prodUnresolved: 17 > 16`** (чужой `useBookingSlotsQuery.ts:84`) | 0 / min / <=16 |
| `silent-catch` / `phantom-actor-fallback` (`quality-ratchet`) | **`0/0`** / **`<=2`** ✅ (`TOTAL DEBT = 1930`; `floor prodFiles: 11978 < 12629`, `tests: 23168 < 23482` — закрыть через `ratchet-ledger.jsonl` после `Batch 5`!) | 0 |
| `parent_table_for_update_without_delete` (`RT-8`) | **`13 / 24`** (снижено с 24 в `15eb4fdfb6`) | 0 или justified |
| `cyrillic_ascii_word_boundary` / `cyrillic_followed_by_ascii_word_class` | **`2/69` API** (`3/97` всего) / **`7/7` API + `7` Web** (**`14` реальных багов**, P1 152-ФЗ `webPushService.ts:25`!) | 0 / 0 |
| `fetch_manual_content_length_without_duplex` / `duplicate_escape_like_pattern_clone` | **`0/0`** / **`0/0`** ✅ (hard-zero в `V10`) | 0 / 0 |
| `conditional_db_skip_debt` / `silent_db_early_return_debt` | **`2 / 412`** / **`3 / 79`** | 0 / 0 |
| `cyrillic_mkb_k` / `ratchet-withdrawn` / `unsafe_html` / `hook_deps` | **`0` / `0` / `0` / `0`** ✅ | 0 |
| `git status -uall` (`2026-12-27 00:34`) | **`4 235`** (`M=1350, D=388, A=5, ??=2492`; **было `4 553`, `D: 678 → 388`**, `2 422` untracked = `docs/proofs` `2323` + `research` `99`, реального кода `??` = всего **`67`**!) | `Batch 5` снизит ещё на `503` |
| `check:backend-rot` (`3 939` TS ф., `17.94s`) | **30/30 base/hard-zero = `0` ✅**, остаток migration-долга = **`22` ед.** (`parent_table_for_update: 13/24`, `cyrillic_ascii_word_boundary: 2/69`, `cyrillic_followed_by_ascii_word_class: 7/7`) | `0` |
| `check:scripts-budget` / `check:migration-drift` / `check:encoding` | **`205/205` / `0` / `0`** ✅ (`20 440` ф.; `check-backend-rot.mjs:230` ещё печатает `14`) | <=205 / 0 |
| `apps/web tsc` (из `scratch/tsc_web_r3.log`) | **`71` строка / `12` чужих файлов** (чинить в тихом окне после `Batch 5`) | 0 |
| `check-staged-safety --files <18>` (`V10`) | **`72.7s → 23.2s` (`3.14×`)**, `analyzeDiff` `9.6×`, `unresolved 34→32` (2 не-API шума: `AuthArtBackground:487`, `useDirectRvgCapture:184`) | <25s |
| **P0 демо-БД `service_catalog_items`** | **`total: 2612, uniq: 34, active: 30`** (~77× дубли в `DEMO_SHOWCASE_ORG_ID`, нет `UNIQUE` частичного индекса + дубль btree `organization_id`) | 34 uniq + UNIQUE idx (`DDL 0357`) |
| DDL-вершина PG18 (`apps/api/drizzle/meta/_journal.json`) | **`0356`** (`101` запись; следующий — **`0357`**) | Монотонно |

---

## 🚨 СВЕЖИЕ P0/P1 НАХОДКИ `2026-12-27` (ИЗ `RT-7/8`, `B2B-Wave1`, `Website R2`, `ZeroAts R3`, `CFO R1`)

1. **P0 Секрет (на владельце):** пароль SOCKS5-прокси `80.85.247.137:1080` был в git-истории до `dca61c2593` → **срочная ротация на сервере** (в git/чат не писать!).
2. **P0 `DEMO_SHOWCASE_ORG_ID` `service_catalog_items` (`2 612` строк / `34` уник.):** дубль `A16.07.002.010` (`350 000` vs `550 000`), нет частичного `UNIQUE (organization_id, upper(btrim(code))) WHERE is_active = true`, дублирующий btree `idx_service_catalog_items_organization_id`. Закрыть **в `DDL 0357`** (soft-deactivate дублей без потери FK) + безопасный ресид → `priceListMatchesTreatmentItems.test.ts` `2/2 PASS`.
3. **P0 `core.hooksPath` перекрытие (`C:/Users/Admin/.gitconfig`):** глобальный `C:/Users/Admin/.git-hooks` тенирует `.git/hooks/pre-commit` (`scripts/pre-commit.mjs`, 18 замков) — реально бегут только `gitleaks` + 5 проверок `IRON GATE`. **Вердикт V10 (не делегировать вслепую!):** сначала закрыть 3 блокера — (a) актуализировать `sanitary-baseline.json` floors после `Batch 5`, (b) убрать дубли `check:encoding`/`check:diff`, (c) оставить `gitleaks` первым (в `pre-commit.mjs` его нет!).
4. **P1 152-ФЗ и регулярки `cyrillic_followed_by_ascii_word_class` (`14` реальных багов от V10, `7` API + `7` Web):**
   - **API (P1 152-ФЗ!):** `webPushService.ts:25` (`сним\w*` → lock-screen пуш!), `textNormalizers.ts:251`, `priceScanner.ts:398`, `threeTierPlanSynthesizer.ts:253,294`, `clinicalSliceExtractors.ts:124`, `suiteA_ambientScribe.ts:27`.
   - **Web (аллергии!):** `patients/mobile/patientFormatters.ts:36`, `useMobilePatientSafetyAlerts.ts:82`, `treatmentEstimatorReconciler.ts:69,72,75`, `appointmentCard/nameFormatters.ts:67`, `endoGrammar.ts:40`.
   - **Остаток `cyrillic_ascii_word_boundary` (`2/69` API):** `portalOdontogramRoutes.ts:164`, `staffCockpit/sanitizers.ts:103` (плюс `cbctHumanErrorMessages.ts:126` Web).
   - **Бонус `V10` + `ZeroAts R3`:** `check-backend-rot.mjs:230` старый текст `14 базовых правил` (факт **`22`/30 base+hard-zero**); `code-health-ast.mjs` `test-phantom-no-sut` не распознаёт `createRequire(import.meta.url)` в ESM-тестах (в `pcCommsDiscovery.test.mjs` заменено на стандартный ESM `import`, добавить поддержку в `V11`); `backend-rot-baseline.json` можно затянуть (`parent_table_for_update 24→13`, `cyrillic_ascii_word_boundary 69→2`); `fetch_manual_content_length_without_duplex` межпроцедурно (V11).
   - **`ZeroAts R3` P3 штрих:** в подписи QR на `390px` обернуть номер телефона в `whitespace-nowrap`, чтобы `+7 999 123-45-67` не рвался по дефису; `ProductProofSwitcher.tsx:163,199` (`loading="lazy"` на `darkImageSrc` даже при `idx === 0`!).
5. **P1 блокер `routeTopologyAndLiveCallers6G:246`:** `apps/web/src/components/booking/hooks/useBookingSlotsQuery.ts:84` (`probeNextOpenBookingDate`, `fetchImpl(url, reqInit)`) даёт `17`-й `prodUnresolved` (лимит `<= 16`).
5. **P1 `apps/web tsc` (`12` чужих файлов / `71` строка из `scratch/tsc_web_r3.log`):** `renderClinicalSurface.tsx:332-333`, `ToothSomaticStatusBanner.tsx:21`, `RecordDiariesTab.tsx:218`, `useWarehouseBatchData.ts:96`, `InventoryStockAdjustForm.tsx:61`, `patientCabinet/modal/index.tsx:583-585`, `AuditLogRowItem.tsx:65`, `SpecialtyProtocolDrawer.tsx:145`, `useVisitTimerLogic.ts:88`, `FinanceLedger.tsx:67`, `MarketingDashboardView.tsx:94`, `inventoryApi.ts:125..514`.
6. **P1 остатки `SettingsSsot` / `DarkTeal` / `ZeroAts`:** коллизия `dente_reminder_cadence_v1`; `bookingConfigTypes.ts:30` только `localStorage`; `usePatientCreationState.ts:36,40`; **`G2 background: var(--teal-dark)`** (`55` мест → `var(--primary-strong)`); `ConnectionTesterCard.tsx:80` / `connectionTesterApi.ts:277` (демо `403 dadata`); `phoneDisplayFormatters.ts:7,11,23,33,72,76` (`+7` хардкод в SSOT); `TelephonyAndDadataPanel.tsx:79,389` (`ru-RU`, `+7` placeholder); `integrationsChannels.ts:146` (enum без companion и 5 ВАТС РФ); `android/` `MobileCompanionPlugin.java`; `shift-mob-dark` `Открыть смену` (`4.80:1 → text-white`); `"Юридический щит"` (`medlegalL2L6Ui6G.test.tsx:125`).
7. **P1 остатки `RT-7` / `RT-8` / `CFO` / `B2B-Wave1` / `Batch 3-4`:**
   - `13/24` оставшихся `parent_table_for_update_without_delete`; `templateEngine/variableResolver.ts` (легаси-дефолты, неэкранированный `cl.logoUrl:421`, `ru-RU:532`); `appointmentsQueryRoutes.ts:160`; `appointmentsMutationRoutes` (`reschedule` diff); `orthodontics/helpers.ts:94,102`; `postOpPipelineCore.ts:264` (`Set` без TTL); `patients/crudRoutes.ts:696`.
   - `commissionAndAuthorityRoutes.ts:249` (`oldState/newState`); `auditUtils.ts:44,50,103` (`'127.0.0.1'`, `patient_card_043`); `AuditLogRowItem ↔ AuditLogRowDiffDetail`; `shell/types.ts:268` (`as SettingsStaffRole`); `acquiringGatewayService.ts:1717` (коллизия `webhook_refund:${refundKop}`).
   - `packages/shared/src/apiClient/generatedClient.ts` (перегенерировать `npm run openapi:generate` после `Batch 5` — ещё есть `/api/anesthesia/*` и `/api/pharmacology/check-interactions`); `6` осиротевших подпапок `packages/shared/dist/` (исчезнут при clean build); `packages/shared/src/ai/index.ts:4` JSDoc.
   - `posTerminalBridge.ts:21`, `RefundServiceModalIntegration.test.ts:34,49`, `demoBooking.ts`/`demoServicesAndUpcoming.ts`/`demoVisits.ts` (`Невский 140`), `invoiceEngine.test.ts:113`, `partialRefundEngine.test.ts:46,194`, `contractsAndPrescriptionsMockPurity.test.ts:415`, `ConsentSheetPage1.tsx:74`, `8` тестов со старым `"demo-showcase-token"`, `ProductProofSwitcher.tsx:199` (`loading="lazy"`), `knowledgeArticlesData.ts:702` (+ 2 теста блокируют `dentecrm.ru/download`).
   - `metadataParser.ts:323` (`"Не указана"`), `fetchVisitCdaData.ts:77` (`"Не указан"`); `dmsClaimsRegistryHelpers.ts:255-315` + `registrySchemas.ts:17,33-44`; `w52CaldavAcquiringOpenPlatform6G.test.ts:1191`; `imagingPatientBinding.test.ts:837` (`500 !== 200`).
   - **`allowTestLoopback`** в 9 файлах + DNS Rebinding TOCTOU + `backupSnapshotRoutes.ts:113-126` fail-closed `503` + `POST /api/system/support-bundle` + `Wave M8-4` (`dente-migrate` CLI / macOS-Linux discovery).
   - **`Wave Detox-G`:** `empty_superlative_or_cliche = 17`, `editorial_copy_slop_warn = 116`, `rot067_editorial_slop_warn = 24`, `5` `size="studio"` модалок без `fillBody`, `23` `h-auto` `<DenteButton>` в `17` `settings/`, `brands_core` в каталогах/сидерах/пресетах, `botStudio*.css`.

---

## 🗺️ АКТУАЛЬНЫЙ ПОРЯДОК ДОЖИМА (`2026-12-27`)

1. **Коммит 10 L1-фиксов → `Batch 5` (`503` ф., `ROT-059` Sanpin Purge)** (пока параллельно завершаются `ZeroAts R3`, `CFO R2`, `B2B-Alerts`, `Guard-Hardener V10`).
2. **`DDL 0357` (`drop_simulator_tables_and_fix_intl_check`):** `12` + №13 `drug_interactions` (KEEP `autoclave_daily_tests`, `electronic_prescriptions*`, `sterilization_logs`, `sterilizer_equipments`), `family_groups` backfill, `sanpin.ts:37` default `"Стерилизационная"`, CIS `CHECK`, `bone_density_class DROP NOT NULL`, **soft-dedup + UNIQUE partial index `service_catalog_items` + drop duplicate btree**, обновить `4` теста → `db:migrate ×2` + `check:migration-drift = 0` + `DENTETB2` + safe reseed `DEMO_SHOWCASE_ORG_ID`.
3. **Слить `Batch 7` (`ROT-060 I2-0+I2-A1`, `76` ф.) → завести `es-ES` (`10` нс)** → добить `Batch 8..11` → `npm run openapi:generate` → честный `quality-ratchet --accept-test-removal` (`ratchet-ledger.jsonl`).
4. **Высоко-ROI волны:** `SettingsSsot`, `useBookingSlotsQuery.ts:84`, 2FP-снос `5` мёртвых роутов (`4` migration + `dss-sign`) + `sberbank/pos/*`, `13/24` `FOR NO KEY UPDATE`, `variableResolver.ts`, `MobileCompanionPlugin.java`, `Wave M8-4`, `ROT-040` Zero-Seed 4-State, тихое окно `typecheck 0/0/0 @ 4096MB` + `codebase-memory index_repository`, **`Wave LLM-5` 8 синтетических видео-сценариев AI-агента**.

---

## 🚫 СТОП. ПРОЧИТАЙ ЭТО ДО ТОГО КАК ТРОГАТЬ СТАТУСЫ.

> # НЕ ПИЗДИ.
>
> ЕСЛИ ТЫ ЗАКРЫЛ 5 ФАЙЛОВ ИЗ 274 — ЭТО НЕ `✅ FIXED`. ЭТО `🔄 IN PROGRESS (269 ОСТАЛОСЬ)`.
>
> ЕСЛИ ТЫ ПОКРЫЛ "КРИТИЧЕСКИЕ ДОМЕНЫ" — ЭТО НЕ `✅ FIXED`. ЭТО ЧАСТИЧНЫЙ ПРОГРЕСС.
>
> `✅ FIXED` = МЕТРИКА РАВНА НУЛЮ. ПРОВЕРЕНО ИНСТРУМЕНТАЛЬНО. ЦИФРА В СКОБКАХ.
>
> НИКАКИХ ДРУГИХ ТРАКТОВОК. `verified` В ЖУРНАЛЕ БЕЗ ЧИСЛА ДО И ПОСЛЕ — ЭТО ЛОЖЬ.
>
> ПРОТОКОЛ ОБНОВЛЕНИЯ СТАТУСА — 3 ШАГА, ВСЕ ОБЯЗАТЕЛЬНЫ:
> 1. ЗАПУСТИ GREP/TSC ДО: зафиксируй число (например, `274 хита`)
> 2. ПОЧИНИ
> 3. ЗАПУСТИ GREP/TSC ПОСЛЕ: зафиксируй новое число (например, `241 хит`)
> 4. ПИШИ В РЕЕСТР: `🔄 IN PROGRESS (241 осталось, было 274)` — И БОЛЬШЕ НИЧЕГО
>
> ТОЛЬКО КОГДА ЧИСЛО = 0 — ПИШЕШЬ `✅ FIXED` И ВСТАВЛЯЕШЬ КОМАНДУ КОТОРАЯ ДАЛА НОЛЬ.
>
> ВСЁ. БОЛЬШЕ НИКАКИХ ПРАВИЛ. НЕ ПИЗДИ — И ВСЁ БУДЕТ ХОРОШО.

---

## 🧠 МАНДАТ ОРКЕСТРАТОРУ (СИСТЕМНОЕ МЫШЛЕНИЕ И СКВОЗНЫЕ ЗАЧИСТКИ)

> ГЛАВНОМУ ОРКЕСТРАТОРУ И КООРДИНАТОРУ РОЯ:
> Прекрати мыслить узкими изолированными «доменами» (сегодня только склад, завтра только ортодонтия). Доменный бункер порождает опаснейшую иллюзию порядка: субагент вылизывает пару кнопок в своей песочнице, снимает скриншот и рапортует победу, пока сквозная системная гниль разъедает кодовую базу. Ты — Архитектор, и обязан мыслить ГОРИЗОНТАЛЬНО. Регулярно поднимай взгляд над локальными фичами и направляй субагентов на сквозные рейды по подозрительным классам проблем во ВСЕХ модулях сразу:
> 1. Сквозная денежная ревизия: везде, где есть расчёты, сметы, скидки, зарплаты, остатки, налоги или балансы — тотальный запрет float-арифметики и ручных делений, строго канонический `money.ts` и копейки в БД.
> 2. Сквозная транзакционность и защита от повторов: любая мутация двух и более сущностей обязана быть обёрнута в атомарную ACID-транзакцию, любой эндпоинт изменения данных — закрыт клиентским `Idempotency-Key`.
> 3. Сквозная мультитенантность: обязательная проверка `organizationId` из контекста токена на входе КАЖДОГО эндпоинта без исключений.
> 4. Сквозная гигиена кодовой базы: глобальный `tsc` с нулевым допуском к ошибкам компиляции во всех пакетах монорепозитория, чистый структурированный логгер вместо мусорных `console.*`, ноль брошенных одноразовых скриптов и строгие пофайловые коммиты без брошенных свалок в worktree.
> Категорический запрет на скольжение «по верхушкам»: если агент берётся за класс дефекта, он обязан грепать весь проект целиком, а не прятаться в границах одного каталога. Домен не может считаться «готовым», если компилятор сломан или в соседнем файле осталась мина!

---

## 🎲 МАНДАТ НА КУБИК ТИМАЭРТА (МАШИННЫЙ + НЕЙРОСЕТЕВОЙ RED TEAM)

> 🏛️ ФИЛОСОФИЯ ЖИРНЯКА (ТИМАЭРТА / ЦАРЯ-КРЕСТЬЯНИНА) И МАНДАТ СОЗДАТЕЛЯ:
> *«Если у вас большой код проекта... хороший способ проверить говносраки — пишите агенты сгенери случайные числа (кинь кубик) и посмотри что там в тех строках и опиши в рамках архитектуры и системности... если всё под контролем, то ожидается 0 говносралов. Если хотя бы один или больше, то у вас ПРОБЛЕМЫ с агентами...»*
>
> ⚠️ СУТЬ ДАЙСА — ЭТО НЕ ТУПЫЕ РЕГУЛЯРКИ. Регулярка и так найдёт `as any`. Смысл кубика — в случайном срезе архитектурной реальности, который АНАЛИЗИРУЕТСЯ МОЗГАМИ, а не синтаксическим парсером!
>
> ОБЯЗАТЕЛЬНЫЙ ДВУХУРОВНЕВЫЙ РЕГЛАМЕНТ ПРИЁМКИ:
> 1. Уровень 1 (Субагенты перед коммитом): обязательный прогон `npm run audit:dice` (175 точек проверки: 100 строк с блочным окном ±15 строк, 25 дверей API, 25 полей схем, 25 кнопок UI). **СТРОГО с рандомными сидами** (запуск без `--seed 42`, минимум 1–2 случайных прогона `npm run audit:dice -- --strict`, чтобы не затачиваться под один сид!). Любая мутация без `Idempotency-Key`, транзакции или `organizationId` — это КРАСНЫЙ ДЕФЕКТ.
> 2. Уровень 2 (Оркестратор при приёмке домена): Оркестратор НЕ ВЕРИТ скриптам на слово. Оркестратор обязан запустить Нейросетевого Инквизитора (Timaert Neural Dice Auditor). Инквизитор берёт случайные координаты, сгенерированные кубиком, открывает файлы ПОЛНОСТЬЮ через `read_file` и отвечает на 3 Вопроса Тимаэрта:
>    - Вопрос 1 (Система): Зачем этот код существует? Не муляж ли это? Какую клиническую задачу решает?
>    - Вопрос 2 (Дверь): Через какую официальную дверь пишет? Нет ли второй тайной двери в обход Fastify/Drizzle/Zustand?
>    - Вопрос 3 (Контракт): Закон или говносрал? Нет ли колонки без читателя, гонки в стейте, разрыва транзакции или фейкового setTimeout?

---

## ⚡ ПОСЛАНИЕ КАЖДОМУ АГЕНТУ И СУБАГЕНТУ (КОПИРУЙ В ПРОМПТ ПАРОВОЗИКОМ)

ФОКУС ПОМИМО ОСНОВНОЙ ЗАДАЧИ. Ребята, когда работаете над любой фичей или фиксом — держите в голове и попутно чините (или хотя бы не усугубляйте) следующие системные проблемы, которые мы систематически игнорируем:

1. ДЕНЬГИ — FLOAT-БОМБА. Старый долг по UI закрыт (`check:ratchet`: 0 `/ 100` в UI); остаток на отдельную DDL-волну `ROT-015`: legacy `*Rub` поля в `clinicalProtocolsTables.ts` (`price_rub`, `lab_cost_rub`) и `referralsAndCertificatesTable.ts` (`qualifying_amount_rub` для обратной совместимости ботов). Всегда использовать `formatKopecksToRub` / `rublesToKopecks` из `@dental/shared/src/money.ts`.

2. ТРАНЗАКЦИИ И ИДЕМПОТЕНТНОСТЬ (`ROT-005`/`ROT-006`). Критические домены закрыты и защищены `idempotencyPlugin` + `withTenantCtx` + `withSavepoint`; при этом по статическому AST-скану в ряде прочих legacy-хендлеров вне волн 3–4 остаются прямые `database` вызовы без явного `tx` (требуется плановая проверка вне горячего контура).

3. КОМПИЛЯЦИЯ TSC ВО ВСЕХ ПАКЕТАХ: **0 / 0 / 0 (Exit Code 0)** (`@dental/shared` build+typecheck = 0, `@dental/api` typecheck = 0, `@dental/web` typecheck = 0 после Wave 4 + фикса `MobilePhotoUploadPage.tsx:202`).

4. **`console.log` ВМЕСТО ЛОГГЕРА (`ROT-008`):** По замерам 25.11 13:18 (`live_metrics.mjs`, prod без тестов): **`169` осталось (было `896` ➔ `528` в Wave 5 ➔ `332` в Wave 6 ➔ `169` в Wave 7)** — в `packages/shared/src` **0**, в `apps/api/src` вне `scripts/` **7 строковых литералов** (`env/requiredEnv.ts: 1` CLI-подсказка, `services/bots/BotSourceExporter.ts: 6` строк ZIP-шаблона) и **0 фактических runtime-вызовов `console.*`**, в CLI `apps/api/src/scripts/**` **152**, в `apps/web/src` **10** (`components/settings`: 6, `services/logging/clientLogger.ts`: 4 внутренних вызова синка). Запрещено добавлять новые `console.*`.

5. **`organizationId` — ИЗОЛЯЦИЯ АРЕНДАТОРОВ (`ROT-007`):** BOLA/SSRF и RLS-дыры закрыты в Wave 3–7; по текстовому скану 320 файла с хендлерами остаётся **30** файлов без явной строки `organizationId`/`withTenantCtx`/`requireClinical` — из них ~25 подтверждены Scout в Wave 7 как `[ПРОВЕРЕНО: ЧИСТО]` (`reclamationRoutes`, `patientRiskRoutes`, `ticketRoutes`, `invoiceCrudHandlers`, `outpatient`, `curatorQueueBuilder`, `stowRegistration`, `doctorPreferencesRoutes` и др. через `requireClinicalReadContext`/делегацию или публичный auth/rateLimiter).

6. **`as any` В БОЕВОМ КОДЕ (`ROT-010`):** **0 реальных `any`** (`check:ratchet = 0`, `check:diff = 0`).

7. **WORKTREE (`ROT-016`):** **0 грязных Wave 7 файлов** после коммитов Wave 7 (`f3d8cf596a`, `d3da1e6375`, `9ae9e7f953`, `191f7907ad`) и обновления этого реестра (в worktree сохраняются предсуществующие правки `package.json`, `scripts/*` и удаления `.data/*`/`scripts/*` вне скоупа Wave 7).
8. МАНИФЕСТЫ ПАДЕНИЙ И СТЕГАНИЕ АГЕНТОВ (ROT-017 / FAILURE MANIFESTOS). Любой упавший тест или проверка выдаёт подробное клиническое и архитектурное наставление (`docs/quality/FAILURE_MANIFESTOS.md`). Запрещено ориентироваться на красный крестик: чинить первопричину по Первым Принципам!

---


---

## 🔴 SEV-1: КРИТИЧЕСКОЕ (БЛОКЕРЫ ПРОДАКШЕНА)

> 📦 *Закрытые `✅ FIXED` пункты (`ROT-001`, `ROT-003..006`, `ROT-011..014`, `ROT-022..025`, `ROT-028`, `ROT-031`, `ROT-032`) перенесены 1:1 в [`SYSTEMIC_ROT_RATCHET_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET_ARCHIVE.md).*

### ROT-002: Компиляция Web (ошибки tsc) — в мониторинге при волновых правках
- Статус: 🔄 В МОНИТОРИНГЕ (`0` в `HEAD` после `Sapper #8`, поддерживается на каждом `--only` коммите через `scoped tsc` и периодический полный `npm run typecheck -w @dental/web`)

### ROT-015: `numeric(...)Rub` поля в Drizzle-схемах (деньги как NUMERIC в Postgres, не BIGINT)
- Статус: 🔄 IN PROGRESS — **закрыты и физически удалены legacy `*Rub` колонки (`0305_rot015_drop_legacy_rub_lab_loyalty.sql`, commit `7c49ceecda`) в `clinicalProtocolsTables.ts` (`lab_orders`, `lab_items`), `referralsAndCertificatesTable.ts` (`referral_campaigns`, `patient_referrals`, `gift_certificates`) и `billingInvoicesSchema.ts` (`pricelist_doctor_payrolls`); остаточные `*Rub` колонки сохранены только на фронтенд-зависимых таблицах (`service_catalog_items`, `treatment_items`, `patient_invoices`, `payments`, `cash_boxes`) до отдельной волны депрекации UI.**
- **Проверено:** `npm run check:migration-drift` → Exit Code 0 ([PARITY CONFIRMED: 100% SYNCHRONIZED — ZERO DRIFT], 195 таблиц, 49 enum, 2845 колонок, 294 DDL).
- Что сделано: В `patient_invoices` внедрена колонка `totalPriceKopecks: bigint` (.notNull().default(0n)), в `patient_payments` поле `amountKopecks` сделано строго обязательным (.notNull().default(0n)), в `insurance_contracts` и `dms_guarantee_letters` (`clinicalStopFactorsTables.ts`) `*Kopecks` переведены на `.notNull().default(0n)` (`0295`). В `7c49ceecda` (`0305`) выполнен backfill и `DROP COLUMN` для `lab_orders.{price_rub,lab_cost_rub}`, `lab_items.price_rub`, `referral_campaigns.min_first_spend_threshold_rub`, `patient_referrals.qualifying_amount_rub`, `gift_certificates.{nominal_rub,initial_balance_rub,current_balance_rub}`, `pricelist_doctor_payrolls.{price_rub,doctor_payroll_rub,clinic_margin_rub}`, а все читатели/писатели API, сидеры и тесты переведены на `*Kopecks` (`BIGINT`) и `@dental/shared/src/money.ts`.

---

## 🟠 SEV-2: АРХИТЕКТУРНАЯ ГНИЛЬ


### ROT-007: Route-файлы без `organizationId` и снос 11 сирот
- Статус: 🔄 IN PROGRESS (`30` из `320` файлов в текстовом скане `live_metrics.mjs`; в Wave 7 ~25 из 30 доказаны Scout как `[ПРОВЕРЕНО: ЧИСТО]`)
- Проверено: `ce868f5b3e`, `bb9c076c32`, `9ae9e7f953`, `191f7907ad`.
- Снос сирот: удалены `fiscal.ts`, `lanMeshService.ts`, `outbox/index.ts`, `integrations/index.ts`, `auth/loginModules/pin/index.ts`, `inventory/writeOffModules/index.ts`, `regulatoryExportTypes.ts`, `executiveCohortMetrics.ts`, `executiveScheduleMetrics.ts`, `dicomPathGuards.ts`, `dicomPixelSampler.ts`. 0 сломанных импортов.

### ROT-008: `console.log` вместо структурного логгера
- Статус: 🔄 IN PROGRESS (**169 осталось**, было `896` ➔ `528` ➔ `332` ➔ `169`) — `packages/shared/src` (**0**), runtime `apps/api/src` вне `scripts/` (**0** фактических вызовов; 7 строковых литералов в `requiredEnv.ts:1` + `BotSourceExporter.ts:6`), CLI `apps/api/src/scripts/` (**152**), `apps/web/src` (**10**: `components/settings:6` + `clientLogger.ts:4`).
- **Проверено:** `live_metrics.mjs` 2026-11-25 13:18 (`shared: 0`, `apiNonScripts: 7` литералов / `0` runtime, `apiScripts: 152`, `web: 10`).
- Что сделано: В Wave 7 (`f3d8cf596a`, `d3da1e6375`) вычищены `74` вызова в Web ClinicalMeta и `92` в Web FinanceOps (`apps/web/src`: `173 -> 10`).

### ROT-009: God-файлы > 500 строк
- Статус: 🔄 IN PROGRESS — декомпозированы монолиты кассы/рассрочек/баланса/ККТ (`cashInstallmentsRoutes.ts` 1113→15L, `patientBalanceService.ts` 996→60L, `lanKktDriverService.ts` 1287→132L, `fiscalReceiptQueueService.ts` 9L, `fiscal54fzService.ts` 206L, `cashboxRefundRoutes.ts` 186L + снесён дубль маршрута возврата), остаются извлечённые модули >500L (`advanceOperationsService.ts` 803L, `installmentContractsRoutes.ts` 661L, `installmentTranchePayRoutes.ts` 502L, `fiscalQueueWorker.ts` 557L) и `main.tsx`.

### ROT-016: Грязных файлов в worktree (uncommitted)
- **Статус:** 🔄 IN PROGRESS — коммитится строго пофайлово `--only` на `Single-Writer L1` по мере завершения 6 параллельных воркеров (`f9e54731`, `6290e81c`, `a98dd0f3`, `541739a0`, `35478333`, `1458132d`).

### ROT-033: Планы и коммиты рассинхронизированы — локальные имена волн и врущие доки (P1)
- **Статус:** 🔴 OPEN (`2026-12-20`): `~60` коммитов `16–20.12` под метками `Wave 2..10`, `W40-B/C/D/g`, `solo L1 wave`, `Slot 3` — `W40` занят VKK/785н, `Wave 4` встречается дважды (`76cc7cc610`, `4058952572`); нумерация `DF-BUG-05/06` в коммитах ≠ `DF-BUG-04/05` в `ROT-019`; `00_MASTER`/`01`/`08_RELEASE` стояли на `15–18.12` (DDL `0346`) при факте `0348`. Фикс → `W73`/`H-74` (гейт `commit-msg` + `check:docs-drift`).


### ROT-035: UI-раздувание десктопной шапки Расписания — пустая дыра `ScheduleChairHeader` и двойной Primary CTA (P1)
- **Статус:** 🔄 IN PROGRESS (`2026-12-26`, остаток в `#schedule` добивает `f149ff62` по вердикту `1ec81014` `6.0/10`: пустая дыра `+ Назначить врача` в занятом Кабинете 1, `clip: 10`, красная длинная таблетка должников, `pb-24` на `390x844`).

### ROT-036: Финансовый рассинхрон долга пациента (4–5 разных сумм), статус смены и дубли `#pricelist` (P0/P1)
- **Статус:** 🟡 `BACKEND ✅ 80c81b4925 + 0190c7af2e` (`95/95 ×2`, `17/17 ×2`, `12/12 ×2`, `5/5 ×2`, `3/3 ×2 PASS`, `origin/main`) + `UI R3 IN FLIGHT` (`117e68af` по 52 PNG `af387c71`):
  - **Доказанный корень (`11369bc6`, live PG18 `READ ONLY`):** автономные `patient_invoices` (`visit_id=null`, без `treatment_items`) игнорировались в `patientBalanceAndDebtsQuery` / `financeSliceExtractors` / `debtReports` (у Кузнецова терялись `45 000 + 7 700 ₽` и `20 000 ₽` аванса гасили несвязанный `proposed` `35 000 ₽` → `15 000 ₽`; у Воронова терялись `14 500 ₽`!). ПОСЛЕ: все 4 API сходятся (`Кузнецов = 67 700 ₽` = `32 700 ₽` счетов + `35 000 ₽` `proposed`; `Воронов = 39 500 ₽`). Закрыта дыра подмены `totalAmountKopecks` (`400 InvoiceTotalMismatch`), добавлены `percentageOfKopecksBigInt` и опциональность `PaymentRow.amountRub` с безопасным приоритетом `amountKopecks`.
  - **Закрыто в `0190c7af2e` (`bc3dfbda` + L1 снятие 5 `t.skip`):** (1) `communication_events` `patient_id = NULL` (`27` валидных непривязанных звонков в демо-орг) честно отделены от битых строк (`report.counts.communicationEventsUnlinked`, `0` ложных contract-warnings); (2) `sampleData/billing.ts` `unpaidDocuments` включает автономные `patient_invoices` (`PENDING_PATIENT_INVOICE_STATUSES` 1-в-1 с `pendingInvoicesHandler`), а `paidEligibleTaxKop` переведён на per-patient `bigint` с вычетом автономных счетов (не раздувает вычет НДФЛ!); (3) `sampleData.test.ts` (`17/17 ×2`), `patientRelationships.test.ts` (`12/12 ×2`), `patientInsightDropsCancelledTreatment.test.ts` (`5/5 ×2`, сняты все 5 `t.skip`!).
  - **Остаток на фронте (`117e68af`):** `FinancePlanning`/`useFinanceView`/`CashboxQuickCard` всё ещё показывают 4 разные суммы Кузнецова (`67 700` vs `32 700` vs `15 000` vs `7 700`), `PersonalBalanceCard.tsx:65` пишет `(доступно для списания)` при долге `-67 700 ₽`, `CashboxQuickCard` на `390px` режет CTA в `П..`.
  - **Починено и подтверждено глазами (`36496d8a` + `af387c71`):** `duplicateInvoiceNumbers = []`, `hasOpenShift: false` синхронно на `#finance`/`#cashbox`/`#shift`, `FinanceLedger` `0` сырых UUID и `0` «документ не найден», ложная строка «0 документов без оплаты» убрана, Wheeler 2.5D 32 зуба в Dark Mode.


### ROT-037: Коллизия обрезки timestamp-префикса UUIDv7 (`.slice(0, 4..8)`) (P1 — **API W2+W3 `✅ 43 файла`, Web `24 файла / 30 хитов` + `DDL 0316`!**)
- **Статус:** 🔄 IN PROGRESS (`2026-12-26`, `fa031da8d9` + `e49f64e33b` (`27` API) + **`0190c7af2e` (`16` API W3, `8` `[ПРОВЕРЕНО: ЧИСТО]` UUIDv4/SHA-256, `5` `[DDL-BLOCKER 0316]`, попутно убран `Math.random()` в `mdlpOutboxService.ts:461`)**; **открыты: (1) Web `24 файла / 30 хитов` `.slice(0, 6..12).toUpperCase()`, (2) `PatientCockpitInfoCard.tsx:18` `карта № 01a000` (в ремонте `57f8bfb3`), (3) DDL-миграция для `0316` QR-триггеров!**):
  - **Точный список Web-хвостов (`24` файла, `2026-12-26`):** `components/egisz/__tests__/egiszTestFixtures.ts`, `implants/implantQuickPresets.ts`, `lab/{DentalLabOrdersView,DentalLabStudioModal,labBarcodeQr}.ts(x)`, `lab/ordersView/constants.tsx`, `marketing/MarketingNewPromoForm.tsx`, `orthopedics/chairside/useOrthopedicsChairsideActions.ts`, `patients/tabs/{TreatmentPlansTab,documents/PatientDocumentsModalsWrapper,treatmentPlans/useTreatmentPlansHydration}.ts(x)`, `photography/ClinicalPhotoProtocolModal.tsx`, `portal/patientCabinet/{documents/documentsTaxCertificate,patientCabinetMapper}.ts`, `portal/telegramMiniApp/cabinet/useTelegramPortalCabinet.ts`, `radiology/RadiologyModule.tsx`, `schedule/useQuickBookingCollision.ts`, `treatment-plans/TreatmentPlanContractPrint.tsx`, `visit/completionModules/visitInvoiceCreationService.ts`, `warranty/warrantyPassport/hooks/useWarrantyCertificateBuild.ts`, `documentValidators/clinicalFormValidators.ts`, `hooks/domains/{documents/derived/useDocumentMedicalCardValues,usePatientIntakeLogic}.ts`, `pages/public/budgetSign/PublicBudgetAcceptedCard.tsx`.
  - **Зафиксированные `[ПРОВЕРЕНО: ЧИСТО]` (UUIDv4 / SHA-256, не трогать):** `priceFreezeTokensQuery.ts:220`, `payrollSettlementDbQueries.ts:283`, `manageDocumentsConsentsTool.ts:443,597`, `claimApprovalHandlers.ts:460`, `policyMutationHandlers.ts:378`, `certificateIssuance.ts:279`, `dmsClaimsRegistryService.ts:188` *(6 hex = 24 бита — в будущем seq/10 hex при росте >4k реестров/день)*, `dmsGuaranteeParserService.ts:243`, `pdnComplianceAndLnaService.ts:657`, `autoclaveLogParser.ts:370` (`sha256`).
  - **Точная математика коллизии:** UUIDv7 хранит 48-битный `unix_ts_ms` в первых 12 hex-символах. `id.slice(0, 6)` меняется раз в **4,66 часа**, а `id.slice(0, 8)` — раз в **65,5 секунд** (и одинаков у всей пачки/сида!). Все сущности в этом окне получают **идентичный номер**. *(Важно: `crypto.randomUUID().slice(0, 8)` — это UUIDv4, не коллизия; не путать!)*
  - **Подтверждённые горячие места (`2026-12-26`):** `clinicalImplants/passportRoute.ts:144,181` (`IMP-PASSPORT-*`, `ЭМК-*`), `invoiceRoutes/handlers/generateInvoiceHandler.ts:173` (`contractNumber`), `db/priceFreezeTokensQuery.ts:219` (`PFT-*`), `sanpin/autoclaveBatchPouchesPrint.ts:22`, `sanpinConsolidatedMappers.ts:225`, `wasteStickerHelper.ts:64`, `lab/labBarcodeQr.ts:113` + ~`35` API (`labOrder*`, `warrantyPassportHandler`, `claimApprovalHandlers`, `policyMutationHandlers`, `portalPaymentsRoutes`, `portalTaxCertRoutes`, `familyFnsTaxService`, `prescriptionCreateService`, `corporateContractsService`, `catalogXmlGenerator`, `offersXmlGenerator`, `pediatricDiplomaRoutes`, `payroll*`) и `28` Web файлов (`patientCabinetMapper.ts`, `documentsTaxCertificate.ts`, `DentalLabOrdersView.tsx`, `DentalLabStudioModal.tsx` и др.).
  - **SSOT-решение:** единый хелпер `formatShortEntityCode(id, len = 8)` в `@dental/shared` (берёт нижние биты энтропии `rand_b`, никогда timestamp-префикс UUIDv7!) + 2-UUIDv7 регресс-тесты + статический сторож в `scripts/**`.
  - **DDL-блокер QR (`0316_...sql:249,259,280,288`):** PG-триггеры `dente_sync_pri_implant_installations()` и `dente_sync_pri_lab_orders()` индексируют `public_route_index` по `upper(substring(id::text, 1, 8))` (`IMP-PASSPORT-*`) и `upper(substring(replace(organization_id::text, '-', ''), 1, 6))` (`WP-*`), а `readCertificateRoutes.ts:72,136` ищет по тому же SQL — перевод `IMP-PASSPORT-*`/`WP-*` на `rand_b` требует отдельной DDL-миграции (с сохранением старых алиасов для уже напечатанных QR!).

### ROT-041: Скрытое хранение клинических данных в `localStorage` + остатки UTC-срезов на фронте и `fixed bottom-[0-4]` (P0/P1 — досье `bb920833` `2026-12-26`)
- **Статус:** 🟡 `W1` ГОТОВА НА ДИСКЕ (`15ea4d05`, ждёт 4-State Flash PNG `c469b5c2` → `--only` коммит; открыта `W2`):
  - **Закрыто в `W1` (`15ea4d05`, `6/6 ×2` + `61/61` + `51/51` + `58/58`):** SSOT `clearClinicScopedLocalStorage` встроен в `switchChairsideOperator` (строго ПОСЛЕ `parkDirtyVisitDraftForStaff`), `executeStaffLogoutBarrier` и `isolateBranchScopedClientState` (все `SAFE_DEVICE_UI_PREF_KEYS` сохранены!); `0` base64 `data:image/` и `0` `"cbct-patient"`/`"chairside"` в `localStorage`; org/user-скоупинг прайса/лаб/саг/перио; сняты фантомы `"A2"`/`24000`/`7500`; 3-поясная TZ (`DoctorShiftTimeline`, `ManipulationsTableView`, `scheduleCollisionUtils`, `dateTimeUtils`); `Dental3dMobileToolbar` `absolute` в embedded; `ClinicControlCenterPopover` `z-[70]` + `safe-area-inset-bottom`.
  - **Остаток на `W2`:** кросс-вкладочный `storage` event в `useAppSessionAuth.ts:415-436` (сброс RAM-буферов `cbctAttachmentMemoryStore` / `clearPendingLabShadePreset` и `clearClinicScopedLocalStorage()` при удалённом логауте!), серверное хранилище для КЛКТ/Эндо/ЗТЛ превью после `F5`, и стоп-зона `CoreFlow`/`SanPin` (`dente_pending_checkout`, `visitDraftStorage`, `doctorChairSessions`, `shiftSanpinPersistence`, `useClinicSystemStatus`, `DentalLabReadyInClinicModal`, `appointmentCheckoutHelper.ts:36` `2500` ₽).


### ROT-043: Массовый скрытый `t.skip()` / `.skip(` в API-тестах (`412 → 259 → 141` AST хитов, **Wave 1 `0283a0f013` + Wave 2 `7d3e2b27` `🟡 ON DISK ✅` `2026-12-26`**) (P1)
- **Статус:** 🔄 IN PROGRESS (`2026-12-26`, Wave 1 `23ffb01b` в `origin/main`, Wave 2 `7d3e2b27` **`killed`, `28` файлов, ждёт `--only` коммит после `task-54479`!**):
  - **Замер AST `conditional_db_skip_debt` (`check-test-safety.mjs`):** **`412 / 91 → 259 / 68 → 141 / 45 файлов`** (**`−271` хит / `−46` файлов суммарно!**; `11/12` hard-zero = `0/0`; `test-phantom-no-sut=1/0` чужой `hardwareSettingsStudio.test.ts:353` → маякнуто `6867c680`). `27/27` тест-файлов Wave 2 **`0 skipped, 0 failed` ×2 PG18**!
  - **Реальный прод-баг в деньгах, вскрытый живой PG18 (`prosecutor14`):** `apps/api/src/services/patients/patientMergeModules/patientMergeReconciliation.ts` — `familyGroups.balanceKopecks` имеет `DEFAULT 0 NOT NULL`, поэтому старая проверка `dupFamily.balanceKopecks != null ? ... : parseKopecks(dupFamily.balance)` **всегда брала `0n` и молча теряла legacy `balance` (`3500.50 ₽ → 0 ₽`)** при слиянии семейных групп! **ПОЧИНЕН.**
  - **Blast-Radius скан L1 (`2026-12-26`, точно такие же `family.balanceKopecks != null` на `NOT NULL DEFAULT 0`!):**
    * `apps/api/src/routes/family/familyGroupWriteRoutes.ts:957`
    * `apps/api/src/services/familyWallet/modules/familyRefundOperation.ts:82`
    * `apps/api/src/services/familyWallet/modules/familyWalletFacade.ts:124,171`
    * **`[ПРОВЕРЕНО: ЧИСТО]`:** `patientMergeReconciliation.ts:392,398` (рядом читается `dupBalLegacyKop`/`primBalLegacyKop`).
    *(Кандидат на отдельный микро-фикс + `NOT NULL DEFAULT 0` аудит перед `DDL 0357`!)*
  - **Новый прод-риск (`acquiringGatewayService.ts:308`):** `handleSbpWebhookRefund` падает `500` на `chk_cash_boxes_balance_nonneg`, если на безналичной кассе баланс `0` (новая касса / после инкассации) → нужно явное решение (`409` vs мягкий минус на безнале).
  - **Бонус-фиксы Wave 2:** `helium226BypassBatch12.test.ts` (`7/7 ×2`, опровергнуто: `POST /api/patients/recall-candidates/invite` живой в `inviteRoutes.ts:179`, падало на `KeyRingConfigurationError`), `helium212BypassBatch5.test.ts` (`4/4 ×2`), `helium175AuditFixes.test.ts:306` (`6/6 ×2`, `DEFAULT_CLINIC_TIMEZONE = Europe/Moscow`), `p1AuditDoorsAndMutations.test.ts #7` (`7/7 ×2`, `idempotency-key`).
  - **Остаток для `ROT-043 Wave 3` (`141 hits / 45 files`):** `inventoryStockDeductionStress`, `invoiceAndCashboxAcidStress`, `wave6..8OnRoute*`, `tier4-clinical-workloads`, `fiscal54fzAutomation`, `egiszOutboxConcurrency`, `pediatricFixerSurgeon`, `priceListMatchesTreatmentItems`, 21 `routes/*`, 4 `security/*`, `clinicScheduleSingleWriter`, `dispatcherConsentGate`, `messengersOverviewAndSecurity`, `agentProactiveAndNudgeRoutes`, `anesthesiaAndImplantsFixerRedTeam`.
  - **Реальные баги контрактов, вскрытые снятием `t.skip()` и починенные в Wave 1:** `tier2Suite`/`tier3` (`401` устаревший `x-dente-admin-secret` + `400` нет `idempotency-key`), `prosecutor2/4` (`401 StaffAuthRequired` на `/duplicates/merge` + `23505` повторный `×2`), `waitlistMatches` (`400` нет `idempotency-key`), `patientRecall` (`404 GET /api/patients/recall-candidates` → канон `GET /api/recalls/candidates`).
  - **Blast-Radius (`patientRecall`):** устаревший `GET /api/patients/recall-candidates` также найден в `apps/api/src/tests/helium226BypassBatch12.test.ts` (передать Wave 2!).
  - **Побочное наблюдение:** 4 старые миграции (`0318`, `0323`, `0327`, `0331`) печатают `[migrate] ИЗМЕНЁН ПОСЛЕ ПРИМЕНЕНИЯ`; `waveB1FoundationAndIdempotency.test.ts` требует `timeoutSec >= 60`; `apps/api/tsconfig.tests.json` при параллельном рое ловит OOM `134` на 2–3 ГБ (гнать в тихом окне!).
  - **Точный остаток Wave 2 (`58` файлов / `228` regex-хитов, стоп-зона `anesthesiaAndImplantsFixerRedTeam.test.ts` до `ROT-061`):** высокий приоритет `redTeamVisitsAndAppointmentsInquisition`, `prosecutor9..14`, `wave15CoreContractsAndFiscalFixer`, `wave9LeadsPatientsSecurityAndResilience`, `audienceBirthdayTimeZone`, `createInvoiceEndpoint`, `inventoryTelephonyBody`, `patientPatchMedicalCardPersistence`, `treatmentPlanFeedsMoney`, `wave15ClinicalFixer`, `wave6PlanBatchAndAuditGaps`, `wave9FiscalSbpSberAndFamilyIntegrity`, `wave10MarketingAndAuditImmutabilityAttack`, `wave11ScheduleLeadsAndCommunicationsPrivacyAttack` + средний/хвосты.

### ROT-044: JS-обрезка строк `.slice(0, N) + "...|…"` в UI вместо CSS/переноса (`27` файлов / `31` хит, P1)
- **Статус:** 🔄 IN PROGRESS (`2026-12-26`, горячие хиты `patientFormatters.ts:73` и `MarketingRomiTable.tsx:39` отданы `117e68af` и `57f8bfb3`):
  - **Точный замер диска (`2026-12-26`):** **`27` файлов (`31` хит)** в `apps/web/src/**` (полный список — [spill-1798279346656-batch_search-1b83957c4b11.txt](file:///C:/Users/Admin/.gemini/cache/agy-fast/spills/spill-1798279346656-batch_search-1b83957c4b11.txt)).
  - **Опасные / приоритетные точки:** `patients/mobile/patientFormatters.ts:73` (обрезает **название аллергена** `slice(0, 30) + "…"`!), `inventory/ServiceConsumableNormsDrawer.tsx:204` (`slice(0, 37) + "…"` внутри `<DenteSelect>`, поймано `c469b5c2`), `marketing/MarketingRomiTable.tsx:39` (`slice(0, 17) + "…"`), `visit/dynamicTeethSelector.ts:230` (`slice(0, 15) + "…"`), `copilot/actionConfirm/actionConfirmDiff.ts:165` (`patientId.slice(0, 8) + "..."` — UUIDv7!), `loyalty/loyaltyCatalogData.ts:228,313`, `sanpin/RetroactiveBatchTable.tsx:246`, `sanpin/retroactive/RetroactiveDisplayRow.tsx:91`, `emr/record/tabs/RecordDiariesTab.tsx:560`, `settings/helpers/dicomLabels.ts:29`, `services/hardware/printerModules/escPosReceiptBuilder.ts:222,309`.
  - **DoD:** аллергены, диагнозы и названия услуг НИКОГДА не режутся `slice + "…"` в JS; для технических SHA-256 хэшей допускается явный `middle-truncate` с `title`/копированием.

### ROT-045: Устаревшие `/api/warehouse/*` URL в тестах + дубли/слепые точки `QuickBookingDrawer` и `Warehouse` (P1)
- **Статус:** 🔴 OPEN (`2026-12-26`, вскрыто `bc3dfbda` + `c469b5c2` + `batch_search`):
  - **Устаревший URL `/api/warehouse/` (`5` файлов / `40` хитов):** `ztlRemakesAndWarehouseFefoBom6G.test.ts:939,957,974,989` (падает **`404 Route POST:/api/warehouse/.../receive-batch not found`**, канон — `POST /api/inventory/receive-batch`), `routes/fefoAndMultiTenderInquisitor.test.ts` (`2`), `routes/shiftBatchDeduction.test.ts` (`4`), `routes/warehouseSoftOverdraftAndTechCardInquisitor.test.ts` (`12`), `routes/warehouseStockEndpoint.test.ts` (`18`). Проверить каждый: легальный alias в роутере vs мёртвый URL после Wave 2 (`a067383d51`).
  - **Вторая слепая точка `<QuickBookingDrawer>`:** `components/chat/operatorDesk/OmnichannelOperatorDeskView.tsx:223-247` не передаёт `dashboard`/`setDashboard` (отдано `21b0ce82`).
  - **Свежие дефекты `Warehouse 12` (`c469b5c2`, досъёмка `09` mob_dark + `10` идёт):** двойной баннер овердрафта + скрытый `WarehouseStockAlertsBar` на `390×844` + дубли строк сида (`05`), недостижимость `WarehouseBatchTrackingModal` на `390×844` + `mm/dd/yyyy` + кнопка `+ Скрыть форму` (`WarehouseBatchTrackingModal.tsx:147`, `InboundWaybillModal.tsx:667`) (`06`), `ServiceConsumableNormsDrawer.tsx:204` 5 вертикальных этажей на `1440px` + `slice(0, 37)` (`07`), `Закупки`: `0 ₽` оценки и расхождение **`64 vs 60` / `26 vs 25`** между 30д-прогнозом и «Точкой дозаказа 90д» (`08`), **`09` (`clinical-bundles`):** двойной префикс `Пакет «Пакет: ...»` и бренд `Estelite` (`bundles/bundleRegistry.ts:29,50`), кривой падеж `реставрация светоотверждаемый нанокомпозит` (`StudioClinicalBundlesTab.tsx:22`), **на `390×844` вкладка `tab-clinical-bundles` полностью скрыта `hidden md:block`** (`TreatmentPlanStudioModal.tsx:433-467`).



### ROT-046..054 (Консолидированные открытые остатки Blast-Radius; полные R1–R5 логи перенесены 1:1 в `SYSTEMIC_ROT_RATCHET_ARCHIVE.md`)
- **Статус:** 🔄 IN PROGRESS (все критические баги R1–R6 закрыты на диске; здесь зафиксированы только **реально оставшиеся незакрытые хвосты** для `08Y-7J` / тихого окна):
  1. **`DenteButton h-auto` без `multiline` (`0423584c`):** `375` оставшихся хитов вне `booking/` и `patients/` (горячие на `390×844`: `auth/*` — берёт `3b22d8df`, `chat/WhatsAppEmptyStatePresets`, `ChannelConversationList`, `ToothPickerBottomSheet`, `VisitSurgeryNormsGrid`, `TherapyPresetSelector`, `VisitSecondaryPanelsInner`, `WarrantyRemediationForm`).
  2. **`flex-scroll-no-shrink0` + `max-h > 88dvh` + тёмные фоны:** проверить CSS `docNavPart12.css:50` & `docNavPart14.css:16-17` (`94vh`), `FamilyWalletModalView.tsx:57` (`92vh`), `DsdAestheticStudioModal.tsx:445` (`96vh`), `styles/modules/{plan-scenarios,protocol-rules,visit-workspace}.css` (светлые фоны в Dark Mode), `PatientChildRepresentativeSection.tsx:39` (`pCTA=2`).
  3. **Скрытые кнопки на `390×844` (`!hidden sm:!inline-flex`):** `TreatmentPlansTab.tsx:425,438,451,465`, `VisitHeaderActionsToolbar.tsx:100`, `VisitHeaderQuickTools.tsx:70`.
  4. **Нестабильные `[..., auth]` зависимости в хуках (риск 429-шторма — `17+` файлов):** `usePatientDuplicates`, `useImagingAiAnalysis`, `useImagingMeasurementsPersistence`, `MaterialBomsSettingsPanel`, `useInventoryLogic`, `useCommunicationConsents`, `usePatientArchiveAndBlacklistLogic`, `useScheduleClipboard`, `useFreedSlotsReport`, `useScheduleRosterData`, `useScheduleShortcuts`, `useWaitlistState`, `useClinicFiscalSettings`, `useClinicalTasksFetch`, `AuditLogsPanel`, `CorporateContractsPanel`, `DlpProtectionPanel`, `ItAdminBranchCloneTab`.
  5. **Сырые `<input type="date">` (остаток `~10` вне сносимого `sanpin`):** `InboundWaybillModal`, `InventoryItemFormModal`, `MobileInboundFormBody`, `ExpressWaybillFormBody`, `WaybillEditorSupplierFields`, `CashRegisterManualCorrectionPanel`, `ShiftAcquiringReconciliationTab`, `RescheduleSheet`, `CorporateContractsPanel`, `FiscalTaxProfilesSection`, `CurrencyAndFiscalCodesCard`.
  6. **Клинические & Copy/TZ хвосты:** `12` пресетов «Соматически здоров» мимо `allergies`, `useAnamnesisActions.ts:116-135` (не сбрасывать `selectedRisks`/`anticoagulantName`/`bisphosphonateName`), `AiAnalysisMenuButtons.tsx:125` (`disabled={radiologyAiLoading}` — 8e!), `components/shift/shiftDateHelpers.ts:13` (`formatClockTime` без `clinicTimezone`), `PatientRecallsKanbanCard.tsx:45` & `PatientRecallsTaskCallCard.tsx:55,94` (`tel:` без `formatPhoneNumber`), `supplyEdo.ts:39`/`supplyEdoRoutes.ts:289` (`leadTimeDays: 3` vs `DEFAULT_LEAD_TIME_DAYS = 5`), `DenteTextarea.tsx:78` (безусловный `w-full`), `telephonyCallLifecycleHandler.ts` (`>300с`), остаточные бренды (`Estelite`/`Filtek`/`Straumann`/`Air-Flow`/`Osstem`) в каталогах/пресетах/сидерах, `"Проверка..."` (8 файлов), голое `"Далее"` (3 файла), `apps/web/src/main.tsx` (сырой `hashchange` vs `routingSsotRatchet6G`).
  7. **Предсуществующие тест/TS хвосты (тихое окно):** `~20` ошибок `web tsc` (вкл. `RecordDiariesTab.tsx:219`, `services/inventoryApi.ts`, `FinanceLedger.tsx:67`, `MarketingDashboardView.tsx:94`, `useVisitTimerLogic.ts:88`), 3 legacy API-теста (`treatmentPlanPersonalize`, `treatmentPlanValidatorAndCommenter`, `redTeamVisitsAndAppointmentsInquisition`), 5 web-тестов (`cashierSSOTSuite`, `knowledgeBaseAndRoleOnboarding08T`, `patientNoShowRiskAutonomy`, `f13RoleScreenAuditMatrix`, `unauth401GuardsAndLoginHydration6G`, `pediatricBraveryDiplomaPrinting`), корневой `index.html` (`2901L` — кандидат на 2FP `git rm`).


### ROT-060: Возврат и сквозное покрытие мультиязычности и мультистрановости (`Horizon-I2`: 6 локалей, RTL, валюты, нумерация зубов, `countryCompliancePacks`) (P1 — ⏳ QUEUED `2026-12-26`, решение владельца!)
- **Реальный статус на диске (`2026-12-26`, проверено `read_file` + `batch_search`):**
  - **Мощный фундамент УЖЕ построен и зелёный:**
    * `packages/shared/src/intl/**`: `icuMessageEngine.ts`, `pluralRules.ts`, `dateAndLocaleFormatters.ts`, `personAndPhoneFormatters.ts`, `currencySpecs.ts` + `currencySpecsData.ts`, `countryCompliancePacks.ts` (`CisEu` + `Global`).
    * БД PG18: `DDL 0343_i18n_currency_and_cis_profiles.sql` + `apps/api/src/db/schema/i18nCisFiscal.ts`.
    * Frontend Runtime: `ClinicLocaleProvider` (обёрнут вокруг `App.tsx`), `ClinicLocaleContext.tsx`, `i18nStore.ts` (двухконтурный `staffUiLocale` ≠ `patientPreferredLocale`, `currencyCode`/`patientCurrencyCode`, `toothNotation: fdi|universal|palmer`, `applyCountryCompliancePreset`, `RTL` `<html dir>` + `ClinicalLtrBoundary` для одонтограммы/КТ), `6` полных локалей (`ru-RU`, `en-US`, `kk-KZ`, `uz-Latn-UZ`, `de-DE`, `ar-AE`) × `10` namespaces (`common`, `nav`, `auth`, `schedule`, `patients`, `clinical`, `billing`, `portal`, `print`, `settings`) + CI-гейт `scripts/check-i18n.mjs` (`100%` паритет ключей + ICU + баны `8x/8zg`).
  - **Где реальная дыра (почему «забили»):**
    1. **`ClinicLocaleSwitcherPanel` НЕ смонтирован в боевые Настройки клиники (`SettingsWorkspaceShell`)** — живёт только в `ClinicLocaleLiveStandShell.tsx` (стенде)! Врач/владелец в живой CRM не может переключить язык, страну, валюту или нотацию зубов с сохранением в PG18 (`0343`).
    2. **Покрытие UI `< 5%`:** `useTranslation` / `useClinicLocale` подключены всего в ~15 файлах (`App.tsx`, `InvoicesView`, `DocumentsStudioModal`, `DentePrint*`, `workspaceUiLabels.ts`). 95% экранов хардкодят кириллицу, `₽` (через `formatKopecksToRub` вместо `formatMoney`), `+7` и `ru-RU`.
    3. **Отсутствует ratcheted guard покрытия в `scripts/check-i18n.mjs`:** скрипт проверяет паритет только *внутри* словарей, но не мерит `%` покрытия доменов и не тормозит новые хардкоды `₽` / `+7` / кириллицы в уже локализованных доменах.
- **Поэтапный план возврата (без хаоса и без поломки `dente-editorial-copy` — `ru-RU` остаётся эталонным живым русским словарём):**
  - **Волна I2-0 (Инфраструктура + Сторож, 0 DDL) — 🟡 ON DISK ✅ (`0ce6684f`, 25 файлов, `check:i18n` 1266 ключей / 1416 ICU checks, `check:scripts-budget 205/205`, `7/7+7/7+19/19+14/14+5/5+3/3+5/5 ×2`, `copy-slop 0/0`, `diff 0`, `API+WEB tsc 0`):**
    1. Смонтированы 2 живые карточки: `ClinicLocalizationSettingsCard` (в `Настройки → Клиника`) + `ProfileLanguageSettingsCard` (в `Настройки → Профиль`) с реальным `PUT /api/settings/v2/batch` + зеркалом `DDL 0343` (`clinicSettingsEngine.ts`) и авто-гидрацией при `F5`/`branch:changed`/`staff:switched`/`auth:changed` (`0` unauth fetch, 152-ФЗ авто-очистка).
    2. `scripts/check-i18n.mjs --coverage --json` + `LOCALIZED_DOMAINS` (`5` файлов, `0` регрессий): живой замер **`7 401` UI-файлов, `25` wired (`0.3%`), `370` файлов `₽`, `83` `+7`, `399` `ru-RU`, `2 853` RawJSX** (`I2-A` `903`, `I2-B` `1 080`, `I2-C` `2 588`, `I2-D` `2 818`).
    3. `chartFormatting.ts` + `DenteMoney.tsx` переведены на активную `currencyCode` + `staffUiLocale` (`RUB/KZT/UZS/USD/EUR/AED/JPY/KWD`), `100%` совместимость на `ru-RU + RUB`.
    4. **Риск DDL `0343`:** `organizations.{country_code,currency_code}` имеет CIS `CHECK` (6 стран СНГ); сейчас `AE/US/DE` безопасно живут в `clinic_settings_v2` без падения `23514`, позже при расширении юрисдикций ослабить `CHECK`.
    5. Ждёт короткий Flash-пруф (`ru-RU` + `ar-AE` RTL на `Settings → Клиника/Профиль`) + `--only` коммит.
  - **Волна I2-A1 (`Shell + Navigation + Auth`, `3b22d8df` — ✅ `R2 ACCEPT 9.5/10` / `Текст 9.5/10` `d1b03821`, оба убиты, готово к `--only` коммиту!):** закрыты все 4 P1 R1 (`DemoModeBanner.tsx` 6 локалей + «Ещё» без клиппинга, `LOCALIZED_DOMAINS` `78→79`, Bidi плейсхолдер `ar-AE`, системный фикс `DenteSegmented.tsx` `MutationObserver` на `dir`/`value`/`options`, `activeAuthTab="Demo"`, `auth-de-mobile`, `Войти в клинику →`, `10` PNG `uniqueMd5=10/10`). **Мелкие P2 (закрыть в `I2-A2`):** (1) `shell-ar-rtl`: `+` в тулбаре `0.00+` из-за `\u200F` (RLM) внутри `Intl.NumberFormat('ar-AE')` → `.replace(/\u200F/g, "")` внутри `<bdi dir="ltr">`; (2) `de-DE/auth.ts`: опечатка `Demo as Zahnarzt` → `Demo als Zahnarzt`. **Побочные находки:** (1) `rot035ScheduleCompactChromeAndSubShifts.test.tsx:299` ждёт старую `border-[var(--primary)]/50` после `261f6ff37c`; (2) `demoModeIsolationInquisition.test.ts:267` (`WaitingLoungeSignage.tsx:107` `Сейчас` vs `В данный момент`).
  - **Волна I2-A2 (остаток `I2-A`, ⏳ QUEUED):** `settings` (`529f, 331 RawJSX, 24 ₽, 12 +7`), `portal` (`258f, 108 RawJSX, 18 ₽, 13 +7`), `pages` (`42f, 27 RawJSX, 4 ₽, 1 +7`).
  - **Заметка для `I2-B` (`patients` RTL):** на `shell-ar-rtl-desktop-light.png` замечены неизолированные телефоны `234-56-78 (916) 7+` и долг `-14 300` — обернуть в `<bdi dir="ltr">`!
  - **Волна I2-B (Ежедневное ядро):** `Schedule` (расписание + быстрая запись + формат времени 12/24ч + первый день недели `getWeekStartDay`) + `Patients` (`formatPersonName` + `formatPhone`) + `Cashbox/Billing` (`formatMoney`).
  - **Волна I2-C (Клиническое ядро + RTL-броня):** `Odontogram` (`ClinicalLtrBoundary` + `formatTooth` FDI/Universal/Palmer) + `EMK/Visit` + `TreatmentPlans` + `Print A4` (`tPatient`, вкл. `TreatmentRoadmapPrintSvg`).
  - **Волна I2-D (Руководитель + бэк-офис):** `Analytics` (`DenteSankeyFlow`, `DenteBulletBar`, `ExecutiveAnalytics*`) + `Autopilot/Recalls` + `Inventory`.
- **Прогноз рисков:** (1) не ломать `check:copy-slop` — `check-i18n.mjs` и `check-copy-slop.mjs` должны прогоняться вместе по `dictionaries/ru-RU/*.ts`, чтобы в русском словаре был такой же чистый живой текст без канцелярита и ИИ-слопа; (2) на `ar-AE` (`RTL`) проверять `ClinicalLtrBoundary` на Wheeler 2.5D и КЛКТ (зубы 11–18/21–28 НЕ зеркалятся!), плюс Flash 4-State PNG (`en-US`, `ar-AE` RTL, `kk-KZ`) после каждой волны I2-A..D; (3) ключи в 6 локалях добавлять атомарно в одном коммите — `check:i18n` падает при малейшем рассинхроне.


### ROT-049: Прогноз следующих рисков (`2026-12-26`, превентивный радар `Часть 15`)
- **Статус:** ⏳ QUEUED (обязательная проверка после посадки `08Y-7H/I`):
  1. **Тёмная тема в остальных `4` CSS-файлах** (`plan-scenarios`, `protocol-rules`, `visit-notes`, `visit-workspace`) почти наверняка даст такие же кремовые пятна `luminance ~245`, как `schedule-flow.css:541-543` — зачистить до финального прогона!
  2. **Потеря функций на `390×844` в `TreatmentPlansTab` и `VisitHeader*`** — те же `!hidden sm:!inline-flex` прячут действия врача/куратора на смартфоне (проверить, есть ли мобильный дубль у каждого из `12` хитов!).
  3. **Совместимость `0316` QR при будущей миграции `ROT-037`:** нельзя сносить старые `IMP-PASSPORT-*` / `WP-*` без таблицы алиасов — иначе уже выданные бумажные паспорта пациентов дадут `404`.
  4. **Zero-Seed «День 1 пустой клиники» (`ROT-040`):** обязателен отдельный 4-State прогон при `0` пациентов/счетов/врачей/прайса/автоклавов (`NaN`, `0 ₽` ложные графики, `403/404` шумы в консоли, `/api/settings/mobile-app` и `GET /api/agent/sessions/*/events`).
  5. **Длинные `localStorage` сессии и `StrictMode` double-mount:** проверить все хуки списков (`use*State.ts`) на нестабильные зависимости объектов контекста (прецедент `useRecallHubState.ts:111-118` → **`162× HTTP 429`**!).
  6. **Оконный `tsc` OOM + `sanitary-baseline.json` (`prodFiles: 12619 < 12629`):** после схождения всех UI-волн обязательно выполнить тихое окно (`CPU < 45%`, остановить `:4100`/`:5173`, `typecheck 0/0/0`, `generate-openapi`, `index_repository`).


### ROT-040: «День 1 пустой новой клиники» (Zero-Seed), гонки гидратации и мобильная потеря стейта (P1)
- **Статус:** 🔄 IN PROGRESS (`2026-12-26`, в работе `f5b94514`, `cf404414`, `da11553f` + запланированный отдельный Zero-Seed Flash-аудит):
  - **Симптомы:** (1) `useScheduleSlotLease` давал self-lock `409` одному пользователю и гонку `keepalive DELETE` при быстром переоткрытии; (2) `#leads` редиректит на `#shift` до загрузки `hasLeadsKanban`; (3) `ExecutiveDashboard` сбрасывает клик по табам через `initialTab`; (4) `CuratorDashboard` красит 75% бара при `0 шт. · 0 ₽`; (5) `SettingsWorkspaceShell` сбрасывает `activeTab` на `<768px`, мобильные карточки ЗТЛ не открывают детали; (6) отсутствие отдельного 4-State прогона на абсолютно пустой новой клинике (`0` пациентов/счетов/задач/автоклавов).


## 🟡 SEV-3: ТЕХНИЧЕСКИЙ ДОЛГ

### ROT-010: Храповик `quality-ratchet` (касты, `!`, `silent-catch`, `6Г`)
- Статус: 🔄 IN PROGRESS — после волны `H-58B`:
  - `apps/api/src/lib/outboundCircuitBreaker.ts` (`L220,242,285,339`) подтверждён с `redactInlineUrlSecrets` + `safeLogError`, усилен тестом [`waveB5CircuitBreakerAndOpsQueues.test.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/tests/waveB5CircuitBreakerAndOpsQueues.test.ts) (`6/6 PASS` на санитизацию URL/`password=`/`access_token=`/`Basic`).
  - `apps/web/src/components/orthopedics/orthopedicCatalogData.ts` (+ `chairside/`, `selectors/`, `passport/`, `__tests__/`) переведены с float `*Rub` / `kopecksToRubles` на целочисленные `*Kopecks` (`@dental/shared` `money.ts`).
  - Живой замер `node scripts/quality-ratchet.mjs --no-tighten` (`12219` prod / `2781` test / `21055` tests): **`TOTAL DEBT: 5120 → 4952`** (`empty-catch 68→40`, `silent-catch 70→45`, `type-assertion 2496→2420`, `non-null-assertion 431→426`, `record-cast 81→78`, `test-unsafe-double-cast 1020→990`, `test-early-return-guard 954→953`; `explicit-any = 0`, `double-cast = 0`, `swallowed-promise = 0`, `test-phantom-no-sut = 0`, `test-source-grep = 0`). Остаточные долги (`empty-catch 40`, `silent-catch 45`, `type-assertion 2420`, `non-null-assertion 426`, тест-касты/гарды) выжигаются далее по непересекающимся доменам.

### ROT-018: Трёхзвенная цепь архитектурной дисциплины и подавление поведения «слепых котят»
- Статус: 🛡️ MITIGATED (Внедрена сквозная защита)
- Суть: Агенты и разработчики при первых трудностях склонны применять косметические заплатки (`!`, `as any`, `// @ts-ignore`, пустые `catch {}`, захардкоженные моки в пропсах), маскируя архитектурные трещины.
- Решение:
  1. Звено А (Барьер нового говна): `scripts/check-staged-safety.mjs` (`npm run check:diff`) блокирует любые попытки протащить костыли в добавляемый дифф. Вызывается автоматически в прекоммите и в любое время `in-flight`.
  2. Звено Б (Истребление старого говна): Санитарный храповик `quality-ratchet.mjs` и `check-type-ratchet.mjs` монотонно закручивают потолки вниз; статус честно рапортует остаток долга («⚠️ НЕ НАСРАНО, НО N КОСЯКОВ ЖДУТ ЗАЧИСТКИ»). Потолок `req.body as any` закручен до строгого 0!
  3. Звено В (Превентивная архитектурная мудрость): 13 уникальных манифестов падений (`docs/quality/FAILURE_MANIFESTOS.md`) стегают агентов при любом сбое, напоминая о клинической угрозе и заставляя решать проблему в корне.

### ROT-019: Подтверждённые баги и недоподключённые фичи из конкурентного аудита (`13.12.2026`, `DF-BUG-01..06` → `W61–W65` / `H-33..H-37`)
- Статус: 🔴 OPEN (подробности и ТЗ в [`DENTAL_FIRST_COMPETITIVE_DEEP_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/DENTAL_FIRST_COMPETITIVE_DEEP_AUDIT.md) и томе [`08M`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08M_COMPETITIVE_PARITY_PLUS_UX_PAYROLL_WAREHOUSE_AND_SECURITY_WAVES.md))
  1. `DF-BUG-01` (**CSV Formula Injection**): **🟡 PARTIAL (`H-33 P1 DONE`)** — `analyticsCsvUtils.ts` и `PnlActionFooter.tsx` (+ 18 экспортов) переведены на `escapeCsvCell`; в `H-33 P2` после `H-7` остаются 5 CSV-хвостов в `settings/`.
  2. `DF-BUG-02` (**Мёртвые UI-настройки**): **🟡 PARTIAL (`H-33 P1 DONE`)** — CSS-слой `data-density`/`data-reduced-motion`/`150%` без `!important`, графики, PDF и поповер `150%` внедрены (`9 PNG 2× flash ACCEPT`); подключение `useSettingsV2.ts` / `DoctorThemeSelectorCard` / 1-ZIP поддержки идёт в `H-33 P2` строго после закрытия `H-7`.
  3. `DF-BUG-03` (**Захардкоженные `0`**): `payrollSettlementHandlers.ts:186` хардкодит `bonusesTotalKopecks: 0`, а `DoctorShiftDrawer.tsx:166-194` передаёт `breakMinutes: 0` без UI интервалов → `W62` (`H-34`) и `W64` (`H-36`).
  4. `DF-BUG-04` (**Скрытый Склад у кресел & Перегруз `#schedule`**): `InventoryToolbarIdentity.tsx:37-53` прячет трансферы у кресел в однофилиальных клиниках за `isMultiBranch && !isSoloDoctor` (`W63` / `H-35`), `ScheduleGridDesktopLayout.tsx:49-52` держит 3 колонки (`isCockpitOpen` default `true`, нет Swap/истории переносов/отложенных без даты) (`W62` / `H-34`).
  5. `DF-BUG-05` (**Слепые KPI Лаборатории**): `LabOrdersFilterBar.tsx:32` скрывает 4 счётчика за `hidden 2xl:flex` (не видно на `1366–1440px`) → `W65` (`H-37`).

### ROT-026: Гейты «зелёные на бумаге» (S3-03..07, P1/P2)
- **Статус:** 🔄 PARTIAL (2026-12-15, L1): в `check:ready` даны зубы двум гейтам — `check:ratchet -- --no-tighten` (baseline больше не мутируется ready-прогоном; доказано: Exit 0, хэш `sanitary-baseline.json` неизменен `213DDB93…`) и `audit:dice` заменён на `check:dice` (`--strict`; прогон 200/200 clean, Exit 0). Дверь superuser закрыта (2026-12-16, L1): все 16 вызовов `withSuperuserBypass` перенесены за единственную дверь `withCrossTenantInfra` в `security/publicTokenResolver.ts` (9 файлов: tenantIterator, runStore×3, idempotencyStorageEngine, tokenHelpers, telegramOutboxScope, seedTemplates, identity, watchdogRepo, TaskQueueService×6); `check:superuser-bypass --strict` в `check:ready` — Exit 0 (total=1 inResolver, outside=0); `check:backend-rot` 0/4025; тесты: tenantIteratorScale6G 4/4 (с таймаутом 180с; на контеншнном хосте 10с-магия падает по времени, не по коду), syncAndTaskQueueResilience 7/7 (по ходу починен тест-рот: голый `db.update` в сетапе → `withTenantWriteCtx`). Doors ✅ (2026-12-16, L1): в `check-single-doors.mjs` добавлен настоящий `--strict` (allowlist отключается) + печать `DOORS DEBT=N OPEN` в обычном режиме; strict-прогон доказал, что backlog api=157 и clones=1 полностью протухли (реальных нарушений 0), сирот реальных 15 из 20 — allowlist очищен до честных 15 (api/clones обнулены, 5 stale-orphan записей удалены). Продолжение того же дня (L1): все 15 «реальных сирот» оказались ЛОЖНЫМИ — резолвер гейта не умел NodeNext-спецификаторы `.js`→`.tsx` (и алиас `@/`), а все 15 модалок смонтированы прямыми импортами. Резолвер починен (+тест на .js-спецификатор): strict теперь Exit 0 (clones=0 orphans=0 api=0), orphan-allowlist обнулён за полной ненадобностью, DEBT=0, `check:ready` зовёт doors строго `--strict`; doors-тесты 15/15. Сносить «сирот» было бы катастрофой — граф/поиск по дереву показал входящие импорты у каждой; `check:ui-purity` Exit 0 при долге 433 (скрипт долг печатает — волны W07–W12); `check:model-licenses` scanned=0 вакуумно (models/ пуст — честно пусто). (Файл `sanitary-baseline.json` в worktree грязный от ready-мутации S3-аудита — не закоммичен этим пунктом, нужен отдельный разбор владельца.)

### ROT-027: AI/152 периметр — дефолты и утечки в логи (S3-08..11, P1/P2)
- **Статус:** 🔄 PARTIAL (2026-12-16, L1): фразы «ИИ-диагностика» убраны из кода (`diagnocatRoutes.ts:117,121` → «анализ снимков», `demoFinanceAndWarehouseBuilder.ts:210` → «Анализ КЛКТ»), корни гейта `check:med-device-redlines` расширены (+`routes/analytics`, +`demoModeModules`), гейт PASS 720 файлов Exit 0. Переименование поля ✅ DONE (2026-12-16, L1): канон — `visualRegionNote` (shared Zod `clinicalToothRowSchema` с preprocess-нормализацией legacy-ключа для исторических payloads, `formulaTypes`, экстракторы с приоритетом канона, продюсеры web clinicalAiPersonalize/useDocumentClinicalAreaValues, рендер печатного дока + заголовок «Находка»); legacy-чтение оставлено ТОЛЬКО на границах исторического JSON (vision/visiograph parsers, imagingMeasurementsQuery, threeTier stored-JSON schema, teeth-экстракторы, web imaging normalize) — исторические документы/JSON не теряются. Гейт разделён: фразовые правила по всем расширенным корням (1445 файлов PASS), идентификаторное — только presentation-корни. Прогоны: gate 1445 PASS Exit 0, gate test 3/3, shared dentalFormulaRendering 3/3, visionAnalyzer 5/5, documentGenerators 30/30, backend-rot 0/4026. Логи ЭМК ✅ DONE (2026-12-16, L1): `contextExtractor.ts` больше не пишет raw JSON (формула/диагнозы/аллергии) в `logger.warn` — только `rawLength` + safeLogError (3 сайта); тест `redTeamPatientsAndSwallowedAudit` 7/7 PASS. visitDraft ✅ ОПРОВЕРГНУТО повторной проверкой L1 (2026-12-16): transcript НЕ уходит без маскирования — `agentRouterClient.createChatCompletion` проходит через `agentRouterCore.ts:66-76 sanitizeMessagesWithPrivacy` (все строковые сообщения) + `restoreResponseWithPrivacy`; добавлять sanitize в visitDraft нельзя (двойная квота-резервация guard и двойное маскирование с чужим restore). Остаток 🔴 OPEN: дефолт `anonymized_cloud` + preferred STT `gemini_live` (`aiPrivacyFirewall.ts:151,174`) — голосовое аудио (не маскируется) уходит иностранному провайдеру по умолчанию, `rf_only` не дефолт (нужно явное продуктовое решение клиники, правила проекта при этом мандатят Gemini voice везде). Фикс остатка: дефолт клиники без явного выбора — `rf_only`/local STT по решению владельца.

### ROT-029: Capacitor/PWA стейл и призрак VitePWA (S2-10, P1)
- **Статус:** 🔄 PARTIAL (2026-12-16, F1-Revived, L1 верифицировал лично): дубль `services/portal/patientPushService.ts` снесён (2FP: rg 0 импортёров во всех формах + codebase-memory trace inbound portal=0 callers vs pwa=2; канон `services/pwa/` 613L превосходит дубль по каждой оси — scope-фолбэк/endpoint/браузерная отписка/чистка outbox; L1 повторный прогон теста канона `g1g3WhiteLabelPwaAndPush6G` 7/7 PASS + `check:doors --strict` Exit 0); `capacitor.config.ts:33` webDir `dist`→`apps/web/dist` (vite root=apps/web, outDir-дефолт; корневой dist стейл 08.12, живой apps/web/dist 15.12). VitePWA в коде ОТСУТСТВУЕТ (0 точек: vite.config.ts:47-51 без плагина, main.tsx register `/sw.js`, index.html чист) — H-62 для кода истинен, старая формулировка реестра устарела. Остаток: зависимость `vite-plugin-pwa` в `apps/web/package.json:60` (файл занят параллельным слотом; точный патч в `scratch/rot029-f1fix/report.md` §5) + android resync из `apps/web/dist` (ghost sw.js 2988B/workbox/registerSW от 11.11 в gitignored ассетах; сценарий `cap sync` там же §4). Доказательства и счётчики ДО→ПОСЛЕ: `scratch/rot029-f1fix/report.md`.

### ROT-030: *Rub float-арифметика на фронте/документах мимо детекторов (S2-13/S3-12, P1)
- **Статус:** 🔄 PARTIAL (2026-12-16, L1): две флагманские формулы переведены на целые копейки (`FinanceLedger.tsx`: `kopecksMul(rublesToKopecks(unit), quantity) - rublesToKopecks(discount)`, обратно только `kopecksToRubles` для форматтера; `documentFinancialCalculations.ts` plannedServiceLines — аналогично, payload-форма сохранена). Прогоны: `f3PerformanceAndLeaks.test.tsx` 6/6 PASS, `documentGenerators.test.ts` 30/30 PASS (Exit 0 оба). ✅ Закрыто по чистым файлам `[F2-Revived]` (2026-12-16, L1 лично перечитал оба диффа и перегнал набор 83/83 Exit 0; scoped web-tsc в файлах скоупа 0→0): `tierPricing.ts` — шаги цены и тарифы VIP/DMS/Promo/Night в целых копейках (basisPoints, одно округление к шагу), float `*1.2/*0.85/*0.9/*1.3` и `Math.round(price/step)*step` удалены; `documentFinancialCalculations.ts` — суммы `payment.amountRub`, итог счёта по строкам, остаток и сплит рассрочки на `sumKopecks/kopecksSub/kopecksDiv`, выходные `*Rub: number`/payload сохранены (новые тесты на HEAD-коде падали 5× эмпирически: 0.30000000000000004≠0.3, сплит 51≠50.01). Остаток 🔴: `patientCabinetMapper.ts` float мимо детектора (файл M параллельного слота; досье `scratch/mapper-rot030`), серверное округление `portalProfileMedicalRecords` (тоже M), расширение детектора на `*Rub`-арифметику вне `money.ts`/ввода. ✅ Mapper закрыт соло L1 (2026-12-17 по досье F1 `scratch/mapper-rot030/dossier.md` §5, блоки 1-H-9 применены к живому файлу): инвойсы/позиции/планы/этапы/документы считаются в целых копейках с приоритетом *Kopecks, progress по копейкам; серверный продюсер при этом уже pass-through (`serializeBigIntsForFastifyPayload`, округлений R1 и хардкода paid=0 больше нет — закрыто параллельными волнами); тест §6.3 добавлен, мутация доказана L1 (старый код fail, новый 145/145 по кабинетному набору, web-tsc Exit 0). Остаток ROT-030: детектор *Rub-арифметики + *Rub-места из billing/warranty/showcase-отчётов (стейты newTotalRubles/newServicePriceRub, roundKopecksToWholeRubles) отдельной волной. Хранение в БД чисто (0 колонок `*Rub` — S1), гниль на границе/фронте.

---

