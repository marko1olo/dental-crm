import * as crypto from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { lanMeshRoleSchema, lanPairingPinSchema } from "@dental/shared";
import {
	definePublicRoute,
	defineStreamRoute,
} from "../../core/routeFactories.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { getRequestIdentity } from "../../security/identity.js";
import {
	browseMdnsDenteServers,
	getLanServerDiscoveryMetadata,
} from "../../services/lanDiscoveryService.js";
import {
	findActiveAutoJoinOrgByPin,
	getLanMeshAutoJoinServiceForOrg,
	getSingleActiveAutoJoinOrgId,
	hasLanMeshAutoJoinServiceForOrg,
} from "../../services/lanMeshAutoJoinService.js";
import { getLanMeshService } from "../../services/lanMeshService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { resolveLanCaCertificateMaterial } from "./lanCaRoutes.js";
import {
	checkAutoJoinRouteRateLimit,
	consumeActivePairingEntry,
	findActivePairingEntryByPin,
	hasActivePairingNonceForOrg,
	isPrivateOrLoopbackIp,
	lanAuthOptions,
	lanReadPermission,
	lanWritePermission,
	recordAutoJoinRouteFailure,
	resetAutoJoinRouteRateLimit,
} from "./lanPairingStoreAndRoutes.js";

const autoJoinVerifySchema = z
	.object({
		pin: lanPairingPinSchema,
		organizationId: z.string().uuid().optional(),
		nodeId: z.string().optional(),
		clientName: z.string().optional(),
		role: lanMeshRoleSchema.optional(),
		appVersion: z.string().optional(),
		schemaVersion: z.union([z.number(), z.string()]).optional(),
		port: z.number().int().positive().optional(),
	})
	.strict();

function sendAutoJoinRateLimited(
	reply: FastifyReply,
	retryAfterSeconds: number | undefined,
): FastifyReply {
	const retryAfter = retryAfterSeconds ?? 300;
	reply.header("Retry-After", String(retryAfter));
	return reply.code(429).send({
		ok: false,
		error: "RATE_LIMITED",
		message: `Превышено количество попыток сопряжения. Повторите через ${retryAfter} сек.`,
		retryAfterSeconds: retryAfter,
	});
}

/**
 * Registers LAN mesh discovery (UDP/mDNS/HTTP probe) and 6-digit PIN auto-join routes.
 */
export function registerLanMeshDiscoveryAndAutoJoinRoutes(app: FastifyInstance): void {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/network/lan-mesh/discover",
		permission: lanWritePermission,
		authOptions: lanAuthOptions,
		handler: async ({ organizationId, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ ok: false, error: "AuthRequired" });
			}

			const meshService = getLanMeshService({ clinicId: organizationId });
			meshService.broadcastBeacon();
			const [discovered, mdnsServers] = await Promise.all([
				meshService.probeSubnetHttp(),
				browseMdnsDenteServers(800),
			]);

			return reply.send({
				ok: true,
				discoveredEndpoints: discovered,
				mdnsServers,
				peers: meshService.getKnownPeers(),
				statusBadge: meshService.getStatusBadge(),
			});
		},
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/network/mesh/auto-join/status",
		permission: lanReadPermission,
		authOptions: lanAuthOptions,
		handler: async ({ organizationId, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ ok: false, error: "AuthRequired" });
			}

			const autoJoin = getLanMeshAutoJoinServiceForOrg(organizationId);
			const status = autoJoin.getPairingStatus();
			return reply.send({
				ok: true,
				status,
			});
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/network/mesh/auto-join/rotate",
		permission: lanWritePermission,
		authOptions: lanAuthOptions,
		handler: async ({ organizationId, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ ok: false, error: "AuthRequired" });
			}

			const autoJoin = getLanMeshAutoJoinServiceForOrg(organizationId);
			const pinInfo = autoJoin.rotatePin(true);
			return reply.send({
				ok: true,
				pinInfo,
			});
		},
	});

	definePublicRoute(app, {
		method: "POST",
		path: "/api/network/mesh/auto-join/verify",
		schema: {
			description: "LAN mesh auto-join verify with mandatory RFC 9562 Idempotency-Key",
			headers: {
				type: "object",
				properties: {
					"idempotency-key": { type: "string" },
					"x-idempotency-key": { type: "string" },
					organizationid: { type: "string" },
					"x-organization-id": { type: "string" },
				},
			},
		},
		handler: async ({ request, reply }) => {
			const clientIp = request.ip || "127.0.0.1";
			const preCheckLimit = checkAutoJoinRouteRateLimit(clientIp);
			if (preCheckLimit.locked) {
				return sendAutoJoinRateLimited(reply, preCheckLimit.retryAfterSeconds);
			}

			const parseRes = autoJoinVerifySchema.safeParse(request.body);
			if (!parseRes.success) {
				const failLimit = recordAutoJoinRouteFailure(clientIp);
				if (failLimit.locked) {
					return sendAutoJoinRateLimited(reply, failLimit.retryAfterSeconds);
				}
				return reply.code(400).send({
					ok: false,
					error: "InvalidRequest",
					message: "Некорректные параметры сопряжения. Ожидается 6-значный цифровой PIN.",
					details: parseRes.error.format(),
				});
			}

			const identity = getRequestIdentity(request);
			const envClinicId =
				process.env.DENTE_CLINIC_ID &&
				z.string().uuid().safeParse(process.env.DENTE_CLINIC_ID).success
					? process.env.DENTE_CLINIC_ID
					: null;

			let orgId: string | null = null;

			if (identity.verified && identity.organizationId) {
				if (
					parseRes.data.organizationId &&
					parseRes.data.organizationId !== identity.organizationId
				) {
					const failLimit = recordAutoJoinRouteFailure(clientIp);
					if (failLimit.locked) {
						return sendAutoJoinRateLimited(reply, failLimit.retryAfterSeconds);
					}
					return reply.code(403).send({
						ok: false,
						error: "Forbidden",
						message: "Несоответствие организации клиники для сопряжения.",
					});
				}
				orgId = identity.organizationId;
			} else {
				// Unauthenticated LAN auto-join is restricted to private/loopback clinic subnet
				// and MUST NOT instantiate or enumerate arbitrary organizationId tenants.
				if (!isPrivateOrLoopbackIp(clientIp)) {
					const failLimit = recordAutoJoinRouteFailure(clientIp);
					if (failLimit.locked) {
						return sendAutoJoinRateLimited(reply, failLimit.retryAfterSeconds);
					}
					return reply.code(403).send({
						ok: false,
						error: "Forbidden",
						message:
							"Сопряжение по PIN доступно только из локальной сети клиники или с авторизованной сессией.",
					});
				}

				const requestedOrgId = parseRes.data.organizationId ?? null;
				if (requestedOrgId) {
					const isConfiguredLocalClinic =
						envClinicId !== null && requestedOrgId === envClinicId;
					const hasActivePairingSession =
						hasLanMeshAutoJoinServiceForOrg(requestedOrgId) ||
						hasActivePairingNonceForOrg(requestedOrgId);
					if (!isConfiguredLocalClinic && !hasActivePairingSession) {
						const failLimit = recordAutoJoinRouteFailure(clientIp);
						if (failLimit.locked) {
							return sendAutoJoinRateLimited(reply, failLimit.retryAfterSeconds);
						}
						return reply.code(403).send({
							ok: false,
							error: "AutoJoinOrganizationNotActive",
							message:
								"Сопряжение для указанной организации не активировано на этом сервере.",
						});
					}
					orgId = requestedOrgId;
				} else if (envClinicId) {
					orgId = envClinicId;
				} else {
					const matchedAutoJoinOrg = findActiveAutoJoinOrgByPin(parseRes.data.pin);
					const matchedPairEntry = matchedAutoJoinOrg
						? null
						: findActivePairingEntryByPin(parseRes.data.pin);
					orgId =
						matchedAutoJoinOrg ??
						matchedPairEntry?.organizationId ??
						getSingleActiveAutoJoinOrgId();
				}
			}

			if (!orgId) {
				const failLimit = recordAutoJoinRouteFailure(clientIp);
				if (failLimit.locked) {
					return sendAutoJoinRateLimited(reply, failLimit.retryAfterSeconds);
				}
				return reply.code(400).send({
					ok: false,
					error: "OrganizationRequired",
					message: "Не указан корректный UUID организации клиники для сопряжения.",
				});
			}

			const caMaterial = await resolveLanCaCertificateMaterial();
			const discoveryMetadata = getLanServerDiscoveryMetadata();
			const caCertPem = caMaterial?.pem ?? null;
			const caFingerprintSha256 =
				caMaterial?.fingerprintSha256 ??
				(process.env.DENTE_LAN_CA_FINGERPRINT?.trim() || null);

			const autoJoin = getLanMeshAutoJoinServiceForOrg(orgId);
			const joinResult = autoJoin.verifyAndJoin({
				...parseRes.data,
				clientIp,
			});

			if (!joinResult.success) {
				// Unified 6-digit PIN bridge: also accept an active single-use 6-digit PIN issued by
				// GET /api/network/lan-info or POST /api/network/pair/generate for the same clinic.
				const matchingPairEntry =
					joinResult.error === "INVALID_PIN"
						? findActivePairingEntryByPin(parseRes.data.pin, orgId)
						: null;
				if (matchingPairEntry) {
					consumeActivePairingEntry(matchingPairEntry.nonce);
					resetAutoJoinRouteRateLimit(clientIp);
					autoJoin.resetAllRateLimits();
					const assignedNodeId =
						parseRes.data.nodeId?.trim() || `workstation-${crypto.randomUUID().slice(0, 8)}`;
					const assignedRole = parseRes.data.role ?? matchingPairEntry.role;
					const clinicToken = signToken(
						{
							organizationId: orgId,
							role: "clinic",
							nodeId: assignedNodeId,
							pairedRole: assignedRole,
							clientIp,
						},
						authTokenSecret(),
						60 * 60 * 24 * 7,
					);
					const statusSnapshot = autoJoin.getPairingStatus();
					return reply.send({
						ok: true,
						clinicToken,
						caCertPem,
						caFingerprintSha256,
						lanHttpsOrigin: discoveryMetadata.lanHttpsOrigin,
						lanMdnsOrigin: discoveryMetadata.lanMdnsOrigin,
						join: {
							success: true,
							clinicId: orgId,
							masterNodeId: statusSnapshot.masterNodeId,
							masterIp: discoveryMetadata.primaryIp,
							masterPort: discoveryMetadata.httpsPort,
							assignedNodeId,
							assignedRole,
							clinicToken,
							authorizedAt: new Date().toISOString(),
							peers: [],
						},
					});
				}

				const failLimit = recordAutoJoinRouteFailure(clientIp);
				const isRateLimited = joinResult.error === "RATE_LIMITED" || failLimit.locked;
				const statusCode = isRateLimited ? 429 : 403;
				const retryAfter = joinResult.retryAfterSeconds ?? failLimit.retryAfterSeconds;
				if (isRateLimited && retryAfter !== undefined) {
					reply.header("Retry-After", String(retryAfter));
				}
				return reply.code(statusCode).send({
					ok: false,
					error: isRateLimited ? "RATE_LIMITED" : joinResult.error,
					message:
						isRateLimited && !joinResult.retryAfterSeconds
							? `Превышено количество попыток сопряжения. Повторите через ${retryAfter ?? 300} сек.`
							: joinResult.message,
					retryAfterSeconds: retryAfter,
				});
			}

			resetAutoJoinRouteRateLimit(clientIp);
			return reply.send({
				ok: true,
				clinicToken: joinResult.clinicToken,
				caCertPem,
				caFingerprintSha256,
				lanHttpsOrigin: discoveryMetadata.lanHttpsOrigin,
				lanMdnsOrigin: discoveryMetadata.lanMdnsOrigin,
				join: joinResult,
			});
		},
	});
}
