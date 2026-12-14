import type {
	calculateNdflRefundEstimateKopecks,
	FnsKinshipCode,
	TaxFinancingKind,
	TaxSubmissionChannel,
} from "@dental/shared";
import type { TaxDeductionSubmissionRow } from "../../../db/schema.js";
import type { getClinicSettingsFromDb } from "../../../db/settingsQuery.js";

export type ClinicProfileSnapshot = Awaited<
	ReturnType<typeof getClinicSettingsFromDb>
>["profile"];

export interface PreparedTaxBatchResult {
	taxYear: number;
	xmlEncoding: "windows-1251" | "UTF-8";
	submissions: Array<{
		submission: TaxDeductionSubmissionRow;
		xmlFileName: string;
		xmlSha256: string;
		ndflEstimate: ReturnType<typeof calculateNdflRefundEstimateKopecks>;
		xmlPreviewUtf8: string;
	}>;
}

export interface TaxSplitResult {
	code1Kopecks: number;
	code2Kopecks: number;
}

export interface TaxChildRefundRecord {
	parentPaymentId: string | null;
	amountKopecks: number | bigint;
	status: string;
	fiscalReceipt: unknown;
}

export interface TaxAllocationEntry {
	paymentId: string;
	financingKind: TaxFinancingKind;
	code1Kopecks: number;
	code2Kopecks: number;
	paidYear: number;
}

export interface TaxSubmissionLinkInput {
	paymentId: string;
	financingKind: string;
	allocatedCode1Kopecks: number | bigint;
	allocatedCode2Kopecks: number | bigint;
}

export interface TaxRefundInput {
	organizationId: string;
	originalPaymentId: string;
	refundPaymentId: string;
	refundAmountKopecks: number;
	refundedItemIds?: readonly string[] | undefined;
	actorUserId?: string | null | undefined;
	reason?: string | undefined;
}

export interface TaxRefundOutcome {
	affectedSubmissionIds: string[];
	issuedCorrectionIds: string[];
}

export interface TaxTksExportResult {
	submission: TaxDeductionSubmissionRow;
	zipBuffer: Buffer;
	xmlFileName: string;
	xmlSha256: string;
	tksChannel: TaxSubmissionChannel;
	tksReceiptId: string | null;
	signatureAttached: boolean;
}

export interface TaxPayerResolutionResult {
	payerFullName: string;
	payerInn: string | null;
	payerBirthDate: string;
	payerIdentityDocument: string | null;
	patientKinshipCode: FnsKinshipCode;
}

export interface BuiltValidatedTaxXml {
	fileName: string;
	xmlContent: string;
	xmlBytes: Buffer;
	xmlSha256: string;
}
