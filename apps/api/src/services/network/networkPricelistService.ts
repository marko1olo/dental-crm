import type { NetworkPriceOverrideItemInput } from "@dental/shared";
import { and, asc, eq, gt, inArray } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import type { TenantDb } from "../../db/rls.js";
import {
	clinicServicePriceOverrides,
	clinics,
	serviceCatalogItems,
} from "../../db/schema.js";
import { NetworkDomainError, toExactIntKopecks } from "./networkHelpers.js";

export interface BranchPriceCatalogEntry {
	serviceId: string;
	code: string;
	title: string;
	category: string;
	specialty: string;
	basePriceKopecks: number;
	overridePriceKopecks: number | null;
	effectivePriceKopecks: number;
	baseSalaryPriceKopecks: number | null;
	overrideSalaryPriceKopecks: number | null;
	effectiveSalaryPriceKopecks: number | null;
	hasOverride: boolean;
	isActive: boolean;
	effectiveFrom: string | null;
	updatedAt: string | null;
}

export async function listClinicPriceOverridesInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		clinicId: string;
		afterId?: string | undefined;
		limit: number;
		activeOnly?: boolean | undefined;
	},
): Promise<{
	clinicId: string;
	items: BranchPriceCatalogEntry[];
	nextAfterId: string | null;
}> {
	const [clinicRow] = await tx
		.select({ id: clinics.id })
		.from(clinics)
		.where(
			and(
				eq(clinics.organizationId, params.organizationId),
				eq(clinics.id, params.clinicId),
			),
		)
		.limit(1);

	if (!clinicRow) {
		throw new NetworkDomainError(
			404,
			"ClinicNotFound",
			`Филиал ${params.clinicId} не найден.`,
		);
	}

	const conditions = [eq(serviceCatalogItems.organizationId, params.organizationId)];
	if (params.afterId) {
		conditions.push(gt(serviceCatalogItems.id, params.afterId));
	}
	if (params.activeOnly) {
		conditions.push(eq(serviceCatalogItems.isActive, true));
	}

	const rows = await tx
		.select({
			serviceId: serviceCatalogItems.id,
			code: serviceCatalogItems.code,
			title: serviceCatalogItems.title,
			category: serviceCatalogItems.category,
			specialty: serviceCatalogItems.specialty,
			basePriceKopecks: serviceCatalogItems.priceKopecks,
			baseSalaryPriceKopecks: serviceCatalogItems.salaryPriceKopecks,
			serviceActive: serviceCatalogItems.isActive,
			overrideId: clinicServicePriceOverrides.id,
			overridePriceKopecks: clinicServicePriceOverrides.priceKopecks,
			overrideSalaryPriceKopecks: clinicServicePriceOverrides.salaryPriceKopecks,
			overrideActive: clinicServicePriceOverrides.isActive,
			effectiveFrom: clinicServicePriceOverrides.effectiveFrom,
			updatedAt: clinicServicePriceOverrides.updatedAt,
		})
		.from(serviceCatalogItems)
		.leftJoin(
			clinicServicePriceOverrides,
			and(
				eq(clinicServicePriceOverrides.organizationId, params.organizationId),
				eq(clinicServicePriceOverrides.clinicId, params.clinicId),
				eq(clinicServicePriceOverrides.serviceId, serviceCatalogItems.id),
			),
		)
		.where(and(...conditions))
		.orderBy(asc(serviceCatalogItems.id))
		.limit(params.limit + 1);

	const hasMore = rows.length > params.limit;
	const sliced = hasMore ? rows.slice(0, params.limit) : rows;

	const items: BranchPriceCatalogEntry[] = sliced.map((r) => {
		const basePrice = toExactIntKopecks(r.basePriceKopecks);
		const overridePrice =
			r.overridePriceKopecks === null || r.overridePriceKopecks === undefined
				? null
				: toExactIntKopecks(r.overridePriceKopecks);
		const baseSalary =
			r.baseSalaryPriceKopecks === null || r.baseSalaryPriceKopecks === undefined
				? null
				: toExactIntKopecks(r.baseSalaryPriceKopecks);
		const overrideSalary =
			r.overrideSalaryPriceKopecks === null || r.overrideSalaryPriceKopecks === undefined
				? null
				: toExactIntKopecks(r.overrideSalaryPriceKopecks);
		const effectiveActive =
			r.overrideId !== null && r.overrideActive !== null
				? r.overrideActive
				: r.serviceActive;

		return {
			serviceId: r.serviceId,
			code: r.code,
			title: r.title,
			category: r.category,
			specialty: r.specialty,
			basePriceKopecks: basePrice,
			overridePriceKopecks: overridePrice,
			effectivePriceKopecks: overridePrice ?? basePrice,
			baseSalaryPriceKopecks: baseSalary,
			overrideSalaryPriceKopecks: overrideSalary,
			effectiveSalaryPriceKopecks: overrideSalary ?? baseSalary,
			hasOverride: r.overrideId !== null,
			isActive: effectiveActive,
			effectiveFrom: r.effectiveFrom ? r.effectiveFrom.toISOString() : null,
			updatedAt: r.updatedAt ? r.updatedAt.toISOString() : null,
		};
	});

	const lastItem = sliced[sliced.length - 1];
	return {
		clinicId: params.clinicId,
		items,
		nextAfterId: hasMore && lastItem ? lastItem.serviceId : null,
	};
}

export async function upsertClinicPriceOverridesInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		clinicId: string;
		actorUserId: string | null;
		items: NetworkPriceOverrideItemInput[];
	},
): Promise<{
	clinicId: string;
	upsertedCount: number;
	items: Array<{
		id: string;
		serviceId: string;
		priceKopecks: number | null;
		salaryPriceKopecks: number | null;
		isActive: boolean;
		effectiveFrom: string;
		updatedAt: string;
	}>;
}> {
	const [clinicRow] = await tx
		.select({ id: clinics.id })
		.from(clinics)
		.where(
			and(
				eq(clinics.organizationId, params.organizationId),
				eq(clinics.id, params.clinicId),
			),
		)
		.limit(1);

	if (!clinicRow) {
		throw new NetworkDomainError(
			404,
			"ClinicNotFound",
			`Филиал ${params.clinicId} не найден.`,
		);
	}

	const dedupedMap = new Map<string, NetworkPriceOverrideItemInput>();
	for (const item of params.items) {
		dedupedMap.set(item.serviceId, item);
	}
	const sortedItems = Array.from(dedupedMap.values()).sort((a, b) =>
		a.serviceId.localeCompare(b.serviceId),
	);
	const serviceIds = sortedItems.map((i) => i.serviceId);

	const existingServices = await tx
		.select({ id: serviceCatalogItems.id })
		.from(serviceCatalogItems)
		.where(
			and(
				eq(serviceCatalogItems.organizationId, params.organizationId),
				inArray(serviceCatalogItems.id, serviceIds),
			),
		)
		.orderBy(asc(serviceCatalogItems.id));

	if (existingServices.length !== serviceIds.length) {
		const foundSet = new Set(existingServices.map((s) => s.id));
		const missingId = serviceIds.find((id) => !foundSet.has(id));
		throw new NetworkDomainError(
			404,
			"ServiceNotFound",
			`Услуга прейскуранта ${missingId ?? ""} не найдена в организации.`,
		);
	}

	const now = new Date();
	const upsertedRows: Array<{
		id: string;
		serviceId: string;
		priceKopecks: number | null;
		salaryPriceKopecks: number | null;
		isActive: boolean;
		effectiveFrom: string;
		updatedAt: string;
	}> = [];

	for (const item of sortedItems) {
		const effectiveFromDate = item.effectiveFrom
			? new Date(item.effectiveFrom)
			: now;
		const salaryKop =
			item.salaryPriceKopecks === undefined ? null : item.salaryPriceKopecks;
		const isActive = item.isActive ?? true;

		const [row] = await tx
			.insert(clinicServicePriceOverrides)
			.values({
				organizationId: params.organizationId,
				clinicId: params.clinicId,
				serviceId: item.serviceId,
				priceKopecks: item.priceKopecks !== null ? BigInt(item.priceKopecks) : null,
				salaryPriceKopecks: salaryKop !== null ? BigInt(salaryKop) : null,
				isActive,
				effectiveFrom: effectiveFromDate,
				updatedByUserId: params.actorUserId,
				updatedAt: now,
			})
			.onConflictDoUpdate({
				target: [
					clinicServicePriceOverrides.organizationId,
					clinicServicePriceOverrides.clinicId,
					clinicServicePriceOverrides.serviceId,
				],
				set: {
					priceKopecks: item.priceKopecks !== null ? BigInt(item.priceKopecks) : null,
					salaryPriceKopecks: salaryKop !== null ? BigInt(salaryKop) : null,
					isActive,
					effectiveFrom: effectiveFromDate,
					updatedByUserId: params.actorUserId,
					updatedAt: now,
				},
			})
			.returning();

		if (row) {
			upsertedRows.push({
				id: row.id,
				serviceId: row.serviceId,
				priceKopecks:
					row.priceKopecks !== null ? Number(row.priceKopecks) : null,
				salaryPriceKopecks:
					row.salaryPriceKopecks !== null
						? Number(row.salaryPriceKopecks)
						: null,
				isActive: row.isActive,
				effectiveFrom: row.effectiveFrom.toISOString(),
				updatedAt: row.updatedAt.toISOString(),
			});
		}
	}

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "clinic_service_price_override",
			entityId: params.clinicId,
			action: "upsert_branch_price_overrides",
			actorUserId: params.actorUserId,
			reason: `Обновлены филиальные цены (${upsertedRows.length} поз.)`,
		},
		tx,
	);

	return {
		clinicId: params.clinicId,
		upsertedCount: upsertedRows.length,
		items: upsertedRows,
	};
}
