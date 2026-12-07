import type { FastifyInstance } from "fastify";
import { registerL3MedLegalRoutes } from "./l3MedLegalRoutes.js";
import { registerL4L6MedLegalRoutes } from "./l4l6MedLegalRoutes.js";
import { registerSigningAndEvidenceRoutes } from "./signingAndEvidenceRoutes.js";

export async function registerMedLegalRoutes(
	app: FastifyInstance,
): Promise<void> {
	await registerSigningAndEvidenceRoutes(app);
	await registerL3MedLegalRoutes(app);
	await registerL4L6MedLegalRoutes(app);
}
