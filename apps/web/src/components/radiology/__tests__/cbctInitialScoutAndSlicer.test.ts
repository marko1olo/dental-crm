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
import { CbctInitialScoutPanel } from "../mpr/sidebar/CbctInitialScoutPanel";
import {
	applyOneShotScoutVerdictWithGuard,
	buildCbctOneShotScoutCollage,
} from "../scout/cbctOneShotScoutCollageBuilder";
import { buildOpgMultimodalBatch } from "../scout/opgMultimodalBatchBuilder";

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
});
