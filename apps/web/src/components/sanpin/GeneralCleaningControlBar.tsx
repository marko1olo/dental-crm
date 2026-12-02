import type { GeneralCleaningLog } from "@dental/shared";
import { Calculator, Plus, Search } from "lucide-react";
import type React from "react";
import { DenteButton, DenteInput, DenteSegmented, DenteSelect } from "../ui/index.js";
import { GeneralCleaningOptionsMenu } from "./GeneralCleaningOptionsMenu";

export interface GeneralCleaningControlBarProps {
	readonly searchQuery: string;
	readonly setSearchQuery: (q: string) => void;
	readonly typeFilter: string;
	readonly setTypeFilter: (t: string) => void;
	readonly viewMode: "table" | "schedule";
	readonly setViewMode: (m: "table" | "schedule") => void;
	readonly onOpenDisinfectionModal: () => void;
	readonly onQuickRecordNormCleaning: () => void;
	readonly onAutopilotMonth: () => void;
	readonly isAutopilotLoading: boolean;
	readonly submitting: boolean;
	readonly logs: readonly GeneralCleaningLog[];
	readonly filteredLogs: readonly GeneralCleaningLog[];
}

export const GeneralCleaningControlBar: React.FC<GeneralCleaningControlBarProps> = ({
	searchQuery, setSearchQuery, typeFilter, setTypeFilter, viewMode, setViewMode,
	onOpenDisinfectionModal, onQuickRecordNormCleaning, onAutopilotMonth,
	isAutopilotLoading, submitting, logs, filteredLogs,
}) => {
	return (
		<div className="sanpin-control-bar">
			<div className="sanpin-filter-group">
				<DenteInput
					type="text"
					placeholder="Поиск по кабинету, дезсредству..."
					value={searchQuery}
					onChange={(e) => setSearchQuery(e.target.value)}
					onClear={searchQuery ? () => setSearchQuery("") : undefined}
					leftIcon={<Search className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
					containerClassName="min-w-[240px]"
				/>
				<DenteSelect
					value={typeFilter}
					onChange={setTypeFilter}
					ariaLabel="Фильтр вида уборки"
					options={[
						{ value: "all", label: "Все виды уборок" },
						{ value: "general", label: "Генеральные уборки" },
						{ value: "current_routine", label: "Текущая дезинфекция" },
					]}
				/>
			</div>

			<div className="flex gap-2 items-center flex-wrap">
				<DenteSegmented<"table" | "schedule">
					value={viewMode}
					onChange={setViewMode}
					options={[
						{ value: "table", label: "Таблица" },
						{ value: "schedule", label: "График (7 дн.)" },
					]}
					ariaLabel="Вид журнала уборок"
				/>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					leftIcon={<Calculator className="text-[var(--primary)]" strokeWidth={1.75} />}
					onClick={onOpenDisinfectionModal}
					title="Расчет концентрации, расхода дезраствора и график генеральной уборки"
				>
					Расчет дезсредства
				</DenteButton>

				<DenteButton
					type="button"
					variant="primary"
					size="md"
					leftIcon={<Plus strokeWidth={1.75} />}
					onClick={onQuickRecordNormCleaning}
				>
					Зафиксировать уборку
				</DenteButton>

				<GeneralCleaningOptionsMenu
					logs={logs}
					filteredLogs={filteredLogs}
					isAutopilotLoading={isAutopilotLoading}
					submitting={submitting}
					onAutopilotMonth={onAutopilotMonth}
					onQuickRecordNormCleaning={onQuickRecordNormCleaning}
				/>
			</div>
		</div>
	);
};
