/**
 * CbctInitialScoutPanel.tsx — Стартовый разбор КЛКТ 3D, пакетная ОПТГ (4–6 слоёв)
 * и фоновая нарезка поперечных срезов (4/6/9/12/16) без отрыва от работы врача.
 *
 * Первичные бейджи и предупреждения проверки строятся строго из типизированных словарей
 * (TS enum), чтобы свободный текст слабой модели никогда не попадал в основные статусы.
 * При недоступности сервера нарезки не подставляются выдуманные D2/мм — показываются
 * только реально измеренные поля среза либо честная ошибка с кнопкой «Повторить».
 */

import { AlertCircle, CheckCircle2, Layers, Loader2, ScanSearch } from "lucide-react";
import React from "react";
import { DenteButton } from "../../../ui";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import type { DentalArchCurve } from "../../dentalCurveEngine";
import {
	OPG_BATCH_RESPONSE_SCHEMA,
	SANITY_FLAG_BADGE_RU,
	SLICER_PROPOSAL_RESPONSE_SCHEMA,
	SLICE_COUNTS,
	SLICE_STEPS,
	TOOTH_PRESENCE_BADGE_RU,
	TOPOLOGY_LABELS_RU,
	buildLocalSlicerMeasurement,
	buildOpgBatchViewState,
	buildToothChipTitle,
	formatSliceCountRu,
	resolveBackgroundSlicerOutcome,
	resolveSanityFlagBadges,
	type BackgroundSlicerOutcome,
	type LocalSlicerMeasurementState,
	type OpgBatchDisplayState,
} from "./cbctInitialScoutHelpers";
import {
	CbctOpgBatchSummaryCard,
	CbctSanityReviewNotice,
	CbctSlicerOutcomeCard,
	type CbctOpgBatchSummaryCardProps,
	type CbctSanityReviewNoticeProps,
	type CbctSlicerOutcomeCardProps,
} from "./CbctScoutSanityCards";
import { useCbctInitialScoutActions } from "./useCbctInitialScoutActions";

export {
	OPG_BATCH_RESPONSE_SCHEMA,
	SANITY_FLAG_BADGE_RU,
	SLICER_PROPOSAL_RESPONSE_SCHEMA,
	TOOTH_PRESENCE_BADGE_RU,
	buildLocalSlicerMeasurement,
	buildOpgBatchViewState,
	buildToothChipTitle,
	formatSliceCountRu,
	resolveBackgroundSlicerOutcome,
	resolveSanityFlagBadges,
	CbctOpgBatchSummaryCard,
	CbctSanityReviewNotice,
	CbctSlicerOutcomeCard,
};
export type {
	BackgroundSlicerOutcome,
	CbctOpgBatchSummaryCardProps,
	CbctSanityReviewNoticeProps,
	CbctSlicerOutcomeCardProps,
	LocalSlicerMeasurementState,
	OpgBatchDisplayState,
};

export interface CbctInitialScoutPanelProps {
	readonly volume: CbctVoxelVolume | null;
	readonly studyId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly archCurve?: DentalArchCurve | undefined;
	readonly jawType?: "maxilla" | "mandible" | undefined;
	readonly activeToothFdi?: string | number | undefined;
	readonly onApplyArchCurve?: ((arch: DentalArchCurve) => void) | undefined;
	readonly onSelectTooth?: ((fdi: number) => void) | undefined;
	readonly isPrimaryAction?: boolean | undefined;
}

export const CbctInitialScoutPanel: React.FC<CbctInitialScoutPanelProps> = ({
	volume,
	studyId,
	patientId,
	archCurve,
	jawType = "mandible",
	activeToothFdi,
	onApplyArchCurve,
	onSelectTooth,
	isPrimaryAction = false,
}) => {
	const {
		isRunningScout,
		isRunningOpg,
		isRunningSlicer,
		scoutVerdict,
		scoutUsedServerVerdict,
		opgResult,
		slicerProposal,
		localSlicerMeasurement,
		statusNoticeRu,
		errorNoticeRu,
		sliceCount,
		setSliceCount,
		stepMm,
		setStepMm,
		parsedToothFdi,
		isEdentulousAny,
		canRetry,
		handleRunInitialScout,
		handleRunOpgBatch,
		handleRunBackgroundSlicer,
		handleRetryFailedAction,
	} = useCbctInitialScoutActions({
		volume,
		studyId,
		patientId,
		archCurve,
		jawType,
		activeToothFdi,
		onApplyArchCurve,
	});

	return (
		<div
			className="flex flex-col gap-2.5 p-2.5 bg-[var(--paper)] rounded-xl border border-[var(--line)] text-xs"
			data-testid="cbct-initial-scout-panel"
		>
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-1.5 min-w-0">
					<ScanSearch className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<span className="font-semibold text-[var(--ink)]">Первичный разбор КЛКТ</span>
				</div>
			</div>

			<DenteButton
				type="button"
				variant={isPrimaryAction ? "primary" : "secondary"}
				size="sm"
				disabled={!volume || isRunningScout}
				onClick={() => { void handleRunInitialScout(); }}
				className={`w-full h-9 max-md:h-11 rounded-lg max-md:rounded-xl font-semibold text-sm gap-2 shadow-xs ${
					isPrimaryAction
						? "bg-[var(--primary)] text-[var(--primary-fg)]"
						: "bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)] text-[var(--primary-text)] border border-[rgba(94,234,212,0.45)]"
				}`}
				data-testid="cbct-run-initial-scout-btn"
				leftIcon={
					isRunningScout
						? <Loader2 className="w-4 h-4 animate-spin shrink-0" />
						: <ScanSearch className="w-4 h-4 shrink-0" />
				}
			>
				<span>{isRunningScout ? "Разбираем исследование" : "Запустить первичный разбор"}</span>
			</DenteButton>

			<div className="grid grid-cols-1 gap-1.5">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					disabled={!volume || isRunningOpg}
					onClick={() => { void handleRunOpgBatch(); }}
					className="w-full h-8 max-md:h-11 rounded-lg bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)] text-[var(--ink)] border border-[var(--line)] text-xs font-medium gap-1.5"
					data-testid="cbct-run-opg-batch-btn"
					leftIcon={
						isRunningOpg
							? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
							: <Layers className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
					}
				>
					<span>{isRunningOpg ? "Проверяем слои панорамы" : "Панорамный скан (4–6 слоёв)"}</span>
				</DenteButton>
			</div>

			{errorNoticeRu && (
				<div
					role="alert"
					className="p-2 rounded-lg bg-[var(--danger-soft)] border border-[var(--danger)]/35 text-[var(--danger)] text-[11px] flex flex-col gap-1.5"
					data-testid="cbct-scout-error-notice"
				>
					<div className="flex items-start gap-1.5">
						<AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
						<span>{errorNoticeRu}</span>
					</div>
					{canRetry && (
						<div className="flex justify-end">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={handleRetryFailedAction}
								className="h-8 max-md:h-11 px-2.5 text-xs"
								data-testid="cbct-scout-retry-btn"
							>
								<span>Повторить</span>
							</DenteButton>
						</div>
					)}
				</div>
			)}

			{statusNoticeRu && (
				<div
					className="p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)] text-[11px] leading-tight flex flex-col gap-1.5"
					data-testid="cbct-scout-status-notice"
				>
					<span>{statusNoticeRu}</span>
					{!errorNoticeRu && canRetry && (
						<div className="flex justify-end">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={handleRetryFailedAction}
								className="h-7 max-md:h-11 px-2 text-[11px] text-[var(--primary-text)]"
								data-testid="cbct-scout-retry-btn"
							>
								<span>Повторить</span>
							</DenteButton>
						</div>
					)}
				</div>
			)}

			{scoutVerdict && (
				<div className="flex flex-col gap-2 p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]" data-testid="cbct-initial-scout-results">
					<div className="flex items-center justify-between gap-1">
						<span className="text-[11px] font-semibold text-[var(--ink)] flex items-center gap-1">
							<CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)] shrink-0" />
							<span>{TOPOLOGY_LABELS_RU[scoutVerdict.jawTopologyDetected] ?? "Обе челюсти"}</span>
						</span>
						{isEdentulousAny && (
							<span className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--warning-soft)] text-[var(--warning)] font-medium">
								Полная адентия
							</span>
						)}
					</div>

					{scoutUsedServerVerdict ? (
						<details className="rounded-md border border-[var(--line)] bg-[var(--paper)]/70 overflow-hidden">
							<summary className="px-2 py-1.5 max-md:min-h-[44px] flex items-center cursor-pointer select-none text-[11px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]">
								<span>Комментарий (предварительно)</span>
							</summary>
							<p className="m-0 px-2 py-1.5 border-t border-[var(--line)] text-[11px] text-[var(--ink-muted)] leading-snug">
								{scoutVerdict.clinicalSummaryRu}
							</p>
						</details>
					) : (
						<p className="text-[11px] text-[var(--ink-muted)] leading-snug">
							{scoutVerdict.clinicalSummaryRu}
						</p>
					)}

					{scoutVerdict.teeth.length > 0 && (
						<div className="flex flex-wrap gap-1" data-testid="cbct-scout-tooth-chips">
							{scoutVerdict.teeth.slice(0, 16).map((tooth) => (
								<DenteButton
									key={tooth.fdiCode}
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

					{scoutVerdict.draftTreatmentPlanCandidates.length > 0 && (
						<div className="flex flex-col gap-1 pt-1 border-t border-[var(--line)]">
							<span className="text-[10px] font-semibold text-[var(--ink-muted)]">Предварительный план</span>
							{scoutVerdict.draftTreatmentPlanCandidates.slice(0, 4).map((item, idx) => (
								<div key={`${item.titleRu}-${idx}`} className="text-[11px] text-[var(--ink)] leading-tight">
									• {item.titleRu}
								</div>
							))}
						</div>
					)}
				</div>
			)}

			{opgResult && (
				<CbctOpgBatchSummaryCard result={opgResult} onSelectTooth={onSelectTooth} />
			)}

			{/* Фоновая нарезка поперечных срезов (4/6/9/12/16) */}
			<div className="flex flex-col gap-1.5 pt-2 border-t border-[var(--line)]">
				<div className="flex items-center justify-between text-[11px]">
					<span className="font-semibold text-[var(--ink)]">
						{parsedToothFdi !== null ? `Нарезка гребня (#${parsedToothFdi})` : "Нарезка гребня"}
					</span>
					<span className="font-mono text-[10px] text-[var(--ink-muted)]">
						{formatSliceCountRu(sliceCount)} · {stepMm} мм
					</span>
				</div>

				<div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0">
					<div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]">
						{SLICE_COUNTS.map((cnt) => (
							<DenteButton
								key={cnt}
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setSliceCount(cnt)}
								className={`px-2 py-1 h-7 min-h-[28px] max-md:h-11 max-md:min-h-[44px] max-md:min-w-[44px] rounded text-xs font-mono ${
									sliceCount === cnt
										? "bg-[var(--paper)] text-[var(--primary-text)] font-semibold border border-[rgba(94,234,212,0.45)] shadow-xs"
										: "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]/70"
								}`}
								data-testid={`cbct-bg-slicer-count-${cnt}`}
							>
								{cnt}
							</DenteButton>
						))}
					</div>

					<div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]">
						{SLICE_STEPS.map((st) => (
							<DenteButton
								key={st}
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setStepMm(st)}
								className={`px-2 py-1 h-7 min-h-[28px] max-md:h-11 max-md:min-h-[44px] rounded text-xs font-mono whitespace-nowrap ${
									stepMm === st
										? "bg-[var(--paper)] text-[var(--primary-text)] font-semibold border border-[rgba(94,234,212,0.45)] shadow-xs"
										: "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]/70"
								}`}
								data-testid={`cbct-bg-slicer-step-${st}`}
							>
								{st} мм
							</DenteButton>
						))}
					</div>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					disabled={!volume || !archCurve || parsedToothFdi === null || isRunningSlicer}
					onClick={() => { void handleRunBackgroundSlicer(); }}
					className="w-full h-8 max-md:h-11 rounded-lg bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)] text-[var(--ink)] border border-[var(--line)] text-xs font-medium gap-1.5"
					data-testid="cbct-run-bg-slicer-btn"
				>
					<span>
						{isRunningSlicer
							? "Готовим срезы"
							: parsedToothFdi !== null
								? `Нарезать ${formatSliceCountRu(sliceCount)} для #${parsedToothFdi}`
								: `Нарезать ${formatSliceCountRu(sliceCount)}`}
					</span>
				</DenteButton>

				<CbctSlicerOutcomeCard
					proposal={slicerProposal}
					localMeasurement={localSlicerMeasurement}
				/>
			</div>
		</div>
	);
};
