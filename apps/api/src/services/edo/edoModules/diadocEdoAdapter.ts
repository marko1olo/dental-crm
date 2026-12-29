import { createHash } from "node:crypto";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import {
	decodeXmlBytesWithDeclaredEncoding,
	isPlainRecord,
	readStr,
	ssrfSafeEdoFetch,
	ssrfSafeEdoFetchBytes,
} from "./edoHttpTransport.js";
import {
	DIADOC_DEFAULT_BASE_URL,
	type DiadocAdapterConfig,
	EdoDocumentError,
	type EdoHealthProbeResult,
	type EdoInboundDocumentItem,
	type EdoSendUpdInput,
	type EdoSendUpdResult,
	type IEdoDocumentAdapter,
} from "./edoTypes.js";
import { validateAndParseInboundUpd503 } from "./upd503Parser.pure.js";

const logger = createApiLogger("diadocEdoAdapter");

export class DiadocEdoAdapter implements IEdoDocumentAdapter {
	readonly providerCode = "diadoc" as const;
	private readonly baseUrl: string;
	private readonly authHeader: string;

	constructor(private readonly config: DiadocAdapterConfig) {
		if (!config.apiClientId.trim() || !config.authToken.trim() || !config.boxId.trim()) {
			throw new EdoDocumentError(
				"DIADOC_NOT_CONFIGURED",
				"Диадок требует apiClientId, authToken и boxId.",
				501,
			);
		}
		this.baseUrl = (config.baseUrl || DIADOC_DEFAULT_BASE_URL).replace(/\/+$/, "");
		this.authHeader = `DiadocAuth ddauth_api_client_id=${config.apiClientId.trim()},ddauth_token=${config.authToken.trim()}`;
	}

	async sendUpd503(input: EdoSendUpdInput): Promise<EdoSendUpdResult> {
		// Validate generated/incoming XML strictly before outbound dispatch
		const parsedUpd = validateAndParseInboundUpd503(input.updXml);
		const sha256 = createHash("sha256").update(input.updXml, "utf8").digest("hex");

		// Kontur.Diadoc V3/PostMessage DocumentAttachments contract:
		// https://developer.kontur.ru/doc/diadoc-api/http/PostMessage.html
		const body = {
			FromBoxId: this.config.boxId.trim(),
			ToBoxId: input.counterpartyBoxId,
			IsDraft: false,
			DocumentAttachments: [
				{
					TypeNamedId: "UniversalTransferDocument",
					Function: parsedUpd.documentFunction || "СЧФДОП",
					Version: "utd970_05_03_01",
					SignedContent: {
						Content: Buffer.from(input.updXml, "utf8").toString("base64"),
						...(input.signatureBase64 ? { Signature: input.signatureBase64 } : {}),
					},
					NeedRecipientSignature: input.needRecipientSignature ?? true,
					Comment: input.comment ?? "УПД 5.03 из DENTE CRM",
				},
			],
		};

		const res = await ssrfSafeEdoFetch(
			this.providerCode,
			`edo:${input.organizationId}:diadoc`,
			`${this.baseUrl}/V3/PostMessage`,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Accept: "application/json",
					Authorization: this.authHeader,
					...(input.idempotencyKey ? { "X-Request-ID": input.idempotencyKey } : {}),
				},
				body: JSON.stringify(body),
			},
			this.config.transport,
		);

		if (!res.ok) {
			throw new EdoDocumentError(
				`DIADOC_HTTP_${res.status}`,
				`Ошибка отправки УПД в Диадок (HTTP ${res.status}).`,
				502,
			);
		}

		const entities = Array.isArray(res.data.Entities) ? res.data.Entities : [];
		const firstEntity = isPlainRecord(entities[0]) ? entities[0] : {};
		return {
			providerCode: this.providerCode,
			messageId: readStr(res.data, "MessageId") ?? sha256.slice(0, 16),
			documentId: readStr(firstEntity, "EntityId") ?? sha256.slice(0, 16),
			sha256,
			status: "sent",
		};
	}

	async fetchInboundUpd503(params: {
		readonly organizationId: string;
		readonly limit?: number | undefined;
	}): Promise<readonly EdoInboundDocumentItem[]> {
		const res = await ssrfSafeEdoFetch(
			this.providerCode,
			`edo:${params.organizationId}:diadoc`,
			`${this.baseUrl}/V3/GetDocuments?boxId=${encodeURIComponent(this.config.boxId.trim())}&filterCategory=Any.Inbound&count=${String(params.limit ?? 20)}`,
			{
				method: "GET",
				headers: {
					Accept: "application/json",
					Authorization: this.authHeader,
				},
			},
			this.config.transport,
		);
		if (!res.ok) {
			throw new EdoDocumentError(
				`DIADOC_HTTP_${res.status}`,
				`Ошибка получения входящих УПД из Диадок (HTTP ${res.status}).`,
				502,
			);
		}

		const docs = Array.isArray(res.data.Documents) ? res.data.Documents : [];
		const out: EdoInboundDocumentItem[] = [];
		for (const doc of docs) {
			if (!isPlainRecord(doc)) continue;
			const entityId = readStr(doc, "EntityId") ?? readStr(doc, "DocumentId");
			const messageId = readStr(doc, "MessageId");
			const inlineXml = readStr(doc, "XmlContent");
			let xmlPayload = inlineXml;

			if (!xmlPayload && entityId && messageId) {
				// Kontur.Diadoc V4/GetEntityContent returns raw binary bytes (often windows-1251 XML):
				// https://developer.kontur.ru/doc/diadoc-api/http/GetEntityContent.html
				const contentRes = await ssrfSafeEdoFetchBytes(
					`edo:${params.organizationId}:diadoc`,
					`${this.baseUrl}/V4/GetEntityContent?boxId=${encodeURIComponent(this.config.boxId.trim())}&messageId=${encodeURIComponent(messageId)}&entityId=${encodeURIComponent(entityId)}`,
					{
						method: "GET",
						headers: {
							Accept: "application/xml, application/octet-stream, */*",
							Authorization: this.authHeader,
						},
					},
					this.config.transport,
				);
				if (contentRes.ok && contentRes.bytes.byteLength > 0) {
					xmlPayload = decodeXmlBytesWithDeclaredEncoding(
						contentRes.bytes,
						contentRes.contentType,
					);
				}
			}
			if (!xmlPayload || !entityId) continue;
			const parsedUpd = validateAndParseInboundUpd503(xmlPayload);
			out.push({
				providerCode: this.providerCode,
				externalDocumentId: entityId,
				title: readStr(doc, "Title") ?? `УПД ${parsedUpd.documentNumber}`,
				parsedUpd,
			});
		}
		return out;
	}

	async healthProbe(organizationId: string): Promise<EdoHealthProbeResult> {
		const startedAt = Date.now();
		try {
			const res = await ssrfSafeEdoFetch(
				this.providerCode,
				`edo:${organizationId}:diadoc:probe`,
				`${this.baseUrl}/GetBox?boxId=${encodeURIComponent(this.config.boxId.trim())}`,
				{
					method: "GET",
					headers: {
						Accept: "application/json",
						Authorization: this.authHeader,
					},
				},
				this.config.transport,
			);
			return {
				providerCode: this.providerCode,
				ok: res.ok,
				latencyMs: Date.now() - startedAt,
				humanMessageRu: res.ok
					? "Связь с ЭДО Контур.Диадок работает."
					: `Диадок отклонил запрос (HTTP ${res.status}).`,
				...(res.ok ? {} : { errorCode: `HTTP_${res.status}` }),
			};
		} catch (err: unknown) {
			logger.warn(
				{ providerCode: this.providerCode, organizationId, err: safeLogError(err) },
				"Diadoc EDO health probe failed",
			);
			return {
				providerCode: this.providerCode,
				ok: false,
				latencyMs: Date.now() - startedAt,
				humanMessageRu: "Нет связи с ЭДО Контур.Диадок.",
				errorCode: err instanceof EdoDocumentError ? err.code : "DIADOC_PROBE_FAILED",
			};
		}
	}
}
