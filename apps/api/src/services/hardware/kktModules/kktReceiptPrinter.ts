/**
 * kktModules/kktReceiptPrinter.ts — Direct LAN Fiscal Receipt Printing (ATOL / Shtrikh-M / Emulator).
 */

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

function encodeShtrikhTaxGroup(tag1199VatRate: number): Buffer {
	switch (tag1199VatRate) {
		case 1:
		case 3:
			return Buffer.from([1, 0, 0, 0, 0]); // 20% / 20/120
		case 2:
		case 4:
			return Buffer.from([2, 0, 0, 0, 0]); // 10% / 10/110
		case 5:
			return Buffer.from([3, 0, 0, 0, 0]); // 0%
		case 7:
		case 9:
			return Buffer.from([5, 0, 0, 0, 0]); // USN 5% / 5/105
		case 8:
		case 10:
			return Buffer.from([6, 0, 0, 0, 0]); // USN 7% / 7/107
		case 11:
		case 12:
			return Buffer.from([7, 0, 0, 0, 0]); // 22% / 22/122
		case 6:
		default:
			return Buffer.from([4, 0, 0, 0, 0]); // Без НДС (ст. 149 НК РФ)
	}
}

function encodeUIntLE40(value: number): Buffer {
	const buf = Buffer.alloc(5);
	const bounded = Math.max(0, Math.round(value));
	buf.writeUIntLE(Math.min(bounded, 0xffffffffff), 0, 5);
	return buf;
}

async function printViaShtrikhMTcp(
	receipt: Ffd12ReceiptPayload,
	cfg: KktLanConfig,
	fallbackFn: string | undefined,
	now: Date,
): Promise<KktPrintResult> {
	// 1. Open receipt (0x8D): 0 = sell, 2 = sellReturn
	const docType = receipt.tag1054_operationType === 2 ? 2 : 0;
	const openPacket = formatShtrikhMCommandPacket(0x8d, Buffer.from([docType]), 30);
	const openRes = await sendShtrikhCommand(cfg.host, cfg.port, openPacket, cfg.timeoutMs);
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

	// 2. Register line positions: FFD 1.2 `0xFF 0x4D` (with TLV) when enabled, else `0x80`/`0x82`
	const useFfd12 = cfg.useShtrikhFfd12Tlv === true;
	const lineCmd = docType === 2 ? 0x82 : 0x80;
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
						Buffer.from([docType === 2 ? 2 : 1, item.tag1214_paymentMethod, item.tag1212_paymentSubject]),
						itemPayload,
					]),
					30,
				)
			: formatShtrikhMCommandPacket(lineCmd, itemPayload, 30);
		const itemRes = await sendShtrikhCommand(cfg.host, cfg.port, itemPacket, cfg.timeoutMs);
		if (!itemRes.success) {
			// Void aborted receipt (0x88) to avoid leaving Shtrikh state machine locked
			try {
				await sendShtrikhCommand(
					cfg.host,
					cfg.port,
					formatShtrikhMCommandPacket(0x88, Buffer.alloc(0), 30),
					cfg.timeoutMs,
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
			await sendShtrikhCommand(cfg.host, cfg.port, tlvPacket, cfg.timeoutMs);
		}
	}

	if (useFfd12 && receipt.tag1192_additionalAttribute) {
		const tlv1192 = buildShtrikhTlvTag(1192, receipt.tag1192_additionalAttribute);
		const tlv1192Packet = formatShtrikhExtendedPacket(0x46, tlv1192, 30);
		await sendShtrikhCommand(cfg.host, cfg.port, tlv1192Packet, cfg.timeoutMs);
	}

	// 3. Close receipt (0x85 or FFD 1.2 0xFF 0x45) with cash + electronic + advance totals
	const closePayload = Buffer.concat([
		encodeUIntLE40(receipt.payments.cashKopecks),
		encodeUIntLE40(receipt.payments.electronicCardKopecks + receipt.payments.sbpKopecks),
		encodeUIntLE40(receipt.payments.prepaidKopecks),
		encodeUIntLE40(0),
	]);
	const closePacket = useFfd12
		? formatShtrikhExtendedPacket(0x45, closePayload, 30)
		: formatShtrikhMCommandPacket(0x85, closePayload, 30);
	const closeRes = await sendShtrikhCommand(cfg.host, cfg.port, closePacket, cfg.timeoutMs);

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

	const opType = receipt.tag1054_operationType === 2 ? "income_return" : "income";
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

	// 100% warranty / 0 kopeck bypass (Mandate 8e)
	if (receipt.totalKopecks <= 0) {
		return {
			success: true,
			status: "printed",
			fnSerial: "0000000000000000",
			fiscalDocumentNumber: "0",
			fiscalSign: "0000000000",
			ofdVerificationUrl: "",
			receiptIssuedAt: now.toISOString(),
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
				operationType: receipt.tag1054_operationType === 2 ? "income_return" : "income",
			});
			const qrString = Fiscal54FzService.generate54FzQrString({
				issuedAt: now,
				totalRub: kopecksToRubles(receipt.totalKopecks),
				fnSerial,
				fiscalDocNumber,
				fiscalSign,
				operationType: receipt.tag1054_operationType,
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
				externalRequestId: cfg.externalRequestId || `kkm-${Date.now()}`,
				timeoutMs: cfg.timeoutMs,
			});
		}

		if (cfg.model === "emulator") {
			const fnSerial = fallbackFn || "9960440302145896";
			const fiscalDocNumber = "1001";
			const fiscalSign = "1234567890";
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
					operationType: receipt.tag1054_operationType === 2 ? "income_return" : "income",
				}),
				qrString: Fiscal54FzService.generate54FzQrString({
					issuedAt: now,
					totalRub: kopecksToRubles(receipt.totalKopecks),
					fnSerial,
					fiscalDocNumber,
					fiscalSign,
					operationType: receipt.tag1054_operationType,
				}),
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
