import React from "react";
import { DenteButton } from "../../ui/index.js";

interface MobileStatusSegmentedBarProps {
	activeStatus: "all" | "draft" | "signed";
	totalCount: number;
	onStatusChange: (status: "all" | "draft" | "signed") => void;
}

export function MobileStatusSegmentedBar({
	activeStatus,
	totalCount,
	onStatusChange,
}: MobileStatusSegmentedBarProps) {
	return (
		<div className="px-4">
			<div className="dente-segmented-bar flex w-full p-1 rounded-[14px] bg-[var(--paper-soft)] border border-[var(--line-subtle)] gap-1">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onStatusChange("all")}
					className={`dente-segmented-item flex-1 min-h-[38px] py-1.5 px-3 rounded-[10px] text-[13px] font-medium ${
						activeStatus === "all" ? "active font-bold shadow-sm bg-[var(--paper)] text-[var(--ink)]" : ""
					}`}
					data-active={activeStatus === "all"}
					data-testid="mobile-status-all"
				>
					Все ({totalCount})
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onStatusChange("signed")}
					className={`dente-segmented-item flex-1 min-h-[38px] py-1.5 px-3 rounded-[10px] text-[13px] font-medium ${
						activeStatus === "signed"
							? "active font-bold shadow-sm bg-[var(--paper)] text-emerald-600 dark:text-emerald-400"
							: ""
					}`}
					data-active={activeStatus === "signed"}
					data-testid="mobile-status-signed"
				>
					Подписан ПЭП
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onStatusChange("draft")}
					className={`dente-segmented-item flex-1 min-h-[38px] py-1.5 px-3 rounded-[10px] text-[13px] font-medium ${
						activeStatus === "draft"
							? "active font-bold shadow-sm bg-[var(--paper)] text-amber-600 dark:text-amber-400"
							: ""
					}`}
					data-active={activeStatus === "draft"}
					data-testid="mobile-status-draft"
				>
					Требует подписи
				</DenteButton>
			</div>
		</div>
	);
}
