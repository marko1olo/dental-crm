import { isValidUuid } from "@dental/shared";
import { safeLocalStorageGetItem } from "../../../lib/safeLocalStorage";
import { clientLogger } from "../../../services/logging/clientLogger";

export function resolveBookingOrganizationId(
	contextOrgId: string | null | undefined,
): string | null {
	if (typeof window !== "undefined") {
		const searchParams = new URLSearchParams(window.location.search || "");
		const fromSearch = searchParams.get("organizationId") || searchParams.get("org");
		if (fromSearch && isValidUuid(fromSearch)) return fromSearch;

		const hash = window.location.hash || "";
		const qIdx = hash.indexOf("?");
		if (qIdx >= 0) {
			const hashParams = new URLSearchParams(hash.slice(qIdx + 1));
			const fromHash = hashParams.get("organizationId") || hashParams.get("org");
			if (fromHash && isValidUuid(fromHash)) return fromHash;
		}
	}

	if (contextOrgId && isValidUuid(contextOrgId)) return contextOrgId;

	try {
		const cachedUser =
			safeLocalStorageGetItem("dente_cached_active_staff_user") ||
			safeLocalStorageGetItem("dental-crm:active-user:v1");
		if (cachedUser) {
			const parsed: unknown = JSON.parse(cachedUser);
			if (
				typeof parsed === "object" &&
				parsed !== null &&
				"organizationId" in parsed &&
				typeof parsed.organizationId === "string" &&
				isValidUuid(parsed.organizationId)
			) {
				return parsed.organizationId;
			}
		}
		const storedOrgId = safeLocalStorageGetItem("dente_organization_id");
		if (storedOrgId && isValidUuid(storedOrgId)) return storedOrgId;
	} catch (storageErr: unknown) {
		clientLogger.warn("[bookingEmbedDispatchUtils] Failed to read organizationId from localStorage", storageErr);
		return null;
	}
	return null;
}

export interface BookingReceiptData {
	bookingId: string;
	referenceNumber: string;
	status: "CONFIRMED" | "PENDING_RESERVATION";
	isNightMode: boolean;
	message: string;
	doctorName: string;
	specialty?: string | undefined;
	date: string;
	time: string;
	morningConfirmTime?: string | undefined;
	clinicAddress?: string | undefined;
	patientName: string;
	patientPhone: string;
	createdAt: string;
}

interface TelegramUser {
	id?: number | undefined;
	first_name?: string | undefined;
	username?: string | undefined;
}

interface TelegramWebApp {
	ready?: (() => void) | undefined;
	expand?: (() => void) | undefined;
	initDataUnsafe?: {
		user?: TelegramUser | undefined;
	} | undefined;
}

type WindowWithTelegram = Window & {
	Telegram?: {
		WebApp?: TelegramWebApp | undefined;
	} | undefined;
};

/**
 * Detects Telegram Mini App environment
 */
export function detectTelegramWebApp(): {
	isTelegram: boolean;
	user?: { id: number; firstName: string; username?: string | undefined } | undefined;
} {
	if (typeof window === "undefined") {
		return { isTelegram: false };
	}
	const win: WindowWithTelegram = window;
	const tg = win.Telegram?.WebApp;
	if (tg) {
		tg.ready?.();
		tg.expand?.();
		const user = tg.initDataUnsafe?.user;
		return {
			isTelegram: true,
			user:
				user && typeof user.id === "number" && typeof user.first_name === "string"
					? {
							id: user.id,
							firstName: user.first_name,
							username: user.username,
						}
					: undefined,
		};
	}
	return { isTelegram: false };
}

function normalizeSafeParentOrigin(rawCandidate: string | null | undefined): string | null {
	const trimmed = rawCandidate?.trim() ?? "";
	if (!trimmed || trimmed === "*" || trimmed === "null") {
		return null;
	}
	if (typeof URL.canParse === "function" && !URL.canParse(trimmed)) {
		return null;
	}
	try {
		const parsed = new URL(trimmed);
		const isHttps = parsed.protocol === "https:";
		const isLocalHttp =
			parsed.protocol === "http:" &&
			(parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
		if (!isHttps && !isLocalHttp) {
			return null;
		}
		if (parsed.hostname.includes("*")) {
			return null;
		}
		return parsed.origin;
	} catch (err: unknown) {
		clientLogger.warn("[publicBookingEngine] Invalid embed parent origin URL", err);
		return null;
	}
}

function normalizeAllowedParentOrigins(
	allowedOrigins: readonly string[] | undefined,
): Set<string> | null {
	if (allowedOrigins === undefined) return null;
	const normalized = new Set<string>();
	for (const candidate of allowedOrigins) {
		const origin = normalizeSafeParentOrigin(candidate);
		if (origin) normalized.add(origin);
	}
	return normalized;
}

function readParentOriginFromWindowLocation(): string | null {
	if (typeof window === "undefined" || !window.location) return null;
	const search = window.location.search ?? "";
	if (search) {
		const queryOrigin = new URLSearchParams(search).get("parentOrigin");
		const safe = normalizeSafeParentOrigin(queryOrigin);
		if (safe) return safe;
	}
	const hash = window.location.hash ?? "";
	const qIdx = hash.indexOf("?");
	if (qIdx >= 0) {
		const hashOrigin = new URLSearchParams(hash.slice(qIdx + 1)).get("parentOrigin");
		const safe = normalizeSafeParentOrigin(hashOrigin);
		if (safe) return safe;
	}
	return null;
}

export function resolveEmbedParentOrigin(
	explicitTargetOrigin?: string | null,
	referrer?: string | null,
	allowedOrigins?: readonly string[] | undefined,
): string | null {
	const allowlist = normalizeAllowedParentOrigins(allowedOrigins);
	const accept = (origin: string | null): string | null => {
		if (!origin) return null;
		if (allowlist !== null && !allowlist.has(origin)) return null;
		return origin;
	};

	const explicit = accept(normalizeSafeParentOrigin(explicitTargetOrigin));
	if (explicit) return explicit;
	if (referrer === undefined) {
		const fromQuery = accept(readParentOriginFromWindowLocation());
		if (fromQuery) return fromQuery;
	}
	const docReferrer =
		referrer !== undefined
			? referrer
			: typeof document !== "undefined"
				? document.referrer
				: "";
	return accept(normalizeSafeParentOrigin(docReferrer));
}

/**
 * Dispatches postMessage event to a verified parent frame origin (never wildcard "*").
 */
export function dispatchBookingCompletedMessage(
	data: BookingReceiptData,
	options?: {
		readonly targetOrigin?: string | null | undefined;
		readonly allowedOrigins?: readonly string[] | undefined;
	},
): boolean {
	if (typeof window === "undefined" || !window.parent || window.parent === window) {
		return false;
	}
	const targetOrigin = resolveEmbedParentOrigin(
		options?.targetOrigin,
		undefined,
		options?.allowedOrigins,
	);
	if (!targetOrigin) {
		clientLogger.warn(
			"[publicBookingEngine] Skipping DENTE_BOOKING_COMPLETED postMessage: explicit targetOrigin or safe referrer is unavailable",
		);
		return false;
	}
	try {
		window.parent.postMessage(
			{
				type: "DENTE_BOOKING_COMPLETED",
				payload: data,
			},
			targetOrigin,
		);
		return true;
	} catch (err) {
		clientLogger.warn("[publicBookingEngine] postMessage dispatch failed:", err);
		return false;
	}
}

export interface EmbedMeasurableElement {
	readonly scrollHeight: number;
	getBoundingClientRect(): { readonly height: number };
}

/**
 * Observes embedded widget height via ResizeObserver (SSR-safe) and notifies only a verified parent origin.
 */
export function observeEmbedFrameHeight(options?: {
	readonly element?: (HTMLElement & EmbedMeasurableElement) | EmbedMeasurableElement | null | undefined;
	readonly targetOrigin?: string | null | undefined;
	readonly allowedOrigins?: readonly string[] | undefined;
}): () => void {
	if (
		typeof window === "undefined" ||
		typeof document === "undefined" ||
		!window.parent ||
		window.parent === window ||
		typeof ResizeObserver === "undefined"
	) {
		return () => {};
	}
	const targetOrigin = resolveEmbedParentOrigin(
		options?.targetOrigin,
		undefined,
		options?.allowedOrigins,
	);
	if (!targetOrigin) {
		clientLogger.warn(
			"[publicBookingEngine] Skipping ResizeObserver auto-height: explicit targetOrigin or safe referrer is unavailable",
		);
		return () => {};
	}
	const targetEl = options?.element ?? document.documentElement;
	let lastHeight = -1;
	let disposed = false;
	const emitHeight = () => {
		if (disposed) return;
		const rawHeight = Math.max(
			targetEl.scrollHeight,
			Math.round(targetEl.getBoundingClientRect().height),
		);
		if (!Number.isFinite(rawHeight) || rawHeight <= 0 || rawHeight === lastHeight) {
			return;
		}
		lastHeight = rawHeight;
		try {
			window.parent.postMessage(
				{
					type: "DENTE_EMBED_RESIZE",
					height: rawHeight,
				},
				targetOrigin,
			);
		} catch (err) {
			clientLogger.warn("[publicBookingEngine] ResizeObserver postMessage failed:", err);
		}
	};
	const observer = new ResizeObserver(emitHeight);
	if (typeof Element !== "undefined" && targetEl instanceof Element) {
		observer.observe(targetEl);
	} else {
		Reflect.apply(observer.observe, observer, [targetEl]);
	}
	emitHeight();
	return () => {
		disposed = true;
		observer.disconnect();
	};
}
