import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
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
import { createComponentRunner, renderElementIdentity } from "./helpers/reactHookTestRunner";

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

describe("Batch29: Ortho TRG null -> '—' & CBCT volume3d key isolation (zero-DOM 8wx)", () => {
	let origFetch: typeof globalThis.fetch;

	beforeEach(() => {
		origFetch = globalThis.fetch;
	});

	afterEach(() => {
		globalThis.fetch = origFetch;
	});

	it("OrthodonticsTabsContent photo_trg shows '—' and 'Не измерено' when trgValues is null, and keeps 0° valid", async () => {
		const emptyProtocol = createDefaultOrthoProtocolState();
		assert.equal(emptyProtocol.trgValues, null);

		const runner = createComponentRunner((props: React.ComponentProps<typeof OrthodonticsTabsContent>) =>
			React.createElement(OrthodonticsTabsContent, props),
		);
		try {
			runner.render(makeBaseTabsProps({ protocol: emptyProtocol }));
			const collapsedText = runner.getText();
			assert.equal(collapsedText.includes("82.0°"), false, "CephCollageStudioPanel must not receive fake 82°");
			assert.equal(collapsedText.includes("80.0°"), false, "CephCollageStudioPanel must not receive fake 80°");
			assert.equal(collapsedText.includes("2.0°"), false, "CephCollageStudioPanel must not receive fake 2°");
			assert.ok(collapsedText.includes("— / — / —"), "CephCollageStudioPanel must render '— / — / —' for null angles");
			assert.equal(collapsedText.includes("SNA82°"), false, "TRG strip must not fake SNA 82°");
			assert.equal(collapsedText.includes("ANB2°"), false, "TRG strip must not fake ANB 2°");

			const normsBtn = runner.findButtonByText("Справочник норм");
			assert.ok(normsBtn, "Missing 'Справочник норм' toggle button");
			await runner.click(normsBtn);
			const expandedText = runner.getText();
			const unmeasuredMatches = expandedText.match(/Не измерено/g) ?? [];
			assert.equal(unmeasuredMatches.length, 6, "All 6 unmeasured TRG angles must show neutral 'Не измерено'");
			assert.equal(expandedText.includes("В норме"), false, "Null TRG angles must never render green 'В норме'");

			// Boundary: anb === 0 is a valid clinical measurement (Class I), while missing angles stay unmeasured
			const zeroAnbProtocol = {
				...createDefaultOrthoProtocolState(),
				trgValues: { sna: 82, snb: 82, anb: 0 },
			};
			runner.render(makeBaseTabsProps({ protocol: zeroAnbProtocol }));
			const zeroHtml = renderToStaticMarkup(
				React.createElement(OrthodonticsTabsContent, makeBaseTabsProps({ protocol: zeroAnbProtocol })),
			);
			assert.ok(zeroHtml.includes("82.0° / 82.0° / 0.0°"), "Zero ANB must render as 0.0°, never '—'");
			const zeroText = runner.getText();
			assert.equal((zeroText.match(/В норме/g) ?? []).length, 3, "Measured SNA/SNB/ANB (0°) must evaluate as 'В норме'");
			assert.equal((zeroText.match(/Не измерено/g) ?? []).length, 3, "Missing 1-NA/1-NB/FMA must stay 'Не измерено'");

			// Non-finite numbers are treated as unmeasured without leaking NaN/Infinity
			const badProtocol = {
				...createDefaultOrthoProtocolState(),
				trgValues: { sna: Number.NaN, snb: Number.POSITIVE_INFINITY, anb: Number.NaN },
			};
			runner.render(makeBaseTabsProps({ protocol: badProtocol }));
			const badHtml = renderToStaticMarkup(
				React.createElement(OrthodonticsTabsContent, makeBaseTabsProps({ protocol: badProtocol })),
			);
			const badText = runner.getText();
			assert.equal(badText.includes("NaN"), false);
			assert.equal(badText.includes("Infinity"), false);
			assert.ok(badHtml.includes("— / — / —"));
			assert.equal((badText.match(/Не измерено/g) ?? []).length, 6);
		} finally {
			runner.unmount();
		}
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

		const tabHtml = renderToStaticMarkup(
			React.createElement(OrthodonticsTabsContent, makeBaseTabsProps({ activeTab: "aligners" })),
		);
		assert.ok(tabHtml.includes("ТРГ не заполнена"));
		assert.equal(tabHtml.includes("Скелетный класс I"), false);

		const emitted: Array<number | null> = [];
		const runner = createComponentRunner(() =>
			React.createElement(BiteClassificationCard, {
				angleClass: "class_1",
				onAngleClassChange: () => {},
				anbDeg: 3,
				onAnbDegChange: (v) => emitted.push(v),
			}),
		);
		try {
			runner.render(undefined);
			const input = runner.findById("anb-angle-input");
			assert.ok(input, "Missing anb-angle-input");
			await runner.change(input, "");
			assert.deepEqual(emitted, [null]);
			assert.equal(runner.getText().includes("Укажите угол ANB"), false);
		} finally {
			runner.unmount();
		}
	});

	it("CephCollageStudioPanel accepts null/undefined angles, renders '—', and omits nulls while preserving 0 in API payload", async () => {
		const demoRunner = createComponentRunner(() =>
			React.createElement(CephCollageStudioPanel, {
				patientId: "demo-patient",
				snaDeg: null,
				snbDeg: undefined,
				anbDeg: null,
			}),
		);
		try {
			demoRunner.render(undefined);
			assert.ok(demoRunner.getText().includes("— / — / —"));
			const criticBtn = demoRunner.findButtonByText("Проверить разметку ориентиров");
			assert.ok(criticBtn);
			await demoRunner.click(criticBtn);
			assert.ok(
				demoRunner.getText().includes("SNA —, SNB —, ANB —."),
				"Demo critic draft must format null angles as '—' without throwing toFixed error",
			);
		} finally {
			demoRunner.unmount();
		}

		const capturedBodies: Array<Record<string, unknown>> = [];
		globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			if (typeof init?.body === "string") {
				capturedBodies.push(JSON.parse(init.body) as Record<string, unknown>);
			}
			return new Response(JSON.stringify({ ok: true, data: [] }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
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

		const apiRunner = createComponentRunner(() =>
			React.createElement(CephCollageStudioPanel, {
				patientId: "01a00000-0000-4000-8000-000000000999",
				snaDeg: 81.5,
				snbDeg: null,
				anbDeg: 0,
			}),
		);
		try {
			apiRunner.render(undefined);
			const saveCriticBtn = apiRunner.findButtonByText("Проверить разметку ориентиров");
			assert.ok(saveCriticBtn);
			await apiRunner.click(saveCriticBtn);
			assert.equal(capturedBodies.length, 1);
			assert.deepEqual(
				capturedBodies[0]?.measurementsJson,
				{ snaDeg: 81.5, anbDeg: 0 },
				"API payload must omit null angles and preserve numeric 0",
			);
		} finally {
			apiRunner.unmount();
		}
	});

	it("OrthodonticsStudioModal drops fake 'I класс' (2.1) and fake 'Каппа №1 из 24' when TRG/aligners are unset, and persistence omits empty skeletalClass", async () => {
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

	it("CbctMprGridWorkspaceRenderer isolates volume3d keys and avoids ':' / 'anon' collisions for anonymous volumes", () => {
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

		const el1 = renderElementIdentity(CbctMprGridWorkspaceRenderer(createVolume3dGridProps(localA, "pat-A", "study-A")));
		const el2 = renderElementIdentity(CbctMprGridWorkspaceRenderer(createVolume3dGridProps(localA, "pat-A", "study-A")));
		assert.equal(el1.key, el2.key, "Stable patient/study keeps volume3d key");

		const elWindowChange = renderElementIdentity(
			CbctMprGridWorkspaceRenderer({ ...createVolume3dGridProps(localA, "pat-A", "study-A"), windowLevel: 1500, windowWidth: 4200 }),
		);
		assert.equal(elWindowChange.key, el1.key, "Changing windowLevel/windowWidth must keep the same volume3d key and WebGL instance");

		const elPatB = renderElementIdentity(CbctMprGridWorkspaceRenderer(createVolume3dGridProps(localB, "pat-B", "study-B")));
		assert.notEqual(elPatB.key, el1.key, "Changing patient/study must remount volume3d viewport");

		const elAnonA1 = renderElementIdentity(CbctMprGridWorkspaceRenderer(createVolume3dGridProps(anonA, "", "")));
		const elAnonA2 = renderElementIdentity(CbctMprGridWorkspaceRenderer(createVolume3dGridProps(anonA, "", "")));
		const elAnonB = renderElementIdentity(CbctMprGridWorkspaceRenderer(createVolume3dGridProps(anonB, "", "")));
		assert.equal(elAnonA1.key, elAnonA2.key, "Same anonymous volume object must not spuriously remount");
		assert.notEqual(elAnonB.key, elAnonA1.key, "Switching to another anonymous volume must remount volume3d viewport");

		const elLocalA = renderElementIdentity(CbctMprGridWorkspaceRenderer(createVolume3dGridProps(localA, "", "")));
		const elLocalB = renderElementIdentity(CbctMprGridWorkspaceRenderer(createVolume3dGridProps(localB, "", "")));
		assert.notEqual(elLocalB.key, elLocalA.key, "Switching anonymous volumes with distinct volume.id must remount volume3d viewport");
	});
});
