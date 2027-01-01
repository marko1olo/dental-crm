import tls from "node:tls";
import http from "node:http";
import https from "node:https";
import { type Duplex, PassThrough } from "node:stream";
import { SocksClient } from "socks";
import type { RequestInit, Response as UndiciResponse } from "undici";
import {
	Agent,
	type Dispatcher,
	FormData as UndiciFormData,
	ProxyAgent,
	fetch as undiciFetch,
} from "undici";
import { ensureSshTunnel } from "../tunnel.js";
import {
	sanitizeProviderErrorMessage,
	speechProviderTimeoutMs,
} from "./keyHashing.js";
import { sanitizeUrlForLog } from "../speechGatewayResolver.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	isCircuitBreakerOpenError,
	outboundCircuitBreakerRegistry,
} from "../../lib/outboundCircuitBreaker.js";
import {
	AiPrivacyBlockedError,
	assertAiPrivacyAllowsOutbound,
	getActiveAiPrivacyContext,
	inferProviderTargetForPrivacy,
	normalizeAiPrivacyMode,
} from "../../ai/privacy/index.js";

const logger = createApiLogger("speechProxyAndTunnel");
const nativeGlobalFetch = globalThis.fetch;

function resolveOutboundUrlString(input: Parameters<typeof fetch>[0]): string {
	if (typeof input === "string") return input;
	if (input instanceof URL) return input.toString();
	return input.url;
}

function resolveProviderCircuitKey(rawUrl: string): string {
	try {
		return `ai:${new URL(rawUrl).hostname}`;
	} catch (err) {
		logger.debug({ err: safeLogError(err), rawUrl: sanitizeUrlForLog(rawUrl) }, "Failed to parse outbound URL for circuit key; using fallback");
		return "ai:provider";
	}
}

export class SpeechProviderRequestError extends Error {
	statusCode: number | null;
	retryable: boolean;
	rateLimited: boolean;
	timedOut: boolean;

	constructor(
		message: string,
		options: {
			statusCode?: number | null;
			retryable?: boolean;
			rateLimited?: boolean;
			timedOut?: boolean;
		} = {},
	) {
		super(sanitizeProviderErrorMessage(message));
		this.name = "SpeechProviderRequestError";
		this.statusCode = options.statusCode ?? null;
		this.retryable = Boolean(options.retryable);
		this.rateLimited = Boolean(options.rateLimited);
		this.timedOut = Boolean(options.timedOut);
	}
}

let cachedProxyAgent: Dispatcher | null = null;
let cachedProxyUrl: string | undefined;
export function getProxyAgent(): Dispatcher | null {
	const proxyUrl =
		process.env.GLOBAL_LLM_PROXY_URL?.trim() ||
		process.env.PROXY_URL?.trim() ||
		process.env.HTTPS_PROXY?.trim() ||
		process.env.HTTP_PROXY?.trim() ||
		process.env.LLM_PROXY?.trim() ||
		undefined;
	if (!proxyUrl) {
		if (cachedProxyAgent) {
			void cachedProxyAgent.close().catch((closeErr) => {
				logger.debug({ err: safeLogError(closeErr) }, "Failed to close previous ProxyAgent");
			});
			cachedProxyAgent = null;
		}
		cachedProxyUrl = undefined;
		return null;
	}
	if (cachedProxyUrl !== proxyUrl) {
		if (cachedProxyAgent) {
			void cachedProxyAgent.close().catch((closeErr) => {
				logger.debug({ err: safeLogError(closeErr) }, "Failed to close stale ProxyAgent");
			});
			cachedProxyAgent = null;
		}
		cachedProxyUrl = proxyUrl;
	}
	if (!cachedProxyAgent) {
		try {
			if (proxyUrl.startsWith("socks")) {
				const parsed = new URL(proxyUrl);
				const proxyHost = parsed.hostname;
				const proxyPort = Number(parsed.port || 1080);
				const proxyType: 4 | 5 = proxyUrl.includes("socks4") ? 4 : 5;

				const socksProxyOpts: import("socks").SocksProxy = {
					host: proxyHost,
					port: proxyPort,
					type: proxyType,
					...(parsed.username
						? { userId: decodeURIComponent(parsed.username) }
						: {}),
					...(parsed.password
						? { password: decodeURIComponent(parsed.password) }
						: {}),
				};

				cachedProxyAgent = new Agent({
					connect: (opts, callback) => {
						const destPort = opts.port
							? Number(opts.port)
							: opts.protocol === "https:"
								? 443
								: 80;
						const destHost = opts.host || "";

						SocksClient.createConnection(
							{
								proxy: socksProxyOpts,
								command: "connect",
								destination: {
									host: destHost,
									port: destPort,
								},
							},
							(err, info) => {
								if (err) {
									callback(err, null);
									return;
								}

								if (!info) {
									callback(
										new Error("SOCKS connection returned no info"),
										null,
									);
									return;
								}

								if (opts.protocol === "https:") {
									const tlsSocket = tls.connect(
										{
											socket: info.socket,
											servername: opts.servername || opts.host,
										},
										() => {
											callback(null, tlsSocket);
										},
									);

									tlsSocket.on("error", (tlsErr) => {
										callback(tlsErr, null);
									});
								} else {
									callback(null, info.socket);
								}
							},
						);
					},
				});
			} else {
				cachedProxyAgent = new ProxyAgent({ uri: proxyUrl });
			}
		} catch (err) {
			logger.error(
				{ err: safeLogError(err), proxyUrl: sanitizeUrlForLog(proxyUrl) },
				"Failed to initialize ProxyAgent",
			);
		}
	}
	return cachedProxyAgent;
}

class SocksWsProxyAgent extends https.Agent {
	private readonly socksProxyConfig: import("socks").SocksProxy;

	constructor(socksProxyConfig: import("socks").SocksProxy) {
		super();
		this.socksProxyConfig = socksProxyConfig;
	}

	override createConnection(
		options: https.RequestOptions,
		callback?: (err: Error | null, stream: Duplex) => void,
	): Duplex | null | undefined {
		const targetHost = options.host || options.hostname || "";
		const targetPort = Number(options.port || 443);

		SocksClient.createConnection(
			{
				proxy: this.socksProxyConfig,
				command: "connect",
				destination: {
					host: targetHost,
					port: targetPort,
				},
			},
			(err, info) => {
				if (err || !info) {
					if (callback) {
						callback(
							err || new Error("SOCKS connection failed"),
							info?.socket || new PassThrough(),
						);
					}
					return;
				}
				const tlsSocket = tls.connect(
					{
						socket: info.socket,
						servername: options.servername || targetHost,
					},
					() => {
						if (callback) callback(null, tlsSocket);
					},
				);
				tlsSocket.on("error", (tlsErr) => {
					if (callback) callback(tlsErr, tlsSocket);
				});
			},
		);
		return undefined;
	}
}

class HttpConnectWsProxyAgent extends https.Agent {
	private readonly proxyHost: string;
	private readonly proxyPort: number;
	private readonly authHeader: string | undefined;

	constructor(config: { proxyHost: string; proxyPort: number; authHeader?: string | undefined }) {
		super();
		this.proxyHost = config.proxyHost;
		this.proxyPort = config.proxyPort;
		this.authHeader = config.authHeader;
	}

	override createConnection(
		options: https.RequestOptions,
		callback?: (err: Error | null, stream: Duplex) => void,
	): Duplex | null | undefined {
		const targetHost = options.host || options.hostname || "";
		const targetPort = Number(options.port || 443);

		const req = http.request({
			host: this.proxyHost,
			port: this.proxyPort,
			method: "CONNECT",
			path: `${targetHost}:${targetPort}`,
			headers: {
				Host: `${targetHost}:${targetPort}`,
				...(this.authHeader ? { "Proxy-Authorization": this.authHeader } : {}),
			},
		});

		req.on("connect", (res, socket, _head) => {
			if (res.statusCode !== 200) {
				if (callback) {
					callback(
						new Error(`Proxy CONNECT failed with status: ${res.statusCode}`),
						socket,
					);
				}
				return;
			}
			const tlsSocket = tls.connect(
				{
					socket,
					servername: options.servername || targetHost,
				},
				() => {
					if (callback) callback(null, tlsSocket);
				},
			);
			tlsSocket.on("error", (tlsErr) => {
				if (callback) callback(tlsErr, tlsSocket);
			});
		});

		req.on("error", (err) => {
			if (callback) {
				callback(err, new PassThrough());
			}
		});
		req.end();
		return undefined;
	}
}

let cachedWsAgent: https.Agent | http.Agent | null = null;
let cachedWsProxyUrl: string | undefined;
export function getWsProxyAgent(): https.Agent | http.Agent | null {
	const proxyUrl =
		process.env.GLOBAL_LLM_PROXY_URL?.trim() ||
		process.env.PROXY_URL?.trim() ||
		process.env.HTTPS_PROXY?.trim() ||
		process.env.HTTP_PROXY?.trim() ||
		process.env.LLM_PROXY?.trim() ||
		undefined;
	if (!proxyUrl) {
		if (cachedWsAgent) {
			cachedWsAgent.destroy();
			cachedWsAgent = null;
		}
		cachedWsProxyUrl = undefined;
		return null;
	}
	if (cachedWsProxyUrl !== proxyUrl) {
		if (cachedWsAgent) {
			cachedWsAgent.destroy();
			cachedWsAgent = null;
		}
		cachedWsProxyUrl = proxyUrl;
	}
	if (cachedWsAgent) return cachedWsAgent;

	try {
		const parsedProxy = new URL(proxyUrl);
		if (proxyUrl.startsWith("socks")) {
			const proxyType: 4 | 5 = proxyUrl.includes("socks4") ? 4 : 5;
			const proxyHost = parsedProxy.hostname;
			const proxyPort = Number(parsedProxy.port || 1080);

			const socksProxyConfig: import("socks").SocksProxy = {
				host: proxyHost,
				port: proxyPort,
				type: proxyType,
				...(parsedProxy.username
					? { userId: decodeURIComponent(parsedProxy.username) }
					: {}),
				...(parsedProxy.password
					? { password: decodeURIComponent(parsedProxy.password) }
					: {}),
			};

			cachedWsAgent = new SocksWsProxyAgent(socksProxyConfig);
		} else {
			// HTTP / HTTPS CONNECT tunneling agent
			const proxyHost = parsedProxy.hostname;
			const proxyPort = Number(
				parsedProxy.port || (parsedProxy.protocol === "https:" ? 443 : 8080),
			);
			const authHeader = parsedProxy.username
				? `Basic ${Buffer.from(`${decodeURIComponent(parsedProxy.username)}:${decodeURIComponent(parsedProxy.password || "")}`).toString("base64")}`
				: undefined;

			cachedWsAgent = new HttpConnectWsProxyAgent({
				proxyHost,
				proxyPort,
				authHeader,
			});
		}
	} catch (err) {
		logger.error({ err: safeLogError(err) }, "Failed to create WebSocket proxy agent");
		return null;
	}

	return cachedWsAgent;
}

function toUndiciHeaders(
	headers: NonNullable<Parameters<typeof fetch>[1]>["headers"] | undefined,
): Array<[string, string]> | undefined {
	if (!headers) return undefined;
	return Array.from(new Headers(headers).entries());
}

async function toUndiciBody(
	body: NonNullable<Parameters<typeof fetch>[1]>["body"] | undefined,
): Promise<NonNullable<RequestInit["body"]> | undefined> {
	if (body === undefined || body === null) return undefined;
	if (
		typeof body === "string" ||
		body instanceof ArrayBuffer ||
		ArrayBuffer.isView(body) ||
		body instanceof URLSearchParams
	) {
		return body;
	}
	if (body instanceof Blob) {
		return new Uint8Array(await body.arrayBuffer());
	}
	if (body instanceof FormData) {
		const out = new UndiciFormData();
		for (const [k, v] of body.entries()) {
			if (typeof v === "string") {
				out.append(k, v);
			} else {
				const bytes = new Uint8Array(await v.arrayBuffer());
				out.append(k, new Blob([bytes], { type: v.type }), v.name);
			}
		}
		return out;
	}
	return body;
}

async function buildUndiciRequestInit(
	input: Parameters<typeof fetch>[0],
	init: Parameters<typeof fetch>[1],
	dispatcher: Dispatcher,
	signal: AbortSignal,
): Promise<RequestInit> {
	const reqObj = input instanceof Request ? input : null;
	const method = init?.method ?? reqObj?.method;
	const headers = toUndiciHeaders(init?.headers ?? reqObj?.headers);
	const body = await toUndiciBody(init?.body ?? reqObj?.body);
	const out: RequestInit = { dispatcher, signal };
	if (method) out.method = method;
	if (headers) out.headers = headers;
	if (body !== undefined) out.body = body;
	return out;
}

function toGlobalResponse(res: UndiciResponse): Response {
	const headers = Array.from(res.headers.entries());
	const hasEmptyBody =
		res.body === null ||
		res.status === 204 ||
		res.status === 205 ||
		res.status === 304;
	return new Response(hasEmptyBody ? null : res.body, {
		status: res.status,
		statusText: res.statusText,
		headers,
	});
}

export async function fetchWithProviderTimeout(
	input: Parameters<typeof fetch>[0],
	init: Parameters<typeof fetch>[1] = {},
	timeoutMs = speechProviderTimeoutMs(),
	circuitOpts?:
		| {
				readonly circuitBreaker?: boolean | undefined;
				readonly circuitKey?: string | undefined;
				readonly failureThreshold?: number | undefined;
				readonly signal?: AbortSignal | undefined;
		  }
		| undefined,
): Promise<Response> {
	const rawUrl = resolveOutboundUrlString(input);
	const activePrivacy = getActiveAiPrivacyContext();
	const activeMode =
		activePrivacy?.privacyMode ??
		normalizeAiPrivacyMode(process.env.DENTE_AI_PRIVACY_MODE);
	if (activeMode === "disabled" || activeMode === "rf_only") {
		const targetProvider = inferProviderTargetForPrivacy(undefined, rawUrl);
		assertAiPrivacyAllowsOutbound(activeMode, targetProvider, rawUrl);
	}

	const controller = new AbortController();
	const externalSignal = circuitOpts?.signal;
	const onExternalAbort = () => controller.abort(externalSignal?.reason);
	if (externalSignal) {
		if (externalSignal.aborted) {
			controller.abort(externalSignal.reason);
		} else {
			externalSignal.addEventListener("abort", onExternalAbort, { once: true });
		}
	}
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	if (typeof timer.unref === "function") timer.unref();
	const isMockedFetch = globalThis.fetch !== nativeGlobalFetch;
	const dispatcher = isMockedFetch ? null : getProxyAgent();
	const method = (init.method ?? "GET").toUpperCase();
	const useCircuitBreaker =
		circuitOpts?.circuitBreaker !== false && method !== "DELETE";
	const circuitKey = circuitOpts?.circuitKey ?? resolveProviderCircuitKey(rawUrl);

	const performFetch = async (): Promise<Response> => {
		if (!dispatcher) {
			return await fetch(input, {
				...init,
				signal: controller.signal,
			});
		}
		const undiciInit = await buildUndiciRequestInit(
			input,
			init,
			dispatcher,
			controller.signal,
		);
		const res = await undiciFetch(rawUrl, undiciInit);
		return toGlobalResponse(res);
	};

	try {
		if (!useCircuitBreaker) {
			return await performFetch();
		}
		return await outboundCircuitBreakerRegistry.execute(
			circuitKey,
			performFetch,
			{
				requestTimeoutMs: timeoutMs,
				signal: controller.signal,
				failureThreshold: circuitOpts?.failureThreshold,
				classifyResultFailure: (res) =>
					res.status >= 500
						? {
								failed: true,
								reason: `HTTP ${res.status}`,
								statusCode: res.status,
							}
						: null,
			},
		);
	} catch (error) {
		if (
			error instanceof AiPrivacyBlockedError ||
			isCircuitBreakerOpenError(error)
		) {
			throw error;
		}
		if (error instanceof Error && error.name === "AbortError") {
			if (externalSignal?.aborted) {
				throw new SpeechProviderRequestError(
					"Запрос к источнику распознавания отменён клиентом.",
					{
						retryable: false,
						timedOut: false,
					},
				);
			}
			throw new SpeechProviderRequestError(
				`Источник распознавания не ответил за ${Math.round(timeoutMs / 1000)} сек.`,
				{
					retryable: true,
					timedOut: true,
				},
			);
		}

		// SOCKS5 Tunnel Fallback on Network/Connection Failures
		const isNetworkError =
			error instanceof Error &&
			(/fetch failed|network|econnreset|econnrefused|etimedout|timeout|socket|terminated|dns|enotfound/i.test(
				error.message,
			) ||
				error.message.includes("undici"));

		if (isNetworkError && !dispatcher && !isMockedFetch && !externalSignal?.aborted) {
			logger.info(
				{ errorMsg: error.message },
				"Direct connection failed. Attempting SOCKS5 SSH Tunnel fallback...",
			);
			const tunnelActive = await ensureSshTunnel();
			if (tunnelActive) {
				logger.info(
					"SSH Tunnel is active. Retrying request through SOCKS5 proxy on 127.0.0.1:1080...",
				);
				const socksDispatcher = new Agent({
					connect: (opts, callback) => {
						const destPort = opts.port
							? Number(opts.port)
							: opts.protocol === "https:"
								? 443
								: 80;
						const destHost = opts.host || "";
						SocksClient.createConnection(
							{
								proxy: {
									host: "127.0.0.1",
									port: 1080,
									type: 5,
								},
								command: "connect",
								destination: {
									host: destHost,
									port: destPort,
								},
							},
							(socksErr, info) => {
								if (socksErr) {
									callback(socksErr, null);
								} else if (!info) {
									callback(
										new Error("SOCKS connection returned no info"),
										null,
									);
								} else if (opts.protocol === "https:") {
									const tlsSocket = tls.connect(
										{
											socket: info.socket,
											servername: opts.servername || opts.host,
										},
										() => {
											callback(null, tlsSocket);
										},
									);
									tlsSocket.on("error", (tlsErr) => {
										callback(tlsErr, null);
									});
								} else {
									callback(null, info.socket);
								}
							},
						);
					},
				});

				clearTimeout(timer);
				const retryController = new AbortController();
				const onRetryExternalAbort = () => retryController.abort(externalSignal?.reason);
				if (externalSignal) {
					if (externalSignal.aborted) {
						retryController.abort(externalSignal.reason);
					} else {
						externalSignal.addEventListener("abort", onRetryExternalAbort, { once: true });
					}
				}
				const retryTimer = setTimeout(() => retryController.abort(), timeoutMs);
				if (typeof retryTimer.unref === "function") retryTimer.unref();

				try {
					const retryInit = await buildUndiciRequestInit(
						input,
						init,
						socksDispatcher,
						retryController.signal,
					);
					const retryRes = await undiciFetch(rawUrl, retryInit);
					return toGlobalResponse(retryRes);
				} catch (retryError) {
					logger.error({ err: safeLogError(retryError) }, "SOCKS5 retry also failed");
				} finally {
					clearTimeout(retryTimer);
					externalSignal?.removeEventListener("abort", onRetryExternalAbort);
					void socksDispatcher.close().catch((closeErr) => {
						logger.debug({ err: safeLogError(closeErr) }, "Failed to close SOCKS5 dispatcher");
					});
				}
			}
		}
		throw error;
	} finally {
		clearTimeout(timer);
		externalSignal?.removeEventListener("abort", onExternalAbort);
	}
}
