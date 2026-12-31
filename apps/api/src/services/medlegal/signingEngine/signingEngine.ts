import { createHash, randomBytes } from "node:crypto";
import {
	formatShortEntityCode,
	type CreateSigningPacketBody,
	type LegalSignatureClass,
	type PepSignerRole,
	type SigningChannel,
	type VerificationLevel,
} from "@dental/shared";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { recordAuditEventInDb } from "../../../db/auditQuery.js";
import type { TenantDb } from "../../../db/rls.js";
import {
	documentSignatures,
	generatedDocuments,
	patientConsents,
	patientRelationships,
	patients,
	signingPackets,
} from "../../../db/schema.js";
import { enqueueMessage } from "../../../services/communications/dispatcher.js";
import {
	assertSignerAllowedForAgeRegime,
	MedLegalDomainError,
	resolvePatientAgeRegime,
	type SigningEvidenceEnvelope,
} from "./types.js";
import {
	createOrGetPepAgreementInTx,
	getActivePepAgreementInTx,
	maskPhoneE164,
	resolveSmsDeliveryReceiptInTx,
} from "./pepAgreementAndOtpGate.js";

const REMOTE_SMS_ALLOWED_CHANNELS = new Set<string>([
	"sms_link",
	"vk_miniapp",
	"telegram_miniapp",
	"max_miniapp",
	"patient_portal",
]);

function sha256Hex(value: string): string {
	return createHash("sha256").update(value, "utf8").digest("hex");
}

export function hashPublicSigningToken(rawToken: string): string {
	return sha256Hex(rawToken.trim());
}

/**
 * Generates an official structured PEP verification badge SVG without fake Europe/Samara stamps.
 */
export function buildOfficialPepAttestationSvg(params: {
	signerName: string;
	signedAtLabel: string;
	phoneMasked: string;
	legalSignatureClass: LegalSignatureClass;
	frozenPdfSha256?: string | null | undefined;
}): string {
	const safeName = params.signerName
		.replace(/[<>&"']/g, "")
		.slice(0, 64);
	const safeDate = params.signedAtLabel.replace(/[<>&"']/g, "").slice(0, 48);
	const safePhone = params.phoneMasked.replace(/[<>&"']/g, "").slice(0, 24);
	const shortHash = params.frozenPdfSha256
		? params.frozenPdfSha256.slice(0, 16)
		: "";
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 380 96" width="380" height="96">
  <rect x="1" y="1" width="378" height="94" rx="8" fill="#f8fafc" stroke="#0f766e" stroke-width="1.5"/>
  <text x="16" y="24" font-family="sans-serif" font-size="11" font-weight="bold" fill="#0f766e">ПОДПИСАНО ПРОСТОЙ ЭЛЕКТРОННОЙ ПОДПИСЬЮ (63-ФЗ)</text>
  <text x="16" y="44" font-family="sans-serif" font-size="11" fill="#0f172a">Подписант: ${safeName}</text>
  <text x="16" y="61" font-family="sans-serif" font-size="10" fill="#334155">Телефон: ${safePhone} | Дата: ${safeDate}</text>
  <text x="16" y="78" font-family="monospace" font-size="9" fill="#64748b">${shortHash ? `SHA-256: ${shortHash}...` : params.legalSignatureClass}</text>
</svg>`;
}

export async function createSigningPacketInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId?: string | null | undefined;
		body: CreateSigningPacketBody;
	},
) {
	const [patient] = await tx
		.select({
			id: patients.id,
			fullName: patients.fullName,
			birthDate: patients.birthDate,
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

	const reps = await tx
		.select({ id: patientRelationships.id })
		.from(patientRelationships)
		.where(
			and(
				eq(patientRelationships.organizationId, params.organizationId),
				eq(patientRelationships.patientId, patient.id),
				eq(patientRelationships.isLegalRepresentative, true),
			),
		);

	const docs = await tx
		.select({
			id: generatedDocuments.id,
			kind: generatedDocuments.kind,
			patientId: generatedDocuments.patientId,
			issuedSnapshotSha256: generatedDocuments.issuedSnapshotSha256,
			frozenPdfSha256: generatedDocuments.frozenPdfSha256,
		})
		.from(generatedDocuments)
		.where(
			and(
				eq(generatedDocuments.organizationId, params.organizationId),
				eq(generatedDocuments.patientId, patient.id),
				inArray(generatedDocuments.id, params.body.documentIds),
			),
		);

	if (docs.length !== params.body.documentIds.length) {
		throw new MedLegalDomainError(
			404,
			"SigningPacketDocumentsNotFound",
			"Не все указанные документы найдены в карте пациента.",
		);
	}

	const ageResolution = resolvePatientAgeRegime(
		patient.birthDate,
		reps.length > 0 || Boolean(params.body.representativeId),
	);

	const requestedRole: PepSignerRole =
		params.body.signerRole ??
		(ageResolution.requiresRepresentativeSigner
			? "legal_representative"
			: "patient");

	assertSignerAllowedForAgeRegime({
		ageResolution,
		requestedSignerRole: requestedRole,
		representativeId: params.body.representativeId ?? reps[0]?.id ?? null,
		documentKinds: docs.map((d) => d.kind),
	});

	const existingPep = await getActivePepAgreementInTx(
		tx,
		params.organizationId,
		patient.id,
		requestedRole,
	);

	const rawPublicToken = randomBytes(24).toString("base64url");
	const publicTokenHash = hashPublicSigningToken(rawPublicToken);
	const sortedDocIds = [...params.body.documentIds].sort();
	const packetSha256 = sha256Hex(
		docs
			.slice()
			.sort((a, b) => a.id.localeCompare(b.id))
			.map((d) => `${d.id}:${d.frozenPdfSha256 ?? d.issuedSnapshotSha256 ?? ""}`)
			.join("|"),
	);

	const expiresAt = new Date(Date.now() + params.body.ttlHours * 3600_000);
	if (params.body.sendSmsLink && !REMOTE_SMS_ALLOWED_CHANNELS.has(params.body.channel)) {
		throw new MedLegalDomainError(
			400,
			"RemoteSmsLinkRequiresRemoteChannel",
			"Отправка SMS-ссылки на подписание доступна только для дистанционных каналов с обязательным подтверждением OTP.",
		);
	}
	const initialStatus = params.body.sendSmsLink ? "sent" : "draft";
	const now = new Date();

	const [createdPacket] = await tx
		.insert(signingPackets)
		.values({
			organizationId: params.organizationId,
			patientId: patient.id,
			visitId: params.body.visitId ?? null,
			signerRole: requestedRole,
			representativeId: params.body.representativeId ?? reps[0]?.id ?? null,
			signerAgeRegime: ageResolution.ageRegime,
			channel: params.body.channel,
			status: initialStatus,
			publicTokenHash,
			documentIdsJson: sortedDocIds,
			contentVersion: 1,
			packetSha256,
			pepAgreementId: existingPep?.id ?? null,
			sentAt: params.body.sendSmsLink ? now : null,
			expiresAt,
			createdByUserId: params.actorUserId ?? null,
		})
		.returning();

	if (!createdPacket) {
		throw new MedLegalDomainError(
			500,
			"SigningPacketCreateFailed",
			"Не удалось создать пакет подписания.",
		);
	}

	// Supersede prior open packets for the same patient + visit (prevents stale packet race)
	if (params.body.visitId) {
		const priorActive = await tx
			.select({ id: signingPackets.id })
			.from(signingPackets)
			.where(
				and(
					eq(signingPackets.organizationId, params.organizationId),
					eq(signingPackets.patientId, patient.id),
					eq(signingPackets.visitId, params.body.visitId),
					inArray(signingPackets.status, ["draft", "sent", "otp_verified"]),
					isNull(signingPackets.supersededByPacketId),
				),
			);
		const toSupersedeIds = priorActive
			.map((row) => row.id)
			.filter((id) => id !== createdPacket.id);
		if (toSupersedeIds.length > 0) {
			await tx
				.update(signingPackets)
				.set({
					status: "superseded",
					supersededByPacketId: createdPacket.id,
					updatedAt: now,
				})
				.where(
					and(
						eq(signingPackets.organizationId, params.organizationId),
						inArray(signingPackets.id, toSupersedeIds),
					),
				);
		}
	}

	if (params.body.sendSmsLink && patient.phone) {
		await enqueueMessage(
			{
				organizationId: params.organizationId,
				patientId: patient.id,
				channel: "sms",
				intent: "transactional_reply",
				scope: "service",
				body: `Пакет медицинских документов для ознакомления и подписания в клинике (код пакета ${formatShortEntityCode(createdPacket.id, 8)}).`,
				dedupeKey: `signing-packet:${createdPacket.id}`,
			},
			tx,
		);
	}

	return {
		packet: createdPacket,
		rawPublicToken,
		ageResolution,
	};
}

export async function recordUnifiedDocumentSignatureInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		documentId: string;
		patientId: string;
		signerName: string;
		signerRole: PepSignerRole;
		representativeId?: string | null | undefined;
		legalSignatureClass: LegalSignatureClass;
		verificationLevel: VerificationLevel;
		signingChannelOrigin: SigningChannel;
		documentSha256: string;
		frozenPdfSha256?: string | null | undefined;
		pepAgreementId?: string | null | undefined;
		smsOutboxId?: string | null | undefined;
		pepCodeHash?: string | null | undefined;
		signatureSvg?: string | null | undefined;
		patientCmsPkcs7?: string | null | undefined;
		tsaTokenBase64?: string | null | undefined;
		esiaOid?: string | null | undefined;
		actorUserId?: string | null | undefined;
		trustedPhoneE164?: string | null | undefined;
		acceptPepAgreement?: boolean | undefined;
		pepAgreementVersion?: string | undefined;
		syncConsentKind?: string | null | undefined;
	},
): Promise<{
	signatureId: string;
	envelope: SigningEvidenceEnvelope;
}> {
	let resolvedPepAgreementId = params.pepAgreementId ?? null;
	if (!resolvedPepAgreementId && params.acceptPepAgreement && params.trustedPhoneE164) {
		const agreement = await createOrGetPepAgreementInTx(tx, {
			organizationId: params.organizationId,
			actorUserId: params.actorUserId,
			body: {
				patientId: params.patientId,
				representativeId: params.representativeId ?? null,
				signerRole: params.signerRole,
				trustedPhoneE164: params.trustedPhoneE164,
				establishedVia:
					params.signingChannelOrigin === "patient_portal"
						? "portal_confirmed"
						: "in_clinic_passport",
				agreementVersion: params.pepAgreementVersion ?? "v1.0-63fz",
				clinicDocumentId: params.documentId,
			},
		});
		resolvedPepAgreementId = agreement.id;
	}

	const smsDeliveryReceiptJson = await resolveSmsDeliveryReceiptInTx(
		tx,
		params.organizationId,
		params.smsOutboxId,
	);

	const auditEvent = await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "generated_document",
			entityId: params.documentId,
			action: `document.signed.${params.legalSignatureClass}`,
			reason: `${params.verificationLevel}:${params.signingChannelOrigin}`,
			actorUserId: params.actorUserId ?? null,
		},
		tx,
	);

	const [sig] = await tx
		.insert(documentSignatures)
		.values({
			organizationId: params.organizationId,
			documentId: params.documentId,
			patientId: params.patientId,
			signerRole: params.signerRole,
			signerName: params.signerName,
			signatureType:
				params.legalSignatureClass === "pep_63fz_sms"
					? "pep_sms"
					: params.legalSignatureClass === "ukep_63fz_crypto"
						? "ukep_pkcs7"
						: "pep_canvas",
			signatureSvg: params.signatureSvg ?? null,
			pepCodeHash: params.pepCodeHash ?? null,
			documentSha256: params.documentSha256,
			frozenPdfSha256: params.frozenPdfSha256 ?? null,
			pepAgreementId: resolvedPepAgreementId,
			smsOutboxId: params.smsOutboxId ?? null,
			smsDeliveryReceiptJson,
			tsaTokenBase64: params.tsaTokenBase64 ?? null,
			patientCmsPkcs7: params.patientCmsPkcs7 ?? null,
			esiaOid: params.esiaOid ?? null,
			legalSignatureClass: params.legalSignatureClass,
			verificationLevel: params.verificationLevel,
			signingChannelOrigin: params.signingChannelOrigin,
			auditEventId: auditEvent.id,
			signedAt: new Date(),
		})
		.returning({ id: documentSignatures.id });

	if (!sig) {
		throw new MedLegalDomainError(
			500,
			"DocumentSignatureInsertFailed",
			"Не удалось сохранить доказательный конверт подписи.",
		);
	}

	await tx
		.update(generatedDocuments)
		.set({
			legalSignatureClass: params.legalSignatureClass,
			...(params.signatureSvg !== undefined
				? { signatureSvg: params.signatureSvg }
				: {}),
		})
		.where(
			and(
				eq(generatedDocuments.organizationId, params.organizationId),
				eq(generatedDocuments.id, params.documentId),
			),
		);

	if (params.syncConsentKind) {
		const now = new Date();
		const [existingConsent] = await tx
			.select({ id: patientConsents.id })
			.from(patientConsents)
			.where(
				and(
					eq(patientConsents.organizationId, params.organizationId),
					eq(patientConsents.patientId, params.patientId),
					eq(patientConsents.kind, params.syncConsentKind),
				),
			)
			.limit(1);
		if (existingConsent) {
			await tx
				.update(patientConsents)
				.set({
					grantedAt: now,
					revokedAt: null,
					documentId: params.documentId,
				})
				.where(
					and(
						eq(patientConsents.organizationId, params.organizationId),
						eq(patientConsents.id, existingConsent.id),
					),
				);
		} else {
			await tx.insert(patientConsents).values({
				organizationId: params.organizationId,
				patientId: params.patientId,
				kind: params.syncConsentKind,
				grantedAt: now,
				documentId: params.documentId,
			});
		}
	}

	return {
		signatureId: sig.id,
		envelope: {
			frozenPdfSha256: params.frozenPdfSha256 ?? null,
			pepAgreementId: resolvedPepAgreementId,
			smsOutboxId: params.smsOutboxId ?? null,
			smsDeliveryReceiptJson,
			tsaTokenBase64: params.tsaTokenBase64 ?? null,
			patientCmsPkcs7: params.patientCmsPkcs7 ?? null,
			esiaOid: params.esiaOid ?? null,
			legalSignatureClass: params.legalSignatureClass,
			verificationLevel: params.verificationLevel,
			signingChannelOrigin: params.signingChannelOrigin,
			auditEventId: auditEvent.id,
		},
	};
}

export function buildSignerDisplaySummary(
	fullName: string,
	phone: string | null | undefined,
	signedAtIso: string,
	legalSignatureClass: LegalSignatureClass,
	frozenPdfSha256?: string | null | undefined,
): string {
	return buildOfficialPepAttestationSvg({
		signerName: fullName,
		signedAtLabel: signedAtIso,
		phoneMasked: phone ? maskPhoneE164(phone) : "не указан",
		legalSignatureClass,
		frozenPdfSha256,
	});
}
