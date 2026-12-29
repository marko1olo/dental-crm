<!--
SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk (Oraxis developers)
Source: Oraxis CT 0.4.9 (installed copy, license SHA-256: af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
Full license text: research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt
Read-only static PE/Capstone/strings analysis. Zero access to oxguard/oxseal/web.oxs, zero execution, zero patient data.
-->

# ORAXIS CT 0.4.9 — Статический разбор `airway`, `server`, `anon`, `exchange`, `pdfimg`, `mesh`, `meshio_min`, `oxupdates`, `oxprograms`, `progress`, `files`, `res` и diff 1:1 с DENTE CRM

> **Метод и границы честности:** только статический разбор незашифрованных MIT-бинарей `C:\Program Files\Oraxis CT\_internal\*.pyd` (`pefile` + `Capstone` x64 + UTF-8/float64/.pdata) и дампов `research/oraxis_ct_reference/RE_LAB/out/*.strings_all.txt`. Модули `oxguard.vouch`, `oxseal` и `web.oxs` **не открывались и не обходились**. Всё, что не читается статически однозначно, явно помечено **`[НЕ РАСКРЫТО В СТАТИКЕ]`**.

---

## 0. Реестр разобранных бинарей (`SHA-256[:16]`)

| Модуль | Размер (Б) | `SHA-256[:16]` | `.pdata` ф-ций | Назначение | Статус сравнения |
|---|---:|---|---:|---|---|
| `core/airway.pyd` | 168 960 | `5a962e13efef1071` | 298 | Сегментация верхних дыхательных путей (`airBox`, `MCA`) | В DENTE удалён осознанно (`06b70268ed`, `fbeddaf5d9`) |
| `server.pyd` | 1 872 896 | `353881d20a2b43ee` | 938 | Локальный `ThreadingHTTPServer`, 101 маршрут `/api/*` | `[МЫ ЛУЧШЕ]` по безопасности, 6 дыр UX/API |
| `core/anon.pyd` | 124 416 | `4a36c5e353cc09e5` | 298 | Обезличивание DICOM-файлов и папок («Копия без имени») | `[У НАС БАГ/ДЫРА]` — 4 критичных разрыва (152-ФЗ) |
| `core/exchange.pyd` | 129 536 | `12ffad84118e00b8` | 298 | Пакет обмена `.oxct` и запуск `Oraxis 3D` | Нет `.oxct`-обмена и проверки мешей в `cbctSessionSidecar` |
| `core/pdfimg.pyd` | 131 584 | `3283625694c5060f` | 256 | Извлечение встроенных растров из PDF (в т.ч. `FlateDecode`) | `[У НАС БАГ/ДЫРА]` — не смонтирован, нет `FlateDecode` |
| `core/mesh.pyd` | 123 904 | `99af758d5e57046c` | 298 | `marching_cubes` + сглаживание + `stl_bytes` | `[МЫ ЛУЧШЕ]` по памяти/STL, нет сглаживания/`keep_ratio` |
| `core/meshio_min.pyd` | 150 016 | `0d2155cf4a2e73e6` | 341 | Лёгкий парсер `STL`/`PLY` (ASCII + Binary LE) | Паритет в `cbctScanMeshLoader.ts` |
| `oxupdates.pyd` | 598 528 | `184893dc3342f32d` | 725 | HTTPS-обновления (`SHA-256`), откат, UAC, согласие телеметрии | `[МЫ ЛУЧШЕ]` по крипто/A-B/Range, 5 UX-идей |
| `oxprograms.pyd` | 230 400 | `c9df35838d69eeee` | 384 | Реестр `programs.json` и IPC запуска `CT/MRI/Condylo/3D` | Аналог не нужен для моно-CRM, полезен лишь мост к 3D |
| `core/progress.pyd` | 96 768 | `4683dab74b580c27` | 213 | Общая шина прогресса/отмены (`Cancelled`, `span`) | **ETA/EMA в бинаре отсутствует** (миф опровергнут) |
| `core/files.pyd` | 99 328 | `645e02f7ab1eda1e` | 213 | Атомарная запись (`.part`+`replace`), `\\?\UNC\`, `SHGetKnownFolderPath` | `[МЫ ЛУЧШЕ]` по `fsync` и retry Defender |
| `core/res.pyd` | 62 976 | `47d2c8825deff2c4` | 170 | Резолв ресурсов `_MEIPASS` / `pathlib.Path.resolve` | Неактуально для Electron (`asar`/папка ресурсов) |

---

## 1. `core/airway.cp313-win_amd64.pyd` (дыхательные пути)

### 1.1. Восстановленная структура и константы (`mstate = 0x17c70..0x18229`)

Экспортируемые функции модуля: `_otsu`, `segment` (плюс локальный генератор `genexpr`, `lambda2`), вспомогательные поля вывода: `frame`, `threshold`, `volume_cm3`, `vol_mm3`, `length_mm`, `min_area_mm2`, `mean_area_mm2`, `max_area_mm2`, `min_level_mm`, `min_point`, `perp_profile`, `perp_min_area_mm2`, `perp_min_level_mm`, `perp_min_point`, `perp_res`, `profile`, `levels_s`.

- **Два профиля сечений:** (1) осевые срезы внутри локально ориентированного `airBox` (`frame`, `lat`, `ant`, `post`, `sup`, `inf`, `margin`) — `min_area_mm2`/`min_level_mm`/`min_point`; (2) перпендикулярный профиль (`perp_profile`, строка отладки `airway perp:`) — `perp_min_area_mm2`/`perp_min_level_mm`/`perp_min_point` для борьбы с завышением площади на наклонной глотке.
- **Подтверждённые `float64` и `int` константы (`.rdata` / `mstate`):**
  - `0.02`, `0.05` (×2), `0.2`, `0.3`, `0.4`, `0.5`, `0.6`, `0.8`, `0.9`, `0.95`, `1.0`, `2.0`, `1e-9` (eps деления в `_otsu` при `0x5cdd..0x694b`), `1e-6` (`0x128c2..0x1611c`).
  - `[-25.0, +25.000001]` (`0x7e30..0x12896`, `mstate` `25`) — диапазон перпендикулярной перевыборки/сдвига плоскости в мм.
  - `60_000_000.0` (`0x17c70`) — потолок числа вокселей/элементов сетки при выборке `map_coordinates(..., order=..., mode="constant")`.
  - Целые константы: `25`, `60`, `200`, `1000` (перевод `mm³ → cm³`).
  - Точная формула смешения порога воздух/мягкие из `levels["air"]`/`levels["soft"]` и порядок `gaussian_filter1d` / `binary_opening` / `label`: **`[НЕ РАСКРЫТО В СТАТИКЕ]`** (регистровые аргументы вызовов NumPy/SciPy внутри 43 КБ функции `0x7e30..0x12896` не восстанавливались побайтно).
- **Точные русские статусы и предупреждения (`airway.pyd`, `.rdata`):**
  - Этапы: `«Дыхательные пути: выборка…»` (`0x24a90`), `«Дыхательные пути: порог…»` (`0x22870`), `«Дыхательные пути: площади…»` (`0x25018`), `«Готово»` (`0x24b00`).
  - Ошибки/предупреждения:
    - `«Область слишком мала: раздвиньте границы.»` (`0x229c0`)
    - `«Область слишком велика.»` (`0x25058`)
    - `«Воздух не найден у срединной линии — сдвиньте область.»` (`0x23720`)
    - `«В области нет воздуха — проверьте границы.»` (`0x24830`)
    - `«Дыхательные пути не найдены.»` (`0x24fa0`)
    - `«Воздух выходит за боковые/передние границы области — проверьте, что внутрь не попали полость рта или наружный воздух.»` (`0x24c40`)

### 1.2. Сверка 1:1 с DENTE CRM

| Фича Oraxis `airway.pyd` | DENTE SSOT `[ФАЙЛ:СТРОКА]` | Статус |
|---|---|---|
| `cbctAirwayAnalysisMath.ts` + `CbctAirwayVolumeCard.tsx` | Удалены в `06b70268ed` (21.12.2026) и `fbeddaf5d9` (22.12.2026); исключение закреплено в `cbctHistogramAndAirway.test.ts:105` (`"airway" in res === false`) и `cbctMeasurementsPanel.test.ts:250` | **Осознанно исключено** (продукт; НЕ восстанавливать без явного решения владельца!) |
| `perp_min_area_mm2` (перпендикуляр к оси канала) | Отсутствует | `[НЕ РАСКРЫТО В СТАТИКЕ]` (алгоритм построения `core_p`) / идея на будущее, если модуль вернут |
| Предупреждение «Воздух выходит за боковые/передние границы» | Отсутствует | Полезный UX-шаблон для любой 3D-маски (см. `edge > 3%` в `lesion.pyd`) |
| `doc.airBox` + `area_roi`/`volume_roi` метаданные | `apps/api/src/routes/imaging/viewerToolState.ts:186,200` (упоминает «дыхательных путей» в описании `area_roi`/`volume_roi`) | `[У НАС БАГ/ДЫРА]` — остаточный текст про дыхательные пути при удалённом UI (`P3`) |

---

## 2. `server.cp313-win_amd64.pyd` (1 872 896 Б, 101 `/api/*` маршрут)

### 2.1. Архитектура, безопасность и транспорт

| Механизм Oraxis `server.pyd` | Точные факты из бинаря (`RVA`/строки) | DENTE SSOT `[ФАЙЛ:СТРОКА]` | Статус |
|---|---|---|---|
| Сервер и потоки | `http.server.ThreadingHTTPServer`, `daemon_threads`, привязка `127.0.0.1` (`0x1b5410`), `OPENBLAS_NUM_THREADS` (`0x1b3ff8`) | Fastify + `pg.Pool` + `defineStreamRoute` (`apps/api/src/routes/imaging/*.ts`) | `[МЫ ЛУЧШЕ]` (async backpressure, HDD queue `concurrency=1` в `chunkedUploadRoutes.ts:104-108`) |
| Аутентификация | `ACCESS_TOKEN` (`secrets.token_urlsafe`), заголовок **`X-Oraxis-Key`** (`0x1b69e8`), cookie **`; Path=/; HttpOnly; SameSite=Strict`** (`0x1bbae0`). **Нет `hmac.compare_digest`!** | `unifiedAuthPerimeter` (`staffToken \|\| clinicToken`), `FORCE RLS`, `PERMISSIONS` (`studiesRegistration.ts:34-80`, `cbctRoutes.ts:44-56`) | `[МЫ ЛУЧШЕ]` (timing-safe, RBAC, 12 ролей, отзыв сессий) |
| CORS / CSP / nosniff | **Отсутствуют** `Access-Control-*`, `CORS`, `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referer` | `corsAndSecurity.ts:127-227` (allowlist `WEB_ORIGIN`, LAN TLS regex, `maxAge: 600`, `helmet`); `X-Content-Type-Options: nosniff` + CSP на SVG (`studiesFileStreamHandler.ts:223,257-258`) | `[МЫ ЛУЧШЕ]` (кроме `helmet({ contentSecurityPolicy: false })` на `:224-226`) |
| `Cache-Control` / `Range` / `ETag` | Только `Cache-Control: no-store` (`0x1b3500`), **`Range`/`206`/`416`/`ETag`/`304` отсутствуют** | `studiesFileStreamHandler.ts:40-72, 526-597`: `ETag`, `304`, `Range 206/416`, `private, max-age=86400`, `Vary: Authorization` | `[МЫ ЛУЧШЕ]` |
| Методы HTTP и коды | Только `GET` и `POST` (`do_GET`, `do_POST`; нет `PUT`/`DELETE`/`PATCH`/`OPTIONS`). В `mstate` — `200`, `400`, `403`, `404`, `500`; `409`/`413`/`415`/`429`/`503` отсутствуют | Полный REST + `400/403/404/409/413/415/416/422/499/503` | `[МЫ ЛУЧШЕ]` |
| Стриминг / лимиты / отмены | Заголовок `X-Head` (`0x1ad820`), `gzip` (`0x1b9fc8`), `bad json`, `Lock`/`RLock`, глобальный `/api/progress` + `/api/cancel`, **`max_size` и HTTP `timeout` в строках отсутствуют** | `bodyLimit` 34 МБ / 2 ГБ, `AbortSignal.timeout(300_000)` (`imagingHelpers.ts:188`), 499 при разрыве; **нет** общего `/api/progress`+`/api/cancel` для долгих расчётов КТ | `[У НАС БАГ/ДЫРА]` (локальные abort-токены без серверного job-cancel реестра) |
| Сетевая защита анонимного экспорта | `X-Oraxis-Key` + локальные диалоги сохранения (`save_dir`, `recent.json`, `prefs.json`) | `studiesFileStreamHandler.ts:475-520`: аудит-лог 152-ФЗ (fail-closed `500`, если аудит не записался!) | `[МЫ ЛУЧШЕ]` |

### 2.2. Полная карта всех 101 `/api/*` эндпоинтов `server.pyd` и маппинг на DENTE

*(Параметры query/body и точные JSON-ключи ответов для каждого обработчика сгруппированы в Cython `route.<locals>.put` и статически без символа/исполнения не раскрываются — отмечены **`[НЕ РАСКРЫТО В СТАТИКЕ]`**; подтверждённые файлы и ключи приведены рядом.)*

| Группа | Маршруты Oraxis `server.pyd` (все 101) | Аналог в DENTE CRM `[ФАЙЛ:СТРОКА]` | Разрыв / приоритет |
|---|---|---|---|
| **Объём, открытие, сессия (10)** | `/api/open`, `/api/open2`, `/api/close2`, `/api/volume`, `/api/volume2`, `/api/window`, `/api/state`, `/api/stale`, `/api/stale-done`, `/api/start-error` | `GET /api/imaging/studies/:id/file` (`studiesFileStreamHandler.ts:261`), `POST /api/imaging/upload` (`sensorOfflineRoutes.ts:103`), `/api/imaging/chunks/*` (`chunkedUploadRoutes.ts`), `GET /api/cbct-tuner/volume-binary` (`studiesRegistration.ts:113`) | **Нет `/api/stale` (`stale-done`)** проверки, что исходные DICOM исчезли/переехали, и **`/api/start-error`** канала отчёта о сбое старта UI |
| **Сайдкар, настройки, сохранение (11)** | `/api/save`, `/api/save-bytes`, `/api/save-image`, `/api/scan`, `/api/scan-save`, `/api/prefs`, `/api/reset-work`, `/api/recent-remove`, `/api/reveal`, `/api/pick`, `/api/doc` | `PUT /api/imaging/studies/:id/viewer-session` (`studiesViewerSessionHandler.ts:44`), `POST /api/imaging/planning/save` (`imaging_planning.ts:169`), `localStorage` в `cbctViewerStateStorage.ts:7-10` | **`[У НАС БАГ/ДЫРА]` (P1):** настройки ОПТГ/`WW/WL`/`gamma`/`activeTab`/`pano` живут только в `localStorage` — нет серверного `/api/prefs` и синхронизации `CbctSessionSidecarV1` в PG18 (честно отмечено в `cbctViewerStateStorage.ts:7-10`!) |
| **Прогресс и отмена (2)** | `/api/progress`, `/api/cancel` | Только HTTP `AbortSignal` per-request (`imagingHelpers.ts:178`) | **Нет** единого `/api/progress` + `/api/cancel` для фоновых задач (авто-дуга, сегментация, скан) (`P2`) |
| **Дуга, ВНЧС, нерв, очаг, выравнивание (5)** | `/api/arch`, `/api/tmj`, `/api/nerve-auto`, `/api/lesion`, `/api/align` | Считается на клиенте (Web Worker / TS): `cbctHeadMidlineAlign.ts`, `cbctNerveAutoPath.ts`, `cbctTmjCondyleMath.ts`, `cbctLesionVolume3D.ts` | `[МЫ ЛУЧШЕ]` для веба (0 нагрузки на слабый API-сервер, офлайн) |
| **Нижняя челюсть (4)** | `/api/mand-split`, `/api/mand-mask`, `/api/mand-edit`, `/api/mand-clear` | Есть кодек/авто-сепарация `cbctMandibleMaskCodec.ts:1-657` (`oraxis-ct-mandible-1`) | **Нет** интерактивного `mand-edit` (кисть коррекции маски) и сохранения маски в PG18 (`P2`) |
| **Дыхательные пути (3)** | `/api/airway`, `/api/airway-mask`, `/api/airway-clear` | Удалено (`06b70268ed`, `fbeddaf5d9`) | Осознанное продуктовое исключение |
| **Сравнение 3D / зубов (13)** | `/api/cmp3d`, `/api/cmp3d-start`, `/api/cmp3d-state`, `/api/cmp3d-stop`, `/api/cmp3d-s`, `/api/cmp3d-dist`, `/api/cmp3d-part`, `/api/cmp3d-level`, `/api/cmp3d-colour`, `/api/cmp3d-glance`, `/api/cmp-tooth`, `/api/cmp-refine`, `/api/cmp-update` | На клиенте: `cbctVolumeCompare.ts`, `cbctCompareEngine.ts` | Проверить паритет `cmp3d-glance` (быстрый обзор) и `cmp3d-stop` |
| **Цефалометрия / ТРГ (23)** | `/api/ceph-run`, `/api/ceph-load`, `/api/ceph-info`, `/api/ceph-set`, `/api/ceph-manual`, `/api/ceph-mode`, `/api/ceph-ok`, `/api/ceph-clear`, `/api/ceph-frame`, `/api/ceph-outline`, `/api/ceph-other`, `/api/ceph-others`, `/api/ceph-whatif`, `/api/ceph-ref-start`, `/api/ceph-ref-scope`, `/api/ceph-ref-info`, `/api/ceph-ref-compare`, `/api/ceph-ref-summary`, `/api/ceph-ref-finish`, `/api/ceph-ref-exit`, `/api/trg-image`, `/api/trg-frame`, `/api/trg-set`, `/api/trg-ticks` | На клиенте: `cephContourAutoAlign.ts`, `cephQualityAndWhatIf.ts`, `bilateralCephTableMath.ts`, `cbctTrgProjection.ts`, `trgImageCalibration.ts` | **Нет режима `ceph-ref-*`** (эталонная разметка врача для сравнения/калибровки авторасстановки, `P3`) |
| **Экспорт (6)** | `/api/pdf`, `/api/print`, `/api/stl`, `/api/nifti`, `/api/anon-export`, `/api/models-export` | Клиент: `runBoneStlExport`, `runNiftiVolumeExport`, `cbctReportHtmlTemplate.ts`; сервер: `?anonymize=true` только на одиночный файл (`studiesFileStreamHandler.ts:475`) | **`[У НАС БАГ/ДЫРА]` (P0/P1):** (1) кнопка `Файл → Копия КТ без имени` в `CbctHeaderBar.tsx:170-179` экспортирует `.nii`, а не обезличенный DICOM; (2) нет `/api/models-export` (пакет STL/OBJ/PLY) и пакетного ZIP-экспорта обезличенной КЛКТ |
| **Карта пациента, экосистема, диск, подпись (24)** | `/api/cards`, `/api/card-copy`, `/api/card-place`, `/api/patient-all`, `/api/patient-cts`, `/api/patient-edit`, `/api/bind`, `/api/match`, `/api/jump`, `/api/jumps`, `/api/marks`, `/api/referral`, `/api/to-card`, `/api/to-move`, `/api/to3d`, `/api/move-internal`, `/api/move-later`, `/api/base-connect`, `/api/base-set`, `/api/yadisk-connect`, `/api/disk-fetch`, `/api/sign`, `/api/sign/info` | `studiesBindingHandler.ts`, `studiesCrudHandler.ts`, `patientFioBindingEngine.ts`, `coldMediaRoutes.ts`, `surgicalGuideLabBridgeService.ts` (`radiology3dRoutes.ts:229`) | В DENTE карта уже единая (не нужен `card-copy`/`to-card`), но **`/api/referral`** (направление на КЛКТ с областью/параметрами, `0x1ab990`) — крутая B2B-фича (`P2`) |

*(Проверка схемы `server.pyd` JSON-ответов: `/api/save` пишет `.oxct` через `autosave_path` / `write_autosave` / `put_json` [`ct_work_save`]; `/api/prefs` читает/пишет `prefs.json` через `read_prefs`; `/api/anon-export` отдаёт русскую ошибку `«Без имени копируется только DICOM. Для NIfTI имени и так нет…»` (`0x1ab8d0`) и regex-детектор уже обезличенного имени `^(anon(ymous|ymized|im)?|unknown|no ?name|none|patient|n/?a|test|аноним|без имени)$` (`0x1adb70`); `/api/pdf` проверяет `PDF печатается только в окне программы` (`0x1b38e0`) и использует `to_pdf`. Полные JSON-поля запросов/ответов `/api/save`, `/api/prefs`, `/api/pdf`, `/api/stl`: **`[НЕ РАСКРЫТО В СТАТИКЕ]`**.)*

---

## 3. `core/anon.pyd` (124 416 Б) — Деанонимизация DICOM (152-ФЗ!)

### 3.1. Точный список всех 14 DICOM-тегов `anon.pyd` (Capstone `0xe920..0xec51`, `mbase = 0x1f3d0`)

Прямым разрешением `PyTuple_Pack(2, [mstate+off_g], [mstate+off_e])` с `mstate = 0x1f3d0` (подтверждено вызовом `0xda0c: lea rcx, [rip+0x119bd] -> 0x1f3d0; call 0xec60`) извлечены **все 14 точных пар** `(group, element)`:

| № | Тег `(G,E)` | Имя DICOM | `anon.pyd` | `dicomAnonymizer.ts` `[ФАЙЛ:СТРОКА]` | Статус |
|---:|---|---|---|---|---|
| 1 | `(0010,0010)` | `PatientName` | Перезапись (`ANONYMOUS` / `anonymous`) | `dicomAnonymizer.ts:517-525` (`ANONYMIZED`) | Паритет |
| 2 | `(0010,0020)` | `PatientID` | Перезапись (`unknown` / псевдоним) | `dicomAnonymizer.ts:526-539` (`SHA-256` `ANON-XXXXXXXX`) | `[МЫ ЛУЧШЕ]` (детерминированный псевдоним) |
| 3 | `(0010,0030)` | `PatientBirthDate` | Перезапись на **`19000101`** | `dicomAnonymizer.ts:540-550` (`19000101`) | Паритет |
| 4 | `(0010,1000)` | `OtherPatientIDs` | Зануление/очистка | `dicomAnonymizer.ts:105` (`BLANK_PHI_TAGS`) | Паритет |
| 5 | `(0010,1001)` | `OtherPatientNames` | Очистка | `dicomAnonymizer.ts:106` | Паритет |
| 6 | `(0010,1040)` | `PatientAddress` | Очистка | `dicomAnonymizer.ts:110` | Паритет |
| 7 | `(0010,2154)` | `PatientTelephoneNumbers` | Очистка | `dicomAnonymizer.ts:111` | Паритет |
| 8 | `(0008,0080)` | `InstitutionName` | Очистка | `dicomAnonymizer.ts:95,565-573` (подмена или пробелы) | Паритет |
| 9 | `(0008,0081)` | `InstitutionAddress` | Очистка | `dicomAnonymizer.ts:96` | Паритет |
| 10 | `(0008,0090)` | `ReferringPhysicianName` | Очистка | `dicomAnonymizer.ts:97` | Паритет |
| 11 | **`(0008,1048)`** | **`PhysiciansOfRecord`** | **Очистка (`0xeb9b`)** | **ОТСУТСТВУЕТ в `BLANK_PHI_TAGS` (`dicomAnonymizer.ts:93-116`)!** | **`[У НАС БАГ/ДЫРА]` (P0, 152-ФЗ!)** |
| 12 | `(0008,1050)` | `PerformingPhysicianName` | Очистка | `dicomAnonymizer.ts:99` | Паритет |
| 13 | `(0008,1070)` | `OperatorsName` | Очистка | `dicomAnonymizer.ts:101` | Паритет |
| 14 | `(0032,1032)` | `RequestingPhysician` | Очистка | `dicomAnonymizer.ts:114` | Паритет |

*(В `anon.pyd` строка `LONG_VR` и 11 добавлений `PySet_Add` при `0xe41a..0xe546` соответствуют `OB/OD/OF/OL/OV/OW/SQ/UC/UN/UR/UT`; в `dicomAnonymizer.ts:25-37` есть все 11 — точный паритет! Дополнительно в `anon.pyd` есть функция `_words` с regex `(?<![0-9.])...(?![0-9.])` для вычистки слов ФИО/инициалов из произвольных строковых значений — **у нас нет**! В `mstate` `anon.pyd` **отсутствуют** `(0028,0301)` `BurnedInAnnotation`, `(0008,0020)` `StudyDate`, `(0008,0030)` `StudyTime`, `(0020,0010)` `StudyID` — их нет ни в `anon.pyd`, ни в `BLANK_PHI_TAGS`!)*

### 3.2. Критические дыры DENTE по анонимизации (`dicomAnonymizer.ts` + UI/API)

1. **`[У НАС БАГ/ДЫРА]` (P0, 152-ФЗ):** пропуск `(0008,1048)` `PhysiciansOfRecord` в `BLANK_PHI_TAGS` (`dicomAnonymizer.ts:93-116`). Дополнительно проверить добавление `(0008,0030..0033)` времени при `maskDates: true`, `(0020,0010)` `StudyID`, `(0010,21B0)` `AdditionalPatientHistory`, `(0010,2297)` `ResponsiblePerson`, `(0008,1049)` `PhysiciansOfRecordIdentificationSequence` и проверку `(0028,0301)` `BurnedInAnnotation` (отмечать/предупреждать, если `YES`; в `radiologyDicomExporter.ts:329` он жёстко `"YES"`!).
2. **`[У НАС БАГ/ДЫРА]` (P0, 152-ФЗ):** `CbctHeaderBar.tsx:170-179` — кнопка **`«Копия КТ без имени»`** вызывает `runNiftiVolumeExport()` (отдаёт `.nii`), а не обезличенную копию DICOM-серии! В `server.pyd` честно разделено: `anon-export` — только DICOM, NIfTI — отдельно.
3. **`[У НАС БАГ/ДЫРА]` (P1, 152-ФЗ / 4 ГБ ОЗУ):** приватные теги `group % 2 === 1 && element >= 0x0100` (`dicomAnonymizer.ts:577-586`) чистятся **только при наличии `<Attribute`**, не-XML приватные теги (часто содержат ФИО/ID в бинарном/ASCII виде) не скрабятся и не сбрасываются. В `studiesFileStreamHandler.ts:476-482` анонимизация делает `readFile(resolved)` целиком в RAM и режет `> 32 МБ` (`413`) — нет потоковой обработки или пакетного ZIP-экспорта всей многосрезовой папки КЛКТ.
4. **Преимущество DENTE (`[МЫ ЛУЧШЕ]`):** `ISO_IR 192` UTF-8 без разрыва суррогатов, `Implicit VR LE` + `Explicit VR BE`, детерминированный `SHA-256` `ANON-XXXXXXXX`, сохранение `MediaStorageSOPInstanceUID === SOPInstanceUID`, fail-closed `DicomAnonymizerError`, `scrubPrivateXmlAttributesInPlace` для Instrumentarium/PaloDEx `(000D,1000)`, и обязательный 152-ФЗ аудит-лог экспорта в `studiesFileStreamHandler.ts:502-516`.

---

## 4. `exchange.pyd`, `pdfimg.pyd`, `mesh.pyd`, `meshio_min.pyd`

| Модуль / фича Oraxis | Ключевые факты из статики (`RVA` / строки / `fp64`) | DENTE SSOT `[ФАЙЛ:СТРОКА]` | Статус и разрыв |
|---|---|---|---|
| **`exchange.pyd`** (129 536 Б): пакет `.oxct` и `same_ct` | Функции `geometry`, `note_mesh`, `write_for_3d`, `oraxis3d_commands`, `launch_3d`, `read`, `same_ct`. `allclose(..., atol=0.001)` (`0x1b650`). Поля: `source`, `geometry`, `shape`, `voxel_to_patient`, `series_uid`, `info`, `meshes`, `doc`, `ct_dir`, `patient_dir`, `made` (`%Y-%m-%d %H:%M`). Запуск: `--ct=`, `--oxct=`, `--patient=`, `ORAXIS_DATA_DIR`, санитизация `<>:"/\|?*\n\r\t`, поиск `Oraxis 3D` в `ProgramFiles`/`LOCALAPPDATA`/`/Applications`. Архив ZIP внутри **не используется** — это JSON-файл `«<Пациент> — КТ для Oraxis 3D.oxct»` + папка `meshes` | `cbctSessionSidecar.ts:151-208` (`isSidecarGeometryCompatible`, `tol=1e-3`, `seriesUid` + `shapeIjk` + `matrixIjkToWorld4x4`); `pacsExternalViewerLaunch.ts` | Паритет проверки геометрии `[МЫ ЛУЧШЕ]` (плюс `organizationId` изоляция и `LRU<=30`). **Нет** `note_mesh` (реестр сопутствующих STL/PLY-сканов в сайдкаре) и экспорта `.dente-ct.json` с привязанной папкой сканов (`P3`) |
| **`pdfimg.pyd`** (131 584 Б): извлечение растров из PDF | Функции `is_pdf`, `_dict_at`, `_int`, `_scan`, `_png`, `_decode`, `pictures`, `picture`. Проверка пароля `trailer <<... /Encrypt` и `/Encrypt \d+ \d+ R`. Фильтры: `DCTDecode`, `JPXDecode`, **`FlateDecode` (с `/Predictor 10..15`, `zlib.decompress`, сборка PNG `IHDR`/`IDAT`/`IEND` + `crc32`, `I;16B`, `/SMask`, `/Decode [1 0]`, `/CalRGB` + `/N 3`, конверсия RGB→gray `0.299/0.587/0.114` при `0x1d338..0x1d348`)**. Упомянуты в regex (для честного отказа): `CCITTFaxDecode`, `LZWDecode`, `RunLengthDecode`, `JBIG2Decode`, `/DeviceCMYK`, `/Indexed`. `MIN_SIDE` + JPEG thumbnail `data:image/jpeg;base64,` | `pdfEmbeddedImageExtractor.ts:1-669`: **только `DCTDecode` и `JPXDecode`**, нет `FlateDecode`/predictor/`SMask`/`Decode [1 0]`/`I;16B`. И **0 вызовов в боевом UI/API** (только тест `oraxisRemainingAtoms.test.ts:12`!) | **`[У НАС БАГ/ДЫРА]` (P1):** (1) модуль-сирота, не подключён в загрузку PDF-отчётов рентген-центров; (2) PDF с `FlateDecode` (типичный вывод iText/Cairo/Word) отвергается как `unsupported_filter`. Перенести `FlateDecode` через `DecompressionStream("deflate")` (уже есть в `cbctNiftiIo.ts:154`!) |
| **`mesh.pyd`** (123 904 Б): изоповерхность и STL | Функции `_largest`, `iso`, `from_mask`, `stl_bytes`. Алгоритм: `gaussian_filter` → `skimage.measure.marching_cubes(..., step_size=..., allow_degenerate=...)` → `binary_dilation` → `_largest` (отбор главной компоненты) → опц. децимация `keep_ratio` / `smooth` (`fp64`: `0.02`, `0.1`, `0.4`, `0.5`, `0.6`, `0.8`, `1.0`, `2.0`). STL: 80-байтный заголовок `Oraxis CT` (`ljust(80)`), `<I` count, `<f4`/`<u2` | `cbctBoneMeshStl.ts:1-933`: Naive Surface Nets на битовой маске (экономия 87.5% RAM), 6-связный BFS, `keepLargestK` + `minComponentVoxels`, авто-`stride 1\|2\|3`, жёсткий `maxTriangles=200_000`, чистка ASCII-заголовка от ПДн, проверка `84 + 50*N` и `Number.isFinite` | `[МЫ ЛУЧШЕ]` (чище память, честный 152-ФЗ заголовок, гарантия водонепроницаемости). Нет **опционального сглаживания** (Taubin/Laplacian) и **упрощения сетки `keep_ratio`** (`P2`) |
| **`meshio_min.pyd`** (150 016 Б): парсер STL/PLY | Функции `_stl`, `_ply` (fan-триангуляция полигонов, `np.unique(..., return_inverse=...)`), `read`. Типы: `char/uchar/int8/uint8/short/ushort/int16/uint16/int/uint/int32/uint32/float/float32/double/float64`. Форматы: `solid`/`facet` ASCII STL, binary STL (`84 + 50*N`), PLY `ascii` и `binary_little_endian`. `fp64`: `1000.0` (проверка масштаба м↔мм? **`[НЕ РАСКРЫТО В СТАТИКЕ]`**). Сообщение: `«Файл скана повреждён или пустой. Выгрузите скан в STL или PLY ещё раз.»` | `cbctScanMeshLoader.ts:1-622`: STL Binary/ASCII + PLY ASCII/Binary LE, защита от `solid` в бинарном заголовке (`:137-143`), fan-триангуляция, лимит 500k треуг. / 1M вершин, дословное то же сообщение (`:24-25`) + `alignScanMeshToCt` (Horn ICP) | `[МЫ ЛУЧШЕ]` (плюс регистрация `scan_to_ct`). Мелочь: нет `dedup` вершин при чтении STL (увеличение RAM в ~3–6× на крупных сканах 3Shape/Medit) и эвристики масштаба `×1000` (метры → мм) |

---

## 5. `oxupdates.pyd`, `oxprograms.pyd`, `progress.pyd`, `files.pyd`, `res.pyd`

### 5.1. `oxupdates.pyd` (598 528 Б) vs `electron/updater/*` + `windowLifecycleAndUpdater.cjs`

| Аспект | Oraxis `oxupdates.pyd` (`RVA` / строки / `int`) | DENTE Electron SSOT `[ФАЙЛ:СТРОКА]` | Статус и вывод |
|---|---|---|---|
| Подпись релизов | **ОТСУТСТВУЕТ** (`ed25519`/`rsa`/`ecdsa`/`hmac`/`signature` = **0 хитов!**). Проверяет только **`sha256`** из JSON-ответа `https://functions.yandexcloud.net/d4e3mdoh51duo7ihluno` (`0x83338`), TLS **`VERIFY_X509_STRICT` + `certifi`** (`0x83500`, `0x86588`) | `manifestVerifier.cjs:71-147`: строгий **`Ed25519`** (`crypto.verify(null, ...)`), `versionSeq` anti-rollback, `quarantinedVersions`, потоковый `SHA-256` с `timingSafeEqual` | **`[МЫ ЛУЧШЕ]`** на порядок по безопасности цепочки поставок! |
| Докачка (`Range`) | В строках есть `.part`/`.tmp` и `range`, **НЕТ** `If-Range`, `Content-Range`, `Accept-Ranges`, `ETag`, `206`, `416` (`exact_funcs.txt`) | `windowLifecycleAndUpdater.cjs:723-895`: `HTTPS`-only, `Range 206`, `416` reset, `If-Range`/`ETag`/`Content-Range` валидация, сброс на byte 0, потоковая запись с backpressure, `SHA-256` + опц. `Ed25519` | **`[МЫ ЛУЧШЕ]`** |
| Откат / A-B слоты | `oxupdates.json`, `previous`, `rollback_dialog`, скачивание прошлой версии с сервера; `install_id`, `run_installer` | `abSlotManager.cjs:1-575` + `upgradeWatchdog.cjs:1-306`: физическое разделение `slot_a`/`slot_b` и `PGDATA`, `Quiet Upgrade Window`, pre-upgrade `.dt2`, 30с watchdog, авто-откат + карантин, ручной откат (`ipcHandlers.cjs:552-575`) | **`[МЫ ЛУЧШЕ]`** (работает даже без интернета!) |
| **Лимиты/тайминги/UX Oraxis** | • `52 428 800` (50 MiB, `0x21df6`), `1 048 576` (1 MiB)<br>• `2 592 000` (30 дней, `0x6c870`)<br>• **`Win32 1223` (`ERROR_CANCELLED`, `0x42e54`)** → сообщение «Windows не получил разрешение… значок мигает на панели задач»<br>• **`skip_version`** — не предлагать битую версию повторно до следующей<br>• **`_install_on_quit`** — тихая установка при закрытии<br>• **`disk_usage`** — проверка свободного места<br>• **Карточка opt-in телеметрии (`consent_dialog`)** («Что отправляется» / «Что не отправляется никогда», сервер в РФ)<br>• **`uninstall_dialog`** («Пациенты, снимки и настройки останутся на месте») | Нет `skip_version` в `windowLifecycleAndUpdater.cjs:200-235`; нет подсказки про UAC `1223`; нет `_install_on_quit` хука (только `quitAndInstall` сразу или при след. перезапуске); `checkDiskFreeSpaceGuard` есть (`zeroBrickFleetGuard.cjs:206-227`) | Стоит перенести **`skip_version`**, **`UAC 1223`** и **`install_on_quit`** (`P2`) |
| Ошибки TLS / часов ПК | `SSLCertVerificationError` → «Проверьте дату и время на компьютере и попробуйте ещё раз» (`0x82de0`) | В `windowLifecycleAndUpdater.cjs:225-235` отдаётся сырой `err.message`! | **`[У НАС БАГ/ДЫРА]`** (P2): человекочитаемый перевод `CERT_*`/системных часов в апдейтере |

### 5.2. `progress.pyd` — разоблачение мифа про ETA

- **Подтверждённый состав (`96 768 Б`, 196 ф-ций):** `Cancelled(Exception)`, `begin`, `end`, `_mine`, `step`, `quality`, `log`, `span(lo, hi)`, `cancel`, `state`, `_lock` (`threading.Lock`), `thread` (`get_ident`), `time`, поля `op`, `steps`, `frac`, `text`, `active`, `cancellable`, `cancelling`, `token`, `sec`, `report`.
- **Факт проверки `ETA`:** во всём бинаре всего **12 SSE2-инструкций** (`ucomisd`/`comisd`/`mulsd`/`addsd` над константами `-1.0` и `1.0` для клампа `frac ∈ [0, 1]` и проверки таймстампа). Строки `eta`/`ema` в `.rdata` встречаются **исключительно** внутри `metatype`/`__metaclass__` и `schemas-microsoft-com`. **Сглаженного расчёта ETA/EMA в `core/progress.pyd` НЕТ.**
- **Что реально стоит перенять:** чистую модель вложенных интервалов `span(lo, hi)` (пересчёт локального `0..1` в глобальную полосу без рывков между шагами!) + единый `token` отмены (`Cancelled`) + `sec` elapsed (`P2`).

### 5.3. `files.pyd`, `res.pyd`, `oxprograms.pyd`

- **`core/files.pyd` (99 328 Б):** `far` (`\\?\` / `\\?\UNC\` / `\\.\` для длинных путей Windows >260 симв.), `swap` (атомарная замена `.part` → целевой файл с повторами при `PermissionError`, `sleep(0.04)` = `0x162d8`), `put_bytes`, `put_json(ensure_ascii, indent)`, `get_json`, `free`, `writable`, `documents` (`SHGetKnownFolderPath` с GUID `FDD39AD0-238F-46AF-ADB4-6C85480369C7`), `locked` (`threading.RLock`). В DENTE `zeroBrickFleetGuard.cjs:79-125` (`writeBufferDurableSync` с `wx`, `fsyncSync`, `EBUSY/EPERM` retry) **`[МЫ ЛУЧШЕ]`** по устойчивости к отключению питания; **у нас нет** `\\?\UNC\` хелпера для длинных сетевых папок томографов (`P3`).
- **`core/res.pyd` (62 976 Б):** единственная функция `path(rel)` поверх `sys._MEIPASS` и `pathlib.Path.resolve()` для PyInstaller. В DENTE (Electron) не требуется.
- **`oxprograms.pyd` (230 400 Б):** локальный реестр `programs.json` (`OXPROGRAMS_FILE`, `OXPROGRAMS_NO_GUESS`, `.bak.json`, версии `^VERSION\s*=\s*['"]([\d.]+)`) и межпрограммный запуск (`ct`, `mri`, `condylo`, `3d`, `oxpatients`) с CLI-флагами `--patient=`, `--connect-base=`, `--connect-yadisk`, проверкой `/AppTranslocation/` на macOS и подсказками о недостающих программах. В моно-CRM DENTE не нужен, кроме шаблона человечных сообщений («в карте нет КТ», «программа закрылась при запуске»).

---

## 6. ТОП-10 самых жирных дыр/фич для порта в DENTE CRM (`обновлено 2026-12-29 19:41Z`, `HEAD = da0bf17d77`)

> **✅ Закрыто в `d48ea49c9b` (`Oraxis P0 Anon 152-ФЗ + W4b`, `26` ф., `+2955/-242`, `×2 pass`, `11/11 mut`):**
> - **Пп. 1–3 (`152-ФЗ` / `Range`):** добавлен `(0008,1048)` `PhysiciansOfRecord` (`dicomAnonymizer.ts:127`) + `SQ` + `(0028,0301)` `BurnedInAnnotation` (`:718`) + приватные теги; разделены `NIfTI` (`CbctHeaderBar.tsx:180`) и `Anon copy` DICOM (`:189-214`, `fetchAnonymizedStudyDicomApi`); потоковый `>32 MB` `Range 206/416` (`studiesFileStreamHandler.ts:540,590,636`).
> - **П. 4 (`pdfimg.pyd`):** `FlateDecode` с dual zip-bomb guard добавлен в `pdfEmbeddedImageExtractor.ts:10,47,286,935,949,1113`.
> - **П. 6 (`mesh.pyd`):** volume-preserving Taubin smoothing (`cbctBoneMeshStl.ts:48-52,724,885-892,1036`).
> - **П. 7 (`oxupdates.pyd`):** `skipVersion`, `installOnQuit`, `Win32 1223` (`ERROR_CANCELLED`), человекочитаемый перевод ошибок TLS/часов (`windowLifecycleAndUpdater.cjs:208-235,251-255,310-348,599-603`).
> - **П. 9 (`meshio_min.pyd`):** дедупликация вершин STL (`StlVertexDeduplicator`, `cbctScanMeshLoader.ts:173,285-389`).
> - **`W4b`:** ПК-док `WL` флайаут (`CbctLeftToolDock.tsx`, `625L`) + `volume={state.volume}` (`CbctMprImplantStudioModal.tsx:536..1085`).
> - **Открытые пункты из ТОП-10:** п. 5 (`CbctSessionSidecarV1` + `/api/prefs` в PG18), п. 8 (общая шина `span(lo, hi)`/`/api/stale`/`/api/referral`), п. 10 (упоминания «дыхательных путей» в `viewerToolState.ts:186,200`, `\\?\UNC\`, `CSP` в `corsAndSecurity.ts:225`).

| # | Приоритет | Что чинить / переносить | Доказательство `[ФАЙЛ:СТРОКА]` |
|---:|---|---|---|
| 1 | **P0 (152-ФЗ)** | Добавить `(0008,1048)` `PhysiciansOfRecord` (и опц. `(0008,0030..0033)`, `(0020,0010)`, `(0010,21B0)`) в `BLANK_PHI_TAGS`, плюс проверку `(0028,0301)` `BurnedInAnnotation` | `dicomAnonymizer.ts:93-116`, `radiologyDicomExporter.ts:329` |
| 2 | **P0 (152-ФЗ/UX)** | Исправить `Файл → Копия КТ без имени`: сейчас вызывает `runNiftiVolumeExport()` (`.nii`) вместо обезличенного DICOM; разделить пункты «Копия КТ без имени (DICOM)» и «Объём NIfTI» | `CbctHeaderBar.tsx:170-179` |
| 3 | **P1 (152-ФЗ/RAM)** | Заменить `readFile(resolved)` (>32 МБ → 413) в `studiesFileStreamHandler.ts:476-482` на потоковое/пофайловое обезличивание всей серии КЛКТ (вкл. вычистку не-XML приватных тегов и regex-маску слов ФИО `_words`) | `studiesFileStreamHandler.ts:476-482`, `dicomAnonymizer.ts:577-586` |
| 4 | **P1 (фича)** | Смонтировать `pdfEmbeddedImageExtractor.ts` в загрузку снимков из PDF и добавить **`FlateDecode`** (`/Predictor 10..15`, `/SMask`, `/Decode [1 0]`, `I;16B`, `RGB→Gray 0.299/0.587/0.114`) поверх `DecompressionStream("deflate")` | `pdfEmbeddedImageExtractor.ts:1-669` (0 UI-вызовов, только тест), `cbctNiftiIo.ts:154` |
| 5 | **P1 (данные)** | Подключить серверную синхронизацию `CbctSessionSidecarV1` + пользовательских пресетов (`/api/prefs`) в PG18 (сейчас только `localStorage`, теряются на другом ПК клиники) | `cbctViewerStateStorage.ts:7-10`, `useCbctStudioViewerPersistence.ts:1-346` |
| 6 | **P2 (3D-печать)** | Добавить в `cbctBoneMeshStl.ts` опциональное сглаживание (Laplacian/Taubin) и упрощение сетки (`keep_ratio`), плюс опциональный серверный/пакетный экспорт STL/PLY | `cbctBoneMeshStl.ts:1-933` |
| 7 | **P2 (UX апдейтера)** | Добавить в Electron updater: `skip_version`, перехват **`Win32 ERROR_CANCELLED (1223)`** с подсказкой про мигающий UAC, `install_on_quit`, и человекочитаемый перевод ошибок TLS/системных часов вместо сырого `err.message` | `windowLifecycleAndUpdater.cjs:200-235` |
| 8 | **P2 (UX КЛКТ)** | Ввести общую шину прогресса/отмены (`span(lo, hi)` + `AbortController` token + `sec` elapsed) и честное предупреждение `stale` (если исходные DICOM исчезли с диска) + `/api/referral` (направление на КЛКТ) | `imagingHelpers.ts:188`, `server.pyd` `/api/progress`, `/api/cancel`, `/api/stale`, `/api/referral` |
| 9 | **P2 (STL RAM)** | Добавить дедупликацию вершин при чтении STL (экономия ~3–6× RAM на крупных сканах) и проверку масштаба (метры → мм, если габарит `< 0.5`) в `cbctScanMeshLoader.ts` | `cbctScanMeshLoader.ts:160-240` |
| 10 | **P3 (гигиена)** | Убрать устаревшие упоминания «дыхательных путей» из описаний `area_roi`/`volume_roi`, добавить поддержку `\\?\UNC\` для длинных сетевых папок томографов и `note_mesh`-ссылки на сканы в `CbctSessionSidecarV1`; отдельно включить CSP-заголовки для не-HTML API ответов (`corsAndSecurity.ts:225`) | `viewerToolState.ts:186,200`, `corsAndSecurity.ts:225` |
