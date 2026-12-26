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
 * ПОЧЕМУ КОГДА-ТО ГЕЙТ ТОЛЬКО ПЕЧАТАЛ. Первый прогон находок дал много, и часть
 * из них — законная (вебхуки, портал пациента, публичный виджет: их клиента в
 * этом репозитории нет вовсе), поэтому код возврата был 0, пока список не
 * разобрали. Красный порог ставился одной строкой — и поставлен: см. ниже.
 *
 * СЕЙЧАС ХРАПОВИК РЕАЛЕН. Список разобран и заморожен в `KNOWN_DEAD_ROUTES`:
 * новый мёртвый маршрут сверх потолка — Exit 1 (бан на дописывание сирот);
 * закрытые маршруты (потолок идёт вниз) — тоже Exit 1, чтобы автор удалил
 * ключ из `KNOWN_DEAD_ROUTES` и снизил счётчик (8bf: потолок не повышается,
 * только снижается). Код возврата 2 оставлен и используется: он означает,
 * что сломан САМ разбор.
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

import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";
import {
	buildTopology,
	callSitesOf,
	classifySurface,
	clientUsageIn,
	collectClientUsage,
	collectServerRoutes,
	collectZeroUiApiExports,
	extractNonJsApiReferences,
	matchPrecision,
	normalizeRoutePath,
	pathsMatch,
	routeRegistrationsIn,
	surfaceInternal,
} from "./lib/route-topology.mjs";

const repositoryRoot = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"..",
);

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
	if (
		normalizeRoutePath("/api/patients/:patientId|:id/consents") !==
		"/api/patients/:param/consents"
	) {
		fail(
			"нормализация сломала объединённый узел параметров Fastify `:patientId|:id`.",
			`получено: ${normalizeRoutePath("/api/patients/:patientId|:id/consents")}`,
		);
	}
	const androidProbe = extractNonJsApiReferences(
		"android/app/src/main/java/ru/dente/crm/Probe.java",
		[
			'// String ignored = "/api/never/android-comment";',
			'/* "/api/never/android-block" */',
			'String url = baseUrl + "/api/mobile/version.json?clientVersion=1";',
		].join("\n"),
	);
	if (
		androidProbe.references.length !== 1 ||
		androidProbe.references[0]?.path !== "/api/mobile/version.json"
	) {
		fail(
			"разбор Android Java/Kotlin ссылок не сработал.",
			`получено: ${JSON.stringify(androidProbe.references)}`,
		);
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

	// ── Самопроверка анти-потёмкинского AST-движка `collectZeroUiApiExports` (5 кейсов) ──
	const runZeroUiApiSelfCheck = () => {
		const checkCase = (label, files, expectedZeroNames) => {
			const res = collectZeroUiApiExports({ readFileOverride: files, includeApiClients: true });
			const got = res.zeroUiExports.map((e) => `${e.file}:${e.name}`).sort();
			const exp = [...expectedZeroNames].sort();
			if (JSON.stringify(got) !== JSON.stringify(exp)) {
				fail(
					`анти-потёмкинская самопроверка (${label}) разошлась с эталоном.`,
					`ожидалось: ${JSON.stringify(exp)}`,
					`получено:  ${JSON.stringify(got)}`,
				);
			}
		};

		// 1) Прямой вызов из живого смонтированного компонента -> 0 dead
		checkCase(
			"1. direct mounted UI caller",
			{
				"main.tsx": 'import { App } from "./App"; export const boot = () => App();',
				"App.tsx": 'import { fetchPatientsApi } from "./services/patientsApi"; export function App() { return fetchPatientsApi(); }',
				"services/patientsApi.ts": "export type PatientDto = { id: string }; export async function fetchPatientsApi() { return []; }",
			},
			[],
		);

		// 2) Вызов только из *.test.ts -> 1 dead
		checkCase(
			"2. test-only caller",
			{
				"main.tsx": 'import { App } from "./App"; export const boot = () => App();',
				"App.tsx": "export function App() { return null; }",
				"services/potemkinApi.ts": "export const fakeWrapper = () => fetch('/api/demo');",
				"services/__tests__/potemkinApi.test.ts": 'import { fakeWrapper } from "../potemkinApi"; fakeWrapper();',
			},
			["services/potemkinApi.ts:fakeWrapper"],
		);

		// 3) Вызов только из несмонтированного .tsx-сироты -> 1 dead
		checkCase(
			"3. unmounted orphan .tsx caller",
			{
				"main.tsx": 'import { App } from "./App"; export const boot = () => App();',
				"App.tsx": "export function App() { return null; }",
				"components/OrphanPanel.tsx": 'import { orphanActionApi } from "../services/orphanApi"; export function OrphanPanel() { return orphanActionApi(); }',
				"services/orphanApi.ts": "export async function orphanActionApi() { return true; }",
			},
			["services/orphanApi.ts:orphanActionApi"],
		);

		// 4) Вызов через barrel index.ts re-export и lazy import -> 0 dead
		checkCase(
			"4. barrel index.ts re-export + lazy mount",
			{
				"main.tsx": 'const LazyApp = () => import("./App"); export const boot = LazyApp;',
				"App.tsx": 'import { fetchLiveFromBarrel } from "./services/barrel"; export function App() { return fetchLiveFromBarrel(); }',
				"services/barrel/index.ts": 'export { fetchLive as fetchLiveFromBarrel } from "../realApi";',
				"services/realApi.ts": "export async function fetchLive() { return 1; }",
			},
			[],
		);

		// 5) Транзитивный вызов через intra-file private helper из живой функции -> 0 dead
		checkCase(
			"5. intra-file private helper transitive chain",
			{
				"main.tsx": 'import { App } from "./App"; export const boot = () => App();',
				"App.tsx": 'import { fetchStaffListApi } from "./services/authApi"; export function App() { return fetchStaffListApi(); }',
				"services/authApi.ts": [
					"export function isAuthStaffMember(v: unknown): boolean { return Boolean(v); }",
					"function parseStaffListPayload(items: unknown[]) { return items.filter(isAuthStaffMember); }",
					"export async function fetchStaffListApi() { return parseStaffListPayload([]); }",
				].join("\n"),
			},
			[],
		);

		// 6) Анти-потёмкинские обходы (`void api;`, `const _keep = api;`, `if (false) { api(); }`, `typeof api`, `false && api()`) НЕ считаются живыми!
		//    А реальная передача колбэка (`onClick={liveApi}`, `void liveFireApi()`, `const h = liveAliasApi; h()`) — ЖИВЫЕ (0 FP)!
		checkCase(
			"6. anti-Potemkin fake reference bypasses vs real callbacks",
			{
				"main.tsx": 'import { App } from "./App"; export const boot = () => App();',
				"App.tsx": [
					'import { deadVoidApi, deadKeepApi, deadIfFalseApi, deadTypeofApi, deadShortCircuitApi, liveCallbackApi, liveFireApi, liveAliasApi } from "./services/trickApi";',
					"export function App() {",
					"  void deadVoidApi;",
					"  const _keep = deadKeepApi;",
					"  if (false) { deadIfFalseApi(); }",
					"  if (typeof deadTypeofApi === 'function') {}",
					"  false && deadShortCircuitApi();",
					"  void liveFireApi();",
					"  const run = liveAliasApi;",
					"  run();",
					"  return { onClick: liveCallbackApi };",
					"}",
				].join("\n"),
				"services/trickApi.ts": [
					"export const deadVoidApi = () => fetch('/api/a');",
					"export const deadKeepApi = () => fetch('/api/b');",
					"export const deadIfFalseApi = () => fetch('/api/c');",
					"export const deadTypeofApi = () => fetch('/api/d');",
					"export const deadShortCircuitApi = () => fetch('/api/e');",
					"export const liveCallbackApi = () => fetch('/api/f');",
					"export const liveFireApi = () => fetch('/api/g');",
					"export const liveAliasApi = () => fetch('/api/h');",
				].join("\n"),
			},
			[
				"services/trickApi.ts:deadVoidApi",
				"services/trickApi.ts:deadKeepApi",
				"services/trickApi.ts:deadIfFalseApi",
				"services/trickApi.ts:deadTypeofApi",
				"services/trickApi.ts:deadShortCircuitApi",
			],
		);
		// 7) ROT-034 v2: фейковый features/foo/potemkinApi.ts вне services/ с 0 UI-вызывающих ОБЯЗАН ловиться!
		checkCase(
			"7. outside-services features/*Api.ts zero-UI export caught",
			{
				"main.tsx": 'import { App } from "./App"; export const boot = () => App();',
				"App.tsx": 'import { liveFeatureApi } from "./features/foo/liveApi"; export function App() { return liveFeatureApi(); }',
				"features/foo/liveApi.ts": "export async function liveFeatureApi() { return 1; }",
				"features/foo/potemkinApi.ts": "export async function fakeOutsideWrapper() { return fetch('/api/demo'); }",
				"features/foo/__tests__/potemkinApi.test.ts": 'import { fakeOutsideWrapper } from "../potemkinApi"; fakeOutsideWrapper();',
			},
			["features/foo/potemkinApi.ts:fakeOutsideWrapper"],
		);
	};
	runZeroUiApiSelfCheck();

	// ── Самопроверка коррелированных тернарников (кейс pricelistCatalogStorage.ts:251) ──
	const correlatedProbe = clientUsageIn(
		"pricelistSample.ts",
		[
			"async function sync(item: { id?: string }) {",
			'  const isExisting = Boolean(item.id);',
			'  const url = isExisting ? `/api/pricelist/${item.id}` : "/api/pricelist";',
			'  const method = isExisting ? "PUT" : "POST";',
			"  return fetch(url, { method });",
			"}",
		].join("\n"),
	);
	const correlatedPairs = correlatedProbe.calls.map((c) => `${c.method} ${c.path}`).sort();
	if (
		JSON.stringify(correlatedPairs) !==
		JSON.stringify(["POST /api/pricelist", "PUT /api/pricelist/:param"])
	) {
		fail(
			"коррелированный тернарник url/method дал ложное декартово произведение.",
			`ожидалось: ["POST /api/pricelist","PUT /api/pricelist/:param"]`,
			`получено:  ${JSON.stringify(correlatedPairs)}`,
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
	console.log("              слабее точного, 5-case анти-потёмкинский AST-граф *Api.ts пройден");
}

/* ═══ РАЗБОР ДЕРЕВА ══════════════════════════════════════════════════════════ */

const server = collectServerRoutes();
const client = collectClientUsage();
const topology = buildTopology({
	routes: server.routes,
	calls: client.calls,
	references: client.references,
});
const zeroUiApiStartedAt = Date.now();
const zeroUiApiReport = collectZeroUiApiExports({ includeApiClients: true, scope: "all" });
const zeroUiApiDurationMs = Date.now() - zeroUiApiStartedAt;
const servicesZeroUiExports = zeroUiApiReport.zeroUiExports.filter((e) =>
	e.file.startsWith("apps/web/src/services/"),
);
const outsideServicesZeroUiExports = zeroUiApiReport.zeroUiExports.filter(
	(e) => !e.file.startsWith("apps/web/src/services/"),
);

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
	(entry) => classifySurface(entry.path, entry) === surfaceInternal,
);
const externalWithoutCallers = withoutCallers.filter(
	(entry) => classifySurface(entry.path, entry) !== surfaceInternal,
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
console.log(`файлов клиента просмотрено:            ${client.fileCount}${client.surfaceCounts ? ` (web=${client.surfaceCounts.web}, electron=${client.surfaceCounts.electron}, android=${client.surfaceCounts.android}, cloud-relay=${client.surfaceCounts.cloudRelay}, cli/packages=${client.surfaceCounts.cliAndPackages})` : ""}`);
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
	`файлов с префиксом плагина:            ${server.prefixedFiles.length}${server.prefixedFiles.length ? ` (${[...new Set(server.prefixedFiles.map((entry) => entry.prefix))].sort().join(", ")})` : ""}`,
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
		const surface = classifySurface(entry.path, entry);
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
		let rawLive = null;
		let liveSourceLabel = "apps/api/dist/server.js";
		try {
			const { app } = await census.createRealApiApp();
			rawLive = census.collectRouteTable(app);
			await app.close();
		} catch (distErr) {
			// Fallback: read-only live boot of apps/api/src/server.ts via tsx without mutating apps/api/dist
			const serverTsUrl = pathToFileURL(
				path.join(repositoryRoot, "apps", "api", "src", "server.ts"),
			).href;
			const censusUrl = pathToFileURL(
				path.join(repositoryRoot, "scripts", "lib", "api-route-census.mjs"),
			).href;
			const marker = "__DENTE_LIVE_ROUTES_JSON__";
			const inlineLoader = [
				`import { randomUUID } from "node:crypto";`,
				`import { clearDevelopmentEscapes, collectRouteTable } from ${JSON.stringify(censusUrl)};`,
				`await clearDevelopmentEscapes();`,
				`process.env.NODE_ENV = "development";`,
				`if (!process.env.AUTH_TOKEN_SECRET?.trim()) process.env.AUTH_TOKEN_SECRET = "live-census-" + randomUUID();`,
				`const mod = await import(${JSON.stringify(serverTsUrl)});`,
				`const app = await mod.createDenteApiApp({ startTelegramWorker: false, startCommunicationWorker: false, startMigrationWorker: false });`,
				`await app.ready();`,
				`const table = collectRouteTable(app);`,
				`await app.close();`,
				`process.stdout.write(${JSON.stringify(marker)} + JSON.stringify(table) + ${JSON.stringify(marker)});`,
				`process.exit(0);`,
			].join("\n");
			try {
				const rawOut = execFileSync(
					process.execPath,
					["--max-old-space-size=2048", "--import", "tsx", "--input-type=module", "-e", inlineLoader],
					{
						cwd: repositoryRoot,
						encoding: "utf8",
						maxBuffer: 16 * 1024 * 1024,
						stdio: ["ignore", "pipe", "pipe"],
					},
				);
				const startIdx = rawOut.indexOf(marker);
				const endIdx = rawOut.lastIndexOf(marker);
				if (startIdx >= 0 && endIdx > startIdx) {
					rawLive = JSON.parse(rawOut.slice(startIdx + marker.length, endIdx));
					liveSourceLabel = "apps/api/src/server.ts (via tsx, dist устарел)";
				} else {
					throw distErr;
				}
			} catch {
				throw distErr;
			}
		}

		const liveApiRaw = rawLive.filter((entry) =>
			entry.routePath.startsWith("/api/"),
		);
		const liveGetPaths = new Set(
			liveApiRaw
				.filter((entry) => entry.method === "GET")
				.map((entry) => normalizeRoutePath(entry.routePath)),
		);
		const staticSet = new Set(topology.map((entry) => entry.key));
		const liveKeys = [];
		for (const entry of liveApiRaw) {
			const normPath = normalizeRoutePath(entry.routePath);
			const key = `${entry.method} ${normPath}`;
			// Fastify auto-registers HEAD for every GET; exclude auto-HEAD unless static explicitly declared HEAD
			if (entry.method === "HEAD" && liveGetPaths.has(normPath) && !staticSet.has(key)) {
				continue;
			}
			liveKeys.push(key);
		}
		const liveSet = new Set(liveKeys);
		const onlyLive = [...liveSet].filter((key) => !staticSet.has(key)).sort();
		const onlyStatic = [...staticSet].filter((key) => !liveSet.has(key)).sort();
		console.log(`источник живой таблицы:      ${liveSourceLabel}`);
		console.log(`в живой таблице (без auto-HEAD): ${liveSet.size} (всего с HEAD: ${liveApiRaw.length})`);
		console.log(`в статическом разборе:           ${staticSet.size}`);
		console.log(
			`есть живьём, нет в разборе:      ${onlyLive.length}  (динамические циклы/хелперы регистрации — см. 05C)`,
		);
		console.log(
			`есть в разборе, нет живьём:      ${onlyStatic.length}  (wildcard printRoutes / шаблоны — 0 фантомов)`,
		);
		for (const key of (printAll ? onlyLive : onlyLive.slice(0, 20)))
			console.log(`    только живьём: ${key}`);
		for (const key of (printAll ? onlyStatic : onlyStatic.slice(0, 20)))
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
console.log(
	`ZERO_UI_CALLER_API_EXPORTS (services):   ${servicesZeroUiExports.length} (лимит ниже)`,
);
console.log(
	`OUTSIDE_SERVICES_ZERO_UI (*Api*.ts):     ${outsideServicesZeroUiExports.length} из ${zeroUiApiReport.totalExports} всего по ${zeroUiApiReport.apiFileCount} файлам (живых: ${zeroUiApiReport.liveDirectCount} прямых + ${zeroUiApiReport.liveTransitiveCount} транзитивных; ${zeroUiApiDurationMs} мс)`,
);

const MAX_MULTIPLE_IMPLEMENTATIONS = 246;
const MAX_ZERO_UI_CALLER_API_EXPORTS = 0;

/**
 * Поимённый храповик ROT-034 v2: экспорты `*Api(Client)?.ts` ВНЕ `apps/web/src/services/`
 * с `0` живых вызывающих из `main.tsx` (замер 2026-12-25: 0 из 1115 — все 26 закрытых записей скручены до 0!).
 * Потолок `services/` (`MAX_ZERO_UI_CALLER_API_EXPORTS = 0`) НЕ ослабляется!
 * Любая новая запись — Exit 1 (`check:route-callers` и `check:diff`); любая закрытая — удалить!
 */
const KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS = new Set([
]);

/**
 * Явный реестр доказанных V3/V4 серверных эндпоинтов без смонтированного V2-UI
 * (Горизонт `future_horizon_api` по 05C §2 Класс C.2 — MTProto, Telegram Billing,
 * v3b6 Financial Armor, v3b4 Currency, CIS Fiscal Codes, Sberbank Acquiring/POS, WABA/Bridges).
 *
 * ЖЁСТКОЕ ПРАВИЛО: сюда КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО дописывать активные V2-маршруты клиники!
 * При запуске соответствующей волны V3/V4 эндпоинт обязан быть подключён 1:1 в боевой UI и вычеркнут.
 */
export const FUTURE_HORIZON_V3_ROUTES = new Set([
	// Telegram MTProto personal account & SaaS billing (apps/api/src/routes/telegram/telegramAccount*.ts & telegramManagementRoutes.ts)
	"GET /api/telegram/account/status",
	"POST /api/telegram/account/disconnect",
	"POST /api/telegram/account/request-qr",
	"POST /api/telegram/account/confirm-qr",
	"POST /api/telegram/account/request-code",
	"POST /api/telegram/account/verify-code",
	"POST /api/telegram/account/verify-2fa",
	"GET /api/telegram/billing/plans",
	"GET /api/telegram/billing/usage",
	"POST /api/telegram/billing/change-plan",
	// v3b6 Financial Armor (apps/api/src/routes/v3b6/financialArmorRoutes.ts)
	"GET /api/accounting/adjustment-notes",
	"POST /api/accounting/adjustment-notes",
	"POST /api/cashbox/shifts/:param/handover-discrepancy",
	"POST /api/cashbox/shifts/:param/acquiring-reconcile",
	"GET /api/cashbox/shifts/:param/acquiring-reconciliations",
	"PATCH /api/cashbox/acquiring-reconciliations/:param/items/:param/resolve",
	// v3b4 Multi-Currency & Exchange Snapshots (apps/api/src/routes/v3b4/currencyRoutes.ts)
	"GET /api/settings/clinic/currency",
	"PUT /api/settings/clinic/currency",
	"GET /api/currency/exchange-snapshots",
	"POST /api/currency/exchange-snapshots",
	"POST /api/currency/consolidate",
	// CIS Fiscal Codes — UZ IKPU & RF KND 1151156 (apps/api/src/routes/documents/statutoryForms.ts)
	"GET /api/documents/cis-fiscal-codes",
	"PUT /api/documents/cis-fiscal-codes",
	// Sberbank Acquiring & POS (apps/api/src/routes/sberbankRoutes/* & payments/sberWebhook/index.ts)
	"POST /api/sberbank/pay",
	"GET /api/sberbank/status/:param",
	"POST /api/sberbank/cancel-or-reconcile",
	"GET /api/payments/sberbank/pos/status/:param",
	"POST /api/payments/sberbank/pos/transaction",
	"POST /api/payments/sberbank/pos/void",
	// WhatsApp WABA Cloud API & External Messenger Bridges (whatsappModules/*, communicationRoutes/messengerBridgeRoutes.ts, omnichannelBots/index.ts)
	"GET /api/whatsapp/waba/status",
	"POST /api/whatsapp/waba/connect",
	"POST /api/whatsapp/templates/sync",
	"GET /api/bots/:param/export-zip",
	"POST /api/communications/bridges/:param/probe",
	"POST /api/communications/bridges/:param/send",
]);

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
	"GET /api/migration/runs/:param",
	"GET /api/payments/sberbank/pos/status/:param",
	"GET /api/prescriptions/:param",
	"GET /api/prescriptions/:param/print-html",
	"GET /api/prescriptions/reference-catalog",
	"POST /api/medlegal/egisz/dss-sign",
	"POST /api/migration/:param/stage",
	"POST /api/migration/analyze",
	"POST /api/migration/bundles/:param/sources",
	"POST /api/migration/import",
	"POST /api/migration/run",
	"POST /api/payments/sberbank/pos/transaction",
	"POST /api/payments/sberbank/pos/void",
	"POST /api/pharmacology/check-interactions",
	"POST /api/prescriptions/:param/verify",
	"POST /api/prescriptions/preview-html",
	"POST /api/prescriptions/validate",
]);

const currentDeadKeys = new Set(internalWithoutCallers.map((e) => e.key));
const newDead = [...currentDeadKeys].filter((k) => !KNOWN_DEAD_ROUTES.has(k));
const fixedDead = [...KNOWN_DEAD_ROUTES].filter((k) => !currentDeadKeys.has(k));

let exitCode = 0;

if (newDead.length > 0) {
	console.log("");
	console.log(`❌ НОВЫЙ ДОЛГ (${newDead.length} маршрутов-сирот БЕЗ потребителя):`);
	for (const k of newDead.sort()) console.log(`   ${k}`);
	console.log(
		"❌ БАН НА ПОДЛОГ: КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО дописывать новые маршруты в KNOWN_DEAD_ROUTES (блокируется в check:diff / pre-commit)!",
	);
	console.log(
		"   1. Подключите маршрут к реальному клиенту (*Api.ts -> боевой UI / electron / android) или классифицируйте внешний вебхук в scripts/lib/route-topology.mjs.",
	);
	console.log(
		"   2. Если это дубль/алиас (2FP) — перенесите старые тесты/вызовы на канонический URL и удалите клон.",
	);
	console.log(
		"   3. Бойскаут (8bf / 05C): попутно закройте 1..5 соседних сирот/алиасов в домене, удалив их из KNOWN_DEAD_ROUTES + обновив 05C.",
	);
	exitCode = 1;
}

if (fixedDead.length > 0) {
	console.log("");
	console.log(`⚠️  ДОЛГ ЗАКРЫТ (${fixedDead.length} маршрутов — храповик идёт вниз!):`);
	for (const k of fixedDead.sort()) console.log(`   ${k}`);
	console.log("Удалите закрытые маршруты из KNOWN_DEAD_ROUTES и обновите 05C + openapi.generated.json.");
	exitCode = 1;
}

if (multipleImplementations.length > MAX_MULTIPLE_IMPLEMENTATIONS) {
	console.log("");
	console.log(
		`❌ ВЫРОСЛО ЧИСЛО ДУБЛИРУЮЩИХ ВЫЗОВОВ (${multipleImplementations.length} > лимита ${MAX_MULTIPLE_IMPLEMENTATIONS}, см. 05C H-57C):`,
	);
	for (const { entry, sites } of multipleImplementations.slice(0, 10)) {
		console.log(`   ${sites.length}x ${entry.key} (${entry.where})`);
	}
	console.log(
		"Сведите дублирующие fetch() в 1 канонический *Api.ts фасад — запрещено раздувать разбросанные вызовы и поднимать MAX_MULTIPLE_IMPLEMENTATIONS!",
	);
	exitCode = 1;
} else if (multipleImplementations.length < MAX_MULTIPLE_IMPLEMENTATIONS) {
	console.log(
		`🎉 [H-57C ПРОГРЕСС] Дубли вызовов снизились (${MAX_MULTIPLE_IMPLEMENTATIONS} -> ${multipleImplementations.length}). Скрутите MAX_MULTIPLE_IMPLEMENTATIONS вниз!`,
	);
}

const currentOutsideZeroKeys = new Set(
	outsideServicesZeroUiExports.map((e) => `${e.file}::${e.name}`),
);
const newOutsideZero = [...currentOutsideZeroKeys].filter(
	(k) => !KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS.has(k),
);
const fixedOutsideZero = [...KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS].filter(
	(k) => !currentOutsideZeroKeys.has(k),
);

if (servicesZeroUiExports.length > 0 || outsideServicesZeroUiExports.length > 0) {
	const byFile = new Map();
	for (const entry of zeroUiApiReport.zeroUiExports) {
		if (!byFile.has(entry.file)) byFile.set(entry.file, []);
		byFile.get(entry.file).push(entry);
	}
	const sortedFiles = [...byFile.entries()].sort((a, b) => b[1].length - a[1].length);
	console.log("");
	console.log(
		`─── НАХОДКА 3 (ROT-034 v2): *Api(Client)?.ts экспорты без смонтированного UI (services: ${servicesZeroUiExports.length}/${MAX_ZERO_UI_CALLER_API_EXPORTS}, outside: ${outsideServicesZeroUiExports.length}/${KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS.size}) ───`,
	);
	const shownFiles = printAll ? sortedFiles : sortedFiles.slice(0, 12);
	for (const [file, entries] of shownFiles) {
		const sample = entries
			.slice(0, printAll ? entries.length : 5)
			.map((e) => `${e.name}:${e.line}[${e.reason}]`)
			.join(", ");
		const extra = !printAll && entries.length > 5 ? ` …+${entries.length - 5}` : "";
		console.log(`  ${String(entries.length).padStart(3)}  ${file}  (${sample}${extra})`);
	}
	if (!printAll && sortedFiles.length > shownFiles.length) {
		console.log(`  … и ещё ${sortedFiles.length - shownFiles.length} файлов, полностью — с ключом --all`);
	}
}

if (servicesZeroUiExports.length > MAX_ZERO_UI_CALLER_API_EXPORTS) {
	console.log("");
	console.log(
		`❌ ПОТЁМКИНСКИЕ services/*Api.ts ОБЁРТКИ СВЕРХ ЛИМИТА (${servicesZeroUiExports.length} > ${MAX_ZERO_UI_CALLER_API_EXPORTS}, ROT-034 / H-57E-Gate)!`,
	);
	console.log(
		"   БАН НА ПОДЛОГ (8bf / 8bq): запрещено гасить KNOWN_DEAD_ROUTES пустой функцией в *Api.ts с 0 вызовов в живом UI!",
	);
	console.log(
		"   Подключите экспорт в смонтированный React-компонент (достижимый из main.tsx) либо удалите мёртвую обёртку и маршрут по 2FP.",
	);
	exitCode = 1;
} else if (servicesZeroUiExports.length < MAX_ZERO_UI_CALLER_API_EXPORTS) {
	console.log(
		`🎉 [ROT-034 ПРОГРЕСС] Потёмкинских services/*Api.ts экспортов стало меньше (${MAX_ZERO_UI_CALLER_API_EXPORTS} -> ${servicesZeroUiExports.length}). Скрутите MAX_ZERO_UI_CALLER_API_EXPORTS вниз!`,
	);
}

if (newOutsideZero.length > 0) {
	console.log("");
	console.log(`❌ НОВЫЕ ПОТЁМКИНСКИЕ *Api(Client)?.ts ОБЁРТКИ ВНЕ services/ (${newOutsideZero.length}, ROT-034 v2)!`);
	for (const k of newOutsideZero.sort()) console.log(`   ${k}`);
	console.log("   БАН НА ПОДЛОГ: запрещено дописывать их в KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS!");
	exitCode = 1;
}

if (fixedOutsideZero.length > 0) {
	console.log("");
	console.log(`⚠️  OUTSIDE-SERVICES ДОЛГ ЗАКРЫТ (${fixedOutsideZero.length} — храповик ROT-034 v2 идёт вниз!):`);
	for (const k of fixedOutsideZero.sort()) console.log(`   ${k}`);
	console.log("   Удалите закрытые записи из KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS!");
	exitCode = 1;
}

if (
	newDead.length > 0 ||
	multipleImplementations.length > MAX_MULTIPLE_IMPLEMENTATIONS ||
	servicesZeroUiExports.length > MAX_ZERO_UI_CALLER_API_EXPORTS ||
	newOutsideZero.length > 0
) {
	const summaryParts = [];
	if (newDead.length > 0) summaryParts.push(`новых сирот без потребителя: ${newDead.length}`);
	if (fixedDead.length > 0) summaryParts.push(`закрытых долгов к удалению из KNOWN_DEAD_ROUTES: ${fixedDead.length}`);
	if (multipleImplementations.length > MAX_MULTIPLE_IMPLEMENTATIONS) {
		summaryParts.push(`клиентских дублей сверх лимита (${multipleImplementations.length} > ${MAX_MULTIPLE_IMPLEMENTATIONS})`);
	}
	if (servicesZeroUiExports.length > MAX_ZERO_UI_CALLER_API_EXPORTS) {
		summaryParts.push(`потёмкинских services/*Api.ts экспортов без UI (${servicesZeroUiExports.length} > ${MAX_ZERO_UI_CALLER_API_EXPORTS})`);
	}
	if (newOutsideZero.length > 0) {
		summaryParts.push(`новых потёмкинских *Api(Client)?.ts экспортов вне services/ (${newOutsideZero.length})`);
	}
	printFailureManifesto("ORPHAN_ROUTES", {
		details: summaryParts.join("; "),
	});
} else if (fixedDead.length > 0 || fixedOutsideZero.length > 0) {
	console.error("");
	console.error("🎯 ОТЛИЧНАЯ РАБОТА, НО ФИНАЛЬНЫЙ ШАГ ОБЯЗАТЕЛЕН (ХРАПОВИК ИДЁТ ТОЛЬКО ВНИЗ!):");
	if (fixedDead.length > 0) {
		console.error(`   Ты сжёг ${fixedDead.length} мёртвых/дублирующих маршрутов (новых сирот: 0).`);
		console.error("   1. Удали перечисленные выше ключи из KNOWN_DEAD_ROUTES (scripts/check-route-callers.mjs) и снизь потолок в routeTopologyAndLiveCallers6G.test.mjs.");
		console.error("   2. Обнови счётчики в 05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT.md и пересобери `npm run openapi:generate`.\n");
	}
	if (fixedOutsideZero.length > 0) {
		console.error(`   Ты закрыл ${fixedOutsideZero.length} 0-UI экспортов вне services/. Удали их из KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS!\n`);
	}
} else {
	console.log("");
	console.log("✅ Долг не вырос. Храповик пройден.");
}

process.exit(exitCode);
