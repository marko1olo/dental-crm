import React, { Suspense, lazy, useState } from "react";
import { Building2, ClipboardList, FileCode2, Lock, RefreshCw, TrendingDown } from "lucide-react";
import type {
	CreateSupplySupplierPayload,
	UpdateSupplySupplierPayload,
	UpsertSupplierSkuMappingPayload,
} from "../../../lib/managerialPnlApi.js";
import {
	DenteButton,
	DenteEmptyState,
	DenteSegmented,
	type DenteSegmentedOption,
} from "../../ui/index.js";
import {
	SupplyForecastSection,
	SupplyOrdersSection,
	SupplySuppliersSection,
} from "./SupplySectionViews.js";

const SupplyEdoDocumentsSection = lazy(() =>
	import("./SupplyEdoDocumentsSection.js").then((m) => ({
		default: m.SupplyEdoDocumentsSection,
	})),
);
import {
	formatSupplyMoneyRu,
	isAllSupplyForbidden,
	summarizeSupplyMetrics,
	type SupplyDataBundle,
	type SupplySectionKey,
} from "./supplyViewModel.js";

export interface WarehouseSupplyTabViewProps {
	readonly bundle: SupplyDataBundle;
	readonly onlyDeficit: boolean;
	readonly isRefreshing: boolean;
	readonly isGeneratingOrders?: boolean | undefined;
	readonly isSoloDoctor?: boolean | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly initialSection?: SupplySectionKey | undefined;
	readonly onRefresh: () => void;
	readonly onToggleOnlyDeficit: () => void;
	readonly onGenerateSuggestedOrders?: (() => Promise<void>) | undefined;
	readonly onCreateSupplier?: ((payload: CreateSupplySupplierPayload) => Promise<void>) | undefined;
	readonly onUpdateSupplier?: ((supplierId: string, payload: UpdateSupplySupplierPayload) => Promise<void>) | undefined;
	readonly onUpsertSkuMapping?: ((payload: UpsertSupplierSkuMappingPayload) => Promise<void>) | undefined;
	readonly onOpenWaybills?: (() => void) | undefined;
	readonly onOpenStock?: (() => void) | undefined;
}

export const WarehouseSupplyTabView: React.FC<WarehouseSupplyTabViewProps> = ({
	bundle,
	onlyDeficit,
	isRefreshing,
	isGeneratingOrders,
	isSoloDoctor = false,
	clinicTimezone,
	initialSection = "forecast",
	onRefresh,
	onToggleOnlyDeficit,
	onGenerateSuggestedOrders,
	onCreateSupplier,
	onUpdateSupplier,
	onUpsertSkuMapping,
	onOpenWaybills,
	onOpenStock,
}) => {
	const [activeSection, setActiveSection] = useState<SupplySectionKey>(initialSection);

	if (isAllSupplyForbidden(bundle)) {
		return (
			<div
				className="flex-1 flex items-center justify-center p-4 w-full min-w-0"
				data-testid="warehouse-supply-forbidden"
			>
				<DenteEmptyState
					icon={<Lock className="w-10 h-10" strokeWidth={1.5} />}
					title="Раздел закупок доступен руководителю"
					description="У вашей учётной записи нет прав на просмотр поставщиков, прогноза закупки и заказов. Остатки и приходные накладные доступны в соседних вкладках."
					actionLabel={onOpenStock ? "К остаткам склада" : undefined}
					onAction={onOpenStock}
				/>
			</div>
		);
	}

	const metrics = summarizeSupplyMetrics(bundle);
	const sectionOptions: readonly DenteSegmentedOption<SupplySectionKey>[] = [
		{
			value: "forecast",
			label: "Прогноз закупки",
			shortLabel: "Прогноз",
			icon: <TrendingDown strokeWidth={1.75} />,
			...(metrics.deficitCount > 0 ? { count: metrics.deficitCount } : {}),
			testId: "supply-section-tab-forecast",
		},
		{
			value: "orders",
			label: "Заказы",
			icon: <ClipboardList strokeWidth={1.75} />,
			...(metrics.activeOrdersCount > 0 ? { count: metrics.activeOrdersCount } : {}),
			testId: "supply-section-tab-orders",
		},
		{
			value: "suppliers",
			label: "Поставщики",
			icon: <Building2 strokeWidth={1.75} />,
			...(metrics.activeSuppliersCount > 0 ? { count: metrics.activeSuppliersCount } : {}),
			testId: "supply-section-tab-suppliers",
		},
		{
			value: "edo",
			label: "Электронные накладные",
			shortLabel: "Накладные",
			icon: <FileCode2 strokeWidth={1.75} />,
			testId: "supply-section-tab-edo",
		},
	];

	return (
		<div
			className="flex-1 flex flex-col min-h-0 overflow-hidden w-full gap-3 min-w-0"
			data-testid="warehouse-supply-tab"
		>
			<div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] shrink-0 min-w-0">
				<DenteSegmented<SupplySectionKey>
					options={sectionOptions}
					value={activeSection}
					onChange={setActiveSection}
					size="sm"
					ariaLabel="Разделы закупок"
					className="max-md:!grid max-md:!grid-cols-2 max-md:!w-full max-md:!overflow-visible [&_[role=tab]]:max-md:!whitespace-nowrap [&_[role=tab]]:max-md:min-h-[44px]"
				/>

				<div className="flex flex-wrap items-center justify-between gap-2 shrink-0 min-w-0 max-md:w-full">
					{metrics.deficitCount > 0 ? (
						<span
							className="text-xs font-medium text-[var(--ink-muted)] tabular-nums"
							data-testid="supply-deficit-summary"
						>
							К дозакупке: {metrics.deficitCount} поз. ·{" "}
							<span className="dente-money font-sans tabular-nums font-semibold text-[var(--ink)]">
								{metrics.totalDeficitKopecks > 0n
									? formatSupplyMoneyRu(metrics.totalDeficitKopecks)
									: "цена не указана"}
							</span>
						</span>
					) : null}

					<DenteButton
						variant="secondary"
						size="sm"
						clinicalAutonomy={true}
						className="max-md:ml-auto"
						leftIcon={
							<RefreshCw
								className={isRefreshing ? "animate-spin" : undefined}
								strokeWidth={1.75}
							/>
						}
						onClick={onRefresh}
						aria-busy={isRefreshing ? "true" : undefined}
						data-testid="supply-refresh-btn"
					>
						Обновить
					</DenteButton>
				</div>
			</div>

			<div className="flex-1 min-h-0 overflow-y-auto overflow-x-clip pr-0.5 min-w-0">
				{activeSection === "forecast" ? (
					<SupplyForecastSection
						state={bundle.forecast}
						reorderSuggestionsState={bundle.reorderSuggestions}
						onlyDeficit={onlyDeficit}
						isGeneratingOrders={isGeneratingOrders}
						hasActiveSuppliers={bundle.suppliers.status === "ready" ? metrics.activeSuppliersCount > 0 : true}
						clinicTimezone={clinicTimezone}
						onToggleOnlyDeficit={onToggleOnlyDeficit}
						onGenerateSuggestedOrders={onGenerateSuggestedOrders}
						onRetry={onRefresh}
						onOpenSuppliers={() => setActiveSection("suppliers")}
						onOpenWaybills={onOpenWaybills}
						onOpenStock={onOpenStock}
					/>
				) : activeSection === "orders" ? (
					<SupplyOrdersSection
						state={bundle.orders}
						suppliersState={bundle.suppliers}
						clinicTimezone={clinicTimezone}
						onRetry={onRefresh}
						onOpenWaybills={onOpenWaybills}
						onOpenStock={onOpenStock}
					/>
				) : activeSection === "edo" ? (
					<Suspense fallback={null}>
						<SupplyEdoDocumentsSection
							clinicTimezone={clinicTimezone}
							onStockMutated={onRefresh}
						/>
					</Suspense>
				) : (
					<SupplySuppliersSection
						state={bundle.suppliers}
						skuMappingsState={bundle.skuMappings}
						isSoloDoctor={isSoloDoctor}
						onRetry={onRefresh}
						onCreateSupplier={onCreateSupplier}
						onUpdateSupplier={onUpdateSupplier}
						onUpsertSkuMapping={onUpsertSkuMapping}
						onOpenWaybills={onOpenWaybills}
						onOpenStock={onOpenStock}
					/>
				)}
			</div>
		</div>
	);
};
