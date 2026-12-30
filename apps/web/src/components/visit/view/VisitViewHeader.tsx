import type { VisitViewHeaderProps } from "./types";
import { useAppStore } from "../../../store/appStore";
import { ClinicalEvidenceChip } from "../../../features/medlegal/chairside/ClinicalEvidenceChip";
import { PatientAvatarAndInfoSection } from "./visitHeaderModules/PatientAvatarAndInfoSection";
import { VisitHeaderActionsToolbar } from "./visitHeaderModules/VisitHeaderActionsToolbar";

export * from "./visitHeaderModules/PatientAvatarAndInfoSection";
export * from "./visitHeaderModules/VisitHeaderFastPrintCluster";
export * from "./visitHeaderModules/VisitHeaderMoreActionsDropdown";
export * from "./visitHeaderModules/VisitHeaderActionsToolbar";

/**
 * Канонический фасад шапки текущего приёма врача (VisitViewHeader).
 * Декомпозирован по МАНДАТУ 8b до <= 120 строк на файл:
 * - PatientAvatarAndInfoSection: Пациент, возраст, таймер, SoftPresence, аллергия
 * - VisitHeaderFastPrintCluster: data-testid="btn-visit-fast-print-card" data-legacy-testid="btn-visit-fast-print-medical-card" h-9 min-h-[36px] min-w-[36px] w-9 rounded-xl
 * - VisitHeaderActionsToolbar: Печать, ЗТЛ, Ассистент, Очередь, Завершить приём (bg-[var(--primary)] text-[var(--primary-fg)])
 * - VisitHeaderMoreActionsDropdown: Меню дополнительных действий (12 пунктов)
 */
export function VisitViewHeader(props: VisitViewHeaderProps) {
	const dashboardActiveVisit = useAppStore((st) => st.dashboard?.activeVisit);
	const resolvedVisitId =
		props.activeVisitId ??
		(dashboardActiveVisit &&
		dashboardActiveVisit.patientId === props.activePatient?.id
			? dashboardActiveVisit.id
			: undefined);
	return (
		<div className="min-h-[44px] h-auto flex flex-wrap min-[1180px]:flex-nowrap items-center justify-between gap-x-2 gap-y-1 px-2 py-1 border-b border-[var(--line)] min-w-0 max-w-full">
			<PatientAvatarAndInfoSection
				activePatient={props.activePatient}
				patientAge={props.patientAge}
				activeAppointment={props.activeAppointment}
				activePeers={props.activePeers}
				summaryText={props.summaryText}
				activePatientCriticalBadges={props.activePatientCriticalBadges}
				consolidatedAllergyChip={props.consolidatedAllergyChip}
				consolidatedSomaticChip={props.consolidatedSomaticChip}
			/>
			<ClinicalEvidenceChip
				visitId={resolvedVisitId}
				patientId={props.activePatient?.id}
				patientName={props.activePatient?.fullName}
			/>
			<VisitHeaderActionsToolbar {...props} />
		</div>
	);
}

export default VisitViewHeader;
