/**
 * pricelistBatchImport23505Pg18.test.ts — Real PG18 regression tests for
 * `service_catalog_items_org_active_code_uniq` (DDL 0357) across batch-import,
 * scan-and-import commit, and single CRUD routes.
 */

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { organizations, serviceCatalogItems, users } from "../../db/schema.js";
import { registerPricelistRoutes } from "../../routes/pricelist.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "pricelistBatchImport23505Pg18";
const ORG_ID = fixtureUuid(NS, 1);
const OWNER_ID = fixtureUuid(NS, 11);
const SESSION_ID = fixtureUuid(NS, 21);

function authHeaders(token: string, withIdemp = true): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		...(withIdemp ? { "idempotency-key": generateUuidV7() } : {}),
	};
}

describe("Pricelist batch-import & scan-and-import PG18 partial UNIQUE (23505) protection", () => {
	let app: FastifyInstance;
	let ownerToken = "";

	before(async () => {
		process.env.DENTAL_STATE_PERSISTENCE = "on";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		app = await createIdempotentTenantTestApp();
		await registerPricelistRoutes(app);
		await app.ready();

		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Pricelist 23505 Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: OWNER_ID,
				organizationId: ORG_ID,
				email: "owner@pl23505.local",
				fullName: "Владелец Прайса",
				role: "owner",
				isActive: true,
			});
		});

		const session = await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: OWNER_ID, fullName: "Владелец Прайса", role: "owner" },
			sessionId: SESSION_ID,
		});
		ownerToken = session.staffToken;
	});

	beforeEach(async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.delete(serviceCatalogItems)
				.where(eq(serviceCatalogItems.organizationId, ORG_ID));
		});
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("1. Existing active code: update_existing updates in place, skip_duplicates skips, create_new returns 409 and rolls back entire batch", async () => {
		const [existing] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.insert(serviceCatalogItems)
				.values({
					organizationId: ORG_ID,
					code: "TH-01",
					title: "Пломба исходная",
					category: "therapy",
					specialty: "therapist",
					priceKopecks: 300_000n,
					basePriceKopecks: 300_000n,
					durationMinutes: 45,
					isActive: true,
				})
				.returning(),
		);
		assert.ok(existing);

		// create_new with brand-new item + colliding normalized code must return 409 and leave NO half-written item
		const createConflictRes = await app.inject({
			method: "POST",
			url: "/api/pricelist/batch-import",
			headers: authHeaders(ownerToken),
			payload: {
				collisionStrategy: "create_new",
				items: [
					{ code: "NEW-OK-1", title: "Новая услуга 1", category: "therapy", specialty: "therapist", priceRub: 1200 },
					{ code: "  th-01  ", title: "Дубликат TH-01", category: "therapy", specialty: "therapist", priceRub: 9900 },
				],
			},
		});
		assert.equal(createConflictRes.statusCode, 409, createConflictRes.body);
		assert.equal(createConflictRes.json().error, "PricelistDuplicateCodeConflict");

		const afterRollback = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(serviceCatalogItems)
				.where(eq(serviceCatalogItems.organizationId, ORG_ID)),
		);
		assert.equal(afterRollback.length, 1, "Half-written NEW-OK-1 must be rolled back atomically");
		assert.equal(afterRollback[0]?.basePriceKopecks, 300_000n);

		// skip_duplicates skips colliding active code (case/whitespace normalized) and creates new item
		const skipRes = await app.inject({
			method: "POST",
			url: "/api/pricelist/batch-import",
			headers: authHeaders(ownerToken),
			payload: {
				collisionStrategy: "skip_duplicates",
				items: [
					{ code: "  th-01 ", title: "Не должно перетереть", category: "therapy", specialty: "therapist", priceRub: 9900 },
					{ code: "NEW-OK-2", title: "Новая услуга 2", category: "therapy", specialty: "therapist", priceRub: 1500 },
				],
			},
		});
		assert.equal(skipRes.statusCode, 200, skipRes.body);
		assert.equal(skipRes.json().createdCount, 1);
		assert.equal(skipRes.json().skippedCount, 1);

		// update_existing matches active row by normalized code even without matchedExistingServiceId
		const updateRes = await app.inject({
			method: "POST",
			url: "/api/pricelist/batch-import",
			headers: authHeaders(ownerToken),
			payload: {
				collisionStrategy: "update_existing",
				items: [
					{ code: "th-01", title: "Пломба обновлённая", category: "therapy", specialty: "therapist", priceRub: 4200 },
				],
			},
		});
		assert.equal(updateRes.statusCode, 200, updateRes.body);
		assert.equal(updateRes.json().updatedCount, 1);
		assert.equal(updateRes.json().createdCount, 0);

		const [updated] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(serviceCatalogItems)
				.where(and(eq(serviceCatalogItems.organizationId, ORG_ID), eq(serviceCatalogItems.id, existing.id)))
				.limit(1),
		);
		assert.equal(updated?.title, "Пломба обновлённая");
		assert.equal(updated?.basePriceKopecks, 420_000n);
	});

	test("2. Duplicate codes inside the same batch are handled cleanly across all 3 strategies", async () => {
		const dupPayload = [
			{ code: "DUP-1", title: "Версия 1", category: "therapy", specialty: "therapist", priceRub: 1000 },
			{ code: "  dup-1 ", title: "Версия 2", category: "therapy", specialty: "therapist", priceRub: 2000 },
		];

		// create_new rejects in-batch duplicate atomically with 409
		const createRes = await app.inject({
			method: "POST",
			url: "/api/pricelist/batch-import",
			headers: authHeaders(ownerToken),
			payload: { collisionStrategy: "create_new", items: dupPayload },
		});
		assert.equal(createRes.statusCode, 409, createRes.body);
		const afterCreate = await withFixtureTenant(ORG_ID, (tx) =>
			tx.select().from(serviceCatalogItems).where(eq(serviceCatalogItems.organizationId, ORG_ID)),
		);
		assert.equal(afterCreate.length, 0);

		// update_existing inserts first, updates with second
		const updRes = await app.inject({
			method: "POST",
			url: "/api/pricelist/batch-import",
			headers: authHeaders(ownerToken),
			payload: { collisionStrategy: "update_existing", items: dupPayload },
		});
		assert.equal(updRes.statusCode, 200, updRes.body);
		assert.equal(updRes.json().createdCount, 1);
		assert.equal(updRes.json().updatedCount, 1);

		const afterUpd = await withFixtureTenant(ORG_ID, (tx) =>
			tx.select().from(serviceCatalogItems).where(eq(serviceCatalogItems.organizationId, ORG_ID)),
		);
		assert.equal(afterUpd.length, 1);
		assert.equal(afterUpd[0]?.title, "Версия 2");
		assert.equal(afterUpd[0]?.basePriceKopecks, 200_000n);

		// skip_duplicates inserts first, skips second
		const skipPayload = [
			{ code: "SKIP-1", title: "Первая", category: "therapy", specialty: "therapist", priceRub: 1100 },
			{ code: "skip-1", title: "Вторая", category: "therapy", specialty: "therapist", priceRub: 2200 },
		];
		const skipRes = await app.inject({
			method: "POST",
			url: "/api/pricelist/batch-import",
			headers: authHeaders(ownerToken),
			payload: { collisionStrategy: "skip_duplicates", items: skipPayload },
		});
		assert.equal(skipRes.statusCode, 200, skipRes.body);
		assert.equal(skipRes.json().createdCount, 1);
		assert.equal(skipRes.json().skippedCount, 1);

		const [keptSkip] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(serviceCatalogItems)
				.where(and(eq(serviceCatalogItems.organizationId, ORG_ID), eq(serviceCatalogItems.code, "SKIP-1")))
				.limit(1),
		);
		assert.equal(keptSkip?.title, "Первая");
		assert.equal(keptSkip?.basePriceKopecks, 110_000n);
	});

	test("3. Inactive archived row with same code does NOT block creating a new active row, and codeless items do not collide", async () => {
		const [archived] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.insert(serviceCatalogItems)
				.values({
					organizationId: ORG_ID,
					code: "ARCH-01",
					title: "Архивная услуга",
					category: "surgery",
					specialty: "surgeon",
					priceKopecks: 500_000n,
					basePriceKopecks: 500_000n,
					durationMinutes: 60,
					isActive: false,
				})
				.returning(),
		);
		assert.ok(archived);

		const res = await app.inject({
			method: "POST",
			url: "/api/pricelist/batch-import",
			headers: authHeaders(ownerToken),
			payload: {
				collisionStrategy: "create_new",
				items: [
					{ code: "arch-01", title: "Активная замена", category: "surgery", specialty: "surgeon", priceRub: 6500 },
					{ title: "Терапия без кода 1", category: "therapy", specialty: "therapist", priceRub: 1800 },
					{ title: "Терапия без кода 2", category: "therapy", specialty: "therapist", priceRub: 2900 },
				],
			},
		});
		assert.equal(res.statusCode, 200, res.body);
		assert.equal(res.json().createdCount, 3);

		const allRows = await withFixtureTenant(ORG_ID, (tx) =>
			tx.select().from(serviceCatalogItems).where(eq(serviceCatalogItems.organizationId, ORG_ID)),
		);
		assert.equal(allRows.length, 4);
		assert.equal(allRows.find((r) => r.id === archived.id)?.isActive, false);
		const activeReplacement = allRows.find((r) => r.id !== archived.id && r.code.toUpperCase() === "ARCH-01");
		assert.equal(activeReplacement?.isActive, true);
		const codeless = allRows.filter((r) => r.code === "");
		assert.equal(codeless.length, 2, "Codeless items must stay blank instead of colliding on fake A16.07.002");
	});

	test("4. Cross-row rename collision & scan-and-import create_new & single POST /api/pricelist all return 409 (zero 500)", async () => {
		const inserted = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.insert(serviceCatalogItems)
				.values([
					{
						organizationId: ORG_ID,
						code: "CODE-A",
						title: "Услуга A",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 100_000n,
						basePriceKopecks: 100_000n,
						durationMinutes: 30,
						isActive: true,
					},
					{
						organizationId: ORG_ID,
						code: "CODE-B",
						title: "Услуга B",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 200_000n,
						basePriceKopecks: 200_000n,
						durationMinutes: 30,
						isActive: true,
					},
				])
				.returning(),
		);
		const rowA = inserted.find((r) => r.code === "CODE-A");
		assert.ok(rowA);

		// Rename row A to CODE-B (owned by row B) -> 409 via SAVEPOINT 23505 handling
		const renameRes = await app.inject({
			method: "POST",
			url: "/api/pricelist/batch-import",
			headers: authHeaders(ownerToken),
			payload: {
				collisionStrategy: "update_existing",
				items: [
					{
						code: "CODE-B",
						title: "Конфликт переименования",
						category: "therapy",
						specialty: "therapist",
						priceRub: 3000,
						matchedExistingServiceId: rowA.id,
					},
				],
			},
		});
		assert.equal(renameRes.statusCode, 409, renameRes.body);
		assert.equal(renameRes.json().error, "PricelistDuplicateCodeConflict");

		// scan-and-import commit with create_new collision -> 409
		const scanRes = await app.inject({
			method: "POST",
			url: "/api/pricelist/scan-and-import",
			headers: authHeaders(ownerToken),
			payload: {
				commit: true,
				collisionStrategy: "create_new",
				approvedItems: [
					{
						cleanedTitle: "Скан дубликат",
						code: "code-a",
						category: "therapy",
						specialty: "therapist",
						priceRub: 1500,
						durationMinutes: 30,
						isApproved: true,
					},
				],
			},
		});
		assert.equal(scanRes.statusCode, 409, scanRes.body);
		assert.equal(scanRes.json().error, "PricelistDuplicateCodeConflict");

		// Single POST /api/pricelist duplicate active code -> 409 duplicate_service_code
		const singleRes = await app.inject({
			method: "POST",
			url: "/api/pricelist",
			headers: authHeaders(ownerToken),
			payload: {
				code: " code-a ",
				title: "Одиночный дубликат",
				category: "therapy",
				specialty: "therapist",
				basePriceRub: 1500,
				durationMinutes: 30,
				taxDeductible: true,
				active: true,
			},
		});
		assert.equal(singleRes.statusCode, 409, singleRes.body);
		assert.equal(singleRes.json().reason, "duplicate_service_code", singleRes.body);
	});
});
