# 📱 DENTE MOBILE HUMAN INTERFACE GUIDELINES (iOS / iPadOS) & ANTI-DESKTOP-SQUEEZE MANIFESTO

> **Срез `2027-01-02` (`HEAD = ee0f759563`, `DocsSync-Wave61` — `B615/B621/B624/B625` ✅ + `waveE1_r2 REJECT 6.80/8.40`):**
> - **✅ В `HEAD = ee0f759563`:** **`B624` (`ee0f759563`)** — `shareAndDeepLinkBridge.ts`, `offlineStorageBridge.ts`, `secureTokenStorageCore.ts` (`A59-09/31`); **`B625` (`be9035d86d`)** — drag handle `h-1.5` (`copilotStudio.css:72` `width: 36px; height: 6px` в `@layer components`), `countryCode` в мобильном бронировании; **`B615` (`e3b17e8a90`)** — `waveE2_r2` `035` 2-рядная шапка mobile + `ArchViewOptionsPopover` + Done CTA, `DenteButton :where()`, SanPin bottom token; **`B621` (`0eeaf28818`)** — `waveE2_r2` `045` 2-рядная mobile шапка `~107px` + 2-колоночная сетка, `013` export menu + Thumb Zone, тёмная рамка Segmented. *(Заявленный хвост `waveE2_r2` сейчас на съёмке.)*
> - **🔴 `waveE1_r2` `REJECT` (`6.80/10 UI | 8.40/10 Copy`, `P0:2 / P1:8 / P2:7`, `B614` фиксит для `waveE1_r3`):**
>   * **P0 (`#knowledge-base` 390×844 `slot_01/10`):** маркеры `2/3` вылетают за миниатюру и кнопка `Увеличить` пересекает маркер `3` (`32×9px`); `"Боковое меню роли"` наезжает на описание (`115×6px`).
>   * **P1 (`390×844`):** `#communications` (`slot_08/14`) `headerHeightPx: 113` (`>110px`), правый таб обрезан посередине `Ж`, пустой зазор слева от `Поиск`/`Расписание`; `#shift` (`slot_11/13`) пустой хвост справа в Segmented и дубль `Касса` в двойной рамке над `MobileTabBar`; `#copilot` Dark (`slot_04`) активный `[Агент|Чат]` серый vs ПК бирюзовый и тесное ФИО.
> - **🚧 `Audit61-RO` (`B633`) & `Batch626` (сдано, коммитится L1):** `A61-07` (`useChairDutyStaff.ts:54-56`), `A61-26` (`DentalLabReadyInClinicModal.tsx`); в `Batch626` сданы `9` ф. `patients/` `formatPhoneInputForLocale` (+152-ФЗ маски `[*•]`, RTL `dir="ltr"`/`<bdi>`) и `7` `nav.ts` (`0` «субаренда» во всех 7 локалях).
>
> *Предыдущий срез `2027-01-02` (`HEAD = 9f8685d622`, `DocsSync-Wave60` — `B614` `3ba091e019` ✅, `B617` `9f8685d622` ✅ + `waveE2_r1 REJECT 7.26` + `Audit59-RO A59-06..09,25,31,32`):*
> - **✅ В `HEAD = 9f8685d622` (`Wave60`):** **`Batch614` (`3ba091e019`, `24` ф., `waveE1_r2` ждёт PNG)** — однострочные табы в `#communications` (`MessengerHeaderBar.tsx`/`mobileMessengerRoot.css` `<=96-104px`), убран дубль CTA в `#shift` (`MobileShiftBottomBar.tsx`/`ShiftActionsToolbar.tsx`), мобильный аккордеон `RoleOnboardingPanel.tsx`, тексты `DENTE` в Copilot/KB. **`Batch617` (`9f8685d622`, `34` ф.)** — `shiftMobileTabRental` → нейтральная «Аренда ({amount})» (`de-DE`/`en-US`/`es-ES`/`kk-KZ`/`ru-RU`; `ar-AE`/`uz-Latn-UZ` уже нейтральны) + `DenteSegmented.tsx`. *(Попутные хвосты: `mobileCommunicationsMessengerDecomposition.test.ts:165-172` проверка null dashboard, `copilotSSOTSuite.test.tsx:101` `h-1.5` vs `h-1`, остаточные `"ДЕНТА"` в `16` файлах `components/`, вкл. `DentaAssistantDrawer.tsx:2,1061` и `ChairsideCopilotHUD.tsx:445`; **`mobile-shift.css`** и **`shift-dashboard.css`** по-прежнему имеют **`0` `@layer`**.)*
> - **🔴 `waveE2_r1` (`REJECT 7.26 | Copy 8.33 | 0/5/11`, `035/045/013/030`):** `390×844` блокеры — **`#odontogram`** (`ЕщёИнструменты` склейка в `btn-odontogram-more-menu`, срезаны номера `44..34` и 2-й ряд `Быстрые статусы`, `5` этажей `~310px`, `primaryCtaCount: 0`), **`#photo-protocol`** (`HEADER_STACK_OVERFLOW 268px`, кнопка `[↗]` на `390px`, немые иконки загрузки/камеры, копия `перетащите фото`), **`#analytics`** (`4` этажа `~215px`, Primary CTA вверху, дубль `CSV`, `font-mono` `0` vs `font-sans` `0 ₽`), **`#patient-card`** (рассинхрон `Основные данные` vs `Паспорт`, серые инпуты vs белые). *(T.A.R.S.: `🚀` в `ProgressiveSetupChecklistWidget.tsx:124` — НЕ эмодзи, а монохромный Lucide `<Rocket>`!)*
> - **🔴 Android / Capacitor (`Audit59-RO`):** **`A59-06` [Critical]** `MainActivity.java:1-13` без release TLS-пиннинга (`BLOCKED (SDK)`); **`A59-07` [Major]** `minifyEnabled false`, нет `proguard-rules.pro`, `targetSdkVersion 34`, alpha `androidx.biometric:1.2.0-alpha05`; **`A59-08` [Major]** `SecureStoragePlugin.java:56,204-282` (`MAX_DRAFT_BYTES = 64 MiB` целиком в Java-heap → OOM на 3–4 ГБ планшетах); **`A59-09` [Minor]** тихий откат `writeSecureToken` в `sessionStorage` с `{ success: true }`; **`A59-25` [Major]** отсутствуют `PushNotifications`, `Badge`, `BluetoothLe`, `BiometricPlugin.java` при запросе лишних разрешений в `AndroidManifest.xml`; **`A59-31` [UX]** `shareAndDeepLinkBridge.ts:75-85,118-120,189,197` (`8→7` без `RU`, без `noopener`); **`A59-32` [UX]** `Keyboard.resize: "body"` + `adjustResize` (нужен тест на реальном Android 12–15).
>
> *Предыдущий срез `2027-01-02` (`HEAD = 1d7b753c91`, `DocsSync-Wave59` — `B600/B605/B559 r8` ✅ + `Wave B ACCEPT 9.63` + `waveE1_r1` `#communications 131px`):*
> - **✅ В `HEAD = 1d7b753c91` (`Wave59`):** **`B605` (`7b18150e81`)** — Layer-0 полис **`ResponsiveModalSurface`: mobile `initialFocus="surface"`** (экранная клавиатура больше не выпрыгивает поверх мобильных шторок при `<=768px`!); **`B600` (`e89361869a`)** — **`4` шторки** (`MobileShiftCashInSheet`, `MobileShiftCashOutSheet`, `MobileShiftConsumablesSheet`, `MobileInventoryInboundDrawer`) переведены на `ResponsiveModalSurface` + `mobileShiftRbac`; **`B559 waveB_r8` (`11497dbf53`)** — `051/042` `initialFocus="surface"`, компактная мобильная ortho-кнопка, непрозрачный `058`. **`Wave B` (`041/042/051/058`) ЗАКРЫТА: ACCEPT `9.63/10 | Copy 9.68/10 | 14/2/0`!**
> - **🔴 Открыто (`B614`/`B617`):** **`waveE1_r1`** (`001/049/011/059` `REJECT 9.06 | Copy 9.31 | 4/10/2`) — **`#communications 390px HEADER_STACK_OVERFLOW 131px`** (в работе `B614`); **`apps/web/src/styles/modules/mobile-shift.css`** всё ещё **без `@layer legacy`** (`0` `@layer` на диске — перенести в `B617`!); проверить мобильные зоны `SanPinSterilizationJournal.tsx` (`:409,594-612`).
>
> 📦 **Архив 1:1 (`DocsSync-Wave59`, `2027-01-02`):** срезы `Wave58` и `Wave57` (`L3..L15`, `13 L`) перенесены без потерь (`missingNonEmptyLines = 0`) в [`MOBILE_DESIGN_APPLE_HIG_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/_archive/MOBILE_DESIGN_APPLE_HIG_ARCHIVE.md).
> 📦 **Архив 1:1 (`DocsSync-Wave58`, `2027-01-02`):** срезы `Wave56..mobile390` (`L8..L183`, `176 L`) перенесены без потерь в [`MOBILE_DESIGN_APPLE_HIG_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/_archive/MOBILE_DESIGN_APPLE_HIG_ARCHIVE.md) (`missingNonEmptyLines = 0`).
> 🧭 Статус: Высший нормативный стандарт мобильного интерфейса и сенсорной эргономики DENTE Dental CRM.  
> Кому адресовано: Всем агентам, субагентам, фронтенд-инженерам и Red Team инквизиторам.  
> Главный постулат: Попытка механически «ужать десктоп в уме» через `@media (max-width: 768px)` признана ГНИЛЫМ ЗЕРНОМ и категорически запрещена. Мобильный интерфейс — это отдельный, суверенный эргономический слой (Mobile-First Ergonomic Layer) по канонам Apple iOS Human Interface Guidelines.

---

## 🛑 ЧАСТЬ 1: СЫРЫЕ СЛОВА СОЗДАТЕЛЯ И ДИАГНОЗ ГНИЛОГО ЗЕРНА

### 1.1. Сырые слова Пользователя (1:1 Verbatim):
> *«у нас абсолютно везде катастрофа с мобильным дизайном  
> типичные твои методы ужать цсс и тп не работают это ебаный ад  
> надо субагент отправить чтобы он новый файл правил по мобильному дизайну, прочитав все наши доки правил, составил, как делать пиздатый мобильный дизайн уровня эппла а не говно внахлест которое ты тупо пытался в уме заресайзить»*

### 1.2. Диагноз «Ужатый в уме десктоп» (The Desktop Squeeze Pathology):
Когда алгоритм пытается адаптировать сложный десктопный экран клиники (панель пилота 1440×900) простым добавлением медиа-запросов и сжатием паддингов, на экране смартфона 390×844 получается непригодная для жизни мусорная свалка:
1. Многоэтажный частокол кнопок: Десктопный тулбар из 10 кнопок ломается в 3 кривых ряда, съедая 40% полезной высоты экрана смартфона еще до первого элемента контента.
2. Многоточечный ад и текстовый клиппинг: Длинные русские клинические термины срезаются («Компл...», «Диагн...», «Первич...»). Врач не понимает, куда нажимает.
3. Паразитный горизонтальный дрифт: 8-колоночные таблицы вылезают за границы экрана, страница начинает неконтролируемо плавать и скроллиться вбок, ломая естественный вертикальный жест прокрутки.
4. Модальный террор на весь экран: Центрированные десктопные модалки натягиваются на 98% ширины мобилки. Крошечный крестик закрытия 14×14px оказывается загнан в правый верхний угол прямо под Dynamic Island / челку iPhone, куда невозможно попасть пальцем в перчатке.
5. Смерть зоны большого пальца (No Thumb Zone): Кнопки подтверждения («Сохранить», «Оплатить», «Завершить приём») засунуты наверх страницы. Чтобы подтвердить действие одной рукой, врач должен перехватывать телефон с риском уронить его на кафель клиники.

### 1.3. Закон сноса гнилого зерна (Rebuild Rotten Seeds Law):
- Если мобильная вёрстка экрана представляет собой сплюснутый десктоп — ЛЕЧИТЬ ЕГО КОСМЕТИЧЕСКИМИ ПРИПАРКАМИ ЗАПРЕЩЕНО.
- Мобильный интерфейс строится с нуля по принципам сенсорной архитектуры iOS/iPadOS: перестраивается сетка, меняется тип компонентов (таблицы $\to$ карточки, модалки $\to$ шторки Bottom Sheet, сетка расписания $\to$ вертикальный таймлайн Agenda).

---

## 🏛️ ЧАСТЬ 2: ФУНДАМЕНТАЛЬНЫЕ ЗАКОНЫ МОБИЛЬНОЙ АРХИТЕКТУРЫ APPLE (iOS HIG)

```
        ┌────────────────────────────────────────┐
        │  [10:42]          (•)           5G 84% │  <- Top App Bar / Safe Area
        ├────────────────────────────────────────┤
        │  Пассивные данные / Заголовок / Назад │  <- HARD TO REACH (Вторичное)
        ├────────────────────────────────────────┤
        │                                        │
        │                                        │
        │        РАБОЧИЙ ХОЛСТ С ДАННЫМИ         │  <- REACHABLE ZONE
        │        (Grouped Cards / Agenda)        │     (Чтение и выбор)
        │                                        │
        │                                        │
        ├────────────────────────────────────────┤
        │ ★★★ NATURAL THUMB ZONE ★★★             │  <- 80% ДЕЙСТВИЙ ЗДЕСЬ!
        │ [ 🟢 Завершить приём и чек — 4 500 ₽ ] │     (Primary CTA / Bottom Bar)
        ├────────────────────────────────────────┤
        │ ══════════════════════════════════════ │  <- Home Indicator / Safe Area
        └────────────────────────────────────────┘
```

### 2.1. Закон Зоны Большого Пальца (Natural Thumb Zone First)
- 80% ключевых действий экрана обязаны находиться в нижней трети смартфона:
  - В расписании: быстрое создание записи (`Floating Action Bar` или кнопка по центру нижнего бара).
  - В приёме врача: «Завершить приём», «Далее», «Добавить манипуляцию».
  - В кассе: крупная кнопка «Оплатить картой / QR».
  - В зубной формуле: панель выбора статуса зуба.
- Floating Bottom Bar: Закрепленная панель действий внизу экрана со стеклянным размытием (`backdrop-filter: blur(20px)`), полупрозрачным фоном `var(--paper-strong)/90`, верхней границей 1px `var(--line)` и обязательным отступом под системный Home Indicator:
  ```css
  .mobile-bottom-bar {
    position: sticky;
    bottom: 0;
    width: 100%;
    background: color-mix(in srgb, var(--paper-strong) 92%, transparent);
    backdrop-filter: blur(20px);
    -webkit-backdrop-filter: blur(20px);
    border-top: 1px solid var(--line);
    padding: 12px 16px max(12px, env(safe-area-inset-bottom));
    z-index: 40;
  }
  ```

### 2.2. Категорический запрет на центрированные модалки — Только Native Bottom Sheet
- На мобильных устройствах ($\le 768\text{px}$) классические всплывающие окна по центру экрана СТРОГО ЗАПРЕЩЕНЫ.
- Любой диалог, форма редактирования, выбор анестезии или фильтр открывается исключительно как iOS Bottom Sheet Drawer:
  - Выезд снизу вверх: плавный вход с `translate-y-0` (Spring transition 0.25s).
  - Верхние скругления: строго `rounded-t-[24px]` (или `rounded-t-3xl`).
  - Тактильный хэндл (Drag Handle): обязательная полоска по центру вверху шторки (36×5px, `rounded-full`, фон `var(--line-subtle)` / `slate-400/50`).
  - Жест закрытия: свайп вниз (`swipe down to dismiss`) и тап по затемненному фону (`backdrop`).
  - Изоляция скролла: тело шторки имеет собственный `overflow-y-auto max-h-[85dvh]`, не дергая основной экран.
  - Липкая кнопка подтверждения: внутри шторки кнопка «Готово» / «Применить» прибита к низу самой шторки.

### 2.3. Запрет на многоколоночные таблицы — Только Grouped List Cards (Apple Health Style)
- Попытка вывести десктопную таблицу с 5–8 колонками на экран 390px — признак профнепригодности.
- На смартфонах таблицы трансформируются в сгруппированные списки карточек (Grouped Inset Lists) по канонам iOS Settings / Apple Health:
  - Единый контейнер с радиусом скругления 16px, фоном `var(--paper)` и тонкой рамкой 1px `var(--line)`.
  - Внутри — строки высотой от 52px.
  - В строке: слева — иконка в цветном квадрате 32×32px со скруглением 8px + крупный заголовок (15px semibold) + подпись серым (13px); справа — статус, сумма и шеврон перехода `ChevronRight` (16px, `var(--muted)`).
  - Разделители между строками: тонкая линия 1px `var(--line-subtle)` с отступом слева под текст (Inset Separator, не пересекающий иконку).

### 2.4. Сенсорный минимум 44×44px (Мандат врача в перчатках)
- На мобильных устройствах (`<= 768px` / `html.mobile-touch-shell`, **запрет глобального `@media (pointer: coarse)` на ПК `>= 1024px`, чтобы не раздувать моноблоки с тач-экраном!**) минимальный сенсорный хитбокс (Touch Target) любого кликабельного элемента строго $\ge 44\times 44\text{px}$ (рекомендуемый для основных кнопок — 48–52px).
- Если визуально иконка имеет размер 20×20px, она обязана иметь интерактивную область тапа минимум 44×44px через CSS-паддинг или псевдоэлемент:
  ```css
  .touch-target-min {
    min-width: 44px;
    min-height: 44px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  ```
- Запрет на слипание: Расстояние между интерактивными кнопками в ряду — не менее 8px. Врач не должен попадать во «Вторую позицию» при попытке нажать «Первую».

### 2.5. Железный закон 0px паразитного горизонтального скролла
- Горизонтальный паразитный скролл на уровне страницы на смартфоне — грубейший дефект, караемый немедленным реджеком.
- В корневом макете и стилях страницы гарантируется:
  ```css
  html, body {
    overflow-x: clip;
    max-width: 100vw;
    width: 100%;
  }
  ```
- Любые горизонтальные подсписки (чипы фильтров, квадранты, карусель снимков) изолируются строго внутри своего компонента:
  ```css
  .horizontal-chip-scroller {
    display: flex;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
    padding: 4px 16px;
    gap: 8px;
  }
  .horizontal-chip-scroller::-webkit-scrollbar {
    display: none;
  }
  ```

### 2.6. Учет Safe Area Insets и защита от скачков экранной клавиатуры
- Обязательное использование CSS переменных безопасной зоны iPhone / iPad (челка, Dynamic Island, Home Indicator):
  - Верхний бар: `padding-top: max(12px, env(safe-area-inset-top));`
  - Нижний бар: `padding-bottom: max(12px, env(safe-area-inset-bottom));`
- Защита от скачков WebKit 100dvh при открытии клавиатуры:
  - Использовать метатег `<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover, interactive-widget=resizes-content">`.
  - При фокусе в поле ввода нижний тулбар не должен уезжать под клавиатуру или перекрывать поле ввода.

---

## 🦷 ЧАСТЬ 3: КЛИНИЧЕСКИЕ ПАТТЕРНЫ DENTE ДЛЯ ЭКРАНОВ СМАРТФОНОВ (390×844 / 412×915)

### 3.1. Расписание на мобилке (Schedule / Agenda View)
- ❌ Как делать ЗАПРЕЩЕНО (Гнилое зерно): Пытаться выстроить 5 параллельных колонок кабинетов по 60px шириной, где текст налезает на полоски времени, а записи превращаются в нечитаемые обрубки.
- ✅ Как делать в стандарте Apple (iOS Calendar Agenda):
  1. Шапка: Месяц и год крупно + переключатель филиала в компактном дропдауне.
  2. Полоса дней (Week Strip): Горизонтальный ряд из 7 дней с индикатором текущего дня и точками занятости (`dots`).
  3. **Переключатель кабинета/врача**: Лаконичный скроллируемый ряд чипов `[ Все | Каб. 1 (Иванов) | Каб. 2 (Петрова) ]`.
  4. Основной вид — Вертикальный таймлайн (Agenda Timeline):
     - Карточки визитов идут сверху вниз по времени.
     - Слева крупно время (`09:30` – `10:30`, 16px bold).
     - Справа — карточка визита: цветной вертикальный акцентный маркер 4px слева (статус визита), ФИО пациента (16px semibold), тип приёма («Лечение пульпита 16 зуба»), стоимость, кнопка быстрого звонка пациенту в 1 тап.
     - Пустые слоты отображаются деликатными пунктирными строками «Свободно (30 мин)» с крупным плюсом для мгновенной записи.

### 3.1.1. Мобильный нижний бар действий расписания (ScheduleMobileBottomBar Invariant):
- Кнопка создания записи или бронирования слота в мобильном виде расписания фиксируется в нижней трети экрана (Natural Thumb Zone).
- Высота кнопки строго $\ge 44\times 44$px (канонический стандарт 52px: `h-[52px] min-h-[44px]`), скругление `rounded-2xl`, безопасный отступ `style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}`.
- Запрещено уменьшать высоту кнопки ниже 44px или наезжать на системный Home Bar.

### 3.2. Приём и Электронная Медицинская Карта (Chairside EHR)
- ❌ Как делать ЗАПРЕЩЕНО: Десктопный тулбар с 8 кнопками в 3 ряда, заслоняющий протокол приёма.
- ✅ Как делать в стандарте Apple:
  1. Фиксированный Top Bar: Пациент (ФИО, возраст, аллергии красным бейджем) + кнопка сворачивания визита.
  2. **Segmented Progress Bar**: Сегментированная полоса шагов сверху: `[ 1. Жалобы | 2. Осмотр | 3. Диагноз | 4. План ]`.
  3. Контентная зона: Полноэкранные карточки блоков протокола. Кнопка «✓ Заполнить физиологической нормой» крупной акцентной плашкой в 1 клик на самом верху секции.
  4. Фиксированный Bottom Bar: Кнопка «Далее» на промежуточных шагах, на финальном шаге — «К оплате» во всю ширину экрана (`min-h-[52px]`, шрифт 16px semibold, без ведомственных шифров вроде `54-ФЗ` и без `...`).
  5. Высота нижнего бара (`--bottom-nav-height`, `01-tokens.css:53`): использовать единый токен (устаревший несуществующий `--mobile-bottom-nav-h` заменить на `--bottom-nav-height`); в шапке `ChairsidePatientHeaderActions` не держать 8–9 иконок в 1 ряд — сворачивать второстепенное в «Ещё».

### 3.3. Зубная формула на смартфоне (Mobile FDI 11–48 / 51–85)
- ❌ Как делать ЗАПРЕЩЕНО: Пытаться ужать 16 зубов зубной дуги в 360 пикселей ширины экрана. Зубы превращаются в спичечные головки по 18px, попасть по конкретной поверхности пальцем невозможно в принципе.
- ✅ Как делать в стандарте Apple:
  1. Квадрантный переключатель (Quadrant Tabs):
     - Четыре крупных таба: `[ Q1 Верх-Пр | Q2 Верх-Лев | Q3 Низ-Лев | Q4 Низ-Пр ]`.
     - При выборе квадранта на экран выводятся ровно 8 зубов крупными плитками размером $44\times 56\text{px}$ с четким отображением корней, коронки и текущего клинического статуса.
  2. Интерактивная карусель (Tooth Carousel Focus):
     - Альтернативный режим: выбранный зуб отображается по центру экрана крупно ($120\times 140\text{px}$) с анатомической разметкой поверхностей (O, M, D, V, L), а соседние зубы можно листать горизонтальным свайпом.
  3. Контекстный Bottom Sheet выбора патологии:
     - При тапе на зуб снизу выкатывается шторка со сгруппированными кнопками быстрых диагнозов: `[ Здоров ]`, `[ Кариес ]`, `[ Пульпит ]`, `[ Пломба ]`, `[ Удален ]`, `[ Коронка ]`.
     - Кнопки имеют высоту 48px, контрастные иконки и вызывают виброотклик (`triggerHaptic(HapticFeedback.LIGHT)`).

### 3.3.1. Фронтальная группа зубов и вписывание в мобильный вьюпорт 390px (Frontal Group 43..33 Fit Mandate, Мандат 8ar):
- Физиологический расчет ширины дуги:
  * Фронтальная группа включает 6 зубов: 43 (50px), 42 (44px), 41 (44px), 31 (44px), 32 (44px), 33 (50px) = $276\text{px}$ (или до $300\text{px}$ при десктопной шкале 54/48px).
  * На мобильном экране 390px (iPhone 12/13/14/15/16) фронтальная группа фронт-ту-фронт занимает ровно $276\dots 300\text{px}$, оставляя комфортные боковые поля по 45–55px.
- Инвариант отсутствия горизонтального дрифта:
  * При отображении зубного ряда или квадрантов запрещено появление паразитного горизонтального скроллбара (`overflow-x: clip; max-width: 100vw;`).
  * Зубные ячейки сохраняют центрирование (`items-center`), а кружки статусов $R \le 14\text{px}$ (диаметр $\le 28\text{px}$) не наползают на границы ячеек и друг на друга.

### 3.4. Касса и Расчёты (Mobile POS & Checkout)
- ❌ Как делать ЗАПРЕЩЕНО: Десктопная сложная форма с 12 полями, счетами-фактурами и мелким шрифтом.
- ✅ Как делать в стандарте Apple Wallet / Square POS:
  1. Доминанта экрана: По центру экрана — гигантская сумма к оплате (`4 500 ₽`, шрифт 36px bold `font-mono`).
  2. Сетка быстрых купюр: Плитки быстрого внесения наличных в 2 колонки (`5 000 ₽`, `2 000 ₽`, `1 000 ₽`, `Без сдачи`).
  3. Сплит оплаты: Простой переключатель долей (Карта / Наличные / Депозит семьи).
  4. Primary CTA: Снизу на всю ширину экрана кнопка «Оплатить СБП (QR) / Терминал» (высота 52px, скругление 16px, акцентный градиент или заливка `var(--accent)`).

### 3.5. Склад и Инвентаризация (Mobile Inventory)
- Карточки номенклатуры в виде списка Grouped List.
- Слева — цветовая полоса остатка: зеленый (норма), желтый (мало), красный (критический минимум).
- Крупная кнопка камеры/сканера штрихкодов в строке поиска для мгновенной инвентаризации у полки склада.

---

## 🎨 ЧАСТЬ 4: ДИЗАЙН-СИСТЕМА, CSS-ТОКЕНЫ И КОМПОНЕНТНЫЕ ШАБЛОНЫ

### 4.1. Стандартные компоненты iOS для React / CSS

#### А. Нативный iOS Bottom Sheet:
```tsx
import React, { useEffect } from 'react';

interface BottomSheetProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export const MobileBottomSheet: React.FC<BottomSheetProps> = ({
  isOpen,
  onClose,
  title,
  children,
  footer
}) => {
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => { document.body.style.overflow = ''; };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      {/* Backdrop */}
      <div 
        className="fixed inset-0 bg-black/50 backdrop-blur-sm transition-opacity duration-200"
        onClick={onClose}
        aria-hidden="true"
      />
      
      {/* Drawer Surface */}
      <div 
        className="relative z-10 w-full max-h-[88dvh] flex flex-col rounded-t-[24px] bg-[var(--paper)] border-t border-[var(--line)] shadow-2xl animate-in slide-in-from-bottom duration-250"
        role="dialog"
        aria-modal="true"
      >
        {/* Tactile Drag Handle */}
        <div className="flex justify-center pt-3 pb-2 cursor-grab active:cursor-grabbing">
          <div className="w-9 h-1.5 rounded-full bg-[var(--line-strong,rgba(150,150,150,0.4))]" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-5 py-2 border-b border-[var(--line-subtle)]">
          <h3 className="text-[17px] font-semibold text-[var(--ink)] tracking-tight">{title}</h3>
          <button 
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)] active:scale-95 transition-transform"
            aria-label="Закрыть"
          >
            ✕
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4 overscroll-contain">
          {children}
        </div>

        {/* Sticky Action Footer */}
        {footer && (
          <div className="p-4 border-t border-[var(--line-subtle)] bg-[var(--paper)] pb-[max(16px,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};
```

#### Б. Сгруппированный список карточек (iOS Grouped List Card):
```tsx
export const MobileGroupedList: React.FC<{ children: React.ReactNode; label?: string }> = ({
  children,
  label
}) => (
  <div className="w-full my-3">
    {label && (
      <div className="px-4 pb-1.5 text-[13px] font-medium uppercase tracking-wider text-[var(--muted)]">
        {label}
      </div>
    )}
    <div className="rounded-[16px] bg-[var(--paper)] border border-[var(--line)] overflow-hidden divide-y divide-[var(--line-subtle)] shadow-sm">
      {children}
    </div>
  </div>
);

export const MobileGroupedListItem: React.FC<{
  title: string;
  subtitle?: string;
  trailing?: React.ReactNode;
  icon?: React.ReactNode;
  onClick?: () => void;
}> = ({ title, subtitle, trailing, icon, onClick }) => (
  <div 
    onClick={onClick}
    className={`flex items-center justify-between px-4 py-3.5 min-h-[52px] ${
      onClick ? 'active:bg-[var(--paper-soft)] cursor-pointer' : ''
    } transition-colors`}
  >
    <div className="flex items-center gap-3 min-w-0 pr-2">
      {icon && (
        <div className="w-8 h-8 rounded-[8px] flex items-center justify-center shrink-0 bg-[var(--accent-subtle,rgba(59,130,246,0.1))] text-[var(--accent)]">
          {icon}
        </div>
      )}
      <div className="min-w-0">
        <div className="text-[15px] font-medium text-[var(--ink)] truncate">{title}</div>
        {subtitle && <div className="text-[13px] text-[var(--muted)] truncate">{subtitle}</div>}
      </div>
    </div>
    {trailing && <div className="shrink-0 pl-2">{trailing}</div>}
  </div>
);
```

#### В. Нативный Segmented Control:
```tsx
export const MobileSegmentedControl: React.FC<{
  options: { id: string; label: string }[];
  activeId: string;
  onChange: (id: string) => void;
}> = ({ options, activeId, onChange }) => (
  <div className="flex w-full p-1 rounded-[12px] bg-[var(--paper-soft)] border border-[var(--line-subtle)] gap-1">
    {options.map((option) => {
      const isActive = option.id === activeId;
      return (
        <button
          key={option.id}
          type="button"
          onClick={() => onChange(option.id)}
          className={`flex-1 min-h-[36px] py-1.5 px-3 rounded-[9px] text-[14px] font-medium transition-all ${
            isActive
              ? 'bg-[var(--paper)] text-[var(--ink)] shadow-sm font-semibold'
              : 'text-[var(--muted)] hover:text-[var(--ink)]'
          }`}
        >
          {option.label}
        </button>
      );
    })}
  </div>
);
```

---

## 🔍 ЧАСТЬ 5: RED TEAM MOBILE VISUAL PROOF & ЧЕК-ЛИСТ ИНКВИЗИЦИИ

### 5.1. Железное правило обязательной мобильной верификации (Mobile Screenshot Gate)
1. Любой коммит, затрагивающий мобильную верстку или адаптив экранов DENTE, ОБЯЗАН быть подтвержден реальными скриншотами в разрешении смартфона 390×844 (iPhone 14/15/16).
2. Проверка выполняется строго в 2 обязательных мобильных состояниях:
   - ☀️ Mobile Light (390×844)
   - 🌙 Mobile Dark (390×844)
3. Проверка через линтеры или «в уме» приравнивается к служебному подлогу. Скриншот должен быть физически открыт через `read_file` и изучен глазами Red Team критика.

### 5.2. Чек-лист мобильной инквизиции (The 10 Mobile Deadly Sins):
Перед сдачей любого мобильного экрана проверяется отсутствие всех 10 мобильных дефектов:
- [ ] 1. Нулевой паразитный скролл страницы: `document.documentElement.scrollWidth === window.innerWidth` (0px дрифта вправо-влево).
- [ ] 2. Соблюдение Thumb Zone: Главное действие экрана доступно в нижней трети экрана без перехвата устройства.
- [ ] 3. Отсутствие многоэтажных тулбаров: В верхней шапке строго 1 строка, нет нагромождения из 3 рядов кнопок.
- [ ] 4. Touch Targets $\ge 44\times 44\text{px}$: Все кнопки, чипы и ссылки имеют достаточную площадь для нажатия пальцем в перчатке.
- [ ] 5. Запрет на десктопные модалки: Все всплывающие формы открываются как Bottom Sheet снизу со скруглением 24px и Drag Handle.
- [ ] 6. Запрет на таблицы: Данные выведены карточками Grouped List с разделителями, а не 6-колоночной разметкой.
- [ ] 7. Ноль текстовых обрубков: Никаких слов, срезанных многоточиями («Компл...», «Леч...») в критических действиях.
- [ ] 8. Safe Area Insets: Текст и кнопки не заезжают под Dynamic Island вверху и Home Indicator внизу.
- [ ] 9. Темная тема без слепящих пятен: В Dark Mode все шторки, карточки и бэкдропы используют благородные темные токены без белых «бельм».
- [ ] 10. Тактильная отдача и плавность: Анимации выезда шторки и смены табов плавные ($\le 250\text{ms}$), без дергания макета (CLS = 0).

---

## 🚀 ЧАСТЬ 6: ЗАКЛЮЧЕНИЕ И ДЕЙСТВИЕ МАНДАТА

Настоящий стандарт имеет силу высшего нормативного акта для всех адаптивных и мобильных представлений системы DENTE Dental CRM. Любая попытка внедрить сплюснутый десктопный макет под видом «адаптива» признается критическим браком и подлежит немедленному отклонению и комплексной переработке.
