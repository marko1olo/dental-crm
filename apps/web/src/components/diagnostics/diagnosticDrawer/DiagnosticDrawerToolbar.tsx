import React from "react";
import { Search, Trash2, Download } from "lucide-react";
import type { LogLevel } from "@dental/shared";
import type { TabKind } from "./diagnosticDrawerTypes";
import { DenteButton, DenteInput, DenteSelect } from "../../ui";

const LOG_LEVEL_FILTERS: ReadonlyArray<"ALL" | LogLevel> = ["ALL", "DEBUG", "INFO", "WARN", "ERROR", "AUDIT"];

function isLogLevelFilter(value: string): value is "ALL" | LogLevel {
	return LOG_LEVEL_FILTERS.some((level) => level === value);
}

interface DiagnosticDrawerToolbarProps {
	activeTab: TabKind;
	searchQuery: string;
	setSearchQuery: (query: string) => void;
	logLevelFilter: "ALL" | LogLevel;
	setLogLevelFilter: (level: "ALL" | LogLevel) => void;
	selectedModule: string;
	setSelectedModule: (mod: string) => void;
	availableModules: readonly string[];
	onClearLogs: () => void;
	onExportReport: () => void;
}

export const DiagnosticDrawerToolbar: React.FC<DiagnosticDrawerToolbarProps> = ({
	activeTab,
	searchQuery,
	setSearchQuery,
	logLevelFilter,
	setLogLevelFilter,
	selectedModule,
	setSelectedModule,
	availableModules,
	onClearLogs,
	onExportReport,
}) => {
	if (activeTab !== "logs" && activeTab !== "network") return null;

	return (
		<div className="dente-diagnostic-toolbar">
			<DenteInput
				containerClassName="flex-1 min-w-[180px]"
				leftIcon={<Search size={14} />}
				placeholder="Поиск по сообщениям, URL или Correlation ID..."
				value={searchQuery}
				onChange={(e) => setSearchQuery(e.target.value)}
				onClear={() => setSearchQuery("")}
			/>

			{activeTab === "logs" && (
				<div className="dente-diagnostic-filter-group">
					<div className="min-w-[140px]">
						<DenteSelect
							ariaLabel="Фильтр уровня логов"
							value={logLevelFilter}
							onChange={(val) => {
								if (isLogLevelFilter(val)) {
									setLogLevelFilter(val);
								}
							}}
							options={[
								{ value: "ALL", label: "Все уровни" },
								{ value: "DEBUG", label: "DEBUG" },
								{ value: "INFO", label: "INFO" },
								{ value: "WARN", label: "WARN" },
								{ value: "ERROR", label: "ERROR" },
								{ value: "AUDIT", label: "AUDIT" },
							]}
						/>
					</div>

					<div className="min-w-[150px]">
						<DenteSelect
							ariaLabel="Фильтр модуля"
							value={selectedModule}
							onChange={setSelectedModule}
							options={[
								{ value: "ALL", label: "Все модули" },
								...availableModules.map((mod) => ({ value: mod, label: mod })),
							]}
						/>
					</div>
				</div>
			)}

			<div className="dente-diagnostic-filter-group">
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onClearLogs}
					title="Очистить текущие логи"
					leftIcon={<Trash2 size={14} />}
				>
					Очистить
				</DenteButton>
				<DenteButton
					variant="primary"
					size="sm"
					onClick={onExportReport}
					title="Скачать полный диагностический отчет .json"
					leftIcon={<Download size={14} />}
				>
					Экспорт .json
				</DenteButton>
			</div>
		</div>
	);
};
