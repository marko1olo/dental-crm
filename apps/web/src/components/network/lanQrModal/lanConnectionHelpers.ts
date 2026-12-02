import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { safeLocalStorageSetItem } from "../../../lib/safeLocalStorage";
import { logger } from "../../../utils/logger";
import type { DeviceRole } from "../lanQrEngine";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

export interface DiscoveredServerOption {
	readonly label: string;
	readonly origin: string;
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
	try {
		if (navigator.clipboard) {
			await navigator.clipboard.writeText(text);
			return true;
		}
		const ta = document.createElement("textarea");
		ta.value = text;
		document.body.appendChild(ta);
		ta.select();
		document.execCommand("copy");
		document.body.removeChild(ta);
		return true;
	} catch (err: unknown) {
		logger.warn("[lanConnectionHelpers] Clipboard copy failed:", err);
		return false;
	}
}

export async function discoverLanServerOptions(): Promise<DiscoveredServerOption[]> {
	const found: DiscoveredServerOption[] = [];
	try {
		const res = await fetch("/api/network/lan-mesh/discover", { method: "POST", headers: getClinicAuthHeaders() });
		if (res.ok) {
			const rawJson: unknown = await res.json();
			const rawData = isPlainRecord(rawJson) ? rawJson : {};
			const data = isPlainRecord(rawData.data) ? rawData.data : rawData;
			const mdnsServers = Array.isArray(data.mdnsServers) ? data.mdnsServers : [];
			for (const s of mdnsServers) {
				if (!isPlainRecord(s)) continue;
				const address = typeof s.address === "string" ? s.address : "";
				const apiPort = typeof s.apiPort === "number" ? s.apiPort : 0;
				const serverName = typeof s.serverName === "string" && s.serverName ? s.serverName : "DENTE Сервер";
				if (address && apiPort > 0) {
					found.push({ label: `${serverName} (${address}:${apiPort})`, origin: `http://${address}:${apiPort}` });
				}
			}
			const endpoints = Array.isArray(data.discoveredEndpoints) ? data.discoveredEndpoints : [];
			for (const ep of endpoints) {
				if (typeof ep !== "string" || !ep) continue;
				const orig = `http://${ep}`;
				if (!found.some((x) => x.origin === orig)) found.push({ label: `Найден в LAN (${ep})`, origin: orig });
			}
		}
	} catch (err: unknown) {
		logger.debug("[lanConnectionHelpers] LAN mesh discover fallback to discovery summary:", err);
	}
	if (found.length === 0) {
		try {
			const h = await fetch("/api/health/discovery", { cache: "no-store" });
			if (h.ok) {
				const rawJson: unknown = await h.json();
				const rawD = isPlainRecord(rawJson) ? rawJson : {};
				const d = isPlainRecord(rawD.data) ? rawD.data : rawD;
				const primaryIp = typeof d.primaryIp === "string" ? d.primaryIp : "";
				const apiPort = typeof d.apiPort === "number" ? d.apiPort : 0;
				const serverName = typeof d.serverName === "string" && d.serverName ? d.serverName : "Главный ПК";
				if (primaryIp && apiPort > 0) {
					found.push({ label: `${serverName} (${primaryIp}:${apiPort})`, origin: `http://${primaryIp}:${apiPort}` });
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
): Promise<{ ok: boolean; message?: string }> {
	const normalized = /^https?:\/\//i.test(serverAddress.trim())
		? serverAddress.trim().replace(/\/+$/, "")
		: `http://${serverAddress.trim().replace(/\/+$/, "")}`;
	try {
		const idem = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : undefined;
		const res = await fetch(`${normalized}/api/network/mesh/auto-join/verify`, {
			method: "POST",
			headers: { "Content-Type": "application/json", ...(idem ? { "Idempotency-Key": idem } : {}) },
			body: JSON.stringify({ pin, role, clientName: role === "assistant" ? "Планшет ассистента" : "Планшет врача" }),
		});
		let rawJson: unknown = null;
		let parseDetail = "";
		try {
			rawJson = await res.json();
		} catch (parseErr: unknown) {
			parseDetail = parseErr instanceof Error ? ` (${parseErr.message})` : "";
		}
		const rawRecord = isPlainRecord(rawJson) ? rawJson : null;
		const data = rawRecord && isPlainRecord(rawRecord.data) ? rawRecord.data : rawRecord;
		const joinObj = data && isPlainRecord(data.join) ? data.join : null;
		const clinicToken = data && typeof data.clinicToken === "string" ? data.clinicToken : undefined;
		const joinClinicToken = joinObj && typeof joinObj.clinicToken === "string" ? joinObj.clinicToken : undefined;
		const meshToken = joinObj && typeof joinObj.meshToken === "string" ? joinObj.meshToken : undefined;
		const message = data && typeof data.message === "string" ? data.message : undefined;
		const token = clinicToken || joinClinicToken;
		if (!res.ok || !token) {
			return { ok: false, message: message || `Ошибка сопряжения (${res.status})${parseDetail}. Проверьте PIN и брандмауэр Windows (порт 4100).` };
		}
		safeLocalStorageSetItem("dente_clinic_token", token, true);
		if (meshToken) safeLocalStorageSetItem("dente_mesh_token", meshToken, true);
		safeLocalStorageSetItem("dente_lan_server_url", normalized, true);
		safeLocalStorageSetItem("dente_active_api_base_url", `${normalized}/api`, true);
		emitClinicEvent("lan:paired", { origin: normalized, role });
		return { ok: true };
	} catch (err: unknown) {
		logger.warn("[lanConnectionHelpers] Auto-join PIN verification failed:", err);
		return { ok: false, message: "Сервер недоступен. Проверьте порт 4100/5173 в брандмауэре Windows или введите IP вручную." };
	}
}
