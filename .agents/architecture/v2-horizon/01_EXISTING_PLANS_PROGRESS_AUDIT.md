# 🔎 DENTE CRM — Инструментальный Аудит Реального Прогресса Всех Планов (Live Cut `2026-12-15`)

> **Метаданные живого среза:**
> - **Дата и ветка:** `2026-12-15`, ветка `main`, `HEAD = 341e5b6d8b` (вершина DDL в `main` = **`0346`** `W21/0345 + H-54/0346`; свободный слот = **`0347`**; `check:backend-rot=0`, `check:doors=PASS`, `audit:dice=200/200`, `bigint mode:"number"=0`, `x!=0`, `scripts/=201/205`).
> - **Методология (T.A.R.S. `100/80` + Anti-Paper-Done):** Все цифры сняты прямым запуском инспекторов и живым чтением кода (`HEAD = 341e5b6d8b` + worktree). **Правило честности:** «каркас без встройки», RAM-стаб, незакоммиченный файл на диске с блокирующим `check:diff` или «файл с живым 500» НЕ получает `✅ DONE`!
> - **Синхронизированные SSOT-документы:**
>   - [`08_RELEASE_MASTERPLAN_42_WAVES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md) — Генеральный 67-волновой Мастер-План + 16 томов (`08A..08P`)
>   - [`07_HYDROGEN_READY_TASK_CARDS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md) + [`07B`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07B_OMNI_OFFLINE_AND_MINES_HYDROGEN_CARDS.md) — Полная обойма боевых карточек (`H-1..H-68`, без коллизий ID)
>   - [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) — Единый диспетчер и монотонный DDL-арбитраж (`0341..0374`)
>   - [`04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md) — Стратегия `PILOT-0 → Horizon v3 ROI → Horizon v4 (2027–2028)`
>   - [`GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md) — Живой реестр **`47` системных мин (`MINE-01..47`)**
>   - [`_archive/README_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/_archive/README_ARCHIVE.md) — `16` завершённых исторических чертежей (`v1/v2`)
> - **Живой срез `2026-12-16` (F2-R17):** склад-овердрафт-гейт закрыт (`[F2-R17-N1N2-K2]`, ветка `task/f2-n-1-n-2-r17-wrBChgFI`, коммит `6c5e7dcc`, PR #817): ручной минус без явного флага = 409 (ДО: `200/stock −5` → ПОСЛЕ: `409/stock 5`), инвентаризация в минус атомарно отклоняется (K-2), клинический Мандат 8n не тронут (`200/−2` ДО и ПОСЛЕ). Известный хвост среза: `check:backend-rot` на `origin/main` = 2 пре-экзистящих срабатывания домена «деньги» (`verify-migration-engine.ts:35`, `progressiveNdflCalculator.ts:85`) — вне стоп-зон F2.

---

## 1. Живая Телеметрия Монорепозитория (`28.11 → 09.12 → 14.12 → 15.12.2026`)

| Метрика / Машинный Гейт | `09.12` | `14.12` | **`15.12` (`HEAD = 341e5b6d8b` + disk)** | Диагноз и цель |
|---|---:|---:|---:|---|
| **PG18 + Drizzle (`check:migration-drift`)** | `315` табл. | `321 / 322` (`0343`) | **✅ `323` Drizzle / `324` PG18 (`0346` в `main`, `0` drift)** | **`bigint mode:"number"` = `0` (`243→0` `H-53`)**, `onDelete:"cascade"` = `48` безопасных с `// SAFE CASCADE:` (`237→48` `H-54`). **НО открыта P0 `MINE-46`:** после `H-53` сырые Drizzle-ответы `/api/portal/me` и `/treatment-plans` роняют `JSON.stringify` с HTTP `500` (нет глобального `preSerialization` BigInt-хука!). |
| **`check:backend-rot` (`24+` AST-правил)** | `0 / 22` | `0 / 24` | **✅ `0 / 24` (плюс `CASCADE` AST-гейт из `H-54`)** | Ввести AST-правило **`MINE-45`** (бан клонов `formatKopecks*` вне `money.ts` — сейчас найдено **`21` файл**!). |
| **`check:route-factories`** | `522/675/295` | `537/681/326` | **✅ `withTenantCtx=0`, `mdlp.ts:627` → `Mutation`, `raw=3` (`speechLive`/`ws`)** | `MINE-37/38/42` закрыты в `da193a2d02` (плюс хвост `H-4` на диске). |
| **`check:route-callers` & `check:doors`** | — | `679` dead / `314` dyn | **🟡 `565` dead / `19` dyn (`H-57AB` `157253017b`) / ✅ `doors=PASS`** | Снесено `37` 2FP-алиасов; остаток `565` сирот и `313` клиентских дублей → `H-57B ч.2/C/D` (`05C` + `MINE-44`). |
| **`quality-ratchet --no-tighten`** | `5 384` | `5 172` FAIL | **✅ `4 340` в `HEAD` (`4 037` с `H-4` на диске), `x! = 0` (`440→0`), `empty-catch = 1`** | `H-5A` (`-519`), `H-5B` (`-78`, `x!→0`), `H-58B` (`-175`), `H-4` (`-301`, `test-early-return-guard 953→659` на диске). |
| **`check:ui-purity` (UI Kit 2.0)** | `0 / 24` | `1 216` backlog | **🟡 Основной массив закрыт (`W07R/W08/W09/W10/W11/W12A/B/B2/D ✅`)** | В паузе только финальный хвост `W12C` (`egisz/comms/marketing/portal`, `6bf1d34a`) + `H-12` (`W13+W14`). |
| **`openapi:generate --check`** | 🔴 FAIL | 🔴 FAIL | **🟡 Пересобрать после посадки `H-61` + `H-4` (`H-1`)** | `H-61` добавил `/api/network/lan-ca.{crt,mobileconfig}`; перегенерация после коммита `H-4`. |
| **Вес `docs/proofs/` и `scripts/`** | `1.76 ГБ` / `1 713` | `1.79 ГБ` / `1 954` | **✅ `scripts/ = 201/205` (`H-2` `3a094ae26b`) / 🔴 `docs/proofs/` ~1.82 ГБ** | `scripts/` зачищен (`-1 753` файла!); вынос `docs/proofs/` в S3 + `.gitignore` (`H-52`/`H-3`) ждёт финала `W12C`. |
| **Токсичные `.onnx` (`AGPL-3.0`) на диске** | `0` | `0` | **✅ `0` (`check:model-licenses = EXIT 0`)** | Удержано чисто. |
| **SSOT денег (`8bf`/`8bm`)** | — | не проверено | **🔴 `MINE-45`: `21` файл-клон `formatKopecks*` + float `/ 100` в `money.ts:55-59`** | Консолидация и AST-бан → новая карточка **`H-63`**. |

---

## 2. Сводная Матрица Статуса Всех Контуров (`v1 / v2-Horizon / Horizon v3`) на `2026-12-15`

### 2.1. Закрытые и Перепроверенные в `HEAD` (`341e5b6d8b`) Контуры (Anti-Paper-Done)
| Контур | Волны / DDL | Честный статус (`15.12`) | Ключевые коммиты / доказательства | Реальный остаток / вскрытые мины |
|---|---|---|---|---|
| **Core Backend & DB PG18** | `W15–W20`, `MINE-36/37/42` (`0341..0346`) | **✅ CORE DONE / 🔴 P0 `MINE-46`** | `342ae9b425` (`H-53`), `bb4a54e09a` (`H-54`), `da193a2d02` (`MINE-37/42`), `6f4148b65e` (`W18`) | **`MINE-46` P0:** добавить глобальный `preSerialization` BigInt-хук в Fastify (устраняет HTTP `500` на `/api/portal/me` & `/treatment-plans`) + починить 4 exposed API-теста (`H-64`). |
| **Omni-Offline & LAN HTTPS** | `W21`, `HYB-01..05`, `H-61`, `H-62` (`0345`) | **✅ CORE DONE / 🟡 `H-59` + `H-60`** | `bb4a54e09a` (`W21/0345`), `acfec3fdcf` (`H-62`), `fb47388487` (`H-61`), `aab11ed8ac` | `H-59` (`installer/windows/**`) готов на диске (остался 1 фикс `test-source-grep` в `powershell-scripts.test.ts` до Commit #31); `H-60` (Pre-Login UI) на паузе `429`; `H-65..H-68` (бывш. `07B H-47..52`) открыты. |
| **Backend Monoliths (`W23`)** | `H-17` (`W23-A..F`) | **🟡 PARTIAL (`W23-A..F ✅`, `G/H` пауза)** | `f5a3cb83cf`, `6c2aa58974`, `ab3037a2c6`, `4d693f2a7d`, `857cb52720` | `15` топ-монолитов распилены с `6G`-тестами; `W23-G` (`52909d7b`) и `W23-H` (`20bdd9eb`) на паузе `429`. |
| **UI Kit 2.0 & Odontogram 3.0** | `W07R..W12B2/D`, `W57A–C`, `H-42`, `H-49 P1+P2`, `H-33` | **🟡 92% DONE** | `65b691fb2b`, `d7ec64b3c7`, `4096f2455c`, `719f262904`, `fdcc208840`, `a1ad8ae33c`, `f36c07a14b` | Остаток: `W12C` (`6bf1d34a` пауза `429`), `H-49 P3` (встраивание в ЛК/карту после `W12C`), `H-12` (`W13+W14`), `8` упавших `radiology/__tests__/*` (`H-64`). |
| **Quality Ratchet & Repo Hygiene** | `W02`, `W06A/C`, `H-58B` | **🟡 STRONG PROGRESS** | `3a094ae26b` (`scripts 201/205`), `7b58373641` (`H-5A`), `d6c9d19cb0` (`H-5B` `x!→0`) | `H-4` (`W06B`, `-301` долга) готов на диске (ожидает Commit #32); `H-52` (S3 `docs/proofs`) ждёт финала `W12C`; `H-63` (`MINE-45` `21` клон денег). |
| **AI Configurator & Vision (`C1–C4`, `V1–V6`)** | `0327`, `0328`, `MINE-38` | **🟡 PARTIAL (`H-56` 🔴 OPEN)** | `da193a2d02` (speech 152-ФЗ, `tar` pure-Node), `c10203ed19` (`W04+W05`), `96f4ab6485` | **`offloadResearchTask` (`offloadAndMarginShield.ts:55-108`) ВСЁ ЕЩЁ фейковый extractive-стаб** (`promptTokens: 0`, утечка резерва квоты, `Number(costKopecks)` на `L138`) → **Неон `H-56`!** |
| **GTM, Website & Control Plane (`08L`)** | `G1–G4`, `W58–W60` | **🔴 PAPER DONE → P1 OPEN (`H-55`)** | `05B` §2 чертёж готов | **`apps/control-plane/` ВСЁ ЕЩЁ НЕ СУЩЕСТВУЕТ**; `apps/cloud-relay/src/saasBilling/saasBillingService.ts:21,181` живёт **в RAM** (`BoundedTtlMap`, `NODE_ENV === "test"`), `controlPlaneSchema.ts` с `ON DELETE CASCADE`, rate-limit по socket IP → **Неон `H-55`!** |
| **Integrations (`08H`), MedLegal (`L1–L6`), Migrator (`M1–M7`)** | `W49–W52`, `W54`, `W56` | **✅ VERIFIED IN HEAD** | `492da9a137`, `9ed56f4d8f`, `51f7c33267`, `823fd25130`, `525e4b6ec9`, `aa1e601fcb`, `f1a72eb497` | Все `8` `silent-catch` закрыты (`2647f6cbfd`); остаётся `H-28` (`L0 Self-Heal UI`) и физический HIL/EV `.exe`. |

---

## 3. Активный Статус Пула на `2026-12-15` (Single-Writer L1, Режим Неона)

| Слот / Контур | Статус | Область работы (Disjoint Stop-Zones) |
|---|---|---|
| **Старые Неон-субагенты** | **0 в реестре** | Все прошлые Неоны завершили и закрыты; новых Неонов запускать адресно под `H-64` / `H-55` / `H-56` / `H-63`. |
| **`7cc8dea3` (`Hydrogen-H4`)** | **✅ DONE ON DISK (`idle`)** | `46` файлов проверены на L1 (`-301` долга, `test-early-return-guard 953→659`); ожидает Commit #32 + `kill`. |
| **`H-59` (`installer/windows/**`)** | **🟡 READY ON DISK** | `16` из `17` пунктов `check:diff` пофикшены; остался 1 фикс `test-source-grep` в `powershell-scripts.test.ts` до Commit #31. |
| **`6bf1d34a` (`W12C`), `cfc5b849` (`H-18`), `8044aba6` (`H-60`), `52909d7b` (`W23-G`), `20bdd9eb` (`W23-H`)** | **⏸️ PAUSED `429` (НЕ будить!)** | 5 Hydrogen-слотов на паузе квоты по приказу Создателя; их файлы в worktree — **строгие стоп-зоны** (0 `git add .`!). |
