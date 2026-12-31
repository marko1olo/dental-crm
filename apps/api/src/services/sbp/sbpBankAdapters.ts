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
	/** Optional Sber QR v3 terminal/sticker identifier (`id_qr`, closed spec on developers.sber.ru). */
	readonly idQr?: string | undefined;
	readonly accountId?: string | undefined;
	/** Bank BIC for Tochka SBP Start Refund (`Data.bankCode`). Required in Tochka createRefund. */
	readonly bankCode?: string | undefined;
	/** Account identifier for Tochka SBP Start Refund (`Data.accountCode`). Required in Tochka createRefund. */
	readonly accountCode?: string | undefined;
	readonly timeoutMs?: number | undefined;
}

export interface TBankCreateQrRequest extends SbpCreateQrRequest {
	/**
	 * Optional fiscal receipt object for `POST /v2/Init` (https://developer.tbank.ru/).
	 * Nested `Receipt` is strictly excluded from SHA-256 `Token` calculation.
	 */
	readonly receipt?: Readonly<Record<string, unknown>> | undefined;
}

export interface TBankRefundRequest extends SbpRefundRequest {
	/**
	 * Optional fiscal receipt object for `POST /v2/Cancel` (https://developer.tbank.ru/).
	 * Mandatory for partial refunds when cloud KKT is connected to the T-Bank terminal.
	 * Nested `Receipt` is strictly excluded from SHA-256 `Token` calculation.
	 */
	readonly receipt?: Readonly<Record<string, unknown>> | undefined;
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
 * Shared safe JSON parser for SBP HTTP gateway responses (SSOT for `sbpBankAdapters` and `sbpQrService`).
 * Never uses silent catches or blind `res.json() as T` casts.
 */
export function parseSbpGatewayJsonText(
	rawText: string,
	contextLabel: string,
	status?: number,
): { readonly ok: true; readonly data: Record<string, unknown> } | { readonly ok: false; readonly error: string } {
	if (!rawText.trim()) {
		return { ok: true, data: {} };
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(rawText);
	} catch (parseErr) {
		const reason = parseErr instanceof Error ? parseErr.message : String(parseErr);
		logger.warn({ contextLabel, status, error: reason }, "Invalid JSON from SBP bank gateway");
		return { ok: false, error: reason };
	}
	if (!isPlainRecord(parsed)) {
		logger.warn({ contextLabel, status }, "Non-object JSON payload from SBP bank gateway");
		return { ok: false, error: "Expected JSON object payload" };
	}
	return { ok: true, data: parsed };
}

function parseStrictNonNegativeInt(raw: unknown): number | undefined {
	if (typeof raw === "number") {
		return Number.isSafeInteger(raw) && raw >= 0 ? raw : undefined;
	}
	if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
		const parsed = BigInt(raw.trim());
		if (parsed <= BigInt(Number.MAX_SAFE_INTEGER)) {
			return Number(parsed);
		}
	}
	return undefined;
}

function parseStrictSignedInt(raw: unknown): number | undefined {
	if (typeof raw === "number") {
		return Number.isSafeInteger(raw) ? raw : undefined;
	}
	if (typeof raw === "string" && /^-?\d+$/.test(raw.trim())) {
		const parsed = BigInt(raw.trim());
		if (parsed >= BigInt(Number.MIN_SAFE_INTEGER) && parsed <= BigInt(Number.MAX_SAFE_INTEGER)) {
			return Number(parsed);
		}
	}
	return undefined;
}

function isTbankResponseOk(res: { ok: boolean; data: Record<string, unknown> }): boolean {
	if (!res.ok || res.data.Success !== true) {
		return false;
	}
	if (res.data.ErrorCode !== undefined && String(res.data.ErrorCode).trim() !== "0") {
		return false;
	}
	return true;
}

/**
 * Resolves Sber Plati QR v3 endpoint path per developers.sber.ru:
 * production `https://mc.api.sberbank.ru/prod/qr/order/v3/{operation}`
 * or sandbox `https://mc.api.sberbank.ru/prod/qr/order/stub/v3/{operation}`.
 */
function resolveSberV3Endpoint(baseUrl: string, operation: "creation" | "status" | "cancel"): string {
	const base = baseUrl.replace(/\/+$/, "");
	if (/\/v3$/i.test(base)) {
		return `${base}/${operation}`;
	}
	return `${base}/prod/qr/order/v3/${operation}`;
}

function isSberV3Error(data: Record<string, unknown>): boolean {
	const topCode = typeof data.error_code === "string" ? data.error_code.trim() : "";
	if (topCode && topCode !== "0" && topCode !== "000000") {
		return true;
	}
	if (isPlainRecord(data.status)) {
		const nestedCode = typeof data.status.error_code === "string" ? data.status.error_code.trim() : "";
		if (nestedCode && nestedCode !== "0" && nestedCode !== "000000") {
			return true;
		}
	}
	return false;
}

function extractSberV3StatusAmount(data: Record<string, unknown>): number | undefined {
	if (Array.isArray(data.order_operation_params)) {
		for (const entry of data.order_operation_params) {
			if (!isPlainRecord(entry)) continue;
			const opType = typeof entry.operation_type === "string" ? entry.operation_type.trim().toUpperCase() : "";
			if (opType === "PAY") {
				const opSum = parseStrictSignedInt(entry.operation_sum);
				if (opSum !== undefined) return opSum;
			}
		}
	}
	return parseStrictSignedInt(data.order_sum);
}

function extractSberV3PayTrxId(data: Record<string, unknown>): string | undefined {
	if (typeof data.sbp_trx_id === "string" && data.sbp_trx_id.trim()) {
		return data.sbp_trx_id.trim();
	}
	if (Array.isArray(data.order_operation_params)) {
		for (const entry of data.order_operation_params) {
			if (!isPlainRecord(entry)) continue;
			const opType = typeof entry.operation_type === "string" ? entry.operation_type.trim().toUpperCase() : "";
			if (opType === "PAY") {
				if (typeof entry.operation_id === "string" && entry.operation_id.trim()) {
					return entry.operation_id.trim();
				}
				if (typeof entry.rrn === "string" && entry.rrn.trim()) {
					return entry.rrn.trim();
				}
			}
		}
	}
	return undefined;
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
		const parsed = parseSbpGatewayJsonText(rawText, url, resp.status);
		return {
			ok: resp.ok && parsed.ok,
			status: resp.status,
			data: parsed.ok ? parsed.data : {},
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
		const parsed = parseSbpGatewayJsonText(rawText, url, resp.status);
		return {
			ok: resp.ok && parsed.ok,
			status: resp.status,
			data: parsed.ok ? parsed.data : {},
		};
	} finally {
		clearTimeout(timer);
	}
}

function mapProviderStatus(raw: unknown): SbpPaymentStatus["status"] {
	const s = typeof raw === "string" ? raw.trim().toUpperCase() : "";
	// AUTHORIZED is NOT settled/captured (two-stage hold in T-Bank EACQ v2 — requires Confirm).
	// Confirmed against https://developer.tbank.ru/ and matches sbpWebhookProcessor INTERMEDIATE_PENDING_STATUSES.
	if (s === "CONFIRMED" || s === "PAID" || s === "ACWP") {
		return "paid";
	}
	if (s === "EXPIRED" || s === "DEADLINE_EXPIRED") return "expired";
	if (
		s === "CANCELED" ||
		s === "CANCELLED" ||
		s === "REVERSED" ||
		s === "REVOKED" ||
		s === "REFUNDED" ||
		s === "PARTIAL_REFUNDED"
	) {
		return "cancelled";
	}
	if (s === "REJECTED" || s === "FAILED" || s === "RJCT" || s === "DECLINED") return "failed";
	return "pending";
}

export class TBankSbpAdapter implements SbpBankAdapter {
	public readonly provider = "tbank" as const;
	private readonly cfg: SbpBankAdapterConfig;

	constructor(cfg: SbpBankAdapterConfig) {
		this.cfg = cfg;
	}

	async createDynamicQr(req: TBankCreateQrRequest): Promise<SbpQrIssued> {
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
			Amount: requireSafeKopecksNumber(req.amountKopecks, "tbank.init.amountKopecks"),
			OrderId: req.orderId,
			Description: req.purpose.slice(0, 140),
		};
		// Per https://developer.tbank.ru/, nested `Receipt` MUST NOT be included in `Token` SHA-256 signature.
		const initBody: Record<string, unknown> = {
			...initFields,
			...(req.receipt ? { Receipt: req.receipt } : {}),
			Token: computeTbankEacqToken(initFields, password),
		};
		const initRes = await postJson(`${base}/v2/Init`, initBody, {}, timeoutMs);
		if (!isTbankResponseOk(initRes)) {
			throw new Error(
				`T-Bank Init failed: ${String(initRes.data.Message || initRes.data.ErrorCode || initRes.status)}`,
			);
		}
		if (
			initRes.data.PaymentId === undefined ||
			initRes.data.PaymentId === null ||
			String(initRes.data.PaymentId).trim() === ""
		) {
			throw new Error("T-Bank Init did not return PaymentId");
		}
		const paymentId = String(initRes.data.PaymentId).trim();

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
		if (!isTbankResponseOk(qrRes)) {
			throw new Error(
				`T-Bank GetQr failed: ${String(qrRes.data.Message || qrRes.data.ErrorCode || qrRes.status)}`,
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
		if (!isTbankResponseOk(res)) {
			throw new Error(
				`T-Bank GetState failed: ${String(res.data.Message || res.data.ErrorCode || res.status)}`,
			);
		}
		if (typeof res.data.Status !== "string" || !res.data.Status.trim()) {
			throw new Error("T-Bank GetState response is missing Status");
		}
		const status = mapProviderStatus(res.data.Status);
		const parsedAmount = parseStrictSignedInt(res.data.Amount);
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

	async createRefund(req: TBankRefundRequest): Promise<SbpRefundResult> {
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
			Amount: requireSafeKopecksNumber(req.refundAmountKopecks, "tbank.cancel.refundAmountKopecks"),
		};
		// Per https://developer.tbank.ru/, partial Cancel with cloud KKT requires `Receipt`
		// in the JSON body; nested `Receipt` is excluded from SHA-256 `Token`.
		const body: Record<string, unknown> = {
			...fields,
			...(req.receipt ? { Receipt: req.receipt } : {}),
			Token: computeTbankEacqToken(fields, password),
		};
		const res = await postJson(`${base}/v2/Cancel`, body, {}, timeoutMs);
		const accepted = isTbankResponseOk(res);
		const cancelDetail =
			typeof res.data.QrCancelMessage === "string" && res.data.QrCancelMessage.trim()
				? res.data.QrCancelMessage.trim()
				: typeof res.data.Message === "string" && res.data.Message.trim()
					? res.data.Message.trim()
					: "";
		const cancelCode =
			typeof res.data.QrCancelCode === "string" && res.data.QrCancelCode.trim()
				? res.data.QrCancelCode.trim()
				: typeof res.data.ErrorCode === "string" && res.data.ErrorCode.trim() && res.data.ErrorCode.trim() !== "0"
					? res.data.ErrorCode.trim()
					: "";
		return {
			provider: "tbank",
			refundId: String(res.data.PaymentId ?? req.idempotencyKey),
			status: accepted ? "completed" : "rejected",
			refundAmountKopecks: req.refundAmountKopecks,
			message: accepted
				? "Возврат СБП выполнен в Т-Банк"
				: cancelDetail || (cancelCode ? `Код отказа ${cancelCode}` : `HTTP ${res.status}`),
		};
	}
}

/**
 * Sber Plati QR / Universal QR API v3 adapter (`https://mc.api.sberbank.ru/prod/qr/order/v3/*`).
 *
 * [ЗАКРЫТАЯ СПЕКА — https://developers.sber.ru/]
 * Public developer excerpts confirm endpoints (`/prod/qr/order/v3/{creation,status,cancel}`),
 * OAuth scopes (`order.create`, `order.status`, `order.cancel`), headers (`Authorization: Bearer`, `rquid`),
 * `rq_uid`/`rq_tm`/`member_id`/`order_number`/`order_sum`/`order_id`/`order_state`/`order_form_url`,
 * `order_operation_params`, `operation_type` (`PAY`/`REVERSE`/`REFUND`), and `cancel_operation_sum`.
 * Full mandatory/optional matrix (`id_qr`, `sbp_member_id`, exact cancel response fields, error code catalog)
 * is gated behind SberBusiness ID portal login and MUST be verified against partner PDF before live pilot.
 */
export class SberSbpAdapter implements SbpBankAdapter {
	public readonly provider = "sber" as const;
	private readonly cfg: SbpBankAdapterConfig;

	constructor(cfg: SbpBankAdapterConfig) {
		this.cfg = cfg;
	}

	private authHeaders(rqUid: string): Record<string, string> {
		return {
			rquid: rqUid,
			...(this.cfg.bearerToken ? { Authorization: `Bearer ${this.cfg.bearerToken}` } : {}),
		};
	}

	async createDynamicQr(req: SbpCreateQrRequest): Promise<SbpQrIssued> {
		const merchantId = requireConfiguredField(
			this.cfg.merchantId,
			"Сбер СБП не настроен: отсутствует merchantId.",
		);
		const rqTm = new Date().toISOString();
		const res = await postJson(
			resolveSberV3Endpoint(this.cfg.baseUrl, "creation"),
			{
				rq_uid: req.idempotencyKey,
				rq_tm: rqTm,
				order_number: req.orderId,
				order_sum: requireSafeKopecksNumber(req.amountKopecks, "sber.creation.amountKopecks"),
				currency: "643",
				description: req.purpose.slice(0, 140),
				member_id: merchantId,
				...(this.cfg.idQr?.trim() ? { id_qr: this.cfg.idQr.trim() } : {}),
			},
			this.authHeaders(req.idempotencyKey),
			this.cfg.timeoutMs ?? 8000,
		);
		if (!res.ok || isSberV3Error(res.data)) {
			throw new Error(`Sber SBP QR v3 creation error HTTP ${res.status}`);
		}
		const qrPayload = String(res.data.order_form_url ?? res.data.qrPayload ?? "");
		if (!qrPayload) {
			throw new Error("Sber SBP v3 did not return order_form_url");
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
		const rqUid = crypto.randomUUID();
		const res = await postJson(
			resolveSberV3Endpoint(this.cfg.baseUrl, "status"),
			{
				rq_uid: rqUid,
				rq_tm: new Date().toISOString(),
				order_id: req.providerOrderId,
			},
			this.authHeaders(rqUid),
			this.cfg.timeoutMs ?? 5000,
		);
		if (!res.ok || isSberV3Error(res.data)) {
			throw new Error(`Sber SBP QR v3 status error HTTP ${res.status}`);
		}
		const rawOrderState = res.data.order_state ?? res.data.status;
		if (typeof rawOrderState !== "string" || !rawOrderState.trim()) {
			throw new Error("Sber SBP QR v3 status response is missing order_state");
		}
		const status = mapProviderStatus(rawOrderState);
		const parsedAmount = extractSberV3StatusAmount(res.data);
		if (status === "paid" && (parsedAmount === undefined || parsedAmount <= 0)) {
			throw new Error(
				`Sber SBP QR v3 status returned paid state (${rawOrderState}) with missing or non-positive amount`,
			);
		}
		if (parsedAmount !== undefined && parsedAmount < 0) {
			throw new Error(`Sber SBP QR v3 status returned negative amount (${parsedAmount})`);
		}
		const providerTrxId = extractSberV3PayTrxId(res.data);
		return {
			provider: "sber",
			qrcId: req.qrcId,
			providerOrderId: req.providerOrderId,
			status,
			amountKopecks: parsedAmount ?? 0,
			...(providerTrxId ? { providerTrxId } : {}),
			...(status === "paid" ? { paidAt: new Date().toISOString() } : {}),
		};
	}

	async createRefund(req: SbpRefundRequest): Promise<SbpRefundResult> {
		const merchantId = requireConfiguredField(
			this.cfg.merchantId,
			"Сбер СБП не настроен для возвратов: отсутствует merchantId.",
		);
		const res = await postJson(
			resolveSberV3Endpoint(this.cfg.baseUrl, "cancel"),
			{
				rq_uid: req.idempotencyKey,
				rq_tm: new Date().toISOString(),
				order_id: req.providerOrderId,
				operation_id: req.originalTrxId,
				operation_type: "REFUND",
				cancel_operation_sum: requireSafeKopecksNumber(
					req.refundAmountKopecks,
					"sber.cancel.refundAmountKopecks",
				),
				member_id: merchantId,
				...(this.cfg.idQr?.trim() ? { id_qr: this.cfg.idQr.trim() } : {}),
			},
			this.authHeaders(req.idempotencyKey),
			this.cfg.timeoutMs ?? 8000,
		);
		const ok = res.ok && !isSberV3Error(res.data);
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
			amountKopecks: parseStrictNonNegativeInt(dataObj.amount) ?? 0,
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
