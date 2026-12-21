import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import { alignCbctHeadMidline } from "../cbctHeadMidlineAlign";
import { buildVolumeFromDicomBuffers } from "../../realDicomVolumeLoader";

/**
 * Generates a synthetic symmetric horseshoe jaw arch rotated by yawDeg (around Z),
 * tilted by rollDeg (around Y), pitched by pitchDeg (around X), shifted by shiftXMm,
 * optionally with a unilateral metallic crown (+3200 HU) or missing right molar.
 */
function createTiltedArchVolume(options: {
	width?: number;
	height?: number;
	depth?: number;
	spacing?: { x: number; y: number; z: number };
	yawDeg: number;
	rollDeg?: number;
	pitchDeg?: number;
	shiftXMm?: number;
	unilateralMetal?: boolean;
	missingRightMolar?: boolean;
	huShift?: number;
	isCalibrated?: boolean;
}): CbctVoxelVolume {
	const width = options.width ?? 100;
	const height = options.height ?? 100;
	const depth = options.depth ?? 40;
	const spacingMm = options.spacing ?? { x: 1.0, y: 1.0, z: 1.0 };
	const originMm = {
		x: -((width - 1) * spacingMm.x) / 2,
		y: -((height - 1) * spacingMm.y) / 2,
		z: -((depth - 1) * spacingMm.z) / 2,
	};
	const shift = options.huShift ?? 0;
	const shiftXMm = options.shiftXMm ?? 0;
	const fillHu = -1000 + shift;
	const data = new Int16Array(width * height * depth).fill(fillHu);
	const sliceSize = width * height;

	const yawRad = (options.yawDeg * Math.PI) / 180;
	const cosY = Math.cos(yawRad);
	const sinY = Math.sin(yawRad);
	const rollRad = ((options.rollDeg ?? 0) * Math.PI) / 180;
	const cosR = Math.cos(rollRad);
	const sinR = Math.sin(rollRad);
	const pitchRad = ((options.pitchDeg ?? 0) * Math.PI) / 180;
	const cosP = Math.cos(pitchRad);
	const sinP = Math.sin(pitchRad);

	// Arch defined in head-aligned frame (u = left/right, v = anterior/posterior, w = inferior/superior)
	for (let z = 0; z < depth; z++) {
		const wz = originMm.z + z * spacingMm.z;
		for (let y = 0; y < height; y++) {
			const wy = originMm.y + y * spacingMm.y;
			for (let x = 0; x < width; x++) {
				const wx = originMm.x + x * spacingMm.x - shiftXMm;
				// Inverse yaw -> inverse roll -> inverse pitch
				const u0 = wx * cosY + wy * sinY;
				const v0 = -wx * sinY + wy * cosY;
				const u = u0 * cosR + wz * sinR;
				const w0 = -u0 * sinR + wz * cosR;
				const v = v0 * cosP + w0 * sinP;
				const w = -v0 * sinP + w0 * cosP;

				// Parabolic symmetric U-arch spanning u in [-28..+28], apex at v=-24, posterior arms at v=+22
				const vArch = -24 + (u * u) / 17.5;
				const onArch = Math.abs(u) <= 28 && v >= -27 && v <= 22 && Math.abs(v - vArch) <= 3.5;
				if (onArch && Math.abs(w) <= 5.5) {
					if (options.missingRightMolar && u > 18 && v > 0) continue;
					data[z * sliceSize + y * width + x] = 950 + shift;
				}
				if (options.unilateralMetal && u >= 14 && u <= 20 && v >= -4 && v <= 2 && Math.abs(w) <= 4) {
					data[z * sliceSize + y * width + x] = 3200 + shift;
				}
			}
		}
	}

	return {
		id: "test-midline-arch",
		dimensions: { width, height, depth },
		spacingMm,
		originMm,
		physicalSizeMm: {
			x: width * spacingMm.x,
			y: height * spacingMm.y,
			z: depth * spacingMm.z,
		},
		data,
		minHU: fillHu,
		maxHU: (options.unilateralMetal ? 3200 : 950) + shift,
		isCalibrated: options.isCalibrated ?? true,
		isDisposed: false,
	};
}

function readManifestSlices(manifestPath: string): string[] | null {
	const raw: unknown = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
	if (typeof raw !== "object" || raw === null || !("slices" in raw)) return null;
	const slicesVal = raw.slices;
	if (!Array.isArray(slicesVal)) return null;
	const out: string[] = [];
	for (const entry of slicesVal) {
		if (typeof entry === "string") out.push(entry);
	}
	return out.length > 0 ? out : null;
}

describe("CBCT-W3C: Head midline & symmetry plane alignment (align.pyd parity)", () => {
	it("recovers +8 deg and -8 deg yaw rotation within <= 1.5 deg on symmetric jaw arch", () => {
		const pos = alignCbctHeadMidline({ volume: createTiltedArchVolume({ yawDeg: 8.0 }) });
		assert.equal(pos.ok, true);
		if (pos.ok) {
			assert.ok(Math.abs(pos.yawDeg - 8.0) <= 1.5, `Expected yaw ~8°, got ${pos.yawDeg}°`);
			assert.ok(pos.symmetryScore >= 0.85, `Expected high symmetryScore, got ${pos.symmetryScore}`);
			assert.equal(pos.isNearZeroTilt, false);
			assert.match(pos.summaryRu, /наклон/i);
		}

		const neg = alignCbctHeadMidline({ volume: createTiltedArchVolume({ yawDeg: -8.0 }) });
		assert.equal(neg.ok, true);
		if (neg.ok) {
			assert.ok(Math.abs(neg.yawDeg - -8.0) <= 1.5, `Expected yaw ~-8°, got ${neg.yawDeg}°`);
			assert.ok(neg.symmetryScore >= 0.85, `Expected high symmetryScore, got ${neg.symmetryScore}`);
		}

		const straight = alignCbctHeadMidline({ volume: createTiltedArchVolume({ yawDeg: 0, rollDeg: 0 }) });
		assert.equal(straight.ok, true);
		if (straight.ok) {
			assert.ok(Math.abs(straight.yawDeg) <= 1.0);
			assert.ok(Math.abs(straight.rollDeg) <= 1.0);
			assert.equal(straight.isNearZeroTilt, true);
			assert.match(straight.summaryRu, /ровное/i);
		}
	});

	it("estimates coronal rollDeg sign and magnitude within <= 1.5 deg", () => {
		const res = alignCbctHeadMidline({
			volume: createTiltedArchVolume({ yawDeg: 0, rollDeg: 6.0, depth: 50 }),
		});
		assert.equal(res.ok, true);
		if (res.ok) {
			assert.ok(Math.abs(res.rollDeg - 6.0) <= 1.5, `Expected roll ~6°, got ${res.rollDeg}°`);
			assert.equal(res.isNearZeroTilt, false);
		}
	});

	it("recovers combined yaw=12°, roll=9°, shiftX=10 mm with unilateral +3200 HU metal within <= 1.5° / 1.5 mm", () => {
		const res = alignCbctHeadMidline({
			volume: createTiltedArchVolume({
				width: 120,
				height: 120,
				depth: 60,
				yawDeg: 12.0,
				rollDeg: 9.0,
				shiftXMm: 10.0,
				unilateralMetal: true,
			}),
		});
		assert.equal(res.ok, true);
		if (res.ok) {
			const expectedMidXAtCy = 10.0 - res.centerYMm * Math.tan((12.0 * Math.PI) / 180);
			assert.ok(Math.abs(res.yawDeg - 12.0) <= 1.5, `Expected yaw ~12°, got ${res.yawDeg}°`);
			assert.ok(Math.abs(res.rollDeg - 9.0) <= 1.5, `Expected roll ~9°, got ${res.rollDeg}°`);
			assert.ok(
				Math.abs(res.midlineXMm - expectedMidXAtCy) <= 1.5,
				`Expected midlineX ~${expectedMidXAtCy.toFixed(2)} mm, got ${res.midlineXMm} mm`,
			);
			assert.ok(res.symmetryScore >= 0.9, `Expected symmetry >= 0.9, got ${res.symmetryScore}`);
			assert.equal(res.pitchSource, "occlusal_plane");
			assert.ok(res.pitchDeg !== undefined && Math.abs(res.pitchDeg) <= 1.5, `Expected near-zero pitch, got ${res.pitchDeg}`);
			assert.equal(res.isNearZeroTilt, false);
		}
	});

	it("estimates sagittal pitchDeg via occlusal plane in head-aligned frame (positive forward, negative backward)", () => {
		const purePitch = alignCbctHeadMidline({
			volume: createTiltedArchVolume({
				width: 120,
				height: 120,
				depth: 60,
				yawDeg: 0,
				rollDeg: 0,
				pitchDeg: 8.0,
			}),
		});
		assert.equal(purePitch.ok, true);
		if (purePitch.ok) {
			assert.equal(purePitch.pitchSource, "occlusal_plane");
			assert.ok(purePitch.pitchDeg !== undefined && purePitch.pitchDeg >= 3.5, `Expected positive pitchDeg, got ${purePitch.pitchDeg}`);
			assert.equal(purePitch.isNearZeroTilt, false);
			assert.match(purePitch.summaryRu, /вперёд/i);
		}

		const pos3Axis = alignCbctHeadMidline({
			volume: createTiltedArchVolume({
				width: 120,
				height: 120,
				depth: 60,
				yawDeg: 12.0,
				rollDeg: 9.0,
				pitchDeg: 8.0,
				shiftXMm: 10.0,
				unilateralMetal: true,
			}),
		});
		assert.equal(pos3Axis.ok, true);
		if (pos3Axis.ok) {
			const expectedMidXAtCy = 10.0 - pos3Axis.centerYMm * Math.tan((12.0 * Math.PI) / 180);
			assert.ok(Math.abs(pos3Axis.yawDeg - 12.0) <= 1.5, `yaw=${pos3Axis.yawDeg}`);
			assert.ok(Math.abs(pos3Axis.rollDeg - 9.0) <= 1.5, `roll=${pos3Axis.rollDeg}`);
			assert.ok(Math.abs(pos3Axis.midlineXMm - expectedMidXAtCy) <= 1.5, `midX=${pos3Axis.midlineXMm} exp=${expectedMidXAtCy}`);
			assert.equal(pos3Axis.pitchSource, "occlusal_plane");
			assert.ok(pos3Axis.pitchDeg !== undefined && pos3Axis.pitchDeg >= 3.5, `pitch=${pos3Axis.pitchDeg}`);
			assert.match(pos3Axis.summaryRu, /вперёд/i);
		}

		const neg3Axis = alignCbctHeadMidline({
			volume: createTiltedArchVolume({
				width: 120,
				height: 120,
				depth: 60,
				yawDeg: -10.0,
				rollDeg: -14.0,
				pitchDeg: -7.0,
				shiftXMm: -11.0,
				unilateralMetal: true,
			}),
		});
		assert.equal(neg3Axis.ok, true);
		if (neg3Axis.ok) {
			const expectedMidXAtCy = -11.0 - neg3Axis.centerYMm * Math.tan((-10.0 * Math.PI) / 180);
			assert.ok(Math.abs(neg3Axis.yawDeg - -10.0) <= 1.5, `yaw=${neg3Axis.yawDeg}`);
			assert.ok(Math.abs(neg3Axis.rollDeg - -14.0) <= 1.5, `roll=${neg3Axis.rollDeg}`);
			assert.ok(Math.abs(neg3Axis.midlineXMm - expectedMidXAtCy) <= 1.5, `midX=${neg3Axis.midlineXMm} exp=${expectedMidXAtCy}`);
			assert.equal(neg3Axis.pitchSource, "occlusal_plane");
			assert.ok(neg3Axis.pitchDeg !== undefined && neg3Axis.pitchDeg <= -3.5, `pitch=${neg3Axis.pitchDeg}`);
			assert.match(neg3Axis.summaryRu, /назад/i);
		}
	});

	it("recovers midline when head is shifted +12 mm with missing right molar and unilateral metal", () => {
		const res = alignCbctHeadMidline({
			volume: createTiltedArchVolume({
				width: 120,
				height: 120,
				depth: 60,
				yawDeg: 12.0,
				rollDeg: 12.0,
				shiftXMm: 12.0,
				unilateralMetal: true,
				missingRightMolar: true,
			}),
		});
		assert.equal(res.ok, true);
		if (res.ok) {
			const expectedMidXAtCy = 12.0 - res.centerYMm * Math.tan((12.0 * Math.PI) / 180);
			assert.ok(Math.abs(res.yawDeg - 12.0) <= 1.5, `yaw=${res.yawDeg}`);
			assert.ok(Math.abs(res.rollDeg - 12.0) <= 1.5, `roll=${res.rollDeg}`);
			assert.ok(Math.abs(res.midlineXMm - expectedMidXAtCy) <= 1.5, `midX=${res.midlineXMm} exp=${expectedMidXAtCy}`);
		}
	});

	it("handles uncalibrated shifted [0..4095] scan cleanly", () => {
		const vol = createTiltedArchVolume({
			yawDeg: 7.0,
			huShift: 1000,
			isCalibrated: false,
		});
		const res = alignCbctHeadMidline({ volume: vol });
		assert.equal(res.ok, true);
		if (res.ok) {
			assert.ok(Math.abs(res.yawDeg - 7.0) <= 1.5, `Expected yaw ~7°, got ${res.yawDeg}°`);
			assert.ok(res.symmetryScore >= 0.8);
		}
	});

	it("honestly refuses small/unilateral Carestream-like FOV and empty scans", () => {
		// Small 41.6x50.0x51.6 mm FOV
		const smallFov = createTiltedArchVolume({
			width: 83,
			height: 100,
			depth: 20,
			spacing: { x: 0.5, y: 0.5, z: 2.5 },
			yawDeg: 0,
		});
		const smallRes = alignCbctHeadMidline({ volume: smallFov });
		assert.equal(smallRes.ok, false);
		if (!smallRes.ok) {
			assert.equal(smallRes.code, "INSUFFICIENT_BONE_FOR_MIDLINE");
			assert.equal(smallRes.reasonRu, "Мало кости на КТ, чтобы найти среднюю линию.");
		}

		// Empty air volume (valid large FOV)
		const emptyAir: CbctVoxelVolume = {
			id: "empty-air",
			dimensions: { width: 80, height: 80, depth: 30 },
			spacingMm: { x: 1, y: 1, z: 1 },
			originMm: { x: -40, y: -40, z: -15 },
			physicalSizeMm: { x: 80, y: 80, z: 30 },
			data: new Int16Array(80 * 80 * 30).fill(-1000),
			minHU: -1000,
			maxHU: -1000,
			isCalibrated: true,
			isDisposed: false,
		};
		const airRes = alignCbctHeadMidline({ volume: emptyAir });
		assert.equal(airRes.ok, false);
		if (!airRes.ok) {
			assert.equal(airRes.code, "INSUFFICIENT_BONE_FOR_MIDLINE");
		}

		// Disposed volume
		const disposedRes = alignCbctHeadMidline({
			volume: { ...emptyAir, data: null, isDisposed: true },
		});
		assert.equal(disposedRes.ok, false);
		if (!disposedRes.ok) {
			assert.equal(disposedRes.code, "INVALID_VOLUME");
		}

		// NaN spacing / origin rejected cleanly
		const nanSpacingRes = alignCbctHeadMidline({
			volume: { ...emptyAir, spacingMm: { x: Number.NaN, y: 1, z: 1 } },
		});
		assert.equal(nanSpacingRes.ok, false);
		if (!nanSpacingRes.ok) {
			assert.equal(nanSpacingRes.code, "INVALID_VOLUME");
		}

		const nanOriginRes = alignCbctHeadMidline({
			volume: { ...emptyAir, originMm: { x: Number.NaN, y: -40, z: -15 } },
		});
		assert.equal(nanOriginRes.ok, false);
		if (!nanOriginRes.ok) {
			assert.equal(nanOriginRes.code, "INVALID_VOLUME");
		}

		// Shallow Z FOV (< 20 mm) succeeds for yaw/roll but skips pitch honestly
		const shallowRes = alignCbctHeadMidline({
			volume: createTiltedArchVolume({
				width: 100,
				height: 100,
				depth: 16,
				spacing: { x: 1, y: 1, z: 1 },
				yawDeg: 6.0,
			}),
		});
		assert.equal(shallowRes.ok, true);
		if (shallowRes.ok) {
			assert.equal(shallowRes.pitchSource, "none");
			assert.equal(shallowRes.pitchDeg, undefined);
		}
	});

	it(
		"smoke-runs head midline alignment on real demo_cbct dataset",
		{ timeout: 35000 },
		async () => {
			const testDir = path.dirname(fileURLToPath(import.meta.url));
			const candidates = [
				path.resolve(testDir, "../../../../../../api/data/radiology/demo_cbct"),
				path.resolve(testDir, "../../../../../public/radiology/demo_cbct"),
			];
			const demoDir = candidates.find((d) => fs.existsSync(path.join(d, "manifest.json")));
			assert.ok(demoDir, "Real demo_cbct manifest must exist");

			const slices = readManifestSlices(path.join(demoDir, "manifest.json"));
			assert.ok(slices && slices.length >= 20);
			const items = slices.map((name) => {
				const buf = fs.readFileSync(path.join(demoDir, name));
				return {
					buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
					fileName: name,
				};
			});

			const volume = await buildVolumeFromDicomBuffers(items);
			const t0 = performance.now();
			const res = alignCbctHeadMidline({ volume });
			const elapsedMs = performance.now() - t0;
			if (res.ok) {
				assert.ok(Number.isFinite(res.midlineXMm));
				assert.ok(Math.abs(res.yawDeg) <= 20);
				assert.ok(Math.abs(res.rollDeg) <= 20);
				assert.ok(res.symmetryScore >= 0.25);
				if (res.pitchSource === "occlusal_plane") {
					assert.ok(res.pitchDeg !== undefined && Number.isFinite(res.pitchDeg) && Math.abs(res.pitchDeg) <= 20);
				}
				console.log(
					JSON.stringify({
						check: "demo_cbct_midline_3axis",
						dims: volume.dimensions,
						midlineXMm: res.midlineXMm,
						yawDeg: res.yawDeg,
						rollDeg: res.rollDeg,
						pitchDeg: res.pitchDeg,
						pitchSource: res.pitchSource,
						symmetryScore: res.symmetryScore,
						elapsedMs: Number(elapsedMs.toFixed(1)),
					}),
				);
			} else {
				assert.equal(res.code, "INSUFFICIENT_BONE_FOR_MIDLINE");
			}
		},
	);
});
