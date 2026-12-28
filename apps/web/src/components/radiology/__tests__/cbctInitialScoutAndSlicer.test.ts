import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import {
	applyAnalyticsGuardToMagneticPoints,
	worldMmToScoutNorm,
	type CbctOneShotScoutVerdictV1,
} from "@dental/shared/radiology";
import { runOffscreenBackgroundVoxelSlicer } from "../../../workers/offscreenBackgroundSlicerBridge";
import {
	autoDetectDentalArch,
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	DEFAULT_MAXILLARY_ARCH_ANCHORS,
} from "../dentalCurveEngine";
import { createEmptyCbctVolume, worldMmToVoxel, type CbctVoxelVolume } from "../cbctMprMath";
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";

function inflatePngRgbaBytes(png: Buffer): Uint8Array {
	const idatChunks: Buffer[] = [];
	let pos = 8;
	let width = 0;
	let height = 0;
	while (pos + 8 <= png.length) {
		const len = png.readUInt32BE(pos);
		const type = png.toString("ascii", pos + 4, pos + 8);
		const data = png.subarray(pos + 8, pos + 8 + len);
		if (type === "IHDR") {
			width = data.readUInt32BE(0);
			height = data.readUInt32BE(4);
		} else if (type === "IDAT") {
			idatChunks.push(data);
		} else if (type === "IEND") {
			break;
		}
		pos += 12 + len;
	}
	const raw = inflateSync(Buffer.concat(idatChunks));
	const rowBytes = width * 4;
	const rgba = new Uint8Array(height * rowBytes);
	for (let y = 0; y < height; y++) {
		const srcOff = y * (1 + rowBytes) + 1;
		rgba.set(raw.subarray(srcOff, srcOff + rowBytes), y * rowBytes);
	}
	return rgba;
}
import { CbctInitialScoutPanel } from "../mpr/sidebar/CbctInitialScoutPanel";
import {
	encodeRgbaToBase64JpegIfAvailable,
	encodeRgbaToBase64Png,
	getCollagePanelChromePx,
	renderPanelsCollageRgba,
} from "../scout/cbctCollagePngEncoder";
import {
	applyOneShotScoutVerdictWithGuard,
	buildCbctOneShotScoutCollage,
	resolveScoutAxialZPlanes,
} from "../scout/cbctOneShotScoutCollageBuilder";
import {
	buildOpgMultimodalBatch,
	offsetArchAlongOutwardNormal,
} from "../scout/opgMultimodalBatchBuilder";

function paintSphereHU(
	volume: CbctVoxelVolume,
	xMm: number,
	yMm: number,
	zMm: number,
	radiusMm: number,
	hu: number,
): void {
	const sp = volume.spacingMm.x || 0.5;
	const { width, height, depth } = volume.dimensions;
	const data = volume.data!;
	const sliceVox = width * height;
	const vox = worldMmToVoxel({ x: xMm, y: yMm, z: zMm }, volume);
	const rVox = Math.max(1, Math.round(radiusMm / sp));
	const rzVox = Math.max(1, Math.round(radiusMm / (Math.abs(volume.spacingMm.z) || sp)));

	for (let dz = -rzVox; dz <= rzVox; dz++) {
		for (let dy = -rVox; dy <= rVox; dy++) {
			for (let dx = -rVox; dx <= rVox; dx++) {
				if (Math.hypot(dx * sp, dy * sp) <= radiusMm) {
					const x = vox.x + dx;
					const y = vox.y + dy;
					const z = vox.z + dz;
					if (x >= 0 && x < width && y >= 0 && y < height && z >= 0 && z < depth) {
						const idx = z * sliceVox + y * width + x;
						if (hu > (data[idx] ?? -1000)) data[idx] = hu;
					}
				}
			}
		}
	}
}

function buildDentateDualArchPhantom(): CbctVoxelVolume {
	const vol = createEmptyCbctVolume(160, 160, 56, 0.5, -1000);
	(vol as { originMm: { x: number; y: number; z: number } }).originMm = { x: -40, y: -70, z: -14 };
	for (const a of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
		paintSphereHU(vol, a.positionMm.x, a.positionMm.y, -8.5, 4.0, 950);
		paintSphereHU(vol, a.positionMm.x, a.positionMm.y, -4.0, 2.5, 2200);
	}
	for (const a of DEFAULT_MAXILLARY_ARCH_ANCHORS) {
		paintSphereHU(vol, a.positionMm.x, a.positionMm.y, 8.0, 4.0, 880);
		paintSphereHU(vol, a.positionMm.x, a.positionMm.y, 4.0, 2.5, 2150);
	}
	return vol;
}

function buildEdentulousDualArchPhantom(): CbctVoxelVolume {
	const vol = createEmptyCbctVolume(160, 160, 56, 0.5, -1000);
	(vol as { originMm: { x: number; y: number; z: number } }).originMm = { x: -40, y: -70, z: -14 };
	// Pure bone ridges (420..520 HU), zero enamel crowns
	for (const a of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
		paintSphereHU(vol, a.positionMm.x, a.positionMm.y, -8.0, 4.2, 520);
	}
	for (const a of DEFAULT_MAXILLARY_ARCH_ANCHORS) {
		paintSphereHU(vol, a.positionMm.x, a.positionMm.y, 8.0, 4.2, 470);
	}
	return vol;
}

describe("CBCT One-Shot Scout Collage, 4-6 OPG Batch, Analytics Guard & Offscreen Background Slicer", () => {
	it("1. Builds 4-panel CbctOneShotScoutCollageV1 PNG (with 0..1000 grid) & 6 shifted OPG frames", () => {
		const vol = buildDentateDualArchPhantom();
		const built = buildCbctOneShotScoutCollage(vol, {
			targetWidthPx: 1024,
			targetHeightPx: 768,
		});

		const pngBytes = Buffer.from(built.request.collageImageBase64, "base64");
		assert.equal(pngBytes[0], 0x89);
		assert.equal(pngBytes[1], 0x50);
		assert.equal(pngBytes[2], 0x4e);
		assert.equal(pngBytes[3], 0x47);
		assert.equal(built.request.collageWidthPx, 1024);
		assert.equal(built.request.collageHeightPx, 768);
		assert.equal(built.request.analyticsDraft.archPointsMaxilla5Norm.length, 5);
		assert.equal(built.request.analyticsDraft.archPointsMandible5Norm.length, 5);

		const opgBatch = buildOpgMultimodalBatch(vol, {
			maxillaArch: built.maxillaArch,
			mandibleArch: built.mandibleArch,
		});
		assert.equal(opgBatch.frames.length, 6);
		assert.deepEqual(
			opgBatch.frames.map((f) => f.viewId),
			["V1_CORE", "V2_ANT_PLUS", "V3_POST_MINUS", "V4_MAXILLA_OPT", "V5_MANDIBLE_OPT", "V6_SHARP_THIN"],
		);
		for (const frame of opgBatch.frames) {
			const hdr = Buffer.from(frame.imageBase64, "base64");
			assert.equal(hdr[0], 0x89);
			assert.equal(hdr[1], 0x50);
			assert.equal(frame.gridSpec.xMax, 1000);
			assert.equal(frame.gridSpec.yMax, 1000);
		}
	});

	it("2. Analytics Guard rejects hallucinated air points & snaps cortical offset onto real ridge on edentulous volume", () => {
		const vol = buildEdentulousDualArchPhantom();
		const built = buildCbctOneShotScoutCollage(vol, {
			targetWidthPx: 640,
			targetHeightPx: 480,
		});
		assert.equal(built.maxillaArch.isEdentulous, true);
		assert.equal(built.mandibleArch.isEdentulous, true);

		// Hallucinate point 0 & 4 into outer air (0, 0) / (999, 999), and offset point 2 slightly (+1.5mm)
		const mandNorm = built.request.analyticsDraft.archPointsMandible5Norm;
		const perturbedMand = mandNorm.map((p, idx) => {
			if (idx === 0) return { ...p, xNorm: 15, yNorm: 15 };
			if (idx === 4) return { ...p, xNorm: 985, yNorm: 985 };
			if (idx === 2) {
				const orig = built.mandibleArch.magneticControlPoints![2]!;
				const shifted = worldMmToScoutNorm(orig.xMm + 1.5, orig.yMm + 1.0, built.request.mandibleBoundsMm);
				return { ...p, xNorm: shifted.xNorm, yNorm: shifted.yNorm };
			}
			return p;
		});

		const adversarialVerdict: CbctOneShotScoutVerdictV1 = {
			jawTopologyDetected: "full_both_jaws",
			isEdentulousMaxilla: true,
			isEdentulousMandible: true,
			archPointsMaxilla5: built.request.analyticsDraft.archPointsMaxilla5Norm,
			archPointsMandible5: perturbedMand,
			zCorrectionMaxillaMm: 0,
			zCorrectionMandibleMm: 0,
			teeth: [],
			edentulousSegments: {
				maxillaZones: ["Полная адентия ВЧ"],
				mandibleZones: ["Полная адентия НЧ"],
				implantTargetsFdi: [36, 46],
			},
			backgroundSlicerTargets: [],
			draftTreatmentPlanCandidates: [],
			uncertainQuestionsRu: [],
			clinicalSummaryRu: "Полная адентия обеих челюстей.",
			isAdvisoryOnly: true,
			clinicalDisclaimerRu: "Справочно.",
		};

		const guarded = applyOneShotScoutVerdictWithGuard({
			volume: vol,
			maxillaArch: built.maxillaArch,
			mandibleArch: built.mandibleArch,
			verdict: adversarialVerdict,
			maxillaBoundsMm: built.request.maxillaBoundsMm,
			mandibleBoundsMm: built.request.mandibleBoundsMm,
		});

		assert.ok(
			(guarded.guardedVerdict.analyticsGuardAudit?.rejectedMandibleCount ?? 0) >= 2,
			"Analytics Guard must reject air-hallucinated handles back to 0-ML analytics",
		);
		assert.equal(guarded.guardedVerdict.analyticsGuardAudit?.usedAnalyticsFallback, true);
		// Ensure final guarded handle 0 is NOT at corner air
		const h0 = guarded.mandibleArch.magneticControlPoints![0]!;
		assert.ok(h0.xMm > -35 && h0.xMm < 35, `Expected clamped/reverted handle X, got ${h0.xMm}`);

		// Direct guard check on synthetic context rejecting air < boneFloorHu
		const directGuard = applyAnalyticsGuardToMagneticPoints({
			vlmPoints: [{ index: 0, role: "right_molar", xNorm: 0, yNorm: 0, confidence: 0.9 }],
			analyticsPoints: [{ index: 0, role: "right_molar", label: "RM", xMm: -20, yMm: -10 }],
			context: {
				bounds: built.request.mandibleBoundsMm,
				boneFloorHu: 250,
				sampleRidgePeakNearWorldMm: (x) =>
					x < -28 ? { peakHu: -900, snappedXMm: x, snappedYMm: 0 } : { peakHu: 520, snappedXMm: x, snappedYMm: 0 },
			},
		});
		assert.equal(directGuard.rejectedCount, 1);
		assert.equal(directGuard.pointsMm[0]?.xMm, -20);
	});

	it("3. OffscreenBackgroundVoxelSlicer handles 4/6/9/12/16 slices @ 1/1.5/2mm & respects AbortController", async () => {
		const vol = buildDentateDualArchPhantom();
		const mand = autoDetectDentalArch(vol, "mandible");

		for (const sliceCount of [4, 6, 9, 12, 16] as const) {
			const res = await runOffscreenBackgroundVoxelSlicer({
				volume: vol,
				archCurve: mand,
				toothFdi: 46,
				sliceCount,
				stepMm: sliceCount === 9 ? 1.5 : sliceCount === 4 ? 1 : 2,
			});
			assert.equal(res.slices.length, sliceCount);
			assert.equal(res.slices[0]?.buccalSideLabel, "B");
			assert.equal(res.slices[0]?.lingualSideLabel, "L");
			const png = Buffer.from(res.collageImageBase64, "base64");
			assert.equal(png[0], 0x89);
			assert.equal(png[1], 0x50);
			// Verify 0..1000 dashed teal coordinate grid is rendered on cross-section collage pixels
			let tealGridPixels = 0;
			const rawBytes = inflatePngRgbaBytes(png);
			for (let i = 0; i < rawBytes.length; i += 4) {
				const r = rawBytes[i] ?? 0;
				const g = rawBytes[i + 1] ?? 0;
				const b = rawBytes[i + 2] ?? 0;
				if (g > r + 25 && b > r + 20 && g >= 70) {
					tealGridPixels++;
				}
			}
			assert.ok(
				tealGridPixels >= sliceCount * 40,
				`Expected 0..1000 coordinate grid pixels on ${sliceCount}-slice collage, got ${tealGridPixels}`,
			);
		}

		const abortCtrl = new AbortController();
		abortCtrl.abort();
		await assert.rejects(
			() =>
				runOffscreenBackgroundVoxelSlicer({
					volume: vol,
					archCurve: mand,
					toothFdi: 46,
					sliceCount: 9,
					stepMm: 1.5,
					signal: abortCtrl.signal,
				}),
			/abort/i,
		);
	});

	it("4. CbctInitialScoutPanel renders clean surgical UI with ZERO dev-jargon or regulatory codes", () => {
		const html = renderToString(
			React.createElement(CbctInitialScoutPanel, {
				volume: null,
				jawType: "mandible",
				activeToothFdi: 36,
			}),
		);
		assert.ok(html.includes("Первичный разбор КЛКТ"));
		assert.ok(html.includes("Запустить первичный разбор"));
		assert.ok(html.includes("Панорамный скан (4–6 слоёв)"));
		for (const banned of ["1 клик", "<50мс", "LLM", "RAG", "BiDi", "indexeddb", "UUID", "воркер", "043/у", "804н", "54-ФЗ", "WebGL2"]) {
			assert.equal(html.includes(banned), false, `UI must not expose dev/regulatory token "${banned}"`);
		}
	});

	it("5. Separates AXIAL MAXILLA & AXIAL MANDIBLE to mid-root planes, keeps edentulous/single-jaw safe, and avoids overlapping crowns", () => {
		const tallVol = createEmptyCbctVolume(160, 160, 156, 0.5, -1000);
		(tallVol as { originMm: { x: number; y: number; z: number } }).originMm = { x: -40, y: -70, z: -39 };
		const baseMand = autoDetectDentalArch(buildDentateDualArchPhantom(), "mandible");
		const baseMax = autoDetectDentalArch(buildDentateDualArchPhantom(), "maxilla");

		const dentalPlanes = resolveScoutAxialZPlanes(
			tallVol,
			{ ...baseMax, jawGeometryClass: "full_both_jaws", planeZMm: 0.1, isEdentulous: false },
			{ ...baseMand, jawGeometryClass: "full_both_jaws", planeZMm: -4.4, isEdentulous: false },
		);
		assert.ok(dentalPlanes.zMaxAxialMm >= 8.0, `Expected maxilla mid-root Z >= 8.0mm, got ${dentalPlanes.zMaxAxialMm}`);
		assert.ok(dentalPlanes.zMandAxialMm <= -12.0, `Expected mandible mid-root Z <= -12.0mm, got ${dentalPlanes.zMandAxialMm}`);
		assert.ok(dentalPlanes.zMaxAxialMm - dentalPlanes.zMandAxialMm >= 20.0);
		assert.ok(dentalPlanes.slabThicknessMm <= 6.0);
		// Verify zero slab overlap between maxilla and mandible axial views
		assert.ok(
			dentalPlanes.zMaxAxialMm - dentalPlanes.slabThicknessMm * 0.5 >
				dentalPlanes.zMandAxialMm + dentalPlanes.slabThicknessMm * 0.5,
			"Maxilla and mandible axial slabs must not overlap",
		);

		const edentulousPlanes = resolveScoutAxialZPlanes(
			tallVol,
			{ ...baseMax, jawGeometryClass: "full_both_jaws", planeZMm: 6.5, isEdentulous: true },
			{ ...baseMand, jawGeometryClass: "full_both_jaws", planeZMm: -7.5, isEdentulous: true },
		);
		assert.equal(edentulousPlanes.zMaxAxialMm, 6.5);
		assert.equal(edentulousPlanes.zMandAxialMm, -7.5);

		const singleJawVol = createEmptyCbctVolume(100, 100, 72, 0.5, -1000);
		(singleJawVol as { originMm: { x: number; y: number; z: number } }).originMm = { x: -25, y: -25, z: -18 };
		const singlePlanes = resolveScoutAxialZPlanes(
			singleJawVol,
			{ ...baseMax, jawGeometryClass: "maxilla_only", jawPresence: "upper_only", planeZMm: 4.0, isEdentulous: false },
			{ ...baseMand, jawGeometryClass: "maxilla_only", jawPresence: "upper_only", planeZMm: 4.0, isEdentulous: false },
		);
		assert.equal(singlePlanes.zMaxAxialMm, 4.0);
	});

	it("6. Deflates scout PNG (<40% raw), strips draft orange markers by default, and renders non-overlapping X (A..J) + Y (0..1000) gutters", () => {
		const vol = buildDentateDualArchPhantom();
		const cleanBuilt = buildCbctOneShotScoutCollage(vol, {
			targetWidthPx: 1024,
			targetHeightPx: 768,
		});
		const cleanPng = Buffer.from(cleanBuilt.request.collageImageBase64, "base64");
		assert.ok(
			cleanPng.length < 1024 * 768 * 4 * 0.4,
			`Expected zlib-compressed PNG < 40% raw RGBA size, got ${cleanPng.length} bytes`,
		);

		const countOrangeMarkers = (rgba: Uint8Array): number => {
			let count = 0;
			for (let i = 0; i < rgba.length; i += 4) {
				const r = rgba[i] ?? 0;
				const g = rgba[i + 1] ?? 0;
				const b = rgba[i + 2] ?? 0;
				// Alpha-blended orange marker ([245, 158, 11] @ 0.95), excluding amber R/L tags ([251, 191, 36])
				if (r >= 210 && g >= 125 && g <= 172 && b <= 40 && r - b >= 170) {
					count++;
				}
			}
			return count;
		};
		assert.equal(countOrangeMarkers(inflatePngRgbaBytes(cleanPng)), 0, "VLM scout collage must not draw orange draft dots by default");

		const debugBuilt = buildCbctOneShotScoutCollage(vol, {
			targetWidthPx: 1024,
			targetHeightPx: 768,
			drawDraftPoints: true,
		});
		assert.ok(
			countOrangeMarkers(inflatePngRgbaBytes(Buffer.from(debugBuilt.request.collageImageBase64, "base64"))) >= 200,
			"drawDraftPoints=true should render orange draft handle markers",
		);

		// Verify dedicated header, top X-axis strip, and left Y-axis gutter layout (no header/A collision)
		const cellW = 700;
		const cellH = 500;
		const chrome = getCollagePanelChromePx(cellW, true);
		const testImg = new Uint8ClampedArray(200 * 200 * 4).fill(40);
		const collage = renderPanelsCollageRgba({
			columns: 1,
			rows: 1,
			targetWidthPx: cellW,
			targetHeightPx: cellH,
			panels: [{ title: "AXIAL MAXILLA Z=10.0MM", rgba: testImg, srcWidth: 200, srcHeight: 200, drawGrid: true, gridCols: 10, gridRows: 10, mmPerPx: 0.25 }],
		});
		const countTealLabelPx = (x0: number, y0: number, x1: number, y1: number): number => {
			let hits = 0;
			for (let y = y0; y < y1; y++) {
				for (let x = x0; x < x1; x++) {
					const idx = (y * cellW + x) * 4;
					if ((collage[idx + 1] ?? 0) >= 200 && (collage[idx + 2] ?? 0) >= 190 && (collage[idx] ?? 0) < 120) hits++;
				}
			}
			return hits;
		};
		const usableW = cellW - chrome.axisLeftW - chrome.axisRightW;
		const usableH = cellH - chrome.headerH - chrome.axisTopH - chrome.footerH;
		const fitScale = Math.min(usableW / 200, usableH / 200);
		const drawW = Math.round(200 * fitScale);
		const offX = chrome.axisLeftW + Math.floor((usableW - drawW) / 2);
		assert.equal(countTealLabelPx(0, 0, cellW, chrome.headerH), 0, "Header strip must not contain teal X-axis labels");
		assert.ok(countTealLabelPx(offX, chrome.headerH, offX + drawW, chrome.headerH + chrome.axisTopH) >= 50, "Top X-axis strip must render A..J labels");
		assert.ok(countTealLabelPx(0, chrome.headerH + chrome.axisTopH, offX, cellH - chrome.footerH) >= 80, "Left Y-axis gutter must render 0..1000 labels");
	});

	it("7. Generates 6 strictly distinct OPG frames with outward buccal/lingual normal shifts and jaw-specific Z focus", () => {
		const vol = createEmptyCbctVolume(160, 160, 120, 0.5, -1000);
		(vol as { originMm: { x: number; y: number; z: number } }).originMm = { x: -40, y: -70, z: -30 };
		// Populate distinct anatomy: buccal cortical ridge, lingual lesion, upper roots, lower roots
		for (const a of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
			paintSphereHU(vol, a.positionMm.x, a.positionMm.y, -11.0, 3.0, 950);
			paintSphereHU(vol, a.positionMm.x, a.positionMm.y, -3.0, 2.2, 2200);
		}
		for (const a of DEFAULT_MAXILLARY_ARCH_ANCHORS) {
			paintSphereHU(vol, a.positionMm.x, a.positionMm.y, 11.0, 3.2, 880);
			paintSphereHU(vol, a.positionMm.x, a.positionMm.y, 2.5, 2.2, 2100);
		}
		// Asymmetric buccal vs lingual landmarks so normal shifts MUST produce distinct frames
		paintSphereHU(vol, 0, -58.0, -3.0, 2.2, 2400); // labial/buccal anterior marker
		paintSphereHU(vol, 0, -49.5, -3.0, 2.2, 1900); // lingual anterior marker
		paintSphereHU(vol, -31.5, -24.0, -4.0, 2.4, 2450); // buccal right molar marker
		paintSphereHU(vol, -23.0, -24.0, -4.0, 2.4, 1850); // lingual right molar marker

		const maxArch = autoDetectDentalArch(vol, "maxilla");
		const mandArch = autoDetectDentalArch(vol, "mandible");

		// Verify outward normal direction explicitly: +3.5mm pushes incisors forward (-Y) & molars outward (|X|)
		const buccalArch = offsetArchAlongOutwardNormal(mandArch, 3.5, vol);
		const lingualArch = offsetArchAlongOutwardNormal(mandArch, -3.5, vol);
		const midIdx = Math.floor(mandArch.splinePointsMm.length / 2);
		assert.ok(
			(buccalArch.splinePointsMm[midIdx]?.y ?? 0) < (lingualArch.splinePointsMm[midIdx]?.y ?? 0) - 4.0,
			"Buccal (+3.5mm) incisor midpoint must sit strictly anterior (-Y) of lingual (-3.5mm) midpoint",
		);
		assert.ok(
			Math.abs(buccalArch.splinePointsMm[0]?.x ?? 0) > Math.abs(lingualArch.splinePointsMm[0]?.x ?? 0) + 3.0,
			"Buccal (+3.5mm) molar wing must sit strictly outward laterally of lingual (-3.5mm) wing",
		);

		const batch = buildOpgMultimodalBatch(vol, { maxillaArch: maxArch, mandibleArch: mandArch });
		assert.equal(batch.frames.length, 6);
		const byId = new Map(batch.frames.map((f) => [f.viewId, f]));
		assert.equal(byId.get("V2_ANT_PLUS")?.offsetMm, 3.5);
		assert.equal(byId.get("V3_POST_MINUS")?.offsetMm, -3.5);
		assert.ok((byId.get("V4_MAXILLA_OPT")?.centerZMm ?? -999) > (byId.get("V1_CORE")?.centerZMm ?? 999));
		assert.ok((byId.get("V5_MANDIBLE_OPT")?.centerZMm ?? 999) < (byId.get("V1_CORE")?.centerZMm ?? -999));

		const hashes = new Set<string>();
		const decoded = batch.frames.map((f) => {
			const buf = Buffer.from(f.imageBase64, "base64");
			hashes.add(createHash("sha256").update(buf).digest("hex"));
			const ihdrPos = buf.indexOf(Buffer.from("IHDR"));
			const encW = buf.readUInt32BE(ihdrPos + 4);
			const encH = buf.readUInt32BE(ihdrPos + 8);
			return { id: f.viewId, encW, encH, rgba: inflatePngRgbaBytes(buf) };
		});
		assert.equal(hashes.size, 6, "All 6 OPG frames must have distinct PNG content hashes");
		for (let i = 0; i < decoded.length; i++) {
			for (let j = i + 1; j < decoded.length; j++) {
				const a = decoded[i]!;
				const b = decoded[j]!;
				const w = Math.min(a.encW, b.encW);
				const h = Math.min(a.encH, b.encH);
				let diff = 0;
				let px = 0;
				for (let y = 0; y < h; y += 2) {
					for (let x = 0; x < w; x += 2) {
						diff += Math.abs((a.rgba[(y * a.encW + x) * 4] ?? 0) - (b.rgba[(y * b.encW + x) * 4] ?? 0));
						px++;
					}
				}
				const mad = diff / Math.max(1, px);
				assert.ok(mad > 0.5, `Expected distinct OPG frames for ${a.id} vs ${b.id}, got meanAbsDiff=${mad.toFixed(2)}`);
			}
		}
	});

	it("8. Encodes RFC-compliant PNGs via fflate zlibSync with valid signature, CRCs, zlib header, Adler-32, and exact RGBA round-trip", () => {
		const crc32Table = new Uint32Array(256);
		for (let n = 0; n < 256; n++) {
			let c = n;
			for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			crc32Table[n] = c >>> 0;
		}
		const computeCrc32 = (bytes: Uint8Array): number => {
			let c = 0xffffffff;
			for (let i = 0; i < bytes.length; i++) {
				c = (crc32Table[(c ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
			}
			return (c ^ 0xffffffff) >>> 0;
		};
		const computeAdler32 = (bytes: Uint8Array): number => {
			let s1 = 1;
			let s2 = 0;
			for (let i = 0; i < bytes.length; i++) {
				s1 = (s1 + (bytes[i] ?? 0)) % 65521;
				s2 = (s2 + s1) % 65521;
			}
			return ((s2 << 16) | s1) >>> 0;
		};

		const w = 17;
		const h = 13;
		const src = new Uint8ClampedArray(w * h * 4);
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				const o = (y * w + x) * 4;
				src[o] = (x * 15) & 0xff;
				src[o + 1] = (y * 19) & 0xff;
				src[o + 2] = ((x * 7 + y * 11) * 3) & 0xff;
				src[o + 3] = (x + y) % 5 === 0 ? 128 : 255;
			}
		}

		for (const level of [0, 6] as const) {
			const png = Buffer.from(encodeRgbaToBase64Png(src, w, h, level), "base64");
			assert.deepEqual(
				Array.from(png.subarray(0, 8)),
				[137, 80, 78, 71, 13, 10, 26, 10],
				`Invalid PNG signature at level=${level}`,
			);
			const idatParts: Buffer[] = [];
			const chunkTypes: string[] = [];
			let ihdrDims: [number, number] = [0, 0];
			let pos = 8;
			while (pos + 12 <= png.length) {
				const len = png.readUInt32BE(pos);
				const type = png.toString("ascii", pos + 4, pos + 8);
				const data = png.subarray(pos + 8, pos + 8 + len);
				const storedCrc = png.readUInt32BE(pos + 8 + len);
				const expectedCrc = computeCrc32(png.subarray(pos + 4, pos + 8 + len));
				assert.equal(storedCrc, expectedCrc, `CRC32 mismatch on chunk ${type} at level=${level}`);
				chunkTypes.push(type);
				if (type === "IHDR") {
					ihdrDims = [data.readUInt32BE(0), data.readUInt32BE(4)];
					assert.equal(data[8], 8, "Expected 8-bit depth");
					assert.equal(data[9], 6, "Expected RGBA color type 6");
					assert.equal(data[10], 0);
					assert.equal(data[11], 0);
					assert.equal(data[12], 0);
				} else if (type === "IDAT") {
					idatParts.push(data);
				}
				pos += 12 + len;
			}
			assert.equal(pos, png.length, "Trailing garbage bytes after IEND");
			assert.deepEqual(chunkTypes, ["IHDR", "IDAT", "IEND"]);
			assert.deepEqual(ihdrDims, [w, h]);

			const zlibStream = Buffer.concat(idatParts);
			const cmf = zlibStream[0] ?? 0;
			const flg = zlibStream[1] ?? 0;
			assert.equal(cmf & 0x0f, 8, "zlib CM must be deflate (8)");
			assert.equal(((cmf << 8) | flg) % 31, 0, "zlib FCHECK header must be divisible by 31");
			assert.equal((flg & 0x20) !== 0, false, "zlib FDICT flag must be 0");

			const rawScanlines = inflateSync(zlibStream);
			assert.equal(rawScanlines.length, h * (1 + w * 4));
			const storedAdler = zlibStream.readUInt32BE(zlibStream.length - 4);
			assert.equal(storedAdler, computeAdler32(rawScanlines), "zlib Adler-32 trailer mismatch");

			const decoded = inflatePngRgbaBytes(png);
			assert.deepEqual(Array.from(decoded), Array.from(src), `Pixel round-trip mismatch at level=${level}`);
		}

		// Headless Node fallback emits PNG with identical pixel payload
		const fallback = encodeRgbaToBase64JpegIfAvailable(src, w, h, 0.9);
		assert.equal(fallback.mimeType, "image/png");
		assert.deepEqual(
			Array.from(inflatePngRgbaBytes(Buffer.from(fallback.base64, "base64"))),
			Array.from(src),
		);
	});
});
