import { AlertTriangle, CheckCircle2, Zap } from "lucide-react";
import React from "react";
import { DenteBadge } from "../../ui";
import { formatTeethCompactLabel, formatTeethTooltip } from "../appointmentCard/nameFormatters";

export { AppointmentBalanceBadge } from "./AppointmentBalanceBadge";

export function AppointmentAlertBadges({
	isCito,
	collisionMessage,
	hasOpenVisit,
}: {
	isCito: boolean;
	collisionMessage: string | null;
	hasOpenVisit: boolean;
}) {
	return (
		<>
			{isCito && (
				<span
					title="Срочный приём (острая боль)"
					data-testid="appointment-cito-badge"
					className="inline-flex shrink-0"
				>
					<DenteBadge tone="danger" icon={<Zap className="w-3 h-3 shrink-0" />}>
						Срочно
					</DenteBadge>
				</span>
			)}
			{collisionMessage ? (
				<span
					title={collisionMessage}
					data-testid="appointment-collision-badge"
					className="inline-flex shrink-0"
				>
					<DenteBadge tone="warning" icon={<AlertTriangle className="w-3 h-3 shrink-0" />}>
						{collisionMessage}
					</DenteBadge>
				</span>
			) : null}
			{hasOpenVisit ? (
				<span
					className="handoff-lock text-xs break-words"
					title="Открыт прием: пациент закреплен"
				>
					Открыт прием: пациент закреплен
				</span>
			) : null}
		</>
	);
}

export function AppointmentMedicalBadges({
	cardTeeth = [],
	reasonText,
	allergyAlert = null,
	somaticAlert = null,
	labReadinessAlert = null,
}: {
	cardTeeth?: string[] | undefined;
	reasonText?: string | null | undefined;
	allergyAlert?: string | null | undefined;
	somaticAlert?: string | null | undefined;
	labReadinessAlert?: string | null | undefined;
}) {
	const visibleTeeth = reasonText
		? cardTeeth.filter(
				(tooth) => !new RegExp(`(^|[^\\d])${String(tooth).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^\\d]|$)`, "u").test(reasonText),
			)
		: cardTeeth;
	const compactTeethLabel = formatTeethCompactLabel(visibleTeeth);
	const teethTooltip = formatTeethTooltip(visibleTeeth);
	return (
		<>
			{compactTeethLabel && (
				<span
					title={teethTooltip}
					data-testid="appointment-teeth-badge"
					className="inline-flex shrink-0"
				>
					<DenteBadge tone="neutral" className="tabular-nums">
						{compactTeethLabel}
					</DenteBadge>
				</span>
			)}
			{labReadinessAlert && (
				<span
					title={labReadinessAlert}
					data-testid="appointment-lab-readiness-badge"
					className="inline-flex shrink-0"
				>
					<DenteBadge tone="success" icon={<CheckCircle2 className="w-3 h-3 shrink-0" />}>
						{labReadinessAlert}
					</DenteBadge>
				</span>
			)}
			{allergyAlert && (
				<span
					title={allergyAlert}
					data-testid="appointment-card-allergy-badge"
					className="inline-flex shrink-0"
				>
					<DenteBadge tone="warning" icon={<AlertTriangle className="w-3 h-3 shrink-0" />}>
						<span className="truncate max-w-[160px]">{allergyAlert}</span>
					</DenteBadge>
				</span>
			)}
			{somaticAlert && (
				<span
					title={somaticAlert}
					data-testid="appointment-somatic-badge"
					className="inline-flex shrink-0"
				>
					<DenteBadge tone="info">
						<span className="truncate max-w-[160px]">{somaticAlert}</span>
					</DenteBadge>
				</span>
			)}
		</>
	);
}
