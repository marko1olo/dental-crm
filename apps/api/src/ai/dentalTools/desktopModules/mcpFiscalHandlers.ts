/**
 * @file mcpFiscalHandlers.ts
 * @description Обработчики вызовов фискальных регистраторов Атол и Штрих-М 54-ФЗ.
 */

import {
	canonicalTenderTypeSchema,
	multiplyKopecks,
	rublesToKopecks,
	type CanonicalTenderType,
} from "@dental/shared";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { LanKktDriverService } from "../../../services/hardware/lanKktDriverService.js";
import { FiscalReceiptFactory } from "../../../services/kkt/FiscalReceiptFactory.js";
import type { DentalToolContext } from "../types.js";

function mapTenderToReceiptPayments(
	paymentType: CanonicalTenderType,
	totalKopecks: number,
):
	| {
			readonly ok: true;
			readonly cashKopecks: number;
			readonly electronicCardKopecks: number;
			readonly sbpKopecks: number;
			readonly prepaidKopecks: number;
			readonly creditKopecks: number;
	  }
	| { readonly ok: false; readonly error: string } {
	switch (paymentType) {
		case "cash":
			return { ok: true, cashKopecks: totalKopecks, electronicCardKopecks: 0, sbpKopecks: 0, prepaidKopecks: 0, creditKopecks: 0 };
		case "card":
		case "bank_transfer":
		case "other":
			return { ok: true, cashKopecks: 0, electronicCardKopecks: totalKopecks, sbpKopecks: 0, prepaidKopecks: 0, creditKopecks: 0 };
		case "sbp":
			return { ok: true, cashKopecks: 0, electronicCardKopecks: 0, sbpKopecks: totalKopecks, prepaidKopecks: 0, creditKopecks: 0 };
		case "deposit":
		case "family_wallet":
			return { ok: true, cashKopecks: 0, electronicCardKopecks: 0, sbpKopecks: 0, prepaidKopecks: totalKopecks, creditKopecks: 0 };
		case "credit":
			return { ok: true, cashKopecks: 0, electronicCardKopecks: 0, sbpKopecks: 0, prepaidKopecks: 0, creditKopecks: totalKopecks };
		case "insurance":
		case "certificate":
		case "loyalty_points":
			return {
				ok: false,
				error: `Способ оплаты '${paymentType}' требует встречного предоставления (тег 1217) — проведите оплату через экран кассы клиники.`,
			};
	}
}

function optionalString(value: unknown): string | undefined {
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

function toFiscalNumberOrString(value: unknown): number | string | null | undefined {
	return typeof value === "number" || typeof value === "string" ? value : null;
}

function parseFiscalRawItems(value: unknown): FiscalReceiptRawItem[] {
	if (!Array.isArray(value)) return [];
	const items: FiscalReceiptRawItem[] = [];
	for (const entry of value) {
		if (!isPlainRecord(entry)) continue;
		items.push({
			name: typeof entry.name === "string" ? entry.name : null,
			priceKopecks: typeof entry.priceKopecks === "number" ? entry.priceKopecks : null,
			priceRub: toFiscalNumberOrString(entry.priceRub),
			quantity: toFiscalNumberOrString(entry.quantity),
			amountKopecks: typeof entry.amountKopecks === "number" ? entry.amountKopecks : null,
			amountRub: toFiscalNumberOrString(entry.amountRub),
		});
	}
	return items;
}

export interface FiscalReceiptRawItem {
	name?: string | null | undefined;
	priceKopecks?: number | null | undefined;
	priceRub?: number | string | null | undefined;
	quantity?: number | string | null | undefined;
	amountKopecks?: number | null | undefined;
	amountRub?: number | string | null | undefined;
}

export async function handleAtolCall(
	toolName: string,
	args: Record<string, unknown>,
	context?: DentalToolContext,
): Promise<{ success: boolean; data?: unknown; error?: string; status?: string } | null> {
	if (toolName === "get_kkt_status") {
		const status = await LanKktDriverService.checkDeviceStatus();
		if (!status.online) {
			return {
				success: false,
				status: "DEVICE_NOT_CONNECTED",
				error: status.error || "Фискальный регистратор АТОЛ недоступен в локальной сети (DEVICE_NOT_CONNECTED).",
			};
		}
		const shiftOpen =
			typeof status.shiftOpenedAt === "string" && status.shiftOpenedAt.length > 0
				? !status.shiftExceeded24h
				: status.shiftOpenedAt === null
					? false
					: null;
		return {
			success: true,
			data: {
				model: status.modelName,
				online: status.online,
				shiftOpen,
				shiftOpenedAt: status.shiftOpenedAt ?? null,
				shiftExceeded24h: status.shiftExceeded24h ?? null,
				paperPresent: status.paperOk,
				coverClosed: status.coverClosed,
				fnFiscalized: status.fnFiscalized,
				fnSerial: status.fnSerial,
				kktSerialNumber: status.kktSerialNumber,
				latencyMs: status.latencyMs,
				deviceDateTime: new Date().toISOString(),
			},
		};
	}

	if (toolName === "open_shift") {
		const cashierName = optionalString(args.cashierName) ?? "Главный врач";
		const cashierInn = optionalString(args.cashierInn);
		const shiftResult = await LanKktDriverService.openShift({
			cashierName,
			cashierInn,
		});
		if (!shiftResult.success) {
			return {
				success: false,
				status: "DEVICE_NOT_CONNECTED",
				error: shiftResult.errorMessage || "Сбой открытия смены на ККТ (DEVICE_NOT_CONNECTED).",
			};
		}
		return {
			success: true,
			data: {
				shiftNumber: shiftResult.shiftNumber,
				openedAt: shiftResult.issuedAt,
				cashier: cashierName,
				fiscalDocumentNumber: shiftResult.fiscalDocumentNumber,
				fiscalSign: shiftResult.fiscalSign,
				fnSerial: shiftResult.fnSerial,
				message: `Смена №${shiftResult.shiftNumber} успешно открыта на фискальном регистраторе Атол.`,
			},
		};
	}

	if (toolName === "print_receipt") {
		const totalKopecks = Number(args.totalKopecks ?? 0);
		if (!Number.isFinite(totalKopecks) || totalKopecks < 0 || !Number.isInteger(totalKopecks)) {
			return {
				success: false,
				error: "Ошибка валидации 54-ФЗ: totalKopecks должен быть целым неотрицательным числом копеек (Mandate 8i).",
			};
		}
		const paymentTypeRaw = String(args.paymentType || "cash");
		const tenderValidation = canonicalTenderTypeSchema.safeParse(paymentTypeRaw);
		if (!tenderValidation.success) {
			return {
				success: false,
				error: `Ошибка валидации оплаты: недопустимый способ расчета '${paymentTypeRaw}'. Разрешены: ${canonicalTenderTypeSchema.options.join(", ")}.`,
			};
		}
		const paymentType = tenderValidation.data;
		const mappedPayments = mapTenderToReceiptPayments(paymentType, totalKopecks);
		if (!mappedPayments.ok) {
			return {
				success: false,
				error: mappedPayments.error,
			};
		}

		const rawItems: FiscalReceiptRawItem[] = parseFiscalRawItems(args.items);
		const resolvedPatientId =
			typeof args.patientId === "string" && args.patientId.trim()
				? args.patientId.trim()
				: context?.patientId && context.patientId.trim()
					? context.patientId.trim()
					: undefined;
		if (!resolvedPatientId) {
			return {
				success: false,
				error: "Пациент не выбран",
			};
		}
		const customerContact =
			typeof args.customerContact === "string" && args.customerContact.trim()
				? args.customerContact.trim()
				: undefined;
		const payload = FiscalReceiptFactory.buildFfd12Receipt({
			operationType: "income",
			taxationSystem: "usn_income",
			patientId: resolvedPatientId,
			payerType: "physical_person",
			addendumConfirmed: true,
			cashierFullName: optionalString(args.cashierName) ?? "Кассир",
			cashierInn: optionalString(args.cashierInn),
			customerContact,
			totalKopecks,
			cashKopecks: mappedPayments.cashKopecks,
			electronicCardKopecks: mappedPayments.electronicCardKopecks,
			sbpKopecks: mappedPayments.sbpKopecks,
			prepaidKopecks: mappedPayments.prepaidKopecks,
			creditKopecks: mappedPayments.creditKopecks,
			items:
				rawItems.length > 0
					? rawItems.map((item: FiscalReceiptRawItem) => {
							const priceKop = Number.isInteger(item.priceKopecks)
								? Number(item.priceKopecks)
								: rublesToKopecks(Number(item.priceRub || 0));
							const qty = Number(item.quantity || 1);
							const amountKop = Number.isInteger(item.amountKopecks)
								? Number(item.amountKopecks)
								: multiplyKopecks(priceKop, Math.max(1, Math.round(qty)));
							return {
								name: String(item.name || "Стоматологические услуги"),
								priceKopecks: priceKop,
								quantity: qty,
								amountKopecks: amountKop,
								method: "full_payment" as const,
								subject: "service" as const,
								vatRate: "vat_none" as const,
							};
						})
					: [
							{
								name: "Стоматологические услуги",
								priceKopecks: totalKopecks,
								quantity: 1,
								amountKopecks: totalKopecks,
								method: "full_payment",
								subject: "service",
								vatRate: "vat_none",
							},
						],
		});

		const printResult = await LanKktDriverService.printFiscalReceipt(payload);

		if (!printResult.success) {
			return {
				success: false,
				status: "DEVICE_NOT_CONNECTED",
				error:
					printResult.errorMessage ||
					"Ошибка печати чека: ККТ недоступна (DEVICE_NOT_CONNECTED).",
			};
		}

		return {
			success: true,
			data: {
				fiscalDocumentNumber: printResult.fiscalDocumentNumber,
				fiscalSign: printResult.fiscalSign,
				totalKopecks,
				paymentType,
				fnSerial: printResult.fnSerial,
				ofdVerificationUrl: printResult.ofdVerificationUrl,
				printedAt: printResult.receiptIssuedAt,
				message: "Чек успешно фискализирован и передан в ОФД.",
			},
		};
	}

	if (toolName === "close_z_report") {
		const shiftResult = await LanKktDriverService.closeShift({
			cashierName: optionalString(args.cashierName) ?? "Главный врач",
		});
		if (!shiftResult.success) {
			return {
				success: false,
				status: "DEVICE_NOT_CONNECTED",
				error: shiftResult.errorMessage || "Сбой закрытия смены (DEVICE_NOT_CONNECTED).",
			};
		}
		return {
			success: true,
			data: {
				shiftNumber: shiftResult.shiftNumber,
				closedAt: shiftResult.issuedAt,
				zReportNumber: shiftResult.fiscalDocumentNumber || shiftResult.shiftNumber,
				fiscalSign: shiftResult.fiscalSign,
				fnSerial: shiftResult.fnSerial,
				message: "Смена успешно закрыта с гашением (Z-отчет сформирован).",
			},
		};
	}

	return null;
}

export async function handleShtrihCall(
	toolName: string,
	args: Record<string, unknown>,
	context?: DentalToolContext,
): Promise<{ success: boolean; data?: unknown; error?: string; status?: string } | null> {
	if (toolName === "get_device_metrics") {
		const status = await LanKktDriverService.checkDeviceStatus({ model: "shtrikh_m_tcp" });
		if (!status.online) {
			return {
				success: false,
				status: "DEVICE_NOT_CONNECTED",
				error: status.error || "Устройство ШТРИХ-М недоступно (DEVICE_NOT_CONNECTED).",
			};
		}
		return {
			success: true,
			data: {
				model: status.modelName,
				online: status.online,
				paperOk: status.paperOk,
				fnFiscalized: status.fnFiscalized,
				fnSerial: status.fnSerial,
				lastCheckAt: status.lastCheckAt,
			},
		};
	}

	if (toolName === "fiscal_sale") {
		const rawTotalKopecks = args.totalKopecks;
		const totalKopecks =
			typeof rawTotalKopecks === "number" ? rawTotalKopecks : Number(rawTotalKopecks);
		if (!Number.isFinite(totalKopecks) || totalKopecks < 0 || !Number.isInteger(totalKopecks)) {
			return {
				success: false,
				error: "Ошибка валидации Штрих-М: totalKopecks должен быть целым неотрицательным числом копеек.",
			};
		}
		const resolvedPatientId =
			typeof args.patientId === "string" && args.patientId.trim()
				? args.patientId.trim()
				: context?.patientId && context.patientId.trim()
					? context.patientId.trim()
					: undefined;
		if (!resolvedPatientId) {
			return {
				success: false,
				error: "Пациент не выбран",
			};
		}
		const customerContact =
			typeof args.customerContact === "string" && args.customerContact.trim()
				? args.customerContact.trim()
				: undefined;
		const shtrikhPayload = FiscalReceiptFactory.buildFfd12Receipt({
			operationType: "income",
			taxationSystem: "usn_income",
			patientId: resolvedPatientId,
			payerType: "physical_person",
			addendumConfirmed: true,
			cashierFullName: optionalString(args.cashierName) ?? "Кассир",
			customerContact,
			totalKopecks,
			cashKopecks: totalKopecks,
			items: [
				{
					name: "Стоматологические услуги",
					priceKopecks: totalKopecks,
					quantity: 1,
					amountKopecks: totalKopecks,
					method: "full_payment",
					subject: "service",
					vatRate: "vat_none",
				},
			],
		});
		const printResult = await LanKktDriverService.printFiscalReceipt(
			shtrikhPayload,
			{ model: "shtrikh_m_tcp" },
		);

		if (!printResult.success) {
			return {
				success: false,
				status: "DEVICE_NOT_CONNECTED",
				error:
					printResult.errorMessage ||
					"Устройство ШТРИХ-М недоступно (DEVICE_NOT_CONNECTED).",
			};
		}

		return {
			success: true,
			data: {
				fiscalReceiptNum: printResult.fiscalDocumentNumber,
				fiscalSign: printResult.fiscalSign,
				totalKopecks,
				status: "printed",
			},
		};
	}

	return null;
}
