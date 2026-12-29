/**
 * treatmentPlanBundlesTierAndInvoice.test.ts — применение пакетов к тарифу и кассовые чеки.
 * (Мандат 8b: строго <= 120 строк).
 */

import assert from "node:assert/strict";
import { describe, it as test } from "node:test";
import { ORDER_804N_CODE_RE, parseKopecks } from "@dental/shared";
import {
	applyClinicalBundleToTier,
	createBundleInvoiceExport,
	createBundleInvoiceItems,
} from "../bundlesEngine";
import { initialTestTier } from "./helpers/bundlesTestHelpers";

describe("treatmentPlanBundlesEngine — Применение к тарифу и кассовые чеки", () => {
	test("пересчитывает общие суммы тарифа, вычет НДФЛ 13% и рассрочку 0%", () => {
		const updatedTier = applyClinicalBundleToTier(initialTestTier, "implant_turnkey", {
			toothNumber: 36,
			isDemoMode: true,
		});

		assert.equal(updatedTier.totalRub, 41500);
		assert.equal(updatedTier.totalKopecks, parseKopecks(41500));
		assert.equal(updatedTier.itemsCount, 4);

		assert.ok(updatedTier.ndflDetails);
		assert.equal(updatedTier.ndflDetails.code, "02");
		assert.equal(updatedTier.ndflDetails.isHighCostCode02, true);
		const expectedRefund13 = Math.round(41500 * 0.13);
		assert.equal(updatedTier.ndflRefundRub, expectedRefund13);
		assert.equal(updatedTier.priceWithNdflRefundRub, 41500 - expectedRefund13);

		assert.ok((updatedTier.monthlyInstallment12Rub ?? 0) > 0);
		assert.ok(updatedTier.installments);
		assert.equal(updatedTier.installments[12].monthlyPaymentRub, Math.round(41500 / 12));
		const sumParts12 = updatedTier.installments[12].partsKopecks.reduce((acc, p) => acc + p, 0);
		assert.equal(sumParts12, updatedTier.totalKopecks);

		const sched = updatedTier.stagedSchedule!;
		assert.ok(sched);
		assert.equal(sched.isBalanced, true);
		const sumKopecksSched =
			sched.stage1AdvanceTherapyKopecks +
			sched.stage2SurgeryImplantKopecks +
			sched.stage3OrthopedicsKopecks;
		assert.equal(sumKopecksSched, updatedTier.totalKopecks);
		assert.equal(sched.totalKopecks, updatedTier.totalKopecks);
	});

	test("createBundleInvoiceItems на Дне 1 без прайса возвращает 0 ₽ и requiresManualPricing, а в демо/прайсе — реальные цены", () => {
		const day1Items = createBundleInvoiceItems("extraction_turnkey", { toothNumber: 38 });
		assert.equal(day1Items.length, 5);
		for (const it of day1Items) {
			assert.equal(it.category, "surgery");
			assert.equal(it.toothNumber, 38);
			assert.equal(it.priceRub, 0);
			assert.equal(it.fromCatalog, false);
			assert.equal(it.isDraft, true);
			assert.equal(it.requiresManualPricing, true);
			assert.match(it.code804n ?? "", ORDER_804N_CODE_RE);
		}

		const demoItems = createBundleInvoiceItems("extraction_turnkey", { toothNumber: 38, isDemoMode: true });
		assert.equal(demoItems.length, 5);
		for (const it of demoItems) {
			assert.ok(it.priceRub > 0);
			assert.equal(it.fromCatalog, false);
			assert.equal(it.isDraft, false);
			assert.equal(it.requiresManualPricing, false);
		}
	});

	test("createBundleInvoiceExport формирует полный пакет данных кассового чека с учетом скидки", () => {
		const invoice = createBundleInvoiceExport("caries_turnkey", {
			toothNumber: 16,
			patientId: "pat-123",
			patientName: "Сидоров С.С.",
			discountPercent: 10,
			isDemoMode: true,
		});

		assert.equal(invoice.patientId, "pat-123");
		assert.equal(invoice.patientName, "Сидоров С.С.");
		assert.equal(invoice.grossTotalRub, 7500);
		assert.equal(invoice.discountRub, 750);
		assert.equal(invoice.netTotalRub, 6750);
		assert.equal(invoice.netTotalKopecks, parseKopecks(6750));
		assert.ok(invoice.items.length === 4);
		assert.ok(invoice.invoiceNumber?.startsWith("ПАКЕТ-"));
	});

	test("createBundleInvoiceExport поддерживает дробную скидку 19.99% без ошибки базисных пунктов", () => {
		const invoice = createBundleInvoiceExport("caries_turnkey", {
			toothNumber: 16,
			discountPercent: 19.99,
			isDemoMode: true,
		});
		// 7500 руб = 750_000 коп; 19.99% = 1999 б.п. -> скидка 149925 коп (1499.25 ₽ -> round 1499), нетто 600075 коп (6000.75 ₽ -> round 6001)
		assert.equal(invoice.grossTotalRub, 7500);
		assert.equal(invoice.discountRub, 1499);
		assert.equal(invoice.netTotalKopecks, 600075);
		assert.equal(invoice.netTotalRub, 6001);
	});
});
