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
		<div className="flex flex-col gap-4 w-full min-w-0">
			<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] p-4">
				<div className="flex items-center gap-3 min-w-0 flex-1 basis-[280px]">
					<div className="w-10 h-10 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
						<Database className="w-5 h-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
					</div>
					<div className="min-w-0">
						<h2 className="m-0 text-base font-semibold leading-snug text-[var(--ink)]">
							Нормы расхода материалов по процедурам
						</h2>
						<p className="m-0 mt-0.5 text-xs leading-relaxed text-[var(--ink-muted)]">
							Нормы автоматического списания расходников со склада при завершении приёма
						</p>
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-2 shrink-0 max-sm:w-full">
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
						className="shrink-0"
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
						className="shrink-0"
					>
						{isSeeding ? "Загружаем..." : "Типовые нормы"}
					</DenteButton>

					<DenteButton
						variant="primary"
						size="md"
						leftIcon={<Plus strokeWidth={1.75} />}
						onClick={onOpenAddModal}
						className="max-sm:w-full"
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
		</div>
	);
}
