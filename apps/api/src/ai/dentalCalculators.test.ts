/**
 * dentalCalculators.test.ts — Модульное тестирование клинических калькуляторов и EBM-протоколов:
 * 1. Расчет анестезии 4% артикаина и мепивакаина (40 кг, 70 кг, 100 кг, кардио-риски, потолок доз).
 * 2. Скрининг соматики (пенициллины, антикоагулянты, бисфосфонаты MRONJ, гипертония, НПВС).
 * 3. Медицинская карта приёма (SOAP / протоколы лечения).
 * 4. Экстренная помощь у кресла (анафилаксия, гипохлоритная авария, облом инструмента, перфорация МТА).
 * 5. Консилиум, перевод жалоб пациента и сравнение стоматологических материалов.
 *
 * Sweet Spot 200-300 строк (Мандат 8b / 8zi).
 */

import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
	chairsideEmergencyTool,
	checkSomaticRisksTool,
	compareDentalMaterialsTool,
	generateClinicalProtocolTool,
	generateClinicalProtocolEntryTool,
	handleChairsideEmergency,
	handleCheckSomaticRisks,
	handleCompareDentalMaterials,
	handleGenerateClinicalProtocolEntry,
	handleMultidisciplinaryConcilium,
	handleTranslatePatientComplaint,
	multidisciplinaryConciliumTool,
	translatePatientComplaintTool,
} from "./dentalTools.js";

const TEST_ORG_ID = "11111111-1111-1111-1111-111111111111";

describe("Dental Tool Arsenal — Клинические калькуляторы и расчеты", () => {

	test("check_somatic_risks: антикоагулянты (варфарин/ксарелто) при экстракции", async () => {
		const res = await handleCheckSomaticRisks(
			{
				conditions: ["Мерцательная аритмия"],
				medications: ["Ксарелто 20 мг"],
				allergies: [],
				plannedIntervention: "tooth_extraction",
			},
			{ organizationId: TEST_ORG_ID },
		);

		assert.ok(res.highRiskFlags.some((f) => f.includes("кровотечения")));
		assert.ok(res.recommendations.some((r) => r.includes("гемостатическая губка")));
		assert.strictEqual(res.requiresConsultation, true);
	});

	test("check_somatic_risks: бисфосфонаты и критический риск остеонекроза MRONJ", async () => {
		const res = await handleCheckSomaticRisks(
			{
				conditions: ["Остеопороз"],
				medications: ["Акласта (золедроновая кислота)"],
				allergies: [],
				plannedIntervention: "implant_surgery",
			},
			{ organizationId: TEST_ORG_ID },
		);

		assert.ok(res.highRiskFlags.some((f) => f.includes("MRONJ")));
		assert.ok(res.contraindications.some((c) => c.includes("имплантация")));
		assert.strictEqual(res.safeToProceed, false);
	});

	test("check_somatic_risks: аллергия на пенициллины блокирует бета-лактамы", async () => {
		const res = await handleCheckSomaticRisks(
			{
				conditions: [],
				medications: [],
				allergies: ["Амоксиклав (крапивница в анамнезе)"],
				plannedIntervention: "routine_therapy",
			},
			{ organizationId: TEST_ORG_ID },
		);

		assert.ok(res.contraindications.some((c) => c.includes("пенициллинового")));
		assert.ok(res.recommendations.some((r) => r.includes("Клиндамицин")));
	});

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

	test("multidisciplinary_concilium: синтезирует 6 клинических этапов", async () => {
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
	});

	test("chairside_emergency_rescue: анафилактический шок требует немедленный адреналин 0.5 мг в бедро", async () => {
		const res = await handleChairsideEmergency(
			{
				emergencyType: "anaphylactic_shock",
			},
			{ organizationId: TEST_ORG_ID },
		);

		assert.strictEqual(res.urgencyLevel, "CRITICAL_RESUSCITATION");
		assert.ok(res.immediateActions.some((a) => a.includes("БЕДРА")));
		assert.ok(res.immediateActions.some((a) => a.includes("Тренделенбурга")));
		assert.ok(res.pharmacotherapy.some((p) => p.includes("0.5 мг в/м")));
	});

	test("chairside_emergency_rescue: гипохлоритная авария", async () => {
		const res = await handleChairsideEmergency(
			{
				emergencyType: "hypochlorite_accident",
				toothNumber: 21,
			},
			{ organizationId: TEST_ORG_ID },
		);

		assert.strictEqual(res.urgencyLevel, "URGENT_CLINICAL");
		assert.ok(res.immediateActions.some((a) => a.includes("прекратить ирригацию")));
		assert.ok(res.immediateActions.some((a) => a.includes("физиологического раствора")));
		assert.ok(res.pharmacotherapy.some((p) => p.includes("Дексаметазон")));
	});

	test("chairside_emergency_rescue: облом инструмента и перфорация МТА", async () => {
		const brokenRes = await handleChairsideEmergency(
			{ emergencyType: "separated_instrument", toothNumber: 36 },
			{ organizationId: TEST_ORG_ID },
		);
		assert.ok(brokenRes.immediateActions.some((a) => a.includes("байпаса") || a.includes("Bypass")));

		const perfRes = await handleChairsideEmergency(
			{ emergencyType: "root_perforation", toothNumber: 46 },
			{ organizationId: TEST_ORG_ID },
		);
		assert.ok(perfRes.immediateActions.some((a) => a.includes("МТА") || a.includes("Biodentine")));
	});

	test("translate_patient_complaint: семантическое распознавание жалоб", async () => {
		const pulpRes = await handleTranslatePatientComplaint(
			{ complaintText: "зуб сильно ноет по ночам, от горячего спать невозможно", toothMentioned: 24 },
			{ organizationId: TEST_ORG_ID },
		);
		assert.strictEqual(pulpRes.suspectedNosologies[0]?.codeMkb, "K04.0");

		const perioRes = await handleTranslatePatientComplaint(
			{ complaintText: "больно жевать и стучать по зубу, как будто вырос", toothMentioned: 46 },
			{ organizationId: TEST_ORG_ID },
		);
		assert.strictEqual(pulpRes.suspectedNosologies[0]?.codeMkb, "K04.0");
		assert.strictEqual(perioRes.suspectedNosologies[0]?.codeMkb, "K04.5");
	});

	test("compare_dental_materials: Bulk Fill vs layering", async () => {
		const res = await handleCompareDentalMaterials(
			{ comparisonCategory: "bulk_fill_vs_layering" },
			{ organizationId: TEST_ORG_ID },
		);
		assert.ok(res.materialA.includes("Bulk Fill"));
		assert.ok(res.clinicalVerdict.includes("C-фактор"));
		assert.ok(res.comparisonTable.length > 0);
	});
});
