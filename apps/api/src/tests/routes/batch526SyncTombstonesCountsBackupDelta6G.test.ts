import assert from "node:assert/strict";
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { eq, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { computePayloadHash, generateUuidV7 } from "@dental/shared";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	organizations,
	patients,
	syncChangeLog,
	syncEntityVectors,
	syncIdempotencyRecords,
	syncTombstones,
	systemBackgroundJobs,
	users,
} from "../../db/schema/index.js";
import {
	clearMediaManifestIndexCacheForTest,
	registerBackupSnapshotRoutes,
} from "../../routes/backupSnapshotRoutes.js";
import { registerLanMeshSyncRoutes } from "../../routes/lanNetworkModules/lanMeshSyncRoutes.js";
import { registerSyncRoutes } from "../../routes/sync/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { getLanMeshService, resetLanMeshServiceForTest } from "../../services/lanMeshService.js";
import {
	SYNC_QUEUE_NAME,
	SyncQueueManager,
} from "../../services/sync/syncGateway/syncQueueManager.js";
import { SyncStreamTransport } from "../../services/sync/syncGateway/syncStreamTransport.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = `batch526-${process.pid}-${Date.now()}`;
const ORG_SYNC = fixtureUuid(NS, 1);
const ORG_BACKUP = fixtureUuid(NS, 2);
const OWNER_SYNC = fixtureUuid(NS, 11);
const OWNER_BACKUP = fixtureUuid(NS, 12);
const STANDBY_TOKEN = "batch526-standby-pull-token-0123456789";
const TEST_ENCRYPTION_KEY = "batch526-backup-enc-key-32bytes!";

describe("Batch526 — Audit36-RO Sync Tombstones, LIKE Guard, DLQ Counts, Delta Rebuild & Mesh Clock (PG18)", () => {
	let app: FastifyInstance;
	let clinicTokenSync = "";
	let ownerStaffTokenSync = "";
	let tempDir = "";
	let uploadsDir = "";
	const savedEnv: Record<string, string | undefined> = {};
	const { privateKey } = crypto.generateKeyPairSync("ed25519");

	before(async () => {
		for (const k of [
			"CLINIC_ENCRYPTION_KEY",
			"DENTE_BACKUP_DIR",
			"DENTE_WARM_STANDBY_PULL_TOKEN",
			"DENTE_WARM_STANDBY_ORGANIZATION_ID",
			"DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM",
		]) {
			savedEnv[k] = process.env[k];
		}

		tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-b526-api-"));
		uploadsDir = path.join(tempDir, "uploads");
		await fsp.mkdir(path.join(uploadsDir, ORG_BACKUP), { recursive: true });
		await fsp.mkdir(path.join(tempDir, "backups"), { recursive: true });

		// Create 3 files with distinct mtimeMs so limit=1 forces multi-page delta pagination
		const baseTimeMs = Date.UTC(2026, 11, 20, 10, 0, 0);
		for (let i = 0; i < 3; i += 1) {
			const filePath = path.join(uploadsDir, ORG_BACKUP, `img-${i}.bin`);
			await fsp.writeFile(filePath, crypto.randomBytes(256 + i));
			const ts = new Date(baseTimeMs + i * 5000);
			await fsp.utimes(filePath, ts, ts);
		}

		process.env.CLINIC_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
		process.env.DENTE_BACKUP_DIR = path.join(tempDir, "backups");
		process.env.DENTE_WARM_STANDBY_PULL_TOKEN = STANDBY_TOKEN;
		process.env.DENTE_WARM_STANDBY_ORGANIZATION_ID = ORG_BACKUP;
		process.env.DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM = privateKey
			.export({ type: "pkcs8", format: "pem" })
			.toString();

		clearMediaManifestIndexCacheForTest();
		resetLanMeshServiceForTest();
		await purgeFixtureOrganizations([ORG_SYNC, ORG_BACKUP]);

		await withFixtureTenant(ORG_SYNC, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SYNC,
				name: "Batch526 Sync Org",
				loginId: `b526-sync-${Date.now()}`,
			});
			await tx.insert(users).values({
				id: OWNER_SYNC,
				organizationId: ORG_SYNC,
				fullName: "Владелец Синк",
				role: "owner",
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_BACKUP, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_BACKUP,
				name: "Batch526 Backup Org",
				loginId: `b526-bkp-${Date.now()}`,
			});
			await tx.insert(users).values({
				id: OWNER_BACKUP,
				organizationId: ORG_BACKUP,
				fullName: "Владелец Бэкап",
				role: "owner",
				isActive: true,
			});
		});

		clinicTokenSync = signToken(
			{ organizationId: ORG_SYNC, role: "clinic", pairedDevice: "B526" },
			authTokenSecret(),
			3600,
		);
		ownerStaffTokenSync = (
			await issueStaffSession({
				organizationId: ORG_SYNC,
				user: { id: OWNER_SYNC, fullName: "Владелец Синк", role: "owner" },
			})
		).staffToken;

		app = Fastify({ logger: false });
		await registerSyncRoutes(app);
		registerLanMeshSyncRoutes(app);
		registerBackupSnapshotRoutes(app, { mediaVaultDirs: { uploadsDir } });
		await app.ready();
	});

	after(async () => {
		await app.close();
		invalidateStaffSessionCache(OWNER_SYNC, ORG_SYNC);
		resetLanMeshServiceForTest();
		clearMediaManifestIndexCacheForTest();
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
		await purgeFixtureOrganizations([ORG_SYNC, ORG_BACKUP]);
		await fsp.rm(tempDir, { recursive: true, force: true });
	});

	it("1. pullChanges never silently drops tombstones when > limit exist in a window", async () => {
		const patientIds = [
			fixtureUuid(NS, 101),
			fixtureUuid(NS, 102),
			fixtureUuid(NS, 103),
			fixtureUuid(NS, 104),
			fixtureUuid(NS, 105),
		];
		const anchorPatient = fixtureUuid(NS, 100);
		let baseSeq = 0;

		await withTenantWriteCtx(ORG_SYNC, async (tx) => {
			await tx.insert(patients).values({
				id: anchorPatient,
				organizationId: ORG_SYNC,
				fullName: "Якорь",
				phone: "+79005260000",
			});
			const anchorLog = await SyncQueueManager.recordSyncChangeLog({
				tx,
				organizationId: ORG_SYNC,
				entityKind: "patient",
				entityId: anchorPatient,
				op: "upsert",
			});
			baseSeq = anchorLog.seqId;

			// Insert 5 distinct monotonic tombstones inside (baseSeq, trailingLog.seqId) using
			// a single trailing sync_change_log entry (reproduces dense tombstone windows where
			// > limit tombstones fall strictly inside a single change-log page window).
			const reservedSeqs: number[] = [];
			for (let i = 0; i < patientIds.length; i += 1) {
				const seqRes = await tx.execute<{ seq_val: string }>(
					sql`SELECT nextval(pg_get_serial_sequence('sync_change_log', 'seq_id'))::text AS seq_val`,
				);
				const seqVal = Number(seqRes.rows[0]?.seq_val ?? 0);
				assert.ok(seqVal > baseSeq);
				reservedSeqs.push(seqVal);
				await SyncQueueManager.recordEntityTombstone({
					tx,
					organizationId: ORG_SYNC,
					entityKind: "patient",
					entityId: patientIds[i]!,
					seqId: BigInt(seqVal),
					reason: `b526-delete-${i}`,
				});
			}
			// Insert one trailing upsert after all tombstones so pageLogs spans past all 5 tombstones
			const trailingLog = await SyncQueueManager.recordSyncChangeLog({
				tx,
				organizationId: ORG_SYNC,
				entityKind: "patient",
				entityId: anchorPatient,
				op: "upsert",
			});
			assert.ok(trailingLog.seqId > Math.max(...reservedSeqs));

			// Also insert 2 legacy vectors for the anchor entity
			await tx.insert(syncEntityVectors).values([
				{
					organizationId: ORG_SYNC,
					entityKind: "patient",
					entityId: anchorPatient,
					currentVersion: 1,
					vectorJson: { nodeA: 1 },
				},
				{
					organizationId: ORG_SYNC,
					entityKind: "patient",
					entityId: fixtureUuid(NS, 199),
					currentVersion: 1,
					vectorJson: { nodeB: 2 },
				},
			]);
		});

		// Pull with limit=2 strictly; follow nextCursor until hasMore === false.
		const collectedTombIds = new Set<string>();
		let sinceSeq = baseSeq;
		let guard = 0;
		let lastHasMore = true;

		while (lastHasMore && guard < 15) {
			guard += 1;
			const page = await SyncStreamTransport.pullChanges(ORG_SYNC, undefined, {
				sinceSeq,
				limit: 2,
			});
			for (const tomb of page.tombstones) {
				collectedTombIds.add(String(tomb.entityId));
			}
			lastHasMore = Boolean(page.hasMore);
			if (lastHasMore) {
				assert.ok(
					page.nextSeqId > sinceSeq,
					`cursor must strictly advance (prev=${sinceSeq}, next=${page.nextSeqId})`,
				);
				sinceSeq = page.nextSeqId;
			}
		}

		assert.equal(lastHasMore, false, "pagination must terminate cleanly");
		for (const pid of patientIds) {
			assert.equal(
				collectedTombIds.has(pid),
				true,
				`tombstone for ${pid} MUST NOT be dropped when > limit tombstones exist`,
			);
		}
	});

	it("2. SyncQueueManager.checkIdempotency ignores wildcard LIKE keys (%#x, _#x) and only prefix-matches valid UUIDs", async () => {
		const validUuid = generateUuidV7();
		const targetHash = computePayloadHash({ amountKopecks: 1000 });
		const otherHash = computePayloadHash({ amountKopecks: 9999 });

		await withTenantWriteCtx(ORG_SYNC, async (tx) => {
			await tx.insert(syncIdempotencyRecords).values({
				organizationId: ORG_SYNC,
				idempotencyKey: `${validUuid}#${targetHash}`,
				payloadHash: targetHash,
				entityKind: "payment",
				entityId: generateUuidV7(),
				action: "create",
				responseStatus: 200,
				responseJson: { ok: true },
			});
		});

		await withTenantReadCtx(ORG_SYNC, async (tx) => {
			const wildcardMatch = await SyncQueueManager.checkIdempotency({
				tx,
				organizationId: ORG_SYNC,
				calculatedHash: otherHash,
				nowIso: new Date().toISOString(),
				mutation: {
					mutationId: generateUuidV7(),
					idempotencyKey: `%#${otherHash}`,
					payloadHash: otherHash,
					entityKind: "payment",
					entityId: generateUuidV7(),
					action: "create",
					payload: { amountKopecks: 9999 },
					updatedAt: new Date().toISOString(),
					clientId: "b526-cli",
				},
			});
			assert.equal(wildcardMatch, null, "LIKE wildcard `%#hash` MUST NOT collide with foreign record");

			const underscoreMatch = await SyncQueueManager.checkIdempotency({
				tx,
				organizationId: ORG_SYNC,
				calculatedHash: otherHash,
				nowIso: new Date().toISOString(),
				mutation: {
					mutationId: generateUuidV7(),
					idempotencyKey: `${"_".repeat(validUuid.length)}#${otherHash}`,
					payloadHash: otherHash,
					entityKind: "payment",
					entityId: generateUuidV7(),
					action: "create",
					payload: { amountKopecks: 9999 },
					updatedAt: new Date().toISOString(),
					clientId: "b526-cli",
				},
			});
			assert.equal(underscoreMatch, null, "LIKE wildcard `_...#hash` MUST NOT collide with foreign record");

			const realUuidCollision = await SyncQueueManager.checkIdempotency({
				tx,
				organizationId: ORG_SYNC,
				calculatedHash: otherHash,
				nowIso: new Date().toISOString(),
				mutation: {
					mutationId: generateUuidV7(),
					idempotencyKey: `${validUuid}#${otherHash}`,
					payloadHash: otherHash,
					entityKind: "payment",
					entityId: generateUuidV7(),
					action: "create",
					payload: { amountKopecks: 9999 },
					updatedAt: new Date().toISOString(),
					clientId: "b526-cli",
				},
			});
			assert.equal(realUuidCollision?.status, "rejected", "real UUID prefix with different payload must still reject");
		});
	});

	it("3. GET /api/sync/admin/dlq returns real COUNT(*) totals beyond paginated LIMIT", async () => {
		await withTenantWriteCtx(ORG_SYNC, async (tx) => {
			await tx.insert(syncIdempotencyRecords).values([
				{
					organizationId: ORG_SYNC,
					idempotencyKey: `b526-q-1-${generateUuidV7()}`,
					payloadHash: "1".repeat(64),
					entityKind: "patient",
					entityId: generateUuidV7(),
					action: "quarantined",
					responseStatus: 422,
				},
				{
					organizationId: ORG_SYNC,
					idempotencyKey: `b526-q-2-${generateUuidV7()}`,
					payloadHash: "2".repeat(64),
					entityKind: "patient",
					entityId: generateUuidV7(),
					action: "quarantined",
					responseStatus: 422,
				},
				{
					organizationId: ORG_SYNC,
					idempotencyKey: `b526-q-3-${generateUuidV7()}`,
					payloadHash: "3".repeat(64),
					entityKind: "patient",
					entityId: generateUuidV7(),
					action: "quarantined",
					responseStatus: 422,
				},
			]);
			await tx.insert(systemBackgroundJobs).values([
				{
					organizationId: ORG_SYNC,
					queueName: SYNC_QUEUE_NAME,
					taskName: "sync.b526.dlq",
					status: "dead_letter",
					payload: {},
				},
				{
					organizationId: ORG_SYNC,
					queueName: SYNC_QUEUE_NAME,
					taskName: "sync.b526.dlq",
					status: "dead_letter",
					payload: {},
				},
				{
					organizationId: ORG_SYNC,
					queueName: SYNC_QUEUE_NAME,
					taskName: "sync.b526.dlq",
					status: "dead_letter",
					payload: {},
				},
			]);
		});

		const res = await app.inject({
			method: "GET",
			url: "/api/sync/admin/dlq?limit=1",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenSync,
				[STAFF_TOKEN_HEADER]: ownerStaffTokenSync,
			},
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = res.json() as {
			deadLetterJobs: unknown[];
			rejectedIdempotencyRecords: unknown[];
			quarantinedCount: number;
			totalDeadLetterCount: number;
		};
		assert.equal(body.deadLetterJobs.length, 1);
		assert.equal(body.rejectedIdempotencyRecords.length, 1);
		assert.ok(body.quarantinedCount >= 3, `expected real COUNT(*) >= 3, got ${body.quarantinedCount}`);
		assert.ok(body.totalDeadLetterCount >= 3, `expected real COUNT(*) >= 3, got ${body.totalDeadLetterCount}`);

		const rejRes = await app.inject({
			method: "GET",
			url: "/api/sync/admin/dlq?action=rejected&limit=1",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenSync,
				[STAFF_TOKEN_HEADER]: ownerStaffTokenSync,
			},
		});
		assert.equal(rejRes.statusCode, 200);
		assert.equal(rejRes.json().quarantinedCount, 0);
	});

	it("4. GET /api/backup/media-vault/delta does NOT rebuild manifest on pagination continuation page", async () => {
		const auth = { authorization: `Bearer ${STANDBY_TOKEN}` };
		const page1Res = await app.inject({
			method: "GET",
			url: "/api/backup/media-vault/delta?sinceSeq=0&limit=1",
			headers: auth,
		});
		assert.equal(page1Res.statusCode, 200, page1Res.body);
		const page1 = page1Res.json() as { hasMore: boolean; nextSeqId: number; items: Array<{ sha256: string }> };
		assert.equal(page1.hasMore, true);
		assert.equal(page1.items.length, 1);

		const manifestPath = path.join(
			process.env.DENTE_BACKUP_DIR!,
			"warm-standby",
			`org_${ORG_BACKUP}.media.dentalbackup.media-manifest.json`,
		);
		const statBefore = await fsp.stat(manifestPath);

		const page2Res = await app.inject({
			method: "GET",
			url: `/api/backup/media-vault/delta?sinceSeq=${page1.nextSeqId}&limit=1`,
			headers: auth,
		});
		assert.equal(page2Res.statusCode, 200, page2Res.body);
		const page2 = page2Res.json() as { hasMore: boolean; nextSeqId: number; items: Array<{ sha256: string }> };
		assert.equal(page2.items.length, 1);
		assert.notEqual(page2.items[0]?.sha256, page1.items[0]?.sha256);

		const statAfter = await fsp.stat(manifestPath);
		assert.equal(
			statAfter.mtimeMs,
			statBefore.mtimeMs,
			"pagination continuation page must reuse existing manifest instead of rebuilding vault",
		);
		assert.equal(statAfter.ino, statBefore.ino);
	});

	it("5. POST /api/sync/mesh/exchange merges known peer clocks from vectorClockEngine into responderVectorClock", async () => {
		const meshService = getLanMeshService({ clinicId: ORG_SYNC });
		meshService.getVectorClockEngine().setEntityVector({
			entityKind: "patient",
			entityId: fixtureUuid(NS, 250),
			vectorClock: { "peer-known-node-9": 7, "peer-other-node-3": 4 },
			updatedAtMs: Date.now(),
			lastModifiedByNodeId: "peer-known-node-9",
		});

		const res = await app.inject({
			method: "POST",
			url: "/api/sync/mesh/exchange",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenSync,
				[STAFF_TOKEN_HEADER]: ownerStaffTokenSync,
			},
			payload: {
				exchangeId: generateUuidV7(),
				senderNodeId: "sender-tablet-1",
				senderRole: "doctor_tablet",
				organizationId: ORG_SYNC,
				senderVectorClock: { "sender-tablet-1": 2 },
				mutations: [],
				sentAt: new Date().toISOString(),
			},
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = res.json() as {
			returnMutations: unknown[];
			responderNodeId: string;
			responderVectorClock: Record<string, number>;
		};
		assert.deepEqual(body.returnMutations, []);
		assert.equal(body.responderVectorClock["sender-tablet-1"], 2);
		assert.equal(body.responderVectorClock["peer-known-node-9"], 7);
		assert.equal(body.responderVectorClock["peer-other-node-3"], 4);
		assert.ok((body.responderVectorClock[body.responderNodeId] ?? 0) >= 1);
	});
});
