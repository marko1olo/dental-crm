/**
 * paymeUzAdapter.ts — Payme Business (UZ / UZS) Acquiring Adapter + soliq.uz 17-digit IKPU (W52 / H-26).
 *
 * Implements:
 * - Strict 17-digit Uzbekistan IKPU (MXIK) & `package_code` validation via `validateUzIkpu`
 * - Exact BigInt tiyin arithmetic (`1` UZS = `100` tiyin)
 * - Payme Checkout URL & Subscribe API `receipts.create` / `receipts.get` / `receipts.cancel`
 * - Merchant JSON-RPC 2.0 protocol (`CheckPerformTransaction`, `CreateTransaction`,
 *   `PerformTransaction`, `CancelTransaction`, `CheckTransaction`) with Basic Auth `timingSafeEqual`
 */

import { validateUzIkpu } from "@dental/shared";
import { timingSafeSecretEqual } from "../../utils/timingSafeSecretEqual.js";
import {
	AcquiringConfigError,
	AcquiringGatewayError,
	type AcquiringCheckStatusInput,
	type AcquiringCreateOrderInput,
	type AcquiringCreateOrderResult,
	type AcquiringHttpTransportOptions,
	type AcquiringNormalizedPaymentStatus,
	type AcquiringPaymentStatusResult,
	type AcquiringProviderAdapter,
	type AcquiringReceiptLineInput,
	type AcquiringRefundInput,
	type AcquiringRefundResult,
	type AcquiringWebhookEventType,
	type AcquiringWebhookVerifiedEvent,
	type AcquiringWebhookVerifyInput,
	AcquiringWebhookVerificationError,
	assertPositiveKopecksBigInt,
	assertReceiptLinesMatchTotal,
	type IntegrationHealthProbeResult,
	isPlainRecord,
	mapVatRateToUzPercent,
	readBigIntProp,
	readHeaderCaseInsensitive,
	readStringProp,
	safeBigIntToNumber,
	ssrfSafeAcquiringFetch,
} from "./acquiringProviderAdapter.js";

export const PAYME_DEFAULT_BASE_URL = "https://checkout.paycom.uz/api";
export const PAYME_CHECKOUT_URL = "https://checkout.paycom.uz";

export interface PaymeUzAdapterConfig {
	readonly merchantId: string;
	readonly secretKey: string;
	readonly organizationId?: string | undefined;
	readonly circuitKey?: string | undefined;
	readonly baseUrl?: string | undefined;
	readonly useReceiptsApi?: boolean | undefined;
	readonly defaultPackageCode?: string | undefined;
	readonly transport?: AcquiringHttpTransportOptions | undefined;
}

export interface PaymeFiscalDetailItem {
	readonly title: string;
	readonly price: number;
	readonly count: number;
	readonly code: string;
	readonly package_code: string;
	readonly vat_percent: number;
}

export interface PaymeFiscalDetail {
	readonly receipt_type: 0;
	readonly items: readonly PaymeFiscalDetailItem[];
}

export interface PaymeJsonRpcResponse {
	readonly jsonrpc: "2.0";
	readonly id: string | number | null;
	readonly result?: Record<string, unknown> | undefined;
	readonly error?:
		| {
				readonly code: number;
				readonly message: {
					readonly ru: string;
					readonly uz: string;
					readonly en: string;
				};
				readonly data?: string | undefined;
		  }
		| undefined;
}

/**
 * Validates and builds Payme `detail.items` for `soliq.uz` fiscalization.
 * Strictly requires 17-digit IKPU (MXIK) and non-empty `package_code` per item.
 */
export function buildPaymeFiscalDetail(params: {
	readonly lines: readonly AcquiringReceiptLineInput[];
	readonly expectedTotalTiyin: bigint;
	readonly defaultPackageCode?: string | undefined;
}): PaymeFiscalDetail {
	assertReceiptLinesMatchTotal(
		params.lines,
		params.expectedTotalTiyin,
		"payme",
	);

	const items: PaymeFiscalDetailItem[] = params.lines.map((line) => {
		const rawIkpu = line.ikpuCode17?.trim() ?? "";
		const ikpuCheck = validateUzIkpu(rawIkpu);
		if (!ikpuCheck.valid) {
			throw new AcquiringGatewayError(
				"payme",
				"ACQUIRING_FISCAL_INVARIANT_ERROR",
				ikpuCheck.reason ??
					`Позиция "${line.name}" требует корректный 17-значный код ИКПУ (MXIK) для soliq.uz.`,
				400,
			);
		}
		const pkgCode =
			line.packageCode?.trim() || params.defaultPackageCode?.trim() || "";
		if (!pkgCode) {
			throw new AcquiringGatewayError(
				"payme",
				"ACQUIRING_FISCAL_INVARIANT_ERROR",
				`Позиция "${line.name}" требует код упаковки (package_code) для фискализации soliq.uz.`,
				400,
			);
		}

		return {
			title: line.name.slice(0, 128),
			price: safeBigIntToNumber(line.unitPriceKopecks, "payme.item.price"),
			count: safeBigIntToNumber(line.quantity, "payme.item.count"),
			code: ikpuCheck.normalized,
			package_code: pkgCode,
			vat_percent: mapVatRateToUzPercent(line.vatRate, "payme"),
		};
	});

	return {
		receipt_type: 0,
		items,
	};
}

export function verifyPaymeBasicAuth(
	headers: Readonly<Record<string, string | string[] | undefined>>,
	secretKey: string,
): boolean {
	if (!secretKey.trim()) return false;
	const authHeader = readHeaderCaseInsensitive(headers, "authorization");
	if (!authHeader || !/^Basic\s+/i.test(authHeader)) return false;
	const rawB64 = authHeader.replace(/^Basic\s+/i, "").trim();
	if (!rawB64 || !/^[A-Za-z0-9+/]*={0,2}$/.test(rawB64)) {
		return false;
	}
	const decoded = Buffer.from(rawB64, "base64").toString("utf8");
	const colonIdx = decoded.indexOf(":");
	if (colonIdx === -1) return false;
	const login = decoded.slice(0, colonIdx);
	const pass = decoded.slice(colonIdx + 1);
	if (login !== "Paycom") return false;

	return timingSafeSecretEqual(pass, secretKey.trim());
}

function mapPaymeStateToNormalized(
	state: number | undefined,
): AcquiringNormalizedPaymentStatus {
	switch (state) {
		case 2:
		case 4:
			return "succeeded";
		case -1:
		case -2:
			return "refunded";
		case 1:
			return "waiting_for_capture";
		default:
			return "pending";
	}
}

export class PaymeUzAdapter implements AcquiringProviderAdapter {
	public readonly providerCode = "payme" as const;
	private readonly config: PaymeUzAdapterConfig;
	private readonly baseUrl: string;

	constructor(config: PaymeUzAdapterConfig) {
		if (!config.merchantId.trim() || !config.secretKey.trim()) {
			throw new AcquiringConfigError(
				"payme",
				"Payme не настроен: отсутствуют merchantId или secretKey.",
			);
		}
		this.config = config;
		this.baseUrl = (config.baseUrl?.trim() || PAYME_DEFAULT_BASE_URL).replace(
			/\/+$/,
			"",
		);
	}

	private async callSubscribeJsonRpc(
		organizationId: string,
		rpcMethod: string,
		params: Record<string, unknown>,
	): Promise<Record<string, unknown>> {
		const res = await ssrfSafeAcquiringFetch(
			"payme",
			this.config.circuitKey?.trim() || `acquiring:${organizationId}:payme`,
			this.baseUrl,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"X-Auth": `${this.config.merchantId.trim()}:${this.config.secretKey.trim()}`,
					Accept: "application/json",
				},
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: Date.now(),
					method: rpcMethod,
					params,
				}),
			},
			this.config.transport,
		);

		if (!res.ok) {
			throw new AcquiringGatewayError(
				"payme",
				"ACQUIRING_HTTP_ERROR",
				`Ошибка Payme API HTTP ${res.status}`,
				res.status >= 400 && res.status < 500 ? res.status : 502,
			);
		}
		if (isPlainRecord(res.data.error)) {
			const errMsg =
				readStringProp(res.data.error, "message") ??
				"Ошибка Payme JSON-RPC.";
			throw new AcquiringGatewayError(
				"payme",
				"ACQUIRING_HTTP_ERROR",
				errMsg,
				400,
			);
		}

		return isPlainRecord(res.data.result) ? res.data.result : res.data;
	}

	async createPaymentLink(
		input: AcquiringCreateOrderInput,
	): Promise<AcquiringCreateOrderResult> {
		assertPositiveKopecksBigInt(input.amountKopecks, "amountKopecks");
		const detail = buildPaymeFiscalDetail({
			lines: input.receiptLines,
			expectedTotalTiyin: input.amountKopecks,
			defaultPackageCode: this.config.defaultPackageCode,
		});

		const amountTiyinNum = safeBigIntToNumber(
			input.amountKopecks,
			"payme.amountTiyin",
		);
		let providerPaymentId = input.orderNumber;
		let confirmationUrl = "";

		if (this.config.useReceiptsApi) {
			const res = await this.callSubscribeJsonRpc(
				input.organizationId,
				"receipts.create",
				{
					amount: amountTiyinNum,
					account: {
						order_id: input.orderNumber,
						organization_id: input.organizationId,
					},
					detail,
					description: input.description.slice(0, 140),
				},
			);
			const receiptObj = isPlainRecord(res.receipt) ? res.receipt : res;
			const receiptId = readStringProp(receiptObj, "_id");
			if (!receiptId) {
				throw new AcquiringGatewayError(
					"payme",
					"ACQUIRING_INVALID_RESPONSE",
					"Payme receipts.create не вернул _id чека.",
					502,
				);
			}
			providerPaymentId = receiptId;
			confirmationUrl = `${PAYME_CHECKOUT_URL}/${encodeURIComponent(receiptId)}`;
		} else {
			const encodedParams = Buffer.from(
				`m=${this.config.merchantId.trim()};ac.order_id=${input.orderNumber};ac.organization_id=${input.organizationId};a=${input.amountKopecks.toString()};c=${input.returnUrl}`,
				"utf8",
			).toString("base64");
			confirmationUrl = `${PAYME_CHECKOUT_URL}/${encodedParams}`;
		}

		return {
			providerCode: "payme",
			providerPaymentId,
			orderNumber: input.orderNumber,
			confirmationUrl,
			fiscalReceiptTransmittedToProvider: true,
			rawProviderStatus: "created",
		};
	}

	async checkPaymentStatus(
		input: AcquiringCheckStatusInput,
	): Promise<AcquiringPaymentStatusResult> {
		const res = await this.callSubscribeJsonRpc(
			input.organizationId,
			"receipts.get",
			{ id: input.providerPaymentId },
		);
		const receipt = isPlainRecord(res.receipt) ? res.receipt : res;
		const stateNum =
			typeof receipt.state === "number" ? receipt.state : undefined;
		const status = mapPaymeStateToNormalized(stateNum);
		const parsedAmountTiyin = readBigIntProp(receipt, "amount");
		if (parsedAmountTiyin === undefined) {
			throw new AcquiringGatewayError(
				"payme",
				"ACQUIRING_INVALID_RESPONSE",
				`Payme receipts.get вернул state ${stateNum !== undefined ? String(stateNum) : "unknown"} с отсутствующей или некорректной суммой amount.`,
				502,
			);
		}
		const requiresAmount =
			status === "succeeded" ||
			status === "waiting_for_capture" ||
			status === "refunded";
		if (parsedAmountTiyin < 0n || (requiresAmount && parsedAmountTiyin === 0n)) {
			throw new AcquiringGatewayError(
				"payme",
				"ACQUIRING_INVALID_RESPONSE",
				`Payme receipts.get вернул state ${stateNum !== undefined ? String(stateNum) : "unknown"} с неположительной или отрицательной суммой amount (${parsedAmountTiyin.toString()}).`,
				502,
			);
		}
		const amountTiyin = parsedAmountTiyin;

		return {
			providerCode: "payme",
			providerPaymentId: input.providerPaymentId,
			status,
			paidKopecks: amountTiyin,
			rawStatus: stateNum !== undefined ? String(stateNum) : "unknown",
		};
	}

	async refundPayment(
		input: AcquiringRefundInput,
	): Promise<AcquiringRefundResult> {
		assertPositiveKopecksBigInt(input.refundKopecks, "refundKopecks");
		if (
			input.originalAmountKopecks !== undefined &&
			input.refundKopecks < input.originalAmountKopecks
		) {
			throw new AcquiringGatewayError(
				"payme",
				"ACQUIRING_FISCAL_INVARIANT_ERROR",
				"Payme Subscribe API (receipts.cancel) поддерживает только полную отмену чека. Частичный возврат отклонён.",
				422,
			);
		}
		const res = await this.callSubscribeJsonRpc(
			input.organizationId,
			"receipts.cancel",
			{ id: input.providerPaymentId },
		);
		const receipt = isPlainRecord(res.receipt) ? res.receipt : res;
		const stateNum = typeof receipt.state === "number" ? receipt.state : undefined;
		const accepted = stateNum === 50 || stateNum === -1 || stateNum === -2;
		const pending = stateNum === 21;

		return {
			providerCode: "payme",
			providerRefundId:
				readStringProp(receipt, "_id") ?? input.providerPaymentId,
			status: accepted ? "succeeded" : pending ? "pending" : "rejected",
			refundKopecks: input.refundKopecks,
			fiscalReceiptTransmittedToProvider: true,
			message: accepted
				? "Отмена/возврат чека в Payme подтверждены."
				: pending
					? "Чек поставлен в очередь отмены Payme."
					: "Payme отклонил отмену чека.",
		};
	}

	/**
	 * Parses & verifies incoming Payme Merchant JSON-RPC 2.0 callback:
	 * (`CheckPerformTransaction`, `CreateTransaction`, `PerformTransaction`,
	 * `CancelTransaction`, `CheckTransaction`).
	 */
	async verifyAndParseWebhook(
		input: AcquiringWebhookVerifyInput,
	): Promise<AcquiringWebhookVerifiedEvent> {
		if (!verifyPaymeBasicAuth(input.headers, this.config.secretKey)) {
			throw new AcquiringWebhookVerificationError(
				"payme",
				"Неверная Basic Auth авторизация Payme.",
				401,
			);
		}

		const method = readStringProp(input.parsedBody, "method") ?? "";
		const params = isPlainRecord(input.parsedBody.params)
			? input.parsedBody.params
			: undefined;
		if (!method || !params) {
			throw new AcquiringWebhookVerificationError(
				"payme",
				"Некорректный JSON-RPC запрос Payme.",
				401,
				"ACQUIRING_INVALID_RESPONSE",
			);
		}

		const account = isPlainRecord(params.account) ? params.account : undefined;
		const accountOrgId = account
			? readStringProp(account, "organization_id")
			: undefined;
		if (
			input.expectedOrganizationId &&
			accountOrgId &&
			accountOrgId !== input.expectedOrganizationId
		) {
			throw new AcquiringWebhookVerificationError(
				"payme",
				"Транзакция Payme принадлежит другой организации.",
				403,
			);
		}

		const orderId = account ? readStringProp(account, "order_id") : undefined;
		const paymeTxId = readStringProp(params, "id");
		const providerPaymentId = paymeTxId || orderId || "";
		if (!providerPaymentId) {
			throw new AcquiringWebhookVerificationError(
				"payme",
				"Отсутствует идентификатор заказа или транзакции Payme.",
				401,
				"ACQUIRING_INVALID_RESPONSE",
			);
		}

		let eventType: AcquiringWebhookEventType;
		switch (method) {
			case "CheckPerformTransaction":
			case "CreateTransaction":
				eventType = "waiting_for_capture";
				break;
			case "PerformTransaction":
				eventType = "succeeded";
				break;
			case "CancelTransaction":
				eventType = "refunded";
				break;
			case "CheckTransaction":
				eventType = "waiting_for_capture";
				break;
			default:
				throw new AcquiringWebhookVerificationError(
					"payme",
					`Неподдерживаемый метод Payme JSON-RPC: ${method}.`,
					401,
					"ACQUIRING_INVALID_RESPONSE",
				);
		}

		const hasAmountField = Object.prototype.hasOwnProperty.call(params, "amount");
		const parsedAmountTiyin = readBigIntProp(params, "amount");
		const requiresPositiveAmount =
			method !== "CancelTransaction" && method !== "CheckTransaction";
		if (requiresPositiveAmount) {
			if (parsedAmountTiyin === undefined || parsedAmountTiyin <= 0n) {
				throw new AcquiringWebhookVerificationError(
					"payme",
					"Отсутствует или некорректна сумма (тиыны) в Payme JSON-RPC.",
					401,
					"ACQUIRING_AMOUNT_MISMATCH",
				);
			}
		} else if (
			hasAmountField &&
			params.amount !== undefined &&
			(parsedAmountTiyin === undefined || parsedAmountTiyin < 0n)
		) {
			throw new AcquiringWebhookVerificationError(
				"payme",
				"Некорректная сумма (тиыны) в Payme JSON-RPC.",
				401,
				"ACQUIRING_AMOUNT_MISMATCH",
			);
		}
		const amountTiyin = parsedAmountTiyin ?? 0n;

		// По официальной спеке Payme Merchant API (developer.help.paycom.uz), входящий
		// CancelTransaction содержит только { id, reason }; поле cancel_time возвращает наш сервер.
		// Отмена транзакции в Payme 1:1 по params.id.
		const providerRefundId =
			eventType === "refunded" && paymeTxId ? paymeTxId : undefined;

		return {
			providerCode: "payme",
			providerPaymentId,
			...(providerRefundId ? { providerRefundId } : {}),
			...(orderId ? { orderNumber: orderId } : {}),
			eventType,
			amountKopecks: amountTiyin > 0n ? amountTiyin : 0n,
			...(eventType === "refunded" && amountTiyin > 0n
				? { refundedKopecks: amountTiyin }
				: {}),
			...(accountOrgId ? { organizationId: accountOrgId } : {}),
			occurredAtIso: new Date().toISOString(),
			rawStatus: method,
		};
	}

	buildMerchantJsonRpcReply(params: {
		readonly rpcId: string | number | null;
		readonly method: string;
		readonly txId?: string | undefined;
		readonly state?: number | undefined;
		readonly detail?: PaymeFiscalDetail | undefined;
		readonly nowMs?: number | undefined;
	}): PaymeJsonRpcResponse {
		const ts = params.nowMs ?? Date.now();
		switch (params.method) {
			case "CheckPerformTransaction":
				return {
					jsonrpc: "2.0",
					id: params.rpcId,
					result: {
						allow: true,
						...(params.detail ? { detail: params.detail } : {}),
					},
				};
			case "CreateTransaction":
				return {
					jsonrpc: "2.0",
					id: params.rpcId,
					result: {
						create_time: ts,
						transaction: params.txId ?? "",
						state: params.state ?? 1,
					},
				};
			case "PerformTransaction":
				return {
					jsonrpc: "2.0",
					id: params.rpcId,
					result: {
						transaction: params.txId ?? "",
						perform_time: ts,
						state: params.state ?? 2,
					},
				};
			case "CancelTransaction":
				return {
					jsonrpc: "2.0",
					id: params.rpcId,
					result: {
						transaction: params.txId ?? "",
						cancel_time: ts,
						state: params.state ?? -1,
					},
				};
			case "CheckTransaction":
				return {
					jsonrpc: "2.0",
					id: params.rpcId,
					result: {
						create_time: ts,
						perform_time: params.state === 2 ? ts : 0,
						cancel_time: (params.state ?? 0) < 0 ? ts : 0,
						transaction: params.txId ?? "",
						state: params.state ?? 1,
					},
				};
			default:
				return {
					jsonrpc: "2.0",
					id: params.rpcId,
					error: {
						code: -32601,
						message: {
							ru: "Метод не найден",
							uz: "Metod topilmadi",
							en: "Method not found",
						},
					},
				};
		}
	}

	async healthProbe(organizationId?: string): Promise<IntegrationHealthProbeResult> {
		const startedAt = Date.now();
		const orgScope = organizationId?.trim() || this.config.organizationId?.trim() || "default";
		try {
			const res = await ssrfSafeAcquiringFetch(
				"payme",
				this.config.circuitKey?.trim() || `acquiring:probe:${orgScope}:payme`,
				this.baseUrl,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"X-Auth": `${this.config.merchantId.trim()}:${this.config.secretKey.trim()}`,
					},
					body: JSON.stringify({
						jsonrpc: "2.0",
						id: 1,
						method: "receipts.check",
						params: { id: "probe" },
					}),
				},
				this.config.transport,
			);
			if (!res.ok) {
				return {
					ok: false,
					latencyMs: Math.max(0, Date.now() - startedAt),
					humanMessageRu:
						res.status === 401 || res.status === 403
							? "Payme отклонил ключ доступа"
							: "Payme API временно недоступен",
					errorCode:
						res.status === 401 || res.status === 403
							? "ACQUIRING_AUTH_REJECTED"
							: "ACQUIRING_HTTP_ERROR",
				};
			}
			return {
				ok: true,
				latencyMs: Math.max(0, Date.now() - startedAt),
				humanMessageRu: "Связь с Payme работает",
			};
		} catch (err: unknown) {
			return {
				ok: false,
				latencyMs: Math.max(0, Date.now() - startedAt),
				humanMessageRu: "Не удалось подключиться к Payme API",
				errorCode:
					err instanceof AcquiringGatewayError ? err.code : "ACQUIRING_HTTP_ERROR",
			};
		}
	}
}
