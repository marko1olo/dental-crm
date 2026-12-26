import type {
	AiRecognitionJob,
	Appointment,
	AuditEvent,
	Chair,
	ClinicalRule,
	ClinicProfile,
	CommunicationEvent,
	CommunicationTask,
	CommunicationTemplate,
	GeneratedDocument,
	ImagingStudy,
	ImportBatch,
	Patient,
	Payment,
	ProtocolTemplate,
	ServiceCatalogItem,
	StaffMember,
	TreatmentPlanItem,
	TreatmentPlanScenario,
	Visit,
} from "@dental/shared";

export interface DomainStandaloneInvoice {
	readonly id: string;
	readonly organizationId: string;
	readonly patientId: string;
	readonly visitId: string | null;
	readonly status: string;
	readonly totalPriceKopecks: bigint | number | string;
	readonly isTrainingSandbox?: boolean | undefined;
}

/**
 * Единый набор статусов неоплаченного счёта (`patient_invoices`),
 * синхронизированный с `pendingInvoicesHandler.ts:49` и `listInvoicesHandler.ts:58`.
 */
export const PENDING_PATIENT_INVOICE_STATUSES: ReadonlySet<string> = new Set([
	"draft",
	"issued",
	"partially_paid",
]);

export interface DomainState {
	clinicProfile: ClinicProfile;
	staffMembers: StaffMember[];
	chairs: Chair[];
	patients: Patient[];
	appointments: Appointment[];
	activeVisit: Visit;
	documents: GeneratedDocument[];
	patientInvoices?: ReadonlyArray<DomainStandaloneInvoice> | undefined;
	serviceCatalog: ServiceCatalogItem[];
	treatmentPlanItems: TreatmentPlanItem[];
	treatmentPlanScenarios: TreatmentPlanScenario[];
	clinicalRules: ClinicalRule[];
	payments: Payment[];
	communicationTemplates: CommunicationTemplate[];
	communicationTasks: CommunicationTask[];
	communicationEvents: CommunicationEvent[];
	imagingStudies: ImagingStudy[];
	aiRecognitionJobs: AiRecognitionJob[];
	importBatches: ImportBatch[];
	protocolTemplates: ProtocolTemplate[];
	auditEvents: AuditEvent[];
	unavailableSlices: string[];
}
