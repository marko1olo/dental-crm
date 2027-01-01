import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	auditEvents,
	clinics,
	communicationOutbox,
	organizations,
	patientInvoices,
	patients,
	treatmentPlanItemsNew,
	treatmentPlans,
	treatmentPlanStages,
	users,
} from "../../db/schema.js";
import { treatmentPlanRoutes } from "../../routes/treatmentPlanRoutes.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const FIXTURE = "pepSignCrud";
const TEST_SECRET = "pep-sign-crud-rls-test-secret---".padEnd(48, "c");
const ORG_ID = fixtureUuid(FIXTURE, 1);
const CLINIC_ID = fixtureUuid(FIXTURE, 4);
const PATIENT_ID = fixtureUuid(FIXTURE, 2);
const DOCTOR_ID = fixtureUuid(FIXTURE, 3);
const OTHER_ORG_ID = fixtureUuid(FIXTURE, 101);
const OTHER_CLINIC_ID = fixtureUuid(FIXTURE, 102);
const OTHER_DOCTOR_ID = fixtureUuid(FIXTURE, 103);
const OTHER_PATIENT_ID = fixtureUuid(FIXTURE, 104);

describe("Treatment Plan CRUD & PEP (SMS/QR) Digital Signature API", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};

	let app: FastifyInstance;
	let clinicToken = "";
	let staffToken = "";
	let otherClinicToken = "";
	let otherStaffToken = "";
	let samplePlanId = "";
	let sampleStageId = "";

	function orgHeaders(withIdempotency = false): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			...(withIdempotency ? { "idempotency-key": randomUUID() } : {}),
		};
	}

	function otherHeaders(
		withIdempotency = false,
		spoofOrgId?: string,
	): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: otherClinicToken,
			[STAFF_TOKEN_HEADER]: otherStaffToken,
			...(withIdempotency ? { "idempotency-key": randomUUID() } : {}),
			...(spoofOrgId
				? {
						[ORGANIZATION_HEADER]: spoofOrgId,
						organizationid: spoofOrgId,
						"x-dente-organization-id": spoofOrgId,
					}
				: {}),
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		await withFixtureTenant(ORG_ID, async () => {
			await db
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника ДЕНТЕ ПЭП Экспресс",
				})
				.onConflictDoNothing();
			await db
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Филиал ПЭП Экспресс",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Д-р Кузнецов И.В.",
					role: "doctor",
					specialties: ["Терапия", "Хирургия"],
					isActive: true,
				})
				.onConflictDoNothing();
			await db
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Смирнов Алексей Павлович",
					phone: "+79991234567",
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(OTHER_ORG_ID, async () => {
			await db
				.insert(organizations)
				.values({
					id: OTHER_ORG_ID,
					name: "Чужая клиника ПЭП Экспресс",
				})
				.onConflictDoNothing();
			await db
				.insert(clinics)
				.values({
					id: OTHER_CLINIC_ID,
					organizationId: OTHER_ORG_ID,
					name: "Чужой филиал ПЭП Экспресс",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: OTHER_DOCTOR_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Врач ПЭП",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
			await db
				.insert(patients)
				.values({
					id: OTHER_PATIENT_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Пациент ПЭП",
					phone: "+79990001234",
				})
				.onConflictDoNothing();
		});

		app = createTenantTestApp();
		await app.register(treatmentPlanRoutes);
		await app.ready();

		const secret = authTokenSecret();
		clinicToken = signToken(
			{ organizationId: ORG_ID, clinicId: CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);
		otherClinicToken = signToken(
			{ organizationId: OTHER_ORG_ID, clinicId: OTHER_CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);
		staffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_ID,
					fullName: "Д-р Кузнецов И.В.",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		otherStaffToken = (
			await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: {
					id: OTHER_DOCTOR_ID,
					fullName: "Чужой Врач ПЭП",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_DOCTOR_ID, OTHER_ORG_ID);
		try {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		} finally {
			await app?.close();
			for (const [k, v] of Object.entries(savedEnv)) {
				if (v === undefined) {
					Reflect.deleteProperty(process.env, k);
				} else {
					process.env[k] = v;
				}
			}
			resetAuthSecretCacheForTests();
		}
	});

	test("1. POST /api/treatment-plans creates structured treatment plan with stages and items", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/treatment-plans",
			headers: orgHeaders(true),
			payload: {
				patientId: PATIENT_ID,
				doctorId: DOCTOR_ID,
				name: "Комплексная санация и имплантация",
				title: "План реабилитации зубного ряда",
				stages: [
					{
						stageOrder: 1,
						stageName: "Этап 1: Терапевтическая санация",
						completionPercentage: 0,
						items: [
							{
								priceId: "A16.07.002",
								name: "Препарирование и пломбирование зуба световым композитом",
								toothNumber: 16,
								quantity: 1,
								price: 6500,
								discount: 500,
							},
						],
					},
					{
						stageOrder: 2,
						stageName: "Этап 2: Дентальная имплантация",
						completionPercentage: 0,
						items: [
							{
								priceId: "A16.07.054",
								name: "Установка дентального имплантата Hiossen",
								toothNumber: 46,
								quantity: 1,
								price: 45000,
								discount: 0,
							},
						],
					},
				],
			},
		});

		assert.equal(response.statusCode, 201, `Failed to create plan: ${response.body}`);
		const body = JSON.parse(response.body);
		assert.equal(body.success, true);
		assert.ok(body.treatmentPlan?.id);
		assert.equal(body.treatmentPlan.name, "Комплексная санация и имплантация");
		assert.equal(body.treatmentPlan.status, "Draft");
		assert.equal(Number(body.treatmentPlan.totalPriceKopecks), 5100000);
		assert.equal(Number(body.treatmentPlan.totalPriceRub), 51000); // (6500 - 500) + 45000
		assert.equal(body.stages?.length, 2);
		assert.equal(body.itemsCount, 2);
		samplePlanId = body.treatmentPlan.id;
		sampleStageId = body.stages[0].id;
	});

	test("2. PATCH /api/treatment-plans/:id/stages/:stageId updates stage status and progress", async () => {
		// 1. Сначала создаем план
		const createRes = await app.inject({
			method: "POST",
			url: "/api/treatment-plans",
			headers: orgHeaders(true),
			payload: {
				patientId: PATIENT_ID,
				name: "План ортопедии",
				stages: [
					{
						stageOrder: 1,
						stageName: "Подготовительный этап",
						items: [{ priceId: "A16.07.001", price: 3000 }],
					},
				],
			},
		});
		assert.equal(createRes.statusCode, 201);
		const createdBody = JSON.parse(createRes.body);
		const planId = createdBody.treatmentPlan.id;
		const stageId = createdBody.stages[0].id;

		// 2. Обновляем этап через PATCH
		const patchRes = await app.inject({
			method: "PATCH",
			url: `/api/treatment-plans/${planId}/stages/${stageId}`,
			headers: orgHeaders(true),
			payload: {
				status: "completed",
				completionPercentage: 100,
				stageName: "Подготовительный этап (завершён)",
			},
		});

		assert.equal(patchRes.statusCode, 200, `Patch failed: ${patchRes.body}`);
		const patchBody = JSON.parse(patchRes.body);
		assert.equal(patchBody.success, true);
		assert.equal(patchBody.stage.stageName, "Подготовительный этап (завершён)");
		assert.equal(patchBody.stage.completionPercentage, 100);
		assert.equal(patchBody.stage.autoArchived, true);
	});

	test("3. POST /api/treatment-plans/:id/sign-pep request_code and confirm flow", async () => {
		// 1. Создаем план
		const createRes = await app.inject({
			method: "POST",
			url: "/api/treatment-plans",
			headers: orgHeaders(true),
			payload: {
				patientId: PATIENT_ID,
				name: "План с ПЭП",
				totalPriceRub: 25000,
			},
		});
		assert.equal(createRes.statusCode, 201);
		const planId = JSON.parse(createRes.body).treatmentPlan.id;

		// 2. Запрашиваем проверочный код по СМС
		const reqCodeRes = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${planId}/sign-pep`,
			headers: orgHeaders(true),
			payload: {
				action: "request_code",
				method: "sms",
				phone: "+79991234567",
			},
		});

		assert.equal(reqCodeRes.statusCode, 200);
		const reqCodeBody = JSON.parse(reqCodeRes.body);
		assert.equal(reqCodeBody.success, true);
		assert.equal(reqCodeBody.smsSent, false);
		assert.equal(reqCodeBody.deliveryStatus, "queued");
		assert.equal(reqCodeBody.timeoutSeconds, 60);

		const [outboxSms] = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select({ body: communicationOutbox.body })
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_ID),
						eq(communicationOutbox.patientId, PATIENT_ID),
					),
				)
				.orderBy(desc(communicationOutbox.createdAt))
				.limit(1),
		);
		const otpMatch = outboxSms?.body.match(/DENTE:\s*(\d{6})/);
		assert.ok(otpMatch?.[1], "Generated OTP code must be queued in communication_outbox");

		// 3. Подтверждаем подписание кодом
		const confirmRes = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${planId}/sign-pep`,
			headers: orgHeaders(true),
			payload: {
				action: "confirm",
				method: "sms",
				code: otpMatch[1],
				signerName: "Смирнов Алексей Павлович",
			},
		});

		assert.equal(confirmRes.statusCode, 200, `Sign PEP failed: ${confirmRes.body}`);
		const confirmBody = JSON.parse(confirmRes.body);
		assert.equal(confirmBody.success, true);
		assert.equal(confirmBody.signed, true);
		assert.ok(confirmBody.documentHash);
		assert.equal(confirmBody.signature.method, "pep_sms");
		assert.equal(confirmBody.signature.signerName, "Смирнов Алексей Павлович");
		assert.equal(confirmBody.treatmentPlan.status, "Approved");
		assert.ok(confirmBody.invoice || confirmBody.createdInvoice, "Invoice must be created on PEP signing");
		const createdInv = confirmBody.invoice || confirmBody.createdInvoice;
		assert.equal(createdInv.patientId, PATIENT_ID);
		assert.equal(createdInv.status, "draft");
		assert.ok(createdInv.id);
	});

	test("4. GET /api/treatment-plans lists plans with patientId filter and organization isolation", async () => {
		const listRes = await app.inject({
			method: "GET",
			url: `/api/treatment-plans?patientId=${PATIENT_ID}`,
			headers: orgHeaders(),
		});

		assert.equal(listRes.statusCode, 200);
		const listBody = JSON.parse(listRes.body);
		assert.equal(listBody.success, true);
		assert.ok(Array.isArray(listBody.plans));
		assert.ok(listBody.plans.length >= 1);
		assert.ok(listBody.plans.every((p: { patientId?: string }) => p.patientId === PATIENT_ID));
	});

	test("5. PATCH /api/treatment-plans/:id updates plan fields", async () => {
		const createRes = await app.inject({
			method: "POST",
			url: "/api/treatment-plans",
			headers: orgHeaders(true),
			payload: {
				patientId: PATIENT_ID,
				name: "План для редактирования",
			},
		});
		assert.equal(createRes.statusCode, 201);
		const planId = JSON.parse(createRes.body).treatmentPlan.id;

		const updateRes = await app.inject({
			method: "PATCH",
			url: `/api/treatment-plans/${planId}`,
			headers: orgHeaders(true),
			payload: {
				name: "Обновленный план лечения",
				planDiscountPercent: 10,
				planDiscountRub: 1500,
				curatorName: "Иванова Мария (Координатор)",
				curatorFunnelStage: "decision_making",
				curatorNextContactDate: "2026-12-01",
				curatorNotes: "Пациент запросил расчет рассрочки на 6 месяцев",
			},
		});

		assert.equal(updateRes.statusCode, 200);
		const updateBody = JSON.parse(updateRes.body);
		assert.equal(updateBody.success, true);
		assert.equal(updateBody.plan.name, "Обновленный план лечения");
		assert.equal(updateBody.plan.planDiscountPercent, 10);
		assert.equal(updateBody.plan.curatorName, "Иванова Мария (Координатор)");
		assert.equal(updateBody.plan.curatorFunnelStage, "decision_making");
		assert.equal(updateBody.plan.curatorNotes, "Пациент запросил расчет рассрочки на 6 месяцев");
	});

	test("6. POST /api/treatment-plans/:id/approve marks plan as Approved", async () => {
		const createRes = await app.inject({
			method: "POST",
			url: "/api/treatment-plans",
			headers: orgHeaders(true),
			payload: {
				patientId: PATIENT_ID,
				name: "План для согласования",
			},
		});
		assert.equal(createRes.statusCode, 201);
		const planId = JSON.parse(createRes.body).treatmentPlan.id;

		const approveRes = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${planId}/approve`,
			headers: orgHeaders(true),
		});

		assert.equal(approveRes.statusCode, 200, approveRes.body);
		const approveBody = JSON.parse(approveRes.body);
		assert.equal(approveBody.success, true);
		assert.equal(approveBody.plan.status, "Approved");
		assert.ok(approveBody.plan.approvedAt);
		assert.ok(approveBody.invoice);
		assert.equal(approveBody.invoice.treatmentPlanId, planId);

		const [dbInvoice] = await withFixtureTenant(ORG_ID, async () => {
			return await db
				.select({ treatmentPlanId: patientInvoices.treatmentPlanId })
				.from(patientInvoices)
				.where(
					and(
						eq(patientInvoices.id, approveBody.invoice.id),
						eq(patientInvoices.organizationId, ORG_ID),
					),
				);
		});
		assert.equal(dbInvoice?.treatmentPlanId, planId);
	});

	test("7. PATCH /api/treatment-plans/:id/status updates status directly", async () => {
		const createRes = await app.inject({
			method: "POST",
			url: "/api/treatment-plans",
			headers: orgHeaders(true),
			payload: {
				patientId: PATIENT_ID,
				name: "План для смены статуса",
			},
		});
		assert.equal(createRes.statusCode, 201);
		const planId = JSON.parse(createRes.body).treatmentPlan.id;

		const patchStatusRes = await app.inject({
			method: "PATCH",
			url: `/api/treatment-plans/${planId}/status`,
			headers: orgHeaders(true),
			payload: {
				status: "Approved",
				selectedTier: "optimum",
			},
		});

		assert.equal(patchStatusRes.statusCode, 200);
		const patchStatusBody = JSON.parse(patchStatusRes.body);
		assert.equal(patchStatusBody.success, true);
		assert.equal(patchStatusBody.plan.status, "Approved");
		assert.ok(patchStatusBody.plan.approvedAt);
		assert.ok(patchStatusBody.invoice);
		assert.equal(patchStatusBody.invoice.treatmentPlanId, planId);

		const [dbStatusInvoice] = await withFixtureTenant(ORG_ID, async () => {
			return await db
				.select({ treatmentPlanId: patientInvoices.treatmentPlanId })
				.from(patientInvoices)
				.where(
					and(
						eq(patientInvoices.id, patchStatusBody.invoice.id),
						eq(patientInvoices.organizationId, ORG_ID),
					),
				);
		});
		assert.equal(dbStatusInvoice?.treatmentPlanId, planId);
	});

	test("8. [FORCE RLS]: запрет анонимного доступа, подмены x-organization-id и изоляция строк", async () => {
		assert.ok(samplePlanId);
		assert.ok(sampleStageId);

		for (const req of [
			{ method: "GET" as const, url: `/api/treatment-plans?patientId=${PATIENT_ID}` },
			{
				method: "POST" as const,
				url: "/api/treatment-plans",
				payload: { patientId: PATIENT_ID, name: "Анонимный план" },
			},
			{
				method: "PATCH" as const,
				url: `/api/treatment-plans/${samplePlanId}`,
				payload: { name: "Подмена" },
			},
			{
				method: "PATCH" as const,
				url: `/api/treatment-plans/${samplePlanId}/stages/${sampleStageId}`,
				payload: { status: "completed", completionPercentage: 100 },
			},
			{
				method: "POST" as const,
				url: `/api/treatment-plans/${samplePlanId}/sign-pep`,
				payload: { action: "request_code", method: "sms", phone: "+79991234567" },
			},
			{
				method: "POST" as const,
				url: `/api/treatment-plans/${samplePlanId}/approve`,
			},
			{
				method: "PATCH" as const,
				url: `/api/treatment-plans/${samplePlanId}/status`,
				payload: { status: "Approved" },
			},
		]) {
			const res = await app.inject({
				method: req.method,
				url: req.url,
				headers: {
					[ORGANIZATION_HEADER]: ORG_ID,
					organizationid: ORG_ID,
					"x-dente-organization-id": ORG_ID,
					...(req.method !== "GET" ? { "idempotency-key": randomUUID() } : {}),
				},
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(res.statusCode, 401, `${req.method} ${req.url}: ${res.body}`);
		}

		const foreignList = await app.inject({
			method: "GET",
			url: `/api/treatment-plans?patientId=${PATIENT_ID}`,
			headers: otherHeaders(false, ORG_ID),
		});
		assert.equal(foreignList.statusCode, 200, foreignList.body);
		const foreignListBody = z
			.object({ success: z.boolean(), plans: z.array(z.unknown()) })
			.parse(JSON.parse(foreignList.body));
		assert.equal(foreignListBody.plans.length, 0);

		for (const req of [
			{
				method: "PATCH" as const,
				url: `/api/treatment-plans/${samplePlanId}`,
				payload: { name: "Чужая правка" },
			},
			{
				method: "PATCH" as const,
				url: `/api/treatment-plans/${samplePlanId}/stages/${sampleStageId}`,
				payload: { status: "completed", completionPercentage: 100 },
			},
			{
				method: "POST" as const,
				url: `/api/treatment-plans/${samplePlanId}/sign-pep`,
				payload: { action: "request_code", method: "sms", phone: "+79991234567" },
			},
			{
				method: "POST" as const,
				url: `/api/treatment-plans/${samplePlanId}/approve`,
			},
			{
				method: "PATCH" as const,
				url: `/api/treatment-plans/${samplePlanId}/status`,
				payload: { status: "Approved" },
			},
		]) {
			const res = await app.inject({
				method: req.method,
				url: req.url,
				headers: otherHeaders(true, ORG_ID),
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(res.statusCode, 404, `${req.method} ${req.url}: ${res.body}`);
		}

		const tables = [
			"patients",
			"treatment_plans",
			"treatment_plan_stages",
			"treatment_plan_items_new",
			"patient_invoices",
			"communication_outbox",
			"audit_events",
		];

		await withTxLocalRlsTesterRole(
			{ tenantId: OTHER_ORG_ID, selectTables: tables },
			async (tx) => {
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: treatmentPlans.id }).from(treatmentPlans).where(eq(treatmentPlans.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: treatmentPlanStages.id }).from(treatmentPlanStages).where(eq(treatmentPlanStages.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: treatmentPlanItemsNew.id }).from(treatmentPlanItemsNew).where(eq(treatmentPlanItemsNew.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: patientInvoices.id }).from(patientInvoices).where(eq(patientInvoices.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: communicationOutbox.id }).from(communicationOutbox).where(eq(communicationOutbox.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: auditEvents.id }).from(auditEvents).where(eq(auditEvents.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, OTHER_PATIENT_ID))).length, 1);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: tables },
			async (tx) => {
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, OTHER_PATIENT_ID))).length, 0);
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length, 1);
				assert.ok((await tx.select({ id: treatmentPlans.id }).from(treatmentPlans).where(eq(treatmentPlans.organizationId, ORG_ID))).length >= 5);
				assert.ok((await tx.select({ id: treatmentPlanStages.id }).from(treatmentPlanStages).where(eq(treatmentPlanStages.organizationId, ORG_ID))).length >= 3);
				assert.ok((await tx.select({ id: treatmentPlanItemsNew.id }).from(treatmentPlanItemsNew).where(eq(treatmentPlanItemsNew.organizationId, ORG_ID))).length >= 3);
				assert.ok((await tx.select({ id: patientInvoices.id }).from(patientInvoices).where(eq(patientInvoices.organizationId, ORG_ID))).length >= 3);
				assert.ok((await tx.select({ id: communicationOutbox.id }).from(communicationOutbox).where(eq(communicationOutbox.organizationId, ORG_ID))).length >= 1);
				assert.ok((await tx.select({ id: auditEvents.id }).from(auditEvents).where(eq(auditEvents.organizationId, ORG_ID))).length >= 1);
			},
		);
	});
});
