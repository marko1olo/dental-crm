import { z } from "zod";

/**
 * Canonical LAN HTTPS port (aligned with electron/src/lanTlsAndDiscovery.cjs & workstation_profiles.lan_https_port).
 */
export const CANONICAL_LAN_HTTPS_PORT = 4443;

/**
 * Canonical mDNS local hostname that keeps browser Origin & local storage outbox stable across DHCP IP changes (MINE-26).
 */
export const CANONICAL_LAN_LOCAL_HOSTNAME = "dente.local";

/**
 * Canonical wildcard DNS suffix for LAN TLS SAN certificates (`<ip-dashed>.<clinicHexId>.lan.dentecrm.ru`).
 */
export const CANONICAL_LAN_DNS_SUFFIX = "lan.dentecrm.ru";

/**
 * Unified 6-digit LAN pairing PIN length across server pairing, mesh auto-join, and web/desktop wizards.
 */
export const CANONICAL_LAN_PIN_LENGTH = 6;

export const CANONICAL_LAN_PIN_REGEX = /^\d{6}$/;

export const lanPairingPinSchema = z
	.string()
	.trim()
	.regex(CANONICAL_LAN_PIN_REGEX, "PIN-код должен состоять ровно из 6 цифр");

export function isValidSixDigitLanPin(rawPin: string): boolean {
	return CANONICAL_LAN_PIN_REGEX.test(rawPin.trim());
}

/**
 * 4-mode deployment topology selected on Pre-Login Step 0 (HYB-01).
 */
export const clinicTopologyModeSchema = z.enum([
	"solo_local",
	"lan_server",
	"lan_client",
	"cloud_hybrid",
]);

export type ClinicTopologyMode = z.infer<typeof clinicTopologyModeSchema>;

export const preLoginTopologyProfileSchema = z
	.object({
		mode: clinicTopologyModeSchema,
		serverOrigin: z.string().trim().min(1).max(255).nullable().optional(),
		clinicHexId: z
			.string()
			.trim()
			.regex(/^[a-f0-9]{6,32}$/i)
			.nullable()
			.optional(),
		standbyEnabled: z.boolean().default(false),
		updatedAt: z.string().min(1),
	})
	.strict();

export type PreLoginTopologyProfile = z.infer<typeof preLoginTopologyProfileSchema>;

export interface ClinicTopologyModeDescriptor {
	readonly mode: ClinicTopologyMode;
	readonly title: string;
	readonly badge: string;
	readonly description: string;
	readonly workstationRole: "solo_local" | "server_host" | "client_workstation" | "cloud_hybrid";
	readonly defaultOrigin: string | null;
}

export const CLINIC_TOPOLOGY_MODE_CATALOG: readonly ClinicTopologyModeDescriptor[] = [
	{
		mode: "solo_local",
		title: "Один компьютер (Соло)",
		badge: "Автономно",
		description:
			"Для одного врача или кабинета. Все карты, снимки и расписание хранятся на этом компьютере — можно работать без интернета.",
		workstationRole: "solo_local",
		defaultOrigin: null,
	},
	{
		mode: "lan_server",
		title: "Сервер клиники в локальной сети",
		badge: "2–15 кабинетов",
		description:
			"Главный компьютер клиники. Хранит общую базу, а врачи на других компьютерах и планшетах подключаются к нему по локальной сети.",
		workstationRole: "server_host",
		defaultOrigin: `https://${CANONICAL_LAN_LOCAL_HOSTNAME}:${CANONICAL_LAN_HTTPS_PORT}`,
	},
	{
		mode: "lan_client",
		title: "Подключиться к компьютеру клиники (Кабинет)",
		badge: "Рабочее место",
		description:
			"Для кабинета врача или второго ресепшена. Найдёт главный компьютер клиники в сети и подключится по 6-значному коду.",
		workstationRole: "client_workstation",
		defaultOrigin: `https://${CANONICAL_LAN_LOCAL_HOSTNAME}:${CANONICAL_LAN_HTTPS_PORT}`,
	},
	{
		mode: "cloud_hybrid",
		title: "Облако DENTE + локальный резерв",
		badge: "Сеть филиалов",
		description:
			"Общее расписание, пациенты и отчёты для филиалов и удалённого доступа с локальной защитой на случай отключения интернета.",
		workstationRole: "cloud_hybrid",
		defaultOrigin: "https://app.dentecrm.ru",
	},
] as const;

const IPV4_REGEX = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function isValidIpv4String(value: string): boolean {
	const match = IPV4_REGEX.exec(value.trim());
	if (!match) return false;
	for (let i = 1; i <= 4; i++) {
		const octet = Number.parseInt(match[i] ?? "", 10);
		if (Number.isNaN(octet) || octet < 0 || octet > 255) return false;
	}
	return true;
}

/**
 * Derives a stable 12-char lowercase hex clinic identifier compatible with lanTlsAndDiscovery.cjs SANs.
 */
export function deriveClinicHexId(sourceId: string): string {
	const cleaned = sourceId.toLowerCase().replace(/[^a-f0-9]/g, "");
	if (cleaned.length >= 12) {
		return cleaned.slice(0, 12);
	}
	// Deterministic FNV-1a fallback for non-hex IDs so every clinic gets a valid DNS label.
	let hash = 0x811c9dc5;
	for (let i = 0; i < sourceId.length; i++) {
		hash ^= sourceId.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	const hexPart = (hash >>> 0).toString(16).padStart(8, "0");
	return `${cleaned}${hexPart}0000`.slice(0, 12);
}

export interface BuildCanonicalLanHttpsOriginOptions {
	readonly ip?: string | null | undefined;
	readonly clinicHexId?: string | null | undefined;
	readonly hostname?: string | null | undefined;
	readonly port?: number | null | undefined;
	readonly preferLocalMdns?: boolean | undefined;
}

/**
 * Builds the canonical HTTPS LAN Origin that preserves local storage outbox & WebRTC microphone access:
 * - Default stable local mDNS origin: `https://dente.local:4443`
 * - When an IPv4 and clinicHexId are provided and `preferLocalMdns` is false:
 *   `https://<ip-dashed>.<clinicHexId>.lan.dentecrm.ru:4443`
 */
export function buildCanonicalLanHttpsOrigin(
	options: BuildCanonicalLanHttpsOriginOptions = {},
): string {
	const rawPort =
		typeof options.port === "number" && Number.isInteger(options.port) && options.port > 0
			? options.port
			: CANONICAL_LAN_HTTPS_PORT;
	const portSuffix = rawPort === 443 ? "" : `:${rawPort}`;

	const rawIp = options.ip?.trim() ?? "";
	const rawClinicHex = options.clinicHexId?.trim().toLowerCase() ?? "";
	const safeClinicHex = /^[a-f0-9]{6,32}$/.test(rawClinicHex) ? rawClinicHex : "";

	if (options.preferLocalMdns) {
		return `https://${CANONICAL_LAN_LOCAL_HOSTNAME}${portSuffix}`;
	}

	if (rawIp && safeClinicHex && isValidIpv4String(rawIp) && rawIp !== "127.0.0.1") {
		const dashedIp = rawIp.replace(/\./g, "-");
		return `https://${dashedIp}.${safeClinicHex}.${CANONICAL_LAN_DNS_SUFFIX}${portSuffix}`;
	}

	const rawHost = options.hostname?.trim().toLowerCase() ?? "";
	if (
		rawHost &&
		(rawHost === CANONICAL_LAN_LOCAL_HOSTNAME || rawHost.endsWith(`.${CANONICAL_LAN_DNS_SUFFIX}`))
	) {
		return `https://${rawHost}${portSuffix}`;
	}

	return `https://${CANONICAL_LAN_LOCAL_HOSTNAME}${portSuffix}`;
}

/**
 * Normalizes a user-typed or discovered LAN server address into a canonical origin.
 * Bare hostnames/IPs default to HTTPS on port 4443 instead of insecure HTTP :4100.
 */
export function normalizeLanServerOrigin(
	rawInput: string,
	options?: {
		readonly clinicHexId?: string | null | undefined;
		readonly defaultHttpsPort?: number | undefined;
	},
): string {
	const trimmed = rawInput.trim().replace(/\/+$/, "");
	const defaultPort = options?.defaultHttpsPort ?? CANONICAL_LAN_HTTPS_PORT;
	if (!trimmed) {
		return buildCanonicalLanHttpsOrigin({ port: defaultPort, preferLocalMdns: true });
	}

	const hasScheme = /^https?:\/\//i.test(trimmed);
	const candidate = hasScheme ? trimmed : `https://${trimmed}`;

	try {
		const parsed = new URL(candidate);
		const host = parsed.hostname.toLowerCase();
		const isExplicitHttp = /^http:\/\//i.test(trimmed);
		const isLoopback = host === "127.0.0.1" || host === "localhost";

		if (!hasScheme && !parsed.port) {
			if (options?.clinicHexId && isValidIpv4String(host) && !isLoopback) {
				return buildCanonicalLanHttpsOrigin({
					ip: host,
					clinicHexId: options.clinicHexId,
					port: defaultPort,
				});
			}
			const portSuffix = defaultPort === 443 ? "" : `:${defaultPort}`;
			return `https://${host}${portSuffix}`;
		}

		// Upgrade legacy insecure LAN :4100 URLs to canonical HTTPS :4443 (except explicit loopback dev)
		if (isExplicitHttp && !isLoopback && parsed.port === "4100") {
			if (options?.clinicHexId && isValidIpv4String(host)) {
				return buildCanonicalLanHttpsOrigin({
					ip: host,
					clinicHexId: options.clinicHexId,
					port: defaultPort,
				});
			}
			return `https://${host}:${defaultPort}`;
		}

		return parsed.origin;
	} catch {
		return buildCanonicalLanHttpsOrigin({ port: defaultPort, preferLocalMdns: true });
	}
}
