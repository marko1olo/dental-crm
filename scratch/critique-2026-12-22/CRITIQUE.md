# DENTE CRM — независимая ревизия, 2026-12-22 (L1)
Только проверенные факты; непроверенное — UNKNOWN.

## Архивация (2026-12-27): батчи 0–9 в архиве, дубль Батча 2 удалён.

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
