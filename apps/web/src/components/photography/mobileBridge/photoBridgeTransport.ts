import type { PhotoBridgeTransportInfo } from "@dental/shared";
import { z } from "zod";
import {
	isPlainRecord,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../services/logging/clientLogger";

export type PhotoBridgeChannelKind = "lan" | "cloud_relay" | "offline";

export interface PhotoBridgeChannelDiagnostic {
	readonly channel: PhotoBridgeChannelKind;
	readonly labelRu: string;
	readonly detailRu: string;
	readonly activeOrigin: string;
	readonly transportInfo: PhotoBridgeTransportInfo | null;
	readonly errorMessage: string | null;
}

const transportInfoSchema = z.object({
	lanHttpsAvailable: z.boolean(),
	lanProbeOrigin: z.string().nullable(),
	cloudRelayOrigin: z.string().nullable(),
	s3PresignSupported: z.boolean(),
	raceCheckTimeoutMs: z.number(),
	caFingerprintSha256: z.string().nullable(),
});

async function probeOriginWithinMs(
	origin: string,
	timeoutMs: number,
	fetchImpl: typeof fetch,
): Promise<boolean> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const normalizedOrigin = origin.replace(/\/+$/, "");
		const res = await fetchImpl(`${normalizedOrigin}/api/photo-bridge/transport-info`, {
			method: "GET",
			signal: controller.signal,
		});
		return res.ok;
	} catch (err: unknown) {
		clientLogger.debug("[photoBridgeTransport] LAN probe failed/timed out", err, {
			module: "Photography",
			origin,
		});
		return false;
	} finally {
		clearTimeout(timer);
	}
}

export async function diagnosePhotoBridgeTransport(
	params: {
		readonly token?: string | null | undefined;
		readonly lan?: string | null | undefined;
		readonly sig?: string | null | undefined;
	} = {},
	fetchImpl: typeof fetch = fetch,
): Promise<PhotoBridgeChannelDiagnostic> {
	const qs = new URLSearchParams();
	if (params.token) qs.set("token", params.token);
	if (params.lan) qs.set("lan", params.lan);
	if (params.sig) qs.set("sig", params.sig);

	const query = qs.toString();
	const endpoint = query
		? `/api/photo-bridge/transport-info?${query}`
		: "/api/photo-bridge/transport-info";

	try {
		const res = await fetchImpl(endpoint, {
			method: "GET",
			headers: { Accept: "application/json" },
		});
		if (!res.ok) {
			const msg = await readApiErrorMessage(
				res,
				"Не удалось определить канал связи фото-моста",
			);
			return {
				channel: "offline",
				labelRu: "Связь временно недоступна",
				detailRu: msg,
				activeOrigin: "",
				transportInfo: null,
				errorMessage: msg,
			};
		}

		const raw: unknown = await res.json();
		const unwrapped = unwrapApiEnvelope(raw);
		const parsed = transportInfoSchema.safeParse(unwrapped);
		if (!parsed.success) {
			return {
				channel: "offline",
				labelRu: "Связь временно недоступна",
				detailRu: "Сервер вернул некорректные параметры канала",
				activeOrigin: "",
				transportInfo: null,
				errorMessage: "Сервер вернул некорректные параметры канала",
			};
		}

		const info = parsed.data;
		const raceMs = Math.min(1200, Math.max(200, info.raceCheckTimeoutMs || 600));

		if (info.lanHttpsAvailable && info.lanProbeOrigin) {
			const isLanReachable = await probeOriginWithinMs(
				info.lanProbeOrigin,
				raceMs,
				fetchImpl,
			);
			if (isLanReachable) {
				return {
					channel: "lan",
					labelRu: "Локальная Wi-Fi сеть клиники",
					detailRu: "Прямая передача снимков внутри сети клиники",
					activeOrigin: info.lanProbeOrigin.replace(/\/+$/, ""),
					transportInfo: info,
					errorMessage: null,
				};
			}
		}

		if (info.cloudRelayOrigin) {
			return {
				channel: "cloud_relay",
				labelRu: "Защищённый облачный канал",
				detailRu: "Резервная доставка снимков через облачный шлюз",
				activeOrigin: info.cloudRelayOrigin.replace(/\/+$/, ""),
				transportInfo: info,
				errorMessage: null,
			};
		}

		if (info.lanHttpsAvailable && info.lanProbeOrigin) {
			return {
				channel: "lan",
				labelRu: "Локальная Wi-Fi сеть клиники",
				detailRu: "Используется локальный адрес клиники",
				activeOrigin: info.lanProbeOrigin.replace(/\/+$/, ""),
				transportInfo: info,
				errorMessage: null,
			};
		}

		const currentOrigin =
			typeof window !== "undefined" && window.location?.origin
				? window.location.origin
				: "";

		return {
			channel: "cloud_relay",
			labelRu: "Защищённый облачный канал",
			detailRu: "Прямая передача через основной сервер клиники",
			activeOrigin: currentOrigin,
			transportInfo: info,
			errorMessage: null,
		};
	} catch (err: unknown) {
		const msg =
			err instanceof Error
				? err.message
				: "Ошибка диагностики канала фото-моста";
		clientLogger.warn("[photoBridgeTransport] Transport check failed", err, {
			module: "Photography",
		});
		return {
			channel: "offline",
			labelRu: "Связь временно недоступна",
			detailRu: msg,
			activeOrigin: "",
			transportInfo: null,
			errorMessage: msg,
		};
	}
}

export function extractPhotoBridgeParamsFromLocation(): {
	readonly token: string;
	readonly lan: string | null;
	readonly sig: string | null;
} {
	if (typeof window === "undefined") {
		return { token: "", lan: null, sig: null };
	}
	const hash = window.location.hash || "";
	const queryPart = hash.includes("?") ? hash.slice(hash.indexOf("?")) : window.location.search;
	const params = new URLSearchParams(queryPart);
	const searchParams = new URLSearchParams(window.location.search);

	const token =
		params.get("token") ||
		searchParams.get("token") ||
		searchParams.get("photoBridgeToken") ||
		"";
	const lan = params.get("lan") || searchParams.get("lan");
	const sig = params.get("sig") || searchParams.get("sig");

	return { token, lan, sig };
}

export function parsePhotoBridgeSessionCreateResponse(raw: unknown): {
	readonly token: string;
	readonly expiresAt: number;
	readonly qrPayloadUrl: string | null;
	readonly lanProbeOrigin: string | null;
	readonly cloudRelayOrigin: string | null;
} | null {
	if (!isPlainRecord(raw)) return null;
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : raw;
	if (typeof obj.token !== "string" || !obj.token) return null;
	const expiresAt =
		typeof obj.expiresAt === "number" && Number.isFinite(obj.expiresAt)
			? obj.expiresAt
			: Date.now() + 15 * 60 * 1000;
	return {
		token: obj.token,
		expiresAt,
		qrPayloadUrl: typeof obj.qrPayloadUrl === "string" ? obj.qrPayloadUrl : null,
		lanProbeOrigin:
			typeof obj.lanProbeOrigin === "string" ? obj.lanProbeOrigin : null,
		cloudRelayOrigin:
			typeof obj.cloudRelayOrigin === "string" ? obj.cloudRelayOrigin : null,
	};
}
