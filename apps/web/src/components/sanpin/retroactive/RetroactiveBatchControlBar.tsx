import React from "react";
import { Download, Printer, Save, Search } from "lucide-react";
import { DenteButton, DenteCheckbox, DenteInput } from "../../ui/index.js";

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
	readonly isModal: boolean;
}

export function RetroactiveBatchControlBar({
	searchQuery, setSearchQuery, filterOnlyWorkdays, setFilterOnlyWorkdays,
	isLoggingDayCycle, onRecordDayAutoclaveCycle, isSaving, onSaveToRegisters,
	onPrintDossier, onExportCsv, isModal,
}: RetroactiveBatchControlBarProps) {
	return (
		<div className="sanpin-control-bar">
			<div className="flex items-center gap-2.5 flex-wrap">
				<DenteInput
					type="text"
					value={searchQuery}
					onChange={(e) => setSearchQuery(e.target.value)}
					placeholder="Поиск по дате или кабинету"
					leftIcon={<Search className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
					containerClassName="min-w-[220px]"
				/>

				<DenteCheckbox
					checked={filterOnlyWorkdays}
					onCheckedChange={setFilterOnlyWorkdays}
					label="Только рабочие смены"
				/>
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
					title="Записать дневной цикл автоклава B-класса (134 °C, 2,1 бар, 5 мин)"
				>
					{isLoggingDayCycle ? "Фиксируем" : "Зафиксировать дневной цикл"}
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					loading={isSaving}
					onClick={onSaveToRegisters}
					leftIcon={<Save className="text-[var(--primary-text)]" strokeWidth={1.75} />}
					data-testid={isModal ? "modal-save-batch-to-registers-btn" : "save-batch-to-registers-btn"}
				>
					{isSaving ? "Сохраняем" : "Сохранить в реестры клиники"}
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
			</div>
		</div>
	);
}
