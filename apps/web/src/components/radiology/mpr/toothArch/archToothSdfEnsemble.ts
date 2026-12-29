/**
 * SPDX-License-Identifier: MIT | Copyright (c) 2026 Владислав Фисенко, Юрий Понык (Vladislav Fisenko, Yuri Ponyk)
 * Source: Oraxis CT 0.4.9 (installed copy, license SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
 *
 * archToothSdfEnsemble.ts — Bounded 3-pass consensus full-arch tooth segmentation orchestrator
 * (`teethaxes` + `teethpolar` + `teethshed`) with FDI DP numbering, multi-root splitting,
 * implant/pontic classification, and neighbor overlap QA.
 * Re-exports `archToothSdfFusion.ts` so callers keep a single import door.
 */

import type { CbctVoxelVolume, Point2D, Point3D } from "../../cbctMprMath";
import type { DentalArchCurve } from "../../archSpline/cbctArchSplineTypes";
import {
	DEFAULT_BONE_CONTACT_HU,
	DEFAULT_TOOTH_MIN_HU,
	TOOTH_QA_OVERLAP_THRESHOLD,
	checkSegmentedToothQuality,
	computeToothMaskOverlapFraction,
	resolveAdaptiveMetalThresholdHu,
	segmentToothAndAxis,
	type AdaptiveMetalLevelsInput,
	type SegmentedStructureKind,
	type ToothArchKey,
	type ToothQualityFlag,
} from "../cbctToothAxisSegmentation";
import {
	ARCH_DEFAULT_BAND_HALF_WIDTH_MM,
	ARCH_SEAM_MAX_HEIGHT_MM,
	extractPanoramicBandStrip,
	findCrownSeamCutsDp,
} from "./archCrownSeamDp";
import { detectDuplicateFdiConflicts, numberArchSegmentsFdiDp } from "./archToothFdiDp";
import {
	classifyArchToothStructure,
	detectMultiRootsInTooth,
	runPolarToothContourPass,
	type MultiRootDetectionResult,
} from "./archToothPolarAndRoots";
import {
	ENSEMBLE_MAX_SEGMENTS,
	ENSEMBLE_PASS_ORDER,
	ENSEMBLE_VOXEL_STEP_LIMIT_MM,
	buildFallbackArchPolyline,
	dist3Mm,
	estimateFullArchWorkingMemoryBytes,
	fuseToothConsensusSdf,
	runAxesCutWindowPass,
	type ToothPassCandidate,
	type ToothSegmentationPassName,
} from "./archToothSdfFusion";

export * from "./archToothSdfFusion";

export interface FullArchToothEntry {
	readonly segmentId: number;
	readonly fdi: number;
	readonly toothNumber: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
	readonly quadrant: 1 | 2 | 3 | 4;
	readonly structureKind: SegmentedStructureKind;
	readonly centroidMm: Point3D;
	readonly longAxisUnit: Point3D;
	readonly rootApexMm: Point3D;
	readonly crownEndMm: Point3D;
	readonly lengthMm: number;
	readonly widthMm: number;
	readonly thicknessMm: number;
	readonly tiltFromVerticalDeg: number;
	readonly elongationRatio: number;
	readonly ways: number;
	readonly passesFound: readonly ToothSegmentationPassName[];
	readonly gapMm: number;
	readonly hasMetalArtifact: boolean;
	readonly overlapFraction: number;
	readonly overlappingFdi: number | null;
	readonly overlapFlag: boolean;
	readonly lowFdiConfidence: boolean;
	readonly conflictDuplicateFdi: boolean;
	readonly fdiConfidence: number;
	readonly qualityFlags: readonly ToothQualityFlag[];
	readonly roots: MultiRootDetectionResult;
	readonly consensusVoxelIndices: Int32Array;
	readonly warningsRu: readonly string[];
	readonly hasAttentionFlag: boolean;
}

export type FullArchProgressPhase = "strip" | "seams" | "numbering" | "segment" | "fusion" | "qa";

export interface FullArchProgressEvent {
	readonly phase: FullArchProgressPhase;
	readonly current: number;
	readonly total: number;
	readonly labelRu: string;
}

export interface FullArchToothSegmentationOptions {
	readonly arch?: ToothArchKey | undefined;
	readonly archCurve?: Pick<DentalArchCurve, "jawType" | "splinePointsMm" | "planeZMm" | "centerZMm" | "focalTroughThicknessMm"> | null | undefined;
	readonly archPointsMm?: readonly Point2D[] | undefined;
	readonly planeZMm?: number | undefined;
	readonly crownDirection?: "+z" | "-z" | undefined;
	readonly dentineHu?: number | null | undefined;
	readonly adaptiveLevels?: AdaptiveMetalLevelsInput | null | undefined;
	readonly metalThresholdHu?: number | null | undefined;
	readonly minToothHu?: number | undefined;
	readonly boneThresholdHu?: number | undefined;
	readonly midlineArcMm?: number | undefined;
	readonly bandHalfWidthMm?: number | undefined;
	readonly allowCoarseSpacing?: boolean | undefined;
	readonly enabledPasses?: readonly ToothSegmentationPassName[] | undefined;
	readonly maxSegments?: number | undefined;
	readonly onProgress?: ((event: FullArchProgressEvent) => void) | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface FullArchToothSegmentationSuccess {
	readonly ok: true;
	readonly arch: ToothArchKey;
	readonly teeth: readonly FullArchToothEntry[];
	readonly missingFdis: readonly number[];
	readonly unassignedSegmentIds: readonly number[];
	readonly duplicateFdis: readonly number[];
	readonly seamCount: number;
	readonly midlineArcMm: number;
	readonly metalThresholdHuUsed: number;
	readonly peakWorkingBytes: number;
	readonly elapsedMs: number;
	readonly warningsRu: readonly string[];
	readonly simplifiedNotesRu: readonly string[];
}

export type FullArchToothSegmentationErrorCode =
	| "INVALID_VOLUME"
	| "VOXEL_SPACING_TOO_COARSE"
	| "INSUFFICIENT_ARCH_DATA"
	| "NO_TEETH_FOUND"
	| "ABORTED";

export interface FullArchToothSegmentationFailure {
	readonly ok: false;
	readonly code: FullArchToothSegmentationErrorCode;
	readonly messageRu: string;
}

export type FullArchToothSegmentationResult =
	| FullArchToothSegmentationSuccess
	| FullArchToothSegmentationFailure;

/**
 * Full-arch 3D per-segment tooth map orchestrator (Oraxis `teethseg.pyd` parity):
 * 1. Panoramic strip extraction (`H = 0.4 mm`)
 * 2. DP crown seam separation (`find_cuts`, `CUT < 14 mm`, `SEAM < 21 mm`)
 * 3. DP FDI numbering (`ORAXIS_TEETH_ANTHROPOMETRY_MM.WIDE` + `MISSING`)
 * 4. Sequential 3-pass segmentation (`axes`, `polar`, `shed`) + streaming local SDF fusion
 * 5. Multi-root splitting, `implant`/`pontic` classification, overlap (`> 0.08`), and axis QA.
 */
export function segmentFullArchTeethEnsemble(
	volume: CbctVoxelVolume | null | undefined,
	options?: FullArchToothSegmentationOptions | undefined,
): FullArchToothSegmentationResult {
	const tStart = typeof performance !== "undefined" ? performance.now() : Date.now();
	const emit = (phase: FullArchProgressPhase, current: number, total: number, labelRu: string) => {
		options?.onProgress?.({ phase, current, total, labelRu });
	};

	if (options?.signal?.aborted) {
		return { ok: false, code: "ABORTED", messageRu: "Построение карты зубов остановлено." };
	}
	if (!volume || volume.isDisposed || !volume.data || !(volume.data instanceof Int16Array)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Сначала загрузите снимок КТ, чтобы построить карту зубов дуги.",
		};
	}

	const { width, height, depth } = volume.dimensions;
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	if (
		width <= 0 || height <= 0 || depth <= 0 ||
		!Number.isFinite(sx) || sx <= 0 ||
		!Number.isFinite(sy) || sy <= 0 ||
		!Number.isFinite(sz) || sz <= 0
	) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Не удалось прочитать размеры снимка КТ. Перезагрузите исследование.",
		};
	}

	const maxSpacing = Math.max(sx, sy, sz);
	const simplifiedNotesRu: string[] = [];
	if (!options?.allowCoarseSpacing && maxSpacing > ENSEMBLE_VOXEL_STEP_LIMIT_MM) {
		const fmt = maxSpacing.toFixed(2).replace(".", ",");
		return {
			ok: false,
			code: "VOXEL_SPACING_TOO_COARSE",
			messageRu: `Шаг КТ ${fmt} мм — зубы не разделить, нужен не больше 0,6 мм.`,
		};
	}
	if (options?.allowCoarseSpacing && maxSpacing > ENSEMBLE_VOXEL_STEP_LIMIT_MM) {
		simplifiedNotesRu.push("Использован крупный шаг среза — границы контактов приблизительны.");
	}

	const arch: ToothArchKey =
		options?.arch ?? (options?.archCurve?.jawType === "maxilla" ? "upper" : "lower");
	const crownDirection: "+z" | "-z" =
		options?.crownDirection ?? (arch === "upper" ? "-z" : "+z");
	const minToothHu =
		options?.minToothHu !== undefined && Number.isFinite(options.minToothHu)
			? options.minToothHu
			: DEFAULT_TOOTH_MIN_HU;
	const boneThresholdHu =
		options?.boneThresholdHu !== undefined && Number.isFinite(options.boneThresholdHu)
			? options.boneThresholdHu
			: DEFAULT_BONE_CONTACT_HU;
	const metalThresholdHu = resolveAdaptiveMetalThresholdHu(
		options?.dentineHu,
		options?.metalThresholdHu,
		options?.adaptiveLevels,
	);
	const defaultPlaneZ =
		options?.planeZMm ??
		options?.archCurve?.planeZMm ??
		options?.archCurve?.centerZMm ??
		volume.originMm.z + (depth * sz) * 0.5;
	const bandHalfWidthMm =
		options?.bandHalfWidthMm ??
		(options?.archCurve?.focalTroughThicknessMm
			? Math.max(3.5, Math.min(8.5, options.archCurve.focalTroughThicknessMm * 0.5))
			: ARCH_DEFAULT_BAND_HALF_WIDTH_MM);

	emit("strip", 0, 1, "Собираю развёртку зубной дуги");
	const rawArchPoints =
		options?.archPointsMm && options.archPointsMm.length >= 2
			? options.archPointsMm
			: options?.archCurve?.splinePointsMm && options.archCurve.splinePointsMm.length >= 2
				? options.archCurve.splinePointsMm
				: buildFallbackArchPolyline(volume, minToothHu, defaultPlaneZ);

	if (rawArchPoints.length < 2) {
		return {
			ok: false,
			code: "INSUFFICIENT_ARCH_DATA",
			messageRu: "На снимке не удалось определить линию зубной дуги. Постройте дугу вручную и повторите расчёт.",
		};
	}

	const strip = extractPanoramicBandStrip(volume, rawArchPoints, {
		bandHalfWidthMm,
		heightMm: ARCH_SEAM_MAX_HEIGHT_MM,
		planeZMm: defaultPlaneZ,
		crownDirection,
		dentineHu: options?.dentineHu,
		adaptiveLevels: options?.adaptiveLevels,
		metalThresholdHu: options?.metalThresholdHu,
		minToothHu,
		signal: options?.signal,
	});
	if (!strip) {
		if (options?.signal?.aborted) {
			return { ok: false, code: "ABORTED", messageRu: "Построение карты зубов остановлено." };
		}
		return {
			ok: false,
			code: "INSUFFICIENT_ARCH_DATA",
			messageRu: "Не удалось развернуть зубную дугу. Проверьте загрузку снимка.",
		};
	}

	emit("seams", 0, 1, "Ищу контакты между коронками");
	const seamRes = findCrownSeamCutsDp(strip, { signal: options?.signal });
	if (!seamRes.ok) {
		return {
			ok: false,
			code: seamRes.code === "ABORTED" ? "ABORTED" : "NO_TEETH_FOUND",
			messageRu: seamRes.messageRu,
		};
	}
	if (seamRes.segments.length === 0) {
		return {
			ok: false,
			code: "NO_TEETH_FOUND",
			messageRu: "На дуге не найдено плотных зубов для составления карты.",
		};
	}

	const maxSegments = Math.max(1, Math.min(ENSEMBLE_MAX_SEGMENTS, Math.floor(options?.maxSegments ?? ENSEMBLE_MAX_SEGMENTS)));
	const activeSegments = seamRes.segments.slice(0, maxSegments);
	const enabledPasses =
		options?.enabledPasses && options.enabledPasses.length > 0
			? options.enabledPasses
			: ENSEMBLE_PASS_ORDER;

	emit("numbering", 0, activeSegments.length, "Подбираю номера зубов");
	const structureBySegId = new Map<number, ReturnType<typeof classifyArchToothStructure>>();
	for (const seg of activeSegments) {
		if (options?.signal?.aborted) {
			return { ok: false, code: "ABORTED", messageRu: "Построение карты зубов остановлено." };
		}
		structureBySegId.set(
			seg.segmentIndex,
			classifyArchToothStructure(volume, seg.centerWorldMm, {
				minToothHu,
				boneThresholdHu,
				dentineHu: options?.dentineHu ?? strip.dentineHuUsed,
				metalThresholdHu,
				crownDirection,
				signal: options?.signal,
			}),
		);
	}

	const numbering = numberArchSegmentsFdiDp(
		activeSegments.map((seg) => {
			const st = structureBySegId.get(seg.segmentIndex);
			return {
				id: seg.segmentIndex,
				centerArcMm: seg.centerArcMm,
				widthMdMm: seg.widthMdMm,
				isImplant: st?.kind === "implant" || (seg.isMetalDominant && st?.kind !== "pontic"),
				isPontic: st?.kind === "pontic",
				hasLeftGap: seg.hasLeftGap,
				hasRightGap: seg.hasRightGap,
			};
		}),
		{
			arch,
			totalArchLengthMm: seamRes.totalArchLengthMm,
			midlineArcMm: options?.midlineArcMm,
		},
	);
	const assignmentBySegId = new Map(numbering.assignments.map((a) => [a.segmentId, a]));

	const entries: FullArchToothEntry[] = [];
	const warningsSet = new Set<string>(numbering.warningsRu);
	let maxSdfCells = 0;

	for (let i = 0; i < activeSegments.length; i++) {
		if (options?.signal?.aborted) {
			return { ok: false, code: "ABORTED", messageRu: "Построение карты зубов остановлено." };
		}
		const seg = activeSegments[i];
		if (!seg) continue;
		const fdiInfo = assignmentBySegId.get(seg.segmentIndex);
		const structure = structureBySegId.get(seg.segmentIndex);
		emit("segment", i + 1, activeSegments.length, `Сверяю границы зуба ${fdiInfo ? fdiInfo.fdi : i + 1}`);

		const passCandidates: ToothPassCandidate[] = [];
		const tangent3: Point3D = { x: seg.archTangent.x, y: seg.archTangent.y, z: 0 };
		const normal3: Point3D = { x: seg.buccalNormal.x, y: seg.buccalNormal.y, z: 0 };

		if (enabledPasses.includes("axes")) {
			const axesCand = runAxesCutWindowPass(volume, seg, minToothHu, metalThresholdHu, crownDirection);
			if (axesCand) passCandidates.push(axesCand);
		}

		if (enabledPasses.includes("polar")) {
			const polarRes = runPolarToothContourPass(volume, seg.centerWorldMm, {
				arch,
				crownDirection,
				expectedWidthMm: seg.widthMdMm,
				minToothHu,
				dentineHu: options?.dentineHu ?? strip.dentineHuUsed,
				metalThresholdHu,
				tangent: tangent3,
				normal: normal3,
				signal: options?.signal,
			});
			if (polarRes.ok) {
				passCandidates.push({
					pass: "polar",
					centroidMm: polarRes.centroidMm,
					longAxisUnit: polarRes.longAxisUnit,
					rootApexMm: polarRes.rootApexMm,
					crownEndMm: polarRes.crownEndMm,
					lengthMm: polarRes.lengthMm,
					widthMm: polarRes.widthMm,
					thicknessMm: polarRes.thicknessMm,
					tiltFromVerticalDeg: polarRes.tiltFromVerticalDeg,
					elongationRatio: polarRes.elongationRatio,
					hasMetalArtifact: polarRes.hasMetalArtifact,
					voxelIndices: polarRes.voxelIndices,
				});
			}
		}

		if (enabledPasses.includes("shed") && !seg.isMetalDominant) {
			const shedRes = segmentToothAndAxis(volume, seg.centerWorldMm, {
				minToothHu,
				dentineHu: options?.dentineHu ?? strip.dentineHuUsed,
				metalThresholdHu,
				roiHalfExtentMm: { x: Math.max(4.0, Math.min(8.5, seg.widthMdMm * 0.65)), y: 6.5, z: 12.5 },
				crownDirection,
				excludeMetalGlare: true,
				signal: options?.signal,
			});
			if (shedRes.ok) {
				passCandidates.push({
					pass: "shed",
					centroidMm: shedRes.centroidMm,
					longAxisUnit: shedRes.longAxisUnit,
					rootApexMm: shedRes.rootApexMm,
					crownEndMm: shedRes.crownEndMm,
					lengthMm: shedRes.lengthMm,
					widthMm: shedRes.widthMm,
					thicknessMm: shedRes.thicknessMm,
					tiltFromVerticalDeg: shedRes.tiltFromVerticalDeg,
					elongationRatio: shedRes.elongationRatio,
					hasMetalArtifact: shedRes.hasMetalArtifact,
					voxelIndices: shedRes.voxelIndices,
				});
			}
		}

		if (passCandidates.length === 0) continue;

		emit("fusion", i + 1, activeSegments.length, "Объединяю контур зуба");
		const fused = fuseToothConsensusSdf(passCandidates, volume, options?.signal);
		if (!fused) {
			if (options?.signal?.aborted) {
				return { ok: false, code: "ABORTED", messageRu: "Построение карты зубов остановлено." };
			}
			continue;
		}
		if (fused.sdfCellCount > maxSdfCells) maxSdfCells = fused.sdfCellCount;

		const hasFdiMatch = fdiInfo !== undefined;
		const fdi = hasFdiMatch ? fdiInfo.fdi : 0;
		const toothNumber = hasFdiMatch ? fdiInfo.toothNumber : 1;
		const quadrant = hasFdiMatch ? fdiInfo.quadrant : (arch === "upper" ? 1 : 4);
		const quality = checkSegmentedToothQuality(
			{
				lengthMm: fused.lengthMm,
				widthMm: fused.widthMm,
				thicknessMm: fused.thicknessMm,
				longAxisUnit: fused.longAxisUnit,
				elongationRatio: fused.elongationRatio,
				tiltFromVerticalDeg: fused.tiltFromVerticalDeg,
			},
			hasFdiMatch ? fdiInfo.fdi : null,
			{ archNormal: { x: 0, y: 0, z: 1 } },
		);

		const isImplantKind = structure?.kind === "implant" || seg.isMetalDominant;
		const roots: MultiRootDetectionResult = isImplantKind
			? { expectedRootCount: 1, detectedRootCount: 1, roots: [], isMultiRootDoubtful: false, noteRu: null }
			: detectMultiRootsInTooth(volume, {
					centroidMm: fused.centroidMm,
					longAxisUnit: fused.longAxisUnit,
					rootApexMm: fused.rootApexMm,
					lengthMm: fused.lengthMm,
					arch,
					toothNumber,
					tangent: tangent3,
					normal: normal3,
					minToothHu,
					dentineHu: options?.dentineHu ?? strip.dentineHuUsed,
				});

		const itemWarnings: string[] = [...fused.warningsRu];
		if (fdiInfo?.warningRu) itemWarnings.push(fdiInfo.warningRu);
		for (const w of quality.warningsRu) itemWarnings.push(w);
		if (structure?.hintRu) itemWarnings.push(structure.hintRu);
		if (roots.noteRu) itemWarnings.push(roots.noteRu);

		const structureKind: SegmentedStructureKind =
			structure?.kind ?? (seg.isMetalDominant ? "implant" : "natural");

		entries.push({
			segmentId: seg.segmentIndex,
			fdi,
			toothNumber,
			quadrant,
			structureKind,
			centroidMm: fused.centroidMm,
			longAxisUnit: fused.longAxisUnit,
			rootApexMm: fused.rootApexMm,
			crownEndMm: fused.crownEndMm,
			lengthMm: Number(fused.lengthMm.toFixed(1)),
			widthMm: Number(fused.widthMm.toFixed(1)),
			thicknessMm: Number(fused.thicknessMm.toFixed(1)),
			tiltFromVerticalDeg: Number(fused.tiltFromVerticalDeg.toFixed(1)),
			elongationRatio: Number(fused.elongationRatio.toFixed(2)),
			ways: fused.ways,
			passesFound: fused.passesFound,
			gapMm: fused.gapMm,
			hasMetalArtifact: passCandidates.some((p) => p.hasMetalArtifact) || seg.isMetalDominant,
			overlapFraction: 0,
			overlappingFdi: null,
			overlapFlag: false,
			lowFdiConfidence: fdiInfo?.lowConfidence ?? true,
			conflictDuplicateFdi: fdiInfo?.conflictDuplicate ?? false,
			fdiConfidence: fdiInfo?.confidence ?? 0.3,
			qualityFlags: quality.flags,
			roots,
			consensusVoxelIndices: fused.consensusVoxelIndices,
			warningsRu: itemWarnings,
			hasAttentionFlag: itemWarnings.length > 0 || structureKind !== "natural",
		});
	}

	if (entries.length === 0) {
		return {
			ok: false,
			code: "NO_TEETH_FOUND",
			messageRu: "Не удалось выделить зубы на выбранной дуге. Уточните линию дуги и повторите расчёт.",
		};
	}

	emit("qa", entries.length, entries.length, "Проверяю пересечения зубов");
	const dupFdis = detectDuplicateFdiConflicts(entries.filter((e) => e.fdi > 0));
	const dupSet = new Set(dupFdis);

	const finalized: FullArchToothEntry[] = entries.map((entry, idx) => {
		let maxOverlap = 0;
		let maxOverlapFdi: number | null = null;
		for (let j = 0; j < entries.length; j++) {
			if (idx === j) continue;
			const other = entries[j];
			if (!other || dist3Mm(entry.centroidMm, other.centroidMm) > 14.0) continue;
			const frac = computeToothMaskOverlapFraction(entry.consensusVoxelIndices, other.consensusVoxelIndices);
			if (frac > maxOverlap) {
				maxOverlap = frac;
				maxOverlapFdi = other.fdi;
			}
		}
		const overlapFlag = maxOverlap > TOOTH_QA_OVERLAP_THRESHOLD;
		const isDup = dupSet.has(entry.fdi);
		const warnings = [...entry.warningsRu];
		if (overlapFlag) {
			const msg =
				maxOverlapFdi !== null && maxOverlapFdi > 0
					? `Заходит в соседний зуб ${maxOverlapFdi}.`
					: "Заходит в соседний зуб.";
			if (!warnings.includes(msg)) warnings.push(msg);
		}
		if (isDup && !entry.conflictDuplicateFdi) {
			const dupMsg = "Этот номер получил и другой зуб.";
			if (!warnings.includes(dupMsg)) warnings.push(dupMsg);
		}
		for (const w of warnings) warningsSet.add(w);
		return {
			...entry,
			overlapFraction: Number(maxOverlap.toFixed(3)),
			overlappingFdi: overlapFlag ? maxOverlapFdi : null,
			overlapFlag,
			conflictDuplicateFdi: entry.conflictDuplicateFdi || isDup,
			warningsRu: warnings,
			hasAttentionFlag: warnings.length > 0 || entry.structureKind !== "natural",
		};
	});

	if (finalized.some((t) => t.ways === 1)) {
		simplifiedNotesRu.push("Для части зубов контур подтверждён одним проходом — проверьте их на срезах.");
	}

	return {
		ok: true,
		arch,
		teeth: finalized,
		missingFdis: numbering.missingFdis,
		unassignedSegmentIds: numbering.unassignedSegmentIds,
		duplicateFdis: dupFdis,
		seamCount: seamRes.cuts.length,
		midlineArcMm: Number(numbering.midlineArcMm.toFixed(1)),
		metalThresholdHuUsed: metalThresholdHu,
		peakWorkingBytes: estimateFullArchWorkingMemoryBytes(strip.cols * strip.rows, maxSdfCells),
		elapsedMs: Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - tStart),
		warningsRu: Array.from(warningsSet),
		simplifiedNotesRu,
	};
}
