# 🔎 DENTE CRM — Инструментальный Аудит Реального Прогресса Всех Планов (Live Cut `2026-12-30`, база `2026-12-15`)

> **Срез `2026-12-31` (`HEAD = 60bf0c3d8e`, `DocsSync-Wave44` — `B420..B438` + `B417` ✅, `Audit13..Audit23` `832.2 KiB` / `3 725 L`):**
> - **Посажено в `origin/main` в `Wave44` (`280fd8e83f..60bf0c3d8e`):** **`B437` (`60bf0c3d8e`, `34` ф., `12/12 mut`, ждёт `4-State PNG` для `8` UI-ф.)**, **`B438` (`26302e1b09`, `16/16 mut`)**, **`B436` (`7459eb43dd`, `26/26 mut`)**, **`B417` (`ebb07e337f`, `14/14 mut`)**, **`B435` (`7013baf2e3`, `14/14 mut`)**, **`B434` (`d90f4e5777`, `18/18 mut`)**, **`B427` (`ef99f17313`, `7/7 mut`, ⚠️ `PARTIAL` → `B446`)**, **`B431` (`a8adaa7b80`, `16/16 mut`)**, **`B428` (`2b36a6033f`, `14/14 mut`)**, **`B430` (`73ce368a5d`, `14/14 mut`)**, **`B420` (`e44641004f`, `15/15 mut`)**.
> - **Факт-коррекции, DDL и очереди:** `telephonyPatientLookup.ts:194` всё ещё саморекурсирует (опровергает `B411` → `B442`); `MainActivity.java:1-13` без release TLS pinning vs `08N H-61 DONE` (`Audit23 F-05`); `allowClinicTokenWithoutStaff: true` = `316` х. / `221` ф. (`Audit14`); `0364` MVCC `seq_id` gap (`Audit15`); `DDL 0365+` (`16` групп, вкл. `stop_factors`, `tax_office_code`, `imaging_instances UNIQUE`, `inventory_supplier_invoices UNIQUE`, `lab_orders.{clinic_id,treatment_item_id}`). Активны: `B439..B448` (`B448`: Auth/RBAC Wave 2) + `Audit24-RO`. Полный реестр — [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 10bb5f43f8`, `DocsSync-Wave30` — `B277`, `B284`, `B287`, `B288`, `B289`, `B290`, `B292` ✅):*
> - **Посажено в `origin/main` после `Wave29` (`96fd764ac6`):** `B277` (`671a3904be`, `\bNumber\([^)]*Kopecks` `routes/inventory/` + `services/inventory/` + `db/` → **`0/0`**, архив-бейджи, per-patient `RangeError`), `B287` (`9a1664d932`, `visitCdaExport` `resolveVisitClinicContactInTx`, `warranty setWhere patientId + 409`, дедуп recalls), `B289` (`a402589d44`, **7-токенные status-фолбэки `apps/web/src` → `0/0`**), `B290` (`7263cbec99`, **`ofdVerificationUrl ?? null|undefined` → `0/0`**, `clinicTimeZone` в non-QR ККТ, `ORDER BY` в `timezone.ts`), `B292` (`10bb5f43f8`, `dispatchDueCareTasks` fairness, `CbctMprViewportsGrid` sanitize, **`styles/ var(--(?:warn-line|danger),) → 0/0`**); плюс неучтённые в `Wave29` `B284` (`43d3f6b3d6`, `/implant-passport/<code>`, `4-state PNG pending`) и `B288` (`e9ea5efdfe`, `resolveVerifiedActorUserId.ts` SSOT + `TreatmentPlanRouteError 404`).
> - **Живые счётчики диска (`2026-12-30`):** `web_7tok = 0/0` · `styles_warnline_danger = 0/0` · `web_broad_status = 26f/33h` · `web_4tok = 72f/113h` · `api_ofd_null_undef = 0/0` · `api_inv/services/db_num_kopecks = 0/0/0` · `api_routes_integ_dente_ru = 0/0` (`api/src`: `1f/1h` demo seeder) · `web_extract_http_status = 0/0` · `web_rgba_30_41_59 = 5f/5h` (`gate0/*`) · `web_stomat_nondemo = 81f/103h` (`allprod 83f/107h`) · `api_routes_actor_null = 1f/2h` литерала (`telegramCareRequestsAndCallbacks.ts:165,205`; `endoRoutes.ts:440`) · `tests_clin_unguarded_eq1 = 54f/105h` · `tests_sched_unguarded_eq1 = 6f/6h` · `api_src_dev_header_eq1 = 6f/10h` (`0/0` долга).
> - **В очереди коммита WT / Hard Locks:** `B294` (`onboarding/index.ts:187-198`), `B291` (`yandex-medicine.yml`), `B301` (`receiptCashBoxLedger.ts` `.trim() || null`); замки владельца: **`DDL 0365`**, `DEFAULT_CLINIC_MODE`, `clinicalWorkloadReportsRoutes`, `senior_admin`, `accountant` `/accounting-periods`, `DeepSeek 4.1`, `MINE-11`, `backups/`, PAT, `gitleaks MISSING`.
>
> *Предыдущий срез `2026-12-29` (`HEAD = 7cbdac8ec5`, `08AA` + `Batch 10–13`):*
> - **Компиляторы и тесты:** `SHARED_TSC_EXIT=0`, `API_TSC_EXIT=0 @ 4096 MB`, `WEB_TSC_EXIT=0 @ 4096 MB`, `tsconfig.tests.{routes,domains,rest}.json = 0/0/0`; **`from "vitest"` в `apps/web/src` = `0`**; удалены `vitest.d.ts` (`2da1607bd0`), `312L` `vitest`-шим (`53503f2cf8`).
> - **Доменная гигиена и `08AA`:** **`phantom-actor-fallback = 0`** (`bf519632df`, старый блокер `4 > 2` снят); `|| "A16.07.001/002" = 0` прод; `СанПиН 2.6.1.1192-03 = 0` прод; `08AA-W1..W8` и `4` порта MIT-ядра Oraxis (`5fb804e305`, `7320865ae5`, `a777e75dd4`, `35604f0387`, `12→0` `.pyd` `ee1c480513`) в `main`; `08AA-W0` (`9398a825`) ждёт `flash`-критика; `sanitizeTelHref`/`InboundWaybill` (`a282aa4895`), `payroll`/`dark-theme-harmony` `6×19=114`/`clinicRoles` (`b27bdd69a3`).
> - **Живые гейты и открытые блокеры:** `DDL 0364 APPLIED` (**`ROT-DDL-0365`: `17/338` PK, `42P10` на `egisz_outbox` + `DENTETB2` restore, ждёт ОК владельца**), P0 `152-ФЗ` (`dicomAnonymizer`/`CbctHeaderBar:170`/`studiesFileStreamHandler:476`), `scripts-budget = 205/205`, `css_important = 1873`, `dente:doctor: 9/0/0`, `gitleaks` отсутствует в `PATH`.

> **Предыдущий срез `2026-12-27 (Wave 3, HEAD = 00f41f7d16 → a9b0f39be8)`:**
> - **Запушены после `29020f5766`:** `3592eedcd2` (`topbar-i18n-rtl` R3 `ACCEPT 9.8/10`, `27` ф.), `00a6a84584` (`Guard-Hardener V20`, `--iron-gate 5→8`, `205/205`, `8/8` мутантов, `28` коллизий unlayered `display:* vs hidden`, `max-md:` `419` ф./`2069` хитов), `fd0dbf0517` (`hamiltonAllocator` `Object.hasOwn`, `61.55×` `inventoryDeductionRunner`, `7.98×` `findTroubleshooting`), `00f41f7d16` (`wire-bank-pnl` R2 `ACCEPT 9.7/10`, `-7 ZERO_UI`, `multi 230→228`, `buildSmartMobileShortName` SSOT), `a9b0f39be8` (`copy-slop 28→3`, `max-[768px] 8→0`).
> - **На диске (Slot #6):** 4(+1) предсуществующих теста закрыты (`×2 PASS`), 2FP CSS (`documents.css`/`Header.css` сироты, `CephalometricAnalysisModal.css` живой динамический импорт).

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
| **SSOT денег (`8bf`/`8bm`)** | — | не проверено | **✅ `MINE-45` закрыт (`b588315fba`); было: `21` файл-клон `formatKopecks*` + float `/ 100` в `money.ts:55-59`** | Консолидация и AST-бан → новая карточка **`H-63`**. |

---

## 2. Сводная Матрица Статуса Всех Контуров (`v1 / v2-Horizon / Horizon v3`) на `2026-12-15`

### 2.1. Закрытые и Перепроверенные в `HEAD` (`341e5b6d8b`) Контуры (Anti-Paper-Done)
| Контур | Волны / DDL | Честный статус (`15.12`) | Ключевые коммиты / доказательства | Реальный остаток / вскрытые мины |
|---|---|---|---|---|
| **Core Backend & DB PG18** | `W15–W20`, `MINE-36/37/42` (`0341..0346`) | **✅ CORE DONE (`MINE-46` закрыт `85d22be040`)** | `342ae9b425` (`H-53`), `bb4a54e09a` (`H-54`), `da193a2d02` (`MINE-37/42`), `6f4148b65e` (`W18`) | **`MINE-46` P0:** добавить глобальный `preSerialization` BigInt-хук в Fastify (устраняет HTTP `500` на `/api/portal/me` & `/treatment-plans`) + починить 4 exposed API-теста (`H-64`). |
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
