/**
 * Stateless Edge Relay Server (RF contour).
 * Bridges external portal, webhook (Telegram / SBP / ProDoctorov), and mobile requests
 * to local clinics behind CGNAT using 64 KiB binary chunked streams + Ed25519 signatures.
 */

import { createHash, randomUUID, timingSafeEqual, type KeyObject } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { WebSocketServer, type WebSocket } from "ws";
import { z } from "zod";
import { BoundedTtlMap } from "./boundedTtlMap.js";
import {
	decodeBinaryFrame,
	encodeBinaryFrame,
	evaluateRelayRouteAccess,
	FrameType,
	isDcr1BinaryBuffer,
	RELAY_CHUNK_SIZE_BYTES,
	sanitizeRelayHeaders,
	streamAbortMetadataSchema,
	streamEndMetadataSchema,
	streamPayloadsAsBinaryFrames,
	streamResponseHeadSchema,
	verifyDecodedBinaryFrame,
} from "./chunkProtocol.js";
import {
	parseTrustedProxyCidrsFromEnv,
	ReleaseManagerService,
	resolveClientIpWithTrustedProxies,
	resolveLegalBasisForCountry,
	type ControlPlaneRepository,
	type LegalOperatorRequisites,
} from "@dental/control-plane";
import {
	parseEd25519PrivateKey,
	parseEd25519PublicKey,
	verifyBearerTokenTimingSafe,
	verifyBytesEd25519,
	verifyHandshakeProof,
} from "./ed25519Auth.js";
import { createRelayLogger, serializeRelayError, type RelayLogger } from "./logger.js";
import { RelayRegistry, type EdgeClinicConnection } from "./relayRegistry.js";
import {
	PartnerPayoutInputSchema,
	PartnerRegisterInputSchema,
	ReserveTenantSlugInputSchema,
	SaasCheckoutInputSchema,
	TradeInReviewInputSchema,
} from "./controlPlane/controlPlaneSchema.js";
import {
	handleControlPlaneReleaseRoute,
	isControlPlaneReleasePath,
} from "./controlPlane/releaseRoutes.js";
import {
	buildControlPlanePlansCatalog,
	createMarketingEventCounters,
	DEFAULT_MARKETING_EVENT_RATE_LIMIT_PER_MIN,
	detectZeroPhiMarketingViolation,
	MARKETING_EVENT_MAX_BODY_BYTES,
	MarketingEventInputSchema,
	type MarketingEventCounters,
} from "./controlPlane/marketingZeroPhi.js";
import {
	ControlPlaneBillingError,
	ControlPlaneSaasBillingService,
} from "./saasBilling/saasBillingService.js";
import { AiGatewayRouter, type AiGatewayRouterConfig } from "./routes/aiGateway.js";
import { GeminiLiveProxy, type GeminiLiveProxyConfig } from "./routes/geminiLiveProxy.js";
import { resolveEgressProxyUrlFromEnv } from "./services/egressProxy.js";
import type { RegisteredAiGatewayLicense } from "./services/licenseAuthGuard.js";
import { failoverModelAliasesSchema } from "./services/manifestSigner.js";

export interface CloudRelayServerConfig {
	readonly host?: string | undefined;
	readonly port?: number | undefined;
	readonly authToken?: string | undefined;
	readonly relayPrivateKeyPem?: string | undefined;
	readonly relayPublicKeyPem?: string | undefined;
	readonly clinicPublicKeys?: Readonly<Record<string, string>> | undefined;
	readonly remoteStaffAccessClinics?: Readonly<Record<string, boolean>> | undefined;
	readonly requireEd25519Signatures?: boolean | undefined;
	readonly requestTimeoutMs?: number | undefined;
	readonly heartbeatIntervalMs?: number | undefined;
	readonly silentLogs?: boolean | undefined;
	readonly onLog?: ((entry: Record<string, unknown>, serialized: string) => void) | undefined;
	readonly controlPlaneAdminSecret?: string | undefined;
	readonly saasLicensePrivateKeyPem?: string | undefined;
	readonly saasLicenseKeyId?: string | undefined;
	readonly controlPlaneLegalOperatorConfig?: LegalOperatorRequisites | undefined;
	readonly controlPlaneDatabaseUrl?: string | undefined;
	readonly controlPlaneRepository?: ControlPlaneRepository | undefined;
	readonly controlPlaneAllowInMemory?: boolean | undefined;
	readonly controlPlaneEnabled?: boolean | undefined;
	readonly controlPlaneAutoMigrate?: boolean | undefined;
	readonly releaseRootPublicKeys?: Readonly<Record<string, string>> | undefined;
	readonly releaseCanaryWindowHours?: number | undefined;
	readonly releaseCanaryRollbackThresholdBps?: number | undefined;
	readonly releaseCanaryMinSampleSize?: number | undefined;
	readonly releaseAllowedArtifactHosts?: readonly string[] | undefined;
	readonly globalKillSwitchForced?: boolean | undefined;
	readonly trustedProxyCidrs?: readonly string[] | undefined;
	readonly controlPlaneRateLimitPerMinute?: number | undefined;
	readonly marketingEventRateLimitPerMinute?: number | undefined;
	readonly aiGateway?: AiGatewayRouterConfig | undefined;
	readonly geminiLive?: GeminiLiveProxyConfig | undefined;
	readonly offsiteVault?: {
		readonly storageDir?: string | undefined;
		readonly authToken?: string | undefined;
		readonly maxUploadBytes?: number | undefined;
	} | undefined;
}

const OFFSITE_ENCRYPTED_MAGICS: readonly Buffer[] = [
	Buffer.from("DENTETB2", "ascii"),
	Buffer.from("DENTEDL1", "ascii"),
	Buffer.from("DENTE_ZK_BACKUP_V1\n", "utf8"),
	Buffer.from("DENTEVL2", "ascii"),
];
const OFFSITE_MAX_MAGIC_LEN = 19;
const DEFAULT_OFFSITE_MAX_UPLOAD_BYTES = 256 * 1024 * 1024;
const MAX_EDGE_WS_PAYLOAD_BYTES = 4 * 1024 * 1024;
const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._-]{1,128}$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

function isSafeClinicId(clinicId: string): boolean {
	return SAFE_SEGMENT_RE.test(clinicId) && clinicId !== "." && !clinicId.includes("..");
}

function getOwnRecordValue<T>(
	record: Readonly<Record<string, T>> | undefined,
	key: string,
): T | undefined {
	if (!record || !Object.prototype.hasOwnProperty.call(record, key)) return undefined;
	return record[key];
}

async function ensureDirectoryHierarchyNoSymlinks(
	storageDir: string,
	relativeKey: string,
): Promise<{ readonly realRoot: string; readonly realParent: string; readonly finalPath: string } | null> {
	const resolvedRoot = path.resolve(storageDir);
	await fsp.mkdir(resolvedRoot, { recursive: true });
	const rootStat = await fsp.lstat(resolvedRoot);
	if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
		return null;
	}
	const realRoot = await fsp.realpath(resolvedRoot);
	const normalizedRel = relativeKey.replaceAll("\\", "/");
	const parts = normalizedRel.split("/").filter((part) => part.length > 0);
	if (parts.length < 2 || parts.some((part) => part === "." || part === "..")) {
		return null;
	}

	let currentDir = realRoot;
	for (let i = 0; i < parts.length - 1; i += 1) {
		const segment = parts[i];
		if (!segment) return null;
		const nextDir = path.join(currentDir, segment);
		try {
			const stat = await fsp.lstat(nextDir);
			if (stat.isSymbolicLink() || !stat.isDirectory()) {
				return null;
			}
		} catch (err: unknown) {
			if (typeof err === "object" && err !== null && Reflect.get(err, "code") === "ENOENT") {
				await fsp.mkdir(nextDir);
				const createdStat = await fsp.lstat(nextDir);
				if (createdStat.isSymbolicLink() || !createdStat.isDirectory()) {
					return null;
				}
			} else {
				throw err;
			}
		}
		currentDir = nextDir;
	}

	const realParent = await fsp.realpath(currentDir);
	const parentRel = path.relative(realRoot, realParent);
	if (parentRel.startsWith("..") || path.isAbsolute(parentRel)) {
		return null;
	}

	const fileName = parts[parts.length - 1];
	if (!fileName) return null;
	const finalPath = path.join(realParent, fileName);
	const finalRel = path.relative(realRoot, finalPath);
	if (!finalRel || finalRel.startsWith("..") || path.isAbsolute(finalRel)) {
		return null;
	}
	try {
		const targetStat = await fsp.lstat(finalPath);
		if (targetStat.isSymbolicLink() || !targetStat.isFile()) {
			return null;
		}
	} catch (err: unknown) {
		if (typeof err !== "object" || err === null || Reflect.get(err, "code") !== "ENOENT") {
			throw err;
		}
	}
	return { realRoot, realParent, finalPath };
}

function hasAllowedEncryptedOffsiteMagic(prefix: Buffer): boolean {
	return OFFSITE_ENCRYPTED_MAGICS.some(
		(magic) => prefix.byteLength >= magic.byteLength && prefix.subarray(0, magic.byteLength).equals(magic),
	);
}

const edgeHelloSchema = z
	.object({
		type: z.literal("EDGE_HELLO"),
		clinicId: z.string().min(1).max(128),
		appVersion: z.string().max(64).optional(),
		protocolVersion: z.number().int().min(1).max(10).optional(),
		remoteStaffAccessEnabled: z.boolean().optional(),
		authProof: z
			.object({
				clinicId: z.string().min(1).max(128),
				keyId: z.string().min(1).max(64),
				timestampMs: z.number().finite(),
				nonce: z.string().min(8).max(128),
				signatureBase64Url: z.string().min(16).max(512),
			})
			.strict()
			.optional(),
	})
	.passthrough();

const pingPongSchema = z
	.object({
		type: z.enum(["PING", "PONG"]),
		timestamp: z.number().finite().optional(),
	})
	.passthrough();

const legacyResponseSchema = z
	.object({
		type: z.literal("HTTP_RESPONSE"),
		id: z.string().min(1).max(128),
		statusCode: z.number().int().min(100).max(599),
		headers: z.record(z.string()).optional(),
		body: z.string().nullable().optional(),
		isBase64: z.boolean().optional(),
	})
	.passthrough();

function sendJson(
	res: ServerResponse,
	statusCode: number,
	body: Record<string, unknown>,
	extraHeaders?: Readonly<Record<string, string>>,
): void {
	if (res.headersSent) return;
	const json = JSON.stringify(body);
	res.writeHead(statusCode, {
		"content-type": "application/json; charset=utf-8",
		"content-length": Buffer.byteLength(json, "utf8"),
		...(extraHeaders ?? {}),
	});
	res.end(json);
}

function toRawBuffer(data: Buffer | ArrayBuffer | Buffer[]): Buffer {
	if (Buffer.isBuffer(data)) return data;
	if (Array.isArray(data)) return Buffer.concat(data);
	return Buffer.from(data);
}

function parseForwardTarget(urlPathnameAndQuery: string): {
	readonly clinicId: string;
	readonly targetUrl: string;
	readonly kind: "portal" | "relay" | "webhook";
} | null {
	const parsed = new URL(urlPathnameAndQuery, "http://relay.local");
	const segments = parsed.pathname.split("/").filter((s) => s.length > 0);
	if (segments.length < 2) return null;

	const prefix = segments[0];
	const rawClinicId = segments[1];
	if (!rawClinicId) return null;
	if (!isSafeClinicId(rawClinicId)) return null;
	const clinicId = rawClinicId;

	if (prefix === "portal" || prefix === "relay") {
		const restPath = `/${segments.slice(2).join("/")}`;
		return {
			clinicId,
			targetUrl: `${restPath}${parsed.search}`,
			kind: prefix,
		};
	}

	if (prefix === "webhooks" && segments.length >= 3) {
		const provider = segments[2] ?? "";
		const rest = segments.slice(3).join("/");
		let webhookTarget: string;
		if (provider === "v1" && rest) {
			webhookTarget = `/api/v1/webhooks/${rest}${parsed.search}`;
		} else if (
			provider === "booking" ||
			provider === "max" ||
			provider === "vk" ||
			provider === "sber"
		) {
			webhookTarget = `/api/webhooks/${provider}${rest ? `/${rest}` : ""}${parsed.search}`;
		} else {
			webhookTarget = `/api/${provider}/webhook${rest ? `/${rest}` : ""}${parsed.search}`;
		}
		return {
			clinicId,
			targetUrl: webhookTarget,
			kind: "webhook",
		};
	}

	return null;
}

export class CloudRelayServer {
	private readonly config: CloudRelayServerConfig;
	private readonly logger: RelayLogger;
	private readonly registry: RelayRegistry;
	private readonly httpServer: Server;
	private readonly wss: WebSocketServer;
	private readonly relayPrivateKey: KeyObject | undefined;
	private readonly relayPublicKey: KeyObject | undefined;
	readonly saasBilling: ControlPlaneSaasBillingService | null;
	readonly releaseManager: ReleaseManagerService | null;
	readonly aiGateway: AiGatewayRouter;
	readonly geminiLiveProxy: GeminiLiveProxy;
	private readonly trustedProxyCidrs: readonly string[];
	private readonly controlPlaneRateLimitPerMinute: number;
	private readonly marketingEventRateLimitPerMinute: number;
	private readonly controlPlaneIpRateLimits = new BoundedTtlMap<string, number>({
		maxEntries: 20_000,
		ttlMs: 60_000,
	});
	private readonly releaseNonceCache = new BoundedTtlMap<string, true>({
		maxEntries: 50_000,
		ttlMs: 10 * 60_000,
	});
	private readonly marketingEventIpRateLimits = new BoundedTtlMap<string, number>({
		maxEntries: 50_000,
		ttlMs: 60_000,
	});
	private readonly marketingEventDedup = new BoundedTtlMap<string, true>({
		maxEntries: 50_000,
		ttlMs: 24 * 60 * 60_000,
	});
	private readonly marketingCounters: MarketingEventCounters = createMarketingEventCounters();
	private readonly backpressuredStreamsByWs = new WeakMap<WebSocket, Set<string>>();
	private heartbeatTimer: NodeJS.Timeout | null = null;
	private started = false;

	constructor(config: CloudRelayServerConfig = {}) {
		this.config = config;
		this.logger = createRelayLogger({
			service: "cloud-relay",
			silent: Boolean(config.silentLogs),
			onLog: config.onLog,
		});
		this.trustedProxyCidrs = config.trustedProxyCidrs ?? [];
		this.controlPlaneRateLimitPerMinute = config.controlPlaneRateLimitPerMinute ?? 30;
		this.marketingEventRateLimitPerMinute =
			config.marketingEventRateLimitPerMinute ?? DEFAULT_MARKETING_EVENT_RATE_LIMIT_PER_MIN;
		const controlPlaneEnabled = config.controlPlaneEnabled !== false;
		this.saasBilling = controlPlaneEnabled
			? new ControlPlaneSaasBillingService({
					repository: config.controlPlaneRepository,
					connectionString: config.controlPlaneDatabaseUrl,
					isProduction: config.controlPlaneAllowInMemory !== true,
					silentLogs: config.silentLogs,
					logger: this.logger,
					defaultLicenseKeyId: config.saasLicenseKeyId,
					legalOperatorConfig: config.controlPlaneLegalOperatorConfig,
				})
			: null;
		this.releaseManager = this.saasBilling
			? new ReleaseManagerService(this.saasBilling.repository, {
					trustedRootPublicKeys: config.releaseRootPublicKeys,
					canaryWindowHours: config.releaseCanaryWindowHours,
					canaryRollbackThresholdBps: config.releaseCanaryRollbackThresholdBps,
					canaryMinSampleSize: config.releaseCanaryMinSampleSize,
					globalKillSwitchForced: config.globalKillSwitchForced,
					allowedArtifactHosts: config.releaseAllowedArtifactHosts,
					logger: this.logger,
				})
			: null;
		this.registry = new RelayRegistry();
		this.aiGateway = new AiGatewayRouter(
			{
				adminSecret: config.controlPlaneAdminSecret,
				...config.aiGateway,
			},
			this.logger,
		);
		this.geminiLiveProxy = new GeminiLiveProxy({
			authGuard: this.aiGateway.authGuard,
			costGuard: this.aiGateway.costGuard,
			egressProxy: this.aiGateway.egressProxy,
			logger: this.logger,
			config: {
				geminiApiKey: config.geminiLive?.geminiApiKey ?? config.aiGateway?.providerKeys?.geminiApiKey,
				geminiApiKeys: config.geminiLive?.geminiApiKeys ?? config.aiGateway?.providerKeys?.geminiApiKeys,
				keyPool: config.geminiLive?.keyPool ?? this.aiGateway.keyPool,
				getAllowedModels: () => this.aiGateway.getAllowedModels(),
				getDefaultModelId: () => this.aiGateway.manifestSigner.getDefaultLiveModelId(),
				...config.geminiLive,
			},
		});
		this.relayPrivateKey = config.relayPrivateKeyPem
			? parseEd25519PrivateKey(config.relayPrivateKeyPem)
			: undefined;
		this.relayPublicKey = config.relayPublicKeyPem
			? parseEd25519PublicKey(config.relayPublicKeyPem)
			: undefined;

		this.httpServer = createServer((req, res) => {
			void this.handleHttpRequest(req, res).catch((err) => {
				this.logger.error({ err: serializeRelayError(err) }, "Unhandled HTTP error in cloud relay");
				if (!res.headersSent) {
					sendJson(res, 500, { error: "InternalRelayError", message: "Cloud relay error" });
				} else if (!res.destroyed) {
					res.destroy();
				}
			});
		});
		this.httpServer.headersTimeout = 15_000;
		this.httpServer.requestTimeout = 180_000;
		this.httpServer.keepAliveTimeout = 65_000;

		this.wss = new WebSocketServer({
			noServer: true,
			maxPayload: MAX_EDGE_WS_PAYLOAD_BYTES,
		});
		this.httpServer.on("upgrade", (req, socket, head) => {
			this.handleWsUpgrade(req, socket, head);
		});
	}

	public getRegistry(): RelayRegistry {
		return this.registry;
	}

	public getMarketingEventCounters(): Readonly<MarketingEventCounters> {
		return { ...this.marketingCounters };
	}

	public getAddress(): { readonly host: string; readonly port: number } | null {
		const addr = this.httpServer.address();
		if (!addr || typeof addr === "string") return null;
		return { host: addr.address, port: addr.port };
	}

	public async start(): Promise<{ readonly host: string; readonly port: number }> {
		if (this.started) {
			const addr = this.getAddress();
			if (addr) return addr;
		}
		if (this.saasBilling && this.config.controlPlaneAutoMigrate) {
			await this.saasBilling.ensureBaselineSchema();
		}
		// Fail closed against unauthenticated wildcard bindings in server.ts; compose passes CLOUD_RELAY_HOST=0.0.0.0 inside internal bridge network.
		const host = this.config.host ?? "127.0.0.1";
		const port = this.config.port ?? 0;

		await new Promise<void>((resolve, reject) => {
			const onError = (err: Error): void => {
				this.httpServer.off("error", onError);
				reject(err);
			};
			this.httpServer.once("error", onError);
			this.httpServer.listen(port, host, () => {
				this.httpServer.off("error", onError);
				resolve();
			});
		});

		this.started = true;
		this.startHeartbeatLoop();
		const addr = this.getAddress();
		if (!addr) {
			throw new Error("Cloud relay failed to resolve listening address");
		}
		this.logger.info({ host: addr.host, port: addr.port }, "Cloud relay listening");
		return addr;
	}

	public async stop(): Promise<void> {
		if (this.heartbeatTimer) {
			clearInterval(this.heartbeatTimer);
			this.heartbeatTimer = null;
		}
		this.registry.clearAll();
		await new Promise<void>((resolve) => {
			this.wss.close(() => {
				if (!this.httpServer.listening) {
					resolve();
					return;
				}
				this.httpServer.close(() => resolve());
			});
		});
		if (this.saasBilling) {
			await this.saasBilling.close();
		}
		this.aiGateway.close();
		this.started = false;
	}

	private startHeartbeatLoop(): void {
		if (this.heartbeatTimer) {
			clearInterval(this.heartbeatTimer);
		}
		const intervalMs = this.config.heartbeatIntervalMs ?? 20_000;
		const timer = setInterval(() => {
			const now = Date.now();
			const payload = JSON.stringify({ type: "PING", timestamp: now });
			for (const [clinicId, conn] of this.registry.clinics.entries()) {
				if (conn.ws.readyState !== conn.ws.OPEN) continue;
				if (conn.missedPongs >= 2) {
					this.logger.warn(
						{ clinicId, missedPongs: conn.missedPongs },
						"Terminating unresponsive edge clinic tunnel after 2 missed PONGs",
					);
					this.registry.removeClinicIfMatches(clinicId, conn.ws);
					try {
						conn.ws.terminate();
					} catch (termErr) {
						this.logger.warn(
							{ clinicId, err: serializeRelayError(termErr) },
							"Error terminating unresponsive edge clinic WebSocket",
						);
					}
					continue;
				}
				conn.missedPongs += 1;
				try {
					conn.ws.send(payload);
				} catch (sendErr) {
					this.logger.warn(
						{ clinicId, err: serializeRelayError(sendErr) },
						"Error sending heartbeat PING to edge clinic tunnel",
					);
				}
			}
		}, intervalMs);
		timer.unref();
		this.heartbeatTimer = timer;
	}

	private handleWsUpgrade(
		req: IncomingMessage,
		socket: import("node:stream").Duplex,
		head: Buffer,
	): void {
		const rawUpgradeUrl = req.url || "/";
		if (
			!rawUpgradeUrl.startsWith("/") ||
			rawUpgradeUrl.startsWith("//") ||
			rawUpgradeUrl.includes("\\") ||
			/[\u0000-\u001f\u007f]/.test(rawUpgradeUrl)
		) {
			this.logger.warn(
				{ url: rawUpgradeUrl },
				"Rejected malformed or non-relative WebSocket upgrade URL",
			);
			socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
			socket.destroy();
			return;
		}
		let parsedUrl: URL;
		try {
			// Parse strictly against a constant local origin — never interpolate untrusted req.headers.host.
			parsedUrl = new URL(rawUpgradeUrl, "http://relay.local");
		} catch (err) {
			this.logger.warn(
				{ err: serializeRelayError(err), url: rawUpgradeUrl },
				"Rejected malformed WebSocket upgrade URL",
			);
			socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
			socket.destroy();
			return;
		}
		if (parsedUrl.pathname === "/ws/gemini-live") {
			this.geminiLiveProxy.handleUpgrade(this.wss, req, socket, head, parsedUrl);
			return;
		}
		if (parsedUrl.pathname !== "/edge") {
			socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
			socket.destroy();
			return;
		}

		// Never allow secret tokens in URL query string
		if (parsedUrl.searchParams.has("token") || parsedUrl.searchParams.has("authToken")) {
			socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
			socket.destroy();
			return;
		}

		const clinicIdHeader = req.headers["x-dente-clinic-id"];
		const clinicId = typeof clinicIdHeader === "string" ? clinicIdHeader.trim() : "";
		if (!isSafeClinicId(clinicId)) {
			socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
			socket.destroy();
			return;
		}

		const authHeader = req.headers.authorization;
		const presentedBearer =
			typeof authHeader === "string" && authHeader.startsWith("Bearer ")
				? authHeader.slice(7).trim()
				: undefined;

		const configuredAuthToken =
			typeof this.config.authToken === "string" && this.config.authToken.trim().length > 0
				? this.config.authToken.trim()
				: undefined;
		if (configuredAuthToken && !verifyBearerTokenTimingSafe(presentedBearer, configuredAuthToken)) {
			socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
			socket.destroy();
			return;
		}

		// Optional Ed25519 upgrade-level handshake verification when configured
		const clinicPubPem = getOwnRecordValue(this.config.clinicPublicKeys, clinicId);
		// Audit11 F1-03 fail-closed: never accept unauthenticated /edge upgrades
		// when no bearer token, no pinned clinic public key, and no Ed25519 policy exist.
		if (!configuredAuthToken && !clinicPubPem && !this.config.requireEd25519Signatures) {
			this.logger.warn(
				{ clinicId },
				"Rejected edge upgrade: missing authToken, clinicPublicKeys, and requireEd25519Signatures",
			);
			socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
			socket.destroy();
			return;
		}
		const sigHeader = req.headers["x-dente-ed25519-signature"];
		const tsHeader = req.headers["x-dente-ed25519-timestamp"];
		const nonceHeader = req.headers["x-dente-ed25519-nonce"];
		const keyIdHeader = req.headers["x-dente-ed25519-key-id"];

		// B6 / S4-2 fail-closed: when a public key is configured for the clinic, the
		// Ed25519 handshake is MANDATORY. A check that cannot run (missing headers)
		// must reject the channel, never let it through on the bearer token alone.
		if (clinicPubPem) {
			if (typeof sigHeader !== "string") {
				this.logger.warn(
					{ clinicId },
					"Rejected edge upgrade: clinic key configured but Ed25519 handshake headers missing",
				);
				socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
				socket.destroy();
				return;
			}
			const verifyRes = verifyHandshakeProof({
				clinicId,
				keyId: typeof keyIdHeader === "string" ? keyIdHeader : "default",
				timestampMs: Number(tsHeader),
				nonce: typeof nonceHeader === "string" ? nonceHeader : "",
				signatureBase64Url: sigHeader,
				publicKeyPem: clinicPubPem,
				seenNonces: this.registry.seenNonces,
			});
			if (!verifyRes.ok) {
				this.logger.warn({ clinicId, reason: verifyRes.reason }, "Rejected edge upgrade Ed25519 handshake");
				socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
				socket.destroy();
				return;
			}
		} else if (this.config.requireEd25519Signatures) {
			socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
			socket.destroy();
			return;
		} else {
			// A40-13: never allow a shared bearer token without an individual Ed25519 key
			// to evict or hijack an active clinic WebSocket tunnel.
			const existingConn = this.registry.clinics.get(clinicId);
			const existingActive = Boolean(
				existingConn &&
					(existingConn.ws.readyState === existingConn.ws.OPEN ||
						existingConn.ws.readyState === existingConn.ws.CONNECTING),
			);
			if (existingActive) {
				this.logger.warn(
					{ clinicId },
					"Rejected edge upgrade: shared bearer token cannot supersede active clinic tunnel",
				);
				socket.write("HTTP/1.1 409 Conflict\r\n\r\n");
				socket.destroy();
				return;
			}
		}

		this.wss.handleUpgrade(req, socket, head, (ws) => {
			this.onEdgeConnection(ws, clinicId, clinicPubPem);
		});
	}

	private onEdgeConnection(ws: WebSocket, clinicId: string, clinicPubPem?: string): void {
		const conn: EdgeClinicConnection = {
			clinicId,
			ws,
			connectedAtMs: Date.now(),
			protocolVersion: 1,
			publicKey: clinicPubPem ? parseEd25519PublicKey(clinicPubPem) : undefined,
			authMode: clinicPubPem ? "ed25519" : "shared_bearer",
			remoteStaffAccessEnabled:
				getOwnRecordValue(this.config.remoteStaffAccessClinics, clinicId) === true,
			lastHeartbeatAtMs: Date.now(),
			missedPongs: 0,
		};
		if (!this.registry.registerClinic(conn)) {
			this.logger.warn(
				{ clinicId },
				"Rejected edge connection registration: Ed25519 key required to supersede active clinic tunnel",
			);
			ws.close(1008, "Active clinic tunnel requires Ed25519 to supersede");
			return;
		}

		ws.on("message", (data, isBinary) => {
			const buf = toRawBuffer(data);
			if (isBinary || isDcr1BinaryBuffer(buf)) {
				this.handleBinaryEdgeFrame(conn, buf);
				return;
			}
			this.handleTextEdgeMessage(conn, buf.toString("utf8"));
		});

		ws.on("close", () => {
			this.backpressuredStreamsByWs.delete(ws);
			this.registry.removeClinicIfMatches(clinicId, ws);
			for (const [streamId, pending] of this.registry.pendingStreams.entries()) {
				const belongsToClosingSocket =
					pending.clinicId === clinicId &&
					(pending.edgeWs === undefined || pending.edgeWs === ws);
				if (belongsToClosingSocket && !pending.completed) {
					this.registry.failPendingStream(streamId, new Error("Edge clinic WebSocket disconnected"));
				}
			}
		});

		ws.on("error", (err) => {
			this.logger.warn({ clinicId, err: serializeRelayError(err) }, "Edge WebSocket error");
		});
	}

	private handleTextEdgeMessage(conn: EdgeClinicConnection, rawText: string): void {
		let parsed: unknown;
		try {
			parsed = JSON.parse(rawText);
		} catch (err) {
			this.logger.warn({ clinicId: conn.clinicId, err: serializeRelayError(err) }, "Invalid JSON from edge");
			return;
		}

		const hello = edgeHelloSchema.safeParse(parsed);
		if (hello.success) {
			if (hello.data.clinicId !== conn.clinicId) {
				conn.ws.close(1008, "Clinic ID mismatch");
				return;
			}
			const configAllowsRemoteStaff =
				getOwnRecordValue(this.config.remoteStaffAccessClinics, conn.clinicId);
			const remoteStaffAccessEnabled =
				configAllowsRemoteStaff === true ||
				(configAllowsRemoteStaff === undefined &&
					hello.data.remoteStaffAccessEnabled === true &&
					Boolean(conn.publicKey));
			const updated: EdgeClinicConnection = {
				...conn,
				protocolVersion: hello.data.protocolVersion ?? 1,
				appVersion: hello.data.appVersion,
				remoteStaffAccessEnabled,
				lastHeartbeatAtMs: Date.now(),
				missedPongs: 0,
			};
			const pinnedClinicPubPem = getOwnRecordValue(this.config.clinicPublicKeys, conn.clinicId);
			if (hello.data.authProof && conn.publicKey && typeof pinnedClinicPubPem === "string") {
				const check = verifyHandshakeProof({
					...hello.data.authProof,
					publicKeyPem: pinnedClinicPubPem,
					seenNonces: this.registry.seenNonces,
				});
				if (!check.ok) {
					conn.ws.close(1008, check.reason);
					return;
				}
			}
			this.registry.clinics.set(conn.clinicId, updated);
			return;
		}

		const pingPong = pingPongSchema.safeParse(parsed);
		if (pingPong.success) {
			conn.lastHeartbeatAtMs = Date.now();
			conn.missedPongs = 0;
			if (pingPong.data.type === "PING") {
				conn.ws.send(JSON.stringify({ type: "PONG", timestamp: Date.now() }));
			}
			return;
		}

		const legacyRes = legacyResponseSchema.safeParse(parsed);
		if (legacyRes.success) {
			const pending = this.registry.pendingStreams.get(legacyRes.data.id);
			if (!pending || pending.completed) return;
			if (pending.clinicId !== conn.clinicId) {
				this.logger.warn(
					{ clinicId: conn.clinicId, streamId: legacyRes.data.id },
					"Rejected cross-tenant legacy HTTP_RESPONSE (streamId belongs to another clinic)",
				);
				return;
			}
			const hdrs = legacyRes.data.headers ?? { "content-type": "application/json" };
			pending.headerReceived = true;
			if (legacyRes.data.body) {
				const buf = legacyRes.data.isBase64
					? Buffer.from(legacyRes.data.body, "base64")
					: Buffer.from(legacyRes.data.body, "utf8");
				pending.onHead(legacyRes.data.statusCode, hdrs, true);
				pending.bodyStream.write(buf);
			} else {
				pending.onHead(legacyRes.data.statusCode, hdrs, false);
			}
			this.registry.completePendingStream(legacyRes.data.id);
		}
	}

	private handleBinaryEdgeFrame(conn: EdgeClinicConnection, rawBuf: Buffer): void {
		const decoded = decodeBinaryFrame(rawBuf);
		if (!decoded.ok) {
			this.logger.warn({ clinicId: conn.clinicId, reason: decoded.reason }, "Malformed DCR1 frame from edge");
			return;
		}
		const { frame } = decoded;
		const requireSig = Boolean(this.config.requireEd25519Signatures || conn.publicKey);
		const sigCheck = verifyDecodedBinaryFrame(frame, conn.publicKey, requireSig);
		if (!sigCheck.ok) {
			this.logger.warn(
				{ clinicId: conn.clinicId, streamId: frame.streamId, reason: sigCheck.reason },
				"Rejected binary frame with invalid Ed25519 signature",
			);
			this.registry.failPendingStream(frame.streamId, new Error(`SecurityError: ${sigCheck.reason}`));
			return;
		}

		const pending = this.registry.pendingStreams.get(frame.streamId);
		if (!pending || pending.completed) {
			return;
		}
		if (pending.clinicId !== conn.clinicId) {
			this.registry.failPendingStream(frame.streamId, new Error("Cross-tenant streamId spoofing blocked"));
			return;
		}
		if (frame.seq !== pending.expectedSeq) {
			this.registry.failPendingStream(
				frame.streamId,
				new Error(`Out-of-order frame seq=${frame.seq}, expected=${pending.expectedSeq}`),
			);
			return;
		}
		pending.expectedSeq++;

		if (frame.frameType === FrameType.RES_HEAD) {
			let headObj: unknown;
			try {
				headObj = JSON.parse(frame.payload.toString("utf8"));
			} catch (err) {
				this.registry.failPendingStream(frame.streamId, err instanceof Error ? err : new Error(String(err)));
				return;
			}
			const parsedHead = streamResponseHeadSchema.safeParse(headObj);
			if (!parsedHead.success) {
				this.registry.failPendingStream(frame.streamId, new Error("Invalid RES_HEAD schema"));
				return;
			}
			pending.headerReceived = true;
			pending.onHead(parsedHead.data.statusCode, parsedHead.data.headers, parsedHead.data.hasBody);
			return;
		}

		if (frame.frameType === FrameType.RES_CHUNK) {
			if (!pending.headerReceived) {
				this.registry.failPendingStream(frame.streamId, new Error("Received RES_CHUNK before RES_HEAD"));
				return;
			}
			if (frame.payload.byteLength > 0) {
				pending.bytesReceived += frame.payload.byteLength;
				pending.bodyHasher.update(frame.payload);
			}
			if (frame.payload.byteLength > 0 && !pending.bodyStream.destroyed) {
				const canContinue = pending.bodyStream.write(frame.payload);
				if (!canContinue) {
					let pausedStreams = this.backpressuredStreamsByWs.get(conn.ws);
					if (!pausedStreams) {
						pausedStreams = new Set<string>();
						this.backpressuredStreamsByWs.set(conn.ws, pausedStreams);
					}
					if (!pausedStreams.has(frame.streamId)) {
						if (pausedStreams.size === 0) {
							conn.ws.pause();
						}
						pausedStreams.add(frame.streamId);
						const streamSet = pausedStreams;
						let resumed = false;
						const resumeWs = (): void => {
							if (resumed) return;
							resumed = true;
							pending.bodyStream.off("drain", resumeWs);
							pending.bodyStream.off("close", resumeWs);
							pending.bodyStream.off("finish", resumeWs);
							pending.bodyStream.off("error", resumeWs);
							streamSet.delete(frame.streamId);
							if (streamSet.size === 0 && conn.ws.readyState === conn.ws.OPEN) {
								conn.ws.resume();
							}
						};
						pending.bodyStream.once("drain", resumeWs);
						pending.bodyStream.once("close", resumeWs);
						pending.bodyStream.once("finish", resumeWs);
						pending.bodyStream.once("error", resumeWs);
					}
				}
			}
			return;
		}

		if (frame.frameType === FrameType.RES_END) {
			let endObj: unknown;
			try {
				endObj = JSON.parse(frame.payload.toString("utf8"));
			} catch (err) {
				this.registry.failPendingStream(frame.streamId, err instanceof Error ? err : new Error(String(err)));
				return;
			}
			const parsedEnd = streamEndMetadataSchema.safeParse(endObj);
			if (!parsedEnd.success) {
				this.registry.failPendingStream(frame.streamId, new Error("Invalid RES_END schema"));
				return;
			}
			const actualSha256 = pending.bodyHasher.digest("hex");
			const expectedSha256 = parsedEnd.data.sha256.toLowerCase();
			const actualBuf = Buffer.from(actualSha256, "utf8");
			const expectedBuf = Buffer.from(expectedSha256, "utf8");
			const shaMatches =
				actualBuf.byteLength === expectedBuf.byteLength &&
				timingSafeEqual(actualBuf, expectedBuf);
			if (parsedEnd.data.totalBytes !== pending.bytesReceived || !shaMatches) {
				this.logger.warn(
					{
						clinicId: conn.clinicId,
						streamId: frame.streamId,
						expectedBytes: parsedEnd.data.totalBytes,
						actualBytes: pending.bytesReceived,
					},
					"Rejected RES_END integrity mismatch (bytes or SHA-256)",
				);
				this.registry.failPendingStream(
					frame.streamId,
					new Error("Stream integrity verification failed on RES_END"),
				);
				return;
			}
			this.registry.completePendingStream(frame.streamId);
			return;
		}

		if (frame.frameType === FrameType.STREAM_ABORT) {
			let abortObj: unknown;
			try {
				abortObj = JSON.parse(frame.payload.toString("utf8"));
			} catch {
				this.registry.failPendingStream(frame.streamId, new Error("Stream aborted by edge clinic"));
				return;
			}
			const parsedAbort = streamAbortMetadataSchema.safeParse(abortObj);
			const msg = parsedAbort.success ? parsedAbort.data.message : "Stream aborted by edge clinic";
			this.registry.failPendingStream(frame.streamId, new Error(msg));
		}
	}

	private async handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
		const rawUrl = req.url || "/";
		const pathOnly = rawUrl.split("?")[0] ?? "/";
		if (req.method === "GET" && pathOnly === "/health") {
			let parsedHealthUrl: URL;
			try {
				parsedHealthUrl = new URL(rawUrl, "http://relay.local");
			} catch {
				sendJson(res, 400, { ok: false, error: "INVALID_HEALTH_QUERY" });
				return;
			}
			const baseHealth: Record<string, unknown> = {
				ok: true,
				service: "dente-cloud-relay",
				activeClinics: this.registry.clinics.size,
				pendingStreams: this.registry.pendingStreams.size,
				chunkSizeBytes: RELAY_CHUNK_SIZE_BYTES,
			};
			if (parsedHealthUrl.searchParams.has("clinicId")) {
				const values = parsedHealthUrl.searchParams.getAll("clinicId");
				const requestedClinicId = values.length === 1 ? (values[0] ?? "").trim() : "";
				if (
					values.length !== 1 ||
					!isSafeClinicId(requestedClinicId)
				) {
					sendJson(res, 400, {
						ok: false,
						error: "INVALID_CLINIC_ID",
						message: "Некорректный идентификатор клиники.",
					});
					return;
				}
				if (this.isControlPlaneRateLimited(req)) {
					sendJson(res, 429, { ok: false, error: "RATE_LIMIT_EXCEEDED" }, { "retry-after": "60" });
					return;
				}
				const clinicConn = this.registry.clinics.get(requestedClinicId);
				const clinicConnected = Boolean(
					clinicConn && clinicConn.ws.readyState === clinicConn.ws.OPEN,
				);
				baseHealth.clinicId = requestedClinicId;
				baseHealth.clinicConnected = clinicConnected;
			}
			sendJson(res, 200, baseHealth);
			return;
		}

		if (rawUrl.startsWith("/api/control-plane/")) {
			await this.handleControlPlaneHttpRequest(req, res, rawUrl);
			return;
		}

		if (pathOnly === "/api/marketing/event") {
			await this.handleMarketingEventHttpRequest(req, res);
			return;
		}
		if (req.method === "POST" && pathOnly === "/api/offsite-vault/ingest") {
			await this.handleOffsiteVaultIngest(req, res);
			return;
		}
		if (this.aiGateway.canHandle((req.method || "GET").toUpperCase(), pathOnly)) {
			await this.aiGateway.handleHttpRequest(req, res, pathOnly);
			return;
		}

		const forwardTarget = parseForwardTarget(rawUrl);
		if (!forwardTarget) {
			sendJson(res, 404, { error: "NotFound", message: "Unknown cloud relay path" });
			return;
		}

		const clinicConn = this.registry.clinics.get(forwardTarget.clinicId);
		const authHeader = req.headers.authorization;
		const hasStaffBearerAuth =
			typeof authHeader === "string" &&
			authHeader.startsWith("Bearer ") &&
			authHeader.slice(7).trim().length > 0;
		const twoFaCode = req.headers["x-dente-2fa-code"];
		const twoFaToken = req.headers["x-dente-2fa-token"];
		const hasTwoFactorHeader =
			(typeof twoFaCode === "string" && twoFaCode.trim().length > 0) ||
			(typeof twoFaToken === "string" && twoFaToken.trim().length > 0);
		const accessDecision = evaluateRelayRouteAccess({
			targetUrl: forwardTarget.targetUrl,
			remoteStaffAccessEnabled:
				clinicConn?.remoteStaffAccessEnabled ??
				getOwnRecordValue(this.config.remoteStaffAccessClinics, forwardTarget.clinicId) === true,
			hasEd25519Identity: Boolean(clinicConn?.publicKey),
			hasStaffBearerAuth,
			hasTwoFactorHeader,
		});
		if (!accessDecision.allowed) {
			sendJson(res, accessDecision.statusCode, {
				error: accessDecision.error,
				message: accessDecision.message,
			});
			return;
		}

		if (!clinicConn || clinicConn.ws.readyState !== clinicConn.ws.OPEN) {
			sendJson(res, 503, {
				error: "ClinicOffline",
				message: `Clinic ${forwardTarget.clinicId} edge tunnel is offline.`,
			});
			return;
		}

		const streamId = randomUUID();
		const timeoutMs = this.config.requestTimeoutMs ?? 60_000;
		const method = (req.method || "GET").toUpperCase();
		const sanitizedHeaders = sanitizeRelayHeaders(req.headers);

		let headResolved = false;
		let pendingEntry: ReturnType<RelayRegistry["createPendingStream"]> | null = null;
		const headPromise = new Promise<{
			readonly statusCode: number;
			readonly headers: Record<string, string>;
			readonly hasBody: boolean;
		}>((resolve, reject) => {
			const pending = this.registry.createPendingStream({
				streamId,
				clinicId: forwardTarget.clinicId,
				edgeWs: clinicConn.ws,
				timeoutMs,
				onHead: (statusCode, headers, hasBody) => {
					if (headResolved) return;
					headResolved = true;
					resolve({ statusCode, headers, hasBody });
				},
				onError: (err) => {
					if (!headResolved) {
						headResolved = true;
						reject(err);
					}
				},
			});
			pendingEntry = pending;

			res.on("close", () => {
				if (!pending.completed && !res.writableFinished) {
					this.registry.failPendingStream(streamId, new Error("Downstream HTTP client closed connection"));
				}
			});
		});

		const hasRequestBody = method !== "GET" && method !== "HEAD";
		const activePending = pendingEntry ?? this.registry.pendingStreams.get(streamId) ?? null;
		const signal = activePending?.controller.signal;

		const sendRequestPromise = streamPayloadsAsBinaryFrames({
			ws: clinicConn.ws,
			streamId,
			headFrameType: FrameType.REQ_HEAD,
			chunkFrameType: FrameType.REQ_CHUNK,
			endFrameType: FrameType.REQ_END,
			headPayload: {
				id: streamId,
				clinicId: forwardTarget.clinicId,
				method,
				url: forwardTarget.targetUrl,
				headers: sanitizedHeaders,
				hasBody: hasRequestBody,
				ts: Date.now(),
			},
			bodyChunks: hasRequestBody ? req : null,
			privateKey: this.relayPrivateKey,
			signal,
		}).catch((sendErr) => {
			const err = sendErr instanceof Error ? sendErr : new Error(String(sendErr));
			this.registry.failPendingStream(streamId, err);
			const abortFrame = encodeBinaryFrame({
				frameType: FrameType.STREAM_ABORT,
				streamId,
				seq: 0,
				payload: Buffer.from(JSON.stringify({ code: "RELAY_SEND_ERROR", message: err.message }), "utf8"),
				privateKey: this.relayPrivateKey,
			});
			if (clinicConn.ws.readyState === clinicConn.ws.OPEN) {
				clinicConn.ws.send(abortFrame);
			}
		});

		try {
			const [head] = await Promise.all([headPromise, sendRequestPromise]);
			if (activePending?.failedError) {
				throw activePending.failedError;
			}
			const responseHeaders = sanitizeRelayHeaders(head.headers);
			res.writeHead(head.statusCode, responseHeaders);

			if (!head.hasBody) {
				res.end();
				this.registry.completePendingStream(streamId);
				return;
			}
			if (activePending) {
				await pipeline(activePending.bodyStream, res);
			} else if (!res.writableEnded) {
				res.end();
			}
		} catch (err) {
			this.logger.warn(
				{ streamId, clinicId: forwardTarget.clinicId, err: serializeRelayError(err) },
				"Cloud relay request failed",
			);
			const msg = err instanceof Error ? err.message : String(err);
			const status = msg.includes("SecurityError") ? 401 : 502;
			if (!res.headersSent) {
				sendJson(res, status, { error: "RelayStreamFailed", message: msg });
			} else if (!res.destroyed) {
				res.destroy();
			}
		}
	}

	private verifyOffsiteVaultClinicSignature(params: {
		readonly req: IncomingMessage;
		readonly clinicId: string;
		readonly artifactKind: string;
		readonly expectedSha256: string;
		readonly idempotencyKey: string;
	}): { readonly ok: true } | { readonly ok: false; readonly message: string } {
		const sigB64 = this.readOptionalHeaderString(params.req, "x-dente-node-signature");
		const tsRaw = this.readOptionalHeaderString(params.req, "x-dente-node-timestamp");
		const nonce = this.readOptionalHeaderString(params.req, "x-dente-node-nonce");
		if (!sigB64 || !tsRaw) {
			return { ok: false, message: "Отсутствует подпись Ed25519 клиники." };
		}
		if (!nonce || nonce.length < 8 || nonce.length > 128) {
			return { ok: false, message: "Требуется заголовок x-dente-node-nonce (8–128 символов)." };
		}
		const tsMs = Number(tsRaw);
		if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > 5 * 60 * 1000) {
			return { ok: false, message: "Временная метка запроса оффсайт-хранилища устарела." };
		}
		const publicKeyPem = getOwnRecordValue(this.config.clinicPublicKeys, params.clinicId);
		if (!publicKeyPem) {
			return { ok: false, message: "Публичный ключ клиники не зарегистрирован для оффсайт-хранилища." };
		}
		const nonceKey = `DENTE_OFFSITE_VAULT_INGEST:${params.clinicId}:${nonce}`;
		if (this.releaseNonceCache.has(nonceKey)) {
			return { ok: false, message: "Повторное использование nonce отклонено." };
		}
		const canonical = Buffer.from(
			`DENTE_OFFSITE_VAULT_INGEST:${params.clinicId}:${params.artifactKind}:${params.expectedSha256}:${params.idempotencyKey}:${tsRaw}:${nonce}`,
			"utf8",
		);
		const verified = verifyBytesEd25519(
			canonical,
			Buffer.from(sigB64, "base64url"),
			publicKeyPem,
			(err) => {
				this.logger.warn(
					{ clinicId: params.clinicId, err: serializeRelayError(err) },
					"Offsite vault Ed25519 signature verification error",
				);
			},
		);
		if (!verified) {
			return { ok: false, message: "Подпись Ed25519 оффсайт-загрузки не прошла проверку." };
		}
		this.releaseNonceCache.set(nonceKey, true);
		return { ok: true };
	}

	private async handleOffsiteVaultIngest(
		req: IncomingMessage,
		res: ServerResponse,
	): Promise<void> {
		const storageDir = this.config.offsiteVault?.storageDir?.trim();
		const sharedRelayToken = this.config.authToken?.trim() || "";
		const rawVaultToken = this.config.offsiteVault?.authToken?.trim() || "";
		// A40-12: NEVER fall back to shared CLOUD_RELAY_TOKEN; reject reusing it as offsite token too.
		const dedicatedVaultToken =
			rawVaultToken.length >= 16 &&
			(!sharedRelayToken || !verifyBearerTokenTimingSafe(rawVaultToken, sharedRelayToken))
				? rawVaultToken
				: "";
		const hasDedicatedToken = dedicatedVaultToken.length >= 16;
		const hasPinnedClinicKeys = Boolean(
			this.config.clinicPublicKeys && Object.keys(this.config.clinicPublicKeys).length > 0,
		);
		if (!storageDir || (!hasDedicatedToken && !hasPinnedClinicKeys)) {
			sendJson(res, 503, {
				ok: false,
				error: "OFFSITE_VAULT_NOT_CONFIGURED",
				message: "Оффсайт-хранилище на этом узле релея не настроено (fail closed).",
			});
			return;
		}

		const clinicId = this.readOptionalHeaderString(req, "x-dente-clinic-id") ?? "";
		const artifactKind = this.readOptionalHeaderString(req, "x-dente-artifact-kind") ?? "";
		const expectedSha256 = (this.readOptionalHeaderString(req, "x-dente-payload-sha256") ?? "").toLowerCase();
		const idempotencyKey = this.readOptionalHeaderString(req, "idempotency-key") ?? "";
		const rawNodeId = this.readOptionalHeaderString(req, "x-dente-node-id") ?? "master";
		const nodeId = rawNodeId.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "master";

		const authHeader = req.headers.authorization;
		const presentedBearer =
			typeof authHeader === "string" && authHeader.startsWith("Bearer ")
				? authHeader.slice(7).trim()
				: undefined;
		const hasNodeSigHeader = Boolean(this.readOptionalHeaderString(req, "x-dente-node-signature"));

		if (hasNodeSigHeader) {
			if (!isSafeClinicId(clinicId)) {
				sendJson(res, 400, { ok: false, error: "INVALID_CLINIC_ID" });
				return;
			}
			if (artifactKind !== "snapshot" && artifactKind !== "delta") {
				sendJson(res, 400, { ok: false, error: "INVALID_ARTIFACT_KIND" });
				return;
			}
			if (!SHA256_HEX_RE.test(expectedSha256)) {
				sendJson(res, 400, { ok: false, error: "INVALID_PAYLOAD_SHA256" });
				return;
			}
			if (!idempotencyKey || idempotencyKey.length > 128) {
				sendJson(res, 400, { ok: false, error: "IDEMPOTENCY_KEY_REQUIRED" });
				return;
			}
			const sigRes = this.verifyOffsiteVaultClinicSignature({
				req,
				clinicId,
				artifactKind,
				expectedSha256,
				idempotencyKey,
			});
			if (!sigRes.ok) {
				sendJson(res, 401, {
					ok: false,
					error: "OFFSITE_VAULT_UNAUTHORIZED",
					message: sigRes.message,
				});
				return;
			}
		} else {
			if (!hasDedicatedToken || !verifyBearerTokenTimingSafe(presentedBearer, dedicatedVaultToken)) {
				sendJson(res, 401, {
					ok: false,
					error: "OFFSITE_VAULT_UNAUTHORIZED",
					message: "Требуется отдельный токен оффсайт-хранилища или подпись Ed25519 клиники.",
				});
				return;
			}
			if (!isSafeClinicId(clinicId)) {
				sendJson(res, 400, { ok: false, error: "INVALID_CLINIC_ID" });
				return;
			}
			if (artifactKind !== "snapshot" && artifactKind !== "delta") {
				sendJson(res, 400, { ok: false, error: "INVALID_ARTIFACT_KIND" });
				return;
			}
			if (!SHA256_HEX_RE.test(expectedSha256)) {
				sendJson(res, 400, { ok: false, error: "INVALID_PAYLOAD_SHA256" });
				return;
			}
			if (!idempotencyKey || idempotencyKey.length > 128) {
				sendJson(res, 400, { ok: false, error: "IDEMPOTENCY_KEY_REQUIRED" });
				return;
			}
		}

		const maxBytes = Math.max(
			64 * 1024,
			this.config.offsiteVault?.maxUploadBytes ?? DEFAULT_OFFSITE_MAX_UPLOAD_BYTES,
		);
		const safeIdemp = idempotencyKey.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64);
		const ext = artifactKind === "delta" ? "dentedl1.enc" : "dentalbackup.enc";
		const relativeKey = `${clinicId}/${artifactKind}/${nodeId}_${safeIdemp}_${expectedSha256.slice(0, 12)}.${ext}`;
		const safePaths = await ensureDirectoryHierarchyNoSymlinks(storageDir, relativeKey);
		if (!safePaths) {
			sendJson(res, 400, { ok: false, error: "INVALID_OBJECT_PATH" });
			return;
		}
		const { finalPath, realParent } = safePaths;
		const partPath = path.join(realParent, `${path.basename(finalPath)}.${randomUUID()}.part`);
		const partHandle = await fsp.open(partPath, "wx", 0o600);
		const outStream = partHandle.createWriteStream({ autoClose: true });
		const hasher = createHash("sha256");
		let headerProbe = Buffer.alloc(0);
		let magicVerified = false;
		let totalBytes = 0;

		const cleanupPart = async (): Promise<void> => {
			outStream.destroy();
			try {
				await fsp.unlink(partPath);
			} catch (err: unknown) {
				if (typeof err === "object" && err !== null && Reflect.get(err, "code") !== "ENOENT") {
					this.logger.warn(
						{ err: serializeRelayError(err), partPath },
						"Failed to remove rejected offsite vault partial file",
					);
				}
			}
		};

		try {
			for await (const rawChunk of req) {
				const buf = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
				totalBytes += buf.byteLength;
				if (totalBytes > maxBytes) {
					await cleanupPart();
					sendJson(res, 413, { ok: false, error: "OFFSITE_PAYLOAD_TOO_LARGE" });
					return;
				}
				if (!magicVerified) {
					headerProbe = Buffer.concat([headerProbe, buf.subarray(0, OFFSITE_MAX_MAGIC_LEN - headerProbe.byteLength)]);
					if (headerProbe.byteLength >= 8) {
						if (hasAllowedEncryptedOffsiteMagic(headerProbe)) {
							magicVerified = true;
						} else if (headerProbe.byteLength >= OFFSITE_MAX_MAGIC_LEN) {
							await cleanupPart();
							sendJson(res, 400, {
								ok: false,
								error: "PLAINTEXT_PAYLOAD_REJECTED",
								message: "Релей принимает только зашифрованные контейнеры DENTETB2/DENTEDL1/DENTE_ZK_BACKUP_V1.",
							});
							return;
						}
					}
				}
				hasher.update(buf);
				if (!outStream.write(buf)) {
					await new Promise<void>((resolve, reject) => {
						outStream.once("drain", resolve);
						outStream.once("error", reject);
					});
				}
			}

			if (!magicVerified && !hasAllowedEncryptedOffsiteMagic(headerProbe)) {
				await cleanupPart();
				sendJson(res, 400, {
					ok: false,
					error: "PLAINTEXT_PAYLOAD_REJECTED",
					message: "Релей отклонил нешифрованный или повреждённый оффсайт-пакет.",
				});
				return;
			}

			await new Promise<void>((resolve, reject) => {
				outStream.once("error", reject);
				outStream.end(() => resolve());
			});

			const actualSha256 = hasher.digest("hex");
			if (actualSha256 !== expectedSha256) {
				await cleanupPart();
				sendJson(res, 400, {
					ok: false,
					error: "PAYLOAD_SHA256_MISMATCH",
					message: "Контрольная сумма SHA-256 зашифрованного пакета не совпала.",
				});
				return;
			}

			const partStat = await fsp.lstat(partPath);
			if (partStat.isSymbolicLink() || !partStat.isFile()) {
				await cleanupPart();
				sendJson(res, 400, { ok: false, error: "INVALID_OBJECT_PATH" });
				return;
			}
			try {
				const existingTargetStat = await fsp.lstat(finalPath);
				if (existingTargetStat.isSymbolicLink() || !existingTargetStat.isFile()) {
					await cleanupPart();
					sendJson(res, 400, { ok: false, error: "INVALID_OBJECT_PATH" });
					return;
				}
			} catch (err: unknown) {
				if (typeof err !== "object" || err === null || Reflect.get(err, "code") !== "ENOENT") {
					throw err;
				}
			}

			await fsp.rename(partPath, finalPath);
			sendJson(res, 200, {
				ok: true,
				key: relativeKey,
				sha256: actualSha256,
				sizeBytes: totalBytes,
				receivedAt: new Date().toISOString(),
			});
		} catch (err: unknown) {
			await cleanupPart();
			this.logger.warn(
				{ err: serializeRelayError(err), clinicId, artifactKind },
				"Failed to ingest encrypted offsite backup artifact",
			);
			sendJson(res, 500, { ok: false, error: "OFFSITE_INGEST_FAILED" });
		}
	}

	private isControlPlaneAdminAuthorized(req: IncomingMessage): boolean {
		const expected =
			this.config.controlPlaneAdminSecret ??
			process.env.DENTE_CONTROL_PLANE_ADMIN_SECRET;
		if (!expected || expected.length < 16) {
			return false;
		}
		const provided = req.headers["x-control-plane-admin-secret"];
		if (typeof provided !== "string" || provided.length === 0) {
			return false;
		}
		return verifyBearerTokenTimingSafe(provided, expected);
	}

	private async readLimitedBodyText(req: IncomingMessage, maxBytes = 64 * 1024): Promise<string> {
		const chunks: Buffer[] = [];
		let total = 0;
		for await (const chunk of req) {
			const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
			total += buf.byteLength;
			if (total > maxBytes) {
				throw new ControlPlaneBillingError(413, "PAYLOAD_TOO_LARGE", "Слишком большой запрос.");
			}
			chunks.push(buf);
		}
		return Buffer.concat(chunks).toString("utf8").trim();
	}

	private async readLimitedJsonBody(req: IncomingMessage, maxBytes = 64 * 1024): Promise<unknown> {
		const raw = await this.readLimitedBodyText(req, maxBytes);
		if (!raw) return {};
		return JSON.parse(raw);
	}

	private readOptionalHeaderString(req: IncomingMessage, headerName: string): string | undefined {
		const raw = req.headers[headerName];
		if (typeof raw === "string") {
			const trimmed = raw.trim();
			return trimmed.length > 0 ? trimmed : undefined;
		}
		return undefined;
	}

	private isControlPlaneRateLimited(
		req: IncomingMessage,
		maxPerMinute = this.controlPlaneRateLimitPerMinute,
	): boolean {
		const ip = resolveClientIpWithTrustedProxies(req, this.trustedProxyCidrs);
		const count = (this.controlPlaneIpRateLimits.get(ip) ?? 0) + 1;
		this.controlPlaneIpRateLimits.set(ip, count);
		return count > maxPerMinute;
	}

	private isMarketingEventRateLimited(
		req: IncomingMessage,
		maxPerMinute = this.marketingEventRateLimitPerMinute,
	): boolean {
		const ip = resolveClientIpWithTrustedProxies(req, this.trustedProxyCidrs);
		const count = (this.marketingEventIpRateLimits.get(ip) ?? 0) + 1;
		this.marketingEventIpRateLimits.set(ip, count);
		return count > maxPerMinute;
	}

	private async handleMarketingEventHttpRequest(
		req: IncomingMessage,
		res: ServerResponse,
	): Promise<void> {
		if (req.method !== "POST") {
			sendJson(res, 405, { ok: false, error: "METHOD_NOT_ALLOWED" }, { allow: "POST" });
			return;
		}
		if (this.isMarketingEventRateLimited(req)) {
			this.marketingCounters.rateLimited += 1;
			sendJson(res, 429, { ok: false, error: "RATE_LIMIT_EXCEEDED" }, { "retry-after": "60" });
			return;
		}
		try {
			const rawBody = await this.readLimitedJsonBody(req, MARKETING_EVENT_MAX_BODY_BYTES);
			const phiViolation = detectZeroPhiMarketingViolation(rawBody);
			if (phiViolation) {
				this.marketingCounters.rejectedPhi += 1;
				this.logger.warn({ reason: phiViolation }, "Rejected marketing event containing PII/PHI");
				sendJson(res, 400, {
					ok: false,
					error: "ZERO_PHI_VIOLATION",
					message: "Маркетинговое событие не должно содержать персональные данные.",
				});
				return;
			}
			const parsed = MarketingEventInputSchema.safeParse(rawBody);
			if (!parsed.success) {
				this.marketingCounters.rejectedValidation += 1;
				sendJson(res, 400, {
					ok: false,
					error: "VALIDATION_ERROR",
					issues: parsed.error.issues,
				});
				return;
			}
			const dedupKey = `${parsed.data.sessionKey}:${parsed.data.eventName}`;
			if (this.marketingEventDedup.has(dedupKey)) {
				this.marketingCounters.deduplicated += 1;
				sendJson(res, 202, {
					ok: true,
					accepted: true,
					deduplicated: true,
					persisted: false,
				});
				return;
			}
			this.marketingEventDedup.set(dedupKey, true);
			this.marketingCounters.accepted += 1;
			this.logger.info(
				{
					kind: "marketing_funnel_event",
					eventName: parsed.data.eventName,
					variant: parsed.data.variant,
					path: parsed.data.landingPath,
					landingPath: parsed.data.landingPath,
					utmSource: parsed.data.utmSource,
					utmMedium: parsed.data.utmMedium,
					utmCampaign: parsed.data.utmCampaign,
					utmContent: parsed.data.utmContent,
					utmTerm: parsed.data.utmTerm,
					deviceClass: parsed.data.deviceClass,
					calcType: parsed.data.calcType,
					chairsBucket: parsed.data.chairsBucket,
					demoRole: parsed.data.demoRole,
					leadType: parsed.data.leadType,
					planCode: parsed.data.planCode,
				},
				"Zero-PHI marketing event accepted",
			);
			sendJson(res, 202, {
				ok: true,
				accepted: true,
				deduplicated: false,
				persisted: false,
			});
		} catch (err) {
			if (err instanceof ControlPlaneBillingError) {
				sendJson(res, err.statusCode, {
					ok: false,
					error: err.code,
					message: err.message,
				});
				return;
			}
			if (err instanceof SyntaxError) {
				this.marketingCounters.rejectedValidation += 1;
				sendJson(res, 400, { ok: false, error: "INVALID_JSON" });
				return;
			}
			this.logger.error({ err: serializeRelayError(err) }, "Marketing event HTTP failure");
			sendJson(res, 500, { ok: false, error: "INTERNAL_MARKETING_EVENT_ERROR" });
		}
	}

	private verifyNodeSlugReservationSignature(
		req: IncomingMessage,
		rawBody: string,
		tenantId: string,
	):
		| { readonly ok: true }
		| {
				readonly ok: false;
				readonly statusCode: 401 | 403;
				readonly code: "FORBIDDEN" | "NONCE_REQUIRED" | "NONCE_REPLAYED" | "INVALID_NODE_SIGNATURE";
				readonly message: string;
		  } {
		const sigB64 = this.readOptionalHeaderString(req, "x-dente-node-signature");
		const tsRaw = this.readOptionalHeaderString(req, "x-dente-node-timestamp");
		const nonce = this.readOptionalHeaderString(req, "x-dente-node-nonce");
		if (!sigB64 || !tsRaw) {
			return {
				ok: false,
				statusCode: 403,
				code: "FORBIDDEN",
				message: "Требуется подпись Ed25519 ноды клиники или авторизация control plane.",
			};
		}
		if (!nonce || nonce.length < 8 || nonce.length > 128) {
			return {
				ok: false,
				statusCode: 401,
				code: "NONCE_REQUIRED",
				message: "Требуется заголовок x-dente-node-nonce (8–128 символов).",
			};
		}
		const tsMs = Number(tsRaw);
		if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > 5 * 60 * 1000) {
			return {
				ok: false,
				statusCode: 401,
				code: "INVALID_NODE_SIGNATURE",
				message: "Временная метка запроса узла устарела.",
			};
		}
		// Fail-closed: only a tenant key pinned in config may authorize the
		// signature. A client-supplied body key would let any caller mint its
		// own trust anchor (S5-P1).
		const publicKeyPem = getOwnRecordValue(this.config.clinicPublicKeys, tenantId);
		if (!publicKeyPem) {
			return {
				ok: false,
				statusCode: 403,
				code: "INVALID_NODE_SIGNATURE",
				message: "Публичный ключ узла клиники не зарегистрирован.",
			};
		}
		const nonceKey = `DENTE_CP_RESERVE_SLUG:${tenantId}:${nonce}`;
		if (this.releaseNonceCache.has(nonceKey)) {
			return {
				ok: false,
				statusCode: 401,
				code: "NONCE_REPLAYED",
				message: "Повторное использование nonce отклонено.",
			};
		}
		const canonical = Buffer.from(`DENTE_CP_RESERVE_SLUG:${tsRaw}:${nonce}:${rawBody}`, "utf8");
		const ok = verifyBytesEd25519(
			canonical,
			Buffer.from(sigB64, "base64url"),
			publicKeyPem,
			(err) => {
				this.logger.warn(
					{ tenantId, err: serializeRelayError(err) },
					"Node Ed25519 slug reservation signature verification error",
				);
			},
		);
		if (!ok) {
			return {
				ok: false,
				statusCode: 403,
				code: "INVALID_NODE_SIGNATURE",
				message: "Подпись Ed25519 узла клиники не прошла проверку.",
			};
		}
		this.releaseNonceCache.set(nonceKey, true);
		return { ok: true };
	}

	private async handleControlPlaneHttpRequest(
		req: IncomingMessage,
		res: ServerResponse,
		rawUrl: string,
	): Promise<void> {
		if (!this.saasBilling) {
			sendJson(res, 404, {
				ok: false,
				error: "CONTROL_PLANE_DISABLED_ON_GATEWAY",
				message: "Control Plane API отключён на этом узле шлюза.",
			});
			return;
		}
		const pathOnly = rawUrl.split("?")[0] ?? "/";
		const readAccessToken = this.readOptionalHeaderString(req, "x-control-plane-access-token");
		const idempotencyKey = this.readOptionalHeaderString(req, "idempotency-key");

		try {
			if (this.releaseManager && isControlPlaneReleasePath(pathOnly)) {
				const handled = await handleControlPlaneReleaseRoute({
					req,
					res,
					rawUrl,
					pathOnly,
					releaseManager: this.releaseManager,
					expectedAdminSecret:
						this.config.controlPlaneAdminSecret ??
						process.env.DENTE_CONTROL_PLANE_ADMIN_SECRET,
					clinicPublicKeys: this.config.clinicPublicKeys,
					seenNonces: this.releaseNonceCache,
					logger: this.logger,
					isRateLimited: (incoming) => this.isControlPlaneRateLimited(incoming),
					readLimitedBodyText: (incoming, maxBytes) =>
						this.readLimitedBodyText(incoming, maxBytes),
					sendJson,
				});
				if (handled) return;
			}

			if (req.method === "GET" && pathOnly === "/api/control-plane/plans") {
				if (this.isControlPlaneRateLimited(req, Math.max(this.controlPlaneRateLimitPerMinute, 120))) {
					sendJson(res, 429, { ok: false, error: "RATE_LIMIT_EXCEEDED" }, { "retry-after": "60" });
					return;
				}
				sendJson(
					res,
					200,
					{ ok: true, data: buildControlPlanePlansCatalog() },
					{ "cache-control": "public, max-age=300" },
				);
				return;
			}

			if (req.method === "POST" && pathOnly === "/api/control-plane/tenants/reserve-slug") {
				if (this.isControlPlaneRateLimited(req)) {
					sendJson(res, 429, { ok: false, error: "RATE_LIMIT_EXCEEDED" });
					return;
				}
				const rawText = await this.readLimitedBodyText(req);
				const body: unknown = rawText ? JSON.parse(rawText) : {};
				const parsed = ReserveTenantSlugInputSchema.safeParse(body);
				if (!parsed.success) {
					sendJson(res, 400, { ok: false, error: "VALIDATION_ERROR", issues: parsed.error.issues });
					return;
				}
				if (!this.isControlPlaneAdminAuthorized(req)) {
					const sigCheck = this.verifyNodeSlugReservationSignature(
						req,
						rawText,
						parsed.data.tenantId,
					);
					if (!sigCheck.ok) {
						sendJson(res, sigCheck.statusCode, {
							ok: false,
							error: sigCheck.code,
							message: sigCheck.message,
						});
						return;
					}
				}
				const reserved = await this.saasBilling.reserveTenantSlug(parsed.data);
				sendJson(res, 201, { ok: true, data: reserved });
				return;
			}

			if (req.method === "POST" && pathOnly === "/api/control-plane/partner/register") {
				if (this.isControlPlaneRateLimited(req)) {
					sendJson(res, 429, { ok: false, error: "RATE_LIMIT_EXCEEDED" });
					return;
				}
				const body = await this.readLimitedJsonBody(req);
				const parsed = PartnerRegisterInputSchema.safeParse(body);
				if (!parsed.success) {
					sendJson(res, 400, { ok: false, error: "VALIDATION_ERROR", issues: parsed.error.issues });
					return;
				}
				const partner = await this.saasBilling.registerPartner(parsed.data);
				sendJson(res, 201, { ok: true, data: partner });
				return;
			}

			if (req.method === "POST" && pathOnly === "/api/control-plane/checkout") {
				if (this.isControlPlaneRateLimited(req)) {
					sendJson(res, 429, { ok: false, error: "RATE_LIMIT_EXCEEDED" });
					return;
				}
				const body = await this.readLimitedJsonBody(req);
				const parsed = SaasCheckoutInputSchema.safeParse(body);
				if (!parsed.success) {
					sendJson(res, 400, { ok: false, error: "VALIDATION_ERROR", issues: parsed.error.issues });
					return;
				}
				const clientIp = resolveClientIpWithTrustedProxies(req, this.trustedProxyCidrs);
				const resolvedJurisdiction = parsed.data.countryCode
					? resolveLegalBasisForCountry(parsed.data.countryCode)
					: undefined;
				const result = await this.saasBilling.createCheckoutOrder(parsed.data, {
					clientIp,
					idempotencyKey,
					...(resolvedJurisdiction
						? {
								countryCode: resolvedJurisdiction.countryCode,
								legalBasis: resolvedJurisdiction.legalBasis,
							}
						: {}),
				});
				sendJson(res, 201, { ok: true, data: result });
				return;
			}

			const tradeInReviewMatch = /^\/api\/control-plane\/checkout\/([^/]+)\/trade-in\/review$/.exec(pathOnly);
			if (req.method === "POST" && tradeInReviewMatch?.[1]) {
				if (!this.isControlPlaneAdminAuthorized(req)) {
					sendJson(res, 403, { ok: false, error: "FORBIDDEN", message: "Требуется авторизация control plane." });
					return;
				}
				const body = await this.readLimitedJsonBody(req);
				const parsed = TradeInReviewInputSchema.safeParse(body);
				if (!parsed.success) {
					sendJson(res, 400, { ok: false, error: "VALIDATION_ERROR", issues: parsed.error.issues });
					return;
				}
				const reviewed = await this.saasBilling.reviewTradeInCredit(
					tradeInReviewMatch[1],
					parsed.data.decision,
				);
				sendJson(res, 200, { ok: true, data: reviewed });
				return;
			}

			const confirmMatch = /^\/api\/control-plane\/checkout\/([^/]+)\/confirm$/.exec(pathOnly);
			if (req.method === "POST" && confirmMatch?.[1]) {
				if (!this.isControlPlaneAdminAuthorized(req)) {
					sendJson(res, 403, { ok: false, error: "FORBIDDEN", message: "Требуется авторизация control plane." });
					return;
				}
				const signingKey =
					this.config.saasLicensePrivateKeyPem ??
					process.env.DENTE_SAAS_LICENSE_PRIVATE_KEY_PEM;
				if (!signingKey) {
					sendJson(res, 503, {
						ok: false,
						error: "LICENSE_SIGNING_KEY_MISSING",
						message: "Отсутствует выделенный ключ подписи лицензий Ed25519.",
					});
					return;
				}
				const order = await this.saasBilling.confirmOrderPaidAndIssueLicense(
					confirmMatch[1],
					{
						privateKeyPem: signingKey,
						kid: this.config.saasLicenseKeyId,
					},
				);
				sendJson(res, 200, { ok: true, data: order });
				return;
			}

			const orderGetMatch = /^\/api\/control-plane\/checkout\/([^/]+)$/.exec(pathOnly);
			if (req.method === "GET" && orderGetMatch?.[1]) {
				if (this.isControlPlaneRateLimited(req)) {
					sendJson(res, 429, { ok: false, error: "RATE_LIMIT_EXCEEDED" }, { "retry-after": "60" });
					return;
				}
				const orderId = orderGetMatch[1];
				const authorized =
					this.isControlPlaneAdminAuthorized(req) ||
					(await this.saasBilling.verifyOrderReadToken(orderId, readAccessToken));
				if (!authorized) {
					sendJson(res, 403, { ok: false, error: "FORBIDDEN", message: "Требуется токен доступа к заказу." });
					return;
				}
				const order = await this.saasBilling.getOrderById(orderId);
				if (!order) {
					sendJson(res, 404, { ok: false, error: "ORDER_NOT_FOUND" });
					return;
				}
				sendJson(res, 200, { ok: true, data: order });
				return;
			}

			const partnerPayoutMatch = /^\/api\/control-plane\/partner\/([^/]+)\/payout$/.exec(pathOnly);
			if (req.method === "POST" && partnerPayoutMatch?.[1]) {
				if (!this.isControlPlaneAdminAuthorized(req)) {
					sendJson(res, 403, { ok: false, error: "FORBIDDEN", message: "Требуется авторизация control plane." });
					return;
				}
				const body = await this.readLimitedJsonBody(req);
				const parsed = PartnerPayoutInputSchema.safeParse(body);
				if (!parsed.success) {
					sendJson(res, 400, { ok: false, error: "VALIDATION_ERROR", issues: parsed.error.issues });
					return;
				}
				const payout = await this.saasBilling.requestPartnerPayout(
					partnerPayoutMatch[1],
					parsed.data,
					{ idempotencyKey },
				);
				sendJson(res, 201, { ok: true, data: payout });
				return;
			}

			const partnerDashMatch = /^\/api\/control-plane\/partner\/([^/]+)$/.exec(pathOnly);
			if (req.method === "GET" && partnerDashMatch?.[1]) {
				if (this.isControlPlaneRateLimited(req)) {
					sendJson(res, 429, { ok: false, error: "RATE_LIMIT_EXCEEDED" }, { "retry-after": "60" });
					return;
				}
				const partnerCode = partnerDashMatch[1];
				const authorized =
					this.isControlPlaneAdminAuthorized(req) ||
					(await this.saasBilling.verifyPartnerReadToken(partnerCode, readAccessToken));
				if (!authorized) {
					sendJson(res, 403, { ok: false, error: "FORBIDDEN", message: "Требуется токен партнёра." });
					return;
				}
				const dash = await this.saasBilling.getPartnerDashboard(partnerCode);
				sendJson(res, 200, { ok: true, data: dash });
				return;
			}

			sendJson(res, 404, { ok: false, error: "CONTROL_PLANE_ROUTE_NOT_FOUND" });
		} catch (err) {
			if (err instanceof ControlPlaneBillingError) {
				sendJson(res, err.statusCode, {
					...(err.details ?? {}),
					ok: false,
					error: err.code,
					message: err.message,
				});
				return;
			}
			if (err instanceof SyntaxError) {
				sendJson(res, 400, { ok: false, error: "INVALID_JSON" });
				return;
			}
			this.logger.error({ err: serializeRelayError(err), pathOnly }, "Control plane HTTP failure");
			sendJson(res, 500, { ok: false, error: "INTERNAL_CONTROL_PLANE_ERROR" });
		}
	}
}

export function createCloudRelayServer(config: CloudRelayServerConfig = {}): CloudRelayServer {
	return new CloudRelayServer(config);
}

/**
 * Helper to stream a large Buffer or Readable through SHA-256 verification without loading into Base64.
 */
export async function computeStreamSha256(chunks: AsyncIterable<Uint8Array>): Promise<{
	readonly totalBytes: number;
	readonly sha256: string;
}> {
	const hash = createHash("sha256");
	let totalBytes = 0;
	for await (const chunk of chunks) {
		hash.update(chunk);
		totalBytes += chunk.byteLength;
	}
	return { totalBytes, sha256: hash.digest("hex") };
}

function parseStrictJsonEnv<T>(
	envName: string,
	raw: string | undefined,
	schema: z.ZodType<T>,
): T | undefined {
	const trimmed = raw?.trim();
	if (!trimmed) return undefined;
	let parsed: unknown;
	try {
		parsed = JSON.parse(trimmed);
	} catch {
		// Do not interpolate SyntaxError.message: Node quotes snippets of raw env input.
		throw new Error(`Invalid ${envName}: malformed JSON`);
	}
	const validated = schema.safeParse(parsed);
	if (!validated.success) {
		const issueSummary = validated.error.issues
			.map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.code}`)
			.slice(0, 5)
			.join("; ");
		throw new Error(`Invalid ${envName}: schema validation failed (${issueSummary})`);
	}
	return validated.data;
}

const allowedModelsJsonSchema = z.array(z.string().trim().min(1));

export function loadCloudRelayServerConfigFromEnv(): CloudRelayServerConfig {
	const clinicPublicKeys = parseStrictJsonEnv(
		"CLOUD_RELAY_CLINIC_PUBLIC_KEYS_JSON",
		process.env.CLOUD_RELAY_CLINIC_PUBLIC_KEYS_JSON,
		z.record(z.string()),
	);
	const releaseRootPublicKeys = parseStrictJsonEnv(
		"CONTROL_PLANE_RELEASE_ROOT_PUBLIC_KEYS_JSON",
		process.env.CONTROL_PLANE_RELEASE_ROOT_PUBLIC_KEYS_JSON,
		z.record(z.string()),
	);
	const releaseAllowedHostsRaw = process.env.DENTE_RELEASE_ALLOWED_ARTIFACT_HOSTS?.trim();
	const releaseAllowedArtifactHosts = releaseAllowedHostsRaw
		? releaseAllowedHostsRaw.split(",").map((h) => h.trim()).filter((h) => h.length > 0)
		: undefined;

	const sessionTokenPublicKeys = parseStrictJsonEnv(
		"GATEWAY_SESSION_TOKEN_PUBLIC_KEYS_JSON",
		process.env.GATEWAY_SESSION_TOKEN_PUBLIC_KEYS_JSON,
		z.record(z.string()),
	);

	const allowedModelsJsonRaw = process.env.AI_GATEWAY_ALLOWED_MODELS_JSON?.trim();
	const allowedModelsCsvRaw = process.env.AI_GATEWAY_MODELS?.trim();
	let allowedModels: string[] | undefined;
	if (allowedModelsJsonRaw) {
		allowedModels = parseStrictJsonEnv(
			"AI_GATEWAY_ALLOWED_MODELS_JSON",
			allowedModelsJsonRaw,
			allowedModelsJsonSchema,
		);
	} else if (allowedModelsCsvRaw) {
		if (
			allowedModelsCsvRaw.startsWith("[") ||
			allowedModelsCsvRaw.startsWith("{") ||
			allowedModelsCsvRaw.startsWith('"')
		) {
			allowedModels = parseStrictJsonEnv(
				"AI_GATEWAY_MODELS",
				allowedModelsCsvRaw,
				allowedModelsJsonSchema,
			);
		} else {
			allowedModels = allowedModelsCsvRaw
				.split(",")
				.map((s) => s.trim())
				.filter((s) => s.length > 0);
		}
	}

	const failoverModelAliases = parseStrictJsonEnv(
		"AI_GATEWAY_FAILOVER_MODEL_ALIASES_JSON",
		process.env.AI_GATEWAY_FAILOVER_MODEL_ALIASES_JSON,
		failoverModelAliasesSchema,
	);

	const licensesFromKeys: RegisteredAiGatewayLicense[] = clinicPublicKeys
		? Object.entries(clinicPublicKeys).map(([licenseId, publicKeyPem]) => ({
				licenseId,
				publicKeyPem,
				planTier: "clinic_pro" as const,
				dataResidency: "standard" as const,
			}))
		: [];

	const egressProxyUrl = resolveEgressProxyUrlFromEnv(process.env);
	const controlPlaneAdminSecret = process.env.DENTE_CONTROL_PLANE_ADMIN_SECRET || undefined;

	return {
		host: process.env.CLOUD_RELAY_HOST || process.env.RELAY_BIND_HOST || "127.0.0.1",
		port: Number(process.env.CLOUD_RELAY_PORT || 4050),
		authToken: process.env.CLOUD_RELAY_TOKEN || process.env.EDGE_AUTH_TOKEN || undefined,
		relayPrivateKeyPem: process.env.CLOUD_RELAY_PRIVATE_KEY_PEM || undefined,
		relayPublicKeyPem: process.env.CLOUD_RELAY_PUBLIC_KEY_PEM || undefined,
		clinicPublicKeys,
		requireEd25519Signatures: process.env.CLOUD_RELAY_REQUIRE_ED25519 === "true",
		requestTimeoutMs: Number(process.env.CLOUD_RELAY_TIMEOUT_MS || 60_000),
		controlPlaneAdminSecret,
		saasLicensePrivateKeyPem: process.env.DENTE_SAAS_LICENSE_PRIVATE_KEY_PEM || undefined,
		saasLicenseKeyId: process.env.DENTE_SAAS_LICENSE_KEY_ID || undefined,
		controlPlaneDatabaseUrl: process.env.CONTROL_PLANE_DATABASE_URL || undefined,
		controlPlaneEnabled: process.env.CLOUD_RELAY_DISABLE_CONTROL_PLANE_API !== "true",
		controlPlaneAutoMigrate: process.env.CONTROL_PLANE_AUTO_MIGRATE === "true",
		releaseRootPublicKeys,
		releaseCanaryWindowHours: process.env.DENTE_RELEASE_CANARY_WINDOW_HOURS
			? Number(process.env.DENTE_RELEASE_CANARY_WINDOW_HOURS)
			: undefined,
		releaseCanaryRollbackThresholdBps: process.env.DENTE_RELEASE_CANARY_ROLLBACK_THRESHOLD_BPS
			? Number(process.env.DENTE_RELEASE_CANARY_ROLLBACK_THRESHOLD_BPS)
			: undefined,
		releaseCanaryMinSampleSize: process.env.DENTE_RELEASE_CANARY_MIN_SAMPLE
			? Number(process.env.DENTE_RELEASE_CANARY_MIN_SAMPLE)
			: undefined,
		releaseAllowedArtifactHosts,
		globalKillSwitchForced: process.env.DENTE_RELEASE_GLOBAL_KILL_SWITCH === "true",
		controlPlaneAllowInMemory:
			process.env.CONTROL_PLANE_REQUIRE_DB !== "true" &&
			process.env.CONTROL_PLANE_ALLOW_IN_MEMORY === "true",
		trustedProxyCidrs: parseTrustedProxyCidrsFromEnv(process.env),
		controlPlaneRateLimitPerMinute: Number(process.env.CONTROL_PLANE_RATE_LIMIT_PER_MIN || 30),
		marketingEventRateLimitPerMinute: Number(
			process.env.MARKETING_EVENT_RATE_LIMIT_PER_MIN || DEFAULT_MARKETING_EVENT_RATE_LIMIT_PER_MIN,
		),
		aiGateway: {
			adminSecret: controlPlaneAdminSecret,
			egressProxyUrl,
			allowedModels,
			persistence: {
				stateDir: process.env.GATEWAY_STATE_DIR || undefined,
			},
			manifest: {
				privateKeyPem: process.env.RELAY_MANIFEST_ED25519_PRIVATE_KEY || undefined,
				publicKeyPem: process.env.RELAY_MANIFEST_ED25519_PUBLIC_KEY || undefined,
				sealedRelayBaseUrl: process.env.SEALED_RELAY_BASE_URL || undefined,
				rfRelayBaseUrl: process.env.RF_RELAY_BASE_URL || undefined,
				failoverModelAliases,
			},
			auth: {
				licenses: licensesFromKeys,
				sessionTokenPublicKeys,
			},
			costGuard: {
				globalDailySpendCapMicroUsd: process.env.GLOBAL_DAILY_SPEND_CAP_MICRO_USD
					? Number(process.env.GLOBAL_DAILY_SPEND_CAP_MICRO_USD)
					: undefined,
			},
			providerKeys: {
				geminiApiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || undefined,
				geminiApiKeys:
					process.env.GOOGLE_API_KEYS || process.env.GEMINI_API_KEYS || undefined,
				openaiApiKey: process.env.OPENAI_API_KEY || undefined,
				anthropicApiKey: process.env.ANTHROPIC_API_KEY || undefined,
				groqApiKey: process.env.GROQ_API_KEY || undefined,
				groqApiKeys: process.env.GROQ_API_KEYS || undefined,
				deepseekApiKey: process.env.DEEPSEEK_API_KEY || undefined,
				openrouterApiKey: process.env.OPENROUTER_API_KEY || undefined,
				modularApiKey: process.env.MODULAR_API_KEY || undefined,
				modularApiKeys:
					process.env.MODULAR_API_KEYS || process.env.MODULAR_CLOUD_API_KEYS || undefined,
				cloptimaApiKey: process.env.CLOPTIMA_API_KEY || undefined,
				cloptimaApiKeys:
					process.env.CLOPTIMA_API_KEYS || process.env.CLOPTIMA_AI_TOKENS || undefined,
				dlNewApiKey: process.env.DL_NEW_API_KEY || undefined,
				dlNewApiKeys: process.env.DL_NEW_API_KEYS || undefined,
				agentRouterApiKey: process.env.AGENTROUTER_API_KEY || undefined,
				agentRouterApiKeys: process.env.AGENTROUTER_API_KEYS || undefined,
				yandexApiKey: process.env.YANDEX_API_KEY || undefined,
				gigachatApiKey: process.env.GIGACHAT_API_KEY || undefined,
				saluteSpeechApiKey: process.env.SALUTESPEECH_API_KEY || undefined,
			},
			providerBaseUrls: {
				geminiBaseUrl: process.env.GEMINI_BASE_URL || undefined,
				openaiBaseUrl: process.env.OPENAI_BASE_URL || undefined,
				anthropicBaseUrl: process.env.ANTHROPIC_BASE_URL || undefined,
				groqBaseUrl: process.env.GROQ_BASE_URL || undefined,
				deepseekBaseUrl: process.env.DEEPSEEK_BASE_URL || undefined,
				openrouterBaseUrl: process.env.OPENROUTER_BASE_URL || undefined,
				modularBaseUrl: process.env.MODULAR_BASE_URL || undefined,
				cloptimaBaseUrl: process.env.CLOPTIMA_BASE_URL || undefined,
				dlNewBaseUrl: process.env.DL_NEW_BASE_URL || undefined,
				agentRouterBaseUrl: process.env.AGENTROUTER_BASE_URL || undefined,
				yandexBaseUrl: process.env.YANDEX_BASE_URL || undefined,
				gigachatBaseUrl: process.env.GIGACHAT_BASE_URL || undefined,
				saluteSpeechBaseUrl: process.env.SALUTESPEECH_BASE_URL || undefined,
			},
		},
		geminiLive: {
			geminiApiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || undefined,
			geminiApiKeys:
				process.env.GOOGLE_API_KEYS || process.env.GEMINI_API_KEYS || undefined,
			maxConcurrentGlobal: process.env.AI_GATEWAY_MAX_CONCURRENT_WS
				? Number(process.env.AI_GATEWAY_MAX_CONCURRENT_WS)
				: undefined,
			maxConcurrentPerOrg: process.env.AI_GATEWAY_MAX_WS_PER_ORG
				? Number(process.env.AI_GATEWAY_MAX_WS_PER_ORG)
				: undefined,
			maxDurationMs: process.env.AI_GATEWAY_WS_MAX_DURATION_MS
				? Number(process.env.AI_GATEWAY_WS_MAX_DURATION_MS)
				: undefined,
			idleTimeoutMs: process.env.AI_GATEWAY_WS_IDLE_TIMEOUT_MS
				? Number(process.env.AI_GATEWAY_WS_IDLE_TIMEOUT_MS)
				: undefined,
		},
		offsiteVault: process.env.CLOUD_RELAY_OFFSITE_VAULT_DIR
			? {
					storageDir: process.env.CLOUD_RELAY_OFFSITE_VAULT_DIR.trim(),
					authToken:
						process.env.CLOUD_RELAY_OFFSITE_VAULT_TOKEN?.trim() || undefined,
					maxUploadBytes: process.env.CLOUD_RELAY_OFFSITE_MAX_BYTES
						? Number(process.env.CLOUD_RELAY_OFFSITE_MAX_BYTES)
						: undefined,
				}
			: undefined,
	};
}
