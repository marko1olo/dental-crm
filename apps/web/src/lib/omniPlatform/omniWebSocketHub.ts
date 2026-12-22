/**
 * DENTE CRM — Omni-Platform WebSocket Hub (Layer 2)
 *
 * Provides resilient WebSocket communication with exponential backoff, jitter,
 * token-based authentication frames, keepalive PING/PONG, and visibility/network reconnection.
 */

import { getCachedAuthTokens } from "../apiAuthFetch";
import { onClinicEvent } from "../clinicEventBus";
import { safeLocalStorageGetItem } from "../safeLocalStorage";
import { logger } from "../../utils/logger";
import type {
	OmniWebSocketOptions,
	OmniWebSocketClient,
} from "./types";

/**
 * Creates a resilient WebSocket connection with exponential backoff and jitter (Web Browser, Electron & PWA/APK).
 * Supports dynamic URL resolution on LAN/Cloud switches, first-frame token auth, PING/PONG keepalive, and online recovery.
 */
export function createOmniWebSocket(
	urlOrResolver: string | (() => string),
	options: OmniWebSocketOptions = {},
): OmniWebSocketClient {
	const baseMs = options.reconnectBaseMs ?? 1000;
	const maxMs = options.reconnectMaxMs ?? 30000;
	const pingInterval = options.pingIntervalMs ?? 25000;
	const resolveUrl = () =>
		(typeof urlOrResolver === "function" ? urlOrResolver() : urlOrResolver).trim();

	let socket: WebSocket | null = null;
	let activeSocketUrl = "";
	let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
	let pingTimer: ReturnType<typeof setInterval> | null = null;
	let attempts = 0;
	let explicitlyClosed = false;
	let connected = false;

	const connect = (forceUrlSwitch = false) => {
		if (typeof window === "undefined" || typeof WebSocket === "undefined") return;
		const resolvedUrl = resolveUrl();
		if (explicitlyClosed || !resolvedUrl) return;

		// Single-flight guard: avoid spawning zombie duplicate handshakes when online + visibility + appStateChange burst
		if (
			!forceUrlSwitch &&
			socket &&
			activeSocketUrl === resolvedUrl &&
			(socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN)
		) {
			return;
		}

		if (socket) {
			socket.onopen = null;
			socket.onmessage = null;
			socket.onerror = null;
			socket.onclose = null;
			try {
				socket.close();
			} catch (err: unknown) {
				logger.warn("[OmniPlatformAdapter] Error closing WebSocket on connect", err);
			}
			socket = null;
		}

		try {
			activeSocketUrl = resolvedUrl;
			socket = new WebSocket(resolvedUrl);
		} catch (err: unknown) {
			logger.warn("[OmniPlatformAdapter] Failed to construct WebSocket:", err);
			scheduleReconnect();
			return;
		}

		socket.onopen = () => {
			attempts = 0;
			connected = true;

			// Send authentication frame if tokens exist (staffToken strictly preferred over clinicToken)
			const cachedTokens = getCachedAuthTokens();
			const clinicToken = cachedTokens.clinicToken ?? safeLocalStorageGetItem("dente_clinic_token");
			const staffToken = cachedTokens.staffToken ?? safeLocalStorageGetItem("dente_staff_token");
			const token = staffToken || clinicToken;
			if (token) {
				try {
					socket?.send(
						JSON.stringify({
							type: "AUTH",
							payload: { token, clinicToken, staffToken },
						}),
					);
				} catch (err: unknown) {
					logger.warn("[OmniPlatformAdapter] Error sending AUTH frame over WebSocket", err);
				}
			}

			// Start ping keepalive
			if (pingInterval > 0) {
				pingTimer = setInterval(() => {
					if (typeof document !== "undefined" && document.hidden) return;
					if (socket?.readyState === WebSocket.OPEN) {
						socket.send("PING");
					}
				}, pingInterval);
			}

			options.onOpen?.();
		};

		socket.onmessage = (event) => {
			if (event.data === "PONG") return;
			try {
				const parsed = JSON.parse(event.data);
				if (parsed?.type === "AUTH_OK") return;
				options.onMessage?.(parsed);
			} catch (parseErr) {
				logger.debug("[OmniPlatformAdapter] Passing raw non-JSON WebSocket payload", parseErr);
				options.onMessage?.(event.data);
			}
		};

		socket.onerror = (e) => {
			options.onError?.(e);
		};

		socket.onclose = () => {
			connected = false;
			if (pingTimer) {
				clearInterval(pingTimer);
				pingTimer = null;
			}
			options.onClose?.();
			if (!explicitlyClosed) {
				scheduleReconnect();
			}
		};
	};

	const scheduleReconnect = () => {
		if (explicitlyClosed) return;
		// Skip reconnect polling while document is hidden to conserve CPU on low-spec laptops
		if (typeof document !== "undefined" && document.hidden) return;
		if (reconnectTimer) clearTimeout(reconnectTimer);

		// Full Jitter Exponential Backoff
		const exponential = Math.min(maxMs, baseMs * Math.pow(2, attempts));
		const factor = 0.5 + (Date.now() % 1000) / 2000;
		const delay = Math.max(100, Math.round(exponential * factor));
		attempts++;

		reconnectTimer = setTimeout(() => {
			connect();
		}, delay);
	};

	// Immediate reconnect when browser signals network online
	const handleOnline = () => {
		if (!connected && !explicitlyClosed) {
			attempts = 0;
			connect();
		}
	};

	// Reconnect or keepalive ping when user switches back to this tab
	const handleVisibilityChange = () => {
		if (typeof document === "undefined" || document.hidden) return;
		if (socket?.readyState === WebSocket.OPEN) {
			socket.send("PING");
		} else if (!connected && !explicitlyClosed) {
			attempts = 0;
			connect();
		}
	};

	const handleLanChanged = () => {
		if (explicitlyClosed) return;
		attempts = 0;
		connect(true);
	};

	const unsubDesktopOnline = onClinicEvent("desktop:network-online", handleOnline);
	const unsubLanChanged = onClinicEvent("lan:changed", handleLanChanged);

	if (typeof window !== "undefined") {
		window.addEventListener("online", handleOnline);
		if (typeof document !== "undefined") {
			document.addEventListener("visibilitychange", handleVisibilityChange);
		}
	}

	connect();

	return {
		get isConnected() {
			return connected && socket?.readyState === WebSocket.OPEN;
		},
		send(data: unknown): boolean {
			if (socket && socket.readyState === WebSocket.OPEN) {
				const payload = typeof data === "string" ? data : JSON.stringify(data);
				socket.send(payload);
				return true;
			}
			return false;
		},
		close() {
			explicitlyClosed = true;
			if (reconnectTimer) clearTimeout(reconnectTimer);
			if (pingTimer) clearInterval(pingTimer);
			unsubDesktopOnline();
			unsubLanChanged();
			if (typeof window !== "undefined") {
				window.removeEventListener("online", handleOnline);
				if (typeof document !== "undefined") {
					document.removeEventListener("visibilitychange", handleVisibilityChange);
				}
			}
			if (socket) {
				try {
					socket.close();
				} catch (err: unknown) {
					logger.warn("[OmniPlatformAdapter] Error closing WebSocket on disconnect", err);
				}
				socket = null;
			}
			connected = false;
		},
		reconnect() {
			explicitlyClosed = false;
			attempts = 0;
			connect(true);
		},
	};
}
