import { useCallback, useEffect, useMemo, useState } from "react";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { logger } from "../../../utils/logger";
import { type DeviceRole, type LanServerInfoResponse, generateLanPairingQr, isWindowsHotspotIp } from "../lanQrEngine";
import { copyTextSafely, formatSecondsToTimer, getClinicAuthHeaders } from "./lanConnectionHelpers";
import type { LanWizardMode } from "./LanWizardModeTabs";

export function useLanConnection(isOpen: boolean, initialRole: DeviceRole = "doctor", onClose: () => void) {
	const [wizardMode, setWizardMode] = useState<LanWizardMode>("host"), [role, setRole] = useState<DeviceRole>(initialRole);
	const [lanInfo, setLanInfo] = useState<LanServerInfoResponse | null>(null), [selectedIp, setSelectedIp] = useState("");
	const [activePairingToken, setActivePairingToken] = useState(""), [pairingPin, setPairingPin] = useState<string | null>(null);
	const [autoJoinPin, setAutoJoinPin] = useState<string | null>(null);
	const [requiresAuth, setRequiresAuth] = useState(false), [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null), [copied, setCopied] = useState(false);
	const [isRefreshing, setIsRefreshing] = useState(false), [showHotspotDetails, setShowHotspotDetails] = useState(false);
	const [activeTab, setActiveTab] = useState<"qr" | "diagnostics">("qr"), [timeRemainingSeconds, setTimeRemainingSeconds] = useState(900);
	const [pingMs, setPingMs] = useState<number | null>(null), [connectedPeersCount, setConnectedPeersCount] = useState(0);

	const fetchLanInfo = useCallback(async (targetRole?: DeviceRole) => {
		try {
			setLoading(true); setError(null);
			const r = targetRole || role, headers = getClinicAuthHeaders();
			const res = await fetch("/api/network/lan-info", { headers });
			if (!res.ok) throw new Error(`Ошибка сети: ${res.status}`);
			let autoRes: Response | null = null;
			try {
				autoRes = await fetch("/api/network/mesh/auto-join/status", { headers });
			} catch (autoErr) {
				if (autoErr instanceof Error && autoErr.name === "AbortError") throw autoErr;
				logger.warn("[useLanConnection] Failed to load auto-join status", autoErr);
			}
			const rawInfo: unknown = await res.json();
			const unwrappedInfo = unwrapApiEnvelope(rawInfo);
			const data: LanServerInfoResponse = unwrappedInfo as LanServerInfoResponse;
			setLanInfo(data); setRequiresAuth(Boolean(data.requiresAuth || !data.pairingToken));
			setSelectedIp(data.primaryIp || "127.0.0.1"); setActivePairingToken(data.pairingToken || "");
			setPairingPin(data.pairingPin || null); setTimeRemainingSeconds(data.pairingExpiresInSeconds || 900);
			if (autoRes?.ok) {
				const rawAj: unknown = await autoRes.json();
				const aj = unwrapApiEnvelope(rawAj);
				if (isPlainRecord(aj) && aj.ok && isPlainRecord(aj.status) && typeof aj.status.currentPin === "string") {
					setAutoJoinPin(aj.status.currentPin);
				}
			}
			if (r !== "doctor" && data.pairingToken) {
				const pr = await fetch("/api/network/pair/generate", { method: "POST", headers, body: JSON.stringify({ role: r, targetIp: data.primaryIp }) });
				if (pr.ok) { const rawPd = await pr.json(); const pd = rawPd?.data ?? rawPd; setActivePairingToken(pd.pairingToken); setPairingPin(pd.pairingPin || null); }
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
			setSelectedIp(typeof window !== "undefined" ? window.location.hostname : "127.0.0.1");
		} finally { setLoading(false); }
	}, [role]);

	useEffect(() => {
		if (!isOpen) return;
		let cancelled = false;
		void fetchLanInfo(role);
		const check = async () => {
			const s = performance.now();
			try {
				const pingRes = await fetch("/api/network/ping", { cache: "no-store" });
				if (!cancelled) {
					setPingMs(pingRes.ok ? Math.max(1, Math.round(performance.now() - s)) : null);
				}
			} catch (pingErr: unknown) {
				logger.debug("[useLanConnection] LAN ping failed", pingErr);
				if (!cancelled) setPingMs(null);
			}

			try {
				const statusRes = await fetch("/api/network/lan-mesh/status", {
					cache: "no-store",
					headers: getClinicAuthHeaders(),
				});
				if (!statusRes.ok) {
					logger.warn("[useLanConnection] LAN mesh status HTTP error", { status: statusRes.status });
					return;
				}
				const rawStatus: unknown = await statusRes.json();
				const payload = unwrapApiEnvelope(rawStatus);
				if (!cancelled && isPlainRecord(payload) && payload.ok && Array.isArray(payload.peers)) {
					setConnectedPeersCount(payload.peers.length);
				}
			} catch (meshErr: unknown) {
				logger.warn("[useLanConnection] LAN mesh status check failed", meshErr);
			}
		};
		void check();
		const iv = setInterval(() => {
			void check();
		}, 4000);
		const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
		window.addEventListener("keydown", onKey);
		return () => {
			cancelled = true;
			clearInterval(iv);
			window.removeEventListener("keydown", onKey);
		};
	}, [isOpen, fetchLanInfo, role, onClose]);

	useEffect(() => {
		if (!isOpen || timeRemainingSeconds <= 0) return;
		const tm = setInterval(() => setTimeRemainingSeconds((p) => (p <= 1 ? 0 : p - 1)), 1000);
		return () => clearInterval(tm);
	}, [isOpen, timeRemainingSeconds]);

	const handleRefreshToken = async () => {
		setIsRefreshing(true);
		await fetchLanInfo(role);
		setIsRefreshing(false);
	};

	const handleRoleChange = async (newRole: DeviceRole) => {
		setRole(newRole);
		if (requiresAuth || !activePairingToken) return;
		try {
			setIsRefreshing(true);
			const res = await fetch("/api/network/pair/generate", {
				method: "POST", headers: getClinicAuthHeaders(), body: JSON.stringify({ role: newRole, targetIp: selectedIp }),
			});
			if (res.ok) {
				const rawD = await res.json();
				const d = rawD?.data ?? rawD;
				setActivePairingToken(d.pairingToken); setPairingPin(d.pairingPin || null);
			}
		} finally { setIsRefreshing(false); }
	};

	const qrResult = useMemo(() => {
		const port = typeof window !== "undefined" && window.location.port ? Number(window.location.port) : (lanInfo?.webPort || 5173);
		const ip = selectedIp || lanInfo?.primaryIp || (typeof window !== "undefined" ? window.location.hostname : "127.0.0.1");
		return generateLanPairingQr(
			{ lanIp: ip, port, pairingToken: activePairingToken || "pairing-token-loading", pairingPin, role, path: "/mobile" },
			{ size: 210, margin: 2, foregroundColor: "#090d16", backgroundColor: "#ffffff" },
		);
	}, [lanInfo, selectedIp, activePairingToken, pairingPin, role]);

	const handleCopyUrl = async () => {
		const text = requiresAuth ? (typeof window !== "undefined" ? window.location.origin : "") : qrResult.connectionUrl;
		const ok = await copyTextSafely(text);
		setCopied(ok);
		if (ok) setTimeout(() => setCopied(false), 2200);
	};

	const physicalInterfaces = useMemo(() => lanInfo?.interfaces?.filter((i) => !i.isVirtual && i.score > 0) || [], [lanInfo]);
	const hasActiveHotspot = useMemo(() => lanInfo?.lanAddresses?.some(isWindowsHotspotIp) || isWindowsHotspotIp(selectedIp), [lanInfo, selectedIp]);
	const formattedTime = useMemo(() => formatSecondsToTimer(timeRemainingSeconds), [timeRemainingSeconds]);

	return {
		wizardMode, setWizardMode, role, lanInfo, selectedIp, activePairingToken, pairingPin, autoJoinPin, requiresAuth, loading, error, copied,
		isRefreshing, activeTab, setActiveTab, showHotspotDetails, setShowHotspotDetails, pingMs, connectedPeersCount,
		qrResult, physicalInterfaces, hasActiveHotspot, formattedTime,
		handleRefreshToken, handleRoleChange, handleCopyUrl, handleSelectAdapter: setSelectedIp,
	};
}
