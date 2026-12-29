import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	FAST_IMPLANT_SYSTEM_PRESETS,
	buildSoapSurgeryDiaryText,
	computeOsteointegrationDate,
	createDefaultPassportRecord,
	createFastImplantPreset,
	generateWarrantyPassportRecord,
	getBoneDensityByToothFdi,
	getAnatomicalImplantDefaults,
} from "../implantQuickPresets";
import { setRuntimeDemoMode } from "../../../lib/demoMode";

describe("Implant Passport Defaults & Anatomical Norms", () => {
	it("1. Preset catalog contains standard systems with 35 N/cm default torque", () => {
		const brands = FAST_IMPLANT_SYSTEM_PRESETS.map((p) => p.brand);
		assert.ok(brands.includes("Osstem"), "Must have Osstem");
		assert.ok(brands.includes("Straumann"), "Must have Straumann");
		assert.ok(brands.includes("Nobel Biocare"), "Must have Nobel Biocare");
		assert.ok(brands.includes("Dentium"), "Must have Dentium");

		for (const preset of FAST_IMPLANT_SYSTEM_PRESETS) {
			assert.equal(preset.defaultTorqueNcm, 35, `Preset ${preset.brand} must default to 35 N/cm`);
			assert.ok(preset.defaultDiameterMm >= 3.5, `Preset ${preset.brand} diameter valid`);
			assert.ok(preset.defaultLengthMm >= 8.0, `Preset ${preset.brand} length valid`);
		}
	});

	it("2. createDefaultPassportRecord keeps lot/serial/expiry honest empty in prod mode and preserves real values", () => {
		setRuntimeDemoMode(false);
		try {
			const prodRecord = createDefaultPassportRecord({
				toothFdi: 46,
				brand: "Osstem",
				patientName: "Сидоров А. В.",
				patientId: "PAT-001",
				doctorName: "Др. Громов",
			});
			assert.equal(prodRecord.toothFdi, 46);
			assert.equal(prodRecord.brand, "Osstem");
			assert.equal(prodRecord.torqueNcm, 35);
			assert.equal(prodRecord.lotNumber, "");
			assert.equal(prodRecord.serialNumber, "");
			assert.equal(prodRecord.expirationDate, "");
			assert.equal(prodRecord.patientName, "Сидоров А. В.");
			assert.equal(prodRecord.doctorName, "Др. Громов");

			const explicitRecord = createDefaultPassportRecord({
				toothFdi: 46,
				brand: "Osstem",
				lotNumber: "LOT-24C1208",
				serialNumber: "SN-884210",
				expirationDate: "2029-12-31",
			});
			assert.equal(explicitRecord.lotNumber, "LOT-24C1208");
			assert.equal(explicitRecord.serialNumber, "SN-884210");
			assert.equal(explicitRecord.expirationDate, "2029-12-31");
		} finally {
			setRuntimeDemoMode(null);
		}

		setRuntimeDemoMode(true);
		try {
			const demoRecord = createDefaultPassportRecord({
				toothFdi: 46,
				brand: "Osstem",
			});
			assert.ok(demoRecord.lotNumber?.includes("LOT-"));
			assert.ok(demoRecord.serialNumber?.includes("SN-"));
			assert.ok((demoRecord.expirationDate?.length ?? 0) > 0);
			assert.equal(demoRecord.patientName, "");
			assert.equal(demoRecord.doctorName, "");
		} finally {
			setRuntimeDemoMode(null);
		}
	});

	it("6. Fast implant presets include capType, ISQ 72, and top 4 implant brands", () => {
		const record = createDefaultPassportRecord({
			toothFdi: 36,
			brand: "Dentium",
			patientName: "Иванов И. И.",
		});
		assert.equal(record.isqDay0, 72, "Default ISQ must be 72");
		assert.equal(record.torqueNcm, 35, "Default torque must be 35 N/cm");
		assert.equal(record.capType, "fdm", "Default capType must be fdm");

		const systems = FAST_IMPLANT_SYSTEM_PRESETS.map((s) => s.brand);
		assert.deepEqual(systems.slice(0, 4), ["Osstem", "Dentium", "Straumann", "Nobel Biocare"]);
	});

	it("12. createDefaultPassportRecord supports doctorId and custom articles", () => {
		const record = createDefaultPassportRecord({
			toothFdi: 14,
			brand: "Dentium",
			doctorId: "DOC-IMPL-007",
			catalogArticle: "FX4010",
		});
		assert.equal(record.doctorId, "DOC-IMPL-007");
		assert.equal(record.catalogArticle, "FX4010");
		assert.equal(record.toothFdi, 14);
	});

	it("14. getAnatomicalImplantDefaults accurately chooses anatomical sizes", () => {
		const molar36 = getAnatomicalImplantDefaults(36);
		assert.equal(molar36.diameterMm, 4.5);
		assert.equal(molar36.lengthMm, 10.0);
		assert.equal(molar36.torqueNcm, 35);
		assert.equal(molar36.boneDensity, "D2");

		const molar46 = getAnatomicalImplantDefaults(46);
		assert.equal(molar46.diameterMm, 4.5);
		assert.equal(molar46.lengthMm, 10.0);

		const incisor11 = getAnatomicalImplantDefaults(11);
		assert.equal(incisor11.diameterMm, 3.5);
		assert.equal(incisor11.lengthMm, 12.0);
		assert.equal(incisor11.boneDensity, "D3");

		const incisor21 = getAnatomicalImplantDefaults(21);
		assert.equal(incisor21.diameterMm, 3.5);
		assert.equal(incisor21.lengthMm, 12.0);

		const premolar14 = getAnatomicalImplantDefaults(14);
		assert.equal(premolar14.diameterMm, 4.0);

		const lowerIncisor31 = getAnatomicalImplantDefaults(31);
		assert.equal(lowerIncisor31.boneDensity, "D1");
	});

	it("15. getBoneDensityByToothFdi determines anatomical Misch bone density (D1..D4)", () => {
		assert.equal(getBoneDensityByToothFdi(41), "D1");
		assert.equal(getBoneDensityByToothFdi(46), "D2");
		assert.equal(getBoneDensityByToothFdi(21), "D3");
		assert.equal(getBoneDensityByToothFdi(17), "D4");
		assert.equal(getBoneDensityByToothFdi(28), "D4");
	});

	it("28. 1-click express surgical protocol defaults to 4.5x10 mm size on molar, Misch D2, 35 N*cm", () => {
		const record = createDefaultPassportRecord({ toothFdi: 46, brand: "Osstem" });
		assert.equal(record.torqueNcm, 35);
		assert.equal(record.boneDensity, "D2");
		assert.equal(record.capType, "fdm");
		assert.equal(record.isqDay0, 72);
	});

	it("29. eliminates phantom #46, actors, placeholder blanks, and hardcoded dates for invalid toothFdi", () => {
		const invalidTeeth: Array<number | null | undefined> = [undefined, null, 0, -46, Number.NaN, 36.5, 55, 85, 99];
		for (const badTooth of invalidTeeth) {
			const defaults = getAnatomicalImplantDefaults(badTooth);
			assert.equal(defaults.toothFdi, null, `getAnatomicalImplantDefaults(${String(badTooth)}) must be null`);
			assert.equal(computeOsteointegrationDate("2026-12-25T10:00:00Z", badTooth), "");

			const record = createDefaultPassportRecord({
				toothFdi: badTooth,
				brand: "MIS",
				patientName: "   ",
				doctorName: "\t ",
			});
			assert.equal(record.toothFdi, null, `createDefaultPassportRecord(${String(badTooth)}) must be null`);
			assert.equal(record.patientName, "");
			assert.equal(record.doctorName, "");
			assert.equal(record.catalogArticle, "");
			assert.equal(record.lotNumber, "");
			assert.equal(record.serialNumber, "");
			assert.equal(record.osteointegrationExpectedDate, "");
			assert.equal(record.passportId?.includes("null"), false);
			assert.equal(record.passportId?.includes("-46-"), false);
			assert.equal(record.passportId?.includes("-0-"), false);

			const preset = createFastImplantPreset("Osstem", badTooth);
			assert.equal(preset.toothFdi, null);
			assert.equal(preset.patientName, "");
			assert.equal(preset.doctorName, "");

			const warranty = generateWarrantyPassportRecord({
				toothFdi: badTooth,
				systemId: "osstem",
				surgeryDateIso: "",
				patientName: "  ",
				doctorName: " ",
			});
			assert.equal(warranty.toothFdi, null);
			assert.equal(warranty.patientName, "");
			assert.equal(warranty.doctorName, "");
			assert.equal(warranty.lotNumber, "");
			assert.equal(warranty.serialNumber, "");
			assert.equal(warranty.expectedOsteointegrationDateIso, "");
			assert.equal(warranty.lotNumber.includes("20260101"), false);
			assert.equal(warranty.serialNumber.includes("000000"), false);
			assert.equal(warranty.passportId.includes("20260101"), false);
			assert.equal(warranty.passportId.includes("null"), false);
			assert.equal(warranty.passportId.includes("-46"), false);

			const diary = buildSoapSurgeryDiaryText({
				toothFdi: badTooth,
				boneDensity: "D2",
				brandName: "Osstem",
				lineName: "TS III SA",
				diameterMm: 4.0,
				lengthMm: 10.0,
				torqueNcm: 35,
				isqValue: 72,
				screwdriverAliasRu: "Шестигранник 1.2 мм",
				stage: "one_stage_healing_abutment",
				isGbrPerformed: false,
			});
			assert.ok(diary.includes("Локализация: область не указана"));
			assert.equal(diary.includes("зуб 46"), false);
			assert.equal(diary.includes("зуб 0"), false);
			assert.equal(diary.includes("зуб null"), false);
			assert.equal(diary.includes("зуб 55"), false);
			assert.equal(diary.includes("зуб 99"), false);
		}

		assert.equal(createFastImplantPreset("Osstem").toothFdi, null);
		assert.equal(computeOsteointegrationDate("not-a-date", 46), "");
	});

	it("30. buildSoapSurgeryDiaryText never invents anesthesia drug or dose when omitted", () => {
		const withoutAnesthesia = buildSoapSurgeryDiaryText({
			toothFdi: 36,
			boneDensity: "D2",
			brandName: "Dentium",
			lineName: "SuperLine SLA",
			diameterMm: 4.5,
			lengthMm: 10.0,
			torqueNcm: 35,
			isqValue: 74,
			screwdriverAliasRu: "Шестигранник 1.27 мм",
			stage: "two_stage_plug",
			isGbrPerformed: true,
		});
		assert.ok(withoutAnesthesia.includes("Локализация: зуб 36"));
		assert.ok(withoutAnesthesia.includes("Протокол вмешательства: анестезия не указана."));
		assert.equal(withoutAnesthesia.includes("Articaini"), false);
		assert.equal(withoutAnesthesia.includes("1.7 мл"), false);

		const withAnesthesia = buildSoapSurgeryDiaryText({
			toothFdi: 36,
			boneDensity: "D2",
			brandName: "Dentium",
			lineName: "SuperLine SLA",
			diameterMm: 4.5,
			lengthMm: 10.0,
			torqueNcm: 35,
			isqValue: 74,
			screwdriverAliasRu: "Шестигранник 1.27 мм",
			stage: "two_stage_plug",
			isGbrPerformed: true,
			anesthesiaNote: "проводниковая анестезия Мепивакаин 3% — 1.5 мл",
		});
		assert.ok(withAnesthesia.includes("Протокол вмешательства: проводниковая анестезия Мепивакаин 3% — 1.5 мл."));
		assert.equal(withAnesthesia.includes("Articaini"), false);
	});

	it("31. createDefaultPassportRecord never silently injects Osstem or fabricated dimensions/prices when brand is omitted in prod", () => {
		setRuntimeDemoMode(false);
		try {
			const blank = createDefaultPassportRecord({});
			assert.equal(blank.brand, "");
			assert.equal(blank.model, "");
			assert.equal(blank.catalogArticle, "");
			assert.equal(blank.lotNumber, "");
			assert.equal(blank.serialNumber, "");
			assert.equal(blank.expirationDate, "");
			assert.equal(blank.diameterMm, 0);
			assert.equal(blank.lengthMm, 0);
			assert.equal(blank.torqueNcm, 0);
			assert.equal(blank.isqDay0, 0);
			assert.equal(blank.operationPriceRub, undefined);
			assert.equal(blank.implantCostRub, undefined);
			assert.equal(blank.consumablesCostRub, undefined);
			assert.equal(blank.doctorGrossMarginRub, undefined);
			assert.equal(blank.netDoctorIncomeRub, undefined);
			assert.equal(blank.operationPriceKopecks, undefined);
			assert.equal(blank.implantCostKopecks, undefined);
			assert.equal(blank.consumablesCostKopecks, undefined);
			assert.equal(blank.doctorGrossMarginKopecks, undefined);
			assert.equal(blank.netDoctorIncomeKopecks, undefined);
			assert.equal("operationPriceRub" in blank, false);
			assert.equal("operationPriceKopecks" in blank, false);
			assert.equal("implantCostRub" in blank, false);
			assert.equal("doctorGrossMarginKopecks" in blank, false);

			const customBrand = createDefaultPassportRecord({
				toothFdi: 46,
				brand: "Custom Clinical System",
			});
			assert.equal(customBrand.brand, "Custom Clinical System");
			assert.equal(customBrand.model, "");
			assert.equal(customBrand.diameterMm, 0);
			assert.equal(customBrand.lengthMm, 0);
		} finally {
			setRuntimeDemoMode(null);
		}

		setRuntimeDemoMode(true);
		try {
			const demoDefault = createDefaultPassportRecord({ toothFdi: 46 });
			assert.equal(demoDefault.brand, "Osstem");
		} finally {
			setRuntimeDemoMode(null);
		}
	});
});
