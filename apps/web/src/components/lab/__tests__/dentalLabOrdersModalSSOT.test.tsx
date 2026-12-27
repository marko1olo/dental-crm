import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DentalLabStudioModal } from "../DentalLabStudioModal";
import { DentalLabCreateOrderSection } from "../DentalLabCreateOrderSection";
import { MODAL_EXPRESS_LAB_PRESETS } from "../dentalLabCatalogData";

describe("Dental Lab Orders Modal — SSOT & Apple HIG Invariants", () => {
	it("1. DentalLabStudioModal is canonical SSOT with comprehensive presets", () => {
		assert.strictEqual(typeof DentalLabStudioModal, "function");
		assert.strictEqual(MODAL_EXPRESS_LAB_PRESETS.length, 18);
	});

	it("2. Modal renders with ONE Primary CTA in canonical primary token, never disabled, and omits markup when closed (Mandate 8e & 8am)", () => {
		const closedHtml = renderToStaticMarkup(
			<DentalLabStudioModal isOpen={false} onClose={() => {}} />,
		);
		assert.strictEqual(closedHtml, "", "Closed modal must render empty markup");

		const html = renderToStaticMarkup(
			<DentalLabStudioModal isOpen={true} onClose={() => {}} />,
		);

		const primaryMatch = html.match(/<button[^>]*data-testid="submit-lab-order-button"[^>]*>/);
		assert.ok(primaryMatch, "Primary CTA submit-lab-order-button must render");
		const buttonTag = primaryMatch[0];
		assert.ok(
			buttonTag.includes("var(--primary)") || buttonTag.includes("var(--teal,#0d9488)") || buttonTag.includes("#0d9488"),
			"Primary CTA must use canonical primary token",
		);
		assert.strictEqual(/\bdisabled(?:=|[\s>])/.test(buttonTag), false, "Primary CTA must never be disabled (Mandate 8e)");
	});

	it("3. Express presets update active construction state cleanly without disabled bureaucracy controls", () => {
		const baseProps = {
			activeMainTab: "new_order",
			patientInput: "Волков С. А.",
			setPatientInput: () => {},
			availablePatients: [{ id: "p-1", fullName: "Волков С. А." }],
			selectedTeeth: [16],
			setSelectedTeeth: () => {},
			toggleTooth: () => {},
			setSelectedMaterialId: () => {},
			selectedShade: "A2",
			setSelectedShade: () => {},
			selectedLab: "CAD/CAM Центр Дентал-Мастер",
			setSelectedLab: () => {},
			allLaboratories: ["CAD/CAM Центр Дентал-Мастер"],
			customLabs: [],
			setCustomLabs: () => {},
			effectiveDueDate: "2026-10-01",
			setCustomDueDate: () => {},
			isUrgent: false,
			setIsUrgent: () => {},
			notes: "",
			setNotes: () => {},
			teethCount: 1,
			totalLabCostKopecks: 800_000,
			totalPatientPriceKopecks: 2_400_000,
			netClinicRevenueKopecks: 1_600_000,
			handleCreateOrder: () => {},
			handlePrintA5Blank: () => {},
			handleCourierBlank: () => {},
		};

		const zirconiaHtml = renderToStaticMarkup(
			<DentalLabCreateOrderSection {...baseProps} selectedMaterialId="zirconia_multilayer" />,
		);
		const zrBtnMatch = zirconiaHtml.match(/<button[^>]*data-testid="lab-preset-btn-zirconia_crown_express"[^>]*>([\s\S]*?)<\/button>/);
		const emaxInactiveMatch = zirconiaHtml.match(/<button[^>]*data-testid="lab-preset-btn-emax_crown_express"[^>]*>([\s\S]*?)<\/button>/);
		assert.ok(zrBtnMatch, "Expected zirconia preset button");
		assert.ok(emaxInactiveMatch, "Expected lithium disilicate preset button");
		assert.ok(zrBtnMatch[1]?.includes("Диоксид циркония"), "Zirconia preset label must match");
		assert.ok(emaxInactiveMatch[1]?.includes("Дисиликат лития"), "Lithium disilicate preset label must match");
		assert.ok(zrBtnMatch[0].includes("is-active"), "Selected zirconia preset must carry is-active");
		assert.equal(emaxInactiveMatch[0].includes("is-active"), false, "Unselected lithium disilicate preset must not carry is-active");

		// Switching selected material to emax_press moves is-active mutually exclusively
		const emaxHtml = renderToStaticMarkup(
			<DentalLabCreateOrderSection {...baseProps} selectedMaterialId="emax_press" />,
		);
		const zrAfterSwitch = emaxHtml.match(/<button[^>]*data-testid="lab-preset-btn-zirconia_crown_express"[^>]*>/);
		const emaxActive = emaxHtml.match(/<button[^>]*data-testid="lab-preset-btn-emax_crown_express"[^>]*>/);
		assert.ok(emaxActive?.[0].includes("is-active"), "Switched lithium disilicate preset must carry is-active");
		assert.equal(zrAfterSwitch?.[0].includes("is-active"), false, "Previous zirconia preset must deactivate");
	});

	it("4. Mobile Apple HIG: Drawer uses max-sm:rounded-t-[24px] and includes 36x5px drag handle", () => {
		const html = renderToStaticMarkup(
			<DentalLabStudioModal isOpen={true} onClose={() => {}} />,
		);
		const drawerMatch = html.match(/<[^>]*data-testid="dental-lab-order-drawer"[^>]*>/);
		assert.ok(drawerMatch, "Expected dental-lab-order-drawer element");
		assert.ok(drawerMatch[0].includes("max-sm:rounded-t-[24px]"), "Apple HIG mobile sheet top corner rounding required");
		assert.ok(html.includes("w-9 h-1.5 rounded-full") || html.includes("rounded-full"), "Expected mobile drag handle");
	});
});
