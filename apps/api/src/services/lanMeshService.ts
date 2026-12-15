/**
 * DENTE CRM — Autonomous Clinic LAN Zero-Conf Network Mesh Service Facade
 *
 * Thin facade preserving 100% of public exports over `lanMeshModules/*`.
 */

import type { LanMeshServiceConfig } from "./lanMeshModules/lanMesh.types.js";
import { LanMeshService } from "./lanMeshModules/lanMeshOrchestrator.js";

export type { LanMeshServiceConfig } from "./lanMeshModules/lanMesh.types.js";
export {
	resolveRuntimeAppVersion,
	resolveRuntimeSchemaVersion,
} from "./lanMeshModules/lanMeshEnvelope.pure.js";
export { LanMeshService } from "./lanMeshModules/lanMeshOrchestrator.js";

// ─────────────────────────────────────────────────────────────────────────────
// Singleton Export
// ─────────────────────────────────────────────────────────────────────────────

let activeLanMeshService: LanMeshService | null = null;

export function getLanMeshService(config?: LanMeshServiceConfig): LanMeshService {
	if (!activeLanMeshService) {
		activeLanMeshService = new LanMeshService(config);
	}
	return activeLanMeshService;
}

export function resetLanMeshServiceForTest(): void {
	if (activeLanMeshService) {
		activeLanMeshService.stop();
		activeLanMeshService = null;
	}
}
