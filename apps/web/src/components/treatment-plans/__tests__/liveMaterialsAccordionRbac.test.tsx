/**
 * liveMaterialsAccordionRbac.test.tsx — Сквозные проверки монтирования
 * TreatmentPlanStageMaterialsAccordion в ЖИВЫХ экранах StudioTiersAndStagesTab и TreatmentPlansTab.
 *
 * Проверяется:
 * 1. RBAC 8n (analytics.pnl): doctor (в многокресельной клинике), registrar, curator -> 0px в DOM.
 * 2. owner, accountant, head_doctor (и solo_doctor) -> видят себестоимость, маржу,
 *    "Нет на складе", "Списание в минус разрешено".
 *    Наёмный doctor в one_chair -> 0px в DOM (fail-closed паритет с ExecutiveDashboard и AnalyticsHeaderBar).
 * 3. Express-режим в StudioTiersAndStagesTab не светит себестоимость пациенту даже под owner.
 * 4. Адаптер инвентаря не подменяет отсутствующую цену на 0 ₽; serviceCode-этапы находят нормы.
 * 5. Копирайт-хвосты Roadmap R3: "Не хватает материалов" и "с учётом".
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { toExactKopecks } from "@dental/shared";
import {
	StageMaterialsAccordionItem,
	adaptInventoryStoreItemsToLookup,
	canViewStageMaterialEconomics,
	computeStageMaterialSummary,
	normalizeStageForMaterialCalculations,
} from "../StageMaterialsAccordionSection";
import { StudioTiersAndStagesTab } from "../studioTabs/StudioTiersAndStagesTab";
import { TreatmentPlanStageHeader } from "../TreatmentPlanStageHeader";
import { StudioInstallmentTab } from "../studioTabs/StudioInstallmentTab";
import { TreatmentPlansTab } from "../../patients/tabs/TreatmentPlansTab";
import type { TreatmentPlanStage, TreatmentPlanTier } from "../treatmentPlanTypes";
import type { InventoryItemLookup } from "../materialEngine/inventoryMatching";
import type { PatientGeneralInfo } from "../../patients/tabs/PatientGeneralInfoTab";

const testPatient: PatientGeneralInfo = {
	id: "pat-live-mat-1",
	fullName: "Тестовый Пациент",
	birthDate: "1990-01-10",
	gender: "male",
	phone: "+7 999 000-00-01",
	cardNumber: "K-777",
	balanceRub: 0,
	patientBalanceRub: 0,
	status: "active",
	branchId: "branch-1",
	createdDate: "2025-01-01",
	address: "г. Москва",
	firstVisitDate: "2025-01-01",
	lastVisitDate: "2025-01-01",
	totalVisits: 1,
};

const cariesStage: TreatmentPlanStage = {
	id: "stage-live-caries-1",
	stageNumber: 1,
	stageKind: "stage_1_therapy",
	title: "Этап 1: Терапия",
	subtitle: "Лечение кариеса",
	clinicalGoal: "Санация",
	totalRub: 6500,
	totalKopecks: toExactKopecks(650000),
	estimatedVisits: 1,
	estimatedWeeks: 1,
	status: "agreed",
	items: [
		{
			id: "item-caries-16",
			toothNumber: 16,
			serviceCode: "A16.07.002.010",
			code804n: "A16.07.002.010",
			name: "Восстановление зуба пломбой светового отверждения",
			category: "Терапия",
			priceRub: 6500,
			unitPriceRub: 6500,
			discountRub: 0,
			quantity: 1,
			stageKind: "stage_1_therapy",
			isCompleted: false,
		},
	],
};

const serviceCodeOnlyStage: TreatmentPlanStage = {
	...cariesStage,
	id: "stage-svc-only",
	items: [
		{
			id: "item-svc-only-16",
			toothNumber: 16,
			serviceCode: "A16.07.002.010",
			name: "Пломба из светового композита",
			category: "Терапия",
			priceRub: 6500,
			unitPriceRub: 6500,
			discountRub: 0,
			quantity: 1,
			stageKind: "stage_1_therapy",
			isCompleted: false,
		},
	],
};

const unmappedStage: TreatmentPlanStage = {
	...cariesStage,
	id: "stage-unmapped",
	items: [
		{
			id: "item-unmapped-1",
			serviceCode: "CUSTOM-NO-NORM",
			code804n: "CUSTOM-NO-NORM",
			name: "Авторская консультация",
			category: "Консультация",
			priceRub: 2000,
			unitPriceRub: 2000,
			discountRub: 0,
			quantity: 1,
			stageKind: "stage_custom",
			isCompleted: false,
		},
	],
};

const zeroStockInventory: readonly InventoryItemLookup[] = [
	{
		id: "inv-composite-zero",
		name: "Нанокомпозит светоотверждаемый",
		stockQuantity: 0,
		unitCostKopecks: toExactKopecks(130000),
	},
];

const sampleTier: TreatmentPlanTier = {
	tierId: "optimum",
	title: "Оптимум",
	subtitle: "Стандартный протокол",
	isRecommended: true,
	totalRub: 6500,
	totalKopecks: toExactKopecks(650000),
	warrantyYears: 3,
	stages: [cariesStage],
};

function renderStudioTab(params: {
	readonly userRole: "owner" | "accountant" | "head_doctor" | "doctor" | "registrar" | "curator";
	readonly clinicMode?: string | null;
	readonly isExpressMode?: boolean;
	readonly stage?: TreatmentPlanStage;
	readonly inventoryItems?: readonly InventoryItemLookup[];
	readonly canViewMaterialsEconomics?: boolean;
	readonly initialMaterialsExpanded?: boolean;
}): string {
	const stage = params.stage ?? cariesStage;
	const tier: TreatmentPlanTier = { ...sampleTier, stages: [stage] };
	return renderToStaticMarkup(
		<StudioTiersAndStagesTab
			computedTiers={[tier]}
			activeTier={tier}
			selectedTierId="optimum"
			onSelectTierId={() => {}}
			expandedStageId={stage.id ?? null}
			onToggleExpandStage={() => {}}
			onSelectDiagnosisPreset={() => {}}
			onResetToCanonical={() => {}}
			isExpressMode={params.isExpressMode ?? false}
			userRole={params.userRole}
			clinicMode={params.clinicMode}
			canViewMaterialsEconomics={params.canViewMaterialsEconomics}
			inventoryItems={params.inventoryItems}
			initialMaterialsExpanded={params.initialMaterialsExpanded}
		/>,
	);
}

describe("Live materials accordion RBAC & helpers", () => {
	it("enforces analytics.pnl matrix across multi-chair and solo clinic modes", () => {
		for (const allowed of ["owner", "manager", "head_doctor", "accountant"]) {
			assert.equal(canViewStageMaterialEconomics(allowed, "small_clinic"), true);
			assert.equal(canViewStageMaterialEconomics(allowed, null), true);
		}
		for (const denied of [
			"doctor",
			"registrar",
			"curator",
			"admin",
			"senior_admin",
			"assistant",
			"marketer",
			"call_center",
		]) {
			assert.equal(
				canViewStageMaterialEconomics(denied, "small_clinic"),
				false,
				`${denied} must not see materials cost in multi-chair clinic`,
			);
			assert.equal(
				canViewStageMaterialEconomics(denied, null),
				false,
				`${denied} must fail closed when clinicMode is null`,
			);
		}
		assert.equal(canViewStageMaterialEconomics("doctor", "solo_doctor"), true);
		assert.equal(canViewStageMaterialEconomics("doctor", "one_chair"), false);
		assert.equal(canViewStageMaterialEconomics("owner", "one_chair"), true);
		assert.equal(canViewStageMaterialEconomics("registrar", "solo_doctor"), false);
		assert.equal(canViewStageMaterialEconomics("doctor", "small_clinic", true), true);
		assert.equal(canViewStageMaterialEconomics("owner", "small_clinic", false), false);
	});

	it("normalizes serviceCode-only stages and preserves explicit zero kopecks", () => {
		const normalizedZero = normalizeStageForMaterialCalculations({
			...serviceCodeOnlyStage,
			totalRub: 9999,
			totalKopecks: toExactKopecks(0),
		});
		assert.equal(normalizedZero.totalKopecks, 0);
		assert.equal(normalizedZero.items[0]?.code804n, "A16.07.002.010");

		const summary = computeStageMaterialSummary(serviceCodeOnlyStage, zeroStockInventory);
		assert.ok(summary.items.length > 0, "serviceCode fallback must resolve material norms");
		assert.equal(summary.hasDeficit, true);
	});

	it("adapts inventory store items without forging 0 kopecks from missing cost", () => {
		const adapted = adaptInventoryStoreItemsToLookup([
			{
				id: "inv-kopecks",
				name: "Анестетик",
				stockQuantity: 10,
				criticalThreshold: 2,
				unitCostKopecks: 21550,
				unitCostRub: 999,
			},
			{
				id: "inv-zero-kopecks",
				name: "Образец",
				stockQuantity: 2,
				criticalThreshold: 0,
				unitCostKopecks: 0,
			},
			{
				id: "inv-priced",
				name: "Композит",
				stockQuantity: 4,
				criticalThreshold: 1,
				unitCostRub: 123.45,
			},
			{
				id: "inv-unpriced",
				name: "Гель",
				stockQuantity: 0,
				criticalThreshold: 2,
			},
		]);
		assert.equal(adapted[0]?.unitCostKopecks, 21550);
		assert.equal(adapted[1]?.unitCostKopecks, 0);
		assert.equal(adapted[2]?.unitCostKopecks, 12345);
		assert.equal(adapted[3]?.unitCostKopecks, undefined);
		assert.equal(adapted[3]?.stockQuantity, 0);
	});

	it("shows 'Цена не указана' and '—' margin when inventory has no purchase prices", () => {
		const html = renderStudioTab({
			userRole: "owner",
			clinicMode: "small_clinic",
			inventoryItems: [],
			initialMaterialsExpanded: true,
		});
		assert.ok(html.includes("Цена не указана"));
		assert.ok(html.includes("Цена за ед."));
		assert.equal(html.includes("Уч. цена"), false);
		assert.ok(html.includes("· зуб 16"));
		assert.equal(html.includes("(зуб 16)"), false);
		assert.ok(html.includes('aria-expanded="true"'));
		assert.ok(html.includes('data-testid="materials-accordion-chevron"'));
		assert.ok(html.includes("не указана закупочная цена у 7 позиций"));
		assert.ok(html.includes("7 позиций без цены"));
		assert.ok(html.includes("Склад не связан"));
		assert.equal(html.includes("1\u00A0250,00"), false, "Must never leak hardcoded norm default cost");
	});

	it("renders 0px in live StudioTiersAndStagesTab for doctor/registrar/curator in multi-chair clinic", () => {
		for (const role of ["doctor", "registrar", "curator"] as const) {
			const html = renderStudioTab({ userRole: role, clinicMode: "small_clinic" });
			assert.equal(html.includes("toggle-materials-accordion-btn"), false, `${role} must have 0 accordion nodes`);
			assert.equal(html.includes("stage-materials-economics-"), false, `${role} must have 0 wrapper nodes`);
			assert.equal(html.includes("Расход материалов и себестоимость"), false);
			assert.equal(html.includes("Себестоимость:"), false);
			assert.equal(html.includes("Маржа:"), false);
		}
	});

	it("renders materials accordion with deficit and negative-stock notice in StudioTiersAndStagesTab for owner/accountant/head_doctor", () => {
		for (const role of ["owner", "accountant", "head_doctor"] as const) {
			const html = renderStudioTab({
				userRole: role,
				clinicMode: "small_clinic",
				inventoryItems: zeroStockInventory,
				initialMaterialsExpanded: true,
			});
			assert.ok(html.includes("toggle-materials-accordion-btn"), `${role} must see accordion`);
			assert.ok(html.includes("Расход материалов и себестоимость"));
			assert.ok(html.includes("Себестоимость:"));
			assert.ok(html.includes("Маржа:"));
			assert.ok(html.includes("Нет на складе (0 г)"));
			assert.ok(
				html.includes(
					"Некоторых материалов не хватает на складе — списание в минус разрешено, приём не блокируется.",
				),
			);
		}
	});

	it("hides materials economics in Express presentation mode and for unmapped stages", () => {
		const expressHtml = renderStudioTab({
			userRole: "owner",
			clinicMode: "small_clinic",
			isExpressMode: true,
		});
		assert.equal(expressHtml.includes("toggle-materials-accordion-btn"), false);

		const unmappedHtml = renderStudioTab({
			userRole: "owner",
			clinicMode: "small_clinic",
			stage: unmappedStage,
		});
		assert.equal(unmappedHtml.includes("toggle-materials-accordion-btn"), false);
		assert.equal(unmappedHtml.includes("stage-materials-economics-"), false);
	});

	it("renders RBAC-gated materials summary in live TreatmentPlansTab without extra Primary CTA", () => {
		const planDto = {
			id: "plan-live-mat-1",
			patientId: testPatient.id,
			name: "Терапевтический план",
			status: "approved",
			totalPrice: 6500,
			createdAt: "2026-12-01T10:00:00.000Z",
			stages: [{ stageOrder: 1, stageName: "Терапия", completionPercentage: 0 }],
			items: [
				{
					id: "item-1",
					toothNumber: 16,
					priceId: "A16.07.002.010",
					name: "Восстановление зуба пломбой",
					price: 6500,
					quantity: 1,
					phase: 1,
				},
			],
		};

		for (const deniedRole of ["doctor", "registrar", "curator"] as const) {
			const html = renderToStaticMarkup(
				<TreatmentPlansTab
					patient={testPatient}
					plans={[planDto]}
					userRole={deniedRole}
					clinicMode="small_clinic"
					inventoryItems={zeroStockInventory}
				/>,
			);
			assert.equal(
				html.includes("treatment-plan-materials-economics-section"),
				false,
				`${deniedRole} must get 0px materials section`,
			);
			assert.equal(html.includes("Себестоимость:"), false);
		}

		for (const allowedRole of ["owner", "accountant", "head_doctor"] as const) {
			const html = renderToStaticMarkup(
				<TreatmentPlansTab
					patient={testPatient}
					plans={[planDto]}
					userRole={allowedRole}
					clinicMode="small_clinic"
					inventoryItems={zeroStockInventory}
					initialMaterialsExpanded={true}
				/>,
			);
			assert.ok(html.includes("treatment-plan-materials-economics-section"), `${allowedRole} must see section`);
			assert.ok(html.includes("Расход материалов и себестоимость"));
			assert.ok(html.includes("Нет на складе (0 г)"));
			assert.ok(
				html.includes(
					"Некоторых материалов не хватает на складе — списание в минус разрешено, приём не блокируется.",
				),
			);
			const primaryMatches = html.match(/primary-button/g) ?? [];
			assert.equal(primaryMatches.length, 1, "Must keep strictly 1 Primary CTA");
		}
	});

	it("hydrates real catalog serviceCode/code804n over UUID priceId in live TreatmentPlansTab", () => {
		const uuidPlanDto = {
			id: "plan-uuid-price-id-1",
			patientId: testPatient.id,
			name: "Терапия по каталогу",
			status: "approved",
			totalPrice: 6500,
			createdAt: "2026-12-01T10:00:00.000Z",
			stages: [{ stageOrder: 1, stageName: "Терапия", completionPercentage: 0 }],
			items: [
				{
					id: "item-uuid-1",
					toothNumber: 16,
					priceId: "01945000-0000-7000-8000-000000000abc",
					serviceCode: "A16.07.002.010",
					code804n: "A16.07.002.010",
					name: "Восстановление зуба пломбой",
					price: 6500,
					quantity: 1,
					phase: 1,
				},
			],
		};

		const html = renderToStaticMarkup(
			<TreatmentPlansTab
				patient={testPatient}
				plans={[uuidPlanDto]}
				userRole="owner"
				clinicMode="small_clinic"
				inventoryItems={zeroStockInventory}
				initialMaterialsExpanded={true}
			/>,
		);
		assert.ok(html.includes("treatment-plan-materials-economics-section"));
		assert.ok(html.includes("Расход материалов и себестоимость"));
		assert.ok(html.includes("Нет на складе (0 г)"));
	});

	it("returns null from StageMaterialsAccordionItem when stage has no material norms", () => {
		const html = renderToStaticMarkup(<StageMaterialsAccordionItem stage={unmappedStage} />);
		assert.equal(html, "");
	});

	it("fixes Roadmap R3 copy tails in TreatmentPlanStageHeader and StudioInstallmentTab", () => {
		const headerHtml = renderToStaticMarkup(
			<TreatmentPlanStageHeader
				stage={cariesStage}
				isExpanded={true}
				onToggleExpanded={() => {}}
				currentStatus="agreed"
				isStatusMenuOpen={false}
				setIsStatusMenuOpen={() => {}}
				onSelectStatus={() => {}}
				hasDeficit={true}
				deficitCount={3}
			/>,
		);
		assert.ok(headerHtml.includes("Не хватает материалов (3)"));
		assert.equal(headerHtml.includes("Дефицит ТМЦ"), false);

		const installmentHtml = renderToStaticMarkup(
			<StudioInstallmentTab activeTier={sampleTier} patientName="Тест" />,
		);
		assert.ok(installmentHtml.includes("Фактическая стоимость лечения с учётом вычета:"));
		assert.equal(installmentHtml.includes("с учетом"), false);
	});
});
