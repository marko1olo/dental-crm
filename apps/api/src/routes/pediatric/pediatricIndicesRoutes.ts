import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { calculateFedorovVolodkinaScore, calculatePediatricIndices } from "@dental/shared";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { toothStates } from "../../db/schema.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { parseClinicalDataFromNotes } from "../odontogram/types.js";

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerPediatricIndicesRoutes(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients/:patientId/pediatric/indices",
		permission: { anyOf: ["clinical.read", "patients.read"] },
		authOptions: { allowAdminSecretBypass: true },
		handler: async ({ tx, organizationId, principal, request, reply }) => {
			const staffRole = principal.role ?? null;
			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal.clinicalRole ?? null,
				canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
				isMedicalWorker: principal.isMedicalWorker,
			});
			if (!evalAccess.hasClinicalAccess) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.pediatric.read",
					role: staffRole,
					message: `Доступ к медицинской информации ограничен клинической ролью сотрудника: ${evalAccess.reason}`,
				});
			}

			const rawParams = request.params;
			const patientId =
				typeof rawParams === "object" &&
				rawParams !== null &&
				"patientId" in rawParams &&
				typeof rawParams.patientId === "string"
					? rawParams.patientId
					: "";
			if (!UUID_SHAPE.test(patientId)) return reply.code(400).send({ error: "InvalidPatientId" });

			let teeth: { toothNumber: number; state: string; surfaces: unknown; notes: string | null }[] = [];
			try {
				teeth = await tx.select({
					toothNumber: toothStates.toothNumber,
					state: toothStates.state,
					surfaces: toothStates.surfaces,
					notes: toothStates.notes,
				})
					.from(toothStates).where(and(eq(toothStates.organizationId, organizationId), eq(toothStates.patientId, patientId)));
			} catch (error: unknown) {
				request.log.error({ error, patientId }, "Failed to fetch tooth states for pediatric indices from PostgreSQL 18");
				return reply.code(500).send({ error: "DatabaseError", message: "Не удалось загрузить состояния зубов для расчета детских индексов КПУ/кп" });
			}

		const indicesResult = calculatePediatricIndices(teeth);

		const fedorovAssessments: Array<{ toothNumber: number; fedorovScore?: number; debrisScore?: number }> = [];
		const fedorovTeethSet = new Set([83, 82, 81, 71, 72, 73, 43, 42, 41, 31, 32, 33]);
		for (const t of teeth) {
			if (fedorovTeethSet.has(t.toothNumber)) {
				const clin = parseClinicalDataFromNotes(t.notes);
				const clinRecord =
					typeof clin === "object" && clin !== null && !Array.isArray(clin) ? clin : null;
				const rawFedorov = clinRecord && "fedorovScore" in clinRecord ? clinRecord.fedorovScore : undefined;
				const rawDebris = clinRecord && "debrisScore" in clinRecord ? clinRecord.debrisScore : undefined;
				const fedorovScore = typeof rawFedorov === "number" ? rawFedorov : undefined;
				const debrisScore = typeof rawDebris === "number" ? rawDebris : undefined;
				fedorovAssessments.push({
					toothNumber: t.toothNumber,
					...(fedorovScore !== undefined ? { fedorovScore } : {}),
					...(debrisScore !== undefined ? { debrisScore } : {}),
				});
			}
		}
		const fedorovVolodkina = calculateFedorovVolodkinaScore(fedorovAssessments);

		return reply.send({
			success: true,
			dentitionType: indicesResult.dentitionType,
			indices: {
				permanent: indicesResult.indices.permanent,
				primary: indicesResult.indices.primary,
				totalMixedIndex: indicesResult.indices.totalMixedIndex,
				cariesActivity: indicesResult.indices.cariesActivity,
				fedorovVolodkina,
			},
			counts: indicesResult.counts,
		});
		},
	});
}
