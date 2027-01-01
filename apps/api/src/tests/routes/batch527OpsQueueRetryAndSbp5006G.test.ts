/**
 * batch527OpsQueueRetryAndSbp5006G.test.ts — Real PG18 regression tests for Batch527:
 * 1. opsQueuesRoutes POST /api/system/ops/queues/fiscal/:id/retry:
 *    - KKT_UNKNOWN_TIMEOUT -> 409 FISCAL_RECONCILIATION_REQUIRED (state/attempts unchanged, 0 audit dlq_retry)
 *    - KKT_DISPATCHING -> 409 FISCAL_DISPATCH_IN_PROGRESS (state/attempts unchanged, 0 audit dlq_retry)
 *    - FISCAL_CONFIRMED -> 409 OpsQueueItemAlreadyConfirmed (state unchanged)
 *    - FAILED_REVERSIBLE & DEAD_LETTER -> 200 LOCAL_RESERVED (attempts reset, audit dlq_retry inserted)
 *    - Cross-tenant BOLA -> 404 (ORG_B sysadmin cannot retry ORG_A job)
 * 2. SBP webhook handleSbpWebhookSuccess:
 *    - invoice.clinicId = null + visit -> appointment -> chair -> clinic resolves real clinicId (no visits.clinicId 500)
 *    - invoice.clinicId = null + standalone visit (no appointment) returns 200 with clinicId = null
 *    - Duplicate webhook returns 200 already_processed without duplicating payment or receipt
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	appointments,
	auditEvents,
	chairs,
	clinics,
	fiscalReceiptQueue,
	fiscalSagaJobs,
	organizations,
	patientInvoices,
	patients,
	payments,
	sberbankTransactions,
	users,
	visits,
} from "../../db/schema.js";
import { registerSbpRoutes } from "../../routes/sbp/index.js";
import { registerSystemRoutes } from "../../routes/system.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch527OpsQueueAndSbp500_${Date.now()}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const CLINIC_A_BRANCH = fixtureUuid(NS, 4);
const CHAIR_A_BRANCH = fixtureUuid(NS, 5);
const SYSADMIN_A = fixtureUuid(NS, 10);
const SYSADMIN_B = fixtureUuid(NS, 11);
const DOCTOR_A = fixtureUuid(NS, 12);
const PATIENT_A = fixtureUuid(NS, 20);
const APPT_BRANCH = fixtureUuid(NS, 21);
const VISIT_LINKED = fixtureUuid(NS, 22);
const VISIT_STANDALONE = fixtureUuid(NS, 23);
const INVOICE_LINKED = fixtureUuid(NS, 24);
const INVOICE_STANDALONE = fixtureUuid(NS, 25);

const JOB_TIMEOUT = fixtureUuid(NS, 30);
const JOB_DISPATCHING = fixtureUuid(NS, 31);
const JOB_CONFIRMED = fixtureUuid(NS, 32);
const JOB_FAILED = fixtureUuid(NS, 33);
const JOB_DEAD_LETTER = fixtureUuid(NS, 34);

// gitleaks:allow
const FIXTURE_SBP_SECRET = "fixture_b527_sbp_hmac_secret_value";

function signSbp(params: Record<string, string>, secret: string): string {
	const raw = Object.keys(params)
		.sort()
		.map((k) => `${k}=${params[k]}`)
		.join(";");
	return crypto.createHmac("sha256", secret).update(raw).digest("hex");
}

describe("Batch527: opsQueuesRoutes Saga Guard & SBP Webhook visits.clinicId Fix (PG18)", () => {
	let app: FastifyInstance;
	let headersA: Record<string, string> = {};
	let headersB: Record<string, string> = {};
	const prevSbpSecret = process.env.SBP_WEBHOOK_SECRET;

	before(async () => {
		process.env.SBP_WEBHOOK_SECRET = FIXTURE_SBP_SECRET;
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_A,
					name: "B527 Clinic A",
				})
				.onConflictDoNothing({ target: organizations.id });
			await tx.insert(clinics).values([
				{ id: CLINIC_A, organizationId: ORG_A, name: "Основной филиал B527", timezone: "Europe/Moscow" },
				{ id: CLINIC_A_BRANCH, organizationId: ORG_A, name: "Второй филиал B527", timezone: "Europe/Samara" },
			]);
			await tx.insert(users).values([
				{ id: SYSADMIN_A, organizationId: ORG_A, fullName: "Сисадмин А", role: "system_admin", isActive: true },
				{ id: DOCTOR_A, organizationId: ORG_A, fullName: "Врач А", role: "doctor", isActive: true },
			]);
			await tx.insert(chairs).values({
				id: CHAIR_A_BRANCH,
				organizationId: ORG_A,
				clinicId: CLINIC_A_BRANCH,
				name: "Кресло филиала 2",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Тестовый Пациент B527",
			});
			await tx.insert(appointments).values({
				id: APPT_BRANCH,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				doctorUserId: DOCTOR_A,
				chairId: CHAIR_A_BRANCH,
				startsAt: new Date("2026-12-20T10:00:00Z"),
				endsAt: new Date("2026-12-20T10:30:00Z"),
				status: "completed",
			});
			await tx.insert(visits).values([
				{ id: VISIT_LINKED, organizationId: ORG_A, patientId: PATIENT_A, appointmentId: APPT_BRANCH, status: "signed" },
				{ id: VISIT_STANDALONE, organizationId: ORG_A, patientId: PATIENT_A, appointmentId: null, status: "signed" },
			]);
			await tx.insert(patientInvoices).values([
				{ id: INVOICE_LINKED, organizationId: ORG_A, clinicId: null, patientId: PATIENT_A, visitId: VISIT_LINKED, totalPriceKopecks: 120_000n, status: "draft" },
				{ id: INVOICE_STANDALONE, organizationId: ORG_A, clinicId: null, patientId: PATIENT_A, visitId: VISIT_STANDALONE, totalPriceKopecks: 90_000n, status: "draft" },
			]);
			await tx.insert(fiscalSagaJobs).values([
				{
					id: JOB_TIMEOUT,
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					idempotencyKey: `b527-to-${crypto.randomUUID()}`,
					operationType: "income",
					state: "KKT_UNKNOWN_TIMEOUT",
					attempts: 2,
					lastKktError: "Таймаут ОФД",
					receiptTotalKopecks: 120_000n,
				},
				{
					id: JOB_DISPATCHING,
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					idempotencyKey: `b527-disp-${crypto.randomUUID()}`,
					operationType: "income",
					state: "KKT_DISPATCHING",
					attempts: 1,
					receiptTotalKopecks: 100_000n,
				},
				{
					id: JOB_CONFIRMED,
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					idempotencyKey: `b527-ok-${crypto.randomUUID()}`,
					operationType: "income",
					state: "FISCAL_CONFIRMED",
					attempts: 1,
					fdNumber: "77",
					fpd: "112233",
					receiptTotalKopecks: 80_000n,
				},
				{
					id: JOB_FAILED,
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					idempotencyKey: `b527-fail-${crypto.randomUUID()}`,
					operationType: "income",
					state: "FAILED_REVERSIBLE",
					attempts: 3,
					lastKktError: "Бумага закончилась",
					receiptTotalKopecks: 70_000n,
				},
				{
					id: JOB_DEAD_LETTER,
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					idempotencyKey: `b527-dlq-${crypto.randomUUID()}`,
					operationType: "income",
					state: "DEAD_LETTER",
					attempts: 5,
					lastKktError: "Исчерпаны попытки",
					receiptTotalKopecks: 60_000n,
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "B527 Clinic B",
			});
			await tx.insert(users).values({
				id: SYSADMIN_B,
				organizationId: ORG_B,
				fullName: "Сисадмин Б",
				role: "system_admin",
				isActive: true,
			});
		});

		const sessionA = await issueStaffSession({
			organizationId: ORG_A,
			user: { id: SYSADMIN_A, fullName: "Сисадмин А", role: "system_admin" },
		});
		const sessionB = await issueStaffSession({
			organizationId: ORG_B,
			user: { id: SYSADMIN_B, fullName: "Сисадмин Б", role: "system_admin" },
		});

		headersA = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_A }, authTokenSecret()),
			[STAFF_TOKEN_HEADER]: sessionA.staffToken,
		};
		headersB = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_B }, authTokenSecret()),
			[STAFF_TOKEN_HEADER]: sessionB.staffToken,
		};

		app = await createIdempotentTenantTestApp();
		await registerSystemRoutes(app);
		await registerSbpRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		invalidateStaffSessionCache(null, ORG_A);
		invalidateStaffSessionCache(null, ORG_B);
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		if (prevSbpSecret === undefined) delete process.env.SBP_WEBHOOK_SECRET;
		else process.env.SBP_WEBHOOK_SECRET = prevSbpSecret;
	});

	test("1. blocks blind retry on KKT_UNKNOWN_TIMEOUT, KKT_DISPATCHING, FISCAL_CONFIRMED without mutating DB or writing audit", async () => {
		const cases = [
			{ id: JOB_TIMEOUT, expectedError: "FISCAL_RECONCILIATION_REQUIRED", expectedState: "KKT_UNKNOWN_TIMEOUT", expectedAttempts: 2 },
			{ id: JOB_DISPATCHING, expectedError: "FISCAL_DISPATCH_IN_PROGRESS", expectedState: "KKT_DISPATCHING", expectedAttempts: 1 },
			{ id: JOB_CONFIRMED, expectedError: "OpsQueueItemAlreadyConfirmed", expectedState: "FISCAL_CONFIRMED", expectedAttempts: 1 },
		] as const;

		for (const c of cases) {
			const res = await app.inject({
				method: "POST",
				url: `/api/system/ops/queues/fiscal/${c.id}/retry`,
				headers: { ...headersA, "idempotency-key": crypto.randomUUID() },
				payload: {},
			});
			assert.equal(res.statusCode, 409, `${c.id}: ${res.body}`);
			assert.equal(res.json<{ error: string }>().error, c.expectedError);

			const [row] = await withFixtureTenant(ORG_A, (tx) =>
				tx.select().from(fiscalSagaJobs).where(eq(fiscalSagaJobs.id, c.id)),
			);
			assert.equal(row?.state, c.expectedState);
			assert.equal(row?.attempts, c.expectedAttempts);

			const audits = await withFixtureTenant(ORG_A, (tx) =>
				tx
					.select({ id: auditEvents.id })
					.from(auditEvents)
					.where(
						and(
							eq(auditEvents.organizationId, ORG_A),
							eq(auditEvents.entityId, c.id),
							eq(auditEvents.action, "dlq_retry"),
						),
					),
			);
			assert.equal(audits.length, 0, `Blocked retry ${c.id} must not write dlq_retry audit`);
		}
	});

	test("2. permits retry on FAILED_REVERSIBLE and DEAD_LETTER and enforces cross-tenant BOLA 404", async () => {
		const bolaRes = await app.inject({
			method: "POST",
			url: `/api/system/ops/queues/fiscal/${JOB_FAILED}/retry`,
			headers: { ...headersB, "idempotency-key": crypto.randomUUID() },
			payload: {},
		});
		assert.equal(bolaRes.statusCode, 404, bolaRes.body);

		for (const jobId of [JOB_FAILED, JOB_DEAD_LETTER]) {
			const res = await app.inject({
				method: "POST",
				url: `/api/system/ops/queues/fiscal/${jobId}/retry`,
				headers: { ...headersA, "idempotency-key": crypto.randomUUID() },
				payload: {},
			});
			assert.equal(res.statusCode, 200, `${jobId}: ${res.body}`);
			assert.equal(res.json<{ newStatus: string }>().newStatus, "LOCAL_RESERVED");

			const [row] = await withFixtureTenant(ORG_A, (tx) =>
				tx.select().from(fiscalSagaJobs).where(eq(fiscalSagaJobs.id, jobId)),
			);
			assert.equal(row?.state, "LOCAL_RESERVED");
			assert.equal(row?.attempts, 0);
			assert.equal(row?.lastKktError, null);
		}
	});

	test("3. SBP webhook resolves branch clinicId via visits -> appointments -> chairs.clinicId without 500 TypeError", async () => {
		const opId = `B527-SBP-LINKED-${crypto.randomUUID().slice(0, 8)}`;
		await withFixtureTenant(ORG_A, (tx) =>
			tx.insert(sberbankTransactions).values({
				organizationId: ORG_A,
				patientId: PATIENT_A,
				visitId: VISIT_LINKED,
				invoiceId: INVOICE_LINKED,
				orderId: opId,
				amountKopecks: 120_000n,
				status: "pending",
			}),
		);

		const params = { operationId: opId, status: "PAID", amountKopecks: "120000" };
		const signature = signSbp(params, FIXTURE_SBP_SECRET);

		const res1 = await app.inject({
			method: "POST",
			url: "/api/sbp/webhook",
			payload: { ...params, signature },
		});
		assert.equal(res1.statusCode, 200, res1.body);
		assert.equal(res1.json<{ processed: boolean }>().processed, true);

		const res2 = await app.inject({
			method: "POST",
			url: "/api/sbp/webhook",
			payload: { ...params, signature },
		});
		assert.equal(res2.statusCode, 200, res2.body);
		assert.equal(res2.json<{ reason: string }>().reason, "already_processed");

		const pRows = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select()
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_A), eq(payments.clientMutationId, `sbp:${opId}`))),
		);
		assert.equal(pRows.length, 1);
		assert.equal(pRows[0]?.clinicId, CLINIC_A_BRANCH);

		const qRows = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select()
				.from(fiscalReceiptQueue)
				.where(and(eq(fiscalReceiptQueue.organizationId, ORG_A), eq(fiscalReceiptQueue.paymentId, pRows[0]?.id ?? ""))),
		);
		assert.equal(qRows.length, 1);
	});

	test("4. SBP webhook handles standalone visit (no appointment) with clinicId=null without 500 TypeError", async () => {
		const opId = `B527-SBP-STANDALONE-${crypto.randomUUID().slice(0, 8)}`;
		await withFixtureTenant(ORG_A, (tx) =>
			tx.insert(sberbankTransactions).values({
				organizationId: ORG_A,
				patientId: PATIENT_A,
				visitId: VISIT_STANDALONE,
				invoiceId: INVOICE_STANDALONE,
				orderId: opId,
				amountKopecks: 90_000n,
				status: "pending",
			}),
		);

		const params = { operationId: opId, status: "PAID", amountKopecks: "90000" };
		const signature = signSbp(params, FIXTURE_SBP_SECRET);

		const res = await app.inject({
			method: "POST",
			url: "/api/sbp/webhook",
			payload: { ...params, signature },
		});
		assert.equal(res.statusCode, 200, res.body);
		assert.equal(res.json<{ processed: boolean }>().processed, true);

		const [pRow] = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select()
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_A), eq(payments.clientMutationId, `sbp:${opId}`))),
		);
		assert.ok(pRow);
		assert.equal(pRow.clinicId, null);
	});
});
