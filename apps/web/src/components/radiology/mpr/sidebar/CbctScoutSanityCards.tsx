/**
 * CbctScoutSanityCards.tsx — Презентационные карточки результатов проверки ОПТГ,
 * янтарного предупреждения о ручной сверке и результатов нарезки срезов.
 */

import type { ImplantSlicerProposalV1 } from "@dental/shared/radiology";
import { AlertTriangle, Layers } from "lucide-react";
import React from "react";
import { DenteButton } from "../../../ui";
import {
	buildToothChipTitle,
	formatSliceCountRu,
	type LocalSlicerMeasurementState,
	type OpgBatchDisplayState,
} from "./cbctInitialScoutHelpers";

export interface CbctSanityReviewNoticeProps {
	readonly needsDoctorReview: boolean;
	readonly sanityBadges: readonly string[];
	readonly requiresDoctor3dMeasurement: boolean;
}

export const CbctSanityReviewNotice: React.FC<CbctSanityReviewNoticeProps> = ({
	needsDoctorReview,
	sanityBadges,
	requiresDoctor3dMeasurement,
}) => {
	if (!needsDoctorReview && sanityBadges.length === 0 && !requiresDoctor3dMeasurement) {
		return null;
	}

	return (
		<div className="flex flex-col gap-1.5">
			{(needsDoctorReview || sanityBadges.length > 0) && (
				<div
					role="status"
					className="p-2 rounded-lg bg-[var(--warning-soft)] border border-[var(--warning)]/40 text-[var(--warning)] text-[11px] flex flex-col gap-1.5"
					data-testid="cbct-sanity-review-notice"
				>
					<div className="flex items-start gap-1.5 font-semibold leading-snug">
						<AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
						<span>Требуется ручная проверка разметки</span>
					</div>
					{sanityBadges.length > 0 && (
						<div className="flex flex-wrap gap-1" data-testid="cbct-sanity-flag-badges">
							{sanityBadges.map((label) => (
								<span
									key={label}
									className="px-2 py-0.5 rounded-full bg-[var(--paper)]/75 border border-[var(--warning)]/35 text-[var(--warning)] text-[10px] font-medium leading-snug"
								>
									{label}
								</span>
							))}
						</div>
					)}
				</div>
			)}

			{requiresDoctor3dMeasurement && (
				<p
					className="text-[11px] text-[var(--ink-muted)] leading-snug"
					data-testid="cbct-requires-3d-measurement-note"
				>
					Точные расстояния и углы измеряйте по 3D-срезам.
				</p>
			)}
		</div>
	);
};

export interface CbctOpgBatchSummaryCardProps {
	readonly result: OpgBatchDisplayState;
	readonly onSelectTooth?: ((fdi: number) => void) | undefined;
}

export const CbctOpgBatchSummaryCard: React.FC<CbctOpgBatchSummaryCardProps> = ({
	result,
	onSelectTooth,
}) => {
	return (
		<div
			className="flex flex-col gap-2 p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-[11px]"
			data-testid="cbct-opg-batch-results"
		>
			<div className="flex items-center justify-between gap-2">
				<span className="font-semibold text-[var(--ink)] flex items-center gap-1">
					<Layers className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
					<span>Панорамная серия · {formatSliceCountRu(result.frameCount)}</span>
				</span>
				<span className="text-[10px] text-[var(--ink-muted)] shrink-0">Предварительно</span>
			</div>

			<CbctSanityReviewNotice
				needsDoctorReview={result.needsDoctorReview}
				sanityBadges={result.sanityBadges}
				requiresDoctor3dMeasurement={result.requiresDoctor3dMeasurement}
			/>

			{result.detectedTeeth.length > 0 && (
				<div className="flex flex-wrap gap-1" data-testid="cbct-opg-tooth-chips">
					{result.detectedTeeth.slice(0, 16).map((tooth) => (
						<DenteButton
							key={`${tooth.fdiCode}-${tooth.presenceStatus}`}
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onSelectTooth?.(tooth.fdiCode)}
							className="h-7 min-h-[28px] max-md:h-11 max-md:min-h-[44px] max-md:min-w-[44px] px-2 max-md:px-2.5 py-0.5 text-[11px] font-mono"
							title={buildToothChipTitle(tooth)}
						>
							#{tooth.fdiCode}
						</DenteButton>
					))}
				</div>
			)}

			{(result.sanityNotesRu.length > 0 || result.secondarySummaryRu !== null) && (
				<details className="rounded-md border border-[var(--line)] bg-[var(--paper)]/70 overflow-hidden">
					<summary className="px-2 py-1.5 max-md:min-h-[44px] flex items-center cursor-pointer select-none text-[11px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]">
						<span>Подробности проверки</span>
					</summary>
					<div className="px-2 py-1.5 border-t border-[var(--line)] flex flex-col gap-1 text-[11px] text-[var(--ink-muted)] leading-snug">
						{result.sanityNotesRu.map((note, idx) => (
							<div key={`${idx}-${note}`}>• {note}</div>
						))}
						{result.secondarySummaryRu !== null && (
							<p className="m-0 pt-0.5 text-[var(--ink-muted)]">
								Комментарий (предварительно): {result.secondarySummaryRu}
							</p>
						)}
					</div>
				</details>
			)}
		</div>
	);
};

export interface CbctSlicerOutcomeCardProps {
	readonly proposal: ImplantSlicerProposalV1 | null;
	readonly localMeasurement: LocalSlicerMeasurementState | null;
}

export const CbctSlicerOutcomeCard: React.FC<CbctSlicerOutcomeCardProps> = ({
	proposal,
	localMeasurement,
}) => {
	if (proposal !== null) {
		return (
			<div
				className="p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] flex flex-col gap-0.5"
				data-testid="cbct-bg-slicer-proposal"
			>
				<div className="font-semibold text-[var(--ink)]">
					Оценка для #{proposal.toothFdi}: Ø{proposal.recommendedDiameterMm.toFixed(1)} × {proposal.recommendedLengthMm.toFixed(1)} мм ({proposal.estimatedBoneClass})
				</div>
				<div className="text-[var(--ink-muted)] leading-tight">{proposal.clinicalRationaleRu}</div>
			</div>
		);
	}

	if (localMeasurement === null) {
		return null;
	}

	const measurementParts: string[] = [];
	if (localMeasurement.ridgeWidthW4Mm !== null) {
		measurementParts.push(`Ширина ${localMeasurement.ridgeWidthW4Mm.toFixed(1)} мм`);
	}
	if (localMeasurement.availableHeightMm !== null) {
		measurementParts.push(`Высота ${localMeasurement.availableHeightMm.toFixed(1)} мм`);
	}

	return (
		<div
			className="p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] flex flex-col gap-0.5"
			data-testid="cbct-bg-slicer-local-measurement"
		>
			<div className="font-semibold text-[var(--ink)]">
				Замеры среза #{localMeasurement.toothFdi} ({formatSliceCountRu(localMeasurement.sliceCount)}, шаг {localMeasurement.stepMm} мм)
			</div>
			{measurementParts.length > 0 && (
				<div className="font-mono tabular-nums text-[var(--ink)]">
					{measurementParts.join(" · ")}
				</div>
			)}
			<div className="text-[var(--ink-muted)] leading-tight">
				Плотность кости уточните по срезу.
			</div>
		</div>
	);
};
