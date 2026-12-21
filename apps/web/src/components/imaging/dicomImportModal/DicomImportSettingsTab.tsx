/**
 * DicomImportSettingsTab.tsx — Вкладка статуса фонового демона и путей томографов (Мандат 8b <= 120 строк).
 */

import React, { useEffect, useState } from "react";
import { HardDrive, Play, Save, Square } from "lucide-react";
import type { DicomDaemonConfigInput } from "../../../services/imagingApi";
import { DenteButton, DenteCheckbox, DenteInput, DenteTextarea } from "../../ui";
import type { DicomDaemonStatus } from "./types";

interface DicomImportSettingsTabProps {
	daemonStatus: DicomDaemonStatus | null;
	isTogglingDaemon?: boolean | undefined;
	isSavingConfig?: boolean | undefined;
	onToggleDaemon?: (() => void) | undefined;
	onSaveConfig?: ((config: DicomDaemonConfigInput) => void) | undefined;
}

export const DicomImportSettingsTab: React.FC<DicomImportSettingsTabProps> = ({
	daemonStatus,
	isTogglingDaemon = false,
	isSavingConfig = false,
	onToggleDaemon,
	onSaveConfig,
}) => {
	const [watchPathsText, setWatchPathsText] = useState("");
	const [pollIntervalMinutes, setPollIntervalMinutes] = useState("15");
	const [autoUnpack, setAutoUnpack] = useState(true);

	useEffect(() => {
		const roots = daemonStatus?.watchPaths ?? daemonStatus?.activeRoots ?? [];
		setWatchPathsText(roots.join("\n"));
		if (typeof daemonStatus?.pollIntervalMinutes === "number" && daemonStatus.pollIntervalMinutes > 0) {
			setPollIntervalMinutes(String(daemonStatus.pollIntervalMinutes));
		}
		if (typeof daemonStatus?.autoUnpack === "boolean") {
			setAutoUnpack(daemonStatus.autoUnpack);
		}
	}, [daemonStatus?.activeRoots, daemonStatus?.watchPaths, daemonStatus?.pollIntervalMinutes, daemonStatus?.autoUnpack]);

	const handleSubmitConfig = (e: React.FormEvent) => {
		e.preventDefault();
		if (!onSaveConfig) return;
		const parsedPaths = watchPathsText
			.split(/\r?\n/)
			.map((line) => line.trim())
			.filter((line) => line.length > 0);
		const rawMinutes = Number.parseInt(pollIntervalMinutes, 10);
		const safeMinutes = Number.isInteger(rawMinutes) ? Math.min(1440, Math.max(1, rawMinutes)) : 15;
		onSaveConfig({
			...(parsedPaths.length > 0 ? { watchPaths: parsedPaths } : {}),
			pollIntervalMinutes: safeMinutes,
			autoUnpack,
		});
	};

	const isRunning = Boolean(daemonStatus?.isRunning);

	return (
		<div className="space-y-6">
			<div
				className="p-4 rounded-xl border space-y-3"
				style={{ background: "var(--paper, #ffffff)", borderColor: "var(--line, #e2e8f0)" }}
			>
				<div className="flex items-center justify-between gap-2 flex-wrap">
					<div className="flex items-center gap-2">
						<HardDrive className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
						<span className="font-bold text-sm">Статус службы автопоиска КТ</span>
					</div>
					<div className="flex items-center gap-2 flex-wrap">
						<span
							className={`px-2 py-0.5 rounded-full text-xs font-bold ${
								isRunning
									? "bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300"
									: "bg-gray-100 text-gray-700 dark:bg-white/10 dark:text-gray-300"
							}`}
						>
							{isRunning ? "Запущена и сканирует" : "Остановлена"}
						</span>
						{onToggleDaemon ? (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={isTogglingDaemon}
								onClick={onToggleDaemon}
								leftIcon={
									isRunning
										? <Square className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
										: <Play className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
								}
								className="max-md:min-h-[44px]"
								data-testid="btn-dicom-daemon-toggle"
							>
								<span>{isRunning ? "Остановить" : "Запустить"}</span>
							</DenteButton>
						) : null}
					</div>
				</div>

				<div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs pt-2">
					<div className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]">
						<span className="opacity-60 block">Отслеживаемых папок:</span>
						<strong className="text-sm">{daemonStatus?.activeRoots?.length ?? 0}</strong>
					</div>
					<div className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]">
						<span className="opacity-60 block">Автопривязано (&gt;85%):</span>
						<strong className="text-sm text-[var(--primary)]">{daemonStatus?.autoBoundCount ?? 0}</strong>
					</div>
					<div className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]">
						<span className="opacity-60 block">Ожидают решения:</span>
						<strong className="text-sm text-amber-600">{daemonStatus?.pendingReviewCount ?? 0}</strong>
					</div>
					<div className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]">
						<span className="opacity-60 block">Нераспознано (&lt;60%):</span>
						<strong className="text-sm opacity-80">{daemonStatus?.unassignedCount ?? 0}</strong>
					</div>
				</div>
			</div>

			<div
				className="p-4 rounded-xl border space-y-3"
				style={{ background: "var(--paper, #ffffff)", borderColor: "var(--line, #e2e8f0)" }}
			>
				<span className="font-bold text-sm block">Активные пути экспорта аппаратов:</span>
				<div className="space-y-1.5 text-xs font-mono">
					{daemonStatus?.activeRoots && daemonStatus.activeRoots.length > 0 ? (
						daemonStatus.activeRoots.map((p: string, idx: number) => (
							<div
								key={idx}
								className="p-2 rounded border border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between gap-2"
							>
								<span className="truncate">{p}</span>
								<span className="text-xs opacity-60 shrink-0">доступна</span>
							</div>
						))
					) : (
						<p className="opacity-60 italic">Стандартные папки экспорта ещё не указаны</p>
					)}
				</div>

				{onSaveConfig ? (
					<form onSubmit={handleSubmitConfig} className="pt-3 border-t border-[var(--line)] space-y-3">
						<DenteTextarea
							label="Папки для наблюдения (по одной на строку)"
							rows={2}
							value={watchPathsText}
							onChange={(e) => setWatchPathsText(e.target.value)}
							placeholder="uploads/pacs/incoming"
							className="text-xs font-mono"
						/>
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
							<DenteInput
								label="Интервал проверки, мин"
								type="number"
								min={1}
								max={1440}
								value={pollIntervalMinutes}
								onChange={(e) => setPollIntervalMinutes(e.target.value)}
							/>
							<div className="pb-1.5">
								<DenteCheckbox
									checked={autoUnpack}
									onCheckedChange={setAutoUnpack}
									label="Распаковывать архивы автоматически"
								/>
							</div>
						</div>
						<div className="flex justify-end">
							<DenteButton
								type="submit"
								variant="secondary"
								size="sm"
								loading={isSavingConfig}
								leftIcon={<Save className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
								className="max-md:min-h-[44px]"
								data-testid="btn-dicom-daemon-save-config"
							>
								<span>Сохранить настройки</span>
							</DenteButton>
						</div>
					</form>
				) : null}
			</div>
		</div>
	);
};
