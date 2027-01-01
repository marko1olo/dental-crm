import { createHash } from "node:crypto";
import { and, asc, eq, or, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { onTenantTxCommit, withTenantWriteCtx, type TenantDb } from "../../../db/rls.js";
import {
	auditEvents,
	patients,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlanStages,
	treatmentPlans,
} from "../../../db/schema.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import { extractIdempotencyKey } from "../../../utils/httpIdempotency.js";
import { cancelRejectedPlanTierLedgerItems } from "../handlers/mutations/planLedgerSync.js";
import {
	createInvoiceForApprovedPlan,
	type CreatedInvoiceSummary,
} from "../handlers/mutations/statusTreatmentPlanHandler.js";
import { assertPlanStatusTransitionAllowed } from "../handlers/mutations/treatmentPlanStatusMachine.js";
import { handleOtpRequest, verifyOtpCodeDetailed } from "./pepOtpService.js";
import { signTreatmentPlanPepSchema } from "./pepTypes.js";
import { isValidUuid, kopecksToRubles } from "@dental/shared";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { resolveVerifiedActorUserId } from "../../../security/resolveVerifiedActorUserId.js";
import { TreatmentPlanRouteError } from "../treatmentPlanRouteError.js";

export async function handleSignTreatmentPlanPep(
	request: FastifyRequest,
	reply: FastifyReply,
	organizationId: string,
	tx?: TenantDb,
	planIdParam?: string,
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

	const paramsObj = request.params && typeof request.params === "object" ? request.params : null;
	const planId = (planIdParam ?? (paramsObj && "id" in paramsObj && typeof paramsObj.id === "string" ? paramsObj.id : "")).trim();
	if (!planId || !isValidUuid(planId)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Идентификатор плана лечения должен быть валидным UUID.",
		});
	}
	const parsed = signTreatmentPlanPepSchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры подписания плана через ПЭП.",
			issues: parsed.error.issues,
		});
	}

	const data = parsed.data;

	if (data.action === "request_code") {
		const loadInitial = async (executor: TenantDb) => {
			const [planRow] = await executor
				.select()
				.from(treatmentPlans)
				.where(and(eq(treatmentPlans.id, planId), eq(treatmentPlans.organizationId, organizationId)))
				.limit(1);

			if (!planRow) return null;

			const [patientRow] = await executor
				.select({ id: patients.id, fullName: patients.fullName, phone: patients.phone })
				.from(patients)
				.where(and(eq(patients.id, planRow.patientId), eq(patients.organizationId, organizationId)))
				.limit(1);

			return { plan: planRow, patient: patientRow ?? null };
		};
		const initialData = tx ? await loadInitial(tx) : await withTenantWriteCtx(organizationId, loadInitial);

		if (!initialData) {
			throw new TreatmentPlanRouteError(
				404,
				"TreatmentPlanNotFound",
				"План лечения не найден.",
			);
		}

		const targetPhone = data.phone || initialData.patient?.phone || "";
		return handleOtpRequest(planId, targetPhone, request, reply, organizationId, initialData.plan.patientId, tx);
	}

	const pepMethodKey = data.method === "sms" ? "pep_sms" : data.method === "qr_touch" ? "pep_qr_touch" : "paper_physical";

	const runSign = async (executor: TenantDb) => {
		const [planToLock] = await executor
			.select()
			.from(treatmentPlans)
			.where(and(eq(treatmentPlans.id, planId), eq(treatmentPlans.organizationId, organizationId)))
			.orderBy(asc(treatmentPlans.id))
			.for("update")
			.limit(1);

		if (!planToLock) {
			return { kind: "not_found" as const };
		}

		assertPlanStatusTransitionAllowed(planToLock.status, "Approved");

		const trimmedSignatureBase64 = data.signatureBase64?.trim() ?? "";
		let verifiedByOtp = false;
		let verificationLevel:
			| "verified_sms_otp"
			| "verified_qr_otp"
			| "unverified_touch_capture"
			| "paper_scan_attached"
			| "paper_unverified" = "paper_unverified";

		if (data.method === "sms") {
			const otpOutcome = await verifyOtpCodeDetailed(
				planId,
				data.code,
				organizationId,
				planToLock.patientId,
				executor,
			);
			if (!otpOutcome.ok) {
				return {
					kind:
						otpOutcome.reason === "attempts_exceeded"
							? ("attempts_exceeded" as const)
							: ("invalid_code" as const),
				};
			}
			verifiedByOtp = true;
			verificationLevel = "verified_sms_otp";
		} else if (data.method === "qr_touch") {
			if (data.code?.trim()) {
				const otpOutcome = await verifyOtpCodeDetailed(
					planId,
					data.code,
					organizationId,
					planToLock.patientId,
					executor,
				);
				if (!otpOutcome.ok) {
					return {
						kind:
							otpOutcome.reason === "attempts_exceeded"
								? ("attempts_exceeded" as const)
								: ("invalid_code" as const),
					};
				}
				verifiedByOtp = true;
				verificationLevel = "verified_qr_otp";
			} else if (trimmedSignatureBase64.length >= 16) {
				verifiedByOtp = false;
				verificationLevel = "unverified_touch_capture";
			} else {
				return { kind: "proof_required" as const };
			}
		} else {
			verifiedByOtp = false;
			verificationLevel =
				trimmedSignatureBase64.length >= 16
					? "paper_scan_attached"
					: "paper_unverified";
		}

		const [patientRow] = await executor
			.select({ id: patients.id, fullName: patients.fullName, phone: patients.phone })
			.from(patients)
			.where(and(eq(patients.id, planToLock.patientId), eq(patients.organizationId, organizationId)))
			.limit(1);
		const loadedItems = await executor
			.select()
			.from(treatmentPlanItemsNew)
			.where(
				and(
					eq(treatmentPlanItemsNew.planId, planId),
					eq(treatmentPlanItemsNew.organizationId, organizationId),
				),
			);
		const loadedStages = await executor
			.select()
			.from(treatmentPlanStages)
			.where(
				and(
					eq(treatmentPlanStages.planId, planId),
					eq(treatmentPlanStages.organizationId, organizationId),
				),
			);

		const patientFullName = data.signerName?.trim() || patientRow?.fullName?.trim() || "";
		const targetPhone = data.phone || patientRow?.phone || "";

		// Юридическая чистота ПЭП 63-ФЗ: полный канонический снимок под блокировкой FOR UPDATE
		const canonicalPlanSnapshot = {
			planId: planToLock.id,
			patientId: planToLock.patientId,
			organizationId,
			name: planToLock.name,
			diagnosisIcd10: planToLock.diagnosisIcd10 ?? null,
			priceFreezePolicy: planToLock.priceFreezePolicy ?? "standard_30_days",
			discountMode: planToLock.discountMode ?? "plan_fixed",
			totalPriceKopecks: planToLock.totalPriceKopecks != null ? String(planToLock.totalPriceKopecks) : null,
			planDiscountKopecks: planToLock.planDiscountKopecks != null ? String(planToLock.planDiscountKopecks) : null,
			totalPriceRub: kopecksToRubles(
				requireSafeKopecksNumber(
					planToLock.totalPriceKopecks,
					"treatment_plans.total_price_kopecks",
				),
			),
			signerName: patientFullName,
			signerPhone: targetPhone,
			stages: loadedStages
				.map((s) => ({
					stageOrder: s.stageOrder,
					stageName: s.stageName,
					completionPercentage: s.completionPercentage,
				}))
				.sort((a, b) => a.stageOrder - b.stageOrder),
			items: loadedItems
				.map((it) => ({
					id: it.id,
					toothNumber: it.toothNumber,
					phase: it.phase,
					priceId: it.priceId,
					name: it.name,
					quantity: it.quantity,
					priceKopecks: it.priceKopecks != null ? String(it.priceKopecks) : null,
					discountKopecks: it.discountKopecks != null ? String(it.discountKopecks) : null,
				}))
				.sort((a, b) => (a.phase - b.phase) || (a.toothNumber || 0) - (b.toothNumber || 0) || a.id.localeCompare(b.id)),
		};

		const documentHash = createHash("sha256").update(JSON.stringify(canonicalPlanSnapshot)).digest("hex");
		const pepRecord = {
			method: pepMethodKey,
			signedAtIso: new Date().toISOString(),
			signerPhone: targetPhone,
			signerName: patientFullName,
			clientIp: request.ip?.trim() || null,
			userAgent: request.headers["user-agent"] || "",
			documentHash,
			signatureBase64: trimmedSignatureBase64 || null,
			verified: verifiedByOtp,
			verificationLevel,
		};

		const [updated] = await executor
			.update(treatmentPlans)
			.set({
				patientSignature: JSON.stringify(pepRecord),
				status: "Approved",
				approvedAt: planToLock.approvedAt ?? new Date(),
				updatedAt: new Date(),
			})
			.where(and(eq(treatmentPlans.id, planId), eq(treatmentPlans.organizationId, organizationId)))
			.returning();

		let invoice: CreatedInvoiceSummary | null = null;
		if (updated) {
			await executor
				.update(treatmentItems)
				.set({ status: "approved", treatmentPlanId: planId })
				.where(
					and(
						eq(treatmentItems.organizationId, organizationId),
						eq(treatmentItems.patientId, planToLock.patientId),
						eq(treatmentItems.status, "proposed"),
						or(
							eq(treatmentItems.treatmentPlanId, planId),
							sql`${treatmentItems.treatmentPlanItemId} IN (SELECT id FROM treatment_plan_items_new WHERE plan_id = ${planId} AND organization_id = ${organizationId})`,
						),
					),
				);

			await cancelRejectedPlanTierLedgerItems(executor, {
				organizationId,
				patientId: planToLock.patientId,
				approvedPlanId: planId,
				planGroupId: planToLock.planGroupId,
			});

			invoice = await createInvoiceForApprovedPlan(executor, {
				organizationId,
				patientId: planToLock.patientId,
				planId,
				planName: updated.name || planToLock.name || "Комплексный план лечения",
				planTotalPriceRub: kopecksToRubles(
					requireSafeKopecksNumber(
						updated.totalPriceKopecks ?? planToLock.totalPriceKopecks,
						"treatment_plans.total_price_kopecks",
					),
				),
				discountMode: updated.discountMode || planToLock.discountMode,
				planDiscountPercent: updated.planDiscountPercent
					? Number(updated.planDiscountPercent)
					: (planToLock.planDiscountPercent ? Number(planToLock.planDiscountPercent) : 0),
				planDiscountRub: kopecksToRubles(
					requireSafeKopecksNumber(
						updated.planDiscountKopecks ?? planToLock.planDiscountKopecks,
						"treatment_plans.plan_discount_kopecks",
					),
				),
				planDiscountKopecks: updated.planDiscountKopecks != null ? BigInt(updated.planDiscountKopecks) : (planToLock.planDiscountKopecks != null ? BigInt(planToLock.planDiscountKopecks) : null),
				totalPriceKopecks: updated.totalPriceKopecks != null ? BigInt(updated.totalPriceKopecks) : (planToLock.totalPriceKopecks != null ? BigInt(planToLock.totalPriceKopecks) : null),
			});

			const actorUserId = await resolveVerifiedActorUserId(
				executor,
				organizationId,
				actorUserIdParam,
				request,
			);

			const auditReason = verifiedByOtp
				? `План лечения «${planToLock.name}» утверждён и подтверждён одноразовым кодом ПЭП (${pepMethodKey})`
				: pepMethodKey === "pep_qr_touch"
					? `План лечения «${planToLock.name}» утверждён по снимку касания QR (без проверки одноразового кода)`
					: `План лечения «${planToLock.name}» утверждён на бумажном носителе (${verificationLevel === "paper_scan_attached" ? "вложение прикреплено" : "без вложения"}, без криптопроверки ПЭП)`;

			await executor.insert(auditEvents).values({
				organizationId,
				actorUserId,
				entityType: "treatment_plan",
				entityId: planId,
				action: "TREATMENT_PLAN_SIGNED_PEP",
				reason: auditReason,
			});
		}

		const targetPatientId = planToLock.patientId;
		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(organizationId, {
				type: "TREATMENT_PLAN_PEP_SIGNED",
				payload: { planId, patientId: targetPatientId, signature: pepRecord },
			});
			if (invoice) {
				try {
					wsBroker.broadcastToOrganization(organizationId, {
						type: "INVOICE_CREATED",
						payload: {
							invoiceId: invoice.id,
							invoiceNumber: invoice.invoiceNumber,
							patientId: targetPatientId,
							patientName: invoice.patientName,
							totalAmountRub: invoice.totalAmountRub,
							status: "draft",
						},
					});
				} catch (wsErr) {
					request.log.warn({ err: wsErr }, "WebSocket broadcast failed for INVOICE_CREATED from plan PEP signing");
				}
			}
		});

		return {
			kind: "ok" as const,
			signedPlan: updated,
			createdInvoice: invoice,
			patientId: targetPatientId,
			pepRecord,
			documentHash,
		};
	};

	const txResult = tx ? await runSign(tx) : await withTenantWriteCtx(organizationId, runSign);

	if (txResult.kind === "not_found") {
		throw new TreatmentPlanRouteError(
			404,
			"TreatmentPlanNotFound",
			"План лечения не найден.",
		);
	}
	// OTP attempts_exceeded / invalid_code MUST commit so portal_otp_codes.attempt_count persists (anti-brute-force).
	if (txResult.kind === "attempts_exceeded") {
		return reply.code(429).send({
			error: "OtpAttemptsExceeded",
			message: "Превышено допустимое число попыток ввода СМС-кода. Запросите новый код.",
		});
	}
	if (txResult.kind === "proof_required") {
		return reply.code(400).send({
			error: "SignatureProofRequired",
			message: "Для подтверждения через QR укажите одноразовый код или подпись пациента.",
		});
	}
	if (txResult.kind === "invalid_code") {
		return reply.code(400).send({
			error: "InvalidVerificationCode",
			message: "Неверный код подтверждения СМС или срок его действия истек.",
		});
	}

	const { signedPlan, createdInvoice, pepRecord, documentHash } = txResult;

	return reply.code(200).send({
		success: true,
		signed: true,
		treatmentPlan: signedPlan,
		signature: pepRecord,
		documentHash,
		invoice: createdInvoice,
		createdInvoice,
	});
}
