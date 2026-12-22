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
	computeAutoExposureForPanoramicHu,
	computeFilmOpgSoftAirTone,
	computeGaussianTroughWeights,
	computePanoramicAttenuationWeight,
	reconstructPanoramicView,
	resolvePanoramicVerticalCoverage,
} from "../cbctPanoramicReconstructionMath";
import {
	CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER,
	CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER_R16F,
} from "../mpr/webgl/cbctPanoramicMprShaders";
import { createEmptyCbctVolume, sampleVoxelTrilinearHU } from "../cbctMprMath";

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
		assert.ok(
			filmNoiseStd < 1.0 && legacyNoiseStd < 1.0,
			`Flat bone noise must remain tightly controlled (film=${filmNoiseStd.toFixed(2)}, legacy=${legacyNoiseStd.toFixed(2)})`,
		);
		assert.ok(
			filmMax > filmBoneMax + 35,
			`Soft-hybrid film_opg must clearly separate metallic crown (${filmMax}) from trabecular bone (${filmBoneMax})`,
		);
	});

	it("preserves soft sinus air/mucosa gradations with strictly monotonic toe and zero vacuum fog across all presets", () => {
		const presets: ReadonlyArray<readonly [string, number, number, number]> = [
			["Film 3500/840", 3500, 840, 1.12],
			["Canonical 4025/525", 4025, 525, 1.5],
			["Endo 2600/720", 2600, 720, 1.12],
			["Bone 1400/550", 1400, 550, 1.12],
		];
		for (const [label, ww, wl, gamma] of presets) {
			const vVac1 = Math.round(computeFilmOpgSoftAirTone(-1000, ww, wl, gamma, -500) * 255);
			const vVac2 = Math.round(computeFilmOpgSoftAirTone(-950, ww, wl, gamma, -500) * 255);
			const vSinusLow = Math.round(computeFilmOpgSoftAirTone(-700, ww, wl, gamma, -500) * 255);
			const vSinusMid = Math.round(computeFilmOpgSoftAirTone(-400, ww, wl, gamma, -500) * 255);
			const vMucosa = Math.round(computeFilmOpgSoftAirTone(-150, ww, wl, gamma, -500) * 255);
			const vMetal = Math.round(computeFilmOpgSoftAirTone(3400, ww, wl, gamma, -500) * 255);

			assert.equal(vVac1, 0, `${label}: ambient vacuum (-1000 HU) must remain pure black (0)`);
			assert.equal(vVac2, 0, `${label}: vacuum cutoff (-950 HU) must remain pure black (0)`);
			assert.ok(vSinusLow >= 6, `${label}: sinus air (-700 HU) must not crush to #000 (got ${vSinusLow})`);
			assert.ok(vSinusMid >= 14, `${label}: sinus density (-400 HU) must keep soft gradation (got ${vSinusMid})`);
			assert.ok(vMucosa > vSinusMid, `${label}: mucosa (-150 HU=${vMucosa}) must exceed air (-400 HU=${vSinusMid})`);
			assert.ok(vMetal < 250, `${label}: metallic crown (+3400 HU=${vMetal}) must not clip white (>=250)`);

			let prev = -1;
			for (let hu = -1000; hu <= 3400; hu += 25) {
				const cur = computeFilmOpgSoftAirTone(hu, ww, wl, gamma, -500);
				assert.ok(cur + 1e-12 >= prev, `${label}: transfer curve must be monotonic at ${hu} HU (${cur} < ${prev})`);
				prev = cur;
			}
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

	it("wires slice 1-tap, 0%/15% cyst-safe formulas, and soft air/sinus toe into both R16I and R16F shaders", () => {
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
			assert.ok(src.includes("0.60 * beerHU + 0.25 * tissueAvg + 0.15 * gPeakHU"), `${label} shader must cap film_opg at 15% hybrid peak`);
			assert.ok(src.includes("log(1.0 + 4.0 * tAir) / log(5.0)"), `${label} shader must include strictly monotonic soft air/sinus toe`);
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
			{ label: "OP300", originZ: -39.0, physZ: 78.0, mandZ: -4.4 },
			{ label: "RAYSCAN Studio", originZ: -41.45, physZ: 82.9, mandZ: -9.6 },
			{ label: "Vatech PHT-30LFO", originZ: -45.0, physZ: 90.0, mandZ: -12.6 },
			{ label: "HDXWILL DENTRI-C", originZ: -40.0, physZ: 80.0, mandZ: -10.0 },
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
});
