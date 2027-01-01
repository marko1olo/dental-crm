import { and, asc, eq, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { isValidUuid } from "@dental/shared";
import { requireResolvedStaffOrAdminOrganizationId } from "../../../../security/tenantContext.js";
import { requireSafeKopecksNumber } from "../../../../core/safeJson.js";
import { withSavepoint, withTenantWriteCtx, type TenantDb } from "../../../../db/rls.js";
import {
	auditEvents,
	treatmentPlans,
} from "../../../../db/schema.js";
import { debtNumericText, rublesFromKopecks } from "../../../../money/patientDebt.js";
import { getRequestIdentity } from "../../../../security/identity.js";
import { resolveVerifiedActorUserId } from "../../../../security/resolveVerifiedActorUserId.js";
import { extractIdempotencyKey } from "../../../../utils/httpIdempotency.js";
import { TreatmentPlanRouteError } from "../../treatmentPlanRouteError.js";
import {
	ensurePatientInOrganization,
	numeric,
	serializeTreatmentPlan,
	verifyPlanWriteAccess,
} from "../../../odontogram/planHelpers.js";
import {
	UUID_SHAPE,
	treatmentPlanUpsertSchema,
} from "../../../odontogram/types.js";
import {
	calculateEffectivePlanDiscount,
	calculateTreatmentPlanTotals,
} from "../treatmentPlanTotalsCalculator.js";
import {
	assertPlanStatusTransitionAllowed,
	guardAndRollbackApprovedPlanInTx,
	isTreatmentPlanStatus,
	transitionTreatmentPlanStatusTx,
	type TreatmentPlanStatus,
} from "./treatmentPlanStatusMachine.js";
import { syncUpsertPlanStagesAndItems } from "./upsertPlanStagesAndItems.js";

function readStringRouteParam(params: unknown, key: string): string {
	if (typeof params !== "object" || params === null) return "";
	const raw = Reflect.get(params, key);
	return typeof raw === "string" ? raw : "";
}

/**
 * upsertPatientTreatmentPlanHandler.ts — Создание, обновление сметы и проведение плана лечения.
 */
export async function handleUpsertPatientTreatmentPlan(
	request: FastifyRequest,
	reply: FastifyReply,
	preResolvedOrgId?: string,
	tx?: TenantDb,
	patientIdParam?: string,
	actorUserIdParam?: string | null | undefined,
) {
	const idempotencyKey = extractIdempotencyKey(request);
	if (idempotencyKey) {
		if (!isValidUuid(idempotencyKey)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7).",
			});
		}
		reply.header("Idempotency-Key", idempotencyKey);
	}

	const organizationId = preResolvedOrgId
		?? await requireResolvedStaffOrAdminOrganizationId(
			request,
			reply,
			"treatment plan upsert",
		);
	if (!organizationId) return;

	const identity = getRequestIdentity(request);
	const staffRole = identity.role ?? request.user?.role ?? null;
	const access = verifyPlanWriteAccess(staffRole, {
		clinicalRole: identity.clinicalRole ?? null,
		canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
		specialties: identity.specialties ?? null,
		isMedicalWorker: identity.isMedicalWorker,
	});
	if (!access.allowed) {
		return reply.code(403).send({
			error: "PermissionDenied",
			permission: "clinical.treatment_plan.write",
			role: staffRole,
			message: `Отказ в создании плана лечения: ${access.reason}`,
		});
	}

	const patientId = (patientIdParam ?? readStringRouteParam(request.params, "patientId")).trim();
	if (!UUID_SHAPE.test(patientId)) {
		return reply.code(400).send({ error: "InvalidPatientId" });
	}

	const parsed = treatmentPlanUpsertSchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "TreatmentPlanValidationError",
			message: "План лечения не сохранен: проверьте услуги, цены и этапы.",
			details: parsed.error.format(),
		});
	}

	const input = parsed.data;
	const now = new Date();
	let upsertResult:
		| { patientNotFound: true }
		| {
				savedPlanId: string;
				responseBody: Record<string, unknown>;
		  }
		| null = null;
	let totalPriceKopecks = 0;

	try {
		const calculatedTotals = calculateTreatmentPlanTotals(patientId, input.items);
		totalPriceKopecks = calculatedTotals.totalPriceKopecks;

		const runUpsert = async (executor: TenantDb) => {
			if (!(await ensurePatientInOrganization(patientId, organizationId, executor))) {
				return { patientNotFound: true as const };
			}
			let savedPlanId = input.id ?? null;
			let isRevision = false;
			let pendingPostItemsApprovalStatus: TreatmentPlanStatus | null = null;
			let effectivePatientSignatureForSync: string | null | undefined = input.patientSignature;

			if (savedPlanId) {
				const [existing] = await executor
					.select({
						id: treatmentPlans.id,
						patientSignature: treatmentPlans.patientSignature,
						status: treatmentPlans.status,
						version: treatmentPlans.version,
						discountMode: treatmentPlans.discountMode,
						planDiscountPercent: treatmentPlans.planDiscountPercent,
						planDiscountKopecks: treatmentPlans.planDiscountKopecks,
					})
					.from(treatmentPlans)
					.where(
						and(
							eq(treatmentPlans.id, savedPlanId),
							eq(treatmentPlans.patientId, patientId),
							eq(treatmentPlans.organizationId, organizationId),
						),
					)
					.orderBy(asc(treatmentPlans.id))
					.for("update")
					.limit(1);

				if (!existing) return null;

				if (existing.status === "Completed" || existing.status === "archived") {
					assertPlanStatusTransitionAllowed(existing.status, "Draft");
				}

				if (existing.status === "Approved" || existing.patientSignature) {
					isRevision = true;
				}

				const clearsPatientSignature =
					input.patientSignature === null ||
					(input.patientSignature === undefined && isRevision);
				const resolvedTargetStatus: TreatmentPlanStatus | null =
					input.status !== undefined
						? input.status
						: existing.status === "Approved" && clearsPatientSignature
							? "Active"
							: isTreatmentPlanStatus(existing.status)
								? existing.status
								: null;

				if (resolvedTargetStatus && resolvedTargetStatus !== existing.status) {
					assertPlanStatusTransitionAllowed(existing.status, resolvedTargetStatus);
					if (
						existing.status === "Approved" &&
						(resolvedTargetStatus === "Draft" ||
							resolvedTargetStatus === "Active" ||
							resolvedTargetStatus === "Rejected")
					) {
						await guardAndRollbackApprovedPlanInTx(executor, {
							organizationId,
							patientId,
							planId: savedPlanId,
							targetStatus: resolvedTargetStatus,
							now,
						});
					} else if (resolvedTargetStatus === "Approved") {
						pendingPostItemsApprovalStatus = "Approved";
					}
				}

				effectivePatientSignatureForSync =
					input.patientSignature !== undefined
						? input.patientSignature
						: isRevision
							? null
							: existing.patientSignature;

			const hasExplicitPercent = input.planDiscountPercent !== undefined;
			const hasExplicitRub = input.planDiscountRub !== undefined;
			let effectivePercent = 0;
				let effectiveRub = 0;
				let existingDiscountKopecks: number | undefined;
				let overridePlanDiscountPercentColumn: number | undefined = input.planDiscountPercent;

				if (hasExplicitPercent && !hasExplicitRub) {
					effectivePercent = input.planDiscountPercent ?? 0;
				} else if (hasExplicitRub && !hasExplicitPercent) {
					effectiveRub = input.planDiscountRub ?? 0;
					overridePlanDiscountPercentColumn = 0;
				} else if (hasExplicitPercent && hasExplicitRub) {
					effectivePercent = input.planDiscountPercent ?? 0;
					effectiveRub = input.planDiscountRub ?? 0;
				} else {
					const existingDiscKopSafe =
						existing.planDiscountKopecks != null
							? requireSafeKopecksNumber(
									existing.planDiscountKopecks,
									"treatment_plans.plan_discount_kopecks",
								)
							: 0;
					const existingPercent = Number(existing.planDiscountPercent ?? 0);
					if (existingDiscKopSafe > 0 && existingPercent === 0) {
						existingDiscountKopecks = existingDiscKopSafe;
					} else if (existingPercent > 0) {
						effectivePercent = existingPercent;
					}
				}

				const effectiveDiscount = calculateEffectivePlanDiscount({
					baseTotalKopecks: calculatedTotals.totalPriceKopecks,
					discountMode: input.discountMode ?? existing.discountMode ?? "plan_fixed",
					planDiscountPercent: effectivePercent,
					planDiscountRub: effectiveRub,
					...(existingDiscountKopecks !== undefined
						? { planDiscountKopecks: existingDiscountKopecks }
						: {}),
				});
				totalPriceKopecks = effectiveDiscount.finalTotalKopecks;
				const effectiveTotalPriceText = debtNumericText(totalPriceKopecks);

				const [planUpdated] = await executor
					.update(treatmentPlans)
					.set({
						name: input.name,
						totalPrice: effectiveTotalPriceText,
						totalPriceKopecks: BigInt(totalPriceKopecks),
						planDiscountKopecks: BigInt(effectiveDiscount.discountKopecks),
						...(resolvedTargetStatus !== null && pendingPostItemsApprovalStatus === null
							? { status: resolvedTargetStatus }
							: {}),
						...(input.patientSignature !== undefined
							? { patientSignature: input.patientSignature }
							: isRevision
								? { patientSignature: null }
								: {}),
						...(input.planGroupId !== undefined
							? { planGroupId: input.planGroupId }
							: {}),
						...(input.groupName !== undefined
							? { groupName: input.groupName }
							: {}),
						...(input.isAlternative !== undefined
							? { isAlternative: input.isAlternative }
							: {}),
						...(input.alternativeTier !== undefined
							? { alternativeTier: input.alternativeTier }
							: {}),
						...(input.alternativeStatus !== undefined
							? { alternativeStatus: input.alternativeStatus }
							: {}),
						...(input.declinedReason !== undefined
							? { declinedReason: input.declinedReason }
							: {}),
						...(input.diagnosisIcd10 !== undefined
							? { diagnosisIcd10: input.diagnosisIcd10 }
							: {}),
						...(input.diagnosisTitle !== undefined
							? { diagnosisTitle: input.diagnosisTitle }
							: {}),
						...(input.priceFreezePolicy !== undefined
							? { priceFreezePolicy: input.priceFreezePolicy }
							: {}),
						...(input.discountMode !== undefined
							? { discountMode: input.discountMode }
							: {}),
						...(overridePlanDiscountPercentColumn !== undefined
							? { planDiscountPercent: overridePlanDiscountPercentColumn }
							: {}),
						...(input.discountMode === "none" && !hasExplicitPercent
							? { planDiscountPercent: 0 }
							: {}),
						...(input.isInstallment !== undefined
							? { isInstallment: input.isInstallment }
							: {}),
						...(input.installmentMonths !== undefined
							? { installmentMonths: input.installmentMonths }
							: {}),
						...(input.downPaymentKopecks !== undefined
							? {
									downPaymentKopecks:
										input.downPaymentKopecks !== null ? BigInt(input.downPaymentKopecks) : null,
								}
							: {}),
						...(input.monthlyPaymentKopecks !== undefined
							? {
									monthlyPaymentKopecks:
										input.monthlyPaymentKopecks !== null ? BigInt(input.monthlyPaymentKopecks) : null,
								}
							: {}),
						updatedAt: now,
						isSynced: false,
						version: sql`${treatmentPlans.version} + 1`,
					})
					.where(
						and(
							eq(treatmentPlans.id, savedPlanId),
							eq(treatmentPlans.patientId, patientId),
							eq(treatmentPlans.organizationId, organizationId),
							eq(treatmentPlans.status, existing.status),
						),
					)
					.returning({ id: treatmentPlans.id, version: treatmentPlans.version });
				if (!planUpdated) {
					throw new TreatmentPlanRouteError(
						409,
						"PlanStatusConflict",
						"Статус плана лечения изменился параллельным запросом. Обновите страницу и повторите действие.",
					);
				}

				if (isRevision) {
					const revisedPlanId = savedPlanId;
					try {
						await withSavepoint(executor, async (spTx) => {
							const actorUserId = await resolveVerifiedActorUserId(
								spTx,
								organizationId,
								actorUserIdParam,
								request,
							);
							await spTx.insert(auditEvents).values({
								organizationId,
								actorUserId,
								entityType: "treatment_plan",
								entityId: revisedPlanId,
								action: "TREATMENT_PLAN_REVISED",
								reason: `Создана новая ревизия плана лечения (версия ${planUpdated.version}) врачом у кресла на сумму ${rublesFromKopecks(totalPriceKopecks)} ₽`,
							});
						});
					} catch (auditErr) {
						request.log.warn({ err: auditErr }, "Не удалось записать аудит ревизии плана лечения");
					}
				}
			} else {
				const effectiveDiscount = calculateEffectivePlanDiscount({
					baseTotalKopecks: calculatedTotals.totalPriceKopecks,
					discountMode: input.discountMode ?? "plan_fixed",
					planDiscountPercent: input.planDiscountPercent ?? 0,
					planDiscountRub: input.planDiscountRub ?? 0,
				});
				totalPriceKopecks = effectiveDiscount.finalTotalKopecks;
				const effectiveTotalPriceText = debtNumericText(totalPriceKopecks);

				const [created] = await executor
					.insert(treatmentPlans)
					.values({
						organizationId,
						patientId,
						name: input.name,
						diagnosisIcd10: input.diagnosisIcd10 ?? null,
						diagnosisTitle: input.diagnosisTitle ?? null,
						status: input.status ?? "Draft",
						totalPrice: effectiveTotalPriceText,
						totalPriceKopecks: BigInt(totalPriceKopecks),
						planDiscountKopecks: BigInt(effectiveDiscount.discountKopecks),
						patientSignature: input.patientSignature ?? null,
						planGroupId: input.planGroupId ?? null,
						groupName: input.groupName ?? null,
						isAlternative: input.isAlternative ?? false,
						alternativeTier: input.alternativeTier ?? null,
						alternativeStatus: input.alternativeStatus ?? "proposed",
						declinedReason: input.declinedReason ?? null,
						priceFreezePolicy: input.priceFreezePolicy ?? "standard_30_days",
						discountMode: input.discountMode ?? "plan_fixed",
						planDiscountPercent: input.planDiscountPercent ?? 0,
						isInstallment: input.isInstallment ?? false,
						installmentMonths: input.installmentMonths ?? null,
						downPaymentKopecks:
							input.downPaymentKopecks !== undefined && input.downPaymentKopecks !== null
								? BigInt(input.downPaymentKopecks)
								: null,
						monthlyPaymentKopecks:
							input.monthlyPaymentKopecks !== undefined && input.monthlyPaymentKopecks !== null
								? BigInt(input.monthlyPaymentKopecks)
								: null,
						isSynced: false,
						version: 1,
						updatedAt: now,
					})
					.returning({ id: treatmentPlans.id });
				savedPlanId = created?.id ?? null;

				if (savedPlanId) {
					const createdPlanId = savedPlanId;
					try {
						await withSavepoint(executor, async (spTx) => {
							const actorUserId = await resolveVerifiedActorUserId(
								spTx,
								organizationId,
								actorUserIdParam,
								request,
							);
							await spTx.insert(auditEvents).values({
								organizationId,
								actorUserId,
								entityType: "treatment_plan",
								entityId: createdPlanId,
								action: "TREATMENT_PLAN_CREATED",
								reason: `Создан план лечения «${input.name}» на сумму ${rublesFromKopecks(totalPriceKopecks)} ₽`,
							});
						});
					} catch (auditErr) {
						request.log.warn({ err: auditErr }, "Не удалось записать аудит создания плана лечения");
					}
				}
			}

			if (!savedPlanId) return null;

			await syncUpsertPlanStagesAndItems(executor, {
				organizationId,
				patientId,
				savedPlanId,
				input: {
					...input,
					...(effectivePatientSignatureForSync !== undefined
						? { patientSignature: effectivePatientSignatureForSync }
						: {}),
				},
				logger: request.log,
			});

			if (pendingPostItemsApprovalStatus === "Approved") {
				const actorUserId = await resolveVerifiedActorUserId(
					executor,
					organizationId,
					actorUserIdParam,
					request,
				);
				await transitionTreatmentPlanStatusTx(executor, {
					organizationId,
					planId: savedPlanId,
					expectedPatientId: patientId,
					targetStatus: "Approved",
					actorUserId,
					log: request.log,
					now,
				});
			}

			const [rawPlan] = await executor
				.select()
				.from(treatmentPlans)
				.where(
					and(
						eq(treatmentPlans.id, savedPlanId),
						eq(treatmentPlans.patientId, patientId),
						eq(treatmentPlans.organizationId, organizationId),
					),
				)
				.limit(1);

			const savedPlan = rawPlan ? serializeTreatmentPlan(rawPlan, []) : null;

			const responseBody: Record<string, unknown> = {
				success: true,
				planId: savedPlanId,
				totalPrice: numeric(rublesFromKopecks(totalPriceKopecks)),
				plan: savedPlan ?? null,
			};

			return {
				savedPlanId,
				responseBody,
			};
		};
		upsertResult = tx ? await runUpsert(tx) : await withTenantWriteCtx(organizationId, runUpsert);
	} catch (err: unknown) {
		if (err instanceof TreatmentPlanRouteError) {
			throw err;
		}
		const statusCode =
			typeof err === "object" && err !== null && "statusCode" in err
				? Reflect.get(err, "statusCode")
				: undefined;
		if (typeof statusCode === "number" && Number.isInteger(statusCode)) {
			const message = err instanceof Error ? err.message : "Ошибка валидации плана лечения.";
			return reply.code(statusCode).send({
				error: "TreatmentPlanValidationError",
				message,
			});
		}
		throw err;
	}

	if (upsertResult && "patientNotFound" in upsertResult) {
		throw new TreatmentPlanRouteError(
			404,
			"PatientNotFound",
			"Пациент не найден в базе вашей клиники.",
		);
	}

	if (!upsertResult || !upsertResult.savedPlanId) {
		if (input.id) {
			throw new TreatmentPlanRouteError(
				404,
				"TreatmentPlanNotFound",
				"План лечения не найден.",
			);
		}
		return reply.code(500).send({
			error: "TreatmentPlanSaveFailed",
		});
	}

	return reply.send(upsertResult.responseBody);
}
