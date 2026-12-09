import { Package } from "lucide-react";
import React from "react";
import { DenteEmptyState } from "../../ui/index.js";

export interface MobileInventoryEmptyStateProps {
	readonly searchQuery: string;
	readonly onClearSearch: () => void;
	readonly onOpenInbound?: (() => void) | undefined;
}

export const MobileInventoryEmptyState: React.FC<MobileInventoryEmptyStateProps> = ({
	searchQuery,
	onClearSearch,
	onOpenInbound,
}) => {
	const isSearching = Boolean(searchQuery.trim());

	return (
		<DenteEmptyState
			icon={<Package className="w-10 h-10 opacity-40" strokeWidth={1.5} />}
			title={
				isSearching
					? `По запросу «${searchQuery}» ничего не найдено`
					: "Склад пока пуст"
			}
			description={
				isSearching
					? "Проверьте правильность написания или сбросьте фильтры поиска."
					: "Добавьте первую приходную накладную или партию материалов."
			}
			actionLabel={
				isSearching
					? "Сбросить поиск"
					: onOpenInbound
						? "Оприходовать партию"
						: undefined
			}
			onAction={isSearching ? onClearSearch : onOpenInbound}
		/>
	);
};
