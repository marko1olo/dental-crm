# 🎯 DOMAIN FIXER BATCH: PATIENTS — РАУНД 1 (15 дефектов)

> Запускается ПОСЛЕ завершения Foundation Fixer. Не редактировать глобальные CSS-файлы и соседние домены!
> Каждый пункт должен быть закрыт полностью с обновлением статуса в `DEFECT_LEDGER.json`.

### VAP-R1-0036 [P0] (OPEN) — PatientsView · Ось 2 · Зона: `patient-family-wallet-card`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/patients/familyWidget/FamilyWalletSection.tsx:50-53`
- **DOM-элемент:** `button[data-testid='widget-open-family-wallet-btn']` («Управление семейным кошельком»)
- **DOM-замер:** TEXT_ESCAPES_CARD: вылет вправо на 101px за границу div.flex.flex-col.gap-2; TEXT_OVERLAP: пересечение 62x17px с InsurancePolicySection.tsx:80 ('Согласование услуг по гарантийным письмам страховых компаний')
- **Проблема (Факт):** Кнопка 'Управление семейным кошельком' с whitespace-nowrap вылезает на 101px за правую границу карточки 'Семейный счёт' и физически накладывается поверх текста 'Согласование услуг по гарантийным письмам страховых компаний' в соседней колонке.
- **Предложение дизайнера (Как должно быть):** Убрать whitespace-nowrap, добавить w-full max-w-full whitespace-normal text-center (или сократить текст до 'Семейный кошелёк') и выставить overflow-hidden на подкарточке в FamilyWalletSection.tsx.
### VAP-R1-0041 [P0] (OPEN) — PatientsView · Ось 3 · Зона: `patient-no-show-api`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/patients/PatientNoShowRisk.tsx:211-213`
- **DOM-элемент:** `div[data-testid='patient-no-show-risk']` («Дисциплина визитов и статистика неявок»)
- **DOM-замер:** apiErrors: 422 http://127.0.0.1:5173/api/ai/predict-no-show в dark desktop, mobile light и mobile dark; использование denteAdminSecretRequestHeaders()
- **Проблема (Факт):** При открытии карточки пациента виджет шлёт POST /api/ai/predict-no-show с запрещёнными для клинического клиента заголовками denteAdminSecretRequestHeaders() и падает с HTTP 422 в консоли браузера.
- **Предложение дизайнера (Как должно быть):** Перевести запрос статистики посещений на стандартный клинический эндпоинт с denteClinicalReadHeaders() (без 422 при новом пациенте) и убрать утечку denteAdminSecretRequestHeaders() из браузера.
### VAP-R1-0035 [P1] (OPEN) — PatientsView · Ось 1 · Зона: `mobile-patients-header`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_390x844_light.png`
- **Локация в коде:** `apps/web/src/styles/modules/mobile-patients-list.css:86-94`
- **DOM-элемент:** `div.mobile-patients-chips-scroller` («Все 1 · С аллергией · С долгом · Потерянные · Матрица»)
- **DOM-замер:** topChromeHeightPx=237px (>110px бюджет): header.topbar (48px) + поиск + 2-строчный блок чипов (96px)
- **Проблема (Факт):** На мобильном 390x844 чипы фильтров переносятся на 2 этажа из-за flex-wrap, раздувая верхний закреплённый chrome до 237px (более четверти высоты экрана).
- **Предложение дизайнера (Как должно быть):** Вернуть однострочный горизонтальный скролл чипов (flex-nowrap overflow-x-auto) без переноса на вторую строку и объединить поиск с фильтрами в компактную панель <=100px.
### VAP-R1-0037 [P1] (OPEN) — PatientsView · Ось 2 · Зона: `patient-whatsapp-templates`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/patients/whatsapp/WhatsappTemplatePicker.tsx:31,55`
- **DOM-элемент:** `.whatsapp-template-picker button span.truncate` («Подтвержде...»)
- **DOM-замер:** clippedTexts: 'Подтверждение', scrollWidth=118 > clientWidth=111 внутри span.truncate.whitespace-nowrap
- **Проблема (Факт):** Во второй плитке блока 'Быстрые шаблоны' слово 'Подтверждение' физически обрезается многоточием: 'Подтвержде...'.
- **Предложение дизайнера (Как должно быть):** Перейти на 1-колоночный компактный список шаблонов или увеличить ширину/сократить заголовок до 'Подтвердить визит' без усечения многоточием.
### VAP-R1-0039 [P1] (OPEN) — PatientsView · Ось 2 · Зона: `patients-workspace-nesting`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/PatientsView.tsx:1`
- **DOM-элемент:** `section#workspace-content.workspace.view-patients, div#patients.patients-panel`
- **DOM-замер:** styleBloatCount=3: NESTED_BORDER_SOUP глубиной 5 на section#workspace-content и section.work-grid, глубиной 4 на div#patients.patients-panel
- **Проблема (Факт):** На экране картотеки наслоены 5 уровней вложенных контурных рамок, а в правом нижнем углу поле ввода сообщения обрезано краем вьюпорта и перекрывается кнопкой FAB 'ИИ Ассистент'.
- **Предложение дизайнера (Как должно быть):** Снять лишние декоративные рамки с .patients-panel и .work-grid, оставить единый контур только на самостоятельных карточках и добавить нижний отступ скролла.
### VAP-R1-0044 [P1] (OPEN) — PatientsView · Ось 4 · Зона: `patient-stats-hydration`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/patients/PatientNoShowRisk.tsx:145-147,237`
- **DOM-элемент:** `[data-testid='patient-no-show-risk']` («Загрузка статистики визитов пациента... / Дисциплина 100%»)
- **DOM-замер:** В 1440x900_light висит 'Загрузка...'; в 1440x900_dark при 0 визитов после 422 выводится 'Дисциплина 100%'
- **Проблема (Факт):** В Light Mode карточки 'Семейный счёт' и 'Дисциплина визитов' застряли на 'Загрузка...', а в Dark Mode при 0 визитов после 422 синтезируется ложно-позитивная цифра 'Дисциплина 100%'.
- **Предложение дизайнера (Как должно быть):** При 0 завершённых/оценённых визитов (consideredAppointments === 0) показывать честный статус 'Новый пациент' / 'Нет истории' вместо выдуманных '100%'.
### VAP-R1-0045 [P1] (OPEN) — PatientsView · Ось 5 · Зона: `patients-toolbar-primary-cta`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/patients/filterToolbar/PatientsToolbarActions.tsx:66-75`
- **DOM-элемент:** `button[data-testid='open-create-patient-modal-btn']` («+ Новый пациент»)
- **DOM-замер:** primaryCtaCount=2 (workspacePrimaryCtaCount=2): #topbar-booking-action-btn + open-create-patient-modal-btn
- **Проблема (Факт):** На одном экране одновременно залиты две главные акцентные кнопки Primary CTA: '+ Запись' в топбаре и '+ Новый пациент' в шапке картотеки (plus тиловый FAB справа внизу).
- **Предложение дизайнера (Как должно быть):** Оставить Primary CTA только на одном главном действии экрана ('+ Новый пациент' в картотеке, при этом сделав '+ Запись' в топбаре Secondary на этом экране, либо наоборот).
### VAP-R1-0048 [P1] (OPEN) — PatientsView · Ось 7 · Зона: `mobile-floating-fabs`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_390x844_dark.png`
- **Локация в коде:** `apps/web/src/components/patients/mobile/MobilePatientsGroupedList.tsx:98-107`
- **DOM-элемент:** `button[data-testid='mobile-fab-create-patient'], button[data-testid='copilot-floating-trigger']` («ИИ / + Новый пациент»)
- **DOM-замер:** На 390x844 два фиксированных тиловых FAB стекаются друг над другом в правом нижнем углу
- **Проблема (Факт):** На мобильном экране над нижней навигацией висят сразу два плавающих тиловых пузыря друг над другом (круглый FAB ИИ и овальный '+ Новый пациент'), нарушая запрет на плавающие блобы и создавая дубль ярких акцентов.
- **Предложение дизайнера (Как должно быть):** Скрывать FAB ИИ на мобильных экранах с собственным действием (или перенести ИИ в таб/топбар), а '+ Новый пациент' закрепить как аккуратную нижнюю панель или кнопку в шапке списка.
### VAP-R1-0049 [P1] (OPEN) — PatientsView · Ось 7 · Зона: `patient-header-copy-phone`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/patients/header/PatientTopHeaderIdentity.tsx:78-86`
- **DOM-элемент:** `button[aria-label='Скопировать телефон']` («Скопировать телефон»)
- **DOM-замер:** undersizedTargets: width=20, height=24 (expectedMin 28x28)
- **Проблема (Факт):** Иконочная кнопка копирования номера телефона имеет размер 20x24px — меньше минимального порога кликабельности на ПК 28x28px.
- **Предложение дизайнера (Как должно быть):** Увеличить кнопку копирования телефона минимум до 28x28px (w-7 h-7 p-1.5) или сделать кликабельной всю пилюлю с телефоном.
### VAP-R1-0052 [P1] (OPEN) — PatientsView · Ось 9 · Зона: `patient-whatsapp-confetti`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/patients/whatsapp/WhatsappTemplatePicker.tsx:30-37`
- **DOM-элемент:** `div.grid.grid-cols-1.sm\:grid-cols-2 button svg` («Напоминание / Подтверждение / Профгигиена / Осмотр / Снимок КТ / План лечения / Маршрут»)
- **DOM-замер:** 7 разноцветных иконок (amber-500, emerald-500, cyan-500, purple-500, indigo-500, rose-500) внутри одной карточки быстрых шаблонов
- **Проблема (Факт):** Карточка 'Быстрые шаблоны' пестрит 6 разными яркими цветами иконок подряд (жёлтый, зелёный, голубой, фиолетовый, индиго, розовый), превращая блок сообщений в радужное конфетти.
- **Предложение дизайнера (Как должно быть):** Перекрасить все иконки быстрых шаблонов в спокойный монохромный цвет text-[var(--muted)] / currentColor, сохраняя чистоту рабочей поверхности.
### VAP-R1-0053 [P1] (OPEN) — PatientsView · Ось 9 · Зона: `patients-typography-chaos`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_dark.png`
- **Локация в коде:** `apps/web/src/components/patients/PatientNoShowRisk.tsx:125,129,139,143`
- **DOM-элемент:** `[data-testid='patient-no-show-risk'] .text-\[10px\], body` («Визитов / Неявок / Отмен / Дисциплина (10px) · 10 font sizes»)
- **DOM-замер:** typographyBloat: FONT_SIZE_CHAOS (distinctFontSizesCount=10 > 9) + text-[10px] в карточке дисциплины визитов
- **Проблема (Факт):** На экране картотеки одновременно 10 разных размеров шрифта (>9 порог хаоса), а подписи метрик в 'Дисциплина визитов' набраны микрошрифтом 10px.
- **Предложение дизайнера (Как должно быть):** Унифицировать размеры шрифта на экране до 4 ступеней (20px/15px/13px/12px) и заменить text-[10px] в PatientNoShowRisk.tsx на text-xs (12px).
### VAP-R1-0038 [P2] (OPEN) — PatientsView · Ось 2 · Зона: `patients-filter-toolbar-search`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/patients/filterToolbar/PatientsSearchInput.tsx:18-31`
- **DOM-элемент:** `input.dente-search-input` («ФИО ил»)
- **DOM-замер:** Контейнер header.patients-header (overflow-hidden) сжимает input поиска из-за 9 соседних табов и кнопок
- **Проблема (Факт):** В верхнем тулбаре картотеки поле поиска сжато настолько, что placeholder 'ФИО или телефон...' обрезается посередине слова как 'ФИО ил'.
- **Предложение дизайнера (Как должно быть):** Увеличить минимальную ширину .patients-search-box до 220px и перенести второстепенные фильтры ('Профосмотры', 'Снимки', 'Потерянные') в компактное меню 'Фильтры' или дропдаун.
### VAP-R1-0042 [P2] (OPEN) — PatientsView · Ось 3 · Зона: `patient-card-header-identity`
- **Стейт:** `desktop` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_1440x900_light.png`
- **Локация в коде:** `apps/web/src/components/patients/header/PatientTopHeaderIdentity.tsx:70,77`
- **DOM-элемент:** `div.patient-top-header` («Карта № 01A23261 • +79267710345»)
- **DOM-замер:** Телефон выведен без маски +79267710345, номер карты — обрезком UUID 01A23261
- **Проблема (Факт):** В шапке карточки пациента телефон показан сырой строкой '+79267710345' (в списке слева — '+7 (926) 771-03-45'), а рядом выведен технический обрубок UUID 'Карта № 01A23261'.
- **Предложение дизайнера (Как должно быть):** Форматировать телефон единой маской +7 (XXX) XXX-XX-XX и заменить UUID-префикс на последовательный человекочитаемый номер карты пациента или скрыть его в метаданные.
### VAP-R1-0046 [P2] (OPEN) — PatientsView · Ось 5 · Зона: `patient-header-avatar-and-mobile-chips`
- **Стейт:** `all` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/patients/header/PatientTopHeaderIdentity.tsx:34`
- **DOM-элемент:** `div.bg-gradient-to-br, .mobile-patients-chips-scroller svg` («ВА / С аллергией / С долгом / Матрица»)
- **DOM-замер:** Градиент bg-gradient-to-br на аватаре + разноцветные иконки rose-500/amber-500/#2e8b57 на мобильных чипах в MobilePatientsFilterChips.tsx:58,74,96
- **Проблема (Факт):** На аватаре пациента применён запрещённый самодельный градиент bg-gradient-to-br, а в мобильных фильтрах настроен цветовой светофор (красный, янтарный, зелёный, чёрный) на иконках чипов.
- **Предложение дизайнера (Как должно быть):** Заменить градиент аватара на спокойную тональную плашку var(--primary-soft) с цветом текста var(--primary), а иконкам мобильных чипов задать currentColor.
### VAP-R1-0051 [P2] (OPEN) — PatientsView · Ось 8 · Зона: `mobile-filter-chip-matrix`
- **Стейт:** `mobile` / `all` | **Скриншот:** `artifacts/visual-audit/round_1/shots/003_patients_PatientsView_390x844_light.png`
- **Локация в коде:** `apps/web/src/components/patients/mobile/MobilePatientsFilterChips.tsx:105`
- **DOM-элемент:** `button[data-testid='mobile-chip-matrix']` («Матрица»)
- **DOM-замер:** Непрозрачный ярлык фильтра 'Матрица' вместо клинического названия
- **Проблема (Факт):** Мобильный фильтр называется абстрактно 'Матрица', что непонятно администратору без наведения.
- **Предложение дизайнера (Как должно быть):** Переименовать 'Матрица' в 'Снимки' или 'Поиск снимков' по аналогии с десктопным тулбаром.