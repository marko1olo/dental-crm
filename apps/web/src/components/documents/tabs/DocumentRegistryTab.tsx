/**
 * tabs/DocumentRegistryTab.tsx
 * Documents registry list view (Mandate 8b <= 120 lines, Mandate 8e, Mandate 8x)
 */

import React from "react";
import { FileText } from "lucide-react";
import { DenteEmptyState, DenteVirtualList } from "../../ui/index.js";
import { DocumentRegistryFilterBar } from "../DocumentRegistryFilterBar";
import type { DocumentRegistryTabProps } from "./registry/documentRegistryTypes";
import { DocumentRegistryRow } from "./registry/DocumentRegistryRow";

export type { DocumentRegistryTabProps } from "./registry/documentRegistryTypes";

export const DocumentRegistryTab: React.FC<DocumentRegistryTabProps> = React.memo(
	function DocumentRegistryTab(props) {
		const {
			activeCategoryTab,
			registrySearchQuery,
			setRegistrySearchQuery,
			registryStatusFilter,
			setRegistryStatusFilter,
			registryEdsFilter,
			setRegistryEdsFilter,
			registryKindFilter,
			setRegistryKindFilter,
			typedActiveDocuments,
			filteredActiveDocuments,
			availableRegistryKinds,
			setActiveCategoryTab,
		} = props;

		return (
			<>
				<DocumentRegistryFilterBar
					activeCategoryTab={activeCategoryTab}
					searchQuery={registrySearchQuery}
					onSearchChange={setRegistrySearchQuery}
					statusFilter={registryStatusFilter}
					onStatusFilterChange={setRegistryStatusFilter}
					edsFilter={registryEdsFilter}
					onEdsFilterChange={setRegistryEdsFilter}
					kindFilter={registryKindFilter}
					onKindFilterChange={(val) => {
						if (val === "all") {
							setRegistryKindFilter("all");
						} else {
							const matched = availableRegistryKinds.find((k) => k.key === val);
							if (matched) {
								setRegistryKindFilter(matched.key);
							}
						}
					}}
					totalCount={typedActiveDocuments?.length ?? 0}
					filteredCount={filteredActiveDocuments.length}
					availableKinds={availableRegistryKinds.map((k) => ({ kind: k.key, label: k.label }))}
					onResetFilters={() => {
						setRegistrySearchQuery("");
						setRegistryStatusFilter("all");
						setRegistryEdsFilter("all");
						setRegistryKindFilter("all");
						setActiveCategoryTab("all");
					}}
				/>

				<div className="document-list">
					{(filteredActiveDocuments ?? []).length === 0 ? (
						<DenteEmptyState
							title={(typedActiveDocuments ?? []).length === 0 ? "Нет документов" : "Документы не найдены"}
							description={(typedActiveDocuments ?? []).length === 0
								? "Для этого пациента еще не сформировано ни одного документа. Выберите шаблон выше и нажмите «Создать»."
								: "По заданным фильтрам и поисковому запросу ничего не найдено. Попробуйте сбросить фильтры поиска."}
							icon={<FileText className="w-10 h-10" aria-hidden="true" />}
							className="my-4"
						/>
					) : (
						<DenteVirtualList
							items={filteredActiveDocuments}
							itemHeightPx={104}
							containerHeightPx={560}
							getItemKey={(doc) => doc.id}
							dataTestId="documents-virtual-registry-list"
							renderItem={(doc) => (
								<DocumentRegistryRow {...props} document={doc} />
							)}
						/>
					)}
				</div>
			</>
		);
	},
);
