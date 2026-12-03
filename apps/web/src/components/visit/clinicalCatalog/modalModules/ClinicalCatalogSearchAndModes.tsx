import { Activity, FileText, Layers, Search, X } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface ClinicalCatalogSearchAndModesProps {
	searchQuery: string;
	setSearchQuery: (query: string) => void;
	viewMode: "procedures" | "chunks" | "diagnoses";
	setViewMode: (mode: "procedures" | "chunks" | "diagnoses") => void;
	proceduresCount: number;
	chunksCount: number;
	diagnosesCount: number;
	stacked?: boolean | undefined;
}

export function ClinicalCatalogSearchAndModes({
	searchQuery,
	setSearchQuery,
	viewMode,
	setViewMode,
	proceduresCount,
	chunksCount,
	diagnosesCount,
	stacked = false,
}: ClinicalCatalogSearchAndModesProps) {
	return (
		<div
			className={`p-3 border-b border-[var(--glass-border)] bg-[var(--paper)] flex flex-col ${
				stacked ? "items-stretch" : "sm:flex-row items-stretch sm:items-center"
			} justify-between gap-2.5 shrink-0`}
		>
			<div className={`dente-search-wrap ${stacked ? "w-full shrink-0" : "w-full sm:flex-1"}`}>
				<Search size={15} className="dente-search-icon" />
				<input
					type="text"
					value={searchQuery}
					onChange={(e) => setSearchQuery(e.target.value)}
					placeholder="Поиск по процедуре, МКБ-10, материалу или симптому (например: кариес, пульпит, виниры)..."
					className="dente-search-input"
					autoFocus
					data-testid="input-search-protocols"
				/>
				{searchQuery && (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setSearchQuery("")}
						className="dente-search-clear w-7 h-7 px-0"
						aria-label="Очистить поиск"
					>
						<X className="w-3.5 h-3.5 shrink-0" />
					</DenteButton>
				)}
			</div>

			<div className="dente-segmented-bar w-full shrink-0">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setViewMode("procedures")}
					className={`dente-segmented-item ${stacked ? "flex-1 justify-center !px-2 !text-xs" : ""} ${viewMode === "procedures" ? "active" : ""}`}
					title={`Процедуры (${proceduresCount})`}
					data-testid="btn-view-mode-procedures"
					leftIcon={<Layers className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>{stacked ? "Процедуры" : `Процедуры (${proceduresCount})`}</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setViewMode("chunks")}
					className={`dente-segmented-item ${stacked ? "flex-1 justify-center !px-2 !text-xs" : ""} ${viewMode === "chunks" ? "active" : ""}`}
					title={`Все блоки (${chunksCount})`}
					data-testid="btn-view-mode-chunks"
					leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>{stacked ? "Блоки" : `Все блоки (${chunksCount})`}</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setViewMode("diagnoses")}
					className={`dente-segmented-item ${stacked ? "flex-1 justify-center !px-2 !text-xs" : ""} ${viewMode === "diagnoses" ? "active" : ""}`}
					title={`МКБ-10 (${diagnosesCount})`}
					data-testid="btn-view-mode-diagnoses"
					leftIcon={<Activity className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>{stacked ? "МКБ-10" : `МКБ-10 (${diagnosesCount})`}</span>
				</DenteButton>
			</div>
		</div>
	);
}
