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
