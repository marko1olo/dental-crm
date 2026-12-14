import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { EmergencyRescueModal } from "../../emergency/EmergencyRescueModal";
import { OrthodonticsStudioModal } from "../../orthodontics/OrthodonticsStudioModal";
import { AnesthesiaQuickBar } from "../AnesthesiaQuickBar";
import { STANDARD_ANESTHESIA_PRESETS } from "../anesthesiaCatalog";

describe("Wave 40: Doctor Autonomy & Dead-Ends Elimination (Mandates 8e, 8i, 8k, 8n)", () => {
	describe("1. Anesthesia & Emergency Protocols 1-Click Autonomy", () => {
		it("STANDARD_ANESTHESIA_PRESETS contains ultracain_ds_forte workhorse preset", () => {
			const preset = STANDARD_ANESTHESIA_PRESETS.ultracain_ds_forte;
			assert.ok(preset, "ultracain_ds_forte preset must exist");
			assert.equal(preset.drugId, "articaine_1_100k");
			assert.equal(preset.carpulesCount, 1);
			assert.equal(preset.techniqueId, "infiltration");
		});

		it("AnesthesiaQuickBar renders 1-click anesthesia presets and carpule buttons", () => {
			const html = renderToString(
				<AnesthesiaQuickBar
					targetToothNumberFdi={16}
					patientWeightKg={70}
					onApplyAnesthesia={() => {}}
				/>,
			);
			assert.ok(
				html.includes('data-testid="anesthesia-dose-norm-preset"') ||
					html.includes(
						'data-testid="anesthesia-preset-mandibular-infiltration-ultracaine-forte"',
					),
				"Must render 1-click anesthesia preset buttons",
			);
			assert.ok(
				html.includes("Артикаин") || html.includes("Ультракаин"),
				"Must show preset label",
			);
		});

		it("AnesthesiaQuickBar renders carpule stepper [-] [+] and Primary CTA 'В карту'", () => {
			const html = renderToString(
				<AnesthesiaQuickBar
					targetToothNumberFdi={16}
					patientWeightKg={70}
					onApplyAnesthesia={() => {}}
				/>,
			);
			assert.ok(
				html.includes('data-testid="btn-decrease-carpules"'),
				"Must render decrease carpules stepper button",
			);
			assert.ok(
				html.includes('data-testid="btn-increase-carpules"'),
				"Must render increase carpules stepper button",
			);
			assert.ok(
				html.includes('data-testid="selected-carpules-display"'),
				"Must render selected carpules count display",
			);
			assert.ok(
				html.includes('data-testid="btn-apply-anesthesia-to-card"'),
				"Must render Primary CTA 'Применить анестезию' button",
			);
			assert.ok(
				html.includes("Применить анестезию") || html.includes("В карту"),
				"Must show 'Применить анестезию' on Primary CTA button",
			);
		});

		it("EmergencyRescueModal renders 1-click resuscitation and anaphylaxis protocols", () => {
			const html = renderToString(
				<EmergencyRescueModal
					isOpen={true}
					onClose={() => {}}
					initialPatientName="Тестовый Пациент"
					initialPatientAgeYears={35}
					initialPatientWeightKg={70}
					defaultScenarioId="anaphylactic_shock"
				/>,
			);
			assert.ok(
				html.includes("Адреналин 0.1% (Эпинефрин)"),
				"Adrenaline 1st line resuscitation card must be rendered",
			);
			assert.ok(
				html.includes("Преднизолон"),
				"Prednisolone 2nd line resuscitation card must be rendered",
			);
			assert.ok(
				html.includes("Анафилактический шок"),
				"Must display Anaphylaxis protocol title",
			);
		});
	});

	describe("2. Orthodontics Dead-Ends Elimination", () => {
		it("OrthodonticsStudioModal elastic size select is not disabled when scheme is none", () => {
			const html = renderToString(
				<OrthodonticsStudioModal
					isOpen={true}
					onClose={() => {}}
					patientId="pat-101"
				/>,
			);
			assert.ok(
				html.includes('aria-label="Размер эластиков"'),
				"Elastic size select must be present",
			);
			const selectMatch = html.match(
				/<(?:select|button)[^>]*aria-label="Размер эластиков"[^>]*>/,
			);
			assert.ok(selectMatch, "Elastic size UI Kit select trigger found");
			const attrsWithoutClass = selectMatch[0].replace(/\sclass="[^"]*"/g, "");
			assert.ok(
				!/\bdisabled(?:=|(?=\s|>))/i.test(attrsWithoutClass),
				"Elastic size select must not have disabled attribute",
			);
		});
	});
});
