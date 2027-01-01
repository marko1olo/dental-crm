/**
 * printTemplatesXss08Y56G.test.ts — Unified 6G XSS & Boy-Scout Regression Suite for Wave 08Y-5.
 *
 * Calls EVERY HTML generator across all 24 audited non-UI `.ts` print templates with real
 * multi-vector XSS payloads (`<img src=x onerror=alert(1)>`, `<script>alert(1)</script>`,
 * `" onclick="evil()`, `' onmouseover='evil()`, `javascript:alert(1)`), verifying:
 *   1. Zero unescaped `<script`, `onerror=`, `onclick=`, `onmouseover=`, or `javascript:` URLs.
 *   2. Zero double-escaping (`&amp;lt;`, `&amp;quot;`, `&amp;amp;`).
 *   3. Intact valid HTML document structure (`<!DOCTYPE html>`, `<table>`, `</html>`).
 *   4. Regression invariants for warranty checkup XSS, fake license/actor/terminal/city/code removal,
 *      strict kopeck parsing without double-multiplication, UTC-safe roster weekdays, and spooler script stripping.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { processClinicalMaterialWriteoff } from "@dental/shared";
import type { DoctorPayrollResult } from "@dental/shared/payroll";
const { DentalFormulaRowTable } = await import("../components/documents/professionalA4/DentalFormulaRowTable.js");
const { generateDoctorPayslipHtml } = await import("../components/payroll/exports/doctorPayslipHtmlExporter.js");
const { generateDoctorPayslipMessengerText } = await import("../components/payroll/exports/doctorPayslipMessengerExporter.js");
const { generateEncashmentStatementHtml } = await import("../components/billing/shiftPrintModules/encashmentStatementTemplate.js");
const {
	generateKo1Html,
	generatePaymentReceiptHtml,
} = await import("../components/billing/shiftPrintModules/medicalPaymentReceiptTemplate.js");
const {
	generateKo2Html,
	generateSettlementReconciliationHtml,
} = await import("../components/billing/shiftPrintModules/settlementReconciliationTemplate.js");
const { generateShiftClosingActHtml } = await import("../components/billing/shiftPrintModules/shiftClosingActTemplate.js");
const {
	buildFamilyLedgerStatementHtml,
	buildSbpQrReceiptHtml,
	buildTaxCertificatesHtml,
} = await import("../components/finance/familyBillingPrint.js");
const { generateCompletedActAndWarrantyHtml } = await import("../components/finance/invoiceEngineModules/invoiceHtmlTemplates.js");
const {
	generateAcquiringReconciliationPrintHtml,
	reconcileAcquiringWithKkt,
} = await import("../components/shift/acquiringReconciliation.js");
const { renderEncashmentStatementHtml } = await import("../components/shift/renderEncashmentStatementHtml.js");
const { generateClinicalPackageHtml } = await import("../components/documents/clinicalPackage/generateHtml.js");
const { generatePrimaryIntakePackageHtml } = await import("../components/documents/primaryIntakePackage/generateHtml.js");
const { buildParentMemoHtml } = await import("../components/pediatric/parentMemo/parentMemoPrint.js");
const { generateConsentPrintHtml } = await import("../components/portal/patientCabinet/documents/documentsConsentPrint.js");
const { generateDocumentSnapshotHtml } = await import("../components/portal/patientCabinet/documents/documentsSnapshotPrint.js");
const {
	generateFnsReceiptCheckUrl,
	generatePaymentInvoiceHtml,
} = await import("../components/portal/patientCabinet/patientInvoiceDocuments.js");
const { generateTreatmentPlanEstimateHtml } = await import("../components/portal/patientCabinet/patientTreatmentPlanDocuments.js");
const { DEMO_PATIENT_CABINET } = await import("../components/portal/patientCabinet/patientCabinetPresets.js");
const { generatePatientMemoPrintHtml } = await import("../components/prescriptions/prescriptionPrintHtml.js");
const { buildConsumablesWriteoffActHtml } = await import("../components/inventory/writeoff/useConsumablesBatchWriteoff.js");
const { generatePrintableRosterHtml } = await import("../components/schedule/roster/printableRosterSchedule.js");
const {
	buildFastPrintPatientMemoHtml,
	executeFastPrintCompletedAct,
	executeFastPrintInformedConsent,
	executeFastPrintTreatmentPlanEstimate,
} = await import("../components/visit/view/fastPrintModules/fastPrintConsentAndMemoBuilder.js");
const {
	buildFastPrintDiarySheetHtml,
	buildMedicalCardDataFromFastPrintParams,
	executeFastPrintClinicalDiary,
} = await import("../components/visit/view/fastPrintModules/fastPrintDiaryBuilder.js");
const { printVisitBillingEstimate } = await import("../components/visit/visitBillingPrint.js");
const { hardwarePrinter } = await import("../services/hardware/HardwarePrinter.js");
const { generateWarrantyCertificateHtml } = await import("../components/warranty/warrantyCertificateHtml.js");
const { generateWarrantyRemediationActHtml } = await import("../components/warranty/warrantyRemediationActHtml.js");
const { calculateWarrantyTerms } = await import("../components/warranty/warrantyCalculation.js");
const {
	printDesktopDocumentSilent,
	stripExecutablePrintScripts,
} = await import("../native/desktop/fiscalPrintingBridge.js");
const {
	printA4Document,
	sanitizeAndAppendA4PrintHtml,
} = await import("../lib/hardwarePrinting/a4DocumentPrinter.js");
const {
	dispatchEscPosReceiptPrint,
	dispatchThermalLabelPrint,
} = await import("../native/hardwareDispatcher.js");

const XSS_IMG = "<img src=x onerror=alert(1)>";
const XSS_SCRIPT = "<script>alert(1)</script>";
const XSS_ATTR = '" onclick="evil()';
const XSS_SINGLE = "' onmouseover='evil()";
const XSS_JS_URL = "javascript:alert(1)";
const PAYLOAD = `${XSS_IMG} ${XSS_SCRIPT} ${XSS_ATTR} ${XSS_SINGLE}`;

function assertPrintHtmlHardened(
	label: string,
	html: string,
	opts?: { readonly requireTable?: boolean; readonly expectEscapedTag?: boolean },
): void {
	assert.ok(/<!DOCTYPE html>/i.test(html), `${label}: must preserve <!DOCTYPE html>`);
	assert.ok(/<\/html>/i.test(html), `${label}: must preserve closing </html>`);
	if (opts?.requireTable) {
		assert.ok(/<table\b/i.test(html), `${label}: must preserve valid <table> structure`);
	}

	// Zero raw XSS tags or unescaped attribute breakouts
	assert.equal(html.includes("<img src=x"), false, `${label}: raw <img> tag leaked`);
	assert.equal(/<script\b/i.test(html), false, `${label}: raw <script> tag leaked`);
	assert.equal(html.includes('" onclick="evil()'), false, `${label}: double-quote onclick breakout leaked`);
	assert.equal(html.includes("' onmouseover='evil()"), false, `${label}: single-quote onmouseover breakout leaked`);
	assert.equal(/\bonerror\s*=\s*["']?alert/i.test(html) && !html.includes("onerror=alert(1)&gt;"), false, `${label}: unescaped onerror leaked`);
	assert.equal(/(?:href|src)\s*=\s*["']?\s*javascript:/i.test(html), false, `${label}: javascript: URI leaked`);

	// Zero double-escaping
	assert.equal(html.includes("&amp;lt;"), false, `${label}: double-escaped &amp;lt;`);
	assert.equal(html.includes("&amp;quot;"), false, `${label}: double-escaped &amp;quot;`);
	assert.equal(html.includes("&amp;amp;"), false, `${label}: double-escaped &amp;amp;`);

	if (opts?.expectEscapedTag ?? true) {
		assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"), `${label}: escaped <img> missing`);
		assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), `${label}: escaped <script> missing`);
		assert.ok(html.includes("&quot; onclick=&quot;evil()"), `${label}: escaped double-quote missing`);
		assert.ok(html.includes("&#39; onmouseover=&#39;evil()"), `${label}: escaped single-quote missing`);
	}
}

function captureFastPrintIframe(run: () => void): string {
	let captured = "";
	const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
	const fakeIframe = {
		style: { position: "", right: "", bottom: "", width: "", height: "", border: "" },
		title: "",
		onload: null as null | (() => void),
		contentWindow: {
			document: {
				open() {},
				write(chunk: string) {
					captured = chunk;
				},
				close() {},
			},
			focus() {},
			print() {},
		},
	};
	Object.defineProperty(globalThis, "document", {
		configurable: true,
		writable: true,
		value: {
			createElement: () => fakeIframe,
			body: {
				appendChild() {},
				contains: () => false,
				removeChild() {},
			},
		},
	});
	try {
		run();
	} finally {
		if (prevDoc) {
			Object.defineProperty(globalThis, "document", prevDoc);
		} else {
			Reflect.deleteProperty(globalThis, "document");
		}
	}
	return captured;
}

async function captureSpoolerWrites(run: () => Promise<void>): Promise<string[]> {
	const writes: string[] = [];
	const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
	const origSetTimeout = globalThis.setTimeout;
	const timers: Array<ReturnType<typeof setTimeout>> = [];

	const makeDoc = () => ({
		open() {},
		write(chunk: string) {
			writes.push(chunk);
		},
		close() {},
	});
	const fakeFrame = {
		id: "",
		tagName: "IFRAME",
		style: {},
		contentDocument: makeDoc(),
		contentWindow: { document: makeDoc(), focus() {}, print() {} },
	};
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		writable: true,
		value: { open: () => null },
	});
	Object.defineProperty(globalThis, "document", {
		configurable: true,
		writable: true,
		value: {
			getElementById: () => null,
			createElement: () => fakeFrame,
			body: { appendChild() {}, removeChild() {}, contains: () => false },
		},
	});
	const trackedSetTimeout: typeof setTimeout = Object.assign(
		(handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
			const h = origSetTimeout(handler, timeout, ...args);
			if (typeof h === "object" && h !== null && "unref" in h && typeof h.unref === "function") {
				h.unref();
			}
			timers.push(h);
			return h;
		},
		origSetTimeout,
	);
	globalThis.setTimeout = trackedSetTimeout;

	try {
		await run();
	} finally {
		globalThis.setTimeout = origSetTimeout;
		for (const t of timers) clearTimeout(t);
		if (prevWindow) Object.defineProperty(globalThis, "window", prevWindow);
		else Reflect.deleteProperty(globalThis, "window");
		if (prevDoc) Object.defineProperty(globalThis, "document", prevDoc);
		else Reflect.deleteProperty(globalThis, "document");
	}
	return writes;
}

describe("08Y-5 6G — All 24 non-UI HTML print templates XSS & Boy-Scout verification", () => {
	const clinic = {
		legalName: `ООО ${PAYLOAD}`,
		inn: `7701${PAYLOAD}`,
		kpp: `770101${PAYLOAD}`,
		ogrn: `10277${PAYLOAD}`,
		address: `ул. Мира ${PAYLOAD}`,
		phone: `+7495${PAYLOAD}`,
		kktRegNumber: `KKT-${PAYLOAD}`,
		chiefExecutiveFullName: `Директор ${PAYLOAD}`,
	};

	it("Group 1 (8 files): Billing, Shift, Acquiring & Finance print templates", () => {
		assertPrintHtmlHardened(
			"encashmentStatementTemplate",
			generateEncashmentStatementHtml({
				statementNumber: `ИНК-${PAYLOAD}`,
				shiftNumber: 4,
				dateRu: `25.12.2026 ${PAYLOAD}`,
				destination: "clinic_safe",
				destinationLabel: `Сейф ${PAYLOAD}`,
				bagNumber: `BAG-${PAYLOAD}`,
				sealNumber: `SEAL-${PAYLOAD}`,
				encashmentAmountRub: 12000,
				encashmentAmountWordsRu: `Двенадцать тысяч ${PAYLOAD}`,
				denominations: {
					b5000: 2, b2000: 1, b1000: 0, b500: 0, b200: 0, b100: 0, b50: 0,
					c10: 0, c5: 0, c2: 0, c1: 0,
				},
				cashierFullName: `Кассир ${PAYLOAD}`,
				clinic,
			}),
			{ requireTable: true },
		);

		assertPrintHtmlHardened(
			"medicalPaymentReceiptTemplate.receipt",
			generatePaymentReceiptHtml({
				docNumber: `КВ-${PAYLOAD}`,
				dateRu: `25.12.2026 ${PAYLOAD}`,
				clinic,
				patientFullName: `Пациент ${PAYLOAD}`,
				cashierFullName: `Кассир ${PAYLOAD}`,
				basisRu: `Лечение ${PAYLOAD}`,
				amountRub: 4500,
				amountWordsRu: `Четыре тысячи пятьсот ${PAYLOAD}`,
				paymentMethodTitle: `СБП ${PAYLOAD}`,
			}),
			{ requireTable: true },
		);

		assertPrintHtmlHardened(
			"medicalPaymentReceiptTemplate.ko1",
			generateKo1Html({
				docNumber: `ПКО-${PAYLOAD}`,
				dateRu: "25.12.2026",
				clinic,
				receivedFrom: `Плательщик ${PAYLOAD}`,
				cashierFullName: `Кассир ${PAYLOAD}`,
				basisRu: `Внесение ${PAYLOAD}`,
				amountRub: 4500,
				amountWordsRu: "Четыре тысячи пятьсот рублей 00 копеек",
				dtAccount: "50",
				ktAccount: "62",
			}),
			{ requireTable: true },
		);

		assertPrintHtmlHardened(
			"settlementReconciliationTemplate.act",
			generateSettlementReconciliationHtml({
				actNumber: `АС-${PAYLOAD}`,
				dateRu: "25.12.2026",
				periodLabel: `Декабрь ${PAYLOAD}`,
				patientFullName: `Пациент ${PAYLOAD}`,
				cashierFullName: `Кассир ${PAYLOAD}`,
				openingBalanceRub: 0,
				totalAccruedRub: 2000,
				totalPaidRub: 2000,
				closingBalanceRub: 0,
				clinic,
				items: [{
					dateRu: `25.12.2026 ${PAYLOAD}`,
					description: `Пломба ${PAYLOAD}`,
					accruedRub: 2000,
					paidRub: 2000,
					balanceRub: 0,
				}],
			}),
			{ requireTable: true },
		);

		assertPrintHtmlHardened(
			"settlementReconciliationTemplate.ko2",
			generateKo2Html({
				docNumber: `РКО-${PAYLOAD}`,
				dateRu: "25.12.2026",
				clinic,
				issuedTo: `Получатель ${PAYLOAD}`,
				basisRu: `Возврат ${PAYLOAD}`,
				cashierFullName: `Кассир ${PAYLOAD}`,
				amountRub: 1200,
				amountWordsRu: `Одна тысяча двести ${PAYLOAD}`,
				dtAccount: "62",
				ktAccount: "50",
			}),
			{ requireTable: true },
		);

		assertPrintHtmlHardened(
			"shiftClosingActTemplate",
			generateShiftClosingActHtml({
				actNumber: `АКТ-${PAYLOAD}`,
				dateRu: "25.12.2026",
				clinic,
				reconciliation: {
					shiftNumber: 9,
					openedAtIso: "2026-12-25T09:00:00.000Z",
					closedAtIso: "2026-12-25T21:00:00.000Z",
					cashierFullName: `Кассир ${PAYLOAD}`,
					status: "shortage",
					receiptsCount: 2,
					returnsCount: 0,
					initialChangeFundRub: 3000,
					calculatedCashInDrawerRub: 5000,
					countedCashInDrawerRub: 4900,
					differenceRub: -100,
					encashmentAmountRub: 1000,
					retainedNextShiftChangeFundRub: 3900,
					isExplanationRequired: true,
					discrepancyReasonLabel: `Причина ${PAYLOAD}`,
					cashierExplanation: `Пояснение ${PAYLOAD}`,
					tenders: {
						cashIncomeRub: 2000,
						cardIncomeRub: 0,
						sbpIncomeRub: 0,
						advanceOffsetIncomeRub: 0,
						totalReturnsRub: 0,
						netRevenueRub: 2000,
					},
				},
			}),
			{ requireTable: true },
		);

		assertPrintHtmlHardened(
			"familyBillingPrint.sbp",
			buildSbpQrReceiptHtml({
				sbp: {
					nspkUrl: `https://qr.nspk.ru/pay?p=${PAYLOAD}`,
					sumFormattedRu: `5 000 ₽ ${PAYLOAD}`,
				} as Parameters<typeof buildSbpQrReceiptHtml>[0]["sbp"],
				clinicName: `Клиника ${PAYLOAD}`,
				payerFullName: `Плательщик ${PAYLOAD}`,
				familyGroupName: `Семья ${PAYLOAD}`,
			}),
		);

		assertPrintHtmlHardened(
			"familyBillingPrint.tax",
			buildTaxCertificatesHtml({
				certs: [{
					certificateNumber: `СПР-${PAYLOAD}`,
					taxYear: 2026,
					payerFullName: `Плательщик ${PAYLOAD}`,
					payerInn: `7701${PAYLOAD}`,
					patientFullName: `Пациент ${PAYLOAD}`,
					patientFnsCode: "1",
					patientRelationshipRu: `Супруг ${PAYLOAD}`,
					code01TotalRub: 10000,
					code02TotalRub: 0,
					grandTotalRub: 10000,
				}],
				clinicName: `Клиника ${PAYLOAD}`,
				clinicInn: `7701${PAYLOAD}`,
			}),
			{ requireTable: true },
		);

		assertPrintHtmlHardened(
			"familyBillingPrint.ledger",
			buildFamilyLedgerStatementHtml({
				clinicName: `Клиника ${PAYLOAD}`,
				familyGroupName: `Семья ${PAYLOAD}`,
				headFullName: `Глава ${PAYLOAD}`,
				currentBalanceRub: 1500,
				entries: [{
					id: "e1",
					createdAt: "2026-12-25T10:00:00.000Z",
					entryType: "deposit",
					amountRub: 1500,
					payerFullName: `Плательщик ${PAYLOAD}`,
					targetPatientFullName: `Пациент ${PAYLOAD}`,
					notes: `Комментарий ${PAYLOAD}`,
				}],
			}),
			{ requireTable: true },
		);

		assertPrintHtmlHardened(
			"invoiceHtmlTemplates",
			generateCompletedActAndWarrantyHtml({
				actNumber: `АКТ-${PAYLOAD}`,
				contractNumber: `ДОГ-${PAYLOAD}`,
				clinic: {
					name: `Клиника ${PAYLOAD}`,
					legalName: `ООО ${PAYLOAD}`,
					inn: `7701${PAYLOAD}`,
					kpp: `7701${PAYLOAD}`,
					ogrn: `10277${PAYLOAD}`,
					address: PAYLOAD,
					phone: PAYLOAD,
					licenseNumber: PAYLOAD,
					licenseDate: PAYLOAD,
				},
				patient: {
					id: PAYLOAD,
					fullName: `Пациент ${PAYLOAD}`,
					medicalCardNumber: PAYLOAD,
					passportData: PAYLOAD,
					phone: PAYLOAD,
				},
				doctor: { fullName: `Врач ${PAYLOAD}`, specialty: PAYLOAD },
				items: [{ id: "1", name: `Услуга ${PAYLOAD}`, code804n: PAYLOAD, toothNumber: "16", quantity: 1, priceRub: 3000 }],
			}),
			{ requireTable: true },
		);

		// acquiringReconciliation: XSS + no phantom actor / fake POS-TERM-01 fallback
		const acqReport = reconcileAcquiringWithKkt(
			[{
				id: "t1",
				rrn: `RRN-${PAYLOAD}`,
				authCode: "A1",
				panMasked: `4276****${PAYLOAD}`,
				paymentType: "card_chip",
				amountRub: 2500,
				amountKopecks: 250000,
				timestamp: "2026-12-25T10:00:00Z",
				terminalId: `TERM-${PAYLOAD}`,
				status: "approved",
			}],
			[],
		);
		assertPrintHtmlHardened(
			"acquiringReconciliation",
			generateAcquiringReconciliationPrintHtml(acqReport, {
				clinicName: `Клиника ${PAYLOAD}`,
				cashierName: `Кассир ${PAYLOAD}`,
				terminalId: `POS-${PAYLOAD}`,
				reconciliationDate: `2026-12-25 ${PAYLOAD}`,
			}),
			{ requireTable: true },
		);
		const acqEmptyMetaHtml = generateAcquiringReconciliationPrintHtml(reconcileAcquiringWithKkt([], []), {
			clinicTimezone: "Europe/Moscow",
			referenceDate: "2026-12-25T10:00:00Z",
		});
		assert.equal(acqEmptyMetaHtml.includes("Кассир-администратор"), false, "Must not leak phantom cashier actor");
		assert.equal(acqEmptyMetaHtml.includes("POS-TERM-01"), false, "Must not leak fake terminal ID POS-TERM-01");

		assertPrintHtmlHardened(
			"renderEncashmentStatementHtml",
			renderEncashmentStatementHtml({
				doctorFullName: `Врач ${PAYLOAD}`,
				clinicName: `Клиника ${PAYLOAD}`,
				encashmentAmount: 10000,
				effectiveTotalRub: 25000,
				cashRub: 10000,
				cardRub: 10000,
				sbpRub: 5000,
				depositRub: 0,
				doctorCommissionPct: 30,
				estimatedDoctorPayoutRub: 7500,
			}),
			{ requireTable: true },
		);
	});

	it("Group 2 (8 files): Documents, Consents, Prescriptions, Pediatric & Portal print templates", () => {
		assertPrintHtmlHardened(
			"clinicalPackage/generateHtml",
			generateClinicalPackageHtml({
				patient: { fullName: `Пациент ${PAYLOAD}`, phone: PAYLOAD, address: PAYLOAD, passport: PAYLOAD },
				clinic: { legalName: `Клиника ${PAYLOAD}`, address: PAYLOAD, inn: PAYLOAD, ogrn: PAYLOAD, licenseNumber: PAYLOAD, phone: PAYLOAD },
				doctorFullName: `Врач ${PAYLOAD}`,
				treatmentDetails: { toothNumbers: PAYLOAD, diagnosisIcd10: PAYLOAD, anestheticName: PAYLOAD, treatmentType: PAYLOAD },
			}),
		);

		assertPrintHtmlHardened(
			"primaryIntakePackage/generateHtml",
			generatePrimaryIntakePackageHtml({
				patient: { fullName: `Пациент ${PAYLOAD}`, cardNumber: PAYLOAD, phone: PAYLOAD, address: PAYLOAD, snils: PAYLOAD, passport: PAYLOAD },
				clinic: { legalName: `Клиника ${PAYLOAD}`, address: PAYLOAD, city: PAYLOAD, website: PAYLOAD, inn: PAYLOAD, ogrn: PAYLOAD, licenseNumber: PAYLOAD, phone: PAYLOAD, directorFullName: PAYLOAD, directorTitle: PAYLOAD },
				doctorFullName: `Врач ${PAYLOAD}`,
				questionnaireAnswers: { allergies: PAYLOAD, complaint: PAYLOAD },
			}),
			{ requireTable: true },
		);

		assertPrintHtmlHardened(
			"parentMemoPrint",
			buildParentMemoHtml({
				patientName: `Ребёнок ${PAYLOAD}`,
				memoText: `Памятка ${PAYLOAD}`,
				clinicName: `Клиника ${PAYLOAD}`,
				doctorName: `Врач ${PAYLOAD}`,
				clinicPhone: PAYLOAD,
			}),
		);

		const xssPortalData = {
			...DEMO_PATIENT_CABINET,
			fullName: `Пациент ${PAYLOAD}`,
			cardNumber: `МК-${PAYLOAD}`,
			phone: PAYLOAD,
			curatingDoctor: `Врач ${PAYLOAD}`,
			clinicInfo: {
				nameRu: `Клиника ${PAYLOAD}`,
				legalName: `ООО ${PAYLOAD}`,
				inn: `7701${PAYLOAD}`,
				kpp: `7701${PAYLOAD}`,
				licenseNumber: `ЛО-${PAYLOAD}`,
				address: `ул. Мира ${PAYLOAD}`,
				phone: PAYLOAD,
				directorName: `Директор ${PAYLOAD}`,
				bankName: `Банк ${PAYLOAD}`,
				bankBic: PAYLOAD,
				bankCorrAccount: PAYLOAD,
				checkingAccount: PAYLOAD,
			},
		};

		assertPrintHtmlHardened(
			"documentsConsentPrint",
			generateConsentPrintHtml({
				id: "c1",
				code: `IDS-${PAYLOAD}`,
				titleRu: `Согласие ${PAYLOAD}`,
				categoryRu: "Терапия",
				statutoryBasis: `323-ФЗ ${PAYLOAD}`,
				status: "signed",
				summaryTextRu: `Резюме ${PAYLOAD}`,
				fullTextContent: `Текст ${PAYLOAD}`,
				signatureAudit: {
					verificationMethod: "sms_otp",
					phone: PAYLOAD,
					smsOtpCode: "123456",
					integrityHash: `hash-${PAYLOAD}`,
					timestamp: Date.now(),
					signedAtIso: "2026-12-25T10:00:00.000Z",
					legalBasis: "63-ФЗ ПЭП",
				},
			}, xssPortalData),
		);

		assertPrintHtmlHardened(
			"documentsSnapshotPrint",
			generateDocumentSnapshotHtml({
				id: "d1",
				kind: "completed_works_act",
				title: `Акт ${PAYLOAD}`,
				documentNumber: `DOC-${PAYLOAD}`,
				status: "issued",
				dateIso: "2026-12-25",
				sha256: `sha-${PAYLOAD}`,
			}, xssPortalData),
		);

		const firstInvoice = DEMO_PATIENT_CABINET.invoices[0];
		assert.ok(firstInvoice, "fixture invoice must exist");
		const xssInvoice = {
			...firstInvoice,
			invoiceNumber: `СЧ-${PAYLOAD}`,
			titleRu: `Счёт ${PAYLOAD}`,
			fiscalReceiptUrl: XSS_JS_URL,
			items: [{
				id: "it1",
				code: `A16.${PAYLOAD}`,
				titleRu: `Пломба ${PAYLOAD}`,
				toothFdi: `16${PAYLOAD}`,
				quantity: 1,
				priceRub: 3500,
				totalRub: 3500,
			}],
		};
		assert.ok(
			generateFnsReceiptCheckUrl(xssInvoice).startsWith("https://check.nalog.ru/rec/"),
			"FNS receipt URL must reject javascript: URI",
		);
		assertPrintHtmlHardened(
			"patientInvoiceDocuments",
			generatePaymentInvoiceHtml(xssInvoice, xssPortalData),
			{ requireTable: true },
		);

		const firstPlan = DEMO_PATIENT_CABINET.treatmentPlans[0];
		const firstStage = firstPlan?.stages[0];
		assert.ok(firstPlan && firstStage, "fixture plan must exist");
		assertPrintHtmlHardened(
			"patientTreatmentPlanDocuments",
			generateTreatmentPlanEstimateHtml({
				...firstPlan,
				planNumber: `ПЛ-${PAYLOAD}`,
				titleRu: `План ${PAYLOAD}`,
				curatingDoctor: `Врач ${PAYLOAD}`,
				approvedByPatient: true,
				approvalAudit: {
					verificationMethod: "sms_otp",
					phone: PAYLOAD,
					smsOtpCode: "111222",
					integrityHash: `hash-${PAYLOAD}`,
					timestamp: Date.now(),
					signedAtIso: "2026-12-25T10:00:00.000Z",
					legalBasis: "63-ФЗ ПЭП",
				},
				stages: [{
					...firstStage,
					titleRu: `Этап ${PAYLOAD}`,
					categoryRu: `Категория ${PAYLOAD}`,
					targetDateRu: `Срок ${PAYLOAD}`,
					procedures: [`Процедура ${PAYLOAD}`],
				}],
			}, xssPortalData),
			{ requireTable: true },
		);

		assertPrintHtmlHardened(
			"prescriptionPatientMemoHtml",
			generatePatientMemoPrintHtml({
				clinic: `Клиника ${PAYLOAD}`,
				address: PAYLOAD,
				phone: PAYLOAD,
				patientName: `Пациент ${PAYLOAD}`,
				patientBirth: PAYLOAD,
				patientCard: PAYLOAD,
				docName: `Врач ${PAYLOAD}`,
				docSpecialty: PAYLOAD,
				prescriptionDate: PAYLOAD,
				activeItems: [{
					id: "rx-1",
					tradeName: `Препарат ${PAYLOAD}`,
					latinName: "Amoxicillinum",
					form: PAYLOAD,
					dosage: PAYLOAD,
					quantity: "10",
					dispenseLatin: "D.t.d. N 10",
					signaRussian: `S. ${PAYLOAD}`,
					isSelected: true,
				}],
			}),
		);
	});

	it("Group 3 (8 files): Inventory, Roster, FastPrint, VisitBilling, Warranty & Hardware Bridges", async () => {
		const twoLevel = processClinicalMaterialWriteoff({
			visitId: "v1",
			treatmentServiceId: "s1",
			treatmentServiceTitle: `Списание ${PAYLOAD}`,
			norms: [{
				inventoryItemId: "i1",
				itemName: `Материал ${PAYLOAD}`,
				tier: "expensive_clinical",
				defaultQuantity: 1,
				unit: "шт",
				costPriceKopecks: 10000,
				canOmit: true,
				canAdjustQuantity: true,
				isOmitted: false,
			}],
			currentStocks: { i1: 5 },
			allowOverdraft: true,
		});
		assertPrintHtmlHardened(
			"useConsumablesBatchWriteoff",
			buildConsumablesWriteoffActHtml({
				date: `2026-12-25 ${PAYLOAD}`,
				shiftStats: { completedVisitsCount: 1, totalProceduresCount: 1, breakdown: [] },
				consumablesSummary: [{
					itemId: "i1",
					itemName: `Материал ${PAYLOAD}`,
					unit: `шт ${PAYLOAD}`,
					qtyToDeduct: 1,
					currentStock: 5,
					projectedStock: 4,
					isOverdraft: false,
					deficit: 0,
				}],
				totalItemsCount: 1,
				overdraftItemsCount: 0,
				isAlreadyDeducted: false,
			}, twoLevel),
			{ requireTable: true },
		);

		// printableRosterSchedule: XSS + UTC-safe weekday check
		const rosterHtml = generatePrintableRosterHtml(
			[{
				id: "sh-1",
				doctorId: "d1",
				doctorName: `Врач ${PAYLOAD}`,
				doctorRole: "therapist",
				assistantId: "a1",
				assistantName: `Ассистент ${PAYLOAD}`,
				cabinetId: "cab-1",
				chairId: "ch-1",
				dateIso: "2026-08-24",
				archetypeId: "morning_shift",
				startTime: "08:30",
				endTime: "14:30",
				durationHours: 6,
				breakMinutes: 0,
				isNight: false,
				nightHours: 0,
				status: "scheduled",
			}],
			"2026-08-24",
			"2026-08-30",
			`Клиника ${PAYLOAD}`,
			[{ id: "cab-1", name: `Кабинет ${PAYLOAD}`, chairs: [{ id: "ch-1", name: `Кресло ${PAYLOAD}`, cabinetId: "cab-1", code: "C1" }] }],
			"Europe/Moscow",
		);
		assertPrintHtmlHardened("printableRosterSchedule", rosterHtml, { requireTable: true });
		assert.ok(rosterHtml.includes("Пн, 24.08"), "2026-08-24 must resolve deterministically to Monday in UTC");
		assert.ok(rosterHtml.includes("Вс, 30.08"), "2026-08-30 must resolve deterministically to Sunday in UTC");

		// fastPrintConsentAndMemoBuilder: XSS + strict kopecks (no double-multiply totalRub, no A16.07.002/001 fallbacks)
		assertPrintHtmlHardened(
			"fastPrintConsentAndMemoBuilder.memo",
			buildFastPrintPatientMemoHtml({
				activePatient: { fullName: `Пациент ${PAYLOAD}` },
				activeDoctor: { fullName: `Врач ${PAYLOAD}` },
				interventionType: "therapy",
				toothNumber: `16 ${PAYLOAD}`,
				clinicName: `Клиника ${PAYLOAD}`,
				emergencyPhone: PAYLOAD,
			}),
		);
		const consentHtml = captureFastPrintIframe(() => {
			executeFastPrintInformedConsent({
				activePatient: { fullName: `Пациент ${PAYLOAD}`, passportSeries: PAYLOAD, passportNumber: "123456" },
				activeDoctor: { fullName: `Врач ${PAYLOAD}`, specialty: PAYLOAD },
				visitNoteForm: { diagnosis: `K02.1 ${PAYLOAD}` },
				dashboard: { organization: { name: `Клиника ${PAYLOAD}`, address: PAYLOAD, licenseNumber: PAYLOAD } },
				selectedToothForMenu: `16 ${PAYLOAD}`,
				interventionType: `Лечение ${PAYLOAD}`,
			});
		});
		assertPrintHtmlHardened("fastPrintConsentAndMemoBuilder.consent", consentHtml);

		const actHtml = captureFastPrintIframe(() => {
			executeFastPrintCompletedAct({
				activePatient: { fullName: `Пациент ${PAYLOAD}` },
				activeDoctor: { fullName: `Врач ${PAYLOAD}` },
				dashboard: { organization: { name: `Клиника ${PAYLOAD}`, address: PAYLOAD, inn: PAYLOAD, ogrn: PAYLOAD } },
				activePlan: {
					items: [{
						id: "it-1",
						name: `Услуга ${PAYLOAD}`,
						quantity: 2,
						priceRub: 3000,
						totalRub: 6000,
					}],
				},
			});
		});
		assertPrintHtmlHardened("fastPrintConsentAndMemoBuilder.act", actHtml, { requireTable: true });
		assert.equal(actHtml.includes("A16.07.002"), false, "Must not fabricate A16.07.002 when service code is absent");
		assert.equal(actHtml.includes("№ 001"), false, "Must not fabricate card number 001");
		assert.equal(actHtml.includes("12 000") || actHtml.includes("12\u00A0000"), false, "Must not double-multiply totalRub by quantity");
		assert.ok(actHtml.includes("6\u00A0000") || actHtml.includes("6 000"), "Exact total 6 000 ₽ must render in act");

		const estimateHtml = captureFastPrintIframe(() => {
			executeFastPrintTreatmentPlanEstimate({
				activePatient: { fullName: `Пациент ${PAYLOAD}` },
				activeDoctor: { fullName: `Врач ${PAYLOAD}` },
				dashboard: { organization: { name: `Клиника ${PAYLOAD}`, address: PAYLOAD, phone: PAYLOAD } },
				activePlan: {
					title: `План ${PAYLOAD}`,
					items: [{
						id: "it-1",
						tooth: `26 ${PAYLOAD}`,
						name: `Этап ${PAYLOAD}`,
						quantity: 2,
						priceRub: 1500.25,
					}],
				},
			});
		});
		assertPrintHtmlHardened("fastPrintConsentAndMemoBuilder.estimate", estimateHtml, { requireTable: true });
		assert.ok(
			estimateHtml.includes("3\u00A0000,50") || estimateHtml.includes("3 000,50") || estimateHtml.includes("3\u00A0000.50") || estimateHtml.includes("3 000.50"),
			`Exact kopeck total 1500.25 x 2 = 3 000,50 ₽ must render without float drift; got: ${estimateHtml.slice(-260)}`,
		);

		// fastPrintDiaryBuilder: XSS + no hardcoded "г. Москва"
		assertPrintHtmlHardened(
			"fastPrintDiaryBuilder.sheet",
			buildFastPrintDiarySheetHtml({
				activePatient: { fullName: `Пациент ${PAYLOAD}`, cardNumber: PAYLOAD },
				activeDoctor: { fullName: `Врач ${PAYLOAD}`, specialty: PAYLOAD },
				visitNoteForm: {
					complaint: PAYLOAD,
					anamnesis: PAYLOAD,
					objectiveStatus: PAYLOAD,
					diagnosis: PAYLOAD,
					treatmentPlan: PAYLOAD,
					recommendations: PAYLOAD,
				},
				clinicName: `Клиника ${PAYLOAD}`,
			}),
		);
		const diaryHtml = captureFastPrintIframe(() => {
			executeFastPrintClinicalDiary({
				activePatient: { fullName: `Пациент ${PAYLOAD}`, cardNumber: PAYLOAD, phone: PAYLOAD, address: PAYLOAD },
				activeDoctor: { fullName: `Врач ${PAYLOAD}`, specialty: PAYLOAD },
				visitNoteForm: { complaint: PAYLOAD, diagnosis: PAYLOAD },
				watermarkText: `ЧЕРНОВИК ${PAYLOAD}`,
				dashboard: { organization: { name: `Клиника ${PAYLOAD}`, address: PAYLOAD, phone: PAYLOAD, licenseNumber: PAYLOAD } },
			});
		});
		assertPrintHtmlHardened("fastPrintDiaryBuilder.clinicalDiary", diaryHtml, { requireTable: true });
		const cardDataWithoutCity = buildMedicalCardDataFromFastPrintParams({
			activePatient: { fullName: "Тест Пациент" },
			dashboard: { organization: { name: "Клиника Казань" } },
		});
		assert.equal(cardDataWithoutCity.clinic.city, "", "Must not fabricate 'г. Москва' when organization city is absent");
		const cardDataWithCity = buildMedicalCardDataFromFastPrintParams({
			activePatient: { fullName: "Тест Пациент" },
			dashboard: { organization: { name: "Клиника Казань", city: "г. Казань" } },
		});
		assert.equal(cardDataWithCity.clinic.city, "г. Казань");

		// visitBillingPrint
		let capturedVisitBillingHtml = "";
		const hpSpy = mock.method(hardwarePrinter, "printHtmlWithPopupFallback", async (html: string) => {
			capturedVisitBillingHtml = html;
			return true;
		});
		try {
			printVisitBillingEstimate({
				services: [{
					id: "s1",
					code804n: PAYLOAD,
					title: `Услуга ${PAYLOAD}`,
					toothCode: `16 ${PAYLOAD}`,
					quantity: 1,
					unitPriceRub: 2500,
					isWarranty: false,
				}],
				totals: {
					rawTotalRub: 2500,
					discountRub: 0,
					effectiveDiscountPercent: 0,
					totalDueRub: 2500,
					isWarranty100: false,
				},
				clinicLegalName: `ООО ${PAYLOAD}`,
				patientName: `Пациент ${PAYLOAD}`,
				doctorName: `Врач ${PAYLOAD}`,
			});
		} finally {
			hpSpy.mock.restore();
		}
		assertPrintHtmlHardened("visitBillingPrint", capturedVisitBillingHtml, { requireTable: true });

		// warrantyCertificateHtml + warrantyCertificateSections: checkupSchedule XSS + no fake Moscow license
		const baseCalc = calculateWarrantyTerms({
			category: "composite_restoration",
			riskFactors: {
				hygieneScore: 1, bruxism: false, nightGuardPrescribed: false, nightGuardUsed: false,
				smoking: "none", diabetes: "none", malocclusion: false, periodontitis: "none",
			},
			issueDate: "2026-12-25",
		});
		const poisonedCalc = {
			...baseCalc,
			checkupSchedule: [{
				index: 1,
				dateIso: "2027-06-25",
				formattedDate: `25.06.2027 ${PAYLOAD}`,
				monthsFromIssue: 6,
				purpose: "Осмотр",
			}],
		};
		const warrantyHtml = generateWarrantyCertificateHtml({
			certificateId: `WAR-${PAYLOAD}`,
			issueDate: "2026-12-25",
			patient: { fullName: `Пациент ${PAYLOAD}`, cardNumber: PAYLOAD },
			doctor: { fullName: `Врач ${PAYLOAD}`, specialty: PAYLOAD },
			clinic: { name: `Клиника ${PAYLOAD}`, legalName: `ООО ${PAYLOAD}`, licenseNumber: "", address: PAYLOAD, phone: PAYLOAD },
			items: [{
				id: "w1",
				toothNumber: `16${PAYLOAD}`,
				category: "composite_restoration",
				clinicalWorkTitle: `Пломба ${PAYLOAD}`,
				materialName: `Filtek ${PAYLOAD}`,
				manufacturer: `3M ${PAYLOAD}`,
				country: `США ${PAYLOAD}`,
				lotNumber: PAYLOAD,
				baseWarrantyMonths: 12,
				baseServiceLifeMonths: 36,
			}],
			calculation: poisonedCalc,
			verificationUrl: XSS_JS_URL,
			qrCodeSvg: `<svg><script>alert(1)</script><rect width="10" height="10" onclick="evil()"/></svg>`,
			integrityHash: `hash-${PAYLOAD}`,
			signedByDoctor: true,
			signedByChief: true,
			attachedToMedicalRecord: true,
			attachedToForm043u: true,
		});
		assertPrintHtmlHardened("warrantyCertificateHtml", warrantyHtml, { requireTable: true });
		assert.equal(warrantyHtml.includes("ЛО41-01137-77/00584930"), false, "Must not fabricate fake Moscow license when licenseNumber is empty");

		assertPrintHtmlHardened(
			"warrantyRemediationActHtml",
			generateWarrantyRemediationActHtml({
				orderNumber: `ГП-${PAYLOAD}`,
				certificateId: `WAR-${PAYLOAD}`,
				performedAtIso: "2026-12-25T10:00:00.000Z",
				toothNumber: `16${PAYLOAD}`,
				defectType: "filling_loss",
				defectTitle: `Дефект ${PAYLOAD}`,
				clinicalFinding: `Находка ${PAYLOAD}`,
				remediationAction: `Действие ${PAYLOAD}`,
				doctorNotes: `Заметка ${PAYLOAD}`,
				materialsDeducted: [{ id: "m1", name: `Материал ${PAYLOAD}`, quantity: 1, unit: `шт ${PAYLOAD}` }],
				clinicName: `Клиника ${PAYLOAD}`,
				doctorName: `Врач ${PAYLOAD}`,
				patientFullName: `Пациент ${PAYLOAD}`,
				patientCardNumber: PAYLOAD,
				integrityHash: `hash-${PAYLOAD}`,
				costToPatientRub: 0,
				discountPercent: 100,
				isFreeWarrantyService: true,
				requiresMasterPassword: false,
				warehouseDeductOnExecution: true,
			}),
			{ requireTable: true },
		);

		// fiscalPrintingBridge + hardwareDispatcher: title/text escaping + defense-in-depth script/handler stripping
		const strippedSnippet = stripExecutablePrintScripts(
			`<div onclick="evil()"><script>alert(1)</script><a href="javascript:alert(1)">OK</a><img src="x" onerror="alert(1)"/></div>`,
		);
		assert.equal(/<script\b/i.test(strippedSnippet), false);
		assert.equal(/\bonclick\s*=/i.test(strippedSnippet), false);
		assert.equal(/\bonerror\s*=/i.test(strippedSnippet), false);
		assert.equal(/javascript:/i.test(strippedSnippet), false);
		assert.ok(strippedSnippet.includes(">OK</a>"), "Safe HTML content must be preserved");

		const bridgeWrites = await captureSpoolerWrites(async () => {
			await printDesktopDocumentSilent({
				title: `Док ${PAYLOAD}`,
				htmlContent: `<p>Безопасный бланк</p><script>alert(1)</script><a href="javascript:alert(1)">link</a>`,
			});
		});
		assertPrintHtmlHardened("fiscalPrintingBridge", bridgeWrites[0] ?? "");
		assert.ok((bridgeWrites[0] ?? "").includes("<p>Безопасный бланк</p>"));

		const dispatcherLabelWrites = await captureSpoolerWrites(async () => {
			await dispatchThermalLabelPrint({
				html: `<div>Этикетка</div><script>alert(1)</script><img src="data:image/png;base64,AA==" onerror=alert(1)>`,
			});
		});
		const labelOut = dispatcherLabelWrites[0] ?? "";
		assertPrintHtmlHardened("hardwareDispatcher.thermalLabel", labelOut, {
			expectEscapedTag: false,
		});
		assert.equal(/\bonerror\s*=/i.test(labelOut), false, "thermalLabel must strip onerror handler");
		assert.ok(labelOut.includes("<div>Этикетка</div>"));

		const dispatcherReceiptWrites = await captureSpoolerWrites(async () => {
			await dispatchEscPosReceiptPrint({
				text: `Чек ${PAYLOAD}`,
			});
		});
		assertPrintHtmlHardened("hardwareDispatcher.escPosText", dispatcherReceiptWrites[0] ?? "");
	});

	it("ROT-047: a4DocumentPrinter and stripExecutablePrintScripts neutralize DOM XSS, SVG animation, and CSS vectors", async () => {
		const rawPayload = [
			`<style>@import url("https://evil.example/a.css"); .doc { color: #111; background: url("javascript:alert(1)"); width: expression(alert(1)); position: fixed; }</style>`,
			`<div>Договор №42</div>`,
			`<script>window.__xss = 1;</script>`,
			`<script src="https://evil.example/x.js"/>`,
			`<img src="x" onerror="alert(1)"/>`,
			`<img src="data:image/png;base64,AA==" alt="QR">`,
			`<a href="javascript:alert(1)">bad1</a>`,
			`<a href="&#106;avascript:alert(1)">bad2</a>`,
			`<a href="java&#x09;script:alert(1)">bad3</a>`,
			`<a href="javascript&colon;alert(1)">bad4</a>`,
			`<a href="https://dente.local/doc">ok-link</a>`,
			`<iframe srcdoc="<script>alert(1)</script>"></iframe>`,
			`<object data="javascript:alert(1)"></object>`,
			`<embed src="javascript:alert(1)">`,
			`<base href="https://evil.example/">`,
			`<meta http-equiv="refresh" content="0;url=javascript:alert(1)">`,
			`<form action="javascript:alert(1)"><button formaction="vbscript:msgbox(1)">send</button></form>`,
			`<svg><a xlink:href="data:text/html,<script>alert(1)</script>">svg</a><animate attributeName="href" values="javascript:alert(1)"/><set attributeName="xlink:href" to="javascript:alert(2)"/></svg>`,
		].join("");

		// 3. Verify dangerous iframe srcdoc with embedded </script> is also completely removed without leaving trailing markup
		const rawWithSelfClosing = `<script src="https://evil.example/x.js"/><div>Safe</div><iframe srcdoc="<script>alert(1)</script>"></iframe>`;
		const cleanedSelfClosing = stripExecutablePrintScripts(rawWithSelfClosing);
		assert.equal(/<script\b|<iframe\b|srcdoc/i.test(cleanedSelfClosing), false);
		assert.ok(cleanedSelfClosing.includes("<div>Safe</div>"));

		const stripped = stripExecutablePrintScripts(rawPayload);
		assert.equal(/<script\b/i.test(stripped), false, "stripExecutablePrintScripts: <script> leaked");
		assert.equal(/<iframe\b/i.test(stripped), false, "stripExecutablePrintScripts: <iframe> leaked");
		assert.equal(/<object\b/i.test(stripped), false, "stripExecutablePrintScripts: <object> leaked");
		assert.equal(/<embed\b/i.test(stripped), false, "stripExecutablePrintScripts: <embed> leaked");
		assert.equal(/<base\b/i.test(stripped), false, "stripExecutablePrintScripts: <base> leaked");
		assert.equal(/<animate\b|<set\b|<animateTransform\b|<animateMotion\b/i.test(stripped), false, "stripExecutablePrintScripts: SVG animation tag leaked");
		assert.equal(/http-equiv\s*=\s*["']?refresh/i.test(stripped), false, "stripExecutablePrintScripts: meta refresh leaked");
		assert.equal(/@import\b|expression\s*\(/i.test(stripped), false, "stripExecutablePrintScripts: dangerous CSS leaked");
		assert.equal(/\bonerror\s*=/i.test(stripped), false, "stripExecutablePrintScripts: onerror leaked");
		assert.equal(/\bsrcdoc\s*=/i.test(stripped), false, "stripExecutablePrintScripts: srcdoc leaked");
		assert.equal(/javascript|vbscript|data:text\/html/i.test(stripped), false, "stripExecutablePrintScripts: dangerous URI leaked");
		assert.ok(stripped.includes("<div>Договор №42</div>"), "safe div must stay");
		assert.ok(stripped.includes('src="data:image/png;base64,AA=="'), "safe PNG data URL must stay");
		assert.ok(stripped.includes('href="https://dente.local/doc"'), "safe https href must stay");

		// 1. Verify DOMParser path never writes raw layer.innerHTML and strips dangerous nodes/attrs/CSS
		const prevDomParser = Object.getOwnPropertyDescriptor(globalThis, "DOMParser");
		const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
		const removedTags: string[] = [];
		const removedAttrs: string[] = [];
		const updatedAttrs: Array<[string, string]> = [];
		const styleNode = {
			tagName: "STYLE",
			textContent: '@import url("https://evil.example/x.css"); .doc { color: #111; position: fixed; background: url(javascript:alert(1)); }',
			cloneNode: () => styleNode,
		};
		const bodyTextNode = { tagName: "DIV", textContent: "Договор №42", cloneNode: () => bodyTextNode };
		const badTag = { tagName: "ANIMATE", remove: () => removedTags.push("ANIMATE") };
		const badAttrEl = {
			attributes: [
				{ name: "ONCLICK", value: "alert(1)" },
				{ name: "srcdoc", value: "<script>" },
				{ name: "href", value: "&#106;avascript:alert(1)" },
				{ name: "xlink:href", value: "data:text/html,<script>" },
				{ name: "values", value: "ok;javascript:alert(3)" },
				{ name: "style", value: "position: fixed; width: expression(alert(1)); color: #111;" },
				{ name: "data-safe", value: "ok" },
			],
			removeAttribute: (name: string) => removedAttrs.push(name),
			setAttribute: (name: string, val: string) => updatedAttrs.push([name, val]),
		};
		let passedToDomParser = "";
		Object.defineProperty(globalThis, "DOMParser", {
			configurable: true,
			writable: true,
			value: class FakeDOMParser {
				parseFromString(input: string) {
					passedToDomParser = input;
					return {
						head: { querySelectorAll: () => [styleNode] },
						body: { childNodes: [bodyTextNode] },
						querySelectorAll: (selector: string) => {
							if (selector === "*") return [badAttrEl];
							if (selector === "style") return [styleNode];
							return [badTag];
						},
					};
				}
			},
		});
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			writable: true,
			value: { importNode: (node: unknown) => node },
		});
		try {
			let innerHtmlTouched = false;
			let replacedNodes: unknown[] = [];
			const fakeLayer = {
				textContent: "",
				set innerHTML(_v: string) {
					innerHtmlTouched = true;
				},
				replaceChildren: (...nodes: Node[]) => {
					replacedNodes = nodes;
				},
				appendChild: (node: Node) => {
					replacedNodes.push(node);
					return node;
				},
			};
			sanitizeAndAppendA4PrintHtml(fakeLayer, rawPayload);
			assert.equal(innerHtmlTouched, false, "DOMParser path must not assign innerHTML");
			assert.equal(/<script\b|<animate\b/i.test(passedToDomParser), false, "HTML must be pre-stripped before DOMParser");
			assert.deepEqual(removedTags, ["ANIMATE"]);
			assert.deepEqual(removedAttrs, ["ONCLICK", "srcdoc", "href", "xlink:href", "values"]);
			assert.equal(styleNode.textContent.includes("@import"), false, "head <style> must drop @import");
			assert.equal(styleNode.textContent.includes("position: fixed"), false, "head <style> must neutralize position: fixed");
			assert.equal(styleNode.textContent.includes("javascript:"), false, "head <style> must drop url(javascript:)");
			assert.equal(updatedAttrs.length, 1, "inline dangerous style must be rewritten");
			assert.equal(updatedAttrs[0]?.[1].includes("position: fixed"), false);
			assert.equal(updatedAttrs[0]?.[1].includes("expression("), false);
			assert.equal(replacedNodes.length, 2, "must preserve sanitized style from head + body node");
		} finally {
			if (prevDomParser) Object.defineProperty(globalThis, "DOMParser", prevDomParser);
			else Reflect.deleteProperty(globalThis, "DOMParser");
			if (prevDocument) Object.defineProperty(globalThis, "document", prevDocument);
			else Reflect.deleteProperty(globalThis, "document");
		}

		// 2. Fail closed without DOMParser: printA4Document must NOT fall back to innerHTML
		const prevWin = Object.getOwnPropertyDescriptor(globalThis, "window");
		let innerHtmlAssigned = false;
		Object.defineProperty(globalThis, "DOMParser", { configurable: true, writable: true, value: undefined });
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: { focus() {}, print() {}, open: () => null },
		});
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			writable: true,
			value: {
				getElementById: () => null,
				createElement: () => ({
					id: "",
					className: "",
					tagName: "DIV",
					style: {},
					set innerHTML(_val: string) {
						innerHtmlAssigned = true;
					},
					remove() {},
				}),
				body: { appendChild() {}, removeChild() {}, contains: () => false },
			},
		});
		try {
			const res = await printA4Document(rawPayload, { silent: false, cleanupDelayMs: 0 });
			assert.equal(res.success, false, "must fail closed when DOMParser is unavailable");
			assert.match(res.error ?? "", /DOMParser/);
			assert.equal(innerHtmlAssigned, false, "must NEVER assign layer.innerHTML even as fallback");
		} finally {
			if (prevWin) Object.defineProperty(globalThis, "window", prevWin);
			else Reflect.deleteProperty(globalThis, "window");
			if (prevDomParser) Object.defineProperty(globalThis, "DOMParser", prevDomParser);
			else Reflect.deleteProperty(globalThis, "DOMParser");
			if (prevDocument) Object.defineProperty(globalThis, "document", prevDocument);
			else Reflect.deleteProperty(globalThis, "document");
		}
	});

	it("ROT-062 regression: zero deductions never print minus-zero and DentalFormulaRowTable renders Russian codes/labels", () => {
		const zeroShiftHtml = generateShiftClosingActHtml({
			actNumber: "АКТ-0",
			dateRu: "26.12.2026",
			clinic,
			reconciliation: {
				shiftNumber: 1,
				openedAtIso: "2026-12-26T09:00:00.000Z",
				closedAtIso: "2026-12-26T20:00:00.000Z",
				cashierFullName: "Кассир Тестов",
				status: "balanced",
				receiptsCount: 1,
				returnsCount: 0,
				initialChangeFundRub: 1000,
				calculatedCashInDrawerRub: 2000,
				countedCashInDrawerRub: 2000,
				differenceRub: 0,
				encashmentAmountRub: 1000,
				retainedNextShiftChangeFundRub: 1000,
				isExplanationRequired: false,
				discrepancyReasonLabel: "",
				cashierExplanation: "",
				tenders: {
					cashIncomeRub: 1000,
					cardIncomeRub: 0,
					sbpIncomeRub: 0,
					advanceOffsetIncomeRub: 0,
					totalReturnsRub: 0,
					netRevenueRub: 1000,
				},
			},
		});
		assert.equal(zeroShiftHtml.includes("−0,00\u00a0₽"), false, "shiftClosingActTemplate must not print −0,00 ₽");
		assert.equal(zeroShiftHtml.includes("-0,00\u00a0₽"), false, "shiftClosingActTemplate must not print -0,00 ₽");
		assert.ok(zeroShiftHtml.includes(">0,00\u00a0₽<"), "shiftClosingActTemplate must print 0,00 ₽");

		const zeroPayroll: DoctorPayrollResult = {
			doctorId: "d-1",
			doctorName: "Врач Тестов",
			specialtyTitleRu: "Терапевт",
			periodLabelRu: "Декабрь 2026",
			payoutModel: "percentage",
			taxRegime: "employee",
			baseCommissionPercent: 30,
			totalGrossRevenueKop: 0,
			totalLabDeductionsKop: 0,
			totalMaterialDeductionsKop: 0,
			totalRefundDeductionsKop: 0,
			totalRefundClawbackKop: 0,
			refundedServicesCount: 0,
			stornoItems: [],
			warrantyServicesCount: 0,
			totalNetBaseKop: 0,
			earnedBaseCommissionKop: 0,
			earnedRetailCommissionKop: 0,
			kpiBonusEarnedKop: 0,
			kpiBonusPercent: 0,
			kpiTierBadgeRu: "—",
			manualAdjustmentKop: 0,
			grossPayoutBeforeTaxKop: 0,
			ndflTaxKop: 0,
			ndfl13TaxKop: 0,
			isProgressiveTaxApplied: false,
			netPayoutToDoctorKop: 0,
			minimumGuaranteeApplied: false,
			serviceCount: 0,
		};

		const zeroPayslipHtml = generateDoctorPayslipHtml(zeroPayroll, "Клиника Тест");
		assert.equal(zeroPayslipHtml.includes("-0,00 ₽"), false, "doctorPayslipHtmlExporter must not print -0,00 ₽");
		assert.equal(zeroPayslipHtml.includes("−0,00 ₽"), false, "doctorPayslipHtmlExporter must not print −0,00 ₽");

		const zeroPayslipMsg = generateDoctorPayslipMessengerText(zeroPayroll, "Клиника Тест");
		assert.equal(zeroPayslipMsg.includes("-0,00 ₽"), false, "doctorPayslipMessengerExporter must not print -0,00 ₽");
		assert.ok(zeroPayslipMsg.includes("Удержан НДФЛ: 0,00 ₽"), "messenger payslip must print 0,00 ₽ without minus");

		const formulaMarkup = renderToStaticMarkup(
			React.createElement(DentalFormulaRowTable, {
				defaultState: "Norm",
				formulaMap: {
					16: { state: "caries" },
					26: { state: "pulpitis" },
					36: { state: "periodontitis" },
					46: { state: "missing" },
					11: { state: "filled" },
					21: { state: "crown" },
					31: { state: "defective_restoration" },
				},
			}),
		);
		assert.equal(/\b(?:Norm|caries|pulpitis|periodontitis|missing|filled|crown|defective_restoration)\b/i.test(formulaMarkup), false, `Raw English enum leaked into DentalFormulaRowTable: ${formulaMarkup}`);
		assert.ok(formulaMarkup.includes(">C<"), "caries must render C");
		assert.ok(formulaMarkup.includes(">P<"), "pulpitis must render P");
		assert.ok(formulaMarkup.includes(">Pt<"), "periodontitis must render Pt");
		assert.ok(formulaMarkup.includes(">O<"), "missing must render O");
		assert.ok(formulaMarkup.includes(">П<"), "filled must render П");
		assert.ok(formulaMarkup.includes(">К<"), "crown must render К");
		assert.ok(formulaMarkup.includes("дефект пломбы"), "other English enums must map via getToothStateLabelRu");
	});
});
