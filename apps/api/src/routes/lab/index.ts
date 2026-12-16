import type { FastifyInstance } from "fastify";
import { attachApiContainerToFastify } from "../../di/createApiContainer.js";
import type { DenteApiContainer } from "../../di/types.js";
import { registerOrdersCrudRoutes } from "./ordersCrudRoutes.js";
import { registerOrderStatusPatchRoutes } from "./orderStatusPatchRoutes.js";
import { registerOrderItemsRoutes } from "./orderItemsRoutes.js";
import { registerLabPipelineRoutes } from "./pipelineRoutes.js";
import { registerTechnicianPortalRoutes } from "./technicianPortalRoutes.js";
import { registerLabScansUploadRoutes } from "./scansUploadRoutes.js";
import { registerCashLabPaymentRoutes } from "./paymentModules/labOrderPaymentRoutes.js";

export interface RegisterLabRoutesOptions {
	readonly container?: DenteApiContainer | undefined;
}

export async function registerLabRoutes(
	app: FastifyInstance,
	options?: RegisterLabRoutesOptions,
) {
	if (options?.container) {
		attachApiContainerToFastify(app, options.container);
	}
	await registerOrdersCrudRoutes(app);
	await registerOrderStatusPatchRoutes(app);
	await registerOrderItemsRoutes(app);
	await registerLabPipelineRoutes(app);
	await registerTechnicianPortalRoutes(app);
	await registerLabScansUploadRoutes(app);
	await registerCashLabPaymentRoutes(app);
}

// Backward compatibility re-export aliases
export const registerLabOrderRoutes = registerLabRoutes;
export const registerDentalLabRoutes = registerLabRoutes;

export {
	calculateBusinessDaysDueDate,
	CANONICAL_DENTAL_LAB_PRESETS,
} from "./types.js";

export {
	registerCashLabPaymentRoutes,
	registerLabPaymentRoutes,
} from "./paymentModules/labOrderPaymentRoutes.js";
export { labOrderPayHandler } from "./paymentModules/labOrderPayHandler.js";
export { labOrderMarkInstalledHandler } from "./paymentModules/labOrderMarkInstalledHandler.js";
export { executeLabOrderPayment } from "./paymentModules/labOrderPayDb.js";
export { executeLabOrderMarkInstalled } from "./paymentModules/labOrderMarkInstalledDb.js";

export * from "./types.js";
export * from "./ordersCrudRoutes.js";
export * from "./orderStatusPatchRoutes.js";
export * from "./orderItemsRoutes.js";
export * from "./pipelineRoutes.js";
export * from "./technicianPortalRoutes.js";
export * from "./scansUploadRoutes.js";
