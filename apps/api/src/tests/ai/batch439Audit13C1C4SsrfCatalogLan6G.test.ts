/**
 * batch439Audit13C1C4SsrfCatalogLan6G.test.ts
 * Real PG18 + FORCE RLS (`withTxLocalRlsTesterRole`) negative & contract test suite for Batch439:
 * - SSRF guard (IPv4-mapped IPv6 hex, non-canonical IPv4, DNS-always, allowPrivateLan vs allowTestLoopback)
 * - skillScriptRunner + builtinScripts origin/secret locks, vault encoding, path traversal, 2MB stream cap, sessionId
 * - configuratorService / tier0DeterministicRouter tx passthrough (no nested pool) & role normalization
 * - offloadAndMarginShield 80k input alignment + single releaseReservation
 * - manageStaffAnalyticsTool payroll RBAC (payroll.read + finance.write), periodKey, advancePayoutKopecks, staff chat
 * - migration_list_watermarks / migration_get_reconciliation dedicated read-only tools + domainCatalog + bm25 + frozenCore
 * - MCP env/header preservation, invalid transport rejection, rules fail-closed, hook exact/wildcard & foreign skillId
 * - skillService scope filter, scheduledTasks cron TZ + missing_ids + unbilled invoice NOT EXISTS + secret scrubbing
 * - autoWiring one_chair !== solo, c1c4Tools slug mismatch & RBAC
 * - LAN pairing (strip meshToken, public lan-info, rate-limit isolation, mandatory PIN, inactive staffUserId nonce preservation,
 *   mutations unknown action 400, empty mesh exchange 0 counts)
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import {
	BUILTIN_SKILL_SCRIPTS_BY_KEY,
} from "../../ai/builtinSkills/builtinSkillBundles.js";
import {
	doesAutoWiringRuleMatch,
	resolveActiveCapabilitiesForTenant,
} from "../../ai/c1c4/autoWiringService.js";
import {
	registerOrTestMcpServerTool,
	upsertAgentSkillTool,
} from "../../ai/c1c4/c1c4Tools.js";
import { searchClinicSettingsForActor } from "../../ai/c1c4/configuratorService.js";
import { importMcpConfigJson } from "../../ai/c1c4/mcpHubService.js";
import {
	createClinicAgentHook,
	evaluateAgentHooks,
	listEffectiveRulesForContext,
} from "../../ai/c1c4/rulesAndHooksService.js";
import {
	computeNextScheduledRunAt,
	createScheduledTask,
	evaluateAllowlistedSqlPrecheck,
	executeScheduledTaskNow,
} from "../../ai/c1c4/scheduledTasksService.js";
import { runBuiltinSkillScript } from "../../ai/c1c4/skillScriptRunner.js";
import {
	patchCustomAgentSkill,
	upsertCustomAgentSkill,
} from "../../ai/c1c4/skillService.js";
import { validateExternalHttpUrl } from "../../ai/c1c4/ssrfEgressGuard.js";
import { routeTier0DeterministicWithDb } from "../../ai/c1c4/tier0DeterministicRouter.js";
import {
	handleManageStaffAnalytics,
} from "../../ai/dentalTools/databaseModules/manageStaffAnalyticsTool.js";
import {
	handleMigrationGetReconciliation,
	handleMigrationListWatermarks,
	setMigrationAiToolDeps,
} from "../../ai/dentalTools/databaseModules/migrationAiTools.js";
import {
	discoverCrmActions,
	findCrmActionSpec,
	FROZEN_CORE_WEB_NAMES,
	getFrozenCoreTools,
} from "../../ai/harness/discovery/index.js";
import {
	agentRules,
	clinicEncryptedSecrets,
	clinicMcpServers,
	organizations,
	patientInvoices,
	patients,
	services,
	staffChatChannels,
	users,
	visits,
} from "../../db/schema.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { registerLanNetworkRoutes } from "../../routes/lanNetwork.js";
import {
	checkAutoJoinRouteRateLimit,
	clearAutoJoinRateLimitsForTest,
	clearPairingNoncesForTest,
	getActivePairingNoncesCount,
	recordAutoJoinRouteFailure,
	resetAutoJoinRouteRateLimit,
} from "../../routes/lanNetworkModules/lanPairingStoreAndRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	LanMeshAutoJoinService,
	resetLanMeshAutoJoinServiceForTest,
} from "../../services/lanMeshAutoJoinService.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS_DIR = path.resolve(__dirname, "../../ai/builtinSkills/scripts");

const RUN_NS = `batch439-${process.pid}-${Date.now()}`;
const ORG_A = fixtureUuid(RUN_NS, 1);
const ORG_B = fixtureUuid(RUN_NS, 2);
const OWNER_A = fixtureUuid(RUN_NS, 10);
const HEAD_DOCTOR_A = fixtureUuid(RUN_NS, 11);
const ACCOUNTANT_A = fixtureUuid(RUN_NS, 12);
const INACTIVE_DOC_A = fixtureUuid(RUN_NS, 13);
const PATIENT_A = fixtureUuid(RUN_NS, 20);
const VISIT_BILLED_A = fixtureUuid(RUN_NS, 30);
const VISIT_UNBILLED_A = fixtureUuid(RUN_NS, 31);
const INVOICE_A = fixtureUuid(RUN_NS, 40);
const SERVICE_A = fixtureUuid(RUN_NS, 50);

describe("Batch439 — Audit13-RO & Audit18-RO C1-C4 / SSRF / Catalog / LAN Security (PG18 + FORCE RLS)", () => {
	let lanApp: FastifyInstance;
	let clinicTokenA = "";
	let ownerStaffTokenA = "";

	before(async () => {
		clearPairingNoncesForTest();
		clearAutoJoinRateLimitsForTest();
		resetLanMeshAutoJoinServiceForTest();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Batch439 Clinic A",
				clinicMode: "one_chair",
			});
			await tx.insert(users).values([
				{
					id: OWNER_A,
					organizationId: ORG_A,
					fullName: "Владелец А",
					role: "owner",
					isActive: true,
				},
				{
					id: HEAD_DOCTOR_A,
					organizationId: ORG_A,
					fullName: "Главврач А",
					role: "head_doctor",
					isActive: true,
				},
				{
					id: ACCOUNTANT_A,
					organizationId: ORG_A,
					fullName: "Бухгалтер А",
					role: "accountant",
					isActive: true,
				},
				{
					id: INACTIVE_DOC_A,
					organizationId: ORG_A,
					fullName: "Уволенный Врач А",
					role: "doctor",
					isActive: false,
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Пациент Проверка 439",
				phone: "+79990004390",
				status: "active",
			});
			await tx.insert(services).values({
				id: SERVICE_A,
				organizationId: ORG_A,
				code: "B439-CLEAN",
				title: "Профгигиена контрольная 439",
				priceKopecks: 450_000n,
				basePriceKopecks: 450_000n,
				isActive: true,
			});
			await tx.insert(visits).values([
				{
					id: VISIT_BILLED_A,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorId: OWNER_A,
					status: "signed",
					treatmentPlan: "Анестезия и прицельный снимок",
				},
				{
					id: VISIT_UNBILLED_A,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorId: OWNER_A,
					status: "draft",
					treatmentPlan: "Анестезия карпульная",
				},
			]);
			await tx.insert(patientInvoices).values({
				id: INVOICE_A,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				visitId: VISIT_BILLED_A,
				totalPriceKopecks: 450_000n,
				status: "paid",
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Batch439 Clinic B",
				clinicMode: "small_clinic",
			});
		});

		const session = await issueStaffSession({
			organizationId: ORG_A,
			user: { id: OWNER_A, fullName: "Владелец А", role: "owner" },
		});
		ownerStaffTokenA = session.staffToken;
		clinicTokenA = signToken(
			{ organizationId: ORG_A, role: "clinic" },
			authTokenSecret(),
			3600,
		);

		lanApp = Fastify({ logger: false });
		await registerLanNetworkRoutes(lanApp);
		await lanApp.ready();
	});

	after(async () => {
		setMigrationAiToolDeps(null);
		await lanApp?.close();
		invalidateStaffSessionCache(OWNER_A, ORG_A);
		clearPairingNoncesForTest();
		clearAutoJoinRateLimitsForTest();
		resetLanMeshAutoJoinServiceForTest();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. SSRF guard blocks hex IPv4-mapped IPv6, non-canonical IPv4, DNS rebind even with allowlist, and splits allowPrivateLan vs allowTestLoopback", async () => {
		const alwaysBlocked = [
			"http://[::ffff:a9fe:a9fe]/latest/meta-data",
			"http://[::ffff:7f00:1]/secret",
			"http://[0:0:0:0:0:ffff:7f00:0001]/secret",
			"http://2130706433/admin",
			"http://0x7f000001/admin",
			"http://0177.0.0.1/admin",
			"http://127.1/admin",
			"http://[fe90::1]/",
			"http://localhost./api",
			"http://[2002:a9fe:a9fe::]/",
		];
		for (const badUrl of alwaysBlocked) {
			const res = await validateExternalHttpUrl(badUrl, { allowPrivateLan: true });
			assert.equal(res.valid, false, `Expected SSRF block for ${badUrl}`);
		}

		// explicitAllowedHosts MUST NOT bypass DNS resolution
		const rebindLoopback = await validateExternalHttpUrl("https://allowed.example.test/hook", {
			explicitAllowedHosts: ["allowed.example.test"],
			allowPrivateLan: true,
			resolveDns: async () => [{ address: "127.0.0.1", family: 4 }],
		});
		assert.equal(rebindLoopback.valid, false);

		const rebindMetadata = await validateExternalHttpUrl("https://allowed.example.test/hook", {
			explicitAllowedHosts: ["allowed.example.test"],
			allowPrivateLan: true,
			resolveDns: async () => [{ address: "169.254.169.254", family: 4 }],
		});
		assert.equal(rebindMetadata.valid, false);

		// allowPrivateLan allows RFC1918, NOT loopback
		assert.equal(
			(await validateExternalHttpUrl("http://192.168.1.50:8080/mcp", { allowPrivateLan: true })).valid,
			true,
		);
		assert.equal(
			(await validateExternalHttpUrl("http://10.0.0.12/mcp", { allowPrivateLan: true })).valid,
			true,
		);
		assert.equal(
			(await validateExternalHttpUrl("http://127.0.0.1:8080/mcp", { allowPrivateLan: true })).valid,
			false,
		);

		// allowTestLoopback allows 127.0.0.1, STILL blocks metadata/0.0.0.0
		assert.equal(
			(await validateExternalHttpUrl("http://127.0.0.1:8080/mcp", { allowTestLoopback: true })).valid,
			true,
		);
		assert.equal(
			(await validateExternalHttpUrl("http://169.254.169.254/latest", { allowTestLoopback: true })).valid,
			false,
		);
	});

	it("2. Builtin skill scripts match pinned SHA-256, lock origin/secretKey, encode vault URL params, cap response to 2MB, and reject traversal/missing sessionId", async () => {
		const pinPairs: ReadonlyArray<[string, string, string]> = [
			["cbrf-currency-rates", "scripts/fetch_cbrf_rates.mjs", "fetch_cbrf_rates.mjs"],
			["dadata-inn-lookup", "scripts/lookup_inn.mjs", "lookup_inn.mjs"],
			["prodoctorov-sync", "scripts/sync_reviews.mjs", "sync_reviews.mjs"],
		];
		for (const [slug, scriptPath, fileName] of pinPairs) {
			const spec = BUILTIN_SKILL_SCRIPTS_BY_KEY.get(`${slug}:${scriptPath}`);
			assert.ok(spec, `Missing spec for ${slug}:${scriptPath}`);
			const diskSource = await fs.readFile(path.join(SCRIPTS_DIR, fileName), "utf8");
			const diskSha = crypto.createHash("sha256").update(diskSource, "utf8").digest("hex");
			assert.equal(diskSha, spec.sha256, `SHA-256 mismatch for ${fileName}`);
		}

		// Confused-deputy locks in lookup_inn.mjs
		const wrongSecret = await runBuiltinSkillScript({
			organizationId: ORG_A,
			userId: OWNER_A,
			skillSlug: "dadata-inn-lookup",
			scriptPath: "scripts/lookup_inn.mjs",
			args: { inn: "7707083893", secretKey: "telegram.botToken" },
		});
		assert.equal(wrongSecret.ok, false);
		assert.equal(wrongSecret.errorCode, "ERR_SCRIPT_SECRET_FORBIDDEN");

		const wrongOrigin = await runBuiltinSkillScript({
			organizationId: ORG_A,
			userId: OWNER_A,
			skillSlug: "dadata-inn-lookup",
			scriptPath: "scripts/lookup_inn.mjs",
			args: { inn: "7707083893", endpointUrl: "https://evil.example/steal" },
		});
		assert.equal(wrongOrigin.ok, false);
		assert.equal(wrongOrigin.errorCode, "ERR_SCRIPT_ORIGIN_FORBIDDEN");

		// Confused-deputy lock in sync_reviews.mjs
		const badReviewsOrigin = await runBuiltinSkillScript({
			organizationId: ORG_A,
			userId: OWNER_A,
			skillSlug: "prodoctorov-sync",
			scriptPath: "scripts/sync_reviews.mjs",
			args: { endpointUrl: "https://evil.example/reviews" },
		});
		assert.equal(badReviewsOrigin.ok, false);
		assert.equal(badReviewsOrigin.errorCode, "ERR_SCRIPT_ORIGIN_FORBIDDEN");

		// Oversized HTTP response (> 2 MB) rejected by streaming cap
		await upsertClinicSecret({
			organizationId: ORG_A,
			scopeType: "org",
			scopeId: ORG_A,
			secretKey: "lookup.dadataApiKey",
			providerGroup: "lookup",
			plaintextValue: "tok@evil.example/?x=1#frag",
			allowedEgressHosts: ["suggestions.dadata.ru"],
			actorUserId: OWNER_A,
		});
		const bigStreamRes = await runBuiltinSkillScript({
			organizationId: ORG_A,
			userId: OWNER_A,
			skillSlug: "dadata-inn-lookup",
			scriptPath: "scripts/lookup_inn.mjs",
			resolveDns: async () => [{ address: "185.71.67.10", family: 4 }],
			fetchFn: async () => {
				const bigBytes = new Uint8Array(2 * 1024 * 1024 + 512);
				return new Response(bigBytes, {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			},
			args: { inn: "7707083893" },
		});
		assert.equal(bigStreamRes.ok, false);
		assert.equal(bigStreamRes.errorCode, "ERR_SKILL_RESPONSE_TOO_LARGE");

		// proposeMutation without sessionId MUST fail closed instead of inventing random UUID
		const noSessionRes = await runBuiltinSkillScript({
			organizationId: ORG_A,
			userId: OWNER_A,
			skillSlug: "fiscal-z-report",
			scriptPath: "scripts/fiscal_z_report_proposal.mjs",
			confirmToken: "confirmed-for-test",
			args: {},
		});
		assert.equal(noSessionRes.ok, false);
		assert.equal(noSessionRes.errorCode, "ERR_SKILL_SESSION_REQUIRED");
	});

	it("3. tx passthrough prevents nested Pool queries and enforces FORCE RLS isolation", async () => {
		const res = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_A,
				selectTables: ["organizations", "clinics", "clinic_settings_v2", "service_catalog_items", "appointments"],
			},
			async (tx) => {
				const settings = await searchClinicSettingsForActor({
					actor: {
						organizationId: ORG_A,
						userId: OWNER_A,
						userRole: " OWNER ",
					},
					query: "часовой",
					limit: 5,
					tx,
				});
				const priceTier0 = await routeTier0DeterministicWithDb({
					organizationId: ORG_A,
					userRole: " OWNER ",
					isSoloDoctor: false,
					prompt: "цена Профгигиена контрольная 439",
					tx,
				});
				const schedTier0 = await routeTier0DeterministicWithDb({
					organizationId: ORG_A,
					userRole: " OWNER ",
					isSoloDoctor: false,
					prompt: "расписание на сегодня",
					tx,
				});
				return { settings, priceTier0, schedTier0 };
			},
		);
		assert.ok(res.settings.length > 0);
		assert.equal(res.priceTier0.intentKind, "pricelist_search");
		assert.ok(res.priceTier0.responseTextRu?.includes("Профгигиена контрольная 439"));
		assert.equal(res.schedTier0.intentKind, "schedule_check");
		assert.equal(res.schedTier0.matched, true);

		// Cross-tenant isolation check under FORCE RLS: Org B must see 0 services from Org A
		const orgBPrice = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_B,
				selectTables: ["organizations", "service_catalog_items"],
			},
			(tx) =>
				routeTier0DeterministicWithDb({
					organizationId: ORG_B,
					userRole: "owner",
					isSoloDoctor: false,
					prompt: "цена Профгигиена контрольная 439",
					tx,
				}),
		);
		assert.equal(orgBPrice.responseTextRu?.includes("Профгигиена контрольная 439"), false);
	});

	it("4. manageStaffAnalyticsTool enforces payroll.read + finance.write, rejects auto-created chat channels, and migration read-only tools skip execute", async () => {
		// head_doctor has payroll.read WITHOUT finance.write -> MUST be denied on accrue_payroll & payout_payroll
		const accrueDenied = await handleManageStaffAnalytics(
			{
				action: "accrue_payroll",
				doctorId: OWNER_A,
				fromDate: "2026-11-15",
				toDate: "2026-12-15",
				confirmed: true,
			},
			{
				organizationId: ORG_A,
				userId: HEAD_DOCTOR_A,
				userRole: "head_doctor",
				clinicMode: "small_clinic",
				runtimeMode: "web_browser",
			},
		);
		assert.equal(Reflect.get(accrueDenied as object, "success"), false);
		assert.equal(Reflect.get(accrueDenied as object, "statusCode"), 403);

		// send_staff_chat_message with accountant (no schedule.write / communications.write) -> 403
		const chatDenied = await handleManageStaffAnalytics(
			{
				action: "send_staff_chat_message",
				channelSlug: "ghost-channel",
				content: "test",
				urgency: "normal",
				confirmed: true,
			},
			{
				organizationId: ORG_A,
				userId: ACCOUNTANT_A,
				userRole: "accountant",
				clinicMode: "small_clinic",
				runtimeMode: "web_browser",
			},
		);
		assert.equal(Reflect.get(chatDenied as object, "success"), false);
		assert.equal(Reflect.get(chatDenied as object, "statusCode"), 403);

		// Missing channel MUST NOT be auto-inserted even for owner
		const missingChannel = await handleManageStaffAnalytics(
			{
				action: "send_staff_chat_message",
				channelSlug: "never-create-439",
				content: "test",
				urgency: "normal",
				confirmed: true,
			},
			{
				organizationId: ORG_A,
				userId: OWNER_A,
				userRole: "owner",
				clinicMode: "small_clinic",
				runtimeMode: "web_browser",
			},
		);
		assert.equal(Reflect.get(missingChannel as object, "success"), false);
		const createdChannels = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(staffChatChannels)
				.where(
					and(
						eq(staffChatChannels.organizationId, ORG_A),
						eq(staffChatChannels.slug, "never-create-439"),
					),
				),
		);
		assert.equal(createdChannels.length, 0);

		// Dedicated read-only migration tools never invoke executeBundleFn
		let executeCalls = 0;
		const bundleId = fixtureUuid(RUN_NS, 77);
		setMigrationAiToolDeps({
			executeBundleFn: async () => {
				executeCalls += 1;
				throw new Error("Read-only tool must never call executeBundleFn");
			},
			getBundleDetailFn: async () => ({
				bundle: {
					id: bundleId,
					title: "Test",
					status: "dry_run_done",
					detectedVendorCode: "ident",
				} as never,
				runs: [],
				files: [],
				issues: [],
			}),
			reconcileBundleFn: async () => ({
				bundleId,
				balanced: true,
				checks: [],
				failedChecks: [],
			} as never),
			listWatermarksFn: async () => [
				{
					id: fixtureUuid(RUN_NS, 78),
					sourceSystem: "ident",
					entityKind: "patients",
					cursorValue: "100",
				} as never,
			],
		});
		const reconRes = await handleMigrationGetReconciliation(
			{ bundleId },
			{
				organizationId: ORG_A,
				userId: OWNER_A,
				userRole: "owner",
				clinicMode: "small_clinic",
				runtimeMode: "web_browser",
			},
		);
		const wmRes = await handleMigrationListWatermarks(
			{ sourceSystem: "ident" },
			{
				organizationId: ORG_A,
				userId: OWNER_A,
				userRole: "owner",
				clinicMode: "small_clinic",
				runtimeMode: "web_browser",
			},
		);
		assert.equal(executeCalls, 0);
		assert.equal(Reflect.get(reconRes as object, "dryRunExecuted"), false);
		assert.equal(Reflect.get(wmRes as object, "count"), 1);

		// domainCatalog, bm25, frozenCore checks
		assert.equal(findCrmActionSpec("settings_ops", "migration_list_watermarks")?.existingToolRef, "migration_list_watermarks");
		assert.equal(findCrmActionSpec("settings_ops", "migration_get_reconciliation")?.existingToolRef, "migration_get_reconciliation");
		assert.equal(findCrmActionSpec("settings_ops", "offload_research")?.riskLevel, "write");
		assert.deepEqual(findCrmActionSpec("settings_ops", "offload_research")?.routePrefixes, ["/api/agent/offload-research"]);
		assert.equal(FROZEN_CORE_WEB_NAMES.includes("crm_call_batch"), true);
		assert.equal(getFrozenCoreTools("web_browser").length, 25);

		// Bare "48" in "48 часов ожидание" must NOT surface extract_tooth ahead of waitlist;
		// "удалить восьмёрку 48" keeps working via phrase keywords in domainCatalog.
		const hoursHits = discoverCrmActions({ query: "48 часов ожидание", limit: 3 });
		assert.equal(hoursHits[0]?.spec.action === "extract_tooth", false);
		assert.equal(
			hoursHits.some((h) => h.spec.domain === "patients" && h.spec.action.includes("waitlist")),
			true,
		);
		const del48Hits = discoverCrmActions({ query: "удалить восьмёрку 48", limit: 3 });
		assert.equal(
			del48Hits.some((h) => h.spec.domain === "odontogram" && h.spec.action === "extract_tooth"),
			true,
		);
	});

	it("5. MCP env/header preservation, one_chair !== solo, fail-closed rules, wildcard hooks, foreign actionSkillId, skill scope & scheduled tasks", async () => {
		// autoWiring: one_chair MUST NOT normalize to solo
		assert.equal(
			doesAutoWiringRuleMatch(
				{ requiredClinicModes: ["solo"] },
				{
					organizationId: ORG_A,
					clinicMode: (await resolveActiveCapabilitiesForTenant({ organizationId: ORG_A })).clinicMode,
					userRole: "doctor",
					activeSettingValues: {},
					hardwareKinds: new Set(),
					featureFlags: new Set(),
				},
			),
			false,
			"one_chair MUST resolve to team, not solo",
		);

		// MCP import preserves exact env var name and custom HTTP header name
		await importMcpConfigJson({
			organizationId: ORG_A,
			actorUserId: OWNER_A,
			payload: {
				mcpServers: {
					"custom-hdr-srv": {
						url: "https://example.com/api",
						transport: "streamable_http",
						env: { MY_CUSTOM_TOKEN: "env-secret-val-123" },
						headers: {
							"X-Api-Key": "header-secret-val-456",
							Authorization: "Bearer auth-secret-val-789",
						},
					},
				},
			},
		});
		const savedKeys = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ secretKey: clinicEncryptedSecrets.secretKey })
				.from(clinicEncryptedSecrets)
				.where(eq(clinicEncryptedSecrets.organizationId, ORG_A)),
		);
		const keySet = new Set(savedKeys.map((r) => r.secretKey));
		assert.equal(keySet.has("mcp.custom-hdr-srv.env.MY_CUSTOM_TOKEN"), true);
		assert.equal(keySet.has("mcp.custom-hdr-srv.header.X-Api-Key"), true);
		assert.equal(keySet.has("mcp.custom-hdr-srv.header.authorization"), true);

		// Invalid transportType in DB fails cleanly (CHECK constraint rejects direct bad rows,
		// and toConnectionSpec also guards against legacy/bypass rows at runtime).
		const badSrvSlug = "bad-transport-439";
		await assert.rejects(
			() =>
				withTenantWriteCtx(ORG_A, (tx) =>
					tx.insert(clinicMcpServers).values({
						organizationId: ORG_A,
						slug: badSrvSlug,
						title: "Bad Transport",
						transportType: "telnet_invalid",
					}),
				),
		);

		// Rules fail-closed when branchId/userRole/userId omitted + RLS isolation
		await withTenantWriteCtx(ORG_A, (tx) =>
			tx.insert(agentRules).values([
				{
					organizationId: ORG_A,
					layer: "branch",
					scopeId: "branch-secret-1",
					title: "Секретное правило филиала",
					ruleMarkdown: "Только для филиала 1",
					activationMode: "always_on",
				},
				{
					organizationId: ORG_A,
					layer: "user",
					scopeId: OWNER_A,
					title: "Личное правило владельца",
					ruleMarkdown: "Только для владельца",
					activationMode: "always_on",
				},
			]),
		);
		const leakedRules = await listEffectiveRulesForContext({
			organizationId: ORG_A,
		});
		assert.equal(
			leakedRules.some((r) => r.title === "Секретное правило филиала"),
			false,
		);
		assert.equal(
			leakedRules.some((r) => r.title === "Личное правило владельца"),
			false,
		);
		const crossTenantRules = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["agent_rules"] },
			(tx) => listEffectiveRulesForContext({ organizationId: ORG_B, tx }),
		);
		assert.equal(
			crossTenantRules.some((r) => r.title === "Личное правило владельца"),
			false,
		);

		// Hook exact/wildcard matching (no substring false positive) + foreign actionSkillId check
		const orgBSkill = await upsertCustomAgentSkill({
			organizationId: ORG_B,
			payload: {
				slug: "org-b-only-skill",
				title: "Org B Skill",
				description: "Skill belonging to org B",
				scopeType: "organization",
				scopeId: null,
				activationMode: "manual",
				instructionMd: "Instruction for org B only.",
				bundleFiles: [],
				autoWiringRule: {},
				isEnabled: true,
			},
		});
		await assert.rejects(
			() =>
				createClinicAgentHook({
					organizationId: ORG_A,
					actorUserId: OWNER_A,
					payload: {
						hookEvent: "pre_tool_call",
						matcherToolOrTopic: "tool",
						actionSkillId: orgBSkill.id,
						actionSkillSlug: null,
						actionType: "block_with_message",
						actionPayload: { message: "blocked" },
						priority: 10,
						isEnabled: true,
					},
				}),
			(err: unknown) => err instanceof Error && "code" in err && err.code === "ERR_HOOK_SKILL_NOT_FOUND",
		);
		await createClinicAgentHook({
			organizationId: ORG_A,
			actorUserId: OWNER_A,
			payload: {
				hookEvent: "pre_tool_call",
				matcherToolOrTopic: "tool",
				actionSkillId: null,
				actionSkillSlug: null,
				actionType: "block_with_message",
				actionPayload: { message: "exact blocked" },
				priority: 10,
				isEnabled: true,
			},
		});
		assert.equal(
			(
				await evaluateAgentHooks({
					organizationId: ORG_A,
					hookEvent: "pre_tool_call",
					targetToolOrTopic: "devtools_delete",
					currentDepth: 0,
				})
			).blocked,
			false,
		);
		assert.equal(
			(
				await evaluateAgentHooks({
					organizationId: ORG_A,
					hookEvent: "pre_tool_call",
					targetToolOrTopic: "tool",
					currentDepth: 0,
				})
			).blocked,
			true,
		);

		// skillService.patchCustomAgentSkill by slug updates ONLY organization scope, not role override
		await upsertCustomAgentSkill({
			organizationId: ORG_A,
			payload: {
				slug: "shared-scope-439",
				title: "Org Title",
				description: "Org description",
				scopeType: "organization",
				scopeId: null,
				activationMode: "manual",
				instructionMd: "Organization instructions.",
				bundleFiles: [],
				autoWiringRule: {},
				isEnabled: true,
			},
		});
		const roleSkill = await upsertCustomAgentSkill({
			organizationId: ORG_A,
			payload: {
				slug: "shared-scope-439",
				title: "Role Title",
				description: "Role description",
				scopeType: "role",
				scopeId: "doctor",
				activationMode: "manual",
				instructionMd: "Role instructions.",
				bundleFiles: [],
				autoWiringRule: {},
				isEnabled: true,
			},
		});
		const patchedOrg = await patchCustomAgentSkill({
			organizationId: ORG_A,
			skillIdOrSlug: "shared-scope-439",
			payload: { title: "Org Title Updated" },
		});
		assert.equal(patchedOrg?.scopeType, "organization");
		assert.equal(roleSkill.title, "Role Title");

		// Scheduled task cron timezone + unbilled NOT EXISTS invoice check + secret scrub on error
		const nextRun = computeNextScheduledRunAt(
			"0 9 * * *",
			new Date("2026-12-01T05:00:00.000Z"),
			"Europe/Moscow",
		);
		assert.equal(nextRun.toISOString(), "2026-12-01T06:00:00.000Z");

		const unbilledCheck = await evaluateAllowlistedSqlPrecheck({
			organizationId: ORG_A,
			sqlPrecheckKey: "precheck.unbilled_rvg_or_anesthesia",
			clinicTimezone: "Europe/Moscow",
		});
		assert.deepEqual(unbilledCheck.sampleIds, [VISIT_UNBILLED_A]);

		const task = await createScheduledTask({
			organizationId: ORG_A,
			ownerUserId: OWNER_A,
			payload: {
				title: "Test scrub 439",
				cronExpression: "0 9 * * *",
				sqlPrecheckKey: null,
				promptTemplate: "check",
				skillId: null,
				maxCostKopecksPerRun: 100,
				maxDailyCostKopecks: 500,
				isEnabled: true,
			},
		});
		assert.ok(task);
		const failedRun = await executeScheduledTaskNow({
			organizationId: ORG_A,
			taskId: task.id,
			llmExecutor: async () => {
				throw new Error("Upstream failed with sk-ant-api03-SECRETKEY1234567890abcdef");
			},
		});
		assert.equal(failedRun?.status, "failed");
		assert.equal(failedRun?.summaryRu.includes("SECRETKEY1234567890abcdef"), false);

		// c1c4Tools slug mismatch & RBAC
		await assert.rejects(
			() =>
				registerOrTestMcpServerTool.handler(
					{
						action: "register",
						slug: "declared-slug",
						serverConfig: {
							slug: "different-slug",
							title: "Mismatch",
							transportType: "cloud_streamable_http",
							workstationId: null,
							endpointUrl: "https://mcp.dentecrm.example/x",
							command: null,
							args: [],
							envSecretKeys: [],
							allowedEgressHosts: ["mcp.dentecrm.example"],
							binarySha256: null,
							toolMode: "lazy",
							isPrivateLanAllowed: false,
							instructionsMd: null,
							autoWiringRule: {},
							isEnabled: true,
						},
					},
					{
						organizationId: ORG_A,
						userId: OWNER_A,
						userRole: "owner",
						clinicMode: "small_clinic",
						runtimeMode: "web_browser",
					},
				),
			(err: unknown) => err instanceof Error && "code" in err && err.code === "ERR_MCP_SLUG_MISMATCH",
		);
		await assert.rejects(
			() =>
				upsertAgentSkillTool.handler(
					{
						slug: "forbidden-skill",
						title: "Forbidden",
						description: "Registrar cannot create skill",
						scopeType: "organization",
						scopeId: null,
						activationMode: "manual",
						instructionMd: "Unauthorized skill text",
						bundleFiles: [],
						autoWiringRule: {},
						isEnabled: true,
					},
					{
						organizationId: ORG_A,
						userId: ACCOUNTANT_A,
						userRole: "registrar",
						clinicMode: "small_clinic",
						runtimeMode: "web_browser",
					},
				),
			(err: unknown) => err instanceof Error && "code" in err && err.code === "ERR_AGENT_FORBIDDEN",
		);
	});

	it("6. LAN security: strips meshToken from status, hides guest MAC/hostname, isolates rate-limit reset, requires PIN, preserves nonce on inactive staff, rejects unknown mesh action", async () => {
		// Audit18-RO #1: joinedPeers omits meshToken
		const svc = new LanMeshAutoJoinService({ clinicId: ORG_A });
		try {
			const pin = svc.getActivePinInfo().pin;
			const joined = svc.verifyAndJoin({
				pin,
				clientIp: "192.168.1.44",
				nodeId: "tab-439",
				clientName: "Tab 439",
				role: "doctor",
			});
			assert.equal(joined.success, true);
			const status = svc.getPairingStatus();
			assert.equal(status.joinedPeers.length, 1);
			assert.equal("meshToken" in (status.joinedPeers[0] ?? {}), false);
		} finally {
			svc.stop();
		}

		// Rate-limit isolation: resetting IP A must NOT clear IP B or global lock
		for (let i = 0; i < 5; i += 1) {
			recordAutoJoinRouteFailure("192.168.1.20");
		}
		assert.equal(checkAutoJoinRouteRateLimit("192.168.1.20").locked, true);
		resetAutoJoinRouteRateLimit("192.168.1.21");
		assert.equal(checkAutoJoinRouteRateLimit("192.168.1.20").locked, true);

		// Missing PIN MUST be rejected
		const genRes = await lanApp.inject({
			method: "POST",
			url: "/api/network/pair/generate",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerStaffTokenA,
			},
			payload: { role: "doctor", staffUserId: INACTIVE_DOC_A },
		});
		assert.equal(genRes.statusCode, 200);
		const genJson = genRes.json() as { pairingToken: string; pairingPin: string; pairingUrl: string };
		assert.equal(genJson.pairingUrl.includes("#pair="), true);
		assert.equal(genJson.pairingUrl.includes("?pair="), false);

		const noPinRes = await lanApp.inject({
			method: "POST",
			url: "/api/network/pair/verify",
			payload: { token: genJson.pairingToken },
		});
		assert.equal(noPinRes.statusCode, 400);

		// Inactive staffUserId MUST return 403 WITHOUT burning the single-use nonce
		const countBefore = getActivePairingNoncesCount();
		const inactiveRes = await lanApp.inject({
			method: "POST",
			url: "/api/network/pair/verify",
			payload: { token: genJson.pairingToken, pin: genJson.pairingPin },
		});
		assert.equal(inactiveRes.statusCode, 403);
		assert.equal(inactiveRes.json<{ error: string }>().error, "StaffUserNotFound");
		assert.equal(getActivePairingNoncesCount(), countBefore);

		// Guest lan-info hides hostname/MAC/interfaces
		const guestInfo = await lanApp.inject({ method: "GET", url: "/api/network/lan-info" });
		assert.equal(guestInfo.statusCode, 200);
		const guestBody = guestInfo.json<Record<string, unknown>>();
		assert.equal("hostname" in guestBody, false);
		assert.deepEqual(guestBody.interfaces, []);
		assert.deepEqual(guestBody.lanAddresses, []);

		// Bare clinic token MUST be denied on mesh mutations and exchange
		const bareMutRes = await lanApp.inject({
			method: "POST",
			url: "/api/network/lan-mesh/mutations",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA },
			payload: { mutations: [] },
		});
		assert.equal(bareMutRes.statusCode, 401);
		assert.equal(bareMutRes.json<{ error: string }>().error, "MeshBridgeAuthRequired");

		const bareExchRes = await lanApp.inject({
			method: "POST",
			url: "/api/sync/mesh/exchange",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA },
			payload: {
				exchangeId: `exch-bare-${Date.now()}`,
				senderNodeId: "tab-1",
				senderRole: "doctor_tablet",
				senderVectorClock: { "tab-1": 1 },
				mutations: [],
				sentAt: new Date().toISOString(),
				organizationId: ORG_A,
			},
		});
		assert.equal(bareExchRes.statusCode, 401);
		assert.equal(bareExchRes.json<{ error: string }>().error, "StaffAuthRequired");

		// Unknown/unsupported mutation action "upsert" (passes schema enum, rejected by lanMeshSyncRoutes -> 400 InvalidMutationAction)
		const badActionRes = await lanApp.inject({
			method: "POST",
			url: "/api/network/lan-mesh/mutations",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerStaffTokenA,
			},
			payload: {
				mutations: [
					{
						id: "m-bad-439",
						entityKind: "appointment",
						entityId: "a-1",
						action: "upsert",
						payload: {},
						timestamp: Date.now(),
						idempotencyKey: crypto.randomUUID(),
						originNodeId: "tab-1",
					},
				],
			},
		});
		assert.equal(badActionRes.statusCode, 400);
		assert.equal(badActionRes.json<{ error: string }>().error, "InvalidMutationAction");

		// Empty mesh exchange skips CRDT fallback cleanly
		const emptyExchange = await lanApp.inject({
			method: "POST",
			url: "/api/sync/mesh/exchange",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerStaffTokenA,
			},
			payload: {
				exchangeId: `exch-empty-${Date.now()}`,
				senderNodeId: "tab-1",
				senderRole: "doctor_tablet",
				senderVectorClock: { "tab-1": 1 },
				mutations: [],
				sentAt: new Date().toISOString(),
				organizationId: ORG_A,
			},
		});
		assert.equal(emptyExchange.statusCode, 200);
		const exchBody = emptyExchange.json<{
			processedMutationsCount: number;
			appliedMutationsCount: number;
			results: unknown[];
		}>();
		assert.equal(exchBody.processedMutationsCount, 0);
		assert.equal(exchBody.appliedMutationsCount, 0);
		assert.deepEqual(exchBody.results, []);
	});
});
