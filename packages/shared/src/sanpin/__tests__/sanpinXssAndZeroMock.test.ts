import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	exportSanpinConsolidatedArchiveToCsv,
	generateAutoclaveJournalPrintHtml,
	generateSanpinConsolidatedInspectionHtml,
	renderSanpinOfficialStampsHtml,
	type ClinicLegalInfo,
	type Form257Record,
} from "../sanpinRegistryEngine.js";
import { POPULAR_STERILIZER_BRAND_PRESETS } from "../schemas/types.js";
import { CLINIC_AUTOCLAVE_MODELS } from "../sanpinJournalsPresets/autoclavePresets.js";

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

describe("Shared SanPiN autoclave XSS escaping & Zero-Brand presets", () => {
	it("escapes XSS payloads in autoclave journal print HTML & consolidated CSV", () => {
		const autoclaveRec: Form257Record = {
			id: "auto-xss-1",
			date: "2026-12-31",
			cycleNumber: 7,
			sterilizerId: "auto-1",
			sterilizerCode: XSS_ATTR,
			sterilizerBrandModel: XSS_IMG,
			sterilizerSerialNumber: XSS_SCRIPT,
			regimeId: "steam_134_5min",
			regimeNameRu: "134°C 5 мин",
			targetTemperatureCelsius: 134,
			targetPressureBar: 2.1,
			targetExposureMinutes: 5,
			actualTemperatureCelsius: 130,
			actualPressureBar: 1.8,
			actualExposureMinutes: 3,
			itemsDescriptionRu: XSS_COMBO,
			packsCount: 10,
			packagingType: "kraft_pouch",
			packagingNameRu: XSS_IMG,
			shelfLifeDays: 50,
			chamberPoints: [],
			areAllPointsPassed: false,
			chemicalIndicatorNameRu: XSS_ATTR,
			isCyclePassed: false,
			status: "rejected_defect",
			rejectionReason: XSS_ATTR,
			operatorStaffFullName: XSS_SCRIPT,
			operatorStaffPosition: XSS_ATTR,
			headNurseSignatureFullName: XSS_IMG,
			isHeadNurseVerified: true,
			digitalStampHash: XSS_IMG,
			notes: XSS_COMBO,
			createdAt: "2026-12-31T20:30:00Z",
		};

		const autoHtml = generateAutoclaveJournalPrintHtml([autoclaveRec], XSS_CLINIC, XSS_COMBO);
		assertNoRawXssAndNoDoubleEscape(autoHtml, "generateAutoclaveJournalPrintHtml");
		assert.ok(autoHtml.includes("БРАК"));
		assert.equal(autoHtml.includes("СТЕРИЛЬНО"), false);

		const consolidatedHtml = generateSanpinConsolidatedInspectionHtml({
			clinicInfo: XSS_CLINIC,
			clinicTimezone: "Europe/Samara",
			periodLabelRu: XSS_COMBO,
			form257Records: [autoclaveRec],
		});
		assertNoRawXssAndNoDoubleEscape(consolidatedHtml, "generateSanpinConsolidatedInspectionHtml");
		assert.ok(consolidatedHtml.includes("Брак"));

		const csv = exportSanpinConsolidatedArchiveToCsv({
			clinicInfo: XSS_CLINIC,
			clinicTimezone: "Europe/Samara",
			periodLabelRu: "2026-12",
			form257Records: [autoclaveRec],
		});
		assert.ok(csv.startsWith("\uFEFF"));
		assert.ok(csv.includes("Циклы автоклавирования"));
		assert.equal(csv.includes("БАКТЕРИЦИДНЫХ"), false);
		assert.equal(csv.includes("ГЕНЕРАЛЬНЫХ УБОРОК"), false);
	});

	it("ROT-054: presets emit zero foreign brands, ЦСО or fake 100% norm", () => {
		const combined = JSON.stringify({
			POPULAR_STERILIZER_BRAND_PRESETS,
			CLINIC_AUTOCLAVE_MODELS,
		});

		for (const forbidden of [
			"Melag",
			"Euronda",
			"W&H",
			"Дезар",
			"Pozis",
			"DENTE-CSO",
			"ЭЦП-ЦСО",
			"ЦСО",
			"100% норма",
			"100% стерильно",
			"Смирнова А.В.",
			"Смирнова Е. В.",
		]) {
			assert.equal(combined.includes(forbidden), false, `Shared SanPiN runtime data must not contain "${forbidden}"`);
		}
	});

	it("W6: renderSanpinOfficialStampsHtml emits zero fake CA/dates and honors clinic timeZone", () => {
		const stampWithoutIssuerOrDates = renderSanpinOfficialStampsHtml(
			{
				name: "ООО Тест",
				ogrn: "1027700000001",
				inn: "7701000001",
				address: "г. Владивосток",
				chiefDoctor: "Орлов П.П.",
				headNurse: "Кузнецова А.В.",
				licenseNumber: "ЛО-25-01-000001",
				volumeNumber: "1",
			},
			"Ответственный за стерилизацию",
			{
				certificateSerialNumber: "01AB23CD45EF",
				signedAt: "2026-12-31T20:30:00.000Z",
				timeZone: "Asia/Vladivostok",
			},
		);
		assert.ok(stampWithoutIssuerOrDates.includes("01AB23CD45EF"));
		assert.ok(stampWithoutIssuerOrDates.includes("01.01.2027 06:30:00 (ВЛД)"));
		for (const forbidden of [
			"Минцифры",
			"Федеральное казначейство",
			"2026-01-01",
			"2027-01-01",
			"01.01.2026",
			"Кем выдан:",
			"Действителен:",
		]) {
			assert.equal(
				stampWithoutIssuerOrDates.includes(forbidden),
				false,
				`Autoclave stamp must not fabricate "${forbidden}"`,
			);
		}

		const blankStamp = renderSanpinOfficialStampsHtml({
			name: "ООО Тест",
			ogrn: "1027700000001",
			inn: "7701000001",
			address: "г. Владивосток",
			chiefDoctor: "Орлов П.П.",
			headNurse: "Кузнецова А.В.",
			licenseNumber: "ЛО-25-01-000001",
			volumeNumber: "1",
		});
		assert.ok(blankStamp.includes("«____» ____________ ____ г."));
		assert.equal(blankStamp.includes("2026 г."), false);

		const vldRolloverStamp = renderSanpinOfficialStampsHtml(
			{
				name: "ООО Тест",
				ogrn: "1027700000001",
				inn: "7701000001",
				address: "г. Владивосток",
				chiefDoctor: "Орлов П.П.",
				headNurse: "Кузнецова А.В.",
				licenseNumber: "ЛО-25-01-000001",
				volumeNumber: "1",
			},
			"Ответственный за стерилизацию",
			undefined,
			{
				timeZone: "Asia/Vladivostok",
				referenceDate: "2026-12-31T23:30:00.000Z",
				useExplicitYear: true,
			},
		);
		assert.ok(vldRolloverStamp.includes("«____» ____________ 2027 г."));
		assert.equal(vldRolloverStamp.includes("2026 г."), false);

		const utcRolloverStamp = renderSanpinOfficialStampsHtml(
			{
				name: "ООО Тест",
				ogrn: "1027700000001",
				inn: "7701000001",
				address: "г. Москва",
				chiefDoctor: "Орлов П.П.",
				headNurse: "Кузнецова А.В.",
				licenseNumber: "ЛО-77-01-000001",
				volumeNumber: "1",
			},
			"Ответственный за стерилизацию",
			undefined,
			{
				timeZone: "Europe/Moscow",
				referenceDate: "2026-12-31T20:30:00.000Z",
				useExplicitYear: true,
			},
		);
		assert.ok(utcRolloverStamp.includes("«____» ____________ 2026 г."));
	});
});
