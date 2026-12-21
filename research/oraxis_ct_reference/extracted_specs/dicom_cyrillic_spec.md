<!--
SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk | Source: Oraxis CT 0.4.9 (installed copy, SHA-256 license af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
-->

# `core/dicom.cp313-win_amd64.pyd` — Декодирование кириллицы, `PixelPaddingValue` и `ImagerPixelSpacing`

- **Бинарь:** `C:\Program Files\Oraxis CT\_internal\core\dicom.cp313-win_amd64.pyd` (`547 840` Б)
- **Метаданные Cython 3.1.8:** `__Pyx_InitStrings` = `0x0631e0`, `__pyx_mstate_global` = `0x085190`, `strtab` = `811` записей.

---

## 1. Таблица `CHARSETS` (`0x05f57f..0x05f7bd`)

| DICOM `SpecificCharacterSet` | Кодировка Python |
|---|---|
| `ISO_IR 6` | `ascii` |
| `ISO_IR 100` | `latin-1` |
| `ISO_IR 101` | `iso8859-2` |
| `ISO_IR 109` | `iso8859-3` |
| `ISO_IR 110` | `iso8859-4` |
| `ISO_IR 144` | `iso8859-5` |
| `ISO_IR 127` | `iso8859-6` |
| `ISO_IR 126` | `iso8859-7` |
| `ISO_IR 138` | `iso8859-8` |
| `ISO_IR 148` | `iso8859-9` |
| `ISO_IR 166` | `tis-620` |
| `ISO_IR 13` | `shift_jis` |
| `ISO_IR 192` | `utf-8` |
| `GB18030` | `gb18030` |
| `GBK` | `gbk` |

---

## 2. Эвристика `_russian(s)` (`0x0067a0..0x0073f3`)

- Подтверждённый диапазон символов: `'\u0400' ('Ѐ') <= ch <= '\u04ff' ('ӿ')` (`0x006c9a..0x006cea`, `r8d=1` (`<=`)).
- Подсчитывает количество кириллических символов и число букв `ch.isalpha()` (`0x006f39`).
- Константа сравнения: **`INT(2)`** (`0x00723c`). Логика: строка считается русской, когда доля кириллицы покрывает минимум `>= 1/2` (или `cyr * 2 >= alpha`, точный `r8d` в `0x0072ac` — `PyNumber_Multiply`/`RichCompare` с `2`).

---

## 3. `text(raw, charset="")` (`0x007400..0x008bca`)

Подтверждённые кортежи констант модуля (`0x061c6e..0x061cd9`):
- `MS+0x228 = ("ascii", "ignore")`
- `MS+0x230 = ("ISO 2022 IR", "ISO_IR")`
- `MS+0x238 = ("cp1251", "replace")`

Алгоритм:
1. Быстрый путь ASCII: проверка `all(b < 128 for b in raw)` (`0x007a0f INT(127)`). При успехе — `raw.decode("ascii", "ignore")` (`0x007d05..0x007d4c`).
2. Нормализация `charset`: `split("\\")`, `strip()`, `upper()`, `replace("ISO 2022 IR", "ISO_IR")` (`0x007e3b..0x0080c5`), поиск в `CHARSETS.get(...)` (`0x008198..0x0081fe`).
3. Если в `raw` есть ESC (`b"\x1b"`, `0x008371`), удаляются ISO-2022 escape-последовательности regex `rb"\x1b[\x20-\x2f]+[\x40-\x7e]"` (`0x008476`).
4. Если `enc in ("ascii", "latin-1")` (`0x00855a`, `0x00857a`), пробует `utf-8` (`0x0086c2`) и `cp1251` (`MS+0x238`, `0x0087ef`), выбирая вариант, проходящий `_russian(...)` (`0x008829`).
5. Финальный фолбэк: `raw.decode("latin-1", "replace")` (`0x0089f2`).

---

## 4. `repair(s)` и `repair_names(b)` (`0x008bd0..0x00a4a9`)

### `repair(s)` (`0x008bd0..0x009b77`)
1. Проверяет, содержит ли `s` символы `latin-1` (`ord(ch)` — `0x00912e..0x00924b`, диапазон `128..255` -> `NEEDS_DYNAMIC_TRACE` для точного верхнего/нижнего порога).
2. Пробует `raw = s.encode("latin-1")` (`0x009572..0x00959c`).
3. Декодирует `raw.decode("cp1251", "replace")` (`MS+0x238`, `0x009884`) и/или `utf-8`, проверяет через `_russian(...)` (`0x0098bb`, `0x0099c9`).
4. Отбрасывает вариант, если в нём присутствует символ замены `''` (`0x009aee`).

### `repair_names(b)` (`0x009b80..0x00a4a9`)
- Чинит `b["patient"]` и `b["info"]["name"]` (используя `repair(...)` по `0x00a0ee`), возвращает булев флаг «было ли исправление» (`PyNumber_InPlaceOr` по `0x00a29a`).
- В `build_volume()` (`0x0507b7..0x0508d7`) дополнительно выполняется `patient.replace("^", " ").strip()`.

---

## 5. `PixelPaddingValue` и `PixelSpacing` / `ImagerPixelSpacing`

### `PixelPaddingValue` (`0x026180..0x026550`)
- В `TAGS` читается тег `(0x0028, 0x0120)` — `PixelPaddingValue` (`0x02619a`, `0x0623eb`).
- Порядок байт определяется по `d.get("big")` (`>` если big-endian, иначе `<`, `0x02632e..0x026404`).
- Формат `struct.unpack`: **`'h'`** (signed `int16`) при `PixelRepresentation == 1`, иначе **`'H'`** (unsigned `uint16`) (`0x02645b..0x02648c`).
- Значение сохраняется в `_result["padval"]` (`0x028874`) и используется для маскирования фона.

### Цепочка фолбэков шага пикселя (`0x026ba0..0x027250`)
Строго подтверждённый порядок:
1. **`PixelSpacing`** `(0028, 0030)` — `_vec(get("PixelSpacing"), 2)` (`0x026c06..0x026ca1`).
2. **`ImagerPixelSpacing`** `(0018, 1164)` — `_vec(get("ImagerPixelSpacing"), 2)` (`0x026eff..0x026f98`).
3. **`NominalScannedPixelSpacing`** `(0018, 2010)` — `_vec(get("NominalScannedPixelSpacing"), 2)` (`0x0270c7..0x027169`).
4. Если ни один не задан → `no_spacing = True`, шаг принимается `1.0 мм`, в `warnings` добавляется предупреждение (`0x04f68b`).

### Проверка срезов и пересборка объёма (`_check_slices`, `build_volume`)
- Допуск совпадения ориентации `IOP`: **`0.01`** (`0x043d70`, `0x04488e`).
- Допуск дублирующихся координат срезов: **`0.001` мм** (`0x0470ec`).
- Порог равномерности шага Z: `min(0.3, max(0.02, 0.05 * step))` (`0x04bbf4..0x04bd2f`).
- Предупреждение о неравномерном шаге: `> 1.5 * median_step` (`0x04d563`); о критическом пропуске: `> 3.0 * median_step` (`0x04e3fe`).
- Порог размера файла при фильтрации мусора: `>= 256` байт (`0x0301e0`, `0x0343f8`).
- `ORAXIS_CT_PROCS` (`0x0397aa`), макс. воркеров `48` (`0x039622`), `chunksize=4` (`0x03accd`).
