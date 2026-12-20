import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { db } from "../../db/client.js";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { generatedDocuments, patientConsents, patients } from "../../db/schema.js";
import type { SaveConsentBody } from "./types.js";

export class PatientNotFoundError extends Error {
	public readonly statusCode = 404;
	constructor(message = "Пациент не найден в клинике") {
		super(message);
		this.name = "PatientNotFoundError";
	}
}

export class ConsentDocumentNotFoundError extends Error {
	public readonly statusCode = 404;
	constructor(message = "Документ согласия не найден или не принадлежит пациенту") {
		super(message);
		this.name = "ConsentDocumentNotFoundError";
	}
}

export class ConsentDocumentAlreadySignedError extends Error {
	public readonly statusCode = 409;
	constructor(
		message = "Документ уже подписан. Повторное подписание или перезапись подписи запрещены.",
	) {
		super(message);
		this.name = "ConsentDocumentAlreadySignedError";
	}
}

type DocumentKindEnum = typeof generatedDocuments.kind.enumValues[number];

export function mapConsentKindToDocumentKind(kind: string): DocumentKindEnum {
	switch (kind) {
		case "informed_consent":
		case "intake":
			return "informed_consent";
		case "procedure_specific_consent_packet":
		case "general_treatment":
		case "therapy":
		case "surgery":
		case "implant":
		case "implantology":
		case "orthodontics":
		case "pediatric":
		case "radiation_xray":
		case "extraction":
		case "sinus_lift":
		case "whitening":
		case "hygiene":
		case "perio":
		case "endodontics":
		case "orthopedics":
			return "procedure_specific_consent_packet";
		case "anesthesia_consent_log":
		case "anesthesia":
		case "sedation":
			return "anesthesia_consent_log";
		case "personal_data_processing_consent":
		case "marketing_communications_consent":
			return "personal_data_processing_consent";
		case "minor_legal_representative_consent":
			return "minor_legal_representative_consent";
		case "photo_video_consent":
		case "personal_data_dissemination_consent":
			return "photo_video_consent";
		case "medical_intervention_refusal":
		case "refusal":
			return "medical_intervention_refusal";
		default:
			return "informed_consent";
	}
}

export async function fetchPatientConsentsList(
	orgId: string,
	patientId: string,
	tx?: TenantDb,
) {
	const runQuery = (executor: TenantDb) =>
		executor
			.select({
				id: patientConsents.id,
				organizationId: patientConsents.organizationId,
				patientId: patientConsents.patientId,
				kind: patientConsents.kind,
				grantedAt: patientConsents.grantedAt,
				revokedAt: patientConsents.revokedAt,
				documentId: patientConsents.documentId,
				documentTitle: generatedDocuments.title,
				documentStatus: generatedDocuments.status,
				signatureSvg: generatedDocuments.signatureSvg,
				integrityHash: generatedDocuments.issuedSnapshotSha256,
				visitId: generatedDocuments.visitId,
			})
			.from(patientConsents)
			.leftJoin(
				generatedDocuments,
				and(
					eq(patientConsents.documentId, generatedDocuments.id),
					eq(generatedDocuments.organizationId, orgId),
				),
			)
			.where(
				and(
					eq(patientConsents.organizationId, orgId),
					eq(patientConsents.patientId, patientId),
				),
			)
			.orderBy(desc(patientConsents.grantedAt));

	return tx ? runQuery(tx) : withTenantReadCtx(orgId, runQuery);
}

export async function recordPatientConsentEntry(
	orgId: string,
	patientId: string,
	body: SaveConsentBody,
	tx?: TenantDb,
) {
	const now = body.signedAt ? new Date(body.signedAt) : new Date();
	const effectiveDoctorName = body.doctorFullName || "Лечащий врач";
	const isDigital =
		body.signatureType === "digital_canvas" ||
		body.signatureType === "tablet_stylus" ||
		body.signatureType === "sms_otp" ||
		body.signatureType === "patient_portal" ||
		body.verificationMethod === "tablet_stylus" ||
		body.verificationMethod === "digital_canvas" ||
		body.verificationMethod === "sms_otp" ||
		body.verificationMethod === "patient_portal";

	const attestationNote =
		body.notes ||
		(isDigital
			? "Подписано пациентом на экране (Canvas / ПЭП по 63-ФЗ)"
			: "Подписано на бумажном носителе и передано в архив клиники");

	const effectiveKind = body.consentType || body.kind || "informed_consent";
	let effectiveDocId: string | null = body.documentId ?? null;

	// ACID-транзакция с FORCE RLS (Мандаты 8bo, 8d/8zp): проверка пациента + generatedDocuments + patientConsents
	const runPersist = async (executor: TenantDb) => {
		const patientRow = await executor
			.select({ fullName: patients.fullName })
			.from(patients)
			.where(
				and(
					eq(patients.id, patientId),
					eq(patients.organizationId, orgId),
				),
			)
			.limit(1);

		const existingPatient = patientRow[0];
		if (!existingPatient) {
			throw new PatientNotFoundError(`Пациент с ID ${patientId} не найден в организации ${orgId}.`);
		}

		const patientFullName = existingPatient.fullName || "Пациент клиники";

		// 2. Если documentId не передан, создаем юридическую запись в generatedDocuments
		if (!effectiveDocId) {
			const targetKind = mapConsentKindToDocumentKind(effectiveKind);
			const docTitle = body.title || "Информированное добровольное согласие";

			const [createdDoc] = await executor
				.insert(generatedDocuments)
				.values({
					organizationId: orgId,
					patientId,
					visitId: body.visitId ?? null,
					kind: targetKind,
					status: "issued",
					title: docTitle,
					signatureSvg: body.signatureSvg ?? null,
					issuedSnapshotSha256: body.integrityHash ?? null,
					issuedAt: now,
					signatureAttestation: {
						mode: isDigital ? "simple_electronic_signature" : "paper_signed",
						signedAt: now.toISOString(),
						recipientFullName: patientFullName,
						recipientRole: "patient",
						staffFullName: effectiveDoctorName,
						staffRole: "doctor",
						identityChecked: true,
						documentOpenedAndChecked: true,
						recipientSigned: true,
						clinicRepresentativeSigned: true,
						note: attestationNote,
					},
					payloadJson: body.payload ? JSON.stringify(body.payload) : null,
				})
				.returning();

			if (createdDoc) {
				effectiveDocId = createdDoc.id;
			}
		} else {
			// Если documentId уже передан, обновляем подпись и хеш целостности строго у этого пациента (BOLA-guard)
			// Тройной замок от перезаписи подписи (как в routes/documents/signature.ts):
			//   1) предпроверка «уже подписан» → 409;
			//   2) SELECT … FOR UPDATE — блокировка строки на время транзакции;
			//   3) UPDATE c isNull(signatureSvg)/isNull(cryptoSignaturePkcs7) в WHERE —
			//      гонка двух параллельных подписей закрывается на уровне SQL.
			const targetDocId = effectiveDocId;

			// Предпроверка (1): документ, уже несущий подпись, перезаписи не подлежит
			const precheckRows = await executor
				.select({
					id: generatedDocuments.id,
					signatureSvg: generatedDocuments.signatureSvg,
					cryptoSignaturePkcs7: generatedDocuments.cryptoSignaturePkcs7,
				})
				.from(generatedDocuments)
				.where(
					and(
						eq(generatedDocuments.id, targetDocId),
						eq(generatedDocuments.organizationId, orgId),
						eq(generatedDocuments.patientId, patientId),
					),
				)
				.orderBy(asc(generatedDocuments.id))
				.for("update")
				.limit(1);

			const precheckDoc = precheckRows[0];
			if (!precheckDoc) {
				throw new ConsentDocumentNotFoundError();
			}
			if (precheckDoc.signatureSvg || precheckDoc.cryptoSignaturePkcs7) {
				throw new ConsentDocumentAlreadySignedError();
			}

			const [updatedDoc] = await executor
				.update(generatedDocuments)
				.set({
					status: "issued",
					issuedAt: now,
					...(body.signatureSvg ? { signatureSvg: body.signatureSvg } : {}),
					...(body.integrityHash ? { issuedSnapshotSha256: body.integrityHash } : {}),
					signatureAttestation: {
						mode: isDigital ? "simple_electronic_signature" : "paper_signed",
						signedAt: now.toISOString(),
						recipientFullName: patientFullName,
						recipientRole: "patient",
						staffFullName: effectiveDoctorName,
						staffRole: "doctor",
						identityChecked: true,
						documentOpenedAndChecked: true,
						recipientSigned: true,
						clinicRepresentativeSigned: true,
						note: attestationNote,
					},
				})
				.where(
					and(
						eq(generatedDocuments.id, targetDocId),
						eq(generatedDocuments.organizationId, orgId),
						eq(generatedDocuments.patientId, patientId),
						// Финальный замок (3): UPDATE не трогает уже подписанный документ
						isNull(generatedDocuments.signatureSvg),
						isNull(generatedDocuments.cryptoSignaturePkcs7),
					),
				)
				.returning({ id: generatedDocuments.id });
			if (!updatedDoc) {
				throw new ConsentDocumentAlreadySignedError();
			}
		}

		// 3. Записываем / обновляем согласие в patientConsents со связью на documentId
		const existing = await executor
			.select({ id: patientConsents.id })
			.from(patientConsents)
			.where(
				and(
					eq(patientConsents.organizationId, orgId),
					eq(patientConsents.patientId, patientId),
					eq(patientConsents.kind, effectiveKind),
				),
			)
			.limit(1);

		if (existing.length > 0 && existing[0]) {
			const [updated] = await executor
				.update(patientConsents)
				.set({
					grantedAt: now,
					revokedAt: null,
					documentId: effectiveDocId,
				})
				.where(
					and(
						eq(patientConsents.id, existing[0].id),
						eq(patientConsents.organizationId, orgId),
					),
				)
				.returning();
			return updated;
		}

		const [created] = await executor
			.insert(patientConsents)
			.values({
				organizationId: orgId,
				patientId,
				kind: effectiveKind,
				grantedAt: now,
				documentId: effectiveDocId,
			})
			.returning();
		return created;
	};

	const savedConsent = tx ? await runPersist(tx) : await withTenantWriteCtx(orgId, runPersist);

	return {
		...savedConsent,
		consentType: effectiveKind,
		isSigned: body.isSigned !== undefined ? body.isSigned : true,
		signedAt: now.toISOString(),
		doctorFullName: effectiveDoctorName,
		signatureType: body.signatureType || (isDigital ? "digital_canvas" : "paper_scanned"),
		documentId: effectiveDocId,
		signatureSvg: body.signatureSvg ?? null,
		integrityHash: body.integrityHash ?? null,
		title: body.title,
		verificationMethod: body.verificationMethod,
		visitId: body.visitId ?? null,
	};
}

type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type DbOrTx = typeof db | DbTransaction | TenantDb;

export async function syncDocumentToPatientConsent(
	orgId: string,
	patientId: string,
	kind: string,
	docId: string,
	grantedAtDate?: Date,
	tx?: DbOrTx,
) {
	const client = tx ?? db;
	const now = grantedAtDate ?? new Date();
	const existing = await client
		.select({ id: patientConsents.id })
		.from(patientConsents)
		.where(
			and(
				eq(patientConsents.organizationId, orgId),
				eq(patientConsents.patientId, patientId),
				eq(patientConsents.kind, kind),
			),
		)
		.limit(1);

	if (existing.length > 0 && existing[0]) {
		await client
			.update(patientConsents)
			.set({ grantedAt: now, revokedAt: null, documentId: docId })
			.where(
				and(
					eq(patientConsents.id, existing[0].id),
					eq(patientConsents.organizationId, orgId),
				),
			);
	} else {
		await client.insert(patientConsents).values({
			organizationId: orgId,
			patientId,
			kind,
			grantedAt: now,
			documentId: docId,
		});
	}
}
