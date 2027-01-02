import { useCallback, useEffect, useMemo, useState } from "react";
import {
	buildCanonicalLanHttpsOrigin,
	CANONICAL_LAN_HTTPS_PORT,
} from "@dental/shared";
import { isPlainRecord, readApiErrorMessage, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { readDenteStaffToken } from "../../../lib/safeLocalStorage";
import { showToast } from "../../GlobalToast";
import { logger } from "../../../utils/logger";
import { type DeviceRole, type LanServerInfoResponse, generateLanPairingQr, isWindowsHotspotIp } from "../lanQrEngine";
import {
	copyTextSafely,
	fetchClinicLanInfoResponse,
	fetchLanAutoJoinStatusResponse,
	fetchLanMeshStatusResponse,
	formatSecondsToTimer,
	generateLanPairingTokenResponse,
	rotateLanAutoJoinPinResponse,
} from "./lanConnectionHelpers";
import type { LanWizardMode } from "./LanWizardModeTabs";

function isLanServerInterfaceItem(
	raw: unknown,
): raw is LanServerInfoResponse["interfaces"][number] {
	return (
		isPlainRecord(raw) &&
		typeof raw.name === "string" &&
		typeof raw.address === "string" &&
		typeof raw.isWifi === "boolean" &&
		typeof raw.isEthernet === "boolean" &&
		typeof raw.isVirtual === "boolean" &&
		typeof raw.score === "number"
	);
}

function parseLanServerInfoResponse(raw: unknown): LanServerInfoResponse | null {
	if (!isPlainRecord(raw)) return null;
	const primaryIp = typeof raw.primaryIp === "string" ? raw.primaryIp : "127.0.0.1";
	const lanAddresses = Array.isArray(raw.lanAddresses)
		? raw.lanAddresses.filter((x): x is string => typeof x === "string")
		: [];
	const interfaces = Array.isArray(raw.interfaces)
		? raw.interfaces.filter(isLanServerInterfaceItem)
		: [];
	return {
		ok: Boolean(raw.ok),
		primaryIp,
		lanAddresses,
		apiPort: typeof raw.apiPort === "number" ? raw.apiPort : CANONICAL_LAN_HTTPS_PORT,
		webPort: typeof raw.webPort === "number" ? raw.webPort : CANONICAL_LAN_HTTPS_PORT,
		httpsPort: typeof raw.httpsPort === "number" ? raw.httpsPort : CANONICAL_LAN_HTTPS_PORT,
		clinicHexId: typeof raw.clinicHexId === "string" ? raw.clinicHexId : undefined,
		lanHttpsOrigin: typeof raw.lanHttpsOrigin === "string" ? raw.lanHttpsOrigin : undefined,
		lanMdnsOrigin: typeof raw.lanMdnsOrigin === "string" ? raw.lanMdnsOrigin : undefined,
		hostname: typeof raw.hostname === "string" ? raw.hostname : "dente.local",
		serverName: typeof raw.serverName === "string" ? raw.serverName : "Сервер клиники DENTE",
		serverId: typeof raw.serverId === "string" ? raw.serverId : "",
		requiresAuth: Boolean(raw.requiresAuth),
		pairingToken: typeof raw.pairingToken === "string" ? raw.pairingToken : null,
		pairingUrl: typeof raw.pairingUrl === "string" ? raw.pairingUrl : null,
		pairingPin: typeof raw.pairingPin === "string" ? raw.pairingPin : null,
		pairingRole:
			raw.pairingRole === "assistant"
				? "assistant"
				: raw.pairingRole === "doctor"
					? "doctor"
					: null,
		pairingExpiresInSeconds:
			typeof raw.pairingExpiresInSeconds === "number" ? raw.pairingExpiresInSeconds : null,
		pairingExpiresAt: typeof raw.pairingExpiresAt === "string" ? raw.pairingExpiresAt : null,
		interfaces,
	};
}

export function useLanConnection(isOpen: boolean, initialRole: DeviceRole = "doctor", onClose: () => void) {
	const [wizardMode, setWizardMode] = useState<LanWizardMode>("host"), [role, setRole] = useState<DeviceRole>(initialRole);
	const [lanInfo, setLanInfo] = useState<LanServerInfoResponse | null>(null), [selectedIp, setSelectedIp] = useState("");
	const [activePairingToken, setActivePairingToken] = useState(""), [pairingPin, setPairingPin] = useState<string | null>(null);
	const [autoJoinPin, setAutoJoinPin] = useState<string | null>(null);
	const [requiresAuth, setRequiresAuth] = useState(false), [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null), [errorSource, setErrorSource] = useState<"load" | "rotate" | null>(null), [copied, setCopied] = useState(false);
	const [isRefreshing, setIsRefreshing] = useState(false), [isRotatingPin, setIsRotatingPin] = useState(false), [showHotspotDetails, setShowHotspotDetails] = useState(false);
	const [activeTab, setActiveTab] = useState<"qr" | "diagnostics">("qr"), [timeRemainingSeconds, setTimeRemainingSeconds] = useState(900);
	const [pingMs, setPingMs] = useState<number | null>(null), [connectedPeersCount, setConnectedPeersCount] = useState(0);

	const fetchLanInfo = useCallback(async (targetRole?: DeviceRole) => {
		try {
			setLoading(true); setError(null); setErrorSource(null);
			const r = targetRole || role;
			const res = await fetchClinicLanInfoResponse();
			if (!res.ok) throw new Error(`Ошибка сети: ${res.status}`);
			let autoRes: Response | null = null;
			try {
				autoRes = await fetchLanAutoJoinStatusResponse();
			} catch (autoErr) {
				if (autoErr instanceof Error && autoErr.name === "AbortError") throw autoErr;
				logger.warn("[useLanConnection] Failed to load auto-join status", autoErr);
			}
			const rawInfo: unknown = await res.json();
			const unwrappedInfo = unwrapApiEnvelope(rawInfo);
			const data = parseLanServerInfoResponse(unwrappedInfo);
			if (!data) {
				throw new Error("Некорректный ответ сервера о сетевых настройках");
			}
			const hasStaffToken = Boolean(readDenteStaffToken());
			setLanInfo(data);
			setRequiresAuth(Boolean(data.requiresAuth || !hasStaffToken));
			setSelectedIp(data.primaryIp || "127.0.0.1");
			setActivePairingToken(data.pairingToken || "");
			setPairingPin(data.pairingPin || null);
			setTimeRemainingSeconds(data.pairingExpiresInSeconds || 900);
			if (autoRes?.ok) {
				const rawAj: unknown = await autoRes.json();
				const aj = unwrapApiEnvelope(rawAj);
				if (isPlainRecord(aj) && aj.ok && isPlainRecord(aj.status) && typeof aj.status.currentPin === "string") {
					setAutoJoinPin(aj.status.currentPin);
				}
			}
			if (!data.requiresAuth && hasStaffToken && !data.pairingToken) {
				const pr = await generateLanPairingTokenResponse(r, data.primaryIp);
				if (pr.ok) {
					const rawPd: unknown = await pr.json();
					const pd = unwrapApiEnvelope(rawPd);
					if (isPlainRecord(pd)) {
						if (typeof pd.pairingToken === "string") setActivePairingToken(pd.pairingToken);
						setPairingPin(typeof pd.pairingPin === "string" ? pd.pairingPin : null);
						if (typeof pd.pairingExpiresInSeconds === "number" && Number.isFinite(pd.pairingExpiresInSeconds)) {
							setTimeRemainingSeconds(pd.pairingExpiresInSeconds);
						}
					}
					setRequiresAuth(false);
				} else if (pr.status === 401 || pr.status === 403) {
					setRequiresAuth(true);
				} else {
					logger.warn("[useLanConnection] Failed to generate pairing token via POST", { status: pr.status });
				}
			} else if (r !== "doctor" && data.pairingToken) {
				const pr = await generateLanPairingTokenResponse(r, data.primaryIp);
				if (pr.ok) {
					const rawPd: unknown = await pr.json();
					const pd = unwrapApiEnvelope(rawPd);
					if (isPlainRecord(pd)) {
						if (typeof pd.pairingToken === "string") setActivePairingToken(pd.pairingToken);
						setPairingPin(typeof pd.pairingPin === "string" ? pd.pairingPin : null);
					}
				}
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
			setErrorSource("load");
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
				const statusRes = await fetchLanMeshStatusResponse();
				if (!statusRes.ok) {
					logger.warn("[useLanConnection] LAN mesh status HTTP error", { status: statusRes.status });
					return;
				}
				const rawStatus: unknown = await statusRes.json();
				const payload = unwrapApiEnvelope(rawStatus);
				if (!cancelled && isPlainRecord(payload) && payload.ok) {
					const nextPeersCount =
						typeof payload.peersCount === "number" && Number.isFinite(payload.peersCount) && payload.peersCount >= 0
							? payload.peersCount
							: Array.isArray(payload.peers)
								? payload.peers.length
								: null;
					if (nextPeersCount !== null) {
						setConnectedPeersCount(nextPeersCount);
					}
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

	const handleRotateAutoJoinPin = async () => {
		if (isRotatingPin) return;
		setIsRotatingPin(true);
		setError(null);
		setErrorSource(null);
		try {
			const res = await rotateLanAutoJoinPinResponse();
			if (!res.ok) {
				const msg = await readApiErrorMessage(
					res,
					"Не удалось обновить код подключения. Проверьте права доступа и повторите попытку.",
				);
				setError(msg);
				setErrorSource("rotate");
				showToast(msg, "error");
				return;
			}
			const rawJson: unknown = await res.json();
			const unwrapped = unwrapApiEnvelope(rawJson);
			const pinInfo =
				isPlainRecord(unwrapped) && isPlainRecord(unwrapped.pinInfo)
					? unwrapped.pinInfo
					: null;
			if (!pinInfo || typeof pinInfo.pin !== "string") {
				const msg = "Сервер вернул некорректный код подключения. Повторите попытку.";
				setError(msg);
				setErrorSource("rotate");
				showToast(msg, "error");
				return;
			}
			setAutoJoinPin(pinInfo.pin);
			setPairingPin(pinInfo.pin);
			if (typeof pinInfo.remainingSeconds === "number" && Number.isFinite(pinInfo.remainingSeconds)) {
				setTimeRemainingSeconds(pinInfo.remainingSeconds);
			}
			if (typeof pinInfo.token === "string" && pinInfo.token.trim().length > 0) {
				setActivePairingToken(pinInfo.token);
			}
			showToast(`Код подключения обновлён: ${pinInfo.pin}`, "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось обновить код подключения — нет связи с сервером клиники.";
			logger.warn("[useLanConnection] Rotate auto-join PIN failed", err);
			setError(msg);
			setErrorSource("rotate");
			showToast(msg, "error");
		} finally {
			setIsRotatingPin(false);
		}
	};

	const handleRoleChange = async (newRole: DeviceRole) => {
		setRole(newRole);
		if (requiresAuth || !activePairingToken) return;
		try {
			setIsRefreshing(true);
			const res = await generateLanPairingTokenResponse(newRole, selectedIp);
			if (res.ok) {
				const rawD: unknown = await res.json();
				const d = unwrapApiEnvelope(rawD);
				if (isPlainRecord(d)) {
					if (typeof d.pairingToken === "string") setActivePairingToken(d.pairingToken);
					setPairingPin(typeof d.pairingPin === "string" ? d.pairingPin : null);
				}
			}
		} finally { setIsRefreshing(false); }
	};

	const qrResult = useMemo(() => {
		const httpsPort = lanInfo?.httpsPort || CANONICAL_LAN_HTTPS_PORT;
		const ip = selectedIp || lanInfo?.primaryIp || (typeof window !== "undefined" ? window.location.hostname : "127.0.0.1");
		const canonicalOrigin =
			lanInfo?.lanHttpsOrigin ||
			buildCanonicalLanHttpsOrigin({
				ip,
				clinicHexId: lanInfo?.clinicHexId,
				port: httpsPort,
				preferLocalMdns: !lanInfo?.clinicHexId,
			});
		return generateLanPairingQr(
			{
				lanIp: ip,
				port: httpsPort,
				lanOrigin: canonicalOrigin,
				clinicHexId: lanInfo?.clinicHexId,
				protocol: "https",
				pairingToken: activePairingToken || "pairing-token-loading",
				pairingPin,
				role,
				path: "/mobile",
			},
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
	const canonicalBaseOrigin = useMemo(() => {
		const httpsPort = lanInfo?.httpsPort || CANONICAL_LAN_HTTPS_PORT;
		const ip = selectedIp || lanInfo?.primaryIp || (typeof window !== "undefined" ? window.location.hostname : "127.0.0.1");
		return (
			lanInfo?.lanHttpsOrigin ||
			lanInfo?.lanMdnsOrigin ||
			buildCanonicalLanHttpsOrigin({
				ip,
				clinicHexId: lanInfo?.clinicHexId,
				port: httpsPort,
				preferLocalMdns: !lanInfo?.clinicHexId,
			})
		).replace(/\/+$/, "");
	}, [lanInfo, selectedIp]);
	const caDownloadUrl = `${canonicalBaseOrigin}/api/network/lan-ca.crt`;
	const mobileConfigDownloadUrl = `${canonicalBaseOrigin}/api/network/lan-ca.mobileconfig`;

	return {
		wizardMode, setWizardMode, role, lanInfo, selectedIp, activePairingToken, pairingPin, autoJoinPin, requiresAuth, loading, error, errorSource, copied,
		isRefreshing, isRotatingPin, activeTab, setActiveTab, showHotspotDetails, setShowHotspotDetails, pingMs, connectedPeersCount,
		qrResult, physicalInterfaces, hasActiveHotspot, formattedTime, caDownloadUrl, mobileConfigDownloadUrl,
		handleRefreshToken, handleRotateAutoJoinPin, handleRoleChange, handleCopyUrl, handleSelectAdapter: setSelectedIp,
	};
}
