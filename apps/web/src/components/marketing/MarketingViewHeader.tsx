/**
 * MarketingViewHeader.tsx
 *
 * Шапка маркетингового хаба с табами и единым Primary CTA.
 * Mandate 8am: Exactly ONE primary CTA.
 * Strict <= 120 lines. UTF-8 without BOM.
 */

import React from "react";
import { Megaphone, Plus, BarChart3, Tag, TrendingUp, Users } from "lucide-react";
import { useIsMobile } from "../../hooks/useIsMobile";
import { DenteButton } from "../ui/DenteButton";
import { DenteSegmented } from "../ui/DenteSegmented";
import { DenteSelect } from "../ui/DenteSelect";

export type MarketingTab = "promos" | "recalls" | "romi" | "analytics";

export const MARKETING_TABS = [
	{ id: "romi" as const, label: "Окупаемость рекламы", title: "Окупаемость рекламы и каналов", testId: "tab-nav-romi", Icon: BarChart3 },
	{ id: "promos" as const, label: "Промокоды", title: "Акции и промокоды", testId: "tab-nav-promos", Icon: Tag },
	{ id: "analytics" as const, label: "Воронка лидов", title: "Сквозная аналитика и воронка", testId: "tab-nav-analytics", Icon: TrendingUp },
	{ id: "recalls" as const, label: "Журнал напоминаний", title: "Плановый профосмотр или возврат пациентов", testId: "tab-nav-recalls", Icon: Users },
];

interface MarketingViewHeaderProps {
	activeTab: MarketingTab;
	onSelectTab: (tab: MarketingTab) => void;
	onOpenNewPromoModal: () => void;
}

export function MarketingViewHeader({
	activeTab,
	onSelectTab,
	onOpenNewPromoModal,
}: MarketingViewHeaderProps) {
	const isCompact = useIsMobile(640);
	return (
		<div className="marketing-header-row min-h-[40px] mb-1.5 sm:mb-2 flex flex-nowrap sm:flex-wrap items-center justify-between gap-2 pb-1.5 sm:pb-2 border-b border-[var(--line)]">
			<div className="marketing-header-title-wrap hidden sm:flex items-center gap-2.5 min-w-0 shrink-0">
				<div className="w-8 h-8 rounded-lg flex items-center justify-center bg-[var(--teal-surface)] text-[var(--primary-text)] shrink-0">
					<Megaphone size={18} aria-hidden="true" />
				</div>
				<div className="min-w-0">
					<h2 className="marketing-header-title text-[15px] sm:text-base font-semibold tracking-tight text-[var(--ink)] leading-tight" title="Маркетинг и акции клиники">
						Акции и реклама клиники
					</h2>
				</div>
			</div>
			<h2 className="sr-only sm:hidden">Акции и реклама клиники</h2>

			<div className="flex-1 min-w-0 sm:hidden">
				<DenteSelect
					ariaLabel="Разделы маркетинга"
					value={activeTab}
					onChange={(val) => {
						if (val === "romi" || val === "promos" || val === "analytics" || val === "recalls") {
							onSelectTab(val);
						}
					}}
					options={MARKETING_TABS.map(({ id, label }) => ({
						value: id,
						label,
					}))}
				/>
			</div>

			{activeTab === "promos" && (
				<div className="marketing-header-actions flex items-center gap-2 shrink-0 sm:ml-auto sm:order-3">
					<DenteButton
						variant="primary"
						size="md"
						onClick={onOpenNewPromoModal}
						data-testid="btn-marketing-primary-cta"
						title="Создать новую рекламную кампанию или акцию"
						leftIcon={<Plus className="w-4 h-4" />}
					>
						{isCompact ? "Акция" : "Запустить акцию"}
					</DenteButton>
				</div>
			)}

			<nav className="hidden sm:block min-w-0 flex-1 order-3 sm:order-2 overflow-x-auto no-scrollbar" aria-label="Разделы маркетинга">
				<DenteSegmented
					size="sm"
					value={activeTab}
					onChange={onSelectTab}
					ariaLabel="Разделы маркетинга"
					options={MARKETING_TABS.map(({ id, label, testId, Icon }) => ({
						value: id,
						label,
						testId,
						icon: <Icon className="w-3.5 h-3.5" aria-hidden="true" />,
					}))}
				/>
			</nav>
		</div>
	);
}
