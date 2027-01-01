/**
 * apps/api/src/routes/cashbox/paymentStages/dmsStage.ts
 *
 * Stage 6: Voluntary Health Insurance (DMS) Guarantee Letter Locking & Coverage Deduction.
 * Governed by Mandate 8e, 8v, 8bm, 8bo (Emergency Overdraft & Float Defect Elimination).
 */

import { and, asc, eq, or } from "drizzle-orm";
import {
	formatKopecksToRub,
	kopecksToRubles,
} from "@dental/shared";
import {
	getClinicTodayYmd,
	isExpiredInClinicTimeZone,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { dmsGuaranteeLetters } from "../../../db/schema.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import type { PaymentProcessingContext, StageStepResult, TenantTransaction } from "./types.js";

export async function validateAndLockDmsCoverage(
	tx: TenantTransaction,
	ctx: PaymentProcessingContext,
): Promise<StageStepResult> {
	if (ctx.isWarrantyPayment || ctx.requiredDmsKopecks <= 0n) {
		return { success: true };
	}

	const {
		orgId,
		body,
		requiredDmsKopecks,
		guaranteeLetterId,
		resolvedPatientId,
	} = ctx;

	const noteLower = (body.note ?? "").toLowerCase();
	const hasNegatedUrgency =
		/(?:^|[\s,.;:()\-])(?:не|без)\s+(?:экстрен|неотлож|острой\s+бол|urgent|emergency|overdraft)/i.test(
			noteLower,
		);
	const isUrgentCarePayment = Boolean(
		body.allowOverdraft ||
			body.isUrgentCare ||
			body.isEmergency ||
			body.hasAcutePain ||
			(body.note &&
				!hasNegatedUrgency &&
				/(острая боль|экстрен|неотлож|urgent|emergency|overdraft)/i.test(body.note)),
	);

	const isEmergencyLetterAlias = Boolean(
		guaranteeLetterId === "emergency" ||
			guaranteeLetterId === "emergency_pending_letter" ||
			guaranteeLetterId === "none" ||
			guaranteeLetterId === "acute-pain",
	);
	ctx.isEmergencyLetterAlias = isEmergencyLetterAlias;

	let lockedDmsLetter: typeof dmsGuaranteeLetters.$inferSelect | null = null;
	let dmsAmountToDeductKop = 0n;
	let newDmsUsedKop = 0n;
	let newDmsUsedRub = 0;
	let isDmsExhausted = false;
	const isUuidString = (val?: string | null): boolean =>
		Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val));
	const clinicTz = resolveClinicTimeZone(await clinicTimeZone(orgId, tx));
	const todayYmd = getClinicTodayYmd(clinicTz);

	if (isEmergencyLetterAlias || (isUrgentCarePayment && !guaranteeLetterId)) {
		// Mandate 8e: Acute pain / emergency bypass - proceed with pending letter
		lockedDmsLetter = null;
		dmsAmountToDeductKop = requiredDmsKopecks;
	} else {
		if (guaranteeLetterId) {
			if (isUuidString(guaranteeLetterId)) {
				const [matched] = await tx
					.select()
					.from(dmsGuaranteeLetters)
					.where(
						and(
							eq(dmsGuaranteeLetters.id, guaranteeLetterId),
							eq(dmsGuaranteeLetters.organizationId, orgId),
							...(resolvedPatientId ? [eq(dmsGuaranteeLetters.patientId, resolvedPatientId)] : []),
						),
					)
					.orderBy(asc(dmsGuaranteeLetters.id))
					.for("update")
					.limit(1);
				lockedDmsLetter = matched ?? null;
			}
		} else if (resolvedPatientId) {
			const candidateLetters = await tx
				.select()
				.from(dmsGuaranteeLetters)
				.where(
					and(
						eq(dmsGuaranteeLetters.patientId, resolvedPatientId),
						eq(dmsGuaranteeLetters.organizationId, orgId),
						or(
							eq(dmsGuaranteeLetters.status, "active"),
							eq(dmsGuaranteeLetters.status, "approved"),
						),
					),
				)
				.orderBy(asc(dmsGuaranteeLetters.id))
				.for("update");
			const usableLetters = candidateLetters.filter((letter) => {
				if (letter.validFrom && letter.validFrom > todayYmd) return false;
				if (letter.validUntil && isExpiredInClinicTimeZone(letter.validUntil, clinicTz)) return false;
				const maxCov = BigInt(letter.maxCoverageKopecks ?? 0n);
				const usedCov = BigInt(letter.usedAmountKopecks ?? 0n);
				return maxCov <= 0n || usedCov < maxCov;
			});
			if (usableLetters.length > 1) {
				return {
					failure: {
						kind: "dms_letter_ambiguous",
						letterCount: usableLetters.length,
					},
				};
			}
			lockedDmsLetter = usableLetters[0] ?? candidateLetters[0] ?? null;
		}

		if (!lockedDmsLetter) {
			if (isUrgentCarePayment) {
				lockedDmsLetter = null;
				dmsAmountToDeductKop = requiredDmsKopecks;
			} else {
				return {
					failure: {
						kind: "dms_letter_not_found",
						guaranteeLetterId: guaranteeLetterId || "не указан",
					},
				};
			}
		} else {
			if (lockedDmsLetter.status === "cancelled") {
				if (!isUrgentCarePayment) {
					return {
						failure: {
							kind: "dms_letter_cancelled",
							letterNumber: lockedDmsLetter.letterNumber,
						},
					};
				}
			}

			if (
				!isUrgentCarePayment &&
				lockedDmsLetter.validFrom &&
				lockedDmsLetter.validFrom > todayYmd
			) {
				return {
					failure: {
						kind: "dms_letter_not_yet_valid",
						letterNumber: lockedDmsLetter.letterNumber,
						validFrom: lockedDmsLetter.validFrom,
					},
				};
			}

			if (
				!isUrgentCarePayment &&
				(lockedDmsLetter.status === "expired" ||
					(lockedDmsLetter.validUntil &&
						isExpiredInClinicTimeZone(lockedDmsLetter.validUntil, clinicTz)))
			) {
				return {
					failure: {
						kind: "dms_letter_expired",
						letterNumber: lockedDmsLetter.letterNumber,
						validUntil: lockedDmsLetter.validUntil,
					},
				};
			}

			const curUsedKop = BigInt(lockedDmsLetter.usedAmountKopecks ?? 0n);
			const maxCovKop = BigInt(lockedDmsLetter.maxCoverageKopecks ?? 0n);
			const availableDmsKop = maxCovKop > curUsedKop ? maxCovKop - curUsedKop : 0n;

			if (
				!isUrgentCarePayment &&
				(lockedDmsLetter.status === "exhausted" ||
					(maxCovKop > 0n && availableDmsKop <= 0n))
			) {
				return {
					failure: {
						kind: "insufficient_dms_coverage",
						letterNumber: lockedDmsLetter.letterNumber,
						availableRub: formatKopecksToRub(0n),
						requiredRub: formatKopecksToRub(requiredDmsKopecks),
						availableKopecks: 0,
						requiredKopecks: requireSafeKopecksNumber(
							requiredDmsKopecks,
							"requiredDmsKopecks",
						),
					},
				};
			}

			if (
				!isUrgentCarePayment &&
				lockedDmsLetter.status !== "active" &&
				lockedDmsLetter.status !== "approved"
			) {
				return {
					failure: {
						kind: "dms_letter_not_found",
						guaranteeLetterId: guaranteeLetterId || lockedDmsLetter.id,
					},
				};
			}

			if (maxCovKop > 0n && curUsedKop + requiredDmsKopecks > maxCovKop) {
				if (isUrgentCarePayment) {
					// Soft Overdraft: Mandate 8e & 8v - do not abort transaction, record exhausted status
					dmsAmountToDeductKop = requiredDmsKopecks;
					const nextUsedKop = curUsedKop + dmsAmountToDeductKop;
					newDmsUsedKop = nextUsedKop;
					newDmsUsedRub = kopecksToRubles(
						requireSafeKopecksNumber(nextUsedKop, "dms.usedAmountKopecks"),
					);
					isDmsExhausted = true;
				} else {
					const isPureDmsWithoutPatientTender =
						requiredDmsKopecks >= ctx.totalKopecks;
					if (availableDmsKop <= 0n || isPureDmsWithoutPatientTender) {
						return {
							failure: {
								kind: "insufficient_dms_coverage",
								letterNumber: lockedDmsLetter.letterNumber,
								availableRub: formatKopecksToRub(availableDmsKop),
								requiredRub: formatKopecksToRub(requiredDmsKopecks),
								availableKopecks: requireSafeKopecksNumber(
									availableDmsKop,
									"dms.availableKopecks",
								),
								requiredKopecks: requireSafeKopecksNumber(
									requiredDmsKopecks,
									"requiredDmsKopecks",
								),
							},
						};
					}
					// Split tender (patient tender + DMS): credit exact available DMS remainder,
					// exhaust letter at maxCovKop (never exceeding limit), and report patientCoPayKopecks.
					dmsAmountToDeductKop = availableDmsKop;
					const patientCoPayKop = requiredDmsKopecks - availableDmsKop;
					const nextUsedKop = curUsedKop + dmsAmountToDeductKop;
					newDmsUsedKop = nextUsedKop;
					newDmsUsedRub = kopecksToRubles(
						requireSafeKopecksNumber(nextUsedKop, "dms.usedAmountKopecks"),
					);
					isDmsExhausted = true;
					ctx.patientCoPayKopecks = patientCoPayKop;
					ctx.requiredDmsKopecks = dmsAmountToDeductKop;
				}
			} else {
				dmsAmountToDeductKop = requiredDmsKopecks;
				const nextUsedKop = curUsedKop + dmsAmountToDeductKop;
				newDmsUsedKop = nextUsedKop;
				newDmsUsedRub = kopecksToRubles(
					requireSafeKopecksNumber(nextUsedKop, "dms.usedAmountKopecks"),
				);
				isDmsExhausted = maxCovKop > 0n && nextUsedKop >= maxCovKop;
			}
		}
	}

	ctx.lockedDmsLetter = lockedDmsLetter;
	ctx.dmsAmountToDeductKop = dmsAmountToDeductKop;
	ctx.newDmsUsedKopecks = newDmsUsedKop;
	ctx.newDmsUsedRub = newDmsUsedRub;
	ctx.isDmsExhausted = isDmsExhausted;

	return { success: true };
}

export async function releaseDmsCoverageUsageTx(
	tx: TenantTransaction,
	params: {
		readonly orgId: string;
		readonly letterId: string;
		readonly releaseKopecks: bigint;
		readonly now?: Date;
	},
): Promise<{
	readonly released: boolean;
	readonly letterId: string;
	readonly previousUsedKopecks: bigint;
	readonly newUsedKopecks: bigint;
	readonly remainingKopecks: bigint;
	readonly status: string;
} | null> {
	if (params.releaseKopecks <= 0n) {
		return null;
	}
	const [letter] = await tx
		.select()
		.from(dmsGuaranteeLetters)
		.where(
			and(
				eq(dmsGuaranteeLetters.id, params.letterId),
				eq(dmsGuaranteeLetters.organizationId, params.orgId),
			),
		)
		.orderBy(asc(dmsGuaranteeLetters.id))
		.for("update")
		.limit(1);

	if (!letter) {
		return null;
	}

	const prevUsedKop = BigInt(letter.usedAmountKopecks ?? 0n);
	const maxCovKop = BigInt(letter.maxCoverageKopecks ?? 0n);
	const nextUsedKop = prevUsedKop > params.releaseKopecks ? prevUsedKop - params.releaseKopecks : 0n;
	const remainingKop = maxCovKop > nextUsedKop ? maxCovKop - nextUsedKop : 0n;

	const clinicTz = resolveClinicTimeZone(await clinicTimeZone(params.orgId, tx));
	const isExpired = Boolean(
		letter.validUntil && isExpiredInClinicTimeZone(letter.validUntil, clinicTz, params.now),
	);
	let nextStatus = letter.status;
	if (letter.status === "exhausted" && (maxCovKop <= 0n || nextUsedKop < maxCovKop)) {
		nextStatus = isExpired ? "expired" : "active";
	}

	await tx
		.update(dmsGuaranteeLetters)
		.set({
			usedAmountKopecks: nextUsedKop,
			status: nextStatus,
			updatedAt: params.now ?? new Date(),
		})
		.where(
			and(
				eq(dmsGuaranteeLetters.id, letter.id),
				eq(dmsGuaranteeLetters.organizationId, params.orgId),
			),
		);

	return {
		released: prevUsedKop !== nextUsedKop,
		letterId: letter.id,
		previousUsedKopecks: prevUsedKop,
		newUsedKopecks: nextUsedKop,
		remainingKopecks: remainingKop,
		status: nextStatus,
	};
}

export async function finalizeDmsDeduction(
	tx: TenantTransaction,
	ctx: PaymentProcessingContext,
): Promise<void> {
	if (
		ctx.isWarrantyPayment ||
		ctx.dmsAmountToDeductKop <= 0n ||
		!ctx.lockedDmsLetter
	) {
		return;
	}

	const { orgId, lockedDmsLetter, newDmsUsedKopecks, isDmsExhausted } = ctx;

	await tx
		.update(dmsGuaranteeLetters)
		.set({
			usedAmountKopecks: newDmsUsedKopecks,
			updatedAt: new Date(),
			...(isDmsExhausted ? { status: "exhausted" } : {}),
		})
		.where(
			and(
				eq(dmsGuaranteeLetters.id, lockedDmsLetter.id),
				eq(dmsGuaranteeLetters.organizationId, orgId),
			),
		);
}
