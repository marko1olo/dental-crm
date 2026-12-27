/**
 * surgerySSOTSuite.test.tsx — Comprehensive SSOT Test Suite for Surgery Studio (Mandates 8b, 8e, 8n, 8x, 8am, 8ze).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	ATYPICAL_EXTRACTION_NORM_TEXT as SHARED_ATYPICAL_EXTRACTION_NORM_TEXT,
	COMPLEX_EXTRACTION_NORM_TEXT as SHARED_COMPLEX_EXTRACTION_NORM_TEXT,
	PERIO_FLAP_NORM_TEXT as SHARED_PERIO_FLAP_NORM_TEXT,
	SIMPLE_EXTRACTION_NORM_TEXT as SHARED_SIMPLE_EXTRACTION_NORM_TEXT,
	buildStandardImplantationProtocolText as buildSharedImplantationProtocolText,
} from "@dental/shared";
import {
	SURGERY_SCENARIOS,
	SURGERY_ANESTHETICS,
	evaluateSurgerySoftOverdraft,
	buildStandardExtractionProtocolText,
	buildStandardImplantationProtocolText,
	buildPostExtractionMemoText,
	buildPostImplantMemoText,
	buildPostSinusGbrMemoText,
	buildPostPeriostotomyMemoText,
	buildSurgicalDiaryEntry,
	getExtractionSurgicalServices,
	computeOsteointegrationExpectedDate,
} from "../surgeryCatalogData";
import { SurgeryStudioModal, ChairsideSurgeryHubModal } from "../ChairsideSurgeryHubModal";

describe("Surgery Studio SSOT & Clinical Sovereignty Suite", () => {
	it("1. SurgeryStudioModal and ChairsideSurgeryHubModal are identical references", () => {
		assert.strictEqual(SurgeryStudioModal, ChairsideSurgeryHubModal);
	});

	it("2. Contains all 4 canonical outpatient scenarios without Soviet order jargon", () => {
		const keys = Object.keys(SURGERY_SCENARIOS);
		assert.deepStrictEqual(keys.sort(), ["extraction", "implant", "resection_periostotomy", "sinus_gbr"].sort());

		for (const [key, scen] of Object.entries(SURGERY_SCENARIOS)) {
			assert.ok(scen.titleRu, `Scenario ${key} has titleRu`);
			assert.ok(scen.defaultProtocolRu, `Scenario ${key} has defaultProtocolRu`);
			assert.ok(!scen.titleRu.includes("804н"), `Scenario ${key} titleRu must not contain 804н`);
			assert.ok(!scen.titleRu.includes("043/у"), `Scenario ${key} titleRu must not contain 043/у`);
		}
	});

	it("3. Mandate 8e: Doctor autonomy & Soft Negative Overdraft ALWAYS returns canProceed: true", () => {
		const result = evaluateSurgerySoftOverdraft(
			[{ name: "Имплантат титановый", isWarehouseCritical: true }, { name: "Шовный материал", isWarehouseCritical: false }],
			true,
			["Имплантат титановый"]
		);
		assert.strictEqual(result.canProceed, true);
		assert.strictEqual(result.hasOverdraft, true);
		assert.ok(result.warningRu.includes("Недостаточно остатков на складе") && result.warningRu.includes("операцию можно продолжать"));
		assert.ok(result.detailsRu.includes("операция не заблокирована"));
	});

	it("4. Protocols and memos have ZERO emojis and clean clinical structure", () => {
		const extProtocol = buildStandardExtractionProtocolText({ toothFdi: 36, complexity: "simple" });
		assert.ok(!/[\u{1F300}-\u{1F9FF}]/u.test(extProtocol), "Extraction protocol must have zero emojis");
		assert.ok(extProtocol.includes("артикаин 4% с эпинефрином"), "Contains proper generic anesthetic naming");
		assert.equal(extProtocol.includes("Sol. Articaini"), false, "Must not use Latin trade-style Sol. Articaini");

		const impProtocol = buildStandardImplantationProtocolText({ toothFdi: 46, brand: "Osstem", torqueNcm: 35 });
		assert.ok(!/[\u{1F300}-\u{1F9FF}]/u.test(impProtocol), "Implant protocol must have zero emojis");
		assert.ok(impProtocol.includes("35 Н·см"), "Contains torque specification");

		const sharedDefaultProtocol = buildSharedImplantationProtocolText({});
		assert.equal(sharedDefaultProtocol.includes("Dentium"), false, "Shared default protocol must not hardcode Dentium");
		assert.equal(sharedDefaultProtocol.includes("  "), false, "Shared default protocol must not leave double spaces when brand is empty");
		assert.ok(sharedDefaultProtocol.includes("Ø 4 × 10 мм"), "Keeps default dimensions");
		assert.ok(sharedDefaultProtocol.includes("35 Н·см"), "Keeps default torque");
		assert.ok(sharedDefaultProtocol.includes("ISQ 72"), "Keeps default ISQ");

		const sharedBrandedProtocol = buildSharedImplantationProtocolText({ toothFdi: 36, brand: "Osstem", model: "TS III" });
		assert.ok(sharedBrandedProtocol.includes("по хирургическому протоколу Osstem"), "Explicit brand is rendered");
		assert.ok(sharedBrandedProtocol.includes("дентальный имплантат Osstem TS III Ø 4 × 10 мм"), "Explicit brand and model rendered");

		const sharedNormTexts = [
			SHARED_SIMPLE_EXTRACTION_NORM_TEXT,
			SHARED_ATYPICAL_EXTRACTION_NORM_TEXT,
			SHARED_COMPLEX_EXTRACTION_NORM_TEXT,
			SHARED_PERIO_FLAP_NORM_TEXT,
		].join("\n");
		assert.equal(/Sol\. Articaini|Альвожиль|Lindemann|Gracey/i.test(sharedNormTexts), false, "Shared surgery norms must not contain trade names or Latin brand-style strings");
		assert.ok(SHARED_SIMPLE_EXTRACTION_NORM_TEXT.includes("артикаин 4% с эпинефрином 1:100 000 — 1.7 мл"));
		assert.ok(SHARED_ATYPICAL_EXTRACTION_NORM_TEXT.includes("3.4 мл"));
		assert.ok(SHARED_COMPLEX_EXTRACTION_NORM_TEXT.includes("3.4 мл"));
		assert.ok(SHARED_PERIO_FLAP_NORM_TEXT.includes("0.05%"));

		const memo = buildPostExtractionMemoText({ patientName: "Иванов И. И.", toothFdi: 36 });
		assert.ok(!/[\u{1F300}-\u{1F9FF}]/u.test(memo), "Patient memo must have zero emojis");
		assert.ok(memo.includes("удаления зуба"), "Contains clear patient title");
		assert.equal(memo.includes("Уважаемый"), false, "Must omit bureaucratic greeting");

		const implantMemo = buildPostImplantMemoText({ patientName: "Иванов И. И.", toothFdi: 46, implantBrand: "Osstem" });
		assert.ok(!/[\u{1F300}-\u{1F9FF}]/u.test(implantMemo), "Implant memo must have zero emojis");
		assert.ok(implantMemo.includes("Ротовые ванночки"));

		const sinusMemo = buildPostSinusGbrMemoText({ patientName: "Иванов И. И.", toothFdi: 16 });
		assert.ok(!/[\u{1F300}-\u{1F9FF}]/u.test(sinusMemo), "Sinus memo must have zero emojis");
		assert.ok(sinusMemo.includes("Не сморкайтесь"));

		const perioMemo = buildPostPeriostotomyMemoText({ patientName: "Иванов И. И.", toothFdi: 12 });
		assert.ok(!/[\u{1F300}-\u{1F9FF}]/u.test(perioMemo), "Periostotomy memo must have zero emojis");
		assert.ok(perioMemo.includes("дренаж"));
	});

	it("5. SOAP Diary entry generated cleanly with surgery step block", () => {
		const diary = buildSurgicalDiaryEntry({
			patientName: "Петров П. П.",
			doctorName: "Д-р Воронов А. В.",
			toothFdi: 46,
			protocolText: "Атравматичная люксация и удаление корней.",
			recommendations: "Холод 15 минут, Нимесил при болях.",
		});
		assert.ok(diary.includes("ХОД ОПЕРАЦИИ:"));
		assert.ok(diary.includes("Зуб FDI #46"));
		assert.ok(diary.includes("НАЗНАЧЕНИЯ И РЕКОМЕНДАЦИИ:"));
	});

	it("6. Mandate 8am & 8ze: Renders exactly ONE Primary CTA button #0d9488 and Apple HIG drag handle", () => {
		const html = renderToStaticMarkup(
			<SurgeryStudioModal
				isOpen={true}
				onClose={() => {}}
				patientName="Иванов И. И."
				patientId="PAT-123"
				doctorName="Д-р Воронов"
				initialTooth={46}
				initialScenario="implant"
				inventoryOverdraftActive={true}
			/>
		);

		// Exactly ONE surgery-primary-cta button
		const primaryCtaMatches = html.match(/surgery-primary-cta/g) || [];
		assert.strictEqual(primaryCtaMatches.length, 1, "Must contain exactly ONE surgery-primary-cta button");
		assert.ok(html.includes("data-testid=\"btn-save-chairside-surgery\""));

		// Apple HIG drag handle (36x5px) for mobile bottom sheet
		assert.ok(html.includes("surgery-hub-drag-handle") || html.includes("w-9 h-1 rounded-full") || html.includes("w-[36px] h-[5px]"), "Contains drag handle for Apple HIG mobile bottom sheet");

		// Touch targets >= 44px
		assert.ok(html.includes("min-h-[44px]") || html.includes("h-11"), "Contains touch targets conforming to Apple HIG min-h-[44px]");

		// Low-stock non-blocking banner when overdraft active
		assert.ok(html.includes("Недостаточно остатков на складе") && html.includes("операцию можно продолжать"), "Renders clear low-stock notice without blocking");
	});

	it("7. buildImplantBatchPayload constructs single atomic installations array for heterogeneous teeth", async () => {
		const { buildImplantBatchPayload } = await import("../useSurgeryHubState");
		const payload = buildImplantBatchPayload({
			patientId: "11111111-1111-4111-8111-111111111111",
			teethToProcess: [46, 36],
			getToothSpec: (tooth) => tooth === 46
				? { diameterMm: 4.0, lengthMm: 10.0, torqueNcm: 35, isqValue: 74, capType: "fdm", lotNumber: "LOT-46", serialNumber: "SN-46", catalogArticle: "ART-46" }
				: { diameterMm: 4.5, lengthMm: 11.5, torqueNcm: 40, isqValue: 78, capType: "plug", lotNumber: "LOT-36", serialNumber: "SN-36", catalogArticle: "ART-36" },
			implantBrand: "osstem",
			inventoryItemId: undefined,
			boneDensity: "D2",
			isGuidedSurgery: false,
			guidedSleeveDiameterMm: 5.0,
			guidedSleeveOffsetMm: 2.0,
			surgicalGuideTemplateId: "",
			selectedGraft: "Bio-Oss 0.5 г",
			selectedMembrane: "Bio-Gide 16×22 мм",
			selectedSuture: "ПГА 4-0",
			operationPriceRub: 45000,
			operationPriceKopecks: 4500000n,
			diaryText: "Протокол операции",
			idempotencyKey: "22222222-2222-7222-8222-222222222222",
			dateIso: "2026-11-26T12:00:00.000Z",
		});

		assert.strictEqual(payload.installations.length, 2);
		assert.strictEqual(payload.installations[0]?.toothNumberFdi, 46);
		assert.strictEqual(payload.installations[0]?.implantDiameterMm, 4.0);
		assert.strictEqual(payload.installations[1]?.toothNumberFdi, 36);
		assert.strictEqual(payload.installations[1]?.implantDiameterMm, 4.5);
		assert.strictEqual(payload.installations[1]?.implantLengthMm, 11.5);
		assert.strictEqual(payload.installations[1]?.finalInsertionTorqueNcm, 40);
		assert.strictEqual(payload.idempotencyKey, "22222222-2222-7222-8222-222222222222");
	});

	it("8. Osteointegration date is 3 months for mandible and 5 months for maxilla", () => {
		const mandibleDate = computeOsteointegrationExpectedDate("2026-01-01T00:00:00.000Z", 46);
		const maxillaDate = computeOsteointegrationExpectedDate("2026-01-01T00:00:00.000Z", 16);
		assert.strictEqual(mandibleDate, "2026-04-01");
		assert.strictEqual(maxillaDate, "2026-06-01");
	});

	it("9. Reactive hydration from stores without hardcoded patient or doctor names", () => {
		const html = renderToStaticMarkup(
			<SurgeryStudioModal
				isOpen={true}
				onClose={() => {}}
				initialTooth={46}
			/>
		);
		// Verified absence of fake Soviet hardcoded names in default state
		assert.ok(!html.includes("Иванов Иван Иванович"), "Must NOT render hardcoded Иванов Иван Иванович");
		assert.ok(!html.includes("Д-р Воронов А. В."), "Must NOT render hardcoded Д-р Воронов А. В.");
	});

	it("10. Memo section renders 1-click print button for post-op recommendations", () => {
		const html = renderToStaticMarkup(
			<SurgeryStudioModal
				isOpen={true}
				onClose={() => {}}
				initialTooth={46}
				initialTab="memo"
				patientName="Сидоров А. С."
				doctorName="Д-р Смирнова"
			/>
		);
		assert.ok(html.includes("btn-print-surgery-hub-footer"), "Must render single canonical print button in footer for patient post-op memo");
		assert.equal(html.includes("btn-print-memo"), false, "Must not render duplicate print button inside memo tab header");
		assert.ok(html.includes("Печать памятки"), "Must display human-readable button text");
		assert.ok(html.includes("Сидоров А. С."), "Must render hydrated patient name in memo");
	});
});
