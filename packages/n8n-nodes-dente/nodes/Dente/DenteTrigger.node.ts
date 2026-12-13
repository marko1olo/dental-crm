import crypto from "node:crypto";
import type {
	DenteNodeExecutionItem,
	DenteNodeType,
	DenteNodeTypeDescription,
	DenteWebhookContext,
	DenteWebhookResponseData,
	JsonObject,
	JsonValue,
} from "./n8nTypes.js";

function isPlainRecord(val: unknown): val is Record<string, unknown> {
	return Boolean(val) && typeof val === "object" && !Array.isArray(val);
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

function readHeaderCaseInsensitive(
	headers: Readonly<Record<string, string | string[] | undefined>>,
	targetName: string,
): string | undefined {
	const lowerTarget = targetName.toLowerCase();
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() !== lowerTarget) continue;
		const first = Array.isArray(value) ? value[0] : value;
		if (typeof first === "string" && first.trim().length > 0) {
			return first.trim();
		}
	}
	return undefined;
}

/**
 * Constant-time HMAC-SHA256 verification for DENTE `X-Dente-Signature` header (`sha256=<hex>`).
 */
export function verifyDenteWebhookSignature(params: {
	readonly rawBody: Buffer | string;
	readonly signatureHeader: string | undefined;
	readonly webhookSecret: string;
}): boolean {
	if (!params.webhookSecret.trim() || !params.signatureHeader) {
		return false;
	}
	const cleanedHex = params.signatureHeader
		.replace(/^sha256=/i, "")
		.trim()
		.toLowerCase();
	if (!/^[0-9a-f]{64}$/.test(cleanedHex)) {
		return false;
	}
	const bodyBuf = Buffer.isBuffer(params.rawBody)
		? params.rawBody
		: Buffer.from(params.rawBody, "utf8");
	const expectedHex = crypto
		.createHmac("sha256", params.webhookSecret.trim())
		.update(bodyBuf)
		.digest("hex");
	const expectedBuf = Buffer.from(expectedHex, "hex");
	const actualBuf = Buffer.from(cleanedHex, "hex");
	return (
		expectedBuf.length === actualBuf.length &&
		crypto.timingSafeEqual(expectedBuf, actualBuf)
	);
}

export class DenteTrigger implements DenteNodeType {
	readonly description: DenteNodeTypeDescription = {
		displayName: "DENTE CRM Trigger",
		name: "denteTrigger",
		group: ["trigger"],
		version: 1,
		description: "Принимает подписанные события DENTE CRM с проверкой HMAC-SHA256",
		defaults: { name: "DENTE CRM Trigger" },
		inputs: [],
		outputs: ["main"],
		credentials: [{ name: "denteApi", required: true }],
		webhooks: [
			{
				name: "default",
				httpMethod: "POST",
				responseMode: "onReceived",
				path: "dente-webhook",
			},
		],
		properties: [
			{
				displayName: "События",
				name: "events",
				type: "multiOptions",
				default: ["appointment.created", "payment.completed"],
				required: true,
				options: [
					{ name: "Создание записи (appointment.created)", value: "appointment.created" },
					{ name: "Смена статуса записи (appointment.status_changed)", value: "appointment.status_changed" },
					{ name: "Новый пациент (patient.created)", value: "patient.created" },
					{ name: "Успешная оплата (payment.completed)", value: "payment.completed" },
					{ name: "Возврат оплаты (payment.refunded)", value: "payment.refunded" },
					{ name: "Утверждён план лечения (treatment_plan.approved)", value: "treatment_plan.approved" },
					{ name: "Смена этапа лида (lead.stage_changed)", value: "lead.stage_changed" },
					{ name: "Тестовый вебхук (webhook.test)", value: "webhook.test" },
				],
			},
		],
	};

	async webhook(
		this: DenteWebhookContext,
	): Promise<DenteWebhookResponseData> {
		const req = this.getRequestObject();
		const res = this.getResponseObject();
		const credentials = await this.getCredentials("denteApi");
		const webhookSecret =
			typeof credentials.webhookSecret === "string"
				? credentials.webhookSecret
				: "";

		const rawBody =
			req.rawBody !== undefined
				? req.rawBody
				: JSON.stringify(req.body ?? {});
		const sigHeader = readHeaderCaseInsensitive(
			req.headers,
			"x-dente-signature",
		);

		if (
			!verifyDenteWebhookSignature({
				rawBody,
				signatureHeader: sigHeader,
				webhookSecret,
			})
		) {
			res.status(401).json({
				error: "WebhookSignatureInvalid",
				message: "Неверная HMAC-SHA256 подпись события DENTE CRM.",
			});
			return { webhookResponse: { ok: false } };
		}

		const bodyObj = isPlainRecord(req.body) ? req.body : {};
		const eventType =
			typeof bodyObj.eventType === "string"
				? bodyObj.eventType
				: readHeaderCaseInsensitive(req.headers, "x-dente-event") ?? "";
		const subscribedRaw = this.getNodeParameter("events");
		const subscribed = Array.isArray(subscribedRaw)
			? subscribedRaw.filter((item): item is string => typeof item === "string")
			: [];

		if (subscribed.length > 0 && eventType && !subscribed.includes(eventType)) {
			return { webhookResponse: { ok: true, ignored: true } };
		}

		const deliveryId =
			readHeaderCaseInsensitive(req.headers, "x-dente-delivery") ?? "";
		const itemJson: JsonObject = {
			eventId: typeof bodyObj.eventId === "string" ? bodyObj.eventId : "",
			eventType,
			deliveryId,
			occurredAt:
				typeof bodyObj.occurredAt === "string" ? bodyObj.occurredAt : "",
			data: toJsonValue(bodyObj.data ?? {}),
		};
		const item: DenteNodeExecutionItem = { json: itemJson };

		return {
			workflowData: [[item]],
			webhookResponse: { ok: true },
		};
	}
}
