import React from "react";
import { AlertTriangle, Building2, CheckCircle2, ClipboardList, Loader2, Lock } from "lucide-react";
import type {
	ProcurementForecastData,
	SupplyPurchaseOrder,
	SupplySupplier,
} from "../../../lib/managerialPnlApi.js";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteStatusBanner,
} from "../../ui/index.js";
import {
	buildSupplierNameMap,
	formatClinicDateRu,
	formatStockNumberRu,
	formatSupplyMoneyRu,
	getDocumentChannelLabel,
	getOrderStatusMeta,
	sumForecastEstimatedKopecks,
	type SupplySectionState,
} from "./supplyViewModel.js";

function SectionLoading({ label }: { readonly label: string }): React.ReactElement {
	return (
		<div
			className="flex items-center justify-center gap-2.5 p-10 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-sm text-[var(--ink-muted)]"
			aria-busy="true"
		>
			<Loader2 className="w-4 h-4 animate-spin shrink-0 text-[var(--primary)]" strokeWidth={1.75} />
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
	readonly onlyDeficit: boolean;
	readonly clinicTimezone?: string | null | undefined;
	readonly onToggleOnlyDeficit: () => void;
	readonly onRetry: () => void;
	readonly onOpenWaybills?: (() => void) | undefined;
	readonly onOpenStock?: (() => void) | undefined;
}

export const SupplyForecastSection: React.FC<SupplyForecastSectionProps> = ({
	state,
	onlyDeficit,
	clinicTimezone,
	onToggleOnlyDeficit,
	onRetry,
	onOpenWaybills,
	onOpenStock,
}) => {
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
	const hasNegativeStock = items.some((it) => it.currentStock < 0);
	const totalKopecks = sumForecastEstimatedKopecks(items);
	const generatedDate = formatClinicDateRu(state.data.generatedAtIso, clinicTimezone);

	return (
		<div className="flex flex-col gap-3 min-w-0" data-testid="supply-forecast-section">
			<div className="flex flex-wrap items-center justify-between gap-2 px-1">
				<span className="text-xs text-[var(--ink-muted)]">
					Расчёт от {generatedDate} по расходу за 30 дн. и записям на 14 дн.
				</span>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onToggleOnlyDeficit}
					clinicalAutonomy={true}
					data-testid="supply-forecast-filter-toggle"
				>
					{onlyDeficit ? "Показать весь расчёт" : "Только дефицит"}
				</DenteButton>
			</div>

			<DenteStatusBanner
				visible={hasNegativeStock}
				tone="warning"
				message="Есть материалы с отрицательным остатком"
				detail="Приём не блокируется, оприходуйте накладную после поставки"
				actionLabel={onOpenWaybills ? "Открыть накладные" : undefined}
				onAction={onOpenWaybills}
			/>

			{items.length === 0 ? (
				<DenteEmptyState
					icon={<CheckCircle2 className="w-10 h-10 text-[var(--ok-fg)]" strokeWidth={1.5} />}
					title={onlyDeficit ? "Дефицита расходников нет" : "Материалов для расчёта пока нет"}
					description={
						onlyDeficit
							? "Запасов хватает с учётом расхода за 30 дней и подтверждённых записей на ближайшие 2 недели."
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
				<>
					<div className="hidden md:block border border-[var(--line)] rounded-xl bg-[var(--paper)] overflow-hidden">
						<table className="w-full border-collapse text-sm">
							<thead>
								<tr className="bg-[var(--paper-soft)] border-b border-[var(--line)] text-xs font-medium text-[var(--ink-muted)]">
									<th className="text-left px-3 py-2.5">Материал</th>
									<th className="text-right px-3 py-2.5 w-[110px]">Остаток</th>
									<th className="text-right px-3 py-2.5 w-[150px]">Расход и план</th>
									<th className="text-right px-3 py-2.5 w-[150px]">К заказу</th>
									<th className="text-left px-3 py-2.5 w-[180px]">Поставщик</th>
									<th className="text-right px-3 py-2.5 w-[130px]">Оценка</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-[var(--line)]">
								{items.map((item) => {
									const hasDeficit = item.deficitBaseUnits > 0;
									return (
										<tr key={item.inventoryItemId} className="hover:bg-[var(--paper-soft)]/50">
											<td className="px-3 py-2.5 align-top">
												<div className="font-medium text-[var(--ink)] break-words">
													{item.inventoryItemName}
												</div>
												{item.sku ? (
													<div className="text-xs font-mono text-[var(--ink-muted)] mt-0.5">
														{item.sku}
													</div>
												) : null}
											</td>
											<td className="px-3 py-2.5 text-right align-top font-mono tabular-nums whitespace-nowrap">
												<span className={item.currentStock < 0 || hasDeficit ? "text-[var(--warn-fg)] font-semibold" : "text-[var(--ink)]"}>
													{formatStockNumberRu(item.currentStock)} {item.unit}
												</span>
											</td>
											<td className="px-3 py-2.5 text-right align-top text-xs text-[var(--ink-muted)] tabular-nums">
												<div>{formatStockNumberRu(item.avgDailyUsage30d)} {item.unit}/дн.</div>
												<div>План 14 дн.: {formatStockNumberRu(item.upcomingBom14d)}</div>
											</td>
											<td className="px-3 py-2.5 text-right align-top tabular-nums">
												{hasDeficit ? (
													<div>
														<span className="font-semibold text-[var(--ink)]">
															{formatStockNumberRu(item.suggestedOrderPacks)} уп.
														</span>
														<div className="text-xs text-[var(--ink-muted)]">
															{formatStockNumberRu(item.suggestedOrderBaseUnits)} {item.unit}
														</div>
													</div>
												) : (
													<DenteBadge tone="success" size="sm">В запасе</DenteBadge>
												)}
											</td>
											<td className="px-3 py-2.5 align-top text-xs">
												<div className="text-[var(--ink)] break-words">
													{item.preferredSupplierName ?? "Не выбран"}
												</div>
												<div className="text-[var(--ink-muted)] mt-0.5">
													Срок: {item.leadTimeDays} дн.
												</div>
											</td>
											<td className="px-3 py-2.5 text-right align-top font-mono tabular-nums whitespace-nowrap text-[var(--ink)] font-medium">
												{formatSupplyMoneyRu(item.estimatedLineTotalKopecks)}
											</td>
										</tr>
									);
								})}
							</tbody>
							{onlyDeficit ? (
								<tfoot>
									<tr className="bg-[var(--paper-soft)] border-t border-[var(--line)]">
										<td colSpan={5} className="px-3 py-2.5 text-xs font-semibold text-[var(--ink)]">
											Итого к заказу ({items.length} поз.)
										</td>
										<td className="px-3 py-2.5 text-right font-mono tabular-nums text-sm font-bold text-[var(--ink)] whitespace-nowrap">
											{formatSupplyMoneyRu(totalKopecks)}
										</td>
									</tr>
								</tfoot>
							) : null}
						</table>
					</div>

					<div className="md:hidden flex flex-col gap-2 min-w-0">
						{items.map((item) => {
							const hasDeficit = item.deficitBaseUnits > 0;
							return (
								<div
									key={item.inventoryItemId}
									className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex flex-col gap-2 min-w-0"
								>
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
											<DenteBadge tone="warning" size="sm">Дозаказ</DenteBadge>
										) : (
											<DenteBadge tone="success" size="sm">В запасе</DenteBadge>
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
										<span className="font-mono font-semibold tabular-nums text-[var(--ink)]">
											{formatSupplyMoneyRu(item.estimatedLineTotalKopecks)}
										</span>
									</div>
								</div>
							);
						})}
						{onlyDeficit ? (
							<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between text-sm font-semibold">
								<span className="text-[var(--ink)]">Итого ({items.length} поз.)</span>
								<span className="font-mono tabular-nums text-[var(--ink)]">
									{formatSupplyMoneyRu(totalKopecks)}
								</span>
							</div>
						) : null}
					</div>
				</>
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
									<DenteBadge tone={statusMeta.tone} size="sm">
										{statusMeta.label}
									</DenteBadge>
								</div>
								<div className="text-xs text-[var(--ink-muted)] mt-1 break-words">
									{supplierName} · от {formatClinicDateRu(order.createdAt, clinicTimezone)}
								</div>
							</div>
							<div className="text-right font-mono tabular-nums text-sm font-bold text-[var(--ink)] shrink-0">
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
										<span className="font-mono tabular-nums text-[var(--ink-muted)] shrink-0">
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
	readonly isSoloDoctor?: boolean | undefined;
	readonly onRetry: () => void;
	readonly onOpenWaybills?: (() => void) | undefined;
	readonly onOpenStock?: (() => void) | undefined;
}

export const SupplySuppliersSection: React.FC<SupplySuppliersSectionProps> = ({
	state,
	isSoloDoctor = false,
	onRetry,
	onOpenWaybills,
	onOpenStock,
}) => {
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
	if (suppliers.length === 0) {
		return (
			<DenteEmptyState
				icon={<Building2 className="w-10 h-10" strokeWidth={1.5} />}
				title="Список поставщиков пуст"
				description="Добавьте поставщиков расходников, чтобы учитывать сроки доставки и формировать заказы. Оприходовать накладную можно и без заполненного справочника."
				actionLabel={onOpenWaybills ? "Открыть накладные" : undefined}
				onAction={onOpenWaybills}
				testId="supply-suppliers-empty"
			/>
		);
	}

	return (
		<div className="min-w-0" data-testid="supply-suppliers-section">
			<div className="hidden md:block border border-[var(--line)] rounded-xl bg-[var(--paper)] overflow-hidden">
				<table className="w-full border-collapse text-sm">
					<thead>
						<tr className="bg-[var(--paper-soft)] border-b border-[var(--line)] text-xs font-medium text-[var(--ink-muted)]">
							<th className="text-left px-3 py-2.5">Поставщик</th>
							<th className="text-right px-3 py-2.5 w-[130px]">Срок поставки</th>
							{!isSoloDoctor ? (
								<th className="text-right px-3 py-2.5 w-[140px]">Отсрочка оплаты</th>
							) : null}
							<th className="text-left px-3 py-2.5 w-[150px]">Документы</th>
							<th className="text-left px-3 py-2.5 w-[200px]">Контакты</th>
						</tr>
					</thead>
					<tbody className="divide-y divide-[var(--line)]">
						{suppliers.map((sup) => (
							<tr key={sup.id} className="hover:bg-[var(--paper-soft)]/50">
								<td className="px-3 py-2.5 align-top">
									<div className="flex flex-wrap items-center gap-2">
										<span className="font-medium text-[var(--ink)] break-words">
											{sup.name}
										</span>
										{!sup.isActive ? (
											<DenteBadge tone="neutral" size="sm">Неактивен</DenteBadge>
										) : null}
									</div>
									{sup.inn ? (
										<div className="text-xs font-mono text-[var(--ink-muted)] mt-0.5">
											ИНН {sup.inn}
										</div>
									) : null}
								</td>
								<td className="px-3 py-2.5 text-right align-top font-mono tabular-nums whitespace-nowrap text-[var(--ink)]">
									{sup.leadTimeDays} дн.
								</td>
								{!isSoloDoctor ? (
									<td className="px-3 py-2.5 text-right align-top text-xs text-[var(--ink-muted)] whitespace-nowrap">
										{sup.paymentTermsDays > 0 ? `${sup.paymentTermsDays} дн.` : "Без отсрочки"}
									</td>
								) : null}
								<td className="px-3 py-2.5 align-top text-xs text-[var(--ink)]">
									{getDocumentChannelLabel(sup.edoOperator)}
								</td>
								<td className="px-3 py-2.5 align-top text-xs text-[var(--ink-muted)] break-words">
									{sup.phone || sup.email ? (
										<div className="flex flex-col gap-0.5">
											{sup.phone ? <span>{sup.phone}</span> : null}
											{sup.email ? <span>{sup.email}</span> : null}
										</div>
									) : (
										<span>—</span>
									)}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>

			<div className="md:hidden flex flex-col gap-2 min-w-0">
				{suppliers.map((sup) => (
					<div
						key={sup.id}
						className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex flex-col gap-1.5 min-w-0"
					>
						<div className="flex items-start justify-between gap-2">
							<span className="text-sm font-semibold text-[var(--ink)] break-words">
								{sup.name}
							</span>
							{!sup.isActive ? (
								<DenteBadge tone="neutral" size="sm">Неактивен</DenteBadge>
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
				))}
			</div>
		</div>
	);
};
