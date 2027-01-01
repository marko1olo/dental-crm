import crypto from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { listActiveOrganizationIds } from "../db/tenantIterator.js";
import { BoundedTtlMap } from "../lib/boundedTtlMap.js";
import { timingSafeSecretEqual } from "../utils/timingSafeSecretEqual.js";

/**
 * SSOT machine-to-machine HMAC-SHA256 authentication for Warm LAN Standby
 * (`GET /api/backup/*` and `POST /api/network/lan-standby/{register,heartbeat,promote}`).
 *
 * Separate from `x-dente-standby-epoch` sent by legacy `warmStandbySyncDaemon.cjs`,
 * so detection inspects ONLY the four explicit HMAC headers below.
 */

export const STANDBY_HMAC_SECRET_ENV = "DENTE_WARM_STANDBY_HMAC_SECRET";
export const STANDBY_PULL_TOKEN_ENV = "DENTE_WARM_STANDBY_PULL_TOKEN";
export const STANDBY_REQUIRE_HMAC_ENV = "DENTE_WARM_STANDBY_REQUIRE_HMAC";
export const STANDBY_ORG_ID_ENV = "DENTE_WARM_STANDBY_ORGANIZATION_ID";

export const STANDBY_NODE_ID_HEADER = "x-dente-standby-node-id";
export const STANDBY_TIMESTAMP_HEADER = "x-dente-standby-timestamp";
export const STANDBY_NONCE_HEADER = "x-dente-standby-nonce";
export const STANDBY_SIGNATURE_HEADER = "x-dente-standby-signature";

export const MIN_STANDBY_SECRET_LENGTH = 24;
export const MAX_STANDBY_CLOCK_SKEW_SECONDS = 60;
export const STANDBY_NONCE_TTL_MS = 180_000;
export const STANDBY_NONCE_MAX_ENTRIES = 4096;

const NODE_ID_RE = /^[a-zA-Z0-9._-]{2,128}$/;
const NONCE_RE = /^[a-zA-Z0-9._-]{8,128}$/;
const TIMESTAMP_RE = /^\d{9,12}$/;
const SIGNATURE_RE = /^sha256=([A-Za-z0-9_-]{43})$/;
const EMPTY_SHA256_HEX = crypto.createHash("sha256").update(Buffer.alloc(0)).digest("hex");

const standbyNonceReplayCache = new BoundedTtlMap<string, true>({
	maxEntries: STANDBY_NONCE_MAX_ENTRIES,
	ttlMs: STANDBY_NONCE_TTL_MS,
	touchOnGet: false,
});

export function clearStandbyHmacReplayCacheForTest(): void {
	standbyNonceReplayCache.clear();
}

export interface StandbyAuthFailure {
	readonly ok: false;
	readonly statusCode: number;
	readonly code: string;
	readonly message: string;
}

export interface StandbyHmacSuccess {
	readonly ok: true;
	readonly mode: "hmac";
	readonly nodeId: string;
	readonly timestampSec: number;
	readonly nonce: string;
	readonly organizationIdHeader: string | null;
}

export interface StandbyLegacyBearerSuccess {
	readonly ok: true;
	readonly mode: "legacy_bearer";
}

export type StandbyAuthResult =
	| StandbyHmacSuccess
	| StandbyLegacyBearerSuccess
	| StandbyAuthFailure;

export interface StandbyCanonicalParams {
	readonly method: string;
	readonly pathWithQuery: string;
	readonly organizationId?: string | null | undefined;
	readonly nodeId: string;
	readonly timestamp: string;
	readonly nonce: string;
	readonly bodySha256Hex: string;
}

export function buildStandbyCanonicalString(params: StandbyCanonicalParams): string {
	return [
		params.method.toUpperCase(),
		params.pathWithQuery,
		params.organizationId ?? "",
		params.nodeId,
		params.timestamp,
		params.nonce,
		params.bodySha256Hex,
	].join("\n");
}

export function computeStandbyBodySha256Hex(rawBody: string | Buffer | undefined): string {
	if (rawBody === undefined) {
		return EMPTY_SHA256_HEX;
	}
	return crypto.createHash("sha256").update(rawBody).digest("hex");
}

export function signStandbyRequest(params: {
	readonly secret: string;
	readonly method: string;
	readonly pathWithQuery: string;
	readonly organizationId?: string | null | undefined;
	readonly nodeId: string;
	readonly timestampSec: number;
	readonly nonce: string;
	readonly rawBody?: string | Buffer | undefined;
}): Record<string, string> {
	const timestamp = String(Math.trunc(params.timestampSec));
	const bodySha256Hex = computeStandbyBodySha256Hex(params.rawBody);
	const canonical = buildStandbyCanonicalString({
		method: params.method,
		pathWithQuery: params.pathWithQuery,
		organizationId: params.organizationId ?? "",
		nodeId: params.nodeId,
		timestamp,
		nonce: params.nonce,
		bodySha256Hex,
	});
	const digest = crypto
		.createHmac("sha256", params.secret)
		.update(canonical, "utf8")
		.digest("base64url");
	return {
		[STANDBY_NODE_ID_HEADER]: params.nodeId,
		[STANDBY_TIMESTAMP_HEADER]: timestamp,
		[STANDBY_NONCE_HEADER]: params.nonce,
		[STANDBY_SIGNATURE_HEADER]: `sha256=${digest}`,
		...(params.organizationId ? { "x-dente-organization-id": params.organizationId } : {}),
	};
}

function readSingleHeader(
	request: FastifyRequest,
	name: string,
): { readonly present: boolean; readonly value: string | null; readonly invalidArray: boolean } {
	const raw = request.headers[name];
	if (raw === undefined) {
		return { present: false, value: null, invalidArray: false };
	}
	if (Array.isArray(raw)) {
		return { present: true, value: null, invalidArray: true };
	}
	const trimmed = raw.trim();
	return { present: true, value: trimmed.length > 0 ? trimmed : null, invalidArray: false };
}

function readBearerToken(request: FastifyRequest): string | null {
	const auth = request.headers.authorization;
	if (!auth || typeof auth !== "string") return null;
	const trimmed = auth.trim();
	if (!trimmed.toLowerCase().startsWith("bearer ")) return null;
	const token = trimmed.slice(7).trim();
	return token.length > 0 ? token : null;
}

function isStrictHmacRequired(): boolean {
	const flag = (process.env[STANDBY_REQUIRE_HMAC_ENV] ?? "").trim().toLowerCase();
	return flag === "1" || flag === "true";
}

function configuredStandbyHmacSecret(): string {
	return (
		process.env[STANDBY_HMAC_SECRET_ENV]?.trim() ||
		process.env[STANDBY_PULL_TOKEN_ENV]?.trim() ||
		""
	);
}

/**
 * Returns true if any of the 4 explicit HMAC headers is present on the request.
 * Intentionally ignores `x-dente-standby-epoch` used by legacy pull daemons.
 */
export function hasStandbyHmacHeaders(request: FastifyRequest): boolean {
	return (
		request.headers[STANDBY_NODE_ID_HEADER] !== undefined ||
		request.headers[STANDBY_TIMESTAMP_HEADER] !== undefined ||
		request.headers[STANDBY_NONCE_HEADER] !== undefined ||
		request.headers[STANDBY_SIGNATURE_HEADER] !== undefined
	);
}

/**
 * Verifies HMAC-SHA256 machine signature, timestamp window (±60s), and single-use nonce replay guard.
 * Nonce is recorded strictly AFTER signature verification passes so forged requests cannot poison valid nonces.
 */
export function verifyStandbyHmacRequest(
	request: FastifyRequest,
	nowMs = Date.now(),
): StandbyHmacSuccess | StandbyAuthFailure {
	const nodeIdHeader = readSingleHeader(request, STANDBY_NODE_ID_HEADER);
	const tsHeader = readSingleHeader(request, STANDBY_TIMESTAMP_HEADER);
	const nonceHeader = readSingleHeader(request, STANDBY_NONCE_HEADER);
	const sigHeader = readSingleHeader(request, STANDBY_SIGNATURE_HEADER);

	if (
		nodeIdHeader.invalidArray ||
		tsHeader.invalidArray ||
		nonceHeader.invalidArray ||
		sigHeader.invalidArray
	) {
		return {
			ok: false,
			statusCode: 401,
			code: "STANDBY_HMAC_HEADERS_INVALID",
			message: "Заголовки подписи резервного узла не должны дублироваться.",
		};
	}

	const nodeId = nodeIdHeader.value;
	const timestamp = tsHeader.value;
	const nonce = nonceHeader.value;
	const signature = sigHeader.value;

	if (!nodeId || !timestamp || !nonce || !signature) {
		return {
			ok: false,
			statusCode: 401,
			code: "STANDBY_HMAC_HEADERS_MISSING",
			message: "Переданы не все обязательные заголовки подписи резервного узла.",
		};
	}

	const sigMatch = SIGNATURE_RE.exec(signature);
	if (
		!NODE_ID_RE.test(nodeId) ||
		!NONCE_RE.test(nonce) ||
		!TIMESTAMP_RE.test(timestamp) ||
		!sigMatch ||
		!sigMatch[1]
	) {
		return {
			ok: false,
			statusCode: 401,
			code: "STANDBY_HMAC_HEADERS_INVALID",
			message: "Неверный формат заголовков подписи резервного узла.",
		};
	}

	const timestampSec = Number.parseInt(timestamp, 10);
	const nowSec = Math.floor(nowMs / 1000);
	if (
		!Number.isSafeInteger(timestampSec) ||
		Math.abs(nowSec - timestampSec) > MAX_STANDBY_CLOCK_SKEW_SECONDS
	) {
		return {
			ok: false,
			statusCode: 401,
			code: "STANDBY_TIMESTAMP_EXPIRED",
			message: "Метка времени запроса резервного узла вышла за допустимое окно ±60 секунд.",
		};
	}

	const secret = configuredStandbyHmacSecret();
	if (secret.length < MIN_STANDBY_SECRET_LENGTH) {
		return {
			ok: false,
			statusCode: 503,
			code: "STANDBY_HMAC_DISABLED",
			message: "Секрет подписи резервных узлов не настроен (fail closed).",
		};
	}

	const methodUpper = request.method.toUpperCase();
	let bodySha256Hex = EMPTY_SHA256_HEX;
	if (methodUpper !== "GET" && methodUpper !== "HEAD") {
		const rawBody = request.rawBody;
		if (typeof rawBody !== "string" && !Buffer.isBuffer(rawBody)) {
			return {
				ok: false,
				statusCode: 401,
				code: "STANDBY_RAW_BODY_MISSING",
				message: "Не удалось проверить подпись тела запроса резервного узла.",
			};
		}
		bodySha256Hex = computeStandbyBodySha256Hex(rawBody);
	}

	const orgHeaderState = readSingleHeader(request, "x-dente-organization-id");
	if (orgHeaderState.invalidArray) {
		return {
			ok: false,
			statusCode: 401,
			code: "STANDBY_HMAC_HEADERS_INVALID",
			message: "Заголовок x-dente-organization-id не должен дублироваться.",
		};
	}
	const orgHeaderValue = orgHeaderState.value;

	const rawUrl = request.url.split("#")[0] ?? "/";
	const pathWithQuery = rawUrl.startsWith("/") ? rawUrl : `/${rawUrl}`;

	const canonical = buildStandbyCanonicalString({
		method: methodUpper,
		pathWithQuery,
		organizationId: orgHeaderValue ?? "",
		nodeId,
		timestamp,
		nonce,
		bodySha256Hex,
	});
	const expectedDigestB64Url = crypto
		.createHmac("sha256", secret)
		.update(canonical, "utf8")
		.digest("base64url");

	const providedBuf = Buffer.from(sigMatch[1], "utf8");
	const expectedBuf = Buffer.from(expectedDigestB64Url, "utf8");
	if (
		providedBuf.length !== expectedBuf.length ||
		!crypto.timingSafeEqual(providedBuf, expectedBuf)
	) {
		return {
			ok: false,
			statusCode: 401,
			code: "STANDBY_SIGNATURE_INVALID",
			message: "Неверная HMAC-SHA256 подпись запроса резервного узла.",
		};
	}

	const replayKey = `${nodeId}:${nonce}`;
	if (standbyNonceReplayCache.has(replayKey)) {
		return {
			ok: false,
			statusCode: 409,
			code: "STANDBY_REPLAY",
			message: "Повторное использование одноразового nonce отклонено.",
		};
	}
	standbyNonceReplayCache.set(replayKey, true);

	return {
		ok: true,
		mode: "hmac",
		nodeId,
		timestampSec,
		nonce,
		organizationIdHeader: orgHeaderValue,
	};
}

/**
 * Dual-mode machine auth for DR pull endpoints (`/api/backup/*`):
 * - If any HMAC header is present, verifies strict HMAC-SHA256 (never falls back to Bearer).
 * - Otherwise accepts legacy `Bearer DENTE_WARM_STANDBY_PULL_TOKEN` unless
 *   `DENTE_WARM_STANDBY_REQUIRE_HMAC=1` disables legacy mode.
 */
export function authorizeStandbyMachineRequest(
	request: FastifyRequest,
	options: { readonly allowLegacyBearer?: boolean | undefined; readonly nowMs?: number | undefined } = {},
): StandbyAuthResult {
	if (hasStandbyHmacHeaders(request)) {
		return verifyStandbyHmacRequest(request, options.nowMs);
	}

	if (options.allowLegacyBearer === false) {
		return {
			ok: false,
			statusCode: 401,
			code: "STANDBY_HMAC_REQUIRED",
			message: "Для этого запроса требуется HMAC-SHA256 подпись резервного узла.",
		};
	}

	if (isStrictHmacRequired()) {
		return {
			ok: false,
			statusCode: 401,
			code: "STANDBY_HMAC_REQUIRED",
			message: "Включён строгий режим HMAC для резервных узлов — Bearer-токен отключён.",
		};
	}

	const configuredToken = process.env[STANDBY_PULL_TOKEN_ENV]?.trim() ?? "";
	if (configuredToken.length < MIN_STANDBY_SECRET_LENGTH) {
		return {
			ok: false,
			statusCode: 503,
			code: "STANDBY_PULL_DISABLED",
			message: "Standby pull-токен не настроен — DR-поток отключён (fail closed).",
		};
	}
	if (!timingSafeSecretEqual(readBearerToken(request), configuredToken)) {
		return {
			ok: false,
			statusCode: 401,
			code: "STANDBY_PULL_UNAUTHORIZED",
			message: "Неверный системный токен standby.",
		};
	}
	return { ok: true, mode: "legacy_bearer" };
}

/**
 * Resolves the tenant organizationId for a verified machine standby request.
 * Never allows `x-dente-organization-id` to switch away from the pinned or sole active org.
 */
export async function resolveStandbyOrganizationId(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<string | null> {
	const headerRaw = request.headers["x-dente-organization-id"];
	const headerOrg =
		typeof headerRaw === "string" && z.string().uuid().safeParse(headerRaw.trim()).success
			? headerRaw.trim()
			: null;

	const pinnedOrgRaw = process.env[STANDBY_ORG_ID_ENV]?.trim() ?? "";
	if (pinnedOrgRaw) {
		const pinnedParsed = z.string().uuid().safeParse(pinnedOrgRaw);
		if (!pinnedParsed.success) {
			await reply.code(503).send({
				ok: false,
				error: "STANDBY_ORG_MISCONFIGURED",
				message: "Некорректный идентификатор организации в настройке резервного узла.",
			});
			return null;
		}
		if (headerOrg && headerOrg !== pinnedParsed.data) {
			await reply.code(403).send({
				ok: false,
				error: "STANDBY_ORG_MISMATCH",
				message: "Запрошенная организация не совпадает с привязанным тенантом standby.",
			});
			return null;
		}
		return pinnedParsed.data;
	}

	const activeIds = await listActiveOrganizationIds(2);
	const singleActiveId = activeIds.length === 1 ? activeIds[0] : undefined;
	if (singleActiveId) {
		if (headerOrg && headerOrg !== singleActiveId) {
			await reply.code(403).send({
				ok: false,
				error: "STANDBY_ORG_MISMATCH",
				message: "Запрошенная организация не совпадает с активным тенантом узла.",
			});
			return null;
		}
		return singleActiveId;
	}
	if (activeIds.length === 0) {
		await reply.code(503).send({
			ok: false,
			error: "NO_ACTIVE_ORGANIZATION",
			message: "Нет активной организации для DR-операции.",
		});
		return null;
	}
	await reply.code(409).send({
		ok: false,
		error: "ORG_AMBIGUOUS",
		message:
			"Несколько активных организаций — задайте DENTE_WARM_STANDBY_ORGANIZATION_ID на основном узле.",
	});
	return null;
}
