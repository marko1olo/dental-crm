/**
 * escPosReceiptBuilder.ts — ESC/POS binary command buffers (CP866, 2D QR codes) and printable HTML
 * builders for 54-FZ fiscal receipts, appointment tickets, and Sberbank POS bank slips.
 */

import {
	buildEscPosAppointmentTicketBuffer,
	encodeCp866,
	escapeHtml,
	formatMinorMoney,
	getCurrencySpec,
	majorToMinorUnits,
	resolveValidIanaTimeZone,
	type WorldCurrencyCode,
} from "@dental/shared";
import { KktLanPrinterService } from "../kktLanPrinter.js";
import type {
	EscPosAppointmentTicketPayload,
	FiscalReceiptLineItem,
	FiscalReceiptPrintPayload,
	HardwarePrinterConfig,
} from "./types.js";

const TAXATION_SYSTEM_LABELS: Readonly<
	Record<NonNullable<FiscalReceiptPrintPayload["taxationSystem"]>, string>
> = {
	usn_income: "УСН Доходы",
	usn_income_expense: "УСН Доходы-Расходы",
	osn: "ОСН",
	psn: "ПСН",
};

const VAT_RATE_LABELS: Readonly<Record<NonNullable<FiscalReceiptLineItem["vatRate"]>, string>> = {
	vat_none: "Без НДС",
	vat_0: "НДС 0%",
	vat_10: "НДС 10%",
	vat_20: "НДС 20%",
};

function formatReceiptMoney(
	amount: number,
	currencyCode: WorldCurrencyCode,
	locale: string,
	thermalAscii = false,
): string {
	const spec = getCurrencySpec(currencyCode);
	const safe = Number.isFinite(amount) ? Number(amount.toFixed(spec.minorUnitDigits)) : 0;
	const formatted = formatMinorMoney(majorToMinorUnits(safe, currencyCode), {
		currencyCode,
		locale,
	});
	// CP866 lacks U+00A0/U+202F; replace non-breaking spaces with ASCII space for thermal printers.
	return thermalAscii ? formatted.replace(/[\u00a0\u202f]+/g, " ") : formatted;
}

function formatReceiptDateTime(
	now: Date,
	clinicTimezone?: string,
	locale = "ru-RU",
): string {
	const timeZone = resolveValidIanaTimeZone(clinicTimezone, "Europe/Moscow");
	const effectiveLocale = locale.trim() || "ru-RU";
	return new Intl.DateTimeFormat(effectiveLocale, {
		timeZone,
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
	}).format(now);
}

function resolveReceiptVatSummary(items: readonly FiscalReceiptLineItem[]): string {
	const rates = new Set<string>();
	for (const item of items) {
		if (item.vatRate && VAT_RATE_LABELS[item.vatRate]) {
			rates.add(VAT_RATE_LABELS[item.vatRate]);
		}
	}
	if (rates.size === 0) return "";
	return Array.from(rates).join(", ");
}

function resolveConfirmedFiscalRequisites(
	payload: FiscalReceiptPrintPayload,
	issuedAt: Date,
): {
	readonly fnSerial: string;
	readonly fiscalDocNum: string;
	readonly fiscalSign: string;
	readonly qrPayload: string;
} | null {
	const fnSerial = payload.fnSerial?.trim() ?? "";
	const fiscalDocNum = payload.fiscalDocNum?.trim() ?? "";
	const fiscalSign = payload.fiscalSign?.trim() ?? "";
	if (!fnSerial || !fiscalDocNum || !fiscalSign) {
		return null;
	}
	const qrPayload =
		payload.qrString?.trim() ||
		KktLanPrinterService.generate54FzQrString({
			issuedAt,
			totalRub: payload.totalRub,
			fnSerial,
			fiscalDocNum,
			fiscalSign,
			operationType: payload.operationType,
		});
	return { fnSerial, fiscalDocNum, fiscalSign, qrPayload };
}

/**
 * Encodes Unicode/UTF-8 string into Russian DOS Code Page 866 (CP866) binary buffer.
 * Required for thermal POS receipt printers (АТОЛ, Штрих, Xprinter, Rongta, POS-58/80).
 */
export function encodeCp866Text(text: string): Uint8Array {
	return encodeCp866(text);
}

/**
 * Builds Doctor Appointment / Patient Queue Slip thermal ticket with CP866 encoding.
 */
export function buildEscPosAppointmentTicketCommandBuffer(
	ticket: EscPosAppointmentTicketPayload,
): Uint8Array {
	return buildEscPosAppointmentTicketBuffer(ticket);
}

/**
 * Generates native ESC/POS QR-code command sequence (Model 2, Error Correction M, module size 4).
 */
export function buildEscPosQrCodeCommandBuffer(payload: string): Uint8Array {
	const bytes: number[] = [];
	const qrData = new TextEncoder().encode(payload);
	const pL = (qrData.length + 3) & 0xff;
	const pH = ((qrData.length + 3) >> 8) & 0xff;

	// 1. Function 165: Select QR Model 2 (GS ( k pL pH cn fn n1 n2)
	bytes.push(0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00);

	// 2. Function 167: Set QR Module Size = 4 (dots per module)
	bytes.push(0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x04);

	// 3. Function 169: Set Error Correction Level = M (15%)
	bytes.push(0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31);

	// 4. Function 180: Store QR Data in Symbol Storage Area
	bytes.push(0x1d, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30);
	for (let i = 0; i < qrData.length; i++) {
		bytes.push(qrData[i] ?? 0);
	}

	// 5. Function 181: Print the QR Symbol
	bytes.push(0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30);

	return new Uint8Array(bytes);
}

/**
 * Builds standard binary ESC/POS command buffer for 54-FZ fiscal receipt:
 * CP866 encoding, formatting, bold headings, totals, and native 2D QR-code.
 */
export function buildEscPosFiscalReceiptCommandBuffer(
	payload: FiscalReceiptPrintPayload,
	config: HardwarePrinterConfig,
	helpers?: {
		encode?: (text: string) => Uint8Array;
		buildQr?: (qrPayload: string) => Uint8Array;
	},
): Uint8Array {
	const buffer: number[] = [];
	const encodeFn = helpers?.encode ?? encodeCp866Text;
	const buildQrFn = helpers?.buildQr ?? buildEscPosQrCodeCommandBuffer;

	const appendBytes = (arr: number[] | Uint8Array) => {
		for (let i = 0; i < arr.length; i++) {
			buffer.push(arr[i] ?? 0);
		}
	};

	const appendText = (text: string) => {
		const encoded = encodeFn(text);
		appendBytes(encoded);
	};

	const appendLine = (text = "") => {
		appendText(`${text}\n`);
	};

	// 1. Initialize Printer (ESC @)
	appendBytes([0x1b, 0x40]);

	// 2. Select Code Page CP866 (ESC t 17)
	appendBytes([0x1b, 0x74, 0x11]);

	// 3. Center Align (ESC a 1)
	appendBytes([0x1b, 0x61, 0x01]);

	// 4. Double Height Bold Header (skip blank header when clinicName is absent)
	const trimmedClinicName = payload.clinicName.trim();
	const trimmedCashierInn = payload.cashierInn?.trim() ?? "";
	if (trimmedClinicName) {
		appendBytes([0x1b, 0x21, 0x20]); // Double height
		appendLine(trimmedClinicName);
		appendBytes([0x1b, 0x21, 0x00]); // Normal
	}

	if (trimmedCashierInn) {
		appendLine(`ИНН: ${trimmedCashierInn}`);
	}
	if (trimmedClinicName || trimmedCashierInn) {
		appendLine("--------------------------------");
	}

	// Operation Title
	const parsedIssuedAt = payload.issuedAt ? new Date(payload.issuedAt) : new Date();
	const effectiveDate = Number.isNaN(parsedIssuedAt.getTime()) ? new Date() : parsedIssuedAt;
	const fiscalRequisites = resolveConfirmedFiscalRequisites(payload, effectiveDate);
	appendBytes([0x1b, 0x45, 0x01]); // Bold ON
	if (!fiscalRequisites) {
		appendLine(
			payload.operationType === "income_return"
				? "ПРЕДВАРИТЕЛЬНЫЙ ЧЕК / ВОЗВРАТ"
				: "ПРЕДВАРИТЕЛЬНЫЙ ЧЕК (НЕ ФИСКАЛЬНЫЙ)",
		);
	} else if (payload.operationType === "income_return") {
		appendLine("КАССОВЫЙ ЧЕК / ВОЗВРАТ ПРИХОДА");
	} else {
		appendLine("КАССОВЫЙ ЧЕК / ПРИХОД");
	}
	appendBytes([0x1b, 0x45, 0x00]); // Bold OFF

	const currencyCode: WorldCurrencyCode = payload.currencyCode ?? "RUB";
	const locale = payload.locale?.trim() || getCurrencySpec(currencyCode).defaultLocale;
	const fmtThermal = (amount: number) => formatReceiptMoney(amount, currencyCode, locale, true);
	const dateFormatted = formatReceiptDateTime(effectiveDate, payload.clinicTimezone, locale);
	appendLine(`Дата: ${dateFormatted}`);
	if (payload.cashierFullName.trim()) {
		appendLine(`Кассир: ${payload.cashierFullName.trim()}`);
	}
	if (payload.customerContact) {
		appendLine(`Покупатель: ${payload.customerContact}`);
	}
	appendLine("--------------------------------");

	// 5. Left Align (ESC a 0) for line items
	appendBytes([0x1b, 0x61, 0x00]);

	payload.items.forEach((item, index) => {
		appendLine(`${index + 1}. ${item.name}`);
		if (item.medicalServiceCode804n) {
			appendLine(`   Код услуги: ${item.medicalServiceCode804n}`);
		}
		if (item.markingCode) {
			appendLine(`   [М] DataMatrix: ${item.markingCode.slice(0, 16)}...`);
		}

		const qtyStr = `${item.quantity} шт. x ${fmtThermal(item.priceRub)}`;
		const totalStr = fmtThermal(item.amountRub);
		const padSpaces = Math.max(1, 32 - (qtyStr.length + totalStr.length));
		appendLine(`${qtyStr}${" ".repeat(padSpaces)}${totalStr}`);
	});

	appendLine("--------------------------------");

	// 6. Right Align & Bold Totals
	appendBytes([0x1b, 0x61, 0x02]); // Right align
	appendBytes([0x1b, 0x21, 0x30]); // Double width & height
	appendLine(`ИТОГ: ${fmtThermal(payload.totalRub)}`);
	appendBytes([0x1b, 0x21, 0x00]); // Normal

	appendBytes([0x1b, 0x61, 0x00]); // Left align
	if (payload.electronicRub && payload.electronicRub > 0) {
		appendLine(`БЕЗНАЛИЧНЫМИ (КАРТА): ${fmtThermal(payload.electronicRub)}`);
	}
	if (payload.cashRub && payload.cashRub > 0) {
		appendLine(`НАЛИЧНЫМИ: ${fmtThermal(payload.cashRub)}`);
	}
	if (payload.sbpRub && payload.sbpRub > 0) {
		appendLine(`СБП QR: ${fmtThermal(payload.sbpRub)}`);
	}
	if (payload.prepaidRub && payload.prepaidRub > 0) {
		appendLine(`ПРЕДОПЛАТА (ДЕПОЗИТ): ${fmtThermal(payload.prepaidRub)}`);
	}

	const taxLabel = payload.taxationSystem ? TAXATION_SYSTEM_LABELS[payload.taxationSystem] : "";
	const vatSummary = resolveReceiptVatSummary(payload.items);
	if (taxLabel || vatSummary) {
		const parts = [taxLabel ? `СНО: ${taxLabel}` : "", vatSummary].filter(Boolean);
		appendLine(parts.join(" · "));
	}
	appendLine("--------------------------------");

	// 7. Fiscal details & 2D QR Code — ONLY when confirmed by physical KKT hardware
	if (fiscalRequisites) {
		appendLine(`ФН: ${fiscalRequisites.fnSerial}`);
		appendLine(`ФД: ${fiscalRequisites.fiscalDocNum}   ФПД: ${fiscalRequisites.fiscalSign}`);
		if (payload.fnsVerificationUrl?.trim()) {
			appendLine(`Проверка чека: ${payload.fnsVerificationUrl.trim()}`);
		}
		// 8. ESC/POS 2D QR Code (GS ( k commands)
		appendBytes(buildQrFn(fiscalRequisites.qrPayload));
	} else {
		appendLine("Ожидает фискализации на ККТ");
	}

	// 9. Center & Final Greeting
	appendBytes([0x1b, 0x61, 0x01]);
	appendLine("Спасибо за доверие!");
	appendLine("Здоровья вашим зубам!");

	// 10. Feed 4 lines & Auto Cut (GS V 0)
	appendBytes([0x1b, 0x64, 0x04]);
	if (config.autoCut) {
		appendBytes([0x1d, 0x56, 0x00]);
	}

	return new Uint8Array(buffer);
}

/**
 * Generates a self-contained 58mm / 80mm printable HTML document for thermal POS printers.
 */
export function generatePrintableReceiptDocumentHtml(
	payload: FiscalReceiptPrintPayload,
	config: HardwarePrinterConfig,
): string {
	const parsedIssuedAt = payload.issuedAt ? new Date(payload.issuedAt) : new Date();
	const effectiveDate = Number.isNaN(parsedIssuedAt.getTime()) ? new Date() : parsedIssuedAt;
	const currencyCode: WorldCurrencyCode = payload.currencyCode ?? "RUB";
	const locale = payload.locale?.trim() || getCurrencySpec(currencyCode).defaultLocale;
	const fmtHtml = (amount: number) => escapeHtml(formatReceiptMoney(amount, currencyCode, locale, false));
	const dateFormatted = formatReceiptDateTime(effectiveDate, payload.clinicTimezone, locale);
	const isReturn = payload.operationType === "income_return";
	const fiscalRequisites = resolveConfirmedFiscalRequisites(payload, effectiveDate);
	const taxLabel = payload.taxationSystem ? TAXATION_SYSTEM_LABELS[payload.taxationSystem] : "";
	const vatSummary = resolveReceiptVatSummary(payload.items);

	const trimmedClinicName = payload.clinicName.trim();
	const trimmedCashierInn = payload.cashierInn?.trim() ?? "";

	const itemsHtml = payload.items
		.map(
			(item, idx) => `
			<div style="margin-bottom: 4px; padding-bottom: 4px; border-bottom: 1px dashed #ddd;">
				<div style="font-weight: bold; font-size: 11px;">${idx + 1}. ${escapeHtml(item.name)}</div>
				${item.medicalServiceCode804n ? `<div style="font-size: 10px; color: #555;">Код услуги: ${escapeHtml(item.medicalServiceCode804n)}</div>` : ""}
				${item.markingCode ? `<div style="font-size: 10px; color: #555;">[М] DataMatrix: ${escapeHtml(item.markingCode.slice(0, 16))}...</div>` : ""}
				<div style="display: flex; justify-content: space-between; font-size: 11px; margin-top: 2px;">
					<span>${escapeHtml(item.quantity)} шт. &times; ${fmtHtml(item.priceRub)}</span>
					<span style="font-weight: bold;">${fmtHtml(item.amountRub)}</span>
				</div>
			</div>
		`,
		)
		.join("");

	return `<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8">
	<meta name="description" content="${fiscalRequisites ? "Кассовый чек" : "Предварительный нефискальный слип"}">
	<title>${fiscalRequisites ? "Кассовый чек" : "Предварительный чек"}${trimmedClinicName ? ` - ${escapeHtml(trimmedClinicName)}` : ""}</title>
	<style>
		@page { size: ${config.paperWidthMm === 80 ? "80mm auto" : "58mm auto"}; margin: 0; }
		* { box-sizing: border-box; }
		body {
			font-family: 'Courier New', Courier, monospace, sans-serif;
			font-size: 11px;
			line-height: 1.3;
			color: #000;
			background: #fff;
			margin: 0;
			padding: 8px;
			width: ${config.paperWidthMm === 80 ? "76mm" : "54mm"};
		}
		.center { text-align: center; }
		.bold { font-weight: bold; }
		.divider { border-top: 1px dashed #000; margin: 6px 0; }
		.flex-between { display: flex; justify-content: space-between; }
		.qr-box { margin: 8px auto; text-align: center; padding: 4px; background: #fafafa; border: 1px solid #ccc; font-size: 9px; word-break: break-all; }
		@media print {
			body { padding: 2mm; width: 100%; }
			.no-print { display: none; }
		}
	</style>
</head>
<body>
	${trimmedClinicName ? `<div class="center bold" style="font-size: 13px;">${escapeHtml(trimmedClinicName)}</div>` : ""}
	${trimmedCashierInn ? `<div class="center" style="font-size: 10px;">ИНН: ${escapeHtml(trimmedCashierInn)}</div>` : ""}
	${trimmedClinicName || trimmedCashierInn ? `<div class="divider"></div>` : ""}
	<div class="center bold" style="font-size: 12px;">
		${!fiscalRequisites
			? isReturn
				? "ПРЕДВАРИТЕЛЬНЫЙ ЧЕК / ВОЗВРАТ"
				: "ПРЕДВАРИТЕЛЬНЫЙ ЧЕК (НЕ ФИСКАЛЬНЫЙ)"
			: isReturn
				? "КАССОВЫЙ ЧЕК / ВОЗВРАТ ПРИХОДА"
				: "КАССОВЫЙ ЧЕК / ПРИХОД"}
	</div>
	<div class="divider"></div>
	<div>Дата: ${escapeHtml(dateFormatted)}</div>
	${payload.cashierFullName.trim() ? `<div>Кассир: ${escapeHtml(payload.cashierFullName.trim())}</div>` : ""}
	${payload.customerContact ? `<div>Покупатель: ${escapeHtml(payload.customerContact)}</div>` : ""}
	<div class="divider"></div>
	<div>${itemsHtml}</div>
	<div class="divider"></div>
	<div class="flex-between bold" style="font-size: 14px; margin: 4px 0;">
		<span>ИТОГ:</span>
		<span>${fmtHtml(payload.totalRub)}</span>
	</div>
	${payload.electronicRub && payload.electronicRub > 0 ? `<div class="flex-between"><span>БЕЗНАЛИЧНЫМИ (КАРТА):</span><span>${fmtHtml(payload.electronicRub)}</span></div>` : ""}
	${payload.cashRub && payload.cashRub > 0 ? `<div class="flex-between"><span>НАЛИЧНЫМИ:</span><span>${fmtHtml(payload.cashRub)}</span></div>` : ""}
	${payload.sbpRub && payload.sbpRub > 0 ? `<div class="flex-between"><span>СБП QR:</span><span>${fmtHtml(payload.sbpRub)}</span></div>` : ""}
	${payload.prepaidRub && payload.prepaidRub > 0 ? `<div class="flex-between"><span>ПРЕДОПЛАТА (ДЕПОЗИТ):</span><span>${fmtHtml(payload.prepaidRub)}</span></div>` : ""}
	${taxLabel || vatSummary
		? `<div class="flex-between" style="font-size: 10px; margin-top: 4px;">
		<span>${taxLabel ? `СНО: ${escapeHtml(taxLabel)}` : ""}</span>
		<span>${escapeHtml(vatSummary)}</span>
	</div>`
		: ""}
	<div class="divider"></div>
	${fiscalRequisites
		? `<div style="font-size: 10px;">ФН: ${escapeHtml(fiscalRequisites.fnSerial)}</div>
	<div style="font-size: 10px;">ФД: ${escapeHtml(fiscalRequisites.fiscalDocNum)}   ФПД: ${escapeHtml(fiscalRequisites.fiscalSign)}</div>
	${payload.fnsVerificationUrl?.trim() ? `<div style="font-size: 10px;">Проверка чека: ${escapeHtml(payload.fnsVerificationUrl.trim())}</div>` : ""}
	<div class="qr-box">
		<div class="bold" style="margin-bottom: 2px;">ПРОВЕРКА КАССОВОГО ЧЕКА:</div>
		<div>${escapeHtml(fiscalRequisites.qrPayload)}</div>
	</div>`
		: `<div class="qr-box">
		<div class="bold" style="margin-bottom: 2px;">НЕФИСКАЛЬНЫЙ ДОКУМЕНТ</div>
		<div>Ожидает фискализации на кассовом аппарате</div>
	</div>`}
	<div class="center" style="margin-top: 8px; font-size: 10px;">
		<div>Спасибо за доверие!</div>
		<div>Здоровья вашим зубам!</div>
	</div>
</body>
</html>`;
}

/**
 * Builds standard binary ESC/POS command buffer for Sberbank Bank Slip:
 * CP866 encoding, initialization, monospace formatting, feed lines, and auto-cut.
 */
export function buildEscPosBankSlipCommandBuffer(
	slipText: string,
	config: HardwarePrinterConfig,
	encodeFn: (text: string) => Uint8Array = encodeCp866Text,
): Uint8Array {
	const buffer: number[] = [];

	const appendBytes = (arr: number[] | Uint8Array) => {
		for (const byte of arr) {
			buffer.push(byte);
		}
	};

	const appendText = (text: string) => {
		const encoded = encodeFn(text);
		appendBytes(encoded);
	};

	// 1. Initialize Printer (ESC @)
	appendBytes([0x1b, 0x40]);

	// 2. Select Code Page CP866 (ESC t 17)
	appendBytes([0x1b, 0x74, 0x11]);

	// 3. Left Align (ESC a 0)
	appendBytes([0x1b, 0x61, 0x00]);

	// 4. Append Slip Text with normalized newlines
	const lines = slipText.split(/\r?\n/);
	for (const line of lines) {
		appendText(`${line}\n`);
	}

	// 5. Feed 4 lines (ESC d 4) & Auto-cut if enabled (GS V 0)
	appendBytes([0x1b, 0x64, 0x04]);
	if (config.autoCut) {
		appendBytes([0x1d, 0x56, 0x00]);
	}

	return new Uint8Array(buffer);
}

/**
 * Generates HTML printable document for Sberbank thermal bank slips (58mm / 80mm).
 */
export function generatePrintableBankSlipDocumentHtml(
	slipText: string,
	config: HardwarePrinterConfig,
	clinicName = "",
): string {
	const escapedSlip = escapeHtml(slipText);
	const trimmedClinicName = clinicName.trim();

	return `<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8">
	<title>Банковский слип${trimmedClinicName ? ` - ${escapeHtml(trimmedClinicName)}` : ""}</title>
	<style>
		@page { size: ${config.paperWidthMm === 80 ? "80mm auto" : "58mm auto"}; margin: 0; }
		* { box-sizing: border-box; }
		body {
			font-family: 'Courier New', Courier, monospace;
			font-size: 11px;
			line-height: 1.25;
			color: #000;
			background: #fff;
			margin: 0;
			padding: 6px;
			width: ${config.paperWidthMm === 80 ? "76mm" : "54mm"};
			white-space: pre-wrap;
			word-break: break-all;
		}
		@media print {
			body { padding: 2mm; width: 100%; }
			.no-print { display: none; }
		}
	</style>
</head>
<body>
<pre style="margin: 0; font-family: inherit; font-size: inherit; white-space: pre-wrap;">${escapedSlip}</pre>
</body>
</html>`;
}
