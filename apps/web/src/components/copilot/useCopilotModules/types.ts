import type React from "react";
import type { CopilotFocusedEntity } from "../../../store/copilotStoreTypes";
import type {
	ConfirmUiMessage,
	CopilotNudge,
	CopilotPhase,
	CopilotUiMessage,
	PendingConfirmation,
	ProactiveAlertCardData,
	ReactStepItem,
	ReactStepsUiMessage,
	TextUiMessage,
	ToolUiMessage,
	WhatsAppApprovalCard,
} from "../copilotTypes";

export interface UseCopilotOptions {
	apiBaseUrl?: string | undefined;
	initialOpen?: boolean | undefined;
	conversationId?: string | null | undefined;
}

export interface CopilotMessage {
	id?: string;
	role: "user" | "assistant" | "system";
	content: string;
	createdAt?: string;
}

export interface CopilotSuggestion {
	id: string;
	title: string;
	prompt: string;
	category?: string;
}

export interface CopilotContext {
	view?: string | undefined;
	viewLabel?: string | undefined;
	patientId?: string | null | undefined;
	patientName?: string | null | undefined;
	activeVisitId?: string | null | undefined;
	activeTooth?: number | string | null | undefined;
	selectedTeeth?: number[] | undefined;
	diagnosis?: string | undefined;
	allergies?: string[] | undefined;
	complaint?: string | undefined;
	icd10?: string | undefined;
	toothFormula?: Record<string, string> | undefined;
	diagnosesByTooth?: Record<string, string> | undefined;
	todayScheduleSummary?: string | undefined;
	userRole?: string | undefined;
	clinicMode?: string | undefined;
	isSoloDoctor?: boolean | undefined;
	clinicTimezone?: string | undefined;
	todayDateKey?: string | undefined;
	additionalContext?: Record<string, unknown> | undefined;
	clinicalEmkContext?: {
		complaints?: string | undefined;
		anamnesis?: string | undefined;
		objectiveStatus?: string | undefined;
		diagnosis?: string | undefined;
		treatmentPlan?: string | undefined;
		recommendations?: string | undefined;
	} | undefined;
	activeSurfaceSnapshot?: {
		readonly studioKind?: string | undefined;
		readonly subTab?: string | undefined;
		readonly entityId?: string | undefined;
		readonly entityType?: string | undefined;
		readonly periodFilter?: string | undefined;
		readonly activeShiftId?: string | undefined;
		readonly activeStudyUid?: string | undefined;
		readonly lastUiError?: string | undefined;
	} | null | undefined;
	focusedEntity?: CopilotFocusedEntity | null | undefined;
}

export interface Form043Note {
	tooth?: number | string | undefined;
	diagnosis?: string | undefined;
	complaint?: string | undefined;
	anamnesis?: string | undefined;
	objectiveStatus?: string | undefined;
	treatmentPlan?: string | undefined;
}

export interface UseCopilotReturn {
	isOpen: boolean;
	conversationId: string | null;
	messages: CopilotUiMessage[];
	busy: boolean;
	pending: PendingConfirmation | null;
	phase: CopilotPhase;
	nameCache: Record<string, string>;
	nudges: CopilotNudge[];
	proactiveAlerts: ProactiveAlertCardData[];
	whatsappHitLCards: WhatsAppApprovalCard[];
	activeTab: "chat" | "pending";
	setActiveTab: (tab: "chat" | "pending") => void;
	toggle: () => void;
	toggleOpen: () => void;
	setIsOpen: React.Dispatch<React.SetStateAction<boolean>>;
	openDrawer: () => void;
	closeDrawer: () => void;
	send: (text: string) => Promise<void>;
	sendMessage: (text: string) => Promise<void>;
	confirm: (
		callId: string,
		decision: "confirm" | "reject",
		modifiedArgs?: Record<string, unknown> | undefined,
		reason?: string | undefined,
	) => Promise<void>;
	confirmAction: (
		callId: string,
		decision: "confirm" | "reject",
		modifiedArgs?: Record<string, unknown> | undefined,
		reason?: string | undefined,
	) => Promise<void>;
	reset: () => void;
	resetSession: () => void;
	loadNudges: () => Promise<void>;
	dismissNudge: (id: string) => Promise<void>;
	applyNudgeProtocol: (nudge: CopilotNudge) => void;
	loadProactivePending: () => Promise<void>;
	approveWhatsAppCard: (
		approvalId: string,
		modifiedReply?: string,
	) => Promise<void>;
	rejectWhatsAppCard: (
		approvalId: string,
		reason?: string,
	) => Promise<void>;
	dismissProactiveAlert: (alertId: string) => Promise<void>;
}

export type {
	ConfirmUiMessage,
	CopilotNudge,
	CopilotPhase,
	CopilotUiMessage,
	PendingConfirmation,
	ProactiveAlertCardData,
	ReactStepItem,
	ReactStepsUiMessage,
	TextUiMessage,
	ToolUiMessage,
	WhatsAppApprovalCard,
};
