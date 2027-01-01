import React from "react";
import { Check, ChevronDown, ChevronRight, Clock, ShieldCheck, User } from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { ToothMolar } from "../../icons/DentalIcons";
import type { ClinicalVisitItem } from "./types";

interface HistoryTimelineDesktopRowProps {
	visit: ClinicalVisitItem;
	isExpanded: boolean;
	formattedDateStr: string;
	onToggle: () => void;
}

export const HistoryTimelineDesktopRow: React.FC<HistoryTimelineDesktopRowProps> = ({
	visit,
	isExpanded,
	formattedDateStr,
	onToggle,
}) => {
	const clinicLocale = useClinicLocale();
	const moneyOpts = {
		currencyCode: clinicLocale.currencyCode,
		locale: clinicLocale.staffUiLocale,
		trimWholeFraction: true,
	};
	return (
		<div
			className="clinical-visit-compact-row hidden md:flex"
			onClick={onToggle}
			role="button"
			tabIndex={0}
			onKeyDown={(e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					onToggle();
				}
			}}
			aria-expanded={isExpanded}
			title="Нажмите, чтобы развернуть протокол приёма"
		>
			<div className="clinical-visit-left-pills">
				<span className={`clinical-row-chevron-badge ${isExpanded ? "expanded" : ""}`} aria-hidden="true">
					{isExpanded ? (
						<ChevronDown className="w-3.5 h-3.5 text-[var(--teal-text)]" />
					) : (
						<ChevronRight className="w-3.5 h-3.5" />
					)}
				</span>

				<span className="clinical-pill clinical-pill-date">
					<Clock className="w-3 h-3 text-[var(--muted)]" />
					<span>{formattedDateStr}</span>
				</span>

				{visit.toothNumber ? (
					<span className="clinical-pill clinical-pill-tooth" data-testid={`pill-tooth-${visit.toothNumber}`}>
						<ToothMolar className="w-3.5 h-3.5 text-[var(--teal-text)]" />
						<span>Зуб {visit.toothNumber}</span>
					</span>
				) : (
					<span className="clinical-pill text-[var(--muted)]">
						<span>Общий приём</span>
					</span>
				)}

				<span className="clinical-pill clinical-pill-diagnosis" title={`${visit.diagnosisCode} ${visit.diagnosisTitle}`}>
					<span className="font-mono text-[var(--teal-text)] font-black">
						{visit.diagnosisCode}
					</span>
					<span className="truncate">{visit.diagnosisTitle}</span>
				</span>

				<span className="clinical-pill clinical-pill-doctor hidden md:inline-flex">
					<User className="w-3 h-3 text-[var(--muted)]" />
					<span>{visit.doctorName}</span>
				</span>

				<span className="clinical-pill text-[10px] hidden lg:inline-flex bg-[var(--paper-soft)] text-[var(--ink-muted)]">
					{visit.specialtyLabelRu}
				</span>
			</div>

			<div className="clinical-visit-right-pills">
				<span className="clinical-pill clinical-pill-amount">
					{formatMajorDisplayMoney(visit.amountRub, moneyOpts)}
				</span>

				<span className="clinical-pill clinical-pill-status-paid">
					<Check className="w-3 h-3" />
					<span>Оплачен</span>
				</span>

				{visit.warrantyUntil && (
					<span className="clinical-pill clinical-pill-warranty hidden sm:inline-flex" title="Гарантийный период на манипуляцию">
						<ShieldCheck className="w-3 h-3 text-indigo-500" />
						<span>Гарантия до {visit.warrantyUntil}</span>
					</span>
				)}
			</div>
		</div>
	);
};
