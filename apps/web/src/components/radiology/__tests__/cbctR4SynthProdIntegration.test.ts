import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createEmptyCbctVolume } from "../cbctVolumeLifecycleMath";
import {
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	buildDentalArchCurve,
	calculateArchTangentsAndNormals,
	updateDentalArchAnchorPosition,
	updateMagneticArchControlPoint,
} from "../cbctArchSplineMath";
import * as cpuEngine from "../cbctPanoramicCpuEngine";
import * as reconFacade from "../cbctPanoramicReconstructionMath";
import {
	reconstructPanoramicView,
	releasePanoramicScratchBuffers,
} from "../cbctPanoramicCpuEngine";
import { resolveR4SynthSigmaMm } from "../cbctPanoramicR4Adapter";

function buildMultiTissueCbct() {
	const w = 128;
	const h = 112;
	const d = 56;
	const vol = createEmptyCbctVolume(w, h, d, 1.0, -1000);
	vol.originMm = { x: -64, y: -72, z: -28 };
	const data = vol.data;
	assert.ok(data);
	const arch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 6.0, 0);
	const vecs = calculateArchTangentsAndNormals(arch.splinePointsMm);

	for (let z = 6; z < d - 6; z++) {
		for (let y = 12; y < h - 12; y++) {
			for (let x = 14; x < w - 14; x++) {
				data[z * w * h + y * w + x] = 45;
			}
		}
	}
	for (let i = 0; i < vecs.length; i++) {
		const n = vecs[i];
		if (!n) continue;
		const isTooth = i % 8 < 5;
		const isMetal = i >= Math.floor(vecs.length * 0.62) && i <= Math.floor(vecs.length * 0.66);
		for (let z = 10; z < d - 10; z++) {
			const wz = vol.originMm.z + z;
			for (let r = -5; r <= 5; r++) {
				const vx = Math.round(n.point.x + n.normal.x * r - vol.originMm.x);
				const vy = Math.round(n.point.y + n.normal.y * r - vol.originMm.y);
				if (vx < 0 || vx >= w || vy < 0 || vy >= h) continue;
				const idx = z * w * h + vy * w + vx;
				let val = Math.abs(r) >= 3 ? 1150 : 420;
				if (isTooth && Math.abs(r) <= 2 && wz >= -8 && wz <= 10) {
					val = wz > 2 ? 2100 : 1500;
				}
				if (isMetal && Math.abs(r) <= 2 && wz >= -2 && wz <= 8) {
					val = 14000;
				}
				if (val > (data[idx] ?? -1000)) data[idx] = val;
			}
		}
	}
	return { vol, arch };
}

function lumaStats(rgba: Uint8ClampedArray) {
	const vals: number[] = [];
	let clip254 = 0;
	for (let i = 0; i < rgba.length; i += 4) {
		const g = rgba[i] ?? 0;
		vals.push(g);
		if (g >= 254) clip254++;
	}
	vals.sort((a, b) => a - b);
	return {
		p05: vals[Math.floor((vals.length - 1) * 0.05)] ?? 0,
		p50: vals[Math.floor((vals.length - 1) * 0.5)] ?? 0,
		p99: vals[Math.floor((vals.length - 1) * 0.99)] ?? 0,
		max: vals[vals.length - 1] ?? 0,
		clipPct: (clip254 * 100) / Math.max(1, vals.length),
	};
}

describe("CBCT R4_SYNTH production integration", () => {
	it("removes legacy contrast killers from public CPU engine and reconstruction facade exports", () => {
		assert.equal("compressMetalHuForOpg" in cpuEngine, false);
		assert.equal("computeFilmOpgSoftAirTone" in cpuEngine, false);
		assert.equal("compressMetalHuForOpg" in reconFacade, false);
		assert.equal("computeFilmOpgSoftAirTone" in reconFacade, false);
	});

	it("renders film_opg, film, and r4_synth with black air (p05 == 0) and zero highlight clipping", () => {
		const { vol, arch } = buildMultiTissueCbct();
		for (const mode of ["film_opg", "film", "r4_synth"] as const) {
			const res = reconstructPanoramicView(vol, arch, {
				widthPx: 140,
				heightPx: 56,
				heightMm: 48,
				centerZMm: 0,
				projectionMode: mode,
				opgExtendRetromolarMm: 0,
			});
			const st = lumaStats(res.pixelData);
			assert.equal(st.p05, 0, `${mode}: expected black air anchor p05 == 0, got ${st.p05}`);
			assert.ok(st.p99 >= 180, `${mode}: expected crisp enamel/crown highlights, got p99=${st.p99}`);
			assert.equal(st.clipPct, 0, `${mode}: expected 0% >= 254 white clipping, got ${st.clipPct}%`);
		}
	});

	it("honors explicit slabSigmaMm and focalTroughThicknessMm without resetting to baked sigma", () => {
		assert.equal(resolveR4SynthSigmaMm({}), 1.5);
		assert.equal(resolveR4SynthSigmaMm({ focalTroughThicknessMm: 6.0 }), 1.5);
		assert.equal(resolveR4SynthSigmaMm({ focalTroughThicknessMm: 12.0 }), 3.0);
		assert.equal(resolveR4SynthSigmaMm({ slabSigmaMm: 0.9 }), 0.9);

		const { vol, arch } = buildMultiTissueCbct();
		const thin = reconstructPanoramicView(vol, arch, {
			widthPx: 120,
			heightPx: 48,
			heightMm: 44,
			centerZMm: 0,
			projectionMode: "film_opg",
			slabSigmaMm: 0.75,
			opgExtendRetromolarMm: 0,
		});
		const thick = reconstructPanoramicView(vol, arch, {
			widthPx: 120,
			heightPx: 48,
			heightMm: 44,
			centerZMm: 0,
			projectionMode: "film_opg",
			slabSigmaMm: 3.5,
			opgExtendRetromolarMm: 0,
		});
		assert.equal(thin.focalThicknessMm, 3.0);
		assert.equal(thick.focalThicknessMm, 14.0);
		let diffPx = 0;
		for (let i = 0; i < thin.pixelData.length; i += 4) {
			if (Math.abs((thin.pixelData[i] ?? 0) - (thick.pixelData[i] ?? 0)) > 2) diffPx++;
		}
		assert.ok(diffPx > 50, `Explicit thickness change must re-render slab visibly (diffPx=${diffPx})`);
	});

	it("marks manually edited arch curves isManual=true and bypasses auto H5c endpoint trimming", () => {
		const { vol, arch } = buildMultiTissueCbct();
		assert.equal(arch.isManual, undefined);

		const editedAnchor = updateDentalArchAnchorPosition(arch, "48", { x: -34.0, y: 8.0 });
		assert.equal(editedAnchor.isManual, true);
		const editedMag = updateMagneticArchControlPoint(arch, 0, { x: -33.0, y: 7.0 });
		assert.equal(editedMag.isManual, true);

		// Preserves isManual flag across subsequent edits
		const reEdited = updateDentalArchAnchorPosition(editedAnchor, "38", { x: 34.0, y: 8.0 });
		assert.equal(reEdited.isManual, true);

		// With manual flag, H5c must NOT trim or shift the clinician's placed curve even with opgExtendRetromolarMm > 0
		const manualPano = reconstructPanoramicView(vol, reEdited, {
			widthPx: 140,
			heightPx: 56,
			heightMm: 48,
			centerZMm: 0,
			projectionMode: "film_opg",
			opgExtendRetromolarMm: 0,
		});
		const firstManual = manualPano.opgSplinePointsMm?.[0];
		const lastManual = manualPano.opgSplinePointsMm?.[manualPano.opgSplinePointsMm.length - 1];
		assert.ok(firstManual && lastManual);
		assert.ok(Math.hypot(firstManual.x - -34.0, firstManual.y - 8.0) < 0.05);
		assert.ok(Math.hypot(lastManual.x - 34.0, lastManual.y - 8.0) < 0.05);

		// Auto-detected (non-manual) curve with extension runs H5c and trims empty air wings
		const autoExtended = reconstructPanoramicView(vol, arch, {
			widthPx: 140,
			heightPx: 56,
			heightMm: 48,
			centerZMm: 0,
			projectionMode: "film_opg",
			opgExtendRetromolarMm: 14,
		});
		assert.ok((autoExtended.opgSplinePointsMm?.length ?? 0) > 20);
		assert.equal(lumaStats(autoExtended.pixelData).p05, 0);
	});

	it("supports coarsePreview, invert, and buffer cleanup, and bypasses legacy WebGL2 in browser env", () => {
		const { vol, arch } = buildMultiTissueCbct();
		const coarse = reconstructPanoramicView(vol, arch, {
			widthPx: 120,
			heightPx: 48,
			heightMm: 48,
			centerZMm: 0,
			projectionMode: "film_opg",
			coarsePreview: true,
			opgExtendRetromolarMm: 0,
		});
		assert.equal(lumaStats(coarse.pixelData).p05, 0);

		const inverted = reconstructPanoramicView(vol, arch, {
			widthPx: 120,
			heightPx: 48,
			heightMm: 48,
			centerZMm: 0,
			projectionMode: "film_opg",
			invert: true,
			opgExtendRetromolarMm: 0,
		});
		assert.equal(lumaStats(inverted.pixelData).p99, 255);

		// Simulate browser `document` object: R4_SYNTH must NOT call createElement("canvas") for legacy WebGL2!
		let canvasRequested = false;
		const prevDoc = (globalThis as { document?: unknown }).document;
		(globalThis as { document?: unknown }).document = {
			createElement: () => {
				canvasRequested = true;
				throw new Error("Legacy WebGL2 must be bypassed for R4_SYNTH!");
			},
		};
		try {
			const browserRes = reconstructPanoramicView(vol, arch, {
				widthPx: 100,
				heightPx: 48,
				heightMm: 48,
				centerZMm: 0,
				projectionMode: "film_opg",
				opgExtendRetromolarMm: 0,
			});
			assert.equal(canvasRequested, false);
			assert.equal(lumaStats(browserRes.pixelData).p05, 0);
		} finally {
			if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
			else (globalThis as { document?: unknown }).document = prevDoc;
		}

		releasePanoramicScratchBuffers();
		const afterPurge = reconstructPanoramicView(vol, arch, {
			widthPx: 100,
			heightPx: 48,
			heightMm: 48,
			centerZMm: 0,
			projectionMode: "r4_synth",
			opgExtendRetromolarMm: 0,
		});
		assert.equal(lumaStats(afterPurge.pixelData).p05, 0);
	});
});
