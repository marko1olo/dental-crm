/**
 * @file packages/shared/src/ai/clinicalKnowledge.test.ts
 * @description Zero-mock unit test suite for clinical cognitive matrix,
 * endodontic geometry, ICD-10 protocols, and vocabulary triage.
 * (Dosage anesthesia engine and emergency pharmacotherapy sheets removed per mandate 8y.)
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
	// Endodontic Geometry & Protocols
	calculateEndoGeometry,
	CLINICAL_PROTOCOLS,
	findProtocolsByIcd10,
	findProtocolsByNomenclatura,
	searchClinicalProtocols,
	dentalProtocolDefinitionSchema,

	// Vocabulary & Triage
	isDentalKeyword,
	hasDentalTerm,
	extractDentalKeywords,
	isNonClinicalWord,

	// Cognitive Core & Prompts
	MASTER_COGNITIVE_ARCHITECTURE_TEXT,
	buildClinicalSystemPrompt,
	buildDisputeRefereePrompt,
	buildVisionAnalysisPrompt,
	clinicalSparringResultSchema
} from "./index.js";

// ==============================================================================
// 2. ENDODONTIC GEOMETRY & CANAL TAPER CALCULATOR
// ==============================================================================

describe("Endodontic Geometry & Danger Zone Calculator", () => {
	it("calculates ISO #25 .04 taper instrument diameters accurately", () => {
		const geom = calculateEndoGeometry(25, 0.04);

		assert.equal(geom.tipIso, 25);
		assert.equal(geom.taper, 0.04);
		assert.equal(geom.d0Mm, 0.25);
		assert.equal(geom.d3Mm, 0.37); // 0.25 + 0.04 * 3 = 0.37
		assert.equal(geom.d8Mm, 0.57); // 0.25 + 0.04 * 8 = 0.57
		assert.equal(geom.d16Mm, 0.89); // 0.25 + 0.04 * 16 = 0.89
		assert.equal(geom.dangerZoneWarning, undefined);
		assert.equal(geom.formulaText, "D_x = 0.25 + (0.04 × x)");
	});

	it("triggers Danger Zone warning for aggressive .06 taper in thin roots", () => {
		const geom = calculateEndoGeometry(25, 0.06);

		assert.equal(geom.d8Mm, 0.73); // 0.25 + 0.06 * 8 = 0.73
		assert.equal(geom.d16Mm, 1.21); // 0.25 + 0.06 * 16 = 1.21
		assert.ok(geom.dangerZoneWarning !== undefined);
		assert.ok(geom.dangerZoneWarning?.includes("Danger Zone"));
		assert.ok(geom.dangerZoneWarning?.includes("Strip perforation"));
	});

	it("handles integer taper percentage input format (.04 vs 4%)", () => {
		const geom = calculateEndoGeometry(30, 4);

		assert.equal(geom.taper, 0.04);
		assert.equal(geom.d0Mm, 0.30);
		assert.equal(geom.d3Mm, 0.42);
	});
});

// ==============================================================================
// 3. CLINICAL VOCABULARY & SEMANTIC TRIAGE
// ==============================================================================

describe("Clinical Vocabulary & Semantic Triage", () => {
	it("correctly identifies dental keywords across declensions and roots", () => {
		assert.equal(isDentalKeyword("пульпит"), true);
		assert.equal(isDentalKeyword("пульпита"), true);
		assert.equal(isDentalKeyword("коффердам"), true);
		assert.equal(isDentalKeyword("коффердамом"), true);
		assert.equal(isDentalKeyword("апекслокатор"), true);
		assert.equal(isDentalKeyword("гипохлорит"), true);
		assert.equal(isDentalKeyword("дебондинг"), true);
		assert.equal(isDentalKeyword("остеоинтеграция"), true);
		assert.equal(isDentalKeyword("гуттаперча"), true);
	});

	it("rejects non-clinical words disguised by similar prefixes", () => {
		assert.equal(isNonClinicalWord("преподаватель"), true);
		assert.equal(isDentalKeyword("преподаватель"), false);
		assert.equal(isDentalKeyword("преподносить"), false);
		assert.equal(isDentalKeyword("скандал"), false);
		assert.equal(isDentalKeyword("погода"), false);
	});

	it("detects clinical dental context in Russian prose sentences", () => {
		const clinicalText = "Пациент жалуется на острую ночную пульсирующую боль в зубе 36, положительная перкуссия.";
		assert.equal(hasDentalTerm(clinicalText), true);

		const generalText = "Завтра в полдень состоится совещание по вопросам административного регламента клиники.";
		assert.equal(hasDentalTerm(generalText), false);
	});

	it("extracts unique clinical keywords from doctor records", () => {
		const note = "Проведена ирригация корневых каналов гипохлоритом натрия 3% под коффердамом. Обтурация гуттаперчей и биокерамикой.";
		const terms = extractDentalKeywords(note);

		assert.ok(terms.length >= 3);
		assert.ok(terms.some((t) => t.startsWith("гипохлорит")));
		assert.ok(terms.some((t) => t.startsWith("коффердам")));
		assert.ok(terms.some((t) => t.startsWith("гуттаперч")));
	});
});

// ==============================================================================
// 4. DENTAL CLINICAL PROTOCOLS CATALOG (ORDER 804n & ICD-10)
// ==============================================================================

describe("Dental Clinical Protocols Catalog (Order 804n & ICD-10)", () => {
	it("contains at least 5 fully validated clinical protocols across disciplines", () => {
		assert.ok(CLINICAL_PROTOCOLS.length >= 5);

		for (const proto of CLINICAL_PROTOCOLS) {
			const validation = dentalProtocolDefinitionSchema.safeParse(proto);
			assert.equal(validation.success, true, `Validation failed for protocol ${proto.id}: ${validation.error?.message}`);
			assert.ok(proto.steps.length >= 3);
			assert.ok(proto.materialsAndMedications.length >= 3);
			assert.ok(proto.criticalSafetyRulesRu.length >= 1);
		}
	});

	it("finds therapy protocol by ICD-10 code K02.1 (Deep dentin caries / IDS)", () => {
		const found = findProtocolsByIcd10("K02.1");
		assert.ok(found.length >= 1);
		const idsProto = found[0]!;
		assert.equal(idsProto.specialty, "therapy");
		assert.ok(idsProto.titleRu.includes("IDS"));
	});

	it("finds endodontic instrumentation protocol by Russian Order 804n nomenclature", () => {
		const found = findProtocolsByNomenclatura("A16.07.030");
		assert.ok(found.length >= 1);
		const endoProto = found[0]!;
		assert.equal(endoProto.specialty, "endodontics");
		assert.ok(endoProto.materialsAndMedications.some((m) => m.includes("гипохлорит")));
	});

	it("searches protocols by natural Russian clinical keywords", () => {
		const veneerProtos = searchClinicalProtocols("винир");
		assert.ok(veneerProtos.length >= 1);
		assert.equal(veneerProtos[0]!.specialty, "orthopedics");

		const implantProtos = searchClinicalProtocols("имплантация");
		assert.ok(implantProtos.length >= 1);
		assert.equal(implantProtos[0]!.specialty, "surgery");
	});
});

// ==============================================================================
// 6. MASTER COGNITIVE MATRIX & PROMPT BUILDERS
// ==============================================================================

describe("Master Cognitive Matrix & Prompt Builders", () => {
	it("master cognitive architecture text includes all 21 meta-cognitive laws", () => {
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("1. ПРИОРИТЕТ ПРАКТИЧЕСКОГО РЕШЕНИЯ"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("2. МЫШЛЕНИЕ ОТ ПЕРВОПРИНЦИПОВ"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("3. ЭПИСТЕМИЧЕСКАЯ ЧЕСТНОСТЬ"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("4. РАДАР СКРЫТЫХ КЛИНИЧЕСКИХ"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("5. ПОСЛЕДСТВИЯ ВТОРОГО И ТРЕТЬЕГО ПОРЯДКА"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("6. КОРНЕВАЯ ПРИЧИНА"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("7. ИММУНИТЕТ К НАВОДЯЩИМ ВОПРОСАМ"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("8. ПРОТОКОЛ ИНФОРМАЦИОННОЙ НЕОПРЕДЕЛЕННОСТИ"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("9. ХОЛОДНЫЙ ИНЖЕНЕРНЫЙ АЛГОРИТМ"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("10. СКВОЗНОЙ КЛИНИЧЕСКИЙ АУДИТ"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("11. ПРАГМАТИЧЕСКАЯ ОПТИМИЗАЦИЯ"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("12. КЛИНИЧЕСКАЯ ВЕРИФИКАЦИЯ"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("13. РАЗРЕШЕНИЕ КЛИНИЧЕСКОЙ ДВУСМЫСЛЕННОСТИ"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("14. БЕСКОМПРОМИССНОЕ АНТИ-СИКОФАНТСТВО"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("15. ДИНАМИЧЕСКОЕ МАСШТАБИРОВАНИЕ"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("16. БИОЛОГИЧЕСКИЙ БАРЬЕР И АНТИ-ЯТРОГЕНИЯ"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("17. ТОТАЛЬНЫЙ ЗАПРЕТ ЗЕРКАЛИРОВАНИЯ"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("18. ЗУБНАЯ ФОРМУЛА FDI"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("19. КИРИЛЛИЧЕСКАЯ ТРАНСЛИТЕРАЦИЯ БРЕНДОВ"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("20. НЕОТЛОЖНЫЙ ХОЛОДНЫЙ ПРОТОКОЛ"));
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("21. РАЗМЫКАНИЕ КОНТЕКСТНЫХ ЯКОРЕЙ"));
	});

	it("builds custom chairside clinical system prompt with options", () => {
		const prompt = buildClinicalSystemPrompt({
			chairsideMode: true,
			includeDisputeReferee: true,
			includeVisionCore: true
		});

		assert.ok(prompt.includes("КЛИНИЧЕСКИЙ РЕЖИМ У КРЕСЛА"));
		assert.ok(prompt.includes("ПРОТОКОЛ АРБИТРАЖА СПОРА"));
		assert.ok(prompt.includes("РАДАР СЛЕПЫХ ЗОН И ПРЕЗУМПЦИЯ АРТЕФАКТА"));
	});

	it("builds dispute referee prompt with opposing topics", () => {
		const prompt = buildDisputeRefereePrompt("Стекловолоконный штифт", "Литая культевая вкладка");
		assert.ok(prompt.includes("Стекловолоконный штифт"));
		assert.ok(prompt.includes("Литая культевая вкладка"));
		assert.ok(prompt.includes("Decision Boundary"));
	});

	it("builds multimodal vision analysis prompt for CBCT", () => {
		const prompt = buildVisionAnalysisPrompt("cbct");
		assert.ok(prompt.includes("Конусно-лучевая компьютерная томография"));
		assert.ok(prompt.includes("правилу 3 шагов"));
	});

	it("1.6. MASTER_COGNITIVE_ARCHITECTURE_TEXT excludes dosages, Lipofundin/Intralipid, Solcoseryl, Actovegin, and OTC brands (8y / MINE-10)", () => {
		assert.ok(
			!/0\.5\s*мг|0\.01\s*мг\/кг|1\.5\s*мл\/кг|0\.25\s*мл\/кг\/мин|Интралипид|Липофундин|Солкосерил|Актовегин|Асепта|Холисал|Винилин/i.test(
				MASTER_COGNITIVE_ARCHITECTURE_TEXT,
			),
			"MASTER_COGNITIVE_ARCHITECTURE_TEXT must not contain emergency drug dosages or commercial brands",
		);
		assert.ok(MASTER_COGNITIVE_ARCHITECTURE_TEXT.includes("103 / 112"));
		const chairsidePrompt = buildClinicalSystemPrompt({ chairsideMode: true });
		assert.ok(!/SOS-Rescue/i.test(chairsidePrompt));
		assert.ok(chairsidePrompt.includes("103/112"));
	});

	it("validates clinical sparring result schema cleanly", () => {
		const mockSparringResult = {
			paradigmAudit: {
				originalPremiseValid: false,
				premiseCritique: "Попытка сохранить девитальный зуб с феррулом 0.5 мм штифтовой конструкцией нерациональна.",
				rootCause: "Отсутствие феррул-эффекта ведет к катастрофическому клиновидному перелому корня.",
				secondOrderRisks: ["Продольный перелом корня через 6-12 месяцев", "Потеря костной ткани альвеолы"]
			},
			firstPrinciplesBasis: "Биомеханика рычага: при окклюзионной нагрузке модуль упругости штифта концентрирует сдвиговые напряжения в апикальной трети корня.",
			evidenceLevel: "level_1_rct_meta_analysis" as const,
			definitiveConclusion: "Показано удаление с немедленной либо отсроченной дентальной имплантацией."
		};

		const parsed = clinicalSparringResultSchema.safeParse(mockSparringResult);
		assert.equal(parsed.success, true);
	});

	it("re-exports clinical AI engines without removed dosage/emergency sheets (8y)", async () => {
		const shared = await import("../index.js");
		assert.equal("calculateDeterministicAnesthesia" in shared, false);
		assert.equal("EMERGENCY_PROTOCOLS" in shared, false);
		assert.equal(typeof shared.calculateEndoGeometry, "function");
		assert.ok(Array.isArray(shared.DENTAL_PROTOCOLS));
		assert.ok(shared.MASTER_COGNITIVE_ARCHITECTURE_TEXT.length > 500);
	});
});
