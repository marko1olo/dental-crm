/**
 * dentalCalculators.test.ts — Модульное тестирование клинических протоколов и справочников:
 * 1. Медицинская карта приёма (протоколы лечения).
 * 2. Подтверждение удаления небезопасного тула chairside_emergency_rescue (8y / MINE-10).
 * 3. Консилиум, перевод жалоб пациента и сравнение классов стоматологических материалов без брендов.
 */

import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { personalizePostVisitRecommendations } from "./postVisitPersonalize.js";
import {
	dentalToolsRegistry,
	executeDentalTool,
	generateClinicalProtocolTool,
	generateClinicalProtocolEntryTool,
	handleCompareDentalMaterials,
	handleGenerateClinicalProtocolEntry,
	handleMultidisciplinaryConcilium,
	handleTranslatePatientComplaint,
} from "./dentalTools.js";

const TEST_ORG_ID = "11111111-1111-1111-1111-111111111111";

describe("Dental Tool Arsenal — Клинические калькуляторы и расчеты", () => {

	test("generate_clinical_protocol_entry (канонический EBM инструмент протокола SOAP)", async () => {
		const res = await handleGenerateClinicalProtocolEntry(
			{
				toothNumber: 16,
				diagnosisMkb: "K02.1",
				anestheticTradeName: "Ультракаин Д-С",
				anestheticVolumeMl: 1.7,
				anesthesiaTechnique: "infiltration",
				fillingMaterial: "Estelite Asteria A2",
				useCofferdam: true,
			},
			{ organizationId: TEST_ORG_ID },
		);

		assert.strictEqual(res.toothNumber, 16);
		assert.strictEqual(res.diagnosisMkb, "K02.1");
		assert.ok(res.complaints.includes("сладкого"));
		assert.ok(res.statusLocalis.includes("кариозная полость"));
		assert.ok(res.treatmentProtocol.includes("коффердама"));
		assert.ok(res.treatmentProtocol.includes("Estelite Asteria A2"));
		assert.strictEqual(generateClinicalProtocolTool.name, "generate_clinical_protocol");
		assert.strictEqual(generateClinicalProtocolEntryTool.name, "generate_clinical_protocol_entry");
	});

	test("generate_clinical_protocol_entry: протокол лечения кариеса K02.1 для зуба 16", async () => {
		const res = await handleGenerateClinicalProtocolEntry(
			{
				toothNumber: 16,
				diagnosisMkb: "K02.1",
				anestheticTradeName: "Ультракаин Д-С",
				anestheticVolumeMl: 1.7,
				anesthesiaTechnique: "infiltration",
				fillingMaterial: "Estelite Asteria A2",
				useCofferdam: true,
			},
			{ organizationId: TEST_ORG_ID },
		);

		assert.strictEqual(res.toothNumber, 16);
		assert.strictEqual(res.diagnosisMkb, "K02.1");
		assert.ok(res.complaints.includes("сладкого"));
		assert.ok(res.statusLocalis.includes("кариозная полость"));
		assert.ok(res.treatmentProtocol.includes("коффердама"));
		assert.ok(res.treatmentProtocol.includes("Estelite Asteria A2"));
		assert.ok(res.fullProtocolText.includes("Медицинская карта приёма"));
	});

	test("multidisciplinary_concilium: синтезирует 6 клинических этапов без коммерческих брендов", async () => {
		const res = await handleMultidisciplinaryConcilium(
			{
				clinicalFindings: ["Кариес 15, 16", "Пародонтит средней степени", "Отсутствие зуба 46"],
			},
			{ organizationId: TEST_ORG_ID },
		);

		assert.strictEqual(res.totalStagesCount, 6);
		assert.ok(res.stages[0]?.stageName.includes("Неотложный"));
		assert.ok(res.stages[1]?.stageName.includes("Пародонтологический"));
		assert.ok(res.stages[2]?.stageName.includes("Терапевтическая"));
		assert.ok(res.stages[3]?.stageName.includes("Хирургический"));
		assert.ok(res.stages[4]?.stageName.includes("Ортопедический"));
		assert.ok(res.stages[5]?.stageName.includes("Диспансерный"));

		const serialized = JSON.stringify(res);
		assert.ok(!/Air-Flow|Вектор-терап|E\.max/i.test(serialized), "Must not hardcode commercial brands in consilium stages");
	});

	test("chairside_emergency_rescue удалён из реестра инструментов и отклоняется диспетчером (8y / MINE-10)", async () => {
		assert.strictEqual(
			dentalToolsRegistry.some((entry) => entry.name === "chairside_emergency_rescue"),
			false,
			"chairside_emergency_rescue must not remain in dentalToolsRegistry",
		);
		const res = await executeDentalTool(
			"chairside_emergency_rescue",
			{ emergencyType: "anaphylactic_shock" },
			{ organizationId: TEST_ORG_ID, runtimeMode: "web_browser" },
		);
		assert.ok(typeof res === "object" && res !== null && "success" in res && "code" in res);
		assert.strictEqual(res.success, false);
		assert.strictEqual(res.code, "TOOL_NOT_FOUND");
	});

	test("translate_patient_complaint: семантическое распознавание и честный пустой список при промахе", async () => {
		const pulpRes = await handleTranslatePatientComplaint(
			{ complaintText: "зуб сильно ноет по ночам, от горячего спать невозможно", toothMentioned: 24 },
			{ organizationId: TEST_ORG_ID },
		);
		assert.strictEqual(pulpRes.suspectedNosologies[0]?.codeMkb, "K04.0");

		const perioRes = await handleTranslatePatientComplaint(
			{ complaintText: "больно жевать и стучать по зубу, как будто вырос", toothMentioned: 46 },
			{ organizationId: TEST_ORG_ID },
		);
		assert.strictEqual(perioRes.suspectedNosologies[0]?.codeMkb, "K04.5");

		const unknownRes = await handleTranslatePatientComplaint(
			{ complaintText: "выпала временная коронка вчера вечером", toothMentioned: 11 },
			{ organizationId: TEST_ORG_ID },
		);
		assert.strictEqual(unknownRes.suspectedNosologies.length, 0, "Must not fabricate K02.9 caries on unmatched complaint");
		assert.ok(unknownRes.recommendedDiagnosticTests.some((d) => d.includes("осмотр")));
	});

	test("compare_dental_materials: все 5 категорий возвращают разные сравнения без коммерческих брендов", async () => {
		const categories = [
			"bulk_fill_vs_layering",
			"gic_vs_sandwich",
			"bioceramics_vs_epoxy_sealer",
			"zirconia_vs_emax",
			"composite_vs_ceramic_inlay",
		] as const;

		const verdicts = new Set<string>();
		for (const cat of categories) {
			const res = await handleCompareDentalMaterials(
				{ comparisonCategory: cat },
				{ organizationId: TEST_ORG_ID },
			);
			assert.strictEqual(res.category, cat);
			assert.ok(res.comparisonTable.length > 0, `Empty table for ${cat}`);
			verdicts.add(res.clinicalVerdict);

			const serialized = JSON.stringify(res);
			assert.ok(
				!/Fuji\s*IX|Ketac|SDR\s*Plus|Filtek|Estelite|Enamel\s*Plus|BioRoot|TotalFill|AH\s*Plus|Adseal|Katana|e\.max/i.test(serialized),
				`Commercial brand leaked in ${cat}: ${serialized}`,
			);
		}
		assert.strictEqual(verdicts.size, categories.length, "All 5 categories must have distinct comparisons (no fallback collision)");
	});

	test("generate_clinical_protocol_entry: без брендов ProTaper/AH Plus и без фантомного дефолтного анестетика", async () => {
		const parsed = generateClinicalProtocolEntryTool.schema.parse({
			toothNumber: 36,
			diagnosisMkb: "K04.0",
		});
		assert.strictEqual(parsed.anestheticTradeName, "");
		assert.strictEqual(parsed.anestheticVolumeMl, undefined);
		const res = await handleGenerateClinicalProtocolEntry(parsed, { organizationId: TEST_ORG_ID });
		assert.ok(!/ProTaper|AH\s*Plus|Артикаин 4%/i.test(res.treatmentProtocol), res.treatmentProtocol);
		assert.ok(res.treatmentProtocol.includes("уточняет врач"));
	});

	test("postVisitPersonalize: без конкретных дозировок и торговых брендов НПВС/гелей (8y / MINE-10)", async () => {
		const topics = ["hygiene", "extraction", "filling", "implantation", "endo", "surgery", "anesthesia", "prosthetics", "orthodontics", "periodontology", "other"];
		for (const careTopic of topics) {
			const res = await personalizePostVisitRecommendations({
				careTopic,
				procedureName: careTopic,
				toothOrArea: "36",
				doctorFullName: "Иванов И.И.",
			});
			const serialized = JSON.stringify(res);
			assert.ok(
				!/Нимесил|Ибупрофен|Кетонал|Парацетамол|Метрогил|Холисал|100\s*мг|400\s*мг|500\u20131000\s*мг/i.test(serialized),
				`Dosage/brand leaked for topic=${careTopic}: ${serialized}`,
			);
			assert.ok(res.urgentWarningSigns.length > 0, `Red flags missing for topic=${careTopic}`);
		}
	});
});
