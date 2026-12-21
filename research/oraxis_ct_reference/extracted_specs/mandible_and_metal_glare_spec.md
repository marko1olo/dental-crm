<!--
SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk | Source: Oraxis CT 0.4.9 (installed copy, SHA-256 license af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
-->

# `core/mandible.pyd` + `core/teethaxes.pyd` — Отделение нижней челюсти, металл, засветка (glare) и min-cut (`dinic`)

- **Бинари (read-only, Cython 3.1.8, Python 3.13 ABI):**
  - `core/mandible.cp313-win_amd64.pyd` (`290 816` Б, `init=0x030620`, `mstate=0x047290`, `strtab=392`)
  - `core/teethaxes.cp313-win_amd64.pyd` (`1 326 592` Б, `init=0x10e5b0`, `mstate=0x141fd0`, `strtab=744`)

---

## 1. `core/mandible.cp313-win_amd64.pyd`

### 1.1. `_occlusal(G, ref_i, W)` (`0x0059f0..0x0094a4`)
Находит окклюзионную поверхность разделения между верхней и нижней челюстью:
- Клиппирование и выборка вдоль оси с `np.take_along_axis` / `np.cumsum`.
- Пороговые коэффициенты веса: **`1.6`** (`r8d=4`, `>` по `0x0066d3`) и **`0.85`** (`r8d=0`, `<` по `0x006708`).
- `np.argmin` / `np.argmax` по маске, `np.inf` для запрещённых ячеек.
- Морфология и сглаживание:
  - `ndimage.binary_closing(..., iterations=3)` (`0x008594`, `0x0086c2`).
  - `ndimage.gaussian_filter(..., sigma=4.0)` дважды (`0x00880c`, `0x0089a3`).
  - Финальное нормирование (защита `maximum(..., 0.001)`, `1e-06` по `0x008db6`, `0x008ebd`) и `gaussian_filter(..., 1.0)` (`0x00927d`).

### 1.2. `_teeth(V, Mk, A_, S_, skin, bone, pts)` (`0x0094b0..0x00e3da`)
Сегментация зубного ряда через `skimage.segmentation.watershed` (`0x009981..0x0099cd`):
- Ориентиры `UIT` / `LIT`: окно `np.clip(..., -0.5, 0.5)` (`0x00a727`, `0x00a74b`), минимальное разделение **`10`** (`0x00a566`), границы `30` (`0x00af16`, `0x00b370`), фолбэк-сдвиги `5.0` / `7.0` (`0x00aa6b`, `0x00aa75`).
- Вызов `_occlusal` (`0x00bc7c`), дилатация затравки:
  - `binary_dilation(..., iterations=3)` (`0x00c508`), порог `> 10.0` (`0x00c3b7`).
  - Пороги расстояния/контраста: `< 3.0` (`0x00c794`), `> 1.1` (`0x00c7f2`), `binary_dilation(..., iterations=4)` (`0x00c92f`).
  - Экспоненциальный вес штрафа: `> 3.0` (`0x00cc9d`), `> 12.0` (`0x00ce2a`), `np.exp(-0.5 * ...)` (`0x00d0d0`, `0x00d177`), константа **`4.0`** (`0x00d271`).
- Финальная чистка маски: `binary_opening(..., iterations=1)` (`0x00d4de`, `0x00d5fc`) -> `ndimage.label` -> `np.isin` -> `binary_fill_holes` (`0x00e087`).

### 1.3. `_fill_narrow(sl, r=10)` (`0x00e3e0..0x00f792`)
- Дефолт радиуса: **`r = 10`** (`0x00e4c6`, `0x00e613`).
- Заливает узкие внутренние полости в 2D/3D срезах:
  1. `holes = ndimage.binary_fill_holes(sl) & ~sl` (`0x00e736..0x00e88c`).
  2. Если `holes.any()`: `lab, n = ndimage.label(holes)` (`0x00e9b0`).
  3. Вычисляет `edt = ndimage.distance_transform_edt(holes)` (`0x00ed36`) и `ndimage.maximum(edt, lab, np.arange(1, n + 1))` (`0x00ecb8..0x00ef4f`).
  4. Оставляет только компоненты с макс. радиусом `<= r` (или `< r`, `r8d=ebx` по `0x00f35b`) и добавляет их обратно в маску (`sl | narrow`, `0x00f5ee`).

### 1.4. `_heads(k, S_)` (`0x00f810..0x01039c`)
- Порог размера зоны мыщелковых головок: **`> 25`** (`0x00fd7d INT(25)`, `0x00fdb2 r8d=4`).
- `ndimage.binary_closing(..., structure=generate_binary_structure(...), iterations=6)` (`0x00fe5c..0x00fff6`).
- `binary_fill_holes` (`0x01010b`) и объединение `|`.

### 1.5. `split(V, L_, A_, S_, bone, pts, skin=None)` (`0x011620..0x014116`)
- Ключевые точки: `Me`, `Pog`, `UIT`, `LIT` (`0x0121a4..0x01220c`).
- Опорный перцентиль: **`30`** (`0x012576`).
- Вызов `cephrules.mandible(..., po_s=..., teeth_thr=3.5)` (`0x012960 FLOAT(3.5)`).
- При неудаче отделения: `«Нижняя челюсть не отделилась от черепа (сомкнутые зубы, металл)...»` (`0x012b61`).
- Постобработка: `binary_fill_holes` (`0x012c2e`) → `binary_closing(..., iterations=2)` (`0x012cbb`, `0x012da4`) → `_teeth` (`0x01303b`) → `_fill_narrow` по осям (`moveaxis`, `0x013202..0x01356b`) → `_heads` (`0x013a48`) → `binary_dilation(..., iterations=1)` (`0x013bc5`, `0x013cd6`).

### 1.6. `separate(ct, c)` (`0x014120..0x01a0f4`) и формат хранения
- Строит сетку `ceph.grid`, `frame`, `cr.frame_volume`, вызывает `levels`, `ceph.frame_pts`, `split`.
- Минимальный bbox-отступ: `16` (`0x017802`, `0x017816`), `14` (`0x018118`, `0x018128`); порог малой области (обрезана краем КТ): **`200`** (`0x0198af INT(200)` → `«Челюсть обрезана краем КТ (малое поле).»`).
- **Формат упаковки:** `"oraxis-ct-mandible-1"` (`0x024f37`), битовая маска: `np.packbits(a.ravel().astype(np.uint8))` → `zlib.compress(..., 6)` (`0x023100`) → `base64.b64encode`.
- **`surfaces(ct, rec, threshold, step=2, smooth=0.6)`** (`0x0298a0..0x029c1c`): `skimage.measure.marching_cubes`, дилатация маски (`iterations=1` для челюсти, `iterations=2` для черепа без челюсти).
- **`_bone` / `_piece` / `edit`** (`0x01a130..0x021bf9`): `radius=4.0` мм (`0x01decf`), пороги `0.45`, `0.6`, `0.7`, `0.8`, `0.9`, `9.0`, `25.0`, `2.25`, `np.percentile(..., 99.5)`, `np.geomspace` (`0.95..0.97`, `48` шагов), мин. компонента `40` вокселей (`0x01c258`).

---

## 2. `core/teethaxes.cp313-win_amd64.pyd`

### 2.1. Константы модуля (`0x106421..0x109a77`)

| Константа | Значение | Смещение | Контекст |
|---|---|---|---|
| `METAL` | `2.2` | `0x106421..0x10642a` | Порог яркости металла (множитель над `dentine`/`bone`) |
| `GLARE` | `0.76` (соседняя `1.15` — уточнить имя: `NEEDS_DYNAMIC_TRACE`) | `0x106453..0x1064ba` | Засветка/артефакты от металла |
| `HAZE` / `BRACKET` | `0.6` (`BRACKET`), `HAZE` (см. `0x109956..0x1099be`) | `0x1099be..0x109a17` | Артефактная дымка / брекеты |
| `HALO` | `1.8` | `0x109a32..0x109a47` | Ореол вокруг металла |
| `DRAW` | `1.5` | `0x109a62..0x109a77` | Порог отрисовки |
| `CUT` | `HH` с границами `1.0..14.0` | `0x107240..0x107494` | Диапазон высоты для разрезов |
| `CH` / `AT7` | `7.0` / `-1.5..21.0` | `0x107508..0x107914` | Окно поиска дуги/высоты |

### 2.2. `metal_parts(u, r, tall)` (`0x02ce40..0x02f2a0`)
- Дефолтные пороги в сигнатуре: **`1.7`** и **`5.2`** (`0x02cf4c`, `0x02cf6b`, `0x02d0d2`, `0x02d0ed`).
- Границы окна/шага: `min=6` (`0x02d63c`), `max=7` (`0x02d7f3`), множитель `METAL` (`2.2`, `0x02d9e2`).
- Пайплайн:
  1. Проверка `any()`; при наличии металла — `ndimage.distance_transform_edt` (`0x02ded0`, `0x02e153`) в координатах `H` с порогом **`1.5`** (`0x02e30a f64=1.5`).
  2. `ndimage.binary_dilation` (`0x02e56c`) и `ndimage.binary_opening` (`0x02e82a`) со структурным элементом `np.ones((3,3,3) / ...)` (`0x02ea91..0x02eabc`).
  3. Финальная `binary_dilation(..., iterations=2, mask=...)` (`0x02ed77..0x02ee69`).

### 2.3. `metal_glare(m, k=4)` (`0x02f2a0..0x0302ae`)
- Дефолт параметра **`k = 4`** (`0x02f386`, `0x02f4d3`).
- Приведение к `np.float32` (`0x02fc70`), усреднение (`mean`).
- Анизотропное сглаживание `ndimage.gaussian_filter(..., sigma=(2.0, 9.0, 9.0), mode="constant")` (`0x02fdba..0x030173`, `f64=2.0`, `f64=9.0`, `f64=9.0` по `H`).

### 2.4. `own_metal(g, X)` и `glare_at(g, X)` (`0x05c1b0..0x05dd00`)
- **`own_metal`**: округление координат `np.rint`, `int32`, `np.clip` по границам `thick` (индексация локального массива толщины металла).
- **`glare_at`**: выборка `ndimage.map_coordinates(glare, ..., order=1, mode="constant")` (`0x05d4c6..0x05d899`) с масштабированием/сдвигом `0.375` (`0x05d442 f64=0.375`) и множителем `GLARE` (`0x05da95`).

### 2.5. `cut_surface(C, lam, W, back, ring, scale=100)` — `dinic` min-cut (`0x00afb0..0x00f9f7`)
- Дефолт масштаба весов в целые ёмкости графа: **`scale = 100`** (`0x00b169`, `0x00b353`).
- Защита/верхняя граница конечных дуг: **`16_777_216`** (`2^24`, `0x00c133`); бесконечная ёмкость жёстких ограничений (source/sink/back): **`268_435_456`** (`2^28`, `0x00d38c`).
- Сборка ориентированного графа `scipy.sparse.csr_matrix` (`0x00e88e`) с `np.diff`, `np.roll(..., -1)`, полусуммой `0.5` (`0x00deaf`).
- Поиск минимального разреза:
  - `scipy.sparse.csgraph.maximum_flow(..., method="dinic")` (`0x00ee9f..0x00ef5a`).
  - `flow.eliminate_zeros()` (`0x00f08b`).
  - Выделение разреза через `breadth_first_order(..., directed=True, return_predecessors=...)` (`0x00f275..0x00f349`).
