import React from "react";
import { DenteEmptyState } from "../../components/ui/DenteEmptyState";

export interface DocumentGridEmptyStateProps {
	readonly searchQuery: string;
}

export const DocumentGridEmptyState: React.FC<DocumentGridEmptyStateProps> = ({
	searchQuery,
}) => {
	return (
		<DenteEmptyState
			illustration="documents"
			compact
			className="my-4"
			title="Шаблоны не найдены"
			description={`По запросу «${searchQuery}» ничего не найдено. Проверьте запрос или переключите категорию.`}
		/>
	);
};
