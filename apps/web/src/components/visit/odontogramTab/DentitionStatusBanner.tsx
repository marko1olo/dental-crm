import React from "react";
import type { DentitionPhaseBadge } from "./visitOdontogramTabTypes";

interface DentitionStatusBannerProps {
	badge: DentitionPhaseBadge | null;
	smartDentitionMode: "adult" | "pediatric" | "mixed";
}

export const DentitionStatusBanner: React.FC<DentitionStatusBannerProps> = React.memo(
	function DentitionStatusBanner({ badge, smartDentitionMode }) {
		if (!badge || smartDentitionMode === "adult") {
			return null;
		}

		return (
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-2 px-3 py-1.5 rounded-lg bg-[var(--teal-surface)] border border-[var(--teal-border)] text-xs">
				<div className="flex items-center gap-2">
					<span className="font-bold text-[var(--ink)]">
						Зубная формула:
					</span>
					<span className="font-semibold text-[var(--teal-text)]">
						{badge.label}
					</span>
				</div>
				<span className="text-[var(--muted)] text-[11px] leading-tight">
					{badge.hint}
				</span>
			</div>
		);
	},
);

DentitionStatusBanner.displayName = "DentitionStatusBanner";
