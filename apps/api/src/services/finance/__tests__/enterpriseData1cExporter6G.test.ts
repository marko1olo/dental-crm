import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	EnterpriseData1cError,
	escapeXmlValue,
	generateEnterpriseData1cXml,
	parseAndValidateEnterpriseDataXml,
} from "../enterpriseData1cExporter.js";
import { buildEnterpriseDataPackageFromRows } from "../enterpriseData1cModules/enterpriseData1cPackageMapper.pure.js";
import { buildPostingsForPackage } from "../enterpriseData1cModules/enterpriseData1cPostings.pure.js";
import {
	escapeXmlValue as escapePure,
	generateEnterpriseData1cXml as generatePure,
} from "../enterpriseData1cModules/enterpriseData1cXmlBuilder.pure.js";
import {
	parseAndValidateEnterpriseDataXml as parsePure,
	parseDecimalStrToKopecksBigInt,
} from "../enterpriseData1cModules/enterpriseData1cXmlParser.pure.js";

describe("1C EnterpriseData 1.15+ Pure Exporter, Mapper & XXE Validator (6G)", () => {
	it("facade re-exports pure submodules identically", () => {
		assert.equal(escapeXmlValue, escapePure);
		assert.equal(generateEnterpriseData1cXml, generatePure);
		assert.equal(parseAndValidateEnterpriseDataXml, parsePure);
	});

	it("maps raw PG rows into balanced EnterpriseData package respecting clinicTimeZone and BigInt precision", () => {
		const pkg = buildEnterpriseDataPackageFromRows({
			organizationId: "org-1",
			organizationName: 'ООО "Денте Клин"',
			organizationInn: "7701000001",
			organizationKpp: "770101001",
			tz: "Asia/Vladivostok",
			createdAtIso: "2026-12-14T12:00:00Z",
			options: {
				startDateIso: "2026-12-14",
				endDateIso: "2026-12-14",
				anonymizePatients: true,
				includeCashOrders: true,
				includeAcquiring: true,
				includeRetailSales: true,
				includePayroll: true,
				includeReceipts: true,
			},
			paymentRows: [
				{
					id: "pay-cash-in",
					method: "cash",
					status: "paid",
					amountKopecks: 9_007_199_254_740_999n,
					paidAt: new Date("2026-12-13T16:00:00Z"), // 2026-12-14 02:00 Vladivostok
					note: "Оплата протезирования",
				},
				{
					id: "pay-cash-refund",
					method: "cash",
					status: "refunded",
					amountKopecks: 25_000n,
					paidAt: new Date("2026-12-14T02:00:00Z"),
					note: null,
				},
				{
					id: "pay-card",
					method: "card",
					status: "paid",
					amountKopecks: 500_000n,
					paidAt: new Date("2026-12-14T03:00:00Z"),
					note: null,
				},
			],
			cashOpRows: [
				{
					id: "op-cashless-skip",
					operationType: "expense",
					amountKopecks: 10_000n,
					reasonText: "Банк",
					createdAt: new Date("2026-12-14T04:00:00Z"),
					boxType: "cashless",
				},
				{
					id: "op-cash-exp",
					operationType: "expense",
					amountKopecks: 15_000n,
					reasonText: "Канцелярия",
					createdAt: new Date("2026-12-14T04:00:00Z"),
					boxType: "main",
				},
			],
			treatmentRows: [
				{
					id: "tr-1",
					title: "Имплантация",
					quantity: 2,
					priceKopecks: 300_000n,
					discountKopecks: 50_000n,
				},
			],
			payrollRows: [
				{
					id: "pr-1",
					doctorId: "doc-1",
					period: "2026-12",
					totalAccruedKopecks: 1_000_000n,
					ndfl13Kopecks: 130_000n,
					netPayoutKopecks: 870_000n,
					fullName: "Смирнов А.В.",
					role: "doctor",
				},
			],
			supInvoices: [
				{
					id: "inv-1",
					invoiceNumber: "СЧ-77",
					invoiceDate: "2026-12-14",
					supplierName: "ООО МедСнаб",
					supplierInn: "7702000002",
					totalAmountKopecks: 120_000n,
					vatAmountKopecks: 20_000n,
				},
			],
			labActs: [
				{
					id: "act-1",
					actNumber: "АКТ-10",
					periodYm: "2026-12",
					netPayableKopecks: 80_000n,
					partnerId: "lab-1",
					partnerName: "ЗТЛ Мастер",
					partnerInn: "7703000003",
				},
			],
		});

		assert.equal(pkg.cashOrders.length, 3);
		assert.equal(pkg.cashOrders[0]?.dateIso, "2026-12-14");
		assert.equal(pkg.cashOrders[0]?.kind, "PKO");
		assert.equal(pkg.cashOrders[1]?.kind, "RKO");
		assert.equal(pkg.cashOrders[1]?.operationType, "ВозвратПокупателю");
		assert.equal(pkg.cashOrders[2]?.operationType, "ПрочийРасход");
		assert.equal(pkg.counterparties.length, 3);

		const postings = buildPostingsForPackage(pkg);
		assert.ok(postings.length >= 8);

		const exported = generateEnterpriseData1cXml(pkg);
		assert.equal(exported.summary.balanceDeltaKopecks, 0n);
		assert.equal(exported.summary.countsByType.pko, 1);
		assert.equal(exported.summary.countsByType.rko, 2);
		assert.equal(exported.summary.countsByType.acquiring, 1);
		assert.equal(exported.summary.countsByType.retailSales, 1);
		assert.equal(exported.summary.countsByType.payroll, 1);
		assert.equal(exported.summary.countsByType.supplierReceipts, 2);

		const validated = parseAndValidateEnterpriseDataXml(exported.xml);
		assert.equal(validated.valid, true);
		assert.equal(validated.balanceDeltaKopecks, 0n);
		assert.equal(validated.debitTotalKopecks, exported.summary.debitTotalKopecks);
		assert.equal(validated.creditTotalKopecks, exported.summary.creditTotalKopecks);
	});

	it("rejects sales total mismatch, accounting imbalance in XML, XXE declarations, and excessive XML depth", () => {
		assert.equal(parseDecimalStrToKopecksBigInt("1234.56"), 123_456n);
		assert.throws(
			() => parseDecimalStrToKopecksBigInt("12.345"),
			(err: unknown) =>
				err instanceof EnterpriseData1cError &&
				err.code === "INVALID_XML_AMOUNT",
		);

		assert.throws(
			() =>
				generateEnterpriseData1cXml({
					organizationId: "org-1",
					organizationName: "Clinic",
					organizationInn: "7701000001",
					periodStartIso: "2026-12-14",
					periodEndIso: "2026-12-14",
					createdAtIso: "2026-12-14T12:00:00Z",
					counterparties: [],
					cashOrders: [],
					acquiringOps: [],
					retailSalesDocs: [
						{
							refId: "s-1",
							docNumber: "1",
							dateIso: "2026-12-14",
							counterpartyRefId: "cp-1",
							lines: [
								{
									lineId: "l-1",
									nomenclatureName: "Консультация",
									quantity: 1,
									unitCode: "796",
									netAmountKopecks: 10_000n,
									vatRateLabel: "БезНДС",
									vatAmountKopecks: 0n,
								},
							],
							totalAmountKopecks: 10_500n,
							totalVatKopecks: 0n,
						},
					],
					payrollDocs: [],
					supplierReceipts: [],
				}),
			(err: unknown) =>
				err instanceof EnterpriseData1cError &&
				err.code === "SALES_DOC_TOTAL_MISMATCH" &&
				err.statusCode === 422,
		);

		const imbalancedXml = [
			'<?xml version="1.0" encoding="UTF-8"?>',
			'<xDTO:ExchangeMessage xmlns:xDTO="http://www.1c.ru/1cEnterprise/ExchangeMessage" xmlns:ed="http://v8.1c.ru/edi/edi_stnd/EnterpriseData/1.15">',
			"  <xDTO:Header><xDTO:Format>http://v8.1c.ru/edi/edi_stnd/EnterpriseData/1.15</xDTO:Format></xDTO:Header>",
			"  <xDTO:Body><ed:РегистрБухгалтерии.Хозрасчетный><ed:Проводка><ed:СуммаДт>100.00</ed:СуммаДт><ed:СуммаКт>99.00</ed:СуммаКт></ed:Проводка></ed:РегистрБухгалтерии.Хозрасчетный></xDTO:Body>",
			"</xDTO:ExchangeMessage>",
		].join("\n");

		assert.throws(
			() => parseAndValidateEnterpriseDataXml(imbalancedXml),
			(err: unknown) =>
				err instanceof EnterpriseData1cError &&
				err.code === "ACCOUNTING_IMBALANCE" &&
				err.statusCode === 422,
		);

		assert.throws(
			() =>
				parseAndValidateEnterpriseDataXml(
					'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/hosts">]><x/>',
				),
			(err: unknown) =>
				err instanceof EnterpriseData1cError && err.code === "XXE_FORBIDDEN",
		);

		assert.throws(
			() =>
				parseAndValidateEnterpriseDataXml(
					`<?xml version="1.0"?>${"<N>".repeat(66)}${"</N>".repeat(66)}`,
				),
			(err: unknown) =>
				err instanceof EnterpriseData1cError &&
				err.code === "XML_DEPTH_EXCEEDED",
		);

		assert.throws(
			() =>
				parseAndValidateEnterpriseDataXml(
					"<broken><tag>SECRET_PATIENT_PHONE_+79991234567</wrong>",
				),
			(err: unknown) =>
				err instanceof EnterpriseData1cError &&
				err.code === "INVALID_XML_SYNTAX" &&
				err.statusCode === 400 &&
				err.message === "Некорректный формат XML-файла." &&
				!err.message.includes("SECRET_PATIENT_PHONE") &&
				!err.message.includes("Line:") &&
				!err.message.includes("Column:"),
		);
	});
});
