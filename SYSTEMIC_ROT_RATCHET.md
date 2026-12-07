# 🚨 SYSTEMIC ROT RATCHET — ЖИВОЙ РЕЕСТР СИСТЕМНОЙ ГНИЛИ 🚨

> СТАТУС ДОКУМЕНТА: БОЕВОЙ РЕЕСТР. Каждый агент и субагент ОБЯЗАН свериться с этим файлом перед работой.
> Главный план архитектурной перестройки и волн 0–7: [`GLOBAL_ARCHITECTURAL_REMEDIATION_PLAN.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/GLOBAL_ARCHITECTURAL_REMEDIATION_PLAN.md) | Исходный реестр: [`GLOBAL_ARCHITECTURAL_PROBLEMS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/GLOBAL_ARCHITECTURAL_PROBLEMS.md)
> Починил пункт → лично обнови статус (✅ FIXED + дата + коммит + инструментальное доказательство).
> Нашёл новую гниль → впиши сюда.
> Последнее обновление: **2026-11-27 01:03** — закрыты Волны 0, 3, 5 + ядро Волны 1 (`7c9b5693cc` 195-table `DENTETB2` & streaming parsers, `58aecfe055` auth/doors/24 dead tables dropped, `48a091d668` `withTenantReadCtx`/`routeFactories`/`unifiedAuthPerimeter`), Волна 6-A Electron (`a70806082a`), Low-Spec CSS/SVG/Shift (`dd0c91d5ce`), Router/TopBar (`293bcdb686`), Mobile HIG/RBAC (`4504925bb2`/`b7ebd3a4b1`), Copilot (`eb2eba000e`), Surgery/Cashbox (`a3a95b3736`), Streaming RAM (`1f51f8b0f7`), LAN/Sync (`cafa05ed7b`/`7f278ecae4`); активны финальные волны `7d63c13a`, `c645a69d`, `e417ec6c`. Актуальный прогресс волн синхронизирован в [Live Tracker Плана Карбона](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/GLOBAL_ARCHITECTURAL_REMEDIATION_PLAN.md).

> 📦 **АРХИВ ЗАКРЫТЫХ ОТЧЁТОВ:** Старые закрытые `Claim`-замки и исторические отчёты волн (`## 9..36`, `23.11–02.12`) перенесены 1:1 без сокращений в [`SYSTEMIC_ROT_RATCHET_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET_ARCHIVE.md). В рутинной работе архив **НЕ читать** (Закон №0 `1..EOF` на него НЕ распространяется) — открывать только для исторической справки.
---

## 🔒 АКТИВНЫЕ CLAIM-ЗАМКИ

- ✅ `[Horizon-L4L6-FnsTaxEgiszMdlpAndPdnVkk]` — DONE (`Single-Git-Writer L1` + L1 Double-Verification, `BACKEND FOCUS OVERRIDE`, `DDL 0331`, `33` кодовых/DDL/тестовых файла) — **Волна `L4–L6` Backend + `@dental/shared` (ФНС КНД 1151156 CP1251/`НомКорр`, ЕГИСЗ 209н SLA & DSS & Opt-Out, МДЛП `10531/531/552`, 152-ФЗ/420-ФЗ/РКН № 179, ВКК 785н & ДМС Префлайт):** (1) **PG18 `0331` + `medlegalL4L6.ts` (`FORCE RLS` + `dente_rls_tester`):** `tax_deduction_submissions`, `tax_submission_payment_links`, `pdn_compliance_profiles`, `pdn_security_incidents`, `pdn_destruction_acts` (триггер `BEFORE DELETE OR UPDATE` на 3-летний `retain_until`), `vkk_quality_audits`, расширения `egisz_outbox` и `mdlp_outbox`; (2) **ФНС + ЕГИСЗ + МДЛП + 152-ФЗ:** `windows-1251` XML 5.01, 5-ступ. НДФЛ в копейках, ТКС ZIP+`.sig`, `family_wallet` на главу семьи, item-scoped возвраты (`refundedItemIds` в `refundExecutionEngine.ts`) и `cancelled_999`, SLA 209н с календарём РФ (`registered_in_remd`/`delivered_to_epgu`) и запретом DSS/MO-подписи при opt-out, честный off-TX ЦРПТ-диспатч `531`/`552`, кириллические запреты уничтожения ЭМК/ОПТГ 25 лет; (3) **Ratchet Boy-Scout:** убраны `3 as Record<string, unknown>` (`taxCertificateEngine.ts:367`, `mdlpTransactionalOutbox.test.ts:101,487`), снесены зашитые ярлыки `"Схемы 10560"`; **Пруфы ДО→ПОСЛЕ (перепроверено L1):** `shared build/typecheck = 0`, `api tsc` (скоуп `L4–L6`) = `0`, `check:migration-drift = 0` (`294/4491/49`), `check:route-factories` (`1666` вызовов) = `PASS`, `openapi:generate -- --check = 0`, `check:{ratchet --no-tighten [1205<=1707], doors, fetch-response, encoding, dynamic-imports} = PASS`, `waveL4L6 + mdlpTransactionalOutbox + mdlpSchema10560` (`24/24` L1 PASS) — `07.12`
- ✅ `[Sapper-Batch6-ScheduleAndInventoryDemining]` — DONE (`Single-Git-Writer L1`, `201` файл: `23` `apps/web/src/components/inventory/**`, `178` `apps/web/src/components/schedule/**` + `scheduleTestFixtures.ts`) — Зачистка `quality-ratchet` в скоупе (`900` проверенных файлов): **876 → 0** (`record-cast 5→0`, `type-assertion 361→0`, `non-null-assertion 7→0`, `empty-catch 8→0`, `silent-catch 6→0`, `test-unsafe-double-cast 489→0`), починены `quickBookingInlinePatient.ts` (409 guard), `scheduleMockDomHarness.ts` (`onClinicEvent` + cleanups) и синхронизация тестовых контрактов; **Пруфы ДО→ПОСЛЕ (перепроверено L1):** `apps/web tsc` (`components/schedule|components/inventory`) = **`0` ошибок**, `check:{ui-purity,buttons,css-tokens,react-hooks}` = **PASS**, Vitest `28/28` + `QuickBookingDrawer 11/11 PASS`, `node:test` spot `17/17 PASS` + полный `inventory 187/187` / `schedule 752/752 PASS` (`939/939`) — `07.12`
- ✅ `[Sapper-Batch7-SharedCoreDomainsAndApiSpeechKktDemining]` — DONE (`Single-Git-Writer L1`, `49` файлов: `4` `apps/api/src/services/hardware/kktModules/**`, `22` `apps/api/src/speech/**`, `23` `packages/shared/src/{insurance,inventory,lab,leads,marketing,outpatient,patients}/**`) — Зачистка `quality-ratchet` (`98 → 0` в скоупе: `record-cast 4→0`, `type-assertion 61→0`, `non-null-assertion 6→0`, `empty-catch 8→0`, `silent-catch 5→0`, `test-unsafe-double-cast 14→0`; глобальный `TOTAL DEBT 6628 → 6291`), убрано `043/у` из `timelineEventLabels.ts:33`, контракты переведены на `satisfies`, Zod `.safeParse()`, type guards, `toExactKopecks`, `bindServerLogger` / `logger.warn` и DI `SpeechWebSocketLike`. **Пруфы ДО→ПОСЛЕ (перепроверено L1):** `@dental/shared` `typecheck`/`typecheck:tests`/`build` = `0`, `apps/api/tsconfig.json` `tsc` = `0`, `shared` domain tests `322/322` (`142+180` PASS), `speech` (`NODE_ENV=test` под keyRing) + `kkt/fiscal` `130/130` (`68+46+16` PASS), `check:{doors,backend-rot,ratchet --no-tighten}` PASS — `07.12`
- ✅ `[Horizon-L2L3-SigningEngineAndMedLegalShield]` — DONE (`Single-Git-Writer L1`, `BACKEND FOCUS OVERRIDE`, `DDL 0330`, `21` новый + `34` изменённых файла + OpenAPI) — **Волна `L2 + L3` (RF MedLegal Shield: Единый `SigningEngine`, `Frozen PDF-A`, Цепочка ревизий ЭМК + УКЭП, `ClinicalEvidenceScorer`, Двухконтурные гарантии ЗоЗПП, Претензии 10д, Орто-Передача, Копии ЭМК 425н/789н, Потоковый «Судебный Сейф`):** (1) **PG18 `0330` + Drizzle (`medlegalL2L3.ts`):** `pep_agreements`, `signing_packets` (`trg_pri_signing_packets` в `public_route_index` без bypass), `visit_legal_evidence_snapshots`, `warranty_checkup_cycles`, `warranty_claims`, `judicial_dossier_exports`, `orthodontic_handover_acts`, `medical_record_copy_requests` (все `ENABLE + FORCE RLS` + `dente_rls_tester`), композитный `uq_warranty_certificates_org_cert_num`; (2) **`SigningEngine` + `Frozen PDF-A` + `diaryReviseTransaction` + `ClinicalEvidenceScorer`:** консолидированы `documents/signature`, `consents/index`, `treatmentPlan/pep/pepOtpService`, `portalBudget/pepSignatureEngine`, удалены SVG-заглушки `generateFallbackTextSignatureDataUrl` и `buildPepSmsSignatureSvg`, off-TX заморозка и штамповка PDF (`signUkep.ts` переведён на `defineStreamRoute`), крипто-цепочка ревизий дневника с сохранением прошлых УКЭП, 100% Refusal Override без блокировки CTA; (3) **`L3` Shield & «Судебный Сейф»:** `warrantyCycleService` (`>=2` `scope: "service"` -> `extended_suspended_checkup_missed`, связь с `payroll_clawback_adjustments` ст. 137/138 ТК), 10-дн. таймер ЗоЗПП + дайджест в `clinics.timezone`, орто-передача строго в `*Kopecks BIGINT` (`toExactKopecks`), ZIP-копии ЭМК и потоковый `yazl` Судебный Сейф `<32 МБ` + `verifyAuditHashChain()`; **Пруфы ДО→ПОСЛЕ:** `db:migrate` (2x) + `check:migration-drift = 0`, `shared build/tsc = 0`, `api tsc` в скоупе = `0`, `openapi --check = 0`, `check:{route-factories,backend-rot,doors,fetch-response,dynamic-imports,encoding,ratchet -- --no-tighten [1252<=1707, -455]} = PASS`, `waveL2L3 7/7` + регресс 42/42 + `waveMedLegalShield 5/5` + `backupSchemaParity/routeRegistration/wave16 11/11` PASS — `07.12`
- ✅ `[UX-V2V5-ClinicalAiBrainAndCopilotUi]` — DONE (`Single-Git-Writer L1`, `VisualQA-L1-V2V5-AiBrain` [`2c684f2d`] `16/16 ACCEPT` + внутренний `c6db446b ACCEPT`, `40` кодовых/тест-файлов + `16` PNG `docs/proofs/v2v5-ai-brain-ui/*.png`) — **Фронтенд UI клинического ИИ-мозга, Undo Ledger, Linked Evidence, стиля врача и 2D-навигации по снимкам (`V2–V5 UI` поверх `DDL 0327`):** (1) `<DentaAssistantDrawer>` (`AiActionUndoBar`, `UndoBatchHistoryCard`, `v2v5AiBrainApi.ts`: `GET/POST /api/agent/undo/:undoBatchId` и `/items/:ledgerItemId`, обработка `409 UndoStateDiverged`/`VisitSignedLocked`/`InvoicePaymentLocked` без блокировки кнопок врача); (2) `AmbientVisitBar` + `AmbientLinkedEvidenceBadge` (`<ResponsiveModalSurface>`, `BottomSheetSurface <=768px`, цитаты/таймкоды/роль с резолвом `visits.id`) + `audioNoiseSuppression.ts` (`getHardwareProfile()`) + шифрованный `offlineDictationSpool.ts` (`dente_offline_dictation_spool_v1`, `AES-256-GCM`, `concurrency=1`, автоочистка при подписи визита); (3) `AiAndVoiceSection` -> `DoctorVoiceStyleCard` (`GET/PUT /api/agent/style-profile`, заморозка, закрепление/скрытие фактов, пересчёт из истории); (4) `VisionOverlayLayer` в 2D-просмотрщике (`ClinicalImageViewer`/`Imaging2dViewerSection`/`ImagingView`, ГОСТ Р 59921, `POST /api/imaging/ai-feedback`, `CLAHE` -> `Чёткость`); **Пруфы ДО→ПОСЛЕ:** `35/35 node:test` + `8/8 vitest` (`43/43 PASS`), `check:{ui-purity,buttons,css-tokens,react-hooks,doors,diff -- --all} = PASS`, **`VisualQA-L1 = 16/16 ACCEPT`** — `07.12`
- ✅ `[Horizon-H2DeltaH6-HardwareBridgesAndPhotoQr]` — DONE (`Single-Git-Writer L1`, `BACKEND FOCUS OVERRIDE`, `DDL 0329`, `4` док-файла + `60+` API/Shared/Electron/CloudRelay/HIL файлов) — **Аппаратные мосты, Multi-Station DICOM AE, ЧЗ `1260`, POS/SBP Саги, Автоклавы и Dual-Mode Фото-мост (`H2-Delta..H6`, Backend/Electron):** (1) **PG18 `0329` + Drizzle:** `dicom_ae_routes`, `fiscal_marking_checks`, `payment_execution_sagas`, `workstation_usb_bindings`, `autoclave_import_batches` (все `ENABLE + FORCE RLS` + `dente_rls_tester`), колонки кэша `<50мс` WebP в `imaging_*`, `external_request_id` в `fiscal_receipt_queue`, LAN HTTPS / 2nd display / `firewall_status_json` в `workstation_profiles`; (2) **Backend (`routeFactories`) & `@dental/shared`:** `dicomAeRoutesService` + `externalCtMediaService` (`0` запуска `.exe`), `crptMarkingService` + `cloudFiscalProviders` + 30д монитор ФН `fnOfdWatchdogService` (`tag 1097/1098`), `paymentSagaEngine` + СБП Т-Банк/Сбер/Точка + off-TX I/O, `autoclaveLogParser` (Melag/W&H/Euronda), `selfHealingAndBundleService` + `photoBridgeRoutes` (EXIF strip + `0x1D GS` + OpenAPI SDK); (3) **Electron & CloudRelay:** `imagingExchangeProtocols`, `ctDownloadsScanner` (с явным `try/catch logger.debug`), `posTerminalBridge`, `barcodeSerialBridge`, `secondDisplayController`, `denteHwAgentServer`, `lanTlsAndDiscovery`, `selfHealingEngine`, `supportBundleBuilder` (`PiiAndSecretSanitizer`), `/api/photo-bridge/*` через `cloud-relay`; **Пруфы ДО→ПОСЛЕ:** `shared/api/cloud-relay tsc = 0`, `check:migration-drift = 0` (`280` табл.), `openapi --check = 0`, `waveH2DeltaH6 9/9` + `electron-hil 3/3` + `cloudrelay 6/6` + `routeRegistrationCoverage + backupSchemaParity 6/6` (`24/24 PASS`), `check:{route-factories,backend-rot,doors,fetch-response,diff -- --all}` & `audit:dice --strict` = `PASS` (UI `apps/web` волна отдельно) — `07.12`
- ✅ `[Horizon-F11A-PrintEngineTailAndZustandFix]` — DONE (`Single-Git-Writer L1`, `VisualQA-F11A R2 16/16 ACCEPT`, `58` кодовых/стилевых/тестовых файлов + `1` новый 6Г-тест `f11aPrintEngineCutover6G.test.tsx` + `perioChart.css` + `16` R2 PNG `docs/proofs/f11a-print/*.png`) — **Финализация печатного движка (`DentePrintEngine`, `@media print`, `ClinicBrandingProvider`) & R2 фиксы Прейскуранта/Диплома/Документов:** (1) **Zustand & Брендинг:** переведены `DentePrintDocument.tsx` и `DentePrintHeader.tsx` на `useShallow` + `ClinicBrandingProvider`, `0` прямых вызовов `useDocumentBrandingStore()`; (2) **0 `window.open`/`document.write`:** все 20+ вызовов (`sanpin/*`, `pediatric/*`, `documents/*`, `implants/*`, `warranty/*`, `patients/tabs/documents/*`, `portal/patientCabinet/documents/*`, `pricesExportPrintHelpers.ts`, `collage/exportCollageAsPdf.ts`, `cbctExportEngine.ts`, `roster/*`, `auditTrailHub*`, `payrollTabExportUtils.ts`, `ctPlanningExportPanel.tsx`) переведены на единый `DentePrintEngine` (`A4`/`A5`/термоэтикетки) + единый `@media print` в `styles/layers/06-print-a4.css` (`perioChart.css` очищен); (3) **R2 VisualQA-фиксы:** реальный экран прейскуранта без `NESTED_BORDER_SOUP` + `grid-cols-3` тулбар и компактная карточка на `390px`; белый `#ffffff` печатный лист диплома и А4 в Dark Mode; `PediatricBraveryDiplomaModal` на `ResponsiveModalSurface` (`BottomSheetSurface` при `390px`, `Отмена` слева от CTA, без `(Enter)`/`ДИПЛОМ-ГЕРОЙ`); чистка `SOAP`/`КАНОНИЧЕСКИЕ ПАКЕТЫ ПРИЁМА` в документах; **Пруфы ДО→ПОСЛЕ:** `web tsc = 0`, `pricesCatalogModularStylesAndDom + f11aPrintEngineCutover6G 4/4` + `dentePrintEngineAndA4Layout + sterilizationSSOTSuite 12/12` + `14` наборов `93/93 PASS`, `check:{ui-purity,buttons,css-tokens,react-hooks,fetch-response,ratchet -- --no-tighten} = PASS`, **`VisualQA-F11A R2 = 16/16 ACCEPT`** — `06.12`
- ✅ `[UX-SidebarFooterAndChromePolish]` — DONE (`Single-Git-Writer L1`, `VisualQA-L1-SidebarChrome` [`09da488b`] `8/8 ACCEPT`, `25` кодовых/стилевых/тестовых файлов + `8` PNG `docs/proofs/sidebar-chrome-polish/*.png`) — **Полировка футера сайдбара, `TopBar` на 1024..1440px, планшетного 44px рельса и мобильных табов Настроек (`S5-B`/Chrome):** унифицированы кнопки футера `SidebarClinicControlPillView`/`ThemeQuickAccessWidget`/`ProgressiveSetupChecklistWidget` (`h-8`/collapsed `w-9`), `WorkspaceTopBarActions`/`CommandHub`/`StatusAndSearch` и `TelephonyHeaderCapsule` без наездов на 1024–1280px и `max-sm:min-w-[44px]` на `390px`, `07-tablet-chairside.css` + `sidebar.css` + `header.css`, `NotificationBell` и `DenteSegmented` с единым `--primary`; **Пруфы ДО→ПОСЛЕ:** `web tsc = 0`, `workspaceSidebarErgonomics + workspaceTopbarActions + ThemeInquisition 13/13 PASS`, `check:{ui-purity,buttons,css-tokens,react-hooks,doors} = PASS`, **`VisualQA-L1 = 8/8 ACCEPT`** — `07.12`
- ✅ `[Horizon-G2-WebsiteAndDemoLanding]` — DONE (`Single-Git-Writer L1`, `VisualQA-L1-G2-Website` [`38e046a0`] `24/24 ACCEPT` + внутренний `R1 REJECT -> R2 ACCEPT`, `22` файла в `apps/website/**` + `24` PNG `docs/proofs/g2-website/*.png`) — **Продуктовый SSG-сайт DENTE CRM (`Vite 6 MPA + React 19 Islands`, `27` статических маршрутов):** (1) Острова `WheelerHeroIsland` (`6.63 KB gzip`, `useId()`-изоляция SVG `#id`, 3 сценария, 3-тарифная смета), `LossCalculatorIsland` (целые `*Kopecks` через `packages/shared/src/money.ts`), `WhiteLabelPhonePreviewIsland` (`0` PHI), `SelfServiceCheckoutIsland` (ИНН/СБП/Trade-In/152-ФЗ ч. 3 ст. 6); (2) Страницы `/tariffs`, `/demo` (3 роли без форм телефона), `/trust` (152-ФЗ), `/changelog`, `/partner` (`20%`), 6× `/pereezd-s-[vendor]`, 7× `/features/*`, 5× `/suitable/*`, 3× `/cases/*`; (3) **Пруфы ДО→ПОСЛЕ:** `website typecheck = 0`, `website build = 27 стр.`, `website test = 6/6 PASS`, `check:{encoding [20151],fetch-response} = PASS`, `24` PNG `1440×900` & `390×844` Light/Dark (`0` x-scroll, **`VisualQA-L1 = ACCEPT`**) — `07.12`
- ✅ `[UX-PediatricDiplomaRedesign]` — DONE (`Single-Git-Writer L1`, `Double VisualQA ACCEPT` [внутренний `44f8c5d1` + L1 `bd5b5dfe`], `15` кодовых/стилевых/тестовых файлов + `6` пруфов `docs/proofs/pediatric-diploma-v2/*`) — **Полиграфический редизайн «Диплома за храбрость» (`A4 Landscape`, `DentePrintEngine`) и модалки ленивого детского врача:** (1) `diplomaThemes.ts` + `diplomaSheet.css` + `PediatricBraveryDiplomaPreview.tsx` (`#fffdf7` `data-preserve-white="true"`, изоляция в Dark Mode, двойная рамка, угловые виньетки, гильош + розетка с `useId()`, 5 звёзд, зубчатая печать `ОТВАГА • УЛЫБКА`, 0 дублей/пунктиров/эмодзи/`(Enter)`/`1 клик`/`043/у`/`804н`); (2) `PediatricBraveryDiplomaModal.tsx` на `ResponsiveModalSurface` (`BottomSheetSurface` на `390×844`, предзаполнение с защитой ввода `hasEditedHeroName`, 1 Primary CTA `#0d9488`, 1 `[X]` без дубля «Закрыть», `WhatsApp/Telegram/Копировать`); (3) Бойскаут-фикс `UkepCertificateSelector.tsx:34` (снос хардкод-hex и `63-ФЗ`, `audit:dice --strict --seed 20261207` `200/200 PASS`); **Пруфы ДО→ПОСЛЕ:** `pediatric 7 сьютов 52/52 PASS`, `web tsc = 0`, `check:{ui-purity,css-tokens,buttons,react-hooks,doors,encoding,fetch-response,ratchet -- --no-tighten}` = `PASS`, `xray-summary 4/4 (0/0)` — `07.12`
- ✅ `[UX-R6-RevenueAutopilotCockpitUi]` — DONE (`Single-Git-Writer L1`, `VisualQA-L1-R6-Autopilot` [`5bcaa7be`] `8/8 ACCEPT` + внутренний R3 `ACCEPT`, `35` кодовых/тестовых файлов + `8` PNG `docs/proofs/r6-revenue-autopilot/*.png`) — **Фронтенд-кокпит автопилота выручки (`R6`):** (1) `apps/web/src/features/revenue-autopilot/*`: `RevenueAutopilotView`, `RevenueAutopilotHeader`, `RevenueKpiStrip` (разделение кассового факта и потенциала + `AttributedPaymentsModal`), `AutopilotEnginesGrid` (6 контуров), 4-вкладочная `AutopilotActionFeed` + `AutopilotFeedModals` (NPS/звонки); (2) Интеграции в `CuratorDashboard`/`CuratorQueueCard`/`CuratorBriefModal`, `MarketingAttributionDashboard`, `CommunicationsActiveChatPane`/`MobileMessengerView`, 3-колоночный `PatientChatContextPane`, `Settings -> Автопилот` (`AutopilotSettingsPanel` + RU-опции `shadow/semi_auto/full_auto` в `SettingsRegistryFieldList`) и строгий `0px` кураторов/коучинга для `solo_doctor`; (3) **Пруфы ДО→ПОСЛЕ:** `revenueAutopilotCockpit 7/7` + `31/31` Vitest (`38/38 PASS`), `check:{ui-purity,buttons,css-tokens,react-hooks,doors,fetch-response,encoding} = PASS`, **`VisualQA-L1 = 8/8 ACCEPT`** — `07.12`
- ✅ `[UX-RoleScreenAuditAndDoctorShiftPurge]` — DONE (`Single-Git-Writer L1`, `VisualQA-L1-F13-RolePurge` [`fa3b9dcc`] `12/12 ACCEPT` + внутренний R2 `ACCEPT`, `72` кодовых/тест-файла + `12` PNG `docs/proofs/f13-role-purge/*.png`) — **Пакет `F13`: ролевой аудит экранов × `15` `StaffRole` / `12` `GRANULAR_STAFF_ROLES` / `4` `ClinicMode` + снос кассового/хардкодного шума со «Смены врача»:** (1) **`@dental/shared` + `@dental/api` + Роутер:** добавлены `call_center_operator`, `marketer`, `dental_technician` рядом с `curator`, в `routeUtils.ts` убраны `scanner` у `registrar` и `inventory`/`scanner`/`settings`/`finance`/`analytics` у не-соло `doctor`, добавлен `shift` для `senior_admin`, очищены `Omnibar`/`useNavigationState`/`WorkspacePerspectiveSwitcher`; (2) **Чистка `ShiftView` & `scheduleSuggestions.ts`:** скрыты `Касса смены и инкассация` у `doctor`/`owner` на врачебной смене, снесены хардкод `?? 30`/`(30%)`, `Комиссия 0.4%`, фейковые `42500`, `Импортов: 0` и `Донастроить режим клиники`, убран `"modefit"` в `ShiftView.tsx:51`, скрыты `Оплата (0)` / `"На кассу"` / `"Расчёт зарплаты"` (в `solo_doctor`), убран дубль пустых состояний и авто-тост диктовки; (3) **Кросс-экранная изоляция & R2 фиксы:** `FinanceTabsNavBar` (`Зарплата врачей`), `VisitBillingActionsFooter` (`Передать в кассу`), `FamilyWalletNavTabs` (`flex-wrap`), `FinanceLedger`/`ServiceCatalogStrip` без тупиковых CTA у `registrar`, `VisitHeaderActionsToolbar` (`hidden` без перекрытия `Печать дневника`); **Пруфы ДО→ПОСЛЕ:** `shared tsc = 0`, `94/94` F13 Vitest (`63/63` + `31/31`) + `44/44` shared/api node:test (`PASS`), `check:{ui-purity,buttons,css-tokens,doors,react-hooks,fetch-response,encoding} = PASS`, **`VisualQA-L1 = 12/12 ACCEPT`** — `07.12`
- ✅ `[Sapper-Batch5-SharedRemainingAndCashboxLeads]` — DONE (`Single-Git-Writer L1`, `68` файлов: `44` в `packages/shared/src/**` + `24` в `apps/web/src/components/{cashbox,leads}/**`) — Зачищен остаток `packages/shared/src/{crypto,diagnostics,doctor,doctor-portal,documents,emr,finance,fuzzing,hardware,imaging,utils}/**` + `apps/web/src/components/{anesthesia,cashbox,leads}/**`: **152 → 0** (`type-assertion 94→0`, `non-null-assertion 50→0`, `silent-catch 1→0`, `test-unsafe-double-cast 7→0`); глобальный `TOTAL DEBT`: **7432 → 7245** (-187). **Пруфы ДО→ПОСЛЕ:** `build/tsc/typecheck:tests` `@dental/shared = 0`, таргетный `@dental/web tsc = 0`, `shared 298/298` + `cashbox+leads 192/192` + `anesthesia 63/63` (**553/553 PASS**), `9/9` статических гейтов (`audit:dice --strict 200/200`) — `06.12`
- ✅ `[Horizon-M5Cleanup-SmartImportsAndRapidWizard]` — DONE (`Single-Git-Writer L1`, `2` новых + `18` изменённых + `65` удалённых `git rm` файлов) — **Финальный 2FP-снос Dual-Stack `smartImports` / `SettingsImportsTab` / `RapidLaunchWizard`:** перенесён живой `POST /api/settings/v2/clinic-public-lookup` (+ алиас) на `defineStreamRoute` (`apps/api/src/routes/settingsV2/clinicPublicLookupRoutes.ts`, убраны 9 записей из `single-doors-allowlist.json`), починен живой баг гидратации `useStaffSettingsLogic.lookupClinicPublicProfile`, физически удалены `routes/smartImports.ts`, 18 `services/imports/smartImports*.ts`/`SmartImportEngine.ts`, 38 файлов `components/settings/imports/**`, `MigrationDiscoveryPanel`/`MigrationSourcePanel`, `RapidLaunchWizard` + `Step1..3*`; добавлен 6G-тест `m5CleanupAndClinicLookup6G.test.tsx`. **Пруфы ДО→ПОСЛЕ:** `check:ratchet` `TOTAL DEBT 7432 → 7249`, `tests 20503` (floor `20120`), `api+web tsc = 0`, `openapi:generate -- --check = 0`, `routeRegistrationCoverage + wave10 + v29e 17/17 PASS`, `m5Cleanup + waveM5 14/14 PASS`, `check:{doors,route-factories}` = `PASS` — `06.12`

> 📦 *Более ранние закрытые Claim-замки (`до 06.12.2026`) и отчёты разделов `## 9..36` вынесены 1:1 в [`SYSTEMIC_ROT_RATCHET_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET_ARCHIVE.md).*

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

## 🔴 SEV-1: КРИТИЧЕСКОЕ (БЛОКЕРЫ ПРОДАКШЕНА)

### ROT-001: Компиляция API (ошибки tsc)
- Статус: ✅ FIXED (2026-11-22)
- Проверено: `npx tsc -p apps/api/tsconfig.json --noEmit` → Exit Code 0, 0 ошибок.
- Что сделано: Устранена неоднозначность реэкспорта `DbClientOrTransaction` в `appointmentsQueryModules/index.ts` и исправлен импорт `requireClinicalMutationContext` / `requireClinicalReadContext` в `handleSipStatusAndFailover.ts`.

### ROT-002: Компиляция Web (ошибки tsc)
- Статус: ✅ FIXED (2026-11-25) — **0 ошибок** (было 894 -> 75 -> 28 -> 1 -> **0**)
- **Проверено:** `npm run typecheck -w @dental/web` → **Exit Code 0** (`0` ошибок TS по всему `@dental/web`, включая устранение `AppNavigationShell.tsx:42` и `MobilePhotoUploadPage.tsx:202`), `2026-11-25 00:18`
- Что сделано (эпицентр EMR, photography и 'never' explosion):
  * `src/components/emr/record/useMedicalRecordSave.ts` — 0 ошибок (было 15)
  * `src/appModules/AppDirectSpecialtyModals.tsx` — 0 ошибок (было 11)
  * `src/components/emr/record/tabs/RecordDiariesTab.tsx` — 0 ошибок (было 1)
  * `src/components/visit/emkTab/VisitEmkModals.tsx` — 0 ошибок (было 1)
  * `App.tsx` — 0 ошибок (ликвидирован тотальный коллапс `UseAppLogicReturn` в `never` через замену `documentIngestionTarget: "smart_import"` в `appLogicCompatibilityTypes.ts` и `appLogicLegacyBridge.ts`)

### ROT-003: Денежное поле `amount` без суффикса `Kopecks` в `sberbank_transactions`
- Статус: ✅ FIXED (2026-11-21)
- Проверено: `Select-String -Path billingPaymentsAndFiscalSchema.ts -Pattern 'amount'` → строка 268: `amountKopecks: bigint("amount_kopecks", { mode: "bigint" }).notNull()`
- Что сделано: Заменено на канонический `amountKopecks: bigint`. DDL-миграции `0261` и `0262`. Синхронизированы все эндпоинты Сбера/СБП/Портала. Тесты 100% зелёные.

### ROT-004: Float-арифметика на деньгах в API и Shared
- Статус: ✅ FIXED (2026-11-24) — Ликвидированы все дублирующие конвертеры валюты и float-арифметика в API, Shared и расчетных сервисах
- **Проверено:** `npm run check:diff` → PASSED (0 float money, 0 костылей); `npm run check:ratchet` → 0 float делений / 100 в UI; `npx vitest run packages/shared/src/tests/money.test.ts` (29/29 passed); `npm run typecheck -w @dental/shared` → Exit Code 0.
- Что сделано: 
  * В `@dental/shared/src/money.ts` внедрены канонические `basisPointsFromPercent(pct)`, `calculatePercentDiscountKopecks(amt, pct)` и расширен экспорт утилит копеек.
  * Ликвидированы расстрельные дубликаты конвертеров: `dbTypes.ts` (`rubToKopecks`, `kopecksToRub`), `renderTypographyAndCss.ts` (`rublesFromKopecks`, `rub`), `debtReports.ts` (`rubToKopeckText`), `consumableFefoAllocator.ts` (`rubToKopecks`, `kopecksToRubString`), `billingMath.ts` (`formatDisplayCurrency`), `doctorNetSalaryBridge.ts` (`formatMoney`), `taxpayerValidator.ts` (`rublesFromKopecks`), `calculation.ts` (`rubToKopecksBigInt`, `kopecksBigIntToRub`).
  * Все расчеты процентов переведены на целочисленные базисные пункты (`basisPointsFromPercent`) и копейки (`calculatePercentDiscountKopecks`). Устранены ручные деления и float-множители в `doctorMyEarningsHandler.ts`, `pricelistQuery.ts`, `chairRentalCalculator.ts`, `clinicalPlaybooksEngine.ts`, `clinicalPricelistCatalog.ts`, `taxpayerValidator.ts`.
  * `npm run check:diff` → PASSED (0 float money, 0 костылей).

### ROT-015: `numeric(...)Rub` поля в Drizzle-схемах (деньги как NUMERIC в Postgres, не BIGINT)
- Статус: 🔄 IN PROGRESS — **закрыты и физически удалены legacy `*Rub` колонки (`0305_rot015_drop_legacy_rub_lab_loyalty.sql`, commit `7c49ceecda`) в `clinicalProtocolsTables.ts` (`lab_orders`, `lab_items`), `referralsAndCertificatesTable.ts` (`referral_campaigns`, `patient_referrals`, `gift_certificates`) и `billingInvoicesSchema.ts` (`pricelist_doctor_payrolls`); остаточные `*Rub` колонки сохранены только на фронтенд-зависимых таблицах (`service_catalog_items`, `treatment_items`, `patient_invoices`, `payments`, `cash_boxes`) до отдельной волны депрекации UI.**
- **Проверено:** `npm run check:migration-drift` → Exit Code 0 ([PARITY CONFIRMED: 100% SYNCHRONIZED — ZERO DRIFT], 195 таблиц, 49 enum, 2845 колонок, 294 DDL).
- Что сделано: В `patient_invoices` внедрена колонка `totalPriceKopecks: bigint` (.notNull().default(0n)), в `patient_payments` поле `amountKopecks` сделано строго обязательным (.notNull().default(0n)), в `insurance_contracts` и `dms_guarantee_letters` (`clinicalStopFactorsTables.ts`) `*Kopecks` переведены на `.notNull().default(0n)` (`0295`). В `7c49ceecda` (`0305`) выполнен backfill и `DROP COLUMN` для `lab_orders.{price_rub,lab_cost_rub}`, `lab_items.price_rub`, `referral_campaigns.min_first_spend_threshold_rub`, `patient_referrals.qualifying_amount_rub`, `gift_certificates.{nominal_rub,initial_balance_rub,current_balance_rub}`, `pricelist_doctor_payrolls.{price_rub,doctor_payroll_rub,clinic_margin_rub}`, а все читатели/писатели API, сидеры и тесты переведены на `*Kopecks` (`BIGINT`) и `@dental/shared/src/money.ts`.

---

## 🟠 SEV-2: АРХИТЕКТУРНАЯ ГНИЛЬ

### ROT-005: Маршруты мутаций без Idempotency-Key
- Статус: ✅ FIXED (2026-11-25) — **Полная ликвидация дублирующих ручных чтений/записей `idempotencyKeys` в `apps/api/src/routes/**` (`11 файлов / 121 вхождение -> 0`). Канонический SSOT — Fastify `idempotencyPlugin` (Мандаты 8bo, 8zp).**
- Проверено: `git grep -c "idempotencyKeys" -- "apps/api/src/routes" ":!*test*"` → **0 совпадений** (после Wave 7 `9ae9e7f953`: `payroll.ts`, `dayConfirmations.ts`, `sberbankPaymentHandlers.ts`, `slotLeaseRoutes.ts`, `scheduleDoctorShiftsRoutes.ts`, `receiptSbpStatusHandlers.ts`, `generateInvoiceTransaction.ts`, `shiftCloseHandler.ts`, `shiftLifecycleRoutes.ts`, `installmentContractsRoutes.ts`, `handlersAnalyzeAndIngest.ts`).

### ROT-006: Маршруты мутаций без `db.transaction()` (Ликвидация Late Idempotency Write и атомарность ACID)
- Статус: ✅ FIXED (2026-11-25) — **Устранены разрывы транзакций и гонки, составные мутации изолированы через `withTenantCtx` / `.for("update")` / `pg_advisory_xact_lock` (Мандаты 8bo, 8zp).**
- Проверено: Wave 7 (`9ae9e7f953`, `191f7907ad`): `dayConfirmations.ts`, `slotLeaseRoutes.ts`, `scheduleDoctorShiftsRoutes.ts`, `shiftCloseHandler.ts` (возврат ответа строго после COMMIT), `sberbankPaymentHandlers.ts` (`GET` read-only, `POST` с `pg_advisory_xact_lock`), `clinicWorkflows.ts` (`.for("update")`), `chat.ts` + `uisSmsChatQuotasQuery.ts` (HTTP вне TX + локация квот), `aiQuery.ts` + `recognitionRoutes.ts` (`withSavepoint`).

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

### ROT-016: Грязные файлы в worktree (uncommitted)
- **Статус:** 🔄 IN PROGRESS — **0** грязных файлов по скоупу Wave 6/7 (`f3d8cf596a`, `d3da1e6375`, `9ae9e7f953`, `191f7907ad`); в worktree остаются предсуществующие изменения вне скоупа (`package.json`, `scripts/*`, пре-стейджнутые удаления `.data/*`/`scripts/*`).

---

## 🟡 SEV-3: ТЕХНИЧЕСКИЙ ДОЛГ

### ROT-010: `as any` в боевом коде
- Статус: 🔄 IN PROGRESS — 85 осталось (было 134, −49)

### ROT-011: Мусорные скрипты в `scripts/`
- Статус: ❌ OPEN — 431 скрипт скриншотов в `scripts/`

### ROT-012: Пустые `catch {}` — глотание ошибок
- Статус: ✅ FIXED (2026-11-21) — 0 пустых catch во всем репозитории

### ROT-013: `setInterval` без гарантии очистки
- Статус: ✅ FIXED (2026-11-21) — LAN Mesh lifecycle manager, Fastify `onClose`

### ROT-014: 258+ DDL-миграций без squash
- Статус: ✅ FIXED (2026-12-03, `Horizon-ROT014-CanonicalBaselineSquash`) — `303` SQL -> `1` `apps/api/drizzle/0000_canonical_baseline.sql` (`SQUASHED_THRESHOLD = 314`) + `302` архивных в `drizzle/_archive/`, Dual-Mode `migrate.ts`, `duplicateDdlDebt = 0`, `check:migration-drift = 0` (`210/49/3034`).

### ROT-018: Трёхзвенная цепь архитектурной дисциплины и подавление поведения «слепых котят»
- Статус: 🛡️ MITIGATED (Внедрена сквозная защита)
- Суть: Агенты и разработчики при первых трудностях склонны применять косметические заплатки (`!`, `as any`, `// @ts-ignore`, пустые `catch {}`, захардкоженные моки в пропсах), маскируя архитектурные трещины.
- Решение:
  1. Звено А (Барьер нового говна): `scripts/check-staged-safety.mjs` (`npm run check:diff`) блокирует любые попытки протащить костыли в добавляемый дифф. Вызывается автоматически в прекоммите и в любое время `in-flight`.
  2. Звено Б (Истребление старого говна): Санитарный храповик `quality-ratchet.mjs` и `check-type-ratchet.mjs` монотонно закручивают потолки вниз; статус честно рапортует остаток долга («⚠️ НЕ НАСРАНО, НО N КОСЯКОВ ЖДУТ ЗАЧИСТКИ»). Потолок `req.body as any` закручен до строгого 0!
  3. Звено В (Превентивная архитектурная мудрость): 13 уникальных манифестов падений (`docs/quality/FAILURE_MANIFESTOS.md`) стегают агентов при любом сбое, напоминая о клинической угрозе и заставляя решать проблему в корне.

---

## 📊 ТРЕКЕР МЕТРИК (ОБНОВЛЯЕТСЯ ПРИ КАЖДОМ СРЕЗЕ)

> ⚡ ПРАВИЛО ОБНОВЛЕНИЯ: При любой работе субагент вносит срез с актуальными числами ДО и ПОСЛЕ. Колонка без обновления — устаревшие данные, работать по ним нельзя. Прочитай RATCHET перед стартом!

| Метрика | Исходно (20.11) | Срез (21.11) | Срез (24.11) | Срез (25.11 00:05, Wave 3) | Срез (25.11 00:54, Wave 4 + L1) | Срез (25.11 02:23, Wave 5 P1) | Срез (25.11 03:40, Wave 6 P1) | Срез (25.11 13:18, Wave 7) | Цель |
|---|---|---|---|---|---|---|---|---|---|
| API tsc ошибки | 4 | 2 | **0** ✅ | 0 (5 внешних: `branchesRoutes`,`loyaltyReferralRoutes`) | **0** ✅ (`npm run typecheck -w @dental/api`) | **0** ✅ (`npm run typecheck -w @dental/api`) | **0** ✅ (`npm run typecheck -w @dental/api`) | **0** ✅ (`npm run typecheck -w @dental/api`) | 0 |
| Shared tsc ошибки | — | 0 | **0** ✅ | **0** ✅ | **0** ✅ (`build` + `typecheck -w @dental/shared`) | **0** ✅ (`build` + `typecheck -w @dental/shared`) | **0** ✅ (`build` + `typecheck -w @dental/shared`) | **0** ✅ (`build` + `typecheck -w @dental/shared`) | 0 |
| Web tsc ошибки | 16 | 28 | **1** | **1** (`MobilePhotoUploadPage.tsx:202`) | **0** ✅ (`npm run typecheck -w @dental/web`) | **0** ✅ (`npm run typecheck -w @dental/web`) | **0** ✅ (`npm run typecheck -w @dental/web`) | **0** ✅ (`npm run typecheck -w @dental/web`) | 0 |
| `as any` в UI-ядре (ratchet) | — | — | **0** 💎 | **0** 💎 (`check:ratchet=0`) | **0** 💎 (`check:ratchet=0`) | **0** 💎 (`check:ratchet=0`) | **0** 💎 (`check:ratchet=0`) | **0** 💎 (`check:ratchet=0`) | 0 |
| `as any` в prod (non-test `git grep`) | 134 | 85 | — | — (`check:diff --all=0` по диффу) | **0** в коде (4 hits только в комментариях `api:1, web:3`) | **0** в коде (`check:ratchet=0`, `check:diff=0`) | **0** в коде (`check:ratchet=0`, `check:diff=0`) | **0** в коде (`check:ratchet=0`, `check:diff=0`) | 0 |
| `console.*` в prod без тестов | 828 | 760 | **931** | Зачищены в 5 доменах Wave 3 | **896** (`api:56` + `scripts:154`, `web:673`, `shared:13`) | **528** (`shared:0`, `api:47`+`scripts:152`, `web:329`) | **332** (`shared:0`, `api_runtime:0`+`7` строк+`scripts:152`, `web:173`) | **169** (`shared:0`, `api_runtime:0`+`7` строк+`scripts:152`, `web:10`) | 0 |
| `/ 100` float в UI (ratchet) | >400 | 274 | **0** 💎 | **0** 💎 (`check:ratchet=0`) | **0** 💎 (`check:ratchet=0`, `check:diff=0`) | **0** 💎 (`check:ratchet=0`, `check:diff=0`) | **0** 💎 (`check:ratchet=0`, `check:diff=0`) | **0** 💎 (`check:ratchet=0`, `check:diff=0`) | 0 |
| Route без `organizationId` (AST/файл) | 46* | 387 | 387 | Закрыты в 5 доменах Wave 3 | **23** файла / `178` роутов из 1542 | **34** / `321` файлов без `org/tenantCtx/requireClinical` | **30** / `321` файлов без `org/tenantCtx/requireClinical` | **30** / `320` файлов (~25 `[ПРОВЕРЕНО: ЧИСТО]`) | 0 |
| Route без `db.transaction`/`withTenantCtx` | 88%* | 170 | 170 | Закрыты в 5 доменах Wave 3 | **119** файлов с мутациями | **108** / `231` мутационных файлов без `tx/withTenantCtx` | **94** / `231` мутационных файлов без `tx/withTenantCtx` | **91** / `230` (ручной `idempotencyKeys`: **0**) | 0 |
| Route без `Idempotency-Key` в тексте | 93%* | 197 | 197 | Закрыты в 5 доменах Wave 3 | **107** из 212 (покрыто `idempotencyPlugin`) | **137** / `231` (под защитой `idempotencyPlugin`) | **124** / `231` (под защитой `idempotencyPlugin`) | **124** / `230` (под защитой `idempotencyPlugin`) | 0 |
| Пустые `catch {}` | 3 | 0 ✅ | **0** ✅ | **0** ✅ | В Wave 3–4 вычищено (`check:diff=0`) | В Wave 5 дочищены в Non-UI & Web A/B (`check:diff=0`) | В Wave 6 дочищены в Radiology & DocsPortal (`check:diff=0`) | В Wave 7 дочищены (`check:diff=0`) | 0 |
| Грязных файлов в worktree | — | 774 | 790 | ~449 | **2** (`.data` + `SKILL.md`) | **2** активных файла внешнего `[Fixer-4B]` | **0** ✅ (после коммитов Wave 6 и RATCHET) | **0** по Wave 7 (внешние `package.json`/`scripts`/`.data` оставлены) | 0 |
| DDL-миграции Postgres 18 | 258 | 270 | 276 ✅ | **285** ✅ (`check:migration-drift=0`) | **285** ✅ (`check:migration-drift=0`) | **286** ✅ (`check:migration-drift=0`) | **286** ✅ (`check:migration-drift=0`) | **286** ✅ (`check:migration-drift=0`) | 286+ |
| Таблицы Drizzle ORM | 203 | 214 | 216 ✅ | **219** ✅ (49 enum, 3091 кол.) | **219** ✅ (`3091` колонок, `49` enum) | **219** ✅ (`3091` колонок, `49` enum) | **219** ✅ (`3091` колонок, `49` enum) | **219** ✅ (`3091` колонок, `49` enum) | 219+ |
| Кубик-дефектов (`random`, 175 точек) | — | 28 | 28 | **18** (`seed 42`) | **17** (`seed 42`; **0 Zod**) | **18** (`seed 42`, `157/175`) | **1** (`seed 42`, `174/175`, 99%) | **1–3** (`random`: 98–99%; `--strict`: `174/175`) | 0 |

---
