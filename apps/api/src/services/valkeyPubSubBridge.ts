import net from "node:net";
import tls from "node:tls";
import { parseStrictInteger } from "@dental/shared";
import { createApiLogger, safeLogError } from "../observability/logger.js";

const logger = createApiLogger("valkeyPubSubBridge");

export interface ParsedValkeyEndpoint {
	readonly host: string;
	readonly port: number;
	readonly useTls: boolean;
	readonly username?: string | undefined;
	readonly password?: string | undefined;
}

export function parseValkeyUrl(rawUrl: string): ParsedValkeyEndpoint {
	const parsed = new URL(rawUrl);
	if (parsed.protocol !== "redis:" && parsed.protocol !== "rediss:") {
		throw new Error(`Unsupported Valkey/Redis URL scheme: ${parsed.protocol}`);
	}
	const port = parsed.port ? Number.parseInt(parsed.port, 10) : 6379;
	if (!Number.isInteger(port) || port <= 0 || port > 65535) {
		throw new Error(`Invalid Valkey/Redis port in URL: ${parsed.port}`);
	}
	const username = parsed.username ? decodeURIComponent(parsed.username) : undefined;
	const password = parsed.password ? decodeURIComponent(parsed.password) : undefined;
	return {
		host: parsed.hostname || "127.0.0.1",
		port,
		useTls: parsed.protocol === "rediss:",
		...(username ? { username } : {}),
		...(password ? { password } : {}),
	};
}

export function encodeRespCommand(args: readonly string[]): Buffer {
	const parts: Buffer[] = [Buffer.from(`*${args.length}\r\n`, "utf8")];
	for (const arg of args) {
		const byteBuf = Buffer.from(arg, "utf8");
		parts.push(Buffer.from(`$${byteBuf.length}\r\n`, "utf8"), byteBuf, Buffer.from("\r\n", "utf8"));
	}
	return Buffer.concat(parts);
}

export type RespValue = string | number | null | RespValue[];

export interface RespParseResult {
	readonly value: RespValue;
	readonly nextOffset: number;
}

function findCrlf(buf: Buffer, start: number): number {
	for (let i = start; i < buf.length - 1; i += 1) {
		if (buf[i] === 0x0d && buf[i + 1] === 0x0a) {
			return i;
		}
	}
	return -1;
}

/**
 * Pure incremental RESP2 frame decoder (handles arbitrarily fragmented TCP chunks
 * and multi-byte UTF-8 payloads using exact byte lengths).
 */
export function parseRespValue(buf: Buffer, offset = 0): RespParseResult | null {
	if (offset >= buf.length) return null;
	const prefix = buf[offset];
	if (prefix === 0x2b || prefix === 0x2d) {
		// Simple String (+) or Error (-)
		const crlf = findCrlf(buf, offset + 1);
		if (crlf === -1) return null;
		return {
			value: buf.subarray(offset + 1, crlf).toString("utf8"),
			nextOffset: crlf + 2,
		};
	}
	if (prefix === 0x3a) {
		// Integer (:)
		const crlf = findCrlf(buf, offset + 1);
		if (crlf === -1) return null;
		const num = parseStrictInteger(buf.subarray(offset + 1, crlf).toString("utf8"), 10);
		return {
			value: num ?? 0,
			nextOffset: crlf + 2,
		};
	}
	if (prefix === 0x24) {
		// Bulk String ($)
		const crlf = findCrlf(buf, offset + 1);
		if (crlf === -1) return null;
		const len = Number.parseInt(buf.subarray(offset + 1, crlf).toString("utf8"), 10);
		if (!Number.isFinite(len) || len < 0) {
			return { value: null, nextOffset: crlf + 2 };
		}
		const bodyStart = crlf + 2;
		const bodyEnd = bodyStart + len;
		if (buf.length < bodyEnd + 2) return null;
		return {
			value: buf.subarray(bodyStart, bodyEnd).toString("utf8"),
			nextOffset: bodyEnd + 2,
		};
	}
	if (prefix === 0x2a) {
		// Array (*)
		const crlf = findCrlf(buf, offset + 1);
		if (crlf === -1) return null;
		const count = Number.parseInt(buf.subarray(offset + 1, crlf).toString("utf8"), 10);
		if (!Number.isFinite(count) || count < 0) {
			return { value: null, nextOffset: crlf + 2 };
		}
		const items: RespValue[] = [];
		let cursor = crlf + 2;
		for (let i = 0; i < count; i += 1) {
			const elem = parseRespValue(buf, cursor);
			if (!elem) return null;
			items.push(elem.value);
			cursor = elem.nextOffset;
		}
		return { value: items, nextOffset: cursor };
	}
	return null;
}

export const DEFAULT_VALKEY_RECONNECT_DELAY_MS = 1500;
export const DEFAULT_VALKEY_MAX_RECONNECT_DELAY_MS = 60_000;
export const DEFAULT_VALKEY_ERROR_LOG_INTERVAL_MS = 5 * 60_000;
export const DEFAULT_VALKEY_JITTER_RATIO = 0.15;

export function computeValkeyBackoffDelayMs(
	attempt: number,
	baseDelayMs = DEFAULT_VALKEY_RECONNECT_DELAY_MS,
	maxDelayMs = DEFAULT_VALKEY_MAX_RECONNECT_DELAY_MS,
	jitterRatio = 0,
	randomFn: () => number = Math.random,
): number {
	const safeBase = Number.isFinite(baseDelayMs) && baseDelayMs > 0 ? baseDelayMs : DEFAULT_VALKEY_RECONNECT_DELAY_MS;
	const safeMax = Number.isFinite(maxDelayMs) && maxDelayMs >= safeBase ? maxDelayMs : Math.max(safeBase, DEFAULT_VALKEY_MAX_RECONNECT_DELAY_MS);
	const safeAttempt = Number.isFinite(attempt) && attempt > 0 ? Math.min(Math.floor(attempt), 20) : 0;
	const rawDelay = Math.min(safeMax, Math.round(safeBase * 2 ** safeAttempt));
	const safeJitter = Number.isFinite(jitterRatio) && jitterRatio > 0 ? Math.min(jitterRatio, 0.5) : 0;
	if (safeJitter === 0) {
		return rawDelay;
	}
	const factor = 1 + (randomFn() * 2 - 1) * safeJitter;
	return Math.max(1, Math.min(safeMax, Math.round(rawDelay * factor)));
}

export interface ValkeyPubSubBridgeOptions {
	readonly url?: string | null | undefined;
	readonly channels: readonly string[];
	readonly onMessage: (channel: string, payload: string) => void;
	readonly reconnectDelayMs?: number | undefined;
	readonly maxReconnectDelayMs?: number | undefined;
	readonly errorLogIntervalMs?: number | undefined;
	readonly jitterRatio?: number | undefined;
	readonly onLog?: ((level: "info" | "warn", message: string, meta?: Record<string, unknown>) => void) | undefined;
}

/**
 * Zero-dependency RESP2 Valkey/Redis Pub/Sub bridge for multi-replica Cloud SaaS
 * deployments (works cleanly alongside PgBouncer transaction pooling).
 */
export class ValkeyPubSubBridge {
	private readonly endpoint: ParsedValkeyEndpoint | null;
	private readonly channels: readonly string[];
	private readonly onMessage: (channel: string, payload: string) => void;
	private readonly reconnectDelayMs: number;
	private readonly maxReconnectDelayMs: number;
	private readonly errorLogIntervalMs: number;
	private readonly jitterRatio: number;
	private readonly onLog?: ((level: "info" | "warn", message: string, meta?: Record<string, unknown>) => void) | undefined;
	private wanted = false;
	private notConfiguredLogged = false;
	private subSocket: net.Socket | null = null;
	private pubSocket: net.Socket | null = null;
	private subConnected = false;
	private pubConnected = false;
	private subReconnectTimer: ReturnType<typeof setTimeout> | null = null;
	private pubReconnectTimer: ReturnType<typeof setTimeout> | null = null;
	private subReconnectAttempts = 0;
	private pubReconnectAttempts = 0;
	private subLastErrorLogAtMs = 0;
	private pubLastErrorLogAtMs = 0;
	private subSuppressedErrors = 0;
	private pubSuppressedErrors = 0;
	private subBuffer: Buffer = Buffer.alloc(0);

	constructor(options: ValkeyPubSubBridgeOptions) {
		const trimmedUrl = typeof options.url === "string" ? options.url.trim() : "";
		this.endpoint = trimmedUrl.length > 0 ? parseValkeyUrl(trimmedUrl) : null;
		this.channels = options.channels;
		this.onMessage = options.onMessage;
		this.reconnectDelayMs = options.reconnectDelayMs ?? DEFAULT_VALKEY_RECONNECT_DELAY_MS;
		this.maxReconnectDelayMs = options.maxReconnectDelayMs ?? DEFAULT_VALKEY_MAX_RECONNECT_DELAY_MS;
		this.errorLogIntervalMs = options.errorLogIntervalMs ?? DEFAULT_VALKEY_ERROR_LOG_INTERVAL_MS;
		this.jitterRatio = options.jitterRatio ?? DEFAULT_VALKEY_JITTER_RATIO;
		this.onLog = options.onLog;
	}

	private emitLog(level: "info" | "warn", message: string, meta: Record<string, unknown> = {}): void {
		if (this.onLog) {
			this.onLog(level, message, meta);
		}
		if (level === "info") {
			logger.info(meta, message);
		} else {
			logger.warn(meta, message);
		}
	}

	private logRateLimitedError(
		role: "subscriber" | "publisher",
		message: string,
		err?: unknown,
	): void {
		const now = Date.now();
		const isSub = role === "subscriber";
		const lastAt = isSub ? this.subLastErrorLogAtMs : this.pubLastErrorLogAtMs;
		const attempts = isSub ? this.subReconnectAttempts : this.pubReconnectAttempts;
		if (lastAt > 0 && now - lastAt < this.errorLogIntervalMs) {
			if (isSub) this.subSuppressedErrors += 1;
			else this.pubSuppressedErrors += 1;
			return;
		}
		const suppressed = isSub ? this.subSuppressedErrors : this.pubSuppressedErrors;
		if (isSub) {
			this.subLastErrorLogAtMs = now;
			this.subSuppressedErrors = 0;
		} else {
			this.pubLastErrorLogAtMs = now;
			this.pubSuppressedErrors = 0;
		}
		const nextRetryMs = computeValkeyBackoffDelayMs(
			attempts,
			this.reconnectDelayMs,
			this.maxReconnectDelayMs,
		);
		this.emitLog("warn", message, {
			...(err !== undefined ? { err: safeLogError(err) } : {}),
			host: this.endpoint?.host,
			port: this.endpoint?.port,
			attempt: attempts + 1,
			nextRetryMs,
			...(suppressed > 0 ? { suppressedErrors: suppressed } : {}),
		});
	}

	public isConfigured(): boolean {
		return this.endpoint !== null;
	}

	public isConnected(): boolean {
		return this.endpoint !== null && this.subConnected && this.pubConnected;
	}

	public getDiagnostics(): {
		readonly configured: boolean;
		readonly connected: boolean;
		readonly subReconnectAttempts: number;
		readonly pubReconnectAttempts: number;
		readonly suppressedErrors: number;
	} {
		return {
			configured: this.endpoint !== null,
			connected: this.isConnected(),
			subReconnectAttempts: this.subReconnectAttempts,
			pubReconnectAttempts: this.pubReconnectAttempts,
			suppressedErrors: this.subSuppressedErrors + this.pubSuppressedErrors,
		};
	}

	private createSocket(): net.Socket {
		if (!this.endpoint) {
			throw new Error("ValkeyPubSubBridge socket requested without configured endpoint");
		}
		if (this.endpoint.useTls) {
			return tls.connect({
				host: this.endpoint.host,
				port: this.endpoint.port,
				servername: this.endpoint.host,
			});
		}
		return net.createConnection({
			host: this.endpoint.host,
			port: this.endpoint.port,
		});
	}

	private writeAuthIfNeeded(socket: net.Socket): void {
		if (!this.endpoint?.password) return;
		if (this.endpoint.username && this.endpoint.username !== "default") {
			socket.write(encodeRespCommand(["AUTH", this.endpoint.username, this.endpoint.password]));
		} else {
			socket.write(encodeRespCommand(["AUTH", this.endpoint.password]));
		}
	}

	public async start(): Promise<void> {
		this.wanted = true;
		if (!this.endpoint) {
			if (!this.notConfiguredLogged) {
				this.notConfiguredLogged = true;
				this.emitLog("info", "Valkey/Redis не настроен, работаем в одиночном режиме", {
					mode: "local_only",
				});
			}
			return;
		}
		await Promise.all([this.connectSubscriber(), this.connectPublisher()]);
	}

	private connectSubscriber(): Promise<void> {
		if (!this.wanted || !this.endpoint) return Promise.resolve();
		if (this.subSocket && !this.subSocket.destroyed) return Promise.resolve();

		const endpoint = this.endpoint;
		return new Promise<void>((resolve) => {
			let settled = false;
			const finish = () => {
				if (!settled) {
					settled = true;
					resolve();
				}
			};

			const socket = this.createSocket();
			this.subSocket = socket;
			this.subBuffer = Buffer.alloc(0);
			socket.setKeepAlive(true, 15_000);
			socket.setTimeout(10_000);

			const onReady = () => {
				socket.setTimeout(0);
				const hadFailures = this.subReconnectAttempts > 0 || this.subLastErrorLogAtMs > 0;
				this.subConnected = true;
				this.subReconnectAttempts = 0;
				this.subLastErrorLogAtMs = 0;
				this.subSuppressedErrors = 0;
				if (hadFailures) {
					this.emitLog("info", "Valkey subscriber reconnected", {
						host: endpoint.host,
						port: endpoint.port,
					});
				}
				this.writeAuthIfNeeded(socket);
				if (this.channels.length > 0) {
					socket.write(encodeRespCommand(["SUBSCRIBE", ...this.channels]));
				}
				finish();
			};

			socket.once(endpoint.useTls ? "secureConnect" : "connect", onReady);

			socket.on("data", (chunk: Buffer) => {
				this.subBuffer =
					this.subBuffer.length === 0 ? chunk : Buffer.concat([this.subBuffer, chunk]);
				while (this.subBuffer.length > 0) {
					const parsed = parseRespValue(this.subBuffer, 0);
					if (!parsed) break;
					this.subBuffer = this.subBuffer.subarray(parsed.nextOffset);
					const val = parsed.value;
					if (
						Array.isArray(val) &&
						val.length >= 3 &&
						val[0] === "message" &&
						typeof val[1] === "string" &&
						typeof val[2] === "string"
					) {
						this.onMessage(val[1], val[2]);
					}
				}
			});

			socket.on("timeout", () => {
				this.logRateLimitedError("subscriber", "Valkey subscriber connect timed out");
				socket.destroy();
			});

			socket.on("error", (err: unknown) => {
				this.logRateLimitedError("subscriber", "Valkey subscriber socket error", err);
				finish();
			});

			socket.on("close", () => {
				if (this.subSocket === socket) {
					this.subSocket = null;
					this.subConnected = false;
				}
				finish();
				if (this.wanted && !this.subReconnectTimer) {
					const delayMs = computeValkeyBackoffDelayMs(
						this.subReconnectAttempts,
						this.reconnectDelayMs,
						this.maxReconnectDelayMs,
						this.jitterRatio,
					);
					this.subReconnectAttempts += 1;
					this.subReconnectTimer = setTimeout(() => {
						this.subReconnectTimer = null;
						void this.connectSubscriber();
					}, delayMs);
					this.subReconnectTimer.unref();
				}
			});
		});
	}

	private connectPublisher(): Promise<void> {
		if (!this.wanted || !this.endpoint) return Promise.resolve();
		if (this.pubSocket && !this.pubSocket.destroyed) return Promise.resolve();

		const endpoint = this.endpoint;
		return new Promise<void>((resolve) => {
			let settled = false;
			const finish = () => {
				if (!settled) {
					settled = true;
					resolve();
				}
			};

			const socket = this.createSocket();
			this.pubSocket = socket;
			socket.setKeepAlive(true, 15_000);
			socket.setTimeout(10_000);

			const onReady = () => {
				socket.setTimeout(0);
				const hadFailures = this.pubReconnectAttempts > 0 || this.pubLastErrorLogAtMs > 0;
				this.pubConnected = true;
				this.pubReconnectAttempts = 0;
				this.pubLastErrorLogAtMs = 0;
				this.pubSuppressedErrors = 0;
				if (hadFailures) {
					this.emitLog("info", "Valkey publisher reconnected", {
						host: endpoint.host,
						port: endpoint.port,
					});
				}
				this.writeAuthIfNeeded(socket);
				finish();
			};

			socket.once(endpoint.useTls ? "secureConnect" : "connect", onReady);
			socket.on("data", () => {
				// Drain publisher command replies (+OK / :subscribers) to prevent backpressure stalls
			});
			socket.on("timeout", () => {
				this.logRateLimitedError("publisher", "Valkey publisher connect timed out");
				socket.destroy();
			});
			socket.on("error", (err: unknown) => {
				this.logRateLimitedError("publisher", "Valkey publisher socket error", err);
				finish();
			});
			socket.on("close", () => {
				if (this.pubSocket === socket) {
					this.pubSocket = null;
					this.pubConnected = false;
				}
				finish();
				if (this.wanted && !this.pubReconnectTimer) {
					const delayMs = computeValkeyBackoffDelayMs(
						this.pubReconnectAttempts,
						this.reconnectDelayMs,
						this.maxReconnectDelayMs,
						this.jitterRatio,
					);
					this.pubReconnectAttempts += 1;
					this.pubReconnectTimer = setTimeout(() => {
						this.pubReconnectTimer = null;
						void this.connectPublisher();
					}, delayMs);
					this.pubReconnectTimer.unref();
				}
			});
		});
	}

	public publish(channel: string, payload: string): boolean {
		if (!this.wanted || !this.endpoint || !this.pubSocket || this.pubSocket.destroyed || !this.pubConnected) {
			return false;
		}
		try {
			this.pubSocket.write(encodeRespCommand(["PUBLISH", channel, payload]));
			return true;
		} catch (err: unknown) {
			this.logRateLimitedError("publisher", "Failed to write PUBLISH frame to Valkey socket", err);
			return false;
		}
	}

	public async stop(): Promise<void> {
		this.wanted = false;
		this.subConnected = false;
		this.pubConnected = false;
		this.subReconnectAttempts = 0;
		this.pubReconnectAttempts = 0;
		this.subLastErrorLogAtMs = 0;
		this.pubLastErrorLogAtMs = 0;
		this.subSuppressedErrors = 0;
		this.pubSuppressedErrors = 0;
		if (this.subReconnectTimer) {
			clearTimeout(this.subReconnectTimer);
			this.subReconnectTimer = null;
		}
		if (this.pubReconnectTimer) {
			clearTimeout(this.pubReconnectTimer);
			this.pubReconnectTimer = null;
		}
		const sub = this.subSocket;
		const pub = this.pubSocket;
		this.subSocket = null;
		this.pubSocket = null;
		if (sub) {
			sub.removeAllListeners();
			if (!sub.destroyed) {
				sub.destroy();
			}
		}
		if (pub) {
			pub.removeAllListeners();
			if (!pub.destroyed) {
				pub.destroy();
			}
		}
	}

	public async close(): Promise<void> {
		await this.stop();
	}
}
