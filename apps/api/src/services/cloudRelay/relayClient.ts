import { createPrivateKey, createPublicKey, randomInt, type KeyObject } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { WebSocket } from "ws";
import { getApiAppVersion } from "../../lib/appVersion.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { isDcr1Buffer } from "./dcr1FrameCodec.js";
import { handleInboundBinaryFrame } from "./dcr1FrameDispatcher.js";
import { processJsonTunnelRequest } from "./jsonTunnelExecutor.js";
import { buildEdgeAuthProof, setNetworkClockSkewMs } from "./relaySecurity.js";
import {
	type CloudRelayConfig,
	type InboundBinaryStream,
	isTunnelRequestPayload,
	type RelayLogLike,
	type RelayOutboundMessage,
} from "./relayTypes.js";

const fallbackLogger = createApiLogger("cloudRelayClient");

export class CloudRelayClient {
	private ws: WebSocket | null = null;
	private isRunning = false;
	private reconnectAttempts = 0;
	private missedPongs = 0;
	private reconnectTimer: NodeJS.Timeout | null = null;
	private pingTimer: NodeJS.Timeout | null = null;
	private lastConnectedAt: number | null = null;
	private lastError: string | null = null;
	private readonly config: CloudRelayConfig;
	private readonly app?: FastifyInstance | undefined;
	private readonly privateKey: KeyObject | undefined;
	private readonly relayPublicKey: KeyObject | undefined;
	private readonly inboundStreams = new BoundedTtlMap<string, InboundBinaryStream>({
		maxEntries: 512,
		ttlMs: 120_000,
		onEvict: (_id, stream, reason) => {
			if (!stream.completed && reason !== "clear") {
				stream.completed = true;
				const err = new Error(`Inbound relay stream evicted (${reason})`);
				stream.controller.abort(err);
				stream.bodyStream.destroy(err);
			}
		},
	});

	constructor(config: CloudRelayConfig, app?: FastifyInstance | undefined) {
		this.config = config;
		this.app = app;
		this.privateKey = config.ed25519PrivateKeyPem
			? createPrivateKey({ key: config.ed25519PrivateKeyPem, format: "pem" })
			: undefined;
		this.relayPublicKey = config.relayPublicKeyPem
			? createPublicKey({ key: config.relayPublicKeyPem, format: "pem" })
			: undefined;
	}

	private log(): RelayLogLike {
		return this.app?.log ?? fallbackLogger;
	}

	public getStatus() {
		return {
			enabled: this.config.enabled,
			relayUrl: this.config.relayUrl,
			clinicId: this.config.clinicId,
			isConnected: Boolean(this.ws && this.ws.readyState === WebSocket.OPEN),
			reconnectAttempts: this.reconnectAttempts,
			lastConnectedAt: this.lastConnectedAt ? new Date(this.lastConnectedAt).toISOString() : null,
			lastError: this.lastError,
		};
	}

	public start(): void {
		if (!this.config.enabled || !this.config.relayUrl || !this.config.authToken) {
			return;
		}
		if (this.isRunning) {
			return;
		}
		this.isRunning = true;
		this.connect();
	}

	public stop(): void {
		this.isRunning = false;
		if (this.reconnectTimer) {
			clearTimeout(this.reconnectTimer);
			this.reconnectTimer = null;
		}
		if (this.pingTimer) {
			clearInterval(this.pingTimer);
			this.pingTimer = null;
		}
		for (const [, stream] of this.inboundStreams.entries()) {
			if (!stream.completed) {
				stream.completed = true;
				stream.controller.abort(new Error("CloudRelayClient stopped"));
				stream.bodyStream.destroy();
			}
		}
		this.inboundStreams.clear();
		if (this.ws) {
			try {
				this.ws.close(1000, "Клиент клиники остановлен");
			} catch (err: unknown) {
				this.log().debug({ err: safeLogError(err) }, "Error closing WebSocket on stop");
			}
			this.ws = null;
		}
	}

	private connect(): void {
		if (!this.isRunning || !this.config.authToken) return;

		try {
			const upgradeProof = buildEdgeAuthProof(
				this.config.clinicId,
				this.config.ed25519KeyId,
				this.privateKey,
			);
			const headers: Record<string, string> = {
				authorization: `Bearer ${this.config.authToken}`,
				"x-dente-clinic-id": this.config.clinicId,
			};
			if (upgradeProof) {
				headers["x-dente-ed25519-key-id"] = upgradeProof.keyId;
				headers["x-dente-ed25519-timestamp"] = String(upgradeProof.timestampMs);
				headers["x-dente-ed25519-nonce"] = upgradeProof.nonce;
				headers["x-dente-ed25519-signature"] = upgradeProof.signatureBase64Url;
			}

			this.ws = new WebSocket(this.config.relayUrl, { headers });

			this.ws.on("open", () => {
				this.reconnectAttempts = 0;
				this.missedPongs = 0;
				this.lastConnectedAt = Date.now();
				this.lastError = null;
				const helloProof = buildEdgeAuthProof(
					this.config.clinicId,
					this.config.ed25519KeyId,
					this.privateKey,
				);

				this.sendMessage({
					type: "EDGE_HELLO",
					clinicId: this.config.clinicId,
					appVersion: this.config.appVersion?.trim() || getApiAppVersion(),
					protocolVersion: 2,
					capabilities: ["dcr1-binary-64k", "ed25519"],
					...(helloProof ? { authProof: helloProof } : {}),
				});

				this.startHeartbeat();
			});

			this.ws.on("message", (raw: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
				const buf = Buffer.isBuffer(raw)
					? raw
					: Array.isArray(raw)
						? Buffer.concat(raw)
						: Buffer.from(raw);
				if (isBinary || isDcr1Buffer(buf)) {
					handleInboundBinaryFrame(
						{
							getWs: () => this.ws,
							config: this.config,
							app: this.app,
							privateKey: this.privateKey,
							relayPublicKey: this.relayPublicKey,
							inboundStreams: this.inboundStreams,
							setLastError: (msg) => {
								this.lastError = msg;
							},
							log: () => this.log(),
						},
						buf,
					).catch((err: unknown) => {
						this.lastError = err instanceof Error ? err.message : String(err);
						this.log().warn({ err: safeLogError(err) }, "Error processing binary DCR1 frame");
					});
					return;
				}
				this.handleMessage(buf.toString("utf8")).catch((err: unknown) => {
					this.lastError = err instanceof Error ? err.message : String(err);
					this.log().warn({ err: safeLogError(err) }, "Error processing JSON relay message");
				});
			});

			this.ws.on("close", () => {
				this.stopHeartbeat();
				this.scheduleReconnect();
			});

			this.ws.on("error", (err: Error) => {
				this.lastError = err.message;
				if (this.ws) {
					try {
						this.ws.close();
					} catch (closeErr: unknown) {
						this.log().debug(
							{ err: safeLogError(closeErr) },
							"Error closing WebSocket after error",
						);
					}
				}
			});
		} catch (err: unknown) {
			this.lastError = err instanceof Error ? err.message : String(err);
			this.scheduleReconnect();
		}
	}

	private startHeartbeat(): void {
		this.stopHeartbeat();
		this.missedPongs = 0;
		const pingTimer = setInterval(() => {
			if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

			if (this.missedPongs >= 2) {
				this.lastError = "HEARTBEAT_TIMEOUT: 2 consecutive missed PONGs from cloud relay";
				try {
					this.ws.terminate();
				} catch (termErr: unknown) {
					this.log().warn(
						{ err: safeLogError(termErr) },
						"Error terminating unresponsive WebSocket",
					);
				}
				return;
			}

			this.missedPongs++;
			this.sendMessage({ type: "PING", timestamp: Date.now() });
		}, this.config.pingIntervalMs ?? 20000);
		pingTimer.unref();
		this.pingTimer = pingTimer;
	}

	private stopHeartbeat(): void {
		if (this.pingTimer) {
			clearInterval(this.pingTimer);
			this.pingTimer = null;
		}
	}

	private scheduleReconnect(): void {
		if (!this.isRunning) return;
		if (this.reconnectTimer) return;

		const initialMs = this.config.reconnectInitialMs ?? 1000;
		const maxMs = this.config.reconnectMaxMs ?? 30000;
		const delay =
			Math.min(initialMs * Math.pow(1.5, this.reconnectAttempts), maxMs) + randomInt(0, 500);

		this.reconnectAttempts++;

		this.reconnectTimer = setTimeout(() => {
			this.reconnectTimer = null;
			this.connect();
		}, delay);
		this.reconnectTimer.unref();
	}

	private sendMessage(msg: RelayOutboundMessage): void {
		if (this.ws && this.ws.readyState === WebSocket.OPEN) {
			try {
				this.ws.send(JSON.stringify(msg));
			} catch (err: unknown) {
				this.log().debug(
					{ err: safeLogError(err), messageType: msg.type },
					"Failed to send WebSocket message to cloud relay",
				);
			}
		}
	}

	private async handleMessage(rawText: string): Promise<void> {
		let parsed: unknown;
		try {
			parsed = JSON.parse(rawText);
		} catch (err: unknown) {
			this.log().debug(
				{ err: safeLogError(err) },
				"Ignoring malformed JSON message from cloud relay",
			);
			return;
		}
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return;
		}

		if ("type" in parsed && parsed.type === "PING") {
			this.sendMessage({ type: "PONG", timestamp: Date.now() });
			return;
		}

		if ("type" in parsed && parsed.type === "PONG") {
			this.missedPongs = 0;
			if ("timestamp" in parsed && typeof parsed.timestamp === "number") {
				setNetworkClockSkewMs(parsed.timestamp - Date.now());
			}
			return;
		}

		if (isTunnelRequestPayload(parsed)) {
			await processJsonTunnelRequest(
				{
					config: this.config,
					app: this.app,
					sendMessage: (msg) => this.sendMessage(msg),
				},
				parsed,
			);
		}
	}
}
