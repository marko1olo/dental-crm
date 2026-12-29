import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { formatShortEntityCode } from "@dental/shared";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { resolveSafePublicOrigin } from "../../lib/publicOrigin.js";
import {
	implantIsqMeasurements,
	organizations,
	patientImplantInstallations,
	patients,
	users,
	warrantyCertificates,
} from "../../db/schema.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";

const paramsSchema = z
	.object({
		installationId: z.string().uuid(),
	})
	.strict();

function asPlainRecord(value: unknown): Record<string, unknown> | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value)) {
		out[k] = v;
	}
	return out;
}

export function registerPassportRoute(app: FastifyInstance) {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/clinical/implants/:installationId/passport",
		permission: "clinical.read",
		authOptions: { requireStaffToken: true },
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
					message: `Отказ в доступе к паспорту имплантата: ${evalAccess.reason}`,
				});
			}

			const parsedParams = paramsSchema.safeParse(request.params);
			if (!parsedParams.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор установки имплантата (ожидается UUID).",
					details: parsedParams.error.format(),
				});
			}

			const { installationId } = parsedParams.data;
			const [installation] = await tx
				.select()
				.from(patientImplantInstallations)
				.where(and(eq(patientImplantInstallations.id, installationId), eq(patientImplantInstallations.organizationId, orgId)))
				.limit(1);

			if (!installation) {
				return reply.code(404).send({ error: "ImplantInstallationNotFound", message: "Паспорт имплантата не найден." });
			}

			const [patient] = await tx
				.select()
				.from(patients)
				.where(and(eq(patients.id, installation.patientId), eq(patients.organizationId, orgId)))
				.limit(1);

			let doctorName = "Хирург-имплантолог";
			if (installation.surgeonDoctorId) {
				const [doc] = await tx
					.select()
					.from(users)
					.where(and(eq(users.id, installation.surgeonDoctorId), eq(users.organizationId, orgId)))
					.limit(1);
				if (doc) doctorName = doc.fullName;
			}

			const [org] = await tx.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
			const isqHistory = await tx
				.select()
				.from(implantIsqMeasurements)
				.where(and(eq(implantIsqMeasurements.installationId, installationId), eq(implantIsqMeasurements.organizationId, orgId)))
				.orderBy(implantIsqMeasurements.daysPostOp);

			const canonicalPassportId = `IMP-PASSPORT-${installation.toothNumberFdi}-${installation.id.slice(0, 8).toUpperCase()}`;
			const [certificate] = await tx
				.select()
				.from(warrantyCertificates)
				.where(
					and(
						eq(warrantyCertificates.certificateNumber, canonicalPassportId),
						eq(warrantyCertificates.organizationId, orgId),
					),
				)
				.limit(1);

			let parsedNotes: Record<string, unknown> = {};
			try {
				if (installation.notes && installation.notes.startsWith("{")) {
					const rawParsed: unknown = JSON.parse(installation.notes);
					parsedNotes = asPlainRecord(rawParsed) ?? {};
				}
			} catch (err) {
				request.log.warn({ err, installationId }, "[passportRoute] Failed to parse legacy JSON notes");
			}

			const rawFinancials = asPlainRecord(installation.financialsJsonb);
			const financialsObj =
				rawFinancials && "financials" in rawFinancials
					? rawFinancials.financials
					: (rawFinancials ?? parsedNotes.financials ?? null);
			const deductedMaterials =
				rawFinancials && "deductedMaterials" in rawFinancials && Array.isArray(rawFinancials.deductedMaterials)
					? rawFinancials.deductedMaterials
					: (Array.isArray(parsedNotes.deductedMaterials) ? parsedNotes.deductedMaterials : []);

			const baseSite = resolveSafePublicOrigin(request, {
				explicitOrigin: org?.website,
				envKeys: ["PUBLIC_APP_URL", "PUBLIC_APP_ORIGIN", "DENTE_PUBLIC_ORIGIN"],
				logger: request.log,
			});
			const qrVerificationUrl = baseSite
				? `${baseSite}/#/portal/warranty?cert=${canonicalPassportId}`
				: null;

			const adminProf = asPlainRecord(patient?.administrativeProfile);
			const rawCardNumber = typeof adminProf?.cardNumber === "string" ? adminProf.cardNumber.trim() : "";
			const patientCardNumber = rawCardNumber || (patient?.id ? `ЭМК-${formatShortEntityCode(patient.id, 8)}` : null);

			const passportData = {
				passportId: canonicalPassportId,
				installationId: installation.id,
				toothFdi: installation.toothNumberFdi,
				installedAt: installation.installedAt,
				implantBrand: installation.implantBrand,
				connectionType: installation.connectionType ?? parsedNotes.connectionType ?? null,
				diameterMm: Number(installation.implantDiameterMm),
				lengthMm: Number(installation.implantLengthMm),
				lotNumber: installation.lotNumber,
				serialNumber: installation.serialNumber,
				catalogArticle: installation.catalogArticle ?? parsedNotes.sku ?? null,
				sku: installation.catalogArticle ?? parsedNotes.sku ?? null,
				expirationDate: installation.expirationDate ?? parsedNotes.expirationDate ?? null,
				boneDensityClass: installation.boneDensityClass,
				torqueNcm: Number(installation.finalInsertionTorqueNcm),
				baselineIsq: installation.baselineIsq,
				protocol: installation.initialProtocol,
				graftMaterial: installation.boneGraftMaterial,
				membraneUsed: installation.membraneUsed,
				isGuidedSurgery: installation.isGuidedSurgery,
				guidedSleeveDiameterMm: installation.guidedSleeveDiameterMm ? Number(installation.guidedSleeveDiameterMm) : null,
				guidedSleeveOffsetMm: installation.guidedSleeveOffsetMm ? Number(installation.guidedSleeveOffsetMm) : null,
				surgicalGuideTemplateId: installation.surgicalGuideTemplateId ?? null,
				clinicName: org?.name?.trim() || "",
				patientName: patient?.fullName?.trim() ?? "",
				patientCardNumber,
				doctorName,
				qrVerificationUrl,
				isqHistory,
				warrantyCertificate: certificate ?? null,
				financials: financialsObj,
				deductedMaterials,
				notes:
					installation.notes && !installation.notes.startsWith("{")
						? installation.notes
						: (typeof parsedNotes.userNotes === "string" ? parsedNotes.userNotes : null),
			};

			afterRead(() =>
				auditMedicalAccessFromRequest(request, {
					organizationId: orgId,
					patientId: installation.patientId,
					action: "VIEW_IMPLANT_PASSPORT",
					diagnosis: "Имплантологический паспорт",
				}),
			);

			return reply.send({ success: true, passport: passportData });
		},
	});
}
