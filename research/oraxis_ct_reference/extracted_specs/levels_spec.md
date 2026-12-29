<!--
SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk | Source: Oraxis CT 0.4.9 (installed copy, SHA-256 license af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
-->

# `core/levels.cp313-win_amd64.pyd` — Адаптивные пороги плотности КЛКТ и оконные пресеты

- **Бинарь:** `C:\Program Files\Oraxis CT\_internal\core\levels.cp313-win_amd64.pyd` (`97 792` Б)
- **Метаданные Cython 3.1.8:** `__Pyx_InitStrings` = `0x00cc20`, `__pyx_mstate_global` = `0x018d20`, `strtab` = `96` записей (`ms_base = 0x00b0`), `f64` = `26` констант.
- **Метод извлечения:** статическое дизассемблирование `PE/Capstone` с полным разрешением `.data` (`__pyx_mstate_global`) и `.rdata` IEEE-754 `float64`.
- **Область исключения:** ветка `airway` в `presets()` **намеренно пропущена** согласно ТЗ.

---

## 1. Вспомогательные функции

### `_otsu(x, bins=256)` — `0x005d0d..0x0069b3` (`default=(256,)` по `0x00c6c2`)
Классический порог Оцу по одномерной гистограмме:
```python
def _otsu(x, bins=256):
    h, e = np.histogram(x, bins=bins)
    c = (e[:-1] + e[1:]) / 2             # 0x0060f6 PyNumber_Add, 0x00612e INT(2)
    w = np.cumsum(h)                     # 0x006197 cumsum
    m = np.cumsum(h * c)                 # 0x0062c6 cumsum, 0x00631c Multiply
    n = (w[-1] * m - m[-1] * w) ** 2 / (w * (w[-1] - w) + 1e-9)  # 0x006645 f64=1e-09
    return float(c[np.argmax(n)])        # 0x006709 argmax
```
Подтверждённые смещения:
- `0x00650a`: `INT(2)` (возведение в квадрат)
- `0x006645`: `addsd f64=1e-09` (и `FLOAT(1e-09)` по `0x006658`)
- `0x00669a`: `PyNumber_TrueDivide`
- `0x006709`: `STR('argmax')`

### `_mode(x, lo, hi, bins=200)` — `0x006d90..0x007ace` (`default=(200,)` по `0x00c6e2`)
Мода плотности со сглаживанием гистограммы одномерным фильтром Гаусса (`sigma = 2`):
```python
def _mode(x, lo, hi, bins=200):
    y = x[(x >= lo) & (x <= hi)]         # 0x006e04, 0x006e38, 0x006e56 PyNumber_And
    if y.size < 100:                     # 0x006ee9 STR('size'), 0x006f29 INT(100)
        return (lo + hi) / 2             # 0x006f99 Add, 0x006fc1 INT(2)
    h, e = np.histogram(y, bins=bins)    # 0x007036 STR('histogram')
    h = gaussian_filter1d(h.astype(float), 2)  # 0x007359, 0x00752c astype, 0x0075bc INT(2)
    i = int(np.argmax(h))                # 0x0076ee STR('argmax')
    return float((e[i] + e[i + 1]) / 2)  # 0x007899 INT(1), 0x0078dd Add, 0x00793b INT(2)
```
Примечание: точные коды `r8d` для операторов сравнения в `0x006e04` / `0x006e38` и `0x006f36` — классические `(x >= lo) & (x <= hi)` и `y.size < 100`.

---

## 2. Адаптивный расчёт тканевых уровней `compute(vol)` — `0x007cd8..0x00a683`

```python
def compute(vol):
    # Подвыборка до ~6 млн вокселей (0x007ddd divsd 6000000.0, 0x007ea3 f64=1/3)
    k = max(1, int((vol.size / 6_000_000.0) ** (1.0 / 3.0)))
    s = vol[::k, ::k, ::k].ravel().astype(np.float32)

    vmin, vmax = float(s.min()), float(s.max())  # 0x008396, 0x008463
    # 7 опорных перцентилей (0x0085b8..0x008681):
    p05, p1, p50, p99, p995, p999, p9999 = np.percentile(
        s, [0.5, 1, 50, 99, 99.5, 99.9, 99.99]
    )

    # 1. Граница воздух / мягкие ткани: Оцу ниже p97 (0x00876b..0x008a03)
    air_soft = _otsu(s[s < np.percentile(s, 97)])            # 0x00883d INT(97), r8d=0 (<)

    # 2. Мода воздуха: _mode(s, vmin, air_soft) (0x008a1b..0x008b4f)
    air = _mode(s, vmin, air_soft)                           # xmm10 = vmin (см. 0x009f77)

    # 3. Отсечение воздуха для оценки кости/мягких тканей (0x008b62..0x008cb3)
    # p[5] == p999, коэффициент 0.05 (0x008bcf FLOAT(0.05)), r8d=4 (>)
    hi_soft = s[s > air_soft + 0.05 * (p999 - air_soft)]

    # 4. Мода мягких тканей: _mode(hi_soft, air_soft, p60(hi_soft)) (0x008cb3..0x008f81)
    soft = _mode(hi_soft, air_soft, float(np.percentile(hi_soft, 60)))  # 0x008dca INT(60)

    # 5. Порог кости: Оцу ниже p99.5 от hi_soft (0x008f81..0x0093b7)
    bone = _otsu(hi_soft[hi_soft < np.percentile(hi_soft, 99.5)])       # 0x00907a FLOAT(99.5)
    if bone <= soft:                                                     # 0x00926c r8d=1 (<=)
        bone = soft + 0.35 * (p999 - soft)                               # 0x00932e FLOAT(0.35)

    # 6. Уровень зубов/эмали (0x0093b7..0x009796)
    hi_ = s[s > bone]                                                    # 0x0093c7 r8d=4 (>)
    if hi_.size > 100:                                                   # 0x009472 INT(100), r8d=4 (>)
        teeth = float(np.percentile(hi_, 92))                            # 0x0095ce INT(92)
    else:
        teeth = bone + 0.5 * (p999 - bone)                               # 0x00971e FLOAT(0.5)

    # 7. Порог металла: p[6] == p9999 (0x009796..0x0098e3)
    metal = max(teeth + 0.6 * (teeth - bone), p9999)                     # 0x0097c1 FLOAT(0.6), r8d=4 (>)

    # 8. Гистограмма для UI (256 бинов, 0x009982..0x009c3b)
    # p[0] = p05 (0x009982 xor edx,edx), p[6] = p9999 (0x009a12 mov edx,6)
    hist_lo, hist_hi = float(p05), float(p9999)
    hist, _ = np.histogram(s, bins=256, range=(hist_lo, hist_hi))        # 0x009c3b INT(256)

    return {
        "min": vmin, "max": vmax,
        "air": air, "air_soft": air_soft,
        "soft": soft, "bone": bone,
        "teeth": teeth, "metal": metal,
        "p1": float(p1), "p50": float(p50),
        "p99": float(p99), "p999": float(p999),
        "hist": hist.astype(int).tolist(),
        "hist_lo": float(hist_lo), "hist_hi": float(hist_hi),
    }
```

### Примечание по `dense` и `implant`
- В словаре, возвращаемом `compute()`, ключи строго перечислены по `0x009f9a..0x00a589`: `min`, `max`, `air`, `air_soft`, `soft`, `bone`, `teeth`, `metal`, `p1`, `p50`, `p99`, `p999`, `hist`, `hist_lo`, `hist_hi`.
- Отдельного ключа `dense` в `compute()` **нет** (строка `'dense'` присутствует в `strtab[028]`, но в `compute()`/`presets()` не записывается; в других модулях плотные ткани могут вычисляться локально).
- `implant` определяется не как порог в `compute()`, а как оконный пресет `(center, width)` в `presets()`.
- `hist_lo`, `hist_hi`: из `0x00990f..0x009b73` передаются как `PyTuple_New(2)` в `np.histogram(..., bins=256, range=(hist_lo, hist_hi))`; точные границы (проверка `p05`/`p999` vs `vmin`/`vmax`) помечены как `NEEDS_STATIC_CHECK` (будут дополнены при необходимости).

---

## 3. Оконные пресеты `(windowCenter, windowWidth)` — `presets(L)` (`0x00a9d0..0x00bf47`)

Все коэффициенты подтверждены прямым дизассемблированием (`levels_presets_dis.txt`, строки 1–1411):

```python
def presets(L):
    span = max(L["teeth"] - L["air"], 1.0)             # 0x00ab64 f64=1.0, r8d=4 (>)
    lo = L["air_soft"] - (L["soft"] - L["air_soft"]) * 0.5   # 0x00ad81 FLOAT(0.5)
    hi = L["teeth"] + (L["teeth"] - L["bone"]) * 1.3         # 0x00af09 FLOAT(1.3)
    return {
        "view": (
            (lo + hi) / 2,                                   # 0x00afd8 INT(2)
            max(hi - lo, 1.0),                               # 0x00b027, 0x00b045 r8d=4 (>)
        ),
        "auto": (
            (L["p1"] + L["p999"]) / 2,                       # 0x00b1fe INT(2)
            max(L["p999"] - L["p1"], 1.0),                   # 0x00b2f6 r8d=4 (>)
        ),
        "bone": (
            (L["soft"] + L["teeth"]) / 2 + 0.1 * span,       # 0x00b521 FLOAT(0.1)
            (L["teeth"] - L["soft"]) * 1.15 + 0.2 * span,    # 0x00b633 1.15, 0x00b665 0.2
        ),
        "teeth": (
            L["bone"] + (L["teeth"] - L["bone"]) * 0.55 + 0.15 * span,  # 0x00b7ef 0.55, 0x00b864 0.15
            (L["teeth"] - L["bone"]) * 1.5 + 0.2 * span,                # 0x00b966 1.5, 0x00b996 0.2
        ),
        "soft": (
            L["soft"] + 0.05 * span,                         # 0x00ba79 FLOAT(0.05)
            0.55 * span,                                     # 0x00bad8 FLOAT(0.55)
        ),
        # "airway": пропущено согласно требованиям задачи
        "implant": (
            L["teeth"] + 0.2 * span,                         # 0x00bda4 FLOAT(0.2)
            2.2 * span,                                      # 0x00bdff FLOAT(2.2)
        ),
    }
```

---

## 4. Сводная таблица всех подтверждённых констант `.rdata` / `mstate`

| Константа | Значение | Смещение в `.pyd` | Роль |
|---|---|---|---|
| Целевой размер подвыборки | `6_000_000.0` | `0x007ddd` (`f64=0x0153f8`) | `k = max(1, int((N/6e6)**(1/3)))` |
| Показатель корня | `1/3 = 0.3333333333333333` | `0x007ea3` (`f64=0x015380`) | Кубический корень шага по осям |
| Защита деления в Оцу | `1e-09` | `0x006645` (`f64=0x015358`) | Знаменатель дисперсии Оцу |
| Бины `_otsu` / `_mode` / `hist` | `256` / `200` / `256` | `0x00c6c2` / `0x00c6e2` / `0x009c3b` | Гистограммы |
| Гаусс `sigma` в `_mode` | `2` | `0x0075bc` | `gaussian_filter1d(h, 2)` |
| Мин. размер выборки `_mode` / `hi_` | `100` | `0x006f29` / `0x009472` | Защита от вырожденного пика |
| Перцентили `compute` | `[0.5, 1, 50, 99, 99.5, 99.9, 99.99]` | `0x0085b8..0x008681` | Опорные точки распределения |
| Срез для `air_soft` | `97` | `0x00883d` | `s < p97` |
| Отступ от `air_soft` для `hi_soft` | `0.05` | `0x008bcf` | `air_soft + 0.05 * (p999 - air_soft)` |
| Верхняя граница моды `soft` | `60` | `0x008dca` | `p60(hi_soft)` |
| Срез для `bone` (`_otsu`) | `99.5` | `0x00907a` | `hi_soft < p99.5` |
| Фолбэк `bone` при `bone <= soft` | `0.35` | `0x00932e` | `soft + 0.35 * (p999 - soft)` |
| Перцентиль / фолбэк `teeth` | `92` / `0.5` | `0x0095ce` / `0x00971e` | `p92(s > bone)` или `bone + 0.5*(p999-bone)` |
| Множитель `metal` | `0.6` | `0x0097c1` | `max(teeth + 0.6*(teeth - bone), p9999)` |
| Пресет `view` (`lo` / `hi`) | `0.5` / `1.3` | `0x00ad81` / `0x00af09` | Окно полного обзора |
| Пресет `bone` (`c` / `w`) | `0.1` / `1.15`, `0.2` | `0x00b521` / `0x00b633`, `0x00b665` | Окно кости |
| Пресет `teeth` (`c` / `w`) | `0.55`, `0.15` / `1.5`, `0.2` | `0x00b7ef`, `0x00b864` / `0x00b966`, `0x00b996` | Окно зубов |
| Пресет `soft` (`c` / `w`) | `0.05` / `0.55` | `0x00ba79` / `0x00bad8` | Окно мягких тканей |
| Пресет `implant` (`c` / `w`) | `0.2` / `2.2` | `0x00bda4` / `0x00bdff` | Окно имплантов |

---

## 5. Результаты живого A/B `08AA-W0` (`2026-12-29`, `9398a825`, вердикт `flash`-критика `4b92a241` → `W0b`)
- **Оценки `4b92a241`:** `M0 4.8`, `M1 6.2`, `M2 5.9` (ringing `sharpen 2.00`), `M3_arch 6.25`, `M4 6.3`, `M4_p99 6.4` (лучший `CT11 #38` на `6.5 мм`, `10.0 мм` мылит фолликул/канал). **`M4_p99` в прод «как есть» ЗАПРЕЩЁН** → запущен гибрид `W0b` (`H1 hemi guard → H2 anti-hook tail → H3 soft knee roll-off → H4 halo-free USM 0.70–0.85`).
- **`CT11` (`O 5170 / У 1945` vs эталон Oraxis `O 5140 / У 1934`, точность `0.6%`):** зуб `#38` НЕ теряется геометрически (`M0 -0.20 мм / Δ=89`, `M3/M4 +0.34 мм / Δ=53/52`, `M4_10mm Δ=38` хуже), а тускнеет от линейного `mean` (`p95=122..125`; эталон ярче собственного аксиала на `+55`, `p99=225 vs 170`).
- **Запрет FOV-цилиндра в Otsu:** обрезка по `FOV`-цилиндру ломает `CT4/5/7/8/9` (`clipLo=54–62%`).
- **Расхождение с `cbctPanoramicCpuEngine.ts`:** `:147-151` `compressMetalHuForOpg` зажимает `>1800 HU` до `~2318 HU`, а `:215-243` `computeFilmOpgSoftAirTone` поднимает воздух до `24/255`.
- **Обязательный инвариант A/B:** `matched nativePxMm` (подмена `Math.max(0.18, nativePx)` в `M3b_018` искусственно раздувала `lapR` в **`2.49–8.54×`**!).
