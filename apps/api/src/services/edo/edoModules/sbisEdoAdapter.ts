import { createHash } from "node:crypto";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import {
	isPlainRecord,
	readStr,
	ssrfSafeEdoFetch,
} from "./edoHttpTransport.js";
import {
	EdoDocumentError,
	type EdoHealthProbeResult,
	type EdoInboundDocumentItem,
	type EdoSendUpdInput,
	type EdoSendUpdResult,
	type IEdoDocumentAdapter,
	SBIS_DEFAULT_BASE_URL,
	type SbisAdapterConfig,
} from "./edoTypes.js";
import { validateAndParseInboundUpd503 } from "./upd503Parser.pure.js";

const logger = createApiLogger("sbisEdoAdapter");

export class SbisEdoAdapter implements IEdoDocumentAdapter {
	readonly providerCode = "sbis" as const;
	private readonly baseUrl: string;

	constructor(private readonly config: SbisAdapterConfig) {
		if (!config.sessionId.trim() || !config.ourOrgInn.trim()) {
			throw new EdoDocumentError(
				"SBIS_NOT_CONFIGURED",
				"СБИС ЭДО требует sessionId и ИНН организации.",
				501,
			);
		}
		this.baseUrl = (config.baseUrl || SBIS_DEFAULT_BASE_URL).trim();
	}

	async sendUpd503(input: EdoSendUpdInput): Promise<EdoSendUpdResult> {
		validateAndParseInboundUpd503(input.updXml);
		const sha256 = createHash("sha256").update(input.updXml, "utf8").digest("hex");

		const rpcBody = {
			jsonrpc: "2.0",
			protocol: 6,
			id: 1,
			method: "СБИС.ЗаписатьДокумент",
			params: {
				Документ: {
					Тип: "ДокОтгрИсх",
					Контрагент: {
						СвЮЛ: { ИНН: input.counterpartyBoxId },
					},
					Вложение: [
						{
							Файл: {
								Имя: input.fileName || `UPD_503_${sha256.slice(0, 10)}.xml`,
								ДвоичныеДанные: Buffer.from(input.updXml, "utf8").toString("base64"),
							},
						},
					],
				},
			},
		};

		const res = await ssrfSafeEdoFetch(
			this.providerCode,
			`edo:${input.organizationId}:sbis`,
			this.baseUrl,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json; charset=utf-8",
					Accept: "application/json",
					"X-SBISSessionID": this.config.sessionId.trim(),
				},
				body: JSON.stringify(rpcBody),
			},
			this.config.transport,
		);

		if (!res.ok || res.data.error) {
			throw new EdoDocumentError(
				`SBIS_HTTP_${res.status}`,
				`Ошибка отправки УПД в СБИС (HTTP ${res.status}).`,
				502,
			);
		}
		const resultObj = isPlainRecord(res.data.result) ? res.data.result : res.data;
		const docId = readStr(resultObj, "Идентификатор") ?? sha256.slice(0, 16);

		return {
			providerCode: this.providerCode,
			messageId: docId,
			documentId: docId,
			sha256,
			status: "sent",
		};
	}

	async fetchInboundUpd503(params: {
		readonly organizationId: string;
		readonly limit?: number | undefined;
	}): Promise<readonly EdoInboundDocumentItem[]> {
		const rpcBody = {
			jsonrpc: "2.0",
			protocol: 6,
			id: 1,
			method: "СБИС.СписокДокументов",
			params: {
				Фильтр: {
					Тип: "ДокОтгрВх",
					НашаОрганизация: { СвЮЛ: { ИНН: this.config.ourOrgInn.trim() } },
					Навигация: { РазмерСтраницы: params.limit ?? 20 },
				},
			},
		};

		const res = await ssrfSafeEdoFetch(
			this.providerCode,
			`edo:${params.organizationId}:sbis`,
			this.baseUrl,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json; charset=utf-8",
					Accept: "application/json",
					"X-SBISSessionID": this.config.sessionId.trim(),
				},
				body: JSON.stringify(rpcBody),
			},
			this.config.transport,
		);

		if (!res.ok || res.data.error) {
			throw new EdoDocumentError(
				`SBIS_HTTP_${res.status}`,
				`Ошибка получения входящих УПД из СБИС (HTTP ${res.status}).`,
				502,
			);
		}

		const resultObj = isPlainRecord(res.data.result) ? res.data.result : res.data;
		const docs = Array.isArray(resultObj.Документ) ? resultObj.Документ : [];
		const out: EdoInboundDocumentItem[] = [];
		for (const doc of docs) {
			if (!isPlainRecord(doc)) continue;
			const docId = readStr(doc, "Идентификатор") ?? "sbis-doc";
			const attachments = Array.isArray(doc.Вложение) ? doc.Вложение : [];
			for (const att of attachments) {
				if (!isPlainRecord(att)) continue;
				const fileObj = isPlainRecord(att.Файл) ? att.Файл : att;
				const b64 = readStr(fileObj, "ДвоичныеДанные");
				const rawXml =
					readStr(fileObj, "XmlContent") ??
					(b64 ? Buffer.from(b64, "base64").toString("utf8") : undefined);
				if (!rawXml) continue;
				const parsedUpd = validateAndParseInboundUpd503(rawXml);
				out.push({
					providerCode: this.providerCode,
					externalDocumentId: docId,
					title: readStr(doc, "Название") ?? `УПД ${parsedUpd.documentNumber}`,
					parsedUpd,
				});
				break;
			}
		}
		return out;
	}

	async healthProbe(organizationId: string): Promise<EdoHealthProbeResult> {
		const startedAt = Date.now();
		try {
			const res = await ssrfSafeEdoFetch(
				this.providerCode,
				`edo:${organizationId}:sbis:probe`,
				this.baseUrl,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/json; charset=utf-8",
						Accept: "application/json",
						"X-SBISSessionID": this.config.sessionId.trim(),
					},
					body: JSON.stringify({
						jsonrpc: "2.0",
						protocol: 6,
						id: 1,
						method: "СБИС.СписокНашихОрганизаций",
						params: {},
					}),
				},
				this.config.transport,
			);
			const ok = res.ok && !res.data.error;
			return {
				providerCode: this.providerCode,
				ok,
				latencyMs: Date.now() - startedAt,
				humanMessageRu: ok
					? "Связь с ЭДО СБИС работает."
					: `СБИС ЭДО отклонил запрос (HTTP ${res.status}).`,
				...(ok ? {} : { errorCode: `HTTP_${res.status}` }),
			};
		} catch (err: unknown) {
			logger.warn(
				{ providerCode: this.providerCode, organizationId, err: safeLogError(err) },
				"SBIS EDO health probe failed",
			);
			return {
				providerCode: this.providerCode,
				ok: false,
				latencyMs: Date.now() - startedAt,
				humanMessageRu: "Нет связи с ЭДО СБИС.",
				errorCode: err instanceof EdoDocumentError ? err.code : "SBIS_PROBE_FAILED",
			};
		}
	}
}
