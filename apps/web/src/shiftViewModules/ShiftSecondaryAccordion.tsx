import type { Dashboard } from "@dental/shared";
import { ChevronDown, ChevronUp } from "lucide-react";
import React, { useState } from "react";
import { ShiftIntelligenceSection } from "../components/shift";
import type { ShiftMostLoadedResource } from "../components/shift/intelligence/ShiftIntelligenceAnalyticsGrid";
import { DenteButton } from "../components/ui";
import { EmkControlBoard } from "../components/visit/EmkControlBoard";

export interface ShiftSecondaryAccordionProps {
	dashboard?: Dashboard | undefined;
	mostLoadedResource?: ShiftMostLoadedResource | string | null | undefined;
	activeQueueRole?: string | undefined;
	rolesWorthShowing?: boolean | undefined;
	staffRoleLabels?: Record<string, string> | undefined;
}

export const ShiftSecondaryAccordion: React.FC<ShiftSecondaryAccordionProps> = ({
	dashboard,
	mostLoadedResource,
	activeQueueRole,
	rolesWorthShowing,
	staffRoleLabels,
}) => {
	const [secondaryTab, setSecondaryTab] = useState<"emk" | "intelligence">("emk");
	const [isSecondaryExpanded, setIsSecondaryExpanded] = useState<boolean>(false);

	return (
		<section
			className="mt-4 rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-xs overflow-hidden"
			data-testid="shift-secondary-accordion"
			aria-label="Операционный контроль смены"
		>
			<div
				className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-[var(--paper-soft)] ${
					isSecondaryExpanded ? "border-b border-[var(--line)]" : ""
				}`}
			>
				<div className="flex flex-wrap items-center gap-2">
					<DenteButton
						type="button"
						variant={secondaryTab === "emk" && isSecondaryExpanded ? "secondary" : "ghost"}
						size="sm"
						data-testid="tab-shift-secondary-emk"
						onClick={() => {
							setSecondaryTab("emk");
							if (!isSecondaryExpanded) setIsSecondaryExpanded(true);
						}}
					>
						Контроль качества ЭМК
					</DenteButton>
					<DenteButton
						type="button"
						variant={secondaryTab === "intelligence" && isSecondaryExpanded ? "secondary" : "ghost"}
						size="sm"
						data-testid="tab-shift-secondary-intelligence"
						onClick={() => {
							setSecondaryTab("intelligence");
							if (!isSecondaryExpanded) setIsSecondaryExpanded(true);
						}}
					>
						Операционный контроль смены
					</DenteButton>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					data-testid="btn-shift-secondary-toggle"
					onClick={() => setIsSecondaryExpanded(!isSecondaryExpanded)}
					aria-expanded={isSecondaryExpanded}
					rightIcon={isSecondaryExpanded ? <ChevronUp className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>{isSecondaryExpanded ? "Свернуть" : "Развернуть"}</span>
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
