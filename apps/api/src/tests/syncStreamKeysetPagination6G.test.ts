import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { sql } from "drizzle-orm";
import {
	chairs,
	clinics,
	dmsGuaranteeLetters,
	familyGroups,
	organizations,
	patients,
	serviceCatalogItems,
	treatmentItems,
	treatmentPlans,
	users,
} from "../db/schema.js";
import {
	SyncStreamTransport,
	decodeSyncPullCursor,
	encodeSyncPullCursor,
} from "../services/sync/syncGateway/syncStreamTransport.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const NS = "syncStreamKeysetPagination6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_C = fixtureUuid(NS, 3);

function extractIds(rows: readonly unknown[] | undefined): string[] {
	if (!rows) return [];
	const out: string[] = [];
	for (const row of rows) {
		if (row && typeof row === "object" && "id" in row && typeof row.id === "string") {
			out.push(row.id);
		}
	}
	return out;
}

describe("Sync Stream Keyset Pagination 6G (All 17 Entities + Tenant Isolation on PG18)", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_C]);
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_C]);
	});

	it("paginates limit+3 rows for all 8 newly keyset-covered entities with 0 loss, 0 duplicates, and 0 cross-tenant leaks", async () => {
		const limit = 2;
		const count = limit + 3; // 5 rows -> 3 pages (2 + 2 + 1)
		const identicalTs = new Date("2026-12-20T09:00:00.000Z");

		const orgAClinicId = fixtureUuid(NS, 100);
		const orgAPatientId = fixtureUuid(NS, 101);
		const orgBClinicId = fixtureUuid(NS, 200);
		const orgBPatientId = fixtureUuid(NS, 201);

		const expectedCatalogIds: string[] = [];
		const expectedPlanIds: string[] = [];
		const expectedItemIds: string[] = [];
		const expectedTaskIds: string[] = [];
		const expectedChairIds: string[] = [];
		const expectedUserIds: string[] = [];
		const expectedFamilyIds: string[] = [];
		const expectedDmsIds: string[] = [];

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_A, name: "Keyset 6G Org A" });
			await tx.insert(clinics).values({
				id: orgAClinicId,
				organizationId: ORG_A,
				name: "Филиал А",
			});
			await tx.insert(patients).values({
				id: orgAPatientId,
				organizationId: ORG_A,
				fullName: "Пагинаторов Иван",
				status: "active",
				createdAt: identicalTs,
				updatedAt: identicalTs,
			});

			for (let i = 0; i < count; i++) {
				const catalogId = fixtureUuid(NS, 1000 + i);
				const planId = fixtureUuid(NS, 1100 + i);
				const itemId = fixtureUuid(NS, 1200 + i);
				const taskId = fixtureUuid(NS, 1300 + i);
				const chairId = fixtureUuid(NS, 1400 + i);
				const userId = fixtureUuid(NS, 1500 + i);
				const familyId = fixtureUuid(NS, 1600 + i);
				const dmsId = fixtureUuid(NS, 1700 + i);

				expectedCatalogIds.push(catalogId);
				expectedPlanIds.push(planId);
				expectedItemIds.push(itemId);
				expectedTaskIds.push(taskId);
				expectedChairIds.push(chairId);
				expectedUserIds.push(userId);
				expectedFamilyIds.push(familyId);
				expectedDmsIds.push(dmsId);

				await tx.insert(serviceCatalogItems).values({
					id: catalogId,
					organizationId: ORG_A,
					code: `SRV-A-${i}`,
					title: `Услуга прайса A-${i}`,
					priceKopecks: BigInt(150_000 + i * 10_000),
					basePriceKopecks: BigInt(150_000 + i * 10_000),
				});
				await tx.insert(treatmentPlans).values({
					id: planId,
					organizationId: ORG_A,
					patientId: orgAPatientId,
					name: `План лечения A-${i}`,
					createdAt: identicalTs,
					updatedAt: identicalTs,
				});
				await tx.insert(treatmentItems).values({
					id: itemId,
					organizationId: ORG_A,
					patientId: orgAPatientId,
					treatmentPlanId: planId,
					serviceId: catalogId,
					title: `Позиция плана A-${i}`,
					priceKopecks: 150_000n,
					unitPriceKopecks: 150_000n,
				});
				await tx.execute(sql`
					INSERT INTO clinical_tasks (id, organization_id, patient_id, treatment_plan_id, task_type, status, title, created_at)
					VALUES (${taskId}::uuid, ${ORG_A}::uuid, ${orgAPatientId}::uuid, ${planId}::uuid, 'recall', 'pending', ${`Задача A-${i}`}, ${identicalTs})
				`);
				await tx.insert(chairs).values({
					id: chairId,
					organizationId: ORG_A,
					clinicId: orgAClinicId,
					name: `Кресло A-${i}`,
				});
				await tx.insert(users).values({
					id: userId,
					organizationId: ORG_A,
					fullName: `Доктор A-${i}`,
					role: "doctor",
					createdAt: identicalTs,
				});
				await tx.insert(familyGroups).values({
					id: familyId,
					organizationId: ORG_A,
					groupName: `Семья A-${i}`,
					createdAt: identicalTs,
					// Exercise COALESCE(updated_at, created_at) fallback on nullable updated_at
					updatedAt: i === 2 ? null : identicalTs,
				});
				await tx.insert(dmsGuaranteeLetters).values({
					id: dmsId,
					organizationId: ORG_A,
					patientId: orgAPatientId,
					patientFullName: "Пагинаторов Иван",
					policyNumber: `POL-A-${i}`,
					insurerName: "СОГАЗ",
					letterNumber: `GP-A-${i}`,
					issueDate: "2026-12-01",
					validFrom: "2026-12-01",
					validUntil: "2027-12-01",
					createdAt: identicalTs,
					updatedAt: identicalTs,
				});
			}
		});

		// Seed foreign tenant ORG_B to verify 0 cross-tenant leaks across every entity
		const foreignIds = new Set<string>();
		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_B, name: "Foreign Tenant Org B" });
			await tx.insert(clinics).values({
				id: orgBClinicId,
				organizationId: ORG_B,
				name: "Чужой филиал Б",
			});
			await tx.insert(patients).values({
				id: orgBPatientId,
				organizationId: ORG_B,
				fullName: "Секретный Чужой",
				status: "active",
				createdAt: identicalTs,
				updatedAt: identicalTs,
			});

			for (let i = 0; i < 2; i++) {
				const catalogId = fixtureUuid(NS, 2000 + i);
				const planId = fixtureUuid(NS, 2100 + i);
				const itemId = fixtureUuid(NS, 2200 + i);
				const taskId = fixtureUuid(NS, 2300 + i);
				const chairId = fixtureUuid(NS, 2400 + i);
				const userId = fixtureUuid(NS, 2500 + i);
				const familyId = fixtureUuid(NS, 2600 + i);
				const dmsId = fixtureUuid(NS, 2700 + i);

				for (const fid of [catalogId, planId, itemId, taskId, chairId, userId, familyId, dmsId]) {
					foreignIds.add(fid);
				}

				await tx.insert(serviceCatalogItems).values({
					id: catalogId,
					organizationId: ORG_B,
					code: `SRV-B-${i}`,
					title: `Чужая услуга B-${i}`,
					priceKopecks: 999_000n,
					basePriceKopecks: 999_000n,
				});
				await tx.insert(treatmentPlans).values({
					id: planId,
					organizationId: ORG_B,
					patientId: orgBPatientId,
					name: `Чужой план B-${i}`,
					createdAt: identicalTs,
					updatedAt: identicalTs,
				});
				await tx.insert(treatmentItems).values({
					id: itemId,
					organizationId: ORG_B,
					patientId: orgBPatientId,
					treatmentPlanId: planId,
					serviceId: catalogId,
					title: `Чужая позиция B-${i}`,
					priceKopecks: 999_000n,
					unitPriceKopecks: 999_000n,
				});
				await tx.execute(sql`
					INSERT INTO clinical_tasks (id, organization_id, patient_id, treatment_plan_id, task_type, status, title, created_at)
					VALUES (${taskId}::uuid, ${ORG_B}::uuid, ${orgBPatientId}::uuid, ${planId}::uuid, 'recall', 'pending', ${`Чужая задача B-${i}`}, ${identicalTs})
				`);
				await tx.insert(chairs).values({
					id: chairId,
					organizationId: ORG_B,
					clinicId: orgBClinicId,
					name: `Чужое кресло B-${i}`,
				});
				await tx.insert(users).values({
					id: userId,
					organizationId: ORG_B,
					fullName: `Чужой доктор B-${i}`,
					role: "doctor",
					createdAt: identicalTs,
				});
				await tx.insert(familyGroups).values({
					id: familyId,
					organizationId: ORG_B,
					groupName: `Чужая семья B-${i}`,
					createdAt: identicalTs,
					updatedAt: identicalTs,
				});
				await tx.insert(dmsGuaranteeLetters).values({
					id: dmsId,
					organizationId: ORG_B,
					patientId: orgBPatientId,
					patientFullName: "Секретный Чужой",
					policyNumber: `POL-B-${i}`,
					insurerName: "Ингосстрах",
					letterNumber: `GP-B-${i}`,
					issueDate: "2026-12-01",
					validFrom: "2026-12-01",
					validUntil: "2027-12-01",
					createdAt: identicalTs,
					updatedAt: identicalTs,
				});
			}
		});

		const collected = {
			catalog: [] as string[],
			plans: [] as string[],
			items: [] as string[],
			tasks: [] as string[],
			chairs: [] as string[],
			users: [] as string[],
			families: [] as string[],
			dms: [] as string[],
		};

		let cursor: string | undefined;
		let pages = 0;
		const maxPages = 10;

		while (pages < maxPages) {
			pages += 1;
			const res = await SyncStreamTransport.pullChanges(ORG_A, undefined, {
				limit,
				...(cursor ? { cursor } : {}),
			});

			collected.catalog.push(...extractIds(res.serviceCatalogItems));
			collected.plans.push(...extractIds(res.treatmentPlans));
			collected.items.push(...extractIds(res.treatmentItems));
			collected.tasks.push(...extractIds(res.clinicalTasks));
			collected.chairs.push(...extractIds(res.chairs));
			collected.users.push(...extractIds(res.users));
			collected.families.push(...extractIds(res.familyGroups));
			collected.dms.push(...extractIds(res.dmsGuaranteeLetters));

			if (pages < 3) {
				assert.equal(res.hasMore, true, `Page ${pages} must report hasMore=true`);
				assert.ok(res.nextCursor?.startsWith("keyset:v1:"), `Page ${pages} must return keyset:v1 cursor`);
				cursor = res.nextCursor ?? undefined;
			} else {
				assert.equal(res.hasMore, false, "Final page 3 must report hasMore=false");
				assert.equal(res.nextCursor, null, "Final page 3 must return nextCursor=null");
				break;
			}
		}

		assert.equal(pages, 3, "5 rows at limit=2 must complete in exactly 3 pages");

		const verifyAll = (label: string, got: string[], expected: string[]) => {
			assert.equal(got.length, expected.length, `${label}: total row count must equal ${expected.length} (no duplicates)`);
			assert.equal(new Set(got).size, expected.length, `${label}: all pulled IDs must be unique`);
			for (const id of expected) {
				assert.ok(got.includes(id), `${label}: missing expected row ${id}`);
			}
			for (const id of got) {
				assert.equal(foreignIds.has(id), false, `${label}: cross-tenant leak detected (${id})`);
			}
		};

		verifyAll("serviceCatalogItems", collected.catalog, expectedCatalogIds);
		verifyAll("treatmentPlans", collected.plans, expectedPlanIds);
		verifyAll("treatmentItems", collected.items, expectedItemIds);
		verifyAll("clinicalTasks", collected.tasks, expectedTaskIds);
		verifyAll("chairs", collected.chairs, expectedChairIds);
		verifyAll("users", collected.users, expectedUserIds);
		verifyAll("familyGroups", collected.families, expectedFamilyIds);
		verifyAll("dmsGuaranteeLetters", collected.dms, expectedDmsIds);
	});

	it("does not re-emit exhausted ID-only entities on subsequent pages and handles legacy/malformed cursors safely", async () => {
		const clinicId = fixtureUuid(NS, 300);
		const patientId = fixtureUuid(NS, 301);
		const planId = fixtureUuid(NS, 302);
		const singleChairId = fixtureUuid(NS, 303);
		const singleCatalogId = fixtureUuid(NS, 304);
		const itemIds = [0, 1, 2, 3, 4].map((i) => fixtureUuid(NS, 310 + i));

		await withFixtureTenant(ORG_C, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_C, name: "Uneven Pagination Org C" });
			await tx.insert(clinics).values({ id: clinicId, organizationId: ORG_C, name: "Филиал C" });
			await tx.insert(patients).values({
				id: patientId,
				organizationId: ORG_C,
				fullName: "Неравномернов Пётр",
				status: "active",
			});
			await tx.insert(chairs).values({
				id: singleChairId,
				organizationId: ORG_C,
				clinicId,
				name: "Единственное кресло",
			});
			await tx.insert(serviceCatalogItems).values({
				id: singleCatalogId,
				organizationId: ORG_C,
				code: "SINGLE-1",
				title: "Единственная услуга",
				priceKopecks: 50_000n,
				basePriceKopecks: 50_000n,
			});
			await tx.insert(treatmentPlans).values({
				id: planId,
				organizationId: ORG_C,
				patientId,
				name: "Единственный план",
			});
			for (let i = 0; i < itemIds.length; i++) {
				const itemId = itemIds[i];
				if (!itemId) continue;
				await tx.insert(treatmentItems).values({
					id: itemId,
					organizationId: ORG_C,
					patientId,
					treatmentPlanId: planId,
					serviceId: singleCatalogId,
					title: `Этап ${i}`,
					priceKopecks: 50_000n,
					unitPriceKopecks: 50_000n,
				});
			}
		});

		const p1 = await SyncStreamTransport.pullChanges(ORG_C, undefined, { limit: 2 });
		assert.equal(p1.hasMore, true);
		assert.ok(p1.nextCursor);
		assert.deepEqual(extractIds(p1.chairs), [singleChairId]);
		assert.deepEqual(extractIds(p1.serviceCatalogItems), [singleCatalogId]);
		assert.equal(extractIds(p1.treatmentItems).length, 2);

		const p2 = await SyncStreamTransport.pullChanges(ORG_C, undefined, {
			limit: 2,
			cursor: p1.nextCursor,
		});
		assert.equal(p2.hasMore, true);
		assert.ok(p2.nextCursor);
		assert.equal(extractIds(p2.chairs).length, 0, "Page 2 must NOT re-emit already delivered chair");
		assert.equal(extractIds(p2.serviceCatalogItems).length, 0, "Page 2 must NOT re-emit already delivered catalog item");
		assert.equal(extractIds(p2.treatmentItems).length, 2);

		const p3 = await SyncStreamTransport.pullChanges(ORG_C, undefined, {
			limit: 2,
			cursor: p2.nextCursor,
		});
		assert.equal(p3.hasMore, false);
		assert.equal(p3.nextCursor, null);
		assert.equal(extractIds(p3.chairs).length, 0, "Page 3 must preserve exhausted chair cursor");
		assert.equal(extractIds(p3.serviceCatalogItems).length, 0, "Page 3 must preserve exhausted catalog cursor");
		assert.equal(extractIds(p3.treatmentItems).length, 1);

		const allPulledItemIds = [
			...extractIds(p1.treatmentItems),
			...extractIds(p2.treatmentItems),
			...extractIds(p3.treatmentItems),
		];
		assert.equal(new Set(allPulledItemIds).size, 5);

		// Backward compatibility: legacy keyset:v1 cursor without the 8 new keys still decodes & pulls cleanly
		const legacyEncoded = encodeSyncPullCursor({
			sinceIso: new Date(0).toISOString(),
			patients: { ts: new Date(0).toISOString(), id: patientId },
		});
		const legacyDecoded = decodeSyncPullCursor(legacyEncoded);
		assert.equal(legacyDecoded?.treatmentItems, undefined);
		const legacyPull = await SyncStreamTransport.pullChanges(ORG_C, undefined, {
			limit: 10,
			cursor: legacyEncoded,
		});
		assert.equal(extractIds(legacyPull.treatmentItems).length, 5);

		// Malformed non-UUID cursor ID must never trigger PG 22P02 error
		const poisonedCursor = encodeSyncPullCursor({
			sinceIso: new Date(0).toISOString(),
			treatmentItems: { id: "not-a-uuid'; DROP TABLE patients;--" },
			treatmentPlans: { ts: "2026-12-01T00:00:00.000Z", id: "bad-uuid" },
		});
		const safeRes = await SyncStreamTransport.pullChanges(ORG_C, undefined, {
			limit: 10,
			cursor: poisonedCursor,
		});
		assert.equal(extractIds(safeRes.treatmentItems).length, 5);
	});
});
