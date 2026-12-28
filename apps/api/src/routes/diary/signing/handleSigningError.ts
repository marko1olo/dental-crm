import type { FastifyReply } from "fastify";
import { and, eq } from "drizzle-orm";
import { type TenantDb, withTenantReadCtx } from "../../../db/rls.js";
import { visitDiaries } from "../../../db/schema.js";
import { DiarySigningError } from "../../../services/clinical/DiarySigningCeremonyService.js";

/**
 * Sends a safe HTTP 500 response when a diary write returned no row,
 * keeping error internals out of the client payload.
 */
export async function sendDiaryNotSavedReply(reply: FastifyReply): Promise<boolean> {
	await reply.code(500).send({
		error: "DiaryNotSaved",
		message: "Дневник приёма не сохранился на сервере. Набранный текст остаётся на экране — повторите сохранение или подписание.",
	});
	return true;
}

/**
 * Maps `DiarySigningError` to an HTTP response strictly AFTER transaction rollback
 * (via `defineTenantMutation`'s `onHandlerError` hook). Returns `false` for all other
 * errors so Fastify's sanitized error handler handles them without leaking SQL details.
 */
export async function handleDiarySigningError(
	err: unknown,
	diaryId: string,
	orgId: string,
	reply: FastifyReply,
): Promise<boolean> {
	if (!(err instanceof DiarySigningError)) {
		return false;
	}

	if (err.code === "AlreadyLocked") {
		const queryLocked = (tx: TenantDb) =>
			tx
				.select({
					diaryHash: visitDiaries.diaryHash,
					lockedAt: visitDiaries.lockedAt,
				})
				.from(visitDiaries)
				.where(and(eq(visitDiaries.id, diaryId), eq(visitDiaries.organizationId, orgId)))
				.limit(1);
		const [lockedRow] = await withTenantReadCtx(orgId, queryLocked);
		await reply.code(409).send({
			error: "AlreadyLocked",
			hash: lockedRow?.diaryHash ?? null,
			lockedAt:
				lockedRow?.lockedAt instanceof Date
					? lockedRow.lockedAt.toISOString()
					: typeof lockedRow?.lockedAt === "string"
						? lockedRow.lockedAt
						: null,
			message: err.message,
		});
		return true;
	}

	if (err.code === "NotFound") {
		await reply.code(404).send({ error: "NotFound", message: err.message });
		return true;
	}
	if (err.code === "NotSaved") {
		return sendDiaryNotSavedReply(reply);
	}
	if (err.code === "PinRejected") {
		await reply.code(403).send({ error: "PinRejected", message: err.message });
		return true;
	}
	if (
		err.code === "Icd10Required" ||
		err.code === "Icd10Invalid" ||
		err.code === "SoapIncomplete" ||
		err.code === "ToothRequired" ||
		err.code === "ToothInvalid" ||
		err.code === "PepDoctorForbidden"
	) {
		await reply.code(422).send({ error: err.code, message: err.message });
		return true;
	}
	await reply.code(400).send({ error: "TransactionFailed", message: err.message });
	return true;
}
