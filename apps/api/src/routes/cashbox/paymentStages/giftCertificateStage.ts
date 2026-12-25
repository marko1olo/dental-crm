/**
 * apps/api/src/routes/cashbox/paymentStages/giftCertificateStage.ts
 *
 * Stage 5: Gift Certificate Validation, Balance Locking & Value Deduction.
 * Governed by Mandate 8e, 8bm, 8bo (Luhn-16, Integer Math & Float Defect Elimination).
 */

import { and, asc, eq, gte, or, sql } from "drizzle-orm";
import {
	isExpiredInClinicTimeZone,
	kopecksToNumericString,
	parseKopecks,
	resolveExpirationCalendarYmdInClinicTz,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { giftCertificates } from "../../../db/schema.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import type { PaymentProcessingContext, StageStepResult, TenantTransaction } from "./types.js";

export async function validateAndLockGiftCertificate(
	tx: TenantTransaction,
	ctx: PaymentProcessingContext,
): Promise<StageStepResult> {
	if (ctx.isWarrantyPayment || ctx.requiredCertificateKopecks <= 0n) {
		return { success: true };
	}

	const { orgId, requiredCertificateKopecks, certificateNumber } = ctx;
	if (!certificateNumber) {
		return { success: true };
	}

	const cleanCertNumber = certificateNumber.replace(/[\s-]/g, "");
	const [cert] = await tx
		.select()
		.from(giftCertificates)
		.where(
			and(
				eq(giftCertificates.organizationId, orgId),
				or(
					eq(giftCertificates.serialNumber, certificateNumber),
					sql`REPLACE(REPLACE(${giftCertificates.serialNumber}, '-', ''), ' ', '') = ${cleanCertNumber}`,
				),
			),
		)
		.orderBy(asc(giftCertificates.id))
		.for("update")
		.limit(1);

	if (!cert) {
		return {
			failure: {
				kind: "certificate_not_found",
				certificateNumber,
			},
		};
	}

	if (cert.status === "depleted") {
		return {
			failure: {
				kind: "certificate_depleted",
				certificateNumber,
			},
		};
	}

	if (cert.status === "cancelled") {
		return {
			failure: {
				kind: "certificate_cancelled",
				certificateNumber,
			},
		};
	}

	const now = new Date();
	if (cert.expiresAt) {
		const clinicTz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));
		if (isExpiredInClinicTimeZone(cert.expiresAt, clinicTz, now)) {
			return {
				failure: {
					kind: "certificate_expired",
					certificateNumber,
					expiresAt: resolveExpirationCalendarYmdInClinicTz(cert.expiresAt, clinicTz),
				},
			};
		}
	}

	// [FLOAT-DEFECT FIX]: Чтение точных копеек из currentBalanceKopecks
	const currentBalKop = BigInt(cert.currentBalanceKopecks ?? 0);

	if (currentBalKop < requiredCertificateKopecks) {
		return {
			failure: {
				kind: "insufficient_certificate",
				certificateNumber,
				availableRub: kopecksToNumericString(Number(currentBalKop)),
				requiredRub: kopecksToNumericString(Number(requiredCertificateKopecks)),
			},
		};
	}

	ctx.lockedCertificate = cert;
	ctx.certAmountToDeductKop = requiredCertificateKopecks;
	const newBalKop = currentBalKop - ctx.certAmountToDeductKop;
	ctx.newCertBalanceKopecks = newBalKop;
	ctx.newCertBalanceRub = kopecksToNumericString(Number(newBalKop));

	return { success: true };
}

export async function finalizeGiftCertificateDeduction(
	tx: TenantTransaction,
	ctx: PaymentProcessingContext,
): Promise<void> {
	if (
		ctx.isWarrantyPayment ||
		ctx.certAmountToDeductKop <= 0n ||
		!ctx.lockedCertificate
	) {
		return;
	}

	const { orgId, body, lockedCertificate, certAmountToDeductKop } = ctx;
	const [updatedCert] = await tx
		.update(giftCertificates)
		.set({
			currentBalanceKopecks: sql`${giftCertificates.currentBalanceKopecks} - ${certAmountToDeductKop}`,
			status: sql`CASE WHEN ${giftCertificates.currentBalanceKopecks} - ${certAmountToDeductKop} <= 0 THEN 'depleted' ELSE 'active' END`,
			notes: body.invoiceId
				? `${lockedCertificate.notes || ""}; Оплата счета ${body.invoiceId}`.trim().slice(0, 500)
				: lockedCertificate.notes,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(giftCertificates.id, lockedCertificate.id),
				eq(giftCertificates.organizationId, orgId),
				gte(giftCertificates.currentBalanceKopecks, certAmountToDeductKop),
			),
		)
		.returning({
			id: giftCertificates.id,
			currentBalanceKopecks: giftCertificates.currentBalanceKopecks,
		});

	if (!updatedCert) {
		throw new Error(
			`Недостаточно средств на сертификате «${lockedCertificate.serialNumber}» при атомарном списании.`,
		);
	}
	const updatedBalKop = BigInt(updatedCert.currentBalanceKopecks ?? 0n);
	ctx.newCertBalanceKopecks = updatedBalKop;
	ctx.newCertBalanceRub = kopecksToNumericString(
		Number(updatedBalKop >= 0n ? updatedBalKop : BigInt(parseKopecks("0.00"))),
	);
}
