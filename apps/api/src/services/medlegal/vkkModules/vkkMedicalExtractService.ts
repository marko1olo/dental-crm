import { createHash } from "node:crypto";
import {
	computeReclamationDeadlines,
	type MedicalExtractIssueBody,
} from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import { recordAuditEventInDb } from "../../../db/auditQuery.js";
import type { TenantDb } from "../../../db/rls.js";
import {
	generatedDocuments,
	imagingStudies,
	patientReclamations,
	patients,
	visitDiaries,
	visits,
} from "../../../db/schema.js";
import { MedLegalDomainError } from "../signingEngine/types.js";

export async function issueMedicalRecordExtractInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		reclamationId: string;
		actorUserId?: string | null | undefined;
		body: MedicalExtractIssueBody;
	},
) {
	if (
		params.body.requesterRole === "legal_representative" &&
		(!params.body.recipientRepresentative?.trim() ||
			!params.body.representativeDocumentRef?.trim())
	) {
		throw new MedLegalDomainError(
			400,
			"REPRESENTATIVE_AUTHORITY_REQUIRED",
			"Для выдачи меддокументации представителю укажите ФИО представителя и реквизиты доверенности или документа законного представительства.",
		);
	}

	const [reclamation] = await tx
		.select()
		.from(patientReclamations)
		.where(
			and(
				eq(patientReclamations.organizationId, params.organizationId),
				eq(patientReclamations.id, params.reclamationId),
			),
		)
		.orderBy(asc(patientReclamations.id))
		.for("update")
		.limit(1);

	if (!reclamation) {
		throw new MedLegalDomainError(
			404,
			"ReclamationNotFound",
			"Претензия пациента не найдена.",
		);
	}

	const [patient] = await tx
		.select()
		.from(patients)
		.where(
			and(
				eq(patients.organizationId, params.organizationId),
				eq(patients.id, reclamation.patientId),
			),
		)
		.limit(1);

	if (!patient) {
		throw new MedLegalDomainError(404, "PatientNotFound", "Пациент не найден.");
	}

	const [visitRows, diaryRows, imagingRows, docRows] = await Promise.all([
		tx
			.select()
			.from(visits)
			.where(
				and(
					eq(visits.organizationId, params.organizationId),
					eq(visits.patientId, patient.id),
				),
			)
			.orderBy(asc(visits.createdAt)),
		tx
			.select()
			.from(visitDiaries)
			.where(
				and(
					eq(visitDiaries.organizationId, params.organizationId),
					eq(visitDiaries.patientId, patient.id),
				),
			)
			.orderBy(asc(visitDiaries.createdAt)),
		params.body.includeImagingLinks
			? tx
					.select({
						id: imagingStudies.id,
						title: imagingStudies.title,
						modality: imagingStudies.modality,
						toothCode: imagingStudies.toothCode,
						capturedAt: imagingStudies.capturedAt,
						visitId: imagingStudies.visitId,
					})
					.from(imagingStudies)
					.where(
						and(
							eq(imagingStudies.organizationId, params.organizationId),
							eq(imagingStudies.patientId, patient.id),
						),
					)
					.orderBy(asc(imagingStudies.capturedAt))
			: Promise.resolve([]),
		tx
			.select({
				id: generatedDocuments.id,
				kind: generatedDocuments.kind,
				title: generatedDocuments.title,
				status: generatedDocuments.status,
				issuedAt: generatedDocuments.issuedAt,
			})
			.from(generatedDocuments)
			.where(
				and(
					eq(generatedDocuments.organizationId, params.organizationId),
					eq(generatedDocuments.patientId, patient.id),
				),
			)
			.orderBy(asc(generatedDocuments.createdAt)),
	]);

	const now = new Date();
	const tripleDeadlines = computeReclamationDeadlines({
		receivedAt: reclamation.receivedAt ?? reclamation.createdAt,
		vkkScheduledAt: reclamation.vkkScheduledAt,
		formalResponseSentAt: reclamation.formalResponseSentAt,
		emkExtractRequested: true,
		emkExtractIssuedAt: now,
		now,
	});

	const diariesByVisit = new Map<string, typeof diaryRows>();
	for (const d of diaryRows) {
		const list = diariesByVisit.get(d.visitId) ?? [];
		list.push(d);
		diariesByVisit.set(d.visitId, list);
	}

	const visitsTimeline = visitRows.map((v) => {
		const d = diariesByVisit.get(v.id)?.at(-1);
		return {
			visitId: v.id,
			dateIso: v.createdAt.toISOString(),
			diagnosisIcd10: d?.diagnosisIcd10 ?? null,
			diagnosis: v.diagnosis ?? null,
			complaint: d?.complaint ?? v.complaint ?? null,
			treatmentSummary: d?.treatmentDescription ?? v.treatmentPlan ?? null,
		};
	});

	const imagingLinks = imagingRows.map((img) => ({
		id: img.id,
		title: img.title,
		modality: img.modality ?? "рентген",
		toothCode: img.toothCode ?? null,
		capturedAtIso: img.capturedAt.toISOString(),
		downloadPath: `/api/imaging/studies/${img.id}`,
	}));

	const inventoryItems = [
		{
			title: "Хронология посещений и записей дневника",
			sheetsCount: Math.max(1, Math.ceil(visitsTimeline.length / 3)),
		},
		...(imagingLinks.length > 0
			? [{ title: "Опись лучевых исследований (рентген / КТ)", sheetsCount: 1 }]
			: []),
		{
			title: "Опись выданных согласий и медицинской документации",
			sheetsCount: Math.max(1, Math.ceil(docRows.length / 8)),
		},
	];
	const totalSheetsCount = inventoryItems.reduce((acc, item) => acc + item.sheetsCount, 0);

	const extractPayload = {
		documentSubtype: "medical_record_extract_789n",
		reclamationId: reclamation.id,
		patientId: patient.id,
		requesterRole: params.body.requesterRole,
		deliveryMethod: params.body.deliveryMethod,
		recipientRepresentative: params.body.recipientRepresentative ?? null,
		representativeDocumentRef: params.body.representativeDocumentRef ?? null,
		rpoTrackingNumber: params.body.rpoTrackingNumber ?? null,
		includeImagingLinks: params.body.includeImagingLinks,
		scopeDescription:
			params.body.scopeDescription?.trim() ||
			"Выписка из медицинской карты стоматологического пациента и опись исследований",
		statutoryDeadline30dIso: tripleDeadlines.emkExtract30d.deadlineAtIso,
		issuedWithin30dTerm: !tripleDeadlines.emkExtract30d.isOverdue,
		totalSheetsCount,
		inventoryItems,
		visitsTimeline,
		imagingLinks,
		documentsCount: docRows.length,
	};

	const extractSha256 = createHash("sha256")
		.update(JSON.stringify(extractPayload), "utf8")
		.digest("hex");

	const [doc] = await tx
		.insert(generatedDocuments)
		.values({
			organizationId: params.organizationId,
			patientId: patient.id,
			kind: "medical_record_extract",
			status: "issued",
			title: "Выписка из медицинской карты пациента",
			issuedAt: now,
			issuedByUserId: params.actorUserId ?? null,
			issuedSnapshotSha256: extractSha256,
			payloadJson: JSON.stringify(extractPayload),
		})
		.returning();

	if (!doc) {
		throw new MedLegalDomainError(
			500,
			"MedicalExtractDocFailed",
			"Не удалось сформировать выписку из медицинской карты.",
		);
	}

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "patient_reclamation",
			entityId: reclamation.id,
			action: "reclamation.medical_extract_issued",
			reason: `doc:${doc.id}:${params.body.deliveryMethod}:${params.body.requesterRole}${params.body.rpoTrackingNumber ? `:rpo:${params.body.rpoTrackingNumber}` : ""}`,
			actorUserId: params.actorUserId ?? null,
		},
		tx,
	);

	return {
		reclamation,
		document: doc,
		extractSha256,
		totalSheetsCount,
		inventoryItems,
		visitsCount: visitsTimeline.length,
		imagingLinks,
		requesterRole: params.body.requesterRole,
		deliveryMethod: params.body.deliveryMethod,
		recipientRepresentative: params.body.recipientRepresentative ?? null,
		representativeDocumentRef: params.body.representativeDocumentRef ?? null,
		rpoTrackingNumber: params.body.rpoTrackingNumber ?? null,
		tripleDeadlines,
	};
}
