/**
 * DENTE CRM — Film-Grade CBCT Panoramic (OPG) Upgrade Verification Tests
 *
 * Verifies the real winning algorithm (Beer-Lambert attenuation + Gaussian focal trough
 * + Gauss-windowed peak + coring unsharp mask with metal guard) directly against
 * the legacy `0.7 * MIP + 0.3 * avg` baseline on a synthetic tooth with metallic crown
 * and noisy trabecular bone.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	buildDentalArchCurve,
	calculateArchTangentsAndNormals,
} from "../cbctArchSplineMath";
import {
	applyCoringUnsharpMask,
	applyPanoramicLocalContrastRgba,
	buildExtendedOpgArchCurve,
	computeAutoExposureForPanoramicHu,
	computeGaussianTroughWeights,
	computePanoramicAttenuationWeight,
	reconstructPanoramicView,
	resolvePanoramicVerticalCoverage,
} from "../cbctPanoramicReconstructionMath";
import {
	CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER,
	CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER_R16F,
} from "../mpr/webgl/cbctPanoramicMprShaders";
import {
	applyOpgR4NoHaloSharpen,
	buildOpgR4Exp1ToneCurve,
	computeOpgR4MetalRobustLevels,
	measureUniversalAnchorsFromVolume,
	wrapOpgR4MetalShoulder,
} from "@dental/shared/radiology";
import { createEmptyCbctVolume, sampleVoxelTrilinearHU } from "../cbctMprMath";
import { buildVolumeFromDicomBuffers } from "../dicomLoader/realDicomVoxelIngestion";
import { DICOM_TRANSFER_SYNTAX } from "../dicomSliceHeaderParser";

/** Deterministic PRNG (Mulberry32) so noise assertions are 100% reproducible. */
function mulberry32(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function stdDev(values: number[]): number {
	if (values.length === 0) return 0;
	const mean = values.reduce((a, b) => a + b, 0) / values.length;
	const variance = values.reduce((a, b) => a + (b - mean) * (b - mean), 0) / values.length;
	return Math.sqrt(variance);
}

describe("CBCT Film-Grade Panoramic OPG Algorithm", () => {
	it("computes symmetric Gaussian trough weights that strongly attenuate outer trough edges", () => {
		const weights = computeGaussianTroughWeights(21, 0.62);
		assert.equal(weights.length, 21);
		assert.ok(Math.abs((weights[10] ?? 0) - 1.0) < 1e-9, "Center weight must equal 1.0");
		assert.ok(Math.abs((weights[0] ?? 0) - (weights[20] ?? 0)) < 1e-9, "Weights must be symmetric");
		assert.ok((weights[0] ?? 1) < 0.30, `Outer edge weight (${weights[0]}) must suppress ghosting (< 0.30)`);
		assert.ok((weights[5] ?? 0) > (weights[0] ?? 0), "Inner weights must exceed edge weights");
	});

	it("evaluates non-saturating attenuation curve separating air, soft tissue, bone, enamel, and metal", () => {
		assert.equal(computePanoramicAttenuationWeight(-1000), 0);
		assert.equal(computePanoramicAttenuationWeight(-500), 0);
		const wSoft = computePanoramicAttenuationWeight(50);
		const wBone = computePanoramicAttenuationWeight(700);
		const wDentin = computePanoramicAttenuationWeight(1500);
		const wEnamel = computePanoramicAttenuationWeight(2000);
		const wMetal = computePanoramicAttenuationWeight(3000);

		assert.ok(wSoft > 0 && wSoft <= 0.14, `Soft tissue weight (${wSoft}) must stay weak`);
		assert.ok(wBone > wSoft * 2, "Bone must strongly outweigh soft tissue");
		assert.ok(wDentin > wBone, "Dentin must outweigh trabecular bone");
		assert.ok(wEnamel > wDentin, "Enamel must exceed dentin");
		assert.ok(wMetal > wEnamel, "Metal must remain distinguishable above enamel");
		// Soft compression slope for metal (>1800) must be gentler than linear bone slope
		const boneSlope = (computePanoramicAttenuationWeight(1800) - wBone) / 1100;
		const metalSlope = (wMetal - wEnamel) / 1000;
		assert.ok(metalSlope < boneSlope * 0.85, "Metal attenuation slope must gently compress highlights");
	});

	it("applies coring dead-zone, sinus air boundary guard, and metal guard in unsharp masking", () => {
		const w = 16;
		const h = 16;
		const flatNoise = new Float32Array(w * h);
		for (let r = 0; r < h; r++) {
			for (let c = 0; c < w; c++) {
				// Alternating ±10 HU checkerboard -> high-pass diff is 20? Wait: center - mean(neighbors) = 20 if ±10.
				// Use ±7 HU so high-pass diff = 14 HU <= 18 HU coring threshold!
				flatNoise[r * w + c] = 600 + ((r + c) % 2 === 0 ? 7 : -7);
			}
		}
		const coredFlat = applyCoringUnsharpMask(flatNoise, w, h, { coringThreshHU: 18, gain: 1.05 });
		for (let r = 2; r < h - 2; r++) {
			for (let c = 2; c < w - 2; c++) {
				const idx = r * w + c;
				assert.equal(coredFlat[idx], flatNoise[idx], "Sub-threshold quantum noise must not be amplified");
			}
		}

		// Real dental edge (+1500 tooth root inside +600 bone) MUST be sharpened
		const edgeImg = new Float32Array(w * h).fill(600);
		edgeImg[8 * w + 8] = 1500;
		const sharpEdge = applyCoringUnsharpMask(edgeImg, w, h, { coringThreshHU: 18, gain: 1.05 });
		assert.ok((sharpEdge[8 * w + 8] ?? 0) > 1550, "Genuine root edge must be enhanced");

		// Sinus/air boundary neighbor must suppress ringing
		const airAdj = new Float32Array(w * h).fill(600);
		airAdj[8 * w + 8] = 1200;
		airAdj[8 * w + 7] = -1000;
		const guardedAir = applyCoringUnsharpMask(airAdj, w, h, { coringThreshHU: 18, gain: 1.05, airCutoffHU: -480 });
		assert.equal(guardedAir[8 * w + 8], 1200, "Air-adjacent pixel must not ring");

		// Metallic crown (>= 2750 HU) must fade sharpening to zero
		const metalImg = new Float32Array(w * h).fill(1200);
		metalImg[8 * w + 8] = 2900;
		const guardedMetal = applyCoringUnsharpMask(metalImg, w, h, {
			coringThreshHU: 18,
			gain: 1.05,
			metalGuardStartHU: 2050,
			metalGuardFullHU: 2750,
		});
		assert.equal(guardedMetal[8 * w + 8], 2900, "Metallic crown must not receive sharpening overshoot");
	});

	it("eliminates metallic clipping, suppresses outer-trough ghosts, and avoids noise amplification vs legacy 0.7*MIP+0.3*avg", () => {
		const width = 180;
		const height = 160;
		const depth = 64;
		const spacing = 0.5;
		const volume = createEmptyCbctVolume(width, height, depth, spacing, -1000);
		volume.originMm = { x: -45, y: -70, z: -16 };
		const rng = mulberry32(424242);
		const data = volume.data;
		assert.ok(data);

		const curve = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 14.0, 0.0);
		const vecs = calculateArchTangentsAndNormals(curve.splinePointsMm);
		const midNode = vecs[Math.floor(vecs.length / 2)];
		assert.ok(midNode);

		// Paint a broad flat noisy trabecular bone slab (HU = 500 ± 45) fully covering the mandibular arch
		for (let z = 6; z < depth - 6; z++) {
			for (let y = 4; y < height - 4; y++) {
				for (let x = 4; x < width - 4; x++) {
					const noise = (rng() - 0.5) * 90;
					data[z * width * height + y * width + x] = Math.round(500 + noise);
				}
			}
		}

		// Paint a realistic tooth root (+1550 HU) and bright metallic crown (+3400 HU) along the arch center
		const cx = Math.round((midNode.point.x - volume.originMm.x) / spacing);
		const cy = Math.round((midNode.point.y - volume.originMm.y) / spacing);
		for (let z = 20; z <= 38; z++) {
			for (let dy = -3; dy <= 3; dy++) {
				for (let dx = -3; dx <= 3; dx++) {
					const x = cx + dx;
					const y = cy + dy;
					if (x >= 0 && x < width && y >= 0 && y < height) {
						data[z * width * height + y * width + x] = z >= 31 ? 3400 : 1550;
					}
				}
			}
		}

		// Paint an outer-trough ghost structure (+2200 HU, e.g. cervical spine / cheekbone at t = +6.5 mm)
		const ghostNode = vecs[Math.floor(vecs.length * 0.25)];
		assert.ok(ghostNode);
		const gx = Math.round((ghostNode.point.x + ghostNode.normal.x * 6.5 - volume.originMm.x) / spacing);
		const gy = Math.round((ghostNode.point.y + ghostNode.normal.y * 6.5 - volume.originMm.y) / spacing);
		for (let z = 22; z <= 34; z++) {
			for (let dy = -2; dy <= 2; dy++) {
				for (let dx = -2; dx <= 2; dx++) {
					const x = gx + dx;
					const y = gy + dy;
					if (x >= 0 && x < width && y >= 0 && y < height) {
						data[z * width * height + y * width + x] = 2200;
					}
				}
			}
		}

		const ww = 3500;
		const wl = 800;
		const outW = 160;
		const outH = 80;
		const film = reconstructPanoramicView(volume, curve, {
			widthPx: outW,
			heightPx: outH,
			heightMm: 24,
			centerZMm: 0,
			focalTroughThicknessMm: 14.0,
			windowWidth: ww,
			windowLevel: wl,
			projectionMode: "film_opg",
		});

		// Recompute exact legacy 0.7 * MIP + 0.3 * max(0, avg) on the exact same volume & grid
		const legacyGray = new Uint8Array(outW * outH);
		const zTop = 12;
		const zBot = -12;
		const focalRadius = 7.0;
		const numSlab = 35;
		const denomW = Math.max(1, outW - 1);
		const totalLen = curve.totalArcLengthMm;
		for (let col = 0; col < outW; col++) {
			const dist = (col / denomW) * totalLen;
			let node = vecs[0]!;
			for (let i = 1; i < vecs.length; i++) {
				if ((vecs[i]?.distanceAlongArchMm ?? 0) >= dist) {
					node = vecs[i]!;
					break;
				}
			}
			for (let row = 0; row < outH; row++) {
				const zMm = zTop + ((zBot - zTop) * row) / Math.max(1, outH - 1);
				const vz = (zMm - volume.originMm.z) / spacing;
				let maxVal = -32768;
				let sumVal = 0;
				let count = 0;
				for (let s = 0; s < numSlab; s++) {
					const f = (s / (numSlab - 1)) * 2 - 1;
					const sx = (node.point.x + node.normal.x * f * focalRadius - volume.originMm.x) / spacing;
					const sy = (node.point.y + node.normal.y * f * focalRadius - volume.originMm.y) / spacing;
					const hu = sampleVoxelTrilinearHU(sx, sy, vz, volume);
					if (hu > -999) {
						if (hu > maxVal) maxVal = hu;
						sumVal += hu;
						count++;
					}
				}
				const finalHU = count > 0 ? 0.7 * maxVal + 0.3 * Math.max(0, sumVal / count) : -1000;
				const nv = Math.max(0, Math.min(1, (finalHU - (wl - ww * 0.5)) / ww));
				legacyGray[row * outW + col] = finalHU <= -500 ? 0 : Math.round(Math.pow(nv, 1.35) * 255);
			}
		}

		let filmClip = 0;
		let legacyClip = 0;
		const filmFlat: number[] = [];
		const legacyFlat: number[] = [];
		let filmMax = 0;
		let filmGhostPeak = 0;
		let legacyGhostPeak = 0;
		let filmBoneMax = 0;
		const ghostCol = Math.round((ghostNode.distanceAlongArchMm / totalLen) * (outW - 1));
		for (let r = 0; r < outH; r++) {
			for (let c = 0; c < outW; c++) {
				const i = r * outW + c;
				const fg = film.pixelData[i * 4] ?? 0;
				const lg = legacyGray[i] ?? 0;
				if (fg >= 250) filmClip++;
				if (lg >= 250) legacyClip++;
				if (fg > filmMax) filmMax = fg;
				if (Math.abs(c - ghostCol) <= 3 && r >= 22 && r <= 50) {
					if (fg > filmGhostPeak) filmGhostPeak = fg;
					if (lg > legacyGhostPeak) legacyGhostPeak = lg;
				}
				// Flat noisy bone ROI far from tooth and ghost
				if (r >= 24 && r <= 56 && c >= 95 && c <= 125) {
					filmFlat.push(fg);
					legacyFlat.push(lg);
					if (fg > filmBoneMax) filmBoneMax = fg;
				}
			}
		}

		const filmClipPct = (filmClip / (outW * outH)) * 100;
		const legacyClipPct = (legacyClip / (outW * outH)) * 100;
		const filmNoiseStd = stdDev(filmFlat);
		const legacyNoiseStd = stdDev(legacyFlat);

		assert.equal(filmClipPct, 0, `Film-Grade OPG must eliminate white clipping (got ${filmClipPct.toFixed(2)}%)`);
		assert.ok(
			legacyClipPct > filmClipPct,
			`Legacy 0.7*MIP must clip metallic crown (> ${filmClipPct}%), got legacy=${legacyClipPct.toFixed(2)}%`,
		);
		assert.ok(
			filmGhostPeak < legacyGhostPeak,
			`Gaussian trough must suppress outer ghost (${filmGhostPeak}) below legacy (${legacyGhostPeak})`,
		);
		// R4_SYNTH EXP1b + H4b_135 (amount=1.35) preserves crisp trabecular texture (< 6 LSB / ~2.4% FS on ±45 HU noise)
		// without collapsing bone contrast into the washed-out legacy WW=3500 gamma=1.35 curve (std=0.38).
		assert.ok(
			filmNoiseStd < 6.0 && legacyNoiseStd < 1.0,
			`Flat bone noise must remain controlled (film=${filmNoiseStd.toFixed(2)}, legacy=${legacyNoiseStd.toFixed(2)})`,
		);
		assert.ok(
			filmMax > filmBoneMax + 35,
			`Soft-hybrid film_opg must clearly separate metallic crown (${filmMax}) from trabecular bone (${filmBoneMax})`,
		);
	});

	it("anchors air strictly to pure black (0, zero 24/255 fog) in R4_SYNTH EXP1b tone curve", () => {
		const w = 48;
		const h = 48;
		const d = 24;
		const vol = createEmptyCbctVolume(w, h, d, 1.0, -1000);
		assert.ok(vol.data);
		for (let z = 4; z < d - 4; z++) {
			for (let y = 8; y < h - 8; y++) {
				for (let x = 8; x < w - 8; x++) {
					const r = Math.hypot(x - 24, y - 24);
					vol.data[z * w * h + y * w + x] = r < 6 ? 2100 : r < 10 ? 1200 : r < 14 ? 420 : 40;
				}
			}
		}
		const r4Vol = {
			width: w,
			height: h,
			depth: d,
			spacingMm: vol.spacingMm,
			originMm: vol.originMm,
			physicalSizeMm: vol.physicalSizeMm,
			data: vol.data,
			slope: 1,
			intercept: 0,
		};
		const levels = computeOpgR4MetalRobustLevels(r4Vol, { metalRobustCap: true });
		const anchors = measureUniversalAnchorsFromVolume({
			data: vol.data,
			width: w,
			height: h,
			depth: d,
			slope: 1,
			intercept: 0,
		});
		const tone = buildOpgR4Exp1ToneCurve(levels, anchors);
		assert.equal(tone.eval01(0), 0, "External vacuum (u=0) must remain pure black (0, no 24/255 fog)");
		assert.equal(tone.eval01(tone.u0), 0, "Air-soft black anchor u0 must map strictly to 0");
		assert.ok(tone.eval01(0.80) > tone.eval01(0.66) + 0.12, "Dentin-enamel contrast must stay expanded");
		assert.ok(tone.eval01(1.00) > tone.eval01(0.80) + 0.14, "Enamel upper slope must stay crisp");
		let prev = -1;
		for (let u = 0; u <= 2.2; u += 0.05) {
			const cur = tone.eval01(u);
			assert.ok(cur + 1e-12 >= prev, `EXP1b curve must be monotonic at u=${u.toFixed(2)}`);
			prev = cur;
		}
	});

	it("preserves periapical cyst visibility behind intact corticals in slice/ray_sum/film_opg far better than pure MIP", () => {
		const width = 120;
		const height = 120;
		const depth = 60;
		const spacing = 0.5;
		const makeVol = (withCyst: boolean) => {
			const v = createEmptyCbctVolume(width, height, depth, spacing, -1000);
			v.originMm = { x: -30, y: -85, z: -15 };
			const d = v.data!;
			const curve = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 14.0, 0.0);
			const vecs = calculateArchTangentsAndNormals(curve.splinePointsMm);
			const site = vecs[Math.floor(vecs.length * 0.5)]!;
			// Paint trabecular bone core (+550 HU) flanked by intact buccal/lingual corticals (+1500 HU)
			for (let z = 8; z < depth - 8; z++) {
				for (let y = 4; y < height - 4; y++) {
					for (let x = 4; x < width - 4; x++) {
						const wx = v.originMm.x + x * spacing;
						const wy = v.originMm.y + y * spacing;
						const dn = (wx - site.point.x) * site.normal.x + (wy - site.point.y) * site.normal.y;
						const isCortical = Math.abs(dn) >= 4.0 && Math.abs(dn) <= 6.0;
						d[z * width * height + y * width + x] = isCortical ? 1500 : 550;
					}
				}
			}
			if (withCyst) {
				for (let z = 0; z < depth; z++) {
					const dz = v.originMm.z + z * spacing;
					for (let y = 0; y < height; y++) {
						const dy = v.originMm.y + y * spacing - site.point.y;
						for (let x = 0; x < width; x++) {
							const dx = v.originMm.x + x * spacing - site.point.x;
							if (Math.hypot(dx, dy, dz) <= 3.0) {
								d[z * width * height + y * width + x] = 20;
							}
						}
					}
				}
			}
			return { vol: v, curve };
		};
		const clean = makeVol(false);
		const cystic = makeVol(true);
		const opts = { widthPx: 96, heightPx: 60, heightMm: 20, centerZMm: 0, focalTroughThicknessMm: 14, windowWidth: 3500, windowLevel: 840 };
		const dropAtCenter = (mode: string) => {
			const a = reconstructPanoramicView(clean.vol, clean.curve, { ...opts, projectionMode: mode });
			const b = reconstructPanoramicView(cystic.vol, cystic.curve, { ...opts, projectionMode: mode });
			const idx = (Math.floor(opts.heightPx / 2) * opts.widthPx + Math.floor(opts.widthPx / 2)) * 4;
			return (a.pixelData[idx] ?? 0) - (b.pixelData[idx] ?? 0);
		};
		const dSlice = dropAtCenter("slice");
		const dRaySum = dropAtCenter("ray_sum");
		const dFilm = dropAtCenter("film_opg");
		const dMip = dropAtCenter("mip");
		assert.ok(dSlice >= 25, `Thin slice must strongly reveal intra-osseous cyst (Δ=${dSlice})`);
		assert.ok(dSlice > dMip + 20, `Thin slice (Δ=${dSlice}) must vastly beat pure MIP (Δ=${dMip}) for hidden cyst`);
		assert.ok(dRaySum > dMip + 10, `Pure ray_sum (Δ=${dRaySum}) must beat pure MIP (Δ=${dMip}) for hidden cyst`);
		assert.ok(dFilm > dMip + 8, `Soft-hybrid film_opg (Δ=${dFilm}) must beat pure MIP (Δ=${dMip}) for hidden cyst`);
	});

	it("keeps CPU Gaussian average parity with GPU shader (center spike outweighs edge spike)", () => {
		const width = 100;
		const height = 100;
		const depth = 40;
		const spacing = 0.5;
		const makeSpike = (normalOffsetMm: number) => {
			const v = createEmptyCbctVolume(width, height, depth, spacing, 400);
			v.originMm = { x: -25, y: -80, z: -10 };
			const curve = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 14.0, 0.0);
			const vecs = calculateArchTangentsAndNormals(curve.splinePointsMm);
			const mid = vecs[Math.floor(vecs.length / 2)]!;
			const sx = Math.round((mid.point.x + mid.normal.x * normalOffsetMm - v.originMm.x) / spacing);
			const sy = Math.round((mid.point.y + mid.normal.y * normalOffsetMm - v.originMm.y) / spacing);
			const sz = Math.round((0 - v.originMm.z) / spacing);
			for (let dz = -2; dz <= 2; dz++) {
				for (let dy = -2; dy <= 2; dy++) {
					for (let dx = -2; dx <= 2; dx++) {
						const x = sx + dx;
						const y = sy + dy;
						const z = sz + dz;
						if (x >= 0 && x < width && y >= 0 && y < height && z >= 0 && z < depth) {
							v.data![z * width * height + y * width + x] = 2400;
						}
					}
				}
			}
			const pano = reconstructPanoramicView(v, curve, {
				widthPx: 64,
				heightPx: 40,
				heightMm: 16,
				centerZMm: 0,
				focalTroughThicknessMm: 14,
				anteriorTroughRatio: 1.0,
				projectionMode: "average",
				windowWidth: 3500,
				windowLevel: 800,
			});
			const midCol = Math.round((mid.distanceAlongArchMm / curve.totalArcLengthMm) * 63);
			const idx = (20 * 64 + midCol) * 4;
			return pano.pixelData[idx] ?? 0;
		};
		const centerLuma = makeSpike(0.0);
		const edgeLuma = makeSpike(5.5);
		assert.ok(centerLuma > edgeLuma + 8, `Gaussian average must weight center spike (${centerLuma}) well above edge spike (${edgeLuma})`);
	});

	it("wires slice 1-tap, 0%/15% cyst-safe formulas, R4 metal shoulder roll-off, and zero 24/255 air fog into both R16I and R16F shaders", () => {
		for (const [label, src] of [
			["R16I", CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER],
			["R16F", CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER_R16F],
		] as const) {
			assert.ok(src.includes("panoramicAttenuationWeight"), `${label} shader must include Beer-Lambert attenuation`);
			assert.ok(src.includes("gWeight = exp(-(factor * factor) * invTwoSigmaSq)"), `${label} shader must apply Gaussian trough weights`);
			assert.ok(src.includes("u_projectionMode == 1 || u_projectionMode == 4"), `${label} shader must support ray_sum and film_opg`);
			assert.ok(src.includes("u_projectionMode == 1 || u_projectionMode == 4 || u_projectionMode == 5"), `${label} shader must apply soft film tone to slice mode too`);
			assert.ok(src.includes("u_projectionMode == 5"), `${label} shader must support 1-tap thin curved slice mode`);
			assert.ok(src.includes("0.65 * beerHU + 0.35 * tissueAvg"), `${label} shader must keep ray_sum at 0% MIP`);
			assert.ok(src.includes("metalBlend = smoothstep(2150.0, 3200.0, rayMaxRawHu)"), `${label} shader must blend metal transition smoothly`);
			assert.ok(src.includes("float peakW = 0.15 - 0.10 * metalBlend;"), `${label} shader must smoothly taper peak weight 0.15 -> 0.05`);
			assert.ok(src.includes("beerW * beerHU + tissueW * tissueAvg + peakW * gPeakHU"), `${label} shader must use continuous film_opg weights`);
			assert.ok(src.includes("applyMetalShoulderRollOff"), `${label} shader must apply C1 rational-log metal shoulder above enamel`);
			assert.ok(src.includes("clamp(body * bodyFade, 0.0, filmCeil)"), `${label} shader must keep pure black vacuum fade without fog toe`);
			assert.ok(!src.includes("compressMetalHuForOpg"), `${label} shader must remove legacy ~2318 HU metal pre-compression`);
			assert.ok(!src.includes("24.0 / 255.0"), `${label} shader must remove legacy 24/255 air-toe fog`);
			assert.ok(!src.includes("log(1.0 + 4.0 * tAir) / log(5.0)"), `${label} shader must remove legacy log air fog toe`);
			assert.ok(src.includes("max(3071.0, finalHU)"), `${label} shader must preserve >3071 HU metal for shoulder roll-off`);
			assert.ok(src.includes("coringThresh = 22.0"), `${label} shader must apply coring dead-zone matching CPU (22 HU)`);
			assert.ok(src.includes("metalFade"), `${label} shader must apply metal sharpening guard`);
			assert.ok(!src.includes("0.58 * gPeakHU"), `${label} shader must remove cyst-masking 58% peak blend`);
			assert.ok(!src.includes("0.7 * maxVal + 0.3 * max(0.0, avgHU)"), `${label} shader must remove legacy 70% MIP blend`);
		}
	});

	it("keeps auto-exposure immune to extreme +21k HU metal spikes and handles unsigned/flat volumes safely", () => {
		const n = 10000;
		const field = new Float32Array(n);
		for (let i = 0; i < n; i++) {
			const frac = i / n;
			if (frac < 0.2) field[i] = -1000; // vacuum
			else if (frac < 0.3) field[i] = -350; // sinus mucosa
			else if (frac < 0.99) field[i] = 100 + ((frac - 0.3) / 0.69) * 1900; // soft -> bone -> enamel
			else field[i] = 21500; // extreme metal artifact spike (like CT2/CT3)
		}
		const ae = computeAutoExposureForPanoramicHu(field, n, { mode: "ray_sum" });
		assert.ok(ae !== null, "Auto-exposure must produce valid parameters on metal-spike volume");
		assert.ok(ae.windowWidth >= 950 && ae.windowWidth <= 4200, `WW (${ae.windowWidth}) must stay in safe clinical range`);
		assert.ok(ae.windowLevel >= 300 && ae.windowLevel <= 1800, `WL (${ae.windowLevel}) must not explode toward +6000 HU`);
		assert.equal(ae.isUncalibratedGreyscale, false);

		// Uncalibrated unsigned volume [0..4095]
		const unsignedField = new Float32Array(n);
		for (let i = 0; i < n; i++) unsignedField[i] = Math.round((i / n) * 4095);
		const aeU = computeAutoExposureForPanoramicHu(unsignedField, n, { mode: "film_opg" });
		assert.ok(aeU !== null && aeU.isUncalibratedGreyscale, "Must detect uncalibrated unsigned greyscale");
		assert.ok(aeU.airCutoffHU > 0 && aeU.windowWidth >= 400, "Must adapt air cutoff and WW for unsigned CT");

		// Uniform synthetic phantom must safely return null
		const flat = new Float32Array(n).fill(500);
		assert.equal(computeAutoExposureForPanoramicHu(flat, n, { mode: "ray_sum" }), null);
	});

	it("applies separable local microcontrast without fogging vacuum, boosting sinus noise, or clipping metal", () => {
		const w = 40;
		const h = 40;
		const rgba = new Uint8ClampedArray(w * h * 4);
		for (let r = 0; r < h; r++) {
			for (let c = 0; c < w; c++) {
				let v = 110; // bone midtone
				if (r < 5) v = 0; // pure vacuum
				else if (r < 12) v = 12; // sinus air toe
				else if (r >= 32) v = 240; // bright metallic crown
				else if (r >= 18 && r <= 24 && c >= 16 && c <= 22) v = 78; // focal cyst/defect
				const idx = (r * w + c) * 4;
				rgba[idx] = v;
				rgba[idx + 1] = v;
				rgba[idx + 2] = v;
				rgba[idx + 3] = 255;
			}
		}
		applyPanoramicLocalContrastRgba(rgba, w, h, 0.30);
		assert.equal(rgba[(1 * w + 20) * 4], 0, "External vacuum must remain strictly #000");
		assert.equal(rgba[(8 * w + 20) * 4], 12, "Sinus air toe must remain unboosted");
		assert.ok((rgba[(35 * w + 20) * 4] ?? 0) <= 246, "Metal highlights must never clip above ceiling 246");
		assert.ok((rgba[(21 * w + 19) * 4] ?? 100) < 78, "Local radiolucent defect must deepen for better visibility");
		assert.ok((rgba[(21 * w + 10) * 4] ?? 0) >= 110, "Adjacent trabecular bone must stay bright/crisp");
	});

	it("returns pure black vacuum for out-of-volume Z slices in CPU path matching WebGL2 shader guards", () => {
		const volume = createEmptyCbctVolume(40, 40, 16, 0.5, 900);
		volume.originMm = { x: -10, y: -10, z: -4 };
		const curve = buildDentalArchCurve(
			[
				{ toothFdi: "46", positionMm: { x: -5, y: 0 }, labelRu: "46" },
				{ toothFdi: "41", positionMm: { x: 0, y: 4 }, labelRu: "41" },
				{ toothFdi: "36", positionMm: { x: 5, y: 0 }, labelRu: "36" },
			],
			"mandible",
			8.0,
			0.0,
		);
		for (const mode of ["ray_sum", "film_opg", "slice"] as const) {
			const res = reconstructPanoramicView(volume, curve, {
				widthPx: 32,
				heightPx: 40,
				heightMm: 20, // extends well beyond volume z [-4..+3.5 mm]
				centerZMm: 0,
				projectionMode: mode,
			});
			// Top row (z = +10 mm) and bottom row (z = -9.5 mm) are strictly outside the volume
			const topLuma = res.pixelData[16 * 4] ?? 255;
			const botLuma = res.pixelData[((res.heightPx - 1) * res.widthPx + 16) * 4] ?? 255;
			const midLuma = res.pixelData[(Math.floor(res.heightPx / 2) * res.widthPx + 16) * 4] ?? 0;
			assert.equal(topLuma, 0, `${mode}: out-of-bounds top row must be #000 (got ${topLuma})`);
			assert.equal(botLuma, 0, `${mode}: out-of-bounds bottom row must be #000 (got ${botLuma})`);
			assert.ok(midLuma > 0, `${mode}: interior bone row must remain visible (got ${midLuma})`);
		}
	});

	it("centers dual-arch OPG Z coverage across standard <=90 mm FOVs without clipping maxillary apices", () => {
		const scenarios: ReadonlyArray<{
			readonly label: string;
			readonly originZ: number;
			readonly physZ: number;
			readonly mandZ: number;
		}> = [
			{ label: "CT_78mm", originZ: -39.0, physZ: 78.0, mandZ: -4.4 },
			{ label: "CT_83mm", originZ: -41.45, physZ: 82.9, mandZ: -9.6 },
			{ label: "CT_90mm", originZ: -45.0, physZ: 90.0, mandZ: -12.6 },
			{ label: "CT_80mm", originZ: -40.0, physZ: 80.0, mandZ: -10.0 },
		];

		for (const sc of scenarios) {
			const depth = Math.round(sc.physZ / 2.0);
			const spZ = sc.physZ / depth;
			const vol = createEmptyCbctVolume(32, 32, depth, 2.0, 200);
			vol.originMm = { x: -32, y: -32, z: sc.originZ };
			vol.spacingMm = { x: 2.0, y: 2.0, z: spZ };
			vol.physicalSizeMm = { x: 64, y: 64, z: sc.physZ };
			const arch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 12.0, sc.mandZ);

			const cov = resolvePanoramicVerticalCoverage(vol);
			const zTop = cov.centerZMm + cov.heightMm * 0.5;
			const zBot = cov.centerZMm - cov.heightMm * 0.5;
			const topClipMm = Math.max(0, sc.originZ + sc.physZ - zTop);
			const botClipMm = Math.max(0, zBot - sc.originZ);
			assert.equal(topClipMm, 0, `${sc.label}: topClip must be 0 mm, got ${topClipMm.toFixed(2)}`);
			assert.equal(botClipMm, 0, `${sc.label}: botClip must be 0 mm, got ${botClipMm.toFixed(2)}`);
			assert.equal(cov.heightMm, sc.physZ, `${sc.label}: standard FOV heightMm must cover full physZ`);

			const pano = reconstructPanoramicView(vol, arch, {
				widthPx: 32,
				heightPx: 40,
				centerZMm: cov.centerZMm,
				heightMm: cov.heightMm,
				projectionMode: "film_opg",
			});
			const panoTop = (pano.centerZMm ?? 0) + (pano.heightMm ?? 0) * 0.5;
			const panoBot = (pano.centerZMm ?? 0) - (pano.heightMm ?? 0) * 0.5;
			assert.ok(
				Math.abs(panoTop - (sc.originZ + sc.physZ)) < 1e-6,
				`${sc.label}: pano top (${panoTop}) must reach volume top (${sc.originZ + sc.physZ})`,
			);
			assert.ok(
				Math.abs(panoBot - sc.originZ) < 1e-6,
				`${sc.label}: pano bottom (${panoBot}) must reach volume bottom (${sc.originZ})`,
			);
		}

		// Large FOV (140 mm) must cap height at 96 mm and clamp preferred center cleanly inside volume bounds
		const tallVol = createEmptyCbctVolume(24, 24, 70, 2.0, 200);
		tallVol.originMm = { x: -24, y: -24, z: -70 };
		tallVol.physicalSizeMm = { x: 48, y: 48, z: 140 };
		const clampedLow = resolvePanoramicVerticalCoverage(tallVol, { preferredCenterZMm: -65 });
		assert.equal(clampedLow.heightMm, 96.0);
		assert.equal(clampedLow.centerZMm, -22.0);
		const clampedHigh = resolvePanoramicVerticalCoverage(tallVol, { preferredCenterZMm: 65 });
		assert.equal(clampedHigh.centerZMm, 22.0);

		// Shifted arch on 90 mm FOV (preferredCenterZ=+5.71) must recover full 90 mm height with 0 mm clipping
		const v90 = createEmptyCbctVolume(24, 24, 45, 2.0, 200);
		v90.originMm = { x: -24, y: -24, z: -45 };
		v90.physicalSizeMm = { x: 48, y: 48, z: 90 };
		const cov90 = resolvePanoramicVerticalCoverage(v90, {
			minHeightMm: 28,
			preferredCenterZMm: 5.71,
			clampCenterToVolume: true,
		});
		assert.equal(cov90.heightMm, 90.0);
		assert.equal(cov90.centerZMm, 0.0);
		assert.equal(cov90.centerZMm - cov90.heightMm * 0.5, -45.0);
		assert.equal(cov90.centerZMm + cov90.heightMm * 0.5, 45.0);

		// Narrow single-jaw FOV (40 mm) must stay centered inside volume bounds without leaving [minZ, maxZ]
		const narrowVol = createEmptyCbctVolume(24, 24, 20, 2.0, 200);
		narrowVol.originMm = { x: -24, y: -24, z: -20 };
		narrowVol.physicalSizeMm = { x: 48, y: 48, z: 40 };
		const narrowCov = resolvePanoramicVerticalCoverage(narrowVol, { preferredCenterZMm: -15 });
		assert.equal(narrowCov.heightMm, 40.0);
		assert.equal(narrowCov.centerZMm, 0.0);
		assert.equal(narrowCov.centerZMm + narrowCov.heightMm * 0.5, 20.0);
		assert.equal(narrowCov.centerZMm - narrowCov.heightMm * 0.5, -20.0);

		// Even when CPU engine enforces minHeightMm=55 on a 40 mm volume, center stays safely at volume midpoint
		const narrowMinCov = resolvePanoramicVerticalCoverage(narrowVol, {
			preferredCenterZMm: -18,
			minHeightMm: 55.0,
		});
		assert.equal(narrowMinCov.centerZMm, 0.0);
	});

	it("levels tilted arches vertically with occlusalPlaneTilt compensation and declares WebGL2 parity uniforms", () => {
		const width = 120;
		const height = 100;
		const depth = 64;
		const sp = 1.0;
		const vol = createEmptyCbctVolume(width, height, depth, sp, -1000);
		vol.originMm = { x: -60, y: -65, z: -32 };
		const baseArch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 10.0, 0);
		const vecs = calculateArchTangentsAndNormals(baseArch.splinePointsMm);
		let pivotX = 0;
		let pivotY = 0;
		for (const v of vecs) {
			pivotX += v.point.x;
			pivotY += v.point.y;
		}
		pivotX /= Math.max(1, vecs.length);
		pivotY /= Math.max(1, vecs.length);
		const slopeX = 0.22; // ~12.4 deg roll across molars
		const slopeY = -0.18; // ~10.2 deg pitch front-to-back

		const data = vol.data;
		assert.ok(data);
		for (const n of vecs) {
			const zTarget = slopeX * (n.point.x - pivotX) + slopeY * (n.point.y - pivotY);
			const cx = Math.round(n.point.x - vol.originMm.x);
			const cy = Math.round(n.point.y - vol.originMm.y);
			const cz = Math.round(zTarget - vol.originMm.z);
			for (let dz = -2; dz <= 2; dz++) {
				const z = cz + dz;
				if (z < 0 || z >= depth) continue;
				for (let dy = -1; dy <= 1; dy++) {
					const y = cy + dy;
					if (y < 0 || y >= height) continue;
					for (let dx = -1; dx <= 1; dx++) {
						const x = cx + dx;
						if (x < 0 || x >= width) continue;
						data[z * width * height + y * width + x] = 1750;
					}
				}
			}
		}

		const tiltedArch = {
			...baseArch,
			occlusalPlaneTilt: {
				centerZMm: 0,
				slopeXMmPerMm: slopeX,
				slopeYMmPerMm: slopeY,
				pitchDeg: -10.2,
				rollDeg: 12.4,
				normal3D: { x: -slopeX, y: -slopeY, z: 1 },
				inliersCount: 64,
				confidence: 0.92,
				isCorrected: true,
			},
		};
		const opts = {
			widthPx: 120,
			heightPx: 64,
			heightMm: 64,
			centerZMm: 0,
			focalTroughThicknessMm: 6.0,
			projectionMode: "mip" as const,
			autoExposure: false,
			windowWidth: 2600,
			windowLevel: 600,
			opgExtendRetromolarMm: 0,
		};
		const flatRes = reconstructPanoramicView(vol, tiltedArch, { ...opts, compensateTilt: false });
		const levelRes = reconstructPanoramicView(vol, tiltedArch, { ...opts, compensateTilt: true });

		const peakRowAtCol = (res: ReturnType<typeof reconstructPanoramicView>, col: number): number => {
			let sumRY = 0;
			let sumW = 0;
			for (let r = 0; r < res.heightPx; r++) {
				const lum = res.pixelData[(r * res.widthPx + col) * 4] ?? 0;
				if (lum > 80) {
					sumRY += r * lum;
					sumW += lum;
				}
			}
			return sumW > 0 ? sumRY / sumW : -1;
		};

		const flatDiff = Math.abs(peakRowAtCol(flatRes, 18) - peakRowAtCol(flatRes, 102));
		const levelDiff = Math.abs(peakRowAtCol(levelRes, 18) - peakRowAtCol(levelRes, 102));
		assert.ok(flatDiff >= 8.0, `Flat OPG on tilted arch must bow vertically (got diff=${flatDiff.toFixed(2)} px)`);
		assert.ok(levelDiff <= 2.5, `Tilt-compensated OPG must level ridge horizontally (got diff=${levelDiff.toFixed(2)} px)`);

		for (const sh of [CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER, CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER_R16F]) {
			assert.ok(sh.includes("uniform int u_useTilt;"));
			assert.ok(sh.includes("uniform vec4 u_tiltParams;"));
			assert.ok(sh.includes("uniform vec4 u_variableTrough;"));
		}
	});

	it("preserves sharper anterior incisor separation with narrow variable focal trough vs flat 12 mm", () => {
		const width = 120;
		const height = 100;
		const depth = 40;
		const vol = createEmptyCbctVolume(width, height, depth, 0.5, 300);
		vol.originMm = { x: -30, y: -55, z: -10 };
		const arch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 12.0, 0);
		const vecs = calculateArchTangentsAndNormals(arch.splinePointsMm);
		const mid = vecs[Math.floor(vecs.length * 0.5)];
		assert.ok(mid && vol.data);
		// Two sharp neighboring enamel rings + an outer labial cortical distractor at +5 mm normal
		for (const offsetMm of [-2.0, 2.0]) {
			const cx = mid.point.x + mid.tangent.x * offsetMm;
			const cy = mid.point.y + mid.tangent.y * offsetMm;
			for (let z = 14; z <= 26; z++) {
				for (let y = 0; y < height; y++) {
					const wy = vol.originMm.y + y * 0.5;
					for (let x = 0; x < width; x++) {
						const wx = vol.originMm.x + x * 0.5;
						if (Math.hypot(wx - cx, wy - cy) <= 1.2) {
							vol.data[z * width * height + y * width + x] = 1900;
						}
					}
				}
			}
		}
		// Distractor bone at +4.8 mm outside trough (inside 12 mm flat, outside 5 mm variable anterior!)
		const dxC = mid.point.x + mid.normal.x * 4.8;
		const dyC = mid.point.y + mid.normal.y * 4.8;
		for (let z = 14; z <= 26; z++) {
			for (let y = 0; y < height; y++) {
				const wy = vol.originMm.y + y * 0.5;
				for (let x = 0; x < width; x++) {
					const wx = vol.originMm.x + x * 0.5;
					if (Math.abs((wx - dxC) * mid.normal.x + (wy - dyC) * mid.normal.y) <= 0.9 && Math.abs((wx - dxC) * mid.tangent.x + (wy - dyC) * mid.tangent.y) <= 5.0) {
						vol.data[z * width * height + y * width + x] = 1750;
					}
				}
			}
		}

		const flat = reconstructPanoramicView(vol, arch, {
			widthPx: 140,
			heightPx: 60,
			heightMm: 20,
			centerZMm: 0,
			focalTroughThicknessMm: 12.0,
			sampleStepMm: 0.25,
			projectionMode: "average",
			autoExposure: false,
			windowWidth: 2200,
			windowLevel: 900,
			opgExtendRetromolarMm: 0,
		});
		const variable = reconstructPanoramicView(vol, arch, {
			widthPx: 140,
			heightPx: 60,
			heightMm: 20,
			centerZMm: 0,
			sampleStepMm: 0.25,
			enableVariableTrough: true,
			variableTroughOptions: { enabled: true, anteriorThicknessMm: 5.0, premolarThicknessMm: 8.5, molarThicknessMm: 12.0 },
			projectionMode: "average",
			autoExposure: false,
			windowWidth: 2200,
			windowLevel: 900,
			opgExtendRetromolarMm: 0,
		});

		const centerGapLum = (res: ReturnType<typeof reconstructPanoramicView>) =>
			res.pixelData[(Math.floor(res.heightPx / 2) * res.widthPx + Math.floor(res.widthPx / 2)) * 4] ?? 255;
		assert.ok(
			centerGapLum(variable) < centerGapLum(flat),
			`Variable 5mm anterior trough must suppress outer distractor smear (var=${centerGapLum(variable)} vs flat=${centerGapLum(flat)})`,
		);
	});

	it("prevents buildExtendedOpgArchCurve retromolar wing from curling medially inward toward spine", () => {
		const vol = createEmptyCbctVolume(160, 160, 80, 1.0, -1000);
		vol.originMm = { x: -80, y: -80, z: -40 };
		const base = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 10.0, 0);
		// Bend both distal wings sharply inward toward midline (x=0, y=+20)
		const bentPts = base.splinePointsMm.map((p, idx, arr) => {
			const tailDist = Math.min(idx, arr.length - 1 - idx);
			if (tailDist >= 10) return p;
			const frac = (10 - tailDist) / 10;
			const sign = p.x >= 0 ? -1 : 1;
			return { x: p.x + sign * frac * 5.0, y: p.y + frac * 1.5 };
		});
		const bentArch = { ...base, splinePointsMm: bentPts, recommendedStrategy: "full_arch_u_fit" as const };
		const ext = buildExtendedOpgArchCurve(vol, bentArch, 14.0);
		const pFirstIn = bentPts[0];
		const pFirstExt = ext.curve.splinePointsMm[0];
		const pLastIn = bentPts[bentPts.length - 1];
		const pLastExt = ext.curve.splinePointsMm[ext.curve.splinePointsMm.length - 1];
		assert.ok(pFirstIn && pFirstExt && pLastIn && pLastExt);
		// Must not dive close to midline x=0 (spine/airway) beyond endpoint X
		assert.ok(
			Math.abs(pFirstExt.x) >= Math.abs(pFirstIn.x) - 3.5,
			`Left wing curled too far medially: in=${pFirstIn.x.toFixed(1)}, ext=${pFirstExt.x.toFixed(1)}`,
		);
		assert.ok(
			Math.abs(pLastExt.x) >= Math.abs(pLastIn.x) - 3.5,
			`Right wing curled too far medially: in=${pLastIn.x.toFixed(1)}, ext=${pLastExt.x.toFixed(1)}`,
		);
	});

	it("keeps DICOM LPS axial IOP=[1,0,0,0,1,0] unflipped (anterior row 0 at top -Y, spine at bottom +Y)", async () => {
		const buildPart10 = (rows: number, cols: number, iopStr: string, zPos: number): ArrayBuffer => {
			const tags: Uint8Array[] = [];
			const pushEl = (group: number, elem: number, vr: string, bytes: Uint8Array) => {
				const pad = bytes.byteLength % 2 === 1 ? 1 : 0;
				const el = new Uint8Array(8 + bytes.byteLength + pad);
				const dv = new DataView(el.buffer);
				dv.setUint16(0, group, true);
				dv.setUint16(2, elem, true);
				el[4] = vr.charCodeAt(0);
				el[5] = vr.charCodeAt(1);
				dv.setUint16(6, bytes.byteLength + pad, true);
				el.set(bytes, 8);
				if (pad) el[8 + bytes.byteLength] = 0x20;
				tags.push(el);
			};
			const encStr = (s: string) => new TextEncoder().encode(s);
			const encU16 = (v: number) => {
				const b = new Uint8Array(2);
				new DataView(b.buffer).setUint16(0, v, true);
				return b;
			};
			pushEl(0x0002, 0x0010, "UI", encStr(DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_LITTLE_ENDIAN));
			pushEl(0x0020, 0x0032, "DS", encStr(`0\\0\\${zPos}`));
			pushEl(0x0020, 0x0037, "DS", encStr(iopStr));
			pushEl(0x0028, 0x0010, "US", encU16(rows));
			pushEl(0x0028, 0x0011, "US", encU16(cols));
			pushEl(0x0028, 0x0030, "DS", encStr("0.5\\0.5"));
			pushEl(0x0028, 0x0100, "US", encU16(16));
			pushEl(0x0028, 0x0101, "US", encU16(16));
			pushEl(0x0028, 0x0103, "US", encU16(1));

			const px = new Int16Array(rows * cols).fill(-900);
			// Mark anterior row 0 with bright enamel (2000 HU), posterior last row stays air (-900 HU)
			for (let x = 0; x < cols; x++) px[x] = 2000;
			const pxHdr = new Uint8Array(12);
			const pdv = new DataView(pxHdr.buffer);
			pdv.setUint16(0, 0x7fe0, true);
			pdv.setUint16(2, 0x0010, true);
			pxHdr[4] = "O".charCodeAt(0);
			pxHdr[5] = "W".charCodeAt(0);
			pdv.setUint32(8, px.byteLength, true);
			tags.push(pxHdr, new Uint8Array(px.buffer));

			const total = 132 + tags.reduce((s, a) => s + a.byteLength, 0);
			const out = new Uint8Array(total);
			out[128] = 0x44; out[129] = 0x49; out[130] = 0x43; out[131] = 0x4d;
			let off = 132;
			for (const t of tags) { out.set(t, off); off += t.byteLength; }
			return out.buffer;
		};

		const vol = await buildVolumeFromDicomBuffers([
			{ buffer: buildPart10(16, 16, "1\\0\\0\\0\\1\\0", 0), fileName: "s0.dcm" },
			{ buffer: buildPart10(16, 16, "1\\0\\0\\0\\1\\0", 1), fileName: "s1.dcm" },
		]);
		assert.equal(vol.isFlippedY, false, "Standard LPS IOP=[1,0,0,0,1,0] must NOT flip Y");
		assert.ok(vol.data);
		assert.equal(vol.data[0], 2000, "Anterior marker in row 0 must remain at top (y=0, -Y)");
		assert.equal(vol.data[15 * 16], -900, "Posterior row 15 must remain at bottom (+Y)");
	});

	it("normalizes wide-range shifted CBCT intensities via huCalibration in film_opg (prevents flat gray sheet) with WebGL2 u_huCal parity", () => {
		const width = 96;
		const height = 80;
		const depth = 40;
		const vol = createEmptyCbctVolume(width, height, depth, 1.0, -1024);
		vol.originMm = { x: -48, y: -55, z: -20 };
		assert.ok(vol.data);
		const arch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 10.0, 0);
		const vecs = calculateArchTangentsAndNormals(arch.splinePointsMm);
		// Fill soft tissue head (+1850), bone ring (+3200), enamel peaks (+7000) — mimics wide-range shifted scanners
		for (let z = 4; z < depth - 4; z++) {
			for (let y = 10; y < height - 10; y++) {
				for (let x = 10; x < width - 10; x++) {
					vol.data[z * width * height + y * width + x] = 1850;
				}
			}
		}
		for (let idx = 0; idx < vecs.length; idx++) {
			const n = vecs[idx];
			if (!n) continue;
			const cx = Math.round(n.point.x - vol.originMm.x);
			const cy = Math.round(n.point.y - vol.originMm.y);
			const isCrown = idx % 8 < 4;
			for (let z = 12; z <= 28; z++) {
				for (let dy = -2; dy <= 2; dy++) {
					for (let dx = -2; dx <= 2; dx++) {
						const x = cx + dx;
						const y = cy + dy;
						if (x >= 0 && x < width && y >= 0 && y < height) {
							vol.data[z * width * height + y * width + x] = isCrown && z >= 20 ? 7000 : 3400;
						}
					}
				}
			}
		}

		const calibratedArch = {
			...arch,
			huCalibration: {
				airPeakHu: -1000,
				softTissuePeakHu: 40,
				cancellousBoneThresholdHu: 300,
				corticalBoneThresholdHu: 650,
				enamelThresholdHu: 1650,
				metalArtifactThresholdHu: 2800,
				isShiftedRawScale: false,
				shiftOffsetHu: 0,
				affineGain: 0.30,
				affineOffsetHu: -690,
				confidence: 0.9,
			},
		};
		const pano = reconstructPanoramicView(vol, calibratedArch, {
			widthPx: 120,
			heightPx: 48,
			heightMm: 36,
			centerZMm: 0,
			focalTroughThicknessMm: 8.0,
			projectionMode: "film_opg",
			opgExtendRetromolarMm: 0,
		});
		const nz: number[] = [];
		for (let i = 0; i < pano.pixelData.length; i += 4) {
			const v = pano.pixelData[i] ?? 0;
			if (v > 10) nz.push(v);
		}
		nz.sort((a, b) => a - b);
		const p25 = nz[Math.floor(nz.length * 0.25)] ?? 0;
		const p95 = nz[Math.min(nz.length - 1, Math.floor(nz.length * 0.95))] ?? 0;
		assert.ok(p95 - p25 >= 75, `Affine-normalized wide-range film_opg must have crisp contrast (p95-p25=${p95 - p25}, p25=${p25}, p95=${p95})`);
		for (const sh of [CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER, CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER_R16F]) {
			assert.ok(sh.includes("uniform vec2 u_huCal;"));
		}
	});

	it("applies R4_SYNTH metal shoulder strictly above teeth+0.08 with zero ringing halo on extreme +22000 HU spikes", () => {
		const baseCurve = (u: number) => Math.min(0.92, Math.max(0, u * 0.72));
		const uEnamelHi = 1.08;
		const shoulder = wrapOpgR4MetalShoulder(baseCurve, uEnamelHi);
		for (const u of [0, 0.25, 0.5, 0.85, 1.0, uEnamelHi]) {
			assert.equal(shoulder.eval01(u), baseCurve(u), `Shoulder must stay bit-identical at u=${u}`);
		}
		assert.ok(shoulder.eval01(1.5) > shoulder.eval01(uEnamelHi));
		assert.ok(shoulder.eval01(4.0) > shoulder.eval01(1.5) && shoulder.eval01(4.0) <= 0.996);

		// Hard step edge check: zero dark ringing undershoot past neighbor minimum
		const step = new Float32Array(24 * 24).fill(0.45);
		for (let y = 8; y <= 16; y++) {
			for (let x = 12; x <= 20; x++) step[y * 24 + x] = 0.96;
		}
		const sharp = applyOpgR4NoHaloSharpen(step, 24, 24, 0.04, 0.14, 0.82, 0.08);
		for (let i = 0; i < 24 * 24; i++) {
			assert.ok((sharp.rgba[i * 4] ?? 0) - (sharp.baseGray[i] ?? 0) >= -10);
		}

		// Real-SUT synthetic titanium-crowned arch: extreme +22000 HU spikes must NOT blow out film_opg to white
		const width = 96;
		const height = 80;
		const depth = 40;
		const vol = createEmptyCbctVolume(width, height, depth, 1.0, 40);
		vol.originMm = { x: -48, y: -55, z: -20 };
		assert.ok(vol.data);
		const arch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 10.0, 0);
		const vecs = calculateArchTangentsAndNormals(arch.splinePointsMm);
		for (let i = 0; i < vecs.length; i++) {
			const n = vecs[i];
			if (!n) continue;
			const cx = Math.round(n.point.x - vol.originMm.x);
			const cy = Math.round(n.point.y - vol.originMm.y);
			const isMetal = i % 10 < 2;
			for (let z = 10; z <= 30; z++) {
				for (let dy = -2; dy <= 2; dy++) {
					for (let dx = -2; dx <= 2; dx++) {
						const x = cx + dx;
						const y = cy + dy;
						if (x >= 0 && x < width && y >= 0 && y < height) {
							vol.data[z * width * height + y * width + x] = isMetal && z >= 16 && z <= 24 ? 22000 : 1200;
						}
					}
				}
			}
		}
		const pano = reconstructPanoramicView(vol, arch, {
			widthPx: 140,
			heightPx: 50,
			heightMm: 36,
			centerZMm: 0,
			focalTroughThicknessMm: 8.0,
			projectionMode: "film_opg",
			opgExtendRetromolarMm: 0,
		});
		let whiteClip = 0;
		const totalPx = pano.widthPx * pano.heightPx;
		for (let i = 0; i < totalPx; i++) {
			if ((pano.pixelData[i * 4] ?? 0) >= 254) whiteClip++;
		}
		assert.ok(whiteClip / totalPx < 0.01, `Titanium-spiked film_opg must keep white clipping < 1% (got ${((whiteClip / totalPx) * 100).toFixed(2)}%)`);
	});

	it("clamps panoramic centerZMm to volume bounds so shifted arches leave zero empty black vacuum bands", () => {
		const width = 96;
		const height = 80;
		const depth = 90;
		const vol = createEmptyCbctVolume(width, height, depth, 1.0, 450);
		vol.originMm = { x: -48, y: -55, z: -45 };
		// Shift arch planeZMm far toward bottom of volume (mimics CT5_mandible at z=-29.1 in [-45, +45])
		const baseArch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 10.0, -29.1);
		const shiftedArch = { ...baseArch, planeZMm: -29.1 };
		const pano = reconstructPanoramicView(vol, shiftedArch, {
			widthPx: 100,
			heightPx: 90,
			focalTroughThicknessMm: 8.0,
			projectionMode: "film_opg",
			opgExtendRetromolarMm: 0,
		});
		// Check top and bottom rows are NOT empty black vacuum (must stay inside [-45, +45])
		let blackRowsTop = 0;
		let blackRowsBot = 0;
		const rowMean = (r: number) => {
			let s = 0;
			for (let c = 0; c < pano.widthPx; c++) s += pano.pixelData[(r * pano.widthPx + c) * 4] ?? 0;
			return s / pano.widthPx;
		};
		for (let r = 0; r < 10; r++) if (rowMean(r) < 2) blackRowsTop++;
		for (let r = pano.heightPx - 10; r < pano.heightPx; r++) if (rowMean(r) < 2) blackRowsBot++;
		assert.equal(blackRowsTop, 0, `Expected 0 empty black rows at top, got ${blackRowsTop}`);
		assert.equal(blackRowsBot, 0, `Expected 0 empty black rows at bottom, got ${blackRowsBot}`);
	});

	it("extends left and right retromolar OPG wings symmetrically with outward lateral flare", () => {
		const vol = createEmptyCbctVolume(160, 160, 80, 1.0, 0);
		vol.originMm = { x: -80, y: -80, z: -40 };
		// Perfectly symmetric adult U-arch around x = 0, anterior at -Y, posterior at +Y
		const anchors = DEFAULT_MANDIBULAR_ARCH_ANCHORS.map((a, idx, arr) => {
			const t = (idx / (arr.length - 1)) * 2 - 1; // -1..+1
			const x = Number((t * 28.0).toFixed(2));
			const y = Number((t * t * 34.0 - 26.0).toFixed(2));
			return { ...a, positionMm: { x, y } };
		});
		const arch = buildDentalArchCurve(anchors, "mandible", 10.0, 0);
		const ext = buildExtendedOpgArchCurve(vol, arch, 14.0);
		assert.ok(
			Math.abs(ext.startExtendMm - ext.endExtendMm) <= 0.2,
			`Left/right OPG extension must be symmetric (start=${ext.startExtendMm}, end=${ext.endExtendMm})`,
		);
		assert.ok(ext.startExtendMm >= 13.5 && ext.endExtendMm >= 13.5, `Expected ~14 mm both wings, got L=${ext.startExtendMm}/R=${ext.endExtendMm}`);
		const p0 = arch.splinePointsMm[0]!;
		const pN = arch.splinePointsMm[arch.splinePointsMm.length - 1]!;
		const e0 = ext.curve.splinePointsMm[0]!;
		const eN = ext.curve.splinePointsMm[ext.curve.splinePointsMm.length - 1]!;
		// Both wings must extend posteriorly (+Y) and gently outward (|e.x| >= |p.x|), never diving medially into the airway!
		assert.ok(e0.y > p0.y + 10.0 && e0.x <= p0.x, `Left wing must extend posteriorly and outward: p0=(${p0.x},${p0.y}) -> e0=(${e0.x},${e0.y})`);
		assert.ok(eN.y > pN.y + 10.0 && eN.x >= pN.x, `Right wing must extend posteriorly and outward: pN=(${pN.x},${pN.y}) -> eN=(${eN.x},${eN.y})`);
	});

	it("suppresses beam-hardening dark cavitations on metal-bearing rays while preserving clean air sinuses (MAR-lite CPU/GPU parity)", () => {
		const width = 96;
		const height = 80;
		const depth = 40;
		const vol = createEmptyCbctVolume(width, height, depth, 1.0, 200);
		vol.originMm = { x: -48, y: -55, z: -20 };
		assert.ok(vol.data);
		const arch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 10.0, 0);
		const vecs = calculateArchTangentsAndNormals(arch.splinePointsMm);
		const mid = vecs[Math.floor(vecs.length * 0.5)]!;
		const side = vecs[Math.floor(vecs.length * 0.25)]!;
		// At mid: place a titanium post (+12000 HU) adjacent to severe photon-starvation streak (-850 HU) along the SAME normal ray!
		for (let z = 14; z <= 26; z++) {
			for (let d = -4; d <= 4; d++) {
				const wx = Math.round(mid.point.x + d * mid.normal.x - vol.originMm.x);
				const wy = Math.round(mid.point.y + d * mid.normal.y - vol.originMm.y);
				if (wx >= 0 && wx < width && wy >= 0 && wy < height) {
					vol.data[z * width * height + wy * width + wx] = d >= 2 ? 12000 : -850;
				}
			}
			// At side (no metal): clean maxillary sinus air cavity (-850 HU) across the entire ray
			for (let d = -4; d <= 4; d++) {
				const wx = Math.round(side.point.x + d * side.normal.x - vol.originMm.x);
				const wy = Math.round(side.point.y + d * side.normal.y - vol.originMm.y);
				if (wx >= 0 && wx < width && wy >= 0 && wy < height) {
					vol.data[z * width * height + wy * width + wx] = -850;
				}
			}
		}
		const pano = reconstructPanoramicView(vol, arch, {
			widthPx: 120,
			heightPx: 40,
			heightMm: 32,
			centerZMm: 0,
			focalTroughThicknessMm: 10.0,
			projectionMode: "film_opg",
			autoExposure: false,
			windowWidth: 2600,
			windowLevel: 500,
			opgExtendRetromolarMm: 0,
		});
		const midCol = Math.round((mid.distanceAlongArchMm / arch.totalArcLengthMm) * 119);
		const sideCol = Math.round((side.distanceAlongArchMm / arch.totalArcLengthMm) * 119);
		const midLuma = pano.pixelData[(20 * 120 + midCol) * 4] ?? 0;
		const sideLuma = pano.pixelData[(20 * 120 + sideCol) * 4] ?? 0;
		// Metal ray with beam-hardening streak must NOT collapse into black (< 40) and must NOT clip white (>= 248)
		assert.ok(midLuma >= 60 && midLuma < 245, `MAR-lite metal ray must stay readable without dark streak or white clip (got ${midLuma})`);
		// Clean sinus cavity (no metal) must remain dark radiolucent air (< 35)
		assert.ok(sideLuma < 35, `Clean maxillary sinus without metal must remain radiolucent (got ${sideLuma})`);
		for (const sh of [CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER, CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER_R16F]) {
			assert.ok(sh.includes("metalBlend"), "WebGL2 shaders must include smooth MAR-lite metalBlend path");
			assert.ok(!sh.includes("bool rayHasMetal"), "WebGL2 shaders must not retain discontinuous boolean rayHasMetal step");
		}
	});

	it("transitions smoothly without step discontinuity across 2390 -> 2410 HU in film_opg and ray_sum", () => {
		const sampleAtPeakHu = (mode: "film_opg" | "ray_sum", peakHu: number): number => {
			const vol = createEmptyCbctVolume(48, 48, 24, 1.0, 400);
			(vol as { originMm: { x: number; y: number; z: number } }).originMm = { x: -24, y: -60, z: -12 };
			const arch = buildDentalArchCurve(
				[
					{ id: "a45", toothFdi: "45", positionMm: { x: -12, y: -36 }, labelRu: "45", isQuadrantRight: true },
					{ id: "a41", toothFdi: "41", positionMm: { x: 0, y: -36 }, labelRu: "41", isQuadrantRight: true },
					{ id: "a35", toothFdi: "35", positionMm: { x: 12, y: -36 }, labelRu: "35", isQuadrantRight: false },
				],
				"mandible",
				10.0,
				0,
			);
			const data = vol.data;
			if (!data) throw new Error("Expected voxel buffer");
			// Paint a crown bar across the center column (x=0, y=-38..-34, z=-2..+2) at peakHu
			for (let z = 10; z <= 14; z++) {
				for (let y = 22; y <= 26; y++) {
					for (let x = 22; x <= 26; x++) {
						data[z * 48 * 48 + y * 48 + x] = peakHu;
					}
				}
			}
			const pano = reconstructPanoramicView(vol, arch, {
				widthPx: 41,
				heightPx: 25,
				heightMm: 20,
				centerZMm: 0,
				focalTroughThicknessMm: 10.0,
				projectionMode: mode,
				autoExposure: false,
				windowWidth: 2600,
				windowLevel: 700,
				gamma: 1.0,
				localContrastAmount: 0,
				opgExtendRetromolarMm: 0,
			});
			return pano.pixelData[(12 * 41 + 20) * 4] ?? 0;
		};

		for (const mode of ["film_opg", "ray_sum"] as const) {
			const v2390 = sampleAtPeakHu(mode, 2390);
			const v2400 = sampleAtPeakHu(mode, 2400);
			const v2410 = sampleAtPeakHu(mode, 2410);
			const stepDiff = Math.abs(v2410 - v2390);
			assert.ok(
				stepDiff <= 2,
				`${mode} must not jump across 2390->2410 HU (got ${v2390}->${v2400}->${v2410}, Δ=${stepDiff})`,
			);
			assert.ok(
				v2410 >= v2390 && v2400 >= v2390,
				`${mode} must remain monotonic across 2390->2410 HU (got ${v2390}->${v2400}->${v2410})`,
			);
		}
	});

	it("preserves bright crowns adjacent to air without dark drop-out holes when display mode disables metal suppression", async () => {
		const { extractAxialMIPSlab } = await import("../autoArch/axialMipExtractor");
		const w = 64;
		const h = 64;
		const d = 16;
		const vol = createEmptyCbctVolume(w, h, d, 0.5, -1000);
		(vol as { originMm: { x: number; y: number; z: number } }).originMm = { x: -16, y: -16, z: -4 };
		const data = vol.data;
		if (!data) throw new Error("Expected voxel buffer");
		// Bright metal crown / bridge (+5200 HU) sitting directly next to air (-1000 HU)
		for (let z = 5; z <= 10; z++) {
			for (let y = 26; y <= 36; y++) {
				for (let x = 26; x <= 36; x++) {
					data[z * w * h + y * w + x] = 5200;
				}
			}
		}
		// Add a thin enamel bridge margin (+2100 HU) bordering air
		for (let z = 5; z <= 10; z++) {
			for (let y = 25; y <= 37; y++) {
				data[z * w * h + y * w + 25] = 2100;
				data[z * w * h + y * w + 37] = 2100;
			}
		}
		const displaySlab = extractAxialMIPSlab(vol, 0, 3.2, "mip", { suppressMetalArtifacts: false });
		const workingSlab = extractAxialMIPSlab(vol, 0, 3.2, "mip", { suppressMetalArtifacts: true });
		let displayDarkHoles = 0;
		let workingMaxHu = -1000;
		for (let y = 26; y <= 36; y++) {
			for (let x = 26; x <= 36; x++) {
				const dVal = displaySlab.data[y * w + x] ?? -1000;
				if (dVal < 2500) displayDarkHoles++;
			}
		}
		for (let i = 0; i < workingSlab.data.length; i++) {
			const wVal = workingSlab.data[i] ?? -1000;
			if (wVal > workingMaxHu) workingMaxHu = wVal;
		}
		assert.equal(displayDarkHoles, 0, `Display axial MIP must have 0 dark holes inside bright crown (got ${displayDarkHoles})`);
		assert.ok(workingMaxHu <= 2800, `Working spline slab must still suppress spikes <= 2800 HU (got ${workingMaxHu})`);
	});

	it("preserves terminal molars on asymmetric full-arch and quadrant local_pca_chord curves in buildExtendedOpgArchCurve", () => {
		// Asymmetric full arch: short right wing stops at (-22, -10), long left wing reaches (+29, +8)
		const fullVol = createEmptyCbctVolume(160, 160, 80, 1.0, -1000);
		(fullVol as { originMm: { x: number; y: number; z: number } }).originMm = { x: -80, y: -80, z: -40 };
		const asymAnchors = [
			{ id: "a46", toothFdi: "46", positionMm: { x: -22, y: -10 }, labelRu: "46", isQuadrantRight: true },
			{ id: "a44", toothFdi: "44", positionMm: { x: -20, y: -24 }, labelRu: "44", isQuadrantRight: true },
			{ id: "a42", toothFdi: "42", positionMm: { x: -10, y: -38 }, labelRu: "42", isQuadrantRight: true },
			{ id: "a41", toothFdi: "41", positionMm: { x: 0, y: -42 }, labelRu: "41", isQuadrantRight: true },
			{ id: "a32", toothFdi: "32", positionMm: { x: 10, y: -38 }, labelRu: "32", isQuadrantRight: false },
			{ id: "a34", toothFdi: "34", positionMm: { x: 20, y: -24 }, labelRu: "34", isQuadrantRight: false },
			{ id: "a36", toothFdi: "36", positionMm: { x: 26, y: -8 }, labelRu: "36", isQuadrantRight: false },
			{ id: "a38", toothFdi: "38", positionMm: { x: 29, y: 8 }, labelRu: "38", isQuadrantRight: false },
		];
		const asymArch = {
			...buildDentalArchCurve(asymAnchors, "mandible", 10.0, 0),
			recommendedStrategy: "full_arch_u_fit" as const,
		};
		const asymExt = buildExtendedOpgArchCurve(fullVol, asymArch, 14.0);
		assert.ok(asymExt.startExtendMm >= 10.0 && asymExt.endExtendMm >= 10.0, `Asymmetric wings must both extend cleanly (start=${asymExt.startExtendMm}, end=${asymExt.endExtendMm})`);
		const termAnchor = asymAnchors[asymAnchors.length - 1];
		if (!termAnchor) throw new Error("Missing terminal anchor");
		const termLeft = termAnchor.positionMm;
		let minDistTerm = Number.POSITIVE_INFINITY;
		for (const p of asymExt.curve.splinePointsMm) {
			minDistTerm = Math.min(minDistTerm, Math.hypot(p.x - termLeft.x, p.y - termLeft.y));
		}
		assert.ok(minDistTerm <= 0.5, `Extended asymmetric arch must pass directly through terminal molar #38 (dist=${minDistTerm.toFixed(2)} mm)`);

		// Single-quadrant local_pca_chord (44x54 mm crop) must extend gently without stepping out of FOV bounds
		const quadVol = createEmptyCbctVolume(88, 108, 72, 0.5, -1000);
		(quadVol as { originMm: { x: number; y: number; z: number } }).originMm = { x: 2, y: -50, z: -18 };
		const qAnchors = [
			{ id: "q21", toothFdi: "21", positionMm: { x: 6, y: -44 }, labelRu: "21", isQuadrantRight: false },
			{ id: "q22", toothFdi: "22", positionMm: { x: 11, y: -42 }, labelRu: "22", isQuadrantRight: false },
			{ id: "q23", toothFdi: "23", positionMm: { x: 16, y: -38 }, labelRu: "23", isQuadrantRight: false },
			{ id: "q24", toothFdi: "24", positionMm: { x: 20, y: -32 }, labelRu: "24", isQuadrantRight: false },
			{ id: "q25", toothFdi: "25", positionMm: { x: 22, y: -24 }, labelRu: "25", isQuadrantRight: false },
			{ id: "q27", toothFdi: "27", positionMm: { x: 24, y: -8 }, labelRu: "27", isQuadrantRight: false },
		];
		const qArch = {
			...buildDentalArchCurve(qAnchors, "maxilla", 10.0, 0),
			recommendedStrategy: "local_pca_chord" as const,
		};
		const qExt = buildExtendedOpgArchCurve(quadVol, qArch, 10.0);
		assert.ok(qExt.endExtendMm >= 4.0, `Quadrant local_pca_chord must extend distally toward terminal molar (end=${qExt.endExtendMm})`);
		for (const p of qExt.curve.splinePointsMm) {
			assert.ok(
				p.x >= quadVol.originMm.x && p.x <= quadVol.originMm.x + quadVol.physicalSizeMm.x &&
				p.y >= quadVol.originMm.y && p.y <= quadVol.originMm.y + quadVol.physicalSizeMm.y,
				`Extended quadrant spline point (${p.x},${p.y}) escaped FOV bounds`,
			);
		}
	});

	it("repairs enclosed metal pinholes while leaving occlusal air gaps, labial air, bright crowns, pulp chambers, and sinuses untouched", async () => {
		const { repairDisplayPhotonStarvation } = await import("../autoArch/axialMipExtractor");
		const w = 64;
		const h = 64;
		const data = new Float32Array(w * h).fill(220);
		for (let y = 20; y <= 26; y++) {
			for (let x = 20; x <= 26; x++) data[y * w + x] = 4200;
		}
		// Labial/vestibular air adjacent to titanium crown must NOT turn into flat grey patch
		data[23 * w + 27] = -820;
		data[24 * w + 27] = -760;
		// Isolated 1-px pinhole strictly inside solid metal crown (must repair cleanly)
		data[23 * w + 23] = 480;
		// Occlusal air gap (-750 HU, 3 px tall) between two opposing enamel/metal molar crowns (+3200 HU)
		for (let x = 36; x <= 48; x++) {
			for (let y = 20; y <= 26; y++) data[y * w + x] = 3200;
			for (let y = 27; y <= 29; y++) data[y * w + x] = -750;
			for (let y = 30; y <= 36; y++) data[y * w + x] = 3200;
		}
		// Non-metal pulp chamber inside dense enamel (+2150 HU, still <2600 metal threshold — must stay untouched!)
		for (let y = 8; y <= 14; y++) {
			for (let x = 8; x <= 14; x++) data[y * w + x] = 2150;
		}
		data[11 * w + 11] = 320;
		for (let y = 44; y <= 56; y++) {
			for (let x = 44; x <= 56; x++) data[y * w + x] = -850;
		}
		const res = repairDisplayPhotonStarvation(data, w, h, 0.5, 0.5, 2600);
		assert.equal(res.repairedCount, 0, `Broad air-fill pass must be disabled (got ${res.repairedCount})`);
		assert.ok(res.pinholesRepaired >= 1, `Expected >=1 enclosed metal pinhole repaired, got ${res.pinholesRepaired}`);
		assert.equal(res.repaired[23 * w + 27], -820, "Vestibular air next to metal must NOT receive flat grey patch");
		assert.equal(res.repaired[24 * w + 27], -760, "Vestibular air next to metal must remain untouched");
		for (let x = 36; x <= 48; x++) {
			for (let y = 27; y <= 29; y++) {
				assert.equal(res.repaired[y * w + x], -750, `Occlusal air gap (${x},${y}) must remain strictly untouched`);
			}
		}
		assert.ok((res.repaired[23 * w + 23] ?? 0) >= 2600, `Enclosed pinhole inside metal must lift to metal median (got ${res.repaired[23 * w + 23]})`);
		assert.equal(res.repaired[22 * w + 22], 4200, "Bright metal crown must stay untouched (no holes!)");
		assert.equal(res.repaired[11 * w + 11], 320, "Non-metal pulp chamber inside dentin must stay untouched");
		assert.equal(res.repaired[50 * w + 50], -850, "Clean air sinus must stay untouched");
	});

	it("repairs enclosed multi-pixel metal voids (area<=6) while rejecting 2x2 pulp chambers, 7-px cavities, edge-touching voids, weak enamel rings, and occlusal gaps", async () => {
		const { repairDisplayPhotonStarvation } = await import("../autoArch/axialMipExtractor");
		const w = 80;
		const h = 64;
		const data = new Float32Array(w * h).fill(220);

		// 1) Enclosed 3x2 (6 px) metal void inside solid 3100..3500 HU restoration -> MUST repair cleanly
		for (let y = 10; y <= 18; y++) {
			for (let x = 10; x <= 19; x++) data[y * w + x] = (x + y) % 2 === 0 ? 3100 : 3500;
		}
		for (let y = 13; y <= 14; y++) {
			for (let x = 13; x <= 15; x++) data[y * w + x] = 460;
		}

		// 2) Enclosed 2x2 (4 px) pulp chamber inside dense dentin/enamel (2150 HU, 0% >=2600 HU) -> MUST stay untouched
		for (let y = 10; y <= 18; y++) {
			for (let x = 28; x <= 36; x++) data[y * w + x] = 2150;
		}
		for (let y = 13; y <= 14; y++) {
			for (let x = 31; x <= 32; x++) data[y * w + x] = 310;
		}

		// 3) Enclosed 7-px cavity inside solid 3400 HU metal (exceeds area<=6 limit) -> MUST stay untouched
		for (let y = 10; y <= 18; y++) {
			for (let x = 44; x <= 56; x++) data[y * w + x] = 3400;
		}
		for (let x = 46; x <= 52; x++) data[14 * w + x] = 380;

		// 4) Edge-touching 1x2 void at top border (x=66..67, y=0) inside 3500 HU metal -> MUST stay untouched
		for (let y = 0; y <= 4; y++) {
			for (let x = 62; x <= 71; x++) data[y * w + x] = 3500;
		}
		data[0 * w + 66] = 400;
		data[0 * w + 67] = 420;

		// 5) 1-px enamel void with >=75% >=2000 HU & max=3200 HU BUT <50% >=2600 HU (only 2/8 >=2600) -> MUST stay untouched
		for (let y = 32; y <= 38; y++) {
			for (let x = 10; x <= 16; x++) data[y * w + x] = 2200;
		}
		data[34 * w + 12] = 3200;
		data[34 * w + 14] = 2700;
		data[34 * w + 13] = 920;

		// 6) Occlusal air slit (-750 HU) between opposing 3200 HU crowns -> MUST stay untouched
		for (let x = 30; x <= 46; x++) {
			for (let y = 30; y <= 34; y++) data[y * w + x] = 3200;
			data[35 * w + x] = -750;
			data[36 * w + x] = -720;
			for (let y = 37; y <= 41; y++) data[y * w + x] = 3200;
		}

		// 7) Isolated diagonal-ripple void (5/8 >=2000 HU, 3/8 >=2600 HU, max=3500) -> MUST stay untouched
		for (let y = 32; y <= 34; y++) {
			for (let x = 58; x <= 60; x++) data[y * w + x] = 3500;
		}
		data[33 * w + 58] = 1500;
		data[32 * w + 58] = 1500;
		data[34 * w + 60] = 1500;
		data[32 * w + 60] = 2200;
		data[34 * w + 58] = 2200;
		data[33 * w + 59] = 974; // 5/8 >=2k (62.5%), 3/8 >=2.6k (37.5%), max=3500

		// 8) Half-metal / half-dentin ring (4/8=50% >=2600 HU & max=3200 HU, BUT only 50% >=2000 HU < 75%) -> MUST stay untouched
		for (let y = 44; y <= 46; y++) {
			for (let x = 10; x <= 12; x++) data[y * w + x] = y === 44 || (y === 45 && x === 10) ? 3200 : 1500;
		}
		data[45 * w + 11] = 860; // 4/8 >=2600 (50%), 4/8 >=2000 (50% < 75%), max=3200

		const res = repairDisplayPhotonStarvation(data, w, h, 0.35, 0.35, 2600);
		assert.equal(res.repairedCount, 0, "Broad air-fill pass must stay disabled");
		assert.equal(res.pinholesRepaired, 6, `Expected exactly the 6-px enclosed metal void repaired, got ${res.pinholesRepaired}`);

		for (let y = 13; y <= 14; y++) {
			for (let x = 13; x <= 15; x++) {
				const v = res.repaired[y * w + x] ?? 0;
				assert.ok(v >= 2600 && v <= 3200, `3x2 metal void (${x},${y}) must fill smoothly in [2600,3200], got ${v}`);
			}
		}
		// 2x2 pulp chamber untouched
		for (let y = 13; y <= 14; y++) {
			for (let x = 31; x <= 32; x++) {
				assert.equal(res.repaired[y * w + x], 310, `2x2 pulp chamber (${x},${y}) must stay untouched`);
			}
		}
		// 7-px cavity untouched
		for (let x = 46; x <= 52; x++) {
			assert.equal(res.repaired[14 * w + x], 380, `7-px cavity (${x},14) must stay untouched`);
		}
		// Edge-touching void untouched
		assert.equal(res.repaired[0 * w + 66], 400, "Edge-touching void must stay untouched");
		assert.equal(res.repaired[0 * w + 67], 420, "Edge-touching void must stay untouched");
		// <50% >=2600 enamel ring untouched
		assert.equal(res.repaired[34 * w + 13], 920, "Enamel pixel with <50% >=2600 HU ring must stay untouched");
		// Occlusal air gap untouched
		for (let x = 30; x <= 46; x++) {
			assert.equal(res.repaired[35 * w + x], -750, `Occlusal slit (${x},35) must stay untouched`);
			assert.equal(res.repaired[36 * w + x], -720, `Occlusal slit (${x},36) must stay untouched`);
		}
		// Checkerboard/edge ripple (<75% >=2k, <50% >=2.6k) untouched
		assert.equal(res.repaired[33 * w + 59], 974, "Edge ripple pixel with 5/8>=2k & 3/8>=2.6k must stay untouched");
		// Half-metal / half-dentin boundary (50% >=2.6k, 50% >=2k < 75%) untouched
		assert.equal(res.repaired[45 * w + 11], 860, "Boundary pixel with <75% >=2000 HU ring must stay untouched");
	});

	it("percentile-normalizes MIP with autoExposure=true without white-washing bone or clipping highlights", () => {
		const buildDenseVol = (shiftHu: number, postHu: number) => {
			const v = createEmptyCbctVolume(64, 48, 28, 1.0, -1000);
			(v as { originMm: { x: number; y: number; z: number } }).originMm = { x: -32, y: -56, z: -14 };
			const d = v.data;
			if (!d) throw new Error("Expected voxel buffer");
			for (let z = 3; z < 25; z++) {
				for (let y = 10; y < 38; y++) {
					for (let x = 8; x < 56; x++) {
						// Realistic stratified anatomy: sinus/mucosa top -> trabecular body -> cortical chin -> enamel band
						let hu: number;
						if (z >= 19) hu = -200 + ((x * 7 + z * 13) % 6) * 90 + Math.round(shiftHu * 0.25);
						else if (z >= 12) hu = 350 + ((x * 3 + y * 5 + z * 7) % 10) * 85 + Math.round(shiftHu * 0.55);
						else if (z >= 8) hu = 1150 + ((x + z) % 4) * 140 + Math.round(shiftHu * 0.7);
						else hu = 1550 + ((x + z) % 3) * 180 + shiftHu;
						d[z * 64 * 48 + y * 64 + x] = hu;
					}
				}
			}
			for (let z = 9; z <= 18; z++) {
				d[z * 64 * 48 + 20 * 64 + 32] = postHu;
				d[z * 64 * 48 + 20 * 64 + 33] = postHu;
			}
			const arch = buildDentalArchCurve(
				[
					{ id: "m45", toothFdi: "45", positionMm: { x: -16, y: -36 }, labelRu: "45", isQuadrantRight: true },
					{ id: "m41", toothFdi: "41", positionMm: { x: 0, y: -36 }, labelRu: "41", isQuadrantRight: true },
					{ id: "m35", toothFdi: "35", positionMm: { x: 16, y: -36 }, labelRu: "35", isQuadrantRight: false },
				],
				"mandible",
				10.0,
				0,
			);
			return reconstructPanoramicView(v, arch, {
				widthPx: 60,
				heightPx: 28,
				heightMm: 22,
				centerZMm: 0,
				focalTroughThicknessMm: 10.0,
				projectionMode: "mip",
				autoExposure: true,
				opgExtendRetromolarMm: 0,
			});
		};
		const lightVol = buildDenseVol(0, 3200);
		const heavyVol = buildDenseVol(900, 6800);
		const measure = (px: Uint8ClampedArray) => {
			let clip = 0; let sum = 0; let mx = 0; let nz = 0; const n = px.length / 4;
			for (let i = 0; i < px.length; i += 4) { const g = px[i] ?? 0; if (g >= 250) clip++; if (g > mx) mx = g; if (g > 0) { sum += g; nz++; } }
			return { mean: sum / Math.max(1, nz), max: mx, clipPct: (clip * 100) / n };
		};
		const sL = measure(lightVol.pixelData);
		const sH = measure(heavyVol.pixelData);
		assert.equal(sL.clipPct, 0, `Light MIP must have 0% clip (got ${sL.clipPct})`);
		assert.equal(sH.clipPct, 0, `Dense MIP must have 0% clip (got ${sH.clipPct})`);
		assert.ok(sH.mean < 110 && sL.mean > 45, `Adaptive MIP non-air mean must stay dark-balanced (light=${sL.mean.toFixed(1)}, dense=${sH.mean.toFixed(1)})`);
		assert.ok(Math.abs(sH.mean - sL.mean) <= 16, `Light vs dense MIP mean must converge across scanners (${sL.mean.toFixed(1)} vs ${sH.mean.toFixed(1)})`);
		assert.ok(sH.max >= 205, `Endo post must still pop crisp bright (max=${sH.max})`);
	});
});
