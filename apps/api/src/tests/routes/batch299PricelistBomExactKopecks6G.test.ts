/**
 * batch299PricelistBomExactKopecks6G.test.ts — 6G PG18 + FORCE RLS + Fastify JSON tests
 * for lossless exact BigInt strings (costKopecks, totalMaterialsCostKopecks) and isSafeExactRub
 * across all 3 paths of pricelistBomQueries.ts (techCard read, material rules read, upsert write).
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import {
	getServiceBomFromDb,
	upsertServiceBomInDb,
} from "../../db/pricelistModules/pricelistBomQueries.js";
import * as schema from "../../db/schema.js";
import {
	handleGetServiceBom,
	handleUpdateServiceBom,
} from "../../routes/pricelist/handlersCatalogCrud.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `b299BomExactKop-${crypto.randomUUID().slice(0, 8)}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const USER_A = fixtureUuid(NS, 3);

const INV_HALF_1 = fixtureUuid(NS, 10);
const INV_HALF_2 = fixtureUuid(NS, 11);
const INV_MAX_SAFE = fixtureUuid(NS, 12);
const INV_ONE_KOP = fixtureUuid(NS, 13);
const INV_FRAC_SAFE = fixtureUuid(NS, 14);

const SVC_TECH_BIG = fixtureUuid(NS, 20);
const SVC_LINE_BIG = fixtureUuid(NS, 21);
const SVC_BOUNDARY = fixtureUuid(NS, 22);
const SVC_RULES_BIG = fixtureUuid(NS, 23);
const SVC_RULES_SAFE = fixtureUuid(NS, 24);

const RULE_BIG_1 = fixtureUuid(NS, 30);
const RULE_BIG_2 = fixtureUuid(NS, 31);
const RULE_SAFE = fixtureUuid(NS, 32);

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER); // 9_007_199_254_740_991n
const HALF_BIG_1 = 5_000_000_000_000_001n;
const HALF_BIG_2 = 5_000_000_000_000_002n;
const EXACT_BIG_SUM = 10_000_000_000_000_003n; // IEEE-754 silently turns this into ...004
const EXACT_SINGLE_LINE_TRIPLE = 15_000_000_000_000_003n; // odd > MAX_SAFE_INTEGER: IEEE-754 corrupts to ...004

describe(
	"Batch299 — pricelistBomQueries exact BigInt costKopecks & isSafeExactRub (PG18 + FORCE RLS + HTTP JSON)",
	{ concurrency: 1 },
	() => {
		let app: FastifyInstance;
		let staffHeaders: Record<string, string> = {};

		before(async () => {
			await purgeFixtureOrganizations([ORG_A, ORG_B]);

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx.insert(schema.organizations).values({
					id: ORG_B,
					name: "Batch299 Org B",
				});
			});

			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(schema.organizations).values({
					id: ORG_A,
					name: "Batch299 Org A",
				});
				await tx.insert(schema.users).values({
					id: USER_A,
					organizationId: ORG_A,
					fullName: "Владелец Batch299",
					role: "owner",
					isActive: true,
				});
				await tx.insert(schema.inventoryItems).values([
					{
						id: INV_HALF_1,
						organizationId: ORG_A,
						name: "Материал большой 1",
						category: "material",
						unit: "шт",
						pricePerUnit: "0.00",
						pricePerUnitKopecks: HALF_BIG_1,
						unitCostKopecks: 0n,
					},
					{
						id: INV_HALF_2,
						organizationId: ORG_A,
						name: "Материал большой 2",
						category: "material",
						unit: "шт",
						pricePerUnit: "0.00",
						pricePerUnitKopecks: HALF_BIG_2,
						unitCostKopecks: 0n,
					},
					{
						id: INV_MAX_SAFE,
						organizationId: ORG_A,
						name: "Материал MAX_SAFE",
						category: "material",
						unit: "шт",
						pricePerUnit: "0.00",
						pricePerUnitKopecks: MAX_SAFE,
						unitCostKopecks: 0n,
					},
					{
						id: INV_ONE_KOP,
						organizationId: ORG_A,
						name: "Материал 1 копейка",
						category: "material",
						unit: "шт",
						pricePerUnit: "0.00",
						pricePerUnitKopecks: 1n,
						unitCostKopecks: 0n,
					},
					{
						id: INV_FRAC_SAFE,
						organizationId: ORG_A,
						name: "Материал обычный",
						category: "material",
						unit: "шт",
						pricePerUnit: "0.00",
						pricePerUnitKopecks: 250000n,
						unitCostKopecks: 0n,
					},
				]);
				await tx.insert(schema.serviceCatalogItems).values([
					{
						id: SVC_TECH_BIG,
						organizationId: ORG_A,
						code: "B299-TECH-BIG",
						title: "Техкарта экстремальная сумма",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 100000n,
						basePriceKopecks: 100000n,
						durationMinutes: 30,
						isActive: true,
					},
					{
						id: SVC_LINE_BIG,
						organizationId: ORG_A,
						code: "B299-LINE-BIG",
						title: "Техкарта экстремальная строка",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 100000n,
						basePriceKopecks: 100000n,
						durationMinutes: 30,
						isActive: true,
					},
					{
						id: SVC_BOUNDARY,
						organizationId: ORG_A,
						code: "B299-BOUNDARY",
						title: "Техкарта граница MAX_SAFE",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 100000n,
						basePriceKopecks: 100000n,
						durationMinutes: 30,
						isActive: true,
					},
					{
						id: SVC_RULES_BIG,
						organizationId: ORG_A,
						code: "B299-RULES-BIG",
						title: "Правила экстремальная сумма",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 100000n,
						basePriceKopecks: 100000n,
						durationMinutes: 30,
						isActive: true,
					},
					{
						id: SVC_RULES_SAFE,
						organizationId: ORG_A,
						code: "B299-RULES-SAFE",
						title: "Правила безопасная сумма",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 100000n,
						basePriceKopecks: 100000n,
						durationMinutes: 30,
						isActive: true,
					},
				]);
				await tx.insert(schema.procedureMaterialRules).values([
					{
						id: RULE_BIG_1,
						organizationId: ORG_A,
						serviceId: SVC_RULES_BIG,
						inventoryItemId: INV_HALF_1,
						materialName: "Материал большой 1",
						requiredQty: "1.0000",
						quantityToDeduct: "1.0000",
						unit: "шт",
					},
					{
						id: RULE_BIG_2,
						organizationId: ORG_A,
						serviceId: SVC_RULES_BIG,
						inventoryItemId: INV_HALF_2,
						materialName: "Материал большой 2",
						requiredQty: "1.0000",
						quantityToDeduct: "1.0000",
						unit: "шт",
					},
					{
						id: RULE_SAFE,
						organizationId: ORG_A,
						serviceId: SVC_RULES_SAFE,
						inventoryItemId: INV_FRAC_SAFE,
						materialName: "Материал обычный",
						requiredQty: "0.5000",
						quantityToDeduct: "0.5000",
						unit: "шт",
					},
				]);
			});

			const session = await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: USER_A,
					fullName: "Владелец Batch299",
					role: "owner",
				},
			});
			staffHeaders = {
				"x-dente-staff-token": session.staffToken,
			};

			app = createTenantTestApp();
			defineTenantQuery(app, {
				method: "GET",
				path: "/api/pricelist/:serviceId/bom",
				permission: "pricelist.read",
				authOptions: { allowClinicTokenWithoutStaff: true },
				handler: ({ organizationId, tx, request, reply }) =>
					handleGetServiceBom(request, reply, organizationId, tx),
			});
			defineTenantMutation(app, {
				method: "PUT",
				path: "/api/pricelist/:serviceId/bom",
				permission: "pricelist.write",
				authOptions: { requireStaffToken: true },
				idempotency: "exempt_idempotent_put_or_delete",
				handler: ({ organizationId, tx, request, reply }) =>
					handleUpdateServiceBom(request, reply, organizationId, tx),
			});
			await app.ready();
		});

		after(async () => {
			invalidateStaffSessionCache(USER_A, ORG_A);
			if (app) await app.close();
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
		});

		it("1. upsert + get (techCard): preserves exact BigInt string beyond MAX_SAFE_INTEGER and marks isSafeExactRub=false", async () => {
			await withFixtureTenant(ORG_A, async (tx) => {
				const written = await upsertServiceBomInDb(
					ORG_A,
					SVC_TECH_BIG,
					{
						items: [
							{ inventoryItemId: INV_HALF_1, quantity: 1 },
							{ inventoryItemId: INV_HALF_2, quantity: 1 },
						],
					},
					tx,
				);
				assert.equal(written.totalMaterialsCostKopecks, EXACT_BIG_SUM.toString());
				assert.equal(written.totalMaterialsCostRub, null);
				assert.equal(written.isSafeExactRub, false);
				assert.equal(written.items[0]?.costKopecks, HALF_BIG_1.toString());
				assert.equal(written.items[0]?.isSafeExactRub, true);
				assert.equal(written.items[1]?.costKopecks, HALF_BIG_2.toString());
				assert.equal(written.items[1]?.isSafeExactRub, true);

				const [dbRow] = await tx
					.select({ materialsCostKopecks: schema.serviceCatalogItems.materialsCostKopecks })
					.from(schema.serviceCatalogItems)
					.where(eq(schema.serviceCatalogItems.id, SVC_TECH_BIG));
				assert.equal(dbRow?.materialsCostKopecks, EXACT_BIG_SUM);

				const readBack = await getServiceBomFromDb(ORG_A, SVC_TECH_BIG, tx);
				assert.ok(readBack);
				assert.equal(readBack.totalMaterialsCostKopecks, EXACT_BIG_SUM.toString());
				assert.equal(readBack.isSafeExactRub, false);
				assert.equal(readBack.items.length, 2);
				assert.equal(readBack.items[0]?.costKopecks, HALF_BIG_1.toString());
				assert.equal(readBack.items[1]?.costKopecks, HALF_BIG_2.toString());
			});
		});

		it("2. single line overflow and MAX_SAFE boundary (+0 vs +1 kopeck)", async () => {
			await withFixtureTenant(ORG_A, async (tx) => {
				const singleOverflow = await upsertServiceBomInDb(
					ORG_A,
					SVC_LINE_BIG,
					{ items: [{ inventoryItemId: INV_HALF_1, quantity: 3 }] },
					tx,
				);
				assert.equal(singleOverflow.items[0]?.costKopecks, EXACT_SINGLE_LINE_TRIPLE.toString());
				assert.equal(singleOverflow.items[0]?.costRub, undefined);
				assert.equal(singleOverflow.items[0]?.isSafeExactRub, false);
				assert.equal(singleOverflow.totalMaterialsCostKopecks, EXACT_SINGLE_LINE_TRIPLE.toString());
				assert.equal(singleOverflow.totalMaterialsCostRub, null);
				assert.equal(singleOverflow.isSafeExactRub, false);

				// Exactly MAX_SAFE_INTEGER -> isSafeExactRub === true
				const exactMax = await upsertServiceBomInDb(
					ORG_A,
					SVC_BOUNDARY,
					{ items: [{ inventoryItemId: INV_MAX_SAFE, quantity: 1 }] },
					tx,
				);
				assert.equal(exactMax.totalMaterialsCostKopecks, MAX_SAFE.toString());
				assert.equal(exactMax.totalMaterialsCostRub, Number.MAX_SAFE_INTEGER / 100);
				assert.equal(exactMax.isSafeExactRub, true);
				assert.equal(exactMax.items[0]?.isSafeExactRub, true);

				// MAX_SAFE_INTEGER + 1n -> isSafeExactRub === false
				const overByOne = await upsertServiceBomInDb(
					ORG_A,
					SVC_BOUNDARY,
					{
						items: [
							{ inventoryItemId: INV_MAX_SAFE, quantity: 1 },
							{ inventoryItemId: INV_ONE_KOP, quantity: 1 },
						],
					},
					tx,
				);
				assert.equal(overByOne.totalMaterialsCostKopecks, (MAX_SAFE + 1n).toString());
				assert.equal(overByOne.isSafeExactRub, false);
			});
		});

		it("3. procedureMaterialRules read path returns exact BigInt costKopecks and accurate isSafeExactRub", async () => {
			await withFixtureTenant(ORG_A, async (tx) => {
				const bigRules = await getServiceBomFromDb(ORG_A, SVC_RULES_BIG, tx);
				assert.ok(bigRules);
				assert.equal(bigRules.totalMaterialsCostKopecks, EXACT_BIG_SUM.toString());
				assert.equal(bigRules.isSafeExactRub, false);
				assert.equal(bigRules.items[0]?.costKopecks, HALF_BIG_1.toString());
				assert.equal(bigRules.items[1]?.costKopecks, HALF_BIG_2.toString());

				const safeRules = await getServiceBomFromDb(ORG_A, SVC_RULES_SAFE, tx);
				assert.ok(safeRules);
				assert.equal(safeRules.totalMaterialsCostKopecks, "125000");
				assert.equal(safeRules.totalMaterialsCostRub, 1250);
				assert.equal(safeRules.isSafeExactRub, true);
				assert.equal(safeRules.items[0]?.costKopecks, "125000");
				assert.equal(safeRules.items[0]?.isSafeExactRub, true);
			});
		});

		it("4. HTTP GET/PUT /api/pricelist/:serviceId/bom serializes exact strings without BigInt crash and enforces FORCE RLS", async () => {
			const putRes = await app.inject({
				method: "PUT",
				url: `/api/pricelist/${SVC_TECH_BIG}/bom`,
				headers: staffHeaders,
				payload: {
					items: [
						{ inventoryItemId: INV_HALF_1, quantity: 1 },
						{ inventoryItemId: INV_HALF_2, quantity: 1 },
					],
				},
			});
			assert.equal(putRes.statusCode, 200, putRes.body);
			const putJson = JSON.parse(putRes.body) as {
				success: boolean;
				bom: {
					totalMaterialsCostRub: number | null;
					totalMaterialsCostKopecks: string;
					isSafeExactRub: boolean;
					items: Array<{ costRub?: number; costKopecks?: string; isSafeExactRub?: boolean }>;
				};
			};
			assert.equal(putJson.success, true);
			assert.equal(putJson.bom.totalMaterialsCostRub, null);
			assert.equal(putJson.bom.totalMaterialsCostKopecks, "10000000000000003");
			assert.equal(putJson.bom.isSafeExactRub, false);
			assert.equal(putJson.bom.items[0]?.costKopecks, "5000000000000001");

			const getRes = await app.inject({
				method: "GET",
				url: `/api/pricelist/${SVC_TECH_BIG}/bom`,
				headers: staffHeaders,
			});
			assert.equal(getRes.statusCode, 200, getRes.body);
			const getJson = JSON.parse(getRes.body) as typeof putJson;
			assert.equal(getJson.bom.totalMaterialsCostRub, null);
			assert.equal(getJson.bom.totalMaterialsCostKopecks, "10000000000000003");
			assert.equal(getJson.bom.isSafeExactRub, false);

			// FORCE RLS cross-tenant isolation
			await withTxLocalRlsTesterRole(
				{
					tenantId: ORG_B,
					selectTables: [
						"service_catalog_items",
						"procedure_tech_cards",
						"procedure_tech_card_items",
						"procedure_material_rules",
						"inventory_items",
					],
				},
				async (tx) => {
					const cross = await getServiceBomFromDb(ORG_A, SVC_TECH_BIG, tx);
					assert.equal(cross, null);
				},
			);
		});
	},
);
