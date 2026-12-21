/**
 * pediatricHeroAutonomyAndZeroSovietInquisition.test.ts
 *
 * Red Team Inquisitor Test for Pediatric Clinical Autonomy & Hero Diploma
 * Mandates: 8e (Doctor Autonomy), 8n (Solo/Small clinic), 8x (Zero Soviet bureaucracy)
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ALL_PRIMARY_TEETH, isPrimaryTooth } from "@dental/shared";
import React, { createElement } from "react";
import { renderToString } from "react-dom/server";
import { PediatricQuickProtocols } from "../../odontogram/pediatricModal/PediatricQuickProtocols";

import {
	PediatricAnesthesiaCalculator,
	calculatePediatricAnesthesia,
	PEDIATRIC_ANESTHETIC_SPECS,
} from "../PediatricAnesthesiaCalculator";

import {
	PediatricBraveryDiplomaModal as PediatricHeroDiplomaModal,
} from "../PediatricBraveryDiplomaModal";

import {
	generateHeroDiplomaHtml,
} from "../diploma/diplomaPrint";

import {
	PediatricTeethChart,
} from "../PediatricTeethChart";

import {
	PediatricWeightQuickChips,
	PEDIATRIC_WEIGHT_PRESETS,
} from "../PediatricWeightQuickChips";

import {
	PediatricAnesthesiaQuickSelector,
} from "../PediatricAnesthesiaQuickSelector";

describe("Red Team Inquisition: Pediatric Doctor Autonomy & Hero Diploma", () => {
	describe("1. Pediatric Doctor Autonomy (Mandate 8e: Zero Disabled Buttons)", () => {
		it("proves apply anesthesia button is NEVER disabled, even with overdose or allergy", () => {
			const overdoseCalc = calculatePediatricAnesthesia({
				drug: PEDIATRIC_ANESTHETIC_SPECS.articaine_4,
				selectedDrugId: "articaine_4",
				weightKg: 15,
				carpules: 2.0, // Overdose for 15 kg child
				patientAgeYears: 4,
				articaineContraindicated: true,
				mepivacaineContraindicated: false,
			});

			assert.strictEqual(overdoseCalc.isOverdose, true, "Must detect overdose");
			assert.strictEqual(overdoseCalc.isContraindicated, true, "Must detect contraindication");

			const html = renderToString(
				createElement(PediatricAnesthesiaQuickSelector, {
					selectedDrugId: "articaine_4",
					onSelectDrugId: () => {},
					carpules: 2.0,
					onSelectCarpules: () => {},
					calculation: overdoseCalc,
					isArticaineContraindicated: true,
					isMepivacaineContraindicated: false,
					onSetMaxSafeDose: () => {},
					onApplyAnesthesia: () => {},
				}),
			);

			assert.ok(!/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html), "Selector must NOT have disabled buttons (Mandate 8e)");
			assert.ok(html.includes("btn-apply-anesthesia-protocol"), "Apply button must be present and clickable");
			assert.ok(html.includes("btn-reduce-to-safe-dose"), "Quick step-down button must be available");
		});

		it("provides weight preset chips (12-15 kg, 16-20 kg, 21-25 kg)", () => {
			const html = renderToString(
				createElement(PediatricWeightQuickChips, {
					weightKg: 18,
					onWeightChange: () => {},
					patientAgeYears: 5,
				}),
			);

			for (const preset of PEDIATRIC_WEIGHT_PRESETS) {
				assert.ok(html.includes(`data-testid="btn-weight-preset-${preset.weight}"`), `Must render chip for ${preset.label}`);
			}
			assert.ok(html.includes("data-testid=\"pediatric-weight-input\""), "Must allow direct weight input without blocking");
		});

		it("provides carpule dose options (0.25, 0.5, 1.0, 1.5)", () => {
			const html = renderToString(
				createElement(PediatricAnesthesiaCalculator, {
					initialWeightKg: 20,
					initialCarpules: 0.5,
					patientAgeYears: 6,
				}),
			);

			for (const dose of [0.25, 0.5, 1.0, 1.5]) {
				assert.ok(html.includes(`data-testid="btn-pediatric-carpules-${dose}"`), `Must render carpule button for ${dose}`);
			}
		});
	});

	describe("2. Primary Dentition Physiological Norm (FDI 51-85)", () => {
		it("renders all 20 deciduous teeth in primary chart and physiological norm preset", () => {
			assert.strictEqual(ALL_PRIMARY_TEETH.length, 20, "Must be exactly 20 primary teeth");
			for (const tooth of ALL_PRIMARY_TEETH) {
				assert.strictEqual(isPrimaryTooth(tooth), true, `Tooth ${tooth} must be primary`);
			}

			const protocolsHtml = renderToString(
				createElement(PediatricQuickProtocols, {
					onApplyPrimaryNorm: () => {},
					onApplyFirstMolarNorm: () => {},
					onApplyEarlyMixedNorm: () => {},
					onApplyPermanentNorm: () => {},
					onApplyProcedurePreset: () => {},
				}),
			);
			assert.ok(protocolsHtml.includes("51–85 интактны"));
			assert.ok(!protocolsHtml.includes("1 клик"));

			const chartHtml = renderToString(
				createElement(PediatricTeethChart, { mode: "primary", activeTooth: 54 }),
			);
			for (const tooth of ALL_PRIMARY_TEETH) {
				assert.ok(chartHtml.includes(`data-testid="anatomical-tooth-cell-${tooth}"`));
			}
		});
	});

	describe("3. Hero Diploma Generation (A4 Landscape)", () => {
		it("generates polygraphic Hero Diploma HTML with patient name, clinic and doctor", () => {
			const html = generateHeroDiplomaHtml({
				heroName: "Артём Смирнов",
				doctorName: "Д-р Иванов А.С.",
				clinicName: "Клиника DENTE",
				visitDate: "25 октября 2026",
				diplomaNumber: "042",
			});

			assert.ok(html.includes("Диплом за храбрость"), "Must contain main diploma title");
			assert.ok(html.includes("Артём Смирнов"), "Must contain child hero name");
			assert.ok(html.includes("Этим дипломом награждается"), "Must contain ceremonial lead phrase");
			assert.equal(html.includes("Настоящим дипломом награждается"), false, "Must not use chancery lead phrase");
			assert.ok(html.includes("Подпись врача"), "Must contain doctor signature caption");
			assert.ok(html.includes("Клиника DENTE"), "Must contain clinic name");
			assert.ok(html.includes("Д-р Иванов А.С."), "Must contain doctor name");
			assert.ok(html.includes("size: A4 landscape"), "Must be styled for landscape certificate printing");
			assert.ok(html.includes("margin: 8mm"), "Must have 8mm margin");
			assert.equal(html.includes("Герой: Артём Смирнов"), false, "Must not use monospace 'Герой:' prefix");
		});

		it("renders PediatricHeroDiplomaModal with zero nested modals and accessible actions", () => {
			const html = renderToString(
				createElement(PediatricHeroDiplomaModal, {
					isOpen: true,
					onClose: () => {},
					patientName: "София Лебедева",
					patientAgeYears: 5,
					doctorName: "Д-р Петрова",
					clinicName: "Дентал Сити",
				}),
			);

			assert.ok(html.includes("data-testid=\"pediatric-hero-diploma-modal\""), "Must render modal container");
			assert.ok(html.includes("data-testid=\"diploma-preview-card\""), "Must render preview card");
			assert.ok(html.includes("София Лебедева"), "Must display patient name");
			assert.ok(html.includes("data-testid=\"btn-modal-print-diploma\""), "Must have print button");
			assert.ok(html.includes("data-testid=\"btn-copy-diploma-text\""), "Must have copy text button");
			assert.ok(!/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html), "Modal must NOT contain disabled buttons (Mandate 8e)");
		});
	});

	describe("4. Zero Soviet Bureaucracy in Clinical SOAP Notes (Mandate 8x)", () => {
		it("verifies formatted note uses clean clinical Russian instead of Soviet order numbers", () => {
			const calc = calculatePediatricAnesthesia({
				drug: PEDIATRIC_ANESTHETIC_SPECS.articaine_4,
				selectedDrugId: "articaine_4",
				weightKg: 22,
				carpules: 0.5,
				patientAgeYears: 7,
				articaineContraindicated: false,
				mepivacaineContraindicated: false,
			});

			const note = calc.formattedClinicalNote;
			assert.ok(!note.includes("043/у"), "Clinical note must NOT contain 043/у (Mandate 8x)");
			assert.ok(!note.includes("804н"), "Clinical note must NOT contain 804н (Mandate 8x)");
			assert.ok(note.includes("Анестезиологическое пособие"), "Note must use clean clinical terminology");
			assert.ok(note.includes("Вес ребенка: 22 кг"), "Note must include child weight");
			assert.ok(note.includes("ДОЗА БЕЗОПАСНА"), "Note must state safety evaluation");
		});
	});
});
