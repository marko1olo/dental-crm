import { and, eq, isNull } from "drizzle-orm";
import type { TenantMutationContext } from "../../core/routeFactories.js";
import { electronicPrescriptionItems, electronicPrescriptions } from "../../db/schema.js";
import { toPlainRecord } from "../../lib/safeHttpJson.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { signUkepBodySchema } from "./prescriptionSchemas.js";
import { computePrescriptionCanonicalSha256, validateUkepSignaturePayload } from "./prescriptionUkepValidator.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 7. POST /api/prescriptions/:id/sign-ukep
 * Apply Doctor Electronic Digital Signature (УКЭП)
 */
export async function handleSignUkepPrescription({
	tx,
	organizationId: orgId,
	principal,
	request,
	reply,
}: TenantMutationContext) {
	const staffRole = principal.role ?? null;
	const evalAccess = evaluateClinicalAccess(staffRole);
	if (!evalAccess.hasClinicalAccess) {
		return reply.code(403).send({
			error: "PermissionDenied",
			permission: "clinical.prescription.sign_ukep",
			role: staffRole,
			message: "Подписание электронных рецептов УКЭП ограничено: требуются права врача.",
		});
	}

	const rawParams = request.params;
	const id =
		typeof rawParams === "object" && rawParams !== null && "id" in rawParams && typeof rawParams.id === "string"
			? rawParams.id
			: "";
	if (!UUID_PATTERN.test(id)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор рецепта (ожидается формат UUID).",
		});
	}

	const parsedBody = signUkepBodySchema.safeParse(request.body);
	if (!parsedBody.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "pkcs7Signature обязательна для подписания УКЭП.",
			details: parsedBody.error.format(),
		});
	}

	// [S68-01 P0] Рецепт загружается ДО проверки подписи: эталонный канонический
	// хэш документа вычисляется на сервере и передаётся в верификатор УКЭП.
	// Без привязки к хэшу документа проверка подписи fail-closed (MissingExpectedDigest).
	const [doc] = await tx
		.select()
		.from(electronicPrescriptions)
		.where(and(eq(electronicPrescriptions.id, id), eq(electronicPrescriptions.organizationId, orgId)))
		.limit(1);

	if (!doc) {
		return reply.code(404).send({ error: "PrescriptionNotFound", message: "Рецепт не найден." });
	}
	if (doc.status === "cancelled") {
		return reply.code(409).send({ error: "Conflict", message: "Подписание УКЭП невозможно: рецепт аннулирован." });
	}
	if (doc.cryptoSignaturePkcs7) {
		return reply.code(409).send({ error: "AlreadySigned", message: "Рецепт уже подписан УКЭП врача." });
	}

	const prescriptionItems = await tx
		.select()
		.from(electronicPrescriptionItems)
		.where(
			and(
				eq(electronicPrescriptionItems.prescriptionId, id),
				eq(electronicPrescriptionItems.organizationId, orgId),
			),
		);

	const expectedCanonicalSha256 = computePrescriptionCanonicalSha256(doc, prescriptionItems);

	const validation = validateUkepSignaturePayload(parsedBody.data, expectedCanonicalSha256);
	if (!validation.valid) {
		return reply.code(validation.statusCode ?? 400).send({
			error: validation.error,
			errorCode: validation.errorCode,
			message: validation.message,
		});
	}

	const currentSnapshot = toPlainRecord(doc.safetyAuditSnapshotJson);
	const [updatedFinal] = await tx
		.update(electronicPrescriptions)
		.set({
			cryptoSignaturePkcs7: parsedBody.data.pkcs7Signature,
			status: "signed",
			safetyAuditSnapshotJson: { ...currentSnapshot, ukepSignature: validation.meta },
			updatedAt: new Date(),
		})
		.where(and(eq(electronicPrescriptions.id, id), eq(electronicPrescriptions.organizationId, orgId), isNull(electronicPrescriptions.cryptoSignaturePkcs7)))
		.returning();

	if (!updatedFinal) {
		return reply.code(409).send({ error: "AlreadySigned", message: "Рецепт уже подписан УКЭП." });
	}

	return reply.send({ success: true, id: updatedFinal.id, status: updatedFinal.status, signedAt: new Date().toISOString() });
}
