# 🩺 Clinical Rules Engine, EHR & Protocols Highway

> **Срез синхронизации `2027-01-01` (`HEAD = 69cb4f1d46`, `DocsSync-Wave50` — `B500`, `B503`, `B507` ✅ + `Audit34-RO`):**
> - **✅ Закрыто в `Wave50`:** **`B500` (`cea3f1c463`):** `isMedicalWorker === false` проверяется первым в `medicalSecrecyWarden` и `statutoryCatalogCache`; `appointmentDefaults`/`trainingSandbox`/`payrollTypesAndQueries` переведены на `BOOKABLE_CLINICAL_ROLES + isMedicalWorker`; **`B503` (`597f499139`):** `11` unlayered классов `orthodonticsStudio.css` (+ `CephalometricCanvas`), чистка строк в `HygieneStudioFooter`/`EmkVisitCard`; **`B507` (`686958148d`):** булев `isMedicalWorker` всегда эмитится в auth/demo/login JWT. (`DIARY_043_DRAFT` = `6` прод / `30` всего.)
> - **🟡 `IN PROGRESS (WT)` (`Audit34-RO`):** **`B511`** (`VisitWorkOrderService.ts:534,633` `withSavepoint` на `deductForVisit`), **`B512`** (`dicomPatientAutoBinder`/`bindingOrchestrator`/`studiesBindingHandler` — сверка г.р. по `chartNumber`, `xrayScans.id = studyId`, бренд `"EzSensor"`), **`sanpinDefaultCycles.ts`** (`pouchCodes`).
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 086724dfbe`, `DocsSync-Wave49` — `B479` ✅, `B480` ✅, `B483` ✅, `B486` ✅, `B487` ✅, `B489` ✅, `B490` ✅):*
> - **✅ Закрыто в `Wave49`:**
>   * **`B486` (`c1f0fd69f0`):** в `useStudioPlanLifecycle` убран фантомный этап `2 500 ₽`, добавлен `orgId`-скоуп черновиков и дедуп DSD-события; `parseStrictRublesToKopecks` и `creationForm.reset` в `PatientCardModal`.
>   * **`B483` (`29e1e6f7be`):** сняты фантомные хирургические дефолты автоклава и сид `12 пакетов`; пустой старт IPR в `AlignerCaseTracker` с явной кнопкой шаблона; `HygieneStudioModal` `resetDraft` + `await commit`; портал `DentalLabKanbanCardMenu` без fallback в полную переделку; свёрнут `ChairsideBomChips` на норме.
>   * **`B490` (`086724dfbe`, `HEAD`):** дебренд `DENTE Clinic` и `formatPlural` для месяцев в `hygieneCatalogData`, nullable `packagesCount` + синхрон `autoclaveOptions` в `SterilizationBatchCycleModal`.
>   * **`B480` (`6dbd1d6103`):** `FOR UPDATE` на мутациях приёмов, `withSavepoint` на `mdlpOutboxService`/интеркоме, сохранена причина отмены и RU 409. **`B489` (`c0e7294a1c`):** `10` писателей → `RECORD_DIARY_DRAFT` (`DIARY_043_DRAFT` осталось **`6` прод / `30` всего** в `apps/web/src`). **`B487` (`54912773ee`):** предупреждение некалиброванной ТРГ. **`B479`/`D-W1` (`79d8b5bb2a`):** `20` файлов odontogram/schedule/patients/familyWallet/visit → `formatDisplayMoney`.
> - **🟡 Открыто / `IN PROGRESS (WT)`:** `statutoryCatalogCache.ts:44-52,69` (`isMedicalWorker !== false`, в WT); `AlignerCaseTracker.tsx:327,355,386` (`!w-16 shrink-0`); `B503` (ortho CSS, `HygieneStudioFooter`, `EmkVisitCard`). *UI-волны `B417..B492` ждут `4-State PNG` + `flash`-критика.*
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 6a81e864dc`, `DocsSync-Wave48` — `Audit30-RO` `81.3 KB` + `B469` `2e383ebea9` ✅ + `Audit29-RO`):*
> - **🔴 Открыто из `Audit30-RO` (`→ B481`):**
>   * **`useStudioPlanLifecycle.ts` (`1 863 L`, `:1227-1244`):** в `handleAddCustomStage` подставляет фантомную услугу `"Первичный клинический осмотр и диагностика"`, `SRV-DIAG-EXAM-01`, **`2 500 ₽`** (и `:486-491` `localStorage` без `orgId`, `:647-667` двойной `buildDsdTreatmentPlanStage`).
>   * **`AlignerCaseTracker.tsx:68-79,358-496`:** старое поле `code804n` → `serviceCode`, **авто-подстановка и авто-отметка `10` контактов IPR (`0.2/0.3 мм`)** без ввода врача.
>   * **`shiftAutofillDefaults.ts:12-23` + `shiftAutofillSterilAndPsoBatch.ts` + `SanPinSterilizationJournal.tsx:73`:** фантомные описания хирургической загрузки циклов (`09:30`/`14:30`) и дефолт `12 пакетов` на Дне 1. *(В `B443` параметры `temperature/pressure/duration` уже честно `null`, `indicatorStatus = "unchecked"`.)*
>   * **`HygieneStudioModal.tsx:49,116-121,161-214`:** фантом `"Пациент приёма"`, нет `resetDraft()` при внешнем `!isOpen`, `commitHygieneVisitProtocol` без `await`/проверки ошибки.
>   * **`PatientCardModalHeader.tsx:316,460`:** `Number(patientBalanceRub ?? 0)` (заменить на `parseStrictRublesToKopecks`) + дубль заголовка; **`PatientCardModal.tsx:148-156`**: добавить `creationForm.reset()`.
>   * **`DentalLabKanbanCardMenu.tsx:86-98`:** fallback частичной сдачи в полную переделку; **`appointmentStatusTransitions.ts:81-94`**: англ. enum в 409; **`LeadConvertModal.tsx:56`**: `consentMedical = true` по умолчанию.
> - **✅ `B469` (`2e383ebea9`) + `B476` (`6a81e864dc`, `8/8 mut KILLED`):** в `B469` унифицированы корональные/сагиттальные Z-срезы (`getOrthogonalSliceGeometry`) и все `implants3DWorld`; **`B476`** закрыл `mpr/cbctAxialOverlayRenderer.ts` (per-implant аудит нерва), `cbctVolumeLifecycleMath.ts` (spline-arc `panoCrossX`/`worldMmToSlicePx`), `cbctObliqueMatrixMath.ts` (симметрия X/Y), All-on-4 `#FDI` stacking и `medflexIntegrationService.ts` (`BOOKABLE_CLINICAL_ROLES`, `isSyncEnabled: false`).

*Предыдущий срез синхронизации `2027-01-01` (`HEAD = c84856343a`, `DocsSync-Wave46` — `B446` `fff5cca1de` ✅, `B452` `89e69ff5b0` ✅ + `Audit26-RO`):*
> - **✅ Закрыто в `Wave46`:**
>   * **`B446` (`fff5cca1de`, `75` ф., `5/5 mut`):** `Audit20` — блок голого `admin` и перезаписи подписанного дневника не-подписантом, фикс цены единицы и API-гарда `liveInvoice`, `A16.07.054.001` + дедуп оплаченных имплантов, SSOT шапки аллергий, `A11.07.012` глубокое фторирование, `null` на Day-1 индексах гигиены и пародонта (закрыты `5` соседей `B427`), `HygieneStudio` save-before-commit, дедуп `ToothStatusBadge` + `Planned_Crown`, обязательный `toothNumber` в `Tooth46ShaderDefs` (без фантомного `46`), 2FP-снос `PediatricWeightQuickChips`, UI-оси `VisitEmk`/`Patients`.
>   * **`B452` (`89e69ff5b0`):** `requireStaffToken: true` на роутах `visits`, `implantsOrtho`, `orthodontics`, `surgery`, `dicomwebRegistration`.
> - **🔴 Открыто из `Audit26-RO` & Hard Locks:** `LabPhotoExportDrawer.tsx:33,87,118` (предзаполненный комментарий «Фронтальная реставрация...» + light fallback `#f8fafc/#e2e8f0`); `buildCtPlanningGeometrySummary` `124 L` 1:1 клон (`ctPlanningGeometry.ts:311-434` ↔ `dentalArchCurves.ts:269-392`); `A11.07.012` vs `A11.07.024` (Hard Lock); `medlegalRbac.ts:294` (`=== "solo_doctor"`) vs `cashboxAccessGuard.ts:23-26` (`{"solo_doctor", "one_chair"}`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 26302e1b09`, `DocsSync-Wave44` — `B427` `ef99f17313` ⚠️ `PARTIAL`, `B428` `2b36a6033f` ✅, `B438` `26302e1b09` ✅ + `Audit20` `53.5 KB`):*
> - **⚠️ `B427` (`ef99f17313`, `7/7 mut`, `34/34 web`, `24/24 perio API`) — `PARTIAL` по `Audit20`!** Выставлены `null` на Day-1 невыставленных гигиенических индексах (shared+API+UI), триггеры Класса A вынесены в `somaticCatalog` с regex `air-flow`, `8` файлов `patients/` переведены на `md:44px`. **5 соседних Day-1 `0`/`healthy` модулей остаются открытыми** (`hygieneKpi.ts:38-43`, `hygieneSextantsCalc.ts:52-87`, `recordMathIndices.ts:15-29`, `periodontogramIndices.ts:86-97,154-175`, `hygieneCatalogData.ts:80-95`) — в работе у **`B446`**!
> - **✅ Закрыто в `Wave44`:** `B428` (отмена будущих `planned/confirmed/arrived` при `DECEASED` батчами `200`); `B438` (`26302e1b09`: блокировка перезаписи подписанного дневника `isVisitDiaryLocked`/`saveVisitDiary` в `PgOfflineReconcilerStore`, DDL `0365+` `stop_factors`).
> - **🔴 Открыто из `Audit20` (`53.5 KB`):** `diaryUpsertHandler`/`saveOrSignDiaryTx` (`assistant`/`nurse` `status:"draft"` перезаписывает подписанный дневник); `liveInvoiceActions ↔ createInvoiceHandler` (двойное умножение `qty` и скидки); `A16.07.054.001` пропуск + 32-bit `hashtext`; `PatientTopHeader:41-47` (`!includes("нет")` прячет аллергии); `HygieneStudioModal` неатомарно; **`A11.07.012` (`57` ф.) vs `A11.07.024` (`20` ф.)** (Hard Lock); `somaticCatalog`/`procedureSafetyChecker` (ложный блок Air-Flow, пропуск латекс/астма); `RecordDiariesTab`/`MedicalRecordStudioModal`/`useMedicalRecordSave`; `usePerioStudioState` print XSS; `FamilyWalletTaxSection`; `PediatricWeightQuickChips` 2FP.
> - **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit20`):** `diaryReviseTransaction.ts`, `diaryVisitGetHandler.ts:127`, `key` на проверенных модалках, `hygieneOhis.ts`/`hygienePma.ts`/`useHygieneCalculations.ts`/`PerioIndicesPanel.tsx`, `FamilyWalletSpendSection.tsx`.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 7d9972d529`, `DocsSync-Wave43` — `B421` `4ac9f67c0c` ✅, `B429` `8794e7c7ea` ✅ + `Audit09-Full-RO` `93.1 KB`):*
> - **✅ Закрыто в `Wave43`:** `B421` (`13/14 mut, 1 equiv`: `Missing → []` и `BigInt` в `treatmentEstimatorBundles.ts`/`presetCanonicalTiers.ts`/`threeTierMapper.ts`/`forms043_1u.ts`, `BOLTON_NORMS` + `bio-lower-12` в `OrthodonticsTabsContent.tsx`); **`B429` (`8794e7c7ea`, `10/10 mut`: `DiaryRequiresResignBanner` смонтирован в `VisitEmkTab`/`VisitEmkCompletionSection`, `MedicalRecordStudioModal`, `RecordDiariesTab`, `CryptoProSigner` — закрыт UI-пробел `requiresResign` из `B413`!)**.
> - **🔴 Открыто (`Wave43` + `Audit09-Full-RO`):** сверка кодов **`A11.07.012` vs `A11.07.024`** (`A11.07.024` в `4` API + `10` Web + `6` Shared файлах; `12` прод-файлов по срезу `B421`); **`useCopilotContextBuilder.ts:41,45-87`** (`state === "treatment"` подставляет пульпит `K04.0` и выдуманные жалобы/перкуссию, ключ `form043`, нет `responseLocale`/`toothNotation`); `actionConfirmStoreSync.ts:4,54,89,109` (`missing/extracted → 'planned'`, `.includes('plan')` ложно ловит `'implant'`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 1e70494c89`, `DocsSync-Wave42` — `B413` `adf6da6f53` ✅, `B414` `bd1ab3ad6b` ✅, `B405` `21a2a9ced4` ✅ + `Audit12`):*
> - **✅ Закрыто в `Wave42`:** `B405` (P0 перенос `9` хуков выше early return в `PatientCardModal`); `B413` (advisory lock и дедуп двойных счетов, merge `curedConditions+hasImplant`, архивация ревизий дневника с `requiresResign`, невыставленные гигиенические индексы на Дне 1, ярлыки `(0)/(R)` и `Planned_Crown`); `B414` (vision/soap redlines `0/3326` `MINE-10`, `emrSavior`/`daemonScheduler`).
> - **🔴 Открыто `Audit12` + хвосты `B413`:** **`requiresResign` (`0` UI-вызовов в `apps/web/src`!)**; `HygieneStudioModal` и общий `hygieneOhis/Pma`; `PatientArchiveReasonService` (`DECEASED` не отменяет будущие приёмы); **`ROT-8Y-8X-CLINICAL` (P1):** `procedureSafetyChecker.ts:29-89` (`8y`, ложные подстроки `"кт"`/`"чистк"`, бренды), `PediatricWeightQuickChips.tsx:13-43` (`8y`, `0` прод-вызывающих), `treatmentEstimatorBundles.ts:85..383` (`case "Missing"` → удаление, `Date.now()`, игнор `canalsCount`/`isDeciduous`), `presetCanonicalTiers.ts:118-137,304,353,357-358,454,467,489,494` (эндо на `Healthy`, 10 лет гарантии на чистку, бренд/код), `OrthodonticsTabsContent.tsx:304-305,864..1219` (нет `bio-lower-12`, `!h-8`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = cb8a86cb03`, `DocsSync-Wave41` / `Batch412` — `Audit06` + `Audit08` `READ-ONLY`):*
> - **🟡 (а) В активном фиксе роя (`НЕ запушены`):** **`B413`** (`Audit06`: double-billing `planApprovedInvoiceService.ts:62-75`, `installationBillingAndOdontogram.ts:247-293`, `planLedgerSync.ts:413-436`; `odontogramStateMerge.ts:400,406` мёртвое `isPathologyDefect` и затирание `hasImplant`; коллизии ярлыков `(0)` `Healthy`/`Missing` в `odontogramModuleConstants.ts:302,366` и `(R)` `Missing`/`Root` в `formulaConstants.ts:33`; `saveOrSignDiaryTx.ts:63-80,241` перезапись `diaryHash` поверх старой `cryptoSignaturePkcs7`; `useHygieneCalculations.ts:30-73` предзаполненная норма на пустом пациенте) и **`B414`** (`Audit08`: `visionPrompts.ts:34-132` `MINE-10` — роль рентгенолога/диагнозы, `emrSaviorDaemon.ts:108-165` выдуманные жалобы/МКБ-10/`percussion`/`coldTest`, `cbctImplantCriticService.ts:167-187` хардкод втулки `4.0/9.0 мм`).
> - **🔴 (б) Очередь `P0/P1/P2` (`Audit06`):** **P0** **`PatientCardModal.tsx`** — **хуки после `if (!isOpen) return null;`** (`8bh`, краш React 19 при переключении видимости!); **P1:** 5 расходящихся реестров `ToothState` (`odontogramModuleConstants`, `formulaConstants`, `clinicalToothStates`, `OdontogramPrintTable:16-26`, `recordHtmlFdiTable:4-14`, `dentalFormulaStates` `fallbackPriceRub`/«043/у»/`Healthy → A16.07.051`); `upsertPlanStagesAndItems.ts:141-143` и `planCompletionRoutes.ts:37-50` теряют явный `0 ₽` (`> 0` вместо `>= 0`); сироты `PatientHeaderDocBadges`/`PatientHeaderIdentity` (`0` импортёров; `PatientTopHeader.tsx:45` `!str.includes("нет")` прячет реальную аллергию); `treatmentPlanRoutes`/`odontogram`/`aestheticOrthoPerioRoutes` (`idempotency: "optional_header"`); `statusTreatmentPlanHandler` (нет `verifyPlanWriteAccess`, `allowClinicTokenWithoutStaff: true`); `PatientCardModal.tsx:444-471` + `TreatmentPlansTab.tsx:314-316,502` (потеря `tierId`/`planId` в кассе + двойной `window.print()`); `planCompletionRoutes.ts:240-295` (fuzzy `.includes()`); `clinicalDiagnosisHandlers.ts:48` (`"804н"` в тексте ошибки); `TreatmentPipelineMobileStages.tsx:25-60` (`flex-wrap`); **P2:** `Tooth46CrownMaps.ts:4-11` без `idPrefix`, гонки `Zero-Leak Draft` (`usePatientCoreDraftDebounce`/`usePatientCardDraftSync`/`usePatientCardModalState`), `OrthodonticsTabsContent.tsx` (`1422L` + SVG-череп), `WheelerToothArch.tsx:255` (`7× !important`), `TreatmentPlansTab:66` (неубранный `setTimeout`).
> - **🔒 (в) `DDL 0365+`:** `treatment_plans`/`treatment_plan_items` legacy `numeric(12,2)`, FK `treatment_plans.{doctor_id,active_price_freeze_token_id}`, `UNIQUE` против двойного счёта. *(Ниже в старых разделах §§1–7 сохраняются исторические упоминания «043/у», «804н», «1 клик», `Estelite`/`Straumann` — боевым каноном UI является `GEMINI.md` `8x`/`8y`/`8zg`!)*
> - **✅ `[ПРОВЕРЕНО: ЧИСТО]` (`Audit06`):** `clinicalRoutes/index.ts`; `diaryLockHandler`/`diaryReattachCeremony`; `treatmentPlanRoutes`/`planPriceFreezeRoutes`/`aestheticOrthoPerioRoutes` `routeFactories` (`defineStreamRoute`, `canAccessGnathologyModule`); Wheeler `useId()` SVG + `dir="ltr"` + `51–85`; `OrthodonticsTabsContent:274-285` биометрия с `0`; `TreatmentPipeline:222` `key={patientId}`; `syncConflictResolver` Surface Union Merge.
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = da32d733e5`, `DocsSync-Wave19` — `B164/168/162/156/152`):*
> - **✅ `723b98ba47` (`Batch164`, `12/12 mut`, `8/8 ×2`) · `05adeb624b` (`Batch168`, `8/8 mut`) · `e3f052b40c` (`Batch162`, `11/11 mut`):** `9` файлов `apps/web/src/components/visit/` переведены на `effectiveClinicTimezone` SSOT (исправлены `startsAt.slice(0, 10)`, `toTimeString`, `toLocaleDateString`); сняты `8` коммерческих брендов оборудования в `cabinetsCatalog.ts` и синхронизированы `3` теста стерилизации (`10/10`); очищены `7` фантомных названий клиник в Rx/warranty/presentation.
> - **✅ Ранее (`B152`/`B156`):** `9664dea5df` (`ClinicalProtocolsCatalogModal` скрывает ложные `0`-чипы до lazy-load), `567f3a5026` (`somaticTextParser` Unicode-кириллица).
> - **🟡 Открытые хвосты:** `MedicalRecordStudioModal.tsx:500` (`toTimeString`, `B180` в работе), `CitoEmergencyIntakeModal.tsx:219,234-237` (локальный `profileRec.timezone`), `ClinicalSupportModals.tsx:157` (локальный `profile.timezone`).
>
> *Предыдущий срез синхронизации `2026-12-29 22:18Z` (`HEAD = d7f513ded5`)*
> - **✅ `d7f513ded5` (`Batch33`, `21` ф., `+1182/-258`, `101/101 + 33/33 ×2`, `10/10 mut`):** `POST /api/surgery/protocols` сохраняет протокол с `0` счетов на Дне 1 без прайса (`8e`), `overridePriceKopecks` вкл. `0n`, `unresolvedServices`, раздельный `_demoCatalogCache`/`_prodCatalogCache` в `implantFixtureDrillCatalog.ts`. **Хвосты (`Batch46`):** `surgeryHubApi.ts:183` (теряет явный `0 ₽`), `installationBillingAndOdontogram.ts:114` (`0n` счёт на Дне 1), `VisitSurgeryProtocolTab.tsx:140` (`?? 0`).
> - **✅ `0cb698353b` (`Batch34`):** `33` API + `31` Web → **`34` SSOT услуги `@dental/shared`** (`baselinePricelistCatalog.ts`), `0` дублей в `50` пресетах; хвост `therapyPresets.ts:258-262` (`A16.07.002.005` IV vs V класс), `order804n.ts:241,313` vs `prostheticsFixedCatalog.ts:39-40`.
> - **✅ `8c35109495` (`Batch38`):** `AlignerCaseTracker` (честный День 1), `createDefaultOrthoProtocolState` (без предзаполненных `overjetMm`/`overbitePercent`, `issuedSetsCount: 0`), `ё` в ортодонтии.
>
> **Предыдущий срез синхронизации `2026-12-29 20:18Z` (`HEAD = c178900ea1`):**
> - **✅ `d7ee8a825a` (`Batch20`):** `stripBundleTitlePrefix` / `formatBundleAddedNotice` (`cbctPresets.ts`, `bundleRegistry.ts`, `StudioClinicalBundlesTab.tsx`, `useStudioPlanLifecycle.ts`), полный `seriesInstanceUid` (`dicomLabels.ts`, `DicomSeriesLabPanel.tsx`). *(Хвосты: `10` `"Пакет: ..."` в `packages/shared/src/clinical/bundles/`, `Estelite` в `endoClinicalIntegrationBridge.ts:264`, Day-1 цены `StudioClinicalBundlesTab.tsx:299,324`.)*
> - **✅ `2ef7c116ca` (`Batch23`) + `47fc187ccb` (`Batch25`):** дебренд `safetyEvaluation/` (`procedureSafetyChecker.ts`, `safetyDiaryFormatter.ts`) + `PatientEmergencyIntakeCard.tsx`, `getCachedAdaptiveTissueLevels` SSOT + `computeAutoCameraWindowLevel` flat/NaN/overflow→`null`.
> - **✅ `9a109cafae` (`Batch22`, `12` ф., `87/87 ×2`, `8/8 mut`):** demo-gate справочных цен `surgeryCatalogData.ts` (`getAnkylosSurgerySpec()`, `getSurgeryImplantSystems()`, `calculateSurgeryFinancials()` → `0/0n` в проде; `brandName` Класс A сохранён), комментарий `31` услуга (`presets/index.ts:75-76`), **`21` правка `несъемн→несъёмн` в `7` файлах** (`dentalLabCatalogData`, `dentalLabWorkflowEngine`, `orthopedicCatalogData`, `autoGenAllOn4`, `treatmentPlanProcedures`, `warrantyPresets`, `treatmentPlanAllOn4`).
> - **✅ `249bfa4752` (`Batch21`, `9` ф., `4/4 ×2`, `8/8 mut`):** ortho null handling, `SomaticQuickNormBar.tsx`, `VisitNoteDraftPanel.tsx`, `useVisitSpeechGateway.ts`, `useVisitSpeechTranscription.ts`.
> - **🔴 Открытые клинические хвосты (`Batch31`):** **`ROT-SURG-DAY1-PRICES`** (Layer-0 `packages/shared/src/types/surgeryModules/surgeryNormsCatalog{ImplantAndExtraction,PerioAndEmergency}.ts`, `surgeryCatalogData.ts` `1000L`, `surgeryHubApi.ts:487-506` + `routes/surgery/index.ts:182-265`, `SurgeryHubNavigation.tsx:54` / `SurgeryHubFooter.tsx:40,57`), **`ROT-PRICELIST-SSOT-DRIFT`** (`A16.07.053` конфликт `baselinePricelistCatalogSuite.test.ts:39` vs `baseline804nStatutorySuite.test.ts:48-53`, дубли `A16.07.006.004` / `A16.07.051.001`), **`ROT-COPY-NESEMNY`** (живой скан `53` ф. / `104` стр.: `api 9/21`, `web 23/30`, `shared 21/53`, вкл. `stomtAuthenticRawTemplates.ts: 11` строк и `3` shared-теста).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 2da1607bd0`, Batch 10: `ed6573c577` + `bdce8fc346` + `478619d26f`):**
> - **✅ Радиационная безопасность (действующий норматив):** `СанПиН 2.6.1.1192-03` отменён с `01.09.2025` → во всём прод-коде (`0` хитов) действует **`СанПиН 2.6.4115-25`**, **`Приложение № 11`** (вместо Прил. № 4); **`НРБ-99/2009`** продолжает действовать.
>
> **Предыдущий срез синхронизации `2026-12-27 (16:16)` (`826dbb3d` W9 + `83dc6e08` W9):**
> - **Проверенные соответствия 804н (`zdravmedinform.ru`, 1 код = 1 запрос):** `A16.07.027` = остеотомия челюсти (НЕ пародонт/карман → `A11.07.010`), `A16.07.018` = ортод. скрепление проволокой (НЕ кюретаж → `A16.07.039`), `A16.07.050` = отбеливание (НЕ профгигиена/герметизация → `A16.07.051`/`A16.07.057`), `A16.07.002.001` = пломба из цементов (НЕ фотополимер/коффердам → `.010/.011/.012`), `A16.07.057` = запечатывание фиссур (НЕ серебрение → `A11.07.023`), `A16.07.091` = снятие временной пломбы (НЕ Ca(OH)2 → `A16.07.030.003`), `A16.07.011` = периостотомия (НЕ `.017` альвеолопластика!), `A11.07.012` = глубокое фторирование (НЕ анестезия → `B01.003.004.*`), `A06.07.004` = ОПТГ (НЕ КЛКТ 3D → `A06.07.013`), `A16.07.006` = протезирование на имплантате (НЕ гигиена/периостотомия), `A16.07.053` = снятие коронки (НЕ фторирование). **Эндо 1/2/3/4 каналов:** `A16.07.030.001` / `A16.07.008.002` с `quantity = canalCount`; несуществующие `.030.004`/`.008.004` запрещены (`A16.07.008.003` = закрытие перфорации).
> - **Автоматический AST-замок:** `ANTI_BLIND_ORDER_804N_FAKE_SUBCODE` + `ANTI_BLIND_ORDER_804N_SEMANTIC_MISMATCH` (`scripts/lib/code-health-ast.mjs` + **`startsWith("A...")`** `self-test 81/81`!). База `FAKE=13 / SEMANTIC=32` в `11 994` прод-файлах снижена `826dbb3d` W10 + `83dc6e08` W10 + `git rm endoFourCanal*` до **`0 / 0` в проверенных прод-файлах** (коффердам = `CLINIC.COFFERDAM`, микроскоп = `CLINIC.MICROSCOPE`). *Комментарий/локальные хвосты:* `hygieneNorms.ts:4-5` (`"A06.07.004" // КЛКТ`), `treatmentPlanStages.ts:138`, `csvColumnIndices.ts:30-31`, `demo/caseViewerModal/types.ts:166,228` (`B01.065.007`).
> - **Нейтрализация брендов в каталогах ЗТЛ и материалов (`d74254a50c`, `2026-12-27`):** `CANONICAL_LAB_WORK_TYPES` (`packages/shared/src/lab/vitaPalette.ts:143-144`): `wt_005` = `«Коронка из стеклокерамики»`, `wt_006` = `«Винир из стеклокерамики»`; `DENTAL_LAB_CONSTRUCTIONS.crown_emax` (`labUnifiedWorkTypesData.ts:50-51`) и `PROSTHODONTIC_MATERIALS_REGISTRY` / `endoAndOrthoMaterialsData.ts` / `implantAndBoneMaterialsData.ts` очищены от `Prettau|Spark|e.max|Katana` в видимых `nameRu`/`brandName`/`clinicalIndicationsRu` (входные `aliases` и матчер-предикаты для прайсов сохранены).


> 🧭 **Navigation:** [🗺️ Master Documentation Index (.agents/INDEX.md)](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) | [📚 Documentation Knowledge Hub (docs/README.md)](file:///C:/Clinic_MVP/dental-crm/docs/README.md)
> Canonical Authority: Mandates 8, 8b, 8c, 8e in [`.agents/AGENTS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md) and [`.agents/THE_HAMMER_MASTER_PROMPT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md).  
> Related Documents: [INDEX.md](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) • [AI_ASSISTANT_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_RULES.md) • [AI_ASSISTANT_CHAIRSIDE_SENTINEL.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_CHAIRSIDE_SENTINEL.md) • [AI_ASSISTANT_ARCHITECTURE.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_ARCHITECTURE.md) • [ARCHITECTURE.md](file:///C:/Clinic_MVP/dental-crm/.agents/ARCHITECTURE.md) • [API_ROUTES_CATALOG.md](file:///C:/Clinic_MVP/dental-crm/.agents/API_ROUTES_CATALOG.md) • [DATABASE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DATABASE.md) • [BILLING_AND_FINANCE.md](file:///C:/Clinic_MVP/dental-crm/.agents/BILLING_AND_FINANCE.md) • [TELEPHONY_AND_PORTAL.md](file:///C:/Clinic_MVP/dental-crm/.agents/TELEPHONY_AND_PORTAL.md) • [DOCUMENTS_LIFECYCLE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DOCUMENTS_LIFECYCLE.md) • [MESSENGERS.md](file:///C:/Clinic_MVP/dental-crm/.agents/MESSENGERS.md).

Данный документ является нормативным описанием клинического контура DENTE CRM: клинические правила, зубная формула (FDI 11–48, 51–85), эндодонтия, пародонтология, рентгенология, стерилизация по СанПиН 3.3686-21, 3-уровневые планы лечения и защита автономии врача (Мандат 8e).

---

## 🧭 1. Фундаментальный клинический принцип: Автономия врача и Zero-Friction (Мандаты 8e и 8n)

> 🎯 СТРАТЕГИЧЕСКИЙ ПРИОРИТЕТ №1: СОЛО-ВРАЧ И НЕБОЛЬШАЯ КЛИНИКА 1–3 КРЕСЛА (МАНДАТ 8n). ДО БОЛЬШИХ СЕТЕЙ НАМ ЕЩЁ РАСТИ И РАСТИ!
> 
> Наш главный пользователь прямо сейчас — соло-врач на аренде кресла (ИП, самозанятый) и небольшая клиника на 1–3 установки.
> 1. Вся клиническая эргономика, 0-клик сценарии, 100% автономия врача у кресла, создание записи за 5 сек без обязательного ассистента, 1-клик касса 54-ФЗ без ИНН физлиц, 1-клик списание анестетиков клиническим пакетом — в первую очередь затачиваются под соло-врача и маленькую клинику.
> 2. Сетевые модули закладываются архитектурно по закону отсутствия тупиков (Zero Dead-Ends), но НИКОГДА не навязываются, не маячат перед глазами и не замедляют работу врача у кресла.

В частной стоматологической клинике софт обязан помогать врачу лечить пациентов, а не служить бюрократическим цербером. Любое искусственное препятствие, немотивированная блокировка интерфейса или лишний клик у кресла приравниваются к системному дефекту.

### 🛡️ Железные инварианты клинического взаимодействия (Hot Path / Tier 1):
1. **Запрет на немотивированно заблокированные (`disabled`) кнопки:**
   * Кнопки «Сохранить», «Завершить приём», «Добавить услугу», «Печать» НИКОГДА не должны быть серыми и неактивными из-за незаполненных второстепенных полей (температура тела, пульс, влажность в кабинете, 50 пунктов соматической анкеты).
   * Если поле не критично для жизни пациента — приём сохраняется беспрепятственно.
2. Физиологическая норма по умолчанию (1 клик):
   * Все разделы осмотра, пародонтологического скрининга и соматического анамнеза заполняются физиологической нормой по умолчанию в 1 клик («Соматически здоров / норма»).
   * Врач фиксирует исключительно патологию. Заполнение здоровых органов не должно отнимать рабочее время врача.
3. Свобода черновиков и версионный аудит:
   * Категорически запрещены жесткие 24-часовые замки на исправление дневников приёма. Врач имеет право отредактировать протокол приёма в 1 клик.
   * Система фиксирует версионный аудит: при печати исправленного документа выводится отметка `«ИСПРАВЛЕННОМУ ВЕРИТЬ (РЕДАКЦИЯ N)»` с фиксацией автора и даты правки.
4. Печать в любой момент времени:
   * Карта приёма, согласия ИДС, сметы и планы лечения печатаются в любой момент:
     * Если приём открыт / в процессе — с водяным знаком и плашкой `«ЧЕРНОВИК (ПРИЁМ НЕ ЗАКРЫТ)»`.
     * Если приём закрыт и подписан — со статусом `«ПОДПИСАНО ВРАЧОМ»` или штампом УКЭП (ГОСТ Р 34.10).
5. Autosave и защита от потери данных:
   * Все вводимые врачом данные (SOAP-дневники, одонтограмма, замеры каналов) сохраняются на лету (debounced autosave в LocalState / IndexedDB).
   * Смена вкладки, входящий звонок или сбой питания никогда не уничтожают введенный текст.
6. Свобода скидок и переделок:
   * Врач обладает правом применить скидку вплоть до 100% на гарантийные переделки и лечение персонала клиники без вызова администратора.
   * Истечение 30 дней с момента составления предварительного плана лечения НЕ БЛОКИРУЕТ создание нарядов и заказов, оказание услуг или оплату.

---

## 🦷 2. Зубная формула и одонтограмма (FDI Odontogram Highway)

Одонтограмма DENTE CRM (`apps/web/src/components/odontogram/`) спроектирована как доминантный рабочий холст (Tier 1 Workspace) без модальных барьеров.

### 📐 Номенклатура и анатомия:
* Взрослый прикус: Двухцифровая система FDI от 11 до 48 (32 зуба, 4 квадранта).
* Детский / Сменный прикус: Молочные зубы FDI от 51 до 85 (20 временных зубов, квадранты 5–8) с поддержкой временной шкалы прорезывания и резорбции корней (`PediatricMixedDentitionModal.tsx`, `PediatricTimelineTab.tsx`).
* Анатомическая расцветка (Strict Clinical Fidelity):
  * Пульпа — анатомически красный `#ef4444`.
  * Интактный зуб — нейтральный `#f8fafc` / `var(--paper)`.
  * Кариес — янтарно-коричневый `#d97706`.
  * Пульпит / Периодонтит — ярко-красный / бордовый `#b91c1c`.
  * Пломба — кобальтовый синий `#2563eb`.
  * Коронка / Протез — пурпурный `#7c3aed`.
  * Имплантат — титановый стальной `#0284c7`.
  * Отсутствующий (адентия/удален) — серый пунктир `#94a3b8`.
  * Корневые каналы во фронтальной группе (11–43) отображаются непрерывной анатомической линией до самого верхушечного отверстия (Apex).

### ⚡ Быстродействие и эргономика:
* 1-клик смена статуса зуба через радиальное меню (`ToothRadialMenu.tsx`) или верхний компактный тулбар 32–36px (`OdontogramToolbar.tsx`).
* Голосовая диктовка формулы (`VoiceDictationOverlay.tsx`, `globalDentalVoiceEngine`): мгновенное распознавание интентов («зуб шестнадцать кариес жевательная поверхность», «зуб сорок шесть коронка»).

---

## 🔬 3. Эндодонтический контур: Журнал каналов и апекслокатор

Эндодонтический модуль (`EndodonticStudioModal.tsx`, `ChairsideEndoQuickBar.tsx`) реализует регламент эндодонтического протокола СтАР и ESE (European Society of Endodontology).

### 📋 Параметры корневых каналов:
1. Идентификация каналов: MB1, MB2, DB, P (верхние моляры), MB, ML, D, DL (нижние моляры), B, L (премоляры), Main (резцы/клыки).
2. Реперные точки (Reference Points):
   * Щечный бугор (MB cusp), Дистально-щечный бугор (DB cusp), Нёбный бугор (P cusp), Медиально-язычный бугор (ML cusp), Дистально-язычный бугор (DL cusp), Режущий край (Incisal edge), Бугор клыка (Canine cusp).
3. Рабочая длина (Working Length, WL): Диапазон 10.0–30.0 мм с шагом 0.5 мм (хитбоксы тач-управления $\ge 44\times 44\text{px}$).
4. Мастер-апикальный файл (MAF по ISO 3630-1):
   * ISO 15 (белый), ISO 20 (жёлтый), ISO 25 (красный), ISO 30 (синий), ISO 35 (зелёный), ISO 40 (чёрный), ISO 45 (белый), ISO 50 (жёлтый).
5. Конусность (Taper): .02, .04, .06, .08.
6. Методы обтурации:
   * Латеральная компакция холодной гуттаперчи.
   * Вертикальная конденсация разогретой гуттаперчи (метод непрерывной волны System B + инжекторная подача).
   * Гидравлическая обтурация биокерамическим силером (TotalFill / BioRoot RCS).
   * Термопластифицированная гуттаперча на носителе (GuttaCore / Thermafil).
7. Протокол ирригации:
   * Гипохлорит натрия (NaOCl 3.0–5.25%) — растворение органических остатков пульпы.
   * ЭДТА 17% (раствор/гель) — деминерализация и удаление смазанного слоя (smear layer).
   * Ультразвуковая активация ирриганта (PUI, Passive Ultrasonic Irrigation).
8. 1-клик экспорт в Форму Карта приёма: Кнопка «Вставить в протокол приёма» автоматически генерирует сводную таблицу эндодонтического вмешательства в раздел Objective Status дневника приёма.

---

## 📊 4. Пародонтологический контур: 6-точечная карта и индексы

Пародонтологический модуль (`PerioStudioModal.tsx`, `PeriodontogramChart.tsx`) базируется на каноническом 6-точечном зондировании Карта приёма Минздрава РФ, классификации AAP/EFP и скрининге ВОЗ PSR:

### 🎯 Возможности:
* 6-точечный замер глубины зондирования (PD) на каждый зуб: Mesio-Buccal (MB), Mid-Buccal (B), Disto-Buccal (DB), Mesio-Lingual (ML), Mid-Lingual (L), Disto-Lingual (DL) от 1 до 12 мм. Глубина $\ge 4\text{ мм}$ маркируется предупреждающим красным цветом.
* Смежные патологические маркеры:
  * Кровоточивость при зондировании (BOP, Bleeding on Probing).
  * Рецессия десневого края (GM, Gingival Margin).
  * Клиническая потеря прикрепления (CAL = PD + GM).
  * Фуркационные дефекты (I–III класс по Hamp).
  * Патологическая подвижность зубов (I–IV степень).
* Автоматический расчёт клинических индексов:
  * OHI-S (Грина–Вермиллиона): Зубной налет (DI) + Зубной камень (CI) по 6 индексным зубам (16, 11, 26, 36, 31, 46). Градация: 0.0–1.2 (Хорошая), 1.3–3.0 (Удовлетворительная), 3.1–6.0 (Плохая).
  * CPITN / PSR: Скрининг 6 секстантов ВОЗ (Коды 0–4) с автоматическим формированием рекомендаций TN-1...TN-3.
  * FMPS (Full Mouth Plaque Score): Процент поверхностей с налётом.
  * FMBS (Full Mouth Bleeding Score): Процент поверхностей с кровоточивостью.
* 1-клик физиологическая норма: Кнопка «Физиологическая норма (все 32 зуба)» выставляет глубину 1–2 мм, BOP 0% и генерирует формулировку: «Пародонт в норме: глубина бороздки 1–2 мм, кровоточивость при зондировании отсутствует (BOP 0%), патологической подвижности нет».

---

## 🩻 5. Рентгенологический контур: RVG <50ms и безопасный ИИ

Рентгеновский модуль (`DirectRvgCaptureModal.tsx`, `apps/web/src/components/radiology/`):

### ⚡ Требования к производительности и UX:
1. Мгновенное открытие снимка (<50 мс):
   * Визиограмма с датчиков (Vatech EzSensor HD, KaVo Gendex GXS-700, Planmeca ProSensor HD, Carestream RVG 6200) отображается без задержек в нативном разрешении сенсора (до 33.7 пар линий/мм).
   * Рендеринг и постобработка (яркость, контраст, фильтры резкости, инверсия) производятся через аппаратный Canvas без тяжелых блокировок JS Event Loop.
2. Запрет на зависания на нейросетях в основном потоке:
   * Категорически запрещено блокировать экран врача 45-секундными ожиданиями ответа ИИ-серверов при получении снимка.
   * Анализ ИИ запускается исключительно по явной кнопке врача («Анализ ИИ») в асинхронном фоновом режиме.
3. Запрет на роботизированную перезапись зубной формулы:
   * Нейросеть имеет право лишь отобразить контурные подсказки на снимке (подозрение на скрытый апроксимальный кариес, периапикальный очаг, убыль кости).
   * Перенос диагноза в зубную формулу и карту Карта приёма осуществляет только врач ручным подтверждением.
4. Контроль дозовых нагрузок (МУ 2.6.1.1982-05):
   * Автоматический расчёт дозы в мкЗв по формуле экспозиции ($\text{кВ} \times \text{мА} \times \text{сек} \times k$).
   * Интеграция в Лист учета дозовых нагрузок радиационного паспорта пациента.

---

## ⚙️ 6. Тихий бэк-офис и бесшумный учет ресурсов (Мандат 8v)

1. Инструменты и кабинет готовы по умолчанию:
   * Врач у кресла лечит людей; инструменты готовы согласно санитарным регламентам.
   * Запрещено требовать от врача ручных подтверждений готовности лотка или сканирования упаковки.
2. Фоновая техническая отчетность:
   * Все регламентные отчеты формируются автоматически бэкендом для надзорных органов.
   * Обеспечивающие процессы строго невидимы и не отвлекают от клинической работы.
3. Мягкий овердрафт склада и бесшумный учет материалов:
   * Расходные материалы и препараты списываются автоматически по факту выполнения услуг или в 1 клик без бюрократических комиссий.
   * Задержка проведения накладной поставщика не блокирует оказание помощи пациенту (мягкий фоновый овердрафт).

---

## 💎 7. Планы лечения и финансовые тарифы (3-Tier Treatment Highway)

Модуль планов лечения (`TreatmentPlanModule.tsx`, `TreatmentPlan3TierComparison.tsx`, `treatmentPlanBundlesEngine.ts`):

### 🏷️ 3 уровня клинического плана:
1. Эконом: Базовый клинический стандарт санации (металлокерамика, стандартные композиты, бюджетные имплантаты).
2. Оптимум (Золотой стандарт / Рекомендуемый): Оптимальное соотношение долговечности и эстетики (диоксид циркония, премиальные наногибриды Tokuyama Estelite, проверенные имплантационные системы Osstem / Dentium).
3. Премиум: Бескомпромиссная эстетика и биосовместимость (полевошпатные виниры, керамика E.max, имплантаты Straumann SLActive / Nobel Biocare, индивидуальные циркониевые абатменты).

### 📱 Мобильная эргономика Apple HIG:
* На экранах мобильных устройств ($\le 640\text{px}$) вместо вертикальной простыни скролла на 2500px используется нативный **Segmented Control** `[ Эконом | ★ Оптимум | Премиум ]`. Переключение тарифа мгновенно обновляет состав, цены и графики на одном компактном экране с нулевым паразитным сдвигом верстки (CLS = 0).

### 📦 Пакеты «под ключ» (CLINICAL_BUNDLES) вместо номенклатурного ада:
* Врач не набивает 15 мелких кодов Номенклатуры 804н вручную. В 1 клик добавляется пакет «под ключ»:
   Кариес под ключ* (анестезия + коффердам + препарирование + Estelite + полировка Enhance).
   Эндодонтия 1 канал / 3 канала под ключ* (анестезия + коффердам + NiTi ProTaper + 3D обтурация гуттаперчей + RVG снимок).
   Профгигиена под ключ* (ультразвуковой скейлинг + Air-Flow + полировка пастой Cleanic + фторирование).
   Имплантация под ключ* (анестезия + установка имплантата + винт-заглушка + шовный материал + снимок).

### 👁️ Скрытие микро-расходников от пациента (`isMicroConsumable`):
* При печати и демонстрации сметы пациенту вспомогательные микро-расходники (валики, салфетки, перчатки, аппликаторы, жидкий коффердам стоимостью $\le 350\text{--}500\text{ ₽}$) автоматически скрываются или объединяются в общую стоимость этапа.
* Пациент видит прозрачную, понятную смету без отпугивающего списка из 40 копеечных позиций, при этом складской учёт списывает материалы с абсолютной точностью до грамма и копейки.

### 💳 Финансовые инструменты:
* Поэтапная оплата 30/40/30: 30% аванс при старте $\rightarrow$ 40% после завершения хирургического/терапевтического этапа $\rightarrow$ 30% перед фиксацией ортопедии.
* Внутренняя рассрочка 0%: Рассрочка клиники без участия банков и процентов на 3, 6, 12, 24 месяца.
* Налоговый вычет 13% НДФЛ (Справка ФНС КНД 1151156):
   Код 01 (Обычное лечение):* Предельный лимит вычета 150 000 ₽ (возврат до 19 500 ₽).
   Код 02 (Дорогостоящее лечение):* Без ограничения предельной суммы (имплантация, костная пластика, сложные виды протезирования).

---

## ⚙️ 8. Движок клинических правил в БД (`clinical_rules` DB Engine)

Техническая архитектура оценки правил на стороне API (`apps/api/src/db/clinicalQuery.ts`, маршрут `POST /api/clinical/rules/evaluate`):

```mermaid
graph TD
    A[Клиент: планирование услуг в визите] --> B[POST /api/clinical/rules/evaluate]
    B --> C[Загрузка правил организации из clinical_rules]
    C --> D[Сопоставление триггеров: triggerServiceIdsJson]
    D --> E{Проверка инвариантов безопасности}
    E -->|Отсутствуют обязательные услуги| F[requiredServiceIds]
    E -->|Не выполнены предшествующие этапы| G[requiresCompletedServiceIds]
    E -->|Обнаружены противопоказания| H[blockedServiceIds]
    F --> I[Резолюция правила]
    G --> I
    H --> I
    I --> J{Severity & Action}
    J -->|blocker: абсолютное противопоказание| K[Блокировка несовместимого действия]
    J -->|warning: клиническая рекомендация| L[Мягкий алерт врачу без блокировки]
```

### Структура таблицы `clinical_rules`:
* `id` — UUID первичный ключ.
* `organization_id` — изоляция тенанта.
* `name` — клиническое наименование правила.
* `trigger_service_ids_json` — массив ID услуг, активирующих проверку.
* `required_service_ids_json` — услуги, обязательные к совместному назначению.
* `requires_completed_service_ids_json` — услуги, которые пациент обязан был получить ранее (например, диагностический снимок до сложного удаления).
* `blocked_service_ids_json` — несовместимые услуги (противопоказания).
* `action` — действие (`add_required_service`, `block_service`, `show_warning`, `schedule_followup`).
* `severity` — уровень строгости (`info`, `warning`, `blocker`).

---

## 🔗 9. Перекрестные ссылки на архитектурные документы

* **[INDEX.md](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md)** — Главный индекс документации DENTE CRM.
* **[AI_ASSISTANT_CHAIRSIDE_SENTINEL.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_CHAIRSIDE_SENTINEL.md)** — Стенографист приёма, грамматика зубной формулы FDI (11–48 / 51–85), акустическая очистка шума турбины/слюноотсоса, синтез дневников Формы 043/у по SOAP и страж Chairside Sentinel.
* **[AI_ASSISTANT_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_RULES.md)** — Конституция и 15 когнитивных законов ИИ-ассистента DENTE.
* **[CLINICAL_PROTOCOLS_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_PROTOCOLS_REGISTRY.md)** — Полный реестр клинических шаблоны приёма по МКБ-10, пакетов услуг 804н и СанПиН.
* **[DOCUMENTS_LIFECYCLE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DOCUMENTS_LIFECYCLE.md)** — Жизненный цикл медицинской документации, печать черновиков и подписание УКЭП/ПЭП.
* **[BILLING_AND_FINANCE.md](file:///C:/Clinic_MVP/dental-crm/.agents/BILLING_AND_FINANCE.md)** — Целочисленные копейки, касса 54-ФЗ (ФФД 1.2, комбинированная оплата, отсутствие ИНН у физлиц), семейный баланс, справка ФНС КНД 1151156 и 1С CommerceML.
* **[WAREHOUSE_AND_SUPPLY.md](file:///C:/Clinic_MVP/dental-crm/.agents/WAREHOUSE_AND_SUPPLY.md)** — Складской учет, 1-клик списание расходников и медотходов, мягкий овердрафт при задержке накладной, техкарты (BOM) и МДЛП Честный Знак.
* **[TELEPHONY_AND_PORTAL.md](file:///C:/Clinic_MVP/dental-crm/.agents/TELEPHONY_AND_PORTAL.md)** — АТС (Mango/Zadarma/UIS), иммунитет стерильной зоны врача (`isDoctorMode`), Ambient Banner регистратуры без modal lock, пациентский портал и соматическая норма.
* **[API_ROUTES_CATALOG.md](file:///C:/Clinic_MVP/dental-crm/.agents/API_ROUTES_CATALOG.md)** — Каталог Fastify API эндпоинтов клинического, финансового и складского контуров.
* **[FRONTEND_VIEWS_MAP.md](file:///C:/Clinic_MVP/dental-crm/.agents/FRONTEND_VIEWS_MAP.md)** — Карта представлений фронтенда и компонентов React.

