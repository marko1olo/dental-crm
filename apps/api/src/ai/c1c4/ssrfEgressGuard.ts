import dns from "node:dns/promises";
import net from "node:net";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import {
	type DnsLookupFn,
	isAlwaysForbiddenMetadataOrReservedIp,
	isDisallowedResolvedIp,
	isLoopbackIp,
	isRfc1918PrivateIp,
} from "../../services/openPlatform/ssrfGuard.js";
import { validateSsrfSafeAiBaseUrl } from "../router/modelAdapters.js";

const logger = createApiLogger("c1c4.ssrfEgressGuard");

const CLOUD_METADATA_HOSTS = new Set([
	"metadata.google.internal",
	"metadata.goog",
	"metadata",
	"0.0.0.0",
]);

const LOOPBACK_HOSTNAMES = new Set([
	"localhost",
	"localhost.localdomain",
	"ip6-localhost",
	"ip6-loopback",
]);

function normalizeHostname(rawHost: string): string {
	return (rawHost.trim().toLowerCase().split("%")[0] ?? "")
		.replace(/^\[/, "")
		.replace(/\]$/, "")
		.replace(/\.+$/, "");
}

function parseNonCanonicalIpv4(rawHost: string): string | null {
	const host = rawHost.trim().toLowerCase();
	if (!host) return null;
	const parts = host.split(".");
	if (parts.length < 1 || parts.length > 4) return null;
	const values: number[] = [];
	for (const part of parts) {
		if (!part) return null;
		let parsed: number;
		if (/^0x[0-9a-f]+$/.test(part)) {
			parsed = Number.parseInt(part.slice(2), 16);
		} else if (/^0[0-7]+$/.test(part)) {
			parsed = Number.parseInt(part.slice(1), 8);
		} else if (/^\d+$/.test(part)) {
			parsed = Number.parseInt(part, 10);
		} else {
			return null;
		}
		if (!Number.isFinite(parsed) || parsed < 0) return null;
		values.push(parsed);
	}
	if (values.length === 1) {
		const num = values[0] ?? -1;
		if (num > 0xffffffff) return null;
		return `${(num >>> 24) & 0xff}.${(num >>> 16) & 0xff}.${(num >>> 8) & 0xff}.${num & 0xff}`;
	}
	for (let i = 0; i < values.length - 1; i += 1) {
		const part = values[i] ?? 256;
		if (part > 255) return null;
	}
	const lastIdx = values.length - 1;
	const maxLast = 2 ** (8 * (4 - lastIdx)) - 1;
	const lastVal = values[lastIdx] ?? maxLast + 1;
	if (lastVal > maxLast) return null;
	const o0 = values[0] ?? 0;
	const o1 = lastIdx >= 2 ? (values[1] ?? 0) : (lastVal >>> 16) & 0xff;
	const o2 = lastIdx >= 3 ? (values[2] ?? 0) : (lastVal >>> 8) & 0xff;
	const o3 = lastVal & 0xff;
	return `${o0}.${o1}.${o2}.${o3}`;
}

function isLoopbackHostname(hostname: string): boolean {
	return LOOPBACK_HOSTNAMES.has(hostname) || hostname.endsWith(".localhost");
}

function isMetadataOrReservedHostname(hostname: string): boolean {
	if (!hostname || CLOUD_METADATA_HOSTS.has(hostname) || hostname.endsWith(".internal")) {
		return true;
	}
	return false;
}

function evaluateIpPolicy(
	rawIp: string,
	options: {
		allowPrivateLan?: boolean | undefined;
		allowTestLoopback?: boolean | undefined;
	},
): { allowed: boolean; error?: string } {
	if (isAlwaysForbiddenMetadataOrReservedIp(rawIp)) {
		return {
			allowed: false,
			error: "Служебные адреса облачных метаданных и зарезервированные диапазоны запрещены политикой SSRF",
		};
	}
	if (isLoopbackIp(rawIp)) {
		if (options.allowTestLoopback === true) {
			return { allowed: true };
		}
		return {
			allowed: false,
			error: "Локальные loopback-адреса (127.0.0.0/8, ::1) запрещены политикой SSRF",
		};
	}
	if (isRfc1918PrivateIp(rawIp)) {
		if (options.allowPrivateLan === true) {
			return { allowed: true };
		}
		return {
			allowed: false,
			error: "Внутренние адреса локальной сети запрещены политикой SSRF",
		};
	}
	if (isDisallowedResolvedIp(rawIp)) {
		return {
			allowed: false,
			error: "Запрещённый служебный или частный IP-адрес заблокирован политикой SSRF",
		};
	}
	return { allowed: true };
}

const defaultDnsLookup: DnsLookupFn = async (hostname: string) => {
	const records = await dns.lookup(hostname, { all: true, verbatim: true });
	return records.map((entry) => ({
		address: entry.address,
		family: entry.family,
	}));
};

export async function validateExternalHttpUrl(
	rawUrl: string,
	options: {
		allowPrivateLan?: boolean | undefined;
		allowTestLoopback?: boolean | undefined;
		explicitAllowedHosts?: readonly string[] | undefined;
		resolveDns?: DnsLookupFn | undefined;
	} = {},
): Promise<{ valid: boolean; normalizedUrl?: string; hostname?: string; error?: string }> {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl.trim());
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err) }, "Rejected malformed external URL");
		return { valid: false, error: "Некорректный формат URL" };
	}

	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		return { valid: false, error: "Разрешены только протоколы HTTP и HTTPS" };
	}
	if (parsed.username || parsed.password) {
		return { valid: false, error: "Учётные данные в URL запрещены" };
	}

	const rawHostname = normalizeHostname(parsed.hostname);
	const canonicalIpv4 = net.isIP(rawHostname) === 0 ? parseNonCanonicalIpv4(rawHostname) : null;
	const hostname = canonicalIpv4 ?? rawHostname;

	if (isMetadataOrReservedHostname(hostname)) {
		return {
			valid: false,
			error: "Служебные адреса облачных метаданных запрещены политикой SSRF",
		};
	}

	if (isLoopbackHostname(hostname)) {
		if (options.allowTestLoopback === true) {
			return {
				valid: true,
				normalizedUrl: parsed.toString(),
				hostname,
			};
		}
		return {
			valid: false,
			error: "Локальные адреса (localhost) запрещены политикой SSRF",
		};
	}

	// Literal IP check (canonical IPv4, IPv6, hex IPv4-mapped IPv6, non-canonical decimal/hex/octal/short IPv4)
	if (net.isIP(hostname) !== 0) {
		const ipCheck = evaluateIpPolicy(hostname, options);
		if (!ipCheck.allowed) {
			return { valid: false, error: ipCheck.error ?? "IP-адрес заблокирован политикой SSRF" };
		}
		return {
			valid: true,
			normalizedUrl: parsed.toString(),
			hostname,
		};
	}

	// Always resolve DNS BEFORE returning — allowPrivateLan and explicitAllowedHosts NEVER bypass DNS checks.
	const lookup = options.resolveDns ?? defaultDnsLookup;
	let records: readonly { address: string; family: number }[];
	try {
		records = await lookup(hostname);
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err), hostname }, "DNS lookup failed in SSRF guard");
		return {
			valid: false,
			error: "Не удалось разрешить доменное имя внешнего сервиса",
		};
	}
	if (!records || records.length === 0) {
		return {
			valid: false,
			error: "Доменное имя внешнего сервиса не вернуло ни одного IP-адреса",
		};
	}
	for (const record of records) {
		const ipCheck = evaluateIpPolicy(record.address, options);
		if (!ipCheck.allowed) {
			return {
				valid: false,
				error: ipCheck.error ?? "Домен разрешается в запрещённый IP-адрес",
			};
		}
	}

	const hostInAllowlist = Boolean(
		options.explicitAllowedHosts?.some((h) => normalizeHostname(h) === hostname),
	);

	if (options.allowPrivateLan || options.allowTestLoopback || hostInAllowlist || options.resolveDns) {
		return {
			valid: true,
			normalizedUrl: parsed.toString(),
			hostname,
		};
	}

	const strictCheck = await validateSsrfSafeAiBaseUrl(parsed.toString(), {
		deploymentMode: "cloud_saas",
	});
	if (!strictCheck.valid) {
		return {
			valid: false,
			error: strictCheck.error ?? "URL заблокирован политикой SSRF",
		};
	}

	return {
		valid: true,
		normalizedUrl: strictCheck.normalizedUrl ?? parsed.toString(),
		hostname,
	};
}
