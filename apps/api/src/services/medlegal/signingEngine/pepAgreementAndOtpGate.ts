import type {
	CreatePepAgreementBody,
	OtpPurpose,
} from "@dental/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	communicationOutbox,
	patients,
	pepAgreements,
} from "../../../db/schema.js";
import { normalizeOtpPhone } from "../../../routes/documents/pepOtpCore.js";
import { MedLegalDomainError } from "./types.js";

function normalizePhoneE164(raw: string): string | null {
	const cleaned = normalizeOtpPhone(raw);
	const digits = cleaned.replace(/\D/g, "");
	if (digits.length < 10 || digits.length > 15) return null;
	return cleaned.startsWith("+") ? cleaned : `+${digits}`;
}

export function maskPhoneE164(phoneRaw: string): string {
	const digits = phoneRaw.replace(/\D/g, "");
	if (digits.length < 4) return "***";
	return `+***${digits.slice(-4)}`;
}

export async function getActivePepAgreementInTx(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
	signerRole: "patient" | "legal_representative" = "patient",
) {
	const [row] = await tx
		.select()
		.from(pepAgreements)
		.where(
			and(
				eq(pepAgreements.organizationId, organizationId),
				eq(pepAgreements.patientId, patientId),
				eq(pepAgreements.signerRole, signerRole),
				isNull(pepAgreements.revokedAt),
			),
		)
		.orderBy(desc(pepAgreements.acceptedAt), desc(pepAgreements.createdAt))
		.limit(1);
	return row ?? null;
}

export async function createOrGetPepAgreementInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId?: string | null | undefined;
		body: CreatePepAgreementBody;
	},
) {
	const [patient] = await tx
		.select({
			id: patients.id,
			fullName: patients.fullName,
			phone: patients.phone,
		})
		.from(patients)
		.where(
			and(
				eq(patients.organizationId, params.organizationId),
				eq(patients.id, params.body.patientId),
			),
		)
		.limit(1);

	if (!patient) {
		throw new MedLegalDomainError(404, "PatientNotFound", "Пациент не найден.");
	}

	const trustedPhoneE164 = normalizePhoneE164(params.body.trustedPhoneE164);
	if (!trustedPhoneE164) {
		throw new MedLegalDomainError(
			400,
			"InvalidTrustedPhone",
			"Некорректный формат доверенного номера телефона (ожидается E.164, например +79991234567).",
		);
	}

	const existing = await getActivePepAgreementInTx(
		tx,
		params.organizationId,
		params.body.patientId,
		params.body.signerRole,
	);
	if (
		existing &&
		existing.trustedPhoneE164 === trustedPhoneE164 &&
		existing.agreementVersion === params.body.agreementVersion
	) {
		return existing;
	}

	if (existing) {
		await tx
			.update(pepAgreements)
			.set({ revokedAt: new Date(), updatedAt: new Date() })
			.where(
				and(
					eq(pepAgreements.organizationId, params.organizationId),
					eq(pepAgreements.id, existing.id),
				),
			);
	}

	const [created] = await tx
		.insert(pepAgreements)
		.values({
			organizationId: params.organizationId,
			patientId: params.body.patientId,
			representativeId: params.body.representativeId ?? null,
			signerRole: params.body.signerRole,
			trustedPhoneE164,
			establishedVia: params.body.establishedVia,
			agreementVersion: params.body.agreementVersion,
			clinicDocumentId: params.body.clinicDocumentId ?? null,
			acceptedAt: new Date(),
			createdByUserId: params.actorUserId ?? null,
			metadataJson: {
				phoneMasked: maskPhoneE164(trustedPhoneE164),
				establishedVia: params.body.establishedVia,
			},
		})
		.returning();

	if (!created) {
		throw new MedLegalDomainError(
			500,
			"PepAgreementInsertFailed",
			"Не удалось сохранить соглашение о ПЭП.",
		);
	}
	return created;
}

export async function resolveSmsDeliveryReceiptInTx(
	tx: TenantDb,
	organizationId: string,
	outboxId: string | null | undefined,
): Promise<Record<string, unknown> | null> {
	if (!outboxId) return null;
	const [row] = await tx
		.select({
			id: communicationOutbox.id,
			channel: communicationOutbox.channel,
			status: communicationOutbox.status,
			scope: communicationOutbox.scope,
			recipientAddress: communicationOutbox.recipientAddress,
			providerMessageId: communicationOutbox.providerMessageId,
			deliveredAt: communicationOutbox.deliveredAt,
			sentAt: communicationOutbox.sentAt,
			createdAt: communicationOutbox.createdAt,
		})
		.from(communicationOutbox)
		.where(
			and(
				eq(communicationOutbox.organizationId, organizationId),
				eq(communicationOutbox.id, outboxId),
			),
		)
		.limit(1);

	if (!row) return null;
	return {
		outboxId: row.id,
		channel: row.channel,
		status: row.status,
		scope: row.scope,
		recipientMasked: maskPhoneE164(row.recipientAddress ?? ""),
		providerMessageId: row.providerMessageId ?? null,
		sentAt: row.sentAt ? row.sentAt.toISOString() : null,
		deliveredAt: row.deliveredAt ? row.deliveredAt.toISOString() : null,
		recordedAt: row.createdAt.toISOString(),
	};
}

export function resolveOtpPurposeForTarget(
	targetType: "document" | "consent" | "treatment_plan" | "signing_packet",
): OtpPurpose {
	switch (targetType) {
		case "signing_packet":
			return "pep_sign_packet";
		case "consent":
			return "pep_sign_consent";
		case "treatment_plan":
			return "pep_sign_treatment_plan";
		case "document":
			return "pep_sign_document";
	}
}
