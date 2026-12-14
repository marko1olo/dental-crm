import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { pool, requireDatabaseUrl } from "../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	auditEvents,
	clinics,
	mdlpOutboxTable,
	organizations,
	patients,
	proactiveClinicalAlerts,
	systemBackgroundJobs,
	users,
} from "../db/schema.js";
import { BackgroundTaskGovernor } from "../lib/backgroundTaskGovernor.js";
import {
	CircuitBreakerOpenError,
	OutboundCircuitBreakerRegistry,
	outboundCircuitBreakerRegistry,
} from "../lib/outboundCircuitBreaker.js";
import { registerSystemRoutes } from "../routes/systemRoutes/index.js";
import { bindServerLogger } from "../observability/logger.js";
import { authTokenSecret } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import {
	listProactiveClinicalAlerts,
	persistSomaticAlerts,
} from "../services/daemons/proactiveAlertsRepository.js";
import { SberbankClient } from "../services/sberbankClient.js";
import { TaskQueueService } from "../services/tasks/TaskQueueService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const ORG_A_ID = fixtureUuid("waveB5OpsQueues", 1);
const ORG_B_ID = fixtureUuid("waveB5OpsQueues", 2);
const USER_A_ID = fixtureUuid("waveB5OpsQueues", 10);
const USER_B_ID = fixtureUuid("waveB5OpsQueues", 20);
const PATIENT_A_ID = fixtureUuid("waveB5OpsQueues", 30);

async function makeStaffHeaders(
	orgId: string,
	userId: string,
	role = "owner",
): Promise<Record<string, string>> {
	const secret = authTokenSecret();
	const session = await withTenantWriteCtx(orgId, (tx) =>
		issueStaffSession({
			organizationId: orgId,
			user: {
				id: userId,
				fullName: "Администратор ИТ Б5",
				role,
			},
			tx,
		}),
	);
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId }, secret, 3600),
		[STAFF_TOKEN_HEADER]: session.staffToken,
	};
}

async function seedTestOrgAndUser(orgId: string, userId: string): Promise<void> {
	await withTenantWriteCtx(orgId, async (tx) => {
		await tx
			.insert(organizations)
			.values({
				id: orgId,
				name: `ООО Ops Queues B5 (${orgId.slice(0, 6)})`,
				loginId: `b5-ops-${orgId.slice(0, 8)}`,
				passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
			})
			.onConflictDoNothing();

		await tx
			.insert(clinics)
			.values({
				organizationId: orgId,
				name: "Клиника Ops B5",
				timezone: "Europe/Moscow",
			})
			.onConflictDoNothing();

		await tx
			.insert(users)
			.values({
				id: userId,
				organizationId: orgId,
				fullName: "Администратор ИТ Б5",
				role: "owner",
				isActive: true,
			})
			.onConflictDoNothing();

		if (orgId === ORG_A_ID) {
			await tx
				.insert(patients)
				.values({
					id: PATIENT_A_ID,
					organizationId: orgId,
					fullName: "Пациент Тест",
				})
				.onConflictDoNothing();
		}
	});
}

describe("Wave B5 — OutboundCircuitBreaker, BackgroundGovernor, ProactiveAlerts FORCE RLS & Ops DLQ", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		await seedTestOrgAndUser(ORG_A_ID, USER_A_ID);
		await seedTestOrgAndUser(ORG_B_ID, USER_B_ID);
	});

	after(async () => {
		outboundCircuitBreakerRegistry.reset();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
	});

	it("1. OutboundCircuitBreaker transitions CLOSED -> OPEN after 5x HTTP 503, fails fast without network/TX, and recovers HALF_OPEN -> CLOSED", async () => {
		let nowMs = 1_700_000_000_000;
		const registry = new OutboundCircuitBreakerRegistry(() => nowMs);
		const prevFetch = globalThis.fetch;
		let fetchCalls = 0;

		try {
			globalThis.fetch = (async () => {
				fetchCalls += 1;
				return new Response("Service Unavailable", { status: 503 });
			}) as typeof fetch;

			for (let i = 0; i < 4; i += 1) {
				const res = await registry.fetchWithCircuit(
					"egisz",
					"https://egisz.local/remd",
					{ method: "POST" },
					{ failureThreshold: 5, resetTimeoutMs: 10_000 },
				);
				assert.equal(res.status, 503);
				assert.equal(registry.getState("egisz"), "CLOSED");
			}

			// 5th failure trips -> OPEN
			const fifth = await registry.fetchWithCircuit(
				"egisz",
				"https://egisz.local/remd",
				{ method: "POST" },
				{ failureThreshold: 5, resetTimeoutMs: 10_000 },
			);
			assert.equal(fifth.status, 503);
			assert.equal(registry.getState("egisz"), "OPEN");
			assert.equal(fetchCalls, 5);

			// 6th call MUST fail fast with CircuitBreakerOpenError and ZERO fetch() calls
			await assert.rejects(
				() =>
					registry.fetchWithCircuit("egisz", "https://egisz.local/remd", {
						method: "POST",
					}),
				(err: unknown) =>
					err instanceof CircuitBreakerOpenError && err.circuitKey === "egisz",
			);
			assert.equal(fetchCalls, 5);

			// Advance past cooldown -> HALF_OPEN -> 200 OK -> CLOSED
			nowMs += 10_500;
			assert.equal(registry.getState("egisz"), "HALF_OPEN");

			globalThis.fetch = (async () => {
				fetchCalls += 1;
				return new Response(JSON.stringify({ ok: true }), { status: 200 });
			}) as typeof fetch;

			const recovered = await registry.fetchWithCircuit(
				"egisz",
				"https://egisz.local/remd",
				{ method: "POST" },
			);
			assert.equal(recovered.status, 200);
			assert.equal(registry.getState("egisz"), "CLOSED");
			assert.equal(fetchCalls, 6);
		} finally {
			globalThis.fetch = prevFetch;
		}
	});

	it("2. Real adapter (SberbankClient) trips global OutboundCircuitBreaker on 5 consecutive 503 responses", async () => {
		outboundCircuitBreakerRegistry.reset("sberbank");
		const prevFetch = globalThis.fetch;
		const prevUser = process.env.SBERBANK_TERMINAL_USER;
		const prevPass = process.env.SBERBANK_TERMINAL_PASSWORD;
		let networkHits = 0;

		try {
			process.env.SBERBANK_TERMINAL_USER = "test_user";
			process.env.SBERBANK_TERMINAL_PASSWORD = "test_password";
			globalThis.fetch = (async () => {
				networkHits += 1;
				return new Response("Bad Gateway", { status: 503 });
			}) as typeof fetch;

			const client = new SberbankClient();
			for (let i = 0; i < 5; i += 1) {
				await assert.rejects(() => client.getOrderStatusExtended(`ord-${i}`));
			}
			assert.equal(networkHits, 5);
			assert.equal(outboundCircuitBreakerRegistry.getState("sberbank"), "OPEN");

			await assert.rejects(
				() => client.getOrderStatusExtended("ord-6"),
				CircuitBreakerOpenError,
			);
			assert.equal(networkHits, 5);
		} finally {
			outboundCircuitBreakerRegistry.reset("sberbank");
			globalThis.fetch = prevFetch;
			if (prevUser === undefined) delete process.env.SBERBANK_TERMINAL_USER;
			else process.env.SBERBANK_TERMINAL_USER = prevUser;
			if (prevPass === undefined) delete process.env.SBERBANK_TERMINAL_PASSWORD;
			else process.env.SBERBANK_TERMINAL_PASSWORD = prevPass;
		}
	});

	it("3. BackgroundTaskGovernor enforces HDD concurrency = 1 and defers when pool.waitingCount > 0", async () => {
		let waitingCount = 1;
		const governor = new BackgroundTaskGovernor(() => ({
			totalCount: 5,
			idleCount: 0,
			waitingCount,
		}));

		const deferred = await governor.runWithSemaphore(
			"heavy_daemon",
			async () => "ran",
			{ skipIfPoolBusy: true },
		);
		assert.equal(deferred.executed, false);
		assert.equal(governor.getSnapshot().skippedDueToPoolPressureCount, 1);

		waitingCount = 0;
		let concurrentPeak = 0;
		let currentRunning = 0;
		const runTask = (id: string) =>
			governor.runWithSemaphore(id, async () => {
				currentRunning += 1;
				concurrentPeak = Math.max(concurrentPeak, currentRunning);
				await new Promise((r) => setTimeout(r, 15));
				currentRunning -= 1;
				return id;
			});

		const [r1, r2, r3] = await Promise.all([
			runTask("job-1"),
			runTask("job-2"),
			runTask("job-3"),
		]);
		assert.equal(r1.executed && r2.executed && r3.executed, true);
		assert.equal(concurrentPeak, 1);
	});

	it("4. proactive_clinical_alerts enforces FORCE RLS across tenants and survives fresh query readback", async () => {
		const alertId = crypto.randomUUID();
		const apptId = crypto.randomUUID();

		const saved = await persistSomaticAlerts([
			{
				id: alertId,
				organizationId: ORG_A_ID,
				appointmentId: apptId,
				patientId: PATIENT_A_ID,
				patientFullName: "Пациент Тест",
				patientPhone: null,
				patientAgeYears: 45,
				doctorId: USER_A_ID,
				doctorName: "Доктор Тест",
				appointmentStartsAt: new Date().toISOString(),
				appointmentReason: "Удаление 48",
				isSurgeryPlanned: true,
				category: "anticoagulant_surgery",
				threatTitleRu: "Приём антикоагулянтов",
				badgeText: "Критично",
				urgency: "CRITICAL",
				clinicalAlertMessage: "Требуется контроль МНО перед удалением.",
				detectedTriggers: ["Варфарин"],
				contraindicatedDrugs: [],
				recommendedAlternatives: [],
				clinicalGuidanceRu: "Уточнить МНО",
				suggestedActions: [],
				createdAt: new Date().toISOString(),
			},
		]);
		assert.equal(saved, 1);

		const orgAAlerts = await listProactiveClinicalAlerts(ORG_A_ID);
		assert.equal(orgAAlerts.length, 1);
		assert.equal(orgAAlerts[0]?.title, "Приём антикоагулянтов");
		assert.equal(orgAAlerts[0]?.severity, "critical");

		// Cross-tenant orgB sees 0 alerts
		const orgBAlerts = await listProactiveClinicalAlerts(ORG_B_ID);
		assert.equal(orgBAlerts.length, 0);

		// Verify physical RLS flags + non-superuser FORCE RLS isolation (SET LOCAL ROLE dente_rls_tester)
		const roleMeta = await withTenantWriteCtx(ORG_B_ID, async (tx) => {
			const res = await tx.execute(
				sql`SELECT (rolsuper OR rolbypassrls) AS is_privileged FROM pg_roles WHERE rolname = current_user`,
			);
			const isPriv = Boolean(res.rows[0] && "is_privileged" in res.rows[0] && res.rows[0].is_privileged);
			if (isPriv) {
				await tx.execute(sql`
					DO $$ BEGIN
						IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
							CREATE ROLE dente_rls_tester NOSUPERUSER NOBYPASSRLS;
						END IF;
					END $$;
					GRANT USAGE ON SCHEMA public TO dente_rls_tester;
					GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO dente_rls_tester;
				`);
			}
			const rlsFlags = await tx.execute(sql`
				SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
				FROM pg_class c
				WHERE c.relname IN ('proactive_clinical_alerts', 'ai_usage_ledger')
				ORDER BY c.relname
			`);
			return { isPriv, rlsFlags: rlsFlags.rows };
		});

		assert.equal(roleMeta.rlsFlags.length, 2);
		for (const r of roleMeta.rlsFlags) {
			assert.equal(r.relrowsecurity, true);
			assert.equal(r.relforcerowsecurity, true);
		}

		// Under non-superuser role with ORG_B context, ORG_A alerts are hidden and cross-tenant write fails
		await withTenantWriteCtx(ORG_B_ID, async (tx) => {
			if (roleMeta.isPriv) {
				await tx.execute(sql`SET LOCAL ROLE dente_rls_tester`);
			}
			const rows = await tx
				.select()
				.from(proactiveClinicalAlerts)
				.where(eq(proactiveClinicalAlerts.organizationId, ORG_A_ID));
			assert.equal(rows.length, 0);
		});

		const rawClient = await pool.connect();
		try {
			await rawClient.query("BEGIN");
			await rawClient.query("SET LOCAL ROLE dente_rls_tester");
			const res = await rawClient.query(
				"SELECT id FROM proactive_clinical_alerts WHERE organization_id = $1",
				[ORG_A_ID],
			);
			assert.equal(res.rows.length, 0);
			await rawClient.query("ROLLBACK");
		} finally {
			rawClient.release();
		}
		assert.ok(requireDatabaseUrl().length > 0);
	});

	it("5. TaskQueueService deduplicates via indexed idempotency_key & Ops DLQ endpoints list + retry with Idempotency-Key", async () => {
		const idempKey = `b5-idemp-${crypto.randomUUID()}`;
		const first = await TaskQueueService.enqueue({
			organizationId: ORG_A_ID,
			queueName: "default",
			taskName: "sync_egisz_test",
			payload: { docId: "d1" },
			idempotencyKey: idempKey,
		});
		assert.equal(first.isDuplicate, false);
		assert.equal(first.idempotencyKey, idempKey);

		const duplicate = await TaskQueueService.enqueue({
			organizationId: ORG_A_ID,
			queueName: "default",
			taskName: "sync_egisz_test",
			payload: { docId: "d1" },
			idempotencyKey: idempKey,
		});
		assert.equal(duplicate.isDuplicate, true);
		assert.equal(duplicate.id, first.id);

		// Move job to dead_letter and insert a failed MDLP outbox row for ORG_A
		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx
				.update(systemBackgroundJobs)
				.set({
					status: "dead_letter",
					retryCount: 3,
					lastError: "Simulated timeout",
				})
				.where(eq(systemBackgroundJobs.id, first.id));

			await tx.insert(mdlpOutboxTable).values({
				organizationId: ORG_A_ID,
				documentType: "10560",
				idempotencyKey: `mdlp-${crypto.randomUUID()}`,
				payload: { sgtin: "04600000000001" },
				status: "dlq",
				attempts: 5,
				maxAttempts: 5,
				lastError: "CRPT 503",
			});
		});

		const headersOrgA = await makeStaffHeaders(ORG_A_ID, USER_A_ID, "owner");
		const headersOrgB = await makeStaffHeaders(ORG_B_ID, USER_B_ID, "owner");

		const app = await createTenantTestApp();
		try {
			await registerSystemRoutes(app);

			const listRes = await app.inject({
				method: "GET",
				url: "/api/system/ops/queues",
				headers: headersOrgA,
			});
			assert.equal(listRes.statusCode, 200);
			const listJson = listRes.json() as {
				summaries: Array<{ domain: string; failedOrDlqCount: number }>;
				items: Array<{ domain: string; id: string; status: string }>;
				proactiveAlertsByDomain: Record<string, number>;
			};
			assert.ok(listJson.items.some((it) => it.id === first.id && it.status === "dead_letter"));
			assert.ok(
				listJson.summaries.some(
					(s) => s.domain === "mdlp" && s.failedOrDlqCount >= 1,
				),
			);
			assert.ok((listJson.proactiveAlertsByDomain.somatic_radar ?? 0) >= 1);

			// Missing Idempotency-Key rejected with 400
			const missingIdempRes = await app.inject({
				method: "POST",
				url: `/api/system/ops/queues/background_jobs/${first.id}/retry`,
				headers: headersOrgA,
				payload: {},
			});
			assert.equal(missingIdempRes.statusCode, 400);

			// Cross-tenant ORG_B retry rejected with 404
			const crossTenantRes = await app.inject({
				method: "POST",
				url: `/api/system/ops/queues/background_jobs/${first.id}/retry`,
				headers: {
					...headersOrgB,
					"Idempotency-Key": crypto.randomUUID(),
				},
				payload: {},
			});
			assert.equal(crossTenantRes.statusCode, 404);

			// Valid ORG_A retry moves DLQ -> pending & audits action
			const retryRes = await app.inject({
				method: "POST",
				url: `/api/system/ops/queues/background_jobs/${first.id}/retry`,
				headers: {
					...headersOrgA,
					"Idempotency-Key": crypto.randomUUID(),
				},
				payload: { resetCircuitBreaker: true },
			});
			assert.equal(retryRes.statusCode, 200);
			const retryBody = retryRes.json() as { ok: boolean; newStatus: string };
			assert.equal(retryBody.ok, true);
			assert.equal(retryBody.newStatus, "pending");

			const refreshed = await withTenantReadCtx(ORG_A_ID, async (tx) => {
				const [row] = await tx
					.select()
					.from(systemBackgroundJobs)
					.where(eq(systemBackgroundJobs.id, first.id));
				const audits = await tx
					.select()
					.from(auditEvents)
					.where(
						sql`${auditEvents.organizationId} = ${ORG_A_ID} AND ${auditEvents.entityId} = ${first.id} AND ${auditEvents.action} = 'dlq_retry'`,
					);
				return { row, audits };
			});
			assert.equal(refreshed.row?.status, "pending");
			assert.equal(refreshed.row?.retryCount, 0);
			assert.equal(refreshed.row?.lastError, null);
			assert.equal(refreshed.audits.length, 1);
		} finally {
			await app.close();
		}
	});

	it("6. OutboundCircuitBreaker redacts URL credentials, query secrets, and Telegram bot tokens in lastError and warn logs", async () => {
		const registry = new OutboundCircuitBreakerRegistry(() => 1_700_000_000_000);
		const prevFetch = globalThis.fetch;
		const loggedWarnings: Array<{ obj: unknown; msg: unknown }> = [];
		const noop = () => undefined;
		const mockLogger: FastifyBaseLogger = {
			level: "info",
			fatal: noop,
			error: noop,
			warn: (obj: unknown, msg?: unknown) => {
				loggedWarnings.push({ obj, msg });
			},
			info: noop,
			debug: noop,
			trace: noop,
			silent: noop,
			child: () => mockLogger,
		};

		bindServerLogger(mockLogger);
		try {
			const secretUrl =
				"https://admin:TopSecretPass99@api.telegram.org/bot99887766:AAHSecretBotToken12345/sendMessage?api_key=KEY_SECRET_777&token=TOK_SECRET_888";
			globalThis.fetch = async () => {
				throw new Error(`Request to ${secretUrl} failed with Bearer eyJhbGciOiJIUzI1NiJ9.payload123456.sig123456`);
			};

			await assert.rejects(() =>
				registry.fetchWithCircuit("telegram", secretUrl, { method: "POST" }, { failureThreshold: 1 }),
			);

			const snap = registry.getSnapshot("telegram");
			assert.ok(snap?.lastError, "lastError must be recorded");
			assert.equal(snap.lastError.includes("TopSecretPass99"), false, "Basic URL password must be redacted");
			assert.equal(snap.lastError.includes("AAHSecretBotToken12345"), false, "Telegram bot token must be redacted");
			assert.equal(snap.lastError.includes("KEY_SECRET_777"), false, "api_key query param must be redacted");
			assert.equal(snap.lastError.includes("TOK_SECRET_888"), false, "token query param must be redacted");
			assert.equal(snap.lastError.includes("payload123456"), false, "JWT token must be redacted");
			assert.ok(snap.lastError.includes("api.telegram.org"), "Host context should remain for diagnostics");

			assert.equal(loggedWarnings.length, 1, "Circuit trip must emit structured warn log");
			const serializedLog = JSON.stringify(loggedWarnings[0]);
			assert.equal(serializedLog.includes("TopSecretPass99"), false);
			assert.equal(serializedLog.includes("AAHSecretBotToken12345"), false);
			assert.equal(serializedLog.includes("KEY_SECRET_777"), false);
			assert.equal(serializedLog.includes("TOK_SECRET_888"), false);

			// Verify execute() classifyResultFailure and direct recordFailure() also redact inline secrets & passwords
			await registry.execute(
				"sms_gateway",
				async () => ({ ok: false }),
				{
					failureThreshold: 1,
					classifyResultFailure: () => ({
						failed: true,
						statusCode: 502,
						reason: "https://svc:Pass999@sms.local/send?password=PW_SECRET_42&access_token=AT_SECRET_55 Authorization: Basic dXNlcjpzZWNyZXQ=",
					}),
				},
			);
			const smsSnap = registry.getSnapshot("sms_gateway");
			assert.ok(smsSnap?.lastError);
			assert.equal(smsSnap.lastError.includes("Pass999"), false);
			assert.equal(smsSnap.lastError.includes("PW_SECRET_42"), false);
			assert.equal(smsSnap.lastError.includes("AT_SECRET_55"), false);
			assert.equal(smsSnap.lastError.includes("dXNlcjpzZWNyZXQ"), false);

			assert.equal(loggedWarnings.length, 2, "Second circuit trip must emit structured warn log");
			const secondLog = JSON.stringify(loggedWarnings[1]);
			assert.equal(secondLog.includes("Pass999"), false);
			assert.equal(secondLog.includes("PW_SECRET_42"), false);
			assert.equal(secondLog.includes("AT_SECRET_55"), false);
			assert.equal(secondLog.includes("dXNlcjpzZWNyZXQ"), false);
		} finally {
			bindServerLogger(null);
			globalThis.fetch = prevFetch;
		}
	});
});
