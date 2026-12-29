import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import {
	clickNode,
	findNodeByTestId,
	setupMockDom,
	type MockDomNode,
} from "../components/booking/__tests__/bookingErgonomics/bookingTestDomHarness";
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

describe("Batch21: CBCT workspace isolation key, ortho null -> '—', DenteTextarea width, SomaticQuickNormBar & auth deps stability", () => {
	let origFetch: typeof globalThis.fetch;
	let container: HTMLElement;
	let mockContainer: MockDomNode;
	let root: Root;

	beforeEach(() => {
		origFetch = globalThis.fetch;
		const { doc } = setupMockDom();
		const patchMockElement = (el: MockDomNode) => {
			if (typeof el.style.setProperty !== "function") {
				Object.defineProperty(el.style, "setProperty", {
					value: (prop: string, val: string) => {
						el.style[prop] = val;
					},
					enumerable: false,
					configurable: true,
				});
			}
			if (el.tagName === "CANVAS" && typeof el.getContext !== "function") {
				el.getContext = () => null;
			}
			return el;
		};
		const origCreate = doc.createElement.bind(doc);
		doc.createElement = (tag?: string) => patchMockElement(origCreate(tag));
		const origCreateNs = doc.createElementNS.bind(doc);
		doc.createElementNS = (ns: string, tag: string) => patchMockElement(origCreateNs(ns, tag));
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-tok-1");
		safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, "clinic-tok-1");
		const el = document.createElement("div");
		document.body.appendChild(el);
		container = el;
		mockContainer = doc.body.children[doc.body.children.length - 1] ?? doc.body;
		root = createRoot(container);
	});

	afterEach(async () => {
		await act(async () => {
			root.unmount();
		});
		container.parentNode?.removeChild(container);
		globalThis.fetch = origFetch;
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
	});

	it("CbctMprGridWorkspaceRenderer remounts CbctCompareWorkspace (and sibling workspaces) when patientId/studyId changes", async () => {
		const volA = createTestVolume("study-A", "Пациент А");
		const volB = createTestVolume("study-B", "Пациент Б");

		await act(async () => {
			root.render(React.createElement(CbctMprGridWorkspaceRenderer, createGridProps(volA, "pat-A", "study-A")));
		});
		const firstNode = findNodeByTestId(mockContainer, "cbct-compare-workspace");
		assert.ok(firstNode, "Compare workspace must mount for patient A");

		await act(async () => {
			root.render(React.createElement(CbctMprGridWorkspaceRenderer, createGridProps(volA, "pat-A", "study-A")));
		});
		assert.equal(
			findNodeByTestId(mockContainer, "cbct-compare-workspace"),
			firstNode,
			"Same patientId/studyId must keep the mounted instance",
		);

		// Switching patientId while studyId is empty must remount
		await act(async () => {
			root.render(React.createElement(CbctMprGridWorkspaceRenderer, createGridProps(volB, "pat-B", "")));
		});
		const secondNode = findNodeByTestId(mockContainer, "cbct-compare-workspace");
		assert.ok(secondNode, "Compare workspace must mount for patient B");
		assert.notEqual(secondNode, firstNode, "Changing patientId/studyId must force remount and clear stale second CT");

		// Sibling workspace (TMJ) also remounts on patientId/studyId change
		await act(async () => {
			root.render(
				React.createElement(CbctMprGridWorkspaceRenderer, {
					...createGridProps(volA, "pat-A", "study-A"),
					studioMode: "tmj",
				}),
			);
		});
		const tmjA = findNodeByTestId(mockContainer, "cbct-workspace-tmj-root");
		assert.ok(tmjA);

		await act(async () => {
			root.render(
				React.createElement(CbctMprGridWorkspaceRenderer, {
					...createGridProps(volB, "pat-B", "study-B"),
					studioMode: "tmj",
				}),
			);
		});
		const tmjB = findNodeByTestId(mockContainer, "cbct-workspace-tmj-root");
		assert.ok(tmjB);
		assert.notEqual(tmjB, tmjA, "Changing patientId/studyId must remount TMJ workspace");

		// Same patient with a new studyId also remounts TRG workspace
		await act(async () => {
			root.render(
				React.createElement(CbctMprGridWorkspaceRenderer, {
					...createGridProps(volA, "pat-A", "study-A"),
					studioMode: "trg",
				}),
			);
		});
		const trgA = findNodeByTestId(mockContainer, "cbct-workspace-trg-root");
		assert.ok(trgA);
		await act(async () => {
			root.render(
				React.createElement(CbctMprGridWorkspaceRenderer, {
					...createGridProps(volB, "pat-A", "study-B"),
					studioMode: "trg",
				}),
			);
		});
		const trgB = findNodeByTestId(mockContainer, "cbct-workspace-trg-root");
		assert.ok(trgB);
		assert.notEqual(trgB, trgA, "Changing studyId must remount TRG workspace");

		// MPR Quad workspace also remounts on patientId/studyId change
		await act(async () => {
			root.render(
				React.createElement(CbctMprGridWorkspaceRenderer, {
					...createGridProps(volA, "pat-A", "study-A"),
					studioMode: "diagnostic",
				}),
			);
		});
		const mprA = findNodeByTestId(mockContainer, "cbct-mpr-quad-grid");
		assert.ok(mprA);
		await act(async () => {
			root.render(
				React.createElement(CbctMprGridWorkspaceRenderer, {
					...createGridProps(volB, "pat-B", "study-B"),
					studioMode: "diagnostic",
				}),
			);
		});
		const mprB = findNodeByTestId(mockContainer, "cbct-mpr-quad-grid");
		assert.ok(mprB);
		assert.notEqual(mprB, mprA, "Changing patientId/studyId must remount MPR Quad workspace");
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
		let offlineSnap: ReturnType<typeof useOfflineSyncLogic> | null = null;
		let gatewaySnap: ReturnType<typeof useVisitSpeechGateway> | null = null;
		let transSnap: ReturnType<typeof useVisitSpeechTranscription> | null = null;

		const noopSetError = () => {};
		const noopApply = () => {};
		const noopRefresh = async () => {};
		const noopLoadStatus = async () => null;
		const noopLoadRecovery = async () => {};

		function Harness(props: { readonly authTick: number }) {
			const freshAuth = {
				denteClinicalReadHeaders: (extra?: Record<string, string>) => ({
					Authorization: `Bearer tok-${props.authTick}`,
					...(extra ?? {}),
				}),
				denteClinicalMutationHeaders: (extra?: Record<string, string>) => ({
					Authorization: `Bearer tok-${props.authTick}`,
					...(extra ?? {}),
				}),
			};
			offlineSnap = useOfflineSyncLogic({ auth: freshAuth, setError: noopSetError });
			gatewaySnap = useVisitSpeechGateway({
				auth: freshAuth,
				setError: noopSetError,
				dashboard: null,
				activeOrganizationId: "org-1",
				isOnline: true,
				selectedSpecialty: "therapist",
			});
			transSnap = useVisitSpeechTranscription({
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
			return null;
		}

		await act(async () => {
			root.render(React.createElement(Harness, { authTick: 1 }));
		});
		const off1 = offlineSnap?.loadPersistenceHealth;
		const gw1 = gatewaySnap?.loadSpeechGatewayStatus;
		const tr1 = transSnap?.submitSpeechChunk;
		const trAsm1 = transSnap?.assembleSpeechRecording;
		assert.ok(off1 && gw1 && tr1 && trAsm1);

		await act(async () => {
			root.render(React.createElement(Harness, { authTick: 2 }));
		});
		assert.equal(offlineSnap?.loadPersistenceHealth, off1, "useOfflineSyncLogic callback must remain stable across auth wrapper churn");
		assert.equal(gatewaySnap?.loadSpeechGatewayStatus, gw1, "useVisitSpeechGateway callback must remain stable across auth wrapper churn");
		assert.equal(transSnap?.submitSpeechChunk, tr1, "useVisitSpeechTranscription submitSpeechChunk must remain stable");
		assert.equal(transSnap?.assembleSpeechRecording, trAsm1, "useVisitSpeechTranscription assembleSpeechRecording must remain stable");

		// Token change MUST invalidate callback references so fresh headers are guaranteed
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-tok-2");
		await act(async () => {
			root.render(React.createElement(Harness, { authTick: 3 }));
		});
		assert.notEqual(offlineSnap?.loadPersistenceHealth, off1, "Token change must refresh useOfflineSyncLogic callback");
		assert.notEqual(gatewaySnap?.loadSpeechGatewayStatus, gw1, "Token change must refresh useVisitSpeechGateway callback");
		assert.notEqual(transSnap?.submitSpeechChunk, tr1, "Token change must refresh useVisitSpeechTranscription callback");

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
		await act(async () => {
			root.render(
				React.createElement(
					AppLogicProvider,
					{ value: makeCtx("ctx-tok-old") },
					React.createElement(VisitNoteDraftPanel, {
						patientId: "pat-1",
						initialTranscript: "Плановый осмотр пациента без жалоб",
					}),
				),
			);
		});
		await act(async () => {
			root.render(
				React.createElement(
					AppLogicProvider,
					{ value: makeCtx("ctx-tok-fresh") },
					React.createElement(VisitNoteDraftPanel, {
						patientId: "pat-1",
						initialTranscript: "Плановый осмотр пациента без жалоб",
					}),
				),
			);
		});
		const runBtn = findNodeByTestId(mockContainer, "visit-note-draft-run");
		assert.ok(runBtn, "visit-note-draft-run button must exist");
		await clickNode(runBtn);
		assert.equal(capturedHeaders[0], "Bearer ctx-tok-fresh", "VisitNoteDraftPanel must read latest authRef header");
	});
});
