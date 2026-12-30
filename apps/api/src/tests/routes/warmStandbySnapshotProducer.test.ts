import assert from "node:assert/strict";
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import Fastify from "fastify";
import { after, before, describe, it } from "node:test";
import { sql } from "drizzle-orm";
import { registerBackupSnapshotRoutes } from "../../routes/backupSnapshotRoutes.js";
import { purgeFixtureOrganizations, fixtureUuid, withFixtureTenant } from "../support/fixtureOrganizations.js";

/**
 * F21 / R32 P0-1: интеграционный тест DR-продюсера warm standby против
 * РЕАЛЬНОГО HTTP-сервера (Fastify + registerBackupSnapshotRoutes), а не мока.
 * Клиент — настоящий electron `createWarmLanStandbyDaemon` (pull -> Ed25519 ->
 * sha256 -> promote). Храповик: без серверных маршрутов promote обязан падать
 * NO_VALID_STANDBY_SNAPSHOT, с ними — проходить.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const requireFromRoot = createRequire(path.join(REPO_ROOT, "noop.js"));
const { createWarmLanStandbyDaemon } = requireFromRoot(
	path.join(REPO_ROOT, "electron/src/daemons/warmLanStandbyDaemon.cjs"),
) as {
	createWarmLanStandbyDaemon: (options: Record<string, unknown>) => {
		syncOnce: (overrides?: Record<string, unknown>) => Promise<{
			ok: boolean;
			snapshotBytes?: number;
			snapshotSha256?: string;
			mediaChunksSynced?: number;
			lastSeqId?: number;
			deltaPagesFetched?: number;
			deltaHasMore?: boolean;
			error?: string;
		}>;
		promoteToMainHost: (options?: Record<string, unknown>) => Promise<{
			ok: boolean;
			code?: string;
			fencingEpoch?: number;
			previousEpoch?: number;
			snapshotPath?: string;
			snapshotSha256?: string;
		}>;
		getStatus: () => Record<string, unknown>;
	};
};

const TEST_ENCRYPTION_KEY = "warm-standby-producer-test-key-32b!!";
const STANDBY_TOKEN = "warm-standby-integration-pull-token-0123456789";
const ORG_ID = fixtureUuid("warmStandbySnapshotProducer", 1);

function requireDbUrl(): string {
	const url = process.env.DATABASE_URL;
	assert.ok(url, "DATABASE_URL обязателен для интеграционного теста DR-продюсера");
	return url;
}

describe("F21 warm standby DR producer (real server, real electron standby client)", () => {
	let prevEncryptionKey: string | undefined;
	let prevPullToken: string | undefined;
	let prevOrgId: string | undefined;
	let prevSigningKey: string | undefined;
	let tempDir: string;
	let uploadsDir: string;
	let serverBaseUrl = "";
	let closeServer: (() => Promise<void>) | null = null;
	const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
	const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();

	before(async () => {
		requireDbUrl();
		prevEncryptionKey = process.env.CLINIC_ENCRYPTION_KEY;
		prevPullToken = process.env.DENTE_WARM_STANDBY_PULL_TOKEN;
		prevOrgId = process.env.DENTE_WARM_STANDBY_ORGANIZATION_ID;
		prevSigningKey = process.env.DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
		process.env.DENTE_WARM_STANDBY_PULL_TOKEN = STANDBY_TOKEN;
		process.env.DENTE_WARM_STANDBY_ORGANIZATION_ID = ORG_ID;
		process.env.DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM = privateKey
			.export({ type: "pkcs8", format: "pem" })
			.toString();

		tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-warm-standby-"));
		process.env.DENTE_BACKUP_DIR = path.join(tempDir, "backups");
		await fsp.mkdir(process.env.DENTE_BACKUP_DIR, { recursive: true });
		uploadsDir = path.join(tempDir, "uploads");
		const orgUploadsDir = path.join(uploadsDir, ORG_ID);
		await fsp.mkdir(orgUploadsDir, { recursive: true });
		await fsp.writeFile(path.join(orgUploadsDir, "scan-1.bin"), crypto.randomBytes(4096));

		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.execute(sql`
				INSERT INTO organizations (id, name, login_id, password_hash)
				VALUES (${ORG_ID}, 'Клиника Warm Standby DR', ${`clinic_${ORG_ID.slice(0, 8)}`}, '$argon2id$v=19$m=65536,t=3,p=1$orgsalthash1234567890')
				ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
			`);
			await tx.execute(sql`
				INSERT INTO patients (id, organization_id, full_name, phone)
				VALUES (${fixtureUuid("warmStandbySnapshotProducer", 2)}, ${ORG_ID}, 'Тестов Тест Тестович', '+79005550000')
			`);
		});

		const app = Fastify();
		registerBackupSnapshotRoutes(app, { mediaVaultDirs: { uploadsDir } });
		await app.ready();
		const address = await app.listen({ port: 0, host: "127.0.0.1" });
		serverBaseUrl = address.replace("[::]", "127.0.0.1");
		closeServer = () => app.close();
	});

	after(async () => {
		if (closeServer) await closeServer();
		if (prevEncryptionKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
		else process.env.CLINIC_ENCRYPTION_KEY = prevEncryptionKey;
		if (prevPullToken === undefined) delete process.env.DENTE_WARM_STANDBY_PULL_TOKEN;
		else process.env.DENTE_WARM_STANDBY_PULL_TOKEN = prevPullToken;
		if (prevOrgId === undefined) delete process.env.DENTE_WARM_STANDBY_ORGANIZATION_ID;
		else process.env.DENTE_WARM_STANDBY_ORGANIZATION_ID = prevOrgId;
		if (prevSigningKey === undefined) delete process.env.DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM;
		else process.env.DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM = prevSigningKey;
		delete process.env.DENTE_BACKUP_DIR;
		await purgeFixtureOrganizations([ORG_ID]);
		await fsp.rm(tempDir, { recursive: true, force: true });
	});

	it("1. Snapshot: no auth -> 401/503; bad token -> 401; valid token streams DENTETB2 with sha256 + Ed25519 signature", async () => {
		const noAuth = await fetch(`${serverBaseUrl}/api/backup/snapshot`);
		assert.ok([401, 503].includes(noAuth.status));
		assert.equal(
			(await fetch(`${serverBaseUrl}/api/backup/snapshot`, {
				headers: { authorization: `Bearer wrong-token-totally-invalid-000` },
			})).status,
			401,
		);

		const res = await fetch(`${serverBaseUrl}/api/backup/snapshot`, {
			headers: { authorization: `Bearer ${STANDBY_TOKEN}` },
		});
		assert.equal(res.status, 200);
		// Cross-tenant header override MUST be rejected with 403 when org is pinned
		const foreignOrgRes = await fetch(`${serverBaseUrl}/api/backup/snapshot`, {
			headers: {
				authorization: `Bearer ${STANDBY_TOKEN}`,
				"x-dente-organization-id": fixtureUuid("warmStandbySnapshotProducer", 99),
			},
		});
		assert.equal(foreignOrgRes.status, 403);
		// Legacy x-dente-admin-secret bypass MUST be rejected with 401
		const adminBypassRes = await fetch(`${serverBaseUrl}/api/backup/snapshot`, {
			headers: { "x-dente-admin-secret": "any-legacy-admin-secret-value" },
		});
		assert.equal(adminBypassRes.status, 401);
		const shaHeader = res.headers.get("x-dente-snapshot-sha256");
		const sigHeader = res.headers.get("x-dente-snapshot-signature");
		assert.ok(shaHeader && /^[a-f0-9]{64}$/.test(shaHeader));
		assert.ok(sigHeader, "снапшот обязан быть подписан Ed25519");
		const body = Buffer.from(await res.arrayBuffer());
		assert.ok(body.length > 44 + 16);
		assert.equal(body.subarray(0, 8).toString("ascii"), "DENTETB2");
		const actualSha = crypto.createHash("sha256").update(body).digest("hex");
		assert.equal(actualSha, shaHeader);
		const verified = crypto.verify(
			null,
			Buffer.from(shaHeader.toLowerCase(), "utf8"),
			publicKey,
			Buffer.from(sigHeader, "base64"),
		);
		assert.equal(verified, true, "Ed25519-подпись должна проверяться публичным ключом");
	});

	it("2. Delta + chunks: sinceSeq manifest, nextSeqId monotonic, chunk streams by sha256, foreign sha -> 404", async () => {
		const auth = { authorization: `Bearer ${STANDBY_TOKEN}` };
		const deltaRes = await fetch(
			`${serverBaseUrl}/api/backup/media-vault/delta?sinceSeq=0`,
			{ headers: auth },
		);
		assert.equal(deltaRes.status, 200);
		const delta = (await deltaRes.json()) as {
			nextSeqId: number;
			items: Array<{ sha256: string; downloadUrl: string }>;
		};
		assert.ok(Number.isInteger(delta.nextSeqId) && delta.nextSeqId >= 0);
		assert.ok(Array.isArray(delta.items));
		assert.ok(delta.items.length >= 1, "загруженный uploads-файл обязан попасть в дельту");

		const item = delta.items[0];
		assert.ok(item, "дельта должна содержать хотя бы один медиа-чанк");
		assert.equal(
			(await fetch(`${serverBaseUrl}/api/backup/media-vault/chunks/deadbeef${"0".repeat(56)}`, { headers: auth })).status,
			404,
		);
		const chunkRes = await fetch(`${serverBaseUrl}${item.downloadUrl}`, { headers: auth });
		assert.equal(chunkRes.status, 200);
		assert.equal(chunkRes.headers.get("x-dente-media-sha256"), item.sha256);
		const expectedBlobSha = chunkRes.headers.get("x-dente-media-blob-sha256");
		assert.ok(expectedBlobSha && /^[a-f0-9]{64}$/.test(expectedBlobSha), "encrypted blob sha256 header required");
		const chunk = Buffer.from(await chunkRes.arrayBuffer());
		assert.equal(crypto.createHash("sha256").update(chunk).digest("hex"), expectedBlobSha);
		assert.equal(chunk.subarray(0, 8).toString("ascii"), "DENTEMV1");

		const emptyDelta = await fetch(
			`${serverBaseUrl}/api/backup/media-vault/delta?sinceSeq=${delta.nextSeqId}`,
			{ headers: auth },
		);
		const empty = (await emptyDelta.json()) as { nextSeqId: number; items: unknown[] };
		assert.equal(Array.isArray(empty.items) && empty.items.length, 0, "дельта по свежему курсору пуста");

		// Идемпотентность ретрая: повторный запрос того же курсора обязан вернуть
		// тот же манифест — дельта детерминирована курсором (content-addressed sha256).
		const repeatRes = await fetch(
			`${serverBaseUrl}/api/backup/media-vault/delta?sinceSeq=0`,
			{ headers: auth },
		);
		const repeat = (await repeatRes.json()) as { nextSeqId: number; items: Array<{ sha256: string }> };
		assert.deepEqual(repeat.items.map((i) => i.sha256), delta.items.map((i) => i.sha256));
		assert.equal(repeat.nextSeqId, delta.nextSeqId);
	});

	it("3. End-to-end: real electron standby daemon syncs from the real server, then promote succeeds (no NO_VALID_STANDBY_SNAPSHOT)", async () => {
		const daemon = createWarmLanStandbyDaemon({
			primaryServerUrl: serverBaseUrl,
			authToken: STANDBY_TOKEN,
			snapshotPublicKeyPem: publicKeyPem,
			userDataDir: path.join(tempDir, "standby-user-data"),
			reportHeartbeat: false,
		});

		const sync = await daemon.syncOnce();
		assert.equal(sync.ok, true, `syncOnce обязан пройти: ${sync.error ?? ""}`);
		assert.ok((sync.snapshotBytes ?? 0) > 44 + 16);
		assert.ok(Number.isInteger(sync.lastSeqId));

		const status = daemon.getStatus() as { lastSnapshotPath: string; lastSnapshotSha256: string };
		const onDisk = await fsp.readFile(status.lastSnapshotPath);
		assert.equal(
			crypto.createHash("sha256").update(onDisk).digest("hex"),
			status.lastSnapshotSha256,
		);

		const promote = await daemon.promoteToMainHost({
			saveWorkstationConfigFn: async () => ({ config: null }),
		});
		assert.equal(
			promote.ok,
			true,
			`промоут обязан пройти после синка, получил ${promote.code ?? ""}`,
		);
		assert.notEqual(promote.code, "NO_VALID_STANDBY_SNAPSHOT");
		assert.equal(promote.fencingEpoch, (promote.previousEpoch ?? 1) + 1);
		assert.equal(promote.snapshotSha256, status.lastSnapshotSha256);
	});

	it("4. Cross-tenant manifest poisoning in media vault fails closed with 403 on chunk download", async () => {
		const auth = { authorization: `Bearer ${STANDBY_TOKEN}` };
		const backupDir = process.env.DENTE_BACKUP_DIR;
		assert.ok(backupDir);
		const manifestPath = path.join(
			backupDir,
			"warm-standby",
			`org_${ORG_ID}.media.dentalbackup.media-manifest.json`,
		);
		const originalRaw = await fsp.readFile(manifestPath, "utf8");
		try {
			const parsed = JSON.parse(originalRaw) as { organizationId: string; entries: Array<{ sha256: string }> };
			const chunkSha = parsed.entries[0]?.sha256;
			assert.ok(chunkSha);
			const poisoned = {
				...parsed,
				organizationId: fixtureUuid("warmStandbySnapshotProducer", 99),
			};
			await fsp.writeFile(manifestPath, JSON.stringify(poisoned), "utf8");
			const chunkRes = await fetch(
				`${serverBaseUrl}/api/backup/media-vault/chunks/${chunkSha}`,
				{ headers: auth },
			);
			assert.equal(chunkRes.status, 403);
			assert.equal(
				((await chunkRes.json()) as { error: string }).error,
				"MEDIA_MANIFEST_TENANT_MISMATCH",
			);
		} finally {
			await fsp.writeFile(manifestPath, originalRaw, "utf8");
		}
	});

	it("5. Malformed DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM fails closed with 503 instead of unsigned 200", async () => {
		const prevPem = process.env.DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM;
		process.env.DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM = "-----BEGIN PRIVATE KEY-----\nBROKEN_PEM\n-----END PRIVATE KEY-----";
		try {
			const res = await fetch(`${serverBaseUrl}/api/backup/snapshot`, {
				headers: { authorization: `Bearer ${STANDBY_TOKEN}` },
			});
			assert.equal(res.status, 503);
			assert.equal(
				((await res.json()) as { error: string }).error,
				"SNAPSHOT_SIGNING_KEY_INVALID",
			);
			assert.equal(res.headers.get("x-dente-snapshot-signature"), null);
		} finally {
			if (prevPem === undefined) delete process.env.DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM;
			else process.env.DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM = prevPem;
		}
	});

	it("6. Delta negative auth/BOLA/cursor/limit and chunk content-length + corrupted manifest fail closed", async () => {
		// No token -> 401
		assert.equal((await fetch(`${serverBaseUrl}/api/backup/media-vault/delta?sinceSeq=0`)).status, 401);
		// Cross-tenant header override -> 403
		assert.equal(
			(await fetch(`${serverBaseUrl}/api/backup/media-vault/delta?sinceSeq=0`, {
				headers: {
					authorization: `Bearer ${STANDBY_TOKEN}`,
					"x-dente-organization-id": fixtureUuid("warmStandbySnapshotProducer", 99),
				},
			})).status,
			403,
		);
		// Invalid sinceSeq / limit -> 400
		const auth = { authorization: `Bearer ${STANDBY_TOKEN}` };
		assert.equal(
			(await fetch(`${serverBaseUrl}/api/backup/media-vault/delta?sinceSeq=-5`, { headers: auth })).status,
			400,
		);
		assert.equal(
			(await fetch(`${serverBaseUrl}/api/backup/media-vault/delta?sinceSeq=0&limit=5000`, { headers: auth })).status,
			400,
		);

		// Add two files sharing identical mtimeMs to verify boundary pagination never splits equal timestamps
		const orgUploadsDir = path.join(uploadsDir, ORG_ID);
		const sharedTime = new Date("2026-12-29T12:00:00.000Z");
		const fileA = path.join(orgUploadsDir, "delta-a.bin");
		const fileB = path.join(orgUploadsDir, "delta-b.bin");
		await fsp.writeFile(fileA, crypto.randomBytes(512));
		await fsp.writeFile(fileB, crypto.randomBytes(512));
		await fsp.utimes(fileA, sharedTime, sharedTime);
		await fsp.utimes(fileB, sharedTime, sharedTime);

		const deltaPagedRes = await fetch(
			`${serverBaseUrl}/api/backup/media-vault/delta?sinceSeq=0&limit=1`,
			{ headers: auth },
		);
		assert.equal(deltaPagedRes.status, 200);
		const deltaPaged = (await deltaPagedRes.json()) as {
			hasMore: boolean;
			nextSeqId: number;
			items: Array<{ sha256: string; sizeBytes: number; downloadUrl: string; relativePath: string }>;
		};
		assert.equal(deltaPaged.hasMore, true, "older shared-mtime files should leave scan-1.bin for next page");
		assert.equal(deltaPaged.items.length, 2, "boundary mtimeMs must not be split across pages");
		const firstItem = deltaPaged.items[0];
		assert.ok(firstItem);

		// Second page from nextSeqId must deliver the remaining file without skipping any entry
		const nextPageRes = await fetch(
			`${serverBaseUrl}/api/backup/media-vault/delta?sinceSeq=${deltaPaged.nextSeqId}&limit=10`,
			{ headers: auth },
		);
		assert.equal(nextPageRes.status, 200);
		const nextPage = (await nextPageRes.json()) as {
			hasMore: boolean;
			items: Array<{ relativePath: string }>;
		};
		assert.equal(nextPage.hasMore, false);
		assert.ok(nextPage.items.some((i) => i.relativePath.endsWith("scan-1.bin")));

		// Chunk download returns accurate content-length matching streamed encrypted bytes
		const chunkRes = await fetch(`${serverBaseUrl}${firstItem.downloadUrl}`, { headers: auth });
		assert.equal(chunkRes.status, 200);
		const contentLengthHeader = Number(chunkRes.headers.get("content-length"));
		const chunkBytes = Buffer.from(await chunkRes.arrayBuffer());
		assert.equal(contentLengthHeader, chunkBytes.length);

		// Oversized/corrupted manifest fails closed with explicit error codes instead of 200/uncaught throw
		const backupDir = process.env.DENTE_BACKUP_DIR;
		assert.ok(backupDir);
		const manifestPath = path.join(
			backupDir,
			"warm-standby",
			`org_${ORG_ID}.media.dentalbackup.media-manifest.json`,
		);
		const originalRaw = await fsp.readFile(manifestPath, "utf8");
		try {
			await fsp.writeFile(manifestPath, JSON.stringify({ format: "BROKEN", version: 99 }), "utf8");
			// Delta recreates manifest from live vault files on every call, so verify chunk rejects broken manifest safely
			const brokenChunkRes = await fetch(`${serverBaseUrl}${firstItem.downloadUrl}`, { headers: auth });
			assert.equal(brokenChunkRes.status, 404);
		} finally {
			await fsp.writeFile(manifestPath, originalRaw, "utf8");
		}
	});

	it("7. Batch78: real electron daemon loops through multi-page hasMore media delta from real Fastify producer", async () => {
		const multiPageUserData = path.join(tempDir, "standby-hasmore-data");
		const daemon = createWarmLanStandbyDaemon({
			primaryServerUrl: serverBaseUrl,
			authToken: STANDBY_TOKEN,
			snapshotPublicKeyPem: publicKeyPem,
			userDataDir: multiPageUserData,
			reportHeartbeat: false,
		});

		const sync = await daemon.syncOnce({
			mediaDeltaEndpoint: "/api/backup/media-vault/delta?sinceSeq=0&limit=1",
		});
		assert.equal(sync.ok, true, `multi-page syncOnce failed: ${sync.error ?? ""}`);
		assert.equal(sync.deltaPagesFetched, 2, "expected 2 delta pages (shared-mtime pair + scan-1.bin)");
		assert.equal(sync.deltaHasMore, false);
		assert.equal(sync.mediaChunksSynced, 3);
		const mediaVaultDir = path.join(multiPageUserData, "warm-standby", "media-vault");
		const syncedChunks = (await fsp.readdir(mediaVaultDir)).filter((f) => f.endsWith(".dentemv1"));
		assert.equal(syncedChunks.length, 3);
	});
});
