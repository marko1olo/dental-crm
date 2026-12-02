import React from "react";
import { Download, Printer, Save, Search } from "lucide-react";
import { DenteButton, DenteInput } from "../../ui/index.js";

export interface RetroactiveBatchControlBarProps {
	readonly searchQuery: string;
	readonly setSearchQuery: (q: string) => void;
	readonly filterOnlyWorkdays: boolean;
	readonly setFilterOnlyWorkdays: (f: boolean) => void;
	readonly isLoggingDayCycle: boolean;
	readonly onRecordDayAutoclaveCycle: () => void;
	readonly isSaving: boolean;
	readonly onSaveToRegisters: () => void;
	readonly onPrintDossier: () => void;
	readonly onExportCsv: () => void;
	readonly onExportScheduleSyncCsv: () => void;
	readonly isModal: boolean;
}

export function RetroactiveBatchControlBar({
	searchQuery, setSearchQuery, filterOnlyWorkdays, setFilterOnlyWorkdays,
	isLoggingDayCycle, onRecordDayAutoclaveCycle, isSaving, onSaveToRegisters,
	onPrintDossier, onExportCsv, onExportScheduleSyncCsv, isModal,
}: RetroactiveBatchControlBarProps) {
	return (
		<div className="sanpin-control-bar">
			<div className="flex items-center gap-2.5 flex-wrap">
				<DenteInput
					type="text"
					value={searchQuery}
					onChange={(e) => setSearchQuery(e.target.value)}
					placeholder="Поиск по дате, кабинету..."
					leftIcon={<Search className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
					containerClassName="min-w-[220px]"
				/>

				<label className="flex items-center gap-1.5 text-sm cursor-pointer select-none font-medium text-[var(--ink)]">
					<input
						type="checkbox"
						checked={filterOnlyWorkdays}
						onChange={(e) => setFilterOnlyWorkdays(e.target.checked)}
						className="w-4 h-4 cursor-pointer accent-[var(--primary)]"
					/>
					Только рабочие смены
				</label>
			</div>

			<div className="flex items-center gap-2 flex-wrap">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					loading={isLoggingDayCycle}
					onClick={onRecordDayAutoclaveCycle}
					leftIcon={<Save strokeWidth={1.75} />}
					data-testid={isModal ? "modal-record-day-autoclave-cycle-btn" : "record-day-autoclave-cycle-btn"}
					title="Фиксация дневного цикла: Автоклав B-класс, 134°C, 2.1 бар, 5 мин, индикаторы 5 класса норма, списание крафт-пакетов со склада"
				>
					{isLoggingDayCycle ? "Фиксация..." : "Зафиксировать дневной цикл"}
				</DenteButton>

				<DenteButton
					type="button"
					variant="primary"
					size="md"
					loading={isSaving}
					onClick={onSaveToRegisters}
					leftIcon={<Save strokeWidth={1.75} />}
					data-testid={isModal ? "modal-save-batch-to-registers-btn" : "save-batch-to-registers-btn"}
				>
					{isSaving ? "Сохранение..." : "Сохранить в реестры клиники"}
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onPrintDossier}
					leftIcon={<Printer strokeWidth={1.75} />}
					data-testid={isModal ? "modal-print-batch-dossier-btn" : "print-batch-dossier-btn"}
				>
					Печать сшивов
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onExportCsv}
					leftIcon={<Download strokeWidth={1.75} />}
					title="Экспорт в CSV"
				>
					CSV
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onExportScheduleSyncCsv}
					leftIcon={<Download strokeWidth={1.75} />}
					title="Сводная ведомость стерилизационной нагрузки расписания (CSV)"
					data-testid="export-schedule-sanpin-sync-csv-btn"
				>
					CSV расписания
				</DenteButton>
			</div>
		</div>
	);
}
