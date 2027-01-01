/**
 * DENTE CRM — Capacitor `appUrlOpen` & Cold-Start Deep Link Listener (A40-23, Layer 3)
 *
 * Bridges incoming `dente://` and same-origin `http(s)://` app links from Capacitor v8
 * (`@capacitor/app`) into the canonical `routeResolver` + `modalOrchestratorStore` surface.
 *
 * Security invariants:
 * - Rejects `javascript:`, `data:`, `blob:`, `file:`, `vbscript:`, userinfo (`user:pass@`),
 *   control characters, oversized URLs, and cross-origin `http(s)://` links (zero open-redirect).
 * - Validates entity identifiers against a strict safe token charset (`^[A-Za-z0-9_-]{1,128}$`).
 * - Deduplicates repeated `appUrlOpen` / `getLaunchUrl` events during Android cold start.
 * - Clean no-op in Web browsers and Node/SSR where Capacitor native runtime is absent.
 * - Properly removes listeners on dispose (StrictMode double-mount safe).
 */

import type { PrimaryWorkspaceView, WorkspaceOverlayStudio } from "@dental/shared";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { buildClinicHashUrl } from "../../router/routeResolver";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import { logger } from "../../utils/logger";
import { loadCapacitorApp } from "./capacitorPlugins";
import { isNativePlatform } from "./platform";
import { parseDenteDeepLink } from "./shareAndDeepLinkBridge";

const MAX_DEEP_LINK_LENGTH = 2048;
const DEFAULT_DEDUP_WINDOW_MS = 2000;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const SAFE_ENTITY_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export interface ResolvedDeepLinkTarget {
	readonly action:
		| "open-visit"
		| "open-patient"
		| "open-invoice"
		| "open-tax-cert"
		| "open-sanpin";
	readonly view: PrimaryWorkspaceView;
	readonly studio: WorkspaceOverlayStudio["kind"];
	readonly hashUrl: string;
}

export interface DeepLinkListenerHandle {
	readonly dispose: () => void;
}

export interface DeepLinkAppPluginLike {
	addListener?: (
		event: "appUrlOpen",
		callback: (data: { url?: string | undefined }) => void,
	) =>
		| { remove: () => void | Promise<void> }
		| Promise<{ remove: () => void | Promise<void> }>;
	getLaunchUrl?: () => Promise<{ url?: string | undefined } | undefined>;
}

export interface AttachDenteDeepLinkListenerOptions {
	readonly onNavigate?: ((target: ResolvedDeepLinkTarget) => void) | undefined;
	readonly dedupWindowMs?: number | undefined;
	readonly now?: (() => number) | undefined;
	readonly currentOrigin?: string | null | undefined;
	readonly appPlugin?: DeepLinkAppPluginLike | null | undefined;
	readonly forceAttach?: boolean | undefined;
}

function validateSafeEntityId(raw: string | undefined): { ok: true; value: string | undefined } | { ok: false } {
	if (raw === undefined || raw === "") {
		return { ok: true, value: undefined };
	}
	const trimmed = raw.trim();
	if (!SAFE_ENTITY_ID_RE.test(trimmed)) {
		return { ok: false };
	}
	return { ok: true, value: trimmed };
}

function hasAuthorityUserInfo(rawUrl: string): boolean {
	const schemeEnd = rawUrl.indexOf("://");
	if (schemeEnd === -1) return false;
	const rest = rawUrl.slice(schemeEnd + 3);
	const boundaryMatch = /[/?#]/.exec(rest);
	const authority = boundaryMatch ? rest.slice(0, boundaryMatch.index) : rest;
	return authority.includes("@");
}

function isAllowedSchemeAndOrigin(
	trimmed: string,
	currentOrigin: string | null | undefined,
): boolean {
	const lower = trimmed.toLowerCase();
	if (lower.startsWith("dente://")) {
		return !hasAuthorityUserInfo(trimmed);
	}
	if (lower.startsWith("http://") || lower.startsWith("https://")) {
		if (!currentOrigin || typeof currentOrigin !== "string" || currentOrigin === "null") {
			return false;
		}
		if (hasAuthorityUserInfo(trimmed)) {
			return false;
		}
		try {
			const parsed = new URL(trimmed);
			const expectedOrigin = new URL(currentOrigin).origin;
			return parsed.origin === expectedOrigin;
		} catch (err: unknown) {
			logger.warn("[DeepLinkListener] Rejected malformed URL origin check:", err);
			return false;
		}
	}
	return false;
}

/**
 * Validates and converts an incoming app deep link into a safe canonical workspace hash URL.
 * Returns `null` for malformed, unsupported, cross-origin, or dangerous URLs.
 */
export function resolveDeepLinkNavigationTarget(
	rawUrl: string,
	currentOrigin?: string | null,
): ResolvedDeepLinkTarget | null {
	if (typeof rawUrl !== "string") return null;
	const trimmed = rawUrl.trim();
	if (!trimmed || trimmed.length > MAX_DEEP_LINK_LENGTH) return null;
	if (CONTROL_CHAR_RE.test(trimmed)) return null;

	const effectiveOrigin =
		currentOrigin !== undefined
			? currentOrigin
			: typeof window !== "undefined" && window.location?.origin
				? window.location.origin
				: null;

	if (!isAllowedSchemeAndOrigin(trimmed, effectiveOrigin)) {
		return null;
	}

	const parsed = parseDenteDeepLink(trimmed);
	if (!parsed || parsed.action === "unknown") {
		return null;
	}

	const patientIdCheck = validateSafeEntityId(parsed.patientId);
	const visitIdCheck = validateSafeEntityId(parsed.visitId);
	const invoiceIdCheck = validateSafeEntityId(parsed.invoiceId);
	if (!patientIdCheck.ok || !visitIdCheck.ok || !invoiceIdCheck.ok) {
		logger.warn("[DeepLinkListener] Rejected deep link with invalid entity identifier");
		return null;
	}

	switch (parsed.action) {
		case "open-visit":
			return {
				action: "open-visit",
				view: "visit",
				studio: "emr_record",
				hashUrl: buildClinicHashUrl({
					view: "visit",
					studio: "emr_record",
					entityId: patientIdCheck.value,
					visitId: visitIdCheck.value,
				}),
			};
		case "open-patient":
			return {
				action: "open-patient",
				view: "patients",
				studio: "patient_card",
				hashUrl: buildClinicHashUrl({
					view: "patients",
					studio: "patient_card",
					entityId: patientIdCheck.value,
				}),
			};
		case "open-invoice":
			return {
				action: "open-invoice",
				view: "finance",
				studio: "cashbox",
				hashUrl: buildClinicHashUrl({
					view: "finance",
					studio: "cashbox",
					entityId: patientIdCheck.value,
					invoiceId: invoiceIdCheck.value,
				}),
			};
		case "open-tax-cert":
			return {
				action: "open-tax-cert",
				view: "documents",
				studio: "egisz_certificates",
				hashUrl: buildClinicHashUrl({
					view: "documents",
					studio: "egisz_certificates",
					entityId: patientIdCheck.value,
					studioParams: { section: "tax_deduction" },
				}),
			};
		case "open-sanpin":
			return {
				action: "open-sanpin",
				view: "warehouse",
				studio: "sanpin",
				hashUrl: buildClinicHashUrl({
					view: "warehouse",
					studio: "sanpin",
				}),
			};
	}
}

function navigateToDeepLinkTarget(target: ResolvedDeepLinkTarget): void {
	if (typeof window === "undefined" || !window.location) return;
	navigateClinicHash(target.hashUrl);
	useModalOrchestratorStore.getState().syncFromLocation();
}

/**
 * Attaches an idempotent, cleanup-safe listener for Capacitor `appUrlOpen` and cold-start `getLaunchUrl`.
 * Returns a no-op handle in SSR and non-native Web browsers.
 */
export function attachDenteDeepLinkListener(
	options: AttachDenteDeepLinkListenerOptions = {},
): DeepLinkListenerHandle {
	const hasWindow = typeof window !== "undefined";
	if (!hasWindow && !options.appPlugin) {
		return { dispose: () => {} };
	}

	const injectedPlugin = options.appPlugin;
	const windowAppPlugin = hasWindow ? window.Capacitor?.Plugins?.App : undefined;
	const shouldUseDynamicLoader =
		!injectedPlugin && !windowAppPlugin?.addListener && (options.forceAttach === true || isNativePlatform());

	if (!injectedPlugin && !windowAppPlugin?.addListener && !shouldUseDynamicLoader) {
		return { dispose: () => {} };
	}

	const dedupWindowMs = options.dedupWindowMs ?? DEFAULT_DEDUP_WINDOW_MS;
	const nowFn = options.now ?? (() => Date.now());
	const onNavigate = options.onNavigate ?? navigateToDeepLinkTarget;
	let disposed = false;
	let lastHandledUrl: string | null = null;
	let lastHandledAtMs = 0;
	let listenerHandle: { remove: () => void | Promise<void> } | undefined;

	const handleIncomingUrl = (rawUrl: string | undefined) => {
		if (disposed || typeof rawUrl !== "string") return;
		const trimmed = rawUrl.trim();
		if (!trimmed) return;

		const nowMs = nowFn();
		if (lastHandledUrl === trimmed && nowMs - lastHandledAtMs < dedupWindowMs) {
			return;
		}

		const target = resolveDeepLinkNavigationTarget(trimmed, options.currentOrigin);
		if (!target) {
			logger.warn("[DeepLinkListener] Ignored disallowed or unsupported deep link");
			return;
		}

		lastHandledUrl = trimmed;
		lastHandledAtMs = nowMs;
		onNavigate(target);
	};

	const bindPlugin = async (plugin: DeepLinkAppPluginLike) => {
		if (disposed || !plugin.addListener) return;
		try {
			const maybeHandle = plugin.addListener("appUrlOpen", (event) => {
				handleIncomingUrl(event?.url);
			});
			const resolvedHandle = await Promise.resolve(maybeHandle);
			if (disposed) {
				await Promise.resolve(resolvedHandle.remove());
				return;
			}
			listenerHandle = resolvedHandle;
		} catch (err: unknown) {
			logger.warn("[DeepLinkListener] Failed to attach appUrlOpen listener:", err);
			return;
		}

		if (plugin.getLaunchUrl && !disposed) {
			try {
				const launch = await plugin.getLaunchUrl();
				if (!disposed && launch?.url) {
					handleIncomingUrl(launch.url);
				}
			} catch (err: unknown) {
				logger.warn("[DeepLinkListener] Failed to read cold-start launch URL:", err);
			}
		}
	};

	const directPlugin = injectedPlugin ?? (windowAppPlugin?.addListener ? windowAppPlugin : undefined);
	if (directPlugin) {
		void bindPlugin(directPlugin);
	} else if (shouldUseDynamicLoader) {
		void loadCapacitorApp().then(async (App) => {
			if (!App || disposed) return;
			await bindPlugin(App);
		});
	}

	return {
		dispose: () => {
			if (disposed) return;
			disposed = true;
			const toRemove = listenerHandle;
			listenerHandle = undefined;
			if (toRemove) {
				try {
					const maybePromise = toRemove.remove();
					if (maybePromise && typeof maybePromise.then === "function") {
						void maybePromise.catch((err: unknown) => {
							logger.warn("[DeepLinkListener] Failed to remove appUrlOpen listener:", err);
						});
					}
				} catch (err: unknown) {
					logger.warn("[DeepLinkListener] Synchronous remove() failed:", err);
				}
			}
		},
	};
}
