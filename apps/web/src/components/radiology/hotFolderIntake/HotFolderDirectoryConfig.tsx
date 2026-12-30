import React from "react";
import { Clock, RefreshCw } from "lucide-react";
import type { HotFolderDirectoryConfigProps, HotFolderSource } from "./types";
import { DenteButton, DenteSelect } from "../../ui";

const HOT_FOLDER_SOURCE_OPTIONS: ReadonlyArray<{ readonly value: HotFolderSource; readonly label: string }> = [
	{ value: "all", label: "Все источники рентгена" },
	{ value: "fresh_15m", label: "Свежие снимки (<15 минут)" },
	{ value: "ezdent", label: "Vatech EzDent-i (Auto-Export)" },
	{ value: "romexis", label: "Planmeca Romexis (Exchange)" },
	{ value: "sidexis", label: "Dentsply Sirona Sidexis 4" },
	{ value: "carestream", label: "Carestream CS Imaging" },
	{ value: "dicom_network", label: "Область загрузки снимка (локальный файл)" },
];

export const HotFolderDirectoryConfig: React.FC<HotFolderDirectoryConfigProps> = ({
	filteredItemsCount,
	totalItemsCount,
	activeSourceFilter,
	isScanning,
	onSourceFilterChange,
	onRescanFolder,
	freshCount,
}) => {
	return (
		<div className="hfi-left-header">
			<div className="hfi-folder-status-bar">
				<div
					className="hfi-folder-status-indicator"
					title="Работает параллельно с Vatech EzDent-i, Carestream, Romexis без конфликта за USB"
				>
					<span className="hfi-status-pulse-dot" />
					<span>Папка ({filteredItemsCount})</span>
				</div>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onRescanFolder}
					className="hfi-rescan-btn [&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-2"
					data-testid="hfi-rescan-btn"
					title="Обновить каталог автозахвата снимков"
					leftIcon={<RefreshCw className={`w-3 h-3 ${isScanning ? "animate-spin text-[var(--palette-teal-300)]" : ""}`} />}
				>
					<span>{isScanning ? "Поиск..." : "Обновить"}</span>
				</DenteButton>
			</div>

			<DenteSelect
				value={activeSourceFilter}
				options={HOT_FOLDER_SOURCE_OPTIONS}
				onChange={(val) => {
					const matched = HOT_FOLDER_SOURCE_OPTIONS.find((opt) => opt.value === val);
					if (matched) onSourceFilterChange(matched.value);
				}}
				testId="hfi-source-filter-select"
				ariaLabel="Фильтр по источнику рентгена"
			/>

			{/* Quick filter chips for fresh shots (< 15 mins) */}
			<div className="hfi-fdi-quick-presets" style={{ marginTop: "0.25rem" }}>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSourceFilterChange("all")}
					className={`hfi-fdi-quick-chip [&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-2 [&.dente-ui-btn]:text-[11px] ${activeSourceFilter === "all" ? "active" : ""}`}
					data-testid="hfi-filter-all-btn"
				>
					Все ({totalItemsCount})
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSourceFilterChange("fresh_15m")}
					className={`hfi-fdi-quick-chip [&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-1.5 [&.dente-ui-btn]:text-[11px] ${activeSourceFilter === "fresh_15m" ? "active" : ""}`}
					data-testid="hfi-filter-fresh-btn"
					title="Свежие снимки за последние 15 минут"
					leftIcon={<Clock className="w-3 h-3 shrink-0" />}
				>
					<span>Свежие ({freshCount})</span>
				</DenteButton>
			</div>
		</div>
	);
};
