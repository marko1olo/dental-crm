/**
 * DENTE CRM — Local LAN KKT Direct Connect Printer Service (54-ФЗ).
 *
 * Implements direct TCP/IP socket printing on АТОЛ and Штрих-М fiscal registers
 * in clinic subnets (192.168.x.x:5555 / 12345 / 16732) without cloud round-trip latency:
 * - Direct local socket dispatch via Electron native bridge or local clinic agent
 * - Zero cloud delays on cash desk checkout
 * - Real-time hardware health check (online, paper, cover, FN status)
 * - Automatic offline fallback to `fiscal_receipt_queue` when connection drops or paper ends
 * - 54-FZ (FFD 1.2) compliant formatting with kopeck-exact arithmetic and Chestny ZNAK
 */

import { z } from "zod";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler.js";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../lib/denteRequestHeaders";
import {
	checkDesktopKktStatusTcp,
	isDesktopApp,
	printDesktopFiscalReceiptTcp,
	type DesktopFiscalReceiptPayload,
} from "../../native/desktopBridge.js";
import {
	computeFpd54Fz,
	fiscalRefundPayloadSchema,
	format54FzFtsQrString,
	generateUuidV7,
	kopecksToRubles,
	rublesToKopecks,
} from "@dental/shared";
import { logger } from "../../utils/logger.js";
import type {
	CircuitBreakerState,
	CircuitBreakerTelemetry,
	FiscalReceiptPrintPayload,
	FiscalReceiptPrintResult,
	KktDeviceHealthStatus,
	KktLanPrinterConfig,
} from "./hardwareTypes.js";

export const DEFAULT_FISCAL_LEDGER_RECONCILIATION_WARNING =
	"Чек возврата уже напечатан на кассе, но обновление учёта требует сверки. Не печатайте чек повторно — проверьте остаток кассы и статус оплаты.";

export class KktLanPrinterService {
	public static readonly FAILURE_THRESHOLD = 5;
	public static readonly RESET_TIMEOUT_MS = 15000;

	private static consecutiveFailures = 0;
	private static lastFailureTime: number | null = null;
	private static circuitState: CircuitBreakerState = "CLOSED";

	private static defaultConfig: KktLanPrinterConfig = {
		host: "192.168.1.150",
		port: 16732,
		protocol: "atol",
		timeoutMs: 3000,
		cashierFullName: "",
	};

	/**
	 * Returns current circuit breaker telemetry.
	 */
	public static getCircuitBreakerTelemetry(): CircuitBreakerTelemetry {
		const nextAllowed = this.circuitState === "OPEN" && this.lastFailureTime
			? this.lastFailureTime + this.RESET_TIMEOUT_MS
			: null;

		return {
			state: this.circuitState,
			consecutiveFailures: this.consecutiveFailures,
			lastFailureTime: this.lastFailureTime,
			nextAllowedAttemptTime: nextAllowed,
		};
	}

	/**
	 * Resets circuit breaker to closed state (useful for tests and manual recovery).
	 */
	public static resetCircuitBreaker(): void {
		this.consecutiveFailures = 0;
		this.lastFailureTime = null;
		this.circuitState = "CLOSED";
	}

	/**
	 * Checks if circuit breaker permits an outbound TCP/HTTP attempt.
	 */
	private static checkCircuitPermitted(): boolean {
		if (this.circuitState === "CLOSED") return true;
		if (this.circuitState === "HALF_OPEN") return true;

		// OPEN state: check if reset timeout elapsed
		if (this.lastFailureTime && Date.now() - this.lastFailureTime > this.RESET_TIMEOUT_MS) {
			this.circuitState = "HALF_OPEN";
			return true;
		}

		return false;
	}

	private static recordSuccess(): void {
		this.consecutiveFailures = 0;
		this.circuitState = "CLOSED";
	}

	private static recordFailure(): void {
		this.consecutiveFailures++;
		this.lastFailureTime = Date.now();
		if (this.consecutiveFailures >= this.FAILURE_THRESHOLD) {
			this.circuitState = "OPEN";
		}
	}

	/**
	 * Sets the default local clinic KKT network configuration.
	 */
	public static setConfig(config: Partial<KktLanPrinterConfig>): void {
		this.defaultConfig = { ...this.defaultConfig, ...config };
	}

	/**
	 * Retrieves current KKT network configuration.
	 */
	public static getConfig(): KktLanPrinterConfig {
		return { ...this.defaultConfig };
	}

	/**
	 * Checks device status (online, paperOk, coverClosed, FN status, latency) over local TCP.
	 */
	public static async checkDeviceHealth(
		overrideConfig?: Partial<KktLanPrinterConfig>,
	): Promise<KktDeviceHealthStatus> {
		const cfg = { ...this.defaultConfig, ...overrideConfig };
		const nowIso = new Date().toISOString();

		if (!this.checkCircuitPermitted()) {
			return {
				online: false,
				paperOk: false,
				coverClosed: false,
				fnPresent: false,
				fnFiscalized: false,
				latencyMs: 0,
				error: "Кассовый аппарат временно не отвечает. Повторите проверку через 15 секунд.",
				checkedAt: nowIso,
			};
		}

		if (isDesktopApp()) {
			try {
				const status = await checkDesktopKktStatusTcp({
					host: cfg.host,
					port: cfg.port,
					protocol: cfg.protocol,
					timeoutMs: cfg.timeoutMs,
				});

				if (status.online) {
					this.recordSuccess();
				} else {
					this.recordFailure();
				}

				return {
					online: status.online,
					paperOk: status.paperOk,
					coverClosed: status.coverClosed,
					fnPresent: status.fnPresent,
					fnFiscalized: status.fnFiscalized,
					latencyMs: status.latencyMs,
					...(status.modelName ? { modelName: status.modelName } : {}),
					fnSerial: status.fnSerial,
					kktSerialNumber: status.kktSerialNumber,
					error: status.error,
					checkedAt: nowIso,
				};
			} catch (err: unknown) {
				this.recordFailure();
				const msg = err instanceof Error ? err.message : "Ошибка опроса ККТ";
				return {
					online: false,
					paperOk: false,
					coverClosed: false,
					fnPresent: false,
					fnFiscalized: false,
					latencyMs: 0,
					error: msg,
					checkedAt: nowIso,
				};
			}
		}

		// Web Browser Fallback: call local API route /api/fiscal/devices/status
		try {
			const res = await fetch("/api/fiscal/devices/status", {
				headers: denteClinicalReadHeaders({ "Content-Type": "application/json" }),
			});
			if (res.ok) {
				const rawData: unknown = unwrapApiEnvelope(await res.json());
				const statusObj = isPlainRecord(rawData) && isPlainRecord(rawData.status) ? rawData.status : null;
				if (statusObj) {
					const online = Boolean(statusObj.online);
					if (online) {
						this.recordSuccess();
					} else {
						this.recordFailure();
					}
					return {
						online,
						paperOk: Boolean(statusObj.paperOk),
						coverClosed: Boolean(statusObj.coverClosed),
						fnPresent: Boolean(statusObj.fnPresent),
						fnFiscalized: Boolean(statusObj.fnFiscalized),
						latencyMs:
							typeof statusObj.latencyMs === "number" && Number.isFinite(statusObj.latencyMs)
								? statusObj.latencyMs
								: 0,
						...(typeof statusObj.modelName === "string" && statusObj.modelName.trim()
							? { modelName: statusObj.modelName.trim() }
							: {}),
						...(typeof statusObj.fnSerial === "string" ? { fnSerial: statusObj.fnSerial } : {}),
						...(typeof statusObj.kktSerialNumber === "string" ? { kktSerialNumber: statusObj.kktSerialNumber } : {}),
						error: typeof statusObj.error === "string" ? statusObj.error : undefined,
						checkedAt: nowIso,
					};
				}
			} else {
				logger.debug("[KktLanPrinterService] Device status check returned non-OK", { status: res.status });
			}
		} catch (statusErr) {
			logger.debug("[KktLanPrinterService] Fallback device status check failed:", statusErr);
		}

		this.recordFailure();
		return {
			online: false,
			paperOk: false,
			coverClosed: false,
			fnPresent: false,
			fnFiscalized: false,
			latencyMs: 0,
			error: `Кассовый аппарат недоступен в локальной сети (${cfg.host}:${cfg.port})`,
			checkedAt: nowIso,
		};
	}

	/**
	 * Formats 54-FZ QR code string for fiscal check verification by patient.
	 */
	public static generate54FzQrString(params: {
		issuedAt: Date | string;
		totalRub: number;
		fnSerial: string;
		fiscalDocNum: string | number;
		fiscalSign: string;
		operationType: string | number;
	}): string {
		const totalKopecks = rublesToKopecks(params.totalRub);
		let operCode = 1;
		if (typeof params.operationType === "number") {
			operCode = params.operationType;
		} else if (params.operationType === "income_return" || params.operationType === "sellReturn") {
			operCode = 2;
		} else if (params.operationType === "expense" || params.operationType === "buy") {
			operCode = 3;
		} else if (params.operationType === "expense_return" || params.operationType === "buyReturn") {
			operCode = 4;
		} else {
			operCode = 1;
		}

		return format54FzFtsQrString({
			issuedAt: params.issuedAt,
			totalKopecks,
			fnSerial: params.fnSerial,
			fiscalDocumentNumber: params.fiscalDocNum,
			fiscalSign: params.fiscalSign,
			operationType: operCode,
		});
	}

	/**
	 * @deprecated Local SHA-256 simulation only (NOT a physical FN-M cryptographic signature).
	 * Must never be used to fabricate ФПД/ФН/ФД or QR codes on live receipts.
	 */
	public static computeFiscalSign(
		fnSerial: string,
		receiptDocNumber: string | number,
		date: Date | string,
		amountRub: number,
		operationType: string | number = "income",
	): string {
		const amountKopecks = rublesToKopecks(amountRub);
		return computeFpd54Fz({
			fnSerial,
			fiscalDocumentNumber: receiptDocNumber,
			issuedAt: date,
			totalKopecks: amountKopecks,
			operationType,
		});
	}

	/**
	 * Prints fiscal receipt directly via local TCP/IP socket to АТОЛ / Штрих-М.
	 * If connection drops or paper runs out, returns status "hardware_offline" for automatic buffering.
	 */
	public static async printReceipt(
		payload: FiscalReceiptPrintPayload,
		overrideConfig?: Partial<KktLanPrinterConfig>,
	): Promise<FiscalReceiptPrintResult> {
		const cfg = { ...this.defaultConfig, ...overrideConfig };
		const now = new Date();

		if (!Number.isFinite(payload.totalRub) || payload.totalRub < 0) {
			return {
				success: false,
				status: "hardware_offline",
				fiscalSign: undefined,
				fiscalDocNum: undefined,
				fnSerial: undefined,
				qrString: undefined,
				ofdVerificationUrl: undefined,
				error: "Сумма чека должна быть неотрицательным числом.",
			};
		}

		// Mandate 8e: Гарантийный прием и 100% скидки (0.00 ₽) — фискальный чек в ККТ не направляется
		if (payload.totalRub === 0) {
			return {
				success: true,
				status: "printed",
				fiscalSign: undefined,
				fiscalDocNum: undefined,
				fnSerial: undefined,
				printedAt: now.toISOString(),
				qrString: "",
				ofdVerificationUrl: "",
			};
		}

		if (!this.checkCircuitPermitted()) {
			return {
				success: false,
				status: "hardware_offline",
				fiscalSign: undefined,
				fiscalDocNum: undefined,
				fnSerial: undefined,
				qrString: undefined,
				ofdVerificationUrl: undefined,
				error: "Кассовый аппарат временно не отвечает. Данные оплаты сохранены — повторите печать через 15 секунд.",
			};
		}

		// 1. Direct Desktop Socket execution
		if (isDesktopApp()) {
			const desktopPayload: DesktopFiscalReceiptPayload = {
				cashierName: payload.cashierFullName || cfg.cashierFullName,
				items: payload.items.map((item) => ({
					name: item.name,
					priceRub: item.priceRub,
					quantity: item.quantity,
					vatPercent: item.vatRate === "vat_20" ? 20 : item.vatRate === "vat_10" ? 10 : 0,
				})),
				totalRub: payload.totalRub,
				paymentType: payload.cashRub && payload.cashRub > 0 ? "cash" : "card",
				patientEmailOrPhone: payload.customerContact,
			};

			const desktopResult = await printDesktopFiscalReceiptTcp({
				host: cfg.host,
				port: cfg.port,
				protocol: cfg.protocol,
				payload: desktopPayload,
			});

			if (desktopResult.success) {
				this.recordSuccess();
				const resultFn = desktopResult.fnSerial;
				const resultFiscalSign = desktopResult.fiscalSign;
				const resultFiscalDocNum = desktopResult.fiscalDocNum ? String(desktopResult.fiscalDocNum) : undefined;
				const qrString = resultFn && resultFiscalSign && resultFiscalDocNum ? this.generate54FzQrString({
					issuedAt: desktopResult.printedAt || now,
					totalRub: payload.totalRub,
					fnSerial: resultFn,
					fiscalDocNum: resultFiscalDocNum,
					fiscalSign: resultFiscalSign,
					operationType: payload.operationType,
				}) : undefined;
				const ofdUrl = resultFn && resultFiscalSign && resultFiscalDocNum ? `https://ofd.ru/check?fn=${resultFn}&fd=${resultFiscalDocNum}&fpd=${resultFiscalSign}&s=${payload.totalRub.toFixed(2)}&n=${payload.operationType === "income_return" ? "2" : "1"}` : undefined;

				return {
					success: true,
					status: "printed",
					fiscalSign: resultFiscalSign,
					fiscalDocNum: resultFiscalDocNum,
					...(typeof desktopResult.shiftNum === "number" && Number.isFinite(desktopResult.shiftNum)
						? { shiftNum: desktopResult.shiftNum }
						: {}),
					kktSerialNumber: desktopResult.kktSerialNumber,
					fnSerial: resultFn,
					printedAt: desktopResult.printedAt || now.toISOString(),
					qrString,
					ofdVerificationUrl: ofdUrl,
				};
			}

			// Hardware offline or out of paper: 54-FZ strictly forbids fabricating fiscal signs offline
			this.recordFailure();
			return {
				success: false,
				status: "hardware_offline",
				fiscalSign: undefined,
				fiscalDocNum: undefined,
				fnSerial: undefined,
				qrString: undefined,
				ofdVerificationUrl: undefined,
				error: desktopResult.error || "Кассовый аппарат недоступен в локальной сети",
			};
		}

		// 2. Web Mode: call API endpoint `/api/fiscal/receipts`
		const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
		const idempotencyKey =
			payload.clientMutationId && uuidPattern.test(payload.clientMutationId)
				? payload.clientMutationId
				: generateUuidV7();
		try {
			const res = await fetch("/api/fiscal/receipts", {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": idempotencyKey,
				}),
				body: JSON.stringify({
					clientMutationId: idempotencyKey,
					patientId: payload.patientId,
					visitId: payload.visitId,
					operationType: payload.operationType,
					customerContact: payload.customerContact,
					cashierFullName: payload.cashierFullName || cfg.cashierFullName,
					cashierInn: payload.cashierInn || cfg.cashierInn,
					items: payload.items.map((item) => ({
						name: item.name,
						priceKopecks: rublesToKopecks(item.priceRub),
						quantity: item.quantity,
						amountKopecks: rublesToKopecks(item.amountRub),
						subject: item.paymentSubject || "service",
						method: item.paymentMethod || "full_payment",
						vatRate: item.vatRate || "vat_none",
						measure: "piece",
						medicalServiceCode804n: item.medicalServiceCode804n,
						markingCode: item.markingCode,
					})),
					cashKopecks: rublesToKopecks(payload.cashRub || 0),
					electronicCardKopecks: rublesToKopecks(payload.electronicRub || 0),
					sbpKopecks: rublesToKopecks(payload.sbpRub || 0),
					prepaidKopecks: rublesToKopecks(payload.prepaidRub || 0),
					creditKopecks: 0,
					totalKopecks: rublesToKopecks(payload.totalRub),
					...(payload.taxationSystem ? { taxationSystem: payload.taxationSystem } : {}),
					taxDeductionSummaryCode: payload.taxDeductionCategory || "code_1_standard",
					isCorrection: false,
				}),
			});

			if (res.ok) {
				const rawData: unknown = unwrapApiEnvelope(await res.json());
				if (!isPlainRecord(rawData)) {
					this.recordFailure();
					logger.warn("[KktLanPrinterService] Invalid fiscal receipt response payload");
					return {
						success: false,
						status: "hardware_offline",
						error: "Некорректный формат ответа сервера печати чека.",
					};
				}
				const statusStr = typeof rawData.status === "string" ? rawData.status.trim() : "";
				const isOffline =
					!statusStr ||
					statusStr === "hardware_offline" ||
					statusStr === "queued_offline" ||
					statusStr === "error" ||
					statusStr === "failed";
				if (isOffline) {
					this.recordFailure();
				} else {
					this.recordSuccess();
				}
				const fiscalDocNumRaw = rawData.fiscalDocumentNumber;
				const fiscalDocNum =
					typeof fiscalDocNumRaw === "string" || typeof fiscalDocNumRaw === "number"
						? String(fiscalDocNumRaw)
						: undefined;
				const hardwareWarning =
					typeof rawData.hardwareWarning === "string" && rawData.hardwareWarning
						? rawData.hardwareWarning
						: undefined;
				const needsLedgerReconciliation = rawData.needsLedgerReconciliation === true;
				const fiscalWarning =
					typeof rawData.fiscalWarning === "string" && rawData.fiscalWarning.trim()
						? rawData.fiscalWarning.trim()
						: needsLedgerReconciliation
							? DEFAULT_FISCAL_LEDGER_RECONCILIATION_WARNING
							: undefined;
				const resultStatus: FiscalReceiptPrintResult["status"] = isOffline ? "hardware_offline" : "printed";
				return {
					success: !isOffline,
					status: resultStatus,
					queueId: typeof rawData.queueId === "string" ? rawData.queueId : undefined,
					fiscalSign: isOffline ? undefined : typeof rawData.fiscalSign === "string" ? rawData.fiscalSign : undefined,
					fiscalDocNum: isOffline ? undefined : fiscalDocNum,
					fnSerial: isOffline ? undefined : typeof rawData.fnSerial === "string" ? rawData.fnSerial : undefined,
					printedAt: typeof rawData.receiptIssuedAt === "string" && rawData.receiptIssuedAt ? rawData.receiptIssuedAt : now.toISOString(),
					qrString: isOffline ? undefined : typeof rawData.qrString === "string" ? rawData.qrString : undefined,
					ofdVerificationUrl: isOffline ? undefined : typeof rawData.ofdVerificationUrl === "string" ? rawData.ofdVerificationUrl : undefined,
					...(needsLedgerReconciliation ? { needsLedgerReconciliation: true } : {}),
					...(fiscalWarning ? { fiscalWarning } : {}),
					error: isOffline
						? hardwareWarning || "Кассовый аппарат временно не отвечает. Не удалось подтвердить печать чека."
						: undefined,
				};
			}
			logger.warn("[KktLanPrinterService] Fiscal receipt request returned non-OK", { status: res.status });
		} catch (err: unknown) {
			this.recordFailure();
			const errorMsg = err instanceof Error ? err.message : "Сетевой сбой отправки чека";
			return {
				success: false,
				status: "hardware_offline",
				fiscalSign: undefined,
				fiscalDocNum: undefined,
				fnSerial: undefined,
				qrString: undefined,
				ofdVerificationUrl: undefined,
				error: errorMsg,
			};
		}

		this.recordFailure();
		return {
			success: false,
			status: "hardware_offline",
			fiscalSign: undefined,
			fiscalDocNum: undefined,
			fnSerial: undefined,
			qrString: undefined,
			ofdVerificationUrl: undefined,
			error: "Кассовый аппарат недоступен. Не удалось отправить чек.",
		};
	}

	/**
	 * Issues and prints a 54-FZ FFD 1.2 income-return (refund) receipt via Desktop LAN TCP or `POST /api/fiscal/refund`.
	 */
	public static async printRefundReceipt(
		payload: z.input<typeof fiscalRefundPayloadSchema>,
		overrideConfig?: Partial<KktLanPrinterConfig>,
	): Promise<FiscalReceiptPrintResult> {
		const cfg = { ...this.defaultConfig, ...overrideConfig };
		const now = new Date();
		const totalRub = Number.isFinite(payload.totalRefundKopecks) ? kopecksToRubles(payload.totalRefundKopecks) : Number.NaN;

		if (!Number.isFinite(payload.totalRefundKopecks) || payload.totalRefundKopecks < 0) {
			return {
				success: false,
				status: "hardware_offline",
				error: "Сумма возврата должна быть неотрицательным числом.",
			};
		}

		if (payload.totalRefundKopecks === 0) {
			return {
				success: true,
				status: "printed",
				printedAt: now.toISOString(),
				qrString: "",
				ofdVerificationUrl: "",
			};
		}

		if (!this.checkCircuitPermitted()) {
			return {
				success: false,
				status: "hardware_offline",
				error: "Кассовый аппарат временно не отвечает. Данные возврата сохранены — повторите печать через 15 секунд.",
			};
		}

		if (isDesktopApp()) {
			const desktopPayload: DesktopFiscalReceiptPayload = {
				cashierName: payload.cashierFullName || cfg.cashierFullName,
				items: payload.items.map((item) => ({
					name: item.name,
					priceRub: kopecksToRubles(item.priceKopecks),
					quantity: item.quantity ?? 1,
					vatPercent: item.vatRate === "vat_20" ? 20 : item.vatRate === "vat_10" ? 10 : 0,
				})),
				totalRub,
				paymentType: (payload.refundCashKopecks ?? 0) > 0 ? "cash" : "card",
			};

			const desktopResult = await printDesktopFiscalReceiptTcp({
				host: cfg.host,
				port: cfg.port,
				protocol: cfg.protocol,
				payload: desktopPayload,
			});

			if (desktopResult.success) {
				this.recordSuccess();
				const resultFn = desktopResult.fnSerial;
				const resultFiscalSign = desktopResult.fiscalSign;
				const resultFiscalDocNum = desktopResult.fiscalDocNum ? String(desktopResult.fiscalDocNum) : undefined;
				const qrString = resultFn && resultFiscalSign && resultFiscalDocNum
					? this.generate54FzQrString({
							issuedAt: desktopResult.printedAt || now,
							totalRub,
							fnSerial: resultFn,
							fiscalDocNum: resultFiscalDocNum,
							fiscalSign: resultFiscalSign,
							operationType: "income_return",
						})
					: undefined;
				const ofdUrl = resultFn && resultFiscalSign && resultFiscalDocNum
					? `https://ofd.ru/check?fn=${resultFn}&fd=${resultFiscalDocNum}&fpd=${resultFiscalSign}&s=${totalRub.toFixed(2)}&n=2`
					: undefined;

				return {
					success: true,
					status: "printed",
					fiscalSign: resultFiscalSign,
					fiscalDocNum: resultFiscalDocNum,
					...(typeof desktopResult.shiftNum === "number" && Number.isFinite(desktopResult.shiftNum)
						? { shiftNum: desktopResult.shiftNum }
						: {}),
					kktSerialNumber: desktopResult.kktSerialNumber,
					fnSerial: resultFn,
					printedAt: desktopResult.printedAt || now.toISOString(),
					qrString,
					ofdVerificationUrl: ofdUrl,
				};
			}

			this.recordFailure();
			return {
				success: false,
				status: "hardware_offline",
				error: desktopResult.error || "Кассовый аппарат недоступен в локальной сети",
			};
		}

		const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
		const idempotencyKey =
			payload.clientMutationId && uuidPattern.test(payload.clientMutationId)
				? payload.clientMutationId
				: generateUuidV7();

		const fiscalRefundResponseSchema = z
			.object({
				success: z.boolean().optional(),
				status: z.string().optional(),
				refundQueueId: z.string().optional(),
				fnSerial: z.string().optional(),
				fiscalDocumentNumber: z.union([z.string(), z.number()]).optional(),
				fiscalSign: z.string().optional(),
				ofdVerificationUrl: z.string().optional(),
				needsLedgerReconciliation: z.boolean().optional(),
				fiscalWarning: z.string().optional(),
				message: z.string().optional(),
			})
			.passthrough();

		try {
			const res = await fetch("/api/fiscal/refund", {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": idempotencyKey,
				}),
				body: JSON.stringify({
					...payload,
					clientMutationId: idempotencyKey,
					cashierFullName: payload.cashierFullName || cfg.cashierFullName,
				}),
			});

			let rawJson: unknown = null;
			try {
				rawJson = await res.json();
			} catch (parseErr: unknown) {
				logger.warn("[KktLanPrinterService] Failed to parse fiscal refund receipt JSON:", parseErr);
			}

			const parsed = fiscalRefundResponseSchema.safeParse(unwrapApiEnvelope(rawJson));
			if (res.ok && parsed.success) {
				const data = parsed.data;
				const isOffline =
					data.success === false ||
					data.status === "hardware_offline" ||
					data.status === "queued_offline" ||
					data.status === "error" ||
					data.status === "failed";
				if (isOffline) {
					this.recordFailure();
				} else {
					this.recordSuccess();
				}
				const needsLedgerReconciliation = data.needsLedgerReconciliation === true;
				const fiscalWarning =
					typeof data.fiscalWarning === "string" && data.fiscalWarning.trim()
						? data.fiscalWarning.trim()
						: needsLedgerReconciliation
							? DEFAULT_FISCAL_LEDGER_RECONCILIATION_WARNING
							: undefined;
				return {
					success: !isOffline,
					status: isOffline ? "hardware_offline" : "printed",
					queueId: data.refundQueueId,
					fiscalSign: isOffline ? undefined : data.fiscalSign,
					fiscalDocNum: isOffline
						? undefined
						: data.fiscalDocumentNumber !== undefined
							? String(data.fiscalDocumentNumber)
							: undefined,
					fnSerial: isOffline ? undefined : data.fnSerial,
					printedAt: now.toISOString(),
					ofdVerificationUrl: isOffline ? undefined : data.ofdVerificationUrl,
					...(needsLedgerReconciliation ? { needsLedgerReconciliation: true } : {}),
					...(fiscalWarning ? { fiscalWarning } : {}),
					error: isOffline
						? data.message || "Кассовый аппарат временно не отвечает. Не удалось отправить чек возврата."
						: undefined,
				};
			}

			this.recordFailure();
			return {
				success: false,
				status: "hardware_offline",
				error:
					(parsed.success ? parsed.data.message : undefined) ||
					`Ошибка фискализации возврата (HTTP ${res.status})`,
			};
		} catch (err: unknown) {
			this.recordFailure();
			const errorMsg = err instanceof Error ? err.message : "Сетевой сбой отправки чека возврата";
			logger.warn("[KktLanPrinterService] Network error sending fiscal refund receipt:", errorMsg);
			return {
				success: false,
				status: "hardware_offline",
				error: errorMsg,
			};
		}
	}
}
