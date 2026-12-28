import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";
import { organizations, patients } from "../../db/schema.js";
import {
	periodontogramSites,
	periodontogramSnapshots,
	periodontogramTeeth,
} from "../../db/schema/periodontogram.js";
import { fetchToothPeriodontalEvents } from "../../routes/periodontogram/index.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const ORG_ID = fixtureUuid("toothHistoryPerio", 1);
const PATIENT_ID = fixtureUuid("toothHistoryPerio", 2);
const SNAPSHOT_ID = fixtureUuid("toothHistoryPerio", 3);

describe("Tooth History Periodontal Timeline Integration (Медицинская карта приёма — Мандат 8x)", () => {
	beforeEach(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("fetchToothPeriodontalEvents returns an empty array for non-existent patient or missing records", async () => {
		const missingOrgId = fixtureUuid("toothHistoryPerioMissing", 1);
		const missingPatientId = fixtureUuid("toothHistoryPerioMissing", 2);
		const events = await fetchToothPeriodontalEvents(
			missingOrgId,
			missingPatientId,
			16,
		);
		assert.deepEqual(events, []);
	});

	it("fetchToothPeriodontalEvents returns formatted periodontal timeline from PG18 snapshot and sites", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Тестовая клиника пародонтологии" })
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Тестовый Пациент Пародонтология",
				})
				.onConflictDoNothing();
			await tx.insert(periodontogramSnapshots).values({
				id: SNAPSHOT_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				status: "closed",
				notes: "Локализованный пародонтит",
			});
			const [toothRow] = await tx
				.insert(periodontogramTeeth)
				.values({
					snapshotId: SNAPSHOT_ID,
					toothNumber: 16,
					mobility: 2,
					furcationBuccal: "II",
				})
				.returning({ id: periodontogramTeeth.id });
			await tx.insert(periodontogramSites).values({
				snapshotId: SNAPSHOT_ID,
				toothId: toothRow?.id,
				toothNumber: 16,
				siteCode: "MV",
				probingDepthMm: 6,
				bleedingOnProbing: true,
				suppuration: false,
				plaque: true,
			});
		});

		const eventsTooth16 = await fetchToothPeriodontalEvents(ORG_ID, PATIENT_ID, 16);
		assert.equal(eventsTooth16.length, 1);
		const ev = eventsTooth16[0];
		assert.ok(ev, "Periodontal event for tooth 16 must be returned");
		assert.equal(ev.type, "periodontogram");
		assert.equal(ev.studyId, SNAPSHOT_ID);
		assert.ok(ev.description.includes("макс. глубина кармана 6 мм"));
		assert.ok(ev.description.includes("BOP: есть"));
		assert.ok(ev.description.includes("подвижность: ст. 2"));
		assert.ok(ev.description.includes("фуркация: вестиб. II"));
		assert.ok(ev.description.includes("налёт"));
		assert.ok(ev.description.includes("(Локализованный пародонтит)"));

		const eventsTooth46 = await fetchToothPeriodontalEvents(ORG_ID, PATIENT_ID, 46);
		assert.deepEqual(eventsTooth46, []);
	});
});
