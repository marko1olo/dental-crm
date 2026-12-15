import type {
	EnterpriseData1cPackageInput,
	EnterpriseDataJournalEntry,
} from "./enterpriseData1cTypes.js";

export function buildPostingsForPackage(
	input: EnterpriseData1cPackageInput,
): EnterpriseDataJournalEntry[] {
	const entries: EnterpriseDataJournalEntry[] = [];

	for (const order of input.cashOrders) {
		if (order.amountKopecks <= 0n) continue;
		entries.push({
			documentRefId: order.refId,
			dateIso: order.dateIso,
			debitAccount: order.debitAccount,
			creditAccount: order.creditAccount,
			debitKopecks: order.amountKopecks,
			creditKopecks: order.amountKopecks,
			description: order.purpose,
		});
	}

	for (const acq of input.acquiringOps) {
		if (acq.grossAmountKopecks <= 0n) continue;
		entries.push({
			documentRefId: acq.refId,
			dateIso: acq.dateIso,
			debitAccount: acq.debitAccount,
			creditAccount: acq.creditAccount,
			debitKopecks: acq.grossAmountKopecks,
			creditKopecks: acq.grossAmountKopecks,
			description: `Эквайринг (${acq.channel}) ${acq.docNumber}`,
		});
		if (acq.commissionKopecks > 0n) {
			entries.push({
				documentRefId: acq.refId,
				dateIso: acq.dateIso,
				debitAccount: "91.02",
				creditAccount: acq.debitAccount,
				debitKopecks: acq.commissionKopecks,
				creditKopecks: acq.commissionKopecks,
				description: `Комиссия эквайринга ${acq.docNumber}`,
			});
		}
	}

	for (const sale of input.retailSalesDocs) {
		if (sale.totalAmountKopecks <= 0n) continue;
		entries.push({
			documentRefId: sale.refId,
			dateIso: sale.dateIso,
			debitAccount: "62.01",
			creditAccount: "90.01.1",
			debitKopecks: sale.totalAmountKopecks,
			creditKopecks: sale.totalAmountKopecks,
			description: `Выручка от реализации ${sale.docNumber}`,
		});
		if (sale.totalVatKopecks > 0n) {
			entries.push({
				documentRefId: sale.refId,
				dateIso: sale.dateIso,
				debitAccount: "90.03",
				creditAccount: "68.02",
				debitKopecks: sale.totalVatKopecks,
				creditKopecks: sale.totalVatKopecks,
				description: `НДС с реализации ${sale.docNumber}`,
			});
		}
	}

	for (const payroll of input.payrollDocs) {
		if (payroll.totalAccruedKopecks > 0n) {
			entries.push({
				documentRefId: payroll.refId,
				dateIso: payroll.dateIso,
				debitAccount: "20.01",
				creditAccount: "70",
				debitKopecks: payroll.totalAccruedKopecks,
				creditKopecks: payroll.totalAccruedKopecks,
				description: `Начисление ФОТ ${payroll.docNumber}`,
			});
		}
		if (payroll.totalNdflKopecks > 0n) {
			entries.push({
				documentRefId: payroll.refId,
				dateIso: payroll.dateIso,
				debitAccount: "70",
				creditAccount: "68.01",
				debitKopecks: payroll.totalNdflKopecks,
				creditKopecks: payroll.totalNdflKopecks,
				description: `Удержание НДФЛ ${payroll.docNumber}`,
			});
		}
		if (payroll.totalSocialTaxesKopecks > 0n) {
			entries.push({
				documentRefId: payroll.refId,
				dateIso: payroll.dateIso,
				debitAccount: "20.01",
				creditAccount: "69.09",
				debitKopecks: payroll.totalSocialTaxesKopecks,
				creditKopecks: payroll.totalSocialTaxesKopecks,
				description: `Страховые взносы ${payroll.docNumber}`,
			});
		}
	}

	for (const rcpt of input.supplierReceipts) {
		if (rcpt.netAmountKopecks > 0n) {
			entries.push({
				documentRefId: rcpt.refId,
				dateIso: rcpt.dateIso,
				debitAccount: rcpt.debitAccount,
				creditAccount: rcpt.creditAccount,
				debitKopecks: rcpt.netAmountKopecks,
				creditKopecks: rcpt.netAmountKopecks,
				description: `Поступление ${rcpt.docNumber}`,
			});
		}
		if (rcpt.vatAmountKopecks > 0n) {
			entries.push({
				documentRefId: rcpt.refId,
				dateIso: rcpt.dateIso,
				debitAccount: "19.03",
				creditAccount: rcpt.creditAccount,
				debitKopecks: rcpt.vatAmountKopecks,
				creditKopecks: rcpt.vatAmountKopecks,
				description: `Входной НДС ${rcpt.docNumber}`,
			});
		}
	}

	return entries;
}
