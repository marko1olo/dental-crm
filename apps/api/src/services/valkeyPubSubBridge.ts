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

export interface ValkeyPubSubBridgeOptions {
	readonly url: string;
	readonly channels: readonly string[];
	readonly onMessage: (channel: string, payload: string) => void;
	readonly reconnectDelayMs?: number | undefined;
}

/**
 * Zero-dependency RESP2 Valkey/Redis Pub/Sub bridge for multi-replica Cloud SaaS
 * deployments (works cleanly alongside PgBouncer transaction pooling).
 */
export class ValkeyPubSubBridge {
	private readonly endpoint: ParsedValkeyEndpoint;
	private readonly channels: readonly string[];
	private readonly onMessage: (channel: string, payload: string) => void;
	private readonly reconnectDelayMs: number;
	private wanted = false;
	private subSocket: net.Socket | null = null;
	private pubSocket: net.Socket | null = null;
	private subConnected = false;
	private pubConnected = false;
	private subReconnectTimer: ReturnType<typeof setTimeout> | null = null;
	private pubReconnectTimer: ReturnType<typeof setTimeout> | null = null;
	private subBuffer: Buffer = Buffer.alloc(0);

	constructor(options: ValkeyPubSubBridgeOptions) {
		this.endpoint = parseValkeyUrl(options.url);
		this.channels = options.channels;
		this.onMessage = options.onMessage;
		this.reconnectDelayMs = options.reconnectDelayMs ?? 1500;
	}

	public isConnected(): boolean {
		return this.subConnected && this.pubConnected;
	}

	private createSocket(): net.Socket {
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
		if (!this.endpoint.password) return;
		if (this.endpoint.username && this.endpoint.username !== "default") {
			socket.write(encodeRespCommand(["AUTH", this.endpoint.username, this.endpoint.password]));
		} else {
			socket.write(encodeRespCommand(["AUTH", this.endpoint.password]));
		}
	}

	public async start(): Promise<void> {
		this.wanted = true;
		await Promise.all([this.connectSubscriber(), this.connectPublisher()]);
	}

	private connectSubscriber(): Promise<void> {
		if (!this.wanted) return Promise.resolve();
		if (this.subSocket && !this.subSocket.destroyed) return Promise.resolve();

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
				this.subConnected = true;
				this.writeAuthIfNeeded(socket);
				if (this.channels.length > 0) {
					socket.write(encodeRespCommand(["SUBSCRIBE", ...this.channels]));
				}
				finish();
			};

			socket.once(this.endpoint.useTls ? "secureConnect" : "connect", onReady);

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
				logger.warn(
					{ host: this.endpoint.host, port: this.endpoint.port },
					"Valkey subscriber connect timed out",
				);
				socket.destroy();
			});

			socket.on("error", (err: unknown) => {
				logger.warn(
					{ err: safeLogError(err), host: this.endpoint.host, port: this.endpoint.port },
					"Valkey subscriber socket error",
				);
				finish();
			});

			socket.on("close", () => {
				if (this.subSocket === socket) {
					this.subSocket = null;
					this.subConnected = false;
				}
				finish();
				if (this.wanted && !this.subReconnectTimer) {
					this.subReconnectTimer = setTimeout(() => {
						this.subReconnectTimer = null;
						void this.connectSubscriber();
					}, this.reconnectDelayMs);
					this.subReconnectTimer.unref();
				}
			});
		});
	}

	private connectPublisher(): Promise<void> {
		if (!this.wanted) return Promise.resolve();
		if (this.pubSocket && !this.pubSocket.destroyed) return Promise.resolve();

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
				this.pubConnected = true;
				this.writeAuthIfNeeded(socket);
				finish();
			};

			socket.once(this.endpoint.useTls ? "secureConnect" : "connect", onReady);
			socket.on("data", () => {
				// Drain publisher command replies (+OK / :subscribers) to prevent backpressure stalls
			});
			socket.on("timeout", () => {
				logger.warn(
					{ host: this.endpoint.host, port: this.endpoint.port },
					"Valkey publisher connect timed out",
				);
				socket.destroy();
			});
			socket.on("error", (err: unknown) => {
				logger.warn(
					{ err: safeLogError(err), host: this.endpoint.host, port: this.endpoint.port },
					"Valkey publisher socket error",
				);
				finish();
			});
			socket.on("close", () => {
				if (this.pubSocket === socket) {
					this.pubSocket = null;
					this.pubConnected = false;
				}
				finish();
				if (this.wanted && !this.pubReconnectTimer) {
					this.pubReconnectTimer = setTimeout(() => {
						this.pubReconnectTimer = null;
						void this.connectPublisher();
					}, this.reconnectDelayMs);
					this.pubReconnectTimer.unref();
				}
			});
		});
	}

	public publish(channel: string, payload: string): boolean {
		if (!this.wanted || !this.pubSocket || this.pubSocket.destroyed || !this.pubConnected) {
			return false;
		}
		try {
			this.pubSocket.write(encodeRespCommand(["PUBLISH", channel, payload]));
			return true;
		} catch (err: unknown) {
			logger.warn(
				{ err: safeLogError(err), channel },
				"Failed to write PUBLISH frame to Valkey socket",
			);
			return false;
		}
	}

	public async stop(): Promise<void> {
		this.wanted = false;
		this.subConnected = false;
		this.pubConnected = false;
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
		if (sub && !sub.destroyed) {
			sub.destroy();
		}
		if (pub && !pub.destroyed) {
			pub.destroy();
		}
	}
}
