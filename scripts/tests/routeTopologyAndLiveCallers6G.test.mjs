#!/usr/bin/env node

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
	checkRouteOrphanDiffRegression,
	extractKnownOutsideZeroUiApiExports,
	extractMaxZeroUiApiExports,
	loadKnownDeadRoutes,
	loadKnownOutsideZeroUiApiExports,
	loadMaxMultipleImplementations,
	loadMaxZeroUiApiExports,
} from "../check-staged-safety.mjs";
import { parseFastifyRouteTree } from "../lib/api-route-census.mjs";
import {
	buildTopology,
	callSitesOf,
	classifySurface,
	clientUsageIn,
	collectClientUsage,
	collectServerRoutes,
	collectZeroUiApiExports,
	extractExportedApiFunctions,
	extractNonJsApiReferences,
	isApiServiceModulePath,
	normalizeRoutePath,
	routeRegistrationsIn,
	surfaceInternal,
} from "../lib/route-topology.mjs";

let cachedServer = null;
let cachedClient = null;
let cachedTopology = null;
function getCachedLiveServer() {
	if (!cachedServer) cachedServer = collectServerRoutes();
	return cachedServer;
}
function getCachedLiveClient() {
	if (!cachedClient) cachedClient = collectClientUsage();
	return cachedClient;
}
function getCachedLiveTopology() {
	if (!cachedTopology) {
		const s = getCachedLiveServer();
		const c = getCachedLiveClient();
		cachedTopology = buildTopology({ routes: s.routes, calls: c.calls, references: c.references });
	}
	return cachedTopology;
}

test("extractNonJsApiReferences extracts real Android Java/Kotlin/JSON /api/ references and ignores comments", () => {
	const javaSource = [
		"package ru.dente.crm;",
		'// String deadComment = "/api/android/commented-out";',
		"/*",
		' * String blockComment = "/api/android/in-block";',
		" */",
		"public class SyncBridge {",
		'  private static final String OTA = "/api/mobile/version.json?clientVersion=2";',
		'  private static final String HEALTH = "https://clinic.local/api/health";',
		"}",
	].join("\n");

	const res = extractNonJsApiReferences(
		"android/app/src/main/java/ru/dente/crm/SyncBridge.java",
		javaSource,
		{ label: "android/app/src/main/java/ru/dente/crm/SyncBridge.java" },
	);
	assert.equal(res.calls.length, 0);
	assert.equal(res.unresolved.length, 0);
	assert.deepEqual(
		res.references.map((r) => ({ line: r.line, path: r.path })),
		[
			{ line: 7, path: "/api/mobile/version.json" },
			{ line: 8, path: "/api/health" },
		],
	);
});

test("normalizeRoutePath handles Fastify merged radix parameter nodes (:a|:b) without truncation", () => {
	assert.equal(
		normalizeRoutePath("/api/patients/:patientId|:id/consents"),
		"/api/patients/:param/consents",
	);
	assert.equal(
		normalizeRoutePath("/api/inventory/:organizationId|:itemId/rules/:serviceId|:ruleId"),
		"/api/inventory/:param/rules/:param",
	);
	assert.equal(
		normalizeRoutePath("/api/clinical/implants/:installationId|:patientId|:id/passport"),
		"/api/clinical/implants/:param/passport",
	);
	assert.equal(
		normalizeRoutePath("/api/communications/outbox${query}"),
		"/api/communications/outbox",
	);
	assert.equal(normalizeRoutePath("/api/a//b/"), "/api/a/b");
	assert.equal(normalizeRoutePath("/api/nested///items/"), "/api/nested/items");
	assert.equal(normalizeRoutePath("https://clinic.local/api//health/"), "https://clinic.local/api/health");
});

test("parseFastifyRouteTree + normalizeRoutePath accurately reconstructs live Fastify routes with merged params", () => {
	const tree = [
		"└── /api/",
		"    ├── patients",
		"    │   ├──  (GET, HEAD, POST)",
		"    │   └── /:patientId|:id",
		"    │       ├──  (GET, HEAD, PUT, PATCH)",
		"    │       └── /consents (GET, HEAD, POST)",
		"    └── imaging/studies (GET, HEAD, POST)",
	].join("\n");

	const parsed = parseFastifyRouteTree(tree).filter((e) => e.method !== "HEAD");
	const keys = parsed.map((e) => `${e.method} ${normalizeRoutePath(e.routePath)}`).sort();

	assert.deepEqual(keys, [
		"GET /api/imaging/studies",
		"GET /api/patients",
		"GET /api/patients/:param",
		"GET /api/patients/:param/consents",
		"PATCH /api/patients/:param",
		"POST /api/imaging/studies",
		"POST /api/patients",
		"POST /api/patients/:param/consents",
		"PUT /api/patients/:param",
	]);
});

test("clientUsageIn resolves default-param fetch wrappers, external probes, and useClinicMutation dynamic endpoints", () => {
	const source = [
		"function useClinicMutation(opts: { endpoint: string | ((i: any) => string); method: string }) {",
		"  return {",
		"    mutateAsync: (input: any) => {",
		'      const url = typeof opts.endpoint === "function" ? opts.endpoint(input) : opts.endpoint;',
		"      return fetch(url, { method: opts.method });",
		"    },",
		"  };",
		"}",
		"class ModelStore {",
		"  constructor(private readonly fetchFn: typeof fetch = (input, init) => fetch(input, init)) {}",
		"}",
		"async function probeExternal(host: string, port: number, baseUrl: string) {",
		"  await fetch(`http://${host}:${port}`, { method: 'HEAD' });",
		"  await fetch(`${baseUrl}/odata/standard.odata/$metadata`, { method: 'GET' });",
		"}",
		"function useScheduleDrafts(staffId: string, chairId: string) {",
		'  const workingHoursMutation = useClinicMutation({ endpoint: (input: { endpoint: string }) => input.endpoint, method: "PUT" });',
		"  void workingHoursMutation.mutateAsync({ endpoint: `/api/settings/staff/${staffId}/working-hours` });",
		"  void workingHoursMutation.mutateAsync({ endpoint: `/api/settings/chairs/${chairId}/working-hours` });",
		"}",
		"async function fetchWithAbort(url: string, init: RequestInit = {}) {",
		"  const controller = new AbortController();",
		"  return fetch(url, { ...init, signal: controller.signal });",
		"}",
		"async function callWrapped() {",
		'  await fetchWithAbort("/api/system/persistence/verify", { cache: "no-store" });',
		'  await fetchWithAbort("/api/speech/polish-transcript", { method: "POST" });',
		"}",
	].join("\n");

	const res = clientUsageIn("dynamicResolversSample.ts", source);
	assert.equal(
		res.unresolved.length,
		0,
		`Expected 0 unresolved fetches, got ${JSON.stringify(res.unresolved)}`,
	);
	assert.deepEqual(
		res.calls.map((c) => `${c.method} ${c.path}`).sort(),
		[
			"GET /api/system/persistence/verify",
			"POST /api/speech/polish-transcript",
			"PUT /api/settings/chairs/:param/working-hours",
			"PUT /api/settings/staff/:param/working-hours",
		],
	);
});

test("classifySurface distinguishes Class A external/system surfaces from internal CRM screens", () => {
	assert.notEqual(classifySurface("/api/system/metrics"), surfaceInternal);
	assert.notEqual(classifySurface("/api/telegram/health"), surfaceInternal);
	assert.notEqual(classifySurface("/api/fleet/heartbeat"), surfaceInternal);
	assert.notEqual(classifySurface("/api/mobile/publish"), surfaceInternal);
	assert.notEqual(classifySurface("/api/photo-bridge/presign-put"), surfaceInternal);
	assert.notEqual(classifySurface("/api/telegram/loyalty/nps"), surfaceInternal);
	assert.notEqual(classifySurface("/api/telegram/family/confirm-booking"), surfaceInternal);
	assert.notEqual(classifySurface("/api/demo/state"), surfaceInternal);
	assert.notEqual(classifySurface("/api/bots/test-incoming"), surfaceInternal);
	assert.notEqual(classifySurface("/api/licensing/subscription"), surfaceInternal);
	assert.notEqual(classifySurface("/api/radiology/*"), surfaceInternal);
	assert.notEqual(classifySurface("/api/network/lan-standby/heartbeat"), surfaceInternal);
	// Control-Plane / Internal Telegram supervisor & post-op evaluator routes (H-57E-Gate)
	assert.notEqual(classifySurface("/api/telegram/supervisor/status"), surfaceInternal);
	assert.notEqual(classifySurface("/api/telegram/supervisor/bots/:param/health"), surfaceInternal);
	assert.notEqual(classifySurface("/api/telegram/supervisor/bots/:param/reload"), surfaceInternal);
	assert.notEqual(classifySurface("/api/telegram/surveys/evaluate-post-op"), surfaceInternal);

	// Genuine internal screens MUST stay classified as internal
	assert.equal(classifySurface("/api/patients"), surfaceInternal);
	assert.equal(classifySurface("/api/telegram/loyalty/retention-radar"), surfaceInternal);
	assert.equal(classifySurface("/api/supply/suppliers"), surfaceInternal);
});

test("live repository topology indexes web, electron, android, cloud-relay, bin, n8n and excludes deleted H-57B part 2 aliases", () => {
	const server = getCachedLiveServer();
	const client = getCachedLiveClient();

	assert.ok(client.surfaceCounts, "collectClientUsage must expose surfaceCounts");
	assert.ok(client.surfaceCounts.web > 1000, "web surface must be scanned");
	assert.ok(client.surfaceCounts.electron > 10, "electron surface must be scanned");
	assert.ok(client.surfaceCounts.android >= 1, "android native surface must be scanned");
	assert.ok(client.surfaceCounts.cloudRelay >= 5, "apps/cloud-relay/src surface must be scanned");
	assert.ok(client.surfaceCounts.cliAndPackages >= 2, "bin and n8n package surfaces must be scanned");

	// Cloud-relay reference captured
	assert.ok(
		client.references.some(
			(r) => !r.fromTest && r.file.startsWith("apps/cloud-relay/src/") && r.path === "/api/health",
		),
		"apps/cloud-relay/src references must be captured",
	);

	// bin/clinic-lan-node.mjs and n8n callers captured
	assert.ok(
		client.references.some(
			(r) => !r.fromTest && r.file === "bin/clinic-lan-node.mjs" && r.path === "/api/network/lan-mesh/handshake",
		),
		"bin/clinic-lan-node.mjs lan-mesh references must be captured",
	);
	assert.ok(
		client.calls.some(
			(c) =>
				!c.fromTest &&
				c.file.startsWith("packages/n8n-nodes-dente/") &&
				c.method === "POST" &&
				c.path === "/api/acquiring/payments",
		),
		"packages/n8n-nodes-dente callers must be captured as typed calls",
	);

	// Unresolved production fetches tightened <= 16 and 0 unparsed methods
	const prodCalls = client.calls.filter((c) => !c.fromTest);
	const prodUnresolved = client.unresolved.filter((u) => !u.fromTest);
	assert.equal(prodCalls.filter((c) => c.method === null).length, 0);
	assert.ok(
		prodUnresolved.length <= 16,
		`Expected <= 16 unresolved dynamic fetches, got ${prodUnresolved.length}`,
	);

	// Deleted H-57B part 2 2FP aliases must no longer exist in server routes
	const topology = getCachedLiveTopology();
	const keys = new Set(topology.map((e) => e.key));
	const deletedAliases = [
		"GET /api/radiology/studies",
		"POST /api/imaging/studies/:param/measurements",
		"PATCH /api/imaging/studies/:param/bind-tooth",
		"PATCH /api/imaging/studies/:param/bind-visit",
		"POST /api/sanpin/autoclave/cycles",
		"GET /api/sanpin/sterilization/cycles",
		"GET /api/pricelists",
		"POST /api/services/batch-reprice",
		"PATCH /api/clinical/lab-orders/batch-status",
		"POST /api/clinical/lab-orders/batch-status",
		"PUT /api/clinical/lab-orders/:param/status",
		"PUT /api/lab/orders/:param/status",
	];
	for (const alias of deletedAliases) {
		assert.equal(
			keys.has(alias),
			false,
			`Deleted 2FP alias still registered on server: ${alias}`,
		);
	}
	assert.ok(
		keys.has("POST /api/sanpin/sterilization/autoclave-import"),
		"Canonical autoclave-import route must be registered under /api/sanpin/sterilization/",
	);
});

test("H-57B part 3: deleted 2FP lab & egisz/outbox aliases are removed while canonical routes remain registered", () => {
	const server = collectServerRoutes();
	const keys = new Set(server.routes.map((r) => `${r.method} ${r.path}`));
	const deletedPart3Aliases = [
		"GET /api/clinical/lab-orders",
		"POST /api/clinical/lab-orders",
		"PUT /api/clinical/lab-orders/:param",
		"DELETE /api/clinical/lab-orders/:param",
		"PATCH /api/clinical/lab-orders/:param",
		"PATCH /api/clinical/lab-orders/:param/status",
		"GET /api/clinical/lab-orders/:param/items",
		"POST /api/clinical/lab-orders/:param/items",
		"PUT /api/clinical/lab-orders/:param/items/:param",
		"DELETE /api/clinical/lab-orders/:param/items/:param",
		"GET /api/clinical/lab-orders/:param/events",
		"POST /api/clinical/lab-orders/:param/events",
		"GET /api/clinical/lab-orders/:param/warranty-passport",
		"POST /api/clinical/lab-orders/:param/warranty-passport",
		"POST /api/clinical/lab-orders/:param/pipeline-stage",
		"POST /api/lab-orders/:param/pay",
		"POST /api/clinical/lab-orders/:param/pay",
		"POST /api/lab-orders/:param/mark-installed",
		"POST /api/clinical/lab-orders/:param/mark-installed",
		"POST /api/clinical/egisz/outbox/dispatch",
		"POST /api/clinical/egisz/outbox/sync-status",
		"GET /api/clinical/egisz/outbox/status",
		"GET /api/clinical/egisz/outbox/:param/receipt",
	];
	for (const alias of deletedPart3Aliases) {
		assert.equal(
			keys.has(alias),
			false,
			`Deleted H-57B part 3 2FP alias still registered on server: ${alias}`,
		);
	}
	const canonicalRoutes = [
		"GET /api/lab/orders",
		"POST /api/lab/orders",
		"PUT /api/lab/orders/:param",
		"DELETE /api/lab/orders/:param",
		"PATCH /api/lab/orders/:param",
		"PATCH /api/lab/orders/:param/status",
		"GET /api/lab/orders/:param/items",
		"POST /api/lab/orders/:param/items",
		"PUT /api/lab/orders/:param/items/:param",
		"DELETE /api/lab/orders/:param/items/:param",
		"GET /api/lab/orders/:param/events",
		"POST /api/lab/orders/:param/events",
		"GET /api/lab/orders/:param/warranty-passport",
		"POST /api/lab/orders/:param/warranty-passport",
		"POST /api/lab/orders/:param/pipeline-stage",
		"POST /api/lab/orders/:param/pay",
		"POST /api/lab/orders/:param/mark-installed",
		"POST /api/egisz/outbox/dispatch",
		"POST /api/egisz/outbox/sync-status",
		"GET /api/egisz/outbox/status",
		"GET /api/egisz/outbox/:param/receipt",
	];
	for (const canonical of canonicalRoutes) {
		assert.ok(
			keys.has(canonical),
			`Canonical route missing on server: ${canonical}`,
		);
	}
});

test("H-57B part 3b: deleted 2FP schedule, telephony, staff, recall, sbp, tasks, cash & document-templates aliases are not registered in createDenteApiApp()", () => {
	const deletedPart3bAliases = [
		// Appointments / schedule
		"GET /api/schedule",
		"PUT /api/appointments/:param",
		"PUT /api/schedule/appointments/:param",
		"PATCH /api/schedule/appointments/:param",
		"PUT /api/appointments/:param/status",
		"PUT /api/schedule/appointments/:param/status",
		"PATCH /api/schedule/appointments/:param/status",
		// Telephony non-webhook :organizationId aliases & /outbound
		"GET /api/telephony/:param/missed-calls",
		"GET /api/telephony/:param/calls",
		"PATCH /api/telephony/:param/calls/:param",
		"POST /api/telephony/:param/calls/:param/transcript",
		"POST /api/telephony/:param/outbound-call",
		"POST /api/telephony/:param/outbound",
		"POST /api/telephony/outbound",
		"POST /api/telephony/:param/sip/credentials",
		"GET /api/telephony/:param/sip/status",
		"POST /api/telephony/:param/sip/failover",
		"POST /api/telephony/:param/asterisk/ami-event",
		"POST /api/telephony/:param/sip/transfer",
		"GET /api/telephony/:param/lookup",
		"GET /api/telephony/:param/lookup-caller",
		"POST /api/telephony/:param/calls/answer",
		"POST /api/telephony/:param/calls/end",
		"POST /api/telephony/:param/calls/cleanup-stale",
		"POST /api/telephony/calls/cleanup-stale",
		"GET /api/telephony/:param/recordings/:param/stream",
		"GET /api/telephony/:param/recordings/:param",
		"POST /api/telephony/:param/providers/:param/click-to-call",
		"POST /api/telephony/:param/providers/:param/probe",
		// Other 0-caller / test-only 2FP aliases (05C L69)
		"GET /api/my-earnings",
		"POST /api/billing/sbp/verify-payload",
		"PATCH /api/patients/recall-candidates/:param/status",
		"POST /api/patients/recall-candidates/:param/status",
		"POST /api/recalls/:param/status",
		"DELETE /api/staff/:param",
		"PUT /api/clinical/tasks/:param",
		"GET /api/documents/templates",
		"GET /api/documents/templates/:param",
		"POST /api/cash/refund",
		// 2FP deleted dead WebRTC SIP credential generator (Часть 14.3)
		"POST /api/telephony/sip/credentials",
	];

	const canonicalRoutes = [
		"GET /api/appointments",
		"PATCH /api/appointments/:param",
		"PATCH /api/appointments/:param/status",
		"GET /api/telephony/missed-calls",
		"GET /api/telephony/calls",
		"PATCH /api/telephony/calls/:param",
		"POST /api/telephony/calls/:param/transcript",
		"POST /api/telephony/outbound-call",
		"GET /api/telephony/sip/status",
		"POST /api/telephony/sip/failover",
		"POST /api/telephony/asterisk/ami-event",
		"POST /api/telephony/sip/transfer",
		"GET /api/telephony/lookup",
		"POST /api/telephony/calls/answer",
		"POST /api/telephony/calls/end",
		"GET /api/telephony/recordings/:param/stream",
		"GET /api/telephony/recordings/:param",
		"POST /api/telephony/providers/:param/click-to-call",
		"POST /api/telephony/providers/:param/probe",
		// External webhooks with :organizationId remain registered
		"POST /api/telephony/:param/webhook",
		"POST /api/telephony/:param/webhook/async",
		"POST /api/telephony/:param/sms/webhook",
		"POST /api/telephony/:param/providers/:param/webhook",
		// Canonical endpoints for other domains
		"GET /api/doctor/my-earnings",
		"POST /api/sbp/verify-payload",
		"PATCH /api/recalls/:param/status",
		"DELETE /api/settings/staff/:param",
		"PATCH /api/clinical/tasks/:param",
		"GET /api/clinical/tasks",
		"GET /api/document-templates",
		"GET /api/document-templates/:param",
		"POST /api/cashbox/refund",
	];

	// 1. Static server AST check
	const server = collectServerRoutes();
	const staticKeys = new Set(server.routes.map((r) => `${r.method} ${r.path}`));
	for (const alias of deletedPart3bAliases) {
		assert.equal(
			staticKeys.has(alias),
			false,
			`Deleted H-57B part 3b 2FP alias still in static server routes: ${alias}`,
		);
	}

	// 2. Live createDenteApiApp() route table check
	const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
	const serverTsUrl = pathToFileURL(path.join(repoRoot, "apps", "api", "src", "server.ts")).href;
	const censusUrl = pathToFileURL(path.join(repoRoot, "scripts", "lib", "api-route-census.mjs")).href;
	const marker = "__H57B3B_LIVE_ROUTES__";
	const loader = [
		`import { randomUUID } from "node:crypto";`,
		`import { clearDevelopmentEscapes, collectRouteTable } from ${JSON.stringify(censusUrl)};`,
		`await clearDevelopmentEscapes();`,
		`process.env.NODE_ENV = "development";`,
		`if (!process.env.AUTH_TOKEN_SECRET?.trim()) process.env.AUTH_TOKEN_SECRET = "h57b3b-" + randomUUID();`,
		`const mod = await import(${JSON.stringify(serverTsUrl)});`,
		`const app = await mod.createDenteApiApp({ startTelegramWorker: false, startCommunicationWorker: false, startMigrationWorker: false });`,
		`await app.ready();`,
		`const table = collectRouteTable(app);`,
		`await app.close();`,
		`process.stdout.write(${JSON.stringify(marker)} + JSON.stringify(table) + ${JSON.stringify(marker)});`,
		`process.exit(0);`,
	].join("\n");

	const rawOut = execFileSync(
		process.execPath,
		["--max-old-space-size=2048", "--import", "tsx", "--input-type=module", "-e", loader],
		{
			cwd: repoRoot,
			encoding: "utf8",
			maxBuffer: 16 * 1024 * 1024,
			stdio: ["ignore", "pipe", "pipe"],
		},
	);
	const startIdx = rawOut.indexOf(marker);
	const endIdx = rawOut.lastIndexOf(marker);
	assert.ok(startIdx >= 0 && endIdx > startIdx, "Failed to collect live routes from createDenteApiApp()");
	const liveTable = JSON.parse(rawOut.slice(startIdx + marker.length, endIdx));
	const liveKeys = new Set(
		liveTable
			.filter((entry) => entry.method !== "HEAD")
			.map((entry) => `${entry.method} ${normalizeRoutePath(entry.routePath)}`),
	);

	for (const alias of deletedPart3bAliases) {
		assert.equal(
			liveKeys.has(alias),
			false,
			`Deleted H-57B part 3b 2FP alias still registered in createDenteApiApp(): ${alias}`,
		);
	}
	for (const canonical of canonicalRoutes) {
		assert.ok(
			liveKeys.has(canonical),
			`Canonical route missing in createDenteApiApp(): ${canonical}`,
		);
	}
});

test("KNOWN_DEAD_ROUTES и MAX_MULTIPLE_IMPLEMENTATIONS в scripts/check-route-callers.mjs не растут и соответствуют 05C", () => {
	// BOY-SCOUT CONTRACT (8bf / 05C / ЧАСТЬ 16):
	// 1. НИКОГДА не дописывайте новые маршруты-сироты в KNOWN_DEAD_ROUTES, чтобы заглушить гейт!
	// 2. Нашли лишний 2FP-алиас или недовязанный роут -> подключите *Api.ts + UI (или удалите клон через 2FP)
	//    и попутно сожгите 1..5 соседних сирот из 05C, скрутив этот потолок (159) вниз.
	// 3. Не размножайте дублирующие fetch() мимо *Api.ts — потолок дублей (321) движется только вниз!
	const deadSet = loadKnownDeadRoutes();
	const maxMulti = loadMaxMultipleImplementations();

	assert.equal(
		deadSet.size,
		0,
		`KNOWN_DEAD_ROUTES нарушил храповик (цель 0, стало ${deadSet.size}). ` +
			"Запрещено добавлять маршруты в KNOWN_DEAD_ROUTES! Подключи *Api.ts + UI или удали дубль по 2FP (05C).",
	);
	assert.ok(
		maxMulti !== null && maxMulti <= 226,
		`MAX_MULTIPLE_IMPLEMENTATIONS нарушил храповик (потолок 226, стало ${maxMulti}). ` +
			"Запрещено поднимать потолок клиентских дублей — консолидируй вызовы в *Api.ts (05C H-57C)!",
	);

	for (const routeKey of deadSet) {
		const spaceIdx = routeKey.indexOf(" ");
		assert.ok(spaceIdx > 0, `Некорректный формат ключа в KNOWN_DEAD_ROUTES: ${routeKey}`);
		const routePath = routeKey.slice(spaceIdx + 1);
		assert.equal(
			classifySurface(routePath),
			surfaceInternal,
			`Внешний/служебный маршрут ${routeKey} не должен висеть в KNOWN_DEAD_ROUTES — его поверхность: ${classifySurface(routePath)}`,
		);
		assert.ok(
			!/:[A-Za-z_]+\|/.test(routePath),
			`Неквалифицированный объединённый параметр Fastify в KNOWN_DEAD_ROUTES: ${routeKey}`,
		);
	}
});

test("Клиентские дубли вызовов не превышают потолок H-57C (<= MAX_MULTIPLE_IMPLEMENTATIONS)", () => {
	const server = getCachedLiveServer();
	const client = getCachedLiveClient();
	const topology = getCachedLiveTopology();
	const maxMulti = loadMaxMultipleImplementations() ?? 324;
	const multi = topology
		.map((entry) => ({ entry, sites: callSitesOf(entry) }))
		.filter((row) => row.sites.length > 1)
		.sort((a, b) => b.sites.length - a.sites.length);

	const offenders = multi
		.slice(0, 10)
		.map((r) => `  - ${r.sites.length}x ${r.entry.key} (сервер: ${r.entry.where}; пример вызова: ${r.sites[0]?.file}:${r.sites[0]?.line})`)
		.join("\n");

	assert.ok(
		multi.length <= maxMulti,
		`ПЛОДЯТСЯ ДУБЛИ ПРОВОДОВ НА КЛИЕНТЕ (${multi.length} > лимита ${maxMulti})!\n` +
			"БОЙСКАУТ-НАКАЗ (8bf / 05C H-57C): не пиши новый прямой fetch() в компоненте/хуке — переиспользуй или вынеси в 1 канонический *Api.ts фасад!\n" +
			`Топ-10 разбросанных маршрутов:\n${offenders}`,
	);
});

test("H-57E-Gate (ROT-034): extractExportedApiFunctions & collectZeroUiApiExports handle all 5+ AST reachability cases", () => {
	// 0. extractExportedApiFunctions ignores types/interfaces/non-fn consts, captures fn/arrow/re-exported local fns
	const sampleApiSrc = [
		"export interface ToothDto { id: string; }",
		"export type ToothState = 'healthy' | 'caries';",
		"export const toothSchema = { parse: (v: unknown) => v };",
		"export function directFn() { return 1; }",
		"export async function asyncFn() { return 2; }",
		"export const arrowFn = (id: string) => id;",
		"export const exprFn = function (id: string) { return id; };",
		"function internalNamed() { return 3; }",
		"export { internalNamed as aliasedFn, type ToothDto as ToothDtoAlias };",
	].join("\n");
	const extracted = extractExportedApiFunctions("services/odontogramApiClient.ts", sampleApiSrc);
	assert.deepEqual(
		extracted.map((e) => e.name).sort(),
		["aliasedFn", "arrowFn", "asyncFn", "directFn", "exprFn"],
	);

	// 1. Direct mounted UI + odontogramApiClient + import * as ns + alias + lazyWithRetry + directory barrel ./dir -> ./dir/index.ts
	const richVirtualTree = {
		"main.tsx": [
			'import { lazyWithRetry } from "./lib/lazyWithRetry";',
			'const LazyStudio = lazyWithRetry(() => import("./components/StudioModal.js").then((m) => ({ default: m.StudioModal })));',
			"export const boot = () => LazyStudio;",
		].join("\n"),
		"lib/lazyWithRetry.ts": "export function lazyWithRetry<T>(loader: () => Promise<T>) { return loader; }",
		"components/StudioModal.tsx": [
			'import * as odoApi from "../services/odontogramApiClient.js";',
			'import { aliasedLive as localLive } from "../services/barrel";',
			'import { runPanel } from "./panelDir";',
			"export function StudioModal() { odoApi.fetchToothConnectionsApi(); localLive(); runPanel(); }",
		].join("\n"),
		"components/panelDir/index.ts": 'export { runPanel } from "./PanelView";',
		"components/panelDir/PanelView.tsx": [
			'import { fetchStaffListApi } from "@/services/authApi";',
			"export function runPanel() { return fetchStaffListApi(); }",
		].join("\n"),
		"services/barrel/index.ts": 'export { liveViaBarrel as aliasedLive } from "../patientsApi";',
		"services/odontogramApiClient.ts": [
			"export type ConnectionDto = { ok: boolean };",
			"export async function fetchToothConnectionsApi() { return true; }",
			"export async function deadOdontogramWrapper() { return false; }",
		].join("\n"),
		"services/patientsApi.ts": [
			"export const liveViaBarrel = () => fetch('/api/patients');",
			"export const onlyTestWrapper = () => fetch('/api/patients/test-only');",
			"export const onlyOrphanWrapper = () => fetch('/api/patients/orphan');",
		].join("\n"),
		"services/authApi.ts": [
			"export function isAuthStaffMember(v: unknown): boolean { return Boolean(v); }",
			"function parseStaffListPayload(rows: unknown[]) { return rows.filter(isAuthStaffMember); }",
			"export async function fetchStaffListApi() { return parseStaffListPayload([]); }",
			"export async function deadAuthHelper() { return false; }",
			"export async function deadAuthCaller() { return deadAuthHelper(); }",
		].join("\n"),
		"services/__tests__/patientsApi.test.ts": [
			'import { onlyTestWrapper } from "../patientsApi";',
			"onlyTestWrapper();",
		].join("\n"),
		"components/UnmountedOrphan.tsx": [
			'import { onlyOrphanWrapper } from "../services/patientsApi";',
			"export function UnmountedOrphan() { return onlyOrphanWrapper(); }",
		].join("\n"),
	};

	const report = collectZeroUiApiExports({
		readFileOverride: richVirtualTree,
		includeApiClients: true,
		classifyReasons: true,
	});
	assert.equal(report.totalExports, 9);
	assert.equal(report.liveDirectCount, 3);
	assert.equal(report.liveTransitiveCount, 1); // isAuthStaffMember via parseStaffListPayload <- fetchStaffListApi
	assert.deepEqual(
		report.zeroUiExports.map((e) => ({ file: e.file, name: e.name, reason: e.reason })),
		[
			{ file: "services/authApi.ts", name: "deadAuthHelper", reason: "only_dead_api_callers" },
			{ file: "services/authApi.ts", name: "deadAuthCaller", reason: "no_callers" },
			{ file: "services/odontogramApiClient.ts", name: "deadOdontogramWrapper", reason: "no_callers" },
			{ file: "services/patientsApi.ts", name: "onlyTestWrapper", reason: "only_test_callers" },
			{ file: "services/patientsApi.ts", name: "onlyOrphanWrapper", reason: "only_unmounted_ui_callers" },
		],
	);
});

test("H-57E-Gate (ROT-034): checkRouteOrphanDiffRegression blocks ANTI_POTEMKIN_ZERO_UI_API_EXPORT & MAX_ZERO_UI_CALLER_API_EXPORTS inflation", () => {
	const makeDiff = (file, addedLine) =>
		[
			`diff --git a/${file} b/${file}`,
			"--- a/" + file,
			"+++ b/" + file,
			"@@ -1,0 +1,1 @@",
			`+${addedLine}`,
		].join("\n");

	// 1. Inflating MAX_ZERO_UI_CALLER_API_EXPORTS (100 -> 101) MUST BLOCK; shrinking (100 -> 90) MUST PASS
	assert.equal(extractMaxZeroUiApiExports("const MAX_ZERO_UI_CALLER_API_EXPORTS = 50;"), 50);
	const beforeCapScript = "const MAX_ZERO_UI_CALLER_API_EXPORTS = 100;\n";
	const inflatedCapScript = "const MAX_ZERO_UI_CALLER_API_EXPORTS = 101;\n";
	const shrunkCapScript = "const MAX_ZERO_UI_CALLER_API_EXPORTS = 90;\n";

	const capDiff = makeDiff("scripts/check-route-callers.mjs", "const MAX_ZERO_UI_CALLER_API_EXPORTS = 101;");
	const inflatedViolations = checkRouteOrphanDiffRegression(capDiff, {
		readBefore: () => beforeCapScript,
		readAfter: () => inflatedCapScript,
		skipLiveRouteCallers: true,
	});
	assert.equal(inflatedViolations.length, 1);
	assert.equal(inflatedViolations[0]?.pattern.rule, "ANTI_ORPHAN_ROUTE_RATCHET_INFLATION");

	const shrunkViolations = checkRouteOrphanDiffRegression(capDiff, {
		readBefore: () => beforeCapScript,
		readAfter: () => shrunkCapScript,
		skipLiveRouteCallers: true,
	});
	assert.deepEqual(shrunkViolations, []);

	// 2. Adding a new Potemkin *Api.ts export with 0 live UI callers in staged diff MUST BLOCK
	const baseVirtualFiles = {
		"main.tsx": 'import { App } from "./App"; export const boot = () => App();',
		"App.tsx": 'import { existingLiveApi } from "./services/demoApi"; export function App() { return existingLiveApi(); }',
		"services/demoApi.ts": "export async function existingLiveApi() { return 1; }",
	};
	const potemkinApiAfter = [
		"export async function existingLiveApi() { return 1; }",
		"export async function newPotemkinApi() { return 2; }",
	].join("\n");

	const potemkinDiff = makeDiff("apps/web/src/services/demoApi.ts", "export async function newPotemkinApi() { return 2; }");
	const potemkinViolations = checkRouteOrphanDiffRegression(potemkinDiff, {
		readBefore: (f) => (f === "apps/web/src/services/demoApi.ts" ? baseVirtualFiles["services/demoApi.ts"] : ""),
		readAfter: (f) => (f === "apps/web/src/services/demoApi.ts" ? potemkinApiAfter : ""),
		skipLiveRouteCallers: true,
		zeroUiVirtualFiles: baseVirtualFiles,
	});
	assert.equal(potemkinViolations.length, 1);
	assert.equal(potemkinViolations[0]?.pattern.rule, "ANTI_POTEMKIN_ZERO_UI_API_EXPORT");
	assert.equal(potemkinViolations[0]?.codeSnippet, "export ... newPotemkinApi");

	// 3. Adding a new *Api.ts export WITH a mounted UI caller in the same commit MUST PASS
	const wiredAppAfter = [
		'import { existingLiveApi, newWiredApi } from "./services/demoApi";',
		"export function App() { existingLiveApi(); return newWiredApi(); }",
	].join("\n");
	const wiredApiAfter = [
		"export async function existingLiveApi() { return 1; }",
		"export async function newWiredApi() { return 2; }",
	].join("\n");
	const wiredDiff = [
		makeDiff("apps/web/src/services/demoApi.ts", "export async function newWiredApi() { return 2; }"),
		makeDiff("apps/web/src/App.tsx", "export function App() { existingLiveApi(); return newWiredApi(); }"),
	].join("\n");
	const wiredViolations = checkRouteOrphanDiffRegression(wiredDiff, {
		readBefore: (f) =>
			f === "apps/web/src/services/demoApi.ts"
				? baseVirtualFiles["services/demoApi.ts"]
				: baseVirtualFiles["App.tsx"],
		readAfter: (f) =>
			f === "apps/web/src/services/demoApi.ts" ? wiredApiAfter : wiredAppAfter,
		skipLiveRouteCallers: true,
		zeroUiVirtualFiles: baseVirtualFiles,
	});
	assert.deepEqual(wiredViolations, []);

	// 4. Fast-path: commits NOT touching services/**/*Api(Client)?.ts must skip Potemkin scan cleanly (0ms)
	let scanCalled = false;
	const unrelatedDiff = makeDiff("apps/web/src/components/Button.tsx", "export const x = 1;");
	const unrelatedViolations = checkRouteOrphanDiffRegression(unrelatedDiff, {
		readBefore: () => "",
		readAfter: () => "export const x = 1;",
		skipLiveRouteCallers: true,
		evaluateZeroUiApiExports: () => {
			scanCalled = true;
			return { zeroUiExports: [] };
		},
	});
	assert.equal(scanCalled, false, "Fast-path must not run collectZeroUiApiExports on unrelated diffs");
	assert.deepEqual(unrelatedViolations, []);

	// 5. Adding newApi + ONLY a test or ONLY an unmounted orphan modal MUST BLOCK
	const orphanAndTestDiff = [
		makeDiff("apps/web/src/services/demoApi.ts", "export async function onlyOrphanAndTestApi() { return 3; }"),
		makeDiff("apps/web/src/components/OrphanModal.tsx", "export function OrphanModal() { return onlyOrphanAndTestApi(); }"),
		makeDiff("apps/web/src/services/__tests__/demoApi.test.ts", "onlyOrphanAndTestApi();"),
	].join("\n");
	const orphanTestViolations = checkRouteOrphanDiffRegression(orphanAndTestDiff, {
		readBefore: (f) => (f === "apps/web/src/services/demoApi.ts" ? baseVirtualFiles["services/demoApi.ts"] : ""),
		readAfter: (f) => {
			if (f === "apps/web/src/services/demoApi.ts") {
				return `${baseVirtualFiles["services/demoApi.ts"]}\nexport async function onlyOrphanAndTestApi() { return 3; }\n`;
			}
			if (f === "apps/web/src/components/OrphanModal.tsx") {
				return 'import { onlyOrphanAndTestApi } from "../services/demoApi"; export function OrphanModal() { return onlyOrphanAndTestApi(); }';
			}
			if (f === "apps/web/src/services/__tests__/demoApi.test.ts") {
				return 'import { onlyOrphanAndTestApi } from "../demoApi"; onlyOrphanAndTestApi();';
			}
			return "";
		},
		skipLiveRouteCallers: true,
		zeroUiVirtualFiles: baseVirtualFiles,
	});
	assert.equal(orphanTestViolations.length, 1);
	assert.equal(orphanTestViolations[0]?.pattern.rule, "ANTI_POTEMKIN_ZERO_UI_API_EXPORT");

	// 6. Deleting an old *Api.ts file (2FP cleanup) or renaming a file MUST NOT crash with ENOENT
	const deletedApiDiff = [
		"diff --git a/apps/web/src/services/legacyDeadApi.ts b/apps/web/src/services/legacyDeadApi.ts",
		"deleted file mode 100644",
		"--- a/apps/web/src/services/legacyDeadApi.ts",
		"+++ /dev/null",
		"@@ -1,1 +0,0 @@",
		"-export function deadFn() {}",
	].join("\n");
	const deletedViolations = checkRouteOrphanDiffRegression(deletedApiDiff, {
		readBefore: () => "export function deadFn() {}",
		readAfter: () => null,
		skipLiveRouteCallers: true,
	});
	assert.deepEqual(deletedViolations, []);
});

test("H-57E-Gate (ROT-034): MAX_ZERO_UI_CALLER_API_EXPORTS ceiling matches live repository and does not inflate", () => {
	const ceiling = loadMaxZeroUiApiExports();
	const knownOutside = loadKnownOutsideZeroUiApiExports();
	assert.ok(
		ceiling !== null && ceiling <= 0,
		`MAX_ZERO_UI_CALLER_API_EXPORTS нарушил храповик (потолок <= 0, стало ${ceiling})`,
	);
	assert.ok(
		knownOutside.size <= 0,
		`KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS нарушил храповик (потолок 0, стало ${knownOutside.size})`,
	);
	for (const k of knownOutside) {
		assert.ok(
			!k.startsWith("apps/web/src/services/"),
			`services/ экспорт ${k} не должен лежать в KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS`,
		);
	}
	const report = collectZeroUiApiExports({ includeApiClients: true, scope: "all", classifyReasons: false });
	const servicesZero = report.zeroUiExports.filter((e) => e.file.startsWith("apps/web/src/services/"));
	const outsideZero = report.zeroUiExports.filter((e) => !e.file.startsWith("apps/web/src/services/"));
	assert.ok(
		servicesZero.length <= ceiling,
		`services/ превысил MAX_ZERO_UI_CALLER_API_EXPORTS (${servicesZero.length} > ${ceiling})`,
	);
	const outsideKeys = new Set(outsideZero.map((e) => `${e.file}::${e.name}`));
	const unexpectedOutside = [...outsideKeys].filter((k) => !knownOutside.has(k));
	assert.deepEqual(
		unexpectedOutside,
		[],
		`Обнаружены новые 0-UI экспорты вне services/: ${unexpectedOutside.join(", ")}`,
	);
	const staleOutside = [...knownOutside].filter((k) => !outsideKeys.has(k));
	assert.deepEqual(
		staleOutside,
		[],
		`Закрытые записи нужно удалить из KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS: ${staleOutside.join(", ")}`,
	);
});

test("ROT-034 v2: catches fake features/foo/potemkinApi.ts outside services/ and blocks ratchet inflation", () => {
	const virtualFiles = {
		"main.tsx": 'import { App } from "./App"; export const boot = () => App();',
		"App.tsx": 'import { liveFeature } from "./features/foo/liveApi"; export function App() { return liveFeature(); }',
		"features/foo/liveApi.ts": "export async function liveFeature() { return 1; }",
	};
	const potemkinAfter = "export async function deadOutsideFn() { return fetch('/api/demo'); }\n";
	const potemkinDiff = [
		"diff --git a/apps/web/src/features/foo/potemkinApi.ts b/apps/web/src/features/foo/potemkinApi.ts",
		"new file mode 100644",
		"--- /dev/null",
		"+++ b/apps/web/src/features/foo/potemkinApi.ts",
		"@@ -0,0 +1,1 @@",
		"+export async function deadOutsideFn() { return fetch('/api/demo'); }",
	].join("\n");

	// 1. Direct AST reachability catches it
	const directReport = collectZeroUiApiExports({
		readFileOverride: {
			...virtualFiles,
			"features/foo/potemkinApi.ts": potemkinAfter,
			"features/foo/__tests__/potemkinApi.test.ts": 'import { deadOutsideFn } from "../potemkinApi"; deadOutsideFn();',
		},
		includeApiClients: true,
		scope: "all",
		classifyReasons: true,
	});
	assert.deepEqual(
		directReport.zeroUiExports.map((e) => ({ file: e.file, name: e.name, reason: e.reason })),
		[{ file: "features/foo/potemkinApi.ts", name: "deadOutsideFn", reason: "only_test_callers" }],
	);

	// 2. Staged diff gate blocks new outside-services Potemkin export
	const violations = checkRouteOrphanDiffRegression(potemkinDiff, {
		readBefore: () => "",
		readAfter: () => potemkinAfter,
		skipLiveRouteCallers: true,
		zeroUiVirtualFiles: virtualFiles,
	});
	assert.equal(violations.length, 1);
	assert.equal(violations[0]?.pattern.rule, "ANTI_POTEMKIN_ZERO_UI_API_EXPORT");
	assert.equal(violations[0]?.file, "apps/web/src/features/foo/potemkinApi.ts");

	// 3. Inflating KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS blocks; shrinking passes
	const beforeSet = [
		"const KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS = new Set([",
		'\t"apps/web/src/lib/aApi.ts::oldDead",',
		"]);",
	].join("\n");
	const inflatedSet = [
		"const KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS = new Set([",
		'\t"apps/web/src/lib/aApi.ts::oldDead",',
		'\t"apps/web/src/features/foo/potemkinApi.ts::deadOutsideFn",',
		"]);",
	].join("\n");
	const shrunkSet = "const KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS = new Set([\n]);";
	assert.equal(extractKnownOutsideZeroUiApiExports(beforeSet).size, 1);

	const capDiff = [
		"diff --git a/scripts/check-route-callers.mjs b/scripts/check-route-callers.mjs",
		"--- a/scripts/check-route-callers.mjs",
		"+++ b/scripts/check-route-callers.mjs",
		"@@ -1,1 +1,2 @@",
		'+\t"apps/web/src/features/foo/potemkinApi.ts::deadOutsideFn",',
	].join("\n");
	const inflateViol = checkRouteOrphanDiffRegression(capDiff, {
		readBefore: () => beforeSet,
		readAfter: () => inflatedSet,
		skipLiveRouteCallers: true,
	});
	assert.equal(inflateViol.length, 1);
	assert.equal(inflateViol[0]?.pattern.rule, "ANTI_ORPHAN_ROUTE_RATCHET_INFLATION");

	const shrinkViol = checkRouteOrphanDiffRegression(capDiff, {
		readBefore: () => beforeSet,
		readAfter: () => shrunkSet,
		skipLiveRouteCallers: true,
	});
	assert.deepEqual(shrinkViol, []);

	// 4. Deleting KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS MUST be blocked (anti-reset guard)
	const deleteViol = checkRouteOrphanDiffRegression(capDiff, {
		readBefore: () => beforeSet,
		readAfter: () => "const MAX_ZERO_UI_CALLER_API_EXPORTS = 0;\n",
		skipLiveRouteCallers: true,
	});
	assert.equal(deleteViol.length, 1);
	assert.equal(deleteViol[0]?.pattern.rule, "ANTI_ORPHAN_ROUTE_RATCHET_INFLATION");

	// 5. One-time expanded-scope bootstrap passes ONLY when before lacked set & scope:"all" and had no services/ smuggle
	const headServicesOnly = [
		"const zeroUiApiReport = collectZeroUiApiExports({ includeApiClients: true });",
		"const MAX_ZERO_UI_CALLER_API_EXPORTS = 0;",
	].join("\n");
	const afterExpandedValid = [
		'const zeroUiApiReport = collectZeroUiApiExports({ includeApiClients: true, scope: "all" });',
		"const MAX_ZERO_UI_CALLER_API_EXPORTS = 0;",
		"const KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS = new Set([",
		'\t"apps/web/src/lib/legacyApi.ts::oldDead",',
		"]);",
	].join("\n");
	const bootstrapValidViol = checkRouteOrphanDiffRegression(capDiff, {
		readBefore: () => headServicesOnly,
		readAfter: () => afterExpandedValid,
		skipLiveRouteCallers: true,
	});
	assert.deepEqual(bootstrapValidViol, []);

	const afterExpandedSmuggle = afterExpandedValid.replace(
		"apps/web/src/lib/legacyApi.ts::oldDead",
		"apps/web/src/services/hiddenApi.ts::smuggled",
	);
	const bootstrapSmuggleViol = checkRouteOrphanDiffRegression(capDiff, {
		readBefore: () => headServicesOnly,
		readAfter: () => afterExpandedSmuggle,
		skipLiveRouteCallers: true,
	});
	assert.equal(bootstrapSmuggleViol.length, 1);
	assert.equal(bootstrapSmuggleViol[0]?.pattern.rule, "ANTI_ORPHAN_ROUTE_RATCHET_INFLATION");
	assert.equal(bootstrapSmuggleViol[0]?.lineNum, 4, "Dynamic lineNum must point to the exact offending entry line");

	// 6. Bootstrap from empty beforeText OR when scope:"all" already existed MUST be blocked
	const bootstrapEmptyViol = checkRouteOrphanDiffRegression(capDiff, {
		readBefore: () => "",
		readAfter: () => afterExpandedValid,
		skipLiveRouteCallers: true,
	});
	assert.equal(bootstrapEmptyViol.length, 1);
	const headAlreadyAll = headServicesOnly.replace("includeApiClients: true", 'includeApiClients: true, scope: "all"');
	const bootstrapAlreadyAllViol = checkRouteOrphanDiffRegression(capDiff, {
		readBefore: () => headAlreadyAll,
		readAfter: () => afterExpandedValid,
		skipLiveRouteCallers: true,
	});
	assert.equal(bootstrapAlreadyAllViol.length, 1);
});

test("routeRegistrationsIn unpacks static for-of loops, tuples, objects, nested loops, templates & guards dynamic arrays", () => {
	const source = [
		'const CANONICAL = "/api/lookup";',
		'const LOOKUP_PATHS = [CANONICAL, "/api/lookup-legacy"] as const;',
		"function registerAll(app: any) {",
		'  for (const path of LOOKUP_PATHS) {',
		'    defineTenantMutation(app, { method: "POST", path, handler });',
		"  }",
		'  for (const prefix of ["/api/nested/"] as const) {',
		'    defineTenantQuery(app, { path: `${prefix}/items`, handler });',
		"  }",
		'  for (const [method, path] of [["PUT", "/api/pair-a"], ["PATCH", "/api/pair-b"]] as const) {',
		"    defineTenantMutation(app, { method, path, handler });",
		"  }",
		'  for (const { method, path: routePath } of [{ method: "GET", path: "/api/obj-a" }, { method: "DELETE", path: "/api/obj-b" }] as const) {',
		"    defineTenantMutation(app, { method, path: routePath, handler });",
		"  }",
		'  const auditPaths = ["/api/audit/x", "/api/audit/y"];',
		'  const auditMethods = ["PUT", "DELETE"] as const;',
		"  for (const url of auditPaths) {",
		"    for (const method of auditMethods) {",
		"      definePublicRoute(app, { method, path: url, handler });",
		"    }",
		"  }",
		"  // Mixed literal + dynamic: only proven literal emitted",
		'  const dynVal = getRuntimePath();',
		'  for (const p of ["/api/mixed-ok", dynVal]) {',
		"    app.get(p, handler);",
		"  }",
		"  // Shadowed outer constant MUST NOT leak when iterable is dynamic",
		'  const path = "/api/outer-must-not-leak";',
		"  const runtimePaths = getRuntimePaths();",
		"  for (const path of runtimePaths) {",
		"    app.get(path, handler);",
		"  }",
		"  // Non-literal tuple / object elements must not crash or emit phantoms",
		"  for (const [m, p] of [[dynVal, dynVal], [\"POST\", \"/api/tuple-ok\"]] as const) {",
		"    definePublicRoute(app, { method: m, path: p, handler });",
		"  }",
		"}",
		"function siblingScope(app: any) {",
		"  // auditPaths is block-local to registerAll and MUST NOT leak here",
		"  for (const url of auditPaths) {",
		"    app.get(url, handler);",
		"  }",
		"}",
	].join("\n");

	const found = routeRegistrationsIn("loopSample.ts", source).map((r) => `${r.method} ${r.declaredPath}`);
	assert.deepEqual(found, [
		"POST /api/lookup",
		"POST /api/lookup-legacy",
		"GET /api/nested/items",
		"PUT /api/pair-a",
		"PATCH /api/pair-b",
		"GET /api/obj-a",
		"DELETE /api/obj-b",
		"PUT /api/audit/x",
		"DELETE /api/audit/x",
		"PUT /api/audit/y",
		"DELETE /api/audit/y",
		"GET /api/mixed-ok",
		"POST /api/tuple-ok",
	]);
	// Explicitly verify NO Cartesian leakage on tuple pairs and NO shadowed constant leakage
	assert.equal(found.includes("PATCH /api/pair-a"), false);
	assert.equal(found.includes("PUT /api/pair-b"), false);
	assert.equal(found.includes("GET /api/outer-must-not-leak"), false);

	// Cap guard: 80 literal paths capped at 64 without crashing
	const many = Array.from({ length: 80 }, (_, idx) => `"/api/cap/${idx}"`).join(", ");
	const capped = routeRegistrationsIn("capSample.ts", `for (const p of [${many}]) app.get(p, h);`);
	assert.equal(capped.length, 64);
});

test("Correlated url/method ternaries prevent Cartesian false match (pricelistCatalogStorage.ts:251 vs scan-and-import)", () => {
	// 1. Variable ternaries + negated condition + conditional init object
	const sample = [
		"async function sync(item: { id?: string }) {",
		'  const isExisting = Boolean(item.id);',
		'  const url = isExisting ? `/api/pricelist/${item.id}` : "/api/pricelist";',
		'  const method = isExisting ? "PUT" : "POST";',
		"  await fetch(url, { method });",
		'  const invMethod = !isExisting ? "POST" : "PUT";',
		"  await fetch(url, { method: invMethod });",
		'  await fetch(url, isExisting ? { method: "PUT" } : { method: "POST" });',
		"}",
		"async function staleReassign(flag: boolean) {",
		'  let url = flag ? "/api/a/1" : "/api/a";',
		'  const method = flag ? "PUT" : "POST";',
		'  url = "/api/other";',
		"  await fetch(url, { method });",
		"}",
	].join("\n");
	const parsed = clientUsageIn("correlatedFixture.ts", sample);
	const pairs = parsed.calls.map((c) => `${c.line}:${c.method} ${c.path}`).sort();
	assert.deepEqual(pairs, [
		"14:POST /api/a",
		"14:POST /api/a/1",
		"14:POST /api/other",
		"14:PUT /api/a",
		"14:PUT /api/a/1",
		"14:PUT /api/other",
		"5:POST /api/pricelist",
		"5:PUT /api/pricelist/:param",
		"7:POST /api/pricelist",
		"7:PUT /api/pricelist/:param",
		"8:POST /api/pricelist",
		"8:PUT /api/pricelist/:param",
	]);

	// 2. Live repo check: pricelistCatalogStorage.ts:251 must NOT match POST /api/pricelist/scan-and-import
	const topo = getCachedLiveTopology();
	const scanRoute = topo.find((e) => e.key === "POST /api/pricelist/scan-and-import");
	assert.ok(scanRoute, "POST /api/pricelist/scan-and-import must exist");
	assert.equal(
		scanRoute.callers.some((c) => c.file.includes("pricelistCatalogStorage.ts") && c.line === 251),
		false,
		"pricelistCatalogStorage.ts:251 must not falsely match POST /api/pricelist/scan-and-import",
	);
	assert.ok(
		scanRoute.callers.some((c) => c.file.includes("services/pricelistApi.ts")),
		"POST /api/pricelist/scan-and-import must still retain its real caller services/pricelistApi.ts",
	);
});

test("isApiServiceModulePath includes *Client.ts modules while excluding queryClient.ts", () => {
	assert.equal(isApiServiceModulePath("services/ai/modelManifestClient.ts", { includeApiClients: true, scope: "all" }), true);
	assert.equal(isApiServiceModulePath("features/demo/customClient.ts", { includeApiClients: true, scope: "all" }), true);
	assert.equal(isApiServiceModulePath("services/ai/modelManifestClient.ts", { includeApiClients: false, scope: "all" }), false);
	assert.equal(isApiServiceModulePath("lib/queryClient.ts", { includeApiClients: true, scope: "all" }), false);
	assert.equal(isApiServiceModulePath("services/queryClient.ts", { includeApiClients: true, scope: "all" }), false);
	assert.equal(isApiServiceModulePath("services/ai/__tests__/modelManifestClient.test.ts", { includeApiClients: true, scope: "all" }), false);
});
