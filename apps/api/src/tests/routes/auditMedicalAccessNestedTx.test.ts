import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { pool } from "../../db/client.js";
import { dbRaw } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	auditEvents,
	clinicalAuditLogs,
	electronicPrescriptions,
	labOrders,
	organizations,
	patients,
	users,
	warrantyCertificates,
} from "../../db/schema.js";
import { clearInMemoryIdempotencyCache } from "../../plugins/idempotencyModules/idempotencyStorageEngine.js";
import { handleIssueWarrantyPassport } from "../../routes/lab/pipelineModules/warrantyPassportIssueHandler.js";
import { registerLabPipelineRoutes } from "../../routes/lab/pipelineRoutes.js";
import { handleCreatePrescription } from "../../routes/prescriptions/prescriptionCreateHandler.js";
import { registerPrescriptionRoutes } from "../../routes/prescriptions.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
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
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "auditMedicalAccessNestedTx";
const ORG_ID = fixtureUuid(NS, 1);
const DOCTOR_ID = fixtureUuid(NS, 10);
const SESSION_ID = fixtureUuid(NS, 11);
const PATIENT_ID = fixtureUuid(NS, 20);
const LAB_ORDER_OK_ID = fixtureUuid(NS, 30);
const LAB_ORDER_ROLLBACK_ID = fixtureUuid(NS, 31);
const LAB_ORDER_WARM_ID = fixtureUuid(NS, 32);
const TEST_SECRET = "nested-tx-audit-secret-key-32ch!!".padEnd(48, "n");

function extractSqlText(arg: unknown): string {
	if (typeof arg === "string") return arg;
	if (typeof arg === "object" && arg !== null && "text" in arg) {
		return String(Reflect.get(arg, "text"));
	}
	return "";
}

async function countPoolConnects<T>(
	fn: () => Promise<T>,
): Promise<{ result: T; connects: number }> {
	let connects = 0;
	const origConnect = pool.connect.bind(pool);
	Reflect.set(pool, "connect", async (...args: unknown[]) => {
		connects += 1;
		return Reflect.apply(origConnect, pool, args);
	});
	try {
		const result = await fn();
		return { result, connects };
	} finally {
		Reflect.set(pool, "connect", origConnect);
	}
}

async function withFailOnSqlOnce<T>(
	match: RegExp,
	fn: () => Promise<T>,
): Promise<{ result: T; triggeredCount: number; connects: number }> {
	let triggeredCount = 0;
	let connects = 0;
	const origConnect = pool.connect.bind(pool);
	const origQueryByClient = new WeakMap<object, (...qArgs: unknown[]) => unknown>();
	const patchedClients: object[] = [];

	Reflect.set(pool, "connect", async (...args: unknown[]) => {
		connects += 1;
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
				if (match.test(sqlText) && triggeredCount === 0) {
					triggeredCount += 1;
					return Promise.reject(new Error("Simulated post-audit idempotency finalize failure"));
				}
				return Reflect.apply(origQuery, client, qArgs);
			});
		}
		return client;
	});

	try {
		const result = await fn();
		return { result, triggeredCount, connects };
	} finally {
		for (const client of patchedClients) {
			const origQuery = origQueryByClient.get(client);
			if (origQuery) {
				Reflect.set(client, "query", origQuery);
			}
		}
		Reflect.set(pool, "connect", origConnect);
	}
}

async function countAuditRowsByAction(action: string): Promise<{
	auditEventsCount: number;
	clinicalAuditCount: number;
}> {
	return withTenantReadCtx(ORG_ID, async (tx) => {
		const [ae, ca] = await Promise.all([
			tx
				.select({ id: auditEvents.id })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.action, action),
					),
				),
			tx
				.select({ id: clinicalAuditLogs.id })
				.from(clinicalAuditLogs)
				.where(
					and(
						eq(clinicalAuditLogs.organizationId, ORG_ID),
						eq(clinicalAuditLogs.action, action),
					),
				),
		]);
		return { auditEventsCount: ae.length, clinicalAuditCount: ca.length };
	});
}

describe("auditMedicalAccessFromRequest nested TX fix (live PG18)", () => {
	const originalEnv = { ...process.env };
	let app: FastifyInstance;
	let clinicToken = "";
	let doctorToken = "";

	function authHeaders(idempotencyKey: string): Record<string, string> {
		return {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: doctorToken,
			"idempotency-key": idempotencyKey,
		};
	}

	before(async () => {
		clearInMemoryIdempotencyCache();
		process.env.NODE_ENV = "development";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);

		await purgeFixtureOrganizations([ORG_ID]);
		const runTag = `${Date.now().toString(36)}-${generateUuidV7().slice(0, 8)}`;
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника NestedTxAudit" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Врач Аудит Тест",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Аудит Тест",
					birthDate: "1988-03-14",
					phone: "+79005559900",
				})
				.onConflictDoNothing();
			await tx
				.insert(labOrders)
				.values([
					{
						id: LAB_ORDER_WARM_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						doctorId: DOCTOR_ID,
						orderNumber: `ЛО-WARM-${runTag}`,
						secureToken: `tok-warm-${generateUuidV7()}`,
						toothFdi: "16",
						material: "Цирконий",
						colorVita: "A2",
						status: "completed",
						isLockedInstalled: true,
						completedAt: new Date(),
					},
					{
						id: LAB_ORDER_OK_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						doctorId: DOCTOR_ID,
						orderNumber: `ЛО-OK-${runTag}`,
						secureToken: `tok-ok-${generateUuidV7()}`,
						toothFdi: "26",
						material: "Дисиликат лития",
						colorVita: "A1",
						status: "completed",
						isLockedInstalled: true,
						completedAt: new Date(),
					},
					{
						id: LAB_ORDER_ROLLBACK_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						doctorId: DOCTOR_ID,
						orderNumber: `ЛО-RB-${runTag}`,
						secureToken: `tok-rb-${generateUuidV7()}`,
						toothFdi: "36",
						material: "Цирконий",
						colorVita: "A3",
						status: "completed",
						isLockedInstalled: true,
						completedAt: new Date(),
					},
				])
				.onConflictDoNothing();
		});

		clinicToken = signToken({ organizationId: ORG_ID, type: "clinic" }, TEST_SECRET, 3600);
		doctorToken = (
			await issueStaffSession({
				sessionId: SESSION_ID,
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_ID,
					fullName: "Врач Аудит Тест",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				ttlSeconds: 3600,
			})
		).staffToken;

		app = await createIdempotentTenantTestApp();
		await registerLabPipelineRoutes(app);
		await registerPrescriptionRoutes(app);
		await app.ready();

		// Warm staff session cache before measuring pool.connect counts
		const warmRes = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_ORDER_WARM_ID}/warranty-passport`,
			headers: authHeaders(generateUuidV7()),
			payload: {},
		});
		assert.equal(warmRes.statusCode, 200, warmRes.body);
	});

	after(async () => {
		await app.close();
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		clearInMemoryIdempotencyCache();
		await purgeFixtureOrganizations([ORG_ID]);
		process.env = { ...originalEnv };
		resetAuthSecretCacheForTests();
	});

	it("1. POST /api/lab/orders/:id/warranty-passport uses single pool.connect and rolls back audit atomically", async () => {
		const beforeCounts = await countAuditRowsByAction("ISSUE_WARRANTY_PASSPORT");

		// 1a. Happy path: strictly 1 pool.connect (no nested connection deadlock under max:5)
		const okRun = await countPoolConnects(() =>
			app.inject({
				method: "POST",
				url: `/api/lab/orders/${LAB_ORDER_OK_ID}/warranty-passport`,
				headers: authHeaders(generateUuidV7()),
				payload: {},
			}),
		);
		assert.equal(okRun.result.statusCode, 200, okRun.result.body);
		assert.equal(
			okRun.connects,
			1,
			`Expected single pool.connect for warranty passport issue, got ${okRun.connects}`,
		);
		const afterOkCounts = await countAuditRowsByAction("ISSUE_WARRANTY_PASSPORT");
		assert.equal(afterOkCounts.auditEventsCount, beforeCounts.auditEventsCount + 1);
		assert.equal(afterOkCounts.clinicalAuditCount, beforeCounts.clinicalAuditCount + 1);

		// 1b. Post-audit outer TX failure rolls back BOTH warranty_certificates AND audit rows
		const certsBeforeRb = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: warrantyCertificates.id })
				.from(warrantyCertificates)
				.where(eq(warrantyCertificates.organizationId, ORG_ID)),
		);
		const rbRun = await withFailOnSqlOnce(/update\s+"?idempotency_keys"?/i, () =>
			app.inject({
				method: "POST",
				url: `/api/lab/orders/${LAB_ORDER_ROLLBACK_ID}/warranty-passport`,
				headers: authHeaders(generateUuidV7()),
				payload: {},
			}),
		);
		assert.equal(rbRun.triggeredCount, 1);
		assert.equal(rbRun.result.statusCode, 500, rbRun.result.body);
		assert.equal(rbRun.connects, 1, `Rollback path must use 1 pool.connect, got ${rbRun.connects}`);

		const certsAfterRb = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: warrantyCertificates.id })
				.from(warrantyCertificates)
				.where(eq(warrantyCertificates.organizationId, ORG_ID)),
		);
		assert.equal(
			certsAfterRb.length,
			certsBeforeRb.length,
			"warranty_certificates insert must roll back with outer TX",
		);
		const afterRbCounts = await countAuditRowsByAction("ISSUE_WARRANTY_PASSPORT");
		assert.equal(
			afterRbCounts.auditEventsCount,
			afterOkCounts.auditEventsCount,
			"audit_events must roll back atomically with warranty passport TX",
		);
		assert.equal(
			afterRbCounts.clinicalAuditCount,
			afterOkCounts.clinicalAuditCount,
			"clinical_audit_logs must roll back atomically with warranty passport TX",
		);
	});

	it("2. POST /api/prescriptions uses single pool.connect and rolls back audit atomically", async () => {
		const beforeCounts = await countAuditRowsByAction("CREATE_PRESCRIPTION");
		const rxPayload = {
			patientId: PATIENT_ID,
			formType: "form_107_1_u",
			validityPeriod: "days_60",
			items: [
				{
					innLatin: "Nimesulide",
					dosageFormLatin: "granules",
					dosageDoseConcentration: "100 mg",
					dispenseInstructionLatin: "D.t.d. N 10 in gran.",
					signatureDirectionRussian: "По 1 пакетику 2 раза в день после еды",
					quantityPackages: 1,
				},
			],
		};

		// 2a. Happy path: strictly 1 pool.connect
		const okRun = await countPoolConnects(() =>
			app.inject({
				method: "POST",
				url: "/api/prescriptions",
				headers: authHeaders(generateUuidV7()),
				payload: rxPayload,
			}),
		);
		assert.equal(okRun.result.statusCode, 201, okRun.result.body);
		assert.equal(
			okRun.connects,
			1,
			`Expected single pool.connect for POST /api/prescriptions, got ${okRun.connects}`,
		);
		const afterOkCounts = await countAuditRowsByAction("CREATE_PRESCRIPTION");
		assert.equal(afterOkCounts.auditEventsCount, beforeCounts.auditEventsCount + 1);
		assert.equal(afterOkCounts.clinicalAuditCount, beforeCounts.clinicalAuditCount + 1);

		// 2b. Post-audit outer TX failure rolls back BOTH electronic_prescriptions AND audit rows
		const rxBeforeRb = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: electronicPrescriptions.id })
				.from(electronicPrescriptions)
				.where(eq(electronicPrescriptions.organizationId, ORG_ID)),
		);
		const rbRun = await withFailOnSqlOnce(/update\s+"?idempotency_keys"?/i, () =>
			app.inject({
				method: "POST",
				url: "/api/prescriptions",
				headers: authHeaders(generateUuidV7()),
				payload: rxPayload,
			}),
		);
		assert.equal(rbRun.triggeredCount, 1);
		assert.equal(rbRun.result.statusCode, 500, rbRun.result.body);
		assert.equal(rbRun.connects, 1, `Rollback path must use 1 pool.connect, got ${rbRun.connects}`);

		const rxAfterRb = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: electronicPrescriptions.id })
				.from(electronicPrescriptions)
				.where(eq(electronicPrescriptions.organizationId, ORG_ID)),
		);
		assert.equal(
			rxAfterRb.length,
			rxBeforeRb.length,
			"electronic_prescriptions insert must roll back with outer TX",
		);
		const afterRbCounts = await countAuditRowsByAction("CREATE_PRESCRIPTION");
		assert.equal(
			afterRbCounts.auditEventsCount,
			afterOkCounts.auditEventsCount,
			"audit_events must roll back atomically with prescription TX",
		);
		assert.equal(
			afterRbCounts.clinicalAuditCount,
			afterOkCounts.clinicalAuditCount,
			"clinical_audit_logs must roll back atomically with prescription TX",
		);
	});

	it("3. Direct handler invocation outside ALS reuses passed tx (0 extra pool.connect) and avoids SQL error leak", async () => {
		const createReplyStub = () => {
			let statusCode = 200;
			let body: unknown = null;
			const replyObj = {
				header: () => replyObj,
				code: (code: number) => {
					statusCode = code;
					return replyObj;
				},
				status: (code: number) => {
					statusCode = code;
					return replyObj;
				},
				send: (payload: unknown) => {
					body = payload;
					return replyObj;
				},
			};
			return { reply: replyObj, getStatus: () => statusCode, getBody: () => body };
		};

		// 3a. handleIssueWarrantyPassport with raw tx outside ALS: total pool.connect MUST remain 1
		const wpRun = await countPoolConnects(async () => {
			await dbRaw.transaction(async (rawTx) => {
				const stub = createReplyStub();
				const fakeRequest = {
					params: { id: LAB_ORDER_OK_ID },
					headers: {
						[CLINIC_TOKEN_HEADER]: clinicToken,
						[STAFF_TOKEN_HEADER]: doctorToken,
					},
					ip: "127.0.0.1",
					user: {
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						role: "doctor",
						fullName: "Врач Аудит Тест",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
					log: {
						debug: () => undefined,
						warn: () => undefined,
						error: () => undefined,
					},
				};
				await Reflect.apply(handleIssueWarrantyPassport, undefined, [
					fakeRequest,
					stub.reply,
					{ organizationId: ORG_ID, tx: rawTx },
				]);
				assert.equal(stub.getStatus(), 200);
			});
		});
		assert.equal(
			wpRun.connects,
			1,
			`handleIssueWarrantyPassport with explicit tx outside ALS MUST open 0 nested pool connections (got ${wpRun.connects})`,
		);

		// 3b. handleCreatePrescription with raw tx outside ALS: total pool.connect MUST remain 1
		const rxRun = await countPoolConnects(async () => {
			await dbRaw.transaction(async (rawTx) => {
				const stub = createReplyStub();
				const fakeRequest = {
					body: {
						patientId: PATIENT_ID,
						formType: "form_107_1_u",
						validityPeriod: "days_60",
						items: [
							{
								innLatin: "Nimesulide",
								dosageFormLatin: "granules",
								dosageDoseConcentration: "100 mg",
								dispenseInstructionLatin: "D.t.d. N 10 in gran.",
								signatureDirectionRussian: "По 1 пакетику 2 раза в день после еды",
								quantityPackages: 1,
							},
						],
					},
					headers: {
						[CLINIC_TOKEN_HEADER]: clinicToken,
						[STAFF_TOKEN_HEADER]: doctorToken,
					},
					ip: "127.0.0.1",
					user: {
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						role: "doctor",
						fullName: "Врач Аудит Тест",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
					log: {
						debug: () => undefined,
						warn: () => undefined,
						error: () => undefined,
					},
				};
				await Reflect.apply(handleCreatePrescription, undefined, [
					{
						tx: rawTx,
						organizationId: ORG_ID,
						principal: {
							userId: DOCTOR_ID,
							organizationId: ORG_ID,
							role: "doctor",
							clinicalRole: "doctor",
							isMedicalWorker: true,
							canSignMedicalRecords: true,
						},
						request: fakeRequest,
						reply: stub.reply,
					},
				]);
				assert.equal(stub.getStatus(), 201);
			});
		});
		assert.equal(
			rxRun.connects,
			1,
			`handleCreatePrescription with explicit tx outside ALS MUST open 0 nested pool connections (got ${rxRun.connects})`,
		);

		// 3c. Verify warrantyPassportIssueHandler catch never leaks raw err.message / details on 500
		const failRun = await withFailOnSqlOnce(/select[\s\S]*from\s+"?lab_orders"?/i, () =>
			app.inject({
				method: "POST",
				url: `/api/lab/orders/${LAB_ORDER_OK_ID}/warranty-passport`,
				headers: authHeaders(generateUuidV7()),
				payload: {},
			}),
		);
		assert.equal(failRun.triggeredCount, 1);
		assert.equal(failRun.result.statusCode, 500);
		assert.equal(failRun.result.body.includes("Simulated"), false, "500 body must not leak internal error details");
		assert.equal(failRun.result.body.includes("\"details\""), false, "500 body must not expose details field");
	});
});
