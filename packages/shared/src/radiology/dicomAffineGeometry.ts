export interface DicomAffineSliceInput {
	readonly sliceIndex: number;
	readonly seriesInstanceUid?: string | undefined;
	readonly imageOrientationPatient?: readonly number[] | undefined;
	readonly imagePositionPatient?: readonly number[] | undefined;
	readonly pixelSpacingMm?: readonly [number, number] | undefined;
	readonly sliceThicknessMm?: number | undefined;
	readonly gantryTiltDeg?: number | undefined;
	readonly rows?: number | undefined;
	readonly columns?: number | undefined;
	readonly isScout?: boolean | undefined;
}

export interface DicomAffineGeometryResult {
	readonly selectedSeriesUid: string | null;
	readonly filteredSliceIndices: readonly number[];
	readonly scoutExcludedCount: number;
	readonly rowDir: readonly [number, number, number];
	readonly colDir: readonly [number, number, number];
	readonly sliceNormalDir: readonly [number, number, number];
	readonly gantryTiltDeg: number;
	readonly isNonOrthogonalIop: boolean;
	readonly medianSliceSpacingMm: number;
	readonly maxSliceGapMm: number;
	readonly hasMissingSlices: boolean;
	readonly originWorldMm: readonly [number, number, number];
	/** 4x4 row-major matrix mapping voxel (i, j, k, 1) -> world patient LPS mm */
	readonly voxelToWorldMatrix4x4: readonly number[];
	/** 4x4 row-major inverse mapping world LPS mm -> continuous voxel (i, j, k, 1) */
	readonly worldToVoxelMatrix4x4: readonly number[];
	/** 4x4 row-major matrix mapping world LPS mm -> normalized [0..1]^3 UVW shader space */
	readonly worldToUvwMatrix4x4: readonly number[];
}

function normalize3(
	x: number,
	y: number,
	z: number,
): [number, number, number] {
	const len = Math.hypot(x, y, z);
	if (!Number.isFinite(len) || len < 1e-9) return [0, 0, 1];
	return [x / len, y / len, z / len];
}

function cross3(
	a: readonly [number, number, number],
	b: readonly [number, number, number],
): [number, number, number] {
	return [
		a[1] * b[2] - a[2] * b[1],
		a[2] * b[0] - a[0] * b[2],
		a[0] * b[1] - a[1] * b[0],
	];
}

function dot3(
	a: readonly [number, number, number],
	b: readonly [number, number, number],
): number {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function invert4x4RowMajor(m: readonly number[]): number[] {
	const a = m.slice(0, 16);
	const inv = new Array<number>(16).fill(0);
	inv[0] = (a[5] ?? 0) * (a[10] ?? 0) * (a[15] ?? 0) - (a[5] ?? 0) * (a[11] ?? 0) * (a[14] ?? 0) - (a[9] ?? 0) * (a[6] ?? 0) * (a[15] ?? 0) + (a[9] ?? 0) * (a[7] ?? 0) * (a[14] ?? 0) + (a[13] ?? 0) * (a[6] ?? 0) * (a[11] ?? 0) - (a[13] ?? 0) * (a[7] ?? 0) * (a[10] ?? 0);
	inv[4] = -(a[4] ?? 0) * (a[10] ?? 0) * (a[15] ?? 0) + (a[4] ?? 0) * (a[11] ?? 0) * (a[14] ?? 0) + (a[8] ?? 0) * (a[6] ?? 0) * (a[15] ?? 0) - (a[8] ?? 0) * (a[7] ?? 0) * (a[14] ?? 0) - (a[12] ?? 0) * (a[6] ?? 0) * (a[11] ?? 0) + (a[12] ?? 0) * (a[7] ?? 0) * (a[10] ?? 0);
	inv[8] = (a[4] ?? 0) * (a[9] ?? 0) * (a[15] ?? 0) - (a[4] ?? 0) * (a[11] ?? 0) * (a[13] ?? 0) - (a[8] ?? 0) * (a[5] ?? 0) * (a[15] ?? 0) + (a[8] ?? 0) * (a[7] ?? 0) * (a[13] ?? 0) + (a[12] ?? 0) * (a[5] ?? 0) * (a[11] ?? 0) - (a[12] ?? 0) * (a[7] ?? 0) * (a[9] ?? 0);
	inv[12] = -(a[4] ?? 0) * (a[9] ?? 0) * (a[14] ?? 0) + (a[4] ?? 0) * (a[10] ?? 0) * (a[13] ?? 0) + (a[8] ?? 0) * (a[5] ?? 0) * (a[14] ?? 0) - (a[8] ?? 0) * (a[6] ?? 0) * (a[13] ?? 0) - (a[12] ?? 0) * (a[5] ?? 0) * (a[10] ?? 0) + (a[12] ?? 0) * (a[6] ?? 0) * (a[9] ?? 0);

	inv[1] = -(a[1] ?? 0) * (a[10] ?? 0) * (a[15] ?? 0) + (a[1] ?? 0) * (a[11] ?? 0) * (a[14] ?? 0) + (a[9] ?? 0) * (a[2] ?? 0) * (a[15] ?? 0) - (a[9] ?? 0) * (a[3] ?? 0) * (a[14] ?? 0) - (a[13] ?? 0) * (a[2] ?? 0) * (a[11] ?? 0) + (a[13] ?? 0) * (a[3] ?? 0) * (a[10] ?? 0);
	inv[5] = (a[0] ?? 0) * (a[10] ?? 0) * (a[15] ?? 0) - (a[0] ?? 0) * (a[11] ?? 0) * (a[14] ?? 0) - (a[8] ?? 0) * (a[2] ?? 0) * (a[15] ?? 0) + (a[8] ?? 0) * (a[3] ?? 0) * (a[14] ?? 0) + (a[12] ?? 0) * (a[2] ?? 0) * (a[11] ?? 0) - (a[12] ?? 0) * (a[3] ?? 0) * (a[10] ?? 0);
	inv[9] = -(a[0] ?? 0) * (a[9] ?? 0) * (a[15] ?? 0) + (a[0] ?? 0) * (a[11] ?? 0) * (a[13] ?? 0) + (a[8] ?? 0) * (a[1] ?? 0) * (a[15] ?? 0) - (a[8] ?? 0) * (a[3] ?? 0) * (a[13] ?? 0) - (a[12] ?? 0) * (a[1] ?? 0) * (a[11] ?? 0) + (a[12] ?? 0) * (a[3] ?? 0) * (a[9] ?? 0);
	inv[13] = (a[0] ?? 0) * (a[9] ?? 0) * (a[14] ?? 0) - (a[0] ?? 0) * (a[10] ?? 0) * (a[13] ?? 0) - (a[8] ?? 0) * (a[1] ?? 0) * (a[14] ?? 0) + (a[8] ?? 0) * (a[2] ?? 0) * (a[13] ?? 0) + (a[12] ?? 0) * (a[1] ?? 0) * (a[10] ?? 0) - (a[12] ?? 0) * (a[2] ?? 0) * (a[9] ?? 0);

	inv[2] = (a[1] ?? 0) * (a[6] ?? 0) * (a[15] ?? 0) - (a[1] ?? 0) * (a[7] ?? 0) * (a[14] ?? 0) - (a[5] ?? 0) * (a[2] ?? 0) * (a[15] ?? 0) + (a[5] ?? 0) * (a[3] ?? 0) * (a[14] ?? 0) + (a[13] ?? 0) * (a[2] ?? 0) * (a[7] ?? 0) - (a[13] ?? 0) * (a[3] ?? 0) * (a[6] ?? 0);
	inv[6] = -(a[0] ?? 0) * (a[6] ?? 0) * (a[15] ?? 0) + (a[0] ?? 0) * (a[7] ?? 0) * (a[14] ?? 0) + (a[4] ?? 0) * (a[2] ?? 0) * (a[15] ?? 0) - (a[4] ?? 0) * (a[3] ?? 0) * (a[14] ?? 0) - (a[12] ?? 0) * (a[2] ?? 0) * (a[7] ?? 0) + (a[12] ?? 0) * (a[3] ?? 0) * (a[6] ?? 0);
	inv[10] = (a[0] ?? 0) * (a[5] ?? 0) * (a[15] ?? 0) - (a[0] ?? 0) * (a[7] ?? 0) * (a[13] ?? 0) - (a[4] ?? 0) * (a[1] ?? 0) * (a[15] ?? 0) + (a[4] ?? 0) * (a[3] ?? 0) * (a[13] ?? 0) + (a[12] ?? 0) * (a[1] ?? 0) * (a[7] ?? 0) - (a[12] ?? 0) * (a[3] ?? 0) * (a[5] ?? 0);
	inv[14] = -(a[0] ?? 0) * (a[5] ?? 0) * (a[14] ?? 0) + (a[0] ?? 0) * (a[6] ?? 0) * (a[13] ?? 0) + (a[4] ?? 0) * (a[1] ?? 0) * (a[14] ?? 0) - (a[4] ?? 0) * (a[2] ?? 0) * (a[13] ?? 0) - (a[12] ?? 0) * (a[1] ?? 0) * (a[6] ?? 0) + (a[12] ?? 0) * (a[2] ?? 0) * (a[5] ?? 0);

	inv[3] = -(a[1] ?? 0) * (a[6] ?? 0) * (a[11] ?? 0) + (a[1] ?? 0) * (a[7] ?? 0) * (a[10] ?? 0) + (a[5] ?? 0) * (a[2] ?? 0) * (a[11] ?? 0) - (a[5] ?? 0) * (a[3] ?? 0) * (a[10] ?? 0) - (a[9] ?? 0) * (a[2] ?? 0) * (a[7] ?? 0) + (a[9] ?? 0) * (a[3] ?? 0) * (a[6] ?? 0);
	inv[7] = (a[0] ?? 0) * (a[6] ?? 0) * (a[11] ?? 0) - (a[0] ?? 0) * (a[7] ?? 0) * (a[10] ?? 0) - (a[4] ?? 0) * (a[2] ?? 0) * (a[11] ?? 0) + (a[4] ?? 0) * (a[3] ?? 0) * (a[10] ?? 0) + (a[8] ?? 0) * (a[2] ?? 0) * (a[7] ?? 0) - (a[8] ?? 0) * (a[3] ?? 0) * (a[6] ?? 0);
	inv[11] = -(a[0] ?? 0) * (a[5] ?? 0) * (a[11] ?? 0) + (a[0] ?? 0) * (a[7] ?? 0) * (a[9] ?? 0) + (a[4] ?? 0) * (a[1] ?? 0) * (a[11] ?? 0) - (a[4] ?? 0) * (a[3] ?? 0) * (a[9] ?? 0) - (a[8] ?? 0) * (a[1] ?? 0) * (a[7] ?? 0) + (a[8] ?? 0) * (a[3] ?? 0) * (a[5] ?? 0);
	inv[15] = (a[0] ?? 0) * (a[5] ?? 0) * (a[10] ?? 0) - (a[0] ?? 0) * (a[6] ?? 0) * (a[9] ?? 0) - (a[4] ?? 0) * (a[1] ?? 0) * (a[10] ?? 0) + (a[4] ?? 0) * (a[2] ?? 0) * (a[9] ?? 0) + (a[8] ?? 0) * (a[1] ?? 0) * (a[6] ?? 0) - (a[8] ?? 0) * (a[2] ?? 0) * (a[5] ?? 0);

	const det =
		(a[0] ?? 0) * (inv[0] ?? 0) +
		(a[1] ?? 0) * (inv[4] ?? 0) +
		(a[2] ?? 0) * (inv[8] ?? 0) +
		(a[3] ?? 0) * (inv[12] ?? 0);
	if (!Number.isFinite(det) || Math.abs(det) < 1e-12) {
		return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
	}
	const invDet = 1 / det;
	return inv.map((v) => v * invDet);
}

/**
 * DICOM Part 3 PS 3.3 Affine Solver:
 * - Filters localizers/scouts & chooses dominant Series+IOP+Rows+Cols cluster.
 * - Supports non-orthogonal IOP (0020,0037) and GantryDetectorTilt (0018,1120).
 * - Uses median inter-slice step along normal & flags missing slices (>1.5x median).
 */
export function solveDicomAffineGeometry(
	slices: readonly DicomAffineSliceInput[],
	volumeDims?: { readonly width: number; readonly height: number; readonly depth: number },
): DicomAffineGeometryResult {
	const nonScout = slices.filter((s) => !s.isScout);
	const scoutExcludedCount = slices.length - nonScout.length;
	const pool = nonScout.length > 0 ? nonScout : slices;

	if (pool.length === 0) {
		const id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
		return {
			selectedSeriesUid: null,
			filteredSliceIndices: [],
			scoutExcludedCount,
			rowDir: [1, 0, 0],
			colDir: [0, 1, 0],
			sliceNormalDir: [0, 0, 1],
			gantryTiltDeg: 0,
			isNonOrthogonalIop: false,
			medianSliceSpacingMm: 1,
			maxSliceGapMm: 0,
			hasMissingSlices: false,
			originWorldMm: [0, 0, 0],
			voxelToWorldMatrix4x4: id,
			worldToVoxelMatrix4x4: id,
			worldToUvwMatrix4x4: id,
		};
	}

	// Group by SeriesUID + rounded IOP + Rows + Cols and pick dominant cluster
	const groups = new Map<string, DicomAffineSliceInput[]>();
	for (const s of pool) {
		const iopKey = (s.imageOrientationPatient ?? [1, 0, 0, 0, 1, 0])
			.slice(0, 6)
			.map((v) => v.toFixed(2))
			.join(",");
		const key = `${s.seriesInstanceUid ?? "default"}|${iopKey}|${s.rows ?? 0}x${s.columns ?? 0}`;
		const arr = groups.get(key) ?? [];
		arr.push(s);
		groups.set(key, arr);
	}

	let dominantGroup: readonly DicomAffineSliceInput[] = pool;
	for (const arr of groups.values()) {
		if (arr.length > dominantGroup.length || dominantGroup === pool) {
			dominantGroup = arr;
		}
	}

	const ref = dominantGroup[0] ?? pool[0];
	const rawIop = ref?.imageOrientationPatient;
	const rowDir: [number, number, number] =
		rawIop && rawIop.length >= 6
			? normalize3(rawIop[0] ?? 1, rawIop[1] ?? 0, rawIop[2] ?? 0)
			: [1, 0, 0];
	const colDir: [number, number, number] =
		rawIop && rawIop.length >= 6
			? normalize3(rawIop[3] ?? 0, rawIop[4] ?? 1, rawIop[5] ?? 0)
			: [0, 1, 0];
	const normalDir = normalize3(...cross3(rowDir, colDir));
	const gantryTiltDeg = ref?.gantryTiltDeg ?? 0;

	const isNonOrthogonalIop =
		Math.abs(rowDir[0] - 1) > 1e-3 ||
		Math.abs(rowDir[1]) > 1e-3 ||
		Math.abs(rowDir[2]) > 1e-3 ||
		Math.abs(colDir[0]) > 1e-3 ||
		Math.abs(colDir[1] - 1) > 1e-3 ||
		Math.abs(colDir[2]) > 1e-3 ||
		Math.abs(gantryTiltDeg) > 1e-2;

	// Sort along geometric normal
	const sorted = [...dominantGroup].sort((a, b) => {
		const pa = a.imagePositionPatient;
		const pb = b.imagePositionPatient;
		if (pa && pa.length >= 3 && pb && pb.length >= 3) {
			const da = dot3([pa[0] ?? 0, pa[1] ?? 0, pa[2] ?? 0], normalDir);
			const db = dot3([pb[0] ?? 0, pb[1] ?? 0, pb[2] ?? 0], normalDir);
			return da - db;
		}
		return a.sliceIndex - b.sliceIndex;
	});

	const spacings: number[] = [];
	for (let i = 1; i < sorted.length; i++) {
		const prev = sorted[i - 1]?.imagePositionPatient;
		const curr = sorted[i]?.imagePositionPatient;
		if (prev && prev.length >= 3 && curr && curr.length >= 3) {
			const dx = (curr[0] ?? 0) - (prev[0] ?? 0);
			const dy = (curr[1] ?? 0) - (prev[1] ?? 0);
			const dz = (curr[2] ?? 0) - (prev[2] ?? 0);
			const step = Math.abs(dot3([dx, dy, dz], normalDir));
			if (step > 1e-4) spacings.push(step);
		}
	}

	let medianSliceSpacingMm = ref?.sliceThicknessMm ?? 0.3;
	let maxSliceGapMm = 0;
	if (spacings.length > 0) {
		const sortedSp = [...spacings].sort((a, b) => a - b);
		const mid = Math.floor((sortedSp.length - 1) / 2);
		medianSliceSpacingMm = sortedSp[mid] ?? medianSliceSpacingMm;
		maxSliceGapMm = sortedSp[sortedSp.length - 1] ?? 0;
	}
	const hasMissingSlices =
		spacings.length > 1 && maxSliceGapMm > medianSliceSpacingMm * 1.5;

	const firstSlice = sorted[0];
	const lastSlice = sorted[sorted.length - 1];
	const originWorldMm: [number, number, number] =
		firstSlice?.imagePositionPatient && firstSlice.imagePositionPatient.length >= 3
			? [
					firstSlice.imagePositionPatient[0] ?? 0,
					firstSlice.imagePositionPatient[1] ?? 0,
					firstSlice.imagePositionPatient[2] ?? 0,
				]
			: [0, 0, 0];

	const psX = ref?.pixelSpacingMm?.[0] ?? 0.3;
	const psY = ref?.pixelSpacingMm?.[1] ?? 0.3;

	// Compute slice vector k from actual IPP span or normalDir + gantry tilt shear
	let vecK: [number, number, number] = [
		normalDir[0] * medianSliceSpacingMm,
		normalDir[1] * medianSliceSpacingMm,
		normalDir[2] * medianSliceSpacingMm,
	];
	if (
		sorted.length >= 2 &&
		firstSlice?.imagePositionPatient &&
		lastSlice?.imagePositionPatient &&
		firstSlice.imagePositionPatient.length >= 3 &&
		lastSlice.imagePositionPatient.length >= 3
	) {
		const span = sorted.length - 1;
		vecK = [
			((lastSlice.imagePositionPatient[0] ?? 0) - (firstSlice.imagePositionPatient[0] ?? 0)) / span,
			((lastSlice.imagePositionPatient[1] ?? 0) - (firstSlice.imagePositionPatient[1] ?? 0)) / span,
			((lastSlice.imagePositionPatient[2] ?? 0) - (firstSlice.imagePositionPatient[2] ?? 0)) / span,
		];
	} else if (Math.abs(gantryTiltDeg) > 1e-4) {
		const tiltRad = (gantryTiltDeg * Math.PI) / 180;
		const shear = Math.tan(tiltRad) * medianSliceSpacingMm;
		vecK = [
			vecK[0] - colDir[0] * shear,
			vecK[1] - colDir[1] * shear,
			vecK[2] - colDir[2] * shear,
		];
	}

	const mVoxToWorld = [
		rowDir[0] * psX, colDir[0] * psY, vecK[0], originWorldMm[0],
		rowDir[1] * psX, colDir[1] * psY, vecK[1], originWorldMm[1],
		rowDir[2] * psX, colDir[2] * psY, vecK[2], originWorldMm[2],
		0, 0, 0, 1,
	];
	const mWorldToVox = invert4x4RowMajor(mVoxToWorld);

	const w = Math.max(1, (volumeDims?.width ?? ref?.columns ?? 256) - 1);
	const h = Math.max(1, (volumeDims?.height ?? ref?.rows ?? 256) - 1);
	const d = Math.max(1, (volumeDims?.depth ?? sorted.length) - 1);
	const worldToUvwMatrix4x4 = [
		(mWorldToVox[0] ?? 0) / w, (mWorldToVox[1] ?? 0) / w, (mWorldToVox[2] ?? 0) / w, (mWorldToVox[3] ?? 0) / w,
		(mWorldToVox[4] ?? 0) / h, (mWorldToVox[5] ?? 0) / h, (mWorldToVox[6] ?? 0) / h, (mWorldToVox[7] ?? 0) / h,
		(mWorldToVox[8] ?? 0) / d, (mWorldToVox[9] ?? 0) / d, (mWorldToVox[10] ?? 0) / d, (mWorldToVox[11] ?? 0) / d,
		0, 0, 0, 1,
	];

	return {
		selectedSeriesUid: ref?.seriesInstanceUid ?? null,
		filteredSliceIndices: sorted.map((s) => s.sliceIndex),
		scoutExcludedCount,
		rowDir,
		colDir,
		sliceNormalDir: normalDir,
		gantryTiltDeg,
		isNonOrthogonalIop,
		medianSliceSpacingMm,
		maxSliceGapMm,
		hasMissingSlices,
		originWorldMm,
		voxelToWorldMatrix4x4: mVoxToWorld,
		worldToVoxelMatrix4x4: mWorldToVox,
		worldToUvwMatrix4x4,
	};
}
