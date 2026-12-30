/**
 * batch315PhantomClinicWebWave2A6G.test.tsx — 6G regression suite for Batch315 (18 files).
 *
 * Verifies that removing hardcoded "Стоматологическая клиника" fallbacks:
 * - emits ZERO phantom "Стоматологическая клиника" when clinicName is omitted / empty / whitespace;
 * - avoids dangling separators ("•", "·", "|", ":", "«»", empty header elements, blank ESC/POS lines);
 * - preserves explicit real clinic names 1:1 ("Клиника Тест").
 * - keeps consent integrity hashes deterministic and unaffected.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	buildEscPosFiscalReceiptCommandBuffer,
	generatePrintableBankSlipDocumentHtml,
	generatePrintableReceiptDocumentHtml,
} from "../services/hardware/printerModules/escPosReceiptBuilder";
import type { HardwarePrinterConfig } from "../services/hardware/printerModules/types";
import {
	buildFinancialReportPdfBytes,
	exportDoctorPayrollReportPdf,
	exportExecutiveAnalyticsPdf,
	exportExecutiveSummaryReportPdf,
	exportManagerialPnlPdf,
} from "../components/finance/shared/financialReportPdfExporter";
import { createEmptyAnalyticsState } from "../components/analytics/analyticsCatalogData";
import { buildRecallMessageContent } from "../components/recalls/recallMessageContentBuilder";
import type { PatientRecallItem } from "../components/recalls/recallRecordTypes";
import { generateDoctorPayslipMessengerText as generateDoctorPayslipMessengerTextFromExporter } from "../components/payroll/exports/doctorPayslipMessengerExporter";
import {
	calculateDoctorPayrollFromOrders,
	generateDoctorPayslipA5Html,
	generateDoctorPayslipMessengerText,
	type PayrollDoctorProfile,
} from "../components/payroll/payrollCatalogData";
import { generateEndoCardPrintHtml } from "../components/endo/studioModules/generateEndoCardPrintHtml";
import { buildCbctReportData, generateSynchronizedReportSnapshots } from "../components/radiology/cbctExportEngine";
import { renderCbctReportHtml } from "../components/radiology/cbctReportHtmlTemplate";
import { performCbctPlanningAudit } from "../components/radiology/nerveSafety/nerveProtocolFormatter";
import { exportPdfImplantReport } from "../components/radiology/implantBridge/implantPdfReportBuilder";
import {
	classifyMischBoneQuality,
	type HUZoneSampling,
} from "../components/radiology/boneDensityMischMath";
import type {
	CrossSectionImplantPose,
	MandibularCanalCrossSection,
	NerveSafetyAuditResult,
} from "../components/radiology/implantSafetyEngine";
import {
	formatEmergencyRelativeNotice,
	generateEmergencyWallMemoHtml,
} from "../components/emergency/emergencyRescueEngine";
import {
	DEFAULT_CLINIC_REQUISITES,
	computeConsentIntegrityHash,
	generateActTemplate,
	generateCardExtractTemplate,
	generateContractTemplate,
	generateEgiszRefusalTemplate,
	generateIntakePackageTemplate,
	generateStandalonePdnConsentTemplate,
	generateTaxCertificateTemplate,
	type DocumentLegalContext,
} from "../components/consents/consentCatalogData";
import {
	generateAcquiringReconciliationPrintHtml,
	reconcileAcquiringWithKkt,
} from "../components/shift/acquiringReconciliation";
import { CashShiftClosingModal } from "../components/shift/CashShiftClosingModal";
import { PediatricParentMemoModal } from "../components/pediatric/PediatricParentMemoModal";
import { RadiologyReferralModal } from "../components/radiology/RadiologyReferralModal";

const PHANTOM_CLINIC = "Стоматологическая клиника";
const REAL_CLINIC = "Клиника Тест";

const PRINTER_CFG: HardwarePrinterConfig = {
	connectionType: "lan_tcp",
	ipAddress: "127.0.0.1",
	port: 9100,
	paperWidthMm: 80,
	autoCut: true,
	printQrCode: false,
	openCashDrawer: false,
};

function decodeCp1251Pdf(bytes: Uint8Array): string {
	let out = "";
	for (let i = 0; i < bytes.length; i += 1) {
		const b = bytes[i] ?? 0;
		if (b === 0x5c && i + 1 < bytes.length) {
			const next = bytes[i + 1] ?? 0;
			if (next === 0x28 || next === 0x29 || next === 0x5c) {
				out += String.fromCharCode(next);
				i += 1;
				continue;
			}
		}
		if (b === 0xa8) out += "Ё";
		else if (b === 0xb8) out += "ё";
		else if (b === 0xb9) out += "№";
		else if (b === 0x97) out += "—";
		else if (b === 0x96) out += "–";
		else if (b === 0xab) out += "«";
		else if (b === 0xbb) out += "»";
		else if (b === 0x95) out += "•";
		else if (b >= 0xc0 && b <= 0xff) out += String.fromCharCode(0x0410 + (b - 0xc0));
		else out += String.fromCharCode(b);
	}
	return out;
}

function captureTriggeredDownloads<T>(fn: () => T): T {
	const prevDoc = (globalThis as { document?: unknown }).document;
	const prevCreate = URL.createObjectURL;
	const prevRevoke = URL.revokeObjectURL;
	const fakeLink = {
		href: "",
		parentNode: { removeChild: () => {} },
		setAttribute: () => {},
		click: () => {},
	};
	(globalThis as { document?: unknown }).document = {
		createElement: () => fakeLink,
		body: { appendChild: () => {}, removeChild: () => {} },
	};
	URL.createObjectURL = () => "blob:b315-test";
	URL.revokeObjectURL = () => {};
	try {
		return fn();
	} finally {
		(globalThis as { document?: unknown }).document = prevDoc;
		URL.createObjectURL = prevCreate;
		URL.revokeObjectURL = prevRevoke;
	}
}

const SAMPLE_DOCTOR: PayrollDoctorProfile = {
	id: "doc-b315",
	name: "Д-р Орлова М.С.",
	initials: "ОМ",
	specialtyId: "therapy",
	specialtyTitleRu: "Стоматолог-терапевт",
	commissionPercent: 30,
	commissionRateConfigured: true,
	payoutModel: "percentage",
	motivationScheme: "net_percentage",
	defaultShiftRateKop: 0,
	minGuaranteeMonthlyKop: 0,
	taxRegime: "employee",
};

const SAMPLE_IMPLANT_POSE: CrossSectionImplantPose = {
	entryPoint: { x: 0, y: 1.5 },
	angulationDeg: 1.0,
	implantSpec: {
		id: "imp-b315",
		brand: "universal",
		brandName: "Универсальный",
		lineName: "Стандарт",
		diameterMm: 4.0,
		lengthMm: 10.0,
		platformDiameterMm: 4.0,
		apexDiameterMm: 2.8,
		priceKopecks: null,
		articleNumber: "ART-1",
	},
	targetToothFdi: 46,
};

const SAMPLE_HU: HUZoneSampling = {
	overallMeanHU: 850,
	coronalCrestalHU: 1000,
	trabecularCoreHU: 760,
	apicalBaseHU: 820,
	status: "measured",
};

const SAMPLE_MISCH = classifyMischBoneQuality(SAMPLE_HU);

const SAMPLE_CANAL: MandibularCanalCrossSection = {
	center: { x: 0, y: 18 },
	radiusMm: 1.5,
	safetyMarginMm: 2.0,
};

const SAMPLE_NERVE: NerveSafetyAuditResult = {
	distanceToCanalCenterMm: 6.0,
	netClearanceToCanalWallMm: 4.5,
	netClearanceToSafetyCorridorMm: 2.5,
	safetyStatus: "safe",
	isDangerous: false,
	isWarning: false,
	shouldTriggerAudioAlarm: false,
	closestImplantPoint: { x: 0, y: 12 },
	closestNervePoint: { x: 0, y: 16.5 },
	clinicalMessageRu: "Безопасная зона",
};

const SAMPLE_RECALL: PatientRecallItem = {
	id: "rec-b315",
	patientId: "pat-b315",
	fullName: "Сидоров Иван Петрович",
	phone: "+79990001122",
	category: "hygiene",
	categoryLabel: "Гигиена",
	lastVisitDate: "2026-01-10",
	dueDate: "2026-07-10",
	daysOverdue: 5,
	urgency: "due_now",
	attendingDoctorName: "Д-р Орлова М.С.",
	status: "pending",
};

describe("Batch315: Zero phantom 'Стоматологическая клиника' across 18 Wave 2A web modules (6G)", () => {
	it("1. escPosReceiptBuilder skips blank header line/divider on empty clinicName and preserves real name", () => {
		const capturedLines: string[] = [];
		const basePayload = {
			operationType: "income" as const,
			clinicName: "   ",
			cashierInn: "",
			cashierFullName: "Кассир Тест",
			items: [{ name: "Осмотр", quantity: 1, priceRub: 1500, amountRub: 1500 }],
			totalRub: 1500,
			issuedAt: "2026-10-15T10:00:00.000Z",
			clinicTimezone: "Europe/Moscow",
		};
		const emptyBuf = buildEscPosFiscalReceiptCommandBuffer(basePayload, PRINTER_CFG, {
			encode: (text: string) => {
				capturedLines.push(text);
				return new Uint8Array(0);
			},
			buildQr: () => new Uint8Array(0),
		});
		assert.ok(emptyBuf.length > 0);
		assert.equal(capturedLines.some((l) => l.includes(PHANTOM_CLINIC)), false);
		assert.equal(capturedLines.some((l) => l.trim() === ""), false, "Must not print blank header line");
		assert.equal(capturedLines[0]?.startsWith("---"), false, "Must not print orphan top divider when header is absent");

		const filledLines: string[] = [];
		buildEscPosFiscalReceiptCommandBuffer(
			{ ...basePayload, clinicName: REAL_CLINIC },
			PRINTER_CFG,
			{
				encode: (text: string) => {
					filledLines.push(text);
					return new Uint8Array(0);
				},
				buildQr: () => new Uint8Array(0),
			},
		);
		assert.ok(filledLines.some((l) => l.includes(REAL_CLINIC)));

		const emptyHtml = generatePrintableReceiptDocumentHtml(basePayload, PRINTER_CFG);
		assert.equal(emptyHtml.includes(PHANTOM_CLINIC), false);
		assert.equal(emptyHtml.includes("<title>Предварительный чек - </title>"), false);
		assert.ok(emptyHtml.includes("<title>Предварительный чек</title>"));
		assert.equal(emptyHtml.includes('font-size: 13px;"></div>'), false);

		const filledHtml = generatePrintableReceiptDocumentHtml({ ...basePayload, clinicName: REAL_CLINIC }, PRINTER_CFG);
		assert.ok(filledHtml.includes(`<title>Предварительный чек - ${REAL_CLINIC}</title>`));
		assert.ok(filledHtml.includes(REAL_CLINIC));

		const emptySlipHtml = generatePrintableBankSlipDocumentHtml("СЛИП 100", PRINTER_CFG);
		assert.equal(emptySlipHtml.includes(PHANTOM_CLINIC), false);
		assert.ok(emptySlipHtml.includes("<title>Банковский слип</title>"));

		const filledSlipHtml = generatePrintableBankSlipDocumentHtml("СЛИП 100", PRINTER_CFG, REAL_CLINIC);
		assert.ok(filledSlipHtml.includes(`<title>Банковский слип - ${REAL_CLINIC}</title>`));
	});

	it("2. financialReportPdfExporter omits phantom name & dangling bullet across all 5 exporters", () => {
		const emptyPdf = buildFinancialReportPdfBytes({
			title: "Тестовый отчёт",
			subtitle: "Сводка",
			clinicName: "   ",
			periodLabel: "Октябрь 2026",
			generatedAtLabel: "15.10.2026 10:00",
			columns: [{ label: "Статья", x: 40, maxChars: 30 }],
			rows: [{ cells: ["Выручка"] }],
			filename: "b315-empty.pdf",
		});
		const emptyText = decodeCp1251Pdf(emptyPdf);
		assert.equal(emptyText.includes(PHANTOM_CLINIC), false);
		assert.equal(emptyText.includes("• Финансовый отчет"), false, "Must not render leading bullet in PDF footer");
		assert.ok(emptyText.includes("(Финансовый отчет) Tj"));

		const realPdf = buildFinancialReportPdfBytes({
			title: "Тестовый отчёт",
			subtitle: "Сводка",
			clinicName: REAL_CLINIC,
			periodLabel: "Октябрь 2026",
			generatedAtLabel: "15.10.2026 10:00",
			columns: [{ label: "Статья", x: 40, maxChars: 30 }],
			rows: [{ cells: ["Выручка"] }],
			filename: "b315-real.pdf",
		});
		const realText = decodeCp1251Pdf(realPdf);
		assert.ok(realText.includes(`${REAL_CLINIC} • Финансовый отчет`));

		const analyticsBytes = captureTriggeredDownloads(() =>
			exportExecutiveAnalyticsPdf(createEmptyAnalyticsState("month"), undefined, "Europe/Moscow"),
		);
		const analyticsText = decodeCp1251Pdf(analyticsBytes);
		assert.equal(analyticsText.includes(PHANTOM_CLINIC), false);
		assert.equal(analyticsText.includes("• Финансовый отчет"), false);

		const analyticsReal = decodeCp1251Pdf(
			captureTriggeredDownloads(() =>
				exportExecutiveAnalyticsPdf(createEmptyAnalyticsState("month"), REAL_CLINIC, "Europe/Moscow"),
			),
		);
		assert.ok(analyticsReal.includes(REAL_CLINIC));

		const pnlEmpty = decodeCp1251Pdf(
			captureTriggeredDownloads(() =>
				exportManagerialPnlPdf({
					period: { from: "2026-10-01", to: "2026-10-31" },
					clinicName: "",
					grossRevenueRub: 10000,
					departmentRevenue: [],
					cashBoxRevenue: [],
					directLabCostRub: 0,
					directMaterialsCostRub: 0,
					directDoctorPieceRateRub: 0,
					totalCogsRub: 0,
					grossProfitRub: 10000,
					grossMarginPct: 100,
					adminStaffPayrollRub: 0,
					statutoryExpenses: [],
					totalOpexRub: 0,
					ebitdaRub: 10000,
					ebitdaMarginPct: 100,
					taxesRub: 0,
					netProfitRub: 10000,
					netMarginPct: 100,
					isProfitable: true,
					totalExpensesRub: 0,
					breakEven: {
						fixedCostsRub: 0,
						variableCostsRub: 0,
						contributionMarginRub: 10000,
						contributionMarginRatio: 1,
						breakEvenRevenueRub: 0,
						breakEvenVisitsCount: 0,
						marginOfSafetyRub: 10000,
						marginOfSafetyPct: 100,
						isBreakEvenReached: true,
					},
					chairEconomics: {
						activeChairsCount: 1,
						totalOperatingHours: 100,
						totalOccupiedHours: 50,
						chairOccupancyRatePct: 50,
						costPerAvailableChairHourRub: 0,
						costPerOccupiedChairHourRub: 0,
						revenuePerChairRub: 10000,
						profitPerChairRub: 10000,
						chairs: [],
					},
				}),
			),
		);
		assert.equal(pnlEmpty.includes(PHANTOM_CLINIC), false);
		assert.equal(pnlEmpty.includes("• Финансовый отчет"), false);

		const payrollEmpty = decodeCp1251Pdf(
			captureTriggeredDownloads(() =>
				exportDoctorPayrollReportPdf([], [], "doctors", "Октябрь 2026"),
			),
		);
		assert.equal(payrollEmpty.includes(PHANTOM_CLINIC), false);
		assert.equal(payrollEmpty.includes("• Финансовый отчет"), false);

		const summaryEmpty = decodeCp1251Pdf(
			captureTriggeredDownloads(() =>
				exportExecutiveSummaryReportPdf({
					periodLabel: "Октябрь 2026",
					totalRevenueRub: 15000,
					visitsTotal: 3,
					rows: [],
					doctors: [],
				}),
			),
		);
		assert.equal(summaryEmpty.includes(PHANTOM_CLINIC), false);
		assert.equal(summaryEmpty.includes("• Финансовый отчет"), false);
	});

	it("3. recallMessageContentBuilder emits clean greetings without phantom clinic or empty quotes", () => {
		const categories = ["hygiene", "implants", "orthodontics", "endodontics"] as const;
		const channels = ["sms", "telegram", "whatsapp"] as const;

		for (const category of categories) {
			for (const channel of channels) {
				const emptyMsg = buildRecallMessageContent({ ...SAMPLE_RECALL, category }, channel, "");
				assert.equal(emptyMsg.includes(PHANTOM_CLINIC), false, `${channel}/${category} leaked phantom`);
				assert.equal(emptyMsg.includes("«»"), false, `${channel}/${category} leaked empty quotes`);
				assert.equal(/\n\.\s/.test(emptyMsg), false, `${channel}/${category} leaked orphan dot line`);
				assert.equal(/!\n\n\.\s/.test(emptyMsg), false);

				const filledMsg = buildRecallMessageContent({ ...SAMPLE_RECALL, category }, channel, REAL_CLINIC);
				assert.ok(filledMsg.includes(REAL_CLINIC), `${channel}/${category} must include real clinicName`);
			}
		}
	});

	it("4. doctorPayslipMessengerExporter & payrollCatalogData omit empty 'Клиника:' line and phantom name", () => {
		const calc = calculateDoctorPayrollFromOrders([], SAMPLE_DOCTOR);
		const emptyMsg = generateDoctorPayslipMessengerText(calc, SAMPLE_DOCTOR);
		assert.equal(emptyMsg.includes(PHANTOM_CLINIC), false);
		assert.equal(emptyMsg.includes("Клиника:"), false);

		const filledMsg = generateDoctorPayslipMessengerText(calc, SAMPLE_DOCTOR, REAL_CLINIC);
		assert.ok(filledMsg.includes(`Клиника: ${REAL_CLINIC}`));

		const emptyHtml = generateDoctorPayslipA5Html(calc, SAMPLE_DOCTOR);
		assert.equal(emptyHtml.includes(PHANTOM_CLINIC), false);
		assert.equal(emptyHtml.includes("·  ·"), false);
		assert.ok(emptyHtml.includes("РАСЧЕТНЫЙ ЛИСТОК ЗА ПЕРИОД · Ст. 136 ТК РФ"));

		const filledHtml = generateDoctorPayslipA5Html(calc, SAMPLE_DOCTOR, REAL_CLINIC);
		assert.ok(filledHtml.includes(`РАСЧЕТНЫЙ ЛИСТОК ЗА ПЕРИОД · ${REAL_CLINIC} · Ст. 136 ТК РФ`));

		const emptyDirectMsg = generateDoctorPayslipMessengerTextFromExporter({
			doctorId: SAMPLE_DOCTOR.id,
			doctorName: SAMPLE_DOCTOR.name,
			specialtyTitleRu: SAMPLE_DOCTOR.specialtyTitleRu,
			periodLabelRu: "Октябрь 2026",
			totalGrossRevenueKop: 0,
			totalLabDeductionsKop: 0,
			totalMaterialDeductionsKop: 0,
			totalNetBaseKop: 0,
			totalRefundDeductionsKop: 0,
			totalRefundClawbackKop: 0,
			refundedServicesCount: 0,
			stornoItems: [],
			warrantyServicesCount: 0,
			baseCommissionPercent: 30,
			earnedBaseCommissionKop: 0,
			kpiBonusPercent: 0,
			kpiBonusEarnedKop: 0,
			kpiTierBadgeRu: "Штатный",
			earnedRetailCommissionKop: 0,
			grossPayoutBeforeTaxKop: 0,
			ndfl13TaxKop: 0,
			netPayoutToDoctorKop: 0,
			minimumGuaranteeApplied: false,
			manualAdjustmentKop: 0,
			serviceCount: 0,
		});
		assert.equal(emptyDirectMsg.includes(PHANTOM_CLINIC), false);
		assert.equal(emptyDirectMsg.includes("Клиника:"), false);
	});

	it("5. generateEndoCardPrintHtml omits empty clinic div and keeps real clinic name", () => {
		const emptyHtml = generateEndoCardPrintHtml({
			clinicName: "   ",
			clinicPhone: "",
			patientName: "Пациент",
			doctorName: "Врач",
			toothNumber: 46,
			toothAnatomicalName: "Моляр",
			stageStamp: "COMPLETED",
			canals: [],
			irrigation: "NaOCl 3%",
			rotarySystem: "NiTi",
			radiologyControl: "RVG",
			protocolText: "Протокол",
			totalRubles: 1000,
		});
		assert.equal(emptyHtml.includes(PHANTOM_CLINIC), false);
		assert.equal(emptyHtml.includes('<div class="clinic">'), false);
		assert.equal(emptyHtml.includes(" • "), false);

		const filledHtml = generateEndoCardPrintHtml({
			clinicName: REAL_CLINIC,
			clinicPhone: "+79991112233",
			patientName: "Пациент",
			doctorName: "Врач",
			toothNumber: 46,
			toothAnatomicalName: "Моляр",
			stageStamp: "COMPLETED",
			canals: [],
			irrigation: "NaOCl 3%",
			rotarySystem: "NiTi",
			radiologyControl: "RVG",
			protocolText: "Протокол",
			totalRubles: 1000,
		});
		assert.ok(filledHtml.includes(`<div class="clinic">${REAL_CLINIC} • Тел: +79991112233</div>`));
	});

	it("6. cbctExportEngine, cbctReportHtmlTemplate, nerveProtocolFormatter & implantPdfReportBuilder omit phantom name", async () => {
		const emptyReport = buildCbctReportData({
			patientName: "Пациент",
			targetToothFdi: 46,
			implantPose: SAMPLE_IMPLANT_POSE,
			mischResult: SAMPLE_MISCH,
			huSampling: SAMPLE_HU,
			nerveSafety: SAMPLE_NERVE,
		});
		assert.equal(emptyReport.patient.clinicName, "");
		const emptyHtml = renderCbctReportHtml(emptyReport);
		assert.equal(emptyHtml.includes(PHANTOM_CLINIC), false);
		assert.equal(emptyHtml.includes('<div class="clinic-title">'), false);

		const filledReport = buildCbctReportData({
			patientName: "Пациент",
			clinicName: REAL_CLINIC,
			targetToothFdi: 46,
			implantPose: SAMPLE_IMPLANT_POSE,
			mischResult: SAMPLE_MISCH,
			huSampling: SAMPLE_HU,
			nerveSafety: SAMPLE_NERVE,
		});
		const filledHtml = renderCbctReportHtml(filledReport);
		assert.ok(filledHtml.includes(`<div class="clinic-title">${REAL_CLINIC}</div>`));

		const mockVolume = {
			dimensions: { width: 16, height: 16, depth: 16 },
			spacingMm: { x: 0.4, y: 0.4, z: 0.4 },
			originMm: { x: 0, y: 0, z: 0 },
			physicalSizeMm: { x: 6.4, y: 6.4, z: 6.4 },
			voxels: new Int16Array(16 * 16 * 16),
			dataRange: { min: -1000, max: 3000 },
			metadata: { patientName: "Test" },
		};
		const snaps = await generateSynchronizedReportSnapshots({
			volume: mockVolume as Parameters<typeof generateSynchronizedReportSnapshots>[0]["volume"],
			crosshairMm: { x: 3.2, y: 3.2, z: 3.2 },
			targetToothFdi: 46,
		});
		assert.ok(snaps.axial.dataUrl.startsWith("data:image/png;base64,"));

		const emptyAudit = performCbctPlanningAudit({
			toothFdi: 46,
			implantPose: SAMPLE_IMPLANT_POSE,
			canal: SAMPLE_CANAL,
			huSampling: SAMPLE_HU,
		});
		assert.equal(emptyAudit.form043DiaryText.includes(PHANTOM_CLINIC), false);
		assert.equal(emptyAudit.form043DiaryText.includes("Клиника:"), false);

		const filledAudit = performCbctPlanningAudit({
			toothFdi: 46,
			implantPose: SAMPLE_IMPLANT_POSE,
			canal: SAMPLE_CANAL,
			huSampling: SAMPLE_HU,
			clinicName: REAL_CLINIC,
		});
		assert.ok(filledAudit.form043DiaryText.includes(`Клиника: ${REAL_CLINIC}`));

		// Capture printed HTML from exportPdfImplantReport
		const prevWin = Reflect.get(globalThis, "window");
		const prevDoc = Reflect.get(globalThis, "document");
		let printedHtml = "";
		const fakeFrame = {
			id: "",
			tabIndex: 0,
			style: {},
			parentNode: { appendChild: () => ({}) },
			setAttribute: () => {},
			remove: () => {},
			contentWindow: {
				document: {
					open() {},
					write(chunk: string) {
						printedHtml += chunk;
					},
					close() {},
				},
				focus() {},
				print() {},
				addEventListener() {},
			},
		};
		const fakeDoc = {
			body: { appendChild: () => ({}) },
			getElementById: () => null,
			createElement: () => fakeFrame,
		};
		Reflect.set(globalThis, "document", fakeDoc);
		Reflect.set(globalThis, "window", { document: fakeDoc, open: () => null });
		try {
			exportPdfImplantReport({
				targetTooth: 46,
				currentImplantPose: SAMPLE_IMPLANT_POSE,
				currentCanal: SAMPLE_CANAL,
				huSamplingResult: SAMPLE_HU,
				patientDisplayName: "Пациент",
				mischClassification: SAMPLE_MISCH,
				nerveAuditResult: SAMPLE_NERVE,
			});
			assert.equal(printedHtml.includes(PHANTOM_CLINIC), false);
			assert.equal(printedHtml.includes("Клиника:"), false);

			printedHtml = "";
			exportPdfImplantReport({
				targetTooth: 46,
				currentImplantPose: SAMPLE_IMPLANT_POSE,
				currentCanal: SAMPLE_CANAL,
				huSamplingResult: SAMPLE_HU,
				patientDisplayName: "Пациент",
				mischClassification: SAMPLE_MISCH,
				nerveAuditResult: SAMPLE_NERVE,
				clinicName: REAL_CLINIC,
			});
			assert.ok(printedHtml.includes(REAL_CLINIC));
		} finally {
			if (prevWin === undefined) Reflect.deleteProperty(globalThis, "window");
			else Reflect.set(globalThis, "window", prevWin);
			if (prevDoc === undefined) Reflect.deleteProperty(globalThis, "document");
			else Reflect.set(globalThis, "document", prevDoc);
		}
	});

	it("7. emergencyRescueEngine omits phantom name & empty parens/br and preserves real name", () => {
		const emptyNotice = formatEmergencyRelativeNotice({
			clinicName: "",
			clinicAddress: "",
			clinicPhone: "",
			cabinetNumber: "1",
			patientName: "Пациент",
			scenarioTitleRu: "Обморок",
			doctorFullName: "",
		});
		assert.equal(emptyNotice.includes(PHANTOM_CLINIC), false);
		assert.equal(emptyNotice.includes("()"), false);
		assert.equal(emptyNotice.includes("«»"), false);
		assert.ok(emptyNotice.startsWith("Экстренное сообщение:\n"));

		const filledNotice = formatEmergencyRelativeNotice({
			clinicName: REAL_CLINIC,
			clinicAddress: "ул. Мира, 1",
			clinicPhone: "+7999",
			cabinetNumber: "1",
			patientName: "Пациент",
			scenarioTitleRu: "Обморок",
			doctorFullName: "Врач",
		});
		assert.ok(filledNotice.startsWith(`Экстренное сообщение (клиника «${REAL_CLINIC}»):\n`));

		const emptyWall = generateEmergencyWallMemoHtml({
			clinicName: "   ",
			clinicAddress: "ул. Мира, 1",
		});
		assert.equal(emptyWall.includes(PHANTOM_CLINIC), false);
		assert.equal(emptyWall.includes('<div class="card"><br>'), false);

		const filledWall = generateEmergencyWallMemoHtml({
			clinicName: REAL_CLINIC,
			clinicAddress: "ул. Мира, 1",
		});
		assert.ok(filledWall.includes(`<strong>${REAL_CLINIC}</strong><br>`));
	});

	it("8. consentCatalogData uses blank lines for empty clinic name and preserves deterministic integrity hash", () => {
		assert.equal(DEFAULT_CLINIC_REQUISITES.name, "");
		const emptyCtx: DocumentLegalContext = {
			clinic: DEFAULT_CLINIC_REQUISITES,
			patient: { fullName: "Тестов Т.Т.", birthDate: "01.01.1990", passport: "", address: "", phone: "" },
			doctor: { fullName: "Врач Т.Т.", specialty: "Терапевт" },
			documentNumber: "Б-1",
			documentDate: "15.10.2026",
			taxYear: 2026,
			services: [],
			totalAmountKopecks: 0,
		};
		const builders = [
			generateContractTemplate,
			generateIntakePackageTemplate,
			generateStandalonePdnConsentTemplate,
			generateEgiszRefusalTemplate,
			generateActTemplate,
			generateTaxCertificateTemplate,
			generateCardExtractTemplate,
		];
		for (const builder of builders) {
			const emptyOut = builder(emptyCtx);
			assert.equal(emptyOut.includes(PHANTOM_CLINIC), false);
			assert.ok(emptyOut.includes("________________"));

			const realOut = builder({
				...emptyCtx,
				clinic: { ...DEFAULT_CLINIC_REQUISITES, name: REAL_CLINIC },
			});
			assert.ok(realOut.includes(REAL_CLINIC));
		}

		// Integrity hash format remains untouched
		const h1 = computeConsentIntegrityHash("therapy", "Иванов", "15.10.2026", "SIG");
		const h2 = computeConsentIntegrityHash("therapy", "Иванов", "15.10.2026", "SIG");
		assert.equal(h1, h2);
		assert.ok(h1.startsWith("DENTE-SSOT-"));
	});

	it("9. acquiringReconciliation omits leading pipe when clinicName is blank", () => {
		const report = reconcileAcquiringWithKkt([], []);
		const emptyHtml = generateAcquiringReconciliationPrintHtml(report, {
			clinicName: "  ",
			shiftNumber: 7,
			reconciliationDate: "2026-10-15",
		});
		assert.equal(emptyHtml.includes(PHANTOM_CLINIC), false);
		assert.equal(emptyHtml.includes('<div class="subtitle"> |'), false);
		assert.ok(emptyHtml.includes('<div class="subtitle">Смена № 7 | Терминал: — | Дата: 2026-10-15</div>'));

		const filledHtml = generateAcquiringReconciliationPrintHtml(report, {
			clinicName: REAL_CLINIC,
			shiftNumber: 7,
			reconciliationDate: "2026-10-15",
		});
		assert.ok(filledHtml.includes(`<div class="subtitle">${REAL_CLINIC} | Смена № 7 |`));
	});

	it("10. CashShiftClosingModal, PediatricParentMemoModal & RadiologyReferralModal emit zero phantom clinic name", () => {
		const shiftEmptyHtml = renderToStaticMarkup(
			React.createElement(CashShiftClosingModal, {
				isOpen: true,
				onClose: () => {},
				shiftNumber: 5,
				cashierFullName: "Кассир Анна",
				incomeCashRub: 1000,
			}),
		);
		assert.equal(shiftEmptyHtml.includes(PHANTOM_CLINIC), false);
		assert.equal(shiftEmptyHtml.includes("• </"), false);
		assert.equal(shiftEmptyHtml.includes("Кассир Анна • <"), false);
		assert.ok(shiftEmptyHtml.includes("Смена №5 • Кассир Анна"));

		const shiftFilledHtml = renderToStaticMarkup(
			React.createElement(CashShiftClosingModal, {
				isOpen: true,
				onClose: () => {},
				shiftNumber: 5,
				cashierFullName: "Кассир Анна",
				clinicLegalName: REAL_CLINIC,
				incomeCashRub: 1000,
			}),
		);
		assert.ok(shiftFilledHtml.includes(`Смена №5 • Кассир Анна • ${REAL_CLINIC}`));

		const pediatricEmptyHtml = renderToStaticMarkup(
			React.createElement(PediatricParentMemoModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Ребёнок Тест",
			}),
		);
		assert.equal(pediatricEmptyHtml.includes(PHANTOM_CLINIC), false);

		const referralEmptyHtml = renderToStaticMarkup(
			React.createElement(RadiologyReferralModal, {
				isOpen: true,
				onClose: () => {},
				patient: { fullName: "Тест Пациент" },
			}),
		);
		assert.equal(referralEmptyHtml.includes(PHANTOM_CLINIC), false);

		const referralFilledHtml = renderToStaticMarkup(
			React.createElement(RadiologyReferralModal, {
				isOpen: true,
				onClose: () => {},
				patient: { fullName: "Тест Пациент" },
				clinicName: REAL_CLINIC,
			}),
		);
		assert.ok(referralFilledHtml.includes(REAL_CLINIC));
	});
});
