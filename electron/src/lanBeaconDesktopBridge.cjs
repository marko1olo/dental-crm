/**
 * DENTE Dental CRM — Desktop LAN / Wi-Fi Pairing & Discovery Bridge
 *
 * Preserves and modularizes LAN pairing bridge (commit cafa05ed7b):
 * - Selects physical RFC 1918 LAN IPv4 interfaces while filtering virtual/VPN adapters.
 * - Probes clinic API `/api/health/discovery` endpoints over HTTP with AbortSignal timeouts.
 * - Discovers clinic servers on UDP port 4101 (DENTE LAN Beacon).
 * - Resolves and persists `clinicServerUrl` in `userData/runtime.json`.
 */

const dgram = require("node:dgram");
const https = require("node:https");
const net = require("node:net");
const os = require("node:os");
const { createDesktopLogger } = require("./desktopLogger.cjs");

const logger = createDesktopLogger("LanBeaconBridge");
const DEFAULT_LAN_BEACON_PORT = 4101;
const DEFAULT_LAN_HTTPS_PORT = 4443;
const CANONICAL_LAN_MDNS_HOST = "dente.local";
const CANONICAL_LAN_DNS_SUFFIX = "lan.dentecrm.ru";
const VIRTUAL_ADAPTER_PATTERNS = [
	/vethernet/i,
	/wsl/i,
	/hyper-v/i,
	/virtualbox/i,
	/vbox/i,
	/docker/i,
	/tap[-_]?/i,
	/tun[-_]?/i,
	/zerotier/i,
	/tailscale/i,
	/wireguard/i,
	/radmin/i,
	/hamachi/i,
	/openvpn/i,
	/vmware/i,
	/vmnet/i,
	/loopback/i,
	/bluetooth/i,
	/awdl/i,
	/llw/i,
	/utun/i,
];

/**
 * Allowlist for PHI-bearing upload targets (migration NDJSON ingest):
 * only loopback or RFC 1918 private IPv4 hosts — a compromised renderer must not
 * be able to point patient-data streams at an arbitrary external host.
 */
function isLoopbackOrPrivateUrl(rawUrl) {
	if (typeof rawUrl !== "string" || rawUrl.length === 0 || rawUrl.length > 2048) return false;
	let url;
	try {
		url = new URL(rawUrl);
	} catch {
		return false;
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") return false;
	if (url.username || url.password) return false;
	const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
	if (host === "localhost" || host.endsWith(".localhost")) return true;
	if (host === "::1" || host === "::") return true;
	if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
	if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return isPrivateIpv4(host);
	return false;
}

function isCredentialFreeHttpUrl(rawUrl) {
	if (typeof rawUrl !== "string" || rawUrl.length === 0 || rawUrl.length > 2048) return false;
	let url;
	try {
		url = new URL(rawUrl);
	} catch {
		return false;
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") return false;
	if (url.username || url.password) return false;
	return true;
}

function isStrictLoopbackUrl(rawUrl) {
	if (!isCredentialFreeHttpUrl(rawUrl)) return false;
	const url = new URL(rawUrl);
	const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
	if (host === "localhost" || host.endsWith(".localhost")) return true;
	if (host === "::1") return true;
	if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) {
		const octets = host.split(".").map((seg) => Number.parseInt(seg, 10));
		return octets.length === 4 && octets.every((p) => Number.isInteger(p) && p >= 0 && p <= 255);
	}
	return false;
}

/**
 * Allows HTTPS cloud/LAN endpoints or cleartext HTTP strictly on loopback hosts,
 * always rejecting embedded credentials and external cleartext HTTP.
 */
function isHttpsOrStrictLoopbackUrl(rawUrl) {
	if (!isCredentialFreeHttpUrl(rawUrl)) return false;
	const url = new URL(rawUrl);
	if (url.protocol === "https:") return true;
	return isStrictLoopbackUrl(rawUrl);
}

/**
 * Allows HTTPS cloud/LAN endpoints or cleartext HTTP strictly on loopback/RFC1918 hosts,
 * always rejecting embedded credentials so bearer tokens never ride cleartext to public hosts.
 */
function isHttpsOrLoopbackPrivateUrl(rawUrl) {
	if (!isCredentialFreeHttpUrl(rawUrl)) return false;
	const url = new URL(rawUrl);
	if (url.protocol === "https:") return true;
	return isLoopbackOrPrivateUrl(rawUrl);
}

function isPrivateIpv4(ip) {
	if (!ip || typeof ip !== "string") return false;
	const parts = ip.split(".").map((seg) => Number.parseInt(seg, 10));
	if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) {
		return false;
	}
	const [p0, p1] = parts;
	if (p0 === 127 || p0 === 0 || p0 === 26) return false;
	if (p0 === 169 && p1 === 254) return false;
	if (p0 === 100 && p1 >= 64 && p1 <= 127) return false;
	if (p0 === 10) return true;
	if (p0 === 172 && p1 >= 16 && p1 <= 31) return true;
	if (p0 === 192 && p1 === 168) return true;
	return false;
}

function getLocalPhysicalLanAddresses() {
	const interfaces = os.networkInterfaces();
	const candidates = [];

	for (const [name, addrs] of Object.entries(interfaces)) {
		if (!Array.isArray(addrs)) continue;
		const isVirtual = VIRTUAL_ADAPTER_PATTERNS.some((pat) => pat.test(name));
		if (isVirtual) continue;

		for (const addr of addrs) {
			if (!addr || addr.internal || addr.family !== "IPv4") continue;
			if (!isPrivateIpv4(addr.address)) continue;
			const isWifi = /wi-?fi|wlan|wireless/i.test(name);
			const isEthernet = /eth|en\d+|ethernet|lan/i.test(name);
			candidates.push({
				name,
				address: addr.address,
				netmask: addr.netmask,
				isWifi,
				isEthernet,
				score: isEthernet ? 100 : isWifi ? 80 : 50,
			});
		}
	}

	candidates.sort((a, b) => b.score - a.score);
	return candidates;
}

function resolveConfiguredClinicServerUrl(runtimeConfig = {}, workstationConfig = null) {
	const fromEnv = (process.env.DENTE_CLINIC_SERVER_URL || process.env.DENTE_API_URL || "").trim();
	const fromWorkstation =
		workstationConfig && typeof workstationConfig.clinicServerUrl === "string"
			? workstationConfig.clinicServerUrl.trim()
			: "";
	const fromRuntime =
		typeof runtimeConfig?.clinicServerUrl === "string" ? runtimeConfig.clinicServerUrl.trim() : "";
	const raw = fromEnv || fromWorkstation || fromRuntime;
	if (!raw) return null;
	try {
		const parsed = new URL(raw);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
		if (parsed.username || parsed.password) return null;
		return parsed.origin;
	} catch (err) {
		logger.warn("Invalid configured clinicServerUrl", { raw, error: err instanceof Error ? err.message : String(err) });
		return null;
	}
}

async function probeClinicDiscoveryEndpoint(baseUrl, timeoutMs = 1500, options = {}) {
	if (!baseUrl) return { reachable: false, error: "Empty server URL" };
	const cleanBase = baseUrl.replace(/\/+$/, "");

	if (cleanBase.startsWith("https://") && typeof options.caCertPem === "string" && options.caCertPem.trim()) {
		const MAX_DISCOVERY_RESPONSE_BYTES = 256 * 1024;
		const safeTimeoutMs = Math.max(50, Number(timeoutMs) || 1500);
		return await new Promise((resolve) => {
			let settled = false;
			let req = null;
			const finish = (result) => {
				if (settled) return;
				settled = true;
				clearTimeout(deadlineTimer);
				if (!result.reachable && req && !req.destroyed) {
					req.destroy();
				}
				resolve(result);
			};
			const deadlineTimer = setTimeout(() => {
				finish({
					reachable: false,
					baseUrl: cleanBase,
					error: `Discovery timeout (${safeTimeoutMs}ms)`,
				});
			}, safeTimeoutMs);
			if (typeof deadlineTimer.unref === "function") deadlineTimer.unref();
			try {
				const parsed = new URL(`${cleanBase}/api/health/discovery`);
				req = https.request(
					{
						hostname: parsed.hostname,
						port: parsed.port ? Number(parsed.port) : DEFAULT_LAN_HTTPS_PORT,
						path: `${parsed.pathname}${parsed.search}`,
						method: "GET",
						ca: options.caCertPem,
						rejectUnauthorized: true,
						headers: {
							"x-dente-client": "desktop-lan-bridge",
							Connection: "close",
						},
						timeout: safeTimeoutMs,
					},
					(res) => {
						const chunks = [];
						let totalBytes = 0;
						res.on("data", (chunk) => {
							if (settled) return;
							const bufChunk = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
							totalBytes += bufChunk.length;
							if (totalBytes > MAX_DISCOVERY_RESPONSE_BYTES) {
								finish({
									reachable: false,
									baseUrl: cleanBase,
									error: "Discovery response exceeded maximum size",
								});
								res.destroy();
								return;
							}
							chunks.push(bufChunk);
						});
						res.on("error", (resErr) => {
							finish({
								reachable: false,
								baseUrl: cleanBase,
								error: resErr instanceof Error ? resErr.message : String(resErr),
							});
						});
						res.on("aborted", () => {
							finish({
								reachable: false,
								baseUrl: cleanBase,
								error: "Discovery response aborted",
							});
						});
						res.on("end", () => {
							const status = res.statusCode || 0;
							if (status < 200 || status >= 300) {
								finish({ reachable: false, status, baseUrl: cleanBase, error: `HTTP ${status}` });
								return;
							}
							try {
								const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
								finish({ reachable: true, baseUrl: cleanBase, discovery: data });
							} catch (parseErr) {
								finish({
									reachable: false,
									baseUrl: cleanBase,
									error: parseErr instanceof Error ? parseErr.message : String(parseErr),
								});
							}
						});
					},
				);
				req.on("timeout", () => {
					finish({
						reachable: false,
						baseUrl: cleanBase,
						error: `Discovery timeout (${safeTimeoutMs}ms)`,
					});
				});
				req.on("error", (err) => {
					finish({
						reachable: false,
						baseUrl: cleanBase,
						error: err instanceof Error ? err.message : String(err),
					});
				});
				req.end();
			} catch (err) {
				finish({
					reachable: false,
					baseUrl: cleanBase,
					error: err instanceof Error ? err.message : String(err),
				});
			}
		});
	}

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	if (typeof timer.unref === "function") timer.unref();

	try {
		const res = await fetch(`${cleanBase}/api/health/discovery`, {
			method: "GET",
			headers: { "x-dente-client": "desktop-lan-bridge" },
			signal: controller.signal,
		});
		if (!res.ok) {
			return { reachable: false, status: res.status, error: `HTTP ${res.status}` };
		}
		const data = await res.json();
		return { reachable: true, baseUrl: cleanBase, discovery: data };
	} catch (err) {
		return {
			reachable: false,
			baseUrl: cleanBase,
			error: err instanceof Error ? err.message : String(err),
		};
	} finally {
		clearTimeout(timer);
	}
}

function probeLanServersViaUdp(options = {}) {
	const beaconPort = Number(options.port || DEFAULT_LAN_BEACON_PORT);
	const timeoutMs = Number(options.timeoutMs || 1200);
	const broadcastAddr = options.broadcastAddress || "255.255.255.255";

	return new Promise((resolve) => {
		const found = new Map();
		const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
		let settled = false;

		const finish = () => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			try {
				socket.close();
			} catch (closeErr) {
				logger.warn("Failed to close LAN discovery UDP socket", closeErr);
			}
			resolve(Array.from(found.values()));
		};

		const timer = setTimeout(finish, timeoutMs);
		if (typeof timer.unref === "function") timer.unref();

		socket.on("error", (err) => {
			logger.warn("LAN UDP probe socket error", err);
			finish();
		});

		socket.on("message", (msg, rinfo) => {
			try {
				const parsed = JSON.parse(msg.toString("utf8"));
				if (parsed && (parsed.service === "dental-crm" || parsed.serverId || parsed.apiPort || parsed.httpsPort)) {
					const httpsPort = Number(parsed.httpsPort || DEFAULT_LAN_HTTPS_PORT);
					const apiPort = Number(parsed.apiPort || httpsPort);
					const host = parsed.primaryIp || rinfo.address;
					const rawHex = typeof parsed.clinicHexId === "string" ? parsed.clinicHexId.trim().toLowerCase() : "";
					const safeHex = /^[a-f0-9]{6,32}$/.test(rawHex) ? rawHex : "";
					const explicitOrigin = typeof parsed.lanHttpsOrigin === "string" && /^https:\/\//i.test(parsed.lanHttpsOrigin)
						? parsed.lanHttpsOrigin.replace(/\/+$/, "")
						: null;
					const dashedIp = isPrivateIpv4(host) ? host.replace(/\./g, "-") : "";
					const ipUrl = isPrivateIpv4(host) ? `https://${host}:${httpsPort}` : null;
					const mdnsUrl = `https://${CANONICAL_LAN_MDNS_HOST}:${httpsPort}`;
					const url = explicitOrigin
						|| (dashedIp && safeHex
							? `https://${dashedIp}.${safeHex}.${CANONICAL_LAN_DNS_SUFFIX}:${httpsPort}`
							: ipUrl || mdnsUrl);
					const dedupeKey = isPrivateIpv4(host) ? `${host}:${httpsPort}` : url;
					found.set(dedupeKey, {
						url,
						mdnsUrl,
						ipUrl,
						address: host,
						apiPort,
						httpsPort,
						clinicHexId: safeHex || null,
						serverName: parsed.serverName || "DENTE Clinic Server",
						serverId: parsed.serverId || null,
						version: parsed.version || null,
					});
				}
			} catch (parseErr) {
				logger.debug("Ignored non-JSON UDP packet during LAN probe", {
					from: rinfo?.address,
					error: parseErr instanceof Error ? parseErr.message : String(parseErr),
				});
			}
		});

		socket.bind(0, "0.0.0.0", () => {
			try {
				socket.setBroadcast(true);
				const probeBuf = Buffer.from(JSON.stringify({ type: "DENTE_DISCOVERY_PROBE", ts: Date.now() }), "utf8");
				socket.send(probeBuf, 0, probeBuf.length, beaconPort, broadcastAddr, (sendErr) => {
					if (sendErr) {
						logger.warn("Failed to send LAN discovery broadcast", sendErr);
					}
				});
			} catch (err) {
				logger.warn("LAN UDP probe setup failed", err);
				finish();
			}
		});
	});
}

/**
 * Auto-reconnects a paired client_workstation after router reboot / DHCP IP change (e.g. .102 -> .105)
 * WITHOUT losing Outbox data and WITHOUT asking staff to re-enter the 6-digit PIN.
 *
 * Security guarantees:
 * 1. If currentBaseUrl responds with pinned Local Root CA, keeps it unchanged.
 * 2. On failure, probes UDP :4101 LAN beacon for clinic servers matching expectedClinicHexId (when set).
 * 3. Cryptographically verifies candidate HTTPS endpoint with pinned `caCertPem` (`rejectUnauthorized: true`)
 *    and confirms `clinicHexId` match before returning `relocated: true`.
 */
async function rediscoverRelocatedClinicServer(options = {}) {
	const currentBaseUrl =
		typeof options.currentBaseUrl === "string" && options.currentBaseUrl.trim()
			? options.currentBaseUrl.trim().replace(/\/+$/, "")
			: null;
	const expectedHex =
		typeof options.expectedClinicHexId === "string" && options.expectedClinicHexId.trim()
			? options.expectedClinicHexId.trim().toLowerCase()
			: null;
	const caCertPem =
		typeof options.caCertPem === "string" && options.caCertPem.trim()
			? options.caCertPem
			: null;
	const timeoutMs = Math.max(200, Math.min(10_000, Number(options.timeoutMs) || 1500));
	const probeUdpFn =
		typeof options.probeUdpFn === "function" ? options.probeUdpFn : probeLanServersViaUdp;
	const probeEndpointFn =
		typeof options.probeEndpointFn === "function"
			? options.probeEndpointFn
			: probeClinicDiscoveryEndpoint;

	if (currentBaseUrl) {
		const currentProbe = await probeEndpointFn(currentBaseUrl, Math.min(timeoutMs, 1200), {
			caCertPem,
		});
		if (currentProbe && currentProbe.reachable) {
			return {
				ok: true,
				relocated: false,
				activeBaseUrl: currentBaseUrl,
				previousBaseUrl: currentBaseUrl,
				discovery: currentProbe.discovery || null,
			};
		}
	}

	let discoveredServers = [];
	try {
		const res = await probeUdpFn({ timeoutMs });
		discoveredServers = Array.isArray(res) ? res : [];
	} catch (err) {
		logger.warn("LAN UDP re-discovery failed during DHCP IP relocation", {
			error: err instanceof Error ? err.message : String(err),
		});
		return {
			ok: false,
			relocated: false,
			activeBaseUrl: currentBaseUrl,
			previousBaseUrl: currentBaseUrl,
			reason: "udp_discovery_failed",
			candidatesChecked: 0,
		};
	}

	const seenOrigins = new Set();
	if (currentBaseUrl) seenOrigins.add(currentBaseUrl);
	let candidatesChecked = 0;

	for (const server of discoveredServers) {
		if (!server || typeof server !== "object") continue;
		const advertisedHex =
			typeof server.clinicHexId === "string" ? server.clinicHexId.trim().toLowerCase() : "";
		if (expectedHex && advertisedHex && advertisedHex !== expectedHex) {
			continue;
		}

		const candidateOrigins = [server.ipUrl, server.url, server.mdnsUrl].filter(
			(u) => typeof u === "string" && /^https?:\/\//i.test(u.trim()),
		);
		for (const rawOrigin of candidateOrigins) {
			const cleanOrigin = rawOrigin.trim().replace(/\/+$/, "");
			if (seenOrigins.has(cleanOrigin)) continue;
			seenOrigins.add(cleanOrigin);
			candidatesChecked += 1;

			const probe = await probeEndpointFn(cleanOrigin, Math.min(timeoutMs, 1500), { caCertPem });
			if (!probe || !probe.reachable) continue;

			const disc = probe.discovery && typeof probe.discovery === "object" ? probe.discovery : null;
			const discHex =
				disc && typeof disc.clinicHexId === "string" ? disc.clinicHexId.trim().toLowerCase() : "";
			if (expectedHex) {
				const resolvedHex = discHex || advertisedHex;
				if (!resolvedHex || resolvedHex !== expectedHex) {
					continue;
				}
			}

			return {
				ok: true,
				relocated: true,
				activeBaseUrl: cleanOrigin,
				previousBaseUrl: currentBaseUrl,
				address: typeof server.address === "string" ? server.address : null,
				clinicHexId: discHex || advertisedHex || null,
				serverId:
					(disc && typeof disc.serverId === "string" ? disc.serverId : null) ||
					(typeof server.serverId === "string" ? server.serverId : null),
				discovery: disc,
				candidatesChecked,
			};
		}
	}

	return {
		ok: false,
		relocated: false,
		activeBaseUrl: currentBaseUrl,
		previousBaseUrl: currentBaseUrl,
		reason: "no_verified_clinic_server_found",
		candidatesChecked,
	};
}

function isPrivateOrLoopbackIpv4(ip) {
	const parts = ip.split(".").map((p) => Number(p));
	if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
		return false;
	}
	const [a, b] = parts;
	if (a === 127) return true;
	if (a === 10) return true;
	if (a === 172 && b >= 16 && b <= 31) return true;
	if (a === 192 && b === 168) return true;
	return false;
}

function isAllowedKktHost(rawHost) {
	if (typeof rawHost !== "string") return false;
	const trimmed = rawHost.trim().toLowerCase();
	if (!trimmed || /[\s/@\\]/.test(trimmed)) return false;
	const unbracketed =
		trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed.slice(1, -1) : trimmed;
	if (unbracketed === "localhost" || unbracketed === "dente.local") return true;
	const family = net.isIP(unbracketed);
	if (family === 4) {
		return isPrivateOrLoopbackIpv4(unbracketed);
	}
	if (family === 6) {
		if (unbracketed === "::1") return true;
		if (unbracketed.startsWith("::ffff:")) {
			return isPrivateOrLoopbackIpv4(unbracketed.slice(7));
		}
		const firstHex = unbracketed.split(":")[0] || "";
		if (firstHex.length >= 2) {
			const firstByte = Number.parseInt(firstHex.slice(0, 2), 16);
			if (Number.isInteger(firstByte) && (firstByte === 0xfc || firstByte === 0xfd)) {
				return true;
			}
		}
		return false;
	}
	return false;
}

module.exports = {
	DEFAULT_LAN_BEACON_PORT,
	DEFAULT_LAN_HTTPS_PORT,
	CANONICAL_LAN_MDNS_HOST,
	CANONICAL_LAN_DNS_SUFFIX,
	isPrivateIpv4,
	isAllowedKktHost,
	isCredentialFreeHttpUrl,
	isStrictLoopbackUrl,
	isHttpsOrStrictLoopbackUrl,
	isHttpsOrLoopbackPrivateUrl,
	isLoopbackOrPrivateUrl,
	getLocalPhysicalLanAddresses,
	resolveConfiguredClinicServerUrl,
	probeClinicDiscoveryEndpoint,
	probeLanServersViaUdp,
	rediscoverRelocatedClinicServer,
};
