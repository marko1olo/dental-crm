import { z } from "zod";

export const ENTERPRISE_DATA_FORMAT_URI =
	"http://v8.1c.ru/edi/edi_stnd/EnterpriseData/1.15";
export const EXCHANGE_MESSAGE_NS =
	"http://www.1c.ru/1cEnterprise/ExchangeMessage";
export const ENTERPRISE_DATA_VERSION = "1.15";

export class EnterpriseData1cError extends Error {
	readonly code: string;
	readonly statusCode: number;

	constructor(code: string, message: string, statusCode = 400) {
		super(message);
		this.name = "EnterpriseData1cError";
		this.code = code;
		this.statusCode = statusCode;
	}
}

export const enterpriseDataExportRequestSchema = z
	.object({
		startDateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		endDateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		anonymizePatients: z.boolean().default(true),
		includeCashOrders: z.boolean().default(true),
		includeAcquiring: z.boolean().default(true),
		includeRetailSales: z.boolean().default(true),
		includePayroll: z.boolean().default(true),
		includeReceipts: z.boolean().default(true),
	})
	.strict();

export type EnterpriseDataExportOptions = z.infer<
	typeof enterpriseDataExportRequestSchema
>;

export interface EnterpriseDataCounterparty {
	readonly refId: string;
	readonly name: string;
	readonly kind: "ФизическоеЛицо" | "ЮридическоеЛицо" | "ИндивидуальныйПредприниматель";
	readonly inn?: string | undefined;
	readonly kpp?: string | undefined;
	readonly anonymized: boolean;
}

export interface EnterpriseDataCashOrder {
	readonly kind: "PKO" | "RKO";
	readonly refId: string;
	readonly docNumber: string;
	readonly dateIso: string;
	readonly counterpartyRefId: string;
	readonly amountKopecks: bigint;
	readonly operationType: "ОплатаПокупателя" | "ВозвратПокупателю" | "ВыплатаЗарплаты" | "ПрочийРасход";
	readonly debitAccount: string;
	readonly creditAccount: string;
	readonly purpose: string;
}

export interface EnterpriseDataAcquiringOp {
	readonly refId: string;
	readonly docNumber: string;
	readonly dateIso: string;
	readonly counterpartyRefId: string;
	readonly grossAmountKopecks: bigint;
	readonly commissionKopecks: bigint;
	readonly channel: "card" | "sbp";
	readonly debitAccount: string;
	readonly creditAccount: string;
}

export interface EnterpriseDataSalesLine {
	readonly lineId: string;
	readonly nomenclatureName: string;
	readonly quantity: number;
	readonly unitCode: string;
	readonly netAmountKopecks: bigint;
	readonly vatRateLabel: "БезНДС" | "НДС0" | "НДС5" | "НДС7" | "НДС10" | "НДС20" | "НДС22";
	readonly vatAmountKopecks: bigint;
}

export interface EnterpriseDataRetailSalesDoc {
	readonly refId: string;
	readonly docNumber: string;
	readonly dateIso: string;
	readonly counterpartyRefId: string;
	readonly lines: readonly EnterpriseDataSalesLine[];
	readonly totalAmountKopecks: bigint;
	readonly totalVatKopecks: bigint;
}

export interface EnterpriseDataPayrollEmployee {
	readonly employeeRefId: string;
	readonly fullName: string;
	readonly role: string;
	readonly accruedKopecks: bigint;
	readonly ndflKopecks: bigint;
	readonly socialTaxesKopecks: bigint;
	readonly netPayoutKopecks: bigint;
}

export interface EnterpriseDataPayrollDoc {
	readonly refId: string;
	readonly docNumber: string;
	readonly dateIso: string;
	readonly periodMonth: string;
	readonly employees: readonly EnterpriseDataPayrollEmployee[];
	readonly totalAccruedKopecks: bigint;
	readonly totalNdflKopecks: bigint;
	readonly totalSocialTaxesKopecks: bigint;
	readonly totalNetPayoutKopecks: bigint;
}

export interface EnterpriseDataSupplierReceiptDoc {
	readonly refId: string;
	readonly docNumber: string;
	readonly dateIso: string;
	readonly counterpartyRefId: string;
	readonly kind: "supplier_invoice" | "lab_act";
	readonly netAmountKopecks: bigint;
	readonly vatAmountKopecks: bigint;
	readonly totalAmountKopecks: bigint;
	readonly debitAccount: string;
	readonly creditAccount: string;
}

export interface EnterpriseDataJournalEntry {
	readonly documentRefId: string;
	readonly dateIso: string;
	readonly debitAccount: string;
	readonly creditAccount: string;
	readonly debitKopecks: bigint;
	readonly creditKopecks: bigint;
	readonly description: string;
}

export interface EnterpriseData1cPackageInput {
	readonly organizationId: string;
	readonly organizationName: string;
	readonly organizationInn: string;
	readonly organizationKpp?: string | undefined;
	readonly periodStartIso: string;
	readonly periodEndIso: string;
	readonly createdAtIso: string;
	readonly messageNo?: number | undefined;
	readonly counterparties: readonly EnterpriseDataCounterparty[];
	readonly cashOrders: readonly EnterpriseDataCashOrder[];
	readonly acquiringOps: readonly EnterpriseDataAcquiringOp[];
	readonly retailSalesDocs: readonly EnterpriseDataRetailSalesDoc[];
	readonly payrollDocs: readonly EnterpriseDataPayrollDoc[];
	readonly supplierReceipts: readonly EnterpriseDataSupplierReceiptDoc[];
}

export interface EnterpriseData1cExportResult {
	readonly formatVersion: typeof ENTERPRISE_DATA_VERSION;
	readonly xml: string;
	readonly sha256: string;
	readonly summary: {
		readonly documentsCount: number;
		readonly counterpartiesCount: number;
		readonly postingsCount: number;
		readonly debitTotalKopecks: bigint;
		readonly creditTotalKopecks: bigint;
		readonly balanceDeltaKopecks: 0n;
		readonly countsByType: {
			readonly pko: number;
			readonly rko: number;
			readonly acquiring: number;
			readonly retailSales: number;
			readonly payroll: number;
			readonly supplierReceipts: number;
		};
	};
}

export interface ParsedEnterpriseDataValidationResult {
	readonly valid: boolean;
	readonly formatUri: string;
	readonly messageNo: number;
	readonly postingsCount: number;
	readonly debitTotalKopecks: bigint;
	readonly creditTotalKopecks: bigint;
	readonly balanceDeltaKopecks: bigint;
	readonly documentsCount: number;
}
