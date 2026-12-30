/**
 * DENTE CRM — In-App Guidance Cheat Sheet Card
 *
 * Authority: .agents/THE_HAMMER_MASTER_PROMPT.md & Rule 7 Universal 3-Tier Architecture
 * Tier 2 Warm Context: Non-blocking, compact, quick assistance on demand.
 */

import React, { useState } from "react";
import { ChevronDown, ChevronUp, HelpCircle, Keyboard, Sparkles } from "lucide-react";
import { CLINICAL_SHORTCUTS, type ShortcutCategory } from "../../lib/keyboardShortcuts";
import { DenteButton } from "../ui";

export interface GuidanceCheatSheetProps {
	readonly category?: ShortcutCategory | undefined;
	readonly defaultExpanded?: boolean | undefined;
	readonly onOpenFullModal?: (() => void) | undefined;
}

export const GuidanceCheatSheet: React.FC<GuidanceCheatSheetProps> = React.memo(({
	category,
	defaultExpanded = false,
	onOpenFullModal,
}) => {
	const [isExpanded, setIsExpanded] = useState(defaultExpanded);

	const shortcuts = React.useMemo(() => {
		if (!category) return CLINICAL_SHORTCUTS.slice(0, 5);
		return CLINICAL_SHORTCUTS.filter((s) => s.category === category).slice(0, 6);
	}, [category]);

	return (
		<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-xs text-[var(--ink)] overflow-hidden">
			{/* Accordion Toggle Header */}
			<div className="p-2.5 flex items-center justify-between gap-2">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setIsExpanded(!isExpanded)}
					className="flex-1 justify-start text-left max-md:min-h-[44px] font-medium text-[var(--ink)] hover:text-[var(--primary-text)]"
					aria-expanded={isExpanded}
					leftIcon={<Keyboard size={14} className="text-[var(--primary-text)] shrink-0" />}
					rightIcon={
						isExpanded ? (
							<ChevronUp size={14} className="text-[var(--muted)] shrink-0" />
						) : (
							<ChevronDown size={14} className="text-[var(--muted)] shrink-0" />
						)
					}
				>
					<span>Быстрые клавиши рабочего места</span>
					<span className="text-xs text-[var(--muted)]">({shortcuts.length})</span>
				</DenteButton>

				{onOpenFullModal && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onOpenFullModal}
						className="shrink-0 max-md:min-h-[44px]"
					>
						Все клавиши (?)
					</DenteButton>
				)}
			</div>

			{/* Expanded Content */}
			{isExpanded && (
				<div className="p-3 pt-0 border-t border-[var(--line)]/50 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 mt-2">
					{shortcuts.map((item) => (
						<div
							key={item.id}
							className="p-1.5 rounded bg-[var(--paper)] border border-[var(--line)]/50 flex items-center justify-between gap-2"
						>
							<span className="text-xs text-[var(--muted)] truncate" title={item.title}>
								{item.title}
							</span>
							<kbd className="px-1.5 py-0.5 bg-[var(--paper-soft)] rounded border border-[var(--line)] font-mono text-xs font-bold text-[var(--ink)] shrink-0">
								{item.keyCombination}
							</kbd>
						</div>
					))}
				</div>
			)}
		</div>
	);
});

GuidanceCheatSheet.displayName = "GuidanceCheatSheet";
