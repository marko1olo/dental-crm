import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, or, sql, type SQL } from "drizzle-orm";
import { generateUuidV7, kopecksToRubles, parseStrictFiniteNumber, rublesToKopecks } from "@dental/shared";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import { formatDoctorSpecialtyLabelForCda } from "../egisz/helpers.js";
import {
	patients,
	serviceCatalogItems,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlanStages,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import {
	UUID_SHAPE,
	type TreatmentPlanItemRow,
	type TreatmentPlanRow,
} from "./types.js";

/**
 * Валидный детерминированный UUIDv7 для позиций книги лечения (Мандаты 8e, 8ap: честный реляционный SSOT).
 */
export function ledgerRowId(_planId?: string, _slot?: number): string {
	return generateUuidV7();
}

export async function ensurePatientInOrganization(
	patientId: string,
	organizationId: string,
	tx?: TenantDb,
): Promise<{ id: string } | null> {
	if (!UUID_SHAPE.test(patientId) || !UUID_SHAPE.test(organizationId)) {
		return null;
	}
	const run = async (exec: TenantDb) => {
		const [patient] = await exec
			.select({ id: patients.id })
			.from(patients)
			.where(
				and(
					eq(patients.id, patientId),
					eq(patients.organizationId, organizationId),
				),
			)
			.limit(1);
		return patient ?? null;
	};
	return tx ? run(tx) : withTenantReadCtx(organizationId, run);
}

export function numeric(value: unknown): number {
	return parseStrictFiniteNumber(value) ?? 0;
}

export function splitStoredPriceId(value: string | null): { priceId: string; name: string } {
	const stored = value ?? "";
	const separatorIndex = stored.indexOf("::");
	if (separatorIndex < 0) return { priceId: stored, name: stored };
	return {
		priceId: stored.slice(0, separatorIndex),
		name: stored.slice(separatorIndex + 2) || stored.slice(0, separatorIndex),
	};
}

export interface CatalogServiceCodeEntry {
	readonly serviceCode?: string | undefined;
	readonly code804n?: string | undefined;
}

export interface CatalogCodeQueryExecutor {
	select: (fields: {
		id: typeof serviceCatalogItems.id;
		code: typeof serviceCatalogItems.code;
		order804nCode: typeof serviceCatalogItems.order804nCode;
		isActive: typeof serviceCatalogItems.isActive;
	}) => {
		from: (table: typeof serviceCatalogItems) => {
			where: (
				clause: ReturnType<typeof and>,
			) => Promise<
				Array<{
					id: string;
					code: string;
					order804nCode: string | null;
					isActive: boolean;
				}>
			>;
		};
	};
}

export async function loadCatalogCodesByPriceId(
	exec: CatalogCodeQueryExecutor,
	organizationId: string,
	items: ReadonlyArray<{ priceId: string | null }>,
): Promise<Map<string, CatalogServiceCodeEntry>> {
	const uuidKeys = new Set<string>();
	const codeKeys = new Set<string>();
	for (const item of items) {
		const { priceId } = splitStoredPriceId(item.priceId);
		const trimmed = priceId.trim();
		if (!trimmed) continue;
		if (UUID_SHAPE.test(trimmed)) {
			uuidKeys.add(trimmed.toLowerCase());
		} else {
			codeKeys.add(trimmed.toUpperCase());
		}
	}

	const result = new Map<string, CatalogServiceCodeEntry>();
	const matchPredicates: SQL[] = [];
	if (uuidKeys.size > 0) {
		matchPredicates.push(inArray(serviceCatalogItems.id, Array.from(uuidKeys)));
	}
	if (codeKeys.size > 0) {
		const codeList = Array.from(codeKeys);
		const codeMatch = or(
			inArray(sql`upper(btrim(${serviceCatalogItems.code}))`, codeList),
			and(
				isNotNull(serviceCatalogItems.order804nCode),
				inArray(sql`upper(btrim(${serviceCatalogItems.order804nCode}))`, codeList),
			),
		);
		if (codeMatch) {
			matchPredicates.push(codeMatch);
		}
	}
	if (matchPredicates.length === 0) {
		return result;
	}

	const matchClause =
		matchPredicates.length === 1 ? matchPredicates[0] : or(...matchPredicates);
	const rows = await exec
		.select({
			id: serviceCatalogItems.id,
			code: serviceCatalogItems.code,
			order804nCode: serviceCatalogItems.order804nCode,
			isActive: serviceCatalogItems.isActive,
		})
		.from(serviceCatalogItems)
		.where(and(eq(serviceCatalogItems.organizationId, organizationId), matchClause));

	const keyRank = new Map<string, number>();
	const setByKey = (key: string, entry: CatalogServiceCodeEntry, rank: number) => {
		const currentRank = keyRank.get(key) ?? 0;
		if (rank > currentRank) {
			result.set(key, entry);
			keyRank.set(key, rank);
		}
	};
	for (const row of rows) {
		const rawCode = row.code.trim();
		const rawOrder804n = row.order804nCode?.trim() ?? "";
		const serviceCode = rawCode || rawOrder804n || undefined;
		const code804n = rawOrder804n || rawCode || undefined;
		if (!serviceCode && !code804n) continue;

		const entry: CatalogServiceCodeEntry = {
			...(serviceCode !== undefined ? { serviceCode } : {}),
			...(code804n !== undefined ? { code804n } : {}),
		};
		result.set(row.id.toLowerCase(), entry);

		const codeKey = rawCode ? rawCode.toUpperCase() : "";
		if (codeKey) {
			setByKey(codeKey, entry, row.isActive ? 4 : 2);
		}
		const orderKey = rawOrder804n ? rawOrder804n.toUpperCase() : "";
		if (orderKey && orderKey !== codeKey) {
			setByKey(orderKey, entry, row.isActive ? 3 : 1);
		}
	}

	return result;
}

export function resolveCatalogServiceCodes(
	priceId: string,
	catalogCodesByPriceId?: ReadonlyMap<string, CatalogServiceCodeEntry>,
): CatalogServiceCodeEntry | undefined {
	if (!catalogCodesByPriceId || catalogCodesByPriceId.size === 0) return undefined;
	const trimmed = priceId.trim();
	if (!trimmed) return undefined;
	return (
		catalogCodesByPriceId.get(trimmed.toLowerCase()) ??
		catalogCodesByPriceId.get(trimmed.toUpperCase())
	);
}

export function serializeTreatmentPlan(
	plan: TreatmentPlanRow,
	items: TreatmentPlanItemRow[],
	doctorsById?: Map<string, { fullName: string; specialty: string | null }>,
	ledgerMap?: Map<string, { status: string; visitId: string | null }>,
	stages?: Array<typeof treatmentPlanStages.$inferSelect>,
	ledgerByPlanItemId?: Map<string, { status: string; visitId: string | null }>,
	catalogCodesByPriceId?: ReadonlyMap<string, CatalogServiceCodeEntry>,
) {
	return {
		id: plan.id,
		patientId: plan.patientId,
		name: plan.name,
		diagnosisIcd10: plan.diagnosisIcd10 ?? null,
		diagnosisTitle: plan.diagnosisTitle ?? null,
		status: plan.status,
		totalPrice: numeric(plan.totalPrice),
		patientSignature: plan.patientSignature ?? null,
		planGroupId: plan.planGroupId ?? null,
		groupName: plan.groupName ?? null,
		isAlternative: plan.isAlternative ?? false,
		alternativeTier: plan.alternativeTier ?? null,
		alternativeStatus: plan.alternativeStatus ?? "proposed",
		declinedReason: plan.declinedReason ?? null,
		activePriceFreezeTokenId: plan.activePriceFreezeTokenId ?? null,
		priceFreezePolicy: plan.priceFreezePolicy ?? "standard_30_days",
		priceFrozenUntil: plan.priceFrozenUntil
			? plan.priceFrozenUntil.toISOString()
			: null,
		discountMode: plan.discountMode ?? "plan_fixed",
		planDiscountPercent: Number(plan.planDiscountPercent ?? 0),
		planDiscountKopecks: Number(plan.planDiscountKopecks ?? 0),
		planDiscountRub: kopecksToRubles(plan.planDiscountKopecks ?? 0),
		approvedAt: plan.approvedAt ? plan.approvedAt.toISOString() : null,
		createdAt: plan.createdAt.toISOString(),
		updatedAt: (plan.updatedAt ?? plan.createdAt).toISOString(),
		stages: (stages ?? []).map((s) => ({
			id: s.id,
			stageOrder: s.stageOrder,
			stageName: s.stageName,
			completionPercentage: s.completionPercentage,
		})),
		items: items.map((item) => {
			const { priceId, name: legacyName } = splitStoredPriceId(item.priceId);
			const name = item.name || (legacyName !== priceId ? legacyName : (item.name || legacyName));
			const catalogEntry = resolveCatalogServiceCodes(priceId, catalogCodesByPriceId);
			const docInfo =
				item.doctorId && doctorsById
					? doctorsById.get(item.doctorId)
					: undefined;
			const ledgerRow =
				(item.id ? ledgerByPlanItemId?.get(item.id.toLowerCase()) : undefined) ??
				(item.id ? ledgerMap?.get(item.id.toLowerCase()) : undefined);
			const isCompleted = plan.status === "Completed" || ledgerRow?.status === "completed";
			return {
				id: item.id,
				toothNumber: item.toothNumber ?? undefined,
				priceId,
				...(catalogEntry?.serviceCode !== undefined
					? { serviceCode: catalogEntry.serviceCode }
					: {}),
				...(catalogEntry?.code804n !== undefined
					? { code804n: catalogEntry.code804n }
					: {}),
				name,
				quantity: item.quantity,
				price: numeric(item.price),
				discount: numeric(item.discount),
				priceKopecks: Number(item.priceKopecks ?? rublesToKopecks(numeric(item.price))),
				unitPriceKopecks: Number(item.priceKopecks ?? rublesToKopecks(numeric(item.price))),
				discountKopecks: Number(item.discountKopecks ?? rublesToKopecks(numeric(item.discount))),
				phase: item.phase,
				isAuto: item.isBundle,
				doctorId: item.doctorId ?? null,
				doctorName: docInfo?.fullName ?? null,
				doctorSpecialty: docInfo?.specialty ?? null,
				status: isCompleted ? ("completed" as const) : ("planned" as const),
				isCompleted,
				visitId: ledgerRow?.visitId ?? null,
			};
		}),
	};
}

export async function loadTreatmentPlansForPatient(
	patientId: string,
	organizationId: string,
	tx?: TenantDb,
) {
	const run = async (exec: TenantDb) => {
		const plans = await exec
			.select()
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.patientId, patientId),
					eq(treatmentPlans.organizationId, organizationId),
				),
			)
			.orderBy(desc(treatmentPlans.updatedAt));

		if (plans.length === 0) return [];

		const planIds = plans.map((plan) => plan.id);
		const items = await exec
			.select()
			.from(treatmentPlanItemsNew)
			.where(
				and(
					inArray(treatmentPlanItemsNew.planId, planIds),
					eq(treatmentPlanItemsNew.organizationId, organizationId),
				),
			)
			.orderBy(treatmentPlanItemsNew.createdAt);

		const itemsByPlanId = new Map<string, TreatmentPlanItemRow[]>();
		for (const item of items) {
			const group = itemsByPlanId.get(item.planId) ?? [];
			group.push(item);
			itemsByPlanId.set(item.planId, group);
		}

		const stagesRows = await exec
			.select()
			.from(treatmentPlanStages)
			.where(
				and(
					inArray(treatmentPlanStages.planId, planIds),
					eq(treatmentPlanStages.organizationId, organizationId),
				),
			)
			.orderBy(treatmentPlanStages.stageOrder);

		const stagesByPlanId = new Map<string, Array<typeof treatmentPlanStages.$inferSelect>>();
		for (const stg of stagesRows) {
			const group = stagesByPlanId.get(stg.planId) ?? [];
			group.push(stg);
			stagesByPlanId.set(stg.planId, group);
		}

		const doctorIds = [
			...new Set(
				items
					.map((item) => item.doctorId)
					.filter((id): id is string => Boolean(id)),
			),
		];
		const doctorsById = new Map<
			string,
			{ fullName: string; specialty: string | null }
		>();
		if (doctorIds.length > 0) {
			const docRows = await exec
				.select({
					id: users.id,
					fullName: users.fullName,
					role: users.role,
					specialties: users.specialties,
				})
				.from(users)
				.where(
					and(
						eq(users.organizationId, organizationId),
						inArray(users.id, doctorIds),
					),
				);
			for (const doc of docRows) {
				const formattedSpec = formatDoctorSpecialtyLabelForCda(doc.specialties);
				doctorsById.set(doc.id, {
					fullName: doc.fullName,
					specialty: formattedSpec
						? formattedSpec.charAt(0).toUpperCase() + formattedSpec.slice(1)
						: null,
				});
			}
		}

		// Загружаем записи из книги лечения (treatment_items) для определения статуса выполнения позиций
		const ledgerRows = await exec
			.select({
				id: treatmentItems.id,
				status: treatmentItems.status,
				visitId: treatmentItems.visitId,
				treatmentPlanItemId: treatmentItems.treatmentPlanItemId,
			})
			.from(treatmentItems)
			.where(
				and(
					eq(treatmentItems.organizationId, organizationId),
					eq(treatmentItems.patientId, patientId),
				),
			);

		const ledgerMap = new Map<string, { status: string; visitId: string | null }>();
		const ledgerByPlanItemId = new Map<string, { status: string; visitId: string | null }>();
		for (const lr of ledgerRows) {
			const entry = { status: lr.status, visitId: lr.visitId };
			ledgerMap.set(lr.id.toLowerCase(), entry);
			if (lr.treatmentPlanItemId) {
				ledgerByPlanItemId.set(lr.treatmentPlanItemId.toLowerCase(), entry);
			}
		}

		const catalogCodesByPriceId = await loadCatalogCodesByPriceId(
			exec,
			organizationId,
			items,
		);

		return plans.map((plan) =>
			serializeTreatmentPlan(
				plan,
				itemsByPlanId.get(plan.id) ?? [],
				doctorsById,
				ledgerMap,
				stagesByPlanId.get(plan.id) ?? [],
				ledgerByPlanItemId,
				catalogCodesByPriceId,
			),
		);
	};

	return tx ? run(tx) : withTenantReadCtx(organizationId, run);
}

import {
	type ClinicalAccessExtra,
	evaluateClinicalAccess,
} from "../../security/medicalSecrecyWarden.js";

// "owner" is intentionally excluded from unconditional bypass sets so an
// investor-owner with isMedicalWorker: false is blocked by 152-ФЗ / 323-ФЗ ст. 13.
// Owners with isMedicalWorker !== false are allowed via evaluateClinicalAccess.
const PLAN_STAFF_READER_ROLES = new Set([
	"admin",
	"director",
	"administrator",
	"receptionist",
	"curator",
	"registrator",
]);

const PLAN_STAFF_WRITER_ROLES = new Set([
	"admin",
	"director",
	"curator",
	"administrator",
	"receptionist",
]);

export function verifyPlanReadAccess(
	staffRole: string | null | undefined,
	extra?: ClinicalAccessExtra | undefined,
): { allowed: boolean; reason?: string } {
	const evalAccess = evaluateClinicalAccess(staffRole, extra);
	const normalizedRole = staffRole?.trim().toLowerCase() ?? "";
	if (normalizedRole === "owner" && extra?.isMedicalWorker === false) {
		return { allowed: false, reason: evalAccess.reason };
	}
	if (evalAccess.hasClinicalAccess || (normalizedRole && PLAN_STAFF_READER_ROLES.has(normalizedRole))) {
		return { allowed: true };
	}
	return { allowed: false, reason: evalAccess.reason };
}

export function verifyPlanWriteAccess(
	staffRole: string | null | undefined,
	extra?: ClinicalAccessExtra | undefined,
): { allowed: boolean; reason?: string } {
	const evalAccess = evaluateClinicalAccess(staffRole, extra);
	const normalizedRole = staffRole?.trim().toLowerCase() ?? "";
	if (normalizedRole === "owner" && extra?.isMedicalWorker === false) {
		return { allowed: false, reason: evalAccess.reason };
	}
	if (evalAccess.hasClinicalAccess || (normalizedRole && PLAN_STAFF_WRITER_ROLES.has(normalizedRole))) {
		return { allowed: true };
	}
	return { allowed: false, reason: evalAccess.reason };
}

