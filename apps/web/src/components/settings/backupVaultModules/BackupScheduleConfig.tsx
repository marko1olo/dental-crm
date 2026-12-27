import {
	Calendar,
	Clock,
	Play,
	ShieldCheck,
	Square,
} from "lucide-react";
import React from "react";
import {
	DEFAULT_CLINIC_TIMEZONE,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import type { AutoBackupScheduleStatus } from "../../../services/offline/offlineBackupService";
import { DenteButton, DenteSelect } from "../../ui";

export interface BackupScheduleConfigProps {
	readonly schedulerStatus: AutoBackupScheduleStatus;
	readonly schedulerIntervalMin: number;
	readonly setSchedulerIntervalMin: (v: number) => void;
	readonly handleToggleScheduler: () => void;
	readonly clinicTimezone?: string | null | undefined;
}

export const BackupScheduleConfig: React.FC<BackupScheduleConfigProps> = ({
	schedulerStatus,
	schedulerIntervalMin,
	setSchedulerIntervalMin,
	handleToggleScheduler,
	clinicTimezone,
}) => {
	const isRunning = schedulerStatus.isRunning;
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz)
			? candidateTz
			: DEFAULT_CLINIC_TIMEZONE;

	return (
		<div
			style={{
				background: "var(--paper)",
				border: "1px solid var(--line)",
				borderRadius: "12px",
				padding: "16px 20px",
				marginBottom: "16px",
			}}
			data-testid="backup-schedule-config-card"
		>
			{/* HEADER */}
			<div
				style={{
					display: "flex",
					justifyContent: "space-between",
					alignItems: "center",
					flexWrap: "wrap",
					gap: "12px",
					marginBottom: "16px",
				}}
			>
				<div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
					<div
						style={{
							width: "40px",
							height: "40px",
							borderRadius: "10px",
							background: isRunning
								? "rgba(16, 185, 129, 0.12)"
								: "rgba(13, 148, 136, 0.12)",
							color: isRunning ? "var(--ok-fg)" : "var(--teal)",
							display: "flex",
							alignItems: "center",
							justifyContent: "center",
						}}
					>
						<Clock size={20} />
					</div>
					<div>
						<h4
							style={{
								margin: 0,
								fontSize: "15px",
								fontWeight: 600,
								color: "var(--ink)",
							}}
						>
							Локальное расписание копий в браузере
						</h4>
						<p
							style={{
								margin: "3px 0 0",
								fontSize: "12.5px",
								color: "var(--muted)",
							}}
						>
							Пока эта вкладка открыта, браузер сохраняет локальные снимки очереди с выбранным интервалом.
						</p>
					</div>
				</div>

				{/* RUN/STOP BUTTON */}
				<DenteButton
					variant={isRunning ? "destructive" : "secondary"}
					onClick={handleToggleScheduler}
					className="min-h-[38px] px-4 font-semibold text-xs gap-2 touch-manipulation"
					data-testid="toggle-auto-backup-btn"
					leftIcon={isRunning ? <Square size={15} className="shrink-0" /> : <Play size={15} className="shrink-0" />}
				>
					<span>{isRunning ? "Остановить локальный таймер" : "Запустить локальный таймер"}</span>
				</DenteButton>
			</div>

			{/* CONFIG TILES GRID */}
			<div
				style={{
					display: "grid",
					gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
					gap: "12px",
					marginBottom: "16px",
				}}
			>
				{/* 1. INTERVAL */}
				<div
					style={{
						padding: "12px 14px",
						borderRadius: "8px",
						background: "var(--paper-soft)",
						border: "1px solid var(--line)",
					}}
				>
					<div
						style={{
							fontSize: "12px",
							fontWeight: 600,
							color: "var(--ink)",
							display: "flex",
							alignItems: "center",
							gap: "6px",
							marginBottom: "8px",
						}}
					>
						<Calendar size={14} color="var(--teal)" />
						<span>Интервал локальных снимков</span>
					</div>
					<DenteSelect
						ariaLabel="Интервал резервного копирования"
						testId="backup-schedule-interval-select"
						value={String(schedulerIntervalMin)}
						onChange={(val) => setSchedulerIntervalMin(Number(val))}
						disabled={isRunning}
						options={[
							{ value: "15", label: "Каждые 15 минут" },
							{ value: "30", label: "Каждые 30 минут" },
							{ value: "60", label: "Каждый 1 час (рекомендуется)" },
							{ value: "180", label: "Каждые 3 часа" },
							{ value: "360", label: "Каждые 6 часов" },
							{ value: "720", label: "Каждые 12 часов" },
							{ value: "1440", label: "1 раз в сутки (24 часа)" },
						]}
					/>
					<div className="text-[11.5px] text-[var(--muted)] mt-1.5">
						Хранится до 12 последних локальных снимков в этом браузере.
					</div>
				</div>

				{/* 2. SERVER BACKUP NOTE */}
				<div
					style={{
						padding: "12px 14px",
						borderRadius: "8px",
						background: "var(--paper-soft)",
						border: "1px solid var(--line)",
					}}
				>
					<div
						style={{
							fontSize: "12px",
							fontWeight: 600,
							color: "var(--ink)",
							display: "flex",
							alignItems: "center",
							gap: "6px",
							marginBottom: "8px",
						}}
					>
						<ShieldCheck size={14} color="var(--teal)" />
						<span>Серверное расписание клиники</span>
					</div>
					<p className="m-0 text-[12px] text-[var(--muted)] leading-relaxed">
						Ежедневное время запуска, частоту и число хранимых серверных архивов настройте в разделе «Данные и архивы → Параметры».
					</p>
				</div>
			</div>

			{/* STATUS STRIP */}
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					flexWrap: "wrap",
					gap: "8px",
					padding: "8px 12px",
					borderRadius: "6px",
					background: isRunning ? "rgba(16, 185, 129, 0.08)" : "var(--paper-soft)",
					border: isRunning ? "1px solid rgba(16, 185, 129, 0.2)" : "1px solid var(--line)",
					fontSize: "12.5px",
				}}
			>
				<div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
					<span
						style={{
							width: "8px",
							height: "8px",
							borderRadius: "50%",
							background: isRunning ? "var(--ok-fg)" : "var(--muted)",
						}}
					/>
					<span style={{ fontWeight: 600, color: "var(--ink)" }}>
						{isRunning ? "Локальный таймер активен" : "Локальный таймер остановлен"}
					</span>
					{isRunning && (
						<span style={{ color: "var(--muted)" }}>
							(интервал: {schedulerStatus.intervalMinutes} мин.)
						</span>
					)}
				</div>
				{schedulerStatus.nextScheduledRunAt && (
					<div style={{ color: "var(--muted)" }}>
						Следующий снимок:{" "}
						<strong style={{ color: "var(--ink)" }}>
							{new Date(schedulerStatus.nextScheduledRunAt).toLocaleTimeString("ru-RU", {
								hour: "2-digit",
								minute: "2-digit",
								timeZone: resolvedTz,
							})}
						</strong>
					</div>
				)}
			</div>
		</div>
	);
};
