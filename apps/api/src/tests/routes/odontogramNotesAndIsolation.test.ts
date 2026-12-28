import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { registerOdontogramRoutes } from "../../routes/odontogram.js";
import { registerPediatricDiplomaRoutes } from "../../routes/pediatric/pediatricDiplomaRoutes.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	toothStates,
	patients,
	organizations,
	users,
	generatedDocuments,
} from "../../db/schema/index.js";
import { eq, and } from "drizzle-orm";
import { signToken } from "../../utils/cryptoHelper.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const FIXTURE_NS = "odontogramNotesAndIsolation";
const TEST_ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const TEST_PATIENT_ID = fixtureUuid(FIXTURE_NS, 2);
const TEST_USER_ID = fixtureUuid(FIXTURE_NS, 3);

describe("Domain 27: Odontogram Doctor Notes Protection, UUID Stability & Bravery Diploma", () => {
	it("1. Protects doctor clinical text notes from JSON stringification across MODBL mutations (DEF 2.1)", async () => {
		await purgeFixtureOrganizations([TEST_ORG_ID]);
		const app = createTenantTestApp();
		await registerOdontogramRoutes(app);
		await app.ready();

		try {
			await withFixtureTenant(TEST_ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: TEST_ORG_ID, name: "Dente Test Clinic" })
					.onConflictDoNothing();

				await tx
					.insert(users)
					.values({
						id: TEST_USER_ID,
						organizationId: TEST_ORG_ID,
						fullName: "Доктор Хирург-Ортопед",
						role: "doctor",
						passwordHash: "hash123",
					})
					.onConflictDoNothing();

				await tx
					.insert(patients)
					.values({
						id: TEST_PATIENT_ID,
						organizationId: TEST_ORG_ID,
						fullName: "Пациент с клиническими заметками",
						phone: "+79998887766",
					})
					.onConflictDoNothing();
			});

			const secret = authTokenSecret();
			const clinicToken = signToken({ organizationId: TEST_ORG_ID }, secret);
			const staffToken = signToken(
				{
					organizationId: TEST_ORG_ID,
					userId: TEST_USER_ID,
					role: "doctor",
					clinicalRole: "dentist",
					canSignMedicalRecords: true,
				},
				secret,
			);

			const headers = {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": staffToken,
				"content-type": "application/json",
			};

			// Clean up tooth 16 state
			await withFixtureTenant(TEST_ORG_ID, async (tx) => {
				await tx
					.delete(toothStates)
					.where(
						and(
							eq(toothStates.organizationId, TEST_ORG_ID),
							eq(toothStates.patientId, TEST_PATIENT_ID),
							eq(toothStates.toothNumber, 16),
						),
					);
			});

			const doctorText = "Кариес дентина в области медиальной фиссуры, термопроба положительна, перкуссия безболезненна";

			// Step 1: Set filling with doctor text note
			const res1 = await app.inject({
				method: "POST",
				url: "/api/odontogram/status",
				headers,
				payload: {
					patientId: TEST_PATIENT_ID,
					toothNumber: 16,
					state: "Filled",
					surfaces: ["mesial"],
					notes: doctorText,
					reason: "Первичное пломбирование",
				},
			});

			assert.equal(res1.statusCode, 200);
			const body1 = JSON.parse(res1.body);
			assert.equal(body1.success, true);
			const t1 = body1.states.find((t: { toothNumber: number }) => t.toothNumber === 16);
			assert.ok(t1);
			assert.equal(t1.notes, doctorText, "Response must return clean doctor notes text, NOT JSON");

			// Inspect DB record directly
			const [dbRow1] = await withTenantReadCtx(TEST_ORG_ID, async (tx) =>
				tx
					.select()
					.from(toothStates)
					.where(
						and(
							eq(toothStates.organizationId, TEST_ORG_ID),
							eq(toothStates.patientId, TEST_PATIENT_ID),
							eq(toothStates.toothNumber, 16),
						),
					),
			);
			assert.ok(dbRow1);
			assert.equal(dbRow1.notes, doctorText, "DB column notes MUST contain clean text note, NOT JSON string");
			assert.ok(dbRow1.clinicalData, "DB column clinical_data MUST store structured JSONB");

			const initialUuid = dbRow1.id;

			// Step 2: Surface union merge without passing new notes (MODBL: add occlusal caries)
			const res2 = await app.inject({
				method: "POST",
				url: "/api/odontogram/status",
				headers,
				payload: {
					patientId: TEST_PATIENT_ID,
					toothNumber: 16,
					state: "Caries",
					surfaces: ["occlusal"],
					reason: "Кариес окклюзионной поверхности",
				},
			});

			assert.equal(res2.statusCode, 200);
			const body2 = JSON.parse(res2.body);
			const t2 = body2.states.find((t: { toothNumber: number }) => t.toothNumber === 16);
			assert.ok(t2);
			assert.equal(t2.notes, doctorText, "Doctor notes must remain preserved across MODBL surface merge");
			assert.deepEqual(t2.surfaces, ["mesial", "occlusal"]);

			// Step 3: Verify UUID stability (DEF 2.3) — onConflictDoUpdate prevents ID regeneration!
			const [dbRow2] = await withTenantReadCtx(TEST_ORG_ID, async (tx) =>
				tx
					.select()
					.from(toothStates)
					.where(
						and(
							eq(toothStates.organizationId, TEST_ORG_ID),
							eq(toothStates.patientId, TEST_PATIENT_ID),
							eq(toothStates.toothNumber, 16),
						),
					),
			);
			assert.ok(dbRow2);
			assert.equal(
				dbRow2.id,
				initialUuid,
				"Tooth UUID MUST remain stable across updates via onConflictDoUpdate (DEF 2.3)",
			);
			assert.equal(dbRow2.notes, doctorText, "DB notes column must STILL contain clean doctor text");
		} finally {
			await app.close();
			await purgeFixtureOrganizations([TEST_ORG_ID]);
		}
	});

	it("2. Persists bravery diploma with legal document_kind 'bravery_diploma' in PostgreSQL 18 (DEF 2.6)", async () => {
		await purgeFixtureOrganizations([TEST_ORG_ID]);
		const app = createTenantTestApp();
		registerPediatricDiplomaRoutes(app);
		await app.ready();

		try {
			await withFixtureTenant(TEST_ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: TEST_ORG_ID, name: "Dente Test Clinic" })
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values({
						id: TEST_USER_ID,
						organizationId: TEST_ORG_ID,
						fullName: "Доктор Хирург-Ортопед",
						role: "doctor",
						passwordHash: "hash123",
					})
					.onConflictDoNothing();
				await tx
					.insert(patients)
					.values({
						id: TEST_PATIENT_ID,
						organizationId: TEST_ORG_ID,
						fullName: "Пациент с клиническими заметками",
						phone: "+79998887766",
					})
					.onConflictDoNothing();
			});

			const secret = authTokenSecret();
			const clinicToken = signToken({ organizationId: TEST_ORG_ID }, secret);
			const staffToken = signToken(
				{
					organizationId: TEST_ORG_ID,
					userId: TEST_USER_ID,
					role: "doctor",
					clinicalRole: "pediatric_dentist",
					canSignMedicalRecords: true,
				},
				secret,
			);

			const headers = {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": staffToken,
				"content-type": "application/json",
			};

			const res = await app.inject({
				method: "POST",
				url: `/api/patients/${TEST_PATIENT_ID}/pediatric/bravery-diploma`,
				headers,
				payload: {
					patientName: "Артём Смирнов (6 лет)",
					patientAgeYears: 6,
					doctorName: "Д-р Айболит",
					clinicName: "DENTE Детство",
					awardReasonRu: "За храбрость при лечении зубика 54!",
				},
			});

			assert.equal(res.statusCode, 201);
			const body = JSON.parse(res.body);
			assert.equal(body.success, true);
			assert.ok(body.diploma.id);

			// Verify record in PostgreSQL 18 generated_documents table
			const [doc] = await withTenantReadCtx(TEST_ORG_ID, async (tx) =>
				tx
					.select()
					.from(generatedDocuments)
					.where(
						and(
							eq(generatedDocuments.id, body.diploma.id),
							eq(generatedDocuments.organizationId, TEST_ORG_ID),
						),
					),
			);

			assert.ok(doc, "Diploma document must exist in generated_documents table");
			assert.equal(
				doc.kind,
				"bravery_diploma",
				"Document kind MUST be 'bravery_diploma', NOT fake 'post_visit_recommendations'",
			);
			assert.equal(doc.title, "Диплом за храбрость");
		} finally {
			await app.close();
			await purgeFixtureOrganizations([TEST_ORG_ID]);
		}
	});
});
