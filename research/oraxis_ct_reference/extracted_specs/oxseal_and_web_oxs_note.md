<!--
SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk | Source: Oraxis CT 0.4.9 (installed copy, SHA-256 license af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
-->

# `oxseal.cp313-win_amd64.pyd` и заголовок `web.oxs`

- **Бинарь:** `C:\Program Files\Oraxis CT\_internal\oxseal.cp313-win_amd64.pyd` (`87 552` Б, `init=0x008eb0`, `mstate=0x016200`, `strtab=89`)
- **Контейнер:** `C:\Program Files\Oraxis CT\_internal\web.oxs` (`1 601 786` Б, SHA-256: `b6b584060c2a20c17df34ece73c05bb45b94fcc7e2bcb8e6a75a4c2fa6312dee`)

---

## 1. Точный алгоритм `oxseal._key()` и `oxseal.read()`

### Константы модуля (`oxseal_init_dis.txt`, строки 197–215, 530–568)
- `_B = bytes.fromhex("a83c70320d89082ad9b3eff502d4d0cd")` (`0x008a90..0x008b34`)
- Срезы контейнера:
  - `MS+0x80 = slice(None, 4)` (магия `b"OXS1"`)
  - `MS+0x88 = slice(4, 20)` (16-байтовый `nonce`)
  - `MS+0x90 = slice(20, None)` (тело архива)

### Псевдокод (подтверждён `oxseal_trace.txt`)
```python
def _key() -> bytes:                          # 0x005960..0x005ce5
    return hashlib.sha256(
        oxguard.vouch(b"OXSEAL|" + _B)        # 0x005a38..0x005aa1
    ).digest()

def read() -> dict[str, bytes]:               # 0x00649a..0x00762d
    raw = (_path() / "web.oxs").read_bytes()
    assert raw[:4] == b"OXS1"                 # 0x0066c8..0x00677e
    nonce = raw[4:20]
    body = raw[20:]
    ks = hashlib.shake_256(_key() + nonce).digest(len(body))  # 0x0068ea..0x006c18
    plain = bytes(a ^ b for a, b in zip(body, ks))
    with zipfile.ZipFile(io.BytesIO(plain)) as zf:
        _F = {name: zf.read(name) for name in zf.namelist()}
    return _F
```

## 2. Наблюдаемый заголовок `web.oxs`
- Размер: `1 601 786` Б
- Магия: `b"OXS1"` (4 Б)
- `nonce`: `40797536c5050cd8d830b2a06e5597af` (16 Б)
- Длина зашифрованного ZIP: `1 601 766` Б
- `SHA-256(web.oxs)`: `b6b584060c2a20c17df34ece73c05bb45b94fcc7e2bcb8e6a75a4c2fa6312dee`

## 3. Статус распаковки `web.oxs`
- **НЕ распаковано (`scratch/oraxis_web/` не создан):** ключ `oxseal._key()` зависит от рантайм-выхода `oxguard.vouch(b"OXSEAL|" + _B)`.
- В соответствии с политикой безопасности и Законом №0 обход/спуфинг `oxguard.vouch` **не выполнялся**; прямой `import oxseal` возвращает `ImportError: Oraxis`.
