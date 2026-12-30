import React from "react";
import { CheckCircle2, ExternalLink } from "lucide-react";
import { DenteButton } from "../../../ui";
import { CLINICAL_LICENSE_ACTIVITIES } from "./clinicLegalTypes";

interface ClinicLicenseActivitiesGridProps {
	activeActivities: string[];
	toggleActivity: (activityId: string) => void;
}

export const ClinicLicenseActivitiesGrid: React.FC<ClinicLicenseActivitiesGridProps> = ({
	activeActivities,
	toggleActivity,
}) => {
	return (
		<div className="pt-3 border-t border-[var(--line)] space-y-2">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="text-xs font-bold text-[var(--ink)]">
					Номенклатурные направления деятельности по лицензии:
				</span>
				<a
					href="https://roszdravnadzor.gov.ru/services/licenses"
					target="_blank"
					rel="noreferrer noopener"
					className="text-xs text-[var(--primary-text)] hover:underline inline-flex items-center gap-1 shrink-0 min-h-[28px] max-md:min-h-[44px] px-1"
				>
					<span>Реестр Росздравнадзора</span>
					<ExternalLink size={11} aria-hidden="true" />
				</a>
			</div>
			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
				{CLINICAL_LICENSE_ACTIVITIES.map((act) => {
					const isChecked = activeActivities.includes(act.id);
					return (
						<DenteButton
							key={act.id}
							type="button"
							variant="secondary"
							multiline={true}
							onClick={() => toggleActivity(act.id)}
							className={`h-auto py-2 px-3 text-left text-xs font-medium justify-between w-full ${
								isChecked
									? "border-[var(--teal)] bg-[rgba(13,148,136,0.08)] text-[var(--ink)]"
									: "bg-[var(--paper-soft)] text-[var(--ink)]"
							}`}
							rightIcon={isChecked ? <CheckCircle2
									size={14}
									className="text-[var(--teal-text)] shrink-0"
									aria-hidden="true"
								/> : undefined}
						>
							<span>{act.label}</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
