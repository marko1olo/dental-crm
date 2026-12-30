import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { CbctMprGridWorkspaceRenderer } from "../components/radiology/mpr/viewportsGrid/CbctMprGridWorkspaceRenderer";
import type { CbctMprViewportsGridProps } from "../components/radiology/mpr/viewportsGrid/CbctMprGridProps";
import type { CbctVoxelVolume } from "../components/radiology/cbctMprMath";
import { calculateCephalometrics, DEFAULT_CEPH_LANDMARKS_PRESET } from "../components/orthodontics/cephalometricMath";
import { buildBilateralCephTable } from "../components/radiology/cephModal/bilateralCephTableMath";
import { BilateralCephTable } from "../components/radiology/cephModal/BilateralCephTable";
import { CephMeasurementTable } from "../components/radiology/cephModal/CephMeasurementTable";
import { CephalometricMeasurementsCategories } from "../components/radiology/CephalometricReportTab";
import { DenteTextarea } from "../components/ui/DenteTextarea";
import { SomaticQuickNormBar } from "../components/visit/anamnesisTab/SomaticQuickNormBar";
import { useOfflineSyncLogic } from "../hooks/appLogic/useOfflineSyncLogic";
import { useVisitSpeechGateway } from "../hooks/domains/visit/useVisitSpeechGateway";
import { useVisitSpeechTranscription } from "../hooks/domains/visit/useVisitSpeechTranscription";
import { VisitNoteDraftPanel } from "../VisitNoteDraftPanel";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage";
import { createComponentRunner, createHookRunner, renderElementIdentity } from "./helpers/reactHookTestRunner";

function createTestVolume(id: string, patientName: string): CbctVoxelVolume {
	const width = 4;
	const height = 4;
	const depth = 4;
	return {
		id,
		patientName,
		dimensions: { width, height, depth },
		spacingMm: { x: 0.4, y: 0.4, z: 0.4 },
		originMm: { x: 0, y: 0, z: 0 },
		physicalSizeMm: { x: (width - 1) * 0.4, y: (height - 1) * 0.4, z: (depth - 1) * 0.4 },
		data: new Int16Array(width * height * depth).fill(500),
		rescaleSlope: 1,
		rescaleIntercept: 0,
		minHu: 0,
		maxHu: 1000,
		isDisposed: false,
	};
}

function createGridProps(
	volume: CbctVoxelVolume,
	patientId: string,
	studyId: string,
): CbctMprViewportsGridProps {
	const emptyRef = { current: null };
	return {
		isSidebarOpen: false,
		mobileActiveTab: "axial",
		patientDisplayName: volume.patientName,
		patientId,
		studyId,
		volume,
		dicomLoadingStatus: null,
		dicomProgress: 100,
		maximizedViewport: null,
		viewLayout: "quad_view",
		studioMode: "compare",
		folderInputRef: emptyRef,
		zipInputRef: emptyRef,
		handleDicomFilesChange: () => {},
		activeViewport: "axial",
		setActiveViewport: () => {},
		handleToggleMaximize: () => {},
		axialBaseCanvasRef: emptyRef,
		axialOverlayCanvasRef: emptyRef,
		coronalBaseCanvasRef: emptyRef,
		coronalOverlayCanvasRef: emptyRef,
		sagittalBaseCanvasRef: emptyRef,
		sagittalOverlayCanvasRef: emptyRef,
		panoBaseCanvasRef: emptyRef,
		panoOverlayCanvasRef: emptyRef,
		crossSectionBaseCanvasRef: emptyRef,
		crossSectionOverlayCanvasRef: emptyRef,
		handleCanvasDoubleClick: () => {},
		handleCanvasMouseDown: () => {},
		handleCanvasMouseMove: () => {},
		handleCanvasMouseUp: () => {},
		handleCanvasWheel: () => {},
		getCanvasCursor: () => "crosshair",
		crosshairMm: { x: 0, y: 0, z: 0 },
		currentVoxel: { x: 0, y: 0, z: 0 },
		slabMode: "average",
		slabThicknessMm: 1,
		obliqueAngles: {
			axialPitch: 0,
			axialRoll: 0,
			coronalYaw: 0,
			coronalRoll: 0,
			sagittalYaw: 0,
			sagittalPitch: 0,
		},
		setObliqueAngles: () => {},
		handleFullResetViewport: () => {},
		activeRotationHandle: null,
		isShiftRotating: null,
		hoveredHandle: null,
		transforms: {
			axial: { zoom: 1, panX: 0, panY: 0, rotationDeg: 0, flipH: false, flipV: false },
			coronal: { zoom: 1, panX: 0, panY: 0, rotationDeg: 0, flipH: false, flipV: false },
			sagittal: { zoom: 1, panX: 0, panY: 0, rotationDeg: 0, flipH: false, flipV: false },
			panoramic: { zoom: 1, panX: 0, panY: 0, rotationDeg: 0, flipH: false, flipV: false },
			cross_section: { zoom: 1, panX: 0, panY: 0, rotationDeg: 0, flipH: false, flipV: false },
		},
		windowWidth: 2600,
		windowLevel: 720,
		renderViewportOverlays: () => null,
		handlePanoMouseDown: () => {},
		handlePanoMouseMove: () => {},
		handlePanoMouseUp: () => {},
		handleCrossSectionMouseDown: () => {},
		handleCrossSectionMouseMove: () => {},
		handleCrossSectionMouseUp: () => {},
		dragImplantPart: null,
		hoveredImplantPart: null,
		activeCrossSection: null,
		activeCrossSectionIdx: 0,
		crossSections: [],
	};
}

describe("Batch21: CBCT workspace isolation key, ortho null -> '—', DenteTextarea width, SomaticQuickNormBar & auth deps stability (zero-DOM 8wx)", () => {
	let origFetch: typeof globalThis.fetch;

	beforeEach(() => {
		origFetch = globalThis.fetch;
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-tok-1");
		safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, "clinic-tok-1");
	});

	afterEach(() => {
		globalThis.fetch = origFetch;
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
	});

	it("CbctMprGridWorkspaceRenderer assigns isolated React keys across CbctCompareWorkspace, TMJ, TRG, and MPR Quad on patientId/studyId changes", () => {
		const volA = createTestVolume("study-A", "Пациент А");
		const volB = createTestVolume("study-B", "Пациент Б");
		const cmpA1 = renderElementIdentity(CbctMprGridWorkspaceRenderer(createGridProps(volA, "pat-A", "study-A")));
		const cmpA2 = renderElementIdentity(CbctMprGridWorkspaceRenderer(createGridProps(volA, "pat-A", "study-A")));
		assert.equal(cmpA1.key, cmpA2.key, "Same patientId/studyId must preserve Compare key");

		const cmpB = renderElementIdentity(CbctMprGridWorkspaceRenderer(createGridProps(volB, "pat-B", "")));
		assert.ok(cmpB.key, "Compare workspace must carry a non-empty key for patient B");
		assert.notEqual(cmpB.key, cmpA1.key, "Switching patientId while studyId is empty must change React key");

		const tmjA = renderElementIdentity(CbctMprGridWorkspaceRenderer({ ...createGridProps(volA, "pat-A", "study-A"), studioMode: "tmj" }));
		const tmjB = renderElementIdentity(CbctMprGridWorkspaceRenderer({ ...createGridProps(volB, "pat-B", "study-B"), studioMode: "tmj" }));
		assert.ok(tmjA.key && tmjB.key);
		assert.notEqual(tmjB.key, tmjA.key, "Changing patientId/studyId must remount TMJ workspace");

		const trgA = renderElementIdentity(CbctMprGridWorkspaceRenderer({ ...createGridProps(volA, "pat-A", "study-A"), studioMode: "trg" }));
		const trgB = renderElementIdentity(CbctMprGridWorkspaceRenderer({ ...createGridProps(volB, "pat-A", "study-B"), studioMode: "trg" }));
		assert.ok(trgA.key && trgB.key);
		assert.notEqual(trgB.key, trgA.key, "Changing studyId must remount TRG workspace");

		const mprA = renderElementIdentity(CbctMprGridWorkspaceRenderer({ ...createGridProps(volA, "pat-A", "study-A"), studioMode: "diagnostic" }));
		const mprB = renderElementIdentity(CbctMprGridWorkspaceRenderer({ ...createGridProps(volB, "pat-B", "study-B"), studioMode: "diagnostic" }));
		assert.ok(mprA.key && mprB.key);
		assert.notEqual(mprB.key, mprA.key, "Changing patientId/studyId must remount MPR Quad workspace");
	});

	it("calculateCephalometrics invalid scale returns null and all UI tables render '—' without '0 мм', 'NaN', or false 'Класс I'", () => {
		const invalidScales = [0, -0.15, Number.NaN];
		for (const badScale of invalidScales) {
			const analysis = calculateCephalometrics(DEFAULT_CEPH_LANDMARKS_PRESET, badScale);
			for (const id of ["Wits", "1-NA-Dist", "1-NB-Dist", "McNamara-A-Nperp", "McNamara-Pog-Nperp", "Ricketts-E-Ls", "Ricketts-E-Li"]) {
				const m = analysis.measurements.find((item) => item.id === id);
				assert.ok(m, `Measurement ${id} must exist`);
				assert.equal(m.value, null, `${id} must be null for invalid scale ${String(badScale)}`);
				assert.equal(m.status, "unmeasured", `${id} must be unmeasured for invalid scale ${String(badScale)}`);
			}
			const bilateral = buildBilateralCephTable({
				landmarks: DEFAULT_CEPH_LANDMARKS_PRESET,
				scaleMmPerPixel: badScale,
			});
			assert.equal(bilateral.scaleValid, false);
			assert.equal(bilateral.rows.find((r) => r.id === "wits")?.rightValue, null);
			assert.equal(bilateral.rows.find((r) => r.id === "ls_e_line")?.rightValue, null);

			const catsHtml = renderToString(
				React.createElement(CephalometricMeasurementsCategories, {
					analysis,
					landmarks: DEFAULT_CEPH_LANDMARKS_PRESET,
				}),
			);
			const tableHtml = renderToString(
				React.createElement(CephMeasurementTable, {
					analysis,
					landmarks: DEFAULT_CEPH_LANDMARKS_PRESET,
					scaleMmPerPixel: badScale,
					onApplyPreset: () => {},
					onResetLandmarks: () => {},
					onNavigateToReport: () => {},
				}),
			);
			const bilatHtml = renderToString(
				React.createElement(BilateralCephTable, {
					landmarks: DEFAULT_CEPH_LANDMARKS_PRESET,
					scaleMmPerPixel: badScale,
				}),
			);

			for (const html of [catsHtml, tableHtml, bilatHtml]) {
				assert.ok(html.includes("—"), "Unmeasured linear metrics must render em-dash '—'");
				assert.equal(html.includes("NaN"), false, "UI must never render NaN");
				assert.equal(html.includes("(0 мм)"), false, "UI must never render (0 мм) for null distance");
			}
			assert.equal(
				catsHtml.includes("0 мм (Скелетный класс I)"),
				false,
				"Wits=null must never claim Class I",
			);
		}
	});

	it("DenteTextarea respects explicit base width in className as well as containerClassName, and SomaticQuickNormBar uses concise Russian copy", () => {
		const withClassNameWidth = renderToString(
			React.createElement(DenteTextarea, {
				className: "w-28",
				value: "",
				onChange: () => {},
			}),
		);
		const wrapperWithClassName = withClassNameWidth.match(/<div class="([^"]+)"/)?.[1] ?? "";
		assert.equal(
			wrapperWithClassName.split(/\s+/).includes("w-full"),
			false,
			"Wrapper must drop w-full when className specifies w-28",
		);

		const withDefaultWidth = renderToString(
			React.createElement(DenteTextarea, {
				className: "text-sm",
				value: "",
				onChange: () => {},
			}),
		);
		const wrapperDefault = withDefaultWidth.match(/<div class="([^"]+)"/)?.[1] ?? "";
		assert.equal(
			wrapperDefault.split(/\s+/).includes("w-full"),
			true,
			"Wrapper must keep w-full when neither containerClassName nor className specifies width",
		);

		const normBarHtml = renderToString(
			React.createElement(SomaticQuickNormBar, {
				totalCriticalAlerts: false,
				selectedRisks: [],
				selectedAllergies: {},
				selectedAllergyCount: 0,
				onApplyPhysiologicalNorm: () => {},
				onApplyToDiary: () => {},
			}),
		);
		assert.ok(normBarHtml.includes("Шаблоны (448)"));
		assert.ok(normBarHtml.includes(">Норма<"));
		assert.equal(normBarHtml.includes("Соматически здоров / Норма"), false);
		assert.equal(normBarHtml.includes("1 клик"), false);
	});

	it("useOfflineSyncLogic, useVisitSpeechGateway, useVisitSpeechTranscription keep callback references stable when auth wrapper object changes with same tokens", async () => {
		const noopSetError = () => {};
		const noopApply = () => {};
		const noopRefresh = async () => {};
		const noopLoadStatus = async () => null;
		const noopLoadRecovery = async () => {};

		const hookRunner = createHookRunner((authTick: number) => {
			const freshAuth = {
				denteClinicalReadHeaders: (extra?: Record<string, string>) => ({
					Authorization: `Bearer tok-${authTick}`,
					...(extra ?? {}),
				}),
				denteClinicalMutationHeaders: (extra?: Record<string, string>) => ({
					Authorization: `Bearer tok-${authTick}`,
					...(extra ?? {}),
				}),
			};
			const offlineSnap = useOfflineSyncLogic({ auth: freshAuth, setError: noopSetError });
			const gatewaySnap = useVisitSpeechGateway({
				auth: freshAuth,
				setError: noopSetError,
				dashboard: null,
				activeOrganizationId: "org-1",
				isOnline: true,
				selectedSpecialty: "therapist",
			});
			const transSnap = useVisitSpeechTranscription({
				auth: freshAuth,
				setError: noopSetError,
				dashboard: null,
				activeOrganizationId: "org-1",
				isOnline: true,
				loadSpeechGatewayStatus: noopLoadStatus,
				loadSpeechRecordingRecovery: noopLoadRecovery,
				applySpeechTranscription: noopApply,
				refreshPendingSpeechChunkState: noopRefresh,
			});
			return { offlineSnap, gatewaySnap, transSnap };
		});

		try {
			const snap1 = hookRunner.render(1);
			const off1 = snap1.offlineSnap.loadPersistenceHealth;
			const gw1 = snap1.gatewaySnap.loadSpeechGatewayStatus;
			const tr1 = snap1.transSnap.submitSpeechChunk;
			const trAsm1 = snap1.transSnap.assembleSpeechRecording;
			assert.ok(off1 && gw1 && tr1 && trAsm1);

			const snap2 = hookRunner.render(2);
			assert.equal(snap2.offlineSnap.loadPersistenceHealth, off1, "useOfflineSyncLogic callback must remain stable across auth wrapper churn");
			assert.equal(snap2.gatewaySnap.loadSpeechGatewayStatus, gw1, "useVisitSpeechGateway callback must remain stable across auth wrapper churn");
			assert.equal(snap2.transSnap.submitSpeechChunk, tr1, "useVisitSpeechTranscription submitSpeechChunk must remain stable");
			assert.equal(snap2.transSnap.assembleSpeechRecording, trAsm1, "useVisitSpeechTranscription assembleSpeechRecording must remain stable");

			// Token change MUST invalidate callback references so fresh headers are guaranteed
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-tok-2");
			const snap3 = hookRunner.render(3);
			assert.notEqual(snap3.offlineSnap.loadPersistenceHealth, off1, "Token change must refresh useOfflineSyncLogic callback");
			assert.notEqual(snap3.gatewaySnap.loadSpeechGatewayStatus, gw1, "Token change must refresh useVisitSpeechGateway callback");
			assert.notEqual(snap3.transSnap.submitSpeechChunk, tr1, "Token change must refresh useVisitSpeechTranscription callback");
		} finally {
			hookRunner.unmount();
		}

		// Confirm fresh ref header is read inside VisitNoteDraftPanel without auth in deps
		const capturedHeaders: string[] = [];
		globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			const h = new Headers(init?.headers);
			capturedHeaders.push(h.get("Authorization") ?? "");
			return new Response(JSON.stringify({ complaint: "Боль", anamnesis: "Норма" }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		const makeCtx = (tok: string): AppLogicContextType =>
			({
				auth: {
					denteClinicalReadHeaders: () => ({ Authorization: `Bearer ${tok}` }),
				},
			}) as AppLogicContextType;

		const compRunner = createComponentRunner((tok: string) =>
			React.createElement(
				AppLogicProvider,
				{ value: makeCtx(tok) },
				React.createElement(VisitNoteDraftPanel, {
					patientId: "pat-1",
					initialTranscript: "Плановый осмотр пациента без жалоб",
				}),
			),
		);
		try {
			compRunner.render("ctx-tok-old");
			compRunner.render("ctx-tok-fresh");
			const runBtn = compRunner.findByTestId("visit-note-draft-run");
			assert.ok(runBtn, "visit-note-draft-run button must exist");
			await compRunner.click(runBtn);
			assert.equal(capturedHeaders[0], "Bearer ctx-tok-fresh", "VisitNoteDraftPanel must read latest authRef header");
		} finally {
			compRunner.unmount();
		}
	});
});
