import type { FastifyInstance } from "fastify";
import { registerDlpExportApprovalRoutes } from "./dlpExportApprovalRoutes.js";
import { registerDlpPolicyAndIncidentsRoutes } from "./dlpPolicyAndIncidentsRoutes.js";
import { registerPatientRevealPhoneRoutes } from "./patientRevealPhoneRoutes.js";

export async function registerSec6Routes(app: FastifyInstance): Promise<void> {
	await registerDlpPolicyAndIncidentsRoutes(app);
	await registerDlpExportApprovalRoutes(app);
	await registerPatientRevealPhoneRoutes(app);
}
