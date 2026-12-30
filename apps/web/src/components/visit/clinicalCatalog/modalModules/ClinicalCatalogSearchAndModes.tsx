import { Activity, FileText, Layers, Search } from "lucide-react";
import { DenteButton, DenteInput } from "../../../ui";

export interface ClinicalCatalogSearchAndModesProps {
	searchQuery: string;
	setSearchQuery: (query: string) => void;
	viewMode: "procedures" | "chunks" | "diagnoses";
	setViewMode: (mode: "procedures" | "chunks" | "diagnoses") => void;
	proceduresCount: number;
	chunksCount: number;
	diagnosesCount: number;
	stacked?: boolean | undefined;
	isCatalogReady?: boolean | undefined;
	isCatalogLoading?: boolean | undefined;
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
	isCatalogReady = true,
	isCatalogLoading = false,
}: ClinicalCatalogSearchAndModesProps) {
	const showCounts = isCatalogReady && !isCatalogLoading;
	const proceduresTitle = showCounts ? `Процедуры (${proceduresCount})` : "Процедуры";
	const chunksTitle = showCounts ? `Все блоки (${chunksCount})` : "Все блоки";
	const diagnosesTitle = showCounts ? `МКБ-10 (${diagnosesCount})` : "МКБ-10";
	return (
		<div
			className={`p-3 border-b border-[var(--glass-border)] bg-[var(--paper)] flex flex-col ${
				stacked ? "items-stretch" : "sm:flex-row items-stretch sm:items-center"
			} justify-between gap-2.5 shrink-0`}
		>
			<div className={stacked ? "w-full shrink-0" : "w-full sm:flex-1"}>
				<DenteInput
					type="text"
					leftIcon={<Search size={15} />}
					value={searchQuery}
					onChange={(e) => setSearchQuery(e.target.value)}
					onClear={() => setSearchQuery("")}
					placeholder="Поиск по процедуре, МКБ-10, материалу или симптому (например: кариес, пульпит, виниры)..."
					autoFocus
					data-testid="input-search-protocols"
				/>
			</div>

			<div className="dente-segmented-bar w-full shrink-0">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setViewMode("procedures")}
					className={`dente-segmented-item ${stacked ? "flex-1 justify-center !px-2 !text-xs" : ""} ${viewMode === "procedures" ? "active" : ""}`}
					title={proceduresTitle}
					data-testid="btn-view-mode-procedures"
					leftIcon={<Layers className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>{stacked ? "Процедуры" : proceduresTitle}</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setViewMode("chunks")}
					className={`dente-segmented-item ${stacked ? "flex-1 justify-center !px-2 !text-xs" : ""} ${viewMode === "chunks" ? "active" : ""}`}
					title={chunksTitle}
					data-testid="btn-view-mode-chunks"
					leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>{stacked ? "Блоки" : chunksTitle}</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setViewMode("diagnoses")}
					className={`dente-segmented-item ${stacked ? "flex-1 justify-center !px-2 !text-xs" : ""} ${viewMode === "diagnoses" ? "active" : ""}`}
					title={diagnosesTitle}
					data-testid="btn-view-mode-diagnoses"
					leftIcon={<Activity className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>{stacked ? "МКБ-10" : diagnosesTitle}</span>
				</DenteButton>
			</div>
		</div>
	);
}
