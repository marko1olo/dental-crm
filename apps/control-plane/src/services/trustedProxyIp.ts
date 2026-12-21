/**
 * Anti-spoof client IP resolution behind trusted reverse proxies (Caddy / Nginx).
 *
 * Security invariant (MINE-40B / 05B §2.3):
 *   - If `req.socket.remoteAddress` is NOT inside `trustedProxyCidrs`, ignore
 *     `X-Forwarded-For` and `X-Real-IP` completely (blocks rate-limit spoofing).
 *   - If `req.socket.remoteAddress` IS inside `trustedProxyCidrs`, walk
 *     `X-Forwarded-For` from right to left and pick the RIGHT-MOST untrusted IP
 *     (the hop observed by our trusted edge proxy, immune to client-prepended headers).
 */

import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";

export const DEFAULT_LOCAL_TRUSTED_PROXY_CIDRS: readonly string[] = [
	"127.0.0.1/32",
	"::1/128",
	"10.0.0.0/8",
	"172.16.0.0/12",
	"192.168.0.0/16",
];

function stripZoneAndBrackets(raw: string): string {
	let s = raw.trim();
	if (s.startsWith("[") && s.endsWith("]")) {
		s = s.slice(1, -1);
	}
	const zoneIdx = s.indexOf("%");
	if (zoneIdx >= 0) {
		s = s.slice(0, zoneIdx);
	}
	return s;
}

export function normalizeIpAddress(raw: string | undefined | null): string | null {
	if (!raw) return null;
	const cleaned = stripZoneAndBrackets(raw);
	if (!cleaned) return null;

	// Normalize IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 -> 127.0.0.1)
	const lower = cleaned.toLowerCase();
	if (lower.startsWith("::ffff:")) {
		const mapped = cleaned.slice(7);
		if (isIP(mapped) === 4) {
			return mapped;
		}
	}

	const version = isIP(cleaned);
	if (version === 4 || version === 6) {
		return cleaned.toLowerCase();
	}
	return null;
}

function ipv4ToBigInt(ip: string): bigint | null {
	const parts = ip.split(".");
	if (parts.length !== 4) return null;
	let out = 0n;
	for (const part of parts) {
		if (!/^\d{1,3}$/.test(part)) return null;
		const octet = Number(part);
		if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
		out = (out << 8n) | BigInt(octet);
	}
	return out;
}

function ipv6ToBigInt(ip: string): bigint | null {
	const normalized = ip.toLowerCase();
	const doubleColonParts = normalized.split("::");
	if (doubleColonParts.length > 2) return null;

	const expandSide = (side: string): number[] | null => {
		if (!side) return [];
		const segments = side.split(":");
		const words: number[] = [];
		for (let i = 0; i < segments.length; i += 1) {
			const seg = segments[i];
			if (!seg) return null;
			if (seg.includes(".") && i === segments.length - 1) {
				const v4 = ipv4ToBigInt(seg);
				if (v4 === null) return null;
				words.push(Number((v4 >> 16n) & 0xffffn), Number(v4 & 0xffffn));
			} else {
				if (!/^[0-9a-f]{1,4}$/.test(seg)) return null;
				words.push(Number.parseInt(seg, 16));
			}
		}
		return words;
	};

	const left = expandSide(doubleColonParts[0] ?? "");
	const right = doubleColonParts.length === 2 ? expandSide(doubleColonParts[1] ?? "") : [];
	if (!left || !right) return null;

	const missing = 8 - (left.length + right.length);
	if (doubleColonParts.length === 1 && missing !== 0) return null;
	if (doubleColonParts.length === 2 && missing < 1) return null;

	const full = [...left, ...new Array<number>(missing).fill(0), ...right];
	if (full.length !== 8) return null;

	let out = 0n;
	for (const word of full) {
		out = (out << 16n) | BigInt(word);
	}
	return out;
}

export function isIpInCidr(ipRaw: string, cidrRaw: string): boolean {
	const ip = normalizeIpAddress(ipRaw);
	if (!ip) return false;

	const trimmedCidr = cidrRaw.trim();
	if (!trimmedCidr) return false;
	const slashIdx = trimmedCidr.indexOf("/");
	const baseRaw = slashIdx >= 0 ? trimmedCidr.slice(0, slashIdx) : trimmedCidr;
	const prefixRaw = slashIdx >= 0 ? trimmedCidr.slice(slashIdx + 1) : null;

	const baseIp = normalizeIpAddress(baseRaw);
	if (!baseIp) return false;

	const ipVer = isIP(ip);
	const baseVer = isIP(baseIp);
	if (ipVer !== baseVer) return false;

	if (ipVer === 4) {
		const prefixLen = prefixRaw === null ? 32 : Number(prefixRaw);
		if (!Number.isInteger(prefixLen) || prefixLen < 0 || prefixLen > 32) return false;
		const ipInt = ipv4ToBigInt(ip);
		const baseInt = ipv4ToBigInt(baseIp);
		if (ipInt === null || baseInt === null) return false;
		if (prefixLen === 0) return true;
		const shift = BigInt(32 - prefixLen);
		return (ipInt >> shift) === (baseInt >> shift);
	}

	if (ipVer === 6) {
		const prefixLen = prefixRaw === null ? 128 : Number(prefixRaw);
		if (!Number.isInteger(prefixLen) || prefixLen < 0 || prefixLen > 128) return false;
		const ipInt = ipv6ToBigInt(ip);
		const baseInt = ipv6ToBigInt(baseIp);
		if (ipInt === null || baseInt === null) return false;
		if (prefixLen === 0) return true;
		const shift = BigInt(128 - prefixLen);
		return (ipInt >> shift) === (baseInt >> shift);
	}

	return false;
}

export function isIpInTrustedProxies(
	ip: string | null,
	trustedProxyCidrs: readonly string[],
): boolean {
	if (!ip || trustedProxyCidrs.length === 0) return false;
	for (const cidr of trustedProxyCidrs) {
		if (isIpInCidr(ip, cidr)) {
			return true;
		}
	}
	return false;
}

export function parseTrustedProxyCidrsFromEnv(
	env: NodeJS.ProcessEnv = process.env,
): readonly string[] {
	const raw =
		env.CLOUD_RELAY_TRUSTED_PROXY_CIDRS?.trim() ||
		env.TRUST_PROXY_CIDRS?.trim();
	if (raw && raw.length > 0) {
		return raw
			.split(",")
			.map((entry) => entry.trim())
			.filter((entry) => {
				if (!entry || entry === "*") return false;
				const slashIdx = entry.indexOf("/");
				const baseRaw = slashIdx >= 0 ? entry.slice(0, slashIdx) : entry;
				const prefixRaw = slashIdx >= 0 ? entry.slice(slashIdx + 1) : null;
				const baseIp = normalizeIpAddress(baseRaw);
				if (!baseIp) return false;
				const ver = isIP(baseIp);
				const prefixLen = prefixRaw === null ? (ver === 6 ? 128 : 32) : Number(prefixRaw);
				if (!Number.isInteger(prefixLen) || prefixLen <= 0) return false;
				return ver === 4 ? prefixLen <= 32 : ver === 6 ? prefixLen <= 128 : false;
			});
	}
	const flag = env.CONTROL_PLANE_TRUST_PROXY?.trim().toLowerCase();
	if (flag === "1" || flag === "true") {
		return DEFAULT_LOCAL_TRUSTED_PROXY_CIDRS;
	}
	return [];
}

function readHeaderValue(
	headers: IncomingMessage["headers"],
	name: string,
): string | null {
	const raw = headers[name];
	if (typeof raw === "string") return raw;
	if (Array.isArray(raw)) return raw.join(", ");
	return null;
}

export interface ClientIpRequestLike {
	readonly socket?: { readonly remoteAddress?: string | undefined } | undefined;
	readonly headers: IncomingMessage["headers"];
}

/**
 * Resolves the real client IP for rate-limiting and DPA ip_hash audit logs.
 * Trusts X-Forwarded-For / X-Real-IP ONLY when `req.socket.remoteAddress` is
 * inside `trustedProxyCidrs`.
 */
export function resolveClientIpWithTrustedProxies(
	req: ClientIpRequestLike,
	trustedProxyCidrs: readonly string[],
): string {
	const remoteIp = normalizeIpAddress(req.socket?.remoteAddress);
	if (!remoteIp) {
		return "unknown";
	}
	if (!isIpInTrustedProxies(remoteIp, trustedProxyCidrs)) {
		return remoteIp;
	}

	const xffRaw = readHeaderValue(req.headers, "x-forwarded-for");
	if (xffRaw) {
		const hops = xffRaw
			.split(",")
			.map((part) => normalizeIpAddress(part))
			.filter((ip): ip is string => ip !== null);

		// Walk right-to-left: return the first IP outside trustedProxyCidrs.
		for (let i = hops.length - 1; i >= 0; i -= 1) {
			const hop = hops[i];
			if (hop && !isIpInTrustedProxies(hop, trustedProxyCidrs)) {
				return hop;
			}
		}
		// All XFF hops were trusted proxies; fall back to the left-most valid hop.
		const firstHop = hops[0];
		if (firstHop) {
			return firstHop;
		}
	}

	const xRealIp = normalizeIpAddress(readHeaderValue(req.headers, "x-real-ip"));
	if (xRealIp) {
		return xRealIp;
	}

	return remoteIp;
}
