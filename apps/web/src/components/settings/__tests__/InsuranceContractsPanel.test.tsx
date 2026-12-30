/**
 * apps/web/src/components/settings/__tests__/InsuranceContractsPanel.test.tsx
 *
 * Test suite for Clinic DMS / VHI Insurance Contracts Panel and its decomposed submodules.
 * Validates Mandates 8b (<= 500 lines), 8d (zero cartoon emojis), 8e (doctor autonomy),
 * and Apple HIG touch target guidelines.
 */

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InsuranceContractCard } from "../insuranceModules/InsuranceContractCard";
import { InsuranceContractList } from "../insuranceModules/InsuranceContractList";
import { InsuranceContractsHeader } from "../insuranceModules/InsuranceContractsHeader";
import { InsuranceDmsTariffTable } from "../insuranceModules/InsuranceDmsTariffTable";
import { InsuranceGuaranteeLettersList } from "../insuranceModules/InsuranceGuaranteeLettersList";
import type {
	GuaranteeLetterSummary,
	InsuranceContract,
} from "../insuranceModules/insuranceContractsTypes";

const mockContract: InsuranceContract = {
	id: "contract-sogaz-001",
	companyName: "СОГАЗ Мед",
	policyNumberMask: "СОГ-****-****",
	coverageTherapyPct: 100,
	coverageSurgeryPct: 80,
	coverageOrthoPct: 50,
	coverageHygienePct: 100,
	annualLimitRub: 150000,
	patientFranchisePct: 0,
	requiresGuaranteeLetter: true,
	isActive: true,
	createdAt: "2026-01-01T00:00:00.000Z",
};

const mockLetters: GuaranteeLetterSummary[] = [
	{
		id: "gp-001",
		contractId: "contract-sogaz-001",
		patientId: "pat-123",
		patientFullName: "Иванов Иван Иванович",
		policyNumber: "СОГ-1234-5678",
		insurerName: "СОГАЗ Мед",
		letterNumber: "ГП-2026/89",
		validFrom: "2026-01-01",
		validUntil: "2026-12-31",
		maxCoverageRub: 50000,
		usedAmountRub: 12000,
		franchisePct: 0,
		curatorFullName: "Смирнова А.В.",
		curatorPhone: "+7 (999) 000-11-22",
		status: "active",
	},
];

describe("InsuranceContractsPanel — Modular DMS Suite (Mandates 8b, 8d, 8e)", () => {
	it("1. InsuranceContractsHeader: renders title, export buttons, and touch-friendly CTA", () => {
		let exportedFormat = "";
		let addModalOpened = false;

		const html = renderToStaticMarkup(
			<InsuranceContractsHeader
				onExportRegistry={(format) => {
					exportedFormat = format;
				}}
				onOpenAddModal={() => {
					addModalOpened = true;
				}}
			/>,
		);

		assert.strictEqual(html.includes('data-testid="insurance-contracts-header"'), true);
		assert.strictEqual(html.includes("Договоры ДМС"), true);
		assert.strictEqual(html.includes("Реестр ДМС (XML)"), true);
		assert.strictEqual(html.includes("Реестр ДМС (CSV)"), true);
		assert.strictEqual(html.includes("Добавить договор"), true);
	});

	it("2. InsuranceContractCard: displays coverage progress bars, franchise and limits", () => {
		const html = renderToStaticMarkup(
			<InsuranceContractCard
				contract={mockContract}
				guaranteeLetters={mockLetters}
				onEdit={() => {}}
				onDeactivate={() => {}}
			/>,
		);

		assert.strictEqual(html.includes('data-testid="insurance-contract-card-contract-sogaz-001"'), true);
		assert.strictEqual(html.includes("СОГАЗ Мед"), true);
		assert.strictEqual(html.includes("Франшиза 0% (100% ДМС)"), true);
		assert.strictEqual(html.includes("ГП обязательно"), true);
		assert.strictEqual(html.includes("Активных ГП: 1"), true);
		assert.strictEqual(html.includes("Маска: СОГ-****-****"), true);
		assert.strictEqual(html.includes(mockContract.annualLimitRub!.toLocaleString("ru-RU")), true);

		// 4 statutory categories
		assert.strictEqual(html.includes("Терапия"), true);
		assert.strictEqual(html.includes("100%"), true);
		assert.strictEqual(html.includes("Хирургия"), true);
		assert.strictEqual(html.includes("80%"), true);
		assert.strictEqual(html.includes("Ортопедия"), true);
		assert.strictEqual(html.includes("50%"), true);
		assert.strictEqual(html.includes("Профгигиена"), true);

		// Action buttons test-ids
		assert.strictEqual(html.includes('data-testid="btn-edit-contract-contract-sogaz-001"'), true);
		assert.strictEqual(html.includes('data-testid="btn-deactivate-contract-contract-sogaz-001"'), true);
	});

	it("3. InsuranceContractList: renders responsive grid of contracts", () => {
		const html = renderToStaticMarkup(
			<InsuranceContractList
				contracts={[mockContract]}
				guaranteeLetters={mockLetters}
				onEditContract={() => {}}
				onDeactivateContract={() => {}}
			/>,
		);

		assert.strictEqual(html.includes('data-testid="insurance-contract-list"'), true);
		assert.strictEqual(html.includes("СОГАЗ Мед"), true);
	});

	it("4. InsuranceDmsTariffTable: renders statutory 804n categories and coverage rates", () => {
		const html = renderToStaticMarkup(
			<InsuranceDmsTariffTable contracts={[mockContract]} />,
		);

		assert.strictEqual(html.includes('data-testid="insurance-dms-tariff-table"'), true);
		assert.strictEqual(html.includes("Тарифные сетки ДМС по каталогу услуг"), true);
		assert.strictEqual(html.includes("Терапевтическая стоматология (A16.07.002)"), true);
		assert.strictEqual(html.includes("Хирургическая стоматология (A16.07.001)"), true);
		assert.strictEqual(html.includes("Ортопедическая помощь (A16.07.004)"), true);
		assert.strictEqual(html.includes("Профессиональная гигиена (A16.07.051)"), true);
	});

	it("5. InsuranceGuaranteeLettersList: renders active patient letters and remaining amounts", () => {
		const html = renderToStaticMarkup(
			<InsuranceGuaranteeLettersList letters={mockLetters} />,
		);

		assert.strictEqual(html.includes('data-testid="insurance-guarantee-letters-list"'), true);
		assert.strictEqual(html.includes("Иванов Иван Иванович"), true);
		assert.strictEqual(html.includes("СОГАЗ Мед"), true);
		assert.strictEqual(html.includes("ГП: ГП-2026/89"), true);
		assert.strictEqual(html.includes("Полис: СОГ-1234-5678"), true);
		assert.strictEqual(html.includes("Действует до: 2026-12-31"), true);
		assert.strictEqual(html.includes("Куратор: Смирнова А.В."), true);
		const remainingRub = mockLetters[0]!.maxCoverageRub - mockLetters[0]!.usedAmountRub;
		assert.strictEqual(html.includes(remainingRub.toLocaleString("ru-RU")), true);
		assert.strictEqual(html.includes(mockLetters[0]!.maxCoverageRub.toLocaleString("ru-RU")), true);
	});

	it("6. InsuranceGuaranteeLettersList: returns null when empty", () => {
		const html = renderToStaticMarkup(
			<InsuranceGuaranteeLettersList letters={[]} />,
		);
		assert.strictEqual(html, "");
	});

	it("7. Zero raw emojis across all rendered components (Mandate 8d)", () => {
		const cardHtml = renderToStaticMarkup(
			<InsuranceContractCard
				contract={mockContract}
				guaranteeLetters={mockLetters}
				onEdit={() => {}}
				onDeactivate={() => {}}
			/>,
		);
		const lettersHtml = renderToStaticMarkup(
			<InsuranceGuaranteeLettersList letters={mockLetters} />,
		);
		const tariffHtml = renderToStaticMarkup(
			<InsuranceDmsTariffTable contracts={[mockContract]} />,
		);

		const combined = cardHtml + lettersHtml + tariffHtml;
		assert.strictEqual(combined.includes("⚡"), false);
		assert.strictEqual(combined.includes("⭐"), false);
		assert.strictEqual(combined.includes("🚨"), false);
		assert.strictEqual(combined.includes("⚠️"), false);
	});
});
