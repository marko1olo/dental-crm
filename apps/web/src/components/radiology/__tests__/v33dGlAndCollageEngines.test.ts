import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { buildBinaryStlFromTriangles } from "@dental/shared/radiology";
import type { CbctVoxelVolume } from "../cbctMprMath";
import { StreamingTwoTierVolumeStore } from "../dicomLoader/StreamingTwoTierVolumeStore";
import { buildEndoCriticCollage } from "../endoCritic/cbctEndoCriticSliceEngine";
import { buildMultiImplantCollage } from "../implantCollage/cbctMultiImplantCollageBuilder";
import {
	convertInt16HuToHalfFloat,
	getInt16ToHalfLut,
	UnifiedCbctSharedGlEngine,
} from "../mpr/webgl/UnifiedCbctSharedGlEngine";
import { buildSinusGbrAssessmentAndCollage } from "../sinusGbr/cbctSinusGbrVolumeEngine";
import {
	buildRegisteredStlBvhOverlay,
	runStlIcpRegistrationInWorkerOrFallback,
	sliceStlMeshOnMprPlane,
} from "../stlRegistrationWorkerBridge";

function makeSyntheticVolume(): CbctVoxelVolume {
	const width = 48;
	const height = 48;
	const depth = 48;
	const data = new Int16Array(width * height * depth).fill(-1000);
	for (let z = 12; z <= 36; z++) {
		for (let y = 12; y < 36; y++) {
			for (let x = 12; x < 36; x++) {
				const isWall = x === 12 || x === 35 || y === 12 || y === 35 || z <= 16 || z === 36;
				data[z * width * height + y * width + x] = isWall ? 2200 : -900;
			}
		}
	}
	return {
		id: "test-vol-v33d",
		dimensions: { width, height, depth },
		spacingMm: { x: 0.5, y: 0.5, z: 0.5 },
		originMm: { x: -12, y: -12, z: -12 },
		physicalSizeMm: { x: 24, y: 24, z: 24 },
		data,
		minHU: -1000,
		maxHU: 2200,
		isDisposed: false,
	};
}

describe("Wave V3-3D WebGL2 Shared Engine, OPFS Two-Tier Store & Collage Engines", () => {
	it("128KB INT16_TO_HALF_LUT encodes signed HU accurately and UnifiedCbctSharedGlEngine manages VRAM lease & dispose", () => {
		const lut = getInt16ToHalfLut();
		assert.equal(lut.byteLength, 131_072);
		const halfArr = convertInt16HuToHalfFloat(new Int16Array([-1000, 0, 1500, 3000]));
		assert.equal(halfArr[1], 0); // 0.0
		assert.ok((halfArr[0] ?? 0) & 0x8000); // negative sign bit for -1000

		let deletedTexCount = 0;
		let lostCtxCount = 0;
		const mockTexture: WebGLTexture = {};
		const mockGl = {
			MAX_3D_TEXTURE_SIZE: 1,
			TEXTURE_3D: 2,
			TEXTURE_WRAP_R: 3,
			TEXTURE_WRAP_S: 4,
			TEXTURE_WRAP_T: 5,
			TEXTURE_MIN_FILTER: 6,
			TEXTURE_MAG_FILTER: 7,
			CLAMP_TO_EDGE: 8,
			UNPACK_ALIGNMENT: 9,
			LINEAR: 10,
			NEAREST: 11,
			R16F: 12,
			RED: 13,
			HALF_FLOAT: 14,
			R16I: 15,
			RED_INTEGER: 16,
			SHORT: 17,
			canvas: null,
			isContextLost: () => false,
			getParameter: () => 512,
			createTexture: () => mockTexture,
			bindTexture: () => undefined,
			texParameteri: () => undefined,
			pixelStorei: () => undefined,
			getExtension: (name: string) =>
				name === "OES_texture_float_linear"
					? {}
					: name === "WEBGL_lose_context"
						? { loseContext: () => { lostCtxCount += 1; } }
						: null,
			texImage3D: () => undefined,
			deleteTexture: () => { deletedTexCount += 1; },
		};

		const engine = new UnifiedCbctSharedGlEngine();
		const vol = makeSyntheticVolume();
		const handle = engine.uploadOrGetVolume(mockGl, vol, { lowSpecMode: true });
		assert.ok(handle);
		assert.equal(handle.textureFormat, "R16F");
		assert.equal(handle.vramBytes, 48 * 48 * 48 * 2);

		const mockCanvas = {
			getContext: () => mockGl,
		};
		const ctx = engine.ensureContext(mockCanvas);
		assert.ok(ctx);
		const h2 = engine.uploadOrGetVolume(ctx, vol);
		assert.ok(h2);
		const deletedBeforeDispose = deletedTexCount;
		engine.dispose();
		// Probe texture (1x1x1 R16F) is already deleted inside detectR16fLinearSupport; dispose deletes the volume texture once.
		assert.equal(deletedTexCount - deletedBeforeDispose, 1);
		// ensureContext calls dispose() once on the previous contextless upload handle, then explicit engine.dispose() calls loseContext again.
		assert.equal(lostCtxCount, 2);
	});

	it("StreamingTwoTierVolumeStore keeps Tier-0 compact and extracts <= 12 MB native Tier-1 ROI", () => {
		const store = new StreamingTwoTierVolumeStore({
			volumeId: "big-scan",
			width: 256,
			height: 256,
			depth: 128,
			spacingMm: { x: 0.3, y: 0.3, z: 0.3 },
		});
		const slice = new Int16Array(256 * 256).fill(450);
		for (let z = 0; z < 128; z++) {
			slice[128 * 256 + 128] = 1000 + z;
			store.ingestSlice(z, slice);
		}
		const desc = store.getDescriptor();
		assert.equal(desc.tier0Stride, 2);
		assert.ok(desc.tier0Bytes < 6 * 1024 * 1024);

		const roi = store.readNativeRoiSubvolume([0, 0, 0], 36);
		assert.ok(roi.byteLength <= 12 * 1024 * 1024);
		assert.ok(roi.volume.dimensions.width > 64);
		assert.equal(roi.volume.isProgressivePreview, false);
		store.dispose();
	});

	it("STL worker fallback + 2D MPR BVH slicing + Endo/Sinus/Multi-Implant collage engines run cleanly", async () => {
		const vol = makeSyntheticVolume();
		const stlBytes = buildBinaryStlFromTriangles(
			[
				{ normal: [0, -0.707, 0.707], v0: [6, 6, -4], v1: [18, 6, -4], v2: [6, 18, 6] },
				{ normal: [0, -0.707, 0.707], v0: [18, 6, -4], v1: [18, 18, 6], v2: [6, 18, 6] },
			],
			"PATIENT_DOE_PII",
		);
		assert.ok(vol.data);
		const res = await runStlIcpRegistrationInWorkerOrFallback({
			requestId: "req-1",
			fileName: "jaw.stl",
			stlBytes: stlBytes.buffer.slice(
				stlBytes.byteOffset,
				stlBytes.byteOffset + stlBytes.byteLength,
			),
			volumeData: vol.data,
			dims: vol.dimensions,
			spacing: vol.spacingMm,
			registrationMode: "manual_kabsch",
		});
		assert.equal(res.scrubbedHeader, true);
		assert.equal(res.scanFormat, "stl");

		const overlay = buildRegisteredStlBvhOverlay({
			vertices: res.vertices,
			matrix4x4: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 5, 1],
			rmsErrorMm: 0.25,
			vertexSignedDistancesMm: [0.1],
		});
		const segments = sliceStlMeshOnMprPlane({
			overlay,
			planeNormal: [0, 0, 1],
			planePoint: [10, 10, 5],
		});
		assert.ok(segments.length >= 1);

		const endo = buildEndoCriticCollage({
			volume: vol,
			toothFdi: 26,
			rootLabel: "MB",
			rootCenterWorldMm: [0, 0, 0],
		});
		assert.equal(endo.panels.length, 8);
		assert.ok(endo.collageImageBase64.length > 32);

		const sinus = buildSinusGbrAssessmentAndCollage({
			volume: vol,
			side: "left",
			procedureType: "lateral_sinus_lift",
			seedWorldMm: [0, 0, 0],
			plannedLiftHeightMm: 8,
		});
		assert.ok(sinus.assessment.estimatedGraftVolumeCm3 >= 0);

		const multi = buildMultiImplantCollage({
			volume: vol,
			protocolType: "all_on_4",
			jaw: "mandible",
			implants: [
				{
					id: "i1",
					toothFdi: 35,
					brand: "Osstem",
					diameterMm: 4.0,
					lengthMm: 13,
					platformMm: [10, 8, 2],
					apexMm: [4, 2, -8],
					sleeveOffsetMm: 9,
					sleeveOuterDiameterMm: 5,
					sleeveHeightMm: 4.5,
					prostheticConnection: "conical_hex",
				},
			],
		});
		assert.equal(multi.biomechanics.implants.length, 1);
	});

	it("4. maps FDI root canal anatomy (#36 MB/ML/D vs #16 MB/DB/P vs #14 B/P vs #11 single) and keeps UI free of clutter/brands", async () => {
		const { CbctV33dEndoSubpanel, getRootCanalOptionsForFdi } = await import(
			"../mpr/modules/v33d/CbctV33dSinusEndoSubpanel"
		);
		assert.deepEqual(
			getRootCanalOptionsForFdi(36).map((o) => o.value),
			["single", "MB", "ML", "D"],
		);
		assert.deepEqual(
			getRootCanalOptionsForFdi(16).map((o) => o.value),
			["single", "MB", "DB", "P"],
		);
		assert.deepEqual(
			getRootCanalOptionsForFdi(14).map((o) => o.value),
			["single", "B", "P"],
		);
		assert.deepEqual(
			getRootCanalOptionsForFdi(11).map((o) => o.value),
			["single"],
		);

		const vol = makeSyntheticVolume();
		const stripComments = (s: string) => s.replace(/<!--.*?-->/g, "");
		const lowerMolarHtml = stripComments(
			renderToString(
				React.createElement(CbctV33dEndoSubpanel, {
					volume: vol,
					activeToothFdi: 36,
					crosshairMm: { x: 0, y: 0, z: 0 },
				}),
			),
		);
		assert.ok(lowerMolarHtml.includes("#36"));
		assert.ok(lowerMolarHtml.includes(">ML<"));
		assert.ok(lowerMolarHtml.includes(">D<"));
		assert.equal(lowerMolarHtml.includes(">DB<"), false);
		assert.equal(lowerMolarHtml.includes(">P<"), false);
		assert.equal(lowerMolarHtml.includes("E3 +"), false);
		assert.ok(lowerMolarHtml.includes("Устье"));

		const upperMolarHtml = stripComments(
			renderToString(
				React.createElement(CbctV33dEndoSubpanel, {
					volume: vol,
					activeToothFdi: 16,
					crosshairMm: { x: 0, y: 0, z: 0 },
				}),
			),
		);
		assert.ok(upperMolarHtml.includes("#16"));
		assert.ok(upperMolarHtml.includes(">DB<"));
		assert.ok(upperMolarHtml.includes(">P<"));
		assert.equal(upperMolarHtml.includes(">ML<"), false);
	});

	it("5. CbctRightSidebar enforces 1 Primary CTA, zero fake nerve clearance, zero brands, and clean endo focus", async () => {
		const { CbctRightSidebar } = await import("../mpr/CbctRightSidebar");
		const vol = makeSyntheticVolume();
		const refNull = { current: null };
		const baseProps = {
			isSidebarOpen: true,
			setIsSidebarOpen: () => {},
			mobileActiveTab: "planner",
			activeCrossSection: null,
			activeCrossSectionIdx: 0,
			setActiveCrossSectionIdx: () => {},
			crossSections: [],
			studioMode: "implant" as const,
			setStudioMode: () => {},
			implantAngulationDeg: 0,
			setImplantAngulationDeg: () => {},
			volume: vol,
			handleToggleMaximize: () => {},
			crossSectionBaseCanvasRef: refNull,
			crossSectionOverlayCanvasRef: refNull,
			handleCrossSectionMouseDown: () => {},
			handleCrossSectionMouseMove: () => {},
			handleCrossSectionMouseUp: () => {},
			dragImplantPart: null,
			hoveredImplantPart: null,
			handleFullResetViewport: () => {},
			maximizedViewport: null,
			windowWidth: 2000,
			windowLevel: 400,
			renderViewportOverlays: () => null,
			sampledVoxelHU: 480,
			handleSelectTooth: () => {},
			implant3DWorld: null,
			nerveAuditResult: {
				isDangerous: false,
				isWarning: false,
				netClearanceToCanalWallMm: 0,
				clinicalMessageRu: "Канал не размечен",
			},
			huSamplingResult: {
				status: "unmeasured" as const,
				overallMeanHU: 480,
				coronalMeanHU: 500,
				middleMeanHU: 480,
				apicalMeanHU: 460,
				corticalThicknessMm: 1.5,
				minHU: 200,
				maxHU: 900,
				sampleCount: 10,
			},
			currentImplantSpec: {
				id: "uni-40-10",
				brand: "osstem" as const,
				brandLabel: "Универсальный",
				diameterMm: 4.0,
				apexDiameterMm: 3.4,
				lengthMm: 10.0,
				platformColor: "#0d9488",
				articleCode: "UNI-4010",
				priceKopecks: 1500000,
			},
			nervePoints: [],
			setNervePoints: () => {},
			nerveTotalLengthMm: 0,
			selectedNerveNodeIdx: null,
			setSelectedNerveNodeIdx: () => {},
			displayBoneClass: "D2",
			displayMeanHU: 520,
			displayTorque: "35 Н·см",
			displayNerveClearanceMm: 1.5,
			displayDrillingProtocol: "Стандартный протокол",
			selectedBrand: "osstem" as const,
			setSelectedBrand: () => {},
			selectedDiameterMm: 4.0,
			setSelectedDiameterMm: () => {},
			selectedLengthMm: 10.0,
			setSelectedLengthMm: () => {},
			implantEntryXOffsetMm: 0,
			setImplantEntryXOffsetMm: () => {},
			setImplantEntryDepthMm: () => {},
			interpolatedNerve3DCount: 0,
			handleExportToEmr: () => {},
			handleExportPdfReport: () => {},
			handleExportToPlan: () => {},
			handleExportToSchedule: () => {},
			handleExportToFinance: () => {},
		};

		const stripComments = (s: string) => s.replace(/<!--.*?-->/g, "");
		const implantHtml = stripComments(renderToString(React.createElement(CbctRightSidebar, baseProps)));
		assert.ok(implantHtml.includes("Добавить в смету"), "Renders primary finance CTA");
		assert.ok(implantHtml.includes("В медкарту"), "Renders secondary EMR CTA");
		assert.equal(implantHtml.match(/hover:bg-\[var\(--primary-hover\)\]/g)?.length ?? 0, 1, "Only 1 Primary CTA in sidebar");
		assert.ok(implantHtml.includes("Канал не размечен"), "Shows honest unmeasured nerve state when <2 points");
		assert.equal(implantHtml.includes("Нерв 1.5 мм"), false, "Must NEVER render fabricated 1.5 mm nerve clearance");
		for (const forbiddenBrand of ["Straumann", "Nobel", "Osstem", "Dentium", "MIS"]) {
			assert.equal(implantHtml.includes(forbiddenBrand), false, `Forbidden brand leaked: ${forbiddenBrand}`);
		}
		assert.equal(implantHtml.includes(">Эндо<"), false, "3D Lab accordion in Implant mode must exclude duplicate Эндо tab");

		const tracedHtml = stripComments(
			renderToString(
				React.createElement(CbctRightSidebar, {
					...baseProps,
					interpolatedNerve3DCount: 3,
					displayNerveClearanceMm: 2.8,
				}),
			),
		);
		assert.ok(tracedHtml.includes("Нерв 2.8 мм"), "Shows measured nerve clearance when canal has >= 2 points");

		const endoHtml = renderToString(
			React.createElement(CbctRightSidebar, {
				...baseProps,
				studioMode: "endo",
			}),
		);
		assert.ok(endoHtml.includes("cbct-v33d-endo-panel"), "Endo studio mode renders Endo subpanel in right console");
		assert.ok(endoHtml.includes("Сохранить в карту"), "Endo studio mode shows medical record CTA");
	});

	// ─── 11. Zero-phantom honesty when volume=null or activeCrossSection=null / unmeasured HU ──
	it("6. CbctRightSidebar never renders phantom #48/#46/#36, D3, or 35 Н·см when volume is null or HU is unmeasured", async () => {
		const { CbctRightSidebar } = await import("../mpr/CbctRightSidebar");
		const refNull = { current: null };
		const unmeasuredProps = {
			isSidebarOpen: true,
			setIsSidebarOpen: () => {},
			mobileActiveTab: "planner",
			activeCrossSection: null,
			activeCrossSectionIdx: 0,
			setActiveCrossSectionIdx: () => {},
			crossSections: [],
			studioMode: "implant" as const,
			setStudioMode: () => {},
			implantAngulationDeg: 0,
			setImplantAngulationDeg: () => {},
			volume: null,
			handleToggleMaximize: () => {},
			crossSectionBaseCanvasRef: refNull,
			crossSectionOverlayCanvasRef: refNull,
			handleCrossSectionMouseDown: () => {},
			handleCrossSectionMouseMove: () => {},
			handleCrossSectionMouseUp: () => {},
			dragImplantPart: null,
			hoveredImplantPart: null,
			handleFullResetViewport: () => {},
			maximizedViewport: null,
			windowWidth: 2000,
			windowLevel: 400,
			renderViewportOverlays: () => null,
			sampledVoxelHU: 0,
			handleSelectTooth: () => {},
			implant3DWorld: null,
			nerveAuditResult: {
				isDangerous: false,
				isWarning: false,
				netClearanceToCanalWallMm: 0,
				clinicalMessageRu: "Канал не размечен",
			},
			huSamplingResult: {
				coronalCrestalHU: 0,
				trabecularCoreHU: 0,
				apicalBaseHU: 0,
				overallMeanHU: 0,
				status: "unmeasured" as const,
			},
			currentImplantSpec: {
				id: "uni-40-10",
				brand: "osstem" as const,
				brandName: "Универсальный",
				lineName: "Стандарт",
				diameterMm: 4.0,
				apexDiameterMm: 3.4,
				lengthMm: 10.0,
				platformDiameterMm: 4.0,
				articleNumber: "UNI-4010",
				priceKopecks: 1500000,
			},
			nervePoints: [],
			setNervePoints: () => {},
			nerveTotalLengthMm: 0,
			selectedNerveNodeIdx: null,
			setSelectedNerveNodeIdx: () => {},
			displayBoneClass: "—",
			displayMeanHU: null,
			displayTorque: "—",
			displayNerveClearanceMm: null,
			displayDrillingProtocol: "Плотность не измерялась (загрузите КЛКТ)",
			selectedBrand: "osstem" as const,
			setSelectedBrand: () => {},
			selectedDiameterMm: 4.0,
			setSelectedDiameterMm: () => {},
			selectedLengthMm: 10.0,
			setSelectedLengthMm: () => {},
			implantEntryXOffsetMm: 0,
			setImplantEntryXOffsetMm: () => {},
			setImplantEntryDepthMm: () => {},
			interpolatedNerve3DCount: 0,
			handleExportToEmr: () => {},
			handleExportPdfReport: () => {},
			handleExportToPlan: () => {},
			handleExportToSchedule: () => {},
			handleExportToFinance: () => {},
		};
		const stripComments = (s: string) => s.replace(/<!--.*?-->/g, "");
		const stripSelectOptions = (s: string) => s.replace(/<option[\s\S]*?<\/option>/g, "");
		const implantHtml = stripSelectOptions(stripComments(renderToString(React.createElement(CbctRightSidebar, unmeasuredProps))));
		assert.ok(implantHtml.includes("Зуб не выбран"));
		assert.ok(implantHtml.includes("Плотность не измерялась"));
		for (const phantom of ["#48", "#46", "#36", "D3", "35 Н·см", "480 HU"]) {
			assert.equal(implantHtml.includes(phantom), false, `Implant sidebar leaked phantom "${phantom}" without volume/HU`);
		}

		const endoHtml = stripSelectOptions(stripComments(renderToString(React.createElement(CbctRightSidebar, { ...unmeasuredProps, studioMode: "endo" }))));
		assert.ok(endoHtml.includes("Не выбран"));
		for (const phantom of ["#48", "#46", "#36", "D3", "35 Н·см"]) {
			assert.equal(endoHtml.includes(phantom), false, `Endo sidebar leaked phantom "${phantom}" without volume/tooth`);
		}

		const { CbctMprImplantStudioModal } = await import("../CbctMprImplantStudioModal");
		const modalHtml = stripComments(
			renderToString(
				React.createElement(CbctMprImplantStudioModal, {
					isOpen: true,
					onClose: () => {},
					initialVolume: null,
					initialStudioMode: "implant",
					initialSidebarOpen: false,
				}),
			),
		);
		assert.equal(modalHtml.includes('data-testid="cbct-mobile-bottom-bar"'), false, "Mobile bottom bar must be hidden when volume is null");
		for (const phantom of ["#48", "#46", "#36", "D3 ·", "35 Н·см", "Ø4.0×10.0"]) {
			assert.equal(modalHtml.includes(phantom), false, `Empty CBCT modal leaked phantom "${phantom}" before volume load`);
		}
	});
});
