import {
	calculateMaxRedeemablePoints,
	getLoyaltyTierDefinition,
	kopecksToNumericString,
	parseKopecks,
	sumPaymentFlowBigInt,
	type LoyaltyTierId,
} from "@dental/shared";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import { installmentContracts, patientInvoices, payments } from "../../db/schema.js";

export function isPgUniqueViolation(err: unknown): boolean {
	if (!err || typeof err !== "object") return false;
	if (Reflect.get(err, "code") === "23505") return true;
	const cause = Reflect.get(err, "cause");
	if (cause) return isPgUniqueViolation(cause);
	return false;
}

export function resolveCanonicalInvoiceTotalKop(invoice: {
	totalPriceKopecks: number | bigint | null;
}): number {
	return invoice.totalPriceKopecks != null ? Number(invoice.totalPriceKopecks) : 0;
}

export async function lockAndResolveLoyaltyInvoice(
	tx: TenantDb,
	params: {
		orgId: string;
		invoiceId: string;
		allowedPatientIds: readonly string[];
	},
): Promise<
	| { ok: true; invoiceTotalRub: number; invoiceTotalKop: number }
	| { ok: false; message: string; code: number }
> {
	const [invoice] = await tx
		.select({
			id: patientInvoices.id,
			patientId: patientInvoices.patientId,
			visitId: patientInvoices.visitId,
			status: patientInvoices.status,
			totalPriceKopecks: patientInvoices.totalPriceKopecks,
		})
		.from(patientInvoices)
		.where(
			and(
				eq(patientInvoices.id, params.invoiceId),
				eq(patientInvoices.organizationId, params.orgId),
			),
		)
		.orderBy(asc(patientInvoices.id))
		.for("update")
		.limit(1);

	if (!invoice || !params.allowedPatientIds.includes(invoice.patientId)) {
		return { ok: false, message: "Счёт не найден или чужой", code: 404 };
	}
	if (
		invoice.status === "paid" ||
		invoice.status === "paid_warranty" ||
		invoice.status === "refunded" ||
		invoice.status === "voided" ||
		invoice.status === "cancelled"
	) {
		return { ok: false, message: "Счёт уже оплачен или аннулирован", code: 409 };
	}

	const invoiceTotalKop = resolveCanonicalInvoiceTotalKop(invoice);
	let useLegacyVisitFallback = false;
	if (invoice.visitId) {
		const [cntRow] = await tx
			.select({ cnt: sql<number>`count(*)::int` })
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.organizationId, params.orgId),
					eq(patientInvoices.visitId, invoice.visitId),
				),
			);
		useLegacyVisitFallback = (cntRow?.cnt ?? 0) === 1;
	}
	const linkedContracts = await tx
		.select({ id: installmentContracts.id })
		.from(installmentContracts)
		.where(
			and(
				eq(installmentContracts.organizationId, params.orgId),
				eq(installmentContracts.patientId, invoice.patientId),
				or(
					eq(installmentContracts.invoiceId, invoice.id),
					sql`${installmentContracts.notes} like ${`%[invoice:${invoice.id}]%`}`,
				),
			),
		);
	const linkedContractIds = linkedContracts.map((c) => c.id);
	const linkConditions = [
		sql`coalesce(${payments.invoiceId}, ${payments.documentId}) = ${invoice.id}`,
	];
	if (linkedContractIds.length > 0) {
		linkConditions.push(inArray(payments.installmentContractId, linkedContractIds));
		const contractDocCond = and(
			isNull(payments.invoiceId),
			inArray(payments.documentId, linkedContractIds),
		);
		if (contractDocCond) linkConditions.push(contractDocCond);
	}
	if (invoice.visitId && useLegacyVisitFallback) {
		const visitLegacyCond = and(
			eq(payments.visitId, invoice.visitId),
			isNull(payments.documentId),
			isNull(payments.invoiceId),
		);
		if (visitLegacyCond) linkConditions.push(visitLegacyCond);
	}
	const paidRows = await tx
		.select({
			amountKopecks: payments.amountKopecks,
			status: payments.status,
			fiscalReceipt: payments.fiscalReceipt,
		})
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, params.orgId),
				eq(payments.patientId, invoice.patientId),
				or(eq(payments.status, "paid"), eq(payments.status, "refunded")),
				linkConditions.length === 1 ? linkConditions[0] : or(...linkConditions),
			),
		);
	const flow = sumPaymentFlowBigInt(paidRows, "ledger");
	const netPaidKop = flow.netKopecks > 0n ? Number(flow.netKopecks) : 0;
	const remainingKop = Math.max(0, invoiceTotalKop - netPaidKop);
	if (invoiceTotalKop > 0 && remainingKop <= 0) {
		return { ok: false, message: "Счёт уже полностью оплачен", code: 409 };
	}
	const remainingRub = Number(kopecksToNumericString(remainingKop));
	return { ok: true, invoiceTotalRub: remainingRub, invoiceTotalKop: remainingKop };
}

export function resolvePatientLoyaltyCoveragePercent(params: {
	hasFamilyGroup: boolean;
	lifetimeSpentPoints: string | number | null | undefined;
	lifetimeEarnedPoints: string | number | null | undefined;
	allowFullCoverage?: boolean | undefined;
}): number {
	if (params.allowFullCoverage) return 100;

	let patientTierId: LoyaltyTierId = params.hasFamilyGroup ? "family" : "silver";
	const lifetimeSpentKop = parseKopecks(params.lifetimeSpentPoints ?? 0);
	const lifetimeEarnedKop = parseKopecks(params.lifetimeEarnedPoints ?? 0);
	if (lifetimeSpentKop >= 40000000 || lifetimeEarnedKop >= 4000000) {
		patientTierId = "platinum";
	} else if (lifetimeSpentKop >= 15000000 || lifetimeEarnedKop >= 1500000) {
		if (patientTierId !== "family") {
			patientTierId = "gold";
		}
	}
	return getLoyaltyTierDefinition(patientTierId).maxInvoiceCoveragePercent;
}

export function evaluateLoyaltyRedemptionCoverage(params: {
	hasFamilyGroup: boolean;
	lifetimeSpentPoints: string | number | null | undefined;
	lifetimeEarnedPoints: string | number | null | undefined;
	invoiceAmountRub: number;
	availablePoints: number;
	allowFullCoverage?: boolean | undefined;
}): {
	maxCoveragePercent: number;
	maxAllowedPoints: number;
	maxDiscountRub: number;
	remainingPaymentRub: number;
} {
	const maxCoveragePercent = resolvePatientLoyaltyCoveragePercent({
		hasFamilyGroup: params.hasFamilyGroup,
		lifetimeSpentPoints: params.lifetimeSpentPoints,
		lifetimeEarnedPoints: params.lifetimeEarnedPoints,
		allowFullCoverage: params.allowFullCoverage,
	});
	const coverage = calculateMaxRedeemablePoints(
		params.invoiceAmountRub,
		params.availablePoints,
		maxCoveragePercent,
	);
	return {
		maxCoveragePercent,
		...coverage,
	};
}
