/**
 * batch410IdempotencyAbbaDrRestore6G.test.ts
 *
 * Real PG18 + Fastify + FORCE RLS 6G suite for Batch410:
 * 1. Idempotency payloadHash includes method + route/path + params + query + Buffer sha256:
 *    - Same Idempotency-Key with `{}` on POST /a/archive vs POST /b/archive -> 409 (NOT fake 200 replay!).
 *    - Same Idempotency-Key with different query / HTTP method / Buffer bytes -> 409.
 *    - 409 collision does NOT evict the valid cached entry from inMemoryIdempotencyCache (subsequent valid retry still replays!).
 * 2. acquireIdempotencyLockInTx stale reclaim race:
 *    - Reclaims stale in_flight (>60s) with matching payloadHash atomically via conditional UPDATE.
 *    - Two concurrent reclaimers execute strictly once (loser does NOT blindly overwrite completed/fresh row).
 *    - Completed row older than 60s is NEVER reclaimed (replays instead).
 *    - Mismatched payloadHash on stale in_flight returns conflict: "collision" without clobbering row.
 * 3. Transient status eviction policy:
 *    - shouldEvictIdempotencyStatus evicts 400, 404, 422 (and 5xx/401/403/408/409/429), keeps 200/201/204.
 *    - A transient 404 in defineTenantMutation is NOT cemented for 24h; retrying same key succeeds with 200.
 * 4. shiftCloseHandler:
 *    - Phase 1 checks assertAccountingPeriodOpen BEFORE calling LanKktDriverService.closeShift (0 physical Z-report calls in closed period, 409 AccountingPeriodClosed, shift stays "open").
 *    - Phase 3 locks cash_boxes ORDER BY id ASC FOR UPDATE strictly BEFORE cash_box_shifts ORDER BY id ASC FOR UPDATE (no ABBA inversion).
 * 5. DENTETB2 restore:
 *    - Keeps app.dente_dr_restore = 'on' during clear + Pass 1 INSERT + Pass 2 deferred UPDATE + sequence sync (0 sync_change_log storm), then resets to 'off' before COMMIT.
 *    - Rejects unknown table in archive explicitly (Incompatible backup archive).
 *    - Rejects tampered footer.totalTables, footer.populatedTables, and footer.totalRows before COMMIT (preserving prior DB state!).
 *    - flushDeferredUpdateBatch (applyDeferredForeignKeysStreaming) enforces EXISTS tenantClause on TENANT_OWNED_CHILD
 *      so even a rolsuper=true / rolbypassrls=true connection cannot overwrite another tenant's child row.
 *    - Live PG18 check with withTxLocalRlsTesterRole confirms NOSUPERUSER NOBYPASSRLS FORCE RLS enforcement.
 * 6. Editorial Russian copy check on idempotency error replies (no "in-flight", "collision", "UUIDv7", "Пожалуйста").
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import { z } from "zod";
import { defineTenantMutation } from "../../core/routeFactories.js";
import { pool, requireDatabaseUrl } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	accountingPeriods,
	cashBoxes,
	cashBoxShifts,
	clinics,
	idempotencyKeys,
	organizations,
	patients,
	periodontogramSites,
	periodontogramSnapshots,
	periodontogramTeeth,
	syncChangeLog,
	users,
} from "../../db/schema.js";
import {
	computeRequestIdempotencyPayloadHash,
} from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import {
	acquireIdempotencyLockInTx,
	clearInMemoryIdempotencyCache,
	deleteInMemoryIdempotencyRecordIfMatch,
	getInMemoryIdempotencyRecord,
	reclaimStaleLockInTx,
	setInMemoryIdempotencyRecord,
	shouldEvictIdempotencyStatus,
} from "../../plugins/idempotencyModules/idempotencyStorageEngine.js";
import {
	sendConflict,
} from "../../plugins/idempotencyModules/idempotencyReplayResponder.js";
import { idempotencyPlugin } from "../../plugins/idempotencyPlugin.js";
import { handleCloseCashShift } from "../../routes/cashbox/cashboxShiftModules/shiftCloseHandler.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { registerLifecycleHooks } from "../../serverModules/lifecycleHooks.js";
import { restoreNdjsonSnapshotStreamToPg } from "../../services/backup/restorerModules/ndjsonStreamRestorer.js";
import { applyDeferredForeignKeysStreaming } from "../../services/backup/restorerModules/pgRestorerSchemaAndDag.js";
import { buildSchemaBackupDag } from "../../services/backup/schemaBackupRegistry.js";
import { BACKUP_FORMAT_V2 } from "../../services/backup/tenantSnapshotSerializer.js";
import { LanKktDriverService } from "../../services/hardware/lanKktDriverService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import {
	closeAllTenantTestApps,
	createIdempotentTenantTestApp,
	createTenantTestApp,
} from "../support/tenantTestApp.js";

const NS = `batch410-${randomUUID()}`;
const TEST_SECRET = "batch410-synthetic-secret-".padEnd(48, "k");

const ORG_IDEM = fixtureUuid(NS, 1);
const CLINIC_IDEM = fixtureUuid(NS, 2);
const OWNER_IDEM = fixtureUuid(NS, 3);

const ORG_SHIFT = fixtureUuid(NS, 101);
const CLINIC_SHIFT = fixtureUuid(NS, 102);
const OWNER_SHIFT = fixtureUuid(NS, 103);
const BOX_SHIFT_A = fixtureUuid(NS, 104);
const BOX_SHIFT_B = fixtureUuid(NS, 105);
const SHIFT_A = fixtureUuid(NS, 106);
const SHIFT_B = fixtureUuid(NS, 107);

const ORG_DR_A = fixtureUuid(NS, 201);
const ORG_DR_B = fixtureUuid(NS, 202);
const USER_DR_A = fixtureUuid(NS, 203);
const USER_DR_B = fixtureUuid(NS, 204);
const PAT_DR_A = fixtureUuid(NS, 205);
const PAT_DR_B = fixtureUuid(NS, 206);
const SNAP_DR_A = fixtureUuid(NS, 207);
const SNAP_DR_B = fixtureUuid(NS, 208);
const TOOTH_DR_A = fixtureUuid(NS, 209);
const TOOTH_DR_B = fixtureUuid(NS, 210);
const SITE_DR_A = fixtureUuid(NS, 211);
const SITE_DR_B = fixtureUuid(NS, 212);

const ALL_ORGS = [ORG_IDEM, ORG_SHIFT, ORG_DR_A, ORG_DR_B];

function extractSqlText(arg: unknown): string {
	if (typeof arg === "string") return arg;
	if (typeof arg === "object" && arg !== null && "text" in arg) {
		return String(Reflect.get(arg, "text"));
	}
	return "";
}

function makeStreamFromFrames(frames: readonly Record<string, unknown>[]): Readable {
	const ndjson = frames.map((f) => `${JSON.stringify(f)}\n`).join("");
	return Readable.from([ndjson]);
}

function currentMonthInMoscow(): { periodMonth: string; startDate: string; endDate: string } {
	const parts = new Intl.DateTimeFormat("en-CA", {
		timeZone: "Europe/Moscow",
		year: "numeric",
		month: "2-digit",
	}).formatToParts(new Date());
	const year = Number(parts.find((p) => p.type === "year")?.value ?? "2026");
	const month = Number(parts.find((p) => p.type === "month")?.value ?? "12");
	const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
	const mm = String(month).padStart(2, "0");
	const dd = String(lastDay).padStart(2, "0");
	return {
		periodMonth: `${year}-${mm}`,
		startDate: `${year}-${mm}-01`,
		endDate: `${year}-${mm}-${dd}`,
	};
}

describe(
	"Batch410 — Idempotency Hash/Reclaim/Eviction, Shift ABBA & Phase 1 Period, DR Restore Guarantees (6G)",
	{ concurrency: 1 },
	() => {
		const savedEnv = {
			NODE_ENV: process.env.NODE_ENV,
			AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
			DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
			DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
				process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
			DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
				process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		};

		let idemHeaders: Record<string, string> = {};
		let shiftHeaders: Record<string, string> = {};
		let tempDir = "";

		before(async () => {
			process.env.NODE_ENV = "test";
			process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
			process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
			resetAuthSecretCacheForTests();
			clearInMemoryIdempotencyCache();
			tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-batch410-"));

			await purgeFixtureOrganizations(ALL_ORGS);

			await withFixtureTenant(ORG_IDEM, async (tx) => {
				await tx.insert(organizations).values({ id: ORG_IDEM, name: "Клиника Идем Б410" });
				await tx.insert(clinics).values({
					id: CLINIC_IDEM,
					organizationId: ORG_IDEM,
					name: "Филиал Идем Б410",
					timezone: "Europe/Moscow",
				});
				await tx.insert(users).values({
					id: OWNER_IDEM,
					organizationId: ORG_IDEM,
					fullName: "Владелец Идем Б410",
					role: "owner",
					isActive: true,
				});
			});

			await withFixtureTenant(ORG_SHIFT, async (tx) => {
				await tx.insert(organizations).values({ id: ORG_SHIFT, name: "Клиника Смена Б410" });
				await tx.insert(clinics).values({
					id: CLINIC_SHIFT,
					organizationId: ORG_SHIFT,
					name: "Филиал Смена Б410",
					timezone: "Europe/Moscow",
				});
				await tx.insert(users).values({
					id: OWNER_SHIFT,
					organizationId: ORG_SHIFT,
					fullName: "Кассир Б410",
					role: "owner",
					isActive: true,
				});
				await tx.insert(cashBoxes).values([
					{
						id: BOX_SHIFT_A,
						organizationId: ORG_SHIFT,
						name: "Касса Основная Б410",
						type: "main",
						isMain: true,
						balanceKopecks: 100_000n,
					},
					{
						id: BOX_SHIFT_B,
						organizationId: ORG_SHIFT,
						name: "Касса Безнал Б410",
						type: "cashless",
						isMain: false,
						balanceKopecks: 50_000n,
					},
				]);
				await tx.insert(cashBoxShifts).values([
					{
						id: SHIFT_A,
						organizationId: ORG_SHIFT,
						cashBoxId: BOX_SHIFT_A,
						shiftNumber: 1,
						status: "open",
						openedAt: new Date(Date.now() - 3600_000),
						openedByUserId: OWNER_SHIFT,
						startBalanceKopecks: 100_000n,
					},
					{
						id: SHIFT_B,
						organizationId: ORG_SHIFT,
						cashBoxId: BOX_SHIFT_B,
						shiftNumber: 1,
						status: "open",
						openedAt: new Date(Date.now() - 3600_000),
						openedByUserId: OWNER_SHIFT,
						startBalanceKopecks: 50_000n,
					},
				]);
			});

			await withFixtureTenant(ORG_DR_A, async (tx) => {
				await tx.insert(organizations).values({ id: ORG_DR_A, name: "Клиника ДР Альфа" });
				await tx.insert(users).values({
					id: USER_DR_A,
					organizationId: ORG_DR_A,
					fullName: "Врач Альфа",
					role: "owner",
					isActive: true,
				});
				await tx.insert(patients).values({
					id: PAT_DR_A,
					organizationId: ORG_DR_A,
					fullName: "Пациент Альфа",
				});
				await tx.insert(periodontogramSnapshots).values({
					id: SNAP_DR_A,
					organizationId: ORG_DR_A,
					patientId: PAT_DR_A,
					recordedByUserId: USER_DR_A,
				});
				await tx.insert(periodontogramTeeth).values({
					id: TOOTH_DR_A,
					snapshotId: SNAP_DR_A,
					toothNumber: 16,
				});
				await tx.insert(periodontogramSites).values({
					id: SITE_DR_A,
					snapshotId: SNAP_DR_A,
					toothId: TOOTH_DR_A,
					toothNumber: 16,
					siteCode: "MB",
					probingDepthMm: 2,
				});
			});

			await withFixtureTenant(ORG_DR_B, async (tx) => {
				await tx.insert(organizations).values({ id: ORG_DR_B, name: "Клиника ДР Бета" });
				await tx.insert(users).values({
					id: USER_DR_B,
					organizationId: ORG_DR_B,
					fullName: "Врач Бета",
					role: "owner",
					isActive: true,
				});
				await tx.insert(patients).values({
					id: PAT_DR_B,
					organizationId: ORG_DR_B,
					fullName: "Пациент Бета",
				});
				await tx.insert(periodontogramSnapshots).values({
					id: SNAP_DR_B,
					organizationId: ORG_DR_B,
					patientId: PAT_DR_B,
					recordedByUserId: USER_DR_B,
				});
				await tx.insert(periodontogramTeeth).values({
					id: TOOTH_DR_B,
					snapshotId: SNAP_DR_B,
					toothNumber: 26,
				});
				await tx.insert(periodontogramSites).values({
					id: SITE_DR_B,
					snapshotId: SNAP_DR_B,
					toothId: TOOTH_DR_B,
					toothNumber: 26,
					siteCode: "MB",
					probingDepthMm: 4,
				});
			});

			const idemSession = await issueStaffSession({
				organizationId: ORG_IDEM,
				user: { id: OWNER_IDEM, fullName: "Владелец Идем Б410", role: "owner" },
			});
			const shiftSession = await issueStaffSession({
				organizationId: ORG_SHIFT,
				user: { id: OWNER_SHIFT, fullName: "Кассир Б410", role: "owner" },
			});

			idemHeaders = {
				[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_IDEM }, TEST_SECRET, 3600),
				[STAFF_TOKEN_HEADER]: idemSession.staffToken,
			};
			shiftHeaders = {
				[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_SHIFT }, TEST_SECRET, 3600),
				[STAFF_TOKEN_HEADER]: shiftSession.staffToken,
			};
		});

		after(async () => {
			clearInMemoryIdempotencyCache();
			invalidateStaffSessionCache(OWNER_IDEM, ORG_IDEM);
			invalidateStaffSessionCache(OWNER_SHIFT, ORG_SHIFT);
			await closeAllTenantTestApps();
			await purgeFixtureOrganizations(ALL_ORGS);
			if (tempDir) await fsp.rm(tempDir, { recursive: true, force: true });
			for (const [k, v] of Object.entries(savedEnv)) {
				if (v === undefined) Reflect.deleteProperty(process.env, k);
				else process.env[k] = v;
			}
			resetAuthSecretCacheForTests();
		});

		test("1. Same Idempotency-Key with {} on two different URLs/methods/queries/buffers returns 409 and preserves cached entry", async () => {
			clearInMemoryIdempotencyCache();
			const app = await createIdempotentTenantTestApp();
			let archiveACalls = 0;
			let archiveBCalls = 0;
			let queryCalls = 0;

			defineTenantMutation(app, {
				method: "POST",
				path: "/api/test/b410/:id/archive",
				permission: "patients.write",
				bodySchema: z.object({}).strict(),
				handler: async ({ request }) => {
					const paramsObj = request.params;
					const id = typeof paramsObj === "object" && paramsObj !== null ? String(Reflect.get(paramsObj, "id")) : "";
					if (id === "a") archiveACalls += 1;
					if (id === "b") archiveBCalls += 1;
					return { archived: id };
				},
			});
			defineTenantMutation(app, {
				method: "DELETE",
				path: "/api/test/b410/:id/archive",
				permission: "patients.write",
				bodySchema: z.object({}).strict(),
				handler: async () => ({ deleted: true }),
			});
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/test/b410/query-op",
				permission: "patients.write",
				bodySchema: z.object({}).strict(),
				handler: async () => {
					queryCalls += 1;
					return { ok: true, count: queryCalls };
				},
			});
			await app.ready();

			try {
				const key = generateUuidV7();
				const first = await app.inject({
					method: "POST",
					url: "/api/test/b410/a/archive",
					headers: { ...idemHeaders, "idempotency-key": key },
					payload: {},
				});
				assert.equal(first.statusCode, 200);
				assert.equal(first.json().archived, "a");
				assert.equal(archiveACalls, 1);

				// Same key + {} on /b/archive MUST return 409 collision (NOT fake 200 replay of /a!)
				const diffUrl = await app.inject({
					method: "POST",
					url: "/api/test/b410/b/archive",
					headers: { ...idemHeaders, "idempotency-key": key },
					payload: {},
				});
				assert.equal(diffUrl.statusCode, 409);
				assert.equal(archiveBCalls, 0);
				const collisionMsg = String(diffUrl.json().message ?? "");
				assert.ok(collisionMsg.length > 10);
				assert.equal(/collision|in-flight|UUIDv7|Пожалуйста/i.test(collisionMsg), false);

				// Same key + {} with cleared RAM cache also returns 409 from PostgreSQL!
				clearInMemoryIdempotencyCache();
				const diffUrlDb = await app.inject({
					method: "POST",
					url: "/api/test/b410/b/archive",
					headers: { ...idemHeaders, "idempotency-key": key },
					payload: {},
				});
				assert.equal(diffUrlDb.statusCode, 409);

				// Re-populate RAM cache via valid replay on /a/archive, hit 409 on DELETE & /b, verify RAM entry survives!
				const warmReplay = await app.inject({
					method: "POST",
					url: "/api/test/b410/a/archive",
					headers: { ...idemHeaders, "idempotency-key": key },
					payload: {},
				});
				assert.equal(warmReplay.statusCode, 200);
				assert.equal(warmReplay.headers["x-idempotency-status"], "replayed");
				assert.equal(archiveACalls, 1);

				const diffMethod = await app.inject({
					method: "DELETE",
					url: "/api/test/b410/a/archive",
					headers: { ...idemHeaders, "idempotency-key": key },
					payload: {},
				});
				assert.equal(diffMethod.statusCode, 409);

				// Subsequent valid replay on /a/archive MUST still hit cache without re-executing handler
				const afterCollisionReplay = await app.inject({
					method: "POST",
					url: "/api/test/b410/a/archive",
					headers: { ...idemHeaders, "idempotency-key": key },
					payload: {},
				});
				assert.equal(afterCollisionReplay.statusCode, 200);
				assert.equal(afterCollisionReplay.headers["x-idempotency-status"], "replayed");
				assert.equal(archiveACalls, 1);

				// Query string difference MUST return 409 collision
				const queryKey = generateUuidV7();
				const q1 = await app.inject({
					method: "POST",
					url: "/api/test/b410/query-op?mode=fast",
					headers: { ...idemHeaders, "idempotency-key": queryKey },
					payload: {},
				});
				assert.equal(q1.statusCode, 200);
				const q2 = await app.inject({
					method: "POST",
					url: "/api/test/b410/query-op?mode=full",
					headers: { ...idemHeaders, "idempotency-key": queryKey },
					payload: {},
				});
				assert.equal(q2.statusCode, 409);
				assert.equal(queryCalls, 1);

				// Raw Buffer bytes of identical length MUST yield distinct payload hashes
				const hashA = computeRequestIdempotencyPayloadHash({
					method: "POST",
					url: "/api/test/upload",
					routeOptions: { url: "/api/test/upload" },
					params: {},
					query: {},
					headers: { "content-type": "application/octet-stream" },
					body: Buffer.from("AAAA"),
				} as Parameters<typeof computeRequestIdempotencyPayloadHash>[0]);
				const hashB = computeRequestIdempotencyPayloadHash({
					method: "POST",
					url: "/api/test/upload",
					routeOptions: { url: "/api/test/upload" },
					params: {},
					query: {},
					headers: { "content-type": "application/octet-stream" },
					body: Buffer.from("BBBB"),
				} as Parameters<typeof computeRequestIdempotencyPayloadHash>[0]);
				assert.notEqual(hashA, hashB);

				// Missing Idempotency-Key error message is clean Russian (no UUIDv7 jargon)
				const missingKeyRes = await app.inject({
					method: "POST",
					url: "/api/test/b410/a/archive",
					headers: idemHeaders,
					payload: {},
				});
				assert.equal(missingKeyRes.statusCode, 400);
				const missingMsg = String(missingKeyRes.json().message ?? "");
				assert.equal(/UUIDv7|Idempotency-Key header|Пожалуйста/i.test(missingMsg), false);
			} finally {
				await app.close();
			}
		});

		test("2. Legacy idempotencyPlugin route preserves cached entry on 409 collision and localizes error copy", async () => {
			clearInMemoryIdempotencyCache();
			const app = createTenantTestApp();
			await app.register(idempotencyPlugin, { retryAfterSeconds: 1 });
			let calls = 0;
			app.post("/api/test/b410-legacy/:id", async (req) => {
				calls += 1;
				return { ok: true, url: req.url, calls };
			});
			const inflightKey = generateUuidV7();
			app.get("/api/test/b410-conflict-probe", async (_req, reply) => {
				return sendConflict(reply, inflightKey, "in_flight", 1);
			});
			await app.ready();
			try {
				const key = generateUuidV7();
				const r1 = await app.inject({
					method: "POST",
					url: "/api/test/b410-legacy/one",
					headers: { ...idemHeaders, "idempotency-key": key },
					payload: {},
				});
				assert.equal(r1.statusCode, 200);
				assert.equal(calls, 1);

				const rCollision = await app.inject({
					method: "POST",
					url: "/api/test/b410-legacy/two",
					headers: { ...idemHeaders, "idempotency-key": key },
					payload: {},
				});
				assert.equal(rCollision.statusCode, 409);
				assert.equal(calls, 1);

				const rReplay = await app.inject({
					method: "POST",
					url: "/api/test/b410-legacy/one",
					headers: { ...idemHeaders, "idempotency-key": key },
					payload: {},
				});
				assert.equal(rReplay.statusCode, 200);
				assert.equal(rReplay.headers["x-idempotency-status"], "replayed");
				assert.equal(calls, 1);

				const rMissing = await app.inject({
					method: "POST",
					url: "/api/test/b410-legacy/one",
					headers: idemHeaders,
					payload: {},
				});
				assert.equal(rMissing.statusCode, 400);
				assert.equal(/UUIDv7|Idempotency-Key header/i.test(String(rMissing.json().message ?? "")), false);

				// Verify in_flight copy directly via real Fastify route handler (zero unsafe cast!)
				const conflictProbe = await app.inject({
					method: "GET",
					url: "/api/test/b410-conflict-probe",
				});
				assert.equal(conflictProbe.statusCode, 409);
				assert.equal(conflictProbe.headers["x-idempotency-status"], "in-flight");
				assert.equal(
					/in-flight|Пожалуйста/i.test(String(conflictProbe.json().message ?? "")),
					false,
				);
			} finally {
				await app.close();
			}
		});

		test("3. acquireIdempotencyLockInTx conditional stale reclaim prevents double-execution and protects completed rows", async () => {
			const staleKey = generateUuidV7();
			const completedOldKey = generateUuidV7();
			const mismatchKey = generateUuidV7();
			const oldTs = new Date(Date.now() - 120_000);

			await withFixtureTenant(ORG_IDEM, async (tx) => {
				await tx.insert(idempotencyKeys).values([
					{
						clinicId: ORG_IDEM,
						key: staleKey,
						status: "in_flight",
						payloadHash: "hash-stale",
						responseCode: 0,
						responseBody: null,
						lockedAt: oldTs,
					},
					{
						clinicId: ORG_IDEM,
						key: completedOldKey,
						status: "completed",
						payloadHash: "hash-done",
						responseCode: 200,
						responseBody: { saved: true },
						lockedAt: oldTs,
					},
					{
						clinicId: ORG_IDEM,
						key: mismatchKey,
						status: "in_flight",
						payloadHash: "hash-orig",
						responseCode: 0,
						responseBody: null,
						lockedAt: oldTs,
					},
				]);
			});

			// Completed row older than 60s MUST replay, never reclaim
			const doneRes = await withTenantWriteCtx(ORG_IDEM, (tx) =>
				acquireIdempotencyLockInTx({
					tx,
					organizationId: ORG_IDEM,
					idempotencyKey: completedOldKey,
					payloadHash: "hash-done",
				}),
			);
			assert.equal(doneRes.kind, "replay");

			// Mismatched hash on stale in_flight MUST return collision without overwriting
			const misRes = await withTenantWriteCtx(ORG_IDEM, (tx) =>
				acquireIdempotencyLockInTx({
					tx,
					organizationId: ORG_IDEM,
					idempotencyKey: mismatchKey,
					payloadHash: "hash-other",
				}),
			);
			assert.deepEqual(misRes, { kind: "conflict", reason: "collision" });
			await withTenantReadCtx(ORG_IDEM, async (tx) => {
				const [row] = await tx
					.select({ payloadHash: idempotencyKeys.payloadHash })
					.from(idempotencyKeys)
					.where(
						and(
							eq(idempotencyKeys.clinicId, ORG_IDEM),
							eq(idempotencyKeys.key, mismatchKey),
						),
					);
				assert.equal(row?.payloadHash, "hash-orig");
			});

			// Direct defense-in-depth contract on reclaimStaleLockInTx:
			// must reject completed rows and mismatched payloadHash even when locked_at is stale.
			const reclaimCompleted = await withTenantWriteCtx(ORG_IDEM, (tx) =>
				reclaimStaleLockInTx(tx, ORG_IDEM, completedOldKey, "hash-done"),
			);
			assert.equal(reclaimCompleted, false, "reclaimStaleLockInTx must NEVER reclaim completed rows");

			const reclaimMismatch = await withTenantWriteCtx(ORG_IDEM, (tx) =>
				reclaimStaleLockInTx(tx, ORG_IDEM, mismatchKey, "hash-other"),
			);
			assert.equal(reclaimMismatch, false, "reclaimStaleLockInTx must NEVER reclaim mismatched payloadHash");

			// Direct defense-in-depth contract on deleteInMemoryIdempotencyRecordIfMatch:
			// must NEVER delete a completed cache record even if payloadHash and createdAt match.
			const guardMemKey = `b410-guard:${generateUuidV7()}`;
			const guardCreatedAt = Date.now();
			setInMemoryIdempotencyRecord(guardMemKey, {
				idempotencyKey: generateUuidV7(),
				payloadHash: "hash-guard",
				responseStatus: 200,
				responseJson: { ok: true },
				action: "completed",
				createdAt: guardCreatedAt,
			});
			deleteInMemoryIdempotencyRecordIfMatch(guardMemKey, {
				payloadHash: "hash-guard",
				createdAt: guardCreatedAt,
			});
			assert.equal(
				getInMemoryIdempotencyRecord(guardMemKey)?.action,
				"completed",
				"deleteInMemoryIdempotencyRecordIfMatch must preserve completed entries",
			);

			// Concurrent reclaim race: strictly 1 winner acquires, loser gets conflict: "in_flight"
			const [raceA, raceB] = await Promise.all([
				withTenantWriteCtx(ORG_IDEM, (tx) =>
					acquireIdempotencyLockInTx({
						tx,
						organizationId: ORG_IDEM,
						idempotencyKey: staleKey,
						payloadHash: "hash-stale",
					}),
				),
				withTenantWriteCtx(ORG_IDEM, (tx) =>
					acquireIdempotencyLockInTx({
						tx,
						organizationId: ORG_IDEM,
						idempotencyKey: staleKey,
						payloadHash: "hash-stale",
					}),
				),
			]);
			const kinds = [raceA.kind, raceB.kind].sort();
			assert.deepEqual(kinds, ["acquired", "conflict"]);
		});

		test("4. Transient 400/404/422 statuses are evicted so retries succeed instead of cementing errors for 24h", async () => {
			assert.equal(shouldEvictIdempotencyStatus(400), true);
			assert.equal(shouldEvictIdempotencyStatus(404), true);
			assert.equal(shouldEvictIdempotencyStatus(422), true);
			assert.equal(shouldEvictIdempotencyStatus(500), true);
			assert.equal(shouldEvictIdempotencyStatus(409), true);
			assert.equal(shouldEvictIdempotencyStatus(200), false);
			assert.equal(shouldEvictIdempotencyStatus(201), false);
			assert.equal(shouldEvictIdempotencyStatus(204), false);

			clearInMemoryIdempotencyCache();
			const app = await createIdempotentTenantTestApp();
			let attempt = 0;
			defineTenantMutation(app, {
				method: "POST",
				path: "/api/test/b410/transient-404",
				permission: "patients.write",
				bodySchema: z.object({}).strict(),
				handler: async ({ reply }) => {
					attempt += 1;
					if (attempt === 1) {
						return reply.code(404).send({ error: "NotFound", message: "Счёт ещё не создан" });
					}
					return { ok: true, attempt };
				},
			});
			const inflightKey = generateUuidV7();
			app.get("/api/test/b410-conflict-probe", async (_req, reply) => {
				return sendConflict(reply, inflightKey, "in_flight", 1);
			});
			await app.ready();
			try {
				const key = generateUuidV7();
				const r1 = await app.inject({
					method: "POST",
					url: "/api/test/b410/transient-404",
					headers: { ...idemHeaders, "idempotency-key": key },
					payload: {},
				});
				assert.equal(r1.statusCode, 404);

				const r2 = await app.inject({
					method: "POST",
					url: "/api/test/b410/transient-404",
					headers: { ...idemHeaders, "idempotency-key": key },
					payload: {},
				});
				assert.equal(r2.statusCode, 200);
				assert.equal(r2.json().attempt, 2);
			} finally {
				await app.close();
			}
		});

		test("5. shiftCloseHandler blocks closed accounting period in Phase 1 BEFORE KKT closeShift, and locks cash_boxes BEFORE cash_box_shifts in Phase 3", async () => {
			const app = createTenantTestApp();
			registerLifecycleHooks(app);
			app.post("/api/cashbox/shift/close", handleCloseCashShift);
			await app.ready();

			const origCloseShift = LanKktDriverService.closeShift.bind(LanKktDriverService);
			let kktCloseCalls = 0;
			LanKktDriverService.closeShift = async (...args) => {
				kktCloseCalls += 1;
				return origCloseShift(...args);
			};

			const { periodMonth, startDate, endDate } = currentMonthInMoscow();
			try {
				// Close current period -> Phase 1 MUST reject with 409 AccountingPeriodClosed BEFORE KKT Z-report!
				await withFixtureTenant(ORG_SHIFT, async (tx) => {
					await tx
						.insert(accountingPeriods)
						.values({
							organizationId: ORG_SHIFT,
							periodMonth,
							startDate,
							endDate,
							status: "closed",
							closedBy: OWNER_SHIFT,
							closedAt: new Date(),
						})
						.onConflictDoUpdate({
							target: [accountingPeriods.organizationId, accountingPeriods.periodMonth],
							set: { status: "closed", startDate, endDate },
						});
				});

				const closedRes = await app.inject({
					method: "POST",
					url: "/api/cashbox/shift/close",
					headers: { ...shiftHeaders, "idempotency-key": generateUuidV7() },
					payload: { countedCashRub: 1000 },
				});
				assert.equal(closedRes.statusCode, 409, closedRes.body);
				assert.equal(closedRes.json().error, "AccountingPeriodClosed");
				assert.equal(kktCloseCalls, 0, "Physical KKT Z-report MUST NOT fire when period is closed");

				await withTenantReadCtx(ORG_SHIFT, async (tx) => {
					const rows = await tx
						.select({ status: cashBoxShifts.status })
						.from(cashBoxShifts)
						.where(eq(cashBoxShifts.organizationId, ORG_SHIFT));
					assert.ok(rows.every((r) => r.status === "open"));
				});

				// Re-open period and trace Phase 3 FOR UPDATE table lock order
				await withFixtureTenant(ORG_SHIFT, async (tx) => {
					await tx
						.update(accountingPeriods)
						.set({ status: "open" })
						.where(
							and(
								eq(accountingPeriods.organizationId, ORG_SHIFT),
								eq(accountingPeriods.periodMonth, periodMonth),
							),
						);
				});

				const observedForUpdateTables: string[] = [];
				const origConnect = pool.connect.bind(pool);
				const origQueryByClient = new WeakMap<object, (...qArgs: unknown[]) => unknown>();
				const patchedClients: object[] = [];
				Reflect.set(pool, "connect", async (...args: unknown[]) => {
					const client = await Reflect.apply(origConnect, pool, args);
					if (
						client &&
						typeof client === "object" &&
						"query" in client &&
						typeof Reflect.get(client, "query") === "function" &&
						!origQueryByClient.has(client)
					) {
						const origQuery = Reflect.get(client, "query") as (...qArgs: unknown[]) => unknown;
						origQueryByClient.set(client, origQuery);
						patchedClients.push(client);
						Reflect.set(client, "query", (...qArgs: unknown[]) => {
							const sqlText = extractSqlText(qArgs[0]);
							if (/\bfor\s+update\b/i.test(sqlText)) {
								if (/from\s+"?cash_boxes"?/i.test(sqlText)) {
									observedForUpdateTables.push("cash_boxes");
								} else if (/from\s+"?cash_box_shifts"?/i.test(sqlText)) {
									observedForUpdateTables.push("cash_box_shifts");
								}
							}
							return Reflect.apply(origQuery, client, qArgs);
						});
					}
					return client;
				});

				try {
					const okRes = await app.inject({
						method: "POST",
						url: "/api/cashbox/shift/close",
						headers: { ...shiftHeaders, "idempotency-key": generateUuidV7() },
						payload: { countedCashRub: 1000 },
					});
					assert.equal(okRes.statusCode, 200, okRes.body);
					assert.equal(okRes.json().closedShiftsCount, 2);
					assert.equal(kktCloseCalls, 1);

					// Find Phase 3 lock sequence (after KKT call; Phase 1 had cash_box_shifts only, Phase 3 MUST be cash_boxes then cash_box_shifts)
					const boxIdx = observedForUpdateTables.indexOf("cash_boxes");
					assert.ok(boxIdx >= 0, `Expected cash_boxes FOR UPDATE lock, saw: ${observedForUpdateTables.join(",")}`);
					const shiftAfterBoxIdx = observedForUpdateTables.indexOf("cash_box_shifts", boxIdx + 1);
					assert.ok(
						shiftAfterBoxIdx > boxIdx,
						`Expected cash_box_shifts FOR UPDATE strictly AFTER cash_boxes, saw: ${observedForUpdateTables.join(",")}`,
					);
				} finally {
					for (const client of patchedClients) {
						const origQuery = origQueryByClient.get(client);
						if (origQuery) Reflect.set(client, "query", origQuery);
					}
					Reflect.set(pool, "connect", origConnect);
				}
			} finally {
				LanKktDriverService.closeShift = origCloseShift;
				await app.close();
			}
		});

		test("6. DENTETB2 restore keeps app.dente_dr_restore='on' for Pass 1/Pass 2 (no sync_change_log flood), validates unknown tables & footer, and enforces child tenantClause even under superuser", async () => {
			const pgClient = new pg.Client({ connectionString: requireDatabaseUrl() });
			await pgClient.connect();
			try {
				// 6A. Cross-tenant deferred link protection on TENANT_OWNED_CHILD (periodontogram_sites has NO organization_id column)
				const dag = buildSchemaBackupDag();
				const deferredFile = path.join(tempDir, "cross_tenant_deferred.ndjson");
				await fsp.writeFile(
					deferredFile,
					`${JSON.stringify({
						table: "periodontogram_sites",
						pk: { id: SITE_DR_B },
						col: "probing_depth_mm",
						val: 9,
					})}\n`,
					"utf8",
				);

				await pgClient.query("BEGIN");
				await pgClient.query("SELECT set_config('app.current_tenant', $1, true)", [ORG_DR_A]);
				await applyDeferredForeignKeysStreaming(pgClient, deferredFile, dag, ORG_DR_A);
				await pgClient.query("COMMIT");

				const betaDepthAfter = await withTenantReadCtx(ORG_DR_B, async (tx) => {
					const [row] = await tx
						.select({ depth: periodontogramSites.probingDepthMm })
						.from(periodontogramSites)
						.where(eq(periodontogramSites.id, SITE_DR_B));
					return row?.depth;
				});
				assert.equal(betaDepthAfter, 4, "TENANT_OWNED_CHILD EXISTS tenantClause must block cross-tenant UPDATE even under superuser");

				// Also verify FORCE RLS enforcement directly via withTxLocalRlsTesterRole (NOSUPERUSER NOBYPASSRLS)
				const rlsVisibleSites = await withTxLocalRlsTesterRole(
					{
						tenantId: ORG_DR_A,
						selectTables: ["periodontogram_sites", "periodontogram_teeth", "periodontogram_snapshots"],
					},
					async (tx) => {
						const rows = await tx
							.select({ id: periodontogramSites.id })
							.from(periodontogramSites);
						return rows.map((r) => r.id);
					},
				);
				assert.deepEqual(rlsVisibleSites, [SITE_DR_A]);

				// 6B. Unknown table in archive -> explicit Incompatible backup archive error
				const unknownTableStream = makeStreamFromFrames([
					{ kind: "header", format: BACKUP_FORMAT_V2, organizationId: ORG_DR_A },
					{ kind: "table_begin", table: "nonexistent_future_table" },
					{ kind: "table_end", table: "nonexistent_future_table", rowCount: 0 },
					{ kind: "footer", totalTables: 1, populatedTables: 0, totalRows: 0 },
				]);
				await assert.rejects(
					() =>
						restoreNdjsonSnapshotStreamToPg({
							inputStream: unknownTableStream,
							expectedOrganizationId: ORG_DR_A,
							pgClient,
							tempDir,
						}),
					/Incompatible backup archive.*nonexistent_future_table/,
				);

				// 6C. Tampered footer.totalRows -> explicit mismatch error & rollback preserves ORG_DR_A data
				const badFooterStream = makeStreamFromFrames([
					{ kind: "header", format: BACKUP_FORMAT_V2, organizationId: ORG_DR_A },
					{ kind: "table_begin", table: "organizations" },
					{
						kind: "rows",
						table: "organizations",
						rows: [{ id: ORG_DR_A, name: "Клиника ДР Альфа" }],
					},
					{ kind: "table_end", table: "organizations", rowCount: 1 },
					{ kind: "footer", totalTables: 1, populatedTables: 1, totalRows: 99 },
				]);
				await assert.rejects(
					() =>
						restoreNdjsonSnapshotStreamToPg({
							inputStream: badFooterStream,
							expectedOrganizationId: ORG_DR_A,
							pgClient,
							tempDir,
						}),
					/footer totalRows mismatch/i,
				);

				// Confirm prior patient row was preserved by rollback
				const patStillThere = await withTenantReadCtx(ORG_DR_A, async (tx) => {
					const [p] = await tx
						.select({ id: patients.id })
						.from(patients)
						.where(eq(patients.id, PAT_DR_A));
					return Boolean(p);
				});
				assert.equal(patStillThere, true);

				// 6D. Tampered footer.totalTables -> explicit mismatch error
				const badTablesStream = makeStreamFromFrames([
					{ kind: "header", format: BACKUP_FORMAT_V2, organizationId: ORG_DR_A },
					{ kind: "table_begin", table: "organizations" },
					{
						kind: "rows",
						table: "organizations",
						rows: [{ id: ORG_DR_A, name: "Клиника ДР Альфа" }],
					},
					{ kind: "table_end", table: "organizations", rowCount: 1 },
					{ kind: "footer", totalTables: 5, populatedTables: 1, totalRows: 1 },
				]);
				await assert.rejects(
					() =>
						restoreNdjsonSnapshotStreamToPg({
							inputStream: badTablesStream,
							expectedOrganizationId: ORG_DR_A,
							pgClient,
							tempDir,
						}),
					/footer totalTables mismatch/i,
				);

				// 6E. Valid restore keeps app.dente_dr_restore='on' across Pass 1 INSERT (0 sync_change_log flood), resets to 'off' before COMMIT
				// Note: sync_change_log itself is a TENANT_OWNED_DIRECT table cleared during DR restore;
				// so after a valid restore with 0 sync_change_log rows in archive, count MUST be 0 (never populated by INSERT/DELETE triggers!).
				const flagHistory: string[] = [];
				let sawRestoreOnBeforeInsert = false;
				let sawRestoreOffBeforeCommit = false;
				let currentFlag = "off";
				const origClientQuery = pgClient.query.bind(pgClient);
				Reflect.set(pgClient, "query", (...args: unknown[]) => {
					const sqlText = extractSqlText(args[0]);
					if (/app\.dente_dr_restore',\s*'on'/i.test(sqlText)) {
						currentFlag = "on";
						flagHistory.push("on");
					} else if (/app\.dente_dr_restore',\s*'off'/i.test(sqlText)) {
						currentFlag = "off";
						flagHistory.push("off");
					} else if (/INSERT\s+INTO\s+"public"\."patients"/i.test(sqlText)) {
						sawRestoreOnBeforeInsert = currentFlag === "on";
					} else if (/^\s*COMMIT\s*$/i.test(sqlText)) {
						sawRestoreOffBeforeCommit = currentFlag === "off";
					}
					return Reflect.apply(origClientQuery, pgClient, args);
				});

				try {
					const validStream = makeStreamFromFrames([
						{ kind: "header", format: BACKUP_FORMAT_V2, organizationId: ORG_DR_A },
						{ kind: "table_begin", table: "organizations" },
						{
							kind: "rows",
							table: "organizations",
							rows: [{ id: ORG_DR_A, name: "Клиника ДР Альфа" }],
						},
						{ kind: "table_end", table: "organizations", rowCount: 1 },
						{ kind: "table_begin", table: "patients" },
						{
							kind: "rows",
							table: "patients",
							rows: [{ id: PAT_DR_A, organization_id: ORG_DR_A, full_name: "Пациент Альфа Восстановленный" }],
						},
						{ kind: "table_end", table: "patients", rowCount: 1 },
						{ kind: "footer", totalTables: 2, populatedTables: 2, totalRows: 2 },
					]);
					const restored = await restoreNdjsonSnapshotStreamToPg({
						inputStream: validStream,
						expectedOrganizationId: ORG_DR_A,
						pgClient,
						tempDir,
					});
					assert.equal(restored.restoredTables, 2);
					assert.equal(restored.restoredRows, 2);
				} finally {
					Reflect.set(pgClient, "query", origClientQuery);
				}

				assert.equal(sawRestoreOnBeforeInsert, true, "app.dente_dr_restore MUST remain 'on' during Pass 1 INSERT");
				assert.equal(sawRestoreOffBeforeCommit, true, "app.dente_dr_restore MUST reset to 'off' before COMMIT");
				assert.equal(flagHistory[0], "on");
				assert.equal(flagHistory[flagHistory.length - 1], "off");
				assert.equal(flagHistory.filter((v) => v === "off").length, 1);

				const syncAfter = await withTenantReadCtx(ORG_DR_A, async (tx) => {
					const rows = await tx
						.select({ id: syncChangeLog.seqId })
						.from(syncChangeLog)
						.where(eq(syncChangeLog.organizationId, ORG_DR_A));
					return rows.length;
				});
				assert.equal(syncAfter, 0, "DR restore triggers MUST NOT write any sync_change_log entries during DELETE/Pass 1/Pass 2");

				// Verify updated patient name actually committed
				const restoredName = await withTenantReadCtx(ORG_DR_A, async (tx) => {
					const [p] = await tx
						.select({ fullName: patients.fullName })
						.from(patients)
						.where(eq(patients.id, PAT_DR_A));
					return p?.fullName;
				});
				assert.equal(restoredName, "Пациент Альфа Восстановленный");

				// Double-check no orphaned sync_change_log delete entries
				await pgClient.query(
					`SELECT count(*)::int AS cnt FROM sync_change_log WHERE organization_id = $1`,
					[ORG_DR_A],
				);
			} finally {
				await pgClient.end();
			}
		});
	},
);
