import type {
	DoctorShiftAppointment,
	DoctorAppointmentStatus,
	EmrBatchSigningSession,
	RawAppointmentInput,
	RawChairInput,
	RawPatientInput,
	calculateDoctorShiftEarnings,
} from "@dental/shared";
import type { DoctorShiftStats } from "../../shift/DoctorShiftControlBar";
import type { DoctorShiftEmrSummary } from "../../shift/doctorShiftClose/doctorShiftCloseTypes";

export type DoctorShiftTab =
	| "all"
	| "in_chair"
	| "waiting"
	| "completed"
	| "needs_sign"
	| "wallet";

export interface DoctorMobileShiftModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialDoctorId?: string | undefined;
	readonly initialDoctorName?: string | undefined;
	readonly initialDoctorSpecialty?: string | undefined;
	readonly initialDoctorPhone?: string | undefined;
	readonly initialDoctorSnils?: string | undefined;
	readonly initialShiftDateIso?: string | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly initialAppointments?: readonly DoctorShiftAppointment[] | undefined;
	readonly rawAppointments?: readonly RawAppointmentInput[] | undefined;
	readonly patients?: readonly RawPatientInput[] | undefined;
	readonly chairs?: readonly RawChairInput[] | undefined;
	readonly commissionPercent?: number | undefined;
	readonly onAppointmentUpdate?: ((appointments: readonly DoctorShiftAppointment[]) => void) | undefined;
	readonly onEmergencyVisit?: (() => void) | undefined;
	readonly onShiftClose?: (() => void) | undefined;
}

export type ChairStatusType = "free" | "in_chair" | "delayed";

export type DoctorShiftEarnings = ReturnType<typeof calculateDoctorShiftEarnings>;

export interface UseDoctorMobileShiftReturn {
	readonly appointments: readonly DoctorShiftAppointment[];
	readonly doctorAppointments: readonly DoctorShiftAppointment[];
	readonly filteredAppointments: readonly DoctorShiftAppointment[];
	readonly activeTab: DoctorShiftTab;
	readonly setActiveTab: (tab: DoctorShiftTab) => void;
	readonly expandedAptId: string | null;
	readonly setExpandedAptId: (id: string | null | ((prev: string | null) => string | null)) => void;
	readonly signingSession: EmrBatchSigningSession | null;
	readonly setSigningSession: (session: EmrBatchSigningSession | null) => void;
	readonly enteredSmsCode: string;
	readonly setEnteredSmsCode: (code: string) => void;
	readonly smsCountdown: number;
	readonly isSubmittingCode: boolean;
	readonly loadError: string | null;
	readonly retryLoad: () => void;
	readonly earnings: DoctorShiftEarnings;
	readonly unsignedAppointmentIds: readonly string[];
	readonly shiftStats: DoctorShiftStats;
	readonly emrSummary: DoctorShiftEmrSummary;
	readonly formattedShiftDate: string;
	readonly chairStatus: ChairStatusType;
	readonly setChairStatus: (status: ChairStatusType) => void;
	readonly isSoloDoctor: boolean;
	readonly chairLabel: string | undefined;
	readonly handleStatusChange: (appointmentId: string, newStatus: DoctorAppointmentStatus) => void;
	readonly handleInitiateBatchSigning: () => void;
	readonly handleInitiateSingleSmsSigning: (appointmentId: string) => void;
	readonly handleConfirmSmsSigning: () => Promise<void>;
	readonly handleSessionPepSigning: (targetIds: readonly string[]) => Promise<void>;
	readonly handleConfirmCloseShift: () => void;
	readonly handleEmergencyVisit: () => void;
}

export interface DoctorShiftHeaderProps {
	readonly doctorName: string;
	readonly doctorSpecialty: string;
	readonly formattedShiftDate: string;
	readonly chairLabel?: string | undefined;
	readonly isSoloDoctor?: boolean | undefined;
	readonly hasConfiguredCommission?: boolean | undefined;
	readonly earnings: DoctorShiftEarnings;
	readonly unsignedAppointmentIds: readonly string[];
	readonly chairStatus?: ChairStatusType | undefined;
	readonly onChangeChairStatus?: ((status: ChairStatusType) => void) | undefined;
	readonly onSessionPepSigning: (targetIds: readonly string[]) => void;
	readonly onInitiateBatchSigning: () => void;
	readonly onOpenWallet?: (() => void) | undefined;
	readonly rebookingRetentionRatePercent?: number | undefined;
}

export interface DoctorShiftTimelineProps {
	readonly doctorAppointments: readonly DoctorShiftAppointment[];
	readonly filteredAppointments: readonly DoctorShiftAppointment[];
	readonly activeTab: DoctorShiftTab;
	readonly setActiveTab: (tab: DoctorShiftTab) => void;
	readonly expandedAptId: string | null;
	readonly setExpandedAptId: (id: string | null | ((prev: string | null) => string | null)) => void;
	readonly earnings: DoctorShiftEarnings;
	readonly unsignedAppointmentIds: readonly string[];
	readonly clinicTimezone?: string | undefined;
	readonly isSoloDoctor?: boolean | undefined;
	readonly loadError?: string | null | undefined;
	readonly onRetryLoad?: (() => void) | undefined;
	readonly onStatusChange: (appointmentId: string, newStatus: DoctorAppointmentStatus) => void;
	readonly onSessionPepSigning: (targetIds: readonly string[]) => void;
	readonly onInitiateSingleSmsSigning: (appointmentId: string) => void;
	readonly onEmergencyVisit: () => void;
	readonly onPrintInsert?: ((appointment: DoctorShiftAppointment) => void) | undefined;
}

export interface DoctorShiftActionsProps {
	readonly signedEmrCount: number;
	readonly onCloseShift: () => void;
}
