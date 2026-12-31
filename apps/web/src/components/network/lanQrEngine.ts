/**
 * DENTE Dental CRM — Zero-Config LAN QR Pairing & Network Engine
 *
 * Provides:
 * - Direct connection URL generation for doctor / assistant iPad & tablets:
 *   http://<REAL_LAN_IP>:4000/?pair=<PAIRING_TOKEN>&role=<ROLE>
 * - ISO/IEC 18004 SVG QR code rendering via canonical @dental/shared engine
 * - Network topology parsing & physical interface ranking
 * - Router AP Isolation (Client Isolation) diagnostics & step-by-step Windows Hotspot guide
 */

import {
	buildCanonicalLanHttpsOrigin,
	CANONICAL_LAN_HTTPS_PORT,
	generateQrCodeSvg,
	type QrSvgOptions,
} from "@dental/shared";

export type DeviceRole = "doctor" | "assistant";

export interface LanConnectionConfig {
	readonly lanIp: string;
	readonly port: number;
	readonly lanOrigin?: string | null | undefined;
	readonly clinicHexId?: string | null | undefined;
	readonly pairingToken: string;
	readonly pairingPin?: string | null | undefined;
	readonly role?: DeviceRole;
	readonly protocol?: "http" | "https";
	readonly path?: string;
}

export interface LanQrCodeResult {
	readonly connectionUrl: string;
	readonly qrSvg: string;
	readonly lanIp: string;
	readonly port: number;
	readonly pairingToken: string;
	readonly pairingPin?: string | null | undefined;
	readonly role: DeviceRole;
	readonly generatedAt: string;
}

export interface NetworkDiagnosticStep {
	readonly stepNumber: number;
	readonly title: string;
	readonly description: string;
	readonly badge?: string;
	readonly command?: string;
}

export interface ApIsolationDiagnostic {
	readonly issueTitle: string;
	readonly symptom: string;
	readonly cause: string;
	readonly solutionTitle: string;
	readonly solutionDescription: string;
	readonly steps: readonly NetworkDiagnosticStep[];
	readonly quickCommand: string;
}

export interface LanServerInterfaceItem {
	readonly name: string;
	readonly address: string;
	readonly netmask: string;
	readonly mac: string;
	readonly isWifi: boolean;
	readonly isEthernet: boolean;
	readonly isVirtual: boolean;
	readonly score: number;
	readonly reason: string;
}

export interface LanServerInfoResponse {
	readonly ok: boolean;
	readonly primaryIp: string;
	readonly lanAddresses: readonly string[];
	readonly apiPort: number;
	readonly webPort: number;
	readonly httpsPort?: number | undefined;
	readonly clinicHexId?: string | undefined;
	readonly lanHttpsOrigin?: string | undefined;
	readonly lanMdnsOrigin?: string | undefined;
	readonly hostname: string;
	readonly serverName: string;
	readonly serverId: string;
	readonly requiresAuth?: boolean;
	readonly pairingToken: string | null;
	readonly pairingUrl: string | null;
	readonly pairingPin?: string | null;
	readonly pairingRole?: DeviceRole | null;
	readonly pairingExpiresInSeconds: number | null;
	readonly pairingExpiresAt: string | null;
	readonly interfaces: readonly LanServerInterfaceItem[];
}

/**
 * XML-escapes untrusted characters to prevent SVG injection and XSS.
 */
export function escapeXml(unsafe: string): string {
	return unsafe
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

/**
 * Builds direct LAN connection URL for tablets scanning the server QR code.
 */
export function buildLanConnectionUrl(config: LanConnectionConfig): string {
	const cleanToken = config.pairingToken.trim();
	const roleParam = config.role ? `&role=${encodeURIComponent(config.role)}` : "";
	const pinParam = config.pairingPin ? `&pin=${encodeURIComponent(config.pairingPin.trim())}` : "";
	const rawPath = config.path
		? (config.path.startsWith("/") ? config.path : `/${config.path}`)
		: "/";

	const explicitOrigin = config.lanOrigin?.trim().replace(/\/+$/, "");
	if (explicitOrigin && /^https?:\/\//i.test(explicitOrigin)) {
		return `${explicitOrigin}${rawPath}#pair=${encodeURIComponent(cleanToken)}${roleParam}${pinParam}`;
	}

	if (config.clinicHexId) {
		const httpsOrigin = buildCanonicalLanHttpsOrigin({
			ip: config.lanIp,
			clinicHexId: config.clinicHexId,
			port: config.port || CANONICAL_LAN_HTTPS_PORT,
		});
		return `${httpsOrigin}${rawPath}#pair=${encodeURIComponent(cleanToken)}${roleParam}${pinParam}`;
	}

	const protocol = config.protocol || "http";
	const portPart = config.port === 80 || config.port === 443 ? "" : `:${config.port}`;
	const cleanIp = config.lanIp.trim() || "127.0.0.1";

	return `${protocol}://${cleanIp}${portPart}${rawPath}#pair=${encodeURIComponent(cleanToken)}${roleParam}${pinParam}`;
}

/**
 * Parses pairing parameters from URL fragment (#pair=...) first, falling back to query string
 * for backwards compatibility with previously printed QR codes.
 */
export function parsePairingUrlParams(searchParamsString?: string): {
	pairingToken: string | null;
	role: DeviceRole | null;
	pairingPin: string | null;
} {
	if (typeof window === "undefined" && !searchParamsString) {
		return { pairingToken: null, role: null, pairingPin: null };
	}

	let raw = "";
	if (searchParamsString !== undefined) {
		raw = searchParamsString.replace(/^[?#]/, "");
	} else if (typeof window !== "undefined") {
		const hash = window.location.hash ? window.location.hash.replace(/^#/, "") : "";
		if (hash && (hash.includes("pair=") || hash.includes("token=") || hash.includes("pair_pin="))) {
			raw = hash;
		} else {
			raw = (window.location.search || "").replace(/^\?/, "");
		}
	}

	if (!raw) {
		return { pairingToken: null, role: null, pairingPin: null };
	}

	const params = new URLSearchParams(raw);
	const token = (params.get("pair") || params.get("token"))?.trim() || null;
	const rawRole = params.get("role")?.toLowerCase().trim();
	const role: DeviceRole | null =
		rawRole === "assistant" ? "assistant" : rawRole === "doctor" ? "doctor" : null;
	const pin = params.get("pin")?.trim() || null;

	return { pairingToken: token, role, pairingPin: pin };
}

/**
 * Generates high-contrast ISO/IEC 18004 SVG QR code for tablet camera scanning.
 * Sanitizes all input strings against XML injection.
 */
export function generateLanPairingQr(
	config: LanConnectionConfig,
	svgOptions: QrSvgOptions = {},
): LanQrCodeResult {
	const connectionUrl = buildLanConnectionUrl(config);
	const role = config.role || "doctor";
	const defaultTitle = `Подключение планшета (${role === "doctor" ? "Врач" : "Ассистент"}) — DENTE CRM`;
	const rawTitle = svgOptions.title || defaultTitle;

	const qrSvg = generateQrCodeSvg(connectionUrl, {
		size: svgOptions.size || 240,
		margin: svgOptions.margin !== undefined ? svgOptions.margin : 2,
		foregroundColor: svgOptions.foregroundColor || "#0f172a",
		backgroundColor: svgOptions.backgroundColor || "#ffffff",
		...svgOptions,
		title: rawTitle,
	});

	return {
		connectionUrl,
		qrSvg,
		lanIp: config.lanIp,
		port: config.port,
		pairingToken: config.pairingToken,
		pairingPin: config.pairingPin ?? null,
		role,
		generatedAt: new Date().toISOString(),
	};
}

/**
 * Checks if the given IP address is the default Windows Mobile Hotspot gateway (192.168.137.1).
 */
export function isWindowsHotspotIp(ip: string): boolean {
	return ip.trim() === "192.168.137.1";
}

/**
 * Returns user-friendly badge label for network adapter.
 */
export function formatAdapterDisplayName(
	item: LanServerInterfaceItem,
	isPrimary: boolean,
): { title: string; subtitle: string; tag: string } {
	let tag = "Ethernet";
	if (item.isWifi) {
		tag = isWindowsHotspotIp(item.address) ? "Hotspot Wi-Fi" : "Wi-Fi";
	} else if (item.isVirtual) {
		tag = "Виртуальный";
	}

	const title = `${item.address} (${tag})`;
	const subtitle = `${item.name} — ${item.reason || "Локальная сеть"}`;

	return {
		title: isPrimary ? `${title} — Основной` : title,
		subtitle,
		tag,
	};
}

/**
 * Provides comprehensive technical diagnostics for router AP Isolation (Client Isolation),
 * with quick Windows Mobile Hotspot setup steps.
 */
export function getApIsolationDiagnostics(): ApIsolationDiagnostic {
	return {
		issueTitle: "Диагностика: планшет не открывает адрес сервера",
		symptom:
			"iPad или планшет подключен к Wi-Fi клиники, но в браузере пишет «Не удается открыть страницу» или «Превышено время ожидания».",
		cause:
			"На роутере клиники включена изоляция беспроводных клиентов (AP Isolation / Station Separation / Гостевой Wi-Fi). Роутер блокирует обмен данными между планшетом и главным компьютером клиники.",
		solutionTitle: "Решение: включить мобильную точку доступа Windows (Hotspot)",
		solutionDescription:
			"Компьютер сервера клиники начинает раздавать прямую Wi-Fi сеть. Планшет подключается напрямую к серверу в обход любых блокировок роутера с минимальным пингом (<1 мс).",
		quickCommand: "ms-settings:network-mobilehotspot",
		steps: [
			{
				stepNumber: 1,
				title: "Открыть параметры хот-спота Windows",
				description:
					"Нажмите Win+R на сервере, введите 'ms-settings:network-mobilehotspot' и нажмите Enter (или кнопка 'Открыть настройки Hotspot' ниже).",
				badge: "Шаг 1",
				command: "ms-settings:network-mobilehotspot",
			},
			{
				stepNumber: 2,
				title: "Включить раздачу Wi-Fi",
				description:
					"Переведите переключатель 'Поделиться сетевым подключением' в положение 'Вкл'. На экране отобразятся имя сети (SSID) и сетевой пароль.",
				badge: "Шаг 2",
			},
			{
				stepNumber: 3,
				title: "Подключить планшет к Wi-Fi сервера",
				description:
					"В настройках Wi-Fi на iPad/планшете выберите появившуюся сеть сервера клиники, введите пароль и отсканируйте обновленный QR-код.",
				badge: "Шаг 3",
			},
		],
	};
}
