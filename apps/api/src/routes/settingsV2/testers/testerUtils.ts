import {
	connectionTestResultSchema,
	type ConnectionTestResult,
	type ConnectionTestStatus,
} from "@dental/shared";
import {
	combineAbortSignals,
	isCircuitBreakerOpenError,
	outboundCircuitBreakerRegistry,
} from "../../../lib/outboundCircuitBreaker.js";
import { redactedUrl } from "../../systemRoutes/systemHealthHandlers.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import type {
	ResolvedClinicRfVpbxContext,
	VpbxHttpTransportOptions,
} from "../../../services/telephony/providers/index.js";

const logger = createApiLogger("testerUtils");

export const TESTER_TIMEOUT_MS = 5000;

export type CanonicalTesterTarget =
	| "kkt"
	| "printer"
	| "radiology_bridge"
	| "messengers"
	| "telephony"
	| "acquiring"
	| "ai_voice"
	| "dadata"
	| "backup_storage"
	| "cloud_relay";

export interface TesterCandidateOverrides {
	readonly host?: string | undefined;
	readonly port?: number | undefined;
	readonly endpointUrl?: string | undefined;
	readonly path?: string | undefined;
	readonly provider?: string | undefined;
	readonly transport?: string | undefined;
	readonly apiKey?: string | undefined;
	readonly channel?: string | undefined;
	readonly deviceName?: string | undefined;
}

export interface MessengerFallbackConfig {
	readonly telegramBot?:
		| { readonly kind: "ok"; readonly token: string }
		| { readonly kind: "error"; readonly reasonRu: string }
		| undefined;
	readonly telegramAccount?:
		| { readonly kind: "unconfigured"; readonly reasonRu: string }
		| { readonly kind: "error"; readonly reasonRu: string }
		| undefined;
	readonly vkGroup?:
		| { readonly kind: "ok"; readonly token: string; readonly groupId: string }
		| { readonly kind: "error"; readonly reasonRu: string }
		| undefined;
	readonly vkAccount?:
		| { readonly kind: "ok"; readonly token: string; readonly vkUserId?: string | null | undefined }
		| { readonly kind: "error"; readonly reasonRu: string }
		| { readonly kind: "unconfigured"; readonly reasonRu: string }
		| undefined;
	readonly whatsappPhone?:
		| { readonly kind: "ok"; readonly instanceId: string; readonly token: string }
		| { readonly kind: "error"; readonly reasonRu: string }
		| undefined;
	readonly whatsappWaba?:
		| { readonly kind: "ok"; readonly phoneNumberId: string; readonly token: string }
		| { readonly kind: "error"; readonly reasonRu: string }
		| undefined;
	readonly maxBot?:
		| { readonly kind: "ok"; readonly token: string }
		| { readonly kind: "error"; readonly reasonRu: string }
		| undefined;
}

export interface TesterExecutionContext {
	readonly organizationId: string;
	readonly canonicalTarget: CanonicalTesterTarget;
	readonly rawTarget: string;
	readonly settings: ReadonlyMap<string, unknown>;
	readonly secrets: ReadonlyMap<string, string>;
	readonly overrides: TesterCandidateOverrides;
	readonly fetchFn: typeof fetch;
	readonly messengerFallback?: MessengerFallbackConfig | undefined;
	readonly vpbxContext?: ResolvedClinicRfVpbxContext | undefined;
	readonly vpbxTransport?: VpbxHttpTransportOptions | undefined;
}

export interface TesterDescriptor {
	readonly target: CanonicalTesterTarget;
	readonly titleRu: string;
	readonly secretKeys: readonly string[];
	readonly aliases: readonly string[];
}

export const TESTER_DESCRIPTORS: readonly TesterDescriptor[] = [
	{
		target: "kkt",
		titleRu: "Фискальный регистратор (ККТ)",
		secretKeys: [],
		aliases: ["kkt", "kkt_status"],
	},
	{
		target: "printer",
		titleRu: "Принтер бланков и договоров A4",
		secretKeys: [],
		aliases: ["printer", "printer_a4"],
	},
	{
		target: "radiology_bridge",
		titleRu: "Радиовизиограф и DICOM-папка снимков",
		secretKeys: [],
		aliases: ["radiology_bridge", "imaging_hotfolder", "radiology", "dicom"],
	},
	{
		target: "messengers",
		titleRu: "Мессенджеры и SMS-шлюз",
		secretKeys: [
			"integrations.telegram.bot_token",
			"integrations.whatsapp.api_token",
			"integrations.vk.group_token",
			"integrations.vk.community_token",
			"integrations.max.bot_token",
			"integrations.sms.api_key",
		],
		aliases: [
			"messengers",
			"messenger_telegram",
			"messenger_tg_account",
			"messenger_whatsapp",
			"messenger_wa_phone",
			"messenger_wa_waba",
			"messenger_vk",
			"messenger_vk_account",
			"messenger_max",
			"messenger_sms",
		],
	},
	{
		target: "telephony",
		titleRu: "IP-телефония клиники",
		secretKeys: [
			"integrations.telephony.api_key",
			"telephony.megafon.crm_token",
			"telephony.beeline.api_token",
			"telephony.mts_exolve.api_key",
			"telephony.mts_exolve.webhook_secret",
			"telephony.sipuni.secret",
			"telephony.rostelecom.client_sign_key",
		],
		aliases: ["telephony", "telephony_pbx"],
	},
	{
		target: "acquiring",
		titleRu: "Эквайринг, терминал и СБП",
		secretKeys: [
			"acquiring.sberbank.webhook_secret",
			"acquiring.sbp.webhook_secret",
			"acquiring.sber_pos.webhook_secret",
			"finance.acquiring.sber_webhook_secret",
			"finance.acquiring.sbp_webhook_secret",
			"finance.acquiring.sber_pos_webhook_secret",
		],
		aliases: ["acquiring", "acquiring_sber", "acquiring_sbp", "acquiring_pos"],
	},
	{
		target: "ai_voice",
		titleRu: "ИИ-ассистент и голосовая диктовка",
		secretKeys: [
			"ai.llm.gemini_api_key",
			"ai.llm.groq_api_key",
			"ai.voice.speechkit_api_key",
		],
		aliases: ["ai_voice", "ai_llm", "ai"],
	},
	{
		target: "dadata",
		titleRu: "Поиск реквизитов и адресов (DaData)",
		secretKeys: ["integrations.dadata.api_key", "integrations.gov.dadata_api_key", "dadata_api_key"],
		aliases: ["dadata", "dadata_inn"],
	},
	{
		target: "backup_storage",
		titleRu: "Сейф резервных копий и облачное зеркало",
		secretKeys: ["data.backup.s3_access_key", "data.backup.s3_secret_key"],
		aliases: ["backup_storage", "backup"],
	},
	{
		target: "cloud_relay",
		titleRu: "Защищённый облачный шлюз входящих событий",
		secretKeys: ["system.it.cloud_relay_secret"],
		aliases: ["cloud_relay", "cloud-relay", "relay"],
	},
];

export function resolveTesterDescriptor(rawTarget: string): TesterDescriptor | null {
	const normalized = rawTarget.trim().toLowerCase();
	for (const descriptor of TESTER_DESCRIPTORS) {
		if (descriptor.aliases.includes(normalized)) {
			return descriptor;
		}
	}
	return null;
}

export function buildTesterResult(params: {
	ok: boolean;
	status: ConnectionTestStatus;
	startedAtMs: number;
	summaryRu: string;
	remediationHintRu?: string | undefined;
	code: string;
	httpStatus?: number | undefined;
	endpointRedacted?: string | undefined;
	metadata?: Record<string, string | number | boolean> | undefined;
}): ConnectionTestResult {
	const latencyMs = Math.max(0, Date.now() - params.startedAtMs);
	return connectionTestResultSchema.parse({
		ok: params.ok,
		status: params.status,
		latencyMs,
		checkedAt: new Date().toISOString(),
		summaryRu: params.summaryRu,
		...(params.remediationHintRu ? { remediationHintRu: params.remediationHintRu } : {}),
		technicalDetail: {
			code: params.code,
			...(params.httpStatus !== undefined ? { httpStatus: params.httpStatus } : {}),
			...(params.endpointRedacted ? { endpointRedacted: params.endpointRedacted } : {}),
		},
		...(params.metadata ? { metadata: params.metadata } : {}),
	});
}

export function isBlockedMetadataOrLoopbackUrl(rawUrl: string): {
	valid: boolean;
	url?: URL | undefined;
	reasonRu?: string | undefined;
} {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl.trim());
	} catch (err) {
		logger.debug({ err: safeLogError(err), rawUrl }, "[testerUtils] Invalid URL passed to tester");
		return {
			valid: false,
			reasonRu: `Некорректный URL подключения (${err instanceof Error ? err.message : "синтаксис"}).`,
		};
	}

	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		return {
			valid: false,
			reasonRu: "Поддерживаются только протоколы HTTP и HTTPS.",
		};
	}

	const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
	if (
		host === "169.254.169.254" ||
		host === "metadata.google.internal" ||
		host === "100.100.100.200" ||
		host.startsWith("169.254.") ||
		host.startsWith("fe80:")
	) {
		return {
			valid: false,
			reasonRu: "Адрес облачных метаданных заблокирован политикой безопасности.",
		};
	}

	return { valid: true, url: parsed };
}

export function readStringSetting(
	settings: ReadonlyMap<string, unknown>,
	key: string,
	fallback = "",
): string {
	const val = settings.get(key);
	return typeof val === "string" ? val.trim() : fallback;
}

export async function probeHttpEndpointWithTimeout(params: {
	circuitKey: string;
	url: URL;
	method?: "GET" | "POST" | "HEAD" | undefined;
	headers?: Record<string, string> | undefined;
	body?: string | undefined;
	fetchFn: typeof fetch;
}): Promise<
	| { ok: true; statusCode: number; bodyText: string; endpointRedacted: string }
	| { ok: false; status: "offline" | "error"; statusCode?: number; reason: string; code: string; endpointRedacted: string }
> {
	const endpointRedacted = redactedUrl(params.url);
	try {
		const timeoutSignal = AbortSignal.timeout(TESTER_TIMEOUT_MS);
		const response = await outboundCircuitBreakerRegistry.execute<Response>(
			params.circuitKey,
			async (breakerSignal) => {
				const { signal: combinedSignal, cleanup: cleanupAbort } = combineAbortSignals(
					TESTER_TIMEOUT_MS,
					breakerSignal,
				);
				try {
					return await params.fetchFn(params.url.toString(), {
						method: params.method ?? "GET",
						...(params.headers ? { headers: params.headers } : {}),
						...(params.body !== undefined ? { body: params.body } : {}),
						signal: combinedSignal,
					});
				} finally {
					cleanupAbort();
				}
			},
			{ requestTimeoutMs: TESTER_TIMEOUT_MS, signal: timeoutSignal },
		);
		let bodyText = "";
		try {
			bodyText = await response.text();
		} catch (readErr) {
			logger.debug(
				{ err: safeLogError(readErr), endpointRedacted },
				"[testerUtils] Failed to read tester response body",
			);
			bodyText = readErr instanceof Error ? readErr.message : "";
		}
		return {
			ok: true,
			statusCode: response.status,
			bodyText,
			endpointRedacted,
		};
	} catch (error) {
		if (isCircuitBreakerOpenError(error)) {
			return {
				ok: false,
				status: "offline",
				code: "CIRCUIT_OPEN",
				reason: "Предохранитель временно ограничил повторные обращения к недоступному сервису.",
				endpointRedacted,
			};
		}
		const msg = error instanceof Error ? error.message : String(error);
		const isTimeout =
			error instanceof Error &&
			(error.name === "TimeoutError" ||
				error.name === "AbortError" ||
				msg.toLowerCase().includes("timeout") ||
				msg.toLowerCase().includes("aborted"));
		return {
			ok: false,
			status: "offline",
			code: isTimeout ? "TIMEOUT_5S" : "NETWORK_UNREACHABLE",
			reason: isTimeout
				? "Сервер не ответил в течение 5 секунд."
				: `Сбой сетевого соединения: ${msg}`,
			endpointRedacted,
		};
	}
}
