import { getSettingDefinition } from "@dental/shared";
import { AsyncLocalStorage } from "node:async_hooks";
import dicomParser from "dicom-parser";
import { and, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError, sanitizeUrlCredentials } from "../../observability/logger.js";

const logger = createApiLogger("aiPrivacyFirewall");

export type AiPrivacyMode = "disabled" | "rf_only" | "anonymized_cloud";

export type AiPrivacyCategory =
	| "ФИО"
	| "ТЕЛ"
	| "ДР"
	| "СНИЛС"
	| "ПАСПОРТ"
	| "ПОЛИС"
	| "АДРЕС"
	| "EMAIL";

export interface AiPrivacyContextValue {
	readonly organizationId?: string | undefined;
	readonly userId?: string | undefined;
	readonly privacyMode?: AiPrivacyMode | undefined;
	readonly feature?: string | undefined;
	readonly isByok?: boolean | undefined;
	readonly knownPiiNames?: readonly (string | null | undefined)[] | undefined;
}

const aiPrivacyContextStorage = new AsyncLocalStorage<AiPrivacyContextValue>();

export function runWithAiPrivacyContext<T>(
	ctx: AiPrivacyContextValue,
	fn: () => Promise<T>,
): Promise<T> {
	return aiPrivacyContextStorage.run(ctx, fn);
}

export function getActiveAiPrivacyContext(): AiPrivacyContextValue | undefined {
	return aiPrivacyContextStorage.getStore();
}

export function resolveCurrentOrganizationId(
	explicitOrgId?: string | null | undefined,
): string | null {
	const direct = explicitOrgId?.trim();
	if (direct) return direct;
	const fromAiCtx = aiPrivacyContextStorage.getStore()?.organizationId?.trim();
	if (fromAiCtx) return fromAiCtx;
	return null;
}

export class AiPrivacyBlockedError extends Error {
	readonly code: "AI_PRIVACY_DISABLED" | "AI_PRIVACY_RF_ONLY_BLOCKED";
	readonly statusCode = 403;
	readonly privacyMode: AiPrivacyMode;
	readonly provider: string | undefined;

	constructor(
		code: "AI_PRIVACY_DISABLED" | "AI_PRIVACY_RF_ONLY_BLOCKED",
		message: string,
		privacyMode: AiPrivacyMode,
		provider?: string | undefined,
	) {
		super(message);
		this.name = "AiPrivacyBlockedError";
		this.code = code;
		this.privacyMode = privacyMode;
		this.provider = provider;
	}
}

export function normalizeAiPrivacyMode(raw: unknown): AiPrivacyMode | null {
	if (typeof raw !== "string") return null;
	const normalized = raw.trim().toLowerCase();
	if (normalized === "disabled") return "disabled";
	if (normalized === "rf_only") return "rf_only";
	if (normalized === "anonymized_cloud") return "anonymized_cloud";
	return null;
}

export function normalizeSttProviderId(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const normalized = raw.trim().toLowerCase();
	const schema = getSettingDefinition("ai.voice.stt_provider")?.schema;
	if (!schema || !schema.safeParse(normalized).success) {
		return null;
	}
	return normalized;
}

export function resolvePreferredSttProvider(
	rawSttProvider: unknown,
	privacyMode: AiPrivacyMode,
): string {
	// Default STT is Gemini Live through the server/Sealed Relay pipeline; explicit rf_only/disabled
	// opt-in downgrades foreign or unknown STT providers to on-device local STT (whisper_local).
	const normalized = normalizeSttProviderId(rawSttProvider) ?? "gemini_live";
	if (
		(privacyMode === "rf_only" || privacyMode === "disabled") &&
		!isRfOrLocalAiTarget(normalized)
	) {
		return "whisper_local";
	}
	return normalized;
}

export interface ResolvedAiPrivacyPolicy {
	readonly privacyMode: AiPrivacyMode;
	readonly maskPatientPhi: boolean;
	readonly routingMode: "server_managed" | "custom_byok";
	readonly preferredSttProvider: string;
}

const PRIVACY_ORG_UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidPrivacyOrgUuid(value: string | null | undefined): value is string {
	return typeof value === "string" && PRIVACY_ORG_UUID_RE.test(value.trim());
}

export interface ClinicAiPrivacyPolicyWithBudget extends ResolvedAiPrivacyPolicy {
	readonly monthlyTokenBudgetRaw: unknown;
}

export const AI_PRIVACY_AND_QUOTA_SETTING_KEYS = [
	"ai.privacy.compliance_mode",
	"clinic.aiPrivacyMode",
	"ai.privacy.mask_patient_phi",
	"ai.llm.routing_mode",
	"ai.voice.stt_provider",
	"ai.llm.monthly_token_budget",
] as const;

/**
 * Resolves organization-scoped AI privacy & quota settings within an already open tenant TX.
 * Strictly filters `scopeType = "org"` + `scopeId = organizationId` so branch/user rows
 * can never override or weaken organization-wide 152-FZ compliance mode.
 */
export async function resolveClinicAiPrivacyPolicyInTx(
	tx: TenantDb,
	organizationId: string,
	overrideMode?: AiPrivacyMode | undefined,
): Promise<ClinicAiPrivacyPolicyWithBudget> {
	const ctx = aiPrivacyContextStorage.getStore();
	const effectiveOverride = overrideMode ?? ctx?.privacyMode;
	const envDefault = normalizeAiPrivacyMode(process.env.DENTE_AI_PRIVACY_MODE);

	const { clinicSettingsV2 } = await import("../../db/schema.js");
	const rows = await tx
		.select({
			settingKey: clinicSettingsV2.settingKey,
			valueJson: clinicSettingsV2.valueJson,
		})
		.from(clinicSettingsV2)
		.where(
			and(
				eq(clinicSettingsV2.organizationId, organizationId),
				eq(clinicSettingsV2.scopeType, "org"),
				eq(clinicSettingsV2.scopeId, organizationId),
				inArray(clinicSettingsV2.settingKey, [...AI_PRIVACY_AND_QUOTA_SETTING_KEYS]),
			),
		);

	const byKey = new Map<string, unknown>();
	for (const row of rows) {
		byKey.set(row.settingKey, row.valueJson);
	}

	// Product policy (opt-in privacy masking): unconfigured clinics default to
	// anonymized_cloud with maskPatientPhi = false so dates/names/schedules are never
	// silently corrupted unless the clinic explicitly opts into PHI masking.
	// rf_only activates only via explicit clinic setting or DENTE_AI_PRIVACY_MODE=rf_only.
	let privacyMode: AiPrivacyMode =
		effectiveOverride ?? envDefault ?? "anonymized_cloud";
	if (!effectiveOverride) {
		const canonical = normalizeAiPrivacyMode(byKey.get("ai.privacy.compliance_mode"));
		const legacy = normalizeAiPrivacyMode(byKey.get("clinic.aiPrivacyMode"));
		privacyMode = canonical ?? legacy ?? envDefault ?? "anonymized_cloud";
	}

	let maskPatientPhi = false;
	const rawMask = byKey.get("ai.privacy.mask_patient_phi");
	if (typeof rawMask === "boolean") {
		maskPatientPhi = rawMask;
	}

	let routingMode: "server_managed" | "custom_byok" =
		ctx?.isByok ? "custom_byok" : "server_managed";
	if (byKey.get("ai.llm.routing_mode") === "custom_byok") {
		routingMode = "custom_byok";
	}

	const preferredSttProvider = resolvePreferredSttProvider(
		byKey.get("ai.voice.stt_provider"),
		privacyMode,
	);

	return {
		privacyMode,
		maskPatientPhi,
		routingMode,
		preferredSttProvider,
		monthlyTokenBudgetRaw: byKey.get("ai.llm.monthly_token_budget"),
	};
}

export async function resolveClinicAiPrivacyPolicy(
	organizationId?: string | null | undefined,
	overrideMode?: AiPrivacyMode | undefined,
): Promise<ResolvedAiPrivacyPolicy> {
	const ctx = aiPrivacyContextStorage.getStore();
	const effectiveOverride = overrideMode ?? ctx?.privacyMode;
	const envDefault = normalizeAiPrivacyMode(process.env.DENTE_AI_PRIVACY_MODE);
	const resolvedOrgId = resolveCurrentOrganizationId(organizationId);

	if (resolvedOrgId && isValidPrivacyOrgUuid(resolvedOrgId)) {
		const { withTenantReadCtx } = await import("../../db/rls.js");
		const resolved = await withTenantReadCtx(resolvedOrgId, (tx) =>
			resolveClinicAiPrivacyPolicyInTx(tx, resolvedOrgId, effectiveOverride),
		);
		return {
			privacyMode: resolved.privacyMode,
			maskPatientPhi: resolved.maskPatientPhi,
			routingMode: resolved.routingMode,
			preferredSttProvider: resolved.preferredSttProvider,
		};
	}

	const privacyMode: AiPrivacyMode =
		effectiveOverride ?? envDefault ?? "anonymized_cloud";
	return {
		privacyMode,
		maskPatientPhi: false,
		routingMode: ctx?.isByok ? "custom_byok" : "server_managed",
		preferredSttProvider:
			privacyMode === "rf_only" || privacyMode === "disabled"
				? "whisper_local"
				: "gemini_live",
	};
}

const RF_OR_LOCAL_PROVIDER_IDS = new Set<string>([
	"yandex",
	"yandexgpt",
	"yandex_speechkit",
	"salutespeech",
	"salute_speech",
	"gigachat",
	"sber",
	"local",
	"local_whisper",
	"whisper_local",
	"on_device_stt",
	"vosk_local",
	"vosk",
	"ollama",
	"local_ollama",
	"lmstudio",
	"vllm",
	"local_vllm",
	"llamacpp",
	"browser_fallback",
	"rf_custom",
]);

const FOREIGN_AI_PROVIDER_IDS = new Set<string>([
	"openai",
	"openai_transcribe",
	"anthropic",
	"claude",
	"google",
	"google_speech",
	"gemini",
	"gemini_live",
	"gemini_transcribe_live",
	"gemini_bidi",
	"vertex",
	"groq",
	"groq_whisper",
	"deepseek",
	"agentrouter",
	"openrouter",
	"deepgram",
	"deepgram_streaming",
	"assemblyai",
	"assemblyai_async",
	"cloudflare",
	"cloudflare_whisper",
	"elevenlabs",
	"azure_openai",
	"bedrock",
	"cohere",
	"perplexity",
	"together",
	"fireworks",
	"xai",
	"grok",
]);

const ALLOWED_RF_PROVIDER_HOSTS: readonly string[] = [
	"llm.api.cloud.yandex.net",
	"iam.api.cloud.yandex.net",
	"stt.api.cloud.yandex.net",
	"tts.api.cloud.yandex.net",
	"gigachat.devices.sberbank.ru",
	"ngw.devices.sberbank.ru",
	"smartspeech.sber.ru",
	"salute.sber.ru",
	"salutespeech.sber.ru",
];

const DEFAULT_SEALED_RELAY_HOSTS: readonly string[] = ["relay.dentecrm.ru"];

const registeredSealedRelayHosts = new BoundedTtlMap<string, true>({
	maxEntries: 64,
	touchOnGet: false,
});

/**
 * Registers an operator-configured Sealed Relay URL (e.g. from the active signed manifest)
 * so host checks honor custom self-hosted proxies without hardcoding a single domain.
 */
export function registerSealedRelayUrl(rawUrl: string | null | undefined): void {
	if (!rawUrl) return;
	try {
		const host = new URL(rawUrl.trim()).hostname.toLowerCase();
		if (host) {
			registeredSealedRelayHosts.set(host, true);
		}
	} catch (err: unknown) {
		logger.debug(
			{ err: safeLogError(err), url: sanitizeUrlCredentials(rawUrl) },
			"[aiPrivacyFirewall] Ignoring invalid Sealed Relay URL registration",
		);
	}
}

function getDynamicSealedRelayHosts(): readonly string[] {
	const hosts = new Set<string>(DEFAULT_SEALED_RELAY_HOSTS);
	for (const h of registeredSealedRelayHosts.keys()) {
		hosts.add(h);
	}
	for (const envUrl of [
		process.env.DENTE_AI_GATEWAY_URL,
		process.env.DENTE_RF_GATEWAY_URL,
	]) {
		const trimmed = envUrl?.trim();
		if (!trimmed) continue;
		try {
			const parsedHost = new URL(trimmed).hostname.toLowerCase();
			if (parsedHost) {
				hosts.add(parsedHost);
			}
		} catch (err: unknown) {
			logger.debug(
				{ err: safeLogError(err), url: sanitizeUrlCredentials(trimmed) },
				"[aiPrivacyFirewall] Ignoring invalid gateway URL env var",
			);
		}
	}
	return [...hosts];
}

function isKnownForeignAiProvider(normalizedProvider: string): boolean {
	if (!normalizedProvider) return false;
	if (FOREIGN_AI_PROVIDER_IDS.has(normalizedProvider)) return true;
	return (
		(normalizedProvider.startsWith("openai") &&
			normalizedProvider !== "openai_compatible") ||
		normalizedProvider.includes("anthropic") ||
		normalizedProvider.includes("claude") ||
		normalizedProvider.includes("gemini") ||
		normalizedProvider.includes("google") ||
		normalizedProvider.includes("groq") ||
		normalizedProvider.includes("deepseek") ||
		normalizedProvider.includes("agentrouter") ||
		normalizedProvider.includes("openrouter") ||
		normalizedProvider.includes("deepgram") ||
		normalizedProvider.includes("assemblyai") ||
		normalizedProvider.includes("cloudflare") ||
		normalizedProvider.includes("elevenlabs")
	);
}

function isSealedRelayHost(host: string): boolean {
	return getDynamicSealedRelayHosts().some(
		(relayHost) => host === relayHost || host.endsWith(`.${relayHost}`),
	);
}

function isLoopbackOrLanHost(host: string): boolean {
	return (
		host === "localhost" ||
		host === "127.0.0.1" ||
		host === "::1" ||
		host === "[::1]" ||
		host.startsWith("10.") ||
		host.startsWith("192.168.") ||
		/^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
		host.endsWith(".local")
	);
}

export function isRfOrLocalUrl(rawUrl: string): boolean {
	try {
		const parsed = new URL(rawUrl);
		const host = parsed.hostname.toLowerCase();
		if (isLoopbackOrLanHost(host)) {
			return true;
		}
		if (
			ALLOWED_RF_PROVIDER_HOSTS.some(
				(allowed) => host === allowed || host.endsWith(`.${allowed}`),
			)
		) {
			return true;
		}
		// Sealed relay is ONLY an RF-sovereign URL on its explicit /rf-gateway/* path,
		// NEVER on /ai-gateway/* (which forwards to foreign LLM providers).
		if (isSealedRelayHost(host)) {
			const pathname = parsed.pathname.toLowerCase();
			return pathname === "/rf-gateway" || pathname.startsWith("/rf-gateway/");
		}
		return false;
	} catch (err: unknown) {
		logger.debug(
			{ err: safeLogError(err), url: sanitizeUrlCredentials(rawUrl) },
			"[aiPrivacyFirewall] Invalid target URL while checking RF/local endpoint",
		);
		return false;
	}
}

export function isRfOrLocalAiTarget(
	providerOrTarget: string,
	baseUrl?: string | undefined,
): boolean {
	const normalized = providerOrTarget.trim().toLowerCase();
	// 1. Explicitly reject foreign providers regardless of proxy/relay baseUrl (closes MINE-38 relay.dentecrm.ru bypass).
	if (isKnownForeignAiProvider(normalized)) {
		return false;
	}

	// 2. Recognized RF sovereign or on-device/local providers.
	const isVerifiedRfOrLocalProvider =
		RF_OR_LOCAL_PROVIDER_IDS.has(normalized) ||
		normalized.includes("yandex") ||
		normalized.includes("gigachat") ||
		normalized.includes("salute") ||
		normalized.includes("vosk") ||
		normalized.includes("whisper_local") ||
		normalized.includes("on_device_stt") ||
		normalized.includes("ollama");

	if (isVerifiedRfOrLocalProvider) {
		if (baseUrl && baseUrl.trim().length > 0) {
			return isRfOrLocalUrl(baseUrl);
		}
		return true;
	}

	// 3. Generic targets (e.g. "openai_compatible" / "custom"): allowed ONLY when pointing directly
	// to loopback/LAN or an explicit sovereign RF provider host (NEVER via sealed relay).
	if (baseUrl && baseUrl.trim().length > 0) {
		try {
			const parsed = new URL(baseUrl);
			const host = parsed.hostname.toLowerCase();
			if (isSealedRelayHost(host)) {
				const pathname = parsed.pathname.toLowerCase();
				return pathname === "/rf-gateway" || pathname.startsWith("/rf-gateway/");
			}
			return isRfOrLocalUrl(baseUrl);
		} catch (err: unknown) {
			logger.debug(
				{ err: safeLogError(err), url: sanitizeUrlCredentials(baseUrl) },
				"[aiPrivacyFirewall] Invalid baseUrl while checking generic AI target",
			);
			return false;
		}
	}

	return false;
}

export function assertAiPrivacyAllowsOutbound(
	privacyMode: AiPrivacyMode,
	providerOrTarget: string,
	baseUrl?: string | undefined,
): void {
	if (privacyMode === "disabled") {
		throw new AiPrivacyBlockedError(
			"AI_PRIVACY_DISABLED",
			"Внешние и локальные ИИ-вызовы заблокированы политикой клиники (режим: disabled).",
			privacyMode,
			providerOrTarget,
		);
	}
	if (
		privacyMode === "rf_only" &&
		!isRfOrLocalAiTarget(providerOrTarget, baseUrl)
	) {
		throw new AiPrivacyBlockedError(
			"AI_PRIVACY_RF_ONLY_BLOCKED",
			`Провайдер "${providerOrTarget}" заблокирован в режиме 152-ФЗ "rf_only": разрешены только провайдеры РФ и локальный контур клиники.`,
			privacyMode,
			providerOrTarget,
		);
	}
}

const CLINICAL_CAPITALIZED_NON_NAMES = new Set<string>([
	"верхняя",
	"нижняя",
	"челюсть",
	"кариес",
	"пульпит",
	"периодонтит",
	"гингивит",
	"пародонтит",
	"стоматит",
	"альвеолит",
	"перикоронит",
	"флюс",
	"киста",
	"гранулёма",
	"гранулема",
	"диагноз",
	"жалобы",
	"анамнез",
	"объективно",
	"лечение",
	"рекомендации",
	"статус",
	"осмотр",
	"плохо",
	"норма",
	"интактны",
	"интактный",
	"клинический",
	"хронический",
	"острый",
	"глубокий",
	"средний",
	"поверхностный",
	"пришеечный",
	"апроксимальный",
	"жевательный",
	"резец",
	"клык",
	"премоляр",
	"моляр",
	"артикаин",
	"убистезин",
	"септанест",
	"ультракаин",
	"лидокаин",
	"хлоргексидин",
	"амоксиклав",
	"метронидазол",
	"ибупрофен",
	"кеторол",
	"найз",
	"осмотр",
	"план",
	"терапия",
	"хирургия",
	"ортопедия",
	"ортодонтия",
	"имплантация",
	"эндодонтия",
	"гигиена",
	"визиография",
	"томография",
	"рентген",
	"снимок",
	"канал",
	"каналы",
	"корень",
	"пломба",
	"коронка",
	"имплант",
	"мост",
	"протез",
	"анестезия",
	"инфильтрационная",
	"проводниковая",
	"коффердам",
	"протокол",
	"клиника",
	"стоматология",
	"республика",
	"область",
	"край",
	"россия",
	"москва",
	"санкт-петербург",
	"екатеринбург",
	"новосибирск",
	"казань",
	"январь",
	"февраль",
	"март",
	"апрель",
	"май",
	"июнь",
	"июль",
	"август",
	"сентябрь",
	"октябрь",
	"ноябрь",
	"декабрь",
	"понедельник",
	"вторник",
	"среда",
	"четверг",
	"пятница",
	"суббота",
	"воскресенье",
	"пациент",
	"пациентка",
	"пациента",
	"больной",
	"врач",
	"доктор",
	"ассистент",
]);

function looksLikeClinicalTermPair(words: readonly string[]): boolean {
	for (const w of words) {
		if (CLINICAL_CAPITALIZED_NON_NAMES.has(w.toLowerCase())) {
			return true;
		}
	}
	return false;
}

const SURNAME_ENDING_RE =
	/(?:ов|ова|ев|ева|ёв|ёва|ин|ина|ын|ына|ский|ская|цкий|цкая|ой|ая|енко|ко|ук|юк|чук|ич|ян|идзе|швили|овский|евская)$/i;
const PATRONYMIC_RE = /(?:ович|евич|ич|овна|евна|ична|инична)$/i;

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const KNOWN_NAME_STOPWORDS = new Set<string>([
	"пациент",
	"пациентка",
	"пациента",
	"пациенту",
	"врач",
	"доктор",
	"ассистент",
	"клиника",
	"стоматолог",
	"неизвестно",
	"не указан",
	"не указана",
]);

/**
 * Эфемерная per-request сессия псевдонимизации ПДн в RAM.
 * НИКОГДА не логируется и не сохраняется в БД (152-ФЗ ст. 10/12, 323-ФЗ ст. 13).
 */
export class AiPrivacySession {
	private readonly valueToToken = new BoundedTtlMap<string, string>({
		maxEntries: 1000,
		ttlMs: 10 * 60_000,
	});
	private readonly tokenToValue = new BoundedTtlMap<string, string>({
		maxEntries: 1000,
		ttlMs: 10 * 60_000,
	});
	private readonly knownPiiNamesList: string[] = [];
	private readonly counters: Record<AiPrivacyCategory, number> = {
		ФИО: 0,
		ТЕЛ: 0,
		ДР: 0,
		СНИЛС: 0,
		ПАСПОРТ: 0,
		ПОЛИС: 0,
		АДРЕС: 0,
		EMAIL: 0,
	};
	readonly privacyMode: AiPrivacyMode;
	readonly enabled: boolean;

	constructor(privacyMode: AiPrivacyMode = "anonymized_cloud", enabled = true) {
		this.privacyMode = privacyMode;
		this.enabled = enabled;
	}

	private registerReplacement(category: AiPrivacyCategory, rawValue: string): string {
		const trimmed = rawValue.trim();
		if (!trimmed) return rawValue;
		const existing = this.valueToToken.get(trimmed);
		if (existing) return existing;

		this.counters[category] += 1;
		const token = `[${category}_${this.counters[category]}]`;
		this.valueToToken.set(trimmed, token);
		this.tokenToValue.set(token, trimmed);
		return token;
	}

	get replacementCount(): number {
		return this.tokenToValue.size;
	}

	private addKnownName(name: string): void {
		if (
			this.knownPiiNamesList.length < 128 &&
			!this.knownPiiNamesList.includes(name)
		) {
			this.knownPiiNamesList.push(name);
		}
	}

	registerKnownNames(names: readonly (string | null | undefined)[]): void {
		for (const rawName of names) {
			if (typeof rawName !== "string") continue;
			const trimmed = rawName.trim().replace(/\s+/g, " ");
			if (trimmed.length < 2) continue;
			const lowerFull = trimmed.toLowerCase();
			if (
				!KNOWN_NAME_STOPWORDS.has(lowerFull) &&
				!CLINICAL_CAPITALIZED_NON_NAMES.has(lowerFull)
			) {
				this.addKnownName(trimmed);
			}
			const parts = trimmed.split(/\s+/);
			for (const part of parts) {
				const cleanPart = part.replace(/[.,;:!?()"]/g, "");
				if (cleanPart.length < 3) continue;
				const lowerPart = cleanPart.toLowerCase();
				if (
					KNOWN_NAME_STOPWORDS.has(lowerPart) ||
					CLINICAL_CAPITALIZED_NON_NAMES.has(lowerPart)
				) {
					continue;
				}
				this.addKnownName(cleanPart);
			}
		}
	}

	sanitizeText(input: string): string {
		if (!this.enabled || !input) return input;
		let out = input;

		// 0. Известные ФИО/имена из контекста карты (включая однословные и редкие фамилии)
		if (this.knownPiiNamesList.length > 0) {
			const sortedNames = [...this.knownPiiNamesList].sort(
				(a, b) => b.length - a.length,
			);
			for (const knownName of sortedNames) {
				const pattern = new RegExp(
					`(?<![А-ЯЁа-яёA-Za-z0-9])${escapeRegExp(knownName)}(?![А-ЯЁа-яёA-Za-z0-9])`,
					"gi",
				);
				out = out.replace(pattern, (match) =>
					this.registerReplacement("ФИО", match),
				);
			}
		}

		// 1. E-mail
		out = out.replace(
			/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
			(match) => this.registerReplacement("EMAIL", match),
		);

		// 2. Полис ОМС / ДМС (16 цифр, с префиксом или без)
		out = out.replace(
			/(?:(?:полис(?:\s+(?:ОМС|ДМС))?|ОМС)\s*[:№#]?\s*)?\b\d{16}\b/gi,
			(match) => this.registerReplacement("ПОЛИС", match),
		);

		// 3. СНИЛС (XXX-XXX-XXX YY или XXX XXX XXX YY)
		out = out.replace(
			/(?:СНИЛС\s*[:№#]?\s*)?\b\d{3}[-\s]\d{3}[-\s]\d{3}[-\s]\d{2}\b|(?<![А-ЯЁа-яёA-Za-z0-9_])СНИЛС\s*[:№#]?\s*\d{11}\b/gi,
			(match) => this.registerReplacement("СНИЛС", match),
		);

		// 4. Паспорт РФ (серия/номер 4 + 6 цифр)
		out = out.replace(
			/(?:паспорт(?:\s+РФ)?(?:\s+серия)?\s*[:№#]?\s*)?\b\d{2}\s?\d{2}\s*(?:№|номер)?\s*\d{6}\b/gi,
			(match) => this.registerReplacement("ПАСПОРТ", match),
		);

		// 5. Дата рождения (ТОЛЬКО с явным контекстом г.р. / д.р. / дата рождения / рожд. / birthDate — НЕ ломает ISO-даты приёмов вроде 2026-12-25)
		out = out.replace(
			/(?:(?:\b\d{2}\.\d{2}\.\d{4}\s*(?:г\.?\s*р\.?|года\s+рождения)(?![А-ЯЁа-яё0-9]))|(?:д\.?\s*р\.?|дата\s+рождения|рожд(?:ён|ен|ена|ённая|ённый)?|родился|родилась|birthDate)\s*[:\-]?\s*\b(?:\d{2}\.\d{2}\.\d{4}|\d{4}-\d{2}-\d{2})(?:\s*г\.?)?)/gi,
			(match) => this.registerReplacement("ДР", match),
		);

		// 6. Телефоны РФ и международные (+7 / 8 / 7 + 10 цифр)
		out = out.replace(
			/(?<![\d.,A-Za-z])(?:\+7|8|7)[\s().-]*(?:\d[\s().-]*){9}\d(?![\dA-Za-zА-ЯЁа-яё])/g,
			(match) => {
				const digits = match.replace(/\D/g, "");
				if (digits.length !== 11) return match;
				return this.registerReplacement("ТЕЛ", match);
			},
		);

		// 7. Почтовые / жилые адреса (ул., пр-т, пер., ш., б-р, наб., мкр., пл. + дом/кв)
		out = out.replace(
			/(?:^|(?<=[\s,;:(]))(?:(?:\d{6},\s*)?(?:г\.\s*[А-ЯЁ][а-яё-]+,\s*)?)?(?:ул\.|улица|пр\.|пр-т|проспект|пер\.|переулок|ш\.|шоссе|б-р|бульвар|наб\.|набережная|мкр\.|микрорайон)\s+[А-ЯЁа-яё0-9.\-"«»]+(?:\s+[А-ЯЁа-яё0-9.\-"«»]+){0,3}(?:,?\s*(?:д\.|дом)\s*\d+[А-ЯЁа-яёA-Za-z0-9/-]*)?(?:,?\s*(?:к\.|корп\.|корпус|стр\.|строение)\s*\d+[А-ЯЁа-яё]*)?(?:,?\s*(?:кв\.|квартира|оф\.|офис)\s*\d+)?/gi,
			(match) => {
				if (match.trim().length < 6) return match;
				return this.registerReplacement("АДРЕС", match);
			},
		);

		// 8a. ФИО с инициалами (Иванов И.И. / Иванов И. И. / И.И. Иванов) — JS \b не работает для кириллицы
		out = out.replace(
			/(?<![А-ЯЁа-яёA-Za-z0-9_])[А-ЯЁ][а-яё-]{1,30}\s+[А-ЯЁ]\.\s*[А-ЯЁ]\.(?![А-ЯЁа-яё])|(?<![А-ЯЁа-яёA-Za-z0-9_])[А-ЯЁ]\.\s*[А-ЯЁ]\.\s+[А-ЯЁ][а-яё-]{1,30}(?![А-ЯЁа-яёA-Za-z0-9_])/g,
			(match) => {
				const words = match.split(/\s+/);
				if (looksLikeClinicalTermPair(words)) return match;
				return this.registerReplacement("ФИО", match);
			},
		);

		// 8b. Полное ФИО (3 слова с заглавной, минимум с отчеством или фамилией)
		out = out.replace(
			/(?<![А-ЯЁа-яёA-Za-z0-9_])([А-ЯЁ][а-яё-]{1,30})\s+([А-ЯЁ][а-яё-]{1,30})\s+([А-ЯЁ][а-яё-]{2,30})(?![А-ЯЁа-яёA-Za-z0-9_])/g,
			(match, w1: string, w2: string, w3: string) => {
				if (looksLikeClinicalTermPair([w1, w2, w3])) return match;
				if (
					PATRONYMIC_RE.test(w3) ||
					SURNAME_ENDING_RE.test(w1) ||
					SURNAME_ENDING_RE.test(w3)
				) {
					return this.registerReplacement("ФИО", match);
				}
				return match;
			},
		);

		// 8c. ФИО по контексту маркера (пациент/больной/ФИО: Имя [Фамилия] [Отчество]) — без /i, чтобы имя начиналось строго с заглавной!
		out = out.replace(
			/((?:[Пп]ациент(?:ка|у|а|ом)?|[Бб]ольно(?:й|го|му)|ФИО|Ф\.И\.О\.|[Гг]раждан(?:ин|ка|ки)|[Кк]лиент(?:а|у)?)\s*[:\-]?\s+)([А-ЯЁ][а-яё-]{1,30}(?:\s+[А-ЯЁ][а-яё-]{1,30}){0,2})/g,
			(match, prefix: string, namePart: string) => {
				const words = namePart.trim().split(/\s+/);
				if (looksLikeClinicalTermPair(words)) return match;
				if (
					words.length === 1 &&
					KNOWN_NAME_STOPWORDS.has((words[0] ?? "").toLowerCase())
				) {
					return match;
				}
				const replaced = this.registerReplacement("ФИО", namePart);
				return `${prefix}${replaced}`;
			},
		);

		// 8d. Двухсловное Имя+Фамилия / Фамилия+Имя / Имя+Отчество с характерным окончанием
		out = out.replace(
			/(?<![А-ЯЁа-яёA-Za-z0-9_])([А-ЯЁ][а-яё-]{1,30})\s+([А-ЯЁ][а-яё-]{1,30})(?![А-ЯЁа-яёA-Za-z0-9_])/g,
			(match, w1: string, w2: string) => {
				if (looksLikeClinicalTermPair([w1, w2])) return match;
				if (
					SURNAME_ENDING_RE.test(w1) ||
					SURNAME_ENDING_RE.test(w2) ||
					PATRONYMIC_RE.test(w2)
				) {
					return this.registerReplacement("ФИО", match);
				}
				return match;
			},
		);

		return out;
	}

	/**
	 * Безопасное маскирование JSON-полезной нагрузки (аргументы/результаты тулов):
	 * НЕ трогает ключи, UUID, ISO-даты приёмов (`startsAt`, `endsAt`, `date`, `periodFrom`, `periodTo`),
	 * числовые копейки и enum-коды; маскирует только текстовые поля и `birthDate`.
	 */
	sanitizeJsonString(rawJson: string): string {
		if (!this.enabled || !rawJson) return rawJson;
		const trimmed = rawJson.trim();
		if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
			return this.sanitizeText(rawJson);
		}
		let parsed: unknown;
		try {
			parsed = JSON.parse(rawJson);
		} catch (err: unknown) {
			logger.debug(
				{ err: safeLogError(err) },
				"[aiPrivacyFirewall] Non-JSON string passed to sanitizeJsonString, falling back to sanitizeText",
			);
			return this.sanitizeText(rawJson);
		}
		const masked = this.sanitizeStructuredValue(parsed);
		return JSON.stringify(masked);
	}

	private static readonly STRUCTURAL_SKIP_KEYS = new Set<string>([
		"id",
		"startsAt",
		"endsAt",
		"startTime",
		"endTime",
		"date",
		"shiftDate",
		"periodFrom",
		"periodTo",
		"dueAt",
		"dueDate",
		"createdAt",
		"updatedAt",
		"capturedAt",
		"paidAt",
		"status",
		"method",
		"code",
		"serviceCode",
		"regulatoryCode",
		"toothCode",
		"tool",
		"action",
		"domain",
		"type",
		"role",
		"category",
		"notation",
		"state",
		"newState",
		"previousState",
		"url",
		"downloadUrl",
	]);

	private static readonly BIRTH_DATE_KEYS = new Set<string>([
		"birthDate",
		"birth_date",
		"dateOfBirth",
		"date_of_birth",
		"dob",
	]);

	private static readonly UUID_VALUE_RE =
		/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

	private static readonly ISO_DATE_OR_TIMESTAMP_RE =
		/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

	private sanitizeStructuredValue(value: unknown, key?: string): unknown {
		if (value === null || value === undefined) return value;
		if (typeof value === "string") {
			if (key && AiPrivacySession.BIRTH_DATE_KEYS.has(key)) {
				return value.trim() ? this.registerReplacement("ДР", value) : value;
			}
			if (
				key &&
				(AiPrivacySession.STRUCTURAL_SKIP_KEYS.has(key) ||
					key.endsWith("Id") ||
					key.endsWith("_id") ||
					key.endsWith("Kopecks") ||
					key.endsWith("_kopecks"))
			) {
				return value;
			}
			if (
				AiPrivacySession.UUID_VALUE_RE.test(value) ||
				AiPrivacySession.ISO_DATE_OR_TIMESTAMP_RE.test(value)
			) {
				return value;
			}
			return this.sanitizeText(value);
		}
		if (Array.isArray(value)) {
			return value.map((item) => this.sanitizeStructuredValue(item, key));
		}
		if (isPlainRecord(value)) {
			const out: Record<string, unknown> = {};
			for (const [k, v] of Object.entries(value)) {
				out[k] = this.sanitizeStructuredValue(v, k);
			}
			return out;
		}
		return value;
	}

	restoreText(input: string): string {
		if (!input || this.tokenToValue.size === 0) return input;
		return input.replace(
			/\[(?:ФИО|ТЕЛ|ДР|СНИЛС|ПАСПОРТ|ПОЛИС|АДРЕС|EMAIL)_\d+\]/g,
			(token) => this.tokenToValue.get(token) ?? token,
		);
	}

	restoreUnknownValue<T>(value: T): T;
	restoreUnknownValue(value: unknown): unknown {
		if (this.tokenToValue.size === 0 || value === null || value === undefined) {
			return value;
		}
		if (typeof value === "string") {
			return this.restoreText(value);
		}
		if (Array.isArray(value)) {
			return value.map((item) => this.restoreUnknownValue(item));
		}
		if (isPlainRecord(value)) {
			const out: Record<string, unknown> = {};
			for (const [k, v] of Object.entries(value)) {
				out[k] = this.restoreUnknownValue(v);
			}
			return out;
		}
		return value;
	}

	createStreamingRestorer(): {
		push: (chunk: string) => string;
		flush: () => string;
	} {
		let pending = "";
		return {
			push: (chunk: string): string => {
				if (!chunk) return "";
				const combined = pending + chunk;
				const lastOpenBracket = combined.lastIndexOf("[");
				if (lastOpenBracket === -1) {
					pending = "";
					return this.restoreText(combined);
				}
				const tail = combined.slice(lastOpenBracket);
				// Если после '[' ещё нет ']' и хвост короткий — это может быть разорванный токен вроде "[ФИО_"
				if (!tail.includes("]") && tail.length <= 24) {
					pending = tail;
					return this.restoreText(combined.slice(0, lastOpenBracket));
				}
				pending = "";
				return this.restoreText(combined);
			},
			flush: (): string => {
				const out = this.restoreText(pending);
				pending = "";
				return out;
			},
		};
	}
}

const DICOM_PII_TAGS = new Set<string>([
	"x00100010", // PatientName
	"x00100020", // PatientID
	"x00100030", // PatientBirthDate
	"x00100032", // PatientBirthTime
	"x00100040", // PatientSex
	"x00101000", // OtherPatientIDs
	"x00101001", // OtherPatientNames
	"x00101005", // PatientBirthName
	"x00101010", // PatientAge
	"x00101040", // PatientAddress
	"x00101060", // PatientMotherBirthName
	"x00102154", // PatientTelephoneNumbers
	"x00104000", // PatientComments
	"x00080050", // AccessionNumber
	"x00080080", // InstitutionName
	"x00080081", // InstitutionAddress
	"x00080090", // ReferringPhysicianName
	"x00081030", // StudyDescription (may include patient initials / notes)
	"x0008103e", // SeriesDescription
	"x00081048", // PhysiciansOfRecord
	"x00081050", // PerformingPhysicianName
	"x00081070", // OperatorsName
	"x00204000", // ImageComments
	"x00400254", // PerformedProcedureStepDescription
]);

function isPrivateOddGroupDicomTag(tag: string): boolean {
	if (!/^x[0-9a-f]{8}$/i.test(tag)) return false;
	const group = Number.parseInt(tag.slice(1, 5), 16);
	return Number.isFinite(group) && group % 2 === 1;
}

function scrubDicomDatasetRecursive(
	byteArray: Uint8Array,
	elements: Record<string, dicomParser.Element> | undefined,
): number {
	if (!elements) return 0;
	let wipedCount = 0;
	for (const [tag, elem] of Object.entries(elements)) {
		const isSequence = Array.isArray(elem.items) || elem.length === 0xffffffff;
		const shouldWipeTag =
			DICOM_PII_TAGS.has(tag) || isPrivateOddGroupDicomTag(tag);
		if (shouldWipeTag && !isSequence && elem.length > 0 && elem.dataOffset > 0) {
			const end = Math.min(byteArray.length, elem.dataOffset + elem.length);
			for (let i = elem.dataOffset; i < end; i += 1) {
				byteArray[i] = 0x20;
			}
			wipedCount += 1;
		}
		if (Array.isArray(elem.items)) {
			for (const item of elem.items) {
				wipedCount += scrubDicomDatasetRecursive(
					byteArray,
					item.dataSet?.elements,
				);
			}
		}
	}
	return wipedCount;
}

function stripJpegMetadataSegments(buf: Buffer): Buffer {
	// JPEG SOI: FF D8
	if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return buf;
	const chunks: Buffer[] = [buf.subarray(0, 2)];
	let offset = 2;

	while (offset + 1 < buf.length) {
		if (buf[offset] !== 0xff) {
			chunks.push(buf.subarray(offset));
			break;
		}
		let markerOffset = offset + 1;
		while (markerOffset < buf.length && buf[markerOffset] === 0xff) {
			markerOffset += 1;
		}
		if (markerOffset >= buf.length) break;

		const marker = buf[markerOffset] ?? 0;
		// EOI (D9) or SOS (DA): remainder is entropy stream
		if (marker === 0xd9 || marker === 0xda) {
			chunks.push(buf.subarray(offset));
			break;
		}
		// Standalone RSTn / TEM markers without length
		if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
			chunks.push(buf.subarray(offset, markerOffset + 1));
			offset = markerOffset + 1;
			continue;
		}
		if (markerOffset + 2 >= buf.length) {
			chunks.push(buf.subarray(offset));
			break;
		}
		const segLength = buf.readUInt16BE(markerOffset + 1);
		const segEnd = markerOffset + 1 + segLength;
		if (segLength < 2 || segEnd > buf.length) {
			chunks.push(buf.subarray(offset));
			break;
		}
		// Strip APP1..APP13 (0xE1..0xED: EXIF, XMP, IPTC, Photoshop, ICC) and COM (0xFE)
		const isMetadataMarker =
			(marker >= 0xe1 && marker <= 0xed) || marker === 0xfe;
		if (!isMetadataMarker) {
			chunks.push(buf.subarray(offset, segEnd));
		}
		offset = segEnd;
	}

	return Buffer.concat(chunks);
}

const PNG_METADATA_CHUNKS = new Set(["tEXt", "iTXt", "zTXt", "eXIf"]);

function stripPngMetadataChunks(buf: Buffer): Buffer {
	const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	if (buf.length < 16 || !buf.subarray(0, 8).equals(PNG_SIG)) return buf;
	const chunks: Buffer[] = [buf.subarray(0, 8)];
	let offset = 8;

	while (offset + 12 <= buf.length) {
		const dataLen = buf.readUInt32BE(offset);
		const chunkType = buf.subarray(offset + 4, offset + 8).toString("ascii");
		const totalLen = 12 + dataLen;
		if (offset + totalLen > buf.length) {
			chunks.push(buf.subarray(offset));
			break;
		}
		if (!PNG_METADATA_CHUNKS.has(chunkType)) {
			chunks.push(buf.subarray(offset, offset + totalLen));
		}
		offset += totalLen;
	}
	return Buffer.concat(chunks);
}

export function stripBinaryPiiMetadata(input: Buffer): {
	readonly buffer: Buffer;
	readonly kind: "dicom" | "jpeg" | "png" | "other";
	readonly wipedTagCount: number;
} {
	if (
		input.length >= 132 &&
		input.subarray(128, 132).toString("ascii") === "DICM"
	) {
		const copy = Buffer.from(input);
		const byteArray = new Uint8Array(
			copy.buffer,
			copy.byteOffset,
			copy.byteLength,
		);
		const dataSet = dicomParser.parseDicom(byteArray);
		const wipedTagCount = scrubDicomDatasetRecursive(
			byteArray,
			dataSet.elements,
		);
		return { buffer: copy, kind: "dicom", wipedTagCount };
	}

	if (input.length >= 4 && input[0] === 0xff && input[1] === 0xd8) {
		const stripped = stripJpegMetadataSegments(input);
		return {
			buffer: stripped,
			kind: "jpeg",
			wipedTagCount: stripped.length < input.length ? 1 : 0,
		};
	}

	if (
		input.length >= 16 &&
		input[0] === 0x89 &&
		input[1] === 0x50 &&
		input[2] === 0x4e &&
		input[3] === 0x47
	) {
		const stripped = stripPngMetadataChunks(input);
		return {
			buffer: stripped,
			kind: "png",
			wipedTagCount: stripped.length < input.length ? 1 : 0,
		};
	}

	return { buffer: Buffer.from(input), kind: "other", wipedTagCount: 0 };
}

export function stripImageDataUrlMetadata(dataUrlOrBase64: string): string {
	const trimmed = dataUrlOrBase64.trim();
	const dataUrlMatch = trimmed.match(/^data:([^;]+);base64,([\s\S]+)$/i);
	if (!dataUrlMatch?.[1] || !dataUrlMatch[2]) {
		return dataUrlOrBase64;
	}
	const mime = dataUrlMatch[1];
	const rawBuf = Buffer.from(dataUrlMatch[2], "base64");
	const stripped = stripBinaryPiiMetadata(rawBuf);
	return `data:${mime};base64,${stripped.buffer.toString("base64")}`;
}
