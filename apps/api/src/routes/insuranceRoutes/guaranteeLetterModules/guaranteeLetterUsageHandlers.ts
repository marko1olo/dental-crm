import {
	formatKopecksToRub,
	kopecksToRubles,
	rublesToKopecks,
} from "@dental/shared";
import {
	getClinicTodayYmd,
	isExpiredInClinicTimeZone,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { defineTenantMutation } from "../../../core/routeFactories.js";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import type { TenantDb } from "../../../db/client.js";
import { withTenantWriteCtx } from "../../../db/rls.js";
import { dmsGuaranteeLetters } from "../../../db/schema.js";
import { FINANCE_CASHBOX_WRITE_PERMISSION } from "../../../security/financeWriteGuard.js";
import { requireVerifiedPrincipal } from "../../../security/unifiedAuthPerimeter.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { recordUsageBodySchema } from "../types.js";
import { isValidUuid, resolveDbKopecks } from "./guaranteeLetterFormatters.js";

const LETTER_USAGE_AUTH_OPTIONS = {
	requireStaffToken: true,
} as const;

const usageParamsSchema = z.object({
	letterId: z.string(),
});

function readStringHeader(value: string | string[] | undefined): string | undefined {
	if (typeof value === "string") return value;
	if (Array.isArray(value) && typeof value[0] === "string") return value[0];
	return undefined;
}

function readClientMutationId(body: unknown): string | undefined {
	if (typeof body !== "object" || body === null || !("clientMutationId" in body)) {
		return undefined;
	}
	return typeof body.clientMutationId === "string" ? body.clientMutationId : undefined;
}

async function executeRecordGuaranteeLetterUsage(
	tx: TenantDb,
	orgId: string,
	letterId: string,
	idempotencyKeyFromTx: string | null,
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<unknown> {
	const parsed = recordUsageBodySchema.safeParse(request.body);
	if (!parsed.success) {
		const msg = parsed.error.issues[0]?.message ?? "Укажите корректную сумму списания по ГП.";
		reply.code(400).send({
			error: "ValidationError",
			message: msg,
			details: parsed.error.issues,
		});
		return;
	}

	if (parsed.data.amountKopecks !== undefined && parsed.data.amountKopecks <= 0) {
		reply.code(400).send({
			error: "ValidationError",
			message: "Сумма операции по гарантийному письму должна быть больше 0 коп.",
		});
		return;
	}
	const amountKop =
		parsed.data.amountKopecks !== undefined
			? parsed.data.amountKopecks
			: rublesToKopecks(parsed.data.amountRub ?? 0);
	if (!Number.isSafeInteger(amountKop) || amountKop <= 0) {
		reply.code(400).send({
			error: "ValidationError",
			message: "Сумма операции по гарантийному письму должна быть больше 0 коп.",
		});
		return;
	}
	const amountKopBig = BigInt(amountKop);
	const amountRub = kopecksToRubles(amountKop);
	const isUrgentCare = Boolean(parsed.data.isEmergency || parsed.data.hasAcutePain || parsed.data.allowOverdraft);
	const isReleaseMode = parsed.data.action === "release";
	const strictLimitCheck = Boolean(parsed.data.strictLimitCheck);

	// Mandate 8zp/8bo: require Idempotency-Key even if called without global plugin in isolated tests
	const rawIdemKey =
		idempotencyKeyFromTx ??
		readStringHeader(request.headers["idempotency-key"]) ??
		readStringHeader(request.headers["x-idempotency-key"]) ??
		readClientMutationId(request.body);
	const idempotencyKey =
		typeof rawIdemKey === "string" && rawIdemKey.trim().length > 0
			? rawIdemKey.trim()
			: undefined;

	if (!idempotencyKey) {
		reply.code(400).send({
			error: "IdempotencyKeyRequired",
			message: "Заголовок Idempotency-Key (UUIDv7) обязателен для списания средств по гарантийному письму (Мандаты 8zp/8bo).",
		});
		return;
	}

	// Экстренный визит без ГП — честно не записываем списание в БД
	if (letterId === "emergency" || letterId === "emergency_pending_letter" || letterId === "none" || letterId === "acute-pain") {
		const emergencyPayload = {
			success: true,
			persisted: false,
			letterId,
			debitedAmountRub: 0,
			debitedAmountKopecks: 0,
			pendingAmountRub: amountRub,
			pendingAmountKopecks: amountKop,
			usedAmountRub: 0,
			usedAmountKopecks: 0,
			remainingCoverageRub: 0,
			remainingCoverageKopecks: 0,
			status: "pending_letter",
			warning: "Списание не проведено в базе: требуется досылка гарантийного письма ДМС",
			isEmergency: true,
		};

		reply.header("Idempotency-Key", idempotencyKey);
		reply.code(200).send(emergencyPayload);
		return emergencyPayload;
	}

	if (!isValidUuid(letterId)) {
		reply.code(400).send({
			error: "ValidationError",
			message: "Параметр letterId должен быть валидным UUID.",
		});
		return;
	}

	const [letter] = await tx
		.select()
		.from(dmsGuaranteeLetters)
		.where(
			and(
				eq(dmsGuaranteeLetters.id, letterId),
				eq(dmsGuaranteeLetters.organizationId, orgId),
			),
		)
		.orderBy(asc(dmsGuaranteeLetters.id))
		.for("update")
		.limit(1);

	if (!letter) {
		if (isUrgentCare) {
			reply.header("Idempotency-Key", idempotencyKey);
			const payload = {
				success: true,
				persisted: false,
				letterId,
				debitedAmountRub: 0,
				debitedAmountKopecks: 0,
				pendingAmountRub: amountRub,
				pendingAmountKopecks: amountKop,
				usedAmountRub: 0,
				usedAmountKopecks: 0,
				remainingCoverageRub: 0,
				remainingCoverageKopecks: 0,
				status: "pending_letter",
				warning: "Списание не проведено в базе: требуется досылка гарантийного письма ДМС",
				isEmergency: true,
			};
			reply.code(200).send(payload);
			return payload;
		}
		reply.code(404).send({
			error: "LetterNotFound",
			message: "Гарантийное письмо ДМС не найдено в вашей клинике.",
		});
		return;
	}

	const existingUsedKopBig = BigInt(letter.usedAmountKopecks ?? 0n);
	const existingUsedKop = resolveDbKopecks(letter.usedAmountKopecks, null);
	const maxCoverageKopBig = BigInt(letter.maxCoverageKopecks ?? 0n);
	const maxCoverageKop = resolveDbKopecks(letter.maxCoverageKopecks, null);
	const clinicTz = resolveClinicTimeZone(await clinicTimeZone(orgId, tx));

	if (isReleaseMode) {
		// Until DDL 0365+ adds dms_usage_ledger for per-invoice release attribution,
		// enforce fail-closed guards against cancelled letters, empty usage, and over-release.
		if (letter.status === "cancelled") {
			reply.code(409).send({
				error: "LetterCancelled",
				message: "Нельзя возвращать лимит по аннулированному гарантийному письму.",
			});
			return;
		}
		if (existingUsedKopBig <= 0n) {
			reply.code(409).send({
				error: "NoUsedCoverageToRelease",
				message: "По гарантийному письму нет списанного лимита для возврата.",
			});
			return;
		}
		if (amountKopBig > existingUsedKopBig) {
			reply.code(409).send({
				error: "ReleaseExceedsUsedCoverage",
				message: `Сумма возврата (${formatKopecksToRub(amountKopBig)}) превышает списанный лимит (${formatKopecksToRub(existingUsedKopBig)}).`,
				details: {
					usedAmountKopecks: requireSafeKopecksNumber(existingUsedKopBig, "usedAmountKopecks"),
					requestedKopecks: amountKop,
				},
			});
			return;
		}

		const nextUsedKopBig = existingUsedKopBig - amountKopBig;
		const actuallyReleasedKopBig = amountKopBig;
		const remainingAfterBig =
			maxCoverageKopBig > nextUsedKopBig ? maxCoverageKopBig - nextUsedKopBig : 0n;
		const isLetterExpired = Boolean(
			letter.validUntil && isExpiredInClinicTimeZone(letter.validUntil, clinicTz),
		);
		let nextStatus = letter.status;
		if (
			letter.status === "exhausted" &&
			(maxCoverageKopBig <= 0n || nextUsedKopBig < maxCoverageKopBig)
		) {
			nextStatus = isLetterExpired ? "expired" : "active";
		}

		const [updated] = await tx
			.update(dmsGuaranteeLetters)
			.set({
				usedAmountKopecks: nextUsedKopBig,
				status: nextStatus,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(dmsGuaranteeLetters.id, letterId),
					eq(dmsGuaranteeLetters.organizationId, orgId),
				),
			)
			.returning();

		if (!updated) {
			reply.code(404).send({
				error: "guarantee_letter_not_found",
				message: "Гарантийное письмо не найдено в транзакции",
			});
			return;
		}

		const releasedKopNum = requireSafeKopecksNumber(actuallyReleasedKopBig, "releasedAmountKopecks");
		const nextUsedKopNum = requireSafeKopecksNumber(nextUsedKopBig, "usedAmountKopecks");
		const remainingKopNum = requireSafeKopecksNumber(remainingAfterBig, "remainingCoverageKopecks");
		reply.header("Idempotency-Key", idempotencyKey);
		const payload = {
			success: true,
			persisted: true,
			action: "release",
			letterId: updated.id,
			releasedAmountRub: kopecksToRubles(releasedKopNum),
			releasedAmountKopecks: releasedKopNum,
			usedAmountRub: kopecksToRubles(nextUsedKopNum),
			usedAmountKopecks: nextUsedKopNum,
			remainingCoverageRub: kopecksToRubles(remainingKopNum),
			remainingCoverageKopecks: remainingKopNum,
			status: updated.status,
		};
		reply.code(200).send(payload);
		return payload;
	}

	if (letter.status === "cancelled") {
		if (isUrgentCare) {
			reply.header("Idempotency-Key", idempotencyKey);
			const payload = {
				success: true,
				persisted: false,
				letterId: letter.id,
				debitedAmountRub: 0,
				debitedAmountKopecks: 0,
				pendingAmountRub: amountRub,
				pendingAmountKopecks: amountKop,
				usedAmountRub: kopecksToRubles(existingUsedKop),
				usedAmountKopecks: existingUsedKop,
				remainingCoverageRub: 0,
				remainingCoverageKopecks: 0,
				status: letter.status,
				warning: "Списание не проведено в базе: письмо аннулировано, требуется новое гарантийное письмо ДМС",
				isEmergency: true,
			};
			reply.code(200).send(payload);
			return payload;
		}
		reply.code(400).send({
			error: "LetterCancelled",
			message: "Гарантийное письмо аннулировано и не может быть использовано для списания.",
		});
		return;
	}

	const todayIso = getClinicTodayYmd(clinicTz);
	if (letter.validFrom && letter.validFrom > todayIso) {
		if (isUrgentCare) {
			reply.header("Idempotency-Key", idempotencyKey);
			const payload = {
				success: true,
				persisted: false,
				letterId: letter.id,
				debitedAmountRub: 0,
				debitedAmountKopecks: 0,
				pendingAmountRub: amountRub,
				pendingAmountKopecks: amountKop,
				usedAmountRub: kopecksToRubles(existingUsedKop),
				usedAmountKopecks: existingUsedKop,
				remainingCoverageRub: 0,
				remainingCoverageKopecks: 0,
				status: letter.status,
				warning: "Списание не проведено в базе: срок действия письма ещё не начался",
				isEmergency: true,
			};
			reply.code(200).send(payload);
			return payload;
		}
		reply.code(400).send({
			error: "LetterNotYetValid",
			message: `Срок действия гарантийного письма ещё не наступил (${letter.validFrom}).`,
		});
		return;
	}

	if (
		letter.status === "expired" ||
		(letter.validUntil && isExpiredInClinicTimeZone(letter.validUntil, clinicTz))
	) {
		if (isUrgentCare) {
			reply.header("Idempotency-Key", idempotencyKey);
			const payload = {
				success: true,
				persisted: false,
				letterId: letter.id,
				debitedAmountRub: 0,
				debitedAmountKopecks: 0,
				pendingAmountRub: amountRub,
				pendingAmountKopecks: amountKop,
				usedAmountRub: kopecksToRubles(existingUsedKop),
				usedAmountKopecks: existingUsedKop,
				remainingCoverageRub: 0,
				remainingCoverageKopecks: 0,
				status: letter.status,
				warning: "Списание не проведено в базе: срок действия письма истёк, требуется досылка нового ГП",
				isEmergency: true,
			};
			reply.code(200).send(payload);
			return payload;
		}
		reply.code(400).send({
			error: "LetterExpired",
			message: `Срок действия гарантийного письма истёк (${letter.validUntil}).`,
		});
		return;
	}

	const currentUsedKop = existingUsedKop;
	const remainingBeforeKop = Math.max(0, maxCoverageKop - currentUsedKop);

	if (letter.status === "exhausted" || remainingBeforeKop <= 0) {
		if (isUrgentCare) {
			// При острой боли превышение лимита не блокирует приём
			const newUsedAmountKop = currentUsedKop + amountKop;
			const newUsedAmount = kopecksToRubles(newUsedAmountKop);
			const [updated] = await tx
				.update(dmsGuaranteeLetters)
				.set({
					usedAmountKopecks: existingUsedKopBig + amountKopBig,
					status: "exhausted",
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(dmsGuaranteeLetters.id, letterId),
						eq(dmsGuaranteeLetters.organizationId, orgId),
					),
				)
				.returning();

			if (!updated) {
				reply.code(404).send({
					error: "guarantee_letter_not_found",
					message: "Гарантийное письмо не найдено в транзакции",
				});
				return;
			}

			reply.header("Idempotency-Key", idempotencyKey);
			const payload = {
				success: true,
				persisted: true,
				letterId: updated.id,
				debitedAmountRub: amountRub,
				debitedAmountKopecks: amountKop,
				usedAmountRub: newUsedAmount,
				usedAmountKopecks: newUsedAmountKop,
				remainingCoverageRub: 0,
				remainingCoverageKopecks: 0,
				status: updated.status,
				warning: "Требуется досылка гарантийного письма ДМС",
				isEmergency: true,
			};
			reply.code(200).send(payload);
			return payload;
		}

		if (strictLimitCheck) {
			reply.code(409).send({
				error: "InsufficientDmsCoverage",
				message: `Лимит гарантийного письма «${letter.letterNumber}» исчерпан. Остаток: ${formatKopecksToRub(0n)}, запрошено: ${formatKopecksToRub(amountKopBig)}.`,
				details: {
					remainingCoverageKopecks: 0,
					requestedKopecks: amountKop,
				},
			});
			return;
		}

		// Если лимит ГП исчерпан, возвращаем 200 с переносом всей суммы в сооплату пациента (без записи в БД)
		reply.header("Idempotency-Key", idempotencyKey);
		const payload = {
			success: true,
			persisted: false,
			letterId: letter.id,
			debitedAmountRub: 0,
			debitedAmountKopecks: 0,
			debitedDmsKopecks: 0,
			patientCoPayRub: amountRub,
			patientCoPayKopecks: amountKop,
			usedAmountRub: kopecksToRubles(currentUsedKop),
			usedAmountKopecks: currentUsedKop,
			remainingCoverageRub: 0,
			remainingCoverageKopecks: 0,
			status: "exhausted",
			warning: "Лимит гарантийного письма исчерпан. Сумма перенесена в сооплату пациента.",
		};
		reply.code(200).send(payload);
		return payload;
	}

	if (amountKop > remainingBeforeKop) {
		if (strictLimitCheck) {
			reply.code(409).send({
				error: "InsufficientDmsCoverage",
				message: `Недостаточно лимита по гарантийному письму «${letter.letterNumber}». Остаток: ${formatKopecksToRub(remainingBeforeKop)}, запрошено: ${formatKopecksToRub(amountKopBig)}.`,
				details: {
					remainingCoverageKopecks: remainingBeforeKop,
					requestedKopecks: amountKop,
				},
			});
			return;
		}

		// Автономия врача: списываем доступный остаток на СК, остальное — в сооплату пациента
		const debitedDmsKop = remainingBeforeKop;
		const patientCoPayKop = amountKop - remainingBeforeKop;
		const newUsedAmountKop = currentUsedKop + debitedDmsKop;
		const newUsedAmount = kopecksToRubles(newUsedAmountKop);

		const [updated] = await tx
			.update(dmsGuaranteeLetters)
			.set({
				usedAmountKopecks: existingUsedKopBig + BigInt(debitedDmsKop),
				status: "exhausted",
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(dmsGuaranteeLetters.id, letterId),
					eq(dmsGuaranteeLetters.organizationId, orgId),
				),
			)
			.returning();

		if (!updated) {
			reply.code(404).send({
				error: "guarantee_letter_not_found",
				message: "Гарантийное письмо не найдено в транзакции",
			});
			return;
		}

		reply.header("Idempotency-Key", idempotencyKey);
		const payload = {
			success: true,
			persisted: true,
			letterId: updated.id,
			debitedAmountRub: kopecksToRubles(debitedDmsKop),
			debitedAmountKopecks: debitedDmsKop,
			debitedDmsKopecks: debitedDmsKop,
			patientCoPayRub: kopecksToRubles(patientCoPayKop),
			patientCoPayKopecks: patientCoPayKop,
			usedAmountRub: newUsedAmount,
			usedAmountKopecks: newUsedAmountKop,
			remainingCoverageRub: 0,
			remainingCoverageKopecks: 0,
			status: "exhausted",
			warning: "Лимит гарантийного письма исчерпан. Оставшаяся сумма перенесена в сооплату пациента.",
		};
		reply.code(200).send(payload);
		return payload;
	}

	const newUsedAmountKop = currentUsedKop + amountKop;
	const newUsedAmount = kopecksToRubles(newUsedAmountKop);
	let newStatus = letter.status;
	if (newUsedAmountKop >= maxCoverageKop) {
		newStatus = "exhausted";
	}

	const [updated] = await tx
		.update(dmsGuaranteeLetters)
		.set({
			usedAmountKopecks: existingUsedKopBig + amountKopBig,
			status: newStatus,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(dmsGuaranteeLetters.id, letterId),
				eq(dmsGuaranteeLetters.organizationId, orgId),
			),
		)
		.returning();

	if (!updated) {
		reply.code(404).send({
			error: "guarantee_letter_not_found",
			message: "Гарантийное письмо не найдено в транзакции",
		});
		return;
	}

	const remainingCoverageKop = Math.max(0, maxCoverageKop - newUsedAmountKop);

	reply.header("Idempotency-Key", idempotencyKey);
	const payload = {
		success: true,
		persisted: true,
		letterId: updated.id,
		debitedAmountRub: amountRub,
		debitedAmountKopecks: amountKop,
		usedAmountRub: newUsedAmount,
		usedAmountKopecks: newUsedAmountKop,
		remainingCoverageRub: kopecksToRubles(remainingCoverageKop),
		remainingCoverageKopecks: remainingCoverageKop,
		status: updated.status,
	};
	reply.code(200).send(payload);
	return payload;
}

export async function handleRecordGuaranteeLetterUsage(
	request: FastifyRequest<{ Params: { letterId: string } }>,
	reply: FastifyReply,
) {
	const principal = await requireVerifiedPrincipal(
		request,
		reply,
		FINANCE_CASHBOX_WRITE_PERMISSION,
		LETTER_USAGE_AUTH_OPTIONS,
	);
	if (!principal) return reply;
	await withTenantWriteCtx(principal.organizationId, (tx) =>
		executeRecordGuaranteeLetterUsage(
			tx,
			principal.organizationId,
			request.params.letterId,
			null,
			request,
			reply,
		),
	);
	return reply;
}

export function registerGuaranteeLetterUsageRoutes(app: FastifyInstance) {
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/insurance/guarantee-letters/:letterId/record-usage",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: LETTER_USAGE_AUTH_OPTIONS,
		idempotency: "required_header",
		paramsSchema: usageParamsSchema,
		execute: async ({ tx, organizationId, idempotencyKey, params, request, reply }) =>
			executeRecordGuaranteeLetterUsage(
				tx,
				organizationId,
				params.letterId,
				idempotencyKey,
				request,
				reply,
			),
	});
}
