/**
 * encashmentStatementTemplate.ts — Modern Encashment Statement HTML Template.
 * Mandate 8b: <= 120 lines. Zero Soviet bureaucracy.
 */
import { escapeHtml, formatKopecksToRub, rublesToKopecks } from "@dental/shared";
import type { EncashmentStatementData } from "./types.js";

export function generateEncashmentStatementHtml(stmt: EncashmentStatementData): string {
	return `<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="UTF-8">
	<title>Ведомость инкассации № ${escapeHtml(stmt.statementNumber)}</title>
	<style>
		@page { size: A4 portrait; margin: 15mm; }
		body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 10pt; color: #0f172a; line-height: 1.35; }
		.header { border-bottom: 2px solid #0f766e; padding-bottom: 5px; margin-bottom: 12px; }
		.org-name { font-size: 12pt; font-weight: 700; text-transform: uppercase; }
		.doc-title { text-align: center; font-size: 13pt; font-weight: 700; margin: 12px 0 4px 0; text-transform: uppercase; }
		.doc-subtitle { text-align: center; font-size: 9.5pt; color: #64748b; margin-bottom: 12px; }
		.grid-table { width: 100%; border-collapse: collapse; margin-top: 8px; }
		.grid-table th, .grid-table td { padding: 5px 8px; border: 1px solid #cbd5e1; }
		.grid-table th { background-color: #f1f5f9; text-align: center; font-weight: 600; }
		.sig-block { margin-top: 25px; display: grid; grid-template-columns: 1fr 1fr; gap: 20px; font-size: 9.5pt; }
	</style>
</head>
<body>
	<div class="header">
		<div class="org-name">${escapeHtml(stmt.clinic.legalName)}</div>
		<div style="font-size: 8.5pt; color: #64748b;">ИНН: ${escapeHtml(stmt.clinic.inn)} • Адрес: ${escapeHtml(stmt.clinic.address)}</div>
	</div>
	<div class="doc-title">Ведомость инкассации и передачи выручки</div>
	<div class="doc-subtitle">№ <strong>${escapeHtml(stmt.statementNumber)}</strong> • Смена № <strong>${escapeHtml(stmt.shiftNumber)}</strong> от <strong>${escapeHtml(stmt.dateRu)} г.</strong></div>

	<table class="grid-table">
		<tr><td style="width: 35%;"><strong>Куда передается:</strong></td><td>${escapeHtml(stmt.destinationLabel)}</td></tr>
		<tr><td><strong>Сейф-пакет / Пломба:</strong></td><td>${escapeHtml(stmt.bagNumber || "—")} / ${escapeHtml(stmt.sealNumber || "—")}</td></tr>
		<tr><td><strong>Сумма цифрами:</strong></td><td style="font-size: 11pt; font-weight: 700;">${escapeHtml(formatKopecksToRub(rublesToKopecks(stmt.encashmentAmountRub)))}</td></tr>
		<tr><td><strong>Сумма прописью:</strong></td><td style="font-weight: 600;">${escapeHtml(stmt.encashmentAmountWordsRu)}</td></tr>
	</table>

	<div style="margin-top: 16px; padding: 12px; border: 1px solid #cbd5e1; border-radius: 6px; background-color: #f8fafc;">
		<div style="font-weight: 600; font-size: 10pt; color: #0f766e; margin-bottom: 6px;">Сведения о передаче вложений:</div>
		<div style="font-size: 9.5pt; color: #334155; line-height: 1.5;">
			Денежные средства вложены в опломбированный сейф-пакет <strong>№ ${escapeHtml(stmt.bagNumber || "б/н")}</strong> (индикаторная пломба <strong>№ ${escapeHtml(stmt.sealNumber || "б/н")}</strong>).
			Целостность защитных элементов подтверждена ответственным лицом при сдаче.
		</div>
	</div>

	<div class="sig-block">
		<div><strong>Сдал (кассир):</strong> ___________________ (${escapeHtml(stmt.cashierFullName)})</div>
		<div><strong>Принял:</strong> ___________________ </div>
	</div>
</body>
</html>`;
}
