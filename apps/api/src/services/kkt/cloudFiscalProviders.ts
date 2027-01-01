/**
 * cloudFiscalProviders.ts — Multi-Provider Cloud KKT & KkmServer/Evotor Bridge (H3)
 *
 * Implements:
 * - ATOL Online v5 (`POST /possystem/v5/{groupCode}/sell`, `GET /possystem/v5/{groupCode}/report/{uuid}`)
 * - OFD.ru Ferma (`POST /api/kkt/cloud/receipt`)
 * - OrangeData (`POST /api/v2/documents/`)
 * - CloudKassir (`POST /kkt/receipt`)
 * - KkmServer local HTTP (`POST /Execute` with `IdCommand = externalRequestId`)
 * - Evotor local/cloud (`POST /api/v1/inventories/stores/{storeId}/documents`)
 */

import {
	type CloudFiscalProviderId,
	type FiscalProviderId,
	type FiscalTransportMode,
	type FiscalTransportRouteDecision,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicWallClockParts,
} from "@dental/shared/time/clinicTime";
import { validateExternalHttpUrl } from "../../ai/c1c4/ssrfEgressGuard.js";
import {
	combineAbortSignals,
	outboundCircuitBreakerRegistry,
} from "../../lib/outboundCircuitBreaker.js";
import { createApiLogger } from "../../observability/index.js";
import type { Ffd12ReceiptPayload } from "./FiscalReceiptFactory.js";
import type { KktPrintResult } from "../hardware/types.js";
import {
	CloudKassirAdapter,
	CloudKktGatewayError,
	type CloudKktProviderCode,
	fromFfd12ReceiptPayloadToCloudInput,
	isPlainRecord,
	KomtetKassaAdapter,
	kopecksToJsonRubleNumber,
	LifePayAdapter,
	ModulKassaAdapter,
	OfdRuFermaAdapter,
	OfdRuFermaConfigError,
	OrangeDataAdapter,
	OrangeDataConfigError,
} from "./providers/index.js";

const logger = createApiLogger("cloudFiscalProviders");

export interface CloudFiscalProviderConfig {
	readonly provider:
		| CloudFiscalProviderId
		| CloudKktProviderCode
		| "kkm_server"
		| "evotor";
	readonly baseUrl: string;
	readonly groupCode?: string | undefined;
	readonly storeId?: string | undefined;
	readonly authToken?: string | undefined;
	readonly organizationId?: string | undefined;
	readonly publicId?: string | undefined;
	readonly apiSecret?: string | undefined;
	readonly shopId?: string | undefined;
	readonly secretKey?: string | undefined;
	readonly queueId?: string | undefined;
	readonly username?: string | undefined;
	readonly password?: string | undefined;
	readonly apiKey?: string | undefined;
	readonly login?: string | undefined;
	readonly clientCertPem?: string | undefined;
	readonly clientKeyPem?: string | undefined;
	readonly clientKeyPassphrase?: string | undefined;
	readonly signaturePrivateKeyPem?: string | undefined;
	readonly signatureKeyPassphrase?: string | undefined;
	readonly caCertPem?: string | undefined;
	readonly group?: string | undefined;
	readonly companyInn?: string | undefined;
	readonly companyEmail?: string | undefined;
	readonly paymentAddress?: string | undefined;
	readonly timeoutMs?: number | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly externalRequestId: string;
	readonly clinicTimeZone?: string | undefined;
	/** Explicit opt-in if a clinic intentionally sends receipts without patient contact to companyEmail. */
	readonly allowCompanyEmailFallback?: boolean | undefined;
	/** Server-side test DI only; never derive from request payload or URL text. */
	readonly allowTestLoopback?: boolean | undefined;
}

export function resolveFiscalTransportRoute(params: {
	readonly preferredMode?: FiscalTransportMode | undefined;
	readonly preferredProvider?: FiscalProviderId | undefined;
	readonly workstationId?: string | null | undefined;
	readonly externalRequestId: string;
}): FiscalTransportRouteDecision {
	const mode: FiscalTransportMode = params.preferredMode ?? "lan_kkt";
	const defaultProvider: FiscalProviderId =
		mode === "cloud_kkt" ? "atol_online_v5" : "atol_dto10";
	return {
		mode,
		provider: params.preferredProvider ?? defaultProvider,
		workstationId: params.workstationId ?? null,
		externalRequestId: params.externalRequestId,
	};
}

/**
 * Thrown when a fiscal provider has no verified native protocol adapter implemented.
 * Prevents sending mismatched CloudKassir payloads to OFD.ru Ferma, OrangeData (mTLS + X-Signature), or Evotor.
 */
export class UnsupportedProviderProtocolError extends Error {
	readonly code = "UNSUPPORTED_PROVIDER_PROTOCOL";
	readonly provider: string;

	constructor(provider: string, message?: string) {
		super(
			message ??
				"Прямое подключение OFD.ru / OrangeData / Эвотор требует отдельного сертификата/адаптера — выберите CloudKassir, Комтет, МодульКасса, LifePay или kkmserver.",
		);
		this.name = "UnsupportedProviderProtocolError";
		this.provider = provider;
	}
}

export function mapTag1199ToKkmServerTax(tag1199: number): number {
	// Official kkmserver.ru RegisterCheck Tax enum (percentages, NOT FFD tag 1199 codes 1..12):
	// https://kkmserver.ru/ — -1=none, 0=0%, 5=5%, 7=7%, 10=10%, 20=20%, 22=22%, 105=5/105, 107=7/107, 110=10/110, 120=20/120, 122=22/122
	switch (tag1199) {
		case 6:
			return -1;
		case 5:
			return 0;
		case 7:
			return 5;
		case 8:
			return 7;
		case 2:
			return 10;
		case 1:
			return 20;
		case 11:
			return 22;
		case 9:
			return 105;
		case 10:
			return 107;
		case 4:
			return 110;
		case 3:
			return 120;
		case 12:
			return 122;
		default:
			throw new RangeError(`Неизвестная ставка НДС (тег 1199) для kkmserver: ${String(tag1199)}`);
	}
}

function mapTag1055ToAtolOnlineV5Sno(tag1055: number): string | null {
	// Official ATOL Online v5 API company.sno enum (https://atol.online/):
	// osn | usn_income | usn_income_outcome | envd (deprecated) | esn | patent
	switch (tag1055) {
		case 1:
			return "osn";
		case 2:
			return "usn_income";
		case 4:
			return "usn_income_outcome";
		case 16:
			return "esn";
		case 32:
			return "patent";
		default:
			return null;
	}
}

function mapTag1199ToCloudTax(tag1199: number): string {
	switch (tag1199) {
		case 1:
			return "vat20";
		case 2:
			return "vat10";
		case 3:
			return "vat120";
		case 4:
			return "vat110";
		case 5:
			return "vat0";
		case 6:
			return "none";
		case 7:
			return "vat5";
		case 8:
			return "vat7";
		case 9:
			return "vat105";
		case 10:
			return "vat107";
		case 11:
			return "vat22";
		case 12:
			return "vat122";
		default:
			throw new RangeError(`Неизвестная ставка НДС (тег 1199) для облачной ККТ: ${String(tag1199)}`);
	}
}

function kopecksNumberToJsonRubleNumber(kopecks: number): number {
	if (!Number.isFinite(kopecks) || !Number.isSafeInteger(kopecks)) {
		throw new RangeError(`Ожидалось целое число копеек, получено: ${String(kopecks)}`);
	}
	return kopecksToJsonRubleNumber(BigInt(kopecks));
}

function mapTag1054ToAtolOnlineV5Operation(
	tag1054: number,
): "sell" | "sell_refund" | "buy" | "buy_refund" {
	// Official ATOL Online v5 API operation path segments (https://atol.online/):
	// sell | sell_refund | buy | buy_refund
	switch (tag1054) {
		case 1:
			return "sell";
		case 2:
			return "sell_refund";
		case 3:
			return "buy";
		case 4:
			return "buy_refund";
		default:
			throw new RangeError(`Неизвестный тип операции (тег 1054) для ATOL Online v5: ${String(tag1054)}`);
	}
}

function mapTag1054ToKkmServerTypeCheck(tag1054: number): 0 | 1 | 10 | 11 {
	// Official kkmserver.ru RegisterCheck TypeCheck codes (https://kkmserver.ru/):
	// 0=продажа/приход, 1=возврат продажи/прихода, 10=покупка/расход, 11=возврат покупки/расхода
	switch (tag1054) {
		case 1:
			return 0;
		case 2:
			return 1;
		case 3:
			return 10;
		case 4:
			return 11;
		default:
			throw new RangeError(`Неизвестный тип операции (тег 1054) для kkmserver: ${String(tag1054)}`);
	}
}

function mapTag1214ToAtolOnlineV5PaymentMethod(
	tag1214: number,
):
	| "full_prepayment"
	| "prepayment"
	| "advance"
	| "full_payment"
	| "partial_payment"
	| "credit"
	| "credit_payment" {
	// Official ATOL Online v5 payment_method enum (https://atol.online/):
	// full_prepayment | prepayment | advance | full_payment | partial_payment | credit | credit_payment
	switch (tag1214) {
		case 1:
			return "full_prepayment";
		case 2:
			return "prepayment";
		case 3:
			return "advance";
		case 4:
			return "full_payment";
		case 5:
			return "partial_payment";
		case 6:
			return "credit";
		case 7:
			return "credit_payment";
		default:
			throw new RangeError(`Неизвестный признак способа расчёта (тег 1214) для ATOL Online v5: ${String(tag1214)}`);
	}
}

function buildUnifiedPaymentsArray(
	receipt: Ffd12ReceiptPayload,
): Array<{ type: number; sum: number }> {
	// Official ATOL Online v5 payments[].type enum (https://atol.online/):
	// 0=cash, 1=electronic, 2=prepaid/advance offset, 3=credit/postpayment, 4=other/counter provision
	const out: Array<{ type: number; sum: number }> = [];
	if (receipt.payments.cashKopecks > 0) {
		out.push({ type: 0, sum: kopecksNumberToJsonRubleNumber(receipt.payments.cashKopecks) });
	}
	const nonCash =
		receipt.payments.electronicCardKopecks + receipt.payments.sbpKopecks;
	if (nonCash > 0) {
		out.push({ type: 1, sum: kopecksNumberToJsonRubleNumber(nonCash) });
	}
	if (receipt.payments.prepaidKopecks > 0) {
		out.push({ type: 2, sum: kopecksNumberToJsonRubleNumber(receipt.payments.prepaidKopecks) });
	}
	const creditKop = receipt.payments.creditKopecks ?? 0;
	if (creditKop > 0) {
		out.push({ type: 3, sum: kopecksNumberToJsonRubleNumber(creditKop) });
	}
	if (out.length === 0 && receipt.totalKopecks > 0) {
		throw new RangeError(
			"Не передан ни один вид оплаты (наличные, карта/СБП, аванс или кредит) при ненулевой сумме чека.",
		);
	}
	return out;
}

function formatAtolOnlineV5Timestamp(
	date: Date,
	clinicTimeZone?: string | undefined,
): string {
	// WebTruth (ATOL Online v5 https://atol.online/): `timestamp` MUST be `dd.mm.yyyy HH:MM:SS`
	// in clinic local wall-clock time (NOT ISO-8601 UTC).
	const tz = clinicTimeZone?.trim() || DEFAULT_CLINIC_TIMEZONE;
	const parts = getClinicWallClockParts(date, tz);
	const pad2 = (n: number) => String(n).padStart(2, "0");
	return `${pad2(parts.day)}.${pad2(parts.month)}.${parts.year} ${pad2(parts.hour)}:${pad2(parts.minute)}:${pad2(parts.second)}`;
}

function redactSensitiveQueryParams(rawUrl: string): string {
	return rawUrl.replace(/([?&](?:AuthToken|token|apikey|api_key|password)=)[^&#\s]+/gi, "$1[REDACTED]");
}

async function fetchJsonWithTimeout(
	url: string,
	init: RequestInit,
	timeoutMs: number,
	options: {
		readonly circuitKey: string;
		readonly provider: string;
		readonly allowTestLoopback?: boolean | undefined;
		readonly externalSignal?: AbortSignal | undefined;
	},
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
	const urlCheck = await validateExternalHttpUrl(url, {
		allowTestLoopback: options.allowTestLoopback === true,
	});
	if (!urlCheck.valid || !urlCheck.normalizedUrl) {
		throw new CloudKktGatewayError(
			"cloud_kassir",
			"CLOUD_KKT_SSRF_BLOCKED",
			urlCheck.error ?? "Адрес фискального сервиса заблокирован политикой безопасности.",
			403,
		);
	}
	const targetUrl = urlCheck.normalizedUrl;
	return outboundCircuitBreakerRegistry.execute(
		options.circuitKey,
		async (breakerSignal) => {
			const { signal: combinedSignal, cleanup } = combineAbortSignals(
				timeoutMs,
				breakerSignal,
				options.externalSignal,
			);
			try {
				const resp = await fetch(targetUrl, {
					...init,
					redirect: "error",
					signal: combinedSignal,
				});
				const rawText = await resp.text();
				let parsed: unknown = {};
				if (rawText.trim()) {
					try {
						parsed = JSON.parse(rawText);
					} catch (parseErr) {
						logger.warn(
							{
								url: redactSensitiveQueryParams(targetUrl),
								status: resp.status,
								error: parseErr instanceof Error ? parseErr.message : String(parseErr),
							},
							"Non-JSON response from cloud fiscal provider",
						);
						parsed = { rawText };
					}
				}
				return {
					ok: resp.ok,
					status: resp.status,
					data: isPlainRecord(parsed) ? parsed : {},
				};
			} finally {
				cleanup();
			}
		},
		{
			requestTimeoutMs: timeoutMs,
			classifyResultFailure: (res) =>
				res.status >= 500 || res.status === 429
					? {
							failed: true,
							reason: `${options.provider} HTTP ${res.status}`,
							statusCode: res.status,
						}
					: null,
		},
	);
}

export async function dispatchCloudOrMiddlewareReceipt(
	receipt: Ffd12ReceiptPayload,
	cfg: CloudFiscalProviderConfig,
): Promise<KktPrintResult> {
	const timeoutMs = cfg.timeoutMs ?? 6000;
	const nowIso = new Date().toISOString();
	const base = cfg.baseUrl.replace(/\/+$/, "");
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		Accept: "application/json",
		...(cfg.authToken ? { Token: cfg.authToken, Authorization: `Bearer ${cfg.authToken}` } : {}),
	};

	try {
		if (cfg.provider === "atol_online_v5") {
			const rawGroupCode = cfg.groupCode?.trim() ?? "";
			if (!rawGroupCode) {
				return {
					success: false,
					status: "hardware_offline",
					receiptIssuedAt: nowIso,
					errorCode: "ATOL_ONLINE_MISSING_GROUP_CODE",
					errorMessage:
						"Не указан код группы ККТ (groupCode) для ATOL Online v5 — заполните его в настройках онлайн-кассы.",
				};
			}
			const opSlug = mapTag1054ToAtolOnlineV5Operation(receipt.tag1054_operationType);
			const itemsMapped = receipt.items.map((it) => ({
				name: it.tag1030_subjectName,
				price: kopecksNumberToJsonRubleNumber(it.priceKopecks),
				quantity: it.quantity,
				sum: kopecksNumberToJsonRubleNumber(it.amountKopecks),
				payment_method: mapTag1214ToAtolOnlineV5PaymentMethod(it.tag1214_paymentMethod),
				payment_object: it.tag1212_paymentSubject,
				vat: { type: mapTag1199ToCloudTax(it.tag1199_vatRate) },
				...(it.tag2000_markingPayload
					? {
							mark_code: {
								gs1m: Buffer.from(
									it.tag2000_markingPayload.tag1163_markingCode,
									"utf8",
								).toString("base64"),
							},
						}
					: {}),
			}));
			const groupCode = encodeURIComponent(rawGroupCode);
			const atolCircuitKey = `cloud_kkt:${cfg.organizationId?.trim() || "unscoped"}:atol_online_v5:receipt`;
			const fetchOpts = {
				circuitKey: atolCircuitKey,
				provider: cfg.provider,
				allowTestLoopback: cfg.allowTestLoopback,
				externalSignal: cfg.signal,
			};
			// 1. Check existing report first by deterministic externalRequestId (no duplicates on retry)
			let existingCheck: {
				ok: boolean;
				status: number;
				data: Record<string, unknown>;
			} | null = null;
			try {
				existingCheck = await fetchJsonWithTimeout(
					`${base}/possystem/v5/${groupCode}/report/${encodeURIComponent(cfg.externalRequestId)}`,
					{ method: "GET", headers },
					timeoutMs,
					fetchOpts,
				);
			} catch (preCheckErr) {
				if (preCheckErr instanceof CloudKktGatewayError && preCheckErr.code === "CLOUD_KKT_SSRF_BLOCKED") {
					throw preCheckErr;
				}
				logger.debug(
					{
						externalRequestId: cfg.externalRequestId,
						error:
							preCheckErr instanceof Error
								? preCheckErr.message
								: String(preCheckErr),
					},
					"ATOL Online v5 pre-check missed before receipt POST",
				);
			}

			let payloadData =
				existingCheck && existingCheck.ok && existingCheck.data.status === "done"
					? existingCheck.data
					: null;

			if (!payloadData) {
				const companyEmail = cfg.companyEmail?.trim() ?? "";
				if (!companyEmail) {
					return {
						success: false,
						status: "hardware_offline",
						receiptIssuedAt: nowIso,
						errorCode: "ATOL_ONLINE_MISSING_COMPANY_EMAIL",
						errorMessage:
							"Не указан email компании для ATOL Online v5 — заполните его в настройках онлайн-кассы.",
					};
				}
				const companyInn = cfg.companyInn?.trim() ?? "";
				if (!companyInn) {
					return {
						success: false,
						status: "hardware_offline",
						receiptIssuedAt: nowIso,
						errorCode: "ATOL_ONLINE_MISSING_COMPANY_INN",
						errorMessage: "Не указан ИНН организации или клиники для ATOL Online v5.",
					};
				}
				const paymentAddress =
					cfg.paymentAddress?.trim() ||
					receipt.tag1009_paymentAddress?.trim() ||
					"";
				if (!paymentAddress) {
					return {
						success: false,
						status: "hardware_offline",
						receiptIssuedAt: nowIso,
						errorCode: "ATOL_ONLINE_MISSING_PAYMENT_ADDRESS",
						errorMessage:
							"Не указан адрес расчётов (payment_address) для ATOL Online v5 — заполните его в настройках онлайн-кассы.",
					};
				}
				const sno = mapTag1055ToAtolOnlineV5Sno(receipt.tag1055_taxationSystem);
				if (!sno) {
					return {
						success: false,
						status: "hardware_offline",
						receiptIssuedAt: nowIso,
						errorCode: "ATOL_ONLINE_INVALID_TAX_SYSTEM",
						errorMessage:
							"Не указана или некорректна система налогообложения (тег 1055) для ATOL Online v5.",
					};
				}
				const customerContact = receipt.tag1008_customerContact?.trim() ?? "";
				if (!customerContact && cfg.allowCompanyEmailFallback !== true) {
					return {
						success: false,
						status: "hardware_offline",
						receiptIssuedAt: nowIso,
						errorCode: "ATOL_ONLINE_MISSING_CUSTOMER_CONTACT",
						errorMessage:
							"Не указан телефон или email пациента для отправки чека ATOL Online v5.",
					};
				}
				const effectiveContact = customerContact || companyEmail;
				const body = {
					external_id: cfg.externalRequestId,
					timestamp: formatAtolOnlineV5Timestamp(new Date(nowIso), cfg.clinicTimeZone),
					receipt: {
						client: effectiveContact.includes("@")
							? { email: effectiveContact }
							: { phone: effectiveContact },
						company: {
							email: companyEmail,
							sno,
							inn: companyInn,
							payment_address: paymentAddress,
						},
						items: itemsMapped,
						payments: buildUnifiedPaymentsArray(receipt),
						total: kopecksNumberToJsonRubleNumber(receipt.totalKopecks),
					},
				};
				const postRes = await fetchJsonWithTimeout(
					`${base}/possystem/v5/${groupCode}/${opSlug}`,
					{ method: "POST", headers, body: JSON.stringify(body) },
					timeoutMs,
					fetchOpts,
				);
				if (!postRes.ok) {
					return {
						success: false,
						status: "hardware_offline",
						receiptIssuedAt: nowIso,
						errorCode: `ATOL_ONLINE_HTTP_${postRes.status}`,
						errorMessage: `ATOL Online v5 HTTP ${postRes.status}`,
					};
				}
				payloadData = postRes.data;
				const docUuid =
					typeof postRes.data.uuid === "string"
						? postRes.data.uuid
						: cfg.externalRequestId;
				if (payloadData.status !== "done") {
					const pollRes = await fetchJsonWithTimeout(
						`${base}/possystem/v5/${groupCode}/report/${encodeURIComponent(docUuid)}`,
						{ method: "GET", headers },
						timeoutMs,
						fetchOpts,
					);
					payloadData = pollRes.data;
				}
			}

			const fiscal = isPlainRecord(payloadData.payload)
				? payloadData.payload
				: payloadData;
			const fd = fiscal.fiscal_document_number;
			const fpd = fiscal.fiscal_document_attribute;
			const fn = fiscal.fn_number;
			if (fd === undefined || fpd === undefined || fn === undefined) {
				return {
					success: false,
					status: "hardware_offline",
					receiptIssuedAt: nowIso,
					errorCode: "ATOL_ONLINE_PENDING",
					errorMessage: "ATOL Online ещё обрабатывает чек в ФН",
				};
			}
			return {
				success: true,
				status: "printed",
				fnSerial: String(fn),
				fiscalDocumentNumber: String(fd),
				fiscalSign: String(fpd),
				receiptIssuedAt: nowIso,
			};
		}

		if (cfg.provider === "kkm_server") {
			const typeCheck = mapTag1054ToKkmServerTypeCheck(receipt.tag1054_operationType);
			const creditKop = receipt.payments.creditKopecks ?? 0;
			const kkmReq = {
				Command: "RegisterCheck",
				IdCommand: cfg.externalRequestId,
				IsFiscalCheck: true,
				TypeCheck: typeCheck,
				NotPrint: false,
				CheckStrings: receipt.items.map((it) => {
					const markingCode =
						it.markingCode?.trim() ||
						it.tag2000_markingPayload?.tag1163_markingCode?.trim() ||
						"";
					return {
						Register: {
							Name: it.tag1030_subjectName,
							Quantity: it.quantity,
							Price: kopecksNumberToJsonRubleNumber(it.priceKopecks),
							Amount: kopecksNumberToJsonRubleNumber(it.amountKopecks),
							Tax: mapTag1199ToKkmServerTax(it.tag1199_vatRate),
							SignMethodCalculation: it.tag1214_paymentMethod,
							SignCalculationObject: it.tag1212_paymentSubject,
							...(markingCode
								? { GoodCodeData: { BarCode: markingCode } }
								: {}),
						},
					};
				}),
				Cash: kopecksNumberToJsonRubleNumber(receipt.payments.cashKopecks),
				ElectronicPayment: kopecksNumberToJsonRubleNumber(
					receipt.payments.electronicCardKopecks + receipt.payments.sbpKopecks,
				),
				AdvancePayment: kopecksNumberToJsonRubleNumber(receipt.payments.prepaidKopecks),
				...(creditKop > 0 ? { Credit: kopecksNumberToJsonRubleNumber(creditKop) } : {}),
			};
			const res = await fetchJsonWithTimeout(
				`${base}/Execute`,
				{ method: "POST", headers, body: JSON.stringify(kkmReq) },
				timeoutMs,
				{
					circuitKey: `cloud_kkt:${cfg.organizationId?.trim() || "unscoped"}:kkm_server:receipt`,
					provider: cfg.provider,
					allowTestLoopback: cfg.allowTestLoopback,
					externalSignal: cfg.signal,
				},
			);
			const ok = res.ok && (res.data.Status === 0 || res.data.Status === "Ok");
			if (!ok) {
				return {
					success: false,
					status: "hardware_offline",
					receiptIssuedAt: nowIso,
					errorCode: "KKMSERVER_ERROR",
					errorMessage:
						typeof res.data.Error === "string" && res.data.Error
							? res.data.Error
							: `KkmServer HTTP ${res.status}`,
				};
			}
			const fdRaw =
				res.data.FiscalDocumentNumber ?? res.data.CheckNumber ?? res.data.NumDoc;
			const fpdRaw = res.data.FiscalSign ?? res.data.FPD;
			const fnRaw = res.data.FNNumber ?? res.data.FnSerial;
			const fiscalDocumentNumber =
				fdRaw !== undefined && fdRaw !== null && String(fdRaw).trim().length > 0
					? String(fdRaw).trim()
					: "";
			const fiscalSign =
				fpdRaw !== undefined && fpdRaw !== null && String(fpdRaw).trim().length > 0
					? String(fpdRaw).trim()
					: "";
			const fnSerial =
				fnRaw !== undefined && fnRaw !== null && String(fnRaw).trim().length > 0
					? String(fnRaw).trim()
					: "";
			if (!fnSerial || !fiscalDocumentNumber || !fiscalSign) {
				return {
					success: false,
					status: "hardware_offline",
					receiptIssuedAt: nowIso,
					errorCode: "KKMSERVER_MISSING_FISCAL_PARAMS",
					errorMessage:
						"KkmServer не вернул полный набор фискальных реквизитов (ФН, ФД, ФПД). Чек оставлен в очереди.",
				};
			}
			return {
				success: true,
				status: "printed",
				fnSerial,
				fiscalDocumentNumber,
				fiscalSign,
				receiptIssuedAt: nowIso,
			};
		}

		if (
			cfg.provider === "komtet_kassa" ||
			cfg.provider === "modul_kassa" ||
			cfg.provider === "life_pay" ||
			cfg.provider === "ofd_ferma" ||
			cfg.provider === "ofd_ru_ferma" ||
			cfg.provider === "orange_data" ||
			(cfg.provider === "cloud_kassir" && cfg.publicId && cfg.apiSecret)
		) {
			const organizationId = cfg.organizationId?.trim() ?? "";
			if (!organizationId) {
				return {
					success: false,
					status: "hardware_offline",
					receiptIssuedAt: nowIso,
					errorCode: "CLOUD_KKT_MISSING_ORGANIZATION_ID",
					errorMessage:
						"Не указан идентификатор организации для облачной кассы.",
				};
			}
			const companyInn = cfg.companyInn?.trim() ?? "";
			if (!companyInn) {
				return {
					success: false,
					status: "hardware_offline",
					receiptIssuedAt: nowIso,
					errorCode: "CLOUD_KKT_MISSING_COMPANY_INN",
					errorMessage: "Не указан ИНН организации или клиники для облачной кассы.",
				};
			}
			// Validate required provider credentials BEFORE payload conversion so unconfigured
			// providers return CLOUD_KKT_NOT_CONFIGURED rather than missing-contact invariant errors.
			if (cfg.provider === "ofd_ferma" || cfg.provider === "ofd_ru_ferma") {
				if (!(cfg.login?.trim() || cfg.username?.trim()) || !cfg.password?.trim()) {
					throw new OfdRuFermaConfigError(
						"Для OFD.ru Ferma заполните логин и пароль интеграции в настройках облачной кассы.",
					);
				}
			} else if (cfg.provider === "orange_data") {
				if (
					!cfg.clientCertPem?.trim() ||
					!cfg.clientKeyPem?.trim() ||
					!cfg.signaturePrivateKeyPem?.trim()
				) {
					throw new OrangeDataConfigError(
						"Для OrangeData нужны клиентский сертификат, закрытый ключ и ключ подписи.",
					);
				}
			}
			const cloudInput = fromFfd12ReceiptPayloadToCloudInput({
				organizationId,
				externalRequestId: cfg.externalRequestId,
				companyInn,
				companyEmail: cfg.companyEmail,
				paymentAddress: cfg.paymentAddress,
				clinicTimeZone: cfg.clinicTimeZone,
				receipt,
			});
			const transport = {
				timeoutMs,
				...(cfg.allowTestLoopback === true ? { allowTestLoopback: true } : {}),
			};

			let adapter:
				| CloudKassirAdapter
				| KomtetKassaAdapter
				| ModulKassaAdapter
				| LifePayAdapter
				| OfdRuFermaAdapter
				| OrangeDataAdapter;
			if (cfg.provider === "cloud_kassir") {
				adapter = new CloudKassirAdapter({
					publicId: cfg.publicId ?? "",
					apiSecret: cfg.apiSecret ?? "",
					baseUrl: base,
					transport,
				});
			} else if (cfg.provider === "komtet_kassa") {
				adapter = new KomtetKassaAdapter({
					shopId: cfg.shopId ?? "",
					secretKey: cfg.secretKey ?? cfg.apiSecret ?? "",
					queueId: cfg.queueId ?? cfg.groupCode ?? "default",
					baseUrl: base,
					transport,
				});
			} else if (cfg.provider === "modul_kassa") {
				adapter = new ModulKassaAdapter({
					username: cfg.username ?? cfg.publicId ?? "",
					password: cfg.password ?? cfg.apiSecret ?? "",
					baseUrl: base,
					transport,
				});
			} else if (cfg.provider === "life_pay") {
				adapter = new LifePayAdapter({
					apiKey: cfg.apiKey ?? cfg.authToken ?? cfg.apiSecret ?? "",
					login: cfg.login ?? cfg.username ?? "",
					baseUrl: base,
					transport,
				});
			} else if (cfg.provider === "ofd_ferma" || cfg.provider === "ofd_ru_ferma") {
				const fermaLogin = cfg.login?.trim() || cfg.username?.trim() || "";
				const fermaPassword = cfg.password?.trim() || "";
				if (!fermaLogin || !fermaPassword) {
					throw new OfdRuFermaConfigError(
						"Для OFD.ru Ferma заполните логин и пароль интеграции в настройках облачной кассы.",
					);
				}
				adapter = new OfdRuFermaAdapter({
					login: fermaLogin,
					password: fermaPassword,
					baseUrl: base,
					transport,
				});
			} else {
				const clientCertPem = cfg.clientCertPem?.trim() || "";
				const clientKeyPem = cfg.clientKeyPem?.trim() || "";
				const signaturePrivateKeyPem = cfg.signaturePrivateKeyPem?.trim() || "";
				if (!clientCertPem || !clientKeyPem || !signaturePrivateKeyPem) {
					throw new OrangeDataConfigError(
						"Для OrangeData нужны клиентский сертификат, закрытый ключ и ключ подписи.",
					);
				}
				adapter = new OrangeDataAdapter({
					organizationId,
					companyInn,
					clientCertPem,
					clientKeyPem,
					...(cfg.clientKeyPassphrase?.trim()
						? { clientKeyPassphrase: cfg.clientKeyPassphrase.trim() }
						: {}),
					signaturePrivateKeyPem,
					...(cfg.signatureKeyPassphrase?.trim()
						? { signatureKeyPassphrase: cfg.signatureKeyPassphrase.trim() }
						: {}),
					...(cfg.caCertPem?.trim() ? { caCertPem: cfg.caCertPem.trim() } : {}),
					...(cfg.group?.trim() || cfg.groupCode?.trim()
						? { group: cfg.group?.trim() || cfg.groupCode?.trim() }
						: {}),
					baseUrl: base,
					transport,
				});
			}

			const outcome = await adapter.createReceipt(cloudInput);
			if (!outcome.success) {
				return {
					success: false,
					status: "hardware_offline",
					receiptIssuedAt: outcome.receiptIssuedAt,
					errorCode: outcome.errorCode ?? `${cfg.provider.toUpperCase()}_ERROR`,
					errorMessage: outcome.errorMessage ?? `Облачная касса (${cfg.provider}) отклонила чек.`,
				};
			}
			if (outcome.status === "failed") {
				return {
					success: false,
					status: "hardware_offline",
					receiptIssuedAt: outcome.receiptIssuedAt,
					errorCode: outcome.errorCode ?? `${cfg.provider.toUpperCase()}_FAILED`,
					errorMessage: outcome.errorMessage ?? `Облачная касса (${cfg.provider}) не провела чек.`,
				};
			}
			if (outcome.status === "pending") {
				if (outcome.providerReceiptId) {
					const polled = await adapter.getReceiptStatus(outcome.providerReceiptId);
					if (
						polled.status === "printed" &&
						polled.fnSerial &&
						polled.fiscalDocumentNumber &&
						polled.fiscalSign
					) {
						return {
							success: true,
							status: "printed",
							fnSerial: polled.fnSerial,
							fiscalDocumentNumber: polled.fiscalDocumentNumber,
							fiscalSign: polled.fiscalSign,
							receiptIssuedAt: polled.receiptIssuedAt ?? outcome.receiptIssuedAt,
						};
					}
					if (polled.status === "failed") {
						return {
							success: false,
							status: "hardware_offline",
							receiptIssuedAt: polled.receiptIssuedAt ?? outcome.receiptIssuedAt,
							errorCode: `${adapter.providerCode.toUpperCase()}_FAILED`,
							errorMessage:
								polled.errorMessage ??
								`Облачная касса (${adapter.providerCode}) не смогла фискализировать чек.`,
						};
					}
				}
				return {
					success: false,
					status: "hardware_offline",
					receiptIssuedAt: outcome.receiptIssuedAt,
					errorCode: `${adapter.providerCode.toUpperCase()}_PENDING`,
					errorMessage: outcome.providerReceiptId
						? `Чек принят в очередь облачной кассы (№ ${outcome.providerReceiptId}), ожидается фискальный признак.`
						: "Чек принят в очередь облачной кассы, ожидается фискальный признак.",
				};
			}
			return {
				success: true,
				status: "printed",
				...(outcome.fnSerial ? { fnSerial: outcome.fnSerial } : {}),
				...(outcome.fiscalDocumentNumber
					? { fiscalDocumentNumber: outcome.fiscalDocumentNumber }
					: {}),
				...(outcome.fiscalSign ? { fiscalSign: outcome.fiscalSign } : {}),
				receiptIssuedAt: outcome.receiptIssuedAt,
			};
		}

		// Fail-closed: Evotor (read-only documents / MobCashier pre-orders) and unconfigured CloudKassir
		// must never receive mismatched direct fiscal receipt payloads.
		if (cfg.provider === "evotor" || cfg.provider === "evotor_cloud") {
			throw new UnsupportedProviderProtocolError(
				cfg.provider,
				"Облако Эвотор читает готовые документы, а «Мобильный кассир» создаёт только предчеки без прямой печати. Для выпуска чека подключите смарт-терминал, kkmserver или облачную кассу.",
			);
		}
		if (cfg.provider === "cloud_kassir") {
			throw new UnsupportedProviderProtocolError(
				cfg.provider,
				"CloudKassir требует publicId и apiSecret — заполните учётные данные в настройках облачной кассы.",
			);
		}
		throw new UnsupportedProviderProtocolError(cfg.provider);
	} catch (err: unknown) {
		if (err instanceof UnsupportedProviderProtocolError) {
			logger.warn(
				{
					provider: cfg.provider,
					externalRequestId: cfg.externalRequestId,
					code: err.code,
				},
				"Cloud fiscal provider rejected: unsupported direct protocol",
			);
			return {
				success: false,
				status: "hardware_offline",
				receiptIssuedAt: nowIso,
				errorCode: err.code,
				errorMessage: err.message,
			};
		}
		if (err instanceof RangeError) {
			logger.warn(
				{
					provider: cfg.provider,
					externalRequestId: cfg.externalRequestId,
					error: err.message,
				},
				"Cloud fiscal provider rejected invalid fiscal payload",
			);
			return {
				success: false,
				status: "hardware_offline",
				receiptIssuedAt: nowIso,
				errorCode: "CLOUD_KKT_INVALID_PAYLOAD",
				errorMessage: err.message,
			};
		}
		if (err instanceof CloudKktGatewayError) {
			logger.warn(
				{
					provider: cfg.provider,
					externalRequestId: cfg.externalRequestId,
					code: err.code,
					error: err.message,
				},
				"Cloud fiscal provider rejected by gateway policy",
			);
			return {
				success: false,
				status: "hardware_offline",
				receiptIssuedAt: nowIso,
				errorCode: err.code,
				errorMessage: err.message,
			};
		}
		logger.warn(
			{
				provider: cfg.provider,
				externalRequestId: cfg.externalRequestId,
				error: err instanceof Error ? err.message : String(err),
			},
			"Cloud fiscal provider network dispatch failed",
		);
		return {
			success: false,
			status: "hardware_offline",
			receiptIssuedAt: nowIso,
			errorCode: "CLOUD_KKT_NETWORK_ERROR",
			errorMessage:
				err instanceof Error
					? err.message
					: "Сетевая ошибка облачной кассы",
		};
	}
}
