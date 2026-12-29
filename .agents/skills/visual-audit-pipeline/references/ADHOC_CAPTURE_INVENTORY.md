# Инвентаризация одноразовых скриптов захвата

> **📦 Архив 1:1 (`2026-12-29`, правило `<700L`):** полная таблица всех `717` одноразовых скриптов захвата (`scratch/`: `711`, `apps/web/`: `6`, ссылок: `0`, песочниц `*preview*`: `6`) перенесена **1:1 без потерь** (проверен SHA-256: `B4B587E0CEEE163A3440735C6D6CDF2B73499456C145D98EF2C884624A8AC108`, `752L`) в [`_archive/ADHOC_CAPTURE_INVENTORY_ARCHIVE.md`](./_archive/ADHOC_CAPTURE_INVENTORY_ARCHIVE.md). В рутинной работе архив не читать.

Файлы не удалялись: список служит картой замены на `npm run qa:capture` и `npm run qa:critic:*`.

## Сводка по доменам (`717` файлов)

| Домен | Кол-во | Единая замена |
| --- | ---: | --- |
| `misc_one_off` | 153 | `qa:capture -- --preset core` |
| `design_buttons_4state` | 93 | `qa:capture -- --preset core` |
| `patients_emr` | 79 | `qa:capture -- --screens 003,004,030,031,034,062` |
| `warehouse_sanpin` | 61 | `qa:capture -- --screens 007,021,057` |
| `finance_cashbox` | 51 | `qa:capture -- --screens 006,032,048,055,056,063` |
| `odontogram` | 46 | `qa:capture -- --screens 035,036,037,038,040,041,043` |
| `copilot_ai` | 41 | `qa:capture -- --screens 049` |
| `cbct_radiology` | 38 | `qa:capture -- --screens 009,047,073` |
| `documents_consents` | 34 | `qa:capture -- --screens 010,050,052,053,054,070` |
| `settings_auth` | 25 | `qa:capture -- --screens 015,016,017,018,019,020,071` |
| `analytics_marketing` | 24 | `qa:capture -- --screens 012,013,014` |
| `schedule_booking` | 23 | `qa:capture -- --screens 002,033,060,061,080` |
| `communications_telephony` | 21 | `qa:capture -- --screens 011,051,058` |
| `lab_ztl` | 18 | `qa:capture -- --screens 008,075` |
| `preview_obsolete` | 6 | `Снос кандидата (песочница запрещена)` |
| `stale_log` | 4 | `Архив/удаление после проверки` |

## Ссылки в репозитории
Ссылок в `package.json`, `scripts/` и `.github/` нет (`0`).
