/**
 * kktModules/kktReceiptPrinter.ts — Direct LAN Fiscal Receipt Printing (ATOL / Shtrikh-M / Emulator).
 */

import { createHash } from "node:crypto";
import { kopecksToRubles } from "@dental/shared";
import { Fiscal54FzService } from "../../billing/fiscal54fzService.js";
import { dispatchCloudOrMiddlewareReceipt } from "../../kkt/cloudFiscalProviders.js";
import { FiscalReceiptFactory, type Ffd12ReceiptPayload } from "../../kkt/FiscalReceiptFactory.js";
import { createApiLogger } from "../../../observability/index.js";
import type { KktLanConfig, KktPrintResult } from "../types.js";

const logger = createApiLogger("kktReceiptPrinter");
import {
	buildShtrikhTlvTag,
	dispatchAtolSyncTask,
	encodeWindows1251,
	formatAtolJsonTask,
	formatShtrikhExtendedPacket,
	formatShtrikhMCommandPacket,
	getDefaultKktConfig,
	isPlainRecord,
	sendShtrikhCommand,
} from "./kktProtocolFraming.js";
import { checkKktDeviceStatus } from "./kktStatusChecker.js";

/**
 * Encodes Shtrikh-M 0x80/0x82 department + tax1..tax4 block (5 bytes):
 * [dept (0..16), tax1 (Table 6 row 1..12), tax2=0, tax3=0, tax4=0].
 * Table 6 ("Налоговые ставки"):
 *   1=20%, 2=10%, 3=0%, 4=Без НДС (ст. 149), 5=20/120, 6=10/110,
 *   7=5%, 8=7%, 9=5/105, 10=7/107, 11=22%, 12=22/122.
 */
export function encodeShtrikhTaxGroup(tag1199VatRate: number, department = 1): Buffer {
	const dept = Number.isInteger(department) && department >= 0 && department <= 16 ? department : 1;
	switch (tag1199VatRate) {
		case 1:
			return Buffer.from([dept, 1, 0, 0, 0]); // 20%
		case 2:
			return Buffer.from([dept, 2, 0, 0, 0]); // 10%
		case 5:
			return Buffer.from([dept, 3, 0, 0, 0]); // 0%
		case 6:
			return Buffer.from([dept, 4, 0, 0, 0]); // Без НДС (ст. 149 НК РФ)
		case 3:
			return Buffer.from([dept, 5, 0, 0, 0]); // 20/120
		case 4:
			return Buffer.from([dept, 6, 0, 0, 0]); // 10/110
		case 7:
			return Buffer.from([dept, 7, 0, 0, 0]); // USN 5%
		case 8:
			return Buffer.from([dept, 8, 0, 0, 0]); // USN 7%
		case 9:
			return Buffer.from([dept, 9, 0, 0, 0]); // USN 5/105
		case 10:
			return Buffer.from([dept, 10, 0, 0, 0]); // USN 7/107
		case 11:
			return Buffer.from([dept, 11, 0, 0, 0]); // 22% (2026)
		case 12:
			return Buffer.from([dept, 12, 0, 0, 0]); // 22/122 (2026)
		default:
			throw new RangeError(
				`Неизвестная ставка НДС (тег 1199) для ШТРИХ-М (Таблица 6): ${String(tag1199VatRate)}`,
			);
	}
}

function encodeUIntLE40(value: number): Buffer {
	const buf = Buffer.alloc(5);
	const bounded = Math.max(0, Math.round(value));
	buf.writeUIntLE(Math.min(bounded, 0xffffffffff), 0, 5);
	return buf;
}

function mapTag1054ToOperationType(
	tag1054: number,
): "income" | "income_return" | "expense" | "expense_return" {
	switch (tag1054) {
		case 2:
			return "income_return";
		case 3:
			return "expense";
		case 4:
			return "expense_return";
		case 1:
		default:
			return "income";
	}
}

function deriveDeterministicKkmRequestId(receipt: Ffd12ReceiptPayload): string {
	const digest = createHash("sha256")
		.update(
			JSON.stringify({
				op: receipt.tag1054_operationType,
				sno: receipt.tag1055_taxationSystem,
				total: receipt.totalKopecks,
				payments: receipt.payments,
				contact: receipt.tag1008_customerContact,
				items: receipt.items.map((it) => ({
					name: it.tag1030_subjectName,
					price: it.priceKopecks,
					qty: it.quantity,
					amount: it.amountKopecks,
					vat: it.tag1199_vatRate,
				})),
			}),
			"utf8",
		)
		.digest("hex");
	return `kkm-${digest.slice(0, 32)}`;
}

async function printViaShtrikhMTcp(
	receipt: Ffd12ReceiptPayload,
	cfg: KktLanConfig,
	fallbackFn: string | undefined,
	now: Date,
): Promise<KktPrintResult> {
	// 1. Open receipt (0x8D): 0 = sell, 1 = buy (expense), 2 = sellReturn, 3 = buyReturn (expense_return)
	const docType =
		receipt.tag1054_operationType === 2
			? 2
			: receipt.tag1054_operationType === 3
				? 1
				: receipt.tag1054_operationType === 4
					? 3
					: 0;
	const openPacket = formatShtrikhMCommandPacket(0x8d, Buffer.from([docType]), 30);
	const openRes = await sendShtrikhCommand(
		cfg.host,
		cfg.port,
		openPacket,
		cfg.timeoutMs,
		cfg.signal,
	);
	if (!openRes.success) {
		return {
			success: false,
			status: "hardware_offline",
			fnSerial: fallbackFn,
			receiptIssuedAt: now.toISOString(),
			errorCode: openRes.errorCode ? `SHTRIKH_ERR_${openRes.errorCode}` : "SHTRIKH_OPEN_CHECK_ERR",
			errorMessage: openRes.errorMessage || "Ошибка открытия чека на ШТРИХ-М",
		};
	}

	// 2. Register line positions: FFD 1.2 `0xFF 0x4D` (with TLV) when enabled, else `0x80`/`0x81`/`0x82`/`0x83`
	const useFfd12 = cfg.useShtrikhFfd12Tlv === true;
	const lineCmd =
		docType === 2 ? 0x82 : docType === 1 ? 0x81 : docType === 3 ? 0x83 : 0x80;
	const ffd12OpByte =
		docType === 2 ? 2 : docType === 1 ? 3 : docType === 3 ? 4 : 1;
	for (const item of receipt.items) {
		const qtyBuf = encodeUIntLE40(Math.round(item.quantity * 1000));
		const priceBuf = encodeUIntLE40(item.priceKopecks);
		const nameBuf = encodeWindows1251(item.tag1030_subjectName.slice(0, 40));
		const paddedName = Buffer.alloc(40, 0x20);
		nameBuf.copy(paddedName, 0, 0, Math.min(40, nameBuf.length));
		const itemPayload = Buffer.concat([
			qtyBuf,
			priceBuf,
			encodeShtrikhTaxGroup(item.tag1199_vatRate),
			paddedName,
		]);
		const itemPacket = useFfd12
			? formatShtrikhExtendedPacket(
					0x4d,
					Buffer.concat([
						Buffer.from([ffd12OpByte, item.tag1214_paymentMethod, item.tag1212_paymentSubject]),
						itemPayload,
					]),
					30,
				)
			: formatShtrikhMCommandPacket(lineCmd, itemPayload, 30);
		const itemRes = await sendShtrikhCommand(
			cfg.host,
			cfg.port,
			itemPacket,
			cfg.timeoutMs,
			cfg.signal,
		);
		if (!itemRes.success) {
			// Void aborted receipt (0x88) to avoid leaving Shtrikh state machine locked
			try {
				await sendShtrikhCommand(
					cfg.host,
					cfg.port,
					formatShtrikhMCommandPacket(0x88, Buffer.alloc(0), 30),
					cfg.timeoutMs,
					cfg.signal,
				);
			} catch (voidErr) {
				logger.warn(
					{
						host: cfg.host,
						port: cfg.port,
						error: voidErr instanceof Error ? voidErr.message : String(voidErr),
					},
					"Shtrikh 0x88 void recovery failed after item error",
				);
			}
			return {
				success: false,
				status: "hardware_offline",
				fnSerial: fallbackFn,
				receiptIssuedAt: now.toISOString(),
				errorCode: itemRes.errorCode ? `SHTRIKH_ERR_${itemRes.errorCode}` : "SHTRIKH_POSITION_ERR",
				errorMessage: itemRes.errorMessage || "Ошибка регистрации позиции на ШТРИХ-М",
			};
		}
		if (useFfd12 && item.tag2000_markingPayload) {
			const tlv1163 = buildShtrikhTlvTag(1163, item.tag2000_markingPayload.tag1163_markingCode);
			const tlvPacket = formatShtrikhExtendedPacket(0x46, tlv1163, 30);
			await sendShtrikhCommand(cfg.host, cfg.port, tlvPacket, cfg.timeoutMs, cfg.signal);
		}
	}

	if (useFfd12 && receipt.tag1192_additionalAttribute) {
		const tlv1192 = buildShtrikhTlvTag(1192, receipt.tag1192_additionalAttribute);
		const tlv1192Packet = formatShtrikhExtendedPacket(0x46, tlv1192, 30);
		await sendShtrikhCommand(cfg.host, cfg.port, tlv1192Packet, cfg.timeoutMs, cfg.signal);
	}

	// 3. Close receipt (0x85 or FFD 1.2 0xFF 0x45) with cash + electronic + advance totals
	// [ЗАКРЫТАЯ СПЕКА — WebTruth]: хвост команды 0x85 ШТРИХ-М (скидка + налоги 1..4 + текст 40Б) не дописывается без официальной раскладки ШТРИХ-М PDF / fr_drv_ng.
	const closePayload = Buffer.concat([
		encodeUIntLE40(receipt.payments.cashKopecks),
		encodeUIntLE40(receipt.payments.electronicCardKopecks + receipt.payments.sbpKopecks),
		encodeUIntLE40(receipt.payments.prepaidKopecks),
		encodeUIntLE40(0),
	]);
	const closePacket = useFfd12
		? formatShtrikhExtendedPacket(0x45, closePayload, 30)
		: formatShtrikhMCommandPacket(0x85, closePayload, 30);
	const closeRes = await sendShtrikhCommand(
		cfg.host,
		cfg.port,
		closePacket,
		cfg.timeoutMs,
		cfg.signal,
	);

	if (!closeRes.success) {
		return {
			success: false,
			status: "hardware_offline",
			fnSerial: fallbackFn,
			receiptIssuedAt: now.toISOString(),
			errorCode: closeRes.errorCode ? `SHTRIKH_ERR_${closeRes.errorCode}` : "SHTRIKH_CLOSE_CHECK_ERR",
			errorMessage: closeRes.errorMessage || "Ошибка закрытия чека на ШТРИХ-М",
		};
	}

	// Extract FD/FPD from Shtrikh response frame if returned by firmware; never fabricate FD/FPD
	const dataBuf = closeRes.data;
	const fiscalDocNumber =
		dataBuf && dataBuf.length >= 10
			? String(dataBuf.readUInt32LE(5))
			: undefined;
	const fiscalSign =
		dataBuf && dataBuf.length >= 14
			? String(dataBuf.readUInt32LE(9))
			: undefined;
	const fnSerial = fallbackFn;

	if (!fiscalDocNumber || !fiscalSign || !fnSerial) {
		return {
			success: false,
			status: "hardware_offline",
			fnSerial,
			receiptIssuedAt: now.toISOString(),
			errorCode: "SHTRIKH_NO_FISCAL_PARAMS",
			errorMessage:
				"ШТРИХ-М не вернул фискальные параметры (ФД / ФПД) из ФН. Чек сохранён в очереди.",
		};
	}

	const opType = mapTag1054ToOperationType(receipt.tag1054_operationType);
	return {
		success: true,
		status: "printed",
		fnSerial,
		fiscalDocumentNumber: fiscalDocNumber,
		fiscalSign,
		ofdVerificationUrl: FiscalReceiptFactory.buildOfdUrl({
			fn: fnSerial,
			fd: fiscalDocNumber,
			fpd: fiscalSign,
			amountKopecks: receipt.totalKopecks,
			operationType: opType,
		}),
		qrString: Fiscal54FzService.generate54FzQrString({
			issuedAt: now,
			totalRub: kopecksToRubles(receipt.totalKopecks),
			fnSerial,
			fiscalDocNumber,
			fiscalSign,
			operationType: receipt.tag1054_operationType,
			...(cfg.timeZone ? { timeZone: cfg.timeZone } : {}),
		}),
		receiptIssuedAt: now.toISOString(),
	};
}

export async function printKktFiscalReceipt(
	receipt: Ffd12ReceiptPayload,
	config?: Partial<KktLanConfig>,
): Promise<KktPrintResult> {
	const cfg = { ...getDefaultKktConfig(), ...config };
	const now = new Date();

	// Never fabricate fake "printed" receipts with zeroed FN/FD/FPD for 0-kopeck internal acts.
	// Callers (e.g. receiptFiscalizeHandlers.ts) must handle 0-total warranty acts before KKT dispatch.
	if (receipt.totalKopecks <= 0) {
		return {
			success: false,
			status: "hardware_offline",
			receiptIssuedAt: now.toISOString(),
			errorCode: "ZERO_TOTAL_NO_FISCAL_RECEIPT",
			errorMessage:
				"Нулевой чек не подлежит фискализации на ККТ — оформите внутренний гарантийный акт.",
		};
	}

	const status = await checkKktDeviceStatus(cfg);
	const fallbackFn = status.fnSerial || process.env.KKT_FN_SERIAL || undefined;

	if (!status.online || !status.paperOk) {
		return {
			success: false,
			status: "hardware_offline",
			fnSerial: fallbackFn,
			receiptIssuedAt: now.toISOString(),
			errorCode: !status.online ? "KKT_OFFLINE" : "OUT_OF_PAPER",
			errorMessage:
				status.error ||
				(!status.online ? "ККТ недоступна в локальной сети" : "Закончилась кассовая лента"),
		};
	}

	try {
		if (cfg.model === "atol_web_server" || cfg.model === "atol_json_tcp") {
			const syncOutcome = await dispatchAtolSyncTask(
				cfg,
				formatAtolJsonTask(receipt),
				"при печати чека",
				undefined,
				{
					externalRequestId: cfg.externalRequestId,
					checkExistingBeforePost: Boolean(cfg.externalRequestId),
					signal: cfg.signal,
				},
			);
			if (!syncOutcome.ok) {
				return {
					success: false,
					status: "hardware_offline",
					fnSerial: fallbackFn,
					receiptIssuedAt: now.toISOString(),
					errorCode: syncOutcome.errorCode,
					errorMessage: syncOutcome.errorMessage,
				};
			}

			const rawFiscalParams = syncOutcome.firstResult.fiscalParams;
			const fiscalParams = isPlainRecord(rawFiscalParams) ? rawFiscalParams : {};
			const fiscalDocNumber =
				fiscalParams.fiscalDocumentNumber !== undefined
					? String(fiscalParams.fiscalDocumentNumber)
					: undefined;
			const fiscalSign =
				fiscalParams.fiscalDocumentSign !== undefined
					? String(fiscalParams.fiscalDocumentSign)
					: undefined;
			const fnSerial =
				(typeof fiscalParams.fnNumber === "string" ? fiscalParams.fnNumber : undefined) ||
				fallbackFn;

			if (!fiscalDocNumber || !fiscalSign || !fnSerial) {
				return {
					success: false,
					status: "hardware_offline",
					fnSerial,
					receiptIssuedAt: now.toISOString(),
					errorCode: "KKT_NO_FISCAL_PARAMS",
					errorMessage:
						"ККТ не вернула фискальный номер или фискальный признак (ФД / ФПД) из ФН.",
				};
			}

			const ofdUrl = FiscalReceiptFactory.buildOfdUrl({
				fn: fnSerial,
				fd: fiscalDocNumber,
				fpd: fiscalSign,
				amountKopecks: receipt.totalKopecks,
				operationType: mapTag1054ToOperationType(receipt.tag1054_operationType),
			});
			const qrString = Fiscal54FzService.generate54FzQrString({
				issuedAt: now,
				totalRub: kopecksToRubles(receipt.totalKopecks),
				fnSerial,
				fiscalDocNumber,
				fiscalSign,
				operationType: receipt.tag1054_operationType,
				...(cfg.timeZone ? { timeZone: cfg.timeZone } : {}),
			});

			return {
				success: true,
				status: "printed",
				fnSerial,
				fiscalDocumentNumber: fiscalDocNumber,
				fiscalSign,
				ofdVerificationUrl: ofdUrl,
				qrString,
				receiptIssuedAt: now.toISOString(),
			};
		}

		if (cfg.model === "shtrikh_m_tcp") {
			return await printViaShtrikhMTcp(receipt, cfg, fallbackFn, now);
		}

		if (cfg.model === "kkm_server") {
			return await dispatchCloudOrMiddlewareReceipt(receipt, {
				provider: "kkm_server",
				baseUrl: `http://${cfg.host}:${cfg.port}`,
				...(cfg.companyInn?.trim() ? { companyInn: cfg.companyInn.trim() } : {}),
				externalRequestId:
					cfg.externalRequestId?.trim() || deriveDeterministicKkmRequestId(receipt),
				timeoutMs: cfg.timeoutMs,
				...(cfg.timeZone ? { clinicTimeZone: cfg.timeZone } : {}),
				...(cfg.signal ? { signal: cfg.signal } : {}),
			});
		}

		if (cfg.model === "emulator") {
			const fnSerial = fallbackFn?.trim() || "";
			const fiscalDocNumber = "1001";
			const fiscalSign = "1234567890";
			return {
				success: true,
				status: "printed",
				fnSerial,
				fiscalDocumentNumber: fiscalDocNumber,
				fiscalSign,
				ofdVerificationUrl: fnSerial
					? FiscalReceiptFactory.buildOfdUrl({
							fn: fnSerial,
							fd: fiscalDocNumber,
							fpd: fiscalSign,
							amountKopecks: receipt.totalKopecks,
							operationType: mapTag1054ToOperationType(receipt.tag1054_operationType),
						})
					: "",
				...(fnSerial
					? {
							qrString: Fiscal54FzService.generate54FzQrString({
								issuedAt: now,
								totalRub: kopecksToRubles(receipt.totalKopecks),
								fnSerial,
								fiscalDocNumber,
								fiscalSign,
								operationType: receipt.tag1054_operationType,
								...(cfg.timeZone ? { timeZone: cfg.timeZone } : {}),
							}),
						}
					: {}),
				receiptIssuedAt: now.toISOString(),
			};
		}

		return {
			success: false,
			status: "hardware_offline",
			fnSerial: fallbackFn,
			receiptIssuedAt: now.toISOString(),
			errorCode: "UNSUPPORTED_KKT_MODEL",
			errorMessage: `Модель ККТ '${cfg.model}' не поддерживает синхронную печать без драйвера.`,
		};
	} catch (err: unknown) {
		const errMsg = err instanceof Error ? err.message : String(err);
		return {
			success: false,
			status: "hardware_offline",
			fnSerial: fallbackFn,
			receiptIssuedAt: now.toISOString(),
			errorCode: "KKT_COMMUNICATION_ERROR",
			errorMessage: `Сбой взаимодействия с ККТ: ${errMsg}`,
		};
	}
}
