import React from "react";
import { renderToString } from "react-dom/server";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasDisabledButtonAttr } from "../../../tests/helpers/htmlButtonAssertions.js";
import { DentalLabStudioModal, CANONICAL_LAB_MATERIALS, addWorkingDaysRu, calcNetRevenueKopecks } from "../DentalLabStudioModal";
import { DentalLabCreateOrderSection } from "../DentalLabCreateOrderSection";
import { DentalLabFinancialGate } from "../DentalLabFinancialGate";
import { checkDentalLabFinancialGate } from "../dentalLabFinancialGateEngine";
import { VisitHeaderQuickTools } from "../../visit/view/visitHeaderModules/VisitHeaderQuickTools";
import { parseFdiTeethString, calculateZtlWageFinancials } from "../dentalLabOrderEngine";

describe("RED TEAM INQUISITOR — Dental Lab & ZTL Orders Consolidation & Mandate 8e/8n/8x Audit", () => {
	it("1. Mandate 8e: DentalLabFinancialGate никогда не блокирует наряд (soft warning only, canSendInOneClick = true)", () => {
		const gateResult = checkDentalLabFinancialGate({
			labOrderPriceKopecks: 2400000,
			paidKopecks: 0,
			minAdvancePercent: 50,
		});

		assert.equal(gateResult.canSendInOneClick, true, "Врач обязан иметь возможность отправить наряд в 1 клик");
		assert.equal(gateResult.isSoftWarning, true, "Финансовое предупреждение строго soft (не блокирует прием)");

		const bannerHtml = renderToString(
			<DentalLabFinancialGate gateResult={gateResult} variant="banner" />,
		);
		assert.ok(
			bannerHtml.includes("data-testid=\"lab-gate-banner-blocked\"") ||
			bannerHtml.includes("data-testid=\"lab-gate-banner-cleared\""),
			"Баннер финансового контроля рендерится как информационный индикатор",
		);
		// Verify no disabled buttons are generated for the gate
		assert.equal(hasDisabledButtonAttr(bannerHtml), false, "Баннер никогда не должен блокировать элементы");
	});

	it("2. Mandate 8e & 8n: DentalLabStudioModal служит единым каноническим SSOT и содержит все ключевые секции", () => {
		const html = renderToString(
			<DentalLabStudioModal
				isOpen={true}
				onClose={() => {}}
				patientId="pat-test-101"
				patientName="Иванов Сергей Павлович"
				doctorName="Д-р Орлов А.В. (Ортопед)"
				initialToothFdi="16"
			/>,
		);

		assert.ok(html.includes("dental-lab-studio-modal-root"), "Модалка рендерится с каноническим data-testid");
		assert.ok(html.includes('data-testid="quick-shades-row"'), "Содержит строку экспресс-оттенков VITA");
		assert.ok(html.includes('data-testid="shade-chip-A2"') && html.includes('data-testid="toggle-full-shade-palette-btn"'), "Содержит чипы оттенков и раскрытие полной шкалы VITA");
		assert.ok(html.includes('data-testid="lab-teeth-summary-chip"') && html.includes(">16<"), "Содержит выбор зубов FDI с переданным зубом 16");
		assert.ok(html.includes('data-testid="toggle-lab-order-extras-btn"') && html.includes("₽"), "Содержит сводку стоимости в спойлере дополнительных параметров");
		assert.ok(
			html.includes("Создать заказ-наряд") ||
				html.includes("Отправить заказ в лабораторию"),
			"Содержит основную кнопку отправки",
		);
		const expandedHtml = renderToString(
			<DentalLabCreateOrderSection
				activeMainTab="new_order"
				patientInput="Иванов Сергей Павлович"
				setPatientInput={() => {}}
				availablePatients={[]}
				selectedTeeth={[16]}
				setSelectedTeeth={() => {}}
				toggleTooth={() => {}}
				selectedMaterialId={CANONICAL_LAB_MATERIALS[0]?.id ?? "zirconia_multilayer"}
				setSelectedMaterialId={() => {}}
				selectedShade="A2"
				setSelectedShade={() => {}}
				selectedLab="Лаборатория"
				setSelectedLab={() => {}}
				allLaboratories={["Лаборатория"]}
				customLabs={[]}
				setCustomLabs={() => {}}
				effectiveDueDate={addWorkingDaysRu(new Date("2026-10-05T10:00:00Z"), 5)}
				setCustomDueDate={() => {}}
				isUrgent={false}
				setIsUrgent={() => {}}
				notes=""
				setNotes={() => {}}
				teethCount={1}
				totalLabCostKopecks={500000}
				totalPatientPriceKopecks={1800000}
				netClinicRevenueKopecks={calcNetRevenueKopecks(1800000, 500000)}
				handleCreateOrder={() => {}}
				handlePrintA5Blank={() => {}}
				handleCourierBlank={() => {}}
				initialShowFullPalette={true}
				initialShowExtras={true}
			/>,
		);
		const plainExpandedHtml = expandedHtml.replace(/<!-- -->/g, "");
		assert.ok(plainExpandedHtml.includes('data-testid="extended-shade-picker-wrapper"'), "Раскрытая палитра VITA рендерится");
		assert.ok(plainExpandedHtml.includes("Себестоимость (1 ед.):"), "Финансовый блок отображает себестоимость");
		assert.ok(plainExpandedHtml.includes("Прайс пациенту:") && plainExpandedHtml.includes("Маржа клиники:"), "Финансовый блок отображает прайс и маржу");
	});

	it("3. Приём врача бесшовно связан с нарядом ЗТЛ у кресла врача", () => {
		const html = renderToString(
			<VisitHeaderQuickTools
				activePatient={null}
				handleOpenLabOrder={() => {}}
				setIsQueueCockpitForced={() => {}}
			/>,
		);

		assert.ok(
			html.includes("btn-visit-lab-order-fast"),
			"VisitHeaderQuickTools содержит кнопку быстрого перехода в наряд ЗТЛ у кресла врача",
		);
		assert.ok(
			html.includes(">ЗТЛ<"),
			"Кнопка наряда имеет компактную врачебную метку ЗТЛ без канцелярита",
		);
		assert.ok(
			html.includes('aria-label="Наряд в ЗТЛ"'),
			"Кнопка наряда сохраняет доступный aria-label",
		);
	});

	it("4. Mandate 8n: Расчет ЗП врача с вычетом себестоимости ЗТЛ из вала без копеечных перекосов", () => {
		const fin = calculateZtlWageFinancials({
			unitsCount: 2,
			patientPriceRub: 25000,
			ztlCostRub: 7000,
			doctorSharePercent: 20,
		});

		// 2 * (25000 - 7000) = 36000 base
		assert.equal(fin.doctorWageBaseRub, 36000, "База для начисления комиссии врача");
		// 36000 * 20% = 7200
		assert.equal(fin.doctorWageRub, 7200, "ЗП врача за вычетом ЗТЛ");
		assert.equal(fin.isBalanced, true, "Баланс копеек соблюден");
	});

	it("5. Защита от дублей и парсинг зубов FDI", () => {
		const teethSingle = parseFdiTeethString("16");
		assert.deepEqual(teethSingle, [16]);

		const teethMultiple = parseFdiTeethString("11, 21, 22");
		assert.deepEqual(teethMultiple, [11, 21, 22]);

		const teethQuadrant = parseFdiTeethString("1.6");
		assert.deepEqual(teethQuadrant, [16]);
	});

	it("6. Honest empty teeth state: zero phantom tooth 16 when selectedTeeth is empty", () => {
		const html = renderToString(
			<DentalLabCreateOrderSection
				activeMainTab="new_order"
				patientInput=""
				setPatientInput={() => {}}
				availablePatients={[]}
				selectedTeeth={[]}
				setSelectedTeeth={() => {}}
				toggleTooth={() => {}}
				selectedMaterialId={CANONICAL_LAB_MATERIALS[0]?.id ?? "zirconia_multilayer"}
				setSelectedMaterialId={() => {}}
				selectedShade="A2"
				setSelectedShade={() => {}}
				selectedLab="Лаборатория"
				setSelectedLab={() => {}}
				allLaboratories={["Лаборатория"]}
				customLabs={[]}
				setCustomLabs={() => {}}
				effectiveDueDate={addWorkingDaysRu(new Date("2026-10-05T10:00:00Z"), 5)}
				setCustomDueDate={() => {}}
				isUrgent={false}
				setIsUrgent={() => {}}
				notes=""
				setNotes={() => {}}
				teethCount={0}
				totalLabCostKopecks={0}
				totalPatientPriceKopecks={0}
				netClinicRevenueKopecks={0}
				handleCreateOrder={() => {}}
				handlePrintA5Blank={() => {}}
				handleCourierBlank={() => {}}
				initialShowTeethGrid={true}
			/>,
		);
		const plain = html.replace(/<!-- -->/g, "");
		const chipStart = plain.indexOf('data-testid="lab-teeth-summary-chip"');
		assert.ok(chipStart >= 0, "Summary chip must render");
		const chipSnippet = plain.slice(chipStart, chipStart + 260);
		assert.ok(chipSnippet.includes("Не выбраны"), "Empty teeth selection must show honest label");
		assert.equal(chipSnippet.includes(">16<"), false, "Empty teeth selection must not show phantom tooth 16");
	});
});
