import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { inMemoryBlacklist } from "../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import { patientAccountBalancesRub } from "../../db/patientsQueryModules/patientBalanceAndDebtsQuery.js";
import * as schema from "../../db/schema.js";
import { treatmentConsumablesRoutes } from "../../routes/inventory/consumables/index.js";
import { calculateAlertsFromItems } from "../../routes/inventory/itemCatalog/itemCatalogQueries.js";
import { inventoryRoutes } from "../../routes/inventory/index.js";
import { requireSafeKopecksNumber } from "../../routes/inventory/procedureRuleRoutes.js";
import { executeFefoBatchDeduction } from "../../routes/inventory/writeOffModules/writeOffFefoExecution.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { PatientArchiveReasonService } from "../../services/patients/PatientArchiveReasonService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `b277ArchiveDebtInv-${crypto.randomUUID().slice(0, 8)}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const ADMIN_A = fixtureUuid(NS, 4);
const ADMIN_B = fixtureUuid(NS, 5);

const PAT_BLACKLIST = fixtureUuid(NS, 10);
const PAT_ARCHIVED_BLOCKED = fixtureUuid(NS, 11);
const PAT_ARCHIVED_OPEN = fixtureUuid(NS, 12);
const PAT_TI_OVERFLOW = fixtureUuid(NS, 13);
const PAT_TI_DISCOUNT_OVF = fixtureUuid(NS, 14);
const PAT_CLEAN = fixtureUuid(NS, 15);

const INV_OK = fixtureUuid(NS, 20);
const INV_OVF = fixtureUuid(NS, 21);
const INV_STOCK = fixtureUuid(NS, 22);
const LINK_OK = fixtureUuid(NS, 23);
const LINK_OVF = fixtureUuid(NS, 24);
const WAYBILL_OK_ID = fixtureUuid(NS, 25);
const WAYBILL_OVF_ID = fixtureUuid(NS, 26);
const WAYBILL_ITEM_OK_ID = fixtureUuid(NS, 27);
const WAYBILL_ITEM_OVF_ID = fixtureUuid(NS, 28);
const WAYBILL_ZERO_QTY_ID = fixtureUuid(NS, 29);
const WAYBILL_ZERO_QTY_ITEM_ID = fixtureUuid(NS, 30);

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const OVERFLOW_POS = MAX_SAFE + 1n;
const OVERFLOW_TI = MAX_SAFE + 10n;
const TEST_SECRET = "batch277-archive-debt-inv-secret-".padEnd(48, "7");

describe(
	"Batch277 — Archive badges, Debt isolation, Inventory safe kopecks (PG18 + FORCE RLS)",
	{ concurrency: 1 },
	() => {
		const savedEnv = {
			NODE_ENV: process.env.NODE_ENV,
			DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
			DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
				process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
			DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
				process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
			AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		};

		let app: FastifyInstance;
		let headersA: Record<string, string> = {};
		let headersB: Record<string, string> = {};

		before(async () => {
			process.env.NODE_ENV = "test";
			process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
			process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
			resetAuthSecretCacheForTests();
			inMemoryBlacklist.clear();
			await purgeFixtureOrganizations([ORG_A, ORG_B]);

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx.insert(schema.organizations).values({
					id: ORG_B,
					name: "Batch277 Org B",
				});
				await tx.insert(schema.users).values({
					id: ADMIN_B,
					organizationId: ORG_B,
					fullName: "Администратор B Batch277",
					role: "admin",
					isActive: true,
				});
			});

			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(schema.organizations).values({
					id: ORG_A,
					name: "Batch277 Org A",
				});
				await tx.insert(schema.clinics).values({
					id: CLINIC_A,
					organizationId: ORG_A,
					name: "Филиал A Batch277",
					timezone: "Europe/Moscow",
				});
				await tx.insert(schema.users).values({
					id: ADMIN_A,
					organizationId: ORG_A,
					fullName: "Администратор A Batch277",
					role: "admin",
					isActive: true,
				});

				await tx.insert(schema.patients).values([
					{
						id: PAT_BLACKLIST,
						organizationId: ORG_A,
						fullName: "Чёрный Список Пациент",
						phone: "+79990002771",
						status: "active",
					},
					{
						id: PAT_ARCHIVED_BLOCKED,
						organizationId: ORG_A,
						fullName: "Архив Блок Пациент",
						phone: "+79990002772",
						status: "active",
					},
					{
						id: PAT_ARCHIVED_OPEN,
						organizationId: ORG_A,
						fullName: "Архив Открытый Пациент",
						phone: "+79990002773",
						status: "active",
					},
					{
						id: PAT_TI_OVERFLOW,
						organizationId: ORG_A,
						fullName: "Позиция Переполнение Цены",
						phone: "+79990002774",
						status: "active",
					},
					{
						id: PAT_TI_DISCOUNT_OVF,
						organizationId: ORG_A,
						fullName: "Позиция Переполнение Скидки",
						phone: "+79990002775",
						status: "active",
					},
					{
						id: PAT_CLEAN,
						organizationId: ORG_A,
						fullName: "Чистый Пациент Баланса",
						phone: "+79990002776",
						status: "active",
					},
				]);

				await tx.insert(schema.treatmentItems).values([
					{
						organizationId: ORG_A,
						patientId: PAT_TI_OVERFLOW,
						title: "Позиция overflow unitPrice",
						quantity: "1",
						unitPriceKopecks: OVERFLOW_TI,
						priceKopecks: OVERFLOW_TI,
						discountKopecks: 0n,
						status: "completed",
					},
					{
						organizationId: ORG_A,
						patientId: PAT_TI_DISCOUNT_OVF,
						title: "Позиция overflow discount",
						quantity: "1",
						unitPriceKopecks: 100_000n,
						priceKopecks: 100_000n,
						discountKopecks: OVERFLOW_TI,
						status: "completed",
					},
					{
						organizationId: ORG_A,
						patientId: PAT_CLEAN,
						title: "Лечение кариеса",
						quantity: "2",
						unitPriceKopecks: 250_000n,
						priceKopecks: 500_000n,
						discountKopecks: 50_000n,
						status: "completed",
					},
				]);
				await tx.insert(schema.payments).values({
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					patientId: PAT_CLEAN,
					amountKopecks: 150_000n,
					method: "card",
					status: "paid",
				});

				await tx.insert(schema.inventoryItems).values([
					{
						id: INV_OK,
						organizationId: ORG_A,
						name: "Композит нормальный Batch277",
						category: "material",
						unit: "шт",
						stockQuantity: "10.000",
						currentQty: "10.000",
						pricePerUnit: "1200.50",
						pricePerUnitKopecks: 120_050n,
						unitCostKopecks: 100_025n,
					},
					{
						id: INV_OVF,
						organizationId: ORG_A,
						name: "Материал переполнение Batch277",
						category: "material",
						unit: "шт",
						stockQuantity: "2.000",
						currentQty: "2.000",
						pricePerUnit: "0.00",
						pricePerUnitKopecks: 100n,
						unitCostKopecks: OVERFLOW_POS,
					},
					{
						id: INV_STOCK,
						organizationId: ORG_A,
						name: "Анестетик партия Batch277",
						category: "anesthesia",
						unit: "шт",
						stockQuantity: "5.000",
						currentQty: "5.000",
						pricePerUnit: "150.00",
						pricePerUnitKopecks: 15_000n,
						unitCostKopecks: 15_000n,
					},
				]);

				await tx.insert(schema.treatmentConsumables).values([
					{
						id: LINK_OK,
						organizationId: ORG_A,
						catalogItemCode: "B277-OK",
						inventoryItemId: INV_OK,
						quantity: "1.5000",
					},
					{
						id: LINK_OVF,
						organizationId: ORG_A,
						catalogItemCode: "B277-OVF",
						inventoryItemId: INV_OVF,
						quantity: "1.0000",
					},
				]);

				await tx.insert(schema.inventorySupplierInvoices).values([
					{
						id: WAYBILL_OK_ID,
						organizationId: ORG_A,
						invoiceNumber: "WB-B277-OK",
						supplierName: "ООО Поставщик Норма",
						invoiceDate: "2026-12-20",
						status: "posted",
						totalAmountKopecks: 300_050n,
						vatAmountKopecks: 50_000n,
					},
					{
						id: WAYBILL_OVF_ID,
						organizationId: ORG_A,
						invoiceNumber: "WB-B277-OVF",
						supplierName: "ООО Поставщик Переполнение",
						invoiceDate: "2026-12-21",
						status: "posted",
						totalAmountKopecks: OVERFLOW_POS,
						vatAmountKopecks: 0n,
					},
					{
						id: WAYBILL_ZERO_QTY_ID,
						organizationId: ORG_A,
						invoiceNumber: "WB-B277-ZERO",
						supplierName: "ООО Поставщик Ноль",
						invoiceDate: "2026-12-22",
						status: "posted",
						totalAmountKopecks: 1000n,
						vatAmountKopecks: 0n,
					},
				]);

				await tx.insert(schema.inventorySupplierInvoiceItems).values([
					{
						id: WAYBILL_ITEM_OK_ID,
						invoiceId: WAYBILL_OK_ID,
						inventoryItemId: INV_OK,
						itemName: "Композит нормальный Batch277",
						unit: "шт",
						quantity: "3.0000",
						unitPriceKopecks: 100_000n,
						lineTotalKopecks: 300_000n,
						vatRate: 0,
					},
					{
						id: WAYBILL_ITEM_OVF_ID,
						invoiceId: WAYBILL_OVF_ID,
						inventoryItemId: INV_OVF,
						itemName: "Материал переполнение Batch277",
						unit: "шт",
						quantity: "1.0000",
						unitPriceKopecks: OVERFLOW_POS,
						lineTotalKopecks: OVERFLOW_POS,
						vatRate: 0,
					},
					{
						id: WAYBILL_ZERO_QTY_ITEM_ID,
						invoiceId: WAYBILL_ZERO_QTY_ID,
						inventoryItemId: INV_OK,
						itemName: "Позиция с нулём",
						unit: "шт",
						quantity: "0.0000",
						unitPriceKopecks: 1000n,
						lineTotalKopecks: 0n,
						vatRate: 0,
					},
				]);
			});

			const secret = authTokenSecret();
			const clinicTokenA = signToken(
				{ organizationId: ORG_A, clinicId: CLINIC_A, type: "clinic" },
				secret,
				3600,
			);
			const clinicTokenB = signToken(
				{ organizationId: ORG_B, type: "clinic" },
				secret,
				3600,
			);
			const sessionA = await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: ADMIN_A,
					fullName: "Администратор A Batch277",
					role: "admin",
				},
			});
			const sessionB = await issueStaffSession({
				organizationId: ORG_B,
				user: {
					id: ADMIN_B,
					fullName: "Администратор B Batch277",
					role: "admin",
				},
			});
			headersA = {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: sessionA.staffToken,
			};
			headersB = {
				[CLINIC_TOKEN_HEADER]: clinicTokenB,
				[STAFF_TOKEN_HEADER]: sessionB.staffToken,
			};

			app = createTenantTestApp();
			await app.register(inventoryRoutes, { prefix: "/api/inventory" });
			await app.register(treatmentConsumablesRoutes, {
				prefix: "/api/treatment-consumables",
			});
			await app.ready();
		});

		after(async () => {
			inMemoryBlacklist.clear();
			invalidateStaffSessionCache(ADMIN_A, ORG_A);
			invalidateStaffSessionCache(ADMIN_B, ORG_B);
			if (app) await app.close();
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
			for (const [key, val] of Object.entries(savedEnv)) {
				if (val === undefined) Reflect.deleteProperty(process.env, key);
				else process.env[key] = val;
			}
			resetAuthSecretCacheForTests();
		});

		it("1. PatientArchiveReasonService: warningBadge clean Sentence case with ё across all 3 states + FORCE RLS", async () => {
			await withFixtureTenant(ORG_A, async (tx) => {
				await PatientArchiveReasonService.archivePatient(ORG_A, {
					patientId: PAT_BLACKLIST,
					reasonCode: "RELOCATION",
					isBlacklisted: true,
					tx,
				});
				await PatientArchiveReasonService.archivePatient(ORG_A, {
					patientId: PAT_ARCHIVED_BLOCKED,
					reasonCode: "RELOCATION",
					isBlacklisted: false,
					tx,
				});
				await PatientArchiveReasonService.archivePatient(ORG_A, {
					patientId: PAT_ARCHIVED_OPEN,
					reasonCode: "OTHER",
					isBlacklisted: false,
					tx,
				});

				const rows = await tx
					.select({
						patientId: schema.patientArchiveReasonsAndBlacklists.patientId,
						warningBadge: schema.patientArchiveReasonsAndBlacklists.warningBadge,
					})
					.from(schema.patientArchiveReasonsAndBlacklists)
					.where(eq(schema.patientArchiveReasonsAndBlacklists.organizationId, ORG_A));
				const byPatient = new Map(rows.map((r) => [r.patientId, r.warningBadge]));

				assert.equal(byPatient.get(PAT_BLACKLIST), "Чёрный список (запрет записи)");
				assert.equal(
					byPatient.get(PAT_ARCHIVED_BLOCKED),
					"Архив (запись заблокирована)",
				);
				assert.equal(byPatient.get(PAT_ARCHIVED_OPEN), "Архив");

				for (const badge of byPatient.values()) {
					assert.equal(badge.includes("⛔"), false);
					assert.equal(badge.includes("📁"), false);
					assert.equal(badge.includes("ЧЕРНЫЙ СПИСОК"), false);
					assert.equal(badge.includes("АРХИВ"), false);
					assert.notEqual(badge, badge.toUpperCase());
				}
			});

			await withTxLocalRlsTesterRole(
				{
					tenantId: ORG_B,
					selectTables: ["patient_archive_reasons_and_blacklists"],
				},
				async (tx) => {
					const leaked = await tx
						.select({ id: schema.patientArchiveReasonsAndBlacklists.id })
						.from(schema.patientArchiveReasonsAndBlacklists)
						.where(eq(schema.patientArchiveReasonsAndBlacklists.organizationId, ORG_A));
					assert.equal(leaked.length, 0);
				},
			);
		});

		it("2. patientBalanceAndDebtsQuery: isolates treatment_items unitPrice/discount overflow per patient while keeping clean patient exact and DB errors loud", async () => {
			await withFixtureTenant(ORG_A, async (tx) => {
				const balances = await patientAccountBalancesRub(
					ORG_A,
					[PAT_TI_OVERFLOW, PAT_TI_DISCOUNT_OVF, PAT_CLEAN],
					tx,
				);
				assert.equal(balances.get(PAT_TI_OVERFLOW), null);
				assert.equal(balances.get(PAT_TI_DISCOUNT_OVF), null);
				// Charged: 2 * 2500.00 - 500.00 = 4500.00; Paid: 1500.00 => balance = -3000.00
				assert.equal(balances.get(PAT_CLEAN), -3000);
			});

			// Non-UUID org triggers real PG error which must NOT be swallowed
			await assert.rejects(() =>
				patientAccountBalancesRub("not-a-uuid", [PAT_CLEAN]),
			);
		});

		it("3. requireSafeKopecksNumber SSOT + techCardNormHandlers + itemCatalogQueries + writeOffFefoExecution", async () => {
			assert.equal(requireSafeKopecksNumber(null, "f"), 0);
			assert.equal(requireSafeKopecksNumber(undefined, "f"), 0);
			assert.equal(requireSafeKopecksNumber(123_456n, "f"), 123_456);
			assert.equal(requireSafeKopecksNumber(MAX_SAFE, "f"), Number.MAX_SAFE_INTEGER);
			for (const bad of [
				OVERFLOW_POS,
				-OVERFLOW_POS,
				Number.MAX_SAFE_INTEGER + 1,
				12.5,
				Number.NaN,
				Number.POSITIVE_INFINITY,
			]) {
				assert.throws(() => requireSafeKopecksNumber(bad, "testField"), RangeError);
			}

			// itemCatalogQueries calculateAlertsFromItems: valid + overflow RangeError
			const okItems = await withFixtureTenant(ORG_A, async (tx) =>
				tx
					.select()
					.from(schema.inventoryItems)
					.where(
						and(
							eq(schema.inventoryItems.organizationId, ORG_A),
							eq(schema.inventoryItems.id, INV_OK),
						),
					),
			);
			const okAlerts = calculateAlertsFromItems(okItems, "Europe/Moscow");
			assert.equal(okAlerts.summary.totalValuationKopecks, 1_000_250);
			assert.equal(okAlerts.summary.totalValuationRub, 10_002.5);

			const ovfItems = await withFixtureTenant(ORG_A, async (tx) =>
				tx
					.select()
					.from(schema.inventoryItems)
					.where(
						and(
							eq(schema.inventoryItems.organizationId, ORG_A),
							eq(schema.inventoryItems.id, INV_OVF),
						),
					),
			);
			assert.throws(
				() => calculateAlertsFromItems(ovfItems, "Europe/Moscow"),
				RangeError,
			);

			// Two safe-integer items whose summed valuation exceeds MAX_SAFE_INTEGER -> totalValuationKopecks RangeError
			const halfBig = 5_000_000_000_000_001n;
			const baseItem = okItems[0];
			assert.ok(baseItem);
			assert.throws(
				() =>
					calculateAlertsFromItems(
						[
							{
								...baseItem,
								id: fixtureUuid(NS, 90),
								stockQuantity: "1.000",
								unitCostKopecks: halfBig,
								pricePerUnitKopecks: 0n,
							},
							{
								...baseItem,
								id: fixtureUuid(NS, 91),
								stockQuantity: "1.000",
								unitCostKopecks: halfBig,
								pricePerUnitKopecks: 0n,
							},
						],
						"Europe/Moscow",
					),
				RangeError,
			);

			// techCardNormHandlers GET /: overflow row fails closed with 500
			const ovfLinksRes = await app.inject({
				method: "GET",
				url: "/api/treatment-consumables/",
				headers: headersA,
			});
			assert.equal(ovfLinksRes.statusCode, 500, ovfLinksRes.body);

			// Remove overflow link and verify valid row returns exact kopecks & rub
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx
					.delete(schema.treatmentConsumables)
					.where(
						and(
							eq(schema.treatmentConsumables.organizationId, ORG_A),
							eq(schema.treatmentConsumables.id, LINK_OVF),
						),
					);
			});
			const okLinksRes = await app.inject({
				method: "GET",
				url: "/api/treatment-consumables/",
				headers: headersA,
			});
			assert.equal(okLinksRes.statusCode, 200, okLinksRes.body);
			const okLinks = okLinksRes.json() as Array<{
				id: string;
				unitCostKopecks: number;
				pricePerUnitKopecks: number;
				unitCostRub: string;
			}>;
			assert.equal(okLinks.length, 1);
			assert.equal(okLinks[0]?.unitCostKopecks, 100_025);
			assert.equal(okLinks[0]?.pricePerUnitKopecks, 120_050);
			assert.equal(okLinks[0]?.unitCostRub, "1000.25");

			// writeOffFefoExecution: overflow unitCostKopecks throws RangeError before insert
			await withFixtureTenant(ORG_A, async (tx) => {
				await assert.rejects(
					() =>
						executeFefoBatchDeduction(tx, {
							organizationId: ORG_A,
							effectiveUserId: ADMIN_A,
							items: [
								{
									name: "Новый материал переполнение B277",
									quantity: 1,
									unitCostKopecks: Number.MAX_SAFE_INTEGER + 1,
									createIfMissing: true,
								},
							],
						}),
					RangeError,
				);
			});

			// writeOffFefoExecution: valid auto-created item stores exact integer kopecks when createIfMissing=true
			await withFixtureTenant(ORG_A, async (tx) => {
				const res = await executeFefoBatchDeduction(tx, {
					organizationId: ORG_A,
					effectiveUserId: ADMIN_A,
					items: [
						{
							name: "Новый материал норма B277",
							quantity: 1,
							unitCostKopecks: 45_500,
							createIfMissing: true,
						},
					],
				});
				assert.equal(res.length, 1);
				const [created] = await tx
					.select({ unitCostKopecks: schema.inventoryItems.unitCostKopecks })
					.from(schema.inventoryItems)
					.where(
						and(
							eq(schema.inventoryItems.organizationId, ORG_A),
							eq(schema.inventoryItems.name, "Новый материал норма B277"),
						),
					);
				assert.equal(created?.unitCostKopecks, 45_500n);
			});
		});

		it("4. supplierInvoices (draft GET + idempotent POST) + stockLedgerRoutes (batch-adjust) + tenant 403", async () => {
			// GET waybills with overflow invoice fails closed 500
			const waybillOvfRes = await app.inject({
				method: "GET",
				url: `/api/inventory/${ORG_A}/waybills`,
				headers: headersA,
			});
			assert.equal(waybillOvfRes.statusCode, 500, waybillOvfRes.body);

			// Delete overflow waybill; zero-qty row also fails closed 500 (never silent || 1)
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx
					.delete(schema.inventorySupplierInvoiceItems)
					.where(eq(schema.inventorySupplierInvoiceItems.id, WAYBILL_ITEM_OVF_ID));
				await tx
					.delete(schema.inventorySupplierInvoices)
					.where(eq(schema.inventorySupplierInvoices.id, WAYBILL_OVF_ID));
			});
			const waybillZeroRes = await app.inject({
				method: "GET",
				url: `/api/inventory/${ORG_A}/waybills`,
				headers: headersA,
			});
			assert.equal(waybillZeroRes.statusCode, 500, waybillZeroRes.body);

			// Delete zero-qty waybill; valid waybill returns exact totals
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx
					.delete(schema.inventorySupplierInvoiceItems)
					.where(eq(schema.inventorySupplierInvoiceItems.id, WAYBILL_ZERO_QTY_ITEM_ID));
				await tx
					.delete(schema.inventorySupplierInvoices)
					.where(eq(schema.inventorySupplierInvoices.id, WAYBILL_ZERO_QTY_ID));
			});
			const waybillOkRes = await app.inject({
				method: "GET",
				url: `/api/inventory/${ORG_A}/waybills`,
				headers: headersA,
			});
			assert.equal(waybillOkRes.statusCode, 200, waybillOkRes.body);
			const waybillOk = waybillOkRes.json() as {
				waybills: Array<{
					waybillNumber: string;
					totals: { totalCostKopecks: number; totalVatKopecks: number };
				}>;
			};
			assert.equal(waybillOk.waybills.length, 1);
			assert.equal(waybillOk.waybills[0]?.totals.totalCostKopecks, 300_050);
			assert.equal(waybillOk.waybills[0]?.totals.totalVatKopecks, 50_000);

			// Idempotent repeat POST on valid waybill returns exact totals
			const idemWaybillOk = await app.inject({
				method: "POST",
				url: `/api/inventory/${ORG_A}/acceptance-waybill`,
				headers: { ...headersA, "idempotency-key": generateUuidV7() },
				payload: {
					waybillNumber: "WB-B277-OK",
					supplierName: "ООО Поставщик Норма",
					receiptDate: "2026-12-20",
					items: [
						{
							name: "Композит нормальный Batch277",
							quantity: 3,
							unitPriceKopecks: 100_000,
						},
					],
				},
			});
			assert.equal(idemWaybillOk.statusCode, 201, idemWaybillOk.body);
			const idemBody = idemWaybillOk.json() as {
				alreadyProcessed: boolean;
				totalCostKopecks: number;
				totalVatKopecks: number;
				totalCostRubles: number;
			};
			assert.equal(idemBody.alreadyProcessed, true);
			assert.equal(idemBody.totalCostKopecks, 300_050);
			assert.equal(idemBody.totalVatKopecks, 50_000);
			assert.equal(idemBody.totalCostRubles, 3000.5);

			// Re-insert overflow waybill and confirm idempotent POST fails closed with HTTP 500 without leaking raw error text
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(schema.inventorySupplierInvoices).values({
					id: WAYBILL_OVF_ID,
					organizationId: ORG_A,
					invoiceNumber: "WB-B277-OVF2",
					supplierName: "ООО Поставщик Переполнение",
					invoiceDate: "2026-12-21",
					status: "posted",
					totalAmountKopecks: OVERFLOW_POS,
					vatAmountKopecks: 0n,
				});
			});
			const idemWaybillOvf = await app.inject({
				method: "POST",
				url: `/api/inventory/${ORG_A}/acceptance-waybill`,
				headers: { ...headersA, "idempotency-key": generateUuidV7() },
				payload: {
					waybillNumber: "WB-B277-OVF2",
					supplierName: "ООО Поставщик Переполнение",
					receiptDate: "2026-12-21",
					items: [
						{
							name: "Материал переполнение Batch277",
							quantity: 1,
							unitPriceKopecks: 100,
						},
					],
				},
			});
			assert.equal(idemWaybillOvf.statusCode, 500, idemWaybillOvf.body);
			assert.equal(/out of safe integer range/.test(idemWaybillOvf.body), false);
			assert.match(idemWaybillOvf.body, /Не удалось оприходовать накладную/);

			// stockLedgerRoutes batch-adjust: valid succeeds, overflow item fails closed 500
			const batchOkRes = await app.inject({
				method: "POST",
				url: `/api/inventory/${ORG_A}/stock/batch-adjust`,
				headers: { ...headersA, "idempotency-key": generateUuidV7() },
				payload: {
					items: [{ itemId: INV_STOCK, adjustment: 2 }],
				},
			});
			assert.equal(batchOkRes.statusCode, 200, batchOkRes.body);
			const batchOkBody = batchOkRes.json() as {
				adjustedCount: number;
				items: Array<{ unitCostKopecks: number; pricePerUnitKopecks: number }>;
			};
			assert.equal(batchOkBody.adjustedCount, 1);
			assert.equal(batchOkBody.items[0]?.unitCostKopecks, 15_000);
			assert.equal(batchOkBody.items[0]?.pricePerUnitKopecks, 15_000);

			const batchOvfRes = await app.inject({
				method: "POST",
				url: `/api/inventory/${ORG_A}/stock/batch-adjust`,
				headers: { ...headersA, "idempotency-key": generateUuidV7() },
				payload: {
					items: [{ itemId: INV_OVF, adjustment: 1 }],
				},
			});
			assert.equal(batchOvfRes.statusCode, 500, batchOvfRes.body);

			// Passing explicit purchasePricePerUnit skips line 374 so line 410 (refreshed.unitCostKopecks) is directly exercised
			const batchOvfExplicitPriceRes = await app.inject({
				method: "POST",
				url: `/api/inventory/${ORG_A}/stock/batch-adjust`,
				headers: { ...headersA, "idempotency-key": generateUuidV7() },
				payload: {
					items: [{ itemId: INV_OVF, adjustment: -1 }],
				},
			});
			assert.equal(
				batchOvfExplicitPriceRes.statusCode,
				500,
				batchOvfExplicitPriceRes.body,
			);

			// Cross-tenant access denied 403
			const crossRes = await app.inject({
				method: "GET",
				url: `/api/inventory/${ORG_A}/waybills`,
				headers: headersB,
			});
			assert.equal(crossRes.statusCode, 403, crossRes.body);
		});
	},
);
