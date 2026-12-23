import type { FastifyInstance } from "fastify";
import { registerAlignerRoutes } from "./alignerRoutes.js";
import { registerArchwireRoutes } from "./archwireRoutes.js";
import { registerCephRoutes } from "./cephRoutes.js";
import { registerStageAndMaterialRoutes } from "./stageRoutes.js";

export * from "./types.js";
export * from "./helpers.js";
export * from "./materialDeduction.js";
export * from "./cephRoutes.js";

export async function registerOrthodonticsRoutes(app: FastifyInstance) {
	// Canonical route prefix: /api/orthodontics (0-caller /api/v1/orthodontics clones removed)
	registerAlignerRoutes(app, "/api/orthodontics");
	registerArchwireRoutes(app, "/api/orthodontics");
	registerCephRoutes(app, "/api/orthodontics");
	registerStageAndMaterialRoutes(app, "/api/orthodontics");
}
