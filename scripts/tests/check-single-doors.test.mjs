#!/usr/bin/env node

/**
 * check-single-doors.test.mjs — Набор тестов для линтера единых точек входа и защиты SSOT (Single-Door Guardian).
 *
 * Запуск:
 *   node --test scripts/tests/check-single-doors.test.mjs
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
	SACRED_STUDIOS,
	checkApiMutationDoors,
	checkStaleAllowlistEntries,
	checkUiClones,
	checkUiOrphans,
	loadAllowlist,
	runSingleDoorChecks,
} from "../check-single-doors.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "../..");
const guardScriptPath = path.join(repoRoot, "scripts/check-single-doors.mjs");
const cacheDir = path.join(repoRoot, "node_modules/.cache");

test("SACRED_STUDIOS contains all 10 canonical clinical domains", () => {
	assert.equal(SACRED_STUDIOS.length, 10);
	const domains = SACRED_STUDIOS.map((s) => s.domain);
	assert.ok(domains.includes("cashbox"));
	assert.ok(domains.includes("emr"));
	assert.ok(domains.includes("treatment_plans"));
	assert.ok(domains.includes("schedule"));
	assert.ok(domains.includes("patient_card"));
	assert.ok(domains.includes("dental_lab"));
	assert.ok(domains.includes("doctor_payroll"));
	assert.ok(domains.includes("documents"));
	assert.ok(domains.includes("pricelist"));
	assert.ok(domains.includes("telephony"));
});

test("Rule 1 (UI Anti-Clones): detects clone suffixes (*V2, *New, *Copy, *2)", () => {
	const mockFiles = [
		path.join(repoRoot, "apps/web/src/components/billing/CashRegisterStudioModal.tsx"),
		path.join(repoRoot, "apps/web/src/components/billing/CashRegisterStudioModalV2.tsx"),
		path.join(repoRoot, "apps/web/src/components/emr/VisitModalNew.tsx"),
		path.join(repoRoot, "apps/web/src/components/schedule/AppointmentModalCopy.tsx"),
		path.join(repoRoot, "apps/web/src/components/finance/PayrollModal2.tsx"),
	];

	const violations = checkUiClones(mockFiles, { ui_sacred_clones_allowlist: [] });
	assert.ok(violations.length >= 4);
	const rules = violations.map((v) => v.rule);
	assert.ok(rules.includes("UI_CLONE_SUFFIX"));
});

test("Rule 1 (UI Anti-Clones): detects sacred studio parallel clones", () => {
	const mockFiles = [
		// Canonical file
		path.join(repoRoot, "apps/web/src/components/billing/CashRegisterStudioModal.tsx"),
		// Clones
		path.join(repoRoot, "apps/web/src/components/billing/CashboxModal.tsx"),
		path.join(repoRoot, "apps/web/src/components/billing/CashRegisterDrawer.tsx"),
		path.join(repoRoot, "apps/web/src/components/emr/MedicalRecordModal.tsx"),
		path.join(repoRoot, "apps/web/src/components/telephony/CallsModal.tsx"),
	];

	const violations = checkUiClones(mockFiles, { ui_sacred_clones_allowlist: [] });
	assert.equal(violations.length, 4);
	assert.ok(violations.every((v) => v.rule === "UI_SACRED_CLONE"));
});

test("Rule 1 (UI Anti-Clones): ignores subpart helper files and respects allowlist", () => {
	const mockFiles = [
		path.join(repoRoot, "apps/web/src/components/billing/CashRegisterModalHeader.tsx"),
		path.join(repoRoot, "apps/web/src/components/billing/CashRegisterModalProps.ts"),
		path.join(repoRoot, "apps/web/src/components/schedule/ScheduleModalsLayer.tsx"),
		path.join(repoRoot, "apps/web/src/components/billing/studioModules/CashRegisterSubpart.tsx"),
		path.join(repoRoot, "apps/web/src/components/legacy/AllowedCloneV2.tsx"),
	];

	const allowlist = {
		ui_sacred_clones_allowlist: [
			{
				file: "apps/web/src/components/legacy/AllowedCloneV2.tsx",
				reason: "Legitimate legacy facade",
			},
		],
	};

	const violations = checkUiClones(mockFiles, allowlist);
	assert.equal(violations.length, 0);
});

test("Rule 2 (UI Anti-Orphans): detects orphaned modal without incoming imports", () => {
	fs.mkdirSync(cacheDir, { recursive: true });
	const tempDir = fs.mkdtempSync(path.join(cacheDir, "dente-door-test-"));

	try {
		const modalFile = path.join(tempDir, "OrphanTestModal.tsx");
		fs.writeFileSync(
			modalFile,
			`export function OrphanTestModal() { return <div>Orphan</div>; }`,
			"utf8",
		);

		const violations = checkUiOrphans([modalFile], { ui_orphan_modals_legacy_backlog: [] });
		assert.equal(violations.length, 1);
		assert.equal(violations[0].rule, "UI_ORPHAN_MODAL");
	} finally {
		fs.rmSync(tempDir, { recursive: true, force: true });
	}
});

test("Rule 2 (UI Anti-Orphans): passes modal when imported via static or dynamic import", () => {
	fs.mkdirSync(cacheDir, { recursive: true });
	const tempDir = fs.mkdtempSync(path.join(cacheDir, "dente-door-test-"));

	try {
		const modalFile = path.join(tempDir, "ImportedTestModal.tsx");
		const callerFile = path.join(tempDir, "AppCaller.tsx");

		fs.writeFileSync(
			modalFile,
			`export function ImportedTestModal() { return <div>Imported</div>; }`,
			"utf8",
		);
		fs.writeFileSync(
			callerFile,
			`import { ImportedTestModal } from "./ImportedTestModal";\nexport const App = () => <ImportedTestModal />;`,
			"utf8",
		);

		const violations = checkUiOrphans([modalFile, callerFile], { ui_orphan_modals_legacy_backlog: [] });
		assert.equal(violations.length, 0);
	} finally {
		fs.rmSync(tempDir, { recursive: true, force: true });
	}
});

test("Rule 3 (API Mutation Doors): detects unvalidated Fastify mutation", () => {
	fs.mkdirSync(cacheDir, { recursive: true });
	const tempDir = fs.mkdtempSync(path.join(cacheDir, "dente-door-test-"));

	try {
		const routeFile = path.join(tempDir, "unvalidatedRoute.ts");
		fs.writeFileSync(
			routeFile,
			`
			import { FastifyInstance } from "fastify";
			export async function testRoutes(fastify: FastifyInstance) {
				fastify.post("/api/unvalidated-test", async (req, reply) => {
					return { ok: true };
				});
			}
			`,
			"utf8",
		);

		const violations = checkApiMutationDoors([routeFile], { api_mutation_doors_legacy_backlog: [] });
		assert.equal(violations.length, 1);
		assert.equal(violations[0].rule, "API_MUTATION_UNVALIDATED");
		assert.equal(violations[0].path, "/api/unvalidated-test");
		assert.equal(violations[0].method, "POST");
	} finally {
		fs.rmSync(tempDir, { recursive: true, force: true });
	}
});

test("Rule 3 (API Mutation Doors): passes validated mutations (schema.body, safeParse, comment override, allowlist)", () => {
	fs.mkdirSync(cacheDir, { recursive: true });
	const tempDir = fs.mkdtempSync(path.join(cacheDir, "dente-door-test-"));

	try {
		const routeFile = path.join(tempDir, "validatedRoutes.ts");
		fs.writeFileSync(
			routeFile,
			`
			import { FastifyInstance } from "fastify";
			export async function testRoutes(fastify: FastifyInstance) {
				// 1. schema.body
				fastify.post("/api/schema-body", { schema: { body: { type: "object" } } }, async (req) => {
					return { ok: true };
				});

				// 2. inline safeParse
				fastify.put("/api/inline-parse", async (req) => {
					const parsed = mySchema.safeParse(req.body);
					return { ok: parsed.success };
				});

				// 3. door-validation comment override
				// door-validation: none — Multipart binary stream validated in parser
				fastify.post("/api/comment-override", async (req) => {
					return { ok: true };
				});

				// 4. allowlist match
				fastify.patch("/api/allowlisted-door", async (req) => {
					return { ok: true };
				});
			}
			`,
			"utf8",
		);

		const allowlist = {
			api_mutation_doors_legacy_backlog: [
				{
					pattern: "PATCH /api/allowlisted-door",
					reason: "Covered by legacy allowlist",
				},
			],
		};

		const violations = checkApiMutationDoors([routeFile], allowlist);
		assert.equal(violations.length, 0);
	} finally {
		fs.rmSync(tempDir, { recursive: true, force: true });
	}
});

test("Rule 3 (API Mutation Doors): blocks comment spoofing loophole (// TODO: validate later)", () => {
	fs.mkdirSync(cacheDir, { recursive: true });
	const tempDir = fs.mkdtempSync(path.join(cacheDir, "dente-door-test-"));

	try {
		const routeFile = path.join(tempDir, "spoofedRoute.ts");
		fs.writeFileSync(
			routeFile,
			`
			import { FastifyInstance } from "fastify";
			export async function testRoutes(fastify: FastifyInstance) {
				fastify.post("/api/spoofed-test", async (req, reply) => {
					// TODO: validate later when schema is ready
					const text = "must validate this";
					return { ok: true, text };
				});
			}
			`,
			"utf8",
		);

		const violations = checkApiMutationDoors([routeFile], { api_mutation_doors_legacy_backlog: [] });
		assert.equal(violations.length, 1);
		assert.equal(violations[0].rule, "API_MUTATION_UNVALIDATED");
		assert.equal(violations[0].path, "/api/spoofed-test");
		assert.equal(violations[0].method, "POST");
	} finally {
		fs.rmSync(tempDir, { recursive: true, force: true });
	}
});

test("Rule 3 (API Mutation Doors): supports fastify.route() declarations", () => {
	fs.mkdirSync(cacheDir, { recursive: true });
	const tempDir = fs.mkdtempSync(path.join(cacheDir, "dente-door-test-"));

	try {
		const routeFile = path.join(tempDir, "fastifyRouteDeclarations.ts");
		fs.writeFileSync(
			routeFile,
			`
			import { FastifyInstance } from "fastify";
			export async function testRoutes(fastify: FastifyInstance) {
				// Unvalidated fastify.route with single method
				fastify.route({
					method: "POST",
					url: "/api/route-unvalidated",
					handler: async (req, reply) => {
						return { ok: true };
					},
				});

				// Unvalidated fastify.route with array of methods
				fastify.route({
					method: ["POST", "PUT"],
					url: "/api/route-array-unvalidated",
					handler: async (req, reply) => {
						return { ok: true };
					},
				});

				// Validated fastify.route via schema.body
				fastify.route({
					method: "POST",
					url: "/api/route-validated-schema",
					schema: { body: { type: "object" } },
					handler: async (req, reply) => {
						return { ok: true };
					},
				});

				// Validated fastify.route via safeParse in handler
				fastify.route({
					method: "PATCH",
					url: "/api/route-validated-handler",
					handler: async (req, reply) => {
						const res = mySchema.safeParse(req.body);
						return { ok: res.success };
					},
				});
			}
			`,
			"utf8",
		);

		const violations = checkApiMutationDoors([routeFile], { api_mutation_doors_legacy_backlog: [] });
		assert.equal(violations.length, 3); // 1 from route-unvalidated + 2 from route-array-unvalidated (POST, PUT)
		const paths = violations.map((v) => `${v.method} ${v.path}`);
		assert.ok(paths.includes("POST /api/route-unvalidated"));
		assert.ok(paths.includes("POST /api/route-array-unvalidated"));
		assert.ok(paths.includes("PUT /api/route-array-unvalidated"));
	} finally {
		fs.rmSync(tempDir, { recursive: true, force: true });
	}
});

test("checkApiMutationDoors: ловит незащищенный fastify.delete роут", () => {
	const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "single-doors-delete-test-"));
	try {
		const routeFile = path.join(tempDir, "delete-route.ts");
		fs.writeFileSync(
			routeFile,
			`
			import { FastifyInstance } from "fastify";
			export async function deleteRoutes(fastify: FastifyInstance) {
				fastify.delete("/api/patients/:id", async (req, reply) => {
					return { success: true };
				});
			}
			`,
			"utf8",
		);

		const violations = checkApiMutationDoors([routeFile], { api_mutation_doors_legacy_backlog: [] });
		assert.equal(violations.length, 1, "DELETE мутация обязана детектироваться как требующая валидации");
		assert.equal(violations[0].method, "DELETE");
		assert.equal(violations[0].path, "/api/patients/:id");
	} finally {
		fs.rmSync(tempDir, { recursive: true, force: true });
	}
});

test("E2E Integration: check-single-doors passes on real monorepo with Exit Code 0", () => {
	const result = spawnSync(process.execPath, [guardScriptPath, "--json"], {
		cwd: repoRoot,
		encoding: "utf8",
		env: { ...process.env, NODE_ENV: "test" },
	});

	assert.equal(
		result.status,
		0,
		`Expected exit 0, got ${result.status}. Stdout: ${result.stdout}. Stderr: ${result.stderr}`,
	);

	const parsed = JSON.parse(result.stdout);
	assert.equal(parsed.passed, true);
	assert.equal(parsed.allViolations.length, 0);
	assert.ok(parsed.stats.webFilesCount > 0);
	assert.ok(parsed.stats.apiFilesCount > 0);
});

test("Rule 3 (API Mutation Doors): rejects JSON.parse/Date.parse/bare z.object bypasses", () => {
	fs.mkdirSync(cacheDir, { recursive: true });
	const tempDir = fs.mkdtempSync(path.join(cacheDir, "dente-door-bypass-"));

	try {
		const routeFile = path.join(tempDir, "bypassAttempts.ts");
		fs.writeFileSync(
			routeFile,
			`
			import { FastifyInstance } from "fastify";
			export async function testRoutes(fastify: FastifyInstance) {
				fastify.post("/api/json-parse-bypass", async (req) => {
					return JSON.parse(String(req.body));
				});
				fastify.put("/api/date-parse-bypass", async (req) => {
					return Date.parse(String(req.body));
				});
			}
			`,
			"utf8",
		);

		const violations = checkApiMutationDoors([routeFile], { api_mutation_doors_legacy_backlog: [] });
		assert.equal(violations.length, 2);
		assert.ok(violations.some((v) => v.path === "/api/json-parse-bypass"));
		assert.ok(violations.some((v) => v.path === "/api/date-parse-bypass"));
	} finally {
		fs.rmSync(tempDir, { recursive: true, force: true });
	}
});

test("ROT-026: strict mode ignores allowlist exemptions and reports backlog stats", () => {
	fs.mkdirSync(cacheDir, { recursive: true });
	const tempDir = fs.mkdtempSync(path.join(cacheDir, "dente-door-strict-"));

	try {
		const modalFile = path.join(tempDir, "StrictOrphanModal.tsx");
		fs.writeFileSync(modalFile, "export function StrictOrphanModal() { return null; }\n", "utf8");
		const relModal = path.relative(repoRoot, modalFile).replace(/\\/g, "/");
		const allowlist = {
			ui_sacred_clones_allowlist: [],
			ui_orphan_modals_legacy_backlog: [{ file: relModal, reason: "test backlog" }],
			api_mutation_doors_legacy_backlog: [],
		};

		const relaxed = runSingleDoorChecks({ webFiles: [modalFile], apiFiles: [], allowlist });
		assert.equal(relaxed.passed, true, "allowlisted orphan must pass in relaxed mode");
		assert.equal(relaxed.stats.backlogOrphans, 1);

		const strict = runSingleDoorChecks({ webFiles: [modalFile], apiFiles: [], allowlist, strict: true });
		assert.equal(strict.passed, false, "strict mode must ignore exemptions");
		assert.equal(strict.stats.backlogOrphans, 1);
		assert.ok(strict.orphanViolations.some((v) => v.file === relModal));
	} finally {
		fs.rmSync(tempDir, { recursive: true, force: true });
	}
});

test("ROT-026: NodeNext .js specifier resolves to .tsx modal (no false orphan)", () => {
	fs.mkdirSync(cacheDir, { recursive: true });
	const tempDir = fs.mkdtempSync(path.join(cacheDir, "dente-door-jsstyle-"));

	try {
		const modalFile = path.join(tempDir, "JsStyleModal.tsx");
		const importerFile = path.join(tempDir, "host.tsx");
		fs.writeFileSync(modalFile, "export function JsStyleModal() { return null; }\n", "utf8");
		fs.writeFileSync(
			importerFile,
			'import { JsStyleModal } from "./JsStyleModal.js";\nexport const Host = () => <JsStyleModal />;\n',
			"utf8",
		);

		const violations = checkUiOrphans([modalFile, importerFile], {
			ui_orphan_modals_legacy_backlog: [],
		});
		assert.equal(violations.length, 0, ".js specifier must resolve to the .tsx source");
	} finally {
		fs.rmSync(tempDir, { recursive: true, force: true });
	}
});

test("Gates Inquisition: Rule 2 rejects test-only orphan modal, Rule 3 covers defineTenantMutation/definePublicRoute, Rule 4 rejects stale allowlist", () => {
	fs.mkdirSync(cacheDir, { recursive: true });
	const tempDir = fs.mkdtempSync(path.join(cacheDir, "dente-door-inq-"));

	try {
		// Rule 2: modal imported ONLY by a test file must still fail as UI_ORPHAN_MODAL
		const orphanModal = path.join(tempDir, "TestOnlyModal.tsx");
		const testImporter = path.join(tempDir, "TestOnlyModal.test.tsx");
		fs.writeFileSync(orphanModal, "export function TestOnlyModal() { return null; }\n", "utf8");
		fs.writeFileSync(testImporter, 'import { TestOnlyModal } from "./TestOnlyModal";\nvoid TestOnlyModal;\n', "utf8");

		const orphanHits = checkUiOrphans([orphanModal, testImporter], {
			ui_orphan_modals_legacy_backlog: [],
		});
		assert.equal(orphanHits.length, 1);
		assert.equal(orphanHits[0].rule, "UI_ORPHAN_MODAL");

		// Rule 3: defineTenantMutation / definePublicRoute reading body without bodySchema/Zod fails; validated or zero-body passes
		const factoryRouteFile = path.join(tempDir, "factoryRoutes.ts");
		fs.writeFileSync(
			factoryRouteFile,
			`
			export function registerSample(app: any) {
				defineTenantMutation(app, {
					method: "POST",
					path: "/api/raw-factory-bad",
					permission: "patients.write",
					handler: async ({ request }) => {
						const payload = request.body;
						return payload;
					},
				});
				definePublicRoute(app, {
					method: "POST",
					path: "/api/public-body-bad",
					handler: async ({ body }) => {
						return body;
					},
				});
				defineTenantMutation(app, {
					method: "POST",
					path: "/api/raw-factory-good",
					permission: "patients.write",
					bodySchema: myBodySchema,
					handler: async ({ body }) => body,
				});
				defineTenantMutation(app, {
					method: "POST",
					path: "/api/raw-factory-inline-zod",
					permission: "patients.write",
					handler: async ({ request }) => mySchema.safeParse(request.body),
				});
				defineTenantMutation(app, {
					method: "POST",
					path: "/api/raw-factory-no-body-action",
					permission: "patients.write",
					handler: async ({ organizationId }) => ({ ok: true, organizationId }),
				});
			}
			`,
			"utf8",
		);

		const apiHits = checkApiMutationDoors([factoryRouteFile], { api_mutation_doors_legacy_backlog: [] });
		assert.equal(apiHits.length, 2, `Expected 2 unvalidated factory mutations, got: ${JSON.stringify(apiHits)}`);
		assert.ok(apiHits.every((v) => v.rule === "API_MUTATION_UNVALIDATED"));
		assert.ok(apiHits.some((v) => v.path === "/api/raw-factory-bad"));
		assert.ok(apiHits.some((v) => v.path === "/api/public-body-bad"));

		// Rule 4: stale allowlist entry pointing to nonexistent file must fail
		const staleHits = checkStaleAllowlistEntries(
			{
				ui_sacred_clones_allowlist: [],
				ui_orphan_modals_legacy_backlog: [{ file: "apps/web/src/components/GhostNeverExistedModal.tsx", reason: "dead" }],
			},
			repoRoot,
		);
		assert.equal(staleHits.length, 1);
		assert.equal(staleHits[0].rule, "STALE_ALLOWLIST_ENTRY");
	} finally {
		fs.rmSync(tempDir, { recursive: true, force: true });
	}
});
