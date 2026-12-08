#!/usr/bin/env node
/**
 * Фикстурные и сквозные тесты для scripts/check-guarded-route-headers.mjs.
 * Проверяет реальный запуск скрипта в изолированном дереве (node_modules/.cache):
 * - распознавание defineTenantQuery / defineTenantMutation / withTenantReportScope;
 * - распознавание кросс-файловых импортированных обработчиков;
 * - падение с EXIT 1 при вызове fetch без заголовков секрета и EXIT 0 с ними.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
	extractRoutesFromSource,
	matchPrecision,
	pathsMatch,
} from "../check-guarded-route-headers.mjs";

const scriptsDirectory = join(dirname(fileURLToPath(import.meta.url)), "..");
const scriptPath = resolve(scriptsDirectory, "check-guarded-route-headers.mjs");
const fixtureParent = join(scriptsDirectory, "..", "node_modules", ".cache");

function runScriptOn(files) {
	mkdirSync(fixtureParent, { recursive: true });
	const root = mkdtempSync(join(fixtureParent, "dente-guarded-headers-"));
	try {
		mkdirSync(join(root, "apps", "api", "src", "routes"), { recursive: true });
		mkdirSync(join(root, "apps", "web", "src"), { recursive: true });
		for (const [relativePath, content] of Object.entries(files)) {
			const full = join(root, relativePath);
			mkdirSync(dirname(full), { recursive: true });
			writeFileSync(full, content, "utf8");
		}
		const result = spawnSync(process.execPath, [scriptPath], {
			cwd: root,
			encoding: "utf8",
		});
		assert.equal(result.error, undefined, "check-guarded-route-headers failed to spawn");
		return {
			status: result.status,
			output: `${result.stdout ?? ""}\n${result.stderr ?? ""}`,
		};
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

const SUMMARY_FIXTURE = `
export function registerReports(app: any) {
	defineTenantQuery(app, {
		path: "/api/reports/summary",
		handler: async ({ request, reply, tx }: any) =>
			withTenantReportScope(request, reply, "report summary", async () => ({ ok: true }), { tx }),
	});
}
`;

test("extractRoutesFromSource parses defineTenantQuery, defineTenantMutation, app.route and path matching via direct SUT calls", () => {
	const sample = `
		export function registerSample(app: any) {
			defineTenantQuery(app, {
				path: "/api/reports/summary",
				handler: async ({ request, reply, tx }: any) =>
					withTenantReportScope(request, reply, "summary", async () => ({ ok: true }), { tx }),
			});
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/patients/:id/archive",
				handler: async ({ request, reply }: any) =>
					requireClinicalMutationContext(request, reply, "archive"),
			});
			app.route({
				method: ["GET", "POST"],
				url: "/api/custom/item",
				handler: async (req: any, rep: any) => requireClinicalReadContext(req, rep),
			});
		}
	`;
	const routes = extractRoutesFromSource(sample, "sampleRoutes.ts");
	assert.equal(routes.length, 4);
	assert.equal(routes[0]?.method, "GET");
	assert.equal(routes[0]?.path, "/api/reports/summary");
	assert.equal(routes[0]?.identifiers.has("withTenantReportScope"), true);
	assert.equal(routes[1]?.method, "POST");
	assert.equal(routes[1]?.identifiers.has("requireClinicalMutationContext"), true);
	assert.equal(pathsMatch("/api/patients/:id/archive", "/api/patients/SEGMENT/archive"), true);
	assert.equal(pathsMatch("/api/patients/:id/archive", "/api/patients/SEGMENT/other"), false);
	assert.ok(
		matchPrecision("/api/patients/duplicates", "/api/patients/duplicates") >
			matchPrecision("/api/patients/:id", "/api/patients/duplicates"),
	);
});

test("detects unguarded fetch against defineTenantMutation and imported handler (EXIT 1)", () => {
	const secretRouteSource = `
		import { handleSecretMutation } from "./handlers/secretMutation.js";
		export function registerSecret(app: any) {
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/secret/mutate",
				handler: ({ request, reply }: any) => handleSecretMutation(request, reply),
			});
		}
	`;
	const extracted = extractRoutesFromSource(secretRouteSource, "secretRoutes.ts");
	assert.equal(extracted.length, 1);
	assert.equal(pathsMatch(extracted[0]?.path ?? "", "/api/secret/mutate"), true);

	const res = runScriptOn({
		"apps/api/src/routes/reports.ts": SUMMARY_FIXTURE,
		"apps/api/src/routes/handlers/secretMutation.ts": `
			export async function handleSecretMutation(request: any, reply: any) {
				await requireClinicalMutationContext(request, reply, "secret mutation");
				return { ok: true };
			}
		`,
		"apps/api/src/routes/secretRoutes.ts": secretRouteSource,
		"apps/web/src/SummaryPanel.tsx": `
			export async function loadSummary() {
				return fetch("/api/reports/summary", { headers: denteClinicalReadHeaders() });
			}
		`,
		"apps/web/src/SecretPanel.tsx": `
			export async function triggerSecret() {
				return fetch("/api/secret/mutate", { method: "POST" });
			}
		`,
	});
	assert.equal(res.status, 1, `Expected EXIT 1, got ${res.status}:\n${res.output}`);
	assert.match(res.output, /SecretPanel\.tsx/);
	assert.match(res.output, /POST \/api\/secret\/mutate/);
});

test("passes (EXIT 0) when defineTenantQuery, defineTenantMutation and imported handlers receive secret headers", () => {
	const summaryExtracted = extractRoutesFromSource(SUMMARY_FIXTURE, "reports.ts");
	assert.equal(summaryExtracted[0]?.path, "/api/reports/summary");
	assert.equal(summaryExtracted[0]?.identifiers.has("withTenantReportScope"), true);
	assert.equal(pathsMatch("/api/reports/summary", "/api/reports/summary"), true);

	const res = runScriptOn({
		"apps/api/src/routes/reports.ts": SUMMARY_FIXTURE,
		"apps/api/src/routes/handlers/secretMutation.ts": `
			export async function handleSecretMutation(request: any, reply: any) {
				await requireClinicalMutationContext(request, reply, "secret mutation");
				return { ok: true };
			}
		`,
		"apps/api/src/routes/secretRoutes.ts": `
			import { handleSecretMutation } from "./handlers/secretMutation.js";
			export function registerSecret(app: any) {
				defineTenantMutation(app, {
					method: "POST",
					path: "/api/secret/mutate",
					handler: ({ request, reply }: any) => handleSecretMutation(request, reply),
				});
			}
		`,
		"apps/web/src/Panels.tsx": `
			export async function loadAndMutate() {
				await fetch("/api/reports/summary", { headers: denteClinicalReadHeaders() });
				await fetch("/api/secret/mutate", {
					method: "POST",
					headers: denteClinicalMutationHeaders(),
				});
			}
		`,
	});
	assert.equal(res.status, 0, `Expected EXIT 0, got ${res.status}:\n${res.output}`);
	assert.match(res.output, /ПРОВЕРЕНО под requireClinical\*:\s+2/);
});
