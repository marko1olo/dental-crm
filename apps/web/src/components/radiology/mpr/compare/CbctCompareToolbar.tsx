/**
 * CbctCompareToolbar.tsx — Верхняя панель управления, полоса прогресса и предупреждения совместимости.
 */

import React from "react";
import {
	AlertTriangle,
	FolderOpen,
	GitCompareArrows,
	Info,
	Pause,
	Play,
	Square,
} from "lucide-react";
import type { VolumeCompareCheckWarning } from "../cbctVolumeCompare";
import { DenteButton, DenteProgressBar, DenteSegmented } from "../../../ui";
import {
	COMPARE_VIEW_MODE_OPTIONS,
	formatEtaRu,
	type CompareProgressSnapshot,
	type CompareRegistrationState,
	type CompareViewMode,
} from "./cbctCompareEngine";
import {
	scrubPiiText,
	type CompareExportPiiContext,
} from "./cbctCompareExport";
import { COMPARE_REGION_OPTIONS } from "./cbctCompareWorkspaceHelpers";
import type { CompareRegistrationRegion } from "./math/cbctCompareChecksAndJawShift";

export interface CbctCompareToolbarProps {
	readonly viewMode: CompareViewMode;
	readonly onChangeViewMode: (mode: CompareViewMode) => void;
	readonly registrationRegion: CompareRegistrationRegion;
	readonly onChangeRegistrationRegion: (region: CompareRegistrationRegion) => void;
	readonly hasAfterVolume: boolean;
	readonly flickerPhase: "before" | "after";
	readonly flickerPlaying: boolean;
	readonly onToggleFlickerPlaying: () => void;
	readonly onStepFlickerPhase: () => void;
	readonly regState: CompareRegistrationState;
	readonly progress: CompareProgressSnapshot | null;
	readonly compatibilityWarnings: readonly VolumeCompareCheckWarning[];
	readonly overlapWarning: string | null;
	readonly anonymize: boolean;
	readonly piiContext: CompareExportPiiContext;
	readonly onOpenPicker: () => void;
	readonly onRunRegistration: () => void;
	readonly onStopRegistration: () => void;
}

export const CbctCompareToolbar: React.FC<CbctCompareToolbarProps> = ({
	viewMode,
	onChangeViewMode,
	registrationRegion,
	onChangeRegistrationRegion,
	hasAfterVolume,
	flickerPhase,
	flickerPlaying,
	onToggleFlickerPlaying,
	onStepFlickerPhase,
	regState,
	progress,
	compatibilityWarnings,
	overlapWarning,
	anonymize,
	piiContext,
	onOpenPicker,
	onRunRegistration,
	onStopRegistration,
}) => {
	const etaLabel = formatEtaRu(progress?.etaSeconds);
	const hasWarnings = compatibilityWarnings.length > 0 || Boolean(overlapWarning);

	return (
		<>
			<div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[var(--line)] bg-[var(--paper-strong)] min-w-0 max-w-full">
				<div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
					<DenteSegmented<CompareViewMode>
						size="sm"
						value={viewMode}
						onChange={onChangeViewMode}
						ariaLabel="Режим сравнения срезов КТ"
						options={COMPARE_VIEW_MODE_OPTIONS}
						className="max-w-full"
					/>
					<DenteSegmented<CompareRegistrationRegion>
						size="sm"
						value={registrationRegion}
						onChange={onChangeRegistrationRegion}
						ariaLabel="Область совмещения"
						options={COMPARE_REGION_OPTIONS}
						className="max-w-full"
					/>
					{viewMode === "flicker" && hasAfterVolume && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							leftIcon={flickerPlaying ? <Pause /> : <Play />}
							onClick={onToggleFlickerPlaying}
							data-testid="cbct-compare-flicker-toggle-btn"
						>
							{flickerPlaying ? "Пауза" : "Чередовать"}
						</DenteButton>
					)}
					{viewMode === "flicker" && hasAfterVolume && !flickerPlaying && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onStepFlickerPhase}
							data-testid="cbct-compare-flicker-step-btn"
						>
							{flickerPhase === "before" ? "Показать «после»" : "Показать «до»"}
						</DenteButton>
					)}
				</div>

				<div className="flex flex-wrap items-center gap-2 shrink-0 max-md:w-full max-md:justify-end">
					{hasAfterVolume && regState !== "running" && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							leftIcon={<FolderOpen />}
							onClick={onOpenPicker}
							data-testid="cbct-compare-change-second-btn"
						>
							Сменить вторую КТ
						</DenteButton>
					)}
					{regState === "running" ? null : hasAfterVolume ? (
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							leftIcon={<GitCompareArrows />}
							onClick={onRunRegistration}
							data-testid="cbct-compare-align-btn"
						>
							Совместить КТ
						</DenteButton>
					) : (
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							leftIcon={<FolderOpen />}
							onClick={onOpenPicker}
							data-testid="cbct-compare-open-second-btn"
						>
							Открыть вторую КТ
						</DenteButton>
					)}
				</div>
			</div>

			{progress && (regState === "running" || regState === "aborted") && (
				<div
					data-testid="cbct-compare-progress-bar"
					className="shrink-0 flex flex-wrap items-center gap-3 px-3 py-2 border-b border-[var(--line)] bg-[var(--paper-soft)]"
				>
					<div className="flex-1 min-w-[200px]">
						<DenteProgressBar
							valuePct={progress.progressPct}
							tone={regState === "aborted" ? "warning" : "primary"}
							label={etaLabel ? `${progress.stepLabelRu} · ${etaLabel}` : progress.stepLabelRu}
							showValue
						/>
					</div>
					{regState === "running" && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							leftIcon={<Square />}
							onClick={onStopRegistration}
							data-testid="cbct-compare-progress-stop-btn"
						>
							Остановить
						</DenteButton>
					)}
				</div>
			)}

			{hasWarnings && (
				<div
					role="status"
					data-testid="cbct-compare-warnings-banner"
					className="shrink-0 px-3 py-2 border-b border-[var(--warn-fg)]/30 bg-[var(--warn-bg)]/40 space-y-1 text-xs text-[var(--ink)]"
				>
					{compatibilityWarnings.map((warn) => {
						const Icon = warn.severity === "info" ? Info : AlertTriangle;
						const safeMessage = scrubPiiText(warn.messageRu, piiContext, anonymize);
						return (
							<div
								key={warn.code}
								data-warning-code={warn.code}
								className="flex items-start gap-2"
							>
								<Icon
									className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
										warn.severity === "info" ? "text-[var(--ink-muted)]" : "text-[var(--warn-fg)]"
									}`}
								/>
								<span>{safeMessage}</span>
							</div>
						);
					})}
					{overlapWarning && (
						<div className="flex items-start gap-2">
							<AlertTriangle className="w-3.5 h-3.5 text-[var(--warn-fg)] shrink-0 mt-0.5" />
							<span>{scrubPiiText(overlapWarning, piiContext, anonymize)}</span>
						</div>
					)}
				</div>
			)}
		</>
	);
};
