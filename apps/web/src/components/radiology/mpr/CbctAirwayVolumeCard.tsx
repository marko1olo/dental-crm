/**
 * CbctAirwayVolumeCard.tsx — Compact collapsible 3D airway cross-section & volume card.
 * Collapsed by default for zero first-layer noise.
 * Resets cleanly whenever `patientId` or `volume?.id` changes.
 * Reports objective measurements only (cm³, mm², level mm, boundary warning) — never diagnoses OSA.
 */

import React, { useEffect, useState } from "react";
import { ChevronDown, Trash2, Wind } from "lucide-react";
import { DenteButton } from "../../ui";
import type { CbctVoxelVolume } from "../cbctMprMath";
import {
	analyzeAirwayVolume,
	type AirwayAnalysisResult,
} from "../cbctAirwayAnalysisMath";
import { CBCT_FOV_THRESHOLDS_MM, evaluateCbctFov } from "./cbctFovAwareness";

export interface CbctAirwayVolumeCardProps {
	readonly volume: CbctVoxelVolume | null;
	readonly patientId?: string | null | undefined;
}

export type CbctAirwayEvaluationOutcome =
	| {
			readonly ok: true;
			readonly analysis: AirwayAnalysisResult;
	  }
	| {
			readonly ok: false;
			readonly code: "NO_VOLUME" | "SMALL_FOV";
			readonly reasonRu: string;
	  };

function formatRuFixed(value: number, digits: number): string {
	const safe = Object.is(value, -0) || !Number.isFinite(value) ? 0 : value;
	return safe.toFixed(digits).replace(".", ",");
}

/**
 * Pure gatekeeper before running slice-by-slice airway cross-section analysis.
 * Refuses honestly on missing/disposed volumes or FOV smaller than `CBCT_FOV_THRESHOLDS_MM`.
 */
export function evaluateAirwayAnalysisForVolume(
	volume: CbctVoxelVolume | null | undefined,
): CbctAirwayEvaluationOutcome {
	if (!volume || !volume.data || volume.isDisposed) {
		return {
			ok: false,
			code: "NO_VOLUME",
			reasonRu: "Объём КЛКТ не загружен — сначала откройте исследование.",
		};
	}

	const fov = evaluateCbctFov(volume);
	if (fov.modules.airway.isSmallFov || !fov.modules.airway.available) {
		const fallbackMsg = `Для расчёта дыхательных путей нужно поле высотой от ${CBCT_FOV_THRESHOLDS_MM.airwayMinHeightMm} мм и глубиной от ${CBCT_FOV_THRESHOLDS_MM.airwayMinDepthMm} мм (сейчас ${formatRuFixed(fov.heightMm, 1)}×${formatRuFixed(fov.depthMm, 1)} мм).`;
		return {
			ok: false,
			code: "SMALL_FOV",
			reasonRu: fov.modules.airway.warningRu
				? `${fov.modules.airway.warningRu} Текущее поле: ${formatRuFixed(fov.heightMm, 1)}×${formatRuFixed(fov.depthMm, 1)} мм.`
				: fallbackMsg,
		};
	}

	return {
		ok: true,
		analysis: analyzeAirwayVolume(volume),
	};
}

export const CbctAirwayVolumeCard: React.FC<CbctAirwayVolumeCardProps> = ({
	volume,
	patientId,
}) => {
	const [outcome, setOutcome] = useState<CbctAirwayEvaluationOutcome | null>(null);
	const volumeKey = volume?.id ?? "";

	useEffect(() => {
		setOutcome(null);
	}, [patientId, volumeKey]);

	const handleMeasure = () => {
		setOutcome(evaluateAirwayAnalysisForVolume(volume));
	};

	return (
		<details
			className="group rounded-lg border border-[var(--line)] bg-[var(--paper)] overflow-hidden"
			data-testid="cbct-airway-volume-card"
		>
			<summary className="flex items-center justify-between px-2.5 py-2 max-md:min-h-[44px] cursor-pointer select-none bg-[var(--paper-soft)]/70 hover:bg-[var(--paper-soft)] text-xs font-medium text-[var(--ink)] list-none">
				<span className="inline-flex items-center gap-1.5 min-w-0">
					<Wind className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
					<span className="truncate">Дыхательные пути</span>
				</span>
				<ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] group-open:rotate-180 transition-transform shrink-0" />
			</summary>

			<div className="p-2.5 border-t border-[var(--line)] flex flex-col gap-2 text-xs">
				<p className="m-0 text-[11px] text-[var(--ink-muted)] leading-snug">
					Объективный расчёт объёма и минимального сечения просвета по срезам поля.
				</p>

				<div className="flex items-center gap-1.5">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleMeasure}
						className="flex-1 h-8 max-md:min-h-[44px] text-xs"
						data-testid="cbct-airway-measure-btn"
					>
						<span>Оценить просвет</span>
					</DenteButton>
					{outcome && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setOutcome(null)}
							className="h-8 max-md:min-h-[44px] px-2 text-xs shrink-0"
							aria-label="Очистить результат расчёта дыхательных путей"
							data-testid="cbct-airway-clear-btn"
							leftIcon={<Trash2 className="w-3.5 h-3.5 shrink-0 text-current" />}
						/>
					)}
				</div>

				{outcome && !outcome.ok && (
					<div
						className="rounded-lg border border-[var(--warning-line)] bg-[var(--warning-soft)] px-2.5 py-2 text-[11px] text-[var(--warning-ink)] leading-snug"
						role="status"
						data-testid="cbct-airway-error"
					>
						{outcome.reasonRu}
					</div>
				)}

				{outcome && outcome.ok && (
					<div
						className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-2.5 flex flex-col gap-1.5 text-[11px]"
						data-testid="cbct-airway-result"
					>
						{outcome.analysis.minAreaSliceZ === null ? (
							<div
								className="text-[11px] text-[var(--ink)] leading-snug break-words"
								role="status"
								data-testid="cbct-airway-empty-summary"
							>
								{outcome.analysis.clinicalSummary}
							</div>
						) : (
							<>
								<div className="flex items-baseline justify-between gap-2">
									<span className="text-[var(--ink-muted)]">Объём просвета</span>
									<span className="font-mono font-semibold text-[var(--ink)] tabular-nums text-right">
										{formatRuFixed(outcome.analysis.totalVolumeCm3, 2)} см³
									</span>
								</div>
								<div className="flex items-baseline justify-between gap-2">
									<span className="text-[var(--ink-muted)]">Мин. сечение</span>
									<span className="font-mono font-semibold text-[var(--ink)] tabular-nums text-right">
										{formatRuFixed(outcome.analysis.minAreaMm2, 1)} мм²
									</span>
								</div>
								{outcome.analysis.minAreaLevelMm !== null && (
									<div className="flex items-baseline justify-between gap-2">
										<span className="text-[var(--ink-muted)]">Уровень минимума</span>
										<span className="font-mono text-[var(--ink)] tabular-nums text-right">
											{formatRuFixed(outcome.analysis.minAreaLevelMm, 1)} мм
										</span>
									</div>
								)}
								<div className="flex items-baseline justify-between gap-2">
									<span className="text-[var(--ink-muted)]">Среднее сечение</span>
									<span className="font-mono text-[var(--ink)] tabular-nums text-right">
										{formatRuFixed(outcome.analysis.meanAreaMm2, 1)} мм²
									</span>
								</div>
							</>
						)}

						{outcome.analysis.touchesBoundary && (
							<div
								className="rounded border border-[var(--warning-line)] bg-[var(--warning-soft)] px-2 py-1 text-[11px] text-[var(--warning-ink)] leading-snug"
								role="status"
								data-testid="cbct-airway-boundary-warning"
							>
								Часть срезов касается границы поля: проверьте замкнутость просвета на снимках.
							</div>
						)}
					</div>
				)}
			</div>
		</details>
	);
};

export default CbctAirwayVolumeCard;
