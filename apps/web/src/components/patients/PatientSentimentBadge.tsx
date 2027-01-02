import React, { useMemo, useState } from "react";
import { Crown, UserCheck, Clock, ShieldAlert, X } from "lucide-react";
import { DenteButton, DentePopover } from "../ui";
import {
	computePatientSentiment,
	type PatientSentimentType,
	type PatientSentimentInfo,
	type PatientSentimentSubject,
} from "./patientSentimentComputation";

export {
	computePatientSentiment,
	type PatientSentimentType,
	type PatientSentimentInfo,
	type PatientSentimentSubject,
};

export interface PatientSentimentBadgeProps {
	patientId?: string | null | undefined;
	patient?: PatientSentimentSubject | null | undefined;
	ltvRub?: number | null | undefined;
	complianceScore?: number | null | undefined;
	sentiment?: PatientSentimentType | null | undefined;
	variant?: "compact" | "pill" | "detailed" | "card" | undefined;
	showLtv?: boolean | undefined;
	showCompliance?: boolean | undefined;
	interactive?: boolean | undefined;
	className?: string | undefined;
	onClick?: (() => void) | undefined;
}

export const PatientSentimentBadge: React.FC<PatientSentimentBadgeProps> = ({
	patient,
	ltvRub,
	complianceScore,
	sentiment,
	showLtv = true,
	className = "",
	onClick,
}) => {
	const info = useMemo(() => computePatientSentiment(patient, { sentiment, ltvRub, complianceScore }), [patient, sentiment, ltvRub, complianceScore]);
	const [isOpen, setIsOpen] = useState(false);

	const formattedLtv = info.calculatedLtvRub > 0 ? `${info.calculatedLtvRub.toLocaleString("ru-RU")} ₽` : "";

	const triggerButton = (
		<DenteButton
			type="button"
			variant="secondary"
			size="sm"
			onClick={(e) => {
				if (onClick) {
					e.stopPropagation();
					onClick();
					return;
				}
				e.stopPropagation();
			}}
			className="font-bold px-2.5 shadow-2xs hover:border-[var(--teal)] gap-1.5 text-xs"
			data-testid={`sentiment-badge-${info.type}`}
			title={`${info.label} • ${info.shortLabel}`}
			leftIcon={
				info.type === "loyal_vip" ? (
					<Crown className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
				) : info.type === "cancellation_risk" ? (
					<Clock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
				) : info.type === "strict_ids_required" ? (
					<ShieldAlert className="w-3.5 h-3.5 text-rose-500 shrink-0" />
				) : (
					<UserCheck className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
				)
			}
		>
			<span>{info.shortLabel}</span>
			{showLtv && formattedLtv && <span className="dente-money font-sans tabular-nums whitespace-nowrap text-[10px] opacity-75">{formattedLtv}</span>}
		</DenteButton>
	);

	return (
		<div className={`inline-flex items-center shrink-0 ${className}`} data-testid="patient-sentiment-badge-root">
			{onClick ? (
				triggerButton
			) : (
				<DentePopover
					open={isOpen}
					onOpenChange={setIsOpen}
					align="center"
					widthPx={320}
					ariaLabel={info.label}
					trigger={triggerButton}
				>
					{(close) => (
						<div className="space-y-3" data-testid="patient-sentiment-popover">
							<div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--line-subtle)]">
								<div className="font-bold text-sm min-w-0 break-words">{info.label}</div>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={close}
									className="w-7 h-7 md:min-h-[28px] md:min-w-[28px] max-md:min-h-[44px] max-md:min-w-[44px] max-md:h-11 max-md:w-11 p-0 text-[var(--muted)]"
									aria-label="Закрыть"
									leftIcon={<X className="w-4 h-4 shrink-0" />}
								/>
							</div>
							<p className="text-xs text-[var(--muted)] leading-relaxed m-0">{info.description}</p>
							<div className="text-xs font-medium text-[var(--teal-text)] bg-[var(--paper-soft)] p-2 rounded-lg">{info.clinicalDirective}</div>
						</div>
					)}
				</DentePopover>
			)}
		</div>
	);
};

export default PatientSentimentBadge;
