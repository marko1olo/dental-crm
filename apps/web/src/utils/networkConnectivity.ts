/**
 * DENTE CRM — Network Connectivity & Health-Check RTT Monitor
 *
 * Детекция сетевых состояний:
 * - «🟢 Онлайн (Облако)»
 * - «🟡 Локальная сеть клиники (LAN/Wi-Fi)»
 * - «🟠 Автономный офлайн»
 *
 * Автоматический перехват online/offline событий и измерение задержки RTT.
 */

import { logger } from "./logger";

export type ConnectivityMode = "cloud_online" | "lan_online" | "reconnecting" | "offline";
export type RttQuality = "good" | "moderate" | "poor" | "offline";

/**
 * Определение цветовой градации качества задержки сети:
 * - 🟢 good: <= 100 мс (быстрый отклик)
 * - 🟡 moderate: 100..400 мс (умеренная задержка)
 * - 🔴 poor: > 400 мс (высокая задержка)
 * - offline: нет соединения (0 мс)
 */
export function getRttQuality(rttMs: number | null, isOnline: boolean): RttQuality {
	if (!isOnline || rttMs === null) return "offline";
	if (rttMs <= 100) return "good";
	if (rttMs <= 400) return "moderate";
	return "poor";
}

/**
 * Форматирование метки микро-индикатора:
 * - «Облако (15 мс)»
 * - «Локальный Wi-Fi (2 мс)»
 * - «Офлайн (0 мс)»
 */
export function formatRttLabel(mode: ConnectivityMode, rttMs: number | null): string {
	if (mode === "reconnecting") {
		return "Повторное подключение...";
	}
	if (mode === "offline" || rttMs === null) {
		return "Офлайн (0 мс)";
	}
	if (mode === "lan_online") {
		return `Локальный Wi-Fi (${rttMs} мс)`;
	}
	return `Облако (${rttMs} мс)`;
}

/**
 * Форматирование сетевого статуса кристально понятным русским языком для врачей и администраторов:
 * - 🟢 «Связь отличная (Облако онлайн)» / «Связь стабильная (Облако онлайн)»
 * - 🟡 «Работаем по локальной сети клиники (Wi-Fi)»
 * - 🟠 «Повторное подключение к серверу клиники...»
 * - 🔴 «Нет интернета. Все записи сохраняются на этот компьютер, ничего не пропадет!»
 */
export function formatHumanStatusText(mode: ConnectivityMode, rttMs: number | null): string {
	if (mode === "reconnecting") {
		return "Повторное подключение к серверу клиники...";
	}
	if (mode === "offline" || rttMs === null) {
		return "Нет интернета. Все записи сохраняются на этот компьютер, ничего не пропадет!";
	}
	if (mode === "lan_online") {
		return "Работаем по локальной сети клиники (Wi-Fi)";
	}
	if (rttMs <= 100) {
		return "Связь отличная (Облако онлайн)";
	}
	if (rttMs <= 400) {
		return "Связь стабильная (Облако онлайн)";
	}
	return "Медленный интернет (Облако онлайн)";
}

export interface NetworkState {
	mode: ConnectivityMode;
	label: string;
	badgeClass: "cloud" | "lan" | "offline";
	rttMs: number | null;
	lastCheckedAt: string | null;
	isOnline: boolean;
	isLan: boolean;
}

export function pluralizeOperations(count: number): string {
	const abs = Math.abs(count) % 100;
	const num = abs % 10;
	if (abs > 10 && abs < 20) return `${count} операций`;
	if (num > 1 && num < 5) return `${count} операции`;
	if (num === 1) return `${count} операция`;
	return `${count} операций`;
}

export function pluralizeChanges(count: number): string {
	return pluralizeOperations(count);
}

export const NETWORK_STATE_LABELS: Record<ConnectivityMode, string> = {
	cloud_online: "В сети (Облако DENTE)",
	lan_online: "Локальная сеть клиники (Wi-Fi)",
	reconnecting: "Повторное подключение...",
	offline: "Офлайн-режим • Данные сохранены в памяти",
};

export function getNetworkSyncStatusLabel(options: {
	mode: ConnectivityMode;
	isSyncing?: boolean | undefined;
	pendingCount?: number | undefined;
	rttMs?: number | null | undefined;
}): string {
	const { mode, isSyncing = false, pendingCount = 0, rttMs = null } = options;

	if (isSyncing) {
		return pendingCount > 0
			? `Синхронизация... (${pluralizeOperations(pendingCount)} в очереди)`
			: "Синхронизация...";
	}

	if (mode === "reconnecting") {
		return pendingCount > 0
			? `Повторное подключение... • В очереди ${pluralizeOperations(pendingCount)}`
			: "Повторное подключение...";
	}

	if (mode === "cloud_online") {
		return rttMs !== null ? `В сети (Облако DENTE) · ${rttMs} мс` : "В сети (Облако DENTE)";
	}

	if (mode === "lan_online") {
		const base = "Локальная сеть клиники (Wi-Fi)";
		const rttPart = rttMs !== null ? ` · ${rttMs} мс` : "";
		return pendingCount > 0
			? `${base}${rttPart} • В очереди ${pluralizeOperations(pendingCount)}`
			: `${base}${rttPart}`;
	}

	const baseOffline = "Офлайн-режим • Данные сохранены в памяти";
	return pendingCount > 0
		? `${baseOffline} • В очереди ${pluralizeOperations(pendingCount)}`
		: baseOffline;
}

export const INITIAL_NETWORK_STATE: NetworkState = {
	mode: "cloud_online",
	label: NETWORK_STATE_LABELS.cloud_online,
	badgeClass: "cloud",
	rttMs: null,
	lastCheckedAt: null,
	isOnline: true,
	isLan: false,
};


/**
 * Определение, является ли хост локальным или узлом локальной сети клиники
 */
export function isLocalOrLanHostname(hostname: string): boolean {
	const host = hostname.toLowerCase().trim();
	if (!host) return false;

	if (
		host === "localhost" ||
		host === "127.0.0.1" ||
		host === "::1" ||
		host === "[::1]" ||
		host.endsWith(".local") ||
		host.endsWith(".lan") ||
		host === "clinic.local"
	) {
		return true;
	}

	// 10.0.0.0 – 10.255.255.255
	if (host.startsWith("10.")) return true;

	// 192.168.0.0 – 192.168.255.255
	if (host.startsWith("192.168.")) return true;

	// 172.16.0.0 – 172.31.255.255
	const match172 = host.match(/^172\.(\d+)\./);
	if (match172 && match172[1]) {
		const secondOctet = Number.parseInt(match172[1], 10);
		if (secondOctet >= 16 && secondOctet <= 31) {
			return true;
		}
	}

	return false;
}

export interface PingOptions {
	pingUrl?: string | undefined;
	timeoutMs?: number | undefined;
}

/**
 * Измерение Round-Trip Time (RTT) пинга к API
 */
export async function measureNetworkRtt(
	options: PingOptions = {},
): Promise<{ ok: boolean; rttMs: number | null }> {
	const pingUrl = options.pingUrl || "/api/health";
	const timeoutMs = options.timeoutMs || 4000;

	if (typeof window === "undefined" || typeof fetch !== "function") {
		return { ok: true, rttMs: 1 };
	}

	const start = typeof performance !== "undefined" ? performance.now() : Date.now();

	try {
		const controller =
			typeof AbortController !== "undefined" ? new AbortController() : null;
		const timeoutId = controller
			? setTimeout(() => controller.abort(), timeoutMs)
			: null;

		const init: RequestInit = {
			method: "HEAD",
			cache: "no-store",
			headers: { "x-dente-ping": "rtt-probe" },
			signal: controller ? controller.signal : null,
		};

		let response: Response;
		try {
			response = await fetch(pingUrl, init);
		} catch (headErr) {
			logger.debug("[NetworkConnectivity] HEAD ping failed, falling back to GET", headErr);
			// If HEAD is not supported, try GET with light headers
			const getInit: RequestInit = {
				method: "GET",
				cache: "no-store",
				headers: { "x-dente-ping": "rtt-probe" },
				signal: controller ? controller.signal : null,
			};
			response = await fetch(pingUrl, getInit);
		}

		if (timeoutId) clearTimeout(timeoutId);

		const end = typeof performance !== "undefined" ? performance.now() : Date.now();
		const rttMs = Math.max(1, Math.round(end - start));

		return {
			ok: response.ok || response.status < 500,
			rttMs,
		};
	} catch (err) {
		logger.debug("[NetworkConnectivity] Ping failed", err);
		return { ok: false, rttMs: null };
	}
}

/**
 * Полное определение текущего сетевого состояния
 */
export async function determineNetworkConnectivity(
	options: PingOptions = {},
): Promise<NetworkState> {
	const nowIso = new Date().toISOString();

	const currentHost =
		typeof window !== "undefined" && window.location
			? window.location.hostname
			: "localhost";

	const isLan = isLocalOrLanHostname(currentHost);

	// 1. Быстрая проверка браузерного флага offline.
	// Внимание (Мандат 8n): если хост локальный или узел LAN клиники (localhost, 192.168.x.x, 10.x.x.x),
	// браузер может сообщать navigator.onLine === false при отключении внешнего провайдера (WAN),
	// но сервер в локальной сети клиники полностью доступен. Поэтому для LAN пробуем пинг перед объявлением офлайна!
	if (typeof navigator !== "undefined" && navigator.onLine === false && !isLan) {
		return {
			mode: "offline",
			label: NETWORK_STATE_LABELS.offline,
			badgeClass: "offline",
			rttMs: null,
			lastCheckedAt: nowIso,
			isOnline: false,
			isLan: false,
		};
	}

	// 2. Пинг сервера и замер задержки RTT
	const pingResult = await measureNetworkRtt(options);

	if (!pingResult.ok) {
		return {
			mode: "offline",
			label: NETWORK_STATE_LABELS.offline,
			badgeClass: "offline",
			rttMs: null,
			lastCheckedAt: nowIso,
			isOnline: false,
			isLan: false,
		};
	}

	// 3. Классификация LAN vs Cloud
	const mode: ConnectivityMode = isLan ? "lan_online" : "cloud_online";

	return {
		mode,
		label: NETWORK_STATE_LABELS[mode],
		badgeClass: isLan ? "lan" : "cloud",
		rttMs: pingResult.rttMs,
		lastCheckedAt: nowIso,
		isOnline: true,
		isLan,
	};
}

/**
 * Создание реактивного монитора сети с подпиской на события и периодическим опросом
 */
export function createNetworkMonitor(
	callback: (state: NetworkState) => void,
	intervalMs: number = 30000,
	options: PingOptions = {},
): () => void {
	let timerId: ReturnType<typeof setInterval> | null = null;
	let disposed = false;

	const runCheck = async () => {
		if (disposed) return;
		try {
			const state = await determineNetworkConnectivity(options);
			if (!disposed) callback(state);
		} catch (err) {
			logger.error("[NetworkMonitor] Check error", err);
		}
	};

	const onOnline = () => {
		void runCheck();
	};

	const onOffline = () => {
		if (!disposed) {
			callback({
				mode: "offline",
				label: NETWORK_STATE_LABELS.offline,
				badgeClass: "offline",
				rttMs: null,
				lastCheckedAt: new Date().toISOString(),
				isOnline: false,
				isLan: false,
			});
		}
	};

	const onVisibilityChange = () => {
		if (
			typeof document !== "undefined" &&
			document.visibilityState === "visible"
		) {
			void runCheck();
		}
	};

	if (typeof window !== "undefined") {
		window.addEventListener("online", onOnline);
		window.addEventListener("offline", onOffline);
		if (typeof document !== "undefined") {
			document.addEventListener("visibilitychange", onVisibilityChange);
		}
	}

	// Первичный запуск
	void runCheck();

	// Периодический пинг
	if (intervalMs > 0) {
		timerId = setInterval(() => {
			if (typeof document !== "undefined" && document.hidden) {
				return; // Пропускаем проверку сети при скрытой вкладке (сберегаем CPU и батарею)
			}
			void runCheck();
		}, intervalMs);
		if (typeof timerId === "object" && timerId !== null && "unref" in timerId && typeof timerId.unref === "function") {
			timerId.unref();
		}
	}

	return () => {
		disposed = true;
		if (timerId) clearInterval(timerId);
		if (typeof window !== "undefined") {
			window.removeEventListener("online", onOnline);
			window.removeEventListener("offline", onOffline);
			if (typeof document !== "undefined") {
				document.removeEventListener("visibilitychange", onVisibilityChange);
			}
		}
	};
}
