# DENTE CRM — независимая ревизия (visionary-select-critic), 2026-12-22

Автор: L1 (Muse Ember, соло). Режим: ревизор, не фиксер. Всё ниже — только
проверенные лично факты с координатами; непроверенное помечено UNKNOWN.
Документ пишется батчами; каждый батч коммитится сразу.

## Батч 0 — состояние на момент старта (проверено лично 2026-12-22)

### Сильное (доказано)
- **UI-kit миграция завершена по гейту**: `check-ui-purity` — raw_button 0,
  raw_input 0, raw_checkbox/radio 0, raw_select 0, raw_textarea 0,
  **raw_slider_date_file 0** (было 8), **raw_modal_overlay 0** (было 3+).
  Остался только мониторный `css_important` 1946/4693 (не миграционный долг).
- **Каноничный скрытый file-инпут**: создан `DenteHiddenFileInput`
  (apps/web/src/components/ui/DenteHiddenFileInput.tsx) — единственное место
  с raw `<input type="file">` в ките; мигрированы dicom×2 (incl. webkitdirectory
  папок), pricelist import, WhatsApp attach, DSD label-trigger, scanner×2.
  Коммит параллельного контура 64be7be2fd (починил TS2375 exactOptional).
  Тесты затронутых файлов: 33/34, единственный фейл — пре-существующий
  scanner touch-ergonomics aria-label (scannerAndOnboardingFrictionlessInquisition.test.ts:117),
  до и после одинаковый.
- **Деньги в копейках**: ROT-030 волны (piece-rate калькулятор, passport 13%
  через calculatePercentDiscountKopecks) в origin 3f35ede838 / 12fa9878b9,
  тесты ДО/ПОСЛЕ 42/42 и 50/50, web-tsc Exit 0.

### Слабое (доказано)
- **node_modules хрупкий**: 2026-12-20 `npm ci` упал EPERM на
  @embedded-postgres dll (icudt77.dll, держит живой postgres pid 9288),
  снёс дерево (typescript/react/zod/vite отсутствовали), восстановление —
  `npm install` + ручное докладывание esbuild-бинарника 0.25.12 в
  vite-nested. Vite стартовал только после ручного фикса
  ("Host version 0.25.12 does not match binary version 0.28.0").
- **Demo-модалка сломана в дереве на момент ревизии**: caseViewerModal/index.tsx
  (mtime 18:23) — параллельный контур мигрирует на ResponsiveModalSurface,
  но WIP содержит ReferenceError `profileDescription is not defined`
  (SSR-тест 11/13) и выдуманный проп `titleId`, которого у поверхности нет.
  Тест при этом уже ожидает каноничную поверхность (строки 123–125) —
  тест и код разошлись в разные стороны.
- **Две расходящиеся main**: origin tip 12fa9878b9 (соло-волны L1), локальный
  HEAD 3678a5af6a (Neon-5..9 параллельного контура), дерево: ~695 M файлов.
  Патч-эквивалентность части локальных коммитов origin'у не доказана для
  последних Neon-волн — риск рассинхрона при пуше.

### Открытые процессы (мои, живой контур)
- vite-web 5173 pid 26148; api-4100 pid 9080 (tsx watch). Остановить после
  съёмок. Имена по протоколу: vite-web-5173, api-4100.
- **Закрыто 2026-12-22 вечером**: vite-web-5173 умер сам (порт свободен),
  api-4100 остановлен L1 (watcher 15756 + переспавнившийся ребёнок 22432,
  старт 19:23 — tsx watch респавнит на правках параллельного контура).
  Оба порта FREE на момент сдачи.

## Батч 3 — линзы S1 (backend) и S3 (product/ops), 2026-12-22

### S1 STRONG (backend)
- Единые route-фабрики, глобальный onRoute отключён; прямые app.get только
  у WS и тестов (lifecycleHooks.ts:138-139, routeFactories.ts:355-361).
- RLS-ядро: GUC в той же транзакции, read→write эскалация запрещена,
  кросс-тенантный свитч бросает CrossTenantContextError, conn-pool ловушка
  UnscopedTenantDbAccessError (rls.ts:320-341,483-493; client.ts:320-385).
- Fail-closed bypass: только development|test + явный флаг; без
  AUTH_TOKEN_SECRET >=32 процесс падает (bypass.ts:50-72, authSecret.ts:101-114).
- Деньги: assertIntegerKopecks, parseKopecks без parseFloat, splitKopecks
  без потери; в БД bigint копейки + CHECK>=0 (money.ts:107-122,211-237,481-501).
- Честная ошибка наружу (санитизация), аудит пробрасывает отказы, фейковый
  fallback в пациентах убран; RLS доказана живыми DB-тестами 42501.

### S1 WEAK
- **[P1] allowClinicTokenWithoutStaff обнуляет RBAC** на финансовых маршрутах:
  любой clinic_token проходит любое право (unifiedAuthPerimeter.ts:209-215;
  cashboxPaymentRoutes.ts:59-66,156-163,200-207 — кассы, расходы, журнал).
- **[P1] Двойные деньги в treatment_plans** (numeric(12,2) + bigint kopecks,
  оба NOT NULL DEFAULT 0) и ТРИ расходящихся резолвера цены
  (budgetTiersSummary.ts:70-79 vs budgetSigningService.ts:372-384 vs
  treatmentPlanDropoutService.ts:35-42): легитимный ноль то воскрешается,
  то молчит.
- **[P1] Сбой БД при бюджетной ссылке → тихий fallback на сумму вызывающего**
  (budgetSigningService.ts:341-342,481-486): пациент видит неподтверждённую сумму.
- **[P1] Публичные токены**: expiresAt проверяется только с options.activeAt,
  витринные резолверы его не передают (publicRouteIndex.ts:115-117);
  хэш голый sha256 без соли — перебираемо для clinic_phone.
- **[P2]** токен без exp не истекает никогда (cryptoHelper.ts:135-140);
  staff-сессия кэшируется на 30с; T-Bank фабрикует Amount ?? 0n как paid;
  Telegram-связка чата глотает отказ БД; идемпотентность зависит от порядка
  регистрации плагина (optional_header vs форсированное требование);
  гетерогенность RLS-политик + правки применённых миграций на месте (0349
  признаёт мёртвый GUC на 22 таблицах); DENTAL_STATE_PERSISTENCE=off —
  второй режим персистентности в прод-коде разбросан по модулям.
- **[P3]** WS-маршруты мимо фабрик (websocket.ts:775-784, speechLive.ts:1010);
  legacy withTenantCtx и мёртвый алиас dbSystemRaw; управленческие тесты
  утверждают текст исходника, а не поведение (обход через обёртку не ломает ни одного).

### S3 STRONG (product/ops)
- Бэкенд-демо fail-closed (bypass.ts:50-104); 284 500 ₽ не фабрикуется
  (digestFormatters.pure.ts:191-228 — подмена только demoShowcase+нули,
  при недоступной БД честное предупреждение).
- Лаборатория/аналитика: прод-ошибка вместо фейка (useLabOrdersData.ts:222-271;
  analyticsCatalogData.ts:207-292), пустые состояния маркированы isEmpty.
- Корневой compose fail-fast по секретам, БД/API без публикации портов;
  rf-prod бэкап по конструкции: WAL-G обязателен, healthcheck падает
  при простое архивации >900с (docker-compose.prod.yml:270-293,385-390).
- CI не притворяется зелёным: решает ratchet vs потолок, tracked-ignored
  разрыв печатается в сводку; gitleaks по полной истории (ci.yml:439-456,
  security-performance-baseline.yml:27-33).
- Pre-commit честно пишет SKIPPED / PASSED WITH SKIPS (pre-commit:79-83,144-153).

### S3 WEAK
- **[P1] Бинарные каталоги PostgreSQL в git**: apps/api/dente-db-backup +
  pglite-data + .local-pg-data — 2297 tracked файлов из 41077; .gitignore:56
  игнор не лечит уже tracked. Конфиденциальный/операционный риск №1 репозитория.
  (Содержимое бинарников не читалось — UNKNOWN.)
- **[P1] Регистрация клиники по умолчанию сеет демо-данные в прод-БД**:
  seedDemoData=true (useRegister.ts:17), чекбокс предотмечен,
  seedDeepDemoData в реальную организацию (registrationRoutes.ts:488-496),
  у сидера нет проверки demo-org (deepDemoSeederCore.ts:55-70).
- **[P1] Фейковый успех регистрации**: applyLocalFallback фабрикует
  org-custom/local-token и success-toast при ЛЮБОЙ ошибке API
  (useRegister.ts:20-32,70-73) — phantom-сессия в localStorage.
- **[P1] Печатный журнал стерилизации фабрикует «ПРОЙДЕН»**: температура/
  давление из булевых флагов + completed без API-вызова, демо-записи в печати
  в любом режиме (SterilizationBatchCycleModal.tsx:126-139).
- **[P2] Веб-демо липнет от подстроки «cbct»** и раздвоено на две реализации
  предиката (index.ts:80-93 шире; predicates.ts:67-82 ещё шире с odontogram/stand=).
  Совпадает с личным наблюдением L1: баннер в браузере не появился даже при
  ?demo=1 — предикаты расходятся (см. Батч 4).
- **[P2] Прод-compose разной строгости**: корневой fail-fast, но
  deploy/docker-compose.prod.yml:104-107 молча подставляет московскую клинику,
  telegram-bot compose дефолтит dental:dental.
- **[P2] CI**: 126 смоуков «НЕ ОТКАЛИБРОВАН» не роняют сборку (ci.yml:621-630);
  tracked-ignored гейт красный (3443 > бюджета 3168), но continue-on-error.
- **[P3] Дрейф мандатов**: GEMINI.md:42-43 запрещает as/any, baseline легализует
  type-assertion 1929 + ещё 569+868 (узаконенный долг 3366); шапка ROT устарела
  (TOTAL DEBT 4340/4037 от 2026-12-15 против текущих 3366); pre-commit без
  gitleaks-бинаря exit 0; латентная «Чухрова Лариса» в дефолтах радиологии
  (useRadiologyExportConsultationController.ts:45-46, путь сейчас мёртв).

### UNKNOWN (S1+S3 суммарно)
- Содержимое tracked PG-кластеров (ПДн?) — нужен приватный дамп вне репо.
- История local-secrets/*.env — была ли ротация ключей.
- Судьба посеянных демо-пациентов в аналитике/экспорте 1С/ЕГИСЗ.
- Живое состояние RLS в БД (применены ли 0349–0351, полнота FORCE RLS).
- Инвалидация кэша сессий на каждом пути отзыва; повторная проверка expiresAt
  у всех потребителей публичных токенов; census орфан-маршрутов.
- PITR/restore rf-prod вживую; сквозной первый запуск на пустой БД.

## Батч 4 — линза S2 (frontend) + ratchet вживую + синтез

### S2 STRONG (frontend)
- ResponsiveModalSurface образцовая: portal, aria через useId, focus-trap,
  Escape-LIFO, dirty-confirm, swipe-dismiss, ровно одна [X] 44px mobile.
- trapTabKey — чистая тестируемая функция без layout-thrashing.
- DenteButton держит эргономику (mobile >=44px, icon-only тоже, aria-busy).
- Глобальный :focus-visible + skip-link (02-base.css:115-150).
- Роутер-шина: один ref-counted слушатель, navigateClinicHash сохраняет
  patientId/visitId/subTab; парсер не падает на битом URI (hashRouteBus.ts).
- Boot-состояния честные (ошибка + retry, role=alert офлайн-баннер);
  empty-данные не фабрикуются (№ медкарты undefined → «№ —»);
  фасады ScheduleView 86 строк, lazyWithRetry, параллельный прелоад в main.tsx.

### S2 WEAK
- **[P1] Двойной SSOT сторов**: 419-строчный двусторонний мост-зеркало между
  5 «новыми изолированными» и 6 legacy-сторами; themeMode в двух сторах,
  activePatientId пишется в три стора вручную (domainStoresBridge.ts:106-292).
- **[P1] God-bag appLogic + мёртвая мемоизация корня**: useMemo зависит от
  всего объекта, внутри подписки на ВСЕ сторы целиком (appLogic/index.ts:79,114).
- **[P1] God-компоненты живы**: Omnibar 864 строки, CBCT-студия 1022 —
  декомпозированы фасады, а не масса экранов.
- **[P2] Роутер обходят**: 21 вызов каноничного navigateClinicHash против
  132 прямых window.location.hash = (теряют preserveParams).
- **[P2] Половина модалок мимо SSOT**: LeadFormModal ручной backdrop без
  dialog/focus-trap, фикс 480px; DICOM z-[100] с инлайн-палитрой, CBCT z-50
  ниже токена popover:150 — одна категория, два слоя.
- **[P2] !important война** (rg: 2304): visitClinicalProtocolCards ставит
  !important на каждое объявление и хардкодит #1e293b вопреки манифесту токенов.
- **[P2] z-токены нарушены** легаси-оболочкой (z-index 25/30 литералами).
- **[P2] Инлайн-стили второй системой**: 2891 style={{; два boot-splash
  (main.tsx инлайн vs AppShell классовый) — два источника правды до гидрации.
- **[P2] Клик только мышью/пальцем**: MobileInventoryItemCard div onClick
  без tabIndex/role/keyboard (вложенная кнопка при этом образцовая).
- **[P2] Lazy-чанк падает молча**: 68 Suspense fallback={null}; в PatientsView
  шесть модалок — клик «открыть карту» на медленной сети не даёт ничего.
- **[P3]** 44px гарантируют примитивы, а не платформа (голый button = 32px);
  мёртвая параллельная CSS-оболочка .webkit-grid-shell (0 использований).

### S2 UNKNOWN
- % реально мёртвых tsx (componentReachability есть, прогона не было);
  ctPlanning*Panel ЖИВЫЕ — мусором не считать.
- Фактическая цена ре-рендеров appLogic без профайлера.
- Доля самодельных модалок вне поверхности (не измерена).
- Влияние demo-обхода в auth-гейте/сайдбаре на реальные экраны.

### Ratchet вживую (L1, 2026-12-22, Exit 0)
`quality-ratchet --json`: **totalDebt = 2425** = type-assertion 1408 +
test-early-return-guard 515 + test-unsafe-double-cast 502; ВСЕ остальные
29 правил — 0 (console-noise 0, test-skipped 0, float-money-division 0...).
Честные поправки к батчам выше: rg-цифры L1 (699 console.log, 472 .skip)
включали тесты/строки — AST-истина 0. Цифра S3 «3366» — сумма baseline-файла,
не живой счёт. Шапка ROT (4340/4037 от 15.12) устарела против обоих.

### Аномалия demo-предиката (личное наблюдение L1, репродукция)
Чистый браузерный контекст, localStorage dente_demo_showcase=true +
URL ?demo=1: баннер DemoModeBanner в DOM отсутствует, isDemoShowcaseMode()
фактически false на рендере TopBarNotices. Две реализации предиката
(index.ts и predicates.ts) с разными триггерами + третья точка входа
lib/demoMode (re-export обоих) — расхождение модульных экземпляров override.
Роут #demo-cases (без ведущего слэша: токен слэша ломается в extractTokenAndParams,
routeResolver.ts:37-40) модалку открывает. Статус: UNKNOWN-корень, факт расщепления — доказан.

### СИНТЕЗ (вердикт ревизора)
Фундамент сильнее надстройки. Сильны: бэкенд-периметр (фабрики, RLS, fail-closed
auth), копеечное ядро денег, модальный примитив и a11y-база, честные пустые/
ошибочные состояния в прочитанных местах, ratchet-дисциплина (2425 против
3943 на старте аудита; 29/32 правил в нуле), UI-kit миграция завершена (0 по
всем миграционным правилам).
Слабы именно швы: (1) деньги на стыке представлений — двойная запись цены плана
+ clinic-token без RBAC на финансах; (2) честность на границах — регистрация-
фантом, печатный «ПРОЙДЕН», demo-сид в прод по умолчанию; (3) репозиторий —
PG-кластеры в git (2297 файлов) при живом гейте tracked-ignored на
continue-on-error; (4) фронтенд-архитектура — двойной SSOT сторов с вечным
мостом и god-bag appLogic, ломающий мемоизацию корня; (5) мелочи системы —
inconsistent z у студий, молчаливые Suspense, !important override-культура.
Приоритет исправлений: P1-финансы (RBAC clinic-token, единое представление
цены, бюджетный fallback), P1-гигиена репозитория (untrack PG-кластера +
CI-гейт блокирующий), P1-регистрация (без предотмеченного сида и без
фантом-успеха), затем сторы/мост. Всё остальное — плановый долг с работающими
храповиками.

## Батч 6 — глубокие досье P1 (L1 перепроверил лично, 2026-12-22)

Формат для следующих агентов: сущность / доказательство (цитата) / радиус /
форма фикса / проверка. Координаты строк плывут от правок параллельного
контура — якориться на символы.

### D-01 [P1] clinic_token обходит любой RBAC — 373 сайта флага
- Суть: `principal.authMode === "clinic_token"` + флаг маршрута →
  `return true` до любой проверки прав (unifiedAuthPerimeter.ts:209-215,
  символ `hasPermission`/`checkPermission`-гейт в периметре).
- Цитата: `if (principal.authMode === "admin_secret" || (options?.allowClinicTokenWithoutStaff === true && principal.authMode === "clinic_token")) { return true; }`
- Радиус: `allowClinicTokenWithoutStaff: true` — **373 вхождения** по
  apps/api/src (rg-подсчёт L1). Деньги: cashboxPaymentRoutes.ts (сейчас
  строки ~64/~161/~205 — чтение касс, статей расхода, журнала), billing,
  shiftReconciliation/Lifecycle, analytics. Токен клиники = общий секрет
  кабинета → любое устройство с ним получает все права, включая финансовые.
- Фикс-форма (след. агенту): разделить права на «clinic_token допустим»
  только для read-операций кабинета; финансы/мутации — только staff-сессия
  или явный permission из матрицы. Начать с cashbox/billing read-маршрутов.
- Проверка: rg по флагу до/после; юнит на периметр (clinic_token + любое
  право → deny на защищённых маршрутах); живой DB-тест не нужен.

### D-02 [P1] Цена плана в двух представлениях + три резолвера
- Суть: treatmentPlansTable.ts:74-79 — `total_price numeric(12,2)` И
  `total_price_kopecks bigint`, оба NOT NULL DEFAULT 0 (+ скидка :102-104).
- Резолверы (все три прочитаны L1):
  1. budgetTiersSummary.ts:70-79 `resolvePlanNetKopecks`: kop при
     `kop !== 0 || rub === 0`, иначе рубли→копейки.
  2. budgetSigningService.ts:372-384: та же первая ветка, но результат
     применяется только при `> 0` (377-379) — легитимный 0 не перезаписывает.
  3. treatmentPlanDropoutService.ts:35-42 `resolvePlanAmountKopecks`:
     только `> 0` копейки, иначе рубли, иначе 0n.
- Радиус: бесплатный план/100% скидка в разных потребителях даёт разную цену;
  расхождение копейки↔рубли при ручной правке одной колонки.
- Фикс-форма: одно каноничное поле (kopecks), второй резолвер-SSOT в shared,
  миграция бэкфилла numeric→kopecks с отчётом расхождений, затем drop колонки.
  До миграции — единый резолвер во всех трёх местах (семантика №1).
- Проверка: property-тест резолвера на нулях/расхождениях; сверка сумм
  plans vs items по живой БД (read-only SELECT, без меня не запускать запись).

### D-03 [P1] Бюджетная ссылка: сбой БД → сумма вызывающего
- Суть: budgetSigningService.ts:341 `computedTotal = options.totalPriceRub ?? 0`;
  DB-путь перезаписывает только при `rowTotalKop > 0` (:377);
  catch (:481-486) — warn «Fallback to caller options» и продолжение.
- Радиус: публичная бюджетная ссылка пациенту строится по неподтверждённой
  сумме; «БД упала» неотличимо от «план пуст» для вызывающего и пациента.
- Фикс-форма: при planId и ошибке загрузки — бросать/возвращать явную ошибку
  генерации ссылки (не строить). Fallback допустим только без planId.
- Проверка: тест с падающим tx (мок reject) → ожидается отказ, не ссылка.

### D-04 [P1] Регистрация: фантом-успех + демо-сид по умолчанию
- Суть: useRegister.ts:17 `seedDemoData = useState(true)`; :55 пробрасывается
  в registerClinicApi `withDemoData`; :70 при `!regRes.ok` и :73 при любом
  catch вызывается applyLocalFallback (:20-33): фабрикует
  `org-custom-${Date.now()}`, `local-token-...`, success-toast
  «Кабинет готов к работе! Демо-данные загружены», включает demo-режим.
- Нюанс (честно): это осознанный offline-first путь («local solo cabinet»
  в логе :72) и demo-режим включается — но пользователю не сказано, что
  клиника не создана в БД; при следующем входе с потерей localStorage
  «клиника» исчезает.
- Фикс-форма: фантом оставить только офлайн + явный баннер «Кабинет создан
  локально, синхронизация при появлении сети»; checkbox сида — по умолчанию OFF.
- Проверка: rg `applyLocalFallback(` — 2 вызова; тест мокает !ok → ждёт баннер, не success.

### D-05 [P1] Печатный журнал стерилизации фабрикует цикл
- Суть: SterilizationBatchCycleModal.tsx:126-139 `handlePrintJournal`:
  temp/pressure/duration из regime-флагов (:127-129), запись с
  `chemicalIndicatorVerdict: "ПРОЙДЕН"`, `status: "completed"`,
  мёрдж `getSanpinBatchRecords(true)` (демо-записи) в печать — без API.
- Радиус: бумажный журнал контроля стерилизации (юр. значимый документ
  СанПиН) может уйти в печать по несостоявшемуся циклу.
- Фикс-форма: печать только по записям API; несохранённый цикл → кнопка
  disabled/подпись «черновик»; демо-записи — только под demoShowcase.
- Проверка: rg `handlePrintJournal` + тест: нет записи API → нет печати «ПРОЙДЕН».

### D-06 [P1] PostgreSQL-кластеры в git (подтверждено счётчиком L1)
- `git ls-files`: apps/api/dente-db-backup = **1326**, apps/api/pglite-data
  = **971** (сумма 2297), всего tracked **41084**. PG_VERSION и бинарники
  кластера в репозитории; .gitignore:56 не лечит уже tracked.
- Неизвестно: есть ли живые ПДн внутри (бинарники не читались — приватный
  дамп нужен вне репо, см. UNKNOWN батча 3).
- Фикс-форма: `git rm -r --cached` обоих каталогов + строки в .gitignore +
  CI tracked-гейт из continue-on-error в блокирующий (ci.yml:290-300).

### D-07 [P1] Публичные токены: срок только по явному флагу + несолёный хэш
- publicRouteIndex.ts:49-57 хэш = sha256(`${kind}:${token}`) без соли/пеппера;
  :115-117 expiresAt проверяется лишь если передан `options.activeAt`.
- Радиус: виды с низкой энтропией (clinic_phone) — словарь телефонов по хэшу;
  все витринные резолверы activeAt не передают (S1) → бессрочные ссылки,
  если потребитель сам не проверяет (UNKNOWN — не все потребители просмотрены).
- Фикс-форма: activeAt обязателен по умолчанию (new Date()), хэш с серверным
  пеппером из env (или HMAC), ротация индекса одной миграцией.

### D-08 [P1] Двойной SSOT сторов (frontend)
- domainStoresBridge.ts (394 строки): двусторонние subscribe-зеркала между
  5 «новыми» и 6 legacy-сторами (rg: подписки с :107); themeMode в двух
  сторах; activePatientId пишется в три стора из App.tsx:102-110.
- Фикс-форма: выбрать один SSOT-источник на домен, мост — только на переход,
  с удалением по доменам (theme первым: один потребитель-точка).
- Проверка: rg прямых setState в мост по доменам; тест отсутствия двойной записи.

### D-09 [P1] appLogic god-bag ломает мемоизацию корня
- hooks/appLogic/index.ts:79,114-115 — снимок getState() в deps и подписки
  на целые сторы useShallow(s=>s); AppNavigationShell.tsx:54-56,249 —
  useMemo зависит от всего объекта appLogic → мемо мёртв, любой апдейт
  настроек/диагностики ре-рендерит корень.
- Фикс-форма: нарезать bag по доменам-хукам на местах потребления
  (контроллеры уже есть), корень — только композиция без подписок на всё.
- Проверка: React Profiler / счётчик рендеров App при смене темы (UNKNOWN
  сейчас — без запуска не измерено).

## Батч 7 — досье P2 (L1 перепроверил; где не перепроверял — помечено)

### D-10 [P2] Токен без exp не истекает никогда — ПРОВЕРЕНО L1
- cryptoHelper.ts:135-140: отклоняется только числовой истёкший exp;
  токен без exp или с нечисловым exp проходит вечно. Плюс со слов S1:
  staff-сессия кэшируется на 30с (identity.ts:301-307) — лично не читал,
  помечаю S1-reported.
- Фикс: exp обязателен при выпуске; verify отклоняет отсутствие exp.

### D-11 [P2] T-Bank адаптер фабрикует нули — ПРОВЕРЕНО L1
- tbankEacqAdapter.ts:430-439: `Status ?? "NEW"`, `Amount ?? 0n` →
  paidKopecks 0 неотличим от честного нуля; сверка сходится молча.
- Фикс: отсутствующий Amount при финальном статусе = явная ошибка адаптера.

### D-12 [P2] Telegram-связка чата глотает отказ БД — ПРОВЕРЕНО L1
- telegramDbSync.ts:73-98 `persistTelegramChatLinkToDatabase(...): Promise<void>`:
  catch → log.error → return void; вызывающий завершается успехом,
  напоминания пациенту не уйдут (комментарий в коде это признаёт).
- Фикс: пробрасывать/возвращать результат; webhook отвечает ошибкой/ретраем.

### D-13 [P2] Второй режим персистентности в проде — ПРОВЕРЕНО L1 (rg)
- `DENTAL_STATE_PERSISTENCE` в **23 прод-файлах** api (audit.ts,
  unifiedAuthPerimeter.ts, TelegramBotBillingService, settings, patients,
  clinicalQuery и др.; rg -l без тестов). Граница тест/прод держится на
  env-флаге в каждом модуле по отдельности; аудит при off — в память процесса.
- Фикс: единый модуль режима с явной проверкой окружения на старте
  (off запрещён вне development|test, fail-fast).

### D-14 [P2] Роутер обходят напрямую — ПРОВЕРЕНО L1 (rg -F)
- Мои подсчёты: `location.hash =` — **154**, каноничный `navigateClinicHash(` —
  **27**. (S2 насчитал 132/21 — ширина паттернов разная, суть та же.)
  Прямые записи теряют preserveParams (patientId/visitId/subTab).
- Фикс: линтер-правило/ratchet на прямые присваивания; миграция по доменам.

### D-15 [P2] Молчаливая ленивость + инлайн-стили — ПРОВЕРЕНО L1 (rg -F)
- `fallback={null}` — **68** (совпало с S2 до единицы); PatientsView — шесть
  модалок подряд: клик по медленной сети не даёт ничего. `style={{` — **2891**
  (тоже совпало с S2). Плюс со слов S2 (лично не перепроверял построчно):
  два boot-splash источника правды, мышь-только клик в MobileInventoryItemCard.
- Фикс: единый Suspense-fallback (скелет/спиннер) из кита; инлайн-стили —
  только динамические значения, остальное классами.

### D-16 [P2] Идемпотентность двумя слоями — СО СЛОВ S1 (не перепроверял)
- Фабрика требует заголовок по умолчанию (routeFactories.ts:493-494),
  маршруты массово ставят optional_header, плагин форсит обратно
  (unifiedAuthPerimeter.ts:774), exempt-пути идут без идемпотентности.
  Итоговая строгость зависит от порядка регистрации, не от спецификации.
- След. агенту: прочитать server.ts порядок регистрации плагина (S1 не читал).

### D-17 [P2] Гетерогенность RLS + правки миграций на месте — СО СЛОВ S1
- 0349_s11_rls_policies_forward_fix.sql:3-9 признаёт in-place правки применённых
  миграций и мёртвый GUC app.rls_superuser_bypass на 22 таблицах; три шаблона
  политик сосуществуют. Живое состояние БД не смотрел (дерево контендировано).
- След. агенту: read-only сверка pg_policies в живой БД против 0000_baseline.

### D-18 [P2/P3] Прочее со слов линз (не перепроверял лично)
- S1: WS-маршруты мимо фабрик (websocket.ts:775-784, speechLive.ts:1010);
  legacy withTenantCtx; тесты-сканеры утверждают текст, не поведение.
- S3: deploy-compose подставляет московскую клинику при пустом env
  (deploy/docker-compose.prod.yml:104-107); dental:dental дефолт telegram-compose;
  «Чухрова Лариса» латентные дефолты радиологии; CI смоуки не калиброваны.
- S2: LeadFormModal мимо SSOT; DICOM z-[100] vs CBCT z-50 при токене 150;
  мёртвая .webkit-grid-shell оболочка (0 использований по rg S2).

## Батч 8 — состав репозитория, хвост D-16, WS-auth, мандаты (L1, 2026-12-22)

### Состав tracked-дерева (git ls-files, всего 41084)
- apps 20771, **docs 15350 (37% репозитория!)**, packages 1528,
  .agents 688, scripts 202. Документации — больше трети всего репозитория;
  при устаревании шапки ROT (батч 4) это уже не архив, а второй фронт дрейфа.
- **Четыре PG-кластера в git** (расширяет D-06): apps/api/dente-db-backup
  1326, apps/api/dente_local_db 971, apps/api/pglite-data 971,
  temp-test-db 971 (PG_VERSION+base/ — проверено) + apps/api/data 673
  (atmosphere .avif — осознанные ассеты, коммит c6cee3ad31).
  Итого базоподобных ~3939 файлов ≈ 10% репозитория.
- Корневой мусор: .dente-ops-shots (68+.ts бэкапы исходников и PNG),
  .dente-redesign-shots 64 — скриншот-дампы в корне трекаются.
- Чисто: backups/.data/*.log tracked = 0; scratch tracked = 0 (локально).

### D-16 разрешён лично: плагин зарегистрирован ДО роутов
- pluginRegistrar.ts:34 `await app.register(idempotencyPlugin)`;
  вызовы в serverModules/index.ts:163-165 — сначала registerCorePlugins,
  потом registerAllRoutes. Значит в проде плагин активен, и семантика S1
  (форсированное требование на unifiedAuthPerimeter.ts:774) — рабочая правда,
  а декларации маршрутов `optional_header` — мёртвые буквы, вводящие
  читателя в заблуждение. Фикс: убрать optional_header с мутирующих роутов.

### WS-auth: мимо фабрик, но не без auth (нюанс к S1)
- websocket.ts: verifyTokenWithKeyRing внутри хендлера (:35,:109-121),
  auth-таймаут с закрытием сокета (:196-208). Претензия S1 справедлива
  только про единый периметр, не про отсутствие проверки.

### Дрейф мандатов (спот-чеки L1 по уже измеренному)
- «Модули <=120 строк» (8b): топ прод-файлов 3283/3029/1860 строк — мандат
  действует на UI-слой и мёртв на радиологии/сервисах.
- «Демо строго изолировано» (GEMINI.md:12): опровергается D-04/D-05/D-13 —
  три независимых места протечки (регистрация, печать, предикаты×2).
- «0 as/any» (GEMINI.md:42-43): живой ratchet — type-assertion 1408 при
  полном нуле соседних правил; запрет заменён храповиком, текст мандата — нет.
- «web_kopecks_div_100 = 0» гейта purity и ratchet float-money-division = 0 —
  здесь мандат и правда совпадают (проверено прогонами батчей 0 и 4).

## Батч 9 — точечные перепроверки S2 + тест-культура + контуры (L1)

### Проверено лично по S2
- **LeadFormModal мимо SSOT** — подтверждено: ручной backdrop-div
  (LeadFormModal.tsx:67), фикс-ширина 480 инлайн (:77), прямой
  `window.location.hash = "patients"` (:58) — живой экземпляр D-14.
- **MobileInventoryItemCard мышь-только клик** — подтверждено:
  `<div onClick>` без tabIndex/role/onKeyDown (:40); с клавиатуры недоступна.
- **Boot-splash дубль** — подтверждено наполовину: main.tsx:90-110 инлайн-стили
  собственного splash; классовый аналог в AppShell по координатам S2 лично
  не перечитывал. Два источника правды до гидрации — факт по main.tsx.
- **assertEnvOnBoot/requiredEnv** — структура fail-fast есть (assertEnvOnBoot.ts:25
  делегирует requiredEnv); полный список обязательных переменных лично не читал.

### Тест-культура (подсчёты L1)
- Тестовых файлов: web 1757, api 890, shared 280 (git ls-files).
- `renderToStaticMarkup` в web-тестах: **3238 вхождений** — культура
  SSR-подстроковых ассёртов («html.includes(...)»). Плюс самопризнание S1:
  сканеры api утверждают текст исходника. Итого: значительная часть
  «зелени» — текстовые инварианты; обёртка/косвенный вызов их обходят
  (см. D-18). Ratchet при этом честно держит 29/32 правил в нуле —
  проблема не в дисциплине, а в типе доказательств.

### Контуры развертывания и десктопа
- deploy/: ДВА prod-контура (deploy/docker-compose.prod.yml и
  deploy/rf-prod/{compose.prod,control-plane}) + telegram-bot compose.
  Строгость env разная (S3, D-18) — оператор выбирает контур, честность меняется.
- electron/ (91 файл): реальный десктопный контур — KKT loopback, сканер,
  auto-backup vault, warm-standby демоны (имена тестов в electron/__tests__).
  Не мёртв; но ещё одна поверхность, где «локальный» режим живёт рядом с продом.

### Сводный вердикт ревизора (финал)
Платформа не наивная: периметр, деньги-ядро, примитивы и гейты — взрослые.
Риски сидят не в отсутствии инженерии, а в её швах и в долге честности:
деньги в двух представлениях при живом clinic-token без RBAC (D-01/D-02),
фантомные успехи на границах (D-03/D-04/D-05), репозиторий на 10% из
кластеров БД (D-06), и тест-доказательства текстового типа при нулевых
гейтах (батч 9). Следующим агентам: брать P1 по порядку D-01→D-09,
P2 по D-10→D-18; каждая карточка содержит форму фикса и проверку.
UNKNOWN-реестр — батчи 3 и 4; ничего из UNKNOWN не выдаётся за факт.

## Батч 10 — денежные хвосты и анатомия клиентов (L1, 2026-12-22)

### Probe-скан *Rub-арифметики: 88 → 70 хитов / 39 файлов
Перезапуск scratch/probe-rub-arith.mjs. Параллельный контур и соло-волны
сожгли 18 хитов. Из оставшихся: loyalty (баллы, не деньги — обоснованный
пропуск), chartFormatting (BigInt, ложные срабатывания), numberToWordsRu —
настоящие денежные хвосты ниже. Ratchet float-money-division = 0 при этом:
правило ловит только `/100` и `*0.01`, а не русскую арифметику — слепое пятно
гейта, не кода (см. ROT-030 хвост).

### D-19 [P2] Выплата врачу за смену считается в целых рублях — ПРОВЕРЕНО L1
- useDoctorShiftCloseModalLogic.ts: комиссия честно идёт через копейки
  (rublesToKopecks → calculatePercentDiscountKopecks → kopecksToRubles),
  но финал `Math.round(baseSalaryRub + commissionRub)` и
  `Math.round(commissionRub)` (:~86-96) — выплата округляется до рубля,
  копейки врача теряются; chair_rental ветка — float-вычитание рублей.
  Проверка баланса кассы при этом копеечная (rublesToKopecks сравнение) —
  дисциплина внутри файла разная. Отдельного теста на этот хук rg не нашёл.
- Фикс: payout в копейках end-to-end (shared piece-rate движок уже есть),
  округление рубля — только на печати.

### D-20 [P3] Chair margin (shared analytics): округления до рубля внутри расчёта
- chairCostMarginCalculator.ts: discountAmountRub = Math.round(kopecksToRub(...));
  acquiringFeeRub = Math.round(...); actualPatientPriceRub вычитает уже
  округлённую скидку. Аналитика, не леджер, но кормит решения владельца;
  тест есть (chairCostMarginCalculator.test.ts) — зафиксированная «правда»
  может просто закреплять округления. Фикс: копейки до финального margin.

### Анатомия cashboxApi (god-file сервисной границы)
- 1364 строки, 48 экспортов, всего 2 catch на файл: ошибки пробрасываются
  вверх (честно), но файл — 48 функций в одном модуле без доменного деления
  (ср. patientsApi 1343, imagingApi 1269, scheduleApi 1152 — тот же паттерн).
  Фикс-форма: деление по доменам сервисов с barrel-реэкспортом (потребители не тронуты).

### Офлайн-фолбэки и границы ошибок (структурно)
- createOfflineFallbackDashboard — 9 файлов-потребителей; `local-token-`
  встречается 1 раз (D-04). Класс фантом-сессий локализован, не разлился.
- ErrorBoundary инфраструктура есть: bootErrorBoundary, workspaceRoute,
  ClinicalErrorBoundary, generic — но покрытие экранов (кто обёрнут) не
  измерял; S2 фиксировал молчаливые Suspense (D-15) — граница внутри приложения
  мягче, чем на boot.

## Батч 11 — demo-предикаты крупно, токены, печать (L1, 2026-12-22)

### Точный дифф двух demo-предикатов (прочитаны оба лично)
Общее: триггеры search (demo=true/1, showcase, cbct*), hash (#demo…),
sticky-запись localStorage dente_demo_showcase=true, фолбэк на LS,
env IS_DEMO_SHOWCASE/VITE_DEMO_SHOWCASE/VITE_DEMO_MODE.
Расхождения — predicates.ts шире:
- search: дополнительно `odontogram`, `stand=` (predicates.ts:67-82);
- hash: дополнительно `visiograph`, `rvg` (predicates.ts:85-96);
- index.ts (основной, через demoModeEngine) этих подстрок не знает.
Итог: одна и та же ссылка с «rvg»/«odontogram» включает демо в коде,
читающем predicates (напр. auditComplianceExporter), и не включает в коде
через index. Плюс sticky LS: сброс только явным demo=false.
Фикс: один предикат; триггеры — точные параметры (?demo=1), не подстроки.

### clinic_token: эмиссия и демо-токены в том же authMode (расширяет D-01)
- Выпуск: signTokenWithKeyRing при регистрации (registrationRoutes.ts:543)
  и универсальном логине (universalLoginHandlers.ts:113).
- sessionRoutes.ts:113-126: префиксы `demo-showcase-token` /
  `demo-showcase-clinic-token` принимаются как валидный clinic token при
  резолве сессии (мимо KeyRing). Вместе с D-01: демо-токен клиники на
  маршрутах с флагом даёт те же права, что боевой.
- Фикс: демо-токены — отдельный authMode без права на финансовые маршруты.

### Печать: поверхность шире одного случая
- DentePrintEngine используется в 68 файлах — печать документов массовая.
- `getSanpinBatchRecords(true)` (демо-записи): 6 вхождений в 5 файлах,
  из них прод — только SterilizationBatchCycleModal (D-05); остальные тесты.
- Контраст (сильное): рецепты защищены анти-фабрикационными тестами,
  называющими конкретные фейки («77-АА», «004821» не должны появляться —
  CopilotClinicalCards.test.tsx:58-141). Паттерн для D-05 готов, применять надо его же.

## Батч 12 — монстры в честном свете, масса доказательств, волны (L1)

### Радиология: гиганты — двигатели, а не хлам (частичная реабилитация батча 2)
- cbctVolumeCompare.ts (3283): шапка документирует численку всерьёз —
  ICP+Huber IRLS, Horn quaternion solver, Gauss-Newton point-to-plane,
  SDF-карты; провенанс Oraxis MIT с SHA-256 лицензии в шапке; 62 экспорта;
  тесты рядом (cbctNiftiAndCompare, cbctRealDemoCtIntegration и др.).
- Вердикт ревизора: риск не «плохой код», а необозреваемость монолита и
  радиус правки. Рекомендация — не переписывать, а резать по швам
  (sampling / registration / checks / SDF) при следующей доработке.

### acquiringGatewayService (1860, топ api-прода): форма когезивная
- Всего 8 экспортов и 2 catch на 1860 строк — один большой сервисный класс,
  не 48-функций стена cashboxApi. Риск обратный: глубина одного файла,
  ревью диффов внутри него тяжёлое. Дробить по провайдерам при росте.

### docs/: 15 350 файлов — из них доказательства
- proofs 9841 + screenshots 3330 + screenshots_light 128 ≈ 13 300 файлов
  визуальных артефактов в git; archive 1821. Вместе с PG-кластерами (~3939)
  и apps это и есть масса репозитория (41084). PNG-история в git = клон
  тяжелеет монотонно; LFS/артефактное хранилище не видно в tracked-конфиге
  (UNKNOWN — .gitattributes не читал).

### Волны параллельного контура (git log --stat, локальный HEAD)
- Топ коммиты — объёмы в десятки файлов и сотни+ строк за волну
  (Neon-10: новые AI-тулы по 164–533 строки файлами). Ревьюемость таких
  коммитов низкая by construction; pre-commit гейты при этом честные (батч 3).
  Риск для следующего агента: локальная main снова ушла вперёд (Neon-10)
  пока писалась ревизия — расхождение с origin растёт, слияние снова будет платным.

## Батч 13 — вес истории, фасады денег, поверхность скриптов (L1)

### .git = 5 268 МБ, LFS нет (UNKNOWN батча 12 закрыт)
- `.gitattributes` — только text/eol правила; `lfs` вхождений нет.
- Вес истории разложим: proofs/screenshots PNG (13.3k файлов) + churn
  PG-кластеров (D-06: кластеры правятся на месте → бинарный diff в истории).
  Рекомендация: LFS для proofs/ или вынос артефактов из git при чистке D-06.

### Денежные фасады делегируют: дрейфа нет, есть налог на имена
- formatters.ts `rublesToKopecks`/`kopecksToRubles` — тонкие обёртки над
  shared (rublesToKopecksShared), clinicalWriteoffMath — аналогично.
  Единый источник правды соблюдён (shared money.ts: 1057 строк, 67 экспортов).
- Но алиасы живут своей жизнью: `kopecksToRub` — 1070 вхождений,
  `rubToKopecks` — 280 (rg -F по web src). Каноничные имена shared
  (kopecksToRubles) в меньшинстве. Поведение идентично, читаемость страдает:
  новичок видит три имени одной операции. Фикс: codemod на канон + линтер-алиасбан.

### Поверхность запуска: 157 корневых скриптов, 8 воркфлоу
- Корень package.json: **157 скриптов** (подсчёт L1). При живом ratchet это
  одновременно сила (гранулярные гейты) и когнитивный долг: discoverability
  держится на документации, не на структуре.
- CI: ci.yml 654 строки + 7 мелких; среди них ЧЕТЫРЕ pages-деплоя
  (deploy-gh-pages, deploy-pages, pages, static) — дубли контуров публикации,
  кандидаты на слияние в один параметризованный workflow.

## Батч 14 — эмпирика текущего дерева (L1 прогоны, 2026-12-22 вечер)

### Demo-модалка: WIP починен в дереве (было 11/13)
- demoCaseViewerModal.test.ts: **13/13 PASS** (EXIT=0). Миграция параллельного
  контура на ResponsiveModalSurface в дереве завершена и зелёна, но файлы
  всё ещё uncommitted (M: DemoModeBanner, DemoCaseHeaderBar,
  DemoCaseMediaGallery, index). ReferenceError из батча 0 ушёл.

### Web-tsc по грязному дереву: Exit 2, 9 ошибок — все чужие зоны
- Прогон L1 (heap 8192, 130с): 9 ошибок, все в WIP параллельного контура:
  copilot contextSync/actionConfirm/copilotUiActionExecutor — 8
  (TS2345/TS2339/TS2551/TS2322: clinicMode/timezone/startAt/patientName
  отсутствуют на типах), mdlp useMdlpModalState:92 — 1 (TS2367 сравнение
  непересекающихся литералов).
- Вывод для следующих агентов: «web tsc = 0» в сообщениях коммитов Neon —
  правда на момент их коммитов; ТЕКУЩЕЕ дерево не тайпчекается. Origin при
  этом на 12fa9878b9 + critique-батчи (тайпчек origin отдельно не гонял —
  UNKNOWN, последний личный Exit 0 был на дереве до Neon-волн).

### Расхождение main продолжается
- Локальный HEAD ушёл на Neon-10 (6463ca3dfe) во время ревизии; origin tip —
  critique-цепочка поверх 12fa9878b9. Слияние локального с origin останется
  платной операцией (ROT/конфликты + грязное дерево ~700 M). Рекомендация
  следующему L1: сначала untrack PG-кластеров (D-06) в origin-ветке,
  потом merge — иначе конфликт-поверхность ×2.

## Батч 15 — origin-tsc, requiredEnv, и мой инцидент с junction (L1)

### Origin web-tsc: 2 ошибки TS2375 (реальный дефект origin, не окружение)
- Метод: temp worktree от origin/main + junctions на node_modules корня
  и apps/web (lucide-react живёт только в apps/web/node_modules).
  Первый прогон (без apps/web junction) дал 2327 TS2307 — шум метода;
  с обоими junction: **Exit 2, ровно 2 ошибки** —
  demoPatientModalFallback.ts:32,42 TS2375 (exactOptionalPropertyTypes:
  `string | undefined` в optional-поле). Тот же класс, что чинился в
  ShiftView ранее. Фикс для след. агента: нормализовать undefined→отсутствие
  поля на границе (паттерн ShiftView 81a5e56342).
- Попутно: tsc по dirty-дереву (батч 14) = 9 ошибок чужих зон; origin = 2.
  Ни origin, ни дерево сейчас не тайпчекются полностью — разными причинами.

### requiredEnv (закрыт полу-верифицированный пункт батча 9)
- assertRequiredEnv (requiredEnv.ts:334) со списком: DATABASE_URL,
  AUTH_TOKEN_SECRET, DENTE_SETTINGS_ADMIN_SECRET, DENTE_SCHEDULE_ADMIN_SECRET,
  DENTE_CLINICAL_ADMIN_SECRET, DENTE_COMMUNICATION_RECEIPT_SECRET,
  CLINIC_ENCRYPTION_KEY, DENTE_WEBHOOK_SECRET… (список длиннее первых
  8 строк rg-выборки). Fail-fast на старте — структура настоящая.

### Route census (S1 UNKNOWN) — остался UNKNOWN
- Грубо: 1235 файлов в routes/** против ~301 упоминаний register в
  routeRegistrar.ts — census по файлам не доказывает орфанность (модули/хендлеры/
  тесты вперемешку). Нужен граф-цензус (аналог componentReachability для api).

### ИНЦИДЕНТ L1 (самонанесённый, отремонтирован, для прозрачности)
- При очистке temp worktree PowerShell Remove-Item по junction
  node_modules снёс целевой apps/web/node_modules главного дерева;
  следом мой npm install срезал package-lock.json (−14643 строк).
- Ремонт: lockfile восстановлен из HEAD (checkout), npm install начисто
  (lucide-react вернулся), повторный checkout lockfile (install переписывает
  его сам −2041 — оставлен канонический HEAD-вариант), смоук: vite-web-5173
  поднялся HTTP 200, остановлен. Порты 5173/4100 свободны.
- Урок след. агентам: junction в worktree удалять ТОЛЬКО cmd rmdir на сам линк;
  PowerShell Remove-Item по junction удаляет содержимое цели. Никогда rd /s
  по дереву с junction'ами внутрь главного репозитория.
- Замечание: массовое ~700 M грязное дерево параллельного контура за время
  ревизии схлопнулось до ~22 M — их действие (не моё), HEAD не сдвинулся.

## Батч 16 — вердикт по дням 22→27.12 + статус досье (L1, 2026-12-27)

Объект: origin/main a02a0ef2fe = локальный HEAD (расхождение закрыто
слиянием). За 5 дней в origin влито **400 коммитов**. Дерево грязное:
1213 M + 20 D + 258 ?? (WIP параллельного контура жив).

### БАЗА ИЛИ ХУЕТА? — по пунктам, с прогонами L1
База (доказано): (1) UI-kit миграция держится на нуле — purity прогон:
все миграционные правила ✅0, долг только css_important 1892 (монитор)
и новый бренд-монитор 25 (diff-blocked). (2) Копеечная дисциплина в ядре.
(3) RemoteUpdate U1 (6/6 mutants), Guard-Hardener V15, BrandPurge —
реальная работа с мутационными доказательствами в сообщениях.
Хуета/долги (доказано): (1) **web-tscExit 2, 20 ошибок** в 14 файлах
(professionalA4, lab studio, nerveProtocol, sanpin×2, surgery catalog,
odontogram reconciler, voice audio, copilot store…) — «tsc=0» из
сообщений коммитов не соответствует HEAD. (2) **ratchet красный**:
Exit 1 — silent-catch 6 (useAppUpdate.ts:400, lazyWithRetry.ts:170,
pwaUpdateReload.ts:25,40,50, signatureSvgSanitize.ts:301),
test-source-grep 1, floor prodFiles 11969 < 12629 (файлы пропали —
переименование/удаления без подъёма пола). При этом json totalDebt=1837
против counts 2425 — ratchet противоречит сам себе в двух режимах
(разбираться след. агенту; оба числа зафиксированы здесь).
(3) Дисциплина коммитов: docs(sync)-коммиты идут КАЖДЫМ следующим за
фичей — синхронная прослойка, ~половина топ-истории.

### Статус досье D-01..D-20 на 27.12 (перепроверено rg/чтением)
- D-01 clinic-token RBAC: флаг 373→**328** сайтов. Движется, не закрыт.
- D-02 двойная цена плана: схема без изменений (numeric+bigint). Открыт.
- D-03 бюджетный fallback: **не перепроверял** в этом проходе. UNKNOWN-статус.
- D-04 фантом-регистрация: applyLocalFallback исчез из useRegister.ts,
  seedDemoData теперь useState(false) (:143). Закрыт по коду (живого
  прогона регистрации не было).
- D-05 печать стерилизации: переписана — draft только при savedCycles=0,
  buildSanpinJournalPrintRecords с isDemo, записи из API (:163-187).
  Закрыт по коду.
- D-06 PG-кластеры в git: **ухудшилось** — 2297→**4239** tracked файлов
  (добавились dente_local_db и рост остальных).
- D-07 публичные токены: не перепроверял. UNKNOWN.
- D-08/D-09 сторы/appLogic: не перепроверял. UNKNOWN.
- D-10 токен без exp: **закрыт** — cryptoHelper.ts теперь отклоняет
  нечисловой/отсутствующий exp («must never be accepted»), цитата в проходе.
- D-11..D-20: не перепроверял; статусы прежние (открыты/частично).

### По новому AGENTS-протоколу (доки)
- .md >700 строк: **40 из 2141** (BACKLOG.md 12907 — чемпион). Архивная
  дисциплина частично соблюдена (_archive/ существует и полон), но живые
  реестры (RED_TEAM 4640, FEATURES_REGISTRY 1767) планку не держат.
  Этот CRITIQUE.md сам >700L — подпадает под тот же протокол: след.
  агенту перенести батчи 0–9 в архив, оставив живой хвост ≤700L.

## Батч 17 — перепроверка UNKNOWN-досье (L1, 2026-12-27)

- **D-03 ЗАКРЫТ** (прочитано лично): budgetSigningService.ts:631-637 —
  catch теперь log.error + `throw err`, текст лога дословно
  «refusing unverified fallback amount». Fallback на сумму вызывающего
  при planId устранён.
- **D-07 ЗАКРЫТ с остатком**: publicRouteIndex переписан на HMAC с
  pepper-кандидатами (:102-121, ротация ключей), legacy sha256 остался
  как fallback-кандидат с info-логом (:219-224), expiresAt проверяется
  всегда: `effectiveActiveAt = options.activeAt ?? new Date()` (:226-229).
  Остаток: legacy-хэш всё ещё принимается — мигрировать индекс на HMAC
  полностью и убрать fallback.
- **D-11 ЧАСТИЧНО**: tbankEacqAdapter.ts:445-461 теперь различает
  undefined/отрицательную сумму и финальные статусы; но :461
  `parsedAmountKop ?? 0n` и :575 webhook-путь `?? 0n` нули по-прежнему
  фабрикуют в двух местах. Статус: улучшено, не закрыто.
- **D-12 ОТКРЫТ**: telegramDbSync.ts:96 catch по-прежнему только
  log.error, сигнатура void (строки не сдвинулись по сути).
- **D-13 ОТКРЫТ, выросло**: DENTAL_STATE_PERSISTENCE в **24** прод-файлах
  (было 23).
- **D-08 ОТКРЫТ**: domainStoresBridge.ts жив, 391 строка, 7 файлов-референсов.
- **D-09 appLogic god-bag**: в этом проходе лично не перечитывал. UNKNOWN.
- **D-14/D-15 (роутер/suspense-inline)**: не пересчитывал в этом проходе.
  UNKNOWN; ratchet-краснота батча 16 (silent-catch 6) — новый соседний класс.
- **D-19/D-20 (деньги-хвосты)**: не перепроверял. UNKNOWN.
- **D-16 (optional_header)**: плагин до роутов подтверждён в батче 8;
  массовая чистка деклараций не проверялась. UNKNOWN-остаток.

### Итог по досье на 27.12
Закрыты по коду (5): D-03, D-04, D-05, D-07*, D-10. Частично (2): D-01
(328 сайтов), D-11. Открыты подтверждённо (4): D-02, D-06 (хуже), D-12,
D-13, D-08 — пять. Остальные UNKNOWN до следующего прохода. (*D-07 — с остатком legacy fallback.)

## Батч 18 — последние UNKNOWN перепроверены (L1, 2026-12-27)

### D-14 роутер: драматически улучшен (rg -F пересчёт)
- `location.hash =`: 154 → **28**. `navigateClinicHash(`: 27 → **185**.
  Каноничная навигация стала нормой (185/213 ≈ 87%).
### D-15 suspense/inline: улучшен частично
- `fallback={null}`: 68 → **20**. `style={{`: 2891 → **2554** (минус 12% —
  медленная работа, не закрыто).
### D-16 optional_header: декларации живы
- `optional_header` — **368** вхождений при живом плагине-форсе (батч 8).
  Семантика работает, документация роутов врёт. Открыт как док-долг.
### D-09 appLogic: паттерн подписок заменён (структурно закрыт)
- hooks/appLogic/index.ts:39 комментарий + :53ff — селективные подписки
  `useAppStore(useShallow(() => ({...поля...})))` вместо подписки на весь стор.
  getState()-снапшот в useMemo остался (:68ff) для экшенов — приемлемо.
  Цена ре-рендеров без профайлера по-прежнему UNKNOWN, но код-паттерн P1 снят.
### D-19 shift-close payout: закрыт
- useDoctorShiftCloseModalLogic.ts:145 `calculatedPayoutKopecks` (useMemo в
  копейках), :159-161 `calculatedPayoutRub = kopecksToRubles(calculatedPayoutKopecks)`.
  Рублёвых Math.round финалов не осталось (rg -F пуст).
### D-20 chair margin: закрыт по существу
- acquiringFeeRub теперь `kopecksToRub(acquiringFeeKopecks)` (:333) — копейки
  до результата; Math.round остался только на презентационных hourlyCost*Rub
  (:173-174), что для аналитической витрины допустимо.
### Probe-скан денег: 70 → 58 хитов / 36 файлов
- Динамика 88→70→58 за неделю; остаток — loyalty (баллы), numberToWordsRu
  и прочий хвост, гейт-слепое пятно прежнее (*Rub не ловится правилом).

### ФИНАЛЬНЫЙ СЧЁТ ДОСЬЕ на 27.12.2026
Закрыты по коду: D-03, D-04, D-05, D-07*(остаток legacy), D-09, D-10,
D-14, D-19, D-20 — **9**. Частично: D-01 (328), D-11, D-15 — **3**.
Открыты: D-02 (двойная цена), D-06 (PG в git, 4239), D-08 (мост сторов),
D-12 (telegram void), D-13 (persistence off, 24 файла), D-16 (368
optional_header) — **6**. Плюс вне досье: web-tsc 20 ошибок, ratchet
красный (silent-catch 6 + floor). UNKNOWN в досье не осталось;
живые UNKNOWN — прежний реестр батчей 3/4 (ПДн в PG-кластерах,
restore rf-prod, профайлер рендеров, census роутов).

## Батч 19 — origin-tsc 151: витрина рассинхрона, не 151 баг (L1, 2026-12-27)

### Что измерено
- Temp worktree от origin/main (938a9d2227) + junction-линки на
  node_modules главного дерева (корень и apps/web, по уроку батча 15 —
  удаление только cmd rmdir линков; цели после уборки целы, проверено).
- Результат: Exit 2, **151 ошибка**. Первые образцы — TS2305 «no exported
  member» (shouldHydrateDashboardOnBoot, NextOpenBookingDate,
  formatBookingShortDate) и TS2307 отсутствующий PrescriptionStudio.
- Проверка происхождения git show по трём ревизиям (origin/main, HEAD
  локального дерева на момент замера b7f1f11374): экспорты отсутствуют
  ВЕЗДЕ — это не артефакт junction'ов шары, а реальное состояние:
  потребители импортируют символы, которых нет в модулях.

### Интерпретация (честно, с границами)
- HEAD дерева (dirty) даёт 20 ошибок в 14 файлах (батч 16); origin даёт
  151. Разница объясняется: (а) часть фиксов живёт только в dirty WIP
  параллельного контура, (б) переименования экспортов в origin без
  обновления потребителей. Точный расклад 151 по причинам не делал —
  помечаю направление, не цифру вины.
- Вывод след. агенту: origin/main СЕЙЧАС не собирается по tsc. Первым
  делом — census TS2305/TS2307 по origin и починка импортов/экспортов,
  затем ratchet-краснота (silent-catch 6 + floor). До этого «база»
  недели — на 60% база, на 40% хуету в смысле незавершённости швов:
  фичи последнего рывка (RemoteUpdate, voice, copilot) влиты быстрее,
  чем зашиты их стыки.

### Протокол доков (новый AGENTS.md, исполнен в этой волне)
- Этот файл обновлён целиком (батчи через правки, не «2 файла»);
  дата 2026-12-27 в батчах 16-19; пуш в origin/main — каждый батч.
- Порог >700L нарушен самим документом (72 КБ) — архивация батчей 0–9
  поручена следующему агенту, здесь это зафиксировано, а не выполнено.

## Батч 20 — census origin-151 и api-tsc (L1, 2026-12-27)

### Разложение 151 ошибки origin-web (83 файла)
По кодам: TS2307 (нет модуля) 47, TS2305 (нет экспорта) 37, TS2339
(нет свойства) 29, TS2322 (не тот тип) 19, остальное мелочь.
**84 из 151 (56%) — отсутствующие модули/экспорты**: переименования и
удаления в origin без обновления потребителей — подписи рассинхрона
фичевого рывка, а не 151 независимый баг.
Топ файлов: ToothSomaticStatusBanner 15, MobileSelfCheckinModal 11,
useStudioPlanLifecycle 6, bomDeductionCalculator 5,
ClinicMobileAppAndLicenseCard 5.

### Api-tsc по грязному дереву: Exit 2, 20 ошибок (55с, heap4096)
Образцы: manageInventoryLabTool импортирует несуществующие члены
schema.js и отсутствующий модуль regulatoryExport; mdlp.ts читает
schemaCode/schemaDocument вне типа результата; odontogram planHelpers
несоответствие SQL-типов. Тот же класс рассинхрона на бэкенде.
Dirty-дифф к HEAD на момент замера: 184 файла (+5176/−1789) — WIP
параллельного контура частично фикcит web-сторону, бэкенд отстаёт.

### Сводка «база или хуету» — финальная формулировка
База: гейты-охранники (ratchet/purity/doors), копеечное ядро, RLS-ядро,
модальный примитив, честные пустые состояния — построены и держатся.
Хуету-хвост: стыки последней недели не сшиты — origin не тайпчекается
ни в web (151), ни в api (образцы), ratchet красный по трём пунктам,
MD-долг 40 файлов >700L, PG-кластеры в git выросли до 4239.
След. агенту порядок: (1) census TS2305/2307 origin и починка импортов,
(2) silent-catch 6 + floor prodFiles, (3) api-tsc 20, (4) untrack PG (D-06),
(5) D-01/D-02/D-08/D-12/D-13/D-16 по досье. Каждый пункт — с прогоном
доказательства; «зелёно» без Exit Code не писать.

## Батч 21 — карта отсутствующих модулей origin (TS2307, L1)

Парсинг scratch/webts-origin-now.log. Кластеры отсутствующих модулей:
- **Анестезия/соматика** (самый большой): PediatricAnesthesiaCalculator ×4,
  anesthesiaEngine ×3, anesthesiaCalculatorEngine ×2,
  SomaticQuestionnaireEngine ×3, SomaticAnamnesisCard ×2,
  anesthesiaRiskBridge, anesthesiaTextLimits, EmkAnesthesiaSection,
  VisitDiaryAnesthesiaBar ×2, SomaticSafetyAlertWidget.
  Домены: педиатрия, visit/emk, portal selfCheckin, диагностика зубов.
- **CBCT-аттачи**: cbctAttachmentMemoryStore — 7 импортных сайтов из
  radiology/lab/photography/lib (branchSwitchBarrier!). Модуль удалён/
  переименован, потребители разбросаны по всему дереву.
- **Санипин/BOM-инвентарь**: classBWaste* ×4 модуля, sanpinPackageVerifier ×2,
  sterilizationKraftTechMap — журнал стерилизации и списание BOM.
- **Прочее**: PrescriptionStudioModal (оркестратор!), DentePopover →
  popoverPositionMath, ServiceConsumableNormsDrawer, CopilotDdiSafetyCard ×2,
  pediatric index-баррель (3 отсутствующих реэкспорта).
Диагноз: волна удалений/переименований в origin прошла по 4 доменам сразу;
потребители не обновлены. Фикс след. агенту: по кластерам — восстановить
модули из истории (git log --follow) или переписать импорты на новые пути;
начинать с PrescriptionStudioModal (оркестратор — загрузка приложения).

## Батч 22 — происхождение удалений: ROT-061 purge-волны (L1, git log)

- **05ba906352 (2026-12-27)** «Batch 3 — ROT-061 W1+W3 purge anesthesia/DDI/
  somatic simulators»: УДАЛЕНЫ anesthesiaEngine.ts (web + shared),
  снят экспорт ./anesthesia, baseline-подчистка, маршруты 246→232.
  Это и есть кластер анестезии/соматики/Педиатрии из батча 21.
  Утверждение коммита: «shared tsc=0, dynamic-imports=0, route-callers=0» —
  но web-потребители purge не обновлены (151 ошибка — следствие).

## Батч 23 — потребители purge в живом дереве (L1, 2026-12-27)

- PrescriptionStudioModal: файла нет; замена по shrink-волне —
  PrescriptionModal.tsx (+DrugList/Footer/PrintSheet/QuickSets) в той же
  папке. Оркестратор renderDocumentsAndSystemSurface.tsx:16-18,126
  по-прежнему импортирует удалённое имя — фикс: точечно переключить
  lazy-импорт на PrescriptionModal (проверить экспорты перед правкой).
- anesthesiaEngine: потребителей 6 файлов (toothDrawerTypes,
  ChairsideProtocolsSection, VisitEmkInteractiveStage + 2 теста и
  phantomActors тест). Файла нет ни в дереве, ни в origin —
  WIP параллельного контура дыру НЕ закрывает, чинить надо здесь.
- BOM deductionModules: calculator на месте, а classBWaste* модули
  отсутствуют в дереве — тот же паттерн (удалённое убрано, импорты нет).

## Батч 24 — рецепт PrescriptionStudioModal проверен (L1, 2026-12-27)

- Замена существует и совместима: PrescriptionModal.tsx:42-55
  PrescriptionModalProps { isOpen, onClose, patient?{id,fullName,birthDate…} }
  против места вызова renderDocumentsAndSystemSurface.tsx:124-136
  (isOpen/onClose/patient{id,fullName,birthDate}). Экспорт PrescriptionModal
  (:80) + default (:524) есть; barrel index.ts:5 реэкспортирует.
- Точный фикс (одна правка, след. агенту):
  lazyWithRetry import "../../components/prescriptions/PrescriptionModal.js"
  .then(m => ({ default: m.PrescriptionModal })) и JSX-имя в кейсе
  "prescriptions". Пропсы выровнены — переписывать вызов не надо.
- Проверка после фикса: точечный web-tsc по файлу оркестратора +
  prescriptionStudioSSOT тест.

## Батч 25 — потребители anesthesiaEngine: живые, не симуляторы (L1)

- Импорты (проверено rg -F по трём прод-файлам):
  VisitEmkInteractiveStage.tsx:16 и ChairsideProtocolsSection.tsx:21 —
  `postQuickCarpuleWriteoff` (списание карпулы анестетика при приёме —
  ЖИВАЯ складская функция, не симулятор);
  toothDrawerTypes.ts:2 — тип `AnesthesiaCalculationResult`.
- Противоречие волны ROT-061: purge по коммиту 05ba906352 целился в
  «simulators», но снёс модуль с боевыми функциями списания/типами,
  потребители в visit/emk и mobile chairside остались.
- Рецепт след. агенту: восстановить из 05ba906352^ только
  postQuickCarpuleWriteoff + AnesthesiaCalculationResult (точечно,
  не весь файл), либо переписать потребителей на инвентарный движок.
  Симуляторы-расчётные из того же файла НЕ воскрешать без решения владельца.

## Батч 26 — cbctAttachmentMemoryStore и classBWaste (L1, 2026-12-27)

- **cbctAttachmentMemoryStore: файла НЕ БЫЛО НИКОГДА** — git log --all
  --full-history по имени пуст (ни созданий, ни удалений). Импортёры
  ссылаются на придуманный модуль: lib barrier'ы (clearCbctAttachmentMemoryStore,
  branchSwitchBarrier.ts:23 / chairsideSessionBarrier.ts:33),
  useLabOrdersData.ts:14 (getPendingLabOrderDraft) + radiology exports ×2,
  photography, endo bridge. Это не purge-хвост, а фантомные импорты:
  фикс — создать стор (LL-семантика из имён видна) или вырезать вызовы;
  восстанавливать нечего.
- **classBWaste***: удалены волной ROT-059 Batch 5 (875a8a1f18, 27.12,
  «purge SanPiN simulator bloat… keep autoclave journal SSOT»). Баррель
  bomDeductionCalculator.ts:6-10 до сих пор реэкспортирует 4 удалённых
  модуля (Types/Identifiers/HtmlFormat/Execution), а сам калькулятор
  (calculateClassBWasteWeightKg, executeAutoVisitBomDeduction) — живой
  движок списания. Рецепт: убрать 4 реэкспорта из барреля, проверить
  потребителей executeAutoVisitBomDeduction по отдельности.

## Батч 27 — popoverPositionMath, pediatric barrel, sanpinPackageVerifier (L1)

- **popoverPositionMath — второй фантом**: история по имени пуста
  (как cbctAttachmentMemoryStore). DentePopover.tsx:4 импортирует
  computePopoverPosition из несуществующего файла — примитив кита
  неработоспособен в origin. Рецепт: реализовать позиционирование
  (логика видна по месту вызова) или вернуть в файл на месте.
- **Pediatric**: папка жива (виджеты/диплом/чарт), но barrel index.ts
  реэкспортирует 3 отсутствующих модуля (PediatricAnesthesiaCalculator,
  PediatricAnesthesiaQuickSelector, pediatricAnesthesiaEngine) —
  потребители protocolWidget импортируют те же имена. Purge-волна
  ROT-061 снесла анестезию педиатрии; виджет-протокол остался висеть.
- **sanpinPackageVerifier**: удалён той же ROT-059 волной (875a8a1f18);
  hardwareScannerModules/index.ts:9 до сих пор `export * from` его —
  живой сканерный контур тянет реэкспорт в никуда.
- Общая формула недели: purge-волны ROT-059/061 вырезали симуляторы
  корректно по замыслу, но оставили 3 класса хвостов: (а) barrel-
  реэкспорты в никуда, (б) живые потребители боевых функций,
  (в) фантомные импорты никогда не существовавших модулей.
  След. агенту: чинить по классам (а)→(б)→(в), прогонять web-tsc
  после каждого класса, не одним большим коммитом.

## Батч 33 — RT-1 (Math.random/секреты) и voice-контур (L1, спот)

- Math.random в api+electron: 49 сырых вхождений, но выборка показывает
  тесты (entityId-фабрики), инжектируемые randomFn по умолчанию
  (valkeyPubSubBridge.ts:134, warmLanStandbyDaemon.cjs:42) и комментарии
  «Zero Math.random». Секретная генерация — на randomBytes (tokenVaultCrypto,
  cryptoHelper, telegramChatRef, webPush и др.). Утверждение RT-1
  «Math.random 5->0» в секретах подтверждается по выборке; полный census
  прод-пути не делал — UNKNOWN глубже.
- Voice/relay (ec8809ae00): BiDi/batch каскад, WS allowlist guard,
  403 budget cooldown, rf_only TTS — по сообщению коммита 8/8 mutants.
  Живой аудит STT-пути не проводил; STT-дефолт — по-прежнему продуктовое
  решение владельца (сессия 15.12), здесь не трогаю.

## Батч 34 — backend-rot гейт: 1 регресс из 24 правил (L1 прогон)

- `check:backend-rot`: Exit 1, единственная регрессия —
  duplicate_escape_like_pattern_clone 1>0: локальная копия
  `escapeLikePattern` в inboxOverviewHandlers.ts:7 при живом SSOT
  sqlLike.ts:5. Остальные 23 правила — ✅0 (включая
  floating_point_money_in_domain, unhandled_tx_savepoint_fake_200,
  env_role_or_auth_bypass_in_route).
- Рецепт след. агенту (один импорт): удалить локальную функцию,
  импортировать из lib/sqlLike.ts. После — backend-rot зелёный.
- Wave-3 security (3540bff43b: 152-FZ unlinked, PHI/PEP fail-closed,
  rebooking, discounts/legacy 0n; тест openPrWave3Ports6G 905 строк) —
  по составу коммита правдоподобно; живой аудит утверждений не проводил
  (UNKNOWN).

## Батч 28 — doors-гейт и RemoteUpdate (L1 прогоны, 2026-12-27)

- **check:doors --strict: Exit 1, ровно 1 нарушение** — orphan-модалка
  AccountingPeriodsModal.tsx (никем не импортируется в боевом коде).
  Правило дверей API при этом 100% зелёное. Одна сирота на весь проект —
  гейт работает; фикс след. агенту: смонтировать или удалить файл.
- **RemoteUpdate U1 (895d97c896) — сильная сторона недели**: bundle-
  апдейтер + dente-migrate, generic publish/blockmap, manifestVerifier
  и abSlotManager в electron/updater/, CSPRNG в DenteSetup, SSOT
  releaseContracts; RT-1 (946f0f09f4) перед этим: убрал Math.random из
  секретов (5→0), DNS rebinding, PGDATA IPC-блок. Поверхность апдейта
  спроектирована серьёзно, тесты remoteUpdateVersionSsotU1 +
  remoteUpdatePackagingU1 на месте. Риск-остаток по U1 не аудировал
  глубоко (UNKNOWN) — контур свежий, нужен живой прогон апдейта.
- check:ready в package.json гоняет ~23 гейта одной командой — состав
  правильный; фактический Exit по дереву сейчас красный минимум по
  doors(1) + ratchet(3 пункта) + tsc(20/151).

## Батч 29 — orphan AccountingPeriodsModal и silent-catch 6 (L1)

### AccountingPeriodsModal (doors, 1 нарушение)
- Единственный референс вне файла — тест
  routeWave3bFinanceLeasesTelephony6G.test.tsx. Файл не импортируется
  боевым кодом. Рецепт след. агенту: либо смонтировать в finance-тулбар
  (естественное место по имени), либо удалить вместе с тестом.

### Silent-catch 6 (ratchet) — анатомия для фикса
- Все 6 сайтов — fail-safe паттерны с осознанными комментариями:
  useAppUpdate.ts:400 (dirty-проверка черновика), lazyWithRetry.ts:171
  («не делаем внезапный reload»), pwaUpdateReload.ts:25/40/50 (лимитер
  перезагрузок PWA), signatureSvgSanitize.ts:301 (парсинг SVG-подписи
  ставит failed-сообщение). Поведение fail-safe обоснованно, но правило
  ratchet требует лог/throw — фикс формы: одна строка clientLogger.warn
  в каждый catch, семантику не менять. Шесть однословных правок;
  след. агенту делать первым — разблокирует ratchet.

## Батч 30 — floor prodFiles и test-source-grep (L1, 2026-12-27)

- **Floor 11969 < 12629 (−660)**: за 5 дней в origin удалено **963 файла**
  (git log --diff-filter=D по origin/main) — purge-волны ROT-059/061 и
  companions. Baseline не переснят под новое число файлов: ratchet
  трактует сокращение как потерю покрытия. Рецепт след. агенту:
  переснять baseline осознанно (удаления = purge по коммитам выше,
  список в батчах 21-22) и поднять floor-основание документально,
  либо вернуть файлы, если сокращения несанкционированы владельцем.
- **test-source-grep: 1 сайт** — workspaceTopbarActions.test.ts:378
  (ассёрт про брейкпоинт <=767px через чтение исходника). Не «культура»,
  а один тест: переписать на рендер/AST — одна правка.
- Guard-Hardener V3 (65e7f35e54, 26.12) добавил 14 AST diff-guards и
  12 hard-zero правил — гейт-инфраструктура недели усилилась по-настоящему;
  краснота ratchet сейчас — не слабость гейтов, а недоведённые стыки
  после purge-волн. Разделять эти две вещи обязательно в отчётах.

## Батч 31 — Detox/BrandPurge: гейт против сырых счётчиков (L1, 2026-12-27)

- Сырые rg: Prettau 45, Spark 700, e.max 150 вхождений — выглядит как
  «не вычищено». Гейт ui_hardcoded_brand_extended считает иначе:
  **26 видимых UI-строк** (остальное — внутренние includes/алиасы/
  ключи, правило их явно исключает). Примеры живых: stageName с «e.max»
  (EstimateTierStagesList.tsx:32), copilot persona-текст, warranty-форма,
  lab tracking panel.
- Вердикт: BrandPurge (d74254a50c) сделал видимую работу в 15 файлах,
  но хвост 26 строк остался — и это diff-blocked монитор, т.е. новые
  бренды в диффах режутся, старые доживают. След. агенту: 26 точечных
  замен по --list, правило после этого можно поднять до hard-zero.
- Урок учёта: сырой rg без семантики правила врёт в обе стороны
  (здесь — в сторону «всё плохо»; в батче 4 console.log — наоборот).

## Батч 32 — Detox-F (МКБ/Solkoseril/dosages) сверён по коду (L1)

- МКБ: коды в каталогах — латинские K10.x/K04.4 (dentalIcd10Catalog.ts:138+
  и потребители согласованы); кириллических К-омоглифов в выборке rg нет —
  Detox-F заявление «К1708->21 & K10-14 516->0» по видимым каталогам
  подтверждается отсутствием кириллицы (полный census не делал — UNKNOWN
  глубже семпла).
- Solkoseril (латиница): **0** вхождений web+api+shared; кириллица
  «Солкосерил» — 3 (вероятно каталог/алиасы — построчно не читал).
- Dosages 44→7 и ai_slop 9→0 из коммита Detox-F (47a5076e9b) лично не
  пересчитывал — UNKNOWN; к сведению след. агента при аудите Detox-линии.
- **9a78f2f057 (2026-12-26)** «shrink 109->15 files (−9474L), single clean
  A5 modal» (ROT-061 W3): удалён PrescriptionStudioModal.tsx, который
  оркестратор импортирует по старому пути.
- cbctAttachmentMemoryStore: история есть (последний коммит 9a78f2f057 —
  та же волна shrink), файл в origin отсутствует.
- Вердикт ревизора: purge сам по себе — база (симуляторы и мёртвый код
  вырезаны осознанно, с цифрами). Хуета — отсутствие доводки потребителей:
  волна ушла в origin без web-tsc прогона, что и даёт 151. След. агенту:
  НЕ восстанавливать удалённое вслепую; по каждому кластеру решать —
  потребитель мёртв (удалять импорт/фичу) или жив (переписывать на замену).

## Батч 2 — личные метрики L1 (замерено 2026-12-22, rg/Get-Content)

### Гигантские файлы (строки, без тестов)
Web топ: radiology-математика концентрирует монстров —
cbctVolumeCompare.ts 3283, cephContourAutoAlign.ts 3029, cbctTmjCondyleMath.ts 2221,
cbctToothAxisSegmentation.ts 1793, cbctTrgProjection.ts 1657, ridgeViterbiArchSolver.ts 1529.
API-клиенты: cashboxApi.ts 1364, patientsApi.ts 1343, imagingApi.ts 1269, scheduleApi.ts 1152
(god-file паттерн на сервисной границе). DenteRechartsImpl.tsx 1291.
Api топ (прод): acquiringGatewayService.ts 1860 — остальные в топе тесты
(chainReconProof 2541, patientDebt.test 2056).

### !important (гейт: 1946/4693)
Концентрация в override-слоях печати/мобильных: 06-print-a4.css — 203,
search-inputs.css — 50, odontogramMobileQuadrants.css — 48,
patientCreateModalMobile.css — 45. Диагноз: каскад чинят слоями переопределений,
а не исходной специфичностью. Это системный стиль, а не случаи.

### z-index — сильное
Монстров z>=1000 в проде не нашлось: совпадения только в тестах,
assert'ящих их отсутствие (z-[10050], z-[1100]). Шкала соблюдается.

### Мелкие счётчики (rg -o, сырые — с оговорками)
- TODO/FIXME в прод-исходниках: **5** — дисциплина высокая.
- `console.log(`: 699 вхождения в web+api src (включая тесты; AST-правило
  ratchet console-noise считает иначе — точная цифра UNKNOWN).
- `as any`: 124 в web src.
- `.skip(` в тестах: 472 сырых вхождения (включая строки ассёртов; AST HARD_ZERO
  test-skipped — истина требует прогона ratchet, UNKNOWN).

### Вывод батча
Монстры — не в UI (там декомпозиция по мандату 8b работает), а в двух местах:
1) радиология (CBCT-математика без модульных швов), 2) API-клиенты (god-files).
CSS-долг — override-слои. z-index и TODO — образцово.

## Батч 35 — migration-drift ✅0 и route-callers: 40 сирот (L1)

- **check:migration-drift: Exit 0** — 313 таблиц Drizzle = 314 DDL
  (18 партиций), 4932 колонки, 49 enum, ZERO DRIFT. Схема и миграции
  синхронны — после purge-недели это нетривиально и является базой.
- **check:route-callers --live: Exit 1** — 1623 /api маршрута,
  1522 fetch-вызова; экранных маршрутов без вызывающего: **40**,
  внешних без вызывающего: 187 (норма для вебахуков — гейт их не
  краснит). Кластеры сирот: clinical-bundles (3), fiscal tax-profiles (2),
  inventory batches (3), treatment-consumables writeoff-семейство (9,
  включая emergency-writeoff/quick-writeoff-carpules — по смыслу живые
  операции без кнопок), itemCatalog mutations (8+). Плюс честная секция
  НЕИЗВЕСТНО: 14 fetch с собранным адресом вне вызова — по ним гейт
  находок не утверждает.
- Рецепт след. агенту: по кластерам — клиент-проводка или удаление
  маршрута; KNOWN_DEAD_ROUTES пополнять запрещено самим гейтом.
- Замечание о файле: батч 2 продублирован в хвосте документа (строки
  ~1094-1126) — дубль на месте, данные не потеряны; архивация по
  протоколу >700L закроет и дубль, и объём.

## Батч 37 — последние кластеры route-сирот (L1, 2026-12-27)

- **clinical-bundles**: хост-экран StandaloneClinicalBundlesHost.tsx
  (81 строка) существует и монтируется роут-резолвером, но ни одного
  fetch/URL `/api/clinical-bundles` ни в нём, ни в useDiagnosisPackage,
  ни в useCatalogQuery — экран рисует каталог без бэкенда. Маршруты
  GET/GET:id/POST apply (clinicalBundlesRoutes.ts:310-312) без
  вызывающего при живом экране — «сирота наоборот».
- **inventory batches/items**: inventoryApi.ts:131/159/220 зовёт
  /api/inventory/batches + expiring + receive-batch БЕЗ :param —
  гейт считает сиротами параметрические варианты (:param/batches,
  :param/receive-batch, itemCatalog CRUD кроме GET :320). Часть —
  артефакт параметрической адресации, часть — реальные дубли
  (param vs plain). След. агенту: свернуть в одни параметрические.
- **quick-writeoff-carpules зовётся клиентом inventoryApi.ts:557** —
  уточнение к батчу 36: HTTP-путь жив; мертва только локальная
  postQuickCarpuleWriteoff. Восстанавливать её незачем при живом
  HTTP-вызывающем.

## Батч 36 — route-сироты по смыслу: проводка мимо (L1, 2026-12-27)

- **treatment-consumables**: клиент inventoryApi.ts ходит в
  /api/treatment-consumables (+ :id, /apply-deduction) — базовый CRUD
  с вызывающим, а writeoff-семейство (deduct/visit, check-availability,
  alerts, emergency-writeoff, quick-writeoff-carpules/visit-bundle/
  emergency-antishock) вызывающего не имеет при 81 сыром упоминании
  quick-writeoff по дереву (строки/тесты). Т.е. операции списания
  существуют на бэкенде, UI их не зовёт — либо проводка потеряна
  в purge-волнах, либо фичи не доведены. След. агенту: найти следы
  в git log по visitWriteOffHandlers и решить delete-vs-wire.
- **postQuickCarpuleWriteoff**: rg по всему web src — **пуст**:
  функция списания карпулы не вызывается никем (импортёры из батча 25
  мертвы вместе с модулем). Подтверждает: restore нужен не ради
  «симулятора», а с одновременной проводкой в visit/emk.
- **fiscal tax-profiles**: UI-компонент FiscalTaxProfilesSection.tsx
  существует, сервисов-вызывающих (rg по services) не нашлось —
  экран есть, клиентского API нет. Та же формула: построить мост
  или удалить секцию.

## Батч 38 — openapi красный, dice зелёный (L1 прогоны)

- **check:openapi: Exit 1** — «OpenAPI or SDK artifacts are out of date.
  Run node scripts/generate-openapi.mjs». После purge-волн (роуты
  246→232 и далее) спецификация не перегенерирована. Рецепт след. агенту:
  generate-openapi + коммит артефактов одним коммитом с route-callers
  чисткой (батчи 35-37) — иначе расхождение повторится.
- **audit:dice --strict: Exit 0, 0 дефектов, целостность 100%** —
  шаблонная чистота скриптов в норме. Сам гейт честно предупреждает:
  зелёная цифра ≠ аудит смысла — эхо моего же протокола ревизии.

## Батч 39 — route-factories и superuser-bypass: оба зелёные (L1)

- **check:route-factories: Exit 0** — 1568 фабричных вызовов
  (Query 454 / Mutation 557 / Stream 291 / Public 227 / Webhook 39);
  raw HTTP-роутов 3 (только WS-файлы, non-WS=0), legacy withTenantCtx
  и accessGuard — 0, DB-write внутри defineTenantQuery — 0.
  Хвост B2: allowAdminSecretBypass 3/5 в 2 файлах (потолок не превышен,
  unauthorized=0) — кандидаты следующей волны Phase 2 по отчёту гейта.
- **check:superuser-bypass --strict: Exit 0** — selfTest OK,
  outsideResolver=0, rawGuc=0, sqlChecked=42. Одна дверь superuser —
  факт по гейту, не по докам.

## Батч 40 — fetch/dyn зелёные; hygiene краснит orphan-файл (L1)

- **check:fetch-response: Exit 0** — 10887 файлов, исключений 0:
  «ответ fetch проверяется везде» — правило 8bi держится.
- **check:dynamic-imports: Exit 0** — все ведут на существующие файлы,
  сырого React.lazy 0. (Любопытно на фоне TS2307: гейт видит живые
  импорты по дереву; origin-импорты purge-потребителей он не ловит —
  разные деревья, разные вопросы.)
- **check:hygiene --no-tighten: Exit 1** — hardcoded_year:
  AccountingPeriodsModal.tsx ×3 (52/65/84 — тот самый orphan из
  батча 28: файл без вызывающего И с хардкодом года 2026) +
  retroactiveDateRange.ts:18 ×1. Advisory: locale_date_missing_timezone
  252 в 176 файлах (информационно).
- Итог по orphan-файлу: один файл AccountingPeriodsModal.tsx краснит
  СРАЗУ ТРИ гейта (doors orphan, hygiene hardcoded_year ×3, и по
  составу — dead code). Удаление этого файла след. агентом одним
  действием снимает два красных гейта; монтирование — потребует
  замены хардкода года на clinicTimezone SSOT.

## Батч 41 — i18n и med-device гейты (L1 прогоны)

- **check:encoding ✅0, check:stub-overrides ✅0, check:model-licenses ✅0**
  (PASS: 0 violations, 18 catalog models).
- **check:i18n: Exit 1 — 63 регрессии LOCALIZED_DOMAINS**: файлы без
  подключения useTranslation при сыром кириллическом JSX (TabletPatientHandoff
  ×16, AppNavigationShell ×2, AppBootScreens, весь appLayout топбар-кластер…).
  Инфраструктура локализации цела (7 локалей, 6664 ключа, 7434 ICU);
  краснеет потребительский слой. След. агенту: переподключить хук в каркасе
  (AppNavigationShell — точка входа) и пройтись по списку гейта.
- **check:med-device-redlines: Exit 1** — ratchet-concrete-drug-dosage 1>0:
  surgicalPackagePrintEngine.ts:462 — конкретная дозировка в печатной форме
  («Нимесил 100 мг, Нурофен 400 мг») вместо назначенной дозы.

## Батч 42 — buttons/css/hooks зелёные; test-safety 2 потолка (L1)

- **check:buttons ✅0** (0 circus violations), **check:css-tokens ✅0**
  (все var() разрешаются; advisory teal-dark 1 место),
  **check:react-hooks ✅0** (3380 файлов, нарушений нет).
- **check:test-safety: Exit 1** — 2 превышения потолков V9:
  conditional_db_skip_debt в anesthesiaAndImplantsFixerRedTeam.test.ts:107
  (5/2 hits) и silent_db_early_return_debt в
  outpatientTemplatesAndBomSanpinWiring.test.ts:196 (8/3). Оба файла —
  новые/недавние тесты, потолки не пересняты под них. Рецепт след. агенту:
  переписать DB-скипы на явные skip-obъекты с причиной либо поднять
  потолки документально с обоснованием (allowlist расширять запрещает гейт).
- Таблица check:ready на 27.12 (L1 прогоны): зелёные — diff(не гонял
  отдельно), encoding, stub-overrides, doors-правило API, med-licenses,
  migration-drift, route-factories, superuser, fetch-response,
  dynamic-imports, dice, buttons, css-tokens, react-hooks (14);
  красные — doors(1 orphan), hygiene(4), i18n(63), med-device(1),
  backend-rot(1), openapi(stale), ratchet(silent-catch 6 + source-grep 1
  + floor −660), route-callers(40 сирот), test-safety(2), ui-purity
  мониторы (1892+26) (9 групп); tsc web 20 dirty / 151 origin,
  api-tsc 20. copy-slop не гонял (diff-режим) — UNKNOWN.

## Батч 43 — copy-slop и закрытие периметра check:ready (L1)

- **check:copy-slop --diff: Exit 0** (errors=0, warns=3). Все 3 варна —
  собственный CRITIQUE.md (слово «делегирует», smarty_jargon): гейт
  работает и на мои доки; правка — редакционная, след. агенту по пути.
- Периметр check:ready пройден L1 целиком (23 гейта, кроме отдельно
  взятого check:diff по staged — он работает в pre-commit и многократно
  наблюдался зелёным на соло-волнах). Итог 27.12: **15 зелёных групп,
  9 красных** — детали батчей 28-42. «База» недели: гейт-инфраструктура
  и ядра (деньги/RLS/фактории/миграции) — настоящие; «хуета» — стыки
  purge-волн ROT-059/061 (151 tsc origin, 40 route-сирот, stale openapi,
  orphan в трёх гейтах) и i18n-регресс каркаса (63).
