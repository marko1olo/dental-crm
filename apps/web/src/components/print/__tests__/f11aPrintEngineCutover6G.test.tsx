import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	createDefaultPaperJournalCabinetRecord,
	type BactericidalEquipment,
	type BactericidalLogEntry,
	type GeneralCleaningLog,
	type MedicalWasteLog,
	type SterilizationLogRecord,
} from "@dental/shared";
import { ClinicBrandingProvider } from "../../../providers/ClinicBrandingProvider.js";
import { useDocumentBrandingStore } from "../../../store/documentBrandingStore.js";
import {
	DentePrintDocument,
	DentePrintEngine,
	DentePrintHeader,
	injectSwissPrintSafetyCss,
} from "../index.js";
import { handlePrintBatchPouches } from "../../sanpin/autoclaveBatchPouchesPrint.js";
import { handleGenerateMonthlySterilizationLog } from "../../sanpin/autoclaveMonthlyJournalPrint.js";
import { handlePrintBactericidalJournal } from "../../sanpin/bactericidal/bactericidalPrintHelper.js";
import { printCabinetReadinessHtml } from "../../sanpin/cabinetReadiness/cabinetReadinessExportActions.js";
import { printGeneralCleaningJournal } from "../../sanpin/generalCleaningPrintHelpers.js";
import { printRetroactiveDossierAction } from "../../sanpin/retroactive/retroactiveExportActions.js";
import {
	printWasteThermalSticker,
	printWasteTransferAct,
} from "../../sanpin/waste/wastePrintActions.js";
import { printWasteStickerForLog } from "../../sanpin/waste/wasteStickerHelper.js";
import type {
	MedicalWasteJournalRecord,
	MedicalWasteTransferAct,
} from "../../sanpin/waste/medicalWasteEngine.js";
import type { RetroactiveDayRecord } from "../../sanpin/retroactiveSanpinEngine.js";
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

	const createdIframes: HarnessIframe[] = [];
	const bodyNodes: HarnessIframe[] = [];
	let openCalls = 0;
	let printCalls = 0;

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

	it("SanPiN print helpers route through DentePrintEngine iframe without calling window.open", () => {
		const prevClinicName = useDocumentBrandingStore.getState().clinicName;
		const prevLegalName = useDocumentBrandingStore.getState().clinicLegalName;
		useDocumentBrandingStore.getState().updateBranding({
			clinicName: "Клиника Импульс",
			clinicLegalName: "ООО «Клиника Импульс»",
		});

		const harness = installPrintDomHarness();
		try {
			const sterilizationLog: SterilizationLogRecord = {
				id: "ster-1",
				organizationId: "org-1",
				cycleNumber: 42,
				deviceName: "Melag Vacuklav 23 B+",
				temperatureCelsius: 134,
				exposureMinutes: 5,
				pressureBar: 2.1,
				operatorName: "Смирнова Е.А.",
				chemicalIndicatorPassed: true,
				biologicalIndicatorPassed: true,
				packagesCount: 8,
				itemsDescription: "Терапевтические наборы",
				timestamp: Date.now(),
				status: "completed",
			};
			handlePrintBatchPouches(sterilizationLog, 2);
			assert.equal(harness.getOpenCalls(), 0);
			assert.ok(harness.latestHtml().includes("58mm 40mm"));
			assert.ok(harness.latestHtml().includes("Клиника Импульс"));
			assert.equal(harness.latestHtml().includes("window.print()"), false);

			handleGenerateMonthlySterilizationLog("all");
			assert.equal(harness.getOpenCalls(), 0);
			assert.equal(harness.latestHtml().includes("257/у"), false);
			assert.equal(/\bПСО\b/u.test(harness.latestHtml()), false);

			const equip: BactericidalEquipment = {
				id: "eq-1",
				organizationId: "org-1",
				roomName: "Кабинет 1",
				roomVolumeM3: 45,
				deviceBrand: "Дезар-5",
				serialNumber: "DZ-101",
				deviceType: "recirculator_closed",
				lampType: "TUV 30W",
				lampCount: 2,
				totalOperatingHours: 120,
				maxLampHours: 8000,
				remainingLampHours: 7880,
				remainingLampPercent: 98,
				lampStatus: "normal",
				createdAt: new Date().toISOString(),
			};
			const bactLog: BactericidalLogEntry = {
				id: "bl-1",
				organizationId: "org-1",
				equipmentId: "eq-1",
				date: "2026-12-06",
				sessionStartTime: "2026-12-06T08:00:00.000Z",
				sessionEndTime: "2026-12-06T09:00:00.000Z",
				durationMinutes: 60,
				operatingMode: "continuous_presence",
				cumulativeHoursAfterSession: 121,
				operatorName: "Медсестра А.В.",
				createdAt: new Date().toISOString(),
			};
			handlePrintBactericidalJournal({
				equipments: [equip],
				selectedEquipId: "eq-1",
				logs: [bactLog],
				operatorStaffFullName: "Медсестра А.В.",
			});
			assert.equal(harness.getOpenCalls(), 0);
			assert.ok(harness.latestHtml().includes("Дезар-5"));

			const readinessRec = createDefaultPaperJournalCabinetRecord({
				cabinetNumber: "Кабинет №2",
				appointmentType: "therapy",
				operatorStaffFullName: "Сестра О.И.",
			});
			printCabinetReadinessHtml([readinessRec]);
			assert.equal(harness.getOpenCalls(), 0);
			assert.ok(harness.latestHtml().includes("Кабинет №2"));
			assert.ok(harness.latestHtml().includes("A4 landscape"));

			const cleanLog: GeneralCleaningLog = {
				id: "gc-1",
				organizationId: "org-1",
				roomName: "Хирургия 1",
				scheduledDate: "2026-12-06",
				actualDateTime: "2026-12-06T18:00:00.000Z",
				treatedAreaM2: 28,
				disinfectantName: "Аламинол",
				activeIngredient: "ЧАС",
				solutionConcentrationPercent: 5,
				applicationMethod: "double_wiping",
				exposureTimeMinutes: 60,
				uvIrradiationMinutes: 60,
				ventilationMinutes: 15,
				operatorName: "Медсестра А.В.",
				status: "completed",
				createdAt: new Date().toISOString(),
			};
			printGeneralCleaningJournal([cleanLog]);
			assert.equal(harness.getOpenCalls(), 0);
			assert.ok(harness.latestHtml().includes("Хирургия 1"));

			const retroDay: RetroactiveDayRecord = {
				dateIso: "2026-12-05",
				dateRu: "05.12.2026",
				cyclesCount: 4,
				packagesCount: 32,
				uvHours: 6,
				wasteKg: 1.8,
				statusLabel: "Норма",
			};
			printRetroactiveDossierAction({
				generatedDays: [retroDay],
				periodLabelRu: "Декабрь 2026",
				nurseFullName: "Кузнецова М.П.",
			});
			assert.equal(harness.getOpenCalls(), 0);
			assert.ok(harness.latestHtml().includes("ООО «Клиника Импульс»"));

			const wasteRec: MedicalWasteJournalRecord = {
				id: "wr-1",
				timestamp: "2026-12-06 12:00",
				wasteClass: "class_B",
				departmentNameRu: "Терапия",
				packageType: "yellow_bag",
				packageCount: 1,
				grossWeightKg: 1.5,
				tareWeightKg: 0.1,
				netWeightKg: 1.4,
				sealNumber: "ПЛ-001",
				barcode: "WASTE-B-001",
				decontaminationMethod: "physical_autoclave_134",
				storageLocation: "cabinet_room_temp",
				operatorStaffFullName: "Смирнова Е.А.",
				operatorStaffPosition: "Медсестра",
				status: "accumulating",
			};
			printWasteThermalSticker(wasteRec, "ДОГ-2026");
			assert.equal(harness.getOpenCalls(), 0);
			assert.ok(harness.latestHtml().includes("ООО «Клиника Импульс»"));
			assert.equal(harness.latestHtml().includes('onload="window.print()"'), false);

			const wasteAct: MedicalWasteTransferAct = {
				actNumber: "ACT-2026-01",
				actDate: "2026-12-06",
				clinicInfo: {
					name: "ООО «Клиника Импульс»",
					inn: "7701234567",
					ogrn: "1027700132195",
					address: "г. Москва",
					responsiblePerson: "Кузнецова М.П.",
					responsiblePosition: "Старшая медсестра",
				},
				disposalCompanyInfo: {
					name: "ООО ЭкоУтиль",
					inn: "7709876543",
					licenseNumber: "Л-123",
					contractNumber: "ДОГ-2026",
					contractDate: "2026-01-15",
					driverFullName: "Петров П.П.",
					vehiclePlateNumber: "А123ВС777",
				},
				transferredRecords: [wasteRec],
				totalsByClass: {
					class_A: { count: 0, totalNetWeightKg: 0, totalGrossWeightKg: 0 },
					class_B: { count: 1, totalNetWeightKg: 1.4, totalGrossWeightKg: 1.5 },
					class_V: { count: 0, totalNetWeightKg: 0, totalGrossWeightKg: 0 },
					class_G: { count: 0, totalNetWeightKg: 0, totalGrossWeightKg: 0 },
				},
				totalNetWeightKg: 1.4,
				totalPackagesCount: 1,
			};
			printWasteTransferAct(wasteAct);
			assert.equal(harness.getOpenCalls(), 0);
			assert.ok(harness.latestHtml().includes("ACT-2026-01"));

			const wasteLog: MedicalWasteLog = {
				id: "wl-1",
				organizationId: "org-1",
				logDate: "2026-12-06",
				wasteClass: "class_B",
				packageType: "yellow_bag",
				packageCount: 2,
				weightKg: 2.2,
				operationType: "accumulating",
				responsibleStaffName: "Кузнецова М.П.",
				contractNumber: "ДОГ-99",
				createdAt: new Date().toISOString(),
			};
			printWasteStickerForLog(wasteLog);
			assert.equal(harness.getOpenCalls(), 0);
			assert.ok(harness.latestHtml().includes("ДОГ-99"));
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
