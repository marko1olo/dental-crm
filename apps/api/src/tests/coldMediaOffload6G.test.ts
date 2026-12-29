/**
 * coldMediaOffload6G.test.ts — Honest 6G PG18 Test Suite for H-65:
 * Cold Media Offload Worker & Tier-1 Scout Fallback (`migration_media_backfill_queue`).
 *
 * Verifies under DENTE_STRICT_TENANT_DB_TRAP=1 against real PG18 + real HTTP 127.0.0.1 + Fastify:
 * (a) Queueing in `migration_media_backfill_queue`, keyset pagination & `FOR UPDATE SKIP LOCKED` concurrency.
 * (b) Streaming HTTP download (>10 MB, 0 `readFileSync`) with SHA-256 verification and hard quarantine on hash tampering.
 * (c) Exponential backoff (`attempts`, `next_retry_at`) on `503` + `FORCE RLS` cross-tenant isolation (`dente_rls_tester` + HTTP 404).
 * (d) Zero held PG transactions during HTTP transfer (`tenantAlsStorage`/`transactionStorage` + `pg_stat_activity`),
 *     90-day cold archival, Tier-1 Scout Fallback (`<= 1 MB`), and on-demand hydration via Fastify routes.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	dbRaw,
	tenantAlsStorage,
	transactionStorage,
} from "../db/client.js";
import { withTenantWriteCtx } from "../db/rls.js";
import {
	imagingStudies,
	migrationMediaBackfillQueue,
	organizations,
	patients,
	users,
} from "../db/schema.js";
import { registerStudiesRoutes } from "../routes/imaging/modules/studiesRegistration.js";
import { authTokenSecret } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../security/identity.js";
import {
	archiveOldStudiesToColdStorage,
	processBackfillQueueBatch,
} from "../services/imaging/coldMediaOffloadWorker.js";
import { LocalPacsStorageService } from "../services/imaging/localPacsStorageService.js";
import {
	ColdMediaPayloadError,
	decryptColdMediaDescriptor,
	enqueueColdMediaBackfillJob,
	MAX_SCOUT_PREVIEW_BYTES,
} from "../services/imaging/mediaVaultService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "./support/rlsTesterRole.js";
import { closeAllTenantTestApps, createTenantTestApp } from "./support/tenantTestApp.js";

const NS = "coldMediaOffload6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const DOCTOR_A = fixtureUuid(NS, 3);
const DOCTOR_B = fixtureUuid(NS, 4);
const PATIENT_A = fixtureUuid(NS, 5);
const PATIENT_B = fixtureUuid(NS, 6);
const STUDY_OLD_CBCT = fixtureUuid(NS, 7);
const STUDY_RECENT_OPG = fixtureUuid(NS, 8);

function makeSyntheticDicomBuffer(sizeBytes: number, marker: string): Buffer {
	const buf = Buffer.alloc(sizeBytes, 0x2a);
	buf.write("DICM", 128, "latin1");
	buf.write(marker.slice(0, 64), 140, "utf8");
	return buf;
}

function sha256Hex(buf: Buffer): string {
	return createHash("sha256").update(buf).digest("hex");
}

function readJsonObj(payload: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(payload);
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(parsed)) {
		out[k] = v;
	}
	return out;
}

describe("H-65: Cold Media Offload Worker & Tier-1 Scout Fallback (6G PG18)", () => {
	let tmpRootDir: string;
	let pacsRootDir: string;
	let coldVolumeDir: string;
	let prevPacsRootEnv: string | undefined;
	let prevColdRootEnv: string | undefined;
	let prevColdBaseUrlEnv: string | undefined;
	let prevTrapEnv: string | undefined;

	let mockServer: http.Server;
	let mockBaseUrl: string;
	const remoteObjects = new Map<string, Buffer>();
	let forceStatus503ForPath: string | null = null;
	let httpObservationHandler: (() => Promise<void> | void) | null = null;

	let app: FastifyInstance;
	let doctorAHeaders: Record<string, string>;
	let doctorBHeaders: Record<string, string>;

	before(async () => {
		prevTrapEnv = process.env.DENTE_STRICT_TENANT_DB_TRAP;
		prevPacsRootEnv = process.env.DENTE_PACS_STORAGE_ROOT;
		prevColdRootEnv = process.env.DENTE_COLD_MEDIA_VOLUME_ROOT;
		prevColdBaseUrlEnv = process.env.DENTE_COLD_MEDIA_BASE_URL;

		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		tmpRootDir = await fs.mkdtemp(path.join(os.tmpdir(), "dente-h65-"));
		pacsRootDir = path.join(tmpRootDir, "pacs");
		coldVolumeDir = path.join(tmpRootDir, "cold-volume");
		await fs.mkdir(pacsRootDir, { recursive: true });
		await fs.mkdir(coldVolumeDir, { recursive: true });
		process.env.DENTE_PACS_STORAGE_ROOT = pacsRootDir;
		process.env.DENTE_COLD_MEDIA_VOLUME_ROOT = coldVolumeDir;

		mockServer = http.createServer(async (req, res) => {
			try {
				if (httpObservationHandler) {
					await httpObservationHandler();
				}
				const urlPath = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
				if (forceStatus503ForPath && urlPath === forceStatus503ForPath) {
					res.writeHead(503, { "Content-Type": "text/plain" });
					res.end("Service Temporarily Unavailable");
					return;
				}
				if (req.method === "PUT") {
					const chunks: Buffer[] = [];
					for await (const chunk of req) {
						chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
					}
					remoteObjects.set(urlPath, Buffer.concat(chunks));
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ ok: true }));
					return;
				}
				if (req.method === "GET") {
					const obj = remoteObjects.get(urlPath);
					if (!obj) {
						res.writeHead(404);
						res.end("Not Found");
						return;
					}
					res.writeHead(200, {
						"Content-Type": "application/dicom",
						"Content-Length": String(obj.length),
					});
					res.end(obj);
					return;
				}
				res.writeHead(405);
				res.end("Method Not Allowed");
			} catch (err: unknown) {
				res.writeHead(500);
				res.end(err instanceof Error ? err.message : String(err));
			}
		});

		await new Promise<void>((resolve) => {
			mockServer.listen(0, "127.0.0.1", () => resolve());
		});
		const addr = mockServer.address();
		assert.ok(addr && typeof addr === "object", "Mock HTTP server address required");
		mockBaseUrl = `http://127.0.0.1:${addr.port}`;
		process.env.DENTE_COLD_MEDIA_BASE_URL = mockBaseUrl;

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_A, name: "Клиника H65 Alpha", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_A,
					organizationId: ORG_A,
					email: "doctor-h65-a@test.local",
					passwordHash: "synthetic-hash",
					fullName: "Врач Alpha H65",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_A,
					organizationId: ORG_A,
					fullName: "Пациентов Иван Иванович",
					phone: "+79991234567",
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_B, name: "Клиника H65 Beta", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_B,
					organizationId: ORG_B,
					email: "doctor-h65-b@test.local",
					passwordHash: "synthetic-hash",
					fullName: "Врач Beta H65",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_B,
					organizationId: ORG_B,
					fullName: "Чужой Пациент Beta",
					phone: "+79997654321",
				})
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		doctorAHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_A }, secret, 3600),
			[STAFF_TOKEN_HEADER]: signToken(
				{ organizationId: ORG_A, userId: DOCTOR_A, role: "doctor" },
				secret,
				3600,
			),
		};
		doctorBHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_B }, secret, 3600),
			[STAFF_TOKEN_HEADER]: signToken(
				{ organizationId: ORG_B, userId: DOCTOR_B, role: "doctor" },
				secret,
				3600,
			),
		};

		app = createTenantTestApp();
		await registerStudiesRoutes(app);
		await app.ready();
	});

	after(async () => {
		await closeAllTenantTestApps();
		await new Promise<void>((resolve) => {
			mockServer.close(() => resolve());
		});
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await fs.rm(tmpRootDir, { recursive: true, force: true });

		if (prevTrapEnv === undefined) delete process.env.DENTE_STRICT_TENANT_DB_TRAP;
		else process.env.DENTE_STRICT_TENANT_DB_TRAP = prevTrapEnv;

		if (prevPacsRootEnv === undefined) delete process.env.DENTE_PACS_STORAGE_ROOT;
		else process.env.DENTE_PACS_STORAGE_ROOT = prevPacsRootEnv;

		if (prevColdRootEnv === undefined) delete process.env.DENTE_COLD_MEDIA_VOLUME_ROOT;
		else process.env.DENTE_COLD_MEDIA_VOLUME_ROOT = prevColdRootEnv;

		if (prevColdBaseUrlEnv === undefined) delete process.env.DENTE_COLD_MEDIA_BASE_URL;
		else process.env.DENTE_COLD_MEDIA_BASE_URL = prevColdBaseUrlEnv;
	});

	it("(a) enqueues encrypted jobs in migration_media_backfill_queue and processes via keyset + FOR UPDATE SKIP LOCKED (including >10 MB stream)", async () => {
		const largePayload = makeSyntheticDicomBuffer(
			10 * 1024 * 1024 + 512,
			"H65_LARGE_CBCT_10MB",
		);
		const largeSha = sha256Hex(largePayload);
		const smallPayload = makeSyntheticDicomBuffer(4096, "H65_SMALL_OPG");
		const smallSha = sha256Hex(smallPayload);

		remoteObjects.set("/objects/large-cbct.dcm", largePayload);
		remoteObjects.set("/objects/small-opg.dcm", smallPayload);

		const t0 = new Date("2026-12-15T10:00:00.000Z");
		const t1 = new Date("2026-12-15T10:01:00.000Z");

		const job1 = await enqueueColdMediaBackfillJob({
			organizationId: ORG_A,
			targetPatientId: PATIENT_A,
			descriptorOrUrl: `${mockBaseUrl}/objects/large-cbct.dcm`,
			sha256: largeSha,
			nextRetryAt: t0,
		});
		const job2 = await enqueueColdMediaBackfillJob({
			organizationId: ORG_A,
			targetPatientId: PATIENT_A,
			descriptorOrUrl: `${mockBaseUrl}/objects/small-opg.dcm`,
			sha256: smallSha,
			nextRetryAt: t1,
		});

		assert.ok(
			!job1.externalUrlEncrypted.includes("127.0.0.1"),
			"URL in migration_media_backfill_queue MUST be encrypted",
		);
		assert.equal(job1.state, "pending");

		// Simulate another worker holding a row lock on job1 via FOR UPDATE while our worker claims job2 via SKIP LOCKED
		let holdRelease!: () => void;
		const holdAcquired = new Promise<void>((resolveReady) => {
			void withTenantWriteCtx(ORG_A, async (lockTx) => {
				await lockTx
					.select()
					.from(migrationMediaBackfillQueue)
					.where(
						and(
							eq(migrationMediaBackfillQueue.organizationId, ORG_A),
							eq(migrationMediaBackfillQueue.jobId, job1.jobId),
						),
					)
					.orderBy(migrationMediaBackfillQueue.jobId)
					.for("update");
				resolveReady();
				await new Promise<void>((resolveHold) => {
					holdRelease = resolveHold;
				});
			});
		});

		await holdAcquired;
		try {
			const batchWhileLocked = await processBackfillQueueBatch(
				{ organizationId: ORG_A, batchSize: 1 },
				{ nowProvider: () => new Date("2026-12-15T10:05:00.000Z") },
			);
			assert.equal(batchWhileLocked.claimedCount, 1);
			assert.equal(
				batchWhileLocked.outcomes[0]?.jobId,
				job2.jobId,
				"FOR UPDATE SKIP LOCKED must skip locked job1 and claim job2 without blocking",
			);
			assert.equal(batchWhileLocked.outcomes[0]?.state, "completed");
		} finally {
			holdRelease();
		}

		// Wait briefly for lock transaction to commit and release row lock on job1
		await new Promise((r) => setTimeout(r, 80));

		// Now job1 (>10 MB) is claimed and streamed cleanly with SHA-256 verification
		const batchLarge = await processBackfillQueueBatch(
			{ organizationId: ORG_A, batchSize: 1 },
			{ nowProvider: () => new Date("2026-12-15T10:06:00.000Z") },
		);
		assert.equal(batchLarge.claimedCount, 1);
		assert.equal(batchLarge.completedCount, 1);
		assert.equal(batchLarge.outcomes[0]?.jobId, job1.jobId);
		assert.equal(batchLarge.outcomes[0]?.sha256, largeSha);
		assert.ok(batchLarge.nextCursor, "Keyset cursor must be returned");

		const storedPath = batchLarge.outcomes[0]?.storagePath;
		assert.ok(storedPath, "Downloaded >10 MB file path must be returned");
		const resolvedLocal = LocalPacsStorageService.validateAndResolveLocalFilePath(
			ORG_A,
			storedPath,
		);
		const st = await fs.stat(resolvedLocal);
		assert.equal(st.size, largePayload.length);
	});

	it("(b) hard-quarantines tampered SHA-256 download and leaves zero tampered bytes on disk", async () => {
		const validBuf = makeSyntheticDicomBuffer(2048, "H65_VALID_BYTES");
		const expectedSha = sha256Hex(validBuf);
		const tamperedBuf = Buffer.from(validBuf);
		tamperedBuf[1900] = (tamperedBuf[1900] ?? 0) ^ 0xff; // flip 1 byte

		remoteObjects.set("/objects/tampered.dcm", tamperedBuf);

		const job = await enqueueColdMediaBackfillJob({
			organizationId: ORG_A,
			targetPatientId: PATIENT_A,
			descriptorOrUrl: {
				v: 1,
				operation: "external_backfill",
				studyId: null,
				remoteUrl: `${mockBaseUrl}/objects/tampered.dcm`,
				coldState: "pending_offload",
				originalRelativePath: `uploads/pacs/${ORG_A}/tampered_should_not_exist.dcm`,
			},
			sha256: expectedSha,
			nextRetryAt: new Date("2026-12-15T09:00:00.000Z"),
		});

		const res = await processBackfillQueueBatch(
			{ organizationId: ORG_A, batchSize: 5 },
			{ nowProvider: () => new Date("2026-12-15T10:10:00.000Z") },
		);
		const outcome = res.outcomes.find((o) => o.jobId === job.jobId);
		assert.ok(outcome, "Tampered job must be processed");
		assert.equal(outcome.state, "quarantined");
		assert.match(outcome.lastError ?? "", /SHA256_MISMATCH/);

		const forbiddenPath = LocalPacsStorageService.resolveTenantStoragePath(
			ORG_A,
			"tampered_should_not_exist.dcm",
		);
		await assert.rejects(() => fs.stat(forbiddenPath), /ENOENT/);
	});

	it("(c) applies exponential backoff on HTTP 503 and enforces FORCE RLS cross-tenant isolation", async () => {
		const validBuf = makeSyntheticDicomBuffer(1024, "H65_RETRY_503");
		const expectedSha = sha256Hex(validBuf);
		remoteObjects.set("/objects/flaky.dcm", validBuf);
		forceStatus503ForPath = "/objects/flaky.dcm";

		let fakeClock = new Date("2026-12-15T11:00:00.000Z");
		const job = await enqueueColdMediaBackfillJob({
			organizationId: ORG_A,
			targetPatientId: PATIENT_A,
			descriptorOrUrl: `${mockBaseUrl}/objects/flaky.dcm`,
			sha256: expectedSha,
			nextRetryAt: fakeClock,
		});

		try {
			// Attempt 1 -> 503 -> failed, nextRetryAt = +1000ms
			const attempt1 = await processBackfillQueueBatch(
				{ organizationId: ORG_A, batchSize: 5 },
				{
					nowProvider: () => fakeClock,
					baseBackoffMs: 1_000,
					maxBackoffMs: 60_000,
				},
			);
			const out1 = attempt1.outcomes.find((o) => o.jobId === job.jobId);
			assert.ok(out1);
			assert.equal(out1.state, "failed");
			assert.equal(out1.attempts, 1);
			assert.equal(
				out1.nextRetryAt,
				new Date(fakeClock.getTime() + 1_000).toISOString(),
			);

			// Before nextRetryAt (+500ms) -> worker must NOT claim it
			fakeClock = new Date(fakeClock.getTime() + 500);
			const tooEarly = await processBackfillQueueBatch(
				{ organizationId: ORG_A, batchSize: 5 },
				{ nowProvider: () => fakeClock },
			);
			assert.equal(tooEarly.claimedCount, 0);

			// After nextRetryAt (+600ms more) -> Attempt 2 -> 503 -> backoff = 2000ms (2^1 * 1000)
			fakeClock = new Date(fakeClock.getTime() + 600);
			const attempt2 = await processBackfillQueueBatch(
				{ organizationId: ORG_A, batchSize: 5 },
				{
					nowProvider: () => fakeClock,
					baseBackoffMs: 1_000,
					maxBackoffMs: 60_000,
				},
			);
			const out2 = attempt2.outcomes.find((o) => o.jobId === job.jobId);
			assert.ok(out2);
			assert.equal(out2.state, "failed");
			assert.equal(out2.attempts, 2);
			assert.equal(
				out2.nextRetryAt,
				new Date(fakeClock.getTime() + 2_000).toISOString(),
			);

			// Recover upstream 503 -> Attempt 3 succeeds
			forceStatus503ForPath = null;
			fakeClock = new Date(fakeClock.getTime() + 2_000);
			const attempt3 = await processBackfillQueueBatch(
				{ organizationId: ORG_A, batchSize: 5 },
				{ nowProvider: () => fakeClock },
			);
			const out3 = attempt3.outcomes.find((o) => o.jobId === job.jobId);
			assert.ok(out3);
			assert.equal(out3.state, "completed");
			assert.equal(out3.sha256, expectedSha);
		} finally {
			forceStatus503ForPath = null;
		}

		// FORCE RLS verification under tx-local NOSUPERUSER NOBYPASSRLS role (explicit GRANT SELECT/INSERT)
		const roleAndGrantCheck = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_A,
				selectTables: ["migration_media_backfill_queue"],
				insertTables: ["migration_media_backfill_queue"],
			},
			async (tx) => {
				const roleRes = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				const grantRes = await tx.execute<{ can_select: boolean; can_insert: boolean }>(
					sql`SELECT has_table_privilege(current_user, 'public.migration_media_backfill_queue', 'SELECT') AS can_select, has_table_privilege(current_user, 'public.migration_media_backfill_queue', 'INSERT') AS can_insert`,
				);
				return { role: roleRes.rows[0], grants: grantRes.rows[0] };
			},
		);
		assert.deepEqual(roleAndGrantCheck.role, { rolsuper: false, rolbypassrls: false });
		assert.deepEqual(roleAndGrantCheck.grants, { can_select: true, can_insert: true });

		const ownRows = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: ["migration_media_backfill_queue"] },
			(tx) =>
				tx
					.select()
					.from(migrationMediaBackfillQueue)
					.where(eq(migrationMediaBackfillQueue.jobId, job.jobId)),
		);
		assert.equal(
			ownRows.length,
			1,
			"FORCE RLS probe role must see ORG_A backfill job under ORG_A",
		);

		const crossTenantRows = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["migration_media_backfill_queue"] },
			(tx) =>
				tx
					.select()
					.from(migrationMediaBackfillQueue)
					.where(eq(migrationMediaBackfillQueue.jobId, job.jobId)),
		);
		assert.equal(
			crossTenantRows.length,
			0,
			"FORCE RLS under tx-local probe role must hide ORG_A backfill jobs from ORG_B",
		);

		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole(
					{
						tenantId: ORG_B,
						selectTables: ["migration_media_backfill_queue"],
						insertTables: ["migration_media_backfill_queue"],
					},
					async (tx) => {
						await tx.insert(migrationMediaBackfillQueue).values({
							organizationId: ORG_A,
							targetPatientId: PATIENT_A,
							externalUrlEncrypted: "enc:cross-tenant-probe",
							sha256: expectedSha,
							state: "pending",
						});
					},
				),
			(err: unknown) => {
				const cause =
					err !== null && typeof err === "object"
						? Reflect.get(err, "cause")
						: undefined;
				const code =
					(err !== null && typeof err === "object" ? Reflect.get(err, "code") : undefined) ??
					(cause !== null && typeof cause === "object" ? Reflect.get(cause, "code") : undefined);
				const msg = `${err instanceof Error ? err.message : ""} ${
					cause instanceof Error ? cause.message : ""
				}`;
				return code === "42501" && /row-level security|политику защиты на уровне строк/i.test(msg);
			},
		);

		// Cross-tenant AAD decryption rejection
		assert.throws(
			() => decryptColdMediaDescriptor(ORG_B, job.externalUrlEncrypted),
			ColdMediaPayloadError,
		);
	});

	it("(d) holds zero PG transactions during HTTP transfers, archives >90d scans, serves Tier-1 scout <= 1 MB, and hydrates on-demand", async () => {
		const cbctOriginal = makeSyntheticDicomBuffer(
			1_800_000,
			"H65_OLD_CBCT_95D",
		);
		const recentOpg = makeSyntheticDicomBuffer(
			1_400_000,
			"H65_RECENT_OPG_10D",
		);

		const storedOld = await LocalPacsStorageService.storeTenantFileBuffer(
			ORG_A,
			"old_cbct_95d.dcm",
			cbctOriginal,
		);
		const storedRecent = await LocalPacsStorageService.storeTenantFileBuffer(
			ORG_A,
			"recent_opg_10d.dcm",
			recentOpg,
		);

		const now = new Date("2026-12-15T12:00:00.000Z");
		const oldCapturedAt = new Date(now.getTime() - 95 * 24 * 60 * 60 * 1000);
		const recentCapturedAt = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(imagingStudies).values([
				{
					id: STUDY_OLD_CBCT,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					kind: "cbct",
					title: "КЛКТ архивная 95 дней",
					capturedAt: oldCapturedAt,
					sourceKind: "dicom_file",
					sourceName: "old_cbct_95d.dcm",
					status: "available",
					storagePath: storedOld.relativePath,
					fileSizeBytes: BigInt(cbctOriginal.length),
				},
				{
					id: STUDY_RECENT_OPG,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					kind: "opg",
					title: "ОПТГ свежая 10 дней",
					capturedAt: recentCapturedAt,
					sourceKind: "dicom_file",
					sourceName: "recent_opg_10d.dcm",
					status: "available",
					storagePath: storedRecent.relativePath,
					fileSizeBytes: BigInt(recentOpg.length),
				},
			]);
		});

		let observedHttpCalls = 0;
		httpObservationHandler = async () => {
			observedHttpCalls += 1;
			assert.equal(
				tenantAlsStorage.getStore(),
				undefined,
				"tenantAlsStorage must be undefined during HTTP transfer",
			);
			assert.equal(
				transactionStorage.getStore(),
				undefined,
				"transactionStorage must be undefined during HTTP transfer",
			);
			const idleInTx = await dbRaw.execute<{ cnt: number }>(sql`
				SELECT count(*)::int AS cnt
				FROM pg_stat_activity
				WHERE datname = current_database()
				  AND pid <> pg_backend_pid()
				  AND state = 'idle in transaction'
				  AND query LIKE '%migration_media_backfill_queue%'
			`);
			assert.equal(
				idleInTx.rows[0]?.cnt ?? 0,
				0,
				"Zero PG connections may sit idle in transaction during HTTP transfer",
			);
		};

		try {
			const archiveRun = await archiveOldStudiesToColdStorage(
				{
					organizationId: ORG_A,
					archiveAfterDays: 90,
					batchSize: 10,
					removeLocalOriginal: true,
				},
				{
					coldBaseUrl: mockBaseUrl,
					nowProvider: () => now,
				},
			);

			assert.equal(archiveRun.archivedCount, 1);
			assert.equal(archiveRun.archivedStudies[0]?.studyId, STUDY_OLD_CBCT);
			assert.equal(archiveRun.archivedStudies[0]?.localOriginalRemoved, true);
			assert.ok(
				(archiveRun.archivedStudies[0]?.scoutSizeBytes ?? 0) > 0 &&
					(archiveRun.archivedStudies[0]?.scoutSizeBytes ?? 0) <= MAX_SCOUT_PREVIEW_BYTES,
				"Scout preview must be >0 and <= 1 MB",
			);
			assert.ok(observedHttpCalls >= 1, "Mock HTTP cold PUT must have been observed");

			// Original local file removed; recent 10-day file remains hot
			await assert.rejects(() => fs.stat(storedOld.storagePath), /ENOENT/);
			const recentStat = await fs.stat(storedRecent.storagePath);
			assert.equal(recentStat.size, recentOpg.length);

			// 1. Live Fastify GET /api/imaging/studies/:id/cold-status
			const statusRes = await app.inject({
				method: "GET",
				url: `/api/imaging/studies/${STUDY_OLD_CBCT}/cold-status`,
				headers: doctorAHeaders,
			});
			assert.equal(statusRes.statusCode, 200);
			const statusJson = readJsonObj(statusRes.body);
			const statusData = readJsonObj(JSON.stringify(statusJson.status ?? {}));
			assert.equal(statusData.coldState, "archived");
			assert.equal(statusData.localOriginalAvailable, false);
			assert.equal(statusData.scoutAvailable, true);
			assert.ok(Number(statusData.scoutSizeBytes) <= MAX_SCOUT_PREVIEW_BYTES);

			// Cross-tenant HTTP isolation check -> 404
			const crossTenantStatus = await app.inject({
				method: "GET",
				url: `/api/imaging/studies/${STUDY_OLD_CBCT}/cold-status`,
				headers: doctorBHeaders,
			});
			assert.equal(crossTenantStatus.statusCode, 404);

			// 2. Live Fastify GET /api/imaging/studies/:id/file -> Tier-1 Scout Fallback <= 1 MB
			const scoutRes = await app.inject({
				method: "GET",
				url: `/api/imaging/studies/${STUDY_OLD_CBCT}/file`,
				headers: doctorAHeaders,
			});
			assert.equal(scoutRes.statusCode, 200);
			assert.equal(scoutRes.headers["x-dente-media-tier"], "tier1-scout");
			assert.equal(scoutRes.headers["x-dente-cold-state"], "archived");
			assert.ok(scoutRes.rawPayload.length > 0);
			assert.ok(scoutRes.rawPayload.length <= MAX_SCOUT_PREVIEW_BYTES);
			assert.equal(scoutRes.rawPayload[0], 0x89);
			assert.equal(scoutRes.rawPayload[1], 0x50);

			// 3. Live Fastify GET /api/imaging/studies/:id/preview.svg -> serves Tier-1 scout PNG
			const previewRes = await app.inject({
				method: "GET",
				url: `/api/imaging/studies/${STUDY_OLD_CBCT}/preview.svg`,
				headers: doctorAHeaders,
			});
			assert.equal(previewRes.statusCode, 200);
			assert.equal(previewRes.headers["x-dente-media-tier"], "tier1-scout");

			// 4. Live Fastify POST /api/imaging/studies/:id/hydrate -> restores full original with SHA-256 verification
			const hydrateRes = await app.inject({
				method: "POST",
				url: `/api/imaging/studies/${STUDY_OLD_CBCT}/hydrate`,
				headers: { ...doctorAHeaders, "content-type": "application/json" },
				payload: JSON.stringify({ action: "hydrate" }),
			});
			assert.equal(hydrateRes.statusCode, 200);
			const hydrateJson = readJsonObj(hydrateRes.body);
			assert.equal(hydrateJson.hydrated, true);
			assert.equal(hydrateJson.sha256, storedOld.sha256);

			// 5. After hydration, GET /api/imaging/studies/:id/file returns full original (tier0-local)
			const restoredRes = await app.inject({
				method: "GET",
				url: `/api/imaging/studies/${STUDY_OLD_CBCT}/file`,
				headers: doctorAHeaders,
			});
			assert.equal(restoredRes.statusCode, 200);
			assert.equal(restoredRes.headers["x-dente-media-tier"], "tier0-local");
			assert.equal(restoredRes.rawPayload.length, cbctOriginal.length);
			assert.equal(sha256Hex(restoredRes.rawPayload), storedOld.sha256);

			// 6. Live Fastify GET /api/imaging/cold-media/status returns keyset-paginated jobs
			const listRes = await app.inject({
				method: "GET",
				url: "/api/imaging/cold-media/status?limit=10",
				headers: doctorAHeaders,
			});
			assert.equal(listRes.statusCode, 200);
			const listJson = readJsonObj(listRes.body);
			assert.equal(listJson.success, true);
			assert.ok(Array.isArray(listJson.items) && listJson.items.length >= 1);

			// 7. Negative test: tampered remote object rejects hydration with HTTP 422 ColdMediaHashMismatch
			await fs.unlink(storedOld.storagePath);
			const coldKey = Array.from(remoteObjects.keys()).find((k) =>
				k.includes(STUDY_OLD_CBCT),
			);
			assert.ok(coldKey, "Archived remote object key must exist");
			const badRemote = Buffer.from(cbctOriginal);
			badRemote[500] = (badRemote[500] ?? 0) ^ 0xff;
			remoteObjects.set(coldKey, badRemote);

			const badHydrateRes = await app.inject({
				method: "POST",
				url: `/api/imaging/studies/${STUDY_OLD_CBCT}/hydrate`,
				headers: { ...doctorAHeaders, "content-type": "application/json" },
				payload: JSON.stringify({ action: "hydrate" }),
			});
			assert.equal(badHydrateRes.statusCode, 422);
			const badHydrateJson = readJsonObj(badHydrateRes.body);
			assert.equal(badHydrateJson.error, "ColdMediaHashMismatch");

			// Clean up local recent test file
			await fs.rm(storedRecent.storagePath, { force: true });
		} finally {
			httpObservationHandler = null;
		}
	});
});
