import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import yauzl from "yauzl";
import { isPlainRecord } from "../lib/safeHttpJson.js";
import { withSuperuserBypass, withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	attachments,
	clinicalTeethCatalog,
	imagingStudies,
	medflexIntegrations,
	organizations,
	patients,
	portalBudgetTokens,
	sberbankTransactions,
	systemBackgroundJobs,
	users,
} from "../db/schema.js";
import { publicBudgetRoutes } from "../routes/publicBudgetRoutes.js";
import { registerSettingsRoutes } from "../routes/settings/index.js";
import { registerSystemRoutes } from "../routes/systemRoutes/index.js";
import { authTokenSecret } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../security/identity.js";
import { resetKeyRingCacheForTests } from "../security/keyRing.js";
import {
	resolveTenantByPublicToken,
	withGlobalCatalogReadTx,
} from "../security/publicTokenResolver.js";
import {
	MediaVaultPathTraversalError,
	createTenantMediaVaultBackup,
	getMediaManifestPathForArchive,
	restoreTenantMediaVault,
} from "../services/backup/mediaVaultSync.js";
import {
	BACKUP_V2_GCM_TAG_LEN,
	BACKUP_V2_HEADER_LEN,
} from "../services/backup/tenantSnapshotSerializer.js";
import {
	DISK_CRITICAL_AVAILABLE_BYTES,
	DISK_WARNING_AVAILABLE_BYTES,
	MONITORED_PG_QUEUE_TABLES,
	ServerHealthWatchdog,
} from "../services/system/ServerHealthWatchdog.js";
import { signToken } from "../utils/cryptoHelper.js";
import { fixtureUuid } from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const ORG_A = fixtureUuid("waveB7MediaDrWatchdogAndPublicBypass", 1);
const ORG_B = fixtureUuid("waveB7MediaDrWatchdogAndPublicBypass", 2);
const OWNER_A_ID = fixtureUuid("waveB7MediaDrWatchdogAndPublicBypass", 11);
const ADMIN_A_ID = fixtureUuid("waveB7MediaDrWatchdogAndPublicBypass", 12);
const OWNER_SESSION_ID = fixtureUuid("waveB7MediaDrWatchdogAndPublicBypass", 111);
const ADMIN_SESSION_ID = fixtureUuid("waveB7MediaDrWatchdogAndPublicBypass", 112);
const PATIENT_A_ID = fixtureUuid("waveB7MediaDrWatchdogAndPublicBypass", 21);
const PATIENT_B_ID = fixtureUuid("waveB7MediaDrWatchdogAndPublicBypass", 22);

const KEY_V1 = "wave-b7b-keyring-v1-secret-32-bytes!!";
const KEY_V2 = "wave-b7b-keyring-v2-rotated-32-byte!!";

function authHeaders(
	orgId: string,
	userId: string,
	role: string,
	sessionId: string = crypto.randomUUID(),
): Record<string, string> {
	const secret = authTokenSecret();
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId }, secret, 3600),
		[STAFF_TOKEN_HEADER]: signToken(
			{
				organizationId: orgId,
				userId,
				role,
				sessionId,
			},
			secret,
			3600,
		),
	};
}

async function readZipEntriesFromBuffer(
	buf: Buffer,
): Promise<Map<string, string>> {
	const zipFile = await yauzl.fromBufferPromise(buf, { lazyEntries: true });
	const out = new Map<string, string>();
	try {
		await new Promise<void>((resolve, reject) => {
			zipFile.on("error", reject);
			zipFile.on("end", () => resolve());
			zipFile.on("entry", (entry: yauzl.Entry) => {
				if (entry.fileName.endsWith("/")) {
					zipFile.readEntry();
					return;
				}
				zipFile.openReadStream(entry, (openErr, stream) => {
					if (openErr || !stream) {
						reject(openErr ?? new Error("Missing ZIP entry stream"));
						return;
					}
					const chunks: Buffer[] = [];
					stream.on("error", reject);
					stream.on("data", (chunk: Buffer | string) => {
						chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
					});
					stream.on("end", () => {
						out.set(entry.fileName, Buffer.concat(chunks).toString("utf8"));
						zipFile.readEntry();
					});
				});
			});
			zipFile.readEntry();
		});
	} finally {
		zipFile.close();
	}
	return out;
}

describe("Wave B7B: KeyRing DR, MediaVaultSync, publicTokenResolver, Watchdog 8 Queues & Diagnostics ZIP", () => {
	let tempRoot: string;
	let backupDir: string;
	let uploadsDir: string;
	let dicomDir: string;
	let scansDir: string;

	let prevBackupDir: string | undefined;
	let prevKeysJson: string | undefined;
	let prevClinicEncKey: string | undefined;

	before(async () => {
		tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-wave-b7b-"));
		backupDir = path.join(tempRoot, "backups");
		uploadsDir = path.join(tempRoot, "uploads");
		dicomDir = path.join(tempRoot, "dicom");
		scansDir = path.join(tempRoot, "scans");
		await fsp.mkdir(backupDir, { recursive: true });
		await fsp.mkdir(uploadsDir, { recursive: true });
		await fsp.mkdir(dicomDir, { recursive: true });
		await fsp.mkdir(scansDir, { recursive: true });

		prevBackupDir = process.env.DENTE_BACKUP_DIR;
		prevKeysJson = process.env.DENTE_ENCRYPTION_KEYS_JSON;
		prevClinicEncKey = process.env.CLINIC_ENCRYPTION_KEY;

		process.env.DENTE_BACKUP_DIR = backupDir;
		process.env.DENTE_ENCRYPTION_KEYS_JSON = JSON.stringify([
			{ kid: "b7b-k1", key: KEY_V1, active: true },
		]);
		delete process.env.CLINIC_ENCRYPTION_KEY;
		resetKeyRingCacheForTests();

		await withSuperuserBypass(async (tx) => {
			await tx
				.insert(organizations)
				.values([
					{ id: ORG_A, name: "B7B Clinic Alpha" },
					{ id: ORG_B, name: "B7B Clinic Beta" },
				])
				.onConflictDoNothing();
		});

		const resetOrgChildren = async (orgId: string) => {
			await withTenantWriteCtx(orgId, async (tx) => {
				await tx.delete(portalBudgetTokens).where(eq(portalBudgetTokens.organizationId, orgId));
				await tx.delete(sberbankTransactions).where(eq(sberbankTransactions.organizationId, orgId));
				await tx.delete(medflexIntegrations).where(eq(medflexIntegrations.organizationId, orgId));
				await tx.delete(attachments).where(eq(attachments.organizationId, orgId));
				await tx.delete(imagingStudies).where(eq(imagingStudies.organizationId, orgId));
				await tx.delete(systemBackgroundJobs).where(eq(systemBackgroundJobs.organizationId, orgId));
			});
		};

		await resetOrgChildren(ORG_A);
		await resetOrgChildren(ORG_B);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.insert(users)
				.values({
					id: OWNER_A_ID,
					organizationId: ORG_A,
					fullName: "Владелец Альфа",
					role: "owner",
					currentSessionId: OWNER_SESSION_ID,
					isActive: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						role: "owner",
						currentSessionId: OWNER_SESSION_ID,
						isActive: true,
					},
				});
			await tx
				.insert(users)
				.values({
					id: ADMIN_A_ID,
					organizationId: ORG_A,
					fullName: "Администратор Альфа",
					role: "administrator",
					currentSessionId: ADMIN_SESSION_ID,
					isActive: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						role: "administrator",
						currentSessionId: ADMIN_SESSION_ID,
						isActive: true,
					},
				});
			await tx
				.insert(patients)
				.values({
					id: PATIENT_A_ID,
					organizationId: ORG_A,
					fullName: "Соколов Алексей Дмитриевич",
					phone: "+79161112233",
				})
				.onConflictDoUpdate({
					target: patients.id,
					set: {
						fullName: "Соколов Алексей Дмитриевич",
						phone: "+79161112233",
					},
				});
		});

		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx
				.insert(patients)
				.values({
					id: PATIENT_B_ID,
					organizationId: ORG_B,
					fullName: "Морозова Ольга Игоревна",
					phone: "+79164445566",
				})
				.onConflictDoUpdate({
					target: patients.id,
					set: {
						fullName: "Морозова Ольга Игоревна",
						phone: "+79164445566",
					},
				});
		});
	});

	after(async () => {
		invalidateStaffSessionCache();
		if (prevBackupDir === undefined) delete process.env.DENTE_BACKUP_DIR;
		else process.env.DENTE_BACKUP_DIR = prevBackupDir;

		if (prevKeysJson === undefined) delete process.env.DENTE_ENCRYPTION_KEYS_JSON;
		else process.env.DENTE_ENCRYPTION_KEYS_JSON = prevKeysJson;

		if (prevClinicEncKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
		else process.env.CLINIC_ENCRYPTION_KEY = prevClinicEncKey;

		resetKeyRingCacheForTests();
		for (const orgId of [ORG_A, ORG_B]) {
			await withTenantWriteCtx(orgId, async (tx) => {
				await tx.delete(portalBudgetTokens).where(eq(portalBudgetTokens.organizationId, orgId));
				await tx.delete(sberbankTransactions).where(eq(sberbankTransactions.organizationId, orgId));
				await tx.delete(medflexIntegrations).where(eq(medflexIntegrations.organizationId, orgId));
				await tx.delete(attachments).where(eq(attachments.organizationId, orgId));
				await tx.delete(imagingStudies).where(eq(imagingStudies.organizationId, orgId));
				await tx.delete(systemBackgroundJobs).where(eq(systemBackgroundJobs.organizationId, orgId));
			});
		}
		await fsp.rm(tempRoot, { recursive: true, force: true });
	});

	it("1. KeyRing rotation restores old DENTETB2 archive via kid + rejects tampered archive BEFORE COMMIT", async () => {
		process.env.DENTE_ENCRYPTION_KEYS_JSON = JSON.stringify([
			{ kid: "b7b-k1", key: KEY_V1, active: true },
		]);
		resetKeyRingCacheForTests();

		const app = createTenantTestApp();
		await registerSettingsRoutes(app);

		try {
			const ownerHeaders = authHeaders(
				ORG_A,
				OWNER_A_ID,
				"owner",
				OWNER_SESSION_ID,
			);

			const createRes = await app.inject({
				method: "POST",
				url: "/api/settings/backup/create",
				headers: ownerHeaders,
				payload: { includeMedia: false },
			});
			assert.equal(createRes.statusCode, 200, createRes.body);
			const createdBody = createRes.json<{
				success: boolean;
				filename: string;
				filePath: string;
				format: string;
			}>();
			assert.equal(createdBody.success, true);
			assert.equal(createdBody.format, "DENTETB2");

			// Verify DENTETB2 header encodes kid="b7b-k1"
			const fh = await fsp.open(createdBody.filePath, "r");
			const headerProbe = Buffer.alloc(64);
			try {
				await fh.read(headerProbe, 0, 64, 0);
			} finally {
				await fh.close();
			}
			const flags = headerProbe.readUInt32BE(40);
			assert.notEqual(flags & 0x02, 0, "DENTETB2 flags must carry hasKid bit");
			const kidLen = (flags >>> 8) & 0xff;
			const kidText = headerProbe
				.subarray(BACKUP_V2_HEADER_LEN, BACKUP_V2_HEADER_LEN + kidLen)
				.toString("utf8");
			assert.equal(kidText, "b7b-k1");

			// Mutate live PG18 patient row before restore
			await withTenantWriteCtx(ORG_A, async (tx) => {
				await tx
					.update(patients)
					.set({ fullName: "ПОТЕРЯННЫЙ ДО ВОССТАНОВЛЕНИЯ" })
					.where(eq(patients.id, PATIENT_A_ID));
			});

			// Rotate KeyRing: b7b-k2 active, b7b-k1 retired
			process.env.DENTE_ENCRYPTION_KEYS_JSON = JSON.stringify([
				{ kid: "b7b-k2", key: KEY_V2, active: true },
				{ kid: "b7b-k1", key: KEY_V1, status: "retired" },
			]);
			resetKeyRingCacheForTests();

			const restoreRes = await app.inject({
				method: "POST",
				url: "/api/settings/backup/restore",
				headers: ownerHeaders,
				payload: { filename: createdBody.filename, includeMedia: false },
			});
			assert.equal(restoreRes.statusCode, 200, restoreRes.body);
			assert.equal(restoreRes.json<{ success: boolean }>().success, true);

			const restoredPatient = await withTenantReadCtx(ORG_A, async (tx) => {
				const [row] = await tx
					.select({ fullName: patients.fullName })
					.from(patients)
					.where(eq(patients.id, PATIENT_A_ID))
					.limit(1);
				return row;
			});
			assert.equal(restoredPatient?.fullName, "Соколов Алексей Дмитриевич");

			// Tamper ciphertext byte -> must fail AuthTag check BEFORE COMMIT leaving DB untouched
			const tamperedName = `org_${ORG_A}_tampered_b7b.dentalbackup`;
			const tamperedPath = path.join(backupDir, tamperedName);
			await fsp.copyFile(createdBody.filePath, tamperedPath);
			const buf = await fsp.readFile(tamperedPath);
			const flipOffset = BACKUP_V2_HEADER_LEN + kidLen + 8;
			assert.ok(flipOffset < buf.length - BACKUP_V2_GCM_TAG_LEN);
			const origByte = buf[flipOffset] ?? 0;
			buf[flipOffset] = origByte ^ 0xff;
			await fsp.writeFile(tamperedPath, buf);

			const tamperRes = await app.inject({
				method: "POST",
				url: "/api/settings/backup/restore",
				headers: ownerHeaders,
				payload: { filename: tamperedName, includeMedia: false },
			});
			assert.equal(tamperRes.statusCode >= 400, true);

			const stillIntact = await withTenantReadCtx(ORG_A, async (tx) => {
				const [row] = await tx
					.select({ fullName: patients.fullName })
					.from(patients)
					.where(eq(patients.id, PATIENT_A_ID))
					.limit(1);
				return row;
			});
			assert.equal(stillIntact?.fullName, "Соколов Алексей Дмитриевич");
		} finally {
			await app.close();
		}
	});

	it("2. MediaVaultSync performs streaming SHA-256 incremental dedup backup & traversal-safe restore", async () => {
		process.env.DENTE_ENCRYPTION_KEYS_JSON = JSON.stringify([
			{ kid: "b7b-k1", key: KEY_V1, active: true },
		]);
		resetKeyRingCacheForTests();

		const uploadRel = `b7b-${crypto.randomUUID()}.bin`;
		const dicomRelDir = `study_${ORG_A}`;
		const dicomRelFile = `${dicomRelDir}/slice_001.dcm`;
		const scanRel = "session-01/upper_arch.stl";

		const uploadPayload = Buffer.from("UPLOAD_BINARY_XRAY_CONTENT_001");
		const dicomPayload = Buffer.from("DICOM_PART10_VOLUMETRIC_SLICE_002");
		const scanPayload = Buffer.from("STL_3D_MESH_FACETS_DATA_003");

		await fsp.writeFile(path.join(uploadsDir, uploadRel), uploadPayload);
		await fsp.mkdir(path.join(dicomDir, dicomRelDir), { recursive: true });
		await fsp.writeFile(path.join(dicomDir, dicomRelFile), dicomPayload);
		await fsp.mkdir(path.join(scansDir, ORG_A, "session-01"), {
			recursive: true,
		});
		await fsp.writeFile(path.join(scansDir, ORG_A, scanRel), scanPayload);

		// Also create a second org scan directory to prove strict tenant isolation
		await fsp.mkdir(path.join(scansDir, ORG_B, "session-b"), {
			recursive: true,
		});
		await fsp.writeFile(
			path.join(scansDir, ORG_B, "session-b", "foreign.stl"),
			Buffer.from("FOREIGN_ORG_B_SECRET_SCAN"),
		);

		const uploadSha = crypto
			.createHash("sha256")
			.update(uploadPayload)
			.digest("hex");

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(attachments).values({
				organizationId: ORG_A,
				patientId: PATIENT_A_ID,
				fileName: "xray.bin",
				mimeType: "application/octet-stream",
				storagePath: uploadRel,
				sha256: uploadSha,
			});
			await tx.insert(imagingStudies).values({
				organizationId: ORG_A,
				patientId: PATIENT_A_ID,
				kind: "cbct",
				title: "КЛКТ ВЧ/НЧ",
				capturedAt: new Date(),
				sourceKind: "dicom_file",
				sourceName: "Planmeca",
				storagePath: dicomRelDir,
			});
		});

		const archive1 = path.join(backupDir, `org_${ORG_A}_media_1.dentalbackup`);
		const firstBackup = await createTenantMediaVaultBackup(ORG_A, {
			archivePath: archive1,
			uploadsDir,
			dicomDir,
			scansDir,
		});
		assert.equal(firstBackup.totalFiles, 3);
		assert.equal(firstBackup.uploadedFiles, 3);
		assert.equal(firstBackup.deduplicatedFiles, 0);

		const manifestParsedRaw: unknown = JSON.parse(
			await fsp.readFile(firstBackup.manifestPath, "utf8"),
		);
		assert.equal(isPlainRecord(manifestParsedRaw), true);
		const manifestEntries =
			isPlainRecord(manifestParsedRaw) && Array.isArray(manifestParsedRaw.entries)
				? manifestParsedRaw.entries
				: [];
		assert.equal(manifestEntries.length, 3);
		assert.equal(
			manifestEntries.some(
				(e) =>
					isPlainRecord(e) &&
					typeof e.relativePath === "string" &&
					(e.relativePath === "foreign.stl" ||
						e.relativePath === "session-b/foreign.stl"),
			),
			false,
		);

		// Second incremental backup must deduplicate all 3 unchanged blobs
		const archive2 = path.join(backupDir, `org_${ORG_A}_media_2.dentalbackup`);
		const secondBackup = await createTenantMediaVaultBackup(ORG_A, {
			archivePath: archive2,
			uploadsDir,
			dicomDir,
			scansDir,
		});
		assert.equal(secondBackup.totalFiles, 3);
		assert.equal(secondBackup.uploadedFiles, 0);
		assert.equal(secondBackup.deduplicatedFiles, 3);

		// Delete live media files, rotate KeyRing, and restore from vault
		await fsp.rm(path.join(uploadsDir, uploadRel));
		await fsp.rm(path.join(dicomDir, dicomRelDir), {
			recursive: true,
			force: true,
		});
		await fsp.rm(path.join(scansDir, ORG_A), { recursive: true, force: true });

		process.env.DENTE_ENCRYPTION_KEYS_JSON = JSON.stringify([
			{ kid: "b7b-k2", key: KEY_V2, active: true },
			{ kid: "b7b-k1", key: KEY_V1, status: "retired" },
		]);
		resetKeyRingCacheForTests();

		const restored = await restoreTenantMediaVault({
			archivePath: archive2,
			expectedOrganizationId: ORG_A,
			uploadsDir,
			dicomDir,
			scansDir,
		});
		assert.equal(restored.manifestFound, true);
		assert.equal(restored.restoredFiles, 3);
		assert.deepEqual(
			await fsp.readFile(path.join(uploadsDir, uploadRel)),
			uploadPayload,
		);
		assert.deepEqual(
			await fsp.readFile(path.join(dicomDir, dicomRelFile)),
			dicomPayload,
		);
		assert.deepEqual(
			await fsp.readFile(path.join(scansDir, ORG_A, scanRel)),
			scanPayload,
		);

		// Path traversal attack inside media-manifest.json must fail before disk write
		const firstEntry = manifestEntries[0];
		if (isPlainRecord(firstEntry)) {
			firstEntry.relativePath = "../../escape_pwned.bin";
		}
		const badManifestPath = getMediaManifestPathForArchive(
			path.join(backupDir, "org_bad.dentalbackup"),
		);
		await fsp.writeFile(
			badManifestPath,
			JSON.stringify(manifestParsedRaw),
			"utf8",
		);
		await fsp.rm(path.join(uploadsDir, uploadRel));

		await assert.rejects(
			() =>
				restoreTenantMediaVault({
					archivePath: archive2,
					manifestPath: badManifestPath,
					expectedOrganizationId: ORG_A,
					uploadsDir,
					dicomDir,
					scansDir,
				}),
			(err) => err instanceof MediaVaultPathTraversalError,
		);
	});

	it("3. publicTokenResolver resolves tenants 2-step under FORCE RLS, rejects forged tokens & check-superuser-bypass passes", async () => {
		const tokenA = `bdg-a-${crypto.randomUUID().slice(0, 12)}`;
		const tokenB = `bdg-b-${crypto.randomUUID().slice(0, 12)}`;
		const orderIdA = `sber-a-${crypto.randomUUID().slice(0, 10)}`;
		const medflexExtB = `mf-ext-${crypto.randomUUID().slice(0, 10)}`;

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(portalBudgetTokens).values({
				token: tokenA,
				organizationId: ORG_A,
				patientId: PATIENT_A_ID,
				clinicName: "B7B Clinic Alpha",
				doctorName: "Доктор Альфа",
				patientFirstName: "Алексей",
				authMethod: "none",
				totalPriceKopecks: 150_000n,
				netTotalKopecks: 150_000n,
			});
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_A,
				patientId: PATIENT_A_ID,
				orderId: orderIdA,
				amountKopecks: 200_000n,
				status: "registered",
			});
		});

		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.insert(portalBudgetTokens).values({
				token: tokenB,
				organizationId: ORG_B,
				patientId: PATIENT_B_ID,
				clinicName: "B7B Clinic Beta",
				doctorName: "Доктор Бета",
				patientFirstName: "Ольга",
				authMethod: "none",
				totalPriceKopecks: 300_000n,
				netTotalKopecks: 300_000n,
			});
			await tx.insert(medflexIntegrations).values({
				organizationId: ORG_B,
				clinicExternalId: medflexExtB,
				apiKey: "mf-api",
				webhookSecret: "mf-sec",
			});
		});

		const resA = await resolveTenantByPublicToken("budget_token", tokenA);
		assert.deepEqual(resA, { status: "found", organizationId: ORG_A });

		const resB = await resolveTenantByPublicToken("budget_token", tokenB);
		assert.deepEqual(resB, { status: "found", organizationId: ORG_B });

		const resForged = await resolveTenantByPublicToken(
			"budget_token",
			"forged-nonexistent-token",
		);
		assert.deepEqual(resForged, { status: "not_found" });

		const resSber = await resolveTenantByPublicToken("sber_order", orderIdA);
		assert.deepEqual(resSber, { status: "found", organizationId: ORG_A });

		const resMedflex = await resolveTenantByPublicToken(
			"medflex_clinic",
			medflexExtB,
		);
		assert.deepEqual(resMedflex, { status: "found", organizationId: ORG_B });

		// Non-RLS global catalog works cleanly via withGlobalCatalogReadTx (zero bypass)
		const teethCount = await withGlobalCatalogReadTx(async (tx) => {
			const rows = await tx.select({ id: clinicalTeethCatalog.id }).from(clinicalTeethCatalog).limit(5);
			return rows.length;
		});
		assert.equal(teethCount >= 0, true);

		// Verify live public budget HTTP endpoint works end-to-end with 2-step resolver
		const app = createTenantTestApp();
		await app.register(publicBudgetRoutes);
		try {
			const okRes = await app.inject({
				method: "GET",
				url: `/api/v1/public/budgets/${tokenA}`,
			});
			assert.equal(okRes.statusCode, 200, okRes.body);
			assert.equal(okRes.json<{ clinicName: string }>().clinicName, "B7B Clinic Alpha");

			const notFoundRes = await app.inject({
				method: "GET",
				url: "/api/v1/public/budgets/forged-nonexistent-token",
			});
			assert.equal(notFoundRes.statusCode, 404);
		} finally {
			await app.close();
		}

		// Verify AST superuser-bypass gate exits 0 with 0 cleared-file violations
		const gate = spawnSync(
			process.execPath,
			["scripts/check-superuser-bypass.mjs"],
			{
				cwd: path.resolve(process.cwd(), "..", "..").endsWith("dental-crm")
					? path.resolve(process.cwd(), "..", "..")
					: process.cwd(),
				encoding: "utf8",
			},
		);
		assert.equal(gate.status, 0, `${gate.stdout}\n${gate.stderr}`);
	});

	it("4. ServerHealthWatchdog collects all 8 PG18 queues and fs.statfs disk thresholds", async () => {
		const queueMetrics = await ServerHealthWatchdog.collectQueueMetrics();
		assert.equal(queueMetrics.lastError, null);
		assert.deepEqual(
			queueMetrics.monitoredQueues,
			[...MONITORED_PG_QUEUE_TABLES],
		);
		for (const tbl of MONITORED_PG_QUEUE_TABLES) {
			assert.ok(
				queueMetrics.queueSubsystems && tbl in queueMetrics.queueSubsystems,
				`Missing queueSubsystem key: ${tbl}`,
			);
		}

		const realDisk = await ServerHealthWatchdog.collectDiskMetrics();
		assert.equal(realDisk.lastError, null);
		assert.equal(realDisk.totalBytes > 0, true);

		const warnDisk = await ServerHealthWatchdog.collectDiskMetrics({
			customStatfs: async () => ({
				bsize: 4096,
				blocks: 10_000_000,
				bfree: Math.floor((DISK_WARNING_AVAILABLE_BYTES - 100 * 1024 * 1024) / 4096),
				bavail: Math.floor((DISK_WARNING_AVAILABLE_BYTES - 100 * 1024 * 1024) / 4096),
			}),
		});
		assert.equal(warnDisk.status, "warning");

		const critDisk = await ServerHealthWatchdog.collectDiskMetrics({
			customStatfs: async () => ({
				bsize: 4096,
				blocks: 10_000_000,
				bfree: Math.floor((DISK_CRITICAL_AVAILABLE_BYTES - 64 * 1024 * 1024) / 4096),
				bavail: Math.floor((DISK_CRITICAL_AVAILABLE_BYTES - 64 * 1024 * 1024) / 4096),
			}),
		});
		assert.equal(critDisk.status, "critical");
	});

	it("5. POST /api/system/diagnostics-bundle streams valid ZIP <2s with 0 PII/tokens/secrets", async () => {
		const leakedFio = "Иванов Пётр Сергеевич";
		const leakedPhone = "+7 (916) 555-12-34";
		const leakedEmail = "patient-secret@example.com";
		const leakedDiagnosis = "K04.7";
		const leakedJwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
		const leakedTokenAssign = "token=ultra_secret_clinic_token_998877";

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(systemBackgroundJobs).values({
				organizationId: ORG_A,
				queueName: "b7b_test_queue",
				taskName: "b7b_scrub_check",
				status: "failed",
				payload: { ok: true },
				lastError: `Ошибка пациента ${leakedFio}, тел ${leakedPhone}, email ${leakedEmail}, МКБ ${leakedDiagnosis}, ${leakedTokenAssign}, Bearer ${leakedJwt}`,
			});
		});

		const app = createTenantTestApp();
		await app.register(registerSystemRoutes);

		try {
			const adminHeaders = authHeaders(
				ORG_A,
				ADMIN_A_ID,
				"administrator",
				ADMIN_SESSION_ID,
			);
			const forbiddenRes = await app.inject({
				method: "POST",
				url: "/api/system/diagnostics-bundle",
				headers: adminHeaders,
			});
			assert.equal(forbiddenRes.statusCode, 403);

			const ownerHeaders = authHeaders(
				ORG_A,
				OWNER_A_ID,
				"owner",
				OWNER_SESSION_ID,
			);
			const t0 = performance.now();
			const okRes = await app.inject({
				method: "POST",
				url: "/api/system/diagnostics-bundle",
				headers: ownerHeaders,
			});
			const elapsedMs = performance.now() - t0;

			assert.equal(okRes.statusCode, 200, okRes.body);
			assert.ok(elapsedMs < 2000, `Diagnostics ZIP took ${elapsedMs}ms (>=2000ms)`);
			assert.match(okRes.headers["content-type"] ?? "", /application\/zip/);

			const zipEntries = await readZipEntriesFromBuffer(okRes.rawPayload);
			assert.ok(zipEntries.has("manifest.json"));
			assert.ok(zipEntries.has("health.json"));
			assert.ok(zipEntries.has("queues.json"));
			assert.ok(zipEntries.has("recent-errors.json"));

			const queuesParsed: unknown = JSON.parse(
				zipEntries.get("queues.json") ?? "{}",
			);
			assert.equal(isPlainRecord(queuesParsed), true);
			assert.deepEqual(
				isPlainRecord(queuesParsed) ? queuesParsed.monitoredTables : undefined,
				[...MONITORED_PG_QUEUE_TABLES],
			);

			const allZipText = [...zipEntries.values()].join("\n");
			assert.equal(allZipText.includes(leakedFio), false, "FIO leaked in ZIP");
			assert.equal(allZipText.includes("555-12-34"), false, "Phone leaked in ZIP");
			assert.equal(allZipText.includes(leakedEmail), false, "Email leaked in ZIP");
			assert.equal(allZipText.includes(leakedDiagnosis), false, "ICD-10 leaked in ZIP");
			assert.equal(
				allZipText.includes("ultra_secret_clinic_token_998877"),
				false,
				"Token secret leaked in ZIP",
			);
			assert.equal(allZipText.includes(leakedJwt), false, "JWT leaked in ZIP");
			assert.equal(allZipText.includes(KEY_V1), false, "KeyRing v1 leaked in ZIP");
			assert.equal(allZipText.includes(KEY_V2), false, "KeyRing v2 leaked in ZIP");
		} finally {
			await app.close();
		}
	});
});
