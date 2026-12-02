import React from "react";
import { Search, Plus, Settings, Download, Printer, Sparkles } from "lucide-react";
import { DenteButton, DenteInput, DenteSegmented, DenteSelect } from "../../ui/index.js";
import type { SanPinJournalPeriod } from "./sanpinJournalTypes";

export interface SanPinJournalToolbarProps {
	readonly selectedAutoclave: string;
	readonly onSelectAutoclave: (val: string) => void;
	readonly searchQuery: string;
	readonly onSearchChange: (query: string) => void;
	readonly isAutofilling?: boolean;
	readonly onAutofillNorms?: () => void;
	readonly onPrintSterilizationLog?: (() => void) | undefined;
	readonly onExportCsv: () => void;
	readonly onOpenEquipmentModal?: (() => void) | undefined;
	readonly onOpenNewCycleModal?: (() => void) | undefined;
	readonly period?: SanPinJournalPeriod | undefined;
	readonly onPeriodChange?: ((p: SanPinJournalPeriod) => void) | undefined;
	readonly onQuickBatchNorm?: ((batchSize: number, regime: "134" | "121", cycleName?: string) => void) | undefined;
	readonly onQuickPsoNorm?: (() => void) | undefined;
}

export const SanPinJournalToolbar: React.FC<SanPinJournalToolbarProps> = ({
	selectedAutoclave, onSelectAutoclave, searchQuery, onSearchChange, onExportCsv,
	onOpenEquipmentModal, onOpenNewCycleModal, period = "day", onPeriodChange,
	onPrintSterilizationLog, onQuickBatchNorm,
}) => (
	<div className="sanpin-journal-toolbar flex items-center justify-between gap-2.5 flex-wrap p-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] max-w-full overflow-x-clip">
		<div className="flex items-center gap-2 flex-wrap">
			{onPeriodChange && (
				<DenteSegmented<SanPinJournalPeriod>
					value={period}
					onChange={onPeriodChange}
					ariaLabel="Период журнала"
					options={[
						{ value: "day", label: "Сегодня" },
						{ value: "week", label: "Неделя" },
						{ value: "month", label: "Месяц" },
					]}
				/>
			)}
			<DenteSelect
				value={selectedAutoclave}
				onChange={onSelectAutoclave}
				ariaLabel="Фильтр автоклава"
				options={[
					{ value: "all", label: "Все автоклавы" },
					{ value: "АК-01", label: "АК-01 (основной)" },
					{ value: "АК-02", label: "АК-02 (17 л)" },
				]}
			/>
		</div>

		<div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
			<DenteInput
				type="text"
				placeholder="Поиск по набору..."
				value={searchQuery}
				onChange={(e) => onSearchChange(e.target.value)}
				leftIcon={<Search className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
				containerClassName="w-full sm:w-60"
			/>
			{onQuickBatchNorm && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onQuickBatchNorm(27, "134")}
					leftIcon={<Sparkles strokeWidth={1.75} />}
					data-testid="toolbar-batch-btn"
					title="Пакетная стерилизация смены"
				>
					Пакетная стерилизация смены
				</DenteButton>
			)}
			{onOpenNewCycleModal && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onOpenNewCycleModal}
					leftIcon={<Plus strokeWidth={1.75} />}
					data-testid="start-cycle-btn"
					title="Зафиксировать цикл автоклава вручную"
				>
					Новый цикл
				</DenteButton>
			)}
			{onOpenEquipmentModal && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onOpenEquipmentModal}
					leftIcon={<Settings strokeWidth={1.75} />}
					data-testid="equipment-modal-btn"
					title="Оборудование ЦСО"
				>
					Оборудование
				</DenteButton>
			)}
			{onPrintSterilizationLog && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onPrintSterilizationLog}
					leftIcon={<Printer strokeWidth={1.75} />}
					data-testid="print-sterilization-log-btn"
					title="Печать журнала"
				>
					Печать журнала
				</DenteButton>
			)}
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onExportCsv}
				leftIcon={<Download strokeWidth={1.75} />}
				data-testid="export-csv-btn"
				title="Экспорт в CSV"
			>
				CSV
			</DenteButton>
		</div>
	</div>
);

export default SanPinJournalToolbar;
