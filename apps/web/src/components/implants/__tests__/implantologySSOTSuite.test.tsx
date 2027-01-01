/**
 * implantologySSOTSuite.test.tsx — Канонический тестовый сьют SSOT имплантологии (DENTE CRM).
 * Валидирует 6 систем имплантации РФ, диапазоны торка 35–45 Н·см, ISQ 65–85,
 * формулу FDI 11–48, остеоденситометрию Misch D1–D4, целочисленные копейки и гарантийный паспорт.
 * Выполнен на чистом node:test и node:assert/strict (Мандаты 8e, 8n, 8am, 8b).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	CANONICAL_IMPLANT_SYSTEMS,
	NORMALIZED_IMPLANT_SYSTEMS,
	getImplantDemoReferencePrice,
	SURGICAL_QUICK_TEMPLATES,
	FDI_SURGICAL_PRESETS,
	WEB_TO_SHARED_BRAND_MAP,
	findImplantSystem,
	getAvailableDiameters,
	getAvailableLengths,
	getRecommendedTorqueNcm,
	resolveImplantSystem,
	resolveNormalizedBrand,
	resolveSharedBrandId,
	resolveSharedImplantSpec,
	resolveWebBrandId,
	getMischBoneDensityByToothFdi,
	getRecommendedTorqueZone,
	formatKopecksToRubles,
	generateWarrantyPassportRecord,
	buildSoapSurgeryDiaryText,
	type CanonicalImplantSystemId,
} from "../implantCatalogData";
import { computeOsteointegrationDate, createDefaultPassportRecord } from "../implantQuickPresets";
import { setRuntimeDemoMode } from "../../../lib/demoMode";

describe("🏛️ Canonical Implantology & Surgical SSOT Suite (DENTE CRM)", () => {
	it("1. Verifies 6 key implant systems widely used in the Russian Federation", () => {
		const requiredSystems: CanonicalImplantSystemId[] = [
			"osstem",
			"straumann",
			"dentium",
			"nobel_biocare",
			"astra_tech",
			"anyridge",
		];

		for (const sysId of requiredSystems) {
			const sys = CANONICAL_IMPLANT_SYSTEMS[sysId];
			assert.ok(sys, `System ${sysId} must exist in canonical registry`);
			assert.ok(sys.brandName.length > 0, `System ${sysId} must have brandName`);
			assert.ok(sys.countryRu.length > 0, `System ${sysId} must have country`);
			assert.ok(sys.manufacturer.length > 0, `System ${sysId} must have manufacturer`);
			assert.equal(sys.connectionType, "conical", "Modern systems in RF must have conical connection");
			assert.ok(sys.screwdriverType.length > 0, "Must specify screwdriver type");

			// Типоразмеры: диаметр 3.0–5.5 мм, длина 7.0–14.0 мм
			for (const d of sys.diametersMm) {
				assert.ok(d >= 3.0 && d <= 5.5, `Diameter ${d} mm must be in clinical range`);
			}
			for (const l of sys.lengthsMm) {
				assert.ok(l >= 7.0 && l <= 14.0, `Length ${l} mm must be in clinical range`);
			}

			// Проверка торка и стабильности
			assert.ok(sys.defaultTorqueNcm >= 30 && sys.defaultTorqueNcm <= 45, "Default torque must be 30..45 N·cm");
			assert.ok(sys.maxSafeTorqueNcm >= 40 && sys.maxSafeTorqueNcm <= 50, "Max safe torque must be 40..50 N·cm");
			assert.ok(sys.recommendedIsqRange[0] >= 65 && sys.recommendedIsqRange[1] <= 85, "ISQ range must be within 65..85");

			// Финансы: прод-экспорт не содержит зашитых цен (null), демо-ориентиры только за isDemoShowcaseMode()
			assert.equal(sys.implantCostKopecks, null, "Prod canonical implantCostKopecks must be null");
			assert.equal(sys.patientPriceKopecks, null, "Prod canonical patientPriceKopecks must be null");
			setRuntimeDemoMode(true);
			try {
				const demoRef = getImplantDemoReferencePrice(sysId);
				assert.ok(demoRef, `Demo ref price must exist for ${sysId}`);
				assert.ok(typeof demoRef.implantCostKopecks === "bigint", "Cost must be BigInt");
				assert.ok(typeof demoRef.patientPriceKopecks === "bigint", "Price must be BigInt");
				assert.ok(demoRef.patientPriceKopecks > demoRef.implantCostKopecks, "Patient price must exceed cost");
			} finally {
				setRuntimeDemoMode(null);
			}
		}
	});

	it("2. Verifies torque green zone (35–45 N·cm) and ISQ primary stability", () => {
		// Ниже нормы (<35 Н·см)
		const under = getRecommendedTorqueZone(25);
		assert.equal(under.status, "under_torque");
		assert.ok(under.labelRu.includes("<35"), "Should warn about low torque");

		// Зеленая зона оптимума (35–45 Н·см)
		const opt35 = getRecommendedTorqueZone(35);
		assert.equal(opt35.status, "optimal_green");
		assert.ok(opt35.labelRu.includes("35–45"), "Should indicate optimal green zone");

		const opt40 = getRecommendedTorqueZone(40);
		assert.equal(opt40.status, "optimal_green");

		const opt45 = getRecommendedTorqueZone(45);
		assert.equal(opt45.status, "optimal_green");

		// Превышение (>45 Н·см)
		const over = getRecommendedTorqueZone(50);
		assert.equal(over.status, "over_torque");
		assert.ok(over.labelRu.includes(">45"), "Should warn about over-torque");
	});

	it("3. Verifies anatomical Misch bone density mapping across FDI dental arch (11–48)", () => {
		// D1: Фронтальный отдел нижней челюсти
		assert.equal(getMischBoneDensityByToothFdi(41), "D1");
		assert.equal(getMischBoneDensityByToothFdi(32), "D1");
		assert.equal(getMischBoneDensityByToothFdi(43), "D1");

		// D2: Боковой отдел нижней челюсти
		assert.equal(getMischBoneDensityByToothFdi(46), "D2");
		assert.equal(getMischBoneDensityByToothFdi(35), "D2");

		// D3: Верхняя челюсть
		assert.equal(getMischBoneDensityByToothFdi(11), "D3");
		assert.equal(getMischBoneDensityByToothFdi(16), "D3");
		assert.equal(getMischBoneDensityByToothFdi(24), "D3");

		// D4: Бугры верхней челюсти
		assert.equal(getMischBoneDensityByToothFdi(17), "D4");
		assert.equal(getMischBoneDensityByToothFdi(28), "D4");
	});

	it("4. Verifies 1-click clinical surgical templates", () => {
		assert.equal(SURGICAL_QUICK_TEMPLATES.length, 4, "Must offer 4 standard surgical templates");

		// 1. Немедленная имплантация
		const imm = SURGICAL_QUICK_TEMPLATES.find((t) => t.id === "immediate_extraction");
		assert.ok(imm, "Immediate template must exist");
		assert.equal(imm.stage, "one_stage_healing_abutment");
		assert.equal(imm.defaultTorqueNcm, 40);
		assert.equal(imm.isImmediateLoading, true);
		assert.equal(imm.boneGraftRequired, true);

		// 2. Классическая двухэтапная
		const classic = SURGICAL_QUICK_TEMPLATES.find((t) => t.id === "classic_two_stage");
		assert.ok(classic, "Classic template must exist");
		assert.equal(classic.stage, "two_stage_plug");
		assert.equal(classic.defaultTorqueNcm, 35);
		assert.equal(classic.boneGraftRequired, false);

		// 3. Закрытый синус-лифтинг
		const sinus = SURGICAL_QUICK_TEMPLATES.find((t) => t.id === "closed_sinus_lift");
		assert.ok(sinus, "Sinus lift template must exist");
		assert.equal(sinus.boneGraftRequired, true);

		// 4. Формирователь десны
		const fdm = SURGICAL_QUICK_TEMPLATES.find((t) => t.id === "healing_abutment_placement");
		assert.ok(fdm, "FDM template must exist");
		assert.equal(fdm.stage, "one_stage_healing_abutment");
		assert.equal(fdm.defaultTorqueNcm, 15);
	});

	it("5. Verifies warranty passport keeps lotNumber empty in prod, preserves explicit lot, and gates demo LOT- generation", () => {
		setRuntimeDemoMode(false);
		let passport;
		try {
			passport = generateWarrantyPassportRecord({
				toothFdi: 46,
				systemId: "osstem",
				diameterMm: 4.0,
				lengthMm: 10.0,
				torqueNcm: 35,
				isq: 74,
				stage: "one_stage_healing_abutment",
				patientName: "Смирнов Алексей Петрович",
				doctorName: "Д-р Воронов А. В.",
			});

			assert.ok(passport.passportId.startsWith("PASS-IMP-46-"), "Passport ID must follow format");
			assert.equal(passport.brandName, "Osstem");
			assert.equal(passport.diameterMm, 4.0);
			assert.equal(passport.lengthMm, 10.0);
			assert.equal(passport.insertionTorqueNcm, 35);
			assert.equal(passport.isqValue, 74);
			assert.equal(passport.lotNumber, "", "Production mode must not fabricate LOT- number");
			assert.equal(passport.serialNumber, "", "Production mode must not fabricate SN- number");
			assert.ok(passport.expectedOsteointegrationDateIso.length === 10, "Osteointegration date must be ISO date");

			// Валидация QR-пейлоада
			const qrData = JSON.parse(passport.verificationQrPayload);
			assert.equal(qrData.brand, "Osstem");
			assert.equal(qrData.toothFdi, 46);
			assert.equal(qrData.lot, "");
			assert.equal(qrData.sn, "");

			const explicitLot = generateWarrantyPassportRecord({
				toothFdi: 46,
				systemId: "osstem",
				lotNumber: "LOT-24C1208",
				serialNumber: "SN-REAL-123",
			});
			assert.equal(explicitLot.lotNumber, "LOT-24C1208");
			assert.equal(explicitLot.serialNumber, "SN-REAL-123");
		} finally {
			setRuntimeDemoMode(null);
		}

		setRuntimeDemoMode(true);
		try {
			const demoPassport = generateWarrantyPassportRecord({
				toothFdi: 46,
				systemId: "osstem",
				surgeryDateIso: "2026-12-29",
			});
			assert.equal(demoPassport.lotNumber, "LOT-OSS-20261229");
			assert.equal(demoPassport.serialNumber, "SN-46-20261229");
		} finally {
			setRuntimeDemoMode(null);
		}
	});

	it("6. Verifies currency formatting in integer kopecks without float errors", () => {
		const formattedCost = formatKopecksToRubles(1250000n);
		assert.ok(formattedCost.includes("12") && formattedCost.includes("500"), "Cost 1250000 kopecks must format as 12 500 ₽");

		const formattedPrice = formatKopecksToRubles(6500000n);
		assert.ok(formattedPrice.includes("65") && formattedPrice.includes("000"), "Price 6500000 kopecks must format as 65 000 ₽");
	});

	it("7. Verifies automatic SOAP diary synthesis for electronic health record (EHR)", () => {
		const diary = buildSoapSurgeryDiaryText({
			toothFdi: 46,
			boneDensity: "D2",
			brandName: "Osstem",
			lineName: "TS III SA",
			diameterMm: 4.0,
			lengthMm: 10.0,
			torqueNcm: 35,
			isqValue: 74,
			screwdriverAliasRu: "Шестигранник 1.2 мм",
			stage: "one_stage_healing_abutment",
			isGbrPerformed: false,
		});

		assert.ok(diary.includes("Дневник хирургического приёма"), "Header must be present");
		assert.ok(diary.includes("зуб 46"), "Tooth FDI must be specified");
		assert.ok(diary.includes("Misch: D2"), "Bone density must be in diary");
		assert.ok(diary.includes("Osstem TS III SA"), "Implant system line must be recorded");
		assert.ok(diary.includes("35 Н·см"), "Torque must be recorded");
		assert.ok(diary.includes("ISQ: 74"), "ISQ must be recorded");
		assert.ok(diary.includes("формирователя десны"), "Stage must be documented");
		assert.ok(diary.includes("Гемостаз полный"), "Hemostasis must be noted");
	});

	it("8. Verifies honest brand resolution without silent osstem fallback", () => {
		assert.equal(resolveImplantSystem("straumann blx")?.id, "straumann");
		assert.equal(resolveImplantSystem("nobel active cc")?.id, "nobel_biocare");
		assert.equal(resolveImplantSystem("dentium superline")?.id, "dentium");
		assert.equal(resolveImplantSystem("astra tech ev")?.id, "astra_tech");
		assert.equal(resolveImplantSystem("megagen anyridge")?.id, "anyridge");
		assert.equal(resolveImplantSystem("osstem ts iii")?.id, "osstem");
		assert.equal(resolveImplantSystem("mis seven")?.id, "mis");
		assert.equal(resolveImplantSystem("unknown"), null);
		assert.equal(resolveImplantSystem(""), null);
		assert.equal(resolveImplantSystem("dismiss"), null);
		assert.equal(resolveImplantSystem("toString"), null);

		assert.equal(resolveNormalizedBrand("unknown"), null);
		assert.equal(resolveNormalizedBrand(""), null);
		assert.equal(findImplantSystem("unknown"), null);
		assert.equal(findImplantSystem("mis"), null);
		assert.deepEqual(getAvailableDiameters("unknown"), []);
		assert.deepEqual(getAvailableLengths("unknown"), []);

		assert.equal(WEB_TO_SHARED_BRAND_MAP.mis, null);
		assert.notEqual(WEB_TO_SHARED_BRAND_MAP.mis, "osstem");
		assert.equal(resolveWebBrandId("mis"), "mis");
		assert.equal(resolveWebBrandId("unknown"), null);
		assert.equal(resolveWebBrandId(""), null);
		assert.equal(resolveWebBrandId("constructor"), null);
		assert.equal(resolveSharedBrandId("mis"), null);
		assert.equal(resolveSharedBrandId("unknown"), null);
		assert.equal(resolveSharedBrandId(""), null);
		assert.equal(resolveSharedBrandId("nobel_biocare"), "nobel");
		assert.equal(resolveSharedBrandId("astra_tech"), "astra");
		assert.equal(resolveSharedImplantSpec("mis"), null);
		assert.equal(resolveSharedImplantSpec("straumann")?.id, "straumann");
		assert.equal(getRecommendedTorqueNcm("mis", "insertion"), 35);

		for (const sys of Object.values(NORMALIZED_IMPLANT_SYSTEMS)) {
			assert.equal("defaultKitPriceRub" in sys, false, `${sys.id} must not expose float defaultKitPriceRub`);
			assert.equal(sys.defaultKitPriceKopecks, null, `${sys.id} prod defaultKitPriceKopecks must be null`);
		}
	});

	it("9. Hardens passport prices (!isDemo), UUIDv7 uniqueness, calendar months, Asia/Vladivostok TZ, and Russian warranty copy", () => {
		setRuntimeDemoMode(false);
		try {
			const prodOsstem = createDefaultPassportRecord({ toothFdi: 46, brand: "Osstem" });
			assert.equal(prodOsstem.brand, "Osstem");
			assert.equal(prodOsstem.model, "TS III SA");
			assert.equal(prodOsstem.diameterMm, 4.0);
			assert.equal(prodOsstem.lengthMm, 10.0);
			assert.equal(prodOsstem.torqueNcm, 35);
			assert.equal(prodOsstem.operationPriceRub, undefined);
			assert.equal(prodOsstem.implantCostRub, undefined);
			assert.equal(prodOsstem.operationPriceKopecks, undefined);
			assert.equal(prodOsstem.implantCostKopecks, undefined);
			assert.equal(prodOsstem.doctorGrossMarginRub, undefined);
			assert.equal(prodOsstem.doctorGrossMarginKopecks, undefined);
			assert.equal("operationPriceRub" in prodOsstem, false);
			assert.equal("operationPriceKopecks" in prodOsstem, false);

			const prodExplicitZero = createDefaultPassportRecord({
				toothFdi: 46,
				brand: "Osstem",
				operationPriceKopecks: 0n,
				implantCostKopecks: 0n,
			});
			assert.equal(prodExplicitZero.operationPriceKopecks, 0n);
			assert.equal(prodExplicitZero.operationPriceRub, 0);
			assert.equal(prodExplicitZero.implantCostKopecks, 0n);
			assert.equal(prodExplicitZero.implantCostRub, 0);
			assert.equal(prodExplicitZero.doctorGrossMarginKopecks, 0n);
			assert.equal(prodExplicitZero.netDoctorIncomeKopecks, 0n);

			const prodOnlyOpPrice = createDefaultPassportRecord({
				toothFdi: 46,
				brand: "Osstem",
				operationPriceRub: 0,
			});
			assert.equal(prodOnlyOpPrice.operationPriceKopecks, 0n);
			assert.equal(prodOnlyOpPrice.operationPriceRub, 0);
			assert.equal("implantCostRub" in prodOnlyOpPrice, false);
			assert.equal("doctorGrossMarginRub" in prodOnlyOpPrice, false);

			const prodWithExplicitPrice = createDefaultPassportRecord({
				toothFdi: 46,
				brand: "Osstem",
				operationPriceRub: 52000,
				implantCostRub: 18000,
			});
			assert.equal(prodWithExplicitPrice.operationPriceRub, 52000);
			assert.equal(prodWithExplicitPrice.implantCostRub, 18000);
			assert.equal(prodWithExplicitPrice.operationPriceKopecks, 5200000n);
			assert.equal(prodWithExplicitPrice.implantCostKopecks, 1800000n);
			assert.equal(prodWithExplicitPrice.doctorGrossMarginKopecks, 3400000n);
			assert.equal(prodWithExplicitPrice.netDoctorIncomeKopecks, 3400000n);

			const prodExactKopecks = createDefaultPassportRecord({
				toothFdi: 46,
				brand: "Osstem",
				operationPriceKopecks: 5200050n,
				implantCostKopecks: 1800025n,
				consumablesCostKopecks: 150000n,
			});
			assert.equal(prodExactKopecks.operationPriceRub, 52000.5);
			assert.equal(prodExactKopecks.implantCostRub, 18000.25);
			assert.equal(prodExactKopecks.consumablesCostRub, 1500);
			assert.equal(prodExactKopecks.doctorGrossMarginKopecks, 3250025n);
			assert.equal(prodExactKopecks.netDoctorIncomeKopecks, 3250025n);

			const prodLoss = createDefaultPassportRecord({
				toothFdi: 46,
				brand: "Osstem",
				operationPriceKopecks: 1000000n,
				implantCostKopecks: 1800000n,
			});
			assert.equal(prodLoss.doctorGrossMarginKopecks, -800000n);
			assert.equal(prodLoss.netDoctorIncomeKopecks, 0n);

			assert.throws(() => createDefaultPassportRecord({ toothFdi: 46, brand: "Osstem", operationPriceRub: -1 }), RangeError);
			assert.throws(() => createDefaultPassportRecord({ toothFdi: 46, brand: "Osstem", operationPriceRub: Number.NaN }), RangeError);
			assert.throws(() => createDefaultPassportRecord({ toothFdi: 46, brand: "Osstem", implantCostRub: Number.POSITIVE_INFINITY }), RangeError);
			assert.throws(() => createDefaultPassportRecord({ toothFdi: 46, brand: "Osstem", operationPriceKopecks: -1n }), RangeError);
			assert.throws(() => createDefaultPassportRecord({ toothFdi: 46, brand: "Osstem", consumablesCostKopecks: 12.5 }), RangeError);

			const p1 = createDefaultPassportRecord({ toothFdi: 46, brand: "Osstem" });
			const p2 = createDefaultPassportRecord({ toothFdi: 46, brand: "Osstem" });
			assert.notEqual(p1.passportId, p2.passportId);
		} finally {
			setRuntimeDemoMode(null);
		}

		setRuntimeDemoMode(true);
		try {
			const demoOsstem = createDefaultPassportRecord({ toothFdi: 46, brand: "Osstem" });
			assert.equal(demoOsstem.operationPriceRub, 45000);
			assert.equal(demoOsstem.operationPriceKopecks, 4500000n);
			assert.equal(demoOsstem.implantCostRub, 12500);
			assert.equal(demoOsstem.implantCostKopecks, 1250000n);
			assert.equal(demoOsstem.consumablesCostRub, 0);
			assert.equal(demoOsstem.doctorGrossMarginKopecks, 3250000n);

			const demoZeroOverride = createDefaultPassportRecord({
				toothFdi: 46,
				brand: "Osstem",
				operationPriceKopecks: 0n,
				implantCostKopecks: 0n,
			});
			assert.equal(demoZeroOverride.operationPriceKopecks, 0n);
			assert.equal(demoZeroOverride.implantCostKopecks, 0n);

			const demoBlank = createDefaultPassportRecord({});
			assert.equal(demoBlank.brand, "Osstem");
			assert.equal(demoBlank.operationPriceRub, 45000);
		} finally {
			setRuntimeDemoMode(null);
		}

		// Two UUIDv7 IDs generated in the exact same millisecond share timestamp prefix in demo mode
		const uuidA = "01960f00-1234-7000-8000-000000000001";
		const uuidB = "01960f00-1234-7000-8000-000000000002";
		setRuntimeDemoMode(true);
		let wA;
		let wB;
		try {
			wA = generateWarrantyPassportRecord({ toothFdi: 46, systemId: "osstem", patientId: uuidA, surgeryDateIso: "2026-11-30" });
			wB = generateWarrantyPassportRecord({ toothFdi: 46, systemId: "osstem", patientId: uuidB, surgeryDateIso: "2026-11-30" });
		} finally {
			setRuntimeDemoMode(null);
		}
		assert.notEqual(wA.passportId, wB.passportId);
		assert.notEqual(wA.serialNumber, wB.serialNumber);
		assert.equal(wA.expectedOsteointegrationDateIso, "2027-02-28");
		assert.equal(wB.expectedOsteointegrationDateIso, "2027-02-28");

		// Leap year calendar month clamping (no +30 days drift)
		const wLeap = generateWarrantyPassportRecord({ toothFdi: 16, systemId: "straumann", surgeryDateIso: "2027-09-30" });
		assert.equal(wLeap.expectedOsteointegrationDateIso, "2028-02-29");

		// Midnight boundary in Asia/Vladivostok vs Europe/Moscow
		const vvoInstant = "2026-12-31T14:30:00Z";
		const wVvo = generateWarrantyPassportRecord({
			toothFdi: 46,
			systemId: "dentium",
			clinicTimezone: "Asia/Vladivostok",
			referenceDate: vvoInstant,
		});
		const wMsk = generateWarrantyPassportRecord({
			toothFdi: 46,
			systemId: "dentium",
			clinicTimezone: "Europe/Moscow",
			referenceDate: vvoInstant,
		});
		assert.equal(wVvo.surgeryDateIso, "2027-01-01");
		assert.equal(wVvo.expectedOsteointegrationDateIso, "2027-04-01");
		assert.equal(wMsk.surgeryDateIso, "2026-12-31");
		assert.equal(wMsk.expectedOsteointegrationDateIso, "2027-03-31");

		const osteoVvo = computeOsteointegrationDate(vvoInstant, 46, "Asia/Vladivostok");
		const osteoMsk = computeOsteointegrationDate(vvoInstant, 46, "Europe/Moscow");
		assert.ok(osteoVvo.includes("1 апреля 2027"), `Expected 1 апреля 2027, got ${osteoVvo}`);
		assert.ok(osteoMsk.includes("31 марта 2027"), `Expected 31 марта 2027, got ${osteoMsk}`);

		const qrData = JSON.parse(wVvo.verificationQrPayload) as { warranty: string };
		assert.equal(qrData.warranty, "Гарантия производителя и клиники по договору");
		assert.equal(wVvo.verificationQrPayload.includes("Пожизненная"), false);
		assert.equal(wVvo.verificationQrPayload.includes("Lifetime Manufacturer"), false);

		assert.throws(
			() => generateWarrantyPassportRecord({ toothFdi: 46, systemId: "unknown_system" as CanonicalImplantSystemId }),
			RangeError,
		);
	});

	it("10. Gates hardcoded implant prices out of generateWarrantyPassportRecord in production and validates explicit kopecks", () => {
		setRuntimeDemoMode(false);
		try {
			const prodDefault = generateWarrantyPassportRecord({ toothFdi: 46, systemId: "osstem" });
			assert.equal(prodDefault.implantCostKopecks, 0n, "Prod warranty passport must not leak reference implantCostKopecks");
			assert.equal(prodDefault.patientPriceKopecks, 0n, "Prod warranty passport must not leak reference patientPriceKopecks");

			const prodExplicitBigInt = generateWarrantyPassportRecord({
				toothFdi: 46,
				systemId: "straumann",
				implantCostKopecks: 2950000n,
				patientPriceKopecks: 6100000n,
			});
			assert.equal(prodExplicitBigInt.implantCostKopecks, 2950000n);
			assert.equal(prodExplicitBigInt.patientPriceKopecks, 6100000n);

			const prodExplicitNumber = generateWarrantyPassportRecord({
				toothFdi: 46,
				systemId: "dentium",
				implantCostKopecks: 1500000,
				patientPriceKopecks: 4000000,
			});
			assert.equal(prodExplicitNumber.implantCostKopecks, 1500000n);
			assert.equal(prodExplicitNumber.patientPriceKopecks, 4000000n);

			assert.throws(
				() => generateWarrantyPassportRecord({ toothFdi: 46, systemId: "osstem", implantCostKopecks: -1n }),
				RangeError,
			);
			assert.throws(
				() => generateWarrantyPassportRecord({ toothFdi: 46, systemId: "osstem", patientPriceKopecks: -100 }),
				RangeError,
			);
			assert.throws(
				() => generateWarrantyPassportRecord({ toothFdi: 46, systemId: "osstem", implantCostKopecks: 12.5 }),
				RangeError,
			);
			assert.throws(
				() => generateWarrantyPassportRecord({ toothFdi: 46, systemId: "osstem", patientPriceKopecks: Number.NaN }),
				RangeError,
			);
			assert.throws(
				() => generateWarrantyPassportRecord({ toothFdi: 46, systemId: "osstem", patientPriceKopecks: Number.POSITIVE_INFINITY }),
				RangeError,
			);
			assert.throws(
				() => generateWarrantyPassportRecord({ toothFdi: 46, systemId: "osstem", implantCostKopecks: Number.MAX_SAFE_INTEGER + 2 }),
				RangeError,
			);
		} finally {
			setRuntimeDemoMode(null);
		}

		setRuntimeDemoMode(true);
		try {
			const demoDefault = generateWarrantyPassportRecord({ toothFdi: 46, systemId: "straumann" });
			const straumannRef = getImplantDemoReferencePrice("straumann");
			assert.ok(straumannRef);
			assert.equal(demoDefault.implantCostKopecks, straumannRef.implantCostKopecks);
			assert.equal(demoDefault.patientPriceKopecks, straumannRef.patientPriceKopecks);

			const demoExplicitZero = generateWarrantyPassportRecord({
				toothFdi: 46,
				systemId: "straumann",
				implantCostKopecks: 0n,
				patientPriceKopecks: 0,
			});
			assert.equal(demoExplicitZero.implantCostKopecks, 0n, "Explicit 0n must not be replaced by demo fallback");
			assert.equal(demoExplicitZero.patientPriceKopecks, 0n, "Explicit 0 must not be replaced by demo fallback");
		} finally {
			setRuntimeDemoMode(null);
		}
	});
});
