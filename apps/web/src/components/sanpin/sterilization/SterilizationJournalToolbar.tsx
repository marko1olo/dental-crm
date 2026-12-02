/**
 * apps/web/src/components/sterilization/SterilizationJournalToolbar.tsx
 *
 * Верхний тулбар таблицы: поиск, селектор аппарата ЦСО, быстрые кнопки смены и печати.
 * Мандат 8b: строго <= 120 строк.
 */

import React from "react";
import { Download, Plus, Printer, Search, Sparkles } from "lucide-react";
import { DenteButton, DenteCard, DenteInput, DenteSelect } from "../../ui/index.js";

export interface SterilizationJournalToolbarProps {
	readonly searchQuery: string;
	readonly onSearchQueryChange: (query: string) => void;
	readonly selectedDevice: string;
	readonly onSelectedDeviceChange: (dev: string) => void;
	readonly onQuickBatchShift?: (() => void) | undefined;
	readonly onOpenNewCycle?: (() => void) | undefined;
	readonly onPrintJournal?: (() => void) | undefined;
	readonly onExportCsv?: (() => void) | undefined;
	readonly isAutofilling?: boolean | undefined;
}

export function SterilizationJournalToolbar({
	searchQuery,
	onSearchQueryChange,
	selectedDevice,
	onSelectedDeviceChange,
	onQuickBatchShift,
	onOpenNewCycle,
	onPrintJournal,
	onExportCsv,
	isAutofilling = false,
}: SterilizationJournalToolbarProps) {
	return (
		<DenteCard padding="sm" className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
			<div className="flex items-center gap-2.5 flex-1 min-w-0">
				<DenteInput
					type="text"
					placeholder="Поиск по циклу, аппарату, наборам..."
					value={searchQuery}
					onChange={(e) => onSearchQueryChange(e.target.value)}
					onClear={searchQuery ? () => onSearchQueryChange("") : undefined}
					leftIcon={<Search className="w-4 h-4" />}
					containerClassName="flex-1 min-w-[180px] max-w-sm"
					data-testid="sterilization-journal-search-input"
				/>
				<DenteSelect
					value={selectedDevice}
					onChange={onSelectedDeviceChange}
					className="w-52 shrink-0"
					testId="sterilization-journal-device-filter"
					options={[
						{ value: "all", label: "Все аппараты ЦСО" },
						{ value: "АК-01", label: "АК-01 • Основной автоклав" },
						{ value: "АК-02", label: "АК-02 • Автоклав (17 л)" },
					]}
				/>
			</div>
			<div className="flex items-center gap-2 flex-wrap shrink-0">
				{onQuickBatchShift && (
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						onClick={onQuickBatchShift}
						loading={isAutofilling}
						leftIcon={<Sparkles className="w-4 h-4" />}
						data-testid="sterilization-journal-quick-shift-btn"
					>
						Сдать смену ЦСО
					</DenteButton>
				)}
				{onOpenNewCycle && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onOpenNewCycle}
						leftIcon={<Plus className="w-4 h-4" />}
						data-testid="sterilization-journal-new-cycle-btn"
					>
						Новый цикл
					</DenteButton>
				)}
				{onPrintJournal && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onPrintJournal}
						leftIcon={<Printer className="w-4 h-4" />}
					>
						Печать
					</DenteButton>
				)}
				{onExportCsv && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onExportCsv}
						leftIcon={<Download className="w-4 h-4" />}
					>
						CSV
					</DenteButton>
				)}
			</div>
		</DenteCard>
	);
}
