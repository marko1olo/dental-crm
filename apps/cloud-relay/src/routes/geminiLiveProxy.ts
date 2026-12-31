/**
 * @file apps/cloud-relay/src/routes/geminiLiveProxy.ts
 * @description WebSocket BiDi proxy (/ws/gemini-live) to Google Gemini Live API.
 * Enforces DGT1/Ed25519 auth, device binding, revocation, residency, quota, session caps,
 * idle/max duration timers, frame size caps, and bufferedAmount backpressure BEFORE opening upstream WS.
 * Never logs raw audio frames, prompts, query strings, or provider API keys.
 */

import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, type WebSocketServer } from "ws";
import { maskKeysInText, serializeRelayError, type RelayLogger } from "../logger.js";
import type { EgressProxyClient } from "../services/egressProxy.js";
import type {
	LicenseAuthGuard,
	LicenseAuthVerificationResult,
} from "../services/licenseAuthGuard.js";
import {
	collectRelayProviderKeys,
	RelayProviderKeyPool,
} from "../services/providerKeyPool.js";
import {
	DEFAULT_ALLOWED_MODELS,
	type AiGatewayCostGuard,
} from "../services/rfPolicyRouter.js";

export interface GeminiLiveProxyConfig {
	readonly geminiApiKey?: string | undefined;
	readonly geminiApiKeys?: string | readonly string[] | undefined;
	readonly keyPool?: RelayProviderKeyPool | undefined;
	readonly geminiLiveUpstreamUrl?: string | undefined;
	readonly defaultModelId?: string | undefined;
	readonly getDefaultModelId?: (() => string | undefined) | undefined;
	readonly getAllowedModels?: (() => ReadonlySet<string>) | undefined;
	readonly maxConcurrentGlobal?: number | undefined;
	readonly maxConcurrentPerOrg?: number | undefined;
	readonly maxPendingAuthWs?: number | undefined;
	readonly maxDurationMs?: number | undefined;
	readonly idleTimeoutMs?: number | undefined;
	readonly billingTickMs?: number | undefined;
	readonly authFrameTimeoutMs?: number | undefined;
	readonly setupFrameTimeoutMs?: number | undefined;
	readonly maxFrameBytes?: number | undefined;
	readonly backpressureHighWaterBytes?: number | undefined;
	readonly createUpstreamWs?: ((url: string, agent: ReturnType<EgressProxyClient["getWsAgent"]>) => WebSocket) | undefined;
}

const DEFAULT_GEMINI_LIVE_URL =
	"wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
const VALID_LIVE_MODEL_RE = /^(?:models\/)?([a-zA-Z0-9._-]{1,120})$/;

function normalizeLiveModelId(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const match = VALID_LIVE_MODEL_RE.exec(raw.trim());
	return match?.[1] ?? null;
}

function extractModelIdFromSetupFrame(
	data: Buffer | ArrayBuffer | Buffer[],
	isBinary: boolean,
	logger: RelayLogger,
): string | null {
	if (isBinary || rawDataToByteLength(data) > 64 * 1024) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(rawDataToUtf8(data));
	} catch (err: unknown) {
		logger.debug(
			{ route: "/ws/gemini-live", err: serializeRelayError(err) },
			"Ignoring non-JSON setup frame while inspecting model id",
		);
		return null;
	}
	if (!parsed || typeof parsed !== "object") return null;
	const setup = Reflect.get(parsed, "setup");
	if (setup && typeof setup === "object") {
		const model = Reflect.get(setup, "model");
		const normalized = normalizeLiveModelId(model);
		if (normalized) return normalized;
	}
	return normalizeLiveModelId(Reflect.get(parsed, "model"));
}

const FORBIDDEN_QUERY_PARAMS = new Set(["key", "token", "authtoken", "api_key", "apikey", "access_token", "sig", "signature"]);
const BACKPRESSURE_POLL_MS = 25;

function writeUpgradeRejection(socket: Duplex, statusCode: number, statusText: string): void {
	try {
		socket.write(`HTTP/1.1 ${statusCode} ${statusText}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
	} catch {
		// Socket may already be closed
	}
	socket.destroy();
}

function rawDataToByteLength(data: Buffer | ArrayBuffer | Buffer[]): number {
	if (Buffer.isBuffer(data)) return data.byteLength;
	if (Array.isArray(data)) {
		let total = 0;
		for (const item of data) total += item.byteLength;
		return total;
	}
	return data.byteLength;
}

function rawDataToUtf8(data: Buffer | ArrayBuffer | Buffer[]): string {
	if (Buffer.isBuffer(data)) return data.toString("utf8");
	if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
	return Buffer.from(data).toString("utf8");
}

function hasUpgradeAuthCredentials(req: IncomingMessage): boolean {
	const auth = req.headers.authorization;
	if (typeof auth === "string" && auth.trim().length > 0) return true;
	if (typeof req.headers["x-dente-license-id"] === "string") return true;
	if (typeof req.headers["x-dente-signature"] === "string") return true;
	return false;
}

export class GeminiLiveProxy {
	private readonly authGuard: LicenseAuthGuard;
	private readonly costGuard: AiGatewayCostGuard;
	private readonly egressProxy: EgressProxyClient;
	private readonly logger: RelayLogger;
	private readonly geminiApiKeys: readonly string[];
	private readonly keyPool: RelayProviderKeyPool;
	private readonly explicitDefaultModelId: string | null;
	private readonly getDefaultModelId: (() => string | undefined) | undefined;
	private readonly getAllowedModels: (() => ReadonlySet<string>) | undefined;
	private readonly upstreamBaseUrl: string;
	private readonly maxConcurrentGlobal: number;
	private readonly maxConcurrentPerOrg: number;
	private readonly maxPendingAuthWs: number;
	private readonly maxDurationMs: number;
	private readonly idleTimeoutMs: number;
	private readonly billingTickMs: number;
	private readonly authFrameTimeoutMs: number;
	private readonly setupFrameTimeoutMs: number;
	private readonly maxFrameBytes: number;
	private readonly backpressureHighWaterBytes: number;
	private readonly createUpstreamWs: (
		url: string,
		agent: ReturnType<EgressProxyClient["getWsAgent"]>,
	) => WebSocket;

	private activeGlobal = 0;
	private pendingAuthCount = 0;
	private readonly activeByOrg = new Map<string, number>();

	constructor(deps: {
		readonly authGuard: LicenseAuthGuard;
		readonly costGuard: AiGatewayCostGuard;
		readonly egressProxy: EgressProxyClient;
		readonly logger: RelayLogger;
		readonly config?: GeminiLiveProxyConfig | undefined;
	}) {
		this.authGuard = deps.authGuard;
		this.costGuard = deps.costGuard;
		this.egressProxy = deps.egressProxy;
		this.logger = deps.logger;
		const cfg = deps.config ?? {};
		this.geminiApiKeys = collectRelayProviderKeys("gemini", {
			geminiApiKey: cfg.geminiApiKey,
			geminiApiKeys: cfg.geminiApiKeys,
		});
		this.keyPool = cfg.keyPool ?? new RelayProviderKeyPool();
		this.explicitDefaultModelId = normalizeLiveModelId(cfg.defaultModelId);
		this.getDefaultModelId = cfg.getDefaultModelId;
		this.getAllowedModels = cfg.getAllowedModels;
		this.upstreamBaseUrl = (cfg.geminiLiveUpstreamUrl ?? DEFAULT_GEMINI_LIVE_URL).trim();
		this.maxConcurrentGlobal = Math.max(1, cfg.maxConcurrentGlobal ?? Number(process.env.AI_GATEWAY_MAX_CONCURRENT_WS || 200));
		this.maxConcurrentPerOrg = Math.max(1, cfg.maxConcurrentPerOrg ?? Number(process.env.AI_GATEWAY_MAX_WS_PER_ORG || 4));
		this.maxPendingAuthWs = Math.max(1, cfg.maxPendingAuthWs ?? Number(process.env.AI_GATEWAY_MAX_PENDING_AUTH_WS || 50));
		this.maxDurationMs = Math.max(1_000, cfg.maxDurationMs ?? Number(process.env.AI_GATEWAY_WS_MAX_DURATION_MS || 1_800_000));
		this.idleTimeoutMs = Math.max(1_000, cfg.idleTimeoutMs ?? Number(process.env.AI_GATEWAY_WS_IDLE_TIMEOUT_MS || 300_000));
		this.billingTickMs = Math.max(5_000, cfg.billingTickMs ?? 60_000);
		this.authFrameTimeoutMs = Math.max(500, cfg.authFrameTimeoutMs ?? 5_000);
		this.setupFrameTimeoutMs = Math.max(500, cfg.setupFrameTimeoutMs ?? 5_000);
		this.maxFrameBytes = Math.max(1024, cfg.maxFrameBytes ?? 256 * 1024);
		this.backpressureHighWaterBytes = Math.max(16 * 1024, cfg.backpressureHighWaterBytes ?? 256 * 1024);
		this.createUpstreamWs =
			cfg.createUpstreamWs ??
			((url, agent) =>
				new WebSocket(url, {
					...(agent ? { agent } : {}),
					maxPayload: this.maxFrameBytes,
				}));
	}

	private resolveDefaultModelId(): string | null {
		return this.explicitDefaultModelId ?? normalizeLiveModelId(this.getDefaultModelId?.());
	}

	private isModelAllowed(modelId: string): boolean {
		const allowed = this.getAllowedModels ? this.getAllowedModels() : DEFAULT_ALLOWED_MODELS;
		return allowed.has(modelId);
	}

	public getActiveSessionCounts(): { readonly global: number; readonly pendingAuth: number; readonly byOrg: Record<string, number> } {
		return {
			global: this.activeGlobal,
			pendingAuth: this.pendingAuthCount,
			byOrg: Object.fromEntries(this.activeByOrg.entries()),
		};
	}

	private acquireSlot(orgId: string): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
		if (this.activeGlobal >= this.maxConcurrentGlobal) {
			return { ok: false, reason: "Global live session limit reached" };
		}
		const currentOrg = this.activeByOrg.get(orgId) ?? 0;
		if (currentOrg >= this.maxConcurrentPerOrg) {
			return { ok: false, reason: "Organization live session limit reached" };
		}
		this.activeGlobal += 1;
		this.activeByOrg.set(orgId, currentOrg + 1);
		return { ok: true };
	}

	private releaseSlot(orgId: string): void {
		this.activeGlobal = Math.max(0, this.activeGlobal - 1);
		const currentOrg = this.activeByOrg.get(orgId) ?? 0;
		if (currentOrg <= 1) {
			this.activeByOrg.delete(orgId);
		} else {
			this.activeByOrg.set(orgId, currentOrg - 1);
		}
	}

	private checkPostAuthEligibility(auth: Extract<LicenseAuthVerificationResult, { readonly ok: true }>): {
		readonly ok: true;
	} | {
		readonly ok: false;
		readonly statusCode: 403 | 429 | 503;
		readonly code: string;
		readonly message: string;
	} {
		if (auth.license.dataResidency === "rf_only") {
			return {
				ok: false,
				statusCode: 403,
				code: "RF_ONLY_POLICY_VIOLATION",
				message: "Gemini Live streaming is blocked under sovereign RF residency policy.",
			};
		}
		if (this.geminiApiKeys.length === 0) {
			return {
				ok: false,
				statusCode: 503,
				code: "UPSTREAM_ERROR",
				message: "Gemini Live upstream credentials are not configured on this gateway.",
			};
		}
		const quota = this.costGuard.checkPreRequest({
			license: auth.license,
			deviceId: auth.deviceId,
			estimatedPromptTokens: 0,
		});
		if (!quota.allowed) {
			return {
				ok: false,
				statusCode: quota.statusCode,
				code: quota.code,
				message: quota.message,
			};
		}
		return { ok: true };
	}

	public handleUpgrade(
		wss: WebSocketServer,
		req: IncomingMessage,
		socket: Duplex,
		head: Buffer,
		parsedUrl: URL,
	): void {
		// Never allow secrets, API keys, or session tokens in query strings
		for (const key of parsedUrl.searchParams.keys()) {
			if (FORBIDDEN_QUERY_PARAMS.has(key.toLowerCase())) {
				this.logger.warn(
					{ route: "/ws/gemini-live", reason: "QUERY_SECRET_FORBIDDEN" },
					"Rejected Gemini Live upgrade with secret in query string",
				);
				writeUpgradeRejection(socket, 401, "Unauthorized");
				return;
			}
		}

		const requestedModelId =
			normalizeLiveModelId(parsedUrl.searchParams.get("model")) ??
			normalizeLiveModelId(req.headers["x-dente-model"]) ??
			this.resolveDefaultModelId();

		// Fast path: headers present -> verify auth, revocation, residency, quota BEFORE upgrade & upstream open
		if (hasUpgradeAuthCredentials(req)) {
			const auth = this.authGuard.verifyRequest({
				method: "GET",
				path: parsedUrl.pathname,
				headers: req.headers,
				bodyBuffer: Buffer.alloc(0),
			});
			if (!auth.ok) {
				this.logger.warn(
					{ route: "/ws/gemini-live", code: auth.code, statusCode: auth.statusCode },
					"Rejected Gemini Live upgrade during auth check",
				);
				writeUpgradeRejection(socket, auth.statusCode, auth.statusCode === 403 ? "Forbidden" : "Unauthorized");
				return;
			}
			const eligible = this.checkPostAuthEligibility(auth);
			if (!eligible.ok) {
				this.logger.warn(
					{ route: "/ws/gemini-live", orgId: auth.orgId, code: eligible.code },
					"Rejected Gemini Live upgrade by policy or quota",
				);
				const statusText =
					eligible.statusCode === 403
						? "Forbidden"
						: eligible.statusCode === 429
							? "Too Many Requests"
							: "Service Unavailable";
				writeUpgradeRejection(socket, eligible.statusCode, statusText);
				return;
			}
			const slot = this.acquireSlot(auth.orgId);
			if (!slot.ok) {
				writeUpgradeRejection(socket, 429, "Too Many Requests");
				return;
			}
			wss.handleUpgrade(req, socket, head, (clientWs) => {
				this.startBridgedSession(clientWs, auth, null, requestedModelId);
			});
			return;
		}

		// Browser WS path: bound pending unauthenticated upgrades before accepting
		if (this.pendingAuthCount >= this.maxPendingAuthWs) {
			this.logger.warn(
				{ route: "/ws/gemini-live", pendingAuthCount: this.pendingAuthCount },
				"Rejected Gemini Live upgrade: maxPendingAuthWs reached",
			);
			writeUpgradeRejection(socket, 429, "Too Many Requests");
			return;
		}
		this.pendingAuthCount += 1;
		wss.handleUpgrade(req, socket, head, (clientWs) => {
			this.awaitBrowserAuthFrame(clientWs, parsedUrl.pathname, requestedModelId);
		});
	}

	private awaitBrowserAuthFrame(
		clientWs: WebSocket,
		pathname: string,
		requestedModelId: string | null,
	): void {
		let authenticated = false;
		let pendingReleased = false;
		const releasePendingAuth = (): void => {
			if (pendingReleased) return;
			pendingReleased = true;
			this.pendingAuthCount = Math.max(0, this.pendingAuthCount - 1);
		};

		const authTimer = setTimeout(() => {
			if (!authenticated && clientWs.readyState === WebSocket.OPEN) {
				releasePendingAuth();
				clientWs.close(1008, "Auth timeout");
			}
		}, this.authFrameTimeoutMs);
		authTimer.unref();

		const onAuthMessage = (raw: Buffer | ArrayBuffer | Buffer[], isBinary: boolean): void => {
			if (authenticated) return;
			if (isBinary || rawDataToByteLength(raw) > 16 * 1024) {
				clearTimeout(authTimer);
				releasePendingAuth();
				clientWs.close(1008, "Invalid auth frame");
				return;
			}
			let parsed: unknown;
			try {
				parsed = JSON.parse(rawDataToUtf8(raw));
			} catch {
				clearTimeout(authTimer);
				releasePendingAuth();
				clientWs.close(1008, "Malformed auth frame");
				return;
			}
			const frameType = parsed && typeof parsed === "object" ? Reflect.get(parsed, "type") : undefined;
			if (frameType !== "auth") {
				clearTimeout(authTimer);
				releasePendingAuth();
				clientWs.close(1008, "Auth frame required");
				return;
			}
			const auth = this.authGuard.verifyWsAuthFrame(parsed, pathname);
			if (!auth.ok) {
				clearTimeout(authTimer);
				releasePendingAuth();
				this.logger.warn(
					{ route: "/ws/gemini-live", code: auth.code },
					"Rejected Gemini Live WS auth frame",
				);
				clientWs.close(1008, auth.code);
				return;
			}
			const eligible = this.checkPostAuthEligibility(auth);
			if (!eligible.ok) {
				clearTimeout(authTimer);
				releasePendingAuth();
				clientWs.close(1008, eligible.code);
				return;
			}
			const slot = this.acquireSlot(auth.orgId);
			if (!slot.ok) {
				clearTimeout(authTimer);
				releasePendingAuth();
				clientWs.close(1013, "Session limit reached");
				return;
			}

			const frameModelId =
				(parsed && typeof parsed === "object"
					? normalizeLiveModelId(Reflect.get(parsed, "model"))
					: null) ?? requestedModelId;
			authenticated = true;
			clearTimeout(authTimer);
			releasePendingAuth();
			clientWs.off("message", onAuthMessage);
			clientWs.send(JSON.stringify({ type: "auth_ok", serverNowIso: auth.serverNowIso }));
			this.startBridgedSession(clientWs, auth, null, frameModelId);
		};

		clientWs.on("message", onAuthMessage);
		clientWs.once("close", () => {
			clearTimeout(authTimer);
			releasePendingAuth();
			clientWs.off("message", onAuthMessage);
		});
		clientWs.once("error", () => {
			clearTimeout(authTimer);
			releasePendingAuth();
		});
	}

	private startBridgedSession(
		clientWs: WebSocket,
		auth: Extract<LicenseAuthVerificationResult, { readonly ok: true }>,
		initialFrame: { readonly data: Buffer | ArrayBuffer | Buffer[]; readonly isBinary: boolean } | null,
		initialModelId: string | null,
	): void {
		const startedAtMs = Date.now();
		let lastActivityMs = startedAtMs;
		let billedSeconds = 0;
		let sessionModelId = normalizeLiveModelId(initialModelId) ?? this.resolveDefaultModelId() ?? "";
		let closed = false;
		let upstreamOpened = false;
		let upstreamWs: WebSocket | null = null;
		let pausePollClient: NodeJS.Timeout | null = null;
		let pausePollUpstream: NodeJS.Timeout | null = null;

		let upstreamConnectStarted = false;
		let orderedKeys: readonly string[] = [];
		let keyAttemptIdx = 0;
		let setupFrameTimer: NodeJS.Timeout | null = null;

		const flushSessionUsage = (isFinal: boolean): void => {
			if (!upstreamOpened) return;
			const elapsedSeconds = Math.floor((Date.now() - startedAtMs) / 1000);
			const targetSeconds = isFinal ? Math.max(1, elapsedSeconds) : elapsedSeconds;
			const deltaSeconds = targetSeconds - billedSeconds;
			if (deltaSeconds <= 0) return;
			billedSeconds += deltaSeconds;
			this.costGuard.recordUsage({
				licenseId: auth.license.licenseId,
				orgId: auth.orgId,
				deviceId: auth.deviceId,
				modelId: sessionModelId,
				provider: "gemini",
				promptTokens: 0,
				completionTokens: 0,
				audioSeconds: deltaSeconds,
			});
		};

		const billingTimer = setInterval(() => {
			if (closed) return;
			flushSessionUsage(false);
			if (this.costGuard.isQuotaExhausted(auth.license)) {
				teardown(1008, "LICENSE_QUOTA_EXCEEDED");
			}
		}, this.billingTickMs);
		billingTimer.unref();

		const maxDurationTimer = setTimeout(() => {
			teardown(1000, "Session max duration reached");
		}, this.maxDurationMs);
		maxDurationTimer.unref();

		const idleTimer = setInterval(() => {
			if (Date.now() - lastActivityMs > this.idleTimeoutMs) {
				teardown(1000, "Session idle timeout");
			}
		}, Math.min(30_000, this.idleTimeoutMs));
		idleTimer.unref();

		const clearPausePolls = (): void => {
			if (pausePollClient) {
				clearInterval(pausePollClient);
				pausePollClient = null;
			}
			if (pausePollUpstream) {
				clearInterval(pausePollUpstream);
				pausePollUpstream = null;
			}
		};

		const teardown = (closeCode: number, reason: string): void => {
			if (closed) return;
			closed = true;
			clearTimeout(maxDurationTimer);
			if (setupFrameTimer) {
				clearTimeout(setupFrameTimer);
				setupFrameTimer = null;
			}
			clearInterval(idleTimer);
			clearInterval(billingTimer);
			clearPausePolls();
			if (!upstreamOpened && upstreamWs?.readyState === WebSocket.OPEN) {
				upstreamOpened = true;
			}
			flushSessionUsage(true);
			this.releaseSlot(auth.orgId);

			const maskedReason = maskKeysInText(reason);
			const safeReason = this.geminiApiKeys.some((k) => maskedReason.includes(k))
				? "Upstream session closed"
				: maskedReason.slice(0, 120);
			clientWs.removeAllListeners("message");
			if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) {
				try {
					clientWs.close(closeCode, safeReason);
				} catch {
					clientWs.terminate();
				}
			}
			if (upstreamWs) {
				upstreamWs.removeAllListeners("message");
			}
			if (upstreamWs && (upstreamWs.readyState === WebSocket.OPEN || upstreamWs.readyState === WebSocket.CONNECTING)) {
				try {
					upstreamWs.close(1000, "Client closed");
				} catch {
					upstreamWs.terminate();
				}
			}
			this.logger.info(
				{
					route: "/ws/gemini-live",
					orgId: auth.orgId,
					licenseId: auth.license.licenseId,
					deviceId: auth.deviceId,
					durationMs: Date.now() - startedAtMs,
					closeCode,
				},
				"Gemini Live proxy session closed",
			);
		};

		const applyBackpressure = (source: WebSocket, target: WebSocket, side: "client" | "upstream"): void => {
			if (target.bufferedAmount <= this.backpressureHighWaterBytes) return;
			source.pause();
			const existing = side === "client" ? pausePollClient : pausePollUpstream;
			if (existing) return;
			const timer = setInterval(() => {
				if (closed || source.readyState !== WebSocket.OPEN || target.readyState !== WebSocket.OPEN) {
					clearInterval(timer);
					if (side === "client") pausePollClient = null;
					else pausePollUpstream = null;
					return;
				}
				if (target.bufferedAmount < this.backpressureHighWaterBytes / 2) {
					clearInterval(timer);
					if (side === "client") pausePollClient = null;
					else pausePollUpstream = null;
					source.resume();
				}
			}, BACKPRESSURE_POLL_MS);
			timer.unref();
			if (side === "client") pausePollClient = timer;
			else pausePollUpstream = timer;
		};

		const pendingClientFrames: Array<{ readonly data: Buffer | ArrayBuffer | Buffer[]; readonly isBinary: boolean }> = [];
		let pendingBytes = 0;
		if (initialFrame) {
			const setupModel = extractModelIdFromSetupFrame(
				initialFrame.data,
				initialFrame.isBinary,
				this.logger,
			);
			if (setupModel) sessionModelId = setupModel;
			pendingClientFrames.push(initialFrame);
			pendingBytes += rawDataToByteLength(initialFrame.data);
		}
		if (!sessionModelId || !this.isModelAllowed(sessionModelId)) {
			teardown(1008, "MODEL_NOT_ALLOWED");
			return;
		}

		const forwardToUpstream = (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean): void => {
			if (!upstreamWs || upstreamWs.readyState !== WebSocket.OPEN) return;
			upstreamWs.send(data, { binary: isBinary });
			applyBackpressure(clientWs, upstreamWs, "client");
		};

		const connectUpstreamWithKey = (): void => {
			if (closed) return;
			if (orderedKeys.length === 0) {
				orderedKeys =
					sessionModelId && this.isModelAllowed(sessionModelId)
						? this.keyPool.orderCandidateKeys("gemini", this.geminiApiKeys, {
								sessionId: `${auth.orgId}:${auth.deviceId}`,
								contour: "live",
								model: sessionModelId,
							})
						: [];
			}
			const selectedKey = orderedKeys[keyAttemptIdx];
			if (!selectedKey) {
				teardown(1011, "Upstream credentials exhausted");
				return;
			}
			const separator = this.upstreamBaseUrl.includes("?") ? "&" : "?";
			const upstreamUrl = `${this.upstreamBaseUrl}${separator}key=${encodeURIComponent(selectedKey)}`;

			let socket: WebSocket;
			try {
				const agent = this.egressProxy.getWsAgent(false);
				socket = this.createUpstreamWs(upstreamUrl, agent);
			} catch (err) {
				this.keyPool.noteFailure({
					provider: "gemini",
					contour: "live",
					model: sessionModelId,
					key: selectedKey,
					networkError: true,
				});
				if (keyAttemptIdx + 1 < orderedKeys.length) {
					keyAttemptIdx += 1;
					connectUpstreamWithKey();
					return;
				}
				this.logger.warn(
					{ route: "/ws/gemini-live", orgId: auth.orgId, err: serializeRelayError(err) },
					"Failed to create Gemini Live upstream socket",
				);
				teardown(1011, "Upstream connection error");
				return;
			}

			upstreamWs = socket;
			let handledRetry = false;

			const retryNextKey = (statusCode?: number, retryAfterHeader?: string | null): boolean => {
				if (closed || upstreamOpened || handledRetry) return false;
				handledRetry = true;
				this.keyPool.noteFailure({
					provider: "gemini",
					contour: "live",
					model: sessionModelId,
					key: selectedKey,
					statusCode,
					retryAfterHeader,
					networkError: statusCode === undefined,
				});
				if (keyAttemptIdx + 1 < orderedKeys.length) {
					keyAttemptIdx += 1;
					try {
						socket.terminate();
					} catch (terminateErr: unknown) {
						this.logger.debug(
							{ route: "/ws/gemini-live", err: serializeRelayError(terminateErr) },
							"Failed upstream socket already closed during key failover",
						);
					}
					connectUpstreamWithKey();
					return true;
				}
				return false;
			};

			socket.once("open", () => {
				if (closed || socket !== upstreamWs) return;
				upstreamOpened = true;
				this.keyPool.noteSuccess("gemini", "live", sessionModelId, selectedKey);
				for (const queued of pendingClientFrames) {
					forwardToUpstream(queued.data, queued.isBinary);
				}
				pendingClientFrames.length = 0;
				pendingBytes = 0;
				this.logger.info(
					{
						route: "/ws/gemini-live",
						orgId: auth.orgId,
						licenseId: auth.license.licenseId,
						deviceId: auth.deviceId,
						modelId: sessionModelId,
						keyAttempt: keyAttemptIdx + 1,
					},
					"Gemini Live proxy upstream opened",
				);
			});

			socket.on("unexpected-response", (_req, resp) => {
				if (socket !== upstreamWs || closed) return;
				const status = resp.statusCode ?? 502;
				const retryAfter = typeof resp.headers["retry-after"] === "string" ? resp.headers["retry-after"] : null;
				if (
					(status === 401 || status === 403 || status === 429 || status >= 500) &&
					retryNextKey(status, retryAfter)
				) {
					return;
				}
				teardown(1011, `Upstream rejected (${status})`);
			});

			socket.on("message", (data, isBinary) => {
				if (closed || socket !== upstreamWs) return;
				lastActivityMs = Date.now();
				const size = rawDataToByteLength(data);
				if (size > this.maxFrameBytes) {
					teardown(1009, "Upstream frame too large");
					return;
				}
				if (clientWs.readyState === WebSocket.OPEN) {
					clientWs.send(data, { binary: isBinary });
					applyBackpressure(socket, clientWs, "upstream");
				}
			});

			socket.once("close", (code) => {
				if (socket !== upstreamWs || handledRetry) return;
				teardown(code === 1000 ? 1000 : 1011, "Upstream closed");
			});

			socket.once("error", (err) => {
				if (socket !== upstreamWs || closed) return;
				if (!upstreamOpened && retryNextKey()) {
					return;
				}
				this.logger.warn(
					{ route: "/ws/gemini-live", orgId: auth.orgId, err: serializeRelayError(err) },
					"Gemini Live upstream WebSocket error",
				);
				teardown(1011, "Upstream error");
			});
		};

		// Wait for the first client setup frame BEFORE opening upstream WS so unauthorized
		// or disallowed setup.model values are rejected with zero upstream connections/billing.
		let setupModelInspected = initialFrame !== null;
		if (initialFrame) {
			upstreamConnectStarted = true;
			connectUpstreamWithKey();
		} else {
			setupFrameTimer = setTimeout(() => {
				setupFrameTimer = null;
				if (!upstreamConnectStarted && !closed) {
					teardown(1008, "SETUP_TIMEOUT");
				}
			}, this.setupFrameTimeoutMs);
			setupFrameTimer.unref();
		}

		clientWs.on("message", (data, isBinary) => {
			if (closed) return;
			lastActivityMs = Date.now();
			const size = rawDataToByteLength(data);
			if (size > this.maxFrameBytes) {
				teardown(1009, "Frame exceeds maximum allowed size");
				return;
			}
			if (!setupModelInspected) {
				setupModelInspected = true;
				if (setupFrameTimer) {
					clearTimeout(setupFrameTimer);
					setupFrameTimer = null;
				}
				const setupModel = extractModelIdFromSetupFrame(data, isBinary, this.logger);
				if (setupModel) {
					if (!this.isModelAllowed(setupModel)) {
						teardown(1008, "MODEL_NOT_ALLOWED");
						return;
					}
					sessionModelId = setupModel;
				} else if (!sessionModelId || !this.isModelAllowed(sessionModelId)) {
					teardown(1008, "MODEL_NOT_ALLOWED");
					return;
				}
			}
			if (upstreamWs && upstreamWs.readyState === WebSocket.OPEN) {
				forwardToUpstream(data, isBinary);
			} else if (pendingBytes + size <= this.backpressureHighWaterBytes) {
				pendingClientFrames.push({ data, isBinary });
				pendingBytes += size;
			} else {
				teardown(1013, "Upstream handshake buffer exceeded");
				return;
			}
			if (!upstreamConnectStarted) {
				upstreamConnectStarted = true;
				connectUpstreamWithKey();
			}
		});

		clientWs.once("close", () => {
			teardown(1000, "Client closed");
		});

		clientWs.once("error", () => {
			teardown(1011, "Client socket error");
		});
	}
}
