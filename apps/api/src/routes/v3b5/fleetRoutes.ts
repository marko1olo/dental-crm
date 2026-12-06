import {
	FLEET_HEARTBEAT_MAX_BYTES,
	fleetHeartbeatPayloadSchema,
	fleetReleaseCheckQuerySchema,
	registerFleetNodeSchema,
	triggerRestoreDrillBodySchema,
} from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
	defineWebhookRoute,
} from "../../core/routeFactories.js";
import { fleetNodes } from "../../db/schema.js";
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

const listRunsQuerySchema = z
	.object({
		limit: z.coerce.number().int().min(1).max(100).default(20),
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
			allowAdminSecretBypass: true,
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
			allowAdminSecretBypass: true,
		},
		idempotency: "optional_header",
		bodySchema: registerFleetNodeSchema,
		handler: async ({ tx, organizationId, body, reply }) => {
			try {
				const node = await registerOrUpdateFleetNodeInTx(
					tx,
					organizationId,
					body,
				);
				return { node };
			} catch (err: unknown) {
				if (err instanceof FleetAuthError) {
					reply.code(err.statusCode);
					return { error: err.errorCode, message: err.message };
				}
				throw err;
			}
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
			allowAdminSecretBypass: true,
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
			allowAdminSecretBypass: true,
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
