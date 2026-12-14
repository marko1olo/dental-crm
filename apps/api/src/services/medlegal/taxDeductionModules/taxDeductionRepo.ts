import type { FnsKinshipCode, TaxSubmissionsListQuery } from "@dental/shared";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	familyGroups,
	installmentContracts,
	patientRelationships,
	patients,
	paymentFiscalLineAllocations,
	payments,
	taxDeductionSubmissions,
	taxSubmissionPaymentLinks,
	type TaxDeductionSubmissionRow,
} from "../../../db/schema.js";
import { MedLegalDomainError } from "../signingEngine/types.js";
import { inferKinshipCodeFromRelationship } from "./taxDeductionPayer.pure.js";

function getPgErrorCode(err: unknown): string | undefined {
	if (typeof err === "object" && err !== null) {
		if ("code" in err) {
			const code = Reflect.get(err, "code");
			if (typeof code === "string") return code;
		}
		if ("cause" in err) {
			const cause = Reflect.get(err, "cause");
			if (typeof cause === "object" && cause !== null && "code" in cause) {
				const causeCode = Reflect.get(cause, "code");
				if (typeof causeCode === "string") return causeCode;
			}
		}
	}
	return undefined;
}

export async function listTaxDeductionSubmissionsInTx(
	tx: TenantDb,
	organizationId: string,
	query: TaxSubmissionsListQuery,
): Promise<TaxDeductionSubmissionRow[]> {
	const conditions = [eq(taxDeductionSubmissions.organizationId, organizationId)];
	if (query.taxYear !== undefined) {
		conditions.push(eq(taxDeductionSubmissions.taxYear, query.taxYear));
	}
	if (query.patientId !== undefined) {
		conditions.push(eq(taxDeductionSubmissions.patientId, query.patientId));
	}
	if (query.status !== undefined) {
		conditions.push(eq(taxDeductionSubmissions.submissionStatus, query.status));
	}
	return tx
		.select()
		.from(taxDeductionSubmissions)
		.where(and(...conditions))
		.orderBy(
			desc(taxDeductionSubmissions.createdAt),
			desc(taxDeductionSubmissions.id),
		)
		.limit(query.limit);
}

export async function findPatientForTaxInTx(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
) {
	const [patient] = await tx
		.select()
		.from(patients)
		.where(
			and(
				eq(patients.organizationId, organizationId),
				eq(patients.id, patientId),
			),
		)
		.limit(1);
	return patient ?? null;
}

export async function lockPaymentsForTaxBatchInTx(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
	sortedPaymentIds: readonly string[],
) {
	return tx
		.select()
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, organizationId),
				eq(payments.patientId, patientId),
				inArray(payments.id, [...sortedPaymentIds]),
			),
		)
		.orderBy(asc(payments.id))
		.for("update");
}

export async function loadInstallmentContractHintsInTx(
	tx: TenantDb,
	organizationId: string,
	installmentIds: readonly string[],
): Promise<Map<string, string>> {
	const contractFinMap = new Map<string, string>();
	if (installmentIds.length === 0) return contractFinMap;

	const contracts = await tx
		.select({
			id: installmentContracts.id,
			notes: installmentContracts.notes,
		})
		.from(installmentContracts)
		.where(
			and(
				eq(installmentContracts.organizationId, organizationId),
				inArray(installmentContracts.id, [...installmentIds]),
			),
		);

	for (const c of contracts) {
		const notesLower = (c.notes ?? "").toLowerCase();
		if (notesLower.includes("банк") || notesLower.includes("pos")) {
			contractFinMap.set(c.id, "bank_pos_credit");
		} else {
			contractFinMap.set(c.id, "clinic_internal_installment");
		}
	}
	return contractFinMap;
}

export async function loadFiscalLineAllocationsByPaymentIdsInTx(
	tx: TenantDb,
	organizationId: string,
	paymentIds: readonly string[],
) {
	if (paymentIds.length === 0) return new Map();
	const rows = await tx
		.select()
		.from(paymentFiscalLineAllocations)
		.where(
			and(
				eq(paymentFiscalLineAllocations.organizationId, organizationId),
				inArray(paymentFiscalLineAllocations.paymentId, [...paymentIds]),
			),
		);
	const byPaymentId = new Map<string, typeof rows>();
	for (const row of rows) {
		const bucket = byPaymentId.get(row.paymentId) ?? [];
		bucket.push(row);
		byPaymentId.set(row.paymentId, bucket);
	}
	return byPaymentId;
}

export async function resolveFamilyHeadAndRelationshipInTx(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
	familyGroupId: string,
): Promise<{
	familyPayerPatient: typeof patients.$inferSelect | null;
	inferredKinshipFromFamily: FnsKinshipCode | null;
}> {
	const [fg] = await tx
		.select({
			headPatientId: familyGroups.headPatientId,
			primaryPatientId: familyGroups.primaryPatientId,
		})
		.from(familyGroups)
		.where(
			and(
				eq(familyGroups.organizationId, organizationId),
				eq(familyGroups.id, familyGroupId),
			),
		)
		.limit(1);
	const headId = fg?.headPatientId ?? fg?.primaryPatientId ?? null;
	if (!headId || headId === patientId) {
		return { familyPayerPatient: null, inferredKinshipFromFamily: null };
	}

	const [headRow] = await tx
		.select()
		.from(patients)
		.where(
			and(eq(patients.organizationId, organizationId), eq(patients.id, headId)),
		)
		.limit(1);
	if (!headRow) {
		return { familyPayerPatient: null, inferredKinshipFromFamily: null };
	}

	const [rel] = await tx
		.select({ relationshipType: patientRelationships.relationshipType })
		.from(patientRelationships)
		.where(
			and(
				eq(patientRelationships.organizationId, organizationId),
				eq(patientRelationships.patientId, patientId),
				eq(patientRelationships.relatedPatientId, headRow.id),
			),
		)
		.limit(1);

	return {
		familyPayerPatient: headRow,
		inferredKinshipFromFamily: inferKinshipCodeFromRelationship(
			rel?.relationshipType,
		),
	};
}

export async function insertPreparedSubmissionWithLinksInTx(params: {
	tx: TenantDb;
	organizationId: string;
	submissionValues: typeof taxDeductionSubmissions.$inferInsert;
	paymentLinks: Array<
		Omit<typeof taxSubmissionPaymentLinks.$inferInsert, "submissionId">
	>;
}): Promise<TaxDeductionSubmissionRow> {
	const { tx, paymentLinks } = params;
	const [insertedSubmission] = await tx
		.insert(taxDeductionSubmissions)
		.values(params.submissionValues)
		.returning();

	if (!insertedSubmission) {
		throw new MedLegalDomainError(
			500,
			"TaxSubmissionInsertFailed",
			"Не удалось сохранить пакет налогового вычета.",
		);
	}

	try {
		await tx.insert(taxSubmissionPaymentLinks).values(
			paymentLinks.map((link) => ({
				...link,
				submissionId: insertedSubmission.id,
			})),
		);
	} catch (err: unknown) {
		if (getPgErrorCode(err) === "23505") {
			throw new MedLegalDomainError(
				409,
				"TaxPaymentAlreadyAllocated",
				"Один из чеков уже включён в активную справку ФНС за этот налоговый год (нарушение уникальности uq_tax_payment_active_per_year).",
				{ pgCode: "23505" },
			);
		}
		throw err;
	}

	return insertedSubmission;
}
