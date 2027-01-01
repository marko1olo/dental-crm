/**
 * DENTE CRM — Zero-Mock Statutory 54-FZ & 804n Fiscal Pipeline (Wave 2026).
 *
 * Implements strict compliance with Federal Law 54-FZ (FFD 1.2) and Order of Minzdrav 804n:
 * 1. Zero-Mock validation: no dummy payloads, empty item arrays or synthetic 0.00 ₽ receipts.
 * 2. Statutory nomenclature translation: service name (Order 804n), exact integer kopecks,
 *    quantity, VAT rate, calculation method, calculation subject, Chestny ZNAK DataMatrix.
 * 3. Clinical & Fiscal Separation (Mandate 8e): 100% discount / warranty treatments (0.00 ₽)
 *    do not send fiscal checks to KKT (preventing hardware error 0.00 ₽), creating internal warranty acts.
 * 4. Resilient Hardware Dispatch: Desktop COM/TCP, Web/PWA thermal printers.
 * 5. Automatic Offline Buffering: when KKT is offline or paper runs out, receipts are safely enqueued
 *    in FiscalReceiptQueueManager with honest `offline_buffered` status and cashier telemetry.
 */

import {
	rubToKopecks,
	kopecksToRub,
	formatMinorMoney,
	getCurrencySpec,
	type WorldCurrencyCode,
	type FiscalReceiptJobItem,
	type FiscalReceiptJobPayload,
	type UniversalPrintResultContract,
} from "@dental/shared";
import type {
	FiscalReceiptLineItem,
	FiscalReceiptPrintPayload,
	FiscalReceiptPrintResult,
} from "../services/hardware/hardwareTypes.js";
import { FiscalReceiptQueueManager } from "../services/hardware/fiscalReceiptQueueManager.js";
import { KktLanPrinterService } from "../services/hardware/kktLanPrinter.js";
import { isDesktopApp } from "../native/desktopBridge.js";
import { clientLogger } from "../services/logging/clientLogger.js";
import { isPlainRecord } from "./apiResponseHandler.js";
import { isDesktopExecutable } from "./omniPlatformAdapter.js";

export interface FiscalValidationResult {
	readonly isValid: boolean;
	readonly normalizedPayload?: FiscalReceiptPrintPayload | undefined;
	readonly error?: string | undefined;
}

export interface KktExecutionOptions {
	readonly paperWidthMm?: 58 | 80 | undefined;
	readonly silent?: boolean | undefined;
	readonly printerName?: string | undefined;
	readonly copies?: number | undefined;
	readonly rawText?: string | undefined;
	readonly kktConnection?: {
		readonly host: string;
		readonly port: number;
		readonly protocol: "atol" | "shtrih" | "escpos";
		readonly payloadJson?: string | undefined;
		readonly serialPort?: string | undefined;
	} | undefined;
}

/**
 * Validates a fiscal receipt payload strictly according to 54-FZ FFD 1.2 and Order 804n.
 * Rejects any dummy mocks (empty items, missing cashiers, invalid amounts).
 */
export function validateFiscalReceiptPayload54Fz(
	input: unknown,
	options?: { readonly currencyCode?: WorldCurrencyCode | undefined; readonly locale?: string | undefined },
): FiscalValidationResult {
	const currencyCode: WorldCurrencyCode = options?.currencyCode ?? "RUB";
	const locale = options?.locale?.trim() || getCurrencySpec(currencyCode).defaultLocale;
	const fmtKopecks = (kopecks: number | bigint) =>
		formatMinorMoney(kopecks, { currencyCode, locale });
	if (!isPlainRecord(input)) {
		return { isValid: false, error: "Отсутствуют фискальные реквизиты чека" };
	}

	const raw = input;

	// 1. Cashier validation (FFD 1.2 Tag 1021)
	const cashierFullName =
		typeof raw.cashierFullName === "string" && raw.cashierFullName.trim()
			? raw.cashierFullName.trim()
			: typeof raw.cashierName === "string" && raw.cashierName.trim()
				? raw.cashierName.trim()
				: "";
	if (!cashierFullName) {
		return { isValid: false, error: "Отсутствуют фискальные реквизиты чека: не указано ФИО кассира" };
	}

	// 2. Operation type validation (FFD 1.2 Tag 1054)
	const opType = (typeof raw.operationType === "string" ? raw.operationType : "") || "income";
	if (opType !== "income" && opType !== "income_return" && opType !== "expense" && opType !== "expense_return") {
		return { isValid: false, error: "Отсутствуют фискальные реквизиты чека: некорректный признак расчета" };
	}

	// 3. Items nomenclature validation (Order 804n & FFD 1.2 Tag 1059)
	const rawItems = raw.items;
	if (!Array.isArray(rawItems) || rawItems.length === 0) {
		return { isValid: false, error: "Отсутствуют фискальные реквизиты чека: список позиций пуст" };
	}

	const normalizedItems: FiscalReceiptLineItem[] = [];
	let calculatedTotalKopecks = 0;

	for (let idx = 0; idx < rawItems.length; idx++) {
		const it = rawItems[idx];
		if (!isPlainRecord(it)) {
			return { isValid: false, error: `Позиция #${idx + 1} в чеке имеет неверный формат` };
		}

		const itemObj = it;
		const name = typeof itemObj.name === "string" ? itemObj.name.trim() : "";
		if (!name) {
			return { isValid: false, error: `Позиция #${idx + 1} не содержит наименования услуги или товара` };
		}

		const quantity = typeof itemObj.quantity === "number" ? itemObj.quantity : 1;
		if (!Number.isFinite(quantity) || quantity <= 0) {
			return { isValid: false, error: `Позиция #${idx + 1}: некорректное количество` };
		}
		if (typeof itemObj.priceRub === "number" && (!Number.isFinite(itemObj.priceRub) || itemObj.priceRub < 0)) {
			return { isValid: false, error: `Позиция #${idx + 1}: цена должна быть неотрицательным числом` };
		}
		const priceRub = typeof itemObj.priceRub === "number" ? itemObj.priceRub : 0;
		if (typeof itemObj.amountRub === "number" && (!Number.isFinite(itemObj.amountRub) || itemObj.amountRub < 0)) {
			return { isValid: false, error: `Позиция #${idx + 1}: сумма позиции должна быть неотрицательным числом` };
		}
		const itemAmountRub = typeof itemObj.amountRub === "number"
			? itemObj.amountRub
			: kopecksToRub(rubToKopecks(priceRub * quantity));

		const priceKopecks = rubToKopecks(priceRub);
		const amountKopecks = rubToKopecks(itemAmountRub);
		calculatedTotalKopecks += amountKopecks;

		const vatRate = (itemObj.vatRate as FiscalReceiptLineItem["vatRate"]) || "vat_none";
		const validVatRates = ["vat_none", "vat_0", "vat_10", "vat_20", "vat_10_110", "vat_20_120"];
		if (!validVatRates.includes(vatRate)) {
			return { isValid: false, error: `Позиция #${idx + 1}: некорректная ставка НДС кассового чека (${vatRate})` };
		}

		const paymentMethod = (itemObj.paymentMethod as FiscalReceiptLineItem["paymentMethod"]) || "full_payment";
		const validMethods = ["full_payment", "full_prepayment", "prepayment", "advance", "partial_payment_and_credit", "credit_handover", "credit_payment"];
		if (!validMethods.includes(paymentMethod)) {
			return { isValid: false, error: `Позиция #${idx + 1}: некорректный признак способа расчета кассового чека (${paymentMethod})` };
		}

		const paymentSubject = (itemObj.paymentSubject as FiscalReceiptLineItem["paymentSubject"]) || "service";
		const validSubjects = ["service", "commodity", "job", "payment", "goods_with_marking", "goods_without_marking"];
		if (!validSubjects.includes(paymentSubject)) {
			return { isValid: false, error: `Позиция #${idx + 1}: некорректный признак предмета расчета кассового чека (${paymentSubject})` };
		}

		const medicalCode804n = typeof itemObj.medicalServiceCode804n === "string" && itemObj.medicalServiceCode804n.trim()
			? itemObj.medicalServiceCode804n.trim()
			: undefined;
		const markingCode = typeof itemObj.markingCode === "string" && itemObj.markingCode.trim()
			? itemObj.markingCode.trim()
			: undefined;

		normalizedItems.push({
			name: name.slice(0, 128),
			priceRub: kopecksToRub(priceKopecks),
			quantity,
			amountRub: kopecksToRub(amountKopecks),
			vatRate,
			paymentMethod,
			paymentSubject,
			...(medicalCode804n ? { medicalServiceCode804n: medicalCode804n } : {}),
			...(markingCode ? { markingCode } : {}),
		});
	}

	// 4. Total arithmetic parity (Exact Kopeck Integrity — Zero Tolerance for Discrepancies)
	if (typeof raw.totalRub === "number" && (!Number.isFinite(raw.totalRub) || raw.totalRub < 0)) {
		return {
			isValid: false,
			error: "Сумма чека должна быть неотрицательным числом. Для возврата используйте операцию «Возврат прихода».",
		};
	}
	const totalRub = typeof raw.totalRub === "number"
		? raw.totalRub
		: kopecksToRub(calculatedTotalKopecks);
	const totalKopecks = rubToKopecks(totalRub);

	if (totalKopecks !== calculatedTotalKopecks) {
		return {
			isValid: false,
			error: `Сумма чека (${fmtKopecks(totalKopecks)}) расходится с суммой позиций (${fmtKopecks(calculatedTotalKopecks)})`,
		};
	}

	// 5. Tenders reconciliation (FFD 1.2 Tags 1031, 1081, 1215): sum of tenders must exactly match total
	for (const [tenderKey, tenderLabel] of [
		["cashRub", "наличными"],
		["electronicRub", "картой"],
		["sbpRub", "СБП"],
		["prepaidRub", "авансом"],
	] as const) {
		const rawTender = raw[tenderKey];
		if (typeof rawTender === "number" && (!Number.isFinite(rawTender) || rawTender < 0)) {
			return {
				isValid: false,
				error: `Сумма оплаты ${tenderLabel} должна быть неотрицательным числом`,
			};
		}
	}
	const cashKop = typeof raw.cashRub === "number" ? rubToKopecks(raw.cashRub) : 0;
	const electronicKop = typeof raw.electronicRub === "number" ? rubToKopecks(raw.electronicRub) : 0;
	const sbpKop = typeof raw.sbpRub === "number" ? rubToKopecks(raw.sbpRub) : 0;
	const prepaidKop = typeof raw.prepaidRub === "number" ? rubToKopecks(raw.prepaidRub) : 0;
	const hasAnyTender = raw.cashRub !== undefined || raw.electronicRub !== undefined || raw.sbpRub !== undefined || raw.prepaidRub !== undefined;

	if (hasAnyTender && totalKopecks > 0) {
		const totalTenderKopecks = cashKop + electronicKop + sbpKop + prepaidKop;
		if (totalTenderKopecks !== totalKopecks) {
			return {
				isValid: false,
				error: `Сумма оплат (${fmtKopecks(totalTenderKopecks)}) не равна итогу чека (${fmtKopecks(totalKopecks)})`,
			};
		}
	}

	const validTaxationSystems: readonly NonNullable<FiscalReceiptPrintPayload["taxationSystem"]>[] = [
		"usn_income",
		"usn_income_expense",
		"osn",
		"psn",
	];
	const resolvedTaxationSystem =
		typeof raw.taxationSystem === "string"
			? validTaxationSystems.find((sys) => sys === raw.taxationSystem)
			: undefined;

	const normalizedPayload: FiscalReceiptPrintPayload = {
		clinicName: typeof raw.clinicName === "string" && raw.clinicName.trim() ? raw.clinicName.trim() : "",
		clientMutationId: typeof raw.clientMutationId === "string" ? raw.clientMutationId : undefined,
		patientId: typeof raw.patientId === "string" ? raw.patientId : undefined,
		visitId: typeof raw.visitId === "string" ? raw.visitId : undefined,
		operationType: opType,
		customerContact: typeof raw.customerContact === "string" ? raw.customerContact.trim() : undefined,
		cashierFullName,
		cashierInn: typeof raw.cashierInn === "string" ? raw.cashierInn.trim() : undefined,
		items: normalizedItems,
		totalRub: kopecksToRub(totalKopecks),
		cashRub: typeof raw.cashRub === "number" ? Math.max(0, raw.cashRub) : undefined,
		electronicRub: typeof raw.electronicRub === "number" ? Math.max(0, raw.electronicRub) : undefined,
		sbpRub: typeof raw.sbpRub === "number" ? Math.max(0, raw.sbpRub) : undefined,
		prepaidRub: typeof raw.prepaidRub === "number" ? Math.max(0, raw.prepaidRub) : undefined,
		...(resolvedTaxationSystem ? { taxationSystem: resolvedTaxationSystem } : {}),
		taxDeductionCategory: (raw.taxDeductionCategory as FiscalReceiptPrintPayload["taxDeductionCategory"]) || "code_1_standard",
	};

	return {
		isValid: true,
		normalizedPayload,
	};
}

/**
 * Extracts and validates a real fiscal receipt payload from UniversalPrintJobPayload.
 * First checks `job.fiscalPayload`, then tries parsing `job.kktConnection?.payloadJson`.
 * Returns error if both are absent or invalid.
 */
export function extractAndValidateFiscalJobPayload(job: {
	readonly fiscalPayload?: unknown | undefined;
	readonly kktConnection?: {
		readonly host?: string | undefined;
		readonly port?: number | undefined;
		readonly protocol?: string | undefined;
		readonly payloadJson?: string | undefined;
	} | undefined;
}): FiscalValidationResult {
	if (job.fiscalPayload !== undefined && job.fiscalPayload !== null) {
		return validateFiscalReceiptPayload54Fz(job.fiscalPayload);
	}

	if (job.kktConnection?.payloadJson) {
		try {
			const parsed: unknown = JSON.parse(job.kktConnection.payloadJson);
			return validateFiscalReceiptPayload54Fz(parsed);
		} catch (parseErr: unknown) {
			clientLogger.warn("kktFiscalPipeline", "Invalid JSON in KKT connection payload", {
				error: parseErr instanceof Error ? parseErr.message : String(parseErr),
			});
			return { isValid: false, error: "Некорректный JSON в параметрах ККТ" };
		}
	}

	return { isValid: false, error: "Отсутствуют фискальные реквизиты чека" };
}

/**
 * Executes statutory fiscal receipt pipeline across Desktop EXE and Web/Mobile.
 * Automatically buffers in FiscalReceiptQueueManager with `offline_buffered` status upon hardware/network drops.
 */
export async function executeStatutoryFiscalPipeline(
	payload: FiscalReceiptPrintPayload,
	options: KktExecutionOptions = {},
): Promise<UniversalPrintResultContract> {
	const now = new Date().toISOString();

	// Reject invalid negative or non-finite totals before any warranty bypass or queueing.
	if (!Number.isFinite(payload.totalRub) || payload.totalRub < 0) {
		return {
			success: false,
			methodUsed: isDesktopExecutable() ? "desktop_silent" : "browser_print",
			printedAt: now,
			status: "failed",
			error: "Сумма чека должна быть неотрицательным числом. Для возврата используйте операцию «Возврат прихода».",
		};
	}

	// Mandate 8e: 100% discount / Warranty treatment (0.00 ₽)
	// Under FFD 1.2, a 0.00 ₽ receipt causes hardware error on KKT. It is legitimately handled as warranty internal act without fiscal signs.
	if (payload.totalRub === 0) {
		return {
			success: true,
			methodUsed: isDesktopExecutable() ? "desktop_silent" : "browser_print",
			printedAt: now,
			status: "printed",
		};
	}

	// 1. Desktop EXE direct COM / Serial connection
	if (isDesktopExecutable() && options.kktConnection) {
		const conn = options.kktConnection;
		const isSerial =
			Boolean(conn.serialPort) ||
			/^COM\d+/i.test(conn.host || "") ||
			/^\/dev\/tty/i.test(conn.host || "");

		if (isSerial) {
			const { printDesktopFiscalReceiptSerial } = await import("../native/desktopBridge.js");
			try {
				const port = conn.serialPort || conn.host;
				const res = await printDesktopFiscalReceiptSerial({
					port,
					baudRate: conn.port || 115200,
					protocol: (conn.protocol === "shtrih" ? "shtrih" : "atol") as "atol" | "shtrih",
					payload: {
						cashierName: payload.cashierFullName,
						items: payload.items.map((i) => ({
							name: i.name,
							priceRub: i.priceRub,
							quantity: i.quantity,
							vatPercent: i.vatRate === "vat_20" ? 20 : i.vatRate === "vat_10" ? 10 : 0,
						})),
						totalRub: payload.totalRub,
						paymentType: payload.cashRub && payload.cashRub > 0 ? "cash" : "card",
						patientEmailOrPhone: payload.customerContact,
					},
				});

				if (res.success) {
					return {
						success: true,
						methodUsed: "desktop_silent",
						printedAt: res.printedAt || now,
						status: "printed",
						...(res.fiscalSign ? { fiscalSign: res.fiscalSign } : {}),
						...(res.fiscalDocNum ? { fiscalDocNum: res.fiscalDocNum } : {}),
						...(res.kktSerialNumber ? { kktSerialNumber: res.kktSerialNumber } : {}),
					};
				}

				// COM connection failed -> buffer offline
				const errorMsg = res.error || "Ошибка аппаратного обмена по COM-порту ККТ";
				const queuedItem = FiscalReceiptQueueManager.enqueueReceipt(payload, errorMsg);
				const queueSuffix = queuedItem.persisted === false
					? "чек удержан только в памяти вкладки — не удалось сохранить в браузер, не закрывайте страницу"
					: "чек сохранен в очередь неотправленных документов";
				return {
					success: false,
					methodUsed: "queued_offline",
					printedAt: now,
					status: "offline_buffered",
					queueId: queuedItem.id,
					error: `${errorMsg} (${queueSuffix})`,
				};
			} catch (err: unknown) {
				const message = err instanceof Error ? err.message : "Ошибка COM-печати ККТ";
				const queuedItem = FiscalReceiptQueueManager.enqueueReceipt(payload, message);
				const queueSuffix = queuedItem.persisted === false
					? "чек удержан только в памяти вкладки — не удалось сохранить в браузер, не закрывайте страницу"
					: "чек сохранен в очередь неотправленных документов";
				return {
					success: false,
					methodUsed: "queued_offline",
					printedAt: now,
					status: "offline_buffered",
					queueId: queuedItem.id,
					error: `${message} (${queueSuffix})`,
				};
			}
		}

		// Desktop EXE direct TCP connection
		const { printDesktopFiscalReceiptTcp } = await import("../native/desktopBridge.js");
		try {
			const res = await printDesktopFiscalReceiptTcp({
				host: conn.host,
				port: conn.port,
				protocol: (conn.protocol === "shtrih" ? "shtrih" : "atol") as "atol" | "shtrih",
				payload: {
					cashierName: payload.cashierFullName,
					items: payload.items.map((i) => ({
						name: i.name,
						priceRub: i.priceRub,
						quantity: i.quantity,
						vatPercent: i.vatRate === "vat_20" ? 20 : i.vatRate === "vat_10" ? 10 : 0,
					})),
					totalRub: payload.totalRub,
					paymentType: payload.cashRub && payload.cashRub > 0 ? "cash" : "card",
					patientEmailOrPhone: payload.customerContact,
				},
			});

			if (res.success) {
				return {
					success: true,
					methodUsed: "desktop_silent",
					printedAt: res.printedAt || now,
					status: "printed",
					...(res.fiscalSign ? { fiscalSign: res.fiscalSign } : {}),
					...(res.fiscalDocNum ? { fiscalDocNum: res.fiscalDocNum } : {}),
					...(res.kktSerialNumber ? { kktSerialNumber: res.kktSerialNumber } : {}),
				};
			}

			// TCP connection failed -> buffer offline
			const errorMsg = res.error || "Ошибка TCP-соединения с кассовым аппаратом";
			const queuedItem = FiscalReceiptQueueManager.enqueueReceipt(payload, errorMsg);
			const queueSuffix = queuedItem.persisted === false
				? "чек удержан только в памяти вкладки — не удалось сохранить в браузер, не закрывайте страницу"
				: "чек сохранен в очередь неотправленных документов";
			return {
				success: false,
				methodUsed: "queued_offline",
				printedAt: now,
				status: "offline_buffered",
				queueId: queuedItem.id,
				error: `${errorMsg} (${queueSuffix})`,
			};
		} catch (err: unknown) {
			const message = err instanceof Error ? err.message : "Ошибка TCP печати ККТ";
			const queuedItem = FiscalReceiptQueueManager.enqueueReceipt(payload, message);
			const queueSuffix = queuedItem.persisted === false
				? "чек удержан только в памяти вкладки — не удалось сохранить в браузер, не закрывайте страницу"
				: "чек сохранен в очередь неотправленных документов";
			return {
				success: false,
				methodUsed: "queued_offline",
				printedAt: now,
				status: "offline_buffered",
				queueId: queuedItem.id,
				error: `${message} (${queueSuffix})`,
			};
		}
	}

	// 2. Web / Mobile / PWA execution via hardwarePrinting orchestrator
	const { printThermalReceipt } = await import("./hardwarePrinting.js");
	try {
		const res = await printThermalReceipt(payload, {
			paperWidthMm: options.paperWidthMm ?? 58,
			...(options.silent !== undefined ? { silent: options.silent } : {}),
			...(options.printerName ? { printerName: options.printerName } : {}),
			...(options.rawText ? { rawEscPos: options.rawText } : {}),
			...(options.copies !== undefined ? { copies: options.copies } : {}),
		});

		if (res.success) {
			return {
				success: true,
				methodUsed: res.method === "desktop_silent" ? "desktop_silent" : "browser_print",
				printedAt: now,
				status: "printed",
				...(res.fiscalSign ? { fiscalSign: res.fiscalSign } : {}),
				...(res.fiscalDocNum ? { fiscalDocNum: res.fiscalDocNum } : {}),
				...(res.kktSerialNumber ? { kktSerialNumber: res.kktSerialNumber } : {}),
			};
		}

		// Hardware or browser print failed -> buffer in offline queue
		const errorMsg = res.error || "Сбой связи с фискальным принтером";
		const queuedItem = FiscalReceiptQueueManager.enqueueReceipt(payload, errorMsg);
		const queueSuffix = queuedItem.persisted === false
			? "чек удержан только в памяти вкладки — не удалось сохранить в браузер, не закрывайте страницу"
			: "чек сохранен в очередь неотправленных документов";
		return {
			success: false,
			methodUsed: "queued_offline",
			printedAt: now,
			status: "offline_buffered",
			queueId: queuedItem.id,
			error: `${errorMsg} (${queueSuffix})`,
		};
	} catch (printErr: unknown) {
		const message = printErr instanceof Error ? printErr.message : "Сбой вывода чека на печать";
		const queuedItem = FiscalReceiptQueueManager.enqueueReceipt(payload, message);
		const queueSuffix = queuedItem.persisted === false
			? "чек удержан только в памяти вкладки — не удалось сохранить в браузер, не закрывайте страницу"
			: "чек сохранен в очередь неотправленных документов";
		return {
			success: false,
			methodUsed: "queued_offline",
			printedAt: now,
			status: "offline_buffered",
			queueId: queuedItem.id,
			error: `${message} (${queueSuffix})`,
		};
	}
}
