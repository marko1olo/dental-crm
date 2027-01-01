/**
 * acquiringReconciliation.ts — Layer 2: Acquiring vs KKT Reconciliation Engine ("Копейка в копейку").
 * Canonical implementation consolidated in shift domain.
 */

import {
	escapeCsvCell,
	escapeHtml,
	getCurrencySpec,
	kopecksToNumericString,
	kopecksToRub,
	rublesToKopecks,
	type MinorUnitDigits,
	type WorldCurrencyCode,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { activeStaffUiLocaleState } from "../../i18n/activeLocaleState";
import {
	formatMinorDisplayMoney,
	type FormatDisplayMoneyOptions,
} from "../../i18n/formatDisplayMoney";

export function formatRubles(rub: number): string {
	return kopecksToNumericString(rublesToKopecks(rub));
}

function resolveReconciliationCurrency(options?: FormatDisplayMoneyOptions): {
	readonly currencyCode: WorldCurrencyCode;
	readonly locale: string;
} {
	const currencyCode: WorldCurrencyCode =
		options?.currencyCode ?? activeStaffUiLocaleState.currencyCode ?? "RUB";
	const spec = getCurrencySpec(currencyCode);
	const locale =
		options?.locale?.trim() ||
		(currencyCode === activeStaffUiLocaleState.currencyCode
			? activeStaffUiLocaleState.current
			: "") ||
		spec.defaultLocale;
	return { currencyCode, locale };
}

function formatMinorUnitsCsv(minorUnits: number | bigint, minorDigits: MinorUnitDigits): string {
	const big = typeof minorUnits === "bigint" ? minorUnits : BigInt(Math.round(minorUnits));
	const negative = big < 0n;
	const abs = negative ? -big : big;
	if (minorDigits === 0) {
		return negative ? `-${abs.toString()}` : abs.toString();
	}
	const factor = minorDigits === 3 ? 1000n : 100n;
	const whole = abs / factor;
	const frac = (abs % factor).toString().padStart(minorDigits, "0");
	return `${negative ? "-" : ""}${whole.toString()},${frac}`;
}

export interface AcquiringTerminalTransaction {
	readonly id: string;
	readonly rrn: string;
	readonly authCode: string;
	readonly panMasked: string;
	readonly paymentType: "card_contactless" | "card_chip" | "sbp_qr" | "mir_pay";
	readonly amountRub: number;
	readonly amountKopecks: number;
	readonly timestamp: string;
	readonly terminalId: string;
	readonly status: "approved" | "declined";
}

export interface KktFiscalElectronicRecord {
	readonly id: string;
	readonly fiscalDocNumber: string;
	readonly fiscalSign: string;
	readonly patientName: string;
	readonly electronicAmountRub: number; // Tag 1081
	readonly electronicAmountKopecks: number;
	readonly operationType: "income" | "income_return";
	readonly timestamp: string;
	readonly terminalRrn?: string;
	readonly authCode?: string;
}

export type ReconciliationDiscrepancyType =
	| "matched" // 100% сошлось
	| "missing_kkt_receipt" // Деньги с карты списаны, чек ККТ не пробит (требуется пробитие чека)
	| "missing_terminal_charge" // В кассе пробит безнал, но в терминале нет транзакции (ошибка кассира / откат)
	| "amount_mismatch"; // Суммы расходятся на копейки

export interface ReconciledTransaction {
	readonly id: string;
	readonly status: ReconciliationDiscrepancyType;
	readonly terminalTx?: AcquiringTerminalTransaction;
	readonly kktRecord?: KktFiscalElectronicRecord;
	readonly terminalAmountRub: number;
	readonly kktAmountRub: number;
	readonly diffRub: number;
	readonly diffKopecks: number;
	readonly explanationRu: string;
	readonly suggestedActionRu: string;
}

export interface AcquiringReconciliationReport {
	readonly totalTerminalRub: number;
	readonly totalTerminalKopecks: number;
	readonly totalKktRub: number;
	readonly totalKktKopecks: number;
	readonly totalDiffRub: number;
	readonly totalDiffKopecks: number;
	readonly isExactMatch: boolean;
	readonly matchedCount: number;
	readonly missingKktCount: number;
	readonly missingTerminalCount: number;
	readonly mismatchAmountCount: number;
	readonly reconciledItems: readonly ReconciledTransaction[];
	readonly summaryTitleRu: string;
}

export function reconcileAcquiringWithKkt(
	terminalTxs: readonly AcquiringTerminalTransaction[],
	kktRecords: readonly KktFiscalElectronicRecord[],
	options?: FormatDisplayMoneyOptions,
): AcquiringReconciliationReport {
	const { currencyCode, locale } = resolveReconciliationCurrency(options);
	const fmtMinor = (minor: number | bigint): string =>
		formatMinorDisplayMoney(minor, { currencyCode, locale });
	const approvedTerminal = terminalTxs.filter((t) => t.status === "approved");
	const matchedKktIds = new Set<string>();
	const matchedTerminalIds = new Set<string>();
	const reconciledList: ReconciledTransaction[] = [];

	let totalTerminalKop = 0;
	let totalKktKop = 0;

	for (const t of approvedTerminal) {
		totalTerminalKop += t.amountKopecks;
	}
	for (const k of kktRecords) {
		totalKktKop += k.electronicAmountKopecks;
	}

	// 1. Поиск точных совпадений по RRN или AuthCode
	for (const t of approvedTerminal) {
		const matchedByRrn = kktRecords.find(
			(k) => !matchedKktIds.has(k.id) && k.terminalRrn && k.terminalRrn === t.rrn,
		);
		const matchedByAuth = !matchedByRrn
			? kktRecords.find((k) => !matchedKktIds.has(k.id) && k.authCode && k.authCode === t.authCode)
			: undefined;

		const match = matchedByRrn || matchedByAuth;

		if (match) {
			matchedKktIds.add(match.id);
			matchedTerminalIds.add(t.id);

			const diffKop = t.amountKopecks - match.electronicAmountKopecks;
			const isAmountSame = diffKop === 0;

			reconciledList.push({
				id: `rec-match-${t.id}-${match.id}`,
				status: isAmountSame ? "matched" : "amount_mismatch",
				terminalTx: t,
				kktRecord: match,
				terminalAmountRub: t.amountRub,
				kktAmountRub: match.electronicAmountRub,
				diffRub: kopecksToRub(diffKop),
				diffKopecks: diffKop,
				explanationRu: isAmountSame
					? currencyCode === "RUB"
						? "Сумма по терминалу и кассовый чек совпадают копейка в копейку"
						: "Сумма по терминалу и кассовый чек полностью совпадают"
					: `Расхождение суммы: терминал ${fmtMinor(t.amountKopecks)}, касса ${fmtMinor(match.electronicAmountKopecks)}`,
				suggestedActionRu: isAmountSame
					? "Действий не требуется. Сверка успешна."
					: "Проверить частичную оплату или провести чек коррекции на разницу.",
			});
		}
	}

	// 2. Поиск совпадений по точной сумме и близкому времени (fallback по сумме)
	for (const t of approvedTerminal) {
		if (matchedTerminalIds.has(t.id)) continue;

		const matchByAmount = kktRecords.find(
			(k) => !matchedKktIds.has(k.id) && k.electronicAmountKopecks === t.amountKopecks,
		);

		if (matchByAmount) {
			matchedKktIds.add(matchByAmount.id);
			matchedTerminalIds.add(t.id);

			reconciledList.push({
				id: `rec-amount-match-${t.id}-${matchByAmount.id}`,
				status: "matched",
				terminalTx: t,
				kktRecord: matchByAmount,
				terminalAmountRub: t.amountRub,
				kktAmountRub: matchByAmount.electronicAmountRub,
				diffRub: 0,
				diffKopecks: 0,
				explanationRu: "Сопоставлено по точной сумме операции",
				suggestedActionRu: "Привязать RRN транзакции к фискальному чеку.",
			});
		}
	}

	// 3. Транзакции терминала без чека ККТ (списание есть, чек не пробит!)
	for (const t of approvedTerminal) {
		if (!matchedTerminalIds.has(t.id)) {
			reconciledList.push({
				id: `rec-missing-kkt-${t.id}`,
				status: "missing_kkt_receipt",
				terminalTx: t,
				terminalAmountRub: t.amountRub,
				kktAmountRub: 0,
				diffRub: t.amountRub,
				diffKopecks: t.amountKopecks,
				explanationRu: `Оплата по карте ${t.panMasked} (RRN ${t.rrn}) прошла успешно, но чек в ККТ не сформирован!`,
				suggestedActionRu: "Срочно пробить кассовый чек прихода по безналичному расчету.",
			});
		}
	}

	// 4. Записи ККТ без транзакции в терминале
	for (const k of kktRecords) {
		if (!matchedKktIds.has(k.id)) {
			reconciledList.push({
				id: `rec-missing-term-${k.id}`,
				status: "missing_terminal_charge",
				kktRecord: k,
				terminalAmountRub: 0,
				kktAmountRub: k.electronicAmountRub,
				diffRub: -k.electronicAmountRub,
				diffKopecks: -k.electronicAmountKopecks,
				explanationRu: `Чек ФД №${k.fiscalDocNumber} пробит по безналичному расчету, но списание в терминале отсутствует.`,
				suggestedActionRu: "Проверить оплату через СБП/QR или оформить чек коррекции при ошибочном пробитии.",
			});
		}
	}

	let matchedCount = 0;
	let missingKktCount = 0;
	let missingTerminalCount = 0;
	let mismatchAmountCount = 0;

	for (const item of reconciledList) {
		if (item.status === "matched") matchedCount++;
		else if (item.status === "missing_kkt_receipt") missingKktCount++;
		else if (item.status === "missing_terminal_charge") missingTerminalCount++;
		else if (item.status === "amount_mismatch") mismatchAmountCount++;
	}

	const totalDiffKop = totalTerminalKop - totalKktKop;
	const isExactMatch = totalDiffKop === 0 && missingKktCount === 0 && missingTerminalCount === 0 && mismatchAmountCount === 0;

	const summaryTitleRu = isExactMatch
		? currencyCode === "RUB"
			? `Сверка сошлась на 100% (Расхождений ${fmtMinor(0)} — точно в копейку)`
			: `Сверка сошлась на 100% (Расхождений ${fmtMinor(0)})`
		: `Обнаружены расхождения: терминал ${fmtMinor(totalTerminalKop)} vs касса ${fmtMinor(totalKktKop)} (разница ${fmtMinor(Math.abs(totalDiffKop))})`;

	return {
		totalTerminalRub: kopecksToRub(totalTerminalKop),
		totalTerminalKopecks: totalTerminalKop,
		totalKktRub: kopecksToRub(totalKktKop),
		totalKktKopecks: totalKktKop,
		totalDiffRub: kopecksToRub(totalDiffKop),
		totalDiffKopecks: totalDiffKop,
		isExactMatch,
		matchedCount,
		missingKktCount,
		missingTerminalCount,
		mismatchAmountCount,
		reconciledItems: reconciledList,
		summaryTitleRu,
	};
}

export function exportAcquiringReconciliationToCsv(
	report: AcquiringReconciliationReport,
	options?: FormatDisplayMoneyOptions,
): string {
	const { currencyCode } = resolveReconciliationCurrency(options);
	const spec = getCurrencySpec(currencyCode);
	const BOM = "\uFEFF";
	const header = `Статус сверки;RRN Эквайринга;Карта / Тип;Сумма терминала (${spec.code});ФД ККТ №;ФПД;Сумма ККТ (${spec.code});Разница (${spec.code});Пояснение;Рекомендуемое действие\n`;

	const rows = report.reconciledItems.map((item) => {
		const statusRu =
			item.status === "matched"
				? "Сошлось точно"
				: item.status === "missing_kkt_receipt"
				? "Списание есть / Чек НЕ пробит"
				: item.status === "missing_terminal_charge"
				? "Чек ККТ есть / Списания нет"
				: "Расхождение суммы";

		const rrn = item.terminalTx?.rrn || "";
		const card = item.terminalTx ? `${item.terminalTx.panMasked} (${item.terminalTx.paymentType})` : "";
		const termCsv = formatMinorUnitsCsv(item.terminalTx?.amountKopecks ?? 0, spec.minorUnitDigits);
		const fdNum = item.kktRecord?.fiscalDocNumber || "";
		const fpd = item.kktRecord?.fiscalSign || "";
		const kktCsv = formatMinorUnitsCsv(item.kktRecord?.electronicAmountKopecks ?? 0, spec.minorUnitDigits);
		const diffCsv = formatMinorUnitsCsv(item.diffKopecks, spec.minorUnitDigits);
		const expl = (item.explanationRu || "").replace(/[;\n]/g, " ");
		const act = (item.suggestedActionRu || "").replace(/[;\n]/g, " ");

		return [statusRu, rrn, card, termCsv, fdNum, fpd, kktCsv, diffCsv, expl, act]
			.map((cell) => escapeCsvCell(cell))
			.join(";");
	});

	return BOM + header + rows.join("\n");
}

export function generateAcquiringReconciliationPrintHtml(
	report: AcquiringReconciliationReport,
	clinicInfo: {
		clinicName?: string;
		cashierName?: string;
		shiftNumber?: number;
		terminalId?: string;
		reconciliationDate?: string;
		clinicTimezone?: string | null;
		referenceDate?: Date | string | number;
		currencyCode?: WorldCurrencyCode | undefined;
		locale?: string | undefined;
	},
): string {
	const { currencyCode, locale } = resolveReconciliationCurrency({
		currencyCode: clinicInfo.currencyCode,
		locale: clinicInfo.locale,
	});
	const fmtMinor = (minor: number | bigint): string =>
		formatMinorDisplayMoney(minor, { currencyCode, locale });
	const candidateTz = clinicInfo.clinicTimezone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const date =
		clinicInfo.reconciliationDate ||
		getClinicTodayYmd(resolvedTz, clinicInfo.referenceDate);
	const clinic = clinicInfo.clinicName?.trim() || "";
	const cashier = clinicInfo.cashierName?.trim() || "______________";
	const shift = clinicInfo.shiftNumber ?? 1;
	const terminal = clinicInfo.terminalId?.trim() || "—";
	const subtitleParts = [
		clinic ? escapeHtml(clinic) : "",
		`Смена № ${escapeHtml(shift)}`,
		`Терминал: ${escapeHtml(terminal)}`,
		`Дата: ${escapeHtml(date)}`,
	].filter(Boolean);

	const rowsHtml = report.reconciledItems
		.map((item, idx) => {
			const badgeColor =
				item.status === "matched"
					? "#059669"
					: item.status === "missing_kkt_receipt"
					? "#dc2626"
					: item.status === "missing_terminal_charge"
					? "#d97706"
					: "#2563eb";

			const badgeText =
				item.status === "matched"
					? "Сошлось"
					: item.status === "missing_kkt_receipt"
					? "[НЕТ ЧЕКА ККТ]"
					: item.status === "missing_terminal_charge"
					? "[НЕТ СПИСАНИЯ]"
					: "≠ РАЗНИЦА";

			return `
			<tr style="border-bottom: 1px solid #e5e7eb; font-size: 11px;">
				<td style="padding: 6px 8px; text-align: center;">${idx + 1}</td>
				<td style="padding: 6px 8px;"><span style="color: ${badgeColor}; font-weight: bold;">${badgeText}</span></td>
				<td style="padding: 6px 8px; font-family: monospace;">${escapeHtml(item.terminalTx?.rrn || "—")}</td>
				<td style="padding: 6px 8px;">${escapeHtml(item.terminalTx?.panMasked || "—")}</td>
				<td style="padding: 6px 8px; text-align: right; font-weight: bold;">${escapeHtml(fmtMinor(item.terminalTx?.amountKopecks ?? 0))}</td>
				<td style="padding: 6px 8px; font-family: monospace;">${item.kktRecord ? `ФД №${escapeHtml(item.kktRecord.fiscalDocNumber)}` : "—"}</td>
				<td style="padding: 6px 8px; text-align: right; font-weight: bold;">${escapeHtml(fmtMinor(item.kktRecord?.electronicAmountKopecks ?? 0))}</td>
				<td style="padding: 6px 8px; text-align: right; font-weight: bold; color: ${item.diffKopecks === 0 ? "#059669" : "#dc2626"};">${escapeHtml(fmtMinor(item.diffKopecks))}</td>
				<td style="padding: 6px 8px; color: #4b5563;">${escapeHtml(item.explanationRu)}</td>
			</tr>
		`;
		})
		.join("");

	return `
<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8">
	<title>Акт сверки эквайринга с ККТ — ${escapeHtml(date)}</title>
	<style>
		body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 20px; color: #111827; }
		h1 { font-size: 18px; margin-bottom: 4px; }
		.subtitle { font-size: 12px; color: #6b7280; margin-bottom: 16px; }
		.kpi-box { display: flex; gap: 12px; margin-bottom: 16px; }
		.kpi-card { border: 1px solid #e5e7eb; border-radius: 6px; padding: 10px 14px; background: #f9fafb; flex: 1; }
		.kpi-label { font-size: 10px; color: #6b7280; text-transform: uppercase; }
		.kpi-value { font-size: 16px; font-weight: bold; margin-top: 2px; }
		table { width: 100%; border-collapse: collapse; margin-top: 10px; }
		th { background: #f3f4f6; padding: 8px; text-align: left; font-size: 11px; font-weight: 600; border-bottom: 2px solid #d1d5db; }
		.signatures { display: flex; justify-content: space-between; margin-top: 30px; padding-top: 20px; border-top: 1px solid #e5e7eb; }
		.sign-col { font-size: 12px; width: 45%; }
		.sign-line { border-bottom: 1px solid #9ca3af; margin-top: 30px; margin-bottom: 4px; }
	</style>
</head>
<body>
	<h1>АКТ СВЕРКИ ОПЕРАЦИЙ ЭКВАЙРИНГА С КАССОВЫМИ ЧЕКАМИ ККТ</h1>
	<div class="subtitle">${subtitleParts.join(" | ")}</div>

	<div class="kpi-box">
		<div class="kpi-card">
			<div class="kpi-label">Реестр эквайринга</div>
			<div class="kpi-value">${escapeHtml(fmtMinor(report.totalTerminalKopecks))}</div>
		</div>
		<div class="kpi-card">
			<div class="kpi-label">Чеки безналичной оплаты</div>
			<div class="kpi-value">${escapeHtml(fmtMinor(report.totalKktKopecks))}</div>
		</div>
		<div class="kpi-card">
			<div class="kpi-label">Расхождение</div>
			<div class="kpi-value" style="color: ${report.isExactMatch ? "#059669" : "#dc2626"};">${escapeHtml(fmtMinor(report.totalDiffKopecks))}</div>
		</div>
		<div class="kpi-card">
			<div class="kpi-label">Статус баланса</div>
			<div class="kpi-value" style="font-size: 13px; color: ${report.isExactMatch ? "#059669" : "#dc2626"};">
				${report.isExactMatch ? (currencyCode === "RUB" ? "Сошлось копейка в копейку" : "Сходится полностью") : "Есть расхождения"}
			</div>
		</div>
	</div>

	<table>
		<thead>
			<tr>
				<th>№</th>
				<th>Статус</th>
				<th>RRN Терминала</th>
				<th>Карта</th>
				<th style="text-align: right;">Сумма Терм.</th>
				<th>ФД № ККТ</th>
				<th style="text-align: right;">Сумма ККТ</th>
				<th style="text-align: right;">Разница</th>
				<th>Пояснение</th>
			</tr>
		</thead>
		<tbody>
			${rowsHtml}
		</tbody>
	</table>

	<div class="signatures">
		<div class="sign-col">
			<div>Ответственный кассир-администратор:</div>
			<div class="sign-line"></div>
			<div style="color: #6b7280; font-size: 11px;">${escapeHtml(cashier)} / ______________</div>
		</div>
		<div class="sign-col">
			<div>Главный бухгалтер / Руководитель клиники:</div>
			<div class="sign-line"></div>
			<div style="color: #6b7280; font-size: 11px;">______________ / ______________</div>
		</div>
	</div>
</body>
</html>
`;
}
