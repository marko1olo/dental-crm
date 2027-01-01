import { isValidUuid } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { type TenantDb, withSavepoint, withTenantWriteCtx } from "../../../db/rls.js";
import * as schema from "../../../db/schema.js";
import {
	PEP_OTP_MAX_ATTEMPTS,
	issuePepSmsOtpInTx,
	normalizeOtpPhone,
	type VerifyPepOtpOutcome,
	verifyPepOtpInTx,
} from "../../documents/pepOtpCore.js";

export async function handleOtpRequest(
	planId: string,
	targetPhone: string,
	request: FastifyRequest,
	reply: FastifyReply,
	organizationId?: string,
	patientId?: string,
	executor?: TenantDb,
) {
	if (!organizationId || !patientId) {
		return reply.code(400).send({
			success: false,
			error: "InvalidOtpContext",
			message: "Не удалось определить организацию или пациента для отправки кода ПЭП.",
		});
	}

	const cleanPhone = normalizeOtpPhone(targetPhone);
	if (cleanPhone.replace(/\D/g, "").length < 6) {
		return reply.code(400).send({
			success: false,
			error: "ValidationError",
			message: "Для отправки одноразового кода ПЭП укажите корректный номер телефона пациента.",
		});
	}

	try {
		const runOtpWrite = async (tx: TenantDb) => {
			let resolvedClinicId: string | undefined;
			const [patientRow] = await tx
				.select({ homeClinicId: schema.patients.homeClinicId })
				.from(schema.patients)
				.where(
					and(
						eq(schema.patients.id, patientId),
						eq(schema.patients.organizationId, organizationId),
					),
				)
				.limit(1);
			if (patientRow?.homeClinicId) {
				resolvedClinicId = patientRow.homeClinicId;
			}

			return issuePepSmsOtpInTx({
				tx,
				organizationId,
				patientId,
				phone: cleanPhone,
				clinicId: resolvedClinicId,
				dedupeScopeKey: planId,
				targetEntityType: "treatment_plan",
				targetEntityId: planId,
				purpose: "pep_sign_treatment_plan",
				enforceCooldown: true,
				smsBody: (otpCode) =>
					`Код подтверждения плана лечения DENTE: ${otpCode}. Действителен 10 минут.`,
			});
		};

		const result = executor
			? await withSavepoint(executor, runOtpWrite)
			: await withTenantWriteCtx(organizationId, runOtpWrite);

		if (result.status === "rate_limited") {
			return reply.code(429).send({
				success: false,
				error: "RateLimitExceeded",
				message: `Повторная отправка кода возможна через ${result.retryAfterSec} сек.`,
				cooldownSeconds: result.retryAfterSec,
			});
		}

		request.log.info(
			{ planId, phone: result.maskedPhone, outboxId: result.outboxId },
			"[PEP-SMS] Сгенерирован проверочный код ПЭП и поставлен в communication_outbox",
		);

		return reply.code(200).send({
			success: true,
			smsSent: false,
			deliveryStatus: result.deliveryStatus,
			timeoutSeconds: 60,
			targetPhone: result.maskedPhone,
			message: "Проверочный код ПЭП поставлен в очередь отправки на номер пациента.",
		});
	} catch (dbErr) {
		request.log.error(
			{ err: dbErr },
			"[PEP-SMS] Ошибка записи OTP кода в portal_otp_codes / communication_outbox",
		);
		return reply.code(503).send({
			success: false,
			error: "OtpPersistenceUnavailable",
			message: "Не удалось сформировать и отправить код подтверждения ПЭП. Повторите позже.",
		});
	}
}

export async function verifyOtpCodeDetailed(
	planId: string,
	code: string | undefined,
	organizationId?: string,
	patientId?: string,
	executor?: TenantDb,
): Promise<VerifyPepOtpOutcome> {
	const enteredCode = (code ?? "").trim();
	if (!enteredCode || !organizationId || !patientId) {
		return {
			ok: false,
			reason: "not_found",
			attemptCount: 0,
			maxAttempts: PEP_OTP_MAX_ATTEMPTS,
		};
	}

	const validPlanUuid = planId && isValidUuid(planId) ? planId : undefined;
	const runVerify = (tx: TenantDb) =>
		verifyPepOtpInTx({
			tx,
			organizationId,
			patientId,
			enteredCode,
			targetEntityType: validPlanUuid ? "treatment_plan" : "portal_consent",
			targetEntityId: validPlanUuid,
			consume: true,
		});

	return executor
		? await runVerify(executor)
		: await withTenantWriteCtx(organizationId, runVerify);
}

export async function verifyOtpCode(
	planId: string,
	code: string | undefined,
	organizationId?: string,
	patientId?: string,
	executor?: TenantDb,
): Promise<boolean> {
	const outcome = await verifyOtpCodeDetailed(
		planId,
		code,
		organizationId,
		patientId,
		executor,
	);
	return outcome.ok;
}
