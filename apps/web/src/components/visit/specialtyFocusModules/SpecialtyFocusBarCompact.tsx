import React from "react";
import { ChevronDown, FileText } from "lucide-react";
import { DenteButton } from "../../ui";

export interface SpecialtyFocusBarCompactProps {
	specialtyName: string;
	activeTooth: number | null;
	isProtocolDrawerOpen: boolean;
	setIsProtocolDrawerOpen: (valOrFn: boolean | ((prev: boolean) => boolean)) => void;
}

export function SpecialtyFocusBarCompact({
	specialtyName,
	activeTooth,
	isProtocolDrawerOpen,
	setIsProtocolDrawerOpen,
}: SpecialtyFocusBarCompactProps) {
	return (
		<div
			data-testid="visit-specialty-focus"
			className="specialty-focus-bar-compact flex flex-nowrap items-center justify-between gap-2 px-3 py-1 mb-1.5 rounded-xl sm:rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] shadow-2xs min-h-[44px] sm:min-h-[34px] box-border max-w-full overflow-hidden"
		>
			<div className="flex items-center gap-1.5 min-w-0 flex-1 flex-wrap">
				<span className="text-[11px] font-semibold text-[var(--muted)] shrink-0 hidden sm:inline">
					Фокус:
				</span>
				<span className="text-xs font-semibold text-[var(--ink)] whitespace-nowrap">
					{specialtyName}
				</span>
				{activeTooth ? (
					<span className="text-xs font-mono text-[var(--primary-text,var(--ink-2))] font-bold shrink-0">
						· Зуб {activeTooth}
					</span>
				) : null}
			</div>

			<div className="flex items-center shrink-0">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					data-testid="toggle-specialty-protocol-drawer"
					onClick={() => setIsProtocolDrawerOpen((prev: boolean) => !prev)}
					className="px-2.5 font-bold hover:text-[var(--teal)] shrink-0"
					leftIcon={<FileText className="w-3.5 h-3.5 text-[var(--teal)] shrink-0" />}
					rightIcon={<ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${isProtocolDrawerOpen ? "rotate-180" : ""}`} />}
					title="Развернуть специализированный бланк приема"
					aria-expanded={isProtocolDrawerOpen}
					aria-label="Специализированный клинический бланк"
				>
					<span>
						<span className="hidden sm:inline">Бланк: {specialtyName}</span>
						<span className="sm:hidden">Бланк</span>
					</span>
				</DenteButton>
			</div>
		</div>
	);
}
