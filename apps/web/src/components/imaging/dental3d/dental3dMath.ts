/**
 * apps/web/src/components/imaging/dental3d/dental3dMath.ts
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 3D DENTAL GEOMETRY, OCCLUSAL DISTANCE SHADERS & CAD MATRIX TRANSFORMATIONS
 * ═══════════════════════════════════════════════════════════════════════════
 * CAD Z-Up -> WebGL Y-Up coordinate transforms, 4x4 occlusion alignment,
 * vertex contact distance computation (<50um red, 50-150um green, 150-350um blue),
 * preparation undercut analysis, and zip archive extraction.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import * as THREE from "three";
import { unzipSync, type UnzipFileFilter } from "fflate";
import {
	CAD_Z_UP_TO_THREE_Y_UP_MATRIX,
	OCCLUSION_THRESHOLDS_MICRONS,
	detectAndNormalizeUnits,
} from "@dental/shared/geometry";
import type { DentalArchLayer, OcclusionContactStats } from "./dental3dTypes.js";

export { CAD_Z_UP_TO_THREE_Y_UP_MATRIX, OCCLUSION_THRESHOLDS_MICRONS, detectAndNormalizeUnits };

/**
 * Standard CAD to WebGL 4x4 rotation matrix.
 * Dental scanners (3Shape Trios, Medit, iTero, Carestream) output meshes in CAD
 * coordinate space where Z points incisally/superiorly (+Z up) and Y points anteriorly.
 * WebGL and Three.js camera uses +Y up, -Z into screen, +X right.
 * Rotating -90 deg around X brings +Z to +Y, and +Y to -Z.
 */
export const CAD_TO_WEBGL_ROTATION_X = -Math.PI / 2;

/**
 * Applies CAD Z-up to WebGL Y-up coordinate transformation using @dental/shared canonical matrix.
 */
export function orientCadMeshToWebGl(object: THREE.Object3D): void {
	const mat = new THREE.Matrix4().fromArray(CAD_Z_UP_TO_THREE_Y_UP_MATRIX);
	object.applyMatrix4(mat);
	object.updateMatrix();
}

/**
 * Standard identity 4x4 occlusion matrix (16 floats, column-major).
 */
export const DEFAULT_OCCLUSION_MATRIX_16: number[] = [
	1, 0, 0, 0,
	0, 1, 0, 0,
	0, 0, 1, 0,
	0, 0, 0, 1,
];

/**
 * Applies a 4x4 occlusion matrix to an Object3D / Mesh (lower jaw bite alignment).
 */
export function applyOcclusionTransform(
	target: THREE.Object3D,
	matrixArray: number[] | undefined,
): void {
	if (!matrixArray || matrixArray.length !== 16) return;
	const mat = new THREE.Matrix4();
	mat.fromArray(matrixArray);
	target.applyMatrix4(mat);
}

/**
 * Occlusal distance color coding thresholds in microns (um) & millimeters (mm).
 * - < 50 um (< 0.05 mm): Bright Red (Premature/Hard Contact)
 * - 50 - 150 um (0.05 - 0.15 mm): Green (Ideal Physiological Contact)
 * - 150 - 350 um (0.15 - 0.35 mm): Blue (Clearance / Restorative Gap)
 * - > 350 um (> 0.35 mm): Enamel Neutral
 */
export const OCCLUSION_THRESHOLDS_MM = {
	HARD_CONTACT_MAX: 0.05, // 50 um
	NORMAL_CONTACT_MAX: 0.15, // 150 um
	CLEARANCE_MAX: 0.35, // 350 um
} as const;

export const OCCLUSION_COLORS = {
	HARD: new THREE.Color(0xef4444), // Red
	NORMAL: new THREE.Color(0x22c55e), // Green
	CLEARANCE: new THREE.Color(0x3b82f6), // Blue
	NEUTRAL: new THREE.Color(0xf1f5f9), // Slate white
} as const;

/**
 * Calculates occlusal proximity and generates vertex colors for the heatmap.
 * Compares vertices between upper and lower dental meshes.
 */
export function generateOcclusionHeatmapColors(
	meshA: THREE.Mesh,
	meshB: THREE.Mesh,
): { colorsA: Float32Array; stats: OcclusionContactStats } {
	const geomA = meshA.geometry;
	const geomB = meshB.geometry;
	const posA = geomA.attributes.position;
	const posB = geomB.attributes.position;

	if (!posA || !posB) {
		return {
			colorsA: new Float32Array(0),
			stats: {
				hardContactCount: 0,
				optimalContactCount: 0,
				clearanceCount: 0,
				minDistanceUm: 0,
				averageContactUm: 0,
			},
		};
	}

	meshA.updateMatrixWorld(true);
	meshB.updateMatrixWorld(true);

	const vA = new THREE.Vector3();
	const vB = new THREE.Vector3();
	const vertexCountA = posA.count;
	const colors = new Float32Array(vertexCountA * 3);

	// Pre-sample bounding box for target mesh to speed up distance queries
	const boxB = new THREE.Box3().setFromObject(meshB);
	boxB.expandByScalar(OCCLUSION_THRESHOLDS_MM.CLEARANCE_MAX * 2);

	let hardCount = 0;
	let optimalCount = 0;
	let clearanceCount = 0;
	let minDistanceMm = Number.POSITIVE_INFINITY;
	let sumContactDistanceMm = 0;
	let measuredContacts = 0;

	// Build a spatial grid or sample vertices
	const countB = posB.count;
	const stepB = Math.max(1, Math.floor(countB / 2000)); // Sample up to 2000 reference points for performance
	const sampledPointsB: THREE.Vector3[] = [];
	for (let j = 0; j < countB; j += stepB) {
		const pt = new THREE.Vector3(posB.getX(j), posB.getY(j), posB.getZ(j));
		pt.applyMatrix4(meshB.matrixWorld);
		sampledPointsB.push(pt);
	}

	for (let i = 0; i < vertexCountA; i++) {
		vA.set(posA.getX(i), posA.getY(i), posA.getZ(i));
		vA.applyMatrix4(meshA.matrixWorld);

		// If outside bounding box of antagonist, treat as neutral
		if (!boxB.containsPoint(vA)) {
			colors[i * 3] = OCCLUSION_COLORS.NEUTRAL.r;
			colors[i * 3 + 1] = OCCLUSION_COLORS.NEUTRAL.g;
			colors[i * 3 + 2] = OCCLUSION_COLORS.NEUTRAL.b;
			continue;
		}

		// Find nearest antagonist vertex
		let closestDistSq = Number.POSITIVE_INFINITY;
		for (let s = 0; s < sampledPointsB.length; s++) {
			const p = sampledPointsB[s];
			if (!p) continue;
			const dx = vA.x - p.x;
			const dy = vA.y - p.y;
			const dz = vA.z - p.z;
			const distSq = dx * dx + dy * dy + dz * dz;
			if (distSq < closestDistSq) {
				closestDistSq = distSq;
			}
		}

		const distMm = Math.sqrt(closestDistSq);
		if (distMm < minDistanceMm) {
			minDistanceMm = distMm;
		}

		if (distMm < OCCLUSION_THRESHOLDS_MM.HARD_CONTACT_MAX) {
			hardCount++;
			sumContactDistanceMm += distMm;
			measuredContacts++;
			colors[i * 3] = OCCLUSION_COLORS.HARD.r;
			colors[i * 3 + 1] = OCCLUSION_COLORS.HARD.g;
			colors[i * 3 + 2] = OCCLUSION_COLORS.HARD.b;
		} else if (distMm < OCCLUSION_THRESHOLDS_MM.NORMAL_CONTACT_MAX) {
			optimalCount++;
			sumContactDistanceMm += distMm;
			measuredContacts++;
			colors[i * 3] = OCCLUSION_COLORS.NORMAL.r;
			colors[i * 3 + 1] = OCCLUSION_COLORS.NORMAL.g;
			colors[i * 3 + 2] = OCCLUSION_COLORS.NORMAL.b;
		} else if (distMm < OCCLUSION_THRESHOLDS_MM.CLEARANCE_MAX) {
			clearanceCount++;
			colors[i * 3] = OCCLUSION_COLORS.CLEARANCE.r;
			colors[i * 3 + 1] = OCCLUSION_COLORS.CLEARANCE.g;
			colors[i * 3 + 2] = OCCLUSION_COLORS.CLEARANCE.b;
		} else {
			colors[i * 3] = OCCLUSION_COLORS.NEUTRAL.r;
			colors[i * 3 + 1] = OCCLUSION_COLORS.NEUTRAL.g;
			colors[i * 3 + 2] = OCCLUSION_COLORS.NEUTRAL.b;
		}
	}

	const minUm = Number.isFinite(minDistanceMm) ? Math.round(minDistanceMm * 1000) : 0;
	const avgUm = measuredContacts > 0 ? Math.round((sumContactDistanceMm / measuredContacts) * 1000) : 0;

	return {
		colorsA: colors,
		stats: {
			hardContactCount: hardCount,
			optimalContactCount: optimalCount,
			clearanceCount: clearanceCount,
			minDistanceUm: minUm,
			averageContactUm: avgUm,
		},
	};
}

/**
 * Computes preparation undercut (поднутрение) highlighting on a tooth preparation.
 * For each vertex normal n and insertion path vector v:
 * if dot(n, v) < 0, an undercut exists that prevents seating a crown without path blockage.
 */
export function generateUndercutHighlightColors(
	geometry: THREE.BufferGeometry,
	insertionVector = new THREE.Vector3(0, 1, 0),
): Float32Array {
	geometry.computeVertexNormals();
	const normals = geometry.attributes.normal;
	const pos = geometry.attributes.position;
	if (!normals || !pos) return new Float32Array(0);

	const count = normals.count;
	const colors = new Float32Array(count * 3);
	const n = new THREE.Vector3();
	const v = insertionVector.clone().normalize();

	const UNDERCUT_COLOR = new THREE.Color(0xef4444); // Red/Orange warning
	const CLEAR_COLOR = new THREE.Color(0x10b981); // Emerald / Clear pass
	const MARGIN_COLOR = new THREE.Color(0xfacc15); // Yellow transition

	for (let i = 0; i < count; i++) {
		n.set(normals.getX(i), normals.getY(i), normals.getZ(i));
		const dot = n.dot(v);

		if (dot < -0.05) {
			// Undercut detected
			colors[i * 3] = UNDERCUT_COLOR.r;
			colors[i * 3 + 1] = UNDERCUT_COLOR.g;
			colors[i * 3 + 2] = UNDERCUT_COLOR.b;
		} else if (dot < 0.1) {
			// Near-parallel marginal wall
			colors[i * 3] = MARGIN_COLOR.r;
			colors[i * 3 + 1] = MARGIN_COLOR.g;
			colors[i * 3 + 2] = MARGIN_COLOR.b;
		} else {
			// Favorable clearance angle
			colors[i * 3] = CLEAR_COLOR.r;
			colors[i * 3 + 1] = CLEAR_COLOR.g;
			colors[i * 3 + 2] = CLEAR_COLOR.b;
		}
	}

	return colors;
}

/**
 * Жёсткие лимиты для защиты браузера (4 ГБ ОЗУ) от OOM и ZIP-бомб
 * при распаковке архивов интраоральных 3D-сканов (.stl / .ply / .obj).
 */
export const DENTAL_SCAN_ZIP_LIMITS = {
	MAX_COMPRESSED_BYTES: 128 * 1024 * 1024, // 128 МБ сжатый архив
	MAX_ENTRY_UNCOMPRESSED_BYTES: 150 * 1024 * 1024, // 150 МБ на 1 модель
	MAX_TOTAL_UNCOMPRESSED_BYTES: 256 * 1024 * 1024, // 256 МБ суммарно на архив
	MAX_FILES: 32,
	MAX_SCAN_FILES: 16,
	MAX_COMPRESSION_RATIO: 200,
} as const;

export interface DentalScanZipLimits {
	readonly maxCompressedBytes?: number | undefined;
	readonly maxEntryUncompressedBytes?: number | undefined;
	readonly maxTotalUncompressedBytes?: number | undefined;
	readonly maxFiles?: number | undefined;
	readonly maxScanFiles?: number | undefined;
	readonly maxCompressionRatio?: number | undefined;
}

function resolveZipLimits(overrides?: DentalScanZipLimits) {
	return {
		maxCompressedBytes: overrides?.maxCompressedBytes ?? DENTAL_SCAN_ZIP_LIMITS.MAX_COMPRESSED_BYTES,
		maxEntryUncompressedBytes:
			overrides?.maxEntryUncompressedBytes ?? DENTAL_SCAN_ZIP_LIMITS.MAX_ENTRY_UNCOMPRESSED_BYTES,
		maxTotalUncompressedBytes:
			overrides?.maxTotalUncompressedBytes ?? DENTAL_SCAN_ZIP_LIMITS.MAX_TOTAL_UNCOMPRESSED_BYTES,
		maxFiles: overrides?.maxFiles ?? DENTAL_SCAN_ZIP_LIMITS.MAX_FILES,
		maxScanFiles: overrides?.maxScanFiles ?? DENTAL_SCAN_ZIP_LIMITS.MAX_SCAN_FILES,
		maxCompressionRatio: overrides?.maxCompressionRatio ?? DENTAL_SCAN_ZIP_LIMITS.MAX_COMPRESSION_RATIO,
	};
}

function formatMb(bytes: number): string {
	return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} МБ`;
}

function isUnsafeZipEntryPath(rawPath: string): boolean {
	if (!rawPath || rawPath.includes("\0")) return true;
	const normalized = rawPath.replace(/\\/g, "/");
	if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) return true;
	const segments = normalized.split("/");
	return segments.some((seg) => seg === "..");
}

function detectScanMeshFormat(filename: string): "ply" | "stl" | "obj" | null {
	const lower = filename.toLowerCase();
	if (lower.endsWith("/") || lower.includes("__macosx") || lower.includes("/._") || lower.startsWith("._")) {
		return null;
	}
	if (lower.endsWith(".ply")) return "ply";
	if (lower.endsWith(".stl")) return "stl";
	if (lower.endsWith(".obj")) return "obj";
	return null;
}

function detectDentalArchLayer(filename: string): DentalArchLayer {
	const lower = filename.toLowerCase();
	if (
		lower.includes("lower") ||
		lower.includes("mandib") ||
		lower.includes("inf") ||
		lower.includes("bottom") ||
		lower.includes("нч")
	) {
		return "lower";
	}
	if (
		lower.includes("upper") ||
		lower.includes("maxil") ||
		lower.includes("sup") ||
		lower.includes("top") ||
		lower.includes("вч")
	) {
		return "upper";
	}
	if (
		lower.includes("bite") ||
		lower.includes("occl") ||
		lower.includes("прикус") ||
		lower.includes("regist")
	) {
		return "bite";
	}
	if (
		lower.includes("prep") ||
		lower.includes("stump") ||
		lower.includes("культ") ||
		lower.includes("die")
	) {
		return "prep";
	}
	if (
		lower.includes("scanbody") ||
		lower.includes("locator") ||
		lower.includes("implant") ||
		lower.includes("боди")
	) {
		return "scanbody";
	}
	return "upper";
}

function readUint16Le(bytes: Uint8Array, offset: number): number {
	return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function readUint32Le(bytes: Uint8Array, offset: number): number {
	return (
		((bytes[offset] ?? 0) |
			((bytes[offset + 1] ?? 0) << 8) |
			((bytes[offset + 2] ?? 0) << 16) |
			((bytes[offset + 3] ?? 0) << 24)) >>>
		0
	);
}

function readUint64LeSafe(bytes: Uint8Array, offset: number): number {
	const low = readUint32Le(bytes, offset);
	const high = readUint32Le(bytes, offset + 4);
	if (high > 0x1fffff) return Number.MAX_SAFE_INTEGER;
	return high * 0x100000000 + low;
}

/**
 * Проверяет Central Directory заголовков ZIP ДО запуска распаковки (защита от OOM/ZIP-бомбы).
 */
function inspectZipCentralDirectory(
	zipBytes: Uint8Array,
	limits: ReturnType<typeof resolveZipLimits>,
): void {
	const len = zipBytes.byteLength;
	if (len < 22) {
		throw new Error("Архив повреждён или не является ZIP-файлом. Загрузите файлы .stl, .ply или .obj по отдельности.");
	}

	const searchStart = Math.max(0, len - 65557);
	let eocdOffset = -1;
	for (let i = len - 22; i >= searchStart; i--) {
		if (
			zipBytes[i] === 0x50 &&
			zipBytes[i + 1] === 0x4b &&
			zipBytes[i + 2] === 0x05 &&
			zipBytes[i + 3] === 0x06
		) {
			eocdOffset = i;
			break;
		}
	}
	if (eocdOffset === -1) {
		throw new Error("Не удалось прочитать структуру ZIP-архива. Проверьте файл или загрузите 3D-модели без архива.");
	}

	const entryCount = readUint16Le(zipBytes, eocdOffset + 10);
	const cdSize = readUint32Le(zipBytes, eocdOffset + 12);
	const cdOffset = readUint32Le(zipBytes, eocdOffset + 16);

	if (entryCount === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
		throw new Error("Архив использует формат ZIP64 и слишком велик для открытия в браузере. Загрузите отдельные файлы .stl или .ply.");
	}
	if (entryCount > limits.maxFiles) {
		throw new Error(`В архиве слишком много файлов (${entryCount}). Загрузите архив с не более чем ${limits.maxFiles} файлами.`);
	}
	if (cdOffset + cdSize > len) {
		throw new Error("Заголовок ZIP-архива повреждён. Повторите выгрузку со сканера.");
	}

	const decoder = new TextDecoder("utf-8", { fatal: false });
	let cursor = cdOffset;
	let totalDeclaredUncompressed = 0;
	let scanFileCount = 0;

	for (let idx = 0; idx < entryCount; idx++) {
		if (cursor + 46 > len || readUint32Le(zipBytes, cursor) !== 0x02014b50) {
			throw new Error("Оглавление ZIP-архива повреждено. Загрузите модели .stl, .ply или .obj напрямую.");
		}
		const compressedSizeRaw = readUint32Le(zipBytes, cursor + 20);
		const uncompressedSizeRaw = readUint32Le(zipBytes, cursor + 24);
		const nameLen = readUint16Le(zipBytes, cursor + 28);
		const extraLen = readUint16Le(zipBytes, cursor + 30);
		const commentLen = readUint16Le(zipBytes, cursor + 32);
		const nextCursor = cursor + 46 + nameLen + extraLen + commentLen;
		if (nextCursor > len) {
			throw new Error("Запись в оглавлении ZIP-архива обрезана. Повторите выгрузку со сканера.");
		}

		const filename = decoder.decode(zipBytes.subarray(cursor + 46, cursor + 46 + nameLen));
		if (isUnsafeZipEntryPath(filename)) {
			throw new Error("Архив содержит небезопасные пути к файлам и отклонён.");
		}

		let compressedSize = compressedSizeRaw;
		let uncompressedSize = uncompressedSizeRaw;
		if (compressedSizeRaw === 0xffffffff || uncompressedSizeRaw === 0xffffffff) {
			let extraPos = cursor + 46 + nameLen;
			const extraEnd = extraPos + extraLen;
			while (extraPos + 4 <= extraEnd) {
				const headerId = readUint16Le(zipBytes, extraPos);
				const dataSize = readUint16Le(zipBytes, extraPos + 2);
				const dataStart = extraPos + 4;
				if (headerId === 0x0001 && dataStart + dataSize <= extraEnd) {
					let z64Pos = dataStart;
					if (uncompressedSizeRaw === 0xffffffff && z64Pos + 8 <= dataStart + dataSize) {
						uncompressedSize = readUint64LeSafe(zipBytes, z64Pos);
						z64Pos += 8;
					}
					if (compressedSizeRaw === 0xffffffff && z64Pos + 8 <= dataStart + dataSize) {
						compressedSize = readUint64LeSafe(zipBytes, z64Pos);
					}
					break;
				}
				extraPos = dataStart + dataSize;
			}
		}

		const format = detectScanMeshFormat(filename);
		if (format) {
			scanFileCount += 1;
			if (scanFileCount > limits.maxScanFiles) {
				throw new Error(`В архиве слишком много 3D-моделей (${scanFileCount}). Максимум за одну загрузку — ${limits.maxScanFiles}.`);
			}
			if (uncompressedSize > limits.maxEntryUncompressedBytes) {
				throw new Error(
					`Файл «${filename.split("/").pop() || filename}» слишком велик (${formatMb(uncompressedSize)}). Максимум на одну модель — ${formatMb(limits.maxEntryUncompressedBytes)}.`,
				);
			}
			if (
				uncompressedSize > 1024 * 1024 &&
				compressedSize > 0 &&
				uncompressedSize / compressedSize > limits.maxCompressionRatio
			) {
				throw new Error(
					`Архив отклонён: подозрительно высокая степень сжатия у файла «${filename.split("/").pop() || filename}». Загрузите модели .stl, .ply или .obj по отдельности.`,
				);
			}
			totalDeclaredUncompressed += uncompressedSize;
			if (totalDeclaredUncompressed > limits.maxTotalUncompressedBytes) {
				throw new Error(
					`Распакованный размер 3D-моделей превышает допустимый лимит ${formatMb(limits.maxTotalUncompressedBytes)}. Загружайте челюсти по отдельности.`,
				);
			}
		}

		cursor = nextCursor;
	}
}

/**
 * Extracts dental meshes from a dropped ZIP archive with ZIP-bomb & OOM guards
 * safe for 4 GB RAM workstations.
 * Auto-detects layer type by matching standard CAD naming conventions:
 * 3Shape, Medit, Carestream, iTero, Sirona export patterns.
 */
export function extractDentalScansFromZip(
	zipBuffer: ArrayBuffer,
	limitOverrides?: DentalScanZipLimits,
): Array<{ name: string; layer: DentalArchLayer; format: "ply" | "stl" | "obj"; buffer: ArrayBuffer }> {
	const limits = resolveZipLimits(limitOverrides);
	if (zipBuffer.byteLength > limits.maxCompressedBytes) {
		throw new Error(
			`Архив 3D-скана слишком велик (${formatMb(zipBuffer.byteLength)}). Максимум — ${formatMb(limits.maxCompressedBytes)}. Загрузите файлы .stl, .ply или .obj по отдельности.`,
		);
	}

	const zipBytes = new Uint8Array(zipBuffer);
	inspectZipCentralDirectory(zipBytes, limits);

	let filterRejectedReason: string | null = null;
	let acceptedUncompressedBytes = 0;
	let acceptedCount = 0;
	const filter: UnzipFileFilter = (file) => {
		const format = detectScanMeshFormat(file.name);
		if (!format) return false;
		if (isUnsafeZipEntryPath(file.name)) {
			filterRejectedReason = "Архив содержит небезопасные пути к файлам и отклонён.";
			return false;
		}
		const declaredSize = typeof file.originalSize === "number" ? file.originalSize : 0;
		const compressedSize = typeof file.size === "number" ? file.size : 0;
		if (declaredSize > limits.maxEntryUncompressedBytes) {
			filterRejectedReason = `Файл «${file.name.split("/").pop() || file.name}» превышает лимит ${formatMb(limits.maxEntryUncompressedBytes)}.`;
			return false;
		}
		if (
			declaredSize > 1024 * 1024 &&
			compressedSize > 0 &&
			declaredSize / compressedSize > limits.maxCompressionRatio
		) {
			filterRejectedReason = `Архив отклонён: подозрительно высокая степень сжатия у файла «${file.name.split("/").pop() || file.name}».`;
			return false;
		}
		acceptedCount += 1;
		if (acceptedCount > limits.maxScanFiles) {
			filterRejectedReason = `В архиве слишком много 3D-моделей. Максимум за одну загрузку — ${limits.maxScanFiles}.`;
			return false;
		}
		acceptedUncompressedBytes += declaredSize;
		if (acceptedUncompressedBytes > limits.maxTotalUncompressedBytes) {
			filterRejectedReason = `Распакованный размер 3D-моделей превышает лимит ${formatMb(limits.maxTotalUncompressedBytes)}.`;
			return false;
		}
		return true;
	};

	let unzipped: Record<string, Uint8Array> | null = null;
	const results: Array<{
		name: string;
		layer: DentalArchLayer;
		format: "ply" | "stl" | "obj";
		buffer: ArrayBuffer;
	}> = [];

	try {
		const extracted = unzipSync(zipBytes, { filter });
		unzipped = extracted;
		if (filterRejectedReason) {
			throw new Error(filterRejectedReason);
		}

		// Фактическая проверка суммарного размера после распаковки (если заголовок архива был подделан)
		let actualTotalBytes = 0;
		for (const [filename, fileBytes] of Object.entries(extracted)) {
			const format = detectScanMeshFormat(filename);
			if (!format || !(fileBytes instanceof Uint8Array)) continue;

			if (fileBytes.byteLength > limits.maxEntryUncompressedBytes) {
				throw new Error(
					`Распакованный файл «${filename.split("/").pop() || filename}» превышает лимит ${formatMb(limits.maxEntryUncompressedBytes)}.`,
				);
			}
			actualTotalBytes += fileBytes.byteLength;
			if (actualTotalBytes > limits.maxTotalUncompressedBytes) {
				throw new Error(
					`Распакованный размер 3D-моделей превышает допустимый лимит ${formatMb(limits.maxTotalUncompressedBytes)}. Загружайте челюсти по отдельности.`,
				);
			}

			const copyBuffer = new ArrayBuffer(fileBytes.byteLength);
			new Uint8Array(copyBuffer).set(fileBytes);
			results.push({
				name: filename.split("/").pop() || filename,
				layer: detectDentalArchLayer(filename),
				format,
				buffer: copyBuffer,
			});
			delete extracted[filename];
		}

		return results;
	} catch (err: unknown) {
		results.length = 0;
		if (filterRejectedReason) {
			throw new Error(filterRejectedReason);
		}
		if (err instanceof Error) {
			if (
				err.message.includes("лимит") ||
				err.message.includes("слишком велик") ||
				err.message.includes("небезопасные") ||
				err.message.includes("сжатия") ||
				err.message.includes("повреждён") ||
				err.message.includes("ZIP")
			) {
				throw err;
			}
			throw new Error(`Не удалось распаковать ZIP-архив 3D-скана: ${err.message}`);
		}
		throw new Error("Не удалось распаковать ZIP-архив 3D-скана. Проверьте целостность файла.");
	} finally {
		if (unzipped) {
			for (const key of Object.keys(unzipped)) {
				delete unzipped[key];
			}
			unzipped = null;
		}
	}
}
