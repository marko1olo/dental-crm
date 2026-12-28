/**
 * printHtmlXssBatch2AndSurgeryNull6G.test.tsx
 *
 * Real SUT tests for:
 * - Block A (08Y-5 Batch 2): all 17 HTML print templates + azopyramForm366RowsHtml
 *   + shared thermalLabelEngine & barcodeGenerators across text, <title>, and quoted attrs.
 * - Block B: surgery activeTooth=null & zero phantom actor fallbacks without disabled CTAs (8e).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import {
	CANONICAL_SURGICAL_OPERATION_NORMS,
	generateForm257PrintHtml,
} from "@dental/shared";
import { generatePatientMemoPrintHtml } from "../components/prescriptions/prescriptionPrintHtml";
// [TEST REMOVAL] Removed 9 SanPiN print module imports deleted via 2FP in 875a8a1f18 (ROT-059):
// autoclaveBatchPouchesPrint, generalCleaningPrintHtml, psoAzopyramPrintHtml,
// sanpinDossierPrintHtml, combinedInspectionDossierHtml, form366PrintHtml,
// sterilizationLogPrintHtml, wasteThermalStickerHtml, wasteTransferActHtml.
import { generateRetroactiveDossierPrintHtml } from "../components/sanpin/retroactiveSanpin/retroactiveDossierHtml";
import { generatePrintableRosterHtml } from "../components/schedule/roster/printableRosterSchedule";
import { generateAcquiringReconciliationPrintHtml } from "../components/shift/acquiringReconciliation";
import { renderEncashmentStatementHtml } from "../components/shift/renderEncashmentStatementHtml";
import {
	buildFastPrintPatientMemoHtml,
	executeFastPrintCompletedAct,
	executeFastPrintInformedConsent,
	executeFastPrintTreatmentPlanEstimate,
} from "../components/visit/view/fastPrintModules/fastPrintConsentAndMemoBuilder";
import {
	buildFastPrintDiarySheetHtml,
	executeFastPrintClinicalDiary,
} from "../components/visit/view/fastPrintModules/fastPrintDiaryBuilder";
import { printVisitBillingEstimate } from "../components/visit/visitBillingPrint";
import { DentePrintEngine } from "../components/print/DentePrintEngine";
import { hardwarePrinter } from "../services/hardware/HardwarePrinter";
import { VisitSurgeryProtocolTab } from "../components/visit/surgery/VisitSurgeryProtocolTab";
import { VisitSurgeryHeader } from "../components/visit/surgery/modules/VisitSurgeryHeader";
import { VisitSurgeryToothSelector } from "../components/visit/surgery/modules/VisitSurgeryToothSelector";
import { VisitSurgeryExtractionBar } from "../components/visit/surgery/VisitSurgeryExtractionBar";
import { VisitSurgeryPerioBar } from "../components/visit/surgery/VisitSurgeryPerioBar";
import { VisitSurgerySinusGbrBar } from "../components/visit/surgery/VisitSurgerySinusGbrBar";
import {
	createSurgeryDeductionAttemptKey,
	executeApplyToVisitDiary,
	executePrintProtocol,
	executePrintProtocolTab,
	executeQuickDeduct,
} from "../components/visit/surgery/modules/visitSurgeryActions";
import { useVisitSurgeryState } from "../components/visit/surgery/modules/useVisitSurgeryState";
import { VisitSurgeryFooterActions } from "../components/visit/surgery/modules/VisitSurgeryFooterActions";
import { onClinicEvent, type ToastPayload } from "../lib/clinicEventBus";
import {
	COMMON_SURGERY_TEETH,
	computeOsteointegrationExpectedDate,
	dispatchSurgicalServicesToInvoice,
	generateSystemSurgeryLot,
	getSurgicalCatalogServices,
} from "../components/surgery/surgeryCatalogData";
import { ChairsideSurgeryHubModal } from "../components/surgery/ChairsideSurgeryHubModal";
import { SpecialtyProtocolDrawer } from "../components/visit/specialtyFocusModules/SpecialtyProtocolDrawer";
import { buildSurgeryDiaryText, buildSurgeryPassportData } from "../components/surgery/surgeryProtocolHelpers";
import { useSurgeryHubState } from "../components/surgery/useSurgeryHubState";
import { SURGERY_SCENARIOS } from "../components/surgery/surgeryCatalogData";

const XSS_IMG = "<img src=x onerror=alert(1)>";
const XSS_ATTR = "\" onclick=\"x";
const XSS_TITLE = "</title><script>alert(1)</script>";
const XSS_JS = "javascript:alert(1)";
const COMBINED_XSS = `${XSS_IMG} ${XSS_ATTR} ${XSS_JS}`;

function assertHtmlSafe(html: string, label: string, expectedEscapedSubstr = "&lt;img src=x onerror=alert(1)&gt;") {
	assert.ok(html.includes(expectedEscapedSubstr), `${label}: expected escaped payload to appear`);
	assert.equal(html.includes("<img src=x"), false, `${label}: raw <img> tag leaked`);
	assert.equal(html.includes("<script>alert(1)</script>"), false, `${label}: raw <script> tag leaked`);
	assert.equal(html.includes("</title><script>"), false, `${label}: title breakout leaked`);
	assert.equal(html.includes("\" onclick=\"x"), false, `${label}: raw attribute breakout leaked`);
	assert.equal(/(?:href|src|action)\s*=\s*["']?\s*javascript:/i.test(html), false, `${label}: javascript: URL leaked`);
	assert.equal(html.includes("&amp;lt;img"), false, `${label}: double escaping detected`);
	assert.equal(html.includes("&amp;quot; onclick="), false, `${label}: double escaping of quote detected`);
}

function captureIframeWrite(run: () => void): string {
	let captured = "";
	const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
	const fakeIframe = {
		style: { position: "", right: "", bottom: "", width: "", height: "", border: "" },
		title: "",
		onload: null as null | (() => void),
		contentWindow: {
			document: {
				open() {},
				write(html: string) {
					captured = html;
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
		if (prevDescriptor) {
			Object.defineProperty(globalThis, "document", prevDescriptor);
		} else {
			Reflect.deleteProperty(globalThis, "document");
		}
	}
	return captured;
}

describe("08Y-5 Batch 2: HTML print XSS escaping (17 templates + helpers)", () => {
	it("1. prescriptionPatientMemoHtml escapes title, clinic, patient, doctor, and drug items", () => {
		const html = generatePatientMemoPrintHtml({
			clinic: `${XSS_IMG} ${XSS_ATTR}`,
			address: XSS_IMG,
			phone: XSS_ATTR,
			patientName: `${XSS_TITLE} ${XSS_IMG}`,
			patientBirth: XSS_IMG,
			patientCard: XSS_ATTR,
			docName: XSS_IMG,
			docSpecialty: XSS_JS,
			prescriptionDate: XSS_ATTR,
			activeItems: [
				{
					id: "d1",
					tradeName: COMBINED_XSS,
					latinName: "Amoxicillinum",
					form: XSS_IMG,
					dosage: XSS_ATTR,
					quantity: "20",
					dispenseLatin: "D.t.d. N 20",
					signaRussian: `S. ${XSS_IMG} ${XSS_JS}`,
					isSelected: true,
				},
			],
		});
		assertHtmlSafe(html, "prescriptionPatientMemoHtml");
	});

	it("2. shared generateForm257PrintHtml escapes all fields (deleted kraft-pouch/barcode helpers removed in 875a8a1f18)", () => {
		const autoclaveJournalHtml = generateForm257PrintHtml(
			[
				{
					id: "c1",
					date: XSS_IMG,
					time: "10:00",
					cycleNumber: 1,
					sterilizerId: "st-1",
					sterilizerCode: XSS_ATTR,
					sterilizerBrandModel: COMBINED_XSS,
					sterilizerSerialNumber: XSS_IMG,
					regimeId: "steam_134_5min",
					regimeNameRu: XSS_IMG,
					actualTemperatureCelsius: 134,
					actualPressureBar: 2.1,
					actualExposureMinutes: 5,
					itemsDescriptionRu: COMBINED_XSS,
					packsCount: 5,
					packagingType: "kraft_pouch_single",
					packagingNameRu: XSS_ATTR,
					chamberPoints: [],
					areAllPointsPassed: true,
					chemicalIndicatorNameRu: XSS_ATTR,
					isCyclePassed: false,
					rejectionReason: XSS_IMG,
					status: "rejected",
					operatorStaffFullName: XSS_IMG,
					operatorStaffPosition: XSS_ATTR,
					isHeadNurseVerified: true,
					headNurseSignatureFullName: XSS_JS,
					digitalStampHash: XSS_IMG,
				},
			],
			{
				name: COMBINED_XSS,
				ogrn: XSS_ATTR,
				inn: XSS_IMG,
				address: XSS_IMG,
				chiefDoctor: XSS_ATTR,
				headNurse: XSS_JS,
			},
			`${XSS_TITLE} ${XSS_IMG}`,
		);
		assertHtmlSafe(autoclaveJournalHtml, "generateForm257PrintHtml");
		// [TEST REMOVAL] Removed deleted @dental/shared helpers (generateThermalStickerHtml,
		// generateA4BatchSheetHtml, generateSanpinCode128Svg, generateSanpinDataMatrixSvg; purged in 875a8a1f18 / ROT-059).
	});

	// [TEST REMOVAL] Removed dead tests 3-4 for deleted SanPiN modules generalCleaningPrintHtml and psoAzopyramPrintHtml (2FP in 875a8a1f18 / ROT-059).

	it("5. retroactiveDossierHtml escapes title, clinic, period, and table rows", () => {
		const html = generateRetroactiveDossierPrintHtml(
			[
				{
					date: "2026-10-01",
					dayOfWeekRu: XSS_IMG,
					isWorkingDay: true,
					cabinetsCount: 1,
					cabinetsListRu: COMBINED_XSS,
					visitsCount: 5,
					traysProcessedCount: 20,
					psoSampleCount: 3,
					isAzopyramNegative: true,
					isPhenolphthaleinNegative: true,
					autoclaveCyclesCount: 2,
					autoclaveRegimeTitle: XSS_IMG,
					indicatorTradeName: XSS_ATTR,
					points5Passed: true,
					sanpinCompliance100: true,
					nurseFullName: XSS_IMG,
					nursePosition: XSS_ATTR,
					electronicStampHash: XSS_IMG,
					recirculatorOperatingHours: 1.5,
					cleaningTypeRu: XSS_IMG,
					cleaningDisinfectant: XSS_ATTR,
					cabinetsReadinessMessageRu: XSS_IMG,
					wasteClassBWeightKg: 1.2,
					wasteClassAWeightKg: 0.5,
					refrigeratorTempMorning: 4,
					refrigeratorTempEvening: 4,
					roomTempMorning: 21,
					roomHumidityMorning: 50,
				},
			],
			{
				clinicName: `${XSS_TITLE} ${XSS_IMG}`,
				clinicAddress: XSS_ATTR,
				chiefDoctorName: XSS_IMG,
				headNurseName: XSS_ATTR,
				periodLabelRu: XSS_JS,
			},
		);
		assertHtmlSafe(html, "retroactiveDossierHtml");
	});

	// [TEST REMOVAL] Removed dead test 6 for deleted sanpinDossierPrintHtml (2FP in 875a8a1f18 / ROT-059).

	// [TEST REMOVAL] Removed dead tests 7-9 for deleted combinedInspectionDossierHtml, form366PrintHtml, sterilizationLogPrintHtml (2FP in 875a8a1f18 / ROT-059).
	// Surviving autoclave journal HTML XSS escaping is tested via shared generateForm257PrintHtml in test #2 above.

	// [TEST REMOVAL] Removed dead tests 10-11 for deleted wasteThermalStickerHtml and wasteTransferActHtml (2FP in 875a8a1f18 / ROT-059).

	it("12-14. printableRosterSchedule, acquiringReconciliation, renderEncashmentStatementHtml escape all fields", () => {
		const rosterHtml = generatePrintableRosterHtml(
			[
				{
					id: "s1",
					doctorId: "d1",
					doctorName: COMBINED_XSS,
					doctorRole: "therapist",
					assistantId: "a1",
					assistantName: XSS_IMG,
					cabinetId: "cab-1",
					chairId: "ch-1",
					dateIso: "2026-10-05",
					archetypeId: "morning_shift",
					startTime: "09:00",
					endTime: "15:00",
					durationHours: 6,
					breakMinutes: 0,
					isNight: false,
					nightHours: 0,
					status: "scheduled",
				},
			],
			"2026-10-05",
			"2026-10-06",
			`${XSS_TITLE} ${XSS_IMG}`,
			[{ id: "cab-1", name: XSS_IMG, chairs: [{ id: "ch-1", name: XSS_ATTR }] }],
		);
		assertHtmlSafe(rosterHtml, "printableRosterSchedule");

		const acqHtml = generateAcquiringReconciliationPrintHtml(
			{
				totalTerminalRub: 1000,
				totalTerminalKopecks: 100000,
				totalKktRub: 1000,
				totalKktKopecks: 100000,
				totalDiffRub: 0,
				totalDiffKopecks: 0,
				isExactMatch: true,
				matchedCount: 1,
				missingKktCount: 0,
				missingTerminalCount: 0,
				mismatchAmountCount: 0,
				reconciledItems: [
					{
						id: "r1",
						status: "matched",
						terminalTx: {
							id: "t1",
							rrn: XSS_IMG,
							authCode: "123",
							panMasked: XSS_ATTR,
							paymentType: "card_contactless",
							amountRub: 1000,
							amountKopecks: 100000,
							timestamp: "2026-10-05T10:00:00Z",
							terminalId: "TERM-1",
							status: "approved",
						},
						kktRecord: {
							id: "k1",
							fiscalDocNumber: XSS_IMG,
							fiscalSign: "999",
							patientName: XSS_IMG,
							electronicAmountRub: 1000,
							electronicAmountKopecks: 100000,
							operationType: "income",
							timestamp: "2026-10-05T10:00:00Z",
						},
						terminalAmountRub: 1000,
						kktAmountRub: 1000,
						diffRub: 0,
						diffKopecks: 0,
						explanationRu: COMBINED_XSS,
						suggestedActionRu: XSS_IMG,
					},
				],
				summaryTitleRu: XSS_IMG,
			},
			{
				clinicName: COMBINED_XSS,
				cashierName: XSS_IMG,
				terminalId: XSS_ATTR,
				reconciliationDate: `${XSS_TITLE} ${XSS_IMG}`,
			},
		);
		assertHtmlSafe(acqHtml, "acquiringReconciliation");

		const encHtml = renderEncashmentStatementHtml({
			doctorFullName: `${XSS_TITLE} ${COMBINED_XSS}`,
			clinicName: XSS_IMG,
			encashmentAmount: 5000,
			effectiveTotalRub: 10000,
			cashRub: 5000,
			cardRub: 3000,
			sbpRub: 2000,
			depositRub: 0,
			doctorCommissionPct: 30,
			estimatedDoctorPayoutRub: 3000,
		});
		assertHtmlSafe(encHtml, "renderEncashmentStatementHtml");
	});

	it("15-16. fastPrintConsentAndMemoBuilder and fastPrintDiaryBuilder escape all HTML builders", () => {
		const memoHtml = buildFastPrintPatientMemoHtml({
			activePatient: { fullName: `${XSS_TITLE} ${COMBINED_XSS}` },
			activeDoctor: { fullName: XSS_IMG },
			interventionType: "surgery_extraction",
			toothNumber: XSS_ATTR,
			clinicName: XSS_IMG,
			emergencyPhone: XSS_JS,
		});
		assertHtmlSafe(memoHtml, "buildFastPrintPatientMemoHtml");

		const consentHtml = captureIframeWrite(() => {
			executeFastPrintInformedConsent({
				activePatient: { fullName: `${XSS_TITLE} ${XSS_IMG}`, passportSeries: XSS_ATTR, passportNumber: XSS_IMG },
				activeDoctor: { fullName: XSS_IMG, specialty: XSS_ATTR },
				visitNoteForm: { diagnosis: COMBINED_XSS },
				dashboard: { organization: { name: XSS_IMG, address: XSS_ATTR, licenseNumber: XSS_JS } },
				selectedToothForMenu: { code: XSS_ATTR },
				interventionType: XSS_IMG,
			});
		});
		assertHtmlSafe(consentHtml, "executeFastPrintInformedConsent");

		const actHtml = captureIframeWrite(() => {
			executeFastPrintCompletedAct({
				activePatient: { fullName: `${XSS_TITLE} ${XSS_IMG}`, cardNumber: XSS_ATTR },
				activeDoctor: { fullName: XSS_IMG },
				dashboard: { organization: { name: XSS_IMG, address: XSS_ATTR, inn: XSS_IMG, ogrn: XSS_ATTR } },
				activePlan: { items: [{ code: XSS_ATTR, name: COMBINED_XSS, quantity: 1, priceRub: 1000 }] },
			});
		});
		assertHtmlSafe(actHtml, "executeFastPrintCompletedAct");

		const estHtml = captureIframeWrite(() => {
			executeFastPrintTreatmentPlanEstimate({
				activePatient: { fullName: `${XSS_TITLE} ${XSS_IMG}`, cardNumber: XSS_ATTR },
				activeDoctor: { fullName: XSS_IMG },
				dashboard: { organization: { name: XSS_IMG, address: XSS_ATTR, phone: XSS_JS } },
				activePlan: { title: XSS_IMG, items: [{ tooth: XSS_ATTR, name: COMBINED_XSS, quantity: 1, priceRub: 2000 }] },
			});
		});
		assertHtmlSafe(estHtml, "executeFastPrintTreatmentPlanEstimate");

		const diarySheetHtml = buildFastPrintDiarySheetHtml({
			activePatient: { fullName: `${XSS_TITLE} ${XSS_IMG}`, cardNumber: XSS_ATTR },
			activeDoctor: { fullName: XSS_IMG, specialty: XSS_ATTR },
			visitNoteForm: {
				complaint: XSS_IMG,
				anamnesis: XSS_ATTR,
				objectiveStatus: XSS_IMG,
				diagnosis: COMBINED_XSS,
				treatmentPlan: XSS_IMG,
				recommendations: XSS_JS,
			},
			clinicName: XSS_IMG,
		});
		assertHtmlSafe(diarySheetHtml, "buildFastPrintDiarySheetHtml");

		const diaryHtml = captureIframeWrite(() => {
			executeFastPrintClinicalDiary({
				activePatient: { fullName: `${XSS_TITLE} ${XSS_IMG}`, cardNumber: XSS_ATTR, phone: XSS_IMG, address: XSS_ATTR },
				activeDoctor: { fullName: XSS_IMG, specialty: XSS_ATTR },
				visitNoteForm: {
					complaint: XSS_IMG,
					anamnesis: XSS_ATTR,
					objectiveStatus: XSS_IMG,
					diagnosis: COMBINED_XSS,
					treatmentPlan: XSS_IMG,
					recommendations: XSS_JS,
				},
				watermarkText: XSS_IMG,
				dashboard: { organization: { name: XSS_IMG, address: XSS_ATTR, phone: XSS_IMG, licenseNumber: XSS_JS } },
				selectedToothForMenu: { code: "16" },
			});
		});
		assertHtmlSafe(diaryHtml, "executeFastPrintClinicalDiary");
	});

	it("17. visitBillingPrint escapes clinic, patient, doctor, toothCode, code, and title", () => {
		let capturedHtml = "";
		const printSpy = mock.method(hardwarePrinter, "printHtmlWithPopupFallback", (html: string) => {
			capturedHtml = html;
			return Promise.resolve({ printed: true });
		});
		try {
			printVisitBillingEstimate({
				services: [
					{
						id: "s1",
						code804n: XSS_ATTR,
						title: COMBINED_XSS,
						toothCode: XSS_IMG,
						quantity: 1,
						unitPriceRub: 3500,
					},
				],
				totals: {
					rawTotalRub: 3500,
					discountRub: 0,
					totalDueRub: 3500,
					effectiveDiscountPercent: 0,
					isWarranty100: false,
					itemsCount: 1,
				},
				clinicLegalName: COMBINED_XSS,
				patientName: XSS_IMG,
				doctorName: XSS_ATTR,
			});
		} finally {
			printSpy.mock.restore();
		}
		assertHtmlSafe(capturedHtml, "visitBillingPrint");
	});
});

describe("Block B: Surgery activeTooth=null & zero phantom actor fallbacks (8e)", () => {
	it("VisitSurgeryProtocolTab with activeTooth=null renders single prompt, single primary CTA, wrapped header, scroll-mt, and ZERO disabled buttons", () => {
		const html = renderToString(<VisitSurgeryProtocolTab activeTooth={null} />);
		const promptCount = (html.match(/Выберите зуб/g) ?? []).length;
		assert.equal(promptCount, 1, `Expected single 'Выберите зуб' prompt (no duplicate header badge), got ${promptCount}`);
		assert.ok(html.includes("scroll-mt-20"), "Tab section must declare scroll-mt-20 under sticky patient header");
		const headerWrapMatch = html.match(/<header[^>]*class="[^"]*visit-surgery-header[^"]*"[^>]*>[\s\S]*?<div class="([^"]*flex-wrap[^"]*)"/);
		assert.ok(headerWrapMatch, "Header action buttons must wrap on 390px");
		for (const cls of ["flex", "flex-wrap", "items-center", "gap-2", "max-w-full"]) {
			assert.ok(headerWrapMatch[1].split(/\s+/).includes(cls), `Header actions container missing class ${cls}: ${headerWrapMatch[1]}`);
		}
		assert.equal(html.includes("sterile-glove-active"), false, "Sterile glove mode must default to false");
		assert.equal(html.includes("#46"), false, "Must NOT leak phantom tooth #46");
		assert.equal(html.includes("#null"), false, "Must NOT render #null");
		assert.equal(html.includes("#0"), false, "Must NOT render #0");
		const solidPrimaryCount = (html.match(/class="[^"]*bg-\[var\(--primary\)\][^"]*"/g) ?? []).length;
		assert.equal(solidPrimaryCount, 1, `Expected strictly 1 solid Primary CTA on VisitSurgeryProtocolTab, got ${solidPrimaryCount}`);
		assert.equal(/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html), false, "Mandate 8e: ZERO disabled buttons");
		assert.equal(html.includes("Премиальная конусная система активного типа"), true, "Full name preserved in title attribute");
		assert.equal(/>Корейская конусная система 11° SLA</.test(html), false, "System buttons must use concise labels without ellipsis");
		assert.equal(/>Премиальная конусная система активного типа</.test(html), false, "System buttons must use concise labels without ellipsis");
		assert.equal(/>Система с конусным переключением платформ</.test(html), false, "System buttons must use concise labels without ellipsis");
	});

	it("VisitSurgeryHeader hides duplicate badge when null and renders soft chip when tooth selected; selector stays compact", () => {
		const headerNullHtml = renderToString(
			<VisitSurgeryHeader
				effectiveTooth={null}
				isSterileGloveMode={false}
				onToggleSterileMode={() => {}}
				onOpenImplantModal={() => {}}
			/>,
		);
		assert.equal(headerNullHtml.includes("Выберите зуб"), false, "Header must NOT duplicate 'Выберите зуб' when null");
		assert.equal(headerNullHtml.includes("bg-[var(--primary)]"), false, "Header must NOT render solid primary fills");
		assert.equal(headerNullHtml.includes("#null"), false);

		const headerToothHtml = renderToString(
			<VisitSurgeryHeader
				effectiveTooth={36}
				isSterileGloveMode={true}
				onToggleSterileMode={() => {}}
				onOpenImplantModal={() => {}}
			/>,
		);
		assert.ok(headerToothHtml.includes("Зуб #36"));
		assert.equal(headerToothHtml.includes("Зуб FDI #36"), false, "UI header badge must omit FDI jargon");
		assert.equal(headerToothHtml.includes("bg-[var(--primary)]"), false, "Tooth badge and sterile toggle must NOT be solid primary");
		assert.ok(headerToothHtml.includes('aria-pressed="true"'));

		const selectorHtml = renderToString(
			<VisitSurgeryToothSelector
				effectiveTooth={null}
				commonTeeth={COMMON_SURGERY_TEETH}
				onSelectTooth={() => {}}
			/>,
		);
		assert.ok(selectorHtml.includes("Выберите зуб:"));
		assert.equal(selectorHtml.includes("(FDI)"), false, "UI tooth selector must omit FDI jargon");
		assert.ok(selectorHtml.includes("justify-start"), "Selector must keep prompt adjacent to FDI buttons");
		assert.equal(selectorHtml.includes("justify-between"), false, "Must NOT stretch empty void between label and FDI buttons");
		assert.equal(selectorHtml.includes("#null"), false);
		assert.equal(/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(selectorHtml), false);
	});

	it("getSurgicalCatalogServices and dispatchSurgicalServicesToInvoice do NOT substitute defaultToothFdi when toothFdi is null", () => {
		const normWithDefault = CANONICAL_SURGICAL_OPERATION_NORMS.find((n) => n.defaultToothFdi !== undefined) ?? CANONICAL_SURGICAL_OPERATION_NORMS[0]!;
		const withoutTooth = getSurgicalCatalogServices(normWithDefault, null);
		assert.ok(withoutTooth.length > 0);
		assert.equal(withoutTooth.every((s) => s.toothNumber === undefined), true, "Must NOT leak defaultToothFdi into catalog services when null");

		let dispatched: readonly { toothNumber?: number | string | undefined }[] = [];
		const resNull = dispatchSurgicalServicesToInvoice({
			norm: normWithDefault,
			toothFdi: null,
			onAddToInvoice: (items) => {
				dispatched = items;
			},
		});
		assert.ok(resNull.length > 0);
		assert.equal(dispatched.every((s) => s.toothNumber === undefined), true, "Must NOT leak defaultToothFdi into invoice callback when null");

		const withTooth = getSurgicalCatalogServices(normWithDefault, 36);
		assert.equal(withTooth.every((s) => s.toothNumber === 36), true, "Explicit toothFdi must be preserved");
		const res36 = dispatchSurgicalServicesToInvoice({ norm: normWithDefault, toothFdi: 36 });
		assert.equal(res36.every((s) => s.toothNumber === 36), true, "Explicit toothFdi must be preserved in dispatch");
	});

	it("Extraction, Perio, and Sinus/GBR bars render cleanly with effectiveTooth=null and ZERO disabled buttons", () => {
		const norm = CANONICAL_SURGICAL_OPERATION_NORMS.find((n) => n.id === "surgery_mucogingival_ctg")!;
		const extractionHtml = renderToString(
			<VisitSurgeryExtractionBar effectiveTooth={null} onApplyProtocolText={() => {}} />,
		);
		const perioHtml = renderToString(
			<VisitSurgeryPerioBar effectiveTooth={null} norm={norm} onApplyProtocolText={() => {}} />,
		);
		const sinusHtml = renderToString(
			<VisitSurgerySinusGbrBar effectiveTooth={null} onApplyProtocolText={() => {}} />,
		);
		for (const [name, html] of [
			["ExtractionBar", extractionHtml],
			["PerioBar", perioHtml],
			["SinusGbrBar", sinusHtml],
		] as const) {
			assert.equal(html.includes("#null"), false, `${name}: must not render #null`);
			assert.equal(/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html), false, `${name}: ZERO disabled buttons`);
		}
	});

	it("VisitSurgeryProtocolTab cleanly handles #36 -> null -> #46 transitions without leaking stale tooth", () => {
		const html36 = renderToString(<VisitSurgeryProtocolTab activeTooth={36} />);
		assert.ok(html36.includes("Зуб #36"));
		assert.equal(html36.includes("Зуб FDI #"), false, "UI header badge must omit FDI jargon");
		assert.ok(html36.includes('data-testid="btn-select-tooth-36"'));

		const htmlNull = renderToString(<VisitSurgeryProtocolTab activeTooth={null} />);
		assert.equal(htmlNull.includes("Зуб #36"), false);
		assert.equal(htmlNull.includes("Зуб #46"), false);
		assert.equal(htmlNull.includes("Зуб FDI #"), false);
		assert.equal((htmlNull.match(/Выберите зуб/g) ?? []).length, 1);

		const html46 = renderToString(<VisitSurgeryProtocolTab activeTooth={46} />);
		assert.ok(html46.includes("Зуб #46"));
		assert.equal(html46.includes("Зуб #36"), false);
		assert.equal(html46.includes("Зуб FDI #"), false);
	});

	it("executePrintProtocol forwards null toothNumber without substituting phantom 46", () => {
		const norm = CANONICAL_SURGICAL_OPERATION_NORMS[0]!;
		let html = "";
		const printSpy = mock.method(DentePrintEngine, "printHtml", (docHtml: string) => {
			html = docHtml;
			return { printed: true, method: "ssr_noop", iframeId: "x", cleanup() {} };
		});
		try {
			executePrintProtocol({
				patientName: "",
				doctorName: "",
				currentNorm: norm,
				effectiveTooth: null,
				protocolText: "Протокол без зуба",
			});
		} finally {
			printSpy.mock.restore();
		}
		assert.ok(html.includes("Протокол без зуба"), "Protocol body must be rendered");
		assert.equal(html.includes("#46"), false, "Must NOT substitute phantom tooth #46");
		assert.equal(/зуб\s*(?:FDI\s*)?#?\s*46/i.test(html), false, "Must NOT leak tooth 46 in protocol without tooth");
	});

	it("ChairsideSurgeryHubModal defaults to null tooth without phantom #46, #null, or disabled CTAs", () => {
		const html = renderToString(
			<ChairsideSurgeryHubModal
				isOpen={true}
				onClose={() => {}}
				initialScenario="implant"
			/>,
		);
		assert.ok(html.includes("Для имплантации выберите постоянный зуб от 11 до 48"));
		assert.equal(html.includes("#46"), false, "Must NOT leak phantom #46 when initialTooth is omitted");
		assert.equal(html.includes("#null"), false, "Must NOT render #null");
		assert.equal(html.includes("bg-[var(--primary)] text-white shrink-0"), false, "Header badge must NOT use solid primary fill");
		assert.equal(/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html), false, "Mandate 8e: ZERO disabled buttons");
	});

	it("ChairsideSurgeryHubModal preserves primary tooth #55 for extraction and rejects #55 -> null (NOT #46) for implant", () => {
		const extractionHtml = renderToString(
			<ChairsideSurgeryHubModal
				isOpen={true}
				onClose={() => {}}
				initialScenario="extraction"
				initialTooth={55}
				patientName="Ребёнок Тест"
			/>,
		);
		assert.ok(extractionHtml.includes("#55"), "Extraction must preserve primary tooth #55");
		assert.ok(extractionHtml.includes("Молочный зуб: #55"), "Extraction must highlight primary tooth #55");
		assert.equal(extractionHtml.includes("#46"), false, "Extraction must NOT rewrite primary tooth #55 to #46");

		const implantPrimaryHtml = renderToString(
			<ChairsideSurgeryHubModal
				isOpen={true}
				onClose={() => {}}
				initialScenario="implant"
				initialTooth={55}
			/>,
		);
		assert.ok(implantPrimaryHtml.includes("Для имплантации выберите постоянный зуб от 11 до 48"));
		assert.equal(implantPrimaryHtml.includes("#46"), false, "Implant must NOT silently rewrite #55 to #46");
		assert.equal(implantPrimaryHtml.includes("#null"), false, "Must NOT render #null");
		assert.equal(/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(implantPrimaryHtml), false, "Mandate 8e: ZERO disabled buttons");

		let capturedState: ReturnType<typeof useSurgeryHubState> | null = null;
		function PrimaryProbe({ scenario }: { scenario: "extraction" | "implant" }) {
			capturedState = useSurgeryHubState({
				isOpen: true,
				onClose: () => {},
				initialScenario: scenario,
				initialTooth: 55,
			});
			return null;
		}
		renderToString(<PrimaryProbe scenario="extraction" />);
		assert.equal(capturedState!.toothFdi, 55);
		assert.deepEqual(capturedState!.selectedTeeth, [55]);

		renderToString(<PrimaryProbe scenario="implant" />);
		assert.equal(capturedState!.toothFdi, null);
		assert.deepEqual(capturedState!.selectedTeeth, []);
		assert.equal(capturedState!.activeEditingTooth, null);
		assert.equal(capturedState!.toothValidationHint, "Для имплантации выберите постоянный зуб от 11 до 48");
	});

	it("generateSystemSurgeryLot, computeOsteointegrationExpectedDate, and protocol helpers do NOT fabricate #46 on null", () => {
		const fixedDate = "2026-11-04T12:00:00.000Z";
		assert.equal(generateSystemSurgeryLot("", fixedDate), "LOT-SYS-20261104");
		assert.equal(generateSystemSurgeryLot(null, fixedDate), "LOT-SYS-20261104");
		assert.equal(generateSystemSurgeryLot(undefined, fixedDate), "LOT-SYS-20261104");
		assert.equal(generateSystemSurgeryLot(55, fixedDate), "LOT-SYS-20261104-T55");
		assert.equal(computeOsteointegrationExpectedDate(fixedDate, null), "");
		assert.equal(computeOsteointegrationExpectedDate(fixedDate, undefined), "");

		const diary = buildSurgeryDiaryText({
			activeScenario: "implant",
			scenarioConfig: SURGERY_SCENARIOS.implant,
			toothFdi: null,
			selectedTeeth: [],
			getToothSpec: () => ({
				diameterMm: 0,
				lengthMm: 0,
				torqueNcm: 0,
				isqValue: 0,
				capType: "fdm",
				lotNumber: "",
				serialNumber: "",
				catalogArticle: "",
			}),
			doctorName: "",
			patientName: "",
			selectedBrand: "",
			diameterMm: 0,
			lengthMm: 0,
			catalogArticle: "",
			lotNumber: "",
			torqueNcm: 0,
			isqValue: 0,
			boneDensity: "",
			capType: "fdm",
			selectedSuture: "",
		});
		assert.ok(diary.includes("Зуб не выбран"));
		assert.equal(diary.includes("#46"), false);
		assert.equal(diary.includes("#null"), false);

		const passport = buildSurgeryPassportData({
			apiPassportData: null,
			toothFdi: null,
			currentSystem: null,
			catalogArticle: "",
			diameterMm: 0,
			lengthMm: 0,
			torqueNcm: 0,
			lotNumber: "",
			serialNumber: "",
			boneDensity: "",
			isqValue: 0,
			capType: "fdm",
			patientName: "",
			patientId: "",
			doctorName: "",
			doctorId: "",
			inventoryOverdraftActive: false,
			selectedInventoryItemId: null,
			selectedBrand: "",
			financials: {
				operationPriceRub: 0,
				implantCostRub: 0,
				consumablesCostRub: 0,
				doctorGrossMarginRub: 0,
				netDoctorIncomeRub: 0,
				operationPriceKopecks: 0,
				implantCostKopecks: 0,
				consumablesCostKopecks: 0,
				doctorGrossMarginKopecks: 0,
				netDoctorIncomeKopecks: 0,
			},
			selectedGraft: "",
			selectedMembrane: "",
			selectedSuture: "",
		});
		assert.equal(passport.toothFdi, null);
		assert.equal(passport.lotNumber, "");
		assert.equal(passport.osteointegrationExpectedDate, "");
		assert.equal(passport.isqDay0, undefined, "Zero isqValue must be omitted from passportData rather than sent as 0");
		assert.equal(passport.passportId, undefined, "Blank passport must NOT fabricate synthetic passportId with -46- or null");
	});

	it("ChairsideSurgeryHubModal passport tab (initialTooth=null) renders zero false ISQ 0 alerts, Ø 0 × 0 мм, empty parens, or duplicate Primary CTA", () => {
		const html = renderToString(
			<ChairsideSurgeryHubModal
				isOpen={true}
				onClose={() => {}}
				initialScenario="implant"
				initialTab="passport"
				initialTooth={null}
			/>,
		);
		const hasIsqZero = /ISQ\s*(?:<!--\s*-->)?\s*0\s*(?:<!--\s*-->)?\s*из\s*100/.test(html);
		assert.equal(hasIsqZero, false, "Must NOT render ISQ 0 alert");
		assert.equal(html.includes("Низкая стабильность"), false, "Must NOT render low stability warning on empty state");
		assert.equal(html.includes("passport-isq-stability-block"), false, "Must NOT mount ISQ block when ISQ is 0");
		assert.equal(html.includes("Ø 0 × 0 мм"), false, "Must NOT render Ø 0 × 0 мм");
		assert.equal(html.includes("Имплантат #— ()"), false, "Must NOT render empty parens");
		assert.equal(html.includes("bg-[var(--primary)] text-white"), false, "Tooth badge must NOT use solid primary fill");
		assert.equal(html.includes('data-testid="btn-print-passport-card"'), false, "Passport card inside SurgeryHub must NOT duplicate footer print button");
		const footerPrintMatch = html.match(/<button[^>]*data-testid="btn-print-surgery-hub-footer"[^>]*>/);
		assert.ok(footerPrintMatch, "SurgeryHub footer print button must be rendered");
		assert.equal(footerPrintMatch[0].includes("bg-[var(--primary)]"), false, "Footer print button must NOT use primary solid fill");
		assert.ok(footerPrintMatch[0].includes("bg-[var(--paper)]"), "Footer print button must use secondary variant");
		const primaryButtons = html.match(/<button[^>]*bg-\[var\(--primary\)\][^>]*>/g) ?? [];
		assert.equal(primaryButtons.length, 1, `Expected strictly 1 Primary CTA button in ChairsideSurgeryHubModal passport tab, got ${primaryButtons.length}`);
	});

	it("VisitSurgeryProtocolTab has single passport trigger, zero Dentium/SuperLine phantom strings, and SpecialtyProtocolDrawer has scroll-mt-20", () => {
		const tabHtml = renderToString(<VisitSurgeryProtocolTab activeTooth={null} />);
		const passportBtnCount = (tabHtml.match(/data-testid="btn-open-implant-passport-modal/g) ?? []).length;
		assert.equal(passportBtnCount, 1, `Expected single 'Паспорт имплантата' button, got ${passportBtnCount}`);
		assert.equal(tabHtml.includes("Dentium"), false, "Must NOT contain hardcoded Dentium phantom");
		assert.equal(tabHtml.includes("SuperLine"), false, "Must NOT contain hardcoded SuperLine phantom");
		assert.equal(tabHtml.includes("Торк 35 Н/см"), false, "Must NOT hardcode torque with /cm in footer");
		assert.equal(tabHtml.includes("Торк 35 Н·см"), false, "Fresh empty tab must NOT leak phantom 35 N·cm torque in footer");
		const koreanBtn = tabHtml.match(/<button[^>]*data-testid="btn-implant-system-korean_conical_sla"[^>]*>/);
		assert.ok(koreanBtn && koreanBtn[0].includes('aria-pressed="false"'), "Fresh empty tab must leave implant system preset unselected");
		const sutureBtn = tabHtml.match(/<button[^>]*data-testid="btn-suture-polypropylene_4-0"[^>]*>/);
		assert.ok(sutureBtn && sutureBtn[0].includes('aria-pressed="false"'), "Fresh empty tab must leave suture preset unselected");

		const drawerHtml = renderToString(
			<SpecialtyProtocolDrawer
				isProtocolDrawerOpen={true}
				setIsProtocolDrawerOpen={() => {}}
				activeWidgetTitle="Хирургический протокол"
				activeTooth={null}
				isChildDentition={false}
				isSurgery={true}
				activeSurfaces={[]}
				setActiveSurfaces={() => {}}
				handleApplyProtocolText={() => {}}
				handleAddToInvoice={() => {}}
				franklRating={4}
				setFranklRating={() => {}}
				setActiveTooth={() => {}}
			/>,
		);
		assert.ok(
			/data-testid="specialty-protocol-drawer"[^>]*class="[^"]*scroll-mt-20/.test(drawerHtml),
			"SpecialtyProtocolDrawer root must declare scroll-mt-20",
		);
		assert.equal(drawerHtml.includes("Dentium"), false);
		assert.equal(drawerHtml.includes("SuperLine"), false);
	});

	it("visitSurgeryActions: honest failure on deduct error, zero phantom defaults on registerImplantInstallationApi and executePrintProtocolTab", async () => {
		const origFetch = globalThis.fetch;
		const norm = CANONICAL_SURGICAL_OPERATION_NORMS.find((n) => n.id === "surgery_implant_standard")!;
		assert.ok(norm);
		const capturedToasts: ToastPayload[] = [];
		const unsubToast = onClinicEvent("toast:show", (payload) => {
			capturedToasts.push(payload);
		});
		const postedCalls: Array<{ url: string; body: string }> = [];
		const samplePatientUuid = "01945000-0000-7000-8000-000000000202";
		try {
			// Case A: empty implant params -> NO phantom POST to installations, and honest toast on apply
			globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
				postedCalls.push({ url, body: typeof init?.body === "string" ? init.body : "" });
				return new Response(JSON.stringify({ ok: true }), { status: 200 });
			}) as typeof fetch;

			executeApplyToVisitDiary("Протокол без параметров", {
				patientId: samplePatientUuid,
				effectiveTooth: 36,
				isImplant: true,
				implantBrand: "",
				implantDiameter: 0,
				implantLength: 0,
				implantTorque: 0,
				implantIsq: 0,
				implantSuture: "",
			});
			await new Promise((r) => setTimeout(r, 15));
			assert.equal(
				postedCalls.some((c) => c.url.includes("/api/clinical/implants/installations")),
				false,
				"Must NOT POST phantom implant specs when brand/diameter/length/torque are empty",
			);
			const missingToast = capturedToasts.find((t) => t.text.includes("Укажите"));
			assert.ok(missingToast, "Must inform doctor which implant parameters are missing");

			// Case B: complete implant params without ISQ/suture -> POST sends real values without fake 72 or PGA 4-0
			capturedToasts.length = 0;
			postedCalls.length = 0;
			executeApplyToVisitDiary("Протокол с реальными параметрами", {
				patientId: samplePatientUuid,
				effectiveTooth: 36,
				isImplant: true,
				implantBrand: "Straumann",
				implantDiameter: 4.1,
				implantLength: 10,
				implantTorque: 40,
				implantIsq: 0,
				implantSuture: "",
			});
			await new Promise((r) => setTimeout(r, 15));
			const installCall = postedCalls.find((c) => c.url.includes("/api/clinical/implants/installations"));
			assert.ok(installCall, "Complete real implant params must POST to installations");
			const parsedBody = JSON.parse(installCall.body) as Record<string, unknown>;
			assert.equal(parsedBody.implantBrand, "Straumann");
			assert.equal(parsedBody.implantDiameterMm, 4.1);
			assert.equal(parsedBody.implantLengthMm, 10);
			assert.equal(parsedBody.finalInsertionTorqueNcm, 40);
			assert.equal("baselineIsqMesiodistal" in parsedBody, false, "Zero ISQ must NOT be replaced with 72");
			assert.equal("baselineIsqBuccolingual" in parsedBody, false, "Zero ISQ must NOT be replaced with 72");
			assert.equal("sutureMaterial" in parsedBody, false, "Empty suture must NOT be replaced with phantom PGA 4-0");

			// Case C: executePrintProtocolTab with empty implant fields prints ZERO phantom brand/size/torque/ISQ
			let printedHtml = "";
			const prevDocDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
			const fakeIframe = {
				style: { position: "", right: "", bottom: "", width: "", height: "", border: "" },
				title: "",
				onload: null as null | (() => void),
				contentWindow: {
					document: {
						open() {},
						write(doc: string) {
							printedHtml = doc;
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
					body: { appendChild() {}, contains: () => false, removeChild() {} },
				},
			});
			const tabPrintState = {
				currentNorm: norm,
				selectedNormId: "surgery_implant_standard",
				effectiveTooth: 36,
				protocolText: "Тестовый протокол",
				implantBrand: "",
				implantModel: "",
				implantDiameter: 0,
				implantLength: 0,
				implantTorque: 0,
				implantIsq: 0,
				implantCap: "fdm" as const,
				implantSuture: "",
			};
			try {
				// @ts-expect-error minimal test subset of useVisitSurgeryState return shape
				executePrintProtocolTab(tabPrintState, "Пациент", "Врач");
			} finally {
				if (prevDocDescriptor) {
					Object.defineProperty(globalThis, "document", prevDocDescriptor);
				} else {
					Reflect.deleteProperty(globalThis, "document");
				}
			}
			assert.equal(printedHtml.includes("Корейская конусная система 11° SLA"), false, "Print must NOT inject phantom Korean system");
			assert.equal(printedHtml.includes("Полипропилен 4-0"), false, "Print must NOT inject phantom suture");
			assert.equal(printedHtml.includes("4 мм"), false);
			assert.equal(printedHtml.includes("10 мм"), false);
			assert.equal(printedHtml.includes("35 Н·см"), false);
			assert.equal(printedHtml.includes("72"), false);

			// Case D: executeQuickDeduct when quickDeduct throws -> returns false and shows error toast (NOT "списаны")
			capturedToasts.length = 0;
			const badNorm = {
				...norm,
				get requiredMaterials(): typeof norm.requiredMaterials {
					throw new Error("Simulated deduct failure");
				},
			};
			const deductOk = await executeQuickDeduct({
				currentNorm: badNorm,
				hasWarehouseDelay: false,
				effectiveTooth: null,
			});
			assert.equal(deductOk, false, "executeQuickDeduct must return false when deduction throws");
			const errToast = capturedToasts.find((t) => t.type === "error");
			assert.ok(errToast, "executeQuickDeduct must show error toast on failure");
			assert.equal(capturedToasts.some((t) => t.text.includes("списаны")), false, "Must NEVER claim materials were deducted on error");

			// Case D2: quickDeduct returns { success: false, status: "failed" } -> returns false and shows error toast
			capturedToasts.length = 0;
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ error: "InternalServerError" }), {
					status: 500,
					headers: { "Content-Type": "application/json" },
				})) as typeof fetch;
			const deduct500Ok = await executeQuickDeduct({
				currentNorm: norm,
				hasWarehouseDelay: true,
				effectiveTooth: 36,
				visitId: samplePatientUuid,
			});
			assert.equal(deduct500Ok, false, "executeQuickDeduct must return false on HTTP 500");
			const err500Toast = capturedToasts.find((t) => t.type === "error");
			assert.ok(err500Toast, "executeQuickDeduct must show error toast on HTTP 500");
			assert.equal(capturedToasts.some((t) => t.type === "success"), false, "Must NOT show success toast on HTTP 500");
			assert.equal(capturedToasts.some((t) => t.text.includes("списаны")), false, "Must NEVER claim materials were deducted on HTTP 500");

			// Case E: fresh useVisitSurgeryState() initializes empty "" / 0 and sends ZERO phantom POST on apply
			let freshState: ReturnType<typeof useVisitSurgeryState> | null = null;
			function FreshStateProbe() {
				freshState = useVisitSurgeryState({ activeTooth: null, visitId: samplePatientUuid, patientId: samplePatientUuid });
				return null;
			}
			renderToString(<FreshStateProbe />);
			assert.ok(freshState);
			assert.equal(freshState.protocolText, "");
			assert.equal(freshState.implantBrand, "");
			assert.equal(freshState.implantDiameter, 0);
			assert.equal(freshState.implantLength, 0);
			assert.equal(freshState.implantTorque, 0);
			assert.equal(freshState.implantIsq, 0);
			assert.equal(freshState.implantSuture, "");
			assert.equal(freshState.visitId, samplePatientUuid);

			capturedToasts.length = 0;
			postedCalls.length = 0;
			freshState.handleApplyToVisitDiary();
			await new Promise((r) => setTimeout(r, 15));
			assert.equal(
				postedCalls.some((c) => c.url.includes("/api/clinical/implants/installations")),
				false,
				"Fresh useVisitSurgeryState() must NOT POST phantom implant installation",
			);

			// Case F: repeated deduct retry in the same attempt sends identical Idempotency-Key & visitId
			const capturedDeductHeaders: Array<{ url: string; key: string | null; body: Record<string, unknown> }> = [];
			let deductCallCount = 0;
			globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
				if (url.includes("/api/surgery/materials/quick-deduct")) {
					deductCallCount += 1;
					const headers = new Headers(init?.headers);
					const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<string, unknown>;
					capturedDeductHeaders.push({ url, key: headers.get("Idempotency-Key"), body });
					if (deductCallCount === 1) {
						throw new TypeError("Simulated transient lag");
					}
					return new Response(JSON.stringify({ success: true, isOverdraft: false, deductedItems: [] }), {
						status: 200,
						headers: { "Content-Type": "application/json" },
					});
				}
				return new Response(JSON.stringify({ ok: true }), { status: 200 });
			}) as typeof fetch;

			const stableAttemptKey = createSurgeryDeductionAttemptKey(samplePatientUuid, norm.id, 36, "seed-1");
			await executeQuickDeduct({
				currentNorm: norm,
				hasWarehouseDelay: false,
				effectiveTooth: 36,
				visitId: samplePatientUuid,
				idempotencyKey: stableAttemptKey,
			});
			await executeQuickDeduct({
				currentNorm: norm,
				hasWarehouseDelay: false,
				effectiveTooth: 36,
				visitId: samplePatientUuid,
				idempotencyKey: stableAttemptKey,
			});
			assert.equal(capturedDeductHeaders.length, 2);
			assert.equal(capturedDeductHeaders[0]?.key, stableAttemptKey);
			assert.equal(capturedDeductHeaders[1]?.key, stableAttemptKey);
			assert.equal(capturedDeductHeaders[0]?.body.visitId, samplePatientUuid);

			// Case G: VisitSurgeryFooterActions passes visitId & identical Idempotency-Key across double-tap on transient error
			capturedDeductHeaders.length = 0;
			deductCallCount = 0;
			let footerTree: React.ReactElement | null = null;
			function CaptureFooter(props: React.ComponentProps<typeof VisitSurgeryFooterActions>) {
				footerTree = VisitSurgeryFooterActions(props) as React.ReactElement;
				return footerTree;
			}
			renderToString(
				<CaptureFooter
					s={{ ...freshState, effectiveTooth: 36, visitId: samplePatientUuid }}
					patientName="Тест"
					doctorName="Врач"
					patientId={samplePatientUuid}
					visitId={samplePatientUuid}
				/>,
			);
			const findDeductHandler = (node: unknown): (() => Promise<void>) | null => {
				if (!node || typeof node !== "object") return null;
				if (Array.isArray(node)) {
					for (const item of node) {
						const found = findDeductHandler(item);
						if (found) return found;
					}
					return null;
				}
				const rec = node as { props?: Record<string, unknown> };
				const props = rec.props;
				if (!props) return null;
				if (props["data-testid"] === "btn-tab-deduct-materials" && typeof props.onClick === "function") {
					return props.onClick as () => Promise<void>;
				}
				return findDeductHandler(props.children);
			};
			const onDeductClick = findDeductHandler(footerTree);
			assert.ok(onDeductClick, "Must locate footer deduct button handler");
			await onDeductClick();
			await onDeductClick();
			assert.equal(capturedDeductHeaders.length, 2);
			assert.ok(capturedDeductHeaders[0]?.key?.startsWith(`surg-deduct-${samplePatientUuid}-${norm.id}-36-`));
			assert.equal(capturedDeductHeaders[0]?.key, capturedDeductHeaders[1]?.key, "Double-tap retry must reuse identical Idempotency-Key");
			assert.equal(capturedDeductHeaders[0]?.body.visitId, samplePatientUuid);
		} finally {
			unsubToast();
			globalThis.fetch = origFetch;
		}
	});
});
