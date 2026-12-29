/**
 * familyBillingPrint.ts — Печатные формы семейного биллинга:
 * 1. Памятка с QR-кодом СБП для оплаты со смартфона.
 * 2. Справки об оплате медицинских услуг для ИФНС по форме КНД 1151156 (Приказ ФНС от 08.11.2023 № ЕД-7-11/824@).
 */

import {
	escapeHtml,
	formatDateRu,
	formatDateTimeRu,
	formatKopecksPlainGroupedRu,
	formatKopecksToRublesDisplay,
	rublesToKopecks,
	type CombinedFamilyBillingResult,
} from "@dental/shared";
import { generateQrCodeSvg } from "@dental/shared/fiscal/qrGenerator";
import { DentePrintEngine } from "../print/DentePrintEngine.js";

export interface PrintSbpQrOptions {
	readonly sbp: NonNullable<CombinedFamilyBillingResult["defaultSplit"]["sbpQr"]>;
	readonly clinicName: string;
	readonly payerFullName: string;
	readonly familyGroupName: string;
}

export function buildSbpQrReceiptHtml(options: PrintSbpQrOptions): string {
	const { sbp, clinicName, payerFullName, familyGroupName } = options;

	const qrSvg = generateQrCodeSvg(sbp.nspkUrl, {
		size: 180,
		margin: 1,
		title: "QR-код СБП",
	});

	return `
<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8">
	<title>QR-код СБП — ${escapeHtml(clinicName)}</title>
	<style>
		body { font-family: monospace; padding: 20px; text-align: center; max-width: 300px; margin: 0 auto; }
		.qr { margin: 15px auto; display: flex; justify-content: center; }
		.qr svg { display: block; margin: 0 auto; }
		.sum { font-size: 20px; font-weight: bold; margin: 10px 0; }
		.meta { font-size: 11px; color: #555; margin: 5px 0; }
	</style>
</head>
<body>
	<h3>${escapeHtml(clinicName)}</h3>
	<p class="meta">Оплата по СБП (Система Быстрых Платежей)</p>
	<hr style="border: 0.5px dashed #999;">
	<div class="sum">${escapeHtml(sbp.sumFormattedRu)}</div>
	<p class="meta">Плательщик: ${escapeHtml(payerFullName)}</p>
	<p class="meta">Семья: ${escapeHtml(familyGroupName)}</p>
	<div class="qr">
		${qrSvg}
	</div>
	<p class="meta" style="word-break: break-all; font-size: 9px;">${escapeHtml(sbp.nspkUrl)}</p>
	<p class="meta">Наведите камеру смартфона или отсканируйте в приложении любого банка</p>
</body>
</html>
	`;
}

export function printSbpQrReceipt(options: PrintSbpQrOptions): void {
	const html = buildSbpQrReceiptHtml(options);

	DentePrintEngine.printHtml(html, {
		iframeId: "dente-sbp-qr-print-iframe",
		title: "Памятка оплаты по СБП",
	});
}

export interface PrintTaxCertificatesOptions {
	readonly certs: CombinedFamilyBillingResult["taxDeductionCertificates"];
	readonly clinicName: string;
	readonly clinicInn: string;
	readonly clinicTimezone?: string | null | undefined;
	readonly referenceDate?: Date | string | undefined;
}

export function buildTaxCertificatesHtml(options: PrintTaxCertificatesOptions): string {
	const { certs, clinicName, clinicInn, clinicTimezone, referenceDate } = options;
	if (!certs.length) return "";
	const issueDateLabel = formatDateRu(referenceDate ?? new Date(), clinicTimezone);

	return `
<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8">
	<title>Справки об оплате медицинских услуг для ИФНС (КНД 1151156)</title>
	<style>
		@page { size: A4; margin: 15mm; }
		body { font-family: "Times New Roman", Times, serif; font-size: 13px; line-height: 1.3; color: #000; }
		.cert { page-break-after: always; padding-bottom: 20px; }
		.cert:last-child { page-break-after: avoid; }
		.header { text-align: right; font-size: 11px; margin-bottom: 15px; }
		.title { text-align: center; font-size: 15px; font-weight: bold; margin-bottom: 15px; text-transform: uppercase; }
		.section { margin-bottom: 12px; }
		.field-label { font-size: 11px; color: #444; }
		.field-val { font-weight: bold; border-bottom: 1px solid #000; min-height: 18px; display: inline-block; width: 100%; }
		.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 15px; }
		table { width: 100%; border-collapse: collapse; margin-top: 10px; }
		th, td { border: 1px solid #000; padding: 6px 8px; text-align: left; font-size: 12px; }
		th { background: #f2f2f2; text-align: center; }
		.signatures { margin-top: 30px; display: flex; justify-content: space-between; }
		.stamp-box { border: 1px dashed #777; width: 120px; height: 70px; display: flex; align-items: center; justify-content: center; font-size: 10px; color: #777; }
	</style>
</head>
<body>
${certs
	.map(
		(cert) => `
	<div class="cert">
		<div class="header">
			Форма по КНД 1151156<br>
			Приложение № 1 к приказу ФНС России от 08.11.2023 № ЕД-7-11/824@
		</div>
		<div class="title">
			СПРАВКА ОБ ОПЛАТЕ МЕДИЦИНСКИХ УСЛУГ<br>
			ДЛЯ ПРЕДСТАВЛЕНИЯ В НАЛОГОВЫЙ ОРГАН № ${escapeHtml(cert.certificateNumber)}
		</div>
		<div class="section">
			<div class="field-label">1. Медицинская организация:</div>
			<div class="field-val">${escapeHtml(clinicName)}, ИНН: ${escapeHtml(clinicInn)}</div>
		</div>
		<div class="section grid">
			<div>
				<div class="field-label">2. Налогоплательщик (плательщик):</div>
				<div class="field-val">${escapeHtml(cert.payerFullName)}</div>
			</div>
			<div>
				<div class="field-label">ИНН налогоплательщика:</div>
				<div class="field-val">${escapeHtml(cert.payerInn || "—")}</div>
			</div>
		</div>
		<div class="section grid">
			<div>
				<div class="field-label">3. Пациент:</div>
				<div class="field-val">${escapeHtml(cert.patientFullName)}</div>
			</div>
			<div>
				<div class="field-label">Код родства с налогоплательщиком:</div>
				<div class="field-val">${escapeHtml(cert.patientFnsCode)} (${escapeHtml(cert.patientRelationshipRu)})</div>
			</div>
		</div>
		<div class="section">
			<div class="field-label">4. Стоимость оказанных медицинских услуг за ${escapeHtml(cert.taxYear)} год:</div>
			<table>
				<thead>
					<tr>
						<th>Код услуги</th>
						<th>Наименование категории</th>
						<th>Сумма (руб.)</th>
					</tr>
				</thead>
				<tbody>
					<tr>
						<td style="text-align: center; font-weight: bold;">01</td>
						<td>Услуги по лечению (за исключением дорогостоящего лечения)</td>
						<td style="text-align: right; font-weight: bold;">${formatKopecksPlainGroupedRu(rublesToKopecks(cert.code01TotalRub))}</td>
					</tr>
					<tr>
						<td style="text-align: center; font-weight: bold;">02</td>
						<td>Дорогостоящие виды лечения (хирургия, дентальная имплантация, костная пластика)</td>
						<td style="text-align: right; font-weight: bold;">${formatKopecksPlainGroupedRu(rublesToKopecks(cert.code02TotalRub))}</td>
					</tr>
					<tr style="background: #f9f9f9;">
						<td colspan="2" style="font-weight: bold; text-align: right;">ИТОГО:</td>
						<td style="text-align: right; font-weight: bold;">${formatKopecksPlainGroupedRu(rublesToKopecks(cert.grandTotalRub))}</td>
					</tr>
				</tbody>
			</table>
		</div>
		<div class="section" style="margin-top: 15px; font-size: 11px; color: #555;">
			Дата выдачи справки: ${issueDateLabel}. Справка выдана для получения социального налогового вычета по НДФЛ (ст. 219 НК РФ).
		</div>
		<div class="signatures">
			<div>
				Руководитель клиники: __________________ / _______________ /
				<br><br>
				Ответственное лицо (кассир): ___________ / _______________ /
			</div>
			<div class="stamp-box">М.П.</div>
		</div>
	</div>
`,
	)
	.join("")}
</body>
</html>
	`;
}

export function printTaxCertificates(options: PrintTaxCertificatesOptions): void {
	const html = buildTaxCertificatesHtml(options);
	if (!html) return;

	DentePrintEngine.printHtml(html, {
		iframeId: "dente-family-tax-print-iframe",
		title: "Справки об оплате медицинских услуг",
	});
}

export interface PrintFamilyLedgerOptions {
	readonly clinicName: string;
	readonly familyGroupName: string;
	readonly headFullName: string;
	readonly currentBalanceRub: number;
	readonly clinicTimezone?: string | null | undefined;
	readonly referenceDate?: Date | string | undefined;
	readonly entries: readonly {
		readonly id: string;
		readonly createdAt: string;
		readonly entryType: "deposit" | "debit" | "refund_deposit" | "refund_payout";
		readonly amountRub: number;
		readonly payerFullName?: string | undefined;
		readonly targetPatientFullName?: string | undefined;
		readonly visitId?: string | undefined;
		readonly actNumber?: string | undefined;
		readonly notes?: string | undefined;
	}[];
}

export function buildFamilyLedgerStatementHtml(options: PrintFamilyLedgerOptions): string {
	const {
		clinicName,
		familyGroupName,
		headFullName,
		currentBalanceRub,
		clinicTimezone,
		referenceDate,
		entries,
	} = options;
	const generatedAtLabel = formatDateTimeRu(referenceDate ?? new Date(), clinicTimezone);

	return `
<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8">
	<title>Семейный гроссбух — ${escapeHtml(familyGroupName)}</title>
	<style>
		@page { size: A4; margin: 15mm; }
		body { font-family: "Times New Roman", Times, serif; font-size: 13px; line-height: 1.3; color: #000; padding: 10px; }
		.header { text-align: center; margin-bottom: 20px; }
		.title { font-size: 16px; font-weight: bold; margin-bottom: 5px; }
		.meta { font-size: 12px; color: #444; margin-bottom: 15px; }
		.summary-box { border: 1px solid #000; padding: 10px; margin-bottom: 15px; display: flex; justify-content: space-between; }
		table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 12px; }
		th, td { border: 1px solid #000; padding: 6px 8px; text-align: left; }
		th { background: #f2f2f2; text-align: center; font-weight: bold; }
		.amount-plus { color: #000; font-weight: bold; text-align: right; }
		.amount-minus { color: #000; font-weight: bold; text-align: right; }
		.signatures { margin-top: 30px; display: flex; justify-content: space-between; font-size: 12px; }
	</style>
</head>
<body>
	<div class="header">
		<h3>${escapeHtml(clinicName)}</h3>
		<div class="title">Выписка из семейного гроссбуха (депозит и списания)</div>
		<div class="meta">Дата формирования: ${generatedAtLabel}</div>
	</div>

	<div class="summary-box">
		<div>
			<strong>Семейная группа:</strong> ${escapeHtml(familyGroupName)}<br>
			<strong>Глава семьи (ответственный):</strong> ${escapeHtml(headFullName.trim() || "—")}
		</div>
		<div style="text-align: right;">
			<strong>Текущий доступный баланс:</strong><br>
			<span style="font-size: 16px; font-weight: bold;">${formatKopecksToRublesDisplay(rublesToKopecks(currentBalanceRub))}</span>
		</div>
	</div>

	<table>
		<thead>
			<tr>
				<th>№</th>
				<th>Дата и время</th>
				<th>Тип операции</th>
				<th>Кто внёс (плательщик)</th>
				<th>За кого списано (пациент)</th>
				<th>Основание (визит / акт)</th>
				<th>Сумма (руб.)</th>
			</tr>
		</thead>
		<tbody>
			${
				entries.length === 0
					? `<tr><td colspan="7" style="text-align: center; color: #666; padding: 15px;">Операций по семейному счёту пока не зафиксировано.</td></tr>`
					: entries
							.map((entry, idx) => {
								const typeRu =
									entry.entryType === "deposit"
										? "Пополнение депозита"
										: entry.entryType === "refund_deposit"
											? "Возврат на депозит"
											: entry.entryType === "refund_payout"
												? "Выплата наличными (кассовый чек)"
												: "Списание за лечение";
								const isPlus =
									entry.entryType === "deposit" ||
									entry.entryType === "refund_deposit";
								const sign = isPlus ? "+" : "−";
								return `
					<tr>
						<td style="text-align: center;">${idx + 1}</td>
						<td style="white-space: nowrap;">${formatDateRu(entry.createdAt, clinicTimezone)}</td>
						<td>${typeRu}</td>
						<td>${escapeHtml(entry.payerFullName || "—")}</td>
						<td>${escapeHtml(entry.targetPatientFullName || "—")}</td>
						<td>${escapeHtml(entry.actNumber || entry.visitId || entry.notes || "—")}</td>
						<td class="${isPlus ? "amount-plus" : "amount-minus"}">
							${sign} ${formatKopecksToRublesDisplay(rublesToKopecks(entry.amountRub))}
						</td>
					</tr>
					`;
							})
							.join("")
			}
		</tbody>
	</table>

	<div class="signatures">
		<div>
			Администратор / Кассир: __________________ / _______________ /
		</div>
		<div>
			Плательщик (глава семьи): __________________ / _______________ /
		</div>
	</div>
</body>
</html>
	`;
}

export function printFamilyLedgerStatement(options: PrintFamilyLedgerOptions): void {
	const html = buildFamilyLedgerStatementHtml(options);

	DentePrintEngine.printHtml(html, {
		iframeId: "dente-family-ledger-print-iframe",
		title: "Выписка по семейному счёту",
	});
}

