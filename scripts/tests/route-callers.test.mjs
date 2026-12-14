#!/usr/bin/env node

import assert from "node:assert/strict";
import test from "node:test";
import {
	buildTopology,
	clientUsageIn,
	collectClientUsage,
	isTestFile,
} from "../lib/route-topology.mjs";

test("clientUsageIn resolves resolveApiUrl, apiPath, buildUrl, local vars, ternaries, and for-of arrays", () => {
	const source = [
		'const API_BASE = typeof window !== "undefined" ? window.location.origin : "/api";',
		'const CATALOGS = ["/api/clinical/804n", "/api/clinical/icd10"];',
		"async function run(id: string, isEdit: boolean, signal?: AbortSignal) {",
		'  await fetch(resolveApiUrl("/api/agent/settings"), { headers: {}, ...(signal ? { signal } : {}) });',
		'  await fetch(apiPath("/api/marketing/promos"), { method: "POST" });',
		'  const target = buildUrl(`/api/appointments/${encodeURIComponent(id)}`, "");',
		'  await fetch(target, { method: isEdit ? "PUT" : "POST" });',
		'  const u = new URL("/api/agent/sessions", "http://localhost");',
		"  await fetch(u.toString(), { headers: {} });",
		"  for (const path of CATALOGS) {",
		"    await fetch(path, { headers: {} });",
		"  }",
		"}",
	].join("\n");

	const result = clientUsageIn("sampleApi.ts", source);
	assert.equal(result.unresolved.length, 0, `Unexpected unresolved: ${JSON.stringify(result.unresolved)}`);
	assert.ok(
		!result.references.some((r) => r.line === 4 || r.line === 5),
		`Expected inline fetch literals not to be duplicated in references, got ${JSON.stringify(result.references)}`,
	);

	const pairs = result.calls.map((c) => `${c.method} ${c.path}`).sort();
	assert.deepEqual(pairs, [
		"GET /api/agent/sessions",
		"GET /api/agent/settings",
		"GET /api/clinical/804n",
		"GET /api/clinical/icd10",
		"POST /api/appointments/:param",
		"POST /api/marketing/promos",
		"PUT /api/appointments/:param",
	]);
});

test("clientUsageIn traces local fetch wrappers without double-counting or null methods", () => {
	const source = [
		"async function requestJson(url: string, init: { method: 'GET' | 'POST' | 'PUT' }) {",
		"  return fetch(url, { method: init.method, headers: {} });",
		"}",
		"async function postMutation(endpoint: string, body: unknown) {",
		'  return fetch(resolveApiUrl(endpoint), { method: "POST", body: JSON.stringify(body) });',
		"}",
		"export async function loadAndSave(id: string) {",
		'  await requestJson(`/api/imaging/cbct/${encodeURIComponent(id)}/digital-plan`, { method: "GET" });',
		'  await postMutation("/api/documents/generate", { ok: true });',
		"}",
	].join("\n");

	const result = clientUsageIn("wrapperSample.ts", source);
	assert.equal(result.unresolved.length, 0, `Unexpected unresolved: ${JSON.stringify(result.unresolved)}`);
	assert.equal(result.references.length, 0);

	const pairs = result.calls.map((c) => `${c.method} ${c.path}`).sort();
	assert.deepEqual(pairs, [
		"GET /api/imaging/cbct/:param/digital-plan",
		"POST /api/documents/generate",
	]);
});

test("clientUsageIn infers GET when RequestInit spreads only non-method props or uses local requestInit variable", () => {
	const source = [
		"async function load(id: string, signal?: AbortSignal) {",
		'  await fetch(`/api/patients/${encodeURIComponent(id)}`, { headers: {}, ...(signal ? { signal } : {}) });',
		'  const requestInit: RequestInit = { method: "GET", credentials: "same-origin" };',
		'  await fetch("/api/v1/manager/reports/kpi", requestInit);',
		'  const condInit: RequestInit = signal ? { signal } : {};',
		'  await fetch("/api/public/booking/doctors", condInit);',
		'  await fetch("/api/public/booking/default-clinic?allowDefault=1", signal ? { signal } : {});',
		"}",
	].join("\n");

	const result = clientUsageIn("spreadMethodSample.ts", source);
	assert.equal(result.calls.length, 4);
	assert.ok(result.calls.every((c) => c.method === "GET"));
});

test("isTestFile marks electron/__tests__ and *.test.mjs as test files", () => {
	assert.equal(isTestFile("electron/__tests__/autoBackupVaultRunner.test.mjs"), true);
	assert.equal(isTestFile("electron/src/autoBackupVaultRunner.cjs"), false);
});

test("collectClientUsage resolves production calls with 0 unparsed methods and <= 30 unresolved dynamic fetches", () => {
	const client = collectClientUsage();
	const prodCalls = client.calls.filter((c) => !c.fromTest);
	const prodUnresolved = client.unresolved.filter((u) => !u.fromTest);
	const unparsedMethods = prodCalls.filter((c) => c.method === null);

	assert.equal(
		unparsedMethods.length,
		0,
		`Expected 0 calls with null method, got ${unparsedMethods.length}: ${unparsedMethods.map((c) => `${c.file}:${c.line}`).join(", ")}`,
	);
	assert.ok(
		prodUnresolved.length <= 30,
		`Expected <= 30 unresolved dynamic fetches, got ${prodUnresolved.length}`,
	);
	assert.ok(
		prodCalls.some((c) => c.file.startsWith("electron/src/") && c.path === "/api/settings/backup/create"),
		"electron/src callers such as /api/settings/backup/create must be indexed",
	);

	const topology = buildTopology({
		routes: [
			{
				method: "POST",
				path: "/api/settings/backup/create",
				where: "apps/api/src/routes/settings.ts:1",
				file: "apps/api/src/routes/settings.ts",
				prefix: "",
				receiver: "app",
				declaredPath: "/api/settings/backup/create",
			},
		],
		calls: client.calls,
		references: client.references,
	});
	assert.ok(
		topology[0].callers.length >= 1,
		"POST /api/settings/backup/create must have an electron/src caller in topology",
	);
});
