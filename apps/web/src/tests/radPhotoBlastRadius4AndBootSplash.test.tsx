import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppLoadingState, AppUnlockState } from "../AppBootState.js";
import { AppBootSplash } from "../components/common/AppBootSplash.js";
import { processCanvasDownload } from "../components/imaging/exportModal/exportCanvasDownloadHelper.js";
import { BeforeAfterBlendView } from "../components/photography/BeforeAfterBlendView.js";
import { BeforeAfterComparisonView } from "../components/photography/BeforeAfterComparisonView.js";
import { ClinicalPhotoProtocolModal } from "../components/photography/ClinicalPhotoProtocolModal.js";
import { LabPhotoExportDrawer } from "../components/photography/LabPhotoExportDrawer.js";
import { generateCollageWatermarkText } from "../components/photography/math/collageDimensionsMath.js";
import { STANDARD_12_SLOT_PROTOCOL } from "../components/photography/photoGridPresets.js";
import { RadiologyModule } from "../components/radiology/RadiologyModule.js";
import { useDirectRvgSensorAcquisition } from "../components/radiology/directRvgCapture/useDirectRvgSensorAcquisition.js";
import { detectRadiologySensorBrand } from "../components/radiology/directRvgFileValidation.js";
import {
	DEFAULT_CONSULTATION_PARTICIPANTS,
	DEMO_CONSULTATION_PARTICIPANTS,
	getDefaultConsultationParticipants,
} from "../components/radiology/radiologyConsultationSplitModules/consultationConstants.js";
import { createInitialConsiliumNotes } from "../components/radiology/radiologyConsultationSplitModules/consultationInitialState.js";
import { useRadiologyExportConsultationController } from "../components/radiology/radiologyConsultationSplitModules/useRadiologyExportConsultationController.js";
import { renderLegalWatermarkBanners } from "../components/radiology/radiologyLegalWatermark.js";
import { RadiologyModuleModals } from "../components/radiology/radiologyModule/RadiologyModuleModals.js";
import { DEFAULT_TACTILE_FILTERS } from "../components/radiology/RadiologyPatientSearchModal.js";
import {
	CBCT_DIAGNOSTIC_GOALS,
	CBCT_REFERRAL_PARTNERS,
	CBCT_SCAN_FOV_PROTOCOLS,
} from "../components/radiology/radiologyProtocols.js";
import { useRadiologyReferralController } from "../components/radiology/radiologyReferral/useRadiologyReferralController.js";
import {
	generateRadiologyReferralHtml,
	RadiologyReferralPreviewDetails,
} from "../components/radiology/radiologyReferralPrintTemplate.js";
import { setRuntimeDemoMode } from "../utils/demoModeEngine.js";

afterEach(() => {
	setRuntimeDemoMode(null);
});

function makeFakeCanvas(width: number, height: number): HTMLCanvasElement {
	const canvasObj: Record<string, unknown> = {
		width,
		height,
		getContext: () => ({
			getImageData: () => ({ data: new Uint8ClampedArray(width * height * 4) }),
		}),
	};
	return canvasObj as HTMLCanvasElement;
}

describe("Rad/Photo Blast Radius 4 & Boot Splash Dark Contrast", () => {
	it("1. AppBootSplash, AppLoadingState, and AppUnlockState bind foreground and background to paired theme tokens", () => {
		const splashHtml = renderToStaticMarkup(React.createElement(AppBootSplash));
		const rootTag = splashHtml.slice(0, splashHtml.indexOf(">"));
		assert.ok(
			rootTag.includes("var(--bg, var(--boot-bg"),
			"app-boot-splash root must bind background to paired --bg/--boot-bg tokens",
		);
		assert.ok(
			rootTag.includes("var(--ink, var(--boot-title"),
			"app-boot-splash root must bind color to paired --ink/--boot-title tokens",
		);
		assert.ok(splashHtml.includes("var(--teal-surface, var(--boot-logo-bg"));
		assert.ok(splashHtml.includes("var(--teal-text, var(--boot-logo"));
		assert.ok(splashHtml.includes("var(--ink-muted, var(--boot-subtitle"));
		assert.equal(splashHtml.includes("#f7faf9"), false);

		const titleIdx = splashHtml.indexOf('class="boot-title"');
		assert.ok(titleIdx > 0);
		const titleTag = splashHtml.slice(titleIdx, splashHtml.indexOf(">", titleIdx));
		assert.ok(
			titleTag.includes("var(--ink, var(--boot-title"),
			"boot-title must carry paired ink/boot-title inline color so it never renders white on light fallback",
		);

		const loadingHtml = renderToStaticMarkup(
			React.createElement(AppLoadingState, { message: "Загрузка смены" }),
		);
		assert.ok(loadingHtml.includes("var(--paper, var(--boot-bg"));
		assert.ok(loadingHtml.includes("var(--ink, var(--boot-title"));
		assert.ok(loadingHtml.includes("var(--muted, var(--boot-subtitle"));
		assert.equal(loadingHtml.includes("#090d11"), false);
		assert.equal(loadingHtml.includes("#ffffff"), false);

		const unlockHtml = renderToStaticMarkup(
			React.createElement(AppUnlockState, {
				accessMessage: "Вход",
				adminSecretDraft: "",
				onAdminSecretChange: () => {},
				onUnlock: () => {},
			}),
		);
		assert.ok(unlockHtml.includes("var(--paper, var(--boot-bg"));
		assert.ok(unlockHtml.includes("var(--ink, var(--boot-title"));
		assert.equal(unlockHtml.includes("#090d11"), false);
	});

	it("2. useRadiologyReferralController starts with empty ICD-10 (never K08.1) and print/preview omit empty diagnosis/specialty", () => {
		const holder: { api: ReturnType<typeof useRadiologyReferralController> | null } = { api: null };
		function Harness(props: { initialDiagnosisIcd10?: string }) {
			holder.api = useRadiologyReferralController({
				isOpen: true,
				onClose: () => {},
				...props,
			});
			return null;
		}
		renderToStaticMarkup(React.createElement(Harness));
		assert.ok(holder.api);
		assert.equal(holder.api.diagnosisIcd10, "");
		assert.equal(holder.api.diagnosisIcd10.includes("K08.1"), false);

		renderToStaticMarkup(React.createElement(Harness, { initialDiagnosisIcd10: "K04.5" }));
		assert.equal(holder.api.diagnosisIcd10, "K04.5");

		const fov = CBCT_SCAN_FOV_PROTOCOLS[0];
		const goal = CBCT_DIAGNOSTIC_GOALS[0];
		const partner = CBCT_REFERRAL_PARTNERS[0];
		assert.ok(fov && goal && partner);

		const emptyHtml = generateRadiologyReferralHtml({
			clinic: "",
			license: "",
			address: "",
			phone: "",
			referralNumber: "REF-1",
			partner,
			barcodeSvg: "<svg></svg>",
			qrCodeSvg: "<svg></svg>",
			patientFullName: "",
			patientBirth: "",
			patientCard: "",
			patientPhoneStr: "",
			docName: "Петров И.И.",
			docSpec: "",
			diagnosisIcd10: "",
			goal,
			fov,
			clinicalNotes: "",
			selectedTeeth: [],
			targetTeethDisplay: "По протоколу FOV",
			isPregnancyExcluded: true,
			hasMetallicArtifacts: false,
			isTmjOpenClosedProtocol: false,
		});
		assert.equal(emptyHtml.includes("Врач-стоматолог"), false);
		assert.equal(emptyHtml.includes("</strong> — Стоматологическое обследование"), false);
		assert.ok(emptyHtml.includes("Стоматологическое обследование / "));

		const previewEmpty = renderToStaticMarkup(
			React.createElement(RadiologyReferralPreviewDetails, {
				patientFullName: "",
				patientBirth: "",
				patientCard: "",
				docName: "",
				currentFov: fov,
				currentGoal: goal,
				targetTeethDisplay: "16",
				diagnosisIcd10: "",
				isPregnancyExcluded: true,
				hasMetallicArtifacts: false,
			}),
		);
		assert.equal(previewEmpty.includes("Диагноз (МКБ-10):"), false);
	});

	it("3. processCanvasDownload DICOM export strips PATIENT-001/pat_001 and watermark omits orphan '(ID: )'", async () => {
		const savedDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
		const savedWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
		const savedCreateObjectURL = URL.createObjectURL;
		const savedRevokeObjectURL = URL.revokeObjectURL;
		const capturedBlobs: Blob[] = [];

		Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: globalThis });
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			writable: true,
			value: {
				createElement: () => ({ href: "", download: "", click: () => undefined }),
				body: { appendChild: () => undefined, removeChild: () => undefined },
			},
		});
		URL.createObjectURL = (blob: Blob | MediaSource) => {
			if (blob instanceof Blob) capturedBlobs.push(blob);
			return "blob:export-test";
		};
		URL.revokeObjectURL = () => undefined;

		try {
			await processCanvasDownload({
				canvas: makeFakeCanvas(4, 4),
				options: {
					format: "dicom",
					withAnnotations: false,
					withMeasurements: false,
				} as Parameters<typeof processCanvasDownload>[0]["options"],
				isAnonymized: false,
				patientId: "",
				rawPatientName: "Тестовый Пациент",
				clinicName: "",
				doctorName: "",
				effectiveStudy: { id: "st-1" },
			});
			assert.equal(capturedBlobs.length, 1);
			const emptyText = new TextDecoder("latin1").decode(new Uint8Array(await capturedBlobs[0]!.arrayBuffer()));
			assert.equal(emptyText.includes("PATIENT-001"), false);
			assert.equal(emptyText.includes("pat_001"), false);

			await processCanvasDownload({
				canvas: makeFakeCanvas(4, 4),
				options: {
					format: "dicom",
					withAnnotations: false,
					withMeasurements: false,
				} as Parameters<typeof processCanvasDownload>[0]["options"],
				isAnonymized: false,
				patientId: "pat-real-42",
				rawPatientName: "Тестовый Пациент",
				clinicName: "Клиника",
				doctorName: "",
				effectiveStudy: { id: "st-2" },
			});
			const realText = new TextDecoder("latin1").decode(new Uint8Array(await capturedBlobs[1]!.arrayBuffer()));
			assert.ok(realText.includes("pat-real-42"));
		} finally {
			URL.createObjectURL = savedCreateObjectURL;
			URL.revokeObjectURL = savedRevokeObjectURL;
			if (savedDocumentDescriptor) Object.defineProperty(globalThis, "document", savedDocumentDescriptor);
			else Reflect.deleteProperty(globalThis, "document");
			if (savedWindowDescriptor) Object.defineProperty(globalThis, "window", savedWindowDescriptor);
			else Reflect.deleteProperty(globalThis, "window");
		}

		const drawn: string[] = [];
		const ctxObj: Record<string, unknown> = {
			save: () => undefined,
			restore: () => undefined,
			fillRect: () => undefined,
			beginPath: () => undefined,
			arc: () => undefined,
			fill: () => undefined,
			stroke: () => undefined,
			setLineDash: () => undefined,
			fillText: (t: string) => drawn.push(t),
			fillStyle: "",
			strokeStyle: "",
			lineWidth: 1,
			font: "",
			textAlign: "left",
			textBaseline: "alphabetic",
		};
		renderLegalWatermarkBanners(ctxObj as CanvasRenderingContext2D, 800, 600, {
			patient: { id: "", fullName: "Тестовый Пациент" },
		});
		assert.equal(drawn.some((t) => t.includes("(ID: )")), false);
	});

	it("4. RadiologyModule omits phantom МК-2026 and orphan dot, and RadiologyModuleModals omits DENTE clinic fallback", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(RadiologyModule, {
				patient: { fullName: "Иванов Иван" },
			}),
		);
		assert.equal(emptyHtml.includes("МК-2026"), false);
		assert.equal(emptyHtml.includes("Иванов Иван</strong> · </p>"), false);

		const withIdHtml = renderToStaticMarkup(
			React.createElement(RadiologyModule, {
				patient: { id: "abcd1234-5678", fullName: "Иванов Иван" },
			}),
		);
		assert.ok(withIdHtml.includes("МК-ABCD1234"));

		const reportModalHtml = renderToStaticMarkup(
			React.createElement(RadiologyModuleModals, {
				modals: {
					showReferral: false, setShowReferral: () => undefined,
					show3dStudio: false, setShow3dStudio: () => undefined,
					showDicomViewer: false, setShowDicomViewer: () => undefined,
					showSensorViewer: false, setShowSensorViewer: () => undefined,
					showRvgCapture: false, setShowRvgCapture: () => undefined,
					showDoseSheet: false, setShowDoseSheet: () => undefined,
					showHotFolder: false, setShowHotFolder: () => undefined,
					showImplant: false, setShowImplant: () => undefined,
					showConsultation: false, setShowConsultation: () => undefined,
					showReportStudio: true, setShowReportStudio: () => undefined,
					showTactileSearch: false, setShowTactileSearch: () => undefined,
					showCtSelector: false, setShowCtSelector: () => undefined,
				},
				tactileFilters: DEFAULT_TACTILE_FILTERS,
				setTactileFilters: () => undefined,
				setActiveView: () => undefined,
				patientName: "Тест",
				cardNum: "",
				docName: "",
				selectedStudyForStudio: null, setSelectedStudyForStudio: () => undefined,
				selectedStudyForViewer: null, setSelectedStudyForViewer: () => undefined,
				selectedStudyForSensorViewer: null, setSelectedStudyForSensorViewer: () => undefined,
			}),
		);
		assert.equal(reportModalHtml.includes("Стоматологическая клиника DENTE"), false);
	});

	it("5. detectRadiologySensorBrand returns neutral Радиовизиограф on unknown files while keeping explicit Vatech detection", () => {
		assert.equal(detectRadiologySensorBrand("scan_001.dcm"), "Радиовизиограф");
		assert.equal(detectRadiologySensorBrand("unknown_export.png"), "Радиовизиограф");
		assert.equal(detectRadiologySensorBrand("EzSensor_HD_capture.dcm"), "Vatech EzSensor HD");

		const holder: { api: ReturnType<typeof useDirectRvgSensorAcquisition> | null } = { api: null };
		function HookHarness({ isDemo }: { isDemo: boolean }) {
			holder.api = useDirectRvgSensorAcquisition({ isDemo });
			return null;
		}
		renderToStaticMarkup(React.createElement(HookHarness, { isDemo: true }));
		assert.ok(holder.api);
		assert.equal(holder.api.sensorHealthStatus.includes("Vatech EzSensor HD"), false);
		assert.ok(holder.api.sensorHealthStatus.includes("Радиовизиограф"));
	});

	it("6. Photography components default clinicName to empty string (zero DENTE CLINIC) and watermark skips empty clinic", () => {
		const wm = generateCollageWatermarkText("", "Тест Пациент", "К-1", "", "29.12.2026");
		assert.equal(wm.startsWith(" • "), false);
		assert.equal(wm.includes("Врач:  •"), false);
		assert.equal(wm, "Пациент: Тест Пациент (К-1) • 29.12.2026");

		const savedDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
		Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: undefined });
		try {
			const slot = STANDARD_12_SLOT_PROTOCOL.slots[0]!;
			const slot2 = STANDARD_12_SLOT_PROTOCOL.slots[1]!;
			const outputs = [
				renderToStaticMarkup(
					React.createElement(BeforeAfterBlendView, {
						beforeSlotRecord: { slotId: slot.id },
						afterSlotRecord: { slotId: slot2.id },
						blendOpacity: 0.5,
						onBlendOpacityChange: () => undefined,
					}),
				),
				renderToStaticMarkup(
					React.createElement(BeforeAfterComparisonView, {
						preset: STANDARD_12_SLOT_PROTOCOL,
						slotsData: {},
						beforeSlotId: slot.id,
						afterSlotId: slot2.id,
					}),
				),
				renderToStaticMarkup(
					React.createElement(ClinicalPhotoProtocolModal, {
						isOpen: true,
						onClose: () => undefined,
					}),
				),
				renderToStaticMarkup(
					React.createElement(LabPhotoExportDrawer, {
						preset: STANDARD_12_SLOT_PROTOCOL,
						slotsData: {},
					}),
				),
			];
			for (const html of outputs) {
				assert.equal(html.includes("DENTE CLINIC"), false);
			}
		} finally {
			if (savedDoc) Object.defineProperty(globalThis, "document", savedDoc);
			else Reflect.deleteProperty(globalThis, "document");
		}
	});

	it("7. Consultation participants and consilium notes are strictly gated by demo mode", () => {
		assert.equal(DEFAULT_CONSULTATION_PARTICIPANTS.length, 0);
		assert.ok(DEMO_CONSULTATION_PARTICIPANTS.length >= 3);

		const holder: { api: ReturnType<typeof useRadiologyExportConsultationController> | null } = { api: null };
		function Harness() {
			holder.api = useRadiologyExportConsultationController({
				leftCanvasRef: { current: null },
				rightCanvasRef: { current: null },
				leftViewport: { imageSrc: "", title: "", subtitle: "", zoom: 1, panX: 0, panY: 0, invert: false, sharpness: false, annotations: [] },
				rightViewport: { imageSrc: "", title: "", subtitle: "", zoom: 1, panX: 0, panY: 0, invert: false, sharpness: false, annotations: [] },
				splitMode: "comparison",
			});
			return null;
		}

		setRuntimeDemoMode(false);
		assert.equal(getDefaultConsultationParticipants().length, 0);
		assert.equal(createInitialConsiliumNotes("16").length, 0);
		renderToStaticMarkup(React.createElement(Harness));
		assert.equal(holder.api?.participants.length, 0);
		assert.equal(holder.api?.notes.length, 0);

		setRuntimeDemoMode(true);
		assert.equal(getDefaultConsultationParticipants().length, DEMO_CONSULTATION_PARTICIPANTS.length);
		assert.ok(createInitialConsiliumNotes("16").length >= 2);
		renderToStaticMarkup(React.createElement(Harness));
		assert.equal(holder.api?.participants.length, DEMO_CONSULTATION_PARTICIPANTS.length);
		assert.ok((holder.api?.notes.length ?? 0) >= 2);
	});
});
