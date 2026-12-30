/**
 * CbctViewportWindowOverrideBadge.tsx — Бейдж «своё ×» для окна с независимой яркостью/контрастом.
 */

import React from "react";
import { X } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface CbctViewportWindowOverrideBadgeProps {
	readonly viewportLabel: string;
	readonly onReset: () => void;
	readonly testId?: string | undefined;
	readonly className?: string | undefined;
}

export const CbctViewportWindowOverrideBadge: React.FC<CbctViewportWindowOverrideBadgeProps> = ({
	viewportLabel,
	onReset,
	testId = "cbct-viewport-window-override-badge",
	className = "",
}) => (
	<DenteButton
		type="button"
		variant="ghost"
		size="sm"
		onClick={(e) => {
			e.stopPropagation();
			onReset();
		}}
		data-testid={testId}
		aria-label={`Сбросить своё окно для «${viewportLabel}»`}
		title={`Сбросить своё окно для «${viewportLabel}»`}
		className={`h-6 min-h-[24px] max-md:h-11 max-md:min-h-[44px] max-md:min-w-[44px] px-2 rounded-full text-[11px] font-medium gap-1 whitespace-nowrap shrink-0 [&.dente-ui-btn]:bg-[rgba(94,234,212,0.16)] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[rgba(94,234,212,0.55)] [&.dente-ui-btn]:text-[var(--ink)] hover:[&.dente-ui-btn]:bg-[rgba(94,234,212,0.24)] ${className}`}
	>
		<span>своё</span>
		<X className="w-3 h-3 shrink-0" strokeWidth={2.25} aria-hidden="true" />
	</DenteButton>
);
