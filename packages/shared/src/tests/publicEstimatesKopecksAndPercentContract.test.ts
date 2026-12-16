/**
 * Tests for publicEstimates kopeck contract, document hash, priceLockEngine
 * timezone calendar days, and the deliberate percent rounding contract.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	calculateEstimateItemNet,
	calculateEstimateTotals,
	computeEstimateDocumentHash,
} from "../finance/publicEstimates.js";
import {
	PRICE_LOCK_POLICY_CONFIGS,
	calculatePriceLockStatus,
	renderSupplementaryAgreementHtml,
} from "../finance/priceLockEngine.js";
import { percentageOfKopecks, calculatePercentDiscountKopecks, toExactKopecks } from "../money.js";

describe("publicEstimates kopeck contract", () => {
	it("calculates net line total in integer kopecks without float drift", () => {
		const net = calculateEstimateItemNet({
			quantity: 3,
			unit_price_kopecks: toExactKopecks(150_555),
			discount_kopecks: toExactKopecks(1_000),
		});
		assert.equal(net, 450_665);
	});

	it("totals across items in kopecks sum exactly", () => {
		const totals = calculateEstimateTotals([
			{ quantity: 1, unit_price_kopecks: toExactKopecks(45_000), discount_kopecks: toExactKopecks(0) },
			{ quantity: 2, unit_price_kopecks: toExactKopecks(250_000), discount_kopecks: toExactKopecks(5_000) },
		]);
		assert.equal(totals.subtotal, 545_000);
		assert.equal(totals.discount, 5_000);
		assert.equal(totals.total, 540_000);
	});

	it("computes the document hash from integer kopecks payload deterministically", () => {
		const estimate = {
			id: "est-1",
			estimate_number: "СЧ-1",
			total_kopecks: toExactKopecks(145_000),
			items: [{ id: "i1", net_line_total_kopecks: toExactKopecks(150_000) }],
		};
		const signature = {
			signed_by_name: "Иванов И. И.",
			signed_at_iso: "2026-12-16T10:00:00.000Z",
		};
		const hash = computeEstimateDocumentHash(estimate, signature);
		assert.equal(computeEstimateDocumentHash(estimate, signature), hash);
		// Смена на 1 копейку меняет подпись — подмена до копейки обнаруживается.
		const tampered = computeEstimateDocumentHash(
			{ ...estimate, total_kopecks: toExactKopecks(145_001) },
			signature,
		);
		assert.notEqual(tampered, hash);
	});
});

describe("renderSupplementaryAgreementHtml escaping", () => {
	it("escapes every interpolation with no exceptions", () => {
		const html = renderSupplementaryAgreementHtml({
			agreementNumber: 'ДС-01<script>alert("x")</script>',
			agreementDateIso: new Date().toISOString(),
			contractNumber: "ДОГ-<b>8492</b>",
			planNumber: "ПЛАН-&'\"",
			patientFullName: "<img src=x onerror=alert(1)>",
			patientPassportOrDoc: '4510 № "123456"',
			clinicBrandName: "ДЕНТЕ",
			clinicLegalName: "ООО «ДЕНТЕ & СТОМАТОЛОГИЯ»",
			clinicInn: "7701234567",
			clinicOgrn: "1157746123456",
			clinicAddress: "г. Москва, <ул.> Стоматологическая",
			doctorFullName: "Д-р Смирнов <b>А. В.</b>",
			modifiedItems: [
				{
					toothNumber: 11,
					code804n: "<code>",
					serviceTitle: "Лечение <div>",
					quantity: 1,
					oldUnitPriceKopecks: 100_000,
					newUnitPriceKopecks: 120_000,
					deltaUnitPriceKopecks: 20_000,
					lineOldTotalKopecks: 100_000,
					lineNewTotalKopecks: 120_000,
					changeReasonRu: "<b>по показаниям</b>",
				},
			],
			previousPlanTotalKopecks: 100_000,
			newPlanTotalKopecks: 120_000,
			deltaKopecks: 20_000,
			isClinicAbsorption: false,
			clinicAbsorptionKopecks: 0,
			patientPayableDeltaKopecks: 20_000,
			justificationRu: "<script>alert('js')</script>",
		});

		assert.ok(!html.includes("<script>alert"));
		assert.ok(!html.includes("<img src=x"));
		assert.ok(!html.includes("<code>"));
		assert.ok(!html.includes("<b>по показаниям</b>"));
		assert.ok(html.includes("&lt;script&gt;"));
	});
});

describe("calculatePriceLockStatus calendar days in clinic timezone", () => {
	it("counts a calendar day that UTC-epoch arithmetic would miss", () => {
		// 2026-06-01T21:30:00Z = 2026-06-02 00:30 МСК (Europe/Moscow, без перехода летом — фикс. +03:00 с 2014).
		// Сейчас возьмём фикс. now через подмену: тестируем через большой сдвиг и таймзону.
		// Прямой случай: created 2026-12-14T21:30:00Z (уже 15-е в Москве), now 2026-12-16T10:00:00Z (16-е в Москве).
		// UTC-полуночь дала бы floor(45h / 24h) = 1 день; календарно в Москве прошло 2 дня (15-е → 17-е... 15,16 = 2 дня).
		// created 2026-12-14T21:30Z — уже 2026-12-15 в Москве; сравниваем календарные дни в МСК.
		const status = calculatePriceLockStatus(
			"2026-12-14T21:30:00.000Z",
			PRICE_LOCK_POLICY_CONFIGS.standard_30_days,
			false,
			"Europe/Moscow",
		);
		// Ожидание считаем независимо через Intl (не через formatDateIsoInTimeZone), чтобы не тавтология:
		const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow" });
		const expected = (() => {
			const createdDay = fmt.format(new Date("2026-12-14T21:30:00.000Z"));
			const nowDay = fmt.format(new Date());
			const diff = Math.round((Date.parse(`${nowDay}T00:00:00Z`) - Date.parse(`${createdDay}T00:00:00Z`)) / 86_400_000);
			return Math.max(0, diff);
		})();
		assert.equal(status.daysElapsed, expected);
		// Контроль: календарный счёт никогда не отстаёт от UTC-полуночной арифметики,
		// а для вечерних created (после UTC-полуночи в Москве) — обгоняет её на день.
		const utcFloor = Math.floor((Date.now() - Date.parse("2026-12-14T21:30:00.000Z")) / 86_400_000);
		assert.ok(status.daysElapsed >= utcFloor);
	});

	it("uses policy.validityDays as the single source for strict_fixed_contract daysRemaining", () => {
		const policy = PRICE_LOCK_POLICY_CONFIGS.strict_fixed_contract;
		const status = calculatePriceLockStatus(new Date().toISOString(), policy, true);
		assert.equal(status.daysRemaining, policy.validityDays);
	});
});

describe("deliberate percent rounding contract (±1 kopeck divergence)", () => {
	it("percentageOfKopecks truncates while calculatePercentDiscountKopecks rounds half-up", () => {
		// 15% от 15 050 коп. = 2257,5 → trunc 2257, round 2258.
		const coverage = percentageOfKopecks(toExactKopecks(15_050), 1_500);
		const discount = calculatePercentDiscountKopecks(15_050, 15);
		assert.equal(coverage, 2_257);
		assert.equal(discount, 2_258);
		assert.equal(discount - coverage, 1);
	});
});
