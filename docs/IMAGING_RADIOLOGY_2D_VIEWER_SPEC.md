# Архитектурная спецификация: 2D-просмотрщик лучевой диагностики (RVG, ОПТГ) и нативный мост к 3D томографам

## 1. Клиническая цель и первопричина (Why)
В соответствии с Мандатами 8e (Автономия врача), 8n (Суверенитет соло-практики и малой клиники), 8s (Ликвидация симуляторов физического мира), 8k (Стандарты лучевой диагностики) и 8am (Единый дизайн-код):
- Стоматологический софт должен лечить пациентов, а не сжигать ресурсы видеокарты на воксельные шейдеры и симуляторы физического мира.
- Прицельные визиографические снимки (RVG) и панорамные томограммы (ОПТГ) составляют 95% ежедневного клинического потока стоматолога-терапевта, хирурга и ортопеда.
- Врачу необходим мгновенный запуск 2D снимка (<100 мс), измерение длины корневых каналов калиброванной линейкой, пресеты контраста/инверсии, 1-клик привязка к зубу FDI (11–48) и 1-клик печать бланка А4 для пациента.
- Для 3D исследований КЛКТ (CBCT) исключены тяжелые воксельные WebGL-симуляторы: реализован прямой 1-клик запуск профессионального диагностического ПО производителя аппарата (Planmeca Romexis, Vatech Ez3D-i, Dentsply Sirona Sidexis 4, 3Shape Dental System) либо открытие локальной папки КТ в Проводнике Windows.

---

## 2. Архитектура и реализованные компоненты (What & Where)

### 2.1. Доменные модули и хелперы
- `apps/web/src/components/imaging/imagingToothBindingHelper.ts`:
  * Валидация зубной формулы по международному стандарту FDI ISO 3950 (постоянный прикус 11–48, сменный/молочный 51–85).
  * Форматирование клинических бейджей (`Зуб #16`, `Обе челюсти`).
  * Определение анатомических квадрантов (В/Ч справа, В/Ч слева, Н/Ч слева, Н/Ч справа).
- `apps/web/src/components/imaging/imagingExportPrintHelper.ts`:
  * `printStudyForPatient`: мгновенная печать А4 с реквизитами клиники, ФИО пациента, датой снимка, анатомической локализацией зуба и штампом врача.
  * `downloadStudyImageAsJpg`: экспорт чистого диагностического кадра в JPG без водяных знаков и блокировок.

### 2.2. Пользовательский интерфейс и эргономика
- `apps/web/src/components/imaging/ImagingToolbar.tsx`:
  * Эргономичный компактный тулбар в верхней части вьюера.
  * Вращение на 90°/180°, автомасштаб, панорамирование и зум.
  * Быстрые пресеты рентген-контраста: «Негатив/Инверсия», «Костная ткань», «Эндодонтия/Каналы», «CLAHE».
  * Калиброванная миллиметровая линейка для измерения рабочей длины каналов.
  * Селектор зуба FDI с мгновенной привязкой.
  * Кнопки «Печать» и «JPG».
- `apps/web/src/components/imaging/Imaging2dViewerSection.tsx`:
  * Трехуровневая компоновка:
    1. Верхняя панель быстрых клинических инструментов.
    2. Центральный холст диагностического кадра (черный фон `#090d16`, поддержка Drag-and-Drop DICOM/JPG).
    3. Нижняя док-панель протокола осмотра и клинических шаблонов (Норма б/о, Кариес дентина, Периодонтит и др.).
- `apps/web/src/views/imagingViewModules/ImagingCbctActiveCard.tsx`:
  * Нативный аппаратный мост 1-клик к томографам: Planmeca Romexis, Vatech Ez3D-i, Sirona Sidexis, 3Shape.
  * Мгновенный переход к папке КТ пациента в ОС Windows.

### 2.3. Ликвидация крашей и VRAM-симуляторов
- Удалены устаревшие стресс-тесты воксельного рендеринга и VRAM torture suites (`cbctHardwareGpuTorture.test.ts`, `cbctVramLeakAndBoundaryTorture.test.ts` и др.).
- Устранены рантайм-ошибки `TypeError: (mprAxisPresetDeg ?? []).map is not a function` и `(mprSlabPresetMm ?? []).map is not a function` в `ImagingMprSliders.tsx` и `appLogicImagingCompatibility.ts`.

---

## 3. Визуальные доказательства (4-State Visual Proofs)
Все снимки сделаны на живом dev-сервере Vite и проверены Red Team Inquisitor:
1. `docs/screenshots/imaging_inquisition/01_imaging_pc_light_1440x900.png` — Десктопная светлая тема (1440×900).
2. `docs/screenshots/imaging_inquisition/02_imaging_pc_dark_1440x900.png` — Десктопная темная тема (1440×900).
3. `docs/screenshots/imaging_inquisition/03_imaging_mobile_light_390x844.png` — Мобильный просмотрщик по канону Apple HIG (390×844).
4. `docs/screenshots/imaging_inquisition/04_imaging_mobile_dark_390x844.png` — Мобильный просмотрщик в темной теме (390×844).
5. `docs/screenshots/imaging_inquisition/05_imaging_cbct_bridge_card.png` — Карточка КЛКТ с 1-клик запуском Planmeca Romexis, Vatech Ez3D-i, Sirona Sidexis.

---

## 4. Верификационные гейты (Proof & Gates)
- Unit-тесты: `apps/web/src/components/imaging/__tests__/imaging2DViewerAndDesktopBridge.test.ts` (12 тестов passing, Exit Code 0).
- Пресеты и линейка: `apps/web/src/components/visiograph/__tests__/calibratedRulerAndClinicalPresets.test.ts` (7 тестов passing, Exit Code 0).
- Проверка кодировки: `npm run check:encoding` (15204 файла проверено, 0 замечаний).

---

## 5. Декомпозиция монолитов КЛКТ, MPR и Радиологии (Мандат 8b <= 120 строк)

В рамках ликвидации циклопических монолитов и выполнения Мандата 8b декомпозировано 14 гигантских файлов на 108 модулей строго <= 120 строк:
1. `implantCatalog.ts` (741L -> 4L фасад) -> `implant/canonicalCatalog/` (7 файлов, 7–98 строк).
2. `cbctCaliperMeasureMath.ts` (771L -> 8L фасад) -> `caliperModules/` (5 файлов, 30–116 строк).
3. `cbctNerveCanalMath.ts` (789L -> 16L фасад) -> `nerveModules/` (4 файла, 68–118 строк).
4. `realDicomVolumeLoader.ts` (787L -> 29L фасад) -> `dicomLoader/` (6 файлов, 32–105 строк).
5. `cbctSliceWorker.ts` (795L -> 70L фасад) -> `mpr/sliceWorker/` (4 файла, 53–119 строк).
6. `crossSectionHandlers.ts` (765L -> 42L фасад) -> `mpr/curvedViewport/handlers/` (4 файла, 52–86 строк).
7. `radiologyReport.css` (816L -> 6L фасад) -> `reportStyles/` (5 модулей, 50–90 строк).
8. `CbctHeaderBar.tsx` (795L -> 69L фасад) -> `mpr/header/` (6 компонентов, 36–91 строка).
9. `CbctMprViewportsGrid.tsx` (790L -> 47L фасад) -> `mpr/viewportsGrid/` (4 компонента, 32–106 строк).
10. `CbctLeftToolDock.tsx` (762L -> 73L фасад) -> `leftDock/` (4 компонента, 59–73 строки).
11. `CbctRightSidebar.tsx` (725L -> 108L фасад) -> `mpr/sidebar/` (6 компонентов, 46–81 строка).
12. `ImplantWorkspace.tsx` (773L -> 62L фасад) -> `mpr/workspaces/modules/implant/` (старые дубли в `implantWorkspace/` удалены по 2FP).
13. `useCbctStandaloneStudio.ts` (740L -> 54L фасад) -> `standaloneStudio/modules/` (4 хука, 33–64 строки).
14. `RadiologyStudiesArchive.tsx` (718L -> 80L фасад) -> `archive/modules/` (5 файлов, 21–68 строк).

### Канонические 4-состоянийные скриншоты (The Hammer §23):
- ☀️ `docs/screenshots/radiology_archive/cbct_mpr_pc_light.png` (1440×900 Light) — 502 КБ.
- 🌙 `docs/screenshots/radiology_archive/cbct_mpr_pc_dark.png` (1440×900 Dark) — 510 КБ.
- 📱 `docs/screenshots/radiology_archive/cbct_mpr_mobile_light.png` (390×844 Mobile Light) — 314 КБ.
- 📱 `docs/screenshots/radiology_archive/cbct_mpr_mobile_dark.png` (390×844 Mobile Dark) — 314 КБ.

---

## 6. Очистка брендов, формулировок и 10-темные бейджи уровней железа КЛКТ (`858a4a03b9`, `R3 ACCEPT 9.7/10 | Текст 9.8/10`)
- **Вычищены хардкодные бренды и `"Золотой стандарт"`** (`apps/web/src/components/radiology/cbctLutMath.ts:477-485,571-576,653-773` — `Catmull-Rom (Высокая чёткость)`, `"Подходит для большинства исследований"`, убран дефолт `preferredImplantBrand: "osstem"`; а также `implantLibrary.ts`, `implantSafetyEngine.ts`, `implantClinicalGeometry.ts`, `radiologyPriceFallback.ts`, `boneDensityMischMath.ts`, `mischBoneDensity.ts`, `CbctSettingsDrawer.tsx`, `useCbctStudioModalState.ts`, `treatmentPlanScenarios.ts`, `protocols12.ts`, `useBankInstallmentLogic.ts`).
- **10-темные CSS-токены бейджей уровней `ultra` / `balanced` / `low` / `potato`** (`DoctorCbctHardwareBar.tsx`, средний род: `Максимальное`, `Сбалансированное`, `Базовое`, `Минимальное`; обновлены `rot050WarehouseAndGroupAFixes.test.tsx:841-842`, `doctorCbctSettingsDefaults.test.ts`, `clinicChairQuickCreateAndMobileAppGuard6G.test.tsx`). Контраст по `docs/proofs/rad-brands-goldstd-r3/summary.json` (все **`>= 5.17:1`**, `0` ошибок/переполнений/обрезки `...`):
  - **Light:** `potato 6.37` · `low 5.17` · `balanced 6.73` · `ultra 6.48`.
  - **Dark:** `potato 7.19` · `low 5.82` · `balanced 6.29` · `ultra 7.04`.
- **Остающиеся внешние файлы (вне `858a4a03b9`, в работе):** `apps/web/src/components/radiology/mpr/volume3DMath/presetsClinical.ts`, `apps/web/src/components/payments/bankInstallmentEngine.ts:293` (`"Стоматология ДЕНТЕ"`), `apps/web/src/components/radiology/implant/canonicalCatalog/canonicalCatalogFixtures{A,B}.ts`, fallback `"Стоматологический центр DENTE"` (`BookingHeader.tsx:25`, `cbctExportEngine.ts:258,472,531`, `cbctReportHtmlTemplate.ts:399`, `implantPdfReportBuilder.ts:77,82`, `nerveProtocolFormatter.ts:66`), и `3` связанных теста.

## 7. Проброс `clinicName` в PDF/экспорт КЛКТ (`32f6cdc500`) и отдельный Zero-Hardcode мандат КТ (`2026-12-28`)
> **Отдельный трек без хардкода (`2026-12-28 23:20+04`):** физика/декодирование/геометрия **КЛКТ/ОПТГ/DICOM** ведётся отдельно от общей чистки брендов CRM/документов и строго подчиняется **Zero-Hardcode мандату** ([`CBCT_VLM_COLLAGE_AND_MODULAR_PLANNING_LAB.md §0`](../.agents/architecture/v2-horizon/CBCT_VLM_COLLAGE_AND_MODULAR_PLANNING_LAB.md)): **0** ветвлений по вендору/`scanId`, **0** фиксированных HU-порогов (безразмерные `u(v)` + тест `v' = a*v + b` с `maxAbsDiff <= 2/255`), **0** допущений `0.2 мм`/`120 мм` (всё в физических мм из `vol.spacingMm`), **0** слепых `& 0x3FFF` масок и `fit: "fill"`, **0** `MIP`/`Z³`/`CLAHE` косметики.

- **Закрыто в `32f6cdc500`:** вычищены оставшиеся бренды/захардкоженные названия клиник в `presetsClinical.ts` (нейтральные подписи «Кость (объёмный стандарт)» / «Мягкие ткани (объёмный стандарт)»), `cbctExportEngine.ts:258,472,531` (`"Стоматологическая клиника"`), `cbctReportHtmlTemplate.ts:399`, `implantPdfReportBuilder.ts:77,82` (+ `clinicName` в `implantBridgeTypes.ts`), `cbctReportGenerator.ts`, `nerveProtocolFormatter.ts:66`, обновлены `3` старых теста радиологии (`cbctNerveAnd3dMprIntegration.test.ts`, `exportSnapshots.suite.ts`, `planningAuditAndPrintPdf.suite.ts`, плюс `hardwareCapabilities.test.ts`).
- **Обязательные инварианты для всех 2D/3D/OPG-экспортов и вьюеров (по итогам `V10-RAY R3/R4` и аудита `Scout c0fd10cc`):**
  1. **Честный `1:1 мм` масштаб и enum `hemi_left` / `hemi_right`:** запрещён `Math.max(500, ...)` при расчёте ширины панорамы (`cbctPanoramicWebGlEngine.ts:237` — риск `2.78×` растяжения на узких FOV!) и строковые проверки `"hemi_jaw_left"` вместо типизированного enum `packages/shared/src/radiology/cbctFovTaxonomy.ts` + `fit: "contain"`.
  2. **Запрет слепой маски `raw & 0x3FFF` (`BS < 16`):** при `PixelRepresentation === 0` и отсутствии DICOM overlay `0x6000..0x601E` использовать полный `uint16`, иначе пломбы/гуттаперча (`16384..29823` на `CT5`) заворачиваются в чёрные дыры (`0..13439`).
  - **Закрыто в `3e661ce2b8` + `eb1764d859` + `428329f18b`:** SSOT [`packages/shared/src/imaging/dicomSampleDecode.ts`](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/imaging/dicomSampleDecode.ts) (`3/3` мут. `KILLED`, `25/25 ×2` API/shared, `93/93 ×2` web); `eb1764d859` BE DICOM (`firstFramePixelParser.ts` + `dicomTagCoreReader.ts` PS3.10 §7.1); `428329f18b` `silent-catch: 1 → 0` (`cbctDualStreamOrchestrator.ts:132`).
- **Открытые хвосты `radiology/` (обновлено `2026-12-30`, `HEAD = 5f988ce2e8`):** `cbctLutMath.ts:214-215` (`"DENTE Кость"` / `"DENTE"`), `hotFolderTypes.ts:236` (`hf-05: "Пациент клиники"`), `packages/shared/src/imaging/dicomParser.ts:199-200,207` (`isExplicitVr = true` / `isLittleEndian = true` хардкод), `scannerProtocol:15,82-89`, `CbctMprGridMobileNav:51-54,76,154`, `useHotFolderScanner.ts:170` (`C:\\DenteDICOM\\Incoming`; закрыты в `B253 eedec32535`: `5` сетевых `res.arrayBuffer()`/`fallbackRes.blob()`, `useHotFolderScanner` тихий `catch`; закрыты в `B269 5e4e324f15` & `B263 7e54df82c6`: `maxBytes`/`cancelResponseBodyQuietly` в `realDicomWebClient.ts` и `sourceLoadPipelines.ts`, `SIZE_LIMIT_EXCEEDED` в `cbctHumanErrorMessages.ts`, `RadiologyConsultationSplit*` `clinicTimezone`; открыты: `CbctEmptyVolumeDropzone.tsx:16-17` `RAW_TECHNICAL_ERROR_RE` теряет `ResponseSizeLimitError.name` и `realDicomWebClient.ts:180` `skipCorruptSlices` на `>256 МБ`), `DicomServerConfigPanel:39` (fake connected), `dental3dMath:265` (`unzipSync` в RAM).

## 8. `V11-UNIVERSAL` Zero-Hardcode & поправка `cbctArchFocalTrough.ts` (`2026-12-29`, НЕ закрыто до `V11.1` и приёмки владельца!)
- **Поправка `cbctArchFocalTrough.ts:17-19` (`Scout 5903ef30`, проверено по диску):** профиль `ant=9.0, premolar=13.0, molar=20.0` **НЕ инвертирован** (узкий фронт / широкие моляры — классика ОПТГ!), НО захардкожен; реальный баг — **`cbctAutoArchEngine.ts:605-624` вычисляет `optimalTroughThicknessMm` и ИГНОРИРУЕТ его** (передаёт `focalTroughThicknessMm`, а `optimalTroughThicknessMm` уходит лишь в metadata `:646`). Дополнительно в **`packages/shared/src/radiology/cprPanoramicEngine.ts:10,48,68`**: устаревший коммент `Regulatory Form 043/u`, `min(11).max(48)` (нет молочных `51–85`), `default("MIP")`.
- **Факты `V11-UNIVERSAL` (`ablation_v11_universal_zero_hardcode/v11_summary.json` + `v11_histograms_and_raw_sharpness.json`, `2026-12-28T19:30:52Z`):**
  1. **Смерть HU-хардкода:** `CT5` (`BS=14, gtBsSampled=7223, p50=2389, p95=7520, p99=10528`) vs `CT8` (`p50=-261, p95=1249, p99=2077`) vs `CT10` (`slope=1.3839, int=-1720, p50=105.4, p95=1624.9`); сырая резкость `CT1 gradP95=0.362/мм` vs `CT3 gradP95=1.726/мм` (`4.8×`!).
  2. **Аффинная инвариантность `v' = v * 3.7 + 5000` на `CT5`/`CT8`/`CT9`:** **`maxAbsDiff = 0`, `mse = 0`, `psnrDb = 999 dB`**.
  3. **`CT5 · Incisor` `d_center`:** старый хардкод `HU=390/1873` мазал на **`2.21 мм`**, универсальная `U` — **`0.38 мм` (`5.8×` точнее)**; `U3` vs `U0`: `CT2 incGrad 40.4→75.0/мм (+86%), dejDelta 34.4→45.8`; `CT8 incGrad 53.2→90.9/мм, metalMean=201.4, haloPct=0%`; `CT9 682×768 stretch=0.999×`.
  4. **4 дефекта `V11`, отправленных в `V11.1`:** `CT1` чёрная горизонтальная полоса по окклюзии (`BS=12, gtBsCount=11692`); клиппинг металла `CT4 gt220Pct=4.3%` и `CT9 gt220Pct=6.56%, p95=232`; проваленные пазухи `p50=52..67` на `CT2/3/4/6/8` (vs `4a8563d5 p50=89`, `15881c61 p50=101`); `CT5 · Molar medErr=2.80 мм` (vs `1.01 мм` legacy), `CT3` лёгкий перешарп контура пульпы, `CT10 peakRssMb=1057.1 MB` (`> 900 MB` лимита).

## 9. Прорыв `V11.1` (`2026-12-29`, `v11_1_summary.json` + `v11_1_diag_geometry_ALL10.json`, `10/10` сканов — НЕ закрыто до слепого VLM-прогона и приёмки!)
- **`CT1` чёрная полоса — `I0000313.dcm`** (`256×256` 8-bit JPEG Baseline `1.2.840.10008.1.2.4.50 @ z=0` в `demo_cbct`) → удалён series-consistency фильтром (`312` чистых срезов, `gtBS=0`).
- **`CT3`/`CT4` гильотина `XY`-кропа (`< 106 мм`)** → не-гильотинирующий `Z`-кроп (`80 мм`, в проде `88–92 мм` для верха пазухи `CT8`) + `XY >= 108×102 мм` + мягкий изотропный ресэмпл (`allStretchIsotropic = true`, `0.999..1.000×` на `10/10`).
- **`CT9` вертикальный шов** → переворот нормалей `(p - outRef)·n < 0` → непрерывность `nx*prevNx + ny*prevNy >= 0`.
- **Медиальный солвер `d_center(s, z)` + адаптивный `halfWidth = clamp(0.33 * width3D, 1.85, 4.4) мм`:** `CT5 Incisor 2.21→0.18 мм`, `CT5 Molar loR 3.03→0.42 мм`, `CT2 Molar loR 2.39→0.38 мм`, `CT3 Incisor -1→0.45 мм, Molar loR 1.65→0.27 мм`, `CT4 >220 4.3%→0.78%`, `CT9 >220 6.56%→2.17%`, `dentin = 113.0..114.0` (`1.0` luma!), **`maxAbsDiff = 0` (`999 dB`) на 5 аффинных тестах (`v*3.7+5000` и `CT5 v*0.25-700`)**, **`maxPeakRssMb = 794.5 MB` (`-262.6 MB`)**.
- **🚨 Разворот `V11.1` → `V11.2` (`2026-12-29 06:08+04` — `V11.1` НЕ финальный, прод-порт остановлен!):** вскрыты 4 дефекта: `airRejectU=0.50/0.54` vs `vTrab=0.42` (выбрасывал губчатую кость и корни премоляров/моляров), `halfMm [1.85..4.4 мм]` (не влезают `#37/#38/#47/#48`), `1 + d/R` кривизна на дуге + `80 мм` Z-кроп (`CT8 704→599`), мелкие `370–470 px` панели без `1:1` кропов премоляров/моляров (+ upper molar outliers `CT4 10.14 / CT5 5.91 / CT6 5.63 / CT3 4.5 мм`). **`47c3a68d`** делает **`V11.2`** (`M0..M3` + `92 мм` + `zero-stretch 1:1` кропы); **слепой VLM-прогон ждёт `V11.2`, замок `DeepSeek 4.1` СТРОГО ЗАКРЫТ!**

## 10. `08AA-W1` — Панорамная панель, `5` кросс-секций и порты ядра Oraxis (`2026-12-29`, `HEAD = 7cbdac8ec5`)
- **`7cbdac8ec5` (`08AA-W1`, код в `main`, ждёт 4-State PNG):** добавлены `CbctPanoramicCurvePanel.tsx` (`410L`), `CbctPanoramicCurveSlicesTab.tsx` (`196L`) и `cbctPanoramicCurvePanelMath.ts` (`96L`) — `0` мёртвых контролов, русская десятичная запятая, подсказка `О/У`, `5` карточек кросс-секций (`PanoramicCrossSectionGrid.tsx` / `MultiCrossSectionCard.tsx`) с анатомическим переворотом **`Щ`/`Я`** и **динамической SVG-линейкой `20 мм`** (`24/24`, `7/7 ×2`, `7/7 mut`, `copy-slop=0`).
  - *Открытые хвосты:* (1) проводка новых пропсов (`sharpnessAmount`, `panoTiltMode`, `panoLayerOffsetMm`) из `CbctMprGridWorkspaceRenderer.tsx:247` в `PanoramicWorkspace` ждёт вердикта `W0`; (2) дубль `WeakMap`-кэша `computeAdaptiveTissueLevels` между `CbctContrastPopover.tsx:118` и `cbctPanoramicCurvePanelMath.ts:21`.
- **Подтверждённые порты MIT-ядра Oraxis (`2026-12-29`):**
  - **`7320865ae5`** — `cephoutline` (`cephSoftTissueProfile.ts`, `_more_soft` `Gs/As/Su/Sl/Mp/Gp/Cv`, `Rocabado`, `28` 2D + `90` 3D SD, `LR=4.5 мм`, `NOTE_DOUBT`; `Ricketts age_norm(undefined)` держит `baseMean=87` в `cephOraxisNorms.ts:1153-1162` ради совместимости с `cephOraxisFormulas.test.ts`).
  - **`a777e75dd4`** — `teethaxes` (SSOT `cbctToothAnthropometry.ts`, `ORAXIS_POLAR_LEAN.lower`, аффинный порог металла `cbctMetalGlareMath.ts`, `3D EDT <= 1.5 мм`, фикс `reversedArchDirection` и `kXY/kZ`).
  - **`35604f0387`** — `mandible3d/align3d/nerve8ray/RST0..7` (JPEG `RST0..RST7` + ECS stuffing guard в `realDicomJpegDecoder.ts`, 3D сегментация нижней челюсти `occlusal_3d`, `binary3d` + выравнивание Франкфурта, 8-лучевой Витерби-канал).
  - **`5fb804e305`** — `cmp3d` (P2P ICP `6→1.5 мм`, Huber-NCC, `6D KDTree`, Shepperd `move()`, `152-ФЗ`).
  - **`ee1c480513`** — разбор оставшихся `12` MIT `.pyd` (**`12 → 0`** неизученных, `airway_server_anon_mesh_updates_spec.md`), вскрывший P0 `152-ФЗ`: `(0008,1048)` в `dicomAnonymizer.ts:93-116`, баг меню `Файл` в `CbctHeaderBar.tsx:170-179` (`runNiftiVolumeExport()` вместо обезличенного DICOM) и `readFile > 32 МБ` в `studiesFileStreamHandler.ts:476-482`.
- **`08AA-W0` (`9398a825`, ждёт `flash`-критика):** `6` `1:1` коллажей на `11/11` КТ (`globalMaxRssMb=848.5 MB`). На совмещённом `nativePx` (снят конфаунд `M3b_018` `2.49–8.54×`): `M0 lapR=25.57` vs `M2 11.45` vs `M3_arch 11.06` vs `M4 10.71` vs `M4_p99 14.58`; `CT11` (`O 5170 / У 1945` vs эталон `O 5140 / У 1934`) — `#38` тускнеет от линейного `mean`; `cbctPanoramicCpuEngine.ts:147-151` зажимает `>1800 HU` до `~2318 HU`, `:215-243` поднимает воздух до `24/255`.


