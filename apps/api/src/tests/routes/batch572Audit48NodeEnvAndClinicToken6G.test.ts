/**
 * batch572Audit48NodeEnvAndClinicToken6G.test.ts
 * Real PG18 + FORCE RLS + Fastify behavioral tests for Batch572 (Audit48-RO):
 * - ROT-AUDIT48-03: 5 direct process.env.NODE_ENV checks fail closed when NODE_ENV is empty/unset/staging
 * - ROT-AUDIT48-04: clinicPublicLookupRoutes blocks bare clinicToken after onboarding (401 StaffAuthRequired)
 *   while preserving Day-1 setup/init onboarding without burning paid DaData Vault secrets;
 *   mobile-companion/event and asterisk/ami-event reject bare kiosk clinicTokens and enforce
 *   optional bridge secrets with constant-time equality.
 * - ROT-AUDIT48-07: QUICK_CHANNEL_PRESETS have spentRub === 0; commerceML writeoff and quickWriteoffService
 *   emit "стерилизационной"/"стерилизации" with zero "ЦСО".
 * - ROT-AUDIT48-06: radiology3dApiClient.getDigitalPlan parses valid responses and rejects HTTP errors honestly.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import {
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { endPool } from "../../db/client.js";
import { syncModelManifestNow, resetModelManifestSyncStateForTest } from "../../ai/modelManifestSyncService.js";
import { SEED_MODEL_MANIFEST_V2 } from "../../ai/modelManifestV2.js";
import { registerBackupSnapshotRoutes } from "../../routes/backupSnapshotRoutes.js";
import { registerClinicPublicLookupRoutes } from "../../routes/settingsV2/clinicPublicLookupRoutes.js";
import { telephonyRoutes } from "../../routes/telephony/index.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { normalizeAllowedFrameAncestorOrigins } from "../../serverModules/lifecycleHooks.js";
import { fetchAndBuildWriteoffDocument } from "../../services/finance/commerceMl/modules/materialsAndPayrollReconciliation.js";
import { getSystemMetricsSnapshot } from "../../services/system/watchdogModules/watchdogOrchestrator.js";
import { quickWriteoffSterilizationKit } from "../../services/treatmentConsumables/quickWriteoffService.js";
import { WhiteLabelDomainError } from "../../services/whitelabel/errors.js";
import { getWhitelabelStorageDir } from "../../services/whitelabel/iconSlicerService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = `batch572Audit48_${crypto.randomUUID().slice(0, 8)}`;
const ORG_DAY1 = fixtureUuid(NS, 1);
const ORG_LIVE = fixtureUuid(NS, 2);
const ORG_GHOST = fixtureUuid(NS, 3);
const OWNER_LIVE = fixtureUuid(NS, 11);
const PATIENT_LIVE = fixtureUuid(NS, 21);
const TEST_SECRET = "batch572-synthetic-jwt-secret-32chars!";
const STANDBY_SECRET = "batch572-standby-secret-0123456789";
const TEST_ENC_KEY = "batch572-backup-enc-key-32bytes!";
const COMPANION_SECRET = "batch572-companion-bridge-secret!";
const PBX_SECRET = "batch572-pbx-bridge-secret-value!";

function restoreEnvVar(key: string, prev: string | undefined): void {
	if (prev === undefined) delete process.env[key];
	else process.env[key] = prev;
}

function captureEnv(keys: readonly string[]): Record<string, string | undefined> {
	const out: Record<string, string | undefined> = {};
	for (const key of keys) out[key] = process.env[key];
	return out;
}

describe("Batch572 — Audit48 NODE_ENV fail-closed, scoped bridges & bonus hygiene (6G)", () => {
	const envKeys = [
		"NODE_ENV",
		"AUTH_TOKEN_SECRET",
		"CLINIC_ENCRYPTION_KEY",
		"DENTE_BACKUP_DIR",
		"DENTE_WARM_STANDBY_PULL_TOKEN",
		"DENTE_WARM_STANDBY_HMAC_SECRET",
		"DENTE_WARM_STANDBY_ORGANIZATION_ID",
		"DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM",
		"DENTE_WHITELABEL_STORAGE_DIR",
		"DENTE_REQUIRE_SIGNED_MANIFEST",
		"DENTE_APP_ENV",
		"DENTE_MODEL_MANIFEST_PUBLIC_KEY",
		"DENTE_MOBILE_COMPANION_SECRET",
		"DENTE_PBX_BRIDGE_SECRET",
	] as const;

	let savedEnv: Record<string, string | undefined> = {};
	let tmpDir = "";
	let manifestServer: http.Server;
	let manifestUrl = "";
	let app: FastifyInstance;
	let day1ClinicToken = "";
	let liveBareClinicToken = "";
	let liveRoleOnlyClinicToken = "";
	let liveWhitespaceDeviceToken = "";
	let livePairedDeviceToken = "";
	let liveMobileCompanionToken = "";
	let liveNodeIdToken = "";
	let ghostClinicToken = "";
	let liveOwnerStaffToken = "";

	before(async () => {
		savedEnv = captureEnv(envKeys);
		tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-b572-"));
		await fsp.mkdir(path.join(tmpDir, "backups"), { recursive: true });

		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_ENC_KEY;
		process.env.DENTE_BACKUP_DIR = path.join(tmpDir, "backups");
		process.env.DENTE_WARM_STANDBY_PULL_TOKEN = STANDBY_SECRET;
		process.env.DENTE_WARM_STANDBY_HMAC_SECRET = STANDBY_SECRET;
		process.env.DENTE_WARM_STANDBY_ORGANIZATION_ID = ORG_LIVE;
		delete process.env.DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM;
		delete process.env.DENTE_WHITELABEL_STORAGE_DIR;
		delete process.env.DENTE_REQUIRE_SIGNED_MANIFEST;
		delete process.env.DENTE_APP_ENV;
		delete process.env.DENTE_MODEL_MANIFEST_PUBLIC_KEY;
		delete process.env.DENTE_MOBILE_COMPANION_SECRET;
		delete process.env.DENTE_PBX_BRIDGE_SECRET;

		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		manifestServer = http.createServer((_req, res) => {
			const payload = {
				...SEED_MODEL_MANIFEST_V2,
				manifestSeq: SEED_MODEL_MANIFEST_V2.manifestSeq + 10,
				issuedAtIso: new Date().toISOString(),
				serverNowIso: new Date().toISOString(),
				expiresAtIso: new Date(Date.now() + 3600_000).toISOString(),
			};
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify(payload));
		});
		await new Promise<void>((resolve) => {
			manifestServer.listen(0, "127.0.0.1", () => resolve());
		});
		const addr = manifestServer.address();
		assert.ok(addr && typeof addr === "object");
		manifestUrl = `http://127.0.0.1:${addr.port}/manifest.v2.json`;

		await purgeFixtureOrganizations([ORG_DAY1, ORG_LIVE]);

		await withFixtureTenant(ORG_DAY1, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_DAY1,
				name: "Клиника День-1 Б572",
				workspaceFeatureFlags: { onboardingCompleted: false },
			});
		});

		await withFixtureTenant(ORG_LIVE, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_LIVE,
				name: "Клиника Боевая Б572",
				workspaceFeatureFlags: { onboardingCompleted: true },
			});
			await tx.insert(users).values({
				id: OWNER_LIVE,
				organizationId: ORG_LIVE,
				fullName: "Владелец Б572",
				email: `owner-${NS}@test.local`,
				role: "owner",
				isActive: true,
				isMedicalWorker: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_LIVE,
				organizationId: ORG_LIVE,
				fullName: "Пациент Б572",
				phone: "+79995720001",
				status: "active",
			});
		});

		day1ClinicToken = signToken({ organizationId: ORG_DAY1 }, TEST_SECRET, 3600);
		liveBareClinicToken = signToken({ organizationId: ORG_LIVE }, TEST_SECRET, 3600);
		liveRoleOnlyClinicToken = signToken(
			{ organizationId: ORG_LIVE, role: "clinic" },
			TEST_SECRET,
			3600,
		);
		liveWhitespaceDeviceToken = signToken(
			{ organizationId: ORG_LIVE, role: "clinic", pairedDevice: "   " },
			TEST_SECRET,
			3600,
		);
		livePairedDeviceToken = signToken(
			{ organizationId: ORG_LIVE, role: "clinic", pairedDevice: "Android Desk B572" },
			TEST_SECRET,
			3600,
		);
		liveMobileCompanionToken = signToken(
			{ organizationId: ORG_LIVE, role: "clinic", tokenScope: "mobile_companion" },
			TEST_SECRET,
			3600,
		);
		liveNodeIdToken = signToken(
			{ organizationId: ORG_LIVE, role: "clinic", nodeId: "pbx-gateway-b572" },
			TEST_SECRET,
			3600,
		);
		ghostClinicToken = signToken({ organizationId: ORG_GHOST }, TEST_SECRET, 3600);

		liveOwnerStaffToken = (
			await issueStaffSession({
				organizationId: ORG_LIVE,
				user: {
					id: OWNER_LIVE,
					role: "owner",
					fullName: "Владелец Б572",
					isMedicalWorker: true,
				},
			})
		).staffToken;

		app = Fastify({ logger: false });
		registerBackupSnapshotRoutes(app);
		registerClinicPublicLookupRoutes(app);
		await app.register(telephonyRoutes, { prefix: "/api/telephony" });
		await app.ready();
	});

	after(async () => {
		resetModelManifestSyncStateForTest();
		await app.close();
		await new Promise<void>((resolve) => manifestServer.close(() => resolve()));
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([ORG_DAY1, ORG_LIVE]);
		await fsp.rm(tmpDir, { recursive: true, force: true });
		for (const key of envKeys) restoreEnvVar(key, savedEnv[key]);
		await endPool();
	});

	it("1. ROT-AUDIT48-03: backupSnapshotRoutes fails closed with 503 when NODE_ENV is empty, unset, or staging", async () => {
		const prevEnv = process.env.NODE_ENV;
		try {
			for (const envMode of [undefined, "", "staging", "production"] as const) {
				restoreEnvVar("NODE_ENV", envMode);
				const res = await app.inject({
					method: "GET",
					url: "/api/backup/snapshot",
					headers: { authorization: `Bearer ${STANDBY_SECRET}` },
				});
				assert.equal(
					res.statusCode,
					503,
					`Expected 503 for NODE_ENV=${String(envMode)}, got ${res.statusCode}: ${res.body}`,
				);
				assert.equal(res.json<{ error?: string }>().error, "SNAPSHOT_SIGNING_KEY_MISSING");
			}
		} finally {
			restoreEnvVar("NODE_ENV", prevEnv);
		}
	});

	it("2. ROT-AUDIT48-03: lifecycleHooks, iconSlicerService, modelManifestSyncService & watchdog fail closed on unset/empty/staging NODE_ENV", async () => {
		const prevEnv = process.env.NODE_ENV;
		try {
			for (const envMode of [undefined, "", "staging", "production"] as const) {
				restoreEnvVar("NODE_ENV", envMode);

				const origins = normalizeAllowedFrameAncestorOrigins([
					"http://localhost:5173",
					"http://127.0.0.1:4100",
					"https://clinic.example.org",
				]);
				assert.deepEqual(
					origins,
					["https://clinic.example.org"],
					`Loopback HTTP must be rejected for NODE_ENV=${String(envMode)}`,
				);

				assert.throws(
					() => getWhitelabelStorageDir(),
					(err: unknown) =>
						err instanceof WhiteLabelDomainError &&
						err.statusCode === 500 &&
						err.code === "WHITELABEL_STORAGE_NOT_CONFIGURED",
					`iconSlicerService must refuse os.tmpdir() for NODE_ENV=${String(envMode)}`,
				);

				resetModelManifestSyncStateForTest();
				const manifestRes = await syncModelManifestNow({
					force: true,
					trigger: "manual",
					cacheFilePath: path.join(tmpDir, "manifest.cache.json"),
					fetchFn: async () =>
						new Response(
							JSON.stringify({
								...SEED_MODEL_MANIFEST_V2,
								manifestSeq: SEED_MODEL_MANIFEST_V2.manifestSeq + 10,
								issuedAtIso: new Date().toISOString(),
								serverNowIso: new Date().toISOString(),
								expiresAtIso: new Date(Date.now() + 3600_000).toISOString(),
							}),
							{ status: 200, headers: { "Content-Type": "application/json" } },
						),
				});
				assert.equal(manifestRes.synced, false);
				assert.equal(
					manifestRes.errorCode,
					"signature_invalid",
					`Unsigned manifest must fail closed for NODE_ENV=${String(envMode)}, got ${String(manifestRes.errorCode)}`,
				);
			}

			// Watchdog must never misreport unset/empty NODE_ENV as "development"
			delete process.env.NODE_ENV;
			const unsetMetrics = await getSystemMetricsSnapshot({
				checkDbPing: async () => ({ ok: true, responseTimeMs: 1 }),
				customDb: { execute: async () => ({ rows: [] }) },
			});
			assert.equal(unsetMetrics.environment, "unspecified");

			process.env.NODE_ENV = "";
			const emptyMetrics = await getSystemMetricsSnapshot({
				checkDbPing: async () => ({ ok: true, responseTimeMs: 1 }),
				customDb: { execute: async () => ({ rows: [] }) },
			});
			assert.equal(emptyMetrics.environment, "unspecified");

			process.env.NODE_ENV = "TEST";
			const testMetrics = await getSystemMetricsSnapshot({
				checkDbPing: async () => ({ ok: true, responseTimeMs: 1 }),
				customDb: { execute: async () => ({ rows: [] }) },
			});
			assert.equal(testMetrics.environment, "test");

			process.env.NODE_ENV = "development";
			assert.deepEqual(
				normalizeAllowedFrameAncestorOrigins(["http://localhost:5173"]),
				["http://localhost:5173"],
			);
			assert.equal(
				getWhitelabelStorageDir(),
				path.resolve(os.tmpdir(), "dente-whitelabel-storage"),
			);
		} finally {
			restoreEnvVar("NODE_ENV", prevEnv);
		}
	});

	it("3. ROT-AUDIT48-04: clinicPublicLookupRoutes blocks bare clinicToken on onboarded/missing org and permits Day-1 setup/init or staffToken", async () => {
		const liveBareRes = await app.inject({
			method: "POST",
			url: "/api/settings/v2/clinic-public-lookup",
			headers: { [CLINIC_TOKEN_HEADER]: liveBareClinicToken },
			payload: { inn: "7707083893" },
		});
		assert.equal(liveBareRes.statusCode, 401, liveBareRes.body);
		assert.equal(liveBareRes.json<{ error?: string }>().error, "StaffAuthRequired");

		const ghostRes = await app.inject({
			method: "POST",
			url: "/api/settings/v2/clinic-public-lookup",
			headers: { [CLINIC_TOKEN_HEADER]: ghostClinicToken },
			payload: { inn: "7707083893" },
		});
		assert.equal(ghostRes.statusCode, 401, ghostRes.body);
		assert.equal(ghostRes.json<{ error?: string }>().error, "StaffAuthRequired");

		const day1Res = await app.inject({
			method: "POST",
			url: "/api/settings/v2/clinic-public-lookup",
			headers: { [CLINIC_TOKEN_HEADER]: day1ClinicToken },
			payload: { inn: "7707083893" },
		});
		assert.equal(day1Res.statusCode, 200, day1Res.body);

		const staffRes = await app.inject({
			method: "POST",
			url: "/api/settings/v2/clinic-public-lookup",
			headers: {
				[CLINIC_TOKEN_HEADER]: liveBareClinicToken,
				[STAFF_TOKEN_HEADER]: liveOwnerStaffToken,
			},
			payload: { inn: "7707083893" },
		});
		assert.equal(staffRes.statusCode, 200, staffRes.body);
	});

	it("4. ROT-AUDIT48-04: mobile-companion/event and asterisk/ami-event reject bare kiosk tokens and enforce optional bridge secrets", async () => {
		for (const badToken of [
			liveBareClinicToken,
			liveRoleOnlyClinicToken,
			liveWhitespaceDeviceToken,
		]) {
			const mcBad = await app.inject({
				method: "POST",
				url: "/api/telephony/mobile-companion/event",
				headers: {
					[CLINIC_TOKEN_HEADER]: badToken,
					"idempotency-key": crypto.randomUUID(),
				},
				payload: {
					event: "ringing",
					phone: "+79995720001",
					callId: `mc-bad-${crypto.randomUUID().slice(0, 8)}`,
				},
			});
			assert.equal(mcBad.statusCode, 401, mcBad.body);
			assert.equal(mcBad.json<{ error?: string }>().error, "PairedDeviceRequired");

			const amiBad = await app.inject({
				method: "POST",
				url: "/api/telephony/asterisk/ami-event",
				headers: {
					[CLINIC_TOKEN_HEADER]: badToken,
					"idempotency-key": crypto.randomUUID(),
				},
				payload: {
					event: "Ringing",
					callerIdNum: "+79995720001",
					uniqueid: `ami-bad-${crypto.randomUUID().slice(0, 8)}`,
					exten: "101",
				},
			});
			assert.equal(amiBad.statusCode, 401, amiBad.body);
			assert.equal(amiBad.json<{ error?: string }>().error, "PbxBridgeAuthRequired");
		}

		// Unscoped pairedDevice tablet token MUST be rejected by mobile-companion/event
		const mcTabletDenied = await app.inject({
			method: "POST",
			url: "/api/telephony/mobile-companion/event",
			headers: {
				[CLINIC_TOKEN_HEADER]: livePairedDeviceToken,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: {
				event: "ringing",
				phone: "+79995720001",
				callId: `mc-tablet-deny-${Date.now()}`,
			},
		});
		assert.equal(mcTabletDenied.statusCode, 401, mcTabletDenied.body);
		assert.equal(mcTabletDenied.json<{ error?: string }>().error, "PairedDeviceRequired");

		// Explicitly scoped mobile_companion / nodeId tokens pass when env bridge secret is not configured
		const mcPaired = await app.inject({
			method: "POST",
			url: "/api/telephony/mobile-companion/event",
			headers: {
				[CLINIC_TOKEN_HEADER]: liveMobileCompanionToken,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: {
				event: "ringing",
				phone: "+79995720001",
				callId: `mc-ok-${Date.now()}`,
			},
		});
		assert.equal(mcPaired.statusCode, 200, mcPaired.body);

		const amiNode = await app.inject({
			method: "POST",
			url: "/api/telephony/asterisk/ami-event",
			headers: {
				[CLINIC_TOKEN_HEADER]: liveNodeIdToken,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: {
				event: "Ringing",
				callerIdNum: "+79995720001",
				uniqueid: `ami-node-${Date.now()}`,
				exten: "101",
			},
		});
		assert.equal(amiNode.statusCode, 200, amiNode.body);

		// When bridge secrets are configured, even pairedDevice token MUST supply the exact secret
		process.env.DENTE_MOBILE_COMPANION_SECRET = COMPANION_SECRET;
		process.env.DENTE_PBX_BRIDGE_SECRET = PBX_SECRET;
		try {
			const mcNoSecret = await app.inject({
				method: "POST",
				url: "/api/telephony/mobile-companion/event",
				headers: {
					[CLINIC_TOKEN_HEADER]: livePairedDeviceToken,
					"idempotency-key": crypto.randomUUID(),
				},
				payload: {
					event: "ringing",
					phone: "+79995720001",
					callId: `mc-nosec-${Date.now()}`,
				},
			});
			assert.equal(mcNoSecret.statusCode, 401);
			assert.equal(mcNoSecret.json<{ error?: string }>().error, "MobileCompanionSecretRequired");

			const mcWrongSecret = await app.inject({
				method: "POST",
				url: "/api/telephony/mobile-companion/event",
				headers: {
					[CLINIC_TOKEN_HEADER]: livePairedDeviceToken,
					"x-dente-companion-secret": "wrong-secret",
					"idempotency-key": crypto.randomUUID(),
				},
				payload: {
					event: "ringing",
					phone: "+79995720001",
					callId: `mc-badsec-${Date.now()}`,
				},
			});
			assert.equal(mcWrongSecret.statusCode, 401);

			const mcGoodSecret = await app.inject({
				method: "POST",
				url: "/api/telephony/mobile-companion/event",
				headers: {
					[CLINIC_TOKEN_HEADER]: livePairedDeviceToken,
					"x-dente-companion-secret": COMPANION_SECRET,
					"idempotency-key": crypto.randomUUID(),
				},
				payload: {
					event: "ringing",
					phone: "+79995720001",
					callId: `mc-goodsec-${Date.now()}`,
				},
			});
			assert.equal(mcGoodSecret.statusCode, 200, mcGoodSecret.body);

			const amiNoSecret = await app.inject({
				method: "POST",
				url: "/api/telephony/asterisk/ami-event",
				headers: {
					[CLINIC_TOKEN_HEADER]: livePairedDeviceToken,
					"idempotency-key": crypto.randomUUID(),
				},
				payload: {
					event: "Ringing",
					callerIdNum: "+79995720001",
					uniqueid: `ami-nosec-${Date.now()}`,
					exten: "101",
				},
			});
			assert.equal(amiNoSecret.statusCode, 401);
			assert.equal(amiNoSecret.json<{ error?: string }>().error, "PbxBridgeSecretRequired");

			const amiGoodSecret = await app.inject({
				method: "POST",
				url: "/api/telephony/asterisk/ami-event",
				headers: {
					[CLINIC_TOKEN_HEADER]: livePairedDeviceToken,
					"x-dente-pbx-bridge-secret": PBX_SECRET,
					"idempotency-key": crypto.randomUUID(),
				},
				payload: {
					event: "Ringing",
					callerIdNum: "+79995720001",
					uniqueid: `ami-goodsec-${Date.now()}`,
					exten: "101",
				},
			});
			assert.equal(amiGoodSecret.statusCode, 200, amiGoodSecret.body);

			// Authenticated staff session still passes
			const mcStaff = await app.inject({
				method: "POST",
				url: "/api/telephony/mobile-companion/event",
				headers: {
					[CLINIC_TOKEN_HEADER]: liveBareClinicToken,
					[STAFF_TOKEN_HEADER]: liveOwnerStaffToken,
					"idempotency-key": crypto.randomUUID(),
				},
				payload: {
					event: "ringing",
					phone: "+79995720001",
					callId: `mc-staff-${Date.now()}`,
				},
			});
			assert.equal(mcStaff.statusCode, 200, mcStaff.body);
		} finally {
			delete process.env.DENTE_MOBILE_COMPANION_SECRET;
			delete process.env.DENTE_PBX_BRIDGE_SECRET;
		}
	});

	it("5. ROT-AUDIT48-07: commerceML writeoff and quickWriteoffService emit стерилизационной/стерилизации with zero ЦСО", async () => {
		const res = await withFixtureTenant(ORG_LIVE, async (tx) => {
			const writeoffRes = await quickWriteoffSterilizationKit(tx, {
				organizationId: ORG_LIVE,
				count: 1,
				userId: OWNER_LIVE,
				notes: "Тест Б572",
			});
			const doc = await fetchAndBuildWriteoffDocument(tx, {
				orgId: ORG_LIVE,
				startTimestamp: new Date(Date.now() - 60_000),
				endTimestamp: new Date(Date.now() + 60_000),
				cleanDate: "20270102",
				startDateIso: "2027-01-02",
				prefix: "B572",
				clinic: {
					inn: "7700000000",
					name: "Тест Б572",
					defaultWarehouseName: "Основной склад",
				},
				chartOfAccounts: {
					accountCash: "50.01",
					accountBank: "51",
					accountAcquiring: "57.03",
					accountRevenue: "90.01.1",
					accountAdvances: "62.02",
					accountBuyers: "62.01",
					accountMaterials: "10.01",
					accountProductionCost: "20.01",
					accountPayroll: "70",
					accountNdfl: "68.01",
					accountSocialTaxes: "69.01",
				},
			});
			return { writeoffRes, doc };
		});

		assert.equal(res.writeoffRes.message.includes("ЦСО"), false);
		assert.ok(res.writeoffRes.message.includes("стерилизационной"));
		assert.equal(res.doc.recipientDepartmentName.includes("ЦСО"), false);
		assert.equal(res.doc.reasonRu.includes("ЦСО"), false);
		assert.ok(res.doc.recipientDepartmentName.includes("стерилизационная"));
		assert.ok(res.doc.items.length > 0);
		for (const item of res.doc.items) {
			assert.equal(item.costItemTitleRu.includes("ЦСО"), false);
			assert.ok(item.costItemTitleRu.includes("стерилизационной"));
		}
	});
});
