import fastifyRateLimit from "@fastify/rate-limit";
import type { RateLimitOptions } from "@fastify/rate-limit";
import type { FastifyInstance, FastifyRequest } from "fastify";

/**
 * Персональное правило ограничения частоты для маршрута — подмножество
 * RateLimitOptions плагина @fastify/rate-limit с обязательным числовым max.
 * Само свойство FastifyContextConfig.rateLimit декларирует плагин
 * (@fastify/rate-limit/types: `rateLimit?: RateLimitOptions | false`), поэтому
 * локальная augmentation не нужна: с версии 11 плагина дублирующее объявление
 * свойства ломает merging (TS2717/TS2375).
 */
export type RateLimitRule = Omit<RateLimitOptions, "max"> & { max: number };

function extractNormalizedPhoneSuffix(req: FastifyRequest): string {
	const rawBody: unknown = req.body;
	const rawPhoneValue =
		rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
			? Reflect.get(rawBody, "phone")
			: undefined;
	const rawPhone =
		typeof rawPhoneValue === "string" ? rawPhoneValue.trim() : "";
	const digits = rawPhone.replace(/\D/g, "");
	if (!digits) return "no-phone";
	return rawPhone.startsWith("+") ? `+${digits}` : digits;
}

const DEFAULT_FALLBACK_MAX_PER_MIN = 600;
const STATIC_DEMO_CBCT_MAX_PER_MIN = 6000;

const RATE_LIMIT_EXEMPT_PATH = /^\/api\/(health|system\/health|lan\/)/;
const STATIC_DEMO_CBCT_ASSET_PATH = /^\/api\/radiology\/demo_cbct\/[A-Za-z0-9._-]+\.(?:dcm|json)$/i;

function isStaticDemoCbctAssetRequest(request: FastifyRequest): boolean {
	if (request.method !== "GET") return false;
	const rawPath = request.url.split("?")[0] ?? "";
	if (rawPath.includes("..") || rawPath.includes("\\") || rawPath.includes("%")) return false;
	return STATIC_DEMO_CBCT_ASSET_PATH.test(rawPath);
}

const DEFAULT_RULES: Array<{ test: RegExp; rule: RateLimitRule }> = [
	{
		test: /^\/api\/auth\/(clinic\/login|staff\/unlock|login)$/,
		rule: { max: 5, timeWindow: "1 minute" },
	},
	{
		test: /^\/api\/auth\/(register|setup\/init|invites\/accept)$/,
		rule: { max: 10, timeWindow: "1 minute" },
	},
	{
		test: /^\/api\/auth\/user\/update-(password|pin)$/,
		rule: { max: 10, timeWindow: "1 minute" },
	},
	{
		test: /^\/api\/auth\/(clinic\/set-password|staff\/set-pin)$/,
		rule: { max: 10, timeWindow: "1 minute" },
	},
	{
		test: /^\/api\/portal\/auth\/send-otp$/,
		rule: {
			max: 5,
			timeWindow: "1 minute",
			hook: "preHandler",
			keyGenerator: (req) =>
				`portal-otp|${req.ip ?? "unknown"}|${extractNormalizedPhoneSuffix(req)}`,
		},
	},
	{
		test: /^\/api\/portal\/auth\/verify-otp$/,
		rule: {
			max: 10,
			timeWindow: "1 minute",
			hook: "preHandler",
			keyGenerator: (req) =>
				`portal-verify-otp|${req.ip ?? "unknown"}|${extractNormalizedPhoneSuffix(req)}`,
		},
	},
	// F41 (R21 P1) / Batch296: перебор гарантийных сертификатов и публичных QR-паспортов имплантатов —
	// строгий лимит 5/мин на поиск по номеру или токену.
	// ДО: 30/мин на catch-all ^/api/public/ (слабые фолбэк-номера вскрывались ~за сутки).
	{
		test: /^\/api\/public\/(?:warranty|implant-passport)\//,
		rule: { max: 5, timeWindow: "1 minute" },
	},
	// F41 (R21 P2): /api/v1/public/budgets/* ранее не матчил ^/api/public/ и работал на фолбэке 600/мин.
	{
		test: /^\/api\/v1\/public\/budgets\//,
		rule: { max: 10, timeWindow: "1 minute" },
	},
	{
		test: /^\/api\/portal\/budget\//,
		rule: { max: 10, timeWindow: "1 minute" },
	},
	{ test: /^\/api\/public\//, rule: { max: 30, timeWindow: "1 minute" } },
	{ test: /^\/api\/portal\//, rule: { max: 30, timeWindow: "1 minute" } },
	{
		test: /^\/api\/(imports|migration|backup|settings\/backup|imaging\/upload|ai)\//,
		rule: { max: 120, timeWindow: "1 minute" },
	},
	{
		test: /^\/api\/(analytics|reports)\//,
		rule: { max: 240, timeWindow: "1 minute" },
	},
];

function matchDefaultRule(url: string): RateLimitRule | null {
	for (const entry of DEFAULT_RULES) {
		if (entry.test.test(url)) return entry.rule;
	}
	return null;
}

/** F41 (R21): чистая точка для храповик-тестов — какое правило лимита применится к URL. */
export function resolveRateLimitRuleForUrl(url: string): RateLimitRule | null {
	return matchDefaultRule(url);
}

function resolveRule(request: FastifyRequest): RateLimitRule | null {
	const routeConfig = request.routeOptions?.config?.rateLimit;
	if (routeConfig === false) return null;
	if (routeConfig && typeof routeConfig.max === "number") return routeConfig as RateLimitRule;

	const url = request.routeOptions?.url ?? request.url.split("?")[0] ?? "";
	return matchDefaultRule(url);
}

function clientKey(request: FastifyRequest): string {
	const rule = resolveRule(request);
	if (rule?.keyGenerator) {
		const customKey = rule.keyGenerator(request);
		if (typeof customKey === "string") return customKey;
	}
	if (isStaticDemoCbctAssetRequest(request)) {
		return `demo-cbct-static|${request.ip ?? "unknown"}`;
	}
	const routeId = request.routeOptions?.url ?? request.url;
	return `${request.ip ?? "unknown"}|${request.method}|${routeId}`;
}

export function resetRateLimit(_request: FastifyRequest): void {
	// With @fastify/rate-limit, we can clear the internal store if needed, but since our limits
	// are 1 minute, letting them naturally expire is fine for auth actions in most cases.
}

function _clearRateLimitState(): void {
	// No-op for the external store.
}

export function registerRateLimiting(app: FastifyInstance): void {
	// Пробрасываем hook (например preHandler для req.body/OTP) в config.rateLimit ДО регистрации @fastify/rate-limit,
	// иначе @fastify/rate-limit повесит лимитер на onRequest, где body ещё не распарсен.
	app.addHook("onRoute", (routeOptions) => {
		const config = (routeOptions.config ??= {});
		if (config.rateLimit !== undefined) return;
		const matched = matchDefaultRule(routeOptions.url);
		if (matched?.hook) {
			config.rateLimit = matched;
		}
	});

	app.register(fastifyRateLimit, {
		global: true,
		timeWindow: 60000,
		allowList: (req) => {
			if (req.routeOptions?.config?.rateLimit === false) return true;
			const url = req.routeOptions?.url ?? req.url.split("?")[0] ?? "";
			return RATE_LIMIT_EXEMPT_PATH.test(url);
		},
		keyGenerator: (req) => clientKey(req),
		max: (req) => {
			if (isStaticDemoCbctAssetRequest(req)) return STATIC_DEMO_CBCT_MAX_PER_MIN;
			const rule = resolveRule(req);
			return rule ? rule.max : DEFAULT_FALLBACK_MAX_PER_MIN;
		},
		errorResponseBuilder: (_req, _context) => {
			return {
				statusCode: 429,
				error: "TooManyRequests",
				message: "Слишком много запросов. Пожалуйста, подождите.",
			};
		},
	});
}
