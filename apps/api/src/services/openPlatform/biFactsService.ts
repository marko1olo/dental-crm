import type {
	BiFactsQuery,
	BiPaymentFact,
	BiUnitEconomicsFact,
	BiVisitFact,
} from "@dental/shared";
import { and, asc, eq, gte, lte, type SQL } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import {
	buildAscTimestampIdKeysetCondition,
	decodeTimestampIdCursor,
	encodeTimestampIdCursor,
	pgTimestampUtcMicrosExpr,
} from "../../db/keysetPagination.js";
import { payments, visits, visitUnitEconomics } from "../../db/schema.js";
import { stripDiagnosisPayload } from "../../security/medicalSecrecyWarden.js";

export interface BiKeysetPage<T> {
	readonly items: readonly T[];
	readonly hasMore: boolean;
	readonly nextCursor: {
		readonly cursorUpdatedAt: string;
		readonly cursorId: string;
		readonly token: string;
	} | null;
}

function buildCursorFromQuery(query: BiFactsQuery) {
	if (!query.cursorUpdatedAt || !query.cursorId) {
		return null;
	}
	return decodeTimestampIdCursor(`${query.cursorUpdatedAt}::${query.cursorId}`);
}

export async function queryBiVisitFactsInTx(
	tx: TenantDb,
	organizationId: string,
	query: BiFactsQuery,
	allowClinicalDiagnoses: boolean,
): Promise<BiKeysetPage<BiVisitFact>> {
	const limit = query.limit;
	const conditions: SQL[] = [
		eq(visits.organizationId, organizationId),
		eq(visits.isTrainingSandbox, false),
	];

	if (query.fromDate) {
		conditions.push(gte(visits.updatedAt, new Date(`${query.fromDate}T00:00:00.000Z`)));
	}
	if (query.toDate) {
		conditions.push(lte(visits.updatedAt, new Date(`${query.toDate}T23:59:59.999Z`)));
	}

	const keysetCondition = buildAscTimestampIdKeysetCondition(
		visits.updatedAt,
		visits.id,
		buildCursorFromQuery(query),
	);
	if (keysetCondition) {
		conditions.push(keysetCondition);
	}

	const rows = await tx
		.select({
			id: visits.id,
			organizationId: visits.organizationId,
			patientId: visits.patientId,
			appointmentId: visits.appointmentId,
			status: visits.status,
			diagnosis: visits.diagnosis,
			signedAt: visits.signedAt,
			updatedAt: visits.updatedAt,
			cursorUpdatedAtUs: pgTimestampUtcMicrosExpr(visits.updatedAt),
			createdAt: visits.createdAt,
		})
		.from(visits)
		.where(and(...conditions))
		.orderBy(asc(visits.updatedAt), asc(visits.id))
		.limit(limit + 1);

	const hasMore = rows.length > limit;
	const pageRows = hasMore ? rows.slice(0, limit) : rows;

	const items: BiVisitFact[] = pageRows.map((row) => {
		const rawFact: BiVisitFact = {
			visitId: row.id,
			organizationId: row.organizationId,
			patientId: row.patientId,
			appointmentId: row.appointmentId,
			status: row.status,
			...(allowClinicalDiagnoses ? { diagnosis: row.diagnosis ?? null } : {}),
			signedAt: row.signedAt ? row.signedAt.toISOString() : null,
			updatedAt: row.updatedAt.toISOString(),
			createdAt: row.createdAt.toISOString(),
		};
		return allowClinicalDiagnoses
			? rawFact
			: stripDiagnosisPayload(rawFact, { strict: true });
	});

	const last = pageRows[pageRows.length - 1];
	const nextCursor =
		hasMore && last
			? {
					cursorUpdatedAt: last.cursorUpdatedAtUs,
					cursorId: last.id,
					token: encodeTimestampIdCursor(last.cursorUpdatedAtUs, last.id),
			  }
			: null;

	return { items, hasMore, nextCursor };
}

export async function queryBiPaymentFactsInTx(
	tx: TenantDb,
	organizationId: string,
	query: BiFactsQuery,
): Promise<BiKeysetPage<BiPaymentFact>> {
	const limit = query.limit;
	const conditions: SQL[] = [eq(payments.organizationId, organizationId)];

	if (query.fromDate) {
		conditions.push(gte(payments.paidAt, new Date(`${query.fromDate}T00:00:00.000Z`)));
	}
	if (query.toDate) {
		conditions.push(lte(payments.paidAt, new Date(`${query.toDate}T23:59:59.999Z`)));
	}

	const keysetCondition = buildAscTimestampIdKeysetCondition(
		payments.updatedAt,
		payments.id,
		buildCursorFromQuery(query),
	);
	if (keysetCondition) {
		conditions.push(keysetCondition);
	}

	const rows = await tx
		.select({
			id: payments.id,
			organizationId: payments.organizationId,
			clinicId: payments.clinicId,
			patientId: payments.patientId,
			visitId: payments.visitId,
			invoiceId: payments.invoiceId,
			amountKopecks: payments.amountKopecks,
			method: payments.method,
			status: payments.status,
			paidAt: payments.paidAt,
			updatedAt: payments.updatedAt,
			cursorUpdatedAtUs: pgTimestampUtcMicrosExpr(payments.updatedAt),
		})
		.from(payments)
		.where(and(...conditions))
		.orderBy(asc(payments.updatedAt), asc(payments.id))
		.limit(limit + 1);

	const hasMore = rows.length > limit;
	const pageRows = hasMore ? rows.slice(0, limit) : rows;

	const items: BiPaymentFact[] = pageRows.map((row) => ({
		paymentId: row.id,
		organizationId: row.organizationId,
		clinicId: row.clinicId,
		patientId: row.patientId,
		visitId: row.visitId,
		invoiceId: row.invoiceId,
		amountKopecks: Number(row.amountKopecks),
		method: row.method,
		status: row.status,
		paidAt: row.paidAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	}));

	const last = pageRows[pageRows.length - 1];
	const nextCursor =
		hasMore && last
			? {
					cursorUpdatedAt: last.cursorUpdatedAtUs,
					cursorId: last.id,
					token: encodeTimestampIdCursor(last.cursorUpdatedAtUs, last.id),
			  }
			: null;

	return { items, hasMore, nextCursor };
}

export async function queryBiUnitEconomicsFactsInTx(
	tx: TenantDb,
	organizationId: string,
	query: BiFactsQuery,
): Promise<BiKeysetPage<BiUnitEconomicsFact>> {
	const limit = query.limit;
	const conditions: SQL[] = [
		eq(visitUnitEconomics.organizationId, organizationId),
	];

	if (query.fromDate) {
		conditions.push(gte(visitUnitEconomics.serviceDate, query.fromDate));
	}
	if (query.toDate) {
		conditions.push(lte(visitUnitEconomics.serviceDate, query.toDate));
	}

	const keysetCondition = buildAscTimestampIdKeysetCondition(
		visitUnitEconomics.recomputedAt,
		visitUnitEconomics.visitId,
		buildCursorFromQuery(query),
	);
	if (keysetCondition) {
		conditions.push(keysetCondition);
	}

	const rows = await tx
		.select({
			visitId: visitUnitEconomics.visitId,
			organizationId: visitUnitEconomics.organizationId,
			clinicId: visitUnitEconomics.clinicId,
			doctorUserId: visitUnitEconomics.doctorUserId,
			chairId: visitUnitEconomics.chairId,
			serviceDate: visitUnitEconomics.serviceDate,
			chairMinutes: visitUnitEconomics.chairMinutes,
			grossBilledKopecks: visitUnitEconomics.grossBilledKopecks,
			discountKopecks: visitUnitEconomics.discountKopecks,
			netPaidKopecks: visitUnitEconomics.netPaidKopecks,
			materialsBomKopecks: visitUnitEconomics.materialsBomKopecks,
			implantsLotKopecks: visitUnitEconomics.implantsLotKopecks,
			labCostKopecks: visitUnitEconomics.labCostKopecks,
			acquiringFeeKopecks: visitUnitEconomics.acquiringFeeKopecks,
			estimatedTaxKopecks: visitUnitEconomics.estimatedTaxKopecks,
			payrollCostKopecks: visitUnitEconomics.payrollCostKopecks,
			netContributionKopecks: visitUnitEconomics.netContributionKopecks,
			marginBps: visitUnitEconomics.marginBps,
			recomputedAt: visitUnitEconomics.recomputedAt,
			cursorUpdatedAtUs: pgTimestampUtcMicrosExpr(visitUnitEconomics.recomputedAt),
		})
		.from(visitUnitEconomics)
		.where(and(...conditions))
		.orderBy(asc(visitUnitEconomics.recomputedAt), asc(visitUnitEconomics.visitId))
		.limit(limit + 1);

	const hasMore = rows.length > limit;
	const pageRows = hasMore ? rows.slice(0, limit) : rows;

	const items: BiUnitEconomicsFact[] = pageRows.map((row) => ({
		visitId: row.visitId,
		organizationId: row.organizationId,
		clinicId: row.clinicId,
		doctorUserId: row.doctorUserId,
		chairId: row.chairId,
		serviceDate: String(row.serviceDate),
		chairMinutes: row.chairMinutes,
		grossBilledKopecks: Number(row.grossBilledKopecks),
		discountKopecks: Number(row.discountKopecks),
		netPaidKopecks: Number(row.netPaidKopecks),
		materialsBomKopecks: Number(row.materialsBomKopecks),
		implantsLotKopecks: Number(row.implantsLotKopecks),
		labCostKopecks: Number(row.labCostKopecks),
		acquiringFeeKopecks: Number(row.acquiringFeeKopecks),
		estimatedTaxKopecks: Number(row.estimatedTaxKopecks),
		payrollCostKopecks: Number(row.payrollCostKopecks),
		netContributionKopecks: Number(row.netContributionKopecks),
		marginBps: row.marginBps,
		recomputedAt: row.recomputedAt.toISOString(),
	}));

	const last = pageRows[pageRows.length - 1];
	const nextCursor =
		hasMore && last
			? {
					cursorUpdatedAt: last.cursorUpdatedAtUs,
					cursorId: last.visitId,
					token: encodeTimestampIdCursor(last.cursorUpdatedAtUs, last.visitId),
			  }
			: null;

	return { items, hasMore, nextCursor };
}
