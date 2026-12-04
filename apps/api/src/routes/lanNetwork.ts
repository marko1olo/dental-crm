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

export type { LanPairingPayload, ActivePairingNonceEntry };
export {
  clearAutoJoinRateLimitsForTest,
  purgeExpiredPairingNonces,
  getActivePairingNoncesCount,
  clearPairingNoncesForTest,
};

/**
 * Registers LAN clinic discovery, pairing, mesh sync, and auto-join routes.
 */
export async function registerLanNetworkRoutes(app: FastifyInstance): Promise<void> {
  await registerLanInfoAndPairingRoutes(app);
  await registerLanMeshSyncRoutes(app);
  await registerLanMeshDiscoveryAndAutoJoinRoutes(app);
}
