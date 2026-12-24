import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	formatDateToRussian,
	generateTaxCertificateQrDataUri,
	generateTaxCertificateQrPayload,
	generateTaxCertificateQrSvg,
} from "../finance/tax/qrGenerator.js";
import type { TaxDeductionCertificateParams } from "../finance/tax/types.js";

function buildBaseCertificateParams(
	overrides: Partial<TaxDeductionCertificateParams> = {},
): TaxDeductionCertificateParams {
	return {
		certificateNumber: "842",
		issueDateIso: "2026-08-25T12:00:00Z",
		taxYear: 2024,
		taxOfficeCode: "7701",
		clinic: {
			legalName: "ООО «ДЕНТЕ КЛИНИКА»",
			inn: "7707083893",
			kpp: "770101001",
			ogrn: "1027700132195",
			licenseNumber: "ЛО41-01137-77/00368421",
			licenseDate: "12.10.2021",
			address: "г. Москва, ул. Стоматологическая, д. 10",
			chiefDoctorName: "Иванов Иван Иванович",
		},
		payer: {
			fullName: "Смирнов Алексей Викторович",
			inn: "500100732259",
			birthDate: "1985-05-12",
			relationship: "patient",
		},
		patient: {
			fullName: "Смирнов Алексей Викторович",
			birthDate: "1985-05-12",
		},
		payments: [
			{
				id: "pay-1",
				dateIso: "2024-03-15",
				receiptNumber: "0001",
				fiscalDocumentNumber: "1001",
				fiscalSign: "999888777",
				serviceName: "Лечение кариеса",
				amountRub: 50000,
				amountKopecks: 5000000,
				taxCode: "1",
			},
			{
				id: "pay-2",
				dateIso: "2024-06-20",
				receiptNumber: "0002",
				fiscalDocumentNumber: "1002",
				fiscalSign: "999888778",
				serviceName: "Дентальная имплантация",
				amountRub: 150000,
				amountKopecks: 15000000,
				taxCode: "2",
			},
		],
		...overrides,
	};
}

describe("NDFL KND 1151156 QR Generator — Long Cyrillic & clinicTimezone 6G Suite", () => {
	it("generates valid SVG and Data-URI without overflowing QR v14 capacity on 180+ char Cyrillic certificateNumber", () => {
		const longCyrillicTitle =
			"Справка об оплате медицинских услуг для представления в налоговые органы Российской Федерации за отчётный налоговый период по расходам на стоматологическое лечение и имплантацию пациента клиники";
		assert.ok(longCyrillicTitle.length >= 180, "Fixture must be >= 180 Cyrillic chars");

		const params = buildBaseCertificateParams({ certificateNumber: longCyrillicTitle });
		const payload = generateTaxCertificateQrPayload(params);
		const payloadBytes = new TextEncoder().encode(payload).length;

		assert.ok(
			payloadBytes <= 362,
			`QR payload must fit ISO/IEC 18004 v14 EC=M (<= 362 bytes), got ${payloadBytes}`,
		);

		const parsedUrl = new URL(payload);
		assert.equal(parsedUrl.origin + parsedUrl.pathname, "https://lkfl2.nalog.ru/lkfl/deduction/verify");
		assert.equal(parsedUrl.searchParams.get("knd"), "1151156");
		assert.equal(parsedUrl.searchParams.get("inn"), "7707083893");
		assert.equal(parsedUrl.searchParams.get("date"), "2026-08-25");
		assert.equal(parsedUrl.searchParams.get("year"), "2024");
		assert.equal(parsedUrl.searchParams.get("payerInn"), "500100732259");
		assert.equal(parsedUrl.searchParams.get("c1"), "50000.00");
		assert.equal(parsedUrl.searchParams.get("c2"), "150000.00");
		assert.equal(parsedUrl.searchParams.get("sum"), "200000.00");

		const decodedCert = parsedUrl.searchParams.get("cert");
		assert.ok(decodedCert && decodedCert.length > 0, "cert parameter must be non-empty and validly percent-encoded");
		assert.ok(longCyrillicTitle.startsWith(decodedCert), "Truncated cert must be a clean UTF-8 prefix");

		const svg = generateTaxCertificateQrSvg(params);
		assert.ok(svg.startsWith("<svg"), "SVG output must start with <svg");
		assert.ok(svg.endsWith("</svg>"), "SVG output must end with </svg>");
		assert.ok(svg.includes("<path d="), "SVG must contain rendered QR matrix path");

		const dataUri = generateTaxCertificateQrDataUri(params);
		assert.ok(dataUri.startsWith("data:image/svg+xml;base64,"), "Data-URI must have base64 SVG prefix");
		const decodedSvg = Buffer.from(dataUri.slice("data:image/svg+xml;base64,".length), "base64").toString("utf8");
		assert.ok(decodedSvg.startsWith("<svg") && decodedSvg.endsWith("</svg>"));
	});

	it("extracts embedded certificate code after № from long Russian title and fits strict EC=H QR capacity", () => {
		const longTitleWithNumber =
			"Справка об оплате медицинских услуг для представления в налоговые органы Российской Федерации № 2026-842/АБ выданная стоматологической клиникой за полный календарный год лечения";
		assert.ok(longTitleWithNumber.length >= 160);

		const params = buildBaseCertificateParams({ certificateNumber: longTitleWithNumber });
		const payloadM = generateTaxCertificateQrPayload(params);
		const urlM = new URL(payloadM);
		assert.equal(urlM.searchParams.get("cert"), "2026-842/АБ");
		assert.equal(urlM.searchParams.get("knd"), "1151156");
		assert.equal(urlM.searchParams.get("sum"), "200000.00");

		const svgHighEc = generateTaxCertificateQrSvg(params, { errorCorrectionLevel: "H" });
		assert.ok(svgHighEc.startsWith("<svg") && svgHighEc.endsWith("</svg>"));

		const payloadHighEc = generateTaxCertificateQrPayload(params, { errorCorrectionLevel: "H" });
		assert.ok(
			new TextEncoder().encode(payloadHighEc).length <= 194,
			"EC=H payload must fit <= 194 UTF-8 bytes",
		);
	});

	it("preserves short standard certificateNumber verbatim in QR URL", () => {
		const params = buildBaseCertificateParams({ certificateNumber: "842" });
		const url = new URL(generateTaxCertificateQrPayload(params));
		assert.equal(url.searchParams.get("cert"), "842");
		assert.equal(url.searchParams.get("knd"), "1151156");
		assert.equal(url.searchParams.get("inn"), "7707083893");
	});

	it("formats midnight UTC and ISO calendar dates without day shift via clinicTimezone", () => {
		// Pure ISO YYYY-MM-DD calendar date never shifts regardless of host timezone
		assert.equal(formatDateToRussian("2026-08-25"), "25.08.2026");
		assert.equal(formatDateToRussian("1985-05-12"), "12.05.1985");

		// Midnight UTC does not shift backward to previous day
		assert.equal(formatDateToRussian("2026-08-25T00:00:00Z"), "25.08.2026");
		assert.equal(formatDateToRussian("2026-08-25T00:00:00.000Z", "UTC"), "25.08.2026");
		assert.equal(formatDateToRussian("2026-08-25T00:00:00.000Z", "Europe/Moscow"), "25.08.2026");
		assert.equal(formatDateToRussian("2026-08-25T00:00:00.000Z", "Asia/Vladivostok"), "25.08.2026");

		// Late-evening UTC crosses midnight in Moscow (+03:00) but stays same day in UTC
		assert.equal(formatDateToRussian("2026-12-31T21:30:00.000Z", "Europe/Moscow"), "01.01.2027");
		assert.equal(formatDateToRussian("2026-12-31T21:30:00.000Z", "UTC"), "31.12.2026");

		// Already-formatted DD.MM.YYYY is preserved instead of misparsed as MM.DD.YYYY
		assert.equal(formatDateToRussian("12.10.2021"), "12.10.2021");

		// QR payload issue date respects clinicTimezone
		const mskParams = buildBaseCertificateParams({ issueDateIso: "2026-12-31T21:30:00.000Z" });
		const mskUrl = new URL(generateTaxCertificateQrPayload(mskParams, { clinicTimezone: "Europe/Moscow" }));
		const utcUrl = new URL(generateTaxCertificateQrPayload(mskParams, { clinicTimezone: "UTC" }));
		assert.equal(mskUrl.searchParams.get("date"), "2027-01-01");
		assert.equal(utcUrl.searchParams.get("date"), "2026-12-31");
	});
});
