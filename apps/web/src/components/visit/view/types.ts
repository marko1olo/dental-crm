import type { TreatmentPlanItem, TreatmentPlanScenario, VisitCloseChecklistItem } from "@dental/shared";
import type React from "react";
import type { SoftPeerPresence } from "../../../hooks/useSoftPresence";
import type { VisitCriticalBadge } from "./visitCriticalBadges";
import type {
	VisitAppointmentEntity,
	VisitDoctorEntity,
	VisitLoadedTreatmentPlan,
	VisitNoteForm,
	VisitNoteFormExtended,
	VisitPatientEntity,
	VisitPrimaryActionConfig,
	VisitViewProps,
} from "./VisitViewProps";

export type {
	VisitAppointmentEntity,
	VisitDoctorEntity,
	VisitLoadedTreatmentPlan,
	VisitNoteForm,
	VisitNoteFormExtended,
	VisitPatientEntity,
	VisitPrimaryActionConfig,
	VisitViewProps,
};

export type VisitSubViewTabType = "odontogram" | "emk" | "diagnostics" | "plan" | "consents" | "anamnesis" | string;

export interface VisitViewHeaderProps {
	activePatient: VisitPatientEntity | null | undefined;
	patientAge: string | null;
	activeAppointment?: VisitAppointmentEntity | null | undefined;
	activeVisitId?: string | null | undefined;
	activeDoctor?: VisitDoctorEntity | null | undefined;
	activePatientCriticalBadges: readonly VisitCriticalBadge[];
	consolidatedAllergyChip: string | null;
	consolidatedSomaticChip?: string | null;
	activePeers: readonly SoftPeerPresence[];
	summaryText: string | null;
	visitNoteForm?: VisitNoteFormExtended | undefined;
	updateVisitNoteField?: ((field: string, value: unknown) => void) | undefined;
	handleApplySomaticNormQuick: () => void;
	handlePrintClinicalDiaryFast?: (() => void) | undefined;
	handlePrintForm043uFast: () => void;
	handlePrintCompletedActFast: () => void;
	handlePrintEstimateFast: () => void;
	handlePrintInformedConsentFast: () => void;
	handleOpenLabOrder: () => void;
	setIsEmergencyModalOpen: (open: boolean) => void;
	handleFinishVisitAction: () => void;
	setIsQueueCockpitForced: (forced: boolean) => void;
	setSelectedPatientId?: ((id: string | null) => void) | undefined;
	appLogic?: { setSelectedPatientId?: ((id: string | null) => void) | undefined; [key: string]: unknown } | null | undefined;
	isHeaderMoreMenuOpen: boolean;
	setIsHeaderMoreMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
	headerMoreMenuRef: React.RefObject<HTMLDivElement | null>;
	setIsDoctorShiftModalOpen: (open: boolean) => void;
	setIsPriceValidatorModalOpen: (open: boolean) => void;
	setIsStagePaymentModalOpen: (open: boolean) => void;
	setIsWarrantyModalOpen?: ((open: boolean) => void) | undefined;
	setIsVisitSummaryModalOpen?: ((open: boolean) => void) | undefined;
	setIsPrescriptionModalOpen?: ((open: boolean) => void) | undefined;
	onOpenVisiographComparison?: (() => void) | undefined;
	setIsVisiographComparisonModalOpen?: ((open: boolean) => void) | undefined;
}

export interface VisitTabItem {
	id: string;
	testId: string;
	label: string;
}

export interface VisitTabNavProps {
	activeTab: string;
	onTabChange: (tabId: string) => void;
	trailingSlot?: React.ReactNode | undefined;
}

export interface VisitActionFooterProps {
	loadedTreatmentPlan: VisitLoadedTreatmentPlan | null | undefined;
	activeAppointment: VisitAppointmentEntity | null | undefined;
	activePatient: VisitPatientEntity | null | undefined;
	visitSubViewTab: string;
	safeVisitPrimaryAction: VisitPrimaryActionConfig;
	isTreatmentPlanExpiredSoft: boolean;
	treatmentPlanAgeDays: number;
	props: VisitViewProps;
	transcript: string;
	setTranscript?: ((val: string | ((prev: string) => string)) => void) | undefined;
	isTranscriptPolishing?: boolean | undefined;
	polishTranscript?: (() => Promise<void> | void) | undefined;
	updateVisitNoteField?: ((field: string, val: string) => void) | undefined;
	visitNoteForm?: VisitNoteFormExtended | undefined;
	handlePrintClinicalDiaryFast?: (() => void) | undefined;
	handlePrintMedicalCardFast?: (() => void) | undefined;
	handlePrintForm043uFast?: (() => void) | undefined;
	setIsPriceValidatorModalOpen: (open: boolean) => void;
	setIsStagePaymentModalOpen: (open: boolean) => void;
	openCloseChecklistSection?: ((task: VisitCloseChecklistItem) => void) | undefined;
}
