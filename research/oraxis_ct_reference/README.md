# Oraxis CT 0.4.9 — Архитектурный разбор и переходник для DENTE CRM

> **Состав каталога:** внешний технический обзор `Oraxis CT 0.4.9` (`C:\Program Files\Oraxis CT\`, билд `20261220-154813-44c07b`) — стек, список сторонних OSS-библиотек, схема JSON-сайдкара `.oxct` и готовые TypeScript-контракты/формулы в [`oraxisCleanRoomContracts.ts`](./oraxisCleanRoomContracts.ts) для переноса в боевой `apps/web` / `apps/api`.

---

## 1. Подтверждённый стек Oraxis CT 0.4.9

| Слой | Реализация в Oraxis CT 0.4.9 | Заметка для DENTE CRM |
|---|---|---|
| Упаковка | PyInstaller 6.22.3, `Oraxis CT.exe` (11,87 МБ, `NotSigned`) | В `Oraxis-Установка-Windows.pdf` целая инструкция по обходу SmartScreen/AppControl — для Electron DENTE CRM критична EV/OV-подпись кода. |
| Десктоп-оболочка | Python 3.13.16 + PySide6 / Qt 6.8.3 + **QtWebEngine** (`Qt6WebEngineCore.dll` 154,4 МБ) | Рендер UI всё равно идёт в Chromium + WebGL2. В комплекте `opengl32sw.dll` (20,6 МБ) как программный фолбэк. |
| Локальный бэкенд | `server.cp313-win_amd64.pyd` (1,87 МБ) | Локальный HTTP API для UI; тяжёлая математика вынесена из браузера в нативный процесс. |
| Компиляция ядра | 57 модулей (39 `core/*.pyd` + 18 корневых `*.pyd`), **Cython** (`PyInit_<name>`, импорты только `python313.dll`, `KERNEL32.dll`, `VCRUNTIME140.dll`) | Вся бизнес- и мат-логика скомпилирована в нативный Win64 код. |
| Математика / 3D | `numpy 2.3.5`, `scipy 1.17.1` (`ndimage`, `optimize`, `spatial`, `signal`, `linalg`), `scikit-image 0.25.2` (`segmentation`, `morphology`, `measure`, `filters`, `feature`, `restoration`, `transform`), `pillow 12.3.0`, `tifffile`, `imageio` | У нас в браузере эквиваленты реализованы на чистом TS + Web Worker + WebGL2 без Python-зависимостей. |
| Кодеки DICOM | `imagecodecs 2025.8.2` (`_ljpeg`, `_jpegsof3`, `_jpeg2k`, `_jpegls`, `_jpeg8`, `_jpegxl`, `_avif`, `_tiff`, `_zstd`, `_lz4`, `_blosc2`, …) + отдельный `core/ljpeg.pyd` (139,5 КБ) | Carestream CS 8100 3D сохраняет срезы в **JPEG Lossless SV1** — это критично тестировать на реальных `.dcm`! |
| Хранение работы | Отдельный JSON-сайдкар `%APPDATA%\Oraxis CT\studies\<hash>.oxct` (~4 КБ), отделённый от исходных DICOM | Удаление/обновление программы не стирает разметку, замеры, нервы, импланты и отчёт. |
| Экосистема | `%APPDATA%\Oraxis\programs.json` (реестр установленных модулей), `prefs.json`, `recent.json`, `oxupdates.json`, `reports/oraxis-ct/journal-last.jsonl` | Позволяет бесшовно переключаться между `CT ↔ MRI ↔ Condylo` и собирать обезличенный журнал действий при сбое. |
| Инсталлятор / UX | Откат на предыдущую версию (`Вернуть прежнюю версию…`), явное предупреждение про WebGL2/RDP/VM | Полезный стандарт для Electron-версии DENTE CRM. |

---

## 2. Карта 39 вычислительных модулей `core/*.pyd` и сопоставление с DENTE CRM

| Подсистема Oraxis (суммарный вес `.pyd`) | Модули (КБ) | Статус в DENTE CRM |
|---|---|---|
| **Сегментация и оси зубов (3,60 МБ)** | `teethaxes` (1295,5), `teethpolar` (1091), `teethshed` (974,5), `teethseg` (238,5) | Частично закрыто: `cbctToothAxisSegmentation.ts` (PCA-ось + watershed + исключение металла). Нет отдельной полной посегментной карты всей дуги в 3D. |
| **Цефалометрия / ТРГ (3,07 МБ)** | `cephrules` (783), `ceph` (657), `cephsdi` (515,5), `cephmore` (249,5), `cephplus` (248,5), `cephref` (219,5), `cephclassic` (219), `cephoutline` (209), `cephdoubt` (181,5) | Частично закрыто: `cbctTrgProjection.ts`, `cephQualityAndWhatIf.ts`, `bilateralCephTableMath.ts`, `trgImageCalibration.ts`. **Не хватает:** оффлайн-авторасстановки черновых точек по сагиттальному контуру черепа. |
| **Сравнение 3D «до/после» (2,01 МБ)** | `cmp3d` (728), `cmpjob` (676,5), `compare` (375,5), `cmpteeth` (234) | Закрыто ядро: `cbctVolumeCompare.ts` (ICP Horn quaternion + `inField` + 2D SDF + `computeToothMovementDelta` и `formatToothMovementDeltaRu`). |
| **DICOM и IO объёма (1,31 МБ)** | `dicom` (535), `volio` (200), `ljpeg` (139,5), `pdfimg` (128,5), `exchange` (126,5), `anon` (121,5), `inputcheck` (103,5) | Закрыто в основном: `realDicomJpegDecoder.ts`, `dicomWasmCodecLoader.ts`, `cbctNiftiIo.ts`, `cbctMetaNrrdIo.ts`, `cbctAltVolumeLoader.ts`, `pdfEmbeddedImageExtractor.ts`, `cbctHumanErrorMessages.ts`, `dicomAnonymizer.ts`. |
| **Челюсть, дуга, ВНЧС, нерв, дыхание (1,94 МБ)** | `arch` (402), `mandible` (284), `condhead` (246), `trgimage` (229,5), `airway` (165), `align` (158), `meshio_min` (146,5), `nerve` (128,5), `register` (128), `mesh` (121), `levels` (95,5), `progress` (94,5), `lesion` (91,5), `res` (61,5) | Закрыто почти всё: `dentalCurveEngine`, `cbctTmjCondyleMath.ts`, `cbctAirwayAnalysisMath.ts` + `CbctAirwayVolumeCard.tsx`, `cbctHeadMidlineAlign.ts`, `cbctScanMeshLoader.ts`, `cbctNerveAutoPath.ts`, `cbctBoneMeshStl.ts`, `cbctHistogramLevels.ts`, `cbctLesionVolume3D.ts`. **Не хватает:** отдельной сегментации нижней челюсти (`mandible`). |

---

## 3. Наблюдения по открытой схеме `.oxct` (без ПДн)

Структура JSON-файла, которую стоит воспроизвести в нашем `viewerToolState` / PG18 (контракт описан в [`oraxisCleanRoomContracts.ts`](./oraxisCleanRoomContracts.ts)):

- **`source` + `geometry`**: `series_uid`, `shape[3]`, `M[4][4]` — проверка совместимости перед наложением сохранённых точек/нервов/имплантов, чтобы разметка никогда не приклеивалась к другой серии.
- **`info`** (пример реального Carestream Health CS 8100 3D): `files: 344`, `skipped: 0`, `no_spacing: false`, `voxel[3]`, `compression: "JPEG Lossless SV1"`, `kvp: 90`, `ma: 5`, `exposure: 15000`, `wc: 1048`, `ww: 4096`, `fit[4]` (авто-перцентили плотности), `warnings[]`.
- **`doc.wl` / фильтры**: `c`, `w`, `preset`, `scope` (`"all"` / текущее окно), `levelsSeen`, `wlView`, `wlInit`, `invert`, `gamma`, `sharpen`, `denoise`, `cubic` (трикубическая интерполяция), `color`.
- **`doc.slab.{ax,cor,sag}`**: **независимые** `{ t (мм), m (режим) }` для каждого из 3 окон.
- **`doc.vw.{ax,cor,sag}`**: **независимые** `{ zoom, pan[2] }` для каждого окна.
- **`doc.vr` + `doc.cam3d`**: `{ preset, mode, shift, opac, bright, quality, box, cut }` + `{ d[3], u[3], dist, target[3], fov }`.
- **`doc.pano`**: `{ pts[], thick, mode, height, crossStep, crossCount, crossThick, crossWidth, s, offset }`.
- **`doc.airBox`**: локально ориентированный 3D-бокс `{ frame: { o, l, a, s }, box: { lat, ant, post, sup, inf }, ref }`.
- **Рабочие массивы**: `nerves`, `meas`, `implants`, `shots` (сохранённые кадры для PDF-отчёта), `tmj`, `report`, `ceph`, `mandible`, `trg`.
- **`hideCross`**: быстрое скрытие перекрестия для чистого просмотра/скриншотов.

---

## 4. Структура и статус переноса шаблона ТРГ (`ceph_template.npz`)

Лицензия проверена **21.12.2026**: [`ORAXIS_MIT_LICENSE.txt`](./ORAXIS_MIT_LICENSE.txt) (`SHA-256: af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5`, SPDX: `MIT` с явным разрешением декомпиляции, `Copyright (c) 2026 Владислав Фисенко, Юрий Понык`).

Статус переноса `ceph_template.npz` — **В БОЕВОМ КОДЕ**:
- [`oraxisCephTemplateData.ts`](../../apps/web/src/components/radiology/cephModal/oraxisCephTemplateData.ts) — сохраняет заголовок MIT, содержит `ORAXIS_CEPH_TEMPLATE_EDGES_MM` (`1128` 2D-точек силуэта костных границ сагиттального профиля в мм, `S = (0, 0)`, `+X` anterior, `+Y` superior) и `ORAXIS_CEPH_TEMPLATE_LANDMARKS_MM` (**21 точка**: 13 срединных `S, N, ANS, PNS, A, B, Pog, Gn, Me, UIT, UIA, LIT, LIA` и **4 билатеральные пары** `PoL/PoR`, `OrL/OrR`, `GoL/GoR`, `CoL/CoR`).
- Реэкспортируется из [`cephModal/index.ts`](../../apps/web/src/components/radiology/cephModal/index.ts).
- Подключён по умолчанию в [`cephContourAutoAlign.ts`](../../apps/web/src/components/radiology/cephModal/cephContourAutoAlign.ts) с явной инверсией оси `Y` (`toYDownScreenMmPoint`: `+Y` superior → `+Y` inferior для `projectToSellaNasionBasis`), точным усреднением билатеральных пар (`Po`, `Or`, `Go`, `Co`), экспортом `ORAXIS_CEPH_TEMPLATE_SN_PROPORTIONS` и `ORAXIS_NORMALIZED_SKULL_CONTOUR_SN` (`1128` точек) и проверкой через [`cephQualityAndWhatIf.ts`](../../apps/web/src/components/radiology/cephModal/cephQualityAndWhatIf.ts).
- Покрыт unit-тестами в [`cephContourAutoAlign.test.ts`](../../apps/web/src/components/radiology/cephModal/__tests__/cephContourAutoAlign.test.ts) (знаки `S/N/Me/A/Go/Po/Or/Co`, регрессия знака `Y`, середины билатеральных пар, нормализованный контур).

---

## 5. Приоритетный бэклог внедрения в DENTE CRM

1. **P1 — Геометрия и сайдкар сессии КЛКТ (`matrixIjkToWorld4x4`, `isSidecarGeometryCompatible`, `createDiagnosticJournalRing`, `computePercentileWindowLevel`) — В БОЕВОМ КОДЕ:** перенесено в [`cbctSessionSidecar.ts`](../../apps/web/src/components/radiology/mpr/session/cbctSessionSidecar.ts) (без `airwayRoi`) и подключено в [`cbctTools3DActions.ts`](../../apps/web/src/components/radiology/mpr/cbctTools3DActions.ts) (`buildCbctGeometrySnapshot`, `verifyCbctVolumeGeometryMatch`, кольцевой журнал 3D-операций без ПДн).
2. **P1 — Параметры серии кросс-секций панорамы (`crossStep`, `crossCount`, `crossThick`, `crossWidth`, `offset`) — В БОЕВОМ КОДЕ:** перенесено в [`cbctCrossSectionSeriesMath.ts`](../../apps/web/src/components/radiology/mpr/panoramic/cbctCrossSectionSeriesMath.ts) + [`CbctCrossSectionSeriesToolbar.tsx`](../../apps/web/src/components/radiology/mpr/panoramic/CbctCrossSectionSeriesToolbar.tsx) и смонтировано в [`PanoramicWorkspace.tsx`](../../apps/web/src/components/radiology/mpr/workspaces/PanoramicWorkspace.tsx).
3. **P1 — Снимки `shots` для PDF-отчёта** (остаётся в бэклоге).
4. **P2 — Сравнение движения отдельных зубов (`computeToothMovementDelta`) — В БОЕВОМ КОДЕ:** перенесено в [`cbctVolumeCompare.ts`](../../apps/web/src/components/radiology/mpr/cbctVolumeCompare.ts) вместе с русской сводкой `formatToothMovementDeltaRu`.
5. **P2 — Отдельная сегментация нижней челюсти** для чистого 3D-вида с ВНЧС и каналом нерва (без черепа и позвоночника).
6. **P2 — Оффлайн авторасстановка ТРГ по MIT-шаблону Oraxis (`ceph_template.npz`) — В БОЕВОМ КОДЕ:** перенесено в [`oraxisCephTemplateData.ts`](../../apps/web/src/components/radiology/cephModal/oraxisCephTemplateData.ts) (21 точка + 1128 точек контура, MIT `SHA-256: af71f999...`), подключено по умолчанию в [`cephContourAutoAlign.ts`](../../apps/web/src/components/radiology/cephModal/cephContourAutoAlign.ts) + валидация через `cephQualityAndWhatIf.ts` (опциональный `templateSource: "class_i_preset"` оставлен для фолбэка/сравнения).
7. **P3 — Инженерный UX для Electron:** кольцевой журнал действий без ПДн (`journal-last.jsonl`), откат на предыдущую версию после неудачного обновления, явный индикатор программного WebGL-режима / предупреждение про RDP/VM.

---

## 6. Ссылки на существующие модули DENTE CRM

- [`oraxisCleanRoomContracts.ts`](./oraxisCleanRoomContracts.ts) — переходник (реэкспортирует перенесённые боевые SSOT-формулы без дублирования):
  - `cbctSessionSidecar.ts`: `CbctSessionSidecarV1` (боевая версия без `airwayRoi`), `isSidecarGeometryCompatible`, `buildDicomIjkToWorldMatrix4x4`, `transformIjkToWorldMm`, `computePercentileWindowLevel`, `createDiagnosticJournalRing`;
  - `cbctCrossSectionSeriesMath.ts`: `PanoCrossSectionSeriesConfig`, `DEFAULT_PANO_CROSS_SECTION_CONFIG`, `computeCrossSectionArcPositionsMm`, `samplePanoArchFrameAtArc`;
  - `cbctVolumeCompare.ts`: `computeToothMovementDelta`, `formatToothMovementDeltaRu`;
  - неперенесённые исследовательские контракты: `OrientedAirwayRoiBox`, `isPointInsideOrientedAirwayBox`, `computeBeerLambertAttenuation01`, `CANONICAL_3D_CEPH_LANDMARKS`, `projectToSellaNasionBasis`, `normalizeSagittalContourToSellaNasion`.
- [`oraxisCleanRoomContracts.test.ts`](./oraxisCleanRoomContracts.test.ts) — unit-тесты на все контракты и формулы переходника.
- [`cbctTools3DActions.ts`](../../apps/web/src/components/radiology/mpr/cbctTools3DActions.ts) и [`CbctTools3DMenu.tsx`](../../apps/web/src/components/radiology/mpr/CbctTools3DMenu.tsx)
- [`cbctToothAxisSegmentation.ts`](../../apps/web/src/components/radiology/mpr/cbctToothAxisSegmentation.ts)
- [`cbctTmjCondyleMath.ts`](../../apps/web/src/components/radiology/mpr/cbctTmjCondyleMath.ts)
- [`cbctVolumeCompare.ts`](../../apps/web/src/components/radiology/mpr/cbctVolumeCompare.ts)
- [`cbctTrgProjection.ts`](../../apps/web/src/components/radiology/mpr/trg/cbctTrgProjection.ts)
- [`cephQualityAndWhatIf.ts`](../../apps/web/src/components/radiology/cephModal/cephQualityAndWhatIf.ts) и [`bilateralCephTableMath.ts`](../../apps/web/src/components/radiology/cephModal/bilateralCephTableMath.ts)
- [`realDicomJpegDecoder.ts`](../../apps/web/src/components/radiology/dicomLoader/realDicomJpegDecoder.ts) и [`dicomWasmCodecLoader.ts`](../../apps/web/src/components/radiology/dicomLoader/dicomWasmCodecLoader.ts)
- [`viewerToolState.ts`](../../apps/api/src/routes/imaging/viewerToolState.ts)

---

## 7. Сравнительная опись UI `0.4.9–0.4.12`, статус `12 → 0` MIT `.pyd` и волны DENTE X-Ray (`08AA`, `2026-12-29`, `HEAD = 7cbdac8ec5`)

- Полная дословная опись **всех 12 скриншотов и релиз-нотов `Oraxis CT 0.4.9–0.4.12`** (меню `Файл ▾`, левая рейка `С/П` + `Измерения D/A/R/P/T/G/V`, `Панорама`, `ВНЧС 9+9`, `Вторая КТ для сравнения`, `3D ViewCube`, `Своя / Окно / Качество изображения`, `Сообщить о проблеме` + анти-паттерн маскота/шеринга) и дорожная карта волн **`W0..W8`** зафиксированы в [`08AA_ORAXIS_CT_BENCHMARK_VERBATIM_UI_SPEC_AND_XRAY_WAVES.md`](../../.agents/architecture/v2-horizon/08AA_ORAXIS_CT_BENCHMARK_VERBATIM_UI_SPEC_AND_XRAY_WAVES.md).
- **Полнота статического разбора MIT `.pyd`:** **`12 → 0` неизученных** незашифрованных модулей (`ee1c480513`, [`airway_server_anon_mesh_updates_spec.md`](./extracted_specs/airway_server_anon_mesh_updates_spec.md): `airway`, `server`, `anon`, `exchange`, `pdfimg`, `mesh`, `meshio_min`, `oxupdates`, `oxprograms`, `progress`, `files`, `res`).
- **`4` закоммиченных порта ядра в боевой `apps/web/src/components/radiology/` (`2026-12-29`):**
  1. **`5fb804e305`** — `cmp3d` (`6→1.5 мм` P2P ICP `det=+1`, Huber-NCC, `6D KDTree`, `STABLE/jaw_bone/chin`, Shepperd `move()`, `152-ФЗ`).
  2. **`7320865ae5`** — `cephoutline` (`21`-срезовый 3D-силуэт, `_more_soft`, `Rocabado`, `28` 2D + `90` 3D SD, `LR=4.5 мм`, `NOTE_DOUBT`).
  3. **`a777e75dd4`** — `teethaxes` (SSOT `cbctToothAnthropometry`, `ORAXIS_POLAR_LEAN.lower`, аффинный порог металла, `3D EDT <= 1.5 мм`, `reversedArchDirection`/`kXY`/`kZ`).
  4. **`35604f0387`** — `mandible/align/nerve/RST0..7` (JPEG `RST0..RST7` + ECS stuffing guard, 3D сегментация нижней челюсти `occlusal_3d`, `binary3d` + выравнивание Франкфурта, Viterbi 8-ray канал).
- **UI-волны `08AA` в `origin/main`:** `W1` (`7cbdac8ec5`, хвост проводки в `CbctMprGridWorkspaceRenderer.tsx:247`), `W2` (`bb59fd0858`), `W3` (`e00f0dcc50`), `W4` (`fcfe4dc631`), `W5` (`adefae83b0`), `W6–W8` (`0407f7f18a`); `W0` (`9398a825`, `11/11` КТ, `matched nativePxMm`, ждёт `flash`-критика).
- **Открытый P0 `152-ФЗ` (вскрыт `ee1c480513`):** `(0008,1048)` `PhysiciansOfRecord` / SQ / `(0028,0301)` `BurnedInAnnotation` в `dicomAnonymizer.ts:93-116`; `CbctHeaderBar.tsx:170-179` («Копия КТ без имени» зовёт `runNiftiVolumeExport()` вместо обезличенного DICOM); `studiesFileStreamHandler.ts:476-482` (`readFile > 32 МБ` → `413`).
- **Граница лицензии и `oxseal`:** исследовались исключительно незашифрованные MIT-модули (`SHA-256: af71f999...`); **`oxseal` (и `oxguard`/`web.oxs`) нами НЕ расшифровывались и НЕ обходились** — по фронтенду ждём вытащенный код от владельца.
