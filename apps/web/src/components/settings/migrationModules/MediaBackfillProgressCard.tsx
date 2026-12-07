/**
 * apps/web/src/components/settings/migrationModules/MediaBackfillProgressCard.tsx
 *
 * Карточка ночного фонового переноса снимков, КТ и документов из прошлой клиники
 * с разделением на свежие (14 дней) и глубокий архив + пауза/возобновление.
 */

import type { MediaBackfillStatus } from "@dental/shared";
import { Image, Pause, Play, RefreshCw } from "lucide-react";
import React, { useState } from "react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteSelect,
	DenteStatusBanner,
	type DenteBadgeTone,
	type DenteSelectOption,
} from "../../ui";
import type { MediaBackfillJob, MediaBackfillMode } from "./migrationM7Api";
import { formatBytes } from "./migrationWizardTypes";

export interface MediaBackfillProgressCardProps {
	readonly job: MediaBackfillJob | null;
	readonly loading: boolean;
	readonly error: string | null;
	readonly onStartBackfill: (params: {
		mode: MediaBackfillMode;
		hotWindowDays: number;
		nightWindowStartHour: number;
		nightWindowEndHour: number;
		maxThroughputKbps: number;
	}) => void;
	readonly onTogglePause: () => void;
	readonly onRefresh: () => void;
}

const BACKFILL_MODE_OPTIONS: readonly DenteSelectOption[] = [
	{ value: "night_window", label: "Ночное окно (22:00 – 07:00, не мешает приёму)" },
	{ value: "hot_14d_only", label: "Сначала свежие снимки за 14 дней" },
	{ value: "continuous_throttled", label: "Непрерывно с ограничением нагрузки на сеть" },
];

const STATUS_META: Readonly<
	Record<MediaBackfillStatus, { label: string; tone: DenteBadgeTone }>
> = {
	queued: { label: "В очереди на запуск", tone: "neutral" },
	running_hot: { label: "Перенос актуальных снимков", tone: "info" },
	running_cold: { label: "Перенос глубокого архива", tone: "info" },
	paused_business_hours: { label: "Пауза на рабочие часы", tone: "warning" },
	paused_manual: { label: "Поставлен на паузу", tone: "warning" },
	completed: { label: "Архив перенесён полностью", tone: "success" },
	failed: { label: "Остановлен из-за ошибки", tone: "danger" },
};

function isBackfillMode(value: string): value is MediaBackfillMode {
	return (
		value === "hot_14d_only" ||
		value === "night_window" ||
		value === "continuous_throttled"
	);
}

function calcPercent(copied: number, total: number): number {
	if (total <= 0) return copied > 0 ? 100 : 0;
	return Math.min(100, Math.round((copied / total) * 100));
}

export const MediaBackfillProgressCard: React.FC<MediaBackfillProgressCardProps> = ({
	job,
	loading,
	error,
	onStartBackfill,
	onTogglePause,
	onRefresh,
}) => {
	const [selectedMode, setSelectedMode] = useState<MediaBackfillMode>("night_window");

	const isPaused =
		job?.status === "paused_manual" || job?.status === "paused_business_hours";
	const isTerminal = job?.status === "completed" || job?.status === "failed";
	const hotPct = job ? calcPercent(job.hotCopiedFiles, job.hotTotalFiles) : 0;
	const coldPct = job ? calcPercent(job.coldCopiedFiles, job.coldTotalFiles) : 0;
	const statusInfo = job ? STATUS_META[job.status] : null;

	return (
		<DenteCard
			title="Фоновый перенос снимков и документов"
			subtitle="Сначала загружаются снимки для ближайших приёмов, затем остальной архив в тихом ночном режиме"
		>
			<div className="space-y-3" data-testid="m7-media-archive-card">
				{statusInfo && (
					<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--paper-soft)] px-3 py-2">
						<span className="text-xs font-medium text-[var(--ink-2)]">
							Статус фоновой загрузки
						</span>
						<DenteBadge tone={statusInfo.tone}>{statusInfo.label}</DenteBadge>
					</div>
				)}
				{error && <DenteStatusBanner tone="warning" message={error} />}

				{!job ? (
					<div className="flex flex-col sm:flex-row sm:items-end gap-3">
						<div className="flex-1 min-w-0">
							<DenteSelect
								label="Режим загрузки файлов архива"
								options={BACKFILL_MODE_OPTIONS}
								value={selectedMode}
								onChange={(val) => {
									if (isBackfillMode(val)) setSelectedMode(val);
								}}
								testId="m7-media-mode-select"
							/>
						</div>
						<DenteButton
							variant="secondary"
							size="md"
							leftIcon={<Image className="w-4 h-4" />}
							loading={loading}
							onClick={() =>
								onStartBackfill({
									mode: selectedMode,
									hotWindowDays: 14,
									nightWindowStartHour: 22,
									nightWindowEndHour: 7,
									maxThroughputKbps: 4096,
								})
							}
							data-testid="m7-start-media-backfill-btn"
						>
							Запустить перенос снимков
						</DenteButton>
					</div>
				) : (
					<div className="space-y-3">
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
							<div className="rounded-lg bg-[var(--paper-soft)] p-3 space-y-1.5">
								<div className="flex items-center justify-between text-xs">
									<span className="font-semibold text-[var(--ink-2)]">
										Актуальные ({job.hotWindowDays} дн.)
									</span>
									<span className="tabular-nums text-[var(--muted)]">
										{job.hotCopiedFiles} из {job.hotTotalFiles} ({hotPct}%)
									</span>
								</div>
								<div className="h-2 rounded-full bg-[var(--line)] overflow-hidden">
									<div
										className="h-full rounded-full bg-[var(--primary)] transition-all"
										style={{ width: `${hotPct}%` }}
									/>
								</div>
							</div>

							<div className="rounded-lg bg-[var(--paper-soft)] p-3 space-y-1.5">
								<div className="flex items-center justify-between text-xs">
									<span className="font-semibold text-[var(--ink-2)]">
										Глубокий архив
									</span>
									<span className="tabular-nums text-[var(--muted)]">
										{job.coldCopiedFiles} из {job.coldTotalFiles} ({coldPct}%)
									</span>
								</div>
								<div className="h-2 rounded-full bg-[var(--line)] overflow-hidden">
									<div
										className="h-full rounded-full bg-[var(--primary)] transition-all"
										style={{ width: `${coldPct}%` }}
									/>
								</div>
							</div>
						</div>

						{job.lastError && (
							<DenteStatusBanner tone="warning" message={job.lastError} />
						)}

						<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
							<span>
								Перенесено: <strong className="text-[var(--ink)]">{formatBytes(job.totalBytesCopied)}</strong>
								{" · "}
								Окно: {String(job.nightWindowStartHour).padStart(2, "0")}:00–
								{String(job.nightWindowEndHour).padStart(2, "0")}:00
							</span>

							<div className="flex items-center gap-2">
								{!isTerminal && (
									<DenteButton
										variant="secondary"
										size="sm"
										leftIcon={
											isPaused ? (
												<Play className="w-3.5 h-3.5" />
											) : (
												<Pause className="w-3.5 h-3.5" />
											)
										}
										loading={loading}
										onClick={onTogglePause}
										data-testid="m7-media-toggle-pause-btn"
									>
										{isPaused ? "Возобновить перенос" : "Поставить на паузу"}
									</DenteButton>
								)}
								<DenteButton
									variant="ghost"
									size="sm"
									leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
									disabled={loading}
									onClick={onRefresh}
									data-testid="m7-media-refresh-btn"
								>
									Обновить
								</DenteButton>
							</div>
						</div>
					</div>
				)}
			</div>
		</DenteCard>
	);
};

export default MediaBackfillProgressCard;
