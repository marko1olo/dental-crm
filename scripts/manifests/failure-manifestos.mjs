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
			"5. Запусти: node scripts/check-staged-safety.mjs — подтверди чистоту (правило Zero-Mock-Defaults).",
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
		summary: "Обнаружены перебитые провода: сирота на сервере, битый URL/метод клиента (404/405), рост дублей fetch() или попытка дописать долг в KNOWN_DEAD_ROUTES / knownDebtLists.ts.",
		firstErrorRule:
			"НЕ ГАДАЙ И НЕ ЗАТЫКАЙ ГЕЙТ! Если маршрут красный — значит либо клиент бьёт мимо живого Fastify (в клинике это 404 и пустой экран), либо на сервере брошен огрызок без UI/тестов, либо размножается 2FP-дубль мимо RLS/RBAC!",
		clinicalDanger:
			"«Маршрут-сирота» и «битый вызов» — это оборванные провода под капотом: врач нажимает кнопку, UI зовёт старый или выдуманный URL, глотает 404 в тихом catch — и запись, снимок или платёж бесследно пропадают. " +
			"А забытый 2FP-алиас (/api/v1/*, /api/clinical/*) остаётся дырой в RBAC и FORCE RLS после правки основного маршрута.",
		rottenPatchWarning:
			"ТОТАЛЬНЫЙ БАН НА ПОДЛОГ ХРАПОВИКА: категорически запрещено дописывать новые маршруты/долги в KNOWN_DEAD_ROUTES, KNOWN_MISSING или KNOWN_METHOD_MISMATCH либо поднимать MAX_MULTIPLE_IMPLEMENTATIONS! " +
			"Это автоматически режется pre-commit (check:diff) и считается прямым саботажем.",
		contrast: {
			rotten: "Оставил новый роут без клиента / сломал URL или query в UI / скопировал fetch() в ещё один компонент / дописал хвост в KNOWN_DEAD_ROUTES или knownDebtLists.ts.",
			canonical: "Провёл 3× проверку (batch_search + 05C + trace_path -> ровно 1 *Api.ts <-> 1 канонический роут -> check:route-callers --live & webCallsExistingRoutes) + по-бойскаутски снёс 1..5 соседних сирот/2FP-дублей.",
		},
		remediationSteps: [
			"1. Проверь ОБА направления сразу: Server -> Client (`node scripts/check-route-callers.mjs --live`) и Client -> Server (`webCallsExistingRoutes.test.ts`).",
			"2. Если новый/изменённый серверный роут: в том же пакете подключи его в единый `*Api.ts` -> боевой UI / Electron / Android (или явно классифицируй внешний вебхук в `scripts/lib/route-topology.mjs` `classifySurface()`).",
			"3. Если это старый 2FP-алиас: найди всех вызывающих в `apps/web`, `electron`, `android`, `apps/cloud-relay`, `bin`, `packages`, переведи их + старые тесты на канонический URL и удали дубль.",
			"4. Если на клиенте битый URL/метод или дубли fetch(): почини путь/метод 1:1 к серверному Zod `.strict()` и сведи все вызовы в 1 метод `*Api.ts`.",
			"5. Бойскаут (05C / Ч.16): закрой 1..5 соседних сирот/дублей в том же домене, УДАЛИ закрытые ключи из `KNOWN_DEAD_ROUTES` / `knownDebtLists.ts` (храповик вниз!), обнови `05C` и прогони `npm run openapi:generate`.",
		],
	},

	FETCH_AND_IO_BOUNDARIES: {
		title: "FETCH, HTTP STATUS & DTO ENVELOPE BOUNDARY GUARD (МАНДАТ 8bi / 8be / ЧАСТЬ 9)",
		summary: "Клиентский fetch() читает .json() без проверки res.ok/res.status или не распаковывает безопасный DTO-конверт Fastify (envelope.data).",
		firstErrorRule:
			"fetch() НЕ бросает исключение на 401/403/404/500! Если ты сразу делаешь `const data = await res.json()`, при любой ошибке сервера вместо списка пациентов в state ляжет `{ error: 'Forbidden' }` и экран взорвётся на `.map()`!",
		clinicalDanger:
			"В живой клинике на слабом Wi-Fi или при нехватке прав экран молча обнуляет остатки склада, закрывает модалку с фальшивым 'успешно сохранено', подставляет фейковый UUID или показывает врачу пустоту вместо ясной ошибки с кнопкой повтора.",
		rottenPatchWarning:
			"ЗАПРЕТ НА ОПТИМИСТИЧНОЕ ВРАНЬЁ: никаких `fetch().catch(() => null)`, `res.json().catch(() => [])`, `if (!res.ok) return []`, `crypto.randomUUID()` вместо ID сервера, `clinicToken` перед `staffToken` или слепых `as MyDto` без `unwrapEnvelope` + Zod/guard!",
		contrast: {
			rotten: "`const res = await fetch(...); const data = await res.json().catch(() => []); return data;` или прячет ошибку 403/500 и закрывает форму.",
			canonical: "Ставит `staffToken || clinicToken` + `Idempotency-Key`, проверяет `if (!res.ok) throw ...` с разбором `readApiErrorMessage`, распаковывает `unwrapApiEnvelope` + guard/Zod и оставляет форму открытой с кнопкой повтора.",
		},
		remediationSteps: [
			"1. Открой каждый `[ФАЙЛ:СТРОКА]` из лога целиком (Закон №0) и проверь все ветки ответа.",
			"2. Проверь `if (!res.ok)` ДО `await res.json()` успеха: при `!res.ok` читай текст/ошибку сервера и бросай/возвращай явный отказ, НЕ закрывая модалку и НЕ сбрасывая черновик.",
			"3. Распакуй ответ через `unwrapApiEnvelope` / `parseJsonEnvelope` (либо явный `payload?.data ?? payload` + type guard / Zod `safeParse`) вместо слепого каста `as T`.",
			"4. Проверь порядок токенов (`staffToken || clinicToken`) и UUIDv7 `Idempotency-Key` на POST/PUT/PATCH.",
			"5. Запусти повторно: `npm run check:fetch-response` и доменный тест API-клиента.",
		],
	},

	ROUTE_FACTORIES_AND_RLS: {
		title: "PG18 FORCE RLS, ROUTE FACTORIES & TENANT ISOLATION GUARD (МАНДАТ 8bo / ЧАСТЬ 12)",
		summary: "Обнаружен обход канонических фабрик `routeFactories` (сырой `app.get/post`, `tenantTxSelfManaged`, `permission: 'public'` в тенанте, `withTenantCtx`) или утечка `withSuperuserBypass`.",
		firstErrorRule:
			"ПОД `FORCE RLS` ЗАПРОС ВНЕ ТРАНЗАКЦИИ С `SET LOCAL app.current_tenant` МОЛЧА ВОЗВРАЩАЕТ `[]` НА SELECT! А `withSuperuserBypass` вне узкого `publicTokenResolver.ts` пробивает межарендную изоляцию медкарт!",
		clinicalDanger:
			"Сырые маршруты мимо `defineTenantQuery` (`READ ONLY`), `defineTenantMutation` (`READ WRITE` + `Idempotency`) и `defineStreamRoute` вешают 5-слотовый пул PostgreSQL на HDD во время запросов к LLM/СБП/файлам, ломают `403 RBAC` порядок или сливают данные чужой клиники.",
		rottenPatchWarning:
			"НЕ СМЕЙ ставить `tenantTxSelfManaged: true`, пихать `fetch()`/чтение файлов внутрь `tx`, дёргать глобальный `db` внутри `function(tx)` (self-deadlock!) или вписывать файл в allowlist вместо переноса в `routeFactories`!",
		contrast: {
			rotten: "Регистрирует `app.post(...)` вручную, внутри держит долгий `fetch()` в транзакции `withTenantCtx`, проверяет `403` ПОСЛЕ парсинга подписей или зовёт `withSuperuserBypass` прямо в роуте.",
			canonical: "Использует `defineTenantQuery` / `defineTenantMutation` / `defineStreamRoute` с точным `PERMISSIONS.*` enum, короткими `runReadTx`/`runWriteTx` вокруг I/O и передаёт явный `tx` до каждого хелпера.",
		},
		remediationSteps: [
			"1. Переведи сырые маршруты и `withTenantCtx` на 5 канонических фабрик (`apps/api/src/routes/routeFactories.ts`).",
			"2. Проверь `permission` — только существующий ключ из `PERMISSIONS` (`permissionMatrix.ts`); `public` допустим только в `definePublicRoute` / `defineWebhookRoute` с явной аутентификацией/подписью.",
			"3. Убедись, что проверка `404` и `403 RBAC` идёт СТРОГО ДО криптографии PKCS#7/парсинга вложений, а сетевой I/O/LLM/файлы — строго ВНЕ PG TX.",
			"4. Вынеси поиск тенанта по токену без ПДн в `publicTokenResolver.ts`; не плоди `withSuperuserBypass` в рабочих роутах и сервисах.",
			"5. Прогони: `npm run check:route-factories && npm run check:superuser-bypass && npm run check:backend-rot`.",
		],
	},

	OPENAPI_CONTRACT_DRIFT: {
		title: "OPENAPI 3.1 & TYPED SDK CONTRACT DRIFT (МАНДАТ 8bf / W01 / 05C)",
		summary: "Спецификация `apps/api/openapi.generated.json` или клиент `packages/shared/src/apiClient/generatedClient.ts` устарели относительно роутов Fastify либо содержат предупреждения схемы.",
		firstErrorRule:
			"Ты изменил, добавил или удалил серверные маршруты/Zod-схемы — но оставил старый `openapi.generated.json` и `generatedClient.ts`! Фронт и внешние интеграции теперь видят фантомные или битые контракты.",
		clinicalDanger:
			"Рассинхронизированный OpenAPI ломает сгенерированный клиент `@dental/shared`, BI/n8n коннекторы и статический аудит замкнутости роутов.",
		rottenPatchWarning:
			"Запрещено править `openapi.generated.json` или `generatedClient.ts` руками и запрещено сдавать правки роутов с красным `openapi:generate -- --check`!",
		contrast: {
			rotten: "Удалил/поправил роут в `apps/api/src/routes/`, а OpenAPI/SDK оставил со вчерашними эндпоинтами и сломал `openapi:check`.",
			canonical: "После финальной правки роутов прогнал `npm run openapi:generate`, убедился в 0 warnings и пересобрал `@dental/shared`.",
		},
		remediationSteps: [
			"1. Если были предупреждения валидации OpenAPI — исправь неоднозначный путь/метод/Zod-схему в исходном роуте (никаких ручных правок `.json`).",
			"2. Пересобери артефакты командой: `npm run openapi:generate`.",
			"3. Перепроверь: `node scripts/generate-openapi.mjs --check` и `npm run build -w @dental/shared` -> строго Exit Code 0.",
			"4. Проверь следом маршруты: `node scripts/check-route-callers.mjs --live`.",
		],
	},

	BUNDLE_AND_SCRIPTS_BUDGET: {
		title: "4GB HOST PERFORMANCE, BUNDLE & SCRIPTS HYGIENE BUDGET (МАНДАТ 8wx / H-2 / H-18)",
		summary: "Раздут стартовый JS-бандл веба (> 250 КБ gz / тяжёлые библиотеки в entry) ИЛИ папка `scripts/` замусорена одноразовыми скриптами сверх лимита.",
		clinicalDanger:
			"Клинические компьютеры с 4 ГБ ОЗУ и старым HDD виснут по 15 секунд на экране входа, если в стартовый чанк утекли `recharts`, `@cornerstonejs`, `three` или `pdfjs`! А свалка одноразовых `probe_*`/`fix_*`/`capture_*` в `scripts/` превращает репозиторий в помойку.",
		rottenPatchWarning:
			"ЗАПРЕЩЕНО поднимать `MAX_INITIAL_ENTRY_GZIP_BYTES` или `MAX_SCRIPTS_CEILING` ради зелёного прогона! Запрещено тащить тяжёлые студии в `App.tsx` без ленивого `import()`.",
		contrast: {
			rotten: "Импортировал `recharts`/`cornerstone`/`three` в стартовый экран или сложил временный скрипт `scripts/fix_tmp.mjs` в репозиторий.",
			canonical: "Вынес тяжёлые визуализации за динамический `import()` / отдельный чанк, а одноразовые скрипты держит строго в `scratch/`.",
		},
		remediationSteps: [
			"1. Для bundle-budget: найди статический import тяжёлой библиотеки из стартового графа и переведи на ленивую загрузку по открытию студии.",
			"2. Для scripts-budget: перенеси временные скрипты в `scratch/` (или интегрируй пресет в `scripts/visual-harness.mjs` + `visual-presets.json`), а удалённые ссылки вычисти из `package.json`/workflows.",
			"3. Проверь: `npm run check:bundle-budget -- --skip-build` / `npm run check:scripts-budget` -> Exit Code 0.",
		],
	},

	TEST_SAFETY_AND_HOST_LIMITS: {
		title: "TEST MEMORY CEILING & HOST ANTI-HANG GUARD (МАНДАТ 8wx / 4GB HOST)",
		summary: "Тест создаёт рекурсивный самописный DOM (`setupMockDom`/`createMockElement`/`createRoot` без изоляции) или запускается без `--max-old-space-size` и `--test-timeout`.",
		clinicalDanger:
			"Бесконечный обход дерева Fiber в самописном DOM-моке или тест без таймаута подвешивают Node-раннер, съедают все 4 ГБ ОЗУ хоста и валят соседние процессы в рое.",
		rottenPatchWarning:
			"ЗАПРЕЩЕНО бездумное расширение `TEST_SAFETY_ALLOWLIST` и запрещены `--test-timeout=0`! Используй чистую бизнес-логику или `renderToStaticMarkup` из `react-dom/server`.",
		remediationSteps: [
			"1. Удали `setupMockDom` / `createMockElement` / `createRoot` из теста; проверяй логику напрямую или через `renderToStaticMarkup`.",
			"2. Убедись, что любой CLI-скрипт `node --test` в `package.json` имеет `--max-old-space-size=...` и `--test-timeout=10000`.",
			"3. Запусти повторно: `npm run check:test-safety` -> Exit Code 0.",
		],
	},

	SECURITY_AND_MED_REDLINES: {
		title: "MED-DEVICE RZN REDLINES & MODEL LICENSE PURITY GUARD (MINE-10 / MINE-11)",
		summary: "В радиологическом/маркетинговом коде пролезли запрещённые СППВР-формулировки без РУ РЗН ЛИБО найдены неразрешённые/битые ML-модели (AGPL/неизвестный `.onnx`/`.bin`).",
		clinicalDanger:
			"Заявления вроде «Клиническое заключение ИИ», «ИИ-диагностика» или «требует синус-лифтинга» переводят ПО под уголовно-регуляторный риск незарегистрированного медизделия (ч. 1 ст. 38 323-ФЗ). А левые веса без Apache-2.0/MIT/BSD-3-Clause ломают чистоту поставки.",
		rottenPatchWarning:
			"НЕ переименовывай поля синонимами ради обхода регулярки и НЕ тащи веса `.onnx`/`.gguf`/`.bin` мимо `MODEL_LICENSE_MANIFEST.json`!",
		remediationSteps: [
			"1. Замени диагностические формулировки в рентгене/КЛКТ на нейтральное описание области (`visualRegionNote`, «Наблюдение по снимку — требует оценки врача»).",
			"2. Убери фантомные эталоны (`EDENTULOUS_REFERENCE_PROFILES`) и хирургические прескрипторы (`sinusLiftRecommendation`).",
			"3. Все бинарные модели вне разрешённых Apache-2.0/MIT/BSD-3-Clause удали (`git rm`) или задекларируй в `MODEL_LICENSE_MANIFEST.json` с точным SHA-256.",
			"4. Проверь: `npm run check:med-device-redlines && npm run check:model-licenses`.",
		],
	},

	I18N_PARITY: {
		title: "I18N DICTIONARIES PARITY, ICU & CLEAN CLINICAL COPY GUARD (МАНДАТ 8x / 8zg / INTL)",
		summary: "Нарушен паритет ключей/плейсхолдеров ICU между локалями (`ru-RU` и остальными) либо в словари попал ведомственный/дев-жаргон.",
		clinicalDanger:
			"Если в `kk-KZ`/`uz-Latn-UZ`/`en-US`/`de-DE`/`ar-AE` пропущен ключ или сломан `{count}` plural ICU-шаблон, экран врача или пациента падает с исключением форматирования или показывает сырые технические ключи вроде `billing.invoice.status`.",
		rottenPatchWarning:
			"НЕ удаляй проблемную локаль и НЕ глуши падение fallback-ключом вместо перевода! Держи 100% паритет ключей и `{placeholders}` во всех обязательных локалях.",
		remediationSteps: [
			"1. Открой указанные в отчёте файлы словарей `apps/web/src/i18n/dictionaries/`.",
			"2. Синхронизируй недостающие/лишние ключи относительно `ru-RU` и проверь точное совпадение всех ICU `{variables}` и plural форм.",
			"3. Убери дев-жаргон и ведомственные коды (`043/у`, `54-ФЗ`, `UUID`, `indexeddb`) — оставь чистый клинический язык.",
			"4. Прогони: `npm run check:i18n` -> Exit Code 0.",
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

	BUTTON_STYLES: {
		title: "CANONICAL BUTTON & CONTROL PURITY GATE (МАНДАТ 8am / 8e)",
		summary: "Нарушена иерархия кнопок (кислотный #2dd4bf, bg-[var(--teal)], градиенты, забор Primary CTA в <tr>, сырой <button>, uppercase или дубль [X] + «Закрыть»).",
		clinicalDanger:
			"Когда на экране 5 залитых бирюзовых кнопок или кислотный #2dd4bf с чёрным шрифтом в тёмном кабинете, глаза врача устают за смену, он промахивается мимо главного CTA, а в перчатках на 390x844 не попадает в мелкие кнопки <44px.",
		rottenPatchWarning:
			"НЕ ПЫТАЙСЯ OBХОДИТЬ ГЕЙТ: не выноси стиль в inline `style={{ background: '#2dd4bf' }}`, не прячь `<button>` за локальную обёртку `const Btn = () => <button />`, не клей `data-fullscreen-backdrop=\"true\"` на `role=\"dialog\"` и не вешай `pointer-events-none` / `disabled` на Primary CTA!",
		remediationSteps: [
			"1. Главный CTA экрана/модалки: строго 1 `<DenteButton variant=\"primary\">` (`bg-[var(--primary)] text-white`, `h-9` ПК / `h-11` mobile).",
			"2. В строках таблиц `<tr>` и карточках: только Secondary/Ghost (`var(--paper)` + `border-[var(--line)]`).",
			"3. Закрытие модалки: 1 `[X]` в шапке (без дубля кнопки «Закрыть»).",
			"4. Проверь повторно: `npm run check:buttons && npm run check:ui-purity -- --ratchet --no-tighten`.",
		],
	},

	CSS_TOKENS: {
		title: "CSS TOKENS & 6-LAYER CASCADE DAG GATE (МАНДАТ 8bh / 8ak)",
		summary: "Обнаружен `!important`, неслойная утилита `.flex-1`/`.hidden`, неопределённый CSS-токен или глобальный `@media (pointer: coarse)`.",
		clinicalDanger:
			"`!important` и неслойные утилиты вне `@layer` перебивают Tailwind `sm:flex-none` / `md:hidden`, режут кнопки и ломают контраст Dark/Light Mode на сенсорных ПК-моноблоках >=1024px.",
		rottenPatchWarning:
			"ЗАПРЕЩЕНО заливать конфликт специфичности `!important`, `z-[9999]` или глобальным `@media (pointer: coarse)` (44px тач-таргеты — строго внутри `max-width: 768px` или `html.mobile-touch-shell`).",
		remediationSteps: [
			"1. Открой `[ФАЙЛ:СТРОКА]` и найди конфликтующее правило.",
			"2. Перенеси стиль в правильный `@layer` внутри 6-слойного DAG `styles/index.css` и используй семантические `--paper`, `--ink`, `--line`, `--primary`.",
			"3. Проверь повторно: `npm run check:css-tokens`.",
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
		title: "REGRESSION & DOMAIN UNIT TESTS SUITE (МАНДАТ 8af / 8bk / ЧАСТЬ 17)",
		summary: "Упали доменные тесты! Бизнес-логика, HTTP-контракт или UI-компонент сломались и не проходят проверку.",
		firstErrorRule:
			"СТОП! НЕ ПЕРЕПИСЫВАЙ АССЕРТ ПОД ОШИБКУ И НЕ СТАВЬ `.skip()`! Сначала докажи по коду по правилу «5 Причин Насквозь»: сломан реальный код (БД/роут/сервис/UI) или тест устарел после законного рефакторинга.",
		clinicalDanger:
			"Тесты защищают кассовый расчёт копеек, ЗП врачей, дозировки, права ролей, права доступа тенантов и формулу Wheeler. " +
			"Если тест красный — в бою у врача сломается реальный сценарий. Подгонка теста вместо починки кода — это замазанная мина замедленного действия.",
		rottenPatchWarning:
			"ТОТАЛЬНЫЙ БАН НА ПОДЛОГ ТЕСТОВ: запрещено удалять/ослаблять assert, вешать `it.skip()`/`.only()`, мокать сам тестируемый модуль (`vi.mock SUT`), прятать падение в `if (!x) return` или глушить исключения в `try/catch`!",
		contrast: {
			rotten: "Видит красный тест — меняет `expected` под сломанный `actual`, ставит `it.skip()` или подсовывает заглушку, лишь бы раннер позеленел.",
			canonical: "Открывает упавший тест И целевой файл `1..EOF`, находит расхождение по всей цепочке (Schema/RLS -> Service -> Route -> *Api.ts -> UI), чинит корень и усиливает тест граничным/отказным кейсом.",
		},
		remediationSteps: [
			"1. Прочитай точный stack-trace и разницу actual vs expected (не гадай — посмотри самую первую ошибку!).",
			"2. Открой целевой тест и боевой модуль через read_file `1..EOF` (Закон №0) и проверь цепочку вызовов (`trace_path` / `batch_search`).",
			"3. Устрани корневую причину в боевом коде (или обнови тест ТОЛЬКО если контракт намеренно изменён и согласован по цепочке до UI).",
			"4. Проверь мутационным вопросом: упадёт ли тест, если в боевом коде инвертировать условие (`<` -> `<=`)? При необходимости добавь негативный кейс (`403`/`409`/`422`).",
			"5. Перезапусти точечно тест и следом полную проверку до чистого Exit Code 0.",
		],
	},

	FAKE_OR_WEAK_TESTS: {
		title: "HONEST TESTS, 6Г MUTATION DEFENSE & ANTI-FAKE-TEST GATE (ЧАСТЬ 6Г / МАНДАТ 8bk)",
		summary: "Пойман фейковый или ленивый тест: source-grep без запуска кода, phantom-no-sut, weak-only, early-return-guard, `.skip()`, self-mock или замер строк файла.",
		firstErrorRule:
			"ХВАТИТ ГНАТЬ «ЗЕЛЁНЫЙ ВОЗДУХ»! Тест, который грепает текст исходника через `readFileSync().includes()` или молча делает `if (!res.ok) return;`, НЕ ПРОВЕРЯЕТ НИЧЕГО — при реальной поломке в бою он всё равно будет зелёным!",
		clinicalDanger:
			"Фейковый тест хуже отсутствующего: команда уверена, что касса, права доступа, FORCE RLS и приём врача защищены, пока реальный код падает у живого пациента на приёме.",
		rottenPatchWarning:
			"ТОТАЛЬНЫЙ БАН НА ТЕСТОВУЮ ХАЛТУРУ: запрещены `fs.readFileSync().includes()` вместо импорта модуля, `typeof fn === 'function'` без вызова, тихий `if (...) return` без `assert`, `assert` внутри `try/catch`, `.skip()`/`.only()` и копипаста формул внутри `.test.ts`!",
		contrast: {
			rotten: "Копирует формулу расчёта внутрь *.test.ts, проверяет `lines.length`, грепает исходник строкой, прячет `assert` в `try/catch` или сливается через `if (!ready) return;`.",
			canonical: "Импортирует реальную функцию/роут/компонент (SUT), гоняет happy-path + границы + отказы (`401`/`403`/`409`/`422`/PG `42501`) и падает при малейшей поломке боевого кода.",
		},
		remediationSteps: [
			"1. Удали в указанном файле `test-phantom-no-sut` / `test-source-grep` / `test-weak-only` / `test-early-return-guard` / `.skip()`.",
			"2. Импортируй и вызови настоящий боевой модуль/роут/компонент с конкретными входами и строгими проверками (`assert.deepEqual` / `assert.rejects` / `renderToStaticMarkup`).",
			"3. Проверь мутационным допросом (`node scratch/mutate.mjs` или мысленно): если в боевом коде сломать `if` или знак — тест ОБЯЗАН упасть красным!",
			"4. Прогони: `node scripts/quality-ratchet.mjs --no-tighten` и `npm run check:diff`.",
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
		pattern: /ПЕРЕБИТЫЙ ПРОВОД|маршрут[^.\n]*сирот|ANTI_ORPHAN_ROUTE|ANTI_BROKEN_CLIENT|KNOWN_DEAD_ROUTES|KNOWN_MISSING|KNOWN_METHOD_MISMATCH|MAX_MULTIPLE_IMPLEMENTATIONS|routeTopologyAndLiveCallers|webCallsExistingRoutes|routeRegistrationCoverage|дублирующиеся регистрации маршрутов|check-route-callers/i,
		commandHint: "node scripts/check-route-callers.mjs --live && node --import tsx --test apps/api/src/tests/routeRegistrationCoverage.test.ts apps/api/src/tests/webCallsExistingRoutes.test.ts",
	},
	{
		gateKey: "OPENAPI_CONTRACT_DRIFT",
		pattern: /OpenAPI or SDK artifacts are out of date|OpenAPI 3\.1 validation failed|generate-openapi|openapi:generate/i,
		commandHint: "npm run openapi:generate && npm run build -w @dental/shared",
	},
	{
		gateKey: "FETCH_AND_IO_BOUNDARIES",
		pattern: /check-fetch-response|Ответ fetch не проверен|не распаковывает DTO-конверт|unwrapApiEnvelope|parseJsonEnvelope/i,
		commandHint: "npm run check:fetch-response",
	},
	{
		gateKey: "ROUTE_FACTORIES_AND_RLS",
		pattern: /check-route-factories|check-superuser-bypass|tenantTxSelfManaged|rawHttpRoutes|publicInTenantFactories|withTenantCtx|withSuperuserBypass|b7bClearedViolations/i,
		commandHint: "npm run check:route-factories && npm run check:superuser-bypass",
	},
	{
		gateKey: "FAKE_OR_WEAK_TESTS",
		pattern: /test-phantom-no-sut|test-source-grep|test-weak-only|test-tautology|test-no-assertion|test-swallowed-assertion|test-self-mock|test-skipped|test-only-left|test-size-assertion|test-early-return-guard|test-unsafe-double-cast|ANTI_GOODHART_AST/i,
		commandHint: "node scripts/quality-ratchet.mjs --list test-source-grep && node scripts/quality-ratchet.mjs --no-tighten",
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
		gateKey: "BUNDLE_AND_SCRIPTS_BUDGET",
		pattern: /check:bundle-budget|MAX_INITIAL_ENTRY_GZIP_BYTES|FORBIDDEN dependencies in initial entry|check:scripts-budget|MAX_SCRIPTS_CEILING|disposableUnreferenced/i,
		commandHint: "npm run check:bundle-budget -- --skip-build && npm run check:scripts-budget",
	},
	{
		gateKey: "TEST_SAFETY_AND_HOST_LIMITS",
		pattern: /check:test-safety|setupMockDom|createMockElement|createRoot in Node|test-timeout=0|--max-old-space-size/i,
		commandHint: "npm run check:test-safety",
	},
	{
		gateKey: "SECURITY_AND_MED_REDLINES",
		pattern: /check:med-device-redlines|redline-|sinusLiftRecommendation|EDENTULOUS_REFERENCE_PROFILES|check:model-licenses|UNREGISTERED_MODEL_ARTIFACT|MANIFEST_SHA256_MISMATCH|MODEL_LICENSE_MANIFEST/i,
		commandHint: "npm run check:med-device-redlines && npm run check:model-licenses",
	},
	{
		gateKey: "I18N_PARITY",
		pattern: /check:i18n|ORPHAN_TRANSLATION_KEY|MISSING_TRANSLATION_KEY|ICU_PLACEHOLDER|Ошибка ICU-шаблона/i,
		commandHint: "npm run check:i18n",
	},
	{
		gateKey: "UI_XRAY_LAYOUT",
		pattern: /check-ui-xray|MODAL_FOOTER_CLIPPED|SPATIAL_ZONING|WORK_SURFACE_SQUEEZED|HEADER_STACK_OVERFLOW|overflow-x|elementFromPoint|BottomSheet|44x44/i,
		commandHint: "npm run check:ui-xray",
	},
	{
		gateKey: "CSS_TOKENS",
		pattern: /ANTI_BLIND_IMPORTANT_CSS|check:css-tokens|css-tokens|unlayered_css_utility|CSS DAG/i,
		commandHint: "npm run check:css-tokens",
	},
	{
		gateKey: "BUTTON_STYLES",
		pattern: /ANTI_BLIND_SOLID_VAR_TEAL_BTN|ANTI_BLIND_CIRCUS_COLORS|ANTI_BLIND_UPPERCASE|ANTI_BLIND_WINDOW_DIALOG|ANTI_BLIND_HARD_RELOAD|check:buttons/i,
		commandHint: "npm run check:buttons && npm run check:ui-purity -- --ratchet --no-tighten",
	},
	{
		gateKey: "DIFF_SAFETY",
		pattern: /ANTI_BLIND_SPREAD_RECORD_LAUNDER|ANTI_BLIND_OBJECT_ASSIGN_LAUNDER|ANTI_BLIND_CAST_HELPER|ANTI_BLIND_CATCH_VOID|ANTI_BLIND_CATCH_FAKE_OK|ANTI_BLIND_MONEY_NAN_ZERO_FALLBACK|ANTI_BLIND_UTC_SLICE_DATE|ANTI_BLIND_LOCAL_CURRENT_YEAR|ANTI_BLIND_FAKE_PROGRESS_FLOOR|ANTI_BLIND_PRINT_SCISSORS_EMOJI|ANTI_BLIND_FAKE_CLINIC_ADDRESS|ANTI_BLIND_UNSAFE_CLIPBOARD|ANTI_BLIND_FAKE_FULLSCREEN_DIALOG|ANTI_BLIND_RANDOM_UUID_FALLBACK/i,
		commandHint: "npm run check:diff",
	},
	{
		gateKey: "UI_COPY_AND_BUTTON_PURITY",
		pattern: /check-ui-purity|ANTI_BLIND_SOLID_VAR_TEAL|ANTI_BLIND_BLUE_DARK_CARD|ANTI_BLIND_DEV_JARGON|ANTI_BLIND_GLOBAL_POINTER_COARSE|bg-\[var\(--teal\)\]|#2dd4bf|slate-800|043\/у|804н|ФФД\s*1\.2/i,
		commandHint: "npm run check:ui-purity && npm run check:buttons",
	},
	{
		gateKey: "TYPESCRIPT_COMPILER",
		pattern: /error TS\d+|exactOptionalPropertyTypes|typecheck failed|TS23\d\d|TS70\d\d/i,
		commandHint: "npm run typecheck",
	},
	{
		gateKey: "TYPE_RATCHET",
		pattern: /QUALITY RATCHET|explicit-any|double-cast|non-null-assertion|empty-catch|silent-catch|swallowed-promise|record-cast|type-assertion|ts-suppression|linter-suppression|ANTI_BLIND_EXPLICIT_ANY|ANTI_BLIND_DOUBLE_CAST|ANTI_BLIND_NON_NULL|ANTI_BLIND_EMPTY_CATCH/i,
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
