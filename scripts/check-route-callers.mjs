/**
 * Маршрут без вызывающего и маршрут с пятью вызывающими.
 *
 * ЗАЧЕМ. Два дефекта этого дерева, каждый из которых пришлось находить ГЛАЗАМИ,
 * потому что поймать их было нечем:
 *
 *  1. `DELETE /api/settings/chairs/:chairId` был живым маршрутом сервера, а в
 *     интерфейсе его не звал НИКТО: функция `deleteChair` существовала в
 *     useAppLogic и не имела ни одного вызова, кнопки не было. Разбор лежит в
 *     `apps/web/src/components/settings/SettingsClinicTab.tsx:880`. Починено — и
 *     ровно поэтому этот гейт НЕ может опереться на него как на живой пример.
 *  2. `POST /api/settings/staff` оброс ТРЕМЯ отдельными реализациями вызова
 *     (`useAppLogic.tsx:7482`, `useAppLogic.tsx:7551`,
 *     `components/settings/SettingsStaffTab.tsx:97`), а
 *     `PUT /api/settings/staff/:staffId` — ДВУМЯ (`useAppLogic.tsx:7506`,
 *     `SettingsStaffTab.tsx:180`). Три реализации одного запроса — это три места,
 *     где надо не забыть заголовок, три разных тела и три разных разбора отказа.
 *
 * ПОЧЕМУ ЭТОГО НЕ ЛОВИТ НИЧТО ИЗ СУЩЕСТВУЮЩЕГО. Ни один из этих случаев не
 * ошибка типов: обе стороны компилируются, `npm run typecheck` зелёный по
 * построению — он не знает, что строка «/api/settings/staff» кого-то адресует.
 * Соседний гейт `apps/api/src/tests/webCallsExistingRoutes.test.ts` проверяет
 * ОБРАТНОЕ направление — «интерфейс зовёт адрес, которого на сервере нет» (404),
 * с двумя списками долга и храповиком. Направление «маршрут есть, а звать его
 * некому» и «маршрут один, а реализаций вызова три» там не проверяется ничем, и
 * в этом нет упрёка: это другой вопрос к тем же двум наборам данных.
 *
 * ПОЧЕМУ ГЕЙТ ПОКА ТОЛЬКО ПЕЧАТАЕТ (код возврата 0). Первый прогон находок даёт
 * много, и часть из них — законная (вебхуки, портал пациента, публичный виджет:
 * их клиента в этом репозитории нет вовсе). Сделать `lint` красным для всей
 * команды — решение владельца гейтов, а не автора скрипта. Красный порог ставится
 * одной строкой, когда список разобран: см. ЧТО СТАВИТЬ КРАСНЫМ в конце файла.
 *
 * Код возврата 2 оставлен и используется: он означает, что сломан САМ разбор.
 * Проверка, которая ничего не находит, опаснее отсутствующей — она даёт
 * спокойствие, ничего не охраняя.
 *
 * Только чтение. Ни сборки, ни базы, ни сети (кроме необязательного `--live`).
 *
 * Запуск:  node scripts/check-route-callers.mjs [--live] [--all]
 *   --live  дополнительно сверить статический разбор с таблицей маршрутов ЖИВОГО
 *           Fastify (`scripts/lib/api-route-census.mjs`). Требует свежего
 *           `apps/api/dist`; без него шаг пропускается с объяснением, а не молча.
 *   --all   печатать находки целиком, без сокращения длинных списков.
 */

import {
	buildTopology,
	callSitesOf,
	classifySurface,
	clientUsageIn,
	collectClientUsage,
	collectServerRoutes,
	matchPrecision,
	normalizeRoutePath,
	pathsMatch,
	routeRegistrationsIn,
	surfaceInternal,
} from "./lib/route-topology.mjs";

const printAll = process.argv.includes("--all");
const withLiveCensus = process.argv.includes("--live");

function fail(message, ...details) {
	console.error(`САМОПРОВЕРКА НЕ ПРОШЛА: ${message}`);
	for (const line of details) console.error(`    ${line}`);
	process.exit(2);
}

/*
 * ═══ САМОПРОВЕРКА РАЗБОРА ═════════════════════════════════════════════════════
 *
 * Всё ниже гоняет ТОТ ЖЕ код, что и дерево, на образцах, снятых с живых файлов.
 * Каждый образец здесь стоит не «для полноты», а потому что ровно на нём один из
 * существующих разборов этого репозитория измеренно ослеп.
 */
{
	// ── Сервер: форма регистрации ───────────────────────────────────────────────
	const serverFixture = [
		// Получатель НЕ `app`. Два ЖИВЫХ маршрута дерева зарегистрированы так, и
		// оба закрытых списка получателей в репозитории их не видят:
		// routes/websocket.ts:96 и routes/whatsapp.ts:334.
		'	wsApp.get("/api/ws/schedule", { websocket: true }, handler);',
		"	await app.register(async (webhookScope) => {",
		'		webhookScope.post("/api/whatsapp/webhook", async (request, reply) => {});',
		"	});",
		// Дженерик с вложенным «>»: на нём обрывался класс [^>] и девять живых
		// адресов исчезали из набора.
		'	app.get<{ Querystring: Record<string, unknown> }>("/api/telegram/outbox", handler);',
		// Литерал регулярного выражения с кавычкой внутри — imaging.ts:1084. На нём
		// разъезжался посимвольный лексер, после чего заголовок Accept ниже открывал
		// мнимый комментарий на 155 тысяч символов.
		'	if (!/[;"\\n]/.test(value)) return value;',
		'	const headers = { Accept: "application/dicom+json, application/json;q=0.9, */*;q=0.1" };',
		// Три подделки, которые маршрутом считаться не должны.
		'	// app.get("/api/never/registered", handler);',
		"	/*",
		'	 * app.get("/api/never/registered/inside-block", handler);',
		"	 */",
		'	const documented = "app.get(\\"/api/never/registered/inside-string\\", handler)";',
		// Обращение к словарю по ключу, похожему на путь: один аргумент, не маршрут.
		'	const cached = routeCache.get("/api/never/registered/in-map");',
		'	const linked = patientLinks.get("/api/never/registered/in-links");',
		// Путь в переменной: утверждать нечего, и выдуманный маршрут «ROUTE_PATH»
		// в наборе хуже отсутствующего.
		"	app.get(ROUTE_PATH, handler);",
	].join("\n");

	const seen = routeRegistrationsIn("fixture.ts", serverFixture).map(
		(entry) => `${entry.method} ${entry.declaredPath}`,
	);
	const expected = [
		"GET /api/ws/schedule",
		"POST /api/whatsapp/webhook",
		"GET /api/telegram/outbox",
	];
	if (JSON.stringify(seen) !== JSON.stringify(expected)) {
		fail(
			"разбор регистраций разошёлся с образцом.",
			`ожидалось: ${JSON.stringify(expected)}`,
			`получено:  ${JSON.stringify(seen)}`,
			"Лишняя строка «never/registered» означает, что комментарий, строка или обращение к словарю",
			"снова считаются маршрутом — гейт объявит мёртвым адрес, которого на сервере нет вообще.",
			"Пропавшая строка означает обратное: потеряна живая регистрация, и гейт отправит человека",
			"удалять работающий код. Второе дороже: /api/ws/schedule и /api/whatsapp/webhook живые.",
		);
	}

	// ── Сведение адресов ────────────────────────────────────────────────────────
	// Слепые пятна, за которые соседний гейт заплатил четырьмя пропущенными
	// вызовами (scripts/check-guarded-route-headers.mjs, блок blindSpots).
	const mustMatch = [
		[
			"/api/communications/outbox/:param/cancel",
			"/api/communications/outbox/:param/:param",
		],
		["/api/settings/staff/:param", "/api/settings/staff/:param"],
		[
			"/api/communications/outbox",
			normalizeRoutePath("/api/communications/outbox${query}"),
		],
	];
	for (const [routePath, callPath] of mustMatch) {
		if (!pathsMatch(routePath, callPath)) {
			fail(
				`«${callPath}» не сведён с «${routePath}» — вызывающий потерян, маршрут выглядел бы мёртвым.`,
			);
		}
	}
	if (
		pathsMatch("/api/patients/duplicates", "/api/patients/:param/duplicates")
	) {
		fail(
			"адреса с разным числом сегментов сведены — вызовы приписываются чужим маршрутам.",
		);
	}
	if (pathsMatch("/api/settings/staff", "/api/settings/chairs")) {
		fail("разные адреса сведены — весь отчёт был бы случайным.");
	}

	// ── Ничья сведения, ИЗМЕРЕННАЯ на дереве ───────────────────────────────────
	// Упоминание `/api/settings/staff/:param` сводится и с одноимённым маршрутом, и
	// с литеральным `/api/settings/staff/commissions`. На подсчёте одних совпадений
	// оценки выходили равными, упоминание приписывалось обоим, и
	// `GET /api/settings/staff/commissions` выглядел вызываемым, хотя его не зовёт
	// никто. Ничья в пользу неверного кандидата ПРЯЧЕТ находку.
	const exactScore = matchPrecision(
		"/api/settings/staff/:param",
		"/api/settings/staff/:param",
	);
	const bridgedScore = matchPrecision(
		"/api/settings/staff/commissions",
		"/api/settings/staff/:param",
	);
	if (!(exactScore > bridgedScore)) {
		fail(
			"сведение через подстановку оценено не хуже точного — упоминание приписывается лишним маршрутам,",
			`точное=${exactScore}, через подстановку=${bridgedScore}`,
			"и живая находка «GET /api/settings/staff/commissions никем не зовётся» из отчёта исчезает.",
		);
	}

	// ── Адрес внутри литерала, а не с его начала ────────────────────────────────
	// Четыре вызывающих /api/ws/schedule написаны как "ws://host:4100/api/ws/..."
	// и `${protocol}//${host}/api/ws/schedule`. Разбор, требующий /api/ в начале
	// литерала, объявит работающий эндпоинт живых обновлений мёртвым.
	if (
		normalizeRoutePath(
			"ws://localhost:4100/api/ws/schedule".slice("ws://localhost:4100".length),
		) !== "/api/ws/schedule"
	) {
		fail("нормализация испортила адрес живых обновлений.");
	}

	// ── Свод: мёртвый маршрут находится, живой — нет ────────────────────────────
	// Оба класса на выдуманных данных, потому что настоящий пример первого класса
	// (deleteChair) уже починен, а гейт обязан продолжать его ловить.
	const probeRoutes = [
		{
			method: "DELETE",
			path: "/api/самопроверка/кресла/:param",
			where: "fixture.ts:1",
			file: "fixture.ts",
			prefix: "",
			receiver: "app",
			declaredPath: "",
		},
		{
			method: "POST",
			path: "/api/самопроверка/сотрудники",
			where: "fixture.ts:2",
			file: "fixture.ts",
			prefix: "",
			receiver: "app",
			declaredPath: "",
		},
		{
			method: "GET",
			path: "/api/самопроверка/выгрузка/:param",
			where: "fixture.ts:3",
			file: "fixture.ts",
			prefix: "",
			receiver: "app",
			declaredPath: "",
		},
	];
	const probeCalls = [
		{
			file: "A.tsx",
			line: 10,
			fromTest: false,
			method: "POST",
			path: "/api/самопроверка/сотрудники",
			raw: "",
		},
		{
			file: "A.tsx",
			line: 90,
			fromTest: false,
			method: "POST",
			path: "/api/самопроверка/сотрудники",
			raw: "",
		},
		{
			file: "B.tsx",
			line: 20,
			fromTest: false,
			method: "POST",
			path: "/api/самопроверка/сотрудники",
			raw: "",
		},
		// Вызов ИЗ ТЕСТА не делает маршрут живым: пользователя у него по-прежнему нет.
		{
			file: "x.test.ts",
			line: 5,
			fromTest: true,
			method: "DELETE",
			path: "/api/самопроверка/кресла/:param",
			raw: "",
		},
	];
	const probeReferences = [
		// Ссылка на выгрузку — настоящий пользователь маршрута, хотя это не fetch.
		{
			file: "C.tsx",
			line: 7,
			fromTest: false,
			path: "/api/самопроверка/выгрузка/:param",
		},
	];
	const probe = buildTopology({
		routes: probeRoutes,
		calls: probeCalls,
		references: probeReferences,
	});
	const probeByKey = new Map(probe.map((entry) => [entry.key, entry]));
	const dead = probeByKey.get("DELETE /api/самопроверка/кресла/:param");
	const duplicated = probeByKey.get("POST /api/самопроверка/сотрудники");
	const viaHref = probeByKey.get("GET /api/самопроверка/выгрузка/:param");
	if (!dead || dead.callers.length !== 0) {
		fail(
			"маршрут без вызывающих получил вызывающего — класс «deleteChair» больше не ловится.",
		);
	}
	if (dead.referrers.length !== 0) {
		fail(
			"вызов из теста посчитан пользователем маршрута — мёртвый маршрут выглядел бы живым.",
		);
	}
	if (!duplicated || duplicated.callers.length !== 3) {
		fail(
			`маршрут с тремя реализациями показал ${duplicated?.callers.length ?? "нет данных"} — класс «POST /api/settings/staff» больше не ловится.`,
		);
	}
	if (!viaHref || viaHref.referrers.length !== 1) {
		fail(
			"ссылка <a href> не признана пользователем маршрута — гейт потребует удалить работающую выгрузку.",
		);
	}

	// ── Обращение через общий помощник запросов ─────────────────────────────────
	// Так сегодня написан SettingsStaffTab: адрес уходит свойством `url:` в
	// requestStaffMutation, а `fetch` внутри помощника получает переменную. Третья
	// реализация `POST /api/settings/staff` видна ТОЛЬКО так, и если счёт вести по
	// одному `fetch`, гейт покажет 2 вместо 3 — то есть не увидит того самого
	// случая, ради которого написан.
	const viaHelper = buildTopology({
		routes: [probeRoutes[1]],
		calls: probeCalls.filter((call) => call.file !== "B.tsx" && !call.fromTest),
		references: [
			{
				file: "SettingsStaffTab.tsx",
				line: 117,
				fromTest: false,
				path: "/api/самопроверка/сотрудники",
			},
		],
	})[0];
	const helperSites = callSitesOf(viaHelper);
	if (helperSites.length !== 3) {
		fail(
			`обращений к маршруту сосчитано ${helperSites.length}, а их 3 (два fetch и один адрес через общий помощник).`,
			"Счёт по одному `fetch` не видит обращений через помощник запросов, а в дереве он уже есть:",
			"apps/web/src/components/settings/staffMutationRequest.ts зовут два экрана настроек.",
		);
	}
	if (helperSites.filter((site) => site.via === "fetch").length !== 2) {
		fail("обращения через помощник и напрямую перестали различаться в отчёте.");
	}

	// ── Один вызов не должен считаться двумя ───────────────────────────────────
	// Измерено на дереве: у PUT /api/settings/staff/:param/working-hours выходило
	// две «реализации» — сам `fetch` (useScheduleLogic.ts:472) и его же адрес,
	// перенесённый на следующую строку (:473). Гейт, удваивающий счёт, отправляет
	// искать копию, которой нет, — и на такой гейт перестают смотреть.
	const doubleCountProbe = clientUsageIn(
		"fixture.tsx",
		'const response = await fetch(\n\t`/api/самопроверка/двойной-счёт/${id}`,\n\t{ method: "PUT" },\n);',
	);
	if (doubleCountProbe.calls.length !== 1) {
		fail(
			`разбор нашёл ${doubleCountProbe.calls.length} вызовов вместо одного.`,
		);
	}
	if (doubleCountProbe.references.length !== 0) {
		fail(
			"адрес внутри вызова `fetch` попал ещё и в упоминания — один запрос сосчитан дважды.",
			`упоминаний: ${doubleCountProbe.references.length}`,
		);
	}

	// ── Адрес, собранный из основания в постоянной ──────────────────────────────
	// ИЗМЕРЕНО НА ДЕРЕВЕ: без разворачивания постоянных гейт объявил мёртвыми ВСЕ
	// ПЯТЬ маршрутов лидов, хотя их зовёт store/leadsStore.ts запросами вида
	// `fetch(`${API_URL}/leads`)`. В литерале такого запроса «/api/» нет вообще,
	// поэтому разбор его не видел и выбрасывал молча. Пять живых маршрутов в
	// списке «звать некому» — это отчёт, после которого гейт выключают.
	const baseProbe = clientUsageIn(
		"fixture.ts",
		[
			'const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:4100/api";',
			'const uiPreferencesServerPath = "/api/самопроверка/настройки";',
			"async function load() {",
			"	await fetch(`${API_URL}/самопроверка/лиды`);",
			"	await fetch(uiPreferencesServerPath);",
			"	await fetch(`${externalHost}/самопроверка/чужое`);",
			'	await fetch("https://example.ru/внешний");',
			"}",
		].join("\n"),
	);
	const baseProbePaths = baseProbe.calls.map((call) => call.path).sort();
	if (
		JSON.stringify(baseProbePaths) !==
		JSON.stringify(["/api/самопроверка/лиды", "/api/самопроверка/настройки"])
	) {
		fail(
			"адрес, собранный из основания в постоянной, не развернулся.",
			`получено: ${JSON.stringify(baseProbePaths)}`,
			"Это ровно тот случай, на котором гейт объявил мёртвыми все пять маршрутов лидов.",
		);
	}
	if (baseProbe.unresolved.length !== 1) {
		fail(
			`неразобранных адресов ${baseProbe.unresolved.length}, а должен быть один.`,
			"Запрос с неизвестным основанием обязан попасть в НЕИЗВЕСТНО, а не выброситься молча:",
			"молча выброшенный вызов превращает живой маршрут в мёртвый. Внешняя ссылка, наоборот,",
			"в НЕИЗВЕСТНО попадать не должна — иначе список НЕИЗВЕСТНО перестанут читать.",
		);
	}

	console.log(
		"самопроверка: регистрация на не-`app` найдена, комментарий и словарь маршрутом не считаются,",
	);
	console.log(
		"              мёртвый маршрут найден, три реализации сосчитаны (включая обращение через",
	);
	console.log(
		"              общий помощник), один вызов не сосчитан дважды, вызов из теста не в счёт,",
	);
	console.log(
		"              ссылка href признана пользователем маршрута, сведение через подстановку",
	);
	console.log("              слабее точного");
}

/* ═══ РАЗБОР ДЕРЕВА ══════════════════════════════════════════════════════════ */

const server = collectServerRoutes();
const client = collectClientUsage();
const topology = buildTopology({
	routes: server.routes,
	calls: client.calls,
	references: client.references,
});

/*
 * НИЖНИЕ ГРАНИЦЫ НА САМ РАЗБОР. Одна опечатка в поиске — и гейт станет зелёным на
 * любом дереве, ничего не проверяя. Границы поставлены заведомо ниже замера
 * (маршруты и экраны законно появляются и исчезают), ловится обвал до нуля.
 */
if (server.routes.length < 100) {
	fail(
		`маршрутов сервера собрано ${server.routes.length} — при таком числе гейт объявит мёртвым почти всё.`,
		`просмотрено файлов: ${server.fileCount}`,
	);
}
if (client.calls.filter((call) => !call.fromTest).length < 100) {
	fail(
		`вызовов интерфейса разобрано ${client.calls.filter((call) => !call.fromTest).length} — разбор клиента обвалился.`,
		`просмотрено файлов: ${client.fileCount}`,
	);
}

const productionCalls = client.calls.filter((call) => !call.fromTest);
const unresolvedProduction = client.unresolved.filter(
	(entry) => !entry.fromTest,
);

const withoutCallers = topology.filter(
	(entry) =>
		entry.callers.length === 0 &&
		entry.methodUnknownCallers.length === 0 &&
		entry.referrers.length === 0,
);
const internalWithoutCallers = withoutCallers.filter(
	(entry) => classifySurface(entry.path) === surfaceInternal,
);
const externalWithoutCallers = withoutCallers.filter(
	(entry) => classifySurface(entry.path) !== surfaceInternal,
);
const withSites = topology.map((entry) => ({
	entry,
	sites: callSitesOf(entry),
}));
const multipleImplementations = withSites
	.filter((row) => row.sites.length > 1)
	.sort((left, right) => right.sites.length - left.sites.length);
const multipleFetchOnly = topology.filter((entry) => entry.callers.length > 1);
const methodUnknownOnly = topology.filter(
	(entry) =>
		entry.callers.length === 0 && entry.methodUnknownCallers.length > 0,
);
const referencedNotFetched = topology.filter(
	(entry) =>
		entry.callers.length === 0 &&
		entry.methodUnknownCallers.length === 0 &&
		entry.referrers.length > 0,
);

/* ═══ ОТЧЁТ ══════════════════════════════════════════════════════════════════ */

console.log("");
console.log(
	"─── что разобрано ──────────────────────────────────────────────────────",
);
console.log(`файлов сервера просмотрено:            ${server.fileCount}`);
console.log(`маршрутов /api найдено:                ${server.routes.length}`);
console.log(`маршрутов вне /api (не проверяются):   ${server.nonApi.length}`);
console.log(`файлов клиента просмотрено:            ${client.fileCount}`);
console.log(
	`вызовов fetch к своему серверу:        ${productionCalls.length} (плюс ${client.calls.length - productionCalls.length} из тестов)`,
);
console.log(
	`упоминаний адреса вне fetch:           ${client.references.filter((r) => !r.fromTest).length}`,
);
console.log(
	`получатели регистраций:                ${server.receivers.map(([name, count]) => `${name}=${count}`).join(", ")}`,
);
console.log(
	`файлов с префиксом плагина:            ${server.prefixedFiles.length}${server.prefixedFiles.length ? ` (${server.prefixedFiles.map((entry) => entry.prefix).join(", ")})` : ""}`,
);

console.log("");
console.log(
	"─── чего гейт НЕ знает (НЕИЗВЕСТНО, а не «нет вызывающего») ────────────",
);
console.log(
	`fetch с неразобранным адресом:         ${unresolvedProduction.length}`,
);
console.log(
	`вызовов с неразобранным методом:       ${productionCalls.filter((call) => call.method === null).length}`,
);
console.log(
	`регистраций с двойным префиксом:       ${server.ambiguous.length}`,
);
console.log(
	`префиксов без найденного файла:        ${server.unresolvedPrefixes.length}`,
);
if (unresolvedProduction.length > 0) {
	console.log("");
	console.log(
		"  Адрес этих запросов собран вне вызова. Гейт про них НЕ УТВЕРЖДАЕТ НИЧЕГО —",
	);
	console.log(
		"  любой из них может быть тем самым вызывающим для маршрута из списка ниже.",
	);
	console.log(
		"  Пока они здесь, ни одна находка «никто не зовёт» не является доказанной.",
	);
	for (const entry of printAll
		? unresolvedProduction
		: unresolvedProduction.slice(0, 12)) {
		console.log(`    ${entry.file}:${entry.line}  fetch(${entry.expression})`);
	}
	if (!printAll && unresolvedProduction.length > 12)
		console.log(`    … и ещё ${unresolvedProduction.length - 12}`);
}
for (const entry of server.ambiguous) {
	console.log(
		`    ДВОЙНОЙ ПРЕФИКС: ${entry.where} — префикс «${entry.prefix}» + путь «${entry.declaredPath}»`,
	);
	console.log(
		"        Маршрут в набор НЕ включён: угадывать, склеены они или нет, значит выдумать адрес.",
	);
}
for (const entry of server.unresolvedPrefixes) {
	console.log(
		`    ПРЕФИКС БЕЗ ФАЙЛА: ${entry.where} — «${entry.plugin}» с префиксом «${entry.prefix}»`,
	);
	console.log(
		"        Маршруты этого файла попадут в набор БЕЗ префикса и будут выглядеть мёртвыми.",
	);
}

console.log("");
console.log(
	"═══ НАХОДКА 1: маршрут есть, звать его некому ══════════════════════════",
);
console.log(
	`внутренних экранных маршрутов без вызывающего:  ${internalWithoutCallers.length}`,
);
console.log(
	`внешних поверхностей без вызывающего:           ${externalWithoutCallers.length} (вебхуки, портал, публичный виджет — клиента здесь нет)`,
);
console.log("");
console.log(
	"Класс дефекта: `DELETE /api/settings/chairs/:chairId` был живым маршрутом,",
);
console.log(
	"который не звала ни одна кнопка. Такое не видит ни компилятор, ни тесты.",
);
console.log(
	"Красным должен становиться ТОЛЬКО первый список: у вебхука клиента в этом",
);
console.log("репозитории нет по построению, и требовать его — ложная тревога.");
if (internalWithoutCallers.length > 0) {
	console.log("");
	const byFile = new Map();
	for (const entry of internalWithoutCallers) {
		if (!byFile.has(entry.file)) byFile.set(entry.file, []);
		byFile.get(entry.file).push(entry);
	}
	const shown = printAll ? [...byFile] : [...byFile].slice(0, 25);
	for (const [file, entries] of shown) {
		console.log(`  ${file}`);
		for (const entry of entries)
			console.log(
				`      :${entry.where.split(":").pop()}  ${entry.method} ${entry.path}`,
			);
	}
	if (!printAll && byFile.size > shown.length) {
		console.log(
			`  … и ещё ${byFile.size - shown.length} файлов, полностью — с ключом --all`,
		);
	}
}
if (externalWithoutCallers.length > 0) {
	console.log("");
	console.log("  Внешние поверхности (справочно, находкой не считаются):");
	const bySurface = new Map();
	for (const entry of externalWithoutCallers) {
		const surface = classifySurface(entry.path);
		bySurface.set(surface, (bySurface.get(surface) ?? 0) + 1);
	}
	for (const [surface, count] of [...bySurface].sort(
		(left, right) => right[1] - left[1],
	)) {
		console.log(`    ${String(count).padStart(4)}  ${surface}`);
	}
}

console.log("");
console.log(
	"═══ НАХОДКА 2: у одного маршрута несколько реализаций вызова ════════════",
);
console.log(
	`маршрутов с более чем одним обращением:  ${multipleImplementations.length}`,
);
console.log(
	`из них более одного прямого fetch:       ${multipleFetchOnly.length}`,
);
console.log(
	`самый обросший:                          ${multipleImplementations[0] ? `${multipleImplementations[0].sites.length} обращения у ${multipleImplementations[0].entry.key}` : "нет"}`,
);
console.log("");
console.log(
	"Класс дефекта: `POST /api/settings/staff` оброс тремя отдельными реализациями,",
);
console.log(
	"`PUT /api/settings/staff/:staffId` — двумя. Каждая копия — своё тело запроса,",
);
console.log(
	"свой разбор отказа и своё место, где можно забыть заголовок охраны.",
);
console.log(
	"Обращения считаются вместе с теми, что идут через общий помощник запросов:",
);
console.log(
	"иначе третья реализация POST /api/settings/staff не видна вовсе (её адрес",
);
console.log(
	"уходит свойством `url:` в staffMutationRequest.ts, а fetch там получает",
);
console.log(
	"переменную). Обращение вне fetch метода НЕ несёт, поэтому в таких строках",
);
console.log("метод в ключе — метод МАРШРУТА, а не доказанный метод вызова.");
console.log(
	"Больше одного обращения — НЕ автоматически дефект: список законно зовут из",
);
console.log(
	"двух экранов. Дефект — когда копий три и они разошлись. Разбирать глазами.",
);
if (multipleImplementations.length > 0) {
	console.log("");
	const shown = printAll
		? multipleImplementations
		: multipleImplementations.slice(0, 20);
	for (const { entry, sites } of shown) {
		console.log(`  ${sites.length}x  ${entry.key}`);
		console.log(`        маршрут: ${entry.where}`);
		for (const site of sites)
			console.log(
				`        ${site.via === "fetch" ? "fetch " : "адрес "} ${site.file}:${site.line}`,
			);
	}
	if (!printAll && multipleImplementations.length > shown.length) {
		console.log(
			`  … и ещё ${multipleImplementations.length - shown.length}, полностью — с ключом --all`,
		);
	}
}

if (referencedNotFetched.length > 0 || methodUnknownOnly.length > 0) {
	console.log("");
	console.log(
		"─── справочно: чем оправдан маршрут без fetch ──────────────────────────",
	);
	console.log(
		`адрес упомянут вне fetch (href, WebSocket, window.open):  ${referencedNotFetched.length}`,
	);
	console.log(
		`вызывающий есть, но метод его вызова не разобран:         ${methodUnknownOnly.length}`,
	);
	for (const entry of printAll
		? methodUnknownOnly
		: methodUnknownOnly.slice(0, 8)) {
		console.log(
			`    ${entry.key} — ${entry.methodUnknownCallers.map((call) => `${call.file}:${call.line}`).join(", ")}`,
		);
	}
}

/*
 * СВЕРКА СО ЖИВОЙ ТАБЛИЦЕЙ МАРШРУТОВ — необязательный шаг, по ключу --live.
 *
 * Статический разбор — не таблица Fastify, и подменять одно другим нельзя.
 * Настоящая таблица берётся из `printRoutes()` собранного приложения
 * (scripts/lib/api-route-census.mjs) и она авторитетнее. Но она требует свежего
 * `apps/api/dist`, то есть СБОРКИ, а сборка — общее состояние с другими
 * прогонами: по `.agents/AGENTS.md` (7a, «один писатель на гейт») её нельзя
 * запускать вслепую. Поэтому шаг необязательный, а его пропуск ОБЪЯСНЯЕТСЯ,
 * а не замалчивается.
 */
if (withLiveCensus) {
	console.log("");
	console.log(
		"─── сверка со таблицей маршрутов живого Fastify ────────────────────────",
	);
	try {
		const census = await import("./lib/api-route-census.mjs");
		const { app } = await census.createRealApiApp();
		const live = census
			.collectRouteTable(app)
			.filter((entry) => entry.routePath.startsWith("/api/"))
			.map((entry) => `${entry.method} ${normalizeRoutePath(entry.routePath)}`);
		await app.close();
		const liveSet = new Set(live);
		const staticSet = new Set(topology.map((entry) => entry.key));
		const onlyLive = [...liveSet].filter((key) => !staticSet.has(key));
		const onlyStatic = [...staticSet].filter((key) => !liveSet.has(key));
		console.log(`в живой таблице:            ${liveSet.size}`);
		console.log(`в статическом разборе:      ${staticSet.size}`);
		console.log(
			`есть живьём, нет в разборе:  ${onlyLive.length}  (разбор слеп на них — маршрут не проверяется)`,
		);
		console.log(
			`есть в разборе, нет живьём:  ${onlyStatic.length}  (разбор выдумал — они попали бы в находки зря)`,
		);
		for (const key of onlyLive.slice(0, 20))
			console.log(`    только живьём: ${key}`);
		for (const key of onlyStatic.slice(0, 20))
			console.log(`    только в разборе: ${key}`);
	} catch (error) {
		console.log(
			"ПРОПУЩЕНА, и вот почему (это не зелёный результат, это отсутствие результата):",
		);
		for (const line of String(error?.message ?? error)
			.split("\n")
			.slice(0, 4))
			console.log(`    ${line}`);
	}
} else {
	console.log("");
	console.log(
		"─── сверка со таблицей маршрутов живого Fastify ────────────────────────",
	);
	console.log(
		"НЕ ПРОВОДИЛАСЬ: нужен ключ --live и свежий apps/api/dist. Числа выше получены",
	);
	console.log("статическим разбором исходников, а не с работающего сервера.");
}

/*
 * ЧТО СТАВИТЬ КРАСНЫМ, когда список разобран.
 *
 * Гейт сознательно возвращает 0: он печатает топологию, а не выносит вердикт.
 * Красным его делает владелец гейтов, и по-хорошему двумя храповиками — тем же
 * приёмом, что уже работает в `apps/api/src/tests/webCallsExistingRoutes.test.ts`:
 * поимённый список известного долга, который не валит сборку, плюс запрет на его
 * рост. Порог по одному числу («не больше N мёртвых маршрутов») хуже: он не
 * различает, какие именно N, и молча разрешает обменять починенный маршрут на
 * новый мёртвый.
 *
 * До разбора списка красным можно ставить только НАХОДКУ 2 сверх текущего
 * максимума и только внутренние экраны из НАХОДКИ 1 — внешние поверхности
 * (вебхук, портал, публичный виджет) вызывающего в этом репозитории не имеют по
 * построению, и требовать его от них значит краснеть на верном коде. Гейт,
 * краснеющий на верном коде, выключают целиком, и тогда он не поймает ничего.
 */
console.log("");
console.log(
	"─── ИТОГ ───────────────────────────────────────────────────────────────",
);
console.log(
	`маршрут есть, звать некому (внутренние):  ${internalWithoutCallers.length}`,
);
console.log(
	`несколько реализаций одного вызова:      ${multipleImplementations.length}`,
);
console.log(
	`НЕИЗВЕСТНО (адрес собран вне вызова):    ${unresolvedProduction.length}`,
);

/*
 * ХРАПОВИК: поимённый список известного долга.
 *
 * Приём из apps/api/src/tests/webCallsExistingRoutes.test.ts — KNOWN_MISSING:
 * - адреса названы явно, а не спрятаны в число
 * - починенный маршрут удаляется из списка (проверка краснеет)
 * - новый мёртвый маршрут не в списке (проверка краснеет)
 * - порог по одному числу хуже: молча разрешает обменять починенный на новый
 */
const KNOWN_DEAD_ROUTES = new Set([
	"DELETE /api/anesthesia/logs/:param",
	"DELETE /api/clinical/lab-orders/:param",
	"DELETE /api/clinical/lab-orders/:param/items/:param",
	"DELETE /api/clinical/rules/:param",
	"DELETE /api/finance/family/:param",
	"DELETE /api/hardware/devices/:param",
	"DELETE /api/insurance/guarantee-letters/:param",
	"DELETE /api/lab/orders/:param/items/:param",
	"DELETE /api/leads/:param",
	"DELETE /api/patients/:param/reclamations/:param",
	"DELETE /api/patients/:param/tickets/:param",
	"DELETE /api/periodontogram/snapshots/:param",
	"DELETE /api/platform/api-keys/:param",
	"DELETE /api/radiology/studies/:param",
	"DELETE /api/registers/bactericidal/equipments/:param",
	"DELETE /api/registers/pso/:param",
	"DELETE /api/schedule/clipboard-items/:param",
	"DELETE /api/schedule/time-reservations/:param",
	"DELETE /api/settings/message-templates/:param",
	"DELETE /api/speech/on-device/models/:param",
	"DELETE /api/staff/:param",
	"DELETE /api/tasks/:param",
	"DELETE /api/templates/:param",
	"DELETE /api/waitlist/:param",
	"GET /api/accounting/adjustment-notes",
	"GET /api/acquiring/payments/:param/:param/status",
	"GET /api/agent/memory",
	"GET /api/agent/proactive/pending",
	"GET /api/agent/settings",
	"GET /api/agent/tools",
	"GET /api/ai/model-manifest",
	"GET /api/ai/models/availability",
	"GET /api/analytics/ai-diagnostics",
	"GET /api/analytics/cashflow/forecast",
	"GET /api/analytics/cohorts",
	"GET /api/analytics/cohorts/ltv",
	"GET /api/analytics/dashboard",
	"GET /api/analytics/fraud-audit/alerts",
	"GET /api/analytics/unit-economics",
	"GET /api/analytics/utilization",
	"GET /api/appointments/:param/waitlist-matches",
	"GET /api/attachments/:param/download",
	"GET /api/auth/sessions",
	"GET /api/auth/status",
	"GET /api/billing/fiscal-queue/pending",
	"GET /api/billing/invoices",
	"GET /api/bots/:param/export-source",
	"GET /api/bots/:param/export-zip",
	"GET /api/bots/:param/status",
	"GET /api/bots/metrics",
	"GET /api/bots/overview",
	"GET /api/cash/expense-reasons",
	"GET /api/cashbox/patients/:param/balance",
	"GET /api/cashbox/shifts/:param/acquiring-reconciliations",
	"GET /api/catalogs/mkb/categories/tree",
	"GET /api/catalogs/teeth",
	"GET /api/catalogs/tooth-defects/tree",
	"GET /api/cbct-tuner/patients",
	"GET /api/clinical-ai/reports/:param",
	"GET /api/clinical/egisz/outbox/:param/receipt",
	"GET /api/clinical/egisz/outbox/status",
	"GET /api/clinical/egisz/visits/:param/receipt",
	"GET /api/clinical/implants",
	"GET /api/clinical/implants/:param/passports",
	"GET /api/clinical/lab-orders",
	"GET /api/clinical/lab-orders/:param/events",
	"GET /api/clinical/lab-orders/:param/items",
	"GET /api/clinical/lab-orders/:param/warranty-passport",
	"GET /api/clinical/visits/:param/perio",
	"GET /api/communications/chats/:param/lock-status",
	"GET /api/communications/patients/search",
	"GET /api/corporate-contracts",
	"GET /api/currency/exchange-snapshots",
	"GET /api/demo/ephemeral-session/:param",
	"GET /api/demo/state",
	"GET /api/document-templates/:param",
	"GET /api/document-templates/variables",
	"GET /api/documents/:param",
	"GET /api/documents/cis-fiscal-codes",
	"GET /api/documents/templates",
	"GET /api/egisz/n3health/eventlog/queues",
	"GET /api/egisz/n3health/eventlog/status/:param",
	"GET /api/egisz/n3health/nsi/codesystem",
	"GET /api/egisz/n3health/nsi/valueset",
	"GET /api/egisz/n3health/status",
	"GET /api/egisz/outbox/:param/receipt",
	"GET /api/egisz/outbox/status",
	"GET /api/egisz/visits/:param/cda",
	"GET /api/export/leads",
	"GET /api/export/patients",
	"GET /api/export/pricelist",
	"GET /api/finance/family/:param",
	"GET /api/finance/reconciliation/integrity",
	"GET /api/fiscal/cloud/:param/status/:param",
	"GET /api/fiscal/queue",
	"GET /api/fleet/nodes",
	"GET /api/fleet/releases/check",
	"GET /api/fleet/upgrade-events",
	"GET /api/hardware/devices/probe-tcp",
	"GET /api/hardware/health",
	"GET /api/imaging/chunks/:param",
	"GET /api/imaging/local-offline/studies/:param",
	"GET /api/imaging/local-offline/sync-status",
	"GET /api/insurance/dms-registries/:param",
	"GET /api/insurance/guarantee-letters/:param",
	"GET /api/insurance/insurers",
	"GET /api/integrations/aggregators/:param/slots",
	"GET /api/integrations/aggregators/roi",
	"GET /api/integrations/aggregators/settings",
	"GET /api/integrations/booking-channels",
	"GET /api/integrations/calendar-sync/config",
	"GET /api/integrations/calendar-sync/feed-url",
	"GET /api/integrations/dadata-addresses",
	"GET /api/integrations/dadata-geocoded-addresses",
	"GET /api/integrations/diagnocat/reports/:param",
	"GET /api/integrations/landing-field-mappings",
	"GET /api/integrations/yandex-calendar/feed-url",
	"GET /api/lab-exchange/orders/:param/cad-stream",
	"GET /api/lab/orders/:param/events",
	"GET /api/lab/orders/:param/items",
	"GET /api/lab/orders/:param/scans/download-url",
	"GET /api/leads",
	"GET /api/leads/:param/stage-history",
	"GET /api/leads/pipeline-metrics",
	"GET /api/licensing/status",
	"GET /api/loyalty/abonements",
	"GET /api/loyalty/certificates/list",
	"GET /api/loyalty/certificates/verify/:param",
	"GET /api/loyalty/referrals/:param",
	"GET /api/marketing/campaigns",
	"GET /api/marketing/online-booking/funnel",
	"GET /api/marketing/reports",
	"GET /api/marketing/romi-channels",
	"GET /api/mdlp/catalog/anesthetics",
	"GET /api/migration/bundles/:param",
	"GET /api/migration/runs",
	"GET /api/migration/runs/:param",
	"GET /api/migration/runs/:param/quarantine",
	"GET /api/migration/watermarks",
	"GET /api/migration/worker/status",
	"GET /api/my-earnings",
	"GET /api/network/lan-mesh/handshake",
	"GET /api/network/stock-transfers/:param",
	"GET /api/odontogram/patient/:param",
	"GET /api/odontogram/tooth-connections/:param/:param",
	"GET /api/odontogram/tooth-history/:param/:param",
	"GET /api/orthodontics/:param/activations",
	"GET /api/orthodontics/:param/ceph-analyses",
	"GET /api/orthodontics/:param/timelapse",
	"GET /api/orthodontics/remote-inbox",
	"GET /api/outpatient/verify",
	"GET /api/outpatient/verify/visit/:param/lock-status",
	"GET /api/patients/:param/imaging/studies",
	"GET /api/patients/:param/odontogram",
	"GET /api/patients/:param/pediatric/bravery-diploma",
	"GET /api/patients/:param/pediatric/indices",
	"GET /api/patients/:param/pediatric/parent-memo",
	"GET /api/patients/:param/radiology/studies",
	"GET /api/patients/:param/studies",
	"GET /api/patients/:param/tickets",
	"GET /api/patients/:param/tooth-states/:param/history",
	"GET /api/patients/:param/tooth-states/history",
	"GET /api/patients/:param/visits/recent-summary",
	"GET /api/patients/archive-reasons",
	"GET /api/patients/recall-candidates",
	"GET /api/payments/sberbank/pos/status/:param",
	"GET /api/pediatric/presets",
	"GET /api/periodontogram/patients/:param/draft",
	"GET /api/periodontogram/patients/:param/snapshots",
	"GET /api/periodontogram/snapshots/:param",
	"GET /api/pharmacology/catalog",
	"GET /api/pharmacology/prescriptions/patient/:param",
	"GET /api/pharmacology/warmup-status",
	"GET /api/platform/api-keys",
	"GET /api/prescriptions/:param",
	"GET /api/prescriptions/:param/print-html",
	"GET /api/prescriptions/reference-catalog",
	"GET /api/pricelist/:param/bom",
	"GET /api/pricelist/categories",
	"GET /api/pricelist/export",
	"GET /api/pricelists",
	"GET /api/radiology/*",
	"GET /api/radiology/slices",
	"GET /api/radiology/studies/:param",
	"GET /api/radiology/studies/:param/measurements",
	"GET /api/radiology/studies/:param/viewer-session",
	"GET /api/referrals/my-code/:param",
	"GET /api/registers/emergency-biohazard",
	"GET /api/registers/regulatory-export",
	"GET /api/registers/temperature-humidity/equipments",
	"GET /api/reports/appointments",
	"GET /api/reports/chairs",
	"GET /api/reports/doctors",
	"GET /api/reports/financial-summary",
	"GET /api/reports/patient-flow",
	"GET /api/reports/reminder-effect",
	"GET /api/reports/revenue",
	"GET /api/reports/schedule-load",
	"GET /api/revenue/handoffs",
	"GET /api/sanpin/autoclave/cycles",
	"GET /api/sanpin/sterilization/daily-tests",
	"GET /api/sberbank/status/:param",
	"GET /api/schedule",
	"GET /api/schedule/clipboard-items",
	"GET /api/schedule/freed-slots",
	"GET /api/schedule/shifts",
	"GET /api/schedule/slots",
	"GET /api/schedule/time-reservations",
	"GET /api/schedule/urgent-schedule-requests",
	"GET /api/schedule/workplaces",
	"GET /api/security/dlp/incidents",
	"GET /api/security/dlp/policy",
	"GET /api/settings/backup/list",
	"GET /api/settings/clinic",
	"GET /api/settings/clinic/currency",
	"GET /api/settings/message-templates",
	"GET /api/settings/mobile-app",
	"GET /api/settings/mobile-app/table-tent",
	"GET /api/settings/telegram",
	"GET /api/shifts/status",
	"GET /api/speech/chunks",
	"GET /api/speech/on-device/status",
	"GET /api/staff/:param/sessions",
	"GET /api/staff/extended",
	"GET /api/sterilization/cycles",
	"GET /api/supply/edo/:param/inbound",
	"GET /api/supply/procurement/forecast",
	"GET /api/supply/purchase-orders",
	"GET /api/supply/sku-mappings",
	"GET /api/supply/suppliers",
	"GET /api/surgery/materials/overdraft-status",
	"GET /api/surgery/protocols/templates",
	"GET /api/sync/admin/dlq",
	"GET /api/sync/admin/queue/stats",
	"GET /api/sync/admin/vectors",
	"GET /api/system/health/detailed",
	"GET /api/system/local-bridges/readiness",
	"GET /api/system/metrics",
	"GET /api/system/resource-governor",
	"GET /api/system/single-session-enforcements",
	"GET /api/tasks/presets",
	"GET /api/telegram/account/status",
	"GET /api/telegram/billing/plans",
	"GET /api/telegram/billing/usage",
	"GET /api/telegram/bot-token",
	"GET /api/telegram/family/members/:param",
	"GET /api/telegram/health",
	"GET /api/telegram/loyalty/referral-link/:param",
	"GET /api/telegram/loyalty/retention-radar",
	"GET /api/telegram/onboarding-guide",
	"GET /api/telegram/presets",
	"GET /api/telegram/presets/:param",
	"GET /api/telegram/status/:param",
	"GET /api/telegram/supervisor/bots/:param/health",
	"GET /api/telegram/supervisor/status",
	"GET /api/telegram/treatment-plans/pending/:param",
	"GET /api/telephony/missed-calls",
	"GET /api/templates/:param",
	"GET /api/v1/scans/sessions/patient/:param",
	"GET /api/v1/speech/live/status",
	"GET /api/visits/:param/consumables",
	"GET /api/visits/:param/perio",
	"GET /api/visits/:param/photo-protocol",
	"GET /api/visits/quality-control",
	"GET /api/whatsapp/waba/status",
	"GET /api/workspace/chairs",
	"PATCH /api/analytics/fraud-audit/alerts/:param/resolve",
	"PATCH /api/cash/cash-box/:param",
	"PATCH /api/cashbox/acquiring-reconciliations/:param/items/:param/resolve",
	"PATCH /api/clinical/implants/checkpoints/:param",
	"PATCH /api/clinical/lab-orders/:param",
	"PATCH /api/clinical/lab-orders/:param/status",
	"PATCH /api/clinical/lab-orders/batch-status",
	"PATCH /api/clinical/rules/:param",
	"PATCH /api/imaging/studies/:param/bind-tooth",
	"PATCH /api/imaging/studies/:param/bind-visit",
	"PATCH /api/leads/:param",
	"PATCH /api/leads/:param/stage",
	"PATCH /api/leads/:param/status",
	"PATCH /api/periodontogram/snapshots/:param/sites",
	"PATCH /api/periodontogram/snapshots/:param/teeth",
	"PATCH /api/periodontogram/snapshots/:param/teeth/:param",
	"PATCH /api/periodontogram/snapshots/:param/teeth/:param/sites/:param",
	"PATCH /api/radiology/studies/:param",
	"PATCH /api/radiology/studies/:param/bind-tooth",
	"PATCH /api/radiology/studies/:param/bind-visit",
	"PATCH /api/schedule/appointments/:param",
	"PATCH /api/schedule/urgent-schedule-requests/:param/resolve",
	"PATCH /api/security/dlp/incidents/:param",
	"PATCH /api/supply/suppliers/:param",
	"PATCH /api/tasks/:param",
	"PATCH /api/waitlist/:param/status",
	"PATCH /api/workspace/profile",
	"POST /api/accounting/adjustment-notes",
	"POST /api/acquiring/payments",
	"POST /api/acquiring/payments/:param/:param/refund",
	"POST /api/acquiring/probe/:param",
	"POST /api/agent/mcp/:param/call",
	"POST /api/agent/offload-research",
	"POST /api/agent/sentinel/analyze",
	"POST /api/agent/tier0/route",
	"POST /api/ai/models/network-online",
	"POST /api/ai/models/sync",
	"POST /api/ai/treatment-plan/synthesize-3tier",
	"POST /api/analytics/fraud-audit/scan",
	"POST /api/analytics/rebooking-conversion",
	"POST /api/analytics/warehouse/recompute",
	"POST /api/appointments/:param/next-stage",
	"POST /api/audit/events",
	"POST /api/auth/clinic/set-password",
	"POST /api/auth/demo/seed",
	"POST /api/auth/logout",
	"POST /api/auth/sessions/revoke-all",
	"POST /api/auth/setup/init",
	"POST /api/auth/staff/set-pin",
	"POST /api/billing/fiscal-queue/:param/retry",
	"POST /api/billing/fiscal-queue/retry-all",
	"POST /api/billing/sbp/verify-payload",
	"POST /api/bots/test-incoming",
	"POST /api/cash/refund",
	"POST /api/cashbox/patients/:param/advance/credit",
	"POST /api/cashbox/patients/:param/advance/debit",
	"POST /api/cashbox/shifts/:param/acquiring-reconcile",
	"POST /api/cashbox/shifts/:param/handover-discrepancy",
	"POST /api/cashbox/transactions/:param/retry-fiscalize",
	"POST /api/clinical/egisz/outbox/dispatch",
	"POST /api/clinical/egisz/outbox/sync-status",
	"POST /api/clinical/implants/:param/isq",
	"POST /api/clinical/implants/:param/manufacturer-claim",
	"POST /api/clinical/implants/scan-install",
	"POST /api/clinical/lab-orders",
	"POST /api/clinical/lab-orders/:param/events",
	"POST /api/clinical/lab-orders/:param/items",
	"POST /api/clinical/lab-orders/:param/mark-installed",
	"POST /api/clinical/lab-orders/:param/pay",
	"POST /api/clinical/lab-orders/:param/pipeline-stage",
	"POST /api/clinical/lab-orders/:param/warranty-passport",
	"POST /api/clinical/lab-orders/batch-status",
	"POST /api/clinical/visits/:param/perio",
	"POST /api/communications/bridges/:param/probe",
	"POST /api/communications/bridges/:param/send",
	"POST /api/communications/chats/:param/heartbeat",
	"POST /api/communications/chats/:param/lock",
	"POST /api/communications/chats/:param/unlock",
	"POST /api/communications/templates/render",
	"POST /api/corporate-contracts",
	"POST /api/corporate-contracts/:param/members",
	"POST /api/corporate-contracts/:param/monthly-act",
	"POST /api/corporate-contracts/:param/settle-copay",
	"POST /api/currency/consolidate",
	"POST /api/currency/exchange-snapshots",
	"POST /api/demo/ephemeral-session",
	"POST /api/demo/ephemeral-session/:param/ai-quota",
	"POST /api/demo/ephemeral-session/cleanup",
	"POST /api/document-templates/:param/render",
	"POST /api/documents/pep-sms/send",
	"POST /api/documents/pep-sms/verify",
	"POST /api/egisz/n3health/config",
	"POST /api/egisz/n3health/emk/add-document",
	"POST /api/egisz/n3health/emk/close-case",
	"POST /api/egisz/n3health/emk/send-document",
	"POST /api/egisz/n3health/eventlog/reexport",
	"POST /api/egisz/n3health/pix/add-patient",
	"POST /api/egisz/n3health/pix/find-patients",
	"POST /api/egisz/outbox/sync-status",
	"POST /api/fiscal/cloud/:param/probe",
	"POST /api/fiscal/cloud/receipts",
	"POST /api/fiscal/correction",
	"POST /api/fiscal/correction/prescription",
	"POST /api/fiscal/correction/self-calculation",
	"POST /api/fiscal/devices/test-connection",
	"POST /api/fiscal/queue/:param/retry",
	"POST /api/fiscal/queue/auto-retry/start",
	"POST /api/fiscal/queue/auto-retry/stop",
	"POST /api/fiscal/queue/retry-all",
	"POST /api/fiscal/tax-profiles",
	"POST /api/fiscal/validate",
	"POST /api/fleet/heartbeat",
	"POST /api/fleet/nodes",
	"POST /api/fleet/upgrade-events",
	"POST /api/imaging/cbct/implant-critic",
	"POST /api/imaging/daemon/config",
	"POST /api/imaging/daemon/start",
	"POST /api/imaging/daemon/stop",
	"POST /api/imaging/local-offline/register",
	"POST /api/imaging/local-offline/sync-queue",
	"POST /api/imaging/studies/:param/bind-tooth",
	"POST /api/imaging/studies/:param/bind-visit",
	"POST /api/imaging/studies/:param/measurements",
	"POST /api/imaging/studies/auto-bind-scan",
	"POST /api/imports/patients/preview",
	"POST /api/imports/torture/commit",
	"POST /api/imports/torture/dry-run",
	"POST /api/imports/torture/reconciliation.pdf",
	"POST /api/imports/torture/revenue-audit.pdf",
	"POST /api/insurance/claims/transition-status",
	"POST /api/insurance/contracts/:param/calculate-coverage",
	"POST /api/insurance/coverage-check",
	"POST /api/insurance/dms-registries/:param/items",
	"POST /api/insurance/dms-registries/:param/mee-defects",
	"POST /api/insurance/dms-registries/:param/reconcile",
	"POST /api/insurance/dms-registries/:param/submit",
	"POST /api/insurance/guarantee-letters/:param/record-usage",
	"POST /api/insurance/guarantee-letters/parse-document",
	"POST /api/insurance/pre-auth/request",
	"POST /api/insurance/quick-attach",
	"POST /api/insurance/split-invoice",
	"POST /api/integrations/aggregators/:param/health-probe",
	"POST /api/integrations/aggregators/:param/status-sync",
	"POST /api/integrations/aggregators/events/slot-clicked",
	"POST /api/integrations/booking-channels/:param/resync-slots",
	"POST /api/integrations/calendar-sync/config",
	"POST /api/integrations/calendar-sync/feed-url/rotate",
	"POST /api/integrations/calendar-sync/probe",
	"POST /api/integrations/calendar-sync/pull",
	"POST /api/integrations/calendar-sync/push",
	"POST /api/lab-exchange/orders/:param/cad-stream",
	"POST /api/lab-exchange/sla-alerts/scan",
	"POST /api/lab-orders/:param/mark-installed",
	"POST /api/lab-orders/:param/pay",
	"POST /api/lab/orders/:param/events",
	"POST /api/lab/orders/:param/items",
	"POST /api/lab/orders/:param/pipeline-stage",
	"POST /api/lab/orders/:param/warranty-passport",
	"POST /api/leads/:param/convert",
	"POST /api/leads/:param/convert-to-patient",
	"POST /api/leads/:param/create-patient",
	"POST /api/leads/batch-stage",
	"POST /api/licensing/offline-certificate",
	"POST /api/loyalty/abonements",
	"POST /api/loyalty/abonements/:param/redeem",
	"POST /api/loyalty/abonements/:param/refund",
	"POST /api/loyalty/accrue-cashback",
	"POST /api/loyalty/confirm",
	"POST /api/loyalty/hold",
	"POST /api/loyalty/process-expired",
	"POST /api/loyalty/referrals/credit",
	"POST /api/loyalty/release",
	"POST /api/marketing/romi-channels",
	"POST /api/marketing/romi-channels/reset",
	"POST /api/mdlp/disposal-act",
	"POST /api/mdlp/dispose",
	"POST /api/mdlp/dispose-batch",
	"POST /api/mdlp/queue/clear",
	"POST /api/mdlp/queue/remove",
	"POST /api/medlegal/egisz/dss-sign",
	"POST /api/messengers/test-connection",
	"POST /api/migration/:param/stage",
	"POST /api/migration/analyze",
	"POST /api/migration/bundles/:param/ingest-stream",
	"POST /api/migration/bundles/:param/sources",
	"POST /api/migration/dicom/inspect",
	"POST /api/migration/import",
	"POST /api/migration/run",
	"POST /api/mobile/publish",
	"POST /api/network/clearing/warranty-remake-recharge",
	"POST /api/network/lan-mesh/handshake",
	"POST /api/network/lan-mesh/mutations",
	"POST /api/network/lan-standby/heartbeat",
	"POST /api/network/mesh/auto-join/rotate",
	"POST /api/odontogram/tooth-state",
	"POST /api/onboarding/import/commit",
	"POST /api/onboarding/import/upload",
	"POST /api/ortho/courses",
	"POST /api/ortho/courses/:param/milestones/:param/complete",
	"POST /api/ortho/courses/:param/terminate-zozpp/execute",
	"POST /api/ortho/courses/:param/terminate-zozpp/preview",
	"POST /api/orthodontics/:param/activations",
	"POST /api/orthodontics/:param/ceph-analyses",
	"POST /api/orthodontics/:param/ceph-critic",
	"POST /api/orthodontics/:param/timelapse/export",
	"POST /api/orthodontics/remote-inbox/:param/verdict",
	"POST /api/patients/:param/consents/share-link",
	"POST /api/patients/:param/photos",
	"POST /api/patients/:param/radiology/studies",
	"POST /api/patients/:param/reclamations/:param/formal-response",
	"POST /api/patients/:param/reclamations/:param/vkk-invitation",
	"POST /api/patients/:param/reveal-phone",
	"POST /api/patients/:param/studies",
	"POST /api/patients/:param/unarchive",
	"POST /api/patients/recall-candidates/:param/status",
	"POST /api/patients/recall-candidates/invite",
	"POST /api/payments/sberbank/pos/reversal",
	"POST /api/payments/sberbank/pos/transaction",
	"POST /api/payments/sberbank/pos/void",
	"POST /api/periodontogram/patients/:param/draft",
	"POST /api/periodontogram/snapshots/:param/close",
	"POST /api/pharmacology/check-interactions",
	"POST /api/pharmacology/prescriptions",
	"POST /api/photo-bridge/barcode/:param",
	"POST /api/photo-bridge/presign-put",
	"POST /api/platform/api-keys",
	"POST /api/prescriptions/:param/verify",
	"POST /api/prescriptions/preview-html",
	"POST /api/prescriptions/validate",
	"POST /api/pricelist/batch-reprice",
	"POST /api/pricelist/ingest",
	"POST /api/pricelist/items",
	"POST /api/pricelist/seed-baseline",
	"POST /api/radiology/dicom/bridge/scan-now",
	"POST /api/radiology/dicom/bridge/start",
	"POST /api/radiology/dicom/bridge/stop",
	"POST /api/radiology/dicom/server/ingest",
	"POST /api/radiology/dicom/server/start",
	"POST /api/radiology/dicom/server/stop",
	"POST /api/radiology/studies",
	"POST /api/radiology/studies/:param/bind-patient",
	"POST /api/radiology/studies/:param/bind-tooth",
	"POST /api/radiology/studies/:param/bind-visit",
	"POST /api/radiology/studies/:param/measurements",
	"POST /api/radiology/studies/:param/unbind-patient",
	"POST /api/radiology/studies/auto-bind-scan",
	"POST /api/recalls/:param/status",
	"POST /api/referrals/attribute",
	"POST /api/referrals/reward-first-visit",
	"POST /api/registers/emergency-biohazard",
	"POST /api/registers/sanpin/shift-close",
	"POST /api/registers/temperature-humidity/equipments",
	"POST /api/registers/temperature-humidity/logs",
	"POST /api/registers/temperature-humidity/shift-autopilot",
	"POST /api/revenue/growth/run-tick",
	"POST /api/revenue/handoffs",
	"POST /api/sanpin/sterilization-cycles/batch",
	"POST /api/sanpin/sterilization-cycles/quick-norm",
	"POST /api/sanpin/sterilization-cycles/quick-norm-cycle",
	"POST /api/sanpin/sterilization-cycles/shift-batch",
	"POST /api/sanpin/sterilization/cycles",
	"POST /api/sanpin/sterilization/daily-tests",
	"POST /api/sanpin/sterilization/generate-barcode",
	"POST /api/sanpin/sterilization/link",
	"POST /api/sanpin/sterilization/pso-tests",
	"POST /api/sanpin/sterilization/quick-norm-cycle",
	"POST /api/sanpin/sterilization/scan",
	"POST /api/sanpin/sterilization/shift-batch",
	"POST /api/sanpin/sterilization/unseal",
	"POST /api/sberbank/cancel-or-reconcile",
	"POST /api/sberbank/pay",
	"POST /api/sberbank/status/:param",
	"POST /api/sbp/qr/:param/refund",
	"POST /api/sbp/verify-payload",
	"POST /api/schedule/appointments/:param/next-stage",
	"POST /api/schedule/clipboard-items",
	"POST /api/schedule/clipboard-items/:param/paste",
	"POST /api/schedule/time-reservations",
	"POST /api/security/dlp/export-approvals",
	"POST /api/security/dlp/export-approvals/challenge",
	"POST /api/services/batch-reprice",
	"POST /api/settings/backup/create",
	"POST /api/settings/backup/restore",
	"POST /api/settings/catalog-seed-baseline",
	"POST /api/settings/message-templates",
	"POST /api/settings/mobile-app/build-apk",
	"POST /api/settings/mobile-app/keystore",
	"POST /api/speech/on-device/download",
	"POST /api/staff-chat/read",
	"POST /api/staff/evaluate-password",
	"POST /api/staff/validate-duplicates",
	"POST /api/sterilization/cycles",
	"POST /api/sterilization/link",
	"POST /api/sterilization/scan",
	"POST /api/supply/edo/:param/probe",
	"POST /api/supply/edo/:param/send",
	"POST /api/supply/edo/upd/commit",
	"POST /api/supply/edo/upd/generate",
	"POST /api/supply/edo/upd/parse",
	"POST /api/supply/edo/upd/validate",
	"POST /api/supply/implants/scan-margin",
	"POST /api/supply/purchase-orders/generate-suggested",
	"POST /api/supply/suppliers",
	"POST /api/sync/admin/recover-stale",
	"POST /api/sync/admin/replay",
	"POST /api/sync/push",
	"POST /api/sync/reconcile",
	"POST /api/system/resource-governor/acquire",
	"POST /api/system/resource-governor/release",
	"POST /api/system/support-bundle",
	"POST /api/telegram/account/confirm-qr",
	"POST /api/telegram/account/disconnect",
	"POST /api/telegram/account/request-code",
	"POST /api/telegram/account/request-qr",
	"POST /api/telegram/account/verify-2fa",
	"POST /api/telegram/account/verify-code",
	"POST /api/telegram/billing/change-plan",
	"POST /api/telegram/bot-token",
	"POST /api/telegram/bot/apply-preset",
	"POST /api/telegram/bot/setup-webhook",
	"POST /api/telegram/bot/test",
	"POST /api/telegram/family/confirm-booking",
	"POST /api/telegram/loyalty/nps",
	"POST /api/telegram/loyalty/process-referral",
	"POST /api/telegram/supervisor/bots/:param/reload",
	"POST /api/telegram/surveys/evaluate-post-op",
	"POST /api/telegram/treatment-plans/:param/installment-calc",
	"POST /api/telegram/treatment-plans/:param/send-followup",
	"POST /api/telephony/:param/calls/:param/transcript",
	"POST /api/telephony/:param/outbound",
	"POST /api/telephony/:param/outbound-call",
	"POST /api/telephony/calls/:param/transcript",
	"POST /api/telephony/outbound",
	"POST /api/templates/seed",
	"POST /api/v1/message-templates/render",
	"POST /api/v1/payroll/close-settlement",
	"POST /api/v1/scans/session",
	"POST /api/visits/:param/apply-plan-items",
	"POST /api/visits/:param/complete-work-order",
	"POST /api/visits/:param/consumables",
	"POST /api/visits/:param/perio",
	"POST /api/visits/:param/photo-protocol",
	"POST /api/whatsapp/templates/sync",
	"POST /api/whatsapp/waba/connect",
	"PUT /api/agent/memory",
	"PUT /api/agent/settings",
	"PUT /api/clinical/lab-orders/:param",
	"PUT /api/clinical/lab-orders/:param/items/:param",
	"PUT /api/clinical/lab-orders/:param/status",
	"PUT /api/clinical/tasks/:param",
	"PUT /api/clinical/visits/:param/perio",
	"PUT /api/documents/cis-fiscal-codes",
	"PUT /api/finance/family/:param",
	"PUT /api/hardware/devices/:param",
	"PUT /api/insurance/guarantee-letters/:param",
	"PUT /api/integrations/aggregators/settings",
	"PUT /api/integrations/booking-channels/:param",
	"PUT /api/lab/orders/:param/items/:param",
	"PUT /api/lab/orders/:param/status",
	"PUT /api/leads/:param",
	"PUT /api/licensing/subscription",
	"PUT /api/outpatient/verify/:param/status",
	"PUT /api/patients/:param/reclamations/:param",
	"PUT /api/patients/:param/tickets/:param",
	"PUT /api/pricelist/:param/bom",
	"PUT /api/radiology/studies/:param/measurements",
	"PUT /api/radiology/studies/:param/viewer-session",
	"PUT /api/schedule/appointments/:param",
	"PUT /api/security/dlp/policy",
	"PUT /api/settings/clinic/currency",
	"PUT /api/settings/message-templates/:param",
	"PUT /api/settings/mobile-app",
	"PUT /api/supply/sku-mappings",
	"PUT /api/tasks/:param",
	"PUT /api/visits/:param/perio",
	"PUT /api/visits/:param/quality-control",
	"PUT /api/waitlist/:param",
]);

const currentDeadKeys = new Set(internalWithoutCallers.map((e) => e.key));
const newDead = [...currentDeadKeys].filter((k) => !KNOWN_DEAD_ROUTES.has(k));
const fixedDead = [...KNOWN_DEAD_ROUTES].filter((k) => !currentDeadKeys.has(k));

let exitCode = 0;

if (newDead.length > 0) {
	console.log("");
	console.log(`❌ НОВЫЙ ДОЛГ (${newDead.length} маршрутов):`);
	for (const k of newDead.sort()) console.log(`   ${k}`);
	console.log("Добавьте их в KNOWN_DEAD_ROUTES или почините.");
	exitCode = 1;
}

if (fixedDead.length > 0) {
	console.log("");
	console.log(`⚠️  ДОЛГ ЗАКРЫТ (${fixedDead.length} маршрутов):`);
	for (const k of fixedDead.sort()) console.log(`   ${k}`);
	console.log("Удалите их из KNOWN_DEAD_ROUTES.");
	exitCode = 1;
}

if (exitCode === 0) {
	console.log("");
	console.log("✅ Долг не вырос. Храповик пройден.");
}

process.exit(exitCode);
