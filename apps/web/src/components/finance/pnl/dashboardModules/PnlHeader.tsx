import type React from "react";
import { BarChart3, RefreshCw, X } from "lucide-react";
import { DenteBadge, DenteButton, DenteSegmented } from "../../../ui";
import type { ManagerialPnlPeriodPreset } from "../useManagerialPnl";

export interface PnlHeaderProps {
	readonly periodPreset: ManagerialPnlPeriodPreset;
	readonly onSetPeriodPreset: (preset: ManagerialPnlPeriodPreset) => void;
	readonly onRefresh: () => void;
	readonly onClose: () => void;
	readonly loading: boolean;
	readonly cashBoxCount?: number | undefined;
	readonly expenseCount?: number | undefined;
}

const PERIOD_BUTTONS: Array<{ value: ManagerialPnlPeriodPreset; label: string }> = [
	{ value: "current_month", label: "Текущий месяц" },
	{ value: "prev_month", label: "Прошлый месяц" },
	{ value: "quarter", label: "Квартал" },
	{ value: "year", label: "Год" },
];

export const PnlHeader: React.FC<PnlHeaderProps> = ({
	periodPreset,
	onSetPeriodPreset,
	onRefresh,
	onClose,
	loading,
	cashBoxCount,
	expenseCount,
}) => {
	const badgeText =
		cashBoxCount !== undefined
			? `${cashBoxCount} касс · ${expenseCount ?? 0} статей расходов`
			: "Управленческий учёт";

	return (
		<div className="pnl-header">
			<div className="pnl-header-title-box">
				<h2 className="pnl-title">
					<BarChart3 className="w-4 h-4 pnl-title-icon shrink-0" aria-hidden="true" />
					<span>Управленческий отчёт P&L (Прибыли и убытки)</span>
				</h2>
				<div className="hidden xl:inline-flex">
					<DenteBadge tone="neutral">{badgeText}</DenteBadge>
				</div>
			</div>

			<div className="pnl-header-actions">
				<DenteSegmented
					size="sm"
					value={periodPreset}
					onChange={onSetPeriodPreset}
					options={PERIOD_BUTTONS}
					ariaLabel="Период отчёта"
				/>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onRefresh}
					disabled={loading}
					title="Обновить расчёт"
					aria-label="Обновить расчёт"
					className="!w-8 !h-8 !p-0"
				>
					<RefreshCw className={`w-3.5 h-3.5 shrink-0 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClose}
					title="Закрыть"
					aria-label="Закрыть"
					className="!w-8 !h-8 !p-0"
				>
					<X className="w-4 h-4 shrink-0" aria-hidden="true" />
				</DenteButton>
			</div>
		</div>
	);
};
