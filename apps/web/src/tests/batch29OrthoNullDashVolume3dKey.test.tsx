import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import {
	clickNode,
	findNodeByTestId,
	setupMockDom,
	type MockDomNode,
} from "../components/booking/__tests__/bookingErgonomics/bookingTestDomHarness";
import { OrthodonticsTabsContent } from "../components/orthodontics/OrthodonticsTabsContent";
import { OrthodonticsStudioModal, formatOrthodonticPatientMemo } from "../components/orthodontics/OrthodonticsStudioModal";
import { CephCollageStudioPanel } from "../components/orthodontics/CephCollageStudioPanel";
import { BiteClassificationCard } from "../components/orthodontics/BiteClassificationCard";
import { createDefaultOrthoProtocolState } from "../components/orthodontics/orthodonticsCatalogData";
import { saveOrthodonticProtocolToApi } from "../components/orthodontics/orthodonticsStudioPersistence";
import {
	CbctMprGridWorkspaceRenderer,
	resolveCbctWorkspaceIdentityKey,
} from "../components/radiology/mpr/viewportsGrid/CbctMprGridWorkspaceRenderer";
import type { CbctMprViewportsGridProps } from "../components/radiology/mpr/viewportsGrid/CbctMprGridProps";
import type { CbctVoxelVolume } from "../components/radiology/cbctMprMath";

function getReactProps(node: MockDomNode): Record<string, unknown> | null {
	const key = Object.keys(node).find((k) => k.startsWith("__reactProps$"));
	if (!key) return null;
	const props: unknown = Reflect.get(node, key);
	return typeof props === "object" && props !== null ? (props as Record<string, unknown>) : null;
}

function findNodeByText(node: MockDomNode, text: string): MockDomNode | null {
	const ownText = node.textContent ?? "";
	if (node.tagName === "BUTTON" && ownText.includes(text)) {
		return node;
	}
	for (const child of node.children || []) {
		const hit = findNodeByText(child, text);
		if (hit) return hit;
	}
	return null;
}

function findInputById(node: MockDomNode, id: string): MockDomNode | null {
	if (node.tagName === "INPUT" && node.getAttribute?.("id") === id) return node;
	for (const child of node.children || []) {
		const hit = findInputById(child, id);
		if (hit) return hit;
	}
	return null;
}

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
		minHU: 0,
		maxHU: 1000,
		isDisposed: false,
	};
}

function createVolume3dGridProps(
	volume: CbctVoxelVolume | null,
	patientId: string,
	studyId: string,
): CbctMprViewportsGridProps {
	const emptyRef = { current: null };
	return {
		isSidebarOpen: false,
		mobileActiveTab: "axial",
		patientDisplayName: volume?.patientName ?? "",
		patientId,
		studyId,
		volume,
		dicomLoadingStatus: null,
		dicomProgress: 100,
		maximizedViewport: null,
		viewLayout: "quad_view",
		studioMode: "volume3d",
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

function makeBaseTabsProps(overrides: Partial<React.ComponentProps<typeof OrthodonticsTabsContent>> = {}) {
	return {
		activeTab: "photo_trg" as const,
		patientId: "demo-patient",
		patientName: "Тестовый Пациент",
		protocol: createDefaultOrthoProtocolState(),
		setProtocol: () => {},
		selectedElasticSize: "3/16 Medium",
		setSelectedElasticSize: () => {},
		handleToggleAction: () => {},
		handleSyncUpperToLower: () => {},
		handleAdvanceAlignerStep: () => {},
		handleTogglePhotoSlot: () => {},
		handleCopyText: () => {},
		soapSummary: "",
		memoText: "",
		onOpenPhotoModal: () => {},
		onOpenCephModal: () => {},
		...overrides,
	};
}

describe("Batch29: Ortho TRG null -> '—' & CBCT volume3d key isolation", () => {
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
	});

	it("OrthodonticsTabsContent photo_trg shows '—' and 'Не измерено' when trgValues is null, and keeps 0° valid", async () => {
		const emptyProtocol = createDefaultOrthoProtocolState();
		assert.equal(emptyProtocol.trgValues, null);

		await act(async () => {
			root.render(React.createElement(OrthodonticsTabsContent, makeBaseTabsProps({ protocol: emptyProtocol })));
		});
		const collapsedText = container.textContent ?? "";
		assert.equal(collapsedText.includes("82.0°"), false, "CephCollageStudioPanel must not receive fake 82°");
		assert.equal(collapsedText.includes("80.0°"), false, "CephCollageStudioPanel must not receive fake 80°");
		assert.equal(collapsedText.includes("2.0°"), false, "CephCollageStudioPanel must not receive fake 2°");
		assert.ok(collapsedText.includes("— / — / —"), "CephCollageStudioPanel must render '— / — / —' for null angles");
		assert.equal(collapsedText.includes("SNA82°"), false, "TRG strip must not fake SNA 82°");
		assert.equal(collapsedText.includes("ANB2°"), false, "TRG strip must not fake ANB 2°");

		const normsBtn = findNodeByText(mockContainer, "Справочник норм");
		assert.ok(normsBtn, "Missing 'Справочник норм' toggle button");
		await clickNode(normsBtn);
		const expandedText = container.textContent ?? "";
		const unmeasuredMatches = expandedText.match(/Не измерено/g) ?? [];
		assert.equal(unmeasuredMatches.length, 6, "All 6 unmeasured TRG angles must show neutral 'Не измерено'");
		assert.equal(expandedText.includes("В норме"), false, "Null TRG angles must never render green 'В норме'");

		// Boundary: anb === 0 is a valid clinical measurement (Class I), while missing angles stay unmeasured
		const zeroAnbProtocol = {
			...createDefaultOrthoProtocolState(),
			trgValues: { sna: 82, snb: 82, anb: 0 },
		};
		await act(async () => {
			root.render(React.createElement(OrthodonticsTabsContent, makeBaseTabsProps({ protocol: zeroAnbProtocol })));
		});
		const zeroHtml = renderToStaticMarkup(
			React.createElement(OrthodonticsTabsContent, makeBaseTabsProps({ protocol: zeroAnbProtocol })),
		);
		assert.ok(zeroHtml.includes("82.0° / 82.0° / 0.0°"), "Zero ANB must render as 0.0°, never '—'");
		const zeroText = container.textContent ?? "";
		assert.equal((zeroText.match(/В норме/g) ?? []).length, 3, "Measured SNA/SNB/ANB (0°) must evaluate as 'В норме'");
		assert.equal((zeroText.match(/Не измерено/g) ?? []).length, 3, "Missing 1-NA/1-NB/FMA must stay 'Не измерено'");

		// Non-finite numbers are treated as unmeasured without leaking NaN/Infinity
		const badProtocol = {
			...createDefaultOrthoProtocolState(),
			trgValues: { sna: Number.NaN, snb: Number.POSITIVE_INFINITY, anb: Number.NaN },
		};
		await act(async () => {
			root.render(React.createElement(OrthodonticsTabsContent, makeBaseTabsProps({ protocol: badProtocol })));
		});
		const badHtml = renderToStaticMarkup(
			React.createElement(OrthodonticsTabsContent, makeBaseTabsProps({ protocol: badProtocol })),
		);
		const badText = container.textContent ?? "";
		assert.equal(badText.includes("NaN"), false);
		assert.equal(badText.includes("Infinity"), false);
		assert.ok(badHtml.includes("— / — / —"));
		assert.equal((badText.match(/Не измерено/g) ?? []).length, 6);
	});

	it("BiteClassificationCard handles null, 0, Class II, Class III, and clearing input without fake 'I класс'", async () => {
		const nullHtml = renderToStaticMarkup(
			React.createElement(BiteClassificationCard, {
				angleClass: "class_1",
				onAngleClassChange: () => {},
			}),
		);
		assert.ok(nullHtml.includes("ТРГ не заполнена"));
		assert.ok(nullHtml.includes("Скелетный класс не определён"));
		assert.equal(nullHtml.includes("Скелетный класс I"), false);
		assert.equal(nullHtml.includes("ANB 2°"), false);

		const zeroHtml = renderToStaticMarkup(
			React.createElement(BiteClassificationCard, {
				angleClass: "class_1",
				onAngleClassChange: () => {},
				anbDeg: 0,
			}),
		);
		assert.ok(zeroHtml.includes("Скелетный класс I"));
		assert.ok(zeroHtml.includes("ANB 0°"));

		const c2Html = renderToStaticMarkup(
			React.createElement(BiteClassificationCard, {
				angleClass: "class_2_div_1",
				onAngleClassChange: () => {},
				anbDeg: 5.5,
			}),
		);
		assert.ok(c2Html.includes("Скелетный класс II"));

		const c3Html = renderToStaticMarkup(
			React.createElement(BiteClassificationCard, {
				angleClass: "class_3",
				onAngleClassChange: () => {},
				anbDeg: -1.5,
			}),
		);
		assert.ok(c3Html.includes("Скелетный класс III"));

		// Aligners tab passes null ANB cleanly when trgValues is null
		const tabHtml = renderToStaticMarkup(
			React.createElement(OrthodonticsTabsContent, makeBaseTabsProps({ activeTab: "aligners" })),
		);
		assert.ok(tabHtml.includes("ТРГ не заполнена"));
		assert.equal(tabHtml.includes("Скелетный класс I"), false);

		// Clearing ANB emits null instead of sticking on previous number or yelling error
		const emitted: Array<number | null> = [];
		await act(async () => {
			root.render(
				React.createElement(BiteClassificationCard, {
					angleClass: "class_1",
					onAngleClassChange: () => {},
					anbDeg: 3,
					onAnbDegChange: (v) => emitted.push(v),
				}),
			);
		});
		const input = findInputById(mockContainer, "anb-angle-input");
		assert.ok(input, "Missing anb-angle-input");
		await act(async () => {
			const onChange = getReactProps(input)?.onChange as ((e: { target: { value: string } }) => void) | undefined;
			assert.equal(typeof onChange, "function");
			onChange?.({ target: { value: "" } });
		});
		assert.deepEqual(emitted, [null]);
		assert.equal((container.textContent ?? "").includes("Укажите угол ANB"), false);
	});

	it("CephCollageStudioPanel accepts null/undefined angles, renders '—', and omits nulls while preserving 0 in API payload", async () => {
		await act(async () => {
			root.render(
				React.createElement(CephCollageStudioPanel, {
					patientId: "demo-patient",
					snaDeg: null,
					snbDeg: undefined,
					anbDeg: null,
				}),
			);
		});
		assert.ok((container.textContent ?? "").includes("— / — / —"));

		const criticBtn = findNodeByText(mockContainer, "Проверить разметку ориентиров");
		assert.ok(criticBtn);
		await clickNode(criticBtn);
		assert.ok(
			(container.textContent ?? "").includes("SNA —, SNB —, ANB —."),
			"Demo critic draft must format null angles as '—' without throwing toFixed error",
		);

		const capturedBodies: Array<Record<string, unknown>> = [];
		globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			if (typeof init?.body === "string") {
				capturedBodies.push(JSON.parse(init.body) as Record<string, unknown>);
			}
			return new Response(
				JSON.stringify({
					ok: true,
					data: [],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const mixedHtml = renderToStaticMarkup(
			React.createElement(CephCollageStudioPanel, {
				patientId: "01a00000-0000-4000-8000-000000000999",
				snaDeg: 81.5,
				snbDeg: null,
				anbDeg: 0,
			}),
		);
		assert.ok(mixedHtml.includes("81.5° / — / 0.0°"));

		await act(async () => {
			root.render(
				React.createElement(CephCollageStudioPanel, {
					patientId: "01a00000-0000-4000-8000-000000000999",
					snaDeg: 81.5,
					snbDeg: null,
					anbDeg: 0,
				}),
			);
		});

		const saveCriticBtn = findNodeByText(mockContainer, "Проверить разметку ориентиров");
		assert.ok(saveCriticBtn);
		await clickNode(saveCriticBtn);
		assert.equal(capturedBodies.length, 1);
		assert.deepEqual(
			capturedBodies[0]?.measurementsJson,
			{ snaDeg: 81.5, anbDeg: 0 },
			"API payload must omit null angles and preserve numeric 0",
		);
	});

	it("OrthodonticsStudioModal drops fake 'I класс' (2.1) and fake 'Каппа №1 из 24' when TRG/aligners are unset, and persistence omits empty skeletalClass", async () => {
		const origDocument = Reflect.get(globalThis, "document");
		Reflect.deleteProperty(globalThis, "document");
		try {
			const emptyModalHtml = renderToStaticMarkup(
				React.createElement(OrthodonticsStudioModal, {
					isOpen: true,
					onClose: () => {},
					patientName: "Тестовый Пациент",
				}),
			);
			assert.ok(emptyModalHtml.includes("ТРГ не заполнена"));
			assert.equal(emptyModalHtml.includes("I класс"), false, "Header must never fabricate I класс when trgValues is null");

			const zeroAnbModalHtml = renderToStaticMarkup(
				React.createElement(OrthodonticsStudioModal, {
					isOpen: true,
					onClose: () => {},
					patientName: "Тестовый Пациент",
					initialProtocol: { ...createDefaultOrthoProtocolState(), trgValues: { anb: 0 } },
				}),
			);
			assert.ok(zeroAnbModalHtml.includes("I класс"), "ANB=0 must resolve to skeletal I класс");

			const nanAnbModalHtml = renderToStaticMarkup(
				React.createElement(OrthodonticsStudioModal, {
					isOpen: true,
					onClose: () => {},
					patientName: "Тестовый Пациент",
					initialProtocol: { ...createDefaultOrthoProtocolState(), trgValues: { anb: Number.NaN } },
				}),
			);
			assert.ok(nanAnbModalHtml.includes("ТРГ не заполнена"), "NaN ANB must render ТРГ не заполнена");

			// Unstarted aligners memo & diary must NOT fabricate "Каппа №1 из 24"
			const alignerDiaryHtml = renderToStaticMarkup(
				React.createElement(OrthodonticsStudioModal, {
					isOpen: true,
					onClose: () => {},
					patientName: "Тестовый Пациент",
					initialTab: "diary",
					initialProtocol: {
						...createDefaultOrthoProtocolState(),
						applianceCategory: "aligners",
						applianceName: "Элайнеры (ортодонтические каппы)",
						alignerTracking: { ...createDefaultOrthoProtocolState().alignerTracking, currentStep: 0, totalSteps: 24 },
					},
				}),
			);
			assert.equal(alignerDiaryHtml.includes("Каппа №1 из 24"), false, "Unstarted aligners must not fabricate Каппа №1 из 24");
			assert.ok(alignerDiaryHtml.includes("выдача кап не зафиксирована"));
		} finally {
			Reflect.set(globalThis, "document", origDocument);
		}

		// Brackets memo must NOT mention aligners 1/24
		const bracketsMemo = formatOrthodonticPatientMemo({
			clinicName: "Клиника",
			doctorName: "Врач",
			patientName: "Пациент",
			bracketSystem: "Самолигирующая (.022)",
			isAligners: false,
			currentAligner: undefined,
			totalAligners: undefined,
		});
		assert.equal(bracketsMemo.includes("Каппа №"), false);
		assert.equal(bracketsMemo.includes("из 24"), false);

		const unstartedMemo = formatOrthodonticPatientMemo({
			clinicName: "Клиника",
			doctorName: "Врач",
			patientName: "Пациент",
			bracketSystem: "Элайнеры",
			isAligners: true,
			currentAligner: undefined,
			totalAligners: 24,
		});
		assert.equal(unstartedMemo.includes("Каппа №1"), false);
		assert.ok(unstartedMemo.includes("выдача кап не зафиксирована"));

		const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			requests.push({
				url: String(input),
				body: typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {},
			});
			return new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		const saved = await saveOrthodonticProtocolToApi({
			protocol: createDefaultOrthoProtocolState(),
			soapSummary: "Осмотр",
			skeletalClass: "",
			patientId: "pat-null-trg",
			visitId: "visit-1",
		});
		assert.equal(saved, true);
		const archwireReq = requests.find((r) => r.url.includes("archwire-change"));
		assert.ok(archwireReq);
		assert.equal("skeletalClass" in archwireReq.body, false, "Empty skeletalClass must be omitted from API payload");
		assert.equal("anbAngle" in archwireReq.body, false, "Null ANB must be omitted from API payload");
		const visitDraftReq = requests.find((r) => r.url.includes("/visits/visit-1"));
		assert.ok(visitDraftReq);
		const draftObj = visitDraftReq.body.draft as Record<string, unknown> | undefined;
		assert.ok(
			typeof draftObj?.objectiveStatus === "string" &&
				draftObj.objectiveStatus.includes("ТРГ не заполнена.") &&
				!draftObj.objectiveStatus.includes("Скелетный класс ."),
			"Visit draft objectiveStatus must stay grammatically valid when skeletalClass is empty",
		);
	});

	it("CbctMprGridWorkspaceRenderer isolates volume3d keys and avoids ':' / 'anon' collisions for anonymous volumes", async () => {
		const anonA = createTestVolume("", "Аноним А");
		const anonB = createTestVolume("", "Аноним Б");
		const localA = createTestVolume("local-1", "Локальный 1");
		const localB = createTestVolume("local-2", "Локальный 2");

		const keyAnonA1 = resolveCbctWorkspaceIdentityKey("", "", anonA);
		const keyAnonA2 = resolveCbctWorkspaceIdentityKey("", "", anonA);
		const keyAnonB = resolveCbctWorkspaceIdentityKey("", "", anonB);
		const keyLocalA = resolveCbctWorkspaceIdentityKey("", "", localA);
		const keyLocalB = resolveCbctWorkspaceIdentityKey("", "", localB);
		const keyStudyOnlyA = resolveCbctWorkspaceIdentityKey("", "study-1", localA);
		const keyStudyOnlyB = resolveCbctWorkspaceIdentityKey("", "study-1", localB);
		const keyFull = resolveCbctWorkspaceIdentityKey("pat-A", "study-A", localA);

		assert.equal(keyAnonA1, keyAnonA2, "Same anonymous volume object must keep deterministic key");
		assert.notEqual(keyAnonA1, keyAnonB, "Two anonymous volumes with empty ids must never collide");
		assert.notEqual(keyAnonA1, ":");
		assert.notEqual(keyAnonA1, "anon");
		assert.notEqual(keyLocalA, keyLocalB, "Distinct volume.id with empty patient/study must never collide on ':'");
		assert.notEqual(keyLocalA, ":");
		assert.notEqual(keyStudyOnlyA, keyStudyOnlyB, "Empty patientId must include volume token to prevent collision");
		assert.equal(keyFull, "pat-A:study-A");

		// Mounted volume3d DOM remount checks
		await act(async () => {
			root.render(React.createElement(CbctMprGridWorkspaceRenderer, createVolume3dGridProps(localA, "pat-A", "study-A")));
		});
		const node1 = findNodeByTestId(mockContainer, "cbct-workspace-volume3d-root");
		assert.ok(node1);

		await act(async () => {
			root.render(React.createElement(CbctMprGridWorkspaceRenderer, createVolume3dGridProps(localA, "pat-A", "study-A")));
		});
		assert.equal(findNodeByTestId(mockContainer, "cbct-workspace-volume3d-root"), node1, "Stable patient/study keeps volume3d instance");

		// Same volume with changed windowLevel/windowWidth MUST keep the exact same key (no WebGL context thrash!)
		await act(async () => {
			root.render(
				React.createElement(CbctMprGridWorkspaceRenderer, {
					...createVolume3dGridProps(localA, "pat-A", "study-A"),
					windowLevel: 1500,
					windowWidth: 4200,
				}),
			);
		});
		assert.equal(
			findNodeByTestId(mockContainer, "cbct-workspace-volume3d-root"),
			node1,
			"Changing windowLevel/windowWidth must keep the same volume3d key and WebGL instance",
		);

		await act(async () => {
			root.render(React.createElement(CbctMprGridWorkspaceRenderer, createVolume3dGridProps(localB, "pat-B", "study-B")));
		});
		const node2 = findNodeByTestId(mockContainer, "cbct-workspace-volume3d-root");
		assert.ok(node2);
		assert.notEqual(node2, node1, "Changing patient/study must remount volume3d viewport");

		// Two anonymous volumes with empty patientId, studyId, and volume.id
		await act(async () => {
			root.render(React.createElement(CbctMprGridWorkspaceRenderer, createVolume3dGridProps(anonA, "", "")));
		});
		const anonNodeA1 = findNodeByTestId(mockContainer, "cbct-workspace-volume3d-root");
		assert.ok(anonNodeA1);

		await act(async () => {
			root.render(React.createElement(CbctMprGridWorkspaceRenderer, createVolume3dGridProps(anonA, "", "")));
		});
		assert.equal(findNodeByTestId(mockContainer, "cbct-workspace-volume3d-root"), anonNodeA1, "Same anonymous volume object must not spuriously remount");

		await act(async () => {
			root.render(React.createElement(CbctMprGridWorkspaceRenderer, createVolume3dGridProps(anonB, "", "")));
		});
		const anonNodeB = findNodeByTestId(mockContainer, "cbct-workspace-volume3d-root");
		assert.ok(anonNodeB);
		assert.notEqual(anonNodeB, anonNodeA1, "Switching to another anonymous volume must remount volume3d viewport");

		// Two anonymous volumes with distinct volume.id and empty patientId/studyId
		await act(async () => {
			root.render(React.createElement(CbctMprGridWorkspaceRenderer, createVolume3dGridProps(localA, "", "")));
		});
		const localNodeA = findNodeByTestId(mockContainer, "cbct-workspace-volume3d-root");
		await act(async () => {
			root.render(React.createElement(CbctMprGridWorkspaceRenderer, createVolume3dGridProps(localB, "", "")));
		});
		const localNodeB = findNodeByTestId(mockContainer, "cbct-workspace-volume3d-root");
		assert.notEqual(localNodeB, localNodeA, "Switching anonymous volumes with distinct volume.id must remount volume3d viewport");
	});
});
