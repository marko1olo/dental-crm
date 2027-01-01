import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateQrCodeSvg } from "@dental/shared";
import { generatePatientTaxCertificate1151156 } from "../components/portal/patientCabinet/documents/documentsTaxCertificate";
import {
	aggregatePatientPaymentsForTaxYear,
	generateTaxCertificateKnd1151156Html,
} from "../components/documents/taxCertificateEngine";

describe("Batch561 Web Tax DocType & ClinicTimezone (6G)", () => {
	it("preserves explicit passportDocTypeCode '10', detects foreign & compact 10-digit RU passports accurately", () => {
		const htmlExplicit = generatePatientTaxCertificate1151156(
			{
				patientId: "00000000-0000-4000-8000-000000000561",
				fullName: "Петров Алексей",
				phone: "+79165617788",
				birthDate: "1982-01-15",
				passport: "AA 1234567",
				passportDocTypeCode: "10",
				curatingDoctor: "Врач Тестов",
				loyaltyBonusBalance: 0,
				loyaltyTierRu: "Базовый",
				appointments: [],
				treatmentPlans: [],
				invoices: [],
				warranties: [],
				clinicInfo: {
					timezone: "Asia/Vladivostok",
					inn: "7707083893",
					kpp: "770701001",
					ogrn: "1027700132195",
					legalName: "ООО Тест",
				},
			},
			2026,
		);
		assert.ok(htmlExplicit.includes("AA 1234567"));
		assert.ok(htmlExplicit.includes("код 10"));
		assert.ok(!htmlExplicit.includes("код 21"));

		const htmlForeign = generatePatientTaxCertificate1151156(
			{
				patientId: "00000000-0000-4000-8000-000000000562",
				fullName: "Петров Алексей",
				phone: "+79165617788",
				birthDate: "1982-01-15",
				passport: "Паспорт иностранного гражданина AB 987654",
				curatingDoctor: "Врач Тестов",
				loyaltyBonusBalance: 0,
				loyaltyTierRu: "Базовый",
				appointments: [],
				treatmentPlans: [],
				invoices: [],
				warranties: [],
				clinicInfo: {
					timezone: "Asia/Vladivostok",
					inn: "7707083893",
					kpp: "770701001",
					ogrn: "1027700132195",
					legalName: "ООО Тест",
				},
			},
			2026,
		);
		assert.ok(htmlForeign.includes("код 10"));
		assert.ok(!htmlForeign.includes("код 21"));

		const htmlCompactRuPassport = generatePatientTaxCertificate1151156(
			{
				patientId: "00000000-0000-4000-8000-000000000563",
				fullName: "Петров Алексей",
				phone: "+79165617788",
				birthDate: "1982-01-15",
				passport: "4510123456",
				curatingDoctor: "Врач Тестов",
				loyaltyBonusBalance: 0,
				loyaltyTierRu: "Базовый",
				appointments: [],
				treatmentPlans: [],
				invoices: [],
				warranties: [],
				clinicInfo: {
					timezone: "Asia/Vladivostok",
					inn: "7707083893",
					kpp: "770701001",
					ogrn: "1027700132195",
					legalName: "ООО Тест",
				},
			},
			2026,
		);
		assert.ok(htmlCompactRuPassport.includes("4510123456"));
		assert.ok(htmlCompactRuPassport.includes("код 21"));
	});

	it("formats QR issueDate in clinicTimezone (Asia/Vladivostok) instead of UTC slice(0,10)", () => {
		const certHtml = generateTaxCertificateKnd1151156Html({
			certificateNumber: "101",
			issueDateIso: "2026-12-31T20:30:00.000Z",
			taxYear: 2026,
			clinicTimezone: "Asia/Vladivostok",
			clinic: {
				legalName: "ООО Тест",
				inn: "7707083893",
				kpp: "770701001",
				ogrn: "1027700132195",
				address: "г. Владивосток",
				licenseNumber: "Л041-01137-77/00000001",
				chiefDoctorOrDirector: "Иванов И.И.",
			},
			taxpayer: {
				fullName: "Петров Алексей Иванович",
				inn: "500100732259",
				relationship: "patient",
			},
			patient: {
				fullName: "Петров Алексей Иванович",
			},
			aggregation: aggregatePatientPaymentsForTaxYear([], 2026, "Asia/Vladivostok"),
		});
		const expectedQr = generateQrCodeSvg(
			"https://lkfl2.nalog.ru/lkfl/deduction/verify?knd=1151156&inn=7707083893&cert=101&date=2027-01-01&year=2026&payerInn=500100732259&c1=0.00&c2=0.00&sum=0.00",
			{ size: 110, margin: 2, title: "Справка КНД 1151156 № 101" },
		);
		const utcQr = generateQrCodeSvg(
			"https://lkfl2.nalog.ru/lkfl/deduction/verify?knd=1151156&inn=7707083893&cert=101&date=2026-12-31&year=2026&payerInn=500100732259&c1=0.00&c2=0.00&sum=0.00",
			{ size: 110, margin: 2, title: "Справка КНД 1151156 № 101" },
		);
		assert.ok(certHtml.includes(expectedQr), "Expected QR SVG built with Asia/Vladivostok date 2027-01-01");
		assert.ok(!certHtml.includes(utcQr), "QR SVG must not use UTC slice date 2026-12-31");
	});
});
