import dns from "node:dns/promises";
import net from "node:net";
import { validateWebhookTargetUrlSyntax } from "@dental/shared";
import { explicitProductionModeActive } from "../../security/bypass.js";
import { isPrivateBridgeHost } from "../../speech/gateway/localBridgeProbe.js";

export interface DnsResolvedAddress {
	readonly address: string;
	readonly family: number;
}

export type DnsLookupFn = (
	hostname: string,
) => Promise<readonly DnsResolvedAddress[]>;

export class WebhookSsrfError extends Error {
	readonly code = "WEBHOOK_SSRF_BLOCKED";
	readonly statusCode = 400;

	constructor(message: string) {
		super(message);
		this.name = "WebhookSsrfError";
	}
}

function parseCanonicalIpv4(ip: string): [number, number, number, number] | null {
	const parts = ip.split(".");
	if (parts.length !== 4) return null;
	const octets: number[] = [];
	for (const part of parts) {
		if (!/^\d{1,3}$/.test(part)) return null;
		const n = Number(part);
		if (!Number.isInteger(n) || n < 0 || n > 255) return null;
		octets.push(n);
	}
	return [octets[0] ?? 0, octets[1] ?? 0, octets[2] ?? 0, octets[3] ?? 0];
}

function parseIpv6Hextets(rawIpv6: string): number[] | null {
	const zoneStripped = rawIpv6.trim().toLowerCase().split("%")[0] ?? "";
	const unbracketed = zoneStripped.replace(/^\[|\]$/g, "");
	if (net.isIP(unbracketed) !== 6) return null;

	// Normalize trailing dotted-quad IPv4 suffix (e.g. ::ffff:127.0.0.1)
	let normalized = unbracketed;
	const trailingV4Match = normalized.match(/:(\d{1,3}(?:\.\d{1,3}){3})$/);
	if (trailingV4Match?.[1]) {
		const octets = parseCanonicalIpv4(trailingV4Match[1]);
		if (!octets) return null;
		const hi = ((octets[0] << 8) | octets[1]).toString(16);
		const lo = ((octets[2] << 8) | octets[3]).toString(16);
		normalized = `${normalized.slice(0, -trailingV4Match[1].length)}${hi}:${lo}`;
	}

	const doubleColonParts = normalized.split("::");
	if (doubleColonParts.length > 2) return null;

	const left = doubleColonParts[0] ? doubleColonParts[0].split(":").filter(Boolean) : [];
	const right =
		doubleColonParts.length === 2 && doubleColonParts[1]
			? doubleColonParts[1].split(":").filter(Boolean)
			: [];
	const missing = 8 - (left.length + right.length);
	if (doubleColonParts.length === 1 ? missing !== 0 : missing < 1) {
		return null;
	}

	const groups = [
		...left,
		...Array.from({ length: doubleColonParts.length === 2 ? missing : 0 }, () => "0"),
		...right,
	];
	if (groups.length !== 8) return null;
	const hextets: number[] = [];
	for (const g of groups) {
		if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
		hextets.push(Number.parseInt(g, 16));
	}
	return hextets;
}

function hextetsToIpv4(hi: number, lo: number): string {
	return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

export function extractMappedIpv4FromIpv6(normalizedIpv6: string): string | null {
	const hextets = parseIpv6Hextets(normalizedIpv6);
	if (!hextets) return null;
	const [h0, h1, h2, h3, h4, h5, h6, h7] = hextets;
	// IPv4-mapped IPv6 ::ffff:0:0/96 (both dotted and hex forms, compressed or expanded)
	if (
		h0 === 0 &&
		h1 === 0 &&
		h2 === 0 &&
		h3 === 0 &&
		h4 === 0 &&
		h5 === 0xffff &&
		h6 !== undefined &&
		h7 !== undefined
	) {
		return hextetsToIpv4(h6, h7);
	}
	// Deprecated IPv4-compatible IPv6 ::a.b.c.d (excluding :: and ::1)
	if (
		h0 === 0 &&
		h1 === 0 &&
		h2 === 0 &&
		h3 === 0 &&
		h4 === 0 &&
		h5 === 0 &&
		h6 !== undefined &&
		h7 !== undefined &&
		!(h6 === 0 && (h7 === 0 || h7 === 1))
	) {
		return hextetsToIpv4(h6, h7);
	}
	// NAT64 well-known prefix 64:ff9b::/96
	if (
		h0 === 0x0064 &&
		h1 === 0xff9b &&
		h2 === 0 &&
		h3 === 0 &&
		h4 === 0 &&
		h5 === 0 &&
		h6 !== undefined &&
		h7 !== undefined
	) {
		return hextetsToIpv4(h6, h7);
	}
	// 6to4 prefix 2002::/16 embedding IPv4 in hextets 1..2
	if (h0 === 0x2002 && h1 !== undefined && h2 !== undefined) {
		return hextetsToIpv4(h1, h2);
	}
	return null;
}

function normalizeIpLiteral(rawAddress: string): string {
	return (rawAddress.trim().toLowerCase().split("%")[0] ?? "").replace(/^\[|\]$/g, "");
}

function isAlwaysForbiddenIpv4(ip: string): boolean {
	const octets = parseCanonicalIpv4(ip);
	if (!octets) return true;
	const [a, b] = octets;
	if (a === 0) return true; // 0.0.0.0/8
	if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
	if (a >= 224) return true; // multicast, reserved & broadcast
	return false;
}

export function isAlwaysForbiddenMetadataOrReservedIp(rawAddress: string): boolean {
	const unbracketed = normalizeIpLiteral(rawAddress);
	const ipVersion = net.isIP(unbracketed);
	if (ipVersion === 4) {
		return isAlwaysForbiddenIpv4(unbracketed);
	}
	if (ipVersion === 6) {
		const hextets = parseIpv6Hextets(unbracketed);
		if (!hextets) return true;
		const [h0, h1, h2, h3, h4, h5, h6, h7] = hextets;
		if (
			h0 === 0 &&
			h1 === 0 &&
			h2 === 0 &&
			h3 === 0 &&
			h4 === 0 &&
			h5 === 0 &&
			h6 === 0 &&
			h7 === 0
		) {
			return true; // :: unspecified
		}
		const mappedV4 = extractMappedIpv4FromIpv6(unbracketed);
		if (mappedV4 !== null) {
			return isAlwaysForbiddenIpv4(mappedV4);
		}
		if (h0 !== undefined && (h0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
		if (h0 === 0xfd00 && h1 === 0x0ec2) return true; // AWS EC2 IPv6 metadata fd00:ec2::
		if (h0 !== undefined && (h0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
		return false;
	}
	return true;
}

export function isLoopbackIp(rawAddress: string): boolean {
	const unbracketed = normalizeIpLiteral(rawAddress);
	const ipVersion = net.isIP(unbracketed);
	if (ipVersion === 4) {
		const octets = parseCanonicalIpv4(unbracketed);
		return octets !== null && octets[0] === 127;
	}
	if (ipVersion === 6) {
		const hextets = parseIpv6Hextets(unbracketed);
		if (!hextets) return false;
		const [h0, h1, h2, h3, h4, h5, h6, h7] = hextets;
		if (
			h0 === 0 &&
			h1 === 0 &&
			h2 === 0 &&
			h3 === 0 &&
			h4 === 0 &&
			h5 === 0 &&
			h6 === 0 &&
			h7 === 1
		) {
			return true;
		}
		const mappedV4 = extractMappedIpv4FromIpv6(unbracketed);
		if (mappedV4 !== null) {
			const octets = parseCanonicalIpv4(mappedV4);
			return octets !== null && octets[0] === 127;
		}
	}
	return false;
}

export function isRfc1918PrivateIp(rawAddress: string): boolean {
	const unbracketed = normalizeIpLiteral(rawAddress);
	const ipVersion = net.isIP(unbracketed);
	if (ipVersion === 4) {
		const octets = parseCanonicalIpv4(unbracketed);
		if (!octets) return false;
		const [a, b] = octets;
		if (a === 10) return true;
		if (a === 172 && b >= 16 && b <= 31) return true;
		if (a === 192 && b === 168) return true;
		return false;
	}
	if (ipVersion === 6) {
		const hextets = parseIpv6Hextets(unbracketed);
		if (!hextets) return false;
		const [h0, h1] = hextets;
		if (h0 === 0xfd00 && h1 === 0x0ec2) return false; // AWS EC2 metadata is never LAN
		if (h0 !== undefined && (h0 & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
		const mappedV4 = extractMappedIpv4FromIpv6(unbracketed);
		if (mappedV4 !== null) {
			const octets = parseCanonicalIpv4(mappedV4);
			if (!octets) return false;
			const [a, b] = octets;
			if (a === 10) return true;
			if (a === 172 && b >= 16 && b <= 31) return true;
			if (a === 192 && b === 168) return true;
		}
	}
	return false;
}

function isDisallowedIpv4(ip: string): boolean {
	const octets = parseCanonicalIpv4(ip);
	if (!octets) return true;
	const [a, b, c] = octets;

	if (a === 0) return true; // 0.0.0.0/8
	if (a === 10) return true; // 10.0.0.0/8
	if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
	if (a === 127) return true; // 127.0.0.0/8 loopback
	if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
	if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
	if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24 & TEST-NET-1
	if (a === 192 && b === 168) return true; // 192.168.0.0/16
	if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
	if (a >= 224) return true; // multicast & reserved & broadcast
	return false;
}

export function isDisallowedResolvedIp(rawAddress: string): boolean {
	const unbracketed = normalizeIpLiteral(rawAddress);
	const ipVersion = net.isIP(unbracketed);
	if (ipVersion === 4) {
		return isDisallowedIpv4(unbracketed);
	}
	if (ipVersion === 6) {
		if (isAlwaysForbiddenMetadataOrReservedIp(unbracketed) || isLoopbackIp(unbracketed)) {
			return true;
		}
		const mappedV4 = extractMappedIpv4FromIpv6(unbracketed);
		if (mappedV4 !== null) {
			return isDisallowedIpv4(mappedV4);
		}
		if (
			/^(?:fc|fd)[0-9a-f]{2}:/i.test(unbracketed) ||
			/^fe[89ab][0-9a-f]:/i.test(unbracketed) ||
			/^ff[0-9a-f]{2}:/i.test(unbracketed) ||
			/^64:ff9b:/i.test(unbracketed) ||
			/^100::/i.test(unbracketed)
		) {
			return true;
		}
		return false;
	}
	return true;
}

const defaultDnsLookup: DnsLookupFn = async (hostname: string) => {
	const records = await dns.lookup(hostname, { all: true, verbatim: true });
	return records.map((entry) => ({
		address: entry.address,
		family: entry.family,
	}));
};

export async function assertSafeOutboundWebhookUrl(
	rawUrl: string,
	options?: {
		readonly requireHttps?: boolean | undefined;
		readonly resolveDns?: DnsLookupFn | undefined;
	},
): Promise<{ readonly url: URL; readonly resolvedAddresses: readonly string[] }> {
	const requireHttps =
		options?.requireHttps ?? explicitProductionModeActive();
	const syntax = validateWebhookTargetUrlSyntax(rawUrl, requireHttps);
	if (!syntax.ok) {
		throw new WebhookSsrfError(syntax.reason);
	}

	const cleanHost = syntax.url.hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
	if (isPrivateBridgeHost(cleanHost)) {
		throw new WebhookSsrfError(
			"Указан запрещённый локальный или внутренний сетевой адрес.",
		);
	}

	if (net.isIP(cleanHost) !== 0) {
		if (isDisallowedResolvedIp(cleanHost)) {
			throw new WebhookSsrfError(
				"Запрещена отправка вебхуков на локальные, частные или служебные IP-адреса.",
			);
		}
		return {
			url: syntax.url,
			resolvedAddresses: [cleanHost],
		};
	}

	const lookup = options?.resolveDns ?? defaultDnsLookup;
	let records: readonly DnsResolvedAddress[];
	try {
		records = await lookup(cleanHost);
	} catch {
		throw new WebhookSsrfError(
			"Не удалось разрешить доменное имя адресата вебхука.",
		);
	}

	if (!records || records.length === 0) {
		throw new WebhookSsrfError(
			"Доменное имя вебхука не вернуло ни одного сетевого адреса.",
		);
	}

	const resolvedAddresses: string[] = [];
	for (const record of records) {
		if (isDisallowedResolvedIp(record.address)) {
			throw new WebhookSsrfError(
				"Домен вебхука разрешается в запрещённый внутренний или локальный IP-адрес.",
			);
		}
		resolvedAddresses.push(record.address);
	}

	return {
		url: syntax.url,
		resolvedAddresses,
	};
}
