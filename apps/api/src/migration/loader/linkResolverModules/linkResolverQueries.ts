import { and, asc, eq, gt } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	appointments,
	chairs,
	clinics,
	familyGroups,
	migrationEntityLinks,
	patientInvoices,
	patients,
	payments,
	serviceCatalogItems,
	treatmentPlans,
	users,
	visits,
} from "../../../db/schema.js";
import type { HydratedLinkSnapshot } from "./linkResolverTypes.js";

export const DEFAULT_LINK_RESOLVER_PAGE_SIZE = 2000;

/** Keyset-пагинация по возрастающему `id` без смещения `OFFSET` и утечки OOM. */
export async function fetchKeysetById<T extends { id: string }>(
	pageSize: number,
	fetchPage: (lastId: string | null, limit: number) => Promise<T[]>,
): Promise<T[]> {
	const collected: T[] = [];
	const safeLimit = Math.max(1, Math.min(pageSize, 10_000));
	let lastId: string | null = null;
	for (;;) {
		const page = await fetchPage(lastId, safeLimit);
		if (page.length === 0) break;
		for (const row of page) {
			collected.push(row);
		}
		if (page.length < safeLimit) break;
		const tail = page[page.length - 1];
		if (!tail || tail.id === lastId) break;
		lastId = tail.id;
	}
	return collected;
}

/**
 * Загружает срез связей и целевых таблиц организации через keyset-курсоры (`id > lastId`)
 * строго внутри переданной транзакции `tx`.
 */
export async function loadHydratedLinkSnapshot(
	tx: TenantDb,
	organizationId: string,
	sourceSystem: string,
	pageSize = DEFAULT_LINK_RESOLVER_PAGE_SIZE,
): Promise<HydratedLinkSnapshot> {
	const linkRows = await fetchKeysetById(pageSize, (lastId, limit) =>
		tx
			.select({
				id: migrationEntityLinks.id,
				entityKind: migrationEntityLinks.entityKind,
				sourceEntityId: migrationEntityLinks.sourceEntityId,
				naturalKey: migrationEntityLinks.naturalKey,
				targetEntityId: migrationEntityLinks.targetEntityId,
			})
			.from(migrationEntityLinks)
			.where(
				lastId
					? and(
							eq(migrationEntityLinks.organizationId, organizationId),
							eq(migrationEntityLinks.sourceSystem, sourceSystem),
							gt(migrationEntityLinks.id, lastId),
						)
					: and(
							eq(migrationEntityLinks.organizationId, organizationId),
							eq(migrationEntityLinks.sourceSystem, sourceSystem),
						),
			)
			.orderBy(asc(migrationEntityLinks.id))
			.limit(limit),
	);
	const clinicRows = await fetchKeysetById(pageSize, (lastId, limit) =>
		tx
			.select({ id: clinics.id, name: clinics.name, phone: clinics.phone })
			.from(clinics)
			.where(
				lastId
					? and(eq(clinics.organizationId, organizationId), gt(clinics.id, lastId))
					: eq(clinics.organizationId, organizationId),
			)
			.orderBy(asc(clinics.id))
			.limit(limit),
	);
	const chairRows = await fetchKeysetById(pageSize, (lastId, limit) =>
		tx
			.select({ id: chairs.id, clinicId: chairs.clinicId, name: chairs.name })
			.from(chairs)
			.where(
				lastId
					? and(eq(chairs.organizationId, organizationId), gt(chairs.id, lastId))
					: eq(chairs.organizationId, organizationId),
			)
			.orderBy(asc(chairs.id))
			.limit(limit),
	);
	const userRows = await fetchKeysetById(pageSize, (lastId, limit) =>
		tx
			.select({
				id: users.id,
				fullName: users.fullName,
				phone: users.phone,
				email: users.email,
				snils: users.snils,
			})
			.from(users)
			.where(
				lastId
					? and(eq(users.organizationId, organizationId), gt(users.id, lastId))
					: eq(users.organizationId, organizationId),
			)
			.orderBy(asc(users.id))
			.limit(limit),
	);
	const serviceRows = await fetchKeysetById(pageSize, (lastId, limit) =>
		tx
			.select({
				id: serviceCatalogItems.id,
				code: serviceCatalogItems.code,
				order804nCode: serviceCatalogItems.order804nCode,
				title: serviceCatalogItems.title,
			})
			.from(serviceCatalogItems)
			.where(
				lastId
					? and(
							eq(serviceCatalogItems.organizationId, organizationId),
							gt(serviceCatalogItems.id, lastId),
						)
					: eq(serviceCatalogItems.organizationId, organizationId),
			)
			.orderBy(asc(serviceCatalogItems.id))
			.limit(limit),
	);
	const familyRows = await fetchKeysetById(pageSize, (lastId, limit) =>
		tx
			.select({
				id: familyGroups.id,
				name: familyGroups.name,
				groupName: familyGroups.groupName,
			})
			.from(familyGroups)
			.where(
				lastId
					? and(
							eq(familyGroups.organizationId, organizationId),
							gt(familyGroups.id, lastId),
						)
					: eq(familyGroups.organizationId, organizationId),
			)
			.orderBy(asc(familyGroups.id))
			.limit(limit),
	);
	const patientRows = await fetchKeysetById(pageSize, (lastId, limit) =>
		tx
			.select({
				id: patients.id,
				fullName: patients.fullName,
				phone: patients.phone,
				birthDate: patients.birthDate,
				administrativeProfile: patients.administrativeProfile,
			})
			.from(patients)
			.where(
				lastId
					? and(
							eq(patients.organizationId, organizationId),
							gt(patients.id, lastId),
						)
					: eq(patients.organizationId, organizationId),
			)
			.orderBy(asc(patients.id))
			.limit(limit),
	);
	const appointmentRows = await fetchKeysetById(pageSize, (lastId, limit) =>
		tx
			.select({
				id: appointments.id,
				patientId: appointments.patientId,
				startsAt: appointments.startsAt,
			})
			.from(appointments)
			.where(
				lastId
					? and(
							eq(appointments.organizationId, organizationId),
							gt(appointments.id, lastId),
						)
					: eq(appointments.organizationId, organizationId),
			)
			.orderBy(asc(appointments.id))
			.limit(limit),
	);
	const visitRows = await fetchKeysetById(pageSize, (lastId, limit) =>
		tx
			.select({ id: visits.id, appointmentId: visits.appointmentId })
			.from(visits)
			.where(
				lastId
					? and(eq(visits.organizationId, organizationId), gt(visits.id, lastId))
					: eq(visits.organizationId, organizationId),
			)
			.orderBy(asc(visits.id))
			.limit(limit),
	);
	const planRows = await fetchKeysetById(pageSize, (lastId, limit) =>
		tx
			.select({
				id: treatmentPlans.id,
				patientId: treatmentPlans.patientId,
				title: treatmentPlans.title,
			})
			.from(treatmentPlans)
			.where(
				lastId
					? and(
							eq(treatmentPlans.organizationId, organizationId),
							gt(treatmentPlans.id, lastId),
						)
					: eq(treatmentPlans.organizationId, organizationId),
			)
			.orderBy(asc(treatmentPlans.id))
			.limit(limit),
	);
	const invoiceRows = await fetchKeysetById(pageSize, (lastId, limit) =>
		tx
			.select({
				id: patientInvoices.id,
				patientId: patientInvoices.patientId,
				visitId: patientInvoices.visitId,
			})
			.from(patientInvoices)
			.where(
				lastId
					? and(
							eq(patientInvoices.organizationId, organizationId),
							gt(patientInvoices.id, lastId),
						)
					: eq(patientInvoices.organizationId, organizationId),
			)
			.orderBy(asc(patientInvoices.id))
			.limit(limit),
	);
	const paymentRows = await fetchKeysetById(pageSize, (lastId, limit) =>
		tx
			.select({
				id: payments.id,
				clientMutationId: payments.clientMutationId,
			})
			.from(payments)
			.where(
				lastId
					? and(
							eq(payments.organizationId, organizationId),
							gt(payments.id, lastId),
						)
					: eq(payments.organizationId, organizationId),
			)
			.orderBy(asc(payments.id))
			.limit(limit),
	);

	return {
		linkRows,
		clinicRows,
		chairRows,
		userRows,
		serviceRows,
		familyRows,
		patientRows,
		appointmentRows,
		visitRows,
		planRows,
		invoiceRows,
		paymentRows,
	};
}
