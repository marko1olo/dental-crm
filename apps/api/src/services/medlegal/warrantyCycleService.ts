import {
	canSuspendExtendedWarrantyForMissedCheckup,
	type CheckupCycleCompleteBody,
	type CheckupCycleNoticeBody,
	type CreateWarrantyClaimBody,
} from "@dental/shared";
import {
	addCalendarMonthsInClinicTz,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import type { TenantDb } from "../../db/rls.js";
import {
	communicationOutbox,
	patientRecalls,
	payments,
	payrollClawbackAdjustments,
	users,
	warrantyCertificates,
	warrantyCheckupCycles,
	warrantyClaims,
} from "../../db/schema.js";
import { toSafeKopecksNumber } from "../../lib/moneyBigint.js";
import { enqueueMessage } from "../communications/dispatcher.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../reports/managerReports/timezone.js";
import { formatDateYmdInTimezone } from "./clinicalEvidenceScorer.js";
import { MedLegalDomainError } from "./signingEngine/types.js";

function addDays(base: Date, days: number): Date {
	return new Date(base.getTime() + days * 24 * 3600_000);
}

export async function ensureInitialWarrantyCheckupCycleInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		certificateId: string;
		patientId: string;
		patientRecallId?: string | null | undefined;
		nextRecallDate: Date;
		cycleNumber?: number | undefined;
		syncWindowIfScheduled?: boolean | undefined;
	},
) {
	const cycleNum = params.cycleNumber ?? 1;
	const windowStartDate = addDays(params.nextRecallDate, -14);
	const windowEndDate = addDays(params.nextRecallDate, 14);

	const [existing] = await tx
		.select()
		.from(warrantyCheckupCycles)
		.where(
			and(
				eq(warrantyCheckupCycles.organizationId, params.organizationId),
				eq(warrantyCheckupCycles.warrantyCertificateId, params.certificateId),
				eq(warrantyCheckupCycles.cycleNumber, cycleNum),
			),
		)
		.limit(1);

	if (existing) {
		const shouldSyncWindow =
			params.syncWindowIfScheduled === true &&
			existing.status === "scheduled" &&
			existing.completedAt === null;
		const shouldAttachRecall = Boolean(
			params.patientRecallId && !existing.patientRecallId,
		);
		let updatedExisting = existing;
		if (shouldSyncWindow || shouldAttachRecall) {
			const [saved] = await tx
				.update(warrantyCheckupCycles)
				.set({
					...(shouldAttachRecall
						? { patientRecallId: params.patientRecallId }
						: {}),
					...(shouldSyncWindow ? { windowStartDate, windowEndDate } : {}),
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(warrantyCheckupCycles.organizationId, params.organizationId),
						eq(warrantyCheckupCycles.id, existing.id),
					),
				)
				.returning();
			if (saved) updatedExisting = saved;
		}
		if (params.patientRecallId) {
			await tx
				.update(patientRecalls)
				.set({
					warrantyCertificateId: params.certificateId,
					warrantyCheckupCycleId: updatedExisting.id,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(patientRecalls.organizationId, params.organizationId),
						eq(patientRecalls.id, params.patientRecallId),
						or(
							isNull(patientRecalls.warrantyCertificateId),
							isNull(patientRecalls.warrantyCheckupCycleId),
						),
					),
				);
		}
		return updatedExisting;
	}

	const [created] = await tx
		.insert(warrantyCheckupCycles)
		.values({
			organizationId: params.organizationId,
			warrantyCertificateId: params.certificateId,
			patientId: params.patientId,
			patientRecallId: params.patientRecallId ?? null,
			cycleNumber: cycleNum,
			windowStartDate,
			windowEndDate,
			status: "scheduled",
			deliveredNoticesCount: 0,
		})
		.returning();

	if (!created) {
		throw new MedLegalDomainError(
			500,
			"WarrantyCycleCreateFailed",
			"Не удалось создать цикл гарантийного профосмотра.",
		);
	}

	if (params.patientRecallId) {
		await tx
			.update(patientRecalls)
			.set({
				warrantyCertificateId: params.certificateId,
				warrantyCheckupCycleId: created.id,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(patientRecalls.organizationId, params.organizationId),
					eq(patientRecalls.id, params.patientRecallId),
				),
			);
	}

	return created;
}

export async function listCertificateCyclesInTx(
	tx: TenantDb,
	organizationId: string,
	certificateId: string,
) {
	const [cert] = await tx
		.select()
		.from(warrantyCertificates)
		.where(
			and(
				eq(warrantyCertificates.organizationId, organizationId),
				eq(warrantyCertificates.id, certificateId),
			),
		)
		.limit(1);

	if (!cert) {
		throw new MedLegalDomainError(
			404,
			"WarrantyCertificateNotFound",
			"Гарантийный сертификат не найден.",
		);
	}

	const cycles = await tx
		.select()
		.from(warrantyCheckupCycles)
		.where(
			and(
				eq(warrantyCheckupCycles.organizationId, organizationId),
				eq(warrantyCheckupCycles.warrantyCertificateId, certificateId),
			),
		)
		.orderBy(desc(warrantyCheckupCycles.cycleNumber));

	return { certificate: cert, cycles };
}

export async function sendWarrantyCycleNoticeInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		cycleId: string;
		body: CheckupCycleNoticeBody;
	},
) {
	const [cycle] = await tx
		.select()
		.from(warrantyCheckupCycles)
		.where(
			and(
				eq(warrantyCheckupCycles.organizationId, params.organizationId),
				eq(warrantyCheckupCycles.id, params.cycleId),
			),
		)
		.orderBy(asc(warrantyCheckupCycles.id))
		.for("update")
		.limit(1);

	if (!cycle) {
		throw new MedLegalDomainError(
			404,
			"WarrantyCycleNotFound",
			"Цикл гарантийного профосмотра не найден.",
		);
	}

	const stageLabel =
		params.body.noticeStage === "notice_1_t14d"
			? "Напоминание (T-14 дней): приглашаем на плановый гарантийный профосмотр."
			: "Повторное напоминание (T-7 дней): пройдите плановый профосмотр для сохранения расширенной гарантии.";

	const enqueueRes = await enqueueMessage(
		{
			organizationId: params.organizationId,
			patientId: cycle.patientId,
			channel: params.body.channel,
			intent: "recall",
			scope: "service",
			body: stageLabel,
			dedupeKey: `warranty-cycle:${cycle.id}:${params.body.noticeStage}`,
		},
		tx,
	);

	if (!enqueueRes.ok) {
		throw new MedLegalDomainError(
			400,
			"WarrantyNoticeEnqueueFailed",
			enqueueRes.reason ?? "Не удалось поставить сервисное уведомление в очередь.",
		);
	}
	if (!enqueueRes.outboxId) {
		throw new MedLegalDomainError(
			400,
			"WarrantyNoticeEnqueueFailed",
			"Не удалось получить идентификатор сообщения при постановке уведомления в очередь.",
		);
	}

	const now = new Date();
	const patch =
		params.body.noticeStage === "notice_1_t14d"
			? {
					notice1OutboxId: enqueueRes.outboxId,
					notice1SentAt: now,
					status: cycle.notice2SentAt ? "notified_2" : "notified_1",
					updatedAt: now,
				}
			: {
					notice2OutboxId: enqueueRes.outboxId,
					notice2SentAt: now,
					status: "notified_2",
					updatedAt: now,
				};

	const [updated] = await tx
		.update(warrantyCheckupCycles)
		.set(patch)
		.where(
			and(
				eq(warrantyCheckupCycles.organizationId, params.organizationId),
				eq(warrantyCheckupCycles.id, cycle.id),
			),
		)
		.returning();

	return {
		cycle: updated ?? cycle,
		outboxId: enqueueRes.outboxId,
		duplicate: enqueueRes.duplicate,
	};
}

/**
 * Synchronizes delivery receipts from communication_outbox (scope="service", delivered)
 * and evaluates whether extended warranty may transition to extended_suspended_checkup_missed.
 * Strictly requires >= 2 confirmed delivered service notices.
 */
export async function evaluateWarrantyCheckupMissInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		cycleId: string;
		actorUserId?: string | null | undefined;
		notes?: string | null | undefined;
		now?: Date | undefined;
	},
) {
	const now = params.now ?? new Date();
	const [cycle] = await tx
		.select()
		.from(warrantyCheckupCycles)
		.where(
			and(
				eq(warrantyCheckupCycles.organizationId, params.organizationId),
				eq(warrantyCheckupCycles.id, params.cycleId),
			),
		)
		.orderBy(asc(warrantyCheckupCycles.id))
		.for("update")
		.limit(1);

	if (!cycle) {
		throw new MedLegalDomainError(
			404,
			"WarrantyCycleNotFound",
			"Цикл гарантийного профосмотра не найден.",
		);
	}

	const outboxIds = [cycle.notice1OutboxId, cycle.notice2OutboxId].filter(
		(id): id is string => Boolean(id),
	);

	let notice1DeliveredAt = cycle.notice1DeliveredAt;
	let notice2DeliveredAt = cycle.notice2DeliveredAt;

	if (outboxIds.length > 0) {
		const outboxRows = await tx
			.select({
				id: communicationOutbox.id,
				scope: communicationOutbox.scope,
				status: communicationOutbox.status,
				deliveredAt: communicationOutbox.deliveredAt,
			})
			.from(communicationOutbox)
			.where(
				and(
					eq(communicationOutbox.organizationId, params.organizationId),
					inArray(communicationOutbox.id, outboxIds),
				),
			);

		for (const row of outboxRows) {
			const isDeliveredService =
				row.scope === "service" &&
				(row.status === "delivered" || row.deliveredAt !== null);
			if (!isDeliveredService) continue;
			const ts = row.deliveredAt ?? now;
			if (row.id === cycle.notice1OutboxId && !notice1DeliveredAt) {
				notice1DeliveredAt = ts;
			}
			if (row.id === cycle.notice2OutboxId && !notice2DeliveredAt) {
				notice2DeliveredAt = ts;
			}
		}
	}

	const deliveredNoticesCount =
		(notice1DeliveredAt ? 1 : 0) + (notice2DeliveredAt ? 1 : 0);

	const evaluation = canSuspendExtendedWarrantyForMissedCheckup({
		deliveredServiceNoticesCount: deliveredNoticesCount,
		completedAt: cycle.completedAt,
		windowEndDate: cycle.windowEndDate,
		now,
	});

	if (!evaluation.eligibleToSuspend) {
		const [keptCycle] = await tx
			.update(warrantyCheckupCycles)
			.set({
				notice1DeliveredAt,
				notice2DeliveredAt,
				deliveredNoticesCount,
				missedEvaluatedAt: now,
				notes: params.notes ?? cycle.notes,
				updatedAt: now,
			})
			.where(
				and(
					eq(warrantyCheckupCycles.organizationId, params.organizationId),
					eq(warrantyCheckupCycles.id, cycle.id),
				),
			)
			.returning();

		return {
			suspended: false,
			reason: evaluation.reason,
			deliveredNoticesCount,
			cycle: keptCycle ?? cycle,
		};
	}

	const [updatedCycle] = await tx
		.update(warrantyCheckupCycles)
		.set({
			notice1DeliveredAt,
			notice2DeliveredAt,
			deliveredNoticesCount,
			status: "missed_confirmed",
			missedEvaluatedAt: now,
			notes: params.notes ?? cycle.notes,
			updatedAt: now,
		})
		.where(
			and(
				eq(warrantyCheckupCycles.organizationId, params.organizationId),
				eq(warrantyCheckupCycles.id, cycle.id),
			),
		)
		.returning();

	// Dual-contour rule: ONLY suspend extendedStatus, NEVER set status='voided'!
	const [updatedCert] = await tx
		.update(warrantyCertificates)
		.set({
			extendedStatus: "extended_suspended_checkup_missed",
			updatedAt: now,
		})
		.where(
			and(
				eq(warrantyCertificates.organizationId, params.organizationId),
				eq(warrantyCertificates.id, cycle.warrantyCertificateId),
			),
		)
		.returning();

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "warranty_certificate",
			entityId: cycle.warrantyCertificateId,
			action: "warranty.extended_suspended_checkup_missed",
			reason: `cycle:${cycle.cycleNumber};deliveredNotices:${deliveredNoticesCount}`,
			actorUserId: params.actorUserId ?? null,
		},
		tx,
	);

	return {
		suspended: true,
		reason: evaluation.reason,
		deliveredNoticesCount,
		cycle: updatedCycle ?? cycle,
		certificate: updatedCert ?? null,
	};
}

export async function completeWarrantyCheckupCycleInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		cycleId: string;
		body: CheckupCycleCompleteBody;
		now?: Date | undefined;
	},
) {
	const now = params.now ?? new Date();
	const [cycle] = await tx
		.select()
		.from(warrantyCheckupCycles)
		.where(
			and(
				eq(warrantyCheckupCycles.organizationId, params.organizationId),
				eq(warrantyCheckupCycles.id, params.cycleId),
			),
		)
		.orderBy(asc(warrantyCheckupCycles.id))
		.for("update")
		.limit(1);

	if (!cycle) {
		throw new MedLegalDomainError(
			404,
			"WarrantyCycleNotFound",
			"Цикл гарантийного профосмотра не найден.",
		);
	}

	const [completed] = await tx
		.update(warrantyCheckupCycles)
		.set({
			status: "completed_on_time",
			completedVisitId: params.body.completedVisitId ?? null,
			completedAt: now,
			notes: params.body.notes ?? cycle.notes,
			updatedAt: now,
		})
		.where(
			and(
				eq(warrantyCheckupCycles.organizationId, params.organizationId),
				eq(warrantyCheckupCycles.id, cycle.id),
			),
		)
		.returning();

	if (cycle.patientRecallId) {
		await tx
			.update(patientRecalls)
			.set({
				status: "completed",
				completedAt: now,
				updatedAt: now,
			})
			.where(
				and(
					eq(patientRecalls.organizationId, params.organizationId),
					eq(patientRecalls.id, cycle.patientRecallId),
				),
			);
	}

	const [cert] = await tx
		.select()
		.from(warrantyCertificates)
		.where(
			and(
				eq(warrantyCertificates.organizationId, params.organizationId),
				eq(warrantyCertificates.id, cycle.warrantyCertificateId),
			),
		)
		.limit(1);

	let nextCycle: Awaited<
		ReturnType<typeof ensureInitialWarrantyCheckupCycleInTx>
	> | null = null;
	if (cert) {
		if (cert.extendedStatus === "extended_suspended_checkup_missed") {
			await tx
				.update(warrantyCertificates)
				.set({ extendedStatus: "extended_active", updatedAt: now })
				.where(
					and(
						eq(warrantyCertificates.organizationId, params.organizationId),
						eq(warrantyCertificates.id, cert.id),
					),
				);
		}
		const intervalMonths = Math.max(1, cert.checkupIntervalMonths || 6);
		const tz = resolveClinicTimeZone(
			await clinicTimeZone(params.organizationId, tx),
		);
		const nextDue = addCalendarMonthsInClinicTz(now, intervalMonths, tz);
		if (nextDue.getTime() < cert.expiresAt.getTime()) {
			nextCycle = await ensureInitialWarrantyCheckupCycleInTx(tx, {
				organizationId: params.organizationId,
				certificateId: cert.id,
				patientId: cert.patientId,
				nextRecallDate: nextDue,
				cycleNumber: cycle.cycleNumber + 1,
			});
		}
	}

	return {
		cycle: completed ?? cycle,
		nextCycle,
	};
}

export async function createWarrantyClaimInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId?: string | null | undefined;
		body: CreateWarrantyClaimBody;
	},
) {
	if (params.body.certificateId) {
		const [cert] = await tx
			.select({ id: warrantyCertificates.id })
			.from(warrantyCertificates)
			.where(
				and(
					eq(warrantyCertificates.organizationId, params.organizationId),
					eq(warrantyCertificates.id, params.body.certificateId),
				),
			)
			.limit(1);
		if (!cert) {
			throw new MedLegalDomainError(
				404,
				"WarrantyCertificateNotFound",
				"Гарантийный сертификат не найден.",
			);
		}
	}

	let payrollClawbackAdjustmentId: string | null = null;
	let actualClawbackKopecks = 0;
	let clawbackNote: string | null = null;

	if (
		params.body.applyClawback &&
		params.body.clawbackCandidateKopecks > 0 &&
		params.body.originalDoctorId
	) {
		const [origDoc] = await tx
			.select({ id: users.id, isActive: users.isActive })
			.from(users)
			.where(
				and(
					eq(users.organizationId, params.organizationId),
					eq(users.id, params.body.originalDoctorId),
				),
			)
			.limit(1);

		if (origDoc && !origDoc.isActive) {
			clawbackNote =
				"Удержание из ЗП заблокировано (ст. 137 ТК РФ): врач-исполнитель уволен.";
		} else if (
			origDoc &&
			params.body.reworkDoctorId !== params.body.originalDoctorId
		) {
			const [origPayment] = await tx
				.select({
					id: payments.id,
					invoiceId: payments.invoiceId,
					amountKopecks: payments.amountKopecks,
				})
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, params.organizationId),
						eq(payments.patientId, params.body.patientId),
						eq(payments.status, "paid"),
					),
				)
				.orderBy(desc(payments.createdAt))
				.limit(1);

			if (origPayment) {
				// Art. 138 TK RF 20% cap guard relative to payment basis
				const capKopecks = toSafeKopecksNumber(origPayment.amountKopecks / 5n);
				actualClawbackKopecks = Math.min(
					params.body.clawbackCandidateKopecks,
					Math.max(0, capKopecks),
				);
				if (actualClawbackKopecks > 0) {
					const tz =
						(await clinicTimeZone(params.organizationId, tx)) ??
						DEFAULT_CLINIC_TIME_ZONE;
					const currentMonth = formatDateYmdInTimezone(new Date(), tz).slice(
						0,
						7,
					);
					const [adj] = await tx
						.insert(payrollClawbackAdjustments)
						.values({
							organizationId: params.organizationId,
							doctorId: params.body.originalDoctorId,
							originalPaymentId: origPayment.id,
							invoiceId: origPayment.invoiceId ?? null,
							sourcePeriodMonth: currentMonth,
							targetPeriodMonth: currentMonth,
							refundAmountKopecks: 0n,
							clawbackAmountKopecks: BigInt(actualClawbackKopecks),
							status: "pending",
							reason: `Гарантийная переделка: ${params.body.defectDescription.slice(0, 200)}`,
						})
						.returning({ id: payrollClawbackAdjustments.id });
					payrollClawbackAdjustmentId = adj?.id ?? null;
				}
			}
		}
	}

	const [claim] = await tx
		.insert(warrantyClaims)
		.values({
			organizationId: params.organizationId,
			warrantyCertificateId: params.body.certificateId ?? null,
			patientId: params.body.patientId,
			visitId: params.body.visitId ?? null,
			toothNumberFdi: params.body.toothNumberFdi ?? null,
			defectDescription: params.body.defectDescription,
			responsibility: params.body.responsibility,
			status: params.body.reworkDoctorId ? "rework_assigned" : "opened",
			originalDoctorId: params.body.originalDoctorId ?? null,
			reworkDoctorId: params.body.reworkDoctorId ?? null,
			labOrderId: params.body.labOrderId ?? null,
			payrollClawbackAdjustmentId,
			materialLossKopecks: BigInt(params.body.materialLossKopecks),
			labRemakeCostKopecks: BigInt(params.body.labRemakeCostKopecks),
			clawbackAmountKopecks: BigInt(actualClawbackKopecks),
			resolutionNotes: clawbackNote ?? params.body.reason ?? null,
			openedByUserId: params.actorUserId ?? null,
		})
		.returning();

	if (!claim) {
		throw new MedLegalDomainError(
			500,
			"WarrantyClaimCreateFailed",
			"Не удалось зарегистрировать гарантийный случай.",
		);
	}

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "warranty_claim",
			entityId: claim.id,
			action: "warranty.claim_opened",
			reason: `${params.body.responsibility}:${actualClawbackKopecks}`,
			actorUserId: params.actorUserId ?? null,
		},
		tx,
	);

	return { claim, clawbackNote };
}
