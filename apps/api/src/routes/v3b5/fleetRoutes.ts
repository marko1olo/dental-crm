import {
	FLEET_HEARTBEAT_MAX_BYTES,
	fleetHeartbeatPayloadSchema,
	fleetReleaseCheckQuerySchema,
	registerFleetNodeSchema,
	triggerRestoreDrillBodySchema,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
	defineWebhookRoute,
} from "../../core/routeFactories.js";
import { clinics, fleetNodes } from "../../db/schema.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { resolvePublicRouteIndex } from "../../security/publicRouteIndex.js";
import {
	evaluateFleetReleaseCheckInTx,
	FleetAuthError,
	listFleetNodesInTx,
	listRestoreDrillRunsInTx,
	recordFleetHeartbeatInTx,
	registerOrUpdateFleetNodeInTx,
	runRestoreDrillForOrganization,
	verifyFleetHeartbeatEd25519,
} from "../../services/fleet/index.js";
import { timingSafeSecretEqual } from "../../utils/timingSafeSecretEqual.js";
import { signToken } from "../../utils/cryptoHelper.js";

const listRunsQuerySchema = z
	.object({
		limit: z.coerce.number().int().min(1).max(100).default(20),
	})
	.strict();

const SYNC_REPLICATION_TOKEN_TTL_SECONDS = 60 * 60 * 24; // 24h short-lived branch replication token

const issueBranchSyncReplicationTokenBodySchema = z
	.object({
		nodeFingerprint: z.string().trim().min(8).max(200),
		clinicId: z.string().uuid().optional(),
	})
	.strict();

export async function registerV3B5FleetRoutes(
	app: FastifyInstance,
): Promise<void> {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/fleet/nodes",
		permission: "system.it_admin",
		authOptions: {
			requireStaffToken: true,
		},
		handler: async ({ tx, organizationId }) => {
			const nodes = await listFleetNodesInTx(tx, organizationId);
			return { nodes };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/fleet/nodes",
		permission: "system.it_admin",
		authOptions: {
			requireStaffToken: true,
		},
		idempotency: "optional_header",
		bodySchema: registerFleetNodeSchema,
		onHandlerError: (err, reply) => {
			if (err instanceof FleetAuthError) {
				reply.code(err.statusCode).send({
					error: err.errorCode,
					message: err.message,
				});
				return true;
			}
			return false;
		},
		handler: async ({ tx, organizationId, body }) => {
			const node = await registerOrUpdateFleetNodeInTx(
				tx,
				organizationId,
				body,
			);
			return { node };
		},
	});

	/**
	 * Issues a short-lived signed `tokenScope: "sync_replicate"` token strictly bound to
	 * a registered `fleet_nodes` entry in the caller's organization (and matching `clinicId` when set).
	 * Fails closed if the node is missing, belongs to another org, or `DENTE_SYNC_REPLICATION_SECRET`
	 * is configured without matching `x-dente-sync-replication-secret`.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sync/replication-token/issue",
		permission: "system.it_admin",
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
		idempotency: "optional_header",
		bodySchema: issueBranchSyncReplicationTokenBodySchema,
		onHandlerError: (err, reply) => {
			if (err instanceof FleetAuthError) {
				reply.code(err.statusCode).send({
					error: err.errorCode,
					message: err.message,
				});
				return true;
			}
			return false;
		},
		handler: async ({ tx, organizationId, body, request, reply }) => {
			const configuredSecret = process.env.DENTE_SYNC_REPLICATION_SECRET?.trim();
			if (configuredSecret && configuredSecret.length > 0) {
				const rawHeader = request.headers["x-dente-sync-replication-secret"];
				const providedSecret = typeof rawHeader === "string" ? rawHeader.trim() : "";
				if (!timingSafeSecretEqual(providedSecret, configuredSecret)) {
					throw new FleetAuthError(
						401,
						"SyncReplicationSecretRequired",
						"Для выпуска токена репликации требуется корректный ключ межсерверного шлюза.",
					);
				}
			}

			const [node] = await tx
				.select({
					id: fleetNodes.id,
					organizationId: fleetNodes.organizationId,
					clinicId: fleetNodes.clinicId,
					nodeFingerprint: fleetNodes.nodeFingerprint,
				})
				.from(fleetNodes)
				.where(eq(fleetNodes.nodeFingerprint, body.nodeFingerprint))
				.limit(1);

			if (!node || node.organizationId !== organizationId) {
				throw new FleetAuthError(
					404,
					"FleetNodeNotFound",
					"Узел филиала не зарегистрирован в текущей клинике.",
				);
			}

			const effectiveClinicId = body.clinicId ?? node.clinicId ?? null;
			if (effectiveClinicId) {
				if (node.clinicId && node.clinicId !== effectiveClinicId) {
					throw new FleetAuthError(
						403,
						"FleetNodeClinicMismatch",
						"Указанный филиал не совпадает с привязкой узла.",
					);
				}
				const [clinicRow] = await tx
					.select({ id: clinics.id })
					.from(clinics)
					.where(
						and(
							eq(clinics.id, effectiveClinicId),
							eq(clinics.organizationId, organizationId),
						),
					)
					.limit(1);
				if (!clinicRow) {
					throw new FleetAuthError(
						404,
						"ClinicNotFound",
						"Филиал не найден в текущей клинике.",
					);
				}
			}

			const expiresInSeconds = SYNC_REPLICATION_TOKEN_TTL_SECONDS;
			const expiresAt = new Date(Date.now() + expiresInSeconds * 1000).toISOString();
			const replicationToken = signToken(
				{
					organizationId,
					role: "clinic",
					tokenScope: "sync_replicate",
					nodeId: node.nodeFingerprint,
					...(effectiveClinicId ? { clinicId: effectiveClinicId } : {}),
				},
				authTokenSecret(),
				expiresInSeconds,
			);

			return reply.code(200).send({
				ok: true,
				replicationToken,
				tokenScope: "sync_replicate",
				nodeId: node.nodeFingerprint,
				clinicId: effectiveClinicId,
				expiresInSeconds,
				expiresAt,
			});
		},
	});

	defineWebhookRoute(app, {
		method: "POST",
		path: "/api/fleet/heartbeat",
		bodySchema: fleetHeartbeatPayloadSchema,
		handler: async ({
			body,
			request,
			reply,
			runTenantReadTx,
			runTenantWriteTx,
		}) => {
			const contentLengthRaw = request.headers["content-length"];
			const declaredLength =
				typeof contentLengthRaw === "string"
					? Number(contentLengthRaw)
					: Number.NaN;
			const actualBytes = Buffer.byteLength(JSON.stringify(body), "utf8");
			if (
				(Number.isFinite(declaredLength) &&
					declaredLength > FLEET_HEARTBEAT_MAX_BYTES) ||
				actualBytes > FLEET_HEARTBEAT_MAX_BYTES
			) {
				reply.code(413);
				return {
					error: "PayloadTooLarge",
					message: "Пакет состояния узла превышает допустимые 2 КБ.",
				};
			}

			const pri = await resolvePublicRouteIndex(
				"fleet_node_fingerprint",
				body.nodeFingerprint,
			);
			if (pri.status !== "found") {
				reply.code(404);
				return {
					error: "FleetNodeNotFound",
					message: "Узел клиники не зарегистрирован.",
				};
			}

			const organizationId = pri.organizationId;
			const nodePublicKey = await runTenantReadTx(organizationId, async (tx) => {
				const [row] = await tx
					.select({ ed25519PublicKeyPem: fleetNodes.ed25519PublicKeyPem })
					.from(fleetNodes)
					.where(eq(fleetNodes.nodeFingerprint, body.nodeFingerprint))
					.limit(1);
				return row?.ed25519PublicKeyPem ?? null;
			});

			if (!nodePublicKey) {
				reply.code(404);
				return {
					error: "FleetNodeNotFound",
					message: "Открытый ключ узла клиники не найден.",
				};
			}

			const sigCheck = verifyFleetHeartbeatEd25519({
				payload: body,
				publicKeyPem: nodePublicKey,
			});
			if (!sigCheck.ok) {
				reply.code(401);
				return {
					error: sigCheck.reason,
					message: "Недействительная подпись телеметрии узла.",
				};
			}

			const updatedNode = await runTenantWriteTx(organizationId, async (tx) =>
				recordFleetHeartbeatInTx(tx, organizationId, body),
			);

			return { ok: true, node: updatedNode };
		},
	});

	defineWebhookRoute(app, {
		method: "GET",
		path: "/api/fleet/releases/check",
		querySchema: fleetReleaseCheckQuerySchema,
		handler: async ({ query, reply, runTenantReadTx }) => {
			const pri = await resolvePublicRouteIndex(
				"fleet_node_fingerprint",
				query.nodeFingerprint,
			);
			if (pri.status !== "found") {
				reply.code(404);
				return {
					error: "FleetNodeNotFound",
					message: "Узел клиники не зарегистрирован.",
				};
			}

			const decision = await runTenantReadTx(pri.organizationId, async (tx) =>
				evaluateFleetReleaseCheckInTx(tx, pri.organizationId, {
					nodeFingerprint: query.nodeFingerprint,
					currentVersion: query.currentVersion,
					channelOverride: query.channel,
				}),
			);
			return decision;
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/fleet/restore-drill/runs",
		permission: "system.it_admin",
		authOptions: {
			requireStaffToken: true,
		},
		querySchema: listRunsQuerySchema,
		handler: async ({ tx, organizationId, query }) => {
			const runs = await listRestoreDrillRunsInTx(
				tx,
				organizationId,
				query.limit,
			);
			return { runs };
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/fleet/restore-drill/run",
		permission: "system.it_admin",
		authOptions: {
			requireStaffToken: true,
		},
		bodySchema: triggerRestoreDrillBodySchema,
		handler: async ({ organizationId, body, reply }) => {
			const outcome = await runRestoreDrillForOrganization({
				organizationId,
				archiveFileName: body.archiveFileName,
				verifyTempDbRestore: body.verifyTempDbRestore,
				verifyMediaVaultSample: body.verifyMediaVaultSample,
			});
			if (outcome.deferred) {
				reply.code(409);
			}
			return outcome;
		},
	});
}
