import type React from "react";
import { BarChart3, RefreshCw, X } from "lucide-react";
import { countLabel } from "../../../../lib/russianPlural";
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

const PERIOD_BUTTONS: Array<{
	value: ManagerialPnlPeriodPreset;
	label: string;
	shortLabel: string;
}> = [
	{ value: "current_month", label: "Текущий месяц", shortLabel: "Месяц" },
	{ value: "prev_month", label: "Прошлый месяц", shortLabel: "Прошлый" },
	{ value: "quarter", label: "Квартал", shortLabel: "Квартал" },
	{ value: "year", label: "Год", shortLabel: "Год" },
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
			? `${countLabel(cashBoxCount, "касса", "кассы", "касс")} · ${countLabel(expenseCount ?? 0, "статья расходов", "статьи расходов", "статей расходов")}`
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

			<div className="pnl-header-period">
				<DenteSegmented
					size="sm"
					className="w-full md:w-auto max-md:[&_[role=tab]]:flex-1 max-md:[&_[role=tab]]:min-w-0 max-md:[&_[role=tab]]:min-h-[44px] max-md:[&_[role=tab]]:px-2"
					value={periodPreset}
					onChange={onSetPeriodPreset}
					options={PERIOD_BUTTONS}
					ariaLabel="Период отчёта"
				/>
			</div>

			<div className="pnl-header-utils">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					clinicalAutonomy
					onClick={() => {
						if (!loading) onRefresh();
					}}
					title="Обновить расчёт"
					aria-label="Обновить расчёт"
					className="!w-8 !h-8 max-md:!w-11 max-md:!h-11 !p-0"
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
					className="!w-8 !h-8 max-md:!w-11 max-md:!h-11 !p-0"
				>
					<X className="w-4 h-4 shrink-0" aria-hidden="true" />
				</DenteButton>
			</div>
		</div>
	);
};
