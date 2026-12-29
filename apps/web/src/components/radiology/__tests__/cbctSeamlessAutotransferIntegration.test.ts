/**
 * cbctSeamlessAutotransferIntegration.test.ts — Интеграционный тестовый комплекс
 * бесшовного переноса данных 3D КЛКТ в медицинскую карту (ЭМК 043/у), смету визита,
 * план лечения и наряд зуботехнической лаборатории (ЗТЛ).
 *
 * Стандарты DENTE CRM:
 * - Мандат 8b: строго <= 800 строк.
 * - Мандат 8e: Doctor Autonomy (1-клик экспорт, 0 заблокированных кнопок).
 * - Мандат 8n: Ноль советских шифров в UI («Форма 043/у» -> «Медицинская карта / Дневник приёма»).
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { setRuntimeDemoMode } from "../../../lib/demoMode";
import {
	STATUTORY_CBCT_804N,
	addCbctSurgicalToVisitFinance,
	addCbctServiceToTreatmentPlan,
	exportImplantToDiary043,
	buildImplantTreatmentPlanItem,
	type VirtualImplantSpec,
} from "../ctImplantIntegrationBridge";
import { useVisitStore } from "../../../store/visitStore";
import { useDocumentStore } from "../../../store/documentStore";
import type { DentalLabOrderData } from "../../lab/labMath";
import { buildPendingLabOrderDraftStorageKey } from "../../lab/labStorageKeys";
import { buildOrgScopedStorageKey } from "../../../lib/orgScope";
import { executeExportToLab } from "../mpr/exports/cbctReportGenerator";
import { executeExportToPlan } from "../mpr/exports/cbctTreatmentPlanExport";
import {
	consumePendingLabOrderDraft,
	getCbctPlanAttachments,
} from "../mpr/exports/cbctAttachmentMemoryStore";
import { onClinicEvent, type ClinicEventMap } from "../../../lib/clinicEventBus";

// Мокирование глобального окружения для браузерных CustomEvents и localStorage в Node.js
const mockStorage = new Map<string, string>();
const localStorageMock = {
	getItem: (k: string) => mockStorage.get(k) ?? null,
	setItem: (k: string, v: string) => mockStorage.set(k, String(v)),
	removeItem: (k: string) => mockStorage.delete(k),
	clear: () => mockStorage.clear(),
};

if (!globalThis.window) {
	const win = new EventTarget() as unknown as Window & typeof globalThis;
	// biome-ignore lint/suspicious/noExplicitAny: test mock
	(win as any).localStorage = localStorageMock;
	globalThis.window = win;
}

if (!globalThis.localStorage) {
	// biome-ignore lint/suspicious/noExplicitAny: test mock
	globalThis.localStorage = localStorageMock as any;
}

describe("CBCT Seamless Autotransfer Integration Suite", () => {
	const mockImplantSpec: VirtualImplantSpec = {
		id: "imp-test-1",
		brand: "osstem",
		brandName: "Osstem TS III SA",
		lineName: "TS III",
		diameterMm: 4.5,
		lengthMm: 10.0,
		platformDiameterMm: 4.5,
		apexDiameterMm: 3.5,
		priceKopecks: 2500000,
		articleNumber: "TS34510",
	};

	beforeEach(() => {
		setRuntimeDemoMode(true);
		mockStorage.clear();
		useVisitStore.getState().setVisitNoteForm((prev) => ({
			...prev,
			treatmentPlan: "",
			objectiveStatus: "",
		}));
		const docState = useDocumentStore.getState();
		docState.setCompletedActServicesSummary("");
		docState.setCompletedActTotalRub("0");
		docState.setTreatmentPlanStages("");
		docState.setTreatmentPlanEstimatedTotalRub("0");
	});

	afterEach(() => {
		setRuntimeDemoMode(false);
	});

	it("1. addCbctSurgicalToVisitFinance adds complete surgical suite to visit finance and dispatches event", () => {
		let capturedEventDetail: ClinicEventMap["billing:add-services-to-invoice"] | null = null;
		const unsubInvoice = onClinicEvent("billing:add-services-to-invoice", (detail) => {
			capturedEventDetail = detail;
		});

		try {
			const result = addCbctSurgicalToVisitFinance({
				patientId: "patient-101",
				toothFdi: 46,
				implantSpec: mockImplantSpec,
				ridgeHeightMm: 12.0,
				ridgeWidthMm: 8.0,
				doctorName: "Д-р Иванов И.И.",
			});

			assert.ok(result.totalRub !== null && result.totalRub > 0, "Итоговая сумма должна быть больше нуля");
			assert.ok(result.services.length >= 3, "Должно быть минимум 3 услуги (КЛКТ, имплантация, формирователь)");

			// Проверка услуг
			const codes = result.services.map((s) => s.code);
			assert.ok(codes.includes(STATUTORY_CBCT_804N.code804n), "Должна быть услуга КЛКТ (A06.07.013)");
			assert.ok(codes.includes("A16.07.054.001"), "Должна быть операция имплантации");
			assert.ok(codes.includes("A16.07.054.002"), "Должен быть формирователь десны");

			// Проверка useVisitStore (дневник визита / смета)
			const visitNote = useVisitStore.getState().visitNoteForm;
			assert.ok(visitNote.treatmentPlan.includes(STATUTORY_CBCT_804N.code804n), "Смета визита должна содержать код услуги КЛКТ");
			assert.ok(visitNote.treatmentPlan.includes("A16.07.054.001"), "Смета визита должна содержать A16.07.054.001");

			// Проверка useDocumentStore (акт выполненных работ)
			const docState = useDocumentStore.getState();
			assert.ok(docState.completedActServicesSummary.includes("A16.07.054.001"), "Акт должен содержать операцию имплантации");
			assert.strictEqual(docState.completedActTotalRub, String(result.totalRub));

			// Проверка события
			assert.notEqual(capturedEventDetail, null, "Событие billing:add-services-to-invoice должно быть отправлено");
			assert.strictEqual(capturedEventDetail?.toothNumber, 46);
			assert.strictEqual(capturedEventDetail?.source, "cbct_studio_surgery");
		} finally {
			unsubInvoice();
		}
	});

	it("2. addCbctSurgicalToVisitFinance auto-indicates lateral window sinus lift when ridge height < 5mm on maxilla", () => {
		const result = addCbctSurgicalToVisitFinance({
			patientId: "patient-102",
			toothFdi: 16, // Верхняя челюсть, область моляра/пазухи
			implantSpec: mockImplantSpec,
			ridgeHeightMm: 3.8, // Выраженная вертикальная атрофия < 5 мм
			ridgeWidthMm: 7.0,
		});

		const codes = result.services.map((s) => s.code);
		assert.ok(codes.includes("A16.07.041.001"), "Должен быть открытый латеральный синус-лифтинг при высоте < 5 мм");
		assert.ok(codes.includes("A16.07.041"), "Должна быть костная пластика Bio-Oss");
	});

	it("3. addCbctSurgicalToVisitFinance auto-indicates crestal sinus lift when ridge height 5-10mm on maxilla", () => {
		const result = addCbctSurgicalToVisitFinance({
			patientId: "patient-103",
			toothFdi: 26, // Верхняя челюсть
			implantSpec: mockImplantSpec,
			ridgeHeightMm: 7.2, // Умеренный дефицит 5-10 мм
			ridgeWidthMm: 7.5,
		});

		const codes = result.services.map((s) => s.code);
		assert.ok(codes.includes("A16.07.041.002"), "Должен быть закрытый транскрестальный синус-лифтинг при высоте 5-10 мм");
	});

	it("4. addCbctSurgicalToVisitFinance auto-indicates GBR when ridge width < 5.5mm", () => {
		const result = addCbctSurgicalToVisitFinance({
			patientId: "patient-104",
			toothFdi: 46, // Нижняя челюсть
			implantSpec: mockImplantSpec,
			ridgeHeightMm: 12.0,
			ridgeWidthMm: 4.2, // Узкий гребень < 5.5 мм
		});

		const gbrService = result.services.find((s) => s.title.includes("НКР"));
		assert.notEqual(gbrService, undefined);
		assert.equal(gbrService?.title.includes("НКР"), true);
		assert.equal(gbrService?.code, "A16.07.041");
	});

	it("5. exportImplantToDiary043 formats Form 043/u diary and dispatches SOAP protocol event", () => {
		let capturedSoapEvent: ClinicEventMap["soap:apply-protocol"] | null = null;
		const unsubSoap = onClinicEvent("soap:apply-protocol", (detail) => {
			capturedSoapEvent = detail;
		});

		try {
			const soap = exportImplantToDiary043({
				patientId: "patient-201",
				patientName: "Сидоров С.С.",
				toothFdi: 36,
				implantSpec: mockImplantSpec,
				angulationDeg: 3.5,
				ridgeHeightMm: 11.5,
				ridgeWidthMm: 7.8,
				mischClass: "D2",
				meanHU: 870,
				nerveClearanceMm: 3.2,
				recommendedTorqueNcm: "35 Н·см",
				drillingProtocol: "Стандартный хирургический протокол (1200 RPM)",
				isNerveWarning: false,
				isNerveDanger: false,
			});

			assert.ok(soap.statusLocalis.includes("Misch: D2") || (soap.statusLocalis.includes("Misch") && soap.statusLocalis.includes("D2")), "Status Localis должен содержать класс кости Misch D2");
			assert.ok(soap.statusLocalis.includes("870 HU"), "Status Localis должен содержать плотность 870 HU");
			assert.ok(soap.treatmentDescription.includes("Osstem"), "Treatment Description должен содержать систему Osstem");
			assert.ok(soap.treatmentDescription.includes("35 Н·см"), "Treatment Description должен содержать торк");

			// Проверка useVisitStore
			const visitNote = useVisitStore.getState().visitNoteForm;
			assert.ok(visitNote.objectiveStatus.includes("Osstem"), "Объективный статус визита должен обновиться");

			// Проверка события
			assert.notEqual(capturedSoapEvent, null, "Событие soap:apply-protocol должно быть отправлено");
			assert.strictEqual(capturedSoapEvent?.immediate, true);
		} finally {
			unsubSoap();
		}
	});

	it("6. ZTL export draft structure adheres to DentalLabOrderData specifications", () => {
		const targetTooth = 46;
		const effectivePatientId = "patient-301";
		const mockSliceDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
		let openedDraft: DentalLabOrderData | null = null;
		const mockCanvasRef = {
			current: { toDataURL: () => mockSliceDataUrl } as unknown as HTMLCanvasElement,
		};

		const labDraft = executeExportToLab({
			patientId: effectivePatientId,
			patientDisplayName: "Петров П.П.",
			isAnonymized: false,
			activeCrossSection: {
				sliceIndex: 0,
				distanceAlongArchMm: 20,
				centerPointMm: { x: 0, y: 0, z: 0 },
				tangentVector2D: { x: 1, y: 0 },
				normalVector2D: { x: 0, y: 1 },
				widthMm: 24,
				heightMm: 32,
				pixelSpacingMm: 0.25,
				widthPx: 96,
				heightPx: 128,
				pixelData: new Uint8ClampedArray(96 * 128 * 4),
				nearestToothFdi: String(targetTooth),
				toothLabelRu: "46 зуб",
			},
			currentImplantSpec: mockImplantSpec,
			currentImplantPose: {
				entryPoint: { x: 0, y: 2 },
				angulationDeg: 3.5,
				implantSpec: mockImplantSpec,
			},
			currentCanal: { center: { x: 0, y: 16 }, radiusMm: 1.5, safetyMarginMm: 2.0 },
			effectiveRidgeHeightMm: 12.0,
			effectiveRidgeWidthMm: 7.5,
			implantAngulationDeg: 3.5,
			displayBoneClass: "D2",
			displayMeanHU: 850,
			displayNerveClearanceMm: 3.2,
			displayTorque: "35 Н·см",
			displayDrillingProtocol: "Стандартный протокол",
			nerveAuditResult: {
				distanceToCanalCenterMm: 5.2,
				netClearanceToCanalWallMm: 3.7,
				netClearanceToSafetyCorridorMm: 1.7,
				safetyStatus: "safe",
				isDangerous: false,
				isWarning: false,
				shouldTriggerAudioAlarm: false,
				closestImplantPoint: { x: 0, y: 12 },
				closestNervePoint: { x: 0, y: 16 },
				clinicalMessageRu: "Безопасно",
			},
			huSamplingResult: {
				coronalCrestalHU: 900,
				trabecularCoreHU: 820,
				apicalBaseHU: 830,
				overallMeanHU: 850,
				corticalThicknessMm: 1.8,
				mischClass: "D2",
			},
			mischClassification: {
				mischClass: "D2",
				labelRu: "D2 (Плотная кость)",
				clinicalDrillingRecommendation: "Стандартный протокол",
				expectedPrimaryStabilityTorqueNcm: "35-45 Н·см",
				healingTimeWeeks: 12,
				colorHex: "#10b981",
			},
			onOpenLabOrder: (draft) => {
				openedDraft = draft;
			},
			crossSectionCanvasRef: mockCanvasRef,
		});

		assert.strictEqual(labDraft.constructionType, "surgical_guide");
		assert.strictEqual(labDraft.toothFdi, "46");
		assert.strictEqual(labDraft.jawScope, "lower");
		assert.strictEqual(labDraft.priceRub, 7500);
		assert.strictEqual(openedDraft?.id, labDraft.id);
		assert.strictEqual(labDraft.attachedImageUrl, mockSliceDataUrl);

		const retrievedRaw = localStorage.getItem(buildPendingLabOrderDraftStorageKey());
		assert.notEqual(retrievedRaw, null, "Метаданные черновика ЗТЛ должны сохраняться в localStorage");
		assert.equal(localStorage.getItem(buildPendingLabOrderDraftStorageKey("org-other")), null, "Чужая клиника не видит черновик ЗТЛ");
		assert.equal(retrievedRaw?.includes("data:image/"), false, "Base64 изображение запрещено писать в localStorage");
		const retrieved = JSON.parse(retrievedRaw ?? "{}") as { constructionType?: string; attachedImageUrl?: string | null };
		assert.strictEqual(retrieved.constructionType, "surgical_guide");
		assert.strictEqual(retrieved.attachedImageUrl, null);
		assert.strictEqual(consumePendingLabOrderDraft()?.attachedImageUrl, mockSliceDataUrl);
	});

	it("7. Treatment plan attachments persistence and event dispatching", () => {
		const patientId = "patient-401";
		const targetTooth = 36;
		const mockSliceUrl = "data:image/png;base64,mockslice123";
		const mockCanvasRef = {
			current: { toDataURL: () => mockSliceUrl } as unknown as HTMLCanvasElement,
		};

		executeExportToPlan({
			patientId,
			patientDisplayName: "Петров П.П.",
			activeCrossSection: {
				sliceIndex: 0,
				distanceAlongArchMm: 20,
				centerPointMm: { x: 0, y: 0, z: 0 },
				tangentVector2D: { x: 1, y: 0 },
				normalVector2D: { x: 0, y: 1 },
				widthMm: 24,
				heightMm: 32,
				pixelSpacingMm: 0.25,
				widthPx: 96,
				heightPx: 128,
				pixelData: new Uint8ClampedArray(96 * 128 * 4),
				nearestToothFdi: String(targetTooth),
				toothLabelRu: "36 зуб",
			},
			effectiveRidgeHeightMm: 12.0,
			effectiveRidgeWidthMm: 7.5,
			currentImplantSpec: mockImplantSpec,
			implantAngulationDeg: 0,
			displayBoneClass: "D2",
			displayMeanHU: 850,
			displayNerveClearanceMm: 3.2,
			displayTorque: "35 Н·см",
			displayDrillingProtocol: "Стандартный протокол",
			nerveAuditResult: {
				distanceToCanalCenterMm: 5.2,
				netClearanceToCanalWallMm: 3.7,
				netClearanceToSafetyCorridorMm: 1.7,
				safetyStatus: "safe",
				isDangerous: false,
				isWarning: false,
				shouldTriggerAudioAlarm: false,
				closestImplantPoint: { x: 0, y: 12 },
				closestNervePoint: { x: 0, y: 16 },
				clinicalMessageRu: "Безопасно",
			},
			huSamplingResult: {
				coronalCrestalHU: 900,
				trabecularCoreHU: 820,
				apicalBaseHU: 830,
				overallMeanHU: 850,
				corticalThicknessMm: 1.8,
				mischClass: "D2",
			},
			mischClassification: {
				mischClass: "D2",
				labelRu: "D2 (Плотная кость)",
				clinicalDrillingRecommendation: "Стандартный протокол",
				expectedPrimaryStabilityTorqueNcm: "35-45 Н·см",
				healingTimeWeeks: 12,
				colorHex: "#10b981",
			},
			crossSectionCanvasRef: mockCanvasRef,
		});

		const attachKey = buildOrgScopedStorageKey(`dente_patient_treatment_plan_attachments_${patientId}`);
		const raw = localStorage.getItem(attachKey);
		assert.notEqual(raw, null, "Метаданные вложения плана лечения должны сохраняться в localStorage");
		assert.equal(localStorage.getItem(buildOrgScopedStorageKey(`dente_patient_treatment_plan_attachments_${patientId}`, "org-other")), null, "Чужая клиника не видит вложения плана лечения");
		assert.equal(raw?.includes("data:image/"), false, "Base64 срез запрещено писать в localStorage");
		const parsed = JSON.parse(raw ?? "[]") as Array<{ toothNumber?: number; sliceUrl?: string | null }>;
		assert.equal(parsed.length, 1);
		assert.equal(parsed[0]?.toothNumber, 36);
		assert.equal(parsed[0]?.sliceUrl, null);
		assert.equal(getCbctPlanAttachments(patientId)[0]?.sliceUrl, mockSliceUrl);
	});

	it("8. Export handlers never fabricate #46, D3, or HU when activeCrossSection is null and HU is unmeasured", () => {
		const labDraft = executeExportToLab({
			patientId: "patient-unmeasured",
			patientDisplayName: "Тест Без КТ",
			isAnonymized: false,
			activeCrossSection: null,
			currentImplantSpec: mockImplantSpec,
			currentImplantPose: {
				entryPoint: { x: 0, y: 2 },
				angulationDeg: 0,
				implantSpec: mockImplantSpec,
			},
			currentCanal: null,
			effectiveRidgeHeightMm: null,
			effectiveRidgeWidthMm: null,
			implantAngulationDeg: 0,
			displayBoneClass: "—",
			displayMeanHU: null,
			displayNerveClearanceMm: null,
			displayTorque: "—",
			displayDrillingProtocol: "Плотность не измерялась (загрузите КЛКТ)",
			nerveAuditResult: {
				distanceToCanalCenterMm: 0,
				netClearanceToCanalWallMm: 0,
				netClearanceToSafetyCorridorMm: 0,
				safetyStatus: "unmeasured",
				isDangerous: false,
				isWarning: false,
				shouldTriggerAudioAlarm: false,
				closestImplantPoint: { x: 0, y: 0 },
				closestNervePoint: { x: 0, y: 0 },
				clinicalMessageRu: "Канал не размечен",
			},
			huSamplingResult: {
				coronalCrestalHU: 0,
				trabecularCoreHU: 0,
				apicalBaseHU: 0,
				overallMeanHU: 0,
				status: "unmeasured",
			},
			mischClassification: {
				mischClass: "unmeasured",
				classNameRu: "Плотность не измерена (требуется КЛКТ)",
				anatomicalLocationRu: "Не определено без томограммы",
				tactileFeelRu: "Оценка плотности кости по КЛКТ не проводилась",
				vascularityLevel: "moderate",
				recommendedDrillingRpm: "Плотность не измерялась (загрузите КЛКТ)",
				underdrillingRecommended: false,
				underdrillingMm: 0,
				corticalTapRequired: false,
				countersinkRequired: false,
				estimatedInsertionTorqueNcm: { minNcm: 0, maxNcm: 0, expectedNcm: 0 },
				estimatedIsqScore: { minIsq: 0, maxIsq: 0, expectedIsq: 0 },
				isImmediateLoadingEligible: false,
				healingPeriodWeeks: 0,
				clinicalAdvice: [],
				clinicalDrillingRecommendation: "Плотность не измерена",
				finalDrillDiameterMm: 3.8,
			},
		});
		assert.equal(labDraft.toothFdi, "");
		assert.deepEqual(labDraft.selectedTeeth, []);
		assert.equal(labDraft.clinicalNotes.includes("#46"), false);
		assert.equal(labDraft.clinicalNotes.includes("D3"), false);
		assert.equal(labDraft.clinicalNotes.includes("0 HU"), false);
		assert.ok(labDraft.clinicalNotes.includes("зуб не указан"));
		assert.ok(labDraft.clinicalNotes.includes("не измерялась"));

		executeExportToPlan({
			patientId: "patient-unmeasured-plan",
			patientDisplayName: "Тест Без КТ",
			activeCrossSection: null,
			effectiveRidgeHeightMm: null,
			effectiveRidgeWidthMm: null,
			currentImplantSpec: mockImplantSpec,
			implantAngulationDeg: 0,
			displayBoneClass: "—",
			displayMeanHU: null,
			displayNerveClearanceMm: null,
			displayTorque: "—",
			displayDrillingProtocol: "Плотность не измерялась (загрузите КЛКТ)",
			nerveAuditResult: {
				distanceToCanalCenterMm: 0,
				netClearanceToCanalWallMm: 0,
				netClearanceToSafetyCorridorMm: 0,
				safetyStatus: "unmeasured",
				isDangerous: false,
				isWarning: false,
				shouldTriggerAudioAlarm: false,
				closestImplantPoint: { x: 0, y: 0 },
				closestNervePoint: { x: 0, y: 0 },
				clinicalMessageRu: "Канал не размечен",
			},
			huSamplingResult: {
				coronalCrestalHU: 0,
				trabecularCoreHU: 0,
				apicalBaseHU: 0,
				overallMeanHU: 0,
				status: "unmeasured",
			},
			mischClassification: {
				mischClass: "unmeasured",
				classNameRu: "Плотность не измерена (требуется КЛКТ)",
				anatomicalLocationRu: "Не определено без томограммы",
				tactileFeelRu: "Оценка плотности кости по КЛКТ не проводилась",
				vascularityLevel: "moderate",
				recommendedDrillingRpm: "Плотность не измерялась (загрузите КЛКТ)",
				underdrillingRecommended: false,
				underdrillingMm: 0,
				corticalTapRequired: false,
				countersinkRequired: false,
				estimatedInsertionTorqueNcm: { minNcm: 0, maxNcm: 0, expectedNcm: 0 },
				estimatedIsqScore: { minIsq: 0, maxIsq: 0, expectedIsq: 0 },
				isImmediateLoadingEligible: false,
				healingPeriodWeeks: 0,
				clinicalAdvice: [],
				clinicalDrillingRecommendation: "Плотность не измерена",
				finalDrillDiameterMm: 3.8,
			},
		});
		assert.equal(localStorage.getItem(buildOrgScopedStorageKey("dente_patient_treatment_plan_attachments_patient-unmeasured-plan")), null);
	});
});
