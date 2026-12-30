import type React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { SPECIALTY_CATEGORIES_META, type SpecialtyCategoryKey } from "../clinicalProtocolsCatalog";
import { DenteButton } from "../../../ui";

export interface ClinicalCatalogSpecialtyTabsProps {
	activeCategory: SpecialtyCategoryKey;
	setActiveCategory: (cat: SpecialtyCategoryKey) => void;
	tabsRef: React.RefObject<HTMLDivElement | null>;
	canScrollLeft: boolean;
	canScrollRight: boolean;
	scrollTabs: (dir: "left" | "right") => void;
	isCatalogReady?: boolean | undefined;
	isCatalogLoading?: boolean | undefined;
}

export function ClinicalCatalogSpecialtyTabs({
	activeCategory,
	setActiveCategory,
	tabsRef,
	canScrollLeft,
	canScrollRight,
	scrollTabs,
	isCatalogReady = true,
	isCatalogLoading = false,
}: ClinicalCatalogSpecialtyTabsProps) {
	return (
		<div className="relative px-2 py-2 border-b border-[var(--glass-border)] bg-[var(--paper-soft)] shrink-0 flex items-center">
			{canScrollLeft && (
				<div className="absolute left-1 z-10 flex items-center pr-2 bg-gradient-to-r from-[var(--paper-soft)] via-[var(--paper-soft)]/90 to-transparent">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => scrollTabs("left")}
						className="w-6 h-6 px-0 bg-[var(--paper-strong)] border-[var(--glass-border)] hover:text-[var(--primary-text)] hover:border-[var(--teal)]"
						aria-label="Прокрутить вкладки влево"
						leftIcon={<ChevronLeft className="w-3.5 h-3.5 shrink-0 text-current" />}
					/>
				</div>
			)}

			<div
				ref={tabsRef}
				className="dente-filter-chips overflow-x-auto no-scrollbar scroll-smooth px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden w-full flex-nowrap"
			>
				{SPECIALTY_CATEGORIES_META.map((meta) => {
					const isActive = activeCategory === meta.key;
					const showCount = isCatalogReady && !(isCatalogLoading && meta.count === 0);
					return (
						<DenteButton
							key={meta.key}
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setActiveCategory(meta.key)}
							className={`dente-filter-chip ${isActive ? "active" : ""}`}
							data-testid={`tab-specialty-${meta.key}`}
						>
							<span>{meta.shortLabel}</span>
							{showCount && (
								<span
									className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono font-bold ${
										isActive
											? "bg-white/20 text-inherit"
											: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border border-[var(--glass-border)]"
									}`}
									data-testid={`tab-specialty-count-${meta.key}`}
								>
									{meta.count}
								</span>
							)}
						</DenteButton>
					);
				})}
			</div>

			{canScrollRight && (
				<div className="absolute right-1 z-10 flex items-center pl-2 bg-gradient-to-l from-[var(--paper-soft)] via-[var(--paper-soft)]/90 to-transparent">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => scrollTabs("right")}
						className="w-6 h-6 px-0 bg-[var(--paper-strong)] border-[var(--glass-border)] hover:text-[var(--primary-text)] hover:border-[var(--teal)]"
						aria-label="Прокрутить вкладки вправо"
						leftIcon={<ChevronRight className="w-3.5 h-3.5 shrink-0 text-current" />}
					/>
				</div>
			)}
		</div>
	);
}
