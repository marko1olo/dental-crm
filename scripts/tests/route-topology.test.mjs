#!/usr/bin/env node

import assert from "node:assert/strict";
import test from "node:test";
import {
	buildTopology,
	classifySurface,
	clientUsageIn,
	collectServerRoutes,
	propagatePluginPrefixes,
	propagatePluginPrefixesByExport,
	routeRegistrationsIn,
	surfaceInternal,
} from "../lib/route-topology.mjs";

test("routeRegistrationsIn extracts all 5 routeFactories.ts builders and raw Fastify verbs", () => {
	const source = [
		'const STAFF_BASE = "/api/staff";',
		'app.get("/api/raw/ping", handler);',
		'defineTenantQuery(app, { path: "/api/patients", permission: "patients.read", handler });',
		'defineTenantQuery(app, { method: "HEAD", path: "/api/patients/:id", permission: "patients.read", handler });',
		'defineTenantMutation(app, { method: "POST", path: `${STAFF_BASE}/invite`, permission: "staff.write", handler });',
		'defineStreamRoute(app, { method: "POST", path: "/api/clinical/ai/stream", permission: "clinical.read", handler });',
		'definePublicRoute(app, { method: "GET", path: "/api/public/ping", handler });',
		'defineWebhookRoute(app, { method: "POST", path: "/api/telegram/webhook", handler });',
		'// definePublicRoute(app, { method: "GET", path: "/api/never/comment", handler });',
		'const cached = cache.get("/api/never/map");',
	].join("\n");

	const registrations = routeRegistrationsIn("sampleRoute.ts", source).map(
		(entry) => `${entry.method} ${entry.declaredPath}`,
	);

	assert.deepEqual(registrations, [
		"GET /api/raw/ping",
		"GET /api/patients",
		"HEAD /api/patients/:id",
		"POST /api/staff/invite",
		"POST /api/clinical/ai/stream",
		"GET /api/public/ping",
		"POST /api/telegram/webhook",
	]);
});

test("collectServerRoutes discovers factory-registered routes across apps/api/src/routes", () => {
	const server = collectServerRoutes();
	assert.ok(
		server.routes.length >= 1000,
		`Expected >= 1000 /api/* routes after routeFactories support (was 517 before fix), got ${server.routes.length}`,
	);
	assert.equal(server.ambiguous.length, 0);

	const topology = buildTopology({
		routes: server.routes,
		calls: [],
		references: [],
	});
	const keys = new Set(topology.map((entry) => entry.key));
	assert.ok(keys.has("GET /api/network/lan-info"), "definePublicRoute in lanNetwork.ts must be indexed");
	assert.ok(keys.has("POST /api/network/pair/verify"), "defineStreamRoute in lanNetwork.ts must be indexed");
	assert.ok(keys.has("POST /api/diaries"), "defineTenantMutation/StreamRoute in diary must be indexed");

	assert.equal(server.nonApi.length, 0, `Expected 0 nonApi routes after prefix propagation, got ${server.nonApi.length}`);
	assert.equal(server.unresolvedPrefixes.length, 0, "Expected 0 unresolved plugin prefixes");
	assert.ok(
		keys.has("GET /api/portal/clinical-extract/html"),
		"portalTaxCertRoutes sub-plugin must inherit /api/portal prefix",
	);
	assert.ok(
		keys.has("GET /api/telephony/recordings/:param/stream"),
		"telephonyRecordingStreamHandler sub-plugin must inherit /api/telephony prefix",
	);
	assert.ok(
		keys.has("GET /api/telephony/recordings/:param"),
		"telephonyRecordingStreamHandler metadata route must inherit /api/telephony prefix",
	);

	// All 26 audit.ts immutability guards are classified as immutability_guard (not internal)
	const auditGuards = server.routes.filter(
		(r) =>
			r.file.endsWith("routes/audit.ts") &&
			classifySurface(r.path, r) === "immutability_guard",
	);
	assert.equal(auditGuards.length, 26, `Expected 26 audit immutability guards, got ${auditGuards.length}`);

	// Pruned 2FP alias duplicates must stay absent while canonical routes exist
	const prunedAliases = [
		"POST /api/imports/smart/clinic-public-lookup",
		"PATCH /api/settings/clinic/fiscal",
		"POST /api/settings/clinic/scale-preset",
		"PUT /api/settings/clinic",
		"PATCH /api/settings/clinic",
		"POST /api/settings/clinic",
		"GET /api/settings/clinic",
		"POST /api/visits/:param/invoice",
		"GET /api/invoices/:param",
		"PUT /api/invoices/:param",
		"GET /api/files/patients/:param/attachments",
		"PUT /api/periodontogram/:param",
		"POST /api/imaging/cbct/stl-registration",
	];
	for (const alias of prunedAliases) {
		assert.equal(keys.has(alias), false, `Pruned alias must not be registered: ${alias}`);
	}
	const retainedCanonicals = [
		"POST /api/settings/v2/clinic-public-lookup",
		"PUT /api/settings/clinic/fiscal",
		"PATCH /api/settings/clinic/scale-preset",
		"PUT /api/settings/clinic/profile",
		"GET /api/settings/clinic/profile",
		"GET /api/invoices",
		"POST /api/invoices",
		"PATCH /api/invoices/:param",
		"GET /api/patients/:param/attachments",
		"POST /api/files/patients/:param/attachments",
		"POST /api/periodontogram/:param",
		"PUT /api/imaging/cbct/stl-registration",
	];
	for (const canonical of retainedCanonicals) {
		assert.ok(keys.has(canonical), `Canonical route must remain registered: ${canonical}`);
	}
});

test("propagatePluginPrefixes inherits nested, re-exported, and multi-prefix plugins without leaking into non-Fastify helpers", () => {
	const rootFile = "C:/Clinic_MVP/dental-crm/apps/api/src/routes/syntheticRoot/index.ts";
	const barrelFile = "C:/Clinic_MVP/dental-crm/apps/api/src/routes/syntheticRoot/barrel.ts";
	const subFile = "C:/Clinic_MVP/dental-crm/apps/api/src/routes/syntheticRoot/subRoutes.ts";
	const nestedFile = "C:/Clinic_MVP/dental-crm/apps/api/src/routes/syntheticRoot/nested.ts";
	const helperFile = "C:/Clinic_MVP/dental-crm/apps/api/src/routes/syntheticRoot/helper.ts";

	const files = new Map([
		[
			rootFile,
			[
				'import { registerSub } from "./barrel.js";',
				'import { registerNested } from "./nested.js";',
				'import { unrelatedHelper } from "./helper.js";',
				"export async function registerRoot(app) {",
				"\tawait registerSub(app);",
				'\tawait app.register(registerNested, { prefix: "/child" });',
				'\tunrelatedHelper("not-app");',
				"}",
			].join("\n"),
		],
		[barrelFile, 'export * from "./subRoutes.js";'],
		[
			subFile,
			[
				"export function registerSub(app) {",
				'\tapp.get("/ping", async () => ({ ok: true }));',
				"}",
			].join("\n"),
		],
		[
			nestedFile,
			[
				"export async function registerNested(scope) {",
				'\tscope.get("/items", async () => ({ items: [] }));',
				"}",
			].join("\n"),
		],
		[
			helperFile,
			[
				"export function unrelatedHelper(label) {",
				"\treturn label;",
				"}",
			].join("\n"),
		],
	]);

	const map = propagatePluginPrefixes(
		[
			{ file: rootFile, exportName: "registerRoot", prefix: "/api/alpha" },
			{ file: rootFile, exportName: "registerRoot", prefix: "/api/beta" },
		],
		{
			readFile: (f) => files.get(f.replaceAll("\\", "/")) ?? "",
			fileExists: (f) => files.has(f.replaceAll("\\", "/")),
			resolveTarget: (fromFile, spec) => {
				const dir = fromFile.replaceAll("\\", "/").replace(/\/[^/]+$/, "");
				const candidate = `${dir}/${spec.replace(/^\.\//, "").replace(/\.js$/, ".ts")}`;
				return files.has(candidate) ? candidate : null;
			},
		},
	);

	assert.deepEqual(map.get(subFile.replaceAll("/", "\\")) ?? map.get(subFile), ["/api/alpha", "/api/beta"]);
	assert.deepEqual(map.get(nestedFile.replaceAll("/", "\\")) ?? map.get(nestedFile), ["/api/alpha/child", "/api/beta/child"]);
	assert.equal(map.get(helperFile.replaceAll("/", "\\")) ?? map.get(helperFile), undefined);
});

test("routeRegistrationsIn classifies ONLY unconditional HTTP-403 handlers as immutability_guard (negative SUT cases)", () => {
	const source = [
		"async function rejectMutation(request, reply) {",
		"\tif (!request.headers.authorization) {",
		'\t\treturn reply.status(401).send({ error: "AuthRequired" });',
		"\t}",
		'\treturn reply.status(403).send({ error: "Immutable" });',
		"}",
		"async function conditionalReject(request, reply) {",
		"\tif (!request.user) {",
		'\t\treturn reply.status(403).send({ error: "Forbidden" });',
		"\t}",
		'\treturn reply.status(200).send({ ok: true });',
		"}",
		"export function registerSample(app) {",
		'\tapp.delete("/api/audit/hard-block", async (_req, reply) => reply.code(403).send({ error: "Immutable" }));',
		'\tapp.put("/api/audit/delegated-block", async (req, reply) => rejectMutation(req, reply));',
		'\tapp.patch("/api/audit/conditional-allow", async (req, reply) => conditionalReject(req, reply));',
		'\tapp.post("/api/audit/inline-conditional", async (req, reply) => {',
		'\t\tif (req.body) return reply.status(403).send({ error: "Blocked" });',
		'\t\treturn reply.status(200).send({ ok: true });',
		"\t});",
		'\tapp.post("/api/audit/db-then-403", async (_req, reply) => {',
		"\t\tawait db.insert({});",
		'\t\treturn reply.status(403).send({ error: "TooLate" });',
		"\t});",
		'\tapp.get("/api/audit/ordinary-400", async (_req, reply) => reply.status(400).send({ error: "BadRequest" }));',
		'\tapp.get("/api/audit/bare-return", async () => ({ ok: true }));',
		"}",
	].join("\n");

	const byPath = new Map(
		routeRegistrationsIn("sampleAudit.ts", source).map((entry) => [
			`${entry.method} ${entry.declaredPath}`,
			classifySurface(entry.declaredPath, entry),
		]),
	);

	// Positive cases
	assert.equal(byPath.get("DELETE /api/audit/hard-block"), "immutability_guard");
	assert.equal(byPath.get("PUT /api/audit/delegated-block"), "immutability_guard");

	// Negative cases: MUST remain internal (never immutability_guard)
	assert.equal(byPath.get("PATCH /api/audit/conditional-allow"), surfaceInternal);
	assert.equal(byPath.get("POST /api/audit/inline-conditional"), surfaceInternal);
	assert.equal(byPath.get("POST /api/audit/db-then-403"), surfaceInternal);
	assert.equal(byPath.get("GET /api/audit/ordinary-400"), surfaceInternal);
	assert.equal(byPath.get("GET /api/audit/bare-return"), surfaceInternal);
});

test("V2.1: propagatePluginPrefixesByExport scopes prefixes per export (no cross-export leakage across public-booking mounts)", () => {
	const handlersFile = "C:/Clinic_MVP/dental-crm/apps/api/src/routes/syntheticBooking/handlers.ts";
	const barrelFile = "C:/Clinic_MVP/dental-crm/apps/api/src/routes/syntheticBooking/index.ts";
	const legacyFile = "C:/Clinic_MVP/dental-crm/apps/api/src/routes/syntheticBooking/legacyDoctors.ts";

	const files = new Map([
		[
			handlersFile,
			[
				"export function registerDoctors(server) {",
				'\tserver.get("/doctors", async () => []);',
				'\tserver.get("/:organizationId/doctors", async () => []);',
				"}",
				"export async function registerFullBooking(server) {",
				'\tserver.post("/book", async () => ({ ok: true }));',
				"\tregisterDoctors(server);",
				"}",
			].join("\n"),
		],
		[barrelFile, 'export { registerDoctors, registerFullBooking } from "./handlers.js";'],
		[
			legacyFile,
			[
				'import { registerDoctors } from "./index.js";',
				"export const registerLegacyDoctors = async (server) => {",
				"\tregisterDoctors(server);",
				"};",
			].join("\n"),
		],
	]);

	const { byExport } = propagatePluginPrefixesByExport(
		[
			{ file: barrelFile, exportName: "registerFullBooking", prefix: "/api/public/booking" },
			{ file: legacyFile, exportName: "registerLegacyDoctors", prefix: "/api/public-booking" },
		],
		{
			readFile: (f) => files.get(f.replaceAll("\\", "/")) ?? "",
			fileExists: (f) => files.has(f.replaceAll("\\", "/")),
			resolveTarget: (fromFile, spec) => {
				const dir = fromFile.replaceAll("\\", "/").replace(/\/[^/]+$/, "");
				const candidate = `${dir}/${spec.replace(/^\.\//, "").replace(/\.js$/, ".ts")}`;
				return files.has(candidate) ? candidate : null;
			},
		},
	);

	const normHandlers = [...byExport.keys()].find((k) => k.replaceAll("\\", "/").endsWith("/handlers.ts"));
	assert.ok(normHandlers, "handlers.ts must be present in byExport");
	const exportMap = byExport.get(normHandlers);
	assert.deepEqual(exportMap.get("registerDoctors"), ["/api/public/booking", "/api/public-booking"]);
	assert.deepEqual(exportMap.get("registerFullBooking"), ["/api/public/booking"]);

	// Live repo verification: 0 phantom /api/public-booking/book, while all 4 real /doctors routes remain
	const server = collectServerRoutes();
	const keys = new Set(server.routes.map((r) => `${r.method} ${r.path}`));
	assert.equal(keys.has("POST /api/public-booking/book"), false, "Phantom /api/public-booking/book must not exist");
	assert.equal(keys.has("POST /api/public-booking/send-otp"), false, "Phantom /api/public-booking/send-otp must not exist");
	assert.equal(keys.has("GET /api/public-booking/default-clinic"), false, "Phantom /api/public-booking/default-clinic must not exist");
	assert.ok(keys.has("GET /api/public/booking/doctors"));
	assert.ok(keys.has("GET /api/public/booking/:param/doctors"));
	assert.ok(keys.has("GET /api/public-booking/doctors"));
	assert.ok(keys.has("GET /api/public-booking/:param/doctors"));
	assert.ok(keys.has("POST /api/public/booking/book"));
});

test("V2.2: routeRegistrationsIn expands local registerX(path) helpers safely (with cycle & non-literal guards)", () => {
	const source = [
		"export async function registerSampleInventory(server) {",
		"\tconst registerDeduct = (path: string) => {",
		'\t\tdefineTenantMutation(server, { method: "POST", path, permission: "inventory.write", handler: async () => ({}) });',
		"\t};",
		'\tregisterDeduct("/:organizationId/deduct");',
		'\tregisterDeduct("/deduct");',
		"\tregisterDeduct(dynamicRuntimePath);",
		"\tconst recursiveHelper = (p: string) => {",
		'\t\tdefineTenantQuery(server, { path: p, permission: "inventory.read", handler: async () => ({}) });',
		"\t\trecursiveHelper(p);",
		"\t};",
		'\trecursiveHelper("/safe-recursive");',
		"\tconst registerBatch = (paths: string[]) => {",
		"\t\tfor (const item of paths) {",
		'\t\t\tdefineTenantQuery(server, { path: item, permission: "inventory.read", handler: async () => ({}) });',
		"\t\t}",
		"\t};",
		'\tregisterBatch(["/batch-a", "/batch-b"]);',
		"}",
	].join("\n");

	const regs = routeRegistrationsIn("syntheticHelper.ts", source).map(
		(r) => `${r.method} ${r.declaredPath}@${r.ownerFn}`,
	);
	assert.deepEqual(regs, [
		"POST /:organizationId/deduct@registerSampleInventory",
		"POST /deduct@registerSampleInventory",
		"GET /safe-recursive@registerSampleInventory",
		"GET /batch-a@registerSampleInventory",
		"GET /batch-b@registerSampleInventory",
	]);
});

test("V2.3: clientUsageIn avoids double-counting const url = ...; fetch(url) while keeping unused, let, and escaped URLs", () => {
	const source = [
		"async function testUrls(id: string, cond: boolean, unknownSink: (u: string) => void) {",
		'\tconst singleUrl = `/api/alpha/${id}`;',
		'\tawait fetch(singleUrl, { method: "POST" });',
		'\tconst wrappedUrl = "/api/beta";',
		'\tconst res = await fetch(resolveApiUrl(wrappedUrl), { method: "GET" });',
		"\tvoid res;",
		'\tconst aliasedUrl = "/api/theta";',
		"\tconst aliasCopy = aliasedUrl;",
		"\tunknownSink(aliasCopy);",
		'\tawait fetch(aliasedUrl, { method: "POST" });',
		'\tconst unusedUrl = "/api/gamma";',
		'\tlet reassignedUrl = "/api/delta";',
		'\tif (cond) reassignedUrl = "/api/epsilon";',
		'\tawait fetch(reassignedUrl, { method: "PUT" });',
		'\tconst escapedUrl = "/api/zeta";',
		"\tunknownSink(escapedUrl);",
		'\tawait fetch(escapedUrl, { method: "DELETE" });',
		"\tvoid unusedUrl;",
		"}",
	].join("\n");

	const res = clientUsageIn("noDoubleCountSample.ts", source);
	assert.deepEqual(
		res.calls.map((c) => `${c.method} ${c.path}`).sort(),
		[
			"DELETE /api/zeta",
			"GET /api/beta",
			"POST /api/alpha/:param",
			"POST /api/theta",
			"PUT /api/delta",
			"PUT /api/epsilon",
		],
	);
	// singleUrl and wrappedUrl MUST NOT emit extra references; unused/let/escaped/aliased MUST stay visible
	assert.deepEqual(
		res.references.map((r) => r.path).sort(),
		["/api/delta", "/api/epsilon", "/api/gamma", "/api/theta", "/api/zeta"],
	);
});

test("V2.4: clientUsageIn tracks scoped fetch aliases (customFetch || window.fetch.bind(window)) strictly by AST binding", () => {
	const source = [
		"async function loadInventory(orgId: string, customFetch?: typeof fetch) {",
		"\tconst fetcher = customFetch || window.fetch.bind(window);",
		'\tawait fetcher(`/api/inventory/${orgId}`, { method: "GET" });',
		"\tconst safeFetcher = customFetch ?? (typeof fetch !== 'undefined' ? fetch : undefined);",
		'\tif (safeFetcher) await safeFetcher("/api/sync/pull", { method: "GET" });',
		"\tconst unrelated = () => null;",
		'\tconst fakeFetcher = unrelated || (() => null);',
		'\tfakeFetcher("/api/not-a-fetch");',
		"}",
	].join("\n");

	const res = clientUsageIn("scopedFetcherSample.ts", source);
	assert.deepEqual(
		res.calls.map((c) => `${c.method} ${c.path}`).sort(),
		["GET /api/inventory/:param", "GET /api/sync/pull"],
	);
	assert.deepEqual(
		res.references.map((r) => r.path).sort(),
		["/api/not-a-fetch"],
	);
});

test("V2.5: classifySurface classifies Asterisk AMI event ingress as webhook while keeping internal telephony screens internal", () => {
	assert.equal(classifySurface("/api/telephony/asterisk/ami-event"), "вебхук (зовёт чужая система)");
	assert.equal(classifySurface("/api/telephony/sip/credentials"), surfaceInternal);
	assert.equal(classifySurface("/api/telephony/sip/failover"), surfaceInternal);
	assert.equal(classifySurface("/api/telephony/calls/cleanup-stale"), surfaceInternal);
});

test("V2.6: classifySurface classifies ProDoctorov/MedFlex pull-feeds as external while keeping settings CRUD internal", () => {
	for (const feedPath of [
		"/api/integrations/prodoctorov/pricelist.xml",
		"/api/integrations/prodoctorov/:param/pricelist.xml",
		"/api/integrations/prodoctorov/slots",
		"/api/integrations/prodoctorov/:param/slots",
		"/api/integrations/medflex/slots",
		"/api/integrations/medflex/:param/slots",
	]) {
		assert.notEqual(classifySurface(feedPath), surfaceInternal, `Feed ${feedPath} must be external`);
		assert.match(classifySurface(feedPath), /ProDoctorov \/ MedFlex/);
	}
	for (const internalPath of [
		"/api/integrations/medflex/settings",
		"/api/integrations/medflex/settings/:param",
		"/api/integrations/prodoctorov/settings",
		"/api/integrations/prodoctorov/sync",
	]) {
		assert.equal(classifySurface(internalPath), surfaceInternal, `CRUD route ${internalPath} must stay internal`);
	}
});

test("V2.7: clientUsageIn resolves concrete /api/ fallback arg inside URL sanitizer helper even when caller accepts overrides param", () => {
	const source = [
		"function fetchWithLinkedTimeout(fetchFn, url, init) { return fetchFn(url, init); }",
		"function resolveSafeSameOriginUrl(rawUrl, primaryUrl, fallbackPath) {",
		"\tconst fallbackUrl = `${primaryUrl}${fallbackPath}`;",
		"\treturn rawUrl || fallbackUrl;",
		"}",
		"function createDaemon(options) {",
		"\tasync function syncOnce(overrides = {}) {",
		"\t\tconst primaryUrl = options.primaryUrl;",
		'\t\tconst snapEndpoint = resolveSafeSameOriginUrl(overrides.snapshotEndpoint, primaryUrl, "/api/backup/snapshot");',
		'\t\tawait fetchWithLinkedTimeout(globalThis.fetch, snapEndpoint, { method: "GET" });',
		"\t\tconst deltaEndpoint = resolveSafeSameOriginUrl(overrides.mediaDeltaEndpoint, primaryUrl, `/api/backup/media-vault/delta?sinceSeq=${options.seq}`);",
		'\t\tawait fetchWithLinkedTimeout(globalThis.fetch, deltaEndpoint, { method: "GET" });',
		"\t}",
		"\treturn { syncOnce };",
		"}",
	].join("\n");

	const res = clientUsageIn("warmStandbyHelperSample.cjs", source);
	assert.deepEqual(
		res.calls.map((c) => `${c.method} ${c.path}`).sort(),
		["GET /api/backup/media-vault/delta", "GET /api/backup/snapshot"],
	);
});
