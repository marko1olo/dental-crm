# ГЛОБАЛЬНЫЙ АРХИТЕКТУРНЫЙ АУДИТ И МАСТЕР-ПЛАН РАЗВИТИЯ ФРОНТЕНДА DENTE CRM (V2 HORIZON)

> **Статус документа:** Единая стратегическая библия фронтенда уровня Principal Frontend Architect, Data Visualization Architect, Art Director & Clinical UX Director (горизонт v2.0 — от «сшитого волнами комбайна» к цельной, визуально премиальной и мгновенной операционной системе стоматологической клиники уровня Apple Studio / Linear / Stripe).  
> **Дата инструментального среза:** `28.11.2026 – 01.12.2026` (базовый срез `HEAD = d5da9f89de`).  
> **⚡ LIVE-DELTA СИНХРОНИЗАЦИЯ (`03.12.2026`, `HEAD = ebc1c2f907` + `319` файлов worktree):** Полный беспощадный инструментальный форензик состояния `F1–F11` и стратегия следующего поколения вынесены в [`03_FRONTEND_ONBOARDING_LIVE_AUDIT_AND_V3_HORIZONS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/03_FRONTEND_ONBOARDING_LIVE_AUDIT_AND_V3_HORIZONS.md). Краткий итог факта `03.12`: **в `HEAD`** — `F1-C ✅`, `F2-A ✅`, `F2-B ✅`, `F6 ✅` (`public/ 474.7 → 1.53 МБ`), `F2-C` (`84%`: `raw_table = 0`, `raw_button 6227 → 1051`, `uiKit 1765f`, осталось `1051` кнопок и `60` `clinical_admin_secret_leak`), `F5` (`88%`, жив реликт `ChairsideCopilotHUD`), `F9` (`72%`, `4/6` графиков — нет P&L Waterfall и Заработка врача), `F11-A` (`80%`, `2` регрессии `useDocumentBrandingStore()` и `22` `window.open`); **в worktree (ждут коммит L1)** — `F3` (`80%`, `framer-motion` ещё жив в `11`f), `F10-A/B` (`85%`: `02-motion.css`, `ClinicBrandingProvider`, `PatientShowcaseStudio`), `F11-B` (`90%`: Darkroom 2×1, 3-кол. чат, `DenteKanbanBoard`, `BulkPriceAdjuster`); **открыты** — **`F1-D` (реальный перенос 5 Столпов с `943` `fetch()`/`52` `loadDashboard()` на `useClinicQuery` + `/api/bootstrap`)**, `F4` (`HotkeyScopeRegistry`, `VisitView.tsx:72` `patients[0]`), `F11-C` (`Delight Layer 0%`), `F7` (`623` capture-скрипта, `1.67 ГБ` `docs/proofs/`), `F8` (`308` файлов `>450L`, `275` дефектов `DEFECT_LEDGER.json`).  
> **Методология (T.A.R.S. 100% честность / 80% скепсис):** Ни одного выдуманного дефекта и ни одного повтора уже закрытых позавчерашних проблем. Все выводы, цифры и диагнозы опираются исключительно на прямую инструментальную перепись 11 006 файлов `apps/web/src/**`, `packages/shared/src/**`, `android/**`, `electron/**` и прямое чтение исходного кода (`[ФАЙЛ:СТРОКА]`).  
> **Приоритет №1 (Мандаты 8e, 8n, 8ag, 8ar):** Соло-врач и малая клиника 1–3 кресла → клиника 3–5 кресел → сеть; абсолютная врачебная автономия без блокировок Primary CTA; 4-State равноправие (`1440×900` PC Light/Dark + `390×844` Mobile Light/Dark / Android APK); выживаемость на слабом железе клиники (`4 ГБ ОЗУ`, Celeron, `5400 RPM HDD`, капризный Wi-Fi).

---

## ОГЛАВЛЕНИЕ

- **Раздел 0.** Executive Summary & Честная Дельта после Плана Карбона (Волны 3–10)
- **Раздел 1.** Ось 1 — Единый Data Layer: крах псевдо-React Query, God Hook `useAppLogic`, 5-главая модальная гидра, Zustand vs `CustomEvent` и Offline/Conflict UX
- **Раздел 2.** Ось 2 — Design System 1.0 & Primitives-First UI Kit вместо CSS-войн (`1 286` CSS-файлов, `6 060 !important`, `6 229` сырых `<button>`)
- **Раздел 3.** Ось 3 — Performance, Bundle Splitting, Виртуализация списков и Выживаемость на 4 ГБ ОЗУ / Celeron / WebGL-DICOM
- **Раздел 4.** Ось 4 — Продуктовый UX 5 Столпов: 5 Неудобных Вопросов Реальности, батчи, хоткеи, онбординг Time-to-Value < 5 минут и a11y
- **Раздел 5.** Ось 5 — Сквозной Голос и ИИ-UX DENTA у кресла: от чата-шторки к бесшовному клиническому со-пилоту
- **Раздел 6.** Ось 6 — Mobile Apple HIG, Tablet Chairside, Android `.apk` (Capacitor v8), Desktop `.exe` и Внешние поверхности (Портал пациента, TG Mini App, Kiosk, Второй монитор)
- **Раздел 7.** Ось 7 — Инженерная гигиена фронтенда: анти-монолитность, E2E-критические пути, визуальные регрессии без ручного ада
- **Раздел 8.** Ось 8 — Data Visualization, Графики и Аналитические Дашборды (DENTE Chart System 1.0: фантомный `recharts`, `0` графиков → 6 клинических чартов уровня Stripe / Apple Health)
- **Раздел 9.** Ось 9 — Visual Craft, Арт-Дирекшен, Поверхности, Типографика и GPU Motion System (4 уровня света, `strokeWidth={1.75}`, 6 визитных экранов, Empty States и White-Label)
- **Раздел 10.** Ось 10 — Продающий Showcase (3-Tier, Фото «До/После», DSD) и Швейцарская Полиграфия A4 (DENTE Print Kit)
- **Раздел 11.** Ось 11 — Специализированные Рабочие Пространства (Рентген Darkroom 2×1, 3-колоночный Чат/Телефония, Unified Канбан Лидов, Поиск по Настройкам/Прейскурант) и Craft-детали живого софта
- **Раздел 12.** Стратегическая Мастер-Дорожная Карта Фронтенда (Next-Gen Waves `F1 → F11`) с атомарными контрактами для агентов-исполнителей

---

## РАЗДЕЛ 0. EXECUTIVE SUMMARY & ЧЕСТНАЯ ДЕЛЬТА ПОСЛЕ ПЛАНА КАРБОНА (ВОЛНЫ 3–10)

### 0.1. Количественный рентген живого фронтенда прямо сейчас (`28.11.2026`)

Прямая инструментальная перепись `apps/web/src/**` без тестов и артефактов даёт трезвую, не приукрашенную картину масштаба и реального состояния кодовой базы:

| Метрика фронтенда (`apps/web/src/**`) | Живое значение (`28.11.2026`) | Архитектурный диагноз |
|---|---:|---|
| Всего файлов в `apps/web/src` | **11 006** | Беспрецедентный объём для SPA; критическая энтропия навигации и стыков |
| Продакшен `.ts` / `.tsx` файлов (без тестов) | **8 130** (**980 966** строк) | Почти 1 млн строк прод-кода на фронте (~87 доменных папок в `components/`) |
| Тестовых файлов в `apps/web/src` | **1 585** | В `sanitary-baseline.json` ещё остаются `299` `phantom` и `213` `source-grep` по монорепо |
| Прод-файлов `> 450L` / `> 600L` / `> 800L` | **283** / **81** / **15** | Лимиты 450L соблюдаются локально, но 283 файла всё ещё перегружены; `2 903` строки `> 240` симв. |
| CSS-файлов / всего строк CSS | **1 286** (**138 053** строк) | Критическое разрастание стилей: **138К строк CSS** на один SPA! |
| CSS-файлов в `@layer` vs вне `@layer` | **5** vs **1 281** (**99.6% вне DAG!**) | «6-слойный CSS DAG» фактически не внедрён — правят порядок импортов и специфичность |
| Вхождений `!important` в CSS | **6 060** | Война специфичности (`sidebar.css`: `296`, `responsive-860.css`: `151`, `treatment-plans.css`: `119`) |
| `useQuery` / `useMutation` вызовов (React Query) | **1** / **1** | **Шок №1:** `@tanstack/react-query` смонтирован в корне, но де-факто НЕ используется! |
| Прямых вызовов `fetch(...)` / файлов `useEffect` + `fetch` | **920** / **137** | Вся загрузка данных живёт на ручных `fetch` в `useEffect` без кэша и дедупликации |
| Zustand-сторов | **21** | Плюс God Hook `useAppLogic` с полной подпиской `useSettingsStore()` и `useImagingStore()` |
| Сырых `<button>` vs `<DenteButton>` | **6 229** vs **0** | **Шок №2:** React-примитивов UI Kit (`components/ui/`) физически НЕТ (`0` файлов) |
| `*Modal.tsx` файлов / ручных `fixed inset-0` | **163** / **152** | Каждый экран строит модалку, бэкдроп, `Escape` и z-index с нуля |
| HTML `<table>` vs файлов с виртуализацией | **210** vs **7** | Массовый рендер неограниченных списков в DOM на слабом железе (4 ГБ ОЗУ / Celeron) |
| Сырых `window.dispatchEvent/addEventListener("dente...")` | **177** (в **83** файлах) vs **31** в `clinicEventBus` | Типизированная шина `clinicEventBus` закрыла лишь ~15% событий; 83 файла живут по-старому |
| Прямых `localStorage.*` / `sessionStorage.*` вызовов | **172** / **37** | Некоординированное размазывание состояния, флагов и черновиков по браузерному storage |
| Реальный собранный бандл (`android/.../assets/`) | **`workspace-ui-labels`: `7.9 МБ` JS; `index.css`: `1.5 МБ`** | **Шок №3:** на старте браузер/WebView парсит ~9+ МБ JS и 1.5 МБ CSS (`378` чанков!) |
| Размер `apps/web/public/` и APK `assets/public/` | **`474.67 МБ`** (`1 433` файлов) | **Шок №4:** `radiology/` (`220 МБ`), ONNX `models/` (`136 МБ`), `auth-art/` (`78.5 МБ`), `proofs/` (`3.2 МБ`) |
| Одноразовых скриптов съёмки (`scripts/`) / `docs/proofs/` | **`1 047`** (из `1 713`) / **`1.63 ГБ`** (`8 306` файлов) | **Шок №5:** отсутствие единого Visual Regression Harness и распухание git-репозитория |
| Долг `ui-purity-baseline.json` (0-tolerance / остаток) | **15 правил = 0** / **215** в 7 правилах | `solid_var_teal_button: 95`, `all_caps: 43`, `blue_dark_card: 38`, `swallowed_fetch: 33` |
| Настоящих графиков (`recharts` / `<svg>` чарты в аналитике) | **`0` / `0`** (`recharts` в корневом `package.json`, но 0 импортов!) | **Шок №6:** вкладка «Графики» открывает HTML-таблицу кресел; 0 динамики выручки, спарклайнов и теплокарт |
| Хардкодных `#hex` в TSX / `@keyframes` / `*EmptyState*.tsx` | **`11 839`** / **`164`** / **`25`** | Нет единой системы световой глубины (L0–L3), GPU Motion-токенов и общего каталога пустых состояний |
| Фоновых артов входа (`public/auth-art/`) | **`699` файлов (`78.5 МБ`)** | 349 `.avif` + 349 `.webp` + `180 КБ` JSON и `setInterval(60_000)` ради одного экрана логина |
| Блоков `@media print` / вызовов `window.print` & `printWindow` | **`83`** / **`165`** | Двойные поля A4 (`@page` + `padding`), жёсткий `height: 297mm`, обрезка `.slice(0, 2)` и `Times New Roman` |
| Продуктовых контекстных меню (`onContextMenu`) / поиска по Настройкам | **`0`** / **`0`** | Все 8 `onContextMenu` — заглушки; по 652 файлам Настроек нет поиска; транслит заперт в 3 файлах |
| Блокирующих `window.alert/confirm/prompt` | **0** | `[ПРОВЕРЕНО: ЧИСТО]` — выжжено полностью |
| `explicit-any` / `float-money-division` / `global_pointer_coarse` | **0** / **0** / **0** | `[ПРОВЕРЕНО: ЧИСТО]` — закреплено жёсткими храповиками |

> **Главный вывод уровня CTO & Art Director:** За последние 48 часов рой субагентов совершил титаническую санитарную работу — остановил кровотечение, выжег `as any`, `window.confirm`, `pointer: coarse` на ПК, канцелярит `043/у`/`804н`/`54-ФЗ`, `bg-gradient` и прямые моки, ввёл `routeResolver.ts`, `DenteQueryClientProvider`, `clinicEventBus.ts`, 1 IndexedDB Outbox и жёсткие машинные чекеры (`check:ui-purity`, `check:ui-xray`). **НО** эти реформы остановились на уровне «верхнего фасада» и «полицейских чекеров». Под новым фасадом продолжает работать **архитектура 1-го поколения** (981К строк кода на ручных `fetch()`, God Hook `useAppLogic`, **5 модальных хостов**, **1 281 неслойный CSS-файл с 6 060 `!important`**, **0 UI-примитивов**) и **сухой «бухгалтерский» визуал** (**0 настоящих графиков** при фантомном `recharts`, отсутствие единой системы световой глубины и GPU-анимаций, разрыв между 3-Tier и фото «До/После», архаичная печать A4, белый фон рентгена в Light Mode, 2-колоночный чат без карточки пациента и 0 контекстных меню). Дальнейшее тушение локальных багов без системной перестройки всех **11 осей** (технических + визуально-продуктовых) даст убывающую отдачу.

---

### 0.2. Честная верификация дельты Плана Карбона (Волны 3–10): что реально здорово, а где остались структурные шрамы

Ниже — жёсткий аудит каждого фронтенд-пласта, который в `GLOBAL_ARCHITECTURAL_REMEDIATION_PLAN.md` отмечен как `✅ DONE`:

| Пласт из Плана Карбона (Волны 3–10) | Статус по факту на диске (`28.11.2026`) | Вердикт и доказательства `[ФАЙЛ:СТРОКА]` |
|---|---|---|
| **1. `main.tsx` (1370L → 138L) и 3-контурный старт** | ✅ **ЗДОРОВОЕ ЯДРО** (с 2 хвостами) | `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]` [main.tsx:1-138](file:///C:/Clinic_MVP/dental-crm/apps/web/src/main.tsx#L1-L138): `Node.prototype` патч и хардкодные ФИО реально вырезаны, разделение на `PublicSurfaceRouter` / `AuxDisplayPopoutRouter` / `AppShell` чистое. **Остаточные шрамы:** (а) 30 глобальных CSS-импортов прямо в [main.tsx:17-46](file:///C:/Clinic_MVP/dental-crm/apps/web/src/main.tsx#L17-L46); (б) `<GlobalToast />` смонтирован **дважды** — в [main.tsx:119](file:///C:/Clinic_MVP/dental-crm/apps/web/src/main.tsx#L119) и в [AppShell.tsx:96](file:///C:/Clinic_MVP/dental-crm/apps/web/src/AppShell.tsx#L96) (плюс `<AppToastPortal>` в [AppNavigationShell.tsx:218](file:///C:/Clinic_MVP/dental-crm/apps/web/src/appModules/AppNavigationShell.tsx#L218)); (в) `AppShell.tsx:72-80` тратит лишний пустой кадр `if (!isBootstrapped) return null;`. |
| **2. Ликвидация 35 `Direct*Launcher` и единый `WorkspaceStudioOverlayHost`** | 🟠 **ФАСАД / ПОЛОВИНЧАТОЕ ЗАКРЫТИЕ** | 35 `Direct*Launcher` убраны из `AppShell.tsx`, `routeResolver.ts` (782L) и `WorkspaceStudioOverlayHost.tsx` (849L) работают. **НО** в живом дереве [AppModalsContainer.tsx:17-43](file:///C:/Clinic_MVP/dental-crm/apps/web/src/appModules/AppModalsContainer.tsx#L17-L43) и [components/appLayout/AppModalsContainer.tsx:19-134](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/appLayout/AppModalsContainer.tsx#L19-L134) до сих пор параллельно живут **5 модальных контуров**: (1) `WorkspaceStudioOverlayHost`, (2) `AppDirectModals` + `AppDirectSpecialtyModals` (дублируют `LoyaltyStudioModal`, `CashRegisterStudioModal`, `CashShiftClosingModal`, `WarrantyPassportModal`, `PatientRecallsHubModal`), (3) `useUiSurfaceStore.primaryModal` + `useAppModalsEventBridge` (ещё раз монтируют `DoctorPayrollStudioModal`, `DentalLabStudioModal`, `DicomViewerModal` статическим импортом!), (4) `TopBarModalsHost` внутри `AppTopBar.tsx:110`, (5) 15 остаточных файлов `Standalone*Host.tsx` + `DirectShiftLauncher.tsx` в `modalsContainerModules/standalone/` и `components/shift/`. |
| **3. Frontend State Split-Brain (`useAppLogic`, React Query, `clinicEventBus`)** | 🔴 **ГНИЛОЕ ЗЕРНО (НЕ РЕШЕНО В КОРНЕ)** | `new Proxy` убраны из [hooks/appLogic/index.ts:34-79](file:///C:/Clinic_MVP/dental-crm/apps/web/src/hooks/appLogic/index.ts#L34-L79), `<DenteQueryClientProvider>` поднят в `main.tsx:97`, создан `clinicEventBus.ts`. **НО:** (а) `hooks/appLogic/index.ts:81-82` подписан на **целые сторы** `useSettingsStore()` и `useImagingStore()` без селекторов в корне `<App />`; (б) `useAppLogic()` по-прежнему вызывает 20+ доменных хуков и клеит гигантский `buildAppLogicCompatibilityBag` (`AppNavigationShell.tsx:43-184` тратит 140 строк на проброс пропсов DICOM/импорта в `AppTopBar`!); (в) React Query используется ровно в **1** файле (`useTaxDeduction.ts`) против **920** прямых `fetch()` и **137** файлов `useEffect+fetch`; (г) `83` файла (`177` точек) продолжают использовать сырые `window.dispatchEvent/addEventListener("dente...")`. |
| **4. 6-слойный CSS DAG, токены и отказ от `(pointer: coarse)` на ПК** | 🟠 **ПОЛОВИНЧАТОЕ ЗАКРЫТИЕ** | Глобальный `(pointer: coarse)` реально выжжен (`global_pointer_coarse: 0`), `bg-gradient` на контролах = `0`, 0-tolerance UI-purity правила закреплены. **НО** сама CSS-архитектура осталась хаосом: из **1 286** CSS-файлов (**138 053** строк) лишь **5** используют `@layer` (`1 281` вне DAG), по стилям разбросано **6 060 `!important`**, продолжают сосуществовать **3 файла токенов** (`dente/tokens.css` 804L + `tokens.css` 753L + `token-aliases.css` 558L), а `main.tsx:17-46` всё ещё грузит 30 глобальных CSS-файлов синхронно на старте. |
| **5. Одонтограмма Wheeler 2.5D (`odontogram/`, `gate0/`)** | ✅ **ЗДОРОВОЕ ЯДРО** | `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]` Изоляция `#id` через `useId()`, 91 дефект, батч-операции и живой прайс доведены. Требует эволюции: единый `odontogramLiveInvoiceCalculations.ts` (904L → декомпозиция) и тесная интеграция с голосовым парсером MODBL + планшетным тач-UX (см. Оси 4–6). |
| **6. Карточка пациента Flat Stack, ЭМК-шторка и ИИ Copilot** | ✅ **ЗДОРОВОЕ ЯДРО** (с эволюционным потенциалом) | `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]` Плоский стек `PatientCardModal`, 380px drawer каталога в `MedicalRecordStudioModal`, `EmkToolbar` с `createPortal`, `staffToken || clinicToken` и де-спагетти `CopilotStudioModal` реально сделаны. Следующий глобальный рывок — от «отдельного модального чата» к встроенному **ambient voice-first со-пилоту** у кресла и ликвидация `studioBackStack` конфликтов с 4 другими модальными хостами. |
| **7. Unified IndexedDB Outbox & LAN Auto-Discovery** | 🟡 **ЗДОРОВОЕ ЯДРО ТРАНСПОРТА, СЛАБЫЙ UX** | Техническая консолидация на 1 IDB (`dente-crm-offline-outbox` v4) и чанки 4MB/1x реализованы, но **клинический UX офлайна и конфликтов** (что видит врач/админ при разрыве связи, как разрешается 409-конфликт записи слота или правки дневника, как работает read-cache расписания на 3 дня) остаётся неполным (подробный разбор в Оси 1). |
| **8. Mobile HIG, Capacitor v8 Android & Electron Desktop** | 🟡 **КАРКАС ГОТОВ, ПРОДУКТОВАЯ ПРОПАСТЬ** | Electron декомпозирован на 16 модулей с HTTP loopback (`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО]`), Capacitor v8 и `android/` добавлены. **НО** в `apps/web` лишь 1–2 экрана перестроены по-настоящему под Apple HIG (`ScheduleMobileAgendaView`, `TreatmentPipeline`), `MobileBottomSheet.tsx` не стал универсальным примитивом для 163 модалок, а реальные нативные сценарии Android/iPad (камера фотопротокола, пуши, свайпы, клавиатурный UX, оффлайн-карта смены, системная кнопка «Назад» Android) и внешние порталы требуют системной унификации (Ось 6). |
| **9. Инженерная гигиена и качество тестов (6Г / Ratchet)** | 🟡 **В ПРОЦЕССЕ (ХРАПОВИК РАБОТАЕТ)** | `explicit-any: 0`, `console-noise: 0`, `float-money-division: 0`, `uppercase-button: 0`. Но в монорепо всё ещё `6 411` `type-assertion`, `977` `non-null-assertion`, `592` `record-cast`, `867` тихих/пустых/проглоченных `catch`, `299` `phantom` и `213` `source-grep` тестов, а E2E-покрытие критических клинических путей и визуальных регрессий не автоматизировано как единый CI-конвейер (Ось 7). |

---

### 0.3. Карта 11 глобальных стратегических разломов (почему DENTE ещё не ощущается как Linear / Apple Studio / Stripe)

1. **Разлом Data Layer (Ось 1):** Невозможно гарантировать мгновенную реактивность (`0 manual F5`), честный кэш и предсказуемый офлайн, пока 920 `fetch()` в 137 `useEffect` борются с мега-дашбордом `dashboard` в `useAppLogic`, а React Query используется в 1 файле из 8 130.
2. **Разлом Design System (Ось 2):** Невозможно удерживать визуальную целостность уровня Apple/Linear «чекерами постфактум», когда у команды нет `components/ui/` — каждое новое окно снова верстает `<button>`, `fixed inset-0`, заголовок, табы и пустое состояние с нуля поверх 1 281 неслойного CSS-файла.
3. **Разлом Performance & Scale (Ось 3):** То, что работает на 15 тестовых пациентах, умрёт на реальной клинике за 2 года работы (`15 000` пациентов, `50 000` счетов, `12` кресел × `20` визитов, `10` КТ-снимков подряд) на регистратурном моноблоке с 4 ГБ ОЗУ — из-за отсутствия виртуализации (7 файлов на 210 таблиц), каскадных ре-рендеров `useAppLogic`, тяжёлого CSS-бандла (138К строк) и неочищаемых WebGL/Three/Cornerstone ресурсов.
4. **Разлом Клинического Потока и Трения (Ось 4):** Функций больше, чем у конкурентов, но путь нового соло-врача от первого запуска до первого приёма (Time-to-Value < 5 мин), клавиатурная скорость регистратора (Power-User Hotkeys + Focus/Escape Stack) и батч-сценарии по 5 Столпам всё ещё фрагментированы между 87 папками компонентов.
5. **Разлом Ambient AI & Voice-First (Ось 5):** Мощный бэкенд-харнесс ИИ и голосовой конвейер всё ещё живут преимущественно как «окно чата по кнопке», а не как невидимая ткань каждого поля дневника, одонтограммы, плана лечения и `Ctrl+K`.
6. **Разлом Multi-Surface & Native Mobile (Ось 6):** DENTE — это уже 6 разных поверхностей (Desktop Workstation, Tablet Chairside, Android APK / Mobile Web, Пациентский портал, Telegram Mini App, Kiosk / Reception Board / 2-й монитор), но они не имеют единого контракта адаптивных примитивов, нативного Android-жизненного цикла и единой бренд-визуализации.
7. **Разлом Инженерной Масштабируемости (Ось 7):** 981К строк фронтенда и 1 585 тестов без единого E2E-каркаса критических клинических путей, без единой визуальной регрессии и с 283 файлами >450L обрекают каждую следующую волну разработки на экспоненциальный рост регрессий.
8. **Разлом Data Visualization и Дашбордов (Ось 8):** В системе физически `0` настоящих графиков при установленном в корневом `package.json` фантомном `recharts`; владелец и врач не видят трендов выручки, план-факта, теплокарты загрузки кресел, живой воронки планов и личного графика заработка.
9. **Разлом Visual Craft, Света и Тактильности (Ось 9):** Отсутствуют 4-уровневая система глубины со specular top-highlight в Dark Mode, единая толщина иконок (`1.75`), единый GPU Motion Kit (`0ms` на 4 ГБ ОЗУ), чистые Empty States с иллюстрациями и сквозной White-Label брендинг клиники на всех клиентских точках.
10. **Разлом Продающего Showcase и Полиграфии A4 (Ось 10):** 3-Tier планы, Фото «До/После» и DSD разорваны и лишены чистого «Режима Презентации Пациенту», а печатные бланки A4 страдают от двойных полей, обрезки этапов и эстетики «ЖЭК 1994» вместо швейцарской полиграфии.
11. **Разлом Специализированных Пространств и Craft-деталей (Ось 11):** Рентген слепит белым фоном без 2×1 сравнения снимков, чат не показывает карточку пациента рядом, в 652 файлах Настроек нет поиска, а продуктовых контекстных меню и сквозного транслит-поиска до сих пор нет.

*(Примечание: нижеследующие Разделы 1–12 написаны по итогам прямого рентгена соответствующих подсистем и синхронизированы с итоговой картой волн F1 → F11.)*


---

## РАЗДЕЛ 1. ОСЬ 1 — ЕДИНЫЙ DATA LAYER: КРАХ ПСЕВДО-REACT QUERY, GOD HOOK `useAppLogic`, 5-ГЛАВАЯ МОДАЛЬНАЯ ГИДРА И OFFLINE/CONFLICT UX

### 1.1. Диагноз AS-IS (факты из живого кода)

По результатам Волн 3–10 на фасаде Data Layer появились правильные названия (`DenteQueryClientProvider`, `clinicEventBus`, `dente-crm-offline-outbox` v4), но внутри бьётся **старое сердце 1-го поколения**. Это главная причина лагов перерисовки, каскадных перезагрузок, утечек черновиков и страха врачей потерять данные при нестабильном Wi-Fi.

#### 1.1.1. Псевдо-React Query: 50 холостых инвалидаций против 1 запроса
- В [main.tsx:97](file:///C:/Clinic_MVP/dental-crm/apps/web/src/main.tsx#L97) смонтирован `<DenteQueryClientProvider>` ([lib/queryClient.ts:1-33](file:///C:/Clinic_MVP/dental-crm/apps/web/src/lib/queryClient.ts#L1-L33)).
- По кодовой базе разбросано **50 вызовов `invalidateQueries()`** в 10 файлах (`useCopilotState.ts`: 11, `useCopilotActions.ts`: 9, `saveOrReviseDiaryAction.ts`: 8, `useDocumentStudioSignAndIssue.ts`: 6, `useMedicalRecordSave.ts`: 6, `RecordDiariesTab.tsx`: 3, `bomDeductionNetworkSync.ts`: 2, `usePerioStudioState.ts`: 2, `visitChairsideHabitsApi.ts`: 2, `syncEngine.ts`: 1).
- **Шокирующий факт:** во всех 8 130 продакшен-файлах `apps/web/src/**` существует ровно **1 вызов `useQuery`** и **1 вызов `useMutation`** — оба в одном файле [components/documents/hooks/useTaxDeduction.ts](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/documents/hooks/useTaxDeduction.ts)!
- Все остальные **49 из 50 вызовов `invalidateQueries()` стреляют в пустой кэш React Query**. Реальные данные читаются через **920 прямых `fetch()`**, разбросанных по **137 файлам `useEffect + fetch`**, без дедупликации запросов, без `stale-while-revalidate`, без отмены гонок по умолчанию и без гранулярного кэширования.
- В качестве «глобальной инвалидации» используется дубина — **51 вызов `loadDashboard()` в 29 файлах** ([hooks/domains/useDashboardLoaderLogic.ts:62-182](file:///C:/Clinic_MVP/dental-crm/apps/web/src/hooks/domains/useDashboardLoaderLogic.ts#L62-L182), например [PatientsView.tsx:241-253](file:///C:/Clinic_MVP/dental-crm/apps/web/src/PatientsView.tsx#L241-L253) при изменении баланса или семьи перезагружает весь `/api/dashboard` целиком: пациентов, расписание, платежи, документы, каталог услуг!). При росте клиники до 5 000+ пациентов один клик в кассе провоцирует скачивание и парсинг мегабайтного JSON-монолита.

#### 1.1.2. Скрытый «второй кэш-движок» в monkey-patch `window.fetch`
- Файл [lib/apiAuthFetch.ts:1-572](file:///C:/Clinic_MVP/dental-crm/apps/web/src/lib/apiAuthFetch.ts#L1-L572) перехватывает глобальный `window.fetch` и совмещает 4 несовместимые ответственности: (1) auth-заголовки, (2) переписывание относительных URL, (3) подпольный кэш-движок каталогов (`apiCacheEngine` + `catalogInFlight` + IDB + `dente:catalog-updated`), (4) авто-инъекцию `Idempotency-Key`.
- **Дефект №1 (ложная идемпотентность при ретрае):** [lib/apiAuthFetch.ts:469-471](file:///C:/Clinic_MVP/dental-crm/apps/web/src/lib/apiAuthFetch.ts#L469-L471) генерирует **новый** `generateUuidV7()` на каждый `fetch()`, если вызывающий код не передал заголовок. Если компонент или сетевой слой повторяет мутацию после таймаута, генерируется второй UUIDv7 — защита от двойного списания/дубля записи пробита! Идемпотентный ключ обязан рождаться в бизнес-мутации (`useClinicMutation` / `Outbox`), а не в транспортном интерцепторе.
- **Дефект №2 (синхронный `localStorage` на горячем пути):** Несмотря на комментарий в шапке (:16-22), `rewriteRelativeApiInput()` (:256, :268) и `shouldAttachApiAuth()` (:290) читают синхронный `safeLocalStorageGetItem` при каждом сетевом запросе.

#### 1.1.3. God Hook `useAppLogic` и глобальные подписки Zustand без селекторов
- [hooks/appLogic/index.ts:81-82](file:///C:/Clinic_MVP/dental-crm/apps/web/src/hooks/appLogic/index.ts#L81-L82) в самом корне `<App />` вызывает **`useSettingsStore()` и `useImagingStore()` БЕЗ селекторов**. Любое изменение поля в настройках или рентгенологическом сторе вызывает ре-рендер корневого `useAppLogic`, пересборку гигантского `buildAppLogicCompatibilityBag` (:284-310), обновление `AppLogicContext` и каскадный ре-рендер всего рабочего пространства.
- Из-за этой связки [appModules/AppNavigationShell.tsx:43-184](file:///C:/Clinic_MVP/dental-crm/apps/web/src/appModules/AppNavigationShell.tsx#L43-L184) превращён в 140-строчный прокси-шланг, протаскивающий сеттеры DICOM, импорта и настроек в `AppTopBar` только потому, что `TopBarModalsHost` зарыт внутрь [AppTopBar.tsx:110](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/appLayout/AppTopBar.tsx#L110).
- По кодовой базе найдено **21 Zustand-стор**, но **79 продакшен-файлов** подписываются на сторы без селекторов (`useDocumentStore()`, `useCopilotStore()`, `useOfflineStore()`, `useAppStore()`), полностью аннулируя преимущества Zustand.
- Дополнительно разбросано **172 прямых вызова `localStorage.*`** и **37 `sessionStorage.*`**, не синхронизированных между вкладками и контурами.

#### 1.1.4. 5-главая модальная гидра и тройной Toast (скрытое нарушение `Max Modal Depth = 1`)
После сноса 35 `Direct*Launcher` из `AppShell.tsx` в дереве `<App />` остались **5 независимых контуров открытия модалок** (и 6-й локальный уровень внутри вьюшек вроде `PatientsView.tsx:453-571`), не знающих друг о друге:
1. **`WorkspaceStudioOverlayHost.tsx` (849L)** — читает URL + `clinicEventBus` + `LEGACY_EVENT_MAPPERS` (260L). Всё ещё содержит опасный фолбэк `organizationId || "default"` ([WorkspaceStudioOverlayHost.tsx:342](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/appLayout/WorkspaceStudioOverlayHost.tsx#L342)) и inline-разметку 4 студий.
2. **`appModules/AppDirectModals.tsx` (170L) + `AppDirectSpecialtyModals.tsx`** — дублирует монтирование `LoyaltyStudioModal`, `CashRegisterStudioModal`, `CashShiftClosingModal`, `WarrantyPassportModal`, `PatientRecallsHubModal`, `PrescriptionModal`; в [AppDirectModals.tsx:140-146](file:///C:/Clinic_MVP/dental-crm/apps/web/src/appModules/AppDirectModals.tsx#L140-L146) всё ещё передаёт legacy-пропсы `totalDueRub` / `depositRub` / `familyBalanceRub`.
3. **`components/appLayout/AppModalsContainer.tsx` (134L)** — читает `useUiSurfaceStore.primaryModal` + `useAppModalsEventBridge()`, **статически импортирует** в корневой чанк `DoctorPayrollStudioModal`, `DentalLabStudioModal` (860L) и `DicomViewerModal` (:15-17), и сверху монтирует `<ClinicalModalsSubcontainer>`, `<AdministrativeModalsSubcontainer>` (ещё один клон `LoyaltyStudioModal`!) и `<GlobalSupportModals>`.
4. **`TopBarModalsHost`** внутри [AppTopBar.tsx:110](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/appLayout/AppTopBar.tsx#L110) — открывает модалки импорта/DICOM/профиля поверх остального стека.
5. **15 остаточных файлов `Standalone*Host.tsx` / `DirectShiftLauncher.tsx`** в `components/appLayout/modalsContainerModules/standalone/` и `components/shift/`.
6. **Тройной Toast:** `<GlobalToast />` смонтирован **одновременно дважды** — в [main.tsx:119](file:///C:/Clinic_MVP/dental-crm/apps/web/src/main.tsx#L119) и в [AppShell.tsx:96](file:///C:/Clinic_MVP/dental-crm/apps/web/src/AppShell.tsx#L96), плюс `<AppToastPortal>` в [AppNavigationShell.tsx:218](file:///C:/Clinic_MVP/dental-crm/apps/web/src/appModules/AppNavigationShell.tsx#L218).
7. **Раскол шины событий:** `clinicEventBus.ts` (365L) имеет лишь **31** вызов против **177 сырых `window.dispatchEvent/addEventListener("dente...")` в 83 файлах** (даже [AppTopBar.tsx:66](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/appLayout/AppTopBar.tsx#L66) шлёт сырой `dente-open-quick-booking`, а [PatientsView.tsx:233-234](file:///C:/Clinic_MVP/dental-crm/apps/web/src/PatientsView.tsx#L233-L234) вынужден слушать сразу оба диалекта — с дефисом и с двоеточием!).

#### 1.1.5. Offline Split-Brain и слепой Conflict UX
- Транспортная база (`dente-crm-offline-outbox` v4, 4MB/1x чанки) — `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`, как и чистая математика CRDT-слияния дневников в [services/sync/conflictResolver.ts:179-299](file:///C:/Clinic_MVP/dental-crm/apps/web/src/services/sync/conflictResolver.ts#L179-L299) (`calculate043ClinicalDiff`, `mergeClinical043DiariesNonDestructive`).
- **НО на уровне UI/UX и оркестрации — 4 критических разлома:**
  1. **Две очереди в одном UI:** [OfflineSyncGuardModal.tsx:115-125,192-214](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/sync/OfflineSyncGuardModal.tsx#L115-L125) и [OfflineMutationQueueViewer.tsx:55-89](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/sync/OfflineMutationQueueViewer.tsx#L55-L89) буквально вручную суммируют **две отдельные очереди** (`pendingMutations` из `useOfflineSync` + `crdtItems` из `crdtSyncEngine`).
  2. **Инженерная телеметрия вместо клинического языка:** [OfflineSyncGuardModal.tsx:155-157](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/sync/OfflineSyncGuardModal.tsx#L155-L157) гоняет `setInterval(..., 3000)` и показывает врачу техжаргон (`status.activeTier`, `L{status.lamportTime}`), а [OfflineMutationQueueViewer.tsx:229,261-263](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/sync/OfflineMutationQueueViewer.tsx#L229) показывает UUID-обрубок `Код: {mut.entityId.slice(0, 8)}` и дамп `<pre>{JSON.stringify(payload)}</pre>`!
  3. **0 интерактивного Conflict Resolution UI:** мощнейший движок `calculate043ClinicalDiff` в `conflictResolver.ts` **не имеет живого диалога разрешения 409-конфликтов** для врача (слот расписания занят другим администратором, дневник отредактирован с двух планшетов). Плюс `conflictAuditTrail` (:25) хранится только в RAM-массиве и исчезает при F5!
  4. **Баг счётчика черновиков:** [store/offlineStore.ts:263](file:///C:/Clinic_MVP/dental-crm/apps/web/src/store/offlineStore.ts#L263) инкрементирует `totalDrafts + 1` даже при перезаписи уже существующего `draftKey`, а read-cache расписания на 3 дня вперёд не прогревается системно в React Query / IDB persister.

---

### 1.2. Целевая архитектура TO-BE (Data Layer v2)

```mermaid
flowchart LR
    UI["Экраны и студии (UI Components)"] -->|Read| RQ["@tanstack/react-query v5<br/>clinicQueryKeys + IDB Persister"]
    UI -->|UI-only state| ZU["Атомарные Zustand Stores<br/>(строго через селекторы)"]
    UI -->|Open Studio/Modal| MO["Единый ModalOrchestrator<br/>(Max Depth = 1 + URL Sync)"]
    UI -->|Write| MUT["useClinicMutation<br/>(UUIDv7 в момент клика)"]
    MUT -->|Online| API["Typed API Client<br/>(без monkey-patch кэша)"]
    MUT -->|Offline / 5xx| OUT["Единый IDB Outbox v5<br/>(одна очередь, без split-brain)"]
    OUT -->|Drain + 409 Conflict| CR["ConflictResolutionSheet<br/>(Diff: Моя версия / Сервер / Объединить)"]
    API -->|Response + SSE/WS| RQ
    CR -->|Resolved| RQ
```

#### Ключевые инженерные решения и строгие TypeScript-контракты

1. **Иерархическая фабрика ключей React Query (`apps/web/src/lib/query/clinicQueryKeys.ts`):**
```ts
export const clinicQueryKeys = {
  all: ["clinic"] as const,
  bootstrap: (orgId: string) => ["clinic", orgId, "bootstrap"] as const,
  schedule: {
    all: (orgId: string) => ["clinic", orgId, "schedule"] as const,
    range: (orgId: string, fromIso: string, toIso: string, doctorId?: string) =>
      ["clinic", orgId, "schedule", "range", { fromIso, toIso, doctorId: doctorId ?? "all" }] as const,
  },
  patients: {
    all: (orgId: string) => ["clinic", orgId, "patients"] as const,
    list: (orgId: string, filters: { q?: string; segment?: string; cursor?: string }) =>
      ["clinic", orgId, "patients", "list", filters] as const,
    detail: (orgId: string, patientId: string) =>
      ["clinic", orgId, "patients", "detail", patientId] as const,
    timeline: (orgId: string, patientId: string) =>
      ["clinic", orgId, "patients", "timeline", patientId] as const,
  },
  visit: {
    detail: (orgId: string, visitId: string) =>
      ["clinic", orgId, "visit", visitId] as const,
    odontogram: (orgId: string, patientId: string) =>
      ["clinic", orgId, "odontogram", patientId] as const,
  },
  billing: {
    patientLedger: (orgId: string, patientId: string) =>
      ["clinic", orgId, "billing", "ledger", patientId] as const,
    cashShift: (orgId: string, branchId: string) =>
      ["clinic", orgId, "billing", "shift", branchId] as const,
  },
  catalogs: {
    services: (orgId: string) => ["clinic", orgId, "catalog", "services"] as const,
    icd10: () => ["clinic", "static", "icd10"] as const,
    templates: (orgId: string) => ["clinic", orgId, "catalog", "templates"] as const,
  },
} as const;
```

2. **Типизированные хуки чтения и идемпотентных мутаций (`apps/web/src/lib/query/useClinicMutation.ts`):**
```ts
export interface ClinicMutationOptions<TInput, TOutput> {
  readonly endpoint: string;
  readonly method: "POST" | "PUT" | "PATCH" | "DELETE";
  readonly responseSchema: ZodType<TOutput>;
  /** Обязательная декларация доменных ключей для гранулярной инвалидации (0 loadDashboard!) */
  readonly invalidates: (output: TOutput, input: TInput) => readonly (readonly unknown[])[];
  /** Поддержка безопасного помещения в Единый Outbox при отсутствии сети */
  readonly offlinePolicy: "enqueue_outbox" | "online_only_with_retry_toast";
  readonly entitySummaryForDoctor?: (input: TInput) => {
    readonly title: string; // e.g. "Приём: Смирнова А.И. · зуб 36"
    readonly patientName?: string;
  };
}
```
- **Инвариант `Idempotency-Key`:** ключ `UUIDv7` генерируется ОДИН раз в момент инициации мутации (внутри `useClinicMutation` / `OutboxItem`) и переиспользуется на всех ретраях. `apiAuthFetch.ts` перестаёт генерировать случайные ключи на лету и перестаёт содержать подпольный кэш каталогов (кэш каталогов уходит в `QueryClient` + `createAsyncStoragePersister` на IndexedDB).

3. **Декомпозиция `loadDashboard()` (расчленение мега-эндпоинта):**
   - Вместо одного `GET /api/dashboard` с полными списками всех пациентов, всех счетов и всех визитов, стартовый экран грузит:
     - `useClinicBootstrapQuery()` — лёгкий мета-пакет (`clinicCapabilities`, `currentUser`, `branches`, `doctors`, `activeShiftSummary`, `unreadCount` — `< 15 KB`).
     - Каждый раздел подписывается ТОЛЬКО на свой доменный query (`schedule.range` на текущие 3 дня + keyset-пагинация для `patients.list` и `billing.ledger`).
     - Кэш на 3 дня расписания + 100 активных карточек + прайс-лист автоматически персистится в IndexedDB (`@tanstack/query-persist-client-core`) — при обрыве Wi-Fi врач мгновенно открывает завтрашнее расписание и любого пациента дня.
   - **Кросс-таб синхронизация и защита от `QuotaExceededError`:** параллельные вкладки браузера (например, Ресепшен закрыл смену/принял оплату ↔ Кабинет врача) обмениваются событиями invalidation через `BroadcastChannel("dente-query-sync")` (0 протухших балансов и смен между вкладками!). При переполнении квоты IndexedDB (`QuotaExceededError` на Safari/малодисковом ПК) кэш чтения (`QueryPersister`) принудительно чистится по LRU, **никогда не удаляя неподтверждённые записи `dente_clinic_outbox_v1`** (с тихим уведомлением пользователя об освобождении кэша).

4. **Ликвидация 5-главой модальной гидры → Единый `ModalOrchestrator`:**
   - Остаётся **ровно 1** точка монтирования модалок/студий в `AppShell.tsx` (`<ModalOrchestrator />`, эволюция `WorkspaceStudioOverlayHost.tsx`).
   - Файлы `appModules/AppDirectModals.tsx`, `AppDirectSpecialtyModals.tsx`, `components/appLayout/AppModalsContainer.tsx`, `TopBarModalsHost`, 15 остаточных `Standalone*Host.tsx` и `DirectShiftLauncher.tsx`, а также локальные дубли `LoyaltyStudioModal`/`CashRegisterStudioModal`/`PatientCardModal` внутри вьюшек — **удаляются (`git rm`)** после переноса всех записей в единый lazy-реестр `STUDIO_MODAL_REGISTRY` с `React.lazy` (0 статических импортов студий!).
   - Контракт стора `useModalOrchestratorStore`:
```ts
export type ActiveSurfaceEntry =
  | { readonly kind: "studio"; readonly id: StudioId; readonly params: Record<string, string>; readonly openerFocusEl?: HTMLElement | null }
  | { readonly kind: "sheet"; readonly id: SheetId; readonly params: Record<string, string>; readonly openerFocusEl?: HTMLElement | null };

export interface ModalOrchestratorState {
  readonly active: ActiveSurfaceEntry | null;
  /** Плоская навигация (Max Depth = 1): переход из карточки в ЭМК заменяет active, складывая breadcrumb в history, но НЕ рисует 2-ю модалку поверх 1-й */
  readonly backStack: readonly ActiveSurfaceEntry[];
  open: (entry: ActiveSurfaceEntry, options?: { pushHistory?: boolean }) => void;
  back: () => void;
  closeAll: () => void;
}
```
   - Удаляется дубль `<GlobalToast />` из `AppShell.tsx:96` и `<AppToastPortal>` из `AppNavigationShell.tsx:218` (остаётся один `<GlobalToast />` в `main.tsx`).
   - Все 177 сырых `window.dispatchEvent("dente...")` в 83 файлах мигрируются либо на прямой вызов `useModalOrchestratorStore.getState().open(...)`, либо на `queryClient.invalidateQueries(...)`, либо на строго типизированный `clinicEventBus` (после чего 260-строчный `LEGACY_EVENT_MAPPERS` удаляется).

5. **Клинический Offline & Conflict Resolution UX:**
   - Слияние `crdtSyncEngine` и `OfflineSyncService` в **единую очередь** (`dente-crm-offline-outbox` v5) с сохранением `conflictAuditTrail` в IndexedDB (не в RAM).
   - Тихий статус-индикатор в шапке (0px шума в норме; при офлайне — компактный пилл `Офлайн · 3 сохр. локально`, без техжаргона `L14`/`activeTier`/`UUID`).
   - **Интерактивный `ConflictResolutionSheet`:** при ответе `409 Conflict` по дневнику или слоту расписания врач видит 2 колонки человеческим языком («Ваша запись · 14:20» vs «Запись коллеги · 14:22») поверх уже готового `calculate043ClinicalDiff` и нажимает одну из 3 кнопок: `Оставить мою`, `Объединить оба текста` (по умолчанию для дневников), `Принять версию сервера`. Для каждой операции в очереди — человекочитаемое имя пациента/услуги + кнопки `Повторить` и `Отменить операцию` (вместо дампа `JSON.stringify`).

### 1.3. Защита от дурака (антипаттерны, строго запрещённые при реализации Волны F1)
- ❌ **ЗАПРЕЩЕНО** добавлять новые вызовы `loadDashboard()` или новые поля в `/api/dashboard` вместо доменного `useQuery`.
- ❌ **ЗАПРЕЩЕНО** вызывать любой Zustand-стор без селектора (`const s = useXStore()`) — только `useXStore((s) => s.field)` или `useShallow`. Закрепить ESLint/ast-grep правилом!
- ❌ **ЗАПРЕЩЕНО** создавать новые `window.dispatchEvent(new CustomEvent("dente..."))` или новые `Direct*Launcher` / `*ModalsHost`.
- ❌ **ЗАПРЕЩЕНО** статически импортировать любые `*StudioModal` или `DicomViewerModal` в корневой бандл `AppShell` / `ModalOrchestrator` — только `lazyWithRetry`.
- ❌ **ЗАПРЕЩЕНО** показывать врачу в UI офлайна слова `CRDT`, `Lamport`, `IndexedDB`, `Outbox`, сырые UUID или `<pre>JSON.stringify</pre>`.

---

## РАЗДЕЛ 2. ОСЬ 2 — DESIGN SYSTEM 1.0 & PRIMITIVES-FIRST UI KIT ВМЕСТО CSS-ВОЙН

> **Live Delta (`✅ VERIFIED IN HEAD 2026-12-06`):** `styles/layers/` (`5` слоёв CSS DAG: `01-tokens.css`, `02-base.css`, `02-motion.css`, `06-print-a4.css`, `07-tablet-chairside.css`), `components/ui/`, `DenteVirtualList` и волны `F1-D` / `F2` / `F3` / `F10` / `F11` уже влиты в `main`. Остаточные хвосты (`F4`, `F7/F8`, добив `1 066` `raw_button`, `41` `admin_secret`, `S5-B`) отслеживаются в `01_EXISTING_PLANS_PROGRESS_AUDIT.md`.

### 2.1. Диагноз AS-IS: почему 15 чекеров не спасли от CSS-энтропии

Аудит выявил фундаментальный системный парадокс: команда потратила огромные усилия на написание 15 машинных правил (`check:buttons`, `check:ui-purity`, `check:css-tokens`, `check:ui-xray`), добилась **0 нарушений по 15 zero-tolerance правилам** (`circus_or_neon_button: 0`, `gradient_on_control: 0`, `global_pointer_coarse: 0`, `table_row_primary_fence: 0`), **НО в `ui-purity-baseline.json` всё ещё висит 215 нарушений**, а размер CSS-кодовой базы достиг **138 053 строк в 1 286 файлах**. Почему? Потому что система пытается **полицейски патрулировать 6 229 сырых `<button>` и 163 самописных модалки вместо того, чтобы дать разработчикам 15 железных React-примитивов**.

#### 2.1.1. Фиктивный CSS DAG: 99.6% стилей вне `@layer` + 6 060 `!important`
- Папка `apps/web/src/styles/layers/` **физически не существует**.
- Из **1 286** CSS-файлов директиву `@layer` используют только **5** (`base.css`, `layout-utilities.css`, `legacy-shell.css`, `settings-tabs.css`, `tailwind.css`). Остальные **1 281 файл (99.6%) находятся вне слоёв**.
- В [styles/tailwind.css:20-25](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/tailwind.css#L20-L25) утилиты Tailwind загружены внутри `@layer utilities` (без preflight). По спецификации CSS Cascade Layers **любое неслойное правило автоматически перебивает любой `@layer`**. Это означает, что все 1 281 legacy CSS-файла **гарантированно ломают** классы вроде `sm:flex-none`, `md:hidden`, `px-3.5`, `h-9` — и именно поэтому разработчики вынуждены писать `max-md:!hidden`, `max-md:!bg-transparent`, `max-md:!p-0` (см. [PatientsView.tsx:308,371](file:///C:/Clinic_MVP/dental-crm/apps/web/src/PatientsView.tsx#L308)) и наплодили **6 060 `!important`** (лидеры войны: `sidebar.css` — 296, `responsive-860.css` — 151, `treatment-plans.css` — 119, `pricelistStudio.css` — 55, `responsive-560.css` — 49).
- В [styles/canonicalButtons.css:292-306](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/canonicalButtons.css#L292-L306) сам «канонический» файл вынужден применять хрупкие `!important`-хаки вида `body:not(.odontogram-view) button[class*="bg-emerald-600"]`, а всего по проекту разбросано **1 775 определений `.btn*`**!

#### 2.1.2. Гражданская война токенов в Dark Mode (корень оставшихся 95 + 38 багов `ui-purity`)
В живой системе одновременно подключены **21 `*token*.css` файл**, включая 3 конфликтующих глобальных источника правды:
1. [styles/tokens.css:81-89](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/tokens.css#L81-L89) в dark-теме задаёт **сине-сланцевый** `--paper: #0f172a`, `--paper-strong: #1e293b` и **кислотный циан** `--teal: #2dd4bf`.
2. [styles/modules/dente/tokens.css:34,107-120](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/modules/dente/tokens.css#L107-L120) в dark-теме задаёт **изумрудно-графитовый** `--bg: #0a1211`, `--paper: #101a19`, `--paper-strong: #15211f`, НО всё равно оставляет `--teal: #2dd4bf` и `--on-teal: #04211c`! А в light-теме задаёт `--primary: #0f766e` (вместо канонического `#0d9488`).
3. [styles/token-aliases.css:56-100](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/token-aliases.css#L56-L100) (557L) работает как гигантский пластырь-переходник поверх первых двух.
- **Прямое следствие:** 95 вхождений `bg-[var(--teal)]` (`solid_var_teal_button: 95` в `ui-purity-baseline.json`) в тёмной теме автоматически превращаются в запрещённый кислотный циан `#2dd4bf` с чёрным или нечитаемым белым шрифтом! А 38 синих карточек (`blue_dark_card_surface: 38`) лезут напрямую из старой Slate-палитры `tokens.css:81-82`.

#### 2.1.3. Синхронная загрузка 98 глобальных CSS-файлов на холодном старте
- [main.tsx:17-46](file:///C:/Clinic_MVP/dental-crm/apps/web/src/main.tsx#L17-L46) импортирует **30 глобальных CSS-файлов**, а импортируемый им [styles/main.css:1-114](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/main.css#L1-L114) через `@import` подтягивает ещё **68 CSS-файлов** (плюс `theme.css` в [AppShell.tsx:15](file:///C:/Clinic_MVP/dental-crm/apps/web/src/AppShell.tsx#L15)).
- На стартовом экране расписания или логина браузер парсит стили 3D КТ (`cbctTunerStyles.css`, `imaging-mpr.css`, `ct-planning.css`, `dicom-workstation.css`), RVG-датчиков (`rvgCapture.css`) и журналов стерилизации (`sanpin.css`)!

#### 2.1.4. Нулевой слой React-примитивов (`components/ui/` = 0 файлов)
- **6 229** сырых `<button>` — нет `<DenteButton>` (каждая кнопка вручную копирует 120-символьную строку Tailwind-классов, и малейшая опечатка рождает баг контраста, высоты или клиппинга).
- **163** `*Modal.tsx` и **152** ручных `fixed inset-0` — нет единого `<ResponsiveModalSurface>`; `useModalA11y` подключён лишь в **2 файлах** из 163 (нет системного focus-trap, возврата фокуса, единого стека `Escape`).
- [components/mobile/MobileBottomSheet.tsx:1-162](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/mobile/MobileBottomSheet.tsx#L1-L162) используется лишь в **15 файлах**, рендерится **без `createPortal(..., document.body)`** (ломается внутри любого родителя с `transform`/`overflow: hidden`), хардкодит одинаковый `id="mobile-sheet-title"` (:108, :125) и не имеет десктопного полиморфизма.
- `EmptyState.tsx` применён в 13 местах при 15+ доменных клонах; `MobileSegmentedControl` — в 2 местах при 8+ самописных `*SegmentedBar.tsx`; нет единых `<DenteInput>`, `<DenteSelect>`, `<DenteBadge>`, `<DenteCard>`, `<DentePopover>`, `<DenteTable>`, `<DenteMoney>`.

---

### 2.2. Целевая архитектура TO-BE (Design System 1.0 — Primitives-First)

#### 2.2.1. Настоящий 6-слойный CSS DAG (`apps/web/src/styles/index.css`)
Все стили сводятся в явный порядок слоёв в **одном** входном файле `styles/index.css` (импортируется единственным в `main.tsx`):
```css
@layer tokens, base, legacy, components, utilities, overrides;
```
1. `@layer tokens` — **ЕДИНСТВЕННЫЙ** файл `styles/layers/01-tokens.css` (~220L):
   - Неизменяемые `--palette-*` примитивы.
   - Строго 2 канонические темы `:root[data-theme="light"]` и `:root[data-theme="dark"]` (+ `night` опционально как подвид dark) с **единой изумрудно-графитовой поверхностью** (`--bg: #0b1110`, `--paper: #111918`, `--paper-soft: #172220`, `--paper-elevated: #1c2926`, 0 синего `#1e293b/#334155`!), единым `--primary: #0d9488`, `--primary-hover: #0f766e`, `--primary-fg: #ffffff` в ОБЕИХ темах (в dark mode `--accent-text: #2dd4bf` используется **только для текста/иконок**, НИКОГДА для залитых кнопок!).
   - Единая шкала `z-index`: `--z-sticky: 20`, `--z-topbar: 30`, `--z-popover: 40`, `--z-sheet: 50`, `--z-studio: 100`, `--z-toast: 200`.
   - `tokens.css`, `dente/tokens.css`, `token-aliases.css`, `button-tokens.css` и `theme.css` → консолидируются и удаляются.
2. `@layer base` — reset, системный шрифт Apple/Segoe HIG, `overflow-x: clip`, focus-visible ring, `.low-spec-mode` правила (отключают все `backdrop-filter`, `box-shadow` blur и анимации).
3. `@layer legacy` — **временный карантин**: все оставшиеся непереписанные доменные `.css` оборачиваются в `@layer legacy` (либо переносятся в CSS-модули внутри `@layer legacy`), чтобы они **НЕМЕДЛЕННО перестали перебивать Tailwind `@layer utilities`** и мы смогли выжечь 6 060 `!important`!
4. `@layer components` — минимальные стили 15 примитивов из `components/ui/`.
5. `@layer utilities` — `@import "tailwindcss/utilities"`.
6. `@layer overrides` — исключительно `@media print` (A4-формы) и `.low-spec-mode` принудительное упрощение.
- **Ленивая загрузка доменных CSS:** стили КТ (`cbct*`, `dicom*`, `imaging-mpr*`, `ct-planning*`), `rvgCapture.css` и `sanpin.css` удаляются из `main.tsx`/`main.css` и импортируются **только внутри своих lazy-модулей**.

#### 2.2.2. Канонический UI Kit (`apps/web/src/components/ui/`) — 15 неприкосновенных примитивов

Каждый примитив реализует 4-State дизайн (PC `1440×900` Light/Dark + Mobile `390×844` Light/Dark), Apple HIG тач-цели (`>= 44×44px` строго при `max-md:` / `html.mobile-touch-shell`, 0 глобального `(pointer: coarse)`!) и WCAG AAA контраст **из коробки**:

```ts
// 1. apps/web/src/components/ui/DenteButton.tsx
export interface DenteButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "color"> {
  /** primary разрешён МАКСИМУМ 1 на экран/модалку; в таблицах и карточках строго secondary/ghost/destructive */
  readonly variant?: "primary" | "secondary" | "ghost" | "destructive" | "destructive-ghost";
  readonly size?: "sm" | "md" | "lg"; // sm=h-8, md=h-9 (mobile h-11), lg=h-11 (mobile h-[52px] sticky CTA)
  readonly loading?: boolean;
  readonly leftIcon?: React.ReactNode;
  readonly rightIcon?: React.ReactNode;
  /** По Мандату 8e для клинических Primary CTA вместо disabled используем мягкую подсказку */
  readonly clinicalAutonomy?: boolean;
}

// 2. apps/web/src/components/ui/ResponsiveModalSurface.tsx (заменяет 163 *Modal + MobileBottomSheet)
export interface ResponsiveModalSurfaceProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly subtitle?: string;
  readonly size?: "sm" | "md" | "lg" | "xl" | "studio"; // 440 / 560 / 760 / 980 / 92vw
  readonly mobilePresentation?: "bottom-sheet" | "fullscreen-sheet";
  readonly headerActions?: React.ReactNode;
  readonly footer?: React.ReactNode; // единый футер h-16: «Отмена» слева, 1 Primary CTA справа
  readonly dirty?: boolean; // при true включает подтверждение закрытия или автосейв-уведомление
  readonly testId?: string;
  readonly children: React.ReactNode;
}
// Гарантии внутри ResponsiveModalSurface:
// - Всегда createPortal(..., document.body) + z-[var(--z-studio)]
// - Уникальный useId() для aria-labelledby (убирает баг дубля id="mobile-sheet-title")
// - Встроенный focus-trap + возврат фокуса + Escape (единый стек!)
// - СТРОГО 1 кнопка [X] в DOM (CSS order-* для mobile/desktop)
// - На <=768px: rounded-t-[24px], drag handle, swipe-to-dismiss, safe-area-inset-bottom, max-h-[90dvh]

// 3. apps/web/src/components/ui/DenteMoney.tsx (единый печатник денег по Мандату 8bm/8bi)
export interface DenteMoneyProps {
  /** Строго целые копейки (BIGINT/number). null/undefined печатает "—", НИКОГДА "0 ₽" */
  readonly kopecks: number | bigint | null | undefined;
  readonly showSign?: boolean;
  readonly emphasize?: "default" | "positive" | "debt" | "muted";
  readonly size?: "xs" | "sm" | "md" | "hero"; // hero = 32-36px касса
}
```
Полный состав `apps/web/src/components/ui/`:
`DenteButton`, `ResponsiveModalSurface`, `DenteSegmented`, `DenteInput` (с встроенной кнопкой микрофона для Оси 5!), `DenteSelect` / `DenteCombobox` (через `createPortal` — никогда не режется `overflow-hidden`!), `DenteBadge`, `DenteCard`, `DentePopover` / `DenteDropdownMenu` (всегда `createPortal`), `DenteEmptyState`, `DenteMoney`, `DenteSkeleton`, `DenteDrawer` (380px встроенная правая/левая шторка для ЭМК/деталей), `DenteVirtualTable` (единая виртуализированная таблица на `@tanstack/react-virtual` + мобильный `GroupedList` полиморфизм), `DenteStatusBanner` (тихая строка аллергий `⚠️` / офлайн-статус), `DenteToast`.

### 2.3. Стратегия поэтапной миграции ВСЕХ экранов без остановки продукта (Strangler Fig)
1. **Этап 2.1 — Фундамент (пакеты `F2-B` и `F2-A`):** Создать `styles/layers/01-tokens.css` (единая палитра light/dark, `#0f766e` Primary с `#ffffff` текстом в обеих темах, бан на `#2dd4bf` на залитых CTA), обернуть все legacy CSS в `@layer legacy`, убрать 68+ лишних глобальных CSS из `main.tsx`/`main.css` в их lazy-модули и создать все 15 канонических примитивов `apps/web/src/components/ui/` с unit/a11y/X-Ray тестами и 4-State проверкой.
2. **Этап 2.2A — Волна 1 (Каркас + 5 горячих клинических экранов):** Перевести на `components/ui/` глобальную оболочку (`appLayout`, `headerModules`, `telephony`, `copilot`, `mobile` Bottom Navigation) и первые 5 основных экранов врача/администратора (`ShiftView`, `ScheduleView`, `VisitView` + клинические модули `odontogram`/`emr`/`prescriptions`/`endo`/`perio`/`surgery`/`orthopedics`/`orthodontics`/`pediatric`, `PatientsView`, `TreatmentPlans`, `Cashbox` / `Finance` / `billing` / `payments`), заменив их сырые `<button>`, локальные модалки и `.css`-монолиты (`treatment-plans.css`, `sidebar.css`).
3. **Этап 2.2B — Волна 2 (Тотальный перевод ВСЕХ остальных экранов, студий и порталов — `0` остаточных сырых экранов):** Строго без «забытых» модулей перевести на единые примитивы `components/ui/` (`DenteButton`, `ResponsiveModalSurface`, `DenteSegmented`, `DenteInput`, `DenteSelect`, `DenteTextarea`, `DenteMoney`, `DenteBadge`, `DenteCard`, `DenteDrawer`, `DentePopover`, `DenteEmptyState`, `DenteSkeleton`, `DenteStatusBanner`, `DenteVirtualTable`) ВСЕ оставшиеся разделы CRM:
   - **Производство, склад и диагностика:** `Lab` (ЗТЛ и наряды), `Inventory` (Склад), `SanPin` (Стерилизация и автоклавы), `ImagingView` / `Radiology` / `ScannerView` / `Photography` / `Diagnostics` / `Dicom`, `Hygiene`, `Implants`, `Insurance` (ДМС), `Warranty`, `Recalls`, `Payroll` (Зарплаты врачей);
   - **Документы, коммуникации, аналитика и администрирование:** `DocumentsView` & печатные формы, `CommunicationsView` / `Chat` / `CRM` / `Leads` / `Loyalty` / `MarketingView` / `Analytics` (включая P&L), `SettingsView` & `Onboarding`, `Catalog` & `PricelistStudioModal`, `EGISZ` / `MDLP` / `Integrations` / `Tasks` / `Notifications` / `Knowledge` / `Guidance` / `Tutorial`;
   - **Внешние и специализированные поверхности:** `Portal` (портал пациента), `DoctorPortal`, `Booking` / публичное подписание смет, `Lounge` (экран ожидания), `Auth`, `Desktop`.
   - **Финальный снос CSS-монолитов:** после перевода каждого экрана удалять его legacy-стили (`pricelistStudio.css`, остаточные локальные таблицы/кнопки), доведя остаток сырых `<button>`, самодельных модалок и не-виртуальных `<table>` до **`0` по всему `apps/web/src/**`**.
4. **Этап 2.3 — Машинный запрет регрессий (`Ratchet Lock`):** Добавить в `check:ui-purity` храповое правило `new_raw_modal_or_button_outside_ui_kit` с постепенным закручиванием лимита до `0`, чтобы ни один новый или обновляемый экран не мог создаваться в обход `components/ui/*`.

### 2.4. Защита от дурака (антипаттерны, строго запрещённые при реализации Волны F2)
- ❌ **ЗАПРЕЩЕНО** использовать `var(--teal)` как фон залитой кнопки — только `var(--primary)` с белым `var(--primary-fg: #ffffff)` в обеих темах.
- ❌ **ЗАПРЕЩЕНО** добавлять неслойный CSS вне `@layer` (особенно `.flex-1`, `.hidden`, `.btn*`) — это мгновенно сломает responsive Tailwind по всему приложению.
- ❌ **ЗАПРЕЩЕНО** рендерить дропдауны, тултипы, `BottomSheet` и модалки без `createPortal(..., document.body)`.
- ❌ **ЗАПРЕЩЕНО** дублировать кнопку закрытия `[X]` для mobile/desktop или ставить рядом «Закрыть» в модалках без формы.
- ❌ **ЗАПРЕЩЕНО** вводить глобальный `@media (pointer: coarse)` (ломает сенсорные Windows-моноблоки `>= 1024px`).


---

## РАЗДЕЛ 3. ОСЬ 3 — PERFORMANCE, BUNDLE SPLITTING, ВИРТУАЛИЗАЦИЯ СПИСКОВ И ВЫЖИВАЕМОСТЬ НА 4 ГБ ОЗУ / CELERON / WEBGL-DICOM

### 3.1. Что уже сделано хорошо vs где реально умрёт 4 ГБ Celeron клиники

**`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`** — важно честно отметить 4 подсистемы производительности, которые уже спроектированы на высоком уровне и их НЕ нужно сносить:
1. **`lib/hardwareCapabilities/*` + `styles/low-spec-hardware.css` (17 модулей в `hardwareStyles/`):** зрелый 4-уровневый классификатор железа (`potato` / `low` / `balanced` / `ultra`) с детекцией гибридной графики, 7-дневным кэшем отпечатка и полным подавлением blur/glow/shadow/SVG-фильтров через `.low-spec-mode` / `data-ct-active`. *(Локальный баг к починке: в [profileEvaluator.ts:267-268](file:///C:/Clinic_MVP/dental-crm/apps/web/src/lib/hardwareCapabilities/profileEvaluator.ts#L267-L268) используется необъявленная ссылка `nav?.connection` вместо вызова функции `readNavigatorConnection()`, объявленной в том же файле на строке :149.)*
2. **`workspacePreloadModules/clinicalHotModulesWarmup.ts` + `preloadGraphPlan.ts`:** бережный прогрев горячих модулей через `requestIdleCallback` с паузой `3000ms` на `5400 RPM HDD` и жёстким запретом фоновой загрузки `imaging`/`analytics` на `lowSpec`.
3. **`components/imaging/dental3d/dental3dDisposal.ts`:** явный `disposeThreeMesh` + `teardownThreeScene` + `renderer.forceContextLoss()` и удаление canvas из DOM (нужно лишь дополнить очисткой текстурных карт материалов `map`/`normalMap`/`roughnessMap`).
4. **`hooks/domains/dicomWorkbench/dicomStudyLoader.ts`:** корректный `URL.revokeObjectURL` в `finally`, передача `AbortSignal`, Zod-парсинг ответов.

> **Live Verification (`✅ VERIFIED IN HEAD 2026-12-06`):** в живом `apps/web/src` `profileEvaluator.ts:269` уже вызывает `readNavigatorConnection()`, legacy `utils/useDynamicVirtualizer.ts` удалён, а `PatientsMasterList.tsx:67` использует `DenteVirtualList`.

**А теперь — 6 ГЛОБАЛЬНЫХ УЗКИХ МЕСТ, которые сегодня гарантированно положат клиент на реальной базе клиники за 2–3 года работы (`15 000` пациентов, `50 000` счетов, `12` кресел × `20` приёмов):**

#### 3.1.1. Иллюзия виртуализации: 210 `<table>`, 0 `@tanstack/react-virtual` и баг `ResizeObserver` в `useDynamicVirtualizer.ts`
- В `apps/web/src/**` найдено **210 HTML-таблиц `<table>`** (больше всего в `sanpin`: 29, `documents`: 22, `inventory`: 18, `finance`: 13, `portal`: 12, `settings`: 9, `billing`: 8, `radiology`: 8, `schedule`: 8, `payroll`: 7) и **0 использований `@tanstack/react-virtual`**.
- **Фейковая «виртуализация» в критических списках:**
  - В JSDoc [PatientsView.tsx:96](file:///C:/Clinic_MVP/dental-crm/apps/web/src/PatientsView.tsx#L96) заявлено `PatientsMasterList: виртуализированный список`, но [PatientsMasterList.tsx:54-92](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/patients/PatientsMasterList.tsx#L54-L92) рендерит обычный `pagination.visibleItems.map(...)` с кнопкой **`onLoadAll` («Показать всех»)**. То же самое делает [InvoicesDomVirtualizationBar.tsx:75-83](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/billing/InvoicesDomVirtualizationBar.tsx#L75-L83) (`Показать все ({listSlice.totalCount})`) и [FinanceLedger.tsx:64-73,95-159](file:///C:/Clinic_MVP/dental-crm/apps/web/src/FinanceLedger.tsx#L64-L73) (`sliceDomList` + линейный `safeCatalog.find(...)` внутри `.map()` — алгоритмическая сложность **O(N × M)** на каждый рендер!).
  - Кнопка «Показать все» на клинике с 8 000 пациентов / 25 000 счетов вываливает в DOM десятки тысяч сложных карточек — мгновенный OOM на 4 ГБ ОЗУ.
- **Баг пересоздания `ResizeObserver` на каждый пиксель скролла в единственном самописном виртуализаторе:**
  - В [utils/useDynamicVirtualizer.ts:259-330](file:///C:/Clinic_MVP/dental-crm/apps/web/src/utils/useDynamicVirtualizer.ts#L259-L330) `useIsomorphicLayoutEffect` пересоздаёт (`disconnect()` → `new ResizeObserver()` → цикл `observe()`) на **каждом изменении `scrollTop`** (строка `:330` `[estimateHeight, getScrollElement, offsets, scrollTop]`), а `offsets` в `useMemo` (:137-153) вообще не зависит от `measurementsVersion`! На Celeron это превращает скролл в 100% CPU thrashing.

#### 3.1.2. Тяжёлый холодный старт: `7.9 МБ` JS-чанк, `1.5 МБ` CSS, статические студии и `framer-motion` в корне
Прямой замер уже собранного production-бандла (`android/app/src/main/assets/public/assets/` — **378 чанков**) вскрыл масштаб проблемы: все усилия `clinicalHotModulesWarmup.ts` по сбережению диска `5400 RPM` обесцениваются **четырьмя катастрофическими дырами** на старте:
1. **Монстр-чанк `workspace-ui-labels-*.js` = `7 903.1 КБ` (`7.9 МБ` JS!) + `SettingsView-*.js` (`1.3 МБ`), `clinicalProtocolsPatches` (`892 КБ`), `VisiographIncomingToast` (`773 КБ`), `VisitEmkTab` (`726 КБ`), `workspace-shell` (`512 КБ`), `AppShell` (`466 КБ`):** из-за реэкспортов `workspaceUiLabels.ts` (695L) и смешения контрактов со статическими словарями в `packages/shared/src/` (1 379 файлов) один общий чанк раздулся почти до **8 мегабайт**!
2. **Полуторамегабайтный CSS-монолит (`index-*.css` = `1 508 КБ`):** [main.tsx:17-46](file:///C:/Clinic_MVP/dental-crm/apps/web/src/main.tsx#L17-L46) + [styles/main.css:1-114](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/main.css#L1-L114) синхронно грузят 98 CSS-файлов (включая стили 3D КТ, RVG и СанПиН) до First Paint.
3. **Статический импорт 3 тяжёлых студий в корень `App`:** [components/appLayout/AppModalsContainer.tsx:15-17](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/appLayout/AppModalsContainer.tsx#L15-L17) статически импортирует `DoctorPayrollStudioModal`, `DentalLabStudioModal` (860L) и `DicomViewerModal` прямо в корневой чанк.
4. **`framer-motion` в корневом `Omnibar.tsx:1` + мёртвый балласт в `package.json`:** `framer-motion` (`~45 KB gzip`, используется всего в 12 файлах) тянется в initial bundle ради одной 150ms fade-анимации, а `decimal.js`, `react-rnd`, `hammerjs` имеют **0 импортов**. В `vite.config.ts` (497L) 50+ ручных `manualChunks` под 36 корневых файлов `ctPlanning*.ts` плодят `378` мелких чанков и лишние seek-операции на `5400 RPM HDD`. Плюс `apps/web/public/` тащит `474.67 МБ` статического мусора (подробно в Разделе 6).

#### 3.1.3. Каскадные ре-рендеры из корня и утечки таймеров/GPU-слоёв
- Как доказано в Разделе 1, [hooks/appLogic/index.ts:81-82](file:///C:/Clinic_MVP/dental-crm/apps/web/src/hooks/appLogic/index.ts#L81-L82) и ещё 78 файлов с неселективным Zustand вызывают перерисовку дерева при любых фоновых изменениях.
- **373 `backdrop-filter`** в CSS (`bookingArtBackground.css`: 14, `mobileRadiology.css`: 14, `theme.css`: 10, `telephonyCapsuleAndDrawer.css`: 8) и **229 `backdrop-blur`/`feGaussianBlur`/`feDropShadow`** в TSX — на `balanced`-устройствах со встроенной Intel UHD Graphics это десятки композитных GPU-слоёв на экране. Особо опасен `backdrop-filter: blur(12px) saturate(180%)` на корневой `<section class="workspace">` (задокументировано в [Omnibar.tsx:518-535](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/Omnibar.tsx#L518-L535)), заставляющий браузер пересчитывать блур всей рабочей области на каждый скролл.
- **48 файлов с `setInterval`**, включая утечку без `clearInterval` в [services/lanDiscovery/lanHeartbeatEngine.ts](file:///C:/Clinic_MVP/dental-crm/apps/web/src/services/lanDiscovery/lanHeartbeatEngine.ts) и лишний polling `3000ms` в [OfflineSyncGuardModal.tsx:155](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/sync/OfflineSyncGuardModal.tsx#L155).
- **Утечки `Blob URL`:** `URL.createObjectURL` без парного `URL.revokeObjectURL` найден в `components/photography/collage/exportCollageAsPng.ts`, `components/audio/AudioWorkletProcessor.ts`, `hooks/domains/dicomWorkbench/useDicomPreviewLifecycle.ts`.

---

### 3.2. Целевая архитектура TO-BE (Performance Budget & 4GB RAM Shield)

#### Жёсткий Performance Budget (обязательный CI-гейт для Волны F3)
| Метрика | Порог (Desktop Celeron 4 ГБ / HDD) | Порог (Mobile Android Mid-tier) |
|---|---|---|
| Initial JS Bundle (gzip, до первого экрана) | **`<= 220 KB`** | **`<= 180 KB`** |
| Initial CSS Bundle (gzip) | **`<= 45 KB`** (вместо текущих 138К строк) | **`<= 45 KB`** |
| First Contentful Paint / Interactive Schedule | **`<= 1.2s`** (из локального Electron / LAN) | **`<= 1.8s`** |
| DOM-узлов на экране (при 15 000 пациентов / 50 000 счетов) | **`<= 1 500`** (в списке `<= 35` DOM-строк!) | **`<= 900`** |
| JS Heap после 8 часов смены и 10 открытий 3D КТ | **`<= 350 MB`** (плато без дрейфа) | **`<= 180 MB`** |
| Время отклика клика по зубу Wheeler / сохранения заметки | **`<= 16ms`** (60 FPS) | **`<= 16ms`** |

#### Конкретные технические меры
1. **Единый виртуализированный примитив `<DenteVirtualList>` / `<DenteVirtualTable>` (реализован в `F3` без тяжёлых зависимостей, с поддержкой динамических высот для карточек `v3` на базе `ResizeObserver` / `@tanstack/react-virtual` при необходимости):**
   - Заменяет **все** `.slice()` псевдо-виртуализации (`PatientsMasterList`, `InvoicesView`, `FinanceLedger`, `InventoryView`, `PricelistStudio`, `DocumentsView`, `SanpinLogs`, `AuditLogsPanel`) и сносит забагованный самописный `useDynamicVirtualizer.ts`.
   - Кнопки «Показать все (`15 000`)» полностью **запрещаются** — вместо них бесконечный плавный виртуализированный скролл с keyset-подгрузкой `useInfiniteQuery` (`limit=100`, в DOM всегда 20–35 строк!).
   - Все словари (`serviceCatalogById`, `patientById`, `doctorById`) индексируются в `Map<string, T>` через `useMemo` (**O(1)** вместо `Array.find` внутри `.map()`).
2. **Агрессивный Code Splitting и зачистка бандла:**
   - Вынести `Omnibar.tsx` с `framer-motion` на чистые CSS-transitions (`150ms`) — убрать `framer-motion` из начального бандла (а в перспективе удалить `framer-motion`, `decimal.js`, `react-rnd`, `hammerjs` из `package.json`).
   - Схлопнуть 50+ микро-чанков в `vite.config.ts` до **7 осмысленных доменных чанков**: `vendor-react`, `vendor-query-state`, `vendor-icons`, `chunk-clinical-core` (Schedule + Visit + Wheeler + Patients), `chunk-finance-docs`, `chunk-imaging-3d` (Three + Cornerstone + DICOM — строго по клику), `chunk-backoffice` (SanPiN + Lab + Inventory + Analytics + Settings).
   - Снять `backdrop-filter` с корневой `<section class="workspace">` (устраняет 100% проблем с `position: fixed` и ускоряет композитинг даже на `balanced` ПК).
3. **Жёсткий WebGL / DICOM Memory Lifecycle Guard:**
   - Централизованный `WebGlContextLeaseManager`: одновременно в памяти может жить **максимум 1** активный 3D/MPR WebGL-контекст; открытие нового КТ автоматически вызывает `teardownThreeScene` (включая `dispose()` всех текстур материалов) + `purgeDicomImageLoader()` предыдущего; при скрытии вкладки (`visibilitychange`) или закрытии модалки буферы освобождаются за `< 500ms`.
   - **`OffscreenBackgroundVoxelSlicer` (`4–6` ОПТГ и `4/6/9/12/16` срезов) под контролем памяти:** фоновый реслайсер использует строго уже загруженные OPFS-тайлы (0 дублирования 2-го WebGL-контекста, потолок `<= 64 МБ` по `ResourceLeaseArbitrator`), а каждый временный `ImageBitmap` / `Blob` / `ObjectURL` плитки мгновенно закрывается через `.close()` и `URL.revokeObjectURL()` сразу после генерации PNG/WebP коллажа!
   - Починить утечки `lanHeartbeatEngine.ts` (`clearInterval` + `AbortController`) и 3 файла без `URL.revokeObjectURL`.

### 3.3. Защита от дурака (антипаттерны, строго запрещённые при реализации Волны F3)
- ❌ **ЗАПРЕЩЕНО** использовать кнопку «Показать все» для списков, растущих со временем (пациенты, счета, платежи, логи, склад) — только `@tanstack/react-virtual` + `useInfiniteQuery`.
- ❌ **ЗАПРЕЩЕНО** вызывать `Array.find()` / `Array.filter()` внутри `.map()` рендера списка — только предварительно построенный `Map`.
- ❌ **ЗАПРЕЩЕНО** вешать `backdrop-filter` на контейнеры-обёртки страниц (`.workspace`, `main`, `.panel`).
- ❌ **ЗАПРЕЩЕНО** импортировать `three`, `@cornerstonejs/*`, `xlsx`, `framer-motion` в корневые модули (`App`, `AppShell`, `Omnibar`, `AppModalsContainer`).
- ❌ **ЗАПРЕЩЕНО** создавать `setInterval` без парного `clearInterval` и приостановки при `document.hidden === true`.


---

## РАЗДЕЛ 4. ОСЬ 4 — ПРОДУКТОВЫЙ UX 5 СТОЛПОВ: 5 НЕУДОБНЫХ ВОПРОСОВ РЕАЛЬНОСТИ, БАТЧИ, ХОТКЕИ, ОНБОРДИНГ < 5 МИНУТ И A11Y

### 4.1. Рентген 5 Столпов через призму 5 Неудобных Вопросов Реальности

На уровне отдельных модулей DENTE уже богаче IDENT, МИС Медиалог и Dental4Windows вместе взятых. **Главная продуктовая проблема сегодня — не нехватка фич, а трение на стыках, раздутая когнитивная нагрузка на 10-м часу смены и разрыв между «1000 функций» и «5 минут до первого приёма».**

| Столп DENTE | Что здорово сегодня (`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО]`) | Глобальные продуктовые дыры и нарушения 5 Вопросов (`[ФАЙЛ:СТРОКА]`) |
|---|---|---|
| **1. Расписание и Кокпит смены** (`ScheduleView`, `ShiftView`, 47 файлов) | Чёткое разделение `ScheduleViewToolbar` / `ScheduleViewBody` / `ScheduleViewModals` ([ScheduleView.tsx:41-47](file:///C:/Clinic_MVP/dental-crm/apps/web/src/ScheduleView.tsx#L41-L47)); мобильный Agenda View (`<=2` полосы); `ScheduleDisconnectedState`. | Нет **пакетных операций по дню** (массовое подтверждение визитов на завтра / массовый перенос смены врача при болезни с уведомлением пациентов в 1 действие); нет **клавиатурного быстрого бронирования** (выделил слот → `Enter` → ФИО+телефон → `Enter` за 5 сек); не хватает режима **«Соло-день»** (1 вертикальный таймлайн без пустых колонок ассистентов и лишних фильтров). |
| **2. Приём у кресла + Wheeler 2.5D + Дневник** (`VisitView`, `odontogram/`, 47+523 файлов) | Фасад [VisitView.tsx:1-93](file:///C:/Clinic_MVP/dental-crm/apps/web/src/VisitView.tsx#L1-L93) чистый, `resetDraft()` на unmount (:42-46); Wheeler 2.5D (`useId()`, 91 дефект, батч-операции, 120 FPS); 380px шторка шаблонов ЭМК и `createPortal` тулбар. | **Критическая дыра анти-автоподбора:** [VisitView.tsx:73-77](file:///C:/Clinic_MVP/dental-crm/apps/web/src/VisitView.tsx#L73-L77) на нажатие «Экстренный приём» (`onEmergencyIntake`) молча выбирает **первого случайного пациента базы (`s.dashboard?.patients?.[0]`)** вместо 3-секундной экспресс-карты «Острая боль (ФИО + Телефон)»! Плюс `odontogramLiveInvoiceCalculations.ts` (904L) требует декомпозиции, а приём всё ещё требует ручных переключений между 4 вкладками вместо **единого живого скролл-потока у кресла** (Зубная формула слева + Дневник/Смета справа на `>=1280px`). |
| **3. 3-Tier Планы лечения** (`treatment-plans/`, 309 файлов) | Сильная 3-тарифная модель (`Эконом / Оптимум / Премиум`), мобильный Apple Segmented (1 активная карточка), прозрачные алерты отсутствующих цен. | Гигантский хук [useStudioPlanLifecycle.ts](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/treatment-plans/studioModules/useStudioPlanLifecycle.ts) (920L!) и `treatment-plans.css` (119 `!important`); отсутствует **визуальный презентационный режим «Показать пациенту на планшете / 2-м мониторе»** с чистым сравнением сроков, гарантий и графика рассрочки без внутренних врачебных кнопок и себестоимости; нет пакетного создания плана из выделенных зубов Wheeler (`16, 26, 36 → 3 варианта плана сразу`). |
| **4. Касса, Финансы и ЗП IDENT** (`billing/`, `finance/`, `payroll/`, 140+ файлов) | Мощная копеечная математика IDENT, сплит-платежи (нал/карта/СБП/депозит), семейный кошелёк, честные возвраты. | В UI-слое всё ещё торчат legacy-поля `*Rub` ([FinanceLedger.tsx:135,248](file:///C:/Clinic_MVP/dental-crm/apps/web/src/FinanceLedger.tsx#L135), [AppDirectModals.tsx:140-146](file:///C:/Clinic_MVP/dental-crm/apps/web/src/appModules/AppDirectModals.tsx#L140-L146)); кассовый путь от «Завершить приём» до «Выбить чек СБП + распечатать акт» разбит между `VisitView`, `FinanceView` и двумя клонами `CashRegisterStudioModal` (нет бесшовного **«Завершить → К оплате»** для соло-врача без администратора!). |
| **5. Карточка пациента и Документы** (`patients/`, `documents/`, 350+370 файлов) | Плоский стек `PatientCardModal` (Max Depth = 1), `key={selectedPatient.id}` + `resetDraft()` ([PatientsView.tsx:470-477](file:///C:/Clinic_MVP/dental-crm/apps/web/src/PatientsView.tsx#L470-L477)), тихая соматическая норма, пакет документов (договор, ИДС, справка ИФНС). | [PatientsView.tsx:453-571](file:///C:/Clinic_MVP/dental-crm/apps/web/src/PatientsView.tsx#L453-L571) всё ещё держит 6 локальных модалок и дёргает `loadDashboard()`; в `consents/consentTemplates.ts` (923L), `consentCatalogData.ts` (894L), `warrantyPresets.ts` (878L) огромные статические тексты зашиты в TS-бандл вместо ленивой загрузки/БД; нет **пакетной выдачи пакета первичного пациента** (Договор + ИДС + Анкета здоровья → 1 QR-код на планшет / 1 PDF-пакет на печать). |

---

### 4.2. Провал онбординга (Time-to-Value > 5 минут) и раздвоение мастеров

Прямое чтение вскрыло классический симптом «наслоения волн»:
1. **Два конкурирующих мастера в живом коде:**
   - Старый **8-шаговый монстр** [OnboardingWizardModal.tsx:109-239](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/onboarding/OnboardingWizardModal.tsx#L109-L239) (`intro → role → clinic → legal → team → sources → telegram → done`). На одном экране одновременно вывалено **10+ кнопок действий**: полоска `onboarding-fast-start` с 5 кнопками (:169-200: `Быстрый старт (соло-врач)`, `Экспресс-мастер (3 шага / 60 сек)`, `Открыть прием`, `Расписание`, `Реквизиты`) + нижний футер с 5 кнопками (:212-238: `Скрыть`, `Продолжить в черновике`, `Сохранить профиль`, `Назад`, `Дальше`). Для уставшего соло-врача при первом запуске это паралич выбора.
   - Новый **3-шаговый** [RapidLaunchWizard.tsx:1-297](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/onboarding/RapidLaunchWizard.tsx#L1-L297) (`Step1ClinicProfile → Step2ChairsSchedule → Step3StarterPricelist`) — `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО]`, НО он спрятан **на втором уровне** за кнопкой внутри старого 8-шагового окна! При этом в `RapidLaunchWizard.tsx:43` снова неселективный `useOnboardingStore()`, а обе кнопки пропуска дублируются и в шапке (:147-155), и в футере (:225-233).
2. **Нет сценария Time-to-Value < 3 минуты:** новый соло-врач должен после выбора режима (`Я работаю один (1 кресло)` / `Клиника (2–5 кресел)` / `Сеть`):
   - **Шаг 1 (15 сек):** Название кабинета + ФИО врача + режим работы (`09:00–20:00`).
   - **Шаг 2 (30 сек):** выбор стартового прайса по специализации (`Терапия + Хирургия + Профгигиена`, 25 базовых услуг с редактируемыми ценами, или импорт Excel/CSV из IDENT/1С).
   - **Шаг 3 (30 сек):** Предпросмотр готового расписания + кнопка **`Записать первого пациента`** (или `Начать приём прямо сейчас`), а реквизиты юрлица, Telegram-бот и команда переезжают в ненавязчивый **Progress Checklist** в углу Настроек (0px шума в расписании и приёме!).

---

### 4.3. Хаос Power-User Hotkeys, сломанный `Ctrl+K` и провал клавиатурной a11y

1. **Прямой конфликт `Ctrl+K` и `F1` в живом коде:**
   - В [hooks/appLogic/useHotkeysController.ts:32-43](file:///C:/Clinic_MVP/dental-crm/apps/web/src/hooks/appLogic/useHotkeysController.ts#L32-L43) глобальный слушатель перехватывает `Ctrl+K` / `Cmd+K`, вызывает `event.stopPropagation()` и фокусирует первый попавшийся `<input placeholder*="Поиск">` вместо открытия `Omnibar`!
   - Там же (:49-53) клавиша **`F1`** молча перекидывает пользователя в `setCurrentView("settings")`, хотя в [Omnibar.tsx:401](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/Omnibar.tsx#L401) пользователю обещают `Горячие клавиши врача (Шпаргалка ? / F1)`!
2. **11 разрозненных клавиатурных слушателей без приоритетов (Scope Stack):**
   - `useHotkeysController.ts`, `useDesktopShortcuts.ts`, `lib/keyboardShortcuts.ts`, `doctorHotkeysHandler.ts`, `useScheduleShortcuts.ts`, `useOdontogramHotkeys.ts`, `usePatientsKeyboardShortcuts.ts`, `useEmkToolbarKeyboardShortcuts.ts`, `useCbctKeyboardShortcuts.ts`, `useCbctStudioHotkeys.ts`, `hotkeysAndKioskBridge.ts` независимо вешают `window.addEventListener("keydown", ...)`.
   - При открытой модалке `Escape` в `useHotkeysController.ts:23-29` конфликтует с локальными `Escape`-слушателями (`RapidLaunchWizard.tsx:99`, `Omnibar.tsx:483`, 163 `*Modal.tsx`).
3. **Фейковые «Быстрые действия» в `Omnibar`:**
   - В [Omnibar.tsx:321-348](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/Omnibar.tsx#L321-L348) команды `Создать карточку пациента` и `Новая запись на прием` **не открывают форму**, а просто переключают раздел (`setCurrentView("patients")` / `setCurrentView("schedule")`).
   - В `Omnibar` нет контекстных команд по текущему пациенту (набрал `Иванов` → прямо из списка стрелками выбрал `Открыть карту`, `Записать`, `Принять оплату`, `Начать приём`, как в Linear/Raycast!).
4. **Провал Accessibility (a11y):**
   - [hooks/useModalA11y.ts:1-168](file:///C:/Clinic_MVP/dental-crm/apps/web/src/hooks/useModalA11y.ts#L1-L168) написан грамотно (`trapTabKey` без layout thrashing), **но используется лишь в 2 из 163 модалок**! В остальных 161 окне `Tab` убегает в фоновый контент, а после закрытия модалки фокус теряется в `document.body` (в `useModalA11y.ts` даже не сохраняется `previousActiveElement` для возврата фокуса!).

---

### 4.4. Целевая архитектура TO-BE (Clinical Flow & Power-User OS)

1. **Единый `HotkeyScopeRegistry` (`apps/web/src/lib/hotkeys/HotkeyScopeRegistry.ts`):**
```ts
export type HotkeyScope = "global" | "view:schedule" | "view:visit" | "view:odontogram" | "view:patients" | "view:cbct" | "modal" | "omnibar";

export interface RegisteredHotkey {
  readonly id: string;
  readonly combo: string; // e.g. "mod+k", "mod+s", "shift+?", "g s", "n", "esc"
  readonly scope: HotkeyScope;
  readonly labelRu: string;
  readonly category: "Навигация" | "Приём" | "Одонтограмма" | "Расписание" | "Касса";
  readonly allowInInputs?: boolean;
  readonly handler: (event: KeyboardEvent) => void;
}
```
   - Активный scope определяется стеком (`omnibar > modal > activeView > global`): пока открыта модалка, `Escape` закрывает ТОЛЬКО её, а `F2/F3/N` фона заблокированы.
   - `Ctrl+K` / `Cmd+K` **всегда** открывает `Omnibar` (Command Palette уровня Linear/Raycast с поддействиями для найденного пациента, реальным открытием `QuickBookingSheet` / `CreatePatientSheet`, и голосовым вводом).
   - `Shift+?` (и `F1`) открывает авто-генерируемую из `HotkeyScopeRegistry` шпаргалку только актуальных для текущей роли/экрана клавиш.
2. **Единый 3-шаговый `RapidLaunchWizard` (снос 8-шагового `OnboardingWizardModal`):**
   - Остаётся один мастер на базе `ResponsiveModalSurface`, с 1 Primary CTA на шаг, выбором пресета (`Соло-врач` / `Клиника 2–5 кресел` / `Сеть`) на Шаге 1, предзаполненным прайсом на Шаге 2 и мгновенным переходом к реальному расписанию с подсказкой первого действия на Шаге 3.
3. **Замыкание 5 клинических батч-потоков без трения:**
   - **Экстренный приём (`VisitView`):** вместо `patients[0]` — 2-польная форма `ФИО + Телефон` → мгновенное создание пациента и старт визита за 1 запрос.
   - **Соло-врач «Приём → Касса»:** кнопка `Завершить и принять оплату` внизу визита открывает компактную кассовую шторку (`ResponsiveModalSurface` поверх уже подсчитанной сметы) — оплата СБП/картой/наличными и печать акта без ухода в раздел «Финансы».
   - **Батч расписания:** массовое подтверждение визитов на завтра (в один шаг → очередь Telegram/MAX/SMS) и перенос дня врача (с проверкой предоплат и предупреждением по связанным заказам ЗТЛ).
   - **Батч первичных документов:** «Пакет первичного пациента» → Договор + 156-ФЗ + ИДС + Анкета → PDF на печать (строго в изолированном светлом `data-print-theme="light"` контейнере, чтобы тёмная тема CRM никогда не жгла картридж принтера!) или QR на планшет пациента.
   - **Пакетный 3-Tier из Wheeler:** выделил 3 проблемных зуба → «Собрать 3 варианта плана» → презентация пациенту в чистом режиме.

### 4.5. Защита от дурака (антипаттерны, строго запрещённые при реализации Волны F4)
- ❌ **ЗАПРЕЩЕНО** использовать `.patients?.[0]` / `.limit(1)` для автоподбора пациента, врача или услуги.
- ❌ **ЗАПРЕЩЕНО** вешать новые `window.addEventListener("keydown", ...)` напрямую — только регистрация в `HotkeyScopeRegistry` (или внутри `ResponsiveModalSurface`).
- ❌ **ЗАПРЕЩЕНО** делать в `Omnibar` «Быстрые действия», которые просто переключают таб вместо запуска целевого действия.
- ❌ **ЗАПРЕЩЕНО** возвращать в онбординг шаги юр. реквизитов, Telegram-токенов и импорта как обязательные экраны до первого входа в расписание.


---

## РАЗДЕЛ 5. ОСЬ 5 — СКВОЗНОЙ ГОЛОС И ИИ-UX DENTA У КРЕСЛА: ОТ ЧАТА-ШТОРКИ К БЕСШОВНОМУ КЛИНИЧЕСКОМУ СО-ПИЛОТУ

### 5.1. Диагноз AS-IS: мощный движок заперт внутри двух конкурирующих чатов

**`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`** — серверный и аудио-фундамент ИИ уже является сильнейшим конкурентным преимуществом DENTE:
- [hooks/useUnifiedDictation.ts:1-375](file:///C:/Clinic_MVP/dental-crm/apps/web/src/hooks/useUnifiedDictation.ts#L1-L375) реализует реальный каскад **Gemini Live → Server Whisper → Web Speech fallback**, health-check ключей (`fetchSpeechGatewayHealth`), 1.8s VAD Hands-Free с шумоподавлением бормашины и 2-слойную транскрипцию (`finalized` + `interim`).
- [components/copilot/CopilotStudioModal.tsx:314-363](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/copilot/CopilotStudioModal.tsx#L314-L363) поддерживает реальный SSE-стриминг с двухфазным подтверждением мутаций (`confirmation_required`), памятью протоколов (`memoryFacts`), уровнями доверия (`trustLevel`), маскированием PHI и переключением `web_browser` / `desktop_native`.

**Однако на уровне клиентской архитектуры и UX у кресла вскрыты 5 глобальных системных проблем:**

1. **Раздвоение интерфейса ИИ (два параллельных со-пилота в `components/copilot/`, 131 файл):**
   - [ChairsideCopilotHUD.tsx:1-480](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/copilot/ChairsideCopilotHUD.tsx#L1-L480) и [CopilotStudioModal.tsx:1-447](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/copilot/CopilotStudioModal.tsx#L1-L447) — это два независимых ИИ-клиента с разными сетевыми исполнителями (`executeCopilotAgentRequest` vs `streamCopilotChat` + `handleClinicalSpeechOrText`), разным локальным стейтом (`toothProposal`/`soapProposal` vs `messages`/`actionProposal`) и разорванной синхронизацией.
   - Оба всё ещё содержат архитектурные хвосты: `CopilotStudioModal.tsx:74-93` подписывается на **`useCopilotStore()` без селектора** и рендерит оверлей `fixed inset-0` (:400) **без `createPortal(..., document.body)`** (ломается при любом `backdrop-filter`/`transform` предка); `ChairsideCopilotHUD.tsx:190,207,244` шлёт сырые `CustomEvent` (`dente-odontogram-update`, `dente-add-billing-item`, `dente-apply-soap-protocol`) и держит **хардкодные пресеты и кабинет** (`cabinetNumber="1"` на :376, `"Кариес 16 (пломба + анестезия)"`, `"Пульпит 26 (эндодонтия 3 канала)"` на :411-433) вместо живых клинических шаблонов по активному зубу и специализации врача!
2. **Голос НЕ сквозной (11 точек против сотен полей ввода):**
   - `useUnifiedDictation` подключён ровно в **11 файлах** (из них 5 внутри `copilot/`, плюс `Omnibar`, `VoiceDictationOverlay`, `useChairsideVisitWorkspace`, `WorkspaceTopBarCommandHub`, `useShortDictation`).
   - В повседневных полях жалоб, анамнеза, статуса, рекомендаций, заметок пациента, комментариев в расписании и кассе **нет единой кнопки микрофона внутри `<DenteInput>` / `<DenteTextarea>`**. Врачу приходится открывать Copilot или отдельную модалку стенографа, диктовать туда и копировать/применять обратно.
3. **Утечка старой схемы авторизации в голосовом хуке:**
   - В [hooks/useUnifiedDictation.ts:101,190,267](file:///C:/Clinic_MVP/dental-crm/apps/web/src/hooks/useUnifiedDictation.ts#L101) хук всё ещё считывает и передаёт `clinicalAdminSecretSession` (`adminSecret`) в `UnifiedAudioClient` вместо единого `staffToken || clinicToken` (Мандат 8bo).
4. **Нет режима «Ambient Приём» (врач в перчатках — 0 кликов по чату):**
   - [VisitView.tsx:49-61](file:///C:/Clinic_MVP/dental-crm/apps/web/src/VisitView.tsx#L49-L61) поддерживает флаг `autoMicOnAppointmentOpen`, но запускает его сырым событием `dente:open-voice-dictation`, открывая отдельное всплывающее окно, которое перекрывает одонтограмму!
   - В реальном приёме врач в стерильных перчатках разговаривает с пациентом и ассистентом («Зуб тридцать шесть, глубокий кариес по жевательно-медиальной, зондирование болезненно, анестезия артикаин один и семь, пломба композит»). Ему нужен **не чат**, а тихая **Ambient-полоса в шапке приёма** с живым осциллографом, которая в фоне заполняет черновик Wheeler + 5 полей дневника + смету, подсвечивает предложенные изменения мягким бирюзовым бордером (inline diff прямо в форме!) и позволяет подтвердить всё голосом («Дента, сохрани») или одной кнопкой `Принять изменения`.
5. **Опасность визуального конфликта FAB на мобильных (`<= 768px`):**
   - Плавающий FAB Копайлота на узком экране `390×844` конкурирует с нижними кнопками карточек и Bottom Bar; в мобильной оболочке вход в голос/ИИ должен жить **встроенным слотом в нижнем Tab Bar / шапке приёма**, а не плавающей кнопкой поверх контента.

---

### 5.2. Целевая архитектура TO-BE (Ambient Voice-First Chairside AI)

```mermaid
flowchart TB
    MIC["1 Единый Audio Pipeline<br/>useUnifiedDictation (Gemini Live → Whisper → Web Speech)<br/>строго staffToken || clinicToken"] --> MODE1["Уровень 1: Inline Voice<br/>Микрофон внутри каждого DenteInput / DenteTextarea<br/>и Ctrl+K Omnibar"]
    MIC --> MODE2["Уровень 2: Ambient Visit Bar<br/>Тихая полоса в шапке приёма (0 перекрытий):<br/>диктовка → inline-подсветка полей Дневника,<br/>зубов Wheeler MODBL и строк сметы → [Принять всё]"]
    MIC --> MODE3["Уровень 3: Единая DentaDrawer<br/>Консолидация HUD + Studio в 1 компонент<br/>(Desktop: правая шторка 420px без перекрытия одонтограммы;<br/>Mobile: ResponsiveModalSurface BottomSheet)"]
    MODE2 -->|2-phase confirm + useClinicMutation| RQ["React Query Cache + Outbox"]
    MODE3 -->|2-phase confirm + useClinicMutation| RQ
```

#### Конкретные инженерные контракты для Волны F5
1. **Единый `useClinicalAiSession` + слияние `ChairsideCopilotHUD` и `CopilotStudioModal` в один `<DentaAssistantDrawer>`:**
   - `ChairsideCopilotHUD.tsx` (480L) перестаёт быть вторым приложением со своим агентом — он превращается в компактный свёрнутый режим (Ambient Strip в шапке `VisitView` высотой `44px`) того же единого `useClinicalAiSession`, который использует `DentaAssistantDrawer` (`createPortal(..., document.body)`, 100% селекторы Zustand).
   - Все мутации ИИ (`updateToothStatus`, `applyDiaryPatch`, `addInvoiceServices`, `createAppointment`) проходят строго через единые `useClinicMutation` с автоматической инвалидацией React Query (`clinicQueryKeys.visit.*`, `clinicQueryKeys.billing.*`) — **0 сырых `CustomEvent` и 0 `loadDashboard()`**.
2. **Inline-диффы прямо в форме приёма (`AmbientFieldHighlight`):**
```ts
export interface AmbientClinicalProposal {
  readonly proposalId: string;
  readonly sourceTranscript: string;
  readonly toothUpdates: readonly { toothFdi: number; status: string; surfaces: readonly ("M"|"O"|"D"|"B"|"L")[]; confidence: number }[]; // включает 11–48 и молочный прикус 51–85; пакетное применение не затирает норму соседних зубов (8e)
  readonly diaryPatches: Partial<Record<"complaints" | "anamnesis" | "objective" | "diagnosis" | "icd10Code" | "treatment" | "recommendations", string>>;
  readonly serviceSuggestions: readonly { serviceId: string; title: string; toothFdi?: number; priceKopecks: number; quantity: number }[];
  readonly allergyWarnings: readonly string[]; // пассивная строка ⚠️, НИКОГДА не блокирует CTA
}
```
   - При наличии `AmbientClinicalProposal` поля дневника и зубы Wheeler получают мягкую пунктирную обводку `border-[var(--primary)]` с мини-чипом `✓ Принять` / `✕` прямо на поле + единой кнопкой `Принять всё (5)` в Ambient-полосе.
3. **Голосовая диктовка как свойство UI-примитива:**
   - `<DenteInput voiceContext="patient" />` и `<DenteTextarea voiceContext="visit" />` встраивают единую компактную кнопку микрофона (`w-8 h-8` desktop / `w-11 h-11` mobile) с живым индикатором уровня звука, освобождая врачей от открытия чата ради одной строки жалоб.
   - Офлайн-грация: браузерный `webkitSpeechRecognition` НЕ работает без интернета, поэтому при обрыве связи `useUnifiedDictation` переключается строго на локальный On-Demand пакет (`GigaAM v3 / sherpa-onnx / Apple Speech`, если загружен) либо пишет компактный аудио-черновик в `offline_dictation_spool` (`dente_clinic_outbox_v1`, кэш `<= 30 МБ` с автоудалением после расшифровки!) с честной спокойной строкой статуса.
   - Идемпотентность применения: кнопка `Принять всё` в `AmbientVisitBar` всегда передаёт `Idempotency-Key` UUIDv7, исключая дубль услуг в смете при двойном нажатии.

### 5.3. Защита от дурака (антипаттерны, строго запрещённые при реализации Волны F5)
- ❌ **ЗАПРЕЩЕНО** оставлять хардкодные зубы/пресеты (`Кариес 16`, `Пульпит 26`, `cabinetNumber="1"`) — пресеты генерируются из активного зуба, реального прайса клиники и специализации врача.
- ❌ **ЗАПРЕЩЕНО** передавать `adminSecret` / `clinicalAdminSecretSession` в голосовые/ИИ-клиенты — строго `staffToken || clinicToken`.
- ❌ **ЗАПРЕЩЕНО** рисовать плавающий FAB поверх нижних кнопок карточек на `<= 768px` и перекрывать одонтограмму в режиме авто-диктовки.
- ❌ **ЗАПРЕЩЕНО** авто-применять деструктивные или финансовые мутации БД в обход двухфазного подтверждения (`confirmation_required`), кроме явного режима доверия врача для черновиков дневника.


---

## РАЗДЕЛ 6. ОСЬ 6 — MOBILE APPLE HIG, TABLET CHAIRSIDE, ANDROID `.APK` (CAPACITOR V8), DESKTOP `.EXE` И ВНЕШНИЕ ПОВЕРХНОСТИ

### 6.1. Диагноз AS-IS: 6 поверхностей продукта без единого мобильного/нативного контракта

DENTE уже вырос далеко за рамки «веб-CRM для ПК». На диске реально присутствуют **6 пользовательских поверхностей**:
1. **Desktop Workstation (`1440×900` / `1920×1080`)** — браузер и Electron `.exe` (`electron/preload.cjs` — `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`: чистый `contextBridge.exposeInMainWorld("denteDesktopNative", ...)` с 40+ IPC-методами для ККТ АТОЛ/Штрих-М, TWAIN, hot-folder DICOM, LAN discovery, Vault Backup, popout-окон и desktop-хоткеев).
2. **Tablet Chairside (`768×1024` / `1024×768`, iPad / Android-планшет у кресла)** — **СЛЕПОЕ ПЯТНО!** Нет ни одного выделенного планшетного макета: на `768–1024px` мобильные `max-md:` классы отключаются, а 3-колоночный десктопный интерфейс сжимается в нечитаемую кашу, при этом врач с планшетом у кресла — один из ключевых сценариев для Wheeler, фотопротокола, подписи ИДС пациентом и 3-Tier презентации.
3. **Mobile Web & Android `.apk` (`390×844`, Capacitor v8)** — вскрыты **4 катастрофические проблемы**:
   - **КАТАСТРОФА №1 — 474.67 МБ балласта внутри `apps/web/public/` и `android/app/src/main/assets/public/`!** В каждый веб-билд и внутрь Android APK сейчас копируются **1 433 файла на 474.67 МБ**:
     - `public/radiology/` = **220.0 МБ** (тяжёлые тестовые/демо DICOM и радиологические ассеты);
     - `public/models/` = **135.86 МБ** (`models/opg/abychkov_fdi.onnx` — **124.7 МБ**, `liodon_best.onnx` — **10.11 МБ**, `sample_opg_temur.png` — `1 МБ`);
     - `public/auth-art/` = **78.5 МБ** (нежатые фоновые арты для экрана логина!);
     - `public/proofs/` = **3.18 МБ** (тестовые пруфы попали в production `public/`);
     - `dente-preview.css` (**1.53 МБ**) + собранный `assets/index-*.css` (**1.47 МБ**) + `assets/workspace-ui-labels-*.js` (**7.72 МБ**!).
     Такой APK весит ~0.5 ГБ, не проходит лимиты магазинов без сложного asset delivery и убивает память бюджетных Android-устройств врачей.
   - **КАТАСТРОФА №2 — «Призрачная» интеграция Capacitor v8:**
     - В `apps/web/src/**` найдено **0 прямых импортов `@capacitor/*`** — вся прослойка `apps/web/src/native/mobile/*` (14 файлов) вызывает `window.Capacitor?.Plugins?.Camera` / `App` вслепую.
     - Файл `android/capacitor.settings.gradle` состоит из одной заглушки `// Auto-synced Capacitor Android settings stub` (`capacitor.build.gradle` вообще отсутствует), а в `apps/web/package.json` установлены только `@capacitor/camera`, `filesystem`, `network`, `preferences` — критически нужных `@capacitor/app` (hardware Back), `@capacitor/haptics`, `@capacitor/status-bar`, `@capacitor/keyboard`, `@capacitor/splash-screen` **нет в зависимостях**!
   - **КАТАСТРОФА №3 — Аппаратная кнопка «Назад» Android не подключена ни к одной модалке:**
     - [native/mobile/modalBackStack.ts:1-156](file:///C:/Clinic_MVP/dental-crm/apps/web/src/native/mobile/modalBackStack.ts#L1-L156) написан отлично (`LIFO`, `backButton`, `ionBackButton`, `Escape`), **НО `pushModalBackHandler` импортируется ровно в 0 модалках из 163**! На реальном Android нажатие жеста «Назад» в открытой карточке пациента или кассе мгновенно сворачивает/закрывает приложение.
     - Аналогично `captureMobileCameraPhoto` ([native/mobile/cameraScannerBridge.ts:20-96](file:///C:/Clinic_MVP/dental-crm/apps/web/src/native/mobile/cameraScannerBridge.ts#L20-L96)) подключён только в `omniPlatform/unifiedAdapterClass.ts`, минуя фотопротокол и вложения карты пациента.
   - **КАТАСТРОФА №4 — Небезопасная и устаревшая конфигурация Android/Capacitor:**
     - В [capacitor.config.ts:42,47,52](file:///C:/Clinic_MVP/dental-crm/capacitor.config.ts#L42) и [AndroidManifest.xml:45](file:///C:/Clinic_MVP/dental-crm/android/app/src/main/AndroidManifest.xml#L45) глобально включены `cleartext: true`, `allowMixedContent: true`, `android:usesCleartextTraffic="true"` (без разграничения LAN `192.168.*`/`10.*` vs публичный HTTPS через `network_security_config.xml`) и зашит старый синий Slate `#0f172a` для SplashScreen/StatusBar.
   - **Неравномерность Apple HIG в `apps/web`:** лишь 3 экрана по-настоящему перестроены под мобильный HIG (`ScheduleMobileAgendaView`, `TreatmentPipeline` 3-Tier Segmented, `MobilePatientsGroupedList`), в то время как большинство студий (Документы, Склад, ЗТЛ, Настройки, Касса, Аналитика, ЗП) на `390×844` продолжают сжимать десктопные сетки, а `MobileBottomSheet.tsx` подключён лишь в 15 файлах без портала.
4. **Внешние порталы пациента и Telegram Mini App (`components/portal/` — 193 файла, `components/booking/` — 35+ файлов):**
   - [router/TopLevelSurfaceRouters.tsx:102-131](file:///C:/Clinic_MVP/dental-crm/apps/web/src/router/TopLevelSurfaceRouters.tsx#L102-L131) — **`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`**: идеальная изоляция 9 публичных контуров (`booking`, `cabinet`, `kiosk`, `tgapp`, `budget`, `consent-sign`, `warranty`, `lab-order`, `photo-upload`) и 4 вспомогательных экранов (`cbct`, `ceph`, `presentation`, `lounge`) без загрузки тяжёлого `AppShell` и `useAppLogic`!
   - **НО найдены 3 системных недочёта:** (а) публичные поверхности всё ещё грузят глобальные 98 CSS-файлов из `main.tsx:17-46` (раздутый First Paint для пациента с 4G!); (б) `patientCabinet` (120 файлов!) и `telegramMiniApp` (32 файла) используют разрозненные локальные стили (`pc-*`, `tg-*`) вместо общих токенов/примитивов `components/ui/`; (в) в [TelegramMiniAppView.tsx:97](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/telegramMiniApp/TelegramMiniAppView.tsx#L97) захардкожен чужой/дефолтный бот `https://t.me/DenteClinicBot` вместо `organizationSettings.telegramBotUsername`, а [PublicBudgetSignPage.tsx](file:///C:/Clinic_MVP/dental-crm/apps/web/src/pages/public/PublicBudgetSignPage.tsx) разросся до 807 строк.
5. **Kiosk Self-Checkin, Reception Lounge Signage и 2-й монитор (`AuxDisplayPopoutRouter`):**
   - Базовый роутинг чист ([TopLevelSurfaceRouters.tsx:70-94,146-175](file:///C:/Clinic_MVP/dental-crm/apps/web/src/router/TopLevelSurfaceRouters.tsx#L70-L94)), но нет единого протокола двусторонней синхронизации `BroadcastChannel` / `window.denteDesktopNative` между основным окном врача и 2-м монитором пациента (выбор тарифа в 3-Tier или зуба на Wheeler должен мгновенно отражаться на экране пациента без ручного переоткрытия).

---

### 6.2. Целевая архитектура TO-BE (True Multi-Surface & Production Android/Tablet/Desktop)

1. **Диета `apps/web/public/` и Android APK (`474.67 МБ → < 15 МБ`):**
   - **НЕМЕДЛЕННО вынести из `apps/web/public/`:**
     - `public/radiology/` (220 МБ) → на объектное хранилище/локальный data-каталог сервера (никогда в static frontend bundle!).
     - `public/models/` (`135.86 МБ` устаревшие ONNX-веса `abychkov_fdi.onnx` / `liodon_best.onnx`) → **`git rm` полностью!** Разметка дуги КЛКТ/ОПТГ работает строго аналитически (`0` ML), а клинический разбор идёт через `OpgMultimodalBatchV1` на `Sealed AI Gateway Relay`. Локальный офлайн-STT (`sherpa-onnx` / `GigaAM v3`) скачивается строго **On-Demand по модели Telegram** в пользовательский кэш, а базовая сборка `.apk` остаётся `~8.8–15 МБ`!
     - `public/auth-art/` (78.5 МБ) → сжать 2–3 ключевых иллюстрации в `AVIF`/`WebP` (`< 300 KB` суммарно!), удалить 78 МБ несжатых дублей.
     - `public/proofs/` (3.18 МБ) и `dente-preview.css` (1.53 МБ) → `git rm` из `public/`.
   - **Результат:** APK сжимается в **30+ раз** (`474 МБ → ~12–15 МБ`), ускоряя сборку, обновление и установку на любой смартфон/планшет.

2. **Production-grade Capacitor v8 Android Shell:**
   - Установить и синхронизировать через `npx cap sync android` полный набор плагинов: `@capacitor/app`, `@capacitor/haptics`, `@capacitor/status-bar`, `@capacitor/keyboard`, `@capacitor/splash-screen`, `@capacitor/camera`, `@capacitor/network`, `@capacitor/filesystem`, `@capacitor/preferences`.
   - Заменить слепые вызовы `window.Capacitor?.Plugins?.X` на типизированные адаптеры с динамическим импортом `@capacitor/*` (чтобы веб-сборка не тянула лишнее, а Android вызывал реальный нативный слой).
   - **Единый Hardware Back Stack:** встроить `pushModalBackHandler` прямо внутрь `<ResponsiveModalSurface>` и `<ModalOrchestrator>` — **автоматическое покрытие 100% модалок и шторок** на Android без ручной обвязки в каждом экране!
   - **Безопасность Android Network:** заменить глобальный `android:usesCleartextTraffic="true"` на `android/app/src/main/res/xml/network_security_config.xml` (разрешить HTTP только для `localhost`, `127.0.0.1` и локальных LAN-подсетей клиники, требуя HTTPS для облака); выровнять `SplashScreen` и `StatusBar` под канонические цвета изумрудно-графитовой темы (`#0b1110` dark / `#ffffff` light).
   - **Нативная камера фотопротокола:** подключить `captureAndAttachPatientPhoto` напрямую в `ClinicalPhotoProtocolModal` и `PatientAttachmentsPanel` (съёмка с телефона/планшета врача → сжатие WebP → мгновенная привязка к зубу и отправка в Outbox).

3. **3-уровневая адаптивная матрица (Phone + Tablet Chairside + Desktop):**
   - **Phone (`< 768px`):** строго Apple HIG — Bottom Tab Bar (4 главных слота + центральный Voice/ИИ), `<ResponsiveModalSurface>` снизу (`BottomSheet`), `<DenteVirtualTable>` автоматически переключается в `GroupedListCards`, 0px x-scroll, `>= 44×44px`. В `<meta viewport ... interactive-widget=resizes-content>` + слушателях `@capacitor/keyboard` (`keyboardWillShow`) при открытии экранной клавиатуры скрывается `.mobile-tab-bar` и прокручивается сфокусированный `<input>`, чтобы клавиатура никогда не накрывала sticky CTA!
   - **Tablet Chairside (`768px – 1180px`, новый первый класс!):** 2-панельный Split-View (убран узкий десктопный сайдбар → иконочный Rail `56px` или нижняя док-панель; в приёме — Wheeler 2.5D сверху/слева + Дневник/Смета справа; увеличенные тач-цели `44px` на кнопках одонтограммы; **режим «Передать планшет пациенту»** с PIN-блокировкой выхода для подписи ИДС, анкеты здоровья и выбора тарифа 3-Tier).
   - **Desktop (`>= 1180px`) & Electron `.exe`:** плотная рабочая станция (`h-9` контролы, хоткеи, синхронизация со 2-м монитором пациента через `BroadcastChannel("dente-patient-display")` + `denteDesktopNative`).

4. **Изолированный лёгкий бандл для публичных порталов (4G Ready < 120 KB):**
   - Вынести CSS-импорт `styles/index.css` так, чтобы `PublicSurfaceRouter` грузил только `@layer tokens + components + utilities` (`< 25 KB` CSS, 0 стилей админки/КТ/СанПиН).
   - Синхронизировать `TelegramMiniAppView` с `Telegram.WebApp.themeParams`, `BackButton`, `MainButton` и реальным `telegramBotUsername` из настроек клиники (убрать хардкод `DenteClinicBot`).

### 6.3. Защита от дурака (антипаттерны, строго запрещённые при реализации Волны F6)
- ❌ **ЗАПРЕЩЕНО** класть в `apps/web/public/` тестовые скриншоты, DICOM-файлы, ONNX-модели или несжатые фоны > 200 КБ.
- ❌ **ЗАПРЕЩЕНО** обращаться к `window.Capacitor.Plugins.*` без реальной зависимости в `package.json` и верифицированного `npx cap sync android`.
- ❌ **ЗАПРЕЩЕНО** оставлять глобальный `cleartext: true` / `allowMixedContent: true` для внешних доменов в production Android Manifest.
- ❌ **ЗАПРЕЩЕНО** зашивать имена ботов (`DenteClinicBot`), названия клиник или URL в публичные порталы.


---

## РАЗДЕЛ 7. ОСЬ 7 — ИНЖЕНЕРНАЯ ГИГИЕНА ФРОНТЕНДА: АНТИ-МОНОЛИТНОСТЬ, E2E-КРИТИЧЕСКИЕ ПУТИ И ВИЗУАЛЬНЫЕ РЕГРЕССИИ БЕЗ РУЧНОГО АДА

### 7.1. Диагноз AS-IS: энтропия масштаба (`11 006` файлов фронта + `1 047` ручных скриптов съёмки + `1.63 ГБ` пруфов)

Фронтенд DENTE перешагнул критический порог сложности: при **980 966 строках** прод-кода и **1 585** тест-файлах в `apps/web/src` любое неосторожное расширение без структурной гигиены будет экспоненциально тормозить и людей, и агентный рой.

#### 7.1.1. Таксономическая анархия и корневая свалка `apps/web/src/`
- **92 файла свалены прямо в корень `apps/web/src/`**, из них **36 файлов `ctPlanning*.ts/tsx`** — целый домен планирования имплантации на КТ разбросан в корне вместо `components/radiology/ct-planning/`! Именно эта свалка породила 50+ ручных правил `manualChunks` в `vite.config.ts` (497L).
- **87 доменных папок в `apps/web/src/components/`** с экстремальным перекосом:
  - Гиганты: `radiology` (701 файл / 92К строк), `settings` (652 / 70К), `schedule` (626 / 56К), `odontogram` (610 / 51К), `visit` (537 / 54К), `documents` (433 / 32К), `patients` (423 / 33К), `treatment-plans` (423 / 26К), `sanpin` (373 / 26К — бэк-офисный журнал стерилизации весит почти столько же, сколько вся картотека пациентов!).
  - Осколки-сироты (1–5 файлов): `chairside` (1), `desktop` (2), `knowledge` (2), `layout` (2), `modals` (0 prod, 2 теста), `presence` (1), `guidance` (3), `tutorial` (4), `mobile` (4), `notifications` (3), `sync` (4), `theme` (4).
  - **11 доменных папок имеют 0 юнит-тестов** (`chairside`, `crm`, `desktop`, `guidance`, `headerModules`, `help`, `knowledge`, `layout`, `mobile`, `payments`, `tutorial`).
- **283 прод-файла > 450 строк** (`81` > 600L, `15` > 800L) и **2 903 строки > 240 символов** (вне SVG-путей). Главные оставшиеся монолиты и «тяжёлые статические базы данных в TS»:
  - `components/orthodontics/cephalometric/cephalometricEngine.ts` (967L)
  - `components/consents/consentTemplates.ts` (923L) и `consentCatalogData.ts` (894L)
  - `components/treatment-plans/studioModules/useStudioPlanLifecycle.ts` (920L)
  - `components/odontogram/odontogramLiveInvoiceCalculations.ts` (904L)
  - `components/warranty/warrantyPresets.ts` (878L)
  - `components/lab/DentalLabStudioModal.tsx` (860L)
  - `components/appLayout/WorkspaceStudioOverlayHost.tsx` (850L)
  - `components/documents/hooks/useDocumentStudioSignAndIssue.ts` (847L)
  - `pages/public/PublicBudgetSignPage.tsx` (807L)
  - `helpers/storageHelpers.ts` (802L)
- **`packages/shared/src/` (1 379 TS-файлов):** граница между «лёгкими API-контрактами/Zod-схемами» и «тяжёлыми справочниками/протоколами/UI-текстами» размыта (`clinical`: 150 файлов, `radiology`: 95, `documents`: 94, `sanpin`: 62). Вместе с реэкспортами из `workspaceUiLabels.ts` (695L) это породило катастрофический чанк **`workspace-ui-labels-*.js = 7 903.1 KB` (7.9 МБ!)** в реальном production-билде!

#### 7.1.2. Апокалипсис ручной съёмки скриншотов: `1 047` одноразовых скриптов и `1.63 ГБ` PNG в git
- В `scripts/` скопилось **1 713 файлов**, из них **1 047 одноразовых скриптов съёмки** (`capture_*`, `take_*`, `recapture_*`, `snap_*`) и **123** `smoke-*` скрипта (включая `smoke-*-source.mjs` — запрещённые 6Г source-grep проверки!).
- В `docs/proofs/` хранится **8 306 файлов на 1 636.3 МБ (1.63 ГБ!)** — каждый новый агент писал свой `capture_<feature>_4state_proofs.cjs` и докладывал очередные 20 МБ PNG.
- При этом `scripts/check-ui-xray.mjs` (368L), `scripts/check-ui-purity.mjs` (210L), `scripts/check-button-styles.mjs` (301L) и скилл `visual-audit-pipeline` — **`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, РАЗВИВАТЬ БЕЗ СНОСА]`**, но они ещё не объединены в единый декларативный Visual Regression Runner!

#### 7.1.3. E2E-покрытие: 25 спеков только под Desktop Light + дубли в корневом `tests/e2e/`
- В [apps/web/playwright.config.ts:34-51](file:///C:/Clinic_MVP/dental-crm/apps/web/playwright.config.ts#L34-L51) определён **только 1 проект — `Desktop Chrome` (Light)**! Нет проектов `desktop-1440-dark`, `mobile-390-light`, `mobile-390-dark`, `tablet-1024-light`.
- В корневом `tests/e2e/` лежат **3 прямых файла-дубля** уже существующих в `apps/web/tests/e2e/` (`family-balance-and-split-payment.spec.ts`, `multi-service-visit-lifecycle.spec.ts`, `pediatric-and-orthodontic-flow.spec.ts`).
- Из `sanitary-baseline.json` (версия 2) по монорепо всё ещё не выжжен крупный пласт нечестных тестов и небезопасных кастов: `6 411` `type-assertion`, `977` `non-null-assertion`, `592` `record-cast`, `867` тихих `catch`, `299` `test-phantom-no-sut`, `213` `test-source-grep`, `206` `test-weak-only`, `26` `test-size-assertion`.

---

### 7.2. Целевая архитектура TO-BE (Industrial Frontend Engineering Hygiene)

1. **Единая модульная карта `apps/web/src/` (12 доменов вместо 87 папок и 92 корневых файлов):**
   - `src/app/` — `main.tsx`, `AppShell.tsx`, `router/`, `ModalOrchestrator.tsx`, `HotkeyScopeRegistry.ts`.
   - `src/components/ui/` — 15 канонических примитивов Design System 1.0.
   - `src/lib/` — `query/`, `api/`, `offline/`, `hardware/`, `voice/`, `clinicCapabilities.ts`.
   - `src/features/` — строго 12 верхнеуровневых продуктовых доменов (`schedule`, `visit-chairside` [+ `odontogram`], `patients`, `treatment-plans`, `billing-finance` [+ `payroll`], `documents`, `radiology` [+ перенос 36 корневых `ctPlanning*.ts`!], `copilot-ai`, `backoffice` [`inventory`, `lab`, `sanpin`, `analytics`], `settings-onboarding`, `portals-public`, `native-bridges`).
   - В `packages/shared/`: строгое разделение суб-экспортов (`@dental/shared/contracts`, `@dental/shared/money`, `@dental/shared/clinical-catalogs`) с `"sideEffects": false` и запретом тянуть гигантские словари в базовый `@dental/shared` barrel!

2. **Единый декларативный Visual Regression & 4-State X-Ray Harness по ВСЕМ экранам (снос 1 047 скриптов!):**
   - **Единый SSOT-реестр** `.agents/skills/visual-audit-pipeline/scripts/screen-targets.mjs` (`SCREEN_TARGETS` — **ВСЕ ~70 целей**: 21 `views`, 34 `overlays`/студии, 7 `modals`, 4 `portals`, 4 `empty`-стейта; при глобальном раунде аудита прогоняются ВСЕ, а при точечной проверке фиксера — только затронутые им ID из этого реестра, но с той же 9-осевой Red-Team критикой!) + **единый раннер** `scripts/check-ui-xray.mjs` / `scripts/visual-harness.mjs`:
     ```bash
     npm run check:ui-xray                # прогон по ВСЕМ рабочим экранам, студиям, модалками и порталам
     npm run check:ui-xray -- --all       # включая Day-0 empty states
     ```
   - Автоматически снимает 4 состояния (`1440×900 Light/Dark` + `390×844 Light/Dark` + опционально `1024×768 Tablet`), проверяет 0px `overflow-x`, 0 обрезанных текстов `...` / вылетов кнопок за границы карточек, 0 наложений текста и `typographyBloat`/`styleBloat`, `<= 1` залитый Primary CTA, WCAG контраст, отсутствие `console.error` / `5xx`, и сравнивает pixel-diff (`<= 0.5%` или обновление baseline при осознанном UI-изменении).
   - Снос **1 047** устаревших разовых `scripts/capture_*` и `scripts/take_*` и периодическая очистка/архивация устаревших PNG-артефактов закрытых волн за пределы `git` (в репо остаются только эталонные/текущие скриншоты актуальной ветки `< 30 МБ`).

3. **Золотой набор из 10 неприкосновенных E2E Critical Clinical Journeys (Playwright 4-Project Matrix):**
   В `apps/web/playwright.config.ts` добавляются 4 проекта (`desktop-light`, `desktop-dark`, `mobile-light`, `mobile-dark`) и 10 живых end-to-end тестов против реального PG18 (`127.0.0.1:5432`, 0 моков, `<= 30s` каждый):
   1. `01-solo-onboarding-to-first-visit.spec.ts` — новый соло-врач проходит онбординг `ClinicLaunchWizard` < 60 сек → записывает первого пациента → начинает приём.
   2. `02-schedule-booking-and-waitlist.spec.ts` — запись через `Ctrl+K` / сетку, перенос, конфликт слота, мобильный Agenda View.
   3. `03-chairside-wheeler-diary-autosave.spec.ts` — батч-выбор 3 зубов на Wheeler 2.5D, заполнение дневника (Норма + правка), F5 → 100% сохранность черновика без утечки на другого пациента.
   4. `04-treatment-plan-3tier-to-visit.spec.ts` — создание 3-Tier плана из Wheeler, сравнение тарифов на мобильном Segmented, передача этапа в приём.
   5. `05-cashbox-split-refund-and-shift.spec.ts` — завершение приёма → сплит-оплата (СБП + депозит) → возврат безнала мимо ящика `main` → закрытие смены.
   6. `06-patient-card-docs-and-tax.spec.ts` — плоский стек карточки, пакет первичных документов, справка ИФНС (проверка `money` в копейках).
   7. `07-offline-outbox-and-409-conflict.spec.ts` — разрыв сети (`context.setOffline(true)`), правка дневника и формулы, восстановление сети, дренаж единой очереди, разрешение 409-конфликта в `ConflictResolutionSheet`.
   8. `08-ambient-voice-and-copilot-confirm.spec.ts` — голосовой/текстовый ввод в `DentaAssistantDrawer`, 2-фазное подтверждение мутации зуба, проверка мгновенной гидратации без `F5`.
   9. `09-rbac-and-solo-isolation.spec.ts` — проверка всех 7 точек изоляции `solo_doctor` (0 лидов/ЗП/ИНН физлиц/ассистентов) и запрета `analytics.pnl` для администратора.
   10. `10-public-portals-and-second-display.spec.ts` — онлайн-запись, подпись сметы по токену, Telegram Mini App, табло ожидания.

### 7.3. Защита от дурака (антипаттерны, строго запрещённые при реализации Волны F7)
- ❌ **ЗАПРЕЩЕНО** создавать новые разовые скрипты `scripts/capture_*` или `scripts/take_*` — только добавлять экран в канонический `screen-targets.mjs` (`SCREEN_TARGETS`)!
- ❌ **ЗАПРЕЩЕНО** ограничивать X-Ray / визуальный аудит / перенос на `components/ui/` только 5 или 25 экранами — проверяются и переводятся ВСЕ рабочие разделы, студии, модалки, порталы и empty-стейты!
- ❌ **ЗАПРЕЩЕНО** форматировать слоты/даты приёмов через браузерный `toISOString().slice(0, 10)` (UTC-сдвиг) — только в `clinicTimezone` клиники; при размонтировании обязательно освобождать `URL.revokeObjectURL`, `AbortController`, `EventSource`, observers и таймеры.
- ❌ **ЗАПРЕЩЕНО** коммитить десятки мегабайт временных PNG-пруфов в `docs/proofs/` или `apps/web/public/`.
- ❌ **ЗАПРЕЩЕНО** писать source-grep тесты (`readFileSync`), `phantom` или `typeof`-пустышки при добивке `sanitary-baseline.json`.
- ❌ **ЗАПРЕЩЕНО** класть доменные файлы напрямую в корень `apps/web/src/`.

---

## РАЗДЕЛ 8. ОСЬ 8 — DATA VISUALIZATION, ГРАФИКИ И АНАЛИТИЧЕСКИЕ ДАШБОРДЫ (DENTE CHART SYSTEM 1.0)

### 8.1. Диагноз AS-IS: фантомный `recharts` и «0 настоящих графиков» на 981К строк фронтенда

Прямой инструментальный рентген всех аналитических, маркетинговых, зарплатных и сменных экранов вскрыл главный визуальный пробел продукта — **сегодня DENTE выглядит на демо как скучная бухгалтерская таблица, а не как дашборд уровня Stripe / Linear / Apple Health**:

1. **ШОК-ФАКТ №1 — В системе физически `0` настоящих графиков при «призрачном» `recharts`:**
   - В корневом [package.json:204](file:///C:/Clinic_MVP/dental-crm/package.json#L204) установлена библиотека `"recharts": "^3.10.1"` (при этом в [apps/web/package.json:15-44](file:///C:/Clinic_MVP/dental-crm/apps/web/package.json#L15-L44) она вообще отсутствует — phantom dependency!). В [apps/web/vite.config.ts:391](file:///C:/Clinic_MVP/dental-crm/apps/web/vite.config.ts#L391) под неё прописан `manualChunks`, а в [workspacePreloadModules/viewPreloadersMap.ts:26](file:///C:/Clinic_MVP/dental-crm/apps/web/src/workspacePreloadModules/viewPreloadersMap.ts#L26) висит комментарий «Аналитика — самый тяжёлый экран приложения (recharts)».
   - **Реальность (`git grep -n "recharts" -- apps/ packages/`):** ровно **0 импортов `recharts`** во всём монорепозитории!
   - **Реальность (`git grep -n "<svg"` по всем папкам `analytics`, `marketing`, `payroll`, `finance`, `shift`, `pages/analyticsDashboard`, `pages/marketingDashboardModules`):** ровно **0 `<svg>` графиков**! Нет ни одного линейного/area-графика динамики выручки, ни одного спарклайна, ни одного доната/стекированного бара, ни одной теплокарты загрузки кресел, ни одного P&L Waterfall!
2. **ШОК-ФАКТ №2 — Вкладка «Графики» и секция `*Charts*` вообще не содержат графиков:**
   - Вкладка [AnalyticsHeaderBar.tsx:146](file:///C:/Clinic_MVP/dental-crm/apps/web/src/pages/analyticsDashboard/AnalyticsHeaderBar.tsx#L146) носит название **`Графики`**, но в [AnalyticsSubDashboards.tsx:40](file:///C:/Clinic_MVP/dental-crm/apps/web/src/pages/analyticsDashboard/AnalyticsSubDashboards.tsx#L40) открывает `ExecutiveDashboard` с `initialTab="chairs"` — **HTML-таблицу [ChairOccupancyReport.tsx:324-406](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/analytics/ChairOccupancyReport.tsx#L324-L406) с простыми `div`-полосками `h-2` (:395-400)!**
   - Компонент [ExecutiveAnalyticsChartsSection.tsx:1-215](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/analytics/studio/ExecutiveAnalyticsChartsSection.tsx#L1-L215) рисует 4 текстовые строки способов оплаты, сетку `grid-cols-2` с суммами и список врачей — **0 визуализации**.
   - Компонент [MarketingFunnelStagesChart.tsx:40-55](file:///C:/Clinic_MVP/dental-crm/apps/web/src/pages/marketingDashboardModules/MarketingFunnelStagesChart.tsx#L40-L55) — это просто 5 плоских текстовых строк с номером шага и цифрой справа, без пропорциональной геометрии воронки и показателя отвала между этапами!
   - Компонент [ExecutiveFinancialSummary.tsx:257-357](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/analytics/ExecutiveFinancialSummary.tsx#L257-L357) показывает 4 одинаковые монохромные полоски `h-1.5` (`bg-[var(--primary)]`) без временной динамики выручки по дням/неделям, без сравнения с прошлым периодом (`+12.4% vs прошлый месяц`) и без план-факта.
3. **Потерянные данные с бэкенда и «сиротская» аналитика:**
   - В [pages/analyticsDoctorMetricTypes.ts:215-250](file:///C:/Clinic_MVP/dental-crm/apps/web/src/pages/analyticsDoctorMetricTypes.ts#L215-L250) и [pages/analyticsDoctorPayloadParser.ts:151-270](file:///C:/Clinic_MVP/dental-crm/apps/web/src/pages/analyticsDoctorPayloadParser.ts#L151-L270) уже типизирована и парсится теплокарта неявок `NoShowHeatmapData` (`cells`), но **она не отрендерена ни на одном экране**.
   - В [pages/analyticsStyles/analyticsRevenueCharts.css:32-35](file:///C:/Clinic_MVP/dental-crm/apps/web/src/pages/analyticsStyles/analyticsRevenueCharts.css#L32-L35) до сих пор лежат мёртвые классы `.analytics-chart-container` (`height: 240px`) от никогда не смонтированных графиков.
4. **Нарушения UI-чистоты, дубликаты дашбордов и «бухгалтерский колхоз»:**
   - **Двойная навигация и клоны экранов:** одновременно существуют 2 пульта руководителя (`ExecutiveDashboard` на странице + `ExecutiveAnalyticsStudioModal` в модалке в [AnalyticsDashboardView.tsx:135-151](file:///C:/Clinic_MVP/dental-crm/apps/web/src/pages/analyticsDashboard/AnalyticsDashboardView.tsx#L135-L151)) и 2 дашборда маркетинга (`MarketingAttributionDashboard` внутри вкладки + `MarketingDashboardView` в самописной `fixed inset-0 z-50` модалке в [AnalyticsSubDashboards.tsx:136-163](file:///C:/Clinic_MVP/dental-crm/apps/web/src/pages/analyticsDashboard/AnalyticsSubDashboards.tsx#L136-L163) и ещё раз внутри [MarketingRomiTable.tsx:105-130](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/marketing/MarketingRomiTable.tsx#L105-L130)).
   - **Конкуренция Primary CTA и дубли селектора периода:** период выбирается дважды — в `AnalyticsHeaderBar` и повторно внутри `ExecutiveFinancialSummary.tsx:166-179`, `ChairOccupancyReport.tsx:223-236` и `DoctorPayrollReport.tsx:248`, причём в `ExecutiveFinancialSummary:173` и `ChairOccupancyReport:230` активный фильтр периода залит **`bg-[var(--primary)] text-white`**, превращая переключатель в конкурента главной кнопки действия!
   - **Грязный P&L:** [PnlRevenueSection.tsx:15,37-48,52,85,98](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/finance/pnl/dashboardModules/PnlRevenueSection.tsx#L15-L103) нарушает сразу 5 канонов: капслок (`ИТОГО ВЫРУЧКА`, `ИТОГО ПО КАССАМ`), сырые `text-blue-600` / `text-slate-800` / `text-slate-400`, утечка машинного энума `{box.boxType}` в UI, legacy `*Rub` поля (`.revenueRub`, `.directCostsRub`, `.marginRub`) и 0 графической визуализации структуры доходов/расходов.
   - **Личный экран заработка врача без графиков:** [DoctorShiftEarningsCard.tsx:1-233](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/shift/cashSection/DoctorShiftEarningsCard.tsx#L1-L233) написан на 180 строках inline `style={{ ... }}` с legacy `totalRevenueRub`/`estimatedDoctorPayoutRub`, а [components/doctor/pieceRateWallet/useDoctorWalletLogic.ts:36-73](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/doctor/pieceRateWallet/useDoctorWalletLogic.ts#L36-L73) умеет запрашивать только 1 день (`today`/`yesterday`/`custom`), без динамики заработка врача за неделю/месяц, тренда среднего чека и возвращаемости.

---

### 8.2. Целевая архитектура TO-BE: DENTE Data Visualization System 1.0 (уровень Stripe / Linear / Apple Health)

#### 8.2.1. Архитектурный выбор библиотеки с учётом 4 ГБ ОЗУ и бюджета бандла
Для клиник на слабом железе (`4 ГБ ОЗУ`, Celeron) и строгих лимитов бандла (Ось 3) вводится **двухъярусная стратегия рендеринга графиков** (строго в отдельном lazy-чанке `chunk-analytics-charts`, **0 байт в initial bundle**):
1. **Ярус 1 — Нулевой оверхед (чистый векторный SVG `< 4 КБ` в `components/ui/charts/`):**
   - `<DenteSparkline>` (мини-график тренда в карточках KPI смены/финансов, 0 зависимостей, плавная cubic-bezier кривая + мягкая area-подложка, 60 FPS даже на `potato`-железе).
   - `<DenteProportionBar>` (сегментированная горизонтальная полоса с радиусами и hover-подсветкой сегментов — для разбивки `Нал / Карта / СБП / Депозит` и «Онлайн vs Ресепшен»).
   - `<DenteFunnelChart>` (настоящая горизонтальная/ступенчатая воронка с пропорциональными полосами, конверсией между соседними шагами `→ 68%`, отвалом и суммами в `BIGINT` копейках).
   - `<DenteHeatmapGrid>` (матрица `7 дней × 12 часов` на CSS Grid + тональная шкала из 5 ступеней `--chart-heat-0..4` + portal-тултип — для загрузки кресел и часов пик / неявок).
2. **Ярус 2 — Сложные координатные графики (перенос `recharts` в `apps/web/package.json` строго через lazy-чанк `chunk-analytics-charts`):**
   - Используется уже утверждённый в репозитории `recharts` (`^3.10.1`, React 19 native, декларативный SVG — чёткий на Retina и при `@media print`, в отличие от размытого Canvas). Переносится из корневого `package.json` в `apps/web/package.json` (убирая phantom dependency) и импортируется **исключительно** через `React.lazy` внутри обёрток `<DenteAreaChart>`, `<DenteBarChart>`, `<DenteComposedPnlChart>`, `<DenteDonutChart>`.
   - **Умная деградация на `.low-spec-mode` / `prefers-reduced-motion`:** во всех Recharts-компонентах глобально прокидывается `isAnimationActive={!isLowSpec && !prefersReducedMotion}` (мгновенный рендер за 1 кадр без JS-анимации SVG-путей на Celeron!).

#### 8.2.2. Каноническая палитра данных (Light & Dark Mode — 0 цыганского светофора!)
В [styles/layers/01-tokens.css](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/layers/01-tokens.css) (Ось 2) вводится строгая, математически сбалансированная **5-ступенчатая палитра данных** с контрастом >= 4.5:1 и спокойной клинической эстетикой (основа — фирменный Noble Teal, дополненный приглушёнными архитектурными оттенками):

| Токен серии данных | Light Mode (`#ffffff` card) | Dark Mode (`#111918` card) | Семантическая роль в клинике |
|---|---|---|---|
| `--chart-series-1` | `#0d9488` (Noble Teal) | `#2dd4bf` *(только линии/столбцы графиков, НИКОГДА фон кнопок!)* | Главная метрика: Факт выручки / Карты / Основной поток |
| `--chart-series-2` | `#2563eb` (Clinical Cobalt) | `#60a5fa` (Soft Sky) | Сравнение / СБП QR / Терапия / Врач у кресла |
| `--chart-series-3` | `#6366f1` (Muted Indigo) | `#818cf8` (Soft Indigo) | План / Ортопедия и хирургия / Депозиты |
| `--chart-series-4` | `#d97706` (Warm Amber) | `#fbbf24` (Soft Amber) | Осторожность / Резерв кресел / Ожидают решения |
| `--chart-series-5` | `#64748b` (Neutral Slate) | `#94a3b8` (Cool Silver) | Прошлый период (пунктир) / Наличные / Прочее |
| `--chart-positive` | `#059669` | `#34d399` | Рост `+14.2%`, прибыль, выполнение нормы |
| `--chart-negative` | `#e11d48` | `#fb7185` | Снижение `-6.1%`, прямые затраты, неявки, просрочка |
| `--chart-grid` | `rgba(15, 23, 22, 0.06)` | `rgba(255, 255, 255, 0.07)` | Горизонтальная пунктирная сетка (`strokeDasharray="3 3"`); вертикальных линий `0`! |
| `--chart-axis` | `#64748b` (`11px tabular-nums`) | `#8ca09c` (`11px tabular-nums`) | Подписи осей без рамки оси (`axisLine={false}`, `tickLine={false}`) |
| `--chart-area-top` / `bottom` | `rgba(13,148,136,0.18)` → `0.00` | `rgba(45,212,191,0.20)` → `0.00` | Мягкий полупрозрачный area-градиент **внутри SVG-графика** (разрешён для DataViz, запрещён на кнопках!) |
| `--chart-heat-0..4` | `#f1f5f4` → `#ccfbf1` → `#5eead4` → `#14b8a6` → `#0f766e` | `#16211f` → `#133834` → `#115e59` → `#0d9488` → `#2dd4bf` | 5 уровней интенсивности теплокарты кресел (0% / <40% / 40–65% / 65–85% норма / >85% перегруз `#d97706`/`#e11d48`) |

> **Обязательное правило SVG `#id` (Мандат 8ar):** каждый `<linearGradient>` внутри графиков обязан использовать уникальный `const chartUid = useId().replace(/:/g, "")` (`id={`${chartUid}-area-fill`}`), чтобы при 4 графиках на одной странице градиенты никогда не ломали друг друга!

#### 8.2.3. Единые примитивы и TypeScript-контракты (`apps/web/src/components/ui/charts/`)
```ts
// apps/web/src/components/ui/charts/DenteChartCard.tsx
export type ChartPeriod = "day" | "week" | "month" | "quarter" | "year";

export interface ChartDeltaBadge {
  readonly valuePct: number; // e.g. +12.4 или -3.8
  readonly comparisonLabel: string; // e.g. "к прошлому месяцу"
  /** Если true (напр. неявки или расходы), снижение окрашивается позитивно */
  readonly invertPolarity?: boolean;
}

export interface DenteChartCardProps {
  readonly title: string;
  readonly subtitle?: string;
  /** Главный KPI в заголовке карточки — строго BIGINT/копейки или форматированная метрика в tabular-nums */
  readonly primaryMetricKopecks?: number | bigint | null;
  readonly primaryMetricFormatted?: string;
  readonly delta?: ChartDeltaBadge | null;
  readonly period?: ChartPeriod;
  readonly onPeriodChange?: (period: ChartPeriod) => void; // локальный Segmented Control, НЕ залитый Primary!
  readonly legend?: readonly { readonly key: string; readonly label: string; readonly colorVar: string }[];
  readonly loading?: boolean;
  readonly emptyState?: { readonly title: string; readonly description: string; readonly actionLabel?: string; readonly onAction?: () => void };
  readonly isEmpty?: boolean;
  readonly heightDesktopPx?: number; // default 260
  readonly heightMobilePx?: number; // default 200
  readonly headerRightSlot?: React.ReactNode; // например, переключатель "Рубли | Визиты"
  readonly children: React.ReactNode;
}
```
**Анатомия эталонного `<DenteChartCard>` (стиль Stripe Dashboard):**
- **Шапка (compact 2-row flex):** слева `title` (`13px font-medium text-[var(--ink-muted)]`), прямо под ним крупное число KPI (`24px font-semibold tracking-[-0.02em] font-mono tabular-nums text-[var(--ink)]`) + компактная дельта-пилюля (`+12,4%` на мягкой подложке `rgba(5,150,105,0.10)`, без ярких кислотных рамок) и серый контекст `к прошлому месяцу`. Справа — интерактивная легенда (клик по серии включает/выключает линию) или локальный компактный `<DenteSegmented size="sm">`.
- **Полотно графика:** минимум визуального шума — только 3–4 тонкие горизонтальные пунктирные линии (`--chart-grid`), Y-ось с сокращёнными суммами (`0`, `250К`, `500К`, `1М ₽`), X-ось с умным шагом дат без наложений и поворота текста под 45° (`1 ноя`, `8 ноя`, `15 ноя`, `22 ноя`), на 390px автоматически сокращается до 4–5 меток.
- **Умный `<DenteChartTooltip>`:** всплывает в `createPortal` / поверх crosshair-линии (`1px dashed var(--line-strong)`), поверхность `bg-[var(--paper-elevated)]/95 backdrop-blur-md` (на `.low-spec-mode` плотная `bg-[var(--paper-elevated)]`), тень `var(--shadow-popover)`, дата сверху, далее аккуратная 2-колоночная таблица серий с цветной точкой `8×8px` и суммами строго через `formatKopecksToRub(val)` с выравниванием вправо (`tabular-nums`).

#### 8.2.4. Полная карта 6 клинически полезных графиков DENTE (без академического мусора!)

Каждый график проходит фильтр «Будет ли владелец / врач / администратор реально смотреть на это раз в день или раз в неделю?»:

| # | Экран / Контекст | Визуализация и состав данных | Взаимодействие и бизнес-польза |
|---|---|---|---|
| **1** | **Финансовый пульт руководителя** (`ExecutiveFinancialSummary`, скрыт у админа по 8n) | **(а) Area + Line Composed Chart «Выручка и План-Факт»:** плавная кривая фактической выручки (`--chart-series-1` с мягкой area-подложкой) + пунктирная линия прошлого периода (`--chart-series-5`) + горизонтальная линия месячной цели клиники.<br>**(б) `<DenteProportionBar>` + Donut «Структура оплат»:** 1 цельная полоса долей (Карта / СБП QR / Наличные / Депозиты / Рассрочка) с точными суммами из `BIGINT` копеек и числом чеков.<br>**(в) P&L Waterfall (в `ManagerialPnlDashboardModal`):** каскад «Валовая выручка → −Материалы → −Лаборатория ЗТЛ → −ЗП врачей → −Постоянные расходы → **Чистая прибыль (EBITDA)**». | Переключение `Неделя \| Месяц \| Квартал \| Год` в одном месте (удалить дубль селекторов!). Клик по дню на графике выручки фильтрует таблицу чеков/нарядов за этот день. |
| **2** | **Загрузка кресел и часы пик** (`ChairOccupancyReport` + «Графики») | **(а) `<DenteHeatmapGrid>` «Теплокарта загрузки по дням и часам» (`Пн–Вс × 09:00–20:00`):** сразу показывает администратору «пустые дыры» (например, вторник 11:00–14:00 загрузка 28% — туда давать скидку на профгигиену или обзванивать лист ожидания!) и перегруз (>85% — риск задержек и выгорания).<br>**(б) Горизонтальный сравнительный Bar Chart по креслам** с вертикальной зелёной целевой полосой «Норма 65–85%».<br>**(в) Подключение сиротской `NoShowHeatmapData`** в переключатель режима теплокарты: `Загрузка кресел \| Неявки пациентов`. | Hover по ячейке теплокарты показывает: `Вт 11:00–12:00 · 1 из 3 кресел занято (33%) · 2 свободных окна`. Клик по свободной ячейке открывает Расписание на этот день/час. |
| **3** | **Воронка планов лечения и Куратор** (`CuratorDashboard`, `TreatmentPipeline`) | **Настоящий `<DenteFunnelChart>` из 5 пропорциональных ступеней:** `Составлено → Презентовано → Согласовано → В работе → Завершено`. В каждой ступени одновременно: количество планов, **объём в рублях (`BIGINT` копейки)**, процент от входа и **конверсия шага (`↓ 64%`)** с мягкой подсветкой узкого горлышка (где клиника теряет больше всего денег — например, между «Презентовано» и «Согласовано»). | Клик по любой ступени воронки мгновенно фильтрует список пациентов куратора снизу (единый drill-down, без отдельной модалки). |
| **4** | **Личный дашборд врача «Мой заработок и практика»** (`ShiftView` + `pieceRateWallet` + вкладка для `solo_doctor`) | **Главный крючок вовлечения врача (виден врачу и соло-доктору!):**<br>1) **Bar + Line Chart «Мой заработок за смену / 30 дней»:** столбцы чистой выработки/гонорара по дням (уже с вычетом материалов и ЗТЛ по моделям IDENT) + линия накопленного итога к цели месяца.<br>2) **3 KPI-карточки со `<DenteSparkline>`:** «Начислено сегодня» (+ дельта к среднему дню), «Средний чек» (тренд 14 смен), «Возвращаемость пациентов (Recall)» (индикатор цели `>= 70%`).<br>3) **Компактный `<DenteProportionBar>` «Мои процедуры»** (Терапия / Эндодонтия / Ортопедия / Хирургия). | Полная замена 180-строчного inline-style `DoctorShiftEarningsCard.tsx` и однодневного фильтра `useDoctorWalletLogic`. Переключатель `Сегодня \| Неделя \| Месяц`. В соло-режиме показывает личную выручку и прибыль без «чужой» ведомости штата. |
| **5** | **Маркетинг, ROMI и Возвратность (Recalls)** (единый раздел вместо 2 клонов!) | **(а) Горизонтальный Bar Chart «Выручка vs Расход и ROMI по каналам»** (Яндекс.Карты, 2ГИС, ПроДокторов, Сарафан, Сайт, Telegram) с вертикальной линией окупаемости `ROMI = 100%` и сортировкой по чистой выручке.<br>**(б) Stacked Bar «Источники записи: Онлайн vs Ресепшен»** по неделям.<br>**(в) Когортная шкала возвратности на профосмотры (`3 / 6 / 12 мес`)** с полосой цели `70%` и прямой кнопкой «Открыть список к обзвону». | Снос дублирующих модалок `MarketingDashboardView` в `AnalyticsSubDashboards.tsx:136` и `MarketingRomiTable.tsx:105` — одна цельная страница с вкладками `Каналы и ROMI \| Воронка и Лиды \| Возвратность (Recalls)`. |
| **6** | **Операционные KPI-спарклайны в Смене и Аналитике** (`ShiftView`, `ExecutiveDashboard`) | В каждую верхнюю KPI-карточку (Выручка дня, Принято пациентов, Средний чек, Свободные окна) справа от числа добавляется лёгкий `<DenteSparkline width={72} height={26} />` за последние 7 или 14 дней + дельта-пилюля. | На мобильном `390×844` KPI-карточки выстраиваются в компактную 2-колоночную сетку (или горизонтальный snap-скролл), графики переключаются в упрощённый режим с touch-crosshair (удержание пальца показывает точную сумму дня). |

#### 8.2.5. Контракт мобильной адаптации графиков (`390×844`) и Empty/Partial States
- **Mobile Touch Scrubber (`<= 768px`):** на телефоне нет hover — `<DenteChartCard>` обрабатывает `onTouchStart`/`onTouchMove` и фиксирует активную точку в **шапке карточки** (как в Apple Stocks / Тинькофф Инвестициях: ведёшь пальцем по графику, и главный KPI в шапке мгновенно меняется на `18 ноября · 142 500 ₽`, не закрывая сам график всплывающим тултипом под пальцем!).
- **Честные состояния «мало данных»:** если в новой клинике заполнено 0 или 1 день — **никаких фейковых графиков и никаких пустых осей с нулями!** Вместо графика показывается аккуратный пустой каркас-силуэт (приглушённый `opacity-20`) и 2-строчная подсказка: «График выручки появится после первых 2 оплаченных приёмов» + Secondary-кнопка `Открыть расписание`.
- **Замена всех `*Rub` в аналитике на `BIGINT` копейки:** `ExecutiveFinancialSummary`, `PnlRevenueSection`, `DoctorShiftEarningsCard`, `CuratorFunnelStageCard` и все новые чарты обязаны принимать `*Kopecks: number | bigint` и форматировать через единый `formatKopecksToRub()` из `@dental/shared` (никакого `.toLocaleString("ru-RU") + " ₽"` на float!).

### 8.3. Защита от дурака (антипаттерны, строго запрещённые при реализации Волны F9)
- ❌ **ЗАПРЕЩЕНО** использовать 3D-пироги, псевдо-объёмные цилиндры, радужные 12-цветные палитры, `bg-gradient-*` на карточках/кнопках и анимированные «прыгающие» графики на `.low-spec-mode`.
- ❌ **ЗАПРЕЩЕНО** импортировать `recharts` в корневой бандл (`App`, `AppShell`, `ShiftView`) — только через `React.lazy` в чанке `chunk-analytics-charts` (в `ShiftView` использовать нулево-зависимый `<DenteSparkline>`!).
- ❌ **ЗАПРЕЩЕНО** забывать `useId()` в `<linearGradient id=...>` внутри SVG-графиков (иначе при 2 графиках на экране второй станет прозрачным или чужого цвета!).
- ❌ **ЗАПРЕЩЕНО** красить неактивные/активные кнопки фильтра периода (`Сегодня | Неделя | Месяц`) залитым `bg-[var(--primary)] text-white` — только спокойный `<DenteSegmented>` (`bg-[var(--paper)] shadow-xs` внутри `bg-[var(--paper-soft)]`).
- ❌ **ЗАПРЕЩЕНО** подсовывать выдуманные демо-цифры выручки вне явного `isDemoShowcaseMode()` или оставлять сырые энумы (`box.boxType`), капслок (`ИТОГО ВЫРУЧКА`) и `text-blue-600`/`text-slate-800` в P&L.

---

## РАЗДЕЛ 9. ОСЬ 9 — VISUAL CRAFT, АРТ-ДИРЕКШЕН, ПОВЕРХНОСТИ, ТИПОГРАФИКА И GPU MOTION SYSTEM

> **Философия ремесла (Apple Studio + Linear + Stripe + Things 3 для стоматологии):** «Чистый код без багов» даёт лишь отсутствие боли; **влюблённость клиники за первые 3 секунды демо** рождается из четырёх вещей: (1) благородная световая глубина слоёв без визуального шума, (2) хирургически выверенная типографика и единая толщина штриха иконок, (3) шёлковый GPU-отклик микро-взаимодействий (`<= 220ms`, `0ms` на 4 ГБ ОЗУ) и (4) детальный арт-дирекшен 6 визитных демо-экранов с **обязательной раскаткой тех же стандартов (`L0–L3`, `strokeWidth={1.75}`, типографика, кнопки, Empty States) на ВСЕ экраны, студии и порталы CRM**.

### 9.1. Диагноз AS-IS: почему интерфейс сегодня ощущается «собранным из разных кусков»

1. **Плоская/разнородная световая глубина и конфликт тем:**
   - В [styles/tokens.css:10,17-23,81-89](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/tokens.css#L10) Light Mode ставит `background: #fdfdfd` под `--paper: #ffffff` (нулевой контраст между холстом и карточкой — карточки «повисают» только за счёт жёстких рамок!), а Dark Mode использует синий Slate (`#0f172a` / `#1e293b`) вместо глубокого обсидиана.
   - В [styles/modules/dente/tokens.css:16,107-116](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/modules/dente/tokens.css#L107-L116) Dark Mode уже переведён на благородный изумрудно-графитовый оттенок (`#0a1211` / `#101a19` / `#15211f`), **но полностью отсутствует 4-й elevated слой (поповеры/тултипы) и тонкий верхний specular highlight (`inset 0 1px 0 rgba(255,255,255,0.05)`)**, который в Linear и macOS даёт ощущение физического материала в темноте. А в Light Mode `--bg: #f0f5f3` даёт грязновато-мятный оттенок больничной плитки вместо нейтральной керамики `#f7f9f8`.
2. **Энтропия цветов, иконок и анимаций:**
   - По TSX (вне тестов и SVG-зубов одонтограммы) найдено **`11 839` хардкодных `#hex` цветов** и **`164` разрозненных `@keyframes`**.
   - Толщина штриха иконок `Lucide` не стандартизирована: в коде `950` хаотичных `strokeWidth` (`strokeWidth={3}` в [BookingCategoryCard.tsx:103](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/booking/BookingCategoryCard.tsx#L103), дефолтный `2.0` в большинстве мест, `1.5` в [ImagingView.tsx:18](file:///C:/Clinic_MVP/dental-crm/apps/web/src/ImagingView.tsx#L18)).
   - В [styles/modules/animations.css:10-39](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/modules/animations.css#L10-L39) и [styles/premiumStyles/premiumAnimations.css:8-72](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/premiumStyles/premiumAnimations.css#L8-L72) живут 2 дублирующих набора keyframes (`fade-up` vs `apple-soft-fade-in`) без единых токенов длительностей/кривых, без скользящего индикатора Segmented Control и без привязки к `.low-spec-mode` (а `animate-pulse` в [AppointmentGridCard.tsx:270](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/schedule/AppointmentGridCard.tsx#L270) и [ScheduleCurrentTimeIndicator.tsx:132](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/schedule/grid/ScheduleCurrentTimeIndicator.tsx#L132) гоняет вечную композитную анимацию на CPU/GPU).
3. **Архитектурные шрамы на визитных экранах:**
   - **Экран входа (`public/auth-art/`):** в репозитории и APK лежит **699 файлов фоновых артов на `78.5 МБ`** (349 `.avif` + 349 `.webp` + `180 КБ` `manifest.json`), а [AuthArtBackground.tsx:170,244](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/auth/AuthArtBackground.tsx#L170) парсит 180-килобайтный JSON и крутит `setInterval(..., 60_000)` ради смены фона на логине!
   - **Сайдбар (`sidebar.css`):** в [styles/modules/dente/sidebar.css:23-67,87](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/modules/dente/sidebar.css#L23-L87) 8-селекторные хаки с `!important` (в `styles/modules/sidebar.css` — `296 !important`), градиент на логотипе и фиксированная ширина `200px` вместо канона `228–240px` / `60px` Rail.
   - **Карточка расписания (`AppointmentGridCard.tsx`):** [GridAppointmentHoverHud.tsx:63](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/schedule/GridAppointmentHoverHud.tsx#L63) рендерится внутри карточки **без `createPortal`**, вынуждая [AppointmentGridCard.tsx:200-202](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/schedule/AppointmentGridCard.tsx#L200-L202) сбрасывать `contain: none; overflow: visible; zIndex: 60` на каждый hover (layout thrashing!).
   - **25 разрозненных Empty States:** [EmptyState.tsx:26-93](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/EmptyState.tsx#L26-L93) написан на inline `style={{ ... }}` с принудительным `backdropFilter: blur(12px)` по умолчанию (`glass = true`), а рядом расплодились ещё **24** разных `*EmptyState.tsx` с разными размерами иконок и отступами.
   - **Оторванный White-Label брендинг:** [store/documentBrandingStore.ts:1-149](file:///C:/Clinic_MVP/dental-crm/apps/web/src/store/documentBrandingStore.ts#L1-L149) уже хранит `logoUrl`, `clinicName`, `slogan` и 5 бренд-палитр, но используется только в **7** файлах печати/ЗП, живёт только в `localStorage` и **не доходит** до Портала пациента, Kiosk, Reception Lounge TV и экрана входа!

---

### 9.2. Допиксельный гайдбук визуального крафта (Visual Craft Spec TO-BE)

#### 9.2.1. Четыре уровня поверхностей и световая глубина (Depth & Lighting System)
Во всех 15 примитивах `components/ui/` и во всех экранах запрещены произвольные тени/фоны — используется строго 4-уровневая физическая модель материала (`styles/layers/01-tokens.css`):

| Уровень (Elevation) | Токен | Light Mode (Керамический свет) | Dark Mode (Изумрудный обсидиан) | Граница и «кромка света» (Specular Edge) |
|---|---|---|---|---|
| **L0 — Canvas** | `--surface-canvas` | `#f7f9f8` (чистая керамика, без «больничной мяты») | `#0a0f0e` (глубокий обсидиан, 0 чистого `#000` и 0 синего `#0f172a`) | Нет рамки; база экрана и боковой панели |
| **L1 — Card / Panel** | `--surface-card` (`--paper`) | `#ffffff` | `#111817` | Light: `1px solid rgba(15, 23, 22, 0.08)` + `0 1px 2px rgba(15, 23, 22, 0.04)`<br>Dark: `1px solid rgba(255, 255, 255, 0.07)` + **`inset 0 1px 0 rgba(255, 255, 255, 0.05)`** *(эффект дорогого материала Linear!)* |
| **L2 — Recessed / Control Well** | `--surface-subtle` (`--paper-soft`) | `#f1f4f3` | `#16201e` | Внутренние подложки инпутов, ванночки Segmented Control, зебра таблиц: `1px solid rgba(15,23,22,0.06)` / `rgba(255,255,255,0.06)` |
| **L3 — Elevated / Modal / Popover** | `--surface-elevated` | `#ffffff` (`backdrop-blur-md` для Hover-HUD) | `#182321` | Light: `1px solid rgba(15,23,22,0.10)` + `0 12px 32px -8px rgba(15,23,22,0.12), 0 2px 6px rgba(15,23,22,0.05)`<br>Dark: `1px solid rgba(255,255,255,0.11)` + **`inset 0 1px 0 rgba(255,255,255,0.08)`** + `0 16px 40px -8px rgba(0,0,0,0.65)` |

- **Единая система радиусов (Optical Concentricity — формула `R_outer = R_inner + padding`):**
  - Вложенный контрол (сегмент, кнопка в карточке, тег): `6px` (`--radius-sm`) или `8px` (`--radius-md`, стандарт кнопок и инпутов).
  - Карточка / Segmented-ванночка (`padding: 3px` + `R_inner: 7px`): `10–12px` (`--radius-lg`).
  - Модальное окно (`Desktop`): `16px` (`--radius-xl`); мобильный `BottomSheetSurface`: `24px 24px 0 0`.
  - Пилюли/чипы/аватары: `9999px` (`rounded-full`). **Запрещено** смешивать острые, `4px`, `14px` и `24px` углы в одном модуле!

#### 9.2.2. Типографическая лестница, Оптический баланс и Иконография
- **Шрифтовая пара:** системный нативный стек (мгновенная загрузка `0 KB`, идеальный хинтинг на Windows 10/11 и macOS):
  - UI Sans: `"Inter Variable", -apple-system, BlinkMacSystemFont, "Segoe UI Variable", "Segoe UI", system-ui, sans-serif` (`Inter` — опционально 1 subset `cyrillic+latin` `< 32 KB` woff2 с `font-display: swap`, фолбэк без CLS).
  - Money & Codes Mono: `"JetBrains Mono", ui-monospace, "SF Mono", "Cascadia Mono", Consolas, monospace` + **`font-variant-numeric: tabular-nums lining-nums`** на ВСЕХ суммах, часах расписания, номерах зубов FDI и процентах!
- **Строгая шкала из 7 ступеней (Sentence case везде, 0 ALL CAPS!):**

| Роль | Размер / Line-Height | Weight | Letter-Spacing | Применение |
|---|---|---|---|---|
| `Display Hero` | `32px / 38px` (`2rem`) | `700` | `-0.025em` | Итог к оплате в Кассе, главный KPI выручки в шапке пульта |
| `KPI Number` | `24px / 30px` (`1.5rem`) | `600` | `-0.02em` | Цифры в карточках `<DenteChartCard>` и смены (`tabular-nums`) |
| `Page H1` | `20px / 26px` (`1.25rem`) | `600` | `-0.018em` | Заголовок экрана в однострочной шапке (`h-12`) |
| `Section H2` | `15px / 22px` (`0.9375rem`) | `600` | `-0.01em` | Заголовки карточек, секций модалок, вкладок |
| `Body` | `14px / 20px` (`0.875rem`) | `400 / 500` | `0` | Основной текст дневника, ФИО, кнопки `h-9`, инпуты |
| `Compact` | `13px / 18px` (`0.8125rem`) | `400 / 500` | `0` | Строки таблиц (`40px`), тулбар-кнопки `h-8`, слоты расписания |
| `Meta / Caption` | `12px / 16px` (`0.75rem`) | `500` | `0` | Даты, подписи осей, вторичные подсказки (`text-[var(--ink-muted)]`, контраст >= 4.5:1) |

- **Стандарт иконографии `Lucide`:**
  - Единая толщина штриха по всему приложению: **`strokeWidth={1.75}`** (через общий примитив `<DenteIcon>` или `size={16} strokeWidth={1.75}` в UI Kit; `strokeWidth={2}` только для микро-иконок `12px` типа чекмарка).
  - Оптическое выравнивание в кнопках: иконка всегда `w-4 h-4 shrink-0` (`w-3.5 h-3.5` для `size="sm"`), цвет строго `currentColor` (**0 светофора из цветных иконок внутри нейтральных кнопок**), с компенсацией оптического поля `pl-3 pr-3.5` когда есть `leftIcon`!

#### 9.2.3. GPU Motion & Tactile Feedback System (`0` `framer-motion`, `0ms` на 4 ГБ ОЗУ!)
Вся анимация DENTE работает **исключительно на композитных GPU-свойствах `transform` и `opacity`** (никогда `width`, `height`, `top`, `left`, `margin`, `box-shadow` в цикле!) — это позволяет удалить `framer-motion` из бандла и добиться 60 FPS даже на бюджетных ноутбуках:

```css
/* styles/layers/02-motion.css (внутри @layer components) */
:root {
  --ease-snappy: cubic-bezier(0.2, 0.8, 0.2, 1);      /* клики кнопок, ховеры, тумблеры */
  --ease-ios-sheet: cubic-bezier(0.32, 0.72, 0, 1);   /* выезд BottomSheet / Right Drawer (нативная кривая iOS!) */
  --ease-out-expo: cubic-bezier(0.16, 1, 0.3, 1);     /* появление модалок, поповеров, тултипов */
  --dur-instant: 90ms;   /* press-отклик active:scale(0.98) */
  --dur-fast: 140ms;     /* hover, focus-ring, скользящая пилюля Segmented, popover */
  --dur-med: 220ms;      /* модалка, Right Drawer, аккордеон, смена вкладки */
  --dur-sheet: 280ms;    /* мобильный BottomSheetSurface */
}

/* Принудительная мгновенная деградация на 4 ГБ ОЗУ / Celeron и a11y */
html.low-spec-mode *,
html.low-spec-mode *::before,
html.low-spec-mode *::after,
@media (prefers-reduced-motion: reduce) {
  animation-duration: 0.001ms !important;
  transition-duration: 0.001ms !important;
}
```
**6 канонических микро-взаимодействий, которые делают софт «живым и тактильным»:**
1. **Тактильное нажатие кнопок (`DenteButton`):** `:active { transform: scale(0.985); transition: transform var(--dur-instant) var(--ease-snappy); }` + мягкий `transition: background-color, border-color, color var(--dur-fast)`.
2. **Скользящая пилюля Segmented Control (`DenteSegmented`):** активная белая/тёмная плашка не просто «перепрыгивает», а плавно скользит через `transform: translateX(...)` (`180ms var(--ease-ios-sheet)`) под текстом сегментов (как в iOS / macOS Settings).
3. **Шёлковое раскрытие аккордеонов (`grid-template-rows`):** вместо резкого появления или тормозящего `max-height` — чистый CSS Grid transition `grid-template-rows: 0fr` → `1fr` (`200ms var(--ease-out-expo)`).
4. **Плавный скролл и вход модалок/шторок:** Desktop-модалка входит `opacity: 0; transform: scale(0.97) translateY(4px)` → `1 / none` (`180ms var(--ease-out-expo)`); Right Drawer — `translateX(24px) → 0`; Mobile Bottom Sheet — `translateY(100%) → 0` (`280ms var(--ease-ios-sheet)`). **Инвариант `animation-fill-mode: forwards`** (никогда `both` — см. задокументированный баг невидимого экрана в `animations.css:45-73`!).
5. **Индикатор сохранения и микро-подтверждения:** при автосейве дневника тихая строка в шапке мягко сменяет состояние `Сохраняется…` → `Сохранено ✓` (`140ms fade`, 0 всплывающих тостов на каждый чих!); при клике на телефон/ИНН/СНИЛС — иконка `Copy` на `1.5s` переливается в `Check` (`Скопировано`).
6. **Скелетоны загрузки без мерцания (Zero-CLS Shimmer):** `<DenteSkeleton>` повторяет точную высоту строк/карточек, используя плавный горизонтальный `transform: translateX` shimmer (`1.4s`, статичный `var(--paper-soft)` на `.low-spec-mode`) — 0 прыгающих спиннеров по центру пустого белого экрана!

---

#### 9.2.4. Арт-дирекшен 6 визитных экранов (Screen-by-Screen Makeover Blueprint)

| # | Визитный экран | Как превратить в «портфолио-уровень Apple Studio / Linear» (точные спецификации) |
|---|---|---|
| **1** | **Сетка расписания и Карточка визита** (`ScheduleView`, `AppointmentGridCard`) | • **Тихая сетка:** часовые линии `1px solid var(--line)`, получасовые — `1px dashed var(--line-subtle)` (`opacity: 0.6`), колонка времени `56px` `11px tabular-nums text-[var(--ink-muted)]`.<br>• **Карточка визита (3-пиксельный цветовой акцент, без «кислотных кирпичей»):** фон `var(--surface-card)` с тонкой обводкой `1px solid var(--line)` + **левый вертикальный маркер `3px`** цвета статуса (Записан: нейтральный slate, Подтверждён: `#0d9488`, В кресле: `#2563eb`, Завершён: `#059669`, Острая боль CITO: `#e11d48` **без `animate-pulse`**). Внутри карточки — ровно 3 чистые линии: `09:30` (`mono`) + ФИО (`13px semibold`), процедура (`12px muted`), компактная пиктограмма долга/аллергии/ЗТЛ (если есть; 0px в норме!).<br>• **Брони и перерывы:** элегантная диагональная микро-штриховка `repeating-linear-gradient(-45deg, transparent 0 6px, var(--line-subtle) 6px 7px)` на фоне `var(--paper-soft)`.<br>• **Hover-HUD строго через `createPortal(..., document.body)`** с задержкой `150ms` (0 layout thrashing на карточке, 0 обрезки краем таблицы!) + линия текущего времени `1.5px #e11d48` с чёткой капсулой `11:42` без вечного `animate-pulse`. |
| **2** | **Приём у кресла и Wheeler 2.5D** (`VisitView`, `odontogram/`) | • **Визуальная тишина вокруг формулы:** формула Wheeler 2.5D лежит на спокойном матовом холсте (`--surface-subtle` с мягкой радиальной подсветкой по центру в Light и глубоким матовым графитом в Dark — зубы визуально «светятся» и читаются с первого взгляда!).<br>• **Выделение зуба и батч-мультиселект:** мягкий бирюзовый фокус-ореол `ring-2 ring-[var(--primary)]/40` + плавающая компактная **Contextual Action Pill** прямо под выделенной группой зубов (`Выбрано 3 зуба: 16, 26, 36 · [Кариес] [Пломба] [Коронка] [В план лечения]`) — 0 езды мышкой в дальний угол экрана!<br>• **Единый скролл-ритм на `>=1280px`:** слева (`58%`) Wheeler 2.5D + снимки визиографа мини-лентой снизу, справа (`42%`) чистый документ Дневника + живая смета внизу; переключение между ними больше не рвёт контекст. |
| **3** | **Экран входа и PIN-блокировка смены** (`AuthHub`, `UserLogin`) | • **Снос `78.5 МБ` (`699` файлов) `public/auth-art/` → `< 250 КБ`:** чистый split-screen 50/50 на ПК (`1440×900`): слева благородная форма входа на `--surface-card` с логотипом клиники (из White-Label!), быстрым входом по аватаркам смены + 4-значным PIN-падом (как на macOS Lock Screen / iPadOS), справа — 1 архитектурный векторный/WebP визуал клиники (`< 120 КБ` Light + `< 120 КБ` Dark) с тонкой типографической сеткой и текущей сменой.<br>• **0 `setInterval(60_000)` и 0 `manifest.json` на `180 КБ`:** Instant First Paint `< 300ms`! |
| **4** | **Боковая навигация и Верхняя панель** (`WorkspaceSidebar`, `AppTopBar`) | • **macOS / Linear Sidebar:** ширина `232px` развёрнутый / `60px` Icon Rail (переключение по `[` или кнопке у логотипа с `createPortal`-тултипами в Rail-режиме). Никаких `296 !important` и градиентов на логотипе! Пункты разбиты на 3 тихие группы с отступом `16px` (без капслочных заголовков): **Работа дня** (`Расписание`, `Смена`, `Пациенты`, `Приём`), **Деньги и Планы** (`Касса`, `Планы лечения`, `Аналитика`), **Клиника** (`Документы`, `Чат и Лиды`, `Бэк-офис` [Склад / ЗТЛ / Журналы — свёрнуто для соло!], `Настройки`).<br>• **Активный пункт:** спокойная тональная подложка `bg-[var(--primary)]/10 text-[var(--primary)]` (в Dark Mode `text-[#2dd4bf]`) + тонкая 2px вертикальная засечка слева.<br>• **Контекстные микро-бейджи:** только там, где есть необработанное действие (непрочитанные сообщения, долги смены) — спокойная капсула `tabular-nums`, `0px` если `0`!<br>• **Единая 1-строчная `AppTopBar` (`48px`):** слева хлебная крошка/заголовок, в центре trigger-пилюля `Поиск и команды… [Ctrl K]` (как в Linear/Vercel!), справа тихая статусная точка сети/ККТ (`6×6px` зелёная в норме, без жёлтого пузыря LAN!), колокольчик и 1 Primary CTA раздела. |
| **5** | **Пустые состояния (Empty States)** (`components/ui/DenteEmptyState.tsx`) | • **Снос 25 самописных Empty States → 1 канонический `<DenteEmptyState>`** (0 inline styles, 0 `backdropFilter` по умолчанию!).<br>• **Серия из 8 тонколинейных SVG-иллюстраций (`< 2 КБ` каждая, `strokeWidth={1.25}`, 2 тона: `var(--line-strong)` + акцент `var(--primary)`):** (1) пустое расписание дня, (2) нет пациентов по фильтру, (3) чистая касса/смета, (4) нет рентген-снимков, (5) нет активных планов лечения, (6) все чаты разобраны («Inbox Zero»), (7) недостаточно данных для графика, (8) нет записей лаборатории.<br>• Строгая композиция: иллюстрация `64×64px` → чёткий заголовок `15px semibold` → 1 строка пользы `13px muted max-w-[360px]` → 1 Secondary/Primary кнопка первого шага. |
| **6** | **White-Label и Брендинг клиники** (`ClinicBrandingProvider`) | • Перенос `documentBrandingStore` из голого `localStorage` на серверный `GET/PATCH /api/settings/branding` (`organizationSettings`) с кэшем в `useClinicBootstrapQuery`.<br>• **Единый `<ClinicBrandingProvider>`** пробрасывает `logoUrl`, `clinicName`, `slogan` и контролируемый акцент (из 5 проверенных WCAG-палитр в `BRAND_COLOR_PALETTES`, с гарантированным контрастом белого текста `>= 4.5:1`!) сразу на **6 клиентских поверхностей**: (1) Экран входа клиники, (2) Портал пациента и Онлайн-запись, (3) Публичная презентация 3-Tier плана (`PublicBudgetSignPage`), (4) Kiosk саморегистрации, (5) Табло ожидания Reception Lounge TV, (6) Все печатные бланки A4 и PDF (Раздел 10). При этом внутри рабочего интерфейса CRM базовый акцент всегда остаётся фирменным `DENTE Noble Teal` (или мягкий бренд-логотип в углу сайдбара), чтобы не ломать клиническую читаемость! |

### 9.3. Защита от дурака (антипаттерны, строго запрещённые при реализации Волны F10)
- ❌ **ЗАПРЕЩЕНО** вешать `animate-pulse` / `animate-bounce` / бесконечные `@keyframes` на рабочие элементы сетки расписания и карточки — постоянное мигание утомляет зрение врача на 10-м часу смены и жжёт CPU на 4 ГБ ОЗУ.
- ❌ **ЗАПРЕЩЕНО** использовать `animation-fill-mode: both` с `opacity: 0` на корневых контейнерах экранов (вызывает баг «невидимого раздела» — строго `forwards`!).
- ❌ **ЗАПРЕЩЕНО** ставить `backdrop-filter: blur(...)` на пустые состояния, обычные карточки или корневую `.workspace` (разрешено только на L3 Hover-HUD / Floating Mobile TabBar, с обязательным выключением в `.low-spec-mode`).
- ❌ **ЗАПРЕЩЕНО** давать клинике произвольный color-picker для White-Label без проверки WCAG-контраста (кислотно-жёлтая кнопка с белым текстом убьёт портал пациента — разрешены 5 кураторских палитр + автоматическая проверка `contrastRatio >= 4.5`).
- ❌ **ЗАПРЕЩЕНО** хранить `699` картинок в `public/auth-art/` — бюджет всех статических артов входа строго `<= 300 КБ`.

---

## РАЗДЕЛ 10. ОСЬ 10 — ПРОДАЮЩИЙ SHOWCASE (3-TIER, ФОТО «ДО/ПОСЛЕ», DSD) И ШВЕЙЦАРСКАЯ ПОЛИГРАФИЯ A4 (DENTE PRINT KIT)

> **Коммерческая миссия оси:** Средний чек стоматологии и конверсия из консультации в оплаченный комплексный план лечения (с 35% до 65%+) напрямую зависят от двух «моментов истины», которые видит сам пациент: **(1) презентация плана лечения и фото «До/После» на планшете / 2-м мониторе / телефоне пациента**, и **(2) печатный лист A4 / PDF**, который пациент уносит домой показать семье. Сегодня оба момента выглядят как технические формы, а не как премиальная медицинская клиника.

### 10.1. Диагноз AS-IS: разрыв фотопротокола, 3-Tier и архаичная печать A4

#### 10.1.1. Продающий Showcase (3-Tier + Фото «До/После» + DSD)
**`[ПРОВЕРЕНО: СИЛЬНЫЕ КИРПИЧИ, НО РАЗОРВАННЫЙ КОНТУР]`** — в кодовой базе уже реализованы мощные локальные компоненты (`BeforeAfterSplitSlider.tsx`, `PatientPresentationStandaloneView.tsx`, `DsdAestheticStudioModal.tsx` с пропорциями золотого сечения 1.618:1:0.618 и авто-горизонтом по зрачкам, `ChairsidePhotoQrBridgeModal.tsx`, `TreatmentPlan3TierComparison.tsx`), но выявлены **5 критических продуктовых разломов**:
1. **Нет единого «Режима Презентации Пациенту» (Patient Showcase Mode):**
   - [PatientPresentationStandaloneView.tsx:50-136](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/photography/PatientPresentationStandaloneView.tsx#L50-L136) (с `zIndex: 99999` и inline-стилями) умеет показывать **только 2 фото «До/После»**, но ничего не знает о 3-Tier тарифах лечения, сроках, визитах, рассрочке и гарантиях.
   - [TreatmentPlan3TierComparison.tsx:136-148](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/treatment-plans/TreatmentPlan3TierComparison.tsx#L136-L148) — это **врачебный конструктор** с тулбаром технических кнопок («Валидатор прайса», «Сравнить», «Этапы оплаты», «Telegram», «Скопировать»). Повернуть этот экран к пациенту стыдно: слишком много служебного шума.
2. **Утечка хардкода и раздутость публичной сметы (`PublicBudgetSignPage.tsx`, 806L):**
   - В [PublicBudgetSignPage.tsx:101-109](file:///C:/Clinic_MVP/dental-crm/apps/web/src/pages/public/PublicBudgetSignPage.tsx#L101-L109) зашит хардкодный `PROCEDURE_TITLE_MAP` с чужим брендом `price_implant_straumann` и конкретными зубами `price_caries_16` / `price_endo_36`.
   - Файл смешивает legacy `*Rub` и `*Kopecks` (:24-29, :55-60), **не применяет White-Label логотип и бренд-палитру клиники**, не показывает приложенные фото «До/После» и DSD-макет улыбки, а также не раскладывает план в понятный пациенту таймлайн («Всего 3 визита за 2 недели»).
3. **Разрыв DSD-разметки и интерактивных аннотаций:**
   - В [DsdAestheticStudioModal.tsx:165,185,198,217](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/photography/dsd/DsdAestheticStudioModal.tsx#L165) ориентиры и калибровка сохраняются только в `localStorage` (`dente_dsd_landmarks_${patientId}`), теряются на планшете и не попадают в презентацию пациенту.
   - В [BeforeAfterSplitSlider.tsx:174,186](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/photography/BeforeAfterSplitSlider.tsx#L174) кнопки выбора ориентации сплита залиты `bg-[var(--primary)] text-white` (конкуренция Primary CTA вместо `<DenteSegmented>`), и нет слоя интерактивных **пинов-аннотаций на фото** с привязкой к номерам зубов FDI.

#### 10.1.2. Печать A4 и PDF (`professionalA4/`, `styles/printStyles/`)
Прямой рентген вскрыл **83 разрозненных блока `@media print`** и **165 вызовов `window.print()` / `printWindow`** с 4 системными дефектами:
1. **Двойные поля при печати (съедают до 40 мм листа!):** в [printMediaOptimization.css:9,92](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/printStyles/printMediaOptimization.css#L9) поля `15mm 10mm 15mm 20mm` заданы одновременно и на `@page`, и на `.pro-a4-page-sheet { padding: 15mm 10mm 15mm 20mm !important; }`. При печати на бумаге браузер складывает оба отступа, сужая таблицу!
2. **Жёсткая обрезка страниц:** в [TreatmentPlanSheetPage1.tsx:98,107](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/documents/professionalA4/TreatmentPlanSheetPage1.tsx#L98) захардкожено `stages.slice(0, 2)` и текст **`Лист 1 из 2`**, а [printPageLayout.css:55](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/printStyles/printPageLayout.css#L55) фиксирует `height: 297mm` — реальный комплексный план из 4 этапов и 25 процедур физически не влезает и обрезается!
3. **Эстетика «ЖЭК 1994 года» вместо швейцарской полиграфии:** [printTypography.css:14-76](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/printStyles/printTypography.css#L14-L76) + [printPageLayout.css:64](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/printStyles/printPageLayout.css#L64) используют `Times New Roman`, сплошной `text-transform: uppercase`, жирные чёрные линейки `1.5pt solid #000000` и `text-indent: 1.25cm`; превью-фон в Dark Mode покрашен в запрещённый синий `#0b1120 !important` (`printPageLayout.css:19`). При этом **не подключается логотип клиники** из `documentBrandingStore`, **нет `tabular-nums`** в денежных колонках, **нет водяного знака «ЧЕРНОВИК»** для незакрытых приёмов и **нет QR-кода СБП / проверки гарантийного паспорта**.
4. **Хрупкий `window.open("", "_blank"); document.write(html)`:** используется в [useDoctorWalletLogic.ts:166-171](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/doctor/pieceRateWallet/useDoctorWalletLogic.ts#L166-L171) и десятке других мест — блокируется pop-up блокерами, ломает печать в Capacitor Android WebView и не синхронизирован с единым шаблонным дизайном.

---

### 10.2. Целевая архитектура TO-BE: Patient Showcase Mode & DENTE Swiss Print Kit

#### 10.2.1. «Режим Презентации Пациенту» (`PatientShowcaseStudio` — единый компонент для Планшета, 2-го монитора и Публичной ссылки)
Единый люксовый презентационный контур (используется и внутри CRM по кнопке `Показать пациенту`, и на 2-м мониторе через `BroadcastChannel("dente-patient-display")`, и как основа переработанной модульной `PublicBudgetSignPage`!):
1. **Стерильная витрина (0 врачебного мусора, 0 себестоимости, 0 микро-расходников):**
   - Верхняя фирменная плашка клиники из `ClinicBrandingProvider`: логотип, название, ФИО лечащего врача с фото/инициалами и датой плана (с защитой выхода по 4-значному PIN при передаче планшета в руки пациенту!).
   - **Никаких** кнопок «Валидатор прайса», «Наценка», кодов `A16.07.*`, позиций «Валик ватный / Перчатки / Карпула» — они автоматически агрегируются в понятные пациенту клинические блоки («Лечение зуба 36 под микроскопом», «Керамическая коронка E-max на зуб 11»).
2. **Блок 1 — Визуальный якорь «Улыбка До / После + Аннотации»:**
   - Слайдер `<BeforeAfterSplitSlider>` (на `<DenteSegmented>` вместо дубля Primary CTA!) + опциональное наложение DSD-арки будущей улыбки (`opacity` 0–100%).
   - **Интерактивные пины-аннотации прямо на фото (`PhotoToothPin`):** аккуратные пронумерованные маркеры (`11`, `21`, `36`) на снимке; тап по маркеру подсвечивает соответствующий этап лечения и стоимость внизу (и наоборот: клик по этапу в плане подсвечивает зуб на фото и на упрощённой, непугающей схеме зубов!).
3. **Блок 2 — Люксовое сравнение 3 вариантов лечения (`Эконом | ★ Рекомендуем (Оптимум) | Премиум`):**
   - На ПК/планшете — 3 воздушные карточки (`p-6`, мягкий акцентный верхний бейдж и тонкая рамка `2px solid var(--brand-primary)` только на карточке «Оптимум» — 0 кричащих градиентов!); на смартфоне `390px` — Apple Segmented Control с 1 активной карточкой.
   - Внутри каждой карточки ровно **5 продающих аргументов**, отвечающих на все страхи пациента:
     1. **Итоговая цена** (`28px bold tabular-nums`) + **Ежемесячный платёж** (`от 11 400 ₽ / мес` при рассрочке 0% на 12 мес, интерактивный выбор `3 | 6 | 12 | 24 мес`) + **Возврат 13% НДФЛ** (`−17 784 ₽ вернёт налоговая`).
     2. **Понятный таймлайн визитов:** визуальная горизонтальная шкала-цепочка `Визит 1 (1 ч) → Визит 2 (1,5 ч) → Визит 3 (45 мин)` с итоговой подписью **`Всего 3 визита за 2 недели`**.
     3. **Материалы и эстетика простым языком:** без зашитых брендов-хардкодов — берётся из реального описания позиций плана (например, срок службы `10–15 лет`, эстетика, комфорт).
     4. **Блок гарантий клиники:** чёткий щит (`ShieldCheck`) — `Гарантия 3 года на работу + 10 лет на имплантат` (из настроек плана/гарантий).
     5. **Единое действие:** `Выбрать этот вариант` → плавный переход к подписанию (рукописная подпись пальцем/стилусом на планшете, SMS/4-цифры телефона на публичной ссылке, или QR-код «Открыть на телефоне пациента и одобрить»).

```ts
// apps/web/src/features/treatment-plans/showcase/types.ts
export interface PatientShowcasePayload {
  readonly clinic: {
    readonly name: string;
    readonly logoUrl: string | null;
    readonly phone: string | null;
    readonly brandPalette: DocumentBrandColor;
  };
  readonly patientFirstName: string;
  readonly doctor: { readonly fullName: string; readonly specialty: string; readonly avatarUrl?: string | null };
  readonly media?: {
    readonly beforePhotoUrl: string | null;
    readonly afterOrDsdPhotoUrl: string | null;
    readonly vitaBefore?: string | null;
    readonly vitaAfter?: string | null;
    readonly toothPins: readonly { readonly id: string; readonly toothFdi: number; readonly xPct: number; readonly yPct: number; readonly noteRu: string }[];
  };
  readonly tiers: readonly PatientShowcaseTier[]; // строго *Kopecks (BIGINT/number), 0 *Rub!
  readonly timelineVisits: readonly { readonly index: number; readonly title: string; readonly durationMinutes: number; readonly dayOffsetLabel: string }[];
  readonly totalVisitsCount: number;
  readonly totalDurationLabelRu: string; // e.g. "2 недели"
}
```

#### 10.2.2. Единый Печатный Дизайн-Стандарт «DENTE Swiss Print Kit» (A4 / PDF)
Снос 83 разрозненных `@media print` и хаотичных `window.open().document.write()` → **единый печатный движок `apps/web/src/components/print/`** (`<DentePrintDocument>`, `<DentePrintHeader>`, `<DentePrintTable>`, `<DentePrintSignatureBlock>`, `<DentePrintQrFooter>` + 1 файл стилей `styles/layers/06-print-a4.css` в `@layer overrides`):

| Элемент швейцарской полиграфии A4 | Точная спецификация (пиксели / миллиметры / CSS) |
|---|---|
| **Геометрия листа без двойных полей** | Единое правило `@page { size: A4 portrait; margin: 14mm 14mm 16mm 18mm; }` (левое поле `18mm` под подшивку в регистратуру!). В `@media print` у самого контейнера `.dente-a4-doc` `padding: 0 !important; height: auto !important; min-height: auto !important;` — **0 удвоения полей и 0 обрезки длинных таблиц!** Превью на экране рисует физические границы листов с фоном `--surface-subtle` (`#111817` в Dark Mode вместо синего `#0b1120`), сам лист бумаги всегда `#ffffff` с чёрным текстом `#111827`. |
| **Общая фирменная шапка (`<DentePrintHeader>`)** | 2-колоночная швейцарская сетка (`grid-template-columns: 1fr auto; border-bottom: 1pt solid #d1d5db; padding-bottom: 4mm; margin-bottom: 5mm;`): слева логотип клиники (`max-height: 11mm`, из `ClinicBrandingProvider`) + название клиники (`11pt font-semibold`, **Sentence case**), справа в 3 аккуратных строках (`7.5pt color: #4b5563`): юрлицо, адрес, телефон, ИНН/ОГРН, № медлицензии. Никаких жирных траурных рамок `1.5pt solid #000`! |
| **Швейцарская типографика документов** | **2 профиля шрифтов (выбор клиники):** `Modern Swiss Sans` (`Inter` / `PT Sans` / системный sans — по умолчанию для планов лечения, актов, гарантийных паспортов, расчётных листов!) и `Classic Legal Serif` (`PT Serif` / `Georgia` — для договоров и ИДС). Размеры: Заголовок документа `13pt bold` (Sentence case, не кричащий капслок!), подзаголовок/мета `8.5pt #4b5563`, заголовки секций `9.5pt semibold` с тонкой акцентирующей полоской `2pt` цвета бренда (`--print-brand`, чёрно-белый fallback в ч/б печати!), основной текст `9pt / 1.4`, сноски/реквизиты `7.5pt`. |
| **Таблицы и деньги (`<DentePrintTable>`)** | `width: 100%; border-collapse: collapse;`: шапка таблицы `background: #f3f4f6; font-weight: 600; font-size: 8pt; border-top: 1pt solid #111827; border-bottom: 0.75pt solid #9ca3af;` с `thead { display: table-header-group; }` (шапка автоматически повторяется на 2-й странице!). Ячейки без тяжёлой «тюремной решётки» — только тонкие горизонтальные линии `0.5pt solid #e5e7eb`. Все денежные и количественные колонки: `text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap;`, суммы строго из `formatKopecksToRub()`. **Никаких `.slice(0, 2)` и хардкода `Лист 1 из 2`!** Автоматическая нумерация страниц через `@page { @bottom-right { content: "Стр. " counter(page) " из " counter(pages); } }` + живой колонтитул в PDF. |
| **Разрывы страниц (`break-inside: avoid`)** | Запрещено разрывать пополам строку таблицы (`tr`), блок подписей и печати (`<DentePrintSignatureBlock>`), гарантийный блок, итоговую сумму прописью и каждый этап плана (`break-inside: avoid`). Заголовок секции всегда привязан к следующей таблице (`break-after: avoid`). |
| **QR-коды, Водяной знак и Dark Mode Shield** | • **Водяной знак `ЧЕРНОВИК`:** если визит/план/договор не подписан/не закрыт, поверх листа печатается деликатный диагональный SVG-штамп `opacity: 0.08` («ЧЕРНОВИК · НЕ ПОДПИСАН») — никогда не блокируя печать (Мандат 8e!).<br>• **Чистый векторный QR-код (SVG, чёткий 600 DPI):** на счёте/плане — QR СБП для оплаты; на гарантийном паспорте и акте — QR верификации подлинности (`/warranty/:code`).<br>• **Бронебойная печать из Dark Mode:** в `@media print` жёстко сбрасываются все CSS-переменные темы на светлую бумагу (`--paper: #ffffff; --ink: #111827; --ink-muted: #4b5563; --line: #d1d5db; color-scheme: light;`) — ни одного чёрного листа или белого текста на белом при печати из тёмной темы!<br>• **Единый способ печати без pop-up блокеров:** скрытый `<iframe>` с `srcdoc` + `iframe.contentWindow.print()` (и нативный Capacitor Print / PDF-share на Android/iOS вместо сломанного `window.open`). |

### 10.3. Защита от дурака (антипаттерны, строго запрещённые при реализации Волны F10/F11)
- ❌ **ЗАПРЕЩЕНО** показывать в «Режиме Презентации Пациенту» или в `PublicBudgetSignPage` коды `804н`, себестоимость, маржу, микро-расходники (валики/перчатки) или хардкодные словари брендов (`price_implant_straumann`).
- ❌ **ЗАПРЕЩЕНО** задавать одновременно поля на `@page` и `padding: 15mm` на листе в `@media print`, фиксировать `height: 297mm` для многостраничных таблиц или обрезать этапы через `.slice(0, 2)` с хардкодом `Лист 1 из 2`.
- ❌ **ЗАПРЕЩЕНО** печатать через `window.open("", "_blank"); document.write(...)` — только единый `<DentePrintEngine>` (hidden `iframe` / серверный PDF).
- ❌ **ЗАПРЕЩЕНО** сохранять DSD-ориентиры только в `localStorage` без синхронизации с карточкой пациента на сервере.

---

## РАЗДЕЛ 11. ОСЬ 11 — СПЕЦИАЛИЗИРОВАННЫЕ РАБОЧИЕ ПРОСТРАНСТВА (РЕНТГЕН/КТ, ОМНИКАНАЛЬНЫЙ ЧАТ, КАНБАН ЛИДОВ, ПРЕЙСКУРАНТ/НАСТРОЙКИ) И CRAFT-ДЕТАЛИ ЖИВОГО СОФТА

> **Зачем нужен этот раздел:** Помимо 5 главных столпов приёма, клиника ежедневно проводит часы в 4 крупных специализированных пространствах — рентген-кабинете, операторском чате ресепшена, воронке лидов/куратора и редакторе прейскуранта/настроек — а субъективное ощущение «дорогого, живого софта» окончательно закрепляют системные craft-мелочи (правый клик, транслит-поиск, маски ввода, мягкий звук).

### 11.1. Рентген / Визиограф / КТ-станция (`components/radiology/` + `components/imaging/` — `774` файла)

#### Диагноз AS-IS
1. **Слепящее белое окружение снимка в Light Mode:** в [ClinicalImageViewer.tsx:70,77](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/imaging/ClinicalImageViewer.tsx#L70) контейнер рентген-снимка окрашен в `bg-[var(--paper)]` (`#ffffff` в светлой теме!). Яркий белый фон вокруг тёмной радиограммы сужает зрачок врача и физически снижает диагностическую точность оценки периапикальных очагов и длины корневых каналов.
2. **Нет сравнения 2 снимков бок о бок («До / После эндодонтии или имплантации») в основном 2D-вьюере:** [Imaging2dViewerSection.tsx:51-81](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/imaging/Imaging2dViewerSection.tsx#L51-L81) всегда рендерит ровно **один** `<ImagingViewport>` (сплит-режим заперт внутри модалки RVG-датчика `DirectRvgCaptureModal` и недоступен в истории снимков пациента!).
3. **Таксономический раскол:** рентгенология разбросана по 3 точкам (`components/radiology/`, `components/imaging/` и 36 файлов `ctPlanning*.ts` в корне `apps/web/src/`, плюс артефактный `export type {} from "./ctPlanningTools"` в [SettingsView.tsx:11](file:///C:/Clinic_MVP/dental-crm/apps/web/src/SettingsView.tsx#L11)).

#### Спецификация TO-BE (Radiology Darkroom UX уровня Planmeca Romexis / Apple Medical)
- **Изолированная «Тёмная комната» (`data-radiology-darkroom="true"`):** сам холст просмотрщика RVG/ОПТГ/КЛКТ **всегда** использует глубокий нейтральный антрацит `#090d0c` (независимо от Light/Dark темы остальной CRM!), с приглушёнными HUD-контролами (`rgba(15, 22, 20, 0.78)`, иконки `opacity: 0.75` в покое → `1.0` при наведении, 0 белых плашек поверх костной ткани!).
- **Режим «Сравнение 2 снимков бок о бок» (`1×1 | 2×1 Сравнить | 2×2 Динамика`):** выбор любых двух снимков зуба из плёночной ленты снизу («01.10.2026 До лечения» ↔ «15.10.2026 Обтурация каналов») с опцией **синхронного Zoom/Pan** (`Link`) и независимой калиброванной линейкой (`мм`) на каждом окне.
- **Сценарий `< 50ms` без шума (Мандат 8e):** по клику на снимок в карточке или приёме картинка открывается мгновенно; тулбар сжат до 1 строки из 6 клинических инструментов (`Контраст/Яркость`, `Инверсия`, `Поворот/R-L`, `Линейка мм`, `Сравнить 2×1`, `Открыть 3D КЛКТ`, `Разметка по запросу`) с быстрыми пресетами рентген-фильтров (`Эндодонтия`, `Пародонт`, `Кариес`, `Оригинал`) и неразрушающим сохранением поворота/отражения `R/L` в метаданных `imaging_studies` (чтобы перевёрнутый датчик RVG не крутить заново при каждом визите).

#### 11.1.2. `[USER-DIRECTIVE]` Тотальный апгрейд 3D КЛКТ-ядра (`F11-D` / `V3-F7`: Автодуга v2 + Мгновенный КТ-Фокус + Оси Имплантатов Pro)
Полный форензик-разбор с цитатами `[ФАЙЛ:СТРОКА]` зафиксирован в [`03_FRONTEND_ONBOARDING_LIVE_AUDIT_AND_V3_HORIZONS.md` §5.7](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/03_FRONTEND_ONBOARDING_LIVE_AUDIT_AND_V3_HORIZONS.md). Ключевые инженерные требования пакета **`F11-D`** (обязательные для будущих агентов-исполнителей):
1. **Единая неубиваемая Автодуга (`cbctAutoArchEngine.ts` SSOT + 2FP-снос дубля `packages/shared/src/radiology/archDetectEngine.ts` & `panoramicArchAutoDetect.ts` + чистка `043/у`/`804н` в `cbctArchDetectSliceEngine.ts:386-480`):**
   - Исправить знаковую инверсию оси Z между зубатыми (`occlusalZPlaneDetector.ts:64`), беззубыми (`:84, :92`) и сомкнутым прикусом (`occlusalPeakUtils.ts:47`) через единую нормализацию по `DICOM Direction Cosines` и анатомическому градиенту кости.
   - Ввести подавление металлических артефактов (`>2800 HU → мягкий кламп 1500 HU` + 3×3 медиана ДО проекции MIP и фиксированный костный порог в `polarRayTracer.ts` вместо задирания до `1000 HU`).
   - Ввести RANSAC-выравнивание наклонной окклюзионной плоскости `z(x,y)` (компенсация Pitch ±20° / Roll ±15°), адаптивный центр дуги (убрать хардкод `[-45, 45]` и `+25.0 мм` в `polarRayTracer.ts:43-47` для любых `originMm` и детского сменного прикуса `51–85`), **0-ML детекцию всех 4 геометрий челюстей (`full_both_jaws`, `hemi_jaw_left|right`, `maxilla_only`, `mandible_only`) по плотностным маскам кости/бусин эмали** с авторасчётом `T_opt` и генерацией **батча 4–6 смещённых ОПТГ с тонкой координатной сеткой + `widthPx × heightPx`**, и **5 магнитных контрольных точек** (24px hitbox, костный магнит 3 мм, откл. по `Alt`) с двухфазным **60 FPS WebGL2-реслайсом** (`coarsePreview: true` на drag → full-res на `pointerup`).
   - Для фотопротокола и загружаемых рентгенов в Darkroom: тихий **Confidence-Gated UI** (`>= 0.85` автопривязка ракурса/FDI с `Undo`, `0.55..0.84` компактный чип вопроса, `< 0.55` / норма → `0px` шума); для КЛКТ-имплантации — **`OffscreenBackgroundVoxelSlicer`** (`4/6/9/12/16` срезов с шагом `1–2 мм`, строго без скачков UI и под лимитом `<= 64 МБ` `ResourceLeaseArbitrator`, см. `CLINICAL_AI_BRAIN §3.7 & §7.3.1`).
2. **Мгновенный Anatomical КТ-Фокус (`panoramicCrosshairSync.ts` + `cbctArchFocalTrough.ts` + `DicomClippingRoiPanel.tsx`):**
   - Клик по зубу FDI / точке ОПТГ / двойной клик по беззубому седлу мгновенно (`< 16 мс`) центрирует и поворачивает 4 вьюпорта строго по локальной `normal2D` / `tangent2D` к дуге с авто-морфометрией гребня (`alveolarRidgeMorphometry`).
   - Живая регулировка толщины фокального слоя (`1 мм / 12 мм / Переменный 9↔20 мм / 25 мм` + перетаскивание границ слоя прямо на аксиальном срезе) **никогда не сбрасывает текущий Pan/Zoom** всех 4 вьюпортов (`preserveViewportTransform: true`).
   - Переписать `DicomClippingRoiPanel.tsx` и `DicomClippingControls.tsx` на UI Kit (`DentePopover` через `createPortal`, `DenteSegmented`, 0 `#0b1120/#1e293b/#334155`, 0 `zIndex: 10002`, Sentence case) + пресеты «Вся челюсть / Сегмент зуба / Срезать антагонистов»; перевести `DentalUniversal3DViewer.tsx:151` с сырого `fetch()` на `denteClinicalReadHeaders` + `unwrapEnvelope`.
3. **Идеальные хирургические оси имплантата (`ImplantAxisStudioPro`):**
   - Починить stale-closure баг перетаскивания в `crossSectionMouseMoveLogic.ts:65-71` (`initialPose` на `pointerdown` + `setPointerCapture`).
   - Перевести `useCbctStudioModalState.ts` с 1 скалярного имплантата на массив `plannedImplants: PlannedImplant3D[]` (до 12 шт., 6-DOF поза с `buccoLingualDeg ±45°` и `mesioDistalDeg ±45°`, реальный наклон на ОПТГ в `panoramicImplantRenderer.ts:52-57` вместо жёсткой вертикали!).
   - Реализовать **Crown-Down** (полупрозрачная виртуальная коронка + луч шахты винта + быстрый переключатель мультиюнита `0° / 17° / 30°` с цветовой оценкой выхода винта), переключатель **`Arch-Normal` ↔ `Implant-Centric 360° Lock`** (вращение радиального среза на 360° вокруг продольной оси имплантата для мгновенного поиска язычной перфорации!), хваткие ручки шейки/апекса/тела (`0.5 мм / 1°`, с `Shift` — `0.1 мм / 0.25°`, `↑↓←→` + `Q/E` + 50-шаговый `Ctrl+Z / Ctrl+Y`), 3D-ореол безопасности (`1.5 мм` корни / `3.0 мм` между имплантатами / `2.0 мм` канал `fastMarchingNerve` [убрать бренд `"VATECH"` на `:238-243`!] и пазуха), линии параллельности и угол дивергенции для мостов/`All-on-4`, и кнопку **`[Проверить позицию]` (Имплант-Критик)** с пунктирной **Ghost-осью** поправки, быстрым применением и `Ctrl+Z` откатом (убрав матрёшку `<DentalLabStudioModal>` и `zIndex: 999999` из `CbctMprImplantStudioModal.tsx:363-386`).

---

### 11.2. Омниканальный Мессенджер и Телефония (`components/chat/` + `communications/` + `telephony/` — `225` файлов)

#### Диагноз AS-IS
1. **Слепой 2-колоночный чат без карточки пациента:** [OmnichannelOperatorDeskView.tsx:77-151](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/chat/operatorDesk/OmnichannelOperatorDeskView.tsx#L77-L151) содержит только 2 колонки (`ChannelConversationList` + `OperatorMessageStream`) с хардкодной высотой `md:h-[780px]` (режется на ноутбуках `1366×768`!). Администратор не видит в том же окне ближайшую запись, долг/депозит и активный план лечения собеседника.
2. **Нет быстрой отправки клинических карточек в чат:** есть только текстовые заготовки `QuickRepliesDrawer` и модалка `QuickBookingDrawer`, но нет быстрой кнопки вставить **3 ближайших свободных окна нужного врача**, **ссылку на 3-Tier план** или **QR-ссылку СБП на предоплату**.
3. **Фрагментация экранов коммуникаций:** 5 разрозненных панелей (`OmnichannelOperatorDesk`, `WhatsAppChatPanel`, `StaffMessengerPanel`, `PatientNotificationCenter`, `MobileMessengerView`) с разными стилями пузырей и списков.

#### Спецификация TO-BE (3-Колоночный Операторский Инбокс уровня Intercom / Linear Inbox)
- **Гибкая 3-колоночная сетка на всю доступную высоту (`h-full min-h-0`, 0 хардкода `780px`!):**
  1. **Левая колонка (`300px`, виртуализированный список):** единый инбокс всех каналов (`Telegram`, `WhatsApp`, `ВКонтакте`, `MAX`, `Звонки АТС`) с аккуратным монохромным мини-значком канала (не цветной светофор!), фильтром `Непрочитанные | Мои | Бот | Все` на `<DenteSegmented>`, превью последнего сообщения и мягким SLA-индикатором ожидания ответа (`> 5 мин`).
  2. **Центральная колонка (`flex-1`):** чистый поток сообщений с разделителями дат, вложениями (рентген/фото открываются в лайтбоксе по клику), единой строкой ввода + **панелью быстрых клинических вставок** (`+ Свободные окна`, `+ Ссылка на план`, `+ Счёт СБП`, `+ Адрес и схема проезда`, `/` — вызов шаблона ответа прямо с клавиатуры!).
  3. **Правая контекстная колонка (`300px`, скрывается `< 1280px` в выездной `<DenteDrawer>`):** мини-досье пациента прямо рядом с чатом — ФИО, телефон (быстрое копирование/звонок), баланс/депозит (`<DenteMoney>`), ближайший визит (или кнопка `Записать`), активный 3-Tier план с суммой, история звонков АТС с инлайн-плеером записи (честный Empty State, если АТС не подключена!).
- **Ненавязчивая телефония (Zero Floating Blobs):** при входящем звонке на ресепшене сверху выезжает компактная **Top Ambient Call Capsule** (`44px`, `[Смирнова Е.В. · Первичный · Ответить | Карточка | Тихо]`) — **0 перекрытия контента**, **0 сброса фокуса/черновика**, и **0px шума для роли врача у кресла**!

---

### 11.3. Канбан Лидов и Воронка Куратора (`components/leads/` + `pages/coordinator/pipeline/`)

#### Диагноз AS-IS
- **`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, НУЖНА УНИФИКАЦИЯ И ЧИСТКА]`:** [LeadsKanbanBoardGrid.tsx:55-85](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/leads/kanbanView/LeadsKanbanBoardGrid.tsx#L55-L85) и [LeadKanbanColumnHeader.tsx:28-95](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/leads/kanbanView/LeadKanbanColumnHeader.tsx#L28-L95) уже умеют считать количество и сумму в шапке колонки, отслеживать SLA и распахивать этап в табличный фокус.
- **Найденные дефекты:** (1) в [LeadKanbanColumnHeader.tsx:38-41,80,87](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/leads/kanbanView/LeadKanbanColumnHeader.tsx#L38-L87) — яркие цветные квадраты `style={{ background: col.color }}`, **значок доллара `<DollarSign />` рядом со знаком рубля `₽`** (`$ 150 000 ₽`), пульсация `lead-sla-breached-pulse` и legacy float `revenue.toLocaleString("ru-RU")`; (2) HTML5 Drag-and-Drop не работает на сенсорных планшетах/смартфонах; (3) Канбан лидов и Канбан куратора (`PipelineBoard.tsx`) визуально и структурно дублируют друг друга.

#### Спецификация TO-BE (Unified Clean Kanban & Touch-Ready Board)
- **Единый примитив `<DenteKanbanBoard>`** для Лидов и для Воронки куратора (с общим визуальным языком Linear Board):
  - **Шапка колонки (`--surface-subtle`, 0 цветных кирпичей!):** тонкая цветная точка `8×8px` этапа + название в Sentence case + счётчик капсулой `12` + **чистая сумма воронки в `<DenteMoney kopecks={...} />`** (без `<DollarSign />`!) + тихий SLA-чип (`2 просроч.` без пульсации).
  - **Чистая карточка лида (макс. 4 смысловые строки, 0 нагромождения):** (1) ФИО + источник (`Яндекс.Карты`), (2) суть запроса (`Имплантация 36`, `1–2` строки), (3) сумма оценки в `tabular-nums` + время с последнего контакта (`14 мин`), (4) при hover/тапе — 2 быстрых действия (`Записать`, `Чат`).
  - **Универсальный перенос:** плавный Pointer/Keyboard Drag-and-Drop (с мягким наклоном карточки `rotate(1deg)` и тенью `L3` при перетаскивании) + на мобильном `390px` свайп-переключение колонок на `<DenteSegmented>` и кнопка смены этапа в Bottom Sheet.

---

### 11.4. Прейскурант и Настройки (`components/settings/` — `652` файла / `70К` строк + `components/catalog/pricelist/`)

#### Диагноз AS-IS
1. **0 глобального поиска по 652 файлам Настроек:** в `SettingsView` и `components/settings/` нет единой поисковой строки по параметрам (подтверждено `git grep` = `0`). Администратор или владелец вынужден вручную обходить 10+ вкладок, чтобы найти «НДС», «логотип», «часовой пояс» или «процент врача».
2. **Раздвоение редактора Прейскуранта и отсутствие массовой индексации:** параллельно существуют `PricelistStudioModal.tsx` (с хорошим инлайн-редактированием цены в [PricelistStudioTableView.tsx:122-144](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/catalog/pricelist/PricelistStudioTableView.tsx#L122-L144)) и `OwnerPriceListSection.tsx` в настройках; в таблице `PricelistStudioTableView.tsx:83` нет виртуализации (`items.map`), `pricelistStudio.css` содержит `55 !important`, а при повышении цен на материалы владелец не может массово проиндексировать категорию («Ортопедия +10%, округлить до 100 ₽»).

#### Спецификация TO-BE (Apple System Settings UX + Inline Pricelist Studio)
- **Настройки уровня macOS System Settings / Linear Settings:**
  - Слева (`240px`) — **живой поиск по всем параметрам с индексацией синонимов и транслита** (`сбп`, `qr`, `лого`, `прайс`, `зарплата`, `график`, `телеграм`, `касса`) + 6 чистых разделов вместо лабиринта вкладок: (1) `Клиника и брендинг`, (2) `График и кресла`, (3) `Команда и ставки ЗП` *(скрыт для `solo_doctor`!)*, (4) `Прейскурант и техкарты`, (5) `Касса, документы и печать`, (6) `Интеграции и бэкап`.
  - Внутри разделов — **Apple Grouped Settings Lists** (чистые карточки `rounded-xl border border-[var(--line)]`, тактильные iOS-тумблеры `36×20px`, 0 полых карточек, 0 неоновых колец, 0 слоёных баннеров сверху!).
- **Единый Прейскурант-студия (снос дубля `OwnerPriceListSection` → единый компонент в вкладке и модалке):**
  - Виртуализация `<DenteVirtualTable>` (`<= 35` DOM-строк даже на 2 000 позициях 804н) + мгновенный инлайн-клик по цене, длительности и себестоимости с сохранением по `Enter`/`blur` и авто-пересчётом маржи.
  - **Массовая индексация цен (Bulk Price Adjuster):** выделил категорию или чекбоксы услуг → `Изменить цены (+10% / −5% / +500 ₽)` + `Округлить до 50 / 100 / 500 ₽` → предпросмотр `Старая → Новая` → применение 1 ACID-батчем с `Idempotency-Key` (**строго затрагивает только `service_catalog_items` и новые планы/счета — никогда не переписывает цены внутри уже подписанных `treatment_plans`, абонементов и прошлых визитов!**).

---

### 11.5. Каталог «Мелочей, которые делают софт живым» (Delight & Craft Details)

Именно эти 6 системных деталей создают ощущение софта класса Apple / Linear, к которому персонал привыкает за 1 день и не хочет возвращаться к старым МИС:

| # | Craft-деталь | Статус AS-IS (`[ФАЙЛ:СТРОКА]`) | Каноническая реализация TO-BE (1 примитив на всё приложение) |
|---|---|---|---|
| **1** | **Умные контекстные меню по правому клику (`<DenteContextMenu>`)** | **0 продуктовых меню** во всём `apps/web/src` (все 8 `onContextMenu` — заглушки `e.preventDefault()` в рентгене). | Единый `createPortal`-примитив `<DenteContextMenu>` с хоткей-подсказками справа, авто-флипом от края экрана и поддержкой `Long Press` (450ms + haptic) на iPad/мобильном в **4 горячих точках**:<br>1) **Слот расписания:** `Пациент в кресле`, `Открыть приём`, `Перенести +15/30м`, `Принять оплату`, `Скопировать телефон`, `Освободить в лист ожидания`.<br>2) **Зуб на Wheeler 2.5D:** `Кариес`, `Пломба`, `Коронка`, `Удалён`, `Имплантат`, `Сбросить в норму`, `Добавить в план`.<br>3) **Строка счёта / чека:** `Принять оплату`, `Печать акта A4`, `Отправить QR СБП`, `Оформить возврат`.<br>4) **Строка пациента:** `Открыть карту`, `Записать`, `Начать приём`, `Написать в чат`. |
| **2** | **Сквозной поиск по транслиту, раскладке и телефону** | [patients/patientSearch/keyboardTranslit.ts:1-54](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/patients/patientSearch/keyboardTranslit.ts#L1-L54) работает отлично (`bdfyjd → иванов`, `shch → щ`, `ё → е`), **но заперт только в `patients/patientSearch/` (3 файла)!** | Вынести `keyboardTranslit.ts` + нормализатор телефонов (`8916...` / `916...` / `+7 (916)...` → единый ключ `7916...`) в `lib/search/smartClinicSearch.ts` и подключить **во ВСЕ 6 точек поиска**: `Omnibar (Ctrl+K)`, Картотека пациентов, `QuickBookingDrawer`, Прейскурант, Омниканальный чат и Поиск по Настройкам! |
| **3** | **Единые умные маски ввода (`<DenteMaskedInput>`)** | Разрозненные ручные `replace` и сырые `<input type="text">` без авто-нормализации при вставке из буфера. | 1 хук/компонент поверх `<DenteInput>` с умной вставкой (`onPaste`):<br>• **Телефон:** вставка `8 (916) 123-45-67`, `+79161234567` или `9161234567` мгновенно форматируется в `+7 (916) 123-45-67`.<br>• **Деньги:** ввод `12500` на лету форматируется с неразрывными пробелами `12 500 ₽`, отдавая в бизнес-логику строго целые копейки `1250000`.<br>• **Даты (`ДД.ММ.ГГГГ`), СНИЛС (`___-___-___ __`), ИНН (`10/12` цифр):** с мягким перепрыгиванием разделителей и без потери позиции каретки. |
| **4** | **Мгновенное копирование (`<CopyableValue>`)** | Телефоны, ИНН, номера карт и ссылки требуют ручного выделения мышкой или спамят тостом. | Любой телефон, ИНН, номер счёта/гарантии и ссылка обёрнут в `<CopyableValue>`: тонкая иконка `Copy` появляется при hover; клик копирует в буфер и плавно заменяет иконку на `Check` + мини-тултип `Скопировано` на `1.4s` (0 шумных баннеров!). |
| **5** | **Защита от случайной потери несохранённой формы (`useUnsavedGuard`)** | `beforeunload` есть только в [useVisitSaveUnloadFlush.ts](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/visit/save/useVisitSaveUnloadFlush.ts); закрытие модалки плана/прайса/настроек кликом мимо или `Esc` может молча сбросить правки. | Встроенный проп `dirty={isDirty}` в `<ResponsiveModalSurface>`: если форма не менялась — закрывается мгновенно (`resetDraft()`); если есть несохранённые правки — клинические заметки тихо автосохраняются в черновик, а фин./настроечные модалки мягко возвращают жест свайпа/клика назад и показывают компактный инлайн-бар прямо в футере (`Есть несохранённые изменения · [Сохранить] [Выйти без сохранения]`, **0 `window.confirm`, 0 вторых модалок поверх!**). |
| **6** | **Деликатный звук и тактильный отклик (`SoundFeedbackService` + быстрый Mute)** | [SoundFeedbackService.ts:1-601](file:///C:/Clinic_MVP/dental-crm/apps/web/src/services/audio/SoundFeedbackService.ts#L1-L601) (`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО]`, 0 КБ ассетов Web Audio API) не имеет быстрого переключения громкости/mute в шапке и ролевого профиля тишины. | • Добавить компактную кнопку `Volume2 / VolumeX` внутрь статусной капсулы `AppTopBar` (и нативный `Haptics.impact("light")` через `@capacitor/haptics` на Android/iOS).<br>• **Ролевой профиль тишины:** у врача у кресла — автоматический Mute на звонки/чаты/онлайн-записи (звук только на старт/стоп диктовки и сканер); у ресепшена — деликатный 180ms chime на новую онлайн-запись, входящий чат и подтверждение оплаты. |

### 11.6. Защита от дурака (антипаттерны, строго запрещённые при реализации Волны F11)
- ❌ **ЗАПРЕЩЕНО** оставлять белый фон `bg-[var(--paper)]` вокруг рентген-снимка в Light Mode — полотно диагностики всегда `#090d0c`.
- ❌ **ЗАПРЕЩЕНО** ставить иконку `<DollarSign />` рядом с рублёвыми суммами `₽` (заменить на чистую типографику `tabular-nums` или `Banknote`/`Wallet`).
- ❌ **ЗАПРЕЩЕНО** прибивать чату жёсткую высоту `h-[780px]` или оставлять `onContextMenu` без `createPortal` и проверки границ вьюпорта.
- ❌ **ЗАПРЕЩЕНО** дублировать логику транслит-поиска в каждом модуле — только общий `lib/search/smartClinicSearch.ts`.

---

## РАЗДЕЛ 12. СТРАТЕГИЧЕСКАЯ МАСТЕР-ДОРОЖНАЯ КАРТА ФРОНТЕНДА (NEXT-GEN WAVES `F1 → F11`)

### 12.1. Приоритизация и граф зависимостей волн

```mermaid
flowchart LR
    F1["F1: Data Layer & Modal Unification<br/>(Tier 1 · Фундамент)"] --> F3["F3: Perf, Bundle & Virtualization<br/>(Tier 1 · 4GB RAM Shield)"]
    F2["F2: Design System 1.0 & CSS DAG<br/>(Tier 1 · UI Kit 15 примитивов)"] --> F4["F4: 5 Столпов UX, Onboarding & Hotkeys<br/>(Tier 2 · Клинический поток)"]
    F1 --> F4
    F2 --> F5["F5: Ambient Voice & Единый DENTA AI<br/>(Tier 2 · Голос у кресла)"]
    F1 --> F5
    F2 --> F6["F6: APK Диета, Capacitor v8, Tablet & Порталы<br/>(Tier 2 · Multi-Surface)"]
    F3 --> F6
    F2 --> F9["F9: DataViz 1.0, Графики & Дашборды<br/>(Tier 2 · Вау-эффект Stripe/Apple Health)"]
    F1 --> F9
    F2 --> F10["F10: Visual Craft, GPU Motion, 6 Экранов,<br/>White-Label & Showcase 3-Tier/До-После"]
    F6 --> F10
    F2 --> F11["F11: Swiss Print Kit A4, Рентген 2×1,<br/>3-кол. Чат, Kanban, Настройки & Craft"]
    F3 --> F11
    F4 --> F7["F7: Hygiene, 10 E2E & Visual Harness<br/>(Tier 3 · Анти-регрессия)"]
    F5 --> F7
    F9 --> F7
    F10 --> F7
    F11 --> F7
    F7 --> F8["F8: Polish, 100% Ratchet Burn & Release 2.0<br/>(Tier 3 · Продуктовый блеск)"]
```

| Волна | Приоритет & Факт (`03.12`) | Цель и измеримый KPI (ДО → ПОСЛЕ) | Зависимости от Бэкенда (контракт с API-архитектором) |
|---|---|---|---|
| **F1** | **Tier 1 · ✅ `F1-A/C/D DONE` / `F1-B 90%` (`ModalOrchestrator` split `🔒`)** | **Единый Data Layer & 1 ModalOrchestrator:** `useQuery`: `1 → 49` файлов *(Data Layer Cutover `F1-D` в `HEAD`: `/api/bootstrap`, `ETag /api/catalogs/*`, keyset + `409 Conflict`)*; `loadDashboard()`: `52 → 8 (0 вне settings)`; неселективный Zustand: `79 → 2`; модальных хостов: `5 → 1` *(`ModalOrchestrator` 1106L — нарезка в работе `Horizon-F7`)*; `<GlobalToast>`: `3 → 1`; сырых `dente*` событий: `177 → 6`; 1 Outbox + `ConflictResolutionSheet` (`✅ 6efc5d7477`). | **Бэкенд `2a1fc4585d` ГОТОВ** и подключён фронтом (`F1-D`). |
| **F2** | **Tier 1 · 🟡 PARTIAL (`F2-A/B ✅`, `F2-C 84%`)** | **Design System 1.0 & Настоящий CSS DAG:** `components/ui/`: `0 → 18` примитивов (`1 765` файлов-потребителей); `raw_table`: `99 → 0 ✅`; `raw_button`: `6 227 → 1 051` *(остаток `Slice 5`: `schedule` 422, `imaging` 146)*; `24/24` zero-tolerance правил `ui-purity` = `0` *(остались `60` `clinical_admin_secret_leak` + `27` `inline_style_token_bypass`)*; `!important`: `6 060 → 5 678`. | Нет (чистый фронтенд). |
| **F3** | **Tier 1 · ✅ `DONE (HEAD)`** | **Performance, Bundle Diet & Виртуализация:** `workspace-ui-labels` `8062.3 KB → 0 KB`, entry `247.2 → 36.4 KB` (`12.8 KB gz`), 7 доменных чанков `vite.config.ts` (`314→221`, `0` циклов), `DenteVirtualList`, `WebGlContextLeaseManager` (`max=1`), снос `decimal.js`/`react-rnd`/`hammerjs`/`useDynamicVirtualizer`, `110/110 + 8/8 PASS` и `16/16` 4-State PNG `ACCEPT`. **Минор-хвост:** дожиг `framer-motion` в `11` файлах (`Omnibar`/`leads/*`). | Подключено к `/api/catalogs/*` (`F1-D`). |
| **F4** | **Tier 2 · ✅ `DONE` (`S2-B` + `Horizon-F4`)** | **Клинический UX 5 Столпов & Power-User Hotkeys:** `ClinicLaunchWizard` закрыт в `S2-B`. В `Horizon-F4` (`VisualQA R2 12/12 ACCEPT`): `hotkeyScopeRegistry.ts`, `ClinicalGuidanceModal` (`Shift+?`/`F1`), `CitoEmergencyIntakeModal` (фикс `VisitView` `patients[0]`, IDB outbox), фиксы `AppTopBar` (`1440/390`). | Batch-эндпоинты и идемпотентные CITO/визит маршруты подключены. |
| **F5** | **Tier 2 · 🟡 PARTIAL (`88%`, `e2fc2fa2ce`)** | **Ambient Voice-First & Единый DENTA AI:** `<DentaAssistantDrawer>` (`581L`) + `<AmbientVisitBar>` (`311L`) + 3 среды + Gemini-голос в `HEAD`. **Остаток:** снести живой реликт `ChairsideCopilotHUD.tsx` (`460L`, `*Rub`) из `CopilotGlobalModals.tsx` и осиротевший `CopilotDdiSafetyCard`. | Закрыто в `Horizon-V1` + `e2fc2fa2ce`. |
| **F6** | **Tier 2 · ✅ DONE (`97%`, `121953f7fa`/`0bff19f7a5`)** | **APK Диета, Capacitor v8, Tablet & Порталы:** `apps/web/public/` `474.67 → 1.53 МБ` (`-99.7%`), Capacitor v8 + 9 плагинов, Tablet Chairside (`07-tablet-chairside.css`), `PublicPortalSurfaceContainer` (`18.9 КБ` gz), `BroadcastChannel`. **Минор-хвост:** `modalBackStack` внутри `ResponsiveModalSurface.tsx`. | Закрыто (`publicAssetsRoutes` в `121953f7fa`). |
| **F9** | **Tier 2 · 🟡 PARTIAL (`72%`, `098fabbc6c`/`6054b4abc8`)** | **Data Visualization 1.0, Графики & Дашборды (Ось 8):** `F9-A` (`ui/charts`) готова; `F9-B` закрыла **4 из 6** графиков (Финансы, Кресла/Неявки [`ChairOccupancyReport` 827L], Воронка, ROMI). **Остаток:** подключить **`DenteComposedPnlChart`** в `PnlRevenueSection` (убрать `box.boxType` и `*Rub`) и **`DenteSparkline`/30-дн. график** в `DoctorShiftEarningsCard`/`ShiftView`; убрать дубль `recharts` из корневого `package.json`. | Закрыто в `B3-B` (`timeseries[]`, `my-earnings?range=30d`). |
| **F10** | **Tier 2 · ✅ `F10-A & F10-B DONE` (`HEAD`)** | **Visual Craft (`F10-A`), White-Label & Showcase (`F10-B`):** оба пакета в `HEAD` (`ClinicBrandingProvider`, `PatientShowcaseStudio`, `BeforeAfterSplitSlider`, чистый `PublicBudgetSignPage` `266L`, `35+7 PASS`, `10/10` PNG `ACCEPT`, `02-motion.css`, `EmptyStateIllustrations`, Schedule Craft `12/12` PNG). **Минор-хвост:** подключить `ClinicBrandingProvider` в `DentePrintHeader`. | Закрыто (`routes/settings/brandingRoutes.ts`). |
| **F11** | **Tier 2 · ✅ `A / B / C ALL DONE`** | **Swiss Print Kit (`F11-A`), Спецпространства (`F11-B`) & Delight (`F11-C`):** **`A` (`HEAD`, `VisualQA-F11A R2 16/16 ACCEPT`, `93/93`):** `DentePrintEngine` (`0` `window.open`, `useShallow` + `ClinicBrandingProvider`), единый `06-print-a4.css`, чистка `SOAP`/ALL CAPS/тёмного печатного листа. **`B` (`HEAD`, `VisualQA-F11B R3 18/18 ACCEPT`, `54/54`):** Darkroom `2×1`, 3-кол. Чат, `DenteKanbanBoard`, `BulkPriceAdjusterSheet`. **`C` (`Delight Layer`, `Horizon-F4`):** **`✅ DONE`** (`DenteContextMenu`, `smartClinicSearch`, `DenteMaskedInput`, `CopyableValue`, `useUnsavedGuard`). | `POST /api/pricelist/bulk-adjust` готов и подключён. |
| **F7** | **Tier 3 · ⏳ OPEN (`5%`)** | **Инженерная гигиена, 10 E2E & Visual Harness:** `visual-harness.mjs` не создан; `623` capture-скрипта (`1 940` всего в `scripts/`); `docs/proofs/` вырос до `1.67 ГБ` (`8 582`f); `38` корневых `ctPlanning*.ts`; `3` дубля `tests/e2e/`; `1` проект в `playwright.config.ts`. | Детерминированный `db:seed:e2e`. |
| **F8** | **Tier 3 · 🟡 IN PROGRESS (`25%` — 6Г = 0)** | **Финальный Burn-Down и Релиз 2.0:** `phantom/source-grep/weak-only = 0 ✅`! **Остаток:** `308` файлов `> 450L` (`19 > 800L`), `quality-ratchet = 8 875`, перепрогон 70-Screen X-Ray (`275` записей в `DEFECT_LEDGER.json`) до `0` блокеров + `?perf_tier=potato`. | Синхронная приёмка Release 2.0 (15 DoD-гейтов). |

---

### 12.2. Готовые технические задания (Агент-Спецификации для будущих воркеров)

Каждая волна ниже разбита на атомарные параллельные пакеты (под правило роя `<= 6` воркеров, ветка `main`, без пересечения по файлам), с чётким контрактом приёмки, чтобы любой будущий агент-исполнитель мог стартовать без догадок и не накосячить:

#### Пакет `F1-A` — Фундамент React Query + Реестр ключей + Идемпотентные мутации — `✅ DONE (098fabbc6c)`
- **Реализованные файлы:**
  - `apps/web/src/lib/query/clinicQueryKeys.ts` (`["clinic", orgId, domain, ...]` с `bootstrap`, `schedule.range`, `patients.list/detail/timeline`, `visit.detail/odontogram`, `billing.patientLedger/cashShift`, `catalogs.services/icd10/templates`, `isPersistableClinicQueryKey`, `resolveActiveClinicQueryOrgId`)
  - `apps/web/src/lib/query/useClinicQuery.ts` (`useClinicQuery`, `fetchClinicQueryData`, `createCombinedAbortSignal` поверх `AbortSignal.timeout`/`AbortSignal.any`, `denteClinicalReadHeaders` + `parseJsonEnvelope`)
  - `apps/web/src/lib/query/useClinicMutation.ts` (`useClinicMutation`, `executeClinicMutation`, `Conflict409Error` с `serverEntity`/`serverUpdatedAt`, единый RFC 9562 UUIDv7 `Idempotency-Key` на ретраях, в Outbox и при повторе из тоста, офлайн-политики `enqueue_outbox` / `online_only_with_retry_toast`, точечная инвалидация `clinicQueryKeys`)
  - `apps/web/src/lib/query/idbQueryPersister.ts` & `apps/web/src/lib/query/index.ts` (нативный IDB-адаптер с дебаунс-батчингом без `@tanstack/query-persist-client-core`, фильтрацией только `schedule.range`/`catalogs.*`/`bootstrap`, обработкой просроченных/битых записей и `clearOrgQueries`)
  - `apps/web/src/lib/queryClient.ts` (`initDenteQueryPersistence`, `clearClinicQueryCache`, подключение к `DenteQueryClientProvider`)
  - `apps/web/src/lib/apiAuthFetch.ts` (удалён подпольный кэш каталогов `apiCacheEngine`, удалена генерация нового `UUIDv7` поверх переданного `Idempotency-Key` на ретраях, горячий `localStorage.getItem` заменён на in-memory кэш с `storage`/`dente:auth-changed` слушателями, строгий приоритет `staffToken || clinicToken` в `Authorization`, добавлены `AbortSignal.timeout` и `fetchApiJson` с `unwrapApiEnvelope`)
  - `apps/web/src/lib/query/__tests__/clinicQueryLayer.test.ts` (реальные тесты на `QueryClient`, `DenteQueryClientProvider`, `executeClinicMutation`, IDB-транзакции и `apiAuthFetch`)
- **Замеры ДО → ПОСЛЕ:**
  - Ошибки `tsc -p apps/web/tsconfig.json --noEmit` в скоупе `F1-A`: `0` (единственная ошибка в репозитории — предсуществующая в стоп-зоне `importWorkflowHelpers.ts:4`)
  - Тесты `clinicQueryLayer.test.ts` + регрессия (`apiAuthFetch`, `globalFrontendArchitectureWave8`, `protectedApiFilesReachTheBrowser`, `syncEnginePullHydration`, `apiCacheEngine`): `53/53 PASS` (`18/18` сьютов, `0` fail, `0` skip)
  - `check:fetch-response` (`10374` файлов) = `Exit 0`, `check:ui-purity -- --ratchet --no-tighten` (`8142` TSX/JSX, `1287` CSS) = `0/24` (`Exit 0`), `check:ratchet -- --no-tighten` = `Exit 0` (`type-assertion 6060 -> 6059`, `TOTAL DEBT 8422 -> 8405`), `check-staged-safety.mjs` по файлам `F1-A` = `Exit 0`.
- **Критерий приёмки:** unit-тесты на реальном `QueryClient` + реальном `useClinicMutation` доказывают: (1) один и тот же `Idempotency-Key` уходит на всех ретраях; (2) при `navigator.onLine === false` мутация ложится в Единый Outbox с человеческим описанием; (3) при успешной мутации инвалидируются только целевые `clinicQueryKeys`, а не `loadDashboard()`.

#### Пакет `F1-B` — Снос 5-главой модальной гидры и 79 неселективных Zustand `✅ DONE`
- **Файлы создания:** `apps/web/src/store/modalOrchestratorStore.ts` (`useModalOrchestratorStore`, `Max Modal Depth = 1`, `LIFO backStack`, `draftResetNonce` при закрытии/смене пациента, URL sync), `apps/web/src/store/appSessionBridgeStore.ts`, `apps/web/src/app/ModalOrchestrator.tsx` (`lazyWithRetry` для всех студий, 0 статических импортов, 1 точка монтирования в `AppShell.tsx`, `HonestStudioPatientPicker`), `apps/web/src/components/finance/doctorPayoutWallet/DoctorWalletOverlayModal.tsx` (`ResponsiveModalSurface` + `parseJsonEnvelope`), `apps/web/src/app/__tests__/ModalOrchestrator.test.tsx`.
- **Файлы удаления (`022b36e102`, 57+ legacy-файлов):** `apps/web/src/appModules/AppDirectModals.tsx`, `AppDirectSpecialtyModals.tsx`, `apps/web/src/components/appLayout/AppModalsContainer.tsx`, `apps/web/src/components/appLayout/modalsContainerModules/standalone/**/*`, `DirectShiftLauncher.tsx`, `AppToastPortal.tsx`.
- **Файлы правки:** `apps/web/src/lib/clinicEventBus.ts` (типизированная in-memory шина, сняты `LEGACY_EVENT_MAPPERS`), `apps/web/src/AppShell.tsx` + `apps/web/src/appModules/AppNavigationShell.tsx` (единый `<GlobalToast />` + `<ModalOrchestrator />`), `apps/web/src/router/routeResolver.ts`, все 79 prod-вызовов неселективного Zustand (`79 → 0`) и все prod-диспатчи/слушатели `dente*` `CustomEvent` (`83 → 0` файлов, `177+ → 0`), плюс фикс Sentence case и sticky overlap в `DoctorWalletBalanceHeader.tsx` + `payoutStyles/*.css` и расширений импорта у 3 модалок (`check:doors = 0`).
- **Замер и статус ДО → ПОСЛЕ:** модальных хостов `5 → 1`, `<GlobalToast>` `3 → 1`, `PROD STORES()` `79 → 0`, `PROD DISPATCHES` `83 → 0`, `PROD LISTENERS` `→ 0`; `tsc -p apps/web/tsconfig.json --noEmit` = `0`, `check:doors`/`check:ui-purity` (`0/24`)/`check:buttons`/`check:css-tokens`/`check:react-hooks`/`check:encoding`/`check:fetch-response`/`check:ratchet -- --no-tighten` = `0`, 4-State PNG `docs/proofs/f1b-modal-orchestrator/*.png` (PC/Mob Light/Dark, X-Ray `0 blockers / 0 warnings`, проверены лично через `read_file`); последующим фиксом (`Fixer-ShellXRayModalBlockersAndOutboxTests`) сняты Suspense-коллизии под модалками в `AppShell.tsx`, выделен `apps/web/src/app/modalOrchestratorHelpers.ts` (`TS2322 -> 0`), добавлен `mobileTitle` в `ResponsiveModalSurface.tsx` и фильтрация окклюзии в `dom-xray-probe.mjs` (+8/8 PNG в `docs/proofs/f1b-modal-xray/`).

#### Пакет `F1-C` — Единый Outbox v5 + `ConflictResolutionSheet` `✅ DONE (6efc5d7477)`
- **Файлы правки:** `apps/web/src/services/sync/conflictResolver.ts` (чанкованная персистенция `conflictAuditTrail` в едином `dente_clinic_outbox_v1` `clinical_cache` + `loadConflictAuditTrailFromIdb` / `flushConflictAuditTrailPersistence` / `clearConflictAuditTrailAsync` + `calculateAppointmentConflictDiff` / `mergeAppointmentConflictRecords`, сняты `as Record`), `apps/web/src/store/offlineStore.ts` (исправлен инкремент `metrics.totalDrafts` при overwrite существующего `draftKey` + `removeMutation`/`retryMutation`, сняты `as` касты), `apps/web/src/components/sync/OfflineSyncGuardModal.tsx` (убран `setInterval(3000)` и техжаргон `L{lamportTime}`/`activeTier`/`indexeddb`/`043/у`, единая очередь `dente_clinic_outbox_v1`, 1 Primary CTA `#0d9488`, UI Kit `ResponsiveModalSurface`/`DenteSegmented`/`DenteCard`/`DenteBadge`/`DenteStatusBanner`, интеграция `ConflictResolutionSheet` при `Max Modal Depth = 1`), `apps/web/src/components/sync/OfflineMutationQueueViewer.tsx` (человекочитаемый пациент/услуга/зубы/`DenteMoney` вместо UUID и `JSON.stringify`, `Secondary`/`Ghost` кнопки `Повторить`/`Удалить`/`Сверить`), `apps/web/src/components/sync/__tests__/NetworkStatusIndicator.test.tsx`.
- **Файлы создания:** `apps/web/src/components/sync/ConflictResolutionSheet.tsx` (2-колоночный diff «Моя запись» vs «На сервере» поверх `calculate043ClinicalDiff`/`calculateAppointmentConflictDiff` и `createConflictPayloadFrom409Error` с кнопками `Оставить мою` / `Объединить оба текста` / `Принять сервер`, `BottomSheet` на `<768px`), `apps/web/src/components/sync/index.ts`, `apps/web/src/components/sync/__tests__/f1cOutboxAndConflictResolution.test.tsx`, 8 PNG 4-State Visual Proof в `docs/proofs/f1c-outbox-conflict/`.
- **Замер и статус:** `47/47 PASS` (`10/10` сьютов, вкл. `f1cOutboxAndConflictResolution` `5/5`), `tsc` в файлах `F1-C` = `0`, `check:ui-purity` (`0` строгих нарушений, `raw_button 6227→6201`), `check:buttons`/`css-tokens`/`fetch-response`/`encoding`/`ratchet -- --no-tighten` = `0`, 8/8 4-State PNG (`>=40KB`, 0 X-Ray блокеров, отсмотрены через `read_file`).

#### Пакет `F2-A` — Настоящий 6-слойный CSS DAG + Единый `01-tokens.css` `✅ DONE (022b36e102)`
- **Файлы создания:** `apps/web/src/styles/index.css` (`@layer tokens, base, legacy, components, utilities, overrides;`), `apps/web/src/styles/layers/01-tokens.css` (единые light/dark и 10 тем токены с `--primary: #0f766e` [`CR=5.47:1` WCAG AA/UI X-Ray], `--primary-fg: #ffffff`, `--accent-text: #2dd4bf` только для текста, изумрудно-графитовый dark `#0b1110`/`#111918`/`#15211f` без `#1e293b`/`#0f172a`, `--z-sticky: 20`..`--z-toast: 200`), `apps/web/src/styles/layers/02-base.css` (`@layer base`, `.low-spec-mode`, `.print-paper-sheet`, 0 глобального `pointer: coarse`), `scripts/tests/cssDagAndTokensLayer.test.mjs`.
- **Файлы правки/удаления:** заменены 30 CSS-импортов в `main.tsx` на 1 `import "./styles/index.css";` (убран `import "./theme.css"` из `AppShell.tsx`); legacy глобальные стили обёрнуты в `@layer legacy`, `uiPrimitives.css` и `chartsTokens.css` в `@layer components`; вынесены `cbctTunerStyles.css`, `rvgCapture.css`, `hotFolderIntake.css`, `mobileRadiology.css`, `sanpin.css`, `imaging-mpr.css`, `ct-planning.css`, `dicom-capabilities.css`, `dicom-workstation.css`, `mpr-crosshairs.css` в lazy-компоненты; удалены по 2FP дубли `styles/tokens.css`, `styles/modules/dente/tokens.css`, `styles/token-aliases.css`, `src/theme.css`, `public/dente-preview.css` (1.53 МБ), `premiumThemeOverrides.css`, `premiumThemePastels.css`, `premiumThemeDeepPalettes.css`; обновлены `check-css-tokens.mjs`, `check-button-styles.mjs`, `theme-contrast-guard.test.mjs`, `themeContrastGuard.test.ts` (48/48 замеров `>= 4.5:1`), `themeTokenSpecificity.test.ts`, `uiPrimitivesBrowserXray.test.mjs`, `denteChartsBrowserXray.test.mjs`, `smoke-workspace-shell-source.mjs`.
- **Замер и статус:** `check:css-tokens` = 0, `check:buttons` = 0, `check:ui-purity` = 0/24 правил (остаток `raw_button`/`raw_table` переходит в `F2-C`), `index-*.css` `1,538,246 B raw / 203,830 B gzip` -> **`1,471,685 B raw / 191,900 B gzip`** (`-66.5 KB` raw / `-11.9 KB` gzip; дальнейшее сжатие `< 300 KB` за счёт переноса legacy view-модулей на ленивую загрузку и UI Kit в `F2-C`/`F3`); 4-State Browser X-Ray (`uiPrimitivesBrowserXray`, `denteChartsBrowserXray`, `#waiting-lounge` в `scratch/f2a-css-dag/`) проверены.

#### Пакет `F2-B` — Primitives-First UI Kit (`apps/web/src/components/ui/` — 15 примитивов) `✅ DONE (098fabbc6c)`
- **Файлы создания:** `uiPrimitives.css` (`@layer components`, `z-20..200`, 0 `(pointer: coarse)`), `index.ts`, `DenteButton.tsx`, `ResponsiveModalSurface.tsx` (с `createPortal`, `useId`, встроенным `useModalA11y` + возвратом `previousActiveElement` + LIFO `Escape` + `pushModalBackHandler` для Android, 1 `[X]` через CSS `order`), `DenteInput.tsx` (с `voiceContext`), `DenteTextarea.tsx`, `DenteSelect.tsx` (`createPortal`), `DenteSegmented.tsx`, `DenteBadge.tsx`, `DenteCard.tsx`, `DentePopover.tsx` (`createPortal`), `DenteEmptyState.tsx`, `DenteMoney.tsx` (`BIGINT`/копейки, `null → "—"`), `DenteSkeleton.tsx`, `DenteDrawer.tsx`, `DenteVirtualTable.tsx` (`DenteVirtualTable` оконная виртуализация + мобильный `GroupedList`), `DenteStatusBanner.tsx`, плюс `uiPrimitivesInquisition.test.tsx` (`6/6 PASS`) и `uiPrimitivesBrowserXray.test.mjs` (`4-State Chromium X-Ray PASS`, 0 `tsc` в `components/ui/`, 0 `check:ui-purity`, 0 `check:buttons`).
- **Критерий приёмки:** unit-тесты на a11y/focus-trap/keyboard/portal/money-formatting + 4-State визуальный пруф витрины примитивов + добавление ratchet-правила в `check-ui-purity.mjs` на запрет новых сырых модалок/кнопок вне `components/ui/`.

#### Пакет `F2-C` — Полный Strangler-перевод ВСЕХ экранов, студий, порталов и модалок на `components/ui/` + пошаговый 4-State визуальный контроль (`Срез 1 ✅ DONE`, `Срез 2 ✅ DONE`, `Срез 3 ✅ DONE`, `Срез 4 ✅ DONE`)
- **Строгий порядок миграции UI Kit (`00_MASTER_EXECUTION_ORDER.md`):** после уже завершённых `F1-A` (`098fabbc6c`), `F2-B` (`098fabbc6c`), `F2-A` (`022b36e102`), `F1-C` (`6efc5d7477`) и **`F1-B`** закрыты **Round 2 визуальная верификация (`001..008`, `32/32` PNG, `38` улучшений, `95/101` закрыто в R1, `39` активных по R2)** и **полный 70-Screen DOM X-Ray (`70/70` целей / `276/276` кадров: `1/70` зелёная цель `081`, `23/276` зелёных кадров, `236` дефектов `VAP-XRAY-0001..0236` в [`DEFECT_LEDGER.json`](file:///C:/Clinic_MVP/dental-crm/docs/audits/visual-pipeline/DEFECT_LEDGER.json) и [ROUND_2_REPORT.md](file:///C:/Clinic_MVP/dental-crm/docs/audits/visual-pipeline/ROUND_2_REPORT.md))**, после чего волной **`F2-C` (Срез 1 → Срез 2 → Срез 3)** все экраны переводятся на `components/ui/` с обязательной затяжкой `check:ui-purity --ratchet` и пошаговым 4-State Visual Proof.
- **Фактический срез ДО для Среза 1 (`Scout-F2C-Slice1`, 02.12.2026):** глобально `raw_button_outside_ui_kit = 6201 / 6227`, `raw_table_outside_ui_kit = 99 / 99`; по 5 доменам Среза 1 — **`926` кнопок + `28` таблиц**: `Inventory` (`175+6`), `SanPin` (`190+11`), `Documents` (`202+9`: `7` A4 в `professionalA4/*` с обрезанием `stages.slice(0,2)` переводятся на `.print-paper-sheet`, `2` UI-таблицы в `RadiationDoseTable`/`SickLeaveRegistrySection` + `DocumentRegistryTab` -> `DenteVirtualTable`), `Lab` (`158+1`, портал для `LabOrderRowActionsMenu`, сплит `DentalLabStudioModal` 864L, сохранение `LabOrdersPage.tsx` и `formatLabOrderDisplayNumber`), `Shell+Copilot` (`201+1` + снос 604L мёртвого сироты `styles/modules/sidebar.css` + чистка `dente/sidebar.css` `!important`/`#2dd4bf`). Критические находки Среза 1 к обязательному сносу: **5 утечек `denteAdminSecretRequestHeaders()`** в `sanpin/retroactive/retroactiveSaveAction.ts`, `autoclaveApiActions.ts`, `psoApi.ts`; вложенный `<button>` в `<button>` в `InventoryConfirmDialog.tsx`; `crypto.randomUUID()` + `<style>!important</style>` в `SanPinSterilizationJournal`; ALL CAPS + `bg-[var(--teal)]` в `SickLeaveElnModal.tsx:44` + `Stages` обрезка в A4.
- **Файлы правки/удаления:** волновой перевод с сырых `<button>`, ad-hoc `*Modal` и не-виртуальных `<table>` на примитивы `components/ui/` и удаление legacy CSS-монолитов (`treatment-plans.css`, `pricelistStudio.css`, `sidebar.css`) — **Срез 1 (Тяжёлые таблицы & Каркас):** `Inventory` (6 таблиц), `SanPin` (11 таблиц), `Documents` (9 таблиц), `LabOrdersPage`, `AppTopBar` / `Copilot`; **Срез 2 (Горячие клинические экраны):** `ShiftView`, `ScheduleView` (`458` кнопок), `VisitView` (`481` кнопка + клинические модули), `PatientsView`, `TreatmentPlans`, `Cashbox`/`Finance`; **Срез 3 (Все остальные экраны без единого «забытого» раздела):** `Settings`/`Onboarding` (`642` кнопки), `Imaging`/`Radiology`/`Scanner`/`Photography`/`Diagnostics` (`660` кнопок), `Hygiene`, `Implants`, `Insurance`, `Warranty`, `Recalls`, `Payroll`, `Communications`/`Chat`/`CRM`/`Leads`/`Loyalty`/`Marketing`/`Analytics`, `Catalog`/`PricelistStudio`, `EGISZ`/`MDLP`/`Integrations`/`Tasks`/`Notifications`/`Knowledge`/`Guidance`, `Portal`, `DoctorPortal`, `Booking`, `Lounge`, `Auth`, `Desktop`.
- **Обязательный визуальный контроль на КАЖДОМ шаге `F2-C` (без исключений):** ни один переведённый на примитивы экран/шаг НЕ принимается без живого прогона `check:ui-xray` и свежих 4-State скриншотов (`1440×900` Light/Dark + `390×844` Light/Dark) **ПОСЛЕ финальной правки**, лично открытых через `read_file` на отсутствие разнобоя высот (`36px`/`44px`), смешанных старых/новых кнопок, клиппинга `...`, утечек `z-index`/порталов и 0px `overflow-x`.
- **Критерий приёмки:** остаток сырых `<button>` (`6 227 → 0`) и `<table>` (`104 → 0`) по ВСЕМУ `apps/web/src/**` закручен храповиком до `0`; `check:ui-xray` (все ~70 целей `SCREEN_TARGETS`), `check:ui-purity`, `check:buttons` и `check:css-tokens` = `0`.

#### Пакет `F3` — Performance Budget, Разрушение 7.9 МБ чанка и 100% Виртуализация
- **Файлы правки:**
  - Выяснить и разорвать круговую связку, слившую `7.9 МБ` в `workspace-ui-labels-*.js`; переписать `apps/web/vite.config.ts` с 50+ микро-чанков на 7 доменных чанков.
  - Перевести `PatientsMasterList.tsx`, `InvoicesView.tsx`, `FinanceLedger.tsx` (плюс заменить `safeCatalog.find` на `Map`), `InventoryView`, `PricelistStudio`, `DocumentsView`, `AuditLogsPanel` на `<DenteVirtualTable>` / `<DenteVirtualList>` (`useInfiniteQuery`, реализовано в `F3` без тяжёлых внешних зависимостей; для списков с переменной высотой в `v3` добавляется `ResizeObserver`), удалить `useDynamicVirtualizer.ts` и все кнопки «Показать все».
  - Убрать `framer-motion` из `Omnibar.tsx` (и удалить неиспользуемые `decimal.js`, `react-rnd`, `hammerjs` из `apps/web/package.json`).
  - Снять `backdrop-filter` с корневой `<section class="workspace">`; починить `profileEvaluator.ts:267-268` (`readNavigatorConnection()`), `lanHeartbeatEngine.ts` (`clearInterval`), 3 утечки `URL.createObjectURL`, и добавить `WebGlContextLeaseManager` (макс. 1 активный 3D-контекст + очистка текстур в `dental3dDisposal.ts`).
- **Критерий приёмки:** Initial JS `<= 220 KB` gzip, Initial CSS `<= 45 KB` gzip, тест на 10 000 пациентов держит `<= 35` DOM-строк в списке при 60 FPS скролле и стабильном JS Heap.

#### Пакет `F4` — 5 Столпов UX, 15-сек Приём Острой Боли (CITO) и `HotkeyScopeRegistry`
- **Файлы создания:** `apps/web/src/lib/hotkeys/HotkeyScopeRegistry.ts`, `HotkeysCheatsheetModal.tsx` (авто-генерация по `Shift+?` / `F1`), `apps/web/src/components/visit/CitoEmergencyIntakeModal.tsx` (15-секундный приём острой боли: 2 поля `ФИО + Телефон` с голосом + чип жалобы → 1 запрос создания пациента и визита без визардов и `disabled` CTA!).
- **Файлы правки/удаления:** удалить 8-шаговый `OnboardingWizardModal.tsx` и оставить 1 канонический **`ClinicLaunchWizard.tsx`** (единый SSOT с `S2-B`, без клона `RapidLaunchWizard`! На `ResponsiveModalSurface`, с селекторами Zustand, 1 Primary CTA/шаг); переписать `useHotkeysController.ts` + 10 разрозненных клавиатурных файлов на `HotkeyScopeRegistry` (`Ctrl+K` всегда открывает `Omnibar`, `Omnibar` запускает реальные формы, а не просто меняет таб); в `VisitView.tsx:70-74` заменить баг `patients?.[0]` на `CitoEmergencyIntakeModal`; добавить соло-переход `Завершить и принять оплату` и пакетные действия (подтверждение дня, пакет первичных документов, Wheeler → 3-Tier).
- **Критерий приёмки:** живой таймер Time-to-Value < 3 мин, старт приёма острой боли CITO за `<= 15 сек`, 0 коллизий `Escape`/`Ctrl+K`/`F1`, 4-State пруфы 5 Столпов.

#### Пакет `F5` — Ambient Voice (Google Gemini) & Единый DENTA Assistant (Agent-First + 3 среды) — `✅ DONE (03.12.2026, VisualQA R2 8/8 ACCEPT, 232+75 PASS)`
- **Файлы правки/удаления:** слить `ChairsideCopilotHUD.tsx` и `CopilotStudioModal.tsx` вокруг `<DentaAssistantDrawer>` (основной режим **`Агент`** на ReAct-харнессе с инструментами + редкий режим **`Чат`**) и `<AmbientVisitBar>` (`44px` полоса в шапке `VisitView` без перекрытия одонтограммы); проверить и дочинить готовый голосовой пайплайн **Google Gemini Live BiDi / Gemini Audio** (`speechLive.ts`, `geminiBidi/`, `UnifiedAudioClient`, `useUnifiedDictation.ts` — выжечь `adminSecret` / `clinicalAdminSecretSession`); внедрить явную 3-ю среду **`android_capacitor`** (`web_browser` [только CRM API, 0 ФС ПК] vs `desktop_native` Electron [полноценный поиск/чтение/патч/запись файлов, логи, диффы, команды ПК] vs `android_capacitor` [CRM + мобильные функции Android, 0 ФС/shell ПК]); удалить хардкодные пресеты (`Кариес 16`, `cabinetNumber="1"`); реализовать inline-diff подсветку `AmbientClinicalProposal` на полях дневника и зубах Wheeler; перевести все мутации ИИ с сырых `CustomEvent` на `useClinicMutation`; убрать плавающий FAB поверх кнопок на `<= 768px`; починить `CopilotThinkingIndicator.tsx:134`.
- **Критерий приёмки:** сквозной Gemini-голос в дневнике, стенографе, ассистенте и `Ctrl+K` заполняет Wheeler + дневник + смету без воды; агентный режим с реальными вызовами тулов и подтверждением в 1 действие гидрирует UI без F5; 3-средовая изоляция прав (`DESKTOP_DENIED` на web/android); 4-State PNG без наезда FAB.

#### Пакет `F6` — APK Диета (`474.67 МБ → 8.81 МБ APK-deflate / 36.32 МБ raw`), Capacitor v8, Tablet Chairside & Порталы — `✅ DONE (03.12.2026, 20/20 PNG ACCEPT + publicAssetsRoutes)`
- **Файлы правки/удаления:** вынесены из `apps/web/public/` папки `radiology/` (`220 МБ → apps/api/data/radiology/`), `models/` (`135.86 МБ → apps/api/data/models/` + `/api/models/:name` on-demand + Cache API + Web Crypto без `node:crypto`/`Buffer` в `opgModelStorage.ts`), удалена `proofs/` (`3.18 МБ`), сжат `auth-art/` (`78.5 МБ → 163.0 КБ` WebP/AVIF + `AuthArtBackground.tsx` без `setInterval`); добавлены `@capacitor/{app,haptics,status-bar,keyboard,splash-screen}` в `apps/web/package.json` и `includePlugins` в `capacitor.config.ts` + `npx cap sync android` (9 плагинов); добавлен `network_security_config.xml` и `#0b1110` вместо `#0f172a`; подключена `captureAndAttachPatientPhoto` в фотопротокол; добавлен Tablet Chairside (`07-tablet-chairside.css`, `768–1180px`) + `TabletPatientHandoffOverlay` с PIN-выходом; убран хардкод `DenteClinicBot` (`telegramBotLink.ts` + `TelegramMiniAppView` + `themeParams`/`BackButton`/`MainButton`); подключён двусторонний `BroadcastChannel("dente-patient-display")`; изолирован `PublicPortalSurfaceContainer.tsx` + `portalLightweight.css` (`18.9 КБ` gz / `119.6 КБ` raw).
- **Критерий приёмки:** `apps/web/public/` = `1.53 МБ` (`439.10 → 1.53 МБ`), `android/app/src/main/assets/public/` = `8.81 МБ` APK-deflate (`36.32 МБ` raw, `sync-mobile` & `build:mobile` PASS), `95/95` тестов + `4/4` CSS DAG PASS, `check:{fetch-response,dynamic-imports,ui-purity,buttons,css-tokens,react-hooks,encoding}` PASS, `20` PNG (`docs/proofs/f6-apk-tablet/*.png`) отсмотрены через `read_file`. Интеграция `modalBackStack` в `ResponsiveModalSurface.tsx` и перевод `cbctPanoramicMath.test.ts:144` на `apps/api/data/radiology/` переданы L1 из-за стоп-зон.

#### Пакет `F7` & `F8` — Visual Harness, 10+ E2E, Дефрагментация и Финальный Burn-Down
- **Файлы правки/создания:** расширение канонического `.agents/skills/visual-audit-pipeline/scripts/screen-targets.mjs` (`SCREEN_TARGETS` — ВСЕ ~70 экранов, студий, модалок, порталов и empty-стейтов без дублирующих манифестов), `scripts/visual-harness.mjs` / `scripts/check-ui-xray.mjs`, 10+ золотых E2E в `apps/web/tests/e2e/critical/*.spec.ts` под 4 проекта в `playwright.config.ts` (включая сквозные проверки Backoffice: `Lab`, `Inventory`, `SanPin`, `Payroll`, `Documents`, `Settings`, `Imaging`).
- **Файлы удаления/переноса:** `git rm` 1 047 устаревших `scripts/capture_*`/`take_*` и 3 корневых дубля `tests/e2e/*`; перенос 36 корневых `ctPlanning*.ts` в `features/radiology/ct-planning/`; **корневой фикс `MobileTabBar.css` (`@layer components`, снос 12 `body:has(...)` и `#00f0ff`, единый `padding-bottom: calc(56px + env(safe-area-inset-bottom) + 12px)` в `.workspace` при `<= 840px`)** + нарезка `ModalOrchestrator.tsx` (`1 106L → <= 220L + modalRegistry.ts` + 4 доменных рендерера); разбор топ-15 файлов `> 800L` (`useStudioPlanLifecycle.ts`, `odontogramLiveInvoiceCalculations.ts`, `DentalLabStudioModal.tsx`, `useDocumentStudioSignAndIssue.ts`, `PublicBudgetSignPage.tsx`); выжигание фронтового долга `sanitary-baseline.json` (типы, `catch`, `phantom`/`source-grep` тесты) с обязательным одновременным падением `tsc` и счётчиков храповика.
- **Критерий приёмки:** критические E2E зелёные в 4 состояниях против реального PG18; `check:ui-xray --all` зелёный по ВСЕМ целям `SCREEN_TARGETS` (~70 целей, а не только по 5/9/25!); форматирование дат в `clinicTimezone` + очистка `ObjectURL`/`EventSource`/`AbortController`/таймеров; все 15 DoD-гейтов из `GEMINI.md` = `Exit Code 0`.


#### Пакет `F9-A` — Фундамент DENTE Chart System 1.0 (`components/ui/charts/` + палитра данных) — `✅ DONE [pending commit by L1]`
- **Файлы создания:** `apps/web/src/components/ui/charts/DenteChartCard.tsx` (KPI + дельта + `<DenteSegmented>` + Mobile Touch Scrubber + Empty State), `DenteChartTooltip.tsx` (стекло + `BIGINT` копейки), `DenteSparkline.tsx` (0-dep SVG), `DenteProportionBar.tsx` (0-dep), `DenteFunnelChart.tsx` (0-dep), `DenteHeatmapGrid.tsx` (CSS Grid 7×12), `DenteLazyRecharts.tsx` (`React.lazy` обёртки `DenteAreaChart`, `DenteBarChart`, `DenteComposedPnlChart`, `DenteDonutChart` с `useId()` в градиентах и `isAnimationActive={!isLowSpec}`).
- **Файлы правки:** перенести `"recharts": "^3.10.1"` из корневого `package.json` в `apps/web/package.json` (убрать phantom dependency); добавить 5-цветную палитру `--chart-series-1..5`, `--chart-grid`, `--chart-heat-0..4` в `styles/layers/01-tokens.css`; закрепить `chunk-analytics-charts` в `apps/web/vite.config.ts`.
- **Критерий приёмки:** `chunk-analytics-charts` не попадает в initial JS bundle; unit-тесты проверяют уникальность `useId()` в 2+ графиках, форматирование `BIGINT` копеек и отключение анимации при `.low-spec-mode`; 4-State PNG витрины всех 6 типов графиков без клиппинга осей на `390×844`.

#### Пакет `F9-B` — Внедрение 6 клинических графиков в Дашборды и Личный экран врача — `✅ DONE (03.12.2026, VisualQA R2 17/17 ACCEPT, 18/18 PASS)`
- **Файлы правки/удаления:**
  - `ExecutiveFinancialSummary.tsx`: добавить Area+Line график «Выручка vs Прошлый период + План» и `<DenteProportionBar>` оплат; убрать дубли селектора периодов и заливку `bg-[var(--primary)]` с кнопок фильтра.
  - `ChairOccupancyReport.tsx` + `AnalyticsSubDashboards.tsx`: встроить `<DenteHeatmapGrid>` (`7×12`) с переключателем `Загрузка кресел | Неявки` (подключить сиротский парсер `NoShowHeatmapData`!) и сравнительный бар с целевой зоной `65–85%`.
  - `CuratorConversionFunnel.tsx` + `MarketingFunnelStagesChart.tsx` + `MarketingRomiTable.tsx`: заменить плоские текстовые списки на `<DenteFunnelChart>` + ROMI Bar Chart с линией окупаемости `100%`; удалить дублирующие модалки `MarketingDashboardView` (`AnalyticsSubDashboards.tsx:136`, `MarketingRomiTable.tsx:105`) и `ExecutiveAnalyticsStudioModal` дубль.
  - `PnlRevenueSection.tsx`: добавить P&L Waterfall Chart, сжечь капслок (`ИТОГО ВЫРУЧКА`), `text-blue-600`/`text-slate-800`, сырой `box.boxType` и `*Rub`.
  - `DoctorShiftEarningsCard.tsx` + `useDoctorWalletLogic.ts` + `ShiftView`: переписать 180 строк inline-стилей на `<DenteChartCard>` + 3 KPI со `<DenteSparkline>` + 30-дневный Bar+Line тренд заработка врача (с переключателем `Сегодня | Неделя | Месяц` и соло-режимом).
- **Критерий приёмки:** 0 фейковых данных вне `isDemoShowcaseMode()`, 0 `*Rub` в аналитических UI-пропсах, 4-State PNG всех 5 экранов (Финансы, Кресла/Теплокарта, Воронка, ROMI, Заработок врача).

#### Пакет `F10-A` — Visual Craft, 4 уровня света (L0–L3), GPU Motion Kit и 6 Визитных экранов
- **Файлы создания:** `apps/web/src/styles/layers/02-motion.css` (единые кривые `--ease-ios-sheet` / `--ease-snappy` / `--ease-out-expo`, скользящая пилюля `DenteSegmented`, аккордеон `grid-template-rows`, мгновенная деградация `0.001ms` на `.low-spec-mode`), `apps/web/src/components/ui/emptyStates/EmptyStateIllustrations.tsx` (8 тонколинейных SVG `< 2 КБ`, `strokeWidth={1.25}`).
- **Файлы правки/удаления:**
  - Дополнить `styles/layers/01-tokens.css` 4 уровнями поверхностей (`#f7f9f8` Light / `#0a0f0e` Dark + specular `inset 0 1px 0 rgba(255,255,255,0.05)`); унифицировать `strokeWidth={1.75}` в UI Kit; удалить дублирующие `styles/modules/animations.css` и `styles/premiumStyles/premiumAnimations.css`.
  - **Расписание:** вынести `GridAppointmentHoverHud.tsx` в `createPortal(..., document.body)` (убрать сброс `contain`/`overflow` на hover в `AppointmentGridCard.tsx:200-202`), заменить `labOrders.find()` на `Map`, убрать `animate-pulse` с `CITO` и `ScheduleCurrentTimeIndicator.tsx:132`, привести карточки к 3px левому маркеру статуса и штрихованным броням.
  - **Сайдбар и Split-Login + 1-сек PIN у кресла:** перевести `WorkspaceSidebar` на `232px` / `60px` Icon Rail без `296 !important` и градиента на логотипе; зафиксировать диету `public/auth-art/` (`78.5 МБ → < 250 КБ` Light+Dark, 0 `setInterval(60_000)`) и перевести `AuthHub.tsx` на чистый 50/50 Split-Login на ПК (`ClinicBrandingProvider` слева + лёгкий арт справа) с интегрированной **1-сек PIN-панелью переключения врача/ассистента у кресла** (поверх `ChairsideQuickSwitchModal.tsx` + `DoctorPrivacyShield`, без сброса открытого черновика текущего пациента и с мгновенным обновлением `staffToken` + RBAC); объединить 25 `*EmptyState*.tsx` вокруг 1 `<DenteEmptyState>` (0 `backdropFilter`).
- **Критерий приёмки:** `check:ui-purity` = 0, `check:ui-xray` = 0, 4-State PNG 6 визитных экранов проходят 3-Second Squint Test и Portfolio Test; `0` вечных `animate-pulse` в расписании.

#### Пакет `F10-B` — Единый White-Label `<ClinicBrandingProvider>` & Продающий `PatientShowcaseStudio` (3-Tier + Фото «До/После» + DSD) — `✅ DONE (04.12.2026, в HEAD, VisualQA R2 10/10 ACCEPT, 35+7 PASS)`
- **Файлы создания:** `apps/web/src/providers/ClinicBrandingProvider.tsx` (синхронизация с `GET/PATCH /api/settings/branding`, WCAG-проверенные 5 бренд-палитр на 6 клиентских поверхностях), `apps/web/src/features/treatment-plans/showcase/PatientShowcaseStudio.tsx` (единый люксовый режим презентации для Планшета, 2-го монитора и Публичной ссылки), `PhotoToothPinOverlay.tsx` (интерактивные пины зубов на фото ↔ этапы плана), `PatientVisitTimelineStrip.tsx` («Всего 3 визита за 2 недели»).
- **Файлы правки/удаления:**
  - Подключить `ClinicBrandingProvider` в Экран входа, Портал пациента, `PublicBudgetSignPage`, Kiosk, Reception Lounge TV и DENTE Print Kit.
  - Убрать `bg-[var(--primary)]` с переключателя ориентации в `BeforeAfterSplitSlider.tsx:174,186` (→ `<DenteSegmented>`); перевести `DsdAestheticStudioModal.tsx:165-224` с `localStorage` на серверное сохранение ориентиров; пересобрать `PatientPresentationStandaloneView.tsx` поверх `PatientShowcaseStudio` + `BroadcastChannel("dente-patient-display")`.
  - Декомпозировать `PublicBudgetSignPage.tsx` (806L → модули `<= 300L`), удалить хардкодный `PROCEDURE_TITLE_MAP` с `price_implant_straumann` (:101-109) и все `*Rub`-поля, подключить Фото «До/После» + таймлайн + рассрочку + гарантии + QR/подпись.
- **Критерий приёмки:** 0 врачебного шума/себестоимости/микро-расходников в Showcase; 4-State + `1024×768` Tablet PNG; 0 хардкодных брендов имплантов.

#### Пакет `F11-A` — Швейцарская Полиграфия A4 (`DENTE Swiss Print Kit`) — `✅ DONE (03.12.2026, VisualQA R2 6/6 ACCEPT, 14/14 PASS)`
- **Файлы создания:** `apps/web/src/styles/layers/06-print-a4.css` (единый `@media print` в `@layer overrides` с 100% сбросом Dark Mode в `#ffffff`/`#111827`), `apps/web/src/components/print/DentePrintEngine.ts` (печать через скрытый `iframe` без pop-up блокера и с Capacitor-адаптером), `DentePrintDocument.tsx`, `DentePrintHeader.tsx` (логотип + реквизиты из `ClinicBrandingProvider`), `DentePrintTable.tsx` (`tabular-nums`, `thead { display: table-header-group }`), `DentePrintSignatureBlock.tsx` (`break-inside: avoid`), `DentePrintQrFooter.tsx` (векторный SVG QR СБП / гарантии + водяной знак `ЧЕРНОВИК` для незакрытых приёмов).
- **Файлы правки/удаления:** исправить двойные поля в `printMediaOptimization.css:9,92` и жёсткий `height: 297mm` в `printPageLayout.css:55`; убрать синий `#0b1120` в Dark Mode превью (`printPageLayout.css:19`); убрать обрезку `stages.slice(0, 2)` и хардкод `Лист 1 из 2` в `TreatmentPlanSheetPage1.tsx:98,107`; заменить `window.open("", "_blank"); document.write()` (в т.ч. `useDoctorWalletLogic.ts:166`) на `<DentePrintEngine>`; схлопнуть 83 разрозненных `@media print`.
- **Критерий приёмки:** Playwright `page.pdf({ format: "A4" })` тест из Light И Dark Mode доказывает: белый лист `#ffffff`, 0 двойных полей, многостраничный план из 30 услуг не обрезается и повторяет шапку таблицы, водяной знак `ЧЕРНОВИК` виден на незакрытом визите.

#### Пакет `F11-B` — Рентген Darkroom 2×1, 3-Колоночный Чат, Unified Kanban, Поиск Настроек & Прайс
- **Файлы правки/создания:**
  - **Рентген:** перевести `ClinicalImageViewer.tsx:70,77` на постоянную «тёмную комнату» `#090d0c` независимо от темы; добавить в `Imaging2dViewerSection.tsx` режим `1×1 | 2×1 Сравнить | 2×2` с синхронным Zoom/Pan; убрать `export type {} from "./ctPlanningTools"` из `SettingsView.tsx:11`.
  - **Чат и Телефония:** расширить `OmnichannelOperatorDeskView.tsx` до 3-колоночной сетки `h-full min-h-0` (убрать `md:h-[780px]`) с правой карточкой контекста пациента (`PatientChatContextPane.tsx`) и панелью быстрой вставки свободных окон / 3-Tier плана / QR СБП; ввести 44px `TopAmbientCallCapsule` (0 перекрытий, скрыт для врача).
  - **Канбан:** объединить `LeadsKanbanView` и `PipelineBoard` на едином `<DenteKanbanBoard>` (Pointer/Touch + Keyboard DnD); в `LeadKanbanColumnHeader.tsx:38-87` убрать цветные кирпичи, `<DollarSign />` рядом с `₽`, пульсацию SLA и legacy float `revenue`.
  - **Настройки и Прейскурант:** добавить левый `SettingsSearchSidebar` с живым поиском по всем 652 файлам Настроек (6 разделов Apple Grouped List); объединить `OwnerPriceListSection` и `PricelistStudioModal`, перевести `PricelistStudioTableView` на `<DenteVirtualTable>` и добавить `BulkPriceAdjusterSheet` (`+10%`, округление до 50/100 ₽, предпросмотр до/после).
- **Критерий приёмки:** 4-State PNG всех 4 рабочих пространств (включая рентген Darkroom в Light Mode CRM!), 0 горизонтальной обрезки чата на `1366×768`, 0 `<DollarSign>` рядом с `₽`.

#### Пакет `F11-C` — Каталог Craft-деталей живого софта (`Delight Layer`)
- **Файлы создания:** `apps/web/src/components/ui/DenteContextMenu.tsx` (`createPortal`, авто-флип, хоткеи, мобильный Long Press), `apps/web/src/lib/search/smartClinicSearch.ts` (вынос и расширение `keyboardTranslit.ts` + нормализатор телефонов `8916 → +7 (916)`), `apps/web/src/components/ui/DenteMaskedInput.tsx` (умная вставка телефона/денег/дат/СНИЛС/ИНН), `apps/web/src/components/ui/CopyableValue.tsx` (`Copy → Check`), `apps/web/src/hooks/useUnsavedGuard.ts`.
- **Файлы правки:** подключить `<DenteContextMenu>` в `AppointmentGridCard`, зубы Wheeler 2.5D, строки счетов и пациентов; подключить `smartClinicSearch` в `Omnibar`, `QuickBookingDrawer`, `PricelistStudio`, `OmnichannelOperatorDesk` и Поиск по Настройкам; встроить быстрый Mute (`Volume2/VolumeX`) и ролевой профиль тишины `SoundFeedbackService` в `AppTopBar` + подключить `@capacitor/haptics`.
- **Критерий приёмки:** unit-тесты на транслит `bdfyjd → иванов`, нормализацию телефонов, маски денег (выход строго `kopecks`), `DenteContextMenu` позиционирование и `useUnsavedGuard`; 4-State визуальная проверка контекстного меню на расписании и Wheeler.

#### Пакет `F11-D` (`[USER-DIRECTIVE]` `V3-F7`) — КЛКТ 3D-Ядро: Неубиваемая Автодуга, Быстрый КТ-Фокус и Оси Имплантатов Pro
- **Файлы создания:** `packages/shared/src/radiology/implantAxisContracts.ts` (`PlannedImplant3D`, `ProstheticCrownDownConfig`, `ImplantCriticProposal`), `apps/web/src/components/radiology/autoArch/occlusalPlaneRansac.ts` (компенсация Pitch/Roll ±20° + детектор сегментного FOV + подавление металла `>2800 HU`), `apps/web/src/components/radiology/implant/ImplantCentricResliceEngine.ts` (`Implant-Centric 360° Lock` + радиальный реслайс `0..360°` вокруг `axisUnit3D`), `apps/web/src/components/radiology/implant/ImplantCriticGhostOverlay.tsx` (пунктирная Ghost-ось + быстрое применение + `Ctrl+Z`), `apps/web/src/components/radiology/__tests__/cbctAutoArchRobustAndImplantAxis.test.ts` (тесты 6Г на 5 стресс-фантомах: металл `4000 HU`, беззубая челюсть, pitch 15°/roll 10°, малый FOV `5×5 см`, детский прикус + 360° обход + Undo/Redo).
- **Файлы правки/удаления:**
  - Консолидировать автодугу в `cbctAutoArchEngine.ts` + `autoArch/*` (починить инверсию Z в `occlusalZPlaneDetector.ts:64,84,92` и `occlusalPeakUtils.ts:47`, убрать хардкод `[-45,45]`/`+25мм` в `polarRayTracer.ts:43-47`, убрать принудительную симметрию при адентии/малом FOV в `fdiAnchorHarmonizer.ts:56-69`, свести дефолт к **5 магнитным контрольным точкам** с 60 FPS WebGL2 `coarsePreview` в `cbctArchManipulatorRenderer.ts` + `useCbctStudioArchReconstruction.ts`); удалить по 2FP дубль `panoramicArchAutoDetect.ts` / `packages/shared/src/radiology/archDetectEngine.ts` и очистить `043/у`/`804н` из `cbctArchDetectSliceEngine.ts:386-480`.
  - Внедрить быстрый Anatomical Focus в `panoramicCrosshairSync.ts` + `cbctArchFocalTrough.ts` (4 вьюпорта строго по `normal2D`/`tangent2D`, живая толщина без сброса Pan/Zoom); переписать `DicomClippingRoiPanel.tsx` и `DicomClippingControls.tsx` на UI Kit (`createPortal`, 0 `#0b1120/#1e293b`, 0 `zIndex: 10002`); перевести `DentalUniversal3DViewer.tsx:151` с сырого `fetch()`.
  - Починить stale-closure баг в `crossSectionMouseMoveLogic.ts:65-71`; перевести `useCbctStudioModalState.ts`, `panoramicImplantRenderer.ts`, `CbctMprImplantStudioModal.tsx` на `plannedImplants[]` (`±45°`, Crown-Down коронка + шахта винта + MUA `0°/17°/30°`, `Arch-Normal ↔ Implant-Centric 360° Lock`, `Shift` микрошаг `0.1мм/0.25°`, `Ctrl+Z/Y`, 3D-ореол безопасности + линии параллельности мостов/`All-on-4`, убрать бренд `VATECH` из `fastMarchingNerve.ts:238-243`, убрать матрёшку `<DentalLabStudioModal>` и `zIndex: 999999` из `CbctMprImplantStudioModal.tsx:363-386`).
- **Критерий приёмки:** 5/5 стресс-тестов автодуги PASS (`0` инверсий Z, `<= 1.5 мм` ошибка гребня при металле/наклоне/малом FOV), 60 FPS WebGL2 при drag 5 точек, `0` слёта зума при смене толщины фокального слоя, 4-State + `1440×900` Darkroom PNG с Crown-Down коронкой, `Implant-Centric 360°` и Ghost-осью Имплант-Критика.

#### Пакет `F12` (`V3-F8`) — UI под готовые бэкенды `0317 V3-B1` (Мультифилиалка HQ), `0318 V3-B2` (Биржа ЗТЛ) и `WaitingLoungeSignage v3`
- **Мультифилиалка HQ (`0317 V3-B1`, строго `0px` в `solo_doctor` и при `<= 1` филиале):** `BranchContextSwitcher` в `AppTopBar`, консолидированный P&L/ДДС (`/api/network/branches/pnl-consolidated`), филиальные оверрайды прайса (`/api/network/pricelist/overrides/:clinicId` в `PricelistStudioTableView` с бейджем `Общий / Филиал`), межфилиальный клиринг авансов с понятным объяснением ИНН-щита без канцелярита `54-ФЗ`, 2-фазные FEFO-перемещения склада (`/api/network/stock-transfers` с `discrepancy`-актом), единый колл-центр (`networkAvailableSlots`) и 152-ФЗ межорганизационные согласия ЭМК.
- **Цифровая Биржа ЗТЛ (`0318 V3-B2`):** `VitaShadePicker` (оттенки Classical/3D-Master по 3 зонам зуба), потоковое 3D STL/PLY превью модели коронки (`/api/lab-exchange/orders/:id/cad`, `< 15 МБ` RAM, мгновенное одобрение ревизии), 152-ФЗ обезличивание ФИО в портале техника, **живой бейдж `🟢 Коронка в клинике` / `🔴 Задержка ЗТЛ (< 24ч)` прямо на карточке визита в `AppointmentGridCard`** (от `scanLabExchangeSlaAlerts`) и экран Актов сверки `lab_settlement_acts` (`*Kopecks`, гарантийные вычеты).
- **Табло Очереди Холла TV (`WaitingLoungeSignage v3`):** убрать сырой `{item.patientName}` в `BillboardCabinetRow.tsx:39` (строго талон `А-14` / инициалы `Иванов А.`, 0 полных ФИО по 152-ФЗ!), 2-колоночный TV-макет (очередь + портфолио «До/После» + QR Wi-Fi/саморегистрация), офлайн-устойчивость без белых экранов на Android TV-стиках.
- **Критерий приёмки:** 4-State + `1920×1080` TV PNG; `0px` сетевых элементов у `solo_doctor`; живые SUT-тесты на клиринг/VITA/SLA-бейдж/маскировку ФИО на табло.

#### Пакет `F13` (`P0 / UX-RoleScreenAuditAndDoctorShiftPurge`) — Жёсткий ролевой аудит КАЖДОГО экрана, левого меню и будущих командных ролей (координаторы, колл-центр, узкие службы) + снос тупого хардкода

- **Триггер (по живому аудиту экрана `Смена врача` Создателем):**
  1. У роли/перспективы врача (`Д-р Лечащий врач - Кабинет №1`) показана чужая кассово-админская панель `Касса смены и инкассация` (`Наличные в кассе`, `Банковские карты · POS-эквайринг`, `СБП по QR-коду · Комиссия 0.4%`, `Списание депозитов`, `Ведомость смены`, `Наличных к инкассации нет`). Рядовой лечащий врач в клинике НЕ принимает оплату и НЕ инкассирует сейф (`DoctorShiftCashSection.tsx` проверяет `isStaffManager`, но пропускает его при `owner` даже на экране врача и вшивает хардкод в `DoctorShiftCashChannelsGrid.tsx:21`).
  2. В KPI-ленте (`ShiftKpiMetricStrip.tsx:57`) захардкожен дефолтный процент `Гонорар врача (30%)` вместо реального правила ЗП врача (или нейтрального расчёта/скрытия, если схема не задана).
  3. В блоке `Что сделать сейчас` (`ShiftTodoListSection.tsx` + `apps/api/src/sampleData/scheduleSuggestions.ts:480-520` / живые подсказки) врачу выведены админско-сисадминские задачи `Донастроить режим клиники ("Сеть без нескольких врачей не даёт операционного смысла")` и `Проверить аудит и качество данных ("Импортов: 0. Последних событий аудита: 0")`.
  4. На одном экране при `0` записей подряд стоят **две** пустые простыни (`Сейчас в работе: Кресло свободно` + сразу `Сводка приёмов на смене: На сегодня записей нет`), плюс фильтр `Оплата (0)` у не-кассового врача.
  5. В левом меню (`apps/web/src/utils/routeUtils.ts:81-216`) не-соло врач получает `"inventory"` и `"settings"` клиники, `registrar` (ресепшен) получает `"scanner"` (автоклавы и стерилизацию!!), `senior_admin` не имеет своей `"shift"` смены, а при росте клиники будущие командные роли (координаторы лечения, операторы колл-центра, маркетолог, зубной техник) пока не разведены жёстко по своим чистым экранам.

- **Часть 1. Масштабируемость по зрелости клиники (`ClinicCapabilities`):**
  1. **`solo_doctor` (1 врач, 1 кресло — режим универсала):**
     - **0px командного шума:** скрыты `curator`/`pipeline` (доска куратора), `leads` (лид-CRM), `marketing`, сетевые филиалы, ЗП персонала, выбор ассистента/кресел в записи и многоврачевая аналитика.
     - **Что можно врачу-соло:** врач сам и лечит, и может принять простую оплату у кресла (упрощённая кнопка/панель `Принять оплату по визиту` БЕЗ бухгалтерской простыни `POS-эквайринг / Сейф / Инкассация / выдуманная Комиссия 0.4%`), сам видит свою выручку и базовые настройки кабинета.
  2. **`one_chair` / `small_clinic` (1–3 кресла, врач + опционально регистратор/ассистент):**
     - Как только в клинике появляется отдельный администратор/кассир или выключен `solo_doctor`, **касса и приём оплат уходят со «Смены врача» на кассовую смену / экран `Оплаты`**. Координаторская воронка (`pipeline`) и отдел маркетинга включаются только при наличии соответствующих ролей/флагов клиники.
  3. **`clinic` / `network_clinic` (средняя/крупная команда и сети):**
     - Полное жёсткое разделение труда по ролевой матрице ниже (плюс `BranchContextSwitcher` и HQ-матрица в `network_clinic`), **где каждый сотрудник видит строго свой рабочий контур `0px` чужих сущностей**.

- **Часть 2. Полная ролевая матрица по ВСЕМ текущим (`GRANULAR_STAFF_ROLES`) и будущим ролям (`14` ролей × `16` разделов `AppView` + TopBar/Shift):**
  1. **`doctor` (`clinician`, `therapist`, `orthopedist`, `surgeon`, `orthodontist`, `implantologist`, `pediatric`, `periodontist`, `hygienist` в не-соло клинике):**
     - **Левое меню:** `Смена`, `Записи` (только своё расписание по умолчанию + быстрый просмотр коллег при смежниках), `Пациенты` (без массовых маркетинговых выгрузок ПДн), `Приём` (ЭМК + Wheeler + диктовка), `Снимки` (КЛКТ/рентген/фотопротокол), `Документы` (протоколы, ИДС, направления), `Лаборатория` (только свои наряды ЗТЛ и бейдж статуса на визите, если есть ЗТЛ; для `hygienist` скрыта по профилю), `Планы лечения` (создание/редактирование клинического плана для своего пациента — БЕЗ чужой CRM-воронки обзвона/дожима кураторов).
     - **Строго 0px (запрещено):** `Оплаты` (`finance` касса/POS/инкассация — если НЕ выдано явное право `finance_cashier.collect`), `Аналитика` клиники (`analytics.pnl`), `Склад` клиники (списание расходников идёт тихо по техкарте при закрытии приёма), `Маркетинг`, `Обращения (leads)`, `Настройки` клиники (у врача в профиле TopBar — только личный график, быстрые шаблоны дневника и предпочтения ИИ-ассистента).
     - **Экран `Смена врача`:** ТОЛЬКО `Пациентов по записи`, `Выполнено / приёмов закрыто`, личный `Заработок` (ТОЛЬКО если включена выплата и без фейковых `(30%)` с потолка — показывать фактическую ставку/схему из договора врача или нейтральное `Начислено`), **1 объединённый блок текущего/следующего кресла** (`0` дубля пустого экрана и `0` фильтра `Оплата (0)`), и `Что сделать сейчас` строго с клиническими задачами (`неподписанный дневник`, `готовая коронка из ЗТЛ`, `ожидает в холле`).
  2. **`head_doctor` (Главный врач):**
     - **Левое меню:** весь контур `doctor` + `Аналитика` (ТОЛЬКО клиническое качество, загрузка кресел, возвраты/осложнения, ЕГИСЗ, контроль ЭМК — БЕЗ чистой прибыли/дивидендов владельца, если не выдано отдельно) + `Стерилизация` (надзор СанПиН) + `Настройки` (клинические протоколы, Прейскурант на просмотр/согласование, ЕГИСЗ/аудит ЭМК — без биллинга и сейфа).
     - **Смена:** клинический контроль смены по креслам клиники, недооформленные карты, жалобы/ВКК; **0px кассового эквайринга и выемки наличных**.
  3. **`assistant` (Ассистент врача):**
     - **Левое меню:** `Смена` (подготовка кресла и списания кабинета), `Записи` (расписание прикреплённых врачей/кресел), `Пациенты` (маскирование полных ПДн/телефонов 152-ФЗ), `Снимки` (загрузка/помощь у кресла), `Склад` (расходники кабинета и быстрое пополнение), `Стерилизация` (`scanner` — журналы автоклава/ПСО пакетами), `Лаборатория` (отметить «коронка пришла в кабинет»).
     - **Строго 0px:** `Оплаты/Касса`, `Аналитика`, `Зарплаты`, `Маркетинг`, `Обращения`, `Настройки` клиники, кнопка подписания врачебного диагноза/дневника.
  4. **`senior_nurse` (Старшая медсестра):**
     - **Левое меню:** `Смена` (пост медсестры: просрочки партии, циклы автоклавов, чек-лист СанПиН), `Склад` (`inventory` — приёмка, списания, инвентаризация, сроки годности, УПД/МДЛП), `Стерилизация` (`scanner`), `Лаборатория` (приём-выдача коробок ЗТЛ), `Документы` (только акты/журналы СанПиН и списаний).
     - **Строго 0px:** `Оплаты/Касса`, `Аналитика P&L`, `Маркетинг`, `Обращения`, `Планы лечения`, врачебный `Приём` и дневники ЭМК.
  5. **`curator` / `treatment_coordinator` / `coordinator` (Координатор / Куратор лечения — ключевая командная роль на рост):**
     - **Левое меню:** `Смена` (рабочий день куратора: касания, зависшие сметы, согласованные этапы сегодня), `Записи` (запись на консилиумы и следующие этапы), `Пациенты`, `Планы лечения` (`pipeline` — главный канбан этапов, презентация смет пациенту, рассрочка/абонементы, переключение этапов), `Связь` (`communications` — чаты/звонки/напоминания), `Обращения` (`leads` — при работе с первичными), `Документы` (ИДС, договоры, сметы на подпись, справки КНД), `Снимки` (только просмотр ОПТГ/фотопротокола для презентации пациенту, без правки 3D-разметки и имплантов).
     - **Строго 0px:** `Касса/POS/инкассация` (куратор продаёт и сопровождает план, деньги принимает регистратор/кассир; максимум в плане — кнопка `Отправить на оплату в кассу`), `Склад`, `Стерилизация`, `Аналитика.pnl` (видит свою воронку конверсии планов, НЕ общий P&L клиники), `Приём` (не пишет врачебный дневник), `Настройки` клиники. И вся роль целиком **скрыта (`0px`)** в `solo_doctor`!
  6. **`call_center_operator` (Оператор колл-центра — заложить как явную будущую суб-роль/пресет прав поверх `leads` + `schedule`):**
     - **Левое меню:** `Смена` (очередь пропущенных, подтверждения на завтра, обзвон), `Обращения` (`leads`), `Записи` (`schedule` — подбор свободных окон по всем врачам/филиалам), `Связь` (`communications` — телефония, WA/TG/SMS чаты), `Пациенты` (облегчённая карточка поиска без глубокой медкарты/снимков и без выгрузки всей базы — 152-ФЗ + SEC-6!).
     - **Строго 0px:** `Приём`, `Снимки`, `Касса/Оплаты`, `Аналитика`, `Склад`, `Стерилизация`, `Лаборатория`, `Настройки`.
  7. **`registrar` (Регистратор / Администратор на стойке):**
     - **Левое меню:** `Смена` (стойка: кто пришёл, кто опаздывает, кто ждёт счёт), `Записи`, `Пациенты` (оформление анкеты/согласий, без врачебного дневника), `Документы` (договор, ИДС, ПЭП, справка в ФНС), `Оплаты` (приём оплаты по выставленному наряду/чеку + печать/отправка фискального чека — БЕЗ правки цен/скидок сверх лимита и БЕЗ отчёта P&L), `Связь`, `Обращения`.
     - **Строго 0px (исправить текущий баг `routeUtils.ts:180`!):** убрать `Стерилизацию` (`scanner`!), `Склад`, `Аналитику P&L`, `Планы лечения` (кроме просмотра назначенных этапов для записи), врачебные `Приём` и `Снимки`, `Настройки` клиники и ставок ЗП.
  8. **`senior_admin` (Старший администратор):**
     - **Левое меню:** весь контур `registrar` + `Смена` (руководитель смены: контроль кассовой смены, пересменка, инкассация в сейф, возвраты до лимита, контроль опозданий/загрузки кресел, графики врачей), `Планы лечения` (если нет выделенного куратора — распределение напоминаний), `Склад` / `Лаборатория` (контроль сроков доставок/приёма курьеров), `Настройки` (только графики смен, шаблоны рассылок, рабочие места регистратуры — без секретов API, ЗП и владельческого P&L).
     - **Строго 0px:** `analytics.pnl` (чистая прибыль клиники), правка ЭМК/диагнозов врачей.
  9. **`accountant` (Бухгалтер / Финансист):**
     - **Левое меню:** `Смена` (финансовая повестка дня: незакрытые смены касс, расхождения POS/СБП), `Оплаты` (`finance` — касса, 54-ФЗ, возвраты, депозиты, клиринг ДМС/ЮЛ), `Аналитика` (финансовые и зарплатные ведомости, себестоимость, сверки), `Документы` (счета, акты, УПД, КНД-1151156), `Склад` (приходные накладные/1С-сверка), `Лаборатория` (только финансовые акты сверки `lab_settlement_acts` — обезличенно!).
     - **Строго 0px:** врачебный `Приём`, `Снимки`, редактирование ЭМК, `Обращения (leads)`, `Маркетинг`, `Стерилизация`.
  10. **`marketer` (Маркетолог — заложить суб-роль от `manager` с 152-ФЗ изоляцией ПДн):**
      - **Левое меню:** `Маркетинг` (источники трафика, акции, отзывы, виджет записи), `Обращения` (воронка лидов и UTM-источники с маскированными ФИО/телефонами по SEC-6!), `Аналитика` (ТОЛЬКО ROMI, CPA, LTV, доходимость — без ФИО пациентов и без детализации врачебных зарплат).
      - **Строго 0px:** ЭМК, `Снимки`, `Касса`, `ЗП`, `Склад`, `Стерилизация`, `Лаборатория`, `solo_doctor`/`one_chair`.
  11. **`dental_technician` (Зубной техник — внутренний или B2B-портал):**
      - Строго изолированный экран `Лаборатория` (активные наряды, оттенки VITA, 3D STL-ревизии, сроки SLA, обезличенные инициалы/код пациента по 152-ФЗ) + собственные акты сверки с клиникой. **0px всей остальной CRM.**
  12. **`owner` (`director` — Владелец / Директор) + режим переключателя перспектив (`WorkspacePerspectiveSwitcher`):**
      - В левом меню и настройках доступны все разрешённые для текущего `ClinicMode` модули.
      - **Критичное правило перспективы (фикс бага из скриншота!):** если `owner` открыл перспективу или смену **«Смена врача»** (личный приём руководителя-клинициста), на экране врача работает **режим врача** (клиника/касса клиники живёт в `Оплаты` и `Смена администратора/финансов`, НЕ в карточке `Д-р ... — Кабинет №1`!). На экране смены `owner` в роли руководителя показывается **Пульс клиники / Касса клиники / Загрузка кресел**, но БЕЗ фейковых хардкодных строк вроде `Комиссия 0.4%`, `Гонорар врача (30%)` и спама `Импортов: 0`.
  13. **`it_admin` (Сисадмин / Интегратор в `Settings`):**
      - Техническая консоль `ItAdminConsoleSection` (API-ключи, вебхуки, бэкапы, DLQ, аудит-логи, клонирование филиала) строго спрятана внутри `Настройки -> Системное администрирование` для `owner`/`it_admin` и **НИКОГДА** не протекает в `Что сделать сейчас` у врачей и админов!

- **Часть 3. Конкретные файлы и сквозной план работ (`F13`):**
  1. **Shared RBAC & Perspective Contracts (`packages/shared/src/security/rbacMatrix.ts`, `apps/web/src/lib/clinicCapabilities.ts`, `apps/web/src/utils/routeUtils.ts`, `apps/web/src/workspaceShellModules/sidebarNavigationData.ts`):**
     - Добавить канонические суб-роли/пресеты (`call_center_operator`, `marketer`, `dental_technician`) рядом с существующим `curator`/`treatment_coordinator` и 9 `GRANULAR_STAFF_ROLES`; вычистить `routeUtils.ts` (`getFilteredAppViews` для `doctor`, `head_doctor`, `registrar`, `senior_admin`, `curator`, `assistant`, `senior_nurse`, `accountant`, плюс новые роли) и синхронизировать `Omnibar` (`Ctrl+K`) + роутер прямых URL (`runtimeRouteMatcher.ts`) + `WorkspacePerspectiveSwitcher.tsx`.
  2. **Doctor Shift & Anti-Hardcode Purge (`apps/web/src/components/shift/**`, `apps/api/src/sampleData/scheduleSuggestions.ts` + live telemetry builders):**
     - `DoctorShiftCashSection.tsx` & `DoctorShiftEarningsCard.tsx`: показывать `Касса смены и инкассация` ТОЛЬКО на кассовой/админской смене (`registrar`, `senior_admin`, `accountant`, управленческий режим `owner`), **НИКОГДА** внутри врачебного экрана `DoctorShift` даже если смотрит `owner`! Для `solo_doctor` — отдельная компактная форма «Принять оплату у кресла» без сейфа и инкассации.
     - `DoctorShiftCashChannelsGrid.tsx:21`: снос хардкода `"Комиссия 0.4%"` (динамика из настроек эквайринга или факт кол-ва чеков без вымышленных цифр).
     - `ShiftKpiMetricStrip.tsx:57` и тесты (`doctorShiftAutoCloseBySchedule`, `doctorShiftDecomposedTelemetryAndTimer`, `doctorShiftRoleSeparation`, `mobileShiftCockpitAppleHig`): убрать подстановку хардкода `(30%)`, когда ставка не настроена или в демо не задана; показывать реальную схему расчёта или нейтральную подпись.
     - `ShiftTodoListSection.tsx` & API-источник `scheduleSuggestions.ts:470-520`: жёсткая ролевая фильтрация подсказок (клинические врачу/главврачу; кассовые/запись админу; аудит/настройка режима ТОЛЬКО `owner`/`it_admin` при реальном расхождении, а не с `Импортов: 0` по дефолту!).
     - Объединить двойное пустое состояние в `DoctorShiftHeroCard` + `DoctorShiftVisitsKpiSection` при 0 записей и скрыть фильтр `Оплата (0)` у не-соло врача без кассовых прав.
  3. **Сквозной аудит остальных экранов (`Schedule`, `Visit`, `Patients`, `Pipeline`, `Finance`, `Inventory`, `Analytics`, `Settings`, `Marketing`, `Communications`, `Leads`, `Lab`, `Scanner`):**
     - Проверить все кнопки в карточках и шапках каждого раздела: скрывать финансовые кнопки («Выставить счёт/Инкассация» у ассистента/медсестры, «Открыть в кассе» заменяется на «Передать в кассу» у врача/куратора в команде), скрывать врачебные формы у ресепшена и лид-блоки у `solo_doctor`.
     - Проверить всю базу на аналогичный хардкод комиссий/процентов (`0.4%`, `30%`, `Импортов: 0`, рекламные/дев-заглушки) через `batch_search`.
- **Критерий приёмки `F13`:** Matrix-тесты 6Г на ВСЕ 12+ ролей и 4 режима `ClinicMode` (`solo_doctor` vs `small_clinic` vs `clinic` vs `network_clinic`) в `routeUtils`, `DoctorShift`, `ShiftTodoListSection`, `Omnibar`; `0` вхождений захардкоженных `"Комиссия 0.4%"` и дефолтных `"30%"` на экране врача; `tsc = 0`; живые 4-State + Role-Switch PNG (`doctor`, `solo_doctor`, `curator`, `registrar`, `owner`) с двойным критиком (`flash` внутри агента + финальный критик L1) и обязательным личным показом Создателю!
- **Статус `F13`:** ✅ **DONE** (`07.12`, `VisualQA-L1-F13-RolePurge = 12/12 ACCEPT` + внутренний R2 `ACCEPT`, `docs/proofs/f13-role-purge/01..12*.png`, `94` Vitest + `44` shared/api PASS, `@dental/shared + @dental/api tsc = 0`, `check:{ui-purity,buttons,css-tokens,doors,react-hooks,fetch-response,encoding} = PASS`).
