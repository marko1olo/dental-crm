export type ToothHistoryEventType =
	| "diary"
	| "diary_revision"
	| "plan"
	| "treatment_procedure"
	| "state_change"
	| "radiology_scan"
	| "periodontogram"
	| "invoice"
	| "lab_order"
	| "warranty";

export interface ToothTimelineLinks {
	visitId?: string | null | undefined;
	planId?: string | null | undefined;
	invoiceId?: string | null | undefined;
	labOrderId?: string | null | undefined;
	studyId?: string | null | undefined;
	certificateId?: string | null | undefined;
}

export interface ToothHistoryTimelineEvent {
	type: ToothHistoryEventType;
	date: Date | string;
	description: string;
	authorId: string;
	visitId?: string | null | undefined;
	isVoided?: boolean | undefined;
	studyId?: string | null | undefined;
	previewUrl?: string | null | undefined;
	scanType?: string | null | undefined;
	amountKopecks?: number | null | undefined;
	statusLabel?: string | null | undefined;
	links?: ToothTimelineLinks | undefined;
}

export interface ToothConnectionDiary {
	diaryId: string;
	visitId: string;
	dateIso: string;
	diagnosisIcd10: string | null;
	treatmentDescription: string | null;
	doctorName: string;
	isVoided: boolean;
}

export interface ToothConnectionPlanItem {
	planId: string;
	itemId: string;
	planName: string;
	serviceTitle: string;
	phase: number;
	quantity: number;
	priceKopecks: number;
	status: string;
	statusRu: string;
	createdAtIso: string;
}

export type ToothInvoicePaymentStatus = "paid" | "partial" | "debt" | "refunded";
export type ToothInvoicePaymentStatusRu = "Оплачен" | "Частично" | "Долг" | "Возврат";

export interface ToothConnectionInvoiceItem {
	name: string;
	quantity: number;
	totalKopecks: number;
}

export interface ToothConnectionInvoice {
	invoiceId: string;
	invoiceNumber: string;
	status: string;
	paymentStatus: ToothInvoicePaymentStatus;
	paymentStatusRu: ToothInvoicePaymentStatusRu;
	totalKopecks: number;
	totalKopecksStr: string;
	toothItemsTotalKopecks: number;
	paidKopecks: number;
	paidKopecksStr: string;
	debtKopecks: number;
	debtKopecksStr: string;
	refundedKopecks: number;
	visitId: string | null;
	planId: string | null;
	issuedAtIso: string | null;
	paidAtIso: string | null;
	createdAtIso: string;
	items: ToothConnectionInvoiceItem[];
}

export interface ToothConnectionLabOrder {
	labOrderId: string;
	orderNumber: string;
	workType: string;
	material: string;
	colorVita: string | null;
	status: string;
	statusRu: string;
	laboratoryName: string | null;
	dueDateIso: string | null;
	createdAtIso: string;
	priceKopecks: number;
	isWarranty: boolean;
}

export interface ToothConnectionScan {
	studyId: string;
	source: "imaging_study" | "xray_scan";
	title: string;
	modality: string;
	modalityRu: string;
	previewUrl: string;
	capturedAtIso: string;
	visitId: string | null;
	aiSummary: string | null;
}

export interface ToothWarrantyCertificateSummary {
	certificateId: string;
	certificateNumber: string;
	source: "certificate" | "implant_passport";
	status: string;
	statusRu: string;
	warrantyMonths: number;
	serviceLifeMonths: number;
	issuedAtIso: string;
	expiresAtIso: string;
	nextRecallDateIso: string | null;
	isPrognosticNoWarranty: boolean;
}

export interface ToothConnectionWarranty {
	isExternalWork: boolean;
	hasActiveWarranty: boolean;
	status:
		| "active"
		| "conditional"
		| "expired"
		| "voided"
		| "prognostic_none"
		| "external_no_warranty"
		| "none";
	statusRu: string;
	certificateNumber: string | null;
	expiresAtIso: string | null;
	warrantyMonths: number | null;
	certificates: ToothWarrantyCertificateSummary[];
}

export interface ToothConnectionPeriodontal {
	snapshotId: string;
	dateIso: string;
	description: string;
	authorId: string;
}

export interface ToothConnectionLinks {
	latestVisitId: string | null;
	latestPlanId: string | null;
	latestInvoiceId: string | null;
	latestLabOrderId: string | null;
	latestStudyId: string | null;
	latestCertificateId: string | null;
}

export interface ToothConnectionsResult {
	patientId: string;
	toothNumber: number;
	toothState: {
		state: string;
		stateRu: string;
		surfaces: string[];
		isExternalWork: boolean;
		updatedAtIso: string | null;
	};
	summary: {
		eventsCount: number;
		visitsCount: number;
		plansCount: number;
		invoicesCount: number;
		totalInvoicedKopecks: number;
		totalPaidKopecks: number;
		totalDebtKopecks: number;
		labOrdersCount: number;
		scansCount: number;
		hasActiveWarranty: boolean;
		isExternalWork: boolean;
	};
	events: ToothHistoryTimelineEvent[];
	pagination: {
		total: number;
		limit: number;
		offset: number;
		hasMore: boolean;
	};
	connections: {
		diaries: ToothConnectionDiary[];
		plans: ToothConnectionPlanItem[];
		invoices: ToothConnectionInvoice[];
		labOrders: ToothConnectionLabOrder[];
		scans: ToothConnectionScan[];
		warranty: ToothConnectionWarranty;
		periodontal: ToothConnectionPeriodontal[];
	};
	links: ToothConnectionLinks;
}

export interface ToothTimelineQueryOptions {
	limit?: number | undefined;
	offset?: number | undefined;
}

export interface ToothMatchedProcedureRef {
	invoiceId: string | null;
	toothCode: string | null;
	visitId: string | null;
}
