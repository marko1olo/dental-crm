#!/usr/bin/env node

import assert from "node:assert/strict";
import test from "node:test";
import { loadKnownDeadRoutes, loadMaxMultipleImplementations } from "../check-staged-safety.mjs";
import { parseFastifyRouteTree } from "../lib/api-route-census.mjs";
import {
	buildTopology,
	callSitesOf,
	classifySurface,
	clientUsageIn,
	collectClientUsage,
	collectServerRoutes,
	extractNonJsApiReferences,
	normalizeRoutePath,
	surfaceInternal,
} from "../lib/route-topology.mjs";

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
	assert.notEqual(classifySurface("/api/radiology/*"), surfaceInternal);
	assert.notEqual(classifySurface("/api/network/lan-standby/heartbeat"), surfaceInternal);

	// Genuine internal screens MUST stay classified as internal
	assert.equal(classifySurface("/api/patients"), surfaceInternal);
	assert.equal(classifySurface("/api/telegram/loyalty/retention-radar"), surfaceInternal);
	assert.equal(classifySurface("/api/supply/suppliers"), surfaceInternal);
});

test("live repository topology indexes web, electron, android, cloud-relay, bin, n8n and excludes deleted H-57B part 2 aliases", () => {
	const server = collectServerRoutes();
	const client = collectClientUsage();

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
		client.references.some(
			(r) =>
				!r.fromTest &&
				r.file.startsWith("packages/n8n-nodes-dente/") &&
				r.path === "/api/acquiring/payments",
		),
		"packages/n8n-nodes-dente callers must be captured",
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
	const topology = buildTopology({
		routes: server.routes,
		calls: client.calls,
		references: client.references,
	});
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

test("KNOWN_DEAD_ROUTES и MAX_MULTIPLE_IMPLEMENTATIONS в scripts/check-route-callers.mjs не растут и соответствуют 05C", () => {
	// BOY-SCOUT CONTRACT (8bf / 05C / ЧАСТЬ 16):
	// 1. НИКОГДА не дописывайте новые маршруты-сироты в KNOWN_DEAD_ROUTES, чтобы заглушить гейт!
	// 2. Нашли лишний 2FP-алиас или недовязанный роут -> подключите *Api.ts + UI (или удалите клон через 2FP)
	//    и попутно сожгите 1..5 соседних сирот из 05C, скрутив этот потолок (494) вниз.
	// 3. Не размножайте дублирующие fetch() мимо *Api.ts — потолок дублей (324) движется только вниз!
	const deadSet = loadKnownDeadRoutes();
	const maxMulti = loadMaxMultipleImplementations();

	assert.ok(
		deadSet.size > 0 && deadSet.size <= 494,
		`KNOWN_DEAD_ROUTES нарушил храповик (потолок 494, стало ${deadSet.size}). ` +
			"Запрещено добавлять маршруты в KNOWN_DEAD_ROUTES! Подключи *Api.ts + UI или удали дубль по 2FP (05C).",
	);
	assert.ok(
		maxMulti !== null && maxMulti <= 324,
		`MAX_MULTIPLE_IMPLEMENTATIONS нарушил храповик (потолок 324, стало ${maxMulti}). ` +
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
	const server = collectServerRoutes();
	const client = collectClientUsage();
	const topology = buildTopology({
		routes: server.routes,
		calls: client.calls,
		references: client.references,
	});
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
