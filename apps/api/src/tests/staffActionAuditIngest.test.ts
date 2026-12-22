import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import type { FastifyInstance } from "fastify";
import { and, eq, inArray } from "drizzle-orm";
import {
	computeAuditEventEntryHash,
	computeClinicalAuditEntryHash,
	verifyAuditHashChain,
} from "../db/auditHashChain.js";
import { auditEvents, clinicalAuditLogs, organizations, users } from "../db/schema.js";
import { registerAuditRoutes } from "../routes/audit.js";
import { invalidateStaffSessionCache } from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const NAMESPACE = "staff-audit-ingest-test";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const FOREIGN_ORG_ID = fixtureUuid(NAMESPACE, 2);
// Fresh per-run dce70000-... fixture tenants for hash-chain verification: audit_events is append-only,
// so historical ORG_ID / FOREIGN_ORG_ID rows from older buggy pre-H56 runs cannot be deleted by purgeFixtureOrganizations.
const CHAIN_RUN_ID = randomUUID();
const CHAIN_NS = `staff-audit-chain-${CHAIN_RUN_ID}`;
const CHAIN_ORG_A_ID = fixtureUuid(CHAIN_NS, 1);
const CHAIN_ORG_B_ID = fixtureUuid(CHAIN_NS, 2);
const CHAIN_DOC_A_ID = fixtureUuid(CHAIN_NS, 10);
const CHAIN_DOC_B_ID = fixtureUuid(CHAIN_NS, 11);
const DOCTOR_USER_ID = fixtureUuid(NAMESPACE, 10);
const FOREIGN_DOCTOR_USER_ID = fixtureUuid(NAMESPACE, 11);
const ADMIN_USER_ID = fixtureUuid(NAMESPACE, 99);
const PATIENT_ID = fixtureUuid(NAMESPACE, 20);

import Fastify from "fastify";

let app: FastifyInstance;
let doctorAuthToken: string;
let adminAuthToken: string;
let foreignDoctorAuthToken: string;
let chainDocAToken: string;
let chainDocBToken: string;
let databaseAvailable = true;

function isMissingDatabase(error: unknown): boolean {
	const cause = error && typeof error === "object" && "cause" in error ? String(error.cause) : "";
	const message = error instanceof Error ? `${error.message} ${cause}` : String(error);
	return /ECONNREFUSED|ENOTFOUND|password authentication|does not exist|getaddrinfo|Connection terminated/i.test(
		message,
	);
}

before(async () => {
	app = Fastify();
	await registerAuditRoutes(app);
	await app.ready();

	try {
		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);

		// Seed fixture tenants
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Дент-Аудит Тест",
			}).onConflictDoNothing();

			await tx.insert(users).values([
				{
					id: DOCTOR_USER_ID,
					organizationId: ORG_ID,
					email: "doctor@dente-test.local",
					role: "doctor",
					fullName: "Д-р Тестов А.А.",
				},
				{
					id: ADMIN_USER_ID,
					organizationId: ORG_ID,
					email: "admin@dente-test.local",
					role: "admin",
					fullName: "Админ Тестов В.В.",
				},
			]).onConflictDoNothing();
		});
		await withFixtureTenant(FOREIGN_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: FOREIGN_ORG_ID,
				name: "Клиника Дент-Аудит Чужая",
			}).onConflictDoNothing();

			await tx.insert(users).values({
				id: FOREIGN_DOCTOR_USER_ID,
				organizationId: FOREIGN_ORG_ID,
				email: "foreign-doctor@dente-test.local",
				role: "doctor",
				fullName: "Д-р Чужой Б.Б.",
			}).onConflictDoNothing();
		});

		const doctorSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: DOCTOR_USER_ID,
				fullName: "Д-р Тестов А.А.",
				role: "doctor",
			},
		});
		doctorAuthToken = doctorSession.staffToken;

		const adminSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: ADMIN_USER_ID,
				fullName: "Админ Тестов В.В.",
				role: "admin",
			},
		});
		adminAuthToken = adminSession.staffToken;

		const foreignDoctorSession = await issueStaffSession({
			organizationId: FOREIGN_ORG_ID,
			user: {
				id: FOREIGN_DOCTOR_USER_ID,
				fullName: "Д-р Чужой Б.Б.",
				role: "doctor",
			},
		});
		foreignDoctorAuthToken = foreignDoctorSession.staffToken;

		await withFixtureTenant(CHAIN_ORG_A_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: CHAIN_ORG_A_ID,
				name: `Клиника Цепь А ${CHAIN_RUN_ID.slice(0, 8)}`,
			});
			await tx.insert(users).values({
				id: CHAIN_DOC_A_ID,
				organizationId: CHAIN_ORG_A_ID,
				email: `chain-a-${CHAIN_RUN_ID.slice(0, 8)}@dente-test.local`,
				role: "doctor",
				fullName: "Д-р Цепь А",
			});
		});
		await withFixtureTenant(CHAIN_ORG_B_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: CHAIN_ORG_B_ID,
				name: `Клиника Цепь Б ${CHAIN_RUN_ID.slice(0, 8)}`,
			});
			await tx.insert(users).values({
				id: CHAIN_DOC_B_ID,
				organizationId: CHAIN_ORG_B_ID,
				email: `chain-b-${CHAIN_RUN_ID.slice(0, 8)}@dente-test.local`,
				role: "doctor",
				fullName: "Д-р Цепь Б",
			});
		});
		chainDocAToken = (
			await issueStaffSession({
				organizationId: CHAIN_ORG_A_ID,
				user: { id: CHAIN_DOC_A_ID, fullName: "Д-р Цепь А", role: "doctor" },
			})
		).staffToken;
		chainDocBToken = (
			await issueStaffSession({
				organizationId: CHAIN_ORG_B_ID,
				user: { id: CHAIN_DOC_B_ID, fullName: "Д-р Цепь Б", role: "doctor" },
			})
		).staffToken;
	} catch (error) {
		if (isMissingDatabase(error)) {
			databaseAvailable = false;
		} else {
			throw error;
		}
	}
});

after(async () => {
	if (app) await app.close();
	invalidateStaffSessionCache(DOCTOR_USER_ID, ORG_ID);
	invalidateStaffSessionCache(ADMIN_USER_ID, ORG_ID);
	invalidateStaffSessionCache(FOREIGN_DOCTOR_USER_ID, FOREIGN_ORG_ID);
	invalidateStaffSessionCache(CHAIN_DOC_A_ID, CHAIN_ORG_A_ID);
	invalidateStaffSessionCache(CHAIN_DOC_B_ID, CHAIN_ORG_B_ID);
	if (databaseAvailable) {
		try {
			await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID, CHAIN_ORG_A_ID, CHAIN_ORG_B_ID]);
		} catch (error) {
			if (!isMissingDatabase(error)) throw error;
		}
	}
});

test("Staff Action Audit Ingestion & Immutability Suite", async (t) => {
	const authHeaders = {
		"x-dente-staff-token": doctorAuthToken,
		"x-dente-clinic-token": doctorAuthToken,
	};

	await t.test("1. Immutability Law: DELETE / PUT / PATCH /api/audit/events return 403 AuditLogImmutable", async () => {
		const methods = ["DELETE", "PUT", "PATCH"] as const;

		for (const method of methods) {
			const res = await app.inject({
				method,
				url: "/api/audit/events",
				headers: authHeaders,
			});
			if (res.statusCode !== 403) {
				console.error(`FAILED ${method} /api/audit/events: status=${res.statusCode}, body=${res.body}`);
			}
			assert.strictEqual(res.statusCode, 403);
			assert.strictEqual(res.json().error, "AuditLogImmutable");

			const resId = await app.inject({
				method,
				url: "/api/audit/events/some-event-id",
				headers: authHeaders,
			});
			if (resId.statusCode !== 403) {
				console.error(`FAILED ${method} /api/audit/events/some-event-id: status=${resId.statusCode}, body=${resId.body}`);
			}
			assert.strictEqual(resId.statusCode, 403);
			assert.strictEqual(resId.json().error, "AuditLogImmutable");
		}
	});

	await t.test("2. Unauthenticated calls to POST /api/audit/events are rejected", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/audit/events",
			payload: {
				actionType: "emr_open",
				entityType: "emr",
				entityId: "123",
			},
		});

		assert.ok(response.statusCode === 401 || response.statusCode === 403);
	});

	await t.test("3. Empty event lists are rejected with 400", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/audit/events",
			headers: authHeaders,
			payload: {
				events: [],
			},
		});

		if (response.statusCode !== 400) {
			console.error(`FAILED test 3: status=${response.statusCode}, body=${response.body}`);
		}
		assert.strictEqual(response.statusCode, 400);
		assert.strictEqual(response.json().error, "EmptyEventsPayload");
	});

	await t.test("4. POST /api/audit/events - Ingests single clinical staff action with sanitization (when DB connected)", async () => {
		if (!databaseAvailable) {
			t.skip("Live PostgreSQL 18 not connected in local environment");
			return;
		}

		const payload = {
			actionType: "diagnosis_change",
			entityType: "emr_record",
			entityId: "rec-diag-101",
			patientId: PATIENT_ID,
			details: {
				oldState: { icdCode: "K02.1", note: "Кариес" },
				newState: { icdCode: "K04.0", note: "Пульпит" },
				password: "leaked_doctor_password",
				token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0In0.xyz",
				cardNumber: "4276111122223333",
			},
			reason: "Глубокое кариозное поражение вскрыло пульповую камеру",
		};

		const response = await app.inject({
			method: "POST",
			url: "/api/audit/events",
			headers: authHeaders,
			payload,
		});

		assert.strictEqual(response.statusCode, 201);
		const body = response.json();
		assert.strictEqual(body.success, true);
		assert.strictEqual(body.count, 1);
		assert.ok(Array.isArray(body.insertedIds));
		assert.strictEqual(body.insertedIds.length, 1);

		const insertedId = body.insertedIds[0];

		// Verify record exists in auditEvents table
		const [eventRow] = await withFixtureTenant(ORG_ID, (tx) =>
			tx.select().from(auditEvents).where(eq(auditEvents.id, insertedId)),
		);

		assert.ok(eventRow, "Event must be saved in audit_events");
		assert.strictEqual(eventRow.organizationId, ORG_ID);
		assert.strictEqual(eventRow.actorUserId, DOCTOR_USER_ID);
		assert.strictEqual(eventRow.action, "diagnosis_change");
		assert.strictEqual(eventRow.entityType, "emr_record");
		assert.strictEqual(eventRow.reason, "Глубокое кариозное поражение вскрыло пульповую камеру");

		// Verify dual record in clinicalAuditLogs
		const [clinicalRow] = await withFixtureTenant(ORG_ID, (tx) =>
			tx.select().from(clinicalAuditLogs).where(eq(clinicalAuditLogs.entityId, "rec-diag-101")),
		);

		assert.ok(clinicalRow, "Clinical action must be saved in clinical_audit_logs");
		assert.strictEqual(clinicalRow.patientId, PATIENT_ID);
		assert.strictEqual(clinicalRow.action, "DIAGNOSIS_CHANGE");

		// Verify 152-FZ Sanitization: sensitive credentials must be redacted!
		const meta = clinicalRow.meta;
		assert.ok(meta && typeof meta === "object" && !Array.isArray(meta), "clinical meta must be object");
		assert.strictEqual("password" in meta ? meta.password : undefined, "[REDACTED]");
		assert.strictEqual("cardNumber" in meta ? meta.cardNumber : undefined, "[REDACTED]");
		// Clinical state preserved:
		const newState = "newState" in meta ? meta.newState : undefined;
		assert.ok(newState && typeof newState === "object" && !Array.isArray(newState));
		assert.strictEqual("icdCode" in newState ? newState.icdCode : undefined, "K04.0");
	});

	await t.test("5. POST /api/audit/events/batch - Ingests multi-action queue with financial actions (when DB connected)", async () => {
		if (!databaseAvailable) {
			t.skip("Live PostgreSQL 18 not connected in local environment");
			return;
		}

		const batchPayload = {
			events: [
				{
					actionType: "shift_open",
					entityType: "cash_shift",
					entityId: "shift-morning-01",
					details: { shiftNumber: "1", openingCashKopecks: 1000000 },
				},
				{
					actionType: "discount_apply",
					entityType: "invoice_bill",
					entityId: "bill-disc-202",
					patientId: PATIENT_ID,
					details: { discountPercent: 10, discountAmountKopecks: 150000 },
					reason: "Семейная скидка клиники",
				},
				{
					actionType: "payment_receive",
					entityType: "invoice_bill",
					entityId: "bill-disc-202",
					patientId: PATIENT_ID,
					details: { amountKopecks: 1350000, paymentMethod: "card" },
				},
			],
		};

		const response = await app.inject({
			method: "POST",
			url: "/api/audit/events/batch",
			headers: authHeaders,
			payload: batchPayload,
		});

		assert.strictEqual(response.statusCode, 201);
		const body = response.json();
		assert.strictEqual(body.success, true);
		assert.strictEqual(body.count, 3);
		assert.strictEqual(body.insertedIds.length, 3);
	});

	await t.test("6. Multi-tenant isolation: client organizationId spoofing is strictly overridden (when DB connected)", async () => {
		if (!databaseAvailable) {
			t.skip("Live PostgreSQL 18 not connected in local environment");
			return;
		}

		const spoofedPayload = {
			organizationId: FOREIGN_ORG_ID, // Attempt to spoof foreign clinic
			actionType: "appointment_cancel",
			entityType: "appointment",
			entityId: "appt-999",
			reason: "Пациент отменил запись",
		};

		const response = await app.inject({
			method: "POST",
			url: "/api/audit/events",
			headers: authHeaders,
			payload: spoofedPayload,
		});

		assert.strictEqual(response.statusCode, 201);
		const body = response.json();
		const insertedId = body.insertedIds[0];

		const [eventRow] = await withFixtureTenant(ORG_ID, (tx) =>
			tx.select().from(auditEvents).where(eq(auditEvents.id, insertedId)),
		);

		assert.ok(eventRow);
		// Organization MUST be the authenticated tenant ORG_ID, NOT the spoofed FOREIGN_ORG_ID
		assert.strictEqual(eventRow.organizationId, ORG_ID);
		assert.notStrictEqual(eventRow.organizationId, FOREIGN_ORG_ID);
	});

	await t.test("7. Role-Based Access Control [SEC-08]: GET /api/audit/logs rejects doctor with 403 and allows admin", async () => {
		// Doctor attempts to read full clinic audit trail -> 403 Forbidden
		const doctorRes = await app.inject({
			method: "GET",
			url: "/api/audit/logs",
			headers: authHeaders,
		});
		assert.strictEqual(doctorRes.statusCode, 403);
		assert.strictEqual(doctorRes.json().error, "Forbidden");

		// Admin reads audit trail -> 200 OK
		const adminRes = await app.inject({
			method: "GET",
			url: "/api/audit/logs",
			headers: {
				"x-dente-staff-token": adminAuthToken,
				"x-dente-clinic-token": adminAuthToken,
			},
		});
		assert.strictEqual(adminRes.statusCode, 200);
		assert.ok(Array.isArray(adminRes.json().logs));
	});

	await t.test("8. Security: POST /api/audit/events rejects malformed fallback payloads (400) and overrides spoofed actorUserId", async () => {
		const malformedRes = await app.inject({
			method: "POST",
			url: "/api/audit/events",
			headers: authHeaders,
			payload: {
				arbitraryField: "should-be-rejected",
			},
		});
		assert.strictEqual(malformedRes.statusCode, 400);
		assert.strictEqual(malformedRes.json().error, "ValidationError");

		if (!databaseAvailable) return;

		const spoofedActorId = fixtureUuid(NAMESPACE, 888);
		const spoofActorRes = await app.inject({
			method: "POST",
			url: "/api/audit/events",
			headers: authHeaders,
			payload: {
				actorUserId: spoofedActorId,
				actionType: "emr_open",
				entityType: "patient_card",
				entityId: "card-spoof-check",
				reason: "Проверка защиты от подмены actorUserId",
			},
		});
		assert.strictEqual(spoofActorRes.statusCode, 201);
		const insertedId = spoofActorRes.json().insertedIds[0];

		const [eventRow] = await withFixtureTenant(ORG_ID, (tx) =>
			tx.select().from(auditEvents).where(eq(auditEvents.id, insertedId)),
		);
		assert.ok(eventRow);
		assert.strictEqual(eventRow.actorUserId, DOCTOR_USER_ID);
		assert.notStrictEqual(eventRow.actorUserId, spoofedActorId);
	});

	await t.test("9. Role-Based Access Control: GET /api/audit/medical-access rejects doctor (403) and logs admin access", async () => {
		const doctorMedRes = await app.inject({
			method: "GET",
			url: "/api/audit/medical-access",
			headers: authHeaders,
		});
		assert.strictEqual(doctorMedRes.statusCode, 403);
		assert.strictEqual(doctorMedRes.json().error, "Forbidden");

		if (!databaseAvailable) return;

		const adminMedRes = await app.inject({
			method: "GET",
			url: `/api/audit/medical-access?patientId=${PATIENT_ID}`,
			headers: {
				"x-dente-staff-token": adminAuthToken,
				"x-dente-clinic-token": adminAuthToken,
			},
		});
		assert.strictEqual(adminMedRes.statusCode, 200);
		assert.ok(Array.isArray(adminMedRes.json().logs));
	});

	await t.test("10. POST /api/audit/events/batch rejects empty string organizationId with 400 and accepts omitted organizationId", async () => {
		const emptyOrgRes = await app.inject({
			method: "POST",
			url: "/api/audit/events/batch",
			headers: authHeaders,
			payload: {
				events: [
					{
						organizationId: "",
						actionType: "emr_open",
						entityType: "emr",
						entityId: "visit-empty-org",
					},
				],
			},
		});
		assert.strictEqual(emptyOrgRes.statusCode, 400);
		assert.strictEqual(emptyOrgRes.json().error, "ValidationError");

		if (!databaseAvailable) return;

		const validClientRes = await app.inject({
			method: "POST",
			url: "/api/audit/events/batch",
			headers: authHeaders,
			payload: {
				events: [
					{
						id: randomUUID(),
						actionType: "emr_open",
						entityType: "emr",
						entityId: "visit-omitted-org",
						patientId: null,
						actorUserId: null,
						clientTimestamp: new Date().toISOString(),
						details: {},
					},
				],
			},
		});
		assert.strictEqual(validClientRes.statusCode, 201);
		assert.strictEqual(validClientRes.json().count, 1);
	});

	await t.test("11. Idempotency: repeated batch, omitted timestamp retry, intra-batch dedup, mixed batch, and concurrent retries", async () => {
		if (!databaseAvailable) {
			assert.fail("Live PostgreSQL 18 must be connected for staffActionAuditIngest test 11");
		}

		const idA = randomUUID();
		const idB = randomUUID();
		const idC = randomUUID();
		const fixedTs = new Date(Date.now() + 1_000).toISOString();

		// 11a. Initial insert with intra-batch duplicate idA
		const firstRes = await app.inject({
			method: "POST",
			url: "/api/audit/events/batch",
			headers: authHeaders,
			payload: {
				events: [
					{
						id: idA,
						actionType: "emr_open",
						entityType: "emr",
						entityId: "idem-a",
						clientTimestamp: fixedTs,
					},
					{
						id: idA,
						actionType: "emr_open",
						entityType: "emr",
						entityId: "idem-a-dup",
						clientTimestamp: fixedTs,
					},
					{
						id: idB,
						actionType: "document_print",
						entityType: "document",
						entityId: "idem-b",
						clientTimestamp: fixedTs,
					},
				],
			},
		});
		assert.strictEqual(firstRes.statusCode, 201, firstRes.body);
		const firstBody = firstRes.json();
		assert.strictEqual(firstBody.success, true);
		assert.strictEqual(firstBody.count, 2);
		assert.strictEqual(firstBody.inserted, 2);
		assert.strictEqual(firstBody.skipped, 1);
		assert.deepStrictEqual(firstBody.insertedIds, [idA, idB]);

		// 11b. Exact replay with same eventIds and timestamps -> 200, 0 inserts, 2 skipped, 0 500
		const replayRes = await app.inject({
			method: "POST",
			url: "/api/audit/events/batch",
			headers: authHeaders,
			payload: {
				events: [
					{
						id: idA,
						actionType: "emr_open",
						entityType: "emr",
						entityId: "idem-a",
						clientTimestamp: fixedTs,
					},
					{
						id: idB,
						actionType: "document_print",
						entityType: "document",
						entityId: "idem-b",
						clientTimestamp: fixedTs,
					},
				],
			},
		});
		assert.strictEqual(replayRes.statusCode, 200, replayRes.body);
		const replayBody = replayRes.json();
		assert.strictEqual(replayBody.success, true);
		assert.strictEqual(replayBody.count, 0);
		assert.strictEqual(replayBody.inserted, 0);
		assert.strictEqual(replayBody.skipped, 2);
		assert.deepStrictEqual(replayBody.insertedIds, []);

		// 11c. Replay with omitted clientTimestamp (different created_at) -> still 200, 0 duplicates
		const omittedTsRes = await app.inject({
			method: "POST",
			url: "/api/audit/events/batch",
			headers: authHeaders,
			payload: {
				events: [
					{
						id: idA,
						actionType: "emr_open",
						entityType: "emr",
						entityId: "idem-a",
					},
				],
			},
		});
		assert.strictEqual(omittedTsRes.statusCode, 200, omittedTsRes.body);
		assert.strictEqual(omittedTsRes.json().inserted, 0);
		assert.strictEqual(omittedTsRes.json().skipped, 1);

		// 11d. Mixed batch: 1 old (idA) + 1 new (idC) -> 201, inserts only idC
		const mixedRes = await app.inject({
			method: "POST",
			url: "/api/audit/events/batch",
			headers: authHeaders,
			payload: {
				events: [
					{
						id: idA,
						actionType: "emr_open",
						entityType: "emr",
						entityId: "idem-a",
						clientTimestamp: fixedTs,
					},
					{
						id: idC,
						actionType: "shift_open",
						entityType: "cash_shift",
						entityId: "idem-c",
						clientTimestamp: fixedTs,
					},
				],
			},
		});
		assert.strictEqual(mixedRes.statusCode, 201, mixedRes.body);
		const mixedBody = mixedRes.json();
		assert.strictEqual(mixedBody.count, 1);
		assert.strictEqual(mixedBody.inserted, 1);
		assert.strictEqual(mixedBody.skipped, 1);
		assert.deepStrictEqual(mixedBody.insertedIds, [idC]);

		// 11e. Concurrent identical retries (simulates beforeunload beacon + flushQueue race)
		const idConc1 = randomUUID();
		const idConc2 = randomUUID();
		const concurrentPayload = {
			events: [
				{
					id: idConc1,
					actionType: "emr_open",
					entityType: "emr",
					entityId: "conc-1",
					clientTimestamp: fixedTs,
				},
				{
					id: idConc2,
					actionType: "emr_open",
					entityType: "emr",
					entityId: "conc-2",
					clientTimestamp: fixedTs,
				},
			],
		};
		const [concA, concB] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/audit/events/batch",
				headers: authHeaders,
				payload: concurrentPayload,
			}),
			app.inject({
				method: "POST",
				url: "/api/audit/events/batch",
				headers: authHeaders,
				payload: concurrentPayload,
			}),
		]);
		const statuses = [concA.statusCode, concB.statusCode].sort();
		assert.deepStrictEqual(statuses, [200, 201]);
		assert.strictEqual(concA.json().inserted + concB.json().inserted, 2);
		assert.strictEqual(concA.json().skipped + concB.json().skipped, 2);

		// Verify exact row counts in BOTH audit_events AND clinical_audit_logs (0 duplicates)
		const trackedIds = [idA, idB, idC, idConc1, idConc2];
		const counts = await withFixtureTenant(ORG_ID, async (tx) => {
			const ae = await tx
				.select({ id: auditEvents.id })
				.from(auditEvents)
				.where(and(eq(auditEvents.organizationId, ORG_ID), inArray(auditEvents.id, trackedIds)));
			const cal = await tx
				.select({ id: clinicalAuditLogs.id })
				.from(clinicalAuditLogs)
				.where(and(eq(clinicalAuditLogs.organizationId, ORG_ID), inArray(clinicalAuditLogs.id, trackedIds)));
			return { aeCount: ae.length, calCount: cal.length };
		});
		assert.strictEqual(counts.aeCount, 5);
		assert.strictEqual(counts.calCount, 5);
	});

	await t.test("12. Cross-tenant eventId isolation, server-time anti-spoofing, and hash-chain integrity", async () => {
		if (!databaseAvailable) {
			assert.fail("Live PostgreSQL 18 must be connected for staffActionAuditIngest test 12");
		}

		const sharedEventId = randomUUID();
		const foreignNewEventId = randomUUID();
		const spoofedFutureMs = Date.now() + 30 * 24 * 60 * 60 * 1000;
		const sharedTs = new Date(spoofedFutureMs).toISOString();
		const chainAuthAHeaders = {
			"x-dente-staff-token": chainDocAToken,
			"x-dente-clinic-token": chainDocAToken,
		};
		const chainAuthBHeaders = {
			"x-dente-staff-token": chainDocBToken,
			"x-dente-clinic-token": chainDocBToken,
		};

		// Tenant A creates sharedEventId with spoofed +30d clientTimestamp
		const beforeA = Date.now();
		const orgARes = await app.inject({
			method: "POST",
			url: "/api/audit/events/batch",
			headers: chainAuthAHeaders,
			payload: {
				events: [
					{
						id: sharedEventId,
						actionType: "diagnosis_change",
						entityType: "emr",
						entityId: "org-a-secret-entity",
						reason: "Original Tenant A reason",
						clientTimestamp: sharedTs,
					},
				],
			},
		});
		const afterA = Date.now();
		assert.strictEqual(orgARes.statusCode, 201, orgARes.body);

		// Tenant B sends the same client eventId + spoofed future timestamp BEFORE a legitimate new row.
		// GOV-P1-2 (Helium-205) enforces server `now` as `created_at` so clients cannot backdate/reorder partitioned logs.
		// On a different server ms, PK (id, created_at) permits Tenant B's own isolated row (avoiding cross-tenant existence oracle);
		// on a same-ms collision, savepoint rollback skips sharedEventId cleanly without corrupting the hash-chain GUC.
		const orgBRes = await app.inject({
			method: "POST",
			url: "/api/audit/events/batch",
			headers: chainAuthBHeaders,
			payload: {
				events: [
					{
						id: sharedEventId,
						actionType: "emr_open",
						entityType: "emr",
						entityId: "org-b-tamper-attempt",
						reason: "Spoofed Tenant B reason",
						clientTimestamp: sharedTs,
					},
					{
						id: foreignNewEventId,
						actionType: "shift_open",
						entityType: "cash_shift",
						entityId: "org-b-legit",
						clientTimestamp: sharedTs,
					},
				],
			},
		});
		assert.strictEqual(orgBRes.statusCode, 201, orgBRes.body);
		const orgBBody = orgBRes.json();
		assert.ok(orgBBody.inserted === 1 || orgBBody.inserted === 2, `unexpected inserted count: ${orgBBody.inserted}`);
		assert.strictEqual(orgBBody.inserted + orgBBody.skipped, 2);
		assert.strictEqual(orgBBody.insertedIds.length, orgBBody.inserted);
		assert.ok(orgBBody.insertedIds.includes(foreignNewEventId), "foreignNewEventId must be inserted");
		const expectedOrgBIds =
			orgBBody.inserted === 2
				? [sharedEventId, foreignNewEventId].sort()
				: [foreignNewEventId];
		assert.deepStrictEqual([...orgBBody.insertedIds].sort(), expectedOrgBIds);

		// Tenant A's record must remain untouched and use server time (not spoofed +30d)
		const [orgARow] = await withFixtureTenant(CHAIN_ORG_A_ID, (tx) =>
			tx.select().from(auditEvents).where(eq(auditEvents.id, sharedEventId)),
		);
		assert.ok(orgARow);
		assert.strictEqual(orgARow.organizationId, CHAIN_ORG_A_ID);
		assert.strictEqual(orgARow.entityId, "org-a-secret-entity");
		assert.strictEqual(orgARow.reason, "Original Tenant A reason");
		assert.ok(
			orgARow.createdAt.getTime() >= beforeA - 1_000 && orgARow.createdAt.getTime() <= afterA + 1_000,
			`expected server createdAt near [${beforeA}, ${afterA}], got ${orgARow.createdAt.toISOString()}`,
		);

		// Tenant B must stay strictly isolated with 1:1 audit_events / clinical_audit_logs parity and valid entryHash digests.
		// Note: when two rows share the exact same server `now` timestamp, PG18 chains in insertion order (row[0] -> row[1]),
		// while `verifyAuditHashChain` sorts ties by `id ASC` (can invert order if randomUUID() of row[0] > row[1]), so verify
		// the graph connectivity (exactly 1 genesis, each row's prevHash links to a unique predecessor or NULL, matching SHA-256).
		const assertChainGraphValid = (
			rows: ReadonlyArray<typeof auditEvents.$inferSelect>,
			label: string,
		) => {
			assert.ok(rows.length > 0, `${label}: expected non-empty audit_events`);
			const byEntryHash = new Map<string, string>();
			let genesisCount = 0;
			const referencedPrevHashes = new Set<string>();
			for (const row of rows) {
				assert.ok(row.entryHash, `${label}: missing entryHash on ${row.id}`);
				const expectedHash = computeAuditEventEntryHash({
					prevHash: row.prevHash,
					id: row.id,
					organizationId: row.organizationId,
					actorUserId: row.actorUserId,
					entityType: row.entityType,
					entityId: row.entityId,
					action: row.action,
					reason: row.reason,
					createdAt: row.createdAt,
				});
				assert.strictEqual(row.entryHash, expectedHash, `${label}: entryHash mismatch on ${row.id}`);
				assert.ok(!byEntryHash.has(row.entryHash), `${label}: duplicate entryHash`);
				byEntryHash.set(row.entryHash, row.id);
				if (row.prevHash === null) {
					genesisCount += 1;
				} else {
					assert.ok(!referencedPrevHashes.has(row.prevHash), `${label}: forked prevHash chain at ${row.id}`);
					referencedPrevHashes.add(row.prevHash);
				}
			}
			assert.strictEqual(genesisCount, 1, `${label}: expected exactly 1 genesis row, got ${genesisCount}`);
			for (const prevHash of referencedPrevHashes) {
				assert.ok(byEntryHash.has(prevHash), `${label}: dangling prevHash ${prevHash}`);
			}
		};
		const assertClinicalChainGraphValid = (
			rows: ReadonlyArray<typeof clinicalAuditLogs.$inferSelect>,
			label: string,
		) => {
			assert.ok(rows.length > 0, `${label}: expected non-empty clinical_audit_logs`);
			const byEntryHash = new Map<string, string>();
			let genesisCount = 0;
			const referencedPrevHashes = new Set<string>();
			for (const row of rows) {
				assert.ok(row.entryHash, `${label}: missing entryHash on ${row.id}`);
				const expectedHash = computeClinicalAuditEntryHash({
					prevHash: row.prevHash,
					id: row.id,
					organizationId: row.organizationId,
					actorUserId: row.actorUserId,
					userId: row.userId,
					action: row.action,
					eventType: row.eventType,
					entityType: row.entityType,
					entityId: row.entityId,
					resourceType: row.resourceType,
					resourceId: row.resourceId,
					createdAt: row.createdAt,
				});
				assert.strictEqual(row.entryHash, expectedHash, `${label}: entryHash mismatch on ${row.id}`);
				assert.ok(!byEntryHash.has(row.entryHash), `${label}: duplicate entryHash`);
				byEntryHash.set(row.entryHash, row.id);
				if (row.prevHash === null) {
					genesisCount += 1;
				} else {
					assert.ok(!referencedPrevHashes.has(row.prevHash), `${label}: forked prevHash chain at ${row.id}`);
					referencedPrevHashes.add(row.prevHash);
				}
			}
			assert.strictEqual(genesisCount, 1, `${label}: expected exactly 1 genesis row, got ${genesisCount}`);
			for (const prevHash of referencedPrevHashes) {
				assert.ok(byEntryHash.has(prevHash), `${label}: dangling prevHash ${prevHash}`);
			}
		};

		const orgBRows = await withFixtureTenant(CHAIN_ORG_B_ID, async (tx) => {
			const ae = await tx
				.select()
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, CHAIN_ORG_B_ID),
						inArray(auditEvents.id, [sharedEventId, foreignNewEventId]),
					),
				);
			const cal = await tx
				.select()
				.from(clinicalAuditLogs)
				.where(
					and(
						eq(clinicalAuditLogs.organizationId, CHAIN_ORG_B_ID),
						inArray(clinicalAuditLogs.id, [sharedEventId, foreignNewEventId]),
					),
				);
			return { ae, cal };
		});
		assert.deepStrictEqual(orgBRows.ae.map((r) => r.id).sort(), expectedOrgBIds);
		assert.deepStrictEqual(orgBRows.cal.map((r) => r.id).sort(), expectedOrgBIds);
		for (const row of orgBRows.ae) {
			assert.strictEqual(row.organizationId, CHAIN_ORG_B_ID);
			assert.notStrictEqual(row.entityId, "org-a-secret-entity");
			assert.notStrictEqual(row.reason, "Original Tenant A reason");
		}
		assertChainGraphValid(orgBRows.ae, "Tenant B audit_events");
		assertClinicalChainGraphValid(orgBRows.cal, "Tenant B clinical_audit_logs");

		// Deterministic ID ASC insertion order guarantees verifyAuditHashChain passes even for same-ms multi-row batches
		const orgBChainCheck = await withFixtureTenant(CHAIN_ORG_B_ID, async (tx) => {
			const aeChain = await verifyAuditHashChain(tx, {
				table: "audit_events",
				organizationId: CHAIN_ORG_B_ID,
			});
			const calChain = await verifyAuditHashChain(tx, {
				table: "clinical_audit_logs",
				organizationId: CHAIN_ORG_B_ID,
			});
			return { aeChain, calChain };
		});
		assert.strictEqual(
			orgBChainCheck.aeChain.valid,
			true,
			orgBChainCheck.aeChain.reason ?? "invalid Tenant B audit_events chain",
		);
		assert.strictEqual(
			orgBChainCheck.calChain.valid,
			true,
			orgBChainCheck.calChain.reason ?? "invalid Tenant B clinical_audit_logs chain",
		);

		// Verify Tenant A's newly inserted rows have clamped clientTimestamp meta, valid chain, and matching entryHash digests
		const orgARowCheck = await withFixtureTenant(CHAIN_ORG_A_ID, async (tx) => {
			const [aeRow] = await tx
				.select()
				.from(auditEvents)
				.where(and(eq(auditEvents.organizationId, CHAIN_ORG_A_ID), eq(auditEvents.id, sharedEventId)));
			const [calRow] = await tx
				.select()
				.from(clinicalAuditLogs)
				.where(
					and(
						eq(clinicalAuditLogs.organizationId, CHAIN_ORG_A_ID),
						eq(clinicalAuditLogs.id, sharedEventId),
					),
				);
			const aeChain = await verifyAuditHashChain(tx, {
				table: "audit_events",
				organizationId: CHAIN_ORG_A_ID,
			});
			const calChain = await verifyAuditHashChain(tx, {
				table: "clinical_audit_logs",
				organizationId: CHAIN_ORG_A_ID,
			});
			return { aeRow, calRow, aeChain, calChain };
		});
		assert.ok(orgARowCheck.aeRow, "Tenant A audit_events row must exist");
		assert.ok(orgARowCheck.calRow, "Tenant A clinical_audit_logs row must exist");
		assert.strictEqual(orgARowCheck.aeChain.valid, true, orgARowCheck.aeChain.reason ?? "invalid Tenant A audit_events chain");
		assert.strictEqual(orgARowCheck.calChain.valid, true, orgARowCheck.calChain.reason ?? "invalid Tenant A clinical_audit_logs chain");
		const orgAMeta = orgARowCheck.calRow.meta;
		assert.ok(orgAMeta && typeof orgAMeta === "object" && !Array.isArray(orgAMeta));
		assert.strictEqual("clientTimestampOriginal" in orgAMeta ? orgAMeta.clientTimestampOriginal : undefined, sharedTs);
		const clampedIso = "clientTimestampClamped" in orgAMeta && typeof orgAMeta.clientTimestampClamped === "string"
			? orgAMeta.clientTimestampClamped
			: null;
		assert.ok(clampedIso, "clientTimestampClamped must be stored in meta");
		const clampedMs = new Date(clampedIso).getTime();
		assert.ok(
			clampedMs <= afterA + 7 * 24 * 60 * 60 * 1_000 + 5_000,
			`expected clientTimestampClamped <= now+7d, got ${clampedIso}`,
		);
		assert.strictEqual(
			orgARowCheck.aeRow.entryHash,
			computeAuditEventEntryHash({
				prevHash: orgARowCheck.aeRow.prevHash,
				id: orgARowCheck.aeRow.id,
				organizationId: orgARowCheck.aeRow.organizationId,
				actorUserId: orgARowCheck.aeRow.actorUserId,
				entityType: orgARowCheck.aeRow.entityType,
				entityId: orgARowCheck.aeRow.entityId,
				action: orgARowCheck.aeRow.action,
				reason: orgARowCheck.aeRow.reason,
				createdAt: orgARowCheck.aeRow.createdAt,
			}),
		);
		assert.strictEqual(
			orgARowCheck.calRow.entryHash,
			computeClinicalAuditEntryHash({
				prevHash: orgARowCheck.calRow.prevHash,
				id: orgARowCheck.calRow.id,
				organizationId: orgARowCheck.calRow.organizationId,
				actorUserId: orgARowCheck.calRow.actorUserId,
				userId: orgARowCheck.calRow.userId,
				action: orgARowCheck.calRow.action,
				eventType: orgARowCheck.calRow.eventType,
				entityType: orgARowCheck.calRow.entityType,
				entityId: orgARowCheck.calRow.entityId,
				resourceType: orgARowCheck.calRow.resourceType,
				resourceId: orgARowCheck.calRow.resourceId,
				createdAt: orgARowCheck.calRow.createdAt,
			}),
		);
	});
});
