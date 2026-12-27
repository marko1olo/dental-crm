/**
 * apiAuthFetch.ts — единая точка подстановки токенов авторизации в запросы к API
 * с in-memory кэшированием токенов и LAN-origin (0 мс в hot-path без чтения localStorage),
 * строгим приоритетом staffToken || clinicToken, единым Idempotency-Key и AbortSignal.timeout.
 *
 * Кэширование справочников вынесено из транспортного слоя в React Query
 * (apps/web/src/lib/query/ + idbQueryPersister.ts).
 */

import { generateUuidV7 } from "@dental/shared/sync/hashing";
import type {} from "../native/mobile/types";
import { parseJsonEnvelope, type JsonValidator } from "./apiResponseHandler";
import { onClinicEvent, emitClinicEvent } from "./clinicEventBus";
import {
	denteClientVersionHeaderName,
	isDemoRuntimeContext,
	resolveDenteClientVersion,
} from "./denteRequestHeaders";
import { createCombinedAbortSignal } from "./query/combinedAbortSignal";
import { resilientFetch } from "./resilience/apiClientResilience";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	readDenteClinicToken,
	readDenteStaffToken,
	resetInMemoryAuthTokens,
	safeLocalStorageGetItem,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "./safeLocalStorage";
import { isLocalOrLanHostname } from "../utils/networkConnectivity";
import { clientLogger } from "../services/logging/clientLogger";
import {
	STORAGE_KEY_ACTIVE_BASE_URL,
	STORAGE_KEY_LAN_SERVER,
} from "../services/lanDiscovery/lanStorageState";

const CLINIC_TOKEN_STORAGE_KEY = DENTE_CLINIC_TOKEN_KEY;
const STAFF_TOKEN_STORAGE_KEY = DENTE_STAFF_TOKEN_KEY;
const DEMO_SHOWCASE_STORAGE_KEY = "dente_demo_showcase";
const CLINIC_TOKEN_HEADER = "x-dente-clinic-token";
const STAFF_TOKEN_HEADER = "x-dente-staff-token";
const IDEMPOTENCY_UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_API_FETCH_TIMEOUT_MS = 30_000;
const INSTALLED_FLAG = "__denteApiAuthFetchInstalled";

/** Публичные маршруты, которым токен не нужен (и не должен утекать наружу). */
const PUBLIC_API_PREFIXES = ["/api/public/", "/api/portal/", "/api/auth/"] as const;

// ---------------------------------------------------------------------------
// IN-MEMORY AUTH & ORIGIN CACHE (ZERO-DISK IN HOT PATH)
// ---------------------------------------------------------------------------

let cachedClinicToken: string | null = null;
let cachedStaffToken: string | null = null;
let cachedActiveBaseUrl: string | null = null;
let cachedLanServerUrl: string | null = null;
let cachedDemoShowcaseFlag: string | null = null;
let cacheInitialized = false;
let storageListenersAttached = false;

function readTrimmedFromStorage(key: string): string | null {
	const raw = safeLocalStorageGetItem(key);
	const trimmed = raw?.trim();
	return trimmed ? trimmed : null;
}

function hydrateInMemoryAuthAndOriginCache(): void {
	cachedClinicToken = readTrimmedFromStorage(CLINIC_TOKEN_STORAGE_KEY);
	cachedStaffToken = readTrimmedFromStorage(STAFF_TOKEN_STORAGE_KEY);
	cachedActiveBaseUrl = readTrimmedFromStorage(STORAGE_KEY_ACTIVE_BASE_URL);
	cachedLanServerUrl = readTrimmedFromStorage(STORAGE_KEY_LAN_SERVER);
	cachedDemoShowcaseFlag = readTrimmedFromStorage(DEMO_SHOWCASE_STORAGE_KEY);
	cacheInitialized = true;
}

function initAuthAndOriginCache(): void {
	if (!cacheInitialized) {
		hydrateInMemoryAuthAndOriginCache();
	}

	if (
		typeof window !== "undefined" &&
		typeof window.addEventListener === "function" &&
		!storageListenersAttached
	) {
		storageListenersAttached = true;

		window.addEventListener("storage", (event: StorageEvent) => {
			const nextVal = event.newValue?.trim() || null;
			if (event.key === CLINIC_TOKEN_STORAGE_KEY) {
				cachedClinicToken = nextVal;
			} else if (event.key === STAFF_TOKEN_STORAGE_KEY) {
				cachedStaffToken = nextVal;
			} else if (event.key === STORAGE_KEY_ACTIVE_BASE_URL) {
				cachedActiveBaseUrl = nextVal;
			} else if (event.key === STORAGE_KEY_LAN_SERVER) {
				cachedLanServerUrl = nextVal;
			} else if (event.key === DEMO_SHOWCASE_STORAGE_KEY) {
				cachedDemoShowcaseFlag = nextVal;
			} else if (event.key === null) {
				cachedClinicToken = null;
				cachedStaffToken = null;
				cachedActiveBaseUrl = null;
				cachedLanServerUrl = null;
				cachedDemoShowcaseFlag = null;
			}
		});

		const onAuthOrLanChange = () => {
			hydrateInMemoryAuthAndOriginCache();
		};
		onClinicEvent("auth:changed", onAuthOrLanChange);
		onClinicEvent("lan:changed", onAuthOrLanChange);
	}
}

interface DenteAuthWindow {
	__denteClinicToken?: unknown;
	__denteStaffToken?: unknown;
	[INSTALLED_FLAG]?: unknown;
}

/**
 * Возвращает токен из оперативной памяти (0 мс, без обращения к localStorage.getItem).
 */
function readToken(key: string): string | null {
	initAuthAndOriginCache();
	if (typeof window !== "undefined") {
		const win = window as Window & DenteAuthWindow;
		if (key === CLINIC_TOKEN_STORAGE_KEY) {
			if (win.__denteClinicToken) {
				return String(win.__denteClinicToken);
			}
			return cachedClinicToken ?? (readDenteClinicToken() || null);
		}
		if (key === STAFF_TOKEN_STORAGE_KEY) {
			if (win.__denteStaffToken) {
				return String(win.__denteStaffToken);
			}
			return cachedStaffToken ?? (readDenteStaffToken() || null);
		}
	} else {
		if (key === CLINIC_TOKEN_STORAGE_KEY) {
			return cachedClinicToken ?? (readDenteClinicToken() || null);
		}
		if (key === STAFF_TOKEN_STORAGE_KEY) {
			return cachedStaffToken ?? (readDenteStaffToken() || null);
		}
	}
	return null;
}

/**
 * Принудительно обновляет токены в оперативной памяти без повторного чтения диска.
 */
export function setCachedAuthTokens(tokens: {
	clinicToken?: string | null | undefined;
	staffToken?: string | null | undefined;
}): void {
	initAuthAndOriginCache();
	if (tokens.clinicToken !== undefined) {
		cachedClinicToken = tokens.clinicToken?.trim() || null;
		if (cachedClinicToken) {
			safeLocalStorageSetItem(CLINIC_TOKEN_STORAGE_KEY, cachedClinicToken);
		} else {
			safeLocalStorageRemoveItem(CLINIC_TOKEN_STORAGE_KEY);
		}
	}
	if (tokens.staffToken !== undefined) {
		cachedStaffToken = tokens.staffToken?.trim() || null;
		if (cachedStaffToken) {
			safeLocalStorageSetItem(STAFF_TOKEN_STORAGE_KEY, cachedStaffToken);
		} else {
			safeLocalStorageRemoveItem(STAFF_TOKEN_STORAGE_KEY);
		}
	}
}

/**
 * Очищает закэшированные в памяти токены (например, при выходе из кабинета).
 */
export function clearCachedAuthTokens(): void {
	initAuthAndOriginCache();
	cachedClinicToken = null;
	cachedStaffToken = null;
	safeLocalStorageRemoveItem(CLINIC_TOKEN_STORAGE_KEY);
	safeLocalStorageRemoveItem(STAFF_TOKEN_STORAGE_KEY);
}

/**
 * Возвращает текущие токены из оперативной памяти.
 */
export function getCachedAuthTokens(): {
	clinicToken: string | null;
	staffToken: string | null;
} {
	initAuthAndOriginCache();
	return {
		clinicToken: cachedClinicToken,
		staffToken: cachedStaffToken,
	};
}

/**
 * Принудительно перечитывает токены и LAN-настройки из хранилища в оперативную память.
 */
export function syncAuthTokensFromStorage(): void {
	hydrateInMemoryAuthAndOriginCache();
	if (
		typeof window !== "undefined" &&
		typeof window.addEventListener === "function" &&
		!storageListenersAttached
	) {
		initAuthAndOriginCache();
	}
}

function requestUrlOf(input: RequestInfo | URL): string {
	if (typeof input === "string") return input;
	if (input instanceof URL) return input.toString();
	return input.url;
}

function readConfiguredApiOriginEnv(): string | null {
	try {
		const raw = import.meta.env?.VITE_API_ORIGIN;
		if (typeof raw === "string") {
			const trimmed = raw.trim();
			if (trimmed && /^https?:\/\//i.test(trimmed)) {
				return trimmed.replace(/\/+$/, "");
			}
		}
	} catch (err: unknown) {
		clientLogger.debug(
			"import.meta.env.VITE_API_ORIGIN unavailable",
			{ error: err instanceof Error ? err.message : String(err) },
			{ module: "apiAuthFetch" },
		);
	}
	return null;
}

function readClinicServerQueryOrigin(): string | null {
	if (typeof window !== "undefined" && window.location?.search) {
		const paramServer = new URLSearchParams(window.location.search).get("clinic_server")?.trim();
		if (paramServer && /^https?:\/\//i.test(paramServer)) {
			return paramServer.replace(/\/+$/, "");
		}
	}
	return null;
}

export function resolveConfiguredLanBaseOrigin(): string | null {
	initAuthAndOriginCache();
	if (
		cachedActiveBaseUrl &&
		cachedActiveBaseUrl !== "/api" &&
		/^https?:\/\//i.test(cachedActiveBaseUrl)
	) {
		return cachedActiveBaseUrl.replace(/\/api\/?$/, "");
	}
	if (cachedLanServerUrl && /^https?:\/\//i.test(cachedLanServerUrl)) {
		return cachedLanServerUrl.replace(/\/+$/, "");
	}
	const queryOrigin = readClinicServerQueryOrigin();
	if (queryOrigin) {
		return queryOrigin;
	}
	return readConfiguredApiOriginEnv();
}

function isNativeWebViewOrigin(): boolean {
	if (typeof window === "undefined") return false;
	const protocol = window.location?.protocol;
	if (protocol === "file:" || protocol === "capacitor:") {
		return true;
	}
	return window.Capacitor?.isNativePlatform?.() === true;
}

function rewriteRelativeApiInput(
	input: RequestInfo | URL,
	rawUrl: string,
	headers: Headers,
): { url: string; nextInput: RequestInfo | URL } {
	if (!rawUrl.startsWith("/api/")) {
		return {
			url: rawUrl,
			nextInput: input instanceof Request ? new Request(input, { headers }) : input,
		};
	}

	initAuthAndOriginCache();
	const activeBase = cachedActiveBaseUrl;
	const useConfiguredOrigin =
		isNativeWebViewOrigin() ||
		Boolean(readClinicServerQueryOrigin()) ||
		(Boolean(activeBase) && activeBase !== "/api" && /^https?:\/\//i.test(activeBase || ""));

	if (!useConfiguredOrigin) {
		return {
			url: rawUrl,
			nextInput: input instanceof Request ? new Request(input, { headers }) : input,
		};
	}

	const lanOrigin = resolveConfiguredLanBaseOrigin();
	if (!lanOrigin) {
		return {
			url: rawUrl,
			nextInput: input instanceof Request ? new Request(input, { headers }) : input,
		};
	}

	const rewrittenUrl = `${lanOrigin}${rawUrl}`;
	if (input instanceof Request) {
		return {
			url: rewrittenUrl,
			nextInput: new Request(rewrittenUrl, {
				method: input.method,
				headers,
				body: input.body,
			}),
		};
	}
	return { url: rewrittenUrl, nextInput: rewrittenUrl };
}

/**
 * true — если запрос идёт к нашему собственному API (или сопряжённому LAN-серверу) и требует авторизации.
 * Токен никогда не отправляется на публичные/сторонние внешние домены.
 */
export function shouldAttachApiAuth(rawUrl: string): boolean {
	let pathname: string;
	try {
		const configuredLanOrigin = resolveConfiguredLanBaseOrigin();
		const baseOrigin =
			typeof window !== "undefined" &&
			window.location &&
			window.location.origin &&
			window.location.origin !== "null"
				? window.location.origin
				: configuredLanOrigin || "http://localhost";
		const parsed = new URL(rawUrl, baseOrigin);
		const sameWindowOrigin =
			typeof window !== "undefined" &&
			window.location &&
			parsed.origin === window.location.origin &&
			window.location.origin !== "null";
		const matchesConfiguredLan =
			Boolean(configuredLanOrigin) && parsed.origin === configuredLanOrigin;
		const allowedLocalRelative =
			isLocalOrLanHostname(parsed.hostname) && rawUrl.startsWith("/api/");

		if (!sameWindowOrigin && !matchesConfiguredLan && !allowedLocalRelative) {
			return false;
		}
		pathname = parsed.pathname;
	} catch (error: unknown) {
		clientLogger.debug(
			"Skipped token injection for non-standard URL",
			{
				rawUrl,
				error: error instanceof Error ? error.message : String(error),
			},
			{ module: "apiAuthFetch" },
		);
		return false;
	}

	if (!pathname.startsWith("/api/")) return false;
	return !PUBLIC_API_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function isDemoActiveFromCacheOrUrl(): boolean {
	initAuthAndOriginCache();
	if (cachedDemoShowcaseFlag === "true") {
		return true;
	}
	return isDemoRuntimeContext();
}

function extractBodyIdempotencyKey(body: BodyInit | null | undefined): string | null {
	if (typeof body !== "string" || !body.trim().startsWith("{")) {
		return null;
	}
	try {
		const parsed: unknown = JSON.parse(body);
		if (typeof parsed !== "object" || parsed === null) {
			return null;
		}
		const idempotencyKeyRaw = Reflect.get(parsed, "idempotencyKey");
		const clientMutationIdRaw = Reflect.get(parsed, "clientMutationId");
		const candidate =
			typeof idempotencyKeyRaw === "string"
				? idempotencyKeyRaw.trim()
				: typeof clientMutationIdRaw === "string"
					? clientMutationIdRaw.trim()
					: "";
		return candidate && IDEMPOTENCY_UUID_PATTERN.test(candidate) ? candidate : null;
	} catch (error: unknown) {
		clientLogger.debug(
			"Skipped idempotency key extraction for non-JSON body",
			{ error: error instanceof Error ? error.message : String(error) },
			{ module: "apiAuthFetch" },
		);
		return null;
	}
}

/**
 * Возвращает существующий валидный Idempotency-Key из заголовков/тела
 * либо создаёт новый UUIDv7 один раз перед передачей в resilientFetch.
 */
function ensureStableMutationIdempotencyKey(
	headers: Headers,
	init: RequestInit | undefined,
): string {
	const headerXIdem = headers.get("x-idempotency-key")?.trim();
	const headerIdem = headers.get("idempotency-key")?.trim();
	const existingValidUuid =
		(headerXIdem && IDEMPOTENCY_UUID_PATTERN.test(headerXIdem) ? headerXIdem : null) ||
		(headerIdem && IDEMPOTENCY_UUID_PATTERN.test(headerIdem) ? headerIdem : null) ||
		extractBodyIdempotencyKey(init?.body);

	const resolvedUuid = existingValidUuid ?? generateUuidV7();
	if (!headerIdem || !IDEMPOTENCY_UUID_PATTERN.test(headerIdem)) {
		headers.set("Idempotency-Key", resolvedUuid);
	}
	if (!headerXIdem || !IDEMPOTENCY_UUID_PATTERN.test(headerXIdem)) {
		headers.set("X-Idempotency-Key", resolvedUuid);
	}
	return resolvedUuid;
}

let capturedNativeFetch: typeof fetch | null = null;

export interface ReauthOverlayRequestContext {
	readonly prevStaffToken: string | null;
	readonly rawUrl: string;
	readonly method: string;
}

export type ReauthOverlayResult =
	| { readonly outcome: "reauthed_same_user"; readonly staffToken: string }
	| { readonly outcome: "switched_user" }
	| { readonly outcome: "cancelled" };

export type ReauthOverlayHandler = (
	context: ReauthOverlayRequestContext,
) => Promise<ReauthOverlayResult>;

const BACKGROUND_POLL_PATH_RE =
	/^\/api\/(?:notifications|heartbeat|health|realtime|sync\/status|auth\/status|auth\/sessions|metrics)(?:\/|$)/;

export function isBackgroundPollRequest(rawUrl: string, headers?: Headers): boolean {
	if (headers?.get("x-dente-background-poll") === "1") {
		return true;
	}
	try {
		const parsed = new URL(rawUrl, "http://localhost");
		return BACKGROUND_POLL_PATH_RE.test(parsed.pathname);
	} catch (err: unknown) {
		clientLogger.debug(
			"Skipped background poll URL check for malformed URL",
			{
				rawUrl,
				error: err instanceof Error ? err.message : String(err),
			},
			{ module: "apiAuthFetch" },
		);
		return false;
	}
}

let registeredReauthHandler: ReauthOverlayHandler | null = null;
let inFlightReauthPromise: Promise<ReauthOverlayResult> | null = null;

/**
 * Регистрирует корневой обработчик бесшовной переавторизации (`ReauthOverlay`, 08W-B).
 * Когда он активен, 401 на защищённом запросе не сбрасывает экран и черновик,
 * а открывает компактную модалку повторного входа и повторяет запрос после обновления токена.
 */
export function registerReauthOverlayHandler(handler: ReauthOverlayHandler): () => void {
	registeredReauthHandler = handler;
	return () => {
		if (registeredReauthHandler === handler) {
			registeredReauthHandler = null;
			inFlightReauthPromise = null;
		}
	};
}

export function unregisterReauthOverlayHandler(): void {
	registeredReauthHandler = null;
	inFlightReauthPromise = null;
}

/**
 * S10: 401 при подставленном токене = протухшая/отозванная сессия.
 * Однократно вычищаем протухшие креды (localStorage + in-memory кэш) и
 * поднимаем событие auth:changed — UI показывает re-login. Повторная попытка
 * не выполняется: токены уже удалены, поэтому автоматическая петля невозможна.
 * Refresh-эндпоинта в контуре нет (single JWT), так что единственный честный
 * путь после 401 — re-login.
 */
function purgeStaleAuthCredentialsOn401(
	attachedStaffToken: string | null,
	attachedClinicToken: string | null,
): void {
	let purged = false;
	if (attachedStaffToken) {
		safeLocalStorageRemoveItem(STAFF_TOKEN_STORAGE_KEY);
		purged = true;
	}
	if (attachedClinicToken) {
		safeLocalStorageRemoveItem(CLINIC_TOKEN_STORAGE_KEY);
		purged = true;
	}
	if (!purged) return;
	resetInMemoryAuthTokens();
	cachedStaffToken = null;
	cachedClinicToken = null;
	emitClinicEvent("auth:changed", undefined);
	clientLogger.warn(
		"[apiAuthFetch] 401 с подставленным токеном — сессия очищена, требуется повторный вход",
	);
}

async function executeApiAuthFetch(
	originalFetch: typeof fetch,
	input: RequestInfo | URL,
	init?: RequestInit,
): Promise<Response> {
	initAuthAndOriginCache();
	const rawUrl = requestUrlOf(input);
	const method = (
		init?.method ?? (input instanceof Request ? input.method : "GET")
	).toUpperCase();

	if (!shouldAttachApiAuth(rawUrl)) {
		// In Capacitor APK (`capacitor://` / `https://localhost`), Electron (`file://` / `?clinic_server=`),
		// or explicitly paired LAN mode, relative public/auth calls (`/api/auth/clinic/login`, `/api/public/*`, `/api/portal/*`)
		// MUST still be rewritten to the configured server origin — strictly WITHOUT attaching auth tokens.
		if (rawUrl.startsWith("/api/")) {
			const publicHeaders = new Headers(
				init?.headers ?? (input instanceof Request ? input.headers : undefined),
			);
			const rewrittenPublic = rewriteRelativeApiInput(input, rawUrl, publicHeaders);
			if (rewrittenPublic.url !== rawUrl) {
				return originalFetch(rewrittenPublic.nextInput, {
					...(init ?? {}),
					headers: publicHeaders,
				});
			}
		}
		return originalFetch(input, init);
	}

	const rawClinicToken = readToken(CLINIC_TOKEN_STORAGE_KEY);
	const rawStaffToken = readToken(STAFF_TOKEN_STORAGE_KEY);
	const inDemoContext = isDemoActiveFromCacheOrUrl();
	const useDemoFallback =
		inDemoContext ||
		Boolean(rawClinicToken?.startsWith("demo-")) ||
		Boolean(rawStaffToken?.startsWith("demo-"));
	const clinicToken = inDemoContext
		? rawClinicToken?.startsWith("demo-")
			? rawClinicToken
			: "demo-showcase-token-owner"
		: rawClinicToken || (useDemoFallback ? "demo-showcase-token-owner" : null);
	const staffToken = inDemoContext
		? rawStaffToken?.startsWith("demo-")
			? rawStaffToken
			: "demo-showcase-staff-token-owner"
		: rawStaffToken || (useDemoFallback ? "demo-showcase-staff-token-owner" : null);

	const headers = new Headers(
		init?.headers ?? (input instanceof Request ? input.headers : undefined),
	);
	if (!headers.has(denteClientVersionHeaderName)) {
		headers.set(denteClientVersionHeaderName, resolveDenteClientVersion());
	}
	if (clinicToken && !headers.has(CLINIC_TOKEN_HEADER)) {
		headers.set(CLINIC_TOKEN_HEADER, clinicToken);
	}
	if (staffToken && !headers.has(STAFF_TOKEN_HEADER)) {
		headers.set(STAFF_TOKEN_HEADER, staffToken);
	}

	// Строгий приоритет staffToken || clinicToken в Authorization
	const bearerToken = staffToken || clinicToken;
	if (bearerToken) {
		const currentAuth = headers.get("authorization");
		if (
			!currentAuth ||
			(staffToken && clinicToken && currentAuth === `Bearer ${clinicToken}`)
		) {
			headers.set("Authorization", `Bearer ${bearerToken}`);
		}
	}

	// Стабильный UUIDv7 Idempotency-Key (переиспользуется на всех ретраях)
	let mutationIdempotencyKey: string | undefined;
	if (
		method === "POST" ||
		method === "PUT" ||
		method === "PATCH" ||
		method === "DELETE"
	) {
		mutationIdempotencyKey = ensureStableMutationIdempotencyKey(headers, init);
	}

	const rewritten = rewriteRelativeApiInput(input, rawUrl, headers);
	const externalSignal =
		init?.signal ?? (input instanceof Request ? input.signal : undefined);
	const { signal, cleanup } = createCombinedAbortSignal(
		externalSignal,
		DEFAULT_API_FETCH_TIMEOUT_MS,
	);

	try {
		const requestInit: RequestInit = {
			...(init ?? {}),
			headers,
			signal,
		};
		const response = await resilientFetch(rewritten.nextInput, requestInit, {
			fetchFn: originalFetch,
			...(mutationIdempotencyKey !== undefined
				? { idempotencyKey: mutationIdempotencyKey }
				: {}),
		});
		// 08W-B: если смонтирован ReauthOverlay, не сносим экран и черновик — поднимаем модалку
		// переавторизации (одну на все параллельные 401), обновляем staffToken и 1 раз повторяем запрос для того же сотрудника.
		// Фоновые polling-запросы не должны зацикливать модалку.
		if (
			response.status === 401 &&
			!init?.keepalive &&
			!useDemoFallback &&
			staffToken &&
			registeredReauthHandler &&
			!isBackgroundPollRequest(rawUrl, headers)
		) {
			if (!inFlightReauthPromise) {
				safeLocalStorageRemoveItem(STAFF_TOKEN_STORAGE_KEY);
				cachedStaffToken = null;
				emitClinicEvent("auth:session-expired", {
					rawUrl,
					method,
					reason: "session_expired_401",
				});
				const activeHandler = registeredReauthHandler;
				inFlightReauthPromise = activeHandler({
					prevStaffToken: staffToken,
					rawUrl,
					method,
				}).finally(() => {
					inFlightReauthPromise = null;
				});
			}
			const reauthOutcome = await inFlightReauthPromise;
			if (reauthOutcome.outcome === "reauthed_same_user" && reauthOutcome.staffToken.trim()) {
				const retryHeaders = new Headers(headers);
				retryHeaders.set(STAFF_TOKEN_HEADER, reauthOutcome.staffToken);
				retryHeaders.set("Authorization", `Bearer ${reauthOutcome.staffToken}`);
				const retryRewritten = rewriteRelativeApiInput(input, rawUrl, retryHeaders);
				return resilientFetch(
					retryRewritten.nextInput,
					{
						...(init ?? {}),
						headers: retryHeaders,
						signal,
					},
					{
						fetchFn: originalFetch,
						...(mutationIdempotencyKey !== undefined
							? { idempotencyKey: mutationIdempotencyKey }
							: {}),
					},
				);
			}
			if (reauthOutcome.outcome === "cancelled") {
				purgeStaleAuthCredentialsOn401(staffToken, clinicToken);
			}
			// При outcome === "switched_user" НЕ повторяем чужую мутацию под новым сотрудником!
			return response;
		}
		// S10: 401 при живой сессии (без ReauthOverlay) — чистим протухшие креды однократно (без петли).
		if (response.status === 401 && !useDemoFallback) {
			purgeStaleAuthCredentialsOn401(staffToken, clinicToken);
		}
		return response;
	} finally {
		cleanup();
	}
}

export async function apiAuthFetch(
	input: RequestInfo | URL,
	init?: RequestInit,
): Promise<Response> {
	const baseFetch =
		capturedNativeFetch ??
		(typeof window !== "undefined" && typeof window.fetch === "function"
			? window.fetch.bind(window)
			: globalThis.fetch.bind(globalThis));
	return executeApiAuthFetch(baseFetch, input, init);
}

export function installApiAuthFetch(): void {
	if (typeof window === "undefined") return;
	const globalWindow = window as Window & DenteAuthWindow;
	if (globalWindow[INSTALLED_FLAG]) return;
	globalWindow[INSTALLED_FLAG] = true;

	initAuthAndOriginCache();

	const originalFetch = window.fetch
		? window.fetch.bind(window)
		: globalThis.fetch.bind(globalThis);
	capturedNativeFetch = originalFetch;

	window.fetch = async (
		input: RequestInfo | URL,
		init?: RequestInit,
	): Promise<Response> => executeApiAuthFetch(originalFetch, input, init);
}

/**
 * Типизированный транспортный помощник поверх fetch + unwrapApiEnvelope + валидатор.
 * Гарантирует проверку res.ok и отсутствие слепых кастов.
 */
export async function fetchApiJson<T>(
	input: RequestInfo | URL,
	validator: JsonValidator<T>,
	init?: RequestInit,
	fallbackMessage = "Ошибка выполнения запроса к API",
): Promise<T> {
	const fetchImpl =
		typeof window !== "undefined" && typeof window.fetch === "function"
			? window.fetch.bind(window)
			: globalThis.fetch;
	const { signal, cleanup } = createCombinedAbortSignal(
		init?.signal,
		DEFAULT_API_FETCH_TIMEOUT_MS,
	);
	try {
		const res = await fetchImpl(input, {
			...(init ?? {}),
			signal,
		});
		return await parseJsonEnvelope(res, validator, fallbackMessage);
	} finally {
		cleanup();
	}
}
