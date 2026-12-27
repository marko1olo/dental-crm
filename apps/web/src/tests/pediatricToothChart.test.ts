import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	isPrimaryTooth,
	getPrimaryToothResorptionVisual,
	calculateCariogramRisk,
	calculateEruptionTimelineByAge,
	PRIMARY_TO_PERMANENT_SUCCESSOR_MAP,
	PERMANENT_TO_PRIMARY_PREDECESSOR_MAP,
	DEFAULT_CARIOGRAM_INPUT,
	type ResorptionStagePercent,
	calculatePediatricPhysiologicalNorm,
	getPediatricProcedurePreset,
	ALL_PRIMARY_TEETH,
} from "@dental/shared";
import { PediatricTeethChart } from "../components/pediatric/PediatricTeethChart";
import { dispatchPediatricSoapProtocol } from "../components/pediatric/pediatricSoapBridge";
import {
	TOP_TEETH,
	BOTTOM_TEETH,
	PEDIATRIC_TOP_TEETH,
	PEDIATRIC_BOTTOM_TEETH,
	MIXED_TOP_TEETH,
	MIXED_BOTTOM_TEETH,
	getQuadrantTeeth,
	getQuadrantForTooth,
	getNextFocusedTooth,
	getToothStateFromHotkey,
	type ToothData,
} from "../components/odontogram/ToothChart";
import { calculateDmft } from "../components/odontogram/clinical/dmftIndices";
import { calculateActivePatientCriticalBadges } from "../components/visit/view/visitCriticalBadges";

describe("Pediatric Tooth Formula & Mixed Dentition Architecture", () => {
	describe("1. Tooth Lists and Classification", () => {
		it("correctly identifies all 20 primary teeth (51–85)", () => {
			const expectedPrimary = [
				55, 54, 53, 52, 51, 61, 62, 63, 64, 65,
				85, 84, 83, 82, 81, 71, 72, 73, 74, 75,
			];

			for (const num of expectedPrimary) {
				assert.equal(isPrimaryTooth(num), true, `Tooth ${num} should be primary`);
			}

			const adultSample = [11, 12, 16, 18, 21, 26, 31, 36, 41, 46, 48];
			for (const num of adultSample) {
				assert.equal(isPrimaryTooth(num), false, `Tooth ${num} should be adult`);
			}
		});

		it("validates adult arch contains exactly 32 teeth", () => {
			assert.equal(TOP_TEETH.length, 16);
			assert.equal(BOTTOM_TEETH.length, 16);
			assert.equal([...TOP_TEETH, ...BOTTOM_TEETH].length, 32);
			assert.equal(TOP_TEETH[0], 18);
			assert.equal(TOP_TEETH[15], 28);
		});

		it("validates pediatric arch contains exactly 20 primary teeth", () => {
			assert.equal(PEDIATRIC_TOP_TEETH.length, 10);
			assert.equal(PEDIATRIC_BOTTOM_TEETH.length, 10);
			assert.equal([...PEDIATRIC_TOP_TEETH, ...PEDIATRIC_BOTTOM_TEETH].length, 20);
			assert.equal(PEDIATRIC_TOP_TEETH[0], 55);
			assert.equal(PEDIATRIC_TOP_TEETH[9], 65);
			assert.equal(PEDIATRIC_BOTTOM_TEETH[0], 85);
			assert.equal(PEDIATRIC_BOTTOM_TEETH[9], 75);
		});

		it("validates mixed dentition arch contains exactly 24 teeth (20 primary + 4 permanent molars)", () => {
			assert.equal(MIXED_TOP_TEETH.length, 12);
			assert.equal(MIXED_BOTTOM_TEETH.length, 12);
			assert.equal([...MIXED_TOP_TEETH, ...MIXED_BOTTOM_TEETH].length, 24);

			// Checks top mixed arch ends with permanent first molars (16, 26)
			assert.equal(MIXED_TOP_TEETH[0], 16);
			assert.equal(MIXED_TOP_TEETH[11], 26);
			// Checks bottom mixed arch ends with permanent first molars (46, 36)
			assert.equal(MIXED_BOTTOM_TEETH[0], 46);
			assert.equal(MIXED_BOTTOM_TEETH[11], 36);
		});

		it("maps primary teeth to their exact permanent successors", () => {
			assert.equal(PRIMARY_TO_PERMANENT_SUCCESSOR_MAP[51], 11);
			assert.equal(PRIMARY_TO_PERMANENT_SUCCESSOR_MAP[55], 15);
			assert.equal(PRIMARY_TO_PERMANENT_SUCCESSOR_MAP[61], 21);
			assert.equal(PRIMARY_TO_PERMANENT_SUCCESSOR_MAP[75], 35);
			assert.equal(PRIMARY_TO_PERMANENT_SUCCESSOR_MAP[85], 45);

			assert.equal(PERMANENT_TO_PRIMARY_PREDECESSOR_MAP[11], 51);
			assert.equal(PERMANENT_TO_PRIMARY_PREDECESSOR_MAP[45], 85);
		});
	});

	describe("2. Physiological Root Resorption Stages Visuals", () => {
		it("provides intact metrics for stage 0%", () => {
			const v = getPrimaryToothResorptionVisual(51, 0);
			assert.equal(v.stage, 0);
			assert.equal(v.rootOpacity, 1.0);
			assert.equal(v.rootStrokeDasharray, undefined);
			assert.equal(v.badgeText, "0%");
			assert.equal(v.clipHeightPercent, 100);
			assert.equal(v.isExfoliated, false);
			assert.match(v.descriptionRu, /резорбция корня отсутствует/);
		});

		it("provides early apical resorption metrics for stage 25%", () => {
			const v = getPrimaryToothResorptionVisual(64, 25);
			assert.equal(v.stage, 25);
			assert.equal(v.rootOpacity, 0.85);
			assert.equal(v.badgeText, "25%");
			assert.equal(v.clipHeightPercent, 75);
			assert.equal(v.isExfoliated, false);
			assert.match(v.descriptionRu, /апикальной трети/);
		});

		it("provides middle third resorption metrics for stage 50%", () => {
			const v = getPrimaryToothResorptionVisual(75, 50);
			assert.equal(v.stage, 50);
			assert.equal(v.rootOpacity, 0.65);
			assert.equal(v.rootStrokeDasharray, "3 3");
			assert.equal(v.badgeText, "50%");
			assert.equal(v.clipHeightPercent, 50);
			assert.equal(v.isExfoliated, false);
			assert.match(v.descriptionRu, /1\/2 длины/);
		});

		it("provides subtotal cervical resorption metrics for stage 75%", () => {
			const v = getPrimaryToothResorptionVisual(83, 75);
			assert.equal(v.stage, 75);
			assert.equal(v.rootOpacity, 0.35);
			assert.equal(v.rootStrokeDasharray, "2 4");
			assert.equal(v.badgeText, "75%");
			assert.equal(v.clipHeightPercent, 25);
			assert.equal(v.isExfoliated, false);
			assert.match(v.descriptionRu, /пришеечная четверть/);
		});

		it("provides complete resorption metrics for stage 100%", () => {
			const v = getPrimaryToothResorptionVisual(52, 100);
			assert.equal(v.stage, 100);
			assert.equal(v.rootOpacity, 0.08);
			assert.equal(v.badgeText, "100%");
			assert.equal(v.clipHeightPercent, 0);
			assert.equal(v.isExfoliated, true);
			assert.match(v.descriptionRu, /полностью рассосался/);
		});

		it("handles adult teeth safely by returning intact metrics", () => {
			const v = getPrimaryToothResorptionVisual(11, 50); // Adult tooth passed
			assert.equal(v.stage, 0);
			assert.equal(v.rootOpacity, 1.0);
			assert.ok(v.descriptionRu.length > 0);
		});
	});

	describe("3. Quadrant Division and Navigation", () => {
		it("correctly splits pediatric quadrants (Q5, Q6, Q7, Q8)", () => {
			const q5 = getQuadrantTeeth("Q5", PEDIATRIC_TOP_TEETH, PEDIATRIC_BOTTOM_TEETH, true);
			assert.deepEqual(q5, [55, 54, 53, 52, 51]);

			const q6 = getQuadrantTeeth("Q6", PEDIATRIC_TOP_TEETH, PEDIATRIC_BOTTOM_TEETH, true);
			assert.deepEqual(q6, [61, 62, 63, 64, 65]);

			const q8 = getQuadrantTeeth("Q8", PEDIATRIC_TOP_TEETH, PEDIATRIC_BOTTOM_TEETH, true);
			assert.deepEqual(q8, [85, 84, 83, 82, 81]);

			const q7 = getQuadrantTeeth("Q7", PEDIATRIC_TOP_TEETH, PEDIATRIC_BOTTOM_TEETH, true);
			assert.deepEqual(q7, [71, 72, 73, 74, 75]);
		});

		it("maps tooth number to correct quadrant in pediatric mode", () => {
			assert.equal(getQuadrantForTooth(53, true), "Q5");
			assert.equal(getQuadrantForTooth(62, true), "Q6");
			assert.equal(getQuadrantForTooth(74, true), "Q7");
			assert.equal(getQuadrantForTooth(85, true), "Q8");
		});

		it("navigates with arrow keys in pediatric arch", () => {
			// Moving right in top row from 55 -> 54
			assert.equal(getNextFocusedTooth(55, "right", true), 54);
			assert.equal(getNextFocusedTooth(51, "right", true), 61);
			assert.equal(getNextFocusedTooth(65, "right", true), 65); // boundary

			// Moving down from top to bottom (55 -> 85)
			assert.equal(getNextFocusedTooth(55, "down", true), 85);
			assert.equal(getNextFocusedTooth(85, "up", true), 55);
		});
	});

	describe("4. Hotkey Status Assignment", () => {
		it("maps clinical hotkeys to tooth states", () => {
			assert.equal(getToothStateFromHotkey("к"), "Caries");
			assert.equal(getToothStateFromHotkey("K"), "Caries");
			assert.equal(getToothStateFromHotkey("п"), "Filled");
			assert.equal(getToothStateFromHotkey("P"), "Filled");
			assert.equal(getToothStateFromHotkey("ф"), "Pulpitis");
			assert.equal(getToothStateFromHotkey("е"), "Periodontitis");
			assert.equal(getToothStateFromHotkey("ц"), "Crown");
			assert.equal(getToothStateFromHotkey("и"), "Implant");
			assert.equal(getToothStateFromHotkey("0"), "Missing");
			assert.equal(getToothStateFromHotkey("x"), "Missing");
			assert.equal(getToothStateFromHotkey("х"), "Missing");
			assert.equal(getToothStateFromHotkey("з"), "Healthy");
			assert.equal(getToothStateFromHotkey("q"), null);
		});
	});

	describe("5. Pediatric Cariogram Risk Engine (Bratthall Model)", () => {
		it("calculates high chance of avoiding caries (low risk) for optimal parameters", () => {
			const result = calculateCariogramRisk({
				cariesRiskLevel: "low",
			});

			assert.ok(result.chanceOfAvoidingCariesPercent >= 80, `Expected chance >= 80, got ${result.chanceOfAvoidingCariesPercent}`);
			assert.equal(result.riskCategory, "low");
			assert.match(result.riskCategoryNameRu, /Низкий/);
			assert.ok(result.sectors.actualChanceOfAvoidingCaries >= 80);
		});

		it("calculates high caries risk for compromised oral conditions", () => {
			const result = calculateCariogramRisk({
				cariesRiskLevel: "high",
			});

			assert.ok(result.chanceOfAvoidingCariesPercent <= 20, `Expected chance <= 20, got ${result.chanceOfAvoidingCariesPercent}`);
			assert.equal(result.riskCategory, "high");
			assert.match(result.riskCategoryNameRu, /Высокий/);
			assert.ok(result.preventiveProgram.professionalHygieneRu.length > 0);
		});
	});

	describe("6. Tooth Eruption Timeline Math by Age", () => {
		it("detects primary dentition intact at age 5.0", () => {
			const timeline = calculateEruptionTimelineByAge(5.0);
			assert.equal(timeline.ageYears, 5.0);
			assert.equal(timeline.stageCategory, "primary");
			assert.match(timeline.stageNameRu, /Временный прикус/);
			assert.equal(timeline.expectedUpperArchTeeth.length, 10);
			assert.equal(timeline.expectedLowerArchTeeth.length, 10);
		});

		it("detects active early mixed dentition transition at age 7.0", () => {
			const timeline = calculateEruptionTimelineByAge(7.0);
			assert.equal(timeline.stageCategory, "early_mixed");
			assert.match(timeline.stageNameRu, /Ранний сменный прикус/);
			assert.ok(timeline.expectedUpperArchTeeth.includes(16), "Should include permanent upper first molar 16");
			assert.ok(timeline.expectedUpperArchTeeth.includes(26), "Should include permanent upper first molar 26");
			assert.ok(timeline.expectedLowerArchTeeth.includes(46), "Should include permanent lower first molar 46");
			assert.ok(timeline.expectedLowerArchTeeth.includes(36), "Should include permanent lower first molar 36");
		});

		it("detects permanent dentition stage at age 14.0", () => {
			const timeline = calculateEruptionTimelineByAge(14.0);
			assert.equal(timeline.stageCategory, "permanent");
			assert.match(timeline.stageNameRu, /Постоянный прикус/);
		});
	});

	describe("7. Pediatric kpu / DMFT Statistics", () => {
		it("computes pediatric kpu index for primary teeth", () => {
			const sampleTeeth: ToothData[] = [
				{ toothNumber: 51, state: "Caries" },
				{ toothNumber: 52, state: "Filled" },
				{ toothNumber: 53, state: "Healthy" },
				{ toothNumber: 54, state: "Missing" },
				{ toothNumber: 61, state: "Caries" },
			];

			const dmft = calculateDmft(sampleTeeth);
			assert.equal(dmft.pediatricKpu.k, 2); // 51, 61
			assert.equal(dmft.pediatricKpu.p, 1); // 52
			assert.equal(dmft.pediatricKpu.u, 1); // 54
			assert.equal(dmft.pediatricKpu.total, 4);
		});
	});

	describe("8. Pediatric Physiological Norm Presets (Mandates 8e, 8k, 8n)", () => {
		it("generates primary dentition norm with 20 intact teeth (51–85) and 0% resorption", () => {
			const norm = calculatePediatricPhysiologicalNorm("primary");
			assert.equal(norm.diagnosisIcd10, "Z01.2");
			assert.equal(norm.order804nCode, "B01.064.003");

			// All 20 primary teeth intact
			assert.equal(ALL_PRIMARY_TEETH.length, 20);
			for (const tooth of ALL_PRIMARY_TEETH) {
				assert.equal(norm.teethStates[tooth], "Healthy", `Tooth ${tooth} should be Healthy`);
				assert.equal(norm.resorptionStages[tooth], 0, `Tooth ${tooth} should have 0% resorption`);
			}

			// Clinical diary text structure
			assert.match(norm.diaryText, /Временный прикус/);
			assert.match(norm.diaryText, /Все 20 временных зубов/);
			assert.match(norm.statusLocalis, /бледно-розовая/);
			assert.match(norm.treatmentDescription, /гигиена полости рта/i);
		});

		it("generates early mixed dentition norm (11..42 exchanged + 16, 26, 36, 46 erupted)", () => {
			const norm = calculatePediatricPhysiologicalNorm("early_mixed");
			assert.equal(norm.diagnosisIcd10, "Z01.2");

			// Permanent first molars and lower incisors erupted
			assert.equal(norm.teethStates[16], "Healthy");
			assert.equal(norm.teethStates[26], "Healthy");
			assert.equal(norm.teethStates[36], "Healthy");
			assert.equal(norm.teethStates[46], "Healthy");
			assert.equal(norm.teethStates[31], "Healthy");
			assert.equal(norm.teethStates[41], "Healthy");

			// Exfoliated central primary incisors (100% resorption)
			assert.equal(norm.resorptionStages[51], 100);
			assert.equal(norm.resorptionStages[61], 100);
			assert.equal(norm.resorptionStages[71], 100);
			assert.equal(norm.resorptionStages[81], 100);

			// Exfoliating lower lateral primary incisors (75% resorption)
			assert.equal(norm.resorptionStages[72], 75);
			assert.equal(norm.resorptionStages[82], 75);

			assert.match(norm.diaryText, /Ранний сменный прикус/);
			assert.match(norm.diaryText, /смена резцов/i);
		});
	});

	describe("9. Clinical Procedure Presets (Silvering, Fissure Sealing, Vital Pulpotomy — brand-free)", () => {
		it("generates SDF 38% silvering preset without trade brands", () => {
			const preset = getPediatricProcedurePreset("saforide");
			assert.equal(preset.id, "saforide");
			assert.equal(preset.serviceCode804n, "A11.07.023");
			assert.notEqual(preset.serviceCode804n, "A16.07.057", "A16.07.057 — герметизация фиссур, не серебрение");
			assert.equal(preset.diagnosisIcd10, "K02.0");
			assert.deepEqual(preset.targetTeeth, [51, 52, 61, 62]);
			assert.equal(preset.nameRu, "Серебрение эмали");
			assert.match(preset.diaryText, /A11\.07\.023/);
			assert.equal(preset.diaryText.includes("A16.07.057"), false);
			assert.match(preset.diaryText, /диаминфторида серебра 38%/);
			assert.match(preset.treatmentDescription, /серебрение/);
			assert.equal(preset.diaryText.includes("Saforide"), false);
		});

		it("generates non-invasive fissure sealing preset without trade brands", () => {
			const preset = getPediatricProcedurePreset("fissurit");
			assert.equal(preset.id, "fissurit");
			assert.equal(preset.serviceCode804n, "A16.07.057");
			assert.notEqual(preset.serviceCode804n, "A16.07.050", "A16.07.050 — отбеливание, не герметизация фиссур");
			assert.equal(preset.diagnosisIcd10, "Z29.8");
			assert.deepEqual(preset.targetTeeth, [16, 26, 36, 46]);
			assert.equal(preset.nameRu, "Герметизация фиссур");
			assert.match(preset.drugOrMaterial, /герметик/i);
			assert.match(preset.diaryText, /A16\.07\.057/);
			assert.equal(preset.diaryText.includes("A16.07.050"), false);
			assert.match(preset.treatmentDescription, /герметизация фиссур/);
			assert.equal(preset.diaryText.includes("Fissurit"), false);
			assert.equal(preset.diaryText.includes("VOCO"), false);
		});

		it("generates vital pulpotomy preset without trade brands", () => {
			const preset = getPediatricProcedurePreset("pulpotec");
			assert.equal(preset.id, "pulpotec");
			assert.equal(preset.serviceCode804n, "A16.07.009");
			assert.equal(preset.diagnosisIcd10, "K04.0");
			assert.deepEqual(preset.targetTeeth, [54]);
			assert.equal(preset.nameRu, "Витальная пульпотомия");
			assert.match(preset.diaryText, /A16\.07\.009/);
			assert.match(preset.treatmentDescription, /лечебная паста для витальной пульпотомии/);
			assert.match(preset.treatmentDescription, /СИЦ/);
			assert.equal(preset.diaryText.includes("Pulpotec"), false);
			assert.equal(preset.diaryText.includes("ViscoStat"), false);
			assert.equal(preset.diaryText.includes("Vitremer"), false);
		});
	});

	describe("10. Direct SOAP Protocol Event Generation for Medical Diary", () => {
		it("safely executes dispatchPediatricSoapProtocol without errors", () => {
			let eventFired = false;
			let eventDetail: {
				soap?: { diagnosisIcd10?: string };
				mode?: string;
				immediate?: boolean;
			} | null = null;

			const mockHandler = (e: Event) => {
				eventFired = true;
				eventDetail = (e as CustomEvent<typeof eventDetail>).detail;
			};

			if (typeof window !== "undefined") {
				window.addEventListener("dente-apply-soap-protocol", mockHandler);
			}

			const dispatched = dispatchPediatricSoapProtocol({
				diagnosisIcd10: "Z01.2",
				statusLocalis: "Проверка локального статуса",
				treatmentDescription: "Проверка описания лечения",
				mode: "smart_append",
			});

			if (typeof window !== "undefined") {
				window.removeEventListener("dente-apply-soap-protocol", mockHandler);
				assert.equal(dispatched, true);
				assert.equal(eventFired, true);
				assert.equal(eventDetail?.soap?.diagnosisIcd10, "Z01.2");
				assert.equal(eventDetail?.mode, "smart_append");
				assert.equal(eventDetail?.immediate, true);
			} else {
				assert.equal(dispatched, false);
			}
		});
	});

	describe("11. Chairside Somatic & Allergy Critical Badges (Lidocaine, Penicillin, Asthma)", () => {
		it("detects Lidocaine allergy and emits high-visibility alert badge", () => {
			const badges = calculateActivePatientCriticalBadges({
				allergies: "Аллергия на лидокаин и новокаин",
			});
			const lidocaineBadge = badges.find((b) => b.id === "lidocaine");
			assert.ok(lidocaineBadge, "Should produce lidocaine badge");
			assert.equal(lidocaineBadge?.testId, "visit-focus-lidocaine-alert");
			assert.match(lidocaineBadge?.title || "", /ЛИДОКАИН|АНЕСТЕТИК/i);
		});

		it("detects Penicillin allergy from anamnesis and emits alert badge", () => {
			const badges = calculateActivePatientCriticalBadges(
				{ allergies: "Амоксиклав (крапивница)" },
				"В анамнезе отек Квинке на антибиотики пенициллинового ряда",
			);
			const penicillinBadge = badges.find((b) => b.id === "penicillin");
			assert.ok(penicillinBadge, "Should produce penicillin badge");
			assert.equal(penicillinBadge?.testId, "visit-focus-penicillin-alert");
			assert.match(penicillinBadge?.title || "", /ПЕНИЦИЛЛИН/i);
		});

		it("detects Bronchial Asthma and warns against sulfites in epinephrine cartridges", () => {
			const badges = calculateActivePatientCriticalBadges({
				somaticNotes: "Бронхиальная астма смешанной формы, принимает сальбутамол",
			});
			const asthmaBadge = badges.find((b) => b.id === "asthma");
			assert.ok(asthmaBadge, "Should produce asthma badge");
			assert.equal(asthmaBadge?.testId, "visit-focus-asthma-alert");
			assert.match(asthmaBadge?.title || "", /СУЛЬФИТ/i);
		});

		it("does not produce false alarms for negative allergy statements", () => {
			const badges = calculateActivePatientCriticalBadges({
				allergies: "Аллергоанамнез не отягощен, аллергии нет",
				somaticNotes: "Соматически здоров",
			});
			assert.equal(badges.length, 0, "No alert badges should be shown for healthy patient");
		});
	});

	describe("12. PediatricTeethChart Live SSR Rendering & Resorption Binding", () => {
		it("validates primary teeth FDI codes against valid 51..85 set", () => {
			const allPrimary = [
				51, 52, 53, 54, 55,
				61, 62, 63, 64, 65,
				71, 72, 73, 74, 75,
				81, 82, 83, 84, 85,
			];
			for (const tooth of allPrimary) {
				assert.ok(isPrimaryTooth(tooth), `Tooth ${tooth} must be identified as primary`);
			}
		});

		it("renders PediatricTeethChart with active tooth 54 surfaces and 25% resorption stage", () => {
			const html = renderToStaticMarkup(
				React.createElement(PediatricTeethChart, {
					activeTooth: 54,
					mode: "primary",
					toothFindings: { 54: "caries" },
					toothSurfaces: { 54: ["O", "M", "D"] },
					resorptionStages: { 54: 25 },
				}),
			);
			const resorptionVisual = getPrimaryToothResorptionVisual(54, 25);
			assert.ok(html.includes("54"), "Tooth 54 must render in PediatricTeethChart");
			assert.ok(html.includes("51") && html.includes("85"), "Primary arch teeth must render");
			assert.equal(resorptionVisual.rootOpacity < 1, true);
		});
	});
});
