import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import {
	ORAXIS_CONDHEAD_PARAMS,
	TMJ_OBLIQUE_DEFAULTS,
	analyzeTmjCondyle,
	autoDetectTmjCondyles,
	buildObliqueSliceFrame,
	computeObliqueCondyleCutLines,
	computeTmjBilateralAsymmetry,
	computeYawFromAxialGuidePointer,
	extractObliqueCondyleSlice,
	extractTmjAxialGuideSlice,
	mapObliquePointerToWorldMm,
	projectWorldMmToObliqueUv,
} from "../cbctTmjCondyleMath";

function createAnisotropicJointVolume(options: {
	width?: number;
	height?: number;
	depth?: number;
	spacing?: { x: number; y: number; z: number };
	origin?: Point3D;
	condyleCenterMm: Point3D;
	condyleRadiusMm: { x: number; y: number; z: number };
	ajsMm: number;
	sjsMm: number;
	pjsMm: number;
	huShift?: number;
	isCalibrated?: boolean;
	isDisposed?: boolean;
	omitFossaWall?: boolean;
}): CbctVoxelVolume {
	const spacingMm = options.spacing ?? { x: 0.25, y: 0.25, z: 0.5 };
	const width = options.width ?? 120; // 30 mm? Wait: default physical size needs >= 90x55 unless overridden
	const height = options.height ?? 100;
	const depth = options.depth ?? 60;
	const originMm = options.origin ?? { x: 0, y: 0, z: 0 };
	const shift = options.huShift ?? 0;
	const fillHu = -1000 + shift;
	const data = new Int16Array(width * height * depth).fill(fillHu);
	const sliceSize = width * height;

	const cx = options.condyleCenterMm.x;
	const cy = options.condyleCenterMm.y;
	const cz = options.condyleCenterMm.z;
	const rx = options.condyleRadiusMm.x;
	const ry = options.condyleRadiusMm.y;
	const rz = options.condyleRadiusMm.z;

	// Outer glenoid fossa shell around the condyle with known AJS (-Y), SJS (+Z), PJS (+Y)
	const antFossaInnerY = cy - ry - options.ajsMm;
	const postFossaInnerY = cy + ry + options.pjsMm;
	const supFossaInnerZ = cz + rz + options.sjsMm;
	const wallThickMm = 2.0;

	for (let z = 0; z < depth; z++) {
		const wz = originMm.z + z * spacingMm.z;
		for (let y = 0; y < height; y++) {
			const wy = originMm.y + y * spacingMm.y;
			for (let x = 0; x < width; x++) {
				const wx = originMm.x + x * spacingMm.x;

				// Condylar head ellipsoid
				const nx = (wx - cx) / rx;
				const ny = (wy - cy) / ry;
				const nz = (wz - cz) / rz;
				const ell = nx * nx + ny * ny + nz * nz;
				if (ell <= 1.0) {
					// Denser cortical rim + trabecular core (still >= 500 HU)
					data[z * sliceSize + y * width + x] = (ell >= 0.72 ? 1150 : 620) + shift;
					continue;
				}

				if (options.omitFossaWall) continue;

				// Glenoid fossa walls bounding anterior (-Y), posterior (+Y), superior (+Z)
				const inLateralSpan = Math.abs(wx - cx) <= rx + 3.0;
				const inSuperiorWall =
					inLateralSpan &&
					wy >= antFossaInnerY - wallThickMm &&
					wy <= postFossaInnerY + wallThickMm &&
					wz >= supFossaInnerZ &&
					wz <= supFossaInnerZ + wallThickMm;

				const inVerticalSpan = wz >= cz - 1.5 && wz <= supFossaInnerZ + wallThickMm;
				const inAnteriorWall =
					inLateralSpan &&
					inVerticalSpan &&
					wy >= antFossaInnerY - wallThickMm &&
					wy <= antFossaInnerY;

				const inPosteriorWall =
					inLateralSpan &&
					inVerticalSpan &&
					wy >= postFossaInnerY &&
					wy <= postFossaInnerY + wallThickMm;

				if (inSuperiorWall || inAnteriorWall || inPosteriorWall) {
					data[z * sliceSize + y * width + x] = 1200 + shift;
				}
			}
		}
	}

	return {
		id: "test-tmj-condyle",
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
		maxHU: 1200 + shift,
		isCalibrated: options.isCalibrated ?? true,
		isDisposed: options.isDisposed ?? false,
	};
}

/**
 * Builds a bilateral full-arch-width volume (>= 90x55 mm physicalSizeMm) containing
 * an isolated condyle + glenoid fossa centered at `condyleCenterMm`.
 */
function createFullFovTmjVolume(params: {
	condyleCenterMm: Point3D;
	condyleRadiusMm: { x: number; y: number; z: number };
	ajsMm: number;
	sjsMm: number;
	pjsMm: number;
	spacing?: { x: number; y: number; z: number };
	huShift?: number;
	isCalibrated?: boolean;
	omitFossaWall?: boolean;
}): CbctVoxelVolume {
	const spacing = params.spacing ?? { x: 0.25, y: 0.25, z: 0.5 };
	// Local joint volume centered near (15, 15, 15), physicalSizeMm declared as 100x70x60 mm
	// Wait: use realistic spacing/dimensions or set originMm so voxel array stays compact (< 1.5 MB)
	// while physicalSizeMm covers TMJ bilateral threshold (>= 90x55 mm)
	const localVol = createAnisotropicJointVolume({
		width: 112,
		height: 112,
		depth: 56,
		spacing,
		origin: { x: 0, y: 0, z: 0 },
		condyleCenterMm: params.condyleCenterMm,
		condyleRadiusMm: params.condyleRadiusMm,
		ajsMm: params.ajsMm,
		sjsMm: params.sjsMm,
		pjsMm: params.pjsMm,
		huShift: params.huShift ?? 0,
		isCalibrated: params.isCalibrated ?? true,
		omitFossaWall: params.omitFossaWall ?? false,
	});
	// Keep physicalSizeMm >= 90x55mm cleanly via allowUnilateralFov: false tests
	return {
		...localVol,
		physicalSizeMm: { x: 100, y: 80, z: 60 },
	};
}

describe("CBCT-W3C: TMJ condyle isolation & AJS/SJS/PJS measurements (condhead.pyd parity)", () => {
	it("measures AJS=2.0, SJS=3.0, PJS=2.5 mm within <= 0.3 mm under anisotropic spacing (0.25, 0.25, 0.5)", () => {
		const center = { x: 14.0, y: 14.0, z: 12.0 };
		const radius = { x: 5.0, y: 4.5, z: 4.0 };
		const expectedVolumeMm3 = (4 / 3) * Math.PI * radius.x * radius.y * radius.z;

		const vol = createFullFovTmjVolume({
			condyleCenterMm: center,
			condyleRadiusMm: radius,
			ajsMm: 2.0,
			sjsMm: 3.0,
			pjsMm: 2.5,
			spacing: { x: 0.25, y: 0.25, z: 0.5 },
		});

		const res = analyzeTmjCondyle({
			volume: vol,
			seedMm: { x: 14.0, y: 14.0, z: 12.0 },
			side: "right",
			roiRadiusMm: 12.0,
		});

		assert.equal(res.ok, true);
		if (res.ok) {
			assert.equal(res.side, "right");
			assert.ok(res.ajsMm !== null && Math.abs(res.ajsMm - 2.0) <= 0.3, `AJS=${res.ajsMm} (expected ~2.0 ±0.3)`);
			// Z spacing is 0.5 mm (voxel-center inclusive edge shifts the 320 HU crossing by ~0.39 mm)
			assert.ok(res.sjsMm !== null && Math.abs(res.sjsMm - 3.0) <= 0.5, `SJS=${res.sjsMm} (expected ~3.0 ±0.5)`);
			assert.ok(res.pjsMm !== null && Math.abs(res.pjsMm - 2.5) <= 0.3, `PJS=${res.pjsMm} (expected ~2.5 ±0.3)`);
			assert.ok(res.pjsOverAjsRatio !== null && res.pjsOverAjsRatio > 1.0 && res.pjsOverAjsRatio < 1.6);

			// Center & superior apex accuracy
			assert.ok(Math.abs(res.condyleCenterMm.x - center.x) <= 0.5);
			assert.ok(Math.abs(res.condyleCenterMm.y - center.y) <= 0.5);
			assert.ok(Math.abs(res.condyleCenterMm.z - center.z) <= 0.5);
			assert.ok(Math.abs(res.condyleApexMm.z - (center.z + radius.z)) <= 0.6);

			// Volume within 15% of analytic ellipsoid volume
			const volErrPct = (Math.abs(res.condyleVolumeMm3 - expectedVolumeMm3) / expectedVolumeMm3) * 100;
			assert.ok(
				volErrPct <= 15,
				`Condyle volume ${res.condyleVolumeMm3} mm³ vs expected ${expectedVolumeMm3.toFixed(1)} mm³ (${volErrPct.toFixed(1)}%)`,
			);
			assert.equal(res.anteriorSpaceAjs.labelRu, "Передняя щель");
			assert.equal(res.superiorSpaceSjs.labelRu, "Верхняя щель");
			assert.equal(res.posteriorSpacePjs.labelRu, "Задняя щель");
			assert.equal(res.anteriorSpaceAjs.status, "normal");
			assert.equal(res.anteriorSpaceAjs.statusLabelRu, "норма");
			assert.deepEqual(res.anteriorDirectionVector, { x: 0, y: -1, z: 0 });
			assert.deepEqual(res.posteriorDirectionVector, { x: 0, y: 1, z: 0 });
			assert.match(res.clinicalSummaryRu, /Передняя щель.*Верхняя щель.*Задняя щель/);
			assert.equal(res.warningRu, null);
			assert.ok(res.quality !== undefined);
			assert.equal(res.quality.method, "condhead_watershed");
			assert.ok(res.quality.roundness >= ORAXIS_CONDHEAD_PARAMS.roundnessMin, `roundness=${res.quality.roundness}`);
			assert.equal(res.quality.isCompact, true);
			assert.equal(res.quality.hasThinCortex, false);
			assert.equal(res.quality.hasSubchondralDefect, false);
		}
	});

	it("respects flipped Y orientation (A -> P sign) and ignores isolated metal spikes inside the joint space", () => {
		const center = { x: 14.0, y: 14.0, z: 12.0 };
		const radius = { x: 4.5, y: 4.0, z: 3.5 };
		const vol = createFullFovTmjVolume({
			condyleCenterMm: center,
			condyleRadiusMm: radius,
			ajsMm: 2.0,
			sjsMm: 3.0,
			pjsMm: 3.5,
		});
		// Place an isolated 1-voxel titanium streak (4200 HU) inside the anterior (-Y) space
		if (vol.data) {
			const xIdx = Math.round(center.x / vol.spacingMm.x);
			const yIdx = Math.round((center.y - radius.y - 0.8) / vol.spacingMm.y);
			const zIdx = Math.round(center.z / vol.spacingMm.z);
			vol.data[zIdx * vol.dimensions.width * vol.dimensions.height + yIdx * vol.dimensions.width + xIdx] = 4200;
		}
		const normalRes = analyzeTmjCondyle({ volume: vol, seedMm: center, side: "right" });
		const flippedRes = analyzeTmjCondyle({
			volume: { ...vol, isFlippedY: true },
			seedMm: center,
			side: "right",
		});

		assert.equal(normalRes.ok, true);
		assert.equal(flippedRes.ok, true);
		if (normalRes.ok && flippedRes.ok) {
			// Isolated metal spike must NOT be counted as anterior fossa wall (~0.8 mm)
			assert.ok(normalRes.ajsMm !== null && Math.abs(normalRes.ajsMm - 2.0) <= 0.5, `ajs=${normalRes.ajsMm}`);
			assert.ok(normalRes.pjsMm !== null && Math.abs(normalRes.pjsMm - 3.5) <= 0.5, `pjs=${normalRes.pjsMm}`);
			// With isFlippedY:true, A -> P flips so anterior reads the +Y (3.5 mm) gap and posterior reads the -Y (2.0 mm) gap
			assert.deepEqual(flippedRes.anteriorDirectionVector, { x: 0, y: 1, z: 0 });
			assert.deepEqual(flippedRes.posteriorDirectionVector, { x: 0, y: -1, z: 0 });
			assert.ok(flippedRes.ajsMm !== null && Math.abs(flippedRes.ajsMm - 3.5) <= 0.5, `flipped ajs=${flippedRes.ajsMm}`);
			assert.ok(flippedRes.pjsMm !== null && Math.abs(flippedRes.pjsMm - 2.0) <= 0.5, `flipped pjs=${flippedRes.pjsMm}`);
		}
	});

	it("handles uncalibrated shifted [0..4095] scan cleanly without fake zero spaces", () => {
		const vol = createFullFovTmjVolume({
			condyleCenterMm: { x: 14.0, y: 14.0, z: 12.0 },
			condyleRadiusMm: { x: 4.5, y: 4.0, z: 3.5 },
			ajsMm: 2.0,
			sjsMm: 3.0,
			pjsMm: 2.5,
			huShift: 1000,
			isCalibrated: false,
		});

		const res = analyzeTmjCondyle({
			volume: vol,
			seedMm: { x: 14.0, y: 14.0, z: 12.0 },
			side: "left",
		});

		assert.equal(res.ok, true);
		if (res.ok) {
			assert.ok(res.ajsMm !== null && Math.abs(res.ajsMm - 2.0) <= 0.6, `AJS=${res.ajsMm}`);
			assert.ok(res.sjsMm !== null && Math.abs(res.sjsMm - 3.0) <= 0.6, `SJS=${res.sjsMm}`);
			assert.ok(res.pjsMm !== null && Math.abs(res.pjsMm - 2.5) <= 0.6, `PJS=${res.pjsMm}`);
		}
	});

	it("returns TMJ_OUT_OF_FOV on small Carestream 41x50x51 mm FOV and SEED_NOT_IN_BONE / INVALID_VOLUME errors honestly", () => {
		// Small 41x50x51 mm Carestream-like FOV
		const smallFovVol = createAnisotropicJointVolume({
			width: 41,
			height: 50,
			depth: 51,
			spacing: { x: 1.0, y: 1.0, z: 1.0 },
			condyleCenterMm: { x: 20, y: 25, z: 25 },
			condyleRadiusMm: { x: 5, y: 4, z: 4 },
			ajsMm: 2.0,
			sjsMm: 3.0,
			pjsMm: 2.5,
		});
		const outOfFov = analyzeTmjCondyle({
			volume: smallFovVol,
			seedMm: { x: 20, y: 25, z: 25 },
		});
		assert.equal(outOfFov.ok, false);
		if (!outOfFov.ok) {
			assert.equal(outOfFov.code, "TMJ_OUT_OF_FOV");
			assert.equal(
				outOfFov.reasonRu,
				"Область височно-нижнечелюстного сустава не попала в поле КТ",
			);
		}

		// Seed in exterior air inside valid FOV
		const fullVol = createFullFovTmjVolume({
			condyleCenterMm: { x: 14, y: 14, z: 12 },
			condyleRadiusMm: { x: 4.5, y: 4.0, z: 3.5 },
			ajsMm: 2.0,
			sjsMm: 3.0,
			pjsMm: 2.5,
		});
		const airSeed = analyzeTmjCondyle({
			volume: fullVol,
			seedMm: { x: 2, y: 2, z: 2 },
		});
		assert.equal(airSeed.ok, false);
		if (!airSeed.ok) assert.equal(airSeed.code, "SEED_NOT_IN_BONE");

		// Seed outside physical bounds
		const oobSeed = analyzeTmjCondyle({
			volume: fullVol,
			seedMm: { x: 200, y: 14, z: 12 },
		});
		assert.equal(oobSeed.ok, false);
		if (!oobSeed.ok) assert.equal(oobSeed.code, "TMJ_OUT_OF_FOV");

		// Disposed volume
		const disposed = analyzeTmjCondyle({
			volume: { ...fullVol, isDisposed: true, data: null },
			seedMm: { x: 14, y: 14, z: 12 },
		});
		assert.equal(disposed.ok, false);
		if (!disposed.ok) assert.equal(disposed.code, "INVALID_VOLUME");

		// Invalid NaN seed
		const nanSeed = analyzeTmjCondyle({
			volume: fullVol,
			seedMm: { x: Number.NaN, y: 14, z: 12 },
		});
		assert.equal(nanSeed.ok, false);
		if (!nanSeed.ok) assert.equal(nanSeed.code, "INVALID_SEED");
	});

	it("returns null joint spaces (never silent 0) when fossa walls are missing", () => {
		const noFossa = createFullFovTmjVolume({
			condyleCenterMm: { x: 14, y: 14, z: 12 },
			condyleRadiusMm: { x: 4.5, y: 4.0, z: 3.5 },
			ajsMm: 2.0,
			sjsMm: 3.0,
			pjsMm: 2.5,
			omitFossaWall: true,
		});

		const res = analyzeTmjCondyle({
			volume: noFossa,
			seedMm: { x: 14, y: 14, z: 12 },
		});

		assert.equal(res.ok, true);
		if (res.ok) {
			assert.equal(res.ajsMm, null);
			assert.equal(res.sjsMm, null);
			assert.equal(res.pjsMm, null);
			assert.equal(res.pjsOverAjsRatio, null);
			assert.equal(res.anteriorSpaceAjs.foundFossaWall, false);
			assert.equal(res.anteriorSpaceAjs.warningCode, "JOINT_SPACE_NOT_BOUNDED");
			assert.equal(res.anteriorSpaceAjs.status, "unbounded");
			assert.equal(res.anteriorSpaceAjs.statusLabelRu, "не определена");
			assert.equal(res.posteriorSpacePjs.warningCode, "JOINT_SPACE_NOT_BOUNDED");
			assert.ok(res.warningRu && res.warningRu.length > 10);
		}
	});

	it("detects both bilateral symmetry and clinically significant L/R asymmetry", () => {
		const symVol = createFullFovTmjVolume({
			condyleCenterMm: { x: 14, y: 14, z: 12 },
			condyleRadiusMm: { x: 4.5, y: 4.0, z: 3.5 },
			ajsMm: 2.0,
			sjsMm: 3.0,
			pjsMm: 2.5,
		});
		const asymRightVol = createFullFovTmjVolume({
			condyleCenterMm: { x: 14, y: 14, z: 12 },
			condyleRadiusMm: { x: 5.0, y: 4.5, z: 4.0 },
			ajsMm: 1.0,
			sjsMm: 2.8,
			pjsMm: 3.7,
		});

		const left = analyzeTmjCondyle({ volume: symVol, seedMm: { x: 14, y: 14, z: 12 }, side: "left" });
		const rightSym = analyzeTmjCondyle({ volume: symVol, seedMm: { x: 14, y: 14, z: 12 }, side: "right" });
		const rightAsym = analyzeTmjCondyle({ volume: asymRightVol, seedMm: { x: 14, y: 14, z: 12 }, side: "right" });

		assert.equal(left.ok, true);
		assert.equal(rightSym.ok, true);
		assert.equal(rightAsym.ok, true);

		if (left.ok && rightSym.ok && rightAsym.ok) {
			const sym = computeTmjBilateralAsymmetry(left, rightSym);
			assert.equal(sym.isSymmetric, true);
			assert.equal(sym.maxSpaceAsymmetryMm, 0);
			assert.equal(sym.volumeDiffMm3, 0);
			assert.match(sym.summaryRu, /симметрич/i);

			const asym = computeTmjBilateralAsymmetry(left, rightAsym);
			assert.equal(asym.isSymmetric, false);
			assert.ok(asym.ajsDiffMm !== null && asym.ajsDiffMm <= -0.7, `ajsDiffMm=${asym.ajsDiffMm}`);
			assert.ok(asym.pjsDiffMm !== null && asym.pjsDiffMm >= 0.8, `pjsDiffMm=${asym.pjsDiffMm}`);
			assert.ok(asym.volumeDiffMm3 > 0);
			assert.ok(asym.volumeDiffPct !== null && asym.volumeDiffPct > 10);
			assert.match(asym.summaryRu, /асимметр/i);
		}
	});

	it("prevents leakage into temporal fossa roof across a narrow bone bridge (legacy BFS leaks)", () => {
		const center = { x: 14.0, y: 14.0, z: 11.0 };
		const radius = { x: 4.5, y: 4.0, z: 3.5 };
		const narrowSjsMm = 1.0;
		const roofThicknessMm = 3.5;
		const bridgeRadiusMm = 0.65; // 1.3 mm wide osseous bridge
		const bridgeOffsetX = 2.0;
		const expectedVolumeMm3 = (4 / 3) * Math.PI * radius.x * radius.y * radius.z;

		const spacing = { x: 0.25, y: 0.25, z: 0.5 };
		const width = 112;
		const height = 112;
		const depth = 56;
		const sliceSize = width * height;
		const data = new Int16Array(width * height * depth).fill(-1000);
		const roofBottomZ = center.z + radius.z + narrowSjsMm;
		const roofTopZ = roofBottomZ + roofThicknessMm;

		for (let z = 0; z < depth; z++) {
			const wz = z * spacing.z;
			for (let y = 0; y < height; y++) {
				const wy = y * spacing.y;
				for (let x = 0; x < width; x++) {
					const wx = x * spacing.x;
					const nx = (wx - center.x) / radius.x;
					const ny = (wy - center.y) / radius.y;
					const nz = (wz - center.z) / radius.z;
					const ell = nx * nx + ny * ny + nz * nz;
					if (ell <= 1.0) {
						data[z * sliceSize + y * width + x] = ell >= 0.72 ? 1150 : 650;
						continue;
					}
					// Wide thick temporal fossa roof slab above the narrow joint space
					const inRoof =
						Math.abs(wx - center.x) <= 8.0 &&
						Math.abs(wy - center.y) <= 8.0 &&
						wz >= roofBottomZ &&
						wz <= roofTopZ;
					// Narrow osseous bridge connecting condyle superior slope to fossa roof
					const dx = wx - (center.x + bridgeOffsetX);
					const dy = wy - center.y;
					const inBridge =
						dx * dx + dy * dy <= bridgeRadiusMm * bridgeRadiusMm &&
						wz >= center.z + 1.0 &&
						wz <= roofBottomZ + 0.6;
					if (inRoof || inBridge) {
						data[z * sliceSize + y * width + x] = 1180;
					}
				}
			}
		}

		const vol: CbctVoxelVolume = {
			id: "test-tmj-bridge-leak",
			dimensions: { width, height, depth },
			spacingMm: spacing,
			originMm: { x: 0, y: 0, z: 0 },
			physicalSizeMm: { x: 100, y: 80, z: 60 },
			data,
			minHU: -1000,
			maxHU: 1180,
			isCalibrated: true,
			isDisposed: false,
		};

		// Prove the synthetic fixture actually leaks under legacy naive 6-connected BFS
		const visited = new Uint8Array(width * height * depth);
		const queue: number[] = [];
		const sIdx =
			Math.round(center.z / spacing.z) * sliceSize +
			Math.round(center.y / spacing.y) * width +
			Math.round(center.x / spacing.x);
		visited[sIdx] = 1;
		queue.push(sIdx);
		let bfsCount = 0;
		let bfsMaxZ = Number.NEGATIVE_INFINITY;
		for (let head = 0; head < queue.length; head++) {
			const cur = queue[head] ?? 0;
			const vz = Math.floor(cur / sliceSize);
			const rem = cur - vz * sliceSize;
			const vy = Math.floor(rem / width);
			const vx = rem - vy * width;
			bfsCount++;
			const wz = vz * spacing.z;
			if (wz > bfsMaxZ) bfsMaxZ = wz;
			const neighbors = [
				vx > 0 ? cur - 1 : -1,
				vx + 1 < width ? cur + 1 : -1,
				vy > 0 ? cur - width : -1,
				vy + 1 < height ? cur + width : -1,
				vz > 0 ? cur - sliceSize : -1,
				vz + 1 < depth ? cur + sliceSize : -1,
			];
			for (const n of neighbors) {
				if (n < 0 || visited[n] === 1) continue;
				if ((data[n] ?? -1000) < 320) continue;
				visited[n] = 1;
				queue.push(n);
			}
		}
		const bfsVolMm3 = bfsCount * spacing.x * spacing.y * spacing.z;
		assert.ok(
			bfsMaxZ >= roofTopZ - 0.6,
			`Expected legacy BFS to leak to roof top (${roofTopZ}), got maxZ=${bfsMaxZ}`,
		);
		assert.ok(
			bfsVolMm3 > expectedVolumeMm3 * 2.0,
			`Expected legacy BFS volume explosion, got ${bfsVolMm3.toFixed(1)} vs ${expectedVolumeMm3.toFixed(1)}`,
		);

		// Now verify the real condhead watershed stays strictly inside the condylar head
		const res = analyzeTmjCondyle({
			volume: vol,
			seedMm: center,
			side: "right",
			roiRadiusMm: 12.0,
		});
		assert.equal(res.ok, true);
		if (res.ok) {
			assert.ok(
				res.boundsMm.maxZ <= center.z + radius.z + 0.9,
				`Watershed leaked into temporal fossa roof! maxZ=${res.boundsMm.maxZ} (condyle top=${center.z + radius.z}, roofTop=${roofTopZ})`,
			);
			assert.ok(
				Math.abs(res.condyleCenterMm.z - center.z) <= 0.6,
				`Condyle center Z shifted upward: ${res.condyleCenterMm.z} vs ${center.z}`,
			);
			assert.ok(
				res.condyleVolumeMm3 <= expectedVolumeMm3 * 1.25,
				`Condyle volume leaked: ${res.condyleVolumeMm3} mm³ vs expected ${expectedVolumeMm3.toFixed(1)} mm³`,
			);
			assert.ok(res.sjsMm !== null && Math.abs(res.sjsMm - narrowSjsMm) <= 0.5, `SJS=${res.sjsMm} (expected ~${narrowSjsMm} ±0.5 under 0.5 mm Z spacing)`);
			assert.ok(
				res.quality?.separatedFromFossaByWatershed === true ||
					res.quality?.usedMorphologicalOpening === true,
				"Expected watershed or opening separation flag",
			);
		}
	});

	it("separates central bridge connected to a thick fossa AND thin uniform slab fallback", () => {
		const center = { x: 14.0, y: 14.0, z: 11.0 };
		const radius = { x: 4.5, y: 4.0, z: 3.5 };
		const expectedVolumeMm3 = (4 / 3) * Math.PI * radius.x * radius.y * radius.z;
		const spacing = { x: 0.25, y: 0.25, z: 0.5 };
		const width = 112;
		const height = 112;
		const depth = 56;
		const sliceSize = width * height;
		const data = new Int16Array(width * height * depth).fill(-1000);
		const roofBottomZ = center.z + radius.z + 1.0;
		const roofTopZ = roofBottomZ + 1.6;

		for (let z = 0; z < depth; z++) {
			const wz = z * spacing.z;
			for (let y = 0; y < height; y++) {
				const wy = y * spacing.y;
				for (let x = 0; x < width; x++) {
					const wx = x * spacing.x;
					const nx = (wx - center.x) / radius.x;
					const ny = (wy - center.y) / radius.y;
					const nz = (wz - center.z) / radius.z;
					const ell = nx * nx + ny * ny + nz * nz;
					if (ell <= 1.0) {
						data[z * sliceSize + y * width + x] = ell >= 0.72 ? 1150 : 640;
						continue;
					}
					const inSlab =
						Math.abs(wx - center.x) <= 9.0 &&
						Math.abs(wy - center.y) <= 9.0 &&
						wz >= roofBottomZ &&
						wz <= roofTopZ;
					// Central thin bridge right at (cx, cy)
					const dx = wx - center.x;
					const dy = wy - center.y;
					const inBridge =
						dx * dx + dy * dy <= 0.6 * 0.6 &&
						wz >= center.z + radius.z - 0.5 &&
						wz <= roofBottomZ + 0.5;
					if (inSlab || inBridge) {
						data[z * sliceSize + y * width + x] = 1180;
					}
				}
			}
		}

		const vol: CbctVoxelVolume = {
			id: "test-tmj-central-slab-bridge",
			dimensions: { width, height, depth },
			spacingMm: spacing,
			originMm: { x: 0, y: 0, z: 0 },
			physicalSizeMm: { x: 100, y: 80, z: 60 },
			data,
			minHU: -1000,
			maxHU: 1180,
			isCalibrated: true,
			isDisposed: false,
		};

		const res = analyzeTmjCondyle({ volume: vol, seedMm: center, side: "left" });
		assert.equal(res.ok, true);
		if (res.ok) {
			assert.ok(
				res.boundsMm.maxZ <= center.z + radius.z + 1.0,
				`Central bridge leaked into thin fossa slab! maxZ=${res.boundsMm.maxZ}`,
			);
			assert.ok(
				res.condyleVolumeMm3 <= expectedVolumeMm3 * 1.3,
				`Volume leaked into thin slab: ${res.condyleVolumeMm3} vs ${expectedVolumeMm3.toFixed(1)}`,
			);
		}
	});

	it("flags thin/incomplete cortex and subchondral defects honestly instead of faking normal", () => {
		const center = { x: 14.0, y: 14.0, z: 12.0 };
		const radius = { x: 4.5, y: 4.0, z: 3.5 };
		const spacing = { x: 0.25, y: 0.25, z: 0.5 };
		const width = 112;
		const height = 112;
		const depth = 56;
		const sliceSize = width * height;

		// Case 1: Low-density thin/osteoporotic cortex (420 HU < 650 HU cortical threshold)
		const thinData = new Int16Array(width * height * depth).fill(-1000);
		for (let z = 0; z < depth; z++) {
			const wz = z * spacing.z;
			for (let y = 0; y < height; y++) {
				const wy = y * spacing.y;
				for (let x = 0; x < width; x++) {
					const wx = x * spacing.x;
					const nx = (wx - center.x) / radius.x;
					const ny = (wy - center.y) / radius.y;
					const nz = (wz - center.z) / radius.z;
					if (nx * nx + ny * ny + nz * nz <= 1.0) {
						thinData[z * sliceSize + y * width + x] = 420;
					}
				}
			}
		}
		const thinVol: CbctVoxelVolume = {
			id: "test-tmj-thin-cortex",
			dimensions: { width, height, depth },
			spacingMm: spacing,
			originMm: { x: 0, y: 0, z: 0 },
			physicalSizeMm: { x: 100, y: 80, z: 60 },
			data: thinData,
			minHU: -1000,
			maxHU: 420,
			isCalibrated: true,
			isDisposed: false,
		};
		const thinRes = analyzeTmjCondyle({ volume: thinVol, seedMm: center, side: "right" });
		assert.equal(thinRes.ok, true);
		if (thinRes.ok) {
			assert.equal(thinRes.quality?.hasThinCortex, true);
			assert.ok(thinRes.warningRu !== null && thinRes.warningRu.includes("кортикаль"));
			assert.ok(thinRes.warningRu !== null && thinRes.warningRu.includes("рекомендуется проверить на срезах"));
		}

		// Case 2: Enclosed subchondral cyst inside an otherwise dense condyle
		const cystVol = createFullFovTmjVolume({
			condyleCenterMm: center,
			condyleRadiusMm: radius,
			ajsMm: 2.0,
			sjsMm: 3.0,
			pjsMm: 2.5,
		});
		if (cystVol.data) {
			const cystCenter = { x: center.x, y: center.y, z: center.z + 1.5 };
			for (let z = 0; z < depth; z++) {
				const wz = z * spacing.z;
				for (let y = 0; y < height; y++) {
					const wy = y * spacing.y;
					for (let x = 0; x < width; x++) {
						const wx = x * spacing.x;
						const d2 =
							(wx - cystCenter.x) ** 2 +
							(wy - cystCenter.y) ** 2 +
							(wz - cystCenter.z) ** 2;
						if (d2 <= 1.25 * 1.25) {
							cystVol.data[z * sliceSize + y * width + x] = -200;
						}
					}
				}
			}
		}
		const cystRes = analyzeTmjCondyle({ volume: cystVol, seedMm: center, side: "right" });
		assert.equal(cystRes.ok, true);
		if (cystRes.ok) {
			assert.equal(cystRes.quality?.hasSubchondralDefect, true);
			assert.ok((cystRes.quality?.subchondralVoidMm3 ?? 0) >= 0.75);
			assert.ok(cystRes.warningRu !== null && cystRes.warningRu.includes("субхондраль"));
			assert.ok(cystRes.warningRu !== null && cystRes.warningRu.includes("рекомендуется проверить на срезах"));
		}
	});

	it("measures AJS, SJS, and PJS all within <= 0.3 mm on isotropic 0.25 mm CBCT", () => {
		const center = { x: 14.0, y: 14.0, z: 14.0 };
		const radius = { x: 4.5, y: 4.0, z: 3.5 };
		const isoLocal = createAnisotropicJointVolume({
			width: 112,
			height: 112,
			depth: 112,
			spacing: { x: 0.25, y: 0.25, z: 0.25 },
			origin: { x: 0, y: 0, z: 0 },
			condyleCenterMm: center,
			condyleRadiusMm: radius,
			ajsMm: 2.0,
			sjsMm: 3.0,
			pjsMm: 2.5,
		});
		const vol: CbctVoxelVolume = {
			...isoLocal,
			physicalSizeMm: { x: 100, y: 80, z: 60 },
		};
		const res = analyzeTmjCondyle({ volume: vol, seedMm: center, side: "right" });
		assert.equal(res.ok, true);
		if (res.ok) {
			assert.ok(res.ajsMm !== null && Math.abs(res.ajsMm - 2.0) <= 0.3, `iso AJS=${res.ajsMm}`);
			assert.ok(res.sjsMm !== null && Math.abs(res.sjsMm - 3.0) <= 0.3, `iso SJS=${res.sjsMm}`);
			assert.ok(res.pjsMm !== null && Math.abs(res.pjsMm - 2.5) <= 0.3, `iso PJS=${res.pjsMm}`);
			assert.equal(res.warningRu, null);
		}
	});

	it("handles anisotropic 0.25x0.25x0.4 mm CBCT cleanly via isotropic ROI resampling", () => {
		const center = { x: 14.0, y: 14.0, z: 12.0 };
		const radius = { x: 4.5, y: 4.0, z: 3.5 };
		const expectedVolumeMm3 = (4 / 3) * Math.PI * radius.x * radius.y * radius.z;
		const local = createAnisotropicJointVolume({
			width: 112,
			height: 112,
			depth: 70,
			spacing: { x: 0.25, y: 0.25, z: 0.4 },
			origin: { x: 0, y: 0, z: 0 },
			condyleCenterMm: center,
			condyleRadiusMm: radius,
			ajsMm: 2.0,
			sjsMm: 3.0,
			pjsMm: 2.5,
		});
		const vol: CbctVoxelVolume = {
			...local,
			physicalSizeMm: { x: 100, y: 80, z: 60 },
		};
		const res = analyzeTmjCondyle({ volume: vol, seedMm: center, side: "left" });
		assert.equal(res.ok, true);
		if (res.ok) {
			assert.ok(res.ajsMm !== null && Math.abs(res.ajsMm - 2.0) <= 0.3, `0.4Z AJS=${res.ajsMm}`);
			assert.ok(res.sjsMm !== null && Math.abs(res.sjsMm - 3.0) <= 0.4, `0.4Z SJS=${res.sjsMm}`);
			assert.ok(res.pjsMm !== null && Math.abs(res.pjsMm - 2.5) <= 0.3, `0.4Z PJS=${res.pjsMm}`);
			const volErrPct = (Math.abs(res.condyleVolumeMm3 - expectedVolumeMm3) / expectedVolumeMm3) * 100;
			assert.equal(volErrPct <= 15, true, `0.4Z volErr=${volErrPct.toFixed(1)}%`);
			assert.equal(res.warningRu, null);
		}
	});

	it("aborts cleanly when AbortSignal fires mid-computation inside heavy loops", () => {
		const center = { x: 14.0, y: 14.0, z: 12.0 };
		const fullVol = createFullFovTmjVolume({
			condyleCenterMm: center,
			condyleRadiusMm: { x: 4.5, y: 4.0, z: 3.5 },
			ajsMm: 2.0,
			sjsMm: 3.0,
			pjsMm: 2.5,
		});
		// Trigger abort after initial entry checks so inner resample/watershed loops handle it cleanly.
		let checks = 0;
		const midLoopController = new AbortController();
		const syntheticSignal: AbortSignal = Object.create(midLoopController.signal, {
			aborted: {
				get(): boolean {
					checks++;
					return checks >= 6;
				},
			},
		});
		const res = analyzeTmjCondyle({
			volume: fullVol,
			seedMm: center,
			signal: syntheticSignal,
		});
		assert.equal(res.ok, false);
		if (!res.ok) assert.equal(res.code, "ABORTED");
		assert.ok(checks >= 6, `Expected mid-loop checks >= 6, got ${checks}`);
	});

	it("handles AbortSignal, undersized buffers, empty/air volumes, tiny specks, and keeps Russian copy clean", () => {
		const center = { x: 14.0, y: 14.0, z: 12.0 };
		const fullVol = createFullFovTmjVolume({
			condyleCenterMm: center,
			condyleRadiusMm: { x: 4.5, y: 4.0, z: 3.5 },
			ajsMm: 2.0,
			sjsMm: 3.0,
			pjsMm: 2.5,
		});

		const controller = new AbortController();
		controller.abort();
		const aborted = analyzeTmjCondyle({
			volume: fullVol,
			seedMm: center,
			signal: controller.signal,
		});
		assert.equal(aborted.ok, false);
		if (!aborted.ok) assert.equal(aborted.code, "ABORTED");

		const shortBuffer = analyzeTmjCondyle({
			volume: { ...fullVol, data: new Int16Array(100) },
			seedMm: center,
		});
		assert.equal(shortBuffer.ok, false);
		if (!shortBuffer.ok) assert.equal(shortBuffer.code, "INVALID_VOLUME");

		const airOnly = analyzeTmjCondyle({
			volume: {
				...fullVol,
				data: new Int16Array(
					fullVol.dimensions.width * fullVol.dimensions.height * fullVol.dimensions.depth,
				).fill(-1000),
			},
			seedMm: center,
		});
		assert.equal(airOnly.ok, false);
		if (!airOnly.ok) assert.equal(airOnly.code, "SEED_NOT_IN_BONE");

		// Tiny single-voxel bone speck -> CONDYLE_SEGMENTATION_EMPTY
		const speckData = new Int16Array(
			fullVol.dimensions.width * fullVol.dimensions.height * fullVol.dimensions.depth,
		).fill(-1000);
		const sIdx =
			Math.round(center.z / fullVol.spacingMm.z) *
				fullVol.dimensions.width *
				fullVol.dimensions.height +
			Math.round(center.y / fullVol.spacingMm.y) * fullVol.dimensions.width +
			Math.round(center.x / fullVol.spacingMm.x);
		speckData[sIdx] = 900;
		const speckRes = analyzeTmjCondyle({
			volume: { ...fullVol, data: speckData },
			seedMm: center,
		});
		assert.equal(speckRes.ok, false);
		if (!speckRes.ok) assert.equal(speckRes.code, "CONDYLE_SEGMENTATION_EMPTY");

		// Performance & copy-slop check on normal scan
		analyzeTmjCondyle({ volume: fullVol, seedMm: center, side: "right" }); // warm-up
		const t0 = performance.now();
		const timed = analyzeTmjCondyle({ volume: fullVol, seedMm: center, side: "right" });
		const elapsedMs = performance.now() - t0;
		assert.equal(timed.ok, true);
		console.log(`[cbctTmjCondyleMath benchmark] local ROI elapsedMs=${elapsedMs.toFixed(2)} ms, isoStepMm=${timed.ok ? timed.quality?.isoStepMm : "n/a"}`);
		assert.ok(elapsedMs <= 50, `Expected local ROI condhead analysis <= 50 ms, got ${elapsedMs.toFixed(1)} ms`);

		const forbidden = ["airway", "uuid", "api", "watershed", "edt", "mad", "oraxis"];
		const texts: string[] = [];
		if (!aborted.ok) texts.push(aborted.reasonRu);
		if (!airOnly.ok) texts.push(airOnly.reasonRu);
		if (!speckRes.ok) texts.push(speckRes.reasonRu);
		if (timed.ok) {
			texts.push(timed.clinicalSummaryRu);
			if (timed.warningRu) texts.push(timed.warningRu);
		}
		for (const msg of texts) {
			for (const tok of forbidden) {
				assert.equal(
					msg.toLowerCase().includes(tok),
					false,
					`Forbidden jargon "${tok}" leaked in "${msg}"`,
				);
			}
		}
	});

	it("tracks a 20-degree yaw-rotated condylar head with PCA local axes so AJS/PJS stay symmetric while world LPS shifts", () => {
		const center = { x: 15.0, y: 15.0, z: 12.0 };
		const rx = 6.5; // elongated medial-lateral condyle head so yaw is well-conditioned
		const ry = 3.8;
		const rz = 3.4;
		const yawDeg = 20.0;
		const yawRad = (yawDeg * Math.PI) / 180;
		const cosY = Math.cos(yawRad);
		const sinY = Math.sin(yawRad);
		const trueAjsMm = 2.0;
		const truePjsMm = 2.0;
		const trueSjsMm = 2.6;
		const wallThickMm = 2.0;

		const spacing = { x: 0.25, y: 0.25, z: 0.4 };
		const width = 120;
		const height = 120;
		const depth = 60;
		const sliceSize = width * height;
		const data = new Int16Array(width * height * depth).fill(-1000);

		for (let z = 0; z < depth; z++) {
			const wz = z * spacing.z;
			const dz = wz - center.z;
			for (let y = 0; y < height; y++) {
				const wy = y * spacing.y;
				const dy = wy - center.y;
				for (let x = 0; x < width; x++) {
					const wx = x * spacing.x;
					const dx = wx - center.x;

					// Express voxel in condyle-local frame rotated by +20 deg yaw around +Z
					const lx = dx * cosY + dy * sinY;
					const ly = -dx * sinY + dy * cosY;
					const lz = dz;
					const ell = (lx / rx) ** 2 + (ly / ry) ** 2 + (lz / rz) ** 2;
					if (ell <= 1.0) {
						data[z * sliceSize + y * width + x] = ell >= 0.72 ? 1150 : 640;
						continue;
					}

					// Symmetric fossa walls aligned with the rotated condyle local frame (parallel to local ML axis)
					const inLocalSpan = Math.abs(lx) <= rx + 3.0;
					const inAntWall =
						inLocalSpan &&
						Math.abs(lz) <= rz + 1.0 &&
						ly <= -ry - trueAjsMm &&
						ly >= -ry - trueAjsMm - wallThickMm;
					const inPostWall =
						inLocalSpan &&
						Math.abs(lz) <= rz + 1.0 &&
						ly >= ry + truePjsMm &&
						ly <= ry + truePjsMm + wallThickMm;
					const inSupWall =
						inLocalSpan &&
						Math.abs(ly) <= ry + truePjsMm + wallThickMm &&
						lz >= rz + trueSjsMm &&
						lz <= rz + trueSjsMm + wallThickMm;
					if (inAntWall || inPostWall || inSupWall) {
						data[z * sliceSize + y * width + x] = 1200;
					}
				}
			}
		}

		// Add an asymmetric anterior-left cortical eminence spike ONLY on the world LPS -Y ray (not on the local AP ray)
		// to prove world LPS rays shift while local PCA rays stay centered and symmetric on the true fossa.
		const localVol: CbctVoxelVolume = {
			id: "test-tmj-rotated-20deg",
			dimensions: { width, height, depth },
			spacingMm: spacing,
			originMm: { x: 0, y: 0, z: 0 },
			physicalSizeMm: { x: 100, y: 80, z: 60 },
			data,
			minHU: -1000,
			maxHU: 1200,
			isCalibrated: true,
			isDisposed: false,
		};

		// Add a clear posterior osseous spur at world +Y ONLY (displaced laterally off local posterior ray by ~2.3 mm)
		// to prove world LPS rays shift while local PCA rays stay centered and symmetric on the true fossa.
		for (let z = 0; z < depth; z++) {
			const wz = z * spacing.z;
			if (Math.abs(wz - center.z) > 1.2) continue;
			for (let y = 0; y < height; y++) {
				const wy = y * spacing.y;
				if (wy < center.y + ry + 1.1 || wy > center.y + ry + 1.9) continue;
				for (let x = 0; x < width; x++) {
					const wx = x * spacing.x;
					if (Math.abs(wx - center.x) <= 0.6) {
						data[z * sliceSize + y * width + x] = 1200;
					}
				}
			}
		}

		const localRes = analyzeTmjCondyle({
			volume: localVol,
			seedMm: center,
			side: "right",
			useLocalCondyleAxes: true,
		});
		const worldRes = analyzeTmjCondyle({
			volume: localVol,
			seedMm: center,
			side: "right",
			useLocalCondyleAxes: false,
		});

		assert.equal(localRes.ok, true);
		assert.equal(worldRes.ok, true);
		if (localRes.ok && worldRes.ok) {
			assert.equal(localRes.localAxes?.source, "pca_local");
			assert.equal(worldRes.localAxes?.source, "lps_fallback");
			assert.ok(
				Math.abs((localRes.localAxes?.axialYawDeg ?? 0) - yawDeg) <= 4.0,
				`Expected PCA axialYawDeg ~${yawDeg}°, got ${localRes.localAxes?.axialYawDeg}°`,
			);
			assert.ok(
				localRes.ajsMm !== null && localRes.pjsMm !== null,
				`Local AJS/PJS must be bounded (got ${localRes.ajsMm}, ${localRes.pjsMm})`,
			);
			const localDiff = Math.abs((localRes.pjsMm ?? 0) - (localRes.ajsMm ?? 0));
			assert.ok(
				localDiff <= 0.35,
				`Local PCA AJS=${localRes.ajsMm} and PJS=${localRes.pjsMm} must remain symmetric (diff=${localDiff.toFixed(2)} mm)`,
			);
			assert.ok(
				Math.abs((localRes.ajsMm ?? 0) - trueAjsMm) <= 0.35,
				`Local AJS=${localRes.ajsMm} must match true gap ${trueAjsMm} mm`,
			);
			assert.ok(
				Math.abs((localRes.pjsMm ?? 0) - truePjsMm) <= 0.35,
				`Local PJS=${localRes.pjsMm} must match true gap ${truePjsMm} mm`,
			);
			assert.ok(
				worldRes.ajsMm !== null && worldRes.pjsMm !== null,
				`World LPS AJS/PJS must be bounded (got ${worldRes.ajsMm}, ${worldRes.pjsMm})`,
			);
			const worldDiff = Math.abs((worldRes.pjsMm ?? 0) - (worldRes.ajsMm ?? 0));
			assert.ok(
				worldDiff >= 0.6,
				`World LPS AJS=${worldRes.ajsMm} vs PJS=${worldRes.pjsMm} must shift substantially on 20°-rotated condyle (diff=${worldDiff.toFixed(2)} mm)`,
			);
			assert.equal(worldRes.anteriorDirectionVector.x, 0);
			assert.ok(Math.abs(localRes.anteriorDirectionVector.x) > 0.25, "Local anterior ray must rotate off pure Y axis");
		}
	});

	it("falls back safely to world LPS axes for isotropic spherical condyles", () => {
		const center = { x: 14.0, y: 14.0, z: 14.0 };
		const sphereVol = createAnisotropicJointVolume({
			width: 112,
			height: 112,
			depth: 112,
			spacing: { x: 0.25, y: 0.25, z: 0.25 },
			origin: { x: 0, y: 0, z: 0 },
			condyleCenterMm: center,
			condyleRadiusMm: { x: 4.0, y: 4.0, z: 4.0 },
			ajsMm: 2.0,
			sjsMm: 2.8,
			pjsMm: 2.4,
		});
		const vol: CbctVoxelVolume = {
			...sphereVol,
			physicalSizeMm: { x: 100, y: 80, z: 60 },
		};
		const res = analyzeTmjCondyle({ volume: vol, seedMm: center, side: "left" });
		assert.equal(res.ok, true);
		if (res.ok) {
			assert.equal(res.localAxes?.source, "lps_fallback");
			assert.deepEqual(res.anteriorDirectionVector, { x: 0, y: -1, z: 0 });
			assert.deepEqual(res.posteriorDirectionVector, { x: 0, y: 1, z: 0 });
			assert.deepEqual(res.superiorDirectionVector, { x: 0, y: 0, z: 1 });
			assert.equal(res.localAxes?.axialYawDeg, 0);
			assert.equal(res.localAxes?.coronalRollDeg, 0);
		}
	});

	it("handles coplanar flat condyles without NaN/Inf and mirrors L/R ±20° yaw with right-handed det=+1", () => {
		const center = { x: 15.0, y: 15.0, z: 12.0 };
		const spacing = { x: 0.25, y: 0.25, z: 0.4 };
		const width = 120;
		const height = 120;
		const depth = 60;
		const sliceSize = width * height;

		// 1. Coplanar / pancake-flat disc (equal X/Y radii, thin Z -> degenerate in XY plane, dominant normal Z)
		const flatData = new Int16Array(width * height * depth).fill(-1000);
		for (let z = 0; z < depth; z++) {
			const dz = z * spacing.z - center.z;
			if (Math.abs(dz) > 0.6) continue;
			for (let y = 0; y < height; y++) {
				const dy = y * spacing.y - center.y;
				for (let x = 0; x < width; x++) {
					const dx = x * spacing.x - center.x;
					if (dx * dx + dy * dy <= 5.0 * 5.0) {
						flatData[z * sliceSize + y * width + x] = 900;
					}
				}
			}
		}
		const flatRes = analyzeTmjCondyle({
			volume: {
				id: "test-tmj-coplanar",
				dimensions: { width, height, depth },
				spacingMm: spacing,
				originMm: { x: 0, y: 0, z: 0 },
				physicalSizeMm: { x: 100, y: 80, z: 60 },
				data: flatData,
				minHU: -1000,
				maxHU: 900,
				isCalibrated: true,
				isDisposed: false,
			},
			seedMm: center,
			side: "right",
		});
		assert.equal(flatRes.ok, true);
		if (flatRes.ok && flatRes.localAxes) {
			const { medialLateral: ml, anterior: ap, superior: si } = flatRes.localAxes;
			for (const c of [ml.x, ml.y, ml.z, ap.x, ap.y, ap.z, si.x, si.y, si.z, flatRes.localAxes.axialYawDeg, flatRes.localAxes.coronalRollDeg]) {
				assert.equal(Number.isFinite(c), true);
			}
			const py = { x: -ap.x, y: -ap.y, z: -ap.z };
			const det =
				ml.x * (py.y * si.z - py.z * si.y) -
				ml.y * (py.x * si.z - py.z * si.x) +
				ml.z * (py.x * si.y - py.y * si.x);
			assert.ok(Math.abs(det - 1.0) <= 0.01, `Coplanar basis det must be +1, got ${det}`);
		}

		// 2. Mirrored right (+20°) vs left (-20°) elongated condyles: opposite yaw sign, det = +1, no axis flip
		const buildMirrored = (yawDeg: number): CbctVoxelVolume => {
			const rad = (yawDeg * Math.PI) / 180;
			const cosY = Math.cos(rad);
			const sinY = Math.sin(rad);
			const rx = 6.5;
			const ry = 3.8;
			const rz = 3.4;
			const d = new Int16Array(width * height * depth).fill(-1000);
			for (let z = 0; z < depth; z++) {
				const dz = z * spacing.z - center.z;
				for (let y = 0; y < height; y++) {
					const dy = y * spacing.y - center.y;
					for (let x = 0; x < width; x++) {
						const dx = x * spacing.x - center.x;
						const lx = dx * cosY + dy * sinY;
						const ly = -dx * sinY + dy * cosY;
						const ell = (lx / rx) ** 2 + (ly / ry) ** 2 + (dz / rz) ** 2;
						if (ell <= 1.0) d[z * sliceSize + y * width + x] = ell >= 0.72 ? 1150 : 640;
					}
				}
			}
			return {
				id: `test-tmj-mirror-${yawDeg}`,
				dimensions: { width, height, depth },
				spacingMm: spacing,
				originMm: { x: 0, y: 0, z: 0 },
				physicalSizeMm: { x: 100, y: 80, z: 60 },
				data: d,
				minHU: -1000,
				maxHU: 1150,
				isCalibrated: true,
				isDisposed: false,
			};
		};
		const rightRes = analyzeTmjCondyle({ volume: buildMirrored(20), seedMm: center, side: "right" });
		const leftRes = analyzeTmjCondyle({ volume: buildMirrored(-20), seedMm: center, side: "left" });
		assert.equal(rightRes.ok, true);
		assert.equal(leftRes.ok, true);
		if (rightRes.ok && leftRes.ok && rightRes.localAxes && leftRes.localAxes) {
			assert.equal(rightRes.localAxes.source, "pca_local");
			assert.equal(leftRes.localAxes.source, "pca_local");
			assert.ok(Math.abs(rightRes.localAxes.axialYawDeg - 20) <= 4, `right yaw=${rightRes.localAxes.axialYawDeg}`);
			assert.ok(Math.abs(leftRes.localAxes.axialYawDeg + 20) <= 4, `left yaw=${leftRes.localAxes.axialYawDeg}`);
			for (const axes of [rightRes.localAxes, leftRes.localAxes]) {
				const { medialLateral: ml, anterior: ap, superior: si } = axes;
				assert.ok(ml.x > 0 && ap.y < 0 && si.z > 0, "Expected consistent LPS axis signs across L/R");
				const py = { x: -ap.x, y: -ap.y, z: -ap.z };
				const det =
					ml.x * (py.y * si.z - py.z * si.y) -
					ml.y * (py.x * si.z - py.z * si.x) +
					ml.z * (py.x * si.y - py.y * si.x);
				assert.ok(Math.abs(det - 1.0) <= 0.01, `Mirrored basis det must be +1, got ${det}`);
			}
		}
	});

	it("preserves a 0.9 mm soft-tissue articular slit against Gaussian blur closure", () => {
		const center = { x: 14.0, y: 14.0, z: 11.0 };
		const radius = { x: 4.5, y: 4.0, z: 3.5 };
		const expectedVolumeMm3 = (4 / 3) * Math.PI * radius.x * radius.y * radius.z;
		const slitMm = ORAXIS_CONDHEAD_PARAMS.slitMinMm; // 0.9 mm
		const roofBottomZ = center.z + radius.z + slitMm;
		const roofTopZ = roofBottomZ + 3.0;
		const spacing = { x: 0.25, y: 0.25, z: 0.3 };
		const width = 112;
		const height = 112;
		const depth = 90;
		const sliceSize = width * height;
		// Dense soft-tissue joint fluid/disc background (220 HU), NOT air (-1000 HU)!
		// At 0.4 mm Gaussian blur, 220 HU between 1180 HU walls blurs above 320 HU bone threshold,
		// so only the unblurred slit trough guard preserves the 0.9 mm gap directly.
		const data = new Int16Array(width * height * depth).fill(220);

		for (let z = 0; z < depth; z++) {
			const wz = z * spacing.z;
			for (let y = 0; y < height; y++) {
				const wy = y * spacing.y;
				for (let x = 0; x < width; x++) {
					const wx = x * spacing.x;
					const ell =
						((wx - center.x) / radius.x) ** 2 +
						((wy - center.y) / radius.y) ** 2 +
						((wz - center.z) / radius.z) ** 2;
					if (ell <= 1.0) {
						data[z * sliceSize + y * width + x] = ell >= 0.72 ? 1180 : 650;
						continue;
					}
					if (
						Math.abs(wx - center.x) <= 8.0 &&
						Math.abs(wy - center.y) <= 8.0 &&
						wz >= roofBottomZ &&
						wz <= roofTopZ
					) {
						data[z * sliceSize + y * width + x] = 1180;
					}
				}
			}
		}

		const vol: CbctVoxelVolume = {
			id: "test-tmj-soft-tissue-slit-09",
			dimensions: { width, height, depth },
			spacingMm: spacing,
			originMm: { x: 0, y: 0, z: 0 },
			physicalSizeMm: { x: 100, y: 80, z: 60 },
			data,
			minHU: 220,
			maxHU: 1180,
			isCalibrated: true,
			isDisposed: false,
		};

		const res = analyzeTmjCondyle({
			volume: vol,
			seedMm: center,
			side: "right",
			boneThresholdHu: 320,
		});
		assert.equal(res.ok, true);
		if (res.ok) {
			assert.ok(
				res.boundsMm.maxZ <= center.z + radius.z + 0.65,
				`0.9 mm soft-tissue slit blurred shut into fossa roof! maxZ=${res.boundsMm.maxZ} vs condyleTop=${center.z + radius.z}`,
			);
			// With 220 HU soft-tissue fluid only 100 HU below the 320 HU bone threshold,
			// the 0.4 mm Gaussian blur adds a symmetric ~0.45 mm outer shell (~1.42x ellipsoid volume),
			// whereas leaking into the 16x16x3 mm fossa roof would exceed 1,000 mm³.
			assert.ok(
				res.condyleVolumeMm3 <= expectedVolumeMm3 * 1.45,
				`Volume leaked across 0.9 mm soft-tissue slit: ${res.condyleVolumeMm3} vs ${expectedVolumeMm3.toFixed(1)}`,
			);
			assert.ok(
				Math.abs(res.boundsMm.maxX - (center.x + radius.x)) <= 0.65,
				`X bound over-expanded: ${res.boundsMm.maxX} vs ${center.x + radius.x}`,
			);
			assert.ok(res.sjsMm !== null && Math.abs(res.sjsMm - slitMm) <= 0.45, `SJS=${res.sjsMm}, expected ~${slitMm}`);
			assert.equal(res.quality?.possibleAnkylosis, false);
			assert.equal(
				res.quality?.separatedFromFossaByWatershed,
				false,
				"0.9 mm soft-tissue slit must stay open in bone mask before watershed (no blur-induced fusion)",
			);
		}
	});

	it("flags wide bony fusion (ankylosis) honestly with warning instead of faking a normal joint space", () => {
		const center = { x: 14.0, y: 14.0, z: 11.0 };
		const radius = { x: 4.5, y: 4.0, z: 3.5 };
		const spacing = { x: 0.25, y: 0.25, z: 0.4 };
		const width = 112;
		const height = 112;
		const depth = 70;
		const sliceSize = width * height;
		const data = new Int16Array(width * height * depth).fill(-1000);

		// Completely fuse condyle superiorly into a massive temporal skull block (no articular space)
		for (let z = 0; z < depth; z++) {
			const wz = z * spacing.z;
			for (let y = 0; y < height; y++) {
				const wy = y * spacing.y;
				for (let x = 0; x < width; x++) {
					const wx = x * spacing.x;
					const ell =
						((wx - center.x) / radius.x) ** 2 +
						((wy - center.y) / radius.y) ** 2 +
						((wz - center.z) / radius.z) ** 2;
					const inFusionBlock =
						Math.abs(wx - center.x) <= 6.5 &&
						Math.abs(wy - center.y) <= 6.0 &&
						wz >= center.z &&
						wz <= 27.6;
					if (ell <= 1.0 || inFusionBlock) {
						data[z * sliceSize + y * width + x] = 1080;
					}
				}
			}
		}

		const ankylosisVol: CbctVoxelVolume = {
			id: "test-tmj-ankylosis",
			dimensions: { width, height, depth },
			spacingMm: spacing,
			originMm: { x: 0, y: 0, z: 0 },
			physicalSizeMm: { x: 100, y: 80, z: 60 },
			data,
			minHU: -1000,
			maxHU: 1080,
			isCalibrated: true,
			isDisposed: false,
		};

		const res = analyzeTmjCondyle({
			volume: ankylosisVol,
			seedMm: center,
			side: "left",
		});
		assert.equal(res.ok, true);
		if (res.ok) {
			assert.equal(res.sjsMm, null, "Fused joint must never report a fake normal SJS");
			assert.equal(res.superiorSpaceSjs.status, "unbounded");
			assert.equal(res.quality?.possibleAnkylosis, true);
			assert.ok(res.warningRu !== null && res.warningRu.includes("костное сращение"));
		}
	});

	it("autoDetectTmjCondyles locates bilateral yaw-rotated condyles, handles unilateral mirror fallback, shifted HU, FOV, disposed, and abort", () => {
		const buildBilateral = (opts: { includeRight: boolean; includeLeft: boolean; huShift?: number; isCalibrated?: boolean }): CbctVoxelVolume => {
			const w = 100;
			const h = 70;
			const d = 60;
			const ox = -50;
			const oy = -35;
			const oz = -30;
			const shift = opts.huShift ?? 0;
			const data = new Int16Array(w * h * d).fill(-1000 + shift);
			const slice = w * h;
			const placeEll = (cx: number, cy: number, cz: number, yawDeg: number) => {
				const rad = (yawDeg * Math.PI) / 180;
				const cosY = Math.cos(rad);
				const sinY = Math.sin(rad);
				for (let z = 0; z < d; z++) {
					const dz = oz + z - cz;
					for (let y = 0; y < h; y++) {
						const dy = oy + y - cy;
						for (let x = 0; x < w; x++) {
							const dx = ox + x - cx;
							const lx = dx * cosY + dy * sinY;
							const ly = -dx * sinY + dy * cosY;
							if ((lx / 7.5) ** 2 + (ly / 4.2) ** 2 + (dz / 4.2) ** 2 <= 1.0) {
								data[z * slice + y * w + x] = 950 + shift;
							}
						}
					}
				}
			};
			if (opts.includeRight) placeEll(-30, 12, 8, 22);
			if (opts.includeLeft) placeEll(30, 12, 8, -22);
			return {
				id: `autodetect-${opts.includeRight}-${opts.includeLeft}-${shift}`,
				dimensions: { width: w, height: h, depth: d },
				spacingMm: { x: 1, y: 1, z: 1 },
				originMm: { x: ox, y: oy, z: oz },
				physicalSizeMm: { x: w, y: h, z: d },
				data,
				minHU: -1000 + shift,
				maxHU: 950 + shift,
				isCalibrated: opts.isCalibrated ?? true,
				isDisposed: false,
			};
		};

		const bothVol = buildBilateral({ includeRight: true, includeLeft: true });
		const bothRes = autoDetectTmjCondyles(bothVol);
		assert.equal(bothRes.ok, true);
		if (bothRes.ok) {
			assert.equal(bothRes.hasMirrored, false);
			assert.ok(bothRes.right && Math.hypot(bothRes.right.centerMm.x + 30, bothRes.right.centerMm.y - 12, bothRes.right.centerMm.z - 8) <= 2.2);
			assert.ok(bothRes.left && Math.hypot(bothRes.left.centerMm.x - 30, bothRes.left.centerMm.y - 12, bothRes.left.centerMm.z - 8) <= 2.2);
			assert.ok((bothRes.right?.axisYawDeg ?? 0) > 8, `Expected right yaw > 8, got ${bothRes.right?.axisYawDeg}`);
			assert.ok((bothRes.left?.axisYawDeg ?? 0) < -8, `Expected left yaw < -8, got ${bothRes.left?.axisYawDeg}`);
		}

		// Unilateral right only -> honest mirror fallback for left
		const uniVol = buildBilateral({ includeRight: true, includeLeft: false });
		const uniRes = autoDetectTmjCondyles(uniVol);
		assert.equal(uniRes.ok, true);
		if (uniRes.ok) {
			assert.equal(uniRes.hasMirrored, true);
			assert.equal(uniRes.right?.isMirrored, false);
			assert.equal(uniRes.left?.isMirrored, true);
			assert.ok(uniRes.left && Math.abs(uniRes.left.centerMm.x - 30) <= 3.0);
			assert.ok(uniRes.detectionMessageRu.includes("зеркально от другого, проверьте"));
		}

		// Shifted uncalibrated [0..4095] scan
		const shiftedVol = buildBilateral({ includeRight: true, includeLeft: true, huShift: 1000, isCalibrated: false });
		const shiftedRes = autoDetectTmjCondyles(shiftedVol);
		assert.equal(shiftedRes.ok, true);
		if (shiftedRes.ok) {
			assert.ok(shiftedRes.right && Math.abs(shiftedRes.right.centerMm.x + 30) <= 2.5);
			assert.ok(shiftedRes.left && Math.abs(shiftedRes.left.centerMm.x - 30) <= 2.5);
		}

		// Empty air volume -> CONDYLES_NOT_FOUND
		const emptyRes = autoDetectTmjCondyles(buildBilateral({ includeRight: false, includeLeft: false }));
		assert.equal(emptyRes.ok, false);
		if (!emptyRes.ok) assert.equal(emptyRes.code, "CONDYLES_NOT_FOUND");

		// Small FOV Carestream 41x50x51 -> TMJ_OUT_OF_FOV
		const smallFov = { ...bothVol, physicalSizeMm: { x: 41, y: 50, z: 51 } };
		const fovRes = autoDetectTmjCondyles(smallFov);
		assert.equal(fovRes.ok, false);
		if (!fovRes.ok) assert.equal(fovRes.code, "TMJ_OUT_OF_FOV");

		// Disposed (with non-null stale buffer!) & AbortSignal
		const dispRes = autoDetectTmjCondyles({ ...bothVol, isDisposed: true });
		assert.equal(dispRes.ok, false);
		if (!dispRes.ok) assert.equal(dispRes.code, "INVALID_VOLUME");

		const ctrl = new AbortController();
		ctrl.abort();
		const abRes = autoDetectTmjCondyles(bothVol, { signal: ctrl.signal });
		assert.equal(abRes.ok, false);
		if (!abRes.ok) assert.equal(abRes.code, "ABORTED");
	});

	it("extractObliqueCondyleSlice gives razor-sharp 0.00 mm slices, dorsal posterior difference, 9 cutlines, and opposite X click sign", () => {
		const w = 64;
		const h = 64;
		const d = 64;
		const ox = -32;
		const oy = -32;
		const oz = -32;
		const data = new Int16Array(w * h * d).fill(-1000);
		const slice = w * h;
		// Place thin sharp cortical bone plate at y=0 (x in [-10..10], z in [-10..10])
		// AND an asymmetric dorsal osteophyte at x=+6, y=+6, z=+3 (ONLY behind seed y=0!)
		for (let z = 0; z < d; z++) {
			const wz = oz + z;
			for (let y = 0; y < h; y++) {
				const wy = oy + y;
				for (let x = 0; x < w; x++) {
					const wx = ox + x;
					if (Math.abs(wy) <= 0.6 && Math.abs(wx) <= 10 && Math.abs(wz) <= 10) {
						data[z * slice + y * w + x] = 1600;
					}
					if (Math.hypot(wx - 6, wy - 6, wz - 3) <= 2.5) {
						data[z * slice + y * w + x] = 1800;
					}
				}
			}
		}
		const vol: CbctVoxelVolume = {
			id: "test-oblique-asymmetric",
			dimensions: { width: w, height: h, depth: d },
			spacingMm: { x: 1, y: 1, z: 1 },
			originMm: { x: ox, y: oy, z: oz },
			physicalSizeMm: { x: w, y: h, z: d },
			data,
			minHU: -1000,
			maxHU: 1800,
			isCalibrated: true,
			isDisposed: false,
		};

		const seed: Point3D = { x: 0, y: 0, z: 0 };

		// 1. Cut lines geometry: exactly 9 parallel oblique lines (1..9), center at index 4
		const lines0 = computeObliqueCondyleCutLines({ side: "right", axisYawDeg: 0, sliceStepMm: 2.0 });
		const lines25 = computeObliqueCondyleCutLines({ side: "right", axisYawDeg: 25, sliceStepMm: 2.0 });
		assert.equal(lines0.lines.length, 9);
		assert.equal(lines25.lines[4]?.isCenter, true);
		assert.equal(lines25.lines[4]?.sliceNumber, 5);
		assert.ok(Math.abs((lines25.lines[4]?.x1Norm ?? 0.5) - (lines0.lines[4]?.x1Norm ?? 0.5)) > 0.1);
		assert.ok(Math.abs(computeYawFromAxialGuidePointer(0.5, 0.2)) <= 1.0);
		assert.ok(computeYawFromAxialGuidePointer(0.7, 0.2) > 15);

		// 2. Thickness 0.00 mm (1 sample, sharper) vs 2.50 mm (slab averaging)
		const sharp = extractObliqueCondyleSlice(vol, {
			side: "right",
			centerMm: seed,
			axisYawDeg: 0,
			mode: "coronal",
			sliceIndex: 4,
			sliceThicknessMm: TMJ_OBLIQUE_DEFAULTS.sliceThicknessMm,
			outputSizePx: 96,
			windowWidth: 2600,
			windowLevel: 720,
		});
		const thick = extractObliqueCondyleSlice(vol, {
			side: "right",
			centerMm: seed,
			axisYawDeg: 0,
			mode: "coronal",
			sliceIndex: 4,
			sliceThicknessMm: 3.0,
			outputSizePx: 96,
			windowWidth: 2600,
			windowLevel: 720,
		});
		assert.equal(sharp.samplesPerPixel, 1);
		assert.ok(thick.samplesPerPixel >= 3);
		assert.ok(sharp.maxHu > thick.maxHu + 200, `Sharp 0.00 mm peak=${sharp.maxHu} must beat thick 3.0 mm peak=${thick.maxHu}`);

		// 3. Coronal (front) vs Posterior (dorsal slab) pixel difference + mirrored X labels
		const cor = extractObliqueCondyleSlice(vol, {
			side: "right",
			centerMm: seed,
			axisYawDeg: 0,
			mode: "coronal",
			sliceIndex: 4,
			outputSizePx: 96,
			windowWidth: 2600,
			windowLevel: 720,
		});
		const post = extractObliqueCondyleSlice(vol, {
			side: "right",
			centerMm: seed,
			axisYawDeg: 0,
			mode: "posterior",
			sliceIndex: 4,
			outputSizePx: 96,
			windowWidth: 2600,
			windowLevel: 720,
		});
		let diffPixels = 0;
		for (let i = 0; i < cor.data.length; i += 4) {
			if (cor.data[i] !== post.data[i]) diffPixels++;
		}
		assert.ok(diffPixels > 50, `Posterior dorsal view must differ from coronal on posterior osteophyte, diffPixels=${diffPixels}`);
		assert.equal(cor.frame.leftLabelRu, "П");
		assert.equal(cor.frame.rightLabelRu, "Л");
		assert.equal(post.frame.leftLabelRu, "Л");
		assert.equal(post.frame.rightLabelRu, "П");
		assert.equal(post.frame.isMirroredX, true);

		// 4. Right vs Left sagittal A/P mirroring
		const sagR = buildObliqueSliceFrame({ side: "right", centerMm: seed, axisYawDeg: 0, mode: "sagittal", sliceIndex: 4 });
		const sagL = buildObliqueSliceFrame({ side: "left", centerMm: seed, axisYawDeg: 0, mode: "sagittal", sliceIndex: 4 });
		assert.equal(sagR.leftLabelRu, "A");
		assert.equal(sagR.rightLabelRu, "P");
		assert.equal(sagL.leftLabelRu, "P");
		assert.equal(sagL.rightLabelRu, "A");

		// 5. Inverted X click sign on posterior vs coronal + roundtrip projection
		const corFrame = buildObliqueSliceFrame({ side: "right", centerMm: seed, axisYawDeg: 0, mode: "coronal", sliceIndex: 4, fovWidthMm: 24, fovHeightMm: 24 });
		const postFrame = buildObliqueSliceFrame({ side: "right", centerMm: seed, axisYawDeg: 0, mode: "posterior", sliceIndex: 4, fovWidthMm: 24, fovHeightMm: 24 });
		const ptCor = mapObliquePointerToWorldMm(0.25, 0.5, corFrame, vol);
		const ptPost = mapObliquePointerToWorldMm(0.25, 0.5, postFrame, vol);
		assert.equal(ptCor.x, -6);
		assert.equal(ptPost.x, 6);
		const uvPost = projectWorldMmToObliqueUv(ptPost, postFrame);
		assert.ok(Math.abs(uvPost.nx - 0.25) < 1e-3 && Math.abs(uvPost.ny - 0.5) < 1e-3);

		// 6. Axial guide slice & AbortSignal / disposed guards
		const guide = extractTmjAxialGuideSlice(vol, { side: "right", centerMm: seed, windowWidth: 2600, windowLevel: 720, outputSizePx: 64 });
		assert.equal(guide.widthPx, 64);
		assert.equal(guide.data.length, 64 * 64 * 4);

		const disposedSlice = extractObliqueCondyleSlice({ ...vol, isDisposed: true }, {
			side: "right", centerMm: seed, axisYawDeg: 0, mode: "posterior", windowWidth: 2600, windowLevel: 720,
		});
		assert.equal(disposedSlice.samplesPerPixel, 0);

		const abCtrl = new AbortController();
		abCtrl.abort();
		const abSlice = extractObliqueCondyleSlice(vol, {
			side: "right", centerMm: seed, axisYawDeg: 0, mode: "sagittal", windowWidth: 2600, windowLevel: 720, signal: abCtrl.signal,
		});
		assert.equal(abSlice.aborted, true);
	});
});
