import type { Dashboard } from "@dental/shared";
import { ChevronDown, ChevronUp } from "lucide-react";
import React, { useState } from "react";
import { useTranslation } from "../i18n";
import { ShiftIntelligenceSection } from "../components/shift";
import type { ShiftMostLoadedResource } from "../components/shift/intelligence/ShiftIntelligenceAnalyticsGrid";
import { DenteButton } from "../components/ui";
import { EmkControlBoard } from "../components/visit/EmkControlBoard";

export type ShiftSecondaryTab = "emk" | "intelligence";

export interface ShiftSecondaryAccordionState {
	readonly activeTab: ShiftSecondaryTab;
	readonly isExpanded: boolean;
}

export type ShiftSecondaryAccordionAction =
	| { readonly type: "toggle" }
	| { readonly type: "select_tab"; readonly tab: ShiftSecondaryTab };

export function reduceShiftSecondaryAccordionState(
	state: ShiftSecondaryAccordionState,
	action: ShiftSecondaryAccordionAction,
): ShiftSecondaryAccordionState {
	if (action.type === "toggle") {
		return {
			...state,
			isExpanded: !state.isExpanded,
		};
	}
	return {
		activeTab: action.tab,
		isExpanded: true,
	};
}

export interface ShiftSecondaryAccordionProps {
	dashboard?: Dashboard | undefined;
	mostLoadedResource?: ShiftMostLoadedResource | string | null | undefined;
	activeQueueRole?: string | undefined;
	rolesWorthShowing?: boolean | undefined;
	staffRoleLabels?: Record<string, string> | undefined;
	initialExpanded?: boolean | undefined;
	initialTab?: ShiftSecondaryTab | undefined;
}

export const ShiftSecondaryAccordion: React.FC<ShiftSecondaryAccordionProps> = ({
	dashboard,
	mostLoadedResource,
	activeQueueRole,
	rolesWorthShowing,
	staffRoleLabels,
	initialExpanded = false,
	initialTab = "emk",
}) => {
	const { t } = useTranslation("nav");
	const [accordionState, setAccordionState] = useState<ShiftSecondaryAccordionState>({
		activeTab: initialTab,
		isExpanded: initialExpanded,
	});
	const { activeTab: secondaryTab, isExpanded: isSecondaryExpanded } = accordionState;

	return (
		<section
			className="mt-4 rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-xs overflow-hidden"
			data-testid="shift-secondary-accordion"
			aria-label={t("nav.shiftSecondaryAria")}
		>
			<div
				className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-[var(--paper-soft)] ${
					isSecondaryExpanded ? "border-b border-[var(--line)]" : ""
				}`}
			>
				<div className="flex flex-wrap items-center gap-1 rounded-xl bg-[var(--paper)] border border-[var(--line)] p-1">
					<DenteButton
						type="button"
						variant={secondaryTab === "emk" && isSecondaryExpanded ? "secondary" : "ghost"}
						size="sm"
						data-testid="tab-shift-secondary-emk"
						aria-pressed={secondaryTab === "emk" && isSecondaryExpanded}
						className={
							secondaryTab === "emk" && isSecondaryExpanded
								? "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--primary)]/35 font-semibold"
								: "text-[var(--ink-muted)]"
						}
						onClick={() => setAccordionState((prev) => reduceShiftSecondaryAccordionState(prev, { type: "select_tab", tab: "emk" }))}
					>
						{t("nav.shiftSecondaryEmkTab")}
					</DenteButton>
					<DenteButton
						type="button"
						variant={secondaryTab === "intelligence" && isSecondaryExpanded ? "secondary" : "ghost"}
						size="sm"
						data-testid="tab-shift-secondary-intelligence"
						aria-pressed={secondaryTab === "intelligence" && isSecondaryExpanded}
						className={
							secondaryTab === "intelligence" && isSecondaryExpanded
								? "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--primary)]/35 font-semibold"
								: "text-[var(--ink-muted)]"
						}
						onClick={() => setAccordionState((prev) => reduceShiftSecondaryAccordionState(prev, { type: "select_tab", tab: "intelligence" }))}
					>
						{t("nav.shiftSecondaryIntelTab")}
					</DenteButton>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					data-testid="btn-shift-secondary-toggle"
					onClick={() => setAccordionState((prev) => reduceShiftSecondaryAccordionState(prev, { type: "toggle" }))}
					aria-expanded={isSecondaryExpanded}
					rightIcon={isSecondaryExpanded ? <ChevronUp className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>{isSecondaryExpanded ? t("nav.shiftSecondaryCollapse") : t("nav.shiftSecondaryExpand")}</span>
				</DenteButton>
			</div>

			{isSecondaryExpanded && (
				<div className="p-3 sm:p-4">
					{secondaryTab === "emk" ? (
						<EmkControlBoard dashboard={dashboard} />
					) : (
						<ShiftIntelligenceSection
							dashboard={dashboard}
							mostLoadedResource={
								typeof mostLoadedResource === "string"
									? (mostLoadedResource ? { title: mostLoadedResource, utilizationPercent: 0, bookedMinutes: 0 } : null)
									: mostLoadedResource
							}
							activeQueueRole={activeQueueRole}
							rolesWorthShowing={Boolean(rolesWorthShowing)}
							staffRoleLabels={staffRoleLabels}
						/>
					)}
				</div>
			)}
		</section>
	);
};
