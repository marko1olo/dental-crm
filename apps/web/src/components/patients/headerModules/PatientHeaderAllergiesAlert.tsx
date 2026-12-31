import { AlertTriangle, HeartPulse } from "lucide-react";
import React from "react";
import type { SomaticFlagItem } from "./patientHeaderTypes";

export interface PatientHeaderAllergiesAlertProps {
	readonly allergyText: string;
	readonly criticalSomaticFlags: SomaticFlagItem[];
}

export const PatientHeaderAllergiesAlert: React.FC<
	PatientHeaderAllergiesAlertProps
> = ({ allergyText, criticalSomaticFlags }) => {
	if (!allergyText && criticalSomaticFlags.length === 0) {
		return null;
	}

	return (
		<div className="flex flex-col gap-1.5">
			{allergyText && (
				<div
					className="px-3 py-1.5 rounded-xl bg-[var(--bad-bg)] border border-[var(--bad-line)] text-[var(--bad-fg)] text-xs font-medium flex items-center gap-2 shadow-2xs"
					data-testid="header-allergy-alert"
					role="alert"
				>
					<AlertTriangle
						size={15}
						className="shrink-0 text-current"
						aria-hidden="true"
					/>
					<div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
						<span className="font-semibold text-[var(--bad-fg)] shrink-0">
							<span className="sr-only">СТОП-ФАКТОР / АЛЛЕРГИЯ: </span>
							Аллергия / непереносимость:
						</span>
						<span className="font-medium break-words">{allergyText}</span>
					</div>
				</div>
			)}

			{criticalSomaticFlags.length > 0 && (
				<div
					className="px-3 py-1.5 rounded-xl bg-[var(--violet-50)] border border-[var(--violet-200)] text-[var(--violet-700)] text-xs font-medium flex items-center gap-2 shadow-2xs"
					data-testid="header-somatic-alert"
					role="alert"
				>
					<HeartPulse
						size={15}
						className="text-current shrink-0"
						aria-hidden="true"
					/>
					<div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
						<span className="font-semibold text-[var(--violet-700)] shrink-0">
							<span className="sr-only">СОМАТИЧЕСКИЙ СТАТУС: </span>
							Особый статус:
						</span>
						<div className="flex items-center gap-1.5 flex-wrap">
							{criticalSomaticFlags.map((flag) => (
								<span
									key={flag.id}
									className="px-2 py-0.5 rounded-lg bg-[var(--paper)] text-[var(--violet-700)] border border-[var(--violet-200)] text-[11px] font-semibold"
									title={flag.description}
								>
									{flag.titleRu || flag.shortBadge || ("title" in flag && typeof flag.title === "string" ? flag.title : undefined) || flag.id}
								</span>
							))}
						</div>
					</div>
				</div>
			)}
		</div>
	);
};
