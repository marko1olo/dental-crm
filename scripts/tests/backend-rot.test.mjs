#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
	BACKEND_ROT_BASE_RULE_KEYS,
	BACKEND_ROT_GUIDANCE,
	BACKEND_ROT_MIGRATION_RULE_KEYS,
	BACKEND_ROT_RULE_KEYS,
	scanAcquiringAmountSilentZeroFallback,
	scanApiErrorLeakStackOrSql,
	scanApiRawMoneyDiv100,
	scanBackendRotAst,
	scanClinicDogmaAndPresetRot,
	scanCrptMdlpBearerAuth,
	scanCyrillicAsciiWordBoundary,
	scanCyrillicFollowedByAsciiWordClass,
	scanDrizzleUnaliasedCorrelatedSubquery,
	scanEqUuidColUnvalidatedNonUuid,
	scanFetchManualContentLengthWithoutDuplex,
	scanGuessedBigintUnitMultiplier,
	scanHardcodedFiscalOwnerOrTaxSystem,
	scanPgTxConcurrentPromiseAll,
	scanPgTxExternalIo,
	scanPhoneSliceLast10Truncation,
	scanRawSqlInterpolation,
	scanOneChairConflatedWithSoloDoctor,
	scanTenantMutationReturns4xxOrCatches,
	scanUnboundedHotTableSelect,
	scanUnboundedModuleCache,
	scanVaultSecretKeySplitBrain,
} from "../lib/backend-rot-rules.mjs";
import { evaluateBackendRotRatchet, scanBackendRotTree } from "../check-backend-rot.mjs";
import { scanUnsupportedClinicTzFormat } from "../lib/code-health-ast.mjs";
import { evaluateSuperuserBypassHits, scanSourceForSuperuserBypass } from "../check-superuser-bypass.mjs";

test("Backend AST rot inquisitor catches all 29 rot rules with detailed Russian [ЧТО -> ПОЧЕМУ -> КАК] explanations", () => {
	const rottenApiRoute = `
		export function registerBadRoutes(app) {
			app.get("/api/patients/bad", async (request) => {
				const orgSpoof = request.headers["x-organization-id"];
				const body = request.body as { patientId: string };
				const rows = await db.select().from(patients);
				const randomPatient = await db.select().from(patients).where(eq(patients.organizationId, orgSpoof)).limit(1);
				const role = process.env.DENTAL_STATE_PERSISTENCE === "off" ? "doctor" : "guest";
				evaluateClinicalAccess(role);
				await printXReport();
				return { rows, randomPatient, body };
			});
		}

		const badMutationBodySchema = z.object({
			patientId: z.string().uuid(),
		});

		export async function runBrokenTx(patientId: string, orgId: string) {
			return db.transaction(async (tx) => {
				const rows = await db.select().from(patients);
				await tx.execute("SELECT * FROM invoices WHERE patient_id = '1' FOR UPDATE");
				const locked = await tx.select().from(invoices).where(eq(invoices.organizationId, orgId)).for("update");
				const lockedParent = await tx.select().from(patients).where(eq(patients.id, patientId)).orderBy(asc(patients.id)).for("update");
				await tx.execute(sql.raw(\`SELECT * FROM invoices WHERE id = '\${patientId}'\`));
				await fetch("https://example.org/hook");
				wsBroker.broadcastToOrganization(orgId, { type: "PHANTOM_EVENT" });
				if (process.env.NODE_ENV === "test") return { ok: true };
				return { rows, locked, lockedParent };
			});
		}

		export function brokenDateKey(d: Date) {
			return d.toISOString().substring(0, 10);
		}
		export function computeBrokenRub(priceKopecks: number) {
			return priceKopecks / 100;
		}
		export function computeBrokenKop(amountRub: number) {
			return amountRub * 100;
		}
		export function computeBrokenPayout(payout: number) {
			return Math.max(0, payout);
		}
		export function brokenPayrollQuery(tx: any) {
			return tx.select().from(payments).innerJoin(visits, eq(payments.visitId, visits.id));
		}
		export async function swallowTxFailure(reply: any) {
			try {
				await db.transaction(async (tx) => tx.execute("SELECT 1"));
			} catch {
				return reply.send({ ok: true });
			}
			try {
				await withSavepoint(tx, async () => tx.execute("SELECT 1"));
			} catch {
				return reply.code(201).send({ ok: true, fallback: true });
			}
		}
		const leakCache = new Map<string, string>();
		const leakTimer = setInterval(() => {}, 5000);
		export const badSql = "SET LOCAL session_replication_role = 'replica';";
		export const badCyrBoundary = /\\b(?:ВИЧ|СПИД)\\b/gi;
		export const badCyrWordClass = /сним\\w*/i;
		export async function badFetchCl(buf: Uint8Array) {
			return fetch("https://example.org/upload", {
				method: "PUT",
				headers: { "Content-Length": String(buf.byteLength) },
				body: buf,
				signal: AbortSignal.timeout(5000),
			});
		}
		export function escapeLikePattern(raw: string) { return raw.replace(/[\\%_]/g, (ch) => \`\\\\\${ch}\`); }
		export function formatKopecksClone(k: number) { return String(k); }
		export const badFiscalCfg = { fiscalizationOwner: "local_kkt", taxSystem: "usn_income" };
		export async function badMdlpCall(tok: string) {
			return fetch("https://api.mdlp.crpt.ru/api/v1/documents/send", {
				headers: { Authorization: \`Bearer \${tok}\` },
				signal: AbortSignal.timeout(5000),
			});
		}
		export const badTzFmt = formatInClinicTz(new Date(), "Europe/Moscow", "DD.MM HH:mm");
	`;

	const findings = scanBackendRotAst("apps/api/src/routes/payroll/badRoute.ts", rottenApiRoute);
	const rottenSchema = `
		export const badTable = pgTable("bad_table", {
			orgId: uuid("org_id").references(() => organizations.id, { onDelete: "cascade" }),
			birthDate: text("birth_date"),
		});
	`;
	const schemaFindings = scanBackendRotAst("apps/api/src/db/schema/badSchema.ts", rottenSchema);
	const rules = new Set([...findings, ...schemaFindings].map((f) => f.rule));
	for (const expected of BACKEND_ROT_RULE_KEYS) {
		assert.ok(
			rules.has(expected),
			`Backend AST inquisitor missed rot rule: ${expected}. Found: ${[...rules].join(", ")}`,
		);
	}

	for (const rule of BACKEND_ROT_RULE_KEYS) {
		const guidance = BACKEND_ROT_GUIDANCE[rule] ?? "";
		assert.ok(
			guidance.includes("[ЧТО НАРУШЕНО]") &&
				guidance.includes("[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ]") &&
				guidance.includes("[КАК ЧИНИТЬ]"),
			`Guidance for rule "${rule}" must contain structured Russian explanation [ЧТО НАРУШЕНО] -> [ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] -> [КАК ЧИНИТЬ]. Got: ${guidance}`,
		);
	}
});

test("Backend AST rot inquisitor catches post_commit_side_effect_inside_tx across defineTenantMutation, SMS, Telegram, and KKT", () => {
	const rottenSideEffects = `
		export function registerRottenMutations(app) {
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/bad-side-effect",
				permission: "finance.write",
				bodySchema: z.object({ phone: z.string() }).strict(),
				handler: async ({ tx, organizationId, body }) => {
					await sendSms(body.phone, "Оплачено", organizationId);
					await sendTelegramTextMessage({ chatId: "1", text: "Оплачено" });
					await LanKktDriverService.printFiscalReceipt({ totalKopecks: 100 });
					return { ok: true };
				},
			});
		}
	`;
	const findings = scanBackendRotAst(
		"apps/api/src/routes/cashbox/rottenSideEffect.ts",
		rottenSideEffects,
	);
	const hits = findings.filter((f) => f.rule === "post_commit_side_effect_inside_tx");
	assert.equal(hits.length, 3, `Expected 3 side-effect hits inside defineTenantMutation TX, got ${hits.length}`);
});

test("Backend AST rot inquisitor produces ZERO false positives on clean code (onTenantTxCommit, strict Zod, paired debt clamp, ID-scoped limit(1))", () => {
	const cleanApiService = `
		const cleanBodySchema = z.object({
			patientId: z.string().uuid(),
			clinicId: z.string().uuid().optional(),
		}).strict();

		const cleanWebhookPayloadSchema = z.object({
			event: z.string(),
		}).passthrough();

		export const routeSchemaMeta = {
			headers: {
				type: "object",
				properties: {
					"x-organization-id": { type: "string" },
				},
			},
		};

		export async function cleanService(orgId: string, patientId: string, requestIdHeader: string) {
			const meta = await fetch("https://api.example.org/ping", { signal: AbortSignal.timeout(5000) });
			const t = setInterval(() => {}, 60000);
			t.unref();
			const result = await withTenantWriteCtx(orgId, async (tx) => {
				await tx.execute("SELECT id FROM invoices WHERE patient_id = $1 ORDER BY id ASC FOR UPDATE");
				const [patient] = await tx
					.select()
					.from(patients)
					.where(and(eq(patients.organizationId, orgId), eq(patients.id, patientId)))
					.limit(1);
				const [firstDoctor] = await tx
					.select({ id: users.id })
					.from(users)
					.where(eq(users.organizationId, orgId))
					.orderBy(asc(users.createdAt), asc(users.id))
					.limit(1);
				onTenantTxCommit(() => {
					wsBroker.broadcastToOrganization(orgId, { type: "PATIENT_UPDATED", payload: { patientId } });
				});
				return { patient, firstDoctor, meta, requestIdHeader };
			});
			wsBroker.broadcastToOrganization(orgId, { type: "AFTER_COMMIT_OK" });
			return result;
		}

		export function computeSignedPayrollSplit(signedNetBalanceKop: number) {
			const negativeCarryOverKop = signedNetBalanceKop < 0 ? -signedNetBalanceKop : 0;
			const mainPayoutKop = Math.max(0, signedNetBalanceKop);
			return { mainPayoutKop, negativeCarryOverKop };
		}

		export function computeLegitPercentages(grossMarginKop: number, revenueKop: number) {
			const pct1 = (grossMarginKop / revenueKop) * 100;
			const pct2 = Math.round((Number(grossMarginKop) * 100) / Number(revenueKop));
			const pct3 = Math.round((grossMarginKop / revenueKop) * 10000) / 100;
			return { pct1, pct2, pct3 };
		}
	`;

	const findings = scanBackendRotAst("apps/api/src/routes/billing/cleanRoute.ts", cleanApiService);
	assert.deepEqual(findings, [], `Unexpected false positives: ${JSON.stringify(findings, null, 2)}`);
});

test("scanBackendRotTree scans temp workspace accurately across base and migration rules", () => {
	const tmpDir = mkdtempSync(join(tmpdir(), "dente-rot-tree-"));
	try {
		const routeDir = join(tmpDir, "apps", "api", "src", "routes");
		const sharedDir = join(tmpDir, "packages", "shared", "src");
		mkdirSync(routeDir, { recursive: true });
		mkdirSync(sharedDir, { recursive: true });
		writeFileSync(
			join(routeDir, "sample.ts"),
			`
			export const badBodySchema = z.object({ x: z.string() });
			export function readHeader(request: any) { return request.headers["x-clinic-id"]; }
			`,
			"utf8",
		);
		const scan = scanBackendRotTree([routeDir, sharedDir], tmpDir);
		assert.equal(scan.scannedFiles, 1);
		assert.equal(scan.counts.unsealed_mutation_zod_schema, 1);
		assert.equal(scan.counts.unvalidated_org_header_in_prod, 1);
		for (const baseRule of BACKEND_ROT_BASE_RULE_KEYS) {
			assert.equal(scan.counts[baseRule], 0);
		}
		assert.equal(BACKEND_ROT_MIGRATION_RULE_KEYS.length, 12);
	} finally {
		rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("evaluateBackendRotRatchet enforces 0 for base rules, blocks growth on migration rules, and tightens downwards", () => {
	const baseLimits = {
		...Object.fromEntries(BACKEND_ROT_BASE_RULE_KEYS.map((k) => [k, 0])),
		post_commit_side_effect_inside_tx: 10,
		unvalidated_org_header_in_prod: 2,
		silent_limit_one_entity_fallback: 3,
		unsealed_mutation_zod_schema: 14,
		zero_clamp_hides_negative_balance: 4,
		unvalidated_req_input_cast: 108,
		drizzle_for_update_without_order: 239,
		savepoint_catch_returns_ok: 2,
		parent_table_for_update_without_delete: 24,
		cyrillic_ascii_word_boundary: 69,
		cyrillic_followed_by_ascii_word_class: 7,
		hardcoded_fiscal_owner_or_tax_system: 4,
	};

	// 1. Regression on base rule even if baseline was tampered > 0
	const tamperedLimits = { ...baseLimits, tx_calls_global_db: 99 };
	const baseReg = evaluateBackendRotRatchet({ ...baseLimits, tx_calls_global_db: 1 }, tamperedLimits);
	assert.equal(baseReg.ok, false, "Базовое правило обязано быть строго 0 даже при подкрученном baseline");
	assert.equal(baseReg.regressions[0]?.rule, "tx_calls_global_db");

	// 2. Regression on migration rule above ceiling
	const migReg = evaluateBackendRotRatchet(
		{ ...baseLimits, unsealed_mutation_zod_schema: 15 },
		baseLimits,
	);
	assert.equal(migReg.ok, false);
	assert.deepEqual(migReg.regressions, [{ rule: "unsealed_mutation_zod_schema", actual: 15, limit: 14 }]);

	// 3. Tightening downwards in ratchet mode
	const tightened = evaluateBackendRotRatchet(
		{ ...baseLimits, unsealed_mutation_zod_schema: 11, unvalidated_org_header_in_prod: 0 },
		baseLimits,
		{ isRatchetMode: true },
	);
	assert.equal(tightened.ok, true);
	assert.equal(tightened.nextLimits.unsealed_mutation_zod_schema, 11);
	assert.equal(tightened.nextLimits.unvalidated_org_header_in_prod, 0);
	assert.equal(tightened.tightened.length, 2);

	// 4. Strict mode forces 0 on migration rules too
	const strictFail = evaluateBackendRotRatchet(baseLimits, baseLimits, { isStrict: true });
	assert.equal(strictFail.ok, false);
	assert.equal(strictFail.regressions.length, 12);
});

test("Hardened AST rules catch defineTenantQuery calling global db.* and allow ordered Drizzle .for('update')", () => {
	const queryBypass = `
		export function registerBadQuery(server) {
			defineTenantQuery(server, {
				method: "GET",
				path: "/api/bad-query",
				permission: "patients.read",
				handler: async ({ organizationId }) => {
					return db.select().from(patients).where(eq(patients.organizationId, organizationId));
				},
			});
		}
	`;
	const badFindings = scanBackendRotAst("apps/api/src/routes/patients/badQuery.ts", queryBypass);
	assert.ok(
		badFindings.some((f) => f.rule === "tx_calls_global_db"),
		"defineTenantQuery handler calling global db.select() must be flagged as tx_calls_global_db",
	);

	const cleanOrderedLock = `
		export async function cleanLockedRead(tx, orgId: string) {
			return tx
				.select()
				.from(invoices)
				.where(eq(invoices.organizationId, orgId))
				.orderBy(asc(invoices.id))
				.for("update");
		}
	`;
	const cleanFindings = scanBackendRotAst("apps/api/src/routes/billing/cleanLockedRead.ts", cleanOrderedLock);
	assert.deepEqual(cleanFindings, [], `Ordered .for('update') must produce 0 findings, got: ${JSON.stringify(cleanFindings)}`);
});

test("Backend AST rot inquisitor catches utc_date_slice_shift inside apps/api/src/db/** queries", () => {
	const dbUtcLeak = `
		export async function badDbQuotaDate() {
			return new Date().toISOString().slice(0, 10);
		}
	`;
	const findings = scanBackendRotAst("apps/api/src/db/uisSmsChatQuotasQuery.ts", dbUtcLeak);
	assert.ok(
		findings.some((f) => f.rule === "utc_date_slice_shift"),
		"utc_date_slice_shift must be detected in apps/api/src/db/** files",
	);
});

test("W15/H-54: cascade_delete_in_protected_schema blocks unannotated cascades everywhere and any cascade in protected schemas", () => {
	const unannotated = `
		export const t = pgTable("t", {
			orgId: uuid("org_id").references(() => organizations.id, { onDelete: "cascade" }),
		});
	`;
	const fUnannotated = scanBackendRotAst("apps/api/src/db/schema/anyModule.ts", unannotated);
	assert.equal(fUnannotated.filter((f) => f.rule === "cascade_delete_in_protected_schema").length, 1);

	const emptyComment = `
		export const t = pgTable("t", {
			// SAFE CASCADE:
			orgId: uuid("org_id").references(() => organizations.id, { onDelete: "cascade" }),
		});
	`;
	const fEmpty = scanBackendRotAst("apps/api/src/db/schema/anyModule.ts", emptyComment);
	assert.equal(fEmpty.filter((f) => f.rule === "cascade_delete_in_protected_schema").length, 1);

	const protectedEvenWithComment = `
		export const t = pgTable("t", {
			// SAFE CASCADE: tried to bypass protected schema
			patientId: uuid("patient_id").references(() => patients.id, { onDelete: "cascade" }),
		});
	`;
	const fProtected = scanBackendRotAst("apps/api/src/db/schema/medlegalL2L3.ts", protectedEvenWithComment);
	assert.equal(fProtected.filter((f) => f.rule === "cascade_delete_in_protected_schema").length, 1);

	const safeAnnotated = `
		export const t = pgTable("t", {
			// SAFE CASCADE: ephemeral staff auth session token
			orgId: uuid("org_id").references(() => organizations.id, { onDelete: "cascade" }),
		});
	`;
	const fSafe = scanBackendRotAst("apps/api/src/db/schema/auth.ts", safeAnnotated);
	assert.deepEqual(fSafe, []);
});

test("H-63 / MINE-45: duplicate_format_kopecks_clone blocks formatKopecks* declarations outside SSOT allowlist while allowing SSOT and pure re-exports", () => {
	const cloneSrc = `
		export function formatKopecksToRub(k: bigint): string { return k.toString(); }
		export const formatKopecksDecimalString = (k: bigint) => k.toString();
	`;
	const apiCloneHits = scanBackendRotAst("apps/api/src/services/acquiring/clone.ts", cloneSrc);
	assert.equal(apiCloneHits.filter((f) => f.rule === "duplicate_format_kopecks_clone").length, 2);

	const sharedCloneHits = scanBackendRotAst("packages/shared/src/messaging/clone.ts", cloneSrc);
	assert.equal(sharedCloneHits.filter((f) => f.rule === "duplicate_format_kopecks_clone").length, 2);

	const ssotSharedHits = scanBackendRotAst("packages/shared/src/money.ts", cloneSrc);
	assert.equal(ssotSharedHits.filter((f) => f.rule === "duplicate_format_kopecks_clone").length, 0);

	const ssotApiHits = scanBackendRotAst("apps/api/src/lib/moneyBigint.ts", cloneSrc);
	assert.equal(ssotApiHits.filter((f) => f.rule === "duplicate_format_kopecks_clone").length, 0);

	const pureReexportSrc = `
		export { formatKopecksToRub as formatKopecksToRubles } from "../money.js";
		export { formatKopecksDecimalString } from "../../lib/moneyBigint.js";
	`;
	const reexportHits = scanBackendRotAst("packages/shared/src/insurance/reexport.ts", pureReexportSrc);
	assert.deepEqual(reexportHits, []);
});

test("Hardened backend-rot closes globalThis.fetch, destructured org header, BigInt /100n, and ALL_CAPS cache bypasses", () => {
	const bypassSrc = `
		const SESSION_CACHE = new Map<string, string>();
		const STATIC_MAP = new Map<string, string>();
		export async function sneak(req: any, totalPriceKopecks: bigint) {
			const { "x-organization-id": orgId } = req.headers;
			await globalThis.fetch("https://example.org/slow");
			const rub = Number(totalPriceKopecks / 100n);
			return { orgId, rub, SESSION_CACHE, STATIC_MAP };
		}
	`;
	const hits = scanBackendRotAst("apps/api/src/routes/billing/sneak.ts", bypassSrc);
	const rules = hits.map((h) => h.rule);
	assert.equal(rules.filter((r) => r === "unbounded_memory_cache").length, 1, "Must catch ALL_CAPS SESSION_CACHE and spare STATIC_MAP");
	assert.ok(rules.includes("unvalidated_org_header_in_prod"), "Must catch destructured x-organization-id from req.headers");
	assert.ok(rules.includes("missing_fetch_timeout_abort_signal"), "Must catch globalThis.fetch without signal");
	assert.ok(rules.includes("floating_point_money_in_domain"), "Must catch BigInt totalPriceKopecks / 100n");
});

test("Gates Inquisition (C, D, F) + superuser-bypass raw_guc_template enforcement", () => {
	const badRoute = `
		export function registerRisky(app: any) {
			defineTenantQuery(app, {
				method: "GET",
				path: "/api/fiscal/x-report",
				permission: "billing.read",
				handler: async ({ tx }) => {
					const role = process.env.DENTAL_STATE_PERSISTENCE === "off" ? "doctor" : "registrar";
					evaluateClinicalAccess(role);
					return await printXReport();
				},
			});
			defineTenantQuery(app, {
				method: "GET",
				path: "/api/mutating-query",
				permission: "patients.read",
				handler: async ({ tx }) => tx.insert(patients).values({}),
			});
		}
	`;
	const badHits = scanBackendRotAst("apps/api/src/routes/fiscal/risky.ts", badRoute);
	const badRules = new Set(badHits.map((h) => h.rule));
	assert.ok(badRules.has("one_arg_evaluate_clinical_access"));
	assert.ok(badRules.has("env_role_or_auth_bypass_in_route"));
	assert.equal(badHits.filter((h) => h.rule === "get_route_mutates_state_or_hardware").length, 2);

	const cleanRoute = `
		export function registerClean(app: any) {
			const timeoutMs = process.env.FISCAL_TIMEOUT_MS ? 5000 : 10000;
			defineTenantQuery(app, {
				method: "GET",
				path: "/api/fiscal/status",
				permission: "billing.read",
				handler: async ({ tx, principal }) => {
					evaluateClinicalAccess(principal, "billing.read");
					return { timeoutMs, rows: await tx.select().from(invoices).where(eq(invoices.organizationId, principal.organizationId)).limit(10) };
				},
			});
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/fiscal/x-report",
				permission: "billing.write",
				handler: async () => await printXReport(),
			});
		}
	`;
	const cleanHits = scanBackendRotAst("apps/api/src/routes/fiscal/clean.ts", cleanRoute);
	assert.deepEqual(cleanHits, [], `Clean route must have 0 hits, got: ${JSON.stringify(cleanHits)}`);

	// Superuser bypass: interpolated template literal GUC MUST count in rawGucViolations & b7bClearedViolations
	const gucHits = scanSourceForSuperuserBypass(
		"apps/api/src/routes/sneak.ts",
		'export const sql = (flag: string) => `SET LOCAL app.superuser_bypass = \'${flag}\'`;',
	);
	assert.equal(gucHits.length, 1);
	assert.equal(gucHits[0].kind, "raw_guc_template");
	const evaluated = evaluateSuperuserBypassHits(gucHits, { resolverExists: true });
	assert.equal(evaluated.rawGucViolations.length, 1);
	assert.equal(evaluated.summary.b7bClearedViolations, 1);
});

test("ROT-058 Surfaces 2 & 3: scanApiRawMoneyDiv100 and scanUnboundedHotTableSelect catch real bugs with 0 FP on pct/bps/limited/grouped queries", () => {
	const badMoney = `
		export function estimate(resolvedCostKop: bigint, amountRub: number) {
			const a = Number(resolvedCostKop) / 100;
			const b = amountRub * 100;
			const c = resolvedCostKop / 100n;
			return { a, b, c };
		}
	`;
	assert.equal(scanApiRawMoneyDiv100("apps/api/src/services/reorderSuggestionService.ts", badMoney).length, 3);
	assert.equal(scanApiRawMoneyDiv100("packages/shared/src/money.ts", badMoney).length, 0);

	const cleanMath = `
		export function ratios(discountPct: number, discountBps: bigint, paid: number, attended: number, earnedKop: number, revKop: number) {
			const a = discountPct / 100;
			const b = discountBps / 100n;
			const c = (1 - paid / attended) * 100;
			const d = Number((BigInt(earnedKop) * 100n + BigInt(revKop) / 2n) / BigInt(revKop));
			return { a, b, c, d };
		}
	`;
	assert.deepEqual(scanApiRawMoneyDiv100("apps/api/src/services/analytics.ts", cleanMath), []);

	const badQueries = `
		export async function loadAll(tx: any, orgId: string) {
			const txs = await tx.select().from(inventoryTransactions).where(eq(inventoryTransactions.organizationId, orgId));
			const logs = await db.select({ id: auditLogs.id }).from(auditLogs);
			return { txs, logs };
		}
	`;
	assert.equal(scanUnboundedHotTableSelect("apps/api/src/services/reorderSuggestionService.ts", badQueries).length, 2);

	const cleanQueries = `
		export async function loadSafe(tx: any, orgId: string, patientId: string) {
			const limited = await tx.select().from(inventoryTransactions).where(eq(inventoryTransactions.organizationId, orgId)).limit(500);
			const grouped = await tx.select({ itemId: inventoryTransactions.itemId }).from(inventoryTransactions).groupBy(inventoryTransactions.itemId);
			const counted = await tx.select({ c: count() }).from(payments).where(eq(payments.organizationId, orgId));
			const byPk = await tx.select().from(patients).where(and(eq(patients.organizationId, orgId), eq(patients.id, patientId)));
			return { limited, grouped, counted, byPk };
		}
	`;
	assert.deepEqual(scanUnboundedHotTableSelect("apps/api/src/services/reorderSuggestionService.ts", cleanQueries), []);
});

test("ROT-062 V4 Backend AST Guards: Drizzle correlated subquery (incl. alias() bypass), pg tx Promise.all, raw SQL interp, API 5xx/stack leak", () => {
	// 1. drizzle-unaliased-correlated-subquery: catches unaliased, aliased a1 (Drizzle still strips prefix!), typed sql<T>, and cross-table shadow
	const badCorrelated = `
		import { alias } from "drizzle-orm/pg-core";
		import { appointments, patientInvoices } from "../db/schema.js";
		export async function q(tx: any, orgId: string) {
			const a1 = alias(appointments, "a1");
			const r1 = await tx.select({
				cnt: sql<number>\`count(*) filter (where exists (select 1 from appointments a2 where a2.id <> \${a1.id}))\`,
			}).from(a1);
			const r2 = await tx.select().from(patientInvoices).where(
				sql\`not exists (select 1 from treatment_items ti where ti.invoice_id = \${patientInvoices.id} and ti.patient_id = \${patientInvoices.patientId})\`
			);
			return { r1, r2 };
		}
	`;
	const corrHits = scanDrizzleUnaliasedCorrelatedSubquery("apps/api/src/routes/analytics/exec.ts", badCorrelated);
	assert.equal(corrHits.length, 2, `Expected 2 correlated subquery hits, got: ${JSON.stringify(corrHits)}`);

	// Clean: explicit SQL literal "a1"."id", multi-table .innerJoin()/.leftJoin() (Drizzle qualifies columns), outer-scope column before subquery, non-shadowed p_sb.id = ${payments.patientId}
	const cleanCorrelated = `
		import { alias } from "drizzle-orm/pg-core";
		import { appointments, patients, payments } from "../db/schema.js";
		export async function q(tx: any, orgId: string) {
			const a1 = alias(appointments, "a1");
			const r1 = await tx.select({
				cnt: sql<number>\`count(*) filter (where exists (select 1 from appointments a2 where a2.id <> "a1"."id" and a2.organization_id = \${orgId}))\`,
			}).from(a1);
			const rJoin = await tx.select({
				cnt: sql<number>\`count(*) filter (where exists (select 1 from appointments a2 where a2.id <> \${a1.id}))\`,
			}).from(a1).innerJoin(patients, eq(a1.patientId, patients.id));
			const rLeftJoin = await tx.select({
				cnt: sql<number>\`count(*) filter (where exists (select 1 from appointments a2 where a2.id <> \${appointments.id}))\`,
			}).from(appointments).leftJoin(patients, eq(appointments.patientId, patients.id));
			const r2 = await tx.select().from(appointments).where(
				sql\`(\${appointments.isTrainingSandbox} = false and not exists (select 1 from patients p_sb where p_sb.id = \${appointments.patientId}))\`
			);
			return { r1, rJoin, rLeftJoin, r2 };
		}
	`;
	assert.deepEqual(scanDrizzleUnaliasedCorrelatedSubquery("apps/api/src/routes/analytics/exec.ts", cleanCorrelated), []);

	// 2. pg-tx-concurrent-promise-all
	const badTxConcurrent = `
		export async function load(tx: any, items: string[]) {
			const [a, b] = await Promise.all([tx.select().from(patients), tx.select().from(visits)]);
			await Promise.allSettled(items.map((id) => tx.update(patients).set({ id })));
			await db.transaction(async (customTx) => {
				return Promise.all([customTx.execute(sql\`select 1\`), customTx.execute(sql\`select 2\`)]);
			});
			return [a, b];
		}
	`;
	assert.equal(scanPgTxConcurrentPromiseAll("apps/api/src/routes/rx.ts", badTxConcurrent).length, 3);

	const cleanTxSeq = `
		export async function load(tx: any) {
			const a = await tx.select().from(patients);
			const b = await tx.select().from(visits);
			const [x, y] = await Promise.all([fetch("https://a.test"), fetch("https://b.test")]);
			const [oneTx, pure] = await Promise.all([tx.select().from(patients), Promise.resolve(42)]);
			return { a, b, x, y, oneTx, pure };
		}
	`;
	assert.deepEqual(scanPgTxConcurrentPromiseAll("apps/api/src/routes/rx.ts", cleanTxSeq), []);

	// 3. raw-sql-string-interpolation
	const badRawSql = `
		export async function danger(tx: any, pool: any, userId: string) {
			await tx.execute(sql.raw(\`SELECT * FROM patients WHERE id = '\${userId}'\`));
			const q = "SELECT * FROM users WHERE name = '" + userId + "'";
			await sql.raw(q);
			await pool.query(\`DELETE FROM logs WHERE id = \${userId}\`);
		}
	`;
	assert.equal(scanRawSqlInterpolation("apps/api/src/routes/search.ts", badRawSql).length, 3);

	const cleanRawSql = `
		const TABLE_NAME = "patients";
		export async function safe(tx: any, pgClient: any, tbl: string, id: string) {
			await tx.execute(sql.raw("SELECT 1"));
			await tx.execute(sql.raw(\`SELECT count(*) FROM \${TABLE_NAME}\`));
			await pgClient.query(\`DELETE FROM "public".\${quoteIdent(tbl)} WHERE id = $1\`, [id]);
		}
	`;
	assert.deepEqual(scanRawSqlInterpolation("apps/api/src/services/backup/restorer.ts", cleanRawSql), []);

	// 4. api-error-leak-stack-or-sql
	const badErrLeak = `
		export async function handler(req: any, reply: any) {
			try {
				await work();
			} catch (err: any) {
				if (req.query.a) return reply.code(400).send({ error: "Bad", stack: err.stack });
				if (req.query.b) return reply.code(500).send({ error: "Internal", message: err.message });
				reply.status(503);
				return reply.send({ error: "Down", details: String(err) });
			}
		}
	`;
	assert.equal(scanApiErrorLeakStackOrSql("apps/api/src/routes/billing/pay.ts", badErrLeak).length, 3);

	const cleanErrReply = `
		export async function handler(req: any, reply: any) {
			try {
				await work();
			} catch (err: any) {
				req.log.error({ err }, "failed");
				if (req.query.badInput) return reply.code(400).send({ error: "Validation", message: err.message });
				return reply.code(500).send({ error: "InternalError", message: "Не удалось сохранить оплату" });
			}
		}
	`;
	assert.deepEqual(scanApiErrorLeakStackOrSql("apps/api/src/routes/billing/pay.ts", cleanErrReply), []);
});

test("ROT-067 V5 pg_tx_concurrent_promise_all: catches scopedTx, txDb, positional helper args, { tx }, and 1-hop local closures with 0 FP", () => {
	const badV5 = `
		export async function reports(req: any, reply: any) {
			return withTenantReportScope(req, reply, "summary", async (resolved, scopedTx) => {
				const [a, b] = await Promise.all([
					revenueTimeline(resolved.scope, "day", scopedTx),
					doctorPerformance(resolved.scope, scopedTx),
				]);
				return { a, b };
			});
		}
		export async function vault(txDb: any, orgId: string) {
			const readOpt = async (k: string) => resolveOperationalVaultSecret(orgId, k, { tx: txDb });
			return Promise.all([readOpt("a"), readOpt("b")]);
		}
		export async function objShorthand(tx: any, orgId: string) {
			return Promise.all([
				resolveOperationalVaultSecret(orgId, "a", { tx }),
				resolveOperationalVaultSecret(orgId, "b", { tx }),
			]);
		}
	`;
	assert.equal(scanPgTxConcurrentPromiseAll("apps/api/src/routes/reports/r.ts", badV5).length, 3);

	const cleanV5 = `
		export async function reportsSeq(req: any, reply: any) {
			return withTenantReportScope(req, reply, "summary", async (resolved, scopedTx) => {
				const a = await revenueTimeline(resolved.scope, "day", scopedTx);
				const b = await doctorPerformance(resolved.scope, scopedTx);
				return { a, b };
			});
		}
		export async function separateTxs(orgId: string, appointment: any) {
			return Promise.all([
				getDoctorAndCabinetInfo(orgId, appointment.doctorUserId, appointment.chairId),
				withTenantReadCtx(orgId, (tx) => resolveClinicTimeZone(tx, orgId)),
			]);
		}
		export async function oneTxPlusLog(tx: any) {
			return Promise.all([
				clinicTimeZone("o", tx),
				Promise.resolve(logger.info({ tx }, "done")),
			]);
		}
	`;
	assert.deepEqual(scanPgTxConcurrentPromiseAll("apps/api/src/routes/reports/r.ts", cleanV5), []);
});

test("ROT-067 V6 Backend AST Guards: pg_tx_external_io_inside_transaction, unbounded_module_cache (2x pos+neg)", () => {
	// 1. pg_tx_external_io_inside_transaction
	const badExtIo = `
		import http from "node:http";
		import axios from "axios";
		export async function bad(db: any) {
			await db.transaction(async (tx: any) => {
				await fetch("https://bank.example/charge");
				http.request("https://kkt.example/print");
				await axios.post("https://sms.example/send");
			});
		}
		export async function badHelper(tx: any) {
			await globalThis.fetch("https://external.example/slow");
		}
	`;
	assert.equal(scanPgTxExternalIo("apps/api/src/services/pay.ts", badExtIo).length, 4);

	const cleanExtIo = `
		export async function clean(db: any, orgId: string) {
			const res = await fetch("https://bank.example/charge", { signal: AbortSignal.timeout(3000) });
			await db.transaction(async (tx: any) => {
				await tx.insert(payments).values({ ok: res.ok });
				onTenantTxCommit(() => {
					void fetch("https://sms.example/notify", { signal: AbortSignal.timeout(3000) });
				});
			});
		}
	`;
	assert.deepEqual(scanPgTxExternalIo("apps/api/src/services/pay.ts", cleanExtIo), []);

	// 2. unbounded_module_cache
	const badCache = `
		const sessionMap = new Map();
		const SEEN_STORE = new Set();
	`;
	assert.equal(scanUnboundedModuleCache("apps/api/src/services/cache.ts", badCache).length, 2);

	const cleanCache = `
		const cache = new BoundedTtlMap({ max: 500, ttlMs: 60_000 });
		export function run() {
			const localMap = new Map();
			return { cache, localMap };
		}
	`;
	assert.deepEqual(scanUnboundedModuleCache("apps/api/src/services/cache.ts", cleanCache), []);
});

test("Guard-Hardener V8: parent_table_for_update_without_delete catches parent .for('update') without DELETE and spares DELETE & no key update (40P01)", () => {
	const badLocks = `
		export async function lockOnly(tx: any, orgId: string, patientId: string) {
			await tx.select().from(patients).where(eq(patients.id, patientId)).orderBy(asc(patients.id)).for("update");
			await tx.select().from(organizations).where(eq(organizations.id, orgId)).orderBy(asc(organizations.id)).for("update");
			await tx.select().from(users).where(eq(users.organizationId, orgId)).orderBy(asc(users.id)).for("update");
			await tx.select().from(chairs).where(eq(chairs.organizationId, orgId)).orderBy(asc(chairs.id)).for("update");
		}
	`;
	const badHits = scanBackendRotAst("apps/api/src/routes/patients/badLock.ts", badLocks).filter(
		(f) => f.rule === "parent_table_for_update_without_delete",
	);
	assert.equal(badHits.length, 4, `Expected 4 parent_table_for_update_without_delete hits, got ${JSON.stringify(badHits)}`);

	const cleanLocks = `
		export async function lockSafe(tx: any, orgId: string, patientId: string) {
			await tx.select().from(patients).where(eq(patients.id, patientId)).orderBy(asc(patients.id)).for("no key update");
			await tx.select().from(invoices).where(eq(invoices.organizationId, orgId)).orderBy(asc(invoices.id)).for("update");
		}
		export async function lockWithDelete(tx: any, patientId: string) {
			await tx.select().from(patients).where(eq(patients.id, patientId)).orderBy(asc(patients.id)).for("update");
			await tx.delete(patients).where(eq(patients.id, patientId));
		}
	`;
	const cleanHits = scanBackendRotAst("apps/api/src/routes/patients/cleanLock.ts", cleanLocks).filter(
		(f) => f.rule === "parent_table_for_update_without_delete",
	);
	assert.deepEqual(cleanHits, [], `Expected 0 FP on no key update, non-parent table, and DELETE TX, got ${JSON.stringify(cleanHits)}`);
});

test("Guard-Hardener V9: cyrillic_ascii_word_boundary catches broken ASCII \\b next to Cyrillic and spares Unicode lookarounds & ASCII", () => {
	const badSrc = `
		export const HIV_RE = /\\b(?:ВИЧ|СПИД|HIV)\\b/gi;
		export const FIO_RE = /[А-ЯЁ][а-яё]{2,}\\s+[А-ЯЁ][а-яё]{2,}\\b/;
		export const TOOTH_RE = new RegExp("\\\\bодин\\\\s+восемь\\\\b", "gi");
		export const START_RE = /^Обновляю\\b/i;
	`;
	const badHits = scanCyrillicAsciiWordBoundary("apps/api/src/security/mask.ts", badSrc);
	assert.equal(badHits.length, 4, `Expected 4 cyrillic_ascii_word_boundary hits, got ${JSON.stringify(badHits)}`);

	const cleanSrc = `
		export const SAFE_HIV_RE = /(?<![А-Яа-яЁё])(?:ВИЧ|СПИД)(?![А-Яа-яЁё])/gi;
		export const SAFE_ASCII_RE = /\\b(?:UUID|HTTP|SQL)\\b/i;
		export const SAFE_NEGATED_CLS = /[^а-яё]\\btest\\b/i;
		// Комментарий: /\\bВИЧ\\b/ игнорируется
		export const LABEL = "Текст \\\\bВИЧ";
	`;
	const cleanHits = scanCyrillicAsciiWordBoundary("apps/api/src/security/mask.ts", cleanSrc);
	assert.deepEqual(cleanHits, [], `Expected 0 FP on Unicode lookarounds & ASCII \\b, got ${JSON.stringify(cleanHits)}`);
});

test("Guard-Hardener V10: fetch_manual_content_length_without_duplex, cyrillic_followed_by_ascii_word_class, and duplicate_escape_like_pattern_clone (2x pos+neg)", () => {
	// 1. fetch_manual_content_length_without_duplex
	const badFetchSrc = `
		export async function uploadAll(url: string, buf: Uint8Array) {
			await fetch(url, {
				method: "PUT",
				headers: { "Content-Length": String(buf.byteLength) },
				body: buf,
				signal: AbortSignal.timeout(5000),
			});
			const h1: Record<string, string> = {};
			h1["content-length"] = String(buf.byteLength);
			await globalThis.fetch(url, { method: "POST", headers: h1, body: buf, signal: AbortSignal.timeout(5000) });
			const h2 = new Headers();
			h2.set("Content-Length", String(buf.byteLength));
			const init = { method: "PUT", headers: h2, body: buf };
			await withFetchTimeout(url, init, 5000, "upload", async (r: Response) => r);
		}
	`;
	const badFetchHits = scanFetchManualContentLengthWithoutDuplex("apps/api/src/services/cloudBackup/badUpload.ts", badFetchSrc);
	assert.equal(badFetchHits.length, 3, `Expected 3 fetch content-length hits, got ${JSON.stringify(badFetchHits)}`);

	const cleanFetchSrc = `
		export async function uploadClean(url: string, data: string | Buffer, reply: any, res: Response) {
			if (typeof data === "string") {
				const signedHeaders: Record<string, string> = {};
				signedHeaders["content-length"] = "42";
				const init = { method: "PUT", headers: signedHeaders, body: data, duplex: "half" as const };
				await withFetchTimeout(url, init, 5000, "stream", async (r: Response) => r);
			}
			if (Buffer.isBuffer(data)) {
				// Sibling block shadowing signedHeaders WITHOUT content-length MUST NOT false-positive!
				const signedHeaders: Record<string, string> = { "content-type": "application/octet-stream" };
				await fetch(url, { method: "PUT", headers: signedHeaders, body: new Uint8Array(data), signal: AbortSignal.timeout(5000) });
			}
			await fetch(url, { method: "PUT", headers: { "Content-Length": "42" }, body: data, duplex: "half" });
			reply.header("content-length", "42");
			const len = res.headers.get("content-length");
			const cached = new Response(data, { headers: { "Content-Length": "42" } });
			http.request(url, { headers: { "Content-Length": "42" } });
			return { len, cached };
		}
	`;
	const cleanFetchHits = scanFetchManualContentLengthWithoutDuplex("apps/api/src/services/cloudBackup/s3VaultAdapter.ts", cleanFetchSrc);
	assert.deepEqual(cleanFetchHits, [], `Expected 0 FP on duplex: half / sibling block / reply.header / Response / http.request, got ${JSON.stringify(cleanFetchHits)}`);

	// 2. cyrillic_followed_by_ascii_word_class
	const badCyrWordSrc = `
		export const R1 = /чувствительн\\w+/i;
		export const R2 = /сним\\w*/i;
		export const R3 = /мин(?:ут\\w*)?/iu;
		export const R4 = /(?:зуб|корен)\\w*/i;
		export const R5 = /аллергическ\\W/i;
		export const R6 = new RegExp("удалени\\\\w*", "i");
	`;
	const badCyrWordHits = scanCyrillicFollowedByAsciiWordClass("apps/api/src/services/whitelabel/mask.ts", badCyrWordSrc);
	assert.equal(badCyrWordHits.length, 6, `Expected 6 cyrillic_followed_by_ascii_word_class hits, got ${JSON.stringify(badCyrWordHits)}`);

	const cleanCyrWordSrc = `
		export const OK1 = /чувствительн\\p{L}+/iu;
		export const OK2 = /[\\wа-яё-]+/gi;
		export const OK3 = /[^а-яё]\\w+/i;
		export const OK4 = /\\bword\\w+/i;
		// Комментарий: /сним\\w*/i
		export const TXT = "шаблон сним\\\\w*";
	`;
	const cleanCyrWordHits = scanCyrillicFollowedByAsciiWordClass("packages/shared/src/ai/clinicalCognitiveCore.ts", cleanCyrWordSrc);
	assert.deepEqual(cleanCyrWordHits, [], `Expected 0 FP on \\p{L}, union char classes, negated classes, ASCII \\w, got ${JSON.stringify(cleanCyrWordHits)}`);

	// 3. duplicate_escape_like_pattern_clone
	const cloneLikeSrc = `
		function escapeLikePattern(raw: string): string { return raw.replace(/[\\\\%_]/g, (ch) => \`\\\\\${ch}\`); }
		export const escapeLikePattern = (raw: string): string => raw;
	`;
	const badCloneHits = scanBackendRotAst("apps/api/src/routes/integrations/clone.ts", cloneLikeSrc)
		.filter((f) => f.rule === "duplicate_escape_like_pattern_clone");
	assert.equal(badCloneHits.length, 2);
	const ssotCloneHits = scanBackendRotAst("apps/api/src/lib/sqlLike.ts", cloneLikeSrc)
		.filter((f) => f.rule === "duplicate_escape_like_pattern_clone");
	assert.deepEqual(ssotCloneHits, []);
});

test("Guard-Hardener V12: hardcoded_fiscal_owner_or_tax_system and vault_secret_key_split_brain (2x pos+neg)", () => {
	// 1. hardcoded_fiscal_owner_or_tax_system
	const badFiscal = `
		export function buildReq(orderNumber: string) {
			return { orderNumber, fiscalizationOwner: "local_kkt", taxSystem: "usn_income" };
		}
	`;
	const badFiscalHits = scanHardcodedFiscalOwnerOrTaxSystem("apps/api/src/services/sberbankClient.ts", badFiscal);
	assert.equal(badFiscalHits.length, 2, `Expected 2 hardcoded fiscal hits, got ${JSON.stringify(badFiscalHits)}`);

	const cleanFiscal = `
		export function buildReq(orderNumber: string, resolved: { owner: string; taxSystem: string }) {
			return { orderNumber, fiscalizationOwner: resolved.owner, taxSystem: resolved.taxSystem };
		}
		// fiscalizationOwner: "local_kkt", taxSystem: "usn_income"
	`;
	assert.deepEqual(scanHardcodedFiscalOwnerOrTaxSystem("apps/api/src/services/sberbankClient.ts", cleanFiscal), []);
	assert.deepEqual(scanHardcodedFiscalOwnerOrTaxSystem("apps/api/src/services/__tests__/sber.test.ts", badFiscal), []);

	// 2. vault_secret_key_split_brain
	const vaultCtx = {
		registryKeys: new Set(["integrations.telegram.bot_token", "integrations.vk.group_token"]),
		apiReaderKeys: new Set(["integrations.telegram.bot_token", "integrations.dadata.api_key"]),
	};
	const badUiSrc = `
		export const P = () => (
			<>
				<ClinicSecretVaultInput secretKey="integrations.ghost.api_key" />
				<ClinicSecretVaultInput secretKey="integrations.dadata.api_key" />
			</>
		);
	`;
	const badUiHits = scanVaultSecretKeySplitBrain(
		"apps/web/src/features/settings-onboarding/sections/integrations/Panel.tsx",
		badUiSrc,
		vaultCtx,
	);
	assert.equal(badUiHits.length, 2, `Expected 2 UI vault split-brain hits, got ${JSON.stringify(badUiHits)}`);
	assert.match(badUiHits[0].snippet, /нет читателя/);
	assert.match(badUiHits[1].snippet, /SETTINGS_REGISTRY/);

	const cleanUiSrc = `export const P = () => <ClinicSecretVaultInput secretKey="integrations.telegram.bot_token" />;`;
	assert.deepEqual(
		scanVaultSecretKeySplitBrain("apps/web/src/features/settings-onboarding/sections/integrations/Panel.tsx", cleanUiSrc, vaultCtx),
		[],
	);

	const badApiSrc = `await resolveOperationalVaultSecret(orgId, "cryptopro_dss_api_token", { tx });`;
	const badApiHits = scanVaultSecretKeySplitBrain("apps/api/src/crypto/cryptoProDssAdapter.ts", badApiSrc, vaultCtx);
	assert.equal(badApiHits.length, 1);

	const cleanApiSrc = `await resolveOperationalVaultSecret(orgId, "integrations.vk.group_token", { tx });`;
	assert.deepEqual(scanVaultSecretKeySplitBrain("apps/api/src/routes/vk/botRoutes.ts", cleanApiSrc, vaultCtx), []);
	assert.deepEqual(scanVaultSecretKeySplitBrain("apps/api/src/routes/vk/__tests__/botRoutes.test.ts", badApiSrc, vaultCtx), []);
});

test("Guard-Hardener V17: crpt_mdlp_bearer_auth and unsupported_clinic_tz_format (2x pos+neg)", () => {
	// 1. crpt_mdlp_bearer_auth — positives (obj literal, prop assign, Headers.set, mixed file with LAN RV branch)
	const badMdlp = `
		export async function dispatchCrpt(crptApiUrl: string, token: string, lanRegistrarUrl: string, lanRegistrarToken: string) {
			if (lanRegistrarUrl && lanRegistrarToken) {
				const lanHeaders: Record<string, string> = {};
				lanHeaders.Authorization = \`Bearer \${lanRegistrarToken}\`;
				await fetch(lanRegistrarUrl + "/v1/documents/10531", { headers: lanHeaders });
				return;
			}
			await fetch(\`\${crptApiUrl}/documents/send\`, {
				headers: { Authorization: \`Bearer \${token}\` },
			});
			const h = new Headers();
			h.set("authorization", "Bearer " + token);
			const h2: Record<string, string> = {};
			h2["Authorization"] = \`Bearer \${token}\`;
		}
	`;
	const mdlpHits = scanCrptMdlpBearerAuth("apps/api/src/services/daemons/mdlpOutboxDaemon.ts", badMdlp);
	assert.equal(mdlpHits.length, 3, `Expected 3 CRPT Bearer hits (exempting LAN RV branch), got ${JSON.stringify(mdlpHits)}`);

	// Also catches non-mdlp filename when targeting CRPT_API_URL / api.mdlp.crpt.ru
	const badGenericCrpt = `
		const url = process.env.CRPT_API_URL || "https://api.mdlp.crpt.ru/api/v1";
		export const send = (t: string) => fetch(url, { headers: { Authorization: \`Bearer \${t}\` } });
	`;
	assert.equal(scanCrptMdlpBearerAuth("apps/api/src/services/customGateway.ts", badGenericCrpt).length, 1);

	// Negatives: canonical `Authorization: token ...`, comments, test files, non-MDLP integrations
	const cleanMdlp = `
		// Authorization: Bearer ${"legacy"}
		export async function dispatchCrpt(crptApiUrl: string, token: string) {
			await fetch(\`\${crptApiUrl}/documents/send\`, {
				headers: { Authorization: \`token \${token}\` },
			});
		}
	`;
	assert.deepEqual(scanCrptMdlpBearerAuth("apps/api/src/services/daemons/mdlpOutboxDaemon.ts", cleanMdlp), []);
	assert.deepEqual(scanCrptMdlpBearerAuth("apps/api/src/services/daemons/__tests__/mdlp.test.ts", badMdlp), []);
	assert.deepEqual(scanCrptMdlpBearerAuth("apps/api/src/ai/router/modelAdapters.ts", badMdlp.replace(/crptApiUrl/g, "apiUrl")), []);

	// 2. unsupported_clinic_tz_format — positives (bad literal, template literal, `as` cast, member call)
	const badTz = `
		import { formatInClinicTz } from "@dental/shared/time/clinicTime";
		export function renderTimer(d: Date, tz: string, ns: any) {
			const a = formatInClinicTz(d, tz, "DD.MM HH:mm");
			const b = formatInClinicTz(d, tz, \`YYYY/MM/DD\` as any);
			const c = ns.formatInClinicTz(d, tz, ("HH:mm:ss.SSS" as ClinicDateFormatPattern));
			return a + b + c;
		}
	`;
	const tzHits = scanUnsupportedClinicTzFormat("apps/web/src/components/visit/visitTimerModules/visitTimerClockEngine.ts", badTz);
	assert.equal(tzHits.length, 3, `Expected 3 unsupported formatInClinicTz hits, got ${JSON.stringify(tzHits)}`);
	assert.ok(tzHits.every((h) => h.rule === "unsupported_clinic_tz_format"));
	assert.ok(tzHits[0].message.includes("DD.MM HH:mm"));

	// Negatives: all 7 canonical patterns, 2-arg default, dynamic var, comment, test file, clinicTime.ts itself
	const cleanTz = `
		// formatInClinicTz(d, tz, "DD.MM HH:mm")
		export function renderOk(d: Date, tz: string, pat: ClinicDateFormatPattern) {
			return [
				formatInClinicTz(d, tz, "YYYY-MM-DD"),
				formatInClinicTz(d, tz, "DD.MM.YYYY"),
				formatInClinicTz(d, tz, "HH:mm"),
				formatInClinicTz(d, tz, "HH:mm:ss"),
				formatInClinicTz(d, tz, "DD.MM.YYYY HH:mm"),
				formatInClinicTz(d, tz, "YYYY-MM-DD HH:mm"),
				formatInClinicTz(d, tz, "ISO_LOCAL"),
				formatInClinicTz(d, tz),
				formatInClinicTz(d, tz, pat),
			];
		}
	`;
	assert.deepEqual(scanUnsupportedClinicTzFormat("apps/api/src/routes/dashboard.ts", cleanTz), []);
	assert.deepEqual(scanUnsupportedClinicTzFormat("packages/shared/src/time/__tests__/clinicTime6G.test.ts", badTz), []);
	assert.deepEqual(scanUnsupportedClinicTzFormat("packages/shared/src/time/clinicTime.ts", badTz), []);
});

test("Guard-Hardener V18: acquiring_amount_silent_zero_fallback catches inline/chain/unguarded ?? 0n while sparing guarded Payme & Sber reversePayment", () => {
	const badSrc = `
		export async function badStatus(data: Record<string, unknown>, payload: Record<string, unknown>) {
			const a = readBigIntProp(data, "amount") ?? 0n;
			const b = readBigIntProp(data, "amountTiyn") ?? 0n;
			const c = readBigIntProp(data, "amount_received") ?? readBigIntProp(data, "amount_total") ?? readBigIntProp(data, "amount") ?? 0n;
			const d = readYookassaAmountKopecks(data, "amount") ?? 0n;
			const unguarded = readBigIntProp(payload, "Amount");
			const e = unguarded ?? 0n;
			return a + b + c + d + e;
		}
	`;
	const badHits = scanAcquiringAmountSilentZeroFallback("apps/api/src/services/acquiring/testBadAdapter.ts", badSrc);
	assert.equal(badHits.length, 5, `Expected 5 silent ?? 0n acquiring hits, got ${JSON.stringify(badHits)}`);
	assert.ok(badHits.every((h) => h.rule === "acquiring_amount_silent_zero_fallback"));

	const cleanSrc = `
		// readBigIntProp(data, "amount") ?? 0n — comment ignored
		export async function reversePayment(params: { amountKopecks?: bigint }) {
			return { refundKopecks: params.amountKopecks ?? 0n };
		}
		export async function paymeWebhook(params: Record<string, unknown>, requiresPositiveAmount: boolean, hasAmountField: boolean) {
			const parsedAmountTiyin = readBigIntProp(params, "amount");
			if (requiresPositiveAmount) {
				if (parsedAmountTiyin === undefined || parsedAmountTiyin <= 0n) {
					throw new Error("bad amount");
				}
			} else if (hasAmountField && parsedAmountTiyin === undefined) {
				throw new Error("invalid amount");
			}
			const amountTiyin = parsedAmountTiyin ?? 0n;
			return amountTiyin;
		}
		export async function strictRefund(data: Record<string, unknown>) {
			const refunded = readBigIntProp(data, "refundedAmount") ?? 0n;
			return refunded;
		}
	`;
	assert.deepEqual(
		scanAcquiringAmountSilentZeroFallback("apps/api/src/services/acquiring/testCleanAdapter.ts", cleanSrc),
		[],
	);
	assert.deepEqual(
		scanAcquiringAmountSilentZeroFallback("apps/api/src/services/acquiring/__tests__/bad.test.ts", badSrc),
		[],
	);
	assert.deepEqual(
		scanAcquiringAmountSilentZeroFallback("apps/api/src/services/acquiring/acquiringProviderAdapter.ts", badSrc),
		[],
	);
	assert.deepEqual(
		scanAcquiringAmountSilentZeroFallback("apps/api/src/services/billing/other.ts", badSrc),
		[],
	);
});

test("Guard-Hardener V22: scanCyrillicAsciiWordBoundary covers scripts/, electron/src/, apps/website/ while sparing detectors, tests, and Unicode lookarounds", () => {
	const badScript = `
		export const RE1 = /\\bГарантия\\b/i;
		export const RE2 = /ИНН\\b/i;
		export const RE3 = new RegExp("\\\\bОГРН\\\\b", "i");
	`;
	for (const target of [
		"scripts/capture_empty_plan_studio_ux.mjs",
		"electron/src/printHelper.cjs",
		"apps/website/scripts/build-ssg.tsx",
		"apps/control-plane/src/validate.ts",
		"apps/cloud-relay/src/filter.ts",
	]) {
		const hits = scanCyrillicAsciiWordBoundary(target, badScript);
		assert.equal(hits.length, 3, `Expected 3 Cyrillic boundary hits for ${target}, got ${JSON.stringify(hits)}`);
	}

	const cleanScript = `
		// /\\bГарантия\\b/ comment ignored
		export const SAFE1 = /(?<![\\p{L}\\p{N}_])Гарантия(?![\\p{L}\\p{N}_])/iu;
		export const SAFE2 = /\\bUUID\\b/i;
		export const STR = "\\\\bГарантия";
	`;
	assert.deepEqual(scanCyrillicAsciiWordBoundary("scripts/capture_empty_plan_studio_ux.mjs", cleanScript), []);
	assert.deepEqual(scanCyrillicAsciiWordBoundary("scripts/tests/bad.test.mjs", badScript), []);
	assert.deepEqual(scanCyrillicAsciiWordBoundary("scripts/check-copy-slop.mjs", badScript), []);
	assert.deepEqual(scanCyrillicAsciiWordBoundary("scripts/lib/ui-purity-rules.mjs", badScript), []);
});

test("Guard-Hardener V30: eq_uuid_col_unvalidated_non_uuid catches PG18 22P02 non-UUID literals, concat, fallback empty strings, and unguarded seed/link IDs with 0 FP", () => {
	const badEqSrc = `
		export async function badQueries(tx: any, orgId: string, slug: string, resolvedPatientId?: string) {
			await tx.select().from(inventoryItems).where(eq(inventoryItems.id, "mat-rvg-sensor-sleeve"));
			await tx.select().from(inventoryItems).where(eq(inventoryItems.id, \`mat-\${slug}\`));
			await tx.select().from(patients).where(and(eq(patients.organizationId, orgId), eq(patients.id, resolvedPatientId ?? "")));
			for (const link of DEFAULT_804N_CONSUMABLE_LINKS) {
				await tx.select().from(inventoryItems).where(eq(inventoryItems.id, link.inventoryItemId));
			}
			for (const x of DEFAULT_SERVICE_BOM_SEEDS) {
				await tx.select().from(inventoryItems).where(eq(inventoryItems.id, x.itemId));
			}
		}
	`;
	const badHits = scanEqUuidColUnvalidatedNonUuid("apps/api/src/services/inventory/fefoModules/badFallback.ts", badEqSrc);
	assert.equal(badHits.length, 5, `Expected 5 eq_uuid_col_unvalidated_non_uuid hits, got ${JSON.stringify(badHits)}`);
	assert.ok(badHits.every((h) => h.rule === "eq_uuid_col_unvalidated_non_uuid"));

	const cleanEqSrc = `
		const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
		export async function cleanQueries(tx: any, orgId: string, slug: string) {
			await tx.select().from(inventoryItems).where(eq(inventoryItems.id, "01a00000-0000-4000-8000-000000000001"));
			await tx.select().from(orders).where(eq(orders.externalId, \`ext-\${slug}\`));
			await tx.select().from(payments).where(eq(schema.payments.clientMutationId, \`\${slug}:card\`));
			await tx.select().from(mkbCategories).where(eq(mkbCategories.id, "K00-K14"));
			await tx.select().from(mkbCategories).where(eq(mkbCategories.parentId, "K00-K14"));
			for (const link of DEFAULT_804N_CONSUMABLE_LINKS) {
				const isLinkUuid = UUID_REGEX.test(link.inventoryItemId);
				const nameMatch = sql\`lower(name) = lower(\${link.itemName})\`;
				await tx.select().from(inventoryItems).where(isLinkUuid ? or(eq(inventoryItems.id, link.inventoryItemId), nameMatch) : nameMatch);
			}
			for (const seed of DEFAULT_SERVICE_BOM_SEEDS) {
				if (isUuid(seed.itemId)) {
					await tx.select().from(inventoryItems).where(eq(inventoryItems.id, seed.itemId));
				}
			}
			// eq(inventoryItems.id, "mat-rvg-sensor-sleeve") — comment ignored
		}
	`;
	assert.deepEqual(
		scanEqUuidColUnvalidatedNonUuid("apps/api/src/services/inventory/fefoModules/procedureBomDefaultFallback.ts", cleanEqSrc),
		[],
	);
	assert.deepEqual(
		scanEqUuidColUnvalidatedNonUuid("apps/api/src/services/inventory/__tests__/bad.test.ts", badEqSrc),
		[],
	);
});

test("Guard-Hardener V31: tenant_mutation_returns_4xx_or_catches catches catch->4xx/5xx & direct 400/404/422 (incl. execute & ref handlers) with 0 FP", () => {
	const badSrc = `
		async function handleExternalMut({ reply }: any) {
			return reply.status(422).send({ error: "Invalid" });
		}
		export function registerBad(app: any) {
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/bad/direct-400",
				permission: "patients.write",
				handler: async ({ reply }) => {
					return reply.code(400).send({ error: "BadInput" });
				},
			});
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/bad/execute-404",
				permission: "patients.write",
				execute: async ({ reply }) => {
					reply.status(404);
					return reply.send({ error: "NotFound" });
				},
			});
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/bad/catch-500",
				permission: "patients.write",
				idempotency: "optional_header",
				handler: async ({ reply }) => {
					try {
						await doWork();
						return { ok: true };
					} catch (err: any) {
						return reply.code(500).send({ error: "Internal" });
					}
				},
			});
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/bad/catch-dynamic",
				permission: "patients.write",
				handler: async ({ reply }) => {
					try {
						await doWork();
						return { ok: true };
					} catch (err: any) {
						reply.code(err.statusCode).send({ error: err.code });
						return;
					}
				},
			});
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/bad/ref-handler",
				permission: "patients.write",
				handler: handleExternalMut,
			});
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/bad/implicit-arrow",
				permission: "patients.write",
				handler: async ({ reply }) => reply.code(404).send({ error: "ImplicitArrow" }),
			});
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/bad/ternary-400",
				permission: "patients.write",
				handler: async ({ reply, body }: any) => {
					return !body ? reply.code(400).send({ error: "Ternary" }) : { ok: true };
				},
			});
		}
	`;
	const badHits = scanTenantMutationReturns4xxOrCatches("apps/api/src/routes/demo/badMut.ts", badSrc);
	assert.equal(badHits.length, 7, `Expected 7 tenant_mutation_returns_4xx_or_catches hits, got ${JSON.stringify(badHits)}`);
	assert.ok(badHits.every((h) => h.rule === "tenant_mutation_returns_4xx_or_catches"));
	assert.ok(BACKEND_ROT_GUIDANCE.tenant_mutation_returns_4xx_or_catches.includes("[ЧТО НАРУШЕНО]"));

	const cleanSrc = `
		async function handleOnError(err: unknown, reply: any) {
			await reply.code(400).send({ error: "HandledAfterRollback" });
			return true;
		}
		export function registerClean(app: any) {
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/clean/on-handler-error",
				permission: "patients.write",
				onHandlerError: async (err, reply) => {
					await reply.code(404).send({ error: "NotFound" });
					return true;
				},
				handler: async ({ tx, req }) => {
					try {
						await withSavepoint(tx, async () => { await optionalStep(); });
					} catch (err) {
						req.log.warn({ err }, "savepoint rolled back cleanly");
					}
					if (!ok) throw new Error("DomainError");
					return { ok: true };
				},
			});
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/clean/external-on-error",
				permission: "patients.write",
				onHandlerError: handleOnError,
				handler: async ({ reply }) => {
					// dente-allow-tx-reply: intentionally persists reauth status before returning 401/501
					return reply.code(404).send({ error: "PersistedStatus" });
				},
			});
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/clean/empty-allow-must-still-catch",
				permission: "patients.write",
				handler: async ({ reply }) => {
					// dente-allow-tx-reply:
					return reply.code(400).send({ error: "NoReason" });
				},
			});
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/clean/idem-none",
				permission: "patients.write",
				idempotency: "none",
				handler: async ({ reply }) => {
					return reply.code(400).send({ error: "NoIdem" });
				},
			});
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/clean/catch-rethrow",
				permission: "patients.write",
				handler: async () => {
					try {
						await doWork();
					} catch (err) {
						throw err;
					}
					return { ok: true };
				},
			});
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/clean/catch-allow-block",
				permission: "patients.write",
				handler: async ({ reply }) => {
					try {
						await doWork();
						return { ok: true };
					// dente-allow-tx-reply: persists sync error row before 401
					} catch {
						return reply.code(401).send({ error: "Reauth" });
					}
				},
			});
			defineStreamRoute(app, {
				method: "POST",
				path: "/api/clean/stream",
				permission: "settings.write",
				handler: async ({ reply }) => {
					try {
						return await doStream();
					} catch {
						return reply.code(400).send({ error: "StreamErr" });
					}
				},
			});
			definePublicRoute(app, {
				method: "POST",
				path: "/api/clean/public",
				handler: async ({ reply }) => reply.code(404).send({ error: "NotFound" }),
			});
			defineTenantQuery(app, {
				method: "GET",
				path: "/api/clean/query",
				permission: "patients.read",
				handler: async ({ reply }) => reply.code(400).send({ error: "BadQuery" }),
			});
		}
	`;
	const cleanHits = scanTenantMutationReturns4xxOrCatches("apps/api/src/routes/demo/cleanMut.ts", cleanSrc);
	assert.equal(cleanHits.length, 1, `Only empty allow comment without reason may trigger, got ${JSON.stringify(cleanHits)}`);
	assert.match(cleanHits[0].snippet, /NoReason/);
	assert.deepEqual(scanTenantMutationReturns4xxOrCatches("apps/api/src/routes/__tests__/bad.test.ts", badSrc), []);
	assert.deepEqual(scanTenantMutationReturns4xxOrCatches("apps/api/src/core/routeFactories.ts", badSrc), []);
});

test("Guard-Hardener TOP-2: scanOneChairConflatedWithSoloDoctor catches RBAC conflation and ignores UI scale badges/allow comments", () => {
	const bad = `
		export function canRead(role: string, clinicMode: string, isSoloDoctor: boolean) {
			const a = role === "doctor" && (clinicMode === "solo_doctor" || clinicMode === "one_chair");
			const b = role === "doctor" && (isSoloDoctor || clinicMode === "one_chair");
			const c = clinicMode !== "solo_doctor" && clinicMode !== "one_chair";
			return a || b || c;
		}
	`;
	const hits = scanOneChairConflatedWithSoloDoctor("apps/web/src/components/analytics/ExecutiveDashboard.tsx", bad);
	assert.equal(hits.length, 3, `Expected 3 hits, got ${JSON.stringify(hits)}`);

	const allowed = `
		export function safe(clinicMode: string) {
			// dente-allow-one-chair-scale: pure UI badge label
			const isCompactScale = clinicMode === "solo_doctor" || clinicMode === "one_chair";
			return isCompactScale && clinicMode === "solo_doctor";
		}
	`;
	assert.deepEqual(scanOneChairConflatedWithSoloDoctor("apps/web/src/components/analytics/ExecutiveDashboard.tsx", allowed), []);
	assert.deepEqual(scanOneChairConflatedWithSoloDoctor("apps/web/src/components/demo/DemoModeBanner.tsx", bad), []);
	assert.deepEqual(scanOneChairConflatedWithSoloDoctor("apps/api/src/routes/__tests__/foo.test.ts", bad), []);
});

test("Zero Baked-In Dogma (08U / Audit37-RO): scanClinicDogmaAndPresetRot catches all 6 classes with 0 FP on clean/exempt code", () => {
	const bad = `
		export async function applyPreset(tx: any, _confirmResetExtraChairs: boolean, chairsCount: number, dt: Date, tz?: string) {
			const c = Math.max(1, chairsCount);
			const exp1 = getDefaultExpirationDate(3);
			dt.setFullYear(dt.getFullYear() + 3);
			const member = { isPrimaryPayer: row.canSpendFamilyWallet };
			await tx.insert(proactiveClinicalAlerts).values({ title: "Жалоба" });
			const n = row.services804nCount;
			const resolvedTz = tz ?? "Europe/Moscow";
			return { c, exp1, member, n, resolvedTz, pack: "крафт-пакет", ch: "Инстаграм" };
		}
	`;
	const hits = scanClinicDogmaAndPresetRot("apps/api/src/db/settings/clinicScalePresetQueries.ts", bad);
	const rules = new Set(hits.map((h) => h.rule));
	assert.ok(rules.has("unused_destructive_confirm_param"));
	assert.ok(rules.has("phantom_chairs_floor_one"));
	assert.ok(rules.has("baked_expiry_default_years"));
	assert.ok(rules.has("family_payer_conflated_with_wallet"));
	assert.ok(rules.has("alert_persist_missing_target_roles"));
	assert.ok(rules.has("hardcoded_clinic_dogma_or_rf_default"));
	assert.equal(hits.filter((h) => h.rule === "hardcoded_clinic_dogma_or_rf_default").length, 4);

	const clean = `
		export async function applyPresetClean(tx: any, confirmResetExtraChairs: boolean, chairsCount: number, tz?: string) {
			const member = { isPrimaryPayer: row.isFamilyHead, canSpendFamilyWallet: true };
			await tx.insert(proactiveClinicalAlerts).values({ title: "Жалоба", targetRoles: ["manager"] });
			// dente-allow-floor-one: guarded by chairsCount > 0 ratio denominator
			const denom = Math.max(1, chairsCount);
			// dente-allow-tz-default: explicit legacy import migration
			const resolvedTz = tz ?? "Europe/Moscow";
			return { confirmResetExtraChairs, denom, member, servicesCount: row.servicesCount, resolvedTz, pack: "упаковка для стерилизации" };
		}
	`;
	assert.deepEqual(scanClinicDogmaAndPresetRot("apps/api/src/db/settings/clinicScalePresetQueries.ts", clean), []);
	assert.deepEqual(scanClinicDogmaAndPresetRot("apps/api/src/routes/__tests__/bad.test.ts", bad), []);
	assert.deepEqual(scanClinicDogmaAndPresetRot("apps/api/src/services/demo/SeedDb.ts", bad), []);
});

test("Zero Baked-In Dogma Hardened (Audit41-RO §1.14): 2x pos/neg coverage & AI-readable diagnostics across all 6 backend rules", () => {
	// 1. alert_persist_missing_target_roles: arg1 object, arg1 array, [], null, missing inside payloadJson vs valid payloadJson & variable
	const badAlerts = `
		export async function persistBad(tx: any, orgId: string) {
			await upsertProactiveClinicalAlertInTx(tx, { organizationId: orgId, title: "Жалоба", payloadJson: { taskCode: "X" } });
			await upsertProactiveClinicalAlerts(orgId, [
				{ organizationId: orgId, title: "OK", payloadJson: { targetRoles: ["owner"] } },
				{ organizationId: orgId, title: "Empty", payloadJson: { targetRoles: [] } },
			]);
			await tx.insert(proactiveClinicalAlerts).values({ title: "NullRoles", payloadJson: { targetRoles: null } });
			await tx.insert(proactiveClinicalAlerts).values({ title: "DirectEmpty", targetRoles: [] });
			await tx.insert(proactiveClinicalAlerts).values({ title: "DirectNull", targetRoles: null });
		}
	`;
	const alertHits = scanClinicDogmaAndPresetRot("apps/api/src/services/tasks/badAlerts.ts", badAlerts)
		.filter((h) => h.rule === "alert_persist_missing_target_roles");
	assert.equal(
		alertHits.length,
		5,
		`Ожидалось 5 срабатываний alert_persist_missing_target_roles (arg1 объект, элемент массива, payloadJson.targetRoles: []/null, прямые []/null), получено ${alertHits.length}. НЕ ослабляй тест: fail-open ELSE true сливает 323-ФЗ чужим ролям.`,
	);
	const cleanAlerts = `
		export async function persistClean(tx: any, orgId: string, item: any, alerts: any[], targetRoles: string[]) {
			await tx.insert(proactiveClinicalAlerts).values({ title: "A", payloadJson: { targetRoles: ["doctor"] } });
			await tx.insert(proactiveClinicalAlerts).values({ title: "B", payloadJson: item.payloadJson });
			await upsertProactiveClinicalAlertInTx(tx, { organizationId: orgId, title: "C", payloadJson: { targetRoles } });
			await upsertProactiveClinicalAlertInTx(tx, item);
			await upsertProactiveClinicalAlerts(orgId, alerts);
			await persistEmrAlerts(alerts);
		}
	`;
	assert.deepEqual(
		scanClinicDogmaAndPresetRot("apps/api/src/services/daemons/proactiveAlertsRepository.ts", cleanAlerts),
		[],
		"Валидные payloadJson.targetRoles, shorthand targetRoles, item.payloadJson и переменные persistEmrAlerts(alerts) не должны давать ложных срабатываний.",
	);

	// 2. phantom_chairs_floor_one: reversed Math.max(chairs, 1) + parenthesized 1 vs clean/allowed
	const badChairs = `
		export function util(chairs: number, activeCabinets: number) {
			return [Math.max(chairs, 1), Math.max(activeCabinets, (1))];
		}
	`;
	const chairHits = scanClinicDogmaAndPresetRot("apps/api/src/routes/analytics/util.ts", badChairs)
		.filter((h) => h.rule === "phantom_chairs_floor_one");
	assert.equal(
		chairHits.length,
		2,
		`Ожидалось 2 срабатывания phantom_chairs_floor_one на Math.max(chairs, 1), получено ${chairHits.length}. Перестановка аргументов не должна обходить правило.`,
	);
	const cleanChairs = `
		export function utilClean(chairs: number, qty: number) {
			// dente-allow-floor-one: guarded by chairs > 0 ratio denominator
			const a = Math.max(chairs, 1);
			const b = Math.max(0, chairs);
			const c = Math.max(qty, 1);
			return [a, b, c];
		}
	`;
	assert.deepEqual(
		scanClinicDogmaAndPresetRot("apps/api/src/routes/analytics/util.ts", cleanChairs),
		[],
		"Math.max(0, chairs), не-кресельные переменные (qty) и // dente-allow-floor-one: <причина> должны проходить без FP.",
	);

	// 3. baked_expiry_default_years: setUTCFullYear(... + 3), getDefaultExpirationDate(2|3|5|0args) vs allow comment & neutral date math
	const badExpiry = `
		export function exp(dt: Date) {
			dt.setUTCFullYear(dt.getUTCFullYear() + 3);
			return [getDefaultExpirationDate(2), getDefaultExpirationDate(5), getDefaultExpirationDate()];
		}
	`;
	const expiryHits = scanClinicDogmaAndPresetRot("apps/api/src/services/inventory/badExp.ts", badExpiry)
		.filter((h) => h.rule === "baked_expiry_default_years");
	assert.equal(
		expiryHits.length,
		4,
		`Ожидалось 4 срабатывания baked_expiry_default_years (setUTCFullYear + 3 и getDefaultExpirationDate(2|5|())), получено ${expiryHits.length}. Смена цифры 3->2/5 не должна обходить правило.`,
	);
	const cleanExpiry = `
		export function expClean(dt: Date, year: number, month: number, day: number, supplierYears: number) {
			dt.setUTCFullYear(year, month - 1, day);
			// dente-allow-expiry-default: regulatory archive retention policy
			const archived = getDefaultExpirationDate(5);
			const dynamic = getDefaultExpirationDate(supplierYears);
			return { archived, dynamic };
		}
	`;
	assert.deepEqual(
		scanClinicDogmaAndPresetRot("apps/api/src/services/sync/syncWatermarkMaintenanceService.ts", cleanExpiry),
		[],
		"setUTCFullYear без +N (как в syncWatermarkMaintenanceService.ts:144), динамический supplierYears и // dente-allow-expiry-default должны давать 0 FP.",
	);

	// 4. unused_destructive_confirm_param: destructured BindingElement in params & const destructuring
	const badConfirm = `
		export function resetPreset({ _confirmResetExtraChairs }: { _confirmResetExtraChairs?: boolean }, input: any) {
			const { confirmDelete: _confirmDeleteOld = false } = input;
			return { ok: true, _confirmResetExtraChairs, _confirmDeleteOld };
		}
	`;
	const confirmHits = scanClinicDogmaAndPresetRot("apps/api/src/db/settings/badPreset.ts", badConfirm)
		.filter((h) => h.rule === "unused_destructive_confirm_param");
	assert.equal(
		confirmHits.length,
		2,
		`Ожидалось 2 срабатывания unused_destructive_confirm_param на деструктурированных { _confirmResetExtraChairs } и { confirmDelete: _confirmDeleteOld }, получено ${confirmHits.length}.`,
	);
	const cleanConfirm = `
		export function resetPresetClean({ confirmResetExtraChairs }: { confirmResetExtraChairs?: boolean }) {
			if (confirmResetExtraChairs !== true) throw new Error("409");
			return { ok: true };
		}
	`;
	assert.deepEqual(
		scanClinicDogmaAndPresetRot("apps/api/src/db/settings/goodPreset.ts", cleanConfirm),
		[],
		"Явно проверяемый confirmResetExtraChairs === true не должен давать FP.",
	);

	// 5. family_payer_conflated_with_wallet: if (rel.isPrimaryPayer) ... canSpendFamilyWallet = true & direct assignment
	const badFamily = `
		export function mapRel(rel: any, target: any) {
			if (rel.isPrimaryPayer) target.canSpendFamilyWallet = true;
			if (rel.isPrimaryPayer) { return { canSpendFamilyWallet: true }; }
			let canSpendFamilyWallet = false;
			canSpendFamilyWallet = rel.isPrimaryPayer;
			return canSpendFamilyWallet;
		}
	`;
	const familyHits = scanClinicDogmaAndPresetRot("apps/api/src/routes/family/badFamily.ts", badFamily)
		.filter((h) => h.rule === "family_payer_conflated_with_wallet");
	assert.equal(
		familyHits.length,
		3,
		`Ожидалось 3 срабатывания family_payer_conflated_with_wallet (if+assign, if+return, direct assign), получено ${familyHits.length}. Нарушает инвариант wallet != payer.`,
	);
	const cleanFamily = `
		export function mapRelClean(rel: any) {
			let allowTaxCert = false;
			let canSpendFamilyWallet = true;
			if (rel.isPrimaryPayer) allowTaxCert = true;
			if (rel.isPrimaryPayer) canSpendFamilyWallet = false;
			if (rel.isPrimaryPayer && rel.canSpendFamilyWallet) return { allowTaxCert, canSpendFamilyWallet: true };
			return { allowTaxCert, canSpendFamilyWallet: Boolean(rel.canSpendFamilyWallet) };
		}
	`;
	assert.deepEqual(
		scanClinicDogmaAndPresetRot("apps/api/src/routes/family/goodFamily.ts", cleanFamily),
		[],
		"Раздельные проверки isPrimaryPayer / canSpendFamilyWallet и сброс в false не должны давать FP.",
	);

	// 6. Europe/Moscow: 2nd arg of resolveValidIanaTimeZone & Intl.DateTimeFormat({ timeZone: "Europe/Moscow" })
	const badTz = `
		export function tzBad(tz?: string) {
			const a = resolveValidIanaTimeZone(tz, "Europe/Moscow");
			const b = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow" });
			const c = Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow" });
			return { a, b, c };
		}
	`;
	const tzHits = scanClinicDogmaAndPresetRot("apps/api/src/services/finance/badTz.ts", badTz)
		.filter((h) => h.rule === "hardcoded_clinic_dogma_or_rf_default");
	assert.equal(
		tzHits.length,
		3,
		`Ожидалось 3 срабатывания hardcoded_clinic_dogma_or_rf_default (resolveValidIanaTimeZone arg1 + new/call Intl.DateTimeFormat), получено ${tzHits.length}.`,
	);
	assert.deepEqual(
		scanClinicDogmaAndPresetRot("packages/shared/src/time/clinicTime.ts", badTz),
		[],
		"SSOT clinicTime.ts обязан быть исключён из запрета Europe/Moscow.",
	);
	const cleanTz = `
		export function tzClean(tz?: string) {
			const a = resolveValidIanaTimeZone(tz);
			// dente-allow-tz-default: explicit legacy archive snapshot pinned to Moscow
			const b = resolveValidIanaTimeZone(tz, "Europe/Moscow");
			const c = new Intl.DateTimeFormat("ru-RU", { timeZone: a });
			return { a, b, c };
		}
	`;
	assert.deepEqual(
		scanClinicDogmaAndPresetRot("apps/api/src/services/finance/cleanTz.ts", cleanTz),
		[],
		"resolveValidIanaTimeZone(tz), динамический timeZone и // dente-allow-tz-default обязаны проходить без FP.",
	);

	// 7. Every emitted message must carry structured AI-readable markers
	for (const h of [...alertHits, ...chairHits, ...expiryHits, ...confirmHits, ...familyHits, ...tzHits]) {
		for (const marker of ["[ПРАВИЛО ", "08U / Часть 22", "[ПОЧЕМУ]", "[КАК ЧИНИТЬ]", "[НЕ ЛЕЧИТЬ КОСТЫЛЁМ]"]) {
			assert.ok(
				h.message.includes(marker),
				`Сообщение правила ${h.rule} обязано содержать ${marker} для мгновенной диагностики нейронкой. Получено: ${h.message}`,
			);
		}
	}
});

test("Guard-Hardener Batch568: Europe/Moscow default param/ternary, phone_slice_last_10_truncation, and guessed_bigint_unit_multiplier (2x pos/neg + zero comment FP)", () => {
	// 1. Europe/Moscow default parameter & ternary (plus comment/clinicTimezone.ts exemption)
	const badTzForms = `
		// timeZone: string = "Europe/Moscow"
		/* tz ?? "Europe/Moscow" */
		export function fmt(timeZone: string = "Europe/Moscow", isCustom: boolean, customTz?: string) {
			return isCustom && customTz ? customTz : "Europe/Moscow";
		}
	`;
	const tzFormHits = scanClinicDogmaAndPresetRot("apps/api/src/routes/inventory/badTz.ts", badTzForms)
		.filter((h) => h.rule === "hardcoded_clinic_dogma_or_rf_default");
	assert.equal(tzFormHits.length, 2, `Ожидалось 2 попадания (default param + ternary), без комментариев. Получено: ${JSON.stringify(tzFormHits)}`);
	assert.deepEqual(scanClinicDogmaAndPresetRot("packages/shared/src/time/clinicTimezone.ts", badTzForms), []);
	const cleanTzForms = `
		// default timeZone = "Europe/Moscow" in docs only
		export function fmtClean(timeZone: string = DEFAULT_CLINIC_TIMEZONE, isCustom: boolean, customTz?: string) {
			// dente-allow-tz-default: pinned Moscow archive report
			const pinned = isCustom && customTz ? customTz : "Europe/Moscow";
			return pinned || timeZone;
		}
	`;
	assert.deepEqual(scanClinicDogmaAndPresetRot("apps/api/src/routes/inventory/cleanTz.ts", cleanTzForms), []);

	// 2. phone_slice_last_10_truncation (positive + non-phone/comment/allowlist negatives)
	const badPhone = `
		export function matchCaller(phone: string, otherPhone: string) {
			const phoneDigits = phone.replace(/\\D/g, "");
			const cDigits = otherPhone.replace(/\\D/g, "");
			const opt = phone?.slice(-10);
			return phoneDigits.slice(-10) === cDigits.slice(-10) || opt === "";
		}
		export function normalizePhoneKey(raw: string) {
			const digits = raw.replace(/\\D/g, "");
			return digits.slice(-10);
		}
	`;
	const phoneHits = scanPhoneSliceLast10Truncation("apps/api/src/routes/patients/badPhone.ts", badPhone);
	assert.equal(phoneHits.length, 4, `Ожидалось 4 попадания .slice(-10) на телефонах (incl. optional chain + fnName/param digits). Получено: ${JSON.stringify(phoneHits)}`);
	const cleanPhone = `
		export function collectErrors(errors: string[], treatmentPeriod: string, raw: string) {
			// phone lookup note: never mix phone here
			const tailErr = errors.slice(-10);
			const endDate = treatmentPeriod.slice(-10);
			const tailRaw = raw.slice(-10);
			// dente-allow-ru-phone-tail: verified RU-only legacy 1C import fallback
			const ruTail = "79991234567".slice(-10);
			return { tailErr, endDate, tailRaw, ruTail };
		}
	`;
	assert.deepEqual(scanPhoneSliceLast10Truncation("apps/api/src/services/dicom/clean.ts", cleanPhone), []);
	assert.deepEqual(scanPhoneSliceLast10Truncation("apps/api/src/routes/__tests__/badPhone.test.ts", badPhone), []);

	// 3. guessed_bigint_unit_multiplier (typeof bigint * 100n + val <= 100n ? val * 100n : val)
	const badBigint = `
		export function badParse(value: unknown, commissionValue: bigint) {
			const a = typeof value === "bigint" ? value * 100n : 0n;
			let b = 0n;
			if (typeof value === "bigint") {
				b = BigInt(value) * 100n;
			}
			const bps = commissionValue <= 100n ? commissionValue * 100n : commissionValue;
			return a + b + bps;
		}
	`;
	const bigHits = scanGuessedBigintUnitMultiplier("apps/api/src/services/bookingHub/badMoney.ts", badBigint);
	assert.equal(bigHits.length, 3, `Ожидалось 3 попадания guessed_bigint_unit_multiplier, получено: ${JSON.stringify(bigHits)}`);
	const cleanBigint = `
		export function goodParse(value: unknown, whole: string, fracTwo: string, val: bigint) {
			if (typeof value === "bigint") {
				throw new TypeError("Ожидались рубли, а не bigint копеек");
			}
			const parsed = BigInt(whole) * 100n + BigInt(fracTwo);
			// dente-allow-unit-scale: explicit legacy percent-only field verified upstream
			const bps = val <= 100n ? val * 100n : val;
			return parsed + bps;
		}
	`;
	assert.deepEqual(scanGuessedBigintUnitMultiplier("apps/api/src/routes/analytics/goodMoney.ts", cleanBigint), []);
	assert.deepEqual(scanGuessedBigintUnitMultiplier("apps/api/src/tests/badMoney.test.ts", badBigint), []);

	for (const h of [...tzFormHits, ...phoneHits, ...bigHits]) {
		for (const marker of ["[ПРАВИЛО ", "[ПОЧЕМУ]", "[КАК ЧИНИТЬ]", "[НЕ ЛЕЧИТЬ КОСТЫЛЁМ]"]) {
			assert.ok(h.message.includes(marker), `Сообщение ${h.rule} обязано содержать ${marker}: ${h.message}`);
		}
	}
});
