import { formatDateKeyInTimeZone } from "@dental/shared";
import {
	sumKopecksBigInt,
	toBigIntKopecks,
} from "../../../lib/moneyBigint.js";
import type {
	EnterpriseData1cPackageInput,
	EnterpriseDataAcquiringOp,
	EnterpriseDataCashOrder,
	EnterpriseDataCounterparty,
	EnterpriseDataExportOptions,
	EnterpriseDataPayrollDoc,
	EnterpriseDataPayrollEmployee,
	EnterpriseDataRetailSalesDoc,
	EnterpriseDataSalesLine,
	EnterpriseDataSupplierReceiptDoc,
} from "./enterpriseData1cTypes.js";

export interface Raw1cPaymentRow {
	readonly id: string;
	readonly method: string;
	readonly status: string;
	readonly amountKopecks: bigint | number | null;
	readonly paidAt: Date;
	readonly note: string | null;
}

export interface Raw1cCashOpRow {
	readonly id: string;
	readonly operationType: string;
	readonly amountKopecks: bigint | number | null;
	readonly reasonText: string | null;
	readonly createdAt: Date;
	readonly boxType: string;
}

export interface Raw1cTreatmentRow {
	readonly id: string;
	readonly title: string;
	readonly quantity: number | string | null;
	readonly priceKopecks: bigint | number | null;
	readonly discountKopecks: bigint | number | null;
}

export interface Raw1cPayrollRow {
	readonly id: string;
	readonly doctorId: string;
	readonly period: string;
	readonly totalAccruedKopecks: bigint | number | null;
	readonly ndfl13Kopecks: bigint | number | null;
	readonly netPayoutKopecks: bigint | number | null;
	readonly fullName: string;
	readonly role: string | null;
}

export interface Raw1cSupplierInvoiceRow {
	readonly id: string;
	readonly invoiceNumber: string;
	readonly invoiceDate: string;
	readonly supplierName: string;
	readonly supplierInn: string | null;
	readonly totalAmountKopecks: bigint | number | null;
	readonly vatAmountKopecks: bigint | number | null;
}

export interface Raw1cLabActRow {
	readonly id: string;
	readonly actNumber: string;
	readonly periodYm: string;
	readonly netPayableKopecks: bigint | number | null;
	readonly partnerId: string;
	readonly partnerName: string;
	readonly partnerInn: string | null;
}

export interface BuildEnterpriseDataPackageRowsInput {
	readonly organizationId: string;
	readonly organizationName: string;
	readonly organizationInn: string;
	readonly organizationKpp?: string | null | undefined;
	readonly tz: string;
	readonly createdAtIso: string;
	readonly options: EnterpriseDataExportOptions;
	readonly paymentRows: readonly Raw1cPaymentRow[];
	readonly cashOpRows: readonly Raw1cCashOpRow[];
	readonly treatmentRows: readonly Raw1cTreatmentRow[];
	readonly payrollRows: readonly Raw1cPayrollRow[];
	readonly supInvoices: readonly Raw1cSupplierInvoiceRow[];
	readonly labActs: readonly Raw1cLabActRow[];
}

export function buildEnterpriseDataPackageFromRows(
	src: BuildEnterpriseDataPackageRowsInput,
): EnterpriseData1cPackageInput {
	const { options, tz } = src;
	const retailCounterpartyRef = `cp-retail-${src.organizationId}`;
	const counterparties: EnterpriseDataCounterparty[] = [
		{
			refId: retailCounterpartyRef,
			name: options.anonymizePatients ? "Розничный покупатель (обезличен)" : "Пациенты клиники",
			kind: "ФизическоеЛицо",
			anonymized: options.anonymizePatients,
		},
	];
	const counterpartySet = new Set<string>([retailCounterpartyRef]);

	const cashOrders: EnterpriseDataCashOrder[] = [];
	const acquiringOps: EnterpriseDataAcquiringOp[] = [];
	const retailSalesDocs: EnterpriseDataRetailSalesDoc[] = [];
	const payrollDocs: EnterpriseDataPayrollDoc[] = [];
	const supplierReceipts: EnterpriseDataSupplierReceiptDoc[] = [];

	let pkoSeq = 1;
	let rkoSeq = 1;
	let acqSeq = 1;
	for (const p of src.paymentRows) {
		const amountKop = toBigIntKopecks(p.amountKopecks ?? 0);
		if (amountKop <= 0n) continue;
		const dateIso = formatDateKeyInTimeZone(p.paidAt, tz);
		const isRefund = p.status === "refunded";
		if (p.method === "cash" && options.includeCashOrders) {
			if (isRefund) {
				cashOrders.push({
					kind: "RKO",
					refId: `rko-${p.id}`,
					docNumber: `РКО-${String(rkoSeq++).padStart(4, "0")}`,
					dateIso,
					counterpartyRefId: retailCounterpartyRef,
					amountKopecks: amountKop,
					operationType: "ВозвратПокупателю",
					debitAccount: "62.01",
					creditAccount: "50.01",
					purpose: p.note || "Возврат денежных средств покупателю",
				});
			} else {
				cashOrders.push({
					kind: "PKO",
					refId: `pko-${p.id}`,
					docNumber: `ПКО-${String(pkoSeq++).padStart(4, "0")}`,
					dateIso,
					counterpartyRefId: retailCounterpartyRef,
					amountKopecks: amountKop,
					operationType: "ОплатаПокупателя",
					debitAccount: "50.01",
					creditAccount: "62.01",
					purpose: p.note || "Розничная выручка (наличные)",
				});
			}
		} else if (
			(p.method === "card" || p.method === "online" || p.method === "bank_transfer") &&
			options.includeAcquiring &&
			!isRefund
		) {
			acquiringOps.push({
				refId: `acq-${p.id}`,
				docNumber: `ЭКВ-${String(acqSeq++).padStart(4, "0")}`,
				dateIso,
				counterpartyRefId: retailCounterpartyRef,
				grossAmountKopecks: amountKop,
				commissionKopecks: 0n,
				channel: p.method === "card" ? "card" : "sbp",
				debitAccount: p.method === "card" ? "57.03" : "51",
				creditAccount: "62.01",
			});
		}
	}

	if (options.includeCashOrders) {
		for (const op of src.cashOpRows) {
			if (op.boxType === "cashless") continue;
			const amountKop = toBigIntKopecks(op.amountKopecks ?? 0);
			if (amountKop <= 0n) continue;
			cashOrders.push({
				kind: "RKO",
				refId: `rko-op-${op.id}`,
				docNumber: `РКО-${String(rkoSeq++).padStart(4, "0")}`,
				dateIso: formatDateKeyInTimeZone(op.createdAt, tz),
				counterpartyRefId: retailCounterpartyRef,
				amountKopecks: amountKop,
				operationType: "ПрочийРасход",
				debitAccount: "26",
				creditAccount: "50.01",
				purpose: op.reasonText || "Расход из кассы клиники",
			});
		}
	}

	if (options.includeRetailSales) {
		const salesLines: EnterpriseDataSalesLine[] = [];
		for (const tr of src.treatmentRows) {
			const qty = Math.max(1, Number(tr.quantity) || 1);
			const priceKop = toBigIntKopecks(tr.priceKopecks ?? 0);
			const discKop = toBigIntKopecks(tr.discountKopecks ?? 0);
			const netKop = priceKop * BigInt(qty) - discKop;
			if (netKop <= 0n) continue;
			salesLines.push({
				lineId: tr.id,
				nomenclatureName: tr.title,
				quantity: qty,
				unitCode: "796",
				netAmountKopecks: netKop,
				vatRateLabel: "БезНДС",
				vatAmountKopecks: 0n,
			});
		}

		if (salesLines.length > 0) {
			const totalSaleKop = sumKopecksBigInt(salesLines.map((l) => l.netAmountKopecks));
			retailSalesDocs.push({
				refId: `sales-${options.startDateIso}-${options.endDateIso}`,
				docNumber: `РОЗН-${options.startDateIso.replace(/-/g, "")}`,
				dateIso: options.endDateIso,
				counterpartyRefId: retailCounterpartyRef,
				lines: salesLines,
				totalAmountKopecks: totalSaleKop,
				totalVatKopecks: 0n,
			});
		}
	}

	if (options.includePayroll) {
		const startMonth = options.startDateIso.slice(0, 7);
		const endMonth = options.endDateIso.slice(0, 7);
		const matchingPayroll = src.payrollRows.filter(
			(r) => r.period === startMonth || r.period === endMonth,
		);
		if (matchingPayroll.length > 0) {
			const employees: EnterpriseDataPayrollEmployee[] = matchingPayroll.map((r) => {
				const accrued = toBigIntKopecks(r.totalAccruedKopecks ?? 0);
				const ndfl = toBigIntKopecks(r.ndfl13Kopecks ?? 0);
				const netPayout = toBigIntKopecks(r.netPayoutKopecks ?? 0);
				return {
					employeeRefId: r.doctorId,
					fullName: r.fullName,
					role: r.role || "Врач",
					accruedKopecks: accrued,
					ndflKopecks: ndfl,
					socialTaxesKopecks: 0n,
					netPayoutKopecks: netPayout,
				};
			});
			payrollDocs.push({
				refId: `payroll-${startMonth}`,
				docNumber: `ФОТ-${startMonth}`,
				dateIso: options.endDateIso,
				periodMonth: startMonth,
				employees,
				totalAccruedKopecks: sumKopecksBigInt(employees.map((e) => e.accruedKopecks)),
				totalNdflKopecks: sumKopecksBigInt(employees.map((e) => e.ndflKopecks)),
				totalSocialTaxesKopecks: sumKopecksBigInt(employees.map((e) => e.socialTaxesKopecks)),
				totalNetPayoutKopecks: sumKopecksBigInt(employees.map((e) => e.netPayoutKopecks)),
			});
		}
	}

	if (options.includeReceipts) {
		for (const inv of src.supInvoices) {
			const totalKop = toBigIntKopecks(inv.totalAmountKopecks ?? 0);
			const vatKop = toBigIntKopecks(inv.vatAmountKopecks ?? 0);
			const netKop = totalKop > vatKop ? totalKop - vatKop : 0n;
			const cpRef = `cp-sup-${inv.supplierInn || inv.supplierName}`;
			if (!counterpartySet.has(cpRef)) {
				counterpartySet.add(cpRef);
				counterparties.push({
					refId: cpRef,
					name: inv.supplierName,
					kind: "ЮридическоеЛицо",
					...(inv.supplierInn ? { inn: inv.supplierInn } : {}),
					anonymized: false,
				});
			}
			supplierReceipts.push({
				refId: `sup-inv-${inv.id}`,
				docNumber: inv.invoiceNumber,
				dateIso: inv.invoiceDate,
				counterpartyRefId: cpRef,
				kind: "supplier_invoice",
				netAmountKopecks: netKop,
				vatAmountKopecks: vatKop,
				totalAmountKopecks: totalKop,
				debitAccount: "10.01",
				creditAccount: "60.01",
			});
		}

		const startYm = options.startDateIso.slice(0, 7);
		const endYm = options.endDateIso.slice(0, 7);
		for (const act of src.labActs) {
			if (act.periodYm < startYm || act.periodYm > endYm) continue;
			const netKop = toBigIntKopecks(act.netPayableKopecks ?? 0);
			if (netKop <= 0n) continue;
			const cpRef = `cp-lab-${act.partnerId}`;
			if (!counterpartySet.has(cpRef)) {
				counterpartySet.add(cpRef);
				counterparties.push({
					refId: cpRef,
					name: act.partnerName,
					kind: "ЮридическоеЛицо",
					...(act.partnerInn ? { inn: act.partnerInn } : {}),
					anonymized: false,
				});
			}
			supplierReceipts.push({
				refId: `lab-act-${act.id}`,
				docNumber: act.actNumber,
				dateIso: options.endDateIso,
				counterpartyRefId: cpRef,
				kind: "lab_act",
				netAmountKopecks: netKop,
				vatAmountKopecks: 0n,
				totalAmountKopecks: netKop,
				debitAccount: "20.01",
				creditAccount: "60.01",
			});
		}
	}

	return {
		organizationId: src.organizationId,
		organizationName: src.organizationName,
		organizationInn: src.organizationInn,
		...(src.organizationKpp ? { organizationKpp: src.organizationKpp } : {}),
		periodStartIso: options.startDateIso,
		periodEndIso: options.endDateIso,
		createdAtIso: src.createdAtIso,
		counterparties,
		cashOrders,
		acquiringOps,
		retailSalesDocs,
		payrollDocs,
		supplierReceipts,
	};
}
