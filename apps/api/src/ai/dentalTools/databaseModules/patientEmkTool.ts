/**
 * patientEmkTool.ts — Получение электронной медицинской карты (ЭМК), аллергий и одонтограммы.
 * Мандаты: 8b (<= 120 строк), 8e (автономия врача), 8x (живой клинический язык).
 */

import { formatKopecksToRub } from "@dental/shared";
import { and, desc, eq, ilike, or } from "drizzle-orm";
import { z } from "zod";
import {
	imagingStudies,
	patientDrugAllergies,
	patientInvoices,
	patients,
	toothStates,
	treatmentPlans,
	visits,
} from "../../../db/schema.js";
import { escapeLikePattern } from "../../../lib/sqlLike.js";
import { type DentalToolContext, type DentalToolEntry, createOpenAIToolDefinition } from "../types.js";
import { withToolTenantDb } from "./dbTypes.js";
import {
	checkToolPermissionWithOverrides,
	isNonSoloDoctorRole,
	type ToolErrorOutcome,
} from "./domainToolGuards.js";

export const getPatientEmrSchema = z.object({
	patientId: z.string().uuid("Некорректный UUID пациента").optional().describe("Идентификатор пациента в CRM (если опущен, берётся активный пациент из контекста)"),
	query: z.string().min(1).optional().describe("ФИО или номер телефона пациента для поиска (если patientId неизвестен)"),
});

export type GetPatientEmrInput = z.infer<typeof getPatientEmrSchema>;

export interface GetPatientEmrResult {
	readonly found: boolean;
	readonly message?: string;
	readonly patient?: {
		readonly id: string;
		readonly fullName: string;
		readonly birthDate: string | null;
		readonly phone: string | null;
		readonly weightKg: number | null;
		readonly notes: string | null;
	};
	readonly allergies?: readonly {
		readonly allergenGroup: string;
		readonly drugInnLatin: string | null;
		readonly severity: string;
		readonly manifestations: string;
	}[];
	readonly toothStates?: readonly {
		readonly toothNumber: number;
		readonly state: string;
		readonly surfaces: unknown;
		readonly notes: string | null;
	}[];
	readonly recentVisits?: readonly {
		readonly id: string;
		readonly status: string;
		readonly diagnosis: string | null;
		readonly createdAt: Date;
	}[];
	readonly activeTreatmentPlans?: readonly {
		readonly id: string;
		readonly name: string;
		readonly status: string;
		readonly totalPriceKopecks: string;
		readonly totalPriceFormatted: string;
	}[];
	readonly openInvoices?: readonly {
		readonly id: string;
		readonly status: string;
		readonly totalPriceKopecks: string;
		readonly totalPriceFormatted: string;
		readonly createdAt: Date;
	}[];
	readonly recentImagingStudies?: readonly {
		readonly id: string;
		readonly kind: string;
		readonly title: string;
		readonly toothCode: string | null;
		readonly capturedAt: Date;
	}[];
}

export async function handleGetPatientEmr(
	args: GetPatientEmrInput,
	context: DentalToolContext,
): Promise<GetPatientEmrResult | ToolErrorOutcome> {
	const permDenied = await checkToolPermissionWithOverrides(context, "clinical.read", {
		allowSoloDoctorOverride: true,
	});
	if (permDenied) return permDenied;
	const orgId = context.organizationId;
	const resolvedPatientId = args.patientId || (!args.query ? context.patientId : undefined);
	if (!resolvedPatientId && !args.query) {
		return { found: false, message: "Для поиска медицинской карты необходимо указать patientId или query (ФИО/телефон)." };
	}

	return await withToolTenantDb(
		context,
		async (activeDb) => {
			let targetPatient: typeof patients.$inferSelect | undefined;
			if (resolvedPatientId) {
				const rows = await activeDb.select().from(patients).where(and(eq(patients.organizationId, orgId), eq(patients.id, resolvedPatientId))).limit(1);
				targetPatient = rows[0];
			} else if (args.query) {
				const searchPattern = `%${escapeLikePattern(args.query.trim())}%`;
				const rows = await activeDb.select().from(patients).where(and(eq(patients.organizationId, orgId), or(ilike(patients.fullName, searchPattern), ilike(patients.phone, searchPattern)))).limit(1);
				targetPatient = rows[0];
			}

			if (!targetPatient) {
				return { found: false, message: "Пациент не найден в базе данных организации." };
			}

			const allergiesRows = await activeDb.select().from(patientDrugAllergies).where(and(eq(patientDrugAllergies.organizationId, orgId), eq(patientDrugAllergies.patientId, targetPatient.id)));
			const toothRows = await activeDb.select().from(toothStates).where(and(eq(toothStates.organizationId, orgId), eq(toothStates.patientId, targetPatient.id)));
			const visitRows = await activeDb.select().from(visits).where(and(eq(visits.organizationId, orgId), eq(visits.patientId, targetPatient.id))).orderBy(desc(visits.createdAt)).limit(5);
			const planRows = await activeDb
				.select({
					id: treatmentPlans.id,
					name: treatmentPlans.name,
					status: treatmentPlans.status,
					totalPriceKopecks: treatmentPlans.totalPriceKopecks,
				})
				.from(treatmentPlans)
				.where(and(eq(treatmentPlans.organizationId, orgId), eq(treatmentPlans.patientId, targetPatient.id)))
				.orderBy(desc(treatmentPlans.updatedAt))
				.limit(5);
			const invoiceRows = await activeDb
				.select({
					id: patientInvoices.id,
					status: patientInvoices.status,
					totalPriceKopecks: patientInvoices.totalPriceKopecks,
					createdAt: patientInvoices.createdAt,
				})
				.from(patientInvoices)
				.where(and(eq(patientInvoices.organizationId, orgId), eq(patientInvoices.patientId, targetPatient.id)))
				.orderBy(desc(patientInvoices.createdAt))
				.limit(10);
			const studyRows = await activeDb
				.select({
					id: imagingStudies.id,
					kind: imagingStudies.kind,
					title: imagingStudies.title,
					toothCode: imagingStudies.toothCode,
					capturedAt: imagingStudies.capturedAt,
				})
				.from(imagingStudies)
				.where(and(eq(imagingStudies.organizationId, orgId), eq(imagingStudies.patientId, targetPatient.id)))
				.orderBy(desc(imagingStudies.capturedAt))
				.limit(5);

			const hideInvoices = isNonSoloDoctorRole(context);
			const openInvoices = hideInvoices
				? []
				: invoiceRows
						.filter(
							(inv) =>
								inv.status !== "paid" &&
								inv.status !== "refunded" &&
								inv.status !== "cancelled" &&
								inv.status !== "voided",
						)
						.map((inv) => ({
							id: inv.id,
							status: inv.status,
							totalPriceKopecks: inv.totalPriceKopecks.toString(),
							totalPriceFormatted: formatKopecksToRub(inv.totalPriceKopecks),
							createdAt: inv.createdAt,
						}));

			const allergiesFormatted = allergiesRows.map((a) => ({
				allergenGroup: a.allergenGroup,
				drugInnLatin: a.drugInnLatin,
				severity: a.reactionSeverity,
				manifestations: a.clinicalManifestations,
			}));
			const weightNum = targetPatient.weightKg ? Number.parseFloat(targetPatient.weightKg) : null;
			return {
				found: true,
				patient: {
					id: targetPatient.id,
					fullName: targetPatient.fullName,
					birthDate: targetPatient.birthDate,
					phone: targetPatient.phone,
					weightKg: Number.isNaN(weightNum) ? null : weightNum,
					notes: targetPatient.notes,
				},
				...(allergiesFormatted.length > 0 ? { allergies: allergiesFormatted } : {}),
				toothStates: toothRows.map((t) => ({ toothNumber: t.toothNumber, state: t.state, surfaces: t.surfaces, notes: t.notes })),
				recentVisits: visitRows.map((v) => ({ id: v.id, status: v.status, diagnosis: v.diagnosis, createdAt: v.createdAt })),
				activeTreatmentPlans: planRows.map((p) => ({
					id: p.id,
					name: p.name,
					status: p.status,
					totalPriceKopecks: p.totalPriceKopecks.toString(),
					totalPriceFormatted: formatKopecksToRub(p.totalPriceKopecks),
				})),
				openInvoices,
				recentImagingStudies: studyRows.map((s) => ({
					id: s.id,
					kind: s.kind,
					title: s.title,
					toothCode: s.toothCode,
					capturedAt: s.capturedAt,
				})),
			};
		},
		{ readOnly: true },
	);
}

export const getPatientEmrTool: DentalToolEntry<typeof getPatientEmrSchema> = {
	name: "get_patient_emr_and_odontogram",
	description: "Запрос реальной электронной медицинской карты (ЭМК), аллергостатуса и зубной формулы пациента из PostgreSQL 18.",
	schema: getPatientEmrSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition("get_patient_emr_and_odontogram", "Получение данных медицинской карты, аллергий и одонтограммы пациента.", getPatientEmrSchema),
	handler: handleGetPatientEmr,
};

export const patientEmkTool = getPatientEmrTool;

