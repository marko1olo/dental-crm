/**
 * trainingSandboxService.ts — Жизненный цикл изолированной учебной песочницы (`isTrainingSandbox = true`).
 * Создаёт и безопасно удаляет только учебные записи без затрагивания живых пациентов, кассы и ККТ.
 */

import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import {
	appointments,
	fiscalReceiptQueue,
	invoiceItems,
	organizations,
	patientInvoices,
	patients,
	payments,
	treatmentItems,
	treatmentPlans,
	userOnboardingProgress,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import {
	BOOKABLE_CLINICAL_ROLES,
	isBookableClinician,
} from "../publicBooking/slotAvailabilityEngine.js";

export interface TrainingSandboxSnapshot {
	readonly active: boolean;
	readonly patientId: string | null;
	readonly appointmentId: string | null;
	readonly visitId: string | null;
	readonly treatmentPlanId: string | null;
	readonly invoiceId: string | null;
	readonly expiresAt: string | null;
}

export interface TrainingSandboxPurgeResult {
	readonly cleared: boolean;
	readonly deletedPatientsCount: number;
	readonly deletedAppointmentsCount: number;
	readonly deletedVisitsCount: number;
	readonly deletedInvoicesCount: number;
}

export async function ensureTrainingSandboxInTx(
	tx: TenantDb,
	orgId: string,
	userId: string | null,
	roleTrackId?: string,
): Promise<TrainingSandboxSnapshot> {
	const existingSandboxPatients = await tx
		.select({ id: patients.id })
		.from(patients)
		.where(and(eq(patients.organizationId, orgId), eq(patients.isTrainingSandbox, true)))
		.orderBy(asc(patients.createdAt));
	const existingPatient = existingSandboxPatients[0];

	const now = new Date();
	const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

	if (existingPatient) {
		const [existingAppt] = await tx
			.select({ id: appointments.id })
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, orgId),
					eq(appointments.patientId, existingPatient.id),
					eq(appointments.isTrainingSandbox, true),
				),
			)
			.limit(1);
		const [existingVisit] = await tx
			.select({ id: visits.id })
			.from(visits)
			.where(
				and(
					eq(visits.organizationId, orgId),
					eq(visits.patientId, existingPatient.id),
					eq(visits.isTrainingSandbox, true),
				),
			)
			.limit(1);
		const [existingPlan] = await tx
			.select({ id: treatmentPlans.id })
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.organizationId, orgId),
					eq(treatmentPlans.patientId, existingPatient.id),
				),
			)
			.limit(1);
		const [existingInvoice] = await tx
			.select({ id: patientInvoices.id })
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.organizationId, orgId),
					eq(patientInvoices.patientId, existingPatient.id),
					eq(patientInvoices.isTrainingSandbox, true),
				),
			)
			.limit(1);

		if (userId) {
			await upsertSandboxProgressInTx(tx, orgId, userId, existingPatient.id, expiresAt, roleTrackId);
		}

		return {
			active: true,
			patientId: existingPatient.id,
			appointmentId: existingAppt?.id ?? null,
			visitId: existingVisit?.id ?? null,
			treatmentPlanId: existingPlan?.id ?? null,
			invoiceId: existingInvoice?.id ?? null,
			expiresAt: expiresAt.toISOString(),
		};
	}

	const [sandboxPatient] = await tx
		.insert(patients)
		.values({
			organizationId: orgId,
			fullName: "Тестовый пациент (Учебный режим)",
			birthDate: "1990-05-15",
			phone: "+79000000001",
			notes: "Учебная песочница DENTE CRM: данные изолированы от кассы, ККТ, ЗП и P&L.",
			isTrainingSandbox: true,
		})
		.returning({ id: patients.id });

	if (!sandboxPatient) {
		throw new Error("Не удалось создать учебного пациента песочницы");
	}

	let firstDoctor: { id: string } | undefined;
	if (userId) {
		const [actorUser] = await tx
			.select({ id: users.id })
			.from(users)
			.where(and(eq(users.organizationId, orgId), eq(users.id, userId), eq(users.isActive, true)))
			.limit(1);
		firstDoctor = actorUser;
	} else {
		const [orgRow] = await tx
			.select({ clinicMode: organizations.clinicMode })
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);
		const sandboxDoctors = await tx
			.select({
				id: users.id,
				role: users.role,
				specialties: users.specialties,
				isMedicalWorker: users.isMedicalWorker,
			})
			.from(users)
			.where(
				and(
					eq(users.organizationId, orgId),
					eq(users.isActive, true),
					eq(users.isMedicalWorker, true),
					inArray(users.role, [...BOOKABLE_CLINICAL_ROLES]),
				),
			)
			.orderBy(
				sql`CASE WHEN ${users.role} = 'doctor' THEN 0 ELSE 1 END`,
				asc(users.createdAt),
				asc(users.id),
			)
			.limit(200);
		firstDoctor = sandboxDoctors.find(
			(doc) =>
				doc.isMedicalWorker !== false &&
				isBookableClinician(doc.role, orgRow?.clinicMode, doc.specialties),
		);
	}

	const startsAt = new Date(now);
	startsAt.setMinutes(0, 0, 0);
	startsAt.setHours(startsAt.getHours() + 1);
	const endsAt = new Date(startsAt.getTime() + 60 * 60 * 1000);

	const [sandboxAppt] = await tx
		.insert(appointments)
		.values({
			organizationId: orgId,
			patientId: sandboxPatient.id,
			doctorUserId: firstDoctor?.id ?? null,
			status: "planned",
			startsAt,
			endsAt,
			reason: "Первичный осмотр (учебный приём)",
			comment: "Учебная запись песочницы",
			isTrainingSandbox: true,
		})
		.returning({ id: appointments.id });

	const [sandboxVisit] = await tx
		.insert(visits)
		.values({
			organizationId: orgId,
			patientId: sandboxPatient.id,
			appointmentId: sandboxAppt?.id ?? null,
			status: "draft",
			complaint: "Учебный осмотр полости рта (песочница)",
			diagnosis: "K02.1 Кариес дентина (учебный пример)",
			isTrainingSandbox: true,
		})
		.returning({ id: visits.id });

	const [sandboxPlan] = await tx
		.insert(treatmentPlans)
		.values({
			organizationId: orgId,
			patientId: sandboxPatient.id,
			doctorId: firstDoctor?.id ?? null,
			title: "Учебный план лечения",
			name: "Учебный план лечения",
			status: "Draft",
			totalPrice: "3500.00",
			totalPriceKopecks: 350_000n,
		})
		.returning({ id: treatmentPlans.id });

	const [sandboxInvoice] = await tx
		.insert(patientInvoices)
		.values({
			organizationId: orgId,
			patientId: sandboxPatient.id,
			treatmentPlanId: sandboxPlan?.id ?? null,
			visitId: sandboxVisit?.id ?? null,
			totalPriceKopecks: 350_000n,
			status: "draft",
			isTrainingSandbox: true,
		})
		.returning({ id: patientInvoices.id });

	if (userId) {
		await upsertSandboxProgressInTx(tx, orgId, userId, sandboxPatient.id, expiresAt, roleTrackId);
	}

	return {
		active: true,
		patientId: sandboxPatient.id,
		appointmentId: sandboxAppt?.id ?? null,
		visitId: sandboxVisit?.id ?? null,
		treatmentPlanId: sandboxPlan?.id ?? null,
		invoiceId: sandboxInvoice?.id ?? null,
		expiresAt: expiresAt.toISOString(),
	};
}

async function upsertSandboxProgressInTx(
	tx: TenantDb,
	orgId: string,
	userId: string,
	sandboxPatientId: string,
	expiresAt: Date,
	roleTrackId?: string,
): Promise<void> {
	const [userRow] = await tx
		.select({ id: users.id, role: users.role })
		.from(users)
		.where(and(eq(users.organizationId, orgId), eq(users.id, userId)))
		.limit(1);
	if (!userRow) return;

	const trackId = roleTrackId || userRow.role || "owner";
	const now = new Date();
	await tx
		.insert(userOnboardingProgress)
		.values({
			organizationId: orgId,
			userId,
			roleTrackId: trackId,
			status: "in_progress",
			startedAt: now,
			trainingSandboxPatientId: sandboxPatientId,
			trainingSandboxExpiresAt: expiresAt,
			updatedAt: now,
		})
		.onConflictDoUpdate({
			target: [userOnboardingProgress.organizationId, userOnboardingProgress.userId],
			set: {
				trainingSandboxPatientId: sandboxPatientId,
				trainingSandboxExpiresAt: expiresAt,
				updatedAt: now,
			},
		});
}

export async function purgeTrainingSandboxInTx(
	tx: TenantDb,
	orgId: string,
	userId: string | null,
): Promise<TrainingSandboxPurgeResult> {
	const sandboxPatients = await tx
		.select({ id: patients.id })
		.from(patients)
		.where(and(eq(patients.organizationId, orgId), eq(patients.isTrainingSandbox, true)));
	const sandboxPatientIds = sandboxPatients.map((p) => p.id);

	const sandboxVisitsWhere =
		sandboxPatientIds.length > 0
			? and(
					eq(visits.organizationId, orgId),
					or(eq(visits.isTrainingSandbox, true), inArray(visits.patientId, sandboxPatientIds)),
				)
			: and(eq(visits.organizationId, orgId), eq(visits.isTrainingSandbox, true));
	const sandboxVisits = await tx.select({ id: visits.id }).from(visits).where(sandboxVisitsWhere);
	const sandboxVisitIds = sandboxVisits.map((v) => v.id);

	const sandboxInvoicesWhere =
		sandboxPatientIds.length > 0
			? and(
					eq(patientInvoices.organizationId, orgId),
					or(
						eq(patientInvoices.isTrainingSandbox, true),
						inArray(patientInvoices.patientId, sandboxPatientIds),
					),
				)
			: and(eq(patientInvoices.organizationId, orgId), eq(patientInvoices.isTrainingSandbox, true));
	const sandboxInvoices = await tx
		.select({ id: patientInvoices.id })
		.from(patientInvoices)
		.where(sandboxInvoicesWhere);
	const sandboxInvoiceIds = sandboxInvoices.map((inv) => inv.id);

	if (sandboxVisitIds.length > 0) {
		await tx
			.delete(fiscalReceiptQueue)
			.where(
				and(
					eq(fiscalReceiptQueue.organizationId, orgId),
					inArray(fiscalReceiptQueue.visitId, sandboxVisitIds),
				),
			);
	}

	if (sandboxPatientIds.length > 0) {
		await tx
			.delete(payments)
			.where(and(eq(payments.organizationId, orgId), inArray(payments.patientId, sandboxPatientIds)));
	}

	if (sandboxInvoiceIds.length > 0) {
		await tx
			.delete(invoiceItems)
			.where(
				and(
					eq(invoiceItems.organizationId, orgId),
					inArray(invoiceItems.invoiceId, sandboxInvoiceIds),
				),
			);
	}

	let deletedInvoicesCount = 0;
	if (sandboxInvoiceIds.length > 0) {
		const deletedInvoices = await tx
			.delete(patientInvoices)
			.where(
				and(
					eq(patientInvoices.organizationId, orgId),
					inArray(patientInvoices.id, sandboxInvoiceIds),
				),
			)
			.returning({ id: patientInvoices.id });
		deletedInvoicesCount = deletedInvoices.length;
	}

	if (sandboxPatientIds.length > 0 || sandboxVisitIds.length > 0) {
		const diaryConds = [
			sandboxPatientIds.length > 0 ? inArray(visitDiaries.patientId, sandboxPatientIds) : undefined,
			sandboxVisitIds.length > 0 ? inArray(visitDiaries.visitId, sandboxVisitIds) : undefined,
		].filter((c): c is NonNullable<typeof c> => Boolean(c));
		if (diaryConds.length > 0) {
			await tx
				.delete(visitDiaries)
				.where(and(eq(visitDiaries.organizationId, orgId), or(...diaryConds)));
		}

		const itemConds = [
			sandboxPatientIds.length > 0 ? inArray(treatmentItems.patientId, sandboxPatientIds) : undefined,
			sandboxVisitIds.length > 0 ? inArray(treatmentItems.visitId, sandboxVisitIds) : undefined,
		].filter((c): c is NonNullable<typeof c> => Boolean(c));
		if (itemConds.length > 0) {
			await tx
				.delete(treatmentItems)
				.where(and(eq(treatmentItems.organizationId, orgId), or(...itemConds)));
		}
	}

	if (sandboxPatientIds.length > 0) {
		await tx
			.delete(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.organizationId, orgId),
					inArray(treatmentPlans.patientId, sandboxPatientIds),
				),
			);
	}

	let deletedVisitsCount = 0;
	if (sandboxVisitIds.length > 0) {
		const deletedVisits = await tx
			.delete(visits)
			.where(and(eq(visits.organizationId, orgId), inArray(visits.id, sandboxVisitIds)))
			.returning({ id: visits.id });
		deletedVisitsCount = deletedVisits.length;
	}

	const apptsWhere =
		sandboxPatientIds.length > 0
			? and(
					eq(appointments.organizationId, orgId),
					or(
						eq(appointments.isTrainingSandbox, true),
						inArray(appointments.patientId, sandboxPatientIds),
					),
				)
			: and(eq(appointments.organizationId, orgId), eq(appointments.isTrainingSandbox, true));
	const deletedAppts = await tx
		.delete(appointments)
		.where(apptsWhere)
		.returning({ id: appointments.id });

	await tx
		.update(userOnboardingProgress)
		.set({
			trainingSandboxPatientId: null,
			trainingSandboxExpiresAt: null,
			updatedAt: new Date(),
		})
		.where(
			userId
				? and(
						eq(userOnboardingProgress.organizationId, orgId),
						eq(userOnboardingProgress.userId, userId),
					)
				: eq(userOnboardingProgress.organizationId, orgId),
		);

	let deletedPatientsCount = 0;
	if (sandboxPatientIds.length > 0) {
		const deletedPatients = await tx
			.delete(patients)
			.where(
				and(
					eq(patients.organizationId, orgId),
					eq(patients.isTrainingSandbox, true),
					inArray(patients.id, sandboxPatientIds),
				),
			)
			.returning({ id: patients.id });
		deletedPatientsCount = deletedPatients.length;
	}

	return {
		cleared: true,
		deletedPatientsCount,
		deletedAppointmentsCount: deletedAppts.length,
		deletedVisitsCount,
		deletedInvoicesCount,
	};
}
