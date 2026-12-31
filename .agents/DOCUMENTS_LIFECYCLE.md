# 📄 Outpatient Documents, Legal Forms & PDF Lifecycle

> **Срез синхронизации `2026-12-31` (`HEAD = d1feb2c019`, `DocsSync-Wave36` / `Batch358` — `B342`, `B343`, `B345`, `B350`, `B351`, `B353`, `B354` ✅ поверх `Wave35`):**
> - **✅ `fc020bcff3` (`B342`, `8` ф., `8/8+1/1 mut`) · `be9851db1b` (`B353`, `10` ф., `10/10 mut`) · `df6d6dfc45` (`B350`, `14` ф., `8/8 mut`) · `f0ea8ab442` (`B351`, `32` ф., `8/8 mut`) · `9e8c641025` (`B345`, `23` ф., `11/11 mut`) · `1b33178102` (`B343`, `11` ф., `10/10 mut`) · `3a5b14eec0` (`B354`, `11` ф., `9/9 mut`):** последние `setUTCMonth`/`setMonth` и `5` гарантийных `+180d` (`api`/`web`) → **`0/0`**, CRLF/NUL reject в `publicOrigin.ts`; убраны `DENTE`/`БД`/`...` в паспорте гарантии и HTML (`warrantyCertificateHtml.ts:58` динамическая буква `clinicEmblemLetter`), последние `3` не-демо имени клиники (`web_stomat_nondemo → 38f/45h`); `ConsentScopeMismatchBanner` + `pediatricModal` (`28 → 0`); дебренд `templateGenerators`, `patientTimelineEngine` (`clinicTimezone`) и `patientRelationshipsSchema`.
> - **🟡 Открыто (`Wave36`, `HEAD = d1feb2c019`):** `readCertificateRoutes.ts:90,122-123,208,227` жёсткие `120/24` мес; `pdnComplianceAndLnaService.ts` `setUTCFullYear` (WT `B352`); `warrantyCertificateHtml:58` (добив WT `B355`); `consentsCardStyles.ts:14-15`; `web_stomat_nondemo` (`38f/45h`); `web_ooo_pure_nondemo` (`8f/9h`); `web_g_moskva_nondemo` (`9f/15h`); `api_plus_180` (`1f/1h` `reputationShieldEngine.ts`); `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 19923c1e2f`, `DocsSync-Wave35` / `Batch349` — `B338`, `B335`, `B337`, `B336` ✅ поверх `Wave34` `B326`/`B327`/`B329`):*
> - **✅ `19923c1e2f` (`B338`, `14` ф., `6/6 mut`, `6/6 ×2`, `HEAD`) · `e8d2550b2a` (`B335`, `10` ф., `6/6 mut`) · `0f22bacca3` (`B337`, `11` ф., `8/8 mut`) · `677c6be572` (`B336`, `18` ф., `11/11 mut`):** в `B338` очищены реквизиты и случайные `DENTE`-строки в `11` файлах `portal/patientCabinet/*` (акт, чек, ИДС, план, выписка, рецепты, памятки; `web_stomat_nondemo` `44f/51h → 41f/48h`); `StudioWarrantyPassportTab.tsx:108,473` переведён на `"Реестр гарантий"` (`web_reestr_garantiy → 0/0`) и `addCalendarMonthsInClinicTz`, `TreatmentPlanContractClinicPatientInfo.tsx:114` использует `extractCityFromAddress`; в `consentsCardStyles.ts:44` `var(--radius-full) → 9999px`; в `B336` очищены `consents{Dropdown,PackageBanner,Preview}Styles.ts` и `packages/shared/src/documents/templateVariables/clinicVariables.ts`.
> - **🟡 Открыто (`Wave35`):** `StudioWarrantyPassportTab.tsx:570,600` (`"Гарантийный сертификат качества DENTE"`, `"Зарегистрировать в БД"`) и `warrantyCertificateHtml.ts:54` (`"DENTE • ГАРАНТИЯ"`) — чинит `B350`; `DocumentsWarrantiesSection`/`TreatmentPlanPassportAccordion` + оставшиеся `3` `"Стоматологическая клиника"` — в WT у `B351`; `consentsCardStyles.ts:14-15` (избыточные hex-фолбэки `#d97706`/`#059669` на живых алиасах `--amber`/`--emerald`); `web_stomat_nondemo` (`HEAD 41f/48h`); `web_ooo_pure_nondemo` (`8f/9h`); `web_g_moskva_nondemo` (`HEAD 9f/15h` / `WT 9f/16h`); `api_plus_180` (`HEAD 5f/6h` / `WT 1f/1h`); `warrantyCycleService.ts:545` (`HEAD 1f/1h` / `WT 0/0`); `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 487e12fc01`, `DocsSync-Wave34` / `Batch340` — `B326`, `B327`, `B329` ✅):*
> - **✅ `c6bf69a78e` (`B326`, `13` ф., `12/12 mut`, `6/6 ×2`) · `0048780df1` (`B327`, `11` ф., `8/8 mut`, `4/4 ×2`) · `454a65a697` (`B329`, `7` ф., `14/14 mut`, `56/56 shared`, `@dental/shared` rebuilt):** SSOT `useEffectiveClinicName` (`5f/9h`) подключён к `4` PDF/CSV экспортам (`DoctorPayrollReport`, `ExecutiveAnalyticsStudioModal`, `ExecutiveDashboard`, `PnlActionFooter`); убраны пустые и висячие шапки печати (`RadiologyReferralPreviewPane`, `radiologyReferralPrintTemplate`, `printableRosterSchedule`, `DoctorShiftRosterModal`, `parentMemoPrint`, `DocumentsA4Preview`) с `escapeHtml`; `SelfCheckinSignatureCanvas` переиспользует чернила/A4-экспорт `PublicBudgetSignaturePad` (`#0f1e1b`) + `MutationObserver`, в `PublicConsentSignPage` добавлены `AbortController` и защита от гонок; в `packages/shared/src` очищены `"ООО «Денте Стоматология»"` (`beforeAfterComparator.ts`) и `"ООО Денте Премиум"` (`clinicVariables.ts`) → **`0/0`**, добавлена HTML/URL-очистка `<img>` в `photoPresentationExporter.ts`.
> - **🟡 Открыто (`Wave34`):** `web_stomat_nondemo` = **`HEAD 44f/51h` / `WT 41f/49h`** (all-prod `HEAD 46f/55h` / `WT 43f/53h`); `web_phantom_clinic_pure_nondemo` = `8f/9h`; `web_g_moskva_nondemo` = **`HEAD 10f/16h` / `WT 9f/16h`**; `web_reestr_garantiy` (`HEAD 1f/1h` `StudioWarrantyPassportTab.tsx:108`, `WT 0/0`); `api_plus_180` (`5f/6h`); `warrantyCycleService.ts:545` (`setUTCMonth`); `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 54e0e3bfa2`, `DocsSync-Wave33` — `B315`, `B316`, `B318`, `B319` ✅):*
> - **✅ `54e0e3bfa2` (`B319`, `20` ф., `12/12 mut`, `HEAD`) · `217de19966` (`B316`, `9` ф., `10/10 mut`, `5/5 ×2`) · `a11af6de86` (`B315`, `24` ф., `14/14 mut`, `10/10 ×2`) · `54570ff029` (`B318`, `12` ф., `11/11 mut`):** в `B316` добавлен серверный SSOT `buildConsentShareLegalCopy` (`apps/api/src/routes/consents/hash.ts` + `index.ts`) для всех `15` видов согласий (`GET /api/public/consents/share-info`) и theme-aware `PublicBudgetSignaturePad.tsx` с тёмной перекраской `#0f1e1b` для A4 PDF; в `B319` `labOrderMarkInstalledDb.ts` и `warrantyPassportHandler.ts` переведены на `calculateWarrantyTerms` + `addCalendarMonths*` (убит `setUTCMonth` overflow) и очищены `11` PURE + `2` дочерних рендерера (`OdontogramPrintHeader`, `TreatmentPlanContract*`, `SignatureLegalAndConflicts`, `StudioWarrantyPassportTab`, `PatientMemoPrintModal`, `fastPrintDiaryBuilder`); в `B315` очищены `18` фантомных имён клиник (`consentCatalogData`, `generateEndoCardPrintHtml`, `financialReportPdfExporter`, `PediatricParentMemoModal`, `RadiologyReferralModal`, `cbct*`, `emergencyRescueEngine`, `escPosReceiptBuilder`); в `B318` очищен `ActRequisitesTable.tsx` и восстановлена `ё` в `pkgCPrintsFinancePhantoms6G.test.ts`.
> - **🟡 Открыто (`Wave33`):** `web_phantom_clinic_pure_nondemo` = **`44f/52h` WT** (`all_prod = 46f/56h`); `web_g_moskva_prod` = **`10f/17h`** (вкл. `TreatmentPlanContractClinicPatientInfo.tsx:114`); `StudioWarrantyPassportTab.tsx:108` (`"Реестр гарантий DENTE CRM"`) и `:473` (`+180 * 24h`); `warrantyCycleService.ts:545` (`setUTCMonth`); `api_plus_180_prod` = `5f/6h` (вкл. `warrantyPassportHandler.ts:285`, `createCertificateRoute.ts:170`, `readCertificateRoutes.ts:84,203`); `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 4a9d8c10e8`, `DocsSync-Wave31` — `B294`, `B296`, `B299`, `B308`, `B306`, `B303` ✅):*
> - **✅ `4a9d8c10e8` (`B303`, `17/17 mut`, `4/4 ×2`, `7/7 ×2`, `HEAD`) · `46c152cbf2` (`B306`, `12/12 mut`, `6/6 ×2`) · `1076a0427b` (`B294`, `8/8 mut`, `5/5 ×2`) · `d5bf8b168c` (`B299`, `10/10 mut`, `5/5 ×2`) · `beaeb57f12` (`B296`, `10/10 mut`, `4/4 ×2`) · `52d01520d5` (`B308`, `10/10 mut`, `5/5 ×2`):** в `B303` сняты фантомные названия клиник в `clinicBranches`, `onboardingContracts`, `onboardingV2Routes`, `ClinicBrandingProvider`, `onboardingStore`, `actRequisitesResolver`, `PublicBudgetAcceptedCard`/`PublicBudgetVerificationCard` и убраны висячие разделители в `ActClinicHeader`/`ActClassicAndMinimalHeader`; в `B306` очищены `PublicConsentSignPage.tsx` (фантом + `21` фолбэк) и `dentalLabCatalogData.ts` (`LAB_MATERIAL_ID_ALIASES`, обезличенный `SEED_LAB_ORDERS`, `LAB_FAST_PRESETS`); `documentBrandingStore.ts:108` дефолт `clinicName: ""` + `409 ClinicNameRequired` на завершении онбординга (`onboarding/index.ts:187-203`); `ImplantPassportCard.tsx:151-196` приоритезирует `qrPublicPath`/`qrToken` без фолбэка `"PASSPORT"` и скрывает QR при пустом токене; `DentalLabStudioModal.tsx:74-106` передаёт `cementationProtocol: null` (`@dental/shared`-ready); `PublicWarrantyVerificationPage.tsx` (`AbortController`, `clinicTimezone`, WCAG, склонения) + лимит `5/мин` + `clinicTimezone` в `/api/public/warranty*` (`readCertificateRoutes.ts:260,350,363,411,424`).
> - **🟡 Открыто / Живой скан диска vs `HEAD`:** `"Стоматологическая клиника"` в `apps/web/src` = **`HEAD 78f/100h` → `WT 58f/69h` (`56f/65h` non-demo)**; **сданы, в очереди коммита L1 (`не запушены`):** `B310` (`fb542b3f`: `DentalLabRegistryPanel.tsx` + `DentalLabStudioModal.tsx:205` `clinicTimezone`; Blast-Radius: `useDentalLabStudioState.ts:789` `isOrderOverdue` без TZ), `B311`; в WT `B315`/`B316`; `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 10bb5f43f8`, `DocsSync-Wave30` — `B287`, `B277`, `B284` ✅):*
> - **✅ `9a1664d932` (`B287`, `13` ф., `14/14 mut`, `5/5 ×2`, `84/84` regress) · `671a3904be` (`B277`, `11/11 mut`) · `43d3f6b3d6` (`B284`, `10/10 mut`, `5/5 ×2`, `4-state PNG pending`):** `visitCdaExport.ts` переиспользует `resolveVisitClinicContactInTx`; `warranty/createCertificateRoute.ts` ставит `setWhere` по `patientId` + `throw 409` при конфликте (`ROT-058` safe); обнулены дефолты материала/оттенка/цементации (`labOrderMarkInstalledDb`, `warrantyPassport*`, `readCertificateRoutes`); очищены archive/blacklist бейджи (`PatientArchiveReasonService.ts`); публичный `PublicImplantPassportPage.tsx` (`/implant-passport/<code>`, 152-ФЗ минимум полей, скрыт пустой `clinicDisplayName`).
> - **🟡 В очереди коммита WT / Хвосты `B294` (не в `HEAD`!):** `apps/api/src/routes/onboarding/index.ts:187-198` (`409 ClinicNameRequired` + `batch294OnboardingName6G.test.ts`); проверить `ClinicBrandingProvider.tsx`, `actRequisitesResolver.ts`, `useDoctorPayrollTabData.ts`, `onboardingV2Routes.ts`, `clinicBranches.ts`, `onboardingStore.ts`, `TelephonyDrawerSomaticAlerts.tsx`, `IncomingCallQuickBookingSection.tsx`, `ActClinicHeader.tsx`, `ActClassicAndMinimalHeader.tsx`. Живой `"Стоматологическая клиника"` в `apps/web/src` non-demo = **`81f/103h`** (`allprod 83f/107h`); `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = a8ac398881`, `DocsSync-Wave29` — `B270`, `B272`, `B273`, `B278`, `B286` ✅):*
> - **✅ `1e67f145aa` (`B270`, `10/10 mut`, `7/7 ×2`, `@dental/shared` rebuilt) · `af2096b913` (`B272`, `6/6 mut`, `31/31 ×2`) · `26de0f58d0` (`B273`, `10/10 mut`, `101/101` regress) · `bc1dc2168e` (`B278`, `15/15 mut`) · `8cf8ca06fd` (`B286`, `10/10 mut`):** Layer-0 клиники/лабораторные паспорта (`labWarrantyAndA4Formatter`), маркетинг-согласия (nested `operatorLegalName`, без двойного `escapeHtml`), `409 ClinicNameRequired` на пробельное имя; починены `prescriptions`, `waveMedLegalShield` (`null laboratoryName`), `patientArchiveReasons323Fz` (`withTxLocalRlsTesterRole`), `patientCardBody` (явный `doctorId: null`); детерминированный активный врач и филиал визита в `egiszRoutes`, `setWhere patientId` + `409` в `createCertificateRoute`; очистка `9` web-файлов и 3-hop печати прайса; `brand?.trim()` в `ImplantPassportCard`.
> - **🟡 Открыто (`Wave29`):** `PatientArchiveReasonService.ts:648,650,651` (эмодзи/ALL CAPS); `"Стоматологическая клиника"` в `apps/web/src` прод (`85f/110h`, `83f/106h` non-demo); `telegramCareRequestsAndCallbacks.ts:165,205` (`actorUserId: null`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 5f988ce2e8`, `DocsSync-Wave28` — `B259`, `B264`, `B267`, `B255` ✅):*
> - **✅ `139cd206f3` (`B259`, `8/8 mut`, `6/6 ×2`, `67/67` regress) · `585c54076b` (`B264`, `10/10 mut`, `7/7 ×2`) · `bf9112e506` (`B267`, `9/9 mut`, `4/4 ×2`) · `78fd9f8ca0` (`B255`, `9/9 mut`, `3/3 ×2`):** **`"Стоматологическая клиника"`/`"ООО Стоматология"` в прод `apps/api/src/` вне demo/login-демо → `0/0`** (`409 ClinicNameRequired` в согласиях, допсоглашении, гарантийном паспорте, ДМС, 1С, YML/ProDoctorov/booking; `""` в public QR); сняты `043/у` и эмодзи в `patientArchiveReasonsAndBlacklistsQuery.ts` и `patientMergeExecutor.ts:363` (+ рекурсивное сжатие `D→B→A→C`); `ndflTaxService.ts` переведён на `toStrictSafeKopecks`/`kopecksFromStrictNumber`.
> - **🟡 Открыто (`Wave28`):** `PatientArchiveReasonService.ts:648,650,651` (`"⛔ ЧЕРНЫЙ СПИСОК (Запрет записи)"` / `"⛔ АРХИВ (Запись заблокирована)"` / `"📁 АРХИВ"`); `"Стоматологическая клиника"` в прод `apps/web/src/` (`90` ф. / `116` хитов вне тестов/демо); `treatmentPlan/*` `actorUserId` (`WT`/`B276–B278`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 5d0b5266e8`, `DocsSync-Wave27` — `B257`, `B256`, `B258` ✅):*
> - **✅ `5d0b5266e8` (`B257`, `4` ф., `10/10 mut KILLED`, `7/7 ×2`, `warrantyRoutes 8/8`, `HEAD`) · `703e02fd68` (`B256`, `10/10 mut KILLED`, `4/4 ×2`):** `warranty/createCertificateRoute.ts` (BOLA pre-check `patients`+`visits` через `throw WarrantyReferenceNotFoundError` + constraint-scoped `23503`), `prescriptions/prescriptionNumberHelper.ts` (удалён случайный `users LIMIT 1`, требуется активный `isMedicalWorker` + `evaluateClinicalAccess`), `reclamationRoutes.ts:209-225` (явный `doctorId: null` сохраняется как `null`), `PatientArchiveReasonService` (`0` `043/у`).
> - **🟡 Открыто (`Wave27`):** `patientMergeModules/patientMergeExecutor.ts:363-364` (`043/у` в `legalBasis`) и `patientArchiveReasonsAndBlacklistsQuery.ts:192` (`043/у` + UI через `emergencyBookingCheck.ts`, в работе `B267`), `warranty/createCertificateRoute.ts:260` (`onConflictDoUpdate` с другим `patientId`), pre-existing сбои тестов: `prescriptions.test.ts` (`7/9`, регистратор на слоте `DOCTOR_ID` → честно `404 DoctorNotFound`), `waveMedLegalShieldPepConsentsAndWarranties.test.ts:705` (устаревший ассерт `"CAD/CAM"`), `patientCardBody.test.ts:251,253,256`.
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 09ee664131`, `DocsSync-Wave25` — `B244`, `B248`, `B241`, `B249`, `B247` ✅):**
> - **✅ `09ee664131` (`B247`, `12/12 mut`, `4/4 ×2`, `waveL4L6 7/7`, `HEAD`) · `63edbdbbee` (`B249`, `5/5 mut`, `54/54 ×2`) · `7f1cad8f96` (`B244`, `9/9 mut`, `8/8 ×2`) · `31b650ce08` (`B241`, `8/8 mut`):** в `egiszRoutes.ts`/`outboxRowFormatter.ts` случайный `users LIMIT 1` заменён на `resolveEgiszDoctorIdInTx` (`409 DoctorRequired/ClinicNameRequired`), очищены VKK-фантомы клиники/докладчика/`(FDI)` (`vkkProtocolBuilderService.ts`); `prescriptions.test.ts` и `warrantyRoutes.test.ts` переведены на `issueStaffSession` + `FORCE RLS`; `DentePrintHeader.tsx:2,78,84` переведён на SSOT `sanitizePrintImageUrl` (устранён double-escape `&amp;amp;`); `clinicTimeZone` проброшен в печатный фискальный QR Tag `1196` (`kktReceiptPrinter.ts:231,336,393`, `receiptKktSender.ts:63-64`).
> - **🟡 Открыто (`B252`/`B255`/`B257`/`B259` в работе + хвосты `B248`/`B247`):** **`B259`** (`13` прод-файлов `"Стоматологическая клиника"`, топ-6: `consents/hash.ts:67`, `generateInvoiceHandler.ts:165-166`, `warrantyPassportHandler.ts:296`, `dmsClaimsRegistryHelpers.ts:258`, `enterpriseData1cPgRepo.ts:201`, `implantPassportQueryAndClaimRepo.ts:311`, плюс `2` login handler'а — `15` вне тестов/демо); `egiszRoutes.ts:226-233,468`; `warranty/createCertificateRoute.ts:150-227` (`B257`), `prescriptions/prescriptionNumberHelper.ts:74-75` (`B257`); diff-план объединения `sanitizeClinicLogoUrl` (`packages/shared/src/utils/strings.ts:83`) с `sanitizePrintImageUrl` (`B252`); `ndflTaxService.ts:581..1169` (`B255`); `PatientArchiveReasonService.ts:129,140,426,483,737`, `patientArchiveReasonsAndBlacklistsQuery.ts:192`, `patientMergeExecutor.ts:354,364` (`043/у`/`834н`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 52dafa8885`, `DocsSync-Wave24` — `B230`, `B234`, `B237` `aac167613b` ✅):*
> - **✅ `9b4f0bf956` (`B230`, `9/9 mut`, `5/5 ×2`, `34/34 regress`) · `3a43653ced` (`B234`, `17` ф., `10/10 mut`, `7/7 ×2`, `@dental/shared` rebuilt) · `aac167613b` (`B237`, `6/6 mut`, `waveL4L6 7/7 PASS`):** в `pdnComplianceAndLnaService.ts` убраны фантомы `"Руководитель клиники"`/`"Стоматологическая клиника"` (`409 PdnClinicNameRequired`, `dpo_full_name: null`); единый SSOT `sanitizePrintImageUrl` (`htmlSanitizer.ts` → `strings.ts` → `index.ts`), санитизация `printableHtmlTemplate` (`beforeImageUrl`/`afterImageUrl`) и `DentePrintEngine.ts:597` (`sanitizeClinicLogoUrl`), `filmstripTypes.ts` + `useImagingExport.ts` на `clinicTimezone`; `outboxRowSender.ts:100-188` — `!policyResult.allowed` (`skipped_patient_opt_out`) вынесена выше `SignedDiaryRequired`.
> - **🟡 Открыто (`B234`/`B237` хвосты):** **`25` файлов** в `apps/api/src` с фантомом `"Стоматологическая клиника"` (вкл. `apps/api/src/services/medlegal/vkkProtocolBuilderService.ts:571` и `:152` `"Лечащий врач (докладчик без права голоса)"`, `consents/hash.ts:67`, `egiszRoutes.ts:465`, `outboxRowFormatter.ts:154`, `generateInvoiceHandler.ts:165`, `financialPnl.ts:583`, `warrantyPassportHandler.ts:296`, `yandexMedicineYmlFeed.ts:173`, `prodoctorovSlotsSync.ts:257`, `publicBookingMutations.ts`); `apps/api/src/db/settings/clinicProfileQueries.ts` допускает пустое `name` при создании клиники (позже ловит `409 PdnClinicNameRequired`); `NON_DIARY_OUTBOX_DOC_TYPES` (`"1151156"`) при `egisz_opt_out` тоже уходит в `skipped_patient_opt_out`; `DentePrintHeader.tsx:124-126` (`<img src={resolvedLogo} />` мимо `sanitizeClinicLogoUrl`); `packages/shared/src/utils/strings.ts:87` (`sanitizeClinicLogoUrl` дублирует regex без base64url `_-`); `packages/shared/dist` в `.gitignore`.
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 1f9a74d5df`, `DocsSync-Wave23` — `B216`, `B220`, `B224`, `B213` ✅):*
> - **✅ `3d630a8d9b` (`B216`, `12/12 mut`, `FORCE RLS 5/5 ×2`):** сняты фантомные фолбэки клиники и руководителя в `taxDeductionXmlBuilder` (`409` при пустом юрлице), `3` клона кода вычета сведены на `normalizeTaxDeductionCode`.
> - **✅ `240b5891a9` (`B220`, `9/9 mut`, `29/29 PASS`) · `7e1590c177` (`B224`, `12/12 mut`, `64/64 PASS`) · `bf768ff0d6` (`B213`, `11/11 mut`):** `/decomposer` `pdfEmbeddedImageExtractor.ts` (`1255L → 32L` + `4` DAG, фикс `/Encrypt`, DoS-бюджет); XSS-санитизация `imagingPrintTemplate.ts` без фантомного заголовка клиники + `clinicTimezone` в `ScanHistoryRow`/`DicomViewerModal`; календарная валидность `DD.MM.YYYY`.
> - **🟡 В работе `WT` (`B230`, НЕ в `HEAD`!):** `pdnComplianceAndLnaService.ts` (`409 PdnClinicNameRequired`, `dpoLabel ?? "не указан"` вместо `"Руководитель клиники"` / `"Стоматологическая клиника"`), `FiscalReceiptFactory.ts:493`; открыт тест `waveL4L6TaxEgiszMdlpAndPdnVkk.test.ts:1326` (`L5.1` EGISZ opt-out retry).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 59f8aefa34`, `DocsSync-Wave22` — `B207` + `B204` + `B193` + `B189` + `B199` + `B196` ✅):*
> - **✅ `59f8aefa34` (`B207`, `10/10 mut`, `shared rebuilt`, `FORCE RLS 3/3 ×2`) · `1fe619fd4d` (`B193`, `10/10 mut`, `FORCE RLS 3/3 ×2`) · `fdd70630ba` (`B204`, `7/7 mut`, `FORCE RLS 3/3 ×2`):** не-семейный `ndflTaxService.ts` и семейный `familyFnsTaxService.ts` читают `payment_fiscal_line_allocations` (код `2`, дедуп возвратов, `normalizeTaxDeductionCode`/`bigIntKopecksToSafeNumber`); убраны фантомные org/signatory фолбэки `portalTaxCertRoutes.ts`. *Хвост `B212`:* `taxDeductionXmlBuilder.pure.ts:44-51`.
> - **✅ `1764d1b833` (`B189`, `10/10 mut`, `8/8 ×2`) · `3f71e01f04` (`B199`, `8/8 mut`) · `908614c0da` (`B196`, `8/8 mut`):** `06-print-a4.css` teal `#0f766e` без `!important`, очищены гарантийные фантомы (`useWarrantyCertificateBuild.ts`, `useWarrantyRemediationState.ts`, `useWarrantyPassportState.ts`), `rot037:675`; `12` ф. `visit/` на `effectiveClinicTimezone`; `DeliveryQueueList.tsx` `line-clamp-2`.
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 05c5c04813`, `DocsSync-Wave20` — `B181` + `B174` + `B177` + `B184` + `B188` + `B190` ✅):**
> - **✅ `05c5c04813` (`Batch188`, `9/9 mut`, `81/81 regress`):** `PatientMemoPrintModal` и `VisitSummaryModalContent` переведены на `effectiveClinicTimezone` SSOT (`activeBranch > profile > draft`).
> - **✅ `d3ecc3352a` (`Batch190`, `10/10 mut`, `54/54 PASS`):** сняты последние `10` CSS self-ref (`0/1136` во всём CSS) в `apps/web/src/components/documents/styles/fastPrint/fastPrintPart01..03.css` + `fastPrintPart04.css:22` (`--paper-canvas`). *В работе `B198`:* legacy `--line`/`--muted`/`--paper-soft` фолбэки в `fastPrintPart01..04.css`.
> - **✅ `734960a86f` (`Batch181`, `16/16 mut`):** сняты легаси header-схемы `organizationid` в `prescriptions.ts:41` и `egisz/n3HealthRoutes.ts` (`0` left в `apps/api/src/routes`).
> - **✅ `e296cd9f06` (`Batch174`, `12/12 mut`, `4/4 ×2`):** сброшены `6` семантических `-fg` токенов (`--ok-fg`, `--warn-fg`, `--bad-fg`, `--info-fg`, `--primary-text`, `--teal-text`) в `apps/web/src/styles/layers/06-print-a4.css` (экран A4 и `@media print`, WCAG AA/AAA); `prescriptionCoreBehaviors.test.ts:135` обновлён `20 → 19` (`+solcoseryl` негатив); очищены фантомные заглушки гарантий + схлопывание пустых строк (`warrantyCertificateHtml.ts`, `warrantyPatientMemo.ts`, `warrantyRemediationActHtml.ts`, `useWarrantyCertificateBuild.ts`, `useWarrantyRemediationState.ts`).
> - **✅ `f58e6f3176` (`Batch177`, `9/9 mut`):** `#0f766e` в `packages/shared/src/clinical/informedConsentEngine.ts`, `packages/shared/src/crypto/visualSignatureStamp.ts`, `packages/shared/src/photoProtocol/photoPresentationExporter.ts`.
> - **🟡 В работе:** **`B189`** (`06-print-a4.css:992` `.patient-finance-card-value` `#0d9488`, `warranty/warrantyPassport/hooks/useWarrantyRemediationState.ts:116`, `useWarrantyPassportState.ts:89-90`, `useWarrantyCertificateBuild.ts:49`, `rot037Uuidv7ShortCodeRegression.test.tsx:675`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 6258a17a4e`, `DocsSync-Wave19` — `B169/161/162/164/173` + `Wave18`):*
> - **✅ `b35fa0e63c` (`Batch169`, `14/15 mut`, `@dental/shared` rebuilt):** P0 ст. 219 НК РФ — исключены немедицинские розничные товары из КНД 1151156 (`familyFnsTaxService.ts`, `BIGINT`-пропорция смешанных чеков, `ё`/граница слова «нить» в `serviceCodeClassifier.ts`, `taxPaymentSnapshot.ts`).
> - **✅ `7ba8ae2a6f` (`Batch173`, `9/9 mut`) · `e3f052b40c` (`Batch162`, `11/11 mut`) · `aae88d40d7` (`Batch161`, `14/14 mut`) · `723b98ba47` (`Batch164`, `12/12 mut`):** штампы ЭП переведены на `#0f766e` (`5.23:1`, `apps/api/src` non-test `#0d9488 = 0`, `#64748b` `4.55:1`); очищены `7` фантомных названий клиник в Rx/warranty/presentation; `ReceiptPrintPayments` защищён `print:text-emerald-800`; `useConsentContextBuilder` и `VisitSummaryModal` переведены на `effectiveClinicTimezone` SSOT.
> - **🟡 Открытые хвосты (`Wave19`):** `apps/web/src/styles/layers/06-print-a4.css` (сброс `--ok-fg`/`--warn-fg`/`--bad-fg`/`--info-fg`/`--primary-text`/`--teal-text` в `@media print` → `B174` в работе); `apps/web/src/components/prescriptions/__tests__/prescriptionCoreBehaviors.test.ts:135` (`20→19`, `B174` в работе); `PatientMemoPrintModal.tsx:77,80-83` (inline-TZ + `"Стоматологическая клиника"`); `VisitSummaryModalContent.tsx:436-438` (inline-TZ).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = ce3ffb7ec8`, `DocsSync-Wave18`)*
> - **✅ `9664dea5df` (`Batch152`, `17` ф., `10/10 mut`, `paidContractEngine 31/31 ×2`) · `2d997337c6` (`Batch160`, `11/11 mut`, `FORCE RLS`) · `8dd0eef119` (`Batch158`, `12/12 mut`) · `526d63a243` (`Batch157`, `11/11 mut`):** сквозной `organizationId` для двойного demo-lock в `PaidServiceContractForm` / `usePaidContractStore` / `primaryVisitPackageGenerator` / `FinancialDocumentForms`, `referenceDate` в `buildTaxCertificateHtml`; `POST /api/egisz/outbox/:outboxId/retry` → `EgiszAuditLogDrawer.tsx`; матрица 152-ФЗ на вложениях (`ACTIVE_PATIENT_DOC_OPS_ROLES`, `isNull(visitId)`, `owner_non_medical` на `POST /visits/:id/attachments`); `exportReconciliationProtocol.ts` → `_______________`. *Открыты (`B173`):* `frozenPdfService.ts:231-232`, `signingEngine.ts:62-63` (`#0d9488`), `apps/api/src/routes/egisz/outbox/outboxActionHandlers.ts:13,22` (`organizationid` header).
> - **Предыдущий срез (`HEAD = origin/main = 567f3a5026`, `DocsSync-Wave17`):**
> - **✅ `17587c5918` (`Batch154`, `16` ф., `14/14 mut`, `7/7 ×2`) · `e27b8ce04e` (`Batch153`, `13/13 mut`) · `567f3a5026` (`Batch156`, `7/7 mut`):** честный `"БЛАНК-________"` в `blankPrintActions.ts`, удалён клон `warrantyIdUtils.ts` `generateUuidV7`, **`7` мест `Math.random()`/`randomUUID` → RFC 9562 UUIDv7** (LAN HTTP safe), обновлён `legalDocumentsInquisition.test.ts:43`; печатный A4 `dentalLabWorkflowExport.ts` сохранён на AAA `#115e59` + `documentsStudio.css`; `EgiszBlankPermissionsWidget.tsx` переведён на `useEffectiveClinicTimezone()`. *Новые хвосты:* `PrescriptionPrintSheet.tsx:79` (`"Стоматологическая клиника"`), `warrantyRemediation.ts:71` (`"ООО «Стоматологическая клиника ДЕНТЕ»"`), `usePresentationState.ts:70` (`'Стоматологическая клиника'`), `canonicalDocumentsModalsAndSections.test.tsx:82,130`, `sterilizationBatchingAndErgonomicsInquisitor.test.ts:108,133`.
> - **✅ `2b816665fa` (`Batch140`, `13` ф., `+959/-82`, `11/11 mut`) · `9b038bc201` (`Batch141`, `14` ф., `17/17 mut`) · `70482698e3` (`Batch138`, `83` ф., `10/10 mut`):** двойной demo-lock + пустой `contractNumber` в `contractDefaultParties.ts:15-21`, `contractDefaultFactory.ts`, `contractHtmlGenerator.ts`, `contractTextGenerator.ts`, очищены `6` брендов в `defaultClinicalSnippets.ts` (**`packages/shared/dist` пересобран!**); в `informedConsent.css:20` убран fg `var(--teal)` → `var(--teal-text)` (кандидат 2FP у `B147`); `effectiveClinicTimezone` в `DocumentsStudioModal`, `FastClinicalPrintEngine`, `OrthodonticPatientCardForm`, `RadiationDoseSheetForm`, `useMinorConsentState`, `usePaidContractStore`, `useDocumentStudioSignAndIssue`, `useDocumentsStudioModel`, `useSickLeaveFormState`, `DocumentsA4Preview`, `EgiszJournalTab`, `TreatmentPlanContractPrint`, `MedLegal*` + UTC `consentConfirmedAt`. **Хвосты `B140`/`B138`:** `paidContractEngine.test.ts:115,197` + `usePaidContractStore.ts:80` / `primaryVisitPackageGenerator.ts:18` без `organizationId` (**`B152`**), `2` демо-источника (`contractDefaultParties.ts` vs `demoClinicLegalRequisites.ts`), `FamilyWalletTaxSection.tsx:89,452` (`B152`).
> - **✅ `598a3b7a06` (`Batch137`, `21` ф., `8/8 mut`, `51/51 ×2`):** `RadiologyReferralPreviewPane.tsx:75` QR (`w-16 h-16 p-2 data-preserve-white="true"` quiet zone), **`"1 142"` = `0`**.
> - **✅ `22aa05ea11` (`Batch134`, `17` ф., `9/10 mut`, `2× PASS`) · `1590511011` (`Batch135`, `26` ф., `8/8 mut`):** в **`EgiszAuditLogDrawer.tsx`** выжжены `DEMO_AUDIT_LOGS` (`4` фантомных пациента + `2` врача + `3` `РЭМД-77-2026-*`, **`0` хитов** в `apps/`, честный empty state), **`PediatricBraveryDiplomaPreview.tsx:306`** (`"Этим дипломом награждается"`), **`PediatricResorptionTimeline.tsx:125`**; в `B135` добавлен `effectiveClinicTimezone.ts` (`useSyncExternalStore`, `24` ф.). **Хвосты (`B146`):** `EgiszAuditLogDrawer.tsx:212` («Повторить отправку» шлёт только тост `:211`), `EgiszBlankPermissionsWidget.tsx` не грузит `/api/egisz/outbox` (`0` хитов в `components/integrations/`), `EgiszModulesIntegration.test.ts:84`.
> - **✅ `642519b37e` (`Batch131`, `17/17 mut`):** `clinicTimezone` в `packages/shared/src/cda/c14n.ts` и `*.example` в `representativeVariables.ts` (`batch131OfflineBatchAndC14nTz6G.test.ts`).
> - **✅ `3ee9104156` (`B128`) + `f52be7b399` (`B129`) + `f4616c0bbf` (`B123`):** A4 `#0f766e`, QR `data-preserve-white`, убран фейковый placeholder Смирнова; **хвосты:** старые имена файлов `DoctorForm043TemplatesSection.tsx`/`DoctorPrescriptions107*` (`B130`, `0` шифров в UI).
> - **✅ `5ee9cbadc1` (`Batch121`, `10` ф., `10/10 mut`) + `5c14a5b05f` (`Batch115`, `11/11 mut`):** `escapeHtml` и честные пустые плейсхолдеры в ДМС-актах (`dmsBilateralActPrintable.ts`, `registryActBuilder.ts`, `registryHtmlBuilder.ts`), очищен `DEFAULT_CLINIC_PROFILE` (`dmsInsurersCatalog.ts:229-236`); `fastPrintPart06.css:56` (`#0f766e`).
> - **✅ `b9877fc08e` (`B99`) + `b5b8e8634e` (`B103`) + `9664fc8c80` (`B106`) + `c9a26f6607` (`B108`) + `216b985d79` (`B113`):** A4 print `#0f766e` (`warranty`, `ServiceReceipt`/`CashReceiptA4`), `clinicTimezone` в согласиях, убраны примеры «Арбат» из `representativeVariables.ts` и `messageTemplates.ts`.
> - **Открытые хвосты документов:** прочие `exampleValue` в `representativeVariables.ts`; `apps/web/src/components/documents/paidContract/contractDefaultParties.ts:68-69,88` (`Arbat` за `isDemo`).
> - **✅ `a608a51b95` (`Batch85`, `76` ф., `+854/-261`, `12/12 mut`):** `documents/**` + `surgery/**` + `DentePatientLocaleQuickSwitcher` — `0` fg/tint/dark-slate, тема `oled`, `-7 !important`, сохранён A4 чёрный-на-белом, `Плетёный`. *Уточнено:* `surgicalOperationProtocol/css.ts` использует `#0f766e` (не `#0d9488`).
> - **✅ `8ad597dfd3` (`Batch91`, `40` ф., `12/12 mut`):** снят дефолт `volumeMl ?? 1.7` (`soapDiaryRenderer.ts`) и фейк-дефолты `clinicalProtocolTool.ts`, дебренд `cadespluginFacade` / `patientTimelineEngine` / `exocadProjectGenerator` (`DENTE` non-comment в `packages/shared/src`: `33 → 18` ф.).
> - **✅ `5588bf7d75` (`Batch83`, `36` ф., `8/8 mut`):** в `apps/api/src/ai/clinicalNotes/soapDiaryRenderer.ts` фантомные фолбэки заменены на `"—"`.
> - **✅ `6fc1b8c8f4` (`Batch80`, `15` ф., `8/8 mut`):** `generateCareMemo` и `patientCareInstructionsEngine.ts` очищены от `dente.ru` QR-фолбэка, `7` локалей напоминаний дебрендированы.
> - **✅ `5b984f34a8` (`Batch74`, `38` ф., `8/8 mut`):** атомарная `ё` в `OrthodonticPatientCardForm.tsx` и фикс `17` `cabinetStyles/*.css`.
> - **Открытые хвосты:** `apps/web/src/tests/knowledgeBaseHub.test.ts` (`--accept-test-removal`); `scripts/check-staged-safety.mjs:449` (фильтр `soap` в `ANTI_BLIND_DEV_JARGON` даёт ложный триггер на имя TS-параметра `soap` вне UI); **`DENTE` в `packages/shared/src` = `33` брендированных файла** (`45` non-comment, `257` raw → `B91 ⏳`).
>
> **Предыдущий срез синхронизации `2026-12-30` (`HEAD = d360033497`):**
> - **✅ `259ffabdfa` (`Batch54`, `8` ф., `67/67 ×2`, `7/7 mut`):** `apps/web/src/components/endo/studioModules/generateEndoCardPrintHtml.ts` переведён на `clinicTimezone` (предыдущий хвост `:22` закрыт!).
> - **✅ `a6c9b0805d` (`Batch51`, `14` ф., `127/127 ×2`, `12/12 mut`):** проброс `clinicTimezone` в печать/календарь/ЗТЛ (`BookingCalendarExport`, `BookingConfirmationDetails/View`, `DentalLabReadyInClinicModal`, `useLabOrdersModals`).
> - **Открытые CSS-хвосты документов (`2026-12-30`):** `apps/web/src/styles/dente-redesign.css:20,40-43` (`!important` на `.compact-top-button` и `.document-payload-collapsed-content` в `layer(legacy)` перебивает `layer(overrides)` `apps/web/src/styles/modules/dente/documents.css:2,10,17-24,27-32`); `apps/web/src/styles/documentStyles/documentsPayloadCard.css:53-60` (тёмный оверрайд `var(--teal-text)`).
>
> **Предыдущий срез синхронизации `2026-12-30` (`HEAD = 6b78c07c4b`):**
> - **✅ `a432ef77be` (`Batch41`) + `6b78c07c4b` (`Batch50`) — печатный HTML WCAG AA (`#115e59`):** добавлен `:root { --primary: #115e59; }` в `apps/web/src/components/lab/dentalLabWorkflowExport.ts:66` (`a432ef77be`) и в `apps/web/src/components/endo/studioModules/generateEndoCardPrintHtml.ts:52,56,74` (`6b78c07c4b`). **Хвост `clinicTimezone`:** `generateEndoCardPrintHtml.ts:22` всё ещё вызывает `new Date().toLocaleDateString("ru-RU", ...)` без `clinicTimezone`.
> - **✅ `f6add7b72f` (`Batch43`):** контракт `POST /api/orthodontics/:patientId/aligners/issue-set` (`apps/api/src/routes/orthodontics/alignerRoutes.ts:63`) больше не подставляет дефолты `2/30/1/14/24` и пробрасывает `clinicTimezone` (`96/96 ×2`, `10/10 mut`).
> - **✅ `f74319b59c` (`Batch42`):** SSOT RFC 5545 ICS + `clinicTimezone` (`BookingCalendarExport.tsx`, `patientCabinetAppointments.ts`, `AppointmentsTab.tsx`, `OverviewCalendarButtons.tsx`). **Остаток:** `patientCareInstructionsEngine.ts:292,299,304` (`https://dente.ru/m/` и `https://dente.ru/memo/`).
>
> **Предыдущий срез синхронизации `2026-12-29 19:41Z` (`HEAD = da0bf17d77`):**
> - **✅ `cc96b2a667` (`Batch13`):** снят дубль «Закрыть» (`DocumentAuditFactsModal.tsx` / `DocumentAuditModalFooter.tsx`), `44px` кнопки дублей (`PatientPotentialDuplicatesList.tsx`), `"АКТИВЕН"` (`PatientAnonymousIntakeCard.tsx`).
> - **✅ `bcf2b9c2fb` (`Batch14`):** сохранён полный хеш УКЭП, дебренд `leads/`+`recalls/`, `sanitizeTelHref` (`ChairsidePatientQuickBar.tsx:79`). *Остаток:* `usePatientWhatsappSend.ts:36` (`"клиника DENTE"`), `@dente.clinic` в `bookingCalendarExportUtils.ts:34`, `publicBookingCalendarUtils.ts:44`, `patientPortalEngine.ts:167`.
> - **✅ `e9d660dc35` (`Batch17`):** убран `crypto.randomUUID()` fallback в `remdApiSubmissions.ts` + `useClinicalSemdState.ts`.
> - **✅ `ee29313814` (`Batch19`):** исправлены `2` опечатки `"несъемн"` (`consentTemplates.ts`, `protocolsTryInAndTemp.ts`; остаток `129` строк прод-кода в `apps/{api,web}/src` + `packages/shared/src`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 65e7bb526b`, Batch 11: `263b1bab8b` + `d8d979a522` + `c0522137a6` + `65e7bb526b` + Batch 10):**
> - **✅ `65e7bb526b` (`ROT-037` + `ROT-044` в документах/портале/ЗТЛ/гарантиях):** SSOT `formatLabOrderCode` + `formatShortEntityCode` в `27` web-файлах (`CatalogPrimaryModals`, `useTaxPaymentsMapper`, `useDocumentsStudioModel`, `MobileDocumentMiniBlankCard`, `DocumentAuditClinicalLinksSection`, `useUkepSigningEngine`, `documentsTaxCertificate`, `patientCabinetMapper`, `useWarrantyCertificateBuild`, `useWarrantyPassportState`, `lab/*`, `LabOrderCardItem`, `useOrthopedicsChairsideActions`, `RadiologyModule`); фикс `"EYJVCM"` на HMAC-SHA256 в `labBarcodeQr.ts:113-126` (plain-токены и `DDL 0316` QR сохранены `[ПРОВЕРЕНО: ЧИСТО]`); `106/106 ×2, 6/6 mut` (осталось `9` хитов `ROT-037` в `apps/web/src`, в работе `00f73c4c`).
> - **✅ `d8d979a522` (СЭМД, пустые процедуры, чистка `043/у` в пресете, выровнены тест-сьюты):**
>   * **`useClinicalSemdState.ts`:** `selectedTooth` переведён с `46` на `null`, добавлен `createEmptySemdProcedure` (убран хардкод `"B01.065.001"`), неполные процедуры СЭМД помечаются в `clinicalPreflightClinicalSig.ts` / `EgiszXmlPreviewTab.tsx`.
>   * **`packages/shared/src/legal/clinicalPresets/anesthesiaAndGeneralConsents.ts:140`:** убран `043/у` → `"бумажной медицинской карты приёма"`.
>   * **Тесты документов:** `documentsSSOTSuite.test.tsx`, `documentsStudioSSOT.test.tsx`, `hardcodedYearsAndFakeInnRegression.test.tsx` выровнены (в `d8d979a522` — `7 suites ×2, 5/5 mut`).
> - **✅ `263b1bab8b` + `c0522137a6` (убраны фантомные актёры, реальное имя клиники в детском дипломе):** `templateRenderAndPreviewRoutes.ts`, `archiveAndPdfRenderer.ts`, `pediatricDiplomaRoutes.ts` (имя орг. из БД в `c0522137a6`), `outboxRowMapper.ts`, `JournalRecordsTable.tsx`, `JournalTableRow.tsx` (`phantomActorsEgiszFinanceEmergencyConsents6G.test.ts`, `documentsUkepSigning.test.ts`, `helium175AuditFixes.test.ts`, `pediatricRoutes.test.ts`).
> - **🟡 Открытые остатки (проверено на диске `2026-12-29`):**
>   * **Read-only аудит `043/у` в шаблонах/пресетах:** `packages/shared/src/legal/clinicalConsents/specializedAndRefusalConsents.ts:384` (`"Амбулаторная карта 043/у"`), `:547` (`"Приказ МЗ РФ № 834н / 043/у"`).
>   * **`EgiszRemdHubModal`:** `handleAddDiagnosis`, `handleAddProcedure`, `setSelectedTooth` объявлены в `useClinicalSemdState.ts:95,129,131` и прокинуты в `useEgiszRemdState.ts:186,191,193`, но не используются в UI (`EgiszRemdHubModal.tsx` — нет редактора СЭМД).
>   * **`#egisz-certificates`:** отсутствует в `resolveStudioOverlay` (`apps/web/src/router/routeResolver.ts:625-700`) и `WorkspaceOverlayStudio` (`packages/shared/src/navigation/workspaceRoutes.ts:25-138`), **`0` UI-кнопок открытия** (но смонтирован в `renderDocumentsAndSystemSurface.tsx:76,284`, `routeResolver.ts:931`, `modalOrchestratorStore.ts:306`) — в работе `1faa7510`!
>   * **`outboxRowMapper.ts:340-342`:** фантомы `id: ... || "patient"` и `birthDate: ... || "1990-01-01"` (в работе `ac0df818`!); `remdApiSubmissions.ts` (файл находится в `apps/web/src/components/egisz/packageSender/remdApiSubmissions.ts`, строка `:47` на диске — `docTypeNsiCode`, `"patient"` в `:47` не обнаружен — сверить!).
>   * **`ImplantPassportCard.tsx:186,189` + `OrthopedicPassportA4Modal.tsx:41` + `postOpEmergencyWizard.ts:184`:** `phantom-actor-fallback: 4 > 2` (роняет `scripts/tests/quality-ratchet.test.mjs:360`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 2da1607bd0`, Batch 10: `478619d26f` + `bdce8fc346` + `b1f49443f6` + `ed6573c577` + `7fe9bc791b`):**
> - **✅ `bdce8fc346` + `ed6573c577`:** **`СанПиН 2.6.1.1192-03` = `0` прод-хитов** (отменён `01.09.2025` → **`СанПиН 2.6.4115-25`**, `Приложение № 11` вместо № 4, `НРБ-99/2009` действует!; мигрированы `2` движка в `bdce8fc346` + `25` файлов в `ed6573c577`, снят `Vatech`/`Planmeca` fallback, замещён `K02.1` в `useClinicalSemdState.ts`, `printExtractTemplate.ts` и `MedicalRecordExtractDrawer.tsx`).
> - **✅ `478619d26f` + `bdce8fc346`:** убраны `043/у` и `стоматологического больного` из `8` радиологических движков + `patientTimelineEngine.ts` + бренд `Dente` в `planningReport.ts` (`271/271 ×2`).
> - **✅ `b1f49443f6` + `7fe9bc791b`:** снят фантом `"Врач-стоматолог"` в ИДС/памятке/выписке/PDF/Outbox (`PatientMemoPrintModal`, `VisitSummaryModal`, `ConsentItemRow`, `useConsentActions`, `useConsentAddendumActions`, `useConsentBackendSync`, `patientMemosAndPhoto`, `archiveAndPdfRenderer`, `outboxRowFormatter`, `pediatricDiplomaRoutes`, `templateRenderAndPreviewRoutes`).
> - **🟡 Открыто:** `JournalTableRow.tsx:110`, `A16.07.003.001` (`11` файлов), имплант гарантия (`10/5/24м`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 733a39daaf`, Batch 9: `94957bad96` + `9cc4802f56` + `47187a5c14` + `13b02412ea`):**
> - **✅ `94957bad96`:** в `ReportA4PrintableSheet.tsx:34-38` убран фантом `0.024` DAP и висящие `·` (пустая строка → `"— dGy*cm² [DAP]"`), `clinicTimezone` в смену/кошелёк. **Открыто:** `useReportStudioState.ts:81,95,128,136,144,152,160` (незакоммиченный diff `221a7ee5` по `dapDoseDgyCm2: 0.024`).
> - **✅ `47187a5c14` + `9cc4802f56`:** `OrthopedicPassportSpecsTable.tsx` очищен от `100% биосовместимо`/Chamfer (`OrthopedicPassportSpecsTable.test.tsx`); nullable lab batch/name (`labWarrantyAndA4Formatter.ts`) и `null` cert lot (`createCertificateRoute.ts`).
> - **✅ `13b02412ea`:** актуализированы коды `emrOrder804nProtocols.ts` (`.002/.008/B01`, `emrProtocolEngine.test.ts`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = ccb6a03272`, Batch 8: `5d29405c8f` + `bdc04628d0` + `527ca08adc` + `59b53248f0` + `303b7ae31e`):**
> - **✅ `bdc04628d0` + `59b53248f0`:** договорные гарантии — убраны безусловные обещания «пожизненной гарантии» и `DENTE VIP` across `shared`/`api`/`web`, динамический `2 года (клиника)`, поправлена мёртвая кнопка `WarrantyServiceMemoForm.tsx`.
> - **✅ `303b7ae31e` + `5d29405c8f` + `527ca08adc`:** nullable лаборатория/серия (убраны `ПАРТИЯ-`/`"б/н"`/`CAD/CAM` в `labOrderMarkInstalledDb`, `readCertificateRoutes`); SSOT `formatDoctorSpecialtyLabelForCda` + `SPECIALTY_LABELS`; 5-й срез печати (`МК-2026`/`DENTE`). **Открыто:** рассинхрон гарантии клиники на импланты (`10 лет` vs `5 лет` vs `24 мес` в `6` файлах incl. `contractClauses.ts`, `labWarrantyAndA4Formatter.ts`, `anesthesiaAndGeneralConsents.ts`, `WarrantyModalFooter.tsx`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 327eea15e6`, Batch 6: `d4a7a33e43` + `327eea15e6` + `93477db098` + `6f5f15c160` + Batch 3):**
> - **✅ `d4a7a33e43` (`9b61180d`):** `addCalendarMonthsYmd`/`InClinicTz` SSOT (`packages/shared/src/time/clinicTime.ts`), `formatShortEntityCode` (`TreatmentPlanContractPrint.tsx`, `labWarrantyAndA4Formatter.ts`), `null` для неизвестных имплантов (`ImplantPassportCard.tsx`, `implantTorqueSpecs.ts`, `catalog.ts`), `contractsAndPrescriptionsMockPurity.test.ts` (`+46`).
> - **✅ `327eea15e6` (`eb154f7f`):** акты списания/утилизации `printDisposalAct.ts`, `printMaterialWriteoffAct.ts`, `clinicLegalInfo.ts`, `clinicalWriteoff.statutoryActs.test.ts`.
> - **✅ `93477db098` (`a900b4f8`) + `6f5f15c160`:** `MobileDocumentItemCard.tsx` и `MobileDocumentPreviewSheet.tsx` переведены на единые денежные форматтеры; `publicOrigin.ts` SSOT (`documents/{html,issue,signature}.ts`, `consents/index.ts`, `passportRoute.ts`).
> - **Открытые хвосты (`2026-12-29`):** `5` прод `.setMonth(` в `apps/api/src` (`manageDocumentsConsentsTool.ts:442`, `cronScheduleParser.ts:85`, `installationRoute.ts:724`, `createCertificateRoute.ts:65`, `implantPassport.pure.ts:77`) — в работе у `a43d6056`; `radiologyLegalWatermark.ts:250` — в работе у `Fixer-RadWarehouse-BlastRadius3`.
> - **Предыдущий срез (`HEAD = 16f39c65ab`, Batch 3: `7ad467bd2f` + `f52338bb17`, 1:1 архив `§7` → `88.2 → 26.2 KB`, `missingNonEmptyLines = 0`!):**
> - **✅ `7ad467bd2f` (`PkgB-Part1`, `14` ф.):** очищены дефолты ЭЛН и введена строгая UTC-арифметика дней (`dentalIcd10DurationNorms.ts`, `sickLeaveStateDefaults.ts`, `useSickLeaveFormState.ts`, `IncapacityPeriodCard.tsx`, `DiagnosisParametersFields.tsx`, `sickLeaveElnEngine.test.ts`).
> - **✅ `f52338bb17` (`PkgC`, `27` ф.):** `EgiszCertificatesHubModal.tsx`, `printFnsTaxTemplate.ts`, `useTelegramPortalCabinet.ts`, `CabinetAppointmentsTab.tsx`, `doctorPayslip*`, `renderDoctorShiftStatementHtml.ts`, `renderEncashmentStatementHtml.ts`.
>
> **Срез синхронизации `2026-12-28` (`7083cd8d06` — выдача гарантийного паспорта):** `warrantyPassportIssueHandler.ts` выполняет `auditMedicalAccessFromRequest` (`ISSUE_WARRANTY_PASSPORT`) атомарно внутри `runIssueTx(tx)` и санирует `500` через `publicApiErrorMessage` (убрана утечка `details: err.message`).
> **Срез синхронизации `2026-12-28` (`61102cf80c` — подписание дневника без утечки `500`):** в `apps/api/src/routes/diary/signingRoutes.ts`, `signing/diaryLockHandler.ts` и `signing/handleSigningError.ts` обработка `DiarySigningError` перенесена на `WeakMap` + `defineTenantMutation.onHandlerError` (строго после отката PG18 TX, добавлена ветка `PinRejected → 403`), а единый SSOT `sendDiaryNotSavedReply(reply)` убирает утечку `err.message` на `500 DiaryNotSaved` (также в `crud/diaryUpsertHandler.ts`).
> **Срез синхронизации `2026-12-28` (`#5 503aaf84` — очистка Класса B в печатных шаблонах и ИДС):** вычищены `E.max` / `Prettau` / `E.max Press` / `Bio-Oss` / `043/у` в `contractClauses.ts:426`, `templates/index.ts:267`, `orthoAndDiagnosticConsents.ts:56,86,173,182`, `patientMemosConsents.ts:107`, `templateGenerators.ts:357` (`OUTPATIENT_CARD_TEMPLATE:303-311` сохранён); синхронизированы `wave137StaffTasks.test.ts:99,313` (`documentTemplatesEngine` + `wave137` PASS `×2`). *Остаток вне волны:* `patientMemosConsents.ts:166,189,190` (`Cola/Fanta`, `Sensodyne/Biorepair/Elmex`, `Tooth Mousse/R.O.C.S.`), `contractClauses.ts:364,374` (`043/у`), `orthoAndDiagnosticConsents.ts:323` (`043-1/у`).
> *Ранее (`HEAD = e1f01f034c`):*
> - **Очистка не-SKU брендов в пресетах договоров и ИДС (`e1f01f034c` + свежий срез):** `packages/shared/src/legal/legalContractsAndConsents.ts`, `packages/shared/src/legal/clinicalConsents/surgeryAndImplantConsents.ts` и `packages/shared/src/legal/clinicalPresets/orthoAndProstheticConsents.ts:84` (`(Acry-Free)` → «безакриловые термопластичные материалы») очищены от коммерческих брендов без потери клинического смысла; в `apps/api/src/scripts/seedTemplates.ts:224,232,342` заменены `Acry-Free`/`Impregum`/`Ivoclar`/`Bausch`/`ClinCheck` с сохранением миграционного алиаса в `LEGACY_TEMPLATE_TITLE_ALIASES` (проверено `seedTemplatesAliases.test.ts`).
> - **Унификация `generateHtml` и фикс двойного `escapeHtml` (`8d37b87cdf`):** `primaryIntakePackage/generateHtml.ts ↔ primaryIntakePackagePrintEngine.ts` и `clinicalPackage/generateHtml.ts ↔ clinicalPackagePrintEngine.ts` сведены в единый SSOT (`titlePatientSuffix` + `escapeHtml`), убран двойной `escapeHtml` в `primaryIntakePackage/contractSheet.ts` (`41/41 ×2`, `4/4` мутантов убиты).
> - **Единый формат дат в ИДС и печатной карте (`@dental/shared` `normalizeDateOnlyString` + `formatDateRu`):** `apps/web/src/components/consents/consentTemplates.ts` (`formatConsentDateForDisplay` в 5 точках: `{{BIRTH_DATE}}`, `{{DATE}}`, `lines[]`, `generateMinorConsentPrintHtml`, `generateSingleConsentTemplatePrintHtml` — ISO → `ДД.ММ.ГГГГ`, ручной текст экранируется без потерь); `packages/shared/src/emr/recordPrint/recordMathFormatting.ts` (`formatPatientAge` через `parseStrictCalendarDate`: поддержка `YYYY-MM-DD` и `DD.MM.YYYY`, `0` `"NaN"`).
> - **Обновлено `2026-12-27` (`22d7c5b5` W4+W5 + `52039f52` W12 + `addd782fdb` + Fixer-WebKktFn):** `formatRecordDateDisplay` во всех 3 секциях медкарты; `RecordPassportTab.tsx:103` → `<DenteDateInput>`; **`visualSignatureStamp.ts`** (11 TZ РФ, `24→00`); **`formatClinicLicenseLine`** (`informedConsent1051nModules/constants.ts`: `FALLBACK_CLINIC_LICENSE_* = ""`, `0` `ЛО41-01137-77`), **`form043uRenderer.ts`**, **`ndfl/xmlBuilderCore.ts`**, **`sharedStyles.ts`**, **`cda/signature.ts`**, **`cadespluginFacade.ts`**, **`gostCmsPkcs7Engine.ts`** — `0` фейковых УЦ Минцифры / дат сертификата / московских лицензий в проде. **`DEFAULT_CLINIC_LEGAL_REQUISITES`** (`treatment-plans/engine/contracts/documentContracts.ts`), **`formsContractAndConsents.ts`** (`clinicOgrn`, `clinicLegalName`, `clinicWebsite`), **`informedConsent1051nModules/{schemas,consentPayloadGenerator,consentTextRenderer,refusalRenderer}.ts`**, **`radiationDoseSheetRenderer.ts`** — пустые дефолты `""` / пропуск `________________` (демо-реквизиты вынесены в `apps/web/src/utils/demoModeModules/demoClinicLegalRequisites.ts`); **`autoclaveJournalPrintHtml.ts`** — `"____ г."` для пустого бланка или реальный год из `clinicTimezone` (`blankDateOptions`). В `5` файлах `apps/web/src` (`clinicalPackage/helpers.ts`, `primaryIntakePackage/helpers.ts`, `surgicalOperationProtocol/helpers.ts`, `surgicalPackagePrintEngine.ts`, `ClinicalSupportModals.tsx`) лицензия `ЛО41-01137-77/*` и демо-реквизиты строго изолированы за `isDemoShowcaseMode()`.


> 🧭 **Навигация:** [🗺️ Главный Индекс (.agents/INDEX.md)](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) | [⚖️ Стандарт документов РФ (.agents/RUSSIAN_BUREAUCRATIC_DOCUMENTS_STANDARD.md)](file:///C:/Clinic_MVP/dental-crm/.agents/RUSSIAN_BUREAUCRATIC_DOCUMENTS_STANDARD.md) | [📚 Портал Документации (docs/README.md)](file:///C:/Clinic_MVP/dental-crm/docs/README.md)
Здесь описан жизненный цикл медицинских, юридических и финансовых документов в DENTE CRM: Карта приёма, ИДС (1051н), Рецепты (107-1/у), Справки ФНС (КНД 1151156), Договоры, Акты выполненных услуг (804н), электронные подписи (ПЭП / УКЭП КриптоПро) и безбарьерная печать (Мандаты 8e и 8n). Все печатные формы строго подчиняются [Стандарту документов РФ](file:///C:/Clinic_MVP/dental-crm/.agents/RUSSIAN_BUREAUCRATIC_DOCUMENTS_STANDARD.md).

---

## 🎯 СТРАТЕГИЧЕСКИЙ ПРИОРИТЕТ №1: СОЛО-ВРАЧ И НЕБОЛЬШАЯ КЛИНИКА (1–3 КРЕСЛА, МАНДАТ 8n)

> 🎯 ДО БОЛЬШИХ СЕТЕВЫХ КЛИНИК НАМ ЕЩЁ РАСТИ И РАСТИ!
> 
> Наш главный пользователь — соло-врач на аренде кресла (ИП, самозанятый) и небольшая клиника на 1–3 установки.
> 1. Вся документарная цепочка ориентирована на нулевое трение: моментальная печать договора со строками `_____` без 403 Forbidden, печать карты Карта приёма со штампом «ЧЕРНОВИК» на любом этапе, отсутствие требований обязательного ассистента или согласования начмеда.
> 2. Закон отсутствия тупиков (Zero Dead-Ends): отсутствие подключенного модуля УКЭП КриптоПро или ЕГИСЗ не блокирует выдачу пациенту бумажных бланков с синей подписью врача.

---

## 🧭 1. Политика безбарьерной печати и свободы черновиков (Мандат 8e)

В частной стоматологической клинике администратор и врач не должны наталкиваться на системные запреты при оформлении документов пациента.

### 🛡️ Нормативные инварианты:
1. Печать бланка договора до приёма пациента (Регистратура без 403-ошибок):
   * Регистратор имеет право распечатать официальный договор на оказание платных медицинских услуг (Постановление Правительства РФ № 736) с суммой 0 ₽ и строками прочерков `_______` для ручного заполнения паспортных данных пациентом до врачебного осмотра.
   * Система НИКОГДА не блокирует печать договора отсутствием заполненного плана лечения или отсутствием прикрепленного ассистента.
2. Печать Карта приёма и смет в любой момент (Черновик vs Подписано):
   * Врач имеет право распечатать Форму Карта приёма, дневник визита, план лечения или предварительную смету на любом этапе приёма:
     * Приём в процессе (isDraft: true / status: "draft"): Документ печатается с полупрозрачным водяным знаком под углом -32° `«ЧЕРНОВИК»` и статусной плашкой `«ЧЕРНОВИК (ПРИЁМ НЕ ЗАКРЫТ)»`.
     * Приём завершен (status: "signed" / "completed"): Документ печатается со штампом `«ПОДПИСАНО ВРАЧОМ»` и реквизитами цифровой подписи (УКЭП).
3. Версионный аудит («Исправленному верить»):
   * Отсутствуют необратимые 24-часовые блокировки на исправление карты. При необходимости внесения клинических уточнений врач нажимает «Редактировать дневник».
   * Каждое сохранение инкрементирует счетчик ревизий `revisionCount`. При печати выводится юридическая отметка: `«ИСПРАВЛЕННОМУ ВЕРИТЬ (РЕДАКЦИЯ N)»` с фиксацией ФИО врача, даты и времени правки.
4. Автоматизированная верификация жизненного цикла ЭМК:
   * Полный жизненный цикл протокола SOAP, валидация формулы FDI (11–48 / 51–85), частичные черновики, подписание ПЭП и генерация печатных бланков A4 покрыты 20 тестами в [`apps/api/src/tests/clinical/clinicalEmrLifecycle.test.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/tests/clinical/clinicalEmrLifecycle.test.ts).
   * Подробный реестр проверок и 4-состоятельных визуальных пруфов зафиксирован в [`docs/testing/CLINICAL_EMR_TEST_REGISTRY.md`](file:///C:/Clinic_MVP/dental-crm/docs/testing/CLINICAL_EMR_TEST_REGISTRY.md).

---

## 📋 2. Реестр официальных форм и документов системы

DENTE CRM компилирует и хранит следующие классы официальной документации РФ:

### 1. Карта приёма (Медицинская карта стоматологического пациента)
* Нормативная база: Приказ Минздрава России от 15.12.2014 № 834н (Код формы по ОКУД 3108805).
* Состав разделов:
  * Паспортная часть: ФИО, пол, дата рождения, возраст (лет/месяцев), паспортные данные, СНИЛС, полис ОМС/ДМС, телефон, адрес регистрации и проживания, лечащий врач.
  * Анамнез жизни и заболевания: соматическая патология, аллергологический анамнез, гепатит/ВИЧ, перенесенные вмешательства, прием антикоагулянтов/бисфосфонатов.
  * Стоматологический статус: прикус, состояние слизистой оболочки рта (СОПР), десневых сосочков, височно-нижнечелюстного сустава (ВНЧС).
  * Зубная формула (FDI 11–48): кариес (C), пульпит (P), периодонтит (Pt), пломба (Pl), коронка (K), имплантат (Импл), корень (R), отсутствующий (A).
  * Индексы: КПУ/DMFT (интенсивность кариеса), CPITN/PSR (пародонтальный скрининг ВОЗ по 6 секстантам).
  * Дневники визитов (SOAP): Subjective (жалобы), Objective (локальный статус, ЭОД в мкА, перкуссия), Assessment (диагноз МКБ-10), Plan/Procedure (протокол лечения, анестезия, материалы, рекомендации).

### 2. Информированные добровольные согласия (ИДС) по Приказу Минздрава РФ № 1051н
* Нормативная база: Ст. 20 Федерального закона от 21.11.2011 № 323-ФЗ, Приказ Минздрава России от 12.11.2021 № 1051н.
* Канонические шаблоны:
  * `CONSENT_THERAPY` (ИДС-01-ТЕР): лечение кариеса, пульпита, периодонтита, эндодонтия, эстетическая реставрация.
  * `CONSENT_SURGERY_IMPLANT` (ИДС-02-ХИР): простое и сложное удаление зубов, синус-лифтинг, костная аугментация, дентальная имплантация.
  * `CONSENT_ORTHODONTICS` (ИДС-03-ОРТ): лечение брекет-системами, элайнерами, ретенционный период.
  * `CONSENT_ORTHOPEDICS` (ИДС-04-ОРТОПЕД): несъемное (коронки, виниры, мосты) и съемное протезирование.
  * `CONSENT_HYGIENE_BLEACHING` (ИДС-05-ГИГ): ультразвуковой скейлинг, Air-Flow, глубокое фторирование, клиническое отбеливание.
  * `CONSENT_ANESTHESIA` (ИДС-06-АНЕСТ): местная инфильтрационная, проводниковая и интралигаментарная анестезия.
  * `CONSENT_PERSONAL_DATA` (СОГЛ-ПД-152): согласие на обработку персональных данных (ФЗ № 152-ФЗ).
* Динамическая подстановка переменных: `{{PATIENT_NAME}}`, `{{BIRTH_DATE}}`, `{{PASSPORT}}`, `{{DOCTOR_NAME}}`, `{{CLINIC_NAME}}`, `{{DIAGNOSIS_ICD}}`, `{{TOOTH_NUMBERS}}`, `{{DATE}}`.

### 3. Рецептурные бланки (Приказ Минздрава РФ № 1094н / 4н)
* Форма № 107-1/у: Стандартный рецептурный бланк на лекарственные препараты общего назначения:
  * Антибиотики широкого спектра (Амоксиклав / Аугментин 875/125 мг, Ципролет 500 мг).
  * Нестероидные противовоспалительные средства (Нимесил 100 мг, Ибупрофен 400 мг, Кеторол 10 мг).
  * Антисептики и ротовые ванночки (Хлоргексидин 0.05%, Мирамистин 0.01%).
* Форма № 148-1/у-88: Препараты предметно-количественного учета (ПКУ).
* Форма № 148-1/у-04(л): Льготные рецепты.
* Быстрые клинические сеты (DENTAL_FAST_PRESCRIPTION_SETS):
  * «После удаления / хирургии» (Амоксиклав + Нимесил + Супрастин).
  * «Противовоспалительный» (Ибупрофен + Хлоргексидин).
  * «Антисептический / полоскания» (Мирамистин + Стоматофит).

### 4. Справка об оплате медицинских услуг для ФНС (КНД 1151156)
* Нормативная база: Приказ ФНС России от 08.11.2023 № ЕА-7-11/824@, пп. 3 п. 1 ст. 219 НК РФ.
* Кодификатор видов лечения:
  * Код услуги 01: Обычное стоматологическое лечение (терапия, гигиена, удаление, несложное протезирование). Совокупный лимит социального налогового вычета — 150 000 ₽ (возврат до 19 500 ₽).
  * Код услуги 02: Дорогостоящее стоматологическое лечение (Постановление Правительства РФ № 458: дентальная имплантация, костно-пластические и реконструктивные операции на челюстях). Сумма вычета не ограничена (возврат 13% от полной суммы расходов).
* 1-клик генерация: Автоматическая группировка оплат пациента за налоговый период, подстановка ИНН, паспортных данных налогоплательщика и формирование печатного бланка КНД 1151156 со штрихкодом.

### 5. Договоры, сметы и акты выполненных услуг (Приказ 804н)
* Договор на платные медицинские услуги: Двусторонний/трехсторонний договор с пациентом / заказчиком (родителем).
* 3-уровневая презентационная смета: План лечения (Эконом / Оптимум / Премиум) со скрытием микро-расходников (`isMicroConsumable`).
* Акт выполненных услуг: Формируется автоматически при закрытии приёма по услугам Номенклатуры 804н с фиксацией гарантийных сроков и срока службы.

---

## 🔐 3. Электронная подпись и целостность документов

```mermaid
graph LR
    A[HTML Шаблон с контекстом] --> B[Векторная подпись ПЭП пациента]
    B --> C[Подпись УКЭП врача ГОСТ 34.10]
    C --> D[Генерация SHA-256 хэша документа]
    D --> E[Фиксация в generated_documents.issuedSnapshotSha256]
    E --> F[Защищенный PDF / Экспорт XML CDA в ЕГИСЗ]
```

### 1. Простая электронная подпись (ПЭП) пациента:
* Реализована через векторный графический планшет (`InformedConsentModal.tsx`, `signaturePadMath.ts`).
* Захват координат точек пера/пальца с расчетом скорости (`calculatePointVelocity`) и динамической толщины штриха (`calculateStrokeWidth`).
* Формирование векторного SVG (`exportSignatureToSvg`) и растрового Base64 PNG.
* Альтернативный контур: отправка 4-значного OTP-кода по SMS / мессенджеру с фиксацией номера телефона, IP-адреса и отметки времени.

### 2. Усиленная квалифицированная электронная подпись (УКЭП) врача:
* Интеграция с криптопровайдером КриптоПро CSP (ГОСТ Р 34.10-2012 / ГОСТ Р 34.11-2012) через браузерный плагин `cadesplugin` или виртуальный крипто-мост.
* Извлечение личных сертификатов врача (`getPersonalCertificates`), подписание Base64 дайджеста документа (`signBase64WithCertificate`).
* Формирование синего штампа электронной подписи:
  * Номер сертификата, владелец (ФИО врача), срок действия сертификата, хэш подписи.

### 3. Гарантия неизменности (SHA-256 Snapshot Locking):
* При переходе документа в статус `issued` система вычисляет хэш SHA-256 полного скомпилированного HTML-документа:
  ```typescript
  const issuedSnapshotSha256 = crypto.createHash("sha256").update(compiledHtml, "utf8").digest("hex");
  ```
* Хэш сохраняется в таблице `generated_documents` вместе с метаданными аттестации подписи `DocumentIssueSignatureAttestation` (ID пользователя, роль, IP-адрес).
* Любая попытка изменить выданный документ нарушает соответствие хэша и отвергается системой.

---

## 🖨️ 4. Серверный конвейер печати и конвертации HTML-to-PDF

Серверный генератор (`apps/api/src/routes/documents/sharedDocUtils/archiveAndPdfRenderer.ts`) использует Chromium-совместимый движок браузера в безголовом (headless) режиме:

### ⚙️ Этапы выполнения:
1. **Сбор контекста (`resolveDocumentRenderContext`):** Загрузка реквизитов организации, лицензии клиники, паспортных данных пациента, истории визита и расчетных сумм.
2. Компиляция HTML: Внедрение стилей ГОСТ Р 7.0.97-2016, шрифтов PT Astra Serif / PT Astra Sans (метрические аналоги Times New Roman / Arial для свободного распространения в РФ), штампов и водяных знаков.
3. **Поиск исполняемого файла (`findPdfBrowserPath`):**
   * Windows: `C:\Program Files\Microsoft\Edge\Application\msedge.exe` или `C:\Program Files\Google\Chrome\Application\chrome.exe`.
   * Linux: `/usr/bin/chromium-browser` или `/usr/bin/google-chrome`.
4. Запуск процесса печати:
   ```bash
   msedge.exe --headless=new --disable-gpu --run-all-compositor-stages-before-draw --print-to-pdf-no-header --print-to-pdf=/tmp/output.pdf /tmp/input.html
   ```
5. Валидация целостности PDF:
   * Проверка минимального размера файла ($\ge 512$ байт).
   * Проверка 4-байтовой сигнатуры заголовка: `pdf.subarray(0, 4).equals(Buffer.from("%PDF"))`.
6. Очистка временных файлов: Удаление временных HTML-файлов из изолированной директории.

---

## 🏛️ 5. Интеграция с ЕГИСЗ (РЭМД / ФРЭМД СЭМД 834н)

Карта приёма и протоколы приёмов поддерживают выгрузку в Федеральный реестр электронных медицинских документов (РЭМД ЕГИСЗ):
* Формат: структурированный медицинский документ CDA R3 XML по валидированной схеме Минздрава России.
* Автоматическое маппирование диагнозов МКБ-10, кодов услуг Номенклатуры 804н, СНИЛС врача и пациента, OID медицинских организаций по реестру ФРМО.
* Подписание присоединенной/отсоединенной электронной подписью УКЭП в формате CMS/PKCS#7.

---

> 📦 **Архив 1:1 (Batch 3, 2026-12-29):** закрытые логи Red Team Инквизиции и 4-State Visual Proof `§7` (бывш. `L164–L479`) перенесены без потерь в [`.agents/_archive/DOCUMENTS_LIFECYCLE_ARCHIVE.md`](./_archive/DOCUMENTS_LIFECYCLE_ARCHIVE.md). В рутинной работе архив НЕ читать.

## 🔗 6. Перекрестные ссылки на архитектурные документы

* **[INDEX.md](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md)** — Главный индекс документации DENTE CRM.
* **[CLINICAL_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_RULES.md)** — Клинические правила, одонтограмма, эндодонтия, пародонтология, RVG и СанПиН 3.3686-21.
* **[CLINICAL_PROTOCOLS_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_PROTOCOLS_REGISTRY.md)** — Полный реестр клинических шаблоны приёма по МКБ-10, пакетов услуг 804н и СанПиН.
* **[BILLING_AND_FINANCE.md](file:///C:/Clinic_MVP/dental-crm/.agents/BILLING_AND_FINANCE.md)** — Идемпотентность оплат, семейные балансы и касса 54-ФЗ.
* **[API_ROUTES_CATALOG.md](file:///C:/Clinic_MVP/dental-crm/.agents/API_ROUTES_CATALOG.md)** — Каталог Fastify API эндпоинтов клинического и финансового контуров.
* **[FRONTEND_VIEWS_MAP.md](file:///C:/Clinic_MVP/dental-crm/.agents/FRONTEND_VIEWS_MAP.md)** — Карта представлений фронтенда и компонентов React.
