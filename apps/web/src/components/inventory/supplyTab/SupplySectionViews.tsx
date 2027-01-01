import React, { useState } from "react";
import { parseStrictFiniteNumber } from "@dental/shared";
import { AlertTriangle, Building2, CheckCircle2, ClipboardList, Link2, Loader2, Lock, Plus, Sparkles } from "lucide-react";
import type {
	CreateSupplySupplierPayload,
	ProcurementForecastData,
	ProcurementForecastItem,
	SupplierSkuMapping,
	SupplyPurchaseOrder,
	SupplySupplier,
	UpdateSupplySupplierPayload,
	UpsertSupplierSkuMappingPayload,
} from "../../../lib/managerialPnlApi.js";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteInput,
	DenteStatusBanner,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui/index.js";
import { showToast } from "../../GlobalToast";
import {
	DEFAULT_SUPPLIER_LEAD_TIME_DAYS,
	buildSupplierNameMap,
	formatClinicDateRu,
	formatStockNumberRu,
	formatSupplyLineEstimateRu,
	formatSupplyMoneyRu,
	getDocumentChannelLabel,
	getOrderStatusMeta,
	parseSupplierLeadTimeDays,
	sumForecastEstimatedKopecks,
	type SupplySectionState,
} from "./supplyViewModel.js";

function SectionLoading({ label }: { readonly label: string }): React.ReactElement {
	return (
		<div
			className="flex items-center justify-center gap-2.5 p-10 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-sm text-[var(--ink-muted)]"
			aria-busy="true"
		>
			<Loader2 className="w-4 h-4 animate-spin shrink-0 text-[var(--primary-text)]" strokeWidth={1.75} />
			<span>{label}</span>
		</div>
	);
}

function SectionForbidden({
	title,
	onOpenStock,
}: {
	readonly title: string;
	readonly onOpenStock?: (() => void) | undefined;
}): React.ReactElement {
	return (
		<DenteEmptyState
			icon={<Lock className="w-10 h-10" strokeWidth={1.5} />}
			title={title}
			description="У вашей учётной записи нет прав на просмотр закупок. Остатки и приходные накладные работают в соседних вкладках."
			actionLabel={onOpenStock ? "К остаткам склада" : undefined}
			onAction={onOpenStock}
			testId="supply-section-forbidden"
		/>
	);
}

function SectionError({
	title,
	message,
	onRetry,
}: {
	readonly title: string;
	readonly message: string;
	readonly onRetry: () => void;
}): React.ReactElement {
	return (
		<DenteEmptyState
			icon={<AlertTriangle className="w-10 h-10 text-[var(--warn-fg)]" strokeWidth={1.5} />}
			title={title}
			description={`${message} Остатки склада не затронуты.`}
			actionLabel="Повторить"
			onAction={onRetry}
			testId="supply-section-error"
		/>
	);
}

export interface SupplyForecastSectionProps {
	readonly state: SupplySectionState<ProcurementForecastData>;
	readonly reorderSuggestionsState?: SupplySectionState<import("@dental/shared").ReorderSuggestionsResponse> | undefined;
	readonly onlyDeficit: boolean;
	readonly isGeneratingOrders?: boolean | undefined;
	readonly hasActiveSuppliers?: boolean | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly onToggleOnlyDeficit: () => void;
	readonly onGenerateSuggestedOrders?: (() => Promise<void>) | undefined;
	readonly onRetry: () => void;
	readonly onOpenSuppliers?: (() => void) | undefined;
	readonly onOpenWaybills?: (() => void) | undefined;
	readonly onOpenStock?: (() => void) | undefined;
}

export const SupplyForecastSection: React.FC<SupplyForecastSectionProps> = ({
	state,
	reorderSuggestionsState,
	onlyDeficit,
	isGeneratingOrders = false,
	hasActiveSuppliers = true,
	clinicTimezone,
	onToggleOnlyDeficit,
	onGenerateSuggestedOrders,
	onRetry,
	onOpenSuppliers,
	onOpenWaybills,
	onOpenStock,
}) => {
	const [needsSupplierHint, setNeedsSupplierHint] = useState(false);

	if (state.status === "idle" || state.status === "loading") {
		return <SectionLoading label="Загружаем прогноз закупки" />;
	}
	if (state.status === "forbidden") {
		return <SectionForbidden title="Прогноз закупки доступен руководителю" onOpenStock={onOpenStock} />;
	}
	if (state.status === "error") {
		return (
			<SectionError
				title="Не удалось загрузить прогноз закупки"
				message={state.message}
				onRetry={onRetry}
			/>
		);
	}

	const items = state.data.items;
	const reorderSuggestions =
		reorderSuggestionsState?.status === "ready"
			? reorderSuggestionsState.data.suggestions.filter((it) => it.needsReorder)
			: [];
	const hasNegativeStock = items.some((it) => it.currentStock < 0);
	const hasDeficit = items.some((it) => it.deficitBaseUnits > 0) || reorderSuggestions.length > 0;
	const showMissingSupplierBanner = Boolean(hasDeficit && (!hasActiveSuppliers || needsSupplierHint));
	const totalKopecks = sumForecastEstimatedKopecks(items);
	const generatedDate = formatClinicDateRu(state.data.generatedAtIso, clinicTimezone);

	const handleGenerateSuggested = (successMessage: string, fallbackErrorMessage: string) => {
		if (!onGenerateSuggestedOrders) return;
		if (!hasActiveSuppliers && onOpenSuppliers) {
			setNeedsSupplierHint(true);
			onOpenSuppliers();
			return;
		}
		void onGenerateSuggestedOrders()
			.then(() => {
				setNeedsSupplierHint(false);
				showToast(successMessage, "success");
			})
			.catch((err: unknown) => {
				const errCode =
					typeof err === "object" && err !== null && "code" in err && typeof err.code === "string"
						? err.code
						: "";
				if (errCode === "NoActiveSupplier") {
					setNeedsSupplierHint(true);
					showToast(
						"Добавьте активного поставщика перед формированием заявок.",
						"warning",
					);
					return;
				}
				showToast(
					err instanceof Error && err.message.trim()
						? err.message
						: fallbackErrorMessage,
					"error",
				);
			});
	};

	return (
		<div className="flex flex-col gap-3 min-w-0" data-testid="supply-forecast-section">
			<div className="flex flex-wrap items-center justify-between gap-2 px-1">
				<span className="text-xs text-[var(--ink-muted)]">
					Расчёт от {generatedDate} по расходу за 90 дн. (срез 30 дн.) и записям на 14 дн.
				</span>
				<div className="flex flex-wrap items-center gap-2">
					{onGenerateSuggestedOrders && reorderSuggestions.length > 0 ? (
						<DenteButton
							variant="secondary"
							size="sm"
							loading={isGeneratingOrders}
							leftIcon={<Sparkles strokeWidth={1.75} />}
							onClick={() =>
								handleGenerateSuggested(
									"Черновики заказов созданы",
									"Не удалось создать черновики заказов",
								)
							}
							data-testid="supply-reorder-90d-generate-btn"
						>
							Создать черновики заказов
						</DenteButton>
					) : onGenerateSuggestedOrders && items.some((it) => it.deficitBaseUnits > 0) ? (
						<DenteButton
							variant="secondary"
							size="sm"
							loading={isGeneratingOrders}
							leftIcon={<Sparkles strokeWidth={1.75} />}
							onClick={() =>
								handleGenerateSuggested(
									"Черновики заказов по дефициту сформированы",
									"Не удалось сформировать заказ по дефициту",
								)
							}
							data-testid="supply-generate-suggested-orders-btn"
						>
							Сформировать заказы по дефициту
						</DenteButton>
					) : null}
					{!(items.length === 0 && onlyDeficit) ? (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={onToggleOnlyDeficit}
							clinicalAutonomy={true}
							data-testid="supply-forecast-filter-toggle"
						>
							{onlyDeficit ? "Показать весь расчёт" : "Только дефицит"}
						</DenteButton>
					) : null}
				</div>
			</div>

			<DenteStatusBanner
				visible={showMissingSupplierBanner}
				tone="info"
				message="Нет активного поставщика для черновиков заказов"
				detail="Добавьте хотя бы одного поставщика, чтобы распределить позиции с дефицитом."
				actionLabel={onOpenSuppliers ? "Добавить поставщика" : undefined}
				onAction={onOpenSuppliers}
			/>

			<DenteStatusBanner
				visible={hasNegativeStock}
				tone="warning"
				message="Есть материалы с отрицательным остатком"
				detail="Приём не блокируется — примите накладную после поставки"
				actionLabel={onOpenWaybills ? "Открыть накладные" : undefined}
				onAction={onOpenWaybills}
			/>

			{items.length === 0 ? (
				<DenteEmptyState
					icon={<CheckCircle2 className="w-10 h-10 text-[var(--ok-fg)]" strokeWidth={1.5} />}
					title={onlyDeficit ? "Дефицита расходников нет" : "Материалов для расчёта пока нет"}
					description={
						onlyDeficit
							? "Запасов хватает с учётом расхода за 90 дней (срез 30 дн.) и подтверждённых записей на ближайшие 2 недели."
							: "Добавьте материалы на склад или проведите приходную накладную."
					}
					actionLabel={
						onlyDeficit
							? "Показать весь расчёт"
							: onOpenWaybills
								? "Приходные накладные"
								: undefined
					}
					onAction={onlyDeficit ? onToggleOnlyDeficit : onOpenWaybills}
					testId="supply-forecast-empty"
				/>
			) : (
				<DenteVirtualTable<ProcurementForecastItem>
					rows={items}
					getRowKey={(item) => item.inventoryItemId}
					ariaLabel="Прогноз закупки расходных материалов"
					rowHeightPx={56}
					containerHeightPx={520}
					columns={[
						{
							key: "material",
							header: "Материал",
							render: (item) => (
								<div className="min-w-0">
									<div className="font-medium text-[var(--ink)] break-words">
										{item.inventoryItemName}
									</div>
									{item.sku ? (
										<div className="text-xs font-mono text-[var(--ink-muted)] mt-0.5">
											{item.sku}
										</div>
									) : null}
								</div>
							),
						},
						{
							key: "stock",
							header: "Остаток",
							align: "right",
							widthClass: "w-[110px]",
							render: (item) => {
								const hasDeficit = item.deficitBaseUnits > 0;
								return (
									<span className={item.currentStock < 0 || hasDeficit ? "font-mono tabular-nums whitespace-nowrap text-[var(--warn-fg)] font-semibold" : "font-mono tabular-nums whitespace-nowrap text-[var(--ink)]"}>
										{formatStockNumberRu(item.currentStock)} {item.unit}
									</span>
								);
							},
						},
						{
							key: "usage",
							header: "Расход и план",
							align: "right",
							widthClass: "w-[150px]",
							render: (item) => (
								<div className="text-xs text-[var(--ink-muted)] tabular-nums">
									<div>{formatStockNumberRu(item.avgDailyUsage30d)} {item.unit}/дн.</div>
									<div>План 14 дн.: {formatStockNumberRu(item.upcomingBom14d)}</div>
								</div>
							),
						},
						{
							key: "order",
							header: "К заказу",
							align: "right",
							widthClass: "w-[150px]",
							render: (item) =>
								item.deficitBaseUnits > 0 ? (
									<div className="tabular-nums">
										<span className="font-semibold text-[var(--ink)]">
											{formatStockNumberRu(item.suggestedOrderPacks)} уп.
										</span>
										<div className="text-xs text-[var(--ink-muted)]">
											{formatStockNumberRu(item.suggestedOrderBaseUnits)} {item.unit}
										</div>
									</div>
								) : (
									<DenteBadge tone="success">В запасе</DenteBadge>
								),
						},
						{
							key: "supplier",
							header: "Поставщик",
							widthClass: "w-[180px]",
							render: (item) => (
								<div className="text-xs min-w-0">
									<div className="text-[var(--ink)] break-words">
										{item.preferredSupplierName ?? "Не выбран"}
									</div>
									<div className="text-[var(--ink-muted)] mt-0.5">
										Срок: {item.leadTimeDays} дн.
									</div>
								</div>
							),
						},
						{
							key: "estimate",
							header: "Оценка",
							align: "right",
							widthClass: "w-[130px]",
							render: (item) => (
								<span className="dente-money font-sans tabular-nums whitespace-nowrap text-[var(--ink)] font-medium">
									{formatSupplyLineEstimateRu(item.estimatedLineTotalKopecks, item.estimatedUnitCostKopecks)}
								</span>
							),
						},
					] satisfies readonly DenteVirtualColumn<ProcurementForecastItem>[]}
					footerCells={
						onlyDeficit
							? [
									`Итого к заказу (${items.length} поз.)`,
									null,
									null,
									null,
									null,
									<span key="forecast-total" className="dente-money font-sans tabular-nums text-sm font-bold text-[var(--ink)] whitespace-nowrap">
										{formatSupplyMoneyRu(totalKopecks)}
									</span>,
								]
							: undefined
					}
					renderMobileCard={(item) => {
						const hasDeficit = item.deficitBaseUnits > 0;
						return (
							<div className="flex flex-col gap-2 min-w-0 w-full">
								<div className="flex items-start justify-between gap-2">
									<div className="min-w-0 flex-1">
										<div className="text-sm font-semibold text-[var(--ink)] break-words leading-snug">
											{item.inventoryItemName}
										</div>
										<div className="text-xs text-[var(--ink-muted)] mt-0.5 break-words">
											{item.preferredSupplierName ?? "Поставщик не выбран"} · {item.leadTimeDays} дн.
										</div>
									</div>
									{hasDeficit ? (
										<DenteBadge tone="warning">Дозаказ</DenteBadge>
									) : (
										<DenteBadge tone="success">В запасе</DenteBadge>
									)}
								</div>
								<div className="grid grid-cols-2 gap-2 pt-2 border-t border-[var(--line)] text-xs">
									<div>
										<div className="text-[var(--ink-muted)]">Остаток</div>
										<div className="font-mono font-semibold tabular-nums text-[var(--ink)]">
											{formatStockNumberRu(item.currentStock)} {item.unit}
										</div>
									</div>
									<div className="text-right">
										<div className="text-[var(--ink-muted)]">К заказу</div>
										<div className="font-mono font-semibold tabular-nums text-[var(--ink)]">
											{hasDeficit
												? `${formatStockNumberRu(item.suggestedOrderPacks)} уп. (${formatStockNumberRu(item.suggestedOrderBaseUnits)} ${item.unit})`
												: "—"}
										</div>
									</div>
								</div>
								<div className="flex items-center justify-between text-xs">
									<span className="text-[var(--ink-muted)]">Оценочная сумма</span>
									<span className="dente-money font-sans font-semibold tabular-nums text-[var(--ink)]">
										{formatSupplyLineEstimateRu(item.estimatedLineTotalKopecks, item.estimatedUnitCostKopecks)}
									</span>
								</div>
							</div>
						);
					}}
					mobileFooter={
						onlyDeficit ? (
							<div className="flex items-center justify-between text-sm font-semibold">
								<span className="text-[var(--ink)]">Итого ({items.length} поз.)</span>
								<span className="dente-money font-sans tabular-nums text-[var(--ink)]">
									{formatSupplyMoneyRu(totalKopecks)}
								</span>
							</div>
						) : undefined
					}
				/>
			)}
		</div>
	);
};

export interface SupplyOrdersSectionProps {
	readonly state: SupplySectionState<readonly SupplyPurchaseOrder[]>;
	readonly suppliersState: SupplySectionState<readonly SupplySupplier[]>;
	readonly clinicTimezone?: string | null | undefined;
	readonly onRetry: () => void;
	readonly onOpenWaybills?: (() => void) | undefined;
	readonly onOpenStock?: (() => void) | undefined;
}

export const SupplyOrdersSection: React.FC<SupplyOrdersSectionProps> = ({
	state,
	suppliersState,
	clinicTimezone,
	onRetry,
	onOpenWaybills,
	onOpenStock,
}) => {
	if (state.status === "idle" || state.status === "loading") {
		return <SectionLoading label="Загружаем заказы поставщикам" />;
	}
	if (state.status === "forbidden") {
		return <SectionForbidden title="Заказы поставщикам доступны руководителю" onOpenStock={onOpenStock} />;
	}
	if (state.status === "error") {
		return (
			<SectionError
				title="Не удалось загрузить заказы поставщикам"
				message={state.message}
				onRetry={onRetry}
			/>
		);
	}

	const orders = state.data;
	if (orders.length === 0) {
		return (
			<DenteEmptyState
				icon={<ClipboardList className="w-10 h-10" strokeWidth={1.5} />}
				title="Активных заказов пока нет"
				description="Здесь появятся черновики и отправленные заказы поставщикам. Приход можно сразу оформить в накладных."
				actionLabel={onOpenWaybills ? "Открыть накладные" : undefined}
				onAction={onOpenWaybills}
				testId="supply-orders-empty"
			/>
		);
	}

	const supplierNames =
		suppliersState.status === "ready"
			? buildSupplierNameMap(suppliersState.data)
			: new Map<string, string>();

	return (
		<div className="flex flex-col gap-2.5 min-w-0" data-testid="supply-orders-section">
			{orders.map((order) => {
				const statusMeta = getOrderStatusMeta(order.status);
				const supplierName = supplierNames.get(order.supplierId) ?? "Поставщик не указан";
				const visibleItems = order.items.slice(0, 3);
				const hiddenItemsCount = Math.max(0, order.items.length - visibleItems.length);
				return (
					<div
						key={order.id}
						className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex flex-col gap-2.5 min-w-0"
						data-testid={`supply-order-card-${order.id}`}
					>
						<div className="flex flex-wrap items-start justify-between gap-2">
							<div className="min-w-0 flex-1">
								<div className="flex flex-wrap items-center gap-2">
									<span className="text-sm font-semibold font-mono text-[var(--ink)]">
										{order.orderNumber}
									</span>
									<DenteBadge tone={statusMeta.tone}>
										{statusMeta.label}
									</DenteBadge>
								</div>
								<div className="text-xs text-[var(--ink-muted)] mt-1 break-words">
									{supplierName} · от {formatClinicDateRu(order.createdAt, clinicTimezone)}
								</div>
							</div>
							<div className="dente-money text-right font-sans tabular-nums text-sm font-bold text-[var(--ink)] shrink-0">
								{formatSupplyMoneyRu(order.totalKopecks)}
							</div>
						</div>

						{visibleItems.length > 0 ? (
							<div className="border-t border-[var(--line)] pt-2 flex flex-col gap-1.5">
								{visibleItems.map((line) => (
									<div
										key={line.id}
										className="flex items-start justify-between gap-2 text-xs min-w-0"
									>
										<div className="min-w-0 flex-1 text-[var(--ink)] break-words">
											{line.itemTitle}
											<span className="text-[var(--ink-muted)] ml-1.5 whitespace-nowrap">
												{formatStockNumberRu(line.orderedPacks)} уп. ({line.orderedBaseUnits} ед.)
											</span>
										</div>
										<span className="dente-money font-sans tabular-nums text-[var(--ink-muted)] shrink-0">
											{formatSupplyMoneyRu(line.lineTotalKopecks)}
										</span>
									</div>
								))}
								{hiddenItemsCount > 0 ? (
									<div className="text-xs text-[var(--ink-muted)]">
										Ещё {hiddenItemsCount} поз. в заказе
									</div>
								) : null}
							</div>
						) : null}

						{order.notes ? (
							<div className="text-xs text-[var(--ink-muted)] border-t border-[var(--line)] pt-2 break-words">
								{order.notes}
							</div>
						) : null}
					</div>
				);
			})}
		</div>
	);
};

export interface SupplySuppliersSectionProps {
	readonly state: SupplySectionState<readonly SupplySupplier[]>;
	readonly skuMappingsState?: SupplySectionState<readonly SupplierSkuMapping[]> | undefined;
	readonly isSoloDoctor?: boolean | undefined;
	readonly onRetry: () => void;
	readonly onCreateSupplier?: ((payload: CreateSupplySupplierPayload) => Promise<void>) | undefined;
	readonly onUpdateSupplier?: ((supplierId: string, payload: UpdateSupplySupplierPayload) => Promise<void>) | undefined;
	readonly onUpsertSkuMapping?: ((payload: UpsertSupplierSkuMappingPayload) => Promise<void>) | undefined;
	readonly onOpenWaybills?: (() => void) | undefined;
	readonly onOpenStock?: (() => void) | undefined;
}

export const SupplySuppliersSection: React.FC<SupplySuppliersSectionProps> = ({
	state,
	skuMappingsState,
	isSoloDoctor = false,
	onRetry,
	onCreateSupplier,
	onUpdateSupplier,
	onUpsertSkuMapping,
	onOpenWaybills,
	onOpenStock,
}) => {
	const [showAddSupplier, setShowAddSupplier] = useState(false);
	const [supplierName, setSupplierName] = useState("");
	const [supplierInn, setSupplierInn] = useState("");
	const [supplierLeadDays, setSupplierLeadDays] = useState(String(DEFAULT_SUPPLIER_LEAD_TIME_DAYS));
	const [isSavingSupplier, setIsSavingSupplier] = useState(false);

	const [showSkuForm, setShowSkuForm] = useState(false);
	const [skuSupplierId, setSkuSupplierId] = useState("");
	const [skuCode, setSkuCode] = useState("");
	const [skuTitle, setSkuTitle] = useState("");
	const [skuInventoryId, setSkuInventoryId] = useState("");
	const [skuPackMultiplier, setSkuPackMultiplier] = useState("1");
	const [isSavingSku, setIsSavingSku] = useState(false);

	if (state.status === "idle" || state.status === "loading") {
		return <SectionLoading label="Загружаем список поставщиков" />;
	}
	if (state.status === "forbidden") {
		return <SectionForbidden title="Список поставщиков доступен руководителю" onOpenStock={onOpenStock} />;
	}
	if (state.status === "error") {
		return (
			<SectionError
				title="Не удалось загрузить список поставщиков"
				message={state.message}
				onRetry={onRetry}
			/>
		);
	}

	const suppliers = state.data;
	const skuMappings = skuMappingsState?.status === "ready" ? skuMappingsState.data : [];

	const handleSubmitSupplier = async () => {
		const trimmedName = supplierName.trim();
		if (!trimmedName || !onCreateSupplier) {
			showToast("Укажите название поставщика", "warning");
			return;
		}
		const parsedLeadDays = parseSupplierLeadTimeDays(supplierLeadDays);
		if (parsedLeadDays === null) {
			showToast("Укажите срок поставки целым числом дней от 0 до 365", "warning");
			return;
		}
		setIsSavingSupplier(true);
		try {
			await onCreateSupplier({
				name: trimmedName,
				inn: supplierInn.trim() || null,
				leadTimeDays: parsedLeadDays,
			});
			setSupplierName("");
			setSupplierInn("");
			setSupplierLeadDays(String(DEFAULT_SUPPLIER_LEAD_TIME_DAYS));
			setShowAddSupplier(false);
			showToast(`Поставщик «${trimmedName}» добавлен`, "success");
		} catch (err: unknown) {
			showToast(
				err instanceof Error && err.message.trim() ? err.message : "Не удалось добавить поставщика",
				"error",
			);
		} finally {
			setIsSavingSupplier(false);
		}
	};

	const handleToggleSupplierActive = async (sup: SupplySupplier) => {
		if (!onUpdateSupplier) return;
		try {
			await onUpdateSupplier(sup.id, { isActive: !sup.isActive });
			showToast(
				sup.isActive ? `Поставщик «${sup.name}» отключён` : `Поставщик «${sup.name}» снова активен`,
				"success",
			);
		} catch (err: unknown) {
			showToast(
				err instanceof Error && err.message.trim() ? err.message : "Не удалось обновить поставщика",
				"error",
			);
		}
	};

	const handleSaveSkuMapping = async () => {
		const targetSupplierId = skuSupplierId.trim() || suppliers[0]?.id || "";
		if (!onUpsertSkuMapping || !targetSupplierId || !skuCode.trim() || !skuTitle.trim() || !skuInventoryId.trim()) {
			showToast("Заполните поставщика, артикул, название и код позиции склада", "warning");
			return;
		}
		const parsedPackMultiplier = parseStrictFiniteNumber(skuPackMultiplier);
		if (parsedPackMultiplier === null || parsedPackMultiplier <= 0) {
			showToast("Укажите количество единиц в упаковке положительным числом", "warning");
			return;
		}
		setIsSavingSku(true);
		try {
			await onUpsertSkuMapping({
				supplierId: targetSupplierId,
				supplierSku: skuCode.trim(),
				supplierItemName: skuTitle.trim(),
				inventoryItemId: skuInventoryId.trim(),
				packMultiplier: parsedPackMultiplier,
			});
			setSkuCode("");
			setSkuTitle("");
			setShowSkuForm(false);
			showToast("Сопоставление артикула сохранено", "success");
		} catch (err: unknown) {
			showToast(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось сохранить сопоставление артикула",
				"error",
			);
		} finally {
			setIsSavingSku(false);
		}
	};

	const supplierToolbar = (
		<div className="flex flex-col gap-2.5">
			<div className="flex flex-wrap items-center justify-between gap-2 px-1">
				<span className="text-xs text-[var(--ink-muted)]">
					Поставщиков: {suppliers.length} · Привязок артикулов: {skuMappings.length}
				</span>
				<div className="flex flex-wrap items-center gap-2">
					{onUpsertSkuMapping ? (
						<DenteButton
							variant="secondary"
							size="sm"
							leftIcon={<Link2 strokeWidth={1.75} />}
							onClick={() => setShowSkuForm((v) => !v)}
							data-testid="supply-toggle-sku-form-btn"
						>
							Связать артикул
						</DenteButton>
					) : null}
					{onCreateSupplier ? (
						<DenteButton
							variant="secondary"
							size="sm"
							leftIcon={<Plus strokeWidth={1.75} />}
							onClick={() => setShowAddSupplier((v) => !v)}
							data-testid="supply-toggle-add-supplier-btn"
						>
							Добавить поставщика
						</DenteButton>
					) : null}
				</div>
			</div>

			{showAddSupplier ? (
				<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-wrap items-center gap-2">
					<DenteInput
						value={supplierName}
						onChange={(e) => setSupplierName(e.target.value)}
						placeholder="Название поставщика"
						containerClassName="flex-1 min-w-[180px]"
					/>
					<DenteInput
						value={supplierInn}
						onChange={(e) => setSupplierInn(e.target.value)}
						placeholder="ИНН (необязательно)"
						containerClassName="w-40"
					/>
					<DenteInput
						value={supplierLeadDays}
						onChange={(e) => setSupplierLeadDays(e.target.value)}
						placeholder="Срок, дн."
						containerClassName="w-28"
					/>
					<DenteButton
						variant="secondary"
						size="sm"
						loading={isSavingSupplier}
						onClick={() => void handleSubmitSupplier()}
						data-testid="supply-save-supplier-btn"
					>
						Сохранить
					</DenteButton>
				</div>
			) : null}

			{showSkuForm ? (
				<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-wrap items-center gap-2">
					<DenteInput
						value={skuSupplierId || suppliers[0]?.id || ""}
						onChange={(e) => setSkuSupplierId(e.target.value)}
						placeholder="Идентификатор поставщика"
						containerClassName="flex-1 min-w-[160px]"
					/>
					<DenteInput
						value={skuCode}
						onChange={(e) => setSkuCode(e.target.value)}
						placeholder="Артикул поставщика"
						containerClassName="w-40"
					/>
					<DenteInput
						value={skuTitle}
						onChange={(e) => setSkuTitle(e.target.value)}
						placeholder="Наименование в накладной"
						containerClassName="flex-1 min-w-[160px]"
					/>
					<DenteInput
						value={skuInventoryId}
						onChange={(e) => setSkuInventoryId(e.target.value)}
						placeholder="Код позиции склада"
						containerClassName="w-44"
					/>
					<DenteInput
						value={skuPackMultiplier}
						onChange={(e) => setSkuPackMultiplier(e.target.value)}
						placeholder="В упаковке"
						containerClassName="w-28"
					/>
					<DenteButton
						variant="secondary"
						size="sm"
						loading={isSavingSku}
						onClick={() => void handleSaveSkuMapping()}
						data-testid="supply-save-sku-mapping-btn"
					>
						Привязать
					</DenteButton>
				</div>
			) : null}
		</div>
	);

	if (suppliers.length === 0) {
		return (
			<div className="flex flex-col gap-3 min-w-0">
				{supplierToolbar}
				<DenteEmptyState
					icon={<Building2 className="w-10 h-10" strokeWidth={1.5} />}
					title="Список поставщиков пуст"
					description="Добавьте поставщиков расходников, чтобы учитывать сроки доставки и формировать заказы. Принять накладную можно и без заполненного справочника."
					actionLabel={onOpenWaybills ? "Открыть накладные" : undefined}
					onAction={onOpenWaybills}
					testId="supply-suppliers-empty"
				/>
			</div>
		);
	}

	const supplierColumns: readonly DenteVirtualColumn<SupplySupplier>[] = [
		{
			key: "supplier",
			header: "Поставщик",
			render: (sup) => (
				<div className="min-w-0">
					<div className="flex flex-wrap items-center gap-2">
						<span className="font-medium text-[var(--ink)] break-words">
							{sup.name}
						</span>
						{!sup.isActive ? (
							<DenteBadge tone="neutral">Неактивен</DenteBadge>
						) : null}
					</div>
					{sup.inn ? (
						<div className="text-xs font-mono text-[var(--ink-muted)] mt-0.5">
							ИНН {sup.inn}
						</div>
					) : null}
				</div>
			),
		},
		{
			key: "leadTime",
			header: "Срок поставки",
			align: "right",
			widthClass: "w-[130px]",
			render: (sup) => (
				<span className="font-mono tabular-nums whitespace-nowrap text-[var(--ink)]">
					{sup.leadTimeDays} дн.
				</span>
			),
		},
		...(!isSoloDoctor
			? [
					{
						key: "paymentTerms",
						header: "Отсрочка оплаты",
						align: "right" as const,
						widthClass: "w-[140px]",
						render: (sup: SupplySupplier) => (
							<span className="text-xs text-[var(--ink-muted)] whitespace-nowrap">
								{sup.paymentTermsDays > 0 ? `${sup.paymentTermsDays} дн.` : "Без отсрочки"}
							</span>
						),
					},
				]
			: []),
		{
			key: "edo",
			header: "Документы",
			widthClass: "w-[150px]",
			render: (sup) => (
				<span className="text-xs text-[var(--ink)]">
					{getDocumentChannelLabel(sup.edoOperator)}
				</span>
			),
		},
		{
			key: "contacts",
			header: "Контакты",
			widthClass: "w-[200px]",
			render: (sup) => (
				<div className="flex items-center justify-between gap-2">
					{sup.phone || sup.email ? (
						<div className="flex flex-col gap-0.5 text-xs text-[var(--ink-muted)] break-words">
							{sup.phone ? <span>{sup.phone}</span> : null}
							{sup.email ? <span>{sup.email}</span> : null}
						</div>
					) : (
						<span className="text-xs text-[var(--ink-muted)]">—</span>
					)}
					{onUpdateSupplier ? (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => void handleToggleSupplierActive(sup)}
						>
							{sup.isActive ? "Отключить" : "Включить"}
						</DenteButton>
					) : null}
				</div>
			),
		},
	];

	return (
		<div className="min-w-0 flex flex-col gap-3" data-testid="supply-suppliers-section">
			{supplierToolbar}
			<DenteVirtualTable<SupplySupplier>
				rows={suppliers}
				columns={supplierColumns}
				getRowKey={(sup) => sup.id}
				ariaLabel="Справочник поставщиков расходников"
				rowHeightPx={56}
				containerHeightPx={520}
				renderMobileCard={(sup) => (
					<div className="flex flex-col gap-1.5 min-w-0 w-full">
						<div className="flex items-start justify-between gap-2">
							<span className="text-sm font-semibold text-[var(--ink)] break-words">
								{sup.name}
							</span>
							{!sup.isActive ? (
								<DenteBadge tone="neutral">Неактивен</DenteBadge>
							) : null}
						</div>
						<div className="text-xs text-[var(--ink-muted)]">
							Срок поставки: {sup.leadTimeDays} дн. · {getDocumentChannelLabel(sup.edoOperator)}
							{!isSoloDoctor && sup.paymentTermsDays > 0
								? ` · Отсрочка ${sup.paymentTermsDays} дн.`
								: ""}
						</div>
						{sup.phone || sup.email ? (
							<div className="text-xs text-[var(--ink)] pt-1 border-t border-[var(--line)] flex flex-col gap-0.5 break-words">
								{sup.phone ? <span>{sup.phone}</span> : null}
								{sup.email ? <span>{sup.email}</span> : null}
							</div>
						) : null}
					</div>
				)}
			/>
		</div>
	);
};
