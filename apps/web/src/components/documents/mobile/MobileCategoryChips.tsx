import React from "react";
import { FileCheck, FileText, Receipt, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../ui/index.js";
import { DentalForm043 } from "../../icons/DentalIcons";
import { MOBILE_CATEGORIES } from "./mobileDocumentsConstants";
import type { MobileCategoryTab } from "./mobileDocumentsTypes";

interface MobileCategoryChipsProps {
	activeCategory: MobileCategoryTab;
	categoryCounts: Record<string, number>;
	onSelectCategory: (id: MobileCategoryTab) => void;
	triggerTactile: () => void;
}

export function MobileCategoryChips({
	activeCategory,
	categoryCounts,
	onSelectCategory,
	triggerTactile,
}: MobileCategoryChipsProps) {
	const renderCategoryIcon = (iconName: string) => {
		switch (iconName) {
			case "contract":
				return <FileText size={14} className="shrink-0 text-blue-500" aria-hidden="true" />;
			case "shield":
				return <ShieldCheck size={14} className="shrink-0 text-[var(--primary)]" aria-hidden="true" />;
			case "act":
				return <FileCheck size={14} className="shrink-0 text-emerald-500" aria-hidden="true" />;
			case "fns":
				return <Receipt size={14} className="shrink-0 text-amber-500" aria-hidden="true" />;
			case "clinical":
				return <DentalForm043 size={14} className="shrink-0 text-[var(--primary)]" aria-hidden="true" />;
			default:
				return <FileText size={14} className="shrink-0" aria-hidden="true" />;
		}
	};

	return (
		<div
			className="flex flex-nowrap items-center gap-1 px-3 pr-6 py-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [mask-image:linear-gradient(to_right,black_0%,black_calc(100%-24px),transparent_100%)]"
			role="tablist"
			aria-label="Категории документов"
		>
			{MOBILE_CATEGORIES.map((cat) => {
				const isActive = activeCategory === cat.id;
				const count = categoryCounts[cat.id] ?? 0;
				return (
					<DenteButton
						key={cat.id}
						type="button"
						variant="secondary"
						size="md"
						role="tab"
						aria-selected={isActive}
						onClick={() => {
							triggerTactile();
							onSelectCategory(cat.id);
						}}
						leftIcon={renderCategoryIcon(cat.iconName)}
						className={`[&.dente-ui-btn]:min-h-[44px] [&.dente-ui-btn]:h-11 [&.dente-ui-btn]:px-2 [&.dente-ui-btn]:py-1.5 rounded-[12px] text-xs font-semibold whitespace-nowrap shrink-0 gap-1 ${
							isActive
								? "[&.dente-ui-btn]:bg-[var(--paper-soft)] [&.dente-ui-btn]:text-[var(--primary)] [&.dente-ui-btn]:border-[var(--primary)] shadow-2xs"
								: "bg-[var(--paper)] text-[var(--ink)] border-[var(--line)] hover:border-[var(--line-strong)]"
						}`}
						data-testid={`mobile-chip-${cat.id}`}
					>
						<span className="inline-flex items-center gap-1">
							<span>{cat.label}</span>
							<span
								className={`text-xs px-1 py-0.2 rounded-full font-bold tabular-nums ${
									isActive
										? "bg-[var(--primary)]/15 text-[var(--primary)]"
										: "bg-[var(--paper-soft)] text-[var(--ink-muted)]"
								}`}
							>
								{count}
							</span>
						</span>
					</DenteButton>
				);
			})}
		</div>
	);
}
