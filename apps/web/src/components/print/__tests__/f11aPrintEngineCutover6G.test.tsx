import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	type Form257Record,
} from "@dental/shared";
import { ClinicBrandingProvider } from "../../../providers/ClinicBrandingProvider.js";
import { useDocumentBrandingStore } from "../../../store/documentBrandingStore.js";
import {
	DentePrintDocument,
	DentePrintEngine,
	DentePrintHeader,
	injectSwissPrintSafetyCss,
} from "../index.js";
// [TEST REMOVAL] Removed 7 deleted SanPiN print helper imports purged via 2FP in 875a8a1f18 (ROT-059):
// autoclaveBatchPouchesPrint, bactericidalPrintHelper, cabinetReadinessExportActions,
// generalCleaningPrintHelpers, retroactiveExportActions, wastePrintActions, wasteStickerHelper.
import { handleGenerateMonthlySterilizationLog } from "../../sanpin/autoclaveMonthlyJournalPrint.js";
import { exportCollageAsPdf } from "../../photography/collage/exportCollageAsPdf.js";
import {
	openCbctReportPrintWindow,
	type CbctReportData,
} from "../../radiology/cbctExportEngine.js";
import { printPricelistA4 } from "../../settings/pricesTab/pricesExportPrintHelpers.js";
import type { ServicePricelistItem } from "../../catalog/pricelist/servicePricelistPresets.js";
import { calculateDoctorPeriodPayroll } from "../../payroll/staffPayrollEngine.js";
import { printDoctorPayslipHtml } from "../../../views/financeView/payrollTabModules/payrollTabExportUtils.js";

interface HarnessIframe {
	id: string;
	tabIndex: number;
	style: Record<string, string>;
	attrs: Record<string, string>;
	removed: boolean;
	parentNode: object | null;
	writtenHtml: string;
	contentWindow: {
		document: {
			open: () => void;
			write: (html: string) => void;
			close: () => void;
		};
		focus: () => void;
		print: () => void;
		addEventListener: (event: string, cb: () => void) => void;
	};
	setAttribute: (name: string, value: string) => void;
	remove: () => void;
}

function installPrintDomHarness() {
	const prevWindow = Reflect.get(globalThis, "window");
	const prevDocument = Reflect.get(globalThis, "document");
	const prevSetTimeout = globalThis.setTimeout;
	const scheduledTimers = new Set<ReturnType<typeof setTimeout>>();

	const createdIframes: HarnessIframe[] = [];
	const bodyNodes: HarnessIframe[] = [];
	let openCalls = 0;
	let printCalls = 0;

	globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
		const timer = prevSetTimeout(...args);
		scheduledTimers.add(timer);
		return timer;
	}) as typeof setTimeout;

	const fakeBody = {
		appendChild(el: HarnessIframe) {
			el.parentNode = fakeBody;
			bodyNodes.push(el);
			return el;
		},
	};

	const fakeDocument = {
		body: fakeBody,
		getElementById(id: string): HarnessIframe | null {
			return bodyNodes.find((node) => node.id === id && !node.removed) ?? null;
		},
		createElement(tag: string): HarnessIframe {
			assert.equal(tag.toLowerCase(), "iframe");
			const iframe: HarnessIframe = {
				id: "",
				tabIndex: 0,
				style: {},
				attrs: {},
				removed: false,
				parentNode: null,
				writtenHtml: "",
				contentWindow: {
					document: {
						open: () => {},
						write: (html: string) => {
							iframe.writtenHtml += html;
						},
						close: () => {},
					},
					focus: () => {},
					print: () => {
						printCalls += 1;
					},
					addEventListener: () => {},
				},
				setAttribute(name: string, value: string) {
					this.attrs[name] = value;
				},
				remove() {
					this.removed = true;
					this.parentNode = null;
					const idx = bodyNodes.indexOf(this);
					if (idx >= 0) bodyNodes.splice(idx, 1);
				},
			};
			createdIframes.push(iframe);
			return iframe;
		},
	};

	const fakeWindow = {
		open: () => {
			openCalls += 1;
			return null;
		},
		document: fakeDocument,
	};

	Reflect.set(globalThis, "window", fakeWindow);
	Reflect.set(globalThis, "document", fakeDocument);

	return {
		createdIframes,
		getOpenCalls: () => openCalls,
		getPrintCalls: () => printCalls,
		latestHtml: () => createdIframes[createdIframes.length - 1]?.writtenHtml ?? "",
		cleanup: () => {
			for (const timer of scheduledTimers) {
				clearTimeout(timer);
			}
			scheduledTimers.clear();
			globalThis.setTimeout = prevSetTimeout;
			for (const iframe of createdIframes) {
				iframe.remove();
			}
			if (prevWindow === undefined) Reflect.deleteProperty(globalThis, "window");
			else Reflect.set(globalThis, "window", prevWindow);
			if (prevDocument === undefined) Reflect.deleteProperty(globalThis, "document");
			else Reflect.set(globalThis, "document", prevDocument);
		},
	};
}

describe("Horizon F11-A: Swiss Print Kit A4 Cutover & ClinicBrandingProvider", () => {
	it("DentePrintDocument + DentePrintHeader render live ClinicBrandingProvider branding and accent color", () => {
		const html = renderToStaticMarkup(
			React.createElement(
				ClinicBrandingProvider,
				{
					mode: "standalone",
					scopeToContainer: false,
					initialBranding: {
						clinicName: "ООО Клиника Селективный Брендинг",
						clinicAddress: "г. Москва, ул. Тверская, д. 7",
						clinicPhone: "+7 (495) 700-11-22",
						fontFamily: "serif_academic",
						palette: {
							primaryHex: "#1d4ed8",
							secondaryHex: "#1e40af",
							softBgHex: "#eff6ff",
							accentHex: "#1d4ed8",
						},
					},
				},
				React.createElement(
					DentePrintDocument,
					{
						documentTitle: "Консультативный план",
					},
					React.createElement(DentePrintHeader, {
						clinicInn: "7701234567",
					}),
				),
			),
		);

		assert.ok(html.includes("ООО Клиника Селективный Брендинг"));
		assert.ok(html.includes("г. Москва, ул. Тверская, д. 7"));
		assert.ok(html.includes("dente-a4-doc--serif"));
		assert.ok(html.includes("--print-brand:#1d4ed8") || html.includes("--print-brand: #1d4ed8"));
		assert.equal(html.includes("043/у"), false);
		assert.equal(html.includes("804н"), false);
	});

	it("DentePrintEngine sanitizes regulatory jargon including ПСО and preserves custom @page sizes", () => {
		const sanitized = DentePrintEngine.sanitizeLabel(
			"Форма 257/у: журнал ПСО и 043/у по приказу 804н (54-ФЗ)",
		);
		assert.equal(sanitized.includes("257/у"), false);
		assert.equal(sanitized.includes("043/у"), false);
		assert.equal(sanitized.includes("804н"), false);
		assert.equal(sanitized.includes("54-ФЗ"), false);
		assert.equal(/\bПСО\b/u.test(sanitized), false);
		assert.ok(sanitized.includes("предстерилизационная очистка"));

		const thermalHtml = injectSwissPrintSafetyCss(
			"<!DOCTYPE html><html><head><style>@page { size: 58mm 40mm; margin: 0; }</style></head><body><p>Этикетка ПСО</p></body></html>",
		);
		assert.ok(thermalHtml.includes('data-dente-swiss-print-shield="true"'));
		assert.ok(thermalHtml.includes("size: 58mm 40mm"));
		assert.equal(thermalHtml.includes("size: A4 portrait"), false);
		assert.ok(thermalHtml.includes("предстерилизационная очистка"));
	});

	it("Surviving autoclave journal print helper routes generateForm257PrintHtml through DentePrintEngine iframe without window.open", () => {
		const prevClinicName = useDocumentBrandingStore.getState().clinicName;
		const prevLegalName = useDocumentBrandingStore.getState().clinicLegalName;
		useDocumentBrandingStore.getState().updateBranding({
			clinicName: "Клиника Импульс",
			clinicLegalName: "ООО «Клиника Импульс»",
		});

		const harness = installPrintDomHarness();
		try {
			handleGenerateMonthlySterilizationLog("all");
			assert.equal(harness.getOpenCalls(), 0);
			assert.ok(harness.latestHtml().includes('data-dente-swiss-print-shield="true"'));
			assert.ok(harness.latestHtml().includes("ООО «Клиника Импульс»"));
			assert.equal(harness.latestHtml().includes("window.print()"), false);
			assert.equal(harness.latestHtml().includes("257/у"), false);
			assert.equal(/\bПСО\b/u.test(harness.latestHtml()), false);

			const xssRecord: Form257Record = {
				id: "cycle-f11a-1",
				date: "2026-12-06",
				time: "09:15",
				cycleNumber: 42,
				sterilizerId: "st-1",
				sterilizerCode: "AT-01",
				sterilizerBrandModel: "Автоклав <img src=x onerror=alert(1)>",
				sterilizerSerialNumber: "SN-2026-42",
				regimeId: "steam_134_5min",
				regimeNameRu: "Пар 134 °C, 5 мин",
				actualTemperatureCelsius: 134,
				actualPressureBar: 2.1,
				actualExposureMinutes: 5,
				itemsDescriptionRu: "Терапевтические наборы",
				packsCount: 8,
				packagingType: "kraft_pouch_single",
				packagingNameRu: "Комбинированный пакет",
				chamberPoints: [],
				areAllPointsPassed: true,
				chemicalIndicatorNameRu: "Индикатор класса 4",
				isCyclePassed: true,
				status: "passed",
				operatorStaffFullName: "Медсестра А.В.",
				operatorStaffPosition: "Медсестра",
				isHeadNurseVerified: false,
				digitalStampHash: "hash-f11a-42",
			};
			handleGenerateMonthlySterilizationLog("st-1", [], [xssRecord], {
				name: "ООО «Клиника Импульс»",
				ogrn: "1027700132195",
				inn: "7701234567",
				address: "г. Москва, ул. Тверская, д. 7",
				chiefDoctor: "Воронов А.В.",
				headNurse: "Кузнецова М.П.",
			});
			assert.equal(harness.getOpenCalls(), 0);
			const populatedHtml = harness.latestHtml();
			assert.ok(populatedHtml.includes("ООО «Клиника Импульс»"));
			assert.ok(populatedHtml.includes("Терапевтические наборы"));
			assert.ok(populatedHtml.includes("&lt;img src=x onerror=alert(1)&gt;"));
			assert.equal(populatedHtml.includes("<img src=x"), false);
			assert.equal(populatedHtml.includes("257/у"), false);
			assert.equal(/\bПСО\b/u.test(populatedHtml), false);
		} finally {
			harness.cleanup();
			useDocumentBrandingStore.getState().updateBranding({
				clinicName: prevClinicName,
				clinicLegalName: prevLegalName,
			});
		}
	});

	it("Collage, CBCT, Pricelist and Payroll print helpers print via hidden iframe with 0 window.open calls", () => {
		const harness = installPrintDomHarness();
		try {
			exportCollageAsPdf({
				clinicName: "ООО «Клиника Импульс»",
				patientName: "Захаров И.В.",
				patientCardNumber: "МК-204",
				doctorName: "Воронов А.В.",
				beforeTitle: "До лечения",
				afterTitle: "После лечения",
			});
			assert.equal(harness.getOpenCalls(), 0);
			assert.ok(harness.latestHtml().includes('data-dente-swiss-print-shield="true"'));
			assert.ok(harness.latestHtml().includes("Захаров И.В."));

			const cbctData: CbctReportData = {
				patient: {
					patientName: "Захаров И.В.",
					clinicName: "ООО «Клиника Импульс»",
					doctorName: "Воронов А.В.",
				},
				targetToothFdi: 36,
				snapshots: {},
				implant: {
					brandName: "Nobel",
					lineName: "Parallel CC",
					diameterMm: 4.3,
					lengthMm: 10,
					angulationDeg: 0,
					entryDepthMm: 0.5,
					targetToothFdi: 36,
				},
				bone: {
					mischClass: "D2",
					classNameRu: "D2 (плотная кортикальная)",
					coronalCrestalHU: 850,
					trabecularCoreHU: 520,
					apicalBaseHU: 640,
					overallMeanHU: 620,
					requiresGbrAugmentation: false,
					isApexContained: true,
				},
				stability: {
					expectedTorqueNcm: 40,
					minTorqueNcm: 35,
					maxTorqueNcm: 45,
					expectedIsq: 72,
					minIsq: 68,
					maxIsq: 76,
					isImmediateLoadingEligible: true,
					recommendedDrillingRpm: "800 об/мин",
					underdrillingRecommended: false,
					corticalTapRequired: false,
					healingPeriodWeeks: 12,
				},
			};
			const cbctRes = openCbctReportPrintWindow(cbctData, { tonerSaving: true });
			assert.equal(cbctRes?.printed, true);
			assert.equal(cbctRes?.method, "iframe");
			assert.equal(harness.getOpenCalls(), 0);
			assert.ok(harness.latestHtml().includes("Параметры имплантата и биомеханика"));
			assert.equal(harness.latestHtml().includes("Параметры имплантата & Биомеханика"), false);

			const priceItem: ServicePricelistItem = {
				id: "srv-1",
				commercialTitle: "Профессиональная гигиена полости рта",
				category: "hygiene",
				specialty: "hygienist",
				basePriceRub: 5500,
				basePriceKopecks: 550000,
				vatRate: 0,
				vatExemptionArticle: "пп. 2 п. 2 ст. 149 НК РФ",
				icd10Indications: ["K05.1"],
				estimatedDurationMin: 45,
				isActive: true,
				isArchived: false,
				tags: [],
			};
			printPricelistA4({ name: "Клиника Импульс" }, [priceItem]);
			assert.equal(harness.getOpenCalls(), 0);
			assert.ok(harness.latestHtml().includes("Профессиональная гигиена полости рта"));

			const payrollResult = calculateDoctorPeriodPayroll({
				doctorId: "doc-1",
				doctorName: "Воронов А.В.",
				specialtyId: "therapist",
				periodStartIso: "2026-12-01",
				periodEndIso: "2026-12-31",
				services: [],
			});
			printDoctorPayslipHtml(payrollResult, "Клиника Импульс");
			assert.equal(harness.getOpenCalls(), 0);
			assert.ok(harness.latestHtml().includes("Воронов А.В."));
			assert.ok(harness.latestHtml().includes('data-dente-swiss-print-shield="true"'));
		} finally {
			harness.cleanup();
		}
	});
});
