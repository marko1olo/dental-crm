/**
 * balanceModules/balanceQueryService.ts — Read-only segregated patient balance calculation.
 * Segregates personal advances, family shared wallets (with spend limits & bidirectional kinship),
 * and loyalty bonus balances.
 */

import {
	kopecksToRubles,
	parseKopecks,
	parseStrictFiniteNumber,
	sumKopecks,
} from "@dental/shared";
import { and, asc, eq, inArray, ne, or } from "drizzle-orm";
import { requireSafeKopecksNumber, toSafeKopecksNumber } from "../../../core/safeJson.js";
import type { TenantDb } from "../../../db/rls.js";
import {
	advanceDepositTaggings,
	familyGroups,
	patientBonusBalances,
	patientRelationships,
	patients,
} from "../../../db/schema.js";
import type { PatientDetailedBalance } from "./types.js";

export async function getDetailedPatientBalance(
	tx: TenantDb,
	orgId: string,
	patientId: string,
): Promise<PatientDetailedBalance | null> {
	const [patient] = await tx
		.select()
		.from(patients)
		.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
		.limit(1);

	if (!patient) return null;

	// 1. Расчет личного аванса из активных записей advanceDepositTaggings
	const advanceRows = await tx
		.select()
		.from(advanceDepositTaggings)
		.where(
			and(
				eq(advanceDepositTaggings.organizationId, orgId),
				eq(advanceDepositTaggings.patientId, patientId),
				inArray(advanceDepositTaggings.allocationStatus, ["pinned", "unallocated"]),
				ne(advanceDepositTaggings.taggedTargetType, "family_wallet_refund"),
			),
		);

	const personalAdvanceKopecks = sumKopecks(
		advanceRows.map((row) => row.depositAmountKopecks),
	);

	// 2. Расчет доступного семейного баланса (с приоритетом balanceKopecks и учетом spendLimitKopecks)
	let hasFamily = false;
	let familyGroupId: string | null = null;
	let familyName: string | null = null;
	let familyBalanceKopecks = 0;
	let canSpend = false;
	let spendLimitKopecks: number | null = null;
	let availableFromFamilyKop = 0;

	let family: typeof familyGroups.$inferSelect | undefined;
	if (patient.familyGroupId) {
		const [byGroupId] = await tx
			.select()
			.from(familyGroups)
			.where(
				and(
					eq(familyGroups.id, patient.familyGroupId),
					eq(familyGroups.organizationId, orgId),
				),
			)
			.limit(1);
		family = byGroupId;
	} else {
		const [byHead] = await tx
			.select()
			.from(familyGroups)
			.where(
				and(
					eq(familyGroups.organizationId, orgId),
					or(
						eq(familyGroups.headPatientId, patient.id),
						eq(familyGroups.primaryPatientId, patient.id),
					),
				),
			)
			.limit(1);
		family = byHead;
	}

	if (family) {
		hasFamily = true;
		familyGroupId = family.id;
		familyName = family.name ?? family.groupName ?? "Семья";
		familyBalanceKopecks =
			family.balanceKopecks != null &&
			(family.balanceKopecks !== 0n || parseKopecks(family.balance || "0.00") === 0)
				? toSafeKopecksNumber(family.balanceKopecks)
				: parseKopecks(family.balance || "0.00");

		if (family.headPatientId === patient.id || family.primaryPatientId === patient.id) {
			canSpend = true;
		} else {
			const headOrPrimaryIds = [family.headPatientId, family.primaryPatientId].filter(
				(id): id is string => Boolean(id),
			);
			const preferredRel =
				headOrPrimaryIds.length > 0
					? (
							await tx
								.select()
								.from(patientRelationships)
								.where(
									and(
										eq(patientRelationships.organizationId, orgId),
										eq(patientRelationships.canSpendFamilyWallet, true),
										or(
											and(
												eq(patientRelationships.patientId, patient.id),
												inArray(patientRelationships.relatedPatientId, headOrPrimaryIds),
											),
											and(
												inArray(patientRelationships.patientId, headOrPrimaryIds),
												eq(patientRelationships.relatedPatientId, patient.id),
											),
										),
									),
								)
								.orderBy(asc(patientRelationships.id))
								.limit(1)
						)[0]
					: undefined;

			if (preferredRel) {
				canSpend = true;
				spendLimitKopecks =
					preferredRel.spendLimitKopecks != null
						? requireSafeKopecksNumber(
								preferredRel.spendLimitKopecks,
								"patientRelationships.spendLimitKopecks",
							)
						: null;
			}
		}

		if (canSpend) {
			availableFromFamilyKop =
				spendLimitKopecks !== null
					? Math.min(familyBalanceKopecks, spendLimitKopecks)
					: familyBalanceKopecks;
		}
	}

	// 3. Активные баллы лояльности
	let loyaltyBonusPoints = 0;
	const [bonusRow] = await tx
		.select()
		.from(patientBonusBalances)
		.where(
			and(
				eq(patientBonusBalances.organizationId, orgId),
				eq(patientBonusBalances.patientId, patientId),
			),
		)
		.limit(1);

	if (bonusRow?.activePoints) {
		loyaltyBonusPoints = parseStrictFiniteNumber(bonusRow.activePoints) ?? 0;
	}

	const totalAvailableKopecks = personalAdvanceKopecks + availableFromFamilyKop;

	return {
		patientId,
		patientFullName: patient.fullName?.trim() ?? "",
		personalAdvanceKopecks,
		personalAdvanceRub: kopecksToRubles(personalAdvanceKopecks),
		familyWallet: {
			hasFamily,
			familyGroupId,
			familyName,
			familyBalanceKopecks,
			familyBalanceRub: kopecksToRubles(familyBalanceKopecks),
			canSpend,
			spendLimitKopecks,
			availableToPatientKopecks: availableFromFamilyKop,
			availableToPatientRub: kopecksToRubles(availableFromFamilyKop),
		},
		loyaltyBonusPoints,
		totalAvailableForTreatmentKopecks: totalAvailableKopecks,
		totalAvailableForTreatmentRub: kopecksToRubles(totalAvailableKopecks),
	};
}
