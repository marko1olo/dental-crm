/**
 * DENTE CRM — Fastify HTTP Caching, ETag & 304 Not Modified Plugin
 *
 * Архитектурный плагин кэширования для слабых ПК с медленным HDD (5400 RPM):
 * 1. Автоматическая генерация ETag для статических и полустатических справочников
 *    (номенклатура услуг 804н, классификаторы МКБ-10, клинические шаблоны EMR, согласия).
 * 2. Выставление правильных заголовков Cache-Control (private, max-age=3600, must-revalidate)
 *    и Vary, позволяющих браузеру мгновенно брать неизменные данные из ОЗУ.
 * 3. Поддержка условных запросов (If-None-Match):
 *    - preHandler: мгновенный возврат 304 Not Modified из оперативной памяти БЕЗ вызова
 *      обработчика маршрута и БЕЗ единого запроса к PostgreSQL / диску!
 *    - onSend: сверка вычисленного ETag с If-None-Match и отдача 304 с пустым телом.
 * 4. Автоматическая инвалидация кэша при мутациях (POST/PUT/PATCH/DELETE).
 */

import { createHash } from "node:crypto";
import type {
	FastifyInstance,
	FastifyPluginAsync,
	FastifyReply,
	FastifyRequest,
} from "fastify";
import fp from "fastify-plugin";
import { BoundedTtlMap } from "../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { getRequestIdentity } from "../security/identity.js";

const logger = createApiLogger("cacheHeaders");

export interface RouteCacheConfig {
	/** Время жизни в кэше браузера в секундах (по умолчанию 3600 — 1 час) */
	maxAge?: number;
	/** Область видимости кэша (по умолчанию private для изоляции арендаторов) */
	scope?: "public" | "private";
	/** Требовать revalidation через If-None-Match (по умолчанию true) */
	mustRevalidate?: boolean;
	/** Дополнительный заголовок immutable для неизменных версий */
	immutable?: boolean;
}

export interface CacheHeadersPluginOptions {
	/** Дефолтный maxAge в секундах для сопоставленных справочников */
	defaultMaxAge?: number;
	/** Дополнительные регулярные выражения маршрутов для кэширования */
	customPatterns?: RegExp[];
	/** Максимальное количество записей в in-memory ETag кэше */
	maxCacheEntries?: number;
	/** TTL записей in-memory ETag в миллисекундах */
	cacheTtlMs?: number;
	/** Полное отключение плагина */
	disabled?: boolean;
}

declare module "fastify" {
	interface FastifyContextConfig {
		/**
		 * Настройки HTTP кэширования для маршрута.
		 * true — включает стандартное кэширование справочника (maxAge: 3600, private).
		 * false — явно отключает кэширование, даже если путь совпадает с паттерном справочников.
		 */
		cache?: RouteCacheConfig | boolean;
	}
}

/**
 * Канонические шаблоны путей статических справочников и классификаторов Dental CRM.
 * Эти данные практически не меняются в ходе смены и их повторное чтение с медленного HDD
 * является критическим источником тормозов и лагов на приёме.
 */
export const DEFAULT_STATIC_CATALOG_PATTERNS: RegExp[] = [
	// Номенклатура медицинских услуг Приказа Минздрава РФ 804н
	/^\/api\/(?:clinical\/)?(?:nomenclature|804n)(?:[/?#]|$)/i,
	// Международный классификатор болезней МКБ-10 (ICD-10) и справочники диагнозов
	/^\/api\/(?:catalogs?\/|clinical\/)?(?:icd10|icd-10|mkb|mkb10|mkb-10|classifiers)(?:[/?#]|$)/i,
	// Клинические протоколы, шаблоны приёма EMR (Форма 043/у) и соматические статусы
	/^\/api\/(?:templates|document-templates|documents\/templates|outpatient\/templates|emr\/templates|somatic(?:-status|-templates)?)(?:[/?#]|$)/i,
	// Прайс-листы и каталог стоматологических услуг
	/^\/api\/(?:catalogs?|settings\/catalog|price-lists|settings\/price)(?:[/?#]|$)/i,
	// Сотрудники и врачи клиники
	/^\/api\/(?:settings\/staff|hr\/doctors)(?:[/?#]|$)/i,
	// Структура клиники, кресла и филиалы
	/^\/api\/(?:settings\/clinic|settings\/branches|workspace\/profile)(?:[/?#]|$)/i,
	// Пользовательские типы задач CRM и справочники этапов
	/^\/api\/crm\/custom(?:-crm)?-task-types(?:[/?#]|$)/i,
	// Справочники определений клинических правил
	/^\/api\/clinical\/rules(?:[/?#]|$)/i,
	// Справочник завершений клинических фаз
	/^\/api\/clinical\/phase-completions(?:[/?#]|$)/i,
	// Справочники фильтров аналитики и удержания
	/^\/api\/analytics\/lost-patients-filters(?:[/?#]|$)/i,
	// Справочники фармакологии и матрица совместимости препаратов
	/^\/api\/pharmacology\/(?:references|interactions-matrix)(?:[/?#]|$)/i,
	// Нормативы СанПиН и справочники стерилизации
	/^\/api\/sanpin\/references(?:[/?#]|$)/i,
	// Системные словари
	/^\/api\/system\/(?:dictionaries|single-session-enforcements)(?:[/?#]|$)/i,
];

interface ETagCacheEntry {
	etag: string;
	maxAge: number;
	scope: "public" | "private";
	mustRevalidate: boolean;
	cachedAt: number;
}

const DEFAULT_MAX_CACHE_ENTRIES = 500;
const DEFAULT_CACHE_TTL_MS = 3600 * 1000;

// In-memory LRU+TTL таблица вычисленных ETag (SSOT BoundedTtlMap) для быстрого 304 без обращения к СУБД
const etagMemoryCache = new BoundedTtlMap<string, ETagCacheEntry>({
	maxEntries: DEFAULT_MAX_CACHE_ENTRIES,
	ttlMs: DEFAULT_CACHE_TTL_MS,
	touchOnGet: true,
});
let cacheHitsCount = 0;
let cacheMissesCount = 0;

/**
 * Генерация компактного быстрого ETag с использованием sha1 и base64url.
 * Слабый ETag W/"..." стандартен для JSON payload, гарантируя семантическую эквивалентность.
 */
export function generateEtag(payload: string | Buffer): string {
	const hash = createHash("sha1").update(payload).digest("base64url");
	return `W/"${hash}"`;
}

/**
 * Проверка соответствия заголовка клиента If-None-Match текущему ETag.
 * Корректно нормализует слабые префиксы W/ и кавычки, а также списки через запятую.
 */
export function matchesEtag(
	clientHeader: string | undefined,
	currentEtag: string,
): boolean {
	if (!clientHeader || typeof clientHeader !== "string") {
		return false;
	}
	const trimmed = clientHeader.trim();
	if (trimmed === "*") {
		return true;
	}

	const normalize = (tag: string) =>
		tag.trim().replace(/^W\//i, "").replace(/^"|"$/g, "");

	const target = normalize(currentEtag);
	const tags = trimmed.split(",").map(normalize);

	return tags.includes(target);
}

/**
 * Определение верифицированного ключа изоляции арендатора из запроса.
 * Никогда не доверяет сырому заголовку x-organization-id до проверки подписи токена.
 */
function extractTenantId(request: FastifyRequest): string | null {
	if (
		"tenantId" in request &&
		typeof request.tenantId === "string" &&
		request.tenantId.length > 0
	) {
		return request.tenantId;
	}
	if (request.user?.organizationId) {
		return request.user.organizationId;
	}
	try {
		const identity = getRequestIdentity(request);
		if (
			identity.organizationId &&
			(identity.verified || identity.userId !== null)
		) {
			return identity.organizationId;
		}
	} catch (err) {
		logger.debug(
			{ err: safeLogError(err) },
			"Failed to resolve tenantId from request identity for cache key",
		);
		return null;
	}
	return null;
}

/**
 * Проверка, подлежит ли данный маршрут HTTP-кэшированию справочников.
 */
export function isRouteCacheable(
	request: FastifyRequest,
	patterns: RegExp[],
): { cacheable: boolean; config: RouteCacheConfig } {
	// Кэшируются строго безопасные идемпотентные методы GET и HEAD
	if (request.method !== "GET" && request.method !== "HEAD") {
		return { cacheable: false, config: {} };
	}

	const routeConfig = request.routeOptions.config?.cache;

	// Явный запрет в конфигурации маршрута
	if (routeConfig === false) {
		return { cacheable: false, config: {} };
	}

	// Явное включение в конфигурации маршрута
	if (routeConfig === true) {
		return {
			cacheable: true,
			config: { maxAge: 3600, scope: "private", mustRevalidate: true },
		};
	}

	if (typeof routeConfig === "object" && routeConfig !== null) {
		return {
			cacheable: true,
			config: {
				maxAge: routeConfig.maxAge ?? 3600,
				scope: routeConfig.scope ?? "private",
				mustRevalidate: routeConfig.mustRevalidate ?? true,
				immutable: routeConfig.immutable ?? false,
			},
		};
	}

	// Проверка по каноническим шаблонам URL
	const urlPath = request.url.split("?")[0] || "";
	const matchesPattern = patterns.some((pattern) => pattern.test(urlPath));

	if (matchesPattern) {
		return {
			cacheable: true,
			config: { maxAge: 3600, scope: "private", mustRevalidate: true },
		};
	}

	return { cacheable: false, config: {} };
}

/**
 * Построение заголовка Cache-Control.
 */
export function buildCacheControlHeader(config: RouteCacheConfig): string {
	const parts: string[] = [config.scope ?? "private"];
	const maxAge = config.maxAge ?? 3600;
	parts.push(`max-age=${maxAge}`);

	if (config.mustRevalidate !== false) {
		parts.push("must-revalidate");
	}
	if (config.immutable === true) {
		parts.push("immutable");
	}

	return parts.join(", ");
}

function resolveCacheRoleKey(request: FastifyRequest): string {
	const identity = getRequestIdentity(request);
	const staffRole =
		"staffRole" in request && typeof request.staffRole === "string"
			? request.staffRole
			: undefined;
	const rawRole = identity.role ?? request.user?.role ?? staffRole ?? "anon";
	const normalized = typeof rawRole === "string" ? rawRole.trim().toLowerCase() : "";
	return normalized || "anon";
}

/**
 * Сброс in-memory ETag кэша по шаблону пути и/или tenantId.
 */
export function invalidateCache(
	pathPattern?: string | RegExp,
	tenantId?: string,
): number {
	let deletedCount = 0;
	for (const [key] of etagMemoryCache.entries()) {
		const parts = key.split("::");
		const entryTenant = parts[0];
		// Нормализуем путь без query: cacheKey строится от полного request.url,
		// поэтому у одного справочника живут варианты с разными query — сносим все.
		const entryPath = parts.slice(3).join("::").split("?")[0] ?? "";

		if (tenantId && entryTenant !== tenantId) {
			continue;
		}

		if (pathPattern) {
			if (typeof pathPattern === "string" && !entryPath?.includes(pathPattern)) {
				continue;
			}
			if (pathPattern instanceof RegExp && !pathPattern.test(entryPath ?? "")) {
				continue;
			}
		}

		etagMemoryCache.delete(key);
		deletedCount++;
	}
	return deletedCount;
}

/**
 * Полная очистка in-memory ETag кэша.
 */
export function clearAllCache(): void {
	etagMemoryCache.clear();
	cacheHitsCount = 0;
	cacheMissesCount = 0;
}

/**
 * Получение телеметрии кэша.
 */
export function getCacheStats() {
	return {
		entriesCount: etagMemoryCache.size,
		hits: cacheHitsCount,
		misses: cacheMissesCount,
	};
}

const cacheHeadersPluginAsync: FastifyPluginAsync<
	CacheHeadersPluginOptions
> = async (app: FastifyInstance, opts: CacheHeadersPluginOptions = {}) => {
	if (opts.disabled) {
		return;
	}

	const patterns = [
		...DEFAULT_STATIC_CATALOG_PATTERNS,
		...(opts.customPatterns ?? []),
	];
	const maxEntries = Math.max(1, opts.maxCacheEntries ?? DEFAULT_MAX_CACHE_ENTRIES);
	const ttlMs = opts.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;

	// ХУК 1: preHandler — Fast-path для 304 Not Modified
	// Если клиент передал If-None-Match и у нас есть актуальный ETag в памяти:
	// СРАЗУ возвращаем 304 без выполнения обработчика маршрута и БЕЗ запросов к PostgreSQL!
	app.addHook("preHandler", async (request: FastifyRequest, reply: FastifyReply) => {
		const { cacheable, config } = isRouteCacheable(request, patterns);
		if (!cacheable) {
			return;
		}

		const clientIfNoneMatch = request.headers["if-none-match"];
		if (!clientIfNoneMatch) {
			return;
		}

		const tenantId = extractTenantId(request);
		if (!tenantId && config.scope !== "public") {
			return;
		}
		const cacheScope = tenantId ?? "public";
		const roleKey = resolveCacheRoleKey(request);
		const cacheKey = `${cacheScope}::${roleKey}::${request.method}::${request.url}`;
		const entry = etagMemoryCache.get(cacheKey);

		if (entry && Date.now() - entry.cachedAt < ttlMs) {
			if (matchesEtag(clientIfNoneMatch, entry.etag)) {
				cacheHitsCount++;
				const cacheControl = buildCacheControlHeader(config);

				reply
					.code(304)
					.header("ETag", entry.etag)
					.header("Cache-Control", cacheControl)
					.header(
						"Vary",
						"Accept-Encoding, Authorization, x-dente-clinic-token, x-dente-staff-token",
					)
					.send();
				return reply;
			}
		}
	});

	// ХУК 2: onSend — Расчет ETag, сохранение в память и установка Cache-Control
	app.addHook("onSend", async (request: FastifyRequest, reply: FastifyReply, payload) => {
		// Для уже сформированного 304 ответа не пересчитываем ETag и отдаем пустое тело
		if (reply.statusCode === 304) {
			return "";
		}

		const { cacheable, config } = isRouteCacheable(request, patterns);
		if (!cacheable) {
			return payload;
		}

		// Кэшируем только успешные ответы 2xx
		if (reply.statusCode < 200 || reply.statusCode >= 300) {
			return payload;
		}

		// Вычисляем слабый ETag строго ДО сжатия (по несжатому строковому или Buffer телу)
		const existingEncoding = reply.getHeader("content-encoding");
		const isAlreadyEncoded =
			existingEncoding !== undefined &&
			String(existingEncoding).trim().length > 0 &&
			String(existingEncoding).trim().toLowerCase() !== "identity";
		if (!isAlreadyEncoded && (typeof payload === "string" || Buffer.isBuffer(payload))) {
			const etag = generateEtag(payload);
			const cacheControl = buildCacheControlHeader(config);
			const tenantId = extractTenantId(request);
			if (!tenantId && config.scope !== "public") {
				return payload;
			}
			const cacheScope = tenantId ?? "public";
			const roleKey = resolveCacheRoleKey(request);
			const cacheKey = `${cacheScope}::${roleKey}::${request.method}::${request.url}`;

			// Если плагин настроен с меньшим лимитом, чем ёмкость SSOT-кэша, подрезаем старейшие записи
			while (etagMemoryCache.size >= maxEntries) {
				const oldestKey = etagMemoryCache.keys()[0];
				if (oldestKey === undefined) break;
				etagMemoryCache.delete(oldestKey);
			}

			etagMemoryCache.set(
				cacheKey,
				{
					etag,
					maxAge: config.maxAge ?? 3600,
					scope: config.scope ?? "private",
					mustRevalidate: config.mustRevalidate ?? true,
					cachedAt: Date.now(),
				},
				ttlMs,
			);

			reply.header("ETag", etag);
			reply.header("Cache-Control", cacheControl);
			reply.header(
				"Vary",
				"Accept-Encoding, Authorization, x-dente-clinic-token, x-dente-staff-token",
			);

			// Сверяем с If-None-Match клиента
			const clientIfNoneMatch = request.headers["if-none-match"];
			if (clientIfNoneMatch && matchesEtag(clientIfNoneMatch, etag)) {
				cacheHitsCount++;
				reply.code(304);
				return "";
			}

			cacheMissesCount++;
		}

		return payload;
	});

	// ХУК 3: onResponse — Автоматическая инвалидация кэша справочников при мутациях
	app.addHook("onResponse", async (request: FastifyRequest, reply: FastifyReply) => {
		const method = request.method;
		// Если это успешная мутация (POST, PUT, PATCH, DELETE)
		if (
			method !== "GET" &&
			method !== "HEAD" &&
			reply.statusCode >= 200 &&
			reply.statusCode < 400
		) {
			const tenantId = extractTenantId(request);
			if (!tenantId) {
				return;
			}
			const urlPath = request.url.split("?")[0] || "";

			// Если мутация затрагивает шаблоны или справочники — сбрасываем кэш этого ресурса.
			// Список синхронизирован с DEFAULT_STATIC_CATALOG_PATTERNS: каждый кэшируемый
			// справочник (вкл. pharmacology, sanpin, system/dictionaries, icd10,
			// analytics/lost-patients-filters) обязан здесь инвалидироваться — иначе мутация
			// не сносит etagMemoryCache и fast-path отвечает устаревшим 304 до часа (TTL).
			if (
				urlPath.includes("/templates") ||
				urlPath.includes("/classifiers") ||
				urlPath.includes("/nomenclature") ||
				urlPath.includes("/custom-task-types") ||
				urlPath.includes("/somatic") ||
				urlPath.includes("/document-templates") ||
				urlPath.includes("/settings/price") ||
				urlPath.includes("/catalog") ||
				urlPath.includes("/price-lists") ||
				urlPath.includes("/settings/staff") ||
				urlPath.includes("/settings/clinic") ||
				urlPath.includes("/clinical/rules") ||
				urlPath.includes("/clinical/phase-completions") ||
				urlPath.includes("/pharmacology") ||
				urlPath.includes("/sanpin") ||
				urlPath.includes("/system/dictionaries") ||
				urlPath.includes("/icd10") ||
				urlPath.includes("/icd-10") ||
				urlPath.includes("/mkb") ||
				urlPath.includes("/analytics/lost-patients-filters")
			) {
				const prefix = urlPath.replace(/\/[0-9a-f-]+$/i, "");
				invalidateCache(prefix, tenantId);
			}
		}
	});
};

export const cacheHeadersPlugin = fp(cacheHeadersPluginAsync, {
	name: "dente-cache-headers-plugin",
	fastify: "5.x",
});
