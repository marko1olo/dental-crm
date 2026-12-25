import assert from "node:assert/strict";
import { describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	calculatePatientAgeNumber,
	calculateTaxDeductionSummary,
	extractTaxYearFromDate,
	generateFnsTaxDeductionXml,
	generateTaxCertificateQrPayload,
	normalizePaymentsForTaxCertificate,
	renderOfficialTaxCertificateKnd1151156Html,
	resolveMinorLegalCapacity,
	type TaxDeductionCertificateParams,
	type TaxDeductionPaymentItem,
} from "@dental/shared";
import {
	createDefaultPaidContract,
	generatePaidContractHtml,
	generatePaidContractText,
} from "../components/documents/paidContractEngine";
import { generatePrimaryIntakePackageHtml } from "../components/documents/primaryIntakePackagePrintEngine";
import { CLINICAL_PACKAGE_CSS } from "../components/documents/clinicalPackage/css";
import { PRIMARY_INTAKE_PACKAGE_CSS } from "../components/documents/primaryIntakePackage/css";
import {
	generateConsentPrintHtml,
	generateContractTemplate,
	generateInformedConsentTemplate,
	getConsentDocumentById,
	type DocumentLegalContext,
} from "../components/consents/consentCatalogData";
import { generateMinorConsentPrintHtml, renderConsentTemplate, CONSENT_THERAPY } from "../components/consents/consentTemplates";
import {
	aggregatePatientPaymentsForTaxYear,
	generateTaxCertificateKnd1151156Html,
} from "../components/documents/taxCertificateEngine";
import { DentePrintEngine } from "../components/print/DentePrintEngine";
import { ConsentSignersRow } from "../components/documents/studio/ConsentSignersRow";
import { PublicBudgetSignaturePad } from "../pages/public/PublicBudgetSignaturePad";
import { SelfCheckinSignatureCanvas } from "../components/portal/selfCheckin/SelfCheckinSignatureCanvas";

describe("08X Zone #9 (6G): Multi-page A4 Print, Minors (<15/<18), Net NDFL after Refunds & Touch Sign", () => {
	describe("Zone #9A — Multi-page A4 print pagination, empty requisites & XSS safety", () => {
		test("Paid contract with 50 service rows repeats thead, avoids tr/signature splits, omits empty artifacts, and escapes XSS", () => {
			const services = Array.from({ length: 50 }, (_, idx) => ({
				id: `srv-${idx + 1}`,
				code: `A16.07.${String(idx + 1).padStart(3, "0")}`,
				name: idx === 0
					? `Лечение кариеса <script>alert("xss")</script> & "пломба"`
					: `Стоматологическая услуга № ${idx + 1}`,
				toothOrArea: String(11 + (idx % 8)),
				quantity: 1,
				unitPriceKopecks: 250000,
				discountKopecks: 0,
				totalKopecks: 250000,
			}));

			const contract = createDefaultPaidContract({
				contractNumber: "ДПМУ-2026-50",
				contractDate: "2026-06-15",
				clinicFullName: `ООО «Клиника <img src=x onerror=alert(1)>»`,
				clinicShortName: "",
				clinicInn: "",
				clinicOgrn: "",
				clinicLicense: "",
				clinicPhone: "",
				clinicLegalAddress: "",
				patientFullName: "Соколов Дмитрий",
				patientBirthDate: "1988-03-10",
				patientPassport: "",
				patientAddress: "",
				patientPhone: "",
				services,
				totalAmountKopecks: 50 * 250000,
				clinicTimezone: "Europe/Moscow",
			});
			contract.clinic.kpp = "";
			contract.clinic.bankName = "";
			contract.clinic.bik = "";
			contract.clinic.checkingAccount = "";
			contract.clinic.correspondentAccount = "";
			contract.clinic.email = "";
			contract.clinic.licenseIssuer = "";

			const html = generatePaidContractHtml(contract);
			const text = generatePaidContractText(contract);

			assert.ok(html.includes(".services-table thead { display: table-header-group; }"));
			assert.ok(html.includes(".services-table tr { break-inside: avoid; page-break-inside: avoid; }"));
			assert.ok(html.includes(".requisites-grid") && html.includes("break-inside: avoid"));
			assert.ok(html.includes("Стоматологическая услуга № 50"));
			assert.ok(!html.includes("<script>alert"));
			assert.ok(!html.includes("<img src=x"));
			assert.ok(html.includes("&lt;script&gt;"));
			assert.ok(!html.includes("undefined"));
			assert.ok(!html.includes("null"));
			assert.ok(!html.includes("NaN"));
			assert.ok(!html.includes("()"));
			assert.ok(!html.includes("· Тел:  ·"));
			assert.ok(!text.includes("undefined"));
			assert.ok(!text.includes("()"));
		});

		test("Primary intake and clinical package print sheets do not clip page 2+ with max-height/overflow:hidden", () => {
			assert.ok(!PRIMARY_INTAKE_PACKAGE_CSS.includes("max-height: 280mm"));
			assert.ok(!PRIMARY_INTAKE_PACKAGE_CSS.includes("overflow: hidden"));
			assert.ok(PRIMARY_INTAKE_PACKAGE_CSS.includes("display: table-header-group"));
			assert.ok(PRIMARY_INTAKE_PACKAGE_CSS.includes("break-inside: avoid"));

			assert.ok(!CLINICAL_PACKAGE_CSS.includes("max-height: 280mm"));
			assert.ok(!CLINICAL_PACKAGE_CSS.includes("overflow: hidden"));
			assert.ok(CLINICAL_PACKAGE_CSS.includes("display: table-header-group"));
		});

		test("Minor consent print HTML escapes XSS payloads and uses clean print CSS without double margin", () => {
			const html = generateMinorConsentPrintHtml({
				clinicName: `ООО «Детская <script>evil()</script>»`,
				representativeName: `Петрова <b>Анна</b>`,
				childName: `Петров Илья <img src=x>`,
				doctorName: `Врач "Иванова"`,
				clinicTimezone: "Asia/Vladivostok",
			});

			assert.ok(!html.includes("<script>evil()</script>"));
			assert.ok(!html.includes("<img src=x>"));
			assert.ok(html.includes("&lt;script&gt;evil()&lt;/script&gt;"));
			assert.ok(html.includes("break-inside: avoid"));
			assert.ok(html.includes("margin: 0; padding: 0;"));
		});

		test("DentePrintEngine cleans up previous iframe when printing two documents consecutively", () => {
			const origWindow = Reflect.get(globalThis, "window");
			const origDocument = Reflect.get(globalThis, "document");
			const mounted = new Map<string, { id: string; removed: boolean; style: Record<string, string>; setAttribute: () => void; remove: () => void; contentWindow: unknown }>();
			let writeCount = 0;

			Reflect.set(globalThis, "window", { print: () => {} });
			Reflect.set(globalThis, "document", {
				getElementById: (id: string) => mounted.get(id) ?? null,
				createElement: () => {
					const node = {
						id: "",
						parentNode: null as unknown,
						removed: false,
						style: {} as Record<string, string>,
						setAttribute: () => {},
						remove: () => {
							node.removed = true;
							node.parentNode = null;
							if (node.id) mounted.delete(node.id);
						},
						contentWindow: {
							document: {
								open: () => {},
								write: () => {
									writeCount += 1;
								},
								close: () => {},
							},
							focus: () => {},
							print: () => {},
							addEventListener: () => {},
						},
					};
					return node;
				},
				body: {
					appendChild: (node: { id: string; parentNode?: unknown }) => {
						node.parentNode = {};
						mounted.set(node.id, node as never);
					},
				},
			});

			try {
				const first = DentePrintEngine.printHtml("<p>Doc 1</p>", { iframeId: "test-z9-iframe", printDelayMs: 5000 });
				const firstNode = mounted.get("test-z9-iframe");
				assert.ok(firstNode);
				const second = DentePrintEngine.printHtml("<p>Doc 2</p>", { iframeId: "test-z9-iframe", printDelayMs: 5000 });
				assert.equal(firstNode.removed, true, "Previous iframe must be removed before mounting second print iframe");
				assert.equal(writeCount, 2);
				first.cleanup();
				second.cleanup();
				assert.equal(mounted.size, 0, "Cleanup must leave zero leaked iframes");
			} finally {
				if (origWindow === undefined) Reflect.deleteProperty(globalThis, "window");
				else Reflect.set(globalThis, "window", origWindow);
				if (origDocument === undefined) Reflect.deleteProperty(globalThis, "document");
				else Reflect.set(globalThis, "document", origDocument);
			}
		});
	});

	describe("Zone #9B — Minor patients (<15 IDS & <18 Contract) with exact age boundaries & Feb 29 leap year", () => {
		test("Exact boundary ages 14y364d, 15y0d, 17y364d, 18y0d and Feb 29 in non-leap year in clinicTimezone", () => {
			// 14 years 364 days -> under 15 (rep required for BOTH consent and contract)
			const cap14 = resolveMinorLegalCapacity("2011-05-16", "Europe/Moscow", "2026-05-15");
			assert.equal(cap14.ageYears, 14);
			assert.equal(cap14.requiresRepresentativeForConsent, true);
			assert.equal(cap14.requiresRepresentativeForContract, true);

			// Exactly 15 years -> patient may sign IDS themselves, contract STILL requires legal rep
			const cap15 = resolveMinorLegalCapacity("2011-05-15", "Europe/Moscow", "2026-05-15");
			assert.equal(cap15.ageYears, 15);
			assert.equal(cap15.requiresRepresentativeForConsent, false);
			assert.equal(cap15.requiresRepresentativeForContract, true);

			// 17 years 364 days -> contract STILL requires legal rep
			const cap17 = resolveMinorLegalCapacity("2008-05-16", "Europe/Moscow", "2026-05-15");
			assert.equal(cap17.ageYears, 17);
			assert.equal(cap17.requiresRepresentativeForConsent, false);
			assert.equal(cap17.requiresRepresentativeForContract, true);

			// Exactly 18 years -> full legal capacity
			const cap18 = resolveMinorLegalCapacity("2008-05-15", "Europe/Moscow", "2026-05-15");
			assert.equal(cap18.ageYears, 18);
			assert.equal(cap18.requiresRepresentativeForConsent, false);
			assert.equal(cap18.requiresRepresentativeForContract, false);
			assert.equal(cap18.isAdult, true);

			// Feb 29 leap year birthday in non-leap year 2027:
			// On 2027-02-28 age is still 14; on 2027-03-01 turns 15 (Civil Code art. 192)
			assert.equal(calculatePatientAgeNumber("2012-02-29", "Europe/Moscow", "2027-02-28"), 14);
			assert.equal(calculatePatientAgeNumber("2012-02-29", "Europe/Moscow", "2027-03-01"), 15);

			// Timezone boundary: 2026-05-14T22:30:00Z is 2026-05-15 01:30 in Moscow (turns 15),
			// still 2026-05-14 23:30 in Kaliningrad? Wait: Kaliningrad is UTC+2 -> 00:30 on May 15.
			// Use 2026-05-14T21:30:00Z -> Kaliningrad (UTC+2) = 2026-05-14 23:30 (still 14), Moscow (UTC+3) = 2026-05-15 00:30 (15)!
			assert.equal(calculatePatientAgeNumber("2011-05-15", "Europe/Kaliningrad", "2026-05-14T21:30:00Z"), 14);
			assert.equal(calculatePatientAgeNumber("2011-05-15", "Europe/Moscow", "2026-05-14T21:30:00Z"), 15);
		});

		test("7-year-old minor (<15): both Paid Contract and IDS designate Legal Representative even when rep details are blank", () => {
			const contract = createDefaultPaidContract({
				contractDate: "2026-06-01",
				patientFullName: "Морозов Артем Игоревич",
				patientBirthDate: "2019-04-10",
				clinicTimezone: "Europe/Moscow",
			});
			const contractHtml = generatePaidContractHtml(contract);
			assert.ok(contractHtml.includes("ЗАКОННЫЙ ПРЕДСТАВИТЕЛЬ"));
			assert.ok(contractHtml.includes("ПАЦИЕНТ (НЕСОВЕРШЕННОЛЕТНИЙ)"));
			assert.ok(contractHtml.includes("Подпись Законного представителя"));
			assert.ok(!contractHtml.includes("Подпись Пациента:"));

			const consentHtml = generateConsentPrintHtml(getConsentDocumentById("therapy"), {
				patientName: "Морозов Артем Игоревич",
				birthDate: "2019-04-10",
				date: "01.06.2026",
				clinicTimezone: "Europe/Moscow",
			});
			assert.ok(consentHtml.includes("Подпись законного представителя (ст. 20 323-ФЗ)"));
			assert.ok(consentHtml.includes("В интересах несовершеннолетнего пациента: Морозов Артем Игоревич"));
			assert.ok(!consentHtml.includes("Подпись пациента: ________________ / Морозов Артем Игоревич /"));

			const renderedTemplate = renderConsentTemplate(CONSENT_THERAPY, {
				patientName: "Морозов Артем Игоревич",
				birthDate: "2019-04-10",
				date: "01.06.2026",
				clinicTimezone: "Europe/Moscow",
			});
			assert.ok(renderedTemplate.fullTextContent.includes("законным представителем"));
		});

		test("16-year-old teen (15 <= age < 18): signs IDS themselves, while Paid Contract requires Legal Representative", () => {
			const baseCtx: DocumentLegalContext = {
				clinic: {
					name: "ООО «Тест Клиника»",
					inn: "7707083893",
					ogrn: "1027700132195",
					address: "г. Москва, ул. Тестовая, д. 1",
					phone: "+7 (495) 000-00-00",
					license: "ЛО-77-01-000001",
				},
				patient: {
					fullName: "Орлова Полина Андреевна",
					birthDate: "10.01.2010",
					passport: "45 24 123456",
					address: "г. Москва",
					phone: "+7 (900) 000-00-00",
					legalRepresentativeName: "Орлова Мария Викторовна",
					legalRepresentativeRelation: "мать",
				},
				doctor: { fullName: "Смирнов И. И.", specialty: "Стоматолог-терапевт" },
				documentNumber: "Д-2026/16",
				documentDate: "01.06.2026",
				clinicTimezone: "Europe/Moscow",
				services: [],
				totalAmountKopecks: 500000,
			};

			const contractText = generateContractTemplate(baseCtx);
			assert.ok(contractText.includes("Заказчик (Законный представитель несовершеннолетнего): Орлова Мария Викторовна"));
			assert.ok(contractText.includes("Законный представитель (Заказчик): _________________ / Орлова Мария Викторовна /"));

			const idsText = generateInformedConsentTemplate(baseCtx, "therapy");
			assert.ok(idsText.includes("Я, Орлова Полина Андреевна, 10.01.2010 г.р."));
			assert.ok(idsText.includes("Пациент: _________________ / Орлова Полина Андреевна /"));

			// Primary intake package distinguishes contract (<18 -> rep) vs consent (<15 -> teen signs)
			const intakeHtml = generatePrimaryIntakePackageHtml({
				patient: {
					fullName: "Орлова Полина Андреевна",
					birthDate: "2010-01-10",
				},
				clinic: { legalName: "ООО «Тест Клиника»" },
				clinicTimezone: "Europe/Moscow",
				referenceDate: "2026-06-01",
			});
			assert.ok(intakeHtml.includes("Заказчик (Законный представитель):"));
			assert.ok(intakeHtml.includes("Я, <strong>Орлова Полина Андреевна</strong>, дата рождения:"));
		});
	});

	describe("Zone #9C — Net NDFL (KND 1151156) after partial/full refunds & 4-point parity across timezones", () => {
		test("Partial refund (100k - 30k = 70k, 50k - 15k = 35k) gives exact 4-point kopeck parity: Print HTML, XML, QR, Summary", () => {
			const payments: TaxDeductionPaymentItem[] = [
				{
					id: "p-code1",
					dateIso: "2026-03-10T10:00:00Z",
					receiptNumber: "ЧК-1",
					fiscalDocumentNumber: "1001",
					fiscalSign: "111111",
					serviceName: "Лечение кариеса",
					code804n: "A16.07.002",
					amountRub: 50000,
					amountKopecks: 5000000,
					taxCode: "1",
				},
				{
					id: "r-code1",
					dateIso: "2026-04-12T10:00:00Z",
					receiptNumber: "ЧК-2",
					fiscalDocumentNumber: "1002",
					fiscalSign: "111112",
					serviceName: "Возврат средств",
					amountRub: -15000,
					amountKopecks: -1500000,
					taxCode: "1",
					isRefund: true,
				},
				{
					id: "p-code2",
					dateIso: "2026-05-05T12:00:00Z",
					receiptNumber: "ЧК-3",
					fiscalDocumentNumber: "1003",
					fiscalSign: "111113",
					serviceName: "Дентальная имплантация Straumann",
					code804n: "A16.07.054",
					amountRub: 100000,
					amountKopecks: 10000000,
					taxCode: "2",
				},
				{
					id: "r-code2",
					dateIso: "2026-05-20T12:00:00Z",
					receiptNumber: "ЧК-4",
					fiscalDocumentNumber: "1004",
					fiscalSign: "111114",
					serviceName: "Возврат за имплантацию",
					amountRub: -30000,
					amountKopecks: -3000000,
					taxCode: "2",
					isRefund: true,
				},
			];

			const certParams: TaxDeductionCertificateParams = {
				certificateNumber: "901",
				issueDateIso: "2026-06-01T10:00:00Z",
				taxYear: 2026,
				clinicTimezone: "Europe/Moscow",
				taxOfficeCode: "7701",
				clinic: {
					legalName: "ООО «Клиника ДЕНТЕ»",
					inn: "7707083893",
					kpp: "770101001",
					ogrn: "1027700132195",
					address: "г. Москва, ул. Тестовая, д. 1",
				},
				payer: {
					fullName: "Иванов Петр Сергеевич",
					inn: "500100732259",
					birthDate: "1982-04-12",
					relationship: "child",
				},
				patient: {
					fullName: "Иванов Артем Петрович",
					birthDate: "2018-09-01",
				},
				payments,
			};

			// 1. Summary
			const summary = calculateTaxDeductionSummary(payments, "Europe/Moscow");
			const y2026 = summary.yearsSummary.find((y) => y.taxYear === 2026);
			assert.ok(y2026);
			assert.equal(y2026.code01Kopecks, 3500000);
			assert.equal(y2026.code02Kopecks, 7000000);
			assert.equal(y2026.totalKopecks, 10500000);

			// 2. XML
			const xmlRes = generateFnsTaxDeductionXml(certParams);
			assert.ok(xmlRes.xmlContent.includes('КодУслуг="1" СумОпл="35000.00"'));
			assert.ok(xmlRes.xmlContent.includes('КодУслуг="2" СумОпл="70000.00"'));
			assert.ok(xmlRes.xmlContent.includes('ПризнПац="4"'));

			// 3. QR payload
			const qrPayload = generateTaxCertificateQrPayload(certParams, { clinicTimezone: "Europe/Moscow" });
			assert.ok(qrPayload.includes("c1=35000.00"));
			assert.ok(qrPayload.includes("c2=70000.00"));
			assert.ok(qrPayload.includes("sum=105000.00"));

			// 4. Official Print HTML (shared & web)
			const officialHtml = renderOfficialTaxCertificateKnd1151156Html(certParams);
			assert.ok(officialHtml.includes("35 000,00") || officialHtml.includes("35\u00A0000,00"));
			assert.ok(officialHtml.includes("70 000,00") || officialHtml.includes("70\u00A0000,00"));
			assert.ok(officialHtml.includes("105 000,00") || officialHtml.includes("105\u00A0000,00"));
			assert.ok(officialHtml.includes("display: table-header-group"));

			const webAgg = aggregatePatientPaymentsForTaxYear(payments, 2026, "Europe/Moscow");
			assert.equal(webAgg.code01Kopecks, 3500000);
			assert.equal(webAgg.code02Kopecks, 7000000);
			assert.equal(webAgg.totalNetKopecks, 10500000);
			const webHtml = generateTaxCertificateKnd1151156Html({
				certificateNumber: "901",
				issueDateIso: "2026-06-01T10:00:00Z",
				taxYear: 2026,
				clinicTimezone: "Europe/Moscow",
				clinic: {
					legalName: "ООО «Клиника ДЕНТЕ»",
					inn: "7707083893",
					ogrn: "1027700132195",
					address: "г. Москва",
					licenseNumber: "ЛО-77",
				},
				taxpayer: { fullName: "Иванов Петр Сергеевич", relationship: "child" },
				patient: { fullName: "Иванов Артем Петрович", birthDate: "2018-09-01" },
				aggregation: webAgg,
			});
			assert.ok(webHtml.includes("display: table-header-group"));
			assert.ok(webHtml.includes("35 000,00") || webHtml.includes("35\u00A0000,00"));
			assert.ok(webHtml.includes("70 000,00") || webHtml.includes("70\u00A0000,00"));
			assert.ok(webHtml.includes("105 000,00") || webHtml.includes("105\u00A0000,00"));
			assert.ok(webHtml.includes("<svg"));
		});

		test("100% refund clamps cleanly to 0 kopecks (never negative) and New Year midnight shifts across 3 clinic timezones", () => {
			const fullRefundPayments: TaxDeductionPaymentItem[] = [
				{
					id: "p-full",
					dateIso: "2026-03-01T10:00:00Z",
					receiptNumber: "1",
					fiscalDocumentNumber: "1",
					fiscalSign: "1",
					serviceName: "Лечение кариеса",
					amountRub: 50000,
					amountKopecks: 5000000,
					taxCode: "1",
				},
				{
					id: "r-full",
					dateIso: "2026-03-05T10:00:00Z",
					receiptNumber: "2",
					fiscalDocumentNumber: "2",
					fiscalSign: "2",
					serviceName: "Возврат средств",
					amountRub: -50000,
					amountKopecks: -5000000,
					taxCode: "1",
					isRefund: true,
				},
			];
			const agg = aggregatePatientPaymentsForTaxYear(fullRefundPayments, 2026, "Europe/Moscow");
			assert.equal(agg.totalNetKopecks, 0);
			assert.equal(agg.code01Kopecks, 0);
			const norm = normalizePaymentsForTaxCertificate(fullRefundPayments, 2026, "Europe/Moscow");
			assert.equal(norm.length, 0);

			// Dec 31 boundary across 3 timezones:
			// 2026-12-31T21:30:00Z -> Kaliningrad (UTC+2) = 2026-12-31 23:30 (2026),
			// Moscow (UTC+3) = 2027-01-01 00:30 (2027), Vladivostok (UTC+10) = 2027-01-01 07:30 (2027)
			assert.equal(extractTaxYearFromDate("2026-12-31T21:30:00Z", "Europe/Kaliningrad"), 2026);
			assert.equal(extractTaxYearFromDate("2026-12-31T21:30:00Z", "Europe/Moscow"), 2027);
			assert.equal(extractTaxYearFromDate("2026-12-31T21:30:00Z", "Asia/Vladivostok"), 2027);

			// 2026-12-31T14:30:00Z -> Vladivostok (UTC+10) = 2027-01-01 00:30 (2027), Moscow = 2026-12-31 17:30 (2026)
			assert.equal(extractTaxYearFromDate("2026-12-31T14:30:00Z", "Asia/Vladivostok"), 2027);
			assert.equal(extractTaxYearFromDate("2026-12-31T14:30:00Z", "Europe/Moscow"), 2026);
		});
	});

	describe("Zone #9D — Touch signature canvases enforce touch-action:none, user-select:none & overscroll-behavior:contain", () => {
		test("ConsentSignersRow, PublicBudgetSignaturePad, and SelfCheckinSignatureCanvas render touch-protected canvas", () => {
			const consentHtml = renderToStaticMarkup(
				React.createElement(ConsentSignersRow, {
					isSignPadOpen: true,
					onToggleSignPad: () => {},
					hasSigned: false,
					onClearCanvas: () => {},
					canvasRef: { current: null },
					onStartDrawing: () => {},
					onDraw: () => {},
					onStopDrawing: () => {},
					clinicName: "ООО Клиника",
					clinicLicense: "ЛО-77",
					doctorFullName: "Врач И. И.",
				}),
			);
			assert.ok(consentHtml.includes("touch-action:none"));
			assert.ok(consentHtml.includes("user-select:none"));
			assert.ok(consentHtml.includes("overscroll-behavior:contain"));
			assert.ok(consentHtml.includes("touch-none"));

			const publicPadHtml = renderToStaticMarkup(
				React.createElement(PublicBudgetSignaturePad, {
					onSignatureChange: () => {},
				}),
			);
			assert.ok(publicPadHtml.includes("touch-action:none"));
			assert.ok(publicPadHtml.includes("user-select:none"));
			assert.ok(publicPadHtml.includes("overscroll-behavior:contain"));

			const selfCheckinHtml = renderToStaticMarkup(
				React.createElement(SelfCheckinSignatureCanvas, {
					patientName: "Тест Пациент",
					onChange: () => {},
				}),
			);
			assert.ok(selfCheckinHtml.includes("touch-action:none"));
			assert.ok(selfCheckinHtml.includes("user-select:none"));
			assert.ok(selfCheckinHtml.includes("overscroll-behavior:contain"));
		});
	});
});
