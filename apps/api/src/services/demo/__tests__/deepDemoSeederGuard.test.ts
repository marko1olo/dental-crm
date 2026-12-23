import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import { chairs, clinics, organizations, patients, users } from "../../../db/schema.js";
import {
	DemoSeedForbiddenError,
	seedDeepDemoData,
} from "../deepSeeder/deepDemoSeederCore.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../../../tests/support/fixtureOrganizations.js";

const NS = "mine4DeepDemoSeederGuard";
const PROD_ORG_ID = fixtureUuid(NS, 1);
const PROD_CLINIC_ID = fixtureUuid(NS, 2);
const PROD_CHAIR_ID = fixtureUuid(NS, 3);
const PROD_DOCTOR_ID = fixtureUuid(NS, 4);
const PROD_PATIENT_ID = fixtureUuid(NS, 5);

describe("Mine 4B: deepDemoSeederCore guard blocks demo seeding into production organizations (PG18)", () => {
	before(async () => {
		await purgeFixtureOrganizations([PROD_ORG_ID]);
		await withTenantWriteCtx(PROD_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: PROD_ORG_ID,
				name: "Реальная Прод-Клиника Guard Test",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: PROD_CLINIC_ID,
				organizationId: PROD_ORG_ID,
				name: "Основной филиал",
			});
			await tx.insert(chairs).values({
				id: PROD_CHAIR_ID,
				organizationId: PROD_ORG_ID,
				clinicId: PROD_CLINIC_ID,
				name: "Кабинет 1",
				isActive: true,
			});
			await tx.insert(users).values({
				id: PROD_DOCTOR_ID,
				organizationId: PROD_ORG_ID,
				fullName: "Доктор Прод",
				role: "owner",
				email: "prod-guard@example.local",
				isActive: true,
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([PROD_ORG_ID]);
	});

	it("rejects seedDeepDemoData for non-showcase org without explicit allowForNewRegistration=true", async () => {
		await withTenantWriteCtx(PROD_ORG_ID, async (tx) => {
			await assert.rejects(
				() =>
					seedDeepDemoData(tx, {
						organizationId: PROD_ORG_ID,
						doctorUserId: PROD_DOCTOR_ID,
						primaryChairId: PROD_CHAIR_ID,
					}),
				(err: unknown) => err instanceof DemoSeedForbiddenError,
			);
		});

		const rows = await withTenantReadCtx(PROD_ORG_ID, (tx) =>
			tx
				.select({ id: patients.id })
				.from(patients)
				.where(eq(patients.organizationId, PROD_ORG_ID)),
		);
		assert.equal(rows.length, 0, "No demo patients may be inserted into non-showcase org");
	});

	it("rejects seedDeepDemoData even with allowForNewRegistration=true if organization already has real patients", async () => {
		await withTenantWriteCtx(PROD_ORG_ID, async (tx) => {
			await tx.insert(patients).values({
				id: PROD_PATIENT_ID,
				organizationId: PROD_ORG_ID,
				fullName: "Реальный Пациент Прод",
				status: "active",
			});
		});

		await withTenantWriteCtx(PROD_ORG_ID, async (tx) => {
			await assert.rejects(
				() =>
					seedDeepDemoData(tx, {
						organizationId: PROD_ORG_ID,
						doctorUserId: PROD_DOCTOR_ID,
						primaryChairId: PROD_CHAIR_ID,
						allowForNewRegistration: true,
					}),
				(err: unknown) => err instanceof DemoSeedForbiddenError,
			);
		});

		const rows = await withTenantReadCtx(PROD_ORG_ID, (tx) =>
			tx
				.select({ id: patients.id })
				.from(patients)
				.where(eq(patients.organizationId, PROD_ORG_ID)),
		);
		assert.equal(rows.length, 1, "Only the real patient must exist; demo seed must be rejected");
		assert.equal(rows[0]?.id, PROD_PATIENT_ID);
	});
});
