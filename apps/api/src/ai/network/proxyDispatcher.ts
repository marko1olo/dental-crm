/**
 * proxyDispatcher.ts — SOCKS5 / HTTPS / HTTP Centralized Proxy Dispatcher for LLM Network Routing.
 */

import { Buffer } from "node:buffer";
import * as net from "node:net";
import * as tls from "node:tls";
import { URL } from "node:url";
import { type SocksClientOptions, SocksClient } from "socks";
import {
	Agent,
	type Dispatcher,
	ProxyAgent,
	buildConnector,
	fetch as undiciFetch,
} from "undici";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("aiProxyDispatcher");

export type ProxyProtocol =
	| "http"
	| "https"
	| "socks"
	| "socks4"
	| "socks4a"
	| "socks5"
	| "socks5h";

export interface ParsedProxy {
	readonly rawUrl: string;
	readonly protocol: ProxyProtocol;
	readonly host: string;
	readonly port: number;
	readonly username?: string | undefined;
	readonly password?: string | undefined;
	readonly auth?: string | undefined;
	readonly socksType?: (4 | 5) | undefined;
}

export interface ProxyDispatcherOptions {
	readonly proxyUrl?: string | undefined;
	readonly timeoutMs?: number | undefined;
	readonly keepAliveTimeoutMs?: number | undefined;
	readonly rejectUnauthorized?: boolean | undefined;
	readonly proxyTunnel?: boolean | undefined;
}

export interface ProxiedSdkOptions {
	readonly fetch?: typeof fetch | undefined;
	readonly dispatcher?: Dispatcher | undefined;
	readonly proxyUrl?: string | undefined;
	readonly requestOptions?: {
		readonly customHeaders?: Record<string, string> | undefined;
		readonly fetch?: typeof fetch | undefined;
	} | undefined;
	readonly [key: string]: unknown;
}

export type FetchInput = string | URL | globalThis.Request;

const SUPPORTED_PROTOCOLS = new Set<string>([
	"http",
	"https",
	"socks",
	"socks4",
	"socks4a",
	"socks5",
	"socks5h",
]);

function asSupportedProxyProtocol(raw: string): ProxyProtocol | null {
	const normalized = raw.replace(/:$/, "").toLowerCase();
	switch (normalized) {
		case "http":
		case "https":
		case "socks":
		case "socks4":
		case "socks4a":
		case "socks5":
		case "socks5h":
			return normalized;
		default:
			return null;
	}
}

export function isProxyProtocolSupported(protocol: string): boolean {
	return SUPPORTED_PROTOCOLS.has(protocol.replace(/:$/, "").toLowerCase());
}

/**
 * Returns the fallback SOCKS5 proxy URL strictly from environment variables.
 * Never hardcode proxy credentials in source code.
 */
export function getDefaultFallbackSocks5Proxy(): string | undefined {
	const candidate =
		process.env.GLOBAL_LLM_PROXY_URL?.trim() ||
		process.env.DEFAULT_FALLBACK_SOCKS5_PROXY?.trim() ||
		"";
	return candidate.length > 0 ? candidate : undefined;
}

export function getGlobalProxyUrl(provider?: string): string | undefined {
	const env = process.env;
	const useProxy = (env.USE_PROXY ?? "").trim().toLowerCase();

	if (["false", "0", "no", "off"].includes(useProxy)) {
		return undefined;
	}

	if (provider) {
		const providerKey = `${provider.toUpperCase()}_PROXY`;
		if (env[providerKey] && env[providerKey]?.trim()) {
			return env[providerKey]?.trim();
		}
	}

	if (env.GLOBAL_LLM_PROXY_URL?.trim()) return env.GLOBAL_LLM_PROXY_URL.trim();
	if (env.LLM_PROXY_URL?.trim()) return env.LLM_PROXY_URL.trim();
	if (env.PROXY_URL?.trim()) return env.PROXY_URL.trim();
	if (env.LLM_PROXY?.trim()) return env.LLM_PROXY.trim();
	if (env.HTTPS_PROXY?.trim()) return env.HTTPS_PROXY.trim();
	if (env.https_proxy?.trim()) return env.https_proxy.trim();
	if (env.HTTP_PROXY?.trim()) return env.HTTP_PROXY.trim();
	if (env.http_proxy?.trim()) return env.http_proxy.trim();
	if (env.ALL_PROXY?.trim()) return env.ALL_PROXY.trim();
	if (env.all_proxy?.trim()) return env.all_proxy.trim();
	if (env.SOCKS_PROXY?.trim()) return env.SOCKS_PROXY.trim();
	if (env.socks_proxy?.trim()) return env.socks_proxy.trim();

	if (["true", "1", "yes", "on"].includes(useProxy)) {
		return getDefaultFallbackSocks5Proxy();
	}

	return undefined;
}

export function parseProxyUrl(proxyUrl?: string): ParsedProxy | null {
	if (!proxyUrl || typeof proxyUrl !== "string") {
		return null;
	}

	const trimmed = proxyUrl.trim();
	if (!trimmed) {
		return null;
	}

	let urlToParse = trimmed;
	if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
		urlToParse = `http://${trimmed}`;
	}

	let parsedUrl: URL;
	try {
		parsedUrl = new URL(urlToParse);
	} catch (parseErr: unknown) {
		logger.debug(
			{ err: safeLogError(parseErr) },
			"Invalid proxy URL format in parseProxyUrl",
		);
		return null;
	}

	const protocol = asSupportedProxyProtocol(parsedUrl.protocol);
	if (!protocol) {
		return null;
	}
	const host = parsedUrl.hostname;
	if (!host) {
		return null;
	}

	let port = parsedUrl.port ? Number.parseInt(parsedUrl.port, 10) : 0;
	if (!port || Number.isNaN(port) || port <= 0 || port > 65535) {
		if (protocol === "https") {
			port = 443;
		} else if (protocol === "http") {
			port = 80;
		} else {
			port = 1080;
		}
	}

	const username = parsedUrl.username
		? decodeURIComponent(parsedUrl.username)
		: undefined;
	const password = parsedUrl.password
		? decodeURIComponent(parsedUrl.password)
		: undefined;

	let auth: string | undefined;
	if (username) {
		auth = password ? `${username}:${password}` : username;
	}

	let socksType: (4 | 5) | undefined;
	if (protocol === "socks4" || protocol === "socks4a") {
		socksType = 4;
	} else if (protocol === "socks5" || protocol === "socks5h" || protocol === "socks") {
		socksType = 5;
	}

	return {
		rawUrl: trimmed,
		protocol,
		host,
		port,
		username,
		password,
		auth,
		socksType,
	};
}

export function createSocksConnector(
	parsed: ParsedProxy,
	options?: {
		readonly timeoutMs?: number | undefined;
		readonly rejectUnauthorized?: boolean | undefined;
	},
): buildConnector.connector {
	const socksType: 4 | 5 = parsed.socksType ?? (parsed.protocol.startsWith("socks4") ? 4 : 5);
	const timeout = options?.timeoutMs ?? 30000;
	const rejectUnauthorized = options?.rejectUnauthorized ?? true;

	return function socksConnect(
		opts: buildConnector.Options,
		callback: buildConnector.Callback,
	): void {
		const targetHost = opts.hostname || opts.host || "localhost";
		const targetPort =
			Number(opts.port) || (opts.protocol === "https:" ? 443 : 80);
		const isHttps = opts.protocol === "https:";

		const socksOptions: SocksClientOptions = {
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
			timeout,
		};

		SocksClient.createConnection(socksOptions)
			.then((info) => {
				const socket = info.socket as net.Socket;

				if (!isHttps) {
					callback(null, socket);
					return;
				}

				const tlsSocket = tls.connect({
					socket,
					host: targetHost,
					servername: opts.servername || opts.hostname || targetHost,
					rejectUnauthorized,
					ALPNProtocols: ["http/1.1"],
				});

				const onSecureConnect = () => {
					tlsSocket.removeListener("error", onError);
					callback(null, tlsSocket);
				};

				const onError = (err: Error) => {
					tlsSocket.removeListener("secureConnect", onSecureConnect);
					try {
						socket.destroy();
					} catch (destroyErr: unknown) {
						logger.debug(
							{ err: safeLogError(destroyErr) },
							"Socket destroy failed during TLS error cleanup",
						);
					}
					callback(err, null);
				};

				tlsSocket.once("secureConnect", onSecureConnect);
				tlsSocket.once("error", onError);
			})
			.catch((err) => {
				const errorInstance =
					err instanceof Error ? err : new Error(String(err));
				callback(errorInstance, null);
			});
	};
}

export function createProxiedDispatcher(
	proxyUrl?: string,
	options?: ProxyDispatcherOptions,
): Dispatcher | null {
	const resolvedUrl = proxyUrl?.trim() || options?.proxyUrl?.trim() || getGlobalProxyUrl();
	if (!resolvedUrl) {
		return null;
	}

	const parsed = parseProxyUrl(resolvedUrl);
	if (!parsed) {
		return null;
	}

	if (parsed.protocol === "http" || parsed.protocol === "https") {
		const proxyAgentOptions: ProxyAgent.Options = {
			uri: parsed.rawUrl,
		};

		if (options?.proxyTunnel !== undefined) {
			proxyAgentOptions.proxyTunnel = options.proxyTunnel;
		}

		if (parsed.username && parsed.password) {
			const token = Buffer.from(
				`${parsed.username}:${parsed.password}`,
			).toString("base64");
			proxyAgentOptions.token = `Basic ${token}`;
			proxyAgentOptions.headers = {
				"Proxy-Authorization": `Basic ${token}`,
			};
		}

		if (options?.keepAliveTimeoutMs) {
			proxyAgentOptions.keepAliveTimeout = options.keepAliveTimeoutMs;
		}

		return new ProxyAgent(proxyAgentOptions);
	}

	const socksConnector = createSocksConnector(parsed, {
		timeoutMs: options?.timeoutMs,
		rejectUnauthorized: options?.rejectUnauthorized,
	});

	return new Agent({
		connect: socksConnector,
		keepAliveTimeout: options?.keepAliveTimeoutMs ?? 10000,
	});
}

export function createProxiedFetch(
	proxyOrDispatcher?: string | Dispatcher,
	options?: ProxyDispatcherOptions,
): typeof fetch {
	let dispatcher: Dispatcher | null = null;
	if (proxyOrDispatcher && typeof proxyOrDispatcher !== "string") {
		dispatcher = proxyOrDispatcher;
	} else {
		dispatcher = createProxiedDispatcher(proxyOrDispatcher, options);
	}

	if (!dispatcher) {
		return globalThis.fetch;
	}

	const customFetch = (async (
		input: FetchInput,
		init?: RequestInit,
	): Promise<Response> => {
		const { body, headers, method, signal } = init ?? {};
		const undiciInit: Record<string, unknown> = {
			dispatcher,
		};
		if (method !== undefined) undiciInit.method = method;
		if (headers !== undefined) undiciInit.headers = headers;
		if (body !== undefined && body !== null) undiciInit.body = body;
		if (signal !== undefined) undiciInit.signal = signal;

		const res = await undiciFetch(
			input as string | URL,
			undiciInit as import("undici").RequestInit,
		);
		return res as Response;
	}) as typeof fetch;

	return customFetch;
}

export const DEFAULT_LLM_KEEP_ALIVE_TIMEOUT_MS = 30_000;
export const DEFAULT_LLM_KEEP_ALIVE_MAX_TIMEOUT_MS = 60_000;

const INITIAL_GLOBAL_FETCH: typeof fetch = globalThis.fetch;
let sharedDirectKeepAliveAgent: Agent | null = null;
let sharedDirectKeepAliveFetch: typeof fetch | null = null;

/**
 * Shared Undici keep-alive dispatcher for direct outbound LLM/relay calls.
 * Extends Node's default 4s idle timeout to 30s (max 60s) so inter-turn pauses
 * reuse warm TLS connections to `cloud-relay` and upstream provider APIs.
 */
export function getSharedKeepAliveDispatcher(): Dispatcher {
	if (!sharedDirectKeepAliveAgent) {
		sharedDirectKeepAliveAgent = new Agent({
			keepAliveTimeout: DEFAULT_LLM_KEEP_ALIVE_TIMEOUT_MS,
			keepAliveMaxTimeout: DEFAULT_LLM_KEEP_ALIVE_MAX_TIMEOUT_MS,
			connections: 16,
			pipelining: 1,
		});
	}
	return sharedDirectKeepAliveAgent;
}

export function getSharedKeepAliveFetch(): typeof fetch {
	// Respect test/runtime monkey-patching of globalThis.fetch
	if (globalThis.fetch !== INITIAL_GLOBAL_FETCH) {
		return globalThis.fetch;
	}
	if (!sharedDirectKeepAliveFetch) {
		sharedDirectKeepAliveFetch = createProxiedFetch(getSharedKeepAliveDispatcher());
	}
	return sharedDirectKeepAliveFetch;
}

export async function closeSharedKeepAliveDispatcher(): Promise<void> {
	const agent = sharedDirectKeepAliveAgent;
	sharedDirectKeepAliveAgent = null;
	sharedDirectKeepAliveFetch = null;
	if (agent) {
		await agent.close();
	}
}

export function createProxiedSdkOptions(
	provider: string,
	proxyUrl?: string,
	options?: ProxyDispatcherOptions,
): ProxiedSdkOptions {
	const normalizedProvider = provider.toLowerCase().trim();
	const resolvedProxy =
		proxyUrl?.trim() ||
		options?.proxyUrl?.trim() ||
		getGlobalProxyUrl(normalizedProvider);

	if (!resolvedProxy) {
		return {};
	}

	const dispatcher = createProxiedDispatcher(resolvedProxy, options);
	if (!dispatcher) {
		return {};
	}

	const proxiedFetch = createProxiedFetch(dispatcher, options);

	switch (normalizedProvider) {
		case "openai":
		case "anthropic":
		case "groq":
		case "deepseek":
			return {
				fetch: proxiedFetch,
				dispatcher,
				proxyUrl: resolvedProxy,
			};

		case "google":
			return {
				fetch: proxiedFetch,
				dispatcher,
				proxyUrl: resolvedProxy,
				requestOptions: {
					customHeaders: {},
					fetch: proxiedFetch,
				},
			};

		default:
			return {
				fetch: proxiedFetch,
				dispatcher,
				proxyUrl: resolvedProxy,
			};
	}
}
