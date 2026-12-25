/**
 * htmlPrintXssBatch1.test.ts — Real execution XSS regression suite for Wave 08Y-5 Batch 1.
 * Calls every repaired HTML template generator with malicious payloads:
 *   - <img src=x onerror=alert(1)>
 *   - " onclick="x
 *   - javascript:alert(1)
 * Asserts escaped output, zero executable tags/attributes/inline <script>,
 * zero javascript: href/src, and zero double-escaping (&amp;amp;/&amp;lt;/&amp;quot;).
 */

import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { processClinicalMaterialWriteoff } from "@dental/shared";
const {
	generateEncashmentStatementHtml,
} = await import("../../billing/shiftPrintModules/encashmentStatementTemplate.js");
const {
	generateKo1Html,
	generatePaymentReceiptHtml,
} = await import("../../billing/shiftPrintModules/medicalPaymentReceiptTemplate.js");
const {
	generateKo2Html,
	generateSettlementReconciliationHtml,
} = await import("../../billing/shiftPrintModules/settlementReconciliationTemplate.js");
const {
	generateShiftClosingActHtml,
} = await import("../../billing/shiftPrintModules/shiftClosingActTemplate.js");
const {
	generateClinicalPackageHtml,
} = await import("../../documents/clinicalPackage/generateHtml.js");
const {
	generatePrimaryIntakePackageHtml,
} = await import("../../documents/primaryIntakePackage/generateHtml.js");
const {
	buildFamilyLedgerStatementHtml,
	buildSbpQrReceiptHtml,
	buildTaxCertificatesHtml,
} = await import("../../finance/familyBillingPrint.js");
const {
	generateCompletedActAndWarrantyHtml,
} = await import("../../finance/invoiceEngineModules/invoiceHtmlTemplates.js");
const {
	buildConsumablesWriteoffActHtml,
} = await import("../../inventory/writeoff/useConsumablesBatchWriteoff.js");
const {
	generateDentalLabOrderA4PrintBlank,
} = await import("../../lab/dentalLabWorkflowExport.js");
const {
	buildParentMemoHtml,
} = await import("../../pediatric/parentMemo/parentMemoPrint.js");
const {
	generateConsentPrintHtml,
} = await import("../../portal/patientCabinet/documents/documentsConsentPrint.js");
const {
	generateDocumentSnapshotHtml,
} = await import("../../portal/patientCabinet/documents/documentsSnapshotPrint.js");
const {
	generateFnsReceiptCheckUrl,
	generatePaymentInvoiceHtml,
} = await import("../../portal/patientCabinet/patientInvoiceDocuments.js");
const {
	generateTreatmentPlanEstimateHtml,
} = await import("../../portal/patientCabinet/patientTreatmentPlanDocuments.js");
const { DEMO_PATIENT_CABINET } = await import("../../portal/patientCabinet/patientCabinetPresets.js");
const {
	generateRadiologyReferralHtml,
} = await import("../../radiology/radiologyReferralPrintTemplate.js");
const {
	CBCT_DIAGNOSTIC_GOALS,
	CBCT_REFERRAL_PARTNERS,
	CBCT_SCAN_FOV_PROTOCOLS,
} = await import("../../radiology/radiologyProtocols.js");
const {
	generateWarrantyCertificateHtml,
} = await import("../../warranty/warrantyCertificateHtml.js");
const {
	generateWarrantyRemediationActHtml,
} = await import("../../warranty/warrantyRemediationActHtml.js");
const {
	printDesktopDocumentSilent,
} = await import("../../../native/desktop/fiscalPrintingBridge.js");
const {
	dispatchEscPosReceiptPrint,
} = await import("../../../native/hardwareDispatcher.js");
const {
	generatePrintableBankSlipDocumentHtml,
	generatePrintableReceiptDocumentHtml,
} = await import("../../../services/hardware/printerModules/escPosReceiptBuilder.js");
const { DEFAULT_PRINTER_CONFIG } = await import("../../../services/hardware/printerModules/types.js");
const { calculateWarrantyTerms } = await import("../../warranty/warrantyCalculation.js");
const { createDentalLabOrder } = await import("../../lab/dentalLabWorkflowEngine.js");
const { buildStudioWarrantyPassportHtml } = await import(
	"../../treatment-plans/studioTabs/StudioWarrantyPassportTab.js"
);

const TAG_XSS = "<img src=x onerror=alert(1)>";
const ATTR_XSS = '" onclick="x';
const JS_URL_XSS = "javascript:alert(1)";
const PAYLOAD = `${TAG_XSS} ${ATTR_XSS} ${JS_URL_XSS}`;

function assertSafePrintableHtml(name: string, html: string, opts?: { expectEscapedPayload?: boolean; checkJsText?: boolean }): void {
	const expectEscaped = opts?.expectEscapedPayload ?? true;
	assert.equal(html.includes("<img src=x"), false, `${name}: raw <img> tag leaked`);
	assert.equal(html.includes('onerror=alert(1)>'), false, `${name}: raw onerror leaked`);
	assert.equal(html.includes('" onclick="x'), false, `${name}: raw quote attribute break leaked`);
	assert.equal(/<script\b/i.test(html), false, `${name}: inline <script> tag must not appear`);
	assert.equal(/\bonclick\s*=\s*["']/i.test(html), false, `${name}: onclick handler attribute leaked`);
	assert.equal(/\bonerror\s*=\s*["']?/i.test(html) && !html.includes("onerror=alert(1)&gt;"), false, `${name}: raw onerror attribute leaked`);
	assert.equal(/href\s*=\s*["']?\s*javascript:/i.test(html), false, `${name}: javascript: href leaked`);
	assert.equal(/src\s*=\s*["']?\s*javascript:/i.test(html), false, `${name}: javascript: src leaked`);
	assert.equal(/<title>[^<]*<img/i.test(html), false, `${name}: raw tag in <title>`);
	assert.equal(html.includes("&amp;lt;"), false, `${name}: double-escaped &amp;lt; detected`);
	assert.equal(html.includes("&amp;quot;"), false, `${name}: double-escaped &amp;quot; detected`);
	assert.equal(html.includes("&amp;amp;"), false, `${name}: double-escaped &amp;amp; detected`);

	if (expectEscaped) {
		assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"), `${name}: escaped tag missing`);
		assert.ok(html.includes("&quot; onclick=&quot;x"), `${name}: escaped quote missing`);
	}
	if (opts?.checkJsText ?? true) {
		assert.ok(html.includes("javascript:alert(1)"), `${name}: expected escaped literal text`);
	}
}

describe("08Y-5 Batch 1 — HTML print templates XSS immunity", () => {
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

	it("1. Billing shift print templates (4 files, 6 exports)", () => {
		const encashment = generateEncashmentStatementHtml({
			statementNumber: `ИНК-${PAYLOAD}`,
			shiftNumber: 7,
			dateRu: `25.12.2026 ${PAYLOAD}`,
			destination: "clinic_safe",
			destinationLabel: `Сейф ${PAYLOAD}`,
			bagNumber: `BAG-${PAYLOAD}`,
			sealNumber: `SEAL-${PAYLOAD}`,
			encashmentAmountRub: 15000,
			encashmentAmountWordsRu: `Пятнадцать тысяч ${PAYLOAD}`,
			denominations: {
				b5000: 3, b2000: 0, b1000: 0, b500: 0, b200: 0, b100: 0, b50: 0,
				c10: 0, c5: 0, c2: 0, c1: 0,
			},
			cashierFullName: `Кассир ${PAYLOAD}`,
			clinic,
		});
		assertSafePrintableHtml("encashmentStatementTemplate", encashment);

		const receipt = generatePaymentReceiptHtml({
			docNumber: `КВ-${PAYLOAD}`,
			dateRu: `25.12.2026 ${PAYLOAD}`,
			clinic,
			patientFullName: `Пациент ${PAYLOAD}`,
			cashierFullName: `Кассир ${PAYLOAD}`,
			basisRu: `Оплата ${PAYLOAD}`,
			amountRub: 5000,
			amountWordsRu: `Пять тысяч ${PAYLOAD}`,
			paymentMethodTitle: `СБП ${PAYLOAD}`,
		});
		assertSafePrintableHtml("medicalPaymentReceiptTemplate", receipt);

		const ko1 = generateKo1Html({
			docNumber: `ПКО-${PAYLOAD}`,
			dateRu: "25.12.2026",
			clinic,
			receivedFrom: `Вноситель ${PAYLOAD}`,
			cashierFullName: `Кассир ${PAYLOAD}`,
			basisRu: `Внесение ${PAYLOAD}`,
			amountRub: 5000,
			amountWordsRu: "Пять тысяч рублей 00 копеек",
			dtAccount: "50",
			ktAccount: "62",
		});
		assertSafePrintableHtml("generateKo1Html", ko1);

		const recon = generateSettlementReconciliationHtml({
			actNumber: `АС-${PAYLOAD}`,
			dateRu: "25.12.2026",
			periodLabel: `Декабрь ${PAYLOAD}`,
			patientFullName: `Пациент ${PAYLOAD}`,
			cashierFullName: `Кассир ${PAYLOAD}`,
			openingBalanceRub: 0,
			totalAccruedRub: 1000,
			totalPaidRub: 1000,
			closingBalanceRub: 0,
			clinic,
			items: [{
				dateRu: `25.12.2026 ${PAYLOAD}`,
				description: `Услуга ${PAYLOAD}`,
				accruedRub: 1000,
				paidRub: 1000,
				balanceRub: 0,
			}],
		});
		assertSafePrintableHtml("settlementReconciliationTemplate", recon);

		const ko2 = generateKo2Html({
			docNumber: `РКО-${PAYLOAD}`,
			dateRu: "25.12.2026",
			clinic,
			issuedTo: `Получатель ${PAYLOAD}`,
			basisRu: `Возврат ${PAYLOAD}`,
			cashierFullName: `Кассир ${PAYLOAD}`,
			amountRub: 1500,
			amountWordsRu: `Тысяча пятьсот ${PAYLOAD}`,
			dtAccount: "62",
			ktAccount: "50",
		});
		assertSafePrintableHtml("generateKo2Html", ko2);

		const closingAct = generateShiftClosingActHtml({
			actNumber: `АКТ-${PAYLOAD}`,
			dateRu: "25.12.2026",
			clinic,
			reconciliation: {
				shiftNumber: 12,
				openedAtIso: "2026-12-25T09:00:00.000Z",
				closedAtIso: "2026-12-25T21:00:00.000Z",
				cashierFullName: `Кассир ${PAYLOAD}`,
				status: "shortage",
				receiptsCount: 3,
				returnsCount: 0,
				initialChangeFundRub: 5000,
				calculatedCashInDrawerRub: 8000,
				countedCashInDrawerRub: 7900,
				differenceRub: -100,
				encashmentAmountRub: 2000,
				retainedNextShiftChangeFundRub: 5900,
				isExplanationRequired: true,
				discrepancyReasonLabel: `Причина ${PAYLOAD}`,
				cashierExplanation: `Пояснение ${PAYLOAD}`,
				tenders: {
					cashIncomeRub: 3000,
					cardIncomeRub: 0,
					sbpIncomeRub: 0,
					advanceOffsetIncomeRub: 0,
					totalReturnsRub: 0,
					netRevenueRub: 3000,
				},
			},
		});
		assertSafePrintableHtml("shiftClosingActTemplate", closingAct);
	});

	it("2. Clinical & primary intake packages (zero double-escape)", () => {
		const clinicalHtml = generateClinicalPackageHtml({
			patient: { fullName: `Пациент ${PAYLOAD}`, phone: PAYLOAD, address: PAYLOAD, passport: PAYLOAD },
			clinic: { legalName: `Клиника ${PAYLOAD}`, address: PAYLOAD, inn: PAYLOAD, ogrn: PAYLOAD, licenseNumber: PAYLOAD, phone: PAYLOAD },
			doctorFullName: `Врач ${PAYLOAD}`,
			treatmentDetails: { toothNumbers: PAYLOAD, diagnosisIcd10: PAYLOAD, anestheticName: PAYLOAD, treatmentType: PAYLOAD },
		});
		assertSafePrintableHtml("clinicalPackage/generateHtml", clinicalHtml);

		const intakeHtml = generatePrimaryIntakePackageHtml({
			patient: { fullName: `Пациент ${PAYLOAD}`, cardNumber: PAYLOAD, phone: PAYLOAD, address: PAYLOAD, snils: PAYLOAD, passport: PAYLOAD },
			clinic: { legalName: `Клиника ${PAYLOAD}`, address: PAYLOAD, city: PAYLOAD, website: PAYLOAD, inn: PAYLOAD, ogrn: PAYLOAD, licenseNumber: PAYLOAD, phone: PAYLOAD, directorFullName: PAYLOAD, directorTitle: PAYLOAD },
			doctorFullName: `Врач ${PAYLOAD}`,
			questionnaireAnswers: { allergies: PAYLOAD, complaint: PAYLOAD },
		});
		assertSafePrintableHtml("primaryIntakePackage/generateHtml", intakeHtml);
	});

	it("3. Family billing, invoice act, consumables writeoff, lab export, parent memo", () => {
		const sbpHtml = buildSbpQrReceiptHtml({
			sbp: {
				nspkUrl: `https://qr.nspk.ru/test?p=${PAYLOAD}`,
				sumFormattedRu: `5 000 ₽ ${PAYLOAD}`,
			} as Parameters<typeof buildSbpQrReceiptHtml>[0]["sbp"],
			clinicName: `Клиника ${PAYLOAD}`,
			payerFullName: `Плательщик ${PAYLOAD}`,
			familyGroupName: `Семья ${PAYLOAD}`,
		});
		assertSafePrintableHtml("buildSbpQrReceiptHtml", sbpHtml);

		const taxHtml = buildTaxCertificatesHtml({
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
		});
		assertSafePrintableHtml("buildTaxCertificatesHtml", taxHtml);

		const ledgerHtml = buildFamilyLedgerStatementHtml({
			clinicName: `Клиника ${PAYLOAD}`,
			familyGroupName: `Семья ${PAYLOAD}`,
			headFullName: `Глава ${PAYLOAD}`,
			currentBalanceRub: 2500,
			entries: [{
				id: "e1",
				createdAt: "2026-12-25T10:00:00.000Z",
				entryType: "deposit",
				amountRub: 2500,
				payerFullName: `Плательщик ${PAYLOAD}`,
				targetPatientFullName: `Пациент ${PAYLOAD}`,
				notes: `Заметка ${PAYLOAD}`,
			}],
		});
		assertSafePrintableHtml("buildFamilyLedgerStatementHtml", ledgerHtml);

		const invoiceAct = generateCompletedActAndWarrantyHtml({
			actNumber: `АКТ-${PAYLOAD}`,
			contractNumber: `ДОГ-${PAYLOAD}`,
			clinic: { name: `Клиника ${PAYLOAD}`, legalName: `ООО ${PAYLOAD}`, inn: `7701${PAYLOAD}`, kpp: `7701${PAYLOAD}`, ogrn: `10277${PAYLOAD}`, address: PAYLOAD, phone: PAYLOAD, licenseNumber: PAYLOAD, licenseDate: PAYLOAD },
			patient: { id: PAYLOAD, fullName: `Пациент ${PAYLOAD}`, medicalCardNumber: PAYLOAD, passportData: PAYLOAD, phone: PAYLOAD },
			doctor: { fullName: `Врач ${PAYLOAD}`, specialty: PAYLOAD },
			items: [{ id: "1", name: `Услуга ${PAYLOAD}`, code804n: PAYLOAD, toothNumber: "16", quantity: 1, priceRub: 3000 }],
		});
		assertSafePrintableHtml("invoiceHtmlTemplates", invoiceAct);

		const writeoffData = {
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
		};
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
		const writeoffHtml = buildConsumablesWriteoffActHtml(writeoffData, twoLevel);
		assertSafePrintableHtml("buildConsumablesWriteoffActHtml", writeoffHtml);

		const labOrder = createDentalLabOrder({
			orderNumber: `ЗТЛ-${PAYLOAD}`,
			patientName: `Пациент ${PAYLOAD}`,
			patientChartNumber: PAYLOAD,
			doctorName: `Врач ${PAYLOAD}`,
			doctorPhone: PAYLOAD,
			clinicName: `Клиника ${PAYLOAD}`,
			labName: `Лаборатория ${PAYLOAD}`,
			workTypeId: "crown_emax",
			selectedTeeth: [16],
			clinicalNotes: `Заметка ${PAYLOAD}`,
			isWarrantyRework: true,
			reworkReason: `Причина ${PAYLOAD}`,
			originalOrderNumber: `ORIG-${PAYLOAD}`,
		});
		const labHtml = generateDentalLabOrderA4PrintBlank(labOrder);
		assertSafePrintableHtml("dentalLabWorkflowExport", labHtml);

		const memoHtml = buildParentMemoHtml({
			patientName: `Ребёнок ${PAYLOAD}`,
			memoText: `Инструкция ${PAYLOAD}`,
			clinicName: `Клиника ${PAYLOAD}`,
			doctorName: `Врач ${PAYLOAD}`,
			clinicPhone: PAYLOAD,
		});
		assertSafePrintableHtml("parentMemoPrint", memoHtml);
	});

	it("4. Portal documents & FNS URL javascript: scheme rejection", () => {
		const baseData = DEMO_PATIENT_CABINET;
		const xssData = {
			...baseData,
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
		const consentHtml = generateConsentPrintHtml({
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
		}, xssData);
		assertSafePrintableHtml("documentsConsentPrint", consentHtml);

		const snapshotHtml = generateDocumentSnapshotHtml({
			id: "d1",
			kind: "completed_works_act",
			title: `Акт ${PAYLOAD}`,
			documentNumber: `DOC-${PAYLOAD}`,
			status: "issued",
			dateIso: "2026-12-25",
			sha256: `sha-${PAYLOAD}`,
		}, xssData);
		assertSafePrintableHtml("documentsSnapshotPrint", snapshotHtml);

		const inv = {
			...baseData.invoices[0]!,
			invoiceNumber: `СЧ-${PAYLOAD}`,
			titleRu: `Счёт ${PAYLOAD}`,
			fiscalReceiptUrl: JS_URL_XSS,
			items: [{
				id: "it1",
				code: `A16.${PAYLOAD}`,
				titleRu: `Пломба ${PAYLOAD}`,
				toothFdi: `16${PAYLOAD}`,
				quantity: 1,
				priceRub: 3000,
				totalRub: 3000,
			}],
		};
		const safeFnsUrl = generateFnsReceiptCheckUrl(inv);
		assert.ok(safeFnsUrl.startsWith("https://check.nalog.ru/rec/"), `Must reject javascript: URL, got ${safeFnsUrl}`);
		assertSafePrintableHtml("patientInvoiceDocuments", generatePaymentInvoiceHtml(inv, xssData));

		const plan = {
			...baseData.treatmentPlans[0]!,
			planNumber: `ПЛ-${PAYLOAD}`,
			titleRu: `План ${PAYLOAD}`,
			curatingDoctor: `Врач ${PAYLOAD}`,
			approvedByPatient: true,
			approvalAudit: {
				verificationMethod: "sms_otp" as const,
				phone: PAYLOAD,
				smsOtpCode: "654321",
				integrityHash: `plan-hash-${PAYLOAD}`,
				timestamp: Date.now(),
				signedAtIso: "2026-12-25T10:00:00.000Z",
				legalBasis: "63-ФЗ ПЭП",
			},
			stages: [{
				...baseData.treatmentPlans[0]!.stages[0]!,
				titleRu: `Этап ${PAYLOAD}`,
				categoryRu: `Категория ${PAYLOAD}`,
				targetDateRu: `Срок ${PAYLOAD}`,
				procedures: [`Процедура ${PAYLOAD}`],
			}],
		};
		assertSafePrintableHtml("patientTreatmentPlanDocuments", generateTreatmentPlanEstimateHtml(plan, xssData));
	});

	it("5. Radiology (.tsx), StudioWarrantyPassportTab (.tsx), Warranty HTML & Bridges", async () => {
		const fov = CBCT_SCAN_FOV_PROTOCOLS[0]!;
		const goal = CBCT_DIAGNOSTIC_GOALS[0]!;
		const partner = CBCT_REFERRAL_PARTNERS[0]!;
		const radHtml = generateRadiologyReferralHtml({
			clinic: `Клиника ${PAYLOAD}`,
			license: PAYLOAD,
			address: PAYLOAD,
			phone: PAYLOAD,
			referralNumber: `REF-${PAYLOAD}`,
			partner: { ...partner, nameRu: `Центр ${PAYLOAD}` },
			barcodeSvg: `<svg><script>alert(1)</script><rect width="10" height="10" onclick="alert(1)"/></svg>`,
			qrCodeSvg: `<svg><foreignObject><div>evil</div></foreignObject><path d="M0 0h1"/></svg>`,
			patientFullName: `Пациент ${PAYLOAD}`,
			patientBirth: PAYLOAD,
			patientCard: PAYLOAD,
			patientPhoneStr: PAYLOAD,
			docName: `Врач ${PAYLOAD}`,
			docSpec: PAYLOAD,
			diagnosisIcd10: `K02.1 ${PAYLOAD}`,
			goal,
			fov,
			clinicalNotes: `Заметка ${PAYLOAD}`,
			selectedTeeth: ["16"],
			targetTeethDisplay: `16 ${PAYLOAD}`,
			isPregnancyExcluded: true,
			hasMetallicArtifacts: false,
			isTmjOpenClosedProtocol: false,
		});
		assertSafePrintableHtml("radiologyReferralPrintTemplate", radHtml);
		assert.equal(radHtml.includes("foreignObject"), false, "SVG foreignObject must be stripped");

		const studioHtml = buildStudioWarrantyPassportHtml({
			effectiveClinicName: `Клиника ${PAYLOAD}`,
			sanitizedTitle: `Премиум ${PAYLOAD}`,
			warrantyYears: 10,
			serviceLifeYears: 25,
			patientName: `Пациент ${PAYLOAD}`,
			doctorFullName: `Врач ${PAYLOAD}`,
			certificateNumber: `WAR-${PAYLOAD}`,
			integritySha256: `sha-${PAYLOAD}`,
			materialStandards: [{ name: `Материал ${PAYLOAD}`, cert: PAYLOAD, warranty: PAYLOAD }],
		});
		assertSafePrintableHtml("StudioWarrantyPassportTab", studioHtml);

		const calc = calculateWarrantyTerms({
			category: "composite_restoration",
			riskFactors: {
				hygieneScore: 1, bruxism: false, nightGuardPrescribed: false, nightGuardUsed: false,
				smoking: "none", diabetes: "none", malocclusion: false, periodontitis: "none",
			},
			issueDate: "2026-12-25",
		});
		const certHtml = generateWarrantyCertificateHtml({
			certificateId: `WAR-${PAYLOAD}`,
			issueDate: "2026-12-25",
			patient: { fullName: `Пациент ${PAYLOAD}`, cardNumber: PAYLOAD },
			doctor: { fullName: `Врач ${PAYLOAD}`, specialty: PAYLOAD },
			clinic: { name: `Клиника ${PAYLOAD}`, legalName: `ООО ${PAYLOAD}`, licenseNumber: PAYLOAD, address: PAYLOAD, phone: PAYLOAD },
			items: [{
				id: "w1", toothNumber: `16${PAYLOAD}`, category: "composite_restoration",
				clinicalWorkTitle: `Пломба ${PAYLOAD}`, materialName: `Filtek ${PAYLOAD}`,
				manufacturer: `3M ${PAYLOAD}`, country: `США ${PAYLOAD}`, lotNumber: PAYLOAD,
				baseWarrantyMonths: 12, baseServiceLifeMonths: 36,
			}],
			calculation: calc,
			verificationUrl: JS_URL_XSS,
			qrCodeSvg: `<svg><script>alert(1)</script><rect width="1" height="1"/></svg>`,
			integrityHash: `hash-${PAYLOAD}`,
			signedByDoctor: true,
			signedByChief: true,
			attachedToMedicalRecord: true,
			attachedToForm043u: true,
			remediations: [{
				orderNumber: `ГП-${PAYLOAD}`,
				certificateId: `WAR-${PAYLOAD}`,
				performedAtIso: "2026-12-25T10:00:00.000Z",
				toothNumber: "16",
				defectType: "filling_loss",
				defectTitle: `Дефект ${PAYLOAD}`,
				clinicalFinding: `Находка ${PAYLOAD}`,
				remediationAction: `Устранение ${PAYLOAD}`,
				materialsDeducted: [{ id: "m1", name: `Материал ${PAYLOAD}`, quantity: 1, unit: `шт ${PAYLOAD}` }],
				clinicName: `Клиника ${PAYLOAD}`,
				doctorName: `Врач ${PAYLOAD}`,
				patientFullName: `Пациент ${PAYLOAD}`,
				costToPatientRub: 0,
				discountPercent: 100,
				isFreeWarrantyService: true,
				requiresMasterPassword: false,
				warehouseDeductOnExecution: true,
			}],
		});
		assertSafePrintableHtml("warrantyCertificateHtml", certHtml);

		const actHtml = generateWarrantyRemediationActHtml({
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
		});
		assertSafePrintableHtml("warrantyRemediationActHtml", actHtml);

		const escReceiptHtml = generatePrintableReceiptDocumentHtml({
			operationType: "income",
			clinicName: `Клиника ${PAYLOAD}`,
			cashierInn: `7701${PAYLOAD}`,
			cashierFullName: `Кассир ${PAYLOAD}`,
			customerContact: PAYLOAD,
			items: [{ name: `Услуга ${PAYLOAD}`, medicalServiceCode804n: PAYLOAD, markingCode: PAYLOAD, priceRub: 1000, quantity: 1, amountRub: 1000 }],
			totalRub: 1000,
		}, DEFAULT_PRINTER_CONFIG);
		assertSafePrintableHtml("escPosReceiptBuilder.receipt", escReceiptHtml);

		const escSlipHtml = generatePrintableBankSlipDocumentHtml(
			`СЛИП ${PAYLOAD}`,
			DEFAULT_PRINTER_CONFIG,
			`Клиника ${PAYLOAD}`,
		);
		assertSafePrintableHtml("escPosReceiptBuilder.bankSlip", escSlipHtml);

		// Bridge iframe title/text XSS checks with lightweight mock DOM
		const capturedWrites: string[] = [];
		const origWindow = Reflect.get(globalThis, "window");
		const origDoc = Reflect.get(globalThis, "document");
		try {
			const makeFakeDoc = () => ({
				open() {},
				write(chunk: string) { capturedWrites.push(chunk); },
				close() {},
			});
			const fakeFrame = {
				id: "",
				tagName: "IFRAME",
				style: {},
				contentDocument: makeFakeDoc(),
				contentWindow: { document: makeFakeDoc(), focus() {}, print() {} },
			};
			const fakeDoc = {
				getElementById: () => null,
				createElement: () => fakeFrame,
				body: { appendChild() {}, removeChild() {}, contains: () => false },
			};
			Object.defineProperty(globalThis, "window", { value: { open: () => null }, configurable: true, writable: true });
			Object.defineProperty(globalThis, "document", { value: fakeDoc, configurable: true, writable: true });

			const origSetTimeout = globalThis.setTimeout;
			const pendingTimers: Array<ReturnType<typeof setTimeout>> = [];
			const captureSetTimeout: typeof setTimeout = Object.assign(
				(handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
					const handle = origSetTimeout(handler, timeout, ...args);
					if (typeof handle === "object" && handle !== null && "unref" in handle && typeof handle.unref === "function") {
						handle.unref();
					}
					pendingTimers.push(handle);
					return handle;
				},
				origSetTimeout,
			);
			globalThis.setTimeout = captureSetTimeout;
			try {
				await printDesktopDocumentSilent({ title: `Док ${PAYLOAD}`, htmlContent: "<p>OK</p>" });
				assertSafePrintableHtml("fiscalPrintingBridge", capturedWrites[0] ?? "");

				capturedWrites.length = 0;
				await dispatchEscPosReceiptPrint({ text: `Чек ${PAYLOAD}` });
				assertSafePrintableHtml("hardwareDispatcher", capturedWrites[0] ?? "");
			} finally {
				globalThis.setTimeout = origSetTimeout;
				for (const t of pendingTimers) clearTimeout(t);
			}
		} finally {
			if (origWindow === undefined) {
				Reflect.deleteProperty(globalThis, "window");
			} else {
				Object.defineProperty(globalThis, "window", { value: origWindow, configurable: true, writable: true });
			}
			if (origDoc === undefined) {
				Reflect.deleteProperty(globalThis, "document");
			} else {
				Object.defineProperty(globalThis, "document", { value: origDoc, configurable: true, writable: true });
			}
		}
	});
});
