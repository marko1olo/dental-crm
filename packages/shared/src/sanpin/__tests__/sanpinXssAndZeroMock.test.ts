import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	createAutoclaveRecord,
	createDefault5ChamberPoints,
	generateAutoclaveJournalPrintHtml,
	generateBactericidalJournalPrintHtml,
	generateCabinetReadinessPrintHtml,
	generateGeneralCleaningJournalPrintHtml,
	generatePsoJournalPrintHtml,
	generateRegulatorySanpinInspectionHtml,
	generateSanpinConsolidatedInspectionHtml,
	generateTemperatureHumidityJournalPrintHtml,
	type BactericidalEquipmentRecord,
	type BactericidalSessionRecord,
	type CabinetReadinessRecord,
	type ClinicLegalInfo,
	type GeneralCleaningJournalRecord,
	type PsoJournalRecord,
	type TemperatureHumidityLogRecord,
} from "../sanpinRegistryEngine.js";
import {
	calculatePackageExpiration,
	encodeStringToCp866,
	evaluateKraftPackageStatus,
	generateA4BatchSheetHtml,
	generateEscPosSanpinLabelBinary,
	generateSanpinCode128Svg,
	generateSanpinDataMatrixSvg,
	generateThermalStickerHtml,
	generateTsplLabel,
	generateTsplLabelCode,
	generateZplLabel,
	generateZplLabelCode,
} from "../kraftPackageGenerator.js";
import type { KraftPackageRecord } from "../kraftPackageTypes.js";
import { generateSanpinShiftAutopilotBundle } from "../sanpinShiftAutopilot.js";

const XSS_SCRIPT = "<script>alert(1)</script>";
const XSS_IMG = '<img src=x onerror=alert(1)>';
const XSS_ATTR = '" onclick="alert(1)';
const XSS_SINGLE = "' onmouseover='alert(1)";
const XSS_COMBO = `${XSS_SCRIPT} ${XSS_IMG} ${XSS_ATTR} ${XSS_SINGLE}`;

const XSS_CLINIC: ClinicLegalInfo = {
	name: XSS_COMBO,
	ogrn: `10277${XSS_IMG}`,
	inn: `7701${XSS_ATTR}`,
	address: XSS_COMBO,
	chiefDoctor: XSS_SCRIPT,
	headNurse: XSS_IMG,
	licenseNumber: XSS_ATTR,
	volumeNumber: `1${XSS_SCRIPT}`,
};

function assertNoRawXssAndNoDoubleEscape(html: string, label: string): void {
	assert.equal(html.includes("<script>alert(1)</script>"), false, `${label}: raw <script> leaked`);
	assert.equal(html.includes("<img src=x"), false, `${label}: raw <img> leaked`);
	assert.equal(html.includes('" onclick="alert(1)'), false, `${label}: raw double-quote attr breakout leaked`);
	assert.equal(html.includes("' onmouseover='alert(1)"), false, `${label}: raw single-quote attr breakout leaked`);
	assert.equal(html.includes("&amp;lt;script&amp;gt;"), false, `${label}: double-escaped <script> detected`);
	assert.equal(html.includes("&amp;lt;img"), false, `${label}: double-escaped <img> detected`);
	assert.equal(html.includes("&amp;quot; onclick="), false, `${label}: double-escaped quote detected`);
	assert.ok(
		html.includes("&lt;script&gt;alert(1)&lt;/script&gt;") || html.includes("&lt;img src=x onerror=alert(1)&gt;"),
		`${label}: expected escaped payload to be present`,
	);
}

describe("Shared SanPiN XSS escaping, command-injection safety, Zero-Mock & TZ/DST", () => {
	it("escapes XSS payloads in all 6 journalReportsHtml generators + both consolidatedDossierHtml generators", () => {
		const psoRec: PsoJournalRecord = {
			id: "pso-xss",
			timestamp: "2026-12-31T20:30:00Z",
			instrumentName: XSS_COMBO,
			categoryId: "therapeutic_kit",
			batchItemCount: 100,
			testedSampleCount: 3,
			testType: "both_standard",
			isAzopyramNegative: false,
			isPhenolphthaleinNegative: false,
			isSudanNegative: true,
			detergentBrand: XSS_IMG,
			isBatchApproved: false,
			rejectionReason: XSS_ATTR,
			operatorStaffFullName: XSS_SCRIPT,
			operatorStaffPosition: XSS_ATTR,
			electronicStampVerified: false,
			notes: XSS_COMBO,
		};

		const autoclaveRec = createAutoclaveRecord({
			date: "2026-12-31",
			cycleNumber: 7,
			sterilizerId: "auto-1",
			sterilizerCode: XSS_ATTR,
			sterilizerBrandModel: XSS_IMG,
			sterilizerSerialNumber: XSS_SCRIPT,
			regimeId: "steam_134_5min",
			sensors: { actualTemperatureCelsius: 130, actualPressureBar: 1.8, actualExposureMinutes: 3 },
			itemsDescriptionRu: XSS_COMBO,
			packsCount: 10,
			packagingNameRu: XSS_IMG,
			chamberPoints: createDefault5ChamberPoints(XSS_ATTR, false),
			operatorStaffFullName: XSS_SCRIPT,
			operatorStaffPosition: XSS_ATTR,
			headNurseSignatureFullName: XSS_IMG,
			isHeadNurseVerified: true,
			notes: XSS_COMBO,
		});

		const bacEq: BactericidalEquipmentRecord = {
			id: "bac-xss",
			roomName: XSS_COMBO,
			roomVolumeM3: 50,
			deviceBrand: XSS_IMG,
			serialNumber: XSS_SCRIPT,
			deviceType: "recirculator_closed",
			lampType: XSS_ATTR,
			lampCount: 2,
			maxLampHours: 8000,
			totalOperatingHours: 100,
			remainingLampHours: 7900,
			remainingLampPercent: 98,
			lampStatus: "normal",
			isLampCritical: false,
		};

		const bacSession: BactericidalSessionRecord = {
			id: "bs-xss",
			equipmentId: "bac-xss",
			roomName: XSS_COMBO,
			deviceBrand: XSS_IMG,
			date: "2026-12-31",
			sessionStartTime: "08:00",
			sessionEndTime: "08:30",
			durationMinutes: 30,
			durationHours: 0.5,
			operatingMode: "pre_op_preparation",
			cumulativeHoursAfterSession: 100,
			operatorStaffFullName: XSS_SCRIPT,
		};

		const cleanRec: GeneralCleaningJournalRecord = {
			id: "gc-xss",
			roomType: "surgical",
			roomName: XSS_COMBO,
			scheduledDate: "2026-12-31",
			actualDateTime: "2026-12-31T20:30:00Z",
			treatedAreaM2: 24,
			disinfectantName: XSS_IMG,
			activeIngredient: XSS_ATTR,
			solutionConcentrationPercent: 1.5,
			applicationMethodRu: XSS_SCRIPT,
			exposureTimeMinutes: 60,
			uvIrradiationMinutes: 60,
			ventilationMinutes: 15,
			operatorStaffFullName: XSS_SCRIPT,
			isInspectorVerified: false,
		};

		const readinessRec: CabinetReadinessRecord = {
			id: "cr-xss",
			cabinetNumber: XSS_ATTR,
			appointmentType: "therapy",
			appointmentTypeTitleRu: XSS_COMBO,
			timestamp: "2026-12-31T20:30:00Z",
			operatorStaffFullName: XSS_SCRIPT,
			operatorStaffPosition: XSS_ATTR,
			surfaceDisinfection: { isCompleted: true, disinfectantBrand: XSS_IMG, exposureMinutes: 3 },
			handpiecesSterility: {
				isCompleted: true,
				turbineHandpieceSterile: true,
				contraAngleHandpieceSterile: true,
				class5IndicatorsVerified: false,
				packageIntegrityVerified: true,
			},
			sterileTray: {
				isCompleted: false,
				mirrorReady: true,
				probeReady: true,
				tweezersReady: true,
				excavatorReady: true,
				spatulaPluggerReady: true,
			},
			aspirationSystem: { isCompleted: true, salivaEjectorConnected: true, hveVacuumConnected: true, bacterialFilterChecked: true },
			isolationCofferdam: { isCompleted: true, rubberDamSheetReady: true, clampsReady: true, forcepsReady: true },
			isFullyReady: false,
			statusMessageRu: XSS_IMG,
			summaryBadgeRu: XSS_ATTR,
			missingItems: [XSS_SCRIPT],
			digitalStampHash: XSS_IMG,
			createdAt: "2026-12-31T20:30:00Z",
		};

		const tempRec: TemperatureHumidityLogRecord = {
			id: "t-xss",
			measurementDate: "2026-12-31",
			measurementPeriod: "morning",
			equipmentName: XSS_COMBO,
			location: XSS_IMG,
			meterDeviceName: XSS_ATTR,
			meterSerialNumber: XSS_SCRIPT,
			temperatureCelsius: 12.5,
			relativeHumidityPercent: 75,
			targetTempMinCelsius: 2,
			targetTempMaxCelsius: 8,
			isWithinNorm: false,
			correctiveAction: XSS_SCRIPT,
			operatorStaffFullName: XSS_IMG,
		};

		// 1. PSO (Europe/Samara flips 2026-12-31T20:30:00Z to 01.01.2027 00:30)
		const psoHtml = generatePsoJournalPrintHtml({
			records: [psoRec],
			clinicInfo: XSS_CLINIC,
			clinicTimezone: "Europe/Samara",
		});
		assertNoRawXssAndNoDoubleEscape(psoHtml, "generatePsoJournalPrintHtml");
		assert.ok(psoHtml.includes("01.01.2027 00:30"));
		assert.ok(psoHtml.includes("БРАК"));
		assert.equal(psoHtml.includes("Допущено"), false);

		// 2. Autoclave journal
		const autoHtml = generateAutoclaveJournalPrintHtml([autoclaveRec], XSS_CLINIC, XSS_COMBO);
		assertNoRawXssAndNoDoubleEscape(autoHtml, "generateAutoclaveJournalPrintHtml");
		assert.ok(autoHtml.includes("БРАК"));
		assert.equal(autoHtml.includes("СТЕРИЛЬНО"), false);

		// 3. Bactericidal journal
		const bacHtml = generateBactericidalJournalPrintHtml({ equipment: bacEq, sessions: [bacSession], clinicInfo: XSS_CLINIC });
		assertNoRawXssAndNoDoubleEscape(bacHtml, "generateBactericidalJournalPrintHtml");

		// 4. General cleaning journal (Europe/Samara flips 2026-12-31T20:30:00Z to 01.01.2027)
		const cleanHtml = generateGeneralCleaningJournalPrintHtml({
			records: [cleanRec],
			clinicInfo: XSS_CLINIC,
			periodLabelRu: XSS_COMBO,
			clinicTimezone: "Europe/Samara",
		});
		assertNoRawXssAndNoDoubleEscape(cleanHtml, "generateGeneralCleaningJournalPrintHtml");
		assert.ok(cleanHtml.includes("01.01.2027"));

		// 5. Cabinet readiness journal
		const readinessHtml = generateCabinetReadinessPrintHtml({
			records: [readinessRec],
			clinicInfo: XSS_CLINIC,
			clinicTimezone: "Europe/Samara",
		});
		assertNoRawXssAndNoDoubleEscape(readinessHtml, "generateCabinetReadinessPrintHtml");
		assert.ok(readinessHtml.includes("01.01.2027 00:30"));
		assert.ok(readinessHtml.includes("НЕ ГОТОВ"));

		// 6. Temperature & humidity journal
		const tempHtml = generateTemperatureHumidityJournalPrintHtml({
			records: [tempRec],
			clinicInfo: XSS_CLINIC,
			periodLabelRu: XSS_COMBO,
			clinicTimezone: "Europe/Samara",
		});
		assertNoRawXssAndNoDoubleEscape(tempHtml, "generateTemperatureHumidityJournalPrintHtml");
		assert.ok(tempHtml.includes("ОТКЛОНЕНИЕ"));

		// 7. Consolidated inspection dossier
		const consolidatedHtml = generateSanpinConsolidatedInspectionHtml({
			clinicInfo: XSS_CLINIC,
			clinicTimezone: "Europe/Samara",
			periodLabelRu: XSS_COMBO,
			psoRecords: [psoRec],
			form257Records: [autoclaveRec],
			bactericidalEquipments: [bacEq],
			bactericidalSessions: [bacSession],
			generalCleanings: [cleanRec],
			temperatureLogs: [tempRec],
		});
		assertNoRawXssAndNoDoubleEscape(consolidatedHtml, "generateSanpinConsolidatedInspectionHtml");
		assert.ok(consolidatedHtml.includes("01.01.2027"));
		assert.equal(consolidatedHtml.includes("СТЕРИЛЬНО"), false);

		// 8. Regulatory inspection dossier (empty PSO must NOT fabricate default rows!)
		const regulatoryHtml = generateRegulatorySanpinInspectionHtml({
			clinicInfo: XSS_CLINIC,
			clinicTimezone: "Europe/Samara",
			periodLabelRu: XSS_COMBO,
			form257Records: [autoclaveRec],
			psoRecords: [],
		});
		assertNoRawXssAndNoDoubleEscape(regulatoryHtml, "generateRegulatorySanpinInspectionHtml");
		assert.equal(regulatoryHtml.includes("pso-def-1"), false);
		assert.equal(regulatoryHtml.includes("Сотрудник ЦСО"), false);
		assert.equal(regulatoryHtml.includes("Биолот 0.5%"), false);
		assert.ok(regulatoryHtml.includes("Записи отсутствуют"));

		const regulatoryWithFail = generateRegulatorySanpinInspectionHtml({
			clinicInfo: XSS_CLINIC,
			form257Records: [autoclaveRec],
			psoRecords: [psoRec],
		});
		assertNoRawXssAndNoDoubleEscape(regulatoryWithFail, "generateRegulatorySanpinInspectionHtml(psoRec)");
		assert.ok(regulatoryWithFail.includes("ПОЛОЖИТ."));
		assert.ok(regulatoryWithFail.includes('color:#dc2626'));
	});

	it("removes fake serial/actor/brand/EDS defaults from autoclaveRecordFactory and thermalLabelEngine", () => {
		const rec = createAutoclaveRecord({
			date: "2026-10-01",
			cycleNumber: 1,
			sterilizerId: "auto-1",
			regimeId: "steam_134_5min",
			sensors: { actualTemperatureCelsius: 134.2, actualPressureBar: 2.1, actualExposureMinutes: 5 },
			itemsDescriptionRu: "Лотки",
			packsCount: 5,
			chamberPoints: createDefault5ChamberPoints("Интегратор", true),
			operatorStaffFullName: "",
		});
		assert.equal(rec.sterilizerSerialNumber, "");
		assert.equal(rec.operatorStaffPosition, "");

		const pkg: KraftPackageRecord = {
			id: "k-1",
			batchId: "KB-1",
			serialNumber: 1,
			packageType: "paper_self_seal_single",
			packageSize: "size_100x200",
			toolSetId: "t1",
			toolSetNameRu: 'Set "X" ^XA~HI\r\nPRINT 99',
			itemsListRu: [],
			packDate: "2026-10-01",
			expDate: "2026-11-20",
			daysLifespan: 50,
			daysRemaining: 50,
			status: "sterile_valid",
			autoclaveId: 'AK-1"^XA\r\n',
			cycleNumber: 2,
			operatorId: "",
			operatorName: "",
			indicatorId: "ind",
			indicatorVerified: false,
			barcode128: 'KB1"^XZ\n',
			barcodeDataMatrixPayload: 'DM|"^XA~DG\r\n',
			isBreached: false,
			notes: "",
			createdAt: "2026-10-01T10:00:00Z",
		};

		const stickerHtml = generateThermalStickerHtml(pkg);
		assert.equal(stickerHtml.includes("Стоматологическая клиника «DENTE»"), false);
		assert.equal(stickerHtml.includes("DENTE CLINIC"), false);
		assert.equal(stickerHtml.includes("ЭЦП OK"), false);
		assert.equal(stickerHtml.includes("Подписано ЭП"), false);
		assert.equal(stickerHtml.includes("Класс 4/5"), false);
		assert.equal(stickerHtml.includes("text-transform:uppercase"), false);
		assert.ok(stickerHtml.includes("Не подтверждён"));

		const signedStickerHtml = generateThermalStickerHtml(pkg, { isSigned: true });
		assert.equal(signedStickerHtml.includes("ЭЦП OK"), false);
		assert.ok(signedStickerHtml.includes("Подписано ЭП"));

		const a4Html = generateA4BatchSheetHtml([pkg], { clinicTimezone: "Asia/Vladivostok" });
		assert.equal(a4Html.includes("Стоматологическая клиника «DENTE»"), false);

		const tspl = generateTsplLabel(pkg);
		assert.equal(tspl.includes("DENTE CLINIC"), false);
		assert.equal(tspl.includes('"X"'), false);
		assert.equal(tspl.includes("PRINT 99\r\n"), false);
		assert.equal(tspl.includes('AK-1"'), false);

		const tsplEnc = generateTsplLabelCode(pkg);
		assert.equal(tsplEnc.includes("DENTE CLINIC"), false);
		assert.equal(tsplEnc.includes("[ПОДТВЕРЖДЕНО]"), false);
		assert.equal(tsplEnc.includes('"X"'), false);
		assert.equal(tsplEnc.includes("PRINT 99\r\n"), false);

		const zpl = generateZplLabel(pkg);
		assert.equal(zpl.includes("DENTE CLINIC"), false);
		assert.equal(zpl.includes("^XA~HI"), false);
		assert.equal(zpl.includes("~"), false);
		assert.equal(zpl.includes("^XZ"), true); // only closing command
		assert.equal((zpl.match(/\^XA/g) ?? []).length, 1);
		assert.equal((zpl.match(/\^XZ/g) ?? []).length, 1);

		const zplEnc = generateZplLabelCode(pkg);
		assert.equal(zplEnc.includes("DENTE CLINIC"), false);
		assert.equal(zplEnc.includes("[ПОДТВЕРЖДЕНО]"), false);
		assert.equal(zplEnc.includes("~"), false);
		assert.equal((zplEnc.match(/\^XA/g) ?? []).length, 1);
		assert.equal((zplEnc.match(/\^XZ/g) ?? []).length, 1);

		const escPos = generateEscPosSanpinLabelBinary({
			...pkg,
			toolSetNameRu: "Набор\x1b@\x1dV\x00хир.",
			operatorName: "Опер\x1b!\x1dV\x42",
		}, { clinicName: "Клиника\x1b@\x1dV\x00" });
		assert.equal(new TextDecoder("ascii").decode(escPos).includes("DENTE"), false);
		const escBody = escPos.slice(5, escPos.length - 4);
		assert.equal(escBody.includes(0x1b), false, "ESC byte leaked into ESC/POS label body");
		assert.equal(escBody.includes(0x1d), false, "GS byte leaked into ESC/POS label body");
		assert.equal(escBody.includes(0x00), false, "NUL byte leaked into ESC/POS label body");

		const cp866 = encodeStringToCp866("№1\x1b@\x1dV\x00\x7fПривет\n");
		assert.equal(cp866.includes(0x1b), false);
		assert.equal(cp866.includes(0x1d), false);
		assert.equal(cp866.includes(0x00), false);
		assert.equal(cp866.includes(0x7f), false);
		assert.ok(cp866.includes(0xfc)); // '№' preserved
		assert.ok(cp866.includes(0x0a)); // '\n' preserved

		// Copies clamping against roll DoS, floats, NaN, Infinity, negative values
		assert.ok(generateTsplLabel(pkg, { copies: 99999 }).includes("PRINT 100, 1"));
		assert.ok(generateTsplLabel(pkg, { copies: 1.7 }).includes("PRINT 1, 1"));
		assert.ok(generateTsplLabel(pkg, { copies: Number.NaN }).includes("PRINT 1, 1"));
		assert.ok(generateTsplLabel(pkg, { copies: Number.POSITIVE_INFINITY }).includes("PRINT 1, 1"));
		assert.ok(generateTsplLabel(pkg, { copies: -5 }).includes("PRINT 1, 1"));
		assert.ok(generateZplLabel(pkg, { copies: 99999 }).includes("^PQ100"));
		assert.ok(generateZplLabel(pkg, { copies: 1.7 }).includes("^PQ1\r\n"));
		assert.ok(generateTsplLabelCode(pkg, { copies: 99999 }).includes("PRINT 1,100"));
		assert.ok(generateTsplLabelCode(pkg, { copies: Number.POSITIVE_INFINITY }).includes("PRINT 1,1"));
		assert.ok(generateZplLabelCode(pkg, { copies: 99999 }).includes("^PQ100,0,1,Y"));
		assert.ok(generateZplLabelCode(pkg, { copies: 2.9 }).includes("^PQ2,0,1,Y"));
		assert.ok(generateZplLabelCode(pkg, { copies: Number.NaN }).includes("^PQ1,0,1,Y"));
	});

	it("sanitizes barcodeGenerators SVG colors, dimensions, and NaN/negative/huge values", () => {
		const c128 = generateSanpinCode128Svg(`${XSS_IMG} ${XSS_ATTR}`, {
			barColor: 'red" onload="alert(1)',
			height: Number.NaN,
			width: -50,
		});
		assert.equal(c128.includes("onload="), false);
		assert.equal(c128.includes("<img src=x"), false);
		assert.equal(c128.includes('fill="#000000"'), true);
		assert.equal(c128.includes("NaN"), false);

		const dm = generateSanpinDataMatrixSvg(XSS_COMBO, {
			color: 'javascript:alert(1)',
			bgColor: 'white;background:url(x)',
			size: 999999,
		});
		assert.equal(dm.includes("javascript:"), false);
		assert.equal(dm.includes("url(x)"), false);
		assert.equal(dm.includes('width="2048"'), true);
		assert.equal(dm.includes('height="2048"'), true);
	});

	it("computes kraft expiration dates deterministically across leap years, DST boundaries, timezones, and rejects invalid dates", () => {
		const leap = calculatePackageExpiration("2024-02-29", "paper_self_seal_single", "2024-02-29");
		assert.equal(leap.packDateFormatted, "2024-02-29");
		assert.equal(leap.expDateFormatted, "2024-04-19");
		assert.equal(leap.daysRemaining, 50);

		// 2026-03-07T23:30:00Z across timezones (also DST transition weekend in US zones)
		const msk = calculatePackageExpiration("2026-03-07T23:30:00Z", "paper_self_seal_single", "2026-03-07T23:30:00Z", "Europe/Moscow");
		assert.equal(msk.packDateFormatted, "2026-03-08");
		assert.equal(msk.expDateFormatted, "2026-04-27");

		const samaraDst = calculatePackageExpiration("2026-03-07T23:30:00Z", "paper_self_seal_single", "2026-03-07T23:30:00Z", "Europe/Samara");
		assert.equal(samaraDst.packDateFormatted, "2026-03-08");
		assert.equal(samaraDst.expDateFormatted, "2026-04-27");

		const samara = calculatePackageExpiration("2026-12-31T20:30:00Z", "paper_self_seal_single", "2026-12-31T20:30:00Z", "Europe/Samara");
		assert.equal(samara.packDateFormatted, "2027-01-01");
		assert.equal(samara.expDateFormatted, "2027-02-20");

		const vladivostok = calculatePackageExpiration("2026-12-31T14:30:00Z", "paper_self_seal_single", "2026-12-31T14:30:00Z", "Asia/Vladivostok");
		assert.equal(vladivostok.packDateFormatted, "2027-01-01");
		assert.equal(vladivostok.expDateFormatted, "2027-02-20");

		// Invalid/empty packDate throws explicit RangeError instead of silent NaN
		assert.throws(() => calculatePackageExpiration("", "paper_self_seal_single"), RangeError);
		assert.throws(() => calculatePackageExpiration("2026-02-31", "paper_self_seal_single"), RangeError);
		assert.equal(evaluateKraftPackageStatus("not-a-date", false, "2026-10-01"), "expired");
	});

	it("shiftAutopilot secondary logs emit zero hardcoded fake serials/brands by default and honor passed equipment config", () => {
		const defaultBundle = generateSanpinShiftAutopilotBundle({ date: "2026-10-01" });
		const serialized = JSON.stringify(defaultBundle);
		for (const forbidden of [
			"SN-ТМН-4819",
			"Pozis ХФ-250",
			"ТМН-1",
			"Дезар-4",
			"Дезар-7",
			"Дезар",
			"КРОНТ",
			"Смирнова А.В.",
			"Иванова М.П.",
		]) {
			assert.equal(serialized.includes(forbidden), false, `Default shift bundle must not contain fake "${forbidden}"`);
		}
		assert.equal(defaultBundle.operatorFullName, "");
		assert.equal(defaultBundle.temperatureRecords[0]?.meterSerialNumber, "");
		assert.equal(defaultBundle.bactericidalSessions[0]?.deviceBrand, "");

		const configuredBundle = generateSanpinShiftAutopilotBundle({
			date: "2026-10-01",
			operatorFullName: "Орлова И.К.",
			bactericidalDevices: [
				{ equipmentId: "REC-1", roomName: "Кабинет А", deviceBrand: "Рециркулятор А", cumulativeHoursBeforeSession: 10 },
			],
			temperatureEquipment: {
				equipmentName: "Холодильник №3",
				location: "Кабинет А",
				meterDeviceName: "Термометр Л-1",
				meterSerialNumber: "SN-9901",
			},
		});
		assert.equal(configuredBundle.bactericidalSessions[0]?.equipmentId, "REC-1");
		assert.equal(configuredBundle.bactericidalSessions[0]?.deviceBrand, "Рециркулятор А");
		assert.equal(configuredBundle.bactericidalSessions[0]?.cumulativeHoursAfterSession, 10.5);
		assert.equal(configuredBundle.temperatureRecords[0]?.equipmentName, "Холодильник №3");
		assert.equal(configuredBundle.temperatureRecords[0]?.meterSerialNumber, "SN-9901");
	});
});
