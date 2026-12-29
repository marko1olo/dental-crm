import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findDiscountLimitViolation } from "../../routes/invoiceRoutes/helpers/invoiceComplianceChecks.js";
import type {
	CatalogRow,
	GenerateInvoiceItemInput,
	TreatmentPlanItemRow,
} from "../../routes/invoiceRoutes/types.js";

function makeCatalogRow(overrides: Partial<CatalogRow>): CatalogRow {
	return {
		id: "srv-default",
		organizationId: "org-test",
		code: "CLINIC-1",
		order804nCode: null,
		title: "Базовая услуга",
		aliases: [],
		category: "hygiene",
		specialty: "universal",
		basePriceRub: 2500,
		durationMinutes: 30,
		taxDeductible: true,
		active: true,
		priceKopecks: 250_000,
		...overrides,
	};
}

function makeInvoiceItem(overrides: Partial<GenerateInvoiceItemInput>): GenerateInvoiceItemInput {
	return {
		nameRu: "Услуга",
		surfaces: [],
		quantity: 1,
		resolutionPolicy: "LOCK_ORIGINAL_PRICE",
		...overrides,
	};
}

describe("invoiceComplianceChecks.findDiscountLimitViolation (Batch66)", () => {
	it("matches catalog order804nCode trimmed and case-insensitively", () => {
		const catalogRows: CatalogRow[] = [
			makeCatalogRow({
				id: "srv-hyg",
				code: "CLINIC-HYG",
				order804nCode: "A16.07.020",
				title: "Профессиональный скейлинг",
				basePriceRub: 2500,
				priceKopecks: 250_000,
			}),
		];

		const withinLimit = findDiscountLimitViolation(
			[
				makeInvoiceItem({
					code804n: " a16.07.020 ",
					nameRu: "Другое название в наряде",
					discountRub: 2500,
				}),
			],
			catalogRows,
			[],
		);
		assert.equal(withinLimit, null, "100% discount matching order804nCode with whitespace/lowercase must be allowed");

		const exceeded = findDiscountLimitViolation(
			[
				makeInvoiceItem({
					code804n: " a16.07.020 ",
					nameRu: "Скейлинг",
					discountRub: 2500.01,
				}),
			],
			catalogRows,
			[],
		);
		assert.deepEqual(exceeded, {
			nameRu: "Скейлинг",
			discountRub: 2500.01,
			lineGrossRub: 2500,
		});
	});

	it("matches catalog code with mixed case and whitespace and respects quantity kopecks boundary", () => {
		const catalogRows: CatalogRow[] = [
			makeCatalogRow({
				id: "srv-anes",
				code: " B01.003.004.005 ",
				title: "Анестезия",
				basePriceRub: 1200.5,
				priceKopecks: 120_050,
			}),
		];

		assert.equal(
			findDiscountLimitViolation(
				[
					makeInvoiceItem({
						code804n: "b01.003.004.005",
						nameRu: "Иная формулировка",
						quantity: 2,
						discountRub: 2401,
					}),
				],
				catalogRows,
				[],
			),
			null,
		);

		const overByOneKopeck = findDiscountLimitViolation(
			[
				makeInvoiceItem({
					code804n: "b01.003.004.005",
					nameRu: "Анестезия",
					quantity: 2,
					discountRub: 2401.01,
				}),
			],
			catalogRows,
			[],
		);
		assert.deepEqual(overByOneKopeck, {
			nameRu: "Анестезия",
			discountRub: 2401.01,
			lineGrossRub: 2401,
		});
	});

	it("matches trimmed title case-insensitively and avoids false empty-title match", () => {
		const catalogRows: CatalogRow[] = [
			makeCatalogRow({ id: "srv-empty-title", code: "EMPTY", title: "   ", basePriceRub: 5000 }),
			makeCatalogRow({ id: "srv-clean", code: "CLEAN", title: "  Чистка  ", basePriceRub: 3000 }),
		];

		assert.equal(
			findDiscountLimitViolation(
				[makeInvoiceItem({ nameRu: "чистка", discountRub: 3000 })],
				catalogRows,
				[],
			),
			null,
		);

		const blankNameViolation = findDiscountLimitViolation(
			[makeInvoiceItem({ nameRu: "   ", discountRub: 100 })],
			catalogRows,
			[],
		);
		assert.deepEqual(blankNameViolation, {
			nameRu: "   ",
			discountRub: 100,
			lineGrossRub: 0,
		});
	});

	it("preserves price precedence over catalog when explicit or plan item price is provided", () => {
		const catalogRows: CatalogRow[] = [
			makeCatalogRow({
				id: "srv-crown",
				code: "CLINIC-CR",
				order804nCode: "A16.07.004",
				title: "Коронка",
				basePriceRub: 1000,
			}),
		];
		const planItems: TreatmentPlanItemRow[] = [
			{
				id: "pi-1",
				organizationId: "org-test",
				planId: "plan-1",
				stageId: null,
				toothNumber: 16,
				priceId: "srv-crown",
				name: "Коронка",
				quantity: 1,
				price: "4000.00",
				discount: "0.00",
				priceKopecks: 400_000n,
				discountKopecks: 0n,
				phase: 1,
				isBundle: false,
				commissionAmount: "0.00",
				commissionKopecks: 0n,
				doctorId: null,
				createdAt: new Date("2026-01-01T00:00:00.000Z"),
			},
		];

		assert.equal(
			findDiscountLimitViolation(
				[
					makeInvoiceItem({
						itemId: "pi-1",
						code804n: " a16.07.004 ",
						nameRu: "Коронка",
						discountRub: 4000,
					}),
				],
				catalogRows,
				planItems,
			),
			null,
		);
		assert.deepEqual(
			findDiscountLimitViolation(
				[
					makeInvoiceItem({
						itemId: "pi-1",
						effectiveUnitPriceRub: 2000,
						code804n: " a16.07.004 ",
						nameRu: "Коронка",
						discountRub: 2500,
					}),
				],
				catalogRows,
				planItems,
			),
			{
				nameRu: "Коронка",
				discountRub: 2500,
				lineGrossRub: 2000,
			},
		);
	});
});
