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
| **F1** | `F1-A` & `F1-D` Data Layer (`Query`) | `✅ DONE` | **✅ DONE (HEAD)** *(`F1-D` 49 потребителей)* | **95%** | `HEAD` (`098fabbc6c` + `F1-D`), API `2a1fc4585d` | 5 Столпов переведены на `useClinicQuery` + `GET /api/bootstrap` + keyset + `409 Conflict` + `ETag /api/catalogs/*`; `loadDashboard() 52 → 8 (0 вне settings)`. |
| **F1** | `F1-B` ModalOrchestrator & Bus | `✅ DONE` | **✅ DONE (HEAD — `218L` + `orchestratorModules/*`)** | **98%** | `HEAD` (`Horizon-F7`: `ModalOrchestrator 218L` + `5` модулей) | `ModalOrchestrator.tsx` нарезан `1 106L → 218L` (`orchestratorModules/*` `213–303L`, `6/6 PASS`, `Max Depth = 1`); мелкий хвост: 6 `dente*` событий. |
| **F1** | `F1-C` Outbox v5 & ConflictSheet | `✅ DONE` | **✅ DONE (HEAD)** *(1 долг размера 943L)* | **95%** | `HEAD` (`6efc5d7477`) | Работает на единой очереди; плановая нарезка `OfflineSyncGuardModal.tsx` (`943L`) в `F8`. |
| **F2** | `F2-A` 6-Layer CSS DAG | `✅ DONE` | **✅ DONE (HEAD)** *(5 678 `!important`)* | **95%** | `HEAD` (`022b36e102`) | Каркас DAG чистый (`check:css-tokens=0`), но из `1 287` CSS лишь `15` с `@layer`; снос `!important` (`5 678`) завязан на `F2-C`/`S4`/`F8`. |
| **F2** | `F2-B` UI Kit (15+ примитивов) | `✅ DONE` | **✅ DONE (HEAD)** *(+`VirtualList`/`Kanban`)* | **100%** | `HEAD` (`098fabbc6c`) + `worktree` | Расширен до 18 примитивов (`DenteVirtualList`, `DenteKanbanBoard`, `EmptyStateIllustration` в worktree). |
| **F2** | `F2-C` Миграция экранов (Срезы 1–4) | `✅ DONE` | **🟡 PARTIAL** *(`83.1%` кнопок, `100%` таблиц)* | **84%** | `HEAD` (`03fb616faa`, `6d0e4116f8`) | **`raw_table = 0`**, НО осталось **`1 051` сырых `<button>`** (58% — в `schedule/` `422` + `imaging/` `146`) + **`60` `clinical_admin_secret_leak`** + **`27` `inline_style_token_bypass`**. |
| **F3** | Perf, Bundle Diet & Virtualization | `✅ DONE` | **✅ DONE (HEAD)** | **95%** | `HEAD` (`F3`: `48` файлов + `16` PNG) | `workspace-ui-labels` `8062.3→0 KB`, entry `247.2→36.4 KB`, 7 чанков `vite.config.ts` (`314→221`), `DenteVirtualList`, `WebGlContextLeaseManager` (`max=1`), `110/110 + 8/8` + `16/16` PNG `ACCEPT`. Хвост: `framer-motion` в `11` файлах. |
| **F4** | 5 Столпов UX & Hotkeys | `✅ DONE` | **✅ DONE (`F4` + `F11-C` Craft Base, `VisualQA R2 12/12 ACCEPT`)** | **100%** | `HEAD` (`S2-B` + `Horizon-F4`: `42`f + `12` PNG) | **`HotkeyScopeRegistry` (`global<view<modal<omnibar<text_input`), `CitoEmergencyIntakeModal` (без `patients[0]` бага в `VisitView`), `ClinicalGuidanceModal` + фиксы `AppTopBar` (`1440/390`), `VisualQA-F4 R2 12/12 ACCEPT`.** |
| **F5** | Ambient Voice & DENTA AI | `✅ DONE` | **🟡 PARTIAL (HEAD)** *(ядро DONE, реликт жив)* | **88%** | `HEAD` (`e2fc2fa2ce`) | `<DentaAssistantDrawer>` (`581L`) + `<AmbientVisitBar>` (`311L`) + 3 среды в `HEAD`. Хвост: старый `ChairsideCopilotHUD.tsx` (`460L`, `*Rub`) всё ещё жив и вызывается из `CopilotGlobalModals.tsx`. |
| **F6** | APK Diet, Capacitor v8 & Tablet | `✅ DONE` | **✅ DONE (HEAD)** | **97%** | `HEAD` (`121953f7fa`, `0bff19f7a5`) | `public/` `474.67 → 1.53 МБ`, 9 плагинов Capacitor v8, Tablet Chairside, `portalLightweight.css`. Мелкий хвост: `modalBackStack` в `ResponsiveModalSurface`. |
| **F7** | Visual Harness, 10 E2E & Hygiene | `⏳ OPEN` | **⏳ OPEN** | **5%** | `HEAD` (только `visual-audit-pipeline` R2) | `visual-harness.mjs` отсутствует; **`623`** одноразовых capture-скрипта; `docs/proofs/` вырос до **`1.67 ГБ` (`8 582` файла)**; `38` корневых `ctPlanning*.ts`; `3` дубля `tests/e2e/`; 1 проект в `playwright.config.ts`. |
| **F8** | Final Burn-Down & Release 2.0 | `⏳ OPEN` | **🟡 IN PROGRESS (6Г)** | **25%** | `HEAD` (`843a3ed4de`, `50ab00e908`, `8630df5392`) | 6Г фейк-тесты в `0`! Но монолиты `>450L` выросли **`283 → 308`** (`>800L`: `15 → 19`), общий `quality-ratchet` долг `8 875` (`type-assertion: 4 796`, `x!: 772`, `catch: 351`), нет прогона 70-Screen X-Ray на `0`. |
| **F9** | `F9-A` Chart System + `F9-B` 6 графиков | `✅ DONE` | **✅ DONE (HEAD — 6/6 графиков, `Horizon-F9B2`)** | **100%** | `HEAD` (`098fabbc6c`, `6054b4abc8` + `Horizon-F9B2`) | `6/6` графиков подключены (`45/45` тестов, `VisualQA-F9B2 R3 12/12 ACCEPT`): добавлены `DenteWaterfallChart` в `PnlRevenueSection` (`pnlRevenueModel.ts`, 0 `box.boxType`/`*Rub`) и 30d `DenteSparkline` (`useId()`) в `DoctorShiftEarningsCard` (`useDoctorShiftEarnings30d.ts`), фикс `ShiftSecondaryAccordion`. Мелкий долг (root `recharts`) вынесен в `F7/F8`. |
| **F10** | `F10-A` Craft/Motion + `F10-B` Branding/Showcase | `✅ DONE` | **✅ DONE (HEAD)** | **96%** | `F10-B`: `50b748de8e`; `F10-A`: `HEAD` (`74`f + `12` PNG) | Оба пакета в `HEAD`: `02-motion.css`, `EmptyStateIllustrations`, Schedule Craft (`12/12` PNG), `ClinicBrandingProvider`, `PatientShowcaseStudio`, `PublicBudgetSignPage` (`266L`), `brandingRoutes`. Минор: `ClinicBrandingProvider` в `DentePrintHeader`. |
| **F11** | `F11-A` Print / `F11-B` Workspaces / `F11-C` Craft | `✅ DONE` | **✅ A (`HEAD`, `2890b3512b`, R2 16/16) + ✅ B (`HEAD`, 18/18) + ✅ C (`Horizon-F4`)** | **100%** | `A`: `2890b3512b`; `B`: `745c817af9`; `C`: `Horizon-F4` | **A (`HEAD`):** `DentePrintEngine` (`0` `window.open`, `useShallow` + `ClinicBrandingProvider`), единый `06-print-a4.css`, R2 `16/16 ACCEPT`. **B (`HEAD`):** Darkroom `2×1`, `3-col Chat`, `DenteKanbanBoard`, `BulkPriceAdjusterSheet` (`54/54`, `X-Ray 12/12`, `18/18 ACCEPT`). **C (`Delight Layer`):** `DenteContextMenu`, `DenteMaskedInput`, `CopyableValue`, `useUnsavedGuard`, `smartClinicSearch` (`✅ DONE`). |
| **S1–S3** | `S1` Core + `S2` Onboarding + `S3-A` Shell | `✅ DONE` | **✅ S1 / 🟡 S2-B (92%) / 🟡 S3-A (88%)** | **93%** | `HEAD` (`098fabbc6c`, `f824d1eb86`, `1df3f00c5e`) | `ClinicLaunchWizard` (`688L`) + 14 треков + `SettingsWorkspaceShell` + поиск `Ctrl+K` в `HEAD`. Хвосты: мёртвый `RapidLaunchWizard` (`316L`), двойной бэкап/аудит и `SettingsImportsTab` в `SettingsSectionContent`. |
| **S4–S6** | `S4` Domains/Testers + `S5` IPC/Mobile + `S6` IT-Admin | `✅ DONE` | **✅ S4-A (`1232b5b473`) / ✅ S4-B (`VisualQA R2 16/16`) / ✅ S5-A / ✅ `S5-B` + `S6` (`HEAD`, `VisualQA R2 ACCEPT`)** | **98%** | `S4-A`: `1232b5b473`; `S4-B`: `HEAD`; `S5-A`: `6af0e80ccd`; `S5B-S6`: `HEAD` (`29` `git rm` + `22` PNG) | Домены 1–5 + 7–9 Настроек + `10/10` тестеров + `108+29` 2FP снесены (`654→517`), Mobile HIG 9/9 (`390×844`), `ItAdminConsoleSection` + `configBundleRoutes` (`45/45 + 9/9 PASS`). Хвост: `enabledSkills`/`enabledTasks` (`0328 C1–C4`), старые `telegram/`-адаптеры и 6 E2E `settings-onboarding/` (`F7`). |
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

#### `F4` — 5 Столпов UX & Power-User Hotkeys (`✅ DONE — Horizon-F4 + S2-B, VisualQA R2 12/12 ACCEPT`)
- Закрыты `ClinicLaunchWizard.tsx` (`S2-B`) и ключевой контур `F4` (`Horizon-F4`):
  - Создан и подключён сквозной `apps/web/src/lib/hotkeys/hotkeyScopeRegistry.ts` (`global < view < modal < omnibar < text_input`, RU/EN раскладка, без дублирования `Ctrl+K` / `F1` / `Escape`) и шпаргалка `ClinicalGuidanceModal.tsx`;
  - Починен P0-баг [`apps/web/src/VisitView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/VisitView.tsx) (`patients[0]` снесён) и внедрён `<CitoEmergencyIntakeModal>` (15-сек приём острой боли с 2 полями + чипами и идемпотентным `POST patient -> appointment -> visit`).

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

#### `F11` — Swiss Print Kit (`F11-A: ✅ DONE, VisualQA R2 16/16 ACCEPT`), Спецпространства (`F11-B: ✅ DONE`) и Delight Craft (`F11-C: ✅ DONE`)
- **`F11-A` (`✅ DONE — Horizon-F11A`):** закрыты все 3 системных хвоста: (1) `DentePrintDocument.tsx` и `DentePrintHeader.tsx` переведены на `useShallow` + `ClinicBrandingProvider` (`0` `useDocumentBrandingStore()`); (2) все 20+ печатных вызовов (`sanpin/`, `pediatric/`, `implants/`, `warranty/`, `documents/`, `pricesExportPrintHelpers.ts`, `collage/`, `cbct/`, `roster/`, `auditTrailHub`, `payroll/`) переведены на `DentePrintEngine` (`0` `window.open` / `document.write` в обход ядра); (3) legacy `@media print` консолидирован в `styles/layers/06-print-a4.css`, а по R2-приёмке (`VisualQA-F11A R2 16/16 ACCEPT`) починены белый лист печати в Dark Mode, `BottomSheetSurface` на `390px` для диплома, реальная сетка прейскуранта `390px` без `NESTED_BORDER_SOUP` и 0 `SOAP`/ALL CAPS.
- **`F11-B` (`✅ DONE — Horizon-F11B`, `VisualQA-F11B R3 18/18 ACCEPT`, `54/54`):** Darkroom `2×1`, 3-колоночный омниканальный чат, `DenteKanbanBoard`, `BulkPriceAdjusterSheet` (`/api/pricelist/bulk-adjust`).
- **`F11-C` (`Delight Layer` — `✅ DONE — Horizon-F4`):** `DenteContextMenu.tsx`, `smartClinicSearch.ts`, `DenteMaskedInput.tsx`, `CopyableValue.tsx`, `useUnsavedGuard.ts`.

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
| `IT-Admin & Pro Console` (`S6`) | `0%` | **Заглушка (`18` строк в `SettingsSectionContent.tsx:262-281`)** | ⏳ Рендерит статичную карточку + `SettingsRegistryFieldList` + `AuditHistory`. Нет Сейфа секретов UI, нет JSON/YAML Branch Clone Diff, нет панели 7 очередей/DLQ, нет Webhooks Replay, нет автосбора Diagnostics ZIP. |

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

#### `S5` (`S5-A ✅` & `S5-B ✅ DONE`) & `S6` (`✅ DONE — Horizon-S5B-S6`)
- **`S5-A` (`6af0e80ccd`):** 1:1 паритет Electron `preload.cjs` ⇄ `ipcHandlers.cjs` (+5 новых workstation-каналов), снос SVG-заглушек визиографа, изоляция `clinic_hardware_devices` по `workstationId` (`GAP-05` закрыт). *Техдолг размера:* `useHardwareSettings.ts` разросся до **`830L`** (#15 в списке монолитов).
- **`S5-B` (`✅ DONE — Horizon-S5B-S6`, `VisualQA R2 ACCEPT`):** физически снесены (`git rm`) **`29`** старых файлов `components/settings/mobile/` (`546 → 517` файлов в `settings`), вычищена мобильная вёрстка 9/9 разделов на `390×844` (без таблиц, клиппинга и `overflow-x`, типографика `StaffActiveList`).
- **`S6` (`✅ DONE — Horizon-S5B-S6`, `VisualQA R2 ACCEPT`):** подключена боевая `sections/it-admin/ItAdminConsoleSection.tsx` (Сейф секретов, Branch Clone 2-панельный Diff, 5 доменов очередей, Диагностика и проверка бэкапов) + `configBundleService.ts` / `configBundleRoutes.ts` (`routeFactories`), `pb-8` в `SettingsWorkspaceShell` (`1440×900`), `45/45` Web Vitest + `9/9` API/Shared + `22` PNG `docs/proofs/s5b-s6-settings/`. *(Дожим E2E `settings-onboarding/` и MCP Hub `0328` — в `F7`/`C3`).*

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
    SCREEN --> S3["3. Быстрый старт<br/>Подпись (Стилус/ПЭП) → Автозапись на Этап 1–2"]
    ORCH -->|"Ссылка семье (TG/WA/SMS)"| PUB["Публичная витрина + трекинг вовлечённости<br/>(«Открывал 3 раза · смотрел 12 мес» → Куратору)"]
```

#### Ключевые сценарии и компонентные контракты
1. **Стерильный режим «Показать пациенту» (с защитой 152-ФЗ и коммерческой тайны):**
   - Из `VisitView` или `TreatmentPlanStudioModal` кнопка «Показать пациенту» запускает `PresentationSession`: либо открывает/синхронизирует 2-й монитор/ТВ (`BroadcastChannel("dente-patient-display")` + короткий 4-значный WS-код спаривания для iPad/смартфона), либо переводит текущий iPad в полноэкранный режим с возвратом в CRM по 4-значному PIN врача (`TabletPatientHandoffOverlay`).
   - Проекция `PatientShowcaseProjection` гарантированно вырезает себестоимость, маржу, врачебные ремарки, коды `804н`, расходники («валики/перчатки») и чужие карточки.
2. **Упрощённая «человеческая» одонтограмма (`WheelerPatientMode`):**
   - Поверх здорового ядра Wheeler 2.5D добавляется чистый режим отображения `audience="patient"`: вместо 91 клинического кода показываются 5 понятных визуальных состояний («Здоров», «Требует лечения», «Нужно восстановление», «Отсутствует», «Запланировано»), а тап по проблемному зубу синхронно подсвечивает соответствующий **пин на рентгене/фото** (`PhotoToothPinOverlay`) и **этап плана**!
3. **Снятие ценового шока в 3 инструментах на карточке тарифа (`Эконом | ★ Рекомендуем | Премиум`):**
   - **Интерактивный калькулятор рассрочки (`3 | 6 | 12 | 24 мес`):** крупная цифра комфортного платежа (`от 14 500 ₽/мес`), рядом — честный итог и расчёт **возврата 13% НДФЛ** (`вернёте до 19 500 ₽ через справку клиники`).
   - **Поэтапная карта платежей («Платите по шагам, а не всё сразу»):** визуальная шкала «Сегодня (Этап 1): `38 000 ₽` → Через 2 недели (Этап 2): `54 000 ₽` → Через 3 месяца (Коронка): `65 000 ₽`».
   - **Щит гарантий и сроков:** понятная сводка «Всего 4 визита за 3 недели · Гарантия 3 года на работу».
4. **Замкнутый финал «Голосовая ремарка врача → Подпись → СБП-фиксация цены → Автозапись»:**
   - **Живая ремарка врача к смете (`DoctorVoiceQuoteAnchor`):** перед отправкой сметы домой врач за 20 секунд записывает короткое аудио-резюме (`Opus/WebM <= 250 КБ`) простыми словами (с привязкой к 2–3 срезам КТ или фото улыбки). **Жёсткий щит 323-ФЗ:** аудиопоток в `PublicBudgetSignPage` отдаётся **строго после 2FA-подтверждения (последние 4 цифры телефона пациента)** — превью-боты мессенджеров и случайные пересылки ссылки не слышат голос врача с разбором зубов!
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
- **API-контракт (минимальное расширение бэкенда, строго без устаревшего `/api/v1/`):** `POST /api/presentation-sessions` (создание короткого 4-значного pairing-кода + WS-комната `ws/presentation/:code`), `POST /api/public/budgets/:token/telemetry` (фиксация просмотра/выбранного срока рассрочки), `POST /api/treatment-plans/:id/accept-and-schedule` (утверждение тарифа + опциональное бронирование слотов Этапа 1 в 1 идемпотентной мутации).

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
   - Для детского приёма: быстрый бейдж **поведенческой шкалы Франкла (1–4)** + тихие подсказки предпочтений ребёнка для следующего визита.
6. **Бесшовный рабочий экран врача у кресла (`UnifiedChairsideSplitCanvas` на `>= 1280px` + `ChairsideRebookingStrip`):**
   - Ликвидирует прыжки врача по 4 разным вкладкам внутри приёма (`FRONTEND_GLOBAL` §4.1): слева закреплена **2.5D-формула Wheeler + лента снимков/КТ**, справа — единый плавный скролл-поток (`Жалобы/Статус/МКБ-10` → `Лечение + Голосовые диффы` → `Смета визита`).
   - **Повторная запись у кресла (`ChairsideRebookingStrip`):** в нижней панели закрытия приёма сразу предложены 3 ближайших окна этого врача/кресла через заданный интервал («через 7 дн · через 14 дн · профосмотр через 6 мес») → быстрое нажатие ставит запись ещё до выхода пациента из кабинета (прямая фиксация `chairside_rebooking` без очереди на ресепшен!).

---

### 5.3. `V3-F3` — Smart Reception, Zero-Paper Киоск / iPad Саморегистрации и 152-ФЗ Экран Ожидания

#### Продуктовая боль
Ресепшен в час пик тонет в бумажных договорах, анкетах здоровья и ручном перебивании паспортов; при этом данные об аллергии, написанные пациентом на листке, часто вообще не попадают в электронную карту врача.

#### Универсальный системный механизм: `PreVisitCheckinLoop` (Единый компонент для QR-телефона и iPad-киоска)
Один адаптивный UI-поток (`features/checkin/SelfCheckinFlow.tsx` поверх `ClinicBrandingProvider` + `MobileSelfCheckinModal`) работает в двух точках входа:
1. **Удалённый Pre-Visit (за 2–24 ч до визита):** автоматическая ссылка в сообщении-напоминании («Заполните анкету за 1 минуту дома, чтобы пройти к врачу без очереди»).
2. **Холл / iPad-киоск на ресепшене:** защищённый режим киоска с авто-сбросом сессии после завершения или 20 сек бездействия (никаких чужих ПДн на экране!), принудительной заменой истории браузера (`history.replaceState`, чтобы свайп «Назад» / кнопка Back никогда не вытащили анкету предыдущего пациента из `bfcache`!) и полной очисткой временного буфера, вход по номеру телефона (последние 4 цифры + код) или QR из напоминания.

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
  - Нажатие на смену врача в расписании → действие «Перенести всю смену (8 визитов)»: либо (а) пакетная проверка свободного коллеги той же специальности и пакетная пересадка всех записей, либо (б) 1-батч отправка согласований переноса пациентам в `Push → TG → MAX → WA` (без обзвона 8 человек вручную!).
- **Юнит-экономика услуг в Прейскуранте в реальном времени (`PricelistMarginStrip`):**
  - В `PricelistStudioTableView` для `owner`/`head_doctor` (скрыто для врачей/админов по `8n`) рядом с каждой услугой отображается реальная расчётная маржа в `₽` и `%` (`Цена − ЗП врача − Расходники по техкарте BOM − Заказ-наряд ЗТЛ − Эквайринг/Налог`), с мягкой красной подсветкой **убыточных/нулевых позиций** после роста закупочных цен!

---

### 5.4. `V3-F4` — Executive Multi-Clinic Command Center & Live Operations Wall

#### Продуктовая боль
Даже после `F9-B` графики живут как разрозненные вкладки аналитики без единой «приборной доски принятия решений» — владелец не видит прогноз кассового разрыва, не может сравнить филиалы на одном экране, не может в одно действие перейти от «пустой ячейки теплокарты во вторник» к обзвону листа ожидания, а врач в `ShiftView` до сих пор не видит свой 30-дневный тренд дохода.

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
     - `долги` / `касса` / `кнд смирнова` / `атол` / `тёмная тема` → мгновенный переход или быстрое действие без навигации по меню!
     - Если фраза сложная («подготовь план на 36 и 46 с рассрочкой») — 1 нажатием `Tab` пробрасывает её в `DentaAssistantDrawer`.
3. **Универсальное контекстное меню `<DenteContextMenu>` + `<HoverPatientPreviewCard>` (`createPortal`, `0` layout thrashing):**
   - ПКМ (и `Long Press 450ms` + `@capacitor/haptics` на планшете/смартфоне) в **4 горячих точках**: Слот расписания (статус, +15/30 мин, касса, лист ожидания, скопировать телефон), Зуб Wheeler (быстрый диагноз/пломба/коронка/норма/в план), Строка счёта (оплата, акт A4, QR СБП, возврат), Строка пациента (карта, запись, приём, чат).
   - Наведение на карточку пациента/слота (`180ms` задержка, `createPortal`) показывает богатую превью-карточку без перерисовки сетки.
4. **Zero-Lag Schedule Drag-and-Drop & Соло-поток «Без швов»:**
   - Перетаскивание и ресайз визитов в расписании на чистом `Pointer Events + GPU transform` (без HTML5 DnD багов и без лагов на 4 ГБ ОЗУ): 15-минутный магнитный шаг, мгновенная подсветка наложений и свободных кресел до отпускания кнопки, мгновенный `Ctrl+Z` (Undo) при случайном сдвиге.
   - **Соло-конвейер «Приём → Касса»:** в `VisitView` для `solo_doctor` финальная кнопка открывает предгидратированную кассу прямо с позициями этого приёма (0 «0 ₽» пустых форм и 0 переходов через `FinanceView`), плюс честный экспресс-ввод «Острая боль (ФИО + Телефон)» через уже смонтированный `<CitoEmergencyIntakeModal>` (`VisitView.tsx:45-90` + `f4CitoEmergencyIntake.test.tsx`), при этом остаточный автоподбор `patients[0]` нужно дожать в `useVisitProtocolSync.ts:189-190`.
   - Доукомплектация базового крафта (`F11-C`): `<DenteMaskedInput>` (авто-вставка телефона/денег в `*Kopecks`/дат/СНИЛС/ИНН), `<CopyableValue>` (`Copy → Check`), `useUnsavedGuard` в `ResponsiveModalSurface`, быстрый Mute (`SoundFeedbackService`) с ролевым профилем тишины.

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
   - Ближайший визит с быстрым подтверждением/переносом и кнопкой «Маршрут в Яндекс.Картах» + предварительной анкетой (`V3-F3`).
   - Личная галерея снимков ОПТГ/визиограммы и фото «До/После» (с разрешением врача на публикацию в кабинет!).
   - Вкладка «Мой план лечения» — та же стерильная витрина `PatientShowcaseStudio` с 3 тарифами, рассрочкой и подписанием.
4. **Лояльность 2.0 (Абонементы, Бонусы, Подарочные сертификаты), Семейный баланс, СБП и Справка ФНС КНД 1151156:**
   - **Карточки активных Абонементов (`patient_abonements`):** остаток визитов (`2 из 4`), дата окончания, кнопка «Записаться по абонементу».
   - **Бонусный баланс и Сертификаты (`patient_bonus_balances`, `gift_certificates`):** доступные баллы + баннер «Скоро сгорит X баллов (до даты)» и привязанные подарочные сертификаты с балансом и QR для предъявления на кассе.
   - Переключатель профилей семьи (`Я | Ребёнок | Супруг`) с общим семейным депозитом (`family_groups`, `*Kopecks`) и кнопкой оплаты счёта/аванса через СБП QR прямо из PWA/APK/Telegram.
   - **Цифровой Паспорт имплантата и гарантий (`1s Implant Loop`):** после 1-секундного сканирования коробки имплантата на приёме у пациента в кабинете автоматически появляется карточка с брендом, серией/размером, датой установки, QR-проверкой и графиком обязательных профосмотров.
   - Раздел **«Налоговый вычет 13%»:** выбор года → предпросмотр суммы к возврату → «Заказать / Скачать справку» поверх готового бэкенда `L1` (ч/б 2-стр. PDF/XML КНД 1151156) — снимает до 80% сезонной рутины с ресепшена в январе–марте!
5. **Мобильный пульт сотрудника и руководителя (`DENTE Staff Mobile Lite`, тот же `390×844` shell без второго приложения):**
   - **Врачу в дороге:** расписание смены на сегодня/завтра карточками, просмотр снимков ОПТГ/фотопротокола, быстрое одобрение CAD-модели коронки от техника ЗТЛ (`V3-B2`), быстрый голосовой диктант задачи ассистенту и вход в QR-фотомост.
   - **Владельцу / Главврачу:** пульс выручки и загрузки кресел, Push-одобрение скидок `> 20%` и возвратов, тревожные сигналы `V3-B6` (`clinic_anomaly_alerts`: снимок без оплаты, просрочка рассрочки).

---

### 5.7. `[USER-DIRECTIVE]` `V3-F7` — КЛКТ-Станция нового поколения: Неубиваемая Автодуга, Мгновенный КТ-Фокус и Хирургические Оси Имплантатов

> **Прямая директива Создателя:** *«КЛКТ — автодуга должна железно работать на любых рандомных пациентах (металл, беззубые, кривая голова, малый FOV, дети), КТ-фокус — мгновенный и удобный, а позиционирование осей имплантата — пиздато и удобно, лучше 3Shape / Exoplan / Romexis».*

#### 5.7.1. Честный рентген Автодуги (Dual-Stack и 7 доказанных причин срыва на рандомных КЛКТ)

Инструментальный аудит и граф вызовов (`codebase-memory trace_path`) вскрыли **два конкурирующих стека автодуги**:
1. **Стек A (Живой боевой — `9` продакшен-вызывателей):** [`apps/web/src/components/radiology/cbctAutoArchEngine.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/cbctAutoArchEngine.ts) + `autoArch/{axialMipExtractor, occlusalZPlaneDetector, occlusalPeakUtils, polarRayTracer, fdiAnchorHarmonizer, adaptiveBoneTails}.ts` + сплайны `archSpline/*` (работает в `CbctMprImplantStudioModal`, `useCbctStudioArchReconstruction`, `useCbctDicomLoader`, `useCbctStudioLifecycle`, `useCbctTunerData`).
2. **Стек B (Мёртвый/тестовый дубль — `0` продакшен-вызывателей в UI!):** [`packages/shared/src/radiology/archDetectEngine.ts`](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/radiology/archDetectEngine.ts) (`autoDetectDentalArch` без Z-детектора — слепо берёт `mid-Z`, хардкодит `origin: [0,0,0]` на `:257`, не клампит металл `>3000 HU`, прилипает к единственному яркому вокселю на луче `:203`) + [`cbctArchDetectSliceEngine.ts:386-480`](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/radiology/cbctArchDetectSliceEngine.ts#L386-L480) (до сих пор светит запрещённый Мандатом 8x канцелярит `ФОРМА 043/У` и `Приказа Минздрава РФ № 804н`!) + обёртка [`components/dicom/panoramicArchModules/panoramicArchAutoDetect.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/dicom/panoramicArchModules/panoramicArchAutoDetect.ts) (жива только в 2 тестах).

**7 доказанных математических причин, почему даже живой Стек A срывается на реальных рандомных пациентах (`[ФАЙЛ:СТРОКА]`):**
1. **Знаковая инверсия оси Z между зубатыми, беззубыми и сомкнутым прикусом:**
   - В [`occlusalZPlaneDetector.ts:64`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/autoArch/occlusalZPlaneDetector.ts#L64) при двух пиках эмали: `mandible → dualArches[0].zMm` (минимальный Z), `maxilla → dualArches[1].zMm` (максимальный Z).
   - Но на строках [`:84`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/autoArch/occlusalZPlaneDetector.ts#L84) и [`:92`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/autoArch/occlusalZPlaneDetector.ts#L92) (беззубые челюсти — `bonePeaks`/`cancellousPeaks`) знак **перевёрнут вверх ногами**: `mandible → bonePeaks[length - 1].zMm` (максимальный Z!), `maxilla → bonePeaks[0].zMm` (минимальный Z)!
   - В [`occlusalPeakUtils.ts:47`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/autoArch/occlusalPeakUtils.ts#L47) (сомкнутый прикус с 1 пиком эмали) смещение тоже инвертировано (`mandible: [+3.5..+10.0]`, `maxilla: [-3.0..-9.0]`)! В результате на реальном беззубом или сомкнутом КЛКТ выбор «Нижняя челюсть» улетает в верхнюю челюсть / основание черепа.
2. **Нулевая компенсация наклона головы (Pitch / Roll):** [`cbctAutoArchEngine.ts:37-38`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/cbctAutoArchEngine.ts#L37-L38) строит один плоский горизонтальный `centerZMm` и режет плоский `6 мм` MIP. При кивке головы ±12° или крене ±8° плоский срез одновременно цепляет резцы верхней челюсти, моляры нижней и шейные позвонки.
3. **Металлические артефакты (`>3000 HU`, коронки, амальгама, штифты) уводят лучи в щёку/язык:** [`axialMipExtractor.ts:84-92`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/autoArch/axialMipExtractor.ts#L84-L92) сначала берёт максимум (`MIP`), и лишь потом обрезает потолок на `3500 HU`. Лучи артефакта (`1800–3500 HU`) всё равно доминируют над костью (`400–850 HU`), а в [`polarRayTracer.ts:75-79`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/autoArch/polarRayTracer.ts#L75-L79) при `maxHU >= 1800` порог луча подскакивает до `1000 HU`, заставляя луч игнорировать реальный костный гребень (`450 HU`) в соседнем дефекте!
4. **Хардкод центра челюсти и координатных границ:** [`polarRayTracer.ts:43-47`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/autoArch/polarRayTracer.ts#L43-L47) жёстко режет `centerX = Math.max(-45, Math.min(45, teethX))` и прибавляет `centerY = teethY + 25.0`. На КЛКТ с положительным `originMm = (0,0)` (центр `120×120 мм` на `+60 мм`) это силой уводит центр на `15 мм` вбок, а `+25 мм` ломает детский сменный прикус (глубина дуги `15–18 мм`) и сканы с инвертированным Y!
5. **Крах на сегментном FOV (`5×5` / `8×8 см`):** [`occlusalZPlaneDetector.ts:31`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/autoArch/occlusalZPlaneDetector.ts#L31) требует `depth > 100` (падает на вокселе `0.4 мм` с 85–95 срезами), а [`fdiAnchorHarmonizer.ts:14,33-37`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/autoArch/fdiAnchorHarmonizer.ts#L14-L37) всегда запускает 16 полярных лучей `-14°..194°`: 10–12 лучей бьют в воздух за пределами 5×5 см и возвращают дефолтную дугу!
6. **Насильственная билатеральная симметрия:** [`fdiAnchorHarmonizer.ts:56-69`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/autoArch/fdiAnchorHarmonizer.ts#L56-L69) при асимметрии `>12 мм` подмешивает `0.7 * rMean` — при односторонней адентии, резекции или малом FOV алгоритм утягивает реальный гребень в воздух.
7. **Тяжёлое ручное редактирование 16 точек:** [`cbctArchManipulatorRenderer.ts:18-110`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/archSpline/cbctArchManipulatorRenderer.ts#L18-L110) показывает 16 мелких 3px узлов, а [`useCbctStudioArchReconstruction.ts:74-141`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/studioModal/useCbctStudioArchReconstruction.ts#L74-L141) при каждом микродвижении заново запускает полную реконструкцию ОПТГ + всей серии кросс-секций без двухфазного `coarsePreview: true` (WebGL2 `< 2 мс` на `pointermove` → full-res на `pointerup`).

#### 5.7.2. Целевая архитектура Автодуги v2 (`Unified Robust Auto-Arch Pipeline`)

Консолидируем оба стека в **единый SSOT** (`cbctAutoArchEngine.ts`, удалив дубль из `panoramicArchAutoDetect.ts` по 2FP после переноса чистых тестов) со следующей 6-ступенчатой отказоустойчивой геометрией:

```mermaid
flowchart LR
    V["1. Ориентация & Z-Sign Lock<br/>(DICOM ImageOrientationPatient +<br/>проверка коронки/корни/подбородок)"] --> M["2. Metal Suppression Pre-Pass<br/>(Воксели >2800 HU → мягкий кламп 1500 HU<br/>до проекции + 3×3 медиана против звёзд)"]
    M --> P["3. Авто-выравнивание окклюзионной плоскости<br/>(RANSAC / PCA плоскости по эмали или<br/>альвеолярному гребню → Pitch & Roll ±20°)"]
    P --> F{"4. Детектор типа FOV<br/>(Полный >=10×10 | Полудуга 8×8 | Сегмент 5×5)"}
    F -->|"Полная / Детская"| FULL["Адаптивный контур кости (HU 320..1800)<br/>+ удаление позвоночника (posterior crop)<br/>+ медианная ось (Distance Transform / Ridge)<br/>+ условная симметрия только при 2-стороннем сигнале"]
    F -->|"Сегмент 5×5 / 8×8"| SEG["Локальный PCA-сплайн сегмента<br/>(без фантомных лучей в воздух и без defaultAnchors!)"]
    FULL --> C5["5. Свёртка в 5 магнитных контрольных точек<br/>(Правый моляр · Пр. клык · Симфиз · Лев. клык · Лев. моляр)<br/>+ прилипание к костному гребню в радиусе 3 мм"]
    SEG --> C5
    C5 --> GL["6. 60 FPS WebGL2 Live Reslice<br/>(coarsePreview на drag -> full-res на pointerup)"]
```

- **Точные инженерные правила для всех 5 сложных клинических кейсов:**
  1. **Металл / амальгама / множественные коронки и имплантаты (некалиброванные КЛКТ-единицы и пики >2800 HU):** перед расчётом MIP и центроида плотностная шкала нормализуется через **`cbctIntraVolumeHuCalibrator`** (по фактическому пику воздуха и плато мягких тканей томографа, чтобы беззнаковые 12-битные выгрузки `0..4095` без HU-калибровки не превращали щёку в кость!), а затем применяется **нелинейное подавление металла** выше калиброванного порога коронок + 3×3 медиана на бинаризованной маске. В трассировщике порог гребня привязывается строго к **откалиброванному окну альвеолярной кости** (`air_plus_margin..dentin_ceiling`), никогда не задираясь от металлического блика!
  2. **Полностью беззубая челюсть (адентия, остеопороз D4):** единая каноническая ось Z (через `DICOM Direction Cosines` + анатомический детектор «где шире костный массив черепа/носовой полости vs нижний край подбородка» — **0 инверсий знака!**). При отсутствии эмалевых пиков движок переключается в режим **калиброванной трабекулярной/кортикальной кости**, автоматически отсекает шейные позвонки (кластер в задней трети `Y > jawBackLimit`) и строит сплайн строго по центру медианной оси костного гребня.
  3. **Наклонённая голова (`Pitch ±20°`, `Roll ±15°`):** вместо плоского `z = const` вычисляется наклонная окклюзионная плоскость `z(x, y) = z0 + ax·x + ay·y` через взвешенный RANSAC по точкам максимальной плотности коронок/гребня. Реслайс MIP для поиска дуги и базовая панорама выравниваются по этой плоскости (с явной кнопкой в HUD `Выровнять горизонт` и возможностью ручной подстройки pitch/roll колёсиком на корональном/сагиттальном срезе).
  4. **Малый/сегментный FOV (`5×5`, `6×6`, `8×8 см`):** определяется по физическим размерам объёма (`physicalSizeMm.x < 95 || physicalSizeMm.y < 95`) и заполненности квадрантов (0 привязки к `depth > 100`!). В сегментном режиме алгоритм **не дорисовывает фантомную вторую половину челюсти** — он строит короткую точную дугу из 3–5 точек строго по присутствующему в объёме сегменту кости (`distanceTransform` скелетизация + 2D квадратичный/Catmull-Rom сплайн) и мгновенно центрирует ОПТГ на этот сегмент.
  4б. **Аналитическая 0-ML математика всех 4 геометрий челюстей, плотностных масок и расчёта `T_opt` (`[USER-DIRECTIVE]`):**
      1. *Самокалибровка гистограммы и плотностные слои (без нейронок):* до трассировки `cbctIntraVolumeHuCalibrator` находит фактические пики томографа: воздух (`< -300 HU`), мягкие ткани (`-100..+150 HU`), трабекулярная кость (`200..600 HU`), кортикальная кость и дентин корней (`600..1600 HU`), **эмалевые коронки / бугры / пломбировочные «бусины»** (`1600..2800 HU`) и жёсткий металл (`> 2800 HU` → подавляется до морфологии лучей, но сохраняется как маска коронок/штифтов).
      2. *Автоклассификация 4 геометрий (по Z-профилю масок и LR-балансу вокселей, 0 жёсткого `depth > 100`):*
         - **`full_both_jaws`:** активность эмали/кости в обеих окклюзионных полусферах (`Z_upper` и `Z_lower`) → вычисляются независимые AP-траектории для верха и низа (если их AP-центры расходятся `>= 2.0 мм` — верх и низ не «стык в стык»!);
         - **`hemi_jaw_left | hemi_jaw_right`:** асимметрия массы кости/эмали относительно средней сагиттальной плоскости `> 3.5×` → трассировка **только одной С-ветви** (строгий запрет на достройку симметрии в пустой воздух);
         - **`maxilla_only`:** костно-эмалевый пик + свод пазух/твёрдого нёба в верхней зоне Z при воздушном минимуме в нижней трети;
         - **`mandible_only`:** подковообразная кортикальная дуга тела/угла нижней челюсти при пустом верхнем поле Z и отсечением заднего кластера шейных позвонков.
      3. *Аналитическая ширина дуги `T_opt` (FWHM) и батч 4–6 ОПТГ:* по поперечным профилям калиброванного костно-корневого коридора вычисляется оптимальная толщина фокального слоя `T_opt = clamp(ridgeWidthP90 + 3.0 мм, 8.0, 20.0)`, а движок генерирует **4–6 смещённых/раздельных ОПТГ** (`Core T_opt`, `+2.5 мм`, `-2.5 мм`, `Maxilla-Best`, `Mandible-Best`, опц. `Thin-Sharp 6–8 мм`) с тонкой координатной сеткой `0..1000` и точными `widthPx × heightPx` для мультимодального анализа и тихого фонового `4/6/9/12/16`-срезового реслайсера имплантации (см. [`CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md §3.7`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md)).
  5. **Детский сменный прикус (6–12 лет, зачатки постоянных зубов под молочными):** вместо жёсткого `teethY + 25.0` центр кривизны вычисляется геометрически по фактическому bounding-box и кривизне костного массива (радиус дуги адаптивно `14..45 мм`, 0 хардкода `[-45, 45]`!). Слэб MIP для детей расширяется до `8–10 мм` по Z с акцентом на окклюзионную треть (чтобы зачатки не рвали дугу зигзагом), а при включении детского режима FDI автоматически маппит `55..85` + постоянные `16/26/36/46`.
  6. **5 магнитных контрольных точек (вместо 16 мелких!) + опциональный режим «Показать 16 ориентиров»:** по умолчанию на аксиальном срезе врач видит **ровно 5 крупных хватких точек (`24×24px` hitbox, `10px` видимое кольцо с мягким ореолом)**: `Пр. моляр`, `Пр. клык`, `Центр (Симфиз)`, `Лев. клык`, `Лев. моляр`. При перетаскивании точки работает **мягкий костный магнит** (подтягивает узел к центру кортикальных стенок в радиусе `3 мм`, временно отключается при удержании `Alt`), а ОПТГ перерисовывается в WebGL2 на **`60 FPS`** (`coarsePreview: true` при drag → full-res сразу на `pointerup`, 0 фризов на 4 ГБ ОЗУ!).

---

#### 5.7.3. Мгновенный Anatomical КТ-Фокус (Апгрейд `cbctArchFocalTrough`, `panoramicCrosshairSync` и `DicomClippingRoiPanel`)

**Доказанные дефекты AS-IS:**
- [`DicomClippingRoiPanel.tsx:27-60`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/imaging/dicomToolboxRibbonModules/DicomClippingRoiPanel.tsx#L27-L60) и [`DicomClippingControls.tsx:28-43`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/imaging/dicomToolboxRibbonModules/DicomClippingControls.tsx#L28-L43): хардкодные синие фоны `#0b1120/#1e293b/#334155`, `zIndex: 10002`, ALL CAPS `"ОБРЕЗКА ROI"`, сырые `<button>` и конкурирующий `var(--primary)`, фиксированный `left: 140px` без `createPortal`.
- При клике по зубу или точке панорамы [`panoramicCrosshairSync.ts:56-66`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/mpr/curvedViewport/handlers/panoramicCrosshairSync.ts#L56-L66) двигает `crosshairMm` и `activeCrossSectionIdx`, но **не поворачивает ортогональные MPR-срезы по локальной нормали к дуге** и **сбрасывает/перестраивает всю серию кросс-секций** при смене толщины фокального слоя (`useCbctStudioArchReconstruction.ts:74-141`).
- [`DentalUniversal3DViewer.tsx:151`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/imaging/DentalUniversal3DViewer.tsx#L151) всё ещё держит прямой `fetch("/api/v1/scans/sessions/...")` в обход `denteClinicalReadHeaders` и `unwrapEnvelope`.

**Целевой UX — `Мгновенный Anatomical Focus Engine`:**
1. **Единый клик → 4 синхронных вьюпорта строго по нормали к дуге:**
   - Врач кликает на **любой зуб в мини-полоске FDI (`18..48` / `55..85`)**, на **точку на ОПТГ** или делает **двойной клик на беззубом седле** на аксиальном срезе.
   - Система за `< 16 мс` вычисляет проекцию на дугу (`s`, `tangent2D`, `normal2D`, `centerZMm` гребня) и синхронно выставляет все 4 окна:
     - **Аксиальный (Axial):** перекрестие в центре гребня, линия нормали и синяя/бирюзовая зона фокального слоя вокруг дуги;
     - **Вестибуло-оральный срез (Cross-Section / Bucco-Lingual):** срез строго по `normal2D` к дуге (не по мировой оси X/Y!) + автоматический замер ширины и высоты гребня (`alveolarRidgeMorphometry`) в углу без перекрытия кости;
     - **Мезио-дистальный срез (Tangential):** срез строго по `tangent2D` к дуге — сразу видны корни соседних зубов и мезио-дистальный коридор!
     - **3D Объём (VOI Focus Box):** автоматически подрезает (clip) 3D-рендер вокруг выбранного сегмента (`±18 мм` по дуге) с плавным перелётом камеры лицом к вестибулярной стенке, **не сбрасывая текущий зум пользователя** при последующей смене толщины фокального слоя!
2. **Живая толщина фокального слоя без слёта масштаба (`Live Focal Trough Slider`):**
   - Прямо на заголовке ОПТГ (и колёсиком при удержании `Alt` на аксиальном срезе) — компактный контрол толщины фокального слоя: **`1 мм` (эндо-тонкий срез)** · **`12 мм` (стандарт)** · **`Переменный 9↔20 мм`** (`calculateVariableTroughThicknessMm` уже готов в `cbctArchFocalTrough.ts` — вывести быстрым пресетом!) · **`25 мм` (полная ОПТГ)** + режим проекции `Средний (RaySum)` / `MIP` / `Толстый срез`.
   - На аксиальном срезе границы фокального слоя (`innerBoundary` / `outerBoundary`) плавно раздвигаются в реальном времени при перетаскивании **прямо за пунктирную границу слоя на канвасе**, а `transforms` (pan/zoom всех 4 окон) **жёстко сохраняются (`preserveViewportTransform: true`)**!
3. **Чистая панель ROI-обрезки (`DicomClippingRoiPanel` v2):** переписывается на `DentePopover` (`createPortal`), `DenteSegmented`, `DenteButton`, 0 `#0b1120/#1e293b`, 0 `zIndex: 10002`, Sentence case + 3 быстрые пресет-кнопки: `Вся челюсть`, `Только сегмент зуба`, `Убрать противоположную челюсть` (срезает антагонистов по **наклонной окклюзионной плоскости `z(x, y)`** из шага 3 с учётом Pitch/Roll головы, а не плоским горизонтальным срезом!).

---

#### 5.7.4. Идеальное позиционирование осей имплантата (`Implant Axis Studio Pro` — лучше 3Shape / Exoplan / Romexis)

**Доказанные дефекты AS-IS (почему сейчас неудобно хирургам):**
- [`crossSectionMouseMoveLogic.ts:65-71`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/mpr/curvedViewport/handlers/crossSectionMouseMoveLogic.ts#L65-L71): **критический баг stale-closure при перетаскивании** (`startX: params.implantEntryXOffsetMm` вместо `delta.newXOffset` при уже обновлённых `clientX/clientY` — имплантат «уплывает» и дёргается под мышкой!).
- [`useCbctStudioModalState.ts:136-141`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/studioModal/useCbctStudioModalState.ts#L136-L141): ровно **1** глобальный имплантат и всего **3 скаляра** (`xOffset`, `depth`, `angulationDeg` с жёстким порогом `±30°` в [`constants.ts:42-43`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/mpr/curvedViewport/constants.ts#L42-L43) — невозможно поставить `All-on-4` `35°–45°` или мост из 2–6 опор!).
- [`panoramicImplantRenderer.ts:52-57`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/mpr/curvedOverlay/panoramicImplantRenderer.ts#L52-L57): на ОПТГ имплантат всегда рисуется **строго вертикально** (`panoX` одинаков для шейки и апекса — 0 мезио-дистального наклона!).
- [`CbctMprImplantStudioModal.tsx:363,375`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/CbctMprImplantStudioModal.tsx#L363-L386): матрёшка `<DentalLabStudioModal>` поверх КЛКТ и `zIndex: 999999`.
- [`fastMarchingNerve.ts:238-243`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/fastMarchingNerve.ts#L238-L243): чужой бренд `"VATECH"` в текстах предупреждений (нарушение Мандата `8x/8ap`).

**Целевая архитектура `ImplantAxisStudioPro` (6 киллер-механик, делающих расстановку осей феноменально удобной):**

1. **Единая 6-DOF 3D-поза каждого имплантата + Массив опор (`plannedImplants[]` до 12 шт.):**
```ts
// packages/shared/src/radiology/implantAxisContracts.ts
export interface PlannedImplant3D {
  readonly id: string;
  readonly toothFdi: number; // 11..48
  readonly specId: string; // бренд, линейка, D (мм), L (мм), платформа, апекс
  /** 3D-позиция центра платформы (шейки) в мировых координатах КЛКТ (мм) */
  readonly platformWorldMm: { readonly x: number; readonly y: number; readonly z: number };
  /** Единичный 3D-вектор оси имплантата (от платформы к апексу) */
  readonly axisUnit3D: { readonly x: number; readonly y: number; readonly z: number };
  /** Локальные углы относительно нормали дуги (для удобного HUD и хоткеев) */
  readonly buccoLingualDeg: number;  // -45°..+45° (поддержка All-on-4!)
  readonly mesioDistalDeg: number;   // -45°..+45° (реальный наклон на ОПТГ и тангенциальном срезе!)
  /** Протетический модуль Crown-Down */
  readonly prosthetic: {
    readonly showVirtualCrown: boolean;
    readonly crownHeightMm: number;       // по умолчанию 8.5 мм
    readonly screwChannelExtensionMm: number; // луч выхода винта вверх, по умолчанию 14 мм
    readonly abutmentAngleDeg: number;         // прямой (0°) или угловой мультиюнит (быстрые чипы 0°/15–17°/30° + 45°)
    readonly abutmentAzimuthDeg: number;      // поворот углового мультиюнита 0..360°
    readonly collarHeightMm: 1.5 | 2.5 | 3.5 | 4.5;
  };
  /** Группа моста / балки для расчёта параллельности и линий дивергенции */
  readonly bridgeGroupId?: string | null;
}
```

2. **Протетически-ориентированное планирование `Crown-Down` (Виртуальная коронка + Шахта винта + Мультиюнит `0°/17°/30°`):**
   - Над платформой имплантата прямо на кросс-секции, тангенциальном срезе и в 3D отображается **полупрозрачный силуэт анатомической коронки** выбранного зуба FDI (резец / премоляр / моляр — масштабируется по гребню или заменяется подгруженным интраоральным STL-сканом!) и **луч шахты винта** (тонкий яркий вектор вверх от платформы).
   - Врач **в ту же секунду** видит ортопедическую реальность:
     - Зелёная зона выхода винта: *«Винтовая фиксация · выход в центральную фиссуру / нёбный бугорок»*;
     - Янтарная/красная зона: *«Выход винта на вестибулярную поверхность / режущий край — переключите мультиюнит на `17°` или измените наклон на `−6°`»*.
   - Переключатель мультиюнита **`[ 0° | 17° | 30° ]`** (и быстрый выбор `15° / 45°` под линейку клиники прямо в пилюле над имплантатом) мгновенно изламывает луч шахты винта в месте абатмента и показывает, компенсирует ли угловой абатмент анатомический наклон корня/гребня!

3. **Переключатель режимов срезов: `Arch-Normal` ↔ `Implant-Centric 360° Lock` (главная фишка против язычной перфорации!):**
   - **Режим `Arch-Normal` (по умолчанию при старте):** вьюпорты привязаны к дуге — слева вестибуло-оральный срез (`Cross-Section`), справа мезио-дистальный (`Tangential`), сверху `Axial`, внизу `ОПТГ`. Удобно быстро ставить и выравнивать имплантат между соседними корнями.
   - **Режим `Implant-Centric 360° Lock` (1 кнопка или хоткей `L`):**
     - Камера и MPR-плоскости **жёстко запираются на продольную ось `axisUnit3D` выбранного имплантата** (имплантат стоит строго вертикально по центру окна, а вся челюсть вращается вокруг него!).
     - Вьюпорт 1 — **Осевой срез (поперёк имплантата на уровне шейки / середины / апекса — скролл движется строго вдоль тела имплантата от платформы до верхушки с шагом `0.5 мм`!)**.
     - Вьюпорт 2 — **Вращаемый радиальный срез `0°..360°` вокруг оси имплантата**: хирург крутит колёсико мыши (или нажимает `Space` для плавного 3-секундного облёта 360°!) и за один оборот вокруг имплантата на 100% проверяет, нет ли **язычной перфорации в подъязычной ямке**, вестибулярной фенестрации, контакта с корнем соседа или перфорации дна пазухи на ЛЮБОМ азимуте (`0°..360°`), а не только в 2 стандартных плоскостях!

4. **Хваткие манипуляторы, тактильные жесты, микрошаг `Shift` и стек `Ctrl+Z / Ctrl+Y`:**
   - **Чиним `crossSectionMouseMoveLogic.ts:65-71` на корню:** все дельты считаются строго от зафиксированного `pointerdown` снапшота (`initialPose`) без stale-перезаписи состояния в `mousemove`, с `setPointerCapture` и `requestAnimationFrame` синхронизацией!
   - **3 интуитивные ручки на кросс-секции И на мезио-дистальном срезе (крупный хитбокс `24×24px`, на планшете `44×44px`):**
     - **Верхнее кольцо (Шейка / Платформа):** перетаскивание меняет точку входа, **удерживая апекс на месте** (с живым числовым бейджем `±мм` и `°` прямо у курсора).
     - **Нижнее кольцо (Апекс / Верхушка):** перетаскивание наклоняет ось имплантата, **удерживая платформу на месте** (диапазон `±45°` в обеих плоскостях!).
     - **Центральное тело имплантата:** параллельный перенос по X/Z без изменения угла.
   - **Точность и клавиатурный контроль хирурга:**
     - По умолчанию мягкий магнитный шаг **`0.5 мм`** (смещение) и **`1°`** (угол);
     - С зажатым **`Shift`** — ювелирный микрошаг **`0.1 мм / 0.25°`**;
     - Клавиатура (в скоупе `view:cbct` через `HotkeyScopeRegistry`, строго по физическому `e.code` — независимо от русской/английской раскладки, и с пропуском при фокусе внутри инпута!): `↑↓←→` сдвиг `0.5 мм` (`Shift+стрелки` — `0.1 мм`), `KeyQ / KeyE` — наклон `±1°` (`Shift+Q/E` — `±0.25°`), `BracketLeft` / `BracketRight` — длина (`8.5..13 мм`), `Minus` / `Equal` — диаметр (`3.5..5.0 мм`), **`Ctrl+Z / Ctrl+Y`** — 50-шаговый Undo/Redo для всех осей и длин!

5. **3D Ореол Безопасности (`Safety Halo`) и Линии Параллельности (`All-on-4 / Мосты`):**
   - Вокруг каждого имплантата во всех проекциях (Axial, Cross-Section, Tangential, ОПТГ с реальным наклоном `mesioDistalDeg`!, 3D) рисуется тонкий пунктирный 3D-кокон:
     - **`1.5 мм`** радиальный буфер до корней соседних зубов (при сближении `< 1.5 мм` зона подсвечивается янтарным/красным с точной цифрой `1.1 мм до корня #45`);
     - **`3.0 мм`** минимальный межимплантатный шаг (если два имплантата ближе `3.0 мм` по платформам или `2.0 мм` по апексам — живая красная перемычка между ними с цифрой расстояния);
     - **`2.0 мм`** апикальный и латеральный коридор до канала нерва (`fastMarchingNerve.ts` — полностью очищенный от чужого бренда `"VATECH"`!) и до дна гайморовой пазухи / полости носа;
     - **Индикатор толщины кортикальной стенки** (`Вестиб.: 1.8 мм · Язычн.: 2.1 мм`, красный маркер при `< 1.0 мм` — риск резорбции/фенестрации!).
   - **Инструмент Параллельности (для мостов и `All-on-4 / All-on-6`):**
     - При наличии `>= 2` имплантатов в одной челюсти включаются пунктирные **направляющие параллельности** (проекция оси опорного имплантата на соседние срезы) и живой бейдж угла дивергенции (`∠ 3.4° · Параллельно`).
     - Кнопка **`Выровнять параллельно #46`** (либо пресет **`All-on-4: 30° обход пазухи/ментального отверстия`**) мгновенно выставляет точную ось с сохранением точки входа и записью в стек `Ctrl+Z`.

6. **Кнопка `[Проверить позицию]` (Имплант-Критик с Ghost-Осью + Применение и `Ctrl+Z`):**
   - Никаких дев-понтов `LLM / Gemini / <300мс` (Мандат `8zg`) — спокойная клиническая кнопка **`Проверить позицию`** (в правой панели планировщика имплантата).
   - Формирует компактный обезличенный геометрический пакет (без ФИО/ПДн — 152-ФЗ!): либо (а) обзорный **батч 4–6 смещённых ОПТГ с тонкой координатной сеткой и точными `widthPx × heightPx`** → 2-ступенчатая фоновая нарезка **`4/6/9/12/16` кросс-секций с шагом `1–2 мм`** (`OffscreenBackgroundVoxelSlicer`, без скачков интерфейса и под лимитом `<= 64 МБ` `ResourceLeaseArbitrator`), либо (б) 3D-поза имплантата, толщина кортикальных стенок, HU по Misch (`D1–D4`), зазор до канала/пазухи/корней и выход шахты винта.
   - Сервер/аналитический движок (детерминированный биомеханический оптимизатор + опциональный `implant_collage_reasoner` из `ModelManifestV2` через `Sealed AI Gateway Relay`, см. [`CLINICAL_AI_BRAIN §3.7 & §6.4`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md) и `MINE-10` границу без РУ) возвращает:
     1. Краткий навигационный обзор (например: *«Апекс в 1.2 мм от нижнечелюстного канала; вестибулярная стенка у шейки 0.7 мм; при сомнении из-за металла `confidence < 0.70` — уточнить на срезе `S7`»*).
     2. **Пунктирную Ghost-ось** (полупрозрачный бирюзово-золотистый силуэт ориентировочного предложения поверх текущей оси на всех 4 срезах одновременно — строго `samd_research_mode` до РУ!).
     3. Две кнопки прямо под вердиктом: **`[Применить поправку]`** (плавная 200ms интерполяция к Ghost-оси с обязательным пушем старой позы в `Ctrl+Z`!) и `[Скрыть подсказку]`.
   - **Абсолютное правило автономии (Мандат 8e):** ассистент **никогда не блокирует** сохранение плана, экспорт в смету/ЗТЛ или печать хирургического отчёта — финальное решение всегда за хирургом!

#### 5.7.5. `[USER-DIRECTIVE]` Тотальный UI/UX-пересмотр КАЖДОЙ вкладки КЛКТ-станции (`V3-F7.2`) + Настраиваемость без хардкода + Визуальные пруфы Автодуги на реальных `.dcm`

> **Прямые директивы Создателя (`07.12.2026`):**
> 1. *«По КТ будем ещё дожимать, чтобы интерфейс стал лучше в **каждой вкладке**, а не уёбищным, и прогонять тесты на разных реальных пациентах, которые у нас есть — **включая беззубых**».*
> 2. *«Да вообще все экраны переработать, сделать красивый, функциональный и понятный дизайн — не "иишный", а рабочий как в лучших КТ-программах (Ez3D-i / Romexis / Sidexis 4 / CS 3D). Встроенный живой баланс яркости/контраста (W/L), пресеты тканей и цветные LUT-карты сходу на экране, нормальное 3D спереди (без позвоночника сзади) и честный ROI-зум в Эндо. Убрать хардкод (зуб `#36`, `#48`, дефолтные заглушки в `EndoWorkspace.tsx:34`, `CbctInitialScoutPanel.tsx:108`, `implant3DGeometry.ts:70`, `CbctVolume3DHeaderToolbar.tsx:351`) — всё сделать настраиваемым! И показать живые визуальные пруфы автодетекта дуги и ОПТГ на реальных `.dcm».*

1. **Тотальный UX/UI-редизайн КАЖДОЙ вкладки `CbctMprImplantStudioModal` (уровень Vatech Ez3D-i / Planmeca Romexis / Sidexis 4, без «иишного» декоративного мусора):**
   Нельзя принимать КЛКТ по скриншоту одного экрана или отчёту критика «всё хорошо на словах» — каждая вкладка обязана выглядеть как чистый, предсказуемый, быстрый рабочий инструмент врача (`1440×900` Light/Dark + `390×844` Mobile HIG), **0 хардкода, 100% настраиваемости**:
   - **Эргономика профессиональной рабочей станции (НЕ «ИИ-лендинг»):**
     - **Большое полноценное рабочее окно (`>= 80–85%` площади экрана)** под сами срезы / ОПТГ / 3D — без раздутых маркетинговых карточек справа и пустых чёрных рамок;
     - **Сверху (горизонтальная полоса) + Слева (вертикальная полоса):** понятные, сгруппированные рабочие инструменты (встроенные ползунки Яркость/Контраст/Резкость + пресеты + `LUT`, навигация, замеры, нерв/дуга, обрезка, `Настройки КТ`);
     - **Максимум 1 компактная полоса снизу** (лента кросс-секций гребня / скролл среза / толщина слоя).
   - **Ликвидация всего хардкода (`0` зашитых `#36`/`#48`/`#46/#47`/`"c-mb1"`/фиксированных брендов):**
     - Выбор стартового зуба и стартовой вкладки: автоматически от клинического контекста пациента (проблемные зубы одонтограммы / план лечения / позиция клика врача / последний выбранный зуб клиники в `cbct_preferences`), а при чистой дуге — без фиктивного автовыбора `#36`;
     - Всё ключевое в студии **настраивается и сохраняется в профиле врача/клиники** (`ClinicSettings` + локальный кэш для мгновенного открытия): дефолтный **W/L пресет** и пользовательские пресеты (Яркость / Контраст / Резкость), **Цветной LUT** по умолчанию (`Ч/Б` / `Тёплая кость` / `Эмаль-Дентин` / `Плотность`), число и шаг кросс-секций (`4/6/9/12/16 × 1/1.5/2 мм`), толщина ОПТГ (`1..25 мм`), предпочитаемые системы имплантатов и зона безопасности (`мм`), раскладка экранов и видимость HUD/сетки — кнопка **`Настройки КТ`** прямо в студии.
   - **Живой баланс `W/L`, Резкость и Цветные `LUT` всегда под рукой + Калиброванный дефолт:**
     - Дефолтная авто-экспозиция по реальной гистограмме DICOM (`Dental / Bone` старт): эмаль, корни, кортикалка и пазухи чёткие с 1-го кадра без провала в черноту `#000000`;
     - Всегда доступная компактная полоса управления: живые ползунки **`Яркость` / `Контраст` / `Резкость`** + числовые `W / L` на экране + 1 ряд быстрых пресетов (**`Зубы` | `Кость` | `Эндо` | `Пазухи` | `Мягкие` | `MIP` | `Инверсия`**) + переключатель **Цветных `LUT`** (`Ч/Б` | `Тёплая кость` | `Дентин/Эмаль` | `Спектр`) + жест ПКМ-драг `W/L`.
   - **Чистая навигация без «14 немых иконок» (`CbctHeaderBar` + `CbctLeftToolDock`):**
     - Максимум **1 Primary CTA `#0d9488`**, единый непрыгающий ряд действий (`Снимок`, `В карту`, `В смету`, `Отчет A4`, `Настройки КТ`), явная вкладка **`3D Объём`** рядом с `MPR`, `Панорама`, `Эндодонтия`, `Имплантация` (без багов двойного выделения активного таба);
     - Левый док инструментов: 6–8 чётко сгруппированных инструментов с короткими подписями/разделами (`Навигация` | `Замеры` | `Нерв и Дуга` | `Срез / Обрезка`), 0 визуальных точек-артефактов;
     - Спокойный функциональный UI без «иишных» промо-карточек: умный разбор и пакет ОПТГ встроены как аккуратный рабочий инструмент без маркетинговых баннеров.
   - **Вкладка 1 — `MPR Обзор`:** максимизирована площадь снимков (`>= 80%`), цветные оси перекрестья (`Axial/Coronal/Sagittal`), живые `W/L`/срез в углу.
   - **Вкладка 2 — `Панорама (ОПТГ) и Срезы`:** единый недублированный контрол толщины слоя (`мм`) и шага кросс-секций, **миллиметровая измерительная шкала** на каждом кросс-сечении гребня, 5 крупных магнитных точек дуги (`24×24px`) и скролл всей дуги без обрезания зубов.
   - **Вкладка 3 — `Эндодонтия` (уровень Sidexis 4 / SICAT Endo):** при выборе зуба все 3 ортогональных среза (`Продольный`, `Поперечный`, `Сагиттальный`) **автоматически центрируются и зуммируются в `3–5×` ROI строго на корни и апексы этого зуба** (а не на весь череп с позвоночником!), с выравниванием по оси корня, глубинным слайдером от устья до апекса, линейкой рабочей длины (`мм`) и 4-м окном **кропнутого полупрозрачного 3D-куба выбранного зуба** (плюс полная формула FDI пациента вместо зашитых 12 зубов).
   - **Вкладка 4 — `Имплантация`:** убрана чёрная наклейка `W2/W4/W6` поверх снимка (вывод `W2/W4/W6`, плотности `HU` и дистанции до НЧК/пазухи в чистой строке карточки/панели справа), единый выбранный зуб, спокойная панель хирурга + кастомный/титановый полупрозрачный контур импланта с зоной безопасности `2 мм` вместо ядовито-зелёных кирпичей.
   - **Вкладка 5 — `3D Объём и Обрезка ROI`:** камера по умолчанию строго **СПЕРЕДИ / 3/4** по зубным дугам (никогда не со стороны шейных позвонков `C1–C4`!), чистый 3D-рендер ~75–85% высоты вьюпорта без вертикальных полос лучей, **Phong/AO шейдинг + цветные VR-пресеты** (`Кость и зубы`, `Прозрачные корни`, `Дыхательные пути`, `MIP`), **интерактивный 3D Box-Crop** для отсечения позвоночника/антагонистов в 1 движение.
   - **Мобильный HIG `390×844`:** в MPR скролл-слайдер среза, пресеты `W/L`, вкладки `Эндо` и `3D`; в Панораме полный ряд зубов без клиппинга; в Имплантации явный пейджер `< Срез X / N >` и нижний запас над футером.
   - **Обязательный двойной `Tab-by-Tab VisualQA` (Уровень 1 + Внешний слепой критик Уровня 2):** приёмка разрешена строго после `ACCEPT` независимого слепого критика по полному комплекту свежих `4-State` PNG всех вкладок (`1440×900` Light/Dark + `390×844` Light/Dark).

2. **Прогон И ПРЯМЫЕ ВИЗУАЛЬНЫЕ ПРУФЫ по реальному корпусу пациентов (включая БЕЗЗУБЫХ и сложные `.dcm` тома):**
   - Любая доработка `cbctAutoArchEngine`, `occlusalZPlaneDetector`, `polarRayTracer`, `fdiAnchorHarmonizer`, `cbctArchDetectSliceEngine`, `cbctOneShotScoutCollageBuilder` и 3D/STL пайплайна (`V3-3D`) обязана сдавать **НЕ только цифры в консоли**, но и **прямые визуальные PNG-пруфы работы Автодуги и ОПТГ (`аксиальный срез с наложенной дугой + сгенерированная ОПТГ`)** по реальным разнопрофильным `.dcm` томам с ПК (`Ez3D/Picasso/Downloads` — зубатые обе челюсти, сомкнутый прикус, малый FOV/получелюсть, металл-артефакты и **полностью беззубые челюсти** `300–550 HU`), чтобы человек глазами видел, как легла дуга и построилась ОПТГ (`RMSE < 1.2 мм`, 0 провалов в воздух/позвоночник, вкл. решение `GTC-METAL-EDENT` металл+адентия).
3. **Гибрид «Аналитика + Умная Нейронка в 1 коллаж-запрос» и честный A/B тест (`CbctOneShotScoutCollageV1`):**
   - Аналитика за `< 150 мс` калибрует HU, выравнивает наклон головы, подавляет металл `> 2800 HU` и собирает **1 калиброванный 4-панельный коллаж `2048×1536`** (`AXIAL MAXILLA` + `AXIAL MANDIBLE` + `SAGITTAL MIDLINE` + `ROUGH OPG` со встроенной сеткой `0..1000` и осями `R/L/A/P`).
   - Умная нейронка **за один запрос** возвращает скорректированные `5` точек верхней дуги, `5` точек нижней дуги, разметку зубов FDI (`present/missing/crown/implant/lesion`) и беззубые зоны для имплант-срезов; детерминированный `Analytics Guard` притягивает точки к кортикальному гребню и отбраковывает промахи в воздух.
   - Перед включением в прод обязателен **A/B прогон** на реальных зубатых и беззубых `.dcm` томах («чистая 0-ML аналитика» vs «аналитика + 1-запросный коллаж» — `RMSE`, стабильность на адентии, время и `₽/скан`, см. [`CLINICAL_AI_BRAIN §3.7.6`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md)).

---

### 5.8. Закрытие критичных фронтовых долгов (`MobileTabBar`, `ModalOrchestrator`, `F4`, `F10-A`) и Полные UI-спецификации под готовые бэкенды `0317` / `0318` / `WaitingLoungeSignage`

#### 5.8.1. Корневой фикс `.mobile-tab-bar` (`390×844`) и нарезка `ModalOrchestrator.tsx` (`1 106L`)
- **Корневой фикс `MobileTabBar.css` + `MobileTabBar.tsx` (корень наезда на скролл `.workspace` в `390×844`):**
  - **Диагноз на диске (`[ФАЙЛ:СТРОКА]`):** [`MobileTabBar.css:12-160`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/layout/MobileTabBar.css#L12-L160) (`409L` целиком вне `@layer`!) вешает `!important` на каждое свойство `.mobile-tab-bar`, держит хрупкий список из **12** селекторов `body:has(...)` (`:49-74`) для прятания таббара под модалками, красит активный таб в кислотный **`#00f0ff`** (`:160`), а [`MobileTabBar.tsx:76-168,260,300,328`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/layout/MobileTabBar.tsx#L260-L328) содержит сырые `<button>` и радужный светофор иконок в шторке «Ещё». При этом `.workspace` и мобильные футеры не имеют единого резерва снизу, из-за чего фиксированный `56px + env(safe-area-inset-bottom)` таббар наезжает на нижние карточки и кнопки.
  - **Решение TO-BE:**
    1. Перенести `MobileTabBar.css` в `@layer components` с удалением всех `!important` и кислотного `#00f0ff` (использовать `--primary` в Light и `--accent-text: #2dd4bf` в Dark).
    2. Ввести единую CSS-переменную `--mobile-tabbar-height: calc(56px + env(safe-area-inset-bottom, 0px))` и глобальное правило в `@layer base` для `@media (max-width: 840px)`: `.workspace, [data-scroll-container="workspace"] { padding-bottom: calc(var(--mobile-tabbar-height) + 12px); scroll-padding-bottom: calc(var(--mobile-tabbar-height) + 16px); }`.
    3. Снести список из 12 `body:has(...)` — модалки `ResponsiveModalSurface` (`z-[var(--z-studio)] = 100`) естественным образом перекрывают таббар (`z-[var(--z-popover)] = 40`), плюс единый атрибут `body[data-modal-open="true"] .mobile-tab-bar { pointer-events: none; visibility: hidden; }`.
    4. Перевести шторку «Ещё» в `MobileTabBar.tsx` на `<ResponsiveModalSurface mobilePresentation="bottom-sheet">` + `<DenteButton>` + монохромные иконки `strokeWidth={1.75} currentColor` (0 светофора `badgeBg`).
- **Нарезка монолита `ModalOrchestrator.tsx` (`1 106L` → `<= 220L` + реестр):**
  - Вынести все 45+ `lazyWithRetry` импортов и метаданных (`requiresPatient`, `mobilePresentation`) в [`apps/web/src/app/modalRegistry.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/app/ModalOrchestrator.tsx) (`<= 240L`), а ветки рендера разделить на 4 модульных суб-рендерера по `<= 220L`: `clinicalStudiosRenderer.tsx`, `financeAndOpsRenderer.tsx`, `radiologyAndLabRenderer.tsx`, `onboardingAndTasksRenderer.tsx`.

#### 5.8.2. Дожим открытых волн `F4` (15-сек CITO), `F10-A` (Split-Login + 1-сек PIN) и `F11-B/C`
- **`F4` — 15-секундный приём острой боли (CITO) без визардов + `HotkeyScopeRegistry`:**
  - Вместо бага [`VisitView.tsx:70-74`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/VisitView.tsx#L70-L74) (`patients?.[0]`): кнопка «Острая боль (CITO)» в `ScheduleView` и `VisitView` открывает компактный `<ResponsiveModalSurface size="sm">` с **2 полями** (`ФИО` + `Телефон` на `<DenteMaskedInput>`, оба с голосовой диктовкой!) и необязательным чипом `Зуб / Жалоба`. Primary CTA **`Начать приём`** никогда не `disabled`: 1 идемпотентный запрос создаёт/подбирает пациента + слот CITO + открытый визит за `< 15 сек` без 8-шаговых анкет и реквизитов!
  - Сквозной `HotkeyScopeRegistry` (`global < view < modal/drawer < omnibar < text_input`) сносит 11 разрозненных `window.addEventListener("keydown")` и чинит конфликт `Ctrl+K` / `F1` / `Escape`.
- **`F10-A` — Split-Login (`< 250 КБ`) + 1-секундное PIN-переключение врача/ассистента у кресла:**
  - *Живой факт на диске:* `public/auth-art/` уже сжат в `F6` (`78.5 МБ → 163 КБ`), а [`ChairsideQuickSwitchModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/auth/ChairsideQuickSwitchModal.tsx) (`513L`) уже умеет переключать `staffToken` по PIN с кэшем сотрудников!
  - *Дожим `AuthHub.tsx` (`163L`):* перевести вход на чистый 50/50 Split-Screen на ПК (`1440×900`, `ClinicBrandingProvider` логотип + бренд-палитра клиники слева, 1 статический WebP/SVG арт `< 120 КБ` Light/Dark справа, 0 `setInterval`) и вынести **1-сек PIN-панель смены** прямо на экран входа / блокировки кресла (`DoctorPrivacyShield` + `ChairsideQuickSwitchModal` на `ResponsiveModalSurface`): 1 тап по аватарке врача или ассистента + 4 цифры PIN → мгновенная смена `staffToken`, пересчёт RBAC-видимости **без сброса открытого черновика приёма (`Zero-Leak Draft` для текущего пациента и авто-сброс только при смене пациента!)** и мгновенный возврат обратно к креслу.
- **`F11-B/C`:** коммит готовых `ImagingDarkroomComparisonGrid` (`2×1`), 3-колоночного чата с `PatientChatContextPane`, `DenteKanbanBoard` (+ `LeadJourneyMatrixView` в `V3-F2`), `BulkPriceAdjusterSheet` + реализация `F11-C` Delight Layer (`DenteContextMenu`, `smartClinicSearch`, `DenteMaskedInput`, `CopyableValue`, `useUnsavedGuard`).

#### 5.8.3. UI-спецификация `V3-F8A`: Мультифилиалка HQ и Межфилиальный Клиринг (поверх готового бэкенда `0317 V3-B1`)
> **Жёсткий инвариант `8n` (Соло-суверенитет):** при `clinicMode === "solo_doctor"` ИЛИ `branches.length <= 1` весь слой мультифилиалки занимает строго **`0px`** на всех экранах!

1. **Глобальный переключатель филиала в `AppTopBar` (`BranchContextSwitcher`):**
   - Компактный дропдаун (`createPortal`, `h-8`, `0` клиппинга на `390px`): для `owner`/`head_doctor`/`accountant` показывает `[ Все филиалы (HQ) | Филиал 1 · Ленина | Филиал 2 · Московская ]`, для врача/админа — только разрешённые `allowedClinicIds`. Переключение обновляет `activeClinicId` в `clinicQueryKeys` (автоматическая перегидратация без `loadDashboard()`!).
2. **Консолидированный HQ-дашборд (`GET /api/network/branches/pnl-consolidated`):**
   - Матрица сравнения филиалов на `<DenteVirtualTable>` (Выручка, Расходы, Чистая прибыль EBITDA, Средний чек, Загрузка кресел, Долги — строго `<DenteMoney kopecks={...} />`) + сравнительный `DenteBarChart` + сводный P&L Waterfall по сети.
3. **Филиальный прайс с оверрайдами (`GET/PUT /api/network/pricelist/overrides/:clinicId`):**
   - В `PricelistStudioTableView` при выборе конкретного филиала в строке услуги показывается базовая цена сети и колонка «Цена филиала» с бейджем `Общий прайс` (серый) или `Цена филиала` (бирюзовый) + ghost-кнопка `Сбросить к общему`. Батч-сохранение 1 транзакцией с `Idempotency-Key`.
4. **Межфилиальный клиринг авансов (`inter_branch_clearing_entries` + 54-ФЗ ИНН-щит):**
   - В карточке пациента и в разделе Финансы: кнопка «Перевести аванс в другой филиал» показывает список филиалов с проверкой совпадения `legal_inn`. Если ИНН совпадает — мгновенный перенос с проводкой в таблице клиринга (`advance_transfer`, `central_supply_charge`, `royalty_accrual`). Если ИНН разных юрлиц не совпадает — честная спокойная подсказка *«Филиалы относятся к разным юрлицам: по правилам кассового учёта аванс нужно вернуть на исходной кассе и принять заново в целевом филиале»* (0 канцелярита `54-ФЗ` / `chk_inter_branch_clearing_inn_54fz` в тексте!).
5. **2-фазные FEFO-перемещения склада (`GET/POST /api/network/stock-transfers`):**
   - В Складе вкладка «Межфилиальные перемещения»: `Черновик → Отгружено (В пути) → Принято / Расхождение`. При отправке — автовыбор партий по FEFO (`lot_number`, срок годности `expires_at`); при приёмке в филиале-получателе — чек-лист фактического количества с явной фиксацией недостачи (`discrepancy`) и автоматическим уведомлением главсестры/владельца.
6. **Единый колл-центр сети (`networkAvailableSlots`) и 152-ФЗ Согласия ЭМК между франчайзи:**
   - В `QuickBookingDrawer` / `ScheduleView` для роли `network_callcenter` / `senior_admin` — поиск «Ближайшее свободное окно по всей сети» с фильтром по филиалу и специальности; в карте пациента — блок `Межклинический доступ к карте` с выдачей и мгновенным отзывом согласия (`cross-org EMR consents`).

#### 5.8.4. UI-спецификация `V3-F8B`: Цифровая Биржа и Наряды ЗТЛ (поверх готового бэкенда `0318 V3-B2`)
1. **Умная карточка наряда ЗТЛ (`DentalLabStudioModal` + `/api/lab-exchange/*`):**
   - **Визуальный селектор оттенков VITA (`VitaShadePicker`):** тактильная матрица `VITA Classical (A1–D4)` + `Bleach (BL1–BL4)` с картой по 3 зонам зуба (`Шейка | Тело | Режущий край`) и цветовой индикацией прозрачности — 0 текстового ввода «А2 в шейке, А1 к краю» вручную!
   - **Встроенный 3D STL/PLY/OBJ просмотрщик модели коронки:** поверх `DentalUniversal3DViewer` с потоковой загрузкой/выгрузкой CAD-файлов (`64 KiB` стрим `/api/lab-exchange/orders/:id/cad`, `< 15 МБ` RAM, 0 OOM на 4 ГБ ОЗУ!) — ортопед открывает присланный техником STL-проект прямо в карте, крутит, проверяет контакты и нажимает **`Одобрить в фрезеровку`** или **`Вернуть на доработку`** с комментарием (`addLabOrderRevision`) в 1 тап (вкл. на смартфоне!). Перед отправкой в партнёрскую ЗТЛ 80-байтный заголовок STL принудительно обезличивается по `152-ФЗ` (`stlHeaderScrubber`), а прикреплённый коллаж `4–6` ОПТГ / `4..16` кросс-секций очищается от ФИО.
   - **Щит 152-ФЗ для внешней лаборатории (`anonymize_patient_fio: true`):** в партнёрском портале ЗТЛ (`lab_partner_access_tokens` с управлением сроком и отзывом в Настройках) техник никогда не видит ФИО/телефон пациента — только `Шифр заказа ЗТЛ-4821 · Жен. · 34 года · Зубы 11, 21`.
2. **Киллер-индикатор «Коронка в клинике» прямо в Расписании (`AppointmentGridCard` + `scanLabExchangeSlaAlerts`):**
   - На карточке ортопедического визита в сетке расписания и в мобильной ленте показывается компактный семантический бейдж (`0px` для визитов без наряда ЗТЛ!):
     - 🟢 **`Коронка в клинике`** — работа принята регистратурой/ассистентом, можно спокойно проводить фиксацию;
     - 🟡 **`В работе (ЗТЛ)`** — сдача по плану, до визита `> 24ч`;
     - 🔴 **`Задержка ЗТЛ (< 24ч)`** — сработал детектор SLA `scanLabExchangeSlaAlerts`: клик по бейджу сразу открывает карточку наряда с телефоном техника и кнопкой «Перенести визит пациента», спасая клинику от пустого кресла и скандала!
3. **Акты сверки с лабораториями (`lab_settlement_acts`):**
   - Единая вкладка «Сверка и оплаты ЗТЛ» для бухгалтера/владельца: автогенерация акта за месяц (`period_ym`), прозрачный вычет гарантийных переделок (`gross_cost_kopecks − warranty_deduction_kopecks = net_payable_kopecks`, строго `<DenteMoney>`), статусы `Черновик → Отправлен в ЗТЛ → Спор → Утверждён → Оплачен` и привязка к банковской транзакции (`reconcileLabSettlementActPayment`).

#### 5.8.5. UI-спецификация `V3-F8C`: Табло Очереди Холла TV (`WaitingLoungeSignage v3` — 152-ФЗ, Портфолио и QR)
- **Доказанный риск на диске:** [`BillboardCabinetRow.tsx:39`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/lounge/BillboardCabinetRow.tsx#L39) выводит сырой `{item.patientName}` (риск утечки полного ФИО пациента на публичный ТВ в холле — прямое нарушение 152-ФЗ и ст. 13 323-ФЗ!), а [`WaitingLoungeSignage.tsx:37`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/lounge/WaitingLoungeSignage.tsx#L37) монтирует `ClinicBrandingProvider` в `mode="staff"` без блока портфолио и QR.
- **Спецификация `WaitingLoungeSignage v3` (16:9 TV `1920×1080` & портретный `1080×1920`, `.low-spec-mode` friendly для Android TV-стиков):**
  1. **Жёсткий 152-ФЗ маскировщик очереди:** по умолчанию выводит **код вызова (`А-14`)** или **инициалы (`Иванов А.`)** — настраивается в Разделе 6 «Оборудование → ТВ-табло», **вывод полных ФИО и названия диагноза/процедуры физически заблокирован в проекции DTO!**
  2. **2-колоночный TV-макет (`62%` Живая очередь кабинетов + `38%` Бренд-витрина клиники):** слева — крупные высококонтрастные строки кабинетов (`Кабинет 2 · Терапевт · Талон А-14 · Приглашаем` с мягким голосовым chime-объявлением при смене статуса на `calling` без навязчивой пульсации); справа — спокойная авто-смена обезличенного портфолио «До / После» клиники (из `PatientShowcase` с флагом согласия) + **2 чётких QR-кода** (`Гостевой Wi-Fi` и `Личный кабинет / Саморегистрация в холле`).
  3. **Автономная живучесть:** при кратковременном обрыве Wi-Fi табло не показывает белый экран ошибки — держит последний валидный снимок очереди с тихой точкой статуса в углу и восстанавливает WS-подписку с exponential backoff.

---

### 5.9. `[USER-DIRECTIVE]` `V3-F9` — «Движок фонов и визуальной атмосферы» (`VisualAtmosphereEngine v2` + On-Demand Галерея 349+ артов)

> **Прямая директива Создателя (`07.12.2026`):** *«У нас есть движок фонов, они используются при регистрации и загрузке — там дохуя красивых картинок (генерировал и скачивал). Нужно продумать, чтобы он был по-настоящему крутым, восстановить богатство фонов и аккуратно вписать его везде, где это уместно и усиливает продукт».*

#### 5.9.1. Честный диагноз AS-IS (`[ФАЙЛ:СТРОКА]`)
1. **В `F6` диета APK снесла 341 из 349 артов:** в коммите `121953f7fa~1` в `apps/web/public/auth-art/` было **`349` пар `.avif + .webp`** (`143` `nature`, `123` `abstract`, `83` `dental-epic`), а сейчас осталось всего **8** (`art-1..art-8`). Напрямую возвращать десятки мегабайт в `apps/web/public/` **нельзя** — это раздует Android APK (нарушение `F6`).
2. **Примитивная логика и недоиспользование движка:**
   - [`AuthArtBackground.tsx:241-291,310-386`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/auth/AuthArtBackground.tsx#L241-L386) не использует уже лежащий в `manifest.json` `lqip` blur-up плейсхолдер до загрузки картинки, выбирает фон примитивным `Date.now() % len`, не умеет мягкий crossfade при смене сцен и игнорирует контекст поверхности (`login` vs `loading` vs `showcase` vs `tv_lounge`).
   - [`DoctorPrivacyShieldContainer.tsx:28-69`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/auth/privacyShield/DoctorPrivacyShieldContainer.tsx#L28-L69) и [`usePrivacyShieldArt.ts:47`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/auth/privacyShield/usePrivacyShieldArt.ts#L47) прибивают гвоздями `pack: "dental-epic"`, замыливают арт в кашу `blur(12px)` и держат хардкодный `rgba(15, 23, 42, 0.85)`.
   - Нет понятного визуального пикера атмосферы для пользователя в `ThemeSwitcherModal` / Настройках и нет красивой атмосферы на экране загрузки/бута, визарде первого запуска, обложке 3-Tier презентации пациенту и TV-табло холла.

#### 5.9.2. Целевая архитектура `VisualAtmosphereEngine v2`
1. **Многоштучная оптимизированная доставка без раздувания Android APK:**
   - **Не ограничиваться 8–12 картинками:** передаём полноценные горизонтальные кадры (без дублирующей нарезки отдельных портретных файлов!), сжатые в современный **AVIF с минимальными потерями (`~8–15 КБ` на кадр)** — на экране смартфона визуально неотличимо от оригинала, а вес пака в разы меньше.
   - **Уровень 1 — Расширенный Core Starter (`apps/web/public/auth-art/`):** компактно ужатый стартовый набор из `24–36` лучших AVIF-сцен (`<= 450 КБ`) для мгновенного офлайн-старта PWA и Android APK;
   - **Уровень 2 — Полная галерея 349+ артов (`/api/public/atmosphere/manifest.json` + `/api/public/atmosphere/:pack/:slot/:file`):** восстановление всех артов из `121953f7fa~1` (+ доинжест новых 2K-картинок из `Downloads` через [`scripts/ingest-auth-art.mjs`](file:///C:/Clinic_MVP/dental-crm/scripts/ingest-auth-art.mjs)) в `apps/api/data/atmosphere-packs/` с `Cache-Control: immutable`, локальным `CacheStorage` и пропуском дозагрузки на `saveData` / `2G` / `.low-spec-mode`.
2. **Адаптивный кадр «16:9 ПК ⇄ 3:4 Планшет ⇄ 9:19 Телефон» + Авто-вычисление света и цвета:**
   - **На ПК:** полный широкоформатный кадр `16:9` с мягкой световой виньеткой и `LQIP` blur-up плейсхолдером (0 CLS).
   - **На телефоне и планшете (`3:4` / портрет):** один и тот же полный кадр не режется вслепую — при инжесте `sharp` (`attention`/`entropy`) автоматически вычисляет фокусную точку **`focalPoint { x%, y% }`** для умного `3:4`/портретного кадрирования, а для абстракций/природы (при выключенном `prefers-reduced-motion` и вне `.low-spec-mode`) работает сверхмедленный плавный GPU-дрейф **влево-вправо (`translate3d`, 45–60 с цикл, без укачивания и без мыльного блюра)**, чтобы показать панораму без потери резкости.
   - **Автоподбор под светлые/тёмные темы без ручного разбора 349 файлов:** [`scripts/ingest-auth-art.mjs`](file:///C:/Clinic_MVP/dental-crm/scripts/ingest-auth-art.mjs) автоматически считает для каждого кадра **`meanLuminance`**, **`dominantColor` / `paletteNeighbors` (смежные цвета)** и **`timeMood`**, чтобы светлые темы получали только светлые воздушные арты с контрастным scrim (WCAG >= 4.5:1), а тёмные — глубокие вечерние/ночные сцены, гармонирующие с акцентом текущей темы (`calm_teal`, `sakura`, `warm_sand`, `night`, `ocean`).
   - Режим **`surfaceVariant`**: `"auth_split"` | `"boot_splash"` | `"privacy_shield"` | `"showcase_hero"` | `"lounge_tv"` | `"portal_header"` + плавный кроссфейд на экранах ожидания.
3. **Уместные продуктовые точки встраивания (строго БЕЗ визуального шума в рабочих таблицах, КТ и одонтограмме!):**
   - **Вход, Регистрация, Приглашение, ПИН-смена врача (`AuthHub`, `StaffPinPadContainer`):** Split-Screen / атмосферная подложка под стеклянной картой.
   - **Экран загрузки приложения и Мастер запуска (`AppShell` boot fallback, `ClinicLaunchWizard` header):** красивое фирменное приветствие вместо скучного белого/чёрного экрана.
   - **Щиток приватности у кресла (`DoctorPrivacyShieldContainer` + `ChairsideQuickSwitchModal`):** врач отошёл — на мониторе в кабинете чистый премиальный арт (по настройкам клиники/врача, без мутного `blur(12px)` и синего `#0f172a`!).
   - **Витрина пациенту, Портал, Запись и ТВ-табло холла (`PatientShowcaseStudio`, `PublicBookingPage`, `MobileSelfCheckinModal`, `GuestLabPortal`, `WaitingLoungeSignage`):** создаёт «вау-эффект» дорогой клиники с первых секунд у пациента, при этом текст сметы и очередь остаются на контрастной подложке.
   - **Выбор атмосферы в `ThemeSwitcherModal` & Брендинге:** живая сетка превью паков (`Природа`, `Стоматология Арт`, `Абстракция и Свет`, `Все по времени суток`, `Свой фон клиники`, `Минимализм без фото`).

---

## РАЗДЕЛ 6. ТОЧНЫЙ ACTION PLAN ДЛЯ АГЕНТОВ-ИСПОЛНИТЕЛЕЙ (ДОЖИМ v2 → ВОЛНЫ `V3-F1 → V3-F8`)

### 6.1. Сквозная последовательность исполнения (Dependency-Safe Roadmap)

```mermaid
flowchart TD
    P0["ФАЗА 0 (L1 Single-Writer):<br/>Разбор и атомарный коммит 319 dirty files<br/>(AI V1 → F3 → F10-A → F10-B → F11-B → S4-A → M5)"]
    P1["ФАЗА 1 (Закрытие системных разломов v2):<br/>• F1-D: Data Layer Cutover (5 Столпов на useClinicQuery + /api/bootstrap)<br/>• F2-C Slice 5: 1051 кнопок + 60 admin_secret + 3 файла Shell Foundation<br/>• Tail-Clean: F9-B (PnL+Врач) + F11-A (22 print + 2 Zustand) + F3 (-framer-motion) + F5/S2 реликт"]
    P2["ФАЗА 2 (Дожим Settings, Migrator & UX Craft):<br/>• S4-B Finish + M5-Cleanup: привязка AI skills/tasks к PG18 + снос 654→~105 файлов/smartImports<br/>• F4 + F10-A + F11-C: 15-сек CITO + HotkeyScopeRegistry + Split-Login PIN + Delight Craft<br/>• S5-B (Mobile HIG 9/9 + MobileTabBar safe-area) + S6 (IT-Admin: Branch Clone, MCP, DLP, Restore Drill)"]
    P3["ФАЗА 3 (Иммунитет v2 — F7 & F8):<br/>• visual-harness.mjs + Round 3 70-Screen X-Ray → 0 P0/P1<br/>• 4-проектный Playwright + 10 E2E + снос 623 capture-скриптов & вывод 1.67 ГБ proofs"]
    V3A["HORIZON v3 — ВОЛНА A (Конверсия, КЛКТ 3D и Скорость):<br/>• V3-F7 (F11-D): КЛКТ Автодуга v2 + Быстрый КТ-Фокус + Оси Имплантатов Pro<br/>• V3-F1: Chairside Presentation Studio & Dual-Screen Sync<br/>• V3-F5: Action Omnibar 2.0 + Zero-Lag DnD + Solo Flow"]
    V3B["HORIZON v3 — ВОЛНА B (Удержание, ЗТЛ, Сеть и Холл):<br/>• V3-F2: Patient Journey 360° (Wheeler Time-Machine) & LeadJourneyMatrixView<br/>• V3-F3 + V3-F8C: Smart Reception (60s Check-in Kiosk + 152-ФЗ WaitingLoungeSignage v3)<br/>• V3-F8B: Цифровая Биржа ЗТЛ (VITA, STL-превью, бейдж 'Коронка в клинике', Акты 0318)"]
    V3C["HORIZON v3 — ВОЛНА C (Сеть HQ, Владелец и Экосистема Пациента):<br/>• V3-F4 + V3-F8A: Executive Command Center + Мультифилиалка HQ/Клиринг/FEFO (0317)<br/>• V3-F6: Patient Cabinet 2.0 (White-Label PWA/APK + TG Mini App: Гарантии, Семья, ФНС)"]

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
| **`F1-D` (Data Layer Cutover)** | **P0 / Tier 1** | `hooks/appLogic/*`, `hooks/domains/useDashboardLoaderLogic.ts`, 5 Столпов (`ScheduleView`, `VisitView`, `PatientsView`, `TreatmentPipeline`, `FinanceView`) | **Уже готовы (`2a1fc4585d`):** `/api/bootstrap`, `/api/catalogs/*`, keyset | `useClinicQuery` `14` файлов в `HEAD` (контроллеры расписания/пациентов/кассы) → `30+`, `loadDashboard()` `52 → 0`, `GET /api/bootstrap` активен на старте, `fetch()` в 5 Столпах сокращены на `>= 60%`. |
| **`F2-C Slice 5` + `Shell Foundation`** | **P0 / Tier 1** | `components/{schedule,imaging,diagnostics,emergency,anesthesia}/**`, `workspaceShellModules/topBarModules/{BranchSelector,WorkspaceTopBarStatusAndSearch}.tsx`, `MobileShiftBottomBar.tsx`, `60` файлов `clinical_admin_secret_leak` | Фикс 5 HTTP-500 маршрутов из `ROUND_2_REPORT` (`archive-status`, `pipeline`, `invoices/pending`, `audit/events/batch`, `shifts/auto-close`) | `raw_button_outside_ui_kit`: `1 051 → 0`, `clinical_admin_secret_leak`: `60 → 0`, `inline_style_token_bypass`: `27 → 0`, `check:ui-purity --ratchet` = `0`; ~125 `TYPOGRAPHY_BLOAT` и мобильные обрезки шапки сняты. |
| **`v2-Tail-Polish` (`F3/F5/F9-B/F11-A/S2`)** | **P1 / Tier 1** | `PnlRevenueSection.tsx`, `DoctorShiftEarningsCard.tsx`, `DentePrint{Document,Header}.tsx` + 22 `window.open` (в т.ч. `sanpin/`), `Omnibar.tsx` + `leads/*` (снос `framer-motion`), `git rm` `ChairsideCopilotHUD.tsx` и `RapidLaunchWizard.tsx`, `ModalOrchestrator.tsx` нарезка | Готовы (`B3-B` `my-earnings?range=30d`) | `6/6` графиков (`DenteComposedPnlChart` + `DenteSparkline` активны), `framer-motion` = `0`, неселективный Zustand = `0`, `window.open` печати = `0`, `ModalOrchestrator` `<= 350L`. |
| **`S4-B` + `M5-Cleanup`** | **P1 / Tier 2** | `features/settings-onboarding/sections/{integrations,ai,data}/`, `shared/ConnectionTesterCard.tsx`, консолидация `components/settings/{telegram,whatsapp,imports,clinic,hardware,doctor,mobile}/**`, снос `SettingsImportsTab` и `smartImports.ts` (после переноса `clinic-public-lookup`!) | **Уже готовы (`2a1fc4585d`):** `connectionTestersRoutes` (`10/10`) | `10/10` тестеров работают в UI, `components/settings/` сжат `654 → ~105` файлов (`89 → <= 8` CSS), `SettingsImportsTab` и дубли бэкапа/аудита снесены. |
| **`F4` + `F11-C` (`Speed & Craft Base`)** | **P1 / Tier 2** | `lib/hotkeys/HotkeyScopeRegistry.ts`, `lib/search/smartClinicSearch.ts`, `components/ui/{DenteContextMenu,DenteMaskedInput,CopyableValue}.tsx`, `hooks/useUnsavedGuard.ts`, `useVisitProtocolSync.ts:189` (после `<CitoEmergencyIntakeModal>` в `VisitView.tsx:45`), `AppTopBar.tsx` (быстрый Mute) | Batch-эндпоинты расписания/документов и 1-запросный «Экстренный пациент + визит» | `0` коллизий хоткеев, автоподбор `patients[0]` добит в `useVisitProtocolSync.ts:189`, ПКМ-меню в 4 точках, транслит-поиск в 6 точках, 4-State PNG. |
| **`S5-B` + `S6` (`Mobile HIG Settings & IT-Admin`)** | **P2 / Tier 2** | `features/settings-onboarding/sections/it-admin/**`, адаптация 9 разделов в `SettingsWorkspaceShell`, `apps/api/src/routes/settingsV2/{configBundle*,opsQueues*,diagnosticsBundle*}`, `tests/e2e/settings-onboarding/` (6 E2E) | Бэкенд `config-bundle`, `ops/queues`, `diagnostics-bundle` поверх `B7` | `settings` дефекты в `DEFECT_LEDGER`: `38 → 0`, 9/9 разделов на `390×844` без таблиц/клиппинга, `IT-Admin` `0px` для врача, 6/6 E2E PASS. |
| **`F7` + `F8` (`Visual Harness & Burn-Down`)** | **P2 / Tier 3** | `scripts/visual-harness.mjs`, `apps/web/playwright.config.ts` (4 проекта), `tests/e2e/critical/` (10 E2E), снос `623` capture-скриптов, перенос `38` `ctPlanning*.ts`, вывод `1.67 ГБ` `docs/proofs/`, дожиг `308` файлов `>450L` и `quality-ratchet` | Стабильный `db:seed:e2e` | Round 3 `check:ui-xray --all`: `70/70` зелёных целей (`0` P0/P1), `10/10` E2E в 4 состояниях, все 15 DoD-гейтов `Exit 0`. |
| **`V3-F1` (Chairside Presentation Studio)** | **v3 Wave A** | `features/treatment-plans/showcase/**`, `components/odontogram/` (`audience="patient"`), `pages/public/PublicBudgetSignPage.tsx` | `POST /api/presentation-sessions`, WS `/ws/presentation/:code`, `accept-and-schedule`, public telemetry | Синхронизация 2 экранов `< 80ms`, PIN-выход iPad, рассрочка + 13% НДФЛ + автозапись Этапа 1, 4-State + Tablet PNG. |
| **`V3-F2` (Patient Journey 360°, Curator Board & Lead Matrix)** | **v3 Wave B** | `features/patient-journey/**`, `components/odontogram/` (`OdontogramTimeScrubber`), `pages/coordinator/pipeline/**` | `GET /api/patients/:id/odontogram/timeline`, `GET /api/patients/:id/journey-360` (keyset), `GET /api/leads/journey-matrix` (keyset), межэтапный радар | Слайдер `tooth_state_history` работает на живой БД, 8-колоночная `LeadJourneyMatrixView` с inline-триггерами + `Абонемент: Используется` на `DenteVirtualList`, радар упущенных этапов, `0px` куратора у `solo_doctor`. |
| **`V3-F3` (Smart Reception & 152-ФЗ Lounge)** | **v3 Wave B** | `features/checkin/**`, `components/portal/selfCheckin/**`, `components/lounge/WaitingLoungeSignage.tsx` | `POST /api/public/checkin/:token/submit` (анкета + ПЭП + WS-сигнал расписанию) | Анкета за `<= 60 сек`, авто-сброс киоска за 20с, аллергия мгновенно в `VisitView`, 0 полных ФИО на Lounge TV. |
| **`V3-F4` (Executive Multi-Clinic Command Center)** | **v3 Wave C** | `features/executive-pulse/**`, `components/analytics/**`, `components/shift/cashSection/**` | `GET /api/analytics/cashflow-forecast?days=30`, `GET /api/analytics/branches-matrix` | Прогноз кассовых разрывов, матрица филиалов, сквозной drill-down без вложенных модалок, `0px` для `registrar`/`admin`. |
| **`V3-F5` (Action Omnibar 2.0 & Zero-Lag DnD)** | **v3 Wave A** | `components/Omnibar.tsx` (декомпозиция `<450L` + `omnibarActionParser.ts`), `components/schedule/grid/` (Pointer DnD), `components/ui/HoverPatientPreviewCard.tsx` | Быстрое бронирование и пакетный перенос слотов | Команды в `Ctrl+K` `< 15ms`, 60 FPS DnD на `transform` с `Ctrl+Z`, Hover Preview через `createPortal`, соло-поток «Приём → Касса». |
| **`V3-F6` (Patient Cabinet 2.0 White-Label PWA/APK & TG Mini App)** | **v3 Wave C** | `features/patient-cabinet-v2/**`, `components/portal/patientCabinet/**`, `components/portal/telegramMiniApp/**`, `IosInstallGuideSheet` | Расширение `/api/portal/*` (динамический `manifest.webmanifest`, `push/subscribe`, абонементы/бонусы/сертификаты, гарантии, семейные профили, быстрая справка ФНС КНД 1151156) | Единый `PatientAppShell` для White-Label PWA (iOS `16.4+` WebPush) + Android APK + TG Mini App в `ClinicBrandingProvider`, `< 25 КБ` CSS, СБП и справка ФНС без звонка в клинику. |
| **`V3-F7` / `F11-D` (`✅ DONE`, `07.12`, `VisualQA-L1 7/7 ACCEPT`, КЛКТ Автодуга, КТ-Фокус, Оси Имплантатов Pro) → в очереди `V3-F7.2` (`[USER-DIRECTIVE]` Повкладочный UI/UX КЛКТ + Беззубые реальные пациенты)** | **v3 Wave A (`V3-F7 ✅` / `V3-F7.2 P1`)** | `components/radiology/{cbctAutoArchEngine,autoArch/*,archSpline/*,CbctMprImplantStudioModal,fastMarchingNerve,mpr/curvedViewport/*,mpr/curvedOverlay/*,implant/*}`, `components/imaging/{dicomToolboxRibbonModules/DicomClipping*,DentalUniversal3DViewer}.tsx`, `packages/shared/src/radiology/implantAxisContracts.ts` | Опциональный эндпоинт Имплант-Критика (обезличенный геометрический пакет, 152-ФЗ) | Единый SSOT автодуги (`0` Z-инверсий, 5/5 стресс-фантомов PASS, 5 магнитных точек 60 FPS WebGL2), быстрый КТ-Фокус без сброса зума, 6-DOF `plannedImplants[]` с Crown-Down коронкой/MUA, `Implant-Centric 360° Lock`, `Shift` `0.1мм`, `Ctrl+Z`, Ghost-ось, 0 `VATECH`/`043/у`. |
| **`V3-F8` (`✅ DONE`, `VisualQA-L1 28/28 ACCEPT`, UI под `0317` Мультифилиалка HQ, `0318` ЗТЛ Биржа и 152-ФЗ Портал техника)** | **v3 Wave B–C** | `features/network-hq/**`, `BranchSelector.tsx`, `components/lab/**` (`VitaShadePicker`, `LabSettlementActsPanel`, `LabExchangeCadRevisionsPanel`, `GuestLabPortal`), `AppointmentGridCard.tsx`/`ScheduleMobileTimelineRow.tsx` + `serverModules/index.ts` (`maxParamLength: 1024`) | **Уже готовы в `HEAD`:** `0317 V3-B1` (`/api/network/*`), `0318 V3-B2` (`/api/lab-exchange/*`), `scanLabExchangeSlaAlerts` | `0px` сети в `solo_doctor`, клиринг 54-ФЗ, FEFO-приёмка, VITA + `64 KiB` STL-превью + бейдж `⚠ Задержка ЗТЛ` без обрезания, `GuestLabPortal` 152-ФЗ без полных ФИО, `28/28 PNG ACCEPT`, `54/54` Vitest + `technicianPortalRoutes 5/5`. |
| **`V3-F9` (`✅ DONE` — Движок фонов и визуальной атмосферы `VisualAtmosphereEngine v2`)** | **v3 Wave A–C** | `components/auth/{AuthArtBackground,authArtSelector,AuthHub,privacyShield/**,staffPinPad/**}`, `components/theme/ThemeSwitcherModal.tsx`, `components/lounge/WaitingLoungeSignage.tsx`, `pages/PublicBookingPage.tsx`, `features/treatment-plans/showcase/**`, `apps/api/src/routes/publicAtmosphereRoutes.ts`, `scripts/ingest-auth-art.mjs` | Статический/on-demand endpoint `GET /api/public/atmosphere/*` (`apps/api/data/atmosphere-packs/`, 349 AVIF без раздувания `apps/web/public/auth-art/` — 30 starter AVIF `383.5 КБ`) | On-demand галерея паков (`nature`/`dental-epic`/`abstract`) + LQIP + автоподбор по времени суток и теме, встроен в Auth/Boot/PrivacyShield/Showcase/Portal/Lounge + пикер в `ThemeSwitcherModal` (`ResponsiveModalSurface` BottomSheet), `2/2` API + `33/33` Web PASS, `BlindCritic b3ef65d3 R3 ACCEPT`. |
| **`V3-F10` (`🔒 P1 OVERHAUL`: `541739a0` на `F10AB`, `UX-V3F10C` на `F10C`)** | **P1 UI Overhaul** | `components/odontogram/**`, `components/{treatment-plans,treatmentPlan}/**`, `components/patients/tabs/TreatmentPlansTab.tsx`, `components/portal/patientCabinet/**`, `docs/screenshots/showcase/{chairside-odontogram,treatment-plans,patient-portal-dark}.png` | Живые PG18 `/api/patients`, `/api/pricelist`, `/api/treatment-plans`, `/api/portal/*` | См. подробную спецификацию **§5.10** ниже (`0` дублей кнопок/ФИО, контактная анатомия и масштаб зубной дуги без щелей, снос радуги 14 штампов, 0 хардкодов `85500/Katana/Воронов/Невский 140`, 0 вакуумных модалок на скринах, Double-Blind `ACCEPT` + личный показ Создателю). |
| **`UK-1..UK-5` (`🔒 IN PROGRESS` `UK-1` — Централизация и доукомплектация UI Toolkit 2.0 + Backend Validation Bridge + AST-храповик)** | **P1 UI Foundation** | `components/ui/**`, `packages/shared/src/errors/**`, `apps/api/src/serverModules/lifecycleHooks.ts`, `apps/web/src/lib/apiResponseHandler.ts`, `scripts/{lib/ui-purity-rules.mjs,check-ui-purity.mjs,config/ui-purity-baseline.json}` | Единый Zod `ValidationError -> sanitized fieldErrors`, `I1` валюта/телефоны, `MA` `Mic-Lock`, `ETag /api/catalogs/*` | См. подробный чертёж [`UI_TOOLKIT_COMPLETION_AND_DESIGN_SYSTEM_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/UI_TOOLKIT_COMPLETION_AND_DESIGN_SYSTEM_BLUEPRINT.md): 12+ недостающих примитивов (`Checkbox/Switch/RadioGroup/Tabs/Tooltip/DropdownMenu/Slider/DateInput/FileDropzone/FormField/InlineConfirm/StatTile/KeyValueRow`), 6 новых AST-счётчиков и сжигание `1062` `<button>`, `730` `<input>`, `287` `<select>`, `198` `<textarea>`, `265` `checkbox`, `124` `fixed inset-0` до `0`. |

---

### 5.10. 🔴 `P1 OVERHAUL` `[USER-DIRECTIVE 07.12]` `V3-F10` — Тотальная переработка Одонтограммы (`F10A`), Планов лечения (`F10B`) и Пациентского портала (`F10C`)

> **Сырые вердикты Создателя (`07.12.2026` при живом осмотре скринов `docs/screenshots/showcase/`):**
> 1. **Одонтограмма (`chairside-odontogram.png`):** *«одоонтограмма полный пиздец. следующий в очереди на переработку. зубы норм, но расстояния и масштаб хромают, а также все остальное все кнопки и UI полынй пиздец. зафиксируй, готовся. детально»*
> 2. **Планы лечения (`treatment-plans.png`):** *«treatment-plans.png - хардкод хуй знает откуда. вы пидорасы опять модалки в вакууме делаете?»*
> 3. **Пациентский портал (`patient-portal-dark.png`):** *«дерьмо тоже в переработку»*

#### 5.10.1. `V3-F10A` — Переработка Одонтограммы и UI приёма (`components/odontogram/**` + стык `VisitView`)
- **А. Зубная дуга: масштаб, расстояния и контактные пункты (зубы не ломать, починить сетку!):**
  - *Доказанный дефект (`[AnatomicalGate0Row.tsx:40,65]` + `[AnatomicalGate0Cell.tsx:21-37]`):* ячейки `w-[44..68px]` имеют лишние боковые поля внутри `viewBox="0 0 100 218"` плюс внешний `gap-0.5 sm:gap-1` и `mx-1 sm:mx-2`, из-за чего между соседними коронками торчат неравномерные щели `15–25px`, дуга выглядит разрозненной и не заполняет гармонично рабочее пространство.
  - *Что сделать:* откалибровать реальный горизонтальный шаг и контактную стыковку (`tighter anatomical contact spacing` с учётом ширины коронки каждого FDI-типа внутри `100×218`), пропорциональный масштаб верхней/нижней челюсти (с достаточным клиренсом окклюзионной линии и аккуратным положением бейджей), чтобы вся зубная дуга смотрелась цельной, крупной и читаемой на `1440×900` и плавно перестраивалась на `390×844` без горизонтального скролла!
- **Б. Снос 4–5 этажей тулбаров и дублей кнопок (`OdontogramQuickBar` + шапка приёма):**
  - Убрать дубль кнопок нормы (`☆ Норма` в строке пациента + зелёная залитая `✓ Физиологическая норма` ярусом ниже): оставить **ровно 1** негромкую, понятную кнопку нормы в едином тулбаре формулы, без конфликта Primary CTA с кнопкой завершения приёма.
  - Свести верхние этажи к **чистому 2-уровневому каркасу** (навигация вкладок + 1 компактная строка инструментов одонтограммы `[ Анатомия | 2D | Таблица ]`, `[ Взрослый | Детский | Сменный ]`, быстрая норма, смета и меню `Инструменты` без расползания).
- **В. Снос «радужного карнавала» 14 штампов (`OdontogramStampPalette.tsx:446`) и наезда FAB:**
  - Убрать радугу из 14 цветных pill-кнопок (`Здоров`, `Кариес`, `Дефект пломбы`, `Пломба`, `Пульпит`, `Периодонтит`, `Каналы лечены`, `Корень`, `Коронка`, `Мост`, `Винир`, `Вкладка`, `Имплант`, `Удален`, `Зубной камень`): заменить на **спокойную профессиональную палитру клинического ПО** — нейтральные Secondary/Segmented кнопки и компактные сгруппированные инструменты (`Терапия / Эндо / Ортопедия / Импланты`) с маленькой `8px` семантической точкой цвета, без кислотных заливок!
  - Скомпоновать `Макро-выбор` и `Быстрый ввод текста` в чистую компактную панель так, чтобы плавающая кнопка «ИИ Ассистент» (FAB) никогда не перекрывала кнопку `Применить к формуле` и нижние элементы.

#### 5.10.2. `V3-F10B` — Зачистка хардкода и «модалок в вакууме» в Планах лечения (`components/treatment-plans/**`)
- **Доказанный хардкод (`[ФАЙЛ:СТРОКА]`):** [`presetCanonicalTiers.ts:414-415`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/treatment-plans/catalogPresets/presetCanonicalTiers.ts#L414-L415) (`totalRub: 85500, totalKopecks: 8550000`, `132 300`, `205 000`), [`cbctPresets.ts:56`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/treatment-plans/bundlesPresets/cbctPresets.ts#L56) (`Katana ML`), [`tierMetas.ts:46-49`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/treatment-plans/ctBridge/tierMetas.ts#L46-L49) (`Dentium SuperLine / Osstem, Katana ML, Bio-Oss`), [`makeTierHelper.ts:78`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/treatment-plans/tierComparison/makeTierHelper.ts#L78) и [`treatment-plans.png`](file:///C:/Clinic_MVP/dental-crm/docs/screenshots/showcase/treatment-plans.png) сняты с голой модалки в вакууме (`Пациент первичного приёма · Д-р Соколов А. В.`).
- **Что сделать:**
  1. Вычистить жёстко вшитые бренды (`Katana`, `Osstem`, `Bio-Oss`), фиксированные суммы `85 500 / 132 300 / 205 000 ₽` и шаблонных врачей из прод-логики `TreatmentPlanStudioModal`: расчёты 3-тарифной сметы и этапов строятся **строго из реального прайса `service_catalog_items` в `*Kopecks BIGINT` + реального выбранного пациента/врача из PG18** (если в прайсе нет подходящей услуги — честный нейтральный Empty State / кнопка подбора из прайса, 0 выдуманных цен и 0 захардкоженных брендов!).
  2. Переделать визуал студии планов (убрать лишнее дублирование цен/скидок/заголовков и рамочный шум, 1 Primary CTA `#0d9488`, корректный Mobile HIG `BottomSheet / DenteSegmented`).
  3. **Запрет модалок в вакууме:** любые визуальные пруфы `V3-F10B` и замена `docs/screenshots/showcase/treatment-plans.png` снимаются **строго в живом открытом интерфейсе CRM поверх реального рабочего экрана пациента**, с живыми данными из API/БД!

#### 5.10.3. `V3-F10C` — ✅ DONE (`08.12.2026`, `46b80fde`, `1257a1ee R4 ACCEPT`) — Переработка Пациентского портала (`components/portal/patientCabinet/**`)
- **Доказанный брак и хардкод (`patient-portal-dark.png` + `[ФАЙЛ:СТРОКА]`):**
  - В визуале (`media_1796670593610_a31fefe1.jpg`): тесная тёмная «коробка» посреди пещеры, **двойное дублирование** ФИО (`Воронов Алексей Владимирович`) и номера карты (`К-8842`) подряд в шапке и первой карточке, **двойное дублирование** `12 500 ₽ бонусов`, `4`-уровневая матрёшка рамок (`border-in-border`), каша из мелких кнопок, обрезанный по нижнему краю QR-код.
  - В коде зашит хардкод: [`patientCabinetPresetData.ts:63`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/patientCabinet/patientCabinetPresetData.ts#L63), [`patientCabinetAppointments.ts:22`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/patientCabinet/patientCabinetAppointments.ts#L22), [`documentsCompletedWorksAct.ts:48`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/patientCabinet/documents/documentsCompletedWorksAct.ts#L48), [`documentsConsentPrint.ts:54`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/patientCabinet/documents/documentsConsentPrint.ts#L54), [`documentsSnapshotPrint.ts:30`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/patientCabinet/documents/documentsSnapshotPrint.ts#L30), [`patientInvoiceDocuments.ts:52`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/patientCabinet/patientInvoiceDocuments.ts#L52) (`Воронов`, `ИНН 7841098765`, `ЛО-78-01-011842`, `Невский пр-т, д. 140`).
- **Что сделать (после сдачи текущего `UX-G1G3M7`, чтобы не конфликтовать по файлам!):**
  1. Снести мок-дефолты `Воронов / Невский, 140 / ЛО-78-...` из продовых компонентов и печатных генераторов (данные клиники — строго из `ClinicBrandingProvider` / PG18 `/api/portal/*`; демо-фигуранты строго за `isDemoShowcaseMode()` или реальным демо-сидом БД).
  2. Полностью пересобрать UI `PatientCabinet` на базе чистого `PatientAppShell` (`F6`/`G1`): убрать дубли ФИО/карты/бонусов, снизить плотность вложенных рамок (`max 1` уровень карточки), привести шапку/навигацию к уровню современного мобильного кабинета (на ПК — аккуратный чистый двухколоночный/сфокусированный layout без ощущения тесной админ-модалки; на `390×844` — нативная мобильная лента с `BottomSheet` QR-пропуска и единым Primary CTA, без обрезки QR внизу!).
  3. Переснять `patient-portal-dark.png` (и полный 4-State набор), довести до Double Blind `ACCEPT` и заменить старые кадры в `docs/screenshots/showcase/`.

---

### 6.3. Чеклист анти-ошибок для будущих агентов-исполнителей (Железные инварианты приёмки)

Любой агент, берущий волну дожима `v2` или новую волну `V3-F1 → V3-F8`, обязан проверить себя по этим 10 системным стоп-кранам **до сдачи L1**:

1. **Запрет на Dual-Stack (снёс старое в том же коммите!):** создаёшь новую секцию/мастер/HUD/печатник → по правилу 2FP переносишь всех живых потребителей и делаешь `git rm` старого модуля. Никаких новых обёрток поверх 654 микро-файлов и никаких забытых `ChairsideCopilotHUD`/`RapidLaunchWizard`/`SettingsImportsTab`!
2. **Запрет «компонентов без потребителей» и «бэкенда без фронта»:** перед созданием нового `fetch()` проверь, есть ли уже канонический серверный контракт (`/api/bootstrap`, `/api/catalogs/*`, `/api/settings/v2/test-connection/:target`, `/api/settings/branding`, `/api/pricelist/bulk-adjust`) и используй строго `useClinicQuery` / `useClinicMutation` (0 новых `loadDashboard()`, 0 неселективных `use*Store()`!).
3. **Не трогай `clinic-public-lookup` вслепую при сносе `smartImports.ts`:** сначала перенеси ИНН-подбор в `routes/onboarding/` (или `settingsV2/`), обнови `ClinicLaunchWizard`, и только потом удаляй `smartImports.ts` и `SettingsImportsTab`.
4. **0 `framer-motion` и 0 неслойного CSS:** все анимации — строго через GPU CSS в `styles/layers/02-motion.css` с деградацией `0.001ms` на `.low-spec-mode` (4 ГБ ОЗУ / Celeron); все стили — внутри `@layer` и на 4-уровневых токенах `L0–L3` (`01-tokens.css`), без `#1e293b`, `#2dd4bf` фонов кнопок и `backdrop-filter` на карточках.
5. **100% `*Kopecks` (`BIGINT`) и 0 `*Rub` в UI-контрактах:** ни одного нового `*Rub` пропса (как случилось в `DoctorShiftEarningsCard` / `PnlRevenueSection`), отображение денег строго через `<DenteMoney>` / `formatKopecksToRub()`.
6. **100% `components/ui/` и 0 новых сырых `<button>`/`<table>`/модалок:** любой новый экран строится на `DenteButton`, `ResponsiveModalSurface` (`Max Modal Depth = 1`, 1 Primary CTA), `DenteVirtualTable`/`DenteVirtualList`, `DenteSegmented`, `DenteEmptyState`, `DenteContextMenu`.
7. **Жёсткая изоляция `solo_doctor`, масштабируемая 14-ролевая RBAC-матрица (`8n`), 152-ФЗ и АНТИ-ХАРДКОД ПО РОЛЯМ (см. полный чеклист в `FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md` `F13`):**
   - **Никакого чужого шума и тупого хардкода на экране роли:** в режиме `solo_doctor` (1 врач, 1 кресло) все командные роли и модули (`curator`/`pipeline`, `leads`, `marketing`, ЗП штата, филиалы) физически скрыты `0px`, а врач может принять простую оплату у кресла без простыни инкассации/сейфа. Как только в клинике включена командная работа, КАЖДАЯ роль видит строго свой контур: рядовой `doctor` НЕ принимает оплату и НЕ инкассирует кассу (`0px` `Касса смены и инкассация`, `POS`, выдуманных `Комиссия 0.4%` и `Гонорар врача (30%)`, `Донастроить режим клиники`, `Проверить аудит / Импортов: 0`, а также `Склад`, `Маркетинг`, `Аналитика`, `Настройки` клиники); `registrar` не видит `Стерилизацию` (`scanner`) и P&L; `curator` (`treatment_coordinator`), `call_center_operator`, `senior_admin`, `head_doctor`, `assistant`, `senior_nurse`, `accountant`, `marketer`, `dental_technician` живут строго на своих экранах (без перетекания кассы в куратора или ЭМК в колл-центр/бухгалтера). Каждый экран обязан пройти вопрос: «Не бред ли это для *данной* роли и *данного* масштаба клиники?»
   - На публичных ТВ/киосках — `0` полных ФИО и авто-сброс через 20с; в презентации пациенту — `0` врачебных заметок, кодов `804н` и себестоимости.
8. **Анти-монолитность (`200–500L`):** не превращать новые хабы (`PatientShowcaseStudio`, `ClinicLaunchWizard`, `ClinicBrandingProvider`, `ModalOrchestrator`) в новые 800–1100-строчные монолиты — сразу разделять на тонкий оркестратор + чистые модули состояния/секции.
9. **Реальное тестирование 6Г (0 регрессий в `quality-ratchet`):** каждый новый модуль сдаётся с честным SUT-тестом (0 `phantom`/`source-grep`/`weak-only`, 0 новых `as T`/`x!`/пустых `catch`) и с одновременным снижением счётчика `check:ui-purity` и `check:ratchet`.
10. **Верификация по свежим артефактам после финальной правки:** для любого UI-изменения — прогон `check:ui-xray` + 4-State PNG (`1440×900` & `390×844` Light/Dark; + `1024×768` для планшетного Showcase/Check-in) с личным разбором и без накопления одноразовых `capture_*.cjs` в `scripts/`.


