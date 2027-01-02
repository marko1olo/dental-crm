/**
 * chairsideSurgeryHub.test.tsx — Валидация канонического рабочего стола амбулаторной хирургии и паспортов имплантатов.
 * Стандарты: Мандаты 8b, 8e, 8n, 8x, 8y, 8am, 8aq, Apple HIG.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import {
	SURGERY_SCENARIOS,
	getSurgeryImplantSystems,
	getAnkylosSurgerySpec,
	getSurgeryDefaultBatches,
	evaluateSurgerySoftOverdraft,
	computeOsteointegrationExpectedDate,
	getImplantSystemById,
} from "../surgeryCatalogData";
import { kopecksToRubles } from "@dental/shared";
import { CANONICAL_IMPLANT_SYSTEMS, getImplantDemoReferencePrice } from "../../implants/implantCatalogData";
import { isDemoShowcaseMode, setRuntimeDemoMode } from "../../../lib/demoMode";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import {
	fetchPatientImplantContext,
	fetchSurgeryDoctors,
	fetchSurgeryImplantStock,
	fetchSurgeryPatients,
	fetchSurgeryPricelist,
	parseSurgeryPricelistRow,
	submitSurgeryToApi,
} from "../surgeryHubApi";
import { ChairsideSurgeryHubModal } from "../ChairsideSurgeryHubModal";
import { SurgeryHubNavigation } from "../modules/SurgeryHubNavigation";
import { SurgeryHubFooter } from "../modules/SurgeryHubFooter";

describe("Chairside Surgery Hub & Implant Passports SSOT (Mandates 8e, 8n, 8x, 8am)", () => {
	it("1. surgeryCatalogData contains all 4 canonical outpatient scenarios without Soviet order codes", () => {
		const keys = Object.keys(SURGERY_SCENARIOS);
		assert.equal(keys.length, 4);
		assert.ok(keys.includes("extraction"));
		assert.ok(keys.includes("resection_periostotomy"));
		assert.ok(keys.includes("sinus_gbr"));
		assert.ok(keys.includes("implant"));

		// Check Mandate 8x: clean clinical language
		for (const key of keys) {
			const sc = SURGERY_SCENARIOS[key as keyof typeof SURGERY_SCENARIOS];
			assert.ok(sc.titleRu.length > 0);
			assert.ok(sc.icd10.length > 0);
			assert.ok(!sc.titleRu.includes("043/у"), "No Soviet order numbers in titleRu");
			assert.ok(!sc.defaultProtocolRu.includes("804н"), "No order numbers in protocol");
		}
	});

	it("2. implant systems catalog includes Osstem, Straumann, Nobel Biocare, Dentium and Ankylos with valid torque specs", () => {
		assert.ok(getSurgeryImplantSystems().length >= 5);
		const osstem = getImplantSystemById("osstem");
		assert.equal(osstem.brandName, "Osstem");
		assert.equal(osstem.defaultTorqueNcm, 35);
		assert.ok(osstem.minTorqueNcm >= 20 && osstem.maxSafeTorqueNcm <= 50);

		const straumann = getImplantSystemById("straumann");
		assert.equal(straumann.brandName, "Straumann");
		assert.equal(straumann.defaultTorqueNcm, 35);

		const nobel = getImplantSystemById("nobel_biocare");
		assert.equal(nobel.brandName, "Nobel Biocare");

		const dentium = getImplantSystemById("dentium");
		assert.equal(dentium.brandName, "Dentium");

		const ankylos = getImplantSystemById("ankylos");
		assert.equal(ankylos.brandName, "Ankylos");
	});

	it("3. evaluateSurgerySoftOverdraft guarantees canProceed: true (Mandate 8e: Doctor autonomy)", () => {
		const materials = [
			{ id: "1", name: "Bio-Oss", unit: "g", quantity: 0.5, isWarehouseCritical: true },
			{ id: "2", name: "Bio-Gide", unit: "pcs", quantity: 1, isWarehouseCritical: true },
		];

		const statusNoDelay = evaluateSurgerySoftOverdraft(materials, false);
		assert.equal(statusNoDelay.hasOverdraft, false);
		assert.equal(statusNoDelay.canProceed, true);

		const statusDelayed = evaluateSurgerySoftOverdraft(materials, true);
		assert.equal(statusDelayed.hasOverdraft, true);
		assert.equal(statusDelayed.canProceed, true, "Mandate 8e: Doctor is NEVER blocked by warehouse delay!");
		assert.ok(statusDelayed.detailsRu.includes("операция не заблокирована"));
		assert.ok(statusDelayed.detailsRu.includes("Bio-Oss"));
		assert.ok(statusDelayed.detailsRu.includes("Bio-Gide"));
	});

	it("4. computeOsteointegrationExpectedDate computes 3 months for mandible and 5 months for maxilla", () => {
		const baseDate = "2026-05-01T12:00:00.000Z";
		const lowerMolarDate = computeOsteointegrationExpectedDate(baseDate, 46);
		assert.equal(lowerMolarDate, "2026-08-01");

		const upperIncisorDate = computeOsteointegrationExpectedDate(baseDate, 11);
		assert.equal(upperIncisorDate, "2026-10-01");
	});

	it("5. ChairsideSurgeryHubModal renders with Apple HIG drag handle and single Primary CTA #0d9488", () => {
		const html = renderToString(
			<ChairsideSurgeryHubModal
				isOpen={true}
				onClose={() => {}}
				initialTooth={46}
				initialScenario="implant"
				patientName="Пациент Тестовый"
			/>,
		);

		// Apple HIG Drag Handle
		assert.ok(html.includes("surgery-hub-drag-handle"), "Must contain Apple HIG drag handle for mobile Bottom Sheet");

		// Header and Tooth Badge
		assert.ok(html.includes("#46"), "Must render FDI tooth badge #46");
		assert.ok(html.includes("Пациент Тестовый"), "Must render patient name");

		// 4 Scenarios Nav
		assert.ok(html.includes("scen-extraction") || html.includes("scenario-chip-extraction"));
		assert.ok(html.includes("scenario-chip-implant"));

		// 1 Primary CTA button #0d9488 per Mandate 8am
		assert.ok(html.includes("btn-save-chairside-surgery"), "Must render Primary CTA button");
		assert.ok(html.includes("Зафиксировать операцию"), "CTA text must be verified");
		assert.equal(html.includes("✓ Зафиксировать операцию"), false, "Must use Lucide Check icon instead of literal checkmark");
		assert.ok(html.includes("surgery-primary-cta"), "Must have surgery-primary-cta class");
	});

	it("6. ChairsideSurgeryHubModal returns null when isOpen is false", () => {
		const html = renderToString(
			<ChairsideSurgeryHubModal
				isOpen={false}
				onClose={() => {}}
			/>,
		);
		assert.equal(html, "");
	});

	it("7. ChairsideSurgeryHubModal renders Soft Negative Stock overdraft notice when active", () => {
		const html = renderToString(
			<ChairsideSurgeryHubModal
				isOpen={true}
				onClose={() => {}}
				inventoryOverdraftActive={true}
			/>,
		);
		assert.ok(html.includes("surgery-hub-overdraft-notice"), "Must render soft overdraft notice");
		assert.ok(html.includes("Недостаточно остатков на складе"), "Must display stock deficit heading");
		assert.ok(html.includes("Списание пройдёт в минус — операцию можно продолжать"), "Must display non-blocking overdraft explanation");
		assert.equal(html.includes("Мягкий овердрафт"), false, "Must not leak technical overdraft jargon");
	});

	it("8. ChairsideSurgeryHubModal renders honest patient/doctor selector without synthetic PAT-BLANK or DOC-SURG placeholders", () => {
		const html = renderToString(
			<ChairsideSurgeryHubModal
				isOpen={true}
				onClose={() => {}}
			/>,
		);
		assert.ok(html.includes("surgery-context-selector"), "Must render live patient/doctor selector when unbound");
		assert.ok(!html.includes("PAT-CURRENT"), "Must not expose PAT-CURRENT");
		assert.ok(!html.includes("PAT-BLANK"), "Must not expose PAT-BLANK");
		assert.ok(!html.includes("DOC-SURG"), "Must not expose DOC-SURG");
	});

	it("9. ChairsideSurgeryHubModal renders touch targets conforming to Apple HIG min-h-[44px]", () => {
		const html = renderToString(
			<ChairsideSurgeryHubModal
				isOpen={true}
				onClose={() => {}}
				initialTooth={46}
				initialScenario="implant"
			/>,
		);

		// Touch targets for teeth, buttons and presets
		assert.ok(html.includes("min-h-[44px]"), "Interactive elements must satisfy touch target >= 44x44px");
		assert.ok(html.includes("btn-apply-physio-norm"), "Must render 1-click physiological norm button");
		assert.ok(html.includes("btn-print-surgery-hub-footer"), "Must render single canonical print button in footer");
		assert.equal(html.includes("btn-print-surgery-hub\""), false, "Must not render duplicate print button in header");
		assert.ok(html.includes("btn-close-surgery-hub"), "Must render close button in header");
	});

	it("10. Full parity of implant systems and scenario codes for backend SSOT", () => {
		// Mandate 8bi: in production, fabricated lots/serials/expirations are honest empty strings
		setRuntimeDemoMode(false);
		try {
			assert.equal(isDemoShowcaseMode(), false);
			assert.deepEqual(getSurgeryDefaultBatches(), [], "Production mode must expose zero fabricated warehouse batches");
			for (const sys of getSurgeryImplantSystems()) {
				assert.equal(sys.defaultArticle, "", `Article must be empty without warehouse stock in prod for ${sys.brandName}`);
				assert.equal(sys.defaultLotNumber, "", `Lot number must be empty without warehouse stock in prod for ${sys.brandName}`);
				assert.equal(sys.defaultSerialNumber, "", `Serial number must be empty without warehouse stock in prod for ${sys.brandName}`);
				assert.equal(sys.defaultExpirationDate, "", `Expiration date must be empty without warehouse stock in prod for ${sys.brandName}`);
				assert.equal(sys.unitCostRub, 0, `unitCostRub must be 0 in prod for ${sys.brandName}`);
				assert.equal(sys.implantCostKopecks, 0n, `implantCostKopecks must be 0n in prod for ${sys.brandName}`);
				assert.equal(sys.patientPriceKopecks, 0n, `patientPriceKopecks must be 0n in prod for ${sys.brandName}`);
			}
			const ankylosProd = getAnkylosSurgerySpec();
			assert.equal(ankylosProd.unitCostRub, 0, "getAnkylosSurgerySpec unitCostRub must be 0 in prod");
			assert.equal(ankylosProd.implantCostKopecks, 0n, "getAnkylosSurgerySpec implantCostKopecks must be 0n in prod");
			assert.equal(ankylosProd.patientPriceKopecks, 0n, "getAnkylosSurgerySpec patientPriceKopecks must be 0n in prod");
		} finally {
			setRuntimeDemoMode(null);
		}

		for (const sys of getSurgeryImplantSystems()) {
			assert.ok(!sys.id.includes(" "), `System ID must be normalized without spaces: ${sys.id}`);
			assert.ok(sys.defaultTorqueNcm >= 25 && sys.defaultTorqueNcm <= 45, `Torque ${sys.defaultTorqueNcm} must be in safe range for ${sys.brandName}`);
		}

		// Demo Showcase Mode: fabricated showcase lots and reference prices come from SSOT getImplantDemoReferencePrice
		setRuntimeDemoMode(true);
		try {
			assert.equal(isDemoShowcaseMode(), true);
			const canonicalSystems = Object.values(CANONICAL_IMPLANT_SYSTEMS);
			for (const sys of getSurgeryImplantSystems()) {
				assert.ok(sys.defaultLotNumber.length > 0, `Lot number must be populated in demo mode for ${sys.brandName}`);
				const matched = canonicalSystems.find((c) => c.id === sys.id);
				assert.ok(matched !== undefined, `System ${sys.id} must exist in CANONICAL_IMPLANT_SYSTEMS`);
				const expectedRef = getImplantDemoReferencePrice(matched.id);
				assert.ok(expectedRef !== null, `SSOT demo reference price must exist for ${sys.id}`);
				assert.equal(sys.implantCostKopecks, expectedRef.implantCostKopecks, `implantCostKopecks must match SSOT for ${sys.brandName}`);
				assert.equal(sys.patientPriceKopecks, expectedRef.patientPriceKopecks, `patientPriceKopecks must match SSOT for ${sys.brandName}`);
				assert.equal(sys.unitCostRub, kopecksToRubles(expectedRef.implantCostKopecks), `unitCostRub must match SSOT for ${sys.brandName}`);
			}
			const osstemDemo = getImplantSystemById("osstem");
			assert.equal(osstemDemo.unitCostRub, 12500, "Osstem demo unitCostRub must match implantCatalogData SSOT (12 500 ₽)");
			const ankylosDemo = getAnkylosSurgerySpec();
			const ankylosRef = getImplantDemoReferencePrice("ankylos");
			assert.ok(ankylosRef !== null);
			assert.equal(ankylosDemo.implantCostKopecks, ankylosRef.implantCostKopecks, "getAnkylosSurgerySpec implantCostKopecks must match SSOT (33 000 ₽)");
			assert.equal(ankylosDemo.patientPriceKopecks, ankylosRef.patientPriceKopecks, "getAnkylosSurgerySpec patientPriceKopecks must match SSOT (69 000 ₽)");
			assert.equal(ankylosDemo.unitCostRub, 33000, "getAnkylosSurgerySpec unitCostRub must match SSOT (33 000 ₽)");
		} finally {
			setRuntimeDemoMode(null);
		}

		for (const [key, sc] of Object.entries(SURGERY_SCENARIOS)) {
			assert.ok(sc.serviceCode.length > 0, `Scenario ${key} must have serviceCode`);
			assert.ok(sc.defaultPriceRub > 0, `Scenario ${key} must have positive price`);
			assert.ok(sc.standardMaterials.length > 0, `Scenario ${key} must have standard materials for Soft Negative Stock`);
		}
	});

	it("11. ChairsideSurgeryHubModal renders patient memo tab with WhatsApp and Telegram integration", () => {
		const html = renderToString(
			<ChairsideSurgeryHubModal
				isOpen={true}
				onClose={() => {}}
				initialTooth={46}
				initialScenario="implant"
				initialTab="memo"
				patientName="Кузнецов Петр"
			/>,
		);

		assert.ok(html.includes("tab-surgery-memo"), "Must render patient memo tab button");
		assert.ok(html.includes("surgery-memo-content"), "Must render patient memo content container");
		assert.ok(html.includes("btn-share-whatsapp-memo"), "Must render WhatsApp share button");
		assert.ok(html.includes("btn-share-telegram-memo"), "Must render Telegram share button");
		assert.ok(html.includes("btn-copy-memo"), "Must render copy memo button");
		assert.ok(html.includes("Кузнецов Петр"), "Must include patient name in memo text");
		assert.ok(html.includes("памятка по уходу после установки имплантата"), "Must render clear post-op title");
		assert.equal(html.includes("ПАМЯТКА ПАЦИЕНТУ"), false, "Must not shout in ALL-CAPS");
	});

	it("12. Mandate 8am & 8x: Exact Primary CTA button text and clean clinical terminology without & or hardcoded brands", () => {
		const html = renderToString(
			<ChairsideSurgeryHubModal
				isOpen={true}
				onClose={() => {}}
				initialTooth={46}
			/>,
		);

		assert.ok(html.includes("Зафиксировать операцию"), "Must contain crisp verb+object Primary CTA text");
		assert.equal(html.includes("✓ Зафиксировать операцию"), false, "Must NOT render literal checkmark prefix");
		assert.equal(html.includes("Зафиксировать операцию и внести в карту приёма"), false, "Must NOT render verbose 7-word CTA");
		assert.equal(html.includes("3. Паспорт имплантата (А5)"), false, "Must NOT include (А5) in tab label");
		assert.equal(html.includes("Резекция / Периостотомия"), false, "Must NOT include slash in scenario label");
		assert.ok(!html.includes("Хирургический хаб &amp;"), "Must NOT contain & in heading");
		assert.ok(!html.includes("Синус-лифтинг &amp;"), "Must NOT contain & in scenario");
		assert.ok(!html.includes("Articaini 4% 1:100k"), "Must NOT hardcode Articaini template when empty");
		assert.ok(!html.includes("TS3S3510S") && !html.includes("TS3S4010S"), "Must NOT hardcode implant catalog article when empty");
		assert.ok(!html.includes("кость D2 (Misch)"), "Must NOT hardcode Misch D2 when empty");
		assert.ok(!html.includes("043/у"), "No Soviet order numbers in rendered HTML");
		assert.ok(!html.includes("804н"), "No order numbers in rendered HTML");
		assert.ok(!html.includes("54-ФЗ"), "No fiscal law numbers in rendered HTML");
	});

	it("13. surgeryHubApi throws explicit errors instead of silent fallbacks on !res.ok (404 returns null only for optional context)", async () => {
		const origFetch = globalThis.fetch;
		const samplePatientUuid = "01945000-0000-7000-8000-000000000101";
		try {
			globalThis.fetch = (async () => new Response(JSON.stringify({ error: "Access denied" }), { status: 403 })) as typeof fetch;
			await assert.rejects(() => fetchSurgeryPricelist(), /HTTP 403/);
			await assert.rejects(
				() => fetchSurgeryPatients(""),
				(err: unknown) =>
					err instanceof HttpResponseError &&
					err.status === 403 &&
					/Access denied/i.test(err.message),
			);
			await assert.rejects(() => fetchSurgeryDoctors(), /HTTP 403/);
			await assert.rejects(() => fetchSurgeryImplantStock(), /HTTP 403/);
			await assert.rejects(
				() => fetchPatientImplantContext(samplePatientUuid, 46),
				(err: unknown) => err instanceof Error && /прав/i.test(err.message),
			);

			globalThis.fetch = (async () => new Response("", { status: 404 })) as typeof fetch;
			const missingContext = await fetchPatientImplantContext(samplePatientUuid, 46);
			assert.equal(missingContext, null);
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("14. Batch33: SurgeryHubNavigation & SurgeryHubFooter render '—' (never '0 ₽' or fake default prices) in prod without live pricelist", () => {
		setRuntimeDemoMode(false);
		try {
			const navProdHtml = renderToString(
				<SurgeryHubNavigation
					activeScenario="implant"
					onSelectScenario={() => {}}
					activeTab="protocol"
					onSelectTab={() => {}}
				/>,
			);
			assert.ok(navProdHtml.includes("—"), "Navigation must render '—' when live price is absent in prod");
			assert.equal(navProdHtml.includes("0 ₽"), false, "Navigation must NEVER render '0 ₽' when price is absent");
			assert.equal(navProdHtml.includes("0\u00a0₽"), false, "Navigation must NEVER render '0\\u00a0₽' when price is absent");
			for (const fake of ["3\u00a0500", "4\u00a0500", "7\u00a0500", "35\u00a0000", "45\u00a0000", "3500 ₽", "4500 ₽"]) {
				assert.equal(navProdHtml.includes(fake), false, `Navigation must not leak fake price ${fake} in prod`);
			}

			const footerProdHtml = renderToString(
				<SurgeryHubFooter
					scenarioConfig={SURGERY_SCENARIOS.implant}
					selectedTeeth={[46]}
					toothFdi={46}
					livePriceRub={null}
					onPrint={() => {}}
					onSave={() => {}}
				/>,
			);
			assert.ok(footerProdHtml.includes("—"), "Footer must render '—' when livePriceRub is null in prod");
			assert.equal(footerProdHtml.includes("0 ₽"), false, "Footer must NEVER render '0 ₽' when livePriceRub is null");
			assert.equal(footerProdHtml.includes("0\u00a0₽"), false, "Footer must NEVER render '0\\u00a0₽' when livePriceRub is null");
			assert.equal(footerProdHtml.includes("45\u00a0000"), false, "Footer must not leak fake 45 000 in prod");
			assert.equal(footerProdHtml.includes("35\u00a0000"), false, "Footer must not leak fake 35 000 in prod");

			const liveMap = new Map([
				[SURGERY_SCENARIOS.implant.serviceCode, { code: SURGERY_SCENARIOS.implant.serviceCode, priceRub: 52000, priceKopecks: 5200000 }],
			]);
			const navLiveHtml = renderToString(
				<SurgeryHubNavigation
					activeScenario="implant"
					onSelectScenario={() => {}}
					activeTab="protocol"
					onSelectTab={() => {}}
					livePricelistMap={liveMap}
				/>,
			);
			assert.ok(navLiveHtml.includes("52\u00a0000 ₽") || navLiveHtml.includes("52 000 ₽"), "Navigation must render live pricelist price");

			const footerLiveHtml = renderToString(
				<SurgeryHubFooter
					scenarioConfig={SURGERY_SCENARIOS.implant}
					selectedTeeth={[36, 46]}
					toothFdi={36}
					livePriceRub={52000}
					onPrint={() => {}}
					onSave={() => {}}
				/>,
			);
			assert.ok(footerLiveHtml.includes("104\u00a0000 ₽") || footerLiveHtml.includes("104 000 ₽"), "Footer must multiply live price by teeth count");

			const footerFreeExplicitHtml = renderToString(
				<SurgeryHubFooter
					scenarioConfig={SURGERY_SCENARIOS.extraction}
					selectedTeeth={[36]}
					toothFdi={36}
					livePriceRub={0}
					onPrint={() => {}}
					onSave={() => {}}
				/>,
			);
			assert.ok(footerFreeExplicitHtml.includes("0 ₽"), "Footer must render explicit 0 ₽ when server pricelist explicitly sets 0");
		} finally {
			setRuntimeDemoMode(null);
		}

		setRuntimeDemoMode(true);
		try {
			const navDemoHtml = renderToString(
				<SurgeryHubNavigation
					activeScenario="implant"
					onSelectScenario={() => {}}
					activeTab="protocol"
					onSelectTab={() => {}}
				/>,
			);
			assert.ok(navDemoHtml.includes("₽"), "Demo mode may show reference prices");
		} finally {
			setRuntimeDemoMode(null);
		}
	});

	it("15. Batch46: fetchSurgeryPricelist keeps explicit 0 RUB warranty rows and rejects null/empty/NaN/negative/malformed", async () => {
		assert.deepEqual(parseSurgeryPricelistRow({ code: "FREE.0", priceKopecks: 0 }), { code: "FREE.0", priceRub: 0, priceKopecks: 0 });
		assert.deepEqual(parseSurgeryPricelistRow({ code: "FREE.STR", priceKopecks: "0" }), { code: "FREE.STR", priceRub: 0, priceKopecks: 0 });
		assert.deepEqual(parseSurgeryPricelistRow({ code: "FREE.BIG", priceKopecks: 0n }), { code: "FREE.BIG", priceRub: 0, priceKopecks: 0 });
		assert.deepEqual(parseSurgeryPricelistRow({ code: "FREE.RUB", priceRub: 0 }), { code: "FREE.RUB", priceRub: 0, priceKopecks: 0 });
		assert.deepEqual(parseSurgeryPricelistRow({ code: "FREE.RUBSTR", priceRub: "0,00" }), { code: "FREE.RUBSTR", priceRub: 0, priceKopecks: 0 });
		assert.deepEqual(parseSurgeryPricelistRow({ code: "RU.FMT", priceRub: "4 500,50" }), { code: "RU.FMT", priceRub: 4500.5, priceKopecks: 450050 });
		assert.deepEqual(parseSurgeryPricelistRow({ code: "KOP.WINS", priceKopecks: "0", priceRub: 45000 }), { code: "KOP.WINS", priceRub: 0, priceKopecks: 0 });
		assert.deepEqual(parseSurgeryPricelistRow({ code: "EMPTY.KOP", priceKopecks: "", priceRub: 1200 }), { code: "EMPTY.KOP", priceRub: 1200, priceKopecks: 120000 });
		assert.equal(parseSurgeryPricelistRow({ code: "BAD.NULL", priceKopecks: null, priceRub: null }), null);
		assert.equal(parseSurgeryPricelistRow({ code: "BAD.EMPTY", priceKopecks: "", priceRub: "" }), null);
		assert.equal(parseSurgeryPricelistRow({ code: "BAD.ABC", priceRub: "abc" }), null);
		assert.equal(parseSurgeryPricelistRow({ code: "BAD.NAN", priceRub: Number.NaN }), null);
		assert.equal(parseSurgeryPricelistRow({ code: "BAD.NEG", priceRub: -100 }), null);
		assert.equal(parseSurgeryPricelistRow({ code: "BAD.NEGKOP", priceKopecks: -1 }), null);
		assert.equal(parseSurgeryPricelistRow({ code: "BAD.FLOATKOP", priceKopecks: "12.5" }), null);
		assert.equal(parseSurgeryPricelistRow({ code: "BAD.INACT", isActive: false, priceKopecks: 1000 }), null);
		assert.equal(parseSurgeryPricelistRow({ code: "", priceKopecks: 1000 }), null);

		const origFetch = globalThis.fetch;
		try {
			globalThis.fetch = (async () =>
				new Response(
					JSON.stringify({
						success: true,
						data: {
							items: [
								{ code: "A16.07.054", priceKopecks: "0" },
								{ code: "A16.07.001", priceRub: "3 500,25" },
								{ code: "NULL.ROW", priceKopecks: null, priceRub: null },
								{ code: "EMPTY.ROW", priceRub: "" },
								{ code: "JUNK.ROW", priceRub: "abc" },
								{ code: "NEG.ROW", priceRub: -500 },
							],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				)) as typeof fetch;

			const map = await fetchSurgeryPricelist();
			assert.equal(map.size, 2);
			assert.deepEqual(map.get("A16.07.054"), { code: "A16.07.054", priceRub: 0, priceKopecks: 0 });
			assert.deepEqual(map.get("A16.07.001"), { code: "A16.07.001", priceRub: 3500.25, priceKopecks: 350025 });
			assert.equal(map.has("NULL.ROW"), false);
			assert.equal(map.has("EMPTY.ROW"), false);
			assert.equal(map.has("JUNK.ROW"), false);
			assert.equal(map.has("NEG.ROW"), false);
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("16. Batch46: submitSurgeryToApi propagates billingUnresolved/invoiceCreated/messageRu for single and batch implants", async () => {
		const origFetch = globalThis.fetch;
		try {
			globalThis.fetch = (async () =>
				new Response(
					JSON.stringify({
						success: true,
						data: {
							billingUnresolved: true,
							invoiceCreated: false,
							messageRu: "Имплантация сохранена. Для выставления счёта укажите цену в прайсе или в счёте вручную.",
						},
					}),
					{ status: 201, headers: { "Content-Type": "application/json" } },
				)) as typeof fetch;

			const emptySpec = () => ({
				diameterMm: 4.1,
				lengthMm: 10,
				torqueNcm: 35,
				isqValue: 74,
				capType: "" as const,
				lotNumber: "",
				serialNumber: "",
				catalogArticle: "",
			});
			const baseArgs = {
				targetId: "11111111-1111-4111-8111-111111111111",
				activeScenario: "implant" as const,
				scenarioConfig: SURGERY_SCENARIOS.implant,
				toothFdi: 36,
				getToothSpec: emptySpec,
				implantBrandId: "straumann",
				effectiveInventoryItemId: undefined,
				isGuidedSurgery: false,
				guidedSleeveDiameterMm: 5,
				guidedSleeveOffsetMm: 2,
				surgicalGuideTemplateId: "",
				selectedGraft: "",
				selectedMembrane: "",
				selectedSuture: "",
				diaryText: "Протокол",
				baseLot: "",
				dateIso: "2026-12-29T10:00:00.000Z",
				inventoryOverdraftActive: false,
			};

			const singleRes = await submitSurgeryToApi({ ...baseArgs, teethToProcess: [36] });
			assert.equal(singleRes.ok, true);
			assert.equal(singleRes.billingUnresolved, true);
			assert.equal(singleRes.invoiceCreated, false);
			assert.ok(singleRes.messageRu?.includes("Имплантация сохранена"));

			const batchRes = await submitSurgeryToApi({ ...baseArgs, teethToProcess: [36, 46] });
			assert.equal(batchRes.ok, true);
			assert.equal(batchRes.billingUnresolved, true);
			assert.equal(batchRes.invoiceCreated, false);
			assert.ok(batchRes.messageRu?.includes("Имплантация сохранена"));
		} finally {
			globalThis.fetch = origFetch;
		}
	});
});
