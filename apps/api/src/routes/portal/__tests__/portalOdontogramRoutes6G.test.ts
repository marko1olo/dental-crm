import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { requireAuthTokenSecret } from "../../../accessGuard.js";
import {
	imagingStudies,
	organizations,
	patients,
	serviceCatalogItems,
	toothStates,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
	visitDiaries,
	visitDiaryRevisions,
	visits,
	warrantyCertificates,
} from "../../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../../tests/support/fixtureOrganizations.js";
import { signToken } from "../../../utils/cryptoHelper.js";
import { normalizePatientAdministrativeProfile } from "../../../utils/patientAdministrativeProfile.js";
import { portalRoutes, resetPortalRevokedTokensForTesting } from "../index.js";

const FIXTURE = "portalOdontogramRoutes6G";
const ORG_A = fixtureUuid(FIXTURE, 1);
const ORG_B = fixtureUuid(FIXTURE, 2);
const PATIENT_A = fixtureUuid(FIXTURE, 3);
const PATIENT_B = fixtureUuid(FIXTURE, 4);
const DOCTOR_A = fixtureUuid(FIXTURE, 5);
const SERVICE_A = fixtureUuid(FIXTURE, 6);
const PLAN_A = fixtureUuid(FIXTURE, 7);
const VISIT_A = fixtureUuid(FIXTURE, 8);
const DIARY_A = fixtureUuid(FIXTURE, 9);
const STUDY_A = fixtureUuid(FIXTURE, 10);

const SENSITIVE_NOTE_TEXT = "СЕКРЕТ_ВРАЧА_СКЛОЧНЫЙ_ПАЦИЕНТ";
const SENSITIVE_CURATOR_NOTE = "ВНУТРЕННЯЯ_МАРЖА_КУРАТОРА_45_ПРОЦЕНТОВ";
const SENSITIVE_COMPLAINT = "Острая боль, невыносимо терпеть (внутр. жалоба)";
const SENSITIVE_REVISION_REASON = "Исправление по требованию ВКК после жалобы";

describe("Portal Odontogram API 152-FZ & Multi-Tenant Isolation (6G)", () => {
	let app: FastifyInstance;
	let tokenA = "";
	let tokenB = "";
	const originalSecret = process.env.DENTE_AUTH_TOKEN_SECRET;

	before(async () => {
		process.env.DENTE_AUTH_TOKEN_SECRET =
			process.env.DENTE_AUTH_TOKEN_SECRET || "portal-odontogram-test-secret-32c!!";
		resetPortalRevokedTokensForTesting();

		tokenA = signToken(
			{ sub: PATIENT_A, organizationId: ORG_A, kind: "portal" },
			requireAuthTokenSecret(),
			3600,
		);
		tokenB = signToken(
			{ sub: PATIENT_B, organizationId: ORG_B, kind: "portal" },
			requireAuthTokenSecret(),
			3600,
		);

		app = Fastify({ logger: false });
		await app.register(portalRoutes, { prefix: "/api/portal" });
		await app.ready();

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Стоматология Альфа",
			});

			await tx.insert(users).values({
				id: DOCTOR_A,
				organizationId: ORG_A,
				fullName: "Волков Дмитрий Олегович",
				email: "volkov.portal.6g@test.local",
				role: "doctor",
				isActive: true,
			});

			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Смирнова Елена Игоревна",
				phone: "+79112223344",
				notes: SENSITIVE_NOTE_TEXT,
				administrativeProfile: normalizePatientAdministrativeProfile({
					curatorCommissionPercent: 18.5,
					curatorNotes: SENSITIVE_CURATOR_NOTE,
				}),
			});

			await tx.insert(serviceCatalogItems).values({
				id: SERVICE_A,
				organizationId: ORG_A,
				code: "A16.07.004",
				title: "Эстетическая реставрация жевательного зуба",
				priceKopecks: 1_200_000n,
			});

			await tx.insert(toothStates).values([
				{
					organizationId: ORG_A,
					patientId: PATIENT_A,
					toothNumber: 16,
					state: "Filled",
					surfaces: ["O", "M"],
					notes: SENSITIVE_NOTE_TEXT,
					clinicalData: { isExternalWork: false, internalDoctorTag: SENSITIVE_CURATOR_NOTE },
				},
				{
					organizationId: ORG_A,
					patientId: PATIENT_A,
					toothNumber: 26,
					state: "Caries",
					surfaces: ["D"],
					notes: "Поверхностный кариес",
					clinicalData: { isExternalWork: false },
				},
				{
					organizationId: ORG_A,
					patientId: PATIENT_A,
					toothNumber: 36,
					state: "Crown",
					surfaces: ["O"],
					notes: SENSITIVE_NOTE_TEXT,
					clinicalData: { isExternalWork: true },
				},
				{
					organizationId: ORG_A,
					patientId: PATIENT_A,
					toothNumber: 54,
					state: "Filled",
					surfaces: ["O"],
				},
				{
					organizationId: ORG_A,
					patientId: PATIENT_A,
					toothNumber: 18,
					state: "Missing",
					surfaces: [],
				},
			]);

			await tx.insert(visits).values({
				id: VISIT_A,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				status: "signed",
			});

			await tx.insert(visitDiaries).values({
				id: DIARY_A,
				organizationId: ORG_A,
				visitId: VISIT_A,
				patientId: PATIENT_A,
				doctorId: DOCTOR_A,
				diagnosisTooth: "16",
				diagnosisIcd10: "K02.1",
				complaint: SENSITIVE_COMPLAINT,
				statusLocalis: "Глубокая кариозная полость, внутр. пометка",
				treatmentDescription: "Лечение глубокого кариеса зуба 16",
			});

			await tx.insert(visitDiaryRevisions).values({
				organizationId: ORG_A,
				diaryId: DIARY_A,
				revisionReason: SENSITIVE_REVISION_REASON,
				revisedByUserId: DOCTOR_A,
			});

			await tx.insert(treatmentPlans).values({
				id: PLAN_A,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				doctorId: DOCTOR_A,
				name: "Санация полости рта",
				title: "Восстановление",
				status: "Active",
				totalPriceKopecks: 1_200_000n,
				totalPrice: "12000.00",
			});

			await tx.insert(treatmentPlanItemsNew).values({
				organizationId: ORG_A,
				planId: PLAN_A,
				toothNumber: 16,
				priceId: SERVICE_A,
				quantity: 1,
				price: "12000.00",
				discount: "0.00",
				phase: 1,
				isBundle: false,
				commissionAmount: "4200.00",
			});

			await tx.insert(treatmentItems).values({
				organizationId: ORG_A,
				patientId: PATIENT_A,
				visitId: VISIT_A,
				treatmentPlanId: PLAN_A,
				serviceId: SERVICE_A,
				toothCode: "16",
				title: "Пломба композитная светового отверждения (K02.1)",
				quantity: "1",
				priceKopecks: 1_200_000n,
				unitPriceKopecks: 1_200_000n,
				status: "completed",
				plannedDoctorUserId: DOCTOR_A,
				notes: SENSITIVE_NOTE_TEXT,
			});

			await tx.insert(warrantyCertificates).values([
				{
					organizationId: ORG_A,
					patientId: PATIENT_A,
					visitId: VISIT_A,
					certificateNumber: "PORTAL-GAR-16",
					status: "active",
					itemsJson: [{ toothNumber: 16, serviceTitle: "Реставрация" }],
					warrantyMonths: 12,
					serviceLifeMonths: 60,
					issuedAt: new Date("2026-08-01T10:00:00Z"),
					expiresAt: new Date("2027-08-01T10:00:00Z"),
					integritySha256: "sha256-portal-16",
				},
				{
					organizationId: ORG_A,
					patientId: PATIENT_A,
					visitId: VISIT_A,
					certificateNumber: "PORTAL-GAR-36-EXT",
					status: "active",
					itemsJson: [{ toothNumber: 36, serviceTitle: "Внешняя коронка" }],
					warrantyMonths: 12,
					serviceLifeMonths: 60,
					issuedAt: new Date("2026-08-01T10:00:00Z"),
					expiresAt: new Date("2027-08-01T10:00:00Z"),
					integritySha256: "sha256-portal-36",
				},
				{
					organizationId: ORG_A,
					patientId: PATIENT_A,
					visitId: VISIT_A,
					certificateNumber: "PORTAL-GAR-54-PED",
					status: "active",
					itemsJson: [{ toothFdi: "54", serviceTitle: "Детская пломба" }],
					warrantyMonths: 12,
					serviceLifeMonths: 36,
					issuedAt: new Date("2026-08-01T10:00:00Z"),
					expiresAt: new Date("2027-08-01T10:00:00Z"),
					integritySha256: "sha256-portal-54",
				},
			]);

			await tx.insert(imagingStudies).values({
				id: STUDY_A,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				visitId: VISIT_A,
				doctorId: DOCTOR_A,
				kind: "periapical",
				title: "Прицельный снимок 16 (K02.1)",
				toothCode: "16",
				capturedAt: new Date("2026-08-01T11:00:00Z"),
				sourceKind: "manual_upload",
				sourceName: "RVG",
				modality: "IO",
				aiSummary: "Пломба адаптирована удовлетворительно.",
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Стоматология Бета",
			});
			await tx.insert(patients).values({
				id: PATIENT_B,
				organizationId: ORG_B,
				fullName: "Кузнецов Артём (Клиника Б)",
				phone: "+79112223345",
			});
			await tx.insert(toothStates).values({
				organizationId: ORG_B,
				patientId: PATIENT_B,
				toothNumber: 16,
				state: "Implant",
				surfaces: [],
				notes: "ЧУЖОЙ_ПАЦИЕНТ_ORG_B_SECRET",
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await app.close();
		if (originalSecret === undefined) {
			delete process.env.DENTE_AUTH_TOKEN_SECRET;
		} else {
			process.env.DENTE_AUTH_TOKEN_SECRET = originalSecret;
		}
	});

	test("Rejects unauthenticated /api/portal/odontogram with 401 and invalid FDI tooth with 400", async () => {
		const unauthRes = await app.inject({
			method: "GET",
			url: "/api/portal/odontogram",
		});
		assert.equal(unauthRes.statusCode, 401);

		const badToothRes = await app.inject({
			method: "GET",
			url: "/api/portal/odontogram/tooth/99",
			headers: { Authorization: `Bearer ${tokenA}` },
		});
		assert.equal(badToothRes.statusCode, 400);
	});

	test("GET /api/portal/odontogram returns sanationSummary, patient-friendly labels, and respects isExternalWork", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/portal/odontogram",
			headers: { Authorization: `Bearer ${tokenA}` },
		});
		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.payload);
		assert.equal(body.success, true);

		// Verify sanation calculation: 32 adult teeth -> 1 missing (18), 1 needs treatment (26), 2 treated (16, 36), 28 healthy
		assert.equal(body.sanationSummary.totalTeeth, 32);
		assert.equal(body.sanationSummary.missingCount, 1);
		assert.equal(body.sanationSummary.needsTreatmentCount, 1);
		assert.equal(body.sanationSummary.treatedCount, 2);
		assert.equal(body.sanationSummary.isSanated, false);

		const tooth16 = body.teeth.find(
			(t: { toothNumber: number }) => t.toothNumber === 16,
		);
		assert.ok(tooth16);
		assert.equal(tooth16.statusLabelRu, "Пролечен (пломба)");
		assert.equal(tooth16.hasActivePlanItem, true);
		assert.equal(tooth16.hasActiveWarranty, true);
		assert.equal(tooth16.scansCount, 1);

		// Tooth 36 has isExternalWork: true via notes JSON -> must NOT show active clinic warranty & never leak notes
		const tooth36 = body.teeth.find(
			(t: { toothNumber: number }) => t.toothNumber === 36,
		);
		assert.ok(tooth36);
		assert.equal(tooth36.isExternalWork, true);
		assert.equal(tooth36.hasActiveWarranty, false);

		// Pediatric tooth 54 warranty resolved cleanly
		const tooth54 = body.teeth.find(
			(t: { toothNumber: number }) => t.toothNumber === 54,
		);
		assert.ok(tooth54);
		assert.equal(tooth54.hasActiveWarranty, true);

		// Strict 152-FZ check: zero sensitive notes or tenant B leaks
		const serialized = res.payload;
		assert.ok(!serialized.includes(SENSITIVE_NOTE_TEXT));
		assert.ok(!serialized.includes(SENSITIVE_CURATOR_NOTE));
		assert.ok(!serialized.includes("ЧУЖОЙ_ПАЦИЕНТ_ORG_B_SECRET"));
	});

	test("GET /api/portal/odontogram/tooth/16 strictly strips 152-FZ internal notes, ICD-10, revisions, commissions & raw UUIDs", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/portal/odontogram/tooth/16",
			headers: { Authorization: `Bearer ${tokenA}` },
		});
		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.payload);
		assert.equal(body.success, true);
		assert.equal(body.toothNumber, 16);
		assert.equal(body.statusLabelRu, "Пролечен (пломба)");
		assert.deepEqual(body.surfacesRu, ["Жевательная", "Медиальная"]);

		// Performed works, date & doctor fullName
		assert.equal(body.performedWorks.length, 1);
		assert.equal(body.performedWorks[0].doctorName, "Волков Дмитрий Олегович");
		assert.ok(typeof body.performedWorks[0].performedAtIso === "string");
		assert.ok(!body.performedWorks[0].title.includes("K02.1"), "ICD-10 code must be stripped");

		// Planned stage must resolve service catalog title without leaking SERVICE_A UUID
		assert.equal(body.plannedStages.length, 1);
		assert.equal(
			body.plannedStages[0].serviceTitle,
			"Эстетическая реставрация жевательного зуба",
		);
		assert.ok(!res.payload.includes(SERVICE_A), "Raw service UUID must not appear in portal response");

		// Warranties & Scans
		assert.equal(body.warranties.length, 1);
		assert.equal(body.warranties[0].certificateNumber, "PORTAL-GAR-16");
		assert.equal(body.scans.length, 1);
		assert.equal(body.scans[0].viewUrl, `/api/portal/scans/${STUDY_A}/view`);
		assert.ok(!body.scans[0].title.includes("K02.1"));

		// Strict 152-FZ redaction assertions
		assert.ok(!res.payload.includes(SENSITIVE_NOTE_TEXT));
		assert.ok(!res.payload.includes(SENSITIVE_CURATOR_NOTE));
		assert.ok(!res.payload.includes(SENSITIVE_COMPLAINT));
		assert.ok(!res.payload.includes(SENSITIVE_REVISION_REASON));
		assert.ok(!res.payload.includes("4200.00"), "Doctor commission must never leak to portal");
		assert.ok(!res.payload.includes("diary_revision"));
	});

	test("Multi-tenant BOLA isolation: Patient B and forged query params never expose Patient A data", async () => {
		const resB = await app.inject({
			method: "GET",
			url: `/api/portal/odontogram/tooth/16?patientId=${PATIENT_A}&organizationId=${ORG_A}`,
			headers: { Authorization: `Bearer ${tokenB}` },
		});
		assert.equal(resB.statusCode, 200);
		const bodyB = JSON.parse(resB.payload);
		assert.equal(bodyB.statusLabelRu, "Установлен имплантат");
		assert.equal(bodyB.performedWorks.length, 0);
		assert.equal(bodyB.plannedStages.length, 0);
		assert.equal(bodyB.warranties.length, 0);
		assert.equal(bodyB.scans.length, 0);
		assert.ok(!resB.payload.includes("PORTAL-GAR-16"));
		assert.ok(!resB.payload.includes(SENSITIVE_NOTE_TEXT));
	});

	test("Empty patient chart returns 32 healthy teeth (no fake demo caries) and clean tooth details", async () => {
		const PATIENT_EMPTY = fixtureUuid(FIXTURE, 99);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patients).values({
				id: PATIENT_EMPTY,
				organizationId: ORG_A,
				fullName: "Новикова Анна (Пустая карта)",
				phone: "+79112223399",
			});
		});
		const tokenEmpty = signToken(
			{ sub: PATIENT_EMPTY, organizationId: ORG_A, kind: "portal" },
			requireAuthTokenSecret(),
			3600,
		);

		const summaryRes = await app.inject({
			method: "GET",
			url: "/api/portal/odontogram",
			headers: { Authorization: `Bearer ${tokenEmpty}` },
		});
		assert.equal(summaryRes.statusCode, 200);
		const summaryBody = JSON.parse(summaryRes.payload);
		assert.equal(summaryBody.sanationSummary.totalTeeth, 32);
		assert.equal(summaryBody.sanationSummary.healthyCount, 32);
		assert.equal(summaryBody.sanationSummary.needsTreatmentCount, 0);
		assert.equal(summaryBody.sanationSummary.isSanated, true);
		assert.equal(summaryBody.sanationSummary.sanationPercent, 100);

		const toothRes = await app.inject({
			method: "GET",
			url: "/api/portal/odontogram/tooth/16",
			headers: { Authorization: `Bearer ${tokenEmpty}` },
		});
		assert.equal(toothRes.statusCode, 200);
		const toothBody = JSON.parse(toothRes.payload);
		assert.equal(toothBody.statusLabelRu, "Здоров");
		assert.equal(toothBody.performedWorks.length, 0);
		assert.equal(toothBody.plannedStages.length, 0);
		assert.equal(toothBody.warranties.length, 0);
		assert.equal(toothBody.scans.length, 0);
	});
});
