<!--
SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk | Source: Oraxis CT 0.4.9 (installed copy, SHA-256 license af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
-->

# `lesion` + `ljpeg` + `volio` + `inputcheck` + `oxreport` (инженерное ядро) — статическая спецификация и сравнение с SSOT DENTE CRM

- **Бинари (read-only, Cython 3.1.8, Python 3.13 ABI, PE/Capstone с полным разрешением `__pyx_mstate_global` и `.rdata`):**
  - `core/lesion.cp313-win_amd64.pyd` (`93 696` Б, `cinit=0xc000..0xc3ee`, `ms_base=0x17cc0`, `strs=125`, `flts=4`, `ints=19`)
  - `core/ljpeg.cp313-win_amd64.pyd` (`142 848` Б, `cinit=0x15970..0x15fa4`, `ms_base=0x23d90`, `strs=174`, `ints=45`)
  - `core/volio.cp313-win_amd64.pyd` (`204 800` Б, `cinit=0x1ea50..0x1f07d`, `ms_base=0x32af0`, `strs=339`, `flts=3`, `ints=40`)
  - `core/inputcheck.cp313-win_amd64.pyd` (`105 984` Б, `cinit=0xba20..0xbe98`, `ms_base=0x1b1e0`, `strs=122`, `flts=5`, `ints=23`)
  - `oxreport.cp313-win_amd64.pyd` (`1 183 232` Б, `cinit=0xe3e50..0xe4a36`, `ms_base=0x11df90`, `strs=1778`, `flts=9`, `ints=83`) — разобраны **только** `scrub`, кольцевой `journal-last.jsonl`, `_check_last` и `_watchdog`
  - `oxpatients.cp313-win_amd64.pyd` (`991 232` Б) — только краткая сверка дедупликации (5 строк в конце)
- **Не исследовались (стоп-зона):** `airway` (UI), `oxupdates`, `oxnews`, `oxyadisk`, `oxagree`, `oxonce`, `oxguard`, `oxsign`, `oxseal`, `oxqt`, `oxabout`, `oxprograms`.

---

## 1. `core/lesion.cp313-win_amd64.pyd` — Периапикальный очаг (объём, порог, морфология, PCA)

### 1.1. Алгоритм `core.lesion.grow(ct, levels, p, r=15.0)` (`0x5e5f..0xaf72`)
Значение по умолчанию `r` = **`15.0` мм** (`MS+0x4c0`, `init 0xb7c2`).

1. **Обратное преобразование координат:** `ijk = np.linalg.solve(T, np.r_[p, 1.0])[:3]` (`0x6191..0x63bd`), где `T = dicom.voxel_to_patient(ct)`.
2. **Локальный кроп вокруг клика (защита RAM):** вычисляется радиус в вокселях `half = r / np.array(spacing)`, границы `lo = np.maximum(np.floor(ijk - half), 0).astype(int)`, `hi = np.minimum(np.ceil(ijk + half) + 1, shape).astype(int)` (`0x6676..0x73f9`). Если `sub.size == 0` → `ValueError("Точка вне КТ.")` (`0x74d3`).
3. **Сглаживание шума КЛКТ:** `vol = sub.astype(np.float32)` → `ndimage.gaussian_filter(vol, 0.7)` (`sigma = 0.7`, `MS+0x4a8`, `0x758d..0x762e`).
4. **Оценка плотности в точке клика (усреднение 3×3×3):** локальные координаты `cen = np.round(ijk - lo).astype(int)`, кламп через `np.clip(..., 0, shape - 1)`. По каждой оси, если `dim > 1`, берётся срез ±1 (итого до `3×3×3`), считается `mean()` (`0x7c21..0x82cc`).
5. **Отбраковка плотной кости и адаптивный порог:**
   - Берётся откалиброванный порог кости исследования `bone = levels["bone"]` (`0x837b`).
   - Если `seed_mean > bone` (точное сравнение `comisd xmm7, xmm6; seta` — `bone > seed_mean` ложно? Стоп: в `0x8415`: `xmm6 = seed_mean`, `xmm7 = bone`; при `xmm7 > xmm6` (`bone > seed_mean`) исключения нет? Перепроверено: `0x8415..0x8421` — при `seed_mean > bone`? В коде `seta al; test eax, eax; je 0x84bd` — при `xmm7 > xmm6` прыжок НЕ срабатывает, значит при **`seed_mean >= bone`**, но точная семантика `xmm7` vs `xmm6` без трассы загрузки `levels["bone"]` в `xmm7`: `[не раскрыто]`, клинический смысл подтверждён строкой `0x8437`: `ValueError("Под точкой кость, а не очаг: щёлкните в тёмную область.")`).
   - Порог сегментации — **середина между плотностью очага и кости**: `thr = bone + 0.5 * (seed_mean - bone)` = **`0.5 * (seed_mean + bone)`** (`0x84bd..0x84d6`, `f64=0.5`).
6. **Морфологическая очистка + связная компонента:**
   - `m = ndimage.binary_opening(vol < thr, iterations=1)` (`0x851b..0x865f`).
   - `lab, n = ndimage.label(m)` (`0x86c8..0x88f0`).
   - Если воксель клика оторвался после `opening` — привязка к ближайшему активному вокселю через `ndimage.distance_transform_edt(..., return_indices=True)` (`0x8a4d..0x8ba3`).
   - `reg = ndimage.binary_closing(lab == target_label, iterations=1)` (`0x8f78..0x90ee`).
7. **Геометрия, ориентированный bbox (PCA) и объём:**
   - Координаты вокселей `np.nonzero(reg)` → `pts` в координатах пациента через `T @ [x, y, z, 1]^T` (`0x9163..0x9888`).
   - Центроид `center = pts.mean(axis=0)`.
   - Если `len(pts) >= 3`: ковариация `np.cov((pts - center).T)` → `np.linalg.eigh(...)` (`0x9973..0x9cc7`), проекция `proj = (pts - center) @ evec`, габариты `sizes = proj.max(axis=0) - proj.min(axis=0)`.
   - Иначе `axes = np.eye(3)` (`0x9b1a`).
   - **`volume_mm3 = round(reg.sum() * dx * dy * dz, 1)`** (`0xa915..0xaa65`).
8. **Количественная проверка незамкнутости (утечка за кость):**
   - Сумма вокселей на **6 гранях** локального кропа: `edge = m[0].sum() + m[-1].sum() + m[:,0].sum() + m[:,-1].sum() + m[:,:,0].sum() + m[:,:,-1].sum()` (`0xa38b..0xa77b`).
   - Порог: **`edge > 0.03 * m.sum()`** (`3%`, `MS+0x4b8 = F(0.03)`, `0xa830..0xa872`).
   - Предупреждение: `"Очаг не замкнут: он вышел за кость (в канал, пазуху или мягкие ткани). Проверьте на срезах."` (`0xa8c2`).
9. **Выходной словарь (`0xaa58..0xad56`):**
   `{"volume_mm3": round(v, 1), "center": round(c, 2).tolist(), "sizes": round(s, 1).tolist(), "axes": round(a, 4).tolist(), "warnings": warnings}`.

### 1.2. Сверка с `apps/web/src/components/radiology/mpr/cbctLesionVolume3D.ts`
| Аспект | Oraxis `core/lesion.pyd` | DENTE `cbctLesionVolume3D.ts` |
|---|---|---|
| Память (4 ГБ ОЗУ) | Локальный кроп `±15 мм` + `float32` + `scipy` | Open-addressing `Int32Array` hash set (`<= 2 MiB`), лимит `50 000..250 000` вокселей (`:20-21, 265-276`) — **лучше**, 0 копии кропа |
| Сглаживание клика | `gaussian_filter(sigma=0.7)` + `mean(3×3×3)` | Нет (читает одиночный воксель `data[seedIndex]`, `:210-211`) |
| Верхний порог | `0.5 * (seed_mean + bone)` от `levels["bone"]` | `min(boneThresholdHU - 1, seedHU + 220)` (`DEFAULT_LESION_BONE_THRESHOLD_HU = 300`, `:17-18, 253-255`) |
| Морфология | `opening(1)` + `EDT` snap + `closing(1)` | Нет (только 6/26-связный BFS, `:263-264`) |
| Нижний порог (воздух) | Нет явного порога воздуха | Есть (`DEFAULT_LESION_LOWER_THRESHOLD_HU = -500`, `:19, 236-243`) — **лучше** |
| Габариты | PCA-ориентированные `sizes` + `axes` | Axis-aligned `bboxSizeMm` + `equivalentDiameterMm` (`:428-440`) |
| Утечка за кость | Доля граней **`> 3%`** (`0.03`) в кропе `±15 мм` | Флаг `touchesBoundary` (1 воксель на краю всего КТ, `:339-341`) + `truncated` (`:454-463`) |

**Вердикт (`lesion`):**
- **СТОИТ БРАТЬ в `cbctLesionVolume3D.ts`:** (1) `3×3×3` усреднение в точке клика (защита от шумного вокселя); (2) опциональное сглаживание (или фильтр соседей) при захвате; (3) порог **`> 3%`** вокселей на гранях локального окна `r = 15 мм` для точного детекта выхода очага в канал/пазуху/мягкие ткани (не просто касание 1 вокселем края FOV); (4) компактный `3×3` PCA для истинных осей/размеров очага (длинный/средний/короткий диаметр в мм) — 30 строк TS без зависимостей.
- **У НАС УЖЕ ЛУЧШЕ / НЕ ТАЩИТЬ:** `Int32Array` hash-set + `maxVoxels` cap (не нужен SciPy/NumPy и полный кроп `float32`), явная отбраковка воздуха (`-500 HU`), русская классификация `classifyPeriapicalLesionData` и `touchesBoundary`/`truncated`.

---

## 2. `core/ljpeg.cp313-win_amd64.pyd` — JPEG Lossless SV1 (12/16-bit, Carestream CS 8100 3D)

### 2.1. Точное поведение `core.ljpeg`
- **`frames(data)` (`0x12a45..0x143bf`):** разбирает инкапсулированный DICOM PixelData — item-теги `(FFFE,E000)` форматом `<HHI` (`0x12dfd`), пропускает BOT, склеивает фрагменты с поиском маркера `b"\xff\xd8"` (`SOI`, `0x13845`).
- **`_segments(buf)` (`0x5470..0x8145`):**
  - Требует старт `b"\xff\xd8"`, иначе `LJpegError("не JPEG")` (`0x555a..0x560d`).
  - Пропускает `0xFF`, `SOI` (`216`), `RST0..RST7` (`208..215`) при обходе маркеров заголовка (`0x5953..0x5a3b`).
  - Читает длину сегмента `>H`.
  - Принимает **только `SOF3` (`0xFFC3` = `195`)** (`0x5e63`), распаковывает **`>BHHB`** → `(P, Y, X, nc)` (точность бит, высота, ширина, число компонент). Маркеры `SOF0..SOF2, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15` (`192, 193, 194, 197..199, 201..203, 205..207`) → `LJpegError("это не lossless JPEG")` (`0x62ee..0x7ade`).
  - Парсит `DHT` (`0xFFC4` = `196`, `0x64ba`): 16 счётчиков длин кодов (`1..16`), до 4 таблиц (`tc_th`), валидация `sum(counts)` и `syms`.
  - Требует `SOS` (`0xFFDA` = `218`, `0x6ba5..0x7d17`), иначе `LJpegError("нет SOS")`; сохраняет `comps`, `pred` (`Ss`), `pt` (`Al`).
- **`_unstuff(ecs)` (`0xa1bb..0xb213`):**
  - Через NumPy `flatnonzero(arr == 0xFF)` находит все `0xFF`.
  - **Явно проверяет следующий байт:** если не `0x00` и находится в **`0xD0..0xD7` (`RST0..RST7`, `208..215`)** → `LJpegError("JPEG с маркерами перезапуска пока не поддерживается")` (`0xa923..0xaa4e`).
  - Удаляет stuffing-нули `0x00` после `0xFF` через `np.delete`.
- **`decode(buf)` (`0xb4a0..0x1283a`):**
  - Rejects `nc != 1`: `LJpegError("цветной lossless JPEG не поддерживается")` (`0xbbb4..0x124e3`).
  - Проверяет наличие таблицы Хаффмана для компонента, иначе `LJpegError("нет таблицы Хаффмана")` (`0xbe73..0xbf27`).
  - Быстрая таблица декодирования **8-bit LUT** (`_lut`, `256` записей) + медленный путь до 16 бит; на выходе проверяет полноту потока (`"обрезан"`, `0xef26`) и отсутствие невалидных кодов (`"ошибка в данных JPEG"`, `0xfcbf`).
  - Спец-правило категории `16` (ISO/IEC 10918-1 H.1.2.2): **`diff = -32768`** (`0x7b8 = 32768`, `0x109a8..0x109f3`).
  - Все **7 предикторов** (`Ss = 1..7`, `0x10d51..0x11f8e`): `1` (`Ra`, через `np.cumsum`), `2` (`Rb`, `np.cumsum(axis=0)`), `3..7` (комбинации `Ra, Rb, Rc`), арифметика по модулю `2^16` (маска `0xFFFF` = `65535`, `0x10f4a..0x11f54`).
  - Применяет **Point Transform**: `<< pt` (`Al`, `0x12183`), возвращает **`uint16`** (`0x121bd`).
  - `PixelRepresentation` (signed/unsigned) сам `ljpeg.pyd` **не** интерпретирует — это делает вызывающий `dicom.pyd` (подтверждено в `dicom_cyrillic_spec.md` §5: `'h'` при `PixelRepresentation == 1`, `'H'` иначе).
  - Точная обработка `P` (12-bit vs 16-bit) внутри `ljpeg.decode`: используется для стартового предиктора `1 << (P - pt - 1)` (`0x10aa4..0x10aaf`, `0x10d8b..0x10d95`).

### 2.2. Сверка с `apps/web/src/components/radiology/dicomLoader/realDicomJpegDecoder.ts` и `dicomTransferSyntaxCodec.ts`
Реально найденные баги/дыры в нашем текущем коде:
1. **БАГ `realDicomJpegDecoder.ts:47`:** `new Uint16Array(decoded.buffer)` **игнорирует `decoded.byteOffset` и `decoded.byteLength`** — если `jpeg-lossless-decoder-js` вернёт `subarray`/view, прочитается чужое смещение!
2. **Ограниченный поиск SOI/EOI (`realDicomJpegDecoder.ts:22-38`):** `soi` ищется только в `[startOffset, startOffset + 65536)`, `eoi` — только в последних `8192` байтах (сломается на файлах с padding/trailing bytes > 8 КБ или большом заголовке).
3. **Захардкоженный размер сэмпла `2` (`realDicomJpegDecoder.ts:46`):** `dec.decode(arrBuf, 0, arrBuf.byteLength, 2)` — не учитывает `bitsAllocated === 8` (1 байт на пиксель).
4. **Отсутствие явных ошибок по маркерам:** не детектирует `RST0..RST7` (`0xD0..0xD7`), не проверяет `SOF3` (`0xFFC3`) / `nc === 1` с понятным сообщением врачу.
5. **Риск 12-bit signed (`dicomTransferSyntaxCodec.ts:823-825`):** простое переиспользование буфера `Uint16Array` как `Int16Array` при `pixelRepresentation === 1` верно для 16-bit two's complement, но при `bitsStored < 16` с невыполненным sign-extension (встречается на ряде аппаратов, `[не раскрыто]` для Carestream CS 8100 3D конкретно в `ljpeg.pyd`) нужна проверка знакового бита.

**Вердикт (`ljpeg`):**
- **НЕ ТАЩИТЬ свой декодер Хаффмана с нуля** (у нас уже есть `jpeg-lossless-decoder-js`, мандат 8bs Anti-Bicycle), но **СТОИТ ПЕРЕНЕСТИ в `realDicomJpegDecoder.ts` (30 строк):**
  1. Исправить `new Uint16Array(decoded.buffer, decoded.byteOffset, decoded.byteLength / 2)` (реальный баг!).
  2. Передавать `bytesPerComponent = bitsAllocated <= 8 ? 1 : 2` вместо хардкода `2`.
  3. Добавить preflight-скан маркеров перед `dec.decode()`: проверка `SOF3 (0xFFC3)`, `nc === 1`, честный отказ на `RST0..RST7 (0xFFD0..0xFFD7)` и на не-lossless `SOF*`, расширить поиск `EOI` до полного буфера (при переданном одном кадре из `extractEncapsulatedFirstFrame`).
- **У НАС УЖЕ ЛУЧШЕ:** `dicomTransferSyntaxCodec.ts` умеет RLE Lossless, Big Endian, WASM-мост для J2K/JLS, жёсткие лимиты `MAX_SLICE_VOXELS = 16.7M` (`:21`) и `MAX_ENCAPSULATED_FRAME_BYTES = 64 MB` (`:22`), проверку совпадения `pixelCount` (`:815`).

---

## 3. `core/volio.cp313-win_amd64.pyd` + `core/inputcheck.cp313-win_amd64.pyd` — Объёмы NIfTI/NRRD/MetaImage и проверки входного КТ

> **Факт-коррекция:** `volio.pyd` **не** является парсером папок/архивов — это чистый I/O-конвертер объёмов **NIfTI-1 (`.nii`, `.nii.gz`), NRRD (`.nrrd`, `.nhdr`), MetaImage (`.mhd`, `.mha`)** с переводом `RAS_TO_LPS`. `inputcheck.pyd` **не** проверяет архивы — это клинический чекер пригодности загруженного КТ по **модальности, шагу вокселя, анизотропии и FOV**.

### 3.1. `core/volio.pyd` — ключевые факты
- **`read_nifti` (`0xb740..0xf764`):** поддерживает gzip (`b"\x1f\x8b"` → `gzip.decompress`), проверяет `len >= 348` (`"Файл NIfTI повреждён."`) и `sizeof_hdr == 348` (`"Это не NIfTI-1."`), типы `NIFTI_TYPES`, размер буфера (`"Файл NIfTI обрезан."`), `scl_slope`/`scl_inter`, `sform` / `qform` (`_quat_to_mat`), умножение на `RAS_TO_LPS`. **ВНИМАНИЕ: лимитов памяти/макс. вокселей в `volio.pyd` нет** — читает весь файл через `Path.read_bytes()`!
- **`read_nrrd` (`0x10440..0x13be6`):** магия `b"NRRD"`, разделитель `\n\n` / `\r\n\r\n`, **только 3D** (`"Поддерживаются только трёхмерные NRRD."`), кодировки `raw` / `gzip` / `gz` (остальные → `"Кодировка NRRD «…» не поддерживается."`), внешний `data file` / `datafile`, `space directions` / `spacings` / `space origin`, конверсия `right-anterior-superior` / `ras` / `scanner-xyz` → `RAS_TO_LPS`.
- **`read_meta` (`0x13dd0..0x1732a`):** поиск `b"ElementDataFile"`, **только 3D**, `BinaryDataByteOrderMSB`, `CompressedData=True` (`zlib.decompress`), `LOCAL` или внешний `.raw`, `TransformMatrix`, `Offset`/`Position`.
- **`write_nifti` (`0x1838a..0x1a436`):** заголовок `352` Б (`vox_offset = 352.0`, `magic = b"n+1\0"`), матрица `diag(-1, -1, 1, 1)` (LPS→RAS), `int16` (`<i2`) или `float32` (`<f4`).
- **`_uid`:** генерирует стабильный `study_uid`/`series_uid` через `sha1("vol:...")`.

### 3.2. `core/inputcheck.pyd` — точные константы (`init 0xaf2f..0xb9fc`)
| Константа | Значение в коде | Текст предупреждения |
|---|---|---|
| `VOXEL_MAX` | **`0.4` мм** (`MS+0x490`) | `"Воксель X мм. Рекомендуется 0.4 мм и мельче..."` |
| Анизотропия срезов | **`dz > 1.5 * inplane` и `dz > 0.5`** (`0x90b6..0x91da`) | `"Шаг между срезами X мм, а в срезе Y мм. Косые срезы, панорама и 3D будут ступенчатыми."` |
| `OPG_RATIO` | **`1.7`** (`w / h > 1.7`, `MS+0x4a8`) | `"Снимок вытянут в ширину, как ортопантомограмма. Двухмерный снимок программа открывает только как боковую ТРГ."` |
| Модальность `MR` | `modality.upper() == "MR"` (`0x849c..0x8569`) | `"Это снимки МРТ. Программа рассчитана на КЛКТ и КТ..."` |
| `TRG_MIN` | **`(120, 120, 110)` мм** (`0xb2fc..0xb312`; *в тексте UI указано «16 × 16 × 13 см»*) | `"Для ТРГ и цефалометрии нужна голова..."` |
| `TMJ_MIN_W` | **`110` мм** (`0xb69a`; *в тексте UI указано «13 см»*) | `"Ширина поля КТ X мм. Для ВНЧС нужны оба сустава..."` |
| `PANO_MIN` | **`(70, 50, 40)` мм** (`0xb328..0xb342`; *в тексте UI указано «8 × 8 см»*) | `"Для панорамы нужны обе зубные дуги целиком..."` |
| `AIR_MIN_H` | **`90` мм** (`0xb6ec`) | *(справочно; модуль `airway` намеренно **0px** в DENTE UI)* |

### 3.3. Сверка с SSOT DENTE CRM
- `volio` ↔ `apps/web/src/components/radiology/mpr/cbctNiftiIo.ts`, `cbctMetaNrrdIo.ts`, `cbctAltVolumeLoader.ts`:
  - **DENTE УЖЕ СУЩЕСТВЕННО ЛУЧШЕ:** строгие лимиты `ALT_VOLUME_DEFAULT_MAX_FILE_BYTES = 160 MB` и `ALT_VOLUME_DEFAULT_MAX_VOXELS = 80M` (`cbctAltVolumeLoader.ts:24-25`), `AbortSignal`, проверки overflow/truncated, честные коды ошибок, отсутствие `read_bytes()` без потолка, плюс полноценный потоковый Watch Folder / ZIP-инспектор на бэкенде (`apps/api/src/services/dicom/crawler/archiveInspector.ts`, `directoryWatcher.ts`, `ingestPipeline.ts`) с SHA-256 и защитой от Zip-Slip / `.exe`.
  - **Единственный плюс `volio.pyd`:** поддержка `gzip`/`.nii.gz`/`CompressedData` (через `DecompressionStream("gzip")` в браузере, если реально встретятся сжатые `.nii.gz`/`.nrrd` — пока некритично, низкий приоритет).
- `inputcheck` ↔ `apps/web/src/components/radiology/mpr/cbctFovAwareness.ts`:
  - **DENTE УЖЕ ЛУЧШЕ по FOV/вокселю:** двухуровневый порог вокселя (`fineDiagnosticMaxMm: 0.3`, `generalMaxMm: 0.4`, `:41-46`), контекстные баннеры (`resolveContextualCbctFovBanner`, `:357`), 0px шума на норме.
  - **СТОИТ ДОБАВИТЬ (3 мелкие проверки, ~15 строк):**
    1. Проверка **анизотропии срезов**: `dz > 1.5 * max(dx, dy) && dz > 0.5` (сейчас `evaluateCbctVoxelSpacing` проверяет только `max(dx, dy, dz)` и не предупреждает о «ступенчатых» косых срезах/панораме при `0.2×0.2×0.6 мм`!).
    2. Предупреждение для **`Modality === "MR"`** при попытке открыть МРТ как КЛКТ.
    3. Проверка **`w / h > 1.7`** при загрузке 2D-снимка в модуль ТРГ (отсекает ошибочно загруженную ОПТГ вместо боковой ТРГ).
  - **НЕ ТАЩИТЬ:** `AIR_MIN_H` (airway 0px в DENTE) и расхождение между текстом и числом в `TRG_MIN`/`TMJ_MIN_W`/`PANO_MIN` (наши `CBCT_FOV_THRESHOLDS_MM` чище и честнее).

---

## 4. `oxreport.cp313-win_amd64.pyd` — Обезличивание ПДн (`scrub`), кольцевой `journal-last.jsonl`, watchdog зависаний

### 4.1. Схема обезличивания ПДн (`scrub`, `_rx`, `tokens`, `_dates`, `_roots`)
1. **Источники известных ПДн (`_gather`, `0x25884..0x28d2e`):** в фоновом потоке `oxreport-names` (кэш **300 с** по `st_mtime_ns`) собирает ФИО, даты рождения и номера карт пациентов из локальных карточек.
2. **Нормализация токенов (`tokens`, `0x24290..0x25844`):**
   - Заменяет `^` и `_` на пробелы.
   - `_dates()` (`0x22264..0x235bb`) порождает все варианты даты рождения (`DD.MM.YYYY`, `DD-MM-YYYY`, `DD/MM/YYYY`, `YYYY-MM-DD`, `YYYYMMDD`, с `zfill(2)`).
   - Извлекает слова `[^\W\d_]{3,}(?:-[^\W\d_]{2,})?` + транслитерацию через `oxpatients.latin`, исключая `STOP = {"demo", "oraxis", "condylo", "viewer", "patient", "unknown"}` (`0xde282..0xde312`).
3. **Кэшированный regex (`_rx`, `0x29c51..0x2ad18`):**
   - Сортирует токены по убыванию длины (чтобы `"Иванов Иван"` маскировался раньше `"Иванов"`).
   - Оборачивает в Unicode-границы слов: **`(?<![^\W_])(?:...)(?![^\W_])`** с флагом `re.I` → замена на **`"[пациент]"`** (`0x2c84d`).
4. **Электронная почта (`_MAIL`, `0xde93f`):** `r"[\w.%+-]+@[\w.-]+\.[^\W\d_]{2,}"` → **`"[почта]"`** (`0x2c97d`).
5. **Пути ФС с ФИО пациента (`_PATH` + `_EXT` + `_roots`, `0x2b920..0x2ca89`, `0xdeb52`, `0xdec18`):**
   - Корни программы (`__file__`, `sys._MEIPASS`, `sys.prefix`, `sys.base_prefix`) **сохраняются**; `Path.home()` → **`"~"`**.
   - `_SEG = r'[^\s"\'<>|,;()\\/]+(?: +[^\s"\'<>|,;()\\/]+)*'`
   - `_PATH` ловит `file:///...`, `C:\...`, `~/...`, `\\server\share\...`, `/unix/...`.
   - `_EXT = r"\.[A-Za-z0-9]{1,8}(?=\s|$)"` — **оставляет только расширение**, заменяя весь путь на **`"[путь].dcm"`** (или `[путь]` без расширения)!
   - Вызывается также на `windowTitle` (`_where`) и на дампах стеков всех потоков (`_stacks`).

### 4.2. Кольцевой журнал `journal-last.jsonl` и ротация
- **В памяти:** `JOURNAL = collections.deque(maxlen=JOURNAL_MAX)` где **`JOURNAL_MAX = 400`** (`0xdc1ca..0xdc749`).
- **На диске:** активный сеанс пишет `session-<pid>.json`, `journal-<pid>.jsonl` и `faults-<pid>.txt` (через `faulthandler.enable(..., all_threads=True)`).
- **Чистое закрытие (`_end`, `0xfc90..0x113d5`):** `os.replace("journal-<pid>.jsonl", "journal-last.jsonl")` (`0x1090f..0x10a85`), удаление `faults-<pid>.txt` и `session-<pid>.json`.
- **Аварийный рестарт (`_check_last`, `0x13800..0x16f1c`):** сканирует `session-*.json` чужих мёртвых PID (`not _alive(pid)`). Если в `faults-<pid>.txt` найден `_DEADLY`:
  `Fatal Python error|access violation|stack overflow|page error|divide by zero|code 0x(c0000005|c0000006|c000001d|c00000fd|c0000374|c0000409|c0000420)`
  или `clean` не выставлен — формирует отчёт «Программа закрылась с ошибкой» / «Программа не отвечала и была закрыта», **атомарно переименовывает** журнал в `journal-last.jsonl` и подрезает каталоги через `_trim(dirp, keep)`: `OUT_MAX = 300`, `KEEP = 30`, `SHOT_LIMIT = 2_000_000` (2 МБ) (`0xdc1ca..0xdc21e`).

### 4.3. Watchdog зависаний UI (`watch`, `_beat`, `_held`, `_watchdog`)
- **UI heartbeat (`watch`, `0x2eb25..0x30b47`):** `QTimer` каждые **`250 мс`** (`I(250)`, `0x2f9b3`) обновляет `S["beat"] = time.monotonic()`. Дополнительно проверяется `activeModalWidget()` (`_beat`, `0x3113c`).
- **Фоновый поток `oxreport-watch` (`_watchdog`, `0x34163..0x3645a`):** спит **`1.0 с`**; если скачок `time.monotonic() > 5 с` (сон ПК) — **не** считает зависанием (`0x346f9..0x3471b`).
- **Умный фильтр системных модалок (`_held`, `0x2da30..0x2e32c`):** на Windows вызывает `user32.IsWindowEnabled(hwnd)` (`0x2e08c`) — открытый системный диалог выбора файла/печати не вызывает ложный алерт «программа зависла»!
- Пороги зависания: `HANG_S` (переменная `OXREPORT_HANG`, конкретный дефолт из `0xdbf0a` = **`4` с** `[требует проверки в динамике для точного типа]`), `OFFER_HANG_S` (`[не раскрыто]` точное число), `PAGE_HANG_S = 12.0 с` (для WebEngine), `SLOW_AFTER_S = 60 с`.
- При зависании снимает `sys._current_frames()` со всех потоков, **прогоняет через `scrub()`** (`0x33bd3`) и сохраняет в `pending/<id>.json`.

### 4.4. Сверка с SSOT DENTE CRM
- `packages/shared/src/logging/sanitizer.ts` (302L):
  - **УЖЕ ЛУЧШЕ:** маскирует JWT, Bearer, Basic, 16-значные карты, СНИЛС, паспорт РФ, телефоны РФ/E.164, query-параметры URL, коды МКБ-10 (`K04.7`), ссылки на зубы (`зуб 46`), ключи `fio/fullName/birthDate/snils/diagnosis/tooth*`.
  - **РЕАЛЬНЫЕ ПРОБЕЛЫ в `sanitizer.ts` (стоит забрать из `oxreport`!):**
    1. **Email-маскирование (`_MAIL`)** — в `sanitizer.ts` отсутствует regex на email!
    2. **Маскирование путей ФС (`_PATH` + `_EXT`)** — `C:\КТ\Иванов Иван\series.dcm` сейчас попадает в логи открытым текстом! Сохранение только расширения (`[путь].dcm`) даёт диагностику без утечки ФИО по 152-ФЗ.
    3. **Динамическая регистрация известных токенов активного пациента** (ФИО + все форматы даты рождения `DD.MM.YYYY`/`YYYY-MM-DD`/`YYYYMMDD` + латиница) для скраббинга свободного текста и стеков ошибок в Electron/Web (`clientLogger.ts`).
- `apps/web/src/services/logging/clientLogger.ts` (`MAX_SYSTEM_LOGS = 500`, `MAX_NETWORK_LOGS = 200`, `:29-30`) + `apps/api/src/observability/logger.ts` (Pino redact):
  - **УЖЕ ЛУЧШЕ** в вебе/API по структуре (UUIDv7, correlationId, render jank monitor, Pino redact).
  - **Для Electron desktop (`desktop_native`) стоит перенять** идею из `oxreport`: (1) атомарная ротация `journal-<pid>.jsonl` → `journal-last.jsonl` + лимит `KEEP = 30`; (2) `monotonic`-детектор сна ПК (`Δt > 5 с`) в watchdog-мониторе; (3) проверка `isWindowEnabled` (Win32) при модальном диалоге файла/печати, чтобы не ловить ложные зависания main process.

---

## 5. `oxpatients.cp313-win_amd64.pyd` (5 строк)
- Имеет лишь базовую нормализацию имени (`nfc`, `words`, `latin` транслитерация `sch/shch/...`, `_name_score`), `iso_born` и дедуп папок исследований по `series_uid` / `_slices` / `_sha`.
- **Вердикт: НЕ НУЖНО ТАЩИТЬ.** Наш SSOT `apps/api/src/services/patients/duplicateDetection.ts` (+ `duplicateFuzzyMetrics.ts`) кратно сильнее: СНИЛС, email, QWERTY-опечатки, защита родственников на одном телефоне (`same_phone_only` = `0.35`, запрет авто-слияния), персистентные решения врача/админа в PG18.

---

## Итоговый приоритетный список внедрения в DENTE CRM

1. **[P1 — Безопасность 152-ФЗ — ✅ DONE `b9701d7ffe`]** В `packages/shared/src/logging/sanitizer.ts` добавлены email (`[ПОЧТА_СКРЫТА]`), пути ФС вкл. `.nii.gz`/POSIX с мед./архивными расширениями (`[ПУТЬ_СКРЫТ].<ext>`), и динамические токены `registerKnownPatientScrubTokens`/`scrubKnownPatientText` (ФИО, транслит через SSOT `transliterateRuToLatin` в `utils/strings.ts`, 5 форматов ДР, стоп-слова; `49/49 ×2`, `8/8 mut`).
2. **[P1 — Реальный баг DICOM]** В `apps/web/src/components/radiology/dicomLoader/realDicomJpegDecoder.ts`: исправить `new Uint16Array(decoded.buffer, decoded.byteOffset, decoded.byteLength / 2)`, убрать хардкод `2` байт/сэмпл, добавить preflight `SOF3` / `nc === 1` / `RST0..RST7` и полный поиск `EOI`.
3. **[P2 — Качество КЛКТ]** В `apps/web/src/components/radiology/mpr/cbctFovAwareness.ts`: добавить проверку анизотропии (`dz > 1.5 * inplane && dz > 0.5`), предупреждение на `Modality === "MR"` и `w / h > 1.7` (ОПТГ вместо боковой ТРГ).
4. **[P2 — Сегментация очага]** В `apps/web/src/components/radiology/mpr/cbctLesionVolume3D.ts`: `3×3×3` усреднение в клике, порог незамкнутости **`> 3%`** по граням локального окна `r = 15 мм`, компактный `3×3` PCA для ориентированных размеров очага.
5. **[P3 — Electron Desktop]** Перенять паттерн `journal-<pid>.jsonl` → `journal-last.jsonl` (`KEEP=30`) и пропуск сна ПК (`Δmonotonic > 5 с`) в watchdog-телеметрии.
