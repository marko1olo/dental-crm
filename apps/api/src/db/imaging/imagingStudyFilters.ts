import type { ImagingStudy } from "@dental/shared";
import { and, desc, eq, or, sql } from "drizzle-orm";
import {
	buildDescTimestampIdKeysetCondition,
	decodeTimestampIdCursor,
} from "../keysetPagination.js";
import { type TenantDb, withTenantReadCtx } from "../rls.js";
import * as schema from "../schema.js";
import { mapImagingStudy } from "./imagingMappers.js";

export interface ImagingStudiesQueryFilters {
	patientId?: string | null | undefined;
	modality?: string | null | undefined;
	bindingStatus?: string | null | undefined;
	search?: string | null | undefined;
	limit?: number | undefined;
	offset?: number | undefined;
	cursor?: string | undefined;
}

function escapeLikePattern(raw: string): string {
	return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export async function getImagingStudiesWithFilters(
	organizationId: string,
	filters: ImagingStudiesQueryFilters = {},
	externalTx?: TenantDb | undefined,
): Promise<ImagingStudy[]> {
	const conditions = [eq(schema.imagingStudies.organizationId, organizationId)];

	if (filters.patientId) {
		conditions.push(eq(schema.imagingStudies.patientId, filters.patientId));
	}
	if (filters.modality) {
		conditions.push(sql`lower(${schema.imagingStudies.modality}) = lower(${filters.modality})`);
	}
	if (filters.bindingStatus) {
		conditions.push(eq(schema.imagingStudies.bindingStatus, filters.bindingStatus));
	}
	if (filters.search && filters.search.trim().length > 0) {
		const searchPattern = `%${escapeLikePattern(filters.search.trim().toLowerCase())}%`;
		const searchFilter = or(
			sql`lower(${schema.imagingStudies.title}) LIKE ${searchPattern} ESCAPE '\\'`,
			sql`lower(${schema.imagingStudies.dicomPatientName}) LIKE ${searchPattern} ESCAPE '\\'`,
			sql`lower(${schema.patients.fullName}) LIKE ${searchPattern} ESCAPE '\\'`,
		);
		if (searchFilter) {
			conditions.push(searchFilter);
		}
	}

	const limitVal = filters.limit && filters.limit > 0 ? filters.limit : 500;
	const offsetVal =
		typeof filters.offset === "number" && Number.isFinite(filters.offset) && filters.offset > 0
			? Math.trunc(filters.offset)
			: 0;
	const cursorCond = buildDescTimestampIdKeysetCondition(
		schema.imagingStudies.capturedAt,
		schema.imagingStudies.id,
		decodeTimestampIdCursor(filters.cursor),
	);
	if (cursorCond) {
		conditions.push(cursorCond);
	}

	const runQuery = (tx: TenantDb) => {
		const baseQuery = tx
			.select({
				study: schema.imagingStudies,
				patientFullName: schema.patients.fullName,
			})
			.from(schema.imagingStudies)
			.leftJoin(
				schema.patients,
				and(
					eq(schema.patients.organizationId, organizationId),
					eq(schema.patients.id, schema.imagingStudies.patientId),
				),
			)
			.where(and(...conditions))
			.orderBy(desc(schema.imagingStudies.capturedAt), desc(schema.imagingStudies.id))
			.limit(limitVal);
		return offsetVal > 0 ? baseQuery.offset(offsetVal) : baseQuery;
	};

	const rows = externalTx
		? await runQuery(externalTx)
		: await withTenantReadCtx(organizationId, runQuery);

	return rows.map((r) => mapImagingStudy(r.study, r.patientFullName));
}

export async function getImagingStudiesForPatient(
	organizationId: string,
	patientId: string,
	externalTx?: TenantDb | undefined,
): Promise<ImagingStudy[]> {
	return getImagingStudiesWithFilters(organizationId, { patientId }, externalTx);
}

export async function getAllImagingStudies(
	organizationId: string,
	externalTx?: TenantDb | undefined,
): Promise<ImagingStudy[]> {
	return getImagingStudiesWithFilters(organizationId, {}, externalTx);
}
