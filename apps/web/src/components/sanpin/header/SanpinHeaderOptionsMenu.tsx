import React from "react";
import {
	Download,
	FileBadge,
	FileSpreadsheet,
	Gauge,
	QrCode,
	RotateCcw,
	Sparkles,
} from "lucide-react";
import { DenteButton, DenteSegmented } from "../../ui/index.js";
import {
	printConsolidatedBinderAction,
	exportConsolidatedCsvAction,
	type FetchSanpinContext,
} from "../sanpinConsolidatedExportHelpers";

export interface SanpinHeaderOptionsMenuProps {
	readonly onClose: () => void;
	readonly autofillPeriod: "day" | "week" | "month";
	readonly setAutofillPeriod: (period: "day" | "week" | "month") => void;
	readonly onAutofillByPeriod: (period: "day" | "week" | "month") => void;
	readonly autoFilling: boolean;
	readonly onRefreshSummary: () => void;
	readonly onAutofillShift: () => void;
	readonly onOpenRetroactiveBatchModal: () => void;
	readonly onOpenKraftModal: () => void;
	readonly onOpenAutoclaveJournalModal?: () => void;
	readonly onOpenAutoclaveLogModal?: () => void;
	readonly onOpenSterilizationLogModal?: () => void;
	readonly onOpenSterilizationJournalModal?: () => void;
	readonly exportContext: FetchSanpinContext;
}

export const SanpinHeaderOptionsMenu: React.FC<SanpinHeaderOptionsMenuProps> = ({
	onClose,
	autofillPeriod,
	setAutofillPeriod,
	onAutofillByPeriod,
	autoFilling,
	onRefreshSummary,
	onAutofillShift,
	onOpenRetroactiveBatchModal,
	onOpenKraftModal,
	onOpenAutoclaveJournalModal,
	onOpenAutoclaveLogModal,
	onOpenSterilizationLogModal,
	onOpenSterilizationJournalModal,
	exportContext,
}) => {
	const handleOpenLogModal = onOpenSterilizationJournalModal || onOpenAutoclaveJournalModal || onOpenAutoclaveLogModal || onOpenSterilizationLogModal || (() => {});
	return (
		<div className="flex flex-col gap-1" role="menu">
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				fullWidth
				role="menuitem"
				className="justify-start"
				leftIcon={<RotateCcw className="text-[var(--primary)]" strokeWidth={1.75} />}
				onClick={() => { onClose(); onRefreshSummary(); }}
			>
				Обновить сводку смены
			</DenteButton>

			<div className="border-t border-[var(--line)] my-1" />
			<div className="px-2 py-0.5 text-xs font-medium text-[var(--ink-muted)]">Период автопилота</div>
			<div className="px-1 pb-1">
				<DenteSegmented<"day" | "week" | "month">
					value={autofillPeriod}
					fullWidth
					onChange={(p) => { setAutofillPeriod(p); onAutofillByPeriod(p); onClose(); }}
					options={[
						{ value: "day", label: "День" },
						{ value: "week", label: "Неделя" },
						{ value: "month", label: "Месяц" },
					]}
					ariaLabel="Период автопилота"
				/>
			</div>

			<div className="border-t border-[var(--line)] my-1" />
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				fullWidth
				role="menuitem"
				loading={autoFilling}
				className="justify-start"
				leftIcon={<Sparkles className="text-[var(--primary)]" strokeWidth={1.75} />}
				onClick={() => { onClose(); onAutofillShift(); }}
			>
				{autoFilling ? "Оформление..." : "Завершить и закрыть смену"}
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				fullWidth
				role="menuitem"
				className="justify-start"
				leftIcon={<Gauge className="text-[var(--primary)]" strokeWidth={1.75} />}
				onClick={() => { onClose(); onOpenRetroactiveBatchModal(); }}
				data-testid="open-retroactive-batch-header-btn"
			>
				Пакетное закрытие (за период)
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				fullWidth
				role="menuitem"
				className="justify-start"
				leftIcon={<FileBadge className="text-[var(--primary)]" strokeWidth={1.75} />}
				onClick={() => { onClose(); printConsolidatedBinderAction(exportContext); }}
				data-testid="print-consolidated-binder-btn"
			>
				Журнал автоклавирования
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				fullWidth
				role="menuitem"
				className="justify-start"
				leftIcon={<Download className="text-[var(--ok-fg)]" strokeWidth={1.75} />}
				onClick={() => { onClose(); exportConsolidatedCsvAction(exportContext); }}
				data-testid="export-consolidated-csv-btn"
			>
				Сводный архив (CSV)
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				fullWidth
				role="menuitem"
				className="justify-start"
				leftIcon={<QrCode className="text-[var(--primary)]" strokeWidth={1.75} />}
				onClick={() => { onClose(); onOpenKraftModal(); }}
				data-testid="open-kraft-studio-header-btn"
			>
				Маркировочный лист партии
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				fullWidth
				role="menuitem"
				className="justify-start"
				leftIcon={<FileSpreadsheet className="text-[var(--primary)]" strokeWidth={1.75} />}
				onClick={() => { onClose(); handleOpenLogModal(); }}
				data-testid="open-autoclave-log-header-btn"
			>
				Журнал работы автоклава
			</DenteButton>
		</div>
	);
};
