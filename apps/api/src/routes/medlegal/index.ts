import type { FastifyInstance } from "fastify";
import { registerL3MedLegalRoutes } from "./l3MedLegalRoutes.js";
import { registerSigningAndEvidenceRoutes } from "./signingAndEvidenceRoutes.js";

export async function registerMedLegalRoutes(
	app: FastifyInstance,
): Promise<void> {
	await registerSigningAndEvidenceRoutes(app);
	await registerL3MedLegalRoutes(app);
}
