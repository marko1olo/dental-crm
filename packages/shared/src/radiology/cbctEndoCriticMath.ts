import { jacobiEigenSymmetric } from "./scanRegistration/eigenAndKabsch.js";
import type { Vec3 } from "./scanRegistration/types.js";

export interface EndoRootRoiInput {
	readonly data: Int16Array;
	readonly dims: {
		readonly width: number;
		readonly height: number;
		readonly depth: number;
	};
	readonly spacing: {
		readonly x: number;
		readonly y: number;
		readonly z: number;
	};
	readonly rootCenterMm: Vec3;
	readonly roiRadiusMm?: number | undefined;
	readonly rootLengthMm?: number | undefined;
	readonly furcationOffsetMm?: number | undefined;
	readonly hintDirection?: Vec3 | undefined;
}

export interface EndoAxialSliceSpec {
	readonly label: string;
	readonly offsetFromFurcationMm: number;
	readonly centerMm: Vec3;
	readonly axisU: Vec3;
	readonly axisV: Vec3;
	readonly normal: Vec3;
}

export interface EndoRootPcaFrame {
	readonly centroidMm: Vec3;
	readonly longAxisUnit: Vec3;
	readonly buccoLingualUnit: Vec3;
	readonly mesioDistalUnit: Vec3;
	readonly axialSlices: readonly EndoAxialSliceSpec[];
	readonly beamHardeningFlag: boolean;
	readonly metalVoxelRatio: number;
	readonly sampleCount: number;
}

function normalize3(v: Vec3): Vec3 {
	const len = Math.hypot(v[0], v[1], v[2]);
	if (!Number.isFinite(len) || len < 1e-9) return [0, 0, 1];
	return [v[0] / len, v[1] / len, v[2] / len];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
	return [
		a[1] * b[2] - a[2] * b[1],
		a[2] * b[0] - a[0] * b[2],
		a[0] * b[1] - a[1] * b[0],
	];
}

function dot3(a: Vec3, b: Vec3): number {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * Per-Root Sub-ROI PCA & Gram-Schmidt Orthonormal Frame (3.2–3.8 mm below furcation)
 * + Beam-Hardening Detector (>3200 HU ratio) for Endo-CBCT Collage Critic.
 */
export function computeEndoRootPcaFrame(
	input: EndoRootRoiInput,
): EndoRootPcaFrame {
	const { data, dims, spacing, rootCenterMm } = input;
	const roiRadiusMm = input.roiRadiusMm ?? 6.5;
	const rootLengthMm = input.rootLengthMm ?? 12.0;
	const furcationOffsetMm = input.furcationOffsetMm ?? 3.5;

	const cx = rootCenterMm[0] / Math.max(1e-4, spacing.x);
	const cy = rootCenterMm[1] / Math.max(1e-4, spacing.y);
	const cz = rootCenterMm[2] / Math.max(1e-4, spacing.z);
	const rx = Math.ceil(roiRadiusMm / Math.max(1e-4, spacing.x));
	const ry = Math.ceil(roiRadiusMm / Math.max(1e-4, spacing.y));
	const rz = Math.ceil((rootLengthMm * 0.7) / Math.max(1e-4, spacing.z));

	const xMin = Math.max(0, Math.floor(cx - rx));
	const xMax = Math.min(dims.width - 1, Math.ceil(cx + rx));
	const yMin = Math.max(0, Math.floor(cy - ry));
	const yMax = Math.min(dims.height - 1, Math.ceil(cy + ry));
	const zMin = Math.max(0, Math.floor(cz - rz));
	const zMax = Math.min(dims.depth - 1, Math.ceil(cz + rz));

	const pts: Vec3[] = [];
	let totalChecked = 0;
	let metalCount = 0;
	let sumX = 0;
	let sumY = 0;
	let sumZ = 0;

	const sliceStride = dims.width * dims.height;
	for (let z = zMin; z <= zMax; z++) {
		const mz = z * spacing.z;
		for (let y = yMin; y <= yMax; y++) {
			const my = y * spacing.y;
			const rowOffset = z * sliceStride + y * dims.width;
			for (let x = xMin; x <= xMax; x++) {
				const mx = x * spacing.x;
				const dx = mx - rootCenterMm[0];
				const dy = my - rootCenterMm[1];
				if (dx * dx + dy * dy > roiRadiusMm * roiRadiusMm) continue;

				const hu = data[rowOffset + x] ?? -1000;
				totalChecked++;
				if (hu > 3200) metalCount++;
				if (hu >= 900) {
					pts.push([mx, my, mz]);
					sumX += mx;
					sumY += my;
					sumZ += mz;
				}
			}
		}
	}

	const sampleCount = pts.length;
	const centroidMm: Vec3 =
		sampleCount > 0
			? [sumX / sampleCount, sumY / sampleCount, sumZ / sampleCount]
			: [...rootCenterMm];

	let longAxisUnit: Vec3 = normalize3(input.hintDirection ?? [0, 0, 1]);
	if (sampleCount >= 12) {
		let cxx = 0;
		let cxy = 0;
		let cxz = 0;
		let cyy = 0;
		let cyz = 0;
		let czz = 0;
		for (const p of pts) {
			const dx = p[0] - centroidMm[0];
			const dy = p[1] - centroidMm[1];
			const dz = p[2] - centroidMm[2];
			cxx += dx * dx;
			cxy += dx * dy;
			cxz += dx * dz;
			cyy += dy * dy;
			cyz += dy * dz;
			czz += dz * dz;
		}
		const inv = 1 / sampleCount;
		const { values, vectors } = jacobiEigenSymmetric(
			[
				[cxx * inv, cxy * inv, cxz * inv],
				[cxy * inv, cyy * inv, cyz * inv],
				[cxz * inv, cyz * inv, czz * inv],
			],
			3,
		);
		let bestCol = 0;
		let bestEig = -Infinity;
		for (let c = 0; c < 3; c++) {
			const val = values[c] ?? -Infinity;
			if (val > bestEig) {
				bestEig = val;
				bestCol = c;
			}
		}
		const eigAxis: Vec3 = normalize3([
			vectors[0]?.[bestCol] ?? 0,
			vectors[1]?.[bestCol] ?? 0,
			vectors[2]?.[bestCol] ?? 1,
		]);
		const refDir: Vec3 = input.hintDirection
			? normalize3(input.hintDirection)
			: [0, 0, 1];
		longAxisUnit =
			dot3(eigAxis, refDir) < 0
				? [-eigAxis[0], -eigAxis[1], -eigAxis[2]]
				: eigAxis;
	}

	const seedRef: Vec3 =
		Math.abs(longAxisUnit[1]) < 0.85 ? [0, 1, 0] : [1, 0, 0];
	const proj = dot3(seedRef, longAxisUnit);
	const buccoLingualUnit = normalize3([
		seedRef[0] - proj * longAxisUnit[0],
		seedRef[1] - proj * longAxisUnit[1],
		seedRef[2] - proj * longAxisUnit[2],
	]);
	const mesioDistalUnit = normalize3(cross3(longAxisUnit, buccoLingualUnit));

	const sliceCount = 6;
	const sliceStepMm = Math.max(
		1.0,
		(rootLengthMm - furcationOffsetMm + 1.0) / (sliceCount - 1),
	);
	const axialSlices: EndoAxialSliceSpec[] = [];
	for (let i = 0; i < sliceCount; i++) {
		const offset = furcationOffsetMm + i * sliceStepMm - rootLengthMm * 0.5;
		axialSlices.push({
			label: `E${i + 3}`,
			offsetFromFurcationMm: Number(
				(furcationOffsetMm + i * sliceStepMm).toFixed(2),
			),
			centerMm: [
				centroidMm[0] + longAxisUnit[0] * offset,
				centroidMm[1] + longAxisUnit[1] * offset,
				centroidMm[2] + longAxisUnit[2] * offset,
			],
			axisU: mesioDistalUnit,
			axisV: buccoLingualUnit,
			normal: longAxisUnit,
		});
	}

	const metalVoxelRatio = sampleCount > 0 ? metalCount / sampleCount : 0;
	return {
		centroidMm,
		longAxisUnit,
		buccoLingualUnit,
		mesioDistalUnit,
		axialSlices,
		beamHardeningFlag: metalVoxelRatio >= 0.015 || metalCount >= 16,
		metalVoxelRatio: Number(metalVoxelRatio.toFixed(4)),
		sampleCount,
	};
}
