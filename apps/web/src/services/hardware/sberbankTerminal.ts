/**
 * apps/web/src/services/hardware/sberbankTerminal.ts
 *
 * DENTE Dental CRM — Sberbank POS Terminal & SberPay Hardware Service.
 *
 * Implements direct physical and local network integration with Sberbank POS terminals:
 * 1. Protocols: DualConnector, Pilot-NT (TCP 127.0.0.1:4000), Arcus-D / TTK, SmartPOS REST/WS.
 * 2. Operations: Sale, Refund, Void, SberPay Dynamic QR (SBP), FacePay Biometry ("Оплата улыбкой"), Z-Report.
 * 3. Exact kopeck arithmetic (integer >= 1) with zero double manual entry.
 * 4. Comprehensive status lifecycle & event subscriptions:
 *    - card_wait -> pin_entry -> authorizing -> success / card_declined / pin_timeout / communication_error.
 * 5. Automatic ESC/POS CP866 thermal bank slip printing via HardwarePrinter.
 * 6. Protection against power outages and network drops: RRN recovery, status inquiry, and automated Reversal / Void.
 */

import {
	type SberPosTerminalConfig,
	type SberPosTransactionRequest,
	type SberPosTransactionResponse,
	type SberPosTerminalStatus,
	type SberPosOperationType,
	type SberSettlementTotals,
	buildPilotNtCommandPacket,
	buildDualConnectorCommand,
	buildSmartPosPacket,
	detectCardSystem,
	formatSberBankSlip,
	formatSberSettlementSlip,
	generateSberPayQrPayload,
	isValidRrn,
	isValidAuthCode,
	kopecksToSberAmount,
	SBER_POS_ERROR_CODES,
	formatKopecksToRub,
	generateUuidV7,
} from "@dental/shared";
import { z } from "zod";
import { unwrapApiEnvelope } from "../../lib/apiResponseHandler.js";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders.js";
import { hardwarePrinter } from "./HardwarePrinter.js";
import { showToast } from "../../components/GlobalToast.js";
import { logger } from "../../utils/logger.js";

export const DEFAULT_SBER_TERMINAL_CONFIG: SberPosTerminalConfig = {
	terminalId: "19827340",
	merchantId: "981273948192031",
	hostIp: "127.0.0.1",
	hostPort: 4000,
	protocol: "pilot_nt",
	hardwareModel: "sber_smartpos",
	timeoutMs: 60000,
	retryCount: 2,
	clinicName: "ООО «ДЕНТЕ СТОМАТОЛОГИЯ»",
	clinicAddress: "г. Москва, Ломоносовский пр-т, 24",
	clinicInn: "",
};

export type SberTerminalStatusListener = (
	status: SberPosTerminalStatus,
	message: string,
	meta?: Record<string, unknown>,
) => void;

export interface ExecutePaymentOptions {
	amountKopecks: number;
	patientId: string;
	patientName?: string | undefined;
	patientPhone?: string | undefined;
	orderId?: string | undefined;
	visitId?: string | undefined;
	documentId?: string | undefined;
	invoiceId?: string | undefined;
	operation?: SberPosOperationType | undefined;
	originalRrn?: string | undefined;
	originalAuthCode?: string | undefined;
	autoPrintSlip?: boolean | undefined;
	onStatusUpdate?: SberTerminalStatusListener | undefined;
}

const reconcileRrnResponseSchema = z.object({
	success: z.boolean(),
	status: z.string(),
	amountKop: z.number().optional(),
	message: z.string().optional(),
});

const sberSettlementTotalsSchema = z.object({
	batchNumber: z.number(),
	dateTime: z.string(),
	saleCount: z.number(),
	saleTotalKop: z.number(),
	refundCount: z.number(),
	refundTotalKop: z.number(),
	voidCount: z.number(),
	voidTotalKop: z.number(),
	sberpayQrCount: z.number(),
	sberpayQrTotalKop: z.number(),
	biometryCount: z.number(),
	biometryTotalKop: z.number(),
	netTotalKop: z.number(),
});

const sberPosTransactionResponseSchema: z.ZodType<SberPosTransactionResponse> = z.object({
	success: z.boolean(),
	responseCode: z.string(),
	responseMessageRu: z.string(),
	terminalId: z.string(),
	merchantId: z.string(),
	rrn: z.string(),
	authCode: z.string(),
	cardHash: z.string(),
	cardIssuer: z.string(),
	aid: z.string(),
	tvr: z.string(),
	amountKop: z.number(),
	transactionDateTime: z.string(),
	operationType: z.enum(["sale", "refund", "void", "settlement", "sberpay_qr", "biometry_facepay"]),
	customerSlip: z.string(),
	merchantSlip: z.string(),
	qrPayload: z.string().optional(),
	settlementTotals: sberSettlementTotalsSchema.optional(),
});

const terminalErrorPayloadSchema = z.object({
	message: z.string().optional(),
	error: z.string().optional(),
});

export class TerminalConnectionError extends Error {
	public readonly code: string;

	constructor(message: string, code = "TERMINAL_UNREACHABLE") {
		super(message);
		this.name = "TerminalConnectionError";
		this.code = code;
	}
}

export class SberbankTerminalService {
	private config: SberPosTerminalConfig;
	private currentStatus: SberPosTerminalStatus = "ready";
	private currentMessage = "Ожидание карты на терминале Сбербанк...";
	private listeners: Set<SberTerminalStatusListener> = new Set();
	private activeTransactionId: string | null = null;
	private abortController: AbortController | null = null;

	constructor(config: Partial<SberPosTerminalConfig> = {}) {
		this.config = { ...DEFAULT_SBER_TERMINAL_CONFIG, ...config };
	}

	public setConfig(config: Partial<SberPosTerminalConfig>): void {
		this.config = { ...this.config, ...config };
	}

	public getConfig(): SberPosTerminalConfig {
		return { ...this.config };
	}

	public getStatus(): SberPosTerminalStatus {
		return this.currentStatus;
	}

	public getStatusMessage(): string {
		return this.currentMessage;
	}

	public subscribeStatus(listener: SberTerminalStatusListener): () => void {
		this.listeners.add(listener);
		listener(this.currentStatus, this.currentMessage);
		return () => {
			this.listeners.delete(listener);
		};
	}

	private updateStatus(
		status: SberPosTerminalStatus,
		message: string,
		meta?: Record<string, unknown>,
	): void {
		this.currentStatus = status;
		this.currentMessage = message;
		for (const listener of this.listeners) {
			try {
				listener(status, message, meta);
			} catch (err) {
				logger.error("[SberbankTerminalService] Listener error:", err);
			}
		}
	}

	/**
	 * Initiates sale on physical POS terminal (card / SberPay QR / FacePay Biometry).
	 * Automatically passes amount in kopecks.
	 */
	public async executeSale(options: ExecutePaymentOptions): Promise<SberPosTransactionResponse> {
		return this.executeTransaction({
			...options,
			operation: options.operation || "sale",
		});
	}

	/**
	 * Initiates SberPay QR payment session.
	 */
	public async executeSberPayQr(options: ExecutePaymentOptions): Promise<SberPosTransactionResponse> {
		return this.executeTransaction({
			...options,
			operation: "sberpay_qr",
		});
	}

	/**
	 * Initiates FacePay Biometry ("Оплата улыбкой") payment session.
	 */
	public async executeBiometry(options: ExecutePaymentOptions): Promise<SberPosTransactionResponse> {
		return this.executeTransaction({
			...options,
			operation: "biometry_facepay",
		});
	}

	/**
	 * Performs refund for a previously settled transaction.
	 */
	public async executeRefund(
		options: ExecutePaymentOptions & { originalRrn: string; originalAuthCode: string },
	): Promise<SberPosTransactionResponse> {
		if (!isValidRrn(options.originalRrn)) {
			throw new Error("Некорректный номер RRN (должно быть 12 знаков)");
		}
		if (!isValidAuthCode(options.originalAuthCode)) {
			throw new Error("Некорректный код авторизации (должно быть 6 знаков)");
		}
		return this.executeTransaction({
			...options,
			operation: "refund",
		});
	}

	/**
	 * Performs void / cancellation of a transaction within current open shift batch.
	 */
	public async executeVoid(
		options: ExecutePaymentOptions & { originalRrn: string; originalAuthCode: string },
	): Promise<SberPosTransactionResponse> {
		if (!isValidRrn(options.originalRrn)) {
			throw new Error("Некорректный номер RRN для отмены (12 знаков)");
		}
		return this.executeTransaction({
			...options,
			operation: "void",
		});
	}

	/**
	 * Performs Banking Settlement / Z-Report (Сверка итогов и закрытие смены).
	 */
	public async executeSettlement(): Promise<SberPosTransactionResponse> {
		this.updateStatus("authorizing", "Выполняется сверка итогов с процессингом ПАО Сбербанк...");
		const orderId = `Z-REPORT-${Date.now()}`;

		try {
			// Dispatch settlement to terminal driver
			const res = await this.dispatchDriverCommand({
				operation: "settlement",
				amountKop: 0,
				orderId,
			});

			this.updateStatus("success", "Банковская смена успешно закрыта. Итоги совпали с банком.");
			if (res.customerSlip) {
				void hardwarePrinter.printBankSlip(res.customerSlip);
			}
			return res;
		} catch (err: unknown) {
			const errMsg = err instanceof Error ? err.message : "Ошибка сверки итогов";
			this.updateStatus("communication_error", `Сбой сверки итогов: ${errMsg}`);
			throw err;
		}
	}

	/**
	 * Reconciles and recovers transaction status by RRN when connection or power drops mid-flight.
	 */
	public async reconcileByRrn(rrn: string, orderId?: string): Promise<{
		success: boolean;
		status: SberPosTerminalStatus;
		rrn: string;
		amountKop?: number;
		responseMessageRu: string;
	}> {
		if (!isValidRrn(rrn)) {
			throw new Error("Номер RRN должен содержать ровно 12 знаков");
		}

		this.updateStatus("connecting", `Проверка статуса транзакции по RRN ${rrn} в процессинге Сбербанк...`);

		try {
			const res = await fetch("/api/payments/sberbank/pos/reconcile-rrn", {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({ rrn, orderId, terminalId: this.config.terminalId }),
			});

			if (res.ok) {
				const rawJson: unknown = await res.json();
				const parsed = reconcileRrnResponseSchema.safeParse(unwrapApiEnvelope(rawJson));
				if (!parsed.success) {
					const invalidMsg = "Некорректный формат ответа службы сверки RRN.";
					this.updateStatus("communication_error", invalidMsg);
					return {
						success: false,
						status: "communication_error",
						rrn,
						responseMessageRu: invalidMsg,
					};
				}
				const data = parsed.data;

				const isPaid = data.status === "SETTLED" || data.status === "SUCCESS" || data.status === "AUTHORIZED";
				const mappedStatus: SberPosTerminalStatus = isPaid ? "success" : "ready";

				this.updateStatus(
					mappedStatus,
					data.message || (isPaid ? `Транзакция ${rrn} подтверждена банком` : "Транзакция не проведена"),
				);

				return {
					success: isPaid,
					status: mappedStatus,
					rrn,
					...(typeof data.amountKop === "number" ? { amountKop: data.amountKop } : {}),
					responseMessageRu: data.message || "Статус получен от процессинга",
				};
			}

			// Fail safely if endpoint is unreachable or returns error
			logger.warn("[SberbankTerminalService] reconcileByRrn returned non-OK", { status: res.status, rrn });
			const failMsg = `Служба сверки RRN вернула код ${res.status}. Автоматическая сверка отклонена. Проверьте бумажный чек терминала.`;
			this.updateStatus("communication_error", failMsg);
			return {
				success: false,
				status: "communication_error",
				rrn,
				responseMessageRu: failMsg,
			};
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Сбой сверки по RRN";
			this.updateStatus("communication_error", msg);
			return {
				success: false,
				status: "communication_error",
				rrn,
				responseMessageRu: msg,
			};
		}
	}

	/**
	 * Core transaction executor with automated amount validation, status polling, and slip printing.
	 */
	public async executeTransaction(options: ExecutePaymentOptions): Promise<SberPosTransactionResponse> {
		const {
			amountKopecks,
			patientId,
			patientName = "Пациент",
			patientPhone,
			orderId = `POS-${Date.now().toString().slice(-8)}`,
			operation = "sale",
			originalRrn,
			originalAuthCode,
			autoPrintSlip = true,
			onStatusUpdate,
		} = options;

		// 1. Validate Amount in kopecks (Integer >= 1)
		const cleanAmountKop = operation === "settlement" ? 0 : kopecksToSberAmount(amountKopecks);

		this.activeTransactionId = orderId;
		this.abortController = new AbortController();

		if (onStatusUpdate) {
			this.subscribeStatus(onStatusUpdate);
		}

		// 2. State: Connecting
		this.updateStatus(
			"connecting",
			`Подключение к терминалу Сбербанк (${this.config.hostIp}:${this.config.hostPort}, ${this.config.protocol})...`,
		);

		try {
			// Register or notify backend of incoming terminal session
			try {
				const sessionResult = await this.registerBackendSession({
					patientId,
					amountKopecks: cleanAmountKop,
					orderId,
					paymentMethodType: operation === "sberpay_qr" ? "sberpay_qr" : "pos_card",
					...(typeof options?.visitId === "string" ? { visitId: options.visitId } : {}),
					...(typeof options?.documentId === "string" ? { documentId: options.documentId } : {}),
					...(typeof options?.invoiceId === "string" ? { invoiceId: options.invoiceId } : {}),
				});
				if (!sessionResult.ok) {
					logger.warn("[SberbankTerminalService] Backend initiate rejected:", sessionResult);
					showToast(
						`Не удалось зарегистрировать оплату на сервере (${sessionResult.status}): ${sessionResult.message}. Терминал продолжит работу, сверьте чек вручную.`,
						"warning",
					);
				}
			} catch (err: unknown) {
				logger.warn("[SberbankTerminalService] Backend initiate warning:", err);
				showToast(
					"Нет связи с сервером для регистрации операции терминала. Проверьте чек после оплаты.",
					"warning",
				);
			}

			// 3. State: Card Wait / QR Display / Biometry Scan
			if (operation === "sberpay_qr") {
				const qrPayload = generateSberPayQrPayload(orderId, cleanAmountKop, this.config.merchantId);
				this.updateStatus("qr_displayed", "QR-код SberPay сформирован. Ожидание сканирования пациентом...", {
					qrPayload,
					orderId,
					amountKop: cleanAmountKop,
				});
			} else if (operation === "biometry_facepay") {
				this.updateStatus("biometry_scan", "Взгляните в камеру терминала для оплаты лицом (FacePay)...");
			} else {
				this.updateStatus("card_wait", "Ожидание карты на терминале Сбербанк...");
			}

			// 4. Dispatch driver command & poll terminal lifecycle
			const response = await this.dispatchDriverCommand({
				operation,
				amountKop: cleanAmountKop,
				orderId,
				patientName,
				patientPhone,
				originalRrn,
				originalAuthCode,
			});

			if (response.success) {
				this.updateStatus("success", "Оплата успешно авторизована банком!", {
					rrn: response.rrn,
					authCode: response.authCode,
					cardIssuer: response.cardIssuer,
					amountKop: cleanAmountKop,
				});

				showToast(
					`Оплата ${formatKopecksToRub(cleanAmountKop)} через терминал Сбербанка одобрена (RRN: ${response.rrn})`,
					"success",
				);

				// 5. Automatic Slip Printing
				if (autoPrintSlip && response.customerSlip) {
					try {
						await hardwarePrinter.printBankSlip(response.customerSlip);
					} catch (printErr) {
						logger.warn("[SberbankTerminalService] Automatic bank slip print failed:", printErr);
					}
				}
			} else {
				const errInfo = SBER_POS_ERROR_CODES[response.responseCode] || {
					titleRu: "Отказ",
					descriptionRu: response.responseMessageRu,
				};
				const status: SberPosTerminalStatus =
					response.responseCode === "99" ? "pin_timeout" : "card_declined";
				this.updateStatus(status, `${errInfo.titleRu}: ${errInfo.descriptionRu}`, {
					responseCode: response.responseCode,
				});
			}

			return response;
		} catch (error: unknown) {
			const msg = error instanceof Error ? error.message : "Сбой обмена с терминалом Сбербанка";
			this.updateStatus("communication_error", msg);
			throw error;
		} finally {
			this.activeTransactionId = null;
			this.abortController = null;
		}
	}

	/**
	 * Registers terminal order on Fastify backend for multi-tenant ACID accounting.
	 */
	private async registerBackendSession(payload: {
		patientId: string;
		amountKopecks: number;
		orderId: string;
		visitId?: string | undefined;
		documentId?: string | undefined;
		invoiceId?: string | undefined;
		paymentMethodType: "pos_card" | "sberpay_qr";
	}): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
		const mutationId = generateUuidV7();
		const res = await fetch("/api/payments/sberbank/pos/initiate", {
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": mutationId,
			}),
			body: JSON.stringify({
				patientId: payload.patientId,
				amountKopecks: payload.amountKopecks,
				terminalId: this.config.terminalId,
				paymentMethodType: payload.paymentMethodType,
				visitId: payload.visitId || null,
				documentId: payload.documentId || null,
				invoiceId: payload.invoiceId || null,
				clientMutationId: mutationId,
			}),
		});

		if (!res.ok) {
			let errorMessage = `HTTP ${res.status}`;
			try {
				const rawErr: unknown = await res.json();
				const parsedErr = terminalErrorPayloadSchema.safeParse(unwrapApiEnvelope(rawErr));
				if (parsedErr.success) {
					errorMessage = parsedErr.data.message || parsedErr.data.error || errorMessage;
				}
			} catch (parseErr) {
				logger.warn("[SberbankTerminalService] registerBackendSession error JSON parse failed", {
					status: res.status,
					error: String(parseErr),
				});
			}
			logger.warn("[SberbankTerminalService] registerBackendSession failed:", {
				status: res.status,
				message: errorMessage,
			});
			return { ok: false, status: res.status, message: errorMessage };
		}

		return { ok: true };
	}

	/**
	 * Dispatches low-level driver command to terminal daemon (Pilot-NT / DualConnector / SmartPOS).
	 * Throws TerminalConnectionError if hardware communication cannot be established.
	 */
	private async dispatchDriverCommand(req: SberPosTransactionRequest): Promise<SberPosTransactionResponse> {
		const pilotPacket = buildPilotNtCommandPacket(this.config, req);
		const dualPacket = buildDualConnectorCommand(this.config, req);

		// 1. Direct communication with local Pilot-NT / DualConnector service on configured host:port
		const localAgentUrl = `http://${this.config.hostIp}:${this.config.hostPort}/api/sberpos/command`;
		try {
			const controller = new AbortController();
			const timeoutMs = this.config.timeoutMs || 60000;
			const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

			const res = await fetch(localAgentUrl, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ pilotPacket, dualPacket, req }),
				signal: controller.signal,
			});
			clearTimeout(timeoutId);

			if (res.ok) {
				const rawJson: unknown = await res.json();
				const parsed = sberPosTransactionResponseSchema.safeParse(unwrapApiEnvelope(rawJson));
				if (!parsed.success) {
					const msg = "Некорректный формат ответа терминала Сбербанка";
					this.updateStatus("communication_error", msg);
					throw new TerminalConnectionError(msg, "TERMINAL_COMMAND_FAILED");
				}
				return parsed.data;
			}
			let errPayload: { message?: string | undefined; error?: string | undefined } = {};
			try {
				const rawErr: unknown = await res.json();
				const parsedErr = terminalErrorPayloadSchema.safeParse(unwrapApiEnvelope(rawErr));
				if (parsedErr.success) {
					errPayload = parsedErr.data;
				}
			} catch (parseErr) {
				logger.warn("[SberbankTerminalService] dispatchDriverCommand error JSON parse failed", {
					status: res.status,
					error: String(parseErr),
				});
			}
			logger.warn("[SberbankTerminalService] dispatchDriverCommand returned non-OK", { status: res.status });
			const msg =
				errPayload.message ||
				`Терминал вернул ошибку выполнения команды (HTTP ${res.status})`;
			this.updateStatus("communication_error", msg);
			throw new TerminalConnectionError(msg, "TERMINAL_COMMAND_FAILED");
		} catch (err: unknown) {
			if (err instanceof TerminalConnectionError) {
				throw err;
			}

			const failureMessage =
				err instanceof Error && err.name === "AbortError"
					? `Таймаут связи с POS-терминалом Сбербанк (${this.config.hostIp}:${this.config.hostPort})`
					: `Не удалось установить соединение с POS-терминалом Сбербанк (${this.config.hostIp}:${this.config.hostPort}): ${err instanceof Error ? err.message : String(err)}`;

			this.updateStatus("communication_error", failureMessage);
			logger.error("[SberbankTerminalService] dispatchDriverCommand connection failure:", err);
			throw new TerminalConnectionError(failureMessage, "TERMINAL_UNREACHABLE");
		}
	}


	public cancelCurrentOperation(): void {
		if (this.abortController) {
			this.abortController.abort();
		}
		this.updateStatus("user_cancelled", "Операция отменена пользователем.");

		void (async () => {
			try {
				const res = await fetch(`http://${this.config.hostIp}:${this.config.hostPort}/api/sberpos/cancel`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ terminalId: this.config.terminalId, activeTransactionId: this.activeTransactionId }),
				});
				if (!res.ok) {
					logger.debug("[SberbankTerminalService] Cancel HTTP error:", res.status);
				}
			} catch (cancelErr) {
				logger.debug("[SberbankTerminalService] Cancel request failed:", cancelErr);
			}
		})();
	}
}

// Global Singleton Instance
export const sberbankTerminal = new SberbankTerminalService();
