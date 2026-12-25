/**
 * apps/api/src/services/periodontogram/periodontogramBatchMappers.ts
 *
 * Batch mapping and upsert helpers for periodontogram teeth and sites.
 * Eliminates N+1 loops via PostgreSQL ON CONFLICT DO UPDATE batching.
 * Mandate 8b: File <= 300 lines.
 */

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { db } from "../../db/client.js";
import type { TenantDb } from "../../db/rls.js";
import {
	periodontogramSites,
	periodontogramSnapshots,
	periodontogramTeeth,
} from "../../db/schema.js";
import type { formatSnapshotTeethWithSites } from "./periodontogramQueryService.js";

export type PeriodontogramSnapshotWithTeeth = typeof periodontogramSnapshots.$inferSelect & {
	teeth: ReturnType<typeof formatSnapshotTeethWithSites>;
};

export interface PatchToothInput {
	toothNumber?: number | undefined;
	tooth_number?: number | undefined;
	isPresent?: boolean | undefined;
	is_present?: boolean | undefined;
	isImplant?: boolean | undefined;
	is_implant?: boolean | undefined;
	mobility?: number | null | undefined;
	prognosis?: "good" | "fair" | "poor" | "hopeless" | null | undefined;
	furcationBuccal?: "0" | "I" | "II" | "III" | null | undefined;
	furcation_buccal?: "0" | "I" | "II" | "III" | null | undefined;
	furcationLingual?: "0" | "I" | "II" | "III" | null | undefined;
	furcation_lingual?: "0" | "I" | "II" | "III" | null | undefined;
	keratinizedGingivaMm?: number | null | undefined;
	keratinized_gingiva_mm?: number | null | undefined;
}

export interface SiteItemInput {
	toothNumber?: number | undefined;
	tooth_number?: number | undefined;
	siteCode?: string | undefined;
	site_code?: string | undefined;
	probingDepthMm?: number | null | undefined;
	probing_depth_mm?: number | null | undefined;
	gingivalMarginMm?: number | null | undefined;
	gingival_margin_mm?: number | null | undefined;
	calMm?: number | null | undefined;
	cal_mm?: number | null | undefined;
	bleedingOnProbing?: boolean | undefined;
	bleeding_on_probing?: boolean | undefined;
	plaque?: boolean | undefined;
	suppuration?: boolean | undefined;
	calculus?: boolean | undefined;
}

export interface UpsertPatientFullPeriodontogramParams {
	orgId: string;
	patientId: string;
	rawPatientId?: string | null | undefined;
	visitId?: string | null | undefined;
	recordedByUserId: string | null;
	teeth?: Array<PatchToothInput> | undefined;
	sites?: Array<SiteItemInput> | undefined;
	notes?: string | null | undefined;
	status?: "draft" | "closed" | undefined;
	autoClose?: boolean | undefined;
	psrData?: Record<string, unknown> | undefined;
	tx?: TenantDb | undefined;
	demoOptions?: { readonly allowSyntheticDemoIds?: boolean | undefined } | undefined;
}

export async function upsertSingleSiteRecord(
	executor: TenantDb | typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0],
	snapshotId: string,
	toothId: string | null,
	toothNumber: number,
	siteCode: string,
	item: SiteItemInput,
) {
	const rawCode = (siteCode || "").toUpperCase();
	const normalizedSiteCode =
		rawCode === "MB" ? "MV" :
		rawCode === "B" ? "V" :
		rawCode === "DB" ? "DV" : rawCode;

	const pd = item.probingDepthMm ?? item.probing_depth_mm;
	const gm = item.gingivalMarginMm ?? item.gingival_margin_mm;
	const bop = item.bleedingOnProbing ?? item.bleeding_on_probing;

	const valuesToInsert: typeof periodontogramSites.$inferInsert = {
		snapshotId,
		toothId,
		toothNumber,
		siteCode: normalizedSiteCode,
		probingDepthMm: pd !== undefined ? pd : null,
		gingivalMarginMm: gm !== undefined ? gm : null,
		bleedingOnProbing: bop !== undefined ? bop : false,
		plaque: item.plaque !== undefined ? item.plaque : false,
		suppuration: item.suppuration !== undefined ? item.suppuration : false,
		calculus: item.calculus !== undefined ? item.calculus : false,
	};

	const [saved] = await executor
		.insert(periodontogramSites)
		.values(valuesToInsert)
		.onConflictDoUpdate({
			target: [
				periodontogramSites.snapshotId,
				periodontogramSites.toothNumber,
				periodontogramSites.siteCode,
			],
			set: {
				...(pd !== undefined ? { probingDepthMm: pd } : {}),
				...(gm !== undefined ? { gingivalMarginMm: gm } : {}),
				...(bop !== undefined ? { bleedingOnProbing: bop } : {}),
				...(item.plaque !== undefined ? { plaque: item.plaque } : {}),
				...(item.suppuration !== undefined
					? { suppuration: item.suppuration }
					: {}),
				...(item.calculus !== undefined ? { calculus: item.calculus } : {}),
				updatedAt: new Date(),
			},
		})
		.returning();

	return saved;
}

/**
 * Атомарный пакетный upsert сайтов зондирования (до 192 точек за 1 SQL-запрос).
 */
export async function batchUpsertSites(
	executor: TenantDb | typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0],
	snapshotId: string,
	sites: SiteItemInput[],
	toothIdMap?: Map<number, string>,
): Promise<Array<typeof periodontogramSites.$inferSelect>> {
	if (sites.length === 0) return [];

	// Дедупликация по (toothNumber, normalizedSiteCode) с приоритетом последнего значения,
	// чтобы исключить PG 21000 ON CONFLICT cannot affect row a second time (например MB + MV).
	const deduped = new Map<
		string,
		{ toothNumber: number; siteCode: string; item: SiteItemInput }
	>();
	for (const s of sites) {
		const toothNumber = s.toothNumber ?? s.tooth_number;
		const siteCode = s.siteCode ?? s.site_code;
		if (!toothNumber || !siteCode) continue;

		const rawCode = siteCode.toUpperCase();
		const normalizedSiteCode =
			rawCode === "MB" ? "MV" :
			rawCode === "B" ? "V" :
			rawCode === "DB" ? "DV" : rawCode;

		const key = `${toothNumber}:${normalizedSiteCode}`;
		const prev = deduped.get(key)?.item;
		const pd = s.probingDepthMm ?? s.probing_depth_mm;
		const gm = s.gingivalMarginMm ?? s.gingival_margin_mm;
		const bop = s.bleedingOnProbing ?? s.bleeding_on_probing;
		const mergedItem: SiteItemInput = {
			toothNumber,
			siteCode: normalizedSiteCode,
			probingDepthMm: pd !== undefined ? pd : (prev?.probingDepthMm ?? prev?.probing_depth_mm),
			gingivalMarginMm: gm !== undefined ? gm : (prev?.gingivalMarginMm ?? prev?.gingival_margin_mm),
			bleedingOnProbing: bop !== undefined ? bop : (prev?.bleedingOnProbing ?? prev?.bleeding_on_probing),
			plaque: s.plaque !== undefined ? s.plaque : prev?.plaque,
			suppuration: s.suppuration !== undefined ? s.suppuration : prev?.suppuration,
			calculus: s.calculus !== undefined ? s.calculus : prev?.calculus,
		};
		deduped.set(key, {
			toothNumber,
			siteCode: normalizedSiteCode,
			item: mergedItem,
		});
	}

	if (deduped.size === 0) return [];

	const uniqueToothNumbers = [...new Set([...deduped.values()].map((d) => d.toothNumber))];
	const existingRows = await executor
		.select()
		.from(periodontogramSites)
		.where(
			and(
				eq(periodontogramSites.snapshotId, snapshotId),
				inArray(periodontogramSites.toothNumber, uniqueToothNumbers),
			),
		)
		.orderBy(asc(periodontogramSites.toothNumber), asc(periodontogramSites.siteCode))
		.for("update");
	const existingByKey = new Map(
		existingRows.map((row) => [`${row.toothNumber}:${row.siteCode}`, row]),
	);

	const siteValues: Array<typeof periodontogramSites.$inferInsert> = [];
	const now = new Date();
	for (const [key, entry] of deduped.entries()) {
		const { toothNumber, siteCode: normalizedSiteCode, item: s } = entry;
		const existing = existingByKey.get(key);

		const pd = s.probingDepthMm ?? s.probing_depth_mm;
		const gm = s.gingivalMarginMm ?? s.gingival_margin_mm;
		const bop = s.bleedingOnProbing ?? s.bleeding_on_probing;

		siteValues.push({
			snapshotId,
			toothId: existing?.toothId ?? toothIdMap?.get(toothNumber) ?? null,
			toothNumber,
			siteCode: normalizedSiteCode,
			probingDepthMm: pd !== undefined ? pd : (existing?.probingDepthMm ?? null),
			gingivalMarginMm: gm !== undefined ? gm : (existing?.gingivalMarginMm ?? null),
			bleedingOnProbing: bop !== undefined ? bop : (existing?.bleedingOnProbing ?? false),
			plaque: s.plaque !== undefined ? s.plaque : (existing?.plaque ?? false),
			suppuration: s.suppuration !== undefined ? s.suppuration : (existing?.suppuration ?? false),
			calculus: s.calculus !== undefined ? s.calculus : (existing?.calculus ?? false),
			updatedAt: now,
		});
	}

	return await executor
		.insert(periodontogramSites)
		.values(siteValues)
		.onConflictDoUpdate({
			target: [
				periodontogramSites.snapshotId,
				periodontogramSites.toothNumber,
				periodontogramSites.siteCode,
			],
			set: {
				probingDepthMm: sql`excluded.probing_depth_mm`,
				gingivalMarginMm: sql`excluded.gingival_margin_mm`,
				bleedingOnProbing: sql`excluded.bleeding_on_probing`,
				plaque: sql`excluded.plaque`,
				suppuration: sql`excluded.suppuration`,
				calculus: sql`excluded.calculus`,
				updatedAt: now,
			},
		})
		.returning();
}

/**
 * Атомарный пакетный update параметров зубов (до 32 зубов за 1 SQL-запрос).
 */
export async function batchUpsertTeeth(
	executor: TenantDb | typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0],
	snapshotId: string,
	teeth: PatchToothInput[],
): Promise<Array<typeof periodontogramTeeth.$inferSelect>> {
	if (teeth.length === 0) return [];

	const deduped = new Map<number, PatchToothInput>();
	for (const t of teeth) {
		const toothNumber = t.toothNumber ?? t.tooth_number;
		if (!toothNumber) continue;
		const prev = deduped.get(toothNumber);
		const isPresent = t.isPresent ?? t.is_present;
		const isImplant = t.isImplant ?? t.is_implant;
		const furcationBuccal = t.furcationBuccal ?? t.furcation_buccal;
		const furcationLingual = t.furcationLingual ?? t.furcation_lingual;
		const keratinizedGingivaMm = t.keratinizedGingivaMm ?? t.keratinized_gingiva_mm;
		deduped.set(toothNumber, {
			toothNumber,
			isPresent: isPresent !== undefined ? isPresent : (prev?.isPresent ?? prev?.is_present),
			isImplant: isImplant !== undefined ? isImplant : (prev?.isImplant ?? prev?.is_implant),
			mobility: t.mobility !== undefined ? t.mobility : prev?.mobility,
			prognosis: t.prognosis !== undefined ? t.prognosis : prev?.prognosis,
			furcationBuccal:
				furcationBuccal !== undefined
					? furcationBuccal
					: (prev?.furcationBuccal ?? prev?.furcation_buccal),
			furcationLingual:
				furcationLingual !== undefined
					? furcationLingual
					: (prev?.furcationLingual ?? prev?.furcation_lingual),
			keratinizedGingivaMm:
				keratinizedGingivaMm !== undefined
					? keratinizedGingivaMm
					: (prev?.keratinizedGingivaMm ?? prev?.keratinized_gingiva_mm),
		});
	}

	if (deduped.size === 0) return [];

	const uniqueToothNumbers = [...deduped.keys()];
	const existingRows = await executor
		.select()
		.from(periodontogramTeeth)
		.where(
			and(
				eq(periodontogramTeeth.snapshotId, snapshotId),
				inArray(periodontogramTeeth.toothNumber, uniqueToothNumbers),
			),
		)
		.orderBy(asc(periodontogramTeeth.toothNumber))
		.for("update");
	const existingByTooth = new Map(existingRows.map((row) => [row.toothNumber, row]));

	const teethValues: Array<typeof periodontogramTeeth.$inferInsert> = [];
	const now = new Date();
	for (const [toothNumber, t] of deduped.entries()) {
		const existing = existingByTooth.get(toothNumber);
		const isPresent = t.isPresent ?? t.is_present;
		const isImplant = t.isImplant ?? t.is_implant;
		const furcationBuccal = t.furcationBuccal ?? t.furcation_buccal;
		const furcationLingual = t.furcationLingual ?? t.furcation_lingual;
		const keratinizedGingivaMm = t.keratinizedGingivaMm ?? t.keratinized_gingiva_mm;

		teethValues.push({
			snapshotId,
			toothNumber,
			isPresent: isPresent !== undefined ? isPresent : (existing?.isPresent ?? true),
			isImplant: isImplant !== undefined ? isImplant : (existing?.isImplant ?? false),
			mobility: t.mobility !== undefined ? t.mobility : (existing?.mobility ?? null),
			prognosis: t.prognosis !== undefined ? t.prognosis : (existing?.prognosis ?? null),
			furcationBuccal:
				furcationBuccal !== undefined
					? furcationBuccal
					: (existing?.furcationBuccal ?? null),
			furcationLingual:
				furcationLingual !== undefined
					? furcationLingual
					: (existing?.furcationLingual ?? null),
			keratinizedGingivaMm:
				keratinizedGingivaMm !== undefined
					? keratinizedGingivaMm
					: (existing?.keratinizedGingivaMm ?? null),
			updatedAt: now,
		});
	}

	return await executor
		.insert(periodontogramTeeth)
		.values(teethValues)
		.onConflictDoUpdate({
			target: [
				periodontogramTeeth.snapshotId,
				periodontogramTeeth.toothNumber,
			],
			set: {
				isPresent: sql`excluded.is_present`,
				isImplant: sql`excluded.is_implant`,
				mobility: sql`excluded.mobility`,
				prognosis: sql`excluded.prognosis`,
				furcationBuccal: sql`excluded.furcation_buccal`,
				furcationLingual: sql`excluded.furcation_lingual`,
				keratinizedGingivaMm: sql`excluded.keratinized_gingiva_mm`,
				updatedAt: now,
			},
		})
		.returning();
}
