import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	type MeshSyncExchangeResponse,
	type SyncMutationEntityKind,
	type SyncMutationEnvelope,
	type SyncMutationResult,
	computePayloadHash,
	generateUuidV7,
	lanMeshHandshakePayloadSchema,
	lanP2PMessageSchema,
	meshSyncExchangeRequestSchema,
	queuedMeshMutationSchema,
} from "@dental/shared";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { verifyClinicBridgeAccess } from "../../security/scopedBridgeAuth.js";
import {
	LAN_MESH_BRIDGE_SCOPE,
	LAN_MESH_BRIDGE_SECRET_ENV,
	LAN_MESH_BRIDGE_SECRET_HEADER,
} from "../../services/lanMeshModules/lanMeshEnvelope.pure.js";
import { getLanMeshService } from "../../services/lanMeshService.js";
import { SyncGatewayService } from "../../services/sync/syncGatewayService.js";
import { wsBroker } from "../../services/websocketBroker.js";
import {
	lanAdminWriteAuthOptions,
	lanAuthOptions,
	lanReadPermission,
	lanWritePermission,
} from "./lanPairingStoreAndRoutes.js";

function normalizeMeshEntityKind(kind: string): SyncMutationEntityKind | null {
	const normalized = kind.toLowerCase().trim();
	if (normalized === "appointment") return "appointment";
	if (normalized === "visit") return "visit";
	if (
		normalized === "tooth_status" ||
		normalized === "odontogram" ||
		normalized === "odontogram_status" ||
		normalized === "odontogram_state"
	) {
		return "odontogram_state";
	}
	if (normalized === "payment" || normalized === "receipt") return "payment";
	if (normalized === "patient") return "patient";
	if (normalized === "invoice" || normalized === "patient_invoice") {
		return "patient_invoice";
	}
	if (normalized === "visit_diary" || normalized === "diary") return "visit_diary";
	if (normalized === "treatment_item" || normalized === "service") {
		return "treatment_item";
	}
	if (normalized === "clinical_task") return "clinical_task";
	if (normalized === "patient_administrative_profile") {
		return "patient_administrative_profile";
	}
	return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

const MESH_BRIDGE_AUTH_CONFIG = {
	secretEnvVar: LAN_MESH_BRIDGE_SECRET_ENV,
	secretHeaderName: LAN_MESH_BRIDGE_SECRET_HEADER,
	allowedScopes: [LAN_MESH_BRIDGE_SCOPE],
	allowPairedDeviceClaim: false,
	allowNodeIdClaim: false,
	secretErrorCode: "MeshBridgeSecretRequired",
	secretErrorMessage:
		"Для синхронизации узлов локальной сети требуется корректный ключ межсерверного шлюза.",
	claimErrorCode: "MeshBridgeAuthRequired",
	claimErrorMessage:
		"Для выполнения операций синхронизации локальной сети нужен вход сотрудника или подписанный токен узла.",
} as const;

/**
 * Registers LAN mesh handshake, status, mutations sync, P2P exchange, and WS dispatch routes.
 */
export function registerLanMeshSyncRoutes(app: FastifyInstance): void {
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/network/lan-mesh/handshake",
		permission: lanReadPermission,
		authOptions: lanAuthOptions,
		handler: async ({ organizationId, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ ok: false, error: "AuthRequired" });
			}

			const meshService = getLanMeshService({ clinicId: organizationId });
			const handshake = meshService.getTopology().createHandshakePayload();
			return reply.send({
				ok: true,
				nodeId: handshake.nodeId,
				clinicId: handshake.clinicId,
				role: handshake.role,
				appVersion: handshake.appVersion,
				schemaVersion: handshake.schemaVersion,
			});
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/network/lan-mesh/handshake",
		permission: lanWritePermission,
		authOptions: lanAuthOptions,
		schema: {
			description: "LAN mesh handshake with mandatory RFC 9562 Idempotency-Key",
			headers: {
				type: "object",
				properties: {
					"idempotency-key": { type: "string" },
					"x-idempotency-key": { type: "string" },
				},
			},
		},
		handler: async ({ organizationId, principal, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ ok: false, error: "AuthRequired" });
			}
			const bridgeAuth = verifyClinicBridgeAccess(request, principal, MESH_BRIDGE_AUTH_CONFIG);
			if (!bridgeAuth.ok) {
				return reply.code(bridgeAuth.statusCode).send({
					ok: false,
					error: bridgeAuth.error,
					message: bridgeAuth.message,
				});
			}

			const parseRes = lanMeshHandshakePayloadSchema.safeParse(request.body);
			if (!parseRes.success) {
				return reply.code(400).send({
					ok: false,
					error: "InvalidHandshakePayload",
					details: parseRes.error.format(),
				});
			}

			const meshService = getLanMeshService({ clinicId: organizationId });
			const result = meshService.handleIncomingHandshake(parseRes.data);

			return reply.send({
				ok: result.ok,
				compatibility: result.compatibility,
				handshake: result.handshake,
			});
		},
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/network/lan-mesh/status",
		permission: lanReadPermission,
		authOptions: lanAuthOptions,
		handler: async ({ organizationId, principal, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ ok: false, error: "AuthRequired" });
			}

			const meshService = getLanMeshService({ clinicId: organizationId });
			const badge = meshService.getStatusBadge();
			const topology = meshService.getTopology();
			const localHandshake = topology.createHandshakePayload();
			const peers = topology.getPeerSummaries();

			if (principal.authMode === "clinic_token") {
				return reply.send({
					ok: true,
					localNode: {
						nodeId: localHandshake.nodeId,
						clinicId: localHandshake.clinicId,
						role: localHandshake.role,
						appVersion: localHandshake.appVersion,
						schemaVersion: localHandshake.schemaVersion,
					},
					masterNode: null,
					peers: [],
					peersCount: peers.length,
					statusBadge: badge,
				});
			}

			return reply.send({
				ok: true,
				localNode: localHandshake,
				masterNode: topology.getMasterNode(),
				peers,
				peersCount: peers.length,
				statusBadge: badge,
			});
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/network/lan-mesh/mutations",
		permission: lanWritePermission,
		authOptions: lanAuthOptions,
		handler: async ({ organizationId, principal, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ ok: false, error: "AuthRequired" });
			}
			const bridgeAuth = verifyClinicBridgeAccess(request, principal, MESH_BRIDGE_AUTH_CONFIG);
			if (!bridgeAuth.ok) {
				return reply.code(bridgeAuth.statusCode).send({
					ok: false,
					error: bridgeAuth.error,
					message: bridgeAuth.message,
				});
			}

			const parseRes = z
				.object({ mutations: z.array(queuedMeshMutationSchema).max(500) })
				.strict()
				.safeParse(request.body);
			if (!parseRes.success) {
				return reply.code(400).send({
					ok: false,
					error: "InvalidMutationPayload",
					message: "Expected valid 'mutations' array in request body.",
					details: parseRes.error.format(),
				});
			}

			const meshService = getLanMeshService({ clinicId: organizationId });
			const badge = meshService.getStatusBadge();

			// Schema incompatibility guard: reject direct mutations if schema is incompatible
			if (badge.syncMode === "sync_deferred" || badge.syncMode === "read_only") {
				return reply.code(409).send({
					ok: false,
					error: "SchemaIncompatible",
					message:
						"Direct schema mutations rejected: schema mismatch prevents database corruption.",
					warningBadge: badge.warningBadge,
				});
			}

			const orgId = organizationId;
			for (const m of parseRes.data.mutations) {
				if (isRecord(m.payload)) {
					const candidateOrgId = m.payload["organizationId"];
					if (
						typeof candidateOrgId === "string" &&
						candidateOrgId.trim() &&
						candidateOrgId.trim() !== orgId
					) {
						return reply.code(403).send({
							ok: false,
							error: "CrossTenantMutationDenied",
							message: "Запрещена синхронизация мутаций для другой организации.",
						});
					}
				}
			}

			const envelopes: SyncMutationEnvelope[] = [];
			for (const m of parseRes.data.mutations) {
				const entityKind = normalizeMeshEntityKind(m.entityKind);
				if (!entityKind) {
					return reply.code(400).send({
						ok: false,
						error: "InvalidMutationEntityKind",
						message: `Неизвестный тип сущности мутации: ${m.entityKind}`,
					});
				}
				const payload: Record<string, unknown> = isRecord(m.payload)
					? m.payload
					: { value: m.payload };
				if (m.action !== "create" && m.action !== "update" && m.action !== "delete") {
					return reply.code(400).send({
						ok: false,
						error: "InvalidMutationAction",
						message: `Недопустимое действие мутации: ${String(m.action)}`,
					});
				}
				const action: "create" | "update" | "delete" = m.action;
				envelopes.push({
					mutationId: m.id,
					idempotencyKey: m.idempotencyKey,
					payloadHash: computePayloadHash(payload),
					entityKind,
					entityId: m.entityId,
					action,
					payload,
					updatedAt: new Date(m.timestamp).toISOString(),
					clientId: m.originNodeId,
				});
			}

			let appliedCount = 0;
			let duplicateCount = 0;
			let mergedCount = 0;
			let rejectedCount = 0;

			try {
				const pushResult = await SyncGatewayService.processPushBatch(
					orgId,
					{
						syncBatchId: generateUuidV7(),
						clientId: parseRes.data.mutations[0]?.originNodeId || "mesh-satellite",
						mutations: envelopes,
						sentAt: new Date().toISOString(),
					},
					principal.userId ?? undefined,
					{ logger: request.log },
				);
				appliedCount = pushResult.appliedCount;
				duplicateCount = pushResult.duplicateCount;
				mergedCount = pushResult.mergedCount;
				rejectedCount = pushResult.rejectedCount;
			} catch (dbErr) {
				request.log.error(
					{ dbErr },
					"[lanNetwork] Failed to persist mutations to Postgres; rejecting batch honestly instead of silent memory lie",
				);
				return reply.code(503).send({
					ok: false,
					persisted: false,
					error: "DatabasePersistenceFailed",
					message: "Не удалось сохранить мутации в PostgreSQL.",
					processedCount: parseRes.data.mutations.length,
					appliedCount: 0,
					duplicateCount: 0,
					mergedCount: 0,
					rejectedCount: parseRes.data.mutations.length,
					appliedAt: new Date().toISOString(),
				});
			}

			return reply.send({
				ok: rejectedCount === 0,
				persisted: true,
				processedCount: parseRes.data.mutations.length,
				appliedCount,
				duplicateCount,
				mergedCount,
				rejectedCount,
				appliedAt: new Date().toISOString(),
			});
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/sync/mesh/exchange",
		permission: lanWritePermission,
		authOptions: lanAdminWriteAuthOptions,
		handler: async ({ organizationId, principal, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ ok: false, error: "AuthRequired" });
			}

			const parseRes = meshSyncExchangeRequestSchema.safeParse(request.body);
			if (!parseRes.success) {
				return reply.code(400).send({
					ok: false,
					error: "InvalidMeshExchangePayload",
					message: "Invalid MeshSyncExchangeRequest body.",
					details: parseRes.error.format(),
				});
			}

			const reqData = parseRes.data;
			const orgId = organizationId;
			if (reqData.organizationId && reqData.organizationId !== orgId) {
				return reply.code(403).send({
					ok: false,
					error: "CrossTenantMutationDenied",
					message: "Запрещён обмен мутациями mesh для другой организации.",
				});
			}
			const meshService = getLanMeshService({ clinicId: organizationId });
			const responderNodeId = meshService.nodeId;
			const responderTime = new Date().toISOString();

			// 1. Process mutations through real SyncGatewayService
			let gatewayRes: Awaited<ReturnType<typeof SyncGatewayService.processPushBatch>> | null =
				null;
			if (reqData.mutations.length > 0) {
				try {
					gatewayRes = await SyncGatewayService.processPushBatch(
						orgId,
						{
							syncBatchId: reqData.exchangeId,
							clientId: reqData.senderNodeId,
							mutations: reqData.mutations,
							sentAt: reqData.sentAt,
						},
						principal.userId ?? undefined,
						{ logger: request.log },
					);
				} catch (dbErr) {
					request.log.error({ dbErr }, "[lanNetwork] Mesh exchange DB write failed");
					return reply.code(503).send({
						ok: false,
						persisted: false,
						error: "DatabasePersistenceFailed",
						message: "Сбой сохранения mesh-мутаций в PostgreSQL.",
						exchangeId: reqData.exchangeId,
						responderNodeId,
						responderVectorClock: reqData.senderVectorClock,
						processedMutationsCount: reqData.mutations.length,
						appliedMutationsCount: 0,
						mergedMutationsCount: 0,
						duplicateMutationsCount: 0,
						returnMutations: [],
						results: [],
						responderTime,
					});
				}
			}

			// 2. Build push-only results matching MeshSyncExchangeResponse schema.
			// Note: POST /api/sync/mesh/exchange is intentionally push-only (`returnMutations: []`);
			// peer nodes pull authoritative server deltas via `GET /api/sync/pull`.
			const results: SyncMutationResult[] = [];
			let appliedCount = 0;
			let duplicateCount = 0;
			let mergedCount = 0;

			if (gatewayRes) {
				appliedCount = gatewayRes.appliedCount;
				duplicateCount = gatewayRes.duplicateCount;
				mergedCount = gatewayRes.mergedCount;
				for (const res of gatewayRes.results) {
					results.push(res);
				}
			}

			// Merge sender's vector clock with all known node clocks from vectorClockEngine
			// so responderVectorClock never drops known peer nodes.
			const responderVectorClock: Record<string, number> = { ...reqData.senderVectorClock };
			for (const vector of meshService.getVectorClockEngine().getAllVectors()) {
				for (const [nodeId, seq] of Object.entries(vector.vectorClock)) {
					if (typeof seq === "number" && Number.isFinite(seq)) {
						responderVectorClock[nodeId] = Math.max(responderVectorClock[nodeId] ?? 0, seq);
					}
				}
			}
			responderVectorClock[responderNodeId] = (responderVectorClock[responderNodeId] ?? 0) + 1;

			const responsePayload: MeshSyncExchangeResponse = {
				exchangeId: reqData.exchangeId,
				responderNodeId,
				responderVectorClock,
				processedMutationsCount: reqData.mutations.length,
				appliedMutationsCount: appliedCount,
				mergedMutationsCount: mergedCount,
				duplicateMutationsCount: duplicateCount,
				returnMutations: [],
				results,
				responderTime,
			};

			return reply.code(200).send(responsePayload);
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/lan/p2p/dispatch",
		permission: lanWritePermission,
		authOptions: lanAdminWriteAuthOptions,
		handler: async ({ organizationId, principal, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ ok: false, error: "AuthRequired" });
			}

			const parseRes = lanP2PMessageSchema.safeParse(request.body);
			if (!parseRes.success) {
				return reply.code(400).send({
					ok: false,
					error: "InvalidP2PMessage",
					message: "Invalid LanP2PMessage payload structure.",
					details: parseRes.error.format(),
				});
			}

			const msg = parseRes.data;
			if (msg.organizationId && msg.organizationId !== organizationId) {
				return reply.code(403).send({
					ok: false,
					error: "CrossTenantDispatchDenied",
					message: "Запрещена отправка P2P-сообщений для другой организации.",
				});
			}
			wsBroker.broadcastToOrganization(organizationId, {
				type: "LAN_P2P_EVENT",
				payload: {
					...msg,
					organizationId,
					senderUserId: principal.userId ?? null,
				},
			});

			request.log.info(
				{
					messageId: msg.messageId,
					eventType: msg.eventType,
					senderNodeId: msg.senderNodeId,
					senderRole: msg.senderRole,
					organizationId,
				},
				`[lanNetwork] Broadcast P2P LAN event to org WS clients: ${msg.eventType}`,
			);

			return reply.code(200).send({
				ok: true,
				broadcasted: true,
				messageId: msg.messageId,
				eventType: msg.eventType,
				receivedAt: new Date().toISOString(),
			});
		},
	});
}
