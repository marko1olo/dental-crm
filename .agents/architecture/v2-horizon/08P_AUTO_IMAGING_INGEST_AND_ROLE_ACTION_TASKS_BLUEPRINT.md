# 🩻📋 Том 08P — Авто-подхват КТ/Рентгенов (`Watch Folder` + `MatchConfidenceEngine` + `Unmatched Radiology Inbox`) и Ролевой Центр Задач Клиники (`Clinical & Operational Action Inbox`)

> **Срез `2026-12-30` (`HEAD = a8ac398881`, `DocsSync-Wave29` — `B281`, `B273`, `B286` ✅):**
> - **✅ `1aaf98e0e0` (`B281`, `13` ф., `11/11 mut`, `4/4 ×2`, `49/49` regress) · `26de0f58d0` (`B273`, `10/10 mut`, `101/101` regress) · `8cf8ca06fd` (`B286`, `10/10 mut`, `53/53` regress):** сохранён `ResponseSizeLimitError` в `CbctEmptyVolumeDropzone` и `skipCorruptSlices` (`realDicomWebClient`); тексты `dicomwebRegistration` `403/503` выровнены под личный вход клинической роли; `useRecallHubActions`/`recall*Api` передают `AbortSignal` при размонтировании.
>
> *Предыдущий срез `2026-12-30` (`HEAD = 5f988ce2e8`, `DocsSync-Wave28` — `B269`, `B263` ✅):**
> - **✅ `5e4e324f15` (`B269`, `8` ф., `11/11 mut`, `7/7 ×2`, `83/83` regress) · `7e54df82c6` (`B263`, `19` ф., `10/10 mut`, `5/5 ×2`, `30/30` regress):** `maxBytes` + `cancelResponseBodyQuietly` в `realDicomWebClient.ts:147,154` и `sourceLoadPipelines.ts`, `SIZE_LIMIT_EXCEEDED` (`ResponseSizeLimitError`) в pure `cbctHumanErrorMessages.ts:25,119,141`, `cancelSliceResponseBodyQuietly` → `0/0`; `clinicTimezone` проброшен через `RadiologyConsultationSplit*`.
> - **🟡 Открыто (`Wave28`):** `CbctEmptyVolumeDropzone.tsx:16-17` (`RAW_TECHNICAL_ERROR_RE` теряет `ResponseSizeLimitError.name`) и `realDicomWebClient.ts:180` (`skipCorruptSlices` на срезе `>256 МБ`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 5d0b5266e8`, `DocsSync-Wave27` — `B253` ✅):*
> - **✅ `eedec32535` (`B253`, `7` ф., `13/13 mut KILLED`, `10/10 ×2`, `6/6` regress):** закрыты `5` сетевых `res.arrayBuffer()`/`fallbackRes.blob()` сайтов + `readResponseArrayBufferWithProgress` (`maxBytes`, `cancelResponseBodyQuietly`); `useCbctTunerData` (`MAX_CBCT_TUNER_VOLUME_BYTES = 512 МБ`, `byteLength === dimX*dimY*dimZ*2`, `minHU = 0`); `radiologyProgressiveLoader` (`loadGeneration` + `abort`); `useHotFolderScanner` (pre-read `0 B`/`256 МБ`/`64 МБ` + фикс тихого `catch`).
> - **🟡 Открыто (`Wave27`):** `realDicomWebClient.ts`, `sourceLoadPipelines.ts`, `cbctHumanErrorMessages.ts` (правятся в WT у `B269`); `useHotFolderScanner.ts:170` (`C:\\DenteDICOM\\Incoming`); `dicomZipExtractor.ts:353,360` + `runStlIcpRegistrationInWorkerOrFallback` (`CbctV33dStlSubpanel.tsx:141`) без `AbortSignal`.
>
> *Предыдущий срез `2026-12-30` (`HEAD = 1850ef0ff8`, `DocsSync-Wave26` — `B250`, `B240`, `B252` ✅):**
> - **✅ `7d1ca11461` (`B250`, `6` ф., `4/4 mut KILLED`, `5/5 ×2`, `check-react-hooks 0`) · `a392fc753b` (`B240`, `17` ф., `12/12 mut KILLED`, `4/4 ×2`, `route-factories OK`) · `1850ef0ff8` (`B252`, `17` ф., `@dental/shared` rebuilt, `11/11 mut KILLED`, `6/6 ×2`):** `setDefaultDecompressDebugLogger` подключён строго в ленивом `CbctMprImplantStudioModal.tsx` (НЕ в `main.tsx`, без раздутия cold-start!), добавлен IEEE-754 `TROUGH_TOLERANCE_EPS = 1e-9` в `modalStatePureHelpers.ts` (границы `0.85` / `0.1+1.05`); `imagingHelpers.ts` переведён на `reply?` → `createResponseCloseAbortScope` и `coldMediaOffloadWorker.ts` — на `combineAbortSignals` (**`apps/api/src/` прод `AbortSignal.timeout` → `0/0`** реальных вызовов); `sanitizeClinicLogoUrl` унифицирован поверх `sanitizePrintImageUrl({ allowBlob: false })`, в `PriceImportModal.tsx:216` убрано `"..."`, в `useChairsideErgonomics.ts` удалён `404` `POST /api/mdlp/queue/add`.
> - **🟡 Открыто (`Wave26`):** `B250` top-12 оставшихся runtime `SCC` (`[40, 26, 14, 10, 10, 9, 9, 7, 7, 7, ...]`) + `ALL_STATIC SCC(495)`; `B253` (`5` сетевых `res.arrayBuffer()` + `useHotFolderScanner` + `dicomZipExtractor` + ICP без `AbortSignal`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 09ee664131`, `DocsSync-Wave25` — `B244`, `B242`, `B241`, `B247` ✅):*
> - **✅ `09ee664131` (`B247`, `12/12 mut`, `4/4 ×2`, `HEAD`) · `b880aea576` (`B242`, `7` ф., `10/10 mut KILLED`, `9/9 ×2`, `57/57 regress`) · `7f1cad8f96` (`B244`, `9/9 mut`, `8/8 ×2`) · `31b650ce08` (`B241`, `8/8 mut`):** `resolveDuplicatePaymentAlertInTx` (`proactive_clinical_alerts`) подключён в полные возвраты SberPOS и `acquiringGatewayService`; `CbctV33dStlSubpanel.tsx` (`MAX_SCAN_MESH_BYTES = 100 МБ`, `isSupportedScanMeshFileName`, отмена + без `...`), `sourceLoadPipelines.ts` (потоковый `Blob` ZIP), `directRvgFileValidation.ts` (`MAX_SINGLE_RVG_FILE_BYTES = 64 МБ`, `persistRvgScanToServer` `res.ok` + size) + `useDirectRvgSensorAcquisition.ts` (лог + тост) + `DirectRvgDeviceSelector.tsx` (`maxBytes`/`onReject`), `realDicomZipLoader.ts` (`MAX_SINGLE_DICOM_FILE_BYTES = 256 МБ` / `MAX_TOTAL_DICOM_FILES_BYTES = 1024 МБ` pre-flight, mid-chunk `streamUnzipDicomZip` terminate); `"Анализ..." → 0/0` (`ImagingView`, `DicomQuickAccessActions`, `ImagingViewportControls`) и `ConsultationBottomDock.tsx:45,58,60` `clinicTimezone`; починены `dicomweb.test.ts:408` (`403/staffToken`, `28/28`, `0` шума `tx.insert`) и `v3f7ImplantStudioAndFocus6G.test.tsx:472,609` (`countPrimaryButtons`, `"6,5 мм"`).
> - **🟡 Открыто (`B253` в работе):** `5` сетевых `res.arrayBuffer()` (`useCbctTunerData.ts`, `radiologyProgressiveLoader.ts`, `realDicomTypes.ts`, `demoSliceBatchStreamer.ts`, `demoStreamPipeline.ts:125`) + `useHotFolderScanner.ts:145-166` + `dicomZipExtractor.ts:353,360` + `runStlIcpRegistrationInWorkerOrFallback` (`CbctV33dStlSubpanel.tsx:141`) без `AbortSignal`; `useRadiologyConsultationSplitController.ts:392` (`clinicTimezone`); `dicomwebRegistration.ts:65-71` (устаревший текст ошибки про секрет администратора вместо `staffToken`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 52dafa8885`, `DocsSync-Wave24` — `B227`, `B228`, `B218`, `B235`, `B234`, `B232`, `B238` ✅):*
> - **✅ `d87ae14fc0` (`B227`, `10/10 mut`, `6/6 ×2`) · `f1372c28fa` (`B228`, `8/8 mut`, `54/54 PASS`):** `resolveDuplicatePaymentAlertInTx` (Zero-DDL `jsonb` merge в `proactiveAlertsRepository.ts`) подключён во все `4` точки полного возврата/реверса Сбер/СБП; все `22` литеральных `alertDomain` из `apps/api/src` покрыты в `PROACTIVE_ALERT_DOMAIN_LABELS_RU` (`+unmatched_imaging`, `+duplicate_payment_conflict`).
> - **✅ `36fae20277` (`B218`, `8/8 mut`) · `8a42c34581` (`B235`, `8/8 mut`, `9/9 ×2`) · `3a43653ced` (`B234`, `10/10 mut`, `7/7 ×2`, `shared` rebuilt) · `cf5426a173` (`B232`, `8/8 mut`):** `/decomposer CbctMprImplantStudioModal.tsx` (`1190L → 351L` + `5` DAG-секций); `MAX_SCAN_MESH_BYTES = 100 МБ`, `pxEps = 1e-4` 2D SDF, `Blob` streaming ZIP (`CbctSecondStudyModal.tsx:261`); SSOT `sanitizePrintImageUrl` (`radiologyErgonomics 13/13`), `filmstripTypes`/`useImagingExport` TZ; SSOT `createResponseCloseAbortScope`/`attachResponseStreamAbortGuard`.
> - **✅ `52dafa8885` (`B238`, `10` ф., `10/10 mut`, `3/3 ×2`, `HEAD`) · открыто (`B240`/`B241`/`B242`):** разорван `#980` (`streamDecompress.ts → clientLogger.ts` `131→2`, `AbortError` при `{ done: true }`) и `/decomposer useCbctStudioModalState.ts` (`753L → 139L` + `4` DAG-модуля). Остаются: внутренний цикл `clientLogger → batchTransport:20 → denteRequestHeaders:15 → clientLogger`, `modalStatePureHelpers.ts:18`, `setDefaultDecompressDebugLogger` в `App.tsx`; `4` OOM-сайта `file.arrayBuffer()` (`CbctV33dStlSubpanel.tsx:75,212-213`, `sourceLoadPipelines.ts:83`, `directRvgFileValidation.ts:494`, `realDicomZipLoader.ts:41` — `B242`) + `5` сетевых `res.arrayBuffer()` без капа; `imagingHelpers.ts:147` (`request.raw.once("close")`, `B240`); `ConsultationBottomDock.tsx:122,241` + `radiologyConsultationSplitModules/*` без `clinicTimezone`; `3` `"Анализ..."` в `imaging/` (`ImagingView.tsx:316`, `DicomQuickAccessActions.tsx:50`, `ImagingViewportControls.tsx:93`); `dicomweb.test.ts:408` (`403 !== 200`, `B241`) и `v3f7ImplantStudioAndFocus6G.test.tsx:472,609` (`B241`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 1f9a74d5df`, `DocsSync-Wave23` — `B203`, `B206`, `B212`, `B213`, `B214`, `B217`, `B220`, `B223`, `B224`, `B226` ✅):*
> - **✅ `1f9a74d5df` (`B226`, `8/8 mut`, `50/50 PASS`, `HEAD`) · `7e1590c177` (`B224`, `12/12 mut`, `64/64 PASS`) · `3d1ffcc4c9` (`B223`, `9/9 mut`) · `240b5891a9` (`B220`, `9/9 mut`, `29/29 PASS`):** `cbctVolumeCompare.ts` scale-invariant bound epsilon (`47% → 100%` overlap NIfTI-1 float32, cap `<=0.25*spacing`) + pre-read `MAX_COMPARE_VOLUME_BYTES = 160 MB` и format guard до `file.arrayBuffer` в `CbctTools3DMenu.tsx`; XSS-санитизация `imagingPrintTemplate.ts` (`sanitizePrintStudyImageUrl`, `filterStyle`, `rotationDeg`, `escapeHtml`, снят фантом заголовка клиники), `ScanHistoryRow.tsx` и `DicomViewerModal.tsx` переведены на `clinicTimezone` (`0` local-TZ в `imaging/`), сняты UUID `aria-label` и `substring`; `createImagingRequestAbortScope` с `removeListener` в `finally` (`imagingHelpers.ts:134-155`); `/decomposer` `mpr/pdfEmbeddedImageExtractor.ts` (`1255L → 32L` + `4` DAG-модуля, `maxCog 43`, single-alloc PNG).
> - **✅ `8c37f53799` (`B217`, `10/10 mut`, `55/55 PASS`) · `7634674918` (`B203`, `10/10 mut`, `7/7 ×2`) · `8c11626713` (`B206`, `6/6 mut`, `60/60 ×2`):** `/decomposer` `cbctTools3DActions.ts` (`1614L → 97L` + `6` DAG, `.nii.gz` async `MAX_COMPARE_VOLUME_BYTES = 160 MB`) и `useCbctStudioController.tsx` (`1086L → 337L`, `maxCog 6` + `4` DAG); сняты обратные импорты `dicomHeaderParser`/`dicomSliceHeaderParser` (`TS7022` `cbctArchFocalTrough:235`, `-76L net`).
> - **✅ `c62babbf59` (`B212`, `9/9 mut`, `FORCE RLS 4/4 ×2`) · `3ad5356a25` (`B214`, `8/8 mut`) · `bf768ff0d6` (`B213`, `11/11 mut`):** домен `duplicate_payment_conflict` в живой таблице `proactive_clinical_alerts` (`0` DDL; `clinical_ops_tasks` в PG18 отсутствует); **2FP удалён `DicomImportHeader.tsx`**; починен `DicomImportManagerModal` + TZ.
> - **🟡 Открыто / `WT`:** цикл `#980` (`mpr/niftiIo/streamDecompress.ts:6 → clientLogger.ts:24 → staffTelemetryService.ts`); `raw.once("close")` в `studiesBindingHandler.ts:518`, `studiesFileStreamHandler.ts:118`, `cephRoutes.ts:110` (`B232`); `unmatched_imaging` и `duplicate_payment_conflict` метки в `WT` `patientReplyAlerts.ts:109-110` (`B228`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 59f8aefa34`, `DocsSync-Wave22` — `B200` + `B197` + `B196` + `B199` + `B201` ✅ поверх `B191`):*
> - **✅ `fcfc60ad44` (`Batch200`, `6` ф., `8/8 mut`, `8/8 ×2 + 53/53 regress`) · `8d0a0574d9` (`Batch197`, `6` ф., `8/8 mut`, `6/6 ×2 + 33/33 regress`):** `/decomposer` **`mpr/cbctNiftiIo.ts`** (`839L → 95L` фасад + `4` zero-copy DAG-модуля в `mpr/niftiIo/`, макс. `cog=33`, NIfTI-2 и `vox_offset` bounds guards) и **`mpr/cbctMetaNrrdIo.ts`** (`1050L → 206L` фасад + `4` zero-copy DAG-модуля в `mpr/metaNrrdIo/`, макс. `cog=23`, pre-alloc ASCII и пустые MetaImage header guards).
> - **✅ `908614c0da` (`Batch196`, `8/8 mut`) · `3f71e01f04` (`Batch199`, `8/8 mut`) · `8341ddf93a` (`Batch201`, `5/5 mut`):** `res.body.cancel()` на HTTP-ошибке и abort-гонке в `executeImageIdsCbctLoad` (`sourceLoadPipelines.ts`), `clinicTimezone` в `matchesDatePreset` (`radiologyStudyFilters.ts`); убраны многоточия в статусах скана/импорта (`CtSelectorDownloadsSection`, `HardwareSensorGatewayCard`, `PriceImportModal`), 2FP `DicomImportHeader.tsx` удержан (живой); `xrayStorageAndDicomIndexing.test.ts` мигрирован на подписанный `issueStaffSession` + `FORCE RLS`.
> - **🔎 Факт БД (`rg` на `2026-12-30`):** таблицы **`clinical_ops_tasks` в PG18 / `apps/api/src` НЕ существует (`0` вхождений)**! Живой Zero-DDL SSOT центра задач — **`proactive_clinical_alerts`** (`apps/api/src/db/schema/aiOps.ts:96-153`, уникальность `uq_proactive_clinical_alerts_org_domain_dedupe`, индексы `org_status_domain`, `org_expires`, `patient_id`). Будущий домен **`duplicate_payment_conflict`** (`B212`) подключается сюда без DDL!
> - **🟡 Открытые хвосты:** `/decomposer` `CbctMprImplantStudioModal.tsx` (`1148L`), `cbctTools3DActions.ts` (`1490L`), `pdfEmbeddedImageExtractor.ts` (`1163L`); `08AA-W5b` `R/T` на `panoramic`/`cross_section`; `formatStudyDateKey` TZ (`B213`); обратные импорты `dicomHeaderParser/* → dicomMultiFrameParser.ts`.
>
> *Предыдущий срез `2026-12-30` (`HEAD = d134816f1d`, `DocsSync-Wave21` — `B191` ✅ поверх `B179` + `B180` + `B182` + `B181` + `B188`):*
> - **✅ `12fab89831` (`Batch191`, `6` ф., `9/9 mut`, `46/46 regress`):** `/decomposer` **`dicomMultiFrameParser.ts`** (`762L → 211L` / `212L` с EOF + `4` zero-copy DAG-модуля в `dicomMultiFrame/`: `overlayAndHeaderReaders.ts`, `tagFrameReader.ts`, `types.ts`, `voxelCalibration.ts`, макс. `cog=34`, `0 .slice()`, long-VR bounds guard, nested-`SQ` изоляция с сохранением `FunctionalGroups`). *Хвост:* перевести `dicomHeaderParser/{tagValueReaders,transferSyntaxMeta,voxelSliceDecoder}.ts` на leaf `dicomMultiFrame/*` (сейчас обратные импорты через фасад).
> - **🟡 Хвосты (`B196`/`B197` в работе!):** `res.body.cancel()` на ошибочном HTTP в `executeImageIdsCbctLoad` (`mpr/dicomLoader/sourceLoadPipelines.ts:248`, **в работе `B196`**); `/decomposer` **`mpr/cbctMetaNrrdIo.ts` (`1050L`, в работе `B197`)**; прочие соседи (`mpr/cbctNiftiIo.ts` `839L`, `studioModal/useCbctStudioController.tsx` `1086L`, `CbctMprImplantStudioModal.tsx` `1190L`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 05c5c04813`, `DocsSync-Wave20` — `B179` + `B180` + `B182` + `B181` + `B188` ✅):*
> - **✅ `05c5c04813` (`Batch188`, `9/9 mut`, `81/81 regress`):** сняты коммерческие бренды в `DicomImportManagerModal.tsx:40,53`, `DicomImportHeader.tsx:34` и `ImagingStageButtons.tsx:57` (тех-матчеры `romexis`/`ez3d` сохранены). *В работе `B199`:* 2FP-кандидат `DicomImportHeader.tsx`, `3` кнопки `"Сканирование..."`; остаток `demoPatientStudies*`.
> - **✅ `db5b0e18ae` (`Batch180`, `9/9 mut`, `6/6 ×2`):** `RadiologyPatientResultsList.tsx:55` (`isToday` через `clinicTimezone`), `RadiologyPatientSearchModal.tsx:71`, `matchesDatePreset` TZ, `pluralizeRu`, `radiologyPatientSearchAndTimeline.test.tsx` (`11/11`), `cbctAreaArrowTools.ts` (перенос строк без `...` + bounds clamp), `MedicalRecordStudioModal.tsx:500` (`buildProtocolDiaryEntry`). *Хвосты (`B196`):* `shiftApiUtils.ts:56,58`, `timelineFilterUtils.ts:28`, `radiologyStudyFilters.ts:18`.
> - **✅ `8d3aa0f0b4` (`Batch179`, `7` ф., `10/10 mut`, `12/12 ×2`, `batch88 843/46 PASS`) · `e77c33677c` (`Batch182`, `6` ф., `8/8 mut`, `116+` тестов PASS) · `734960a86f` (`Batch181`, `16/16 mut`):** `/decomposer` **`useCbctDicomLoader.ts`** (`1240L cog 424 / maxFn 404 → 285L` фасад `cog 27` + `5` ациклических DAG-модулей в `mpr/dicomLoader/`, `0` циклов, `0` лишних копий `Int16Array`, `6` edge-фиксов: `activeLoadIdRef += 1` при unmount, fast-exit `fetchWithTimeout` на aborted `outerSignal`, `res.body.cancel()` на ретраях `429/502/503`, `isMounted() && isCurrentLoad()` на `window.__cbctDemoVolume`, superseded-guard в `catch` `executeDemoCbctLoad`, пустой `validBatch` guard в `demoSliceBatchStreamer`); `/decomposer` **`dicomSliceHeaderParser.ts`** (`780L cog 1329 → 109L` фасад + `4` zero-copy DAG-модуля в `dicomHeaderParser/`, max `cog=41`, `0 .slice()`, long-VR bounds-guard против `RangeError`); удалены все `16` оставшихся `organizationid` header-схем в `apps/api/src/routes` (`0` left).
> - **🟡 Хвосты (`B191`/`B196`/`B197` в работе!):** **`apps/web/src/components/radiology/dicomMultiFrameParser.ts` (`762L`, в работе `B191`)** + риск nested-`SQ` в `dicomHeaderParser` при `i += 2`; `res.body.cancel()` на ошибочном HTTP в `executeImageIdsCbctLoad` (`mpr/dicomLoader/sourceLoadPipelines.ts:248`, **в работе `B196`**); `/decomposer` **`mpr/cbctMetaNrrdIo.ts` (`1050L`, в работе `B197`)**; прочие соседи (`mpr/cbctNiftiIo.ts` `839L`, `studioModal/useCbctStudioController.tsx` `1086L`, `CbctMprImplantStudioModal.tsx` `1190L`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = da32d733e5`, `DocsSync-Wave19` — `B166` ✅ + `B173` ✅ + `B161/162` ✅):*
> - **✅ `a44f14a606` (`Batch166`, `31` ф., `12/12 mut`, `6/6 ×2`) · `7ba8ae2a6f` (`Batch173`, `9/9 mut`) · `aae88d40d7` (`B161`, `14/14 mut`) · `e3f052b40c` (`B162`, `11/11 mut`):** `08AA-W1` sidecar `.strict()` Zod (`isManual`), `08AA-W5b` `R`/`T` (`area` Shoelace `мм²`, `arrow_label` `CbctArrowLabelPrompt` Darkroom) на ортогональных MPR-срезах, GLSL-фикс `cbctPanoramicMprShaders.ts:379,407` (`u_airCutoffHU <= -1000`); `radiologyPatientSearch/utils.ts` без фантомных дат/актёров через `@dental/shared` datetime; nerve darkroom RGBA test; `visiographFindings.test.ts` починен. *Хвосты:* `R`/`T` на `panoramic`/`cross_section` (`curvedOverlay`/`curvedViewport`), `cbctAreaArrowTools.ts:225` (`>34` симв. с `...`), `radiologyPatientSearch/utils.ts:107` (`specialty`), `RadiologyPatientResultsList.tsx:55`/`RadiologyPatientSearchModal.tsx:71`/`radiologyPatientSearchAndTimeline.test.tsx:155` (`B180` в работе), бренды в `DicomImport*`, `ImagingStageButtons.tsx:57`, `demoPatientStudies*.ts`.
>
> *Предыдущий срез `2026-12-30` (`HEAD = 2d997337c6`, `DocsSync-Wave18`)*
> - **✅ `9664dea5df` (`Batch152`, `17` ф., `10/10 mut`, `2× PASS`) · `2d997337c6` (`Batch160`, `10` ф., `11/11 mut`, `2× PASS`) · `81d3d83285` (`Batch165`, `27` ф., `12/12 mut`):** единый 1-`Int16Array` `clippedVoxelCount` доведён до **`dicomProgressiveLod.ts`**, **`dicomMultiFrameParser.ts`**, **`dicomMultiFrameLoader.ts`**, **`dicomSliceHeaderParser.ts`** и **`CbctDataPanel.tsx`** (хвост `B136` закрыт!); `previewSvg.ts` → `#0f766e`, `DEFAULT_VISIOGRAPHY_VISITS` закрыт за `isDemoShowcaseMode()` (*новый хвост `B173`:* `radiologyPatientSearch/utils.ts:22,41,47` — `"2026-10-03"`, `"Лечащий врач"`/`"Врач-рентгенолог"`, `"2026-10-02"`); в `components/radiology/{rvgStyles,tuner}/*.css` сняты `#2dd4bf` и `var(--ok-fg,#...)`.
> - **Предыдущий срез (`HEAD = 8e9f696c15`, `DocsSync-Wave16` — `B145` ✅ + `B142` ✅ + `B136` ✅ + `B137` ✅ + `B126` ✅ + `B117 W0c-2b` ✅ + `B119 W0c-2c/1b` ✅ + `B115` ✅ + `B90 W0c-1` ✅ + `B104+105 / W0c-2a` ✅ + `B100 git rm DicomHotFolderPanel` ✅ + `B68/83/86/91/93` ✅):**
> - **✅ `0e7b2e68f1` (`B142`, `10/11 mut`, `FORCE RLS`) · `71bfe0ccba` (`B145`, `10/10 mut`, `7/7 ×2`):** `evaluateClinicalAccess` (`152-ФЗ`) на `/photos` и `/photo-protocol`; консолидация `3` WS URL → `resolveClinicWsUrl`. *Связанный открытый хвост:* `radiologyPatientSearch/types.ts:255` (`demoMarkers=0`).
> - **✅ `3402fc31aa` (`Batch136`, `8` ф., `+991/-115`, `10/10 mut`, `4/4 ×2`) · `598a3b7a06` (`Batch137`, `21` ф., `8/8 mut`) · `c90ed9eafa` (`Batch117 / W0c-2b`, `4` ф., `9/10 mut`, `7/7 ×2`):** смонтирован честный darkroom **`cbct-clipped-voxel-badge`** (`>0` only, `15.7:1`) в `CbctMprViewportsGrid.tsx`, проброшена `clippedVoxelCount` через `cbctMprMath.ts` / `dicomMultiFrameLoader.ts` (`1 Int16Array alloc`) / `cbctWorkerDicomHandlers.ts` / `useCbctDicomLoader.ts` / `syncFallbackReslice.ts`, выровнен `cbctRomexisHud.test.ts` (`10 мм`); **`B137`:** `RadiologyReferralPreviewPane:75` QR `p-2 data-preserve-white`, `ImagingStudyListEmptyState:93`, `scanner:117`; **`B117`:** FOV-адаптивные `adaptiveBoneTails` + `ridgeViterbiArchSolver halfU` + connected `H5c` ramus + circular FOV vacuum trim (слепой **`flash 18/20 = 90.0% REAL_DIFF`**; **`DeepSeek 4.1 LOCKED`**). *Открытый хвост **`B136`** (`B152`):* **`dicomProgressiveLod.ts`** + **`mpr/data/CbctDataPanel.tsx`** (`0` хитов `clippedVoxelCount`).
> - **✅ `b87121016c` (`Batch126`, `129` ф., `10/12 mut`, запушено!):** `radiology/` `135 → 3` ф., `cbctTunerStyles.css:10` `@layer components`, `mobileRadiology.css`/`rvgDarkTheme.css` `0` `#0d9488`, `MobileFilterPopover.tsx:45,79,90` `>=44px` (`cbctRomexisHud.test.ts` синхронизирован в `B136`).
> - **✅ `219d825eaa` (`Batch119 / W0c-2c + W0c-1b`, `15` ф., `+847/-168`, `11/11 mut`) + `5c14a5b05f` (`Batch115`):** закрыт **баг #4** (`cbctAutoArchV2Contracts.ts:439` `affineGain [0.02..0.85]/[1.15..5.0]` + finite guards), `resolvePanoramicSoftVacHU` вынесена в leaf `cbctLutMath.ts` + фикс инверсии `hybridEdge1`, добит `W0c-1b` (`12→6.5 мм`, в т.ч. `doctorCbctSettingsDefaults`), добавлена **`Int16 clippedVoxelCount`** телеметрия в `realDicomVoxelIngestion.ts`, `dicomSliceHeaderParser.ts`, `cbctMprMath.ts`, `cbctWorkerBridgeTypes.ts`, `cbctSliceWorkerTypes.ts`, `cbctWorkerDicomHandlers.ts`, `sliceDispatchEngine.ts`, `syncFallbackReslice.ts` *(остаётся подключить в `dicomMultiFrameLoader.ts` и UI-бейдж предупреждения в `useCbctDicomLoader.ts`!)*.
> - **✅ `d09fcf79e3` (`Batch104+105 / W0c-2a`, `20/21 mut`) + `2eefd41dfc` (`Batch90 / W0c-1`, `13/13 mut`) + `3ace3ec242` (`Batch100`, `9/10+1 rm`):** закрыты **баги #1** (`panoThicknessMm` дефолт/сброс/`16` пресетов `12.0 → 6.5 мм`) и **#2** (`minHeightMm` адаптивный + `shouldClampZ > 0`, `F1 9/10`, `F2 8.5/10`, `F6 8.5/10`, `blkRows 35–42% → 0–0.64%`, `C01/C04/C11 maxAbsDiff=0`); `git rm` сироты `DicomHotFolderPanel.tsx` (живой `constants.ts` сохранён для `DicomServerConfigPanel`); `resolvePanoramicSoftVacHU`, `escapePriority+2`. **Открыт 1 оставшийся баг `W0c`:** **#3** `adaptiveBoneTails:47,87,97` (`W0c-2b` `B117` в работе) + `Int16Array C01 calMax=29548/32767` / `clippedVoxelCount` UI-бейдж. **`DeepSeek 4.1 LOCKED` до `W0c-2b`!**
> - **✅ `1065f28663` (`Batch86`, `10` ф., `9/9 mut`) + `8ad597dfd3` (`Batch91`, `40` ф., `12/12 mut`) + `e9c5e7ed5c` (`Batch93`, `14` ф., `10/10 mut`):** WebGL2 C¹ metal shoulder и `Escape`-стек КТ (`modalBackStack`), единый `isAbortError` в `@dental/shared` (вкл. `useCbctDicomLoader`), `taskAssigneeRoleSchema` вместо коллизии имени `StaffRole`.
> - **🔬 `W0c` КЛКТ (`manifest_w0c.json`, `RSS=693.1 MB`, `clamp16=0`, 152-ФЗ PASS):** `12.0 → 6.5 мм` — `lapRoots 5.53→7.55`, слепой `flash 1/19 → 18/19`, `4` прод-бага (`panoThicknessMm: 12.0`, `minHeightMm: 55.0`, `adaptiveBoneTails:47,87,97`, `cbctAutoArchV2Contracts:439`); `DeepSeek 4.1 LOCKED` до `W0c-2`.
> - **✅ `ff86bba24a` (`Batch68`, `19` ф., `+3259/-197`, `10/10 mut`, `FORCE RLS` verified):** **`08P` Фаза A Zero-DDL** — `packages/shared/src/imaging/imagingFilenameParser.ts` (`771L`), скоринг кресла `+94`/`-45` (`bindingOrchestrator.ts`, `fioMatcher.ts`, `dicomPatientAutoBinder.ts`), **`apps/api/src/services/tasks/actionTaskMaterializer.ts`** (`980L`) поверх `proactive_clinical_alerts`, `dicomRoutes.ts:66` (`=== "solo_doctor"`), чистка `emrSaviorDaemon.ts` / `ztlLookAheadDaemon.ts`.
> - **✅ `5588bf7d75` (`Batch83`, `36` ф., `8/8 mut`):** добавлен `electron/src/imagingFilenameParser.cjs` (`650L`, **`35/35` CJS parity** против `@dental/shared`), подключён в `ctDownloadsScanner.cjs` и `package-desktop.mjs`.
> - **✅ `59fb037712` (`Batch73`, `20` ф., `10/10 mut`):** `15` пропсов `PanoramicWorkspace`, `tilt`/`height`/`offset`/`sharpness` в `R4_SYNTH`, живой `remeasureArchCurveAdaptiveTrough` с сохранением `isManual`.
> - **✅ `f5a7c9e210` (`Batch76`, `13` ф., `9/9 mut`):** `CbctProblemReportModal` смонтирован в шапке и мобильном меню, darkroom-токены в Light/`sakura`/`warm_sand`.
> - **Открытые хвосты:** `DicomHotFolderPanel` (только `index.ts` и тест — 2FP; `dicomCapability/constants.ts:1-74` содержит живые порты и пресеты оборудования); `R`/`T` (`area`/`arrow_label`) без drawing handlers (`CbctMeasurementFlyout.tsx:38,40,55,57`); **`DEFAULT_CLINIC_MODE` конфликт** (`_common.ts:388`/`auth.ts:62` `"one_chair"`: `dicomRoutes.ts:66-67`, `agentC1C4Routes.ts:118-123,378`, `c1c4Tools.ts:550` требуют `=== "solo_doctor"`, а `domainToolGuards.ts:33`/`cashboxAccessGuard.ts:23-26` разрешают `solo_doctor || one_chair`).
>
> **Предыдущий срез `2026-12-30` (`HEAD = 720592d4ef` — `W0b-R4 ACCEPT 8.6/10` + `Batch55 a0ed963427` ✅ + `Batch69 c50dfc4691` + `Batch68/73/76/78` `in-flight`):**
> - **✅ `W0b-R4` `R4_SYNTH ACCEPT 8.6/10` (`07ffd00a` + критик `d1da1829`, `manifest_w0b_r4.json`, `152-ФЗ CLEAN`) + `Batch55` прод-порт ✅ `a0ed963427` (`13` ф., `+3132/-114`, `12/12 mut`, `RSS=367MB`, `SHARED_TSC_EXIT=0`):** `foldCount=0` `11/11`, `halo=0%`, `affine<=1 LSB`; снесены `compressMetalHuForOpg` и `24/255` air fog из CPU/shared. **`W1` в работе `B73`**, **`W5/W6` в работе `B76`**. **`DeepSeek 4.1` СТРОГО ЗАЛОЧЕН!**
> - **✅ `c50dfc4691` (`Batch69`, `9/9 mut KILLED`):** удалён `"superadmin"` из `DICOM_ADMIN_ROLES` (`dicomReceiverRoutes.ts`).
> - **✅ `2b66bf51d6` (`Batch57`):** подчищен `DicomHotFolderPanel.tsx` *(но **`Scout 65f76c3b` подтвердил:** `DicomHotFolderPanel.tsx` + `DEFAULT_HOT_FOLDER_CONFIG` в `constants.ts:79-85` `enabled: true` — **несмонтированный UI-сирота**, `0` прод-импортёров; кандидат `git rm` или монтаж в `08P` с `enabled: false`!)*.
> - **🧭 Актуализация архитектуры и DDL (`Scout b7434746`, заменяет устаревшие строки §0 ниже!):**
>   * **Потоковая обработка (уже на диске):** `.zip/.7z/.rar` стриминг (`yauzl`/`7zip-bin`/`node-unrar-js`), `400ms×2 + fs.open + SHA-256`, **`autoCreateDraftIfNotFound: false`** (`ingestPipeline.ts:166,339`), **`pg_trgm`** (`bindingOrchestrator.ts:156-290`), **`solo_doctor`** (`dicomRoutes.ts:65-67`), **лимит распаковки = `512 MB`** (НЕ `1024 MB`!).
>   * **Вершина миграций PG18 = `0364` → следующая свободная `0365`** (не исторические резервы `0372–0373`!). **Фаза A (в работе `Batch68`, Zero-DDL)** строится поверх существующих `imaging_studies` + `proactive_clinical_alerts`; **Фаза B (ждёт ОК владельца на `DDL 0365`)** = `imaging_watch_folders` + `imaging_ingest_fingerprints` (+ опциональные колонки/таблица `clinical_ops_tasks`).
>   * **Electron-хвост:** `twainWiaScannerBridge.cjs:936-970` (base64 `readFile <=4 MB` + нет серверной очереди при закрытом окне) → отдельная Electron-волна после `Batch68`.
>
> **Предыдущий срез `2026-12-29 22:18Z` (`HEAD = d7f513ded5` — `CBCT-Hist-Forensics` `REG-1..REG-5` + `a83c1857` + `W0b-R3 v2` `4dee24fb REJECT` + `Batch45` + `B24/B36`):**
> - **🔴 Факт `Batch45` (`7082c489`, сверено по диску):** `unmatched_imaging_inbox`, `clinical_ops_tasks`, `ActionTaskMaterializer`, `MatchConfidenceEngine` = **`0` прод-файлов** (сейчас реализована только ручная привязка `StudyPatientBindControlModal.tsx`!).
> - **🔬 `CBCT-Hist-Forensics` (`historical_forensics_report.json`, строгий 152-ФЗ `C01..C11 / CT1..CT11`!):** зафиксированы **`REG-1..REG-5`** (`V11.1→V11.2` `-2.1..-2.3×` `lapVar`, `V11.5e/f` `C01=-47.8 мм` / `C09=-20.0 мм` / `C11 trim=0` без `PAST=12 мм`, `C09 project2DLipschitz` + мыло верха, `velv <1%` от normal smoothing vs `dc`/`sigma(s,z)`, `W0b H3→H4` `-24..-62%` `laplacianVarRoots`, prod `compressMetalHuForOpg` `~2318 HU` + `24/255` toe vs Oraxis linear vs `C1 k=0.78`). **Финальный вердикт слепого критика `a83c1857`:** `V11.2=2.5/10`, `V11.1=5.5/10`, `V11.4b=7.0/10` (эталон 2-челюстной геометрии, полосы/ringing), `V11.5f=6.0/10` (топ-резкость `#38`, но срезы `C01`/угла), `W0_M4p99*=4.5/10` (дыры во фронте от `tilt=0`), `W0b_H3=6.0/10`, `W0b_H4=5.0/10`, `W0b-R2 H4b_135=7.0/10` (предв. по 4 кропам: `0` полос, лучшие `C08/C04`, НО выжигание `255` на `C05/C04`, `#38` мягче `V11.5f`, нет `FULL` по `C01..C11`; сменяет `8.5/10` от `42399dad`); `152-ФЗ`: `0` читаемых утечек на 3 коллажах (микро-хром вьюера убрать). **3 требования приёмки:** (1) 2-челюстной фокус без дыр во фронте, (2) мягкий metal roll-off без `255`/ringing, (3) `#38` микрорезкость без полос + `FULL+ZOOM` по `C01..C11`.
> - **🔬 `W0b-R3 v2` (финальный вердикт слепого критика `4dee24fb`, `152-ФЗ` 100% CLEAN — `0` ФИО/дат/брендов/UI-хрома!):** `Col C: thin15_dej = 7.2/10` (ЛУЧШАЯ: резкие трабекулы/ПДЛ/каналы/`#38` в `C11`!), `Col B: thin15_lin = 6.0/10`, `Col A: slab65_lin = 5.0/10`, `Col D: thin15_gam` (Schlick γ) = `4.5/10` (отвергнут!). `foldCount===0` `11/11`, `CT5 affine <= 1 LSB`, `RSS=770.8 MB`, `C01=175.3mm`, `C11 dH5b=0.3mm`. **Итог: `REJECT`** → переданы **4 изолированных фикса в `CBCT-W0b-R4-FourIsolatedFixes` (`07ffd00a`):** (1) black-floor anchor в `thin15_dej` (`p05=2..9`, `clipLow=0.37%` в `C02`), (2) metal highlight shoulder ВЫШЕ эмали + halo clamp (`C03/C04/C05`), (3) Z-зависимый наклон во фронте (`C09 #12-#22` двоение, `C11 #11-#21` провал), (4) дистальный запас `H5b +4..6mm` + cap `recenterRamus` (`C11 L`/`C09 L`).
> - **✅ `f954b0633b` (`Batch24`) + `6eabe3c947` (`Batch36`):** `BurnedInAnnotation` предупреждение (`0px` при `"NO"`, без `disabled`) + снос `patientId`/`card` суффикса при anon-экспорте; фикс `mobileRadiology.css` darkroom badge (`9/9 ×2`, `5/5 mut`).
>
> **Предыдущий срез `2026-12-29 19:41Z` (`HEAD = da0bf17d77` — `Oraxis P0 Anon 152-ФЗ + W4b`, `Batch15..17`, `V11.5e ACCEPT`):**
> - **✅ `d48ea49c9b` (`Oraxis P0 Anon 152-ФЗ + W4b`):** `dicomAnonymizer.ts:127,718` (`(0008,1048)` `PhysiciansOfRecord`, `SQ`, `(0028,0301)` `BurnedInAnnotation`, private tags), потоковый `>32 MB` `Range 206/416` (`studiesFileStreamHandler.ts:540,590,636`), раздельное `NIfTI` vs `Anon copy` (`CbctHeaderBar.tsx:180,189-214`), `CbctLeftToolDock.tsx` `WL` флайаут + `volume={state.volume}`, `pdfEmbeddedImageExtractor.ts` `FlateDecode` dual zip-bomb guard, `cbctBoneMeshStl.ts` Taubin, `cbctScanMeshLoader.ts` STL vertex dedup (`11/11 mut`).
> - **✅ `e5e703532f` (`Batch16`) + `e9d660dc35` (`Batch17`) + `a9fcaa40e2` (`Batch15`):** `deriveAdaptiveMetalBaselineLevels` (`+1024/×2.5`, `demo_cbct thr=3096 HU`), `cephProfileFilters.ts` (`-240L`), безопасный аффинный `raw*slope+intercept` + airless HU guard (`cbctAutoArchV2Contracts.ts`, `confidence: 0.2`), `CbctCompareWorkspace.tsx` **`994L → 446L`** (`+5` модулей, `registrationRegion`, `Wits=null`, `TS7053`).
> - **✅ `V11.5e ACCEPT` (`0dc21e16`, слепой `flash`-критик):** `11/11` `7.0–9.5/10` (`C09 8.5`, `C11 9.0`, `C03 8.0`, `C05 9.5`), `C01_CURVED_AX_MAND REJECT → V11.4b`, в работе **`V11.5f`**.
> - **Предыдущий срез `2026-12-29` (`HEAD = 733a39daaf`, Batch 9: `P3b` `abea719556` + `P3c` `322a834fa7` + `ACCEPT_V11_3G 19/20 PASS` + `Wave P4` launched):**
> - **✅ `abea719556` (`CBCT Wave P3b`, `12` ф.) + `322a834fa7` (`CBCT Wave P3c`, `7` ф.):** SSOT `resolvePanoProjectionContext` во всех 2D-оверлеях, сохранение `enableVariableTrough`, SSOT `projectWorldMmToPanoSlicePx` / `projectPanoSlicePxToWorldMm`, снос `043/У` из `nerveProtocolFormatter`, HTML и `cprPanoramicEngine.ts`.
> - **✅ `V11.3e fullpack` → `V11.3f` → `V11.3g` (`CBCT_VLM_COLLAGE §13.17`):** `V11.3e fullpack` (`634.4 MB`), `V11.3f` (`Exp B = baseline AVG 2.0mm` победил `wide_window`/`clamped_peak_avg`), `V11.3g` (`cleanRefPeakMod` + `metalPenalty`, `allAffinePass=true`, `dAff=0/0°`, `maxPeakRssMb=640.2 MB`) → **`ACCEPT_V11_3G` (`5bee5254`, слепой врач): `19/20 PASS`, `1/20 BORDERLINE` (`C07 max 6.5/10`), `0/20 FAIL`!** Запущен **`Wave P4` prod-порт** в `packages/shared/src/radiology/`. **`DeepSeek 4.1` СТРОГО ЗАЛОЧЕН!**
>
> **Предыдущий срез `2026-12-29` (`HEAD = ccb6a03272`, Batch 8: `5852bf8217` `CBCT Wave P3` + `a04a261fe5` + `527ca08adc` + `CBCT V11.3e` + `Flash VarD 10/10`):**
> - **✅ `5852bf8217` (`CBCT Wave P3`, `20` ф., `+898/-67`, `WEB_TSC_EXIT=0`):** 4-аргументная проекция `curved + tilt` (`< 0.5 мм` на `±10°`), сняты `4` жёстких `12.0` override в `autoDetectDentalArch`, синхронизирован выход из `"variable"` в `handleResetAll`/`CbctContrastPopover`, переименованы `CBCT_CONTRAST_PRESETS`. В работе: **`CBCT Wave P3b` (`95e3f443`)**.
> - **✅ `a04a261fe5` + `527ca08adc`:** чистка `K08.1`/`PATIENT-001`/`Vatech`/`DENTE CLINIC`/`МК-2026`/`vatech`/`Hot Folder`→`"Папка снимков"`/`DENTE` в радиологии и фотопротоколе.
> - **✅ `CBCT V11.3e` mid-root + `C01`/`CT5` воксельная правда + `Flash VarD 10/10` (`CBCT_VLM_COLLAGE §13.16`):** починен баг `ax_max = zMaxC - 1.0` / `ax_mand = zMandC + 1.0` (`run_cbct_v11_3d_quadrants_pack.ts:718,723`), адаптивный mid-root (`5/5 dAff = 0.000 mm`, `maxPeakRssMb = 701.5 MB`), `rubric_p0_p3_all10.json` (`v11_3e_rubric_voxel_verified`: `#15/#25 endo`, `#14/#17/#26/#27/#28/#46/#47` реставрации, `#16/#18/#36/#48` missing, `#37` tilt, `#38` impacted). **`Flash VarD 10/10`** (`C08 Q2` минор -1), **`FlashLite VarD C01` HARD FAIL** → **замок `DeepSeek 4.1` (AgentRouter) СТРОГО ЗАБЛОКИРОВАН!**
>
> **Предыдущий срез `2026-12-29` (`HEAD = 327eea15e6`, Batch 6: `93477db098` + `327eea15e6` + `0ad2fed5cf` + `cf3e954967` + `9849cd8aa8` + `273ce621d9` + `e02ff04109` + `3bdc15c17e` + `ba1b89ba3f` + `CBCT V11.3c M5e`):**
> - **✅ `93477db098` (`a900b4f8`) + `327eea15e6` (`eb154f7f`):** анти-спуфинг `unverified_2d_vlm` + **`requiresClientHuSnap = true`** (`cbctInitialScoutService.ts:484`, `cbctInitialScoutContracts.ts`), восстановление масок до `slice(2000)` + приоритет `manifestSlots` (`visionAnalyzerCore.ts`); вычищены фантомы в `dentalViewerCanvasDraw.ts`, `useDirectRvgEmrActions.ts`, `directRvgFileValidation.ts`, `useHotFolderEmrDispatcher.ts`, `useHotFolderIntakeLogic.ts`, `useHotFolderScanner.ts`, `useRadiologyConsultationSplitController.ts`.
> - **✅ `3bdc15c17e` (`layer0-writeoff-dicom`):** `pacs_port` сделан nullable (убран дефолт `4242` в `packages/shared/src/settings/domains/hardwareLan.ts`, `DicomServerConfigPanel.tsx`, `SettingsSourcesTab.tsx`, тест `settingsSourcesDicomPg18.test.tsx`). *Ждёт 4-State PNG `SettingsSourcesTab`/`DicomServerConfigPanel` (`pacs_port=null`)!*
> - **✅ `0ad2fed5cf` + `cf3e954967` + `9849cd8aa8` + `273ce621d9` + `e02ff04109` + `ba1b89ba3f`:** SSOT `getNextSharpenAmount`, убраны мёртвые quick-панели (`CbctQuickWlPresets.tsx`), фантом `hotFolderTypes.ts`, подписи `54-ФЗ`/`CSO` (`networkDeviceScanner.ts`); сняты `8042`/`DENTE` фолбэки (`DicomOhifBridgePanel.tsx`); очищены `RadiologyClinicalHud.tsx`, `useHotFolderIntakeLogic.ts`, `useHotFolderScanner.ts`; CBCT compare/A4 на `390×844` (`CbctHeaderBar.tsx`, `CbctHeaderStudioMenu.tsx`); убраны тихие `.catch` в `localImagingOrganizer.ts` и `useCbctStudioArchReconstruction.ts`; явный `orgId`/`userId` вне ALS в `visionAnalyzerCore`/`photoTriageVisionService`.
> - **✅ `CBCT V11.3c M5e` (`CBCT_VLM_COLLAGE §13.14`, `2026-12-29T06:26:34Z`):** Symmetric Dual-Arch `22°/22°`, `metalExcludeU=1.32`, `10` уникальных пациентов, `5/5` аффинность `maxAbsDiff=0, mse=0, psnrDb=999, dimsMatch=true` (вкл. `CT10 1600×588`), `metalSpikeCheckCT5 deltaThr1=0, pass=true`, `maxPeakRssMb=771.8 MB`, `stretch=1..1.001`, `STRESS_EXAM 7/7 PASS`. *3 открытых минора:* `mandible_only p50=158 (p05=73)`, `CT9 gt220Pct=2.81%, p95=211`, `CT2 p50=60`. **Замок `DeepSeek 4.1` (AgentRouter) СТРОГО ЗАБЛОКИРОВАН** до визуальной приёмки `M5e` владельцем + слепого `P0→P3` (`flash` + `flash_lite`, `10` пациентов + `5` FOV).
> - **Открытые хвосты (`2026-12-29`):** `apps/api/src/ai/visiograph.ts:94-110` (`GEMINI_VISION_MODEL` до `manifestSlots` — в работе у `83d0a204`); `dentalViewerCanvasDraw.ts:396,482`, `radiologyDicomExporter.ts:288`, `radiologyLegalWatermark.ts:250`, `directRvgFileValidation.ts:345-346`, `useHotFolderEmrDispatcher.ts:76,79`, `useDirectRvgEmrActions.ts:78,81`, `useRadiologyExportConsultationController.ts:124` (в работе у `Fixer-RadWarehouse-BlastRadius3`); `backups/` `--dry-run` (`scratch/cleanup_abandoned_test_orgs_and_backups.mjs`: `7 017` орг., `118 402` `.dentalbackup` / `7.342 GB`, `Tier 1 = 0.901 GB`, `Tier 2 = 0.158 GB`, `keep-10 = 4.310 GB` — ждёт ОК владельца!); `applyAnalyticsGuardToMagneticPoints` (`0` вызовов в `apps/api/src`, только web `cbctOneShotScoutCollageBuilder.ts:393`); `electron/src/zeroBrickFleetGuard.cjs:219` и `embeddedServerSupervisor.cjs:152,397` (`silent-number-zero-fallback`).
> - **✅ `950be1516e` + `a490b18cd2` (Batch 5):** в `electron/src/pathGuard.cjs:44` заблокированы `.lnk` и trailing dot/space; дебрендирован `"DENTE 3D MPR"` (`ctInstalledDetection.ts`, `ctViewerBridge.ts`); очищены PACS Layer-0 дефолты (`8042/3000/127.0.0.1/DENTE_PACS`) в `smartImportAndIngestionSchemas.ts`, `uiPreferencesConstants.ts`, `preferencesUtils.ts`, `SettingsSourcesTab.tsx`, `DicomAeRoutesCard.tsx`, `dicomAndCtApi.ts`, `smoke-settings-persistence-file.mjs`, добавлен `400` на пустой `host`/`port` (`pacsPreviewScanRoutes.ts`).
> - **✅ `Scout-Wave4` закрыл устаревшие претензии по диску:** `cbctMagneticHandles.ts:72,76,80,84` (`18/28/48/38`), `cbctInitialScoutContracts.ts:202-223` (`viewId`/`bboxNorm`/`normalOffsetMm`), `opgMultimodalBatchService.ts:190,223` (`worldPointMm`), `cbctPanoProjectionMath.ts` (вместо несущ. `cbctCoordinateMath.ts`), `cbctAutoArchEngine.ts:624` (`optimalTroughThicknessMm` fallback).
> - **✅ `ce76e653cc` (DICOM ZIP-bomb + BE/Implicit):** в `apps/web/src/components/dicom/archiveUploader/dicomZipExtractor.ts` добавлены проверка Central Directory, Zip-Slip и потоковые лимиты `DICOM_ZIP_LIMITS` (`unzipDicomEntriesBounded`, тест `dicomZipExtractorSafety.test.ts`); в `apps/api/src/routes/imaging/dicomZipReader.ts:374-385,465-475` добавлен `safeLogError(err)` и убран `err.message` из `warning`/`notes`; в `packages/shared/src/imaging/dicomParser.ts` реализовано переключение Transfer Syntax (BE / Implicit LE + undefined-length SQ).
> - **✅ `c57601f6ad` (КЛКТ-фундамент и Darkroom UI):** высажен `packages/shared/src/radiology/universalOpgV11Core.ts` (`672L`, тест `418L`) + **`CBCT Presets R3b ACCEPT 9.7/10 | Текст 10/10`** (`CbctContrastPopover.tsx:442` `block space-y-2.5`, `5` пруфов в `docs/proofs/cbct-v11-1-and-presets-r3/`).
>
> **Предыдущий срез (`HEAD = 16f39c65ab`, Batch 3):**
> - **✅ `85b0cb44cd` (`dental3dMath.ts` ZIP-bomb guard вокруг `unzipSync`), `7ad467bd2f` (`scannerProtocol.ts`/`labelPrinterGenerator.ts`/`hardwareTypes.ts`), `16f39c65ab` (`backupRetentionWorker.ts` skip startup log/timer при `DENTE_BACKUP_MODE=off`; **`backups/` `118 438` в сессии / `118 402` на диске / `7 012` брошенных орг.**).**
> - **🔴 Открытый хвост `dicomZipExtractor.ts:34`:** `apps/web/src/components/dicom/archiveUploader/dicomZipExtractor.ts:34` всё ещё делает `fflate.unzip(initialBuffer, ...)` целиком в RAM (риск OOM/ZIP-bomb на 4 ГБ ПК). **Плюс «Layer-0 Ghost Default Trap» (`PkgD ceb184a3`):** `packages/shared/src/settings/domains/hardwareLan.ts:335-366` хранит `defaultValue: "http://127.0.0.1:8042/dicom-web"` / `"127.0.0.1"` / `"DENTE_PACS"` (`:366`) в `SETTINGS_REGISTRY` (подтягивается обратно в `DicomServerConfigPanel` на пустой клинике!).
> - **✅ Исправление реестра корпуса КТ (`CBCT_VLM_COLLAGE §13.11`):** **`CT2 ≠ CT3` — `10` уникальных КТ, НЕ `9`!** (`CT2` `studyDate=20260718` с зачатками 8-к ≠ `CT3` `studyDate=20251015` с эндо `#21`).
> - **✅ `ApiDicom + 6 Web LUT + WebGL Pano Isotropy` (`3e661ce2b8`) + BE DICOM (`eb1764d859`) + Dual-Stream Log (`428329f18b`):** SSOT [`packages/shared/src/imaging/dicomSampleDecode.ts`](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/imaging/dicomSampleDecode.ts) (`3/3` мут. `KILLED`, `25/25 ×2` API/shared, `93/93 ×2` web); в `eb1764d859` закрыты BE DICOM (`firstFramePixelParser.ts` + `dicomTagCoreReader.ts` PS3.10 §7.1); в `428329f18b` `silent-catch: 1 → 0` (`cbctDualStreamOrchestrator.ts:132`).
> - **🟡 `V11.1` → `V11.2` Zero-Hardcode КТ `§0` (`CBCT_VLM_COLLAGE §13.10`, `2026-12-29`):** в `V11.1` (`10/10` сканов, `CT1 I0000313.dcm` → `312` срезов, `maxAbsDiff = 0`, `dentin = 113.0..114.0`, `maxPeakRssMb = 794.5 MB`) **вскрыты 4 дефекта (`06:08+04`) — `V11.1` НЕ финальный, прод-порт остановлен до `V11.2` (`47c3a68d`):** `airRejectU=0.50/0.54` vs `vTrab=0.42`, `halfMm [1.85..4.4]` не вмещает `#37/#38/#47/#48`, `1+d/R` + `80 мм` Z-кроп (`CT8 704→599`), мелкие `370–470 px` без `1:1` кропов. `47c3a68d` делает `M0..M3` + `92 мм` + `zero-stretch 1:1` кропы; VLM blind ждёт `V11.2`, **`DeepSeek 4.1` СТРОГО ЗАКРЫТ!**
> - **Открытые хвосты рядом с `08P` (`Scout 843faefb`):** `packages/shared/src/imaging/dicomParser.ts:199-200,207` (`isLittleEndian=true` хардкод), `cbctLutMath.ts:214-215` (`"DENTE"`), `hotFolderTypes.ts:236` (`hf-05: "Пациент клиники"`), `scannerProtocol:15,82-89`, `CbctMprGridMobileNav:51-54,76,154`, `useHotFolderScanner:54-57` (`silent-catch`), `DicomServerConfigPanel:39` (fake connected), `dental3dMath:265` (`unzipSync` в RAM); **`backups/` `117 506` ф. / `7 012` брошенных орг** (в `eb1764d859` добавлены пакетный `pruneOldBackups()` и `DENTE_BACKUP_MODE=off`); активные слоты (`47c3a68d` `V11.2`, `d48a7dd5`, `fc9c4595`, `f4c4d118`, `d52d2d98`, `V11.2 VLM Blind`, `ClinicMaterialStack UiWiring`) — в работе (НЕ `✅ DONE`).
> - **🔧 Поправка `cbctArchFocalTrough.ts` + `cprPanoramicEngine.ts` + `CLINIC_MATERIAL_STACK_SETTING_KEY`:** `apps/web/src/components/radiology/archSpline/cbctArchFocalTrough.ts:17-19` (`ant=9.0, premolar=13.0, molar=20.0`) **НЕ инвертирован** (классика ОПТГ — узкий фронт / широкие моляры!), но захардкожен, и **`cbctAutoArchEngine.ts:605-624` вычисляет `optimalTroughThicknessMm` и игнорирует его** (передаёт `focalTroughThicknessMm`). В `packages/shared/src/radiology/cprPanoramicEngine.ts:10,48,68`: устаревший коммент `Regulatory Form 043/u`, `min(11).max(48)` (нет молочных `51–85`), `default("MIP")`. **`CLINIC_MATERIAL_STACK_SETTING_KEY = "clinical.materials.clinic_material_stack"`** уже существует в `clinic_settings_v2` (0 DDL; не подключён к `StudioClinicalBundlesTab`, `VisitSurgeryPerioBar`, `ImplantParametersGrid`, `implantBridge`, BOM-списаниям, `cbctLutMath.ts:570`).
>
> **Срез `2026-12-28` (`Scout c0fd10cc` + `V10-RAY R3/R4`, `HEAD = c3060e5cfe`, ветка `main`):**
> - **⛔ ОТДЕЛЬНЫЙ ZERO-HARDCODE МАНДАТ КТ/КЛКТ/ОПТГ/DICOM (`2026-12-28 23:20+04`):** КТ/КЛКТ/DICOM не смешивается с общей чисткой брендов CRM — обязательный полный снос HU-хардкода, фиксированных `0.2 мм`/`120 мм`, `& 0x3FFF` и `fit: "fill"` описан в [`CBCT_VLM_COLLAGE_AND_MODULAR_PLANNING_LAB.md §0`](./CBCT_VLM_COLLAGE_AND_MODULAR_PLANNING_LAB.md) (`u(v)` + тест `v' = a*v + b` `maxAbsDiff <= 2/255`).
> - **🚨 Новые P0/P1 баги DICOM-контура (подробно `RATCHET` + `CBCT_VLM_COLLAGE §13.6–13.8`):** (1) **P0** клон `CT5 & 0x3FFF` на бэкенде в `apps/api/src/routes/imaging/dicomParsingModules/dicomMetadataAndPreview.ts:513-539` (плюс игнор `bigEndian` и `highBit` в `createDicomPixelSampler`); (2) **P0** неучёт `PixelPaddingValue` в `apps/api/src/services/dicom/dicomPreviewCacheGenerator.ts:59-101` и `apps/api/src/routes/imaging/previewModules/previewImageRenderer.ts:55-73`; (3) **P1** `HighBit !== BitsStored - 1` / `MONOCHROME1` / `PixelPaddingValue` в 3D-загрузчиках; (4) **P2** `packages/shared/src/imaging/dicomParser.ts:380,382` (`|| highBit` сбрасывает `0`). *(Не лечить артефакты фильтрами/MAR до проверки сырых байтов DICOM!)*
> **Срез `2026-12-28` (`HEAD = 98bbb7a64d`, ветка `main`):** полные SQL-листинги `DDL 0372` и `DDL 0373` перенесены 1:1 без потерь в [`_archive/08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT_ARCHIVE.md`](./_archive/08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT_ARCHIVE.md). **Фактический статус Read-Only аудита `485e2ff8` (сверено по диску `2026-12-28`):**
> - **✅ Уже реально работает на диске:** `autoCreateDraftIfNotFound: false` в [`ingestPipeline.ts:166,339`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/dicom/crawler/ingestPipeline.ts#L166); потоковая инспекция `.zip` (`yauzl`) и `.7z/.rar` в [`archiveInspector.ts:41`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/dicom/crawler/archiveInspector.ts#L41) + [`nonZipArchiveInspector.ts:2,60-63,105,227`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/dicom/crawler/nonZipArchiveInspector.ts#L2) (`7zip-bin`/`node-unrar-js` через `migration/formats/archiveContainers.ts`!); 2-проходная стабилизация `400ms × 2` (`crawlerDaemon.ts:52`, `directoryWatcher.ts:18,294`); `SHA-256` дедупликация; `Range 206` стриминг файлов; **`bindingOrchestrator.ts:156-258`** переведён с full-scan на ограниченный SQL-срез (`word_similarity`/`similarity` + `.limit(DICOM_CANDIDATE_NAME_LIMIT)`/`:217` и `birthDate` + `.limit(DICOM_CANDIDATE_DOB_LIMIT)`/`:237,:258` — уточнение к пункту брифа `bindingOrchestrator.ts:234`, где фактически стоит `eq(schema.patients.birthDate, normDob.fullIso)` + `LIMIT`, а не full-table scan!); **`lifecycleHooks.ts:467-492`** уже содержит `onReady` автостарт `dicomCrawlerDaemon` при валидном `resolveDicomCrawlerAutostartConfig(process.env)` (при `disabled` молча пропускается).
> - **🔴 Реальные открытые дыры (`485e2ff8` + срез `2026-12-28`, `HEAD = e6d81b4b5b`):** (1) ~~`setupAutoHardwareWatchers` и `dente:dicom-file-detected` не подключены~~ → **✅ закрыто в `27eb2e02c4`** (`attachConfiguredHardwareWatchers` opt-in + `dente:start/stop-auto-hardware-watchers` + `desktopHardwareWatchBridge.ts` в `clinicEventBusBridge.ts`, дедуп `sha256`, **осталось** дослать события с закрытой карточки в серверный `unmatched_imaging_inbox` после `DDL 0372` и чанкового `<=4 МБ` upload); (2) в `apps/api/drizzle/` **нет `0372–0373`** (вершина миграций — `0359`, таблицы `imaging_watch_folders`, `unmatched_imaging_inbox`, `clinical_ops_tasks` ещё не созданы); (3) ~~в `apps/web/package.json:26-28` `@cornerstonejs/codec-*` и `pako` не объявлены~~ → **сверено `2026-12-28`:** `@cornerstonejs/codec-{charls,libjpeg-turbo-8bit,openjpeg,openjph}` уже объявлены в [`apps/web/package.json:27-30`](file:///C:/Clinic_MVP/dental-crm/apps/web/package.json#L27-L30), `@cornerstonejs/{core,dicom-image-loader,tools}` в `:31-33`, `pako` в `:43`; (4) `lifecycleHooks.ts:469-470` не запускает `dicomCrawlerDaemon`, если env-конфиг не задан (`kind === "disabled"` — нет DB-источника папок из `imaging_watch_folders`); (5) устаревшие строки таблицы §0 ниже (`ingestPipeline.ts:153,321` `true`, `bindingOrchestrator.ts:115` full-scan, «нет `.7z`/`.rar`») относятся к первичному аудиту до правок и оставлены для трассировки.


> **Навигация:** [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) | [`08_RELEASE_MASTERPLAN_42_WAVES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md) | [`07_HYDROGEN_READY_TASK_CARDS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md) (`H-47`, `H-48`) | [`08F` (§4.3 Watch Folder)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08F_DEEP_TECHNICAL_CONTRACTS_PG18_PGBOUNCER_ZUSTAND_AND_HARDWARE_SPECS.md)
> **Связанные волны и DDL:** **`W66` (`H-47` → `DDL 0372`)** и **`W67` (`H-48` → `DDL 0373`)** — строго после слота `0371` в монотонном реестре миграций PG18.
> **Принцип архитектуры (80/20):** Оба контура строятся **поверх уже существующих в репо узлов** без дублирования сервисов, с 2FP-слиянием разрозненных заготовок, защитой 4 ГБ ОЗУ / 5400 RPM HDD (`0 readFileSync`, потоковая инспекция, `concurrency = 1`), `FORCE RLS + initPlan`, `*Kopecks BIGINT` и строгим соблюдением `8e` (нулевая блокировка CTA врача) и `8n` (12-ролевая изоляция + суверенитет `solo_doctor`).

---

## 0. Аудит живого кода репозитория (Что уже есть vs Что сломано / Чего не хватает)

| Узел / Файл в репозитории | Что уже реализовано (ФАКТ) | Вскрытые дефекты, разрывы и «гнилые швы» | Решение в `08P` (`H-47` / `H-48`) |
|---|---|---|---|
| [`electron/src/ctDownloadsScanner.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/ctDownloadsScanner.cjs) (`344L`) | Сканирует `Downloads` и `hotFolderPath` по IPC; `scanExternalCtMediaDirectory` проверяет `DICM` magic и блокирует `.exe/.bat` + symlinks | `extractPatientHint` (`L118-131`) — примитивная регулярка без ДР/ID карты/транслита; нет авто-мониторинга, нет отправки в серверную очередь нераспознанных снимков | Переиспользовать безопасный обход ФС; перенести парсинг имени на единый `extractImagingFilenameHints` (ФИО + ДР + ID + зуб FDI + модальность) |
| [`electron/src/twainWiaScannerBridge.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/twainWiaScannerBridge.cjs) & [`dentalHardwareCatalog.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/dentalHardwareCatalog.cjs) (`287L`) | Ищет TWAIN `.ds`, WIA и HotFolder (`Vatech/Sirona/Planmeca/Carestream/Genoray/Medit/3Shape`); `setupDicomFolderWatch` шлёт `dente:hardware-file-detected` | `twainWiaScannerBridge.cjs:936-970`: читает файлы до `4 MB` base64 через `readFile` в IPC; при закрытом окне нет серверной очереди (`unmatched_imaging_inbox`) | Отдельная Electron-волна после `Batch68`: чанковый стриминг в API/Loopback с привязкой к `chairId` / серверной очереди |
| [`electron/src/migrationImagingScanner.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/migrationImagingScanner.cjs) (`415L`) | Потоковый 256 КБ DICOM (`ISO_IR 144/192`), 64 КБ EXIF, streaming SHA-256 (`concurrency=1`) | Живёт отдельно в миграторе, не переиспользуется в постоянном Watch Folder и инспекции архивов | Выделить единый чистый модуль потоковой инспекции заголовков (256 КБ DICOM / 64 КБ EXIF / SHA-256) |
| [`apps/api/src/services/dicom/crawler/`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/dicom/crawler/crawlerDaemon.ts) (`crawlerDaemon.ts`, `archiveInspector.ts`, `ingestPipeline.ts`, `directoryWatcher.ts`) | **Уже на диске (`Scout b7434746`):** `.zip/.7z/.rar` стриминг (`yauzl`/`7zip-bin`/`node-unrar-js`), `400ms×2 + fs.open + SHA-256`, **`autoCreateDraftIfNotFound: false`** (`ingestPipeline.ts:166,339`), Zip-Slip/Zip-Bomb лимит **`512 MB`** | `watchPaths` только в RAM (нет `imaging_watch_folders` / `imaging_ingest_fingerprints` до `DDL 0365`) | Фаза A (**`Batch68`**, Zero-DDL) поверх `imaging_studies` + `proactive_clinical_alerts`; Фаза B (ждёт ОК владельца на **`DDL 0365`**) = таблицы Watch Folder и отпечатков |
| [`apps/api/src/services/dicom/dicomPatientAutoBinder.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/dicom/dicomPatientAutoBinder.ts) & [`fioBinding/`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/imaging/fioBinding/bindingOrchestrator.ts) | **Уже на диске (`Scout b7434746`):** SQL-кандидаты **`pg_trgm`** (`bindingOrchestrator.ts:156-290`), ГОСТ 7.79/ISO-9, Левенштейн, разруливание гомонимов | Расширение сигналов (имя архива, активный визит/кресло, телефон) и пороги `>=92 / 55–91 / <55` | Развернуть `MatchConfidenceEngine` поверх существующего `pg_trgm` без full-table scan |
| [`apps/api/src/routes/imaging/dicomRoutes.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/imaging/dicomRoutes.ts), [`hardware.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/hardware.ts), [`dicomwebStow.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/dicomwebStow.ts) | **Уже на диске (`Scout b7434746`):** `solo_doctor` учтён (`dicomRoutes.ts:65-67`), STOW-RS стримит на диск (`128KB` header read), `isSafeHotFolderPath` в `hardware.ts` | Не-файловые роуты и единый inbox до `DDL 0365`; `DicomHotFolderPanel.tsx` + `DEFAULT_HOT_FOLDER_CONFIG` (`enabled: true`) — несмонтированный сирота (`Scout 65f76c3b`) | Перевести не-файловые роуты, решить 2FP-снос/монтаж `DicomHotFolderPanel` (`enabled: false`), вести спорные в `unmatched_imaging_inbox` |
| [`apps/web/src/components/shift/ShiftTodoListSection.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/shift/ShiftTodoListSection.tsx) (`118L`), [`ShiftIntelligenceSection.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/shift/ShiftIntelligenceSection.tsx) (`67L`), [`ShiftIntelligenceRoleQueuesGrid.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/shift/intelligence/ShiftIntelligenceRoleQueuesGrid.tsx) (`95L`) | Показывают «Что сделать сейчас» и «Задачи по ролям» в `ShiftDesktopRightColumn` | Статичные виджеты поверх `dashboard.recommendedActions.slice(0, 4)` и `roleQueues`; нет фильтров `Сейчас / Итог смены / Срочные`, нет скрытия/откладывания, нет пакетных переходов в дневник с конкретным зубом или к привязке снимка | Преобразовать в **единый Ролевой Центр Задач (`ActionInboxPanel`)** с режимом «Итог смены» (End-of-Shift Sweep), фильтрами, 1-тап действиями и авто-исчезновением при решении |
| [`apps/api/src/sampleData/scheduleSuggestions.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/sampleData/scheduleSuggestions.ts) (`662L`) & [`scheduleIntelligence.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/sampleData/scheduleIntelligence.ts) (`566L`) | Считают `recommendedActions` и `roleQueues` in-memory на основе `DomainState` при `GET /api/dashboard` | 1) Только **4 роли** (`doctor`, `administrator`, `assistant`, `manager`) вместо **12 ролей `rbacMatrix.ts` + `solo_doctor`**; 2) Не видят главные хвосты: пустой дневник при `completed` приёме, **забытые зубы в одонтограмме (счёт/план есть, `tooth_states` пуст/healthy)**, просроченные карты >24/48ч, утечки кассы, ничейные КТ, пришедшие работы ЗТЛ | Заменить генерацию на чтение/синхронизацию из SSOT `clinical_ops_tasks` (`0373`) + `ActionTaskMaterializer` с авто-резолвом по фактам PG18 |
| [`apps/api/src/services/daemons/emrSaviorDaemon.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/daemons/emrSaviorDaemon.ts) (`458L`), [`ztlLookAheadDaemon.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/daemons/ztlLookAheadDaemon.ts) (`289L`), [`proactiveAlertsRepository.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/daemons/proactiveAlertsRepository.ts) (`410L`), [`communicationTasksHandlers.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/communicationRoutes/messagingRoutes/communicationTasksHandlers.ts) (`121L`) | `emrSaviorDaemon` ищет пустые визиты за сегодня; `ztlLookAheadDaemon` проверяет наряды ЗТЛ за 48ч; `proactiveAlertsRepository` пишет в `proactive_clinical_alerts`; `communicationTasks` закрывает задачи обзвона | Живут **разрозненно**: `emrSavior` пишет только в `visits.draftAutosave` и `proactive_clinical_alerts` (в коде остались `043/у` и `804н`), но не имеет **авто-резолва** при подписании карты, не знает про пропущенные зубы в формуле и не связан с UI задач смены; `communication_tasks` оторван от общей очереди администратора | Подключить `emrSavior`, `ztlLookAhead`, `abandonedTreatmentHunter`, `sanpinAndInventory`, `communication_tasks` и `unmatched_imaging_inbox` как провайдеры событий в единый `ActionTaskMaterializer` → `clinical_ops_tasks` |

---

## 1. Контур А — Авто-подхват КТ/Рентгенов/Сканов (`Watch Folder` + `MatchConfidenceEngine` + `Unmatched Radiology Inbox`)

### 1.1. Источники захвата и единая точка входа

Все внешние радиологические и 3D-источники сходятся в единый серверный конвейер `ImagingAutoIngestOrchestrator` (`apps/api/src/services/imaging/ingest/`):

1. **Watch Folder (`chokidar` / `fs.watch` + периодический poll fallback для SMB/NAS):**
   - Поддерживаемые профили программ «из коробки» (расширяют `DENTAL_HARDWARE_PRESETS` и `directoryWatcher.ts`):
     - **Vatech `EzDent-i` / `Ez3D-i` / `Picasso`** (`C:\EzDent-i\Export`, `C:\Ez3D-i\Export`, `Link.ini`, `linkage.xml`).
     - **Planmeca `Romexis`** (`C:\Romexis\Export`, `C:\Romexis\Studies`).
     - **Dentsply Sirona `Sidexis 4` / `Galileos`** (`C:\Sidexis\Export`, `siomin.sdx` SLIDA).
     - **KaVo / `DTX Studio` / `OnDemand3D` / `Cliniview`** (`C:\KaVo\Export`, `C:\OnDemand3D\Export`).
     - **Carestream `CS Imaging` / `CS 3D`** (`C:\Carestream\Export`).
     - **Genoray `Triana` / `Papaya`** (`C:\Triana\Export`), **NewTom `NNT`**, **J. Morita `i-Dixel`**, **Medit Link** (`App Box`), **3Shape `Dental System`**.
     - **Пользовательские папки входящих снимков (режим клиники):** `Downloads` (`Загрузки`), `Telegram Desktop` (`Downloads\Telegram Desktop`), сетевая папка рентген-кабинета (через локального Electron LAN-агента — **без прямых UNC `\\server\share` внутри API-процесса** по соображениям безопасности `hardware.ts:271`), CD/DVD и USB-флешки пациента (через безопасный `scanExternalCtMediaDirectory` с запретом автозапуска `.exe/.bat/.msi` и symlink-escape).
2. **Сетевые протоколы клиники:**
   - **DICOM `C-STORE SCP`** (`dicomCStoreScpServer.ts`) — прямой приём от томографа/ОПТГ.
   - **DICOMweb `STOW-RS`** (`stowHandler.ts`) — загрузка по HTTP/HTTPS из филиалов или сторонних мостов.
3. **Прямой захват в кабинете у кресла (RVG-датчик / интраоральная камера):**
   - `twainWiaScannerBridge.cjs` (TWAIN 32-bit out-of-process helper, WIA `ShowAcquireImage`, или HotFolder конкретного датчика).
   - **Жёсткая привязка к рабочему месту и креслу (`workstation_id`, `chair_id`):** в `imaging_watch_folders` и `clinic_hardware_devices` папка/датчик могут быть привязаны к конкретному `chair_id`.

### 1.2. Защита 4 ГБ ОЗУ / 5400 RPM HDD и потоковая инспекция архивов (`0 readFileSync`)

> **Жёсткий закон железа (08F §4.3 + `8wx`):** Ни один КТ-архив (200–800 МБ) или 3D-скан **никогда** не загружается целиком в V8 Heap.

1. **Защита от недописанного файла (Half-Written File Guard):**
   - Аппарат КТ пишет архив или папку срезов от 3 до 30 секунд. Watch-агент (и `HotFolderWatchController`, и Electron `twainWiaScannerBridge.cjs`) запрещает чтение по первому `fs.watch` событию.
   - Применяется **2-проходный стабилизатор**: опрос `(fileSize, mtimeMs)` с шагом `400ms` (минимум 2 одинаковых замера подряд; для папки — отсутствие изменений числа файлов и суммарного размера в течение `1500ms`) + проверка отсутствия эксклюзивной блокировки Windows (`fs.open(path, "r+")` или `"r"` с последующим немедленным `close()`, при `EBUSY`/`EACCES` — экспоненциальный ретрай до 40 раз / 30 сек).
2. **Потоковая обработка архивов без OOM (`concurrency = 1` на HDD):**
   - **`.zip`:** инспекция Central Directory и чтение первых `256 КБ` первого среза строго через **`yauzl`** (уже в `apps/api/package.json`) / `archiveInspector.ts` — `0` полной распаковки до проверки.
   - **`.7z`:** потоковое чтение заголовков и извлечение строго целевых DICOM/изображений через **`7zip-bin`** (`l -slt` + `e -so` / поток во временную квотированную директорию под `AbortSignal` с лимитом **`MAX_UNCOMPRESSED_BYTES = 512 MB`** — актуализировано по факту кода, проверкой Zip-Slip `..` и фильтрацией `.exe/.dll/.bat`).
   - **`.rar`:** чтение списка файлов и извлечение первого среза / медиафайлов через **`node-unrar-js`** (уже в `apps/api/package.json`, чанковый режим с жёстким лимитом RAM буфера и таймаутом).
   - **Папки / `DICOMDIR`:** чтение `DICOMDIR` (при наличии) либо первых `256 КБ` первого валидного `DICM` среза (`parseDicomHeader256Kb` + `ISO_IR 144` / `ISO_IR 192`), плюс 64 КБ EXIF для фото/RVG JPEG/PNG/TIFF.
   - **Дедупликация до копирования и распаковки:** потоковый расчёт `SHA-256` (для архива/одиночного снимка чанками `64 КБ`, для многофайловой КТ-папки — composite fingerprint `sha256(studyInstanceUid + ":" + sliceCount + ":" + sortedFirstAndMidSliceHashes)`). Сверка с `imaging_ingest_fingerprints` и `imaging_studies.study_instance_uid` (в одной короткой read-транзакции PG18 **без удержания соединения во время дискового I/O**!).
   - **Electron → Server upload:** при обнаружении файла на локальном ПК врача/рентген-кабинета Electron отправляет его на API чанками по `4 МБ` с `concurrency = 1` (и `Idempotency-Key` = UUIDv7, детерминированный от `sha256`) либо при совпадении хоста (Соло-ПК) передаёт локальный верифицированный путь через loopback `127.0.0.1` без лишнего копирования по сети.

### 1.3. Грамматика извлечения подсказок из имени файла, архива и пути (`extractImagingFilenameHints`)

Частая реальность клиники: рентген-лаборант или другой центр прислал архив `Иванов_Иван_1985-04-12.zip`, `Ivanov I.I. 12.04.1985 CBCT.7z`, `Пациент_4512_зуб36.png` или `Петрова МА 1990_ОПТГ.rar`, причём внутри DICOM-тегов `PatientName (0010,0010)` может быть пусто или стоять `Anonymous` / `Patient 1`!

Единый детерминированный парсер `packages/shared/src/imaging/imagingFilenameParser.ts` извлекает (в порядке приоритета без ложных срабатываний на технические коды):
1. **Внешний ID / Номер карты:** явные токены `(?:card|chart|pat|pid|id|карта|№)[_\-\s#:]*([A-Za-z0-9-]{2,24})`, либо UUID карты.
2. **Дата рождения (`birthDate`):**
   - ISO `YYYY-MM-DD` / `YYYY.MM.DD` / `YYYY_MM_DD` (`1985-04-12`).
   - СНГ формат `DD.MM.YYYY` / `DD-MM-YYYY` / `DD_MM_YYYY` (`12.04.1985`).
   - Слитный 8-значный `YYYYMMDD` или `DDMMYYYY` (валидация диапазона года `1915 .. currentYear`, чтобы не спутать с датой самого снимка!).
   - *Эвристика «Дата снимка vs Дата рождения»:* если дата находится в интервале `[today - 365 days .. today + 1 day]`, это почти наверняка **дата исследования (`studyDateHint`)**, а не дата рождения взрослого пациента! Если в имени 2 даты — ранняя (`<= today - 2 years`) идёт в `birthDate`, поздняя — в `studyDateHint`.
3. **Телефон (редко, но бывает в Telegram-выгрузках):** `+7...` / `89...` (10–11 цифр) — нормализуется к последним 10 цифрам для поиска в `patients.phone`.
4. **Зуб по FDI (`toothCode`):** `(?:зуб|tooth|z|t)[_\-\s#]*([1-4][1-8]|[5-8][1-5])\b` (только валидные FDI без путаницы с датами и годами).
5. **Модальность (`detectedModality`):** `CBCT` (`клкт|cbct|3d|ct|кт|picasso|ez3d|galileos|romexis`), `OPG` (`оптг|opg|pan|панорама|orthophos`), `TRG` (`трг|trg|ceph|цефал`), `RVG` (`рвг|rvg|прицел|sensor|ezsensor`), `STL` (`.stl|.ply|.obj`), `PHOTO`.
6. **ФИО / Инициалы (`nameTokens`):** после вырезания стоп-слов (`cbct`, `клкт`, `dicom`, `export`, `study`, `opg`, `оптг`, `archive`, `архив`, `снимок`, `patient`, `пациент`, `anon`, `anonymous`, дат, номеров зубов и расширений) из имени файла **и ближайшей родительской папки** (например `.../Иванов Иван/DICOMDIR`) выделяются 1–3 словесных токена (кириллица и латиница) + флаг инициалов (`И.И.` / `I.I.`). Стоп-слова вида `Patient 1`, `Test`, `Unknown`, `Пациент`, `Новый пациент`, `Безымянный` маркируются флагом `isGenericPlaceholderName = true` (0 баллов за ФИО!).

### 1.4. Движок Умной Привязки (`MatchConfidenceEngine` — Zero Blind `.limit(1)`)

> **Анти-минный инвариант:** Полный отказ от `autoCreateDraftIfNotFound: true` по умолчанию и от `SELECT ... FROM patients` всей таблицы в память (`bindingOrchestrator.ts:115`)!

#### Шаг 1. Быстрый отбор кандидатов в PG18 (без full-table scan)
Внутри короткой `READ ONLY` транзакции с `organization_id` (и учётом `merged_into_patient_id IS NULL`):
1. **Прямой индекс:** по `UUID` или `administrative_profile->>'chartNumber' / 'medicalCardNumber' / 'vatechPatId'` или по нормализованному телефону (если найден в имени файла).
2. **Триграммный / токеновый отбор (`pg_trgm` / `ILIKE`):** берётся первый значимый токен фамилии (в исходном алфавите + транслит RU↔EN из `translitUtils.ts`, `LIMIT 30` на клинику).
3. **Контекст активных визитов и кресел (`Temporal Chairside Window`):** выбираются визиты / приёмы за окно `[capturedAt - 90 min .. capturedAt + 30 min]` в той же `clinic_id` (с приоритетом на `chair_id` источника Watch Folder / RVG датчика!).

#### Шаг 2. Детерминированная матрица уверенности (`0..100` баллов)

| Сигнал совпадения | Вес (баллы) | Жёсткие условия и штрафы (Guardrails) |
|---|---|---|
| Точный `UUID` пациента в `PatientID` / имени файла | `+100` | Мгновенный `AUTO_ATTACH (100)` при `merged_into_patient_id IS NULL` (иначе резолвим в целевую карту слияния) |
| Точный `chartNumber` / `medicalCardNumber` / `vatechPatId` (1:1 уникальный в `organization_id`) | `+96` | Если найдено `> 1` пациента с таким номером или есть конфликт ДР (`> 1` года разницы) -> штраф `-45`, переход в `CANDIDATE_MATCH` |
| Полное ФИО (3 токена, схожесть `>= 0.92` с ГОСТ-транслитом) + точная Дата Рождения (`YYYY-MM-DD`) | `+95` | При наличии тёзки с разрывом скора `< 8` и без точной ДР -> принудительно `CANDIDATE_MATCH` |
| Фамилия + Имя (2 токена, схожесть `>= 0.90`) + точная Дата Рождения | `+92` | Требует отсутствия второго кандидата с тем же ФИО + годом рождения |
| **Chairside Sensor Capture** (RVG / интраоральная камера / датчик с привязанным `chair_id`) во время активного приёма (`status IN ('in_chair','arrived','in_progress')`, окно `[startsAt - 5m .. endsAt + 10m]`) | `+94` | Действует **ТОЛЬКО** если: (а) в этом `chair_id` сейчас ровно 1 активный пациент, (б) в DICOM/имени файла НЕТ противоречащего чужого ФИО (`isGenericPlaceholderName` или пусто). Если есть чужое ФИО -> **БЛОК `AUTO_ATTACH`**, перевод в `CANDIDATE_MATCH` («Снято в кресле №2 у Петрова, но файл подписан как Сидоров!»)! |
| Фамилия + Инициалы + точная Дата Рождения | `+88` | Если в клинике нет других кандидатов с той же фамилией и ДР, и есть визит сегодня -> `+6` = `94` (`AUTO_ATTACH`), иначе `CANDIDATE_MATCH` |
| ФИО без ДР (единственный кандидат в клинике) + визит за последние `±24ч` | `+84` | В `CANDIDATE_MATCH` (подтверждение в 1 тап у врача/админа, чтобы не привязать однофамильца) |
| Совпадение по телефону (если указан в имени архива) + частичное ФИО | `+93` | При 1 уникальной карте с таким телефоном (не семейный дубль без ФИО) |
| Конфликт даты рождения (`|yearA - yearB| > 1`) | `-45` (cap `<= 50`) | Жёсткий запрет авто-привязки, даже при 100% совпадении ФИО (отец и сын с одинаковым ФИО!) |
| Стоп-имя (`Patient 1`, `Test`, `Anonymous`, пусто) без активного кресла | `0` | Прямой перевод в `UNMATCHED` |

#### Шаг 3. Три чётких исхода маршрутизации
1. **`AUTO_ATTACH` (`confidence >= 92`, отсутствие конфликтов и гомонимов):**
   - Тихо в фоне создаётся/обновляется запись в `imaging_studies` (`binding_status = 'auto_bound'`, `patient_id`, при известном визите — `visit_id` и `doctor_id`), для прицельных RVG зеркалируется в `xray_scans` (или единый поток в будущем), записывается доза в журнал СанПиН.
   - **0 всплывающих модалок!** Врач у кресла видит мягкий чип «Новый снимок прикреплён (зуб 36)» прямо в карточке приёма / полосе снимков (или WebSocket-обновление).
2. **`CANDIDATE_MATCH` (`55 <= confidence < 92`, либо гомонимы, либо конфликт «кресло vs имя файла»):**
   - Создаётся запись в `unmatched_imaging_inbox` со статусом `pending_review`, приложенным превью (`.webp` `<= 64 КБ` из центрального среза КТ или миниатюра RVG/ОПТГ), списком до 5 кандидатов (`candidates_jsonb` с указанием причины и % уверенности) и сохранением сырого пути/файла (без потери ни одного байта).
   - Генерируется операционная задача `UNMATCHED_IMAGING` в `clinical_ops_tasks` (для админа/рентген-лаборанта сразу, и для врача активного кресла/смены).
3. **`UNMATCHED` (`confidence < 55` или `Archive_01.zip` / нераспознанный архив без читаемых тегов):**
   - Попадает в `unmatched_imaging_inbox` со статусом `unmatched`, превью среза/снимка (или иконкой нераспознанного пакета с логом содержимого), кнопками **«Привязать к пациенту»** / **«Создать карту пациента»** (ручное создание по нажатию человека, **никогда втихую ботом!**) / **«Отклонить (не снимок клиники)»**.

### 1.5. Контракты TypeScript & Zod (Контур А)

```ts
// packages/shared/src/imaging/autoIngestContracts.ts
import { z } from "zod";

export const imagingWatchVendorSchema = z.enum([
  "vatech",
  "planmeca",
  "sirona",
  "kavo",
  "carestream",
  "cybermed",
  "genoray",
  "newtom",
  "morita",
  "medit",
  "threeshape",
  "downloads",
  "telegram",
  "usb_media",
  "generic",
]);

export const imagingWatchFolderSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  clinicId: z.string().uuid(),
  workstationId: z.string().uuid().nullable(),
  chairId: z.string().uuid().nullable(),
  vendorPreset: imagingWatchVendorSchema,
  displayName: z.string().min(1).max(160),
  localFolderPath: z.string().min(1).max(500),
  autoAttachPolicy: z.enum(["confidence_92_plus", "chair_and_confidence", "always_inbox_review"]),
  isActive: z.boolean(),
  lastEventAt: z.string().datetime().nullable(),
  lastError: z.string().max(500).nullable(),
});

export const unmatchedCandidateSchema = z.object({
  patientId: z.string().uuid(),
  fullName: z.string(),
  birthDate: z.string().nullable(),
  matchScore: z.number().int().min(0).max(100),
  matchReasons: z.array(z.string()),
  hasAppointmentToday: z.boolean(),
  chairName: z.string().nullable(),
});

export const unmatchedImagingInboxItemSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  clinicId: z.string().uuid(),
  sourceKind: z.enum(["watch_folder", "dicom_cstore", "dicomweb_stow", "rvg_sensor", "usb_media", "archive_upload"]),
  vendorPreset: imagingWatchVendorSchema,
  modality: z.enum(["CBCT", "OPG", "TRG", "RVG", "PHOTO", "STL", "UNKNOWN"]),
  originalFileName: z.string(),
  fileSizeBytes: z.number().int().nonnegative(),
  sha256: z.string().length(64),
  previewThumbUrl: z.string().nullable(),
  parsedFullName: z.string().nullable(),
  parsedBirthDate: z.string().nullable(),
  parsedChartNumber: z.string().nullable(),
  parsedToothCode: z.string().nullable(),
  detectedChairId: z.string().uuid().nullable(),
  detectedDoctorId: z.string().uuid().nullable(),
  capturedAt: z.string().datetime(),
  confidenceScore: z.number().int().min(0).max(100),
  status: z.enum(["pending_review", "unmatched", "bound", "dismissed", "expired"]),
  candidates: z.array(unmatchedCandidateSchema),
  boundStudyId: z.string().uuid().nullable(),
  boundPatientId: z.string().uuid().nullable(),
  escalatedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
```

### 1.6. Миграция PG18 `DDL 0372`: `0372_auto_imaging_ingest_and_unmatched_inbox.sql`

> 📦 Полный SQL-листинг `DDL 0372` (строки `190–335`) перенесён 1:1 в [`_archive/08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT_ARCHIVE.md`](./_archive/08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT_ARCHIVE.md).

## 2. Контур Б — Богатейший Ролевой Центр Задач Клиники (`Clinical & Operational Action Inbox`)

### 2.1. Базовая философия (Anti-Spam, Auto-Resolve & End-of-Shift Sweep)

1. **Единый источник задач вместо разрозненных списков:** сейчас `ShiftTodoListSection`, `ShiftIntelligenceRoleQueuesGrid`, `proactive_clinical_alerts`, `emrSaviorDaemon` и `communication_tasks` живут раздельно. Новый **`ActionTaskMaterializer`** (`apps/api/src/services/tasks/actionTaskMaterializer.ts`) агрегирует факты из PG18 и материализует их в таблицу `clinical_ops_tasks` (`DDL 0373`).
2. **Детерминированный Auto-Resolve (`0` ручной кликомании):**
   - Как только врач заполнил и сохранил/подписал дневник визита → задача `UNFILLED_VISIT_DIARY` **автоматически переводится в `status = 'auto_resolved'` (`resolved_reason = 'visit_diary_filled'`)** и мгновенно исчезает из списка!
   - Как только зуб 36 переведён в `tooth_states` (или привязана пломба/удаление/коронка в формуле) → задача `MISSING_TOOTH_CHART_UPDATE` **авто-закрывается сама**.
   - Как только снимок из `unmatched_imaging_inbox` привязан к пациенту → `UNMATCHED_IMAGING` **авто-закрывается сама**.
   - Как только выставлен и оплачен счёт за завершённый приём → `UNBILLED_COMPLETED_VISIT` **авто-закрывается сама**.
   - Триггер пересчёта: (а) быстрый инкрементальный хук на событиях `visit.saved`, `odontogram.updated`, `imaging.bound`, `invoice.created`, `payment.completed`, `lab_order.updated`, `treatment_plan.approved` (через `onTenantTxCommit` → фоновая лёгкая ревалидация пациента/визита); (б) полный проход **End-of-Shift Sweep** (за 45 мин до закрытия смены клиники/врача, по кнопке «Подвести итог смены» и по крону `20:30` / `21:00` в `clinicTimezone`).
3. **Защита `8e` (Ноль блокирующих модалок) и Anti-Nanny:**
   - Врач **может** уйти и закрыть рабочий день в любой момент, даже с открытыми хвостами — система мягко показывает «Итог смены» и при пропуске переносит задачи в утреннюю сводку (или эскалирует главврачу после заданного SLA, например `> 24ч`).
   - Если все дела по роли закрыты — экран показывает **`0px` шума** (или одну спокойную строку «На смене всё закрыто» в конце дня), никаких искусственных алертов ради заполнения места!
4. **Живой уважительный клинический язык (0% грубости и дев-жаргона в UI):**
   - Никаких `043/у`, `804н`, `54-ФЗ`, `UUID`, `API`, `ReAct`, `1 клик` в интерфейсе.
   - Вместо грубых черновых фраз — чёткий, живой, деловой русский язык, бьющий точно в проблему:
     - *«Медкарта приёма не заполнена — Иванов И.П. (14:00)»* → `[Заполнить дневник]`
     - *«Отметьте зуб 36 в формуле — в счёте есть лечение кариеса, в схеме зуб чистый»* → `[Открыть зуб 36]`
     - *«Снимок КТ ждёт привязки (Иванов_1985.zip, 3D, 15:20)»* → `[Привязать к пациенту]`
     - *«План лечения на 84 500 ₽ не согласован уже 4 дня — Петрова А.С.»* → `[Согласовать план]`
     - *«Приём завершён без счёта — Сидоров К.М. (11:30, врач Орлов)»* → `[Выставить счёт]`

---

### 2.2. Полный каталог задач (12 ролей `rbacMatrix.ts` + суверенитет `solo_doctor`)

> **Жёсткое правило изоляции (`8n`):** в `solo_doctor` (`clinicMode === 'solo_doctor'`) все задачи корпоративных ролей (`curator`, `marketer`, `call_center_operator`, `dental_technician`, чужие врачи, сеть филиалов) физически **не генерируются и не рендерятся (`0px`)**. Соло-врач видит чистый 5-пунктовый объединённый чеклист дня + «Хвосты перед уходом» (карта, зубы, снимки, оплата, записи на завтра).

#### А. Врач-клиницист (`doctor`)
| `task_code` | Фаза (`visibility_phase`) | Точный SQL/фактический детектор (PG18) | Условие авто-резолва | 1-тап действие в UI |
|---|---|---|---|---|
| `UNFILLED_VISIT_DIARY` | `realtime` + `end_of_shift` | `appointments.status IN ('completed','in_chair')` (или `visits.created_at` сегодня) и `visits.status = 'draft'` ИЛИ пустые `complaint`/`diagnosis`/`doctor_summary` И нет непустого `visit_diaries.content` | `visits.status = 'signed'` ИЛИ заполнены жалоба/диагноз/лечение в дневнике | `open_visit_diary` (сразу открыть дневник + предсобранный голосовой/текстовый черновик) |
| `MISSING_TOOTH_CHART_UPDATE` | `realtime` + `end_of_shift` | В `treatment_items` / `invoice_items` / подписанном `visit_diaries.diagnosis_tooth` за последние 24ч есть лечение по зубу `X` (кариес/пульпит/пломба/удаление/имплант/коронка), а в `tooth_states` для `(patient_id, tooth_number = X)` по-прежнему `state = 'healthy'` или нет записи в `tooth_state_history` за день визита | В `tooth_states` / `tooth_state_history` по зубу `X` зафиксировано изменение | `open_odontogram_tooth` (открыть формулу сразу с выделенным зубом `X` и предложенным статусом) |
| `UNMATCHED_IMAGING_FOR_DOCTOR` | `realtime` + `end_of_shift` | Запись в `unmatched_imaging_inbox` (`status IN ('pending_review','unmatched')`) с `detected_doctor_id = user.id` или снятая в `chair_id` во время его смены сегодня | `unmatched_imaging_inbox.status IN ('bound','dismissed')` | `open_imaging_bind_drawer` (превью + 1-тап выбор пациента) |
| `UNAPPROVED_TREATMENT_PLAN` | `end_of_shift` | В `treatment_plans` (`doctor_id = user.id`) есть план со статусом `'Draft'` / `'Proposed'` и `total_price_kopecks > 0` старше 24ч, без записи на следующий этап | План переведён в `'Approved'` / `'InProgress'` / `'Declined'` | `open_treatment_plan` |
| `MISSING_INFORMED_CONSENT` | `realtime` | Запланирован (сегодня/завтра) или проведён инвазивный приём (удаление, имплантация, эндодонтия), но в `documents` нет подписанного `informed_consent` на текущий план/этап | Подписан или загружен ИДС | `open_documents_consent` |
| `DIARY_COSIGN_OR_LAB_REVIEW` | `realtime` | Входящий запрос со-подписи (`visits.co_signed_by_user_id` / `H-38`) ИЛИ наряд `lab_orders` в статусе `fitting` / `ready_for_doctor_check` (утвердить оттенок/CAD) | Со-подпись поставлена / статус наряда обновлён | `open_cosign_or_lab` |
| `POST_OP_CONTROL_CALL` | `end_of_shift` | Завершено сложное удаление / имплантация / приём по острой боли сегодня → напоминание проконтролировать самочувствие завтра | Создана заметка контроля или закрыта коммуникация | `open_post_op_note` |

#### Б. Администратор и Регистратор (`senior_admin`, `registrar`)
| `task_code` | Фаза | Точный детектор (PG18) | Условие авто-резолва | 1-тап действие в UI |
|---|---|---|---|---|
| `UNBILLED_COMPLETED_VISIT` | `realtime` + `end_of_shift` | `appointments.status = 'completed'` (кроме бесплатных контрольных/осмотров по прайсу 0 ₽ или гарантии), но за этот визит нет `patient_invoices` и нет `payments` (`estimated_revenue_kopecks > 0` из назначенных позиций/среднего чека) | Создан счёт / оплата или отметка «Бесплатный осмотр» | `open_visit_billing` |
| `UNCONFIRMED_TOMORROW_APPTS` | `realtime` + `end_of_shift` | Приёмы на завтра в статусе `planned` без подтверждения (`communication_tasks` / отметки звонка/SMS) | Статус изменён на `confirmed` или отправлено подтверждение | `open_confirm_queue` (пакетная отправка / обзвон) |
| `UNMATCHED_IMAGING_RECEPTION` | `realtime` | Все входящие в `unmatched_imaging_inbox` (`watch_folder` / USB / `Downloads` / `Telegram`) со статусом `unmatched` или `pending_review` | Привязано к пациенту или отклонено | `open_imaging_bind_drawer` |
| `LAB_ORDER_ARRIVED_BOOK_PATIENT` | `realtime` | `lab_orders.status IN ('received','ready_in_clinic')`, но у пациента нет будущей записи на примерку/установку (`fitting_appointment_id IS NULL`) | Создана запись и заполнено `fitting_appointment_id` | `book_lab_fitting` |
| `PATIENT_DATA_COMPLIANCE_GAP` | `realtime` | У пациента сегодняшнего/завтрашнего визита нет телефона ИЛИ отсутствует отдельное согласие на ПДн (420-ФЗ) ИЛИ стоит флаг отказа от СНИЛС без распечатанного отказа ЕГИСЗ | Телефон/согласие/отказ зафиксированы | `open_patient_compliance` |
| `CASH_SHIFT_OR_REFUND_TAIL` | `end_of_shift` | Открытая кассовая смена приближается к 23ч (54-ФЗ таймер из `08F` §4.1) или есть необработанный запрос возврата | Закрыта смена / оформлен возврат | `open_cash_shift_close` |
| `SCHEDULE_GAP_WAITLIST_FILL` | `realtime` | На завтра в сетке есть окно `>= 60` мин при наличии подходящих пациентов в листе ожидания | Слот занят или помечен | `open_waitlist_picker` |

#### В. Куратор лечения (`curator` — `0px` в `solo_doctor`!)
| `task_code` | Фаза | Точный детектор (PG18) | Условие авто-резолва | 1-тап действие |
|---|---|---|---|---|
| `CURATOR_HIGH_VALUE_PLAN_STALLED` | `realtime` | `treatment_plans.total_price_kopecks >= 5000000` (от 50 000 ₽) без записи на лечение `> 5` дней | Создана запись или зафиксирован контакт куратора | `open_curator_followup` |
| `CURATOR_DECLINED_PLAN_ALTERNATIVE` | `realtime` | Отказ от основного плана при отсутствии сохранённой альтернативы («Эконом/Оптимум») | Создана альтернатива / закрыто возражение | `open_plan_alternatives` |

#### Г. Ассистент и Старшая медсестра (`assistant`, `senior_nurse`)
| `task_code` | Фаза | Точный детектор (PG18) | Условие авто-резолва | 1-тап действие |
|---|---|---|---|---|
| `CHAIR_PREP_NEXT_VISIT` | `realtime` | Через `<= 45` мин приём с имплантацией/ортопедией — проверить наличие наряда ЗТЛ и снимков | Подготовка отмечена / наряд в клинике | `mark_chair_prepared` |
| `SANPIN_AUTOCLAVE_OR_STOCK_BATCH` | `end_of_shift` | Открытый суточный пакетный журнал автоклавирования или критичный остаток позиции в локации `MAIN` (только бэк-офис, **0 блокировок у кресла 8v!**) | Закрыт пакетный журнал / оформлен заказ | `open_sanpin_batch` |

#### Д. Руководитель и Главврач (`owner`, `head_doctor`)
| `task_code` | Фаза | Точный детектор (PG18) | Условие авто-резолва | 1-тап действие |
|---|---|---|---|---|
| `OVERDUE_UNSIGNED_EMR_ESCALATION` | `escalated` | Неподписанные/пустые карты врачей старше `24ч` (warning) / `48ч` (critical — риск проверок РЗН и судов!) — группируется по врачу, без спама 100 строк | Врач подписал карту | `open_overdue_emr_table` |
| `ORPHAN_IMAGING_ESCALATION_24H` | `escalated` | Записи в `unmatched_imaging_inbox`, не привязанные `> 24ч` | Привязано / отклонено | `open_imaging_bind_drawer` |
| `REVENUE_LEAKAGE_ANOMALY` | `end_of_shift` | Завершённые приёмы без счёта `> 12ч`, несогласованные скидки `> 15%`, или возвраты за смену (`sum(estimated_revenue_kopecks)`) | Разобрано / счёт выставлен / подтверждено | `open_revenue_audit` |
| `REGULATORY_OR_LOAD_RISK` | `realtime` | Просроченные отправки ЕГИСЗ `> 1` раб. дня, ошибки МДЛП, загрузка кресел на следующую неделю `< 60%` | Устранено в контуре | `open_ops_drilldown` |

#### Е. Специализированные роли (`accountant`, `call_center_operator`, `marketer`, `dental_technician`)
- **`accountant`:** расхождения эквайринга, непривязанные банковские выписки, незакрытые ЗП-ведомости, просрочки налогового календаря.
- **`call_center_operator`:** пропущенные входящие звонки, новые лиды без ответа `> 15` мин, подтверждение записей и обзвон листа ожидания.
- **`marketer`:** кампании с просевшим ROI, запросы отзывов после успешного лечения (при наличии согласия 41-ФЗ).
- **`dental_technician`:** новые наряды ЗТЛ в статусе `sent`, просрочки сроков сдачи `< 24ч`, замечания врача по примерке.

---

### 2.3. Контракты TypeScript & Zod (Контур Б)

```ts
// packages/shared/src/tasks/clinicalOpsTasksContracts.ts
import { z } from "zod";
import { granularStaffRoleSchema } from "../security/rbacMatrix.js";

export const clinicalOpsTaskDomainSchema = z.enum([
  "emr_diary",
  "odontogram_sync",
  "radiology_inbox",
  "treatment_plan",
  "documents_legal",
  "billing_leakage",
  "schedule_waitlist",
  "lab_ztl",
  "curator_funnel",
  "sanpin_inventory",
  "executive_audit",
  "communications",
]);

export const clinicalOpsTaskPrioritySchema = z.enum(["urgent", "important", "normal"]);
export const clinicalOpsTaskPhaseSchema = z.enum(["realtime", "end_of_shift", "escalated"]);
export const clinicalOpsTaskStatusSchema = z.enum([
  "open",
  "snoozed",
  "auto_resolved",
  "manual_done",
  "dismissed",
]);

export const clinicalOpsTaskSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  clinicId: z.string().uuid(),
  taskCode: z.string().min(1).max(64),
  domain: clinicalOpsTaskDomainSchema,
  targetRole: granularStaffRoleSchema,
  assigneeUserId: z.string().uuid().nullable(),
  patientId: z.string().uuid().nullable(),
  patientFullName: z.string().nullable(),
  visitId: z.string().uuid().nullable(),
  appointmentId: z.string().uuid().nullable(),
  unmatchedInboxId: z.string().uuid().nullable(),
  toothCode: z.string().nullable(),
  title: z.string().min(1).max(200),
  detail: z.string().max(600),
  priority: clinicalOpsTaskPrioritySchema,
  visibilityPhase: clinicalOpsTaskPhaseSchema,
  status: clinicalOpsTaskStatusSchema,
  estimatedRevenueKopecks: z.number().int().nonnegative(),
  actionKind: z.string().min(1).max(64),
  actionLabel: z.string().min(1).max(64),
  actionPayload: z.record(z.unknown()),
  dueAt: z.string().datetime().nullable(),
  snoozedUntil: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});

export const endOfShiftSweepResponseSchema = z.object({
  clinicId: z.string().uuid(),
  shiftDateYmd: z.string(),
  isSoloDoctorMode: z.boolean(),
  openTotalCount: z.number().int().nonnegative(),
  urgentCount: z.number().int().nonnegative(),
  estimatedAtRiskKopecks: z.number().int().nonnegative(),
  canCloseShiftWithoutBlocking: z.literal(true), // Mandate 8e: always true!
  tasks: z.array(clinicalOpsTaskSchema),
  roleCounters: z.array(
    z.object({
      role: granularStaffRoleSchema,
      roleTitle: z.string(),
      openCount: z.number().int().nonnegative(),
      urgentCount: z.number().int().nonnegative(),
    }),
  ),
});
```

### 2.4. Миграция PG18 `DDL 0373`: `0373_clinical_ops_tasks_and_shift_sweep.sql`

> 📦 Полный SQL-листинг `DDL 0373` (строки `495–613`) перенесён 1:1 в [`_archive/08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT_ARCHIVE.md`](./_archive/08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT_ARCHIVE.md).

## 3. UI/UX и Поэкранные Сценарии (`PC 1440×900` + `Mobile 390×844` Apple HIG)

### 3.1. Общие правила интерфейса (8e, 8al, 8am, 8zg)
1. **Запрет дев-жаргона и спама:** на экране нет слов `UUID`, `API`, `SHA-256`, `Watch Folder daemon`, `ReAct`, `043/у`, `804н`, `54-ФЗ`, `1 клик`. В настройках оборудования — спокойный заголовок **«Папки рентгена и КТ»**; в центре задач — **«Задачи смены»** / **«Итог смены»**.
2. **Иерархия кнопок:** ровно 1 залитая Primary CTA `#0d9488` на экран/модалку; все кнопки в строках списка задач и снимков («Открыть дневник», «Отметить зуб 36», «Привязать», «Назначить») — строго Secondary (`var(--paper)` / `rgba(255,255,255,0.05)` + `var(--line)`), без зелёных/синих заборов.
3. **Защита от перегруза 1-го слоя:**
   - В `ShiftDesktopRightColumn` (`ShiftTodoListSection`) по умолчанию показывается компактный Segmented-переключатель: `[ Мои сейчас (N) | Итог смены (M) | Неразобранные КТ (K) ]`.
   - Если `N + M + K === 0` — спокойная 1-строчная карточка «Все приёмы, формулы, снимки и оплаты закрыты» (`0px` шума).
   - На мобильных (`<= 768px`): `BottomSheetSurface` (`rounded-t-[24px]`, тач-цели `>= 44×44px`, `0px` горизонтального скролла), без обрезания названий кнопок и чипов.

### 3.2. Поток «Нераспознанные снимки» (`UnmatchedRadiologyInboxModal` — апгрейд `DicomImportManagerModal`)
- **Единое окно без дублей:** дорабатывается существующий `DicomImportManagerModal.tsx` (не создаётся второй `Modal2`!), который переходит на `/api/imaging/inbox`.
- **Darkroom-превью:** зона предпросмотра среза КТ / RVG / ОПТГ в спокойном тёмном негатоскопе (`#0b1116`), правая панель (>= 360px) — подсказка из имени/DICOM (`Иванов И., 12.04.1985`, `Кресло №2, 14:20`), список 1–3 лучших кандидатов с кнопкой **«Привязать к Иванову И.И.»** (Secondary), поиском по картотеке и кнопкой **«Создать нового пациента»** (открывает предзаполненную форму, без авто-мусора в БД!).
- **Пакетное действие:** при выборе 3–10 прицельных RVG-снимков одного пациента из папки — кнопка **«Привязать пачкой к пациенту»** под единый визит.

### 3.3. Поток «Итог смены» (`EndOfShiftSweepDrawer` / встроенный вид в `#shift`)
- **Для Врача перед уходом:** кнопка **«Подвести итог смены»** в шапке смены (или мягкий бейдж в конце рабочего дня) раскрывает 3 сгруппированные секции:
  1. **Медкарты и зубы** (*«Не заполнена карта: Иванов И.П.»*, *«Зуб 36 не отмечен в формуле»*) — клик переводит прямо на вкладку визита/зуба с предзаполненным черновиком.
  2. **Снимки без пациента** — inline-привязка к пациентам сегодняшних приёмов без выхода со страницы!
  3. **Согласования и документы** — неподписанные планы, запросы со-подписи, ИДС.
  - В футере — **«Закрыть смену и выйти»** (НИКОГДА не `disabled`! Если остались хвосты, спокойный текст: *«2 незакрытых дела останутся в утреннем списке»*).
- **Для Соло-врача (`solo_doctor`):** все его клинические дела + кассовые хвосты + напоминания на завтра в одном 5-пунктовом списке без вкладок ролей и корпоративных очередей.
- **Для Администратора / Руководителя:** группировка по доменам («Неоплаченные приёмы — 14 200 ₽», «Подтвердить на завтра — 7 визитов», «Просроченные карты врачей >24ч — таблица по врачам», «Работы ЗТЛ в клинике — 2»).

---

## 4. Матрица Рисков, Безопасность, 4 ГБ ОЗУ и План 6Г-Тестов

| Риск / Вектор атаки | Митигация в архитектуре `08P` |
|---|---|
| **Ошибочная привязка КТ к тёзке (152-ФЗ / врачебная ошибка!)** | Жёсткий порог `>= 92%` для автопривязки; штраф `-45` (cap `50%`) при конфликте года рождения; при наличии второго похожего кандидата с отрывом `< 8` — принудительный `CANDIDATE_MATCH`; при несовпадении имени файла с пациентом в кресле — запрет автопривязки. |
| **Мусорные дубли пациентов от неизвестных архивов** | Полный запрет `autoCreateDraftIfNotFound: true` в авто-демоне и STOW-RS; неизвестные уходят строго в `unmatched_imaging_inbox`. |
| **OOM / зависание на 4 ГБ ОЗУ и 5400 RPM HDD (архивы `.zip`/`.7z`/`.rar` 500+ МБ)** | 2-проходная проверка стабильности `400ms × 2` + `fs.open`; потоковые `yauzl` / `7zip-bin` / `node-unrar-js` (`concurrency = 1`); чтение только `256 КБ` заголовка; жёсткий лимит распаковки `1024 МБ` и блокировка Zip-Slip (`..`) + `.exe/.bat/.ps1`. |
| **Path Traversal / UNC / SSRF через Watch Folder** | Переиспользование `isSafeHotFolderPath` + `resolveRealHotFolderTarget` из `hardware.ts:234-315` (запрет `\\server\share`, системных папок, symlink escape через `fs.lstat`). |
| **Удержание PG TX на парсинге файлов/архивов (`MINE-36`)** | Дисковый I/O, хэширование и парсинг заголовков выполняются **строго вне PG-транзакции**; короткая `READ ONLY` TX только для поиска кандидатов (`pg_trgm LIMIT 30`) и короткая `READ WRITE` TX для записи результата. |
| **Утечка ПДн между тенантами / ролями (`BOLA`, `8n`)** | Во всех новых таблицах (`0372–0373`) `organization_id` + `clinic_id` с `ON DELETE RESTRICT` + `ENABLE/FORCE RLS` (`initPlan`). Задачи финансов/P&L и чужих врачей скрываются и на API, и в UI (`0px` в `solo_doctor`). |
| **Спам задачами / дублирование уведомлений** | Детерминированный `UNIQUE (organization_id, dedupe_key)` в `clinical_ops_tasks` + авто-перевод в `auto_resolved` при закрытии первопричины + группировка просрочек старше 24ч для главврача по врачам. |

### Обязательный набор 6Г-тестов при реализации `H-47` и `H-48`
1. **`H-47` (`apps/api/src/services/imaging/__tests__/autoIngestAndMatcher6G.test.ts` + PG18):**
   - Парсинг имён `Иванов_Иван_1985-04-12.zip`, `Ivanov I.I. 12.04.1985 CBCT.7z`, `Archive_01.rar`, `Пациент 1` (подтверждение `isGenericPlaceholderName = true`).
   - Тест `MatchConfidenceEngine`: (а) точный UUID/номер карты → `AUTO_ATTACH (100)`; (б) два полных тёзки с разными ДР → правильный `AUTO_ATTACH`; (в) два тёзки без ДР → `CANDIDATE_MATCH`; (г) совпадение ФИО, но год рождения отличается (`1985` vs `1960`) → штраф и блок автопривязки; (д) активный визит в `chair_id` при пустом имени файла → `AUTO_ATTACH`, а при чужом имени файла → конфликт `CANDIDATE_MATCH`.
   - Тест безопасности: архив с `../../evil.exe` и Zip-Bomb лимитом отвергается, symlink на диске пропускается, SHA-256 дубликат дедуплицируется без повторной записи, `FORCE RLS` изолирует `unmatched_imaging_inbox` между двумя `organization_id`.
2. **`H-48` (`apps/api/src/services/tasks/__tests__/clinicalOpsTasks6G.test.ts` + Web UI test + 4-State PNG):**
   - Сценарий End-of-Shift Auto-Resolve в живом PG18: (1) визит `completed` без дневника → создаётся `UNFILLED_VISIT_DIARY`; врач сохраняет дневник → задача сама становится `auto_resolved`; (2) в счёте/плане есть лечение зуба `36`, а `tooth_states` для зуба `36` = `healthy` → создаётся `MISSING_TOOTH_CHART_UPDATE`; врач обновляет зуб `36` в одонтограмме → задача сама закрывается!
   - Сценарий RBAC + `solo_doctor`: для `doctor` не возвращаются кассовые/P&L задачи и чужие пациенты; для `solo_doctor` `curator`-задачи отсутствуют; закрытие смены всегда разрешено (`canCloseShiftWithoutBlocking === true`).
   - UI `4-State PNG` (`1440×900` & `390×844` Light/Dark + Darkroom для превью КТ) для `ShiftTodoListSection` / `EndOfShiftSweep` и `DicomImportManagerModal` + `2× flash`-критик `ACCEPT`.
