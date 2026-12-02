import React from "react";
import { Loader2, Sparkles } from "lucide-react";
import { DenteButton } from "../../ui";

interface MobilePricesEmptyStateProps {
	searchQuery: string;
	onResetFilters: () => void;
	isSeeding: boolean;
	onSeedBaseline: () => void;
}

export const MobilePricesEmptyState: React.FC<MobilePricesEmptyStateProps> = ({
	searchQuery,
	onResetFilters,
	isSeeding,
	onSeedBaseline,
}) => {
	return (
		<div className="p-6 my-4 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-xs text-center flex flex-col items-center gap-3">
			<div className="w-12 h-12 rounded-full bg-[var(--teal-soft)] text-[var(--teal)] flex items-center justify-center shrink-0">
				<Sparkles size={24} />
			</div>
			<div className="flex flex-col gap-1">
				<h4 className="text-[16px] font-bold text-[var(--ink)]">
					{searchQuery ? "Ничего не найдено" : "Прейскурант услуг пуст"}
				</h4>
				<p className="text-[13px] text-[var(--muted)] leading-relaxed max-w-xs mx-auto">
					{searchQuery
						? "Проверьте поисковый запрос или сбросьте фильтры."
						: "Быстро наполните номенклатуру 30 базовыми стоматологическими услугами."}
				</p>
			</div>

			{searchQuery ? (
				<DenteButton
					type="button"
					variant="secondary"
					onClick={onResetFilters}
					className="min-h-[44px] h-11 px-4 rounded-xl text-sm font-semibold mt-1"
				>
					Сбросить фильтры
				</DenteButton>
			) : (
				<DenteButton
					type="button"
					variant="primary"
					size="lg"
					disabled={isSeeding}
					onClick={() => {
						if (!isSeeding) onSeedBaseline();
					}}
					className="w-full min-h-[44px] h-11 px-4 rounded-xl text-sm font-bold shadow-xs gap-2 mt-1"
					data-testid="btn-mobile-seed-baseline"
				>
					{isSeeding ? (
						<Loader2 className="w-4 h-4 shrink-0 animate-spin" />
					) : (
						<Sparkles className="w-4 h-4 shrink-0" />
					)}
					<span>
						{isSeeding ? "Наполнение каталога..." : "Заполнить прейскурант (30 услуг)"}
					</span>
				</DenteButton>
			)}
		</div>
	);
};
