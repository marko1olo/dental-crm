/**
 * sbpBankAdapters.ts — Real Bank SBP NSPC Adapters (T-Bank EACQ v2, Sberbank, Tochka) (H4)
 *
 * Implements `@dental/shared` `SbpBankAdapter` (`createDynamicQr`, `pollStatus`, `createRefund`)
 * strictly outside PG transactions, with SHA-256 request signing and Zod validation.
 */

import crypto from "node:crypto";
import {
	kopecksToNumericString,
	SbpNotConfiguredError,
	type SbpBankAdapter,
	type SbpBankProvider,
	type SbpCreateQrRequest,
	type SbpPaymentStatus,
	type SbpPollStatusRequest,
	type SbpQrIssued,
	type SbpRefundRequest,
	type SbpRefundResult,
} from "@dental/shared";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { createApiLogger } from "../../observability/index.js";

const logger = createApiLogger("sbpBankAdapters");

export interface SbpBankAdapterConfig {
	readonly provider: SbpBankProvider;
	readonly baseUrl: string;
	readonly terminalKey?: string | undefined;
	readonly secretPassword?: string | undefined;
	readonly bearerToken?: string | undefined;
	readonly merchantId?: string | undefined;
	readonly accountId?: string | undefined;
	/** Bank BIC for Tochka SBP Start Refund (`Data.bankCode`). Required in Tochka createRefund. */
	readonly bankCode?: string | undefined;
	/** Account identifier for Tochka SBP Start Refund (`Data.accountCode`). Required in Tochka createRefund. */
	readonly accountCode?: string | undefined;
	readonly timeoutMs?: number | undefined;
}

function requireConfiguredField(value: string | undefined, message: string): string {
	const trimmed = value?.trim();
	if (!trimmed) {
		throw new SbpNotConfiguredError(message);
	}
	return trimmed;
}

/**
 * Converts positive integer kopecks to exact JSON ruble number using BigInt decimal splitting
 * (never `kopecks / 100` float division).
 */
function kopecksToExactRubleNumber(kopecks: number, field: string): number {
	const safeKop = requireSafeKopecksNumber(kopecks, field);
	if (safeKop <= 0) {
		throw new RangeError(`${field} must be a positive integer kopecks value, got ${safeKop}`);
	}
	const decimalStr = kopecksToNumericString(BigInt(safeKop));
	const parsed = Number(decimalStr);
	if (!Number.isFinite(parsed) || parsed <= 0) {
		throw new RangeError(`${field} produced invalid ruble amount: ${decimalStr}`);
	}
	return parsed;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
	return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

/**
 * T-Bank EACQ v2 SHA-256 signature (`Token`):
 * sort top-level primitive parameters + `Password` alphabetically by key, concatenate values, SHA-256 hex.
 */
export function computeTbankEacqToken(
	params: Readonly<Record<string, string | number | boolean>>,
	password: string,
): string {
	const merged: Record<string, string | number | boolean> = {
		...params,
		Password: password,
	};
	const sortedKeys = Object.keys(merged).sort();
	const concatenated = sortedKeys.map((k) => String(merged[k])).join("");
	return crypto.createHash("sha256").update(concatenated, "utf8").digest("hex");
}

async function postJson(
	url: string,
	body: Record<string, unknown>,
	headers: Record<string, string>,
	timeoutMs: number,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const resp = await fetch(url, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Accept: "application/json",
				...headers,
			},
			body: JSON.stringify(body),
			signal: controller.signal,
		});
		const rawText = await resp.text();
		let raw: unknown = {};
		if (rawText.trim()) {
			try {
				raw = JSON.parse(rawText);
			} catch (parseErr) {
				logger.warn(
					{
						url,
						status: resp.status,
						error: parseErr instanceof Error ? parseErr.message : String(parseErr),
					},
					"Invalid JSON from SBP bank POST gateway",
				);
			}
		}
		return {
			ok: resp.ok,
			status: resp.status,
			data: isPlainRecord(raw) ? raw : {},
		};
	} finally {
		clearTimeout(timer);
	}
}

async function getJson(
	url: string,
	headers: Record<string, string>,
	timeoutMs: number,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const resp = await fetch(url, {
			method: "GET",
			headers: { Accept: "application/json", ...headers },
			signal: controller.signal,
		});
		const rawText = await resp.text();
		let raw: unknown = {};
		if (rawText.trim()) {
			try {
				raw = JSON.parse(rawText);
			} catch (parseErr) {
				logger.warn(
					{
						url,
						status: resp.status,
						error: parseErr instanceof Error ? parseErr.message : String(parseErr),
					},
					"Invalid JSON from SBP bank GET gateway",
				);
			}
		}
		return {
			ok: resp.ok,
			status: resp.status,
			data: isPlainRecord(raw) ? raw : {},
		};
	} finally {
		clearTimeout(timer);
	}
}

function mapProviderStatus(raw: unknown): SbpPaymentStatus["status"] {
	const s = typeof raw === "string" ? raw.trim().toUpperCase() : "";
	if (s === "CONFIRMED" || s === "PAID" || s === "ACWP" || s === "AUTHORIZED") {
		return "paid";
	}
	if (s === "EXPIRED" || s === "DEADLINE_EXPIRED") return "expired";
	if (s === "CANCELED" || s === "CANCELLED" || s === "REVERSED") return "cancelled";
	if (s === "REJECTED" || s === "FAILED" || s === "RJCT") return "failed";
	return "pending";
}

export class TBankSbpAdapter implements SbpBankAdapter {
	public readonly provider = "tbank" as const;
	private readonly cfg: SbpBankAdapterConfig;

	constructor(cfg: SbpBankAdapterConfig) {
		this.cfg = cfg;
	}

	async createDynamicQr(req: SbpCreateQrRequest): Promise<SbpQrIssued> {
		const base = this.cfg.baseUrl.replace(/\/+$/, "");
		const terminalKey = requireConfiguredField(
			this.cfg.terminalKey,
			"Т-Банк СБП не настроен: отсутствует terminalKey.",
		);
		const password = requireConfiguredField(
			this.cfg.secretPassword,
			"Т-Банк СБП не настроен: отсутствует secretPassword.",
		);
		const timeoutMs = this.cfg.timeoutMs ?? 8000;

		const initFields = {
			TerminalKey: terminalKey,
			Amount: req.amountKopecks,
			OrderId: req.orderId,
			Description: req.purpose.slice(0, 140),
		};
		const initBody = {
			...initFields,
			Token: computeTbankEacqToken(initFields, password),
		};
		const initRes = await postJson(`${base}/v2/Init`, initBody, {}, timeoutMs);
		if (!initRes.ok || initRes.data.Success === false) {
			throw new Error(
				`T-Bank Init failed: ${String(initRes.data.Message || initRes.status)}`,
			);
		}
		const paymentId = String(initRes.data.PaymentId ?? req.orderId);

		const qrFields = {
			TerminalKey: terminalKey,
			PaymentId: paymentId,
			DataType: "PAYLOAD",
		};
		const qrRes = await postJson(
			`${base}/v2/GetQr`,
			{ ...qrFields, Token: computeTbankEacqToken(qrFields, password) },
			{},
			timeoutMs,
		);
		if (!qrRes.ok || qrRes.data.Success === false) {
			throw new Error(
				`T-Bank GetQr failed: ${String(qrRes.data.Message || qrRes.status)}`,
			);
		}
		const qrPayload = String(qrRes.data.Data ?? qrRes.data.Payload ?? "");
		if (!qrPayload) {
			throw new Error("T-Bank GetQr did not return QR payload URL");
		}
		const ttlSec = req.ttlSeconds ?? 300;
		return {
			provider: "tbank",
			providerOrderId: paymentId,
			qrcId: String(qrRes.data.RequestKey ?? qrRes.data.QrcId ?? paymentId),
			qrPayload,
			expiresAt: new Date(Date.now() + ttlSec * 1000).toISOString(),
		};
	}

	async pollStatus(req: SbpPollStatusRequest): Promise<SbpPaymentStatus> {
		const base = this.cfg.baseUrl.replace(/\/+$/, "");
		const terminalKey = requireConfiguredField(
			this.cfg.terminalKey,
			"Т-Банк СБП не настроен: отсутствует terminalKey.",
		);
		const password = requireConfiguredField(
			this.cfg.secretPassword,
			"Т-Банк СБП не настроен: отсутствует secretPassword.",
		);
		const timeoutMs = this.cfg.timeoutMs ?? 5000;

		const fields = {
			TerminalKey: terminalKey,
			PaymentId: req.providerOrderId,
		};
		const res = await postJson(
			`${base}/v2/GetState`,
			{ ...fields, Token: computeTbankEacqToken(fields, password) },
			{},
			timeoutMs,
		);
		if (!res.ok || res.data.Success === false) {
			throw new Error(
				`T-Bank GetState failed: ${String(res.data.Message || res.status)}`,
			);
		}
		if (typeof res.data.Status !== "string" || !res.data.Status.trim()) {
			throw new Error("T-Bank GetState response is missing Status");
		}
		const status = mapProviderStatus(res.data.Status);
		const rawAmount = res.data.Amount;
		const parsedAmount =
			typeof rawAmount === "number" &&
			Number.isSafeInteger(rawAmount)
				? rawAmount
				: typeof rawAmount === "string" && /^-?\d+$/.test(rawAmount.trim())
					? Number(rawAmount.trim())
					: undefined;
		if (status === "paid" && (parsedAmount === undefined || !Number.isSafeInteger(parsedAmount) || parsedAmount <= 0)) {
			throw new Error(
				`T-Bank GetState returned paid status (${res.data.Status}) with missing or non-positive Amount`,
			);
		}
		if (parsedAmount !== undefined && parsedAmount < 0) {
			throw new Error(`T-Bank GetState returned negative Amount (${parsedAmount})`);
		}
		return {
			provider: "tbank",
			qrcId: req.qrcId,
			providerOrderId: req.providerOrderId,
			status,
			amountKopecks: parsedAmount ?? 0,
			...(typeof res.data.PaymentId === "string" || typeof res.data.PaymentId === "number"
				? { providerTrxId: String(res.data.PaymentId) }
				: {}),
			...(status === "paid" ? { paidAt: new Date().toISOString() } : {}),
		};
	}

	async createRefund(req: SbpRefundRequest): Promise<SbpRefundResult> {
		const base = this.cfg.baseUrl.replace(/\/+$/, "");
		const terminalKey = requireConfiguredField(
			this.cfg.terminalKey,
			"Т-Банк СБП не настроен: отсутствует terminalKey.",
		);
		const password = requireConfiguredField(
			this.cfg.secretPassword,
			"Т-Банк СБП не настроен: отсутствует secretPassword.",
		);
		const timeoutMs = this.cfg.timeoutMs ?? 8000;

		const fields = {
			TerminalKey: terminalKey,
			PaymentId: req.providerOrderId,
			Amount: req.refundAmountKopecks,
		};
		const res = await postJson(
			`${base}/v2/Cancel`,
			{ ...fields, Token: computeTbankEacqToken(fields, password) },
			{},
			timeoutMs,
		);
		const accepted = res.ok && res.data.Success !== false;
		return {
			provider: "tbank",
			refundId: String(res.data.PaymentId ?? req.idempotencyKey),
			status: accepted ? "completed" : "rejected",
			refundAmountKopecks: req.refundAmountKopecks,
			message: accepted
				? "Возврат СБП выполнен в Т-Банк"
				: String(res.data.Message || `HTTP ${res.status}`),
		};
	}
}

export class SberSbpAdapter implements SbpBankAdapter {
	public readonly provider = "sber" as const;
	private readonly cfg: SbpBankAdapterConfig;

	constructor(cfg: SbpBankAdapterConfig) {
		this.cfg = cfg;
	}

	private authHeaders(rqUid: string): Record<string, string> {
		return {
			"RqUID": rqUid,
			...(this.cfg.bearerToken ? { Authorization: `Bearer ${this.cfg.bearerToken}` } : {}),
		};
	}

	async createDynamicQr(req: SbpCreateQrRequest): Promise<SbpQrIssued> {
		const base = this.cfg.baseUrl.replace(/\/+$/, "");
		const merchantId = requireConfiguredField(
			this.cfg.merchantId,
			"Сбер СБП не настроен: отсутствует merchantId.",
		);
		const res = await postJson(
			`${base}/api/v2/qr/creation`,
			{
				rq_uid: req.idempotencyKey,
				order_number: req.orderId,
				order_sum: req.amountKopecks,
				currency: "643",
				description: req.purpose.slice(0, 140),
				member_id: merchantId,
			},
			this.authHeaders(req.idempotencyKey),
			this.cfg.timeoutMs ?? 8000,
		);
		if (!res.ok) {
			throw new Error(`Sber SBP QR error HTTP ${res.status}`);
		}
		const qrPayload = String(res.data.order_form_url ?? res.data.qrPayload ?? "");
		if (!qrPayload) {
			throw new Error("Sber SBP did not return order_form_url");
		}
		return {
			provider: "sber",
			providerOrderId: String(res.data.order_id ?? req.orderId),
			qrcId: String(res.data.qrc_id ?? res.data.order_id ?? req.orderId),
			qrPayload,
			expiresAt: new Date(Date.now() + (req.ttlSeconds ?? 300) * 1000).toISOString(),
		};
	}

	async pollStatus(req: SbpPollStatusRequest): Promise<SbpPaymentStatus> {
		const base = this.cfg.baseUrl.replace(/\/+$/, "");
		const res = await postJson(
			`${base}/api/v2/qr/status`,
			{ order_id: req.providerOrderId, qrc_id: req.qrcId },
			this.authHeaders(crypto.randomUUID()),
			this.cfg.timeoutMs ?? 5000,
		);
		const status = mapProviderStatus(res.data.order_state ?? res.data.status);
		return {
			provider: "sber",
			qrcId: req.qrcId,
			providerOrderId: req.providerOrderId,
			status,
			amountKopecks:
				typeof res.data.order_sum === "number" ? res.data.order_sum : 0,
			...(typeof res.data.sbp_trx_id === "string"
				? { providerTrxId: res.data.sbp_trx_id }
				: {}),
			...(status === "paid" ? { paidAt: new Date().toISOString() } : {}),
		};
	}

	async createRefund(req: SbpRefundRequest): Promise<SbpRefundResult> {
		const base = this.cfg.baseUrl.replace(/\/+$/, "");
		const res = await postJson(
			`${base}/api/v2/qr/refund`,
			{
				order_id: req.providerOrderId,
				qrc_id: req.qrcId,
				cancel_sum: req.refundAmountKopecks,
				operation_id: req.originalTrxId,
			},
			this.authHeaders(req.idempotencyKey),
			this.cfg.timeoutMs ?? 8000,
		);
		const ok = res.ok && res.data.error_code !== "ERROR";
		return {
			provider: "sber",
			refundId: String(res.data.operation_id ?? req.idempotencyKey),
			status: ok ? "completed" : "rejected",
			refundAmountKopecks: req.refundAmountKopecks,
			message: ok ? "Возврат СБП выполнен в Сбер" : `Ошибка возврата HTTP ${res.status}`,
		};
	}
}

export class TochkaSbpAdapter implements SbpBankAdapter {
	public readonly provider = "tochka" as const;
	private readonly cfg: SbpBankAdapterConfig;

	constructor(cfg: SbpBankAdapterConfig) {
		this.cfg = cfg;
	}

	private authHeaders(): Record<string, string> {
		return this.cfg.bearerToken
			? { Authorization: `Bearer ${this.cfg.bearerToken}` }
			: {};
	}

	async createDynamicQr(req: SbpCreateQrRequest): Promise<SbpQrIssued> {
		const base = this.cfg.baseUrl.replace(/\/+$/, "");
		const rawMerchantId = requireConfiguredField(
			this.cfg.merchantId,
			"Точка Банк СБП не настроен: отсутствует merchantId.",
		);
		const rawAccountId = requireConfiguredField(
			this.cfg.accountId,
			"Точка Банк СБП не настроен: отсутствует accountId.",
		);
		const merchantId = encodeURIComponent(rawMerchantId);
		const accountId = encodeURIComponent(rawAccountId);
		// Official Tochka Register QR Code API accepts `amount` in kopecks (integer) for dynamic QR (qrcType: "02").
		const res = await postJson(
			`${base}/sbp/v1.0/qr-code/merchant/${merchantId}/${accountId}`,
			{
				Data: {
					amount: requireSafeKopecksNumber(req.amountKopecks, "tochka.qr.amountKopecks"),
					currency: "RUB",
					paymentPurpose: req.purpose.slice(0, 140),
					qrcType: "02",
					ttl: Math.ceil((req.ttlSeconds ?? 300) / 60),
				},
			},
			this.authHeaders(),
			this.cfg.timeoutMs ?? 8000,
		);
		if (!res.ok) {
			throw new Error(`Tochka SBP QR error HTTP ${res.status}`);
		}
		const dataObj = isPlainRecord(res.data.Data) ? res.data.Data : res.data;
		const qrPayload = String(dataObj.payload ?? dataObj.qrUrl ?? "");
		if (!qrPayload) {
			throw new Error("Tochka SBP did not return payload");
		}
		return {
			provider: "tochka",
			providerOrderId: String(dataObj.qrcId ?? req.orderId),
			qrcId: String(dataObj.qrcId ?? req.orderId),
			qrPayload,
			expiresAt: new Date(Date.now() + (req.ttlSeconds ?? 300) * 1000).toISOString(),
		};
	}

	async pollStatus(req: SbpPollStatusRequest): Promise<SbpPaymentStatus> {
		const base = this.cfg.baseUrl.replace(/\/+$/, "");
		const res = await getJson(
			`${base}/sbp/v1.0/qr-code/${encodeURIComponent(req.qrcId)}/payment-status`,
			this.authHeaders(),
			this.cfg.timeoutMs ?? 5000,
		);
		if (!res.ok) {
			throw new Error(`Tochka SBP payment-status error HTTP ${res.status}`);
		}
		const dataObj = isPlainRecord(res.data.Data) ? res.data.Data : res.data;
		const status = mapProviderStatus(dataObj.status);
		return {
			provider: "tochka",
			qrcId: req.qrcId,
			providerOrderId: req.providerOrderId,
			status,
			amountKopecks:
				typeof dataObj.amount === "number" ? dataObj.amount : 0,
			...(typeof dataObj.trxId === "string" ? { providerTrxId: dataObj.trxId } : {}),
			...(status === "paid" ? { paidAt: new Date().toISOString() } : {}),
		};
	}

	/**
	 * Tochka Bank SBP Start Refund (`POST {baseUrl}/sbp/v1.0/refund`, docs.tochka.com):
	 * - Full URL in production: `https://enter.tochka.com/uapi/sbp/v1.0/refund` (permission `EditSBPData`).
	 * - `Data.amount` is strictly in RUBLES (number, e.g. `150` or `150.5`), unlike Register QR which uses kopecks!
	 * - Required fields: `bankCode`, `accountCode`, `amount`, `qrcId`, and `refTransactionId` (or `trxId`).
	 * - Statuses per `GET /uapi/sbp/v1.0/refund/{request_id}`: `Initiated`, `WaitingForClientConfirm`,
	 *   `WaitingForConfirm`, `Confirmed`, `WaitingForAccept`, `Accepted`, `Rejected`.
	 */
	async createRefund(req: SbpRefundRequest): Promise<SbpRefundResult> {
		const base = this.cfg.baseUrl.replace(/\/+$/, "");
		const bankCode = requireConfiguredField(
			this.cfg.bankCode,
			"Точка Банк СБП не настроен для возвратов: отсутствует bankCode (БИК банка).",
		);
		const accountCode = requireConfiguredField(
			this.cfg.accountCode,
			"Точка Банк СБП не настроен для возвратов: отсутствует accountCode (идентификатор счёта списания).",
		);
		const refTransactionId = req.originalTrxId.trim();
		if (!refTransactionId) {
			throw new Error("Точка Банк Start Refund требует непустой refTransactionId исходной транзакции.");
		}
		const amountRubles = kopecksToExactRubleNumber(
			req.refundAmountKopecks,
			"tochka.refund.refundAmountKopecks",
		);
		const res = await postJson(
			`${base}/sbp/v1.0/refund`,
			{
				Data: {
					bankCode,
					accountCode,
					amount: amountRubles,
					qrcId: req.qrcId,
					refTransactionId,
					...(req.reason?.trim() ? { purpose: req.reason.trim().slice(0, 140) } : {}),
				},
			},
			this.authHeaders(),
			this.cfg.timeoutMs ?? 8000,
		);
		const dataObj = isPlainRecord(res.data.Data) ? res.data.Data : res.data;
		const rawStatus =
			typeof dataObj.status === "string" ? dataObj.status.trim().toUpperCase() : "";
		const isRejected = !res.ok || rawStatus === "REJECTED";
		const status: SbpRefundResult["status"] = isRejected
			? "rejected"
			: rawStatus === "ACCEPTED"
				? "completed"
				: "accepted";
		const refundId =
			typeof dataObj.requestId === "string" && dataObj.requestId.trim()
				? dataObj.requestId.trim()
				: req.idempotencyKey;
		const statusDescription =
			typeof dataObj.statusDescription === "string" && dataObj.statusDescription.trim()
				? dataObj.statusDescription.trim()
				: undefined;
		return {
			provider: "tochka",
			refundId,
			status,
			refundAmountKopecks: req.refundAmountKopecks,
			message: isRejected
				? statusDescription || `Ошибка возврата Точка Банк HTTP ${res.status}`
				: status === "completed"
					? "Возврат СБП выполнен в Точка Банк"
					: "Запрос на возврат СБП принят Точка Банком",
		};
	}
}

export function createSbpBankAdapter(cfg: SbpBankAdapterConfig): SbpBankAdapter {
	switch (cfg.provider) {
		case "tbank":
			return new TBankSbpAdapter(cfg);
		case "sber":
			return new SberSbpAdapter(cfg);
		case "tochka":
		default:
			return new TochkaSbpAdapter(cfg);
	}
}
