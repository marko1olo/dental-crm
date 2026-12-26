# 🕳️ DENTE CRM — ТОМ `08Y`: Вторая Волна Забытых Углов, Анти-Потёмкин v2 и Сценарии «Дня 2+»

> **Статус:** АКТИВНЫЙ ПЛАН (`2026-12-25`, создан после закрытия `18/18` зон `08X`, `08W` A+B и живого скана диска на `HEAD = afff6e513a`).
> **Зачем нужен:** `08X` закрыл первые 18 очевидных тёмных зон. Живой скан от `2026-12-25` доказал, что остались (1) **дыра в самом анти-потёмкинском стороже `ROT-034`**, (2) **давно нетронутые папки вне `08X`**, (3) **не-REST каналы без паритетных проверок** и (4) **7 взрывных сквозных сценариев «Дня 2+»**.
> **Связанные документы:** [`08X`](./08X_FORGOTTEN_BLINDSPOTS_AND_STALE_ZONES_RADAR.md) · [`05C`](./05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT.md) · [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md) · [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md).

---

## 1. Анти-Потёмкин v2 — Дыры в текущих сторожах (P0/P1)

1. **`ROT-034` слеп вне `apps/web/src/services/`** (`scripts/lib/route-topology.mjs:2979-2983`):
   - `isApiServiceModulePath()` отбирает **только** `services/**/*Api(Client)?.ts`.
   - **Слепая зона №1:** `64` файла `*Api*.ts` (`51` под `Api(Client)?.ts`) в `apps/web/src/{api,components,features,lib,store}/` (в т.ч. `prescriptionApiClient.ts`, `mdlpApiClient.ts`, `remdApiSubmissions.ts`, `v3F1F2CashboxApi.ts`, `c1c4ConfiguratorApi.ts`, `v2v5AiBrainApi.ts`, `medlegalApi.ts`, `migrationM7Api.ts`, `branchLeasesAndStandbyApi.ts`, `syncAdminApi.ts`).
   - **Слепая зона №2:** `306` не-`*Api.ts` файлов в `apps/web/src/services/` (`sync/`, `voice/`, `storage/`, `telephony/`, `undo/`, `telemetry/`, `hardware/`).
   - **Действие:** после посадки `b0eab1f3` (дедуп `fetch`) расширить `isApiServiceModulePath` на все `apps/web/src/**/*Api(Client)?.ts` (игнорируя `__tests__`), снять честный замер `BEFORE`, сжечь реальные `0`-UI экспорты и закрутить потолок обратно к `0`.
2. **Потёмкин «внутри смонтированного UI»** (AST-импорт не ловит):
   - Недостижимая вкладка/модалка/`#hash`/флаг (`switch` без кнопки перехода, роль без маршрута).
   - Проглоченный ответ сервера (`await apiFn()` без записи в стор/UI или отображения ошибки).
3. **Не-REST каналы без паритетных сторожей:**
   - **Electron IPC:** `95` регистраций `validatedHandle` (`electron/src/ipcHandlers.cjs` + `electron/src/stt/index.cjs`) — сверить 1:1 `handler ↔ preload ↔ renderer` (отдельно от отсутствующего `electron/src/preload.cjs`).
   - **WebSocket / SSE / `CustomEvent`:** эмиттеры ↔ слушатели (в т.ч. `12` `CustomEvent` в `dentalLabEvents.ts`, барьеры и undo-стек).
   - **AI `domainCatalog.ts` (`134` действия):** сверить 1:1 с живыми REST-роутами, `routeFactories` и `PERMISSIONS` (нет ли обхода RBAC или мёртвых ссылок).
4. **Ревизия `FUTURE_HORIZON_V3_ROUTES`** (`33` роута в `scripts/check-route-callers.mjs:1019-1061`):
   - Проверить каждый на честный `auth`/BOLA/`501`-ответ (`sberbankRoutes/{sberbankPayRoute,sberbankStatusRoute,sberbankCancelReconcileRoute}.ts`, `portalPaymentsRoutes.ts`, `sbpQrRouteHandlers.ts`).
5. **Двойной контракт запуска демонов и мёртвые таблицы:**
   - `startDaemonScheduler`: `serverModules/index.ts:411-413` (`!== false`) vs `lifecycleHooks.ts:277` (`=== true`); проверить все 6 воркеров с `.stop()` в `lifecycleHooks.ts:304-326`, кто реально запускается в prod.
   - AST-скан **всех `326` таблиц Drizzle** (быстрый регэксп поймал `119/326` и уже нашёл `landing_field_mappings` в `apps/api/src/db/schema/communications/channelsSchema.ts` с `0` runtime-ссылок вне схемы/скриптов/тестов).

---

## 2. Давно нетронутые папки (по `git log -1 --format=%cs` на `2026-12-25`)

### Волна `08Y-1` — Бэкенд: безопасность, DLP, финансы и обмен с ЗТЛ (`0 DDL`, `0 Playwright`)
- `apps/api/src/routes/sec6/**` (`2026-12-06`): `dlpExportApprovalRoutes`, `dlpPolicyAndIncidentsRoutes`, `patientRevealPhoneRoutes` (**152-ФЗ!**).
- `apps/api/src/routes/labExchange/**` (`2026-12-04`): CAD-стримы, лимиты, path traversal, BOLA.
- `apps/api/src/routes/implantsOrtho/**` (`2026-12-06`).
- `apps/api/src/routes/revenueModules/**` (`2026-12-08`).
- `apps/api/src/routes/v3b6/**` (`2026-12-10`): финансовая броня, `BigInt`, BOLA, `Idempotency-Key`.
- `apps/api/src/routes/migration/**` (`2026-12-07` — отдельная папка рядом с `migrationRoutes/`; проверить дубли/сироты!).
- Аудит `501`-веток в `portalPaymentsRoutes.ts` и `sbpQrRouteHandlers.ts` (и `sberbankRoutes/*` на честный fail-closed UX).

### Волна `08Y-2` — Бэкенд: клинические сервисы и `outpatient` (`0 DDL`, `0 Playwright`)
- `apps/api/src/routes/outpatient/**` (`2026-12-10`).
- `apps/api/src/services/{periodontogram,portalBudget,scanner,sterilization}/**` (`2026-12-10`).
- *(Закрыто чтением как чистые баррели `11–12L`: `apps/api/src/services/money/index.ts`, `apps/api/src/services/pricelist/index.ts`.)*

### Волна `08Y-3` — Фронтенд: давно нетронутые модули и сателлиты (4-State PNG при UI-правках)
- `apps/web/src/components/chairside/**` (`2026-11-16`), `tutorial/**` (`2026-11-27`), `desktop/**` (`kioskMode.ts`, `2026-12-02`), `presence/**` (`2026-12-03`).
- `apps/web/src/components/voice/**` (`2026-12-10`, 20 файлов), `offline/**` (`2026-12-13`), `theme/**` (`2026-12-15`).
- `apps/web/src/components/gnathology/**` (`2026-12-16` — **отдельно** от `gnatho/` из `08X`!).
- `apps/web/src/features/treatment-plans/**` (`2026-12-16`), `features/medlegal/**` (`2026-12-20`, 21 файл).
- Бонус из прогона `e2e8432b` (`2026-12-25`): `DentalLabCreateOrderSection.tsx:133` (`teethSummary` фантом `"16"`) и `:208` («Сбросить» ставит `[16]` вместо `[]`).
- Сателлиты: `apps/control-plane` (`17f`, `2026-12-23`), `deploy/` (`39f`, `2026-12-23`), `apps/cloud-relay` (`37f`, `2026-12-24`), `electron/` (`96f`, `2026-12-25`).

---

## 3. Волна `08Y-4` — 7 сквозных сценариев «Дня 2+» (Red-Team)

1. **Закрытое и вчерашнее:** правка/отмена после закрытия кассовой смены, подписанного дневника, закрытого периода ЗП, проведённого акта инвентаризации (никаких немых `409` и тупиков).
2. **Две вкладки браузера:** смена филиала, пациента или логаут во вкладке Б, пока во вкладке А открыт черновик приёма/оплаты.
3. **Расхождение прав UI ↔ API ↔ AI `crm_call`:** по всем 12 ролям + `solo_doctor`.
4. **Границы календаря:** `31.12 → 01.01`, `29.02`, полночь в KZ/UZ/BY/EU (рассрочки, абонементы, сгорание бонусов, отчёты).
5. **Увольнение врача с хвостами:** будущие записи, открытые планы лечения, невыплаченные транши рассрочек, доступ к архивным картам.
6. **Аварии живого железа и DR:** полный диск на сохранении КТ/бэкапа, зависшая ККТ в середине чека, протухший токен ровно на кнопке «Оплатить»/«Подписать», restore `DENTETB2` на **чистую** БД (логины, RLS, медиа, `sequences`).
7. **Большие объёмы и пустые поиски:** `500+` строк в картотеке/прайсе/плане, фильтры с `0` совпадений, медленная сеть и двойной клик.

---

## 4. Журнал исполнения (`2026-12-26`, `HEAD = 142e8cc57f`, `DDL 0356`)
| Волна | Статус | Доказательство |
|---|---|---|
| `08Y-1` (`sec6`, `labExchange`, `implantsOrtho`, `revenueModules`, `v3b6`, `routes/migration`, `501`-ветки, `lifecycleHooks`) | **✅ DONE** | **`110764c26b`** (`27` файлов, `8/8 × 2` PG18 PASS, `phantom-actor-fallback: 124 → 122`). Закрыты OTP rate-limit/ownerUserId/`onTenantTxCommit` в `sec6`, double-decode/symlink/FD abort в `labExchange`, `409`/BOLA/`BigInt`/гонка `resolve` в `v3b6`/`implantsOrtho`, **100× баг НДФЛ** (`curatorCopilotService.ts:206`) и **`22P02`** в `growthLoopsService.ts`. |
| `08Y-2` (`outpatient`, `services/{periodontogram,portalBudget,scanner,sterilization}`, хвосты `Оператор` + `prescriptions.test.ts`) | **✅ DONE** | **`e03c7f17db`** (`23` файла, `6/6 × 2` PG18 + `10/10` регрессий). Убран `"Оператор"`, `prescriptions.test.ts 11/11 ×2`, `outpatient.test.ts 5/5 ×2`, `periodontogram`/`portalBudget`/`scanner`/`autoclaveLogParser`. |
| `ROT-034 v2` (`+64` `*Api*.ts` вне `services/` + снос `48` дублей/мёртвых/8y роутов) | **✅ DONE (ядро)** / **🔄 Дожим `scripts/**`** | **`b29bd3c991`**, **`af6714078a`**, **`1a38b9310d`** (**`OUTSIDE_SERVICES_ZERO_UI = 0 / 1 115`**!), **`239c96d3b3`** (15 роутов, вкл. 10 N3 и фейк `sip/credentials`), **`a067383d51`** (21 writeoff/waybill alias, `test-unsafe-double-cast: 495 → 489`). Закрутка порогов `route-topology.mjs` (`-10` N3, `260 → 246`, `0`) в `ef1d23e7`. Отложены под честный UI-wiring: 11 Warehouse-роутов + `clinicalBundlesRoutes` + 3 `TreatmentPlanStudioModal`. |
| `08Y-5` (HTML print XSS + spooler + CSV Formula Injection + SanPiN/Lab/Ortho/Fiscal/BOM purge + 5 прод-багов) | **✅ DONE** | **`d687041056`**, **`c433c57c18`**, **`2adf86545f`**, **`befbb27cf5`**, **`733a34ef17`** (409 save freeze, iframe print race, storno 500 leak), **`9f0b1e2539`**, **`b8abdaddc4`** (`warrantyCertificateSections` XSS, `stripExecutablePrintScripts` в `fiscalPrintingBridge`/`hardwareDispatcher`, `imports.test 4/4 ×2`, `100/100 ×2`). |
| `08Y-7A` (`Batch 1 R4` — `08Y-3` тур, `Surgery R4`, `SanPin` модалка/журнал, `Orthodontics`, `CBCT : 36`, 2FP `lib/offlineStorage.ts`) | **🟡 ON DISK → Flash `631d739c`** | `3416e4b0` завершён (`135/135 + 53/53 ×2`, `scoped tsc = 0`, `0` ссылок на `lib/offlineStorage.ts`). Ожидает повторный 4-State вердикт `631d739c` до `--only` коммита. |
| `08Y-7B` (**Усиление сторожей `scripts/**`, Ильяхов `check:copy-slop`, Valkey, 4-State ремонт `ROT-036..040`**) | **🔒 IN FLIGHT (`429` pause)** | `ef1d23e7` (`scripts/**`), `44149dbf` (Ильяхов + Valkey + 4 фантома), `f5b94514` (`Route 3B`+`QuickBooking`+`slotLeaseRoutes`+`Portal`+`statutoryCatalogCache`), `f149ff62` (`CoreFlow` Debt SSOT+Wheeler 31 зуб+`#pricelist`+`#schedule`), `cf404414` (`Charts/Triggers/Pipeline/Leads/Tasks`), `da11553f` (`Copilot/AI-MCP/Lab/CBCT/Rx`), `5f33410d` (Flash Payroll/Offboarding/MedLegal/BOM). |
| `08Y-7C` (**Пакет 4 `СанПиН` `3.5/10` + 4 файла `documents/` + 11 Warehouse/4 роута + Zero-Seed Empty Clinic Flash-аудит**) | **⏳ QUEUED (следующий слот)** | Сразу после приёмки `631d739c` и посадки `08Y-7B`. |
| `08Y-4` (7 сценариев «Дня 2+»: закрытые периоды, 2 вкладки, UI↔API↔Copilot RBAC, границы года, увольнение, аварии железа/чистый `DENTETB2`, 500+ строк) | **⏳ QUEUED** | Частично закрыто (`useScheduleSlotLease`, `409` save freeze); полная репетиция после `08Y-7C`. |
| `08Y-6` (`BasisPoints` бренд-тип, `Europe/Samara` в `apps/api/src`, UUID `22P02`, `GET` с `runWriteTx`) | **⏳ QUEUED** | После стабилизации `08Y-7`. |

---

## 5. Новые системные классы дефектов (выявлены `2026-12-25` на волнах `08Y-1`/`08Y-2`)

### 5.1. `08Y-5` — `40` HTML-шаблонов печати в `apps/web/src` без текстового упоминания `escapeHtml`/`sanitizeHtml`
*(Проверить каждый: прямой XSS vs обёртка/безопасная статика; опасные — перевести на SSOT `escapeHtml` + тест с `<img src=x onerror=alert(1)>` и `" onclick="x`!)*
- Касса / смены / финансы: `billing/shiftPrintModules/{encashmentStatementTemplate,medicalPaymentReceiptTemplate,settlementReconciliationTemplate,shiftClosingActTemplate}.ts`, `finance/familyBillingPrint.ts`, `finance/invoiceEngineModules/invoiceHtmlTemplates.ts`, `shift/{acquiringReconciliation,renderEncashmentStatementHtml}.ts`.
- Документы / согласия / рецепты / портал: `documents/clinicalPackage/generateHtml.ts`, `documents/primaryIntakePackage/generateHtml.ts`, `pediatric/parentMemo/parentMemoPrint.ts`, `portal/patientCabinet/documents/{documentsConsentPrint,documentsSnapshotPrint}.ts`, `portal/patientCabinet/{patientInvoiceDocuments,patientTreatmentPlanDocuments}.ts`, `prescriptions/prescriptionPatientMemoHtml.ts`, `services/portalApi.ts`.
- Клиника / ЗТЛ / гарантии / расписание / склад: `inventory/writeoff/useConsumablesBatchWriteoff.ts`, `lab/dentalLabWorkflowExport.ts`, `radiology/radiologyReferralPrintTemplate.tsx`, `schedule/roster/printableRosterSchedule.ts`, `treatment-plans/studioTabs/StudioWarrantyPassportTab.tsx`, `visit/view/fastPrintModules/{fastPrintConsentAndMemoBuilder,fastPrintDiaryBuilder}.ts`, `visit/visitBillingPrint.ts`, `warranty/{warrantyCertificateHtml,warrantyRemediationActHtml}.ts`.
- СанПиН (9 файлов): `sanpin/autoclaveBatchPouchesPrint.ts`, `sanpin/disinfection/generalCleaningPrintHtml.ts`, `sanpin/pso/psoAzopyramPrintHtml.ts`, `sanpin/retroactiveSanpin/retroactiveDossierHtml.ts`, `sanpin/shiftCloser/sanpinDossierPrintHtml.ts`, `sanpin/sterilization/{combinedInspectionDossierHtml,psoAzopyramPrintHtml,sterilizationLogPrintHtml}.ts`, `sanpin/waste/{wasteThermalStickerHtml,wasteTransferActHtml}.ts` *(10 файлов)*.
- Периферия / печать: `native/desktop/fiscalPrintingBridge.ts`, `native/hardwareDispatcher.ts`, `services/hardware/printerModules/escPosReceiptBuilder.ts`.
*(Плюс `5` файлов в работе у `f8b9bb10`: `hygieneCatalogData.ts`, `documentsCompletedWorksAct.ts`, `patientMedicalCardExtractDocuments.ts`, `patientPrescriptionDocuments.ts`, `FamilyWalletTaxSection.tsx`.)*

### 5.2. `08Y-6` — Повторяющиеся архитектурные мины
1. **`percentageOfKopecks(amount, rawPercent)` (100× ошибка):** поймана дважды (`curatorCopilotService.ts:206`, `unitEconomicsMaterializer.ts:663,670`). Ввести branded-тип `BasisPoints` в `@dental/shared/src/money.ts` либо AST-правило.
2. **Строка `${prefix}:${uuid}` в PG18 `uuid`-колонке (`22P02`):** поймана дважды (`botSessionRouter.ts`, `growthLoopsService.ts`). Держать единый RFC-4122 deterministic UUID-хелпер.
3. **Хардкод `"Europe/Samara"` (`40+` файлов в `apps/api/src`):** проверить прод-файлы (`prodoctorovSlotsSync`, `yandexMedicineYmlFeed`, `waitlistMatches`, `waitlistMatching`, `slotCoordinatorHelpers`, `orthodontics/helpers`, `sterilizationHelpers`, `biAnalyticsCohorts`, `fefo/dateUtils`, `signingEngine`, `uisSmsChatQuotasQuery`, `configureClinicSetupTool`) на реальный `clinics.timezone`.
4. **Внешний HTTP до BOLA-проверки тенанта:** `sberbankStatusRoute.ts:44` (в работе у `2ee5bf02`); далее просканировать все платёжные/агрегаторские/мессенджер-роуты.
5. **Дубли и `GET`-мутации:** `m7Routes.ts:118-132` (`GET .../revenue-audit.pdf` вызывает `runWriteTx`), `patientSearchEngine.ts` (два файла в `patients/` и `schedule/`, в проверке у `f8b9bb10`).
6. **4 мёртвых `.stop()` в `lifecycleHooks.ts`:** `defaultSanpinDaemonScheduler`, `FiscalHealthChecker`, `stopCloudRelayClient`, `stopBiAnalyticsWorker` + `lanMeshService` без гейта `DENTE_PROCESS_ROLE` (в работе у `2ee5bf02`).

---

## 6. Волна `08Y-7`: Массовый 4-State Аудит (`296+ PNG`), `ROT-036..040`, Сторожи и Ильяхов (`2026-12-26`)

Пять независимых Flash-комиссий на живом стенде (`API :4100` + `Vite :5173`, `1440×900` & `390×844` Light/Dark) вскрыли 5 повторяющихся классов дефектов, которых НЕ видели старые гейты:
1. **`ROT-036` (Деньги/Смена/Прайс):** 5 разных сумм долга одного пациента (`#patients` `921 290 ₽`, карточка `15 000 ₽`, `#cashbox` `32 700 ₽`, `#finance` `7 700 ₽`, `#shift` `3 405 990 ₽`), `Смена закрыта` при активной `Смене №1`, 4 дубля `A11.07.010` и ложная `Маржа 100%` → **фикс `f149ff62`**.
2. **`ROT-037` (UUIDv7 `.slice(0, 4..8)`):** дубли `СЧ-2026-01A000` у разных пациентов и `K-01a000` на `#shift` (проверено `40+` файлов) → **фикс `f149ff62` + `cf404414` + сторож `ef1d23e7`**.
3. **`ROT-038` (Системный UI):** 31 невидимый зуб Wheeler в `PatientsView` (SVG `#id` коллизия), `fixed bottom-[0-6]` под `MobileTabBar` (`9` файлов + весь СанПиН), 4–6-этажные шапки (`#pricelist` 77% мобильной высоты, `#visit`, `#analytics`, `Recalls`, `SanPin`), `2–4` Primary CTA `#0d9488` → **`f149ff62` + `cf404414` + `da11553f` + Пакет 4 `СанПиН` (`3.5/10`)**.
4. **`ROT-039` (Усиление сторожей + Ильяхов):** `ANTI_BROKEN_STATIC_NAMED_IMPORT`, объектный `useState({...})`, `TemplateLiteral` актёры, `activeProfile.title`, `5xx err.message`, TZ/даты, `<input type="month">`, SVG `#id` в `odontogram/**`, `window.location.reload()`, фейк-`setTimeout`, `readFileSync`, `check:copy-slop --all` (`82 err / 145 warn → 0`), local-only `valkeyPubSubBridge` → **`ef1d23e7` + `44149dbf`**.
5. **`ROT-040` (Zero-Seed Empty Clinic & Гонки):** `useScheduleSlotLease` `leaseId` + BOLA (`f5b94514`), `#leads` гонка гидратации (`cf404414`), `ExecutiveDashboard` `initialTab`, `CuratorDashboard` 75% при `0 шт.`, `SettingsWorkspaceShell` сброс `<768px`, ЗТЛ клик на `390px` (`da11553f`), и **обязательный отдельный Zero-Seed 4-State Flash-прогон на абсолютно пустой новой клинике (`0` пациентов/счетов/задач/автоклавов)**.

---

| `08Y-7D` (**Посажено `2026-12-26`: `25367f8e47..1421eff091`**) | **✅ DONE (backend/gates)** | `25367f8e47` (+21 сторож Iron Gate), `5980bf4e64` (`slotLeaseRoutes`+`statutoryCatalogCache`), `f0bcd27bfa` (Valkey/54-ФЗ/copy-slop), `fa031da8d9` (Debt SSOT/`СЧ-*`/pricelist seed), `6f46b6a620` (6-level `export *` баррели `53/53 ×2`), `716d2afec9` (**`phantom-clinical-default: 27 → 0`**, `document.write(` → `0`, XSS), `1421eff091` (4 Electron daemon `setInterval`, `cronAnalyticsWorker` `tx`, `lanMesh` `lstat`). |
| `08Y-7E` (**Готово на диске, ждёт Flash PNG**) | **🟡 ON DISK** | `e35b2f99` (`Warehouse 12 wired routes`, **`newDead: 21 → 9`**, `OUTSIDE_SERVICES_ZERO_UI: 0/1 127`, 2FP `PUT /api/inventory/:orgId/:id`, `44/44 ×2` + `45/45`), `b3d791aa` (`Пакет 4 СанПиН + D2`, 31 файл, `49/49+40/40+10/10 ×2`, остаток `wasteStickerHelper.ts:60,62,70`), `Batch 1 R4`, `Route 3B + Portal`, `CoreFlow` (на `36496d8a` **Wheeler 32 зуба Dark Mode ✅** + **`#pricelist` PC ✅**, открыт P0 `15k vs 32.7k` + `FinanceLedger.tsx:144,209`). |
| `08Y-7F` (**В работе `2026-12-26`, `6/6`**) | **🔒 IN FLIGHT** | `43ccb84f` (`ROT-037 W2` `formatShortEntityCode` + 27 API файлов, `public_route_index` DDL-блокер `0316` зафиксирован), `15ea4d05` (`ROT-041 W1` барьеры `localStorage` + снос base64 + `ROT-041B` UTC + `Dental3dMobileToolbar`), `11369bc6` (корень `15k vs 32.7k` + `boneDensityClass.default("D2")` + `createInvoiceHandler` + `08Y-6` `percentageOfKopecks`), 3 Flash-критика (`36496d8a`, `631d739c`, `3dbfe08b`). |

| `08Y-7G` (**Посажено `2026-12-26`: `e49f64e33b..0190c7af2e`**) | **✅ DONE (backend/ROT-036/037 W2+W3/ROT-042)** | `e49f64e33b` (`formatShortEntityCode` + `27` API W2), `80c81b4925` (`ROT-036` standalone invoices в `buildPatientLedgers`, `InvoiceTotalMismatch`, `percentageOfKopecksBigInt`, `95/95 ×2`), `bc0b801c9f` (`ROT-042` `#workspace-inline-notices`, `5/5 ×2`), **`0190c7af2e`** (`communication_events` `patient_id=NULL` 27→0 ложных warnings, per-patient `paidEligibleTaxKop`, `unpaidDocuments`, `401`-фикстуры без `5` `t.skip`, `16` API W3 + снос `Math.random()`). |
| `08Y-7H` (**Посажено `2026-12-26`: `fe350faa87..142e8cc57f`**) | **✅ DONE (Guards V3 + Website + Showcase + XSS)** | `fe350faa87`, `bbad09bdb7` (`ROT-047/051/055`: A4 XSS, `Math.random→crypto`, `formatPatientInitials`, `llms.txt`), `9919555c12` (+16 AST-гардов), `6d24ce8906` (`check:copy-slop` warn + cap Copilot), `e11ecd1af7` (GitHub showcase `9.6–9.8/10`), `da6752d1e7` (`apps/website` Phase 1 `9.7/10`), `65e7f35e54` (`Guard-Hardener V3`: 14 AST diff + 12 hard-zero test rules + HTML/SVG copy-slop, `205/205`, `0` FP), **`142e8cc57f`** (`apps/website` `ROT-057 Part 2` Sankey+TrustZones+Pereezd `9.7/10`). |
| `08Y-7I` (**Активная фаза `2026-12-26`: `ROT-058..063` + финальная выгрузка `worktree`**) | **🔒 IN FLIGHT (`7` слотов)** | **Готово на диске (ожидают старта `:4100` / `--only` коммита):** `ROT-058` (`9b491e01` 32f), `ROT-060 I2-0` (`0ce6684f` 25f), `CoreFlow+Route3B R6` (`0423584c` 29f + `useMemoryLeakGuard`), `ROT-057 Part 1 R3` (Drizzle `a1` SQL + PG18 `6/6 ×2`), `Charts-Triggers R5` (`b986f728` + L1 10f), `Last9+Warehouse R3` (`62c2841c` 43f), `Batch1-R7` non-sanpin (`8da8833f`). **В бою:** `fe95841b` (`ROT-059` Sanpin Wave 1), `74c88e40` (`Guard-Hardener V4` `ROT-062` 14 классов), `ce38b10f` (`Scout ROT-061` Anesthesia/DDI/MDLP/EGISZ, **рецепты ОСТАВЛЯЕМ**), `3b22d8df` (`ROT-060 I2-A` Shell+Auth 6 локалей+RTL), `399be7f8` (`ROT-063` LLM-Stack `llm_stack_export_20261226` + 21 ключ в gitignored `local-secrets/ai.env` + TTS голос ассистента). Далее — чистая `DDL 0357` (`DROP TABLE IF EXISTS` симуляторов + CIS `CHECK`) и Zero-Seed Flash-аудит (`ROT-040`). |
| `08Y-7J` (**Зафиксированный системный долг `ROT-043..045` + `ROT-037` Web `24f`**) | **⏳ QUEUED** | `ROT-043`: **`94` файла / `418` хитов** `t.skip`/`.skip(` (`43` файла / `202` хита `if (!db) return t.skip(...)`). `ROT-044`: **`27` файлов / `31` хит** JS-обрезки `.slice(0, N) + "...|…"` в `apps/web/src`. `ROT-045`: **`5` файлов / `40` хитов** `/api/warehouse/` в тестах (`ztlRemakesAndWarehouseFefoBom6G.test.ts:939`). `ROT-037` Web: **`24` файла / `30` хитов** `.slice(0, 6..12).toUpperCase()`. |

## 7. Следующий продуктово-релизный конвейер (после закрытия `08Y-7`)
1. **Закрытие `08Y-7H` + `Warehouse 12`/`ROT-041 W2` + повторный 4-State Flash (`>= 9.5/10`)** + **отдельный Zero-Seed Flash-аудит «День 1 пустой новой клиники» (`ROT-040`)**.
2. **Волна гигиены `08Y-7I` (`ROT-043..045` + `ROT-037` Web `24` файла):** снос `43` файлов (`202` хита) `if (!db) return t.skip(...)`, ликвидация `27` файлов `.slice(0, N) + "…"` (особенно аллергены/селекты/диагнозы), чистка `5` тест-файлов `/api/warehouse/*`, перевод `24` Web-файлов `ROT-037` на `formatShortEntityCode`, 2FP-сверка `types/domainState.ts` ↔ `sampleData/domainState.ts` + хвосты `check:copy-slop --all` (`0/0`).
3. **Тихое окно (`CPU < 45%`, остановить `:4100`/`:5173`):** `npm run build -w @dental/shared` → `npm run typecheck` (`0/0/0`) → обновление `sanitary-baseline.json` (`floors.prodFiles` и новые лимиты) → `scripts/generate-openapi.mjs` → **`codebase-memory` `index_repository(mode:"fast", async:true)`**.
4. **`DDL 0356` (`clinical_tasks`) + DDL-перевод `public_route_index` (`0316` `IMP-PASSPORT-*`/`WP-*`, `ROT-037`, с сохранением старых алиасов QR!) + `bone_density_class DROP NOT NULL` + `clinics.timezone DEFAULT 'Europe/Moscow'`** → **`apps/website` A/B маркетинг-сайт** (по выкачанным структурам лендингов конкурентов, с явными маркерами плейсхолдеров для последующей замены реквизитов/кейсов) → **`W78–W80` (`08T`)** → **`W30/W31` 70-Screen E2E & 15 DoD**.
