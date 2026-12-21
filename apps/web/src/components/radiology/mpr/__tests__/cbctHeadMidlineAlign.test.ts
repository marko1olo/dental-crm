import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import { alignCbctHeadMidline } from "../cbctHeadMidlineAlign";
import { buildVolumeFromDicomBuffers } from "../../realDicomVolumeLoader";

/**
 * Generates a synthetic symmetric horseshoe jaw arch rotated by yawDeg (around Z)
 * and tilted by rollDeg (vertical L/R offset around Y).
 */
function createTiltedArchVolume(options: {
	width?: number;
	height?: number;
	depth?: number;
	spacing?: { x: number; y: number; z: number };
	yawDeg: number;
	rollDeg?: number;
	huShift?: number;
	isCalibrated?: boolean;
}): CbctVoxelVolume {
	const width = options.width ?? 100;
	const height = options.height ?? 100;
	const depth = options.depth ?? 40;
	const spacingMm = options.spacing ?? { x: 1.0, y: 1.0, z: 1.0 };
	const originMm = { x: -((width - 1) * spacingMm.x) / 2, y: -((height - 1) * spacingMm.y) / 2, z: -((depth - 1) * spacingMm.z) / 2 };
	const shift = options.huShift ?? 0;
	const fillHu = -1000 + shift;
	const data = new Int16Array(width * height * depth).fill(fillHu);
	const sliceSize = width * height;

	const yawRad = (options.yawDeg * Math.PI) / 180;
	const cosY = Math.cos(yawRad);
	const sinY = Math.sin(yawRad);
	const rollTan = Math.tan(((options.rollDeg ?? 0) * Math.PI) / 180);

	// Arch defined in head-aligned frame (u = left/right, v = anterior/posterior)
	for (let z = 0; z < depth; z++) {
		const wz = originMm.z + z * spacingMm.z;
		for (let y = 0; y < height; y++) {
			const wy = originMm.y + y * spacingMm.y;
			for (let x = 0; x < width; x++) {
				const wx = originMm.x + x * spacingMm.x;
				// Inverse rotate world -> head frame by -yawRad
				const u = wx * cosY + wy * sinY;
				const v = -wx * sinY + wy * cosY;

				// Parabolic symmetric U-arch spanning u in [-28..+28], apex at v=-24, posterior arms at v=+22
				const vArch = -24 + (u * u) / 17.5;
				const onArch = Math.abs(u) <= 28 && v >= -27 && v <= 22 && Math.abs(v - vArch) <= 3.5;
				if (!onArch) continue;

				const expectedZ = u * rollTan;
				if (Math.abs(wz - expectedZ) <= 5.5) {
					data[z * sliceSize + y * width + x] = 950 + shift;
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
		maxHU: 950 + shift,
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
			const res = alignCbctHeadMidline({ volume });
			if (res.ok) {
				assert.ok(Number.isFinite(res.midlineXMm));
				assert.ok(Math.abs(res.yawDeg) <= 20);
				assert.ok(Math.abs(res.rollDeg) <= 20);
				assert.ok(res.symmetryScore >= 0.25);
			} else {
				assert.equal(res.code, "INSUFFICIENT_BONE_FOR_MIDLINE");
			}
		},
	);
});
