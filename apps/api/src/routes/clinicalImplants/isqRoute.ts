import {
	ImplantStabilityCalculator,
	recordIsqMeasurementSchema,
} from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation } from "../../core/routeFactories.js";
import { implantIsqMeasurements, patientImplantInstallations } from "../../db/schema.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";

export function registerIsqRoute(app: FastifyInstance) {
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/clinical/implants/:installationId/isq",
		permission: "clinical.write",
		authOptions: { allowAdminSecretBypass: true },
		idempotency: "optional_header",
		handler: async ({ organizationId: orgId, principal, tx, request, reply }) => {
			const staffRole = principal.role ?? null;
			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal.clinicalRole ?? null,
				canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
				isMedicalWorker: principal.isMedicalWorker,
			});
			if (!evalAccess.hasClinicalAccess) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.implants.write",
					role: staffRole,
					message: `Отказ в записи замера ISQ: ${evalAccess.reason}`,
				});
			}

			const rawParams = request.params;
			const rawInstallationId =
				typeof rawParams === "object" && rawParams !== null && "installationId" in rawParams
					? rawParams.installationId
					: undefined;
			const paramValidation = z.string().uuid().safeParse(rawInstallationId);
			if (!paramValidation.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор установки имплантата (ожидается UUID).",
				});
			}
			const installationId = paramValidation.data;

			const bodyObj = typeof request.body === "object" && request.body !== null ? request.body : {};
			const parsed = recordIsqMeasurementSchema.safeParse({ ...bodyObj, installationId });
			if (!parsed.success) {
				return reply.code(400).send({
					error: "IsqMeasurementValidationError",
					message: "Некорректные параметры измерения ISQ.",
					details: parsed.error.format(),
				});
			}
			const input = parsed.data;

			const [installation] = await tx
				.select()
				.from(patientImplantInstallations)
				.where(and(eq(patientImplantInstallations.id, installationId), eq(patientImplantInstallations.organizationId, orgId)))
				.orderBy(asc(patientImplantInstallations.id))
				.for("update")
				.limit(1);

			if (!installation) {
				return reply.code(404).send({ error: "ImplantInstallationNotFound", message: "Карточка установленного имплантата не найдена." });
			}

			const { isqMean, isqAnisotropyDelta } = ImplantStabilityCalculator.calculateMeanIsq(
				input.isqMesiodistal,
				input.isqBuccolingual,
				input.isqDistopalatal,
			);

			if (isqMean === null) {
				return reply.code(400).send({
					error: "IsqMeasurementValidationError",
					message: "Невозможно рассчитать среднее значение ISQ: отсутствуют валидные клинические замеры стабильности Osstell RFA.",
				});
			}

			const { status, decisionRationale, isBiologicalDip } = ImplantStabilityCalculator.evaluateLoadingProtocol(
				isqMean,
				Number(installation.finalInsertionTorqueNcm),
				input.daysPostOp,
			);

			const [measurement] = await tx
				.insert(implantIsqMeasurements)
				.values({
					organizationId: orgId,
					installationId,
					measuredByDoctorId: principal.userId ?? null,
					visitId: input.visitId ?? null,
					daysPostOp: input.daysPostOp,
					isqMesiodistal: input.isqMesiodistal,
					isqBuccolingual: input.isqBuccolingual,
					isqDistopalatal: input.isqDistopalatal ?? null,
					isqMean: String(isqMean),
					isqAnisotropyDelta: isqAnisotropyDelta ?? 0,
					stabilityStatus: status,
					recommendedLoadingDecision: decisionRationale,
					isBiologicalDipDetected: isBiologicalDip,
					smartpegCode: input.smartpegCode ?? null,
					notes: input.notes ?? null,
				})
				.returning();

			return reply.code(201).send({
				success: true,
				measurement,
				evaluation: { status, decisionRationale, isBiologicalDip },
			});
		},
	});
}
