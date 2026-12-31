import React, { useCallback, useEffect, useRef, useState } from "react";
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
	const scrollerRef = useRef<HTMLDivElement | null>(null);
	const [canScrollRight, setCanScrollRight] = useState(true);

	const updateScrollFade = useCallback(() => {
		const el = scrollerRef.current;
		if (!el) return;
		setCanScrollRight(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
	}, []);

	useEffect(() => {
		updateScrollFade();
		const el = scrollerRef.current;
		if (!el) return;
		const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateScrollFade) : null;
		observer?.observe(el);
		window.addEventListener("resize", updateScrollFade);
		return () => {
			observer?.disconnect();
			window.removeEventListener("resize", updateScrollFade);
		};
	}, [updateScrollFade, categoryCounts.all]);

	const renderCategoryIcon = (iconName: string) => {
		switch (iconName) {
			case "contract":
				return <FileText size={14} className="shrink-0 text-[var(--info-fg)]" aria-hidden="true" />;
			case "shield":
				return <ShieldCheck size={14} className="shrink-0 text-[var(--primary-text)]" aria-hidden="true" />;
			case "act":
				return <FileCheck size={14} className="shrink-0 text-[var(--ok-fg)]" aria-hidden="true" />;
			case "fns":
				return <Receipt size={14} className="shrink-0 text-[var(--warn-fg)]" aria-hidden="true" />;
			case "clinical":
				return <DentalForm043 size={14} className="shrink-0 text-[var(--primary-text)]" aria-hidden="true" />;
			default:
				return <FileText size={14} className="shrink-0" aria-hidden="true" />;
		}
	};

	return (
		<div
			ref={scrollerRef}
			onScroll={updateScrollFade}
			className="flex flex-nowrap items-center gap-1.5 px-3 py-0.5 w-full min-w-0 max-w-full overflow-x-auto overscroll-x-contain no-scrollbar"
			style={
				canScrollRight
					? {
							maskImage: "linear-gradient(to right, #000 0%, #000 calc(100% - 28px), transparent 100%)",
							WebkitMaskImage: "linear-gradient(to right, #000 0%, #000 calc(100% - 28px), transparent 100%)",
						}
					: undefined
			}
			role="group"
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
						aria-pressed={isActive}
						onClick={() => {
							triggerTactile();
							onSelectCategory(cat.id);
						}}
						leftIcon={<span className="hidden min-[420px]:inline-flex">{renderCategoryIcon(cat.iconName)}</span>}
						className={`[&.dente-ui-btn]:min-h-[44px] [&.dente-ui-btn]:h-11 [&.dente-ui-btn]:px-3 [&.dente-ui-btn]:py-1 rounded-[12px] text-xs font-semibold whitespace-nowrap shrink-0 gap-1.5 ${
							isActive
								? "[&.dente-ui-btn]:bg-[var(--paper-soft)] [&.dente-ui-btn]:text-[var(--primary-text)] [&.dente-ui-btn]:border-[var(--primary)] shadow-2xs"
								: "bg-[var(--paper)] text-[var(--ink)] border-[var(--line)] hover:border-[var(--line-strong)]"
						}`}
						data-testid={`mobile-chip-${cat.id}`}
					>
						<span className="inline-flex items-center gap-1.5">
							<span>{cat.label}</span>
							{cat.id !== "all" ? (
								<>
									{" "}
									<span
										className={`text-xs px-1.5 py-0.5 rounded-full font-bold tabular-nums leading-none ${
											isActive
												? "bg-[var(--teal-soft)] text-[var(--primary-text)]"
												: "bg-[var(--paper-soft)] text-[var(--ink-muted)]"
										}`}
									>
										{count}
									</span>
								</>
							) : null}
						</span>
					</DenteButton>
				);
			})}
		</div>
	);
}
