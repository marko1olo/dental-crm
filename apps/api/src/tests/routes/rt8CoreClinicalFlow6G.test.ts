import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	chairs,
	clinics,
	generatedDocuments,
	inventoryItems,
	organizations,
	patients,
	scheduleTimeReservations,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import { escapeLikePattern } from "../../lib/sqlLike.js";
import { idempotencyPlugin } from "../../plugins/idempotencyPlugin.js";
import { registerAppointmentsRoutes } from "../../routes/appointments.js";
import { resolveScheduleDateBounds } from "../../routes/appointments/appointmentsQueryRoutes.js";
import { register as registerDocumentsHtml } from "../../routes/documents/html.js";
import { registerQuery as registerDocumentsQuery } from "../../routes/documents/query.js";
import { documentAttachmentFileName } from "../../routes/documents/sharedDocUtils/archiveAndPdfRenderer.js";
import { registerTemplateCrudRoutes } from "../../routes/documentTemplatesModules/templateCrudRoutes.js";
import { registerTemplateRenderAndPreviewRoutes } from "../../routes/documentTemplatesModules/templateRenderAndPreviewRoutes.js";
import { registerOrthodonticsRoutes } from "../../routes/orthodontics/index.js";
import { registerScheduleDoctorShiftsRoutes } from "../../routes/scheduleModules/scheduleDoctorShiftsRoutes.js";
import { registerScheduleTimeReservationsRoutes } from "../../routes/scheduleModules/scheduleTimeReservationsRoutes.js";
import { executeVisitCompletionSideEffects } from "../../routes/visits/visitCompletionEffects.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `rt8CoreClinicalFlow6G:${randomUUID()}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 10);
const CLINIC_B = fixtureUuid(NS, 11);
const CHAIR_A = fixtureUuid(NS, 20);
const DOCTOR_A = fixtureUuid(NS, 30);
const OWNER_A = fixtureUuid(NS, 31);
const REGISTRAR_A = fixtureUuid(NS, 32);
const MARKETER_A = fixtureUuid(NS, 33);
const PATIENT_A1 = fixtureUuid(NS, 40);
const PATIENT_A2 = fixtureUuid(NS, 41);
const PATIENT_A_ARCHIVED = fixtureUuid(NS, 42);
const VISIT_A1 = fixtureUuid(NS, 50);
const VISIT_A2 = fixtureUuid(NS, 51);
const APPT_A1 = fixtureUuid(NS, 60);
const APPT_A2 = fixtureUuid(NS, 61);
const APPT_SIDE_FX = fixtureUuid(NS, 62);
const PLAN_A2 = fixtureUuid(NS, 70);
const DOC_ACTIVE_ADMIN = fixtureUuid(NS, 80);
const DOC_ARCHIVED_ADMIN = fixtureUuid(NS, 81);
const DOC_VOID_XSS = fixtureUuid(NS, 82);
const INV_ITEM_A = fixtureUuid(NS, 90);
const RES_MIDNIGHT = fixtureUuid(NS, 95);
const RES_OLD = fixtureUuid(NS, 96);

describe("RT-8 Core Clinical Flow Red-Team (BOLA, 40P01, TZ, XSS, LIKE, Pool)", () => {
	let app: FastifyInstance;
	let doctorHeaders: Record<string, string> = {};
	let ownerHeaders: Record<string, string> = {};
	let registrarHeaders: Record<string, string> = {};
	let marketerHeaders: Record<string, string> = {};

	before(async () => {
		app = createTenantTestApp();
		await app.register(idempotencyPlugin);
		await registerOrthodonticsRoutes(app);
		await registerTemplateCrudRoutes(app);
		await registerTemplateRenderAndPreviewRoutes(app);
		await registerDocumentsHtml(app);
		await registerDocumentsQuery(app);
		await registerAppointmentsRoutes(app);
		await registerScheduleTimeReservationsRoutes(app);
		await registerScheduleDoctorShiftsRoutes(app);
		await app.ready();

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "RT8 Клиника А",
				email: "clinic-a@example.invalid",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал Владивосток",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(chairs).values({
				id: CHAIR_A,
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				name: "Кресло 1",
			});
			await tx.insert(users).values([
				{ id: DOCTOR_A, organizationId: ORG_A, fullName: "Врач Тестов", role: "doctor", isActive: true },
				{ id: OWNER_A, organizationId: ORG_A, fullName: "Владелец Тестов", role: "owner", isActive: true },
				{ id: REGISTRAR_A, organizationId: ORG_A, fullName: "Регистратор Тестов", role: "registrar", isActive: true },
				{ id: MARKETER_A, organizationId: ORG_A, fullName: "Маркетолог Тестов", role: "marketer", isActive: true },
			]);
			await tx.insert(patients).values([
				{ id: PATIENT_A1, organizationId: ORG_A, fullName: "Пациент Первый", phone: "+79001112233", status: "active" },
				{ id: PATIENT_A2, organizationId: ORG_A, fullName: "Пациент Второй", phone: "+79004445566", status: "active" },
				{ id: PATIENT_A_ARCHIVED, organizationId: ORG_A, fullName: "Архивный Пациент", phone: "+79007778899", status: "archived" },
			]);
			await tx.insert(appointments).values([
				{
					id: APPT_A1,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A,
					status: "planned",
					startsAt: new Date("2026-12-26T02:00:00.000Z"),
					endsAt: new Date("2026-12-26T03:00:00.000Z"),
					reason: "Осмотр 1",
				},
				{
					id: APPT_A2,
					organizationId: ORG_A,
					patientId: PATIENT_A2,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A,
					status: "planned",
					startsAt: new Date("2026-12-26T04:00:00.000Z"),
					endsAt: new Date("2026-12-26T05:00:00.000Z"),
					reason: "Секретный повод второго пациента",
				},
				{
					id: APPT_SIDE_FX,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A,
					status: "in_treatment",
					startsAt: new Date("2026-12-26T06:00:00.000Z"),
					endsAt: new Date("2026-12-26T07:00:00.000Z"),
					reason: "Проверка TX",
				},
			]);
			await tx.insert(visits).values([
				{
					id: VISIT_A1,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					appointmentId: APPT_A1,
					status: "draft",
					diagnosis: "Диагноз первого пациента",
				},
				{
					id: VISIT_A2,
					organizationId: ORG_A,
					patientId: PATIENT_A2,
					appointmentId: APPT_A2,
					status: "draft",
					diagnosis: "СЕКРЕТНЫЙ_ДИАГНОЗ_ВТОРОГО",
				},
			]);
			await tx.insert(treatmentPlans).values({
				id: PLAN_A2,
				organizationId: ORG_A,
				patientId: PATIENT_A2,
				name: "План второго",
				status: "Draft",
				totalPriceKopecks: 150000n,
			});
			await tx.insert(inventoryItems).values({
				id: INV_ITEM_A,
				organizationId: ORG_A,
				name: "Несвязанный материал",
				category: "other",
				unit: "шт.",
				stockQuantity: "10",
				currentQty: "10",
				criticalThreshold: "2",
				unitCostKopecks: 10000n,
				pricePerUnitKopecks: 10000n,
			});
			await tx.insert(generatedDocuments).values([
				{
					id: DOC_ACTIVE_ADMIN,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					kind: "payment_invoice",
					status: "draft",
					title: "Счёт активного",
				},
				{
					id: DOC_ARCHIVED_ADMIN,
					organizationId: ORG_A,
					patientId: PATIENT_A_ARCHIVED,
					kind: "payment_invoice",
					status: "draft",
					title: "Счёт архивного",
				},
				{
					id: DOC_VOID_XSS,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					kind: "payment_invoice",
					status: "voided",
					title: "Аннулированный документ",
					voidedAt: new Date("2026-12-26T00:00:00.000Z"),
					voidAttestation: {
						reasonCode: "draft_error",
						reasonText: "<script>alert(1)</script> $& $$ $' конец",
						voidedAt: "2026-12-26T00:00:00.000Z",
						staffFullName: "Тест",
						staffRole: "owner",
						replacementRequired: false,
						patientOrPayerNotified: false,
						archivePreserved: true,
						statusReviewed: true,
					},
				},
			]);
			await tx.insert(scheduleTimeReservations).values([
				{
					id: RES_MIDNIGHT,
					organizationId: ORG_A,
					chairName: "Кресло 1",
					reservationType: "maintenance",
					// 2026-12-26 00:30 Asia/Vladivostok (+10) = 2026-12-25 14:30 UTC
					startTime: "2026-12-25T14:30:00.000Z",
					endTime: "2026-12-25T15:30:00.000Z",
					bookingLocked: true,
					hatchingStyle: "diagonal_amber",
					note: "Ночная калибровка Владивосток",
				},
				{
					id: RES_OLD,
					organizationId: ORG_A,
					chairName: "Кресло 1",
					reservationType: "meeting",
					startTime: "2026-12-20T05:00:00.000Z",
					endTime: "2026-12-20T06:00:00.000Z",
					bookingLocked: true,
					hatchingStyle: "diagonal_slate",
					note: "Старый резерв",
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "RT8 Чужая Клиника Б",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B,
				organizationId: ORG_B,
				name: "Чужой филиал",
				timezone: "Europe/Moscow",
			});
		});

		const docSession = await issueStaffSession({ organizationId: ORG_A, user: { id: DOCTOR_A, fullName: "Врач Тестов", role: "doctor", canSignMedicalRecords: true, isMedicalWorker: true } });
		const ownerSession = await issueStaffSession({ organizationId: ORG_A, user: { id: OWNER_A, fullName: "Владелец Тестов", role: "owner" } });
		const regSession = await issueStaffSession({ organizationId: ORG_A, user: { id: REGISTRAR_A, fullName: "Регистратор Тестов", role: "registrar" } });
		const mktSession = await issueStaffSession({ organizationId: ORG_A, user: { id: MARKETER_A, fullName: "Маркетолог Тестов", role: "marketer" } });

		doctorHeaders = { Authorization: `Bearer ${docSession.staffToken}` };
		ownerHeaders = { Authorization: `Bearer ${ownerSession.staffToken}` };
		registrarHeaders = { Authorization: `Bearer ${regSession.staffToken}` };
		marketerHeaders = { Authorization: `Bearer ${mktSession.staffToken}` };
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	test("escapeLikePattern escapes PostgreSQL LIKE wildcards literally", () => {
		assert.equal(escapeLikePattern("100%_test\\a"), "100\\%\\_test\\\\a");
	});

	test("orthodontics rejects cross-patient visitId and treatmentPlanId with 404 anti-enumeration", async () => {
		const alignerRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_A1}/aligners/issue-set`,
			headers: { ...doctorHeaders, "idempotency-key": randomUUID() },
			payload: { alignerCount: 2, wearDaysPerAligner: 14, visitId: VISIT_A2 },
		});
		assert.equal(alignerRes.statusCode, 404);
		assert.equal(alignerRes.json().error, "VisitNotFound");

		const stageRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_A1}/stages/advance`,
			headers: { ...doctorHeaders, "idempotency-key": randomUUID() },
			payload: { nextStage: 2, treatmentPlanId: PLAN_A2 },
		});
		assert.equal(stageRes.statusCode, 404);
		assert.equal(stageRes.json().error, "TreatmentPlanNotFound");

		const deductCrossRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_A1}/deduct-materials`,
			headers: { ...doctorHeaders, "idempotency-key": randomUUID() },
			payload: { action: "custom", materialName: "Тест", quantity: 1, visitId: VISIT_A2 },
		});
		assert.equal(deductCrossRes.statusCode, 404);
		assert.equal(deductCrossRes.json().error, "VisitNotFound");

		const [planAfter] = await withFixtureTenant(ORG_A, (tx) =>
			tx.select({ status: treatmentPlans.status }).from(treatmentPlans).where(eq(treatmentPlans.id, PLAN_A2)),
		);
		assert.equal(planAfter?.status, "Draft");
	});

	test("orthodontics deduct-materials escapes SQL wildcard '%' in materialName", async () => {
		const res = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_A1}/deduct-materials`,
			headers: { ...doctorHeaders, "idempotency-key": randomUUID() },
			payload: { action: "custom", materialName: "%", quantity: 1 },
		});
		assert.equal(res.statusCode, 200);
		const body = res.json();
		assert.notEqual(body.deduction?.itemId, INV_ITEM_A, "Wildcard '%' must not match unrelated item");
		assert.ok(!String(body.message ?? "").includes("мягкий овердрафт"));

		const [invAfter] = await withFixtureTenant(ORG_A, (tx) =>
			tx.select({ stockQuantity: inventoryItems.stockQuantity }).from(inventoryItems).where(eq(inventoryItems.id, INV_ITEM_A)),
		);
		assert.equal(Number(invAfter?.stockQuantity), 10);
	});

	test("template render blocks cross-patient visitId/appointmentId mixing (404) and escapes XSS + $&", async () => {
		const crossVisitRes = await app.inject({
			method: "POST",
			url: "/api/document-templates/informed_consent/render",
			headers: { ...doctorHeaders, "idempotency-key": randomUUID() },
			payload: { patientId: PATIENT_A1, visitId: VISIT_A2 },
		});
		assert.equal(crossVisitRes.statusCode, 404);
		assert.equal(crossVisitRes.json().error, "VisitNotFound");

		const crossApptRes = await app.inject({
			method: "POST",
			url: "/api/document-templates/informed_consent/render",
			headers: { ...doctorHeaders, "idempotency-key": randomUUID() },
			payload: { patientId: PATIENT_A1, appointmentId: APPT_A2 },
		});
		assert.equal(crossApptRes.statusCode, 404);
		assert.equal(crossApptRes.json().error, "AppointmentNotFound");

		const xssRes = await app.inject({
			method: "POST",
			url: "/api/document-templates/informed_consent/render",
			headers: { ...doctorHeaders, "idempotency-key": randomUUID() },
			payload: {
				overrides: {
					patient: {
						fullName: "<img src=x onerror=alert(1)> $& $$",
						comment: "<script>evil()</script>",
					},
					clinic: {
						logoUrl: "javascript:alert(1)",
					},
				},
			},
		});
		assert.equal(xssRes.statusCode, 200);
		const xssBody = xssRes.json();
		assert.ok(!xssBody.renderedHtml.includes("<img src=x onerror"), "XSS img tag must be escaped");
		assert.ok(!xssBody.renderedHtml.includes("<script>evil()"), "XSS script tag must be escaped");
		assert.ok(!xssBody.renderedHtml.includes("javascript:alert(1)"), "Unsafe logoUrl must be stripped");
		assert.equal(xssBody.appliedVariables["Клиника.Телефон"], "", "Org email must never leak into phone");
		assert.equal(xssBody.appliedVariables["Пациент.ФИО"], "<img src=x onerror=alert(1)> $& $$");
		assert.equal(xssBody.appliedVariables["АктивныйВрач.Должность"], "Врач-стоматолог");
	});

	test("documents query enforces cursor 400, marketer 403, archived exclusion, CRLF filename, and void watermark escaping", async () => {
		const badCursorRes = await app.inject({
			method: "GET",
			url: "/api/documents?cursor=not-a-valid-cursor",
			headers: doctorHeaders,
		});
		assert.equal(badCursorRes.statusCode, 400);

		const mktListRes = await app.inject({
			method: "GET",
			url: "/api/documents",
			headers: marketerHeaders,
		});
		assert.equal(mktListRes.statusCode, 200);
		const mktIds = mktListRes.json().documents.map((d: { id: string }) => d.id);
		assert.ok(!mktIds.includes(DOC_ARCHIVED_ADMIN), "Marketer list must exclude archived patient docs");

		const mktClinicalRes = await app.inject({
			method: "GET",
			url: "/api/documents?kind=informed_consent",
			headers: marketerHeaders,
		});
		assert.equal(mktClinicalRes.statusCode, 403);

		const mktByIdRes = await app.inject({
			method: "GET",
			url: `/api/documents/${DOC_ACTIVE_ADMIN}`,
			headers: marketerHeaders,
		});
		assert.equal(mktByIdRes.statusCode, 403);

		const regListRes = await app.inject({
			method: "GET",
			url: "/api/documents",
			headers: registrarHeaders,
		});
		assert.equal(regListRes.statusCode, 200);
		const regIds = regListRes.json().documents.map((d: { id: string }) => d.id);
		assert.ok(regIds.includes(DOC_ACTIVE_ADMIN));
		assert.ok(!regIds.includes(DOC_ARCHIVED_ADMIN), "Registrar list must exclude archived patient docs");

		const docListRes = await app.inject({
			method: "GET",
			url: "/api/documents",
			headers: doctorHeaders,
		});
		assert.equal(docListRes.statusCode, 200);
		const docIds = docListRes.json().documents.map((d: { id: string }) => d.id);
		assert.ok(docIds.includes(DOC_ARCHIVED_ADMIN), "Doctor retains clinical access to archived patient docs");

		const safeName = documentAttachmentFileName(
			{ id: '123\r\nX-Injected: "1"', kind: "payment_invoice" },
			"pdf",
		);
		assert.ok(!/[\r\n"\\/]/.test(safeName), `Header-unsafe filename: ${safeName}`);

		const voidHtmlRes = await app.inject({
			method: "GET",
			url: `/api/documents/${DOC_VOID_XSS}/html`,
			headers: doctorHeaders,
		});
		assert.equal(voidHtmlRes.statusCode, 200);
		assert.equal(voidHtmlRes.headers["x-content-type-options"], "nosniff");
		assert.ok(!voidHtmlRes.body.includes("<script>alert(1)</script>"));
		assert.ok(voidHtmlRes.body.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
		assert.ok(voidHtmlRes.body.includes("$&amp; $$ $&#39;"));
	});

	test("schedule timezone bounds (MSK/Samara/Vladivostok/Berlin), invalid date 400, and foreign clinicId 404", async () => {
		const msk = resolveScheduleDateBounds("2026-12-26", "Europe/Moscow");
		const sam = resolveScheduleDateBounds("2026-12-26", "Europe/Samara");
		const vvo = resolveScheduleDateBounds("2026-12-26", "Asia/Vladivostok");
		const berSummer = resolveScheduleDateBounds("2026-07-01", "Europe/Berlin");
		assert.equal(msk.dayStart.toISOString(), "2026-12-25T21:00:00.000Z");
		assert.equal(sam.dayStart.toISOString(), "2026-12-25T20:00:00.000Z");
		assert.equal(vvo.dayStart.toISOString(), "2026-12-25T14:00:00.000Z");
		assert.equal(berSummer.dayStart.toISOString(), "2026-06-30T22:00:00.000Z");

		const badApptDate = await app.inject({
			method: "GET",
			url: "/api/appointments?date=2026-02-31",
			headers: ownerHeaders,
		});
		assert.equal(badApptDate.statusCode, 400);

		const badResDate = await app.inject({
			method: "GET",
			url: "/api/schedule/time-reservations?date=2026-02-31",
			headers: ownerHeaders,
		});
		assert.equal(badResDate.statusCode, 400);

		const vvoReservations = await app.inject({
			method: "GET",
			url: "/api/schedule/time-reservations?date=2026-12-26",
			headers: ownerHeaders,
		});
		assert.equal(vvoReservations.statusCode, 200);
		const resIds = vvoReservations.json().reservations.map((r: { id: string }) => r.id);
		assert.ok(resIds.includes(RES_MIDNIGHT), "00:30 Vladivostok reservation must be in 2026-12-26 bounds");
		assert.ok(!resIds.includes(RES_OLD), "5-day-old reservation must be excluded by SQL window");

		const foreignClinicRes = await app.inject({
			method: "POST",
			url: "/api/schedule/shifts",
			headers: { ...ownerHeaders, "idempotency-key": randomUUID() },
			payload: {
				shifts: [{
					clinicId: CLINIC_B,
					doctorId: DOCTOR_A,
					doctorName: "Врач Тестов",
					dateIso: "2026-12-26",
					startTime: "09:00",
					endTime: "15:00",
				}],
			},
		});
		assert.equal(foreignClinicRes.statusCode, 404);
		assert.equal(foreignClinicRes.json().error, "ClinicNotFound");
	});

	test("executeVisitCompletionSideEffects reuses caller tx without opening nested pool checkout", async () => {
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await executeVisitCompletionSideEffects({
				orgId: ORG_A,
				visit: {
					id: VISIT_A1,
					appointmentId: APPT_SIDE_FX,
					patientId: null,
				},
				doctorId: DOCTOR_A,
				log: app.log,
				skipBomDeduction: true,
				tx,
			});

			// Must already be visible inside the SAME uncommitted caller transaction.
			const [insideTx] = await tx
				.select({ status: appointments.status })
				.from(appointments)
				.where(and(eq(appointments.id, APPT_SIDE_FX), eq(appointments.organizationId, ORG_A)));
			assert.equal(insideTx?.status, "completed");
		});
	});

	test("concurrent double-booking race yields exactly 1x 201 and 7x 409 with zero 40P01 deadlocks", async () => {
		const raceResults = await Promise.all(
			Array.from({ length: 8 }, () =>
				app.inject({
					method: "POST",
					url: "/api/appointments",
					headers: { ...ownerHeaders, "idempotency-key": randomUUID() },
					payload: {
						patientId: PATIENT_A1,
						doctorUserId: DOCTOR_A,
						chairId: CHAIR_A,
						startsAt: "2026-12-27T02:00:00.000Z",
						endsAt: "2026-12-27T03:00:00.000Z",
						status: "planned",
						reason: "Гонка слота",
					},
				}),
			),
		);
		const created = raceResults.filter((r) => r.statusCode === 201);
		const conflicts = raceResults.filter((r) => r.statusCode === 409);
		assert.equal(created.length, 1, `Expected 1x 201, got statuses: ${raceResults.map((r) => r.statusCode).join(",")}`);
		assert.equal(conflicts.length, 7, `Expected 7x 409, got statuses: ${raceResults.map((r) => r.statusCode).join(",")}`);
	});

	test("parent FOR NO KEY UPDATE on patients runs alongside concurrent child appointment FK insert without 40P01", async () => {
		const [orthoRes, apptRes] = await Promise.all([
			app.inject({
				method: "POST",
				url: `/api/orthodontics/${PATIENT_A1}/aligners/issue-set`,
				headers: { ...doctorHeaders, "idempotency-key": randomUUID() },
				payload: { alignerCount: 1, wearDaysPerAligner: 14 },
			}),
			app.inject({
				method: "POST",
				url: "/api/appointments",
				headers: { ...ownerHeaders, "idempotency-key": randomUUID() },
				payload: {
					patientId: PATIENT_A1,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A,
					startsAt: "2026-12-28T02:00:00.000Z",
					endsAt: "2026-12-28T03:00:00.000Z",
					status: "planned",
					reason: "Параллельный FK insert",
				},
			}),
		]);
		assert.equal(orthoRes.statusCode, 200);
		assert.equal(apptRes.statusCode, 201);
	});
});
