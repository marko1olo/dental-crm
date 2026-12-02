import { Database, Plus, RefreshCw, Sparkles } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/index.js";
import { MaterialBomFilterBar } from "./MaterialBomFilterBar.js";
import { MaterialBomStatsCards } from "./MaterialBomStatsCards.js";
import type { MaterialBomStats } from "./materialBomTypes.js";

export interface MaterialBomHeaderStatsProps {
	readonly isLoading: boolean;
	readonly isSeeding: boolean;
	readonly stats: MaterialBomStats;
	readonly searchQuery: string;
	readonly selectedCategory: string;
	readonly onRefresh: () => void;
	readonly onSeedDefaults: () => void;
	readonly onOpenAddModal: () => void;
	readonly onSearchChange: (query: string) => void;
	readonly onCategoryChange: (category: string) => void;
}

export function MaterialBomHeaderStats({
	isLoading,
	isSeeding,
	stats,
	searchQuery,
	selectedCategory,
	onRefresh,
	onSeedDefaults,
	onOpenAddModal,
	onSearchChange,
	onCategoryChange,
}: MaterialBomHeaderStatsProps) {
	return (
		<>
			<div className="material-boms-header">
				<div className="material-boms-header-info">
					<div className="material-boms-header-icon">
						<Database size={24} strokeWidth={1.75} />
					</div>
					<div>
						<h2 className="material-boms-title">
							Нормы расхода материалов по процедурам
						</h2>
						<p className="material-boms-subtitle">
							Нормы автоматического списания расходников со склада при завершении приёма
						</p>
					</div>
				</div>

				<div className="material-boms-header-actions flex flex-wrap items-center gap-2">
					<DenteButton
						variant="secondary"
						size="md"
						loading={isLoading}
						leftIcon={<RefreshCw strokeWidth={1.75} />}
						onClick={() => {
							if (!isLoading) {
								onRefresh();
							}
						}}
						title="Обновить данные"
					>
						Обновить
					</DenteButton>

					<DenteButton
						variant="secondary"
						size="md"
						loading={isSeeding}
						leftIcon={<Sparkles strokeWidth={1.75} />}
						onClick={() => {
							if (!isSeeding) {
								onSeedDefaults();
							}
						}}
						title="Загрузить типовые клинические нормы расхода"
					>
						{isSeeding ? "Загружаем..." : "Загрузить типовые нормы"}
					</DenteButton>

					<DenteButton
						variant="primary"
						size="md"
						leftIcon={<Plus strokeWidth={1.75} />}
						onClick={onOpenAddModal}
					>
						Добавить норму
					</DenteButton>
				</div>
			</div>

			<MaterialBomStatsCards stats={stats} />

			<MaterialBomFilterBar
				searchQuery={searchQuery}
				selectedCategory={selectedCategory}
				onSearchChange={onSearchChange}
				onCategoryChange={onCategoryChange}
			/>
		</>
	);
}
