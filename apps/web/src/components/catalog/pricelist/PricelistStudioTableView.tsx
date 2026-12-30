/**
 * apps/web/src/components/catalog/pricelist/PricelistStudioTableView.tsx
 *
 * Десктопная таблица услуг студии прейскуранта DENTE CRM.
 * Декомпозирован строго по Мандату 8b (лимит строк <= 250).
 * Цвета строго var(--primary) (Мандат 8am).
 */

import React, { useMemo } from "react";
import { Edit2, Eye, EyeOff, Layers, Package } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteCheckbox,
	DenteEmptyState,
	DenteInput,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui";
import type { PricelistStudioItem } from "./pricelistCatalogTypes";
import {
	calculateMarginPercent,
	getCategoryDisplayLabel,
	getMatchedTag,
} from "../pricelistCatalogData";

export interface ServiceMarginDisplay {
	readonly hasCost: boolean;
	readonly marginPercent: number | null;
	readonly label: string;
}

export function resolveServiceMarginDisplay(
	priceKopecks: number,
	costKopecks: number | null | undefined,
): ServiceMarginDisplay {
	if (typeof costKopecks !== "number" || !Number.isFinite(costKopecks) || costKopecks <= 0) {
		return { hasCost: false, marginPercent: null, label: "—" };
	}
	const marginPercent = calculateMarginPercent(priceKopecks, costKopecks);
	return {
		hasCost: true,
		marginPercent,
		label: `${marginPercent}%`,
	};
}

export interface PricelistStudioTableViewProps {
	readonly items: readonly PricelistStudioItem[];
	readonly searchQuery: string;
	readonly editingPriceId: string | null;
	readonly inlinePriceInput: string;
	readonly onStartEditPrice: (item: PricelistStudioItem) => void;
	readonly onInlinePriceInputChange: (val: string) => void;
	readonly onInlinePriceSave: (itemId: string) => void;
	readonly onCancelEditPrice: () => void;
	readonly onOpenEdit: (item: PricelistStudioItem) => void;
	readonly onToggleActive: (itemId: string) => void;
	readonly selectedIds?: ReadonlySet<string> | undefined;
	readonly onToggleSelectItem?: ((itemId: string) => void) | undefined;
	readonly onToggleSelectAll?: ((selectAll: boolean) => void) | undefined;
	readonly totalCatalogCount?: number | undefined;
	readonly onLoadPresetCatalog?: (() => void) | undefined;
}

const HighlightMatch: React.FC<{ readonly text: string; readonly query: string }> = ({
	text,
	query,
}) => {
	const trimmed = query.trim();
	if (!trimmed) return <>{text}</>;
	const escaped = trimmed.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
	const regex = new RegExp(`(${escaped})`, "gi");
	const parts = text.split(regex);
	return (
		<>
			{parts.map((part, i) =>
				part.toLowerCase() === trimmed.toLowerCase() ? (
					<mark key={i} className="pricelist-match-highlight">
						{part}
					</mark>
				) : (
					part
				),
			)}
		</>
	);
};

export const PricelistStudioTableView: React.FC<PricelistStudioTableViewProps> = ({
	items,
	searchQuery,
	editingPriceId,
	inlinePriceInput,
	onStartEditPrice,
	onInlinePriceInputChange,
	onInlinePriceSave,
	onCancelEditPrice,
	onOpenEdit,
	onToggleActive,
	selectedIds,
	onToggleSelectItem,
	onToggleSelectAll,
	totalCatalogCount,
	onLoadPresetCatalog,
}) => {
	const allVisibleSelected = Boolean(
		onToggleSelectAll && items.length > 0 && selectedIds && items.every((it) => selectedIds.has(it.id)),
	);

	const columns = useMemo<readonly DenteVirtualColumn<PricelistStudioItem>[]>(
		() => {
			const cols: DenteVirtualColumn<PricelistStudioItem>[] = [];
			if (onToggleSelectItem) {
				cols.push({
					key: "select",
					header: onToggleSelectAll ? (allVisibleSelected ? "✓ Все" : "Выбор") : "Выбор",
					widthClass: "w-[56px]",
					render: (item: PricelistStudioItem) => (
						<DenteCheckbox
							aria-label={`Выбрать услугу ${item.title}`}
							checked={Boolean(selectedIds?.has(item.id))}
							onChange={() => onToggleSelectItem(item.id)}
						/>
					),
				});
			}
			cols.push(
				{
					key: "code",
				header: "Код",
				widthClass: "w-[96px]",
				render: (item) => (
					<span title="Код позиции в каталоге клиники">
						<DenteBadge tone="neutral">
							<HighlightMatch text={item.code} query={searchQuery} />
						</DenteBadge>
					</span>
				),
			},
			{
				key: "title",
				header: "Наименование процедуры",
				render: (item) => {
					const matchedTag = searchQuery.trim() ? getMatchedTag(item, searchQuery) : null;
					return (
						<div className="pricelist-item-title flex items-center gap-1.5 flex-wrap" style={{ opacity: item.isActive ? 1 : 0.55 }}>
							{item.isBundle && (
								<Package className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
							)}
							<span>
								<HighlightMatch text={item.title} query={searchQuery} />
							</span>
							{matchedTag && (
								<span className="pricelist-tag-match-chip" title={`Найдено по тегу / синониму: ${matchedTag}`}>
									#{matchedTag}
								</span>
							)}
						</div>
					);
				},
			},
			{
				key: "category",
				header: "Категория",
				widthClass: "w-[130px]",
				render: (item) => (
					<span className="text-xs text-[var(--ink-muted)]">
						{getCategoryDisplayLabel(item.category)}
					</span>
				),
			},
			{
				key: "duration",
				header: "Время",
				align: "right",
				widthClass: "w-[88px]",
				render: (item) => (
					<span className="text-xs text-[var(--ink-muted)] tabular-nums">
						{item.durationMin > 0 ? `${item.durationMin} мин` : "—"}
					</span>
				),
			},
			{
				key: "price",
				header: "Цена",
				align: "right",
				widthClass: "w-[144px]",
				render: (item) => {
					const isEditingPrice = editingPriceId === item.id;
					if (isEditingPrice) {
						return (
							<DenteInput
								type="text"
								autoFocus
								containerClassName="min-w-0"
								className="pricelist-price-input"
								value={inlinePriceInput}
								onChange={(e) => onInlinePriceInputChange(e.target.value)}
								onBlur={() => onInlinePriceSave(item.id)}
								onKeyDown={(e) => {
									if (e.key === "Enter") onInlinePriceSave(item.id);
									if (e.key === "Escape") onCancelEditPrice();
								}}
							/>
						);
					}
					return (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => onStartEditPrice(item)}
							title="Нажмите для изменения цены"
							aria-label={`Изменить цену услуги ${item.title}`}
						>
							<DenteMoney kopecks={item.priceKopecks} size="xs" />
						</DenteButton>
					);
				},
			},
			{
				key: "margin",
				header: "Маржа",
				align: "right",
				widthClass: "w-[88px]",
				render: (item) => {
					const marginInfo = resolveServiceMarginDisplay(item.priceKopecks, item.costKopecks);
					return (
						<span
							className={`text-xs font-semibold tabular-nums ${
								marginInfo.marginPercent !== null && marginInfo.marginPercent >= 70
									? "text-[var(--primary-text)]"
									: "text-[var(--ink-muted)]"
							}`}
						>
							{marginInfo.label}
						</span>
					);
				},
			},
			{
				key: "actions",
				header: "Действия",
				align: "center",
				widthClass: "w-[156px]",
				render: (item) => (
					<div className="flex items-center justify-center gap-1">
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => onOpenEdit(item)}
							title="Редактировать карточку услуги"
							aria-label="Редактировать услугу"
							leftIcon={<Edit2 className="w-3.5 h-3.5" />}
						/>
						<DenteButton
							variant={item.isActive ? "secondary" : "ghost"}
							size="sm"
							onClick={() => onToggleActive(item.id)}
							aria-pressed={item.isActive}
							title={item.isActive ? "Скрыть услугу из прайса" : "Вернуть услугу в прайс"}
							aria-label={item.isActive ? `Скрыть услугу «${item.title}» из прайса` : `Сделать услугу «${item.title}» активной`}
							leftIcon={
								item.isActive ? (
									<Eye className="w-3.5 h-3.5 text-[var(--primary-text)]" />
								) : (
									<EyeOff className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
								)
							}
						>
							{item.isActive ? "Активна" : "Скрыта"}
						</DenteButton>
					</div>
				),
			},
		);
		return cols;
		},
		[
			allVisibleSelected,
			editingPriceId,
			inlinePriceInput,
			onCancelEditPrice,
			onInlinePriceInputChange,
			onInlinePriceSave,
			onOpenEdit,
			onStartEditPrice,
			onToggleActive,
			onToggleSelectAll,
			onToggleSelectItem,
			searchQuery,
			selectedIds,
		],
	);

	return (
		<div className="relative flex flex-col min-h-0 flex-1">
			<DenteVirtualTable
				rows={items}
				columns={columns}
				getRowKey={(item) => item.id}
				rowHeightPx={52}
				containerHeightPx={557}
				overscan={6}
				ariaLabel="Прейскурант услуг клиники"
			emptyState={
				totalCatalogCount === 0 && !searchQuery.trim() && onLoadPresetCatalog ? (
					<DenteEmptyState
						icon={<Layers className="w-8 h-8" />}
						testId="pricelist-empty-state"
						title="Прайс-лист пуст"
						description="Добавьте услуги вручную, импортируйте CSV или загрузите типовой прайс, чтобы сразу считать сметы."
						actionLabel="Загрузить типовой прайс"
						onAction={onLoadPresetCatalog}
					/>
				) : (
					<DenteEmptyState
						icon={<Layers className="w-8 h-8" />}
						title="Услуги не найдены"
						description="Попробуйте изменить категорию или поисковый запрос"
					/>
				)
			}
			renderMobileCard={(item) => {
				const marginInfo = resolveServiceMarginDisplay(item.priceKopecks, item.costKopecks);
				const isEditingPrice = editingPriceId === item.id;
				return (
					<div
						className="space-y-1.5 sm:space-y-2.5"
						style={{ opacity: item.isActive ? 1 : 0.6 }}
					>
						<div className="flex items-center justify-between gap-2">
							<DenteBadge tone="neutral">
								<HighlightMatch text={item.code} query={searchQuery} />
							</DenteBadge>
							<span className="text-xs text-[var(--ink-muted)]">
								{getCategoryDisplayLabel(item.category)} · {item.durationMin > 0 ? `${item.durationMin} мин` : "—"}
							</span>
						</div>

						<div className="font-semibold text-sm text-[var(--ink)] flex items-center gap-1.5">
							{item.isBundle && (
								<Package className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
							)}
							<HighlightMatch text={item.title} query={searchQuery} />
						</div>

						<div className="pricelist-mobile-card-actions flex flex-wrap items-center justify-between gap-1.5 pt-1.5 sm:pt-2 border-t border-[var(--line)]">
							<div className="flex flex-wrap items-center gap-1.5 min-w-0">
								{isEditingPrice ? (
									<DenteInput
										type="text"
										autoFocus
										containerClassName="min-w-0"
										className="pricelist-price-input"
										value={inlinePriceInput}
										onChange={(e) => onInlinePriceInputChange(e.target.value)}
										onBlur={() => onInlinePriceSave(item.id)}
										onKeyDown={(e) => {
											if (e.key === "Enter") onInlinePriceSave(item.id);
											if (e.key === "Escape") onCancelEditPrice();
										}}
									/>
								) : (
									<DenteButton
										variant="ghost"
										size="sm"
										onClick={() => onStartEditPrice(item)}
										title="Нажмите для изменения цены"
									>
										<DenteMoney kopecks={item.priceKopecks} size="sm" className="font-bold" />
									</DenteButton>
								)}
								{marginInfo.hasCost ? (
									<DenteBadge tone={marginInfo.marginPercent !== null && marginInfo.marginPercent >= 70 ? "success" : "neutral"}>
										Маржа {marginInfo.label}
									</DenteBadge>
								) : null}
							</div>

							<div className="flex items-center gap-1.5 shrink-0 ml-auto">
								<span className="sm:hidden inline-flex">
									<DenteButton
										variant="secondary"
										size="sm"
										onClick={() => onOpenEdit(item)}
										aria-label="Редактировать услугу"
										leftIcon={<Edit2 className="w-4 h-4" />}
									/>
								</span>
								<span className="hidden sm:inline-flex">
									<DenteButton
										variant="secondary"
										size="sm"
										onClick={() => onOpenEdit(item)}
										leftIcon={<Edit2 className="w-3.5 h-3.5" />}
									>
										Изменить
									</DenteButton>
								</span>
								<DenteButton
									variant={item.isActive ? "secondary" : "ghost"}
									size="sm"
									onClick={() => onToggleActive(item.id)}
									aria-pressed={item.isActive}
									title={item.isActive ? "Скрыть услугу из прайса" : "Вернуть услугу в прайс"}
									aria-label={item.isActive ? `Скрыть услугу «${item.title}» из прайса` : `Сделать услугу «${item.title}» активной`}
									leftIcon={
										item.isActive ? (
											<Eye className="w-3.5 h-3.5 text-[var(--primary-text)]" />
										) : (
											<EyeOff className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
										)
									}
								>
									{item.isActive ? "Активна" : "Скрыта"}
								</DenteButton>
							</div>
						</div>
					</div>
				);
			}}
			/>
			<div
				aria-hidden="true"
				className="pointer-events-none hidden md:block h-7 -mt-7 relative z-10 rounded-b-xl bg-gradient-to-t from-[var(--paper)] via-[var(--paper)]/70 to-transparent"
			/>
		</div>
	);
};
