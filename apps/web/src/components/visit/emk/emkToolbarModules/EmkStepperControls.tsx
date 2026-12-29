import React from "react";
import {
	MOBILE_EMK_STEPS,
	isEmkTabFilled,
	isEmkTabActive,
} from "./emkToolbarTypes";
import { DenteButton } from "../../../ui";

export interface EmkStepperControlsProps {
	activeEmkTab: string;
	setActiveEmkTab: (tabId: string) => void;
	onTabChange?: ((tabId: string) => void) | undefined;
	noteForm?: Record<string, unknown>;
}

export function EmkStepperControls({
	activeEmkTab,
	setActiveEmkTab,
	noteForm = {},
}: EmkStepperControlsProps) {
	return (
		<div
			className="emk-tabs-container sm:!hidden w-full min-w-0 bg-[var(--paper-soft)] border-t border-[var(--line)] box-border"
			role="tablist"
			aria-label="Вкладки разделов приема"
			data-testid="emk-tabs-container"
		>
			{/* Мобильный вариант (Apple HIG Segmented Control, 44px touch targets) */}
			<div className="flex sm:hidden items-center p-1 gap-1 w-full min-w-0">
				{MOBILE_EMK_STEPS.map((step) => {
					const isFilled = isEmkTabFilled(step.id, noteForm);
					const isActive = isEmkTabActive(step.id, activeEmkTab, noteForm);
					return (
						<DenteButton
							key={step.id}
							type="button"
							variant="ghost"
							size="sm"
							role="tab"
							aria-selected={isActive}
							className={`mobile-segmented-btn flex-1 min-h-[40px] px-0.5 text-[11.5px] sm:text-[12px] gap-0.5 touch-manipulation select-none whitespace-nowrap overflow-hidden text-ellipsis ${
								isActive
									? "active bg-[var(--paper)] text-[var(--ink)] border-[var(--line)] shadow-xs font-semibold"
									: "text-[var(--ink-muted)] hover:text-[var(--ink)] font-medium"
							}`}
							onClick={() => setActiveEmkTab(step.id)}
						>
							<span className="hidden sm:inline">{step.label}</span>
							<span className="sm:hidden">{step.shortLabel || step.label}</span>
							{isFilled && (
								<span
									className={`inline-block align-middle w-1.5 h-1.5 rounded-full shrink-0 ${
										isActive
											? "bg-[var(--teal,#0d9488)] ring-1 ring-[var(--teal)]/40"
											: "bg-emerald-500/80"
									}`}
									title="Раздел заполнен"
								/>
							)}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
}
