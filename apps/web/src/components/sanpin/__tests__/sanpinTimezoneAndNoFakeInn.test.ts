import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import type { MedicalWasteLog, PsoCleaningLog } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { generateGeneralCleaningPrintHtml } from "../disinfection/generalCleaningPrintHtml";
import { buildPsoPrintHtmlPayload } from "../pso/psoPrintHelper";
import { useSterilizationDrawerLogic } from "../sterilization/useSterilizationDrawerLogic";
import { useMedicalWasteJournalModalState } from "../waste/useMedicalWasteJournalModalState";
import { generateWasteBarcode, generateWasteSealNumber } from "../waste/wasteBarcodesAndSeals";
import { createQuickClassBWasteRecord, createQuickClassGWasteRecord } from "../waste/wasteQuickPresets";
import { buildWasteStickerRecord } from "../waste/wasteStickerHelper";

describe("SanPiN TimeZone Rollover (2026 -> 2027) & Zero Fake Clinic/Staff Regression", () => {
	const mskNewYearInstant = "2026-12-31T21:30:00Z"; // 2027-01-01 00:30 MSK, still 2026-12-31 UTC
	const vvoNewYearInstant = "2026-12-31T14:30:00Z"; // 2027-01-01 00:30 +10, still 2026 MSK

	it("generateGeneralCleaningPrintHtml uses clinicTimezone year across New Year midnight", () => {
		const mskHtml = generateGeneralCleaningPrintHtml({
			records: [],
			clinicTimezone: "Europe/Moscow",
			referenceDate: mskNewYearInstant,
		});
		const utcHtml = generateGeneralCleaningPrintHtml({
			records: [],
			clinicTimezone: "UTC",
			referenceDate: mskNewYearInstant,
		});
		const vvoHtml = generateGeneralCleaningPrintHtml({
			records: [],
			clinicTimezone: "Asia/Vladivostok",
			referenceDate: vvoNewYearInstant,
		});
		const mskEarlierHtml = generateGeneralCleaningPrintHtml({
			records: [],
			clinicTimezone: "Europe/Moscow",
			referenceDate: vvoNewYearInstant,
		});

		assert.ok(mskHtml.includes("Текущий период (2027 г.)"));
		assert.ok(utcHtml.includes("Текущий период (2026 г.)"));
		assert.ok(vvoHtml.includes("Текущий период (2027 г.)"));
		assert.ok(mskEarlierHtml.includes("Текущий период (2026 г.)"));
		assert.equal(mskHtml.includes("Стоматологическая клиника ДЕНТЕ"), false);
	});

	it("generateWasteSealNumber and generateWasteBarcode roll over accurately by clinicTimezone", () => {
		assert.equal(generateWasteSealNumber("class_B", 7, undefined, "Europe/Moscow", mskNewYearInstant), "ПЛ-Б-2027-00007");
		assert.equal(generateWasteSealNumber("class_B", 7, undefined, "UTC", mskNewYearInstant), "ПЛ-Б-2026-00007");
		assert.equal(generateWasteSealNumber("class_G", 3, undefined, "Asia/Vladivostok", vvoNewYearInstant), "ПЛ-Г-2027-00003");
		assert.equal(generateWasteSealNumber("class_G", 3, undefined, "Europe/Moscow", vvoNewYearInstant), "ПЛ-Г-2026-00003");

		assert.equal(
			generateWasteBarcode("class_B", "CAB1", undefined, 1, "Europe/Moscow", mskNewYearInstant),
			"WASTE-CLASS_B-CAB1-20270101-1",
		);
		assert.equal(
			generateWasteBarcode("class_B", "CAB1", undefined, 1, "UTC", mskNewYearInstant),
			"WASTE-CLASS_B-CAB1-20261231-1",
		);
		assert.equal(
			generateWasteBarcode("class_G", "CSO", undefined, 2, "Asia/Vladivostok", vvoNewYearInstant),
			"WASTE-CLASS_G-CSO-20270101-2",
		);
	});

	it("buildWasteStickerRecord and quick presets format timestamp/year in clinicTimezone", () => {
		const sampleLog: MedicalWasteLog = {
			id: "log-123456",
			organizationId: "org-1",
			logDate: "",
			wasteClass: "class_B",
			operationType: "accumulation",
			packageType: "yellow_bag",
			packageCount: 1,
			weightKg: 2,
			createdAt: mskNewYearInstant,
		};

		const mskSticker = buildWasteStickerRecord(sampleLog, "Europe/Moscow", mskNewYearInstant);
		const utcSticker = buildWasteStickerRecord(sampleLog, "UTC", mskNewYearInstant);
		assert.equal(mskSticker.sealNumber, "ПЛ-Б-2027-001");
		assert.equal(mskSticker.timestamp, "2027-01-01T00:30");
		assert.equal(utcSticker.sealNumber, "ПЛ-Б-2026-001");
		assert.equal(utcSticker.timestamp, "2026-12-31T21:30");

		const wasteB = createQuickClassBWasteRecord({
			clinicTimezone: "Asia/Vladivostok",
			referenceDate: vvoNewYearInstant,
			counter: 4,
		});
		assert.equal(wasteB.timestamp, "2027-01-01T00:30");
		assert.equal(wasteB.sealNumber, "ПЛ-Б-2027-00004");
		assert.equal(wasteB.barcode, "WASTE-CLASS_B-CAB1-20270101-4");

		const wasteG = createQuickClassGWasteRecord({
			clinicTimezone: "Europe/Moscow",
			referenceDate: vvoNewYearInstant,
			counter: 5,
		});
		assert.equal(wasteG.timestamp, "2026-12-31T17:30");
		assert.equal(wasteG.sealNumber, "ПЛ-Г-2026-00005");
		assert.equal(wasteG.barcode, "WASTE-CLASS_G-CSO-20261231-5");
	});

	it("useMedicalWasteJournalModalState avoids fake contract/plate and uses clinicTimezone year", () => {
		let captured: {
			actNumber: string;
			disposalContractNo: string;
			vehiclePlate: string;
			sealNumber: string;
		} | null = null;
		const Probe = () => {
			const state = useMedicalWasteJournalModalState([], undefined, undefined, "Asia/Vladivostok");
			captured = {
				actNumber: state.actNumber,
				disposalContractNo: state.disposalContractNo,
				vehiclePlate: state.vehiclePlate,
				sealNumber: state.sealNumber,
			};
			return null;
		};
		renderToString(React.createElement(Probe));
		const expectedYear = getClinicTodayYmd("Asia/Vladivostok").slice(0, 4);
		assert.ok(captured);
		assert.equal(captured.actNumber, `АКТ-ВЫВОЗ-${expectedYear}/048`);
		assert.equal(captured.sealNumber, `ПЛ-Б-${expectedYear}-00001`);
		assert.equal(captured.disposalContractNo, "");
		assert.equal(captured.vehiclePlate, "");
	});

	it("buildPsoPrintHtmlPayload avoids fake INN/OGRN/license/clinic name and formats month in clinicTimezone", () => {
		const logs: PsoCleaningLog[] = [];
		const emptyPayload = buildPsoPrintHtmlPayload(logs, "", null, {}, "Europe/Moscow", mskNewYearInstant);
		assert.equal(emptyPayload.inn, "");
		assert.equal(emptyPayload.ogrn, "");
		assert.equal(emptyPayload.licenseInfo, "");
		assert.equal(emptyPayload.clinicName, "");
		assert.equal(emptyPayload.clinicAddress, "");
		assert.equal(emptyPayload.chiefDoctorFullName, "");
		assert.equal(emptyPayload.headNurseFullName, "");
		assert.ok(emptyPayload.dateRangeTextRu.includes("2027"), `Expected Jan 2027 MSK, got: ${emptyPayload.dateRangeTextRu}`);

		const utcPayload = buildPsoPrintHtmlPayload(logs, "", null, {}, "UTC", mskNewYearInstant);
		assert.ok(utcPayload.dateRangeTextRu.includes("2026"), `Expected Dec 2026 UTC, got: ${utcPayload.dateRangeTextRu}`);

		const vvoPayload = buildPsoPrintHtmlPayload(
			logs,
			"Главная медсестра",
			{
				clinicInfo: { name: "ООО «Реальная Клиника»", address: "г. Владивосток" },
				clinic: { inn: "2536000000", ogrn: "1022500000000", licenseNumber: "Л041-01023-25/001" },
			},
			{},
			"Asia/Vladivostok",
			vvoNewYearInstant,
		);
		assert.equal(vvoPayload.inn, "2536000000");
		assert.equal(vvoPayload.ogrn, "1022500000000");
		assert.equal(vvoPayload.licenseInfo, "Л041-01023-25/001");
		assert.equal(vvoPayload.clinicName, "ООО «Реальная Клиника»");
		assert.ok(vvoPayload.dateRangeTextRu.includes("2027"));
		assert.equal(DEFAULT_CLINIC_TIMEZONE, "Europe/Moscow");
	});

	it("useSterilizationDrawerLogic uses neutral clinical role instead of fake staff name", () => {
		let staffName = "";
		const Probe = () => {
			const logic = useSterilizationDrawerLogic();
			staffName = logic.sessionStaffName;
			return null;
		};
		renderToString(React.createElement(Probe));
		assert.equal(staffName, "Медсестра ЦСО");
		assert.equal(staffName.includes("Смирнова"), false);
	});
});
