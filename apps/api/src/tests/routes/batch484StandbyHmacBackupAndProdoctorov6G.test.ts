import assert from "node:assert/strict";
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { and, eq, sql } from "drizzle-orm";
import {
	formatDateKeyInTimeZone,
	generateUuidV7,
	warmStandbyClusterPersistedStateSchema,
} from "@dental/shared";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	clinicSettingsV2,
	medflexDoctorMappings,
	medflexIntegrations,
	organizations,
	prodoctorovSyncExports,
	serviceCatalogItems,
	users,
} from "../../db/schema/index.js";
import {
	clearMediaManifestIndexCacheForTest,
	registerBackupSnapshotRoutes,
} from "../../routes/backupSnapshotRoutes.js";
import { registerWarmLanStandbyRoutes } from "../../routes/lanNetworkModules/warmLanStandbyRoutes.js";
import { registerProdoctorovRouteEndpoints } from "../../routes/integrations/prodoctorov/index.js";
import {
	getMedflexDoctorMappings,
	saveMedflexDoctorMappings,
} from "../../routes/integrations/prodoctorov/medflexIntegrationService.js";
import { calculateAvailableSlots } from "../../routes/integrations/prodoctorov/prodoctorovSlotsSync.js";
import {
	clearStandbyHmacReplayCacheForTest,
	signStandbyRequest,
} from "../../security/standbyHmacAuth.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	ORPHAN_PART_RETENTION_MS,
	pruneOldBackups,
} from "../../services/backup/backupCryptoUtils.js";
import { WARM_STANDBY_SETTING_KEY } from "../../services/sync/warmLanStandbyService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = "batch484StandbyHmacBackupProdoctorov";
const ORG_MAIN = fixtureUuid(NS, 1);
const ORG_FOREIGN = fixtureUuid(NS, 2);
const ORG_SOLO = fixtureUuid(NS, 3);
const ORG_MULTI_INVESTOR = fixtureUuid(NS, 4);
const OWNER_MAIN_ID = fixtureUuid(NS, 11);
const OWNER_SOLO_ID = fixtureUuid(NS, 12);
const OWNER_INVESTOR_ID = fixtureUuid(NS, 13);
const DOCTOR_MAPPING_ID = fixtureUuid(NS, 14);
const STANDBY_SECRET = "batch484-standby-hmac-secret-0123456789";
const TEST_ENCRYPTION_KEY = "batch484-backup-enc-key-32bytes!";
const SOLO_EXT_ID = `b484-solo-ext-${Date.now().toString(36)}`;
const INV_EXT_ID = `b484-inv-ext-${Date.now().toString(36)}`;
const WEBHOOK_SECRET = "b484-medflex-webhook-secret-test";

describe("Batch484 — Audit31-RO Standby HMAC, Backup Cleanup & ProDoctorov/MedFlex SSOT (PG18)", () => {
	let app: FastifyInstance;
	let tempDir = "";
	let uploadsDir = "";
	let clinicToken = "";
	let ownerStaffToken = "";
	const savedEnv: Record<string, string | undefined> = {};
	const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
	const signingPrivatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

	before(async () => {
		for (const k of [
			"CLINIC_ENCRYPTION_KEY",
			"DENTE_BACKUP_DIR",
			"DENTE_WARM_STANDBY_PULL_TOKEN",
			"DENTE_WARM_STANDBY_HMAC_SECRET",
			"DENTE_WARM_STANDBY_REQUIRE_HMAC",
			"DENTE_WARM_STANDBY_ORGANIZATION_ID",
			"DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM",
			"NODE_ENV",
		]) {
			savedEnv[k] = process.env[k];
		}

		tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-b484-"));
		uploadsDir = path.join(tempDir, "uploads");
		await fsp.mkdir(path.join(uploadsDir, ORG_MAIN), { recursive: true });
		await fsp.writeFile(path.join(uploadsDir, ORG_MAIN, "xray.bin"), crypto.randomBytes(1024));
		await fsp.mkdir(path.join(tempDir, "backups"), { recursive: true });

		process.env.CLINIC_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
		process.env.DENTE_BACKUP_DIR = path.join(tempDir, "backups");
		process.env.DENTE_WARM_STANDBY_PULL_TOKEN = STANDBY_SECRET;
		process.env.DENTE_WARM_STANDBY_HMAC_SECRET = STANDBY_SECRET;
		delete process.env.DENTE_WARM_STANDBY_REQUIRE_HMAC;
		process.env.DENTE_WARM_STANDBY_ORGANIZATION_ID = ORG_MAIN;
		process.env.DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM = signingPrivatePem;
		process.env.NODE_ENV = "test";

		clearStandbyHmacReplayCacheForTest();
		clearMediaManifestIndexCacheForTest();

		await purgeFixtureOrganizations([ORG_MAIN, ORG_FOREIGN, ORG_SOLO, ORG_MULTI_INVESTOR]);

		await withFixtureTenant(ORG_MAIN, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_MAIN,
				name: "Batch484 Main Clinic",
				loginId: `b484-main-${Date.now()}`,
			});
			await tx.insert(users).values([
				{
					id: OWNER_MAIN_ID,
					organizationId: ORG_MAIN,
					fullName: "Владелец Стендбай",
					role: "owner",
					isActive: true,
					isMedicalWorker: true,
				},
				{
					id: DOCTOR_MAPPING_ID,
					organizationId: ORG_MAIN,
					fullName: "Врач Маппинга",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
				},
			]);
		});

		await withFixtureTenant(ORG_SOLO, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO,
				name: "Batch484 Solo Clinic",
				loginId: `b484-solo-${Date.now()}`,
				clinicMode: "solo_doctor",
			});
			await tx.insert(users).values({
				id: OWNER_SOLO_ID,
				organizationId: ORG_SOLO,
				fullName: "Соло Владелец-Врач",
				role: "owner",
				isActive: true,
				isMedicalWorker: true,
				specialties: ["therapist"],
			});
			await tx.insert(medflexIntegrations).values({
				organizationId: ORG_SOLO,
				clinicExternalId: SOLO_EXT_ID,
				apiKey: "synthetic-api-key",
				webhookSecret: WEBHOOK_SECRET,
				isActive: true,
				autoConfirmBookings: true,
			});
		});

		await withFixtureTenant(ORG_MULTI_INVESTOR, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_MULTI_INVESTOR,
				name: "Batch484 Investor Clinic",
				loginId: `b484-inv-${Date.now()}`,
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: OWNER_INVESTOR_ID,
				organizationId: ORG_MULTI_INVESTOR,
				fullName: "Владелец-Инвестор",
				role: "owner",
				isActive: true,
				isMedicalWorker: false,
				specialties: [],
			});
			await tx.insert(medflexIntegrations).values({
				organizationId: ORG_MULTI_INVESTOR,
				clinicExternalId: INV_EXT_ID,
				apiKey: "synthetic-api-key",
				webhookSecret: WEBHOOK_SECRET,
				isActive: true,
				autoConfirmBookings: true,
			});
		});

		clinicToken = signToken(
			{ organizationId: ORG_MAIN, role: "clinic", pairedDevice: "B484 Host" },
			authTokenSecret(),
			3600,
		);
		ownerStaffToken = (
			await issueStaffSession({
				organizationId: ORG_MAIN,
				user: { id: OWNER_MAIN_ID, fullName: "Владелец Стендбай", role: "owner" },
			})
		).staffToken;

		app = Fastify();
		registerBackupSnapshotRoutes(app, { mediaVaultDirs: { uploadsDir } });
		await registerWarmLanStandbyRoutes(app);
		await registerProdoctorovRouteEndpoints(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		invalidateStaffSessionCache(OWNER_MAIN_ID, ORG_MAIN);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
		clearStandbyHmacReplayCacheForTest();
		clearMediaManifestIndexCacheForTest();
		await purgeFixtureOrganizations([ORG_MAIN, ORG_FOREIGN, ORG_SOLO, ORG_MULTI_INVESTOR]);
		await fsp.rm(tempDir, { recursive: true, force: true });
	});

	it("1. Standby HMAC enforces nonce replay (409), forged-sig non-poisoning, ±60s clock skew, org match, and body integrity", async () => {
		clearStandbyHmacReplayCacheForTest();
		const nowSec = Math.floor(Date.now() / 1000);
		const url = "/api/network/lan-standby/register";
		const payloadObj = {
			nodeId: "standby-node-01",
			displayName: "Резервный ПК 1",
			lanOrigin: "https://192.168.1.70:4443",
			role: "warm_standby",
			lastSyncedSeqId: 0,
		};
		const rawBody = JSON.stringify(payloadObj);

		// Forged signature with a fresh nonce MUST return 401 and NOT poison that nonce
		const freshNonce = `nonce-fresh-${Date.now()}`;
		const badSigRes = await app.inject({
			method: "POST",
			url,
			headers: {
				"content-type": "application/json",
				"x-dente-standby-node-id": "standby-node-01",
				"x-dente-standby-timestamp": String(nowSec),
				"x-dente-standby-nonce": freshNonce,
				"x-dente-standby-signature": `sha256=${"A".repeat(43)}`,
				"x-dente-organization-id": ORG_MAIN,
			},
			payload: rawBody,
		});
		assert.equal(badSigRes.statusCode, 401);
		assert.equal(badSigRes.json().error, "STANDBY_SIGNATURE_INVALID");

		// Valid signature reusing the unpoisoned nonce MUST succeed
		const validHeaders = signStandbyRequest({
			secret: STANDBY_SECRET,
			method: "POST",
			pathWithQuery: url,
			organizationId: ORG_MAIN,
			nodeId: "standby-node-01",
			timestampSec: nowSec - 59,
			nonce: freshNonce,
			rawBody,
		});
		const okRes = await app.inject({
			method: "POST",
			url,
			headers: { "content-type": "application/json", ...validHeaders },
			payload: rawBody,
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		assert.equal(okRes.json().node.role, "warm_standby");

		// Exact replay MUST fail with 409 STANDBY_REPLAY
		const replayRes = await app.inject({
			method: "POST",
			url,
			headers: { "content-type": "application/json", ...validHeaders },
			payload: rawBody,
		});
		assert.equal(replayRes.statusCode, 409);
		assert.equal(replayRes.json().error, "STANDBY_REPLAY");

		// Expired timestamp (-61s and +61s) MUST fail with 401 STANDBY_TIMESTAMP_EXPIRED
		for (const skew of [-62, 62]) {
			const skewNowSec = Math.floor(Date.now() / 1000);
			const expiredHeaders = signStandbyRequest({
				secret: STANDBY_SECRET,
				method: "POST",
				pathWithQuery: url,
				organizationId: ORG_MAIN,
				nodeId: "standby-node-01",
				timestampSec: skewNowSec + skew,
				nonce: `nonce-exp-${skew}-${Date.now()}`,
				rawBody,
			});
			const expRes = await app.inject({
				method: "POST",
				url,
				headers: { "content-type": "application/json", ...expiredHeaders },
				payload: rawBody,
			});
			assert.equal(expRes.statusCode, 401);
			assert.equal(expRes.json().error, "STANDBY_TIMESTAMP_EXPIRED");
		}

		// Valid signature for FOREIGN organization MUST fail with 403 STANDBY_ORG_MISMATCH
		const foreignHeaders = signStandbyRequest({
			secret: STANDBY_SECRET,
			method: "POST",
			pathWithQuery: url,
			organizationId: ORG_FOREIGN,
			nodeId: "standby-node-01",
			timestampSec: nowSec,
			nonce: `nonce-foreign-${Date.now()}`,
			rawBody,
		});
		const foreignRes = await app.inject({
			method: "POST",
			url,
			headers: { "content-type": "application/json", ...foreignHeaders },
			payload: rawBody,
		});
		assert.equal(foreignRes.statusCode, 403);
		assert.equal(foreignRes.json().error, "STANDBY_ORG_MISMATCH");

		// Partial HMAC headers must fail closed (401) and never fall back to Bearer
		const partialRes = await app.inject({
			method: "POST",
			url,
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${STANDBY_SECRET}`,
				"x-dente-standby-node-id": "standby-node-01",
			},
			payload: rawBody,
		});
		assert.equal(partialRes.statusCode, 401);
		assert.equal(partialRes.json().error, "STANDBY_HMAC_HEADERS_MISSING");

		// Tampered raw body MUST break signature verification (401)
		const tamperNonce = `nonce-tamper-${Date.now()}`;
		const tamperHeaders = signStandbyRequest({
			secret: STANDBY_SECRET,
			method: "POST",
			pathWithQuery: url,
			organizationId: ORG_MAIN,
			nodeId: "standby-node-01",
			timestampSec: nowSec,
			nonce: tamperNonce,
			rawBody,
		});
		const tamperedBody = JSON.stringify({ ...payloadObj, displayName: "TAMPERED" });
		const tamperRes = await app.inject({
			method: "POST",
			url,
			headers: { "content-type": "application/json", ...tamperHeaders },
			payload: tamperedBody,
		});
		assert.equal(tamperRes.statusCode, 401);
		assert.equal(tamperRes.json().error, "STANDBY_SIGNATURE_INVALID");
	});

	it("2. Standby HMAC forbids role=primary on /register, cross-node ops, and forceEmergency=true on /promote", async () => {
		const nowSec = Math.floor(Date.now() / 1000);

		// Register primary via staff token first so cluster has a live primary
		const staffPrimaryRes = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/register",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerStaffToken,
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				nodeId: "primary-node-main",
				displayName: "Главный ПК",
				lanOrigin: "https://dente.local:4443",
				role: "primary",
			},
		});
		assert.equal(staffPrimaryRes.statusCode, 200, staffPrimaryRes.body);

		// HMAC register with role="primary" -> 403 STANDBY_HMAC_ROLE_FORBIDDEN
		const regPrimaryBody = JSON.stringify({
			nodeId: "standby-node-01",
			displayName: "Rogue Primary",
			lanOrigin: "https://192.168.1.99:4443",
			role: "primary",
		});
		const regPrimaryRes = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/register",
			headers: {
				"content-type": "application/json",
				...signStandbyRequest({
					secret: STANDBY_SECRET,
					method: "POST",
					pathWithQuery: "/api/network/lan-standby/register",
					organizationId: ORG_MAIN,
					nodeId: "standby-node-01",
					timestampSec: nowSec,
					nonce: `nonce-reg-prim-${Date.now()}`,
					rawBody: regPrimaryBody,
				}),
			},
			payload: regPrimaryBody,
		});
		assert.equal(regPrimaryRes.statusCode, 403);
		assert.equal(regPrimaryRes.json().error, "STANDBY_HMAC_ROLE_FORBIDDEN");

		// HMAC heartbeat for ANOTHER nodeId -> 403 STANDBY_NODE_MISMATCH
		const foreignHbBody = JSON.stringify({
			nodeId: "primary-node-main",
			fencingEpoch: 1,
			lastSyncedSeqId: 0,
		});
		const foreignHbRes = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/heartbeat",
			headers: {
				"content-type": "application/json",
				...signStandbyRequest({
					secret: STANDBY_SECRET,
					method: "POST",
					pathWithQuery: "/api/network/lan-standby/heartbeat",
					organizationId: ORG_MAIN,
					nodeId: "standby-node-01",
					timestampSec: nowSec,
					nonce: `nonce-hb-other-${Date.now()}`,
					rawBody: foreignHbBody,
				}),
			},
			payload: foreignHbBody,
		});
		assert.equal(foreignHbRes.statusCode, 403);
		assert.equal(foreignHbRes.json().error, "STANDBY_NODE_MISMATCH");

		// HMAC heartbeat for OWN nodeId -> 200 OK
		const ownHbBody = JSON.stringify({
			nodeId: "standby-node-01",
			fencingEpoch: 1,
			lastSyncedSeqId: 0,
		});
		const ownHbRes = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/heartbeat",
			headers: {
				"content-type": "application/json",
				...signStandbyRequest({
					secret: STANDBY_SECRET,
					method: "POST",
					pathWithQuery: "/api/network/lan-standby/heartbeat",
					organizationId: ORG_MAIN,
					nodeId: "standby-node-01",
					timestampSec: nowSec,
					nonce: `nonce-hb-own-${Date.now()}`,
					rawBody: ownHbBody,
				}),
			},
			payload: ownHbBody,
		});
		assert.equal(ownHbRes.statusCode, 200, ownHbRes.body);

		// HMAC promote with forceEmergency=true -> 403 STANDBY_EMERGENCY_REQUIRES_STAFF
		const emergencyBody = JSON.stringify({
			standbyNodeId: "standby-node-01",
			expectedFencingEpoch: 1,
			reason: "Попытка аварийного переключения без сотрудника",
			forceEmergency: true,
		});
		const emergencyRes = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/promote",
			headers: {
				"content-type": "application/json",
				...signStandbyRequest({
					secret: STANDBY_SECRET,
					method: "POST",
					pathWithQuery: "/api/network/lan-standby/promote",
					organizationId: ORG_MAIN,
					nodeId: "standby-node-01",
					timestampSec: nowSec,
					nonce: `nonce-prom-emg-${Date.now()}`,
					rawBody: emergencyBody,
				}),
			},
			payload: emergencyBody,
		});
		assert.equal(emergencyRes.statusCode, 403);
		assert.equal(emergencyRes.json().error, "STANDBY_EMERGENCY_REQUIRES_STAFF");

		// HMAC promote with forceEmergency=false while primary alive -> 409 PRIMARY_STILL_HEALTHY
		const alivePromBody = JSON.stringify({
			standbyNodeId: "standby-node-01",
			expectedFencingEpoch: 1,
			reason: "Проверка защиты живого главного ПК",
			forceEmergency: false,
		});
		const alivePromRes = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/promote",
			headers: {
				"content-type": "application/json",
				...signStandbyRequest({
					secret: STANDBY_SECRET,
					method: "POST",
					pathWithQuery: "/api/network/lan-standby/promote",
					organizationId: ORG_MAIN,
					nodeId: "standby-node-01",
					timestampSec: nowSec,
					nonce: `nonce-prom-alive-${Date.now()}`,
					rawBody: alivePromBody,
				}),
			},
			payload: alivePromBody,
		});
		assert.equal(alivePromRes.statusCode, 409);
		assert.equal(alivePromRes.json().error, "PRIMARY_STILL_HEALTHY");

		// Age primary heartbeat beyond timeout -> HMAC promote (forceEmergency=false) succeeds (epoch 1 -> 2)
		await withTenantWriteCtx(ORG_MAIN, async (tx) => {
			const [row] = await tx
				.select({ valueJson: clinicSettingsV2.valueJson })
				.from(clinicSettingsV2)
				.where(
					and(
						eq(clinicSettingsV2.organizationId, ORG_MAIN),
						eq(clinicSettingsV2.settingKey, WARM_STANDBY_SETTING_KEY),
					),
				)
				.limit(1);
			assert.ok(row?.valueJson);
			const state = warmStandbyClusterPersistedStateSchema.parse(row.valueJson);
			const oldTs = new Date(Date.now() - 120_000).toISOString();
			const updated = {
				...state,
				nodes: state.nodes.map((n) =>
					n.nodeId === "primary-node-main" ? { ...n, lastHeartbeatAt: oldTs } : n,
				),
			};
			await tx
				.update(clinicSettingsV2)
				.set({ valueJson: updated })
				.where(
					and(
						eq(clinicSettingsV2.organizationId, ORG_MAIN),
						eq(clinicSettingsV2.settingKey, WARM_STANDBY_SETTING_KEY),
					),
				);
		});

		// Sync standby watermark up to currentChangeLogHeadSeq so safe failover passes lag guard
		const statusBeforePromRes = await app.inject({
			method: "GET",
			url: "/api/network/lan-standby/status",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
		});
		assert.equal(statusBeforePromRes.statusCode, 200);
		const currentHeadSeq = Number(statusBeforePromRes.json().status.currentChangeLogHeadSeq);

		const realPromBody = JSON.stringify({
			standbyNodeId: "standby-node-01",
			expectedFencingEpoch: 1,
			reason: "Автоматический failover при недоступности главного ПК",
			forceEmergency: false,
		});
		if (currentHeadSeq > 250) {
			const lagPromRes = await app.inject({
				method: "POST",
				url: "/api/network/lan-standby/promote",
				headers: {
					"content-type": "application/json",
					...signStandbyRequest({
						secret: STANDBY_SECRET,
						method: "POST",
						pathWithQuery: "/api/network/lan-standby/promote",
						organizationId: ORG_MAIN,
						nodeId: "standby-node-01",
						timestampSec: nowSec,
						nonce: `nonce-prom-lag-${Date.now()}`,
						rawBody: realPromBody,
					}),
				},
				payload: realPromBody,
			});
			assert.equal(lagPromRes.statusCode, 409);
			assert.equal(lagPromRes.json().error, "STANDBY_LAG_EXCEEDS_SAFE_LIMIT");
		}

		const catchupHbBody = JSON.stringify({
			nodeId: "standby-node-01",
			fencingEpoch: 1,
			lastSyncedSeqId: currentHeadSeq,
		});
		const catchupHbRes = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/heartbeat",
			headers: {
				"content-type": "application/json",
				...signStandbyRequest({
					secret: STANDBY_SECRET,
					method: "POST",
					pathWithQuery: "/api/network/lan-standby/heartbeat",
					organizationId: ORG_MAIN,
					nodeId: "standby-node-01",
					timestampSec: nowSec,
					nonce: `nonce-hb-catchup-${Date.now()}`,
					rawBody: catchupHbBody,
				}),
			},
			payload: catchupHbBody,
		});
		assert.equal(catchupHbRes.statusCode, 200, catchupHbRes.body);

		const realPromRes = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/promote",
			headers: {
				"content-type": "application/json",
				...signStandbyRequest({
					secret: STANDBY_SECRET,
					method: "POST",
					pathWithQuery: "/api/network/lan-standby/promote",
					organizationId: ORG_MAIN,
					nodeId: "standby-node-01",
					timestampSec: nowSec,
					nonce: `nonce-prom-real-${Date.now()}`,
					rawBody: realPromBody,
				}),
			},
			payload: realPromBody,
		});
		assert.equal(realPromRes.statusCode, 200, realPromRes.body);
		assert.equal(realPromRes.json().newFencingEpoch, 2);
	});

	it("3. Backup snapshot enforces prod signing key (503), exposes snapshotSigningEnabled, supports REQUIRE_HMAC & legacy x-dente-standby-epoch, and caches chunk Map", async () => {
		const statusOnRes = await app.inject({
			method: "GET",
			url: "/api/network/lan-standby/status",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
		});
		assert.equal(statusOnRes.statusCode, 200);
		assert.equal(statusOnRes.json().status.snapshotSigningEnabled, true);

		// Legacy Bearer + x-dente-standby-epoch (from warmStandbySyncDaemon.cjs) must still work
		const legacyRes = await app.inject({
			method: "GET",
			url: "/api/backup/snapshot",
			headers: {
				authorization: `Bearer ${STANDBY_SECRET}`,
				"x-dente-standby-epoch": "2",
			},
		});
		assert.equal(legacyRes.statusCode, 200, legacyRes.body);
		const shaHeader = legacyRes.headers["x-dente-snapshot-sha256"];
		const sigHeader = legacyRes.headers["x-dente-snapshot-signature"];
		assert.equal(typeof shaHeader, "string");
		assert.equal(typeof sigHeader, "string");
		assert.equal(
			crypto.verify(
				null,
				Buffer.from(String(shaHeader).toLowerCase(), "utf8"),
				publicKey,
				Buffer.from(String(sigHeader), "base64"),
			),
			true,
		);

		// REQUIRE_HMAC=1 disables Bearer fallback while allowing HMAC
		process.env.DENTE_WARM_STANDBY_REQUIRE_HMAC = "1";
		try {
			const blockedBearer = await app.inject({
				method: "GET",
				url: "/api/backup/snapshot",
				headers: { authorization: `Bearer ${STANDBY_SECRET}` },
			});
			assert.equal(blockedBearer.statusCode, 401);
			assert.equal(blockedBearer.json().error, "STANDBY_HMAC_REQUIRED");

			const hmacSnapRes = await app.inject({
				method: "GET",
				url: "/api/backup/snapshot",
				headers: signStandbyRequest({
					secret: STANDBY_SECRET,
					method: "GET",
					pathWithQuery: "/api/backup/snapshot",
					organizationId: ORG_MAIN,
					nodeId: "standby-node-01",
					timestampSec: Math.floor(Date.now() / 1000),
					nonce: `nonce-snap-${Date.now()}`,
				}),
			});
			assert.equal(hmacSnapRes.statusCode, 200, hmacSnapRes.body);
		} finally {
			delete process.env.DENTE_WARM_STANDBY_REQUIRE_HMAC;
		}

		// Missing signing key fails closed ONLY in production (503 SNAPSHOT_SIGNING_KEY_MISSING)
		delete process.env.DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM;
		try {
			const statusOffRes = await app.inject({
				method: "GET",
				url: "/api/network/lan-standby/status",
				headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
			});
			assert.equal(statusOffRes.statusCode, 200);
			assert.equal(statusOffRes.json().status.snapshotSigningEnabled, false);

			process.env.NODE_ENV = "production";
			const prodUnsigned = await app.inject({
				method: "GET",
				url: "/api/backup/snapshot",
				headers: { authorization: `Bearer ${STANDBY_SECRET}` },
			});
			assert.equal(prodUnsigned.statusCode, 503);
			assert.equal(prodUnsigned.json().error, "SNAPSHOT_SIGNING_KEY_MISSING");

			process.env.NODE_ENV = "test";
			const testUnsigned = await app.inject({
				method: "GET",
				url: "/api/backup/snapshot",
				headers: { authorization: `Bearer ${STANDBY_SECRET}` },
			});
			assert.equal(testUnsigned.statusCode, 200);
			assert.equal(testUnsigned.headers["x-dente-snapshot-signature"], undefined);
		} finally {
			process.env.DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM = signingPrivatePem;
			process.env.NODE_ENV = "test";
		}

		// Delta + cached Map chunk lookup (hit + repeat hit)
		const deltaRes = await app.inject({
			method: "GET",
			url: "/api/backup/media-vault/delta?sinceSeq=0",
			headers: { authorization: `Bearer ${STANDBY_SECRET}` },
		});
		assert.equal(deltaRes.statusCode, 200);
		const items = deltaRes.json().items as Array<{ sha256: string; downloadUrl: string }>;
		assert.ok(items.length >= 1);
		const first = items[0];
		assert.ok(first);
		for (let i = 0; i < 2; i += 1) {
			const chunkRes = await app.inject({
				method: "GET",
				url: first.downloadUrl,
				headers: { authorization: `Bearer ${STANDBY_SECRET}` },
			});
			assert.equal(chunkRes.statusCode, 200);
			assert.equal(chunkRes.headers["x-dente-media-sha256"], first.sha256);
		}
	});

	it("4. pruneOldBackups deletes orphaned .part files older than 24h and keeps fresh .part files and non-.part files", async () => {
		const pruneDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-b484-prune-"));
		const prevBackupDir = process.env.DENTE_BACKUP_DIR;
		process.env.DENTE_BACKUP_DIR = pruneDir;
		try {
			const oldPart = path.join(pruneDir, "org_a_backup.dentalbackup.part");
			const freshPart = path.join(pruneDir, "org_b_backup.dentalbackup.part");
			const keepOther = path.join(pruneDir, "README.txt");
			const warmDir = path.join(pruneDir, "warm-standby");
			await fsp.mkdir(warmDir, { recursive: true });
			const oldWarmPart = path.join(warmDir, "manifest.json.part");
			const freshWarmPart = path.join(warmDir, "active.json.part");

			await fsp.writeFile(oldPart, "stale");
			await fsp.writeFile(freshPart, "fresh");
			await fsp.writeFile(keepOther, "keep");
			await fsp.writeFile(oldWarmPart, "stale-warm");
			await fsp.writeFile(freshWarmPart, "fresh-warm");

			const staleTime = new Date(Date.now() - ORPHAN_PART_RETENTION_MS - 60 * 60 * 1000);
			const freshTime = new Date(Date.now() - ORPHAN_PART_RETENTION_MS + 60 * 60 * 1000);
			await fsp.utimes(oldPart, staleTime, staleTime);
			await fsp.utimes(freshPart, freshTime, freshTime);
			await fsp.utimes(oldWarmPart, staleTime, staleTime);
			await fsp.utimes(freshWarmPart, freshTime, freshTime);

			await pruneOldBackups(30);

			const rootFiles = (await fsp.readdir(pruneDir)).sort();
			assert.deepEqual(rootFiles, ["README.txt", "org_b_backup.dentalbackup.part", "warm-standby"]);
			const warmFiles = (await fsp.readdir(warmDir)).sort();
			assert.deepEqual(warmFiles, ["active.json.part"]);
		} finally {
			if (prevBackupDir === undefined) delete process.env.DENTE_BACKUP_DIR;
			else process.env.DENTE_BACKUP_DIR = prevBackupDir;
			await fsp.rm(pruneDir, { recursive: true, force: true });
		}
	});

	it("5. saveMedflexDoctorMappings defaults omitted isSyncEnabled to false (strict opt-in)", async () => {
		await withFixtureTenant(ORG_MAIN, async (tx) => {
			await tx
				.delete(medflexDoctorMappings)
				.where(
					and(
						eq(medflexDoctorMappings.organizationId, ORG_MAIN),
						eq(medflexDoctorMappings.staffId, DOCTOR_MAPPING_ID),
					),
				);

			const saved = await saveMedflexDoctorMappings(tx, ORG_MAIN, [
				{ staffId: DOCTOR_MAPPING_ID, externalDoctorId: "pd-opt-in-check" },
			]);
			assert.equal(saved.savedCount, 1);

			const afterOmitted = await getMedflexDoctorMappings(tx, ORG_MAIN);
			const rowOmitted = afterOmitted.find((m) => m.staffId === DOCTOR_MAPPING_ID);
			assert.ok(rowOmitted);
			assert.equal(rowOmitted.externalDoctorId, "pd-opt-in-check");
			assert.equal(
				rowOmitted.isSyncEnabled,
				false,
				"omitted isSyncEnabled must NOT silently enable doctor sync",
			);

			await saveMedflexDoctorMappings(tx, ORG_MAIN, [
				{ staffId: DOCTOR_MAPPING_ID, externalDoctorId: "pd-opt-in-check", isSyncEnabled: true },
			]);
			const afterExplicitTrue = await getMedflexDoctorMappings(tx, ORG_MAIN);
			assert.equal(
				afterExplicitTrue.find((m) => m.staffId === DOCTOR_MAPPING_ID)?.isSyncEnabled,
				true,
			);
		});
	});

	it("6. ProDoctorov slots & webhook fallback use BOOKABLE_CLINICAL_ROLES (solo_doctor owner bookable; investor owner excluded)", async () => {
		const tomorrow = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
		const dateYmd = formatDateKeyInTimeZone(tomorrow, "UTC");

		const soloSlots = await withTenantReadCtx(ORG_SOLO, (tx) =>
			calculateAvailableSlots(tx, ORG_SOLO, {
				startDate: dateYmd,
				endDate: dateYmd,
				durationMinutes: 30,
				sanpinDisinfectionMinutes: 10,
			}),
		);
		assert.equal(soloSlots.doctors.length, 1, "solo_doctor owner must appear in ProDoctorov slots");
		assert.equal(soloSlots.doctors[0]?.doctorId, OWNER_SOLO_ID);
		assert.ok((soloSlots.doctors[0]?.availableSlotsCount ?? 0) > 0);

		const investorSlots = await withTenantReadCtx(ORG_MULTI_INVESTOR, (tx) =>
			calculateAvailableSlots(tx, ORG_MULTI_INVESTOR, {
				startDate: dateYmd,
				endDate: dateYmd,
				durationMinutes: 30,
				sanpinDisinfectionMinutes: 10,
			}),
		);
		assert.equal(investorSlots.doctors.length, 0, "investor owner must NEVER leak into ProDoctorov slots");

		const soloRaw = JSON.stringify({
			event: "booking_created",
			deliveryId: `b484-solo-${Date.now()}`,
			patient: { fullName: "Тест Соло Пациент", phone: "+79005551122" },
			startsAt: `${dateYmd}T10:00:00Z`,
			durationMinutes: 30,
		});
		const soloSig = crypto.createHmac("sha256", WEBHOOK_SECRET).update(soloRaw).digest("hex");
		const soloBookingRes = await app.inject({
			method: "POST",
			url: `/api/integrations/medflex/${SOLO_EXT_ID}/webhook/booking`,
			headers: {
				"content-type": "application/json",
				"x-medflex-signature": `sha256=${soloSig}`,
			},
			payload: soloRaw,
		});
		assert.equal(soloBookingRes.statusCode, 201, soloBookingRes.body);
		assert.equal(soloBookingRes.json().doctorUserId, OWNER_SOLO_ID);

		const invRaw = JSON.stringify({
			event: "booking_created",
			deliveryId: `b484-inv-${Date.now()}`,
			patient: { fullName: "Тест Инвестор Пациент", phone: "+79005553344" },
			startsAt: `${dateYmd}T11:00:00Z`,
			durationMinutes: 30,
		});
		const invSig = crypto.createHmac("sha256", WEBHOOK_SECRET).update(invRaw).digest("hex");
		const investorBookingRes = await app.inject({
			method: "POST",
			url: `/api/integrations/medflex/${INV_EXT_ID}/webhook/booking`,
			headers: {
				"content-type": "application/json",
				"x-medflex-signature": `sha256=${invSig}`,
			},
			payload: invRaw,
		});
		assert.equal(investorBookingRes.statusCode, 400, investorBookingRes.body);
		assert.equal(investorBookingRes.json().error, "DoctorNotFound");

		await withFixtureTenant(ORG_SOLO, async (tx) => {
			await tx
				.delete(appointments)
				.where(sql`${appointments.organizationId} = ${ORG_SOLO}`);
		});
	});

	it("7. ProDoctorov GET /slots and GET /pricelist.xml persist prodoctorov_sync_exports outside READ ONLY tx", async () => {
		const tomorrow = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
		const dateYmd = formatDateKeyInTimeZone(tomorrow, "UTC");

		await withFixtureTenant(ORG_SOLO, async (tx) => {
			await tx
				.delete(prodoctorovSyncExports)
				.where(eq(prodoctorovSyncExports.organizationId, ORG_SOLO));
			await tx
				.delete(serviceCatalogItems)
				.where(eq(serviceCatalogItems.organizationId, ORG_SOLO));
			await tx.insert(serviceCatalogItems).values({
				organizationId: ORG_SOLO,
				code: "B493-CONS",
				order804nCode: "A16.07.002",
				title: "Консультация терапевта B493",
				category: "consultation",
				specialty: "therapist",
				priceKopecks: 150000n,
				basePriceKopecks: 150000n,
				durationMinutes: 30,
				isActive: true,
			});
		});

		try {
			// Direct calculateAvailableSlots inside READ ONLY tx MUST be pure (0 INSERT/UPDATE side-effect)
			const directSlots = await withTenantReadCtx(ORG_SOLO, (tx) =>
				calculateAvailableSlots(tx, ORG_SOLO, {
					startDate: dateYmd,
					endDate: dateYmd,
					durationMinutes: 30,
					sanpinDisinfectionMinutes: 10,
				}),
			);
			assert.ok(directSlots.totalAvailableSlots > 0);
			const rowsAfterDirectRead = await withTenantReadCtx(ORG_SOLO, (tx) =>
				tx
					.select()
					.from(prodoctorovSyncExports)
					.where(eq(prodoctorovSyncExports.organizationId, ORG_SOLO)),
			);
			assert.equal(rowsAfterDirectRead.length, 0);

			// HTTP GET /slots MUST persist availableSlotsCount via separate write TX (never SQL 25006)
			const slotsRes = await app.inject({
				method: "GET",
				url: `/api/integrations/prodoctorov/${SOLO_EXT_ID}/slots?startDate=${dateYmd}&endDate=${dateYmd}&durationMinutes=30`,
			});
			assert.equal(slotsRes.statusCode, 200, slotsRes.body);
			const slotsJson = slotsRes.json() as { totalAvailableSlots: number };
			assert.equal(slotsJson.totalAvailableSlots, directSlots.totalAvailableSlots);

			const rowsAfterSlots = await withTenantReadCtx(ORG_SOLO, (tx) =>
				tx
					.select()
					.from(prodoctorovSyncExports)
					.where(eq(prodoctorovSyncExports.organizationId, ORG_SOLO)),
			);
			assert.equal(rowsAfterSlots.length, 1);
			assert.equal(rowsAfterSlots[0]?.availableSlotsCount, slotsJson.totalAvailableSlots);

			// HTTP GET /pricelist.xml MUST also update sync status outside READ ONLY tx
			const prevSyncedAt = rowsAfterSlots[0]?.lastSyncedAt?.getTime() ?? 0;
			await new Promise((r) => setTimeout(r, 10));
			const xmlRes = await app.inject({
				method: "GET",
				url: `/api/integrations/prodoctorov/${SOLO_EXT_ID}/pricelist.xml`,
			});
			assert.equal(xmlRes.statusCode, 200, xmlRes.body);
			assert.ok(xmlRes.body.includes("Консультация терапевта B493"));

			const rowsAfterXml = await withTenantReadCtx(ORG_SOLO, (tx) =>
				tx
					.select()
					.from(prodoctorovSyncExports)
					.where(eq(prodoctorovSyncExports.organizationId, ORG_SOLO)),
			);
			assert.equal(rowsAfterXml.length, 1);
			assert.equal(rowsAfterXml[0]?.priceListSyncStatus, "synced");
			assert.equal(rowsAfterXml[0]?.availableSlotsCount, slotsJson.totalAvailableSlots);
			assert.ok((rowsAfterXml[0]?.lastSyncedAt?.getTime() ?? 0) > prevSyncedAt);
		} finally {
			await withFixtureTenant(ORG_SOLO, async (tx) => {
				await tx
					.delete(prodoctorovSyncExports)
					.where(eq(prodoctorovSyncExports.organizationId, ORG_SOLO));
				await tx
					.delete(serviceCatalogItems)
					.where(eq(serviceCatalogItems.organizationId, ORG_SOLO));
			});
		}
	});
});
