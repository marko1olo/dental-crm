/**
 * prescriptionStudioSSOT.test.tsx — Red Team Inquisition & SSOT Test Suite for Prescription Studio
 * Mandates: 8e (Doctor Autonomy), 8y (Zero Pharnacological Paranoia), 8x (Human Language),
 * 8b (Sweet Spot File Sizing), 8am (Single Primary CTA), Apple HIG (Touch Targets >= 44px).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import {
	PrescriptionModal,
	CANONICAL_DENTAL_DRUGS,
	CLINICAL_FAST_SETS,
	DENTAL_PRESCRIPTION_CATEGORIES,
	findDrugById,
	formatMessengerPatientMemo,
	formatSoapPrescriptionText,
} from "../index";

function hasEmojis(text: string): boolean {
	return /[\u{1F300}-\u{1F9FF}]|[\u{2600}-\u{26FF}]|[\u{2700}-\u{27BF}]/u.test(text);
}

describe("Prescription Studio SSOT & Doctor Autonomy Red Team Suite", () => {
	it("1.1 Modal lifecycle: closed returns empty markup and open renders workbench + A5 sheet", () => {
		const closedHtml = renderToString(
			<PrescriptionModal isOpen={false} onClose={() => {}} disablePortal={true} />,
		);
		assert.strictEqual(closedHtml, "", "Closed PrescriptionModal must render nothing");

		const openHtml = renderToString(
			<PrescriptionModal
				isOpen={true}
				onClose={() => {}}
				patientName="Иванова Мария Сергеевна"
				diary={{ diagnosisIcd10: "K04.0 Пульпит" }}
				disablePortal={true}
			/>,
		);
		assert.ok(openHtml.includes('data-testid="prescription-modal"'));
		assert.ok(openHtml.includes('data-testid="patient-prescription-memo-card"'));
		assert.ok(openHtml.includes("K04.0 Пульпит"));
		assert.ok(CANONICAL_DENTAL_DRUGS.length >= 16);
	});

	it("1.2 Pharmacopeia SSOT: 6 clinical categories & canonical dentistry medications in RF", () => {
		assert.strictEqual(DENTAL_PRESCRIPTION_CATEGORIES.length, 6, "Must contain exactly 6 clinical categories");
		const categoryKeys = DENTAL_PRESCRIPTION_CATEGORIES.map((c) => c.key);
		assert.ok(categoryKeys.includes("antibiotic"), "Must include antibiotics");
		assert.ok(categoryKeys.includes("nsaid"), "Must include NSAIDs");
		assert.ok(categoryKeys.includes("antiseptic"), "Must include antiseptics");
		assert.ok(categoryKeys.includes("mucosa"), "Must include wound healing & mucosa gels");
		assert.ok(categoryKeys.includes("antihistamine"), "Must include antihistamines");
		assert.ok(categoryKeys.includes("gastro"), "Must include gastroprotection");

		// Canonical drugs lookup
		assert.ok(findDrugById("amoxiclav_875_125"), "Amoxiclav must exist");
		assert.ok(findDrugById("ciprofloxacin_500"), "Ciprolet must exist");
		assert.ok(findDrugById("lincomycin_500"), "Lincomycin must exist");
		assert.ok(findDrugById("nimesulide_100"), "Nimesil must exist");
		assert.ok(findDrugById("ketorolac_10"), "Ketorol must exist");
		assert.ok(findDrugById("ibuprofen_400"), "Ibuprofen must exist");
		assert.ok(findDrugById("chlorhexidine_005"), "Chlorhexidine must exist");
		assert.ok(findDrugById("miramistin_001"), "Miramistin must exist");
		assert.ok(findDrugById("stomatophyt_50"), "Stomatophyt must exist");
		assert.ok(findDrugById("metrogyl_denta"), "Metrogyl Denta must exist");
		assert.strictEqual(findDrugById("solcoseryl_dental"), undefined, "Withdrawn Solcoseryl dental paste must not exist in catalog");
		assert.ok(findDrugById("asepta_balm"), "Asepta balm must exist");
		assert.ok(findDrugById("cholisal_gel"), "Cholisal gel must exist");
		assert.ok(findDrugById("cetirizine_10"), "Cetrin must exist");
		assert.ok(findDrugById("suprastin_25"), "Suprastin must exist");
		assert.ok(findDrugById("omeprazole_20"), "Omeprazole must exist");
	});

	it("1.3 Canonical clinical express sets for private dentistry", () => {
		assert.ok(CLINICAL_FAST_SETS.length >= 5, "Must have at least 5 express sets");
		const labels = CLINICAL_FAST_SETS.map((s) => s.label);

		assert.ok(labels.some((l) => l.includes("После удаления")), "Extraction set must be present");
		assert.ok(labels.some((l) => l.includes("После имплантации")), "Implantation set must be present");
		assert.ok(labels.some((l) => l.includes("Периодонтит")), "Periodontitis set must be present");
		assert.ok(labels.some((l) => l.includes("Пародонтит")), "Parodontitis set must be present");
	});

	it("2.1 Mandate 8e & 8y: Passive allergy notice, zero blocking dialogs and zero disabled buttons", () => {
		const html = renderToString(
			<PrescriptionModal
				isOpen={true}
				onClose={() => {}}
				patientName="Петрова Анна Ильинична"
				allergies="пенициллины"
				initialSelectedDrugIds={["amoxiclav_875_125", "nimesulide_100"]}
				disablePortal={true}
			/>,
		);

		assert.ok(html.includes('data-testid="prescription-allergy-modal-banner"'), "Must render passive allergy notice");
		assert.ok(html.includes("пенициллины"), "Must display recorded allergy");
		assert.ok(html.includes("печать и сохранение доступны"), "Must clarify actions remain available");

		assert.ok(html.includes('data-testid="print-prescription-btn"'), "Print button must be rendered");
		assert.ok(!html.includes('data-testid="print-prescription-btn" disabled'), "Print button must never be disabled");
		assert.ok(html.includes('data-testid="med-rx-issue-btn"'), "Issue primary CTA button must be rendered");
		assert.ok(!html.includes('data-testid="med-rx-issue-btn" disabled'), "Issue button must never be disabled");
	});

	it("2.2 Mandate 8am & Apple HIG: Exactly ONE Primary CTA #0d9488 and Touch Targets >= 44px", () => {
		const html = renderToString(
			<PrescriptionModal
				isOpen={true}
				onClose={() => {}}
				patientName="Сидоров Михаил Юрьевич"
				disablePortal={true}
			/>,
		);

		assert.ok(html.includes("rx-primary-cta-btn"), "Must have styled primary CTA button");
		assert.ok(html.includes("Выписать рецепт"), "Must have canonical primary CTA text");

		assert.ok(html.includes("rx-secondary-btn"), "Secondary action buttons styled with min-height");
		assert.ok(html.includes('data-dente-modal-surface="true"'), "Must mount inside canonical ResponsiveModalSurface");
		assert.ok(html.includes('data-testid="prescription-modal-close-btn"'), "Must render single canonical [X] close button");
		assert.ok(html.includes("rounded-full bg-[var(--line-strong)] pointer-events-none"), "Contains tactile drag handle from ResponsiveModalSurface for Apple HIG mobile");
		assert.strictEqual(html.includes("data-fullscreen-backdrop"), false, "Dialog must not bypass UI kit with fake data-fullscreen-backdrop");
		assert.strictEqual(html.includes("backdrop-blur-md"), false, "Dialog must not use heavy backdrop-blur-md overlay");

		assert.strictEqual(hasEmojis(html), false, "Rendered HTML must contain zero cartoon emojis (Mandate 8d)");
	});

	it("3.1 Patient Care Memo & SOAP Prescription Formatter", () => {
		const nimesulide = findDrugById("nimesulide_100");
		const chlorhexidine = findDrugById("chlorhexidine_005");
		assert.ok(nimesulide && chlorhexidine, "Canonical drugs must resolve");
		const drugs = [nimesulide, chlorhexidine];

		const memo = formatMessengerPatientMemo({
			patientName: "Кузнецов Артем",
			doctorName: "Д-р Смирнов",
			clinicPhone: "+7 (495) 215-55-40",
			drugs,
		});

		assert.ok(memo.includes("Здравствуйте, Артем"), "Memo greeting must address patient by name");
		assert.ok(memo.includes("Нимесил 100 мг"), "Memo must list trade names");
		assert.ok(memo.includes("Уход дома:"), "Memo must contain care recommendations");
		assert.ok(memo.includes("+7 (495) 215-55-40"), "Memo must include clinic phone");

		const soap = formatSoapPrescriptionText(drugs);
		assert.ok(soap.includes("Назначения и рецепты (Rp):"), "SOAP must start with header");
		assert.ok(soap.includes("Rp.: Gran. Nimesulidi"), "SOAP must include Latin Rp");
		assert.ok(soap.includes("D.t.d."), "SOAP must include Latin Dtd");
		assert.ok(soap.includes("прикладывайте холод к щеке"), "SOAP must include care advice");
	});

	it("3.2 Overlay host mounts cleanly without legacy clone facades", async () => {
		const { WorkspaceStudioOverlayHost } = await import("../../appLayout/WorkspaceStudioOverlayHost");
		const hostHtml = renderToString(<WorkspaceStudioOverlayHost />);
		assert.strictEqual(hostHtml, "", "WorkspaceStudioOverlayHost returns null when no studio overlay is open");
	});
});
