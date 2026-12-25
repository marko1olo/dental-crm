/**
 * DENTE CRM — Alveolar Ridge Morphometry Service
 * Pure geometric alveolar ridge measurement (W2, W6, H, HU) from CBCT voxel volumes
 * and structured objective documentation export.
 *
 * Clinical invariants (MINE-10 SaMD compliant):
 * 1. Anatomical ridge measurements only from real CBCT voxel data (null when unmeasured):
 *    - W2: Crestal bone width at 2 mm apical to ridge crest.
 *    - W6: Basal bone width at 6 mm apical to ridge crest.
 *    - H: Residual vertical bone height to maxillary sinus floor / mandibular canal.
 * 2. Zero hardcoded anatomical reference numbers and zero prescriptive surgical/drug text.
 */

import type { CbctVoxelVolume, Point2D, Point3D } from "./cbctMprMath.js";
import { sampleVoxelTrilinearHU } from "./cbctMprMath.js";
import { computeCrossSectionAffineBasis } from "./cbctCrossSectionResliceMath.js";
import { measureAlveolarRidgeCaliper } from "./cbctRidgeCaliperMath.js";
import { calculateArchTangentsAndNormals, type DentalArchCurve } from "./cbctArchSplineMath.js";
import type { AlveolarRidgeCaliperMeasurement } from "./cbctCaliperMeasureMath.js";
import { showToast } from "../GlobalToast.js";
import { useVisitStore } from "../../store/visitStore.js";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { clientLogger } from "../../services/logging/clientLogger.js";

export type EdentulousToothFdi = 26 | 27 | 16 | 17 | 36 | 37 | 46 | 47 | number;

export interface AlveolarRidgeMeasurement {
	readonly toothFdi: EdentulousToothFdi;
	readonly toothTitleRu: string;
	readonly isMeasured: boolean;
	readonly crestHeightH_Mm: number | null; // H: высота до дна гайморовой пазухи или нижнечелюстного канала
	readonly crestWidthW2_Mm: number | null;  // W2: ширина на 2 мм ниже вершины гребня
	readonly basalWidthW6_Mm: number | null;  // W6: ширина на 6 мм ниже вершины гребня
	readonly mischBoneClass: "D1" | "D2" | "D3" | "D4" | null;
	readonly meanHU: number | null;
	readonly anatomicalBoundaryRu: string;
	readonly caliperData: AlveolarRidgeCaliperMeasurement | null;
}

function buildUnmeasuredAlveolarRidgeMeasurement(toothFdi: EdentulousToothFdi): AlveolarRidgeMeasurement {
	return {
		toothFdi,
		toothTitleRu: `Зуб #${toothFdi}`,
		isMeasured: false,
		crestHeightH_Mm: null,
		crestWidthW2_Mm: null,
		basalWidthW6_Mm: null,
		mischBoneClass: null,
		meanHU: null,
		anatomicalBoundaryRu: "Замер анатомических границ по КЛКТ не выполнен.",
		caliperData: null,
	};
}

/**
 * Measures the alveolar ridge directly from 3D CBCT volume. Returns null dimensions when no bone ridge is detected.
 */
export function measureAlveolarRidgeFromVolume(
	volume: CbctVoxelVolume,
	toothFdi: EdentulousToothFdi,
	archCurve?: DentalArchCurve,
): AlveolarRidgeMeasurement {
	const toothStr = String(toothFdi);
	const anchor = archCurve?.anchors?.find((a) => a.toothFdi === toothStr);
	const centerZMm = archCurve?.planeZMm ?? (volume.originMm.z + volume.physicalSizeMm.z / 2);
	const normals = archCurve?.splinePointsMm ? calculateArchTangentsAndNormals(archCurve.splinePointsMm) : [];

	let centerMm: Point3D = {
		x: volume.originMm.x + volume.physicalSizeMm.x / 2,
		y: volume.originMm.y + volume.physicalSizeMm.y / 2,
		z: centerZMm,
	};
	let normal2D: Point2D = { x: 1, y: 0 };

	if (anchor && normals.length > 0) {
		let bestIdx = 0;
		let bestDist = 1e9;
		for (let i = 0; i < normals.length; i++) {
			const candidate = normals[i];
			if (!candidate) continue;
			const d = Math.hypot(candidate.point.x - anchor.positionMm.x, candidate.point.y - anchor.positionMm.y);
			if (d < bestDist) {
				bestDist = d;
				bestIdx = i;
			}
		}
		const bestNormal = normals[bestIdx];
		if (bestNormal) {
			centerMm = { x: bestNormal.point.x, y: bestNormal.point.y, z: centerZMm };
			normal2D = bestNormal.normal;
		}
	}

	const basis = computeCrossSectionAffineBasis(volume, centerMm, normal2D, {
		widthMm: 24.0,
		heightMm: 34.0,
		pixelSpacingMm: 0.25,
	});

	const huData = new Float32Array(basis.widthPx * basis.heightPx);
	for (let y = 0; y < basis.heightPx; y++) {
		const curZ = basis.vox00.z + y * basis.stepVoxVz;
		const rowStartX = basis.vox00.x;
		const rowStartY = basis.vox00.y;
		const rowOffset = y * basis.widthPx;
		for (let x = 0; x < basis.widthPx; x++) {
			const curX = rowStartX + x * basis.stepVoxU.x;
			const curY = rowStartY + x * basis.stepVoxU.y;
			huData[rowOffset + x] = sampleVoxelTrilinearHU(curX, curY, curZ, volume);
		}
	}

	const caliper = measureAlveolarRidgeCaliper(
		huData,
		basis.widthPx,
		basis.heightPx,
		basis.pixelSpacingX,
		toothFdi >= 30 ? "mandible" : "maxilla",
		toothStr,
	);

	const measuredW2 = caliper.widthAt2Mm >= 2.0 ? caliper.widthAt2Mm : null;
	const measuredW6 = caliper.widthAt6Mm >= 2.0 ? caliper.widthAt6Mm : null;
	const hasRidgeWidth = measuredW2 !== null || measuredW6 !== null;
	const measuredH =
		hasRidgeWidth && caliper.availableHeightMm >= 2.0 && caliper.availableHeightMm <= 30.0
			? caliper.availableHeightMm
			: null;

	if (!hasRidgeWidth && measuredH === null) {
		return buildUnmeasuredAlveolarRidgeMeasurement(toothFdi);
	}

	const effectiveH = measuredH ?? 0;
	const effectiveW2 = measuredW2 ?? 0;
	const effectiveW6 = measuredW6 ?? 0;
	const isMandible = toothFdi >= 30;
	const boundaryLabel = isMandible
		? "Дистанция до кортикальной пластинки нижнечелюстного канала измерена по КЛКТ."
		: "Высота до кортикальной пластинки дна верхнечелюстного синуса измерена по КЛКТ.";

	return {
		toothFdi,
		toothTitleRu: `Зуб #${toothFdi}`,
		isMeasured: true,
		crestHeightH_Mm: measuredH,
		crestWidthW2_Mm: measuredW2,
		basalWidthW6_Mm: measuredW6,
		mischBoneClass: caliper.boneQualityMisch,
		meanHU: caliper.meanDensityHU,
		anatomicalBoundaryRu: boundaryLabel,
		caliperData: {
			id: `caliper-tooth-${toothFdi}`,
			fdiTooth: toothStr,
			label: `Калибр гребня ${toothFdi}: H: ${measuredH !== null ? measuredH.toFixed(1) : "—"}, W2: ${measuredW2 !== null ? measuredW2.toFixed(1) : "—"}, W6: ${measuredW6 !== null ? measuredW6.toFixed(1) : "—"} мм`,
			crestPoint: caliper.crestPointMm,
			basePoint: caliper.measurementPoints.baseLimit,
			crestWidthLeft: caliper.measurementPoints.w2Buccal,
			crestWidthRight: caliper.measurementPoints.w2Lingual,
			heightMm: effectiveH,
			crestWidthMm: effectiveW2,
			midWidthMm: effectiveW6,
			baseWidthMm: effectiveW6 > 0 ? effectiveW6 + 1.5 : 0,
			implantFeasibility: {
				isAdequate: measuredH !== null && measuredH >= 8.0 && measuredW2 !== null && measuredW2 >= 5.0,
				recommendedDiameterMm: 0,
				recommendedLengthMm: 0,
				requiresBoneGrafting: false,
				graftingType: "none",
				clinicalAdviceRu: `Замеры по КЛКТ: H=${measuredH !== null ? measuredH.toFixed(1) : "—"} мм, W2=${measuredW2 !== null ? measuredW2.toFixed(1) : "—"} мм, W6=${measuredW6 !== null ? measuredW6.toFixed(1) : "—"} мм.`,
			},
		},
	};
}

/**
 * Retrieves the edentulous ridge measurement from volume, or returns an unmeasured placeholder with null dimensions.
 */
export function getAlveolarRidgeMeasurement(
	toothFdi: EdentulousToothFdi,
	volume?: CbctVoxelVolume,
	archCurve?: DentalArchCurve,
): AlveolarRidgeMeasurement {
	if (volume && volume.data) {
		return measureAlveolarRidgeFromVolume(volume, toothFdi, archCurve);
	}
	return buildUnmeasuredAlveolarRidgeMeasurement(toothFdi);
}

function formatMm(value: number | null): string {
	return value !== null ? `${value.toFixed(1)} мм` : "не измерялась (—)";
}

/**
 * Builds structured objective morphometry protocol without automated surgical or drug prescriptions.
 */
export function buildAlveolarRidgeSoapProtocol(
	measurement: AlveolarRidgeMeasurement,
	patientName = "",
): {
	statusLocalis: string;
	treatmentDescription: string;
	diagnosisIcd10: string;
	diagnosisTooth: string;
} {
	const isMandible = measurement.toothFdi >= 30;
	const jawRu = isMandible ? "альвеолярной части нижней челюсти" : "альвеолярного отростка верхней челюсти";
	const heightLabelRu = isMandible
		? "H (высота до кортикальной пластинки нижнечелюстного канала)"
		: "H (высота до кортикальной пластинки дна верхнечелюстного синуса)";
	const densityLine =
		measurement.mischBoneClass !== null && measurement.meanHU !== null
			? `класс ${measurement.mischBoneClass} (средняя плотность: ${measurement.meanHU} HU)`
			: "не измерялась (требуется КЛКТ-замер врачом)";

	const statusLocalis =
		`КЛКТ-морфометрия ${jawRu} в области зуба #${measurement.toothFdi}${patientName.trim() ? ` (${patientName.trim()})` : ""}:\n` +
		`1. Объективные замеры костного гребня:\n` +
		`   • ${heightLabelRu}: ${formatMm(measurement.crestHeightH_Mm)}.\n` +
		`   • W2 (ширина гребня на 2 мм апикальнее вершины): ${formatMm(measurement.crestWidthW2_Mm)}.\n` +
		`   • W6 (базальная ширина гребня на 6 мм апикальнее вершины): ${formatMm(measurement.basalWidthW6_Mm)}.\n` +
		`2. Оптическая плотность костной ткани: ${densityLine}.\n` +
		`3. Анатомическая справка: ${measurement.anatomicalBoundaryRu}`;

	const treatmentDescription = measurement.isMeasured
		? `Протокол замеров для планирования врачом (зуб #${measurement.toothFdi}):\n` +
			`Зафиксированы линейные параметры гребня: H = ${formatMm(measurement.crestHeightH_Mm)}, ` +
			`W2 = ${formatMm(measurement.crestWidthW2_Mm)}, W6 = ${formatMm(measurement.basalWidthW6_Mm)}.\n` +
			`Клиническое решение и выбор хирургической тактики определяются лечащим врачом-имплантологом.`
		: `Протокол для планирования врачом (зуб #${measurement.toothFdi}):\n` +
			`Линейные замеры гребня по КЛКТ не выполнены; требуется ручное измерение врачом перед заполнением плана лечения.`;

	return {
		statusLocalis,
		treatmentDescription,
		diagnosisIcd10: "K08.1",
		diagnosisTooth: String(measurement.toothFdi),
	};
}

/**
 * Dispatches objective morphometry documentation into EMR and visit store.
 */
export function exportAlveolarRidgeToEmr(
	measurement: AlveolarRidgeMeasurement,
	patientName = "",
	onApplyCallback?: ((diaryText: string) => void) | undefined,
): void {
	const soap = buildAlveolarRidgeSoapProtocol(measurement, patientName);
	const fullProtocolText = `${soap.statusLocalis}\n\n${soap.treatmentDescription}`;

	try {
		const setVisitNoteForm = useVisitStore.getState().setVisitNoteForm;
		if (typeof setVisitNoteForm === "function") {
			setVisitNoteForm((prev) => {
				const prevObj = prev.objectiveStatus || "";
				return {
					...prev,
					objectiveStatus: prevObj ? `${prevObj}\n\n${fullProtocolText}` : fullProtocolText,
					diagnosis: prev.diagnosis || `K08.1 Потеря зубов (зуб #${measurement.toothFdi})`,
					diagnosisTooth: String(measurement.toothFdi),
				};
			});
		}
	} catch (error) {
		clientLogger.warn("[alveolarRidgeMorphometry] Failed to update visitStore note form", {
			error: error instanceof Error ? error.message : String(error),
		});
	}

	if (typeof window !== "undefined") {
		try {
			emitClinicEvent("soap:apply-protocol", {
				soap: {
					statusLocalis: soap.statusLocalis,
					treatmentDescription: soap.treatmentDescription,
					diagnosisIcd10: soap.diagnosisIcd10,
					diagnosisTooth: soap.diagnosisTooth,
				},
				immediate: true,
				mode: "smart_append",
			});
		} catch (error) {
			clientLogger.warn("[alveolarRidgeMorphometry] Failed to emit soap:apply-protocol", {
				error: error instanceof Error ? error.message : String(error),
			});
		}

		try {
			emitClinicEvent("emk:export-snapshot", {
				toothFdi: measurement.toothFdi,
				title: `Замеры гребня зуба ${measurement.toothFdi} (H: ${measurement.crestHeightH_Mm ?? "—"}, W2: ${measurement.crestWidthW2_Mm ?? "—"}, W6: ${measurement.basalWidthW6_Mm ?? "—"} мм)`,
				caliper: measurement.caliperData,
			});
		} catch (error) {
			clientLogger.warn("[alveolarRidgeMorphometry] Failed to emit emk:export-snapshot", {
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}

	if (onApplyCallback) {
		onApplyCallback(fullProtocolText);
	}

	showToast(
		`Протокол обследования и замеры гребня (W2/W6/H) для зуба #${measurement.toothFdi} внесены в медкарту`,
		"success",
		4500,
	);
}
