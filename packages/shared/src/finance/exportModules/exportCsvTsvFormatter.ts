/**
 * exportCsvTsvFormatter.ts — CSV/TSV Table Export Engine with UTF-8 BOM.
 * Wave 130 & Mandate 8b (<= 120 lines).
 * Standard: UTF-8 BOM (\uFEFF) ensures Cyrillic loads seamlessly in Russian 1C / Excel.
 */

import { escapeCsvCell } from "../../insurance/registryModules/registrySanitizer.js";
import { type BankStatementOrder, type PaymentEntry } from "./exportTypes.js";
import { formatAmount1C, format1CDate } from "./export1CXmlFormatter.js";

const UTF8_BOM = "\uFEFF";

export function exportOrdersToCsv(orders: BankStatementOrder[], delimiter = ";"): string {
	const headers = [
		"Номер",
		"Дата",
		"Сумма (руб)",
		"Тип операции",
		"Плательщик",
		"ИНН плательщика",
		"Получатель",
		"ИНН получателя",
		"Назначение платежа",
	];

	const rows: string[] = [headers.map((h) => escapeCsvCell(h, { delimiter })).join(delimiter)];

	for (const o of orders) {
		const opLabel = o.operationType === "receipt" ? "Поступление" : "Списание";
		const row = [
			escapeCsvCell(o.number, { delimiter }),
			escapeCsvCell(format1CDate(o.date), { delimiter }),
			escapeCsvCell(formatAmount1C(o.amountKopecks), { delimiter }),
			escapeCsvCell(opLabel, { delimiter }),
			escapeCsvCell(o.payerName, { delimiter }),
			escapeCsvCell(o.payerInn || "", { delimiter }),
			escapeCsvCell(o.recipientName, { delimiter }),
			escapeCsvCell(o.recipientInn || "", { delimiter }),
			escapeCsvCell(o.paymentPurpose, { delimiter }),
		];
		rows.push(row.join(delimiter));
	}

	return UTF8_BOM + rows.join("\r\n");
}

export function exportOrdersToTsv(orders: BankStatementOrder[]): string {
	return exportOrdersToCsv(orders, "\t");
}

export function exportPaymentsToCsv(payments: PaymentEntry[], delimiter = ";"): string {
	const headers = [
		"ID",
		"Дата",
		"Сумма (руб)",
		"Способ",
		"Эквайер",
		"RRN",
		"Код авторизации",
		"Пациент",
	];

	const rows: string[] = [headers.map((h) => escapeCsvCell(h, { delimiter })).join(delimiter)];

	for (const p of payments) {
		const row = [
			escapeCsvCell(p.id, { delimiter }),
			escapeCsvCell(format1CDate(p.date), { delimiter }),
			escapeCsvCell(formatAmount1C(p.amountKopecks), { delimiter }),
			escapeCsvCell(p.paymentMethod, { delimiter }),
			escapeCsvCell(p.acquirerName, { delimiter }),
			escapeCsvCell(p.rrn || "", { delimiter }),
			escapeCsvCell(p.authCode || "", { delimiter }),
			escapeCsvCell(p.patientName || "", { delimiter }),
		];
		rows.push(row.join(delimiter));
	}

	return UTF8_BOM + rows.join("\r\n");
}
