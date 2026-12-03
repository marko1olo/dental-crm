# 🔭 DENTE CRM — Инструментальный Live-Аудит Frontend, Onboarding/Settings & Migration UI (`03.12.2026`) и Архитектурная Стратегия `Horizon v3`

> **Метаданные инструментального среза:**
> - **Дата, ветка, ревизия:** `2026-12-03`, ветка `main`, `HEAD = ebc1c2f907` *(поверх `2a1fc4585d` Horizon-B API, `e2fc2fa2ce` F5, `1df3f00c5e` S3-A, `f824d1eb86` S2-B, `6054b4abc8` F9-B, `a6141bed2d` F11-A, `121953f7fa`/`0bff19f7a5` F6, `03fb616faa`/`6d0e4116f8` F2-C Slices 1–4)* + живой незакоммиченный worktree (**`319` путей**, из них **`253` фронтовых**).
> - **Опора и преемственность:** прямое продолжение базовых планов `28.11–01.12` ([`FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md), [`ONBOARDING_AND_SETTINGS_GLOBAL_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/ONBOARDING_AND_SETTINGS_GLOBAL_BLUEPRINT.md), [`UNIVERSAL_CRM_MIGRATION_AND_SMART_IMPORT_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/UNIVERSAL_CRM_MIGRATION_AND_SMART_IMPORT_BLUEPRINT.md)) и аудита прогресса `02.12` ([`01_EXISTING_PLANS_PROGRESS_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/01_EXISTING_PLANS_PROGRESS_AUDIT.md), сессия `e04156f9`).
> - **Методология (T.A.R.S. 100% честность / 80% скепсис):** Все цифры получены прямым запуском read-only инспекторов (`check-ui-purity.mjs`, `check-button-styles.mjs`, `check-css-tokens.mjs`, `check-react-hooks.mjs`, `quality-ratchet.mjs`, AST/filesystem переписи `apps/web/src/**`, `DEFECT_LEDGER.json`, графа `codebase-memory` [`103 671` узлов / `325 650` рёбер] и `git status`/`git log`). **Принцип взгляда сверху:** разрозненные симптомы сведены к **крупным системным корневым причинам и незакрытым архитектурным слоям**, а стратегия `Horizon v3` спроектирована через универсальные паттерны и абстракции, закрывающие целые классы задач.

---

## РАЗДЕЛ 0. EXECUTIVE SUMMARY — ЧЕСТНАЯ КАРТА ПРОГРЕССА (`28.11 → 02.12 → 03.12`) И 7 СИСТЕМНЫХ РАЗЛОМОВ

### 0.1. Что реально произошло за 48 часов: масштаб прорыва vs структурная правда

За двое суток (`01.12 → 03.12`) фронтенд DENTE CRM пережил крупнейшую архитектурную трансформацию за всю историю проекта. Вместо «фасадного ремонта» реально построены несущие конструкции v2:
- **UI Kit стал живой реальностью:** охват `components/ui/` вырос с **`0` (28.11) → `5` (02.12) → `1 765` прод-файлов (03.12)**; сырые HTML-таблицы `raw_table_outside_ui_kit` выжжены в **`0` (`99 → 0`, `-100%`)**, сырые `<button>` сокращены на **`83.1%` (`6 227 → 1 051`)**.
- **Инженерная санитария пробила дно нулевого долга по критичным правилам:** `explicit-any = 0`, `as unknown as = 0`, `phantom test = 0`, `source-grep = 0`, `weak-only = 0`, `check:buttons = 0`, `check:css-tokens = 0`, `check:react-hooks = 0` (`3 197` файлов), `24/24` zero-tolerance правил `check:ui-purity = 0`.
- **Нативные и платформенные прорывы в `HEAD`:** диета `apps/web/public/` с **`474.67 МБ → 1.53 МБ`** (`-99.7%`!), Capacitor v8 (9 плагинов), Tablet Chairside, единый `<DentaAssistantDrawer>` + `<AmbientVisitBar>`, 3-шаговый `ClinicLaunchWizard` + **14** ролевых треков, `SettingsWorkspaceShell` (9 разделов + поиск в `Ctrl+K`), `DENTE Swiss Print Kit` и 4 из 6 клинических графиков `DENTE Chart System`.
- **Ещё 6 крупных волн уже физически написаны в worktree (`253` фронтовых файла из `319`):** `F3` (чанки/виртуализация/WebGL-лиз), `F10-A` (`02-motion.css`/Empty States/Расписание), `F10-B` (`ClinicBrandingProvider`/`PatientShowcaseStudio`), `F11-B` (Darkroom 2×1/3-кол. Чат/`DenteKanbanBoard`/`BulkPriceAdjuster`), `S4-A` (Домены 1–5 Настроек + снос `deepClinicalSettingsStore`) и `M5` (`MigrationWizard 2.0`).

**Однако беспощадный инструментальный рентген вскрывает главную системную проблему момента:**
> **Фронтенд застрял в состоянии «построенные витрины на старом двигателе и 6 незакоммиченных полуволнах».**
> 1. **`F1` Data Layer не подключён к боевым экранам:** бэкенд `2a1fc4585d` уже выкатил `GET /api/bootstrap`, `ETag /api/catalogs/*`, keyset `/patients` и `/invoices`, но на фронте `useClinicQuery`/`useQuery` работают ровно в **5** файлах против **`943` прямых `fetch()`** (`+30` с 02.12!) и **`52` вызовов `loadDashboard()`**.
> 2. **4 волны, отмеченные в трекерах как `✅ DONE`, имеют системные «недокрученные контуры»:** `F2-C` оставил `1 051` сырую кнопку (58% — в `schedule/` и `imaging/`) и `60` утечек `clinical_admin_secret_leak`; `F9-B` подключил 4 из 6 графиков (пропустив P&L Waterfall и личный дашборд заработка врача); `F11-A` оставил `22` legacy `window.open/document.write` и внёс 2 регрессии неселективного Zustand; `F5` и `S2-B` оставили живые дубли-реликты (`ChairsideCopilotHUD` 460L, `RapidLaunchWizard` 316L).
> 3. **Настройки (`components/settings/`) выросли с `652 → 654` файла**, **`0/10`** готовых серверных тестеров `connectionTestersRoutes` подключены в UI, `S4-B` / `S5-B` / `S6` (`IT-Admin`) открыты, а в `SettingsSectionContent` всё ещё соседствуют двойной бэкап, двойной аудит и legacy `SettingsImportsTab`.
> 4. **70-Screen Visual X-Ray по-прежнему на `275` активных дефектах** (`33 P0`, `148 P1`, зелёных целей `1/70` на срезе Round 2 — требуется перезамер после слива 6 worktree-волн и закрытие 5 системных Foundation-причин).

---

### 0.2. Сводная матрица всех 18 волн (`F1–F11`, `S1–S6`, `M5`) на `03.12.2026`

**Легенда честных статусов (Zero-Sugar Protocol):**
- **`✅ DONE (HEAD)`** — 100% ключевого скоупа в `HEAD`, целевые метрики закрыты, без структурных дыр.
- **`🟡 PARTIAL (HEAD)`** — заявлено `DONE` или закрыт фундамент в `HEAD`, но инструментально доказаны системные незакрытые контуры.
- **`🟠 WORKTREE (UNCOMMITTED)`** — основной код волны написан на диске (в `319` dirty files), но **не в `HEAD`** и требует аудита стыков/дожима перед коммитом L1.
- **`⏳ OPEN`** — реализация не начиналась (`0–10%`).

| Волна | Подпакет / Слой | Статус в доках | Честный статус (`03.12`) | % факта | Где код (`HEAD` vs `worktree`) | Ключевой системный остаток (без мелочей) |
|---|---|---|---|---:|---|---|
| **F1** | `F1-A` Data Layer (`Query`) | `✅ DONE` | **🟡 PARTIAL** *(движок есть, внедрение ~5%)* | **35%** | `HEAD` (`098fabbc6c`), API `2a1fc4585d` | Подключить 5 Столпов к `useClinicQuery` + `GET /api/bootstrap` + keyset + `ETag /api/catalogs/*`; выжечь `52` `loadDashboard()` и ядро из `943` `fetch()`. |
| **F1** | `F1-B` ModalOrchestrator & Bus | `✅ DONE` | **🟡 PARTIAL** *(работает, но 1107L монолит)* | **90%** | `HEAD` (`022b36e102`/`fca5cf89ed`) | Декомпозировать `ModalOrchestrator.tsx` (`1 107L`) на реестр студий; дожать `StandaloneClinicalBundlesHost` и `6` сырых `dente*` событий. |
| **F1** | `F1-C` Outbox v5 & ConflictSheet | `✅ DONE` | **✅ DONE (HEAD)** *(1 долг размера 943L)* | **95%** | `HEAD` (`6efc5d7477`) | Работает на единой очереди; плановая нарезка `OfflineSyncGuardModal.tsx` (`943L`) в `F8`. |
| **F2** | `F2-A` 6-Layer CSS DAG | `✅ DONE` | **✅ DONE (HEAD)** *(5 678 `!important`)* | **95%** | `HEAD` (`022b36e102`) | Каркас DAG чистый (`check:css-tokens=0`), но из `1 287` CSS лишь `15` с `@layer`; снос `!important` (`5 678`) завязан на `F2-C`/`S4`/`F8`. |
| **F2** | `F2-B` UI Kit (15+ примитивов) | `✅ DONE` | **✅ DONE (HEAD)** *(+`VirtualList`/`Kanban`)* | **100%** | `HEAD` (`098fabbc6c`) + `worktree` | Расширен до 18 примитивов (`DenteVirtualList`, `DenteKanbanBoard`, `EmptyStateIllustration` в worktree). |
| **F2** | `F2-C` Миграция экранов (Срезы 1–4) | `✅ DONE` | **🟡 PARTIAL** *(`83.1%` кнопок, `100%` таблиц)* | **84%** | `HEAD` (`03fb616faa`, `6d0e4116f8`) | **`raw_table = 0`**, НО осталось **`1 051` сырых `<button>`** (58% — в `schedule/` `422` + `imaging/` `146`) + **`60` `clinical_admin_secret_leak`** + **`27` `inline_style_token_bypass`**. |
| **F3** | Perf, Bundle Diet & Virtualization | `⏳ / pending` | **🟠 WORKTREE (~80%)** | **80%** | `worktree` (`27` файлов + proofs) | 7 чанков `vite.config.ts`, `DenteVirtualList`, `WebGlContextLeaseManager`, снос `decimal.js`/`react-rnd`/`hammerjs`/`useDynamicVirtualizer` — **но `framer-motion` жив в `11` файлах**, нет `@tanstack/react-virtual` (динамич. высоты), нет замера prod-бандла `<=220 KB gz`. |
| **F4** | 5 Столпов UX & Hotkeys | `⏳ OPEN` | **⏳ OPEN** *(онбординг ушёл в S2-B)* | **15%** | `HEAD` (только `ClinicLaunchWizard` из `S2-B`) | **`HotkeyScopeRegistry.ts` = `0%`**, **`VisitView.tsx:72` `patients[0]` баг жив!**, нет `HotkeysCheatsheetModal`, пакетных операций 5 Столпов и соло-перехода «Приём → Касса». |
| **F5** | Ambient Voice & DENTA AI | `✅ DONE` | **🟡 PARTIAL (HEAD)** *(ядро DONE, реликт жив)* | **88%** | `HEAD` (`e2fc2fa2ce`) | `<DentaAssistantDrawer>` (`581L`) + `<AmbientVisitBar>` (`311L`) + 3 среды в `HEAD`. Хвост: старый `ChairsideCopilotHUD.tsx` (`460L`, `*Rub`) всё ещё жив и вызывается из `CopilotGlobalModals.tsx`. |
| **F6** | APK Diet, Capacitor v8 & Tablet | `✅ DONE` | **✅ DONE (HEAD)** | **97%** | `HEAD` (`121953f7fa`, `0bff19f7a5`) | `public/` `474.67 → 1.53 МБ`, 9 плагинов Capacitor v8, Tablet Chairside, `portalLightweight.css`. Мелкий хвост: `modalBackStack` в `ResponsiveModalSurface`. |
| **F7** | Visual Harness, 10 E2E & Hygiene | `⏳ OPEN` | **⏳ OPEN** | **5%** | `HEAD` (только `visual-audit-pipeline` R2) | `visual-harness.mjs` отсутствует; **`623`** одноразовых capture-скрипта; `docs/proofs/` вырос до **`1.67 ГБ` (`8 582` файла)**; `38` корневых `ctPlanning*.ts`; `3` дубля `tests/e2e/`; 1 проект в `playwright.config.ts`. |
| **F8** | Final Burn-Down & Release 2.0 | `⏳ OPEN` | **🟡 IN PROGRESS (6Г)** | **25%** | `HEAD` (`843a3ed4de`, `50ab00e908`, `8630df5392`) | 6Г фейк-тесты в `0`! Но монолиты `>450L` выросли **`283 → 308`** (`>800L`: `15 → 19`), общий `quality-ratchet` долг `8 875` (`type-assertion: 4 796`, `x!: 772`, `catch: 351`), нет прогона 70-Screen X-Ray на `0`. |
| **F9** | `F9-A` Chart System + `F9-B` 6 графиков | `✅ DONE` | **🟡 PARTIAL (HEAD — 4 из 6 графиков!)** | **72%** | `HEAD` (`098fabbc6c`, `6054b4abc8`) | 4 экрана аналитики/маркетинга подключены. **НЕ сделаны 2 из 6 чартов:** (1) `PnlRevenueSection` (0 Waterfall, сырой `box.boxType`, `*Rub`), (2) `DoctorShiftEarningsCard` (`218L` inline-style, `*Rub`, 0 `DenteSparkline`/30d графика врача). `recharts` продублирован в корневом `package.json`. |
| **F10** | `F10-A` Craft/Motion + `F10-B` Branding/Showcase | `✅ F10-B / 🟠 F10-A` | **✅ `F10-B` (`HEAD`, `VisualQA R2 10/10 ACCEPT`) / 🟠 `F10-A` (wt, QA ACCEPT)** | **92%** | `F10-B`: этот коммит (`41`f + `10` PNG); `F10-A`: `worktree` | **`F10-B` в `HEAD`:** `ClinicBrandingProvider`, `PatientShowcaseStudio`, `PublicBudgetSignPage` (`266L`), `brandingRoutes`. **Остаток:** коммит `F10-A` с `F3`/`F11-B` + `ClinicBrandingProvider` в `DentePrintHeader`. |
| **F11** | `F11-A` Print / `F11-B` Workspaces / `F11-C` Craft | `A ✅ / B,C ⏳` | **🟡 A (HEAD 80%) + 🟠 B (WORKTREE 90%) + ⏳ C (0%)** | **55%** | `A`: `HEAD` (`a6141bed2d`); `B`: `worktree` (`24`f); `C`: `—` | **A:** `2` регрессии `useDocumentBrandingStore()`, `22` файла с `window.open/document.write`, `46` `@media print`. **B:** Darkroom 2×1, 3-кол. Чат, `DenteKanbanBoard`, `BulkPriceAdjuster` в worktree (нужен коммит). **C (`Delight Layer`):** **`0%`** (`DenteContextMenu`, `smartClinicSearch`, `DenteMaskedInput`, `CopyableValue`, `useUnsavedGuard` не созданы). |
| **S1–S3** | `S1` Core + `S2` Onboarding + `S3-A` Shell | `✅ DONE` | **✅ S1 / 🟡 S2-B (92%) / 🟡 S3-A (88%)** | **93%** | `HEAD` (`098fabbc6c`, `f824d1eb86`, `1df3f00c5e`) | `ClinicLaunchWizard` (`688L`) + 14 треков + `SettingsWorkspaceShell` + поиск `Ctrl+K` в `HEAD`. Хвосты: мёртвый `RapidLaunchWizard` (`316L`), двойной бэкап/аудит и `SettingsImportsTab` в `SettingsSectionContent`. |
| **S4–S6** | `S4` Domains/Testers + `S5` IPC/Mobile + `S6` IT-Admin | `S4A ✅ / S5A ✅` | **✅ S4-A (wt, ждёт L1 коммит) / ⏳ S4-B (0% UI) / ✅ S5-A / ⏳ S5-B / ⏳ S6** | **48%** | `S5-A`: `HEAD` (`6af0e80ccd`); `S4-A`: `worktree` (Домены 1–5 + снос 6 файлов); `S4-B` API: `2a1fc4585d` | **`components/settings/` всё ещё `654` файла (`89` CSS)!** **`0/10`** серверных тестеров в UI! `SettingsAiTab` старый; `MobileSettingsViewWrapper` удалён, но мобильный HIG `S5-B` не закрыт; `S6` IT-Admin — карточка-заглушка. |
| **M5** | `MigrationWizard 2.0` + снос legacy | `⏳ OPEN` | **🟠 WORKTREE (~75% — legacy не снесён!)** | **75%** | `worktree` (`13` файлов + proofs) | Новый 3-путевой `MigrationWizard` + `migrationModules/*` (Autopilot/Quiz/Expert/Quarantine/Act) написаны, **но `SettingsImportsTab.tsx` (`461L`), `38` файлов `imports/` и `apps/api/src/routes/smartImports.ts` (`482L`) НЕ удалены и всё ещё смонтированы в UI!** |

---

### 0.3. Главные 7 системных корневых разломов на `03.12.2026` (взгляд архитектора)

Вместо сотен локальных тикетов все найденные проблемы фронта, настроек и миграционного UI сводятся ровно к **7 системным корневым слоям**:

1. **Системный разлом №1 — Разрыв между «Новым Бэкендом `Horizon-B`» и «Старым Фронтовым Data Layer»:** бэкенд `2a1fc4585d` уже предоставляет `/api/bootstrap`, `ETag /api/catalogs/*`, keyset-пагинацию и 10 живых тестеров `/api/settings/v2/test-connection/:target`, но фронтенд почти не потребляет эти контракты (`useClinicQuery` в 5 файлах против `943` `fetch()`, `52` `loadDashboard()`, `0/10` тестеров). Пока 5 Столпов не переведены на `useClinicQuery` + `GET /api/bootstrap`, клиника на 10 000 пациентов всё равно будет гонять монолитный `/api/dashboard` на каждый чих.
2. **Системный разлом №2 — «Пробка worktree» из 6 незакоммиченных фронтовых волн (`253` файла):** `F3`, `F10-A`, `F10-B`, `F11-B`, `S4-A`, `M5` физически написаны и лежат на диске вперемешку с `58` файлами `Backend AI V1` и `89` смежными правками. Любая следующая волна поверх грязного worktree без атомарного разбора, прогона `tsc` и коммита L1 создаст каскад конфликтов.
3. **Системный разлом №3 — «Недовыжженная стратификация» (Dual-Stack Tax):** при каждом крупном внедрении новые фасады ставятся поверх старых, а старые слои оставляются «на всякий случай»: `DentaAssistantDrawer` + `ChairsideCopilotHUD` (`460L`), `ClinicLaunchWizard` + `RapidLaunchWizard` (`316L`), `MigrationWizard 2.0` + `SettingsImportsTab` (`461L` + `38` файлов `imports/`), `SettingsWorkspaceShell` + `654` файла `components/settings/` (`89` CSS), `DentePrintEngine` + `22` файла `window.open().document.write()`, `02-motion.css` + `framer-motion` (`11` файлов). Из-за этого объём прод-кода фронта вырос до **`1 013 765` строк** (`+32.8K` с 28.11), а монолитов `>450L` стало **`308`** (`+25`!).
4. **Системный разлом №4 — Оставшийся «длинный хвост» UI Kit и Auth-периметра (`F2-C` tail):** `1 051` сырая кнопка (`68%` локализованы в 5 папках: `schedule` `422`, `imaging` `146`, `diagnostics` `72`, `emergency` `38`, `anesthesia` `37`) и **`60` утечек `clinical_admin_secret_leak`** (`settings` `19`, `patients` `15`, `communications` `7`, `schedule` `5`), а также **`5 678 !important`** в `1 272` неслойных CSS-файлах.
5. **Системный разлом №5 — Недоделанные продуктовые «крючки» для врачей, владельцев и power-user'ов (`F4` + `F9-B` tail + `F11-C`):** отсутствуют сквозной `HotkeyScopeRegistry` (`F4`), контекстные меню ПКМ (`DenteContextMenu`), сквозной транслит-поиск (`smartClinicSearch`), умные маски (`DenteMaskedInput`), P&L Waterfall и личный 30-дневный график заработка врача (`F9-B`), а `VisitView.tsx:72` всё ещё открывает `patients[0]` на «Экстренный приём».
6. **Системный разлом №6 — Незакрытый контур Настроек и ИТ-Эксплуатации (`S4-B` + `S5-B` + `S6`):** 163 файла мессенджеров (в т.ч. `111` файлов `telegram/`), старый `SettingsAiTab`, двойной аудит/бэкап, `0/10` тестеров в UI, отсутствие мобильного HIG для всех 9 разделов и пустая заглушка `IT-Admin` (без Сейфа секретов, JSON-клона филиала, 7 очередей/DLQ и Diagnostics ZIP).
7. **Системный разлом №7 — Инфраструктурный долг верификации (`F7` + 70-Screen X-Ray):** `275` активных записей в `DEFECT_LEDGER.json` (`33 P0`, `148 P1`), `1.67 ГБ` исторических PNG в `docs/proofs/` (`8 582` файла), `623` одноразовых capture-скрипта и отсутствие единого `visual-harness.mjs` + 4-проектного `playwright.config.ts` делают регрессионный контроль дорогим и несистемным.

---

## РАЗДЕЛ 1. СИСТЕМНЫЙ ИНСТРУМЕНТАЛЬНЫЙ ФОРЕНЗИК FRONTEND (`F1 → F11`)

### 1.1. Эволюция ключевых метрик Frontend (`28.11 → 02.12 → 03.12`)

| Метрика (`apps/web/src/**`) | `28.11` (Baseline) | `02.12` (`6efc5d7477`) | `03.12` (Диск `ebc1c2f907` + wt) | Системная оценка |
|---|---:|---:|---:|---|
| Прод `.ts/.tsx` файлов / строк кода | `8 130` / `980 966L` | `8 100` / — | **`8 156` / `1 013 765L`** | 🔴 Код перешагнул **1 млн строк** из-за Dual-Stack (старое не сносится при создании нового). |
| Монолиты `> 450L` / `> 600L` / `> 800L` | `283` / `81` / `15` | — | **`308` / `90` / `19`** | 🔴 Рост монолитов! Топ: `ModalOrchestrator` (`1107L`), `OfflineSyncGuardModal` (`943L`), `Omnibar` (`856L`), `useHardwareSettings` (`830L`), `ChairOccupancyReport` (`827L`). |
| `useQuery`/`useClinicQuery` + `useMutation` (вне `lib/query`) | `1` + `1` (`1`f) | `1` + `1` (`2`f) | **`8` + `9` (`5` файлов)** | 🔴 Из `5` файлов `3` — новые `settings-onboarding`. **5 Столпов CRM = `0%` на React Query!** |
| Прямые `fetch()` / `loadDashboard()` в прод-коде | `920` / `51` (`29`f) | `913` / `52` (`30`f) | **`943` (`472`f) / `52` (`30`f)** | 🔴 Прямых `fetch()` стало на `+23` больше! Мега-эндпоинт `loadDashboard()` не расчленён. |
| Неселективные Zustand `use*Store()` | `79` файлов | `0` файлов (в wt) | **`2` файла** | 🟡 Регрессия в `F11-A` (`DentePrintDocument.tsx`, `DentePrintHeader.tsx` → `useDocumentBrandingStore()`). |
| Сырые `dente*` `CustomEvent` | `177` (`83`f) | `6` (`4`f) | **`6` (`4`f)** | 🟢 Стабильно на хвосте (`useDentalLabStudioState`, `useScheduleShortcuts`, `questProgressStateMachine`, `globalUndoRollbackStack`). |
| Потребители `components/ui/` (вне `ui/`) | `0` | `5` | **`1 765` файлов** | 🟢 Колоссальный прорыв `F2-C`! |
| `raw_button_outside_ui_kit` / `raw_table_outside_ui_kit` | `6 227` / `99` | `6 201` / `99` | **`1 051` / `0`** | 🟢 Таблицы `100%` закрыты! 🟡 Кнопки: `-83.1%`, остаток `1 051` (`58%` в `schedule`+`imaging`). |
| `clinical_admin_secret_leak` / `inline_style_token_bypass` | `101` / `33` | — | **`60` / `27`** | 🟡 Системный хвост безопасности (`settings` 19, `patients` 15, `communications` 7, `schedule` 5). |
| CSS-файлов / с `@layer` / `!important` | `1 286` / `5` / `6 060` | `1 284` / `10` / `5 992` | **`1 287` / `15` / `5 678`** | 🟡 Количество CSS не падает (`137 971L`), `!important` снизился лишь на `-6.3%`. |
| Потребители `components/ui/charts/` | `0` | `0` | **`6` файлов** (`4/6` экранов) | 🟡 Закрыто `4` из `6` целевых графиков `F9-B` (пропущены P&L Waterfall и Заработок врача). |
| `window.open("", "_blank")` / `@media print` блоков | `165` / `83` | — | **`22`** *(+1 движок)* / **`46`** (`34`f) | 🟡 `DentePrintEngine` в `28` файлах, но `sanpin/` (`10`f) и ещё `12` файлов всё ещё на `window.open`. |
| `apps/web/public/` размер / `android/.../assets/public/` | `474.67 МБ` | `438.9 МБ` | **`1.53 МБ` / `0.25 МБ`** *(raw src)* | 🟢 Победа `F6`: `-99.7%` веса статики (`auth-art`: `78.5 МБ → 163 КБ`). |
| `docs/proofs/` / `scripts/` (capture-скрипты) | `1 636 МБ` / `1 047` | `1 637 МБ` / `614` | **`1 670.7 МБ` (`8 582`f) / `623`** (`1 940` всего) | 🔴 Репозиторий продолжает пухнуть на PNG-пруфах и одноразовых скриптах (`F7` не начат). |

---

### 1.2. Глубокий архитектурный разбор по каждой волне (`F1 → F11`)

#### `F1` — Единый Data Layer, `ModalOrchestrator` и Outbox (`F1-A: 35%`, `F1-B: 90%`, `F1-C: 95%`)
- **Главная архитектурная дыра (`F1-A` — «двигатель на стенде, а не под капотом»):**
  - Библиотека `apps/web/src/lib/query/` (`clinicQueryKeys`, `useClinicQuery`, `useClinicMutation`, `idbQueryPersister`) и серверные эндпоинты `Horizon-B` (`2a1fc4585d`: `apps/api/src/routes/bootstrapRoutes.ts`, `catalogsRoutes.ts` с `ETag`, keyset `/patients` и `/invoices`) **уже существуют по обе стороны HTTP-границы**, но **не соединены в 5 Столпах** (`ScheduleView`, `VisitView`, `PatientsView`, `TreatmentPipeline`, `FinanceView`).
  - Единственные потребители React Query во всём фронтенде (`5` файлов): `useTaxDeduction.ts` (1 `useQuery`), `useDocumentStudioSignAndIssue.ts` (1 `useMutation`), и 3 новых файла настроек/онбординга (`useOnboardingV2Queries.ts`, `BranchesCrudCard.tsx`, `useSettingsV2.ts`).
  - Вне их — `GET /api/bootstrap` вызывается **`0` раз в прод-коде**, `GET /api/catalogs/*` — только в `OdontogramStampPalette.tsx` (и тестах), а `loadDashboard()` дёргается **`52` раза в `30` файлах** поверх **`943` прямых `fetch()`**.
  - **Вывод для плана:** необходимо выделить явную волну **`F1-D (Data Layer Cutover)`** — перевод 5 Столпов и `useAppLogic` на `useClinicBootstrapQuery` + доменные `useClinicQuery` + `useClinicMutation` с физическим сносом `loadDashboard()`-перезагрузок и дублирующего стейта.
- **`F1-B` и `F1-C` — зрелое ядро с двумя монолитами:**
  - `ModalOrchestrator.tsx` (`1 107L`, несмотря на вынос `modalOrchestratorHelpers.ts` `413L`) и `OfflineSyncGuardModal.tsx` (`943L`) возглавляют антирейтинг монолитов фронтенда (`#1` и `#3`). Оба имеют здоровое зерно, но нуждаются в табличном реестре lazy-студий (`ModalOrchestrator` → `<= 250L` оркестратор + декларативный реестр) и разрезке `OfflineSyncGuardModal` в `F8`.
  - Осталось `4` файла с `6` сырыми `dente*` событиями (`useDentalLabStudioState.ts`, `useScheduleShortcuts.ts`, `questProgressStateMachine.ts`, `globalUndoRollbackStack.ts`) и `1` `StandaloneClinicalBundlesHost.tsx` (`90L`).

#### `F2` — CSS DAG (`F2-A: 95%`), UI Kit (`F2-B: 100%`) и Миграция экранов (`F2-C: 84%`)
- **Честная оценка `F2-C` («Срез 1–4 DONE» на бумаге vs `1 051` кнопка на диске):**
  - Выполнена колоссальная работа (`1 765` файлов подключены к `components/ui/`, `raw_table_outside_ui_kit = 0`), но объявлять `F2-C` полностью закрытым преждевременно: в `check:ui-purity` остались **`1 051` сырых `<button>`** (`371` файл), **`60` `clinical_admin_secret_leak`** и **`27` `inline_style_token_bypass`**.
  - **Системная локализация остатка (концентрация вместо распыления):** `68%` всех оставшихся сырых кнопок сидят всего в **5** доменах — `components/schedule/` (**`422`** кнопки — в основном `roster/*` и `toolbarModules/*`), `components/imaging/` (**`146`**), `components/diagnostics/` (**`72`**), `components/emergency/` (**`38`**) и `components/anesthesia/` (**`37`**), а `77%` утечек `clinical_admin_secret_leak` — в `components/settings/` (`19`), `patients/` (`15`), `communications/` (`7`), `schedule/` (`5`). Это закрывается одним целевым пакетом **`F2-C Slice 5 (Tail Closure & Ratchet=0)`**.
- **CSS-энтропия (`F2-A` tail):** `styles/index.css` чистый (`@layer tokens, base, legacy, components, utilities, overrides;`, `06-print-a4.css` и `07-tablet-chairside.css` в `@layer overrides`, `02-motion.css` импортирован в `02-base.css`), но вокруг него всё ещё живут **`1 272` неслойных компонентных CSS-файла** (`137 971L`, `5 678 !important`). Системное сокращение `!important` должно идти не механическим удалением, а отказом от legacy CSS-файлов по мере консолидации доменов (`S4`, `F8`).

#### `F3` — Performance, Bundle Diet & Virtualization (`🟠 WORKTREE ~80%`)
- **Что реально сделано в worktree (`27` файлов + `docs/proofs/f3-perf-virtual/`):**
  - `apps/web/vite.config.ts` переписан на **7 целевых доменных чанков** (`vendor-react`, `vendor-query-state`, `vendor-icons`, `chunk-imaging-3d`, `chunk-finance-docs`, `chunk-clinical-core`, `chunk-backoffice` + `chunk-analytics-charts`) с `modulePreload` фильтром для 4 ГБ/HDD.
  - Из `apps/web/package.json` удалены мёртвые тяжеловесы **`decimal.js`**, **`react-rnd`**, **`hammerjs`**; снесён самописный `useDynamicVirtualizer.ts`.
  - Введён единый **`DenteVirtualList`** (`virtualWindowMath.ts`, `MAX_RENDERED_WINDOW_ROWS = 28`) и подключён в `PatientsMasterList`, `InvoicesList`, `FinanceLedger`, `AuditLogsPanel`, `DocumentRegistryTab`, `WarehouseStockTable`.
  - Создан **`WebGlContextLeaseManager.ts`** (`154L`, `apps/web/src/components/imaging/webgl/`) и подключён в `dental3dSceneEngine.ts` + `CbctVolume3DViewport.tsx` + `CbctVolumeGlContextCore.ts`, починены утечки `lanHeartbeatEngine.ts` и `useImagingPreviewBlob.ts`.
- **Доказанные пробелы `F3`, которые нельзя заметать под ковёр:**
  1. **`framer-motion` (`^12.42.2`) НЕ удалён!** Он остался в `apps/web/package.json` и активно импортируется в **`11` прод-файлах**: `Omnibar.tsx` (горячий корневой компонент!), `SmartParsePreview.tsx` и `9` файлах `components/leads/*`. Это прямо противоречит ТЗ `F3` и `F10-A` («0 `framer-motion`, только GPU CSS `02-motion.css`»).
  2. **Виртуализация без динамических высот:** `@tanstack/react-virtual` так и не установлен — вместо него `DenteVirtualTable` (`264L`) и `DenteVirtualList` используют оконный расчёт с **фиксированным `rowHeightPx`**. Для таблиц с 1-строчными записями это быстро и легковесно (`0` зависимостей!), но для карточек с переменной высотой (история визитов, чаты, длинные дневники в `Horizon v3`) фиксированный шаг даст артефакты скролла.
  3. **Нет финального коммита и prod-замера бандла** (`Initial JS <= 220 KB gz`, `Initial CSS <= 45 KB gz`, верификация исчезновения 7.9 МБ `workspace-ui-labels` чанка после сборки L1).

#### `F4` — 5 Столпов UX & Power-User Hotkeys (`⏳ OPEN — 15%`)
- Часть про стартовый онбординг успешно вынесена и закрыта в `S2-B` (`ClinicLaunchWizard.tsx`).
- **Вся остальная волна `F4` практически не начиналась:**
  - `apps/web/src/lib/hotkeys/HotkeyScopeRegistry.ts` **не существует (`null`)**, `HotkeysCheatsheetModal` (`Shift+?`/`F1`) отсутствует; хоткеи остаются фрагментированными.
  - **Доказанный P0-баг анти-автоподбора всё ещё в `HEAD`:** [`apps/web/src/VisitView.tsx:70-74`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/VisitView.tsx#L70-L74) на «Экстренный приём» (`onEmergencyIntake`) по-прежнему молча выбирает **случайного `s.dashboard?.patients?.[0]`**!
  - Не реализованы сквозной соло-переход «Завершить приём → Принять оплату в 1 действие» без метания между вьюшками и системные пакетные операции 5 Столпов (подтверждение дня в расписании, пакет первичных документов, пакетный перенос выделенных зубов Wheeler → 3-Tier план).

#### `F5` — Ambient Voice & Единый DENTA AI (`🟡 PARTIAL HEAD — 88%`)
- **Сильное ядро в `HEAD` (`e2fc2fa2ce`):** `<DentaAssistantDrawer>` (`581L`, Agent-First + Chat, 3 среды `web_browser | desktop_native | android_capacitor` с изоляцией `DESKTOP_DENIED`), `<AmbientVisitBar>` (`311L`, встроен в `VisitViewPanel` и `MobileChairsideVisitWorkspace`), `CopilotStudioModal.tsx` сжат до `27L` совместимого адаптера, сквозной Gemini-голос и Zero `8zg` верифицированы.
- **Системный хвост Dual-Stack:** старый **`ChairsideCopilotHUD.tsx` (`460L`)** со своей отдельной механикой пресетов (`CLINICAL_PRESETS`), локальным `priceRub` (`:85`) и вызовом из `components/copilot/host/CopilotGlobalModals.tsx` всё ещё не упразднён и держит 2 параллельных AI HUD-контура. По графу `codebase-memory` (`search_graph max_degree: 0`), `ChairsideCopilotHUD.handleSendPrompt` и ряд обработчиков в `components/copilot/cards/*` (`CopilotDdiSafetyCard` — к тому же нарушает дух 8y!) уже фактически осиротели.

#### `F6` — APK Diet, Capacitor v8, Tablet & Порталы (`✅ DONE HEAD — 97%`)
- Один из самых чистых и честных результатов всей кампании (`121953f7fa`, `0bff19f7a5`): `apps/web/public/` сжат с `474.67 МБ → 1.53 МБ`, `radiology/` и ONNX `models/` вынесены на серверный streaming, `auth-art/` сжат до `163 КБ`, Capacitor v8 + 9 плагинов в `apps/web/package.json`, `07-tablet-chairside.css` (`249L`) в `@layer overrides`, `PublicPortalSurfaceContainer` + `portalLightweight.css`. Единственный технический хвост — подключение `modalBackStack` (Android Hardware Back) непосредственно внутри `ResponsiveModalSurface.tsx`.

#### `F9` — DataViz 1.0 & 6 клинических графиков (`🟡 PARTIAL HEAD — 72%`)
- **Разоблачение «6 из 6» (`6054b4abc8`):** библиотека `components/ui/charts/` (`F9-A`) отличная, но в `F9-B` реально подключены **только 4 из 6 клинических графиков**:
  1. ✅ Финансовый пульт (`ExecutiveFinancialSummary.tsx` — но внутри всё ещё встречаются `*Rub` поля);
  2. ✅ Загрузка кресел и неявки (`ChairOccupancyReport.tsx`, подключён `NoShowHeatmapData` — но сам файл разросся до **`827L`**, #17 в антирейтинге монолитов!);
  3. ✅ Воронка куратора (`CuratorConversionFunnel.tsx` + `MarketingFunnelStagesChart.tsx`);
  4. ✅ Маркетинг ROMI (`MarketingRomiTable.tsx`);
  5. ❌ **P&L Waterfall (`PnlRevenueSection.tsx` / `ManagerialPnlDashboardModal.tsx`):** `0` вызовов `DenteComposedPnlChart` во всём прод-коде! В [`PnlRevenueSection.tsx:34,78,156`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/finance/pnl/dashboardModules/PnlRevenueSection.tsx#L76-L80) всё ещё торчит сырой энум `{box.boxType}` и конвертация float `rublesToKopecks(dept.revenueRub)`.
  6. ❌ **Личный дашборд врача и KPI-спарклайны Смены (`DoctorShiftEarningsCard.tsx` + `ShiftView` + `useDoctorWalletLogic.ts`):** `0` вызовов `DenteSparkline` во всём прод-коде! [`DoctorShiftEarningsCard.tsx:31-180`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/shift/cashSection/DoctorShiftEarningsCard.tsx#L31-L180) целиком остался на старых `style={{ ... }}` с `totalRevenueRub`/`estimatedDoctorPayoutRub` и без 30-дневного графика заработка врача (при том что серверный `/api/doctor/my-earnings?range=30d` уже готов в `B3-B`!).
- Также `"recharts": "^3.10.1"` до сих пор продублирован в корневом `package.json` (кроме `apps/web/package.json`).

#### `F10` — Visual Craft, Motion (`F10-A`), White-Label & Showcase (`F10-B`) (`🟠 WORKTREE ~85%`)
- **Реально написано в worktree (`72` файла + `f10a-motion-craft/` + `f10b-branding-showcase/`):**
  - `F10-A`: создан `styles/layers/02-motion.css` (`196L`, подключён в `02-base.css:9`, `@layer tokens` + `@layer components` + `0.001ms` для `.low-spec-mode`), `EmptyStateIllustrations.tsx`, переработаны 15+ `*EmptyState.tsx`, карточки расписания (`AppointmentGridCard`, `GridAppointmentHoverHud`, `ScheduleCurrentTimeIndicator` без `animate-pulse`).
  - **`F10-B` (`✅ DONE` в `main`, `VisualQA R2 10/10 ACCEPT`):** создан `ClinicBrandingProvider.tsx` (`570L`, WCAG `getContrastRatio` проверка, 17 файлов-потребителей — `AuthHub`, `UserLoginContainer`, `LoungeHeader`, `WaitingLoungeSignage`, `MobileCheckinHeader`, `TelegramMiniAppView`, `PublicBookingPage`, `PublicBudgetSignPage`), создан `PatientShowcaseStudio.tsx` (`602L`), декомпозирован `PublicBudgetSignPage.tsx` (`807L → 266L`, `PROCEDURE_TITLE_MAP` с чужим брендом `straumann` выжжен полностью!), фиксы Round 2 `BeforeAfterSplitSlider` (`100%` ширина/высота, 1-строчный тулбар `390px`, пилюли выбора зубов).
- **Что осталось до закрытия `F10`:** аудит диффа и коммит L1 `F10-A` (стык с `F3`/`F11-B`), удаление `framer-motion` (`F3`), и `ClinicBrandingProvider` на `DentePrintHeader` (сейчас печать ещё читает `useDocumentBrandingStore()` напрямую!).

#### `F11` — Swiss Print Kit (`F11-A: 80% HEAD`), Спецпространства (`F11-B: 90% worktree`) и Delight Craft (`F11-C: 0%`)
- **`F11-A` (`a6141bed2d`):** мощный `DentePrintEngine.ts` (`749L`) + `06-print-a4.css` (`504L`) + 5 печатных примитивов внедрены в `28` модулей, обрезка `stages.slice(0,2)` снята. **Но остались 3 системных хвоста:** (1) **2 регрессии неселективного Zustand** (`useDocumentBrandingStore()`) в `DentePrintDocument.tsx` и `DentePrintHeader.tsx`; (2) **`22` прод-файла** (из них **`10` в `components/sanpin/`**, плюс `shift`, `cbct`, `collage`, `warranty`, `roster`, `prices`, `payroll`) всё ещё используют `window.open("", "_blank") / document.write()`; (3) **`46` блоков `@media print`** в `34` legacy CSS-файлах ещё не схлопнуты в `06-print-a4.css`.
- **`F11-B` (Worktree, `24` файла + `f11b-darkroom-chat-kanban/`):** созданы `ImagingDarkroomComparisonGrid.tsx` (`data-radiology-darkroom`), `PatientChatContextPane.tsx`, `TopAmbientCallCapsule.tsx`, `DenteKanbanBoard.tsx` (`335L`, подключён в `LeadsKanbanBoardGrid` и `PipelineBoard`), `BulkPriceAdjusterSheet.tsx` (подключён к `/api/pricelist/bulk-adjust` в `PricelistStudioModal` и `PricesCatalogSection`), тест `f11bWorkspaces.test.tsx`. Требуется коммит L1 и проверка на 4-State.
- **`F11-C` (`Delight Layer` — `0%`):** ни один из 5 системных craft-примитивов (`DenteContextMenu.tsx`, `smartClinicSearch.ts`, `DenteMaskedInput.tsx`, `CopyableValue.tsx`, `useUnsavedGuard.ts`) не создан; транслит-поиск всё ещё заперт в `patients/patientSearch/keyboardTranslit.ts`.

#### `F7` & `F8` — Инженерная гигиена, Visual Harness и Burn-Down (`F7: 5%`, `F8: 25%`)
- **Светлая сторона (`F8` 6Г):** фейк-тесты в `quality-ratchet` полностью выжжены (`phantom=0`, `source-grep=0`, `weak-only=0`, `size-assertion=0`, `mock-under-test=0`), `type-assertion` снижен на `-1 041` (`5 837 → 4 796`), `as Record` на `-191` (`404 → 213`), 3 класса `catch` на `-238` (`589 → 351`).
- **Тёмная сторона (`F7` не начат):** `scripts/visual-harness.mjs` отсутствует, в `scripts/` **`1 940`** файлов (`623` одноразовых `capture_*/take_*/recapture_*/snap_*`), в `docs/proofs/` скопилось **`1 670.72 МБ` (`8 582` файла)**, `38` файлов `ctPlanning*.ts` лежат в корне `apps/web/src/`, `3` дубля `tests/e2e/*` в корне, а `apps/web/playwright.config.ts` всё ещё содержит только 1 desktop-проект.

---

---

## РАЗДЕЛ 2. СИСТЕМНЫЙ ФОРЕНЗИК ONBOARDING, SETTINGS (`S1 → S6`) И MIGRATION UI (`M5`)

### 2.1. Честная сверка состояния подсистемы (`01.12 → 03.12`)

| Метрика Onboarding / Settings / Migration UI | `01.12` (Blueprint) | `03.12` (Диск: `HEAD` + wt) | Архитектурный диагноз |
|---|---:|---:|---|
| Файлы `apps/web/src/components/settings/**` (CSS) | `652` (`89` CSS) | **`654` (`89` CSS)** | 🔴 Консолидация `652 → ~105` физически **не началась**: `S3-A` и `S4-A` построили чистый фасад `features/settings-onboarding/` (`35` файлов), но оставили старые микро-папки на месте (`telegram/` `111`, `clinic/` `46`, `hardware/` `42`, `imports/` `38`, `mobile/` `29`, `doctor/` `25`, `pricesTab/` `19`). |
| Файлы `features/settings-onboarding/**` | `0` | **`35`** (`14` onboarding, `10` shell, `11` sections S4-A) | 🟢 Здоровый новый каркас (`SettingsWorkspaceShell`, `ClinicLaunchWizard`, `S4-A` домены 1–5). |
| Навигаторы настроек / 8-шаговый мастер | `4` навигатора / `2` мастера | **`1` `SettingsWorkspaceShell` / `1` `ClinicLaunchWizard`** | 🟢 `OnboardingWizardModal`, `useOnboardingLogic`, `TopBarOnboardingStrips`, `Owner/Admin/DoctorSettingsSection`, `SettingsSecurityAndBackupTab`, `MobileSettingsViewWrapper` — **физически снесены (`git rm`)**. 🟡 Остался 1 реликт `RapidLaunchWizard.tsx` (`316L`, `0` реальных вызовов). |
| Ролевые 60-сек треки (`trainingTourModules/tracks/`) | `3` трека | **`14` треков** *(все 12 ролей + `soloDoctor` + `imagingDiagnostics`)* | 🟢 Полностью закрыто в `S2-B` (`f824d1eb86`) + `RoleWelcomeSheet` + `TrainingSandboxBanner`. |
| Потёмкинские сторы / запрещённые калькуляторы | `deepClinicalSettingsStore`, `DoctorAnesthesiaToxicityCalculator` | **`0`** *(снесены в worktree `S4-A`!)* | 🟠 Физически удалены (`D`), но ещё не закоммичены в `HEAD`. |
| Подключённые серверные тестеры `/api/settings/v2/test-connection/:target` | `0 / 10` (не было API) | **Бэк `10 / 10` (`2a1fc4585d`), Фронт `0 / 10`!** | 🔴 **Системный разрыв `S4-B`:** все 10 тестеров готовы на сервере (`kkt`, `printer`, `radiology_bridge`, `messengers`, `telephony`, `acquiring`, `ai_voice`, `dadata`, `backup_storage`, `cloud_relay`), но во всём `apps/web/src` — ровно **`0`** вызовов `/api/settings/v2/test-connection`! |
| Утечки `clinical_admin_secret_leak` в `components/settings/` | `40+` | **`19`** | 🟡 Крупнейший оставшийся очаг `clinical_admin_secret_leak` по всему фронтенду (`19` из `60`). |
| Миграционный UI (`MigrationWizard` vs `SettingsImportsTab`) | `3` конкурирующие системы | **`MigrationWizard 2.0` (wt) + живой `SettingsImportsTab` (`461L`)** | 🟠 В worktree `M5` написан полноценный 3-путевой мастер (`Autopilot/Quiz/Expert/Quarantine/Act`), но `SettingsSectionContent.tsx:247-257` всё ещё держит `SettingsImportsTab` в `<details>`, а `imports/` (`38`f) и `apps/api/src/routes/smartImports.ts` (`482L`) не снесены! |
| `IT-Admin & Pro Console` (`S6`) | `0%` | **Заглушка (`18` строк в `SettingsSectionContent.tsx:262-281`)** | ⏳ Рендерит статичную карточку + `SettingsRegistryFieldList` + `AuditHistory`. Нет Сейфа секретов UI, нет JSON/YAML Branch Clone Diff, нет панели 7 очередей/DLQ, нет Webhooks Replay, нет 1-клик Diagnostics ZIP. |

---

### 2.2. Поволновой системный разбор `S1 → S6` и `M5`

#### `S1` (`✅ DONE HEAD`) & `S2` (`S2-A ✅`, `S2-B 92% HEAD`) & `S3-A` (`88% HEAD`)
- **`S1-A/B` и `S2-A` — прочный, верифицированный фундамент:** `143` ключа `SETTINGS_REGISTRY`, `0310_*` (`6` таблиц с `FORCE RLS`), `KeyRing`, `ClinicSecretVaultService`, `staff_sessions` отзыв, `Onboarding v2` API и `is_training_sandbox` изоляция в `HEAD`.
- **`S2-B` (`f824d1eb86`):** `ClinicLaunchWizard.tsx` (`688L`), 14 треков в `trainingTourModules/tracks/`, `ProgressiveSetupChecklistWidget`, `RoleWelcomeSheet`, `TrainingSandboxBanner` реально подключены в `ModalOrchestrator` и `AppSidebar`. **Единственные структурные хвосты:** (1) `RapidLaunchWizard.tsx` (`316L`) остался мёртвым реликтом в `components/onboarding/` (`0` живых вызовов, только реэкспорт в `index.ts` → `git rm` по 2FP); (2) сам `ClinicLaunchWizard.tsx` (`688L`) уже выше оптимума `200–500L`.
- **`S3-A` (`1df3f00c5e`):** `SettingsWorkspaceShell.tsx` (`472L`), `SettingsSearchBar` (`233L`), `SettingsScopeSelector` (`183L`), `SettingsDirtySaveBar` (`79L`), `useSettingsV2.ts` (`525L`, честно на `useClinicQuery`/`useClinicMutation`!) и поиск по `SETTINGS_REGISTRY` прямо из `Omnibar` (`Ctrl+K`) работают в `HEAD`.
- **Разоблачение `S3-A` / `SettingsSectionContent.tsx`:** в [`SettingsSectionContent.tsx:213-259`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/features/settings-onboarding/shell/SettingsSectionContent.tsx#L213-L259) до сих пор сохранены 3 старые патологии из `GAP-10`:
  1. Подвкладка `backup` рендерит сразу **два** компонента бэкапов (`OfflineBackupVaultPanel` + `SettingsAuditTab settingsTab="backup"`).
  2. Подвкладка `audit` рендерит сразу **два** аудита подряд (`AuditLogsPanel` + `SettingsAuditTab settingsTab="audit"`).
  3. По графу `codebase-memory` (`search_graph max_degree: 0`), после сноса `AdminSettingsSection`/`OwnerSettingsSection` в `components/settings/` образовался пояс 0-caller сирот (`AdminSubTabContent.tsx`, `AdminMessengersCadenceCard.tsx`, `StaffSecurityTab.tsx`, `DoctorSnilsValidationWidget.tsx`, `InsuranceContractList.tsx`).

#### `S4` — Домены Настроек, 10 Живых Тестеров и Консолидация `654 → ~105` файлов (`🟠 S4-A worktree / ⏳ S4-B 0% UI`)
- **`S4-A` (Домены 1–5 — написано в worktree `21` файл + `s4a-settings-domains/`):**
  - Созданы секции `ProfileSection`, `ClinicAndBranchesSection` (`BranchesCrudCard` `542L`, `ClinicBrandingUploadCard` `427L`), `TeamAndRbacSection` (`GranularRoleMatrixView` расширен до **12 ролей + 3 пресета + `IndividualOverridesCard`** без `&`), `ClinicalSection` (`ClinicalAutonomySection` `660L` поверх PG18 вместо удалённого `deepClinicalSettingsStore.ts`!), `FinanceAndCashboxSection` (панель комиссий вынесена из `SettingsStaffTab` в единый SSOT Финансов), `SovereignPresetConfirmModal.tsx` (честное подтверждение смены масштаба). Удалён запрещённый `DoctorAnesthesiaToxicityCalculator.tsx`.
  - **Структурный недостаток `S4-A`:** новые секции пока выступают тонкими обёртками над старыми `SettingsClinicTab`/`SettingsStaffTab`/`SettingsAccessTab`, поэтому старые микро-файлы (`clinic/` 46, `staff/` 18, `doctor/` 25, `pricesTab/` 19) не консолидированы.
- **`S4-B` (Домены 7–9 + 10 Живых Тестеров + физический снос 400+ микро-файлов — `0%` на фронте!):**
  - Бэкенд [`apps/api/src/routes/settingsV2/connectionTestersRoutes.ts:1-302`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/settingsV2/connectionTestersRoutes.ts#L1-L302) полностью готов (`GET` статусы + `POST /api/settings/v2/test-connection/:target` для всех 10 целей, `defineStreamRoute` вне PG TX, `AbortSignal.timeout(5000)`, сохранение `lastVerifiedAt` в `clinic_encrypted_secrets`).
  - **Что нужно закрыть в `S4-B` на фронте:**
    1. Создать единый переиспользуемый компонент **`<ConnectionTesterCard target={...} />`** (`features/settings-onboarding/shared/`) и подключить все **10** тестеров в разделы Оборудование (`kkt`, `printer`, `radiology_bridge`), Интеграции (`messengers`, `telephony`, `dadata`), Финансы (`acquiring`), ИИ (`ai_voice`), Данные (`backup_storage`) и IT-Admin (`cloud_relay`).
    2. Пересобрать и консолидировать **163 файла мессенджеров** (`telegram/` `111` файлов и `39` CSS + `whatsapp/` + `vk` + `max` + `messengersStyles/` + `messageTemplatesStyles/`) в чистый `sections/integrations/` (~15–18 модулей + `1` CSS в `@layer`).
    3. Перестроить `SettingsAiTab.tsx` → `sections/ai/AiAndVoiceSection.tsx` (единая панель 152-ФЗ режима, BYOK ключей через `ClinicSecretVault` + тестер `ai_voice`, приоритет STT, уровень доверия, память врача из `CopilotSettingsMemoryTab`, квоты).
    4. Объединить дубли бэкапов и аудита в единый `sections/data/DataBackupAuditSection.tsx` и выжечь оставшиеся `19` `clinical_admin_secret_leak` в `components/settings/`.

#### `S5` (`S5-A ✅ DONE HEAD` / `S5-B ⏳ OPEN`) & `S6` (`⏳ OPEN`)
- **`S5-A` (`6af0e80ccd`):** 1:1 паритет Electron `preload.cjs` ⇄ `ipcHandlers.cjs` (+5 новых workstation-каналов), снос SVG-заглушек визиографа, изоляция `clinic_hardware_devices` по `workstationId` (`GAP-05` закрыт). *Техдолг размера:* `useHardwareSettings.ts` разросся до **`830L`** (#15 в списке монолитов).
- **`S5-B` (100% Mobile Apple HIG Настроек — `⏳ OPEN`):** `MobileSettingsViewWrapper.tsx` удалён, но `29` старых файлов `components/settings/mobile/` ещё лежат на диске, а мобильная вёрстка всех 9 разделов внутри `SettingsWorkspaceShell` (`390×844` Grouped List → Push Sub-View без десктопных таблиц и переполнения) не доведена до `0` X-Ray блокеров (на Round 2 домен `settings` — **лидер антирейтинга в `DEFECT_LEDGER.json`: `38` активных дефектов!**).
- **`S6` (`IT-Admin & Pro Console`, Branch Clone, Diagnostics ZIP & 6 E2E — `⏳ OPEN`):** отсутствует как бэкенд-слой (`configBundleExportAndCloneRoutes`, `opsQueuesAndWebhooksRoutes`, `diagnosticsBundleRoutes` поверх `B7` Watchdog), так и полноценный фронтовый `sections/it-admin/ItAdminConsoleSection.tsx` (6 вкладок: Сейф секретов UI, JSON/YAML Branch Clone с Git-style Diff, 7 очередей + DLQ Retry, Паспорта рабочих мест, Вебхуки Replay, Feature Flags & Safe Mode, 1-клик Support Bundle ZIP) + 6 золотых E2E `settings-onboarding/`.

#### `M5` — `MigrationWizard 2.0` и снос legacy `SettingsImportsTab` / `smartImports` (`🟠 WORKTREE ~75%`)
- **Что реально сделано в worktree (`13` файлов + `docs/proofs/m5-migrator/`):** [`MigrationWizard.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/settings/MigrationWizard.tsx) (`270L`) и `migrationModules/*` (`AutopilotTrustScreen`, `HumanClarificationQuizCard`, `ExpertColumnMappingDrawer`, `MigrationSourceChannelPanel`, `QuarantineResolverDrawer`, `ReconciliationActView`, `useMigrationWizardController` `498L` с 64 КБ `file.slice` и `AbortController` для SSE, тест `waveM5OmniMigratorWizard.test.tsx`).
- **Почему `M5` ещё НЕ `✅ DONE`:**
  1. Не закоммичен в `HEAD`.
  2. **Legacy-импорт НЕ удалён:** [`SettingsSectionContent.tsx:248-257`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/features/settings-onboarding/shell/SettingsSectionContent.tsx#L248-L257) всё ещё держит `SettingsImportsTab.tsx` (`461L`) под спойлером `<details>`; на диске лежат **`38` legacy-файлов `components/settings/imports/`**, `10` CSS `migrationStyles/` и **`apps/api/src/routes/smartImports.ts` (`482L`)**!
  3. **Внимание при сносе `smartImports.ts` (ловушка!):** `POST /api/imports/smart/clinic-public-lookup` используется Шагом 1 `ClinicLaunchWizard` (`S2-B`) для автоподбора по ИНН! Перед `git rm smartImports.ts` эндпоинт `/clinic-public-lookup` обязан быть перенесён в `routes/onboarding/` или `routes/settingsV2/` (с сохранением 30-строчного редиректа/алиаса на переходный период).

---

## РАЗДЕЛ 3. РЕНТГЕН `319` НЕЗАКОММИЧЕННЫХ ФАЙЛОВ В WORKTREE (`253` ФРОНТОВЫХ)

Инструментальная классификация всех `319` путей `git status --short` доказывает: в рабочем дереве **нет хаотичного мусора** — там стоят в очереди на ревью и коммит L1 **7 цельных инженерных пакетов**:

| # | Пакет / Волна в worktree | Кол-во путей | Ключевые артефакты и папки пруфов | Статус готовности и главные риски перед коммитом L1 |
|---|---|---:|---|---|
| **1** | **`F3` Perf, Bundle & WebGL** | **27** | `vite.config.ts` (7 чанков), `package.json` (`-decimal/-rnd/-hammer`), `DenteVirtualList`, `WebGlContextLeaseManager`, `PatientsMasterList`, `InvoicesList`, `FinanceLedger`, `AuditLogsPanel`, `docs/proofs/f3-perf-virtual/` | 🟡 Готов на ~80%. **Риск:** `framer-motion` остался в `11` файлах; нужен `tsc` и реальный `vite build` замер бандла. |
| **2** | **`F10-A` Visual Craft & Motion** | **59** | `styles/layers/02-motion.css`, `02-base.css`, `EmptyStateIllustrations`, 15+ `*EmptyState.tsx`, `AppointmentGridCard`, `GridAppointmentHoverHud`, `ScheduleCurrentTimeIndicator`, `AuthArtBackground`, `docs/proofs/f10a-motion-craft/` | 🟢 Высокая готовность. Проверить стык `Schedule` правок с `F2-C Slice 5` (оставшиеся `422` кнопки). |
| **3** | **`F10-B` Branding & Showcase** | **13** | `ClinicBrandingProvider.tsx` (`570L`), `PatientShowcaseStudio.tsx` (`602L`), `PublicBudgetSignPage.tsx` (`267L`), `pages/public/budgetSign/*`, `AuthHub`, `Lounge`, `SelfCheckin`, `TelegramMiniApp`, `docs/proofs/f10b-branding-showcase/` | 🟢 Высокая готовность! Проверить, чтобы `DentePrintHeader` тоже читал `ClinicBrandingProvider` вместо неселективного `useDocumentBrandingStore()`. |
| **4** | **`F11-B` Darkroom / Chat / Kanban / BulkPrice** | **24** | `ImagingDarkroomComparisonGrid`, `PatientChatContextPane`, `TopAmbientCallCapsule`, `DenteKanbanBoard`, `BulkPriceAdjusterSheet`, `f11bWorkspaces.test.tsx`, `docs/proofs/f11b-darkroom-chat-kanban/` | 🟢 Высокая готовность! Проверить стык `PricelistStudioTableView` с `F3` и `LeadsKanban` с `F10-A`. |
| **5** | **`S4-A` Settings Domains 1–5** | **21** | `features/settings-onboarding/sections/*` (`11`f), `GranularRoleMatrixView` (12 ролей), `SovereignPresetConfirmModal`, снос `deepClinicalSettingsStore.ts` + `DeepClinicalSettingsSection` + `DoctorAnesthesiaToxicityCalculator`, `docs/proofs/s4a-settings-domains/` | 🟢 Высокая готовность! Закрывает `GAP-01` и удаляет запрещённый калькулятор 8y. |
| **6** | **`M5` MigrationWizard 2.0** | **13** | `MigrationWizard.tsx`, `migrationModules/*` (9 новых модулей), `waveM5OmniMigratorWizard.test.tsx`, `docs/proofs/m5-migrator/` | 🟡 Ядро готово, но снос `SettingsImportsTab`/`imports/`/`smartImports.ts` (после переноса `clinic-public-lookup`) вынести в дожим `M5-Cleanup` сразу после коммита. |
| **7** | **Смежные фронтовые файлы (`Other_Frontend`)** | **89** | Правки `SettingsView.tsx`, `components/settings/*` (профили, клиника, доступ, бэкапы), `styles/*` (`14`f), `providers/`, `workspaceShellModules/`, `bootErrorBoundary.tsx`, `main.tsx` | ⚠️ **Зона пересечения пакетов #1–#6!** Перед коммитом L1 обязателен единый прогон `typecheck` + `check:ui-purity` + `check:doors` + `audit:dice` и раскладка на 6 чистых Conventional Commits (по волнам), без сброса и смешивания с бэкендом. |
| **8** | **Backend `AI V1` + `Shared` + `Docs`** | **73** | `apps/api/src/ai/**` (`24`f), `routes/**` (`13`f), `migration/**` (`7`f), `db`/`services`/`tests` (`14`f), `packages/shared` (`2`f), `docs/proofs/*` + `.agents/*` (`13`f) | Отдельный бэкенд-коммит L1 (см. параллельный аудит Backend/AI); не смешивать с фронтовыми коммитами. |

> **Критическое предупреждение L1 по `codebase-memory detect_changes`:** граф влияния по грязному worktree (`399` изменённых узлов-семян → `247` затронутых продакшен-вызывателей на 1–2 хопах) показывает горячие стыки в `AppTopBar.tsx`, `AuthArtBackground.tsx`, `OmnichannelOperatorDesk.tsx`, `Dental3DSceneEngine`, `CbctVolumeGlContextCore`, `consentTemplates.ts`, `SettingsAccessTab.tsx` и `SettingsClinicGeneralTab.tsx`. **Очередность коммитов L1 строго:** (1) `Backend AI V1 + Shared` → (2) `F3` → (3) `F10-A` → (4) `F10-B` → (5) `F11-B` → (6) `S4-A` → (7) `M5`, с проверкой `tsc` после каждого батча!

---

## РАЗДЕЛ 4. СИСТЕМНАЯ КЛАСТЕРИЗАЦИЯ 70-SCREEN VISUAL AUDIT PIPELINE (`ROUND_2_REPORT` & `DEFECT_LEDGER.json`)

В [`DEFECT_LEDGER.json`](file:///C:/Clinic_MVP/dental-crm/docs/audits/visual-pipeline/DEFECT_LEDGER.json) зафиксировано **`370`** записей: **`95 FIXED`**, **`6 REOPENED`**, **`269 OPEN`** → итого **`275` активных дефектов** (`33 P0`, `148 P1`, `42 P2`, `52 P3`), из которых `39` — из ручной 9-осевой критики Round 2 (`001..008`) и `236` — из полного 70-Screen X-Ray (`009..093`, `23/276` зелёных кадров на момент замера `02.12`).

**Ключевой архитектурный инсайт (правило рычага 80/20):** пытаться чинить эти `275` дефектов поштучно — безумие. Прямая кластеризация `DEFECT_LEDGER.json` по `zone`, `scopeType`, `domain` и `severity` показывает, что **свыше 82% всех 275 дефектов порождены ровно 6 системными причинами**:

| Кластер (Корневая причина) | Дефектов в леджере | P0 | Где корень (1–3 системных файла вместо 70!) | Каким системным ходом закрывается разом |
|---|---:|---:|---|---|
| **Кластер 1: API HTTP 500 + React Key + Splash Timeout (`runtime_console_or_http_error` + `splash_screen_captured` + `xray_navigation_error`)** | **31** *(19+7+4 R2 + 1 nav)* | **31** *(94% всех P0!)* | 5 конкретных бэкенд-маршрутов (`archive-status`, `treatment-plans/pipeline`, `invoices/pending`, `/api/audit/events/batch`, `/api/shifts/auto-close`), дубли React `key` в `OdontogramModule` / `ImagingView`, и зависание lazy-загрузки студий (`016/017/020/035/036/058/060`) + 3D CBCT WebGL (`073`). | **1 бэкенд-проход (починка 500-к)** + **перенос `F3` (`WebGlContextLeaseManager` + 7 чанков)** + `F1-D` (убираем гонки `loadDashboard`). Закрывает **31 из 33 P0**! |
| **Кластер 2: Foundation Shell (TopBar 10px + Mobile Clinic Clipping + Bottom Tab Bar Overlap)** | **~56** *(40 `typography_bloat` + 7 `topbar-eyebrow-date` + 7 `mobile-topbar-clinic-name` + 2 `bottom-nav-overlap`)* | 0 | **Ровно 3 файла каркаса:** `WorkspaceTopBarStatusAndSearch.tsx:35` (`10px` дата → `12px`), `BranchSelector.tsx:111,129` (жёсткая ширина `110px` на `390px`), `MobileShiftBottomBar.tsx:63` / глобальный `pb-[calc(72px+env(safe-area-inset-bottom))]` в контейнере контента. | **1 правка в 3 файлах Shell Foundation** мгновенно гасит **~125 срабатываний `TYPOGRAPHY_BLOAT`** и все мобильные обрезки шапки на 70 экранах сразу! |
| **Кластер 3: Mobile Layout & Touch Surface (`text_collision_overlap` 34 + `mobile_undersized_touch` 24 + `viewport_clipped_controls` 24 + `overlapping_controls` 22)** | **104** *(38% всего леджера!)* | 0 | Главные очаги: `settings` (**38** дефектов!), `odontogram` (**34**), `documents` (**25**), `finance` (**23**), `imaging` (**22**), `patients` (**21**). Причина — десктопные тулбары-строки и кнопки `<44px` в студиях `030..063` до перевода на `DenteButton`/`ResponsiveModalSurface` и `S5-B`. | **Коммит `F2-C Slice 5` + `S5-B` (Mobile HIG Settings)** + системное правило `max-md:flex-wrap` / `ResponsiveModalSurface` с единым нижним padding над TabBar. |
| **Кластер 4: Primary CTA & Card Purity (`multiple_modal_primary_cta` 14 + `style_bloat_cards` 14 + `primary_cta_fence` 3 + `all_caps_ui_text` 5)** | **36** | 0 | Оверлеи/студии `033..070`, в которых 2+ кнопки залиты `--primary` или осталась вложенная матрёшка карточек. | **Жёсткий контракт `ResponsiveModalSurface`:** 1 слот `primaryAction` в футере, остальные кнопки в теле студии строго `variant="secondary" | "ghost"` (покрывается `F2-C Slice 5`). |
| **Кластер 5: Dark Mode Hygiene (`low_contrast_or_neon_button` 13 + `blue_dark_cards` 9 + `dark_mode_white_blobs` 2)** | **24** | **2** | Остатки `#1e293b`/`slate-800` в 9 студиях (`045, 047, 052, 053, 055, 057, 070, 076, 082`) и белые заливки в `034 MedicalRecordStudioModal` / `053`. | **Замена хардкодных поверхностей на токены `L0–L3` (`01-tokens.css` из `F10-A`)** + запрет `--primary` `#0d9488` как цвета текста на тёмном фоне (использовать `--accent-text: #2dd4bf`!). |
| **Кластер 6: Просроченность самого замера (`02.12` до 6 новых волн!)** | **—** | — | Текущий `DEFECT_LEDGER.json` снят **ДО** коммитов `F2-C Slice 3/4`, `F5`, `F6`, `F9-B`, `F11-A`, `S2-B`, `S3-A` и 6 волн в worktree! Часть из `275` записей уже физически починена (особенно в `settings`, `analytics`, `documents`, `portal`). | **После коммита 6 worktree-волн + фикса Кластера 1–2 выполнить 1 контрольный Round 3 `check:ui-xray --all`** (внутри единого `visual-harness.mjs` из `F7`), чтобы получить реальную чистую дельту и сбросить ложные открытые записи! |

---

---

## РАЗДЕЛ 5. ПРОДУКТОВАЯ И UX-СТРАТЕГИЯ `HORIZON v3` — ОТ «НАДЁЖНОЙ CRM» К СОФТУ, ОТ КОТОРОГО НЕ ХОЧЕТСЯ УХОДИТЬ

> **Архитектурная доктрина `Horizon v3`:**
> - **Никакого «симулятора реальности» и академического шума** — каждая из 6 систем ниже проходит жёсткий фильтр *«Будет ли врач, куратор, администратор, владелец или пациент реально использовать это каждый день и принесёт ли это клинике деньги, время или лояльность?»* и все **5 Неудобных Вопросов Реальности** (батчи, `0px` шума в норме, сквозной голос/текст, полная гидратация, разблокированный Primary CTA).
> - **Никаких дублирующих монстров (`Harden, Don't Spawn Copies`):** каждое направление `Horizon v3` строится как **чистая системная надстройка поверх зрелых кирпичей v2** (`components/ui/`, `DENTE Chart System`, `ClinicBrandingProvider`, `PatientShowcaseStudio`, `Wheeler 2.5D`, `DentaAssistantDrawer`, `DenteKanbanBoard`, `DentePrintEngine`, `PublicPortalSurfaceContainer`, `SettingsWorkspaceShell`), закрывая сразу **целый класс** пользовательских задач одним универсальным механизмом.
> - **Масштабная адаптивность (`Solo → Clinic → Network`):** все 6 систем уважают `ClinicCapabilities` — для `solo_doctor` командные/кураторские/филиальные слои автоматически сворачиваются в `0px` шума, сохраняя кристальную простоту, а для сети раскрываются на полную глубину.

---

### 5.1. `V3-F1` — Chairside Treatment Presentation Studio & «Продажа комплексного плана на 400К ₽» (Multi-Screen Sync)

#### Продуктовая боль и бизнес-эффект
В стоматологии главный рычаг роста выручки — конверсия первичной консультации в согласованный комплексный план (`35% → 65%+`). Сегодня врач вынужден поворачивать служебный монитор с внутренними заметками, кодами прайса и кучей кнопок или печатать сухую таблицу. Пациент видит пугающую цифру `420 000 ₽`, не понимает, *зачем* столько этапов, говорит «я подумаю дома с мужем» и исчезает.

#### Универсальный системный механизм: `PresentationSessionOrchestrator` (Dual-Role Sync)
Вместо разрозненных экранов (`TreatmentPlanStudioModal`, `PatientPresentationStandaloneView`, `PublicBudgetSignPage`, `TabletPatientHandoffOverlay`) вводится единый протокол **«Дирижёр (Врач/Куратор) ⇄ Витрина Пациента (iPad / 2-й монитор / ТВ / Публичная ссылка)»**:

```mermaid
flowchart LR
    DOC["Монитор врача / куратора<br/>(PresentationControllerBar:<br/>выбор слайда, пины, заметки, маржа)"] -->|"BroadcastChannel (2-й монитор)<br/>или WS Pair Code (iPad/ТВ)"| ORCH["PresentationSessionOrchestrator<br/>(Стерильный projection без внутренних полей)"]
    ORCH -->|"Live Sync < 80ms"| SCREEN["Витрина пациента (PatientShowcaseStudio v3)<br/>• White-Label ClinicBrandingProvider<br/>• PIN-блокировка выхода на iPad<br/>• 0 врачебного шума/кодов/себестоимости"]
    SCREEN --> S1["1. Доказательство проблемы<br/>ОПТГ / Фото с пинами + Упрощённая 2.5D карта"]
    SCREEN --> S2["2. Прогноз и 3 пути<br/>До/После + DSD + 3-Tier + Рассрочка + 13% НДФЛ"]
    SCREEN --> S3["3. 1-тап старт<br/>Подпись (Стилус/ПЭП) → Автозапись на Этап 1–2"]
    ORCH -->|"Ссылка семье (TG/WA/SMS)"| PUB["Публичная витрина + трекинг вовлечённости<br/>(«Открывал 3 раза · смотрел 12 мес» → Куратору)"]
```

#### Ключевые сценарии и компонентные контракты
1. **Стерильный режим «Показать пациенту» в 1 клик (с защитой 152-ФЗ и коммерческой тайны):**
   - Из `VisitView` или `TreatmentPlanStudioModal` кнопка «Показать пациенту» запускает `PresentationSession`: либо открывает/синхронизирует 2-й монитор/ТВ (`BroadcastChannel("dente-patient-display")` + короткий 4-значный WS-код спаривания для iPad/смартфона), либо переводит текущий iPad в полноэкранный режим с возвратом в CRM по 4-значному PIN врача (`TabletPatientHandoffOverlay`).
   - Проекция `PatientShowcaseProjection` гарантированно вырезает себестоимость, маржу, врачебные ремарки, коды `804н`, расходники («валики/перчатки») и чужие карточки.
2. **Упрощённая «человеческая» одонтограмма (`WheelerPatientMode`):**
   - Поверх здорового ядра Wheeler 2.5D добавляется чистый режим отображения `audience="patient"`: вместо 91 клинического кода показываются 5 понятных визуальных состояний («Здоров», «Требует лечения», «Нужно восстановление», «Отсутствует», «Запланировано»), а тап по проблемному зубу синхронно подсвечивает соответствующий **пин на рентгене/фото** (`PhotoToothPinOverlay`) и **этап плана**!
3. **Снятие ценового шока в 3 инструментах на карточке тарифа (`Эконом | ★ Рекомендуем | Премиум`):**
   - **Интерактивный калькулятор рассрочки (`3 | 6 | 12 | 24 мес`):** крупная цифра комфортного платежа (`от 14 500 ₽/мес`), рядом — честный итог и расчёт **возврата 13% НДФЛ** (`вернёте до 19 500 ₽ через справку клиники`).
   - **Поэтапная карта платежей («Платите по шагам, а не всё сразу»):** визуальная шкала «Сегодня (Этап 1): `38 000 ₽` → Через 2 недели (Этап 2): `54 000 ₽` → Через 3 месяца (Коронка): `65 000 ₽`».
   - **Щит гарантий и сроков:** понятная сводка «Всего 4 визита за 3 недели · Гарантия 3 года на работу».
4. **Замкнутый финал «Голосовая ремарка врача → Подпись → СБП-фиксация цены → Автозапись»:**
   - **Живая ремарка врача к смете (`DoctorVoiceQuoteAnchor`):** перед отправкой сметы домой врач за 20 секунд записывает короткое голосовое/аудио-резюме простыми словами (с привязкой к 2–3 срезам КТ или фото улыбки). Пациент и его семья дома на `PublicBudgetSignPage` слышат живой голос именно своего лечащего врача, что радикально снимает недоверие «навязанных услуг».
   - При нажатии пациентом «Выбрать вариант» и подписании (стилус/палец на iPad или SMS-ПЭП через `pepOtpCore`) система **одним атомарным сценарием** фиксирует выбранный тариф, при желании принимает **предоплату фиксации цены через СБП QR** на депозит пациента (`30 дней заморозки стоимости`), формирует печатный план/договор (`DentePrintEngine`) и открывает быстрый пикер ближайших окон врача сразу на **Этап 1** (и опционально Этап 2).
   - Если пациент ушёл думать с публичной ссылкой — клиника получает **тихий трекинг просмотров** (событие `budget_viewed` с выбранным тарифом и сроком рассрочки в карточке куратора; для `solo_doctor` — простая отметка в карточке пациента).

```ts
// packages/shared/src/treatmentPlans/presentationSessionContracts.ts
export interface PresentationSyncState {
  readonly sessionId: string;
  readonly planId: string;
  readonly activeStep: "evidence" | "smile_preview" | "tiers_compare" | "timeline_and_sign";
  readonly highlightedToothFdi: number | null;
  readonly highlightedStageId: string | null;
  readonly selectedTierKey: "economy" | "optimum" | "premium";
  readonly installmentMonths: 0 | 3 | 6 | 12 | 24;
  readonly showBeforeAfterSplitPct: number; // 0..100
  readonly dsdOverlayOpacity: number; // 0..1
  readonly lockedForPatientHandoff: boolean;
}
```
- **API-контракт (минимальное расширение бэкенда):** `POST /api/presentation-sessions` (создание короткого 4-значного pairing-кода + WS-комната `ws/presentation/:code`), `POST /api/v1/public/budgets/:token/telemetry` (фиксация просмотра/выбранного срока рассрочки), `POST /api/treatment-plans/:id/accept-and-schedule` (утверждение тарифа + опциональное бронирование слотов Этапа 1 в 1 идемпотентной мутации).

---

### 5.2. `V3-F2` — Интерактивный Клинический Таймлайн Пациента 360° (`Wheeler Time-Machine`) & Кураторская Доска Кейсов

#### Продуктовая боль
История пациента за 2–3 года распылена по 9 вкладкам. Врач перед приёмом тратит 3–5 минут на склейку контекста в голове («что делали с зубом 36, когда была последняя КЛКТ, есть ли долг и гарантия»), а клиника теряет сотни тысяч рублей на «зависших» между 1-м и 2-м этапом пациентах (например, поставили имплант, через 3 месяца пора ставить коронку, а про пациента забыли).

#### Универсальный системный механизм: `PatientJourney360Engine` + `OdontogramTimeScrubber`
1. **Wheeler Time-Machine (Слайдер эволюции зубной формулы во времени):**
   - Напрямую питается из уже существующей в PG18 таблицы `tooth_state_history` (keyset-запрос `GET /api/patients/:id/odontogram/timeline`).
   - Врач видит компактную ленту-ползунок дат визитов прямо под формулой Wheeler 2.5D (`Мар 2024 ●——● Июн 2024 ●——● Ноя 2025 ●——◉ Сегодня`). Перемещение ползунка мгновенно восстанавливает состояние всех 32 (или молочных) зубов на выбранную дату и подсвечивает дельту (`+2 пломбы, +1 имплантат`) вместе с рентгеном и фото того же дня!
   - **Двойная ценность:** (а) клиническая диагностика динамики очагов за 5 секунд, (б) мощнейший инструмент доверия для пациента («смотрите, какой объём мы с вами спасли за год»).
2. **Единая 360° Лента Пациента (вместо прыжков по 9 вкладкам):**
   - Виртуализированный поток событий с 1-строчным фильтром `<DenteSegmented>`: `Всё | Лечение | Снимки и Фото | Оплаты | Связь и Гарантии`, плюс фильтр **«Только по зубу №…»** (клик по зубу 36 на формуле мгновенно фильтрует всю историю пациента — дневники, RVG-снимки, чеки и гарантийный срок строго по зубу 36!).
   - **Верхняя карточка «Контекст за 5 секунд» (Briefing Strip):** вычисляется из реальной БД (без фейков): (1) последняя процедура и дата, (2) активный план лечения и % выполнения (`Этап 2 из 3`), (3) активные гарантии и дата следующего профосмотра, (4) баланс/долг (`<DenteMoney>`) и аллергия (если есть; `0px` если норма).
3. **Кураторская Доска Кейсов + Линейная Матрица Лидов (`CuratorCaseWorkspace` + `LeadJourneyMatrixView`, `[USER-DIRECTIVE]`, скрыто для `solo_doctor`!):**
   - **Переключатель `Segmented` (`Матрица | Канбан`):** рядом с доской `DenteKanbanBoard` (стандартной: `Консультация → План отправлен → Принятие решения (SLA) → Этап 1 в работе → Межэтапная пауза (остеоинтеграция / ожидание ЗТЛ) → Завершён`) добавляется плотный таблично-карточный вид **`LeadJourneyMatrixView`** («одна строка = один пациент/лид от первого касания до исхода», директива владельца по референсу `media_1796330557037_c00f5462.jpg`). Колонку «Источник лида» автоматически заполняет коллтрекинг DID / UTM / QR, видимые колонки настраиваются ролью или ИИ-конфигуратором (`AI_CONFIGURATOR_SKILLS_RULES_AND_MCP_BLUEPRINT.md`).
   - **8 горизонтальных колонок `LeadJourneyMatrixView` с цветовыми полосами сверху колонки (все суммы строго через `.dente-money` и `*Kopecks`, без клинических шифров):**
     1. **`Ф.И.О` (карточка лида):** чип статуса (`Новый` / `В работе` / `Ушёл`), ФИО, телефон, дата создания, внутренний код пациента и статус лояльности (`Золотой` / `Семья` / `Новый`).
     2. **`Источник лида` (жёлтая шапка):** канал первого касания (`WhatsApp` / `Telegram` / `Звонок` / `Сайт` / `2ГИС`), способ связи (`Исходящий звонок` / `Входящий чат`) + внизу ячейки выпадающее действие `Добавить источник` (быстрая правка без открытия карточки!).
     3. **`Группа клиента` (жёлтая шапка):** сегмент/кураторская группа (например, `Имплантация` / `Первичные с КТ` / `Ортодонтия`) + выпадающий выбор `Добавить группу`.
     4. **`Дата запланированной задачи` (оранжевая шапка):** аватар + ФИО ответственного врача/куратора, текст задачи (например, `Перенести осмотр на новую дату` / `Позвонить после КТ`), дата и время, внизу ссылка-триггер **`Запланировать задачу`**.
     5. **`Дата запланированной записи ЛО` (светло-зелёная шапка):** врач, целевая услуга (например, `Консультация имплантолога + КТ`), дата желаемого окна из Листа Ожидания, внизу кнопка **`Записать в лист ожидания`**.
     6. **`Дата запланированного визита` (светло-зелёная шапка):** индикатор активного пакета **`Абонемент: Используется`** (или остаток `2/4`), прозрачное сравнение `Цена без скидки` / `Цена со скидкой` (для сметы или абонемента), дата/время визита, внизу действие **`Изменить визит`**.
     7. **`Завершенный визит` (ярко-зелёная шапка):** лечащий врач, оказанная услуга, дата/время завершения, быстрая ссылка **`Изменить визит`** (или переход в оплату/смету).
     8. **`Причина отказа` (красная шапка):** зафиксированная причина отвала (`Выбрал другую клинику`, `Дорого`, `Страх / ждёт позже`, `Не дозвонились`) + внизу inline-селектор **`Причина отказа`** (при выборе автоматически ставит кейс в очередь бережной реанимации `R1–R5`!).
   - **Производительность и адаптив (`8t` / `8al`):** список строк строго виртуализирован через `DenteVirtualList` (`<= 35` DOM-строк в окне, `4 ГБ ОЗУ`); на мобильных (`<= 768px`) матрица складывается в аккордеон этапов внутри карточки (`0px` горизонтального скролла body).
   - **Умный радар «Упущенных этапов» и Потерянных внутренних направлений:** автоматическая подсветка кейсов, где наступил рекомендованный срок следующего этапа (например, прошло 90 дней после установки импланта, а запись на формирователь десны/коронку не создана) **или пациент 7 дней не записался по внутренней эстафете от терапевта к ортопеду/имплантологу** + действие «Написать в чат / Записать».
   - **Стык с `F1-D`:** 100% на `useClinicQuery` (`clinicQueryKeys.patients.timeline`), `DenteVirtualList` и keyset-пагинации без `loadDashboard()`.
4. **Очередь массовой склейки дубликатов пациентов и Стоп-лист предоплаты (поверх готовых таблиц `patient_duplicate_decisions` и `patientArchiveReasonsAndBlacklistsQuery.ts`):**
   - Отдельный быстрый экран/вкладка в Пациентах: автоматический поиск совпадений (`одинаковый ФИО + ДР`, `разные форматы одного телефона`, `семейный общий номер`) с визуальным Diff «Объединить визиты, снимки, баланс и бонусы (0 потерь `*Kopecks`)» или «Разные члены семьи (связать в `family_groups`)».
   - Причины архивации и тихая метка в расписании («3 неявки — рекомендована предоплата 100% СБП») с **запретом жёсткой блокировки при острой боли (`8e`)**.
5. **Ортодонтический трекер прогресса и Детский приём (`Шкала Франкла` + сменный прикус `51–85`):**
   - Для ортодонтов (`solo`/сеть): карточка активаций (текущая дуга / номер каппы элайнера `12/28`, дата следующей смены, автонапоминание «Пора надеть каппу №13» в White-Label PWA, сравнительный слайдер фото улыбки «Старт ↔ Сегодня» с автовыравниванием из `V6`).
   - Для детского приёма: 1-тап бейдж **поведенческой шкалы Франкла (1–4)** + тихие подсказки предпочтений ребёнка для следующего визита.
6. **Бесшовный рабочий экран врача у кресла (`UnifiedChairsideSplitCanvas` на `>= 1280px` + `ChairsideRebookingStrip`):**
   - Ликвидирует прыжки врача по 4 разным вкладкам внутри приёма (`FRONTEND_GLOBAL` §4.1): слева закреплена **2.5D-формула Wheeler + лента снимков/КТ**, справа — единый плавный скролл-поток (`Жалобы/Статус/МКБ-10` → `Лечение + Голосовые диффы` → `Смета визита`).
   - **Повторная запись у кресла за 2 секунды (`ChairsideRebookingStrip`):** в нижней панели закрытия приёма сразу предложены 3 ближайших окна этого врача/кресла через заданный интервал («через 7 дн · через 14 дн · профосмотр через 6 мес») → 1 клик ставит запись ещё до выхода пациента из кабинета (прямая фиксация `chairside_rebooking` без очереди на ресепшен!).

---

### 5.3. `V3-F3` — Smart Reception, Zero-Paper Киоск / iPad Саморегистрации и 152-ФЗ Экран Ожидания

#### Продуктовая боль
Ресепшен в час пик тонет в бумажных договорах, анкетах здоровья и ручном перебивании паспортов; при этом данные об аллергии, написанные пациентом на листке, часто вообще не попадают в электронную карту врача.

#### Универсальный системный механизм: `PreVisitCheckinLoop` (Единый компонент для QR-телефона и iPad-киоска)
Один адаптивный UI-поток (`features/checkin/SelfCheckinFlow.tsx` поверх `ClinicBrandingProvider` + `MobileSelfCheckinModal`) работает в двух точках входа:
1. **Удалённый Pre-Visit (за 2–24 ч до визита):** автоматическая ссылка в сообщении-напоминании («Заполните анкету за 1 минуту дома, чтобы пройти к врачу без очереди»).
2. **Холл / iPad-киоск на ресепшене:** защищённый режим киоска с авто-сбросом сессии после завершения или 20 сек бездействия (никаких чужих ПДн на экране!), вход по номеру телефона (последние 4 цифры + код) или QR из напоминания.

```mermaid
sequenceDiagram
    participant P as Пациент (Смартфон / iPad Холла)
    participant API as Fastify Pre-Visit & ПЭП (pepOtpCore)
    participant PG as PG18 (FORCE RLS)
    participant CRM as Расписание & Приём Врача (WS)

    P->>API: 60-сек Анкета («Всё в норме» или 6 карточек-рисков) + Подпись Договора/ИДС (Стилус/ПЭП)
    API->>PG: 1 ACID TX: patient.administrativeProfile + allergies + signedConsentPdf + appointment.checkinStatus='arrived_ready'
    PG-->>CRM: WS event (checkin_completed)
    CRM->>CRM: Слот расписания → зелёный маркер «В холле · документы готовы»
    CRM->>CRM: В шапке VisitView → тихая строка «⚠️ Аллергия: ...» (0px если норма)
```

- **Дизайн анкеты против бюрократии (Мандаты 8e/8y):**
  - Вместо 50 радиокнопок — **Экран 1 («Здоровье»):** крупная понятная кнопка «Хронических болезней и аллергий нет» ИЛИ тап по 6 визуальным карточкам-группам (Аллергия на лекарства/анестезию, Сердце и давление, Сахарный диабет, Разжижающие кровь препараты, Беременность/лактация, Другое) с мгновенным уточнением только для выбранных!
  - **Экран 2 («Документы в 1 тап»):** просмотр понятной выжимки договора/ИДС + единая подпись (стилус/палец или SMS-ПЭП из готового `L1 MedLegal` `pepOtpCore.ts`).
- **Стерильное Табло Ожидания (`WaitingLoungeSignage v3`):** перестраивается на строгий стандарт 152-ФЗ (0 полных ФИО на общем ТВ — только код вызова `А-14` / инициалы `Иванов А. · Кабинет 2`, бренд-палитра клиники, живой статус очереди из WS расписания, показ портфолио «До/После» клиники и QR-код на Wi-Fi / саморегистрацию).
- **2-й монитор врача у кресла (`SecondMonitorPresentation`, на `node_role = 'second_monitor'`):** синхронное зеркало только безопасного клиентского слоя — живая 2.5D-формула Wheeler, увеличенный КТ/RVG-снимок (с контурами Vision без техметок) и 3-Tier смета; внутренние заметки врача, аллергии других пациентов, касса и формулы ЗП **физически не рендерятся** в этот view!
- **Виджет Онлайн-Записи 2.0 (`OnlineBookingWidget`, сайт / ВК / Яндекс.Карты / PWA):**
  - Пациент выбирает не шифры `804н`, а **повод простым русским** («Болит зуб», «Профгигиена и камни», «Консультация по имплантам / коронкам», «Брекеты/элайнеры»);
  - **Anti-Swiss-Cheese подбор окон:** движок сортировки отдаёт пациенту в первую очередь слоты, **прилегающие к уже занятым записям врача или границам смены**, не давая онлайн-записи дробить расписание на мёртвые «дыры по 30 минут»;
  - Пробрасывает `ym_client_id` / `utm_*` в заявку для сквозного ROMI (`AI_REVENUE...` §8.6), а для долгих слотов (`>= 90 мин`) поддерживает опциональный депозит СБП.
- **Склад 2.0 — «Автозаказ поставщику» + Сканер сроков годности камерой смартфона (`8v` тихий бэк-офис):**
  - Кнопка **«Сформировать заявку поставщику»** собирает в 1 корзину позиции ниже `min_stock_threshold`, отрицательные остатки `Soft Negative Stock` и импланты/расходники под утверждённые планы операций следующей недели → PDF/Excel/WhatsApp заказ в 1 тап.
  - Мобильное/планшетное сканирование DataMatrix (Честный Знак) и сроков годности при приёмке коробки у курьера прямо камерой телефона без проводного USB-сканера (через двойной QR-мост `LAN HTTPS | Cloud Relay`).
- **Экстренный пакетный перенос смены («Врач заболел / Отпуск» за 2 клика):**
  - Нажатие на смену врача в расписании → действие «Перенести всю смену (8 визитов)»: либо (а) пакетная проверка свободного коллеги той же специальности и 1-клик пересадка всех записей, либо (б) 1-батч отправка согласований переноса пациентам в `Push → TG → MAX → WA` (без обзвона 8 человек вручную!).
- **Юнит-экономика услуг в Прейскуранте в реальном времени (`PricelistMarginStrip`):**
  - В `PricelistStudioTableView` для `owner`/`head_doctor` (скрыто для врачей/админов по `8n`) рядом с каждой услугой отображается реальная расчётная маржа в `₽` и `%` (`Цена − ЗП врача − Расходники по техкарте BOM − Заказ-наряд ЗТЛ − Эквайринг/Налог`), с мягкой красной подсветкой **убыточных/нулевых позиций** после роста закупочных цен!

---

### 5.4. `V3-F4` — Executive Multi-Clinic Command Center & Live Operations Wall

#### Продуктовая боль
Даже после `F9-B` графики живут как разрозненные вкладки аналитики без единой «приборной доски принятия решений» — владелец не видит прогноз кассового разрыва, не может сравнить филиалы на одном экране, не может в 1 клик перейти от «пустой ячейки теплокарты во вторник» к обзвону листа ожидания, а врач в `ShiftView` до сих пор не видит свой 30-дневный тренд дохода.

#### Универсальный системный механизм: `ExecutivePulseWorkspace` + `UnifiedChartDrilldownContext`
1. **Две адаптивные проекции одного движка (строгий RBAC `8n`):**
   - **Для владельца / управляющего (`owner`/`head_doctor`, скрыто от `registrar`/`admin`):**
     - **Верхняя полоса «Пульс сегодня»:** 4 KPI со `<DenteSparkline>` (Выручка дня vs средний аналогичный день недели, Загрузка кресел сейчас, План месяца в `%` с прогнозом выполнения на конец месяца, Зависшие неоплаченные приёмы/долги).
     - **Прогноз денежного потока и Кассовый радар (`CashflowForecastChart` — 14/30 дней):** составной график `DenteAreaChart`: подтверждённые записи + запланированные этапы 3-Tier (прогноз притока) против обязательных выплат (начисленная ЗП врачей, открытые наряды ЗТЛ, постоянные расходы) — **визуально подсвечивает потенциальный кассовый разрыв за 2 недели до его наступления**!
     - **P&L Waterfall (`DenteComposedPnlChart`):** закрывает пропуск `F9-B` — чистый каскад от Валовой выручки до EBITDA с 0 `*Rub` и 0 `box.boxType`.
     - **Матрица филиалов (для сетей `branches.length > 1`, `0px` для 1 филиала):** сравнительная полоса выручки, загрузки, среднего чека и возвратности по каждому филиалу с мгновенным переключением контекста.
   - **Для `solo_doctor` и врача в смене (`DoctorPracticePulse` — закрывает пропуск `F9-B`!):**
     - Перестроенный `DoctorShiftEarningsCard` (0 inline styles, `*Kopecks`) + 30-дневный график «Мой заработок и выработка» (`/api/doctor/my-earnings?range=30d`) + 3 спарклайна (Сегодня, Средний чек, Возвратность пациентов) + `<DenteProportionBar>` структуры процедур.
2. **Универсальный паттерн `Click-to-Act` и `Chart-to-Table Drill-Down`:**
   - Клик по пустой ячейке теплокарты загрузки кресел (`Вт 11:00–14:00 · загрузка 25%`) сразу предлагает действие **«Открыть лист ожидания на это окно»** (`onAppointmentSlotFreed` из `R1`!).
   - Клик по любому дню графика выручки или ступени воронки фильтрует нижнюю виртуализированную таблицу чеков/кейсов без открытия вложенных модалок.

---

### 5.5. `V3-F5` — Супер-скорость, Клавиатурная Культура (`Linear / Raycast UX`) и Профессиональный Микро-крафт (`Speed Engine`)

#### Продуктовая боль
Даже красивая CRM проигрывает в любви персонала, если регистратор вынужден кликать по 6 меню, чтобы перенести запись или выписать справку, а врач — искать мышь, чтобы переключить статус зуба. Профессиональный софт класса Linear/Raycast ощущается как продолжение рук.

#### Универсальный системный механизм: 4 взаимосвязанных примитива скорости (`F4` + `F11-C` + v3 Evolution)
1. **Иерархический `HotkeyScopeRegistry` (`apps/web/src/lib/hotkeys/`):**
   - Единый стек скоупов `global < view < drawer/modal < text_input`: `Ctrl+K` работает **всегда**, `Escape` закрывает ровно верхний слой (`Popover → ContextMenu → Modal/Drawer`), цифровые/буквенные хоткеи (`N` новая запись, `C` кариес, `P` пломба, `Space` микрофон, `[` свернуть сайдбар) автоматически отключаются внутри полей ввода, а `Shift+?` генерирует живую шпаргалку строго по активному экрану!
2. **Action Omnibar 2.0 (`Ctrl+K` — команды на естественном русском, `< 15ms` локально):**
   - Базируется на едином `lib/search/smartClinicSearch.ts` (транслит `bdfyjd → иванов`, нормализация телефонов `8916… → +7 (916)…`, `ё → е`, поиск по `SETTINGS_REGISTRY`).
   - Добавляется **детерминированный парсер намерений (`omnibarActionParser.ts`)**:
     - `записать иванова завтра 15:00` → сразу открывает `QuickBookingDrawer` с предзаполненным пациентом, датой и временем;
     - `долги` / `касса` / `кнд смирнова` / `атол` / `тёмная тема` → мгновенный переход или 1-кнопочное действие без навигации по меню!
     - Если фраза сложная («подготовь план на 36 и 46 с рассрочкой») — 1 нажатием `Tab` пробрасывает её в `DentaAssistantDrawer`.
3. **Универсальное контекстное меню `<DenteContextMenu>` + `<HoverPatientPreviewCard>` (`createPortal`, `0` layout thrashing):**
   - ПКМ (и `Long Press 450ms` + `@capacitor/haptics` на планшете/смартфоне) в **4 горячих точках**: Слот расписания (статус, +15/30 мин, касса, лист ожидания, скопировать телефон), Зуб Wheeler (быстрый диагноз/пломба/коронка/норма/в план), Строка счёта (оплата, акт A4, QR СБП, возврат), Строка пациента (карта, запись, приём, чат).
   - Наведение на карточку пациента/слота (`180ms` задержка, `createPortal`) показывает богатую превью-карточку без перерисовки сетки.
4. **Zero-Lag Schedule Drag-and-Drop & Соло-поток «Без швов»:**
   - Перетаскивание и ресайз визитов в расписании на чистом `Pointer Events + GPU transform` (без HTML5 DnD багов и без лагов на 4 ГБ ОЗУ): 15-минутный магнитный шаг, мгновенная подсветка наложений и свободных кресел до отпускания кнопки, 1-клик Undo (`Ctrl+Z`) при случайном сдвиге.
   - **Соло-конвейер «Приём → Касса за 1 действие»:** в `VisitView` для `solo_doctor` финальная кнопка открывает предгидратированную кассу прямо с позициями этого приёма (0 «0 ₽» пустых форм и 0 переходов через `FinanceView`), плюс честный экспресс-ввод «Острая боль (ФИО + Телефон)» вместо бага `VisitView.tsx:72` (`patients[0]`).
   - Доукомплектация базового крафта (`F11-C`): `<DenteMaskedInput>` (авто-вставка телефона/денег в `*Kopecks`/дат/СНИЛС/ИНН), `<CopyableValue>` (`Copy → Check`), `useUnsavedGuard` в `ResponsiveModalSurface`, 1-клик Mute (`SoundFeedbackService`) с ролевым профилем тишины.

---

### 5.6. `V3-F6` — Patient Cabinet 2.0 (White-Label PWA & Telegram Mini App — «Apple Health стоматологии»)

#### Продуктовая боль
Пациент после лечения «выпадает из орбиты клиники»: теряет гарантийный талон, забывает про профосмотр через 6 месяцев, звонит администратору ради справки для налоговой или времени визита.

#### Универсальный системный механизм: `PatientAppShell` (1 код → Бесплатная White-Label Web PWA + Android APK + Telegram Mini App)
Строится поверх уже готовых `PublicPortalSurfaceContainer` (`18.9 КБ` gz), `TelegramMiniAppView` (`F6`), `ClinicBrandingProvider` (`F10-B`), `GTM_WEBSITE_WHITELABEL_APPS_AND_DISTRIBUTION_BLUEPRINT.md` и бэкенда `L1 MedLegal` + `R1` + `family_groups` + `loyaltyModules`:

1. **Бесплатное White-Label приложение клиники без `$99/год` App Store:**
   - **Динамический per-clinic `manifest.webmanifest` + Service Worker + Safari `iOS 16.4+` Web Push:** каждый кабинет `/p/:clinicSlug/` открывается как персональное приложение клиники с её названием, иконкой и цветами (`F10-B`); интерактивный лист `IosInstallGuideSheet` в 2 тапа проводит пациента к «На экран Домой» и разрешению WebPush (строго `0 PHI` на экране блокировки, `323-ФЗ`!).
   - **Android APK / RuStore + Smart QR со стойки ресепшена:** баннер для Android предлагает мгновенно открыть WebAPK или скачать подписанный `.apk` клиники (с автовозвратом после оплаты СБП по deep-link).
2. **«Паспорт улыбки и Гарантии» (Главный экран удержания):**
   - Простая визуальная карта выполненных работ (без медканцелярита), под ней — карточки активных **гарантий** с датой окончания и индикатором соблюдения условия («Пройдите контрольный осмотр до 15.05, чтобы гарантия 3 года оставалась активной») + кнопка **«Записаться на профосмотр»** в 2 тапа.
3. **Визиты, Снимки и 3-Tier Планы в кармане:**
   - Ближайший визит с 1-тап подтверждением/переносом и кнопкой «Маршрут в Яндекс.Картах» + предварительной анкетой (`V3-F3`).
   - Личная галерея снимков ОПТГ/визиограммы и фото «До/После» (с разрешением врача на публикацию в кабинет!).
   - Вкладка «Мой план лечения» — та же стерильная витрина `PatientShowcaseStudio` с 3 тарифами, рассрочкой и подписанием.
4. **Лояльность 2.0 (Абонементы, Бонусы, Подарочные сертификаты), Семейный баланс, СБП и Справка ФНС КНД 1151156:**
   - **Карточки активных Абонементов (`patient_abonements`):** остаток визитов (`2 из 4`), дата окончания, кнопка «Записаться по абонементу».
   - **Бонусный баланс и Сертификаты (`patient_bonus_balances`, `gift_certificates`):** доступные баллы + баннер «Скоро сгорит X баллов (до даты)» и привязанные подарочные сертификаты с балансом и QR для предъявления на кассе.
   - Переключатель профилей семьи (`Я | Ребёнок | Супруг`) с общим семейным депозитом (`family_groups`, `*Kopecks`) и кнопкой оплаты счёта/аванса через СБП QR прямо из PWA/APK/Telegram.
   - **Цифровой Паспорт имплантата и гарантий (`1s Implant Loop`):** после 1-секундного сканирования коробки имплантата на приёме у пациента в кабинете автоматически появляется карточка с брендом, серией/размером, датой установки, QR-проверкой и графиком обязательных профосмотров.
   - Раздел **«Налоговый вычет 13%»:** выбор года → предпросмотр суммы к возврату → «Заказать / Скачать справку» поверх готового бэкенда `L1` (ч/б 2-стр. PDF/XML КНД 1151156) — снимает до 80% сезонной рутины с ресепшена в январе–марте!
5. **Мобильный пульт сотрудника и руководителя (`DENTE Staff Mobile Lite`, тот же `390×844` shell без второго приложения):**
   - **Врачу в дороге:** расписание смены на сегодня/завтра карточками, просмотр снимков ОПТГ/фотопротокола, **1-тап одобрение CAD-модели коронки от техника ЗТЛ (`V3-B2`)**, быстрый голосовой диктант задачи ассистенту и вход в QR-фотомост.
   - **Владельцу / Главврачу:** пульс выручки и загрузки кресел, Push-одобрение скидок `> 20%` и возвратов, тревожные сигналы `V3-B6` (`clinic_anomaly_alerts`: снимок без оплаты, просрочка рассрочки).

---

## РАЗДЕЛ 6. ТОЧНЫЙ ACTION PLAN ДЛЯ АГЕНТОВ-ИСПОЛНИТЕЛЕЙ (ДОЖИМ v2 → ВОЛНЫ `V3-F1 → V3-F6`)

### 6.1. Сквозная последовательность исполнения (Dependency-Safe Roadmap)

```mermaid
flowchart TD
    P0["ФАЗА 0 (L1 Single-Writer):<br/>Разбор и атомарный коммит 319 dirty files<br/>(AI V1 → F3 → F10-A → F10-B → F11-B → S4-A → M5)"]
    P1["ФАЗА 1 (Закрытие системных разломов v2):<br/>• F1-D: Data Layer Cutover (5 Столпов на useClinicQuery + /api/bootstrap)<br/>• F2-C Slice 5: 1051 кнопок + 60 admin_secret + 3 файла Shell Foundation<br/>• Tail-Clean: F9-B (PnL+Врач) + F11-A (22 print + 2 Zustand) + F3 (-framer-motion) + F5/S2 реликт"]
    P2["ФАЗА 2 (Дожим Settings, Migrator & UX Craft):<br/>• S4-B + M5-Cleanup: 10 тестеров UI + 654→~105 файлов + снос SettingsImportsTab/smartImports<br/>• F4 + F11-C: HotkeyScopeRegistry + VisitView фикс + Delight Craft (ContextMenu/Translit/Masks)<br/>• S5-B (Mobile HIG Settings 9/9) + S6 (IT-Admin Console & Branch Clone)"]
    P3["ФАЗА 3 (Иммунитет v2 — F7 & F8):<br/>• visual-harness.mjs + Round 3 70-Screen X-Ray → 0 P0/P1<br/>• 4-проектный Playwright + 10 E2E + снос 623 capture-скриптов & вывод 1.67 ГБ proofs"]
    V3A["HORIZON v3 — ВОЛНА A (Конверсия и Скорость):<br/>• V3-F1: Chairside Presentation Studio & Dual-Screen Sync<br/>• V3-F5: Action Omnibar 2.0 + Zero-Lag DnD + Solo Flow"]
    V3B["HORIZON v3 — ВОЛНА B (Удержание и Автоматизация):<br/>• V3-F2: Patient Journey 360° (Wheeler Time-Machine) & Curator Board<br/>• V3-F3: Smart Reception (60s Check-in Kiosk + 152-ФЗ Lounge TV)"]
    V3C["HORIZON v3 — ВОЛНА C (Владелец и Экосистема Пациента):<br/>• V3-F4: Executive Multi-Clinic Command Center & Cashflow Forecast<br/>• V3-F6: Patient Cabinet 2.0 (PWA + TG Mini App: Гарантии, Семья, ФНС)"]

    P0 --> P1 --> P2 --> P3
    P2 --> V3A
    P2 --> V3B
    P3 --> V3C
    V3A --> V3C
    V3B --> V3C
```

---

### 6.2. Матрица пакетов для 6-слотового конвейера воркеров (Disjoint File Scopes)

| Фаза / Пакет | Приоритет | Владение файлами (Disjoint Scope) | Бэкенд-зависимости | Измеримый DoD (Exit 0) |
|---|---|---|---|---|
| **Фаза 0 (`L1 Commit Drain`)** | **P0 Блокер** | Разбор текущих `319` dirty paths на 7 чистых коммитов (`AI V1`, `F3`, `F10-A`, `F10-B`, `F11-B`, `S4-A`, `M5`) | Нет | `git status` чист, `typecheck = 0`, `audit:dice = PASS`. |
| **`F1-D` (Data Layer Cutover)** | **P0 / Tier 1** | `hooks/appLogic/*`, `hooks/domains/useDashboardLoaderLogic.ts`, 5 Столпов (`ScheduleView`, `VisitView`, `PatientsView`, `TreatmentPipeline`, `FinanceView`) | **Уже готовы (`2a1fc4585d`):** `/api/bootstrap`, `/api/catalogs/*`, keyset | `useClinicQuery` `5 → 30+` файлов, `loadDashboard()` `52 → 0`, `GET /api/bootstrap` активен на старте, `fetch()` в 5 Столпах сокращены на `>= 60%`. |
| **`F2-C Slice 5` + `Shell Foundation`** | **P0 / Tier 1** | `components/{schedule,imaging,diagnostics,emergency,anesthesia}/**`, `workspaceShellModules/topBarModules/{BranchSelector,WorkspaceTopBarStatusAndSearch}.tsx`, `MobileShiftBottomBar.tsx`, `60` файлов `clinical_admin_secret_leak` | Фикс 5 HTTP-500 маршрутов из `ROUND_2_REPORT` (`archive-status`, `pipeline`, `invoices/pending`, `audit/events/batch`, `shifts/auto-close`) | `raw_button_outside_ui_kit`: `1 051 → 0`, `clinical_admin_secret_leak`: `60 → 0`, `inline_style_token_bypass`: `27 → 0`, `check:ui-purity --ratchet` = `0`; ~125 `TYPOGRAPHY_BLOAT` и мобильные обрезки шапки сняты. |
| **`v2-Tail-Polish` (`F3/F5/F9-B/F11-A/S2`)** | **P1 / Tier 1** | `PnlRevenueSection.tsx`, `DoctorShiftEarningsCard.tsx`, `DentePrint{Document,Header}.tsx` + 22 `window.open` (в т.ч. `sanpin/`), `Omnibar.tsx` + `leads/*` (снос `framer-motion`), `git rm` `ChairsideCopilotHUD.tsx` и `RapidLaunchWizard.tsx`, `ModalOrchestrator.tsx` нарезка | Готовы (`B3-B` `my-earnings?range=30d`) | `6/6` графиков (`DenteComposedPnlChart` + `DenteSparkline` активны), `framer-motion` = `0`, неселективный Zustand = `0`, `window.open` печати = `0`, `ModalOrchestrator` `<= 350L`. |
| **`S4-B` + `M5-Cleanup`** | **P1 / Tier 2** | `features/settings-onboarding/sections/{integrations,ai,data}/`, `shared/ConnectionTesterCard.tsx`, консолидация `components/settings/{telegram,whatsapp,imports,clinic,hardware,doctor,mobile}/**`, снос `SettingsImportsTab` и `smartImports.ts` (после переноса `clinic-public-lookup`!) | **Уже готовы (`2a1fc4585d`):** `connectionTestersRoutes` (`10/10`) | `10/10` тестеров работают в UI, `components/settings/` сжат `654 → ~105` файлов (`89 → <= 8` CSS), `SettingsImportsTab` и дубли бэкапа/аудита снесены. |
| **`F4` + `F11-C` (`Speed & Craft Base`)** | **P1 / Tier 2** | `lib/hotkeys/HotkeyScopeRegistry.ts`, `lib/search/smartClinicSearch.ts`, `components/ui/{DenteContextMenu,DenteMaskedInput,CopyableValue}.tsx`, `hooks/useUnsavedGuard.ts`, `VisitView.tsx:72` (`onEmergencyIntake`), `AppTopBar.tsx` (1-клик Mute) | Batch-эндпоинты расписания/документов и 1-запросный «Экстренный пациент + визит» | `0` коллизий хоткеев, `VisitView` `patients[0]` убран, ПКМ-меню в 4 точках, транслит-поиск в 6 точках, 4-State PNG. |
| **`S5-B` + `S6` (`Mobile HIG Settings & IT-Admin`)** | **P2 / Tier 2** | `features/settings-onboarding/sections/it-admin/**`, адаптация 9 разделов в `SettingsWorkspaceShell`, `apps/api/src/routes/settingsV2/{configBundle*,opsQueues*,diagnosticsBundle*}`, `tests/e2e/settings-onboarding/` (6 E2E) | Бэкенд `config-bundle`, `ops/queues`, `diagnostics-bundle` поверх `B7` | `settings` дефекты в `DEFECT_LEDGER`: `38 → 0`, 9/9 разделов на `390×844` без таблиц/клиппинга, `IT-Admin` `0px` для врача, 6/6 E2E PASS. |
| **`F7` + `F8` (`Visual Harness & Burn-Down`)** | **P2 / Tier 3** | `scripts/visual-harness.mjs`, `apps/web/playwright.config.ts` (4 проекта), `tests/e2e/critical/` (10 E2E), снос `623` capture-скриптов, перенос `38` `ctPlanning*.ts`, вывод `1.67 ГБ` `docs/proofs/`, дожиг `308` файлов `>450L` и `quality-ratchet` | Стабильный `db:seed:e2e` | Round 3 `check:ui-xray --all`: `70/70` зелёных целей (`0` P0/P1), `10/10` E2E в 4 состояниях, все 15 DoD-гейтов `Exit 0`. |
| **`V3-F1` (Chairside Presentation Studio)** | **v3 Wave A** | `features/treatment-plans/showcase/**`, `components/odontogram/` (`audience="patient"`), `pages/public/PublicBudgetSignPage.tsx` | `POST /api/presentation-sessions`, WS `/ws/presentation/:code`, `accept-and-schedule`, public telemetry | Синхронизация 2 экранов `< 80ms`, PIN-выход iPad, рассрочка + 13% НДФЛ + автозапись Этапа 1, 4-State + Tablet PNG. |
| **`V3-F2` (Patient Journey 360°, Curator Board & Lead Matrix)** | **v3 Wave B** | `features/patient-journey/**`, `components/odontogram/` (`OdontogramTimeScrubber`), `pages/coordinator/pipeline/**` | `GET /api/patients/:id/odontogram/timeline`, `GET /api/patients/:id/journey-360` (keyset), `GET /api/leads/journey-matrix` (keyset), межэтапный радар | Слайдер `tooth_state_history` работает на живой БД, 8-колоночная `LeadJourneyMatrixView` с inline-триггерами + `Абонемент: Используется` на `DenteVirtualList`, радар упущенных этапов, `0px` куратора у `solo_doctor`. |
| **`V3-F3` (Smart Reception & 152-ФЗ Lounge)** | **v3 Wave B** | `features/checkin/**`, `components/portal/selfCheckin/**`, `components/lounge/WaitingLoungeSignage.tsx` | `POST /api/public/checkin/:token/submit` (анкета + ПЭП + WS-сигнал расписанию) | Анкета за `<= 60 сек`, авто-сброс киоска за 20с, аллергия мгновенно в `VisitView`, 0 полных ФИО на Lounge TV. |
| **`V3-F4` (Executive Multi-Clinic Command Center)** | **v3 Wave C** | `features/executive-pulse/**`, `components/analytics/**`, `components/shift/cashSection/**` | `GET /api/analytics/cashflow-forecast?days=30`, `GET /api/analytics/branches-matrix` | Прогноз кассовых разрывов, матрица филиалов, сквозной drill-down без вложенных модалок, `0px` для `registrar`/`admin`. |
| **`V3-F5` (Action Omnibar 2.0 & Zero-Lag DnD)** | **v3 Wave A** | `components/Omnibar.tsx` (декомпозиция `<450L` + `omnibarActionParser.ts`), `components/schedule/grid/` (Pointer DnD), `components/ui/HoverPatientPreviewCard.tsx` | Быстрое бронирование и пакетный перенос слотов | Команды в `Ctrl+K` `< 15ms`, 60 FPS DnD на `transform` с `Ctrl+Z`, Hover Preview через `createPortal`, соло-поток «Приём → Касса». |
| **`V3-F6` (Patient Cabinet 2.0 White-Label PWA/APK & TG Mini App)** | **v3 Wave C** | `features/patient-cabinet-v2/**`, `components/portal/patientCabinet/**`, `components/portal/telegramMiniApp/**`, `IosInstallGuideSheet` | Расширение `/api/portal/*` (динамический `manifest.webmanifest`, `push/subscribe`, абонементы/бонусы/сертификаты, гарантии, семейные профили, 1-тап ФНС КНД 1151156) | Единый `PatientAppShell` для White-Label PWA (iOS `16.4+` WebPush) + Android APK + TG Mini App в `ClinicBrandingProvider`, `< 25 КБ` CSS, СБП и справка ФНС без звонка в клинику. |

---

### 6.3. Чеклист анти-ошибок для будущих агентов-исполнителей (Железные инварианты приёмки)

Любой агент, берущий волну дожима `v2` или новую волну `V3-F1 → V3-F6`, обязан проверить себя по этим 10 системным стоп-кранам **до сдачи L1**:

1. **Запрет на Dual-Stack (снёс старое в том же коммите!):** создаёшь новую секцию/мастер/HUD/печатник → по правилу 2FP переносишь всех живых потребителей и делаешь `git rm` старого модуля. Никаких новых обёрток поверх 654 микро-файлов и никаких забытых `ChairsideCopilotHUD`/`RapidLaunchWizard`/`SettingsImportsTab`!
2. **Запрет «компонентов без потребителей» и «бэкенда без фронта»:** перед созданием нового `fetch()` проверь, есть ли уже канонический серверный контракт (`/api/bootstrap`, `/api/catalogs/*`, `/api/settings/v2/test-connection/:target`, `/api/settings/branding`, `/api/pricelist/bulk-adjust`) и используй строго `useClinicQuery` / `useClinicMutation` (0 новых `loadDashboard()`, 0 неселективных `use*Store()`!).
3. **Не трогай `clinic-public-lookup` вслепую при сносе `smartImports.ts`:** сначала перенеси ИНН-подбор в `routes/onboarding/` (или `settingsV2/`), обнови `ClinicLaunchWizard`, и только потом удаляй `smartImports.ts` и `SettingsImportsTab`.
4. **0 `framer-motion` и 0 неслойного CSS:** все анимации — строго через GPU CSS в `styles/layers/02-motion.css` с деградацией `0.001ms` на `.low-spec-mode` (4 ГБ ОЗУ / Celeron); все стили — внутри `@layer` и на 4-уровневых токенах `L0–L3` (`01-tokens.css`), без `#1e293b`, `#2dd4bf` фонов кнопок и `backdrop-filter` на карточках.
5. **100% `*Kopecks` (`BIGINT`) и 0 `*Rub` в UI-контрактах:** ни одного нового `*Rub` пропса (как случилось в `DoctorShiftEarningsCard` / `PnlRevenueSection`), отображение денег строго через `<DenteMoney>` / `formatKopecksToRub()`.
6. **100% `components/ui/` и 0 новых сырых `<button>`/`<table>`/модалок:** любой новый экран строится на `DenteButton`, `ResponsiveModalSurface` (`Max Modal Depth = 1`, 1 Primary CTA), `DenteVirtualTable`/`DenteVirtualList`, `DenteSegmented`, `DenteEmptyState`, `DenteContextMenu`.
7. **Жёсткая изоляция `solo_doctor` и RBAC (`8n`) + 152-ФЗ:** кураторская доска, матрица филиалов, лиды, ЗП штата и `IT-Admin` — `0px` шума для `solo_doctor` и неавторизованных ролей; на публичных ТВ/киосках — `0` полных ФИО и авто-сброс через 20с; в презентации пациенту — `0` врачебных заметок, кодов `804н` и себестоимости.
8. **Анти-монолитность (`200–500L`):** не превращать новые хабы (`PatientShowcaseStudio`, `ClinicLaunchWizard`, `ClinicBrandingProvider`, `ModalOrchestrator`) в новые 800–1100-строчные монолиты — сразу разделять на тонкий оркестратор + чистые модули состояния/секции.
9. **Реальное тестирование 6Г (0 регрессий в `quality-ratchet`):** каждый новый модуль сдаётся с честным SUT-тестом (0 `phantom`/`source-grep`/`weak-only`, 0 новых `as T`/`x!`/пустых `catch`) и с одновременным снижением счётчика `check:ui-purity` и `check:ratchet`.
10. **Верификация по свежим артефактам после финальной правки:** для любого UI-изменения — прогон `check:ui-xray` + 4-State PNG (`1440×900` & `390×844` Light/Dark; + `1024×768` для планшетного Showcase/Check-in) с личным разбором и без накопления одноразовых `capture_*.cjs` в `scripts/`.


