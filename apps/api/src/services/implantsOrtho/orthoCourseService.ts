import {
	calculateOrthoZozppTerminationKopecks,
	type CompleteOrthoMilestoneBody,
	type CreateOrthoCourseBody,
	kopecksToRubles,
	type OrthoZozppCalculationResult,
	type TerminateOrthoZozppExecuteBody,
	type TerminateOrthoZozppPreviewBody,
	toExactKopecks,
} from "@dental/shared";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import type { TenantDb } from "../../db/rls.js";
import {
	fiscalReceiptQueue,
	labOrderRevisions,
	labOrders,
	type OrthoCourseMilestone,
	orthoCourseMilestones,
	type OrthoTreatmentCourse,
	orthoTreatmentCourses,
	type OrthoZozppTerminationActSnapshot,
	patients,
	payments,
	payrollClawbackAdjustments,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import { executeCashRefundTransaction } from "../../routes/cashbox/refundModules/refundExecutionEngine.js";
import { resolveAcquiringFiscalTaxationInTx } from "../../routes/sberbankRoutes/fiscalTaxation.js";
import { assertAccountingPeriodOpen } from "../finance/accountingPeriodsService.js";
import { FiscalReceiptFactory } from "../kkt/FiscalReceiptFactory.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../reports/managerReports/timezone.js";
import { ImplantOrthoDomainError } from "./implantOrthoErrors.js";

function formatYearMonthInZone(date: Date, timeZone: string): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone,
		year: "numeric",
		month: "2-digit",
	})
		.format(date)
		.slice(0, 7);
}

function serializeCourse(row: OrthoTreatmentCourse) {
	return {
		id: row.id,
		organizationId: row.organizationId,
		patientId: row.patientId,
		treatmentPlanId: row.treatmentPlanId,
		doctorUserId: row.doctorUserId,
		courseType: row.courseType,
		paymentModel: row.paymentModel,
		totalCoursePriceKopecks: toExactKopecks(row.totalCoursePriceKopecks),
		totalPaidKopecks: toExactKopecks(row.totalPaidKopecks),
		recognizedRevenueKopecks: toExactKopecks(row.recognizedRevenueKopecks),
		advanceBalanceKopecks: toExactKopecks(row.advanceBalanceKopecks),
		diagnosticsCostKopecks: toExactKopecks(row.diagnosticsCostKopecks),
		manufacturedHardwareCostKopecks: toExactKopecks(
			row.manufacturedHardwareCostKopecks,
		),
		activationUnitPriceKopecks: toExactKopecks(row.activationUnitPriceKopecks),
		retentionDeliveredKopecks: toExactKopecks(row.retentionDeliveredKopecks),
		plannedStepsCount: row.plannedStepsCount,
		completedStepsCount: row.completedStepsCount,
		orthodontistAdvancePaidKopecks: toExactKopecks(
			row.orthodontistAdvancePaidKopecks,
		),
		orthodontistEarnedKopecks: toExactKopecks(row.orthodontistEarnedKopecks),
		startedAt: row.startedAt.toISOString(),
		terminatedAt: row.terminatedAt ? row.terminatedAt.toISOString() : null,
		terminationReason: row.terminationReason,
		terminationActJson: row.terminationActJson,
		status: row.status,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

function serializeMilestone(row: OrthoCourseMilestone) {
	return {
		id: row.id,
		courseId: row.courseId,
		milestoneNo: row.milestoneNo,
		title: row.title,
		milestoneKind: row.milestoneKind,
		milestonePriceKopecks: toExactKopecks(row.milestonePriceKopecks),
		labOrderId: row.labOrderId,
		visitId: row.visitId,
		dueDate: row.dueDate,
		completedAt: row.completedAt ? row.completedAt.toISOString() : null,
		fiscalReceiptQueueId: row.fiscalReceiptQueueId,
		status: row.status,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

export async function createOrthoCourseInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId: string | null;
		body: CreateOrthoCourseBody;
	},
) {
	const { organizationId, actorUserId, body } = params;

	const [patientRow] = await tx
		.select({ id: patients.id })
		.from(patients)
		.where(
			and(
				eq(patients.organizationId, organizationId),
				eq(patients.id, body.patientId),
			),
		)
		.limit(1);

	if (!patientRow) {
		throw new ImplantOrthoDomainError(
			404,
			"PatientNotFound",
			"Пациент не найден в текущей клинике.",
		);
	}

	if (body.treatmentPlanId) {
		const [planRow] = await tx
			.select({ id: treatmentPlans.id })
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.organizationId, organizationId),
					eq(treatmentPlans.id, body.treatmentPlanId),
					eq(treatmentPlans.patientId, body.patientId),
				),
			)
			.limit(1);
		if (!planRow) {
			throw new ImplantOrthoDomainError(
				404,
				"TreatmentPlanNotFound",
				"План лечения не найден для этого пациента.",
			);
		}
	}

	if (body.doctorUserId) {
		const [docRow] = await tx
			.select({ id: users.id })
			.from(users)
			.where(
				and(
					eq(users.organizationId, organizationId),
					eq(users.id, body.doctorUserId),
				),
			)
			.limit(1);
		if (!docRow) {
			throw new ImplantOrthoDomainError(
				404,
				"DoctorNotFound",
				"Врач не найден в текущей клинике.",
			);
		}
	}

	const milestoneLabOrderIds = [
		...new Set(
			(body.milestones ?? [])
				.map((m) => m.labOrderId)
				.filter((id): id is string => typeof id === "string" && id.length > 0),
		),
	];
	if (milestoneLabOrderIds.length > 0) {
		const validLabOrders = await tx
			.select({ id: labOrders.id })
			.from(labOrders)
			.where(
				and(
					eq(labOrders.organizationId, organizationId),
					eq(labOrders.patientId, body.patientId),
					inArray(labOrders.id, milestoneLabOrderIds),
				),
			);
		if (validLabOrders.length !== milestoneLabOrderIds.length) {
			throw new ImplantOrthoDomainError(
				404,
				"LabOrderNotFound",
				"Один или несколько указанных наряд-заказов лаборатории не найдены для этого пациента.",
			);
		}
	}

	const totalPaidKopecks = body.totalPaidKopecks ?? 0;

	const [course] = await tx
		.insert(orthoTreatmentCourses)
		.values({
			organizationId,
			patientId: body.patientId,
			treatmentPlanId: body.treatmentPlanId ?? null,
			doctorUserId: body.doctorUserId ?? actorUserId,
			courseType: body.courseType,
			paymentModel: body.paymentModel,
			totalCoursePriceKopecks: BigInt(body.totalCoursePriceKopecks),
			totalPaidKopecks: BigInt(totalPaidKopecks),
			recognizedRevenueKopecks: 0n,
			advanceBalanceKopecks: BigInt(totalPaidKopecks),
			diagnosticsCostKopecks: BigInt(body.diagnosticsCostKopecks ?? 0),
			manufacturedHardwareCostKopecks: BigInt(
				body.manufacturedHardwareCostKopecks ?? 0,
			),
			activationUnitPriceKopecks: BigInt(body.activationUnitPriceKopecks ?? 0),
			retentionDeliveredKopecks: BigInt(body.retentionDeliveredKopecks ?? 0),
			plannedStepsCount: body.plannedStepsCount,
			completedStepsCount: 0,
			orthodontistAdvancePaidKopecks: BigInt(
				body.orthodontistAdvancePaidKopecks ?? 0,
			),
			orthodontistEarnedKopecks: 0n,
			status: "active",
		})
		.returning();

	if (!course) {
		throw new ImplantOrthoDomainError(
			500,
			"OrthoCourseCreateFailed",
			"Не удалось создать ортодонтический курс.",
		);
	}

	let createdMilestones: OrthoCourseMilestone[] = [];
	if (body.milestones && body.milestones.length > 0) {
		createdMilestones = await tx
			.insert(orthoCourseMilestones)
			.values(
				body.milestones.map((m) => ({
					organizationId,
					courseId: course.id,
					milestoneNo: m.milestoneNo,
					title: m.title,
					milestoneKind: m.milestoneKind,
					milestonePriceKopecks: BigInt(m.milestonePriceKopecks),
					labOrderId: m.labOrderId ?? null,
					dueDate: m.dueDate ?? null,
					status: "planned" as const,
				})),
			)
			.returning();
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "ortho_treatment_course",
			entityId: course.id,
			action: "ortho_course.create",
			reason: `${body.courseType} (${body.paymentModel})`,
			actorUserId,
		},
		tx,
	);

	return {
		course: serializeCourse(course),
		milestones: createdMilestones
			.sort((a, b) => a.milestoneNo - b.milestoneNo)
			.map(serializeMilestone),
	};
}

export async function listPatientOrthoCoursesInTx(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
) {
	const courses = await tx
		.select()
		.from(orthoTreatmentCourses)
		.where(
			and(
				eq(orthoTreatmentCourses.organizationId, organizationId),
				eq(orthoTreatmentCourses.patientId, patientId),
			),
		)
		.orderBy(desc(orthoTreatmentCourses.startedAt));

	if (courses.length === 0) {
		return [];
	}

	const courseIds = courses.map((c) => c.id);
	const milestones = await tx
		.select()
		.from(orthoCourseMilestones)
		.where(
			and(
				eq(orthoCourseMilestones.organizationId, organizationId),
				inArray(orthoCourseMilestones.courseId, courseIds),
			),
		)
		.orderBy(asc(orthoCourseMilestones.milestoneNo));

	const byCourse = new Map<string, ReturnType<typeof serializeMilestone>[]>();
	for (const m of milestones) {
		const list = byCourse.get(m.courseId) ?? [];
		list.push(serializeMilestone(m));
		byCourse.set(m.courseId, list);
	}

	return courses.map((c) => ({
		...serializeCourse(c),
		milestones: byCourse.get(c.id) ?? [],
	}));
}

export async function completeOrthoMilestoneInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId: string | null;
		courseId: string;
		milestoneId: string;
		body: CompleteOrthoMilestoneBody;
	},
) {
	const { organizationId, actorUserId, courseId, milestoneId, body } = params;

	const [course] = await tx
		.select()
		.from(orthoTreatmentCourses)
		.where(
			and(
				eq(orthoTreatmentCourses.organizationId, organizationId),
				eq(orthoTreatmentCourses.id, courseId),
			),
		)
		.orderBy(asc(orthoTreatmentCourses.id))
		.for("update")
		.limit(1);

	if (!course) {
		throw new ImplantOrthoDomainError(
			404,
			"OrthoCourseNotFound",
			"Ортодонтический курс не найден.",
		);
	}
	if (course.status === "terminated_zozpp") {
		throw new ImplantOrthoDomainError(
			409,
			"OrthoCourseTerminated",
			"Курс уже расторгнут; закрытие вех невозможно.",
		);
	}

	const [milestone] = await tx
		.select()
		.from(orthoCourseMilestones)
		.where(
			and(
				eq(orthoCourseMilestones.organizationId, organizationId),
				eq(orthoCourseMilestones.courseId, courseId),
				eq(orthoCourseMilestones.id, milestoneId),
			),
		)
		.orderBy(asc(orthoCourseMilestones.id))
		.for("update")
		.limit(1);

	if (!milestone) {
		throw new ImplantOrthoDomainError(
			404,
			"OrthoMilestoneNotFound",
			"Веха ортодонтического курса не найдена.",
		);
	}
	if (milestone.status === "completed") {
		throw new ImplantOrthoDomainError(
			409,
			"OrthoMilestoneAlreadyCompleted",
			"Веха уже закрыта.",
		);
	}
	if (milestone.status === "cancelled_unmanufactured") {
		throw new ImplantOrthoDomainError(
			409,
			"OrthoMilestoneCancelled",
			"Неизготовленная веха отменена при расторжении курса.",
		);
	}

	const now = new Date();
	const timeZone =
		(await clinicTimeZone(organizationId, tx)) ?? DEFAULT_CLINIC_TIME_ZONE;
	await assertAccountingPeriodOpen(tx, organizationId, now, timeZone);

	if (body.visitId) {
		const [visitRow] = await tx
			.select({ id: visits.id })
			.from(visits)
			.where(
				and(
					eq(visits.organizationId, organizationId),
					eq(visits.id, body.visitId),
					eq(visits.patientId, course.patientId),
				),
			)
			.limit(1);
		if (!visitRow) {
			throw new ImplantOrthoDomainError(
				404,
				"VisitNotFound",
				"Приём не найден для этого пациента.",
			);
		}
	}

	if (body.labOrderId) {
		const [labRow] = await tx
			.select({ id: labOrders.id })
			.from(labOrders)
			.where(
				and(
					eq(labOrders.organizationId, organizationId),
					eq(labOrders.id, body.labOrderId),
					eq(labOrders.patientId, course.patientId),
				),
			)
			.limit(1);
		if (!labRow) {
			throw new ImplantOrthoDomainError(
				404,
				"LabOrderNotFound",
				"Наряд-заказ лаборатории не найден для этого пациента.",
			);
		}
	}

	const priceKop = BigInt(toExactKopecks(milestone.milestonePriceKopecks));
	const prevRecognizedKop = BigInt(
		toExactKopecks(course.recognizedRevenueKopecks),
	);
	const totalPaidKop = BigInt(toExactKopecks(course.totalPaidKopecks));
	const nextRecognizedKop = prevRecognizedKop + priceKop;
	const nextAdvanceBalanceKop = totalPaidKop - nextRecognizedKop;

	let nextDiagnosticsKop = BigInt(
		toExactKopecks(course.diagnosticsCostKopecks),
	);
	let nextHardwareKop = BigInt(
		toExactKopecks(course.manufacturedHardwareCostKopecks),
	);
	let nextRetentionKop = BigInt(
		toExactKopecks(course.retentionDeliveredKopecks),
	);
	let nextCompletedSteps = course.completedStepsCount;

	if (milestone.milestoneKind === "diagnostics") {
		nextDiagnosticsKop += priceKop;
	} else if (
		milestone.milestoneKind === "hardware_fabrication" ||
		milestone.milestoneKind === "installation"
	) {
		nextHardwareKop += priceKop;
	} else if (milestone.milestoneKind === "activation") {
		nextCompletedSteps += 1;
	} else if (milestone.milestoneKind === "retention_delivery") {
		nextRetentionKop += priceKop;
	}

	const nextOrthoEarnedKop =
		BigInt(toExactKopecks(course.orthodontistEarnedKopecks)) +
		BigInt(body.orthodontistEarnedIncrementKopecks ?? 0);

	let fiscalReceiptQueueId: string | null = null;
	let fiscalSkippedReason: string | null = null;

	const shouldIssueOffset =
		body.issueFiscalAdvanceOffsetReceipt !== false && priceKop > 0n;
	if (shouldIssueOffset) {
		const patientPayments = await tx
			.select({
				id: payments.id,
				amountKopecks: payments.amountKopecks,
				legacyAdvanceAlreadyFiscalized:
					payments.legacyAdvanceAlreadyFiscalized,
			})
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, organizationId),
					eq(payments.patientId, course.patientId),
					eq(payments.status, "paid"),
				),
			)
			.orderBy(asc(payments.paidAt), asc(payments.id));

		let legacyFiscalizedTotalKop = 0n;
		let nonLegacyTotalKop = 0n;
		for (const p of patientPayments) {
			const amt = BigInt(Math.max(0, toExactKopecks(p.amountKopecks)));
			if (p.legacyAdvanceAlreadyFiscalized) {
				legacyFiscalizedTotalKop += amt;
			} else {
				nonLegacyTotalKop += amt;
			}
		}

		let offsetEligibleKop = priceKop;
		if (legacyFiscalizedTotalKop > 0n) {
			// Зачёт ранее перенесённых авансов, уже фискализированных в предыдущей системе (MINE-19),
			// исключается из повторного авансового зачёта, пока не будет исчерпан legacy-остаток.
			const remainingLegacyAfterPrevKop =
				legacyFiscalizedTotalKop > prevRecognizedKop
					? legacyFiscalizedTotalKop - prevRecognizedKop
					: 0n;

			if (remainingLegacyAfterPrevKop >= priceKop) {
				offsetEligibleKop = 0n;
				fiscalSkippedReason = "legacy_advance_already_fiscalized";
			} else if (remainingLegacyAfterPrevKop > 0n && nonLegacyTotalKop > 0n) {
				offsetEligibleKop = priceKop - remainingLegacyAfterPrevKop;
			}
		}

		if (offsetEligibleKop > 0n) {
			const offsetKopNum = Number(offsetEligibleKop);
			const milestoneTaxation = await resolveAcquiringFiscalTaxationInTx(tx, organizationId);
			const receiptPayload = FiscalReceiptFactory.buildFfd12Receipt({
				patientId: course.patientId,
				visitId: body.visitId ?? milestone.visitId ?? null,
				cashBoxId: body.cashBoxId ?? null,
				operationType: "income",
				taxationSystem: milestoneTaxation.taxationSystem,
				items: [
					{
						name: `Зачёт ортодонтического этапа: ${milestone.title}`.slice(
							0,
							128,
						),
						priceKopecks: offsetKopNum,
						quantity: 1,
						amountKopecks: offsetKopNum,
						subject: "service",
						method: "full_payment",
						vatRate: milestoneTaxation.vatRate,
						measure: "piece",
						taxDeductionCode: "code_1_standard",
					},
				],
				prepaidKopecks: offsetKopNum,
				totalKopecks: offsetKopNum,
			});

			const [queued] = await tx
				.insert(fiscalReceiptQueue)
				.values({
					organizationId,
					visitId: body.visitId ?? milestone.visitId ?? null,
					receiptType: "advance_offset",
					status: "pending_print",
					payloadJson: receiptPayload,
				})
				.returning({ id: fiscalReceiptQueue.id });

			fiscalReceiptQueueId = queued?.id ?? null;
		}
	}

	const [updatedMilestone] = await tx
		.update(orthoCourseMilestones)
		.set({
			status: "completed",
			completedAt: now,
			visitId: body.visitId ?? milestone.visitId,
			labOrderId: body.labOrderId ?? milestone.labOrderId,
			fiscalReceiptQueueId,
			updatedAt: now,
		})
		.where(eq(orthoCourseMilestones.id, milestone.id))
		.returning();

	const [updatedCourse] = await tx
		.update(orthoTreatmentCourses)
		.set({
			recognizedRevenueKopecks: nextRecognizedKop,
			advanceBalanceKopecks: nextAdvanceBalanceKop,
			diagnosticsCostKopecks: nextDiagnosticsKop,
			manufacturedHardwareCostKopecks: nextHardwareKop,
			retentionDeliveredKopecks: nextRetentionKop,
			completedStepsCount: nextCompletedSteps,
			orthodontistEarnedKopecks: nextOrthoEarnedKop,
			updatedAt: now,
		})
		.where(eq(orthoTreatmentCourses.id, course.id))
		.returning();

	if (!updatedMilestone || !updatedCourse) {
		throw new ImplantOrthoDomainError(
			500,
			"OrthoMilestoneCompleteFailed",
			"Не удалось закрыть веху ортодонтического курса.",
		);
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "ortho_course_milestone",
			entityId: milestone.id,
			action: "ortho_course.complete_milestone",
			reason: `Этап №${milestone.milestoneNo} (${milestone.milestoneKind})`,
			actorUserId,
		},
		tx,
	);

	return {
		course: serializeCourse(updatedCourse),
		milestone: serializeMilestone(updatedMilestone),
		fiscalReceiptQueueId,
		fiscalSkippedReason,
	};
}

async function resolveOrthoZozppCalculationInTx(
	tx: TenantDb,
	organizationId: string,
	course: OrthoTreatmentCourse,
	milestones: OrthoCourseMilestone[],
	options: {
		diagnosticsCostKopecks?: number | undefined;
		manufacturedHardwareCostKopecks?: number | undefined;
		retentionDeliveredKopecks?: number | undefined;
		includeLabActsFrom0318?: boolean | undefined;
	},
): Promise<{
	calculation: OrthoZozppCalculationResult;
	excludedUnmanufacturedMilestones: ReturnType<typeof serializeMilestone>[];
}> {
	let labActsIncurredKop = 0n;
	if (options.includeLabActsFrom0318 !== false) {
		const labOrderIds = Array.from(
			new Set(
				milestones
					.filter((m) => m.status !== "cancelled_unmanufactured")
					.map((m) => m.labOrderId)
					.filter((id): id is string => typeof id === "string"),
			),
		);

		if (labOrderIds.length > 0) {
			const orders = await tx
				.select({
					id: labOrders.id,
					status: labOrders.status,
					labCostKopecks: labOrders.labCostKopecks,
					isWarranty: labOrders.isWarranty,
				})
				.from(labOrders)
				.where(
					and(
						eq(labOrders.organizationId, organizationId),
						inArray(labOrders.id, labOrderIds),
					),
				);

			const activeOrderIds: string[] = [];
			for (const ord of orders) {
				if (ord.status !== "cancelled" && !ord.isWarranty) {
					labActsIncurredKop += BigInt(
						Math.max(0, toExactKopecks(ord.labCostKopecks)),
					);
					activeOrderIds.push(ord.id);
				}
			}

			if (activeOrderIds.length > 0) {
				const revisions = await tx
					.select({
						deltaCostKopecks: labOrderRevisions.deltaCostKopecks,
						faultParty: labOrderRevisions.faultParty,
						stage: labOrderRevisions.stage,
					})
					.from(labOrderRevisions)
					.where(
						and(
							eq(labOrderRevisions.organizationId, organizationId),
							inArray(labOrderRevisions.labOrderId, activeOrderIds),
						),
					);

				for (const rev of revisions) {
					if (rev.stage === "remake_warranty" && rev.faultParty === "lab") {
						continue;
					}
					const delta = BigInt(toExactKopecks(rev.deltaCostKopecks));
					if (delta > 0n) {
						labActsIncurredKop += delta;
					}
				}
			}
		}
	}

	const excludedUnmanufacturedMilestones = milestones
		.filter((m) => m.status === "planned" || m.status === "in_progress")
		.map(serializeMilestone);

	const calculation = calculateOrthoZozppTerminationKopecks({
		totalCoursePriceKopecks: toExactKopecks(course.totalCoursePriceKopecks),
		totalPaidKopecks: toExactKopecks(course.totalPaidKopecks),
		diagnosticsCostKopecks:
			options.diagnosticsCostKopecks ??
			toExactKopecks(course.diagnosticsCostKopecks),
		manufacturedHardwareCostKopecks:
			options.manufacturedHardwareCostKopecks ??
			toExactKopecks(course.manufacturedHardwareCostKopecks),
		labActsIncurredKopecks: Number(labActsIncurredKop),
		completedActivationsCount: course.completedStepsCount,
		activationUnitPriceKopecks: toExactKopecks(
			course.activationUnitPriceKopecks,
		),
		retentionDeliveredKopecks:
			options.retentionDeliveredKopecks ??
			toExactKopecks(course.retentionDeliveredKopecks),
		orthodontistAdvancePaidKopecks: toExactKopecks(
			course.orthodontistAdvancePaidKopecks,
		),
		orthodontistEarnedKopecks: toExactKopecks(
			course.orthodontistEarnedKopecks,
		),
	});

	return { calculation, excludedUnmanufacturedMilestones };
}

export async function previewOrthoZozppTerminationInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		courseId: string;
		body: TerminateOrthoZozppPreviewBody;
	},
) {
	const { organizationId, courseId, body } = params;

	const [course] = await tx
		.select()
		.from(orthoTreatmentCourses)
		.where(
			and(
				eq(orthoTreatmentCourses.organizationId, organizationId),
				eq(orthoTreatmentCourses.id, courseId),
			),
		)
		.limit(1);

	if (!course) {
		throw new ImplantOrthoDomainError(
			404,
			"OrthoCourseNotFound",
			"Ортодонтический курс не найден.",
		);
	}

	const milestones = await tx
		.select()
		.from(orthoCourseMilestones)
		.where(
			and(
				eq(orthoCourseMilestones.organizationId, organizationId),
				eq(orthoCourseMilestones.courseId, course.id),
			),
		)
		.orderBy(asc(orthoCourseMilestones.milestoneNo));

	const { calculation, excludedUnmanufacturedMilestones } =
		await resolveOrthoZozppCalculationInTx(
			tx,
			organizationId,
			course,
			milestones,
			body,
		);

	return {
		course: serializeCourse(course),
		calculation,
		excludedUnmanufacturedMilestones,
	};
}

export async function executeOrthoZozppTerminationInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId: string | null;
		courseId: string;
		idempotencyKey: string;
		body: TerminateOrthoZozppExecuteBody;
	},
) {
	const { organizationId, actorUserId, courseId, idempotencyKey, body } = params;

	const [course] = await tx
		.select()
		.from(orthoTreatmentCourses)
		.where(
			and(
				eq(orthoTreatmentCourses.organizationId, organizationId),
				eq(orthoTreatmentCourses.id, courseId),
			),
		)
		.orderBy(asc(orthoTreatmentCourses.id))
		.for("update")
		.limit(1);

	if (!course) {
		throw new ImplantOrthoDomainError(
			404,
			"OrthoCourseNotFound",
			"Ортодонтический курс не найден.",
		);
	}

	if (course.status === "terminated_zozpp") {
		throw new ImplantOrthoDomainError(
			409,
			"OrthoCourseAlreadyTerminated",
			"Ортодонтический курс уже расторгнут по ст. 32 ЗоЗПП.",
		);
	}

	const now = new Date();
	const timeZone =
		(await clinicTimeZone(organizationId, tx)) ?? DEFAULT_CLINIC_TIME_ZONE;
	const { periodMonth } = await assertAccountingPeriodOpen(
		tx,
		organizationId,
		now,
		timeZone,
	);

	const milestones = await tx
		.select()
		.from(orthoCourseMilestones)
		.where(
			and(
				eq(orthoCourseMilestones.organizationId, organizationId),
				eq(orthoCourseMilestones.courseId, course.id),
			),
		)
		.orderBy(asc(orthoCourseMilestones.milestoneNo))
		.for("update");

	const { calculation, excludedUnmanufacturedMilestones } =
		await resolveOrthoZozppCalculationInTx(
			tx,
			organizationId,
			course,
			milestones,
			body,
		);

	const snapshot: OrthoZozppTerminationActSnapshot = {
		actVersion: 1,
		terminatedAt: now.toISOString(),
		courseId: course.id,
		patientId: course.patientId,
		courseType: course.courseType,
		paymentModel: course.paymentModel,
		totalCoursePriceKopecks: calculation.totalCoursePriceKopecks,
		totalPaidKopecks: calculation.totalPaidKopecks,
		diagnosticsCostKopecks: calculation.diagnosticsCostKopecks,
		manufacturedHardwareCostKopecks: calculation.manufacturedHardwareCostKopecks,
		completedActivationsCount: calculation.completedActivationsCount,
		activationUnitPriceKopecks: calculation.activationUnitPriceKopecks,
		completedActivationsCostKopecks: calculation.completedActivationsCostKopecks,
		retentionDeliveredKopecks: calculation.retentionDeliveredKopecks,
		actualIncurredKopecks: calculation.actualIncurredKopecks,
		refundDueToPatientKopecks: calculation.refundDueToPatientKopecks,
		patientAdditionalDueKopecks: calculation.patientAdditionalDueKopecks,
		unearnedPayrollClawbackKopecks: calculation.unearnedPayrollClawbackKopecks,
		excludedFutureUnmanufacturedKopecks:
			calculation.excludedFutureUnmanufacturedKopecks,
		reason: body.reason,
		legalBasisNote:
			"Расторжение по инициативе пациента (ст. 32 ЗоЗПП): удержаны исключительно фактически понесённые расходы без штрафных удержаний и будущих неизготовленных этапов.",
	};

	const cancelledIds = excludedUnmanufacturedMilestones.map((m) => m.id);
	if (cancelledIds.length > 0) {
		await tx
			.update(orthoCourseMilestones)
			.set({
				status: "cancelled_unmanufactured",
				updatedAt: now,
			})
			.where(
				and(
					eq(orthoCourseMilestones.organizationId, organizationId),
					eq(orthoCourseMilestones.courseId, course.id),
					inArray(orthoCourseMilestones.id, cancelledIds),
				),
			);
	}

	let refundPaymentId: string | null = null;
	let cashOperationId: string | null = null;
	let queuedReceiptId: string | null = null;
	let payrollClawbackAdjustmentId: string | null = null;

	if (calculation.refundDueToPatientKopecks > 0) {
		const refundResult = await executeCashRefundTransaction(
			organizationId,
			{
				cashBoxId: body.cashBoxId ?? undefined,
				refundKop: calculation.refundDueToPatientKopecks,
				amountRub: kopecksToRubles(calculation.refundDueToPatientKopecks),
				method: body.refundMethod ?? "card",
				reasonText: `Возврат неиспользованного аванса по ортодонтическому курсу (ст. 32 ЗоЗПП): ${body.reason}`,
				operatorId: actorUserId ?? undefined,
				paymentId: body.originalPaymentId ?? undefined,
				patientId: course.patientId,
				effectiveMutationId: idempotencyKey,
			},
			tx,
		);

		if (refundResult.kind !== "ok" && refundResult.kind !== "replay") {
			if (refundResult.kind === "invalid_cashbox_for_method") {
				throw new ImplantOrthoDomainError(
					400,
					"InvalidCashboxForRefundMethod",
					`Возврат (${refundResult.method}) несовместим с типом выбранного ящика: наличные списываются только с наличной кассы, безналичные — только с безналичного ящика.`,
				);
			}
			if (refundResult.kind === "box_not_found") {
				throw new ImplantOrthoDomainError(
					400,
					"RefundCashboxNotFound",
					"Не найден подходящий кассовый счёт для проведения возврата.",
				);
			}
			throw new ImplantOrthoDomainError(
				409,
				"RefundExecutionRejected",
				"Не удалось провести возврат по каноническому финансовому леджеру.",
				{ refundKind: refundResult.kind },
			);
		}

		refundPaymentId = refundResult.refundPaymentId ?? null;
		cashOperationId = refundResult.operation?.id ?? null;
		queuedReceiptId = refundResult.queuedReceiptId ?? null;
		payrollClawbackAdjustmentId =
			refundResult.kind === "ok"
				? (refundResult.payrollClawbackAdjustment?.id ?? null)
				: null;
	}

	if (
		calculation.unearnedPayrollClawbackKopecks > 0 &&
		payrollClawbackAdjustmentId === null
	) {
		let sourcePaymentId = body.originalPaymentId ?? null;
		let sourcePaidAt = course.startedAt;

		if (sourcePaymentId) {
			const [explicitPayment] = await tx
				.select({ id: payments.id, paidAt: payments.paidAt })
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, organizationId),
						eq(payments.patientId, course.patientId),
						eq(payments.id, sourcePaymentId),
					),
				)
				.limit(1);
			if (!explicitPayment) {
				throw new ImplantOrthoDomainError(
					404,
					"PaymentNotFound",
					"Указанный исходный платёж не найден для этого пациента.",
				);
			}
			sourcePaidAt = explicitPayment.paidAt;
		} else {
			const [latestPatientPayment] = await tx
				.select({ id: payments.id, paidAt: payments.paidAt })
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, organizationId),
						eq(payments.patientId, course.patientId),
						eq(payments.status, "paid"),
					),
				)
				.orderBy(desc(payments.paidAt), desc(payments.id))
				.limit(1);
			if (latestPatientPayment) {
				sourcePaymentId = latestPatientPayment.id;
				sourcePaidAt = latestPatientPayment.paidAt;
			}
		}

		if (sourcePaymentId) {
			const sourcePeriodMonth = formatYearMonthInZone(sourcePaidAt, timeZone);
			const [clawbackRow] = await tx
				.insert(payrollClawbackAdjustments)
				.values({
					organizationId,
					doctorId: course.doctorUserId,
					originalPaymentId: sourcePaymentId,
					refundPaymentId,
					sourcePeriodMonth,
					targetPeriodMonth: periodMonth,
					refundAmountKopecks: BigInt(calculation.refundDueToPatientKopecks),
					clawbackAmountKopecks: BigInt(calculation.unearnedPayrollClawbackKopecks),
					status: "pending",
					reason: `Корректировка неотработанного аванса ортодонта при расторжении курса по ст. 32 ЗоЗПП: ${body.reason}`,
					occurredAt: now,
				})
				.returning({ id: payrollClawbackAdjustments.id });

			payrollClawbackAdjustmentId = clawbackRow?.id ?? null;
		}
	}

	const [updatedCourse] = await tx
		.update(orthoTreatmentCourses)
		.set({
			status: "terminated_zozpp",
			terminatedAt: now,
			terminationReason: body.reason,
			terminationActJson: snapshot,
			recognizedRevenueKopecks: BigInt(calculation.actualIncurredKopecks),
			advanceBalanceKopecks: 0n,
			updatedAt: now,
		})
		.where(eq(orthoTreatmentCourses.id, course.id))
		.returning();

	if (!updatedCourse) {
		throw new ImplantOrthoDomainError(
			500,
			"OrthoTerminationFailed",
			"Не удалось зафиксировать акт расторжения курса.",
		);
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "ortho_treatment_course",
			entityId: course.id,
			action: "ortho_course.terminate_zozpp",
			reason: body.reason,
			actorUserId,
		},
		tx,
	);

	return {
		course: serializeCourse(updatedCourse),
		terminationAct: snapshot,
		calculation,
		cancelledMilestonesCount: cancelledIds.length,
		refundPaymentId,
		cashOperationId,
		queuedReceiptId,
		payrollClawbackAdjustmentId,
	};
}
