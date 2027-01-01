import type React from "react";
import { Phone } from "lucide-react";
import { formatPhoneDisplay } from "../../AppHelpers";
import { sanitizeTelHref } from "../../utils/inputSanitation";
import {
	RECALL_CYCLE_CATALOG,
	formatHumanRecallBadge,
	type PatientRecallRecord,
	type RecallContactStatus,
} from "./patientRecallEngine";
import { formatVisitDate, getRecommendedProcedureTitle } from "./RecallPatientRowCardHelpers";
import { RecallPatientRowCardActions } from "./RecallPatientRowCardActions";

export interface RecallPatientRowCardProps {
	readonly candidate: PatientRecallRecord;
	readonly isPrimaryCard?: boolean | undefined;
	readonly isScriptActive?: boolean | undefined;
	readonly onBook: (candidate: PatientRecallRecord) => void;
	readonly onToggleScript: (candidate: PatientRecallRecord) => void;
	readonly onTogglePreview?: ((candidate: PatientRecallRecord) => void) | undefined;
	readonly onWhatsApp: (candidate: PatientRecallRecord) => void;
	readonly onTelegram: (candidate: PatientRecallRecord) => void;
	readonly onCopySms: (candidate: PatientRecallRecord) => void;
	readonly onInviteCheckup?: ((candidate: PatientRecallRecord) => void) | undefined;
	readonly onStatusUpdate: (candidateId: string, status: RecallContactStatus) => void;
	readonly clinicTimezone?: string | null | undefined;
}

export const RecallPatientRowCard: React.FC<RecallPatientRowCardProps> = ({
	candidate,
	isPrimaryCard = false,
	isScriptActive = false,
	onBook,
	onToggleScript,
	onTogglePreview,
	onWhatsApp,
	onTelegram,
	onCopySms,
	onInviteCheckup,
	onStatusUpdate,
	clinicTimezone,
}) => {
	const cycleDef = RECALL_CYCLE_CATALOG[candidate.cycleType];
	const badge = formatHumanRecallBadge({
		urgencyStatus: candidate.urgencyStatus,
		daysOverdue: candidate.daysOverdue,
		dueDate: candidate.dueDate,
		status: candidate.status,
	});

	const recommendedProcedure = getRecommendedProcedureTitle(candidate.cycleType);
	const cycleShortTitle = cycleDef?.shortTitle || candidate.cycleType;
	const showCycleTag = candidate.cycleType !== "standard_prophylaxis";
	const telHref = sanitizeTelHref(candidate.phone);

	return (
		<article
			className="recall-patient-card"
			data-testid={`recall-hub-row-${candidate.id}`}
			style={{ minHeight: "52px" }}
		>
			<div className="recall-patient-card__main">
				<div className="recall-patient-card__header">
					<h4 className="recall-patient-card__name">{candidate.fullName}</h4>
					<span
						className={`recall-badge recall-badge--${badge.badgeClass}`}
						data-testid={`recall-badge-${candidate.id}`}
					>
						{badge.badgeText}
					</span>
				</div>

				<div className="recall-patient-card__details">
					<span className="recall-patient-card__procedure">
						{recommendedProcedure}
					</span>
					<span className="recall-patient-card__last-visit">
						Прошлый визит: {formatVisitDate(candidate.lastVisitDate, clinicTimezone)}
					</span>
					{candidate.attendingDoctorName && (
						<span className="recall-patient-card__doctor">
							Врач: {candidate.attendingDoctorName}
						</span>
					)}
				</div>

				<div className="recall-patient-card__meta">
					{telHref ? (
						<a
							href={telHref}
							className="recall-patient-card__phone"
							title="Позвонить пациенту"
						>
							<Phone size={14} className="shrink-0" aria-hidden="true" />
							<span>{formatPhoneDisplay(candidate.phone)}</span>
						</a>
					) : candidate.phone?.trim() ? (
						<span className="recall-patient-card__phone">
							<Phone size={14} className="shrink-0" aria-hidden="true" />
							<span>{formatPhoneDisplay(candidate.phone)}</span>
						</span>
					) : (
						<span className="recall-patient-card__no-phone">телефон не указан</span>
					)}
					{showCycleTag && (
						<span className="recall-cycle-tag">
							{cycleShortTitle}
						</span>
					)}
				</div>
			</div>

			<RecallPatientRowCardActions
				candidate={candidate}
				isPrimaryCard={isPrimaryCard}
				isScriptActive={isScriptActive}
				onBook={onBook}
				onToggleScript={onToggleScript}
				onTogglePreview={onTogglePreview}
				onWhatsApp={onWhatsApp}
				onTelegram={onTelegram}
				onCopySms={onCopySms}
				onInviteCheckup={onInviteCheckup}
				onStatusUpdate={onStatusUpdate}
			/>
		</article>
	);
};
