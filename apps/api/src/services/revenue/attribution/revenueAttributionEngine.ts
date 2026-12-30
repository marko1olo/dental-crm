import type { RevenueAttributionQuery } from "@dental/shared";
import { getClinicDayBoundsUtc, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { and, asc, desc, eq, gte, lt, lte, ne, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	autopilotSequences,
	callAiAnalyses,
	offlineConversionExports,
	patientInvoices,
	patients,
	payments,
	revenueAttributionEvents,
	treatmentPlans,
	visits,
	waitlistSlotOfferClaims,
	waitlistSlotOffers,
	type RevenueAttributionKind,
} from "../../../db/schema.js";
import { toSafeKopecksNumber } from "../../../lib/moneyBigint.js";
import { isValidUuid } from "../../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../../reports/managerReports/timezone.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface AttributePaymentInput {
	readonly paymentId: string;
	readonly patientId: string;
	readonly clinicId?: string | null | undefined;
	readonly visitId?: string | null | undefined;
	readonly invoiceId?: string | null | undefined;
	readonly documentId?: string | null | undefined;
	readonly amountKopecks: number;
	readonly paidAt?: Date | undefined;
}

interface ResolvedAttributionCandidate {
	readonly sourceChannel: string;
	readonly attributionKind: RevenueAttributionKind;
	readonly appointmentId: string | null;
	readonly treatmentPlanId: string | null;
	readonly sequenceId: string | null;
	readonly waitlistOfferId: string | null;
	readonly callAiAnalysisId: string | null;
	readonly utmSource: string | null;
	readonly utmMedium: string | null;
	readonly utmCampaign: string | null;
	readonly yclid: string | null;
	readonly vkClickId: string | null;
}

function readOptionalMetaString(meta: unknown, keys: readonly string[]): string | null {
	if (!meta || typeof meta !== "object" || Array.isArray(meta)) return null;
	for (const k of keys) {
		const v = Reflect.get(meta, k);
		if (typeof v === "string" && v.trim().length > 0) return v.trim();
	}
	return null;
}

/**
 * Attributes a completed payment to its primary revenue channel with strict Zero Double-Counting:
 * UNIQUE (organization_id, payment_id) WHERE payment_id IS NOT NULL + onConflictDoNothing.
 * Also queues strictly 0-PHI offline conversion exports for Yandex Metrika / VK Ads.
 */
export async function attributePaymentInTx(
	tx: TenantDb,
	organizationId: string,
	input: AttributePaymentInput,
): Promise<{ attributed: boolean; duplicate: boolean; eventId: string | null; sourceChannel: string | null }> {
	if (input.amountKopecks <= 0) {
		return { attributed: false, duplicate: false, eventId: null, sourceChannel: null };
	}

	const [existing] = await tx
		.select({
			id: revenueAttributionEvents.id,
			sourceChannel: revenueAttributionEvents.sourceChannel,
		})
		.from(revenueAttributionEvents)
		.where(
			and(
				eq(revenueAttributionEvents.organizationId, organizationId),
				eq(revenueAttributionEvents.paymentId, input.paymentId),
			),
		)
		.limit(1);

	if (existing) {
		return {
			attributed: false,
			duplicate: true,
			eventId: existing.id,
			sourceChannel: existing.sourceChannel,
		};
	}

	const paidAt = input.paidAt ?? new Date();
	const window14d = new Date(paidAt.getTime() - 14 * DAY_MS);
	const window30d = new Date(paidAt.getTime() - 30 * DAY_MS);

	// Resolve linked appointmentId & treatmentPlanId if available.
	// Prioritize explicit invoiceId over legacy documentId so invoice_id-only payments
	// resolve their plan/visit and invoice UUIDs never hit treatment_plans FK (23503).
	let appointmentId: string | null = null;
	let treatmentPlanId: string | null = null;

	if (input.visitId) {
		const [visitRow] = await tx
			.select({ appointmentId: visits.appointmentId })
			.from(visits)
			.where(and(eq(visits.id, input.visitId), eq(visits.organizationId, organizationId)))
			.limit(1);
		appointmentId = visitRow?.appointmentId ?? null;
	}

	const invoiceLookupId = input.invoiceId ?? input.documentId ?? null;
	let invRowFound = false;
	if (invoiceLookupId && isValidUuid(invoiceLookupId)) {
		const [invRow] = await tx
			.select({
				treatmentPlanId: patientInvoices.treatmentPlanId,
				visitId: patientInvoices.visitId,
			})
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.id, invoiceLookupId),
					eq(patientInvoices.organizationId, organizationId),
				),
			)
			.limit(1);
		if (invRow) {
			invRowFound = true;
			if (invRow.treatmentPlanId) {
				treatmentPlanId = invRow.treatmentPlanId;
			}
			if (!appointmentId && invRow.visitId) {
				const [vRow] = await tx
					.select({ appointmentId: visits.appointmentId })
					.from(visits)
					.where(and(eq(visits.id, invRow.visitId), eq(visits.organizationId, organizationId)))
					.limit(1);
				appointmentId = vRow?.appointmentId ?? null;
			}
		}
	}

	const candidatePlanId =
		!treatmentPlanId &&
		input.documentId &&
		isValidUuid(input.documentId) &&
		(!invRowFound || input.documentId !== invoiceLookupId)
			? input.documentId
			: null;
	if (candidatePlanId) {
		const [planRow] = await tx
			.select({ id: treatmentPlans.id })
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.id, candidatePlanId),
					eq(treatmentPlans.organizationId, organizationId),
				),
			)
			.limit(1);
		treatmentPlanId = planRow?.id ?? null;
	}

	const [patientRow] = await tx
		.select({
			id: patients.id,
			administrativeProfile: patients.administrativeProfile,
		})
		.from(patients)
		.where(and(eq(patients.id, input.patientId), eq(patients.organizationId, organizationId)))
		.limit(1);

	const utmSource = readOptionalMetaString(patientRow?.administrativeProfile, ["utmSource", "utm_source"]);
	const utmMedium = readOptionalMetaString(patientRow?.administrativeProfile, ["utmMedium", "utm_medium"]);
	const utmCampaign = readOptionalMetaString(patientRow?.administrativeProfile, ["utmCampaign", "utm_campaign"]);
	const yclid = readOptionalMetaString(patientRow?.administrativeProfile, ["yclid"]);
	const vkClickId = readOptionalMetaString(patientRow?.administrativeProfile, ["vkClickId", "vk_click_id"]);
	const referralSource = readOptionalMetaString(patientRow?.administrativeProfile, ["referralSource", "referral_source"]);

	let candidate: ResolvedAttributionCandidate | null = null;

	// Priority 1: Direct Gap Filler slot offer claimed for this appointment or patient within 14d
	const [gapOffer] = await tx
		.select({
			id: waitlistSlotOffers.id,
			bookedAppointmentId: waitlistSlotOffers.bookedAppointmentId,
		})
		.from(waitlistSlotOffers)
		.leftJoin(
			waitlistSlotOfferClaims,
			and(
				eq(waitlistSlotOfferClaims.offerId, waitlistSlotOffers.id),
				eq(waitlistSlotOfferClaims.organizationId, organizationId),
			),
		)
		.where(
			and(
				eq(waitlistSlotOffers.organizationId, organizationId),
				eq(waitlistSlotOffers.status, "claimed"),
				or(
					appointmentId
						? eq(waitlistSlotOffers.bookedAppointmentId, appointmentId)
						: sql`false`,
					and(
						eq(waitlistSlotOfferClaims.patientId, input.patientId),
						eq(waitlistSlotOfferClaims.status, "won"),
						gte(waitlistSlotOffers.updatedAt, window14d),
					),
				),
			),
		)
		.orderBy(desc(waitlistSlotOffers.updatedAt))
		.limit(1);

	if (gapOffer) {
		candidate = {
			sourceChannel: "gap_filler",
			attributionKind: "gap_filler",
			appointmentId: appointmentId ?? gapOffer.bookedAppointmentId ?? null,
			treatmentPlanId,
			sequenceId: null,
			waitlistOfferId: gapOffer.id,
			callAiAnalysisId: null,
			utmSource,
			utmMedium,
			utmCampaign,
			yclid,
			vkClickId,
		};
	}

	// Priority 2: Call AI rescue (booked/sent within 14d)
	if (!candidate) {
		const [callRescue] = await tx
			.select({
				id: callAiAnalyses.id,
				rescuedAppointmentId: callAiAnalyses.rescuedAppointmentId,
			})
			.from(callAiAnalyses)
			.where(
				and(
					eq(callAiAnalyses.organizationId, organizationId),
					eq(callAiAnalyses.patientId, input.patientId),
					or(
						appointmentId ? eq(callAiAnalyses.rescuedAppointmentId, appointmentId) : sql`false`,
						and(
							or(
								eq(callAiAnalyses.rescueStatus, "sent"),
								eq(callAiAnalyses.rescueStatus, "booked"),
							),
							gte(callAiAnalyses.updatedAt, window14d),
						),
					),
				),
			)
			.orderBy(desc(callAiAnalyses.updatedAt))
			.limit(1);

		if (callRescue) {
			candidate = {
				sourceChannel: "call_ai_rescue",
				attributionKind: "call_ai_rescue",
				appointmentId: appointmentId ?? callRescue.rescuedAppointmentId ?? null,
				treatmentPlanId,
				sequenceId: null,
				waitlistOfferId: null,
				callAiAnalysisId: callRescue.id,
				utmSource,
				utmMedium,
				utmCampaign,
				yclid,
				vkClickId,
			};
		}
	}

	// Priority 3: Autopilot sequence (plan hunter / ZTL / implant / growth / missed call) within 30d
	if (!candidate) {
		const [seq] = await tx
			.select({
				id: autopilotSequences.id,
				sequenceKind: autopilotSequences.sequenceKind,
			})
			.from(autopilotSequences)
			.where(
				and(
					eq(autopilotSequences.organizationId, organizationId),
					eq(autopilotSequences.patientId, input.patientId),
					gte(autopilotSequences.updatedAt, window30d),
					ne(autopilotSequences.status, "stopped_manual"),
				),
			)
			.orderBy(desc(autopilotSequences.updatedAt))
			.limit(1);

		if (seq) {
			const isGrowth =
				seq.sequenceKind === "warranty_recall" ||
				seq.sequenceKind === "tax_deduction_13" ||
				seq.sequenceKind === "birthday_congrats" ||
				seq.sequenceKind === "birthday_gift_burn";
			candidate = {
				sourceChannel: isGrowth ? "growth_recall" : "plan_hunter",
				attributionKind: "autopilot_sequence",
				appointmentId,
				treatmentPlanId,
				sequenceId: seq.id,
				waitlistOfferId: null,
				callAiAnalysisId: null,
				utmSource,
				utmMedium,
				utmCampaign,
				yclid,
				vkClickId,
			};
		}
	}

	// Priority 4: Marketing UTM / Referral / Organic
	if (!candidate) {
		if (yclid || vkClickId || utmSource) {
			candidate = {
				sourceChannel: "ads_utm",
				attributionKind: "marketing_utm",
				appointmentId,
				treatmentPlanId,
				sequenceId: null,
				waitlistOfferId: null,
				callAiAnalysisId: null,
				utmSource,
				utmMedium,
				utmCampaign,
				yclid,
				vkClickId,
			};
		} else if (referralSource) {
			candidate = {
				sourceChannel: "referral",
				attributionKind: "referral",
				appointmentId,
				treatmentPlanId,
				sequenceId: null,
				waitlistOfferId: null,
				callAiAnalysisId: null,
				utmSource: null,
				utmMedium: null,
				utmCampaign: null,
				yclid: null,
				vkClickId: null,
			};
		}
	}

	if (!candidate) {
		return { attributed: false, duplicate: false, eventId: null, sourceChannel: null };
	}

	const [inserted] = await tx
		.insert(revenueAttributionEvents)
		.values({
			organizationId,
			clinicId: input.clinicId ?? null,
			patientId: input.patientId,
			paymentId: input.paymentId,
			appointmentId: candidate.appointmentId,
			treatmentPlanId: candidate.treatmentPlanId,
			sourceChannel: candidate.sourceChannel,
			attributionKind: candidate.attributionKind,
			sequenceId: candidate.sequenceId,
			waitlistOfferId: candidate.waitlistOfferId,
			callAiAnalysisId: candidate.callAiAnalysisId,
			utmSource: candidate.utmSource,
			utmMedium: candidate.utmMedium,
			utmCampaign: candidate.utmCampaign,
			yclid: candidate.yclid,
			vkClickId: candidate.vkClickId,
			grossAmountKopecks: BigInt(Math.max(0, Math.trunc(input.amountKopecks))),
			refundedKopecks: 0n,
			attributedAt: paidAt,
		})
		.onConflictDoNothing()
		.returning({
			id: revenueAttributionEvents.id,
			sourceChannel: revenueAttributionEvents.sourceChannel,
		});

	if (!inserted) {
		return {
			attributed: false,
			duplicate: true,
			eventId: null,
			sourceChannel: candidate.sourceChannel,
		};
	}

	// Queue strictly 0-PHI offline conversion export for Metrika / VK if click ID present
	if (candidate.yclid) {
		await tx
			.insert(offlineConversionExports)
			.values({
				organizationId,
				paymentId: input.paymentId,
				platform: "yandex_metrika",
				externalClientId: candidate.yclid,
				conversionTarget: "paid_visit",
				amountKopecks: BigInt(Math.max(0, Math.trunc(input.amountKopecks))),
				currency: "RUB",
				eventTimestamp: paidAt,
				exportStatus: "queued",
			})
			.onConflictDoNothing();
	}

	if (candidate.vkClickId) {
		await tx
			.insert(offlineConversionExports)
			.values({
				organizationId,
				paymentId: input.paymentId,
				platform: "vk_ads",
				externalClientId: candidate.vkClickId,
				conversionTarget: "paid_visit",
				amountKopecks: BigInt(Math.max(0, Math.trunc(input.amountKopecks))),
				currency: "RUB",
				eventTimestamp: paidAt,
				exportStatus: "queued",
			})
			.onConflictDoNothing();
	}

	return {
		attributed: true,
		duplicate: false,
		eventId: inserted.id,
		sourceChannel: inserted.sourceChannel,
	};
}

/**
 * Updates attribution `refunded_kopecks` cleanly when a payment refund occurs (Zero Double-Counting + Refund Zeroing).
 */
export async function syncRefundToAttributionInTx(
	tx: TenantDb,
	organizationId: string,
	params: {
		originalPaymentId: string;
		refundAmountKopecks: number;
	},
): Promise<{ updated: boolean; newRefundedKopecks: number }> {
	const safeRefundKop = Math.max(0, Math.trunc(params.refundAmountKopecks));
	if (safeRefundKop <= 0) {
		return { updated: false, newRefundedKopecks: 0 };
	}

	const [row] = await tx
		.select({
			id: revenueAttributionEvents.id,
			grossAmountKopecks: revenueAttributionEvents.grossAmountKopecks,
			refundedKopecks: revenueAttributionEvents.refundedKopecks,
		})
		.from(revenueAttributionEvents)
		.where(
			and(
				eq(revenueAttributionEvents.organizationId, organizationId),
				eq(revenueAttributionEvents.paymentId, params.originalPaymentId),
			),
		)
		.orderBy(asc(revenueAttributionEvents.id))
		.for("update")
		.limit(1);

	if (!row) {
		return { updated: false, newRefundedKopecks: 0 };
	}

	const nextRefundedSum = row.refundedKopecks + BigInt(safeRefundKop);
	const nextRefundedBig =
		row.grossAmountKopecks < nextRefundedSum
			? row.grossAmountKopecks
			: nextRefundedSum;

	await tx
		.update(revenueAttributionEvents)
		.set({
			refundedKopecks: nextRefundedBig,
			updatedAt: new Date(),
		})
		.where(eq(revenueAttributionEvents.id, row.id));

	// Adjust any queued offline conversion export to net amount (or skip if 0)
	const netExportKopBig =
		row.grossAmountKopecks > nextRefundedBig
			? row.grossAmountKopecks - nextRefundedBig
			: 0n;
	await tx
		.update(offlineConversionExports)
		.set({
			amountKopecks: netExportKopBig,
			...(netExportKopBig === 0n ? { exportStatus: "skipped_no_client_id" as const } : {}),
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(offlineConversionExports.organizationId, organizationId),
				eq(offlineConversionExports.paymentId, params.originalPaymentId),
				eq(offlineConversionExports.exportStatus, "queued"),
			),
		);

	return { updated: true, newRefundedKopecks: toSafeKopecksNumber(nextRefundedBig) };
}

export async function queryRevenueAttributionReport(
	tx: TenantDb,
	organizationId: string,
	query: RevenueAttributionQuery,
) {
	const conditions = [eq(revenueAttributionEvents.organizationId, organizationId)];
	if (query.from || query.to) {
		const tz = resolveClinicTimeZone(
			(await clinicTimeZone(organizationId, tx)) ?? DEFAULT_CLINIC_TIME_ZONE,
		);
		if (query.from) {
			const trimmed = query.from.trim();
			const startUtc = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
				? getClinicDayBoundsUtc(trimmed, tz).startUtc
				: new Date(trimmed);
			if (!Number.isNaN(startUtc.getTime())) {
				conditions.push(gte(revenueAttributionEvents.attributedAt, startUtc));
			}
		}
		if (query.to) {
			const trimmed = query.to.trim();
			if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
				const endUtc = getClinicDayBoundsUtc(trimmed, tz).endUtc;
				conditions.push(lt(revenueAttributionEvents.attributedAt, endUtc));
			} else {
				const toDate = new Date(trimmed);
				if (!Number.isNaN(toDate.getTime())) {
					conditions.push(lte(revenueAttributionEvents.attributedAt, toDate));
				}
			}
		}
	}
	if (query.sourceChannel) {
		conditions.push(eq(revenueAttributionEvents.sourceChannel, query.sourceChannel));
	}

	const rows = await tx
		.select({
			id: revenueAttributionEvents.id,
			paymentId: revenueAttributionEvents.paymentId,
			patientId: revenueAttributionEvents.patientId,
			sourceChannel: revenueAttributionEvents.sourceChannel,
			attributionKind: revenueAttributionEvents.attributionKind,
			grossAmountKopecks: revenueAttributionEvents.grossAmountKopecks,
			refundedKopecks: revenueAttributionEvents.refundedKopecks,
			attributedAt: revenueAttributionEvents.attributedAt,
		})
		.from(revenueAttributionEvents)
		.where(and(...conditions))
		.orderBy(desc(revenueAttributionEvents.attributedAt))
		.limit(query.limit);

	let totalGrossKop = 0n;
	let totalRefundedKop = 0n;
	const byChannel = new Map<string, { grossKopecks: bigint; refundedKopecks: bigint; count: number }>();

	for (const r of rows) {
		const g = r.grossAmountKopecks > 0n ? r.grossAmountKopecks : 0n;
		const ref = r.refundedKopecks > 0n ? r.refundedKopecks : 0n;
		totalGrossKop += g;
		totalRefundedKop += ref;
		const prev = byChannel.get(r.sourceChannel) ?? {
			grossKopecks: 0n,
			refundedKopecks: 0n,
			count: 0,
		};
		prev.grossKopecks += g;
		prev.refundedKopecks += ref;
		prev.count += 1;
		byChannel.set(r.sourceChannel, prev);
	}

	return {
		summary: {
			totalGrossKopecks: toSafeKopecksNumber(totalGrossKop),
			totalRefundedKopecks: toSafeKopecksNumber(totalRefundedKop),
			netAttributedKopecks: toSafeKopecksNumber(
				totalGrossKop > totalRefundedKop ? totalGrossKop - totalRefundedKop : 0n,
			),
			channels: Array.from(byChannel.entries()).map(([channel, stats]) => ({
				channel,
				count: stats.count,
				grossKopecks: toSafeKopecksNumber(stats.grossKopecks),
				refundedKopecks: toSafeKopecksNumber(stats.refundedKopecks),
				netKopecks: toSafeKopecksNumber(
					stats.grossKopecks > stats.refundedKopecks
						? stats.grossKopecks - stats.refundedKopecks
						: 0n,
				),
			})),
		},
		items: rows.map((r) => ({
			...r,
			grossAmountKopecks: toSafeKopecksNumber(r.grossAmountKopecks),
			refundedKopecks: toSafeKopecksNumber(r.refundedKopecks),
			netKopecks: toSafeKopecksNumber(
				r.grossAmountKopecks > r.refundedKopecks
					? r.grossAmountKopecks - r.refundedKopecks
					: 0n,
			),
			attributedAt: r.attributedAt.toISOString(),
		})),
	};
}

export async function runAttributePaymentTask(
	tx: TenantDb,
	organizationId: string,
	paymentId: string,
) {
	const [p] = await tx
		.select({
			id: payments.id,
			patientId: payments.patientId,
			clinicId: payments.clinicId,
			visitId: payments.visitId,
			invoiceId: payments.invoiceId,
			documentId: payments.documentId,
			amountKopecks: payments.amountKopecks,
			paidAt: payments.paidAt,
			status: payments.status,
		})
		.from(payments)
		.where(and(eq(payments.id, paymentId), eq(payments.organizationId, organizationId)))
		.limit(1);

	if (!p || p.status !== "paid" || p.amountKopecks <= 0n) {
		return { skipped: "payment_not_attributable" };
	}

	return attributePaymentInTx(tx, organizationId, {
		paymentId: p.id,
		patientId: p.patientId,
		clinicId: p.clinicId,
		visitId: p.visitId,
		invoiceId: p.invoiceId,
		documentId: p.documentId,
		amountKopecks: toSafeKopecksNumber(p.amountKopecks),
		paidAt: p.paidAt,
	});
}
