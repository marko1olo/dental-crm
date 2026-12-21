import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import {
	analyzeTmjCondyle,
	computeTmjBilateralAsymmetry,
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
	it("measures AJS=2.0, SJS=3.0, PJS=2.5 mm within <= 0.5 mm under anisotropic spacing (0.25, 0.25, 0.5)", () => {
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
			assert.ok(res.ajsMm !== null && Math.abs(res.ajsMm - 2.0) <= 0.5, `AJS=${res.ajsMm} (expected ~2.0)`);
			assert.ok(res.sjsMm !== null && Math.abs(res.sjsMm - 3.0) <= 0.5, `SJS=${res.sjsMm} (expected ~3.0)`);
			assert.ok(res.pjsMm !== null && Math.abs(res.pjsMm - 2.5) <= 0.5, `PJS=${res.pjsMm} (expected ~2.5)`);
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
});
