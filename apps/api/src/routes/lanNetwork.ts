import type { FastifyInstance } from "fastify";
import {
  clearAutoJoinRateLimitsForTest,
  purgeExpiredPairingNonces,
  getActivePairingNoncesCount,
  clearPairingNoncesForTest,
  registerLanInfoAndPairingRoutes,
  type LanPairingPayload,
  type ActivePairingNonceEntry,
} from "./lanNetworkModules/lanPairingStoreAndRoutes.js";
import { registerLanMeshSyncRoutes } from "./lanNetworkModules/lanMeshSyncRoutes.js";
import { registerLanMeshDiscoveryAndAutoJoinRoutes } from "./lanNetworkModules/lanMeshDiscoveryAndAutoJoinRoutes.js";
import { registerWarmLanStandbyRoutes } from "./lanNetworkModules/warmLanStandbyRoutes.js";
import { registerLanCaRoutes } from "./lanNetworkModules/lanCaRoutes.js";

export type { LanPairingPayload, ActivePairingNonceEntry };
export {
  clearAutoJoinRateLimitsForTest,
  purgeExpiredPairingNonces,
  getActivePairingNoncesCount,
  clearPairingNoncesForTest,
};

/**
 * Registers LAN clinic discovery, pairing, mesh sync, auto-join, and warm standby routes.
 */
export async function registerLanNetworkRoutes(app: FastifyInstance): Promise<void> {
  await registerLanInfoAndPairingRoutes(app);
  registerLanCaRoutes(app);
  await registerLanMeshSyncRoutes(app);
  await registerLanMeshDiscoveryAndAutoJoinRoutes(app);
  await registerWarmLanStandbyRoutes(app);
}
