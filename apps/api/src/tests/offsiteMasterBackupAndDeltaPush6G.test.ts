/**
 * offsiteMasterBackupAndDeltaPush6G.test.ts — 6G Mutation & Security Test Suite (08V §6)
 *
 * Verifies end-to-end Master-PC (`solo_local` / `server_host`) -> Offsite Cloud Vault
 * encrypted backup & incremental `sync_change_log` delta push on live PG18 (`FORCE RLS`):
 *  1. Zero-plaintext PHI over network & relay: AES-256-GCM (`DENTEDL1` + `DENTETB2`),
 *     fail-closed without valid `CLINIC_ENCRYPTION_KEY`, Cloud-Relay rejects plaintext uploads.
 *  2. Atomic watermark (`offsite_cloud_backup:<nodeId>`): moves ONLY after confirmed upload;
 *     on network/S3 503 failure, watermark stays put and `syncWatermarkMaintenanceService`
 *     NEVER prunes unsent deltas; idempotent retry succeeds and advances watermark.
 *  3. Full Disaster Recovery round-trip: `backup -> wipe local key -> restore with BIP-39
 *     recovery mnemonic -> byte-for-byte match + GCM AuthTag` + tampered AuthTag / wrong key reject.
 *  4. Anti-Ransomware Shrink Guard: >50% snapshot size drop flags `shrinkAnomalyDetected: true`
 *     and preserves all prior healthy GFS backups (`skipRotation: true`).
 *  5. RBAC & BOLA isolation: `doctor` / `registrar` get 403, missing UUID `Idempotency-Key` gets 400,
 *     cross-tenant Clinic B cannot see or upload Clinic A deltas under `FORCE RLS` (`NOSUPERUSER NOBYPASSRLS`).
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withSuperuserBypass, withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	organizations,
	patients,
	syncChangeLog,
	syncDeviceWatermarks,
	users,
} from "../db/schema.js";
import { registerBackupRoutes } from "../routes/settings/backupRoutes.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { invalidateStaffSessionCache } from "../security/unifiedAuthPerimeter.js";
import { upsertClinicSecret } from "../services/settings/clinicSecretVaultService.js";
import { clinicSettingsV2 } from "../db/schema/settingsV2.js";
import {
	buildOffsiteWatermarkClientId,
	decryptOffsiteDeltaContainer,
	deriveDeterministicBackupMnemonic,
	pushOffsiteEncryptedSnapshot,
	pushOffsiteSyncDelta,
	resolveOffsiteBackupTarget,
} from "../services/backup/offsiteDeltaPushService.js";
import {
	LocalMockS3Adapter,
	resolveS3StorageForTenant,
	restoreCloudBackup,
	type IS3StorageAdapter,
} from "../services/cloudBackupEngine.js";
import { pruneTenantSyncLogsInTx } from "../services/sync/syncWatermarkMaintenanceService.js";
import { createCloudRelayServer, type CloudRelayServer } from "../../../cloud-relay/src/server.js";
import { withTxLocalRlsTesterRole } from "./support/rlsTesterRole.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NS = "offsiteMasterBackupAndDeltaPush6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const OWNER_A = fixtureUuid(NS, 11);
const DOCTOR_A = fixtureUuid(NS, 12);
const REGISTRAR_A = fixtureUuid(NS, 13);
const OWNER_B = fixtureUuid(NS, 14);
const PATIENT_A_1 = fixtureUuid(NS, 21);
const PATIENT_A_2 = fixtureUuid(NS, 22);
const PATIENT_B_1 = fixtureUuid(NS, 23);

const TEST_ENCRYPTION_KEY = "offsite-6g-master-clinic-key-32b-secret-01";
const TEST_RELAY_TOKEN = "relay-edge-shared-token-6g-0123456789";
const TEST_OFFSITE_VAULT_TOKEN = "relay-offsite-dedicated-token-6g-9876543210";
const SECRET_PATIENT_NAME = "Секретный Пациент Иванов-Оффсайт";
const SECRET_PATIENT_PHONE = "+79998887766";

describe("08V §6 Master-PC Offsite Backup & Incremental Delta Push (Live PG18 + Cloud-Relay)", () => {
	let app: FastifyInstance;
	let relayServer: CloudRelayServer | null = null;
	let relayBaseUrl = "";
	let tmpRoot = "";
	let s3Dir = "";
	let relayVaultDir = "";
	let backupDir = "";
	let storage: LocalMockS3Adapter;

	let ownerAToken = "";
	let doctorAToken = "";
	let registrarAToken = "";
	let ownerBToken = "";

	let prevEncryptionKey: string | undefined;
	let prevKeysJson: string | undefined;
	let prevClinicKeys: string | undefined;

	before(async () => {
		prevEncryptionKey = process.env.CLINIC_ENCRYPTION_KEY;
		prevKeysJson = process.env.DENTE_ENCRYPTION_KEYS_JSON;
		prevClinicKeys = process.env.CLINIC_ENCRYPTION_KEYS;
		delete process.env.DENTE_ENCRYPTION_KEYS_JSON;
		delete process.env.CLINIC_ENCRYPTION_KEYS;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;

		tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-offsite-6g-"));
		s3Dir = path.join(tmpRoot, "s3-vault");
		relayVaultDir = path.join(tmpRoot, "relay-vault");
		backupDir = path.join(tmpRoot, "local-backups");
		storage = new LocalMockS3Adapter(s3Dir);

		relayServer = createCloudRelayServer({
			host: "127.0.0.1",
			port: 0,
			authToken: TEST_RELAY_TOKEN,
			controlPlaneEnabled: false,
			silentLogs: true,
			offsiteVault: {
				storageDir: relayVaultDir,
				authToken: TEST_OFFSITE_VAULT_TOKEN,
			},
		});
		const relayAddr = await relayServer.start();
		relayBaseUrl = `http://${relayAddr.host}:${relayAddr.port}`;

		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_A, name: "Клиника Мастер А", ogrn: "1237700112233" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{ id: OWNER_A, organizationId: ORG_A, fullName: "Владелец А", role: "owner" },
					{ id: DOCTOR_A, organizationId: ORG_A, fullName: "Врач А", role: "doctor" },
					{ id: REGISTRAR_A, organizationId: ORG_A, fullName: "Регистратор А", role: "registrar" },
				])
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values([
					{
						id: PATIENT_A_1,
						organizationId: ORG_A,
						fullName: SECRET_PATIENT_NAME,
						phone: SECRET_PATIENT_PHONE,
						status: "active",
					},
					{
						id: PATIENT_A_2,
						organizationId: ORG_A,
						fullName: "Второй Пациент Оффсайт",
						phone: "+79991112233",
						status: "active",
					},
				])
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_B, name: "Клиника Б Изолированная", ogrn: "1237700998877" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([{ id: OWNER_B, organizationId: ORG_B, fullName: "Владелец Б", role: "owner" }])
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values([
					{
						id: PATIENT_B_1,
						organizationId: ORG_B,
						fullName: "Пациент Клиники Б",
						phone: "+79990009988",
						status: "active",
					},
				])
				.onConflictDoNothing();
		});

		invalidateStaffSessionCache();

		ownerAToken = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: OWNER_A, fullName: "Владелец А", role: "owner", canSignMedicalRecords: true },
			})
		).staffToken;
		doctorAToken = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: DOCTOR_A, fullName: "Врач А", role: "doctor", canSignMedicalRecords: true },
			})
		).staffToken;
		registrarAToken = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: REGISTRAR_A, fullName: "Регистратор А", role: "registrar", canSignMedicalRecords: false },
			})
		).staffToken;
		ownerBToken = (
			await issueStaffSession({
				organizationId: ORG_B,
				user: { id: OWNER_B, fullName: "Владелец Б", role: "owner", canSignMedicalRecords: true },
			})
		).staffToken;

		app = createTenantTestApp();
		registerBackupRoutes(app, {
			offsiteStorage: storage,
			backupDir,
		});
		await app.ready();
	});

	after(async () => {
		if (app) await app.close();
		if (relayServer) await relayServer.stop();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		if (prevEncryptionKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
		else process.env.CLINIC_ENCRYPTION_KEY = prevEncryptionKey;
		if (prevKeysJson === undefined) delete process.env.DENTE_ENCRYPTION_KEYS_JSON;
		else process.env.DENTE_ENCRYPTION_KEYS_JSON = prevKeysJson;
		if (prevClinicKeys === undefined) delete process.env.CLINIC_ENCRYPTION_KEYS;
		else process.env.CLINIC_ENCRYPTION_KEYS = prevClinicKeys;
		if (tmpRoot && fs.existsSync(tmpRoot)) {
			fs.rmSync(tmpRoot, { recursive: true, force: true });
		}
	});

	test("1. AES-256-GCM delta push leaves 0 plaintext PHI on wire/S3, advances watermark strictly after upload, and preserves unsent deltas across failure + pruning", async () => {
		const nodeId = "master-pc-01";
		const expectedClientId = buildOffsiteWatermarkClientId(nodeId);
		assert.equal(expectedClientId, "offsite_cloud_backup:master-pc-01");

		// Seed aged sync_change_log rows (20 days old so TTL pruning would delete them if watermark moved!)
		const oldDate = new Date(Date.now() - 20 * 86_400_000);
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.update(syncChangeLog)
				.set({ changedAt: oldDate })
				.where(eq(syncChangeLog.organizationId, ORG_A));
			// Ensure an initial offsite watermark exists at seq 0 before first failure
			await tx
				.insert(syncDeviceWatermarks)
				.values({
					organizationId: ORG_A,
					clientId: expectedClientId,
					lastSyncedSeqId: 0n,
					lastPullAt: oldDate,
				})
				.onConflictDoNothing();
		});

		// NEGATIVE TEST: S3 / network failure (503) MUST NOT advance watermark and pruning MUST NOT delete rows!
		const failingStorage: IS3StorageAdapter = {
			async upload() {
				throw new Error("S3 upload failed HTTP 503 Service Unavailable (fetch failed)");
			},
			download: () => storage.download(""),
			downloadBuffer: () => storage.downloadBuffer(""),
			list: () => storage.list(""),
			delete: () => storage.delete(""),
			exists: () => storage.exists(""),
		};

		const failedPush = await pushOffsiteSyncDelta({
			organizationId: ORG_A,
			nodeId,
			storage: failingStorage,
		});
		assert.equal(failedPush.status, "deferred_offline");
		assert.equal(failedPush.uploadedBatches, 0);
		assert.equal(failedPush.watermarkBefore, "0");
		assert.equal(failedPush.watermarkAfter, "0");

		// Run syncWatermarkMaintenanceService with 7-day TTL: protected offsite watermark at seq 0 must save ALL rows!
		const pruneWhileOffline = await withTenantWriteCtx(ORG_A, (tx) =>
			pruneTenantSyncLogsInTx(tx, ORG_A, {
				changeLogTtlDays: 7,
				staleDeviceOfflineDays: 10,
				offsiteMaxRetentionDays: 365,
			}),
		);
		assert.equal(pruneWhileOffline.deletedChangeLogCount, 0);
		assert.ok(pruneWhileOffline.protectedOffsiteClientIds.includes(expectedClientId));

		// POSITIVE TEST: Real encrypted upload to S3 Vault succeeds and advances watermark atomically
		const okPush = await pushOffsiteSyncDelta({
			organizationId: ORG_A,
			nodeId,
			storage,
			batchSize: 250,
		});
		assert.equal(okPush.status, "synced");
		assert.equal(okPush.transport, "s3_vault");
		assert.ok(okPush.uploadedBatches >= 1);
		assert.ok(okPush.uploadedRows >= 2);
		assert.ok(BigInt(okPush.watermarkAfter) > 0n);

		const firstBatch = okPush.batches[0];
		assert.ok(firstBatch);
		const uploadedBlob = await storage.downloadBuffer(firstBatch.objectKey);

		// ZERO-PLAINTEXT PHI CHECK: raw encrypted blob MUST NOT contain patient name or phone!
		const rawUtf8 = uploadedBlob.toString("utf8");
		assert.equal(rawUtf8.includes(SECRET_PATIENT_NAME), false, "Encrypted delta must never expose patient name");
		assert.equal(rawUtf8.includes(SECRET_PATIENT_PHONE), false, "Encrypted delta must never expose patient phone");
		assert.equal(uploadedBlob.subarray(0, 8).toString("ascii"), "DENTEDL1");

		// Round-trip decryption verifies GCM AuthTag & payload contents
		const decrypted = decryptOffsiteDeltaContainer(uploadedBlob);
		assert.equal(decrypted.header.organizationId, ORG_A);
		assert.equal(decrypted.header.nodeId, nodeId);
		assert.equal(decrypted.payload.format, "DENTE_OFFSITE_DELTA_V1");
		assert.ok(decrypted.payload.changes.length >= 2);
		assert.ok(JSON.stringify(decrypted.payload.entities).includes(SECRET_PATIENT_NAME));

		// Negative tamper check: flipping 1 byte of ciphertext MUST fail GCM AuthTag verification
		const tampered = Buffer.from(uploadedBlob);
		tampered[tampered.length - 20] = (tampered[tampered.length - 20] ?? 0) ^ 0xff;
		assert.throws(() => decryptOffsiteDeltaContainer(tampered));

		// Verify DB watermark really advanced in PG18
		const dbWatermark = await withTenantReadCtx(ORG_A, async (tx) => {
			const [row] = await tx
				.select({ lastSyncedSeqId: syncDeviceWatermarks.lastSyncedSeqId })
				.from(syncDeviceWatermarks)
				.where(
					and(
						eq(syncDeviceWatermarks.organizationId, ORG_A),
						eq(syncDeviceWatermarks.clientId, expectedClientId),
					),
				)
				.limit(1);
			return row?.lastSyncedSeqId ?? 0n;
		});
		assert.equal(dbWatermark.toString(), okPush.watermarkAfter);

		// Second push immediately after is a clean no-op (`up_to_date`)
		const secondPush = await pushOffsiteSyncDelta({
			organizationId: ORG_A,
			nodeId,
			storage,
		});
		assert.equal(secondPush.status, "up_to_date");
		assert.equal(secondPush.uploadedBatches, 0);
	});

	test("2. Cloud-Relay /api/offsite-vault/ingest accepts encrypted delta & snapshot with SHA-256 verification and rejects plaintext / bad auth", async () => {
		const nodeId = "master-relay-02";

		// Negative: Relay rejects plaintext JSON upload (0 raw PHI on relay!)
		const plaintextBody = Buffer.from(JSON.stringify({ patient: SECRET_PATIENT_NAME }), "utf8");
		const plainSha = crypto.createHash("sha256").update(plaintextBody).digest("hex");
		const plainRes = await fetch(`${relayBaseUrl}/api/offsite-vault/ingest`, {
			method: "POST",
			headers: {
				authorization: `Bearer ${TEST_OFFSITE_VAULT_TOKEN}`,
				"x-dente-clinic-id": ORG_A,
				"x-dente-node-id": nodeId,
				"x-dente-artifact-kind": "delta",
				"x-dente-payload-sha256": plainSha,
				"idempotency-key": crypto.randomUUID(),
			},
			body: plaintextBody,
		});
		assert.equal(plainRes.status, 400);
		const plainJson: unknown = await plainRes.json();
		assert.equal(
			typeof plainJson === "object" && plainJson !== null && Reflect.get(plainJson, "error"),
			"PLAINTEXT_PAYLOAD_REJECTED",
		);

		// Negative: Shared CLOUD_RELAY_TOKEN MUST be rejected (401) on offsite-vault ingest
		const sharedTokenRes = await fetch(`${relayBaseUrl}/api/offsite-vault/ingest`, {
			method: "POST",
			headers: {
				authorization: `Bearer ${TEST_RELAY_TOKEN}`,
				"x-dente-clinic-id": ORG_A,
				"x-dente-artifact-kind": "delta",
				"x-dente-payload-sha256": plainSha,
				"idempotency-key": crypto.randomUUID(),
			},
			body: plaintextBody,
		});
		assert.equal(sharedTokenRes.status, 401);

		// Negative: Wrong bearer token gets 401
		const unauthRes = await fetch(`${relayBaseUrl}/api/offsite-vault/ingest`, {
			method: "POST",
			headers: {
				authorization: "Bearer wrong-token-0000000000",
				"x-dente-clinic-id": ORG_A,
				"x-dente-artifact-kind": "delta",
				"x-dente-payload-sha256": plainSha,
				"idempotency-key": crypto.randomUUID(),
			},
			body: plaintextBody,
		});
		assert.equal(unauthRes.status, 401);

		// Positive: Real encrypted delta push through Cloud-Relay HTTP ingest
		const relayDelta = await pushOffsiteSyncDelta({
			organizationId: ORG_A,
			nodeId,
			offsiteBackupUrl: relayBaseUrl,
			offsiteAuthToken: TEST_OFFSITE_VAULT_TOKEN,
		});
		assert.equal(relayDelta.status, "synced");
		assert.equal(relayDelta.transport, "cloud_relay_http");
		assert.ok(relayDelta.uploadedBatches >= 1);

		// Positive: Real encrypted DENTETB2 snapshot streamed through Cloud-Relay HTTP ingest
		const relaySnap = await pushOffsiteEncryptedSnapshot({
			organizationId: ORG_A,
			nodeId,
			offsiteBackupUrl: relayBaseUrl,
			offsiteAuthToken: TEST_OFFSITE_VAULT_TOKEN,
			backupDir,
		});
		assert.equal(relaySnap.status, "uploaded");
		assert.equal(relaySnap.transport, "cloud_relay_http");
		assert.ok(relaySnap.remoteKey);
		const storedSnapBytes = await fsp.readFile(path.join(relayVaultDir, relaySnap.remoteKey));
		assert.equal(storedSnapBytes.subarray(0, 8).toString("ascii"), "DENTETB2");
		assert.equal(storedSnapBytes.indexOf(Buffer.from(SECRET_PATIENT_NAME, "utf8")), -1);
	});

	test("3. Disaster Recovery (Master PC destroyed): backup -> wipe local key -> restore with BIP-39 recovery key + Anti-Ransomware shrink guard", async () => {
		const drStorage = new LocalMockS3Adapter(path.join(tmpRoot, "s3-dr"));
		const keyBytes = crypto.createHash("sha256").update(Buffer.from(TEST_ENCRYPTION_KEY, "utf8")).digest();
		const recoveryMnemonic = deriveDeterministicBackupMnemonic(keyBytes, ORG_A);

		const snapRes = await pushOffsiteEncryptedSnapshot({
			organizationId: ORG_A,
			nodeId: "master-dr",
			backupType: "daily",
			storage: drStorage,
			backupDir,
		});
		assert.equal(snapRes.status, "uploaded");
		assert.ok(snapRes.remoteKey);
		assert.ok(snapRes.sha256);

		// Simulate total Master PC loss: wipe CLINIC_ENCRYPTION_KEY from env, restore strictly via exported BIP-39 recovery mnemonic
		const savedEnvKey = process.env.CLINIC_ENCRYPTION_KEY;
		delete process.env.CLINIC_ENCRYPTION_KEY;
		try {
			const restored = await restoreCloudBackup({
				mnemonic: recoveryMnemonic,
				orgId: ORG_A,
				ogrn: "1237700112233",
				key: snapRes.remoteKey,
				storage: drStorage,
			});
			assert.equal(restored.plaintext.subarray(0, 8).toString("ascii"), "DENTETB2");
			const restoredSha = crypto.createHash("sha256").update(restored.plaintext).digest("hex");
			assert.equal(restoredSha, snapRes.sha256, "Restored DENTETB2 must match original SHA-256 byte-for-byte");

			// Fail-closed: wrong recovery mnemonic or missing local key MUST reject
			await assert.rejects(() =>
				restoreCloudBackup({
					mnemonic: deriveDeterministicBackupMnemonic(crypto.randomBytes(32), ORG_A),
					orgId: ORG_A,
					ogrn: "1237700112233",
					key: snapRes.remoteKey,
					storage: drStorage,
				}),
			);

			const failClosedPush = await pushOffsiteSyncDelta({
				organizationId: ORG_A,
				nodeId: "master-no-key",
				storage: drStorage,
			});
			assert.equal(failClosedPush.status, "encryption_key_missing");
		} finally {
			process.env.CLINIC_ENCRYPTION_KEY = savedEnvKey;
		}

		// Anti-Ransomware Shrink Guard: pre-populate 8 large healthy backups (250 KB each),
		// then push tiny snapshot -> must flag shrinkAnomalyDetected=true and delete 0 prior backups!
		const shrinkStorage = new LocalMockS3Adapter(path.join(tmpRoot, "s3-shrink"));
		const bigHealthyPayload = crypto.randomBytes(250_000);
		for (let i = 0; i < 8; i += 1) {
			await shrinkStorage.upload(
				`backups/${ORG_A}/daily/dente_daily_${1700000000000 + i}_healthy${i}.dente.enc`,
				bigHealthyPayload,
			);
		}
		const shrinkPush = await pushOffsiteEncryptedSnapshot({
			organizationId: ORG_A,
			nodeId: "master-shrink-guard",
			backupType: "daily",
			storage: shrinkStorage,
			backupDir,
		});
		assert.equal(shrinkPush.status, "uploaded");
		assert.equal(shrinkPush.shrinkAnomalyDetected, true);
		assert.deepEqual(shrinkPush.rotatedDeleted, []);
		const remaining = await shrinkStorage.list(`backups/${ORG_A}/`);
		assert.equal(remaining.length, 9, "All 8 healthy prior snapshots must be preserved on shrink anomaly");
	});

	test("4. HTTP POST /api/settings/backup/offsite-push enforces RBAC (403 doctor/registrar), UUID Idempotency-Key (400), and FORCE RLS tenant isolation", async () => {
		const idempKey = crypto.randomUUID();

		// Doctor -> 403 Forbidden
		const docRes = await app.inject({
			method: "POST",
			url: "/api/settings/backup/offsite-push",
			headers: {
				authorization: `Bearer ${doctorAToken}`,
				"idempotency-key": idempKey,
			},
			payload: { mode: "delta", nodeId: "doc-attempt" },
		});
		assert.equal(docRes.statusCode, 403);

		// Registrar -> 403 Forbidden
		const regRes = await app.inject({
			method: "POST",
			url: "/api/settings/backup/offsite-push",
			headers: {
				authorization: `Bearer ${registrarAToken}`,
				"idempotency-key": idempKey,
			},
			payload: { mode: "delta", nodeId: "reg-attempt" },
		});
		assert.equal(regRes.statusCode, 403);

		// Owner without Idempotency-Key -> 400 Bad Request
		const noIdempRes = await app.inject({
			method: "POST",
			url: "/api/settings/backup/offsite-push",
			headers: {
				authorization: `Bearer ${ownerAToken}`,
			},
			payload: { mode: "delta", nodeId: "owner-no-idemp" },
		});
		assert.equal(noIdempRes.statusCode, 400);

		// Owner with extra unknown field (.strict() Zod) -> 400 Bad Request
		const strictRes = await app.inject({
			method: "POST",
			url: "/api/settings/backup/offsite-push",
			headers: {
				authorization: `Bearer ${ownerAToken}`,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { mode: "delta", organizationId: ORG_B },
		});
		assert.equal(strictRes.statusCode, 400);

		// Owner A happy path -> 200 OK
		const okRes = await app.inject({
			method: "POST",
			url: "/api/settings/backup/offsite-push",
			headers: {
				authorization: `Bearer ${ownerAToken}`,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { mode: "both", nodeId: "http-master-a", backupType: "daily" },
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		const okJson = okRes.json();
		assert.equal(okJson.success, true);
		assert.equal(okJson.status, "ok");
		assert.equal(okJson.snapshot?.status, "uploaded");

		// Owner B pushes only ORG_B data (strict tenant isolation — 0 ORG_A rows!)
		const orgBRes = await app.inject({
			method: "POST",
			url: "/api/settings/backup/offsite-push",
			headers: {
				authorization: `Bearer ${ownerBToken}`,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { mode: "delta", nodeId: "http-master-b" },
		});
		assert.equal(orgBRes.statusCode, 200, orgBRes.body);
		const orgBJson = orgBRes.json();
		assert.equal(orgBJson.delta?.status, "synced");
		const orgBBatchKey: string | undefined = orgBJson.delta?.batches?.[0]?.objectKey;
		assert.ok(orgBBatchKey && orgBBatchKey.includes(ORG_B));
		const orgBDecrypted = decryptOffsiteDeltaContainer(await storage.downloadBuffer(orgBBatchKey));
		assert.equal(orgBDecrypted.header.organizationId, ORG_B);
		assert.equal(JSON.stringify(orgBDecrypted.payload).includes(SECRET_PATIENT_NAME), false);

		// FORCE RLS verification under tx-local NOSUPERUSER NOBYPASSRLS role on sync_device_watermarks
		const ownWatermarks = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: ["sync_device_watermarks"] },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				return tx
					.select({ id: syncDeviceWatermarks.id })
					.from(syncDeviceWatermarks)
					.where(eq(syncDeviceWatermarks.organizationId, ORG_A));
			},
		);
		assert.ok(ownWatermarks.length >= 1, "Clinic A must see its own offsite watermarks under FORCE RLS");

		const unscopedWatermarks = await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: ["sync_device_watermarks"] },
			async (tx) =>
				tx
					.select({ id: syncDeviceWatermarks.id })
					.from(syncDeviceWatermarks)
					.where(eq(syncDeviceWatermarks.organizationId, ORG_A)),
		);
		assert.equal(unscopedWatermarks.length, 0, "Empty tenant context must see 0 offsite watermarks under FORCE RLS");

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["sync_device_watermarks"] },
			async (tx) => {
				const leakedWatermarks = await tx
					.select({ id: syncDeviceWatermarks.id })
					.from(syncDeviceWatermarks)
					.where(eq(syncDeviceWatermarks.organizationId, ORG_A));
				assert.equal(leakedWatermarks.length, 0, "Clinic B must see 0 offsite watermarks of Clinic A under FORCE RLS");
			},
		);
	});

	test("5. Vault S3 split-brain fix: resolves tenant data.backup.s3_access_key + s3_secret_key and reports honest reason for yandex_disk", async () => {
		const yandexTarget = resolveOffsiteBackupTarget({
			env: {},
			vaultState: {
				cloudTarget: "yandex_disk",
				s3EndpointUrl: "",
				s3Bucket: "",
				s3AccessKey: "oauth-token-only",
				s3SecretKey: "",
			},
		});
		assert.equal(yandexTarget.kind, "not_configured");
		assert.ok(yandexTarget.reasonRu?.includes("Яндекс Диск"));

		const incompleteS3 = resolveOffsiteBackupTarget({
			env: {},
			vaultState: {
				cloudTarget: "s3_ru",
				s3EndpointUrl: "https://storage.yandexcloud.net",
				s3Bucket: "",
				s3AccessKey: "YCAJE-TEST-KEY",
				s3SecretKey: "",
			},
		});
		assert.equal(incompleteS3.kind, "not_configured");
		assert.ok(incompleteS3.reasonRu?.includes("секретный ключ S3"));

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.insert(clinicSettingsV2)
				.values([
					{
						organizationId: ORG_A,
						scopeType: "org",
						scopeId: ORG_A,
						settingKey: "data.backup.cloud_target",
						valueJson: "s3_ru",
					},
					{
						organizationId: ORG_A,
						scopeType: "org",
						scopeId: ORG_A,
						settingKey: "data.backup.s3_endpoint_url",
						valueJson: "https://storage.yandexcloud.net",
					},
				])
				.onConflictDoNothing();
			await upsertClinicSecret({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				secretKey: "data.backup.s3_access_key",
				providerGroup: "backup",
				plaintextValue: "YCAJE_VAULT_ACCESS_KEY",
				actorUserId: OWNER_A,
				tx,
			});
			await upsertClinicSecret({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				secretKey: "data.backup.s3_secret_key",
				providerGroup: "backup",
				plaintextValue: "YCN_VAULT_SECRET_KEY",
				actorUserId: OWNER_A,
				tx,
			});
		});

		const envOnlyEmpty = { ...process.env };
		delete envOnlyEmpty.S3_ENDPOINT;
		delete envOnlyEmpty.SELECTEL_S3_ENDPOINT;
		delete envOnlyEmpty.S3_BUCKET;
		delete envOnlyEmpty.DENTE_CLOUD_BACKUP_BUCKET;
		delete envOnlyEmpty.S3_ACCESS_KEY_ID;
		delete envOnlyEmpty.AWS_ACCESS_KEY_ID;
		delete envOnlyEmpty.S3_SECRET_ACCESS_KEY;
		delete envOnlyEmpty.AWS_SECRET_ACCESS_KEY;
		delete envOnlyEmpty.DENTE_OFFSITE_BACKUP_URL;

		const missingBucketRes = await pushOffsiteSyncDelta({
			organizationId: ORG_A,
			nodeId: "vault-s3-check",
			env: envOnlyEmpty,
		});
		assert.equal(missingBucketRes.status, "not_configured");
		assert.ok(missingBucketRes.error?.includes("S3_BUCKET"));

		const completeTarget = await pushOffsiteSyncDelta({
			organizationId: ORG_A,
			nodeId: "vault-s3-check-2",
			env: {
				...envOnlyEmpty,
				S3_BUCKET: "dente-test-bucket",
			},
			s3Config: {
				endpoint: "http://127.0.0.1:1",
				requestTimeoutMs: 1000,
			},
		});
		assert.equal(completeTarget.transport, "s3_vault");
		assert.equal(completeTarget.status, "deferred_offline");

		// Invalid S3 bucket names MUST fail closed (no broken SigV4 host or path traversal)
		for (const badBucket of ["../evil", "UPPER-BUCKET", "ab", "192.168.1.1"]) {
			const badTarget = resolveOffsiteBackupTarget({
				env: {},
				vaultState: {
					cloudTarget: "s3_ru",
					s3EndpointUrl: "https://storage.yandexcloud.net",
					s3Bucket: badBucket,
					s3AccessKey: "YCAJE-TEST-KEY",
					s3SecretKey: "YCN-TEST-SECRET",
				},
			});
			assert.equal(badTarget.kind, "not_configured", `Expected invalid bucket rejected: ${badBucket}`);
			assert.ok(badTarget.reasonRu?.includes("Некорректное имя бакета"));
		}

		// DB setting data.backup.s3_bucket resolves even when S3_BUCKET env is empty
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.insert(clinicSettingsV2)
				.values({
					organizationId: ORG_A,
					scopeType: "org",
					scopeId: ORG_A,
					settingKey: "data.backup.s3_bucket",
					valueJson: "dente-db-bucket-2026",
				})
				.onConflictDoNothing();
		});
		const dbBucketTarget = await pushOffsiteSyncDelta({
			organizationId: ORG_A,
			nodeId: "vault-s3-db-bucket",
			env: envOnlyEmpty,
			s3Config: {
				endpoint: "http://127.0.0.1:1",
				requestTimeoutMs: 1000,
			},
		});
		assert.equal(dbBucketTarget.transport, "s3_vault");
		assert.equal(dbBucketTarget.status, "deferred_offline");

		// Direct resolveS3StorageForTenant rejects invalid bucket override fail-closed
		await assert.rejects(() =>
			resolveS3StorageForTenant(ORG_A, {
				env: envOnlyEmpty,
				config: { bucket: "../evil-bucket" },
			}),
		);

		// BOLA tenant isolation: ORG_B MUST NOT read ORG_A's data.backup.s3_bucket
		const orgBTarget = await pushOffsiteSyncDelta({
			organizationId: ORG_B,
			nodeId: "vault-s3-bola-check",
			env: envOnlyEmpty,
		});
		assert.equal(orgBTarget.status, "not_configured");
		assert.equal(orgBTarget.transport, "none");
		assert.equal(orgBTarget.error, undefined);
	});
});
