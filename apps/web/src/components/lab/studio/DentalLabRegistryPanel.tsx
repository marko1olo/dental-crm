/**
 * apps/web/src/components/lab/studio/DentalLabRegistryPanel.tsx
 *
 * Registry filter bar, search input, and order cards list for DentalLabStudioModal.
 */

import React from "react";
import { FlaskConical, Search } from "lucide-react";
import { DenteButton, DenteEmptyState } from "../../ui/index.js";
import type { DentalLabOrderEntry, DentalLabStage } from "../dentalLabCatalogData";
import { DentalLabRegistryOrderCard } from "../ordersView/DentalLabRegistryOrderCard";
import type { LabFilterTab } from "./useDentalLabStudioState";

export interface DentalLabRegistryPanelProps {
	readonly sectionClassName: string;
	readonly listClassName: string;
	readonly activeMainTab: string;
	readonly activeFilter: LabFilterTab;
	readonly onChangeFilter: (tab: LabFilterTab) => void;
	readonly searchQuery: string;
	readonly onSearchChange: (q: string) => void;
	readonly filteredOrders: readonly DentalLabOrderEntry[];
	readonly onMarkInClinic: (id: string) => void;
	readonly onCallPatient: (order: DentalLabOrderEntry) => void;
	readonly onPrintOrder: (order: DentalLabOrderEntry) => void;
	readonly onAdvanceStage: (id: string, targetStage?: DentalLabStage) => void;
	readonly onView3DScan: (order: DentalLabOrderEntry) => void;
}

const FILTER_LABELS: Readonly<
	Record<LabFilterTab, { readonly full: string; readonly mobile: string }>
> = {
	all: { full: "Все заказы", mobile: "Все" },
	in_work: { full: "В лаборатории", mobile: "В работе" },
	in_clinic: { full: "Готово в клинике", mobile: "В клинике" },
	overdue: { full: "Просроченные", mobile: "Просроч." },
};

export const DentalLabRegistryPanel: React.FC<DentalLabRegistryPanelProps> = ({
	sectionClassName,
	listClassName,
	activeMainTab,
	activeFilter,
	onChangeFilter,
	searchQuery,
	onSearchChange,
	filteredOrders,
	onMarkInClinic,
	onCallPatient,
	onPrintOrder,
	onAdvanceStage,
	onView3DScan,
}) => (
	<section className={sectionClassName} data-testid="lab-orders-registry-panel">
		<div className={`flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-2${activeMainTab === "registry" ? " mb-3" : ""}`}>
			<div className="grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)]">
				{(["all", "in_work", "in_clinic", "overdue"] as const).map((tab) => {
					const active = activeFilter === tab;
					return (
						<DenteButton
							key={tab}
							type="button"
							variant="ghost"
							size="sm"
							data-testid={`filter-tab-${tab}`}
							onClick={() => onChangeFilter(tab)}
							className={`h-8 max-sm:min-h-[44px] px-2.5 sm:px-3 text-xs whitespace-nowrap justify-center ${
								active
									? "bg-[var(--primary)]/15 text-[var(--primary)] border border-[var(--primary)]/45 font-semibold shadow-xs"
									: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
							}`}
						>
							{FILTER_LABELS[tab].full}
						</DenteButton>
					);
				})}
			</div>
			<div className="relative w-full lg:w-64 shrink-0">
				<Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--ink-muted)] pointer-events-none" aria-hidden="true" />
				<input
					type="search"
					data-testid="lab-orders-search-input"
					value={searchQuery}
					onChange={(e) => onSearchChange(e.target.value)}
					placeholder="Поиск по ФИО или номеру..."
					className="dental-lab-search-input w-full h-9 text-xs py-2 pl-10 pr-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
				/>
			</div>
		</div>
		<div className={`${listClassName} pb-4`}>
			{filteredOrders.length === 0 ? (
				<DenteEmptyState
					icon={<FlaskConical className="w-10 h-10" />}
					title="Нарядов в выбранной категории не найдено"
					description="Оформите новый заказ-наряд у кресла"
				/>
			) : (
				filteredOrders.map((ord) => (
					<DentalLabRegistryOrderCard
						key={ord.id}
						ord={ord}
						onMarkInClinic={onMarkInClinic}
						onCallPatient={onCallPatient}
						onPrintOrder={onPrintOrder}
						onAdvanceStage={onAdvanceStage}
						onView3DScan={onView3DScan}
					/>
				))
			)}
		</div>
	</section>
);
