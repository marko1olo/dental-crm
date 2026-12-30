import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantTxRunner } from "../../../core/routeFactories.js";
import { type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import { warrantyCertificates } from "../../../db/schema.js";
import { publicApiErrorMessage } from "../../../serverModules/lifecycleHooks.js";
import { auditMedicalAccessFromRequest } from "../../../security/medicalAuditTrail.js";
import { extractIdempotencyKey, isValidUuid } from "../../../utils/httpIdempotency.js";
import {
	buildWarrantyPassportSnapshotInTx,
	resolvePassportRequestParams,
} from "./warrantyPassportHandler.js";

export class WarrantyCertificateConflictError extends Error {
	constructor() {
		super("CertificateNumberConflict");
		this.name = "WarrantyCertificateConflictError";
	}
}

/**
 * POST /api/lab/orders/:id/warranty-passport
 * Идемпотентная регистрация гарантийного сертификата в PG18 в рамках единой write-транзакции.
 */
export async function handleIssueWarrantyPassport(
	request: FastifyRequest,
	reply: FastifyReply,
	ctx?: { organizationId?: string; tx?: TenantDb; runWriteTx?: TenantTxRunner },
) {
	const resolved = await resolvePassportRequestParams(
		request,
		reply,
		ctx?.organizationId,
		"clinical.write",
		"оформлении",
	);
	if (!resolved) return;
	const { orgId, id } = resolved;

	const rawIdempotencyKey = extractIdempotencyKey(request);
	if (rawIdempotencyKey && !isValidUuid(rawIdempotencyKey)) {
		return reply.code(400).send({
			error: "InvalidIdempotencyKey",
			message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7).",
		});
	}
	const idempotencyKey = rawIdempotencyKey ?? generateUuidV7();
	if (typeof reply.header === "function") {
		reply.header("Idempotency-Key", idempotencyKey);
	}

	const runIssueTx = async (tx: TenantDb) => {
		const snapshot = await buildWarrantyPassportSnapshotInTx(tx, orgId, id);
		if (snapshot.kind === "not_found" || snapshot.kind === "clinic_name_required") {
			return snapshot;
		}

		let certificateId = snapshot.existingCertificateId;
		if (
			!certificateId &&
			snapshot.patientId &&
			(!snapshot.isDraft || snapshot.isLockedInstalled || snapshot.completedAt)
		) {
			const [registered] = await tx
				.insert(warrantyCertificates)
				.values({
					organizationId: orgId,
					patientId: snapshot.patientId,
					visitId: snapshot.appointmentId || null,
					certificateNumber: snapshot.certificateNumber,
					status: "active",
					itemsJson: snapshot.itemsPayload,
					warrantyMonths: snapshot.generalTerms.warrantyMonths,
					serviceLifeMonths: snapshot.generalTerms.serviceLifeMonths,
					issuedAt: snapshot.fixationDateObj,
					expiresAt: snapshot.expirationDateObj,
					nextRecallDate: snapshot.nextRecallDateObj,
					integritySha256: snapshot.integritySha256,
					notes: `Гарантийный паспорт ортопедической конструкции ${snapshot.certificateNumber}. Наряд ЗТЛ: ${snapshot.formattedOrderNum}.`,
					createdAt: new Date(),
					updatedAt: new Date(),
				})
				.onConflictDoUpdate({
					target: [
						warrantyCertificates.organizationId,
						warrantyCertificates.certificateNumber,
					],
					set: {
						status: "active",
						itemsJson: snapshot.itemsPayload,
						warrantyMonths: snapshot.generalTerms.warrantyMonths,
						serviceLifeMonths: snapshot.generalTerms.serviceLifeMonths,
						expiresAt: snapshot.expirationDateObj,
						nextRecallDate: snapshot.nextRecallDateObj,
						integritySha256: snapshot.integritySha256,
						updatedAt: new Date(),
					},
					setWhere: eq(warrantyCertificates.patientId, snapshot.patientId),
				})
				.returning({ id: warrantyCertificates.id });
			if (!registered?.id) {
				throw new WarrantyCertificateConflictError();
			}
			certificateId = registered.id;
		}

		await auditMedicalAccessFromRequest(request, {
			organizationId: orgId,
			patientId: snapshot.patientId ?? undefined,
			action: "ISSUE_WARRANTY_PASSPORT",
			diagnosis: "Оформление гарантийного паспорта ортопедической конструкции (СтАР / Минздрав РФ)",
			metadata: { labOrderId: snapshot.orderId, toothFdi: snapshot.toothFdi },
			tx,
		});

		return {
			...snapshot,
			existingCertificateId: certificateId,
		};
	};

	try {
		const txResult = ctx?.tx
			? await runIssueTx(ctx.tx)
			: await (ctx?.runWriteTx ?? ((fn) => withTenantWriteCtx(orgId, fn)))(runIssueTx);

		if (txResult.kind === "not_found") {
			return reply.code(404).send({
				error: "LabOrderNotFound",
				message: "Заказ-наряд лаборатории не найден.",
			});
		}
		if (txResult.kind === "clinic_name_required") {
			return reply.code(409).send({
				error: "ClinicNameRequired",
				message: "Укажите наименование клиники в настройках организации.",
			});
		}

		return reply.send({
			success: true,
			hasCertificate: Boolean(txResult.existingCertificateId),
			certificateNumber: txResult.certificateNumber,
			certificateId: txResult.existingCertificateId,
			passport: txResult.passport,
			integritySha256: txResult.integritySha256,
		});
	} catch (err: unknown) {
		if (err instanceof WarrantyCertificateConflictError) {
			throw err;
		}
		request.log.error(
			{ err, id, orgId },
			"Failed to issue prosthetic warranty passport in handleIssueWarrantyPassport",
		);
		return reply.code(500).send({
			error: "DatabaseError",
			message: publicApiErrorMessage(err, 500),
		});
	}
}
