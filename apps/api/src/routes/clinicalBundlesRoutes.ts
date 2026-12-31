/**
 * clinicalBundlesRoutes.ts — Fastify роуты готовых клинических пакетов «под ключ» DENTE CRM.
 * (Мандат 8e: Автономия врача, Мандат 8n: Соло-практика, Высшая Конституция THE HAMMER).
 *
 * Интегрирован с PostgreSQL 18 на 127.0.0.1:5432, tenant isolation (organizationId),
 * точные цены в копейках (Kopecks), чистый семантический язык без советского канцелярита.
 */

import { randomUUID } from "node:crypto";
import { isDemoOrganizationId, kopecksToNumericString, kopecksToRubles } from "@dental/shared";
import { and, asc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { defineTenantMutation, type VerifiedPrincipal } from "../core/routeFactories.js";
import { requireSafeKopecksNumber } from "../core/safeJson.js";
import type { TenantDb } from "../db/rls.js";
import {
	serviceCatalogItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
} from "../db/schema.js";
import { isDemoShowcaseMode } from "../security/bypass.js";
import { evaluateClinicalAccess } from "../security/medicalSecrecyWarden.js";

import {
	CANONICAL_CLINICAL_BUNDLES,
	type ClinicalBundleDefinition as ApiClinicalBundle,
	type ClinicalBundleItemTemplate as ApiBundleItemTemplate,
} from "@dental/shared/clinical/bundles";

export type { ApiBundleItemTemplate, ApiClinicalBundle };
export { CANONICAL_CLINICAL_BUNDLES };

const DAY1_BUNDLE_UNRESOLVED_ALL_MESSAGE =
	"Позиции пакета добавлены без цен — укажите их в прейскуранте или прямо в плане лечения.";
const DAY1_BUNDLE_UNRESOLVED_PARTIAL_MESSAGE =
	"Часть позиций пакета добавлена без цен — укажите их в прейскуранте или прямо в плане лечения.";

export interface BundleCatalogPriceRow {
	readonly id: string;
	readonly code: string;
	readonly order804nCode: string | null;
	readonly title: string;
	readonly priceKopecks: bigint;
}

export interface BundleCatalogLookup {
	readonly byCode: ReadonlyMap<string, BundleCatalogPriceRow>;
	readonly byOrder804n: ReadonlyMap<string, BundleCatalogPriceRow>;
	readonly byTitle: ReadonlyMap<string, BundleCatalogPriceRow>;
}

const MIN_SAFE_KOPECKS_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);
const MAX_SAFE_KOPECKS_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

function buildSafeKopecksDtoFields(
	kopecks: bigint,
	field: string,
): {
	readonly safeKopecks: number | null;
	readonly safeRub: number | null;
	readonly isSafeExactRub: boolean;
} {
	if (kopecks < MIN_SAFE_KOPECKS_BIGINT || kopecks > MAX_SAFE_KOPECKS_BIGINT) {
		return {
			safeKopecks: null,
			safeRub: null,
			isSafeExactRub: false,
		};
	}
	const safeKopecks = requireSafeKopecksNumber(kopecks, field);
	return {
		safeKopecks,
		safeRub: kopecksToRubles(safeKopecks),
		isSafeExactRub: true,
	};
}

const normalizeCodeKey = (raw: string | null | undefined): string =>
	typeof raw === "string" ? raw.trim().toUpperCase() : "";

const normalizeTitleKey = (raw: string | null | undefined): string =>
	typeof raw === "string" ? raw.trim().toLowerCase().replace(/ё/g, "е") : "";

function buildBundleCatalogLookup(rows: readonly BundleCatalogPriceRow[]): BundleCatalogLookup {
	const byCode = new Map<string, BundleCatalogPriceRow>();
	const byOrder804n = new Map<string, BundleCatalogPriceRow>();
	const byTitle = new Map<string, BundleCatalogPriceRow>();
	for (const row of rows) {
		if (row.priceKopecks <= 0n) continue;
		const codeKey = normalizeCodeKey(row.code);
		if (codeKey && !byCode.has(codeKey)) byCode.set(codeKey, row);
		const orderKey = normalizeCodeKey(row.order804nCode);
		if (orderKey && !byOrder804n.has(orderKey)) byOrder804n.set(orderKey, row);
		const titleKey = normalizeTitleKey(row.title);
		if (titleKey && !byTitle.has(titleKey)) byTitle.set(titleKey, row);
	}
	return { byCode, byOrder804n, byTitle };
}

export function resolveBundleItemPricing(
	item: ApiBundleItemTemplate,
	lookup: BundleCatalogLookup,
	isDemo: boolean,
): {
	readonly priceId: string;
	readonly priceKopecks: bigint;
	readonly fromCatalog: boolean;
	readonly isDraft: boolean;
	readonly requiresManualPricing: boolean;
} {
	const serviceCodeKey = normalizeCodeKey(item.serviceCode);
	const code804nKey = normalizeCodeKey(item.code804n);
	const titleKey = normalizeTitleKey(item.name);

	const matched =
		(serviceCodeKey ? lookup.byCode.get(serviceCodeKey) : undefined) ??
		(code804nKey ? lookup.byCode.get(code804nKey) : undefined) ??
		(code804nKey ? lookup.byOrder804n.get(code804nKey) : undefined) ??
		(serviceCodeKey ? lookup.byOrder804n.get(serviceCodeKey) : undefined) ??
		(titleKey ? lookup.byTitle.get(titleKey) : undefined);

	if (matched && matched.priceKopecks > 0n) {
		return {
			priceId: matched.id,
			priceKopecks: matched.priceKopecks,
			fromCatalog: true,
			isDraft: false,
			requiresManualPricing: false,
		};
	}

	if (isDemo) {
		return {
			priceId: item.serviceCode,
			priceKopecks: BigInt(Math.round(item.defaultPriceKopecks)),
			fromCatalog: false,
			isDraft: false,
			requiresManualPricing: false,
		};
	}

	return {
		priceId: item.serviceCode,
		priceKopecks: 0n,
		fromCatalog: false,
		isDraft: true,
		requiresManualPricing: true,
	};
}

export async function loadCatalogMatchesForBundle(
	tx: TenantDb,
	organizationId: string,
	selectedItems: readonly ApiBundleItemTemplate[],
): Promise<BundleCatalogLookup> {
	const codeKeys = Array.from(
		new Set(
			selectedItems
				.flatMap((it) => [normalizeCodeKey(it.serviceCode), normalizeCodeKey(it.code804n)])
				.filter((k) => k.length > 0),
		),
	);
	const titleKeys = Array.from(
		new Set(selectedItems.map((it) => normalizeTitleKey(it.name)).filter((t) => t.length > 0)),
	);

	const orConditions: SQL<unknown>[] = [];
	if (codeKeys.length > 0) {
		orConditions.push(inArray(sql`upper(btrim(${serviceCatalogItems.code}))`, codeKeys));
		orConditions.push(inArray(sql`upper(btrim(${serviceCatalogItems.order804nCode}))`, codeKeys));
	}
	if (titleKeys.length > 0) {
		orConditions.push(
			inArray(sql`lower(replace(btrim(${serviceCatalogItems.title}), 'ё', 'е'))`, titleKeys),
		);
	}
	if (orConditions.length === 0) {
		return { byCode: new Map(), byOrder804n: new Map(), byTitle: new Map() };
	}

	const rows = await tx
		.select({
			id: serviceCatalogItems.id,
			code: serviceCatalogItems.code,
			order804nCode: serviceCatalogItems.order804nCode,
			title: serviceCatalogItems.title,
			priceKopecks: serviceCatalogItems.priceKopecks,
		})
		.from(serviceCatalogItems)
		.where(
			and(
				eq(serviceCatalogItems.organizationId, organizationId),
				eq(serviceCatalogItems.isActive, true),
				or(...orConditions),
			),
		)
		.orderBy(asc(serviceCatalogItems.code), asc(serviceCatalogItems.id));

	return buildBundleCatalogLookup(rows);
}

const applyBundleBodySchema = z
	.object({
		bundleId: z.string().trim().min(1, "Укажите ID клинического пакета"),
		toothNumber: z.number().int().min(11).max(85).optional().nullable(),
		patientId: z.string().uuid("Идентификатор пациента должен быть корректным UUID").optional().nullable(),
		planId: z.string().uuid("Идентификатор плана лечения должен быть корректным UUID").optional().nullable(),
		selectedItemIds: z.array(z.string().max(120)).max(100).optional(),
		doctorId: z.string().uuid().optional().nullable(),
	})
	.strict();

function checkBundleClinicalAccess(
	principal: VerifiedPrincipal | null,
	permission: string,
	reply: { code: (status: number) => { send: (body: unknown) => unknown } },
): boolean {
	const staffRole = principal?.role ?? null;
	const evalAccess = evaluateClinicalAccess(staffRole, {
		clinicalRole: principal?.clinicalRole ?? null,
		canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
		isMedicalWorker: principal?.isMedicalWorker,
	});
	if (!evalAccess.hasClinicalAccess) {
		reply.code(403).send({
			error: "PermissionDenied",
			permission,
			role: staffRole,
			message: `Отказ в доступе к клиническим пакетам: ${evalAccess.reason}`,
		});
		return false;
	}
	return true;
}

export const clinicalBundlesRoutes: FastifyPluginAsync = async (server) => {
	const bundleAuthWrite = {
		requireStaffToken: true,
	} as const;

	const registerApplyBundle = (path: string) => {
		defineTenantMutation(server, {
			method: "POST",
			path,
			permission: "clinical.write",
			authOptions: bundleAuthWrite,
			idempotency: "required_header",
			bodySchema: applyBundleBodySchema,
			validationErrorMessage: "Некорректные параметры применения клинического пакета",
			execute: async ({ tx, principal, body: data, reply }) => {
				if (!checkBundleClinicalAccess(principal, "clinical.write", reply)) {
					return reply;
				}
				const targetBundle = CANONICAL_CLINICAL_BUNDLES.find((b) => b.id === data.bundleId);
				if (!targetBundle) {
					reply.code(404);
					return {
						error: "BundleNotFound",
						message: `Клинический пакет с ID «${data.bundleId}» не найден`,
					};
				}

				const effectiveTooth = targetBundle.requiresTooth
					? data.toothNumber || targetBundle.defaultTooth
					: undefined;

				const selectedItemIds = data.selectedItemIds;
				const selectedItems =
					selectedItemIds && selectedItemIds.length > 0
						? targetBundle.items.filter((it) => selectedItemIds.includes(it.id))
						: targetBundle.items.filter((it) => it.defaultSelected !== false);

				if (selectedItems.length === 0) {
					reply.code(400);
					return {
						error: "EmptySelection",
						message: "Не выбрано ни одной позиции из клинического пакета",
					};
				}

				const isDemo = isDemoShowcaseMode() && isDemoOrganizationId(principal.organizationId);
				const catalogLookup = await loadCatalogMatchesForBundle(
					tx,
					principal.organizationId,
					selectedItems,
				);

				let totalKopecksBigInt = 0n;
				const unresolvedServices: Array<{
					serviceCode: string;
					code804n: string;
					name: string;
				}> = [];
				const constructedItems = selectedItems.map((it) => {
					const resolvedPricing = resolveBundleItemPricing(it, catalogLookup, isDemo);
					totalKopecksBigInt += resolvedPricing.priceKopecks;
					const itemPriceDto = buildSafeKopecksDtoFields(
						resolvedPricing.priceKopecks,
						"bundleItem.priceKopecks",
					);
					const toothPrefix = effectiveTooth ? `[Зуб ${effectiveTooth}] ` : "";
					const code804n = it.code804n || it.serviceCode;
					if (resolvedPricing.requiresManualPricing) {
						unresolvedServices.push({
							serviceCode: it.serviceCode,
							code804n,
							name: it.name,
						});
					}
					return {
						id: randomUUID(),
						bundleId: targetBundle.id,
						priceId: resolvedPricing.priceId,
						serviceCode: it.serviceCode,
						code804n,
						name: `${toothPrefix}${it.name}`,
						category: it.category,
						toothNumber: effectiveTooth ?? null,
						priceKopecks: itemPriceDto.safeKopecks,
						unitPriceKopecks: itemPriceDto.safeKopecks,
						priceKopecksExact: resolvedPricing.priceKopecks.toString(),
						priceKopecksBigInt: resolvedPricing.priceKopecks,
						discountKopecks: 0,
						priceRub: itemPriceDto.safeRub,
						unitPriceRub: itemPriceDto.safeRub,
						discountRub: 0,
						isSafeExactRub: itemPriceDto.isSafeExactRub,
						quantity: 1,
						phase: targetBundle.stageNumber,
						stageKind: targetBundle.stageKind,
						materials: it.materials,
						clinicalRationale: it.clinicalRationale,
						fromCatalog: resolvedPricing.fromCatalog,
						isDraft: resolvedPricing.isDraft,
						requiresManualPricing: resolvedPricing.requiresManualPricing,
					};
				});
				const totalPriceDto = buildSafeKopecksDtoFields(
					totalKopecksBigInt,
					"bundleTotal.totalKopecks",
				);

				const targetPlanId = data.planId;
				if (targetPlanId) {
					const [plan] = await tx
						.select({
							id: treatmentPlans.id,
							patientId: treatmentPlans.patientId,
						})
						.from(treatmentPlans)
						.where(
							and(
								eq(treatmentPlans.id, targetPlanId),
								eq(treatmentPlans.organizationId, principal.organizationId),
							),
						)
						.limit(1);

					if (!plan) {
						reply.code(404);
						return {
							error: "TreatmentPlanNotFound",
							message: "Указанный план лечения не найден в вашей клинике",
						};
					}
					if (data.patientId && plan.patientId !== data.patientId) {
						reply.code(409);
						return {
							error: "PatientPlanMismatch",
							message: "Указанный план лечения принадлежит другому пациенту",
						};
					}
					if (data.doctorId) {
						const [doc] = await tx
							.select({ id: users.id })
							.from(users)
							.where(
								and(
									eq(users.id, data.doctorId),
									eq(users.organizationId, principal.organizationId),
								),
							)
							.limit(1);
						if (!doc) {
							reply.code(404);
							return {
								error: "DoctorNotFound",
								message: "Указанный врач не найден в вашей клинике",
							};
						}
					}

					await tx.insert(treatmentPlanItemsNew).values(
						constructedItems.map((item) => ({
							organizationId: principal.organizationId,
							planId: targetPlanId,
							toothNumber: item.toothNumber,
							priceId: item.priceId,
							name: item.name,
							quantity: item.quantity,
							price: kopecksToNumericString(item.priceKopecksBigInt),
							priceKopecks: item.priceKopecksBigInt,
							discount: kopecksToNumericString(0),
							discountKopecks: 0n,
							commissionKopecks: 0n,
							phase: item.phase,
							isBundle: true,
							doctorId: data.doctorId || null,
						})),
					);

					const allPlanItems = await tx
						.select({
							quantity: treatmentPlanItemsNew.quantity,
							priceKopecks: treatmentPlanItemsNew.priceKopecks,
							discountKopecks: treatmentPlanItemsNew.discountKopecks,
						})
						.from(treatmentPlanItemsNew)
						.where(
							and(
								eq(treatmentPlanItemsNew.organizationId, principal.organizationId),
								eq(treatmentPlanItemsNew.planId, targetPlanId),
							),
						);
					let recalculatedPlanTotalKop = 0n;
					for (const pi of allPlanItems) {
						const qty = BigInt(pi.quantity > 0 ? Math.trunc(pi.quantity) : 1);
						const lineGross = (pi.priceKopecks ?? 0n) * qty;
						const lineDisc = pi.discountKopecks ?? 0n;
						recalculatedPlanTotalKop += lineGross > lineDisc ? lineGross - lineDisc : 0n;
					}
					await tx
						.update(treatmentPlans)
						.set({
							totalPrice: kopecksToNumericString(recalculatedPlanTotalKop),
							totalPriceKopecks: recalculatedPlanTotalKop,
							version: sql`${treatmentPlans.version} + 1`,
							updatedAt: new Date(),
						})
						.where(
							and(
								eq(treatmentPlans.id, targetPlanId),
								eq(treatmentPlans.organizationId, principal.organizationId),
							),
						);
				}

				const hasUnresolvedServices = unresolvedServices.length > 0;
				const responseItems = constructedItems.map(
					({ priceKopecksBigInt: _dropBigInt, ...rest }) => rest,
				);
				const allItemsExact = responseItems.every((item) => item.isSafeExactRub);
				return {
					success: true,
					bundleId: targetBundle.id,
					bundleTitle: targetBundle.title,
					toothNumber: effectiveTooth ?? null,
					totalKopecks: totalPriceDto.safeKopecks,
					totalRub: totalPriceDto.safeRub,
					totalKopecksExact: totalKopecksBigInt.toString(),
					isSafeExactRub: totalPriceDto.isSafeExactRub && allItemsExact,
					itemsCount: responseItems.length,
					items: responseItems,
					requiresManualPricing: hasUnresolvedServices,
					unresolvedServices,
					...(hasUnresolvedServices
						? {
								messageRu:
									unresolvedServices.length === responseItems.length
										? DAY1_BUNDLE_UNRESOLVED_ALL_MESSAGE
										: DAY1_BUNDLE_UNRESOLVED_PARTIAL_MESSAGE,
							}
						: {}),
				};
			},
		});
	};

	// 2FP read aliases GET /api/clinical-bundles and GET /api/clinical-bundles/:id removed;
	// canonical read endpoint is GET /api/catalogs/clinical-bundles (catalogsRoutes.ts).
	registerApplyBundle("/api/clinical-bundles/apply");
};

export default clinicalBundlesRoutes;
