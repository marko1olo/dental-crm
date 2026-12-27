# 🕳️ DENTE CRM — ТОМ `08Y`: Вторая Волна Забытых Углов, Анти-Потёмкин v2 и Сценарии «Дня 2+»

> **Статус:** АКТИВНЫЙ ПЛАН (`2026-12-27 18:48`, `HEAD = 8f42bbf4e1`, **`DDL 0359 APPLIED`**, следующий **`0360`**; создан `2026-12-25` после закрытия `18/18` зон `08X` и `08W` A+B). *Срез `copy-slop --all` (`69627f0990`):* **`errors=0` / `warns=104`** (`~60` реальных в работе у `716a9626` W4 + `~37` `Air-Flow` + `4` законных термина `ПЭП`/`редуцирован`).
> **Срез `2026-12-27 (15:48)` (закрытое сегодня + реальные непокрытые хвосты вне `SYSTEMIC_ROT_RATCHET.md`):**
> - **Закрыто и запушено сегодня (`82+` коммита за сутки!):** `DDL 0359` (`missing_nullif = 0`, `14/17` CHECK validated, `8/8` clinical defaults dropped), `BackupMaxWa R4` (`ACCEPT 9.8/9.7`), **`0` `"Кассир-администратор"` / `"Кассир / Администратор"` в `apps/api/src` и `0` `"Кассир"` в `routes/cashbox/**` (`5a0406dd` W8 на диске)**, **`0` `defaultUnitCostRub` во всём монорепо**, `0` `||/?? "A16.07.*"` / `||/?? 3500` в `apps/api/src/routes/`, `0` raw `<input type="date">` в prod `apps/web/src`, `9[4-8]vh`: `14 → 5`, `24/25/38` AI 3-contour runtime parity + `41/41` `SEED_MODEL_MANIFEST_V2` parity, `100%` org-isolation + 2-tab dictation leak fix (`DentaAssistantDrawer`), `264/264 WCAG >= 4.84:1`, `CREATE ROLE dente_rls_tester = 0`, `24/26` Vault fail-closed, `0` silent lab defaults (`09c5aa4453`), `67` ф. W12/W10/W8/W9/W2 (`2f0e33561c`). Остаток `4` `"Кассир"` (`v3F1F2FiscalAndFleetRoutes:189`, `paymentSagaEngine:263,298`, `kktProtocolFraming:353`, `mcpFiscalHandlers:425,590`) + `waveB3FinancialLedgerIntegrity` (`23505` из-за append-only `audit_events`).
> - **Открытые крупные треки (НЕ копить в `RATCHET`, переведены в боевые волны `15:48`!):**
>   1. **Анти-whack-a-mole 804н:** `826dbb3d` W9 **✅ вшил семантический сторож 804н** (`205/205`, `64/64 ×2`, `BEFORE: FAKE=13 / SEMANTIC=32` в `11 994` прод-файлах!) → **`826dbb3d` W10** уже снизил до **`FAKE=3 / SEMANTIC=12`** (добивает остаток + закрывает `startsWith("A...")` + монтирует `TreatmentPlanStageMaterialsAccordion.tsx` под RBAC `analytics.pnl`); `83dc6e08` W9 закрывает `ROT-804N-ENDO-BILLING-MATCHER` + `periodontologyCatalog:16,68`.
>   2. **Мультиязычность (`i18n`):** `1d5f6e7b` W14+W15 **✅ в `b488c28c35`** (`es-ES`, `7` локалей / `70` ns / `6 664` ключей / `7 434` ICU); **W16 (`9` ф., `37/37 ×2` готов к коммиту):** закрыты SMS+WhatsApp `locale`/`timezone`, `itemBuilder`, `invoicesPrintHelpers` (`formatMinorMoney` EUR без `₽`), `ClinicLocaleCode` SSOT (4 ручных union → 0); P2 хвост — `compiler.ts:82`, тосты `handlePrintInvoice`/`handlePrintAct`, топ-10 длинных `es-ES` кнопок на `390×844`.
>   3. **Миграция (`08Z`):** **`5e86eafbb8` ✅ запушил** `7` AI-инструментов `settings_ops.migration_*` + `rf_only` fail-closed; **`5dee8b63` W11** собирает `electron/bin/dente-migrate.cjs` CLI; `52039f52` W10 сжал 4 гигантских чертежа 1:1 в `_archive/*_ARCHIVE.md` (`4 324 → 2 200L`) и в W11 архивирует `API_ROUTES_CATALOG`/`08P`/`AESTHETIC`/`08R`.
>   4. **Грязные пиры и P0 юр-риск:** **`22d7c5b5` W5** чинит **P0 подлог УКЭП `recordEpicrisisHtml.ts:51-52`** (`00E103503B8F2026DENTE043U834N`), `visualSignatureStamp.ts:62-75` (`Europe/Moscow`) и 2FP WhatsApp; **`5a0406dd` W9** добивает `8/8` облачных ККТ fail-closed + `26/26` Vault + `4` `"Кассир"` + `waveB3` `23505`.
>   5. **Стыки UI/API:** `dsd-aesthetic-w11` `REJECT 6.5/6.0` → **`a190d8e7` W12** отснял `10` PNG, но `summary.json` поймал 5 блокеров (`Сохранить` ellipsis, `221px` шапка, `clippedBottomPx: 124`, `10px` `"13"`, dark metrics `1B diff`) — дочиняет до `xrayPassed: true` перед `EyesOnly-Flash-DSD-R2`; **`ROT-034 v2` ✅ ЗАКРЫТ (`TOTAL_TRUE_ZERO = 0 / 61 *Api*.ts + 2 *Api*.tsx`)**; `aed570b1` W12 (`ConflictAuditRecord.organizationId` + `idbClinicalCache`) готов к коммиту, W13 аудитит `CustomEvent`/`Electron IPC`/барьер.
>   6. **Тёмные legacy CSS:** `#1e293b|#334155|#2dd4bf` (`200+` ф. `components/` + `54` ф. `styles/`; топ-3 закрыты в W11, следующий кластер в W12).
> **Зачем нужен:** `08X` закрыл первые 18 очевидных тёмных зон. Живой скан от `2026-12-25` доказал, что остались (1) **дыра в самом анти-потёмкинском стороже `ROT-034`**, (2) **давно нетронутые папки вне `08X`**, (3) **не-REST каналы без паритетных проверок** и (4) **7 взрывных сквозных сценариев «Дня 2+»**.
> **Связанные документы:** [`08X`](./08X_FORGOTTEN_BLINDSPOTS_AND_STALE_ZONES_RADAR.md) · [`05C`](./05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT.md) · [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md) · [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md).

---

## 1. Анти-Потёмкин v2 — Дыры в текущих сторожах (P0/P1)

1. **`ROT-034 v2` — ✅ ЗАКРЫТ (`aed570b1` W12, `2026-12-27 16:04`):**
   - `isApiServiceModulePath()` находится в **`scripts/lib/route-topology.mjs:4543-4551`** (НЕ `:2979-2983`), `scope = "all"` **уже включён** в `check-route-callers.mjs` и `check-staged-safety.mjs`.
   - По полному AST-скану **`TOTAL_TRUE_ZERO = 0`** по всем `61` `*Api*.ts` (`50 STD + 11 EXT`) + `2` `*Api*.tsx` (все `32` экспорта без внешних вызовов имеют `selfHits >= 2`). Опциональный хвост: расширить regex на `11` `EXT`-суффиксов после `826dbb3d` W10.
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
| `08Y-7K` (**Посажено `2026-12-26..27`: `8696d713de..30945ee947`, `DDL 0356`**) | **✅ DONE (`origin/main`)** | **`RT-1..RT-7`** (`946f0f09f4`, `da627497af`, `b1f8cf39cf`, `e2943a631a`, `d8aa059348`, `b8b30f359d`, `df72d6d008`, `30945ee947` — `apps/api tsc = 0 @ 4096MB`), **`Detox-E/B/F`** (`9.7/10`), **`V8/V9`** (`205/205`, `cyrillic_ascii_word_boundary: 97→3`, `conditional_db_skip: 16→2`, `silent_db: 79→3`, `cyrillic_mkb_k: 15→0`, `ratchet-withdrawn: 4→0`), **`SettingsPrefs R3`** (`9.7/10`), **`HelpOrphans R2`** (`9.7/10 | 9.5/10`), **`Wave M8`** (`08Z` SQL-стримы), **`PrivacyCritic+SilentDb`**, **`AI-Speed+Decisions`**, **`BatchTransformer+undici`**, **`Sec-ProxyCreds+Decisions #8/#9/#12`** (`dca61c2593`), **`CyrillicWordBoundary-Zero`** (`785e551210`). |
| `08Y-7L` (**Активный фронт `2026-12-27`**) | **⚠️ `429` (`8/8` рабочих, `Resets ~2h18m`)** | Готово к сливу: `Batch 3 (176f) + Batch 4 (183f) + Batch 5 (503f) = 862f` (`overlap=0` с `DarkTealTokens`) → далее **`DDL 0357`**. На паузе по квоте (`20:07–20:08Z`): `DarkTealTokens R2`, `ZeroAtsMobile R2`, `RT-8`, `B2B-CFO-AntiFraud`, `B2B-Wave1-PhantomsAndSsot`, `B2B-AlertsAndUnlinkedInbox`, `Guard-Hardener-V10`, `Website-DownloadAndDemoLinks` (`6639a086` `idle` ждёт R2 PNG). |

## 7. Следующий продуктово-релизный конвейер (после закрытия `08Y-7`)
1. **Разблокировка `quality-ratchet` и слив `862` файлов:** `audit.ts:84,129` (`befec956`) + `MessageTemplatesPanel.tsx:50` FP (`V10`) + L1-фиксы (`webhookLifecycle.ts:111`, `metadataParser.ts:213`, `VisitDiagnosticsTabView.tsx:105`) → **`Batch 3 (176f) → Batch 4 (183f) → Batch 5 (503f)`** (с `--accept-test-removal` и `openapi:generate`, мимо `useBookingSlotsQuery.ts:84`!).
2. **Приёмка UI и `i18n`:** `DarkTealTokens R2` + `ZeroAtsMobile R2` (`>=9.5/10`) → **`Batch 7` (`I2-0+I2-A1`)** → **`es-ES` (`10` нс)** → **`SettingsSsot`** (`dente_reminder_cadence_v1` коллизия, `bookingConfigTypes` в PG18, `G2 background: var(--teal-dark)` `55` мест).
3. **`DDL 0357` (уже после `DDL 0356`, который в `main`!):** `12` мёртвых таблиц + бонус №13 `drug_interactions` (KEEP `autoclave_daily_tests`/`electronic_prescriptions*`/`sterilization_logs`/`sterilizer_equipments`!) + CIS `CHECK` + `bone_density_class DROP NOT NULL` + `family_groups` backfill + `4` теста + `check:migration-drift = 0` + `DENTETB2`.
4. **Дожим B2B, витрины и релиза:** `5` мёртвых роутов `KNOWN_DEAD_ROUTES` (4 migration + `dss-sign`), `apps/website` `/download` + `DENTE-Установка-Windows.pdf` + `24` обновлённых WebP Базы знаний, `Wave M8-4` (`dente-migrate` CLI), `ROT-040` Zero-Seed 4-State, тихое окно (`typecheck 0/0/0 @ 4096MB`, `sanitary-baseline.json`, `codebase-memory index_repository`), **`W78–W80`**, **`Wave LLM-5` (`8` видео-сценариев)**, **`W30/W31` 70-Screen E2E & 15 DoD**.

---

## 8. Глубокая рефлексия и прогноз 10 системных мин (`2026-12-27`, `HEAD = 30945ee947`)

> Зачем эта секция: фиксировать не только «что починили», а **почему поломки повторяются** и **что взорвётся следующим**, если не менять архитектуру и сторожа.

1. **Иллюзия зелёных моков транспорта (`undici@8.5.0`):** `globalThis.fetch` моки скрывали падение Node 24 (`UND_ERR_INVALID_ARG`) при ручном `"content-length"` (`s3VaultAdapter.ts:228`, `webPushService.ts:238`). **Урок:** реальные HTTP-адаптеры гонять через DI-транспорт и зашить AST-правило `fetch_manual_content_length_without_duplex` в `V10`.
2. **ASCII-слепота JS-регулярок на кириллице (`\b` и `\w*`):** в `785e551210` поймано `97 → 3` мест, в т.ч. дыры 152-ФЗ (`medicalSecrecyWarden`, `aiPrivacyFirewall`) и `textNormalizers.ts:389` (`\w* → \p{L}*`). **Урок:** любой новый русский регэксп требует `/u` + Unicode lookaround и `\p{L}`; остаток `3` стоп-зоны добить после снятия замков.
3. **Энтропия клонирования мелких хелперов:** в `apps/api/src` расплодилось **`10` клонов `function escapeLikePattern`** (при живом `apps/api/src/lib/sqlLike.ts`), а раньше `formatKopecksToRub` в 3 файлах. **Урок:** 1 SSOT-модуль + бойскаут-слияние + сторож на дубли имён утилит.
4. **Ложь `localStorage` под маской «Сохранено»:** `dente_reminder_cadence_v1` имеет несовместимые схемы в `2` панелях, `bookingConfigTypes.ts:30` хранит `10` политик записи только локально (внешний пациент их не видит!), `usePatientCreationState.ts:36,40` не читает сервер. **Риск:** владелец настроит запись на своём ПК — а пациенты в интернете обойдут все лимиты! **Выход:** отдельная волна `SettingsSsot` в PG18 / `SETTINGS_REGISTRY`.
5. **Разрыв `RT-6`/`Decisions #9` → UI и `audit_events` без `metadata`:** бэк писал важные события (`patient_reply_*`, `needsPatientLink: true`), но в `apps/web/src` было `0` слушателей; `audit_events` не имеет JSON `metadata`, поэтому `RT-7` закодировал `amountKopecks`/`discountPercent` в `reason`. **Риск:** «работающий бэкенд», невидимый клинике, и хрупкий строковый парсинг на росте нагрузки. **Выход:** сквозная приёмка UI+БД (`b1021db3`, `befec956`) и типизированная колонка `audit_events` в следующей DDL-волне.
6. **Хрупкие стыки с `quality-ratchet`:** один забытый `logger.warn` (`webhookLifecycle.ts:111`), один `activeWorkspaceProfile?.title` (`VisitDiagnosticsTabView.tsx:105`), один `dirty`-файл `useBookingSlotsQuery.ts:84` (`17 > 16`) или словарь чипов `MessageTemplatesPanel.tsx:50` парализуют коммит **любой** чужой чистой волны в общем worktree! **Выход:** строже проверять FP словарей (`V10`), ускорить `check-staged-safety.mjs --files` (`45–78s → <5s`) и сбрасывать `Batch 3+4+5` быстрее, чтобы worktree не копил тысячи файлов.
7. **Ловушка тёмной темы `G2 background: var(--teal-dark)` (`55` мест):** после очистки `color: var(--teal-dark)` (`175 → 0`) остаётся `background: var(--teal-dark)` с белым текстом, дающий контраст `2.05:1..4.10:1` в `cyber_xray`/`emerald`/`ocean`. **Выход:** перевод на `var(--primary-strong)` (`>=7.27:1`) в волне `SettingsSsot`.
8. **Честная граница `Zero-ATS` ↔ межапповые дыры:** малые клиники (1–3 кресла) живут на мобилке админа, а не на АТС; параллельно `apps/website` обещает продукт без `/download` (`DENTE-Setup-0.1.0.exe`!) и без `en`/`es`, а в `android/app` нужен `MobileCompanionPlugin.java`. **Выход:** довести `ZeroAtsMobile R2` → `/download` (как только спадёт `429`) → `es-ES` после `Batch 7` → Android Companion.
9. **Повторяющийся риск секретов и демо-данных:** пароль SOCKS5 жил в истории git (`proxyDispatcher.ts:89` → **нужна ручная ротация на `80.85.247.137:1080`!**), а `demoAnalyticsHistorySeeder.ts` создавал `19` расхождений `priceListMatchesTreatmentItems.test.ts` (и в реальном демо искажал статистику ортодонтии коронками!). **Выход:** не чинить тесты под сидер — чинить сидер и гнать `Zero-Seed` аудит!
10. **Инфраструктурный риск оркестрации (`429` на 9 слотах):** массовый параллелизм `9/9` периодически упирается в индивидуальную квоту (`Resets ~2h19m`), обрывая воркеров посреди `edit`/`capture`. **Урок:** держать тяжёлый фокус на **3–5 самых ценных слотах** (добивание `Batch 3+4+5 → DDL 0357`, приёмка `DarkTeal`/`ZeroAts`, сквозной `CFO`), не распыляя квоту на второстепенные параллельные задачи, и всегда фиксировать состояние на диске в `RATCHET`/`00_MASTER`.
11. **Перекрытие `pre-commit` глобальным `core.hooksPath` (найдено L1 `2026-12-27 00:12`!):** `C:/Users/Admin/.gitconfig` задаёт `core.hooksPath = C:/Users/Admin/.git-hooks`, из-за чего **`.git/hooks/pre-commit` (`node scripts/pre-commit.mjs` с 18 замками, включая `TYPE_RATCHET`, `UI_PURITY`, `COPY_SLOP`, `BACKEND_ROT`) в рантайме НЕ вызывается**, а вместо него бегут только 6 проверок `IRON GATE` (`encoding`, `diff`, `stub-overrides`, `fetch-response`, `dynamic-imports`, пропущенный `gitleaks`). **Выход:** явно гонять остальные замки перед каждым крупным сливом и рассмотреть вызов `scripts/pre-commit.mjs` либо синхронизацию хука (без ослабления проверок!).
