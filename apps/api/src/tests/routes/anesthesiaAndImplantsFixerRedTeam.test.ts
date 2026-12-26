import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	organizations,
	patientImplantInstallations,
	patients,
	toothStates,
	users,
	visits,
} from "../../db/schema.js";
import { registerClinicalImplantRoutes } from "../../routes/clinicalImplants/index.js";
import { registerPediatricIndicesRoutes } from "../../routes/pediatric/pediatricIndicesRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

/**
 * RED TEAM FIXER REGRESSION & VERIFICATION SUITE:
 * 1. DEFECT 5: clinicalImplants routes: canonical SSOT /api/clinical/implants/*.
 * 2. DEFECT 7: pediatricIndicesRoutes.ts: physiological root resorption excluded from primaryExtracted.
 */

const FIXTURE = "anesthesiaAndImplantsFixerRedTeam";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const DOCTOR_ID = fixtureUuid(FIXTURE, 10);
const PATIENT_ID = fixtureUuid(FIXTURE, 20);
const VISIT_ID = fixtureUuid(FIXTURE, 30);

describe("RED TEAM FIXER: IMPLANTS & PEDIATRIC PROTOCOLS VERIFICATION", () => {
	let app: FastifyInstance;
	let tokenDoctor: string;
	let dbAvailable = true;

	before(async () => {
		try {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.execute(sql`SELECT 1`);
			});
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				dbAvailable = false;
				console.warn("[FIXER_TEST] Database unavailable, skipping integration suite");
				return;
			}
			throw err;
		}

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.delete(toothStates).where(eq(toothStates.organizationId, ORG_ID));
			await tx.delete(patientImplantInstallations).where(eq(patientImplantInstallations.organizationId, ORG_ID));
			await tx.delete(visits).where(eq(visits.organizationId, ORG_ID));
			await tx.delete(patients).where(eq(patients.organizationId, ORG_ID));

			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника DENTE Red Team",
				email: "dente_redteam@test.local",
			}).onConflictDoNothing();

			await tx.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				email: "surgeon@test.local",
				fullName: "Др. Хирургов А.В.",
				role: "doctor",
				isActive: true,
			}).onConflictDoNothing();

			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Иванов Иван Иванович",
				birthDate: "1990-05-15",
			}).onConflictDoNothing();

			await tx.insert(visits).values({
				id: VISIT_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				status: "draft",
				objectiveStatus: "Осмотр полости рта",
			});
		});

		const secret = authTokenSecret();
		tokenDoctor = signToken({ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor" }, secret, 3600);

		app = createTenantTestApp();
		await registerClinicalImplantRoutes(app);
		await registerPediatricIndicesRoutes(app);
		await app.ready();
	});

	after(async () => {
		if (app) await app.close();
	});

	describe("4. DEFECT 5: Canonical SSOT /api/clinical/implants/*", () => {
		it("4.1. Канонические эндпоинты имплантации доступны, а устаревшие префиксы исключены из роутера", async (t) => {
			if (!dbAvailable) return t.skip();

			// GET /api/clinical/implants
			const resList = await app.inject({
				method: "GET",
				url: `/api/clinical/implants?patientId=${PATIENT_ID}`,
				headers: { "x-dente-clinic-token": tokenDoctor, "x-dente-staff-token": tokenDoctor },
			});
			assert.equal(resList.statusCode, 200);

			// GET /api/clinical/implants/patient/:patientId
			const resPatient = await app.inject({
				method: "GET",
				url: `/api/clinical/implants/patient/${PATIENT_ID}`,
				headers: { "x-dente-clinic-token": tokenDoctor, "x-dente-staff-token": tokenDoctor },
			});
			assert.equal(resPatient.statusCode, 200);

			// Проверка отсутствия старого роута /api/surgery/implants (404)
			const resLegacy = await app.inject({
				method: "GET",
				url: `/api/surgery/implants?patientId=${PATIENT_ID}`,
				headers: { "x-dente-clinic-token": tokenDoctor, "x-dente-staff-token": tokenDoctor },
			});
			assert.equal(resLegacy.statusCode, 404);
		});
	});

	describe("5. DEFECT 7: Pediatric Physiological Resorption Excluded from primaryExtracted", () => {
		it("5.1. Молочный зуб с физиологической резорбцией не засчитывается в prematurelyExtracted", async (t) => {
			if (!dbAvailable) return t.skip();

			// Сеем зубы:
			// Зуб 51 (молочный резец): выпал по физиологической резорбции
			// Зуб 54 (молочный моляр): удален по кариесу (Extracted, без резорбции)
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.insert(toothStates).values([
					{
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						toothNumber: 51,
						state: "Missing",
						notes: JSON.stringify({ resorptionStage: 100, isPhysiologicalResorption: true, text: "Естественная физиологическая смена зуба" }),
					},
					{
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						toothNumber: 54,
						state: "Extracted",
						notes: "Осложненный пульпит, удаление по болезни",
					},
				]);
			});

			const res = await app.inject({
				method: "GET",
				url: `/api/patients/${PATIENT_ID}/pediatric/indices`,
				headers: { "x-dente-clinic-token": tokenDoctor, "x-dente-staff-token": tokenDoctor },
			});

			assert.equal(res.statusCode, 200);
			const body = JSON.parse(res.body);
			assert.ok(body.success);
			// В prematurelyExtracted должен попасть ТОЛЬКО зуб 54 (1 шт.), а зуб 51 (физиологическая резорбция) исключен!
			assert.equal(body.indices.primary.prematurelyExtracted, 1);
		});
	});
});
