import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import {
	organizations,
	patients,
	treatmentPlans,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { fetchPatientMedicalRecords } from "../../routes/portal/profile/portalProfileMedicalRecords.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const FIXTURE = "portalCuratingDoctor6G";
const ORG_A = fixtureUuid(FIXTURE, 1);
const ORG_B = fixtureUuid(FIXTURE, 2);
const DOC_A = fixtureUuid(FIXTURE, 3);
const DOC_B = fixtureUuid(FIXTURE, 4);
const PATIENT_A = fixtureUuid(FIXTURE, 5);
const VISIT_A = fixtureUuid(FIXTURE, 6);
const DIARY_A = fixtureUuid(FIXTURE, 7);
const PLAN_WITH_DOC_A = fixtureUuid(FIXTURE, 8);
const PLAN_NO_DOC = fixtureUuid(FIXTURE, 9);
const PLAN_FOREIGN_DOC_B = fixtureUuid(FIXTURE, 10);

describe("Portal fetchPatientMedicalRecords — curatingDoctor batch resolution & cross-tenant isolation", () => {
	let databaseAvailable = true;

	before(async () => {
		try {
			await purgeFixtureOrganizations([ORG_A, ORG_B]);

			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_A,
					name: "Клиника А (Портал)",
				});
				await tx.insert(users).values({
					id: DOC_A,
					organizationId: ORG_A,
					fullName: "Д-р Волкова Анна Сергеевна",
					email: "portal.doc.a@dente.local",
					role: "doctor",
					specialties: ["Терапия"],
					isActive: true,
				});
				await tx.insert(patients).values({
					id: PATIENT_A,
					organizationId: ORG_A,
					fullName: "Соколов Игорь",
					phone: "+7 999 101-01-01",
				});
				await tx.insert(visits).values({
					id: VISIT_A,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					status: "signed",
				});
				await tx.insert(visitDiaries).values({
					id: DIARY_A,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					visitId: VISIT_A,
					doctorId: DOC_A,
					complaint: "Плановый осмотр",
				});
				await tx.insert(treatmentPlans).values([
					{
						id: PLAN_WITH_DOC_A,
						organizationId: ORG_A,
						patientId: PATIENT_A,
						doctorId: DOC_A,
						name: "План А с врачом",
						title: "План А с врачом",
						status: "Active",
						totalPriceKopecks: 500_000n,
						totalPrice: "5000.00",
						curatorNotes: "Внутренняя заметка",
					},
					{
						id: PLAN_NO_DOC,
						organizationId: ORG_A,
						patientId: PATIENT_A,
						doctorId: null,
						name: "План без врача",
						title: "План без врача",
						status: "Draft",
						totalPriceKopecks: 100_000n,
						totalPrice: "1000.00",
					},
					{
						id: PLAN_FOREIGN_DOC_B,
						organizationId: ORG_A,
						patientId: PATIENT_A,
						doctorId: DOC_B,
						name: "План с чужим врачом",
						title: "План с чужим врачом",
						status: "Active",
						totalPriceKopecks: 200_000n,
						totalPrice: "2000.00",
					},
				]);
			});

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_B,
					name: "Чужая клиника Б",
				});
				await tx.insert(users).values({
					id: DOC_B,
					organizationId: ORG_B,
					fullName: "СЕКРЕТНЫЙ ВРАЧ ЧУЖОЙ КЛИНИКИ",
					email: "portal.doc.b@dente.local",
					role: "doctor",
					isActive: true,
				});
			});
		} catch (error) {
			if (!isDatabaseUnavailable(error)) throw error;
			databaseAvailable = false;
		}
	});

	after(async () => {
		if (databaseAvailable) {
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
		}
	});

	test("resolves same-org curatingDoctor, omits missing doctorId, blocks cross-tenant leak, strips curator fields", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста изоляции врача в портале");

		const result = await withFixtureTenant(ORG_A, async (tx) =>
			fetchPatientMedicalRecords(PATIENT_A, ORG_A, tx),
		);

		const isPlanRecord = (value: unknown): value is Record<string, unknown> =>
			typeof value === "object" && value !== null && !Array.isArray(value);

		const planWithDoc = result.plans.find((p): p is Record<string, unknown> => isPlanRecord(p) && p.id === PLAN_WITH_DOC_A);
		const planNoDoc = result.plans.find((p): p is Record<string, unknown> => isPlanRecord(p) && p.id === PLAN_NO_DOC);
		const planForeignDoc = result.plans.find((p): p is Record<string, unknown> => isPlanRecord(p) && p.id === PLAN_FOREIGN_DOC_B);

		assert.ok(planWithDoc);
		assert.ok(planNoDoc);
		assert.ok(planForeignDoc);

		assert.equal("doctorId" in planWithDoc ? planWithDoc.doctorId : undefined, DOC_A);
		assert.equal("curatingDoctor" in planWithDoc ? planWithDoc.curatingDoctor : undefined, "Д-р Волкова Анна Сергеевна");
		assert.equal("curatorNotes" in planWithDoc, false);
		assert.equal("curatorFunnelStage" in planWithDoc, false);
		assert.equal("curatorNextContactDate" in planWithDoc, false);

		assert.equal("doctorId" in planNoDoc ? planNoDoc.doctorId : undefined, null);
		assert.equal("curatingDoctor" in planNoDoc, false);
		assert.equal("doctorId" in planForeignDoc ? planForeignDoc.doctorId : undefined, null);
		assert.equal("curatingDoctor" in planForeignDoc, false);

		assert.equal(result.visits.length, 1);
		assert.equal(result.visits[0]?.doctorName, "Д-р Волкова Анна Сергеевна");
		assert.equal(result.visits[0]?.specialty, "Терапия");

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.update(users)
				.set({ specialties: [] })
				.where(eq(users.id, DOC_A));
		});
		const emptySpecResult = await withFixtureTenant(ORG_A, async (tx) =>
			fetchPatientMedicalRecords(PATIENT_A, ORG_A, tx),
		);
		assert.equal(emptySpecResult.visits[0]?.specialty, null);
	});
});
