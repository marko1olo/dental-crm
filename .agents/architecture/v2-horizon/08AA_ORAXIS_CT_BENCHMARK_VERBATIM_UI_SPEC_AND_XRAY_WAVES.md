# 08AA — Эталонный разбор `Oraxis CT 0.4.9–0.4.12` (UI/UX, все элементы, скриншоты, алгоритмы) и волны превосходства DENTE X-Ray UI

> **Актуализация `2027-01-02` (`HEAD = ee0f759563`, `DocsSync-Wave61`):** поверх среза `2026-12-30` в `main` вошёл **`B624` (`ee0f759563`)** (`cbctAutoArchEngine.ts`, `cbctMemoryPurge.ts:18,182,256` вызывает `disposeAllUnifiedCbctSharedGlEngines()`, `UnifiedCbctSharedGlEngine.ts`, `imagingApi.ts`, `useDicomDaemonStatus.ts`, `useDicomImportManager.ts`). **Открытые хвосты `B624`:** мутант `A59-13-ignore-z-sign` `SURVIVED` (`cbctAutoArchEngine.ts:670`, `jawPresence: "unknown"`), `cbctAutoArchEngine.test.ts:237` (`15 !== 16`), и `UnifiedCbctSharedGlEngine` всё ещё имеет **`0` вызовов из живого MPR UI**; см. [`08P`](./08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md) и [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md).
>
> **Статус (`обновлено 2026-12-30`, `HEAD = 52dafa8885`, `DocsSync-Wave24` — `B238`, `B218`, `B235`, `B234`, `B226`, `B224`, `B220`, `B217` ✅ поверх `B191`):**
> - **✅ `36fae20277` (`Batch218`, `8` ф., `8/8 mut`, `5/5 ×2`, `react-hooks 0`, `ui-purity 0`):** `/decomposer CbctMprImplantStudioModal.tsx` (`1190L → 351L` + `5` ацикличных DAG-секций `studioModal/sections/*`, `0` циклов/`0` реверсов), `useMemo(sharedParams)` в `useCbctStudioExports.ts`, усилен `Zero-Leak Draft` reset.
> - **✅ `8a42c34581` (`Batch235`, `8/8 mut`, `9/9 ×2`, `ui-purity OK`) · `3a43653ced` (`Batch234`, `10/10 mut`, `7/7 ×2`, `@dental/shared` rebuilt):** `MAX_SCAN_MESH_BYTES = 100 МБ` + PLY/STL pre-alloc header guards (`cbctScanMeshLoader.ts`), безразмерный `pxEps = 1e-4` в 2D SDF (`cbctVolumeCompare.ts`), потоковый `Blob` ZIP (`CbctSecondStudyModal.tsx:261`), `batch217` `100%` overlap assert; SSOT `sanitizePrintImageUrl` (`radiologyErgonomics.test.ts` `SyntaxError → 13/13 PASS`), `filmstripTypes.ts` + `useImagingExport.ts` на `clinicTimezone`.
> - **✅ `1f9a74d5df` (`B226`, `8/8 mut`) · `240b5891a9` (`B220`, `9/9 mut`) · `8c37f53799` (`B217`, `10/10 mut`) · `7e1590c177` (`B224`, `12/12 mut`):** scale-invariant epsilon (`47% → 100%` NIfTI-1 float32) + `MAX_COMPARE_VOLUME_BYTES = 160 MB`; `/decomposer pdfEmbeddedImageExtractor.ts` (`1255L → 32L`) и `cbctTools3DActions.ts` (`1614L → 97L`); XSS-санитизация `imagingPrintTemplate.ts`.
> - **✅ `52dafa8885` (`B238`, `10` ф., `10/10 mut KILLED`, `3/3 ×2`, `check-react-hooks 3511 ф. 0`, `HEAD`):** разорван `#980` (`streamDecompress.ts → clientLogger.ts`, `131→2`, `cbctNiftiIo 134→5`, `pdfEmbeddedImageExtractor 136→7`, `AbortError` при `{ done: true }`), `/decomposer useCbctStudioModalState.ts` (`753L → 139L` + `4` DAG-модуля `studioModal/state/`, `237/237` ключей).
> - **🟡 Открыто (`B242`/`B241` + хвосты `B238`):** цикл `clientLogger → batchTransport:20 → denteRequestHeaders:15 → clientLogger`, `modalStatePureHelpers.ts:18` (`Math.abs(1.15 - 1.0) > 0.15`), `setDefaultDecompressDebugLogger` в `App.tsx`; `4` OOM-сайта `file.arrayBuffer()` (`CbctV33dStlSubpanel.tsx:75,212-213`, `sourceLoadPipelines.ts:83`, `directRvgFileValidation.ts:494`, `realDicomZipLoader.ts:41` — `B242`) + `5` сетевых `res.arrayBuffer()` без капа; `ConsultationBottomDock.tsx:122,241` и `radiologyConsultationSplitModules/*` без `clinicTimezone`; `3` `"Анализ..."` в `imaging/` (`ImagingView.tsx:316`, `DicomQuickAccessActions.tsx:50`, `ImagingViewportControls.tsx:93`); `v3f7ImplantStudioAndFocus6G.test.tsx:472,609` (`B241`).
>
> *Предыдущий статус (`обновлено 2026-12-30`, `HEAD = d134816f1d`, `DocsSync-Wave21` — `B191` ✅ поверх `B179` + `B180` + `B182` + `B184`):*
> - **✅ `12fab89831` (`Batch191`, `6` ф., `9/9 mut`, `46/46 regress`):** `/decomposer` **`dicomMultiFrameParser.ts`** (`762L → 211L` / `212L` с EOF + `4` zero-copy DAG-модуля в `dicomMultiFrame/`, макс. `cog=34`, `0 .slice()`, long-VR bounds guard, nested-`SQ` изоляция с сохранением `FunctionalGroups`). *Хвост:* перевести `dicomHeaderParser/*` на leaf `dicomMultiFrame/*`.
>
> *Предыдущий срез (`2026-12-30`, `HEAD = d3ecc3352a`, `DocsSync-Wave20` — `B179` + `B180` + `B182` + `B184` ✅):*
> - **✅ `db5b0e18ae` (`Batch180`, `9/9 mut`, `6/6 ×2`):** `cbctAreaArrowTools.ts` (перенос строк + bounds clamp, `0` `...`), `RadiologyPatientResultsList.tsx:55` (`isToday` TZ), `RadiologyPatientSearchModal.tsx:71`, `radiologyPatientSearchAndTimeline.test.tsx` (`11/11`). *В работе `B196`/`B197`:* `timelineFilterUtils:28`, `radiologyStudyFilters:18`, `executeImageIdsCbctLoad` cancel, `cbctMetaNrrdIo.ts` (`1050L`).
> - **✅ `8d3aa0f0b4` (`Batch179`, `10/10 mut`, `12/12 ×2`, `batch88 843/46 PASS`) · `e77c33677c` (`Batch182`, `8/8 mut`, `116+` тестов PASS):** `/decomposer` **`useCbctDicomLoader.ts`** (`1240L cog 424 / maxFn 404 → 285L` фасад `cog 27` + `5` DAG-модулей в `mpr/dicomLoader/`, `0` циклов, `0` лишних копий `Int16Array`, `6` edge-фиксов abort/`body.cancel`/superseded/unmount); `/decomposer` **`dicomSliceHeaderParser.ts`** (`780L cog 1329 → 109L` фасад + `4` zero-copy DAG-модуля в `dicomHeaderParser/`, max `cog=41`, `0 .slice()`, long-VR bounds-guard). *Хвосты:* **`dicomMultiFrameParser.ts` (`762L`, в работе `B191`)** + nested-`SQ` при `i += 2`, `res.body.cancel()` в `executeImageIdsCbctLoad` (`sourceLoadPipelines.ts:248`), соседи (`mpr/cbctMetaNrrdIo.ts` `1050L`, `mpr/cbctNiftiIo.ts` `839L`, `studioModal/useCbctStudioController.tsx` `1086L`, `CbctMprImplantStudioModal.tsx` `1190L`).
>
> *Предыдущий срез (`2026-12-30`, `HEAD = b35fa0e63c`, `DocsSync-Wave19` — `B172/166/161/162/173` ✅):*
> - **✅ `123985f0c3` (`Batch172`, `14/14 mut`):** сняты последние `3` non-CSS `#2dd4bf` (`IntraoralScan3DViewerModal.tsx`, `endoCanalRenderer.ts:87` `#5eead4`, `TmjAxialGuideCard.tsx:187,236`).
> - **✅ `a44f14a606` (`Batch166`, `31` ф., `+1977/-19`, `12/12 mut`, `6/6 ×2`):** **`08AA-W1`** sidecar persistence (`panoTiltMode`, `panoSharpnessAmount`, `panoHeightMm`, `panoLayerOffsetMm`, `.strict()` Zod, сохранение `isManual`); **`08AA-W5b`** инструменты `R` (`area`, Shoelace `мм²`) и `T` (`arrow_label`, `CbctArrowLabelPrompt` Darkroom + `useOverlayEscapeStack` + `ImagingViewerAnnotation`) на ортогональных MPR-срезах (`axial`/`coronal`/`sagittal`); **GLSL-фикс** в `cbctPanoramicMprShaders.ts:379,407` (`max(softVacHU + ..., u_airCutoffHU + ...)` — устранена `smoothstep` инверсия при `u_airCutoffHU <= -1000`). *Хвосты `B166`:* `R`/`T` пока не работают на `panoramic`/`cross_section` (`curvedOverlay`/`curvedViewport`); глобальные горячие клавиши `R`/`T` остаются `rotate`/`soft` при закрытом flyout; `cbctAreaArrowTools.ts:225` обрезает подпись канваса `>34` символов с `...` (`:232` возвращает объект).
> - **✅ `aae88d40d7` (`B161`, `14/14 mut`) · `e3f052b40c` (`B162`, `11/11 mut`) · `7ba8ae2a6f` (`B173`, `9/9 mut`):** nerve darkroom RGBA тест (`cbctTwoClickNerveTracing.test.ts`); починен `apps/web/src/tests/visiographFindings.test.ts`; в `radiologyPatientSearch/utils.ts` сняты фантомные даты и актёры через `@dental/shared` datetime. *Хвосты `B173`/`B180`:* `radiologyPatientSearch/utils.ts:107` (`specialty: "Стоматолог-терапевт"` — нет поля в DTO `ImagingStudy`); `RadiologyPatientResultsList.tsx:55` (`"2026-10-03"`), `RadiologyPatientSearchModal.tsx:71` (`clinicTimezone`), `radiologyPatientSearchAndTimeline.test.tsx:155` (`B180` в работе).
>
> *Предыдущий срез (`2026-12-30`, `HEAD = origin/main = 567f3a5026`, `DocsSync-Wave17`)*
> - **✅ `34695ec9ef` (`B150`, `14/14 mut`) · `17587c5918` (`B154`, `14/14 mut`) · `e27b8ce04e` (`B153`, `13/13 mut`):** `CbctNerveTracingHud.tsx` переведён на `--primary-fg`; `cbctNerveWorkerBridge.ts`/`cbctStudioSyncChannel.ts`/`cbctReportSnapshots.ts` на RFC 9562 UUIDv7 (LAN HTTP safe); `CephalometricAnalysisModal.css`/`hotFolderIntakeDock.css`/`mobileRadiology.css` очищены от `bg primary/teal + #fff` и `#0d9488`. *Хвосты `Wave17`:* `cbctTwoClickNerveTracing.test.ts:112,136`, `apps/web/src/tests/visiographFindings.test.ts:204`, `W1` sidecar / `W5b` `R`/`T` в очереди **`Batch166`**.
> - **✅ `3402fc31aa` (`Batch136`, `8` ф., `+991/-115`, `10/10 mut`, `4/4 ×2`) — PUSHED:** смонтирован честный darkroom **`cbct-clipped-voxel-badge`** (`>0` only, `15.7:1`) в `CbctMprViewportsGrid.tsx`, проброшен `clippedVoxelCount` через loader/multiframe/worker/sync LOD с **`1 Int16Array alloc`**, выровнен `cbctRomexisHud.test.ts` (`'10 мм'`). *Открытый хвост (`B152`):* `dicomProgressiveLod.ts` + `mpr/data/CbctDataPanel.tsx` (`0` хитов `clippedVoxelCount`).
> - **✅ `598a3b7a06` (`Batch137`, `21` ф., `8/8 mut`, `51/51 ×2`) — PUSHED:** `RadiologyReferralPreviewPane.tsx:75` QR (`w-16 h-16 p-2 data-preserve-white`), `ImagingStudyListEmptyState.tsx:93`, `imagingEmptyStateHonesty.test.tsx` + `scanner:117`. БОЕВАЯ СПЕЦИФИКАЦИЯ И ПЛАН ВОЛН. Записано **1:1 по всем 12 скриншотам владельца**, релиз-нотам `0.4.10–0.4.12` и подтверждённым MIT-спекам `research/oraxis_ct_reference/extracted_specs/*.md` (`SPDX: MIT`, `Copyright (c) 2026 Владислав Фисенко, Юрий Понык`, `SHA-256: af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5`, **с явным разрешением декомпиляции**).
> - **✅ `c90ed9eafa` (`Batch117 / W0c-2b`, `4` ф., `+940/-72`, `9/10 mut`, `7/7 ×2`) — PUSHED:** FOV-адаптивные `adaptiveBoneTails.ts` + `ridgeViterbiArchSolver.ts` (`halfU`) + connected `H5c` ramus continuation + circular FOV vacuum trim в `opgR4SynthArch.ts` (сняты `2` non-null assertions); слепой **`flash 18/20 = 90.0% REAL_DIFF`** (`6/6 FULL`, нюанс `C04_DIST_R`/`C02_DIST_R`); тайминг-флак `cbctAutoArchAndNervePath.test.ts:349` (`84.3ms vs <=80ms`); **`DeepSeek 4.1` LOCKED до решения владельца**.
> - **✅ `b87121016c` (`Batch126`, `129` ф., `10/12 mut`, `6/6 ×2`) — PUSHED:** `radiology/` `135 → 3` ф., каскад `cbctTunerStyles.css:10` `@layer components`, `mobileRadiology.css`/`rvgDarkTheme.css` `9× #0d9488 → #0f766e` (`0` `#0d9488`), `MobileFilterPopover.tsx:45,79,90` `min-h-[44px] h-11`; предсуществующий фейл `cbctRomexisHud.test.ts:237` (`'10 mm'` vs `'10 мм'`).
> - **✅ `ac2ca74277` (`Batch133`):** `DiagnosticsCbctSection.tsx` переведён на динамическую цену `resolveRadiologyPrice` без `3 800 ₽` и без `Picasso/Ez3D`.
> - **✅ `219d825eaa` (`Batch119 / W0c-2c + W0c-1b`, `15` ф., `+847/-168`, `11/11 mut`) + `5c14a5b05f` (`Batch115`, `11/11 mut`) + `19cc664a6b` (`Batch122`):** расширен `affineGain` (`[0.02..0.85]`/`[1.15..5.0]` + finite guards) в `cbctAutoArchV2Contracts.ts:439`; `resolvePanoramicSoftVacHU` вынесена в leaf `cbctLutMath.ts` + фикс инверсии `hybridEdge1`; добиты остатки `W0c-1b` (`12→6.5 мм` в `cbctArchProjectionMath.ts`, `autoArchSplineV2.ts`, `cbctPanoramicCpuEngine.ts`, `doctorCbctSettingsDefaults` + graphite `DoctorCbctSettingsModal.tsx`); добавлена `Int16 clippedVoxelCount` телеметрия *(ещё без `dicomMultiFrameLoader.ts` / UI-бейджа в `useCbctDicomLoader.ts`)*; `CbctProblemReportModal.tsx` обновлён в `B122`.
> - **✅ `d09fcf79e3` (`Batch104+105 / W0c-2a`, `14` ф., `20/21 mut`) — адаптивный `minHeightMm` + `shouldClampZ > 0` + русская запятая `6,5 мм`:** слепой `flash 614563e9` **`F1 9/10`, `F2 8.5/10`, `F6 8.5/10`**, **`blkRows 35–42% → 0–0.64%`**, `C01/C04/C11 maxAbsDiff=0`, `resolvePanoramicSoftVacHU`, `escapePriority+2` (`CbctProblemReportModal`).
> - **✅ `2eefd41dfc` (`Batch90 / W0c-1`, `15` ф., `13/13 mut`) + `f00a376668` (`1` ф.) + `65f19ec286` (`B107`) + `3ace3ec242` (`B100`):** дефолт/сброс/`16` пресетов плотности переведены `12.0 → 6.5 мм` (сохранены `endo 4.0`/`mip 16.0` и legacy `12mm` sidecars); фикс `CbctLeftToolDock.tsx:8`; darkroom-палитра `--palette-graphite-*` и hover leak в `DoctorCbctPreviewCanvas`; darkroom slider tokens (`DoctorCbctWindowSliders`/`DoctorCbctThicknessSliders`). *Закрыто в `B117 c90ed9eafa`:* `W0c-2b` (`adaptiveBoneTails`); *закрыто в `B119 219d825eaa`:* `W0c-2c` + `W0c-1b` (`cbctAutoArchV2Contracts:439`); *контроль:* `Int16Array C01 calMax=29548/32767` + `clippedVoxelCount` UI-бейдж + `C04_DIST_R`/`C02_DIST_R`. **`DeepSeek 4.1` LOCKED до решения владельца!**
> - **✅ `1065f28663` (`Batch86`, `10` ф., `+723/-61`, `9/9 mut`) — WebGL2 R4 parity + `Escape`-стек:** `cbctPanoramicMprShaders.ts` переведён на C¹ `applyMetalShoulderRollOff` + чёрный вакуум + `pow`/`spacing`/`normal` guards, вылечен `softVacHU=-1450`, `Escape` в КТ-студии через `modalBackStack`, двойной контракт `v3f7:269`.
> - **✅ `8ad597dfd3` (`Batch91`, `40` ф., `12/12 mut`):** `useCbctDicomLoader.ts` переведён на единый `isAbortError` в `@dental/shared/src/utils/abortError.ts`.
> - **🔬 `W0c` прод-верификация (`manifest_w0c.json`, `RSS=693.1 MB`, `clamp16=0`, 152-ФЗ PASS):** `12.0 → 6.5 мм` — `lapRoots 5.53→7.55 (+36.5%, 11/11)`, `sobelApprox 64.44→79.40 (+23.2%)`, `sobelDistal R/L +20.1/+21.1%`, `sobelAnterior +30.1%`, `wallMs 1401→944 ms (1.48×)`, слепой **`flash 1/19 → 18/19 (94.7%)`**, `flash_lite 7/19 → 12/19 (63.2%)`. **`4` прод-бага (`B90 W0c-1 ⏳`):** `panoThicknessMm: 12.0` (`cbctLutMath:592`, `cbctArchProjectionMath:143,208,221`; в `cbctDensityPresets.ts` все `17` строк на `HEAD` уже `6.5`), `minHeightMm: 55.0` (`cbctPanoramicGeometry:362-363`), `adaptiveBoneTails:47,87,97` (`-9.7..-70.9 мм` `11/11`), `cbctAutoArchV2Contracts:439` (`affineGain` clamp `0.15`). **`DeepSeek 4.1` LOCKED до `PASS flash` на `F1/F2/F6/C08` после `W0c-2`!**
> - **✅ `59fb037712` (`Batch73`, `20` ф., `+1546/-34`, `10/10 mut`) — `08AA-W1` проводка ЗАКРЫТА по коду:** подключены все `15` пропсов `PanoramicWorkspace` (`CbctMprGridWorkspaceRenderer.tsx`), `tilt`/`height`/`offset`/`sharpness` переданы в `R4_SYNTH` (`maxAbsDiff=0` по умолчанию), живой пересчёт `remeasureArchCurveAdaptiveTrough` на `pointerup` / `Clear→Draw` с сохранением `isManual`. *Хвосты:* sidecar persistence для `panoTiltMode`/`panoSharpnessAmount`/`panoHeightMm`/`panoLayerOffsetMm`; `cbctPanoramicCpuEngine.ts:643` (`softVacHU` в non-R4 slab).
> - **✅ `f5a7c9e210` (`Batch76`, `13` ф., `9/9 mut`) — `W6` смонтирован:** `CbctProblemReportModal` встроен в шапку (`CbctHeaderBar.tsx`) и мобильное меню (`CbctHeaderStudioMenu.tsx`), darkroom-токены исправлены в Light/`sakura`/`warm_sand`. *Хвост `W5`:* `R`/`T` (`area`/`arrow_label`) без drawing handlers (`CbctMeasurementFlyout.tsx:38,40,55,57`).
> - **✅ `5588bf7d75` (`Batch83`, `36` ф., `8/8 mut`):** `electron/src/imagingFilenameParser.cjs` (`35/35` CJS parity против `@dental/shared`). *Хвост:* `useCbctDicomLoader.ts:58` (клон `isAbortError` мимо `apps/web/src/lib/abortError.ts`).
> - **✅ `W0b-R4` `R4_SYNTH ACCEPT 8.6/10` (`07ffd00a` + слепой критик `d1da1829`, `manifest_w0b_r4.json`, `152-ФЗ CLEAN`) + `Batch55` прод-порт ✅ `a0ed963427` (`13` ф., `+3132/-114`, `12/12 mut`, `RSS=367MB`, `SHARED_TSC_EXIT=0`):** `foldCount=0` **`11/11`**, `halo=0%`, `affine<=1 LSB`; **`compressMetalHuForOpg` и `24/255` air fog удалены из CPU/shared**. *Хвосты:* legacy WebGL2 `cbctPanoramicMprShaders.ts:111,310,437`, `cbctLutMath.ts:592` (`panoThicknessMm: 12.0`), `v3f7CbctAutoArchV2StressPhantoms.test.ts:269`, `scratch/render_cbct_ablation_v8_sharp_roots.ts`, `cbctPanoramicCpuEngine.ts` (`946L` `/decomposer`). **`DeepSeek 4.1` СТРОГО ЗАЛОЧЕН!** *(Подробности — в `CBCT_VLM_COLLAGE_*.md §13.25–13.27`.)*
> - **🔴 Исторический статус разрывов (`Scout b7434746`, `2026-12-30` — `W1`/`W6` закрыты в `B73`/`B76`, остаток `W5` ниже):**
>   * **`W1` (в работе `Batch73`):** `CbctMprGridWorkspaceRenderer.tsx:266-286` **НЕ передаёт 15 готовых пропсов** в `<PanoramicWorkspace>`; `useCbctStudioArchReconstruction.ts:144-169` **НЕ пробрасывает** `enableAnteriorTilt` / `panoHeightMm` / `panoLayerOffsetMm` / `sharpnessAmount`; `cbctArchProjectionMath.ts:212-303` **НЕ переизмеряет** толщину слоя при drag; `resolveR4SynthSigmaMm` (`cbctPanoramicR4Adapter.ts:68-80`) игнорирует `enableVariableTrough`.
>   * **`W5` (в работе `Batch76`):** в `CbctLeftToolDock.tsx:464-470` нет `R` (`area`) и `T` (`arrow_label`); в `CbctHeaderFileMenu.tsx` нет «Печать 1:1 (PDF)» и «Видео вращения 3D».
>   * **`W6` (в работе `Batch76`):** `CbctProblemReportModal.tsx` жив, но не смонтирован в `CbctHeaderBar.tsx` / `CbctMprImplantStudioModal.tsx`.
>   * **`W8`:** `DesktopResilienceSection.tsx:121-220` **уже подключён** (`[ПРОВЕРЕНО: ЧИСТО]`).
> - **🔬 `CBCT-Hist-Forensics` (`REG-1..REG-5` + вердикт `a83c1857`) & `W0b-R3 v2` (`4dee24fb REJECT`):** (см. `CBCT_VLM_COLLAGE_*.md §13.24`).
> **152-ФЗ (обезличивание):** реальные ФИО пациентов со скриншотов владельца в репозитории заменены на `[Пациент А]` и `[Пациент Б]`.
> **Контекст квоты при записи (`2026-12-29 ~17:16Z`):** 11/12 субагентов поймали `HTTP 429 RESOURCE_EXHAUSTED` (сброс через ~4ч 42м) + рестарт сервера остановил фоновые демоны (`vite:5173`, `api:4100`). Вся работа ниже — готовые Disjoint-ТЗ для немедленного запуска после сброса квоты (либо последовательного исполнения).

---

## 1. Дословный разбор релиз-нотов `Oraxis CT 0.4.10–0.4.12` (скрины `media_1798563812317`, `media_1798563831875`)

### Диалог обновления (`Вышла новая версия Oraxis CT 0.4.12`)
- **Подзаголовок:** `У вас версия 0.4.9. Пациенты, снимки и настройки останутся на месте. Размер загрузки 135,3 МБ. Если после обновления что-то перестанет работать, прежнюю версию можно вернуть в окне «О программе».`

### `0.4.12` — Что нового (8 пунктов)
1. `Сравнение двух КТ: программа сама совмещает снимки по костям черепа. До и после в двух цветах, что совпало, цвета кости`
2. `Точность совмещения в миллиметрах написана в каждом окне`
3. `Кости: сдвиг подбородка, обоих мыщелков и челюстей в мм, с направлением`
4. `Мыщелки: правый и левый на экране сразу, сбоку, спереди и сзади`
5. `Зубы: сдвиг каждого зуба на зубной формуле, отдельно коронка, верхушка корня и наклон`
6. `Срезы двух КТ листаются вместе: наложение, шторка, рядом, по очереди`
7. `Одна полоса загрузки с шагом и оставшимся временем, расчёт можно остановить`
8. `Отчёт PDF, PNG и таблица CSV, можно без имени пациента`

### `0.4.11` — Производительность и стабильность (5 пунктов)
1. `Срезы: при прокрутке изображение чёткое, как в покое`
2. `3D: при повороте чётче и быстрее`
3. `Папка с несколькими КТ: нужно меньше памяти`
4. `Долгая работа: программа не замедляется за часы`
5. `«Сообщить о проблеме»: видно, где программа замедлилась`

### `0.4.10` — Надёжность обновлений и первого запуска (2 пункта)
1. `Первый запуск после установки или обновления: если он идёт дольше обычного, программа говорит об этом на окне`
2. `Обновления: программа принимает только файлы с подписью Oraxis и скачивает их с сайта ораксис.рф, с места...` *(на скрине обрезано на «с места» — докачка с места обрыва / HTTP Range).*

---

## 2. Поэкранная опись всех элементов `Oraxis CT 0.4.9` (скрины владельца, 1:1)

### 2.1. Глобальный каркас (верхние 2 полосы + нижняя строка состояния)
- **Полоса 1 (заголовок):** логотип `oraxis CT` | иконка домика (`К списку пациентов`) | выпадашка пациента `[Пациент А] ▾` + подстрока `23.03.2026 · NNT HYBPLUS · Акс из` | справа: `Снимок` | `Заключение` | `В Oraxis 3D` | **Primary `Файл ▾`** | `Сообщить о проблеме` | шестерёнка (настройки) | `?` (справка) | `Oraxis CT 0.4.9, тестовая`.
- **Полоса 2 (13 вкладок модулей):** `Срезы` | `Панорама` | `ТРГ` | `Цефалометрия` | `ВНЧС` | `Дых. пути` | `3D` | `Измерения` | `Сравнение` | `Своя` | `Данные` | `3D цефалометрия` | `Имплантация` | справа: бейдж `Тестовая версия` | кнопка `Окна`.
- **Нижняя строка состояния:**
  - Слева: координаты курсора `x 6 y -35,3 z -37,5 мм` | `плотность 603` (живой HU в точке!).
  - Центр: область действия окна/масштаба: `Окно, масштаб: все окна · с Alt одно окно` (либо `только «Аксиальный»` при локальном переопределении).
  - Справа: `[Пациент А] · 23.03.2026` | `572×572×448 · 0,23×0,23×0,23 мм · 16 бит` | `сохранено 9:04` (автосохранение сайдкара!).

### 2.2. Левая вертикальная рейка инструментов и меню `Измерения` (`media_1798564204836`, `media_1798564216137`)
- Сверху вниз:
  1. Курсор / перекрестие (активный).
  2. Толщина слоя / сдвиг среза (двойная стрелка).
  3. Окно / контраст (`O/У`), горячая клавиша **`С`**.
  4. Масштаб (лупа `+`).
  5. Перемещение (4-сторонняя стрелка), горячая клавиша **`П`**.
  6. Сетка / раскладка окон (`2×2`).
  7. Разделитель.
  8. **`Измерения`** (подменю-флайаут с треугольником):
     - `Расстояние` — **`D`**
     - `Угол` — **`A`**
     - `Площадь` — **`R`**
     - `Плотность в точке` — **`P`**
     - `Стрелка с подписью` — **`T`**
     - `Ширина гребня` — **`G`**
     - `Объём очага` — **`V`**
  9. Кривая / дуга (с треугольником подменю).
  10. Внизу рейки: слои / 3D, глаз (скрыть перекрестие и разметку для чистого снимка), сброс вида.

### 2.3. Меню `Файл ▾` (`media_1798564337839`)
- `Открыть папку КТ...`
- `Открыть файлы...`
- `Открыть снимок ТРГ...`
- `Сохранить` (`Ctrl+S`)
- `К списку пациентов`
- **Секция `Вместе с этой КТ`:**
  - `Вторая КТ для сравнения...`
- **Секция `Экспорт`:**
  - `Снимок окна в PNG...`
  - `Снимки для заключения`
  - `3D-модели в STL...`
  - `STL кости по порогу 3D...`
  - `STL дыхательных путей...`
  - `Объём в NIfTI...`
  - `Печать окна 1:1 (PDF)...`
  - `Видео вращения 3D...`
  - `Копия КТ без имени...`
- **Секция `Недавние`:**
  - `[Пациент А]   23.03.2026`
  - `[Пациент Б]   27.07.2026`

### 2.4. Экран `Панорама` (`media_1798563908081`, дубль `media_1798563910721`)
- **Основное окно `Панорама`** (вверху): `R` / `L`, фиолетовая вертикальная линия активного среза (`129,4 мм`), в углу слева снизу **`Толщина 6,5 мм · среднее`**, **`О 5140 / У 1934`**, справа снизу шкала **`20 мм`**, сверху справа иконки развернуть/закрыть.
- **Окно `Аксиальный`** (слева снизу): `A`/`P`/`R`/`L`, позиция `-13,7 мм` (дублируется у ползунка Z справа), `О 5140 / У 1934`, `20 мм`, **редактируемая синяя дуга** с **13 синими контрольными точками**, пунктирные границы слоя `6,5 мм`, метка `R` на начале дуги, фиолетовый веер 5 секущих (`-2, -1, 0, +1, +2`).
- **5 кросс-секций** (справа снизу): `-2`, `-1`, `129,4 мм`, `+1`, `+2`, в каждом окне **`Я` (язычная)** / **`Щ` (щёчная)** и шкала `20 мм`.
- **Правая панель (`Панорама` | `Планирование >`), подвкладки `Кривая` | `Срезы` | `Каналы` | `Имплантаты`:**
  - Секция **`▾ Кривая зубной дуги`** (`?`):
    - Кнопки: **`Найти автоматически`** | `Нарисовать` | `Очистить`
    - Сводка: **`Точек: 13, длина 210,3 мм`**
    - **`Наклон слоя`**: **`по зубам`** | `отвесно`
    - **`Толщина слоя`**: **`6,5 мм`**
    - **`Чёткость`**: **`2,00`**
    - **`Слой`**: **`среднее`** | `MIP`
    - **`Высота`**: **`108 мм`**
    - **`Сдвиг слоя`**: **`0,0 мм`**
  - Свёрнутая секция: **`▸ Изображение`**.

### 2.5. Экран `ВНЧС` (`media_1798564165289`, кроп `media_1798564179286`)
- **Верхний ряд (2 аксиальных окна):** `ВНЧС справа · аксиально` (`Правый`, `0 мм`, `высота 10 мм`, `R`/`L`/`A`/`P`, **`лат.`**) и `ВНЧС слева · аксиально` (`Левый`, `0 мм`, `высота 10 мм`, `R`/`L`/`A`/`P`, **`лат.`**). На каждом жёлтая **решётка из 9 косых секущих (`1..9`)** перпендикулярно длинной оси мыщелка (центральная сплошная с ручкой-кольцом поворота `○`, остальные пунктир), справа вертикальный ползунок высоты, `О 5140 / У 1934`, `10 мм`.
- **Нижний ряд (`9 + 9` косых срезов, сетка `3×6`):** слева правый сустав (`1 · лат.`..`9 · мед.`), справа левый сустав (`1 · лат.`..`9 · мед.`), в каждом тайле `S`/`I`, **`A`/`P` зеркально для П/Л** (правый: `A` слева, `P` справа; левый: `P` слева, `A` справа), шкала **`10 мм`**. Бритвенно-резкий кортикал за счёт `Толщина среза: 0,00 мм`!
- **Правая панель (`ВНЧС` | `Диагностика >`):**
  - **`▾ Суставы`** (`?`):
    - Primary **`Найти суставы автоматически`**
    - Честная подсказка: `Найдены: правый, левый (зеркально от другого, проверьте). Проверьте и при необходимости поправьте.`
    - **`Срезы`**: **`сагитт.`** | `корон.`
    - **`Шаг срезов`**: **`2,00 мм`**
    - **`Толщина среза`**: **`0,00 мм`**
  - Свёрнутая секция: **`▸ Изображение`**.

### 2.6. Окно `Вторая КТ для сравнения` и фон `3D` (`media_1798564331413`)
- **Модалка `Вторая КТ для сравнения`:**
  - `Нужна вторая КТ этого же пациента. Открытая сейчас КТ первая, «до». Загруженная вторая, «после».`
  - Дропзона: **`Перетащите вторую КТ сюда`**, `Папку КТ, ZIP или файлы с диска или флешки.`, кнопки **`Папка КТ...`** (Primary) | **`Файл...`**
  - Список **`Другие КТ этого пациента`**: строка дата + папка + кнопка **`Открыть`**
  - Кнопка **`Отмена`**.
- **Фон `3D` (костный рендер):**
  - Цветные пилюли ориентации по сторонам: `Справа` (жёлт.), `Спереди` (зел.), `Слева` (жёлт.), `Сзади` (зел.).
  - Нижний левый **3D ViewCube**: углы `45°`, грани `B`/`F`/`L`/`R`, подпись **`Свободный вид`**, быстрые кнопки **`Сверху`** | **`Снизу`**, под ним иконка режима отображения (голова/кожа/кость).
  - Правый верхний угол 3D-окна: 3 компактные иконки (куб/сечение, развернуть, глаз).

### 2.7. Вкладка `Своя`, панель `Окно` + `Качество изображения` + `Сообщить о проблеме` (`media_1798564657315`, `media_1798564658815`)
- **Метка окна:** `Аксиальный` + бейдж **`своё ×`** (независимое окно/уровень/масштаб/сдвиг с мгновенным сбросом).
- **Правая панель (`Своя` | `Просмотр >`):**
  - **`Окно`** (`?`):
    - **`Все окна`** | **`Это окно`**
    - Пояснение: `«Аксиальный»: своё окно/уровень, масштаб и сдвиг. Остальные окна не меняются.`
    - **8 пресетов плотности:** `Обзор` | `Как в аппарате` | `Весь диапазон` | `Кость` | `Зубы` | `Мягкие ткани` | `Дых. пути` | `Металл`
    - **Гистограмма тканей** с подписями прямо под шкалой: `воздух` · `мягкие` · `кость` · `эмаль` + выделенный диапазон окна!
    - **`Ширина`** (`5478`), **`Уровень`** (`2046`).
  - **`Качество изображения`**:
    - **`Резкость`** (`0,95`), **`Шумоподавл.`** (`0,00`), **`Гамма`** (`1,00`)
    - Переключатели: **`Кубическая интерп.`** | **`Инверсия`** | **`Цвет по плотности`** | **`Меньше полос от металла`**
  - Свёрнутые секции: **`▸ Толстый...`** (толщина/режим слэба), **`▸ Ориент...`** (выравнивание головы/плоскостей).
- **Захват ошибки (`Сообщить о проблеме`):**
  - Тултип: **`Нашли ошибку? Сообщите нам`** — `Если что-то работает не так, нажмите эту кнопку. Мы получим снимок окна без имён пациентов и ваш комментарий.` | `Попробовать` | **`Понятно`**.
  - При активации — яркая рамка захвата по всему периметру окна + анонимная отправка скрина + таймингов производительности (`0.4.11`).
- **Анти-паттерн (НЕ копировать в рабочий интерфейс клиники, `8e`/`8zg`):** мультяшный маскот справа снизу (`Спасибо! Ваше мнение поможет коллегам. Не забудьте отметить @oraxis_systems.`) и баннер `Работаю в Oraxis CT @oraxis_systems` — в платной медицинской CRM недопустимы у кресла (допустимо только как opt-in шеринг в демо/превью без ПДн).

---

## 3. ПОЧЕМУ У ORAXIS ОПТГ И ВНЧС «СРАЗУ ВСЁ НАХОДЯТ» — Диагноз наших слабых мест

| Узел | Oraxis CT `0.4.9` (MIT, проверено по спекам + скринам) | Где у нас проблема `[ФАЙЛ:СТРОКА]` |
|---|---|---|
| **Рендер ОПТГ** | Линейное окно `O / У` из `levels.pyd` (`Otsu + mode`), **`6,5 мм` `среднее`**, **`Чёткость 2,00`** (`O 5140 / У 1934`) — без сжатия эмали выше `1800 HU` | `apps/web/src/components/radiology/cbctPanoramicCpuEngine.ts:147-151` гонит **`compressMetalHuForOpg` (потолок `~2318 HU`!)** + `:215-243` поднимает воздух до `24/255` + мыльный широкий слэб `12–22 мм` → корни размыты, кариес и щели теряются! *(На `CT11` `W0` подтвердил `O 5170 / У 1945` vs эталон `O 5140 / У 1934`, точность `0.6%`!)* |
| **Наклон слоя ОПТГ** | **`Наклон слоя: по зубам`** (луч идёт вдоль наклона коронка→апекс по каждой колонке дуги) vs `отвесно` | `cbctPanoramicCpuEngine.ts:547-566` применяет **только 1 глобальный плоский наклон** `slopeX*dx + slopeY*dy`, без кривой Уилсона / фларинг резцов → срезает нижние моляры и/или корни! |
| **Автопоиск дуги** | `arch.pyd`: относительные пороги `0.85/0.6/0.35` от адаптивных `bone/teeth` (0 хардкода HU), 2-й проход по нормалям **`[-26, +26] мм` шаг `2 мм`**, `median(9)`, `|Δ|<6`, `_smooth` по маске пропусков, `_front_fade(10..30)`, `ramus` `watershed` + **`PAST = 12,0 мм`** | `cbctAutoArchEngine.ts` не использует `levels.pyd` напрямую, смешивает пороги и продлевает дистальные хвосты не через `watershed` ветви (`ramus`), из-за чего на части КТ хвост уходит в сторону или обрывается перед `48/38`. *Важно (`W0` `9398a825`):* `arch.pyd` недооценил получелюсть `CT9` (`93.4→51.7 мм`) и `ramusR/L=false` на `CT11` — нужен защитный guard! |
| **ВНЧС** | `2` аксиальных окна + **`9+9` косых срезов (`1..9`, перпендикулярно длинной оси головки)**, **`Толщина 0,00 мм`**, `Шаг 2,00 мм`, автопоиск + зеркальный фолбэк, `condhead.pyd` `watershed` **`SLIT = 0,9 мм`** | ✅ Закрыто в `bb59fd0858` (`08AA-W2`: `SLIT=0.9`, `arch.condyles`, `9+9` косых `0,00/2,00 мм` + `0.4.12` 3 ракурса `posterior`, `24/24 ×2`, `8/8 mut`; ждёт 4-State PNG). |
| **Сравнение КТ «до/после»** | `cmp3d.pyd` + `compare.pyd` + `cmpteeth.pyd`: авто-совмещение по основанию черепа, 4 режима, `RMSE мм` в каждом окне, сдвиг костей и зубов на формуле, 1 полоса прогресса + ETA + Cancel, PDF/PNG/CSV без имени | ✅ Подключено в `e00f0dcc50` (`08AA-W3`) + `5fb804e305` (`cmp3d` Huber-NCC/P2P ICP). `cbctVolumeCompare.ts` (**`3283L`**, кандидат `/decomposer`); `CbctCompareWorkspace.tsx` (`946L→407L`) декомпозирован на диске (`Batch15`); ждёт 4-State PNG. |
| **Свой W/L и качество** | `Все окна` \| `Это окно` (бейдж `своё ×`), 8 пресетов, **живая гистограмма с подписями `воздух/мягкие/кость/эмаль`**, `Резкость`, `Шумоподавл.`, `Гамма`, `Кубическая интерп.`, `Цвет по плотности`, `Меньше полос от металла` | Разрознено по поповерам/дроверу, нет гистограммы с анатомическими метками и независимого `Это окно` со сбросом `своё ×`. |
| **Левая рейка `Измерения`** | Чёткий флайаут с хоткеями **`D/A/R/P/T/G/V`** (`Ширина гребня`, `Объём очага`, `Плотность в точке`!), `С`/`П` прямо на иконках | Хоткеи и инструменты разбросаны, нет `Ширина гребня (G)` / `Объём очага (V)` в одном понятном меню с клавишами. |

> **Заметка по вскрытию исходников `C:\Program Files\Oraxis CT\` (MIT разрешает):** из-за немедленного `HTTP 429` (`resets ~4h42m`) слот `9398a825` не успел прогнать `PE/Capstone/JS`-выгрузку `arch.pyd` / `server.pyd` (`detect`, `tilt по зубам`, `sharpen 2.00`, точный `O/У` UI-код). **Это шаг №0 сразу после сброса квоты!** (`research/oraxis_ct_reference/RE_LAB/` уже готов).

---

## 4. ДОРОЖНАЯ КАРТА ВОЛН X-RAY UI & ПРЕВОСХОДСТВА (`08AA-W0 .. W8`)

> **Живой статус на `2026-12-29 21:00Z` (`HEAD = 2d89e376a4`):**
> - **`Batch29` ✅ `bfe27a51ac` (`8` ф., `5/5+6/6 ×2`, `8/8 mut`):** `CbctMprGridWorkspaceRenderer.tsx` `WeakMap` `volume3d` `key`, орто `«—»`/`«Не измерено»` при `trgValues===null` (сохранён `0°`), `exactOptionalPropertyTypes`.
> - **`Batch32` ✅ `2d89e376a4`:** `electron/src/ctViewerBridge.cjs` `KNOWN_CT_VIEWER_CANDIDATES` + `lstatSync` + default-on `requireTrustedSender` на `87/88` `dente:*`.
> - **`08AA-W0b-R2` слепой критик `42399dad`:** **`H4b_135 = 8.5/10`** (победитель против `H4_080 6.5`, `H4b_160 7.5`, `H3 3.5` ringing!), **`H5 = 8.0/10`** (`foldCount=0` `11/11` `±3.25`/`±7.0 мм`; ложная база `H2` в старом `manifest_w0b.json` шла с `w0_sharpen_2`). **В работе `W0b-R3`:** `linear` vs `evalClinicalCrispDejTone` vs `adaptive_midtone_lift` + `C11 >=12–15 мм` + `C08` ramus.
>
> **Предыдущий статус (`2026-12-29 20:18Z`, `HEAD = c178900ea1`):**
> - **`Batch20` ✅ `d7ee8a825a`:** полный `seriesInstanceUid` без `...` в `dicomLabels.ts` / `DicomSeriesLabPanel.tsx` + `cbctPresets.ts` `stripBundleTitlePrefix`.
> - **`W0` (`9398a825`) → `W0b` (критик `e67e0427` = `BORDERLINE`, в работе `H4b/H5` у `cda7184d`):** папка `cbct_v4_ab_lab/ablation_oraxis_arch_pano/` (`6` `1:1` коллажей, `11/11` КТ, `globalMaxRssMb=848.5 MB`, `152-ФЗ` `0` хитов).
>   * **Оценки `W0` (`4b92a241`):** `M0 4.8`, `M1 6.2`, `M2 5.9` (ringing `sharpen 2.00`), `M3_arch 6.25`, `M4 6.3`, `M4_p99 6.4`. **`W0b` (`e67e0427` = `BORDERLINE`):** `M0 4.8`, `M4_p99 6.4`, **`H3 7.8`**, **`H4 7.7`** (`u<-10=0%`, `cH=0%`, но `lapR` ниже нешарпленного `H2` + перелёт `C08` в воздух + край ветви `C01` + S-перегиб `C06`) → в работе **`H4b/H5`**.
> - **`Batch25` ✅ `47fc187ccb` (`9` ф., `71/71 ×2`, `10/10 mut`):** `computeAutoCameraWindowLevel` flat/NaN/Inf/overflow→`null`, единый frozen SSOT `getCachedAdaptiveTissueLevels` (`cbctHistogramLevels.ts` → `CbctContrastPopover.tsx`, `cbctPanoramicCurvePanelMath.ts`), `NaN` guards в `cbctDensityPresets.ts`. **Точный хвост (сверено по диску):** **`5` копий `buildGaussianKernel1D`** (`cephProfileFilters.ts:81`, `cbctHistogramLevels.ts:286` [`sigma=0→NaN`!], `cbctNerveAutoPath.ts:141`, `cbctTmjCondyleMath.ts:621` [`sigma=0→NaN`!], `archPanoramicStrip.ts:274` [не `:232`!]).
> - **`Batch21` ✅ `249bfa4752`:** стабилизирован `compare` key в `CbctMprGridWorkspaceRenderer.tsx` + `useDicomPreviewLifecycle.ts`.
> - **`V11.5f` (`9c9e8a25`, вердикт `c888acc8` = `BORDERLINE`):** `fold=0` на `11/11` и `flips=0`, НО системный долг: **«срезание и хуёвые ОПТГ так и не решены, местами регресси, размыто — смотри исторически»** (`C01 len=132.7 vs W0b 178.3`, `C11 174.2 vs 209.6/Oraxis 210.3`, стойкий `velv=1.014/1.202`, `sigma=4` хуже `2.0`, пережим резцов `C01 x≈463..535`, мыльный верх `C09`). Готовится исторический рентген-аудит **`V11.1..V11.5f` vs `W0b`**!
>
> **Предыдущий срез (`2026-12-29 19:00Z`, `HEAD = 7cbdac8ec5`):**
> - **`W0` (`9398a825`) → вердикт слепого `flash`-критика `4b92a241` → запущен `W0b`:** папка `cbct_v4_ab_lab/ablation_oraxis_arch_pano/` (`6` `1:1` коллажей, `11/11` КТ, `globalMaxRssMb=848.5 MB`, `152-ФЗ` `0` хитов).
>   * **Оценки критика `4b92a241`:** `M0 4.8`, `M1 6.2`, `M2 5.9` (ringing `sharpen 2.00`), `M3_arch 6.25` (`C03` получелюсть `-45%`, `C07`/`C04` левый крюк `90°`, `C09 -32 мм`, `C10 -25 мм`), `M4 6.3` (tilt почти косметический), `M4_p99 6.4` (лучший `CT11 #38` на `6.5 мм`, `10.0 мм` хуже — мылит фолликул/канал). **`M4_p99` в прод «как есть» ЗАПРЕЩЁН** → запущен гибрид **`W0b`** (`H1 hemi guard → H2 anti-hook tail → H3 soft knee roll-off → H4 halo-free USM 0.70–0.85`).
>   * **Конфаунд `M3b_018`:** `Math.max(0.18, nativePx)` фейково раздувал `lapR` в **`2.49–8.54×`**. На совмещённом `nativePx`: `M0` (`lapR=25.57, p50=81.73, clipHi=0%`) vs `M2` (`11.45, 43.09, halo=3.74%`) vs `M3_arch` (`11.06, 46.00, clipLo=11.18% vs 15.17%, halo=4.00%`) vs `M4` (`10.71, 48.09`) vs `M4_p99` (`14.58, 61.82, clipHi=0.83%`).
>   * **`CT11` (`O 5170 / У 1945` vs эталон `O 5140 / У 1934`, точность `0.6%`):** `#38` НЕ теряется геометрически (`M0 -0.20 мм / Δ=89`, `M3/M4 +0.34 мм / Δ=53/52`, `M4_10mm Δ=38` хуже), а тускнеет из-за линейного `mean` (`p95=122..125`; эталон Oraxis ярче собственного аксиала на `+55`, `p99=225 vs 170`).
>   * **3 жёстких запрета `W0`:** (1) `FOV`-цилиндр в Otsu ломает `CT4/5/7/8/9` (`clipLo=54–62%`); (2) `arch.pyd` недооценил получелюсть `CT9` (`93.4→51.7 мм`) и `ramusR/L=false` на `CT11`; (3) `cbctPanoramicCpuEngine.ts:147-151` `compressMetalHuForOpg` зажимает `>1800 HU` до `~2318 HU`, а `:215-243` поднимает воздух до `24/255`. **Инвариант A/B:** обязательный `matched nativePxMm` (иначе `0.18 мм` врёт в `2.5–8.5×`).
> - **`W1` Панорама UI:** ✅ код в `origin/main` **`7cbdac8ec5`** (`CbctPanoramicCurvePanel`, `CbctPanoramicCurveSlicesTab`, `cbctPanoramicCurvePanelMath.ts`, `0` мёртвых контролов, русские запятые, подсказка `О/У`, `5` кросс-секций с переворотом `Щ`/`Я` и динамической SVG-линейкой `20 мм`, `24/24`, `7/7 ×2`, `7/7 mut`, `copy-slop=0`). *Хвост:* проводка новых пропсов из `CbctMprGridWorkspaceRenderer.tsx:247` → `PanoramicWorkspace` (после вердикта `W0`) + дубль `WeakMap` (`CbctContrastPopover.tsx:118` vs `cbctPanoramicCurvePanelMath.ts:21`); **ждёт 4-State PNG**.
> - **`W2` ВНЧС:** ✅ код в `origin/main` **`bb59fd0858`** (`SLIT=0.9`, `arch.condyles`, `9+9` косых `0,00/2,00 мм` + `0.4.12` 3 ракурса `posterior`, `24/24 ×2`, `8/8 mut`; **ждёт 4-State PNG**).
> - **`W3` Сравнение КТ + Wheeler 2.5D:** ✅ код в `origin/main` **`e00f0dcc50`** + **`a9fcaa40e2`** (`Batch15`: `CbctCompareWorkspace.tsx` **`994L → 446L`** + `5` модулей, `21/21` testids, сброс `registrationRegion`, очистка `checks` баннера, `Wits=null`, `TS7053 ReadonlyMap`, `6/6 ×2`, `12/12 ×2`, `15/15 ×2`, `6/6 mut`). `cbctVolumeCompare.ts` (**`3283L`**, кандидат `/decomposer`); **ждёт 4-State PNG**.
> - **`W4` Окно/Гистограмма/8 пресетов:** ✅ ядро в `origin/main` **`fcfe4dc631`** (`windowPanel/`, `13/13 ×2`, `6/6 mut`) + **`W4b` ✅ `d48ea49c9b`** (`CbctLeftToolDock.tsx` `625L` `WL` флайаут, `CbctMprImplantStudioModal.tsx:536..1085` `volume={state.volume}`, `CbctHeaderBar.tsx:180,189-214` раздельное `NIfTI` vs `Anon copy`). **Ждёт 4-State PNG.**
> - **`W5` ViewCube/Измерения/Файл/StatusBar:** ✅ код в `origin/main` **`adefae83b0`** (`10/10 ×2`, `6/6 mut`; `R`/`T` хендлеры в бэклоге `W5b`; **ждёт 4-State PNG**).
> - **`W6/W7/W8` Багрепорт/Перф/Обновлятор:** ✅ код в `origin/main` **`0407f7f18a`** + **`d48ea49c9b`** (`windowLifecycleAndUpdater.cjs:208-235,251-255,310-348,599-603`: `Win32 1223`/TLS/`skipVersion`/`installOnQuit`; `pdfEmbeddedImageExtractor.ts` `FlateDecode` dual zip-bomb guard; `cbctBoneMeshStl.ts` Taubin; `cbctScanMeshLoader.ts` dedup; `11/11 mut`). **Ждёт 4-State PNG.**
> - **`6` закоммиченных портов незашифрованного MIT-ядра Oraxis (`SHA-256: af71f999...`, без обхода `oxguard`/`web.oxs`) + `12 → 0` неизученных `.pyd`:**
>   1. **`5fb804e305`** — `cmp3d` (`6→1.5 мм` P2P ICP `det=+1`, weighted affine Huber-NCC, `6D KDTree`, `STABLE/jaw_bone/chin`, Shepperd `move()`, `152-ФЗ`, `6/6 ×2`, `7/7 mut`).
>   2. **`7320865ae5`** — `cephoutline` (`21`-срезовый 3D-силуэт, `_more_soft` `Gs/As/Su/Sl/Mp/Gp/Cv`, `Rocabado`, `28` 2D + `90` 3D SD, `LR=4.5 мм`, `NOTE_DOUBT`, `9/9 ×2`, `8/8 mut`); дедуп фильтров **`cephProfileFilters.ts`** (`-240L`) в **`e5e703532f`**.
>   3. **`a777e75dd4`** — `teethaxes` (SSOT `cbctToothAnthropometry`, `ORAXIS_POLAR_LEAN.lower`, аффинный порог металла, `3D EDT <= 1.5 мм`, `reversedArchDirection`/`kXY`/`kZ`, `32/32 ×2`, `9/9 mut`); `deriveAdaptiveMetalBaselineLevels` (`+1024/×2.5`, `demo_cbct thr=3096 HU`) в **`e5e703532f`**.
>   4. **`35604f0387`** — `mandible/align/nerve/RST0..7` (JPEG `RST0..RST7` + ECS stuffing guard, 3D сегментация нижней челюсти `occlusal_3d`, `binary3d` + Frankfurt align, Viterbi 8-ray канал, `7/7 ×2`, `77/77 reg`, `9/9 mut`).
>   5. **`ee1c480513`** — статический разбор последних `12` MIT `.pyd` (**`12 → 0`** неизученных, `airway_server_anon_mesh_updates_spec.md`).
>   6. **`d48ea49c9b`** — **✅ закрыт P0 `152-ФЗ`:** `(0008,1048)` `PhysiciansOfRecord` (`dicomAnonymizer.ts:127`) + `SQ` + `(0028,0301)` `BurnedInAnnotation` (`:718`) + private tags, раздельное `NIfTI` vs `Anon copy` (`CbctHeaderBar.tsx:180,189-214`), потоковый `>32 MB` `Range 206/416` (`studiesFileStreamHandler.ts:540,590,636`), `FlateDecode` zip-bomb guard (`pdfEmbeddedImageExtractor.ts`), Taubin smoothing (`cbctBoneMeshStl.ts`), STL dedup (`cbctScanMeshLoader.ts`), Win32 `1223`/TLS/`skipVersion`/`installOnQuit` (`windowLifecycleAndUpdater.cjs`). *(В работе `Batch25`: `computeAutoCameraWindowLevel` flat guard + дубль `WeakMap`; `Batch16` хвост: `buildGaussianKernel1D` в `cbctHistogramLevels:260`/`cbctNerveAutoPath:141`/`cbctTmjCondyleMath:621`/`archPanoramicStrip:274`.)*
> - **✅ `V11.5e ACCEPT` (`0dc21e16`, слепой `flash`-критик):** `11/11` `7.0–9.5/10` (`C09 8.5`, `C11 9.0`, `C03 8.0`, `C05 9.5`), `C01_CURVED_AX_MAND REJECT → V11.4b`, в работе **`V11.5f`**. *(Заметка: `oxseal` нами НЕ расшифровывался — ждём вытащенный фронт от владельца.)*

*Принцип: не копировать вслепую, а **сравняться по чистоте и скорости + превзойти за счёт связки с CRM** (Wheeler 2.5D одонтограмма, PG18 история КТ пациента, план лечения, смета, AI-ассистент, мобильный `390×844`).*

### `W0` — Довскрытие MIT-ядра Oraxis + 1-факторный A/B (`ablation_oraxis_arch_pano/`)
- **Файлы:** строго `cbct_v4_ab_lab/ablation_oraxis_arch_pano/` + `ORAXIS_SOURCE_DEEP_FINDINGS.md` (0 ПДн, read-only в `C:\Program Files\Oraxis CT\`).
- **Что сделать:** (1) вытащить точные формулы `[не раскрыто]` из `arch.pyd`, `levels.pyd`, `server.pyd`, QtWebEngine JS (`tilt по зубам`, `sharpen 2.00`, `ramus watershed`, `condyles`, `ВНЧС 9 срезов`); (2) прогнать `M0 → M1 (linear levels 6.5mm mean) → M2 (+sharpen 2.00) → M3 (+arch.pyd) → M4 (+по зубам)` на всех 10 КТ (`CT1..CT10`); (3) слепой `Model:"flash"` критик + показ 4 `1:1` коллажей владельцу.
- **Приёмка:** честный PASS по всем 10 КТ (`CT5/CT1/CT3/CT4/CT7/CT8/CT9` без обрезанных моляров, мыла и гало), только потом порт в `packages/shared/src/radiology/`.

### `W1` — Панорама уровня Oraxis+ (`PanoramicWorkspace.tsx` + правая панель `Кривая | Срезы | Каналы | Имплантаты`)
- Подключить `computeAdaptiveTissueLevels()` (из `cbctHistogramLevels.ts`) → линейное окно `O / У` (`view` / `teeth` пресеты) + по умолчанию `6,5 мм · среднее` + настраиваемая `Чёткость` (`0..3`, дефолт `2,00` после `W0`!).
- Добавить переключатели **`Наклон слоя: по зубам | отвесно`**, **`Слой: среднее | MIP`**, ползунки **`Толщина слоя`**, **`Высота`**, **`Сдвиг слоя`**, кнопки **`Найти автоматически` / `Нарисовать` / `Очистить`**, живой счётчик **`Точек: N, длина X,X мм`**.
- **Превосходство DENTE:** подсвечивать FDI-сегменты из `CbctPanoramicFdiRibbon`, мгновенная синхронизация ручного редактирования дуги с локальными ширинами, уходящая в ИИ!
- 5 кросс-секций `-2, -1, позиция мм, +1, +2` с метками **`Я` / `Щ`** и шкалой `20 мм`.

### `W2` — Клинический ВНЧС `9+9` косых срезов + `condhead.pyd` watershed + 3 ракурса `0.4.12`
- **`cbctTmjCondyleMath.ts`:** барьер/watershed `STEP = 0.3 мм`, `BLUR = 0.4 мм`, **`SLIT = 0.9 мм`**, `ROUND = 0.56`, `THIN = 2.5 мм`, `HOLE = 0.75 мм` + `arch.pyd::condyles` автопоиск (`Найти суставы автоматически` + честный зеркальный фолбэк с пометкой) + PCA-угол длинной оси мыщелка.
- **`CbctTmjWorkspace.tsx`:** верхний ряд — **правый и левый аксиальный срез** с **9 косыми линиями (`1..9`, `лат.`..`мед.`)**, ручкой поворота `○` и ползунком высоты; нижний ряд — **`9+9` косых срезов** (`Толщина: 0,00 мм`, `Шаг: 2,00 мм`, свитчер `сагитт. | корон.`, метки `A/P` зеркально П/Л, `S/I`, шкала `10 мм`) + **режим `0.4.12` «3 ракурса» (`сбоку | спереди | сзади` одновременно для П и Л!)** с корректным инвертированным X-кликом на `сзади`.
- Тесты: узкая щель `0.9 мм`, анкилоз, `isDisposed`, `AbortSignal`, сдвинутые HU, `5/5` мутаций, 4-State PNG (`1440×900` + `390×844`).

### `W3` — Студия сравнения двух КТ «До/После» (`0.4.12` #1–#3, #5–#8 — ГЛАВНОЕ ПРЕВОСХОДСТВО!)
- Новый **`CbctCompareWorkspace.tsx`** + модалка **`CbctSecondStudyModal.tsx`** (перетаскивание папки/ZIP/файлов **+ автоматический список других КТ этого пациента из PG18/PACS**!).
- Подключение готового движка `cbctVolumeCompare.ts` (`3283L`, `CbctCompareWorkspace.tsx` `946L → 407L` декомпозирован в `Batch15`):
  - **1 полоса прогресса + текущий шаг + ETA + `Остановить` (`AbortController`)**.
  - **4 синхронных режима срезов:** Наложение (2 цвета; что совпало — цвет кости) | Шторка | Рядом | По очереди.
  - **`RMSE мм`** точность совмещения в углу **каждого** вьюпорта!
  - Сводка сдвига костей (подбородок, оба мыщелка, челюсти в `мм` + направление).
  - **Киллер-фича DENTE (недостижимая в standalone Oraxis):** **слой смещения каждого зуба прямо на нашей Wheeler 2.5D одонтограмме** (коронка / верхушка корня / наклон ° через `computeToothMovementDelta`, с `sure: spread < 0.5 мм`!).
  - Экспорт: **PDF + PNG + CSV** с переключателем **«Без имени пациента»** (152-ФЗ).

### `W4` — Панель `Окно` + `Качество изображения` + `Своя` раскладка + живая гистограмма
- Сегмент **`Все окна` | `Это окно`** (индивидуальный бейдж **`своё ×`** на заголовке вьюпорта + статус-бар `только «Аксиальный»` / `все окна · с Alt одно окно`).
- **8 пресетов плотности:** `Обзор`, `Как в аппарате`, `Весь диапазон`, `Кость`, `Зубы`, `Мягкие ткани`, `Дых. пути`, `Металл`.
- **Интерактивная гистограмма тканей** (`воздух` · `мягкие` · `кость` · `эмаль`) с перетаскиваемым окном `Ширина` / `Уровень`.
- **`Качество изображения`:** `Резкость`, `Шумоподавл.`, `Гамма`, тогглы `Кубическая интерп.`, `Инверсия`, `Цвет по плотности`, `Меньше полос от металла` (под реальную `cbctMetalGlareMath.ts`!).

### `W5` — Левая рейка инструментов с хоткеями + 3D ViewCube + меню `Файл ▾` + статусная строка
- Вертикальная рейка с бейджами клавиш (`С`, `П`), флайаут **`Измерения`** (`D` Расстояние, `A` Угол, `R` Площадь, `P` Плотность в точке, `T` Стрелка с подписью, `G` Ширина гребня, `V` Объём очага), глаз (скрыть оверлеи), сброс.
- **3D ViewCube** (`Свободный вид`, углы `45°`, грани `F/B/L/R`, кнопки `Сверху`/`Снизу`, цветные плашки `Справа`/`Спереди`/`Слева`/`Сзади`, переключатель кожа/кость/рентген).
- Единое меню **`Файл ▾`** (открытие папки/файлов/ТРГ, `Ctrl+S`, `Вторая КТ для сравнения...`, полный блок экспорта: PNG окна, снимки для заключения, STL моделей/кости/дыхательных путей, NIfTI, PDF 1:1, видео вращения 3D, **копия КТ без имени**, недавние).
- Живая нижняя статусная строка: `x / y / z мм` · `плотность HU` · область масштаба/окна · габариты вокселя/бит · время автосохранения.

### `W6` — Анонимный багрепорт «Сообщить о проблеме» с рамкой захвата + телеметрия скорости (`0.4.11` #5)
- Поповер `Нашли ошибку? Сообщите нам`, визуальная рамка захвата окна при отправке, **строго без ФИО/телефонов/ПДн**, прикрепление `createDiagnosticJournalRing(200)` **+ разбивка таймингов (открытие DICOM, построение дуги, FPS 3D, пик RAM)** — видно, где программа тормозит!

### `W7` — Перф-паритет `0.4.11` (#1–#4) + мульти-КТ RAM-бюджет
- Аудит резкости срезов при быстрой прокрутке (запрет мыльного low-res, который не дорисовывается в покое/при скролле).
- Ускорение и чёткость 3D-орбиты (`cbctVolume3D/`), замер FPS и качества на `low-spec` vs норм ПК.
- Папка с несколькими КТ: строгий LRU-лимит + `purgeDicomImageLoader` при переключении серии (под 4 ГБ ОЗУ / HDD).
- Многочасовой тест утечек (Canvas/WebGL2/ObjectURL/typed arrays — `0` линейного роста heap за 100 открытий/закрытий!).

### `W8` — Десктоп-обновлятор и честный откат (`0.4.10` #1–#2)
- Проверка Range-докачки и крипто-подписи артефактов обновления в `electron/src/windowLifecycleAndUpdater.cjs` + `embeddedServerSupervisor.cjs`.
- Подключить видимую кнопку отката в «О программе» / `DesktopResilienceSection.tsx` к уже существующему `dente:get-rollback-status` (под `DenteInlineConfirm` — 1 клик подтверждения).
- Понятный экран/баннер при долгом первом запуске после установки или обновления (без пустого белого окна!).

---

## 5. Жёсткие инварианты на все волны `W0..W8`
1. **0 хардкода HU / `scanId` / брендов** — всё от адаптивных уровней объёма (`levels.pyd` / `cbctHistogramLevels.ts`).
2. **4 ГБ ОЗУ / HDD** — `<= 850 MB RSS`, `CPU <= 85%`, `AbortSignal` на всех тяжёлых расчётах, 0 `readFileSync` на DICOM.
3. **4-State UI + `dente-editorial-copy` (`check:copy-slop = 0`) + Dark/Light токены + `390×844 >= 44px`**.
4. **MIT-атрибуция** сохраняется во всех файлах с адаптированной математикой Oraxis CT `0.4.9`.
5. **Замок `DeepSeek 4.1`** остаётся закрыт до прохождения слепого бенчмарка `10/10` (`flash` + `flash_lite`).
6. **Без ПДн** в коде, тестах, логах и документации; багрепорты и экспорт «без имени» проверяются тестом на вырезку ФИО/ID/дат рождения.
