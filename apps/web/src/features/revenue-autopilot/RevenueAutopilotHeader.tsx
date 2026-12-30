import React from "react";
import { Pause, Play, RefreshCw, Sparkles, Zap } from "lucide-react";
import { DenteBadge, DenteButton, DenteSegmented } from "../../components/ui";
import {
	resolveAutopilotMasterStatus,
	type CockpitPeriod,
} from "./revenueAutopilotContracts";

export interface RevenueAutopilotHeaderProps {
	readonly period: CockpitPeriod;
	readonly onPeriodChange: (period: CockpitPeriod) => void;
	readonly masterEnabled: boolean;
	readonly quietHoursStart: string;
	readonly quietHoursEnd: string;
	readonly isTogglingMaster: boolean;
	readonly isRefreshing: boolean;
	readonly isRunningGrowthTick?: boolean | undefined;
	readonly onToggleMaster: () => void;
	readonly onRefresh: () => void;
	readonly onRunGrowthTick?: (() => void) | undefined;
}

export const RevenueAutopilotHeader: React.FC<RevenueAutopilotHeaderProps> = ({
	period,
	onPeriodChange,
	masterEnabled,
	quietHoursStart,
	quietHoursEnd,
	isTogglingMaster,
	isRefreshing,
	isRunningGrowthTick = false,
	onToggleMaster,
	onRefresh,
	onRunGrowthTick,
}) => {
	const statusInfo = resolveAutopilotMasterStatus({
		masterEnabled,
		quietHoursStart,
		quietHoursEnd,
	});

	return (
		<header
			className="dente-autopilot-header"
			data-testid="revenue-autopilot-header"
		>
			<div className="flex items-center gap-3 min-w-0">
				<div className="w-9 h-9 rounded-xl bg-[var(--teal-surface)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
					<Zap className="w-4 h-4" aria-hidden="true" />
				</div>
				<div className="min-w-0">
					<div className="flex items-center gap-2 flex-wrap">
						<h1 className="m-0 text-base sm:text-lg font-semibold text-[var(--ink)] leading-tight">
							Автопилот выручки
						</h1>
						<span data-testid="autopilot-master-status-badge">
							<DenteBadge tone={statusInfo.tone}>
								{statusInfo.label}
							</DenteBadge>
						</span>
					</div>
					<p className="m-0 mt-0.5 text-xs text-[var(--ink-muted)] hidden sm:block">
						Возврат пациентов, заполнение отменённых окон и контроль качества приёма
					</p>
				</div>
			</div>

			<div className="flex flex-wrap items-center gap-2 shrink-0 max-md:w-full max-md:justify-between">
				<DenteSegmented<CockpitPeriod>
					size="sm"
					ariaLabel="Период статистики автопилота"
					value={period}
					onChange={onPeriodChange}
					options={[
						{ value: "7d", label: "7 дней", shortLabel: "7д", testId: "autopilot-period-7d" },
						{ value: "30d", label: "30 дней", shortLabel: "30д", testId: "autopilot-period-30d" },
						{ value: "90d", label: "90 дней", shortLabel: "90д", testId: "autopilot-period-90d" },
					]}
				/>

				<div className="flex flex-wrap items-center gap-2 shrink-0 max-sm:w-full">
					{onRunGrowthTick ? (
						<DenteButton
							variant="secondary"
							size="md"
							type="button"
							loading={isRunningGrowthTick}
							onClick={onRunGrowthTick}
							aria-label="Запустить проверку сценариев автопилота"
							title="Проверить осмотры, дни рождения, справки и передачи пациентов"
							data-testid="autopilot-run-growth-tick-btn"
							leftIcon={<Sparkles className="w-4 h-4" aria-hidden="true" />}
						>
							<span className="sm:hidden">Сценарии</span>
							<span className="hidden sm:inline">Проверить сценарии</span>
						</DenteButton>
					) : null}

					<DenteButton
						variant="secondary"
						size="md"
						type="button"
						loading={isRefreshing}
						onClick={onRefresh}
						aria-label="Обновить данные автопилота"
						title="Обновить показатели"
						data-testid="autopilot-refresh-btn"
						className="max-sm:w-11 max-sm:px-0 max-sm:gap-0"
						leftIcon={<RefreshCw className="w-4 h-4" aria-hidden="true" />}
					>
						<span className="hidden sm:inline">Обновить</span>
					</DenteButton>

					{masterEnabled ? (
						<DenteButton
							variant="secondary"
							size="md"
							type="button"
							loading={isTogglingMaster}
							onClick={onToggleMaster}
							aria-pressed={true}
							data-testid="autopilot-master-toggle-btn"
							leftIcon={<Pause className="w-4 h-4" aria-hidden="true" />}
						>
							Автопилот активен
						</DenteButton>
					) : (
						<DenteButton
							variant="primary"
							size="md"
							type="button"
							loading={isTogglingMaster}
							onClick={onToggleMaster}
							aria-pressed={false}
							data-testid="autopilot-master-toggle-btn"
							leftIcon={<Play className="w-4 h-4" aria-hidden="true" />}
						>
							Включить автопилот
						</DenteButton>
					)}
				</div>
			</div>
		</header>
	);
};
