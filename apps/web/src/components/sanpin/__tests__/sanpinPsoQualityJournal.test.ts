import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	calculatePsoSampleRequirements,
	evaluatePsoTrialResult,
	generatePsoRecordId,
	exportPsoJournalToCsv,
	generatePsoJournalPrintHtml,
	type PsoJournalRecord,
} from "@dental/shared";
import {
	generatePsoAzopyramPrintHtml,
} from "../pso/psoAzopyramPrintHtml.js";
import { renderCleaningControlRowsHtml } from "../pso/azopyramForm366RowsHtml.js";
import { buildPsoPrintHtmlPayload } from "../pso/psoPrintHelper.js";
import { DEFAULT_CLINIC_REQUISITES } from "../sterilization/types/bundleTypes.js";
import { generatePsoAzopyramPrintHtml as generateSterilizationPsoHtml } from "../sterilization/form366PrintHtml.js";
import { generateSterilizationLogPrintHtml } from "../sterilization/sterilizationLogPrintHtml.js";
import { generateCombinedInspectionDossierHtml } from "../sterilization/combinedInspectionDossierHtml.js";

describe("Журнал контроля предстерилизационной очистки и азопирамовых проб — 1-клик качество", () => {
	it("автоматически рассчитывает минимальную выборку (3 шт. для малой партии, 5 для хирургии)", () => {
		const smallBatch = calculatePsoSampleRequirements(100, false);
		assert.equal(smallBatch.minSampleCount, 3);

		const surgicalBatch = calculatePsoSampleRequirements(30, true);
		assert.equal(surgicalBatch.minSampleCount, 5);

		const largeBatch = calculatePsoSampleRequirements(500, false);
		assert.equal(largeBatch.minSampleCount, 5);
	});

	it("1-клик фиксация нормы смены: отрицательные пробы азопирама и фенолфталеина допускают партию", () => {
		const res = evaluatePsoTrialResult({
			batchCount: 100,
			testedSampleCount: 3,
			isAzopyramNegative: true,
			isPhenolphthaleinNegative: true,
			isSudanNegative: true,
		});
		assert.equal(res.isBatchApproved, true);
		assert.equal(res.samplingSatisfied, true);
		assert.equal(res.rejectionReason, null);
	});

	it("отбраковывает партию при наличии следов крови (положительный азопирам)", () => {
		const res = evaluatePsoTrialResult({
			batchCount: 80,
			testedSampleCount: 3,
			isAzopyramNegative: false,
			isPhenolphthaleinNegative: true,
		});
		assert.equal(res.isBatchApproved, false);
		assert.ok(res.rejectionReason?.includes("азопирамовая проба"));
	});

	it("отбраковывает партию при наличии остатков моющих средств (положительный фенолфталеин)", () => {
		const res = evaluatePsoTrialResult({
			batchCount: 80,
			testedSampleCount: 3,
			isAzopyramNegative: true,
			isPhenolphthaleinNegative: false,
		});
		assert.equal(res.isBatchApproved, false);
		assert.ok(res.rejectionReason?.includes("фенолфталеиновая проба"));
	});

	it("генерирует структурированный ID записи контроля очистки", () => {
		const recId = generatePsoRecordId("2026-10-25", 5);
		assert.ok(recId.startsWith("PSO-20261025-0005"));
	});

	it("экспортирует записи контроля очистки в CSV с понятными русскими колонками", () => {
		const record: PsoJournalRecord = {
			id: "rec-1",
			timestamp: "2026-10-25T10:00:00.000Z",
			instrumentName: "Терапевтический лоток (зеркало, зонд, пинцет)",
			categoryId: "therapeutic",
			batchItemCount: 100,
			testedSampleCount: 3,
			testType: "both_standard",
			isAzopyramNegative: true,
			isPhenolphthaleinNegative: true,
			isSudanNegative: true,
			detergentBrand: "Биолот 0.5%",
			isBatchApproved: true,
			operatorStaffFullName: "Медсестра ЦСО",
			operatorStaffPosition: "Медицинская сестра ЦСО",
			electronicStampVerified: true,
		};
		const csv = exportPsoJournalToCsv([record]);
		assert.ok(csv.includes("Азопирамовая проба") && csv.includes("Допущено"));
	});

	it("генерирует чистую HTML форму для печати журнала контроля предстерилизационной очистки", () => {
		const record: PsoJournalRecord = {
			id: "rec-1",
			timestamp: "2026-10-25T10:00:00.000Z",
			instrumentName: "Терапевтический лоток",
			categoryId: "therapeutic",
			batchItemCount: 100,
			testedSampleCount: 3,
			testType: "both_standard",
			isAzopyramNegative: true,
			isPhenolphthaleinNegative: true,
			isSudanNegative: true,
			detergentBrand: "Биолот 0.5%",
			isBatchApproved: true,
			operatorStaffFullName: "Медсестра ЦСО",
			operatorStaffPosition: "Медицинская сестра ЦСО",
			electronicStampVerified: true,
		};
		const html = generatePsoJournalPrintHtml({
			records: [record],
			clinicInfo: {
				name: "ООО ДЕНТЕ КЛИНИК", ogrn: "1234567890123", inn: "7701234567",
				address: "г. Москва", chiefDoctor: "Д-р Марков", headNurse: "Ковалева О.С.",
			},
		});
		assert.ok(html.includes("ЖУРНАЛ") && html.includes("ПРЕДСТЕРИЛИЗАЦИОННОЙ"));

		const azopyramHtml = generatePsoAzopyramPrintHtml({
			clinicName: "ООО ДЕНТЕ", clinicAddress: "г. Москва", ogrn: "1187746123456",
			inn: "7728412345", licenseInfo: "ЛО-41", chiefDoctorFullName: "Иванов И.И.",
			headNurseFullName: "Петрова П.П.", dateRangeTextRu: "Октябрь 2026", records: [],
		});
		assert.ok(azopyramHtml.includes("ЖУРНАЛ УЧЕТА КАЧЕСТВА ПРЕДСТЕРИЛИЗАЦИОННОЙ ОЧИСТКИ"));
		assert.equal(azopyramHtml.includes("Zero-Mock"), false);
		assert.equal(azopyramHtml.includes("undefined"), false);
		assert.equal(azopyramHtml.includes("null"), false);
		assert.equal(azopyramHtml.includes("text-transform: uppercase"), false);
	});

	it("не подставляет фейковые реквизиты, актёров, числа 50/3 и Zero-Mock при пустых данных", () => {
		assert.equal(DEFAULT_CLINIC_REQUISITES.clinicName, "");
		assert.equal(DEFAULT_CLINIC_REQUISITES.legalEntity, "");
		assert.equal(DEFAULT_CLINIC_REQUISITES.licenseNumber, "");
		assert.equal(DEFAULT_CLINIC_REQUISITES.address, "");
		assert.equal(DEFAULT_CLINIC_REQUISITES.chiefDoctorFullName, "");
		assert.equal(DEFAULT_CLINIC_REQUISITES.seniorNurseFullName, "");

		const emptyPayload = buildPsoPrintHtmlPayload(
			[
				{
					id: "00000000-0000-4000-8000-000000000001",
					organizationId: "00000000-0000-4000-8000-000000000002",
					instrumentName: "",
					testType: "both",
					batchItemCount: 0,
					testedSampleCount: 0,
					isAzopyramNegative: true,
					isPhenolphthaleinNegative: true,
					isSudanNegative: true,
					isBatchApproved: true,
					timestamp: "invalid-timestamp",
					createdAt: "",
				},
			],
			"",
			null,
			{},
			"Europe/Moscow",
			"2026-10-25T21:30:00Z",
		);
		assert.equal(emptyPayload.chiefDoctorFullName, "");
		assert.equal(emptyPayload.headNurseFullName, "");
		assert.equal(emptyPayload.records[0]?.batchItemCount, null);
		assert.equal(emptyPayload.records[0]?.testedSampleCount, null);
		assert.equal(emptyPayload.records[0]?.reagentLot, "");
		assert.equal(emptyPayload.records[0]?.solutionTimeRu, "");
		assert.equal(emptyPayload.records[0]?.operatorStaffFullName, "");
		assert.equal(emptyPayload.records[0]?.operatorStaffPosition, "");

		const outputs = [
			generatePsoAzopyramPrintHtml(emptyPayload),
			generatePsoAzopyramPrintHtml({ ...emptyPayload, records: [] }),
			generateSterilizationPsoHtml([]),
			generateSterilizationLogPrintHtml([]),
			generateCombinedInspectionDossierHtml({
				monthFormattedRu: "Октябрь 2026",
				cycles: [],
				psoRecords: [],
			}),
		];
		for (const html of outputs) {
			for (const forbidden of [
				"Zero-Mock",
				"Профсоюзная",
				"00368412",
				"ДЕНТЕ КЛИНИК",
				"Главный врач клиники",
				"Главная медицинская сестра",
				"Сотрудник клиники",
				"undefined",
				"null",
				"NaN",
				"Invalid Date",
			]) {
				assert.equal(html.includes(forbidden), false, `Print HTML must not include "${forbidden}"`);
			}
		}
		const tbodyHtml = outputs[0]?.split("<tbody>")[1]?.split("</tbody>")[0] ?? "";
		assert.ok(tbodyHtml.length > 0, "tbody must be rendered");
		assert.equal(tbodyHtml.includes(">50<"), false, "Must not fabricate batchItemCount=50");
		assert.equal(tbodyHtml.includes(">3<"), false, "Must not fabricate testedSampleCount=3");
		assert.equal(outputs[0]?.includes('<div class="clinic-sub">'), false, "Empty clinic subheader must be omitted");
		assert.equal(outputs[2]?.includes("text-transform: uppercase"), false, "Merged sterilization PSO HTML must not use text-transform: uppercase");
		assert.equal(outputs[2]?.includes('<div class="clinic-sub">'), false, "Empty sterilization clinic subheader must be omitted");
	});

	it("рендерит azopyramForm366RowsHtml строго в clinicTimezone на переходе суток 21:30Z и 22:30Z", () => {
		const baseRecord = {
			id: "p-tz",
			instrumentName: "<script>alert(1)</script>",
			batchItemCount: 10,
			testedSampleCount: 3,
			reagentLot: "LOT-1",
			solutionTimeRu: "09:00",
			isAzopyramNegative: true,
			isPhenolphthaleinNegative: true,
			detergentBrand: "Биолот",
			isBatchApproved: true,
			operatorStaffFullName: "Врач Тестовый",
			operatorStaffPosition: "Врач",
			electronicStampVerified: false,
		};

		const msk2030 = renderCleaningControlRowsHtml([{ ...baseRecord, timestamp: "2026-10-25T20:30:00Z" }], "Europe/Moscow");
		const sam2030 = renderCleaningControlRowsHtml([{ ...baseRecord, timestamp: "2026-10-25T20:30:00Z" }], "Europe/Samara");
		assert.ok(msk2030.includes("25.10.2026") && msk2030.includes("23:30"));
		assert.ok(sam2030.includes("26.10.2026") && sam2030.includes("00:30"));

		const utc2130 = renderCleaningControlRowsHtml([{ ...baseRecord, timestamp: "2026-10-25T21:30:00Z" }], "UTC");
		const msk2130 = renderCleaningControlRowsHtml([{ ...baseRecord, timestamp: "2026-10-25T21:30:00Z" }], "Europe/Moscow");
		const sam2130 = renderCleaningControlRowsHtml([{ ...baseRecord, timestamp: "2026-10-25T21:30:00Z" }], "Europe/Samara");
		assert.ok(utc2130.includes("25.10.2026") && utc2130.includes("21:30"));
		assert.ok(msk2130.includes("26.10.2026") && msk2130.includes("00:30"));
		assert.ok(sam2130.includes("26.10.2026") && sam2130.includes("01:30"));

		const utc2230 = renderCleaningControlRowsHtml([{ ...baseRecord, timestamp: "2026-10-25T22:30:00Z" }], "UTC");
		const msk2230 = renderCleaningControlRowsHtml([{ ...baseRecord, timestamp: "2026-10-25T22:30:00Z" }], "Europe/Moscow");
		const sam2230 = renderCleaningControlRowsHtml([{ ...baseRecord, timestamp: "2026-10-25T22:30:00Z" }], "Europe/Samara");
		assert.ok(utc2230.includes("25.10.2026") && utc2230.includes("22:30"));
		assert.ok(msk2230.includes("26.10.2026") && msk2230.includes("01:30"));
		assert.ok(sam2230.includes("26.10.2026") && sam2230.includes("02:30"));

		assert.equal(msk2130.includes("<script>alert(1)</script>"), false);
		assert.ok(msk2130.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
	});

	it("не рисует ложные «СТЕРИЛЬНО» / «ГОДНО» / «брак 0%» в combinedInspectionDossierHtml при отказе", () => {
		const html = generateCombinedInspectionDossierHtml({
			monthFormattedRu: "Октябрь 2026",
			cycles: [
				{
					id: "c-fail",
					date: "2026-10-25",
					time: "09:00",
					cycleNumber: 1,
					sterilizerId: "st-1",
					sterilizerCode: "AK-1",
					sterilizerBrandModel: "AK-1",
					regimeId: "steam_134_5min",
					regimeNameRu: "134C",
					itemsDescriptionRu: "Набор",
					packsCount: 2,
					packagingType: "kraft_heat_sealed",
					actualTemperatureCelsius: 130,
					actualPressureBar: 1.8,
					actualExposureMinutes: 4,
					indicatorClass: "class_5",
					indicatorTradeNameRu: "ИК-5",
					chamberPoints: [],
					areAllIndicatorsPassed: false,
					cycleStatus: "failed",
					failureReasons: ["Недогрев"],
					operatorFullName: "Врач Тестовый",
					operatorPosition: "Врач",
					electronicSignatureHash: "h1",
					createdAt: "2026-10-25T09:00:00Z",
				},
			],
			psoRecords: [
				{
					id: "p-fail",
					date: "2026-10-25",
					time: "08:00",
					instrumentName: "Лоток",
					batchItemCount: 20,
					testedSampleCount: 3,
					minSampleRequired: 3,
					isSamplingSufficient: true,
					isAzopyramNegative: false,
					isPhenolphthaleinNegative: false,
					isSudanNegative: true,
					detergentBrand: "Биолот",
					isBatchApproved: false,
					rejectionReason: "Положительная проба",
					operatorFullName: "Врач Тестовый",
					operatorPosition: "Врач",
					electronicSignatureHash: "h2",
					createdAt: "2026-10-25T08:00:00Z",
				},
			],
		});
		assert.ok(html.includes("1 (брак: 1)"));
		assert.ok(html.includes("ПОЛОЖИТ. (Кровь)"));
		assert.ok(html.includes("ПОЛОЖИТ. (Щелочь)"));
		assert.equal(html.includes("СТЕРИЛЬНО"), false);
		assert.equal(html.includes("ГОДНО"), false);
		assert.equal(html.includes("брак 0%"), false);
	});
});
