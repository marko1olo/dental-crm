/**
 * Zero-PHI Control Plane Release & Fleet HTTP routes (served directly by CloudRelayServer;
 * NEVER added to clinic-tunnel `RELAY_ROUTE_ALLOWLIST`).
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import {
	EvaluateNodeUpdateInputSchema,
	FleetNodeReleaseHeartbeatInputSchema,
	ListReleaseArtifactsQuerySchema,
	PublishReleaseArtifactInputSchema,
	SetReleaseKillSwitchInputSchema,
	releaseChannelNormalizedSchema,
	releasePlatformSchema,
	type ReleaseManagerService,
} from "@dental/control-plane";
import type { BoundedTtlMap } from "../boundedTtlMap.js";
import { verifyBearerTokenTimingSafe, verifyBytesEd25519 } from "../ed25519Auth.js";
import { serializeRelayError, type RelayLogger } from "../logger.js";

const MAX_RELEASE_CLOCK_SKEW_MS = 5 * 60 * 1000;
const MAX_HEARTBEAT_BODY_BYTES = 4096;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AdminSecretCheckResult = "authorized" | "missing" | "forbidden";

export function checkControlPlaneAdminSecret(
	req: IncomingMessage,
	expectedSecret: string | undefined,
): AdminSecretCheckResult {
	const provided = req.headers["x-control-plane-admin-secret"];
	if (typeof provided !== "string" || provided.trim().length === 0) {
		return "missing";
	}
	if (!expectedSecret || expectedSecret.length < 16) {
		return "forbidden";
	}
	return verifyBearerTokenTimingSafe(provided.trim(), expectedSecret) ? "authorized" : "forbidden";
}

function readOwnRecordValue<T>(
	record: Readonly<Record<string, T>> | undefined,
	key: string,
): T | undefined {
	if (!record || !Object.prototype.hasOwnProperty.call(record, key)) return undefined;
	return record[key];
}

function readOptionalHeader(req: IncomingMessage, name: string): string | undefined {
	const raw = req.headers[name];
	if (typeof raw !== "string") return undefined;
	const trimmed = raw.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

type NodeAuthCheckResult =
	| { readonly ok: true }
	| {
			readonly ok: false;
			readonly code: "UNAUTHORIZED" | "NONCE_REQUIRED" | "NONCE_REPLAYED" | "INVALID_NODE_SIGNATURE";
			readonly message: string;
	  };

function verifyNodeSignedRequest(params: {
	readonly req: IncomingMessage;
	readonly domainPrefix: string;
	readonly rawBody: string;
	readonly tenantId: string | undefined;
	readonly clinicPublicKeys: Readonly<Record<string, string>> | undefined;
	readonly seenNonces: BoundedTtlMap<string, true>;
	readonly logger: RelayLogger;
}): NodeAuthCheckResult {
	if (!params.tenantId) {
		return { ok: false, code: "UNAUTHORIZED", message: "Требуется идентификатор клиники." };
	}
	const sigB64 = readOptionalHeader(params.req, "x-dente-node-signature");
	const tsRaw = readOptionalHeader(params.req, "x-dente-node-timestamp");
	const nonce = readOptionalHeader(params.req, "x-dente-node-nonce");
	if (!sigB64 || !tsRaw) {
		return {
			ok: false,
			code: "UNAUTHORIZED",
			message: "Требуется подпись Ed25519 узла клиники или авторизация control plane.",
		};
	}
	if (!nonce || nonce.length < 8 || nonce.length > 128) {
		return {
			ok: false,
			code: "NONCE_REQUIRED",
			message: "Требуется заголовок x-dente-node-nonce (8–128 символов).",
		};
	}

	const tsMs = Number(tsRaw);
	if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > MAX_RELEASE_CLOCK_SKEW_MS) {
		return {
			ok: false,
			code: "INVALID_NODE_SIGNATURE",
			message: "Временная метка запроса узла устарела.",
		};
	}

	const publicKeyPem = readOwnRecordValue(params.clinicPublicKeys, params.tenantId);
	if (!publicKeyPem) {
		return {
			ok: false,
			code: "INVALID_NODE_SIGNATURE",
			message: "Публичный ключ узла клиники не зарегистрирован.",
		};
	}

	const nonceKey = `${params.domainPrefix}:${params.tenantId}:${nonce}`;
	if (params.seenNonces.has(nonceKey)) {
		return {
			ok: false,
			code: "NONCE_REPLAYED",
			message: "Повторное использование nonce отклонено.",
		};
	}

	const canonical = Buffer.from(`${params.domainPrefix}:${tsRaw}:${nonce}:${params.rawBody}`, "utf8");
	const ok = verifyBytesEd25519(
		canonical,
		Buffer.from(sigB64, "base64url"),
		publicKeyPem,
		(err) => {
			params.logger.warn(
				{ tenantId: params.tenantId, err: serializeRelayError(err) },
				"Node Ed25519 release/fleet signature verification failed",
			);
		},
	);
	if (!ok) {
		return {
			ok: false,
			code: "INVALID_NODE_SIGNATURE",
			message: "Подпись Ed25519 узла клиники не прошла проверку.",
		};
	}
	params.seenNonces.set(nonceKey, true);
	return { ok: true };
}

export interface HandleReleaseRouteDeps {
	readonly req: IncomingMessage;
	readonly res: ServerResponse;
	readonly rawUrl: string;
	readonly pathOnly: string;
	readonly releaseManager: ReleaseManagerService;
	readonly expectedAdminSecret: string | undefined;
	readonly clinicPublicKeys: Readonly<Record<string, string>> | undefined;
	readonly seenNonces: BoundedTtlMap<string, true>;
	readonly logger: RelayLogger;
	readonly isRateLimited: (req: IncomingMessage) => boolean;
	readonly readLimitedBodyText: (req: IncomingMessage, maxBytes?: number) => Promise<string>;
	readonly sendJson: (
		res: ServerResponse,
		statusCode: number,
		body: Record<string, unknown>,
		extraHeaders?: Readonly<Record<string, string>>,
	) => void;
}

export function isControlPlaneReleasePath(pathOnly: string): boolean {
	return (
		pathOnly === "/api/control-plane/updates/check" ||
		pathOnly === "/api/control-plane/fleet/heartbeat" ||
		pathOnly === "/api/control-plane/releases" ||
		/^\/api\/control-plane\/releases\/[^/]+\/kill-switch$/.test(pathOnly)
	);
}

function enforceAdminAuth(deps: HandleReleaseRouteDeps): boolean {
	const status = checkControlPlaneAdminSecret(deps.req, deps.expectedAdminSecret);
	if (status === "authorized") return true;
	if (status === "missing") {
		deps.sendJson(deps.res, 401, {
			ok: false,
			error: "ADMIN_AUTH_REQUIRED",
			message: "Требуется ключ администратора control plane.",
		});
		return false;
	}
	deps.sendJson(deps.res, 403, {
		ok: false,
		error: "FORBIDDEN",
		message: "Неверный ключ администратора control plane.",
	});
	return false;
}

export async function handleControlPlaneReleaseRoute(
	deps: HandleReleaseRouteDeps,
): Promise<boolean> {
	const { req, res, rawUrl, pathOnly, releaseManager, sendJson } = deps;
	if (!isControlPlaneReleasePath(pathOnly)) {
		return false;
	}

	if (pathOnly === "/api/control-plane/updates/check") {
		if (req.method !== "POST") {
			sendJson(res, 405, { ok: false, error: "METHOD_NOT_ALLOWED" }, { allow: "POST" });
			return true;
		}
		if (deps.isRateLimited(req)) {
			sendJson(res, 429, { ok: false, error: "RATE_LIMIT_EXCEEDED" }, { "retry-after": "60" });
			return true;
		}
		const rawText = await deps.readLimitedBodyText(req, 16 * 1024);
		const body: unknown = rawText ? JSON.parse(rawText) : {};
		const parsed = EvaluateNodeUpdateInputSchema.safeParse(body);
		if (!parsed.success) {
			sendJson(res, 400, { ok: false, error: "VALIDATION_ERROR", issues: parsed.error.issues });
			return true;
		}
		const adminOk = checkControlPlaneAdminSecret(req, deps.expectedAdminSecret) === "authorized";
		if (!adminOk) {
			const nodeCheck = verifyNodeSignedRequest({
				req,
				domainPrefix: "DENTE_CP_UPDATE_CHECK",
				rawBody: rawText,
				tenantId: parsed.data.tenantId,
				clinicPublicKeys: deps.clinicPublicKeys,
				seenNonces: deps.seenNonces,
				logger: deps.logger,
			});
			if (!nodeCheck.ok) {
				sendJson(res, 401, {
					ok: false,
					error: nodeCheck.code,
					message: nodeCheck.message,
				});
				return true;
			}
		}
		const decision = await releaseManager.evaluateUpdateForNode(parsed.data);
		sendJson(res, 200, { ok: true, data: decision }, { "cache-control": "no-store" });
		return true;
	}

	if (pathOnly === "/api/control-plane/fleet/heartbeat") {
		if (req.method !== "POST") {
			sendJson(res, 405, { ok: false, error: "METHOD_NOT_ALLOWED" }, { allow: "POST" });
			return true;
		}
		if (deps.isRateLimited(req)) {
			sendJson(res, 429, { ok: false, error: "RATE_LIMIT_EXCEEDED" }, { "retry-after": "60" });
			return true;
		}
		const rawText = await deps.readLimitedBodyText(req, MAX_HEARTBEAT_BODY_BYTES);
		const body: unknown = rawText ? JSON.parse(rawText) : {};
		const parsed = FleetNodeReleaseHeartbeatInputSchema.safeParse(body);
		if (!parsed.success) {
			sendJson(res, 400, { ok: false, error: "VALIDATION_ERROR", issues: parsed.error.issues });
			return true;
		}
		const adminOk = checkControlPlaneAdminSecret(req, deps.expectedAdminSecret) === "authorized";
		if (!adminOk) {
			const nodeCheck = verifyNodeSignedRequest({
				req,
				domainPrefix: "DENTE_CP_FLEET_HEARTBEAT",
				rawBody: rawText,
				tenantId: parsed.data.tenantId,
				clinicPublicKeys: deps.clinicPublicKeys,
				seenNonces: deps.seenNonces,
				logger: deps.logger,
			});
			if (!nodeCheck.ok) {
				sendJson(res, 401, {
					ok: false,
					error: nodeCheck.code,
					message: nodeCheck.message,
				});
				return true;
			}
		}
		const recorded = await releaseManager.recordNodeHeartbeat(parsed.data);
		sendJson(res, 200, {
			ok: true,
			data: {
				recorded: true,
				platform: recorded.heartbeat.platform,
				channel: recorded.heartbeat.channel,
				lastSeenAtIso: recorded.heartbeat.lastSeenAtIso,
				rollbackEvents24h: recorded.heartbeat.rollbackEvents24h,
				globalCanaryKillSwitchActive: recorded.canaryStats.killSwitchTriggered,
			},
		});
		return true;
	}

	if (pathOnly === "/api/control-plane/releases") {
		if (req.method === "GET") {
			if (!enforceAdminAuth(deps)) return true;
			const parsedUrl = new URL(rawUrl, "http://relay.local");
			const rawPlatform = parsedUrl.searchParams.get("platform");
			const rawChannel = parsedUrl.searchParams.get("channel");
			const rawIncludeRevoked = parsedUrl.searchParams.get("includeRevoked");
			const rawLimit = parsedUrl.searchParams.get("limit");

			const filterCandidate: Record<string, unknown> = {};
			if (rawPlatform !== null) {
				const p = releasePlatformSchema.safeParse(rawPlatform);
				if (!p.success) {
					sendJson(res, 400, { ok: false, error: "INVALID_PLATFORM" });
					return true;
				}
				filterCandidate.platform = p.data;
			}
			if (rawChannel !== null) {
				const c = releaseChannelNormalizedSchema.safeParse(rawChannel);
				if (!c.success) {
					sendJson(res, 400, { ok: false, error: "INVALID_CHANNEL" });
					return true;
				}
				filterCandidate.channel = c.data;
			}
			if (rawIncludeRevoked !== null) {
				filterCandidate.includeRevoked = rawIncludeRevoked === "true" || rawIncludeRevoked === "1";
			}
			if (rawLimit !== null) {
				const parsedLimit = Number.parseInt(rawLimit, 10);
				if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 200) {
					sendJson(res, 400, { ok: false, error: "INVALID_LIMIT" });
					return true;
				}
				filterCandidate.limit = parsedLimit;
			}
			const filterParsed = ListReleaseArtifactsQuerySchema.safeParse(filterCandidate);
			if (!filterParsed.success) {
				sendJson(res, 400, { ok: false, error: "VALIDATION_ERROR", issues: filterParsed.error.issues });
				return true;
			}
			const items = await releaseManager.listReleases(filterParsed.data);
			const canaryStats = await releaseManager.computeFleetCanaryRollbackStats({
				platform: filterParsed.data.platform,
			});
			sendJson(res, 200, { ok: true, data: { releases: items, canaryStats } });
			return true;
		}

		if (req.method === "POST") {
			if (!enforceAdminAuth(deps)) return true;
			const rawText = await deps.readLimitedBodyText(req, 64 * 1024);
			const body: unknown = rawText ? JSON.parse(rawText) : {};
			const parsed = PublishReleaseArtifactInputSchema.safeParse(body);
			if (!parsed.success) {
				sendJson(res, 400, { ok: false, error: "VALIDATION_ERROR", issues: parsed.error.issues });
				return true;
			}
			const published = await releaseManager.publishRelease(parsed.data);
			sendJson(res, 201, { ok: true, data: published });
			return true;
		}

		sendJson(res, 405, { ok: false, error: "METHOD_NOT_ALLOWED" }, { allow: "GET, POST" });
		return true;
	}

	const killMatch = /^\/api\/control-plane\/releases\/([^/]+)\/kill-switch$/.exec(pathOnly);
	if (killMatch?.[1]) {
		if (req.method !== "POST") {
			sendJson(res, 405, { ok: false, error: "METHOD_NOT_ALLOWED" }, { allow: "POST" });
			return true;
		}
		if (!enforceAdminAuth(deps)) return true;
		const releaseId = killMatch[1];
		if (!UUID_RE.test(releaseId)) {
			sendJson(res, 400, { ok: false, error: "INVALID_UUID" });
			return true;
		}
		const rawText = await deps.readLimitedBodyText(req, 8 * 1024);
		const body: unknown = rawText ? JSON.parse(rawText) : {};
		const parsed = SetReleaseKillSwitchInputSchema.safeParse(body);
		if (!parsed.success) {
			sendJson(res, 400, { ok: false, error: "VALIDATION_ERROR", issues: parsed.error.issues });
			return true;
		}
		const updated = await releaseManager.setKillSwitch(releaseId, parsed.data);
		sendJson(res, 200, { ok: true, data: updated });
		return true;
	}

	return false;
}
