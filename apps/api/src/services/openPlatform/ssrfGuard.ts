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

function isDisallowedIpv4(ip: string): boolean {
	const parts = ip.split(".").map((part) => Number(part));
	if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
		return true;
	}
	const a = parts[0] ?? 0;
	const b = parts[1] ?? 0;
	const c = parts[2] ?? 0;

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

function extractMappedIpv4FromIpv6(normalizedIpv6: string): string | null {
	const mappedDotMatch = normalizedIpv6.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
	if (mappedDotMatch?.[1]) {
		return mappedDotMatch[1];
	}
	const mappedHexMatch = normalizedIpv6.match(
		/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i,
	);
	if (mappedHexMatch?.[1] && mappedHexMatch[2]) {
		const high = Number.parseInt(mappedHexMatch[1], 16);
		const low = Number.parseInt(mappedHexMatch[2], 16);
		return `${(high >> 8) & 0xff}.${high & 0xff}.${(low >> 8) & 0xff}.${low & 0xff}`;
	}
	return null;
}

export function isDisallowedResolvedIp(rawAddress: string): boolean {
	const zoneStripped = rawAddress.trim().toLowerCase().split("%")[0] ?? "";
	const unbracketed = zoneStripped.replace(/^\[|\]$/g, "");
	const ipVersion = net.isIP(unbracketed);
	if (ipVersion === 4) {
		return isDisallowedIpv4(unbracketed);
	}
	if (ipVersion === 6) {
		if (
			unbracketed === "::" ||
			unbracketed === "::1" ||
			unbracketed === "0:0:0:0:0:0:0:0" ||
			unbracketed === "0:0:0:0:0:0:0:1"
		) {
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
			/^64:ff9b::/i.test(unbracketed) ||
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
