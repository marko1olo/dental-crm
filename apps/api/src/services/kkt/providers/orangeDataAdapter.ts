/**
 * orangeDataAdapter.ts — OrangeData API v2 Cloud KKT Adapter (mTLS + RSA-SHA256 X-Signature, WebTruth 2026).
 *
 * Official protocol references:
 * - Production base URL: `https://api.orangedata.ru:12003`
 * - Test/sandbox base URL: `https://apip.orangedata.ru:2443`
 * - Official SDK repositories: https://github.com/orangedata-official
 * - Docs (Ferma / OrangeData API v2): https://ofd.ru/baza-znaniy/api-v2-orange-data
 * - Endpoints:
 *   * `POST /api/v2/documents/` -> `201 Created` (queued), `409 Conflict` (duplicate id — idempotent!)
 *   * `GET /api/v2/documents/{inn}/status/{id}` -> `202 Accepted` (empty body, processing), `200 OK` (processed)
 * - Security (zero third-party npm packages, pure `node:crypto` + `node:https`):
 *   * Client mTLS certificate (`cert`, `key`, optional `passphrase`, optional `ca`, `rejectUnauthorized: true`)
 *   * `X-Signature`: Base64 RSA-SHA256 signature computed over the exact UTF-8 `rawBody` buffer
 * - VAT codes (`tax`, FFD 1.2 effective 01.01.2026):
 *   * `1` = 22% (or 20% ONLY when root `useTax20: true`)
 *   * `2` = 10%
 *   * `3` = 22/122 (or 20/120 ONLY when root `useTax20: true`)
 *   * `4` = 10/110
 *   * `5` = 0%
 *   * `6` = Без НДС (ст. 149)
 *   * `7` = 5%
 *   * `8` = 7%
 *   * `9` = 5/105
 *   * `10` = 7/107
 * - `checkClose.payments[].type`: `1` cash, `2` electronic/card/SBP, `14` advance/prepayment, `15` credit, `16` counter provision.
 * - `checkClose.taxationSystem`: `0` OSN, `1` USN income, `2` USN income-expense, `4` ESHN, `5` Patent.
 * - `content.type`: `1` income, `2` income_return, `3` expense, `4` expense_return.
 */

import crypto from "node:crypto";
import https from "node:https";
import {
	buildFfd12Tag2000MarkingPayload,
	parseChestnyZnakDataMatrix,
} from "@dental/shared";
import {
	type CanonicalHamiltonVatRate,
	HamiltonInvariantError,
	splitMixedVatReceiptBigInt,
} from "@dental/shared/finance";
import { validateExternalHttpUrl } from "../../../ai/c1c4/ssrfEgressGuard.js";
import { outboundCircuitBreakerRegistry } from "../../../lib/outboundCircuitBreaker.js";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import {
	CloudKktGatewayError,
	cloudKktTaxSystemSchema,
	type CloudKktDispatchResult,
	type CloudKktErrorCode,
	type CloudKktHealthProbeResult,
	type CloudKktHttpResponse,
	type CloudKktHttpTransportOptions,
	type CloudKktMeasure,
	type CloudKktPaymentMethod,
	type CloudKktPaymentSubject,
	type CloudKktReceiptInput,
	type CloudKktStatusResult,
	type CloudKktTaxSystem,
	type ICloudKktProviderAdapter,
	isPlainRecord,
	kopecksToJsonRubleNumber,
	readStringProp,
	resolveTag1054Code,
	resolveTag1212Code,
	resolveTag1214Code,
	resolveTag2108Code,
} from "./cloudKktTypes.js";

const logger = createApiLogger("orangeDataAdapter");

export const ORANGE_DATA_PROVIDER_CODE = "orange_data" as const;
export type OrangeDataProviderCode = typeof ORANGE_DATA_PROVIDER_CODE;

export const ORANGE_DATA_DEFAULT_BASE_URL = "https://api.orangedata.ru:12003";
export const ORANGE_DATA_TEST_BASE_URL = "https://apip.orangedata.ru:2443";

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 1024 * 1024;

export interface OrangeDataAdapterConfig {
	readonly companyInn: string;
	readonly clientCertPem: string;
	readonly clientKeyPem: string;
	readonly clientKeyPassphrase?: string | undefined;
	readonly signaturePrivateKeyPem: string;
	readonly signatureKeyPassphrase?: string | undefined;
	readonly caCertPem?: string | undefined;
	readonly group?: string | undefined;
	readonly baseUrl?: string | undefined;
	readonly transport?: CloudKktHttpTransportOptions | undefined;
	readonly clock?: (() => number) | undefined;
}

export class OrangeDataGatewayError extends CloudKktGatewayError {
	override readonly providerCode: OrangeDataProviderCode =
		ORANGE_DATA_PROVIDER_CODE;

	constructor(code: CloudKktErrorCode, message: string, statusCode = 502) {
		super(ORANGE_DATA_PROVIDER_CODE, code, message, statusCode);
		this.name = "OrangeDataGatewayError";
	}
}

export class OrangeDataConfigError extends OrangeDataGatewayError {
	constructor(message: string) {
		super("CLOUD_KKT_NOT_CONFIGURED", message, 501);
		this.name = "OrangeDataConfigError";
	}
}

export interface OrangeDataDispatchResult
	extends Omit<CloudKktDispatchResult, "providerCode"> {
	readonly providerCode: OrangeDataProviderCode;
	readonly idempotentDuplicate?: boolean | undefined;
}

export interface OrangeDataStatusResult
	extends Omit<CloudKktStatusResult, "providerCode"> {
	readonly providerCode: OrangeDataProviderCode;
}

export interface OrangeDataHealthProbeResult
	extends Omit<CloudKktHealthProbeResult, "providerCode"> {
	readonly providerCode: OrangeDataProviderCode;
	readonly certExpiresAt?: string | undefined;
	readonly certDaysRemaining?: number | undefined;
	readonly warningRu?: string | undefined;
}

const ORANGE_DATA_CERT_WARNING_DAYS = 30;
const MS_PER_DAY = 86_400_000;

function formatRussianDaysWord(days: number): string {
	const abs = Math.abs(Math.trunc(days));
	const mod100 = abs % 100;
	if (mod100 >= 11 && mod100 <= 14) return "дней";
	const mod10 = abs % 10;
	if (mod10 === 1) return "день";
	if (mod10 >= 2 && mod10 <= 4) return "дня";
	return "дней";
}

function formatUtcDateRu(ms: number): string {
	return new Intl.DateTimeFormat("ru-RU", {
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		timeZone: "UTC",
	}).format(new Date(ms));
}

export interface OrangeDataTaxMapping {
	readonly taxCode: number;
	readonly requiresUseTax20: boolean;
	readonly omitTaxSum: boolean;
}

/**
 * Maps canonical Hamilton VAT rate to OrangeData API v2 `tax` code (effective 01.01.2026).
 * Since 01.01.2026 codes `1` and `3` default to 22% / 22/122; legacy 20% / 20/120 requires
 * root `useTax20: true` and cannot be mixed with 22% / 22/122 in the same receipt.
 */
export function mapVatRateToOrangeDataTax(
	vatRate: CanonicalHamiltonVatRate,
): OrangeDataTaxMapping {
	switch (vatRate) {
		case "vat22":
			return { taxCode: 1, requiresUseTax20: false, omitTaxSum: false };
		case "vat20":
			return { taxCode: 1, requiresUseTax20: true, omitTaxSum: false };
		case "vat10":
			return { taxCode: 2, requiresUseTax20: false, omitTaxSum: false };
		case "vat22_122":
			return { taxCode: 3, requiresUseTax20: false, omitTaxSum: false };
		case "vat20_120":
			return { taxCode: 3, requiresUseTax20: true, omitTaxSum: false };
		case "vat10_110":
			return { taxCode: 4, requiresUseTax20: false, omitTaxSum: false };
		case "vat0":
			return { taxCode: 5, requiresUseTax20: false, omitTaxSum: true };
		case "none":
			return { taxCode: 6, requiresUseTax20: false, omitTaxSum: true };
		case "vat5":
			return { taxCode: 7, requiresUseTax20: false, omitTaxSum: false };
		case "vat7":
			return { taxCode: 8, requiresUseTax20: false, omitTaxSum: false };
		case "vat5_105":
			return { taxCode: 9, requiresUseTax20: false, omitTaxSum: false };
		case "vat7_107":
			return { taxCode: 10, requiresUseTax20: false, omitTaxSum: false };
		case "vat12":
		case "vat12_112":
		default:
			throw new OrangeDataGatewayError(
				"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
				`OrangeData (РФ) не поддерживает ставку НДС "${String(vatRate)}".`,
				400,
			);
	}
}

export function mapTaxSystemToOrangeData(taxSystem: CloudKktTaxSystem): number {
	switch (taxSystem) {
		case "osn":
			return 0;
		case "usn_income":
			return 1;
		case "usn_income_expense":
			return 2;
		case "eshn":
			return 4;
		case "patent":
			return 5;
	}
}

export function signOrangeDataBodyBase64(
	rawBody: Buffer,
	privateKeyPem: string,
	passphrase?: string | undefined,
): string {
	return crypto
		.sign(
			"RSA-SHA256",
			rawBody,
			passphrase
				? { key: privateKeyPem, passphrase }
				: { key: privateKeyPem },
		)
		.toString("base64");
}

function resolveTag2000Base64(markingCode: string | null | undefined): string | undefined {
	if (!markingCode || markingCode.trim().length === 0) return undefined;
	const parsed = parseChestnyZnakDataMatrix(markingCode);
	if (parsed.isValid && parsed.gtin && parsed.serialNumber) {
		const payload = buildFfd12Tag2000MarkingPayload({
			rawDataMatrix: markingCode,
			gtin: parsed.gtin,
			serialNumber: parsed.serialNumber,
			cryptoKey: parsed.cryptoKey,
			cryptoTail: parsed.cryptoTail,
		});
		return Buffer.from(payload.tag1163_markingCode, "utf8").toString("base64");
	}
	return Buffer.from(markingCode.trim(), "utf8").toString("base64");
}

function extractOrangeDataErrors(data: Record<string, unknown>): string | undefined {
	const rawErrors = data.errors;
	if (Array.isArray(rawErrors)) {
		const messages = rawErrors
			.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
			.map((item) => item.trim());
		if (messages.length > 0) {
			return messages.join("; ");
		}
	}
	return readStringProp(data, "message") ?? readStringProp(data, "error");
}

function performMtlsHttpsRequest(params: {
	readonly url: URL;
	readonly method: "GET" | "POST";
	readonly headers: Readonly<Record<string, string>>;
	readonly bodyBuffer?: Buffer | undefined;
	readonly certPem: string;
	readonly keyPem: string;
	readonly keyPassphrase?: string | undefined;
	readonly caPem?: string | undefined;
	readonly timeoutMs: number;
	readonly signal: AbortSignal;
}): Promise<CloudKktHttpResponse> {
	return new Promise<CloudKktHttpResponse>((resolve, reject) => {
		if (params.signal.aborted) {
			reject(new Error("OrangeData mTLS request aborted before send"));
			return;
		}

		const requestOptions: https.RequestOptions = {
			protocol: params.url.protocol,
			hostname: params.url.hostname,
			port: params.url.port ? Number(params.url.port) : 443,
			path: `${params.url.pathname}${params.url.search}`,
			method: params.method,
			headers: { ...params.headers },
			cert: params.certPem,
			key: params.keyPem,
			...(params.keyPassphrase ? { passphrase: params.keyPassphrase } : {}),
			...(params.caPem ? { ca: params.caPem } : {}),
			rejectUnauthorized: true,
			timeout: params.timeoutMs,
		};

		let settled = false;
		const finishReject = (err: Error) => {
			if (settled) return;
			settled = true;
			params.signal.removeEventListener("abort", onAbort);
			reject(err);
		};
		const finishResolve = (res: CloudKktHttpResponse) => {
			if (settled) return;
			settled = true;
			params.signal.removeEventListener("abort", onAbort);
			resolve(res);
		};

		const req = https.request(requestOptions, (res) => {
			const chunks: Buffer[] = [];
			let totalBytes = 0;

			res.on("data", (chunk: Buffer | string) => {
				const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
				totalBytes += buf.length;
				if (totalBytes > MAX_RESPONSE_BYTES) {
					req.destroy();
					finishReject(
						new OrangeDataGatewayError(
							"CLOUD_KKT_INVALID_RESPONSE",
							"Ответ OrangeData превысил допустимый размер 1 МБ.",
							502,
						),
					);
					return;
				}
				chunks.push(buf);
			});

			res.on("end", () => {
				const status = res.statusCode ?? 0;
				const rawText = Buffer.concat(chunks).toString("utf8");
				let data: Record<string, unknown> = {};
				if (rawText.trim().length > 0) {
					try {
						const decoded: unknown = JSON.parse(rawText);
						if (isPlainRecord(decoded)) {
							data = decoded;
						}
					} catch (err: unknown) {
						logger.warn(
							{ status, err: safeLogError(err) },
							"Non-JSON response received from OrangeData API v2",
						);
					}
				}
				finishResolve({
					ok: status >= 200 && status < 300,
					status,
					data,
					rawText,
				});
			});

			res.on("error", (err) => finishReject(err));
		});

		const onAbort = () => {
			req.destroy(new Error("OrangeData mTLS request aborted"));
		};
		params.signal.addEventListener("abort", onAbort, { once: true });

		req.on("timeout", () => {
			req.destroy(new Error(`OrangeData mTLS request timed out after ${params.timeoutMs}ms`));
		});
		req.on("error", (err) => finishReject(err));

		if (params.bodyBuffer && params.bodyBuffer.length > 0) {
			req.write(params.bodyBuffer);
		}
		req.end();
	});
}

function allocateOrangeDataReceipt(input: CloudKktReceiptInput) {
	if (!input.customerContact || input.customerContact.trim().length === 0) {
		throw new OrangeDataGatewayError(
			"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
			"Не указан контакт покупателя (телефон или email) для OrangeData.",
			400,
		);
	}
	if (!cloudKktTaxSystemSchema.safeParse(input.taxSystem).success) {
		throw new OrangeDataGatewayError(
			"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
			`OrangeData не поддерживает систему налогообложения "${String(input.taxSystem)}".`,
			400,
		);
	}
	try {
		const metaByLineId = new Map<
			string,
			{
				readonly paymentSubject: CloudKktPaymentSubject;
				readonly paymentMethod: CloudKktPaymentMethod;
				readonly measure: CloudKktMeasure;
				readonly markingCode?: string | null | undefined;
			}
		>();
		for (const item of input.items) {
			metaByLineId.set(item.lineId, {
				paymentSubject: item.paymentSubject ?? "service",
				paymentMethod: item.paymentMethod ?? "full_payment",
				measure: item.measure ?? "piece",
				markingCode: item.markingCode,
			});
		}

		const split = splitMixedVatReceiptBigInt({
			items: input.items.map((item) => ({
				lineId: item.lineId,
				name: item.name,
				unitPriceKopecks: item.unitPriceKopecks,
				quantity: item.quantity,
				...(item.lineDiscountKopecks !== undefined
					? { lineDiscountKopecks: item.lineDiscountKopecks }
					: {}),
				...(item.allowCheckDiscount !== undefined
					? { allowCheckDiscount: item.allowCheckDiscount }
					: {}),
				vatRate: item.vatRate,
				...(item.isMedicalArt149 !== undefined
					? { isMedicalArt149: item.isMedicalArt149 }
					: {}),
			})),
			...(input.globalDiscountKopecks !== undefined
				? { globalDiscountKopecks: input.globalDiscountKopecks }
				: {}),
			...(input.loyaltyBonusKopecks !== undefined
				? { loyaltyBonusKopecks: input.loyaltyBonusKopecks }
				: {}),
			...(input.partialPaymentTargetKopecks !== undefined
				? { partialPaymentTargetKopecks: input.partialPaymentTargetKopecks }
				: {}),
			tenders: input.tenders,
		});

		const lines = split.lines.map((line) => {
			const meta = metaByLineId.get(line.sourceLineId);
			const paymentSubject: CloudKktPaymentSubject = meta?.paymentSubject ?? "service";
			const paymentMethod: CloudKktPaymentMethod = meta?.paymentMethod ?? "full_payment";
			const measure: CloudKktMeasure = meta?.measure ?? "piece";
			const tag2000MarkingBase64 = resolveTag2000Base64(meta?.markingCode);
			return {
				...line,
				paymentSubject,
				paymentMethod,
				measure,
				tag1212: resolveTag1212Code(paymentSubject),
				tag1214: resolveTag1214Code(paymentMethod),
				tag2108: resolveTag2108Code(measure),
				...(tag2000MarkingBase64 ? { tag2000MarkingBase64 } : {}),
			};
		});

		return {
			lines,
			totalNetKopecks: split.totalNetKopecks,
			tenders: split.tenders,
			ffd12Summary: split.ffd12Summary,
			tag1054: resolveTag1054Code(input.operationType),
		};
	} catch (err: unknown) {
		if (err instanceof OrangeDataGatewayError) throw err;
		if (err instanceof HamiltonInvariantError || err instanceof RangeError) {
			throw new OrangeDataGatewayError(
				"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
				err.message,
				400,
			);
		}
		throw new OrangeDataGatewayError(
			"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
			err instanceof Error ? err.message : "Ошибка расчёта позиций кассового чека.",
			400,
		);
	}
}

export class OrangeDataAdapter implements ICloudKktProviderAdapter {
	readonly providerCode = ORANGE_DATA_PROVIDER_CODE;
	private readonly baseUrl: string;
	private readonly clock: () => number;
	private readonly certExpiresAtMs: number | null;
	private readonly certExpiresAtIso: string | null;

	constructor(private readonly config: OrangeDataAdapterConfig) {
		if (!config.companyInn.trim()) {
			throw new OrangeDataConfigError(
				"OrangeData требует ИНН организации (companyInn).",
			);
		}
		if (!config.clientCertPem.trim() || !config.clientKeyPem.trim()) {
			throw new OrangeDataConfigError(
				"OrangeData требует mTLS клиентский сертификат (clientCertPem) и приватный ключ (clientKeyPem).",
			);
		}
		if (!config.signaturePrivateKeyPem.trim()) {
			throw new OrangeDataConfigError(
				"OrangeData требует приватный ключ RSA для заголовка X-Signature (signaturePrivateKeyPem).",
			);
		}
		this.clock = config.clock ?? Date.now;
		try {
			const x509 = new crypto.X509Certificate(config.clientCertPem);
			const expiresAtMs = Date.parse(x509.validTo);
			const nowMs = this.clock();
			if (Number.isFinite(expiresAtMs) && expiresAtMs <= nowMs) {
				throw new OrangeDataConfigError(
					`Срок действия клиентского сертификата OrangeData истёк (${x509.validTo}). Обновите сертификат в настройках облачной кассы.`,
				);
			}
			this.certExpiresAtMs = Number.isFinite(expiresAtMs) ? expiresAtMs : null;
			this.certExpiresAtIso = Number.isFinite(expiresAtMs)
				? new Date(expiresAtMs).toISOString()
				: null;
		} catch (err: unknown) {
			if (err instanceof OrangeDataConfigError) throw err;
			throw new OrangeDataConfigError(
				"Не удалось прочитать клиентский сертификат OrangeData. Проверьте формат файла сертификата в настройках облачной кассы.",
			);
		}
		this.baseUrl = (config.baseUrl?.trim() || ORANGE_DATA_DEFAULT_BASE_URL).replace(
			/\/+$/,
			"",
		);
	}

	private async sendMtls(params: {
		readonly circuitKey: string;
		readonly method: "GET" | "POST";
		readonly path: string;
		readonly bodyBuffer?: Buffer | undefined;
		readonly extraHeaders?: Readonly<Record<string, string>> | undefined;
	}): Promise<CloudKktHttpResponse> {
		const rawUrl = `${this.baseUrl}${params.path}`;
		const urlCheck = await validateExternalHttpUrl(rawUrl, {
			allowPrivateLan: this.config.transport?.allowTestLoopback === true,
			explicitAllowedHosts: this.config.transport?.explicitAllowedHosts,
		});
		if (!urlCheck.valid || !urlCheck.normalizedUrl) {
			throw new OrangeDataGatewayError(
				"CLOUD_KKT_SSRF_BLOCKED",
				urlCheck.error ?? "Адрес облачной кассы OrangeData заблокирован политикой безопасности.",
				403,
			);
		}
		const parsedUrl = new URL(urlCheck.normalizedUrl);
		if (parsedUrl.protocol !== "https:") {
			throw new OrangeDataGatewayError(
				"CLOUD_KKT_SSRF_BLOCKED",
				"OrangeData API v2 работает строго по HTTPS с взаимной проверкой сертификатов (mTLS).",
				403,
			);
		}

		const timeoutMs = Math.max(
			500,
			this.config.transport?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
		);
		const headers: Record<string, string> = {
			Accept: "application/json",
			...(params.extraHeaders ?? {}),
		};
		if (params.bodyBuffer) {
			headers["Content-Length"] = String(params.bodyBuffer.length);
		}

		return outboundCircuitBreakerRegistry.execute<CloudKktHttpResponse>(
			params.circuitKey,
			async (breakerSignal) => {
				const timeoutController = new AbortController();
				const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
				const combinedSignal =
					typeof AbortSignal.any === "function"
						? AbortSignal.any([breakerSignal, timeoutController.signal])
						: timeoutController.signal;
				try {
					return await performMtlsHttpsRequest({
						url: parsedUrl,
						method: params.method,
						headers,
						bodyBuffer: params.bodyBuffer,
						certPem: this.config.clientCertPem,
						keyPem: this.config.clientKeyPem,
						keyPassphrase: this.config.clientKeyPassphrase,
						caPem: this.config.caCertPem,
						timeoutMs,
						signal: combinedSignal,
					});
				} finally {
					clearTimeout(timer);
				}
			},
			{
				requestTimeoutMs: timeoutMs,
				...this.config.transport?.circuitBreakerOptions,
				classifyResultFailure: (res) =>
					res.status >= 500 || res.status === 429
						? {
								failed: true,
								reason: `OrangeData HTTP ${res.status}`,
								statusCode: res.status,
							}
						: null,
			},
		);
	}

	async createReceipt(
		input: CloudKktReceiptInput,
	): Promise<OrangeDataDispatchResult> {
		const allocated = allocateOrangeDataReceipt(input);
		const nowIso = new Date(this.clock()).toISOString();

		let sawVat20Legacy = false;
		let sawVat22Current = false;

		const positions = allocated.lines.map((line) => {
			const taxMap = mapVatRateToOrangeDataTax(line.vatRate);
			if (taxMap.requiresUseTax20) {
				sawVat20Legacy = true;
			} else if (taxMap.taxCode === 1 || taxMap.taxCode === 3) {
				sawVat22Current = true;
			}

			// OrangeData computes line total as quantity * price; fold line-level discount cleanly
			const qtyBig = line.quantity > 0n ? line.quantity : 1n;
			const exactDivisible = line.netKopecks % qtyBig === 0n;
			const outQty = exactDivisible ? Number(qtyBig) : 1;
			const outPriceKopecks = exactDivisible
				? line.netKopecks / qtyBig
				: line.netKopecks;

			return {
				text: line.name.slice(0, 128),
				quantity: outQty,
				price: kopecksToJsonRubleNumber(outPriceKopecks),
				tax: taxMap.taxCode,
				...(!taxMap.omitTaxSum
					? { taxSum: kopecksToJsonRubleNumber(line.vatAmountKopecks) }
					: {}),
				paymentMethodType: line.tag1214,
				paymentSubjectType: line.tag1212,
				unitOfMeasurement: line.tag2108,
				...(line.tag2000MarkingBase64
					? { nomenclatureCode: line.tag2000MarkingBase64 }
					: {}),
			};
		});

		if (sawVat20Legacy && sawVat22Current) {
			throw new OrangeDataGatewayError(
				"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
				"OrangeData не позволяет смешивать ставки НДС 20% и 22% в одном чеке (флаг useTax20 действует на весь документ).",
				400,
			);
		}

		const payments: Array<{ type: number; amount: number }> = [];
		const electronicKopecks =
			allocated.tenders.cardKopecks + allocated.tenders.sbpKopecks;
		if (allocated.tenders.cashKopecks > 0n) {
			payments.push({
				type: 1,
				amount: kopecksToJsonRubleNumber(allocated.tenders.cashKopecks),
			});
		}
		if (electronicKopecks > 0n) {
			payments.push({
				type: 2,
				amount: kopecksToJsonRubleNumber(electronicKopecks),
			});
		}
		if (allocated.tenders.advanceKopecks > 0n) {
			payments.push({
				type: 14,
				amount: kopecksToJsonRubleNumber(allocated.tenders.advanceKopecks),
			});
		}
		if (allocated.tenders.creditKopecks > 0n) {
			payments.push({
				type: 15,
				amount: kopecksToJsonRubleNumber(allocated.tenders.creditKopecks),
			});
		}
		if (payments.length === 0) {
			payments.push({
				type: 2,
				amount: kopecksToJsonRubleNumber(allocated.totalNetKopecks),
			});
		}

		const docId = input.externalRequestId.trim().slice(0, 64);
		const payload: Record<string, unknown> = {
			id: docId,
			inn: (input.companyInn.trim() || this.config.companyInn.trim()),
			group: this.config.group?.trim() || "Main",
			...(sawVat20Legacy ? { useTax20: true } : {}),
			content: {
				type: allocated.tag1054,
				customerContact: input.customerContact,
				...(input.customerName ? { customer: input.customerName } : {}),
				...(input.customerInn ? { customerINN: input.customerInn } : {}),
				...(input.cashierName ? { cashier: input.cashierName } : {}),
				...(input.cashierInn ? { cashierINN: input.cashierInn } : {}),
				...(input.paymentPlace ? { paymentPlace: input.paymentPlace } : {}),
				...(input.additionalAttribute1192
					? { additionalAttribute: input.additionalAttribute1192.slice(0, 16) }
					: {}),
				positions,
				checkClose: {
					payments,
					taxationSystem: mapTaxSystemToOrangeData(input.taxSystem),
				},
			},
		};

		const rawBodyBuffer = Buffer.from(JSON.stringify(payload), "utf8");
		const signature = signOrangeDataBodyBase64(
			rawBodyBuffer,
			this.config.signaturePrivateKeyPem,
			this.config.signatureKeyPassphrase,
		);

		const res = await this.sendMtls({
			circuitKey: `cloud_kkt:${input.organizationId}:orange_data`,
			method: "POST",
			path: "/api/v2/documents/",
			bodyBuffer: rawBodyBuffer,
			extraHeaders: {
				"Content-Type": "application/json; charset=utf-8",
				"X-Signature": signature,
			},
		});

		if (res.status === 409) {
			return {
				providerCode: this.providerCode,
				success: true,
				status: "pending",
				idempotentDuplicate: true,
				externalRequestId: input.externalRequestId,
				providerReceiptId: docId,
				receiptIssuedAt: nowIso,
				totalNetKopecks: allocated.totalNetKopecks,
				vatTotals: allocated.ffd12Summary.tag1115_vatTotals,
				withoutVatArt149Kopecks:
					allocated.ffd12Summary.tag1105_withoutVatBaseKopecks,
			};
		}

		if (res.status !== 201 && !res.ok) {
			return {
				providerCode: this.providerCode,
				success: false,
				status: "failed",
				externalRequestId: input.externalRequestId,
				receiptIssuedAt: nowIso,
				totalNetKopecks: allocated.totalNetKopecks,
				vatTotals: allocated.ffd12Summary.tag1115_vatTotals,
				withoutVatArt149Kopecks:
					allocated.ffd12Summary.tag1105_withoutVatBaseKopecks,
				errorCode: `ORANGE_DATA_HTTP_${res.status}`,
				errorMessage:
					extractOrangeDataErrors(res.data) ??
					`OrangeData отклонил документ (HTTP ${res.status}).`,
			};
		}

		return {
			providerCode: this.providerCode,
			success: true,
			status: "pending",
			externalRequestId: input.externalRequestId,
			providerReceiptId: docId,
			receiptIssuedAt: nowIso,
			totalNetKopecks: allocated.totalNetKopecks,
			vatTotals: allocated.ffd12Summary.tag1115_vatTotals,
			withoutVatArt149Kopecks:
				allocated.ffd12Summary.tag1105_withoutVatBaseKopecks,
		};
	}

	async getReceiptStatus(
		providerReceiptId: string,
		companyInnOverride?: string,
	): Promise<OrangeDataStatusResult> {
		const inn = (companyInnOverride?.trim() || this.config.companyInn.trim());
		const docId = providerReceiptId.trim();
		const res = await this.sendMtls({
			circuitKey: "cloud_kkt:orange_data:status",
			method: "GET",
			path: `/api/v2/documents/${encodeURIComponent(inn)}/status/${encodeURIComponent(docId)}`,
		});

		if (res.status === 202) {
			return {
				providerCode: this.providerCode,
				providerReceiptId: docId,
				status: "pending",
			};
		}

		if (res.status !== 200) {
			return {
				providerCode: this.providerCode,
				providerReceiptId: docId,
				status: "failed",
				errorMessage:
					extractOrangeDataErrors(res.data) ??
					`OrangeData status HTTP ${res.status}.`,
			};
		}

		const fnSerial =
			readStringProp(res.data, "fsNumber") ??
			readStringProp(res.data, "fnNumber");
		const fiscalDocumentNumber = readStringProp(res.data, "documentNumber");
		const fiscalSign = readStringProp(res.data, "fp");
		const processedAt = readStringProp(res.data, "processedAt");
		const hasFiscalData = Boolean(fnSerial && fiscalDocumentNumber && fiscalSign);

		return {
			providerCode: this.providerCode,
			providerReceiptId: docId,
			status: hasFiscalData ? "printed" : "pending",
			...(fnSerial ? { fnSerial } : {}),
			...(fiscalDocumentNumber ? { fiscalDocumentNumber } : {}),
			...(fiscalSign ? { fiscalSign } : {}),
			...(processedAt ? { receiptIssuedAt: processedAt } : {}),
		};
	}

	private evaluateCertExpiry(nowMs: number): {
		readonly expired: boolean;
		readonly certExpiresAt?: string | undefined;
		readonly certDaysRemaining?: number | undefined;
		readonly warningRu?: string | undefined;
	} {
		if (this.certExpiresAtMs === null || this.certExpiresAtIso === null) {
			return { expired: false };
		}
		const remainingMs = this.certExpiresAtMs - nowMs;
		const certDaysRemaining = Math.floor(remainingMs / MS_PER_DAY);
		const dateRu = formatUtcDateRu(this.certExpiresAtMs);
		if (remainingMs <= 0) {
			return {
				expired: true,
				certExpiresAt: this.certExpiresAtIso,
				certDaysRemaining,
				warningRu: `Срок действия сертификата OrangeData истёк (${dateRu}). Обновите его в настройках облачной кассы.`,
			};
		}
		if (certDaysRemaining <= ORANGE_DATA_CERT_WARNING_DAYS) {
			const warningRu =
				certDaysRemaining === 0
					? `Сертификат OrangeData истекает сегодня (${dateRu}). Обновите его в настройках облачной кассы.`
					: `Сертификат OrangeData истекает через ${certDaysRemaining} ${formatRussianDaysWord(certDaysRemaining)} (${dateRu}). Обновите его в настройках облачной кассы.`;
			return {
				expired: false,
				certExpiresAt: this.certExpiresAtIso,
				certDaysRemaining,
				warningRu,
			};
		}
		return {
			expired: false,
			certExpiresAt: this.certExpiresAtIso,
			certDaysRemaining,
		};
	}

	async healthProbe(): Promise<OrangeDataHealthProbeResult> {
		const startedAt = this.clock();
		const certInfo = this.evaluateCertExpiry(startedAt);
		const certMeta = {
			...(certInfo.certExpiresAt !== undefined
				? { certExpiresAt: certInfo.certExpiresAt }
				: {}),
			...(certInfo.certDaysRemaining !== undefined
				? { certDaysRemaining: certInfo.certDaysRemaining }
				: {}),
			...(certInfo.warningRu !== undefined
				? { warningRu: certInfo.warningRu }
				: {}),
		};
		if (certInfo.expired) {
			return {
				providerCode: this.providerCode,
				ok: false,
				latencyMs: 0,
				humanMessageRu:
					certInfo.warningRu ??
					"Срок действия клиентского сертификата OrangeData истёк. Обновите его в настройках облачной кассы.",
				errorCode: "CERT_EXPIRED",
				...certMeta,
			};
		}
		try {
			const res = await this.sendMtls({
				circuitKey: "cloud_kkt:orange_data:probe",
				method: "GET",
				path: `/api/v2/documents/${encodeURIComponent(this.config.companyInn.trim())}/status/health-probe-nonexistent`,
			});
			const ok = res.status === 200 || res.status === 202 || res.status === 404;
			return {
				providerCode: this.providerCode,
				ok,
				latencyMs: Math.max(0, this.clock() - startedAt),
				humanMessageRu: ok
					? certInfo.warningRu
						? `Связь с OrangeData работает. ${certInfo.warningRu}`
						: "Связь и клиентский сертификат OrangeData проверены."
					: `OrangeData отклонил проверку связи (HTTP ${res.status}).`,
				...(ok ? {} : { errorCode: `HTTP_${res.status}` }),
				...certMeta,
			};
		} catch (err: unknown) {
			return {
				providerCode: this.providerCode,
				ok: false,
				latencyMs: Math.max(0, this.clock() - startedAt),
				humanMessageRu: "Нет связи с облачной кассой OrangeData.",
				errorCode:
					err instanceof OrangeDataGatewayError ? err.code : "PROBE_FAILED",
				...certMeta,
			};
		}
	}
}
