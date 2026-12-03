import type { SubnetCalculationResult } from "./subnetTypes.js";

export function tryIpv4ToUint32(ip: string): number | null {
	const trimmed = ip.trim();
	if (!trimmed) return null;
	const rawParts = trimmed.split(".");
	if (rawParts.length !== 4) return null;
	const octets: number[] = [];
	for (const part of rawParts) {
		if (!/^\d{1,3}$/.test(part)) return null;
		const parsed = Number.parseInt(part, 10);
		if (parsed < 0 || parsed > 255) return null;
		octets.push(parsed);
	}
	const [p0 = 0, p1 = 0, p2 = 0, p3 = 0] = octets;
	return (((p0 << 24) | (p1 << 16) | (p2 << 8) | p3) >>> 0);
}

export function ipv4ToUint32(ip: string): number {
	const parsed = tryIpv4ToUint32(ip);
	if (parsed === null) {
		throw new Error(`Invalid IPv4 address: "${ip}"`);
	}
	return parsed;
}

export function uint32ToIpv4(uint32: number): string {
	const safe = uint32 >>> 0;
	return [
		(safe >>> 24) & 255,
		(safe >>> 16) & 255,
		(safe >>> 8) & 255,
		safe & 255,
	].join(".");
}

export function netmaskToCidrPrefix(netmask: string): number {
	const maskNum = tryIpv4ToUint32(netmask);
	if (maskNum === null) return 24;
	let prefix = 0;
	for (let i = 31; i >= 0; i--) {
		if ((maskNum & (1 << i)) !== 0) {
			prefix++;
		} else {
			break;
		}
	}
	return prefix;
}

export const netmaskToCidr = netmaskToCidrPrefix;

export function cidrPrefixToNetmask(prefix: number): string {
	const clamped = Math.max(0, Math.min(32, Math.floor(prefix)));
	if (clamped === 0) return "0.0.0.0";
	const mask = (0xffffffff << (32 - clamped)) >>> 0;
	return uint32ToIpv4(mask);
}

export function calculateSubnetDetails(ip: string, netmask: string): SubnetCalculationResult {
	const ipUint = ipv4ToUint32(ip);
	const cidrPrefix = netmaskToCidrPrefix(netmask);
	const maskUint = (cidrPrefix === 0 ? 0 : (0xffffffff << (32 - cidrPrefix))) >>> 0;
	const networkUint = (ipUint & maskUint) >>> 0;
	const broadcastUint = (networkUint | ((~maskUint) >>> 0)) >>> 0;
	const totalHosts = 2 ** (32 - cidrPrefix);
	const usableHosts = cidrPrefix >= 31 ? totalHosts : Math.max(0, totalHosts - 2);

	let firstUsableHost = uint32ToIpv4(networkUint);
	let lastUsableHost = uint32ToIpv4(broadcastUint);
	if (cidrPrefix < 31) {
		firstUsableHost = uint32ToIpv4(networkUint + 1);
		lastUsableHost = uint32ToIpv4(broadcastUint - 1);
	}

	return {
		networkAddress: uint32ToIpv4(networkUint),
		broadcastAddress: uint32ToIpv4(broadcastUint),
		cidrPrefix,
		cidr: `${uint32ToIpv4(networkUint)}/${cidrPrefix}`,
		totalHosts,
		usableHosts,
		firstUsableHost,
		lastUsableHost,
	};
}

export function isIpv4InSubnet(ip: string, networkAddress: string, cidrPrefix: number): boolean {
	const ipUint = tryIpv4ToUint32(ip);
	const netUint = tryIpv4ToUint32(networkAddress);
	if (ipUint === null || netUint === null) return false;
	const maskUint = (cidrPrefix === 0 ? 0 : (0xffffffff << (32 - cidrPrefix))) >>> 0;
	return (ipUint & maskUint) === (netUint & maskUint);
}

export const isIpInSubnet = isIpv4InSubnet;

export function isRfc1918PrivateIpv4(ip: string): boolean {
	const rawParts = ip.trim().split(".");
	if (rawParts.length !== 4) return false;
	const parts = rawParts.map(Number);
	if (parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) {
		return false;
	}
	const [p0 = 0, p1 = 0] = parts;
	if (p0 === 127 || p0 === 0) return false;
	if (p0 === 169 && p1 === 254) return false;
	if (p0 === 100 && p1 >= 64 && p1 <= 127) return false;
	if (p0 === 26 || p0 === 25) return false;
	if (p0 === 10) return true;
	if (p0 === 172 && p1 >= 16 && p1 <= 31) return true;
	return p0 === 192 && p1 === 168;
}

export const isPrivateRfc1918Ip = isRfc1918PrivateIpv4;
