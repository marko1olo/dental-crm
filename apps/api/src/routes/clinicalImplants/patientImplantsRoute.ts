import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantQuery, type TenantQueryContext } from "../../core/routeFactories.js";
import { patients, patientImplantInstallations } from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";

const patientParamsSchema = z
	.object({
		patientId: z.string().uuid(),
	})
	.strict();

const surgeryImplantsQuerySchema = z
	.object({
		patientId: z.string().uuid().optional(),
		toothNumberFdi: z.coerce.number().int().optional(),
		limit: z.coerce.number().int().min(1).max(100).optional(),
	})
	.strict();

type SurgeryImplantsQuery = z.infer<typeof surgeryImplantsQuerySchema>;

function mapInstallationRow(
	inst: typeof patientImplantInstallations.$inferSelect,
	logError?: (err: unknown) => void,
) {
	let parsedNotes: Record<string, unknown> = {};
	try {
		if (inst.notes && inst.notes.startsWith("{")) {
			const rawParsed: unknown = JSON.parse(inst.notes);
			parsedNotes = isPlainRecord(rawParsed) ? rawParsed : {};
		}
	} catch (err) {
		logError?.(err);
	}

	const rawFinancials = isPlainRecord(inst.financialsJsonb) ? inst.financialsJsonb : null;
	const financials =
		rawFinancials && "financials" in rawFinancials
			? rawFinancials.financials
			: (rawFinancials ?? parsedNotes.financials ?? null);
	const deductedMaterials =
		rawFinancials && "deductedMaterials" in rawFinancials && Array.isArray(rawFinancials.deductedMaterials)
			? rawFinancials.deductedMaterials
			: (Array.isArray(parsedNotes.deductedMaterials) ? parsedNotes.deductedMaterials : []);

	return {
		...inst,
		catalogArticle: inst.catalogArticle ?? parsedNotes.sku ?? null,
		sku: inst.catalogArticle ?? parsedNotes.sku ?? null,
		expirationDate: inst.expirationDate ?? parsedNotes.expirationDate ?? null,
		connectionType: inst.connectionType ?? parsedNotes.connectionType ?? "internal_hex",
		financials,
		deductedMaterials,
		isImmediateLoadingFeasible:
			Boolean(parsedNotes.isImmediateLoadingFeasible) ||
			(rawFinancials && Boolean(rawFinancials.isImmediateLoadingFeasible)) ||
			(Number(inst.baselineIsq || 0) >= 70 && Number(inst.finalInsertionTorqueNcm || 0) >= 35),
	};
}

export function registerPatientImplantsRoute(app: FastifyInstance) {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/clinical/implants/patient/:patientId",
		permission: "clinical.read",
		authOptions: { allowClinicTokenWithoutStaff: false },
		handler: async ({ organizationId: orgId, principal, tx, request, reply, afterRead }) => {
			const staffRole = principal.role ?? null;
			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal.clinicalRole ?? null,
				canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
				isMedicalWorker: principal.isMedicalWorker,
			});
			if (!evalAccess.hasClinicalAccess) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.implants.read",
					role: staffRole,
					message: `Отказ в доступе к имплантологическому паспорту: ${evalAccess.reason}`,
				});
			}

			const parsedParams = patientParamsSchema.safeParse(request.params);
			if (!parsedParams.success) {
				return reply.code(400).send({
					error: "InvalidPatientId",
					message: "Некорректный идентификатор пациента (ожидается UUID).",
				});
			}
			const { patientId } = parsedParams.data;
			const [patientRow] = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
				.limit(1);
			if (!patientRow) {
				return reply.code(404).send({
					error: "PatientNotFound",
					message: "Пациент не найден в вашей клинике.",
				});
			}

			const rawInstallations = await tx
				.select()
				.from(patientImplantInstallations)
				.where(and(eq(patientImplantInstallations.patientId, patientId), eq(patientImplantInstallations.organizationId, orgId)))
				.orderBy(desc(patientImplantInstallations.installedAt))
				.limit(100);

			const installations = rawInstallations.map((inst) =>
				mapInstallationRow(inst, (err) => request.log.warn({ err, installationId: inst.id }, "[patientImplantsRoute] Failed to parse legacy JSON notes")),
			);

			afterRead(() =>
				auditMedicalAccessFromRequest(request, {
					organizationId: orgId,
					patientId,
					action: "VIEW_IMPLANT_PASSPORT",
					diagnosis: "Имплантологический паспорт",
				}),
			);

			return reply.send({ success: true, installations });
		},
	});

	const handleSurgeryImplantsQuery = async (
		{ organizationId: orgId, principal, tx, request, reply, afterRead }: TenantQueryContext,
		explicitPatientId?: string,
	) => {
		const staffRole = principal.role ?? null;
		const evalAccess = evaluateClinicalAccess(staffRole, {
			clinicalRole: principal.clinicalRole ?? null,
			canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
			isMedicalWorker: principal.isMedicalWorker,
		});
		if (!evalAccess.hasClinicalAccess) {
			return reply.code(403).send({
				error: "PermissionDenied",
				permission: "clinical.implants.read",
				role: staffRole,
				message: `Отказ в доступе к реестру имплантатов: ${evalAccess.reason}`,
			});
		}

		const parsedQuery = surgeryImplantsQuerySchema.safeParse(request.query ?? {});
		if (!parsedQuery.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректные параметры фильтрации реестра имплантатов.",
				details: parsedQuery.error.format(),
			});
		}
		const query = parsedQuery.data;
		const conditions = [eq(patientImplantInstallations.organizationId, orgId)];
		const rawParams = request.params;
		const paramPatientId =
			typeof rawParams === "object" && rawParams !== null && "patientId" in rawParams && typeof rawParams.patientId === "string"
				? rawParams.patientId
				: undefined;
		const effectivePatientId = explicitPatientId || paramPatientId || query.patientId;

		if (effectivePatientId) {
			if (!z.string().uuid().safeParse(effectivePatientId).success) {
				return reply.code(400).send({
					error: "InvalidPatientId",
					message: "Некорректный идентификатор пациента (ожидается UUID).",
				});
			}
			conditions.push(eq(patientImplantInstallations.patientId, effectivePatientId));
		}
		if (query.toothNumberFdi !== undefined) {
			const fdi = query.toothNumberFdi;
			const isPermanent =
				(fdi >= 11 && fdi <= 18) ||
				(fdi >= 21 && fdi <= 28) ||
				(fdi >= 31 && fdi <= 38) ||
				(fdi >= 41 && fdi <= 48);
			if (!Number.isInteger(fdi) || !isPermanent) {
				return reply.code(400).send({
					error: "InvalidFdiTooth",
					message: "Некорректный номер зуба FDI для имплантации (ожидается постоянный зуб: 11..18, 21..28, 31..38, 41..48). Установка дентальных имплантатов в молочный прикус (51..85) запрещена.",
				});
			}
			conditions.push(eq(patientImplantInstallations.toothNumberFdi, fdi));
		}

		const limit = query.limit ?? 50;

		const rawInstallations = await tx
			.select()
			.from(patientImplantInstallations)
			.where(and(...conditions))
			.orderBy(desc(patientImplantInstallations.installedAt))
			.limit(limit);

		const installations = rawInstallations.map((inst) =>
			mapInstallationRow(inst, (err) => request.log.warn({ err, installationId: inst.id }, "[patientImplantsRoute] Failed to parse legacy JSON notes")),
		);

		if (effectivePatientId) {
			afterRead(() =>
				auditMedicalAccessFromRequest(request, {
					organizationId: orgId,
					patientId: effectivePatientId,
					action: "VIEW_IMPLANT_PASSPORT",
					diagnosis: "Имплантологический паспорт",
				}),
			);
		}

		return reply.send({
			success: true,
			count: installations.length,
			implants: installations,
			installations,
		});
	};

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/clinical/implants",
		permission: "clinical.read",
		authOptions: { allowClinicTokenWithoutStaff: false },
		handler: async (ctx) => handleSurgeryImplantsQuery(ctx),
	});
}
