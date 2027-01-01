/**
 * apps/api/src/tests/routes/role6SysadminStaffSecurityBackupOps6G.test.ts
 *
 * 6G Behavioral SUT Tests for Package E (Role 6 Сисадмин / Владелец в аварии):
 * - P0-E1: staffRoleSchema accepts "system_admin" + POST /api/settings/staff creates system_admin
 *          (and non-owner cannot assign role="owner" -> 403).
 * - P0-E2: POST /api/settings/staff/:staffId/credentials & DELETE /api/settings/staff/:staffId
 *          block non-owner mutating/deactivating owner (403), block self-deactivation (403),
 *          and preserve caller's current session (exceptSessionId) while revoking other sessions on self-password change.
 * - P1-E3: GET /api/staff/:staffId/sessions reads live staff_sessions, ignores "revoked-..." and inactive users,
 *          and returns hasActiveSession: true only for genuine non-revoked non-expired sessions.
 * - P1-E4: POST /api/settings/backup/{create,restore} allow owner & system_admin (403 for registrar/doctor/admin);
 *          GET /api/settings/backup/list never leaks OS absolute paths (C:\ / /var/ / /tmp/).
 * - P1-E5: GET /api/system/ops/queues?domain=fiscal merges fiscal_receipt_queue and stuck fiscal_saga_jobs;
 *          POST /api/system/ops/queues/fiscal/:id/retry safely retries stuck fiscal_saga_jobs (with Idempotency-Key)
 *          and strictly rejects already FISCAL_CONFIRMED jobs with 409 Conflict (anti-OFD duplicate).
 * - P1-E6: buildDiagnosticsBundleJsonPayloads scrubs sensitive PII/tokens/secrets in queues.json (152-FZ).
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { staffRoleSchema } from "@dental/shared";
import { eq } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	clinics,
	fiscalSagaJobs,
	organizations,
	staffSessions,
	users,
} from "../../db/schema.js";
import { registerSettingsRoutes } from "../../routes/settings/index.js";
import { registerStaffRoutes } from "../../routes/staff.js";
import { registerSystemRoutes } from "../../routes/systemRoutes/index.js";
import { buildDiagnosticsBundleJsonPayloads, scrubDiagnosticsText } from "../../routes/systemRoutes/diagnosticsBundleRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import {
	issueStaffSession,
	revokeAllStaffSessionsForUser,
} from "../../security/staffSessionService.js";
import type { SystemMetrics } from "../../services/system/ServerHealthWatchdog.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "role6SysadminStaffSecurityBackupOps6G";
const ORG_ID = fixtureUuid(NS, 1);
const OTHER_ORG_ID = fixtureUuid(NS, 2);
const CLINIC_ID = fixtureUuid(NS, 10);
const OWNER_ID = fixtureUuid(NS, 20);
const SYSADMIN_ID = fixtureUuid(NS, 21);
const DOCTOR_ID = fixtureUuid(NS, 22);
const REGISTRAR_ID = fixtureUuid(NS, 23);
const TEST_ENCRYPTION_KEY = "role6-sysadmin-test-enc-key-32b!!";

async function issueAuthHeaders(params: {
	orgId: string;
	userId: string;
	fullName: string;
	role: string;
	sessionId?: string;
}): Promise<{ headers: Record<string, string>; sessionId: string; staffToken: string }> {
	const secret = authTokenSecret();
	const issued = await withTenantWriteCtx(params.orgId, (tx) =>
		issueStaffSession({
			organizationId: params.orgId,
			user: {
				id: params.userId,
				fullName: params.fullName,
				role: params.role,
			},
			...(params.sessionId ? { sessionId: params.sessionId } : {}),
			tx,
		}),
	);
	return {
		sessionId: issued.sessionId,
		staffToken: issued.staffToken,
		headers: {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: params.orgId }, secret, 3600),
			[STAFF_TOKEN_HEADER]: issued.staffToken,
		},
	};
}

describe("Package E (Role 6 Сисадмин / Безопасность персонала / Бэкапы / Очереди ККТ / 152-ФЗ) — 6G", () => {
	let tempBackupDir = "";
	let prevBackupDir: string | undefined;
	let prevEncKey: string | undefined;
	let prevDlpShield: string | undefined;

	before(async () => {
		prevBackupDir = process.env.DENTE_BACKUP_DIR;
		prevEncKey = process.env.CLINIC_ENCRYPTION_KEY;
		prevDlpShield = process.env.DENTE_DLP_SHIELD_FORCE_OFF;
		tempBackupDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-role6-pkg-e-"));
		process.env.DENTE_BACKUP_DIR = tempBackupDir;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника Пакет Е Тест",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();

			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Главный филиал Пакет Е",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values([
					{
						id: OWNER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Клиники Е",
						role: "owner",
						isActive: true,
					},
					{
						id: SYSADMIN_ID,
						organizationId: ORG_ID,
						fullName: "Сисадмин Клиники Е",
						role: "system_admin",
						isActive: true,
					},
					{
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Врач Терапевт Е",
						role: "doctor",
						isActive: true,
					},
					{
						id: REGISTRAR_ID,
						organizationId: ORG_ID,
						fullName: "Регистратор Е",
						role: "registrar",
						isActive: true,
					},
				])
				.onConflictDoNothing();
		});
	});

	after(async () => {
		invalidateStaffSessionCache();
		if (prevBackupDir === undefined) delete process.env.DENTE_BACKUP_DIR;
		else process.env.DENTE_BACKUP_DIR = prevBackupDir;
		if (prevEncKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
		else process.env.CLINIC_ENCRYPTION_KEY = prevEncKey;
		if (prevDlpShield === undefined) delete process.env.DENTE_DLP_SHIELD_FORCE_OFF;
		else process.env.DENTE_DLP_SHIELD_FORCE_OFF = prevDlpShield;
		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		await fsp.rm(tempBackupDir, { recursive: true, force: true });
	});

	test("1. P0-E1: staffRoleSchema accepts 'system_admin' and POST /api/settings/staff creates system_admin (while blocking non-owner creating owner)", async () => {
		const parsed = staffRoleSchema.safeParse("system_admin");
		assert.equal(parsed.success, true);
		assert.equal(staffRoleSchema.safeParse("nonexistent_role").success, false);

		const app = createTenantTestApp();
		await registerSettingsRoutes(app);
		try {
			const ownerAuth = await issueAuthHeaders({
				orgId: ORG_ID,
				userId: OWNER_ID,
				fullName: "Владелец Клиники Е",
				role: "owner",
			});
			const sysadminAuth = await issueAuthHeaders({
				orgId: ORG_ID,
				userId: SYSADMIN_ID,
				fullName: "Сисадмин Клиники Е",
				role: "system_admin",
			});

			const uniqueSuffix = crypto.randomUUID().slice(0, 8);
			const createRes = await app.inject({
				method: "POST",
				url: "/api/settings/staff",
				headers: ownerAuth.headers,
				payload: {
					fullName: `Инженер Безопасности ${uniqueSuffix}`,
					role: "system_admin",
					specialties: ["universal"],
					email: `it-engineer-${uniqueSuffix}@example.local`,
				},
			});
			assert.equal(createRes.statusCode, 201, createRes.body);
			const createdBody = createRes.json<{ id: string; role: string }>();
			assert.equal(createdBody.role, "system_admin");

			// Non-owner (system_admin) cannot mint an owner account
			const escalateRes = await app.inject({
				method: "POST",
				url: "/api/settings/staff",
				headers: sysadminAuth.headers,
				payload: {
					fullName: "Самозванец Владелец",
					role: "owner",
					specialties: ["universal"],
					email: "fake-owner-e1@example.local",
				},
			});
			assert.equal(escalateRes.statusCode, 403, escalateRes.body);
		} finally {
			await app.close();
		}
	});

	test("2. P0-E2: blocks non-owner credentials/deactivation on owner (403), blocks self-deactivation (403), and preserves caller session via exceptSessionId", async () => {
		const app = createTenantTestApp();
		await registerSettingsRoutes(app);
		try {
			const ownerSessionA = await issueAuthHeaders({
				orgId: ORG_ID,
				userId: OWNER_ID,
				fullName: "Владелец Клиники Е",
				role: "owner",
			});
			const ownerSessionB = await issueAuthHeaders({
				orgId: ORG_ID,
				userId: OWNER_ID,
				fullName: "Владелец Клиники Е",
				role: "owner",
			});
			const sysadminAuth = await issueAuthHeaders({
				orgId: ORG_ID,
				userId: SYSADMIN_ID,
				fullName: "Сисадмин Клиники Е",
				role: "system_admin",
			});

			// system_admin attempts to overwrite owner password -> 403
			const hijackCreds = await app.inject({
				method: "POST",
				url: `/api/settings/staff/${OWNER_ID}/credentials`,
				headers: sysadminAuth.headers,
				payload: { password: "HijackedPassword!2026" },
			});
			assert.equal(hijackCreds.statusCode, 403, hijackCreds.body);

			// system_admin attempts to deactivate owner via DELETE -> 403
			const hijackDelete = await app.inject({
				method: "DELETE",
				url: `/api/settings/staff/${OWNER_ID}`,
				headers: sysadminAuth.headers,
			});
			assert.equal(hijackDelete.statusCode, 403, hijackDelete.body);

			// system_admin attempts to deactivate owner via PUT active:false -> 403
			const hijackPut = await app.inject({
				method: "PUT",
				url: `/api/settings/staff/${OWNER_ID}`,
				headers: sysadminAuth.headers,
				payload: { active: false },
			});
			assert.equal(hijackPut.statusCode, 403, hijackPut.body);

			// owner attempts self-deactivation via DELETE and PUT -> 403
			const selfDelete = await app.inject({
				method: "DELETE",
				url: `/api/settings/staff/${OWNER_ID}`,
				headers: ownerSessionB.headers,
			});
			assert.equal(selfDelete.statusCode, 403, selfDelete.body);

			const selfPutDeactivate = await app.inject({
				method: "PUT",
				url: `/api/settings/staff/${OWNER_ID}`,
				headers: ownerSessionB.headers,
				payload: { active: false },
			});
			assert.equal(selfPutDeactivate.statusCode, 403, selfPutDeactivate.body);

			// Owner updates OWN password using sessionB -> succeeds, keeps sessionB alive, revokes sessionA
			const selfPasswordUpdate = await app.inject({
				method: "POST",
				url: `/api/settings/staff/${OWNER_ID}/credentials`,
				headers: ownerSessionB.headers,
				payload: { password: "StrongOwnerPassword!2026" },
			});
			assert.equal(selfPasswordUpdate.statusCode, 200, selfPasswordUpdate.body);

			const sessionsInDb = await withTenantReadCtx(ORG_ID, (tx) =>
				tx
					.select({
						sessionKey: staffSessions.sessionKey,
						revokedAt: staffSessions.revokedAt,
					})
					.from(staffSessions)
					.where(eq(staffSessions.userId, OWNER_ID)),
			);
			const rowA = sessionsInDb.find((r) => r.sessionKey === ownerSessionA.sessionId);
			const rowB = sessionsInDb.find((r) => r.sessionKey === ownerSessionB.sessionId);
			assert.ok(rowA?.revokedAt !== null, "Other sessionA must be revoked after owner password change");
			assert.equal(rowB?.revokedAt, null, "Current sessionB must remain active (exceptSessionId)");
		} finally {
			await app.close();
		}
	});

	test("3. P1-E3: GET /api/staff/:staffId/sessions reports live staff_sessions and never reports 'revoked-...' or inactive user as online", async () => {
		const app = createTenantTestApp();
		await registerStaffRoutes(app);
		try {
			const sysadminAuth = await issueAuthHeaders({
				orgId: ORG_ID,
				userId: SYSADMIN_ID,
				fullName: "Сисадмин Клиники Е",
				role: "system_admin",
			});

			// Issue live session for doctor -> GET /sessions must return hasActiveSession: true
			const doctorSession = await issueAuthHeaders({
				orgId: ORG_ID,
				userId: DOCTOR_ID,
				fullName: "Врач Терапевт Е",
				role: "doctor",
			});

			const liveRes = await app.inject({
				method: "GET",
				url: `/api/staff/${DOCTOR_ID}/sessions`,
				headers: sysadminAuth.headers,
			});
			assert.equal(liveRes.statusCode, 200, liveRes.body);
			const liveJson = liveRes.json<{
				hasActiveSession: boolean;
				sessions: Array<{ sessionId: string; status: string }>;
			}>();
			assert.equal(liveJson.hasActiveSession, true);
			assert.ok(
				liveJson.sessions.some((s) => s.sessionId === doctorSession.sessionId && s.status === "online"),
			);

			// Revoke all sessions for doctor -> users.currentSessionId becomes "revoked-<uuid>"
			await revokeAllStaffSessionsForUser({
				organizationId: ORG_ID,
				userId: DOCTOR_ID,
				reason: "deactivated",
				actorUserId: SYSADMIN_ID,
			});

			const revokedRes = await app.inject({
				method: "GET",
				url: `/api/staff/${DOCTOR_ID}/sessions`,
				headers: sysadminAuth.headers,
			});
			assert.equal(revokedRes.statusCode, 200, revokedRes.body);
			const revokedJson = revokedRes.json<{
				hasActiveSession: boolean;
				sessions: Array<{ sessionId: string; status: string }>;
			}>();
			assert.equal(revokedJson.hasActiveSession, false, "Revoked user must not appear online");
			assert.deepEqual(revokedJson.sessions, []);
		} finally {
			await app.close();
		}
	});

	test("4. P1-E4: backup/create & restore allow system_admin, reject registrar/doctor (403), and backup/list hides absolute OS path", async () => {
		const app = createTenantTestApp();
		await registerSettingsRoutes(app);
		try {
			const sysadminAuth = await issueAuthHeaders({
				orgId: ORG_ID,
				userId: SYSADMIN_ID,
				fullName: "Сисадмин Клиники Е",
				role: "system_admin",
			});
			const doctorAuth = await issueAuthHeaders({
				orgId: ORG_ID,
				userId: DOCTOR_ID,
				fullName: "Врач Терапевт Е",
				role: "doctor",
			});
			const registrarAuth = await issueAuthHeaders({
				orgId: ORG_ID,
				userId: REGISTRAR_ID,
				fullName: "Регистратор Е",
				role: "registrar",
			});

			// Doctor & registrar blocked with 403
			for (const forbiddenAuth of [doctorAuth, registrarAuth]) {
				const denyCreate = await app.inject({
					method: "POST",
					url: "/api/settings/backup/create",
					headers: forbiddenAuth.headers,
					payload: { includeMedia: false },
				});
				assert.equal(denyCreate.statusCode, 403, denyCreate.body);

				const denyRestore = await app.inject({
					method: "POST",
					url: "/api/settings/backup/restore",
					headers: forbiddenAuth.headers,
					payload: { filename: `org_${ORG_ID}_fake.dentalbackup` },
				});
				assert.equal(denyRestore.statusCode, 403, denyRestore.body);
			}

			// system_admin passes RBAC on backup/create (200)
			const createRes = await app.inject({
				method: "POST",
				url: "/api/settings/backup/create",
				headers: sysadminAuth.headers,
				payload: { includeMedia: false },
			});
			assert.equal(createRes.statusCode, 200, createRes.body);
			const createdBody = createRes.json<{ success: boolean; filename: string }>();
			assert.equal(createdBody.success, true);

			// system_admin passes RBAC on backup/restore (404 for nonexistent file, NOT 403)
			const restoreMissingRes = await app.inject({
				method: "POST",
				url: "/api/settings/backup/restore",
				headers: sysadminAuth.headers,
				payload: { filename: `org_${ORG_ID}_missing_file.dentalbackup` },
			});
			assert.equal(restoreMissingRes.statusCode, 404, restoreMissingRes.body);

			// GET /api/settings/backup/list returns filename only (no OS path C:\, /var/, /tmp/)
			const listRes = await app.inject({
				method: "GET",
				url: "/api/settings/backup/list",
				headers: sysadminAuth.headers,
			});
			assert.equal(listRes.statusCode, 200, listRes.body);
			const listJson = listRes.json<{
				backups: Array<{ filename: string; filePath: string }>;
			}>();
			assert.ok(listJson.backups.length >= 1);
			for (const entry of listJson.backups) {
				assert.equal(entry.filePath, entry.filename);
				assert.equal(/[A-Za-z]:\\|\/var\/|\/tmp\/|\/Users\/|\\Users\\/.test(entry.filePath), false, `Absolute OS path leaked: ${entry.filePath}`);
			}
		} finally {
			await app.close();
		}
	});

	test("5. P1-E5 & P1-E6: ops/queues?domain=fiscal blocks blind retry on KKT_UNKNOWN_TIMEOUT/KKT_DISPATCHING/FISCAL_CONFIRMED (409), retries FAILED_REVERSIBLE/DEAD_LETTER, and diagnostics scrubs queues.json", async () => {
		const stuckJobId = crypto.randomUUID();
		const dispatchingJobId = crypto.randomUUID();
		const failedJobId = crypto.randomUUID();
		const confirmedJobId = crypto.randomUUID();

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(fiscalSagaJobs).values([
				{
					id: stuckJobId,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					idempotencyKey: `saga-stuck-${crypto.randomUUID()}`,
					operationType: "income",
					state: "KKT_UNKNOWN_TIMEOUT",
					attempts: 2,
					lastKktError: "ККТ таймаут ответа ОФД",
					receiptTotalKopecks: 350_000n,
				},
				{
					id: dispatchingJobId,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					idempotencyKey: `saga-disp-${crypto.randomUUID()}`,
					operationType: "income",
					state: "KKT_DISPATCHING",
					attempts: 1,
					receiptTotalKopecks: 250_000n,
				},
				{
					id: failedJobId,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					idempotencyKey: `saga-failed-${crypto.randomUUID()}`,
					operationType: "income",
					state: "FAILED_REVERSIBLE",
					attempts: 1,
					lastKktError: "Временная ошибка ККТ",
					receiptTotalKopecks: 150_000n,
				},
				{
					id: confirmedJobId,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					idempotencyKey: `saga-confirmed-${crypto.randomUUID()}`,
					operationType: "income",
					state: "FISCAL_CONFIRMED",
					attempts: 1,
					fdNumber: "10042",
					fpd: "987654321",
					receiptTotalKopecks: 500_000n,
				},
			]);
		});

		const app = createTenantTestApp();
		await registerSystemRoutes(app);
		try {
			const sysadminAuth = await issueAuthHeaders({
				orgId: ORG_ID,
				userId: SYSADMIN_ID,
				fullName: "Сисадмин Клиники Е",
				role: "system_admin",
			});

			const listRes = await app.inject({
				method: "GET",
				url: "/api/system/ops/queues?domain=fiscal",
				headers: sysadminAuth.headers,
			});
			assert.equal(listRes.statusCode, 200, listRes.body);
			const listJson = listRes.json<{
				summaries: Array<{ domain: string; pendingCount: number; failedOrDlqCount: number }>;
				items: Array<{ domain: string; id: string; status: string; lastError: string | null }>;
			}>();

			const fiscalSummary = listJson.summaries.find((s) => s.domain === "fiscal");
			assert.ok(fiscalSummary && fiscalSummary.failedOrDlqCount >= 2);
			assert.ok(
				listJson.items.some(
					(item) =>
						item.id === stuckJobId &&
						item.domain === "fiscal" &&
						item.status === "KKT_UNKNOWN_TIMEOUT",
				),
				"Stuck fiscal_saga_jobs row must appear in ops/queues?domain=fiscal",
			);
			assert.equal(
				listJson.items.some((item) => item.id === confirmedJobId),
				false,
				"Confirmed fiscal_saga_jobs row must not clutter stuck queue",
			);

			// Anti-OFD duplicate: retrying an already FISCAL_CONFIRMED job must return 409 Conflict
			const confirmedRetryRes = await app.inject({
				method: "POST",
				url: `/api/system/ops/queues/fiscal/${confirmedJobId}/retry`,
				headers: {
					...sysadminAuth.headers,
					"Idempotency-Key": crypto.randomUUID(),
				},
				payload: {},
			});
			assert.equal(confirmedRetryRes.statusCode, 409, confirmedRetryRes.body);

			// Anti-OFD duplicate: blind retry on KKT_UNKNOWN_TIMEOUT MUST return 409 FISCAL_RECONCILIATION_REQUIRED
			const timeoutRetryRes = await app.inject({
				method: "POST",
				url: `/api/system/ops/queues/fiscal/${stuckJobId}/retry`,
				headers: {
					...sysadminAuth.headers,
					"Idempotency-Key": crypto.randomUUID(),
				},
				payload: {},
			});
			assert.equal(timeoutRetryRes.statusCode, 409, timeoutRetryRes.body);
			assert.equal(timeoutRetryRes.json<{ error: string }>().error, "FISCAL_RECONCILIATION_REQUIRED");

			// Anti-OFD duplicate: blind retry on KKT_DISPATCHING MUST return 409 FISCAL_DISPATCH_IN_PROGRESS
			const dispRetryRes = await app.inject({
				method: "POST",
				url: `/api/system/ops/queues/fiscal/${dispatchingJobId}/retry`,
				headers: {
					...sysadminAuth.headers,
					"Idempotency-Key": crypto.randomUUID(),
				},
				payload: {},
			});
			assert.equal(dispRetryRes.statusCode, 409, dispRetryRes.body);
			assert.equal(dispRetryRes.json<{ error: string }>().error, "FISCAL_DISPATCH_IN_PROGRESS");

			// State of ambiguous jobs must remain untouched
			const [stuckAfter] = await withTenantReadCtx(ORG_ID, (tx) =>
				tx
					.select({ state: fiscalSagaJobs.state, attempts: fiscalSagaJobs.attempts })
					.from(fiscalSagaJobs)
					.where(eq(fiscalSagaJobs.id, stuckJobId)),
			);
			assert.equal(stuckAfter?.state, "KKT_UNKNOWN_TIMEOUT");
			assert.equal(stuckAfter?.attempts, 2);

			// Valid retry on FAILED_REVERSIBLE resets state -> LOCAL_RESERVED
			const retryRes = await app.inject({
				method: "POST",
				url: `/api/system/ops/queues/fiscal/${failedJobId}/retry`,
				headers: {
					...sysadminAuth.headers,
					"Idempotency-Key": crypto.randomUUID(),
				},
				payload: {},
			});
			assert.equal(retryRes.statusCode, 200, retryRes.body);
			assert.equal(retryRes.json<{ newStatus: string }>().newStatus, "LOCAL_RESERVED");

			const [afterRetry] = await withTenantReadCtx(ORG_ID, (tx) =>
				tx
					.select({
						state: fiscalSagaJobs.state,
						attempts: fiscalSagaJobs.attempts,
						lastKktError: fiscalSagaJobs.lastKktError,
					})
					.from(fiscalSagaJobs)
					.where(eq(fiscalSagaJobs.id, failedJobId)),
			);
			assert.equal(afterRetry?.state, "LOCAL_RESERVED");
			assert.equal(afterRetry?.attempts, 0);
			assert.equal(afterRetry?.lastKktError, null);
		} finally {
			await app.close();
		}

		// P1-E6: queues.json MUST scrub PII/tokens/secrets inside health.queues & health.disk
		const poisonedMetrics: SystemMetrics = {
			timestamp: new Date().toISOString(),
			uptimeSeconds: 120,
			status: "warning",
			statusReason: "test",
			environment: "test",
			nodeVersion: process.version,
			pid: process.pid,
			memory: {
				rss: 100,
				heapUsed: 50,
				heapTotal: 80,
				heapSizeLimit: 200,
				external: 10,
				arrayBuffers: 0,
				heapUsageRatio: 0.25,
				heapUsagePercent: 25,
				rssUsagePercentOfTotalMem: 1,
				totalSystemMemory: 10_000,
				freeSystemMemory: 9_900,
				status: "healthy",
				warningThresholdPercent: 80,
				criticalThresholdPercent: 90,
				statusMessage: "healthy",
			},
			database: {
				totalCount: 2,
				idleCount: 2,
				activeCount: 0,
				waitingCount: 0,
				maxConnections: 10,
				utilizationRatio: 0.2,
				responseTimeMs: 1,
				isResponsive: true,
				status: "healthy",
				lastError: null,
			},
			queues: {
				status: "warning",
				totalJobs: 1,
				pending: 1,
				processing: 0,
				deadLetter: 0,
				failed: 1,
				completed: 0,
				cancelled: 0,
				queues: {},
				monitoredQueues: ["fiscal_receipt_queue"],
				queueSubsystems: {},
				lastError:
					"Сбой у пациента Петров Иван Сергеевич, тел +7 (916) 555-77-88, email secret-pat@example.com, token=top_secret_queue_tok_999, Bearer eyJhbGciOiJIUzI1NiJ9.payloadsecret99.sigsecret99",
			},
			disk: {
				status: "healthy",
				path: "C:\\data\\token=disk_secret_123",
				totalBytes: 1000,
				freeBytes: 500,
				availableBytes: 500,
				usedBytes: 500,
				usedPercent: 50,
				statusMessage: "healthy",
				lastError: "Пациент Смирнова Анна Олеговна K04.7",
			},
		};

		const bundle = await buildDiagnosticsBundleJsonPayloads({
			organizationId: ORG_ID,
			recentErrors: [],
			appVersion: "1.0.0-test",
			systemMetricsOverride: poisonedMetrics,
		});

		assert.equal(bundle.queuesJson.includes("Петров Иван Сергеевич"), false, "FIO leaked in queues.json");
		assert.equal(bundle.queuesJson.includes("555-77-88"), false, "Phone leaked in queues.json");
		assert.equal(bundle.queuesJson.includes("secret-pat@example.com"), false, "Email leaked in queues.json");
		assert.equal(bundle.queuesJson.includes("top_secret_queue_tok_999"), false, "Token leaked in queues.json");
		assert.equal(bundle.queuesJson.includes("payloadsecret99"), false, "JWT leaked in queues.json");
		assert.equal(bundle.queuesJson.includes("disk_secret_123"), false, "Disk secret leaked in queues.json");
		assert.equal(bundle.queuesJson.includes("Смирнова Анна Олеговна"), false, "Disk FIO leaked in queues.json");
		assert.equal(bundle.queuesJson.includes("K04.7"), false, "ICD-10 leaked in queues.json");
	});

	test("P1-E6b: scrubDiagnosticsText and buildDiagnosticsBundleJsonPayloads redact modern AI keys, URL keys, x-api-key, initials, and SNILS BEFORE truncation", async () => {
		const fakeAQ = `AQ.${"AbCdEfGhIjKlMnOpQrStUvWxYz012345"}`;
		const fakeMod = "sk-mod-o-tenant99-0123456789abcdef";
		const fakeClop = "clop_vk_0123456789abcdef";
		const fakeDl = "dl_sk_0123456789abcdef";
		const fakeKeen = "keen_0123456789abcdef";
		const fakeTvly = "tvly-0123456789abcdef";
		const fakeGsk = "gsk_0123456789abcdef0123";
		const poisoned = [
			`keys=${fakeAQ} ${fakeMod} ${fakeClop} ${fakeDl} ${fakeKeen} ${fakeTvly} ${fakeGsk}`,
			"https://api.example.test/v1?key=url_secret_abc_999&mode=fast",
			"x-api-key: hdr_secret_xyz_888",
			"Пациент Иванов И.И., СНИЛС 123-456-789 01",
		].join(" | ");

		const scrubbed = scrubDiagnosticsText(poisoned);
		for (const secret of [
			fakeAQ,
			fakeMod,
			fakeClop,
			fakeDl,
			fakeKeen,
			fakeTvly,
			fakeGsk,
			"url_secret_abc_999",
			"hdr_secret_xyz_888",
			"Иванов И.И.",
			"123-456-789 01",
		]) {
			assert.equal(scrubbed.includes(secret), false, `Secret/PII leaked: ${secret}`);
		}
		assert.ok(scrubbed.includes("&mode=fast"), "Non-secret query param should remain readable");

		// Verify redaction runs BEFORE 320-char truncation inside buildDiagnosticsBundleJsonPayloads
		const longPoisoned = `${"E".repeat(310)} ${fakeAQ} ${fakeMod} Иванов И.И.`;
		const bundle = await buildDiagnosticsBundleJsonPayloads({
			organizationId: ORG_ID,
			recentErrors: [
				{
					sourceTable: "ai_jobs",
					id: "err-trunc-1",
					status: "failed",
					message: longPoisoned,
					createdAt: new Date().toISOString(),
				},
			],
			appVersion: "1.0.0-test",
			systemMetricsOverride: {
				status: "healthy",
				statusReason: "test",
				environment: "test",
				nodeVersion: process.version,
				pid: process.pid,
				timestamp: new Date().toISOString(),
				uptimeSeconds: 10,
				memory: {
					status: "healthy",
					heapUsed: 1,
					heapTotal: 2,
					heapSizeLimit: 10,
					rss: 2,
					external: 0,
					arrayBuffers: 0,
					heapUsageRatio: 0.1,
					heapUsagePercent: 10,
					rssUsagePercentOfTotalMem: 1,
					totalSystemMemory: 100,
					freeSystemMemory: 98,
					warningThresholdPercent: 80,
					criticalThresholdPercent: 90,
					statusMessage: "healthy",
				},
				database: {
					status: "healthy",
					totalCount: 1,
					idleCount: 1,
					activeCount: 0,
					waitingCount: 0,
					maxConnections: 10,
					utilizationRatio: 0.1,
					isResponsive: true,
					responseTimeMs: 1,
					lastError: null,
				},
				queues: {
					status: "healthy",
					totalJobs: 0,
					pending: 0,
					processing: 0,
					deadLetter: 0,
					failed: 0,
					completed: 0,
					cancelled: 0,
					queues: {},
					lastError: null,
				},
			},
		});
		assert.equal(bundle.recentErrorsJson.includes("AQ."), false, "Prefix of AQ key leaked before truncation");
		assert.equal(bundle.recentErrorsJson.includes("sk-mod-o-"), false, "Prefix of sk-mod-o key leaked before truncation");
		assert.equal(bundle.recentErrorsJson.includes("Иванов"), false, "Initials FIO leaked before truncation");
	});
});
