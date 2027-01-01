/**
 * @file apps/cloud-relay/src/services/egressProxy.ts
 * @description Unified zero-dependency outbound HTTP/HTTPS/WS egress proxy client
 * supporting HTTP CONNECT and SOCKS5 tunnels with TLS SNI and credential masking.
 * Strictly bypassed for sovereign RF gateway routes.
 */

import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { PassThrough, Readable, type Duplex } from "node:stream";
import tls from "node:tls";
import { createRelayLogger, serializeRelayError, type RelayLogger } from "../logger.js";
import { isPrivateOrReservedIpAddress } from "./rfPolicyRouter.js";

function emitAgentConnectionError(
	callback: ((err: Error | null, stream: Duplex) => void) | undefined,
	error: Error,
): void {
	if (!callback) return;
	const failedStream = new PassThrough();
	failedStream.destroy();
	callback(error, failedStream);
}

function nodeReadableToWebStream(source: Readable): ReadableStream<Uint8Array> {
	return new ReadableStream<Uint8Array>({
		start(controller) {
			source.on("data", (chunk: Buffer | string) => {
				const bytes = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
				controller.enqueue(new Uint8Array(bytes));
			});
			source.once("end", () => {
				controller.close();
			});
			source.once("error", (err) => {
				controller.error(err);
			});
		},
		cancel() {
			source.destroy();
		},
	});
}

export type EgressProxyProtocol = "http" | "https" | "socks5" | "socks5h";

export interface ParsedEgressProxyUrl {
	readonly rawUrl: string;
	readonly protocol: EgressProxyProtocol;
	readonly host: string;
	readonly port: number;
	readonly username: string | undefined;
	readonly password: string | undefined;
	readonly isTlsProxy: boolean;
}

export interface EgressProxyStatus {
	readonly enabled: boolean;
	readonly proxyUrlMasked: string | null;
	readonly protocol: EgressProxyProtocol | null;
	readonly host: string | null;
	readonly port: number | null;
	readonly hasAuth: boolean;
}

export interface EgressFetchInit {
	readonly method: string;
	readonly headers: Record<string, string>;
	readonly body: Uint8Array | string | Readable | null | undefined;
	readonly signal: AbortSignal;
	readonly bypassProxy?: boolean | undefined;
	readonly redirect?: "manual" | undefined;
	readonly timeoutMs?: number | undefined;
}

const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;

export function resolveEgressProxyUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
	const candidate =
		env.AI_GATEWAY_EGRESS_PROXY_URL?.trim() ||
		env.EGRESS_PROXY_URL?.trim() ||
		env.OUTBOUND_PROXY_URL?.trim() ||
		"";
	return candidate.length > 0 ? candidate : undefined;
}

export function parseEgressProxyUrl(rawUrl: string | undefined): ParsedEgressProxyUrl | null {
	const trimmed = rawUrl?.trim();
	if (!trimmed) return null;
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		return null;
	}
	const protoRaw = parsed.protocol.replace(/:$/, "").toLowerCase();
	const allowed = new Set<string>(["http", "https", "socks5", "socks5h"]);
	if (!allowed.has(protoRaw)) {
		return null;
	}
	const protocol = protoRaw as EgressProxyProtocol;
	const host = parsed.hostname.replace(/^\[|\]$/g, "").trim();
	if (!host) return null;
	const defaultPort = protocol.startsWith("socks") ? 1080 : protocol === "https" ? 443 : 3128;
	const port = parsed.port ? Number.parseInt(parsed.port, 10) : defaultPort;
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		return null;
	}
	const username = parsed.username ? decodeURIComponent(parsed.username) : undefined;
	const password = parsed.password ? decodeURIComponent(parsed.password) : undefined;
	return {
		rawUrl: trimmed,
		protocol,
		host,
		port,
		username,
		password,
		isTlsProxy: protocol === "https",
	};
}

export function maskEgressProxyUrl(rawUrl: string | undefined): string | null {
	const parsed = parseEgressProxyUrl(rawUrl);
	if (!parsed) return null;
	const authPart = parsed.username ? "***:***@" : "";
	const hostPart = parsed.host.includes(":") ? `[${parsed.host}]` : parsed.host;
	return `${parsed.protocol}://${authPart}${hostPart}:${parsed.port}`;
}

export function getEgressProxyStatus(rawUrl: string | undefined): EgressProxyStatus {
	const parsed = parseEgressProxyUrl(rawUrl);
	if (!parsed) {
		return {
			enabled: false,
			proxyUrlMasked: null,
			protocol: null,
			host: null,
			port: null,
			hasAuth: false,
		};
	}
	return {
		enabled: true,
		proxyUrlMasked: maskEgressProxyUrl(rawUrl),
		protocol: parsed.protocol,
		host: parsed.host,
		port: parsed.port,
		hasAuth: Boolean(parsed.username || parsed.password),
	};
}

export function scrubProxyCredentials(message: string, proxy: ParsedEgressProxyUrl): string {
	let out = message.replace(/\/\/[^/@\s]+:[^/@\s]+@/g, "//***:***@");
	if (proxy.password && proxy.password.length > 0) {
		out = out.split(proxy.password).join("***");
	}
	if (proxy.username && proxy.username.length > 0) {
		if (proxy.username.length >= 3) {
			out = out.split(proxy.username).join("***");
		} else {
			const escaped = proxy.username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
			out = out.replace(
				new RegExp(`(^|[\\s:/@="'])${escaped}(?=[@:=\\s"']|$)`, "g"),
				"$1***",
			);
		}
	}
	return out;
}

export function createSafeDnsLookup(
	options?: { readonly allowLoopback?: boolean | undefined },
): net.LookupFunction {
	const allowLoopback = Boolean(options?.allowLoopback);
	return (hostname, lookupOpts, callback) => {
		dns.lookup(hostname, { ...lookupOpts, all: true }, (err, addresses) => {
			if (err) {
				callback(err, "", 4);
				return;
			}
			const list = Array.isArray(addresses) ? addresses : [];
			if (list.length === 0) {
				callback(new Error(`DNS lookup returned no addresses for "${hostname}"`), "", 4);
				return;
			}
			if (!allowLoopback) {
				for (const entry of list) {
					if (isPrivateOrReservedIpAddress(entry.address)) {
						callback(
							new Error(`Blocked DNS rebinding target "${hostname}" resolved to private/reserved IP`),
							"",
							4,
						);
						return;
					}
				}
			}
			if (lookupOpts && "all" in lookupOpts && lookupOpts.all) {
				const cb = callback as (
					e: NodeJS.ErrnoException | null,
					a: dns.LookupAddress[],
				) => void;
				cb(null, list);
				return;
			}
			const first = list[0];
			if (!first) {
				callback(new Error(`DNS lookup returned empty entry for "${hostname}"`), "", 4);
				return;
			}
			callback(null, first.address, first.family);
		});
	};
}

function resolveTlsServername(connOpts: http.ClientRequestArgs, targetHost: string): string {
	if ("servername" in connOpts && typeof connOpts.servername === "string" && connOpts.servername.length > 0) {
		return connOpts.servername;
	}
	if (connOpts.headers && !Array.isArray(connOpts.headers)) {
		const rawHost: unknown = Reflect.get(connOpts.headers, "host");
		if (typeof rawHost === "string" && rawHost.length > 0) {
			return rawHost.replace(/:\d+$/, "");
		}
	}
	return targetHost;
}

function readExactBytes(socket: net.Socket, count: number, timeoutMs: number): Promise<Buffer> {
	return new Promise<Buffer>((resolve, reject) => {
		let received = 0;
		const chunks: Buffer[] = [];
		const timer = setTimeout(() => {
			cleanup();
			reject(new Error("SOCKS handshake timed out"));
		}, timeoutMs);
		timer.unref();

		const onData = (chunk: Buffer): void => {
			chunks.push(chunk);
			received += chunk.byteLength;
			if (received >= count) {
				cleanup();
				const combined = Buffer.concat(chunks);
				if (combined.byteLength > count) {
					socket.unshift(combined.subarray(count));
				}
				resolve(combined.subarray(0, count));
			}
		};
		const onError = (err: Error): void => {
			cleanup();
			reject(err);
		};
		const onClose = (): void => {
			cleanup();
			reject(new Error("SOCKS proxy closed connection prematurely"));
		};
		const cleanup = (): void => {
			clearTimeout(timer);
			socket.off("data", onData);
			socket.off("error", onError);
			socket.off("close", onClose);
		};

		socket.on("data", onData);
		socket.once("error", onError);
		socket.once("close", onClose);
	});
}

async function openSocks5Tunnel(
	proxy: ParsedEgressProxyUrl,
	targetHost: string,
	targetPort: number,
	timeoutMs: number,
): Promise<net.Socket> {
	const socket = net.connect({ host: proxy.host, port: proxy.port });
	await new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => {
			socket.destroy();
			reject(new Error("SOCKS5 proxy TCP connect timed out"));
		}, timeoutMs);
		timer.unref();
		socket.once("connect", () => {
			clearTimeout(timer);
			resolve();
		});
		socket.once("error", (err) => {
			clearTimeout(timer);
			reject(err);
		});
	});

	try {
		const useAuth = Boolean(proxy.username !== undefined || proxy.password !== undefined);
		const greeting = useAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]);
		socket.write(greeting);

		const methodReply = await readExactBytes(socket, 2, timeoutMs);
		if (methodReply[0] !== 0x05) {
			throw new Error("Invalid SOCKS5 greeting response");
		}
		if (methodReply[1] === 0xff) {
			throw new Error("SOCKS5 proxy rejected authentication methods");
		}

		if (methodReply[1] === 0x02) {
			const userBytes = Buffer.from(proxy.username ?? "", "utf8");
			const passBytes = Buffer.from(proxy.password ?? "", "utf8");
			if (userBytes.byteLength > 255 || passBytes.byteLength > 255) {
				throw new Error("SOCKS5 credentials exceed 255 bytes");
			}
			const authPacket = Buffer.concat([
				Buffer.from([0x01, userBytes.byteLength]),
				userBytes,
				Buffer.from([passBytes.byteLength]),
				passBytes,
			]);
			socket.write(authPacket);
			const authReply = await readExactBytes(socket, 2, timeoutMs);
			if (authReply[1] !== 0x00) {
				throw new Error("SOCKS5 username/password authentication failed");
			}
		}

		const ipVersion = net.isIP(targetHost);
		let addrPart: Buffer;
		if (ipVersion === 4) {
			const octets = targetHost.split(".").map((n) => Number.parseInt(n, 10));
			addrPart = Buffer.from([0x01, octets[0] ?? 0, octets[1] ?? 0, octets[2] ?? 0, octets[3] ?? 0]);
		} else if (ipVersion === 6) {
			const groups = expandIpv6Bytes(targetHost);
			addrPart = Buffer.concat([Buffer.from([0x04]), groups]);
		} else {
			const hostBytes = Buffer.from(targetHost, "utf8");
			if (hostBytes.byteLength > 255) {
				throw new Error("Target hostname exceeds SOCKS5 limit");
			}
			addrPart = Buffer.concat([Buffer.from([0x03, hostBytes.byteLength]), hostBytes]);
		}

		const portBuf = Buffer.allocUnsafe(2);
		portBuf.writeUInt16BE(targetPort, 0);
		socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), addrPart, portBuf]));

		const replyHead = await readExactBytes(socket, 4, timeoutMs);
		if (replyHead[0] !== 0x05 || replyHead[1] !== 0x00) {
			throw new Error(`SOCKS5 CONNECT failed with reply code ${replyHead[1] ?? -1}`);
		}
		const atyp = replyHead[3];
		if (atyp === 0x01) {
			await readExactBytes(socket, 6, timeoutMs);
		} else if (atyp === 0x04) {
			await readExactBytes(socket, 18, timeoutMs);
		} else if (atyp === 0x03) {
			const lenBuf = await readExactBytes(socket, 1, timeoutMs);
			await readExactBytes(socket, (lenBuf[0] ?? 0) + 2, timeoutMs);
		} else {
			throw new Error("Unsupported SOCKS5 address type in response");
		}

		return socket;
	} catch (err) {
		socket.destroy();
		const msg = err instanceof Error ? err.message : String(err);
		throw new Error(scrubProxyCredentials(msg, proxy));
	}
}

function expandIpv6Bytes(ipv6: string): Buffer {
	const clean = ipv6.split("%")[0] ?? ipv6;
	const halves = clean.split("::");
	const left = halves[0] ? halves[0].split(":").filter((s) => s.length > 0) : [];
	const right = halves.length > 1 && halves[1] ? halves[1].split(":").filter((s) => s.length > 0) : [];
	const fillCount = Math.max(0, 8 - left.length - right.length);
	const full = [...left, ...Array<string>(fillCount).fill("0"), ...right];
	const buf = Buffer.alloc(16);
	for (let i = 0; i < 8; i++) {
		const val = Number.parseInt(full[i] ?? "0", 16);
		buf.writeUInt16BE(Number.isFinite(val) ? val : 0, i * 2);
	}
	return buf;
}

class EgressSocksAgent extends https.Agent {
	constructor(
		private readonly proxy: ParsedEgressProxyUrl,
		private readonly timeoutMs: number,
		private readonly rejectUnauthorized: boolean,
		private readonly logger: RelayLogger,
	) {
		super({ timeout: timeoutMs, keepAlive: false });
	}

	override createConnection(
		connOpts: http.ClientRequestArgs,
		callback?: ((err: Error | null, stream: Duplex) => void) | undefined,
	): Duplex | undefined {
		const targetHost = String(connOpts.host || connOpts.hostname || "localhost").replace(/^\[|\]$/g, "");
		const targetPort = Number(connOpts.port || 443);
		const isSecure =
			connOpts.protocol === "https:" ||
			connOpts.protocol === "wss:" ||
			targetPort === 443;

		void openSocks5Tunnel(this.proxy, targetHost, targetPort, this.timeoutMs)
			.then((socket) => {
				if (!isSecure) {
					callback?.(null, socket);
					return;
				}
				const servername = resolveTlsServername(connOpts, targetHost);
				const tlsSocket = tls.connect({
					socket,
					host: targetHost,
					servername,
					rejectUnauthorized: this.rejectUnauthorized,
					ALPNProtocols: ["http/1.1"],
				});
				const onSecure = (): void => {
					tlsSocket.off("error", onError);
					callback?.(null, tlsSocket);
				};
				const onError = (err: Error): void => {
					tlsSocket.off("secureConnect", onSecure);
					socket.destroy();
					this.logger.debug(
						{ err: serializeRelayError(err), targetHost },
						"SOCKS5 TLS tunnel error",
					);
					callback?.(new Error(scrubProxyCredentials(err.message, this.proxy)), tlsSocket);
				};
				tlsSocket.once("secureConnect", onSecure);
				tlsSocket.once("error", onError);
			})
			.catch((err: unknown) => {
				const rawMsg = err instanceof Error ? err.message : String(err);
				emitAgentConnectionError(
					callback,
					new Error(scrubProxyCredentials(rawMsg, this.proxy)),
				);
			});

		return undefined;
	}
}

class EgressHttpConnectAgent extends https.Agent {
	private readonly authHeader: string | undefined;

	constructor(
		private readonly proxy: ParsedEgressProxyUrl,
		private readonly timeoutMs: number,
		private readonly rejectUnauthorized: boolean,
		private readonly logger: RelayLogger,
	) {
		super({ timeout: timeoutMs, keepAlive: false });
		this.authHeader = proxy.username
			? `Basic ${Buffer.from(`${proxy.username}:${proxy.password ?? ""}`, "utf8").toString("base64")}`
			: undefined;
	}

	override createConnection(
		connOpts: http.ClientRequestArgs,
		callback?: ((err: Error | null, stream: Duplex) => void) | undefined,
	): Duplex | undefined {
		const targetHost = String(connOpts.host || connOpts.hostname || "localhost").replace(/^\[|\]$/g, "");
		const targetPort = Number(connOpts.port || 443);
		const isSecure =
			connOpts.protocol === "https:" ||
			connOpts.protocol === "wss:" ||
			targetPort === 443;

		const requester = this.proxy.isTlsProxy ? https.request : http.request;
		const req = requester({
			host: this.proxy.host,
			port: this.proxy.port,
			method: "CONNECT",
			path: `${targetHost.includes(":") ? `[${targetHost}]` : targetHost}:${targetPort}`,
			headers: {
				Host: `${targetHost.includes(":") ? `[${targetHost}]` : targetHost}:${targetPort}`,
				...(this.authHeader ? { "Proxy-Authorization": this.authHeader } : {}),
			},
			...(this.proxy.isTlsProxy ? { rejectUnauthorized: this.rejectUnauthorized } : {}),
			timeout: this.timeoutMs,
		});

		req.once("connect", (res, socket) => {
			if (res.statusCode !== 200) {
				socket.destroy();
				emitAgentConnectionError(
					callback,
					new Error(`Egress proxy CONNECT failed with HTTP ${res.statusCode ?? 0}`),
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
				rejectUnauthorized: this.rejectUnauthorized,
				ALPNProtocols: ["http/1.1"],
			});
			const onSecure = (): void => {
				tlsSocket.off("error", onError);
				callback?.(null, tlsSocket);
			};
			const onError = (err: Error): void => {
				tlsSocket.off("secureConnect", onSecure);
				socket.destroy();
				this.logger.debug(
					{ err: serializeRelayError(err), targetHost },
					"HTTP CONNECT TLS tunnel error",
				);
				callback?.(new Error(scrubProxyCredentials(err.message, this.proxy)), tlsSocket);
			};
			tlsSocket.once("secureConnect", onSecure);
			tlsSocket.once("error", onError);
		});

		req.once("error", (err) => {
			emitAgentConnectionError(
				callback,
				new Error(scrubProxyCredentials(err.message, this.proxy)),
			);
		});
		req.once("timeout", () => {
			req.destroy(new Error(`Egress proxy CONNECT timed out after ${this.timeoutMs}ms`));
		});
		req.end();

		return undefined;
	}
}

export function createEgressWsAgent(options?: {
	readonly proxyUrl?: string | undefined;
	readonly timeoutMs?: number | undefined;
	readonly rejectUnauthorized?: boolean | undefined;
	readonly logger?: RelayLogger | undefined;
}): https.Agent | http.Agent | null {
	const rawProxyUrl = options?.proxyUrl ?? resolveEgressProxyUrlFromEnv();
	const parsed = parseEgressProxyUrl(rawProxyUrl);
	if (!parsed) {
		if (rawProxyUrl?.trim()) {
			throw new Error("Unsupported or malformed egress proxy URL (allowed schemes: http, https, socks5, socks5h)");
		}
		return null;
	}
	const logger = options?.logger ?? createRelayLogger({ service: "egress-proxy", silent: true });
	const timeoutMs = Math.max(1_000, options?.timeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS);
	const rejectUnauthorized = options?.rejectUnauthorized ?? true;

	if (parsed.protocol.startsWith("socks")) {
		return new EgressSocksAgent(parsed, timeoutMs, rejectUnauthorized, logger);
	}
	return new EgressHttpConnectAgent(parsed, timeoutMs, rejectUnauthorized, logger);
}

function incomingHeadersToHeaders(rawHeaders: http.IncomingHttpHeaders): Headers {
	const headers = new Headers();
	for (const [key, value] of Object.entries(rawHeaders)) {
		if (value === undefined) continue;
		if (Array.isArray(value)) {
			for (const entry of value) {
				headers.append(key, entry);
			}
		} else {
			headers.set(key, value);
		}
	}
	return headers;
}

function nodeRequestWithAgent(
	urlStr: string,
	init: EgressFetchInit,
	agent: https.Agent | http.Agent,
	proxy: ParsedEgressProxyUrl | null,
): Promise<Response> {
	const parsed = new URL(urlStr);
	const isHttps = parsed.protocol === "https:";
	const requester = isHttps ? https.request : http.request;
	const scrub = (msg: string): string =>
		proxy ? scrubProxyCredentials(msg, proxy) : msg.replace(/\/\/[^/@\s]+:[^/@\s]+@/g, "//***:***@");

	return new Promise<Response>((resolve, reject) => {
		let settled = false;
		const req = requester(
			{
				protocol: parsed.protocol,
				hostname: parsed.hostname,
				port: parsed.port || (isHttps ? 443 : 80),
				path: `${parsed.pathname}${parsed.search}`,
				method: init.method,
				headers: init.headers,
				agent,
				timeout: init.timeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS,
			},
			(res) => {
				if (settled) return;
				settled = true;
				const status = res.statusCode ?? 502;
				const headers = incomingHeadersToHeaders(res.headers);
				const webBody =
					status === 204 || status === 304 || init.method.toUpperCase() === "HEAD"
						? null
						: (Readable.toWeb(res) as ReadableStream<Uint8Array>);
				resolve(
					new Response(webBody, {
						status,
						statusText: res.statusMessage ?? "",
						headers,
					}),
				);
			},
		);

		const onAbort = (): void => {
			const reason = init.signal.reason instanceof Error ? init.signal.reason : new Error("Request aborted");
			req.destroy(reason);
		};
		if (init.signal.aborted) {
			onAbort();
			reject(new Error("Request aborted"));
			return;
		}
		init.signal.addEventListener("abort", onAbort, { once: true });

		req.once("close", () => {
			init.signal.removeEventListener("abort", onAbort);
		});
		req.once("timeout", () => {
			req.destroy(new Error(`Egress request timed out after ${init.timeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS}ms`));
		});
		req.once("error", (err) => {
			init.signal.removeEventListener("abort", onAbort);
			if (settled) return;
			settled = true;
			reject(new Error(scrub(err.message)));
		});

		const body = init.body;
		if (body instanceof Readable) {
			body.on("error", (err) => req.destroy(err));
			body.pipe(req);
		} else if (typeof body === "string") {
			req.end(Buffer.from(body, "utf8"));
		} else if (body instanceof Uint8Array) {
			req.end(Buffer.from(body));
		} else {
			req.end();
		}
	});
}

export class EgressProxyClient {
	public readonly proxyUrl: string | undefined;
	public readonly parsedProxy: ParsedEgressProxyUrl | null;
	private readonly wsAgent: https.Agent | http.Agent | null;
	private readonly directHttpsAgent: https.Agent;
	private readonly directHttpAgent: http.Agent;
	private readonly enforceDnsRebindingGuard: boolean;
	private readonly logger: RelayLogger;
	private readonly timeoutMs: number;

	constructor(options?: {
		readonly proxyUrl?: string | undefined;
		readonly timeoutMs?: number | undefined;
		readonly rejectUnauthorized?: boolean | undefined;
		readonly allowInsecureLoopback?: boolean | undefined;
		readonly enforceDnsRebindingGuard?: boolean | undefined;
		readonly logger?: RelayLogger | undefined;
	}) {
		this.proxyUrl = options?.proxyUrl?.trim() || resolveEgressProxyUrlFromEnv();
		this.parsedProxy = parseEgressProxyUrl(this.proxyUrl);
		if (this.proxyUrl && !this.parsedProxy) {
			throw new Error("Unsupported or malformed egress proxy URL (allowed schemes: http, https, socks5, socks5h)");
		}
		this.timeoutMs = Math.max(1_000, options?.timeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS);
		this.logger = options?.logger ?? createRelayLogger({ service: "egress-proxy", silent: true });
		this.enforceDnsRebindingGuard = options?.enforceDnsRebindingGuard ?? !options?.allowInsecureLoopback;
		const safeLookup = createSafeDnsLookup({ allowLoopback: options?.allowInsecureLoopback });
		this.directHttpsAgent = new https.Agent({
			keepAlive: true,
			keepAliveMsecs: 30_000,
			maxSockets: 32,
			maxFreeSockets: 8,
			scheduling: "lifo",
			lookup: safeLookup,
		});
		this.directHttpAgent = new http.Agent({
			keepAlive: true,
			keepAliveMsecs: 30_000,
			maxSockets: 32,
			maxFreeSockets: 8,
			scheduling: "lifo",
			lookup: safeLookup,
		});
		this.wsAgent = this.parsedProxy
			? createEgressWsAgent({
					proxyUrl: this.proxyUrl,
					timeoutMs: this.timeoutMs,
					rejectUnauthorized: options?.rejectUnauthorized,
					logger: this.logger,
				})
			: null;
	}

	public getStatus(): EgressProxyStatus {
		return getEgressProxyStatus(this.proxyUrl);
	}

	public destroy(): void {
		this.directHttpsAgent.destroy();
		this.directHttpAgent.destroy();
		this.wsAgent?.destroy();
	}

	public close(): void {
		this.destroy();
	}

	public getWsAgent(bypassProxy = false): https.Agent | http.Agent | undefined {
		if (bypassProxy || !this.wsAgent) {
			return undefined;
		}
		return this.wsAgent;
	}

	public async fetch(url: string, init: EgressFetchInit): Promise<Response> {
		if (init.bypassProxy || !this.parsedProxy || !this.wsAgent) {
			if (this.enforceDnsRebindingGuard) {
				const parsedTarget = new URL(url);
				const agent = parsedTarget.protocol === "https:" ? this.directHttpsAgent : this.directHttpAgent;
				return nodeRequestWithAgent(url, init, agent, null);
			}
			const reqInit: RequestInit & { duplex?: "half" } =
				init.body instanceof Readable
					? {
							method: init.method,
							headers: init.headers,
							signal: init.signal,
							redirect: "manual",
							body: nodeReadableToWebStream(init.body),
							duplex: "half",
						}
					: {
							method: init.method,
							headers: init.headers,
							signal: init.signal,
							redirect: "manual",
							...(typeof init.body === "string"
								? { body: init.body }
								: init.body instanceof Uint8Array
									? { body: Buffer.from(init.body) }
									: {}),
						};
			return fetch(url, reqInit);
		}
		return nodeRequestWithAgent(url, init, this.wsAgent, this.parsedProxy);
	}
}
