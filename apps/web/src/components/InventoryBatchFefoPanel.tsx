import {
	ArrowDownToLine,
	ArrowUpFromLine,
	CheckCircle2,
	Clock,
	Package,
	Search,
	ShieldAlert,
	Trash2,
	X,
} from "lucide-react";
import React, { useCallback, useMemo, useState } from "react";
import {
	parseStrictFiniteNumber,
	parseStrictRublesToKopecks,
} from "../utils/strictNumberParsing.js";
import { getExpiryTrafficLight } from "./inventory/WarehouseStockTable.js";
import { formatClinicDateRu } from "./inventory/clinicDateHelpers.js";
import type { InventoryItem } from "./inventory/useInventoryLogic.js";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteInput,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "./ui/index.js";

export interface InventoryBatchFefoPanelProps {
	readonly items: readonly InventoryItem[];
	readonly isLoading?: boolean;
	readonly organizationId?: string;
	readonly clinicTimezone?: string | null | undefined;
	readonly onDeductItem: (item: InventoryItem, qty: number) => void;
	readonly onReceiveItem: (item: InventoryItem, qty: number) => void;
	readonly onSelectItem: (item: InventoryItem) => void;
	readonly onWriteOffExpired?: (item: InventoryItem) => void;
}

type FefoFilter = "all" | "expired" | "warning_soon" | "good" | "unknown";

/**
 * Панель партионного учета по срокам годности (FEFO) и партий материалов.
 * Обеспечивает сквозной контроль партий, сроков годности и приоритета отпуска
 * по СанПиН 3.3686-21 и Мандатам 8e, 8n, 8v (лимит <= 800 строк).
 */
export const InventoryBatchFefoPanel: React.FC<InventoryBatchFefoPanelProps> = ({
	items,
	isLoading = false,
	clinicTimezone,
	onDeductItem,
	onReceiveItem,
	onSelectItem,
	onWriteOffExpired,
}) => {
	const [searchQuery, setSearchQuery] = useState("");
	const [activeFilter, setActiveFilter] = useState<FefoFilter>("all");

	// Расчет метаданных партий и FEFO светофора
	const itemsWithFefo = useMemo(() => {
		return items.map((item) => {
			const fefoInfo = getExpiryTrafficLight(item.expirationDate);
			return {
				item,
				fefoInfo,
				daysLeft: fefoInfo.daysLeft,
				status: fefoInfo.status,
			};
		});
	}, [items]);

	// Сводная статистика по партиям
	const stats = useMemo(() => {
		let expiredCount = 0;
		let warningCount = 0;
		let goodCount = 0;
		let unknownCount = 0;
		let totalBatchedStock = 0;

		for (const entry of itemsWithFefo) {
			const qty = parseStrictFiniteNumber(entry.item.stockQuantity);
			if (qty !== null) {
				totalBatchedStock += qty;
			}

			if (entry.status === "expired") {
				expiredCount++;
			} else if (entry.status === "warning_soon") {
				warningCount++;
			} else if (entry.status === "good" || entry.status === "normal") {
				goodCount++;
			} else {
				unknownCount++;
			}
		}

		return {
			total: itemsWithFefo.length,
			expiredCount,
			warningCount,
			goodCount,
			unknownCount,
			totalBatchedStock,
		};
	}, [itemsWithFefo]);

	// Фильтрация и FEFO сортировка (сначала просроченные и скоро истекающие)
	const filteredBatches = useMemo(() => {
		const q = searchQuery.trim().toLowerCase();

		return itemsWithFefo
			.filter((entry) => {
				// Фильтр по поисковому запросу
				if (q) {
					const nameMatch = entry.item.name.toLowerCase().includes(q);
					const lotMatch = Boolean(entry.item.lotNumber?.toLowerCase().includes(q));
					const skuMatch = Boolean(entry.item.sku?.toLowerCase().includes(q));
					const categoryMatch = Boolean(entry.item.category?.toLowerCase().includes(q));
					if (!nameMatch && !lotMatch && !skuMatch && !categoryMatch) {
						return false;
					}
				}

				// Фильтр по статусу FEFO
				if (activeFilter === "expired") {
					return entry.status === "expired";
				}
				if (activeFilter === "warning_soon") {
					return entry.status === "warning_soon";
				}
				if (activeFilter === "good") {
					return entry.status === "good" || entry.status === "normal";
				}
				if (activeFilter === "unknown") {
					return entry.status === "unknown";
				}
				return true;
			})
			.sort((a, b) => {
				// Приоритетная сортировка FEFO:
				// 1. Просроченные (daysLeft <= 0)
				// 2. Скоро истекающие (daysLeft ASC)
				// 3. Нормальные (daysLeft ASC)
				// 4. Без срока (в конце)
				if (a.daysLeft === null && b.daysLeft === null) return 0;
				if (a.daysLeft === null) return 1;
				if (b.daysLeft === null) return -1;
				return a.daysLeft - b.daysLeft;
			});
	}, [itemsWithFefo, searchQuery, activeFilter]);

	type FefoRowEntry = (typeof filteredBatches)[number];

	const renderRowActions = useCallback(
		(entry: FefoRowEntry) => {
			const { item, status } = entry;
			return (
				<div
					className="flex items-center justify-center gap-1.5"
					onClick={(e) => e.stopPropagation()}
				>
					{status === "expired" ? (
						<DenteButton
							variant="destructive-ghost"
							size="sm"
							onClick={() => {
								if (onWriteOffExpired) {
									onWriteOffExpired(item);
								} else {
									onDeductItem(item, 1);
								}
							}}
							title="Списать просроченный материал (утилизация)"
							data-testid={`btn-fefo-dispose-${item.id}`}
							leftIcon={<Trash2 size={12} />}
						>
							Списать просрочку
						</DenteButton>
					) : (
						<>
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={() => onDeductItem(item, 1)}
								title="Списать материал в первоочередном порядке по сроку годности"
								data-testid={`btn-fefo-deduct-${item.id}`}
								leftIcon={<ArrowUpFromLine size={12} className="text-[var(--warn-fg)]" />}
							>
								Списать
							</DenteButton>

							<DenteButton
								variant="secondary"
								size="sm"
								onClick={() => onReceiveItem(item, 1)}
								title="Оприходовать партию материала на склад"
								data-testid={`btn-fefo-receive-${item.id}`}
								leftIcon={<ArrowDownToLine size={12} className="text-[var(--primary-text)]" />}
							>
								Приход
							</DenteButton>
						</>
					)}
				</div>
			);
		},
		[onDeductItem, onReceiveItem, onWriteOffExpired],
	);

	const fefoColumns = useMemo<readonly DenteVirtualColumn<FefoRowEntry>[]>(
		() => [
			{
				key: "name",
				header: "Материал",
				render: ({ item }) => (
					<div className="flex flex-col min-w-0">
						<span className="font-semibold text-xs text-[var(--ink)] truncate">
							{item.name}
						</span>
						{item.sku ? (
							<span className="text-xs text-[var(--ink-muted)] font-mono">
								Арт: {item.sku}
							</span>
						) : null}
					</div>
				),
			},
			{
				key: "lotNumber",
				header: "Номер партии",
				render: ({ item }) =>
					item.lotNumber ? (
						<DenteBadge tone="neutral" className="font-mono font-semibold">
							{item.lotNumber}
						</DenteBadge>
					) : (
						<span className="text-[var(--ink-muted)] text-xs">—</span>
					),
			},
			{
				key: "expirationDate",
				header: "Срок годности",
				render: ({ item }) =>
					item.expirationDate ? (
						<span className="font-mono text-xs text-[var(--ink)] whitespace-nowrap">
							{formatClinicDateRu(item.expirationDate, clinicTimezone)}
						</span>
					) : (
						<span className="text-[var(--ink-muted)] text-xs">Не указан</span>
					),
			},
			{
				key: "status",
				header: "Статус срока",
				render: ({ fefoInfo, status }) => {
					const tone =
						status === "expired"
							? "danger"
							: status === "warning_soon"
								? "warning"
								: status === "good" || status === "normal"
									? "success"
									: "neutral";
					const icon =
						status === "expired" ? (
							<ShieldAlert size={12} />
						) : status === "warning_soon" ? (
							<Clock size={12} />
						) : status === "good" || status === "normal" ? (
							<CheckCircle2 size={12} />
						) : undefined;
					return (
						<DenteBadge tone={tone} icon={icon}>
							{fefoInfo.labelRu}
						</DenteBadge>
					);
				},
			},
			{
				key: "stock",
				header: "Текущий остаток",
				align: "right",
				render: ({ item }) => {
					const qty = parseStrictFiniteNumber(item.stockQuantity);
					const threshold = parseStrictFiniteNumber(item.criticalThreshold);
					const isLow = qty !== null && threshold !== null && qty <= threshold;
					const isOverdraft = qty !== null && qty <= 0;
					return (
						<div className="flex flex-col items-end">
							<span
								className={`font-mono font-bold text-xs ${
									isOverdraft
										? "text-[var(--bad-fg)]"
										: isLow
											? "text-[var(--warn-fg)]"
											: "text-[var(--ink)]"
								}`}
							>
								{qty !== null ? `${qty} ${item.unit || "шт."}` : "—"}
							</span>
							{isOverdraft ? (
								<span
									className="text-xs text-[var(--bad-fg)] font-medium"
									data-testid={`fefo-overdraft-badge-${item.id}`}
								>
									В минус
								</span>
							) : null}
						</div>
					);
				},
			},
			{
				key: "unitCost",
				header: "Цена за ед.",
				align: "right",
				render: ({ item }) => (
					<DenteMoney
						kopecks={parseStrictRublesToKopecks(item.unitCostRub)}
						size="xs"
						align="right"
						emphasize="muted"
					/>
				),
			},
			{
				key: "actions",
				header: "Действия",
				align: "center",
				render: renderRowActions,
			},
		],
		[renderRowActions],
	);

	return (
		<div className="flex flex-col h-full w-full overflow-hidden bg-[var(--paper)] text-[var(--ink)]">
			{/* Верхняя статусная полоса и быстрые фильтры FEFO */}
			<div className="p-3 bg-[var(--paper-soft)] border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
				{/* KPI чипы */}
				<div className="dente-filter-chips flex flex-wrap items-center gap-1.5 text-xs">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => setActiveFilter("all")}
						className={`dente-filter-chip ${activeFilter === "all" ? "active border-[var(--teal-border)] bg-[var(--teal-soft)] text-[var(--primary-text)]" : ""}`}
						data-testid="fefo-filter-all"
						leftIcon={<Package size={13} className="text-[var(--primary-text)]" />}
					>
						<span>Все партии: </span>
						<strong className="font-mono">{stats.total}</strong>
					</DenteButton>

					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => setActiveFilter("expired")}
						className={`dente-filter-chip ${
							activeFilter === "expired"
								? "active border-[var(--bad-fg)]/40 bg-[var(--bad-bg)] text-[var(--bad-fg)] shadow-xs"
								: ""
						}`}
						data-testid="fefo-filter-expired"
						leftIcon={<ShieldAlert size={13} className="text-[var(--bad-fg)]" />}
					>
						<span>Просрочено: </span>
						<strong className="font-mono text-[var(--bad-fg)]">{stats.expiredCount}</strong>
					</DenteButton>

					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => setActiveFilter("warning_soon")}
						className={`dente-filter-chip ${
							activeFilter === "warning_soon"
								? "active border-[var(--warn-fg)]/40 bg-[var(--warn-bg)] text-[var(--warn-fg)] shadow-xs"
								: ""
						}`}
						data-testid="fefo-filter-warning"
						leftIcon={<Clock size={13} className="text-[var(--warn-fg)]" />}
					>
						<span>1–6 мес (отпуск по сроку): </span>
						<strong className="font-mono text-[var(--warn-fg)]">{stats.warningCount}</strong>
					</DenteButton>

					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => setActiveFilter("good")}
						className={`dente-filter-chip ${
							activeFilter === "good"
								? "active border-[var(--ok-fg)]/40 bg-[var(--success-soft)] text-[var(--ok-fg)] shadow-xs"
								: ""
						}`}
						data-testid="fefo-filter-good"
						leftIcon={<CheckCircle2 size={13} className="text-[var(--ok-fg)]" />}
					>
						<span>&gt; 6 мес: </span>
						<strong className="font-mono text-[var(--ok-fg)]">{stats.goodCount}</strong>
					</DenteButton>

					{stats.expiredCount > 0 && (
						<DenteButton
							variant="destructive"
							size="sm"
							onClick={() => {
								const expired = itemsWithFefo.filter((e) => e.status === "expired").map((e) => e.item);
								for (const expItem of expired) {
									if (onWriteOffExpired) {
										onWriteOffExpired(expItem);
									} else {
										const expQty = parseStrictFiniteNumber(expItem.stockQuantity);
										onDeductItem(expItem, expQty !== null && expQty > 0 ? expQty : 1);
									}
								}
							}}
							data-testid="btn-fefo-batch-dispose"
							title="Списать все просроченные партии"
							leftIcon={<Trash2 size={12} />}
						>
							Списать всю просрочку ({stats.expiredCount})
						</DenteButton>
					)}
				</div>

				{/* Поле поиска по партии/материалу */}
				<div className="dente-search-wrap min-w-[200px] max-w-xs shrink-0">
					<Search size={13} className="dente-search-icon" />
					<DenteInput
						type="text"
						value={searchQuery}
						onChange={(e) => setSearchQuery(e.target.value)}
						placeholder="Партия, артикул, материал"
						className="dente-search-input"
						data-testid="fefo-search-input"
					/>
					{searchQuery && (
						<DenteButton
							variant="ghost"
							size="sm"
							className="dente-search-clear h-6 w-6 min-h-0 px-0"
							onClick={() => setSearchQuery("")}
							aria-label="Очистить поиск"
						>
							<X size={12} />
						</DenteButton>
					)}
				</div>
			</div>

			{/* Основной список / таблица партий */}
			<div className="flex-1 overflow-y-auto p-3">
				{isLoading ? (
					<div className="flex items-center justify-center h-48 text-xs text-[var(--ink-muted)] gap-2">
						<Clock className="animate-spin text-[var(--primary-text)]" size={18} />
						<span>Загрузка данных партий и сроков годности...</span>
					</div>
				) : (
					<DenteVirtualTable
						rows={filteredBatches}
						columns={fefoColumns}
						getRowKey={(entry) => entry.item.id}
						rowHeightPx={56}
						containerHeightPx={460}
						onRowClick={(entry) => onSelectItem(entry.item)}
						ariaLabel="Контроль партий и сроков годности"
						emptyState={
							<DenteEmptyState
								icon={<Package className="w-10 h-10" strokeWidth={1.5} />}
								title="Партии материалов не найдены"
								description="Попробуйте изменить поисковый запрос или сбросить фильтры"
							/>
						}
						renderMobileCard={(entry) => {
							const { item, fefoInfo, status } = entry;
							const qty = parseStrictFiniteNumber(item.stockQuantity);
							const isOverdraft = qty !== null && qty <= 0;
							const tone =
								status === "expired"
									? "danger"
									: status === "warning_soon"
										? "warning"
										: status === "good" || status === "normal"
											? "success"
											: "neutral";
							return (
								<DenteCard
									key={item.id}
									onClick={() => onSelectItem(item)}
									className="space-y-2"
									data-testid={`fefo-row-${item.id}`}
								>
									<div className="flex items-start justify-between gap-2">
										<div className="min-w-0">
											<div className="font-semibold text-sm text-[var(--ink)] truncate">
												{item.name}
											</div>
											{item.lotNumber ? (
												<div className="text-xs text-[var(--ink-muted)] font-mono">
													Партия: {item.lotNumber}
												</div>
											) : null}
										</div>
										<DenteBadge tone={tone}>{fefoInfo.labelRu}</DenteBadge>
									</div>
									<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
										<span>
											Остаток: <strong className="font-mono text-[var(--ink)]">{qty !== null ? `${qty} ${item.unit || "шт."}` : "—"}</strong>
											{isOverdraft ? " (В минус)" : ""}
										</span>
										<DenteMoney
											kopecks={parseStrictRublesToKopecks(item.unitCostRub)}
											size="xs"
											align="right"
										/>
									</div>
									<div className="pt-1">{renderRowActions(entry)}</div>
								</DenteCard>
							);
						}}
					/>
				)}
			</div>
		</div>
	);
};

export default InventoryBatchFefoPanel;
