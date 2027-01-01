import React from "react";
import { Activity, ExternalLink, MonitorUp, Sparkles } from "lucide-react";
import type { CtLaunchMode } from "../types";
import { DenteButton, DenteSelect } from "../../../ui";

const EXTERNAL_VIEWER_OPTIONS = [
	{ value: "radiant", label: "RadiAnt DICOM Viewer" },
	{ value: "romexis", label: "Planmeca Romexis 3D" },
	{ value: "ez3d", label: "Ez3D-i / Ez3D2009 (Vatech)" },
	{ value: "sidexis", label: "Dentsply Sirona Sidexis 4" },
	{ value: "3shape", label: "3Shape Dental System" },
	{ value: "picasso", label: "Picasso Viewer (E-WOO)" },
	{ value: "ondemand3d", label: "CyberMed OnDemand3D" },
	{ value: "icat", label: "i-CATVision" },
	{ value: "explorer", label: "Проводник папки (Windows)" },
] as const;

export interface CtSelectorLaunchModesProps {
	readonly launchMode: CtLaunchMode;
	readonly setLaunchMode: (mode: CtLaunchMode) => void;
	readonly isDesktop: boolean;
	readonly selectedViewerId: string | null;
	readonly setSelectedViewerId: (id: string | null) => void;
}

export const CtSelectorLaunchModes: React.FC<CtSelectorLaunchModesProps> = ({
	launchMode,
	setLaunchMode,
	isDesktop,
	selectedViewerId,
	setSelectedViewerId,
}) => {
	return (
		<section
			className="flex flex-col gap-2"
			data-testid="ct-selector-launch-modes"
			aria-label="Режим запуска КТ"
		>
			<div className="flex items-center justify-between">
				<span className="text-xs font-bold text-[var(--ink)]">
					Режим открытия КТ
				</span>
				<span className="text-[11px] text-[var(--muted)]">
					{launchMode === "standalone_window"
						? "Отдельное окно для второго монитора врача"
						: launchMode === "external_app"
							? "Внешний просмотрщик (Romexis, Ez3D-i, RadiAnt, 3Shape)"
							: "Встроенный просмотрщик внутри медицинской карты"}
				</span>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
				{/* Режим 1: В текущем окне CRM */}
				<DenteButton
					type="button"
					variant="secondary"
					onClick={() => setLaunchMode("crm_window")}
					data-testid="mode-crm-window"
					className={`h-auto p-3 rounded-xl justify-start items-start text-left gap-2.5 whitespace-normal shadow-none ${
						launchMode === "crm_window"
							? "border-[var(--primary)] bg-[var(--teal-surface)] hover:bg-[var(--teal-soft)] shadow-xs"
							: "bg-[var(--paper-soft)] hover:border-[var(--teal-border)] hover:bg-[var(--paper)]"
					}`}
				>
					<div
						className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
							launchMode === "crm_window"
								? "bg-[var(--primary)] text-[var(--primary-fg)]"
								: "bg-[var(--paper)] text-[var(--muted)] border border-[var(--line)]"
						}`}
					>
						<Activity size={16} className="text-current shrink-0" />
					</div>
					<div className="min-w-0">
						<strong className="block text-xs font-bold text-[var(--ink)]">
							В текущем окне CRM
						</strong>
						<span className="block text-[11px] text-[var(--muted)] leading-snug mt-0.5">
							Встроенная 3D Студия и MPR-срезы прямо в медкарте
						</span>
					</div>
				</DenteButton>

				{/* Режим 2: В отдельном окне DENTE (для 2-го монитора) */}
				<DenteButton
					type="button"
					variant="secondary"
					onClick={() => setLaunchMode("standalone_window")}
					data-testid="mode-standalone-window"
					className={`h-auto p-3 rounded-xl justify-start items-start text-left gap-2.5 whitespace-normal shadow-none ${
						launchMode === "standalone_window"
							? "border-[var(--info-border)] bg-[var(--info-bg)] hover:brightness-95 shadow-xs"
							: "bg-[var(--paper-soft)] hover:border-[var(--info-border)] hover:bg-[var(--paper)]"
					}`}
				>
					<div
						className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
							launchMode === "standalone_window"
								? "bg-[var(--info-fg)] text-[var(--paper)]"
								: "bg-[var(--paper)] text-[var(--muted)] border border-[var(--line)]"
						}`}
					>
						<MonitorUp size={16} className="text-current shrink-0" />
					</div>
					<div className="min-w-0">
						<div className="flex items-center gap-1.5">
							<strong className="text-xs font-bold text-[var(--ink)]">
								В отдельном окне
							</strong>
							<span className="text-[10px] font-semibold px-1 rounded bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-border)]">
								2-й монитор
							</span>
						</div>
						<span className="block text-[11px] text-[var(--muted)] leading-snug mt-0.5">
							Автономный полноэкранный вьюер без помех для CRM
						</span>
					</div>
				</DenteButton>

				{/* Режим 3: Внешний просмотрщик (Romexis / Ez3D / RadiAnt / 3Shape) */}
				<DenteButton
					type="button"
					variant="secondary"
					onClick={() => setLaunchMode("external_app")}
					data-testid="mode-external-app"
					className={`h-auto p-3 rounded-xl justify-start items-start text-left gap-2.5 whitespace-normal shadow-none ${
						launchMode === "external_app"
							? "border-[var(--warn-border)] bg-[var(--warn-bg)] hover:brightness-95 shadow-xs"
							: "bg-[var(--paper-soft)] hover:border-[var(--warn-border)] hover:bg-[var(--paper)]"
					}`}
				>
					<div
						className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
							launchMode === "external_app"
								? "bg-[var(--warn-fg)] text-[var(--paper)]"
								: "bg-[var(--paper)] text-[var(--muted)] border border-[var(--line)]"
						}`}
					>
						<ExternalLink size={16} className="text-current shrink-0" />
					</div>
					<div className="min-w-0">
						<div className="flex items-center gap-1.5">
							<strong className="text-xs font-bold text-[var(--ink)]">
								Внешний вьюер
							</strong>
							<span className="text-[10px] font-semibold px-1 rounded bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]">
								Romexis/Ez3D/RadiAnt
							</span>
						</div>
						<span className="block text-[11px] text-[var(--muted)] leading-snug mt-0.5">
							{isDesktop
								? "Запуск установленного внешнего просмотрщика"
								: "Доступно в приложении DENTE Desktop (.exe)"}
						</span>
					</div>
				</DenteButton>
			</div>

			{/* Выбор внешнего просмотрщика при активном external_app */}
			{launchMode === "external_app" && (
				<div className="mt-1 p-3 rounded-xl bg-[var(--warn-bg)] border border-[var(--warn-border)] flex items-center justify-between gap-3 flex-wrap text-xs">
					<div className="flex items-center gap-2">
						<span className="text-[var(--warn-fg)] inline-flex shrink-0">
							<Sparkles size={14} className="text-current shrink-0" />
						</span>
						<span className="text-[var(--ink)] font-medium">
							Программа для запуска исследования:
						</span>
					</div>
					<div className="flex items-center gap-2 min-w-[220px]">
						<DenteSelect
							value={selectedViewerId ?? ""}
							onChange={(nextId) => setSelectedViewerId(nextId || null)}
							placeholder="Выберите программу"
							options={EXTERNAL_VIEWER_OPTIONS}
							testId="select-external-ct-viewer"
							ariaLabel="Программа для запуска исследования"
						/>
					</div>
				</div>
			)}
		</section>
	);
};
