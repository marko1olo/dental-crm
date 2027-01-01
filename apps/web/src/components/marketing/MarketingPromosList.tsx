/**
 * MarketingPromosList.tsx — Left Column: Active & Archived Clinic Promotions Catalog.
 * Governed by Mandate 8b (<= 120 lines), Mandate 8c, 8e, 8am (Unified Design System).
 */

import React, { useMemo, useState } from "react";
import { Plus, Search, Tag, CheckCircle2, Archive, AlertCircle, RefreshCw } from "lucide-react";
import type { MarketingPromo, PromoStatus } from "./marketingTypes";
import { MarketingPromoCard } from "./MarketingPromoCard";
import { DenteButton } from "../ui/DenteButton";
import { DenteSegmented } from "../ui/DenteSegmented";
import { DenteInput } from "../ui/DenteInput";
import { DenteSelect } from "../ui/DenteSelect";
import { DenteEmptyState } from "../ui/DenteEmptyState";

export interface MarketingPromosListProps {
	readonly promos: readonly MarketingPromo[];
	readonly selectedPromoId: string | null;
	readonly loadError?: string | null | undefined;
	readonly onRetryLoad?: (() => void) | undefined;
	readonly onSelectPromo: (promoId: string) => void;
	readonly onOpenNewPromoModal: () => void;
}

export const MarketingPromosList: React.FC<MarketingPromosListProps> = ({
	promos,
	selectedPromoId,
	loadError,
	onRetryLoad,
	onSelectPromo,
	onOpenNewPromoModal,
}) => {
	const [activeTab, setActiveTab] = useState<PromoStatus>("active");
	const [searchQuery, setSearchQuery] = useState("");

	const activeCount = useMemo(() => promos.filter((p) => p.status === "active").length, [promos]);
	const archivedCount = useMemo(() => promos.filter((p) => p.status === "archived").length, [promos]);

	const filteredPromos = useMemo(() => {
		const q = searchQuery.trim().toLowerCase();
		return promos.filter((p) => {
			if (p.status !== activeTab) return false;
			if (!q) return true;
			return p.title.toLowerCase().includes(q) || p.promoCode.toLowerCase().includes(q) || p.category.toLowerCase().includes(q) || p.discountText.toLowerCase().includes(q);
		});
	}, [promos, activeTab, searchQuery]);

	return (
		<div className="marketing-promos-col" data-testid="marketing-promos-list">
			<div className="marketing-col-header hidden sm:flex items-center justify-between gap-2">
				<DenteSegmented
					size="sm"
					value={activeTab}
					onChange={setActiveTab}
					ariaLabel="Фильтр статуса акций"
					options={[
						{
							value: "active",
							label: "Активные",
							count: activeCount,
							icon: <CheckCircle2 className="w-3.5 h-3.5" />,
							testId: "tab-promos-active",
						},
						{
							value: "archived",
							label: "Архив",
							count: archivedCount,
							icon: <Archive className="w-3.5 h-3.5" />,
							testId: "tab-promos-archived",
						},
					]}
				/>

				{promos.length > 0 && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onOpenNewPromoModal}
						title="Создать новую промо-акцию клиники"
						data-testid="btn-new-promo"
						leftIcon={<Plus className="w-3.5 h-3.5" />}
					>
						Новая
					</DenteButton>
				)}
			</div>

			<div className="flex items-center gap-1.5 w-full min-w-0">
				<div className="flex-1 min-w-0">
					<DenteInput
						value={searchQuery}
						onChange={(e) => setSearchQuery(e.target.value)}
						onClear={searchQuery ? () => setSearchQuery("") : undefined}
						placeholder="Поиск по названию или промокоду…"
						leftIcon={<Search className="w-4 h-4" />}
						data-testid="marketing-promos-search"
					/>
				</div>
				<div className="w-[144px] shrink-0 sm:hidden">
					<DenteSelect
						ariaLabel="Статус акций"
						value={activeTab}
						onChange={(val) => {
							if (val === "active" || val === "archived") setActiveTab(val);
						}}
						options={[
							{ value: "active", label: `Активные (${activeCount})` },
							{ value: "archived", label: `Архив (${archivedCount})` },
						]}
					/>
				</div>
			</div>

			<div className="marketing-promos-scroll">
				{loadError && filteredPromos.length === 0 ? (
					<DenteEmptyState
						icon={<AlertCircle className="w-10 h-10 text-[var(--danger)]" strokeWidth={1.5} />}
						title="Не удалось загрузить акции"
						description={loadError}
						actionLabel={onRetryLoad ? "Повторить" : undefined}
						onAction={onRetryLoad}
						actionIcon={onRetryLoad ? <RefreshCw className="w-4 h-4" /> : undefined}
					/>
				) : filteredPromos.length === 0 ? (
					<DenteEmptyState
						icon={<Tag className="w-10 h-10 text-[var(--ink-muted)]" strokeWidth={1.5} />}
						title={
							searchQuery
								? "Акции по запросу не найдены"
								: promos.length === 0
									? "Добавьте первую акцию для запуска кампании"
									: activeTab === "active"
										? "Нет активных акций"
										: "Архив акций пуст"
						}
					/>
				) : (
					filteredPromos.map((promo) => (
						<MarketingPromoCard key={promo.id} promo={promo} isSelected={promo.id === selectedPromoId} onSelect={onSelectPromo} />
					))
				)}
			</div>
		</div>
	);
};
