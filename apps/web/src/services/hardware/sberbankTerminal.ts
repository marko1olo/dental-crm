/**
 * apps/web/src/services/hardware/sberbankTerminal.ts
 *
 * DENTE Dental CRM — Sberbank POS Terminal & SberPay Hardware Service.
 *
 * Implements direct physical and local network integration with POS terminals:
 * 1. Primary local transport: Electron IPC (`window.denteDesktopNative.executePosTerminal`)
 *    or standalone loopback hardware agent (`http://127.0.0.1:4190`, `POST /api/hw/pos`
 *    with `X-Dente-Agent-Token` pairing header) backed by `electron/src/posTerminalBridge.cjs`:
 *    - Sberbank `sb_pilot.exe` CLI (CP866 `e`/`p` files; op `1` Sale, `3` Refund, `7` Settlement, `8` Void).
 *    - Ingenico `Arcus2` CLI (`CommandLineTool.exe`; configurable `ops.ini` codes).
 *    - INPAS DualConnector 2.x `DCService` XML — [ЗАКРЫТАЯ СПЕКА].
 *    - T-Bank SmartPOS — fails closed (`POS_DRIVER_NOT_SUPPORTED`) without explicit custom gateway.
 * 2. Operations: Sale, Refund, Void, Settlement (Z-Report) on CLI terminals; SberPay QR / FacePay
 *    fail closed locally unless a dedicated cloud/direct API driver is configured.
 * 3. Exact kopeck arithmetic (integer >= 1) with zero float `/ 100` conversion.
 * 4. Comprehensive status lifecycle & event subscriptions.
 * 5. Automatic ESC/POS CP866 thermal bank slip printing via HardwarePrinter.
 * 6. Protection against power outages and network drops: RRN recovery and idempotent settlement retry.
 */

import {
	type SberPosTerminalConfig,
	type SberPosTransactionRequest,
	type SberPosTransactionResponse,
	type SberPosTerminalStatus,
	type SberPosOperationType,
	detectCardSystem,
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
import { resolveActiveOfflineOrgScope } from "../../lib/orgScope.js";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../lib/denteRequestHeaders.js";
import { hardwarePrinter } from "./HardwarePrinter.js";
import { showToast } from "../../components/GlobalToast.js";
import { logger } from "../../utils/logger.js";

export type SberPosDriverName =
	| "sb_pilot"
	| "arcus2"
	| "inpas_dcservice"
	| "tbank_smartpos";

export interface SberPosClientConfig extends SberPosTerminalConfig {
	readonly driver?: SberPosDriverName | undefined;
	readonly sbPilotPath?: string | undefined;
	readonly arcus2ExePath?: string | undefined;
	readonly workDir?: string | undefined;
	readonly allowCustomGateway?: boolean | undefined;
	readonly customEndpointUrl?: string | undefined;
	readonly allowInpasProbe?: boolean | undefined;
}

export const DEFAULT_HW_AGENT_PORT = 4190;

export const DEFAULT_SBER_TERMINAL_CONFIG: SberPosClientConfig = {
	terminalId: "",
	merchantId: "",
	hostIp: "127.0.0.1",
	hostPort: DEFAULT_HW_AGENT_PORT,
	protocol: "pilot_nt",
	hardwareModel: "sber_smartpos",
	timeoutMs: 60000,
	retryCount: 2,
	clinicName: "",
	clinicAddress: "",
	clinicInn: "",
};

const SAFE_AGENT_HOST_RE = /^[A-Za-z0-9.-]+$/;

export function resolveHwAgentBaseUrl(hostIp: string, hostPort: number): string {
	const host = hostIp.trim();
	if (!host || !SAFE_AGENT_HOST_RE.test(host) || host.includes("..")) {
		throw new TerminalConnectionError(
			"Указан некорректный адрес локального агента оборудования.",
			"TERMINAL_INVALID_ADDRESS",
		);
	}
	if (!Number.isInteger(hostPort) || hostPort < 1 || hostPort > 65535) {
		throw new TerminalConnectionError(
			"Указан некорректный порт локального агента оборудования (допустимо 1–65535).",
			"TERMINAL_INVALID_ADDRESS",
		);
	}
	return `http://${host}:${hostPort}`;
}

export function resolvePosDriverFromConfig(
	config: Pick<SberPosClientConfig, "protocol" | "driver">,
): SberPosDriverName | null {
	if (config.driver) {
		return config.driver;
	}
	switch (config.protocol) {
		case "pilot_nt":
			return "sb_pilot";
		case "arcus_d":
			return "arcus2";
		case "dual_connector":
			return "inpas_dcservice";
		case "smartpos":
			return "tbank_smartpos";
		case "sberpay_direct_api":
			return null;
	}
}

export interface HwAgentPosConfigPayload {
	readonly driver: SberPosDriverName;
	readonly timeoutMs: number;
	readonly terminalId?: string | undefined;
	readonly sbPilotPath?: string | undefined;
	readonly arcus2ExePath?: string | undefined;
	readonly workDir?: string | undefined;
	readonly host?: string | undefined;
	readonly allowInpasProbe?: boolean | undefined;
	readonly allowCustomGateway?: boolean | undefined;
	readonly customEndpointUrl?: string | undefined;
}

export function buildHwAgentPosConfig(
	config: SberPosClientConfig,
	driver: SberPosDriverName,
): HwAgentPosConfigPayload {
	const terminalId = config.terminalId.trim();
	const sbPilotPath = config.sbPilotPath?.trim();
	const arcus2ExePath = config.arcus2ExePath?.trim();
	const workDir = config.workDir?.trim();
	const hostIp = config.hostIp.trim();
	const customEndpointUrl = config.customEndpointUrl?.trim();
	return {
		driver,
		timeoutMs: config.timeoutMs > 0 ? config.timeoutMs : 60000,
		...(terminalId ? { terminalId } : {}),
		...(driver === "sb_pilot" && sbPilotPath ? { sbPilotPath } : {}),
		...(driver === "arcus2" && arcus2ExePath ? { arcus2ExePath } : {}),
		...(workDir ? { workDir } : {}),
		...(driver === "inpas_dcservice" && config.allowInpasProbe === true
			? { allowInpasProbe: true }
			: {}),
		...(driver === "inpas_dcservice" && hostIp ? { host: hostIp } : {}),
		...(driver === "tbank_smartpos" && config.allowCustomGateway === true
			? { allowCustomGateway: true }
			: {}),
		...(driver === "tbank_smartpos" && customEndpointUrl
			? { customEndpointUrl }
			: {}),
	};
}

export type SberTerminalStatusListener = (
	status: SberPosTerminalStatus,
	message: string,
	meta?: Record<string, unknown>,
) => void;

export interface ExecutePaymentOptions {
	amountKopecks: number;
	patientId: string;
	organizationId?: string | undefined;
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

const hwAgentPosResponseSchema = z.object({
	approved: z.boolean(),
	hostCode: z.string(),
	humanMessage: z.string().optional(),
	rrn: z.string().optional(),
	authCode: z.string().optional(),
	cardMask: z.string().optional(),
	terminalId: z.string().optional(),
	cardType: z.string().optional(),
	slipText: z.string().optional(),
	ambiguous: z.boolean().optional(),
	requiresReconciliation: z.boolean().optional(),
});

const hwAgentCancelResponseSchema = z.object({
	ok: z.boolean().optional(),
	cancelled: z.boolean().optional(),
	hostCode: z.string().optional(),
	humanMessage: z.string().optional(),
});

const terminalErrorPayloadSchema = z.object({
	message: z.string().optional(),
	humanMessage: z.string().optional(),
	error: z.string().optional(),
	hostCode: z.string().optional(),
});

const sberPosInitiateResponseSchema = z.object({
	success: z.boolean(),
	orderId: z.string().trim().min(1),
	status: z.string().optional(),
});

const sberPosStatusResponseSchema = z.object({
	success: z.boolean(),
	orderId: z.string().trim().min(1),
	status: z.string(),
	amountKopecks: z.number().int().nonnegative(),
	amountRub: z.number().optional(),
	patientId: z.string().nullable().optional(),
	visitId: z.string().nullable().optional(),
	documentId: z.string().nullable().optional(),
	invoiceId: z.string().nullable().optional(),
});

export type SberPosOrderStatusDto = z.infer<typeof sberPosStatusResponseSchema>;

const sberPosVoidResponseSchema = z.object({
	success: z.boolean(),
	status: z.string(),
	orderId: z.string().trim().min(1),
	processed: z.boolean().optional(),
	reason: z.string().optional(),
	message: z.string().optional(),
});

export type SberPosVoidResultDto = z.infer<typeof sberPosVoidResponseSchema>;

export interface PendingSberPosSettlement {
	readonly organizationId: string;
	readonly terminalId: string;
	readonly operation: "sale" | "refund" | "void";
	readonly amountKopecks: number;
	readonly orderId: string;
	readonly originalRrn: string;
	readonly originalAuthCode: string;
	readonly patientId: string;
	readonly idempotencyKey: string;
	readonly visitId?: string | undefined;
	readonly invoiceId?: string | undefined;
	readonly cardHash?: string | undefined;
	readonly cardIssuer?: string | undefined;
	readonly lastError: string;
}

const PENDING_SETTLEMENT_STORAGE_KEY = "dente_pending_sber_pos_settlement_v1";
const AMBIGUOUS_TERMINAL_WARNING_RU =
	"Ответ терминала не получен — проверьте чек перед повтором";

function resolvePendingSettlementStorageKey(organizationId: string): string {
	return `${PENDING_SETTLEMENT_STORAGE_KEY}:${organizationId}`;
}

function deterministicSettlementKey(orderId: string, operation: string, rrn: string): string {
	// Deterministic UUIDv5-shaped RFC 9562 key derived from (orderId, operation, rrn) via FNV-1a 128-bit
	// so retries after Wi-Fi drops always send the exact same Idempotency-Key.
	const seed = `sberpos:${operation}:${orderId}:${rrn}`;
	let h1 = 0x811c9dc5;
	let h2 = 0x9e3779b1;
	let h3 = 0x85ebca77;
	let h4 = 0xc2b2ae3d;
	for (let i = 0; i < seed.length; i += 1) {
		const ch = seed.charCodeAt(i);
		h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
		h2 = Math.imul(h2 ^ (ch + i), 0x85ebca77) >>> 0;
		h3 = Math.imul(h3 ^ (ch ^ (i << 3)), 0xc2b2ae3d) >>> 0;
		h4 = Math.imul(h4 ^ (ch + (i * 17)), 0x27d4eb2f) >>> 0;
	}
	const hex = [h1, h2, h3, h4].map((v) => v.toString(16).padStart(8, "0")).join("");
	const timeHiAndVersion = `5${hex.slice(13, 16)}`;
	const variantNibble = ((parseInt(hex.slice(16, 17), 16) & 0x3) | 0x8).toString(16);
	const clockSeq = `${variantNibble}${hex.slice(17, 20)}`;
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${timeHiAndVersion}-${clockSeq}-${hex.slice(20, 32)}`;
}

const pendingSettlementSchema = z.object({
	organizationId: z.string().min(1),
	terminalId: z.string(),
	operation: z.enum(["sale", "refund", "void"]),
	amountKopecks: z.number().int().nonnegative(),
	orderId: z.string().min(1),
	originalRrn: z.string().min(1),
	originalAuthCode: z.string().min(1),
	patientId: z.string().min(1),
	idempotencyKey: z.string().min(1),
	visitId: z.string().optional(),
	invoiceId: z.string().optional(),
	cardHash: z.string().optional(),
	cardIssuer: z.string().optional(),
	lastError: z.string(),
});

function readStoredPendingSettlement(organizationId: string): PendingSberPosSettlement | null {
	if (typeof window === "undefined") return null;
	try {
		const raw = window.sessionStorage.getItem(resolvePendingSettlementStorageKey(organizationId));
		if (!raw) return null;
		const parsedJson: unknown = JSON.parse(raw);
		const parsed = pendingSettlementSchema.safeParse(parsedJson);
		if (!parsed.success || parsed.data.organizationId !== organizationId) {
			return null;
		}
		return parsed.data;
	} catch (err) {
		logger.warn("[SberbankTerminalService] Failed reading pending settlement:", err);
		return null;
	}
}

function writeStoredPendingSettlement(
	organizationId: string,
	value: PendingSberPosSettlement | null,
): void {
	if (typeof window === "undefined") return;
	try {
		const storageKey = resolvePendingSettlementStorageKey(organizationId);
		if (!value) {
			window.sessionStorage.removeItem(storageKey);
		} else {
			window.sessionStorage.setItem(storageKey, JSON.stringify({ ...value, organizationId }));
		}
	} catch (err) {
		logger.warn("[SberbankTerminalService] Failed persisting pending settlement:", err);
	}
}

export class TerminalConnectionError extends Error {
	public readonly code: string;

	constructor(message: string, code = "TERMINAL_UNREACHABLE") {
		super(message);
		this.name = "TerminalConnectionError";
		this.code = code;
	}
}

export class SberbankTerminalService {
	private baseConfig: SberPosClientConfig;
	private orgConfigs: Map<string, Partial<SberPosClientConfig>> = new Map();
	private agentTokensByOrg: Map<string, string> = new Map();
	private agentTokenProvider: ((orgId: string) => string | null | undefined) | null = null;
	private currentStatus: SberPosTerminalStatus = "ready";
	private currentMessage = "Ожидание карты на терминале Сбербанк...";
	private currentMeta: Record<string, unknown> | undefined = undefined;
	private listeners: Set<SberTerminalStatusListener> = new Set();
	private activeTransactionId: string | null = null;
	private abortController: AbortController | null = null;
	private pendingSettlements: Map<string, PendingSberPosSettlement> = new Map();

	constructor(config: Partial<SberPosClientConfig> = {}) {
		this.baseConfig = { ...DEFAULT_SBER_TERMINAL_CONFIG, ...config };
	}

	public setConfig(config: Partial<SberPosClientConfig>, explicitOrgId?: string | null): void {
		const orgId = resolveActiveOfflineOrgScope(explicitOrgId);
		const prev = this.orgConfigs.get(orgId) ?? {};
		this.orgConfigs.set(orgId, { ...prev, ...config });
	}

	public getConfig(explicitOrgId?: string | null): SberPosClientConfig {
		const orgId = resolveActiveOfflineOrgScope(explicitOrgId);
		const override = this.orgConfigs.get(orgId);
		return override ? { ...this.baseConfig, ...override } : { ...this.baseConfig };
	}

	/**
	 * Stores the local hardware agent pairing token strictly in memory per organizationId.
	 * Never persisted to localStorage or sessionStorage.
	 */
	public setAgentToken(token: string | null | undefined, explicitOrgId?: string | null): void {
		const orgId = resolveActiveOfflineOrgScope(explicitOrgId);
		const trimmed = typeof token === "string" ? token.trim() : "";
		if (!trimmed) {
			this.agentTokensByOrg.delete(orgId);
			return;
		}
		this.agentTokensByOrg.set(orgId, trimmed);
	}

	public setAgentTokenProvider(
		provider: ((orgId: string) => string | null | undefined) | null,
	): void {
		this.agentTokenProvider = provider;
	}

	public getAgentToken(explicitOrgId?: string | null): string | null {
		const orgId = resolveActiveOfflineOrgScope(explicitOrgId);
		const direct = this.agentTokensByOrg.get(orgId);
		if (direct) return direct;
		const provided = this.agentTokenProvider?.(orgId);
		const trimmed = typeof provided === "string" ? provided.trim() : "";
		return trimmed || null;
	}

	public clearOrgRuntimeState(explicitOrgId?: string | null): void {
		const orgId = resolveActiveOfflineOrgScope(explicitOrgId);
		this.agentTokensByOrg.delete(orgId);
		this.orgConfigs.delete(orgId);
	}

	public getStatus(): SberPosTerminalStatus {
		return this.currentStatus;
	}

	public getStatusMessage(): string {
		return this.currentMessage;
	}

	public getPendingSettlement(explicitOrgId?: string | null): PendingSberPosSettlement | null {
		const orgId = resolveActiveOfflineOrgScope(explicitOrgId);
		const cached = this.pendingSettlements.get(orgId);
		if (cached && cached.organizationId === orgId) {
			return cached;
		}
		const stored = readStoredPendingSettlement(orgId);
		if (stored) {
			this.pendingSettlements.set(orgId, stored);
			return stored;
		}
		return null;
	}

	private setPendingSettlement(
		value: PendingSberPosSettlement | null,
		explicitOrgId?: string | null,
	): void {
		const orgId = resolveActiveOfflineOrgScope(explicitOrgId ?? value?.organizationId);
		if (!value) {
			this.pendingSettlements.delete(orgId);
			writeStoredPendingSettlement(orgId, null);
			return;
		}
		const scoped: PendingSberPosSettlement = { ...value, organizationId: orgId };
		this.pendingSettlements.set(orgId, scoped);
		writeStoredPendingSettlement(orgId, scoped);
	}

	public subscribeStatus(listener: SberTerminalStatusListener): () => void {
		this.listeners.add(listener);
		listener(this.currentStatus, this.currentMessage, this.currentMeta);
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
		this.currentMeta = meta;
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
	public async executeSettlement(explicitOrgId?: string | null): Promise<SberPosTransactionResponse> {
		const activeOrgId = resolveActiveOfflineOrgScope(explicitOrgId);
		this.updateStatus("authorizing", "Выполняется сверка итогов с банком...");
		const orderId = `Z-REPORT-${Date.now()}`;
		const controller = new AbortController();
		this.abortController = controller;
		this.activeTransactionId = orderId;

		try {
			const res = await this.dispatchDriverCommand(
				{
					operation: "settlement",
					amountKop: 0,
					orderId,
				},
				activeOrgId,
				controller.signal,
			);

			if (res.success && !(res.ambiguous || res.requiresReconciliation)) {
				this.updateStatus("success", "Банковская смена закрыта. Итоги совпали с банком.");
				if (res.customerSlip) {
					void hardwarePrinter.printBankSlip(res.customerSlip);
				}
			} else if (res.ambiguous || res.requiresReconciliation) {
				const detail = res.responseMessageRu.trim();
				const warnMsg =
					detail && detail !== AMBIGUOUS_TERMINAL_WARNING_RU
						? detail
						: AMBIGUOUS_TERMINAL_WARNING_RU;
				this.updateStatus("communication_error", warnMsg, {
					responseCode: res.responseCode,
					ambiguous: true,
					requiresReconciliation: true,
					orderId,
				});
				showToast(AMBIGUOUS_TERMINAL_WARNING_RU, "warning");
			} else {
				this.updateStatus("card_declined", res.responseMessageRu || "Банк отклонил сверку итогов.");
			}
			return res;
		} catch (err: unknown) {
			const errMsg = err instanceof Error ? err.message : "Ошибка сверки итогов";
			this.updateStatus("communication_error", `Сбой сверки итогов: ${errMsg}`);
			throw err;
		} finally {
			this.abortController = null;
			this.activeTransactionId = null;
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

		const config = this.getConfig();
		try {
			const res = await fetch("/api/payments/sberbank/pos/reconcile-rrn", {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({ rrn, orderId, terminalId: config.terminalId }),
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
			logger.warn("[SberbankTerminalService] reconcileByRrn failed", { err, rrn });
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
			patientName = "",
			patientPhone,
			orderId = `POS-${Date.now().toString().slice(-8)}`,
			operation = "sale",
			originalRrn,
			originalAuthCode,
			autoPrintSlip = true,
			onStatusUpdate,
		} = options;

		const activeOrgId = resolveActiveOfflineOrgScope(options.organizationId);
		const config = this.getConfig(activeOrgId);

		// 1. Validate Amount in kopecks (Integer >= 1)
		const cleanAmountKop = operation === "settlement" ? 0 : kopecksToSberAmount(amountKopecks);

		this.activeTransactionId = orderId;
		const controller = new AbortController();
		this.abortController = controller;

		const unsubscribeStatus = onStatusUpdate
			? this.subscribeStatus(onStatusUpdate)
			: null;

		// 2. State: Connecting
		this.updateStatus(
			"connecting",
			`Подключение к терминалу оплаты (${config.hostIp}:${config.hostPort})...`,
		);

		try {
			// Register or notify backend of incoming terminal session
			let effectiveOrderId = orderId;
			try {
				const sessionResult = await this.registerBackendSession(
					{
						patientId,
						amountKopecks: cleanAmountKop,
						orderId,
						paymentMethodType: operation === "sberpay_qr" ? "sberpay_qr" : "pos_card",
						...(typeof options?.visitId === "string" ? { visitId: options.visitId } : {}),
						...(typeof options?.documentId === "string" ? { documentId: options.documentId } : {}),
						...(typeof options?.invoiceId === "string" ? { invoiceId: options.invoiceId } : {}),
					},
					config,
				);
				if (!sessionResult.ok) {
					logger.warn("[SberbankTerminalService] Backend initiate rejected:", sessionResult);
					showToast(
						`Не удалось зарегистрировать оплату на сервере (${sessionResult.status}): ${sessionResult.message}. Терминал продолжит работу, сверьте чек вручную.`,
						"warning",
					);
				} else {
					effectiveOrderId = sessionResult.orderId;
					this.activeTransactionId = effectiveOrderId;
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
				const qrPayload = generateSberPayQrPayload(effectiveOrderId, cleanAmountKop, config.merchantId);
				this.updateStatus("qr_displayed", "QR-код SberPay сформирован. Ожидание сканирования пациентом...", {
					qrPayload,
					orderId: effectiveOrderId,
					amountKop: cleanAmountKop,
				});
			} else if (operation === "biometry_facepay") {
				this.updateStatus("biometry_scan", "Взгляните в камеру терминала для оплаты лицом (FacePay)...");
			} else {
				this.updateStatus("card_wait", "Ожидание карты на терминале Сбербанк...");
			}

			// 4. Dispatch driver command & poll terminal lifecycle
			const response = await this.dispatchDriverCommand(
				{
					operation,
					amountKop: cleanAmountKop,
					orderId: effectiveOrderId,
					patientName,
					patientPhone,
					originalRrn,
					originalAuthCode,
				},
				activeOrgId,
				controller.signal,
			);

			const isAmbiguousResponse =
				response.ambiguous === true || response.requiresReconciliation === true;
			if (response.success && !isAmbiguousResponse) {
				// 4b. Persist confirmed terminal settlement to PG18 / cashbox / OFD queue BEFORE showing success
				if (operation !== "settlement") {
					const backendOperation: "sale" | "refund" | "void" =
						operation === "refund"
							? "refund"
							: operation === "void"
								? "void"
								: "sale";
					const settlementKey = deterministicSettlementKey(
						effectiveOrderId,
						backendOperation,
						response.rrn,
					);
					const settlementPayload: Omit<PendingSberPosSettlement, "lastError"> = {
						organizationId: activeOrgId,
						terminalId: config.terminalId || response.terminalId || "",
						operation: backendOperation,
						amountKopecks: cleanAmountKop,
						orderId: effectiveOrderId,
						originalRrn: response.rrn,
						originalAuthCode: response.authCode,
						patientId,
						idempotencyKey: settlementKey,
						...(typeof options.visitId === "string" ? { visitId: options.visitId } : {}),
						...(typeof options.invoiceId === "string" ? { invoiceId: options.invoiceId } : {}),
						...(response.cardHash ? { cardHash: response.cardHash } : {}),
						...(response.cardIssuer ? { cardIssuer: response.cardIssuer } : {}),
					};
					const settlementResult = await this.settleBackendTransaction(settlementPayload);
					if (!settlementResult.ok) {
						this.setPendingSettlement(
							{
								...settlementPayload,
								lastError: settlementResult.message,
							},
							activeOrgId,
						);
						const failMsg = `Оплата списана на терминале (RRN ${response.rrn}), но не записана в кассу: ${settlementResult.message}. Не повторяйте списание — нажмите «Повторить сверку» для заказа ${effectiveOrderId}.`;
						this.updateStatus("communication_error", failMsg, {
							rrn: response.rrn,
							orderId: effectiveOrderId,
							settlementStatus: settlementResult.status,
							pendingSettlement: true,
						});
						showToast(failMsg, "error");
						throw new TerminalConnectionError(failMsg, "TERMINAL_SETTLEMENT_FAILED");
					}
					this.setPendingSettlement(null, activeOrgId);
				}

				this.updateStatus("success", "Оплата проведена и записана в кассу!", {
					rrn: response.rrn,
					authCode: response.authCode,
					cardIssuer: response.cardIssuer,
					amountKop: cleanAmountKop,
					orderId: effectiveOrderId,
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
			} else if (isAmbiguousResponse) {
				const detail = response.responseMessageRu.trim();
				const warnMsg =
					detail && detail !== AMBIGUOUS_TERMINAL_WARNING_RU
						? detail
						: AMBIGUOUS_TERMINAL_WARNING_RU;
				this.updateStatus("communication_error", warnMsg, {
					responseCode: response.responseCode,
					ambiguous: true,
					requiresReconciliation: true,
					orderId: effectiveOrderId,
				});
				showToast(AMBIGUOUS_TERMINAL_WARNING_RU, "warning");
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
			if (this.currentStatus !== "user_cancelled") {
				const msg = error instanceof Error ? error.message : "Сбой обмена с терминалом оплаты";
				this.updateStatus("communication_error", msg);
			}
			throw error;
		} finally {
			unsubscribeStatus?.();
			this.activeTransactionId = null;
			this.abortController = null;
		}
	}

	/**
	 * Registers terminal order on Fastify backend for multi-tenant ACID accounting.
	 */
	private async registerBackendSession(
		payload: {
			patientId: string;
			amountKopecks: number;
			orderId: string;
			visitId?: string | undefined;
			documentId?: string | undefined;
			invoiceId?: string | undefined;
			paymentMethodType: "pos_card" | "sberpay_qr";
		},
		config: SberPosClientConfig,
	): Promise<{ ok: true; orderId: string } | { ok: false; status: number; message: string }> {
		const mutationId = generateUuidV7();
		const terminalId = config.terminalId.trim();
		const res = await fetch("/api/payments/sberbank/pos/initiate", {
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": mutationId,
			}),
			body: JSON.stringify({
				patientId: payload.patientId,
				amountKopecks: payload.amountKopecks,
				...(terminalId ? { terminalId } : {}),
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

		try {
			const rawJson: unknown = await res.json();
			const parsed = sberPosInitiateResponseSchema.safeParse(unwrapApiEnvelope(rawJson));
			if (parsed.success) {
				return { ok: true, orderId: parsed.data.orderId };
			}
		} catch (parseErr) {
			logger.warn("[SberbankTerminalService] registerBackendSession response parse warning", {
				error: String(parseErr),
			});
		}

		return { ok: true, orderId: mutationId };
	}

	/**
	 * Records a terminal-confirmed transaction into PG18, cashless ledger, and fiscal queue.
	 */
	private async settleBackendTransaction(payload: {
		terminalId: string;
		operation: "sale" | "refund" | "void";
		amountKopecks: number;
		orderId: string;
		originalRrn: string;
		originalAuthCode: string;
		patientId: string;
		idempotencyKey?: string | undefined;
		visitId?: string | undefined;
		invoiceId?: string | undefined;
		cardHash?: string | undefined;
		cardIssuer?: string | undefined;
	}): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
		if (!isValidRrn(payload.originalRrn) || !isValidAuthCode(payload.originalAuthCode)) {
			return {
				ok: false,
				status: 503,
				message: "Терминал не передал корректные код авторизации или номер RRN.",
			};
		}
		const idempotencyKey =
			payload.idempotencyKey ||
			deterministicSettlementKey(payload.orderId, payload.operation, payload.originalRrn);
		try {
			const res = await fetch("/api/payments/sberbank/pos/transaction", {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": idempotencyKey,
				}),
				body: JSON.stringify({
					...(payload.terminalId.trim() ? { terminalId: payload.terminalId.trim() } : {}),
					operation: payload.operation,
					amountKopecks: payload.amountKopecks,
					orderId: payload.orderId,
					originalRrn: payload.originalRrn,
					originalAuthCode: payload.originalAuthCode,
					patientId: payload.patientId,
					...(payload.visitId ? { visitId: payload.visitId } : {}),
					...(payload.invoiceId ? { invoiceId: payload.invoiceId } : {}),
					...(payload.cardHash ? { cardHash: payload.cardHash } : {}),
					...(payload.cardIssuer ? { cardIssuer: payload.cardIssuer } : {}),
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
					logger.warn("[SberbankTerminalService] settleBackendTransaction error JSON parse failed", {
						status: res.status,
						error: String(parseErr),
					});
				}
				logger.error("[SberbankTerminalService] settleBackendTransaction failed:", {
					status: res.status,
					orderId: payload.orderId,
					message: errorMessage,
				});
				return { ok: false, status: res.status, message: errorMessage };
			}

			const rawJson: unknown = await res.json();
			const unwrapped = unwrapApiEnvelope(rawJson);
			if (typeof unwrapped !== "object" || unwrapped === null || !("success" in unwrapped) || unwrapped.success !== true) {
				logger.error("[SberbankTerminalService] settleBackendTransaction malformed response:", {
					orderId: payload.orderId,
				});
				return {
					ok: false,
					status: 502,
					message: "Сервер вернул некорректный ответ при записи операции в кассу.",
				};
			}

			return { ok: true };
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Нет связи с сервером клиники";
			logger.error("[SberbankTerminalService] settleBackendTransaction network error:", err);
			return { ok: false, status: 0, message: msg };
		}
	}

	/**
	 * Retries persisting a previously approved PIN-pad transaction using the exact same
	 * deterministic Idempotency-Key, orderId, RRN, and integer amountKopecks.
	 */
	public async retryPendingSettlement(explicitOrgId?: string | null): Promise<
		| { ok: true; orderId: string; rrn: string; amountKopecks: number }
		| { ok: false; message: string }
	> {
		const activeOrgId = resolveActiveOfflineOrgScope(explicitOrgId);
		const pending = this.getPendingSettlement(activeOrgId);
		if (!pending) {
			return { ok: false, message: "Нет незавершённых операций терминала для повторной сверки." };
		}
		const result = await this.settleBackendTransaction(pending);
		if (!result.ok) {
			this.setPendingSettlement({ ...pending, lastError: result.message }, activeOrgId);
			this.updateStatus(
				"communication_error",
				`Не удалось записать операцию ${pending.orderId} (RRN ${pending.originalRrn}): ${result.message}.`,
			);
			return { ok: false, message: result.message };
		}
		this.setPendingSettlement(null, activeOrgId);
		this.updateStatus("success", "Оплата записана в кассу после повторной сверки!", {
			orderId: pending.orderId,
			rrn: pending.originalRrn,
			amountKop: pending.amountKopecks,
		});
		return {
			ok: true,
			orderId: pending.orderId,
			rrn: pending.originalRrn,
			amountKopecks: pending.amountKopecks,
		};
	}

	/**
	 * Fetches persisted POS transaction status from backend PG18 ledger.
	 */
	public async fetchPosOrderStatus(
		orderId: string,
		options?: { signal?: AbortSignal | undefined },
	): Promise<SberPosOrderStatusDto> {
		const trimmed = orderId.trim();
		if (!trimmed) {
			throw new Error("Укажите номер операции терминала.");
		}
		const res = await fetch(
			`/api/payments/sberbank/pos/status/${encodeURIComponent(trimmed)}`,
			{
				method: "GET",
				headers: denteClinicalReadHeaders(),
				...(options?.signal !== undefined ? { signal: options.signal } : {}),
			},
		);
		if (!res.ok) {
			let errorMessage = `Не удалось получить статус операции (код ${res.status}).`;
			try {
				const rawErr: unknown = await res.json();
				const parsedErr = terminalErrorPayloadSchema.safeParse(unwrapApiEnvelope(rawErr));
				if (parsedErr.success && parsedErr.data.message) {
					errorMessage = parsedErr.data.message;
				}
			} catch (parseErr) {
				logger.warn("[SberbankTerminalService] fetchPosOrderStatus error JSON parse failed", {
					status: res.status,
					error: String(parseErr),
				});
			}
			throw new Error(errorMessage);
		}
		const rawJson: unknown = await res.json();
		const parsed = sberPosStatusResponseSchema.safeParse(unwrapApiEnvelope(rawJson));
		if (!parsed.success) {
			throw new Error("Сервер вернул некорректный формат статуса операции терминала.");
		}
		return parsed.data;
	}

	/**
	 * Cancels (voids) a POS transaction in PG18, cashless acquiring ledger, and OFD return queue.
	 */
	public async voidPosOrder(input: {
		orderId: string;
		rrn?: string | undefined;
		reason?: string | undefined;
	}): Promise<SberPosVoidResultDto> {
		const trimmedOrderId = input.orderId.trim();
		if (!trimmedOrderId) {
			throw new Error("Укажите номер операции терминала для отмены.");
		}
		const trimmedRrn = input.rrn?.trim();
		const trimmedReason = input.reason?.trim();
		const res = await fetch("/api/payments/sberbank/pos/void", {
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({
				orderId: trimmedOrderId,
				...(trimmedRrn ? { rrn: trimmedRrn } : {}),
				...(trimmedReason ? { reason: trimmedReason } : {}),
			}),
		});
		if (!res.ok) {
			let errorMessage = `Не удалось отменить операцию терминала (код ${res.status}).`;
			try {
				const rawErr: unknown = await res.json();
				const parsedErr = terminalErrorPayloadSchema.safeParse(unwrapApiEnvelope(rawErr));
				if (parsedErr.success && parsedErr.data.message) {
					errorMessage = parsedErr.data.message;
				}
			} catch (parseErr) {
				logger.warn("[SberbankTerminalService] voidPosOrder error JSON parse failed", {
					status: res.status,
					error: String(parseErr),
				});
			}
			throw new Error(errorMessage);
		}
		const rawJson: unknown = await res.json();
		const parsed = sberPosVoidResponseSchema.safeParse(unwrapApiEnvelope(rawJson));
		if (!parsed.success) {
			throw new Error("Сервер вернул некорректный ответ при отмене операции терминала.");
		}
		return parsed.data;
	}

	private mapHwAgentResponse(
		raw: z.infer<typeof hwAgentPosResponseSchema>,
		config: SberPosClientConfig,
		req: SberPosTransactionRequest,
		amountKopecks: number,
	): SberPosTransactionResponse {
		const cardHash = raw.cardMask ?? "";
		const cardIssuer = cardHash ? detectCardSystem(cardHash, "") : (raw.cardType ?? "");
		const slipText = raw.slipText ?? "";
		const isAmbiguous =
			raw.ambiguous === true || raw.requiresReconciliation === true;
		const trimmedHuman = raw.humanMessage?.trim() ?? "";
		const defaultMsg = raw.approved
			? "Оплата одобрена терминалом"
			: `Терминал отклонил операцию (код ${raw.hostCode})`;
		const responseMessageRu = isAmbiguous
			? trimmedHuman
				? trimmedHuman.toLowerCase().includes("проверьте чек")
					? trimmedHuman
					: `${AMBIGUOUS_TERMINAL_WARNING_RU}. ${trimmedHuman}`
				: AMBIGUOUS_TERMINAL_WARNING_RU
			: trimmedHuman || defaultMsg;
		return {
			success: raw.approved && !isAmbiguous,
			responseCode: raw.hostCode,
			responseMessageRu,
			terminalId: raw.terminalId?.trim() || config.terminalId || "",
			merchantId: config.merchantId || "",
			rrn: raw.rrn?.trim() ?? "",
			authCode: raw.authCode?.trim() ?? "",
			cardHash,
			cardIssuer,
			aid: "",
			tvr: "",
			amountKop: amountKopecks,
			transactionDateTime: new Date().toISOString(),
			operationType: req.operation,
			customerSlip: slipText,
			merchantSlip: slipText,
			...(raw.ambiguous !== undefined ? { ambiguous: raw.ambiguous } : {}),
			...(raw.requiresReconciliation !== undefined
				? { requiresReconciliation: raw.requiresReconciliation }
				: {}),
		};
	}

	/**
	 * Dispatches a POS command to Electron native IPC (`window.denteDesktopNative.executePosTerminal`)
	 * or the loopback hardware agent (`http://127.0.0.1:4190/api/hw/pos` with `X-Dente-Agent-Token`).
	 * Fails closed when token, driver, or supported operation is absent.
	 */
	private async dispatchDriverCommand(
		req: SberPosTransactionRequest,
		activeOrgId: string,
		externalAbortSignal?: AbortSignal | undefined,
	): Promise<SberPosTransactionResponse> {
		const config = this.getConfig(activeOrgId);
		const driver = resolvePosDriverFromConfig(config);
		if (!driver) {
			const msg =
				"Этот режим оплаты не поддерживается локальным терминалом. Выберите подключённый драйвер терминала.";
			this.updateStatus("communication_error", msg);
			throw new TerminalConnectionError(msg, "POS_DRIVER_NOT_SUPPORTED");
		}
		if (
			req.operation !== "sale" &&
			req.operation !== "refund" &&
			req.operation !== "void" &&
			req.operation !== "settlement"
		) {
			const msg = `Операция не поддерживается локальным терминалом (${driver}).`;
			this.updateStatus("communication_error", msg);
			throw new TerminalConnectionError(msg, "UNSUPPORTED_OPERATION");
		}

		const amountKopecks =
			req.operation === "settlement" ? 0 : kopecksToSberAmount(req.amountKop);
		const timeoutMs = config.timeoutMs > 0 ? config.timeoutMs : 60000;
		const commandPayload: Record<string, unknown> = {
			sagaId: req.orderId,
			operation: req.operation,
			amountKopecks,
			timeoutMs,
			...(req.originalRrn?.trim() ? { rrn: req.originalRrn.trim() } : {}),
			...(req.originalAuthCode?.trim() ? { authCode: req.originalAuthCode.trim() } : {}),
		};
		const hwConfig = buildHwAgentPosConfig(config, driver);
		const agentToken = this.getAgentToken(activeOrgId);

		// 1. Electron desktop IPC path (no token exposure needed when running inside Electron shell).
		const nativeBridge =
			typeof window !== "undefined" ? window.denteDesktopNative : undefined;
		if (!agentToken && typeof nativeBridge?.executePosTerminal === "function") {
			if (externalAbortSignal?.aborted) {
				throw new TerminalConnectionError(
					"Операция отменена пользователем.",
					"TERMINAL_CANCELLED",
				);
			}
			try {
				const rawNative: unknown = await nativeBridge.executePosTerminal({
					command: {
						sagaId: req.orderId,
						operation: req.operation,
						amountKopecks,
						timeoutMs,
						...(req.originalRrn?.trim() ? { rrn: req.originalRrn.trim() } : {}),
					},
					config: hwConfig,
				});
				const parsed = hwAgentPosResponseSchema.safeParse(rawNative);
				if (!parsed.success) {
					const msg = "Некорректный формат ответа терминала от настольного модуля.";
					this.updateStatus("communication_error", msg);
					throw new TerminalConnectionError(msg, "TERMINAL_COMMAND_FAILED");
				}
				return this.mapHwAgentResponse(parsed.data, config, req, amountKopecks);
			} catch (err: unknown) {
				if (err instanceof TerminalConnectionError) {
					throw err;
				}
				const msg =
					err instanceof Error
						? err.message
						: "Не удалось выполнить команду терминала через настольный модуль.";
				this.updateStatus("communication_error", msg);
				logger.error("[SberbankTerminalService] Native POS IPC failure:", err);
				throw new TerminalConnectionError(msg, "TERMINAL_COMMAND_FAILED");
			}
		}

		// 2. Standalone loopback hardware agent HTTP path (`127.0.0.1:4190`, `POST /api/hw/pos`).
		resolveHwAgentBaseUrl(config.hostIp, config.hostPort);
		if (!agentToken) {
			const msg =
				"Не задан токен локального агента оборудования. Укажите его в настройках рабочего места или откройте программу DENTE Desktop.";
			this.updateStatus("communication_error", msg);
			throw new TerminalConnectionError(msg, "TERMINAL_AGENT_TOKEN_MISSING");
		}

		const localAgentUrl = `http://${config.hostIp.trim()}:${config.hostPort}/api/hw/pos`;
		const controller = new AbortController();
		let timedOut = false;
		const onExternalAbort = () => controller.abort();
		if (externalAbortSignal) {
			if (externalAbortSignal.aborted) {
				throw new TerminalConnectionError(
					"Операция отменена пользователем.",
					"TERMINAL_CANCELLED",
				);
			}
			externalAbortSignal.addEventListener("abort", onExternalAbort, { once: true });
		}
		const timeoutId = setTimeout(() => {
			timedOut = true;
			controller.abort();
		}, timeoutMs);

		try {
			const res = await fetch(localAgentUrl, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"X-Dente-Agent-Token": agentToken,
				},
				body: JSON.stringify({ command: commandPayload, config: hwConfig }),
				signal: controller.signal,
			});

			if (res.ok) {
				const rawJson: unknown = await res.json();
				const parsed = hwAgentPosResponseSchema.safeParse(unwrapApiEnvelope(rawJson));
				if (!parsed.success) {
					const msg = "Некорректный формат ответа терминала от локального агента.";
					this.updateStatus("communication_error", msg);
					throw new TerminalConnectionError(msg, "TERMINAL_COMMAND_FAILED");
				}
				return this.mapHwAgentResponse(parsed.data, config, req, amountKopecks);
			}

			let errPayload: z.infer<typeof terminalErrorPayloadSchema> = {};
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

			const code =
				res.status === 401
					? "TERMINAL_AUTH_FAILED"
					: res.status === 403
						? "TERMINAL_ORIGIN_FORBIDDEN"
						: errPayload.hostCode || "TERMINAL_COMMAND_FAILED";
			const fallbackMsg =
				res.status === 401
					? "Локальный агент отклонил токен доступа. Обновите токен в настройках рабочего места."
					: res.status === 403
						? "Локальный агент заблокировал запрос с этого адреса. Проверьте разрешённые адреса."
						: `Терминал не выполнил команду (код ${res.status}).`;
			const msg = errPayload.humanMessage || errPayload.message || fallbackMsg;
			logger.warn("[SberbankTerminalService] dispatchDriverCommand returned non-OK", {
				status: res.status,
				code,
			});
			this.updateStatus("communication_error", msg);
			throw new TerminalConnectionError(msg, code);
		} catch (err: unknown) {
			if (err instanceof TerminalConnectionError) {
				throw err;
			}
			if (err instanceof Error && err.name === "AbortError") {
				if (!timedOut && externalAbortSignal?.aborted) {
					throw new TerminalConnectionError(
						"Операция отменена пользователем.",
						"TERMINAL_CANCELLED",
					);
				}
				const timeoutMsg = `Таймаут связи с локальным агентом терминала (${config.hostIp}:${config.hostPort}). Проверьте терминал и повторите проверку.`;
				this.updateStatus("communication_error", timeoutMsg);
				throw new TerminalConnectionError(timeoutMsg, "TERMINAL_UNREACHABLE");
			}

			const failureMessage = `Не удалось связаться с локальным агентом терминала (${config.hostIp}:${config.hostPort}): ${err instanceof Error ? err.message : String(err)}`;
			this.updateStatus("communication_error", failureMessage);
			logger.error("[SberbankTerminalService] dispatchDriverCommand connection failure:", err);
			throw new TerminalConnectionError(failureMessage, "TERMINAL_UNREACHABLE");
		} finally {
			clearTimeout(timeoutId);
			if (externalAbortSignal) {
				externalAbortSignal.removeEventListener("abort", onExternalAbort);
			}
		}
	}

	public cancelCurrentOperation(explicitOrgId?: string | null): void {
		const activeOrgId = resolveActiveOfflineOrgScope(explicitOrgId);
		const config = this.getConfig(activeOrgId);
		const agentToken = this.getAgentToken(activeOrgId);
		const activeOrderId = this.activeTransactionId;

		if (this.abortController) {
			this.abortController.abort();
		}
		this.updateStatus("user_cancelled", "Операция отменена пользователем.");

		if (!agentToken) {
			return;
		}

		try {
			resolveHwAgentBaseUrl(config.hostIp, config.hostPort);
		} catch (addrErr) {
			logger.warn("[SberbankTerminalService] Cancel skipped due to invalid agent address:", addrErr);
			return;
		}

		void (async () => {
			const cancelController = new AbortController();
			const timeoutId = setTimeout(() => cancelController.abort(), 2500);
			try {
				const res = await fetch(
					`http://${config.hostIp.trim()}:${config.hostPort}/api/hw/pos/cancel`,
					{
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"X-Dente-Agent-Token": agentToken,
					},
					body: JSON.stringify({
						terminalId: config.terminalId,
						activeTransactionId: activeOrderId,
					}),
					signal: cancelController.signal,
				});
				if (!res.ok) {
					let cancelMessage = "Если запрос остался на экране терминала, нажмите кнопку отмены на пинпаде.";
					try {
						const rawJson: unknown = await res.json();
						const parsed = hwAgentCancelResponseSchema.safeParse(unwrapApiEnvelope(rawJson));
						if (parsed.success && parsed.data.humanMessage?.trim()) {
							cancelMessage = parsed.data.humanMessage.trim();
						}
					} catch (parseErr) {
						logger.warn("[SberbankTerminalService] Cancel response parse failed:", parseErr);
					}
					logger.warn("[SberbankTerminalService] Cancel rejected by agent:", {
						status: res.status,
						message: cancelMessage,
					});
					this.updateStatus("user_cancelled", `Операция отменена пользователем. ${cancelMessage}`);
				}
			} catch (cancelErr) {
				logger.warn("[SberbankTerminalService] Cancel request failed:", cancelErr);
			} finally {
				clearTimeout(timeoutId);
			}
		})();
	}
}

// Global Singleton Instance
export const sberbankTerminal = new SberbankTerminalService();
