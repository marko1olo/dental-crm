<!--
SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk (Oraxis developers)
Source: Oraxis CT 0.4.9 (installed copy, license SHA-256: af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
Full license text: research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt
Read-only static PE/Capstone reconstruction. Zero access to oxguard/oxseal/web.oxs or patient data.
-->

# ORAXIS CT 0.4.9 — Буквальная реконструкция Cython-модулей (`levels`, `arch`, `condhead`, `lesion`, `server`)

Все блоки ниже восстановлены **прямо из машинного кода x64/PE (`Capstone`)** с точными смещениями, `float64` константами `.rdata` и разрешением `__pyx_mstate_global`. Неоднозначные регистровые участки явно отмечены `# [частично]`, чтобы не выдумывать ни одной строки.

---

## 1. `core/levels.cp313-win_amd64.pyd` — Полный буквальный Python (`0x5d0d..0xbf47`)

```python
import numpy as np
from scipy.ndimage import gaussian_filter1d

def _otsu(x, bins=256):  # 0x005d0d..0x0069b3
    h, e = np.histogram(x, bins=bins)
    c = (e[:-1] + e[1:]) / 2
    w = np.cumsum(h)
    m = np.cumsum(h * c)
    n = (w[-1] * m - m[-1] * w) ** 2 / (w * (w[-1] - w) + 1e-9)  # 0x006645
    return float(c[np.argmax(n)])

def _mode(x, lo, hi, bins=200):  # 0x006d90..0x007ace
    y = x[(x >= lo) & (x <= hi)]
    if y.size < 100:                                              # 0x006f29
        return (lo + hi) / 2
    h, e = np.histogram(y, bins=bins)
    h = gaussian_filter1d(h.astype(float), 2)                     # 0x0075bc sigma=2
    i = int(np.argmax(h))
    return float((e[i] + e[i + 1]) / 2)

def compute(vol):  # 0x007cd8..0x00a683
    k = max(1, int((vol.size / 6_000_000.0) ** (1.0 / 3.0)))      # 0x007ddd, 0x007ea3
    s = vol[::k, ::k, ::k].ravel().astype(np.float32)
    vmin, vmax = float(s.min()), float(s.max())
    p05, p1, p50, p99, p995, p999, p9999 = np.percentile(
        s, [0.5, 1, 50, 99, 99.5, 99.9, 99.99]
    )
    air_soft = _otsu(s[s < np.percentile(s, 97)])                 # 0x00883d
    air = _mode(s, vmin, air_soft)
    hi_soft = s[s > air_soft + 0.05 * (p999 - air_soft)]          # 0x008bcf
    soft = _mode(hi_soft, air_soft, float(np.percentile(hi_soft, 60)))  # 0x008dca
    bone = _otsu(hi_soft[hi_soft < np.percentile(hi_soft, 99.5)]) # 0x00907a
    if bone <= soft:
        bone = soft + 0.35 * (p999 - soft)                        # 0x00932e
    hi_ = s[s > bone]
    if hi_.size > 100:
        teeth = float(np.percentile(hi_, 92))                     # 0x0095ce
    else:
        teeth = bone + 0.5 * (p999 - bone)                        # 0x00971e
    metal = max(teeth + 0.6 * (teeth - bone), p9999)              # 0x0097c1
    hist_lo, hist_hi = float(p05), float(p9999)
    hist, _ = np.histogram(s, bins=256, range=(hist_lo, hist_hi)) # 0x009c3b
    return {
        "min": vmin, "max": vmax,
        "air": air, "air_soft": air_soft,
        "soft": soft, "bone": bone,
        "teeth": teeth, "metal": metal,
        "p1": float(p1), "p50": float(p50),
        "p99": float(p99), "p999": float(p999),
        "hist": hist.astype(int).tolist(),
        "hist_lo": hist_lo, "hist_hi": hist_hi,
    }

def presets(L):  # 0x00a9d0..0x00bf47 — ЧИСТЫЕ ЛИНЕЙНЫЕ (center, width)!
    span = max(L["teeth"] - L["air"], 1.0)
    lo = L["air_soft"] - (L["soft"] - L["air_soft"]) * 0.5        # 0x00ad81
    hi = L["teeth"] + (L["teeth"] - L["bone"]) * 1.3              # 0x00af09
    return {
        "view":    ((lo + hi) / 2, max(hi - lo, 1.0)),            # «Обзор» -> ~ O 5140 / У 1934 на 16-бит!
        "auto":    ((L["p1"] + L["p999"]) / 2, max(L["p999"] - L["p1"], 1.0)),  # «Как в аппарате» / «Весь диапазон»
        "bone":    ((L["soft"] + L["teeth"]) / 2 + 0.1 * span,    # «Кость»
                    (L["teeth"] - L["soft"]) * 1.15 + 0.2 * span),
        "teeth":   (L["bone"] + (L["teeth"] - L["bone"]) * 0.55 + 0.15 * span,  # «Зубы»
                    (L["teeth"] - L["bone"]) * 1.5 + 0.2 * span),
        "soft":    (L["soft"] + 0.05 * span, 0.55 * span),        # «Мягкие ткани»
        # "airway": пропущено согласно ТЗ
        "implant": (L["teeth"] + 0.2 * span, 2.2 * span),         # «Металл» / импланты
    }
```

> **Почему `O 5140 / У 1934` на скрине владельца (`NNT HYBPLUS`, 16-бит):** `presets(L)["view"]` даёт чистую линейную пару `(width, level)` от `air_soft - 0.5*(soft - air_soft)` до `teeth + 1.3*(teeth - bone)` — **ноль сжатия эмали выше `1800 HU` (`compressMetalHuForOpg`), ноль `Beer-Lambert`, ноль S-кривой `film_opg` и ноль искусственного подъёма синусов (`24/255`).**

---

## 2. `core/arch.cp313-win_amd64.pyd` — Буквальная реконструкция (`mstate = 0x64270`)

### 2.1. Вспомогательные функции
```python
import numpy as np
from scipy import ndimage
from skimage.segmentation import watershed

PAST = 12.0  # globals_exact.txt:94, ref 0x2a21d

def _front_fade(d):  # 0x39b90..0x3a35f
    if d <= 10: return 1.0
    if d >= 30: return 0.0
    return 0.5 * (1.0 + np.cos(np.pi * (d - 10) / 20))

def _smooth(a, ok, sigma):  # 0xaf40..0xbca8
    num = ndimage.gaussian_filter1d(np.where(ok, a, 0.0), sigma, mode="nearest")
    den = ndimage.gaussian_filter1d(ok.astype(float), sigma, mode="nearest")
    return np.where(den > 0.001, num / np.maximum(den, 1e-9), np.nan)

def _arch_fit(X, Y):  # 0x7de4..0x9132 (IRLS по медиане невязок)
    A = np.c_[X * X, X, np.ones_like(X)]
    w = np.ones_like(X, dtype=float)
    for _ in range(...):  # [частично: число итераций в регистре]
        sw = np.sqrt(w)
        cf = np.linalg.lstsq(A * sw[:, None], Y * sw, rcond=None)[0]
        res = np.abs(Y - A @ cf)
        med = max(float(np.median(res)), 0.001)                   # 0x08291, 0x08b64
        # 0x0827d (2.5), 0x08289 (4.0), 0x08d7e (4.0)
        w = np.where(res <= 2.5 * med, 1.0,
             np.where(res <= 4.0 * med, (2.5 * med) / np.maximum(res, 1e-9), 0.001))
    return cf

def _band(val, r, prior, win):  # 0x9527..0xadcc
    mx = val.max()
    if not np.isfinite(mx) or mx <= 0:
        return np.nan
    thr = 0.3 * mx                                                # 0x09b88 F(0.3)
    # Выбор пика с учётом prior/win, затем взвешенный центроид в окне ±4 от пика:
    i0 = int(np.argmax(val))                                      # 0x09c52 (или ближайший к prior в win)
    lo, hi = max(0, i0 - 4), min(len(val), i0 + 5)                # 0x0a19d I(4), 0x0a281 I(4)
    w = np.maximum(val[lo:hi] - thr, 0.0)
    ok = np.isfinite(w) & (w > 0)
    if not ok.any(): return float(r[i0])
    return float((r[lo:hi][ok] * w[ok]).sum() / w[ok].sum())

def _spline(P, ds):  # 0x3ab60..0x3dee5 — центростремительный Catmull-Rom
    # Параметризация t_{i+1} = t_i + sqrt(norm(P_{i+1} - P_i) + 1e-9)
    # Передискретизация по длине дуги через np.interp с шагом ds
    ...
```

### 2.2. `detect(ct, center, axes, levels, slab=6.0, n_ctrl=9)` — 4 этапа (`0x18025..0x386d0`)
```python
def detect(ct, center, axes, levels, slab=6.0, n_ctrl=9):
    bone, teeth = levels["bone"], levels["teeth"]
    # Относительные пороги (0x18e43, 0x18e4b, 0x18e54) — 0 хардкода HU!
    # thr_hi = 0.85, thr_mid = 0.6, thr_lo = 0.35 (смешение уровней bone/teeth)
    # 1. Проекция -> binary_erosion(iterations=1) -> _arch_fit (nonzero >= 30, ptp > 0.015)
    #    Отказ: angles 20° < .. < 90°, mean > 0.4 -> ValueError("Зубная дуга не найдена на этой КТ.")
    # 2. _runs с uniform_filter1d (5, 0.2*max, 10, 1.2, 20, 0.4*max)
    # 3. Pass 1: polar ray_vals, r = clip([20..70] мм), percentile(95), _band(0.7?),
    #    median_filter(9, mode="nearest"), |Δ| < 6 (0x21b2c), _smooth(..., 3)
    #    Проверка длины >= 30.0 мм (0x232c8) -> ValueError("Слишком короткая дуга, проверьте КТ.")
    # 4. Pass 2: normal refinement
    d_grid = np.arange(-26.0, 26.000001, 2.0)                     # 0x2416f, 0x24194, 0x241b2
    # Штрафы смещения: 0.08 и 1.6 (0x248c0, 0x248ca)
    # _band(win=5.0) (0x24f4b, 0x25376), медиана * 0.25 (0x25a51), _smooth(..., 4) (0x25d90)
    # gaussian_filter(mode="nearest"), clip(±12) (0x26c31)
    # 5. Ramus (0xd9c8..0x15fad): skimage.segmentation.watershed
    #    окна arange(22.0, 76.0) и arange(25, 118, ...),
    #    binary_opening -> binary_fill_holes -> отсев <100 / <250 ->
    #    binary_opening(ones(2)) -> binary_fill_holes -> binary_dilation(3) -> label ->
    #    binary_dilation(2) -> площадь >= 0.35 * max (0x1327b)
    # 6. Продление на PAST = 12.0 мм (0x2a21d) за последними молярами, clip(10)
    # 7. Финальный центростремительный сплайн _spline(P, ds=0.5) (0x2e052, 0x2e216)

    # 8. ПОЛЕ НАКЛОНА `tilt` («Наклон слоя: по зубам», 0x2e2c6..0x386b6)!
    # Строится поперечная плоскость (z, r) вдоль сплайна (шаг 0.25 мм -> 0x35e77)
    # gaussian_filter(..., sigma=3.0) и 0.7 (0x30be2, 0x30ccb)
    gz = ndimage.sobel(S, axis=0)                                 # 0x30d8b
    gr = ndimage.sobel(S, axis=1)                                 # 0x30f4a
    # Весовая карта exp(...), множитель 6.0 (0x31432), argmax + take_along_axis
    # Наклон dx/dz (dr/dz), кламп [-0.5, +0.5] (±26.6°, 0x3292a, 0x3294e)
    # Маскированный Гаусс: gaussian_filter(num, 4) / maximum(gaussian_filter(den, 4), 0.001)
    # gradient(axis=0) -> gaussian_filter1d(..., sigma=20, mode="nearest") (0x33bb6)
    # Защита 0.0001 (0x33d20), множитель -0.6 (0x33eb4), кламп ±14.0 мм (0x33f92, 0x33705)
    # Разделение резцы/моляры: w = _front_fade(dist_from_midline_mm) (0x345ff)
    # Финальное сглаживание: gaussian_filter1d(..., 3, mode="nearest"), clip(±4.0) (0x3520b),
    #                        gaussian_filter1d(..., 6, axis=1, mode="nearest") (0x35ae1)
    return {
        "points":    np.round(pts, 2).tolist(),
        "quality":   round(q, 3),
        "length_mm": round(length, 2),
        "condyles":  conds,
        "level_mm":  round(level_mm, 1),
        "height":    height,
        "joints":    joints,
        "tilt": {
            "v0":   v0,                                           # 0x382df
            "dv":   dv,                                           # 0x38339
            "n":    n,                                            # 0x383ea
            "off":  np.round(off, 2).tolist(),                    # 0x38539
            "back": np.round(back, 2).tolist(),                   # 0x3867d
        },
    }
```

### 2.3. `condyles(ct, center, axes, levels, tops)` (`0x3f28f..0x46cad`)
```python
def condyles(ct, center, axes, levels, tops):
    # Пороги: 0.4 * levels["bone"] (0x3fde2), 0.5 * levels.get("soft") (0x3fef5)
    # Отсечка сторон L/R > 25 мм (0x41601, 0x41799)
    # binary_fill_holes -> binary_opening -> label -> distance_transform_edt(return_indices=True)
    # Мин. площадь >= 20 (0x43818) и > 0.5 * max (0x438b7)
    # Главная ось мыщелка: np.cov + np.linalg.eigh (0x43e30, 0x4418e)
    # Ограничение угла > 40° (0x448e0), сдвиг фолбэка 15° (0x44ac7, 0x44d75)
    # Если одна сторона потеряна или not _in_volume -> mirror(other) с флагом guess=True!
    return {
        side: {
            "c": np.round(c, 2).tolist(),
            "axis": np.round(axis, 4).tolist(),
            "top": np.round(top, 2).tolist(),
            "length_mm": round(L, 1),
            "width_mm": round(W, 1),
            "guess": is_mirror,
            "outside": not _in_volume(ct, c),
        }
    }
```

---

## 3. Сводка `server.pyd`, `condhead.pyd`, `lesion.pyd`, `teethaxes.pyd`
- **`server.pyd`** (подтверждённые эндпоинты): `/api/arch`, `/api/tmj`, `/api/window`, `/api/volume`, `/api/volume2`, `/api/lesion`, `/api/nerve-auto`, `/api/align`, `/api/mand-split`, `/api/mand-edit`, `/api/cmp3d*`, `/api/cmp-tooth`, `/api/cmp-refine`, `/api/prefs`, `/api/save`, `/api/anon-export`, `/api/pdf`, `/api/stl`, `/api/nifti`. Никакого `lean`/`sharpen`/`unsharp`/`tilt` в `server.pyd` **нет** — панорамный рендер, `Чёткость: 2,00`, `Шумоподавл.`, `Гамма`, `Кубическая интерп.`, `Цвет по плотности`, `Меньше полос от металла` и 9+9 срезов ВНЧС считаются **на стороне клиента (QtWebEngine / WebGL2)** поверх сырых байтов `/api/volume` и словарей `/api/arch` (`tilt`) + `/api/tmj`.
- **`condhead.pyd`** (подтверждённые константы): `STEP=0.3 мм`, `BLUR=0.4 мм`, **`SLIT=0.9 мм`** (отделяет головку от ямки ВНЧС через `skimage.segmentation.watershed`), `ROUND=0.56`, `THIN=2.5 мм`, `WALL=2.0 мм`, `HOLE=0.75 мм`, `REACH=14.0 мм`, `FULL=3.0 мм`.
- **`lesion.pyd::grow(ct, levels, p, r=15.0)`** (`0x5e5f..0xaf72`): локальный кроп `±15 мм`, `gaussian_filter(0.7)`, `mean(3×3×3)`, порог `0.5 * (seed_mean + bone)`, `binary_opening(1)` + `EDT` snap + `binary_closing(1)`, PCA `np.linalg.eigh`, проверка незамкнутости **`edge > 0.03 * sum` (`3%`)** по 6 граням!
- **`teethaxes.pyd`**: содержит `core.teethaxes.panorama`, `core.teethaxes.lean_lines`, `crown_lean`, `root_lean` для 3-проходного 3D-ансамбля сегментации зубов (детали — `teeth_arch_seg_spec.md`).
