import {
	buildCanonicalLanHttpsOrigin,
	CANONICAL_LAN_HTTPS_PORT,
	generateUuidV7,
	isValidIpv4String,
	normalizeLanServerOrigin,
} from "@dental/shared";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { safeLocalStorageSetItem } from "../../../lib/safeLocalStorage";
import { logger } from "../../../utils/logger";
import type { DeviceRole } from "../lanQrEngine";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { copyToClinicClipboard } from "../../ui/CopyableValue";

export interface DiscoveredServerOption {
	readonly label: string;
	readonly origin: string;
	readonly fallbackIpOrigin?: string | undefined;
	readonly address?: string | undefined;
}

export interface DiscoverLanServerOptionsParams {
	readonly timeoutMs?: number | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface SubmitAutoJoinPinOptions {
	readonly fallbackOrigins?: readonly string[] | undefined;
	readonly timeoutMs?: number | undefined;
}

export interface SubmitAutoJoinPinResult {
	readonly ok: boolean;
	readonly message?: string | undefined;
	readonly resolvedOrigin?: string | undefined;
	readonly usedIpFallback?: boolean | undefined;
	readonly caTrusted?: boolean | undefined;
}

export function getClinicAuthHeaders(): Record<string, string> {
	return denteClinicalReadHeaders({ "Content-Type": "application/json" });
}

export function formatSecondsToTimer(totalSeconds: number): string {
	const m = Math.floor(Math.max(0, totalSeconds) / 60);
	const s = Math.max(0, totalSeconds) % 60;
	return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

export async function copyTextSafely(text: string): Promise<boolean> {
	return copyToClinicClipboard(text);
}

function buildDirectIpOrigin(address: string, httpsPort: number): string | undefined {
	const clean = address.trim();
	if (!isValidIpv4String(clean) || clean === "127.0.0.1") return undefined;
	const portSuffix = httpsPort === 443 ? "" : `:${httpsPort}`;
	return `https://${clean}${portSuffix}`;
}

async function fetchWithTimeout(
	url: string,
	init: RequestInit,
	timeoutMs: number,
	parentSignal?: AbortSignal,
): Promise<Response> {
	const controller = new AbortController();
	const onParentAbort = () => controller.abort(parentSignal?.reason);
	if (parentSignal) {
		if (parentSignal.aborted) {
			controller.abort(parentSignal.reason);
		} else {
			parentSignal.addEventListener("abort", onParentAbort, { once: true });
		}
	}
	const timer = setTimeout(() => controller.abort(), Math.max(250, timeoutMs));
	try {
		return await fetch(url, { ...init, signal: controller.signal });
	} finally {
		clearTimeout(timer);
		if (parentSignal) {
			parentSignal.removeEventListener("abort", onParentAbort);
		}
	}
}

export async function discoverLanServerOptions(
	params: DiscoverLanServerOptionsParams = {},
): Promise<DiscoveredServerOption[]> {
	const timeoutMs = Math.max(300, Math.min(5000, params.timeoutMs ?? 1800));
	const signal = params.signal;
	const found: DiscoveredServerOption[] = [];

	const addOption = (opt: DiscoveredServerOption) => {
		if (!opt.origin) return;
		if (!found.some((x) => x.origin === opt.origin)) {
			found.push(opt);
		}
	};

	// 1. Desktop Electron UDP :4101 LAN Beacon discovery (works on Windows without Bonjour/mDNS and pre-login)
	if (typeof window !== "undefined" && !signal?.aborted) {
		const desktopBridge = window.denteDesktopNative;
		if (desktopBridge && typeof desktopBridge.discoverLanServers === "function") {
			try {
				const udpRes = await desktopBridge.discoverLanServers({ timeoutMs: Math.min(timeoutMs, 1500) });
				const serversList = Array.isArray(udpRes?.servers) ? udpRes.servers : [];
				for (const item of serversList) {
					if (!isPlainRecord(item)) continue;
					const address = typeof item.address === "string" ? item.address.trim() : "";
					const httpsPort =
						typeof item.httpsPort === "number" && item.httpsPort > 0
							? item.httpsPort
							: CANONICAL_LAN_HTTPS_PORT;
					const rawServerName = typeof item.serverName === "string" && item.serverName.trim()
						? item.serverName.trim()
						: "";
					const serverName =
						rawServerName && !/DENTE (Dental CRM|Clinic) Server/i.test(rawServerName)
							? rawServerName
							: "Главный компьютер клиники";
					const ipUrl =
						typeof item.ipUrl === "string" && /^https:\/\//i.test(item.ipUrl)
							? item.ipUrl.replace(/\/+$/, "")
							: buildDirectIpOrigin(address, httpsPort);
					const mdnsUrl =
						typeof item.mdnsUrl === "string" && /^https:\/\//i.test(item.mdnsUrl)
							? item.mdnsUrl.replace(/\/+$/, "")
							: buildCanonicalLanHttpsOrigin({ port: httpsPort, preferLocalMdns: true });
					const preferredOrigin =
						typeof item.url === "string" && /^https:\/\//i.test(item.url)
							? item.url.replace(/\/+$/, "")
							: ipUrl || mdnsUrl;
					addOption({
						label: address ? `${serverName} (${address})` : serverName,
						origin: preferredOrigin,
						fallbackIpOrigin: ipUrl,
						address: address || undefined,
					});
				}
			} catch (err: unknown) {
				logger.debug("[lanConnectionHelpers] Desktop UDP LAN discovery fallback:", err);
			}
		}
	}

	if (signal?.aborted) return found;

	// 2. Authenticated local API LAN mesh discovery (mDNS + subnet probe)
	if (found.length === 0) {
		try {
			const res = await fetchWithTimeout(
				"/api/network/lan-mesh/discover",
				{ method: "POST", headers: getClinicAuthHeaders() },
				timeoutMs,
				signal,
			);
			if (res.ok) {
				const rawJson: unknown = await res.json();
				const rawData = isPlainRecord(rawJson) ? rawJson : {};
				const data = isPlainRecord(rawData.data) ? rawData.data : rawData;
				const mdnsServers = Array.isArray(data.mdnsServers) ? data.mdnsServers : [];
				for (const s of mdnsServers) {
					if (!isPlainRecord(s)) continue;
					const address = typeof s.address === "string" ? s.address : "";
					const httpsPort =
						typeof s.httpsPort === "number" && s.httpsPort > 0
							? s.httpsPort
							: CANONICAL_LAN_HTTPS_PORT;
					const clinicHexId = typeof s.clinicHexId === "string" ? s.clinicHexId : undefined;
					const serverName = typeof s.serverName === "string" && s.serverName ? s.serverName : "Сервер клиники DENTE";
					if (address) {
						const origin = buildCanonicalLanHttpsOrigin({
							ip: address,
							clinicHexId,
							port: httpsPort,
							preferLocalMdns: !clinicHexId,
						});
						addOption({
							label: `${serverName} (${address})`,
							origin,
							fallbackIpOrigin: buildDirectIpOrigin(address, httpsPort),
							address,
						});
					}
				}
				const endpoints = Array.isArray(data.discoveredEndpoints) ? data.discoveredEndpoints : [];
				for (const ep of endpoints) {
					if (typeof ep !== "string" || !ep) continue;
					const orig = normalizeLanServerOrigin(ep);
					addOption({ label: `Найден в сети клиники (${ep})`, origin: orig });
				}
			}
		} catch (err: unknown) {
			logger.debug("[lanConnectionHelpers] LAN mesh discover fallback to discovery summary:", err);
		}
	}

	if (signal?.aborted) return found;

	// 3. Public health discovery summary fallback
	if (found.length === 0) {
		try {
			const h = await fetchWithTimeout(
				"/api/health/discovery",
				{ cache: "no-store" },
				timeoutMs,
				signal,
			);
			if (h.ok) {
				const rawJson: unknown = await h.json();
				const rawD = isPlainRecord(rawJson) ? rawJson : {};
				const d = isPlainRecord(rawD.data) ? rawD.data : rawD;
				const primaryIp = typeof d.primaryIp === "string" ? d.primaryIp : "";
				const httpsPort =
					typeof d.httpsPort === "number" && d.httpsPort > 0
						? d.httpsPort
						: CANONICAL_LAN_HTTPS_PORT;
				const mdnsOrigin =
					typeof d.lanMdnsOrigin === "string" && /^https:\/\//i.test(d.lanMdnsOrigin)
						? d.lanMdnsOrigin
						: buildCanonicalLanHttpsOrigin({ port: httpsPort, preferLocalMdns: true });
				const rawServerName = typeof d.serverName === "string" && d.serverName ? d.serverName : "";
				const serverName =
					rawServerName && !/DENTE Dental CRM Server/i.test(rawServerName)
						? rawServerName
						: "Главный компьютер клиники";
				const fallbackIpOrigin = buildDirectIpOrigin(primaryIp, httpsPort);
				if (mdnsOrigin || fallbackIpOrigin) {
					addOption({
						label: primaryIp ? `${serverName} (${primaryIp})` : serverName,
						origin: mdnsOrigin || fallbackIpOrigin || "",
						fallbackIpOrigin,
						address: primaryIp || undefined,
					});
				}
			}
		} catch (err: unknown) {
			logger.debug("[lanConnectionHelpers] Health discovery probe failed, manual fallback stays active:", err);
		}
	}
	return found;
}

export async function submitAutoJoinPin(
	serverAddress: string,
	pin: string,
	role: DeviceRole,
	options: SubmitAutoJoinPinOptions = {},
): Promise<SubmitAutoJoinPinResult> {
	const primaryOrigin = normalizeLanServerOrigin(serverAddress);
	const candidateOrigins: string[] = [primaryOrigin];
	for (const rawFallback of options.fallbackOrigins ?? []) {
		if (!rawFallback || !rawFallback.trim()) continue;
		const normalizedFallback = normalizeLanServerOrigin(rawFallback);
		if (!candidateOrigins.includes(normalizedFallback)) {
			candidateOrigins.push(normalizedFallback);
		}
	}

	const timeoutMs = Math.max(1000, Math.min(15_000, options.timeoutMs ?? 5000));
	let lastNetworkError: unknown = null;

	for (let idx = 0; idx < candidateOrigins.length; idx += 1) {
		const candidate = candidateOrigins[idx];
		if (!candidate) continue;
		try {
			const idem = generateUuidV7();
			const res = await fetchWithTimeout(
				`${candidate}/api/network/mesh/auto-join/verify`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json", "Idempotency-Key": idem },
					body: JSON.stringify({
						pin,
						role,
						clientName: role === "assistant" ? "Планшет ассистента" : "Планшет врача",
					}),
				},
				timeoutMs,
			);
			let rawJson: unknown = null;
			let parseDetail = "";
			try {
				rawJson = await res.json();
			} catch (parseErr: unknown) {
				logger.warn("[lanConnectionHelpers] Auto-join response JSON parse failed", parseErr);
				parseDetail = parseErr instanceof Error ? ` (${parseErr.message})` : "";
			}
			const rawRecord = isPlainRecord(rawJson) ? rawJson : null;
			const data = rawRecord && isPlainRecord(rawRecord.data) ? rawRecord.data : rawRecord;
			const joinObj = data && isPlainRecord(data.join) ? data.join : null;
			const clinicToken = data && typeof data.clinicToken === "string" ? data.clinicToken : undefined;
			const joinClinicToken = joinObj && typeof joinObj.clinicToken === "string" ? joinObj.clinicToken : undefined;
			const meshToken = joinObj && typeof joinObj.meshToken === "string" ? joinObj.meshToken : undefined;
			const caCertPem = data && typeof data.caCertPem === "string" ? data.caCertPem : undefined;
			const caFingerprintSha256 =
				data && typeof data.caFingerprintSha256 === "string" ? data.caFingerprintSha256 : undefined;
			const message = data && typeof data.message === "string" ? data.message : undefined;
			const token = clinicToken || joinClinicToken;
			if (!res.ok || !token) {
				return {
					ok: false,
					message:
						message ||
						`Ошибка подключения (${res.status})${parseDetail}. Проверьте 6-значный код и доступность главного компьютера в сети клиники.`,
				};
			}

			let caTrusted = false;
			if (
				caCertPem &&
				typeof window !== "undefined" &&
				window.denteDesktopNative &&
				typeof window.denteDesktopNative.trustLanCaCertificate === "function"
			) {
				const trustRes = await window.denteDesktopNative.trustLanCaCertificate({
					caCertPem,
					expectedFingerprintSha256: caFingerprintSha256 ?? null,
					serverOrigin: candidate,
				});
				if (!trustRes.ok) {
					return {
						ok: false,
						message:
							trustRes.error ||
							"Не удалось проверить сертификат главного компьютера клиники.",
					};
				}
				caTrusted = true;
			}

			safeLocalStorageSetItem("dente_clinic_token", token, true);
			if (meshToken) safeLocalStorageSetItem("dente_mesh_token", meshToken, true);
			safeLocalStorageSetItem("dente_lan_server_url", candidate, true);
			safeLocalStorageSetItem("dente_active_api_base_url", `${candidate}/api`, true);
			emitClinicEvent("lan:paired", { origin: candidate, role });
			return {
				ok: true,
				resolvedOrigin: candidate,
				usedIpFallback: idx > 0,
				caTrusted,
			};
		} catch (err: unknown) {
			lastNetworkError = err;
			logger.warn("[lanConnectionHelpers] Auto-join attempt failed for candidate origin", {
				candidate,
				hasNextFallback: idx + 1 < candidateOrigins.length,
				err,
			});
		}
	}

	logger.warn("[lanConnectionHelpers] Auto-join PIN verification failed across all candidates:", lastNetworkError);
	return {
		ok: false,
		message:
			"Главный компьютер недоступен. Убедитесь, что устройства в одной сети клиники, или укажите его IP-адрес вручную.",
	};
}
