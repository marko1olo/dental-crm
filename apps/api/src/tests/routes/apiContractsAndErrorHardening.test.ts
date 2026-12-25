import assert from "node:assert";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { TOKEN_SECRET } from "../../routes/auth.js";
import { organizations, users } from "../../db/schema.js";
import { registerAnesthesiaRoutes } from "../../routes/anesthesia.js";
import { registerBillingRoutes } from "../../routes/billingRoutes/index.js";
import { registerFiscalReceiptRoutes } from "../../routes/fiscal/fiscalReceiptRoutes.js";
import { registerConsentRoutes } from "../../routes/consents/index.js";
import { registerDocumentRoutes } from "../../routes/documents.js";
import { registerFamilyFinanceRoutes } from "../../routes/finance_family.js";
import { inventoryRoutes } from "../../routes/inventory.js";
import { registerLabRoutes } from "../../routes/lab/index.js";
import { registerScheduleRoutes } from "../../routes/schedule.js";
import { registerStaffRoutes } from "../../routes/staff.js";
import { registerVisitRoutes } from "../../routes/visits.js";
import { registerAiAnalysisRoutes } from "../../routes/imaging/aiAnalysisRoutes.js";
import { registerStudiesRoutes } from "../../routes/imaging/studiesRoutes.js";
import {
	getRequestIdentity,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { fixtureUuid, withFixtureTenant } from "../support/fixtureOrganizations.js";

const FIXTURE = "apiContractsAndErrorHardening";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const USER_ID = fixtureUuid(FIXTURE, 10);
const SESSION_ID = fixtureUuid(FIXTURE, 20);

describe("Fastify API Route Contracts & Error Hardening (CWE-209 & SQL 22P02 Defense)", () => {
	let app: FastifyInstance;
	let clinicHeaders: Record<string, string>;
	let staffHeaders: Record<string, string>;
	const originalEnv = process.env;

	before(async () => {
		process.env = {
			...originalEnv,
			DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: "1",
		};

		app = Fastify({ logger: false });
		app.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});

		await registerVisitRoutes(app);
		await registerBillingRoutes(app);
		await registerFiscalReceiptRoutes(app);
		await registerScheduleRoutes(app);
		await app.register(inventoryRoutes, { prefix: "/api/inventory" });
		await registerStaffRoutes(app);
		await registerDocumentRoutes(app);
		await registerConsentRoutes(app);
		await registerFamilyFinanceRoutes(app);
		await registerLabRoutes(app);
		await registerStudiesRoutes(app);
		await registerAiAnalysisRoutes(app);
		await registerAnesthesiaRoutes(app);

		await app.ready();

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника контрактов API",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: USER_ID,
					organizationId: ORG_ID,
					fullName: "Владелец контрактов API",
					email: "api-contracts-owner@test.local",
					passwordHash: "synthetic-hash",
					role: "owner",
					isActive: true,
					currentSessionId: SESSION_ID,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						organizationId: ORG_ID,
						role: "owner",
						isActive: true,
						currentSessionId: SESSION_ID,
					},
				});
		});
		invalidateStaffSessionCache(USER_ID, ORG_ID);

		const clinicToken = signToken(
			{ organizationId: ORG_ID },
			TOKEN_SECRET(),
			3600,
		);
		clinicHeaders = {
			"x-dente-clinic-token": clinicToken,
		};

		const staffToken = signToken(
			{
				organizationId: ORG_ID,
				userId: USER_ID,
				role: "owner",
				sessionId: SESSION_ID,
			},
			TOKEN_SECRET(),
			3600,
		);
		staffHeaders = {
			"x-dente-clinic-token": clinicToken,
			"x-dente-staff-token": staffToken,
		};
	});

	after(async () => {
		invalidateStaffSessionCache(USER_ID, ORG_ID);
		await app.close();
		process.env = originalEnv;
	});

	// ==========================================
	// 1. Visits Route Contracts & SQL 22P02 Defense
	// ==========================================
	describe("1. Visits Route Contracts & SQL 22P02 Defense", () => {
		test("GET /api/visits/not-a-uuid/draft/autosave returns 400 VisitValidationError (not 500)", async () => {
			const res = await app.inject({
				method: "GET",
				url: "/api/visits/not-a-uuid/draft/autosave",
				headers: clinicHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "VisitValidationError");
			assert.strictEqual(body.reason, "invalid_uuid");
			assert.match(body.message, /Некорректный идентификатор приёма/);
		});

		test("POST /api/visits/not-a-uuid/apply-plan-items returns 400 ValidationError (not 500)", async () => {
			const res = await app.inject({
				method: "POST",
				url: "/api/visits/not-a-uuid/apply-plan-items",
				headers: clinicHeaders,
				payload: {
					planId: "123e4567-e89b-12d3-a456-426614174002",
					itemIds: ["123e4567-e89b-12d3-a456-426614174003"],
				},
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор приёма/);
		});

		test("POST /api/visits/not-a-uuid/complete-work-order returns 400 ValidationError (not 500)", async () => {
			const res = await app.inject({
				method: "POST",
				url: "/api/visits/not-a-uuid/complete-work-order",
				headers: clinicHeaders,
				payload: { status: "signed" },
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор приёма/);
		});

		test("GET /api/visits/not-a-uuid/consumables returns 400 ValidationError (not 500)", async () => {
			const res = await app.inject({
				method: "GET",
				url: "/api/visits/not-a-uuid/consumables",
				headers: clinicHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор приёма/);
		});

		test("POST /api/visits/not-a-uuid/consumables returns 400 ValidationError (not 500)", async () => {
			const res = await app.inject({
				method: "POST",
				url: "/api/visits/not-a-uuid/consumables",
				headers: clinicHeaders,
				payload: {
					bundleType: "standard_kit",
				},
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор приёма/);
		});

		test("POST /api/visits/{id}/consumables with non-UUID idempotency-key returns 400 InvalidIdempotencyKey", async () => {
			const validVisitId = "123e4567-e89b-12d3-a456-426614174000";
			const res = await app.inject({
				method: "POST",
				url: `/api/visits/${validVisitId}/consumables`,
				headers: {
					...clinicHeaders,
					"idempotency-key": "not-a-valid-uuid-key",
				},
				payload: {
					bundleType: "standard_kit",
				},
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "InvalidIdempotencyKey");
		});
	});

	// ==========================================
	// 2. Billing & Finance Contracts
	// ==========================================
	describe("2. Billing & Finance Contracts", () => {
		test("Removed 2FP aliases POST /api/invoices/:id/pay and POST /api/billing/payments return 404, while POST /api/finance/payments rejects bare clinic token (401) and non-UUID documentId (400)", async () => {
			const removedInvoicePay = await app.inject({
				method: "POST",
				url: "/api/invoices/not-a-uuid/pay",
				headers: staffHeaders,
				payload: { amountRub: 1500 },
			});
			assert.strictEqual(removedInvoicePay.statusCode, 404);

			const removedBillingPost = await app.inject({
				method: "POST",
				url: "/api/billing/payments",
				headers: staffHeaders,
				payload: { amountRub: 1500 },
			});
			assert.strictEqual(removedBillingPost.statusCode, 404);

			const bareRes = await app.inject({
				method: "POST",
				url: "/api/finance/payments",
				headers: clinicHeaders,
				payload: {
					documentId: "not-a-uuid",
					amountRub: 1500,
				},
			});
			assert.strictEqual(bareRes.statusCode, 401);

			const res = await app.inject({
				method: "POST",
				url: "/api/finance/payments",
				headers: staffHeaders,
				payload: {
					documentId: "not-a-uuid",
					amountRub: 1500,
					method: "card",
					clientMutationId: "123e4567-e89b-12d3-a456-426614174098",
				},
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "BillingValidationError");
		});

		test("POST /api/fiscal/queue/not-a-uuid/retry returns 400 ValidationError (not 500)", async () => {
			const res = await app.inject({
				method: "POST",
				url: "/api/fiscal/queue/not-a-uuid/retry",
				headers: { ...staffHeaders, "idempotency-key": "123e4567-e89b-12d3-a456-426614174099" },
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный UUID записи фискальной очереди/);
		});

		test("POST /api/finance/payments with missing idempotency key returns 400 BillingValidationError", async () => {
			const res = await app.inject({
				method: "POST",
				url: "/api/finance/payments",
				headers: staffHeaders,
				payload: {
					patientId: "123e4567-e89b-12d3-a456-426614174001",
					amountRub: 2500,
					method: "cash",
				},
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "BillingValidationError");
		});

		test("POST /api/finance/payments with negative amount returns 400 BillingValidationError", async () => {
			const res = await app.inject({
				method: "POST",
				url: "/api/finance/payments",
				headers: staffHeaders,
				payload: {
					patientId: "123e4567-e89b-12d3-a456-426614174001",
					amountRub: -500,
					method: "cash",
					clientMutationId: "123e4567-e89b-12d3-a456-426614174099",
				},
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "BillingValidationError");
		});
	});

	// ==========================================
	// 3. Appointments & Schedule Query Contracts
	// ==========================================
	describe("3. Appointments & Schedule Query Contracts", () => {
		test("GET /api/appointments?doctorId=not-a-uuid returns 400 AppointmentValidationError", async () => {
			const res = await app.inject({
				method: "GET",
				url: "/api/appointments?doctorId=not-a-uuid",
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "AppointmentValidationError");
			assert.match(body.message, /Некорректный идентификатор врача/);
		});

		test("GET /api/appointments?patientId=not-a-uuid returns 400 AppointmentValidationError", async () => {
			const res = await app.inject({
				method: "GET",
				url: "/api/appointments?patientId=not-a-uuid",
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "AppointmentValidationError");
			assert.match(body.message, /Некорректный идентификатор пациента/);
		});

		test("GET /api/appointments?date=invalid-date returns 400 AppointmentValidationError", async () => {
			const res = await app.inject({
				method: "GET",
				url: "/api/appointments?date=invalid-date",
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "AppointmentValidationError");
			assert.match(body.message, /Некорректный формат даты/);
		});

		test("GET /api/appointments/not-a-uuid returns 400 AppointmentValidationError", async () => {
			const res = await app.inject({
				method: "GET",
				url: "/api/appointments/not-a-uuid",
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.code, "AppointmentValidationError");
		});
	});

	// ==========================================
	// 4. Inventory Catalog Mutation Contracts
	// ==========================================
	describe("4. Inventory Catalog Mutation Contracts", () => {
		test("PUT /api/inventory/:org/not-a-uuid returns 404 Item not found (not 500)", async () => {
			const res = await app.inject({
				method: "PUT",
				url: `/api/inventory/${ORG_ID}/not-a-uuid`,
				headers: staffHeaders,
				payload: {
					name: "Композит световой",
				},
			});

			assert.strictEqual(res.statusCode, 404);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "Item not found");
		});

		test("DELETE /api/inventory/:org/not-a-uuid returns 404 Item not found (not 500)", async () => {
			const res = await app.inject({
				method: "DELETE",
				url: `/api/inventory/${ORG_ID}/not-a-uuid`,
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 404);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "Item not found");
		});

		test("PATCH /api/inventory/items/not-a-uuid returns 404 Item not found (not 500)", async () => {
			const res = await app.inject({
				method: "PATCH",
				url: "/api/inventory/items/not-a-uuid",
				headers: staffHeaders,
				payload: {
					criticalThreshold: 10,
				},
			});

			assert.strictEqual(res.statusCode, 404);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "Item not found");
		});
	});

	// ==========================================
	// 5. Staff Mutation Route Contracts
	// ==========================================
	describe("5. Staff Mutation Route Contracts", () => {
		test("PUT /api/staff/not-a-uuid/profile returns 400 ValidationError (not 500)", async () => {
			const res = await app.inject({
				method: "PUT",
				url: "/api/staff/not-a-uuid/profile",
				headers: staffHeaders,
				payload: {
					fullName: "Доктор Айболит",
				},
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор сотрудника/);
		});

		test("POST /api/staff/not-a-uuid/terminate-session returns 400 ValidationError (not 500)", async () => {
			const res = await app.inject({
				method: "POST",
				url: "/api/staff/not-a-uuid/terminate-session",
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор сотрудника/);
		});
	});

	// ==========================================
	// 6. Documents & Invoicing SQL 22P02 Defense
	// ==========================================
	describe("6. Documents & Invoicing SQL 22P02 Defense", () => {
		test("POST /api/documents/not-a-uuid/issue returns 400 (not 500 SQL 22P02)", async () => {
			const res = await app.inject({
				method: "POST",
				url: "/api/documents/not-a-uuid/issue",
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.match(body.message, /Некорректный идентификатор документа/);
		});

		test("POST /api/documents/not-a-uuid/void returns 400 (not 500 SQL 22P02)", async () => {
			const res = await app.inject({
				method: "POST",
				url: "/api/documents/not-a-uuid/void",
				headers: staffHeaders,
				payload: { reason: "Ошибочно оформленный документ" },
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.match(body.message, /Некорректный идентификатор документа/);
		});

		test("GET /api/documents/not-a-uuid/pdf returns 400 (not 500 SQL 22P02)", async () => {
			const res = await app.inject({
				method: "GET",
				url: "/api/documents/not-a-uuid/pdf",
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.match(body.message, /Некорректный идентификатор документа/);
		});
	});

	// ==========================================
	// 7. Informed Consents SQL 22P02 Defense
	// ==========================================
	describe("7. Informed Consents SQL 22P02 Defense", () => {
		test("GET /api/patients/not-a-uuid/consents returns 400 (not 500 SQL 22P02)", async () => {
			const res = await app.inject({
				method: "GET",
				url: "/api/patients/not-a-uuid/consents",
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор пациента/);
		});

		test("POST /api/patients/not-a-uuid/consents returns 400 (not 500 SQL 22P02)", async () => {
			const res = await app.inject({
				method: "POST",
				url: "/api/patients/not-a-uuid/consents",
				headers: { ...staffHeaders, "idempotency-key": generateUuidV7() },
				payload: {
					templateId: "general_treatment",
				},
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор пациента/);
		});
	});

	// ==========================================
	// 8. Family Finance SQL 22P02 Defense
	// ==========================================
	describe("8. Family Finance SQL 22P02 Defense", () => {
		test("GET /api/finance/family/patient/not-a-uuid returns 400 (not 500 SQL 22P02)", async () => {
			const res = await app.inject({
				method: "GET",
				url: "/api/finance/family/patient/not-a-uuid",
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор пациента/);
		});

		test("GET /api/finance/family/not-a-uuid/history returns 400 (not 500 SQL 22P02)", async () => {
			const res = await app.inject({
				method: "GET",
				url: "/api/finance/family/not-a-uuid/history",
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор семейной группы/);
		});
	});

	// ==========================================
	// 9. Lab Orders & ZTL SQL 22P02 Defense
	// ==========================================
	describe("9. Lab Orders & ZTL SQL 22P02 Defense", () => {
		test("PUT /api/lab/orders/not-a-uuid returns 400 (not 500 SQL 22P02)", async () => {
			const res = await app.inject({
				method: "PUT",
				url: "/api/lab/orders/not-a-uuid",
				headers: staffHeaders,
				payload: {
					patientId: USER_ID,
					prosthesisType: "crown_zirconia",
					toothNumbers: [16],
				},
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор заказа ЗТЛ/);
		});

		test("PATCH /api/lab/orders/not-a-uuid returns 400 (not 500 SQL 22P02)", async () => {
			const res = await app.inject({
				method: "PATCH",
				url: "/api/lab/orders/not-a-uuid",
				headers: staffHeaders,
				payload: {
					stage: "model_cast",
				},
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор заказа ЗТЛ/);
		});

		test("DELETE /api/lab/orders/not-a-uuid returns 400 (not 500 SQL 22P02)", async () => {
			const res = await app.inject({
				method: "DELETE",
				url: "/api/lab/orders/not-a-uuid",
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор заказа ЗТЛ/);
		});
	});

	// ==========================================
	// 10. X-Ray & Imaging PACS SQL 22P02 Defense
	// ==========================================
	describe("10. X-Ray & Imaging PACS SQL 22P02 Defense", () => {
		test("GET /api/imaging/studies/not-a-uuid returns 400 (not 500 SQL 22P02)", async () => {
			const res = await app.inject({
				method: "GET",
				url: "/api/imaging/studies/not-a-uuid",
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор снимка/);
		});

		test("GET /api/imaging/studies/not-a-uuid/file returns 400 (not 500 SQL 22P02)", async () => {
			const res = await app.inject({
				method: "GET",
				url: "/api/imaging/studies/not-a-uuid/file",
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор снимка/);
		});

		test("POST /api/imaging/studies/not-a-uuid/analyze returns 400 (not 500 SQL 22P02)", async () => {
			const res = await app.inject({
				method: "POST",
				url: "/api/imaging/studies/not-a-uuid/analyze",
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор снимка/);
		});

		test("PATCH /api/imaging/studies/not-a-uuid returns 400 (not 500 SQL 22P02)", async () => {
			const res = await app.inject({
				method: "PATCH",
				url: "/api/imaging/studies/not-a-uuid",
				headers: staffHeaders,
				payload: { title: "Контрольный снимок" },
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор снимка/);
		});

		test("PATCH /api/imaging/studies/not-a-uuid with toothCode returns 400 (and 0-caller bind-tooth alias is absent)", async () => {
			assert.strictEqual(
				app.hasRoute({ method: "POST", url: "/api/imaging/studies/:id/bind-tooth" }),
				false,
			);
			const res = await app.inject({
				method: "PATCH",
				url: "/api/imaging/studies/not-a-uuid",
				headers: staffHeaders,
				payload: { toothCode: "16" },
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор снимка/);
		});
	});

	// ==========================================
	// 11. Anesthesia Protocols SQL 22P02 Defense
	// ==========================================
	describe("11. Anesthesia Protocols SQL 22P02 Defense", () => {
		test("GET /api/anesthesia/patients/not-a-uuid/logs returns 400 (not 500 SQL 22P02)", async () => {
			const res = await app.inject({
				method: "GET",
				url: "/api/anesthesia/patients/not-a-uuid/logs",
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор пациента/);
		});

		test("DELETE /api/anesthesia/logs/not-a-uuid returns 400 (not 500 SQL 22P02)", async () => {
			const res = await app.inject({
				method: "DELETE",
				url: "/api/anesthesia/logs/not-a-uuid",
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор записи анестезии/);
		});

		test("POST /api/anesthesia/patients/not-a-uuid/logs returns 400 (not 500 SQL 22P02)", async () => {
			const res = await app.inject({
				method: "POST",
				url: "/api/anesthesia/patients/not-a-uuid/logs",
				headers: staffHeaders,
				payload: {
					technique: "infiltration",
					drug: "articaine",
					carpulesAdministered: 1.0,
				},
			});

			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.error, "ValidationError");
			assert.match(body.message, /Некорректный идентификатор пациента/);
		});
	});

	// ==========================================
	// 12. Batch A Zod Route Validation (Inventory & Visit Open)
	// ==========================================
	describe("12. Batch A Zod Route Validation (Inventory & Visit Open)", () => {
		test("GET /api/inventory/not-a-uuid/rules returns 400 ValidationError", async () => {
			const res = await app.inject({
				method: "GET",
				url: "/api/inventory/not-a-uuid/rules",
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			assert.strictEqual(JSON.parse(res.body).error, "ValidationError");
		});

		test("GET /api/inventory/:org/rules?serviceId=not-a-uuid returns 400 ValidationError", async () => {
			const res = await app.inject({
				method: "GET",
				url: `/api/inventory/${ORG_ID}/rules?serviceId=not-a-uuid`,
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			assert.strictEqual(JSON.parse(res.body).error, "ValidationError");
		});

		test("POST /api/inventory/storno with invalid organizationId in body returns 400 ValidationError", async () => {
			const res = await app.inject({
				method: "POST",
				url: "/api/inventory/storno",
				headers: staffHeaders,
				payload: { organizationId: "not-a-uuid" },
			});

			assert.strictEqual(res.statusCode, 400);
			assert.strictEqual(JSON.parse(res.body).error, "ValidationError");
		});

		test("GET /api/appointments/not-a-uuid/visit returns 400 VisitValidationError", async () => {
			const res = await app.inject({
				method: "GET",
				url: "/api/appointments/not-a-uuid/visit",
				headers: staffHeaders,
			});

			assert.strictEqual(res.statusCode, 400);
			assert.strictEqual(JSON.parse(res.body).error, "VisitValidationError");
		});

		test("POST /api/appointments/not-a-uuid/visit returns 400 VisitValidationError", async () => {
			const res = await app.inject({
				method: "POST",
				url: "/api/appointments/not-a-uuid/visit",
				headers: staffHeaders,
				payload: {},
			});

			assert.strictEqual(res.statusCode, 400);
			assert.strictEqual(JSON.parse(res.body).error, "VisitValidationError");
		});
	});
});
