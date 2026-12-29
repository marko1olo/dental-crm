import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import {
	GRANULAR_ROLE_MATRIX,
	generateUuidV7,
	hasPermission,
} from "@dental/shared";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	appointments,
	labOrderEvents,
	labOrders,
	organizations,
	patients,
	treatmentPlans,
	users,
} from "../db/schema.js";
import { extractAppointments } from "../db/domainHydration/sliceModules/clinicalSliceExtractors.js";
import type { DomainStateHydrationReport } from "../db/domainHydration/types.js";
import { registerCuratorRoutes } from "../routes/analytics/curatorRoutes.js";
import { registerOrdersCrudRoutes } from "../routes/lab/ordersCrudRoutes.js";
import { registerLabPipelineRoutes } from "../routes/lab/pipelineRoutes.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../security/identity.js";
import { evaluateClinicalAccess } from "../security/medicalSecrecyWarden.js";
import { roleHasPermission } from "../security/permissions.js";
import { signToken } from "../utils/cryptoHelper.js";
import { fixtureUuid, purgeFixtureOrganizations } from "./support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "./support/tenantTestApp.js";

const NS = `role3-4-curator-lab-rbac-6g-${randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const PATIENT_ID = fixtureUuid(NS, 10);
const PLAN_ID = fixtureUuid(NS, 11);
const LAB_ORDER_ID = fixtureUuid(NS, 20);

const CURATOR_ID = fixtureUuid(NS, 30);
const ASSISTANT_ID = fixtureUuid(NS, 31);
const SENIOR_NURSE_ID = fixtureUuid(NS, 32);
const DOCTOR_ID = fixtureUuid(NS, 33);
const REGISTRAR_ID = fixtureUuid(NS, 34);
const CALL_CENTER_ID = fixtureUuid(NS, 35);
const MARKETER_ID = fixtureUuid(NS, 36);
const SENIOR_ADMIN_ID = fixtureUuid(NS, 37);

const SESS_CURATOR = fixtureUuid(NS, 50);
const SESS_ASSISTANT = fixtureUuid(NS, 51);
const SESS_SENIOR_NURSE = fixtureUuid(NS, 52);
const SESS_DOCTOR = fixtureUuid(NS, 53);
const SESS_REGISTRAR = fixtureUuid(NS, 54);
const SESS_CALL_CENTER = fixtureUuid(NS, 55);
const SESS_MARKETER = fixtureUuid(NS, 56);
const SESS_SENIOR_ADMIN = fixtureUuid(NS, 57);

function buildHeaders(params: {
	organizationId: string;
	userId: string;
	role: string;
	sessionId: string;
	fullName: string;
	isMedicalWorker?: boolean | undefined;
}): Record<string, string> {
	const secret = authTokenSecret();
	const clinicToken = signToken(
		{ organizationId: params.organizationId, type: "clinic" },
		secret,
		3600,
	);
	const staffToken = signToken(
		{
			organizationId: params.organizationId,
			userId: params.userId,
			role: params.role,
			sessionId: params.sessionId,
			fullName: params.fullName,
			...(params.isMedicalWorker !== undefined
				? { isMedicalWorker: params.isMedicalWorker }
				: {}),
		},
		secret,
		3600,
	);
	return {
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
		"idempotency-key": generateUuidV7(),
	};
}

describe("Role 3 (Curator) & Role 4 (Assistant / Senior Nurse) + Solo-Doctor RBAC & Lab Logistics (6Г)", () => {
	let app: FastifyInstance;
	const origEnv = { ...process.env };

	before(async () => {
		process.env.AUTH_SECRET = "test-role3-4-curator-lab-rbac-6g-secret-32chars";
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		app = await createIdempotentTenantTestApp();
		await registerCuratorRoutes(app);
		await registerOrdersCrudRoutes(app);
		await registerLabPipelineRoutes(app);
		await app.ready();

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Тестовая клиника Роли 3 и 4",
				clinicMode: "small_clinic",
			});

			await tx.insert(users).values([
				{
					id: CURATOR_ID,
					organizationId: ORG_ID,
					email: `curator-${ORG_ID.slice(0, 6)}@test.local`,
					fullName: "Волкова Анна Куратор",
					role: "curator",
					currentSessionId: SESS_CURATOR,
					isActive: true,
				},
				{
					id: ASSISTANT_ID,
					organizationId: ORG_ID,
					email: `assistant-${ORG_ID.slice(0, 6)}@test.local`,
					fullName: "Смирнова Елена Ассистент",
					role: "assistant",
					currentSessionId: SESS_ASSISTANT,
					isActive: true,
				},
				{
					id: SENIOR_NURSE_ID,
					organizationId: ORG_ID,
					email: `nurse-${ORG_ID.slice(0, 6)}@test.local`,
					fullName: "Петрова Ольга Старшая м/с",
					role: "senior_nurse",
					currentSessionId: SESS_SENIOR_NURSE,
					isActive: true,
				},
				{
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					email: `doctor-${ORG_ID.slice(0, 6)}@test.local`,
					fullName: "Соколов Дмитрий Врач",
					role: "doctor",
					currentSessionId: SESS_DOCTOR,
					isActive: true,
				},
				{
					id: REGISTRAR_ID,
					organizationId: ORG_ID,
					email: `registrar-${ORG_ID.slice(0, 6)}@test.local`,
					fullName: "Иванова Мария Регистратор",
					role: "registrar",
					currentSessionId: SESS_REGISTRAR,
					isActive: true,
				},
				{
					id: CALL_CENTER_ID,
					organizationId: ORG_ID,
					email: `cc-${ORG_ID.slice(0, 6)}@test.local`,
					fullName: "Орлова Нина Оператор",
					role: "call_center_operator",
					currentSessionId: SESS_CALL_CENTER,
					isActive: true,
				},
				{
					id: MARKETER_ID,
					organizationId: ORG_ID,
					email: `mkt-${ORG_ID.slice(0, 6)}@test.local`,
					fullName: "Белов Кирилл Маркетолог",
					role: "marketer",
					currentSessionId: SESS_MARKETER,
					isActive: true,
				},
				{
					id: SENIOR_ADMIN_ID,
					organizationId: ORG_ID,
					email: `sadmin-${ORG_ID.slice(0, 6)}@test.local`,
					fullName: "Громова Ирина Ст.админ",
					role: "senior_admin",
					currentSessionId: SESS_SENIOR_ADMIN,
					isActive: true,
				},
			]);

			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Кузнецов Артём Сергеевич",
				phone: "+7 916 555-12-34",
				administrativeProfile: {
					curatorId: CURATOR_ID,
					curatorFunnelStage: "consultation",
				},
			});

			await tx.insert(treatmentPlans).values({
				id: PLAN_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				doctorId: DOCTOR_ID,
				name: "Комплексная ортопедия 36–37",
				status: "Approved",
				totalPriceKopecks: 18500000n,
				totalPrice: "185000",
			});

			await tx.insert(labOrders).values({
				id: LAB_ORDER_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				doctorId: DOCTOR_ID,
				laboratoryName: "ДентеЛаб Центр",
				orderNumber: `ZTL-${ORG_ID.slice(0, 6)}`,
				secureToken: `tok-${randomUUID()}`,
				toothFdi: "36",
				material: "zirconia",
				colorVita: "A2",
				status: "in_progress",
				stage: "cad_modeling",
			});
		});
	});

	after(async () => {
		await app.close();
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([ORG_ID]);
		for (const key of Object.keys(process.env)) {
			if (!(key in origEnv)) {
				delete process.env[key];
			}
		}
		Object.assign(process.env, origEnv);
		resetAuthSecretCacheForTests();
	});

	test("1. RBAC matrix: curator cannot mutate clinical plans, CAN manage patients, has no analytics.pnl; solo_doctor has inventory/communications/egisz", () => {
		assert.equal(GRANULAR_ROLE_MATRIX.curator["clinical.treatment_plans.manage"], "read");
		assert.equal(hasPermission("curator", "clinical.treatment_plans.manage", "read"), true);
		assert.equal(hasPermission("curator", "clinical.treatment_plans.manage", "full"), false);
		assert.equal(GRANULAR_ROLE_MATRIX.curator["patients.manage"], "full");
		assert.equal(hasPermission("curator", "patients.manage", "full"), true);
		assert.equal(roleHasPermission("curator", "analytics.pnl"), false);

		// Solo doctor autonomy includes inventory.*, communications.*, egisz.*
		assert.equal(hasPermission("doctor", "inventory.warehouse_manage", "full"), false);
		assert.equal(hasPermission("doctor", "communications.send_messages", "full"), false);
		assert.equal(
			hasPermission("doctor", "inventory.warehouse_manage", "full", { isSoloDoctor: true }),
			true,
		);
		assert.equal(
			hasPermission("doctor", "inventory.sanpin_journals", "full", { isSoloDoctor: true }),
			true,
		);
		assert.equal(
			hasPermission("doctor", "communications.send_messages", "full", { isSoloDoctor: true }),
			true,
		);
		assert.equal(
			hasPermission("doctor", "egisz.send_records", "full", { isSoloDoctor: true }),
			true,
		);

		// Senior nurse recognized as medical staff for 152-FZ / lab logistics
		assert.equal(evaluateClinicalAccess("senior_nurse").hasClinicalAccess, true);
		assert.equal(evaluateClinicalAccess("assistant").hasClinicalAccess, true);
		assert.equal(evaluateClinicalAccess("registrar").hasClinicalAccess, false);
		assert.equal(evaluateClinicalAccess("marketer").hasClinicalAccess, false);
	});

	test("2. Curator & senior_admin get 200 on GET /api/analytics/curators and PATCH stage persists notes; denied roles get 403", async () => {
		const curatorHeaders = buildHeaders({
			organizationId: ORG_ID,
			userId: CURATOR_ID,
			role: "curator",
			sessionId: SESS_CURATOR,
			fullName: "Волкова Анна Куратор",
		});
		const seniorAdminHeaders = buildHeaders({
			organizationId: ORG_ID,
			userId: SENIOR_ADMIN_ID,
			role: "senior_admin",
			sessionId: SESS_SENIOR_ADMIN,
			fullName: "Громова Ирина Ст.админ",
		});

		const getCuratorRes = await app.inject({
			method: "GET",
			url: "/api/analytics/curators",
			headers: curatorHeaders,
		});
		assert.equal(
			getCuratorRes.statusCode,
			200,
			`Curator must get 200 on own funnel, got ${getCuratorRes.statusCode}: ${getCuratorRes.body}`,
		);
		const curatorBody = getCuratorRes.json() as {
			success: boolean;
			data: { queue: Array<{ treatmentPlanId: string; notes: string | null }> };
		};
		assert.equal(curatorBody.success, true);
		assert.ok(
			curatorBody.data.queue.some((item) => item.treatmentPlanId === PLAN_ID),
			"Curator queue must include seeded treatment plan",
		);
		assert.equal("grossMarginPercent" in curatorBody.data, false);
		assert.equal("netProfitKopecks" in curatorBody.data, false);

		const getSeniorAdminRes = await app.inject({
			method: "GET",
			url: "/api/analytics/curators",
			headers: seniorAdminHeaders,
		});
		assert.equal(getSeniorAdminRes.statusCode, 200);

		// PATCH with notes persists next-contact note and advances stage
		const noteText = "Перезвонить в четверг в 14:00, уточнить дату слепка";
		const patchRes = await app.inject({
			method: "PATCH",
			url: "/api/analytics/curators/stage",
			headers: {
				...curatorHeaders,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_ID,
				treatmentPlanId: PLAN_ID,
				stage: "plan_negotiation",
				notes: noteText,
			},
		});
		assert.equal(patchRes.statusCode, 200, `PATCH stage failed: ${patchRes.body}`);

		const afterPatchRes = await app.inject({
			method: "GET",
			url: "/api/analytics/curators",
			headers: curatorHeaders,
		});
		assert.equal(afterPatchRes.statusCode, 200);
		const updatedItem = (
			afterPatchRes.json() as {
				data: { queue: Array<{ treatmentPlanId: string; funnelStage: string; notes: string | null }> };
			}
		).data.queue.find((q) => q.treatmentPlanId === PLAN_ID);
		assert.equal(updatedItem?.funnelStage, "plan_negotiation");
		assert.equal(updatedItem?.notes, noteText);

		// Roles without curator pipeline permission MUST receive 403 on both GET and PATCH
		const deniedCases = [
			{ id: ASSISTANT_ID, role: "assistant", sess: SESS_ASSISTANT, name: "Смирнова Елена Ассистент" },
			{ id: SENIOR_NURSE_ID, role: "senior_nurse", sess: SESS_SENIOR_NURSE, name: "Петрова Ольга Старшая м/с" },
			{ id: REGISTRAR_ID, role: "registrar", sess: SESS_REGISTRAR, name: "Иванова Мария Регистратор" },
			{ id: CALL_CENTER_ID, role: "call_center_operator", sess: SESS_CALL_CENTER, name: "Орлова Нина Оператор" },
			{ id: MARKETER_ID, role: "marketer", sess: SESS_MARKETER, name: "Белов Кирилл Маркетолог" },
		];
		for (const denied of deniedCases) {
			const h = buildHeaders({
				organizationId: ORG_ID,
				userId: denied.id,
				role: denied.role,
				sessionId: denied.sess,
				fullName: denied.name,
			});
			const resGet = await app.inject({
				method: "GET",
				url: "/api/analytics/curators",
				headers: h,
			});
			assert.equal(
				resGet.statusCode,
				403,
				`Role ${denied.role} must get 403 on GET /api/analytics/curators`,
			);
			const resPatch = await app.inject({
				method: "PATCH",
				url: "/api/analytics/curators/stage",
				headers: { ...h, "idempotency-key": generateUuidV7() },
				payload: {
					patientId: PATIENT_ID,
					treatmentPlanId: PLAN_ID,
					stage: "prepayment",
				},
			});
			assert.equal(
				resPatch.statusCode,
				403,
				`Role ${denied.role} must get 403 on PATCH /api/analytics/curators/stage`,
			);
		}
	});

	test("3. Assistant & Senior Nurse can receive lab box (clinic_delivery) with REAL actorName/actorType, but get 403 on DELETE & clinical stages", async () => {
		const assistantHeaders = buildHeaders({
			organizationId: ORG_ID,
			userId: ASSISTANT_ID,
			role: "assistant",
			sessionId: SESS_ASSISTANT,
			fullName: "Смирнова Елена Ассистент",
			isMedicalWorker: true,
		});
		const seniorNurseHeaders = buildHeaders({
			organizationId: ORG_ID,
			userId: SENIOR_NURSE_ID,
			role: "senior_nurse",
			sessionId: SESS_SENIOR_NURSE,
			fullName: "Петрова Ольга Старшая м/с",
			isMedicalWorker: true,
		});
		const doctorHeaders = buildHeaders({
			organizationId: ORG_ID,
			userId: DOCTOR_ID,
			role: "doctor",
			sessionId: SESS_DOCTOR,
			fullName: "Соколов Дмитрий Врач",
			isMedicalWorker: true,
		});

		// Assistant receives box -> clinic_delivery (200 OK)
		const receiveRes = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_ORDER_ID}/pipeline-stage`,
			headers: { ...assistantHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				stage: "clinic_delivery",
				notes: "Коробка принята у курьера, сколов нет",
			},
		});
		assert.equal(
			receiveRes.statusCode,
			200,
			`Assistant must succeed on clinic_delivery, got ${receiveRes.statusCode}: ${receiveRes.body}`,
		);

		// Senior nurse marks ready_fixation (200 OK) + logs delivery event (201 Created)
		const nurseStageRes = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_ORDER_ID}/pipeline-stage`,
			headers: { ...seniorNurseHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				stage: "ready_fixation",
				notes: "Проверено, передано в кабинет №2",
			},
		});
		assert.equal(
			nurseStageRes.statusCode,
			200,
			`Senior nurse must succeed on ready_fixation, got ${nurseStageRes.statusCode}: ${nurseStageRes.body}`,
		);

		const nurseEventRes = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_ORDER_ID}/events`,
			headers: { ...seniorNurseHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				milestone: "delivered_to_clinic",
				notes: "Сверка штрихкода накладной",
			},
		});
		assert.equal(
			nurseEventRes.statusCode,
			201,
			`Senior nurse must succeed on logistics event, got ${nurseEventRes.statusCode}: ${nurseEventRes.body}`,
		);

		// Doctor updates clinical/lab stage cad_modeling -> 200 OK with real doctor actor
		const docStageRes = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_ORDER_ID}/pipeline-stage`,
			headers: { ...doctorHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				stage: "cad_modeling",
				notes: "Согласована форма бугров",
			},
		});
		assert.equal(docStageRes.statusCode, 200);

		// Verify DB audit events contain REAL actors and NEVER hardcoded "Врач-ортопед"
		const persistedEvents = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select()
				.from(labOrderEvents)
				.where(
					and(
						eq(labOrderEvents.organizationId, ORG_ID),
						eq(labOrderEvents.labOrderId, LAB_ORDER_ID),
					),
				)
				.orderBy(desc(labOrderEvents.createdAt)),
		);
		assert.ok(persistedEvents.length >= 4, "All 4 stage/event records must be persisted");
		for (const ev of persistedEvents) {
			assert.notEqual(ev.actorName, "Врач-ортопед", "Hardcoded phantom actorName is forbidden");
		}
		const assistantEv = persistedEvents.find((ev) => ev.milestone === "clinic_delivery");
		assert.equal(assistantEv?.actorType, "clinic_assistant");
		assert.equal(assistantEv?.actorId, ASSISTANT_ID);
		assert.equal(assistantEv?.actorName, "Смирнова Елена Ассистент");

		const nurseEv = persistedEvents.find((ev) => ev.milestone === "ready_fixation");
		assert.equal(nurseEv?.actorType, "clinic_assistant");
		assert.equal(nurseEv?.actorId, SENIOR_NURSE_ID);
		assert.equal(nurseEv?.actorName, "Петрова Ольга Старшая м/с");

		const doctorEv = persistedEvents.find((ev) => ev.milestone === "cad_modeling");
		assert.equal(doctorEv?.actorType, "clinic_doctor");
		assert.equal(doctorEv?.actorId, DOCTOR_ID);
		assert.equal(doctorEv?.actorName, "Соколов Дмитрий Врач");

		// Negative RBAC: assistant & senior_nurse get 403 on DELETE, clinical stages, non-logistics events, warranty-passport
		for (const headers of [assistantHeaders, seniorNurseHeaders]) {
			const delRes = await app.inject({
				method: "DELETE",
				url: `/api/lab/orders/${LAB_ORDER_ID}`,
				headers,
			});
			assert.equal(delRes.statusCode, 403, "Assistant/nurse MUST get 403 on DELETE /api/lab/orders/:id");

			for (const forbiddenStage of ["cad_modeling", "framework_fitting", "otk_control"]) {
				const stageRes = await app.inject({
					method: "POST",
					url: `/api/lab/orders/${LAB_ORDER_ID}/pipeline-stage`,
					headers: { ...headers, "idempotency-key": generateUuidV7() },
					payload: { stage: forbiddenStage },
				});
				assert.equal(
					stageRes.statusCode,
					403,
					`Assistant/nurse MUST get 403 on non-logistics stage ${forbiddenStage}`,
				);
			}

			const forbiddenEventRes = await app.inject({
				method: "POST",
				url: `/api/lab/orders/${LAB_ORDER_ID}/events`,
				headers: { ...headers, "idempotency-key": generateUuidV7() },
				payload: { milestone: "cad_design" },
			});
			assert.equal(forbiddenEventRes.statusCode, 403);

			const passportRes = await app.inject({
				method: "POST",
				url: `/api/lab/orders/${LAB_ORDER_ID}/warranty-passport`,
				headers: { ...headers, "idempotency-key": generateUuidV7() },
				payload: {},
			});
			assert.equal(passportRes.statusCode, 403);
		}

		// Non-clinical roles (registrar, call_center_operator) MUST get 403 even on logistics stages
		for (const nonClin of [
			{ id: REGISTRAR_ID, role: "registrar", sess: SESS_REGISTRAR, name: "Иванова Мария Регистратор" },
			{ id: CALL_CENTER_ID, role: "call_center_operator", sess: SESS_CALL_CENTER, name: "Орлова Нина Оператор" },
		]) {
			const h = buildHeaders({
				organizationId: ORG_ID,
				userId: nonClin.id,
				role: nonClin.role,
				sessionId: nonClin.sess,
				fullName: nonClin.name,
			});
			const res = await app.inject({
				method: "POST",
				url: `/api/lab/orders/${LAB_ORDER_ID}/pipeline-stage`,
				headers: { ...h, "idempotency-key": generateUuidV7() },
				payload: { stage: "clinic_delivery" },
			});
			assert.equal(res.statusCode, 403, `Role ${nonClin.role} must get 403 on lab pipeline-stage`);
		}
	});

	test("4. extractAppointments does NOT bleed lab orders onto Air-Flow/caries/completed visits", () => {
		const report: DomainStateHydrationReport = {
			organizationId: ORG_ID,
			mode: "database",
			organizationFound: true,
			counts: {},
			skipped: {},
			warnings: [],
			unavailable: [],
		};
		const now = new Date("2026-12-24T10:00:00.000Z");
		const later = new Date("2026-12-24T11:00:00.000Z");
		const baseAppt: typeof appointments.$inferSelect = {
			id: generateUuidV7(),
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			doctorUserId: DOCTOR_ID,
			assistantUserId: null,
			chairId: null,
			status: "confirmed",
			startsAt: now,
			endsAt: later,
			reason: null,
			comment: null,
			parentAppointmentId: null,
			stageIndex: null,
			clinicalStage: null,
			toothNumber: null,
			diagnosisMkb10: null,
			isOverbooking: false,
			hasScheduleConflict: false,
			conflictGroupId: null,
			isTrainingSandbox: false,
			createdAt: now,
			updatedAt: now,
			rebookingSourceVisitId: null,
			rebookingDeltaMinutes: null,
			attributedRole: null,
			attributedUserId: null,
			attributionReason: null,
			treatmentPlanId: null,
			stageId: null,
		};
		const activeLabOrder: typeof labOrders.$inferSelect = {
			id: LAB_ORDER_ID,
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			treatmentPlanId: null,
			appointmentId: null,
			fittingAppointmentId: null,
			parentLabOrderId: null,
			doctorId: DOCTOR_ID,
			doctorName: null,
			laboratoryId: null,
			laboratoryName: "Лаб Тест",
			orderNumber: "ЗТЛ-1",
			secureToken: "tok-1",
			toothFdi: "24, 25, 26",
			material: "Коронка циркониевая",
			colorVita: "A2",
			status: "received",
			stage: null,
			dueDate: now,
			clinicalNotes: null,
			labComments: null,
			attachedImageUrl: null,
			priceKopecks: 1500000n,
			labCostKopecks: 0n,
			isWarranty: false,
			warrantyLiabilityType: null,
			remakeReason: null,
			isLockedInstalled: false,
			installedAt: null,
			paidFromCashOperationId: null,
			labPartnerId: null,
			linkedAppointmentId: null,
			settledActId: null,
			sentAt: null,
			completedAt: null,
			cancelledAt: null,
			createdAt: now,
			updatedAt: now,
		};
		const extracted = extractAppointments(
			[
				{ ...baseAppt, id: generateUuidV7(), reason: "Снятие пигментированного зубного налета аппаратом Air-Flow" },
				{ ...baseAppt, id: generateUuidV7(), reason: "Восстановление зуба пломбой при лечении поверхностного кариеса" },
				{ ...baseAppt, id: generateUuidV7(), reason: "Протезирование зуба коронкой из диоксида циркония" },
				{ ...baseAppt, id: generateUuidV7(), reason: "Консультация", toothNumber: 25 },
			],
			report,
			[
				activeLabOrder,
				{ ...activeLabOrder, id: generateUuidV7(), status: "completed", toothFdi: "36" },
			],
		);
		assert.equal(extracted[0]?.labOrder ?? null, null, "Air-Flow must have 0 labOrder");
		assert.equal(extracted[1]?.labOrder ?? null, null, "Surface caries must have 0 labOrder");
		assert.equal(extracted[2]?.labOrder?.id, LAB_ORDER_ID, "Crown visit must attach active lab order");
		assert.equal(extracted[3]?.labOrder?.id, LAB_ORDER_ID, "Exact tooth FDI token match (25) must attach active lab order");
	});
});
