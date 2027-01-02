import * as crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import {
	buildCanonicalLanHttpsOrigin,
	CANONICAL_LAN_HTTPS_PORT,
	deriveClinicHexId,
	isValidSixDigitLanPin,
	timingSafeStringEqual,
} from "@dental/shared";
import {
	definePublicRoute,
	defineStreamRoute,
} from "../../core/routeFactories.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { users } from "../../db/schema.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { getRequestIdentity } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import {
	getLanServerDiscoveryMetadata,
	getPublicLanDiscoverySummary,
} from "../../services/lanDiscoveryService.js";
import { signToken, verifyToken } from "../../utils/cryptoHelper.js";
import {
	resolveLanCaCertificateMaterial,
	resolveLanLeafCertificateHealth,
} from "./lanCaRoutes.js";

export const lanReadAuthOptions = {
	allowClinicTokenWithoutStaff: true,
} as const;

export const lanAdminWriteAuthOptions = {
	requireStaffToken: true,
} as const;

export const lanAuthOptions = lanReadAuthOptions;

export const lanReadPermission = {
	anyOf: [
		"workstation.read" as const,
		"clinical.read" as const,
		"schedule.read" as const,
		"settings.read" as const,
	],
};

export const lanWritePermission = {
	anyOf: [
		"workstation.write" as const,
		"clinical.write" as const,
		"schedule.write" as const,
		"settings.write" as const,
	],
};

const pairRoleSchema = z.enum(["doctor", "assistant"]);

const generatePairSchema = z
	.object({
		role: pairRoleSchema.default("doctor"),
		organizationId: z.string().uuid().optional(),
		staffUserId: z.string().uuid().optional(),
		targetIp: z.string().ip({ version: "v4" }).optional(),
	})
	.strict();

const verifyPairSchema = z
	.object({
		token: z.string().min(1),
		pin: z.string().min(1),
		deviceName: z.string().trim().max(120).optional(),
		deviceFingerprint: z.string().trim().min(4).max(200).optional(),
	})
	.strict();

const lanPairingPayloadSchema = z
	.object({
		type: z.literal("dente_lan_pairing"),
		role: z.enum(["doctor", "assistant"]).default("doctor"),
		organizationId: z.string(),
		staffUserId: z.string().optional(),
		serverId: z.string().optional(),
		nonce: z.string(),
		pin: z.string().optional(),
		issuedAt: z.number().optional(),
	})
	.strict();

export interface LanPairingPayload {
	type: "dente_lan_pairing";
	role: "doctor" | "assistant";
	organizationId: string;
	staffUserId?: string | undefined;
	serverId: string;
	nonce: string;
	pin: string;
	issuedAt: number;
}

export interface ActivePairingNonceEntry {
	nonce: string;
	role: "doctor" | "assistant";
	organizationId: string;
	staffUserId?: string | undefined;
	pin: string;
	failedPinAttempts: number;
	expiresAt: number;
}

const DEFAULT_PAIRING_TTL_SECONDS = 15 * 60; // 15 minutes fresh pairing window
const MAX_PAIRING_NONCE_PIN_FAILURES = 10;
const AUTO_JOIN_ROUTE_MAX_FAILURES = 5;
const AUTO_JOIN_TOKEN_MAX_FAILURES = 30;
const AUTO_JOIN_ROUTE_WINDOW_MS = 5 * 60 * 1000;

const PAIRING_DELEGATE_ALLOWED_ROLES = new Set([
	"owner",
	"admin",
	"senior_admin",
	"head_doctor",
]);

interface AutoJoinRouteRateLimitEntry {
	failedAttempts: number;
	lastFailedAt: number;
	lockedUntil: number;
}

const activePairingNonces = new BoundedTtlMap<string, ActivePairingNonceEntry>({
	maxEntries: 1024,
	ttlMs: DEFAULT_PAIRING_TTL_SECONDS * 1000,
});
const usedPairingNonces = new BoundedTtlMap<string, true>({
	maxEntries: 4096,
	ttlMs: DEFAULT_PAIRING_TTL_SECONDS * 1000,
});
const autoJoinRouteRateLimits = new BoundedTtlMap<string, AutoJoinRouteRateLimitEntry>({
	maxEntries: 2048,
	ttlMs: AUTO_JOIN_ROUTE_WINDOW_MS * 2,
});
const autoJoinTokenRateLimits = new BoundedTtlMap<string, AutoJoinRouteRateLimitEntry>({
	maxEntries: 2048,
	ttlMs: AUTO_JOIN_ROUTE_WINDOW_MS * 2,
});

function hashRateLimitTokenKey(rawToken: string | undefined): string | null {
	if (!rawToken) return null;
	const clean = rawToken.trim();
	if (!clean) return null;
	return crypto.createHash("sha256").update(clean.slice(0, 512)).digest("hex");
}

export function isPrivateOrLoopbackIp(rawIp: string): boolean {
	const ip = rawIp.trim().replace(/^::ffff:/i, "");
	if (!ip || ip === "127.0.0.1" || ip === "::1" || ip === "localhost") {
		return true;
	}
	if (
		ip.startsWith("127.") ||
		ip.startsWith("10.") ||
		ip.startsWith("192.168.") ||
		ip.startsWith("169.254.")
	) {
		return true;
	}
	if (ip.startsWith("172.")) {
		const secondOctet = Number.parseInt(ip.split(".")[1] ?? "", 10);
		if (!Number.isNaN(secondOctet) && secondOctet >= 16 && secondOctet <= 31) {
			return true;
		}
	}
	const lower = ip.toLowerCase();
	return lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80:");
}

export function checkAutoJoinRouteRateLimit(
	clientIp: string,
	rawTokenKey?: string,
): { locked: boolean; retryAfterSeconds?: number | undefined } {
	const now = Date.now();
	const tokenHash = hashRateLimitTokenKey(rawTokenKey);
	if (tokenHash) {
		const tokenEntry = autoJoinTokenRateLimits.get(tokenHash);
		if (tokenEntry) {
			if (tokenEntry.lockedUntil > now) {
				return {
					locked: true,
					retryAfterSeconds: Math.max(1, Math.ceil((tokenEntry.lockedUntil - now) / 1000)),
				};
			}
			if (now - tokenEntry.lastFailedAt > AUTO_JOIN_ROUTE_WINDOW_MS) {
				autoJoinTokenRateLimits.delete(tokenHash);
			}
		}
	}
	const entry = autoJoinRouteRateLimits.get(clientIp);
	if (!entry) return { locked: false };
	if (entry.lockedUntil > now) {
		return {
			locked: true,
			retryAfterSeconds: Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000)),
		};
	}
	if (now - entry.lastFailedAt > AUTO_JOIN_ROUTE_WINDOW_MS) {
		autoJoinRouteRateLimits.delete(clientIp);
	}
	return { locked: false };
}

export function recordAutoJoinRouteFailure(
	clientIp: string,
	rawTokenKey?: string,
): { locked: boolean; retryAfterSeconds?: number | undefined } {
	const now = Date.now();
	let tokenLocked = false;
	const tokenHash = hashRateLimitTokenKey(rawTokenKey);
	if (tokenHash) {
		let tokenEntry = autoJoinTokenRateLimits.get(tokenHash);
		if (
			!tokenEntry ||
			(tokenEntry.lockedUntil <= now && now - tokenEntry.lastFailedAt > AUTO_JOIN_ROUTE_WINDOW_MS)
		) {
			tokenEntry = { failedAttempts: 0, lastFailedAt: now, lockedUntil: 0 };
			autoJoinTokenRateLimits.set(tokenHash, tokenEntry);
		}
		tokenEntry.failedAttempts += 1;
		tokenEntry.lastFailedAt = now;
		if (tokenEntry.failedAttempts >= AUTO_JOIN_TOKEN_MAX_FAILURES) {
			tokenEntry.lockedUntil = now + AUTO_JOIN_ROUTE_WINDOW_MS;
			tokenLocked = true;
		}
	}
	let entry = autoJoinRouteRateLimits.get(clientIp);
	if (
		!entry ||
		(entry.lockedUntil <= now && now - entry.lastFailedAt > AUTO_JOIN_ROUTE_WINDOW_MS)
	) {
		entry = { failedAttempts: 0, lastFailedAt: now, lockedUntil: 0 };
		autoJoinRouteRateLimits.set(clientIp, entry);
	}
	entry.failedAttempts++;
	entry.lastFailedAt = now;
	if (entry.failedAttempts >= AUTO_JOIN_ROUTE_MAX_FAILURES) {
		entry.lockedUntil = now + AUTO_JOIN_ROUTE_WINDOW_MS;
		return {
			locked: true,
			retryAfterSeconds: Math.ceil(AUTO_JOIN_ROUTE_WINDOW_MS / 1000),
		};
	}
	if (tokenLocked) {
		return {
			locked: true,
			retryAfterSeconds: Math.ceil(AUTO_JOIN_ROUTE_WINDOW_MS / 1000),
		};
	}
	return { locked: false };
}

export function resetAutoJoinRouteRateLimit(clientIp: string): void {
	autoJoinRouteRateLimits.delete(clientIp);
}

export function clearAutoJoinRateLimitsForTest(): void {
	autoJoinRouteRateLimits.clear();
	autoJoinTokenRateLimits.clear();
}

export function purgeExpiredPairingNonces(): void {
	activePairingNonces.pruneExpired();
	usedPairingNonces.pruneExpired();
	autoJoinRouteRateLimits.pruneExpired();
	autoJoinTokenRateLimits.pruneExpired();
}

export function getActivePairingNoncesCount(): number {
	return activePairingNonces.size;
}

export function clearPairingNoncesForTest(): void {
	activePairingNonces.clear();
	usedPairingNonces.clear();
	autoJoinRouteRateLimits.clear();
	autoJoinTokenRateLimits.clear();
}

export function hasActivePairingNonceForOrg(organizationId: string): boolean {
	purgeExpiredPairingNonces();
	const now = Date.now();
	for (const entry of activePairingNonces.values()) {
		if (entry.organizationId === organizationId && entry.expiresAt > now) {
			return true;
		}
	}
	return false;
}

export function findActivePairingEntryByPin(
	rawPin: string,
	organizationId?: string,
): ActivePairingNonceEntry | null {
	purgeExpiredPairingNonces();
	const clean = rawPin.trim();
	if (!isValidSixDigitLanPin(clean)) return null;
	const now = Date.now();
	let matched: ActivePairingNonceEntry | null = null;
	for (const entry of activePairingNonces.values()) {
		if (entry.expiresAt <= now) continue;
		if (organizationId && entry.organizationId !== organizationId) continue;
		if (timingSafeStringEqual(clean, entry.pin)) {
			if (matched && matched.organizationId !== entry.organizationId) {
				return null;
			}
			matched = entry;
		}
	}
	return matched;
}

export function consumeActivePairingEntry(nonce: string): void {
	activePairingNonces.delete(nonce);
	usedPairingNonces.set(nonce, true);
}

function createPairingTokenRecord(options: {
	role: "doctor" | "assistant";
	organizationId: string;
	staffUserId?: string | undefined;
	serverId: string;
	targetIp: string;
	httpsPort?: number | undefined;
}): {
	token: string;
	url: string;
	lanHttpsOrigin: string;
	lanMdnsOrigin: string;
	clinicHexId: string;
	pin: string;
	nonce: string;
	expiresInSeconds: number;
	expiresAt: string;
} {
	purgeExpiredPairingNonces();
	const nonce = crypto.randomUUID();
	// Unified 6-digit PIN across /api/network/pair/* and /api/network/mesh/auto-join/* (HYB-02)
	const pin = crypto.randomInt(100000, 1000000).toString();
	const expiresAtMs = Date.now() + DEFAULT_PAIRING_TTL_SECONDS * 1000;

	activePairingNonces.set(nonce, {
		nonce,
		role: options.role,
		organizationId: options.organizationId,
		staffUserId: options.staffUserId,
		pin,
		failedPinAttempts: 0,
		expiresAt: expiresAtMs,
	});

	const clinicHexId = deriveClinicHexId(options.organizationId);
	const httpsPort = options.httpsPort ?? CANONICAL_LAN_HTTPS_PORT;
	const lanMdnsOrigin = buildCanonicalLanHttpsOrigin({
		port: httpsPort,
		preferLocalMdns: true,
	});
	const lanHttpsOrigin = buildCanonicalLanHttpsOrigin({
		ip: options.targetIp,
		clinicHexId,
		port: httpsPort,
		preferLocalMdns: options.targetIp === "127.0.0.1",
	});

	// Compact pairing token: 128-bit CSPRNG UUID nonce stored in server memory.
	// Credentials sit in #fragment so pair/pin never appear in HTTP request logs or Referer headers.
	const token = nonce;
	const url = `${lanHttpsOrigin}/#pair=${encodeURIComponent(token)}&role=${options.role}&pin=${pin}`;

	return {
		token,
		url,
		lanHttpsOrigin,
		lanMdnsOrigin,
		clinicHexId,
		pin,
		nonce,
		expiresInSeconds: DEFAULT_PAIRING_TTL_SECONDS,
		expiresAt: new Date(expiresAtMs).toISOString(),
	};
}

/**
 * Registers LAN info, QR pairing generation/verification, and ping heartbeat routes.
 */
export function registerLanInfoAndPairingRoutes(app: FastifyInstance): void {
	const handleLanInfo = async ({
		request,
		reply,
	}: {
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		const identity = getRequestIdentity(request);
		const isAuthenticated = identity.verified && Boolean(identity.organizationId);
		const caMaterial = await resolveLanCaCertificateMaterial();
		const caFingerprintSha256 =
			caMaterial?.fingerprintSha256 ??
			(process.env.DENTE_LAN_CA_FINGERPRINT?.trim() || null);

		const hotspotGuide = {
			title: "Включение мобильной точки доступа Windows (Hotspot)",
			apIsolationWarning:
				"Если планшет врача или ассистента подключен к Wi-Fi клиники, но страница не открывается, на роутере включена изоляция клиентов (AP Isolation / Station Separation).",
			solution:
				"Включите мобильную точку доступа прямо на компьютере сервера клиники, чтобы планшеты подключались напрямую без ограничений роутера.",
			steps: [
				{
					step: 1,
					title: "Параметры мобильного хот-спота",
					description:
						"Нажмите Win+I → 'Сеть и Интернет' → 'Мобильный хот-спот' (или запустите 'ms-settings:network-mobilehotspot').",
					command: "ms-settings:network-mobilehotspot",
				},
				{
					step: 2,
					title: "Включить раздачу Wi-Fi",
					description:
						"Включите тумблер 'Поделиться моим сетевым подключением'. Имя Wi-Fi сети и пароль отобразятся на экране.",
				},
				{
					step: 3,
					title: "Подключить планшет к хот-споту",
					description:
						"На iPad или планшете выберите Wi-Fi сеть компьютера сервера, введите пароль и отсканируйте обновленный QR-код.",
				},
			],
		};

		// Unauthenticated guests receive ONLY public discovery summary (no hostname, MACs, or NIC topology).
		if (!isAuthenticated || !identity.organizationId) {
			const publicSummary = getPublicLanDiscoverySummary();
			const leafHealth = await resolveLanLeafCertificateHealth(
				publicSummary.primaryIp,
				caMaterial?.sourcePath ?? null,
			);
			return reply.send({
				ok: true,
				serverName: publicSummary.serverName,
				serverId: publicSummary.serverId,
				clinicHexId: publicSummary.clinicHexId,
				primaryIp: publicSummary.primaryIp,
				lanAddresses: [],
				apiPort: publicSummary.apiPort,
				webPort: publicSummary.webPort,
				httpsPort: publicSummary.httpsPort,
				lanHttpsOrigin: publicSummary.lanHttpsOrigin,
				lanMdnsOrigin: publicSummary.lanMdnsOrigin,
				caConfigured: Boolean(caMaterial || caFingerprintSha256),
				caFingerprintSha256,
				caValidTo: caMaterial?.validTo ?? null,
				caDaysRemaining: caMaterial?.daysRemaining ?? null,
				caIsExpired: caMaterial?.isExpired ?? false,
				leafConfigured: leafHealth.leafConfigured,
				leafValidTo: leafHealth.leafValidTo,
				leafDaysRemaining: leafHealth.leafDaysRemaining,
				leafIsExpired: leafHealth.leafIsExpired,
				leafCoversPrimaryIp: leafHealth.leafCoversPrimaryIp,
				interfaces: [],
				requiresAuth: true,
				pairingToken: null,
				pairingUrl: null,
				pairingPin: null,
				pairingRole: null,
				pairingExpiresInSeconds: null,
				pairingExpiresAt: null,
				hotspotGuide,
			});
		}

		const metadata = getLanServerDiscoveryMetadata();
		const rankedInterfaces = metadata.interfaces;
		const activeLanAddresses = metadata.lanAddresses;
		const primaryIp = metadata.primaryIp;
		const leafHealth = await resolveLanLeafCertificateHealth(
			primaryIp,
			caMaterial?.sourcePath ?? null,
		);
		const clinicHexId = deriveClinicHexId(identity.organizationId);
		const lanMdnsOrigin = buildCanonicalLanHttpsOrigin({
			port: metadata.httpsPort,
			preferLocalMdns: true,
		});
		const lanHttpsOrigin = buildCanonicalLanHttpsOrigin({
			ip: primaryIp,
			clinicHexId,
			port: metadata.httpsPort,
			preferLocalMdns: primaryIp === "127.0.0.1",
		});

		// Security: GET /api/network/lan-info MUST NOT mint pairing tokens/PINs.
		// Clients explicitly request pairing credentials via POST /api/network/pair/generate.
		return reply.send({
			ok: true,
			serverName: metadata.serverName,
			serverId: metadata.serverId,
			clinicHexId,
			hostname: metadata.hostname,
			primaryIp,
			lanAddresses: activeLanAddresses,
			apiPort: metadata.apiPort,
			webPort: metadata.webPort,
			httpsPort: metadata.httpsPort,
			lanHttpsOrigin,
			lanMdnsOrigin,
			caConfigured: Boolean(caMaterial || caFingerprintSha256),
			caFingerprintSha256,
			caValidTo: caMaterial?.validTo ?? null,
			caDaysRemaining: caMaterial?.daysRemaining ?? null,
			caIsExpired: caMaterial?.isExpired ?? false,
			leafConfigured: leafHealth.leafConfigured,
			leafValidTo: leafHealth.leafValidTo,
			leafDaysRemaining: leafHealth.leafDaysRemaining,
			leafIsExpired: leafHealth.leafIsExpired,
			leafCoversPrimaryIp: leafHealth.leafCoversPrimaryIp,
			interfaces: rankedInterfaces,
			requiresAuth: false,
			pairingToken: null,
			pairingUrl: null,
			pairingPin: null,
			pairingRole: null,
			pairingExpiresInSeconds: null,
			pairingExpiresAt: null,
			hotspotGuide,
		});
	};

	definePublicRoute(app, {
		method: "GET",
		path: "/api/network/lan-info",
		handler: handleLanInfo,
	});

	const handlePairGenerate = async ({
		request,
		reply,
	}: {
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		const identity = getRequestIdentity(request);
		if (!identity.verified || !identity.organizationId) {
			return reply.code(401).send({
				error: "Unauthorized",
				message: "Для генерации QR-кода сопряжения требуется авторизованная сессия клиники.",
			});
		}

		const parseRes = generatePairSchema.safeParse(request.body);
		if (!parseRes.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректные параметры генерации QR-кода сопряжения.",
				details: parseRes.error.format(),
			});
		}

		const { role, organizationId: bodyOrgId, staffUserId, targetIp } = parseRes.data;
		if (bodyOrgId && bodyOrgId !== identity.organizationId) {
			return reply.code(403).send({
				error: "Forbidden",
				message: "Переданный organizationId не соответствует текущей организации клиники.",
			});
		}
		if (staffUserId) {
			if (!identity.userId) {
				return reply.code(403).send({
					error: "StaffAuthRequired",
					message: "Для выпуска QR-кода от имени сотрудника требуется вход сотрудника.",
				});
			}
			const callerRole = (identity.role ?? "").toLowerCase();
			if (
				staffUserId !== identity.userId &&
				!PAIRING_DELEGATE_ALLOWED_ROLES.has(callerRole)
			) {
				return reply.code(403).send({
					error: "Forbidden",
					message: "Недостаточно прав для выпуска QR-кода сопряжения для другого сотрудника.",
				});
			}
		}
		const metadata = getLanServerDiscoveryMetadata();
		const activeLanAddresses = metadata.lanAddresses;

		if (targetIp && !activeLanAddresses.includes(targetIp) && targetIp !== "127.0.0.1") {
			return reply.code(400).send({
				error: "InvalidTargetIp",
				message: `IP-адрес ${targetIp} не принадлежит сетевым интерфейсам сервера клиники. Допустимые адреса: ${activeLanAddresses.join(", ")}`,
			});
		}

		const selectedIp = targetIp || metadata.primaryIp;
		const pairingInfo = createPairingTokenRecord({
			role,
			organizationId: identity.organizationId,
			staffUserId: staffUserId || (identity.userId ?? undefined),
			serverId: metadata.serverId,
			targetIp: selectedIp,
			httpsPort: metadata.httpsPort,
		});

		return reply.send({
			ok: true,
			role,
			pairingToken: pairingInfo.token,
			pairingUrl: pairingInfo.url,
			pairingPin: pairingInfo.pin,
			lanHttpsOrigin: pairingInfo.lanHttpsOrigin,
			lanMdnsOrigin: pairingInfo.lanMdnsOrigin,
			clinicHexId: pairingInfo.clinicHexId,
			primaryIp: selectedIp,
			webPort: metadata.webPort,
			httpsPort: metadata.httpsPort,
			expiresInSeconds: pairingInfo.expiresInSeconds,
			expiresAt: pairingInfo.expiresAt,
		});
	};

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/network/pair/generate",
		permission: lanWritePermission,
		authOptions: lanAdminWriteAuthOptions,
		handler: handlePairGenerate,
	});

	definePublicRoute(app, {
		method: "POST",
		path: "/api/network/pair/verify",
		handler: async ({ request, reply }) => {
			const clientIp = request.ip || "127.0.0.1";
			const identity = getRequestIdentity(request);
			if (!identity.verified && !isPrivateOrLoopbackIp(clientIp)) {
				return reply.code(403).send({
					ok: false,
					error: "Forbidden",
					message:
						"Подтверждение QR-кода сопряжения доступно только из локальной сети клиники.",
				});
			}
			const rawBodyRecord =
				request.body && typeof request.body === "object" && !Array.isArray(request.body)
					? request.body
					: null;
			const rawTokenForLimit =
				rawBodyRecord && typeof Reflect.get(rawBodyRecord, "token") === "string"
					? String(Reflect.get(rawBodyRecord, "token"))
					: undefined;
			const preCheckLimit = checkAutoJoinRouteRateLimit(clientIp, rawTokenForLimit);
			if (preCheckLimit.locked) {
				const retryAfter = preCheckLimit.retryAfterSeconds ?? 300;
				reply.header("Retry-After", String(retryAfter));
				return reply.code(429).send({
					ok: false,
					error: "RATE_LIMITED",
					message: `Превышено количество попыток подключения. Повторите через ${retryAfter} сек.`,
					retryAfterSeconds: retryAfter,
				});
			}

			const rejectWithRateLimit = (statusCode: number, payload: Record<string, unknown>) => {
				const failLimit = recordAutoJoinRouteFailure(clientIp, rawTokenForLimit);
				if (failLimit.locked) {
					const retryAfter = failLimit.retryAfterSeconds ?? 300;
					reply.header("Retry-After", String(retryAfter));
					return reply.code(429).send({
						ok: false,
						error: "RATE_LIMITED",
						message: `Превышено количество попыток подключения. Повторите через ${retryAfter} сек.`,
						retryAfterSeconds: retryAfter,
					});
				}
				return reply.code(statusCode).send(payload);
			};

			const parseRes = verifyPairSchema.safeParse(request.body);
			if (!parseRes.success) {
				return rejectWithRateLimit(400, {
					error: "ValidationError",
					message: "Токен сопряжения обязателен.",
				});
			}

			const { token, pin, deviceName, deviceFingerprint } = parseRes.data;
			purgeExpiredPairingNonces();

			if (usedPairingNonces.has(token)) {
				return rejectWithRateLimit(401, {
					error: "PairingTokenExpiredOrUsed",
					message:
						"Этот QR-код уже использован или его срок действия истёк. Обновите QR-код на главном компьютере.",
				});
			}

			let nonce = "";
			let orgId = "";
			let role: "doctor" | "assistant" = "doctor";
			let staffUserId: string | undefined = undefined;

			// 1. Direct high-entropy nonce lookup
			const directEntry = activePairingNonces.get(token);
			if (directEntry) {
				nonce = directEntry.nonce;
				orgId = directEntry.organizationId;
				role = directEntry.role;
				staffUserId = directEntry.staffUserId;
			} else {
				// 2. Fallback to signed JWT pairing payload
				const verified = verifyToken(token, authTokenSecret());
				const parsedPayload = lanPairingPayloadSchema.safeParse(verified);
				if (parsedPayload.success) {
					nonce = parsedPayload.data.nonce;
					orgId = parsedPayload.data.organizationId;
					role = parsedPayload.data.role;
					staffUserId = parsedPayload.data.staffUserId;
				}
			}

			if (nonce && usedPairingNonces.has(nonce)) {
				return rejectWithRateLimit(401, {
					error: "PairingTokenExpiredOrUsed",
					message:
						"Этот QR-код уже использован или его срок действия истёк. Обновите QR-код на главном компьютере.",
				});
			}

			if (!nonce || !orgId) {
				return rejectWithRateLimit(401, {
					error: "InvalidPairingToken",
					message:
						"Недействительный или просроченный QR-код сопряжения. Обновите QR-код на главном компьютере.",
				});
			}

			// Anti-Replay: Verify single-use nonce exists and has not expired
			const nonceEntry = activePairingNonces.get(nonce);
			if (!nonceEntry || nonceEntry.expiresAt <= Date.now()) {
				if (nonceEntry) activePairingNonces.delete(nonce);
				usedPairingNonces.set(nonce, true);
				return rejectWithRateLimit(401, {
					error: "PairingTokenExpiredOrUsed",
					message:
						"Этот QR-код уже использован или его срок действия истёк. Обновите QR-код на главном компьютере.",
				});
			}

			// Mandatory 6-digit PIN verification (prevents pairing token-only bypass)
			const cleanPin = pin.trim();
			if (!isValidSixDigitLanPin(cleanPin) || !timingSafeStringEqual(cleanPin, nonceEntry.pin)) {
				nonceEntry.failedPinAttempts += 1;
				if (nonceEntry.failedPinAttempts >= MAX_PAIRING_NONCE_PIN_FAILURES) {
					activePairingNonces.delete(nonce);
					usedPairingNonces.set(nonce, true);
					return rejectWithRateLimit(401, {
						error: "PairingTokenExpiredOrUsed",
						message:
							"Превышено число неверных попыток ввода PIN — QR-код аннулирован. Обновите QR-код на главном компьютере.",
					});
				}
				return rejectWithRateLimit(401, {
					error: "InvalidPairingPin",
					message: "Неверный 6-значный PIN-код подтверждения сопряжения.",
				});
			}

			// Verify bound staffUserId is active BEFORE consuming the single-use nonce or resetting rate limits.
			// Multi-device SSOT: issue a fresh revocable staff_sessions row without overwriting desktop currentSessionId.
			let matchedUser: { id: string; fullName: string; role: string } | null = null;
			let pairedStaffToken: string | null = null;

			if (staffUserId) {
				const targetStaffId = staffUserId;
				const nextSessionId = crypto.randomUUID();
				const userWithSession = await withTenantWriteCtx(orgId, async (tx) => {
					const [user] = await tx
						.select({
							id: users.id,
							fullName: users.fullName,
							role: users.role,
							isActive: users.isActive,
							canSignMedicalRecords: users.canSignMedicalRecords,
							isMedicalWorker: users.isMedicalWorker,
							specialties: users.specialties,
						})
						.from(users)
						.where(
							and(eq(users.id, targetStaffId), eq(users.organizationId, orgId)),
						)
						.limit(1);
					if (!user || !user.isActive) return null;

					const issued = await issueStaffSession({
						organizationId: orgId,
						user: {
							id: user.id,
							fullName: user.fullName,
							role: user.role,
							canSignMedicalRecords: user.canSignMedicalRecords,
							isMedicalWorker: user.isMedicalWorker,
							specialties: user.specialties,
						},
						ttlSeconds: 60 * 60 * 12, // 12h shift
						sessionId: nextSessionId,
						request,
						tx,
						updateUserCurrentSession: false,
					});
					return {
						user: { id: user.id, fullName: user.fullName, role: user.role },
						staffToken: issued.staffToken,
					};
				});
				if (!userWithSession) {
					return reply.code(403).send({
						ok: false,
						error: "StaffUserNotFound",
						message: "Указанный сотрудник не найден или деактивирован в этой клинике.",
					});
				}
				matchedUser = userWithSession.user;
				pairedStaffToken = userWithSession.staffToken;
			}

			resetAutoJoinRouteRateLimit(clientIp);

			// SINGLE-USE GUARANTEE: Invalidate nonce immediately so token can NEVER be reused
			activePairingNonces.delete(nonce);
			usedPairingNonces.set(nonce, true);

			// Issue scoped clinic tablet token (never grants mobile_companion / pbx_bridge / mesh_bridge / sync_replicate)
			const cleanDeviceName = (deviceName?.trim() || "Tablet Client").slice(0, 120);
			const clinicToken = signToken(
				{
					organizationId: orgId,
					role: "clinic",
					tokenScope: "paired_tablet",
					pairedDevice: cleanDeviceName,
					...(deviceFingerprint ? { deviceFingerprint } : {}),
				},
				authTokenSecret(),
				60 * 60 * 24 * 7, // 7 days persistent tablet link
			);

			// Issue signed staff token backed by its own revocable staff_sessions row
			const staffToken = matchedUser ? pairedStaffToken : null;

			const caMaterial = await resolveLanCaCertificateMaterial();
			const metadata = getLanServerDiscoveryMetadata();

			return reply.send({
				ok: true,
				valid: true,
				role,
				organizationId: orgId,
				clinicToken,
				staffToken,
				user: matchedUser,
				caCertPem: caMaterial?.pem ?? null,
				caFingerprintSha256:
					caMaterial?.fingerprintSha256 ??
					(process.env.DENTE_LAN_CA_FINGERPRINT?.trim() || null),
				lanHttpsOrigin: metadata.lanHttpsOrigin,
				lanMdnsOrigin: metadata.lanMdnsOrigin,
				pairedAt: new Date().toISOString(),
			});
		},
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/network/ping",
		handler: async ({ reply }) => {
			return reply.send({
				ok: true,
				service: "dental-crm-lan",
				time: new Date().toISOString(),
			});
		},
	});
}
