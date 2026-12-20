import crypto from "node:crypto";
import type {
	DenteExecuteContext,
	DenteNodeExecutionItem,
	DenteNodeType,
	DenteNodeTypeDescription,
	JsonObject,
	JsonValue,
} from "./n8nTypes.js";

const DEFAULT_HTTP_TIMEOUT_MS = 10_000;

function isPlainRecord(val: unknown): val is Record<string, unknown> {
	return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

/**
 * UUIDv7 (GEMINI.md 8d/8zp: Idempotency-Key обязан быть UUIDv7).
 * Инлайн-копия канонического generateUuidV7 из @dental/shared (sync/hashing.ts):
 * n8n-пакет сознательно без runtime-зависимостей. 48-битный unix-ts в мс,
 * monotonic-счётчик внутри одной миллисекунды, версия 7, вариант 10 (RFC 9562).
 */
let lastTimestampMs = 0;
let sequenceCounter = 0;
export function generateUuidV7(): string {
	const now = Date.now();
	if (now === lastTimestampMs) {
		sequenceCounter = (sequenceCounter + 1) & 0xfff;
	} else {
		lastTimestampMs = now;
		sequenceCounter = 0;
	}
	const bytes = new Uint8Array(crypto.randomBytes(16));
	bytes[0] = Math.floor(now / 0x10000000000) & 0xff;
	bytes[1] = Math.floor(now / 0x100000000) & 0xff;
	bytes[2] = Math.floor(now / 0x1000000) & 0xff;
	bytes[3] = Math.floor(now / 0x10000) & 0xff;
	bytes[4] = Math.floor(now / 0x100) & 0xff;
	bytes[5] = now & 0xff;
	bytes[6] = 0x70 | ((sequenceCounter >> 8) & 0x0f);
	bytes[7] = sequenceCounter & 0xff;
	bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
	const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function toJsonValue(val: unknown): JsonValue {
	if (
		val === null ||
		typeof val === "string" ||
		typeof val === "number" ||
		typeof val === "boolean"
	) {
		return val;
	}
	if (Array.isArray(val)) {
		return val.map((item) => toJsonValue(item));
	}
	if (isPlainRecord(val)) {
		const out: Record<string, JsonValue> = {};
		for (const [k, v] of Object.entries(val)) {
			if (v !== undefined) {
				out[k] = toJsonValue(v);
			}
		}
		return out;
	}
	return String(val);
}

function toJsonObject(val: unknown): JsonObject {
	if (isPlainRecord(val)) {
		const out: Record<string, JsonValue> = {};
		for (const [k, v] of Object.entries(val)) {
			if (v !== undefined) {
				out[k] = toJsonValue(v);
			}
		}
		return out;
	}
	return { data: toJsonValue(val) };
}

function readStrParam(
	ctx: DenteExecuteContext,
	name: string,
	index: number,
	fallback = "",
): string {
	const raw = ctx.getNodeParameter(name, index);
	return typeof raw === "string" ? raw.trim() : fallback;
}

function readNumParam(
	ctx: DenteExecuteContext,
	name: string,
	index: number,
	fallback: number,
): number {
	const raw = ctx.getNodeParameter(name, index);
	return typeof raw === "number" && Number.isFinite(raw) ? raw : fallback;
}

export interface DenteRequestTransport {
	readonly fetchFn?: typeof fetch | undefined;
	readonly timeoutMs?: number | undefined;
}

export async function callDenteOpenApi(
	params: {
		readonly baseUrl: string;
		readonly apiKey: string;
		readonly method: "GET" | "POST" | "PATCH" | "DELETE";
		readonly path: string;
		readonly body?: Record<string, unknown> | undefined;
	},
	transport: DenteRequestTransport = {},
): Promise<JsonObject> {
	const cleanBase = params.baseUrl.trim().replace(/\/+$/, "");
	const cleanPath = params.path.startsWith("/") ? params.path : `/${params.path}`;
	const fetchImpl = transport.fetchFn ?? globalThis.fetch;
	const timeoutMs = transport.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;

	const headers: Record<string, string> = {
		Authorization: `Bearer ${params.apiKey.trim()}`,
		Accept: "application/json",
	};
	if (params.method !== "GET") {
		headers["Content-Type"] = "application/json; charset=utf-8";
		headers["Idempotency-Key"] = generateUuidV7();
	}

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	let response: Response;
	try {
		response = await fetchImpl(`${cleanBase}${cleanPath}`, {
			method: params.method,
			headers,
			signal: controller.signal,
			...(params.body ? { body: JSON.stringify(params.body) } : {}),
		});
	} finally {
		clearTimeout(timer);
	}

	const rawText = await response.text();
	let decoded: unknown = {};
	if (rawText.trim().length > 0) {
		try {
			decoded = JSON.parse(rawText);
		} catch {
			decoded = { rawText };
		}
	}

	if (!response.ok) {
		const msg =
			isPlainRecord(decoded) && typeof decoded.message === "string"
				? decoded.message
				: `DENTE API HTTP ${response.status}`;
		throw new Error(msg);
	}

	return toJsonObject(decoded);
}

export class Dente implements DenteNodeType {
	readonly description: DenteNodeTypeDescription = {
		displayName: "DENTE CRM",
		name: "dente",
		group: ["transform"],
		version: 1,
		description: "Работа с Open Platform BI, платежами и синхронизацией календаря DENTE CRM",
		defaults: { name: "DENTE CRM" },
		inputs: ["main"],
		outputs: ["main"],
		credentials: [{ name: "denteApi", required: true }],
		properties: [
			{
				displayName: "Ресурс",
				name: "resource",
				type: "options",
				default: "biFacts",
				options: [
					{ name: "BI Факты (Open API v2)", value: "biFacts" },
					{ name: "Онлайн-оплата (Эквайринг)", value: "acquiring" },
					{ name: "Вебхуки Open Platform", value: "webhooks" },
					{ name: "Календарь врача (CalDAV)", value: "calendar" },
				],
			},
			{
				displayName: "Операция",
				name: "operation",
				type: "options",
				default: "getVisits",
				options: [
					{ name: "Получить факты визитов", value: "getVisits" },
					{ name: "Получить факты платежей", value: "getPayments" },
					{ name: "Получить юнит-экономику", value: "getUnitEconomics" },
					{ name: "Создать ссылку на оплату", value: "createPaymentLink" },
					{ name: "Список подписок вебхуков", value: "listWebhooks" },
					{ name: "Отправить тестовый вебхук", value: "testWebhook" },
					{ name: "Запустить push календаря", value: "calendarPush" },
					{ name: "Запустить pull календаря", value: "calendarPull" },
				],
			},
			{
				displayName: "Лимит записей",
				name: "limit",
				type: "number",
				default: 50,
				displayOptions: {
					show: { resource: ["biFacts"] },
				},
			},
			{
				displayName: "Провайдер оплаты",
				name: "provider",
				type: "options",
				default: "tbank",
				options: [
					{ name: "Т-Банк", value: "tbank" },
					{ name: "ЮKassa", value: "yookassa" },
					{ name: "Альфа-Банк", value: "alfa" },
					{ name: "Точка", value: "tochka" },
					{ name: "Stripe", value: "stripe" },
					{ name: "Kaspi Pay", value: "kaspi" },
					{ name: "Payme", value: "payme" },
					{ name: "Click", value: "click" },
				],
				displayOptions: {
					show: { operation: ["createPaymentLink"] },
				},
			},
			{
				displayName: "ID пациента (UUID)",
				name: "patientId",
				type: "string",
				default: "",
				displayOptions: {
					show: { operation: ["createPaymentLink"] },
				},
			},
			{
				displayName: "Сумма (в копейках / тиынах / центах)",
				name: "amountKopecks",
				type: "number",
				default: 100000,
				displayOptions: {
					show: { operation: ["createPaymentLink"] },
				},
			},
			{
				displayName: "ID врача (UUID, для календаря)",
				name: "doctorUserId",
				type: "string",
				default: "",
				description:
					"Врач, чей CalDAV-календарь синхронизировать. Обязателен для calendarPush/calendarPull: API-ключ не привязан к личной сессии сотрудника.",
				displayOptions: {
					show: { operation: ["calendarPush", "calendarPull"] },
				},
			},
			{
				displayName: "ID подписки вебхука (UUID)",
				name: "subscriptionId",
				type: "string",
				default: "",
				displayOptions: {
					show: { operation: ["testWebhook"] },
				},
			},
		],
	};

	async execute(
		this: DenteExecuteContext,
	): Promise<readonly (readonly DenteNodeExecutionItem[])[]> {
		const items = this.getInputData();
		const credentials = await this.getCredentials("denteApi");
		const baseUrl =
			typeof credentials.baseUrl === "string" ? credentials.baseUrl : "";
		const apiKey =
			typeof credentials.apiKey === "string" ? credentials.apiKey : "";
		if (!baseUrl || !apiKey) {
			throw new Error("Не заполнены Base URL или API Key в учётных данных DENTE CRM.");
		}

		const results: DenteNodeExecutionItem[] = [];
		const loopCount = Math.max(1, items.length);

		for (let i = 0; i < loopCount; i += 1) {
			const operation = readStrParam(this, "operation", i, "getVisits");
			let data: JsonObject;

			switch (operation) {
				case "getVisits": {
					const limit = readNumParam(this, "limit", i, 50);
					data = await callDenteOpenApi({
						baseUrl,
						apiKey,
						method: "GET",
						path: `/api/open/v2/bi/facts/visits?limit=${limit}`,
					});
					break;
				}
				case "getPayments": {
					const limit = readNumParam(this, "limit", i, 50);
					data = await callDenteOpenApi({
						baseUrl,
						apiKey,
						method: "GET",
						path: `/api/open/v2/bi/facts/payments?limit=${limit}`,
					});
					break;
				}
				case "getUnitEconomics": {
					const limit = readNumParam(this, "limit", i, 50);
					data = await callDenteOpenApi({
						baseUrl,
						apiKey,
						method: "GET",
						path: `/api/open/v2/bi/facts/unit-economics?limit=${limit}`,
					});
					break;
				}
				case "createPaymentLink": {
					const provider = readStrParam(this, "provider", i, "tbank");
					const patientId = readStrParam(this, "patientId", i);
					const amountKopecks = readNumParam(this, "amountKopecks", i, 0);
					data = await callDenteOpenApi({
						baseUrl,
						apiKey,
						method: "POST",
						path: "/api/acquiring/payments",
						body: {
							provider,
							patientId,
							amountKopecks,
						},
					});
					break;
				}
				case "listWebhooks": {
					data = await callDenteOpenApi({
						baseUrl,
						apiKey,
						method: "GET",
						path: "/api/platform/webhooks",
					});
					break;
				}
				case "testWebhook": {
					const subscriptionId = readStrParam(this, "subscriptionId", i);
					data = await callDenteOpenApi({
						baseUrl,
						apiKey,
						method: "POST",
						path: `/api/platform/webhooks/${encodeURIComponent(subscriptionId)}/test`,
						body: {},
					});
					break;
				}
				case "calendarPush": {
					const doctorUserId = readStrParam(this, "doctorUserId", i);
					data = await callDenteOpenApi({
						baseUrl,
						apiKey,
						method: "POST",
						path: "/api/integrations/calendar-sync/push",
						body: doctorUserId ? { doctorUserId } : {},
					});
					break;
				}
				case "calendarPull": {
					const doctorUserId = readStrParam(this, "doctorUserId", i);
					data = await callDenteOpenApi({
						baseUrl,
						apiKey,
						method: "POST",
						path: "/api/integrations/calendar-sync/pull",
						body: doctorUserId ? { doctorUserId } : {},
					});
					break;
				}
				default:
					throw new Error(`Неизвестная операция DENTE: ${operation}`);
			}

			results.push({ json: data });
		}

		return [results];
	}
}
