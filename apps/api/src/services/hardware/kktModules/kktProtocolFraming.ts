/**
 * kktModules/kktProtocolFraming.ts — Shared LAN Socket, ATOL JSON Sync & Shtrikh-M Binary Framing.
 */

import { randomUUID } from "node:crypto";
import * as net from "node:net";
import { kopecksToRubles } from "@dental/shared";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { type Ffd12ReceiptPayload } from "../../kkt/FiscalReceiptFactory.js";
import type { KktLanConfig, KktModelType } from "../types.js";

const logger = createApiLogger("kktProtocolFraming");

export const DEFAULT_ATOL_PORT = 16732;
export const DEFAULT_SHTRIKH_PORT = 4001;
export const DEFAULT_TIMEOUT_MS = 3000;

export function getDefaultKktConfig(
	overrides?: Partial<KktLanConfig> | undefined,
): KktLanConfig {
	const host = overrides?.host || process.env.KKT_LAN_HOST || "192.168.1.150";
	const portStr = process.env.KKT_LAN_PORT;
	const modelStr = (
		overrides?.model ||
		process.env.KKT_MODEL ||
		"atol_web_server"
	).toLowerCase();
	const timeoutMsStr = process.env.KKT_TIMEOUT_MS;

	const model: KktModelType =
		modelStr === "shtrikh_m_tcp"
			? "shtrikh_m_tcp"
			: modelStr === "atol_json_tcp"
				? "atol_json_tcp"
				: modelStr === "emulator"
					? "emulator"
					: "atol_web_server";

	const port =
		overrides?.port ??
		(portStr
			? Number.parseInt(portStr, 10) ||
				(model === "shtrikh_m_tcp" ? DEFAULT_SHTRIKH_PORT : DEFAULT_ATOL_PORT)
			: model === "shtrikh_m_tcp"
				? DEFAULT_SHTRIKH_PORT
				: DEFAULT_ATOL_PORT);

	const timeoutMs =
		overrides?.timeoutMs ??
		(timeoutMsStr
			? Number.parseInt(timeoutMsStr, 10) || DEFAULT_TIMEOUT_MS
			: DEFAULT_TIMEOUT_MS);

	const timeZone = overrides?.timeZone?.trim() || undefined;

	return {
		host,
		port,
		model,
		timeoutMs,
		...(timeZone ? { timeZone } : {}),
	};
}

export function getKktModelDisplayName(model: KktModelType): string {
	return model === "shtrikh_m_tcp" ? "ШТРИХ-М-01Ф (LAN)" : "АТОЛ 27Ф (LAN)";
}

export async function pingKktSocket(
	host: string,
	port: number,
	timeoutMs = 2000,
	signal?: AbortSignal | undefined,
): Promise<{ reachable: boolean; latencyMs: number; error?: string }> {
	const start = Date.now();
	if (signal?.aborted) {
		return {
			reachable: false,
			latencyMs: 0,
			error: `Connection to ${host}:${port} aborted`,
		};
	}
	return new Promise((resolve) => {
		const socket = new net.Socket();
		let hasResolved = false;

		const onAbort = () => {
			onDone(false, new Error(`Connection to ${host}:${port} aborted`));
		};

		const onDone = (reachable: boolean, err?: Error) => {
			if (hasResolved) return;
			hasResolved = true;
			if (signal) {
				signal.removeEventListener("abort", onAbort);
			}
			const latencyMs = Date.now() - start;
			socket.destroy();
			resolve({
				reachable,
				latencyMs,
				...(err ? { error: err.message } : {}),
			});
		};

		if (signal) {
			signal.addEventListener("abort", onAbort, { once: true });
		}
		socket.setTimeout(timeoutMs);
		socket.once("connect", () => onDone(true));
		socket.once("timeout", () =>
			onDone(false, new Error(`Connection to ${host}:${port} timed out after ${timeoutMs}ms`)),
		);
		socket.once("error", (err) => onDone(false, err));

		try {
			socket.connect(port, host);
		} catch (err: unknown) {
			onDone(false, err instanceof Error ? err : new Error(String(err)));
		}
	});
}

export function mapAtolErrorCode(code: number): string {
	switch (code) {
		case 0:
			return "Ошибок нет (OK)";
		case 1:
			return "Нет связи с фискальным регистратором (порт недоступен)";
		case 2:
			return "Закончилась чековая лента (Out of Paper)";
		case 3:
			return "Открыта крышка фискального регистратора";
		case 4:
			return "Смена превысила 24 часа (требуется снятие Z-отчета)";
		case 5:
			return "Ошибка фискального накопителя (ФН)";
		case 6:
			return "Неверный пароль кассира/администратора";
		case 7:
			return "Недопустимый режим налогообложения";
		default:
			return `Ошибка АТОЛ (код 0x${code.toString(16)})`;
	}
}

export function mapShtrikhErrorCode(code: number): string {
	switch (code) {
		case 0x00:
			return "Ошибок нет (OK)";
		case 0x01:
			return "Выдача данных: нет данных";
		case 0x02:
			return "Команда не поддерживается в данном режиме";
		case 0x03:
			return "Ошибка контрольной ленты или датчика бумаги";
		case 0x04:
			return "Отсутствует бумага (Out of Paper)";
		case 0x05:
			return "Снята крышка принтера";
		case 0x08:
			return "Исчерпан ресурс фискального накопителя";
		case 0x4a:
			return "Ошибка контрольной суммы XOR пакета";
		default:
			return `Ошибка ШТРИХ-М (код 0x${code.toString(16)})`;
	}
}

const CP1251_SPECIAL_UNICODE: Record<number, number> = {
	0x0402: 0x80, 0x0403: 0x81, 0x201a: 0x82, 0x0453: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
	0x20ac: 0x88, 0x2030: 0x89, 0x0409: 0x8a, 0x2039: 0x8b, 0x040a: 0x8c, 0x040c: 0x8d, 0x040b: 0x8e, 0x040f: 0x8f,
	0x0452: 0x90, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
	0x2122: 0x99, 0x0459: 0x9a, 0x203a: 0x9b, 0x045a: 0x9c, 0x045c: 0x9d, 0x045b: 0x9e, 0x045f: 0x9f, 0x00a0: 0xa0,
	0x040e: 0xa1, 0x045e: 0xa2, 0x0408: 0xa3, 0x00a4: 0xa4, 0x0490: 0xa5, 0x00a6: 0xa6, 0x00a7: 0xa7, 0x0401: 0xa8,
	0x00a9: 0xa9, 0x0404: 0xaa, 0x00ab: 0xab, 0x00ac: 0xac, 0x00ad: 0xad, 0x00ae: 0xae, 0x0407: 0xaf, 0x00b0: 0xb0,
	0x00b1: 0xb1, 0x0406: 0xb2, 0x0456: 0xb3, 0x0491: 0xb4, 0x00b5: 0xb5, 0x00b6: 0xb6, 0x00b7: 0xb7, 0x0451: 0xb8,
	0x2116: 0xb9, 0x0454: 0xba, 0x00bb: 0xbb, 0x0458: 0xbc, 0x0405: 0xbd, 0x0455: 0xbe, 0x0457: 0xbf,
};

export interface EncodeWindows1251Options {
	readonly strict?: boolean | undefined;
	readonly onUnsupportedChars?: ((chars: string[]) => void) | undefined;
}

/**
 * Encodes Unicode string to Windows-1251 (CP1251) bytes for Shtrikh-M fiscal registrars.
 * Warns (or throws RangeError when `strict: true`) if characters cannot be represented in CP1251.
 */
export function encodeWindows1251(
	text: string,
	options?: EncodeWindows1251Options,
): Buffer {
	const out = Buffer.alloc(text.length);
	const unsupported: string[] = [];
	const seenUnsupported = new Set<string>();
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code <= 0x7f) {
			out[i] = code;
		} else if (code >= 0x0410 && code <= 0x044f) {
			out[i] = code - 0x0410 + 0xc0;
		} else {
			const mapped = CP1251_SPECIAL_UNICODE[code];
			if (mapped !== undefined) {
				out[i] = mapped;
			} else {
				const ch = text[i] ?? "";
				if (!seenUnsupported.has(ch)) {
					seenUnsupported.add(ch);
					unsupported.push(ch);
				}
				out[i] = 0x3f;
			}
		}
	}
	if (unsupported.length > 0) {
		if (options?.onUnsupportedChars) {
			options.onUnsupportedChars(unsupported);
		}
		if (options?.strict) {
			throw new RangeError(
				`Символы вне кодировки Windows-1251 не поддерживаются ККТ ШТРИХ-М: ${unsupported.join(", ")}`,
			);
		}
		logger.warn(
			{ unsupportedChars: unsupported },
			"encodeWindows1251 replaced unsupported characters with '?'",
		);
	}
	return out;
}

const ATOL_TAXATION_BY_TAG_1055: Record<number, string> = {
	1: "osn",
	2: "usnIncome",
	4: "usnIncomeOutcome",
	16: "esn",
	32: "patent",
};

const ATOL_VAT_BY_TAG_1199: Record<number, string> = {
	1: "vat20",
	2: "vat10",
	3: "vat120",
	4: "vat110",
	5: "vat0",
	6: "none",
	7: "vat5",
	8: "vat7",
	9: "vat105",
	10: "vat107",
	11: "vat22",
	12: "vat122",
};

const ATOL_PAYMENT_METHOD_BY_TAG_1214: Record<number, string> = {
	1: "fullPrepayment",
	2: "prepayment",
	3: "advance",
	4: "fullPayment",
	5: "partialPayment",
	6: "credit",
	7: "creditPayment",
};

const ATOL_PAYMENT_OBJECT_BY_TAG_1212: Record<number, string> = {
	1: "commodity",
	3: "job",
	4: "service",
	10: "payment",
	11: "agentCommission",
	13: "composite",
	14: "another",
	30: "excise",
	31: "excise",
	32: "commodityNonExcise",
	33: "marked",
};

/** Order FNS No. ED-7-20/662@, Table 114: 70=day, 71=hour, 72=minute (NOT 20/21/22 = cm/dm/m). */
const ATOL_MEASURE_BY_TAG_2108: Record<number, string> = {
	0: "piece",
	10: "gram",
	11: "kilogram",
	70: "day",
	71: "hour",
	72: "minute",
	255: "other",
};

export function formatAtolJsonTask(receipt: Ffd12ReceiptPayload): Record<string, unknown> {
	const opType = receipt.tag1054_operationType;
	const atolType = receipt.isCorrection
		? opType === 2
			? "sellReturnCorrection"
			: opType === 3
				? "buyCorrection"
				: opType === 4
					? "buyReturnCorrection"
					: "sellCorrection"
		: opType === 2
			? "sellReturn"
			: opType === 3
				? "buy"
				: opType === 4
					? "buyReturn"
					: "sell";

	const correctionMeta = receipt.isCorrection
		? {
				correctionType:
					receipt.correctionDetails?.tag1173_correctionType === 1
						? "instruction"
						: "self",
				...(receipt.correctionDetails?.tag1178_correctionDocDate
					? { correctionBaseDate: receipt.correctionDetails.tag1178_correctionDocDate.replace(/-/g, ".") }
					: {}),
				...(receipt.correctionDetails?.tag1179_correctionDocNumber
					? { correctionBaseNumber: receipt.correctionDetails.tag1179_correctionDocNumber }
					: {}),
				...(receipt.correctionDetails?.correctionDescription
					? { correctionDescription: receipt.correctionDetails.correctionDescription }
					: {}),
			}
		: {};

	return {
		type: atolType,
		...correctionMeta,
		...(receipt.tag1192_additionalAttribute
			? { additionalAttribute: receipt.tag1192_additionalAttribute }
			: {}),
		taxationType: ATOL_TAXATION_BY_TAG_1055[receipt.tag1055_taxationSystem] ?? "usnIncome",
		operator: {
			name: receipt.tag1021_cashierName,
			vatin: receipt.tag1203_cashierInn || undefined,
		},
		clientInfo: {
			emailOrPhone: receipt.tag1008_customerContact,
		},
		payments: [
			...(receipt.payments.cashKopecks > 0
				? [{ type: "cash", sum: kopecksToRubles(receipt.payments.cashKopecks) }]
				: []),
			...(receipt.payments.electronicCardKopecks > 0 || receipt.payments.sbpKopecks > 0
				? [
						{
							type: "electronically",
							sum: kopecksToRubles(
								receipt.payments.electronicCardKopecks + receipt.payments.sbpKopecks,
							),
						},
					]
				: []),
			...(receipt.payments.prepaidKopecks > 0
				? [{ type: "prepaid", sum: kopecksToRubles(receipt.payments.prepaidKopecks) }]
				: []),
			...(receipt.payments.creditKopecks && receipt.payments.creditKopecks > 0
				? [{ type: "credit", sum: kopecksToRubles(receipt.payments.creditKopecks) }]
				: []),
		],
		items: receipt.items.map((item) => ({
			type: "position",
			name: item.tag1030_subjectName,
			price: kopecksToRubles(item.priceKopecks),
			quantity: item.quantity,
			amount: kopecksToRubles(item.amountKopecks),
			paymentMethod:
				ATOL_PAYMENT_METHOD_BY_TAG_1214[item.tag1214_paymentMethod] ?? "fullPayment",
			paymentObject:
				ATOL_PAYMENT_OBJECT_BY_TAG_1212[item.tag1212_paymentSubject] ?? "service",
			tax: {
				type: (() => {
					const vatType = ATOL_VAT_BY_TAG_1199[item.tag1199_vatRate];
					if (!vatType) {
						throw new RangeError(
							`Неизвестная ставка НДС (тег 1199) для АТОЛ ДТО 10: ${String(item.tag1199_vatRate)}`,
						);
					}
					return vatType;
				})(),
			},
			measurementUnit: ATOL_MEASURE_BY_TAG_2108[item.tag2108_quantityMeasure] ?? "piece",
			...(item.tag2000_markingPayload
				? (() => {
						const tag1260 = Reflect.get(
							item.tag2000_markingPayload,
							"tag1260_industryInfo",
						);
						return {
							imcParams: {
								imcType: "auto",
								imc: item.tag2000_markingPayload.tag1163_markingCode,
								itemEstimatedStatus: "itemPiece",
							},
							...(tag1260 && typeof tag1260 === "object"
								? { industryInfo: [tag1260] }
								: {}),
						};
					})()
				: {}),
		})),
		total: kopecksToRubles(receipt.totalKopecks),
	};
}

export function formatAtolShiftTask(
	type: "openShift" | "closeShift" | "reportX",
	operator?: { name?: string | undefined; vatin?: string | undefined },
): Record<string, unknown> {
	return {
		type,
		operator: {
			name: operator?.name?.trim() || "",
			...(operator?.vatin ? { vatin: operator.vatin } : {}),
		},
	};
}

export type AtolSyncOutcome =
	| { ok: true; firstResult: Record<string, unknown>; rawData: Record<string, unknown> }
	| {
			ok: false;
			errorCode: string;
			errorMessage: string;
			firstResult?: Record<string, unknown>;
			rawData?: Record<string, unknown>;
	  };

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

type AtolResultsInspection =
	| { readonly state: "ready"; readonly firstResult: Record<string, unknown> }
	| { readonly state: "pending"; readonly firstResult: Record<string, unknown> }
	| {
			readonly state: "error";
			readonly firstResult: Record<string, unknown>;
			readonly errorCode: number;
			readonly errorDescription?: string | undefined;
	  }
	| { readonly state: "unknown"; readonly firstResult: Record<string, unknown> };

function inspectAtolResults(rawData: Record<string, unknown>): AtolResultsInspection {
	const results = Array.isArray(rawData.results)
		? rawData.results.filter(isPlainRecord)
		: [rawData];
	const first = results[0] ?? {};
	const topStatus = typeof rawData.status === "string" ? rawData.status : "";

	if (Array.isArray(rawData.results) && results.length === 0) {
		return { state: "pending", firstResult: first };
	}

	for (const entry of results) {
		const payload = isPlainRecord(entry.result) ? entry.result : entry;
		const st = typeof entry.status === "string" ? entry.status : topStatus;
		const errCode =
			typeof payload.errorCode === "number"
				? payload.errorCode
				: typeof entry.errorCode === "number"
					? entry.errorCode
					: 0;
		if (st === "error" || errCode !== 0 || entry.success === false || payload.success === false) {
			const desc =
				typeof entry.errorDescription === "string" && entry.errorDescription
					? entry.errorDescription
					: typeof payload.errorDescription === "string" && payload.errorDescription
						? payload.errorDescription
						: undefined;
			return {
				state: "error",
				firstResult: payload,
				errorCode: errCode,
				...(desc !== undefined ? { errorDescription: desc } : {}),
			};
		}
	}

	if (
		results.some((entry) => {
			const st = typeof entry.status === "string" ? entry.status : topStatus;
			return st === "wait" || st === "inProgress";
		})
	) {
		return { state: "pending", firstResult: first };
	}

	if (
		results.length > 0 &&
		results.every((entry) => {
			const st = typeof entry.status === "string" ? entry.status : topStatus;
			return st === "ready";
		})
	) {
		const payload = isPlainRecord(first.result) ? first.result : first;
		return { state: "ready", firstResult: payload };
	}

	const payload = isPlainRecord(first.result) ? first.result : first;
	return { state: "unknown", firstResult: payload };
}

function delayWithSignal(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal.aborted) {
			reject(signal.reason ?? new Error("ATOL request timed out"));
			return;
		}
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal.reason ?? new Error("ATOL request timed out"));
		};
		signal.addEventListener("abort", onAbort, { once: true });
	});
}

export interface DispatchAtolSyncOptions {
	readonly externalRequestId?: string | undefined;
	readonly checkExistingBeforePost?: boolean | undefined;
	readonly signal?: AbortSignal | undefined;
}

export async function probeAtolRequestUuid(
	cfg: KktLanConfig,
	externalRequestId: string,
	signal?: AbortSignal | undefined,
): Promise<{
	readonly status: "confirmed" | "not_found_404" | "pending" | "error";
	readonly firstResult?: Record<string, unknown> | undefined;
	readonly rawData?: Record<string, unknown> | undefined;
}> {
	const baseUrl = `http://${cfg.host}:${cfg.port}`;
	const resp = await fetch(
		`${baseUrl}/api/v2/requests/${encodeURIComponent(externalRequestId)}`,
		{
			method: "GET",
			headers: { Accept: "application/json" },
			...(signal ? { signal } : {}),
		},
	);
	if (resp.status === 404) {
		return { status: "not_found_404" };
	}
	if (!resp.ok) {
		return { status: "error" };
	}
	const raw: unknown = await resp.json();
	const data = isPlainRecord(raw) ? raw : {};
	const inspected = inspectAtolResults(data);
	if (inspected.state === "ready") {
		return { status: "confirmed", firstResult: inspected.firstResult, rawData: data };
	}
	if (inspected.state === "error") {
		return { status: "error", firstResult: inspected.firstResult, rawData: data };
	}
	return { status: "pending", firstResult: inspected.firstResult, rawData: data };
}

/**
 * Dispatches an ATOL Driver v10 Web Server REST v2 job (`POST /api/v2/requests`)
 * and polls `GET /api/v2/requests/{uuid}` until ready or error within the shared deadline.
 * When `externalRequestId` + `checkExistingBeforePost` are provided, inspects `GET /api/v2/requests/{uuid}`
 * BEFORE issuing `POST` so network drops never produce duplicate fiscal receipts.
 */
export async function dispatchAtolSyncTask(
	cfg: KktLanConfig,
	task: Record<string, unknown>,
	contextLabel: string,
	defaultTimeoutMs = 5000,
	options: DispatchAtolSyncOptions = {},
): Promise<AtolSyncOutcome> {
	const controller = new AbortController();
	const timeoutMs = cfg.timeoutMs || defaultTimeoutMs;
	const timeoutTimer = setTimeout(() => controller.abort(), timeoutMs);
	const onExternalAbort = () => controller.abort();
	if (options.signal) {
		if (options.signal.aborted) {
			controller.abort();
		} else {
			options.signal.addEventListener("abort", onExternalAbort, { once: true });
		}
	}
	const requestUuid =
		options.externalRequestId?.trim() ||
		cfg.externalRequestId?.trim() ||
		randomUUID();
	const baseUrl = `http://${cfg.host}:${cfg.port}`;

	try {
		let alreadySubmitted = false;
		let rawData: Record<string, unknown> = {};
		let lastHttpStatus = 200;

		if (options.checkExistingBeforePost && requestUuid) {
			try {
				const existingResp = await fetch(
					`${baseUrl}/api/v2/requests/${encodeURIComponent(requestUuid)}`,
					{
						method: "GET",
						headers: { Accept: "application/json" },
						signal: controller.signal,
					},
				);
				if (existingResp.ok) {
					const existingRaw: unknown = await existingResp.json();
					const existingData: Record<string, unknown> = isPlainRecord(existingRaw)
						? existingRaw
						: {};
					const existingInspected = inspectAtolResults(existingData);
					if (existingInspected.state === "ready") {
						return { ok: true, firstResult: existingInspected.firstResult, rawData: existingData };
					}
					if (existingInspected.state === "error") {
						const code =
							existingInspected.errorCode !== 0
								? `ATOL_ERR_${existingInspected.errorCode}`
								: "ATOL_TASK_ERROR";
						return {
							ok: false,
							errorCode: code,
							errorMessage:
								existingInspected.errorDescription ||
								mapAtolErrorCode(existingInspected.errorCode || 1),
							firstResult: existingInspected.firstResult,
							rawData: existingData,
						};
					}
					if (existingInspected.state === "pending") {
						alreadySubmitted = true;
						rawData = existingData;
						lastHttpStatus = existingResp.status;
					}
				}
			} catch (err: unknown) {
				// 404 or transient GET error — proceed to idempotent POST with same UUID
				logger.debug(
					{ err: safeLogError(err), requestUuid, host: cfg.host, port: cfg.port },
					"ATOL pre-POST idempotency check failed; proceeding to POST",
				);
			}
		}

		if (!alreadySubmitted) {
			// ATOL DTO 10 Web Server API v2 (`POST /api/v2/requests`) expects `request` to be an array.
			// https://integration.atol.ru/ (Web Requests REST API v2)
			const resp = await fetch(`${baseUrl}/api/v2/requests`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					uuid: requestUuid,
					request: [task],
				}),
				signal: controller.signal,
			});

			if (!resp.ok) {
				return {
					ok: false,
					errorCode: `ATOL_HTTP_${resp.status}`,
					errorMessage: `Ошибка связи с Web-сервером АТОЛ ${contextLabel}: HTTP ${resp.status}`,
				};
			}

			lastHttpStatus = resp.status;
			const parsedRaw: unknown = await resp.json();
			rawData = isPlainRecord(parsedRaw) ? parsedRaw : {};
		}

		let inspected = inspectAtolResults(rawData);

		while (
			inspected.state === "pending" ||
			(inspected.state === "unknown" && lastHttpStatus === 201 && !Array.isArray(rawData.results))
		) {
			await delayWithSignal(80, controller.signal);
			const pollResp = await fetch(`${baseUrl}/api/v2/requests/${encodeURIComponent(requestUuid)}`, {
				method: "GET",
				headers: { Accept: "application/json" },
				signal: controller.signal,
			});
			if (!pollResp.ok) {
				return {
					ok: false,
					errorCode: `ATOL_HTTP_${pollResp.status}`,
					errorMessage: `Ошибка опроса задачи АТОЛ ${contextLabel}: HTTP ${pollResp.status}`,
				};
			}
			lastHttpStatus = pollResp.status;
			const polledRaw: unknown = await pollResp.json();
			rawData = isPlainRecord(polledRaw) ? polledRaw : {};
			inspected = inspectAtolResults(rawData);
		}

		if (inspected.state === "error") {
			const code =
				inspected.errorCode !== 0 ? `ATOL_ERR_${inspected.errorCode}` : "ATOL_TASK_ERROR";
			return {
				ok: false,
				errorCode: code,
				errorMessage: inspected.errorDescription || mapAtolErrorCode(inspected.errorCode || 1),
				firstResult: inspected.firstResult,
				rawData,
			};
		}

		return { ok: true, firstResult: inspected.firstResult, rawData };
	} finally {
		clearTimeout(timeoutTimer);
		if (options.signal) {
			options.signal.removeEventListener("abort", onExternalAbort);
		}
	}
}

export const MAX_SHTRIKH_DATA_BYTES = 250;
export const MAX_SHTRIKH_RX_BYTES = 64 * 1024;

export function formatShtrikhMCommandPacket(
	commandCode: number,
	dataBuffer: Buffer = Buffer.alloc(0),
	password = 30,
): Buffer {
	if (dataBuffer.length > MAX_SHTRIKH_DATA_BYTES) {
		throw new RangeError(
			`Длина данных команды ШТРИХ-М (${dataBuffer.length} Б) превышает максимум ${MAX_SHTRIKH_DATA_BYTES} Б`,
		);
	}
	const passwordBuf = Buffer.alloc(4);
	passwordBuf.writeUInt32LE(password, 0);

	const length = 1 + 4 + dataBuffer.length;
	const header = Buffer.from([0x02, length, commandCode]);
	const payload = Buffer.concat([header, passwordBuf, dataBuffer]);

	let crc = 0;
	for (let i = 1; i < payload.length; i++) {
		crc ^= payload[i] ?? 0;
	}
	return Buffer.concat([payload, Buffer.from([crc])]);
}

/**
 * Shtrikh-M FFD 1.2 Extended Command (`0xFF` + subCommand: `0x4D` Position v2, `0x46` TLV tag, `0x45` Close v2, `0x39` FN/OFD status).
 */
export function formatShtrikhExtendedPacket(
	subCommand: number,
	dataBuffer: Buffer = Buffer.alloc(0),
	password = 30,
): Buffer {
	return formatShtrikhMCommandPacket(
		0xff,
		Buffer.concat([Buffer.from([subCommand & 0xff]), dataBuffer]),
		password,
	);
}

/**
 * Encodes FFD 1.2 TLV attribute for Shtrikh-M command `0xFF 0x46` (Tag LE16 + Len LE16 + Value bytes).
 */
export function buildShtrikhTlvTag(tag: number, value: Buffer | string): Buffer {
	const valBuf = Buffer.isBuffer(value) ? value : encodeWindows1251(value);
	const hdr = Buffer.alloc(4);
	hdr.writeUInt16LE(tag & 0xffff, 0);
	hdr.writeUInt16LE(valBuf.length, 2);
	return Buffer.concat([hdr, valBuf]);
}

export function formatShtrikhShiftPacket(
	type: "openShift" | "closeShift" | "reportX",
	password = 30,
): Buffer {
	const commandCode =
		type === "openShift" ? 0xe0 : type === "closeShift" ? 0x21 : 0x20;
	return formatShtrikhMCommandPacket(commandCode, Buffer.alloc(0), password);
}

const SHTRIKH_ENQ = 0x05;
const SHTRIKH_ACK = 0x06;
const SHTRIKH_NAK = 0x15;
const SHTRIKH_STX = 0x02;

function computeShtrikhLrc(frameWithoutLrc: Buffer): number {
	let crc = 0;
	for (let i = 1; i < frameWithoutLrc.length; i++) {
		crc ^= frameWithoutLrc[i] ?? 0;
	}
	return crc;
}

/**
 * Executes Shtrikh-M link-layer command exchange:
 * `ENQ (0x05)` -> `NAK (0x15)` -> `STX packet` -> `ACK (0x06) + STX response + LRC` -> `ACK (0x06)`.
 */
export async function sendShtrikhCommand(
	host: string,
	port: number,
	packet: Buffer,
	timeoutMs = 3000,
	signal?: AbortSignal | undefined,
): Promise<{ success: boolean; data?: Buffer; errorCode?: number; errorMessage?: string }> {
	if (signal?.aborted) {
		return {
			success: false,
			errorMessage: `Обмен командами с ШТРИХ-М отменён (${host}:${port}): aborted`,
		};
	}
	return new Promise((resolve) => {
		const socket = new net.Socket();
		let hasResolved = false;
		let rx = Buffer.alloc(0);
		let totalRxBytes = 0;
		let phase: "await_enq_reply" | "await_packet_ack" | "await_stx_frame" | "drain_buffered_stx" =
			"await_enq_reply";
		let packetSent = false;

		const onAbort = () => {
			onDone({
				success: false,
				errorMessage: `Таймаут обмена командами с ШТРИХ-М (${host}:${port}): aborted`,
			});
		};

		const onDone = (res: {
			success: boolean;
			data?: Buffer;
			errorCode?: number;
			errorMessage?: string;
		}) => {
			if (hasResolved) return;
			hasResolved = true;
			if (signal) {
				signal.removeEventListener("abort", onAbort);
			}
			socket.destroy();
			resolve(res);
		};

		const processRx = () => {
			while (rx.length > 0 && !hasResolved) {
				if (phase === "await_enq_reply") {
					const b = rx[0];
					if (b === undefined) break;
					if (b === SHTRIKH_NAK) {
						rx = rx.subarray(1);
						phase = "await_packet_ack";
						packetSent = true;
						socket.write(packet);
						continue;
					}
					if (b === SHTRIKH_ACK) {
						rx = rx.subarray(1);
						phase = "drain_buffered_stx";
						continue;
					}
					if (b === SHTRIKH_STX) {
						// Fallback for simplified peers that bypass ENQ/NAK and expect/send STX frame directly
						phase = "await_stx_frame";
						continue;
					}
					rx = rx.subarray(1);
					continue;
				}

				if (phase === "drain_buffered_stx") {
					if (rx[0] !== SHTRIKH_STX) {
						rx = rx.subarray(1);
						continue;
					}
					if (rx.length < 3) return;
					const len = rx[1] ?? 0;
					const frameLen = len + 3;
					if (rx.length < frameLen) return;
					rx = rx.subarray(frameLen);
					socket.write(Buffer.from([SHTRIKH_ACK]));
					phase = "await_enq_reply";
					socket.write(Buffer.from([SHTRIKH_ENQ]));
					continue;
				}

				if (phase === "await_packet_ack") {
					const b = rx[0];
					if (b === undefined) break;
					if (b === SHTRIKH_ACK) {
						rx = rx.subarray(1);
						phase = "await_stx_frame";
						continue;
					}
					if (b === SHTRIKH_NAK) {
						onDone({
							success: false,
							errorCode: 0x4a,
							errorMessage: "ШТРИХ-М отклонил команду (NAK / ошибка контрольной суммы)",
						});
						return;
					}
					if (b === SHTRIKH_STX) {
						phase = "await_stx_frame";
						continue;
					}
					rx = rx.subarray(1);
					continue;
				}

				if (phase === "await_stx_frame") {
					if (rx[0] !== SHTRIKH_STX) {
						rx = rx.subarray(1);
						continue;
					}
					if (rx.length < 3) return;
					const length = rx[1] ?? 0;
					const fullLen = length + 3; // STX + len + body(len) + LRC
					if (rx.length < fullLen) return;

					const frame = rx.subarray(0, fullLen);
					rx = rx.subarray(fullLen);
					const expectedLrc = computeShtrikhLrc(frame.subarray(0, fullLen - 1));
					const actualLrc = frame[fullLen - 1] ?? 0;

					if (expectedLrc !== actualLrc) {
						socket.write(Buffer.from([SHTRIKH_NAK]));
						onDone({
							success: false,
							errorCode: 0x4a,
							errorMessage: mapShtrikhErrorCode(0x4a),
							data: frame,
						});
						return;
					}

					socket.write(Buffer.from([SHTRIKH_ACK]));
					if (!packetSent) {
						packetSent = true;
						socket.write(packet);
					}

					const errorCode = frame[3] ?? 0;
					if (errorCode !== 0) {
						onDone({
							success: false,
							errorCode,
							errorMessage: mapShtrikhErrorCode(errorCode),
							data: frame,
						});
					} else {
						onDone({ success: true, errorCode: 0, data: frame });
					}
					return;
				}
			}
		};

		if (signal) {
			signal.addEventListener("abort", onAbort, { once: true });
		}
		socket.setTimeout(timeoutMs);
		socket.once("connect", () => {
			socket.write(Buffer.from([SHTRIKH_ENQ]));
		});
		socket.on("data", (chunk) => {
			const chunkBuf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
			totalRxBytes += chunkBuf.length;
			if (rx.length + chunkBuf.length > MAX_SHTRIKH_RX_BYTES || totalRxBytes > MAX_SHTRIKH_RX_BYTES) {
				onDone({
					success: false,
					errorMessage: `Переполнение буфера приёма ШТРИХ-М (> ${MAX_SHTRIKH_RX_BYTES} Б)`,
				});
				return;
			}
			rx = Buffer.concat([rx, chunkBuf]);
			processRx();
		});
		socket.once("timeout", () => {
			onDone({
				success: false,
				errorMessage: `Таймаут обмена командами с ШТРИХ-М (${host}:${port})`,
			});
		});
		socket.once("error", (err) => {
			onDone({
				success: false,
				errorMessage: `Ошибка сокета ШТРИХ-М: ${err.message}`,
			});
		});
		socket.once("end", () => {
			if (!hasResolved) {
				onDone({
					success: false,
					errorMessage: `ШТРИХ-М разорвал соединение до завершения ответа (${host}:${port})`,
				});
			}
		});

		try {
			socket.connect(port, host);
		} catch (err: unknown) {
			onDone({
				success: false,
				errorMessage: err instanceof Error ? err.message : String(err),
			});
		}
	});
}
