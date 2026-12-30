/**
 * tools3dActions/boneExportAndScanActions.ts — Layer 2 adapters for binary STL bone export,
 * PII-free NIfTI-1 export, head midline alignment check, scan mesh import, and auto contrast preset.
 */

import type { CbctVoxelVolume } from "../../cbctMprMath";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { encodeMeshToBinaryStl, extractBoneSurfaceMesh } from "../cbctBoneMeshStl";
import { Nifti1IoError, serializeVolumeToNifti1 } from "../cbctNiftiIo";
import { alignCbctHeadMidline } from "../cbctHeadMidlineAlign";
import { alignScanMeshToCt, parseScanMeshBuffer } from "../cbctScanMeshLoader";
import { computeAutoCameraWindowLevel } from "../cbctHistogramLevels";
import { appendCbct3DDiagnosticAction } from "./diagnosticsAndPerf";
import {
	formatBytesRu,
	formatDegRu,
	formatMmRu,
	isValidVolumeData,
	sanitizeExportStem,
} from "./tools3dGeometryAndFormat";

export interface BoneStlExportSuccess {
	readonly ok: true;
	readonly buffer: ArrayBuffer;
	readonly filename: string;
	readonly triangleCount: number;
	readonly byteLength: number;
	readonly sizeLabelRu: string;
	readonly durationMs: number;
	readonly headerAscii: string;
	readonly summaryRu: string;
}

export type BoneStlExportResult =
	| BoneStlExportSuccess
	| { readonly ok: false; readonly code: string; readonly messageRu: string };

export function runBoneStlExport(
	volume: CbctVoxelVolume | null | undefined,
	studyId?: string | null | undefined,
): BoneStlExportResult {
	if (!isValidVolumeData(volume)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Сначала загрузите снимок КТ, чтобы подготовить 3D-модель для печати.",
		};
	}

	const meshRes = extractBoneSurfaceMesh(volume);
	if (!meshRes.ok) {
		return {
			ok: false,
			code: meshRes.code,
			messageRu:
				meshRes.code === "NO_SURFACE_VOXELS"
					? "Не удалось выделить костную поверхность на этом снимке. Проверьте яркость или выберите другое исследование."
					: meshRes.messageRu,
		};
	}

	const stlRes = encodeMeshToBinaryStl(meshRes.mesh, "DENTE CRM 3D Bone Model");
	if (!stlRes.ok) {
		return { ok: false, code: stlRes.code, messageRu: stlRes.messageRu };
	}

	const sizeLabelRu = formatBytesRu(stlRes.byteLength);
	const stem = sanitizeExportStem(studyId, "cbct");
	appendCbct3DDiagnosticAction(
		`stl_export ok tris=${stlRes.triangleCount} bytes=${stlRes.byteLength} ms=${Math.round(meshRes.durationMs)}`,
	);
	return {
		ok: true,
		buffer: stlRes.buffer,
		filename: `dente_3d_bone_${stem}.stl`,
		triangleCount: stlRes.triangleCount,
		byteLength: stlRes.byteLength,
		sizeLabelRu,
		durationMs: meshRes.durationMs,
		headerAscii: stlRes.headerAscii,
		summaryRu: `Модель готова: ${stlRes.triangleCount.toLocaleString("ru-RU")} треуг. · ${sizeLabelRu}`,
	};
}

export interface NiftiExportSuccess {
	readonly ok: true;
	readonly buffer: ArrayBuffer;
	readonly filename: string;
	readonly byteLength: number;
	readonly sizeLabelRu: string;
	readonly summaryRu: string;
}

export type NiftiExportResult =
	| NiftiExportSuccess
	| { readonly ok: false; readonly code: string; readonly messageRu: string };

export function runNiftiVolumeExport(
	volume: CbctVoxelVolume | null | undefined,
	studyId?: string | null | undefined,
): NiftiExportResult {
	if (!isValidVolumeData(volume)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Сначала загрузите снимок КТ, чтобы выгрузить 3D-объём.",
		};
	}

	try {
		const buffer = serializeVolumeToNifti1(volume);
		const sizeLabelRu = formatBytesRu(buffer.byteLength);
		const stem = sanitizeExportStem(studyId, "cbct");
		appendCbct3DDiagnosticAction(`nifti_export ok bytes=${buffer.byteLength}`);
		return {
			ok: true,
			buffer,
			filename: `dente_volume_${stem}.nii`,
			byteLength: buffer.byteLength,
			sizeLabelRu,
			summaryRu: `Обезличенный 3D-объём готов: ${sizeLabelRu}`,
		};
	} catch (err: unknown) {
		if (err instanceof Nifti1IoError) {
			clientLogger.warn("[cbctTools3DActions] NIfTI export failed", { code: err.code, message: err.message });
			return {
				ok: false,
				code: err.code,
				messageRu: "Не удалось выгрузить 3D-объём. Проверьте, что исследование полностью загружено.",
			};
		}
		clientLogger.warn("[cbctTools3DActions] Unexpected volume export error", err);
		return {
			ok: false,
			code: "EXPORT_ERROR",
			messageRu: "Не удалось подготовить файл 3D-объёма. Попробуйте ещё раз.",
		};
	}
}

export interface HeadMidlineCheckSuccess {
	readonly ok: true;
	readonly yawDeg: number;
	readonly rollDeg: number;
	readonly isLevel: boolean;
	readonly titleRu: string;
	readonly detailRu: string;
}

export type HeadMidlineCheckResult =
	| HeadMidlineCheckSuccess
	| { readonly ok: false; readonly code: string; readonly messageRu: string };

export function runHeadMidlineCheck(
	volume: CbctVoxelVolume | null | undefined,
): HeadMidlineCheckResult {
	if (!isValidVolumeData(volume)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Сначала загрузите снимок КТ, чтобы проверить положение головы.",
		};
	}

	const res = alignCbctHeadMidline({ volume });
	if (!res.ok) {
		return {
			ok: false,
			code: res.code,
			messageRu:
				res.code === "INSUFFICIENT_BONE_FOR_MIDLINE"
					? "Мало кости на КТ, чтобы найти среднюю линию."
					: "Не удалось проверить положение головы. Проверьте загрузку снимка.",
		};
	}

	const isLevel = Math.abs(res.yawDeg) < 2 && Math.abs(res.rollDeg) < 2;
	return {
		ok: true,
		yawDeg: res.yawDeg,
		rollDeg: res.rollDeg,
		isLevel,
		titleRu: isLevel
			? "Положение головы ровное"
			: `Наклон: поворот ${formatDegRu(res.yawDeg)}, крен ${formatDegRu(res.rollDeg)}`,
		detailRu: isLevel
			? `Отклонения в норме: поворот ${formatDegRu(res.yawDeg)}, крен ${formatDegRu(res.rollDeg)}.`
			: "Учитывайте угол съёмки при оценке симметрии дуги и суставов.",
	};
}

export interface ScanMeshImportSuccess {
	readonly ok: true;
	readonly triangleCount: number;
	readonly formatLabelRu: string;
	readonly alignmentRmseMm: number | null;
	readonly alignedWithCt: boolean;
	readonly titleRu: string;
	readonly detailRu: string;
}

export type ScanMeshImportResult =
	| ScanMeshImportSuccess
	| { readonly ok: false; readonly code: string; readonly messageRu: string };

export function runScanMeshImport(
	buffer: ArrayBuffer,
	volume: CbctVoxelVolume | null | undefined,
): ScanMeshImportResult {
	const parsed = parseScanMeshBuffer(buffer);
	if (!parsed.ok) {
		return { ok: false, code: parsed.code, messageRu: parsed.messageRu };
	}

	const formatLabelRu = parsed.mesh.format.startsWith("ply") ? "PLY" : "STL";
	const triText = `${parsed.mesh.triangleCount.toLocaleString("ru-RU")} треуг.`;

	if (!isValidVolumeData(volume)) {
		return {
			ok: true,
			triangleCount: parsed.mesh.triangleCount,
			formatLabelRu,
			alignmentRmseMm: null,
			alignedWithCt: false,
			titleRu: `Скан открыт (${formatLabelRu})`,
			detailRu: `${triText}. Загрузите снимок КТ, чтобы автоматически совместить скан с челюстью.`,
		};
	}

	const alignment = alignScanMeshToCt(volume, parsed.mesh);
	if (!alignment.ok) {
		return {
			ok: true,
			triangleCount: parsed.mesh.triangleCount,
			formatLabelRu,
			alignmentRmseMm: null,
			alignedWithCt: false,
			titleRu: `Скан открыт (${formatLabelRu}), но не совмещён`,
			detailRu: `${triText}. ${alignment.warningRu ?? "Не удалось точно совместить скан с поверхностью кости."}`,
		};
	}

	return {
		ok: true,
		triangleCount: parsed.mesh.triangleCount,
		formatLabelRu,
		alignmentRmseMm: alignment.rmseMm,
		alignedWithCt: true,
		titleRu: `Скан совмещён с КТ (${formatLabelRu})`,
		detailRu: `${triText} · точность ${formatMmRu(alignment.rmseMm)}.`,
	};
}

export interface AutoContrastPresetSuccess {
	readonly ok: true;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly isUncalibratedGreyscale: boolean;
	readonly titleRu: string;
	readonly detailRu: string;
}

export type AutoContrastPresetResult =
	| AutoContrastPresetSuccess
	| { readonly ok: false; readonly code: string; readonly messageRu: string };

export function runAutoContrastPreset(
	volume: CbctVoxelVolume | null | undefined,
): AutoContrastPresetResult {
	if (!isValidVolumeData(volume)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Сначала загрузите снимок КТ, чтобы подобрать контраст.",
		};
	}

	const levels = computeAutoCameraWindowLevel(volume);
	if (!levels) {
		return {
			ok: false,
			code: "HISTOGRAM_UNAVAILABLE",
			messageRu: "Не удалось рассчитать контраст по этому снимку. Настройте яркость вручную.",
		};
	}

	return {
		ok: true,
		windowWidth: levels.recommendedWindowWidth,
		windowLevel: levels.recommendedWindowLevel,
		isUncalibratedGreyscale: levels.isUncalibratedGreyscale,
		titleRu: "Как в аппарате",
		detailRu: levels.isUncalibratedGreyscale
			? `Применены уровни по снимку (${levels.recommendedWindowWidth} / ${levels.recommendedWindowLevel}).`
			: `Ширина ${levels.recommendedWindowWidth}, уровень ${levels.recommendedWindowLevel}.`,
	};
}
