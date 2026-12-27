import React, { useRef, useState, useEffect, useCallback } from "react";
import { ChevronRight } from "lucide-react";
import { DenteButton } from "../../ui/index.js";
import type { DocumentCatalogCategory } from "./types";

export interface CatalogCategoryTabsProps {
	activeCategory: DocumentCatalogCategory;
	setActiveCategory: (cat: DocumentCatalogCategory) => void;
	categoryCounts: Record<string, number>;
	existingDocsCount: number;
	onSelectRegistryTab?: (() => void) | undefined;
}

export function CatalogCategoryTabs({
	activeCategory,
	setActiveCategory,
	categoryCounts,
	existingDocsCount,
	onSelectRegistryTab,
}: CatalogCategoryTabsProps): React.JSX.Element {
	const scrollerRef = useRef<HTMLDivElement | null>(null);
	const [canScrollRight, setCanScrollRight] = useState(false);

	const updateScrollHint = useCallback(() => {
		const el = scrollerRef.current;
		if (!el) return;
		setCanScrollRight(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
	}, []);

	useEffect(() => {
		updateScrollHint();
		const el = scrollerRef.current;
		if (!el) return;
		const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateScrollHint) : null;
		observer?.observe(el);
		window.addEventListener("resize", updateScrollHint);
		return () => {
			observer?.disconnect();
			window.removeEventListener("resize", updateScrollHint);
		};
	}, [updateScrollHint, existingDocsCount, categoryCounts.all]);

	const tabs = [
		{
			id: "all" as const,
			label: "Все",
			title: "Все бланки",
			testId: "filter-cat-all",
			count: categoryCounts.all,
		},
		{
			id: "intake" as const,
			label: "Первичный",
			title: "Первичный приём",
			testId: "filter-cat-intake",
		},
		{
			id: "clinical" as const,
			label: "Лечение",
			title: "Лечение",
			testId: "filter-cat-clinical",
		},
		{
			id: "finance_tax" as const,
			label: "Финансы",
			title: "Финансы и ФНС",
			testId: "filter-cat-finance",
		},
		{ id: "refusal" as const, label: "Отказы", title: "Отказы", testId: "filter-cat-refusal" },
		{
			id: "pediatric" as const,
			label: "Детские",
			title: "Детские",
			testId: "filter-cat-pediatric",
		},
		{
			id: "registry" as const,
			label: "Реестр",
			title: "Реестр выданных документов",
			testId: "filter-cat-registry",
			count: existingDocsCount,
		},
	];

	return (
		<div className="relative flex-1 min-w-0 max-w-full flex items-center gap-1">
			<div
				ref={scrollerRef}
				onScroll={updateScrollHint}
				className="dente-segmented-bar inline-flex p-0.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] gap-0.5 overflow-x-auto no-scrollbar min-w-0 flex-1 min-h-[32px] items-center select-none"
				style={
					canScrollRight
						? {
								maskImage: "linear-gradient(to right, #000 0%, #000 calc(100% - 24px), transparent 100%)",
								WebkitMaskImage: "linear-gradient(to right, #000 0%, #000 calc(100% - 24px), transparent 100%)",
							}
						: undefined
				}
				role="tablist"
				aria-label="Категории документов"
			>
				{tabs.map((tab) => {
					const isActive = activeCategory === tab.id;
					return (
						<DenteButton
							key={tab.id}
							type="button"
							variant="ghost"
							size="sm"
							role="tab"
							aria-selected={isActive}
							title={tab.title}
							onClick={() => {
								setActiveCategory(tab.id);
								if (tab.id === "registry") onSelectRegistryTab?.();
							}}
							className={`dente-segmented-item h-7 px-2 rounded-lg text-xs whitespace-nowrap border ${
								isActive
									? "active bg-[var(--paper)] text-[var(--primary-text)] border-[var(--primary)]/40 shadow-2xs font-bold"
									: "bg-transparent border-transparent text-[var(--ink)] hover:bg-[var(--paper)]/70 font-semibold"
							}`}
							data-testid={tab.testId}
						>
							<span>{tab.label}</span>
							{tab.count !== undefined && (
								<>
									{" "}
									<span
										className={`text-xs px-1.5 py-0.5 rounded-full font-bold tabular-nums ${
											isActive
												? "bg-[var(--primary)]/15 text-[var(--primary-text)]"
												: "bg-[var(--line)] text-[var(--ink-muted)]"
										}`}
									>
										{tab.count}
									</span>
								</>
							)}
						</DenteButton>
					);
				})}
			</div>
			{canScrollRight ? (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					aria-label="Показать следующие категории"
					onClick={() => scrollerRef.current?.scrollBy({ left: 180, behavior: "smooth" })}
					className="shrink-0 w-7 h-7 min-w-[28px] min-h-[28px] px-0 rounded-full"
					leftIcon={<ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				/>
			) : null}
		</div>
	);
}
