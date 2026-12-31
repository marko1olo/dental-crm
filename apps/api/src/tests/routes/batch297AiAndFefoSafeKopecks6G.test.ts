import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { runBuiltinSkillScript } from "../../ai/c1c4/skillScriptRunner.js";
import { routeTier0DeterministicWithDb } from "../../ai/c1c4/tier0DeterministicRouter.js";
import { handleCreateInvoiceDraft } from "../../ai/dentalTools/databaseModules/createInvoiceDraftTool.js";
import { importPricelistRows } from "../../ai/dentalTools/databaseModules/importDataHelpers.js";
import { handleManageInventoryLab } from "../../ai/dentalTools/databaseModules/manageInventoryLabTool.js";
import { handleManageTreatmentPlans } from "../../ai/dentalTools/databaseModules/manageTreatmentPlansTool.js";
import { handleSearchServices } from "../../ai/dentalTools/databaseModules/servicePriceListTool.js";
import { handleTreatmentRecord } from "../../ai/dentalTools/databaseModules/treatmentRecordTool.js";
import {
	handleAtolCall,
	handleShtrihCall,
} from "../../ai/dentalTools/desktopModules/mcpFiscalHandlers.js";
import type { DentalToolContext } from "../../ai/dentalTools/types.js";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { endPool } from "../../db/client.js";
import {
	clinics,
	inventoryItems,
	labOrders,
	organizations,
	patients,
	payments,
	serviceCatalogItems,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { receiveBatch } from "../../services/inventory/fefoModules/batchReceiving.js";
import { resolveDeficitAndOverdraft } from "../../services/inventory/fefoModules/fefoDeficitResolver.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = "batch297AiAndFefoSafeKopecks6G";
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const OVERFLOW_POS = MAX_SAFE + 1n;
const OVERFLOW_NEG = -MAX_SAFE - 1n;

const ORG_OK = fixtureUuid(NS, 1);
const ORG_OVF = fixtureUuid(NS, 2);
const ORG_SUM_OVF = fixtureUuid(NS, 3);

const CLINIC_OK = fixtureUuid(NS, 11);
const CLINIC_OVF = fixtureUuid(NS, 12);

const USER_OK = fixtureUuid(NS, 21);
const USER_OVF = fixtureUuid(NS, 22);

const PAT_OK = fixtureUuid(NS, 31);
const PAT_OVF = fixtureUuid(NS, 32);

const INV_OK = fixtureUuid(NS, 41);
const INV_OVF = fixtureUuid(NS, 42);

const SVC_OK = fixtureUuid(NS, 51);
const SVC_OVF = fixtureUuid(NS, 52);
const SVC_BUNDLE_OK = fixtureUuid(NS, 53);
const SVC_BUNDLE_OVF = fixtureUuid(NS, 54);
const SVC_BASE_OVF = fixtureUuid(NS, 55);
const SVC_BND_SUM_1 = fixtureUuid(NS, 56);
const SVC_BND_SUM_2 = fixtureUuid(NS, 57);
const SVC_PRICE_OVF = fixtureUuid(NS, 58);

const PAY_OK = fixtureUuid(NS, 61);
const PAY_OVF = fixtureUuid(NS, 62);

const LAB_OK = fixtureUuid(NS, 71);
const LAB_OVF = fixtureUuid(NS, 72);

const PLAN_OK = fixtureUuid(NS, 81);

function makeCtx(
	orgId: string,
	userId: string,
	patientId: string,
	tx?: DentalToolContext["db"],
): DentalToolContext {
	return {
		organizationId: orgId,
		userId,
		doctorId: userId,
		patientId,
		userRole: "owner",
		runtimeMode: "desktop_native",
		clinicMode: "small_clinic",
		...(tx ? { db: tx } : {}),
	};
}

describe("Batch297: AI tools & FEFO requireSafeKopecksNumber fail-closed (PG18 + FORCE RLS)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEMO_MODE: process.env.DENTE_DEMO_MODE,
		KKT_MODEL: process.env.KKT_MODEL,
	};

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEMO_MODE = "0";
		process.env.KKT_MODEL = "emulator";

		await purgeFixtureOrganizations([ORG_OK, ORG_OVF, ORG_SUM_OVF]);

		for (const [orgId, clinicId, userId, patId, invId, invCost, svcId, svcPrice, bundleSvcId, bundlePrice, payId, payAmount, labId, labCost, label] of [
			[
				ORG_OK,
				CLINIC_OK,
				USER_OK,
				PAT_OK,
				INV_OK,
				45_050n,
				SVC_OK,
				5_500_000n,
				SVC_BUNDLE_OK,
				150_000n,
				PAY_OK,
				250_050n,
				LAB_OK,
				350_000n,
				"ОК",
			],
			[
				ORG_OVF,
				CLINIC_OVF,
				USER_OVF,
				PAT_OVF,
				INV_OVF,
				OVERFLOW_POS,
				SVC_OVF,
				OVERFLOW_POS,
				SVC_BUNDLE_OVF,
				OVERFLOW_POS,
				PAY_OVF,
				OVERFLOW_POS,
				LAB_OVF,
				OVERFLOW_POS,
				"Переполнение",
			],
		] as const) {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: `Клиника Б297 ${label}`,
					clinicMode: "small_clinic",
				});
				await tx.insert(clinics).values({
					id: clinicId,
					organizationId: orgId,
					name: `Филиал Б297 ${label}`,
					timezone: "Europe/Moscow",
				});
				await tx.insert(users).values({
					id: userId,
					organizationId: orgId,
					email: `${orgId.slice(0, 8)}@batch297.local`,
					passwordHash: "synthetic-hash-b297",
					fullName: `Врач Б297 ${label}`,
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				});
				await tx.insert(patients).values({
					id: patId,
					organizationId: orgId,
					fullName: `Пациент Б297 ${label}`,
					phone: "+79000000297",
				});
				await tx.insert(inventoryItems).values({
					id: invId,
					organizationId: orgId,
					name: `Композит Б297 ${label}`,
					unit: "шт",
					currentQty: "1.000",
					stockQuantity: "1.000",
					unitCostKopecks: invCost,
					pricePerUnitKopecks: invCost,
				});
				await tx.insert(serviceCatalogItems).values([
					{
						id: svcId,
						organizationId: orgId,
						code: `B297-IMP-${label === "ОК" ? "1" : "2"}`,
						order804nCode: "A16.07.054.099",
						title: `Имплантат Б297 ${label}`,
						category: "surgery",
						priceKopecks: svcPrice,
						basePriceKopecks: svcPrice,
						isActive: true,
					},
					{
						id: bundleSvcId,
						organizationId: orgId,
						code: `B297-BND-${label === "ОК" ? "1" : "2"}`,
						order804nCode: "B01.003.004.002",
						title: `Проводниковая анестезия Б297 ${label}`,
						category: "therapy",
						priceKopecks: bundlePrice,
						basePriceKopecks: bundlePrice,
						isActive: true,
					},
				]);
				await tx.insert(payments).values({
					id: payId,
					organizationId: orgId,
					clinicId,
					patientId: patId,
					amountKopecks: payAmount,
					method: "card",
					status: "paid",
					clientMutationId: `b297-pay-${label === "ОК" ? "ok" : "ovf"}`,
				});
				await tx.insert(labOrders).values({
					id: labId,
					organizationId: orgId,
					patientId: patId,
					doctorId: userId,
					laboratoryName: `Лаборатория Б297 ${label}`,
					orderNumber: `LAB-B297-${label === "ОК" ? "OK" : "OVF"}`,
					secureToken: `b297-tok-${orgId.slice(0, 12)}-${label === "ОК" ? "ok" : "ovf"}`,
					material: "Диоксид циркония",
					status: "received",
					labCostKopecks: labCost,
					priceKopecks: 100_000n,
					labComments: "Исходный комментарий",
				});
			});
		}

		await withFixtureTenant(ORG_OK, async (tx) => {
			await tx.insert(treatmentPlans).values({
				id: PLAN_OK,
				organizationId: ORG_OK,
				patientId: PAT_OK,
				doctorId: USER_OK,
				name: "План Б297",
				totalPriceKopecks: 0n,
			});
		});

		await withFixtureTenant(ORG_SUM_OVF, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SUM_OVF,
				name: "Клиника Б297 Сумма",
				clinicMode: "small_clinic",
			});
			await tx.insert(serviceCatalogItems).values([
				{
					id: SVC_BASE_OVF,
					organizationId: ORG_SUM_OVF,
					code: "B297-BASEOVF",
					order804nCode: "A16.07.054.098",
					title: "Услуга база Б297",
					category: "surgery",
					priceKopecks: 100_000n,
					basePriceKopecks: OVERFLOW_POS,
					isActive: true,
				},
				{
					id: SVC_PRICE_OVF,
					organizationId: ORG_SUM_OVF,
					code: "B297-PRICEOVF",
					order804nCode: "A16.07.054.097",
					title: "Услуга цена Б297",
					category: "surgery",
					priceKopecks: OVERFLOW_POS,
					basePriceKopecks: 0n,
					isActive: true,
				},
				{
					id: SVC_BND_SUM_1,
					organizationId: ORG_SUM_OVF,
					code: "B297-SUM-1",
					order804nCode: "B01.003.004.002",
					title: "Анестезия сумма 1 Б297",
					category: "therapy",
					priceKopecks: 5_000_000_000_000_000n,
					basePriceKopecks: 5_000_000_000_000_000n,
					isActive: true,
				},
				{
					id: SVC_BND_SUM_2,
					organizationId: ORG_SUM_OVF,
					code: "B297-SUM-2",
					order804nCode: "A16.07.054.001",
					title: "Имплант сумма 2 Б297",
					category: "surgery",
					priceKopecks: 5_000_000_000_000_000n,
					basePriceKopecks: 5_000_000_000_000_000n,
					isActive: true,
				},
			]);
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_OK, ORG_OVF, ORG_SUM_OVF]);
		const restore = (key: keyof typeof savedEnv) => {
			const val = savedEnv[key];
			if (val === undefined) Reflect.deleteProperty(process.env, key);
			else process.env[key] = val;
		};
		restore("NODE_ENV");
		restore("DENTE_DEMO_MODE");
		restore("KKT_MODEL");
		await endPool();
	});

	it("1. requireSafeKopecksNumber SSOT accepts safe values and throws RangeError on overflow/non-integer/NaN", () => {
		assert.equal(requireSafeKopecksNumber(null, "f"), 0);
		assert.equal(requireSafeKopecksNumber(undefined, "f"), 0);
		assert.equal(requireSafeKopecksNumber(0, "f"), 0);
		assert.equal(requireSafeKopecksNumber(123_456n, "f"), 123_456);
		assert.equal(requireSafeKopecksNumber(MAX_SAFE, "f"), Number.MAX_SAFE_INTEGER);
		assert.equal(requireSafeKopecksNumber(-MAX_SAFE, "f"), -Number.MAX_SAFE_INTEGER);

		for (const bad of [
			OVERFLOW_POS,
			OVERFLOW_NEG,
			Number.MAX_SAFE_INTEGER + 1,
			12.5,
			Number.NaN,
			Number.POSITIVE_INFINITY,
			Number.NEGATIVE_INFINITY,
		]) {
			assert.throws(() => requireSafeKopecksNumber(bad, "testField"), RangeError);
		}
	});

	it("2. FEFO batchReceiving & fefoDeficitResolver fail closed on overflow/non-integer/NaN under FORCE RLS", async () => {
		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_OK,
				selectTables: [
					"organizations",
					"clinics",
					"inventory_items",
					"stock_batches",
					"inventory_transactions",
				],
				insertTables: ["stock_batches", "inventory_transactions"],
				updateTables: ["inventory_items"],
				grantSyncLog: true,
			},
			async (tx) => {
				const batch = await receiveBatch(tx, {
					organizationId: ORG_OK,
					inventoryItemId: INV_OK,
					batchNumber: "B297-VALID-01",
					expirationDate: "2028-06-30",
					quantity: 5,
					purchasePricePerUnitKopecks: 123_450n,
					userId: USER_OK,
				});
				assert.equal(batch.purchasePricePerUnitKopecks, 123_450n);

				await assert.rejects(
					() =>
						receiveBatch(tx, {
							organizationId: ORG_OK,
							inventoryItemId: INV_OK,
							batchNumber: "B297-OVF-01",
							expirationDate: "2028-06-30",
							quantity: 1,
							purchasePricePerUnitKopecks: OVERFLOW_POS,
							userId: USER_OK,
						}),
					RangeError,
				);
				await assert.rejects(
					() =>
						receiveBatch(tx, {
							organizationId: ORG_OK,
							inventoryItemId: INV_OK,
							batchNumber: "B297-NAN-01",
							expirationDate: "2028-06-30",
							quantity: 1,
							purchasePricePerUnitKopecks: Number.NaN,
							userId: USER_OK,
						}),
					RangeError,
				);
				await assert.rejects(
					() =>
						receiveBatch(tx, {
							organizationId: ORG_OK,
							inventoryItemId: INV_OK,
							batchNumber: "B297-FLOAT-01",
							expirationDate: "2028-06-30",
							quantity: 1,
							purchasePricePerUnitKopecks: 12.5,
							userId: USER_OK,
						}),
					RangeError,
				);
				await assert.rejects(
					() =>
						receiveBatch(tx, {
							organizationId: ORG_OK,
							inventoryItemId: INV_OK,
							batchNumber: "B297-RUB-OVF-01",
							expirationDate: "2028-06-30",
							quantity: 1,
							purchasePricePerUnit: 1e16,
							userId: USER_OK,
						}),
					(err: unknown) =>
						err instanceof Error &&
						/safe integer|безопасного диапазона/i.test(err.message),
				);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_OVF,
				selectTables: [
					"organizations",
					"clinics",
					"inventory_items",
					"stock_batches",
					"inventory_transactions",
				],
				insertTables: ["stock_batches", "inventory_transactions"],
				updateTables: ["inventory_items"],
				grantSyncLog: true,
			},
			async (tx) => {
				await assert.rejects(
					() =>
						receiveBatch(tx, {
							organizationId: ORG_OVF,
							inventoryItemId: INV_OVF,
							batchNumber: "B297-DB-OVF-01",
							expirationDate: "2028-06-30",
							quantity: 1,
							userId: USER_OVF,
						}),
					RangeError,
				);
			},
		);

		const okDeficit = resolveDeficitAndOverdraft({
			inv: { id: INV_OK, name: "Композит", unit: "шт", unitCostKopecks: 45_050n },
			needed: 2,
			currentStock: 0,
			requiredQty: 2,
			allowOverdraft: true,
			organizationId: ORG_OK,
			transactionType: "procedure_writeoff",
		});
		assert.equal(okDeficit.isOverdraft, true);
		assert.equal(okDeficit.additionalTransactions[0]?.unitCostKopecks, 45_050n);

		for (const badCost of [OVERFLOW_POS, Number.MAX_SAFE_INTEGER + 2, 12.5, Number.NaN, Number.POSITIVE_INFINITY]) {
			assert.throws(
				() =>
					resolveDeficitAndOverdraft({
						inv: { id: INV_OK, name: "Композит", unit: "шт", unitCostKopecks: badCost },
						needed: 2,
						currentStock: 0,
						requiredQty: 2,
						allowOverdraft: true,
						organizationId: ORG_OK,
						transactionType: "procedure_writeoff",
					}),
				RangeError,
			);
		}
	});

	it("3. skillScriptRunner & tier0DeterministicRouter return exact kopecks and fail closed on BIGINT overflow", async () => {
		const okDigest = await runBuiltinSkillScript({
			organizationId: ORG_OK,
			userId: USER_OK,
			skillSlug: "monthly-revenue-digest",
			scriptPath: "scripts/monthly_digest.mjs",
			args: {},
		});
		assert.equal(okDigest.ok, true, okDigest.errorMessage);
		const okSummary = (okDigest.resultData as { summary?: { totalRevenueKopecks?: number; paymentsCount?: number } } | null)?.summary;
		assert.equal(okSummary?.paymentsCount, 1);
		assert.equal(okSummary?.totalRevenueKopecks, 250_050);

		const ovfDigest = await runBuiltinSkillScript({
			organizationId: ORG_OVF,
			userId: USER_OVF,
			skillSlug: "monthly-revenue-digest",
			scriptPath: "scripts/monthly_digest.mjs",
			args: {},
		});
		assert.equal(ovfDigest.ok, false);
		assert.equal(ovfDigest.errorCode, "ERR_HOST_RPC_FAILED");
		assert.match(ovfDigest.errorMessage ?? "", /out of safe integer range/i);

		const okTier0 = await routeTier0DeterministicWithDb({
			organizationId: ORG_OK,
			userRole: "owner",
			isSoloDoctor: false,
			prompt: "цена Имплантат Б297",
		});
		assert.equal(okTier0.matched, true);
		const okServices = okTier0.parsedPayload["services"] as Array<{ priceKopecks?: number }> | undefined;
		assert.equal(okServices?.[0]?.priceKopecks, 5_500_000);

		await assert.rejects(
			() =>
				routeTier0DeterministicWithDb({
					organizationId: ORG_OVF,
					userRole: "owner",
					isSoloDoctor: false,
					prompt: "цена Имплантат Б297",
				}),
			RangeError,
		);
	});

	it("4. servicePriceListTool, manageTreatmentPlansTool, and importDataHelpers enforce safe kopecks under FORCE RLS", async () => {
		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_OK,
				selectTables: ["organizations", "patients", "service_catalog_items", "treatment_plans", "treatment_plan_items_new"],
				insertTables: ["service_catalog_items", "treatment_plans", "treatment_plan_items_new"],
				updateTables: ["treatment_plans"],
				grantSyncLog: true,
			},
			async (tx) => {
				const ctx = makeCtx(ORG_OK, USER_OK, PAT_OK, tx);
				const searchRes = await handleSearchServices({ codeOrName: "Имплантат Б297", category: "all" }, ctx);
				assert.equal(searchRes.found, true);
				assert.equal(searchRes.results[0]?.priceKopecks, 5_500_000);
				assert.equal(searchRes.results[0]?.basePriceKopecks, 5_500_000);
				assert.equal(searchRes.results[0]?.priceRub, 55_000);

				const bundleRes = (await handleManageTreatmentPlans(
					{ action: "list_bundles", query: "implant" },
					ctx,
				)) as { bundles: Array<{ id: string; matchedTotalPriceKopecks: number }> };
				const implantBundle = bundleRes.bundles.find((b) => b.id === "implant_turnkey");
				assert.equal(implantBundle?.matchedTotalPriceKopecks, 150_000);

				const planRes = (await handleManageTreatmentPlans(
					{
						action: "create_plan",
						patientId: PAT_OK,
						name: "План Б297 проверка",
						planDiscountKopecks: 9_975,
						items: [
							{
								name: "Услуга 1",
								priceId: "custom",
								quantity: 2,
								unitPriceKopecks: 150_050,
								discountKopecks: 0,
								phase: 1,
							},
						],
						confirmed: true,
					},
					ctx,
				)) as { success: boolean; totalPriceKopecks: string; planId: string };
				assert.equal(planRes.success, true);
				assert.equal(planRes.totalPriceKopecks, "290125");
				const [savedPlan] = await tx
					.select({ totalPriceKopecks: treatmentPlans.totalPriceKopecks, totalPrice: treatmentPlans.totalPrice })
					.from(treatmentPlans)
					.where(eq(treatmentPlans.id, planRes.planId));
				assert.equal(savedPlan?.totalPriceKopecks, 290_125n);
				assert.equal(savedPlan?.totalPrice, "2901.25");

				const importOk = await importPricelistRows(
					tx,
					ORG_OK,
					[{ code: "B297-CSV-1", title: "Профгигиена Б297", price: "1500,50 ₽", category: "гигиена" }],
					false,
				);
				assert.equal(importOk.importedCount, 1);
				assert.equal(importOk.sampleImported[0]?.priceKopecks, 150_050);

				await assert.rejects(
					() =>
						importPricelistRows(
							tx,
							ORG_OK,
							[{ code: "B297-CSV-OVF", title: "Переполнение", price: "99999999999999.99" }],
							true,
						),
					(err: unknown) =>
						err instanceof Error &&
						/safe integer|безопасного диапазона/i.test(err.message),
				);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_OVF,
				selectTables: ["organizations", "service_catalog_items"],
			},
			async (tx) => {
				const ctx = makeCtx(ORG_OVF, USER_OVF, PAT_OVF, tx);
				await assert.rejects(
					() => handleSearchServices({ codeOrName: "Имплантат Б297", category: "all" }, ctx),
					RangeError,
				);
				await assert.rejects(
					() => handleManageTreatmentPlans({ action: "list_bundles", query: "implant" }, ctx),
					RangeError,
				);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_SUM_OVF,
				selectTables: ["organizations", "service_catalog_items"],
			},
			async (tx) => {
				const ctx = makeCtx(ORG_SUM_OVF, USER_OVF, PAT_OVF, tx);
				await assert.rejects(
					() => handleSearchServices({ codeOrName: "Услуга база Б297", category: "all" }, ctx),
					RangeError,
				);
				await assert.rejects(
					() => handleSearchServices({ codeOrName: "Услуга цена Б297", category: "all" }, ctx),
					RangeError,
				);
				await assert.rejects(
					() => handleManageTreatmentPlans({ action: "list_bundles", query: "implant" }, ctx),
					RangeError,
				);
			},
		);
	});

	it("5. createInvoiceDraftTool, treatmentRecordTool, and manageInventoryLabTool fail closed without DB corruption", async () => {
		const ctxOk = makeCtx(ORG_OK, USER_OK, PAT_OK);

		const previewInv = await handleCreateInvoiceDraft(
			{
				patientId: PAT_OK,
				items: [{ title: "Терапия", priceKopecks: 200_050, quantity: 2 }],
				discountKopecks: 0,
				discountRub: 100,
				confirmed: false,
			},
			ctxOk,
		);
		assert.equal(previewInv.status, "confirmation_required");
		assert.equal(previewInv.subtotalKopecks, 400_100);
		assert.equal(previewInv.discountKopecks, 10_000);
		assert.equal(previewInv.amountKopecks, 390_100);

		await assert.rejects(
			() =>
				handleCreateInvoiceDraft(
					{
						patientId: PAT_OK,
						items: [{ title: "Переполнение", priceKopecks: Number.MAX_SAFE_INTEGER + 1, lineKopecks: 100, quantity: 1 }],
						confirmed: false,
					},
					ctxOk,
				),
			RangeError,
		);
		await assert.rejects(
			() =>
				handleCreateInvoiceDraft(
					{
						patientId: PAT_OK,
						items: [
							{ title: "Половина 1", lineKopecks: 5_000_000_000_000_000, quantity: 1 },
							{ title: "Половина 2", lineKopecks: 5_000_000_000_000_000, quantity: 1 },
						],
						discountKopecks: 5_000_000_000_000_000,
						confirmed: false,
					},
					ctxOk,
				),
			RangeError,
		);
		await assert.rejects(
			() =>
				handleCreateInvoiceDraft(
					{
						patientId: PAT_OK,
						items: [{ title: "Плохая скидка", priceKopecks: 100_000, quantity: 1 }],
						discountKopecks: Number.NaN,
						discountRub: 50,
						confirmed: false,
					},
					ctxOk,
				),
			RangeError,
		);

		const okRec = await handleTreatmentRecord(
			{
				patientId: PAT_OK,
				title: "Пломба",
				priceKopecks: 300_025,
				quantity: 2,
				confirmed: false,
			},
			ctxOk,
		);
		assert.ok("unitPriceKopecks" in okRec);
		assert.equal(okRec.unitPriceKopecks, 300_025);
		assert.equal(okRec.totalPriceKopecks, 600_050);
		assert.equal(okRec.amountKopecks, 600_050);

		await assert.rejects(
			() =>
				handleTreatmentRecord(
					{
						patientId: PAT_OK,
						title: "Переполнение умножением",
						priceKopecks: 5_000_000_000_000_000,
						quantity: 2,
						confirmed: false,
					},
					ctxOk,
				),
			RangeError,
		);
		await assert.rejects(
			() =>
				handleTreatmentRecord(
					{
						patientId: PAT_OK,
						title: "Дробные копейки",
						priceKopecks: 12.5,
						quantity: 1,
						confirmed: false,
					},
					ctxOk,
				),
			RangeError,
		);

		// Fake comment-only payment on bare labOrderId must be rejected cleanly
		const labPaidRefused = (await handleManageInventoryLab(
			{ action: "pay_order", labOrderId: LAB_OK, note: "Безнал", confirmed: true },
			ctxOk,
		)) as { success: boolean; code?: string };
		assert.equal(labPaidRefused.success, false);
		assert.equal(labPaidRefused.code, "CONFLICT");

		const ctxOvf = makeCtx(ORG_OVF, USER_OVF, PAT_OVF);
		await assert.rejects(
			() =>
				handleManageInventoryLab(
					{ action: "pay_order", labOrderId: LAB_OVF, note: "Не должно записаться", confirmed: true },
					ctxOvf,
				),
			RangeError,
		);
		await assert.rejects(
			() =>
				handleManageInventoryLab(
					{
						action: "pay_order",
						labOrderId: LAB_OVF,
						amountKopecks: Number.MAX_SAFE_INTEGER + 1,
						note: "Явное переполнение",
						confirmed: true,
					},
					ctxOvf,
				),
			RangeError,
		);
		await withFixtureTenant(ORG_OVF, async (tx) => {
			const [untouched] = await tx
				.select({ labComments: labOrders.labComments })
				.from(labOrders)
				.where(and(eq(labOrders.organizationId, ORG_OVF), eq(labOrders.id, LAB_OVF)));
			assert.equal(untouched?.labComments, "Исходный комментарий");
		});
	});

	it("6. mcpFiscalHandlers rejects overflow/non-integer/NaN/bigint/bad-item kopecks before touching KKT driver", async () => {
		const ctx = makeCtx(ORG_OK, USER_OK, PAT_OK);
		let printCalls = 0;
		const deps = {
			resolveCashierFullNameFn: async () => "Кассирова Ольга Игоревна",
			printFiscalReceiptFn: async () => {
				printCalls += 1;
				return {
					success: true,
					status: "printed" as const,
					fnSerial: "0000000000000001",
					fiscalDocumentNumber: "2971",
					fiscalSign: "1234567890",
					ofdVerificationUrl: "https://check.ofd.test/2971",
					receiptIssuedAt: new Date().toISOString(),
				};
			},
		};

		const okAtol = await handleAtolCall(
			"print_receipt",
			{
				totalKopecks: 150_000,
				paymentType: "card",
				taxationSystem: "usn_income",
				vatRate: "vat_none",
				items: [{ name: "Осмотр", priceKopecks: 150_000, quantity: 1, amountKopecks: 150_000 }],
			},
			ctx,
			deps,
		);
		assert.equal(okAtol?.success, true);

		const okShtrih = await handleShtrihCall(
			"fiscal_sale",
			{ totalKopecks: 150_000, taxationSystem: "usn_income", vatRate: "vat_none" },
			ctx,
			deps,
		);
		assert.equal(okShtrih?.success, true);
		assert.equal(printCalls, 2);

		for (const badTotal of [
			OVERFLOW_POS,
			OVERFLOW_NEG,
			Number.MAX_SAFE_INTEGER + 1,
			123.45,
			Number.NaN,
			-1,
			"12.5",
			true,
		]) {
			const badAtol = await handleAtolCall(
				"print_receipt",
				{ totalKopecks: badTotal, paymentType: "card", taxationSystem: "usn_income", vatRate: "vat_none" },
				ctx,
				deps,
			);
			assert.equal(badAtol?.success, false, `ATOL must reject totalKopecks=${String(badTotal)}`);

			const badShtrih = await handleShtrihCall(
				"fiscal_sale",
				{ totalKopecks: badTotal, taxationSystem: "usn_income", vatRate: "vat_none" },
				ctx,
				deps,
			);
			assert.equal(badShtrih?.success, false, `Shtrih must reject totalKopecks=${String(badTotal)}`);
		}

		const undefShtrih = await handleShtrihCall(
			"fiscal_sale",
			{ taxationSystem: "usn_income", vatRate: "vat_none" },
			ctx,
			deps,
		);
		assert.equal(undefShtrih?.success, false);

		for (const badItem of [
			{ name: "Битая цена bigint", priceKopecks: OVERFLOW_POS, quantity: 1 },
			{ name: "Дробная цена", priceKopecks: 12.5, quantity: 1 },
			{ name: "Битая сумма", priceKopecks: 100, quantity: 1, amountKopecks: OVERFLOW_POS },
			{ name: "Битый рубль", priceRub: "abc", quantity: 1 },
			{ name: "Нулевое кол-во", priceKopecks: 100, quantity: 0 },
		]) {
			const badAtolItem = await handleAtolCall(
				"print_receipt",
				{
					totalKopecks: 100,
					paymentType: "card",
					taxationSystem: "usn_income",
					vatRate: "vat_none",
					items: [badItem],
				},
				ctx,
				deps,
			);
			assert.equal(badAtolItem?.success, false, `ATOL must reject item=${badItem.name}`);
		}

		assert.equal(printCalls, 2, "Invalid fiscal inputs must never call printFiscalReceiptFn");
	});
});
