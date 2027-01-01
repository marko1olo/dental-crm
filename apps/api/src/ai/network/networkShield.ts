/**
 * networkShield.ts — Enterprise Network Shield & SOCKS5/HTTPS Proxy Router for AI & Speech Bridges.
 */

import { Buffer } from "node:buffer";
import * as http from "node:http";
import * as https from "node:https";
import * as net from "node:net";
import * as stream from "node:stream";
import * as tls from "node:tls";
import { URL } from "node:url";
import { type SocksClientOptions, SocksClient } from "socks";
import type { Dispatcher } from "undici";
import { isLoopbackHostname } from "../../lib/publicOrigin.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	createProxiedDispatcher,
	createProxiedFetch,
	getDefaultFallbackSocks5Proxy,
	getGlobalProxyUrl,
	parseProxyUrl,
	type ProxyDispatcherOptions,
	type ProxyProtocol,
} from "./proxyDispatcher.js";

const logger = createApiLogger("networkShield");

function resolveTlsServername(connOpts: http.ClientRequestArgs, targetHost: string): string {
	const candidateServername =
		"servername" in connOpts && typeof connOpts.servername === "string"
			? connOpts.servername
			: undefined;
	const candidateHost =
		typeof connOpts.host === "string" ? connOpts.host : undefined;
	return candidateServername || candidateHost || targetHost;
}

export { getDefaultFallbackSocks5Proxy };

export interface NetworkShieldStatus {
	readonly enabled: boolean;
	readonly proxyUrlMasked: string | null;
	readonly protocol: ProxyProtocol | null;
	readonly host: string | null;
	readonly port: number | null;
	readonly hasAuth: boolean;
}

export interface NetworkShieldWsAgentOptions {
	readonly proxyUrl?: string | undefined;
	readonly targetUrl?: string | URL | undefined;
	readonly timeoutMs?: number | undefined;
	readonly rejectUnauthorized?: boolean | undefined;
}

function parseTargetUrl(targetUrl?: string | URL): URL | null {
	if (!targetUrl) return null;
	if (targetUrl instanceof URL) return targetUrl;
	const trimmed = targetUrl.trim();
	if (!URL.canParse(trimmed)) {
		logger.debug(
			{ targetUrlLength: trimmed.length },
			"Invalid target URL while evaluating networkShield proxy bypass",
		);
		return null;
	}
	return new URL(trimmed);
}

function isPlainHttpOrWsTarget(targetUrl?: string | URL): boolean {
	const parsed = parseTargetUrl(targetUrl);
	return parsed?.protocol === "ws:" || parsed?.protocol === "http:";
}

function hostMatchesNoProxyEntry(hostname: string, port: string, rawEntry: string): boolean {
	const entry = rawEntry.trim().toLowerCase();
	if (!entry) return false;
	if (entry === "*") return true;

	let patternHost = entry;
	let patternPort = "";
	if (entry.startsWith("[")) {
		const closingIdx = entry.indexOf("]");
		if (closingIdx === -1) return false;
		patternHost = entry.slice(1, closingIdx);
		if (entry[closingIdx + 1] === ":") {
			patternPort = entry.slice(closingIdx + 2);
		}
	} else {
		const lastColon = entry.lastIndexOf(":");
		if (lastColon !== -1 && entry.indexOf(":") === lastColon) {
			patternHost = entry.slice(0, lastColon);
			patternPort = entry.slice(lastColon + 1);
		}
	}

	if (patternPort && port && patternPort !== port) {
		return false;
	}

	const normalizedHost = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
	const normalizedPattern = patternHost.replace(/^\*?\./, "");
	if (!normalizedPattern) return false;
	return (
		normalizedHost === normalizedPattern ||
		normalizedHost.endsWith(`.${normalizedPattern}`)
	);
}

/**
 * Returns true when an ambient proxy should be bypassed for a target URL:
 * loopback addresses (127.0.0.0/8, localhost, ::1, *.localhost) or NO_PROXY/no_proxy entries.
 */
export function shouldBypassProxyForTarget(targetUrl?: string | URL): boolean {
	const parsed = parseTargetUrl(targetUrl);
	if (!parsed) return false;
	if (isLoopbackHostname(parsed.hostname)) {
		return true;
	}
	const noProxy = (process.env.NO_PROXY ?? process.env.no_proxy ?? "").trim();
	if (!noProxy) return false;
	const effectivePort =
		parsed.port ||
		(parsed.protocol === "https:" || parsed.protocol === "wss:" ? "443" : "80");
	return noProxy
		.split(",")
		.some((entry) => hostMatchesNoProxyEntry(parsed.hostname, effectivePort, entry));
}

export function isNetworkShieldEnabled(): boolean {
	const env = process.env;
	const useProxy = (env.USE_PROXY ?? "").trim().toLowerCase();
	if (["true", "1", "yes", "on"].includes(useProxy)) {
		return true;
	}
	if (["false", "0", "no", "off"].includes(useProxy)) {
		return false;
	}

	return Boolean(
		env.GLOBAL_LLM_PROXY_URL?.trim() ||
			env.LLM_PROXY?.trim() ||
			env.PROXY_URL?.trim() ||
			env.HTTPS_PROXY?.trim() ||
			env.https_proxy?.trim() ||
			env.HTTP_PROXY?.trim() ||
			env.http_proxy?.trim() ||
			env.ALL_PROXY?.trim() ||
			env.all_proxy?.trim() ||
			env.SOCKS_PROXY?.trim() ||
			env.socks_proxy?.trim(),
	);
}

export function resolveNetworkShieldProxyUrl(
	overrideUrl?: string,
): string | undefined {
	if (overrideUrl?.trim()) {
		return overrideUrl.trim();
	}

	const env = process.env;
	const useProxy = (env.USE_PROXY ?? "").trim().toLowerCase();

	if (["false", "0", "no", "off"].includes(useProxy)) {
		return undefined;
	}

	if (env.GLOBAL_LLM_PROXY_URL?.trim()) {
		return env.GLOBAL_LLM_PROXY_URL.trim();
	}

	if (["true", "1", "yes", "on"].includes(useProxy)) {
		return (
			env.PROXY_URL?.trim() ||
			env.HTTPS_PROXY?.trim() ||
			env.HTTP_PROXY?.trim() ||
			env.LLM_PROXY?.trim() ||
			getDefaultFallbackSocks5Proxy()
		);
	}

	return getGlobalProxyUrl();
}

export function maskProxyUrl(proxyUrl: string | undefined): string | null {
	if (!proxyUrl || typeof proxyUrl !== "string") {
		return null;
	}

	try {
		const parsed = new URL(
			/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(proxyUrl)
				? proxyUrl
				: `http://${proxyUrl}`,
		);
		if (parsed.password) {
			parsed.password = "***";
		}
		return parsed.toString();
	} catch {
		return proxyUrl.replace(
			/(:\/\/)([^:@\s]+):([^@\s]+)@/g,
			"$1$2:***@",
		);
	}
}

export function getNetworkShieldStatus(
	overrideUrl?: string,
): NetworkShieldStatus {
	const resolvedUrl = resolveNetworkShieldProxyUrl(overrideUrl);
	const enabled = isNetworkShieldEnabled() || Boolean(resolvedUrl);

	if (!enabled || !resolvedUrl) {
		return {
			enabled: false,
			proxyUrlMasked: null,
			protocol: null,
			host: null,
			port: null,
			hasAuth: false,
		};
	}

	const parsed = parseProxyUrl(resolvedUrl);
	if (!parsed) {
		return {
			enabled: false,
			proxyUrlMasked: maskProxyUrl(resolvedUrl),
			protocol: null,
			host: null,
			port: null,
			hasAuth: false,
		};
	}

	return {
		enabled: true,
		proxyUrlMasked: maskProxyUrl(resolvedUrl),
		protocol: parsed.protocol,
		host: parsed.host,
		port: parsed.port,
		hasAuth: Boolean(parsed.username || parsed.password),
	};
}

function openSocksProxiedConnection(
	socksParsed: ReturnType<typeof parseProxyUrl> & object,
	socksTypeVal: 4 | 5,
	agentTimeout: number,
	tlsRejectUnauthorized: boolean,
	connOpts: http.ClientRequestArgs,
	callback?: ((err: Error | null, stream: stream.Duplex) => void) | undefined,
): stream.Duplex | undefined {
	const emitErr = (err: Error) => {
		if (callback) {
			Reflect.apply(callback, undefined, [err]);
		}
	};
	const targetHost = String(
		connOpts.host || connOpts.hostname || "localhost",
	);
	const isSecure =
		connOpts.protocol === "https:" ||
		connOpts.protocol === "wss:" ||
		(connOpts.protocol !== "http:" &&
			connOpts.protocol !== "ws:" &&
			Number(connOpts.port || 443) === 443);
	const targetPort = Number(connOpts.port || (isSecure ? 443 : 80));

	const socksOptions: SocksClientOptions = {
		proxy: {
			host: socksParsed.host,
			port: socksParsed.port,
			type: socksTypeVal,
			...(socksParsed.username ? { userId: socksParsed.username } : {}),
			...(socksParsed.password ? { password: socksParsed.password } : {}),
		},
		command: "connect",
		destination: {
			host: targetHost,
			port: targetPort,
		},
		timeout: agentTimeout,
	};

	SocksClient.createConnection(socksOptions)
		.then((info) => {
			const socket = info.socket;

			if (!isSecure) {
				callback?.(null, socket);
				return;
			}

			const servername = resolveTlsServername(connOpts, targetHost);

			const tlsSocket = tls.connect({
				socket,
				host: targetHost,
				servername,
				rejectUnauthorized: tlsRejectUnauthorized,
				ALPNProtocols: ["http/1.1"],
			});

			const onSecureConnect = () => {
				tlsSocket.removeListener("error", onError);
				callback?.(null, tlsSocket);
			};

			const onError = (err: Error) => {
				tlsSocket.removeListener("secureConnect", onSecureConnect);
				try {
					socket.destroy();
				} catch (destroyErr) {
					logger.debug({ err: safeLogError(destroyErr) }, "SOCKS TLS error socket cleanup failed");
				}
				emitErr(err);
			};

			tlsSocket.once("secureConnect", onSecureConnect);
			tlsSocket.once("error", onError);
		})
		.catch((err) => {
			const errorInstance =
				err instanceof Error ? err : new Error(String(err));
			emitErr(errorInstance);
		});

	return undefined;
}

class NetworkShieldSocksAgent extends https.Agent {
	constructor(
		private readonly socksParsed: ReturnType<typeof parseProxyUrl> & object,
		private readonly socksTypeVal: 4 | 5,
		private readonly agentTimeout: number,
		private readonly tlsRejectUnauthorized: boolean,
	) {
		super({ timeout: agentTimeout });
	}

	override createConnection(
		connOpts: http.ClientRequestArgs,
		callback?: ((err: Error | null, stream: stream.Duplex) => void) | undefined,
	): stream.Duplex | undefined {
		return openSocksProxiedConnection(
			this.socksParsed,
			this.socksTypeVal,
			this.agentTimeout,
			this.tlsRejectUnauthorized,
			connOpts,
			callback,
		);
	}
}

class NetworkShieldHttpSocksAgent extends http.Agent {
	constructor(
		private readonly socksParsed: ReturnType<typeof parseProxyUrl> & object,
		private readonly socksTypeVal: 4 | 5,
		private readonly agentTimeout: number,
		private readonly tlsRejectUnauthorized: boolean,
	) {
		super({ timeout: agentTimeout });
	}

	override createConnection(
		connOpts: http.ClientRequestArgs,
		callback?: ((err: Error | null, stream: stream.Duplex) => void) | undefined,
	): stream.Duplex | undefined {
		return openSocksProxiedConnection(
			this.socksParsed,
			this.socksTypeVal,
			this.agentTimeout,
			this.tlsRejectUnauthorized,
			connOpts,
			callback,
		);
	}
}

function openHttpConnectProxiedConnection(
	httpParsed: ReturnType<typeof parseProxyUrl> & object,
	authHeaderVal: string | undefined,
	agentTimeout: number,
	tlsRejectUnauthorized: boolean,
	connOpts: http.ClientRequestArgs,
	callback?: ((err: Error | null, stream: stream.Duplex) => void) | undefined,
): stream.Duplex | undefined {
	const emitErr = (err: Error) => {
		if (callback) {
			Reflect.apply(callback, undefined, [err]);
		}
	};
	const targetHost = String(
		connOpts.host || connOpts.hostname || "localhost",
	);
	const isSecure =
		connOpts.protocol === "https:" ||
		connOpts.protocol === "wss:" ||
		(connOpts.protocol !== "http:" &&
			connOpts.protocol !== "ws:" &&
			Number(connOpts.port || 443) === 443);
	const targetPort = Number(connOpts.port || (isSecure ? 443 : 80));

	const req = http.request({
		host: httpParsed.host,
		port: httpParsed.port,
		method: "CONNECT",
		path: `${targetHost}:${targetPort}`,
		headers: {
			Host: `${targetHost}:${targetPort}`,
			...(authHeaderVal ? { "Proxy-Authorization": authHeaderVal } : {}),
		},
		timeout: agentTimeout,
	});

	req.on("connect", (res, socket, _head) => {
		if (res.statusCode !== 200) {
			emitErr(
				new Error(
					`Proxy CONNECT tunnel failed with status: ${res.statusCode} ${res.statusMessage || ""}`,
				),
			);
			return;
		}

		if (!isSecure) {
			callback?.(null, socket);
			return;
		}

		const servername = resolveTlsServername(connOpts, targetHost);

		const tlsSocket = tls.connect({
			socket,
			host: targetHost,
			servername,
			rejectUnauthorized: tlsRejectUnauthorized,
			ALPNProtocols: ["http/1.1"],
		});

		const onSecureConnect = () => {
			tlsSocket.removeListener("error", onError);
			callback?.(null, tlsSocket);
		};

		const onError = (err: Error) => {
			tlsSocket.removeListener("secureConnect", onSecureConnect);
			try {
				socket.destroy();
			} catch (destroyErr) {
				logger.debug({ err: safeLogError(destroyErr) }, "HTTP CONNECT TLS error socket cleanup failed");
			}
			emitErr(err);
		};

		tlsSocket.once("secureConnect", onSecureConnect);
		tlsSocket.once("error", onError);
	});

	req.on("error", (err) => emitErr(err));
	req.on("timeout", () => {
		req.destroy(new Error(`Proxy CONNECT connection timed out after ${agentTimeout}ms`));
	});
	req.end();

	return undefined;
}

class NetworkShieldHttpConnectAgent extends https.Agent {
	constructor(
		private readonly httpParsed: ReturnType<typeof parseProxyUrl> & object,
		private readonly authHeaderVal: string | undefined,
		private readonly agentTimeout: number,
		private readonly tlsRejectUnauthorized: boolean,
	) {
		super({ timeout: agentTimeout });
	}

	override createConnection(
		connOpts: http.ClientRequestArgs,
		callback?: ((err: Error | null, stream: stream.Duplex) => void) | undefined,
	): stream.Duplex | undefined {
		return openHttpConnectProxiedConnection(
			this.httpParsed,
			this.authHeaderVal,
			this.agentTimeout,
			this.tlsRejectUnauthorized,
			connOpts,
			callback,
		);
	}
}

class NetworkShieldHttpPlainConnectAgent extends http.Agent {
	constructor(
		private readonly httpParsed: ReturnType<typeof parseProxyUrl> & object,
		private readonly authHeaderVal: string | undefined,
		private readonly agentTimeout: number,
		private readonly tlsRejectUnauthorized: boolean,
	) {
		super({ timeout: agentTimeout });
	}

	override createConnection(
		connOpts: http.ClientRequestArgs,
		callback?: ((err: Error | null, stream: stream.Duplex) => void) | undefined,
	): stream.Duplex | undefined {
		return openHttpConnectProxiedConnection(
			this.httpParsed,
			this.authHeaderVal,
			this.agentTimeout,
			this.tlsRejectUnauthorized,
			connOpts,
			callback,
		);
	}
}

export function createNetworkShieldWsAgent(
	options?: NetworkShieldWsAgentOptions,
): https.Agent | http.Agent | null {
	if (!options?.proxyUrl?.trim() && shouldBypassProxyForTarget(options?.targetUrl)) {
		return null;
	}

	const resolvedUrl = resolveNetworkShieldProxyUrl(options?.proxyUrl);
	if (!resolvedUrl) {
		return null;
	}

	const parsed = parseProxyUrl(resolvedUrl);
	if (!parsed) {
		return null;
	}

	const timeout = options?.timeoutMs ?? 30000;
	const rejectUnauthorized = options?.rejectUnauthorized ?? true;
	const usePlainHttpAgent = isPlainHttpOrWsTarget(options?.targetUrl);

	if (parsed.protocol.startsWith("socks")) {
		const socksType: 4 | 5 =
			parsed.socksType ?? (parsed.protocol.startsWith("socks4") ? 4 : 5);

		return usePlainHttpAgent
			? new NetworkShieldHttpSocksAgent(parsed, socksType, timeout, rejectUnauthorized)
			: new NetworkShieldSocksAgent(parsed, socksType, timeout, rejectUnauthorized);
	}

	const authHeader = parsed.username
		? `Basic ${Buffer.from(
				`${parsed.username}:${parsed.password || ""}`,
			).toString("base64")}`
		: undefined;

	return usePlainHttpAgent
		? new NetworkShieldHttpPlainConnectAgent(parsed, authHeader, timeout, rejectUnauthorized)
		: new NetworkShieldHttpConnectAgent(parsed, authHeader, timeout, rejectUnauthorized);
}

const cachedWsAgents = new Map<string, https.Agent | http.Agent>();

export function getNetworkShieldWsAgent(
	overrideUrl?: string,
	targetUrl?: string | URL,
): https.Agent | http.Agent | null {
	if (!overrideUrl?.trim() && shouldBypassProxyForTarget(targetUrl)) {
		return null;
	}

	const resolvedUrl = resolveNetworkShieldProxyUrl(overrideUrl);
	if (!resolvedUrl) {
		cachedWsAgents.clear();
		return null;
	}

	const usePlainHttpAgent = isPlainHttpOrWsTarget(targetUrl);
	const cacheKey = `${resolvedUrl}|${usePlainHttpAgent ? "http" : "https"}`;
	const existing = cachedWsAgents.get(cacheKey);
	if (existing) {
		return existing;
	}

	const created = createNetworkShieldWsAgent({
		proxyUrl: resolvedUrl,
		targetUrl,
	});
	if (!created) {
		return null;
	}
	if (cachedWsAgents.size >= 8) {
		cachedWsAgents.clear();
	}
	cachedWsAgents.set(cacheKey, created);
	return created;
}

export function getNetworkShieldDispatcher(
	overrideUrl?: string,
	options?: ProxyDispatcherOptions,
): Dispatcher | null {
	const resolvedUrl = resolveNetworkShieldProxyUrl(overrideUrl);
	if (!resolvedUrl) {
		return null;
	}
	return createProxiedDispatcher(resolvedUrl, options);
}

export function getNetworkShieldFetch(
	overrideUrl?: string,
	options?: ProxyDispatcherOptions,
): typeof fetch {
	const resolvedUrl = resolveNetworkShieldProxyUrl(overrideUrl);
	if (!resolvedUrl) {
		return globalThis.fetch;
	}
	return createProxiedFetch(resolvedUrl, options);
}

export async function probeProxyConnectivity(
	proxyUrl?: string,
	timeoutMs = 5000,
): Promise<{ success: boolean; latencyMs: number; error?: string }> {
	const resolvedUrl = resolveNetworkShieldProxyUrl(proxyUrl);
	if (!resolvedUrl) {
		return {
			success: false,
			latencyMs: 0,
			error: "No proxy URL configured",
		};
	}

	const parsed = parseProxyUrl(resolvedUrl);
	if (!parsed) {
		return {
			success: false,
			latencyMs: 0,
			error: `Unsupported or invalid proxy URL: ${maskProxyUrl(resolvedUrl)}`,
		};
	}

	const startTime = Date.now();

	return new Promise((resolve) => {
		const targetHost = "generativelanguage.googleapis.com";
		const targetPort = 443;

		if (parsed.protocol.startsWith("socks")) {
			const socksType: 4 | 5 =
				parsed.socksType ?? (parsed.protocol.startsWith("socks4") ? 4 : 5);

			SocksClient.createConnection({
				proxy: {
					host: parsed.host,
					port: parsed.port,
					type: socksType,
					...(parsed.username ? { userId: parsed.username } : {}),
					...(parsed.password ? { password: parsed.password } : {}),
				},
				command: "connect",
				destination: {
					host: targetHost,
					port: targetPort,
				},
				timeout: timeoutMs,
			})
				.then((info) => {
					const latencyMs = Date.now() - startTime;
					try {
						info.socket.destroy();
					} catch (destroyErr) {
						logger.debug({ err: safeLogError(destroyErr) }, "SOCKS probe socket cleanup failed");
					}
					resolve({ success: true, latencyMs });
				})
				.catch((err) => {
					resolve({
						success: false,
						latencyMs: Date.now() - startTime,
						error: err instanceof Error ? err.message : String(err),
					});
				});
			return;
		}

		const authHeader = parsed.username
			? `Basic ${Buffer.from(
					`${parsed.username}:${parsed.password || ""}`,
				).toString("base64")}`
			: undefined;

		const req = http.request({
			host: parsed.host,
			port: parsed.port,
			method: "CONNECT",
			path: `${targetHost}:${targetPort}`,
			headers: {
				Host: `${targetHost}:${targetPort}`,
				...(authHeader ? { "Proxy-Authorization": authHeader } : {}),
			},
			timeout: timeoutMs,
		});

		req.on("connect", (res, socket) => {
			const latencyMs = Date.now() - startTime;
			try {
				socket.destroy();
			} catch (destroyErr) {
				logger.debug({ err: safeLogError(destroyErr) }, "HTTP CONNECT probe socket cleanup failed");
			}
			if (res.statusCode === 200) {
				resolve({ success: true, latencyMs });
			} else {
				resolve({
					success: false,
					latencyMs,
					error: `Proxy returned HTTP ${res.statusCode} ${res.statusMessage || ""}`,
				});
			}
		});

		req.on("error", (err: unknown) => {
			resolve({
				success: false,
				latencyMs: Date.now() - startTime,
				error: err instanceof Error ? err.message : String(err),
			});
		});

		req.on("timeout", () => {
			req.destroy();
			resolve({
				success: false,
				latencyMs: Date.now() - startTime,
				error: `Proxy connection probe timed out after ${timeoutMs}ms`,
			});
		});

		req.end();
	});
}
