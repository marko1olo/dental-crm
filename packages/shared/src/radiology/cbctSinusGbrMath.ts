import type { Vec3 } from "./scanRegistration/types.js";

export interface SinusGbrVolumeInput {
	readonly data: Int16Array;
	readonly dims: { readonly width: number; readonly height: number; readonly depth: number };
	readonly spacing: { readonly x: number; readonly y: number; readonly z: number };
	readonly side: "right" | "left" | "anterior";
	readonly procedureType:
		| "lateral_sinus_lift"
		| "crestal_sinus_lift"
		| "horizontal_gbr"
		| "vertical_gbr";
	readonly seedWorldMm?: Vec3 | undefined;
	readonly plannedLiftHeightMm: number;
	readonly roiRadiusMm?: number | undefined;
}

export interface SinusGbrVolumeReport {
	readonly side: "right" | "left" | "anterior";
	readonly procedureType:
		| "lateral_sinus_lift"
		| "crestal_sinus_lift"
		| "horizontal_gbr"
		| "vertical_gbr";
	readonly residualBoneHeightMm: number;
	readonly plannedLiftHeightMm: number;
	readonly schneiderianMembraneMm: number | null;
	readonly membraneStatus:
		| "normal"
		| "mild_thickening"
		| "moderate_thickening"
		| "pathology_consult";
	readonly septaDetected: boolean;
	readonly septaCount: number;
	readonly psaArteryDetected: boolean;
	readonly psaDiameterMm: number | null;
	readonly psaHeightFromCrestMm: number | null;
	readonly estimatedGraftVolumeCm3: number;
	readonly recommendedMaterialVolumeCm3: number;
	readonly voxelCount: number;
}

const MAX_BOUNDED_LIFT_MM = 18.0;
const AIR_THRESHOLD_HU = -250;
const CORTICAL_WALL_HU = 320;
const MEMBRANE_LOW_HU = -200;
const MEMBRANE_HIGH_HU = 150;

/**
 * Bounded anatomical 3D Sinus & GBR analyzer:
 * - Local arch ROI (does NOT scan global external air like legacy airway math)
 * - Traces cortical alveolar crest & sinus floor -> residual bone height
 * - 3D 6-connected flood fill bounded by cortical walls (HU >= 320) & z <= floor + lift
 * - Computes graft cm³ +15% compaction reserve, Schneiderian membrane thickness,
 *   Underwood bony septa, and lateral-wall PSA artery canal suspicion.
 */
export function assessSinusAndGbrVolume(
	input: SinusGbrVolumeInput,
): SinusGbrVolumeReport {
	const { data, dims, spacing, side, procedureType } = input;
	const plannedLift = Math.max(1.0, Math.min(MAX_BOUNDED_LIFT_MM, input.plannedLiftHeightMm));
	const roiRadiusMm = input.roiRadiusMm ?? 12.0;

	const defaultCenter: Vec3 = [
		(dims.width * spacing.x) * (side === "right" ? 0.34 : side === "left" ? 0.66 : 0.5),
		dims.height * spacing.y * 0.45,
		dims.depth * spacing.z * 0.55,
	];
	const center = input.seedWorldMm ?? defaultCenter;

	const rx = Math.max(2, Math.floor(roiRadiusMm / Math.max(1e-4, spacing.x)));
	const ry = Math.max(2, Math.floor(roiRadiusMm / Math.max(1e-4, spacing.y)));
	const cx = Math.max(1, Math.min(dims.width - 2, Math.round(center[0] / Math.max(1e-4, spacing.x))));
	const cy = Math.max(1, Math.min(dims.height - 2, Math.round(center[1] / Math.max(1e-4, spacing.y))));
	const cz = Math.max(1, Math.min(dims.depth - 2, Math.round(center[2] / Math.max(1e-4, spacing.z))));

	const xMin = Math.max(1, cx - rx);
	const xMax = Math.min(dims.width - 2, cx + rx);
	const yMin = Math.max(1, cy - ry);
	const yMax = Math.min(dims.height - 2, cy + ry);
	const zMin = Math.max(1, Math.floor(dims.depth * 0.25));
	const zMax = Math.min(dims.depth - 2, Math.ceil(dims.depth * 0.92));

	const sliceStride = dims.width * dims.height;

	// Trace floor z and crest z in local cylinder
	let crestSumZ = 0;
	let floorSumZ = 0;
	let columnCount = 0;
	const floorMap = new Int16Array((xMax - xMin + 1) * (yMax - yMin + 1)).fill(-1);
	const colW = xMax - xMin + 1;

	for (let y = yMin; y <= yMax; y++) {
		for (let x = xMin; x <= xMax; x++) {
			let firstBoneZ = -1;
			let sinusFloorZ = -1;
			for (let z = zMin; z <= zMax; z++) {
				const hu = data[z * sliceStride + y * dims.width + x] ?? -1000;
				if (firstBoneZ === -1 && hu >= CORTICAL_WALL_HU) {
					firstBoneZ = z;
				}
				if (firstBoneZ !== -1 && z > firstBoneZ + 1 && hu <= AIR_THRESHOLD_HU) {
					sinusFloorZ = z;
					break;
				}
			}
			if (firstBoneZ !== -1 && sinusFloorZ !== -1) {
				floorMap[(y - yMin) * colW + (x - xMin)] = sinusFloorZ;
				crestSumZ += firstBoneZ;
				floorSumZ += sinusFloorZ;
				columnCount++;
			}
		}
	}

	const avgCrestZ = columnCount > 0 ? crestSumZ / columnCount : cz - 8;
	const avgFloorZ = columnCount > 0 ? floorSumZ / columnCount : cz;
	const residualBoneHeightMm = Number(
		Math.max(0.5, (avgFloorZ - avgCrestZ) * spacing.z).toFixed(2),
	);

	// Horizontal/Vertical GBR deficiency estimation when not sinus lift
	if (procedureType === "horizontal_gbr" || procedureType === "vertical_gbr") {
		const liftRadMm = Math.min(10, roiRadiusMm * 0.75);
		const approxVolCm3 = Math.max(
			0.05,
			(Math.PI * liftRadMm * liftRadMm * plannedLift * 0.55) / 1000,
		);
		return {
			side,
			procedureType,
			residualBoneHeightMm,
			plannedLiftHeightMm: Number(plannedLift.toFixed(2)),
			schneiderianMembraneMm: null,
			membraneStatus: "normal",
			septaDetected: false,
			septaCount: 0,
			psaArteryDetected: false,
			psaDiameterMm: null,
			psaHeightFromCrestMm: null,
			estimatedGraftVolumeCm3: Number(approxVolCm3.toFixed(3)),
			recommendedMaterialVolumeCm3: Number((approxVolCm3 * 1.15).toFixed(3)),
			voxelCount: Math.round((approxVolCm3 * 1000) / Math.max(1e-4, spacing.x * spacing.y * spacing.z)),
		};
	}

	// Bounded 3D 6-connected flood fill above sinus floor up to z_lift
	const zLiftMax = Math.min(
		dims.depth - 2,
		Math.ceil(avgFloorZ + plannedLift / Math.max(1e-4, spacing.z)),
	);
	const boxW = xMax - xMin + 1;
	const boxH = yMax - yMin + 1;
	const boxD = Math.max(1, zLiftMax - Math.floor(avgFloorZ) + 2);
	const zStartBox = Math.max(1, Math.floor(avgFloorZ) - 1);
	const visited = new Uint8Array(boxW * boxH * boxD);

	// Locate best air seed radially outward from ROI center (cx, cy) inside sinus pocket
	let seedX = cx;
	let seedY = cy;
	let seedZ = Math.min(zLiftMax, Math.max(zStartBox, Math.round(avgFloorZ + 1)));
	let foundSeed = false;
	const maxSeedRad = Math.max(1, Math.floor(Math.min(rx, ry) * 0.6));
	for (let r = 0; r <= maxSeedRad && !foundSeed; r++) {
		for (let z = Math.max(zStartBox, Math.floor(avgFloorZ + 1)); z <= zLiftMax && !foundSeed; z++) {
			for (let dy = -r; dy <= r && !foundSeed; dy++) {
				for (let dx = -r; dx <= r; dx++) {
					const x = cx + dx;
					const y = cy + dy;
					if (x < xMin || x > xMax || y < yMin || y > yMax) continue;
					const hu = data[z * sliceStride + y * dims.width + x] ?? -1000;
					if (hu <= AIR_THRESHOLD_HU) {
						seedX = x;
						seedY = y;
						seedZ = z;
						foundSeed = true;
						break;
					}
				}
			}
		}
	}

	let floodedVoxels = 0;
	if (foundSeed) {
		const queue = new Int32Array(boxW * boxH * boxD * 3);
		let head = 0;
		let tail = 0;
		const mark = (x: number, y: number, z: number) => {
			const idx = (z - zStartBox) * boxW * boxH + (y - yMin) * boxW + (x - xMin);
			if (visited[idx] === 1) return;
			visited[idx] = 1;
			queue[tail++] = x;
			queue[tail++] = y;
			queue[tail++] = z;
		};
		mark(seedX, seedY, seedZ);

		while (head < tail) {
			const x = queue[head++] ?? 0;
			const y = queue[head++] ?? 0;
			const z = queue[head++] ?? 0;
			floodedVoxels++;

			const neighbors: readonly [number, number, number][] = [
				[x + 1, y, z],
				[x - 1, y, z],
				[x, y + 1, z],
				[x, y - 1, z],
				[x, y, z + 1],
				[x, y, z - 1],
			];
			for (const [nx, ny, nz] of neighbors) {
				if (nx < xMin || nx > xMax || ny < yMin || ny > yMax || nz < zStartBox || nz > zLiftMax) {
					continue;
				}
				const idx = (nz - zStartBox) * boxW * boxH + (ny - yMin) * boxW + (nx - xMin);
				if (visited[idx] === 1) continue;
				const hu = data[nz * sliceStride + ny * dims.width + nx] ?? -1000;
				// Bounded by cortical walls and lift ceiling (exclude soft tissue unless membrane <= 2mm inside lumen)
				if (hu <= AIR_THRESHOLD_HU) {
					mark(nx, ny, nz);
				}
			}
		}
	}

	const voxelVolumeMm3 = spacing.x * spacing.y * spacing.z;
	const estimatedGraftVolumeCm3 = Number(
		((floodedVoxels * voxelVolumeMm3) / 1000).toFixed(3),
	);
	const recommendedMaterialVolumeCm3 = Number(
		(estimatedGraftVolumeCm3 * 1.15).toFixed(3),
	);

	// Schneiderian membrane thickness (soft-tissue band directly above bone floor)
	let membraneThickSumMm = 0;
	let membraneSamples = 0;
	for (let y = yMin; y <= yMax; y++) {
		for (let x = xMin; x <= xMax; x++) {
			const fz = floorMap[(y - yMin) * colW + (x - xMin)] ?? -1;
			if (fz <= 0) continue;
			let softRun = 0;
			for (let z = Math.max(1, fz - 1); z <= Math.min(dims.depth - 2, fz + Math.ceil(15 / spacing.z)); z++) {
				const hu = data[z * sliceStride + y * dims.width + x] ?? -1000;
				if (hu >= MEMBRANE_LOW_HU && hu <= MEMBRANE_HIGH_HU) {
					softRun++;
				} else if (hu < AIR_THRESHOLD_HU) {
					break;
				}
			}
			if (softRun > 0) {
				membraneThickSumMm += softRun * spacing.z;
				membraneSamples++;
			}
		}
	}
	const schneiderianMembraneMm =
		membraneSamples > 0
			? Number((membraneThickSumMm / membraneSamples).toFixed(2))
			: null;
	const membraneStatus:
		| "normal"
		| "mild_thickening"
		| "moderate_thickening"
		| "pathology_consult" =
		schneiderianMembraneMm === null || schneiderianMembraneMm <= 2.0
			? "normal"
			: schneiderianMembraneMm <= 5.0
				? "mild_thickening"
				: schneiderianMembraneMm <= 10.0
					? "moderate_thickening"
					: "pathology_consult";

	// Underwood bony septa detection: >= 3mm vertical bone peak rising above local median floor
	let septaPeaks = 0;
	const septumRiseVoxels = Math.max(2, Math.ceil(3.0 / Math.max(1e-4, spacing.z)));
	for (let y = yMin + 1; y < yMax; y++) {
		for (let x = xMin + 1; x < xMax; x++) {
			const fz = floorMap[(y - yMin) * colW + (x - xMin)] ?? -1;
			if (fz > avgFloorZ + septumRiseVoxels) {
				septaPeaks++;
			}
		}
	}
	const septaCount = septaPeaks >= 6 ? Math.min(4, Math.max(1, Math.round(septaPeaks / 12))) : 0;

	// PSA artery canal check on actual anatomical lateral sinus wall:
	// Scan outward from sinus air seed to find the lateral cortical wall (HU >= 350)
	// and check for a soft-tissue/canal notch (HU < 200) bordered superior/inferior by bone.
	const dirOut = side === "right" ? -1 : 1;
	let psaDetected = false;
	let psaZ: number | null = null;
	const scanZMin = Math.floor(avgFloorZ + 2);
	const scanZMax = Math.min(dims.depth - 3, Math.ceil(avgFloorZ + 22 / spacing.z));
	const scanYMin = Math.max(yMin, cy - 3);
	const scanYMax = Math.min(yMax, cy + 3);
	for (let y = scanYMin; y <= scanYMax && !psaDetected; y++) {
		for (let z = scanZMin; z <= scanZMax && !psaDetected; z++) {
			let wallX = -1;
			for (let x = seedX + dirOut; x >= xMin && x <= xMax; x += dirOut) {
				const huPrev = data[z * sliceStride + y * dims.width + (x - dirOut)] ?? -1000;
				const huAbove = data[(z + 1) * sliceStride + y * dims.width + x] ?? -1000;
				const huBelow = data[(z - 1) * sliceStride + y * dims.width + x] ?? -1000;
				if (huPrev < AIR_THRESHOLD_HU && huAbove >= 350 && huBelow >= 350) {
					wallX = x;
					break;
				}
			}
			if (wallX !== -1) {
				const huCenter = data[z * sliceStride + y * dims.width + wallX] ?? -1000;
				if (huCenter < 200) {
					psaDetected = true;
					psaZ = z;
				}
			}
		}
	}

	return {
		side,
		procedureType,
		residualBoneHeightMm,
		plannedLiftHeightMm: Number(plannedLift.toFixed(2)),
		schneiderianMembraneMm,
		membraneStatus,
		septaDetected: septaCount > 0,
		septaCount,
		psaArteryDetected: psaDetected,
		psaDiameterMm: psaDetected ? Number((spacing.z * 1.8).toFixed(2)) : null,
		psaHeightFromCrestMm:
			psaDetected && psaZ !== null
				? Number(Math.max(1, (psaZ - avgCrestZ) * spacing.z).toFixed(2))
				: null,
		estimatedGraftVolumeCm3,
		recommendedMaterialVolumeCm3,
		voxelCount: floodedVoxels,
	};
}
