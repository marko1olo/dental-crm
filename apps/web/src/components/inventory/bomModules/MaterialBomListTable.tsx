import { Package, RefreshCw, Sparkles } from "lucide-react";
import React from "react";
import { DenteEmptyState } from "../../ui/index.js";
import type { InventoryItem } from "../inventoryDataMappers.js";
import { MaterialBomServiceCard } from "./MaterialBomServiceCard.js";
import type {
	ProcedureMaterialRuleViewItem,
	ServiceGroupViewItem,
} from "./materialBomTypes.js";

export interface MaterialBomListTableProps {
	readonly groupedServices: readonly ServiceGroupViewItem[];
	readonly warehouseItems: readonly InventoryItem[];
	readonly isLoading: boolean;
	readonly searchQuery: string;
	readonly isSeeding: boolean;
	readonly onSeedDefaults: () => void;
	readonly onAddMaterialToService: (serviceId: string) => void;
	readonly onEditRule: (rule: ProcedureMaterialRuleViewItem) => void;
	readonly onDeleteRule: (ruleId: string) => void;
}

export function MaterialBomListTable({
	groupedServices,
	isLoading,
	searchQuery,
	isSeeding,
	onSeedDefaults,
	onAddMaterialToService,
	onEditRule,
	onDeleteRule,
}: MaterialBomListTableProps) {
	if (isLoading) {
		return (
			<div className="p-10 text-center text-[var(--ink-muted)] flex flex-col items-center gap-3">
				<RefreshCw size={24} strokeWidth={1.75} className="animate-spin" />
				<span>Загрузка технологических карт расхода материалов...</span>
			</div>
		);
	}

	if (groupedServices.length === 0) {
		return (
			<DenteEmptyState
				icon={<Package className="w-10 h-10" strokeWidth={1.5} />}
				title={
					searchQuery
						? "По вашему запросу ничего не найдено"
						: "Технологические карты расхода ещё не настроены"
				}
				description={
					searchQuery
						? "Попробуйте изменить поисковый запрос или сбросить фильтры."
						: "Нажмите «Загрузить типовые нормы», чтобы подключить стандарты по терапии, эндодонтии, хирургии и гигиене."
				}
				actionLabel={!searchQuery ? "Загрузить типовые нормы расхода" : undefined}
				actionIcon={!searchQuery ? <Sparkles strokeWidth={1.75} /> : undefined}
				onAction={
					!searchQuery
						? () => {
								if (!isSeeding) onSeedDefaults();
							}
						: undefined
				}
			/>
		);
	}

	return (
		<div className="material-boms-procedures-list">
			{groupedServices.map((serviceGroup) => (
				<MaterialBomServiceCard
					key={serviceGroup.serviceId}
					serviceGroup={serviceGroup}
					onAddMaterialToService={onAddMaterialToService}
					onEditRule={onEditRule}
					onDeleteRule={onDeleteRule}
				/>
			))}
		</div>
	);
}
