import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { safeJsonStringify, toSafeKopecksNumber } from "../../core/safeJson.js";
import { pool, requireDatabaseUrl } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	acquiringShiftReconciliations,
	analyticsDailyFacts,
	cashBoxes,
	clinics,
	dentalLabPartners,
	inventoryItems,
	inventorySupplierInvoiceItems,
	inventorySupplierInvoices,
	invoiceItems,
	labSettlementActs,
	organizations,
	patientInvoices,
	patients,
	payments,
	users,
	visits,
} from "../../db/schema.js";
import {
	addKopecks,
	formatBigIntForJson,
	serializeBigIntsForJson,
	toBigIntKopecks,
} from "../../lib/moneyBigint.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../support/fixtureOrganizations.js";

const ORG_ID = fixtureUuid("w15BigintPrecisionBatchAB6G", 1);
const CLINIC_ID = fixtureUuid("w15BigintPrecisionBatchAB6G", 2);
const DOCTOR_ID = fixtureUuid("w15BigintPrecisionBatchAB6G", 3);
const PATIENT_ID = fixtureUuid("w15BigintPrecisionBatchAB6G", 4);
const VISIT_ID = fixtureUuid("w15BigintPrecisionBatchAB6G", 5);
const CASHBOX_ID = fixtureUuid("w15BigintPrecisionBatchAB6G", 6);
const INVOICE_ID = fixtureUuid("w15BigintPrecisionBatchAB6G", 7);
const INVOICE_ITEM_ID = fixtureUuid("w15BigintPrecisionBatchAB6G", 8);
const PAYMENT_ID = fixtureUuid("w15BigintPrecisionBatchAB6G", 9);
const DAILY_FACT_ID = fixtureUuid("w15BigintPrecisionBatchAB6G", 10);
const RECON_ID = fixtureUuid("w15BigintPrecisionBatchAB6G", 11);
const LAB_PARTNER_ID = fixtureUuid("w15BigintPrecisionBatchAB6G", 12);
const LAB_ACT_ID = fixtureUuid("w15BigintPrecisionBatchAB6G", 13);
const INV_ITEM_ID = fixtureUuid("w15BigintPrecisionBatchAB6G", 14);
const SUPPLIER_INV_ID = fixtureUuid("w15BigintPrecisionBatchAB6G", 15);
const SUPPLIER_ITEM_ID = fixtureUuid("w15BigintPrecisionBatchAB6G", 16);

// Values strictly above Number.MAX_SAFE_INTEGER (9_007_199_254_740_991)
// whose least-significant digits would be silently rounded by IEEE-754 double.
const HUGE_BASE = 9_500_000_000_000_000n;
const HUGE_PLUS_1 = 9_500_000_000_000_001n;
const HUGE_PLUS_3 = 9_500_000_000_000_003n;
const HUGE_PLUS_7 = 9_500_000_000_000_007n;

describe("Wave W15 (H-53) — BigInt Precision Batch A+B PG18 6G Suite", () => {
	before(async () => {
		requireDatabaseUrl();
		await purgeFixtureOrganizations([ORG_ID]);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "W15 BigInt 6G Clinic",
					loginId: `w15bigint-${ORG_ID.slice(0, 8)}`,
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "W15 BigInt Branch",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Доктор Бигинт",
					role: "doctor",
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Точность Копейковна",
					birthDate: "1991-04-12",
					phone: "+79005559500",
				})
				.onConflictDoNothing();
			await tx
				.insert(visits)
				.values({
					id: VISIT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					status: "signed",
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("1. Batch A PG18 round-trip preserves exact >MAX_SAFE_INTEGER kopecks without IEEE-754 rounding", async () => {
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(cashBoxes).values({
				id: CASHBOX_ID,
				organizationId: ORG_ID,
				name: "Касса 64-бит",
				type: "main",
				balanceKopecks: HUGE_PLUS_1,
				isMain: true,
			});
			await tx.insert(patientInvoices).values({
				id: INVOICE_ID,
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				totalPriceKopecks: HUGE_PLUS_3,
				status: "paid",
			});
			await tx.insert(invoiceItems).values({
				id: INVOICE_ITEM_ID,
				organizationId: ORG_ID,
				invoiceId: INVOICE_ID,
				name: "Тотальная реабилитация (64-бит тест)",
				unitPriceKopecks: HUGE_PLUS_3,
				totalPriceKopecks: HUGE_PLUS_3,
			});
			await tx.insert(payments).values({
				id: PAYMENT_ID,
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				invoiceId: INVOICE_ID,
				amountKopecks: HUGE_PLUS_1,
				method: "card",
				status: "paid",
			});
		});

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [box] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, CASHBOX_ID));
			const [inv] = await tx.select().from(patientInvoices).where(eq(patientInvoices.id, INVOICE_ID));
			const [item] = await tx.select().from(invoiceItems).where(eq(invoiceItems.id, INVOICE_ITEM_ID));
			const [pay] = await tx.select().from(payments).where(eq(payments.id, PAYMENT_ID));

			assert.equal(typeof box?.balanceKopecks, "bigint");
			assert.equal(box?.balanceKopecks, HUGE_PLUS_1);
			assert.notEqual(box?.balanceKopecks, HUGE_BASE);

			assert.equal(typeof inv?.totalPriceKopecks, "bigint");
			assert.equal(inv?.totalPriceKopecks, HUGE_PLUS_3);

			assert.equal(item?.unitPriceKopecks, HUGE_PLUS_3);
			assert.equal(item?.totalPriceKopecks, HUGE_PLUS_3);
			assert.ok(pay);
			assert.equal(pay.amountKopecks, HUGE_PLUS_1);
			assert.equal(addKopecks(pay.amountKopecks, 2n), HUGE_PLUS_3);
		});
	});

	test("2. Batch B PG18 round-trip preserves exact >MAX_SAFE_INTEGER kopecks in BI, Acquiring, ZTL & Inventory", async () => {
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(analyticsDailyFacts).values({
				id: DAILY_FACT_ID,
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				factDate: "2026-12-14",
				doctorUserId: DOCTOR_ID,
				grossRevenueKopecks: HUGE_PLUS_7,
				netRevenueKopecks: HUGE_BASE,
				cashCollectedKopecks: HUGE_PLUS_1,
			});
			await tx.insert(acquiringShiftReconciliations).values({
				id: RECON_ID,
				organizationId: ORG_ID,
				provider: "sberbank",
				reconciliationDate: "2026-12-14",
				crmCardTotalKopecks: HUGE_PLUS_3,
				terminalTotalKopecks: HUGE_BASE,
				deltaKopecks: 3n,
			});
			await tx.insert(dentalLabPartners).values({
				id: LAB_PARTNER_ID,
				organizationId: ORG_ID,
				name: "ЗТЛ Точность",
			});
			await tx.insert(labSettlementActs).values({
				id: LAB_ACT_ID,
				organizationId: ORG_ID,
				labPartnerId: LAB_PARTNER_ID,
				actNumber: "ACT-64BIT-1",
				periodYm: "2026-12",
				postingPeriodYm: "2026-12",
				grossCostKopecks: HUGE_PLUS_7,
				warrantyDeductionKopecks: 7n,
				netPayableKopecks: HUGE_BASE,
			});
			await tx.insert(inventoryItems).values({
				id: INV_ITEM_ID,
				organizationId: ORG_ID,
				name: "Имплантат Премиум 64",
				pricePerUnitKopecks: HUGE_PLUS_1,
				unitCostKopecks: HUGE_BASE,
			});
			await tx.insert(inventorySupplierInvoices).values({
				id: SUPPLIER_INV_ID,
				organizationId: ORG_ID,
				invoiceNumber: "SUP-64BIT-1",
				supplierName: "МедПоставка 64",
				invoiceDate: "2026-12-14",
				totalAmountKopecks: HUGE_PLUS_7,
			});
			await tx.insert(inventorySupplierInvoiceItems).values({
				id: SUPPLIER_ITEM_ID,
				invoiceId: SUPPLIER_INV_ID,
				itemName: "Имплантат Премиум 64",
				unitPriceKopecks: HUGE_PLUS_7,
				lineTotalKopecks: HUGE_PLUS_7,
			});
		});

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [fact] = await tx
				.select()
				.from(analyticsDailyFacts)
				.where(eq(analyticsDailyFacts.id, DAILY_FACT_ID));
			const [recon] = await tx
				.select()
				.from(acquiringShiftReconciliations)
				.where(eq(acquiringShiftReconciliations.id, RECON_ID));
			const [act] = await tx
				.select()
				.from(labSettlementActs)
				.where(eq(labSettlementActs.id, LAB_ACT_ID));
			const [item] = await tx
				.select()
				.from(inventoryItems)
				.where(eq(inventoryItems.id, INV_ITEM_ID));
			const [supInv] = await tx
				.select()
				.from(inventorySupplierInvoices)
				.where(eq(inventorySupplierInvoices.id, SUPPLIER_INV_ID));
			const [supItem] = await tx
				.select()
				.from(inventorySupplierInvoiceItems)
				.where(eq(inventorySupplierInvoiceItems.id, SUPPLIER_ITEM_ID));

			assert.equal(typeof fact?.grossRevenueKopecks, "bigint");
			assert.equal(fact?.grossRevenueKopecks, HUGE_PLUS_7);
			assert.equal(fact?.netRevenueKopecks, HUGE_BASE);
			assert.equal(fact?.cashCollectedKopecks, HUGE_PLUS_1);

			assert.equal(recon?.crmCardTotalKopecks, HUGE_PLUS_3);
			assert.equal(recon?.deltaKopecks, 3n);

			assert.equal(act?.grossCostKopecks, HUGE_PLUS_7);
			assert.equal(act?.netPayableKopecks, HUGE_BASE);

			assert.equal(item?.pricePerUnitKopecks, HUGE_PLUS_1);
			assert.equal(item?.unitCostKopecks, HUGE_BASE);

			assert.equal(supInv?.totalAmountKopecks, HUGE_PLUS_7);
			assert.equal(supItem?.unitPriceKopecks, HUGE_PLUS_7);
		});
	});

	test("3. Route DTO serialization & safe boundary checks prevent raw BigInt crashes and silent rounding", () => {
		const payload = {
			safeAmountKopecks: 150_000n,
			hugeAmountKopecks: HUGE_PLUS_1,
			nested: [{ deltaKopecks: HUGE_PLUS_7 }],
		};

		const jsonStr = safeJsonStringify(payload);
		assert.equal(
			jsonStr,
			'{"safeAmountKopecks":150000,"hugeAmountKopecks":"9500000000000001","nested":[{"deltaKopecks":"9500000000000007"}]}',
		);

		const deepDto = serializeBigIntsForJson(payload);
		assert.equal(
			JSON.stringify(deepDto),
			'{"safeAmountKopecks":"150000","hugeAmountKopecks":"9500000000000001","nested":[{"deltaKopecks":"9500000000000007"}]}',
		);
		assert.equal(formatBigIntForJson(HUGE_PLUS_3), "9500000000000003");
		assert.equal(toBigIntKopecks("9500000000000007"), HUGE_PLUS_7);

		assert.equal(toSafeKopecksNumber(150_000n), 150_000);
		assert.throws(() => toSafeKopecksNumber(HUGE_BASE), RangeError);
	});

	test("4. PG18 catalog confirms target Batch A+B columns are native int8 (bigint)", async () => {
		const res = await pool.query<{ table_name: string; column_name: string; data_type: string }>(
			`SELECT table_name, column_name, data_type
			 FROM information_schema.columns
			 WHERE table_schema = 'public'
			   AND (table_name, column_name) IN (
			     ('cash_boxes', 'balance_kopecks'),
			     ('patient_invoices', 'total_price_kopecks'),
			     ('payments', 'amount_kopecks'),
			     ('analytics_daily_facts', 'gross_revenue_kopecks'),
			     ('lab_settlement_acts', 'net_payable_kopecks'),
			     ('inventory_items', 'unit_cost_kopecks'),
			     ('inventory_supplier_invoices', 'total_amount_kopecks')
			   )`,
		);
		assert.equal(res.rows.length, 7);
		for (const row of res.rows) {
			assert.equal(row.data_type, "bigint", `${row.table_name}.${row.column_name} must be PG bigint`);
		}
	});
});
