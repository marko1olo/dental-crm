/**
 * @file failure-manifestos.mjs
 * @description Реестр глубоких архитектурных и клинических манифестов падений (Failure Manifestos)
 *              для машинных замков, тестов и прекоммита DENTE Dental CRM.
 *
 * Создан по прямому требованию Создателя:
 * «пропиши для каждой причины "падения" глубокое послание для субагента или агента который это прочитает,
 *  пусть они не на "красный крестик" ориентируются а на твое послание. каждый этап свое сообщение уник.
 *  и у всех тестов сделай, точнее npm это гавно кароче чтобы в случае косяков субагенту помимо экзит код 1
 *  писалось и типа чувачок давай ка работай чини полноценно и грамотно а не заплатками и тп
 *  напиши чтобы тесты также стегали агентов и субагентов и прочее».
 */

export const FAILURE_MANIFESTOS = {
	DIFF_SAFETY: {
		title: "DIFF SAFETY GUARD & ANTI-BLIND-KITTEN GATE (МАНДАТ 8bk / 8am / 8bm)",
		summary: "В добавляемых строках кода (git diff) обнаружены костыли: as any, : any, !, @ts-ignore, @ts-expect-error, / 100 на деньгах, .skip() в тестах или console.log.",
		clinicalDanger:
			"Агент пытается сдать поверхностную косметическую заплатку вместо полноценного исправления по Первым Принципам! " +
			"Попытка замазать ошибку компилятора через 'as any' или non-null '!' приводит к тихим рантайм-падениям в кабинете врача. " +
			"Деление денег / 100 ведёт к потере копеек и налоговым штрафам 54-ФЗ. Капслок на кнопках уродует интерфейс клиники.",
		rottenPatchWarning:
			"СТОП! ТЫ ВЕДЁШЬ СЕБЯ КАК СЛЕПОЙ ЛЕНИВЫЙ КОТЁНОК! " +
			"Категорически запрещено коммитить свежие 'as any', ': any', '!', '@ts-ignore', '@ts-expect-error', '.skip()', 'console.log' или деления на 100! " +
			"Если ты тронул файл, ты обязан оставить его чище, чем он был до тебя, а не плодить новые костыли.",
		contrast: {
			rotten: "Лепит ': any' / 'as any', глушит non-null оператором '!', делит деньги '/ 100' в JSX, отключает упавшие тесты через 'it.skip()'.",
			canonical: "Объявляет строгий DTO-интерфейс, ставит guard-clause (if (!item) return), форматирует деньги через money.ts, чинит упавший тест в боевом коде.",
		},
		remediationSteps: [
			"1. Внимательно посмотри на список нарушений в добавляемом диффе выше.",
			"2. Открой каждый затронутый файл ПОЛНОСТЬЮ чанками по 800 строк через read_file от 1-й строки (Закон №0).",
			"3. Замени 'any' на строгий интерфейс TypeScript или Zod-валидацию.",
			"4. Замени '!' на безопасный guard-clause: if (!entity) return / throw.",
			"5. Замени '/ 100' на вызов formatKopecksToRub() из @dental/shared/src/money.ts.",
			"6. Если упал тест — чини логику, а не ставь 'it.skip()' / 'test.skip()'.",
			"7. Убери временные console.log — используй логгер Fastify req.log или клиентский стор.",
			"8. Проверь дифф повторно: npm run check:diff",
		],
	},

	ENCODING_UTF8: {
		title: "UTF-8 ENCODING & ANTI-MOJIBAKE GATE (МАНДАТ 8au)",
		summary: "Обнаружен файл с некорректной кодировкой (CP1251/UTF-16), BOM-сигнатурой или повреждениями U+FFFD.",
		clinicalDanger:
			"В стоматологической клинике софт общается с пациентом и врачом на живом русском языке: согласие на операцию (ИДС), дозировки артикаина, дневник SOAP в ЭМК, SMS-напоминания о записи и чеки 54-ФЗ. " +
			"Если файл повреждён моджибаке или сохранён с BOM, компилятор может не упасть, но в рантайме пациент получит SMS с «??????», в печатном бланке согласия фамилия хирурга превратится в иероглифы, а фискальный регистратор зависнет на невалидных байтах. " +
			"Это прямой юридический и репутационный риск закрытия клиники проверкой Росздравнадзора.",
		rottenPatchWarning:
			"Категорически запрещено маскировать проблему: оборачивать повреждённые строки в локальные String.replace(), вешать слепые регулярки или вносить боевые файлы в allowlist! " +
			"Любая попытка замазать потерю символов вместо восстановления исходного текста из git — это служебный подлог.",
		remediationSteps: [
			"1. Найди повреждённый файл в логе выше и посмотри номер строки.",
			"2. Если текст превратился в U+FFFD — восстанови чистый исходник из истории git:",
			"   git log -p -1 -- <путь-к-файлу>  ИЛИ  git checkout HEAD~1 -- <путь-к-файлу>",
			"3. Если файл в CP1251 или несёт UTF-8 BOM — пересохрани его строго в UTF-8 без BOM.",
			"4. Запусти повторно: npm run check:encoding — пока не получишь Exit Code 0.",
		],
	},

	DYNAMIC_IMPORTS: {
		title: "DYNAMIC IMPORTS INTEGRITY GATE (МАНДАТ 8aj / ОСЬ №1)",
		summary: "Обнаружен динамический импорт await import('...'), указывающий на несуществующий файл на диске.",
		clinicalDanger:
			"TypeScript-компилятор (tsc) слеп к строкам внутри динамических импортов! Он радостно выдаёт зелёный статус, создавая смертельную иллюзию стабильности. " +
			"Но в боевой клинике в 20:30, когда уставший администратор нажимает кнопку закрытия смены и снятия фискального Z-отчёта, срабатывает отложенный маршрут — и сервер падает с 'Error: Cannot find module'! " +
			"Кассовая смена не закрыта, деньги за день зависли, эквайринг заблокирован, врач не может уйти домой.",
		rottenPatchWarning:
			"Запрещено оборачивать битый импорт в пустой 'try { await import(...) } catch {}' с мыслью «потом допишу модуль»! " +
			"Запрещено оставлять висячие ссылки на удалённые файлы. Если ты удалил модуль — вычисти все его потребители до единого.",
		remediationSteps: [
			"1. Изучи указанный файл и строку с битым import('...').",
			"2. Если модуль был случайно удалён или перемещён при рефакторинге — верни его каноническое расположение.",
			"3. Если функционал намеренно упразднён — удали сам вызов импорта вместе с маршрутом/кнопкой, которая его дёргала.",
			"4. Запусти: npm run check:dynamic-imports — пока все пути не разрешатся на 100%.",
		],
	},

	TYPE_RATCHET: {
		title: "TYPE RATCHET & ANTI-ANY INVARIANT (МАНДАТ 8ai / 8be / 8bk)",
		summary: "Превышен санитарный потолок any, as any, biome-ignore или req.body as any.",
		clinicalDanger:
			"Каждый 'as any' — это добровольный отказ от защиты компилятора в медицинской системе. На стыке Fastify API и Drizzle ORM любой any приводит к тому, что в поле 'amountKopecks' может прилететь 'null' или float, в статус зуба — случайное число, а в дозу анестетика — undefined. " +
			"В рантайме у кресла это оборачивается белым экраном смерти (WSOD) прямо во время хирургической операции или тихим повреждением финансового баланса семьи пациента.",
		rottenPatchWarning:
			"ЗАПРЕТ НА ПСЕВДОФИКСЫ И САБОТАЖ: категорически запрещено заменять 'as any' на слепые касты '(x as unknown as Target)' или '(x as never)'! " +
			"Запрещено расставлять новые '// biome-ignore' или искусственно завышать цифры в '.data/code-health-ratchet.json'. " +
			"Запрещено чистить any в моках тестов ради накрутки отчёта — демайнинг ведётся СТРОГО в боевом коде (shared, api, web)!",
		remediationSteps: [
			"1. Изучи строки превышения лимита. Замени 'any' на строгий интерфейс TypeScript или Discriminated Union.",
			"2. Для маршрутов Fastify: используй FastifyRequest<{ Body: z.infer<typeof schema> }> вместо 'req.body as any'.",
			"3. Для неизвестных внешних данных: используй Zod-схему со строгим '.safeParse()' или Type Guards (typeof, in, Array.isArray).",
			"4. Помни Закон Двойного Счётчика: при сносе any число ошибок компилятора 'npm run typecheck' ОБЯЗАНО падать, а не расти!",
			"5. Запусти: npm run check:ratchet (или npm run check:type-ratchet) до полного вхождения в санитарные нормы.",
		],
	},

	MOCK_DEFAULTS: {
		title: "MOCK DEFAULTS HUNTER & PRODUCTION REALISM (МАНДАТ 8bh / 8x / 8ap)",
		summary: "Обнаружены вымышленные пациенты («Иванов», «Петров», «Тест») в дефолтных параметрах боевого UI.",
		clinicalDanger:
			"Если в дефолтных пропсах зашит 'Иванов Иван' или фейковая сумма 5000 ₽, то при сетевом сбое или задержке загрузки хирург на мониторе увидит карточку реальной пациентки Анны, но с дефолтным анамнезом Иванова — где написано «Аллергии: нет»! " +
			"Врач введёт лидокаин и пациентка уйдёт в анафилактический шок. Фейковые дефолты в боевом медицинском софте — это преступная халатность.",
		rottenPatchWarning:
			"Запрещено переименовывать переменные, чтобы обмануть регулярное выражение чекера! " +
			"Запрещено подсовывать моки под видом «удобного фолбэка для вёрстки». Боевой UI обязан отображать честное состояние.",
		remediationSteps: [
			"1. Найди указанный компонент и строку с дефолтным значением.",
			"2. Замени вымышленного пациента на честный Empty State: 'null' или 'undefined'.",
			"3. Если данные не загружены — рендери аккуратный скелетон или информационную плашку «Пациент не выбран».",
			"4. Любые демонстрационные данные для скриншотов изолируй строго за гардом: if (isDemoShowcaseMode()) { ... }.",
			"5. Запусти: npm run check:mock-defaults — подтверди чистоту.",
		],
	},

	SINGLE_DOORS: {
		title: "SINGLE-DOOR SSOT GUARDIAN & ANTI-CLONE LAW (МАНДАТ 8bf / 8aq / ЗАКОН ЗАМКА)",
		summary: "Нарушен Закон замка: найдены параллельные клоны студий (*Modal2, *V2), компоненты-сироты или незащищённые мутации API.",
		clinicalDanger:
			"У каждой священной сущности клиники (Касса 54-ФЗ, ЭМК, Зубная формула Wheeler, Расписание, Лаборатория) есть ровно ОДНА дверь. " +
			"Появление второй модалки ('CashboxModal2', 'PaymentDrawerV2') ведёт к шизофрении системы: в одной форме скидка рассчитывается по закону, а во второй — нет; пациент оплачивает счёт в старой шторке, а фискальный чек улетает мимо ОФД. " +
			"А незащищённые мутации API без Zod-схемы открывают дыру для инъекций и порчи базы данных.",
		rottenPatchWarning:
			"Запрещено лепить дубликаты 'потому что страшно сломать старый компонент'! " +
			"Запрещено оставлять брошенные компоненты-сироты без входящих импортов (Мандат 8aq). " +
			"Запрещено отключать валидацию мутаций фиктивными комментариями без реальной архитектурной причины.",
		remediationSteps: [
			"1. Если найден клон (*V2, *2, *New, *Copy) — перенеси все улучшения в каноническую студию и удали клон (git rm).",
			"2. Если найдена модалка-сирота — честно встрой её в активное дерево вызовов App.tsx, либо удали по правилам селекции сирот (Мандат 8bj).",
			"3. Если найден API-роут мутации без валидации — добавь 'schema: { body: ... }' или Zod '.safeParse()' в обработчик.",
			"4. Запусти: npm run check:doors — до достижения Exit Code 0.",
		],
	},

	ORPHAN_ROUTES: {
		title: "NO-ORPHAN-ROUTE & CLOSED-CIRCUIT API GUARDIAN (МАНДАТ 8bf / 05C / ЗАКОН ЗАМКНУТОСТИ)",
		summary: "Обнаружены перебитые провода (сирота сервера, битый URL/метод клиента 404/405, рост дублей fetch или подлог списка долга KNOWN_DEAD_ROUTES / KNOWN_MISSING).",
		clinicalDanger:
			"«Маршрут-сирота» и «битый вызов» — это перебитые провода под капотом: UI зовёт несуществующий путь или не тот HTTP-метод и тихо теряет запись врача, " +
			"на сервере гниёт забытый 2FP-дубль мимо FORCE RLS / RBAC, либо фича брошена как 'бумажный DONE' без UI-потребителя.",
		rottenPatchWarning:
			"ТОТАЛЬНЫЙ БАН НА ПОДЛОГ ХРАПОВИКА: категорически запрещено вписывать новые маршруты/долги в KNOWN_DEAD_ROUTES, KNOWN_MISSING или KNOWN_METHOD_MISMATCH! " +
			"Запрещено плодить path-алиасы (/api/v1/*, /api/clinical/*), дублировать fetch() мимо *Api.ts или прятать URL в непрослеживаемый fetch(url).",
		contrast: {
			rotten: "Оставил серверный роут без клиента / сломал путь в UI / скопировал fetch() в 5-й файл / дописал долг в KNOWN_DEAD_ROUTES или KNOWN_MISSING.",
			canonical: "Провёл 3× проверку (batch_search/05C -> 1 канонический *Api.ts <-> 1 роут -> check:route-callers --live & check:diff) + по-бойскаутски снёс -1..5 соседних сирот/дублей.",
		},
		remediationSteps: [
			"1. Проверь ОДНОВРЕМЕННО оба направления: Server -> Client (check:route-callers) и Client -> Server (webCallsExistingRoutes / check:diff).",
			"2. Подключи внутренний роут в единый *Api.ts -> боевой UI / electron / android (либо классифицируй внешний вебхук в scripts/lib/route-topology.mjs).",
			"3. Если на клиенте битый URL/метод или дубли fetch() — почини вызов / сведи все места в 1 метод *Api.ts; старый 2FP-алиас удали (git rm / route delete).",
			"4. Boy-Scout (05C): попутно закрой -1..5 соседних сирот/дублей в домене, удали закрытые ключи из KNOWN_DEAD_ROUTES / knownDebtLists.ts и обнови 05C + openapi:generate.",
		],
	},

	DICE_AUDIT: {
		title: "MONTE CARLO REALITY AUDIT (КУБИК ТИМАЭРТА — МАНДАТ 8bq)",
		summary: "Случайный бросок кубика по кодовой базе выявил скрытые архитектурные язвы и системный брак.",
		clinicalDanger:
			"Кубик Тимаэрта моделирует приём врача у кресла и нагрузку клиники в реальности. Он ловит то, что не видит слепой компилятор: " +
			"мутации без RFC 9562 Idempotency-Key (риск повторного списания денег с карты пациента при двойном клике), " +
			"мутации нескольких таблиц мимо db.transaction() (разрыв целостности: счёт создан, а услуга не списана), " +
			"отсутствие проверки organizationId (BOLA-уязвимость: одна клиника видит чужих пациентов), " +
			"деление денег на 100 с потерей копеек из-за IEEE 754 float.",
		rottenPatchWarning:
			"ТОТАЛЬНЫЙ ЗАПРЕТ НА КОСМЕТИЧЕСКИЕ ПРИПАРКИ: категорически запрещено 'по-быстрому подправить 1 строчку в одном файле', бросая ту же язву в соседних модулях! " +
			"Если кубик вскрыл дефект класса (например, гонка транзакции или float в деньгах) — ты ОБЯЗАН зачистить весь класс проблемы по Первым Принципам.",
		remediationSteps: [
			"1. Внимательно прочитай координаты дефектов в логе выше [ФАЙЛ:СТРОКА].",
			"2. Если мутация без Idempotency-Key — добавь требование заголовка Idempotency-Key (UUIDv7) и проверку в БД.",
			"3. Если изменяются 2+ таблицы — свяжи мутацию в единый блок: await db.transaction(async tx => { ... }).",
			"4. Если в запросах нет organizationId — добавь обязательный фильтр по тенанту из токена авторизации.",
			"5. Если найдены вычисления '/ 100' — переведи деньги на целочисленные копейки BIGINT и модуль @dental/shared/src/money.ts.",
			"6. Запусти: npm run audit:dice -- --strict — пока рейтинг реальности не станет безупречным.",
		],
	},

	TYPESCRIPT_COMPILER: {
		title: "TYPESCRIPT COMPILER INTEGRITY GATE (МАНДАТ 8be / 8bk / 8bl)",
		summary: "Ошибки компиляции TypeScript (tsc --noEmit). Нарушены канонические контракты типов.",
		firstErrorRule:
			"ОСТАНОВИСЬ! НЕ ЛАТАЙ 50 ФАЙЛОВ ПОДРЯД И НЕ СТАВЬ КАСТЫ! " +
			"Посмотри на САМУЮ ПЕРВУЮ ошибку в логе компилятора. В 90% случаев 45 из 50 ошибок — это цепное следствие одного корневого дефекта DTO-контракта в shared или schema. " +
			"Исправь корень в интерфейсе — и остальные ошибки исчезнут сами!",
		clinicalDanger:
			"Компилятор TypeScript — высший машинный рубеж защиты. Если в коде есть ошибки типов, проект не может быть собран для продакшена. " +
			"Несоответствие типов между @dental/shared, @dental/api и @dental/web означает, что фронтенд ожидает одни поля, а сервер отдаёт другие. " +
			"В браузере врача это гарантированный крах приложения с ошибкой 'Uncaught TypeError: Cannot read properties of undefined'.",
		rottenPatchWarning:
			"ЗАПРЕТ НА ЗАМАЗЫВАНИЕ ТИПОВ: категорически запрещено глушить ошибки компилятора через '// @ts-ignore', '// @ts-expect-error', '// @ts-nocheck', касты к 'as any' / 'as never' или ослабление 'tsconfig.base.json'! " +
			"В проекте включен strict-режим 'exactOptionalPropertyTypes: true'. Запрещено передавать { prop: undefined }, если свойство объявлено как 'prop?: Type'. Объявляй строго: 'prop?: Type | undefined'.",
		contrast: {
			rotten: "Латает 40 файлов кастами 'as any', втыкает '|| \"\"' и '?? 0' вслепую, надеясь сбить ошибку tsc.",
			canonical: "Читает 1-ю ошибку в логе, находит сломанный DTO-контракт в @dental/shared или типы схемы БД, исправляет корневой интерфейс.",
		},
		remediationSteps: [
			"1. Запусти локально: npm run typecheck (или npx tsc -p apps/web/tsconfig.json --noEmit).",
			"2. Посмотри на САМУЮ ПЕРВУЮ ошибку компилятора и открой её файл по Закону №0.",
			"3. Изучи корневую причину (Root Cause): изменился ли контракт DTO в shared? Обнови потребители.",
			"4. Исправь все интерфейсы, guard-clauses и zod-схемы без единого any.",
			"5. Добивайся чистого Exit Code 0 во ВСЕХ пакетах: shared, api, web.",
		],
	},

	MIGRATION_DRIFT: {
		title: "DATABASE SCHEMA & POSTGRES 18 DDL MIGRATION DRIFT (МАНДАТ 8bg)",
		summary: "Рассинхронизация между TypeScript-схемой Drizzle (apps/api/src/db/schema) и физическими SQL-миграциями (apps/api/drizzle).",
		clinicalDanger:
			"PostgreSQL 18 на 127.0.0.1:5432 — священное хранилище медицинских карт и финансовых проводок клиники. " +
			"Если разработчик добавил колонку в pgTable в коде, но не создал физическую DDL-миграцию в drizzle/*.sql, в боевой базе этой колонки НЕТ! " +
			"Первый же SQL-запрос от врача у кресла упадёт с фатальной ошибкой Postgres: 'column does not exist', сорвав приём пациента.",
		rottenPatchWarning:
			"Запрещено вручную править файлы миграций задним числом или коммитить изменения схемы без физического DDL-файла!",
		remediationSteps: [
			"1. Посмотри в логе список отсутствующих таблиц (Missing Tables) или колонок (Missing Columns).",
			"2. Сгенерируй миграцию через Drizzle Kit (npm run db:generate) или создай чистый DDL-файл в apps/api/drizzle/.",
			"3. Убедись, что новые колонки имеют безопасный DEFAULT или nullable-признак.",
			"4. Запусти: npm run check:migration-drift — до подтверждения 100% паритета схемы и базы.",
		],
	},

	REACT_HOOKS: {
		title: "REACT 19 RULES OF HOOKS & RENDER-PHASE SETSTATE (МАНДАТ 8bh)",
		summary: "Нарушены фундаментальные правила хуков React 19: условный вызов хука или синхронный setState в теле рендера.",
		clinicalDanger:
			"React 19 не прощает условных вызовов хуков (внутри if, тернарников ? :, логических &&/||/?? или циклов). " +
			"Порядок хуков привязан к позиции в массиве фиберов. При изменении условия дерево компонентов падает с ошибкой: 'Rendered fewer hooks than expected'. " +
			"А синхронный вызов setState в теле рендера приводит к бесконечному циклу ререндеров и мгновенному зависанию браузера врача.",
		rottenPatchWarning:
			"Запрещено ветвить хуки между десктопом и мобильными в одном теле компонента: 'if (isMobile) useMobileHook()'! " +
			"Платформенное разделение выполняется СТРОГО через раздельные дочерние компоненты (<DesktopView /> vs <MobileView />).",
		remediationSteps: [
			"1. Найди указанный хук и вынеси его на САМЫЙ ВЕРХНИЙ УРОВЕНЬ функции-компонента.",
			"2. Никогда не помещай useX() внутрь if, map, for, try/catch или коллбэков.",
			"3. Если setState вызывается синхронно — оберни его в useEffect или привяжи к обработчику события (onClick, onChange).",
			"4. Запусти: npm run check:react-hooks — подтверди 0 дефектов.",
		],
	},

	BUTTON_STYLES: {
		title: "CANONICAL BUTTON SYSTEM & UPPERCASE BAN (МАНДАТ 8am / 8ze / 8d)",
		summary: "Нарушен канонический дизайн-код кнопок: цирковые/неоновые цвета (bg-amber-100, #2dd4bf), забор Primary-кнопок в строках или UPPERCASE.",
		clinicalDanger:
			"Интерфейс медицинской CRM проектируется для уставшего врача на 11-м часу смены и работы в медицинских перчатках. " +
			"Кнопки <44px на мобильных приводят к промахам. Кислотный неон #2dd4bf с тёмным текстом и забор из 5 зелёных Primary-кнопок в таблице слепят взгляд — врач не видит главного действия.",
		rottenPatchWarning:
			"СТРОГИЙ ЗАПРЕТ НА ДЕШЁВЫЕ КОСТЫЛИ: запрещено ставить bg-[var(--teal)] на залитые кнопки (в Dark Mode --teal = #2dd4bf!), запрещено пихать primary-button внутрь строк <tr>/<td> и запрещено лепить бессмысленные '&' / '->' / дев-жаргон на кнопки!",
		contrast: {
			rotten: "Вешает primary-button или bg-[var(--teal)] на каждую строку таблицы, кидает рядом [X] и кнопку «Закрыть», оставляет '&' и дев-жаргон в тексте.",
			canonical: "Оставляет строго 1 залитую Primary CTA bg-[var(--primary)] text-white на весь экран/модалку; в таблицах и повторах использует нейтральные Secondary (var(--paper) + var(--line)).",
		},
		remediationSteps: [
			"1. Используй канонические классы DENTE: .dente-btn-primary (bg-[var(--primary)] text-white), .dente-btn-secondary, .dente-btn-ghost, .dente-btn-danger.",
			"2. НИКОГДА не ставь bg-[var(--teal)] на залитые кнопки — только bg-[var(--primary)].",
			"3. В строках таблиц <tr> и списков карточек разрешены ТОЛЬКО Secondary/Ghost кнопки.",
			"4. На экране или внутри модалки — СТРОГО ОДНА залитая Primary CTA и ОДИН триггер закрытия [X].",
			"5. Запусти: npm run check:buttons && npm run check:ui-purity — до полного соответствия.",
		],
	},

	UI_COPY_AND_BUTTON_PURITY: {
		title: "FRONTEND UI PURITY, COPY & ANTI-ROT GATE (МАНДАТ 8am / 8x / 8zg)",
		summary: "AST-сканер и поведенческий SSR-аудит выявили визуальный/текстовый брак: кислотные/синие плашки, Primary-заборы, дев-жаргон или коды приказов.",
		clinicalDanger:
			"Грязный UI с '043/у', '54-ФЗ', 'indexeddb', 'копеечной точностью', синими карточками #1e293b или кривыми падежами выглядит как сырая поделка. Врач и пациент теряют доверие к медицинской системе.",
		rottenPatchWarning:
			"БУДЬ ИНЖЕНЕРОМ, А НЕ ХАЛТУРЩИКОМ! ЗАПРЕЩЕНО подкручивать ui-purity-baseline.json вверх, прятать строки в константы или лепить костыльные заплатки! Чини корень вёрстки и переписывай сломанный узел целиком по Первым Принципам!",
		contrast: {
			rotten: "Лепит заплатку в 1 классе, оставляет bg-[var(--teal)] / dark:bg-slate-800, 3 согласия, зашитые TS3S3510S и кнопки с '>' или '&'.",
			canonical: "Перерабатывает компонент начисто: единая палитра var(--paper)/var(--primary) + text-white, живой русский без сленга, строго 1 Primary CTA.",
		},
		remediationSteps: [
			"1. Открой каждый файл из отчёта [ФАЙЛ:СТРОКА] ПОЛНОСТЬЮ по Закону №0.",
			"2. Замени bg-[var(--teal)] на залитых кнопках на bg-[var(--primary)] text-white (теги — bg-[var(--teal-surface)]).",
			"3. Убери bg-[#1e293b]/dark:bg-slate-800 — замени на bg-[var(--paper)] / bg-[var(--paper-soft)] border-[var(--line)].",
			"4. Замени primary-button внутри <tr>/<tbody> на Secondary; дубли [X]+Закрыть сведи к 1 [X].",
			"5. Вычисти в JSX '&' -> 'и', '->'/'>' на кнопках, 'indexeddb'/'1 клик'/'копеечную точность'/'043/у'/'54-ФЗ' и зашитые артикулы.",
			"6. Прогони строгий: npm run check:ui-purity — счётчики обязаны стремиться к нулю!",
		],
	},

	UI_XRAY_LAYOUT: {
		title: "LIVE DOM X-RAY LAYOUT, CONTRAST & INTERSECTION GUARD (МАНДАТЫ 8al / 8am / 8ze)",
		summary: "Живой браузерный рентген поймал реальный брак в Chromium: клиппинг, наезд FAB/BottomNav/Toast, >1 Primary CTA, КАПСЛОК, неон или HTTP 5xx.",
		firstErrorRule:
			"НЕ СМЕЙ СДАВАТЬ ТАКИЕ СКРИНШОТЫ ИЛИ ЗАКРЫВАТЬ ГЛАЗА! Наезд BottomNav на кнопку BottomSheet, наезд тоста на CTA, КАПСЛОК «ВЫРУЧКА ЗА ДЕНЬ», дубль «ЗТЛ-...» или обрезанная кнопка — это реальная поломка продукта!",
		clinicalDanger:
			"Если нижняя панель или тост перекрывают кнопку сохранения модалки, а справа обрезаны табы — врач у кресла физически не может нажать действие!",
		rottenPatchWarning:
			"ТОТАЛЬНЫЙ ЗАПРЕТ НА ЗАПЛАТКИ И ПОДДЕЛКУ СЪЁМКИ: запрещено ослаблять ui-xray-rules.mjs, скрывать элементы перед скрином или двигать отступ на 2px! Перестраивай flex/grid, z-index шкалу и токенную схему целиком!",
		contrast: {
			rotten: "Снимает splash «Загрузка системы...», прячет обрезку overflow-hidden, оставляет modal под .mobile-bottom-nav, неон #2dd4bf и 4 Primary CTA.",
			canonical: "Добивается 0 блокеров в check:ui-xray и check:ui-purity, перестраивает корень вёрстки, переснимает 4 PNG ПОСЛЕ последней правки и лично проверяет через read_file.",
		},
		remediationSteps: [
			"1. Прочитай точный DOM-селектор, viewport и координаты нарушения в отчёте выше.",
			"2. При перехвате кликов модалки (.mobile-bottom-nav) или тоста — выправь шкалу z-index / скрытие нижнего бара и безопасную зону тостов.",
			"3. При rect.right > vw или overflow-x > 0 — перестрой колонки table-fixed / flex-wrap / min-w-0 без костылей.",
			"4. При FAB/кнопка overlap — убери FAB в тесном мобильном списке или перенеси зону карточек.",
			"5. При КАПСЛОКЕ / низком WCAG / #2dd4bf / #1e293b — переведи в Sentence case и токены var(--primary)+#fff / var(--paper).",
			"6. После последней правки ПЕРЕСНИМИ 4 PNG и лично открой каждый через read_file!",
		],
	},

	CSS_TOKENS: {
		title: "THEME CONTRAST & CSS TOKEN RESOLUTION GUARD (МАНДАТ 8am / 8ze)",
		summary: "Использование неизвестных CSS-переменных var(--x) или светлых хардкодных цветов, ломающих тёмную тему.",
		clinicalDanger:
			"Неизвестная переменная в var() не роняет сборку, но свойство становится недействительным в браузере: для цвета текст просто исчезает, для фона — плашка становится прозрачной. " +
			"А светлый hex-запас в Dark Mode превращается в ослепляющую белую дыру прямо на рентгеновском снимке КТ, слепя глаза рентгенологу. " +
			"WCAG AAA контрастность строго обязательна во всех темах клиники.",
		rottenPatchWarning:
			"Запрещено зашивать hex-цвета (#ffffff, #000000) по месту использования в компонентах! Все цвета объявляются через токены тем.",
		remediationSteps: [
			"1. Найди неизвестное имя переменной в логе проверки.",
			"2. Объяви токен в каноническом SSOT apps/web/src/styles/layers/01-tokens.css для всех тем (:root, light, dark, night).",
			"3. Либо добавь семантический алиас в :root того же файла 01-tokens.css.",
			"4. Запусти: npm run check:css-tokens — до подтверждения 100% разрешения токенов.",
		],
	},

	BACKEND_ROT_INQUISITION: {
		title: "BACKEND AST ROT INQUISITION (PG18 POOL / TX / AUTH / TIMEZONES — МАНДАТ 8bo / 8bg)",
		summary: "AST-инквизитор бэкенда обнаружил опасные дефекты: db.* внутри tx (self-deadlock), внешний fetch() внутри транзакции PG, FOR UPDATE без ORDER BY или UTC-сдвиг дат.",
		firstErrorRule:
			"НЕ ЗАКРЫВАЙ ГЛАЗА И НЕ ГЛУШИ СИНХРОНИЗАЦИЮ КОСТЫЛЯМИ! Вызов глобального db.* внутри tx вешает клинику на узком пуле PG18, а fetch() внутри TX пожирает все 5 коннектов при задержке сети!",
		clinicalDanger:
			"Во время плотной записи в двух кабинетах или сбоя внешней сети клиника получает deadlock 40P01, 42501 на DR-восстановлении или потерю записей за полночь по UTC вместо локального времени клиники.",
		rottenPatchWarning:
			"ТОТАЛЬНЫЙ ЗАПРЕТ НА ПОВЕРХНОСТНЫЕ ПРИПАРКИ: запрещено добавлять '--report-only' или прятать баг в allowlist! Перестраивай маршруты на `routeFactories`, прокидывай явный `tx`, выноси сетевой I/O наружу транзакции.",
		contrast: {
			rotten: "Дёргает global db.select() внутри function(tx), ждёт LLM/Telegram fetch() внутри db.transaction(), режет даты through toISOString().slice(0, 10).",
			canonical: "Передаёт строго `tx`, разделяет read/write микро-транзакции от LLM/HTTP I/O через defineStreamRoute, ставит ORDER BY id ASC FOR UPDATE и считает даты в `clinicTimezone`.",
		},
		remediationSteps: [
			"1. Прочитай каждый файл [ФАЙЛ:СТРОКА] от 1-й до последней строки по Закону №0.",
			"2. В функциях с параметром `tx` замени все вызовы `db.*` строго на `tx.*`.",
			"3. Вынеси `fetch()` и синхронное чтение файлов изнутри `db.transaction` / `withTenant*Ctx` в короткие пред/пост-транзакции.",
			"4. Убери `SET session_replication_role` и `NODE_ENV === 'test'` в роутах/сервисах/демонах.",
			"5. Запусти строгую проверку: npm run check:backend-rot — пока счётчик не станет 0.",
		],
	},

	UNIT_TESTS: {
		title: "REGRESSION & DOMAIN UNIT TESTS SUITE (МАНДАТ 8af / 8bk)",
		summary: "Упали модульные тесты предметной области (npm test).",
		clinicalDanger:
			"Тесты защищают финансовые алгоритмы кассы 54-ФЗ, расчёт дозировок анестетиков по Wheeler и Hess, начисление зарплат и складские остатки. " +
			"Падение теста означает, что внесённые изменения сломали ранее доказанный бизнес-инвариант клиники.",
		rottenPatchWarning:
			"ТОТАЛЬНЫЙ ЗАПРЕТ НА ТЕСТЫ-САБОТАЖНИКИ: категорически запрещено «чинить тест», просто закомментировав assert, отключив через '.skip()' или подкрутив мок под сломанную логику! " +
			"Если тест упал — это сигнал о реальном регрессе бизнес-логики. Чини боевой код!",
		contrast: {
			rotten: "Комментирует упавший assert, отключает тест через 'it.skip()', подкручивает мок, скрывая баг в рантайме.",
			canonical: "Изучает разницу actual vs expected, находит дефект в боевом сервисе/роуте и чинит реальный код с сохранением 100% assertions.",
		},
		remediationSteps: [
			"1. Изучи упавший тест, точный stack-trace и разницу (diff) между actual и expected.",
			"2. Открой целевой файл сервиса или роута через read_file и пойми, где нарушен контракт.",
			"3. Исправь дефект в боевом коде, а не в тестовом моке.",
			"4. Перезапусти тест: npx vitest run <путь-к-тесту> или npm test — до полного позеленения.",
		],
	},

	FAKE_OR_WEAK_TESTS: {
		title: "HONEST TESTS, 6Г MUTATION DEFENSE & ANTI-FAKE-TEST GATE (ЧАСТЬ 6Г / МАНДАТ 8bk)",
		summary: "Обнаружен фальшивый или ленивый тест: source-grep без вызова кода, phantom-no-sut, weak-only, skipped, early-return-guard или замер строк файла.",
		clinicalDanger:
			"Фейковый тест («зелёный воздух») — хуже отсутствующего теста: он даёт ложное чувство безопасности, пока реальный расчёт зарплаты, кассы 54-ФЗ, RLS-изоляция " +
			"или мультитенантность разваливаются у врача на приёме!",
		rottenPatchWarning:
			"ТОТАЛЬНЫЙ БАН НА ТЕСТОВУЮ ХАЛТУРУ: запрещено подменять вызов реального кода на fs.readFileSync().includes(), проверять typeof fn === 'function' без вызова fn(), " +
			"прятать assert в if (!x) return или try { ... } catch {}, ставить .skip() или мокать сам тестируемый модуль (vi.mock SUT).",
		contrast: {
			rotten: "Копирует формулу внутрь *.test.ts или грепает исходник через readFileSync().includes(), прячет assert внутри try/catch или скипает падающий тест.",
			canonical: "Импортирует настоящий модуль проекта, гоняет happy-path + границы + отказ 403/422/RLS 42501 и гарантирует падение теста при поломке боевого кода (< -> <=).",
		},
		remediationSteps: [
			"1. Удали test-phantom-no-sut / test-source-grep / test-weak-only / early-return-guard в указанном тесте.",
			"2. Импортируй и вызови реальную боевую функцию/роут/компонент с конкретными входами и строгим assert.deepEqual / assert.rejects.",
			"3. Проверь мысленно (или через scratch/mutate.mjs): упадёт ли тест, если в боевом коде поменять '<' на '<=' или убрать 'if'?",
			"4. Прогони: node scripts/quality-ratchet.mjs --no-tighten --files <файл-теста> && npm run check:diff",
		],
	},

	FINANCE_MONEY_AND_LEDGER: {
		title: "BIGINT KOPECKS, LEDGER & SALARY INTEGRITY GATE (МАНДАТ 8bm / ЧАСТЬ 9)",
		summary: "Обнаружена ошибка денежной математики (* 100 / 100 / float Rub), сбой статуса возврата/кассы или нарушение зарплатного расчёта IDENT.",
		clinicalDanger:
			"Float-арифметика (/ 100, * 0.01) крадёт копейки при сплит-оплате и чеках 54-ФЗ, возврат безнала в наличный ящик ломает Z-отчёт, " +
			"а обнуление минуса через Math.max(0, payout) дарит врачу деньги при возврате оплаты пациентом.",
		rottenPatchWarning:
			"ЗАПРЕТ НА ПОЛОУМНЫЕ ДЕНЬГИ: никаких * 100, / 100, * 0.01, Number(...Rub) в боевом коде! " +
			"Возврат обязан переводить счёт в 'refunded' (не 'draft'!), безнал не трогает ящик 'main', а отрицательный долг переносится в priorDebtCarryOverKop.",
		contrast: {
			rotten: "Считает totalRub / 100, сбрасывает возврат в 'draft', делает Math.max(0, net) вместо переноса долга и INNER JOIN visits.",
			canonical: "Использует *Kopecks (BIGINT) и @dental/shared/src/money.ts, 100% возврат -> 'refunded' + откат позиций плана, LEFT JOIN visits + priorDebtCarryOverKop.",
		},
		remediationSteps: [
			"1. Удали ручные '* 100', '/ 100', '* 0.01' — замени на formatKopecksToRub / rublesToKopecks / sumKopecks из @dental/shared/src/money.ts.",
			"2. Проверь ACID: 2+ таблицы строго в db.transaction(), Idempotency-Key (UUIDv7) и ORDER BY id ASC FOR UPDATE.",
			"3. Проверь леджер возвратов и ЗП по мандату 8bm.",
			"4. Повтори доменный прогон и npm run check:backend-rot.",
		],
	},
};

export const FAILURE_SIGNAL_ROUTERS = [
	{
		gateKey: "ORPHAN_ROUTES",
		pattern: /ПЕРЕБИТЫЙ ПРОВОД|маршрут[^.\n]*сирот|ANTI_ORPHAN_ROUTE|ANTI_BROKEN_CLIENT|KNOWN_DEAD_ROUTES|KNOWN_MISSING|KNOWN_METHOD_MISMATCH|MAX_MULTIPLE_IMPLEMENTATIONS|routeTopologyAndLiveCallers|webCallsExistingRoutes|routeRegistrationCoverage|дублирующиеся регистрации маршрутов/i,
		commandHint: "node scripts/check-route-callers.mjs && node --import tsx --test apps/api/src/tests/webCallsExistingRoutes.test.ts",
	},
	{
		gateKey: "FAKE_OR_WEAK_TESTS",
		pattern: /test-phantom-no-sut|test-source-grep|test-weak-only|test-tautology|test-no-assertion|test-swallowed-assertion|test-self-mock|test-skipped|test-only-left|test-size-assertion|test-early-return-guard|ANTI_GOODHART_AST/i,
		commandHint: "node scripts/quality-ratchet.mjs --no-tighten --files <путь-к-тесту>",
	},
	{
		gateKey: "FINANCE_MONEY_AND_LEDGER",
		pattern: /ANTI_BLIND_RAW_MONEY_MATH|duplicate_format_kopecks_clone|float-money-division|money\.ts|priorDebtCarryOverKop|Kopecks.*(?:mismatch|nan|bigint)|formatKopecks/i,
		commandHint: "npm run check:backend-rot -- --list duplicate_format_kopecks_clone && node scripts/quality-ratchet.mjs --list float-money-division",
	},
	{
		gateKey: "BACKEND_ROT_INQUISITION",
		pattern: /check-backend-rot|BACKEND_ROT|42501|FORCE RLS|withSavepoint|session_replication_role|ORDER BY id ASC FOR UPDATE|db\.transaction|clinicTimezone|tx_with_external_fetch|global_db_inside_tx|post_commit_side_effect/i,
		commandHint: "npm run check:backend-rot",
	},
	{
		gateKey: "SINGLE_DOORS",
		pattern: /UI_CLONE_SUFFIX|UI_SACRED_CLONE|UI_ORPHAN_MODAL|API_UNVALIDATED_MUTATION|check-single-doors|закон замка/i,
		commandHint: "npm run check:doors",
	},
	{
		gateKey: "UI_XRAY_LAYOUT",
		pattern: /check-ui-xray|MODAL_FOOTER_CLIPPED|SPATIAL_ZONING|WORK_SURFACE_SQUEEZED|HEADER_STACK_OVERFLOW|overflow-x|elementFromPoint|BottomSheet|44x44/i,
		commandHint: "npm run check:ui-xray",
	},
	{
		gateKey: "UI_COPY_AND_BUTTON_PURITY",
		pattern: /check-ui-purity|ANTI_BLIND_SOLID_VAR_TEAL|ANTI_BLIND_BLUE_DARK_CARD|ANTI_BLIND_DEV_JARGON|ANTI_BLIND_GLOBAL_POINTER_COARSE|bg-\[var\(--teal\)\]|#2dd4bf|slate-800|043\/у|804н/i,
		commandHint: "npm run check:ui-purity && npm run check:buttons",
	},
	{
		gateKey: "TYPESCRIPT_COMPILER",
		pattern: /error TS\d+|exactOptionalPropertyTypes|typecheck failed|TS23\d\d|TS70\d\d/i,
		commandHint: "npm run typecheck",
	},
	{
		gateKey: "TYPE_RATCHET",
		pattern: /QUALITY RATCHET|explicit-any|double-cast|non-null-assertion|empty-catch|silent-catch|swallowed-promise|record-cast|ANTI_BLIND_EXPLICIT_ANY|ANTI_BLIND_DOUBLE_CAST|ANTI_BLIND_NON_NULL|ANTI_BLIND_EMPTY_CATCH/i,
		commandHint: "node scripts/quality-ratchet.mjs --no-tighten && node scripts/quality-ratchet.mjs --list type-assertion --limit=20",
	},
	{
		gateKey: "MIGRATION_DRIFT",
		pattern: /check-migration-drift|MIGRATION DRIFT|Missing Columns|Missing Tables/i,
		commandHint: "npm run check:migration-drift",
	},
	{
		gateKey: "REACT_HOOKS",
		pattern: /check-react-hooks|Rules of Hooks|Rendered fewer hooks|render-phase setState/i,
		commandHint: "npm run check:react-hooks",
	},
	{
		gateKey: "DYNAMIC_IMPORTS",
		pattern: /check-dynamic-imports|Cannot find module|несуществующий файл/i,
		commandHint: "npm run check:dynamic-imports",
	},
	{
		gateKey: "ENCODING_UTF8",
		pattern: /check-encoding|MOJIBAKE|U\+FFFD|UTF-8 BOM/i,
		commandHint: "npm run check:encoding",
	},
];

/**
 * Адаптивно определяет подходящие манифесты сбоев по реальному логу ошибки/теста.
 */
export function detectMatchingManifestoKeys(failureText) {
	if (!failureText || typeof failureText !== "string") return ["UNIT_TESTS"];
	const matched = [];
	for (const router of FAILURE_SIGNAL_ROUTERS) {
		if (router.pattern.test(failureText)) {
			matched.push(router.gateKey);
		}
	}
	return matched.length > 0 ? matched : ["UNIT_TESTS"];
}

/**
 * Печатает адаптивный диагноз сбоя: подбирает точные манифесты и команды расследования по логу ошибки.
 */
export function printAdaptiveFailureDiagnosis(failureText, extra = {}) {
	const matchedKeys = detectMatchingManifestoKeys(failureText);
	const primaryKey = matchedKeys[0];
	const routerCommands = FAILURE_SIGNAL_ROUTERS
		.filter((r) => matchedKeys.includes(r.gateKey))
		.map((r) => r.commandHint);

	const extraSummary = matchedKeys.length > 1
		? `${extra.details ? `${extra.details}\n   ` : ""}Адаптивно распознаны пересекающиеся проблемы: [${matchedKeys.join(", ")}]`
		: extra.details;

	printFailureManifesto(primaryKey, {
		...extra,
		...(extraSummary ? { details: extraSummary } : {}),
	});

	if (matchedKeys.length > 1) {
		console.error("📌 ДОПОЛНИТЕЛЬНО СРАБОТАВШИЕ ШЛЮЗЫ (ЧИНИТЬ ВМЕСТЕ С ОСНОВНЫМ):");
		for (const key of matchedKeys.slice(1, 4)) {
			const m = FAILURE_MANIFESTOS[key];
			if (m) {
				console.error(`   • [${key}] ${m.title}: ${m.rottenPatchWarning}`);
			}
		}
		console.error("");
	}

	if (routerCommands.length > 0) {
		console.error("🎯 АДАПТИВНЫЕ КОМАНДЫ ДИАГНОСТИКИ ПО СБОЮ:");
		for (const cmd of [...new Set(routerCommands)]) {
			console.error(`   > ${cmd}`);
		}
		console.error("");
	}
	return matchedKeys;
}

/**
 * Форматирует и выводит в консоль развёрнутый архитектурный манифест падения.
 *
 * @param {string} gateKey - Ключ шлюза из FAILURE_MANIFESTOS
 * @param {object} [extra] - Дополнительные данные контекста (файл, ошибка, количество дефектов)
 */
export function printFailureManifesto(gateKey, extra = {}) {
	const manifesto = FAILURE_MANIFESTOS[gateKey] || {
		title: `МАШИННЫЙ БАРЬЕР КАЧЕСТВА: ${gateKey}`,
		summary: "Обнаружено критическое нарушение архитектурных или клинических стандартов DENTE CRM.",
		clinicalDanger: "Нарушение ставит под угрозу стабильность работы клиники, целостность медицинских или финансовых данных.",
		rottenPatchWarning: "Запрещены любые поверхностные косметические заплатки. Исправление ведётся по Первым Принципам.",
		remediationSteps: ["Изучи детали ошибки выше и устрани первопричину в коде."],
	};

	const red = (s) => `\x1b[31m${s}\x1b[0m`;
	const bold = (s) => `\x1b[1m${s}\x1b[0m`;
	const yellow = (s) => `\x1b[33m${s}\x1b[0m`;
	const cyan = (s) => `\x1b[36m${s}\x1b[0m`;
	const dim = (s) => `\x1b[2m${s}\x1b[0m`;

	const separator = "=".repeat(80);

	console.error("\n" + red(separator));
	console.error(bold(red(`🚨 СТОП! АРХИТЕКТУРНЫЙ БРАК! ЧУВАЧОК, ДАВАЙ-КА РАБОТАЙ — ЧИНИ ПОЛНОЦЕННО!`)));
	console.error(red(separator));
	console.error(bold(cyan(`\n🏛️  ШЛЮЗ: ${manifesto.title}`)));
	console.error(dim(`   ${manifesto.summary}\n`));

	if (manifesto.firstErrorRule) {
		console.error(bold(red(`🛑 ${manifesto.firstErrorRule}\n`)));
	}

	if (manifesto.contrast) {
		console.error(bold("⚖️  РАЗНИЦА МЕЖДУ СЛЕПЫМ КОТЁНКОМ И АРХИТЕКТОРОМ:"));
		console.error(red(`   ❌ КАК ДЕЛАЕТ СЛЕПОЙ КОТЁНОК: ${manifesto.contrast.rotten}`));
		console.error(cyan(`   ✅ КАК ДЕЛАЕТ АРХИТЕКТОР:     ${manifesto.contrast.canonical}\n`));
	}

	if (extra.details) {
		console.error(yellow(`🔍 ДЕТАЛИ СБОЯ:`));
		console.error(`   ${extra.details}\n`);
	}

	console.error(bold("⚠️  КЛИНИЧЕСКАЯ И АРХИТЕКТУРНАЯ УГРОЗА ДЛЯ КЛИНИКИ:"));
	console.error(`   ${manifesto.clinicalDanger}\n`);

	console.error(bold(red("⛔ ПОЧЕМУ ЗАПЛАТКА ИЛИ КОСТЫЛЬ — ЭТО САБОТАЖ (РОТТЕН СИД):")));
	console.error(`   ${manifesto.rottenPatchWarning}\n`);

	console.error(bold(cyan("🛠️  КАНОНИЧЕСКИЙ АЛГОРИТМ ИСПРАВЛЕНИЯ (НИКАКИХ ПРИПАРОК):")));
	for (const step of manifesto.remediationSteps) {
		console.error(`   ${step}`);
	}

	console.error("\n" + red(separator));
	console.error(bold(red(`❌ ДЕЙСТВИЕ ЗАБЛОКИРОВАНО. ИДИ И ПЕРЕДЕЛЫВАЙ НА СОВЕСТЬ ПО ПЕРВЫМ ПРИНЦИПАМ!`)));
	console.error(red(separator) + "\n");
}
