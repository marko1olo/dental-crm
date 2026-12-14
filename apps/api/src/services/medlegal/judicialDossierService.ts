import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { CreateJudicialDossierBody } from "@dental/shared";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import yazl from "yazl";
import { verifyAuditHashChain } from "../../db/auditHashChain.js";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import type { TenantDb } from "../../db/rls.js";
import {
	documentSignatures,
	generatedDocuments,
	imagingStudies,
	judicialDossierExports,
	medicalRecordCopyRequests,
	orthodonticHandoverActs,
	patientReclamations,
	patients,
	pepAgreements,
	visitDiaries,
	visitDiaryRevisions,
	visitLegalEvidenceSnapshots,
	visits,
	warrantyCertificates,
	warrantyCheckupCycles,
	warrantyClaims,
} from "../../db/schema.js";
import { UPLOADS_DIR } from "../../routes/fileModules/common.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { resolveMedlegalPdfPath } from "./signingEngine/frozenPdfService.js";
import { MedLegalDomainError } from "./signingEngine/types.js";

const dossierLog = createApiLogger("judicialDossierService");

export function getJudicialVaultRoot(overrideRoot?: string | undefined): string {
	return path.resolve(
		overrideRoot ??
			process.env.DENTE_MEDLEGAL_VAULT_DIR ??
			path.join(UPLOADS_DIR, "medlegal-pdfs"),
	);
}

export function resolveJudicialDossierZipPath(
	relativeKey: string,
	overrideRoot?: string | undefined,
): string {
	const normalized = relativeKey.replace(/\\/g, "/").trim();
	if (
		!normalized ||
		normalized.includes("\0") ||
		normalized.includes("..") ||
		normalized.startsWith("/") ||
		!/^[0-9a-f-]{36}\/judicial-dossiers\/[0-9a-f-]{36}\.zip$/i.test(normalized)
	) {
		throw new MedLegalDomainError(
			400,
			"InvalidDossierPath",
			"Некорректный путь архива судебного сейфа.",
		);
	}
	const root = getJudicialVaultRoot(overrideRoot);
	const resolved = path.resolve(root, normalized);
	if (!resolved.startsWith(root + path.sep)) {
		throw new MedLegalDomainError(
			403,
			"InvalidDossierPath",
			"Доступ к архиву судебного сейфа за пределами каталога запрещён.",
		);
	}
	return resolved;
}

export async function gatherJudicialDossierSourceInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		body: CreateJudicialDossierBody;
	},
) {
	const [patient] = await tx
		.select()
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

	const visitList =
		params.body.includeVisitIds && params.body.includeVisitIds.length > 0
			? await tx
					.select()
					.from(visits)
					.where(
						and(
							eq(visits.organizationId, params.organizationId),
							eq(visits.patientId, patient.id),
							inArray(visits.id, params.body.includeVisitIds),
						),
					)
					.orderBy(asc(visits.createdAt))
			: await tx
					.select()
					.from(visits)
					.where(
						and(
							eq(visits.organizationId, params.organizationId),
							eq(visits.patientId, patient.id),
						),
					)
					.orderBy(asc(visits.createdAt));

	const [
		diaries,
		diaryRevisions,
		docs,
		signatures,
		agreements,
		evidenceSnapshots,
		warranties,
		checkupCycles,
		claims,
		reclamations,
		orthoActs,
		copyRequests,
		imaging,
		auditChainCheck,
	] = await Promise.all([
		tx
			.select()
			.from(visitDiaries)
			.where(
				and(
					eq(visitDiaries.organizationId, params.organizationId),
					eq(visitDiaries.patientId, patient.id),
				),
			),
		tx
			.select()
			.from(visitDiaryRevisions)
			.where(eq(visitDiaryRevisions.organizationId, params.organizationId))
			.orderBy(asc(visitDiaryRevisions.revisedAt)),
		tx
			.select()
			.from(generatedDocuments)
			.where(
				and(
					eq(generatedDocuments.organizationId, params.organizationId),
					eq(generatedDocuments.patientId, patient.id),
				),
			)
			.orderBy(asc(generatedDocuments.createdAt)),
		tx
			.select()
			.from(documentSignatures)
			.where(
				and(
					eq(documentSignatures.organizationId, params.organizationId),
					eq(documentSignatures.patientId, patient.id),
				),
			),
		tx
			.select()
			.from(pepAgreements)
			.where(
				and(
					eq(pepAgreements.organizationId, params.organizationId),
					eq(pepAgreements.patientId, patient.id),
				),
			),
		tx
			.select()
			.from(visitLegalEvidenceSnapshots)
			.where(
				and(
					eq(visitLegalEvidenceSnapshots.organizationId, params.organizationId),
					eq(visitLegalEvidenceSnapshots.patientId, patient.id),
				),
			),
		tx
			.select()
			.from(warrantyCertificates)
			.where(
				and(
					eq(warrantyCertificates.organizationId, params.organizationId),
					eq(warrantyCertificates.patientId, patient.id),
				),
			),
		tx
			.select()
			.from(warrantyCheckupCycles)
			.where(
				and(
					eq(warrantyCheckupCycles.organizationId, params.organizationId),
					eq(warrantyCheckupCycles.patientId, patient.id),
				),
			),
		tx
			.select()
			.from(warrantyClaims)
			.where(
				and(
					eq(warrantyClaims.organizationId, params.organizationId),
					eq(warrantyClaims.patientId, patient.id),
				),
			),
		tx
			.select()
			.from(patientReclamations)
			.where(
				and(
					eq(patientReclamations.organizationId, params.organizationId),
					eq(patientReclamations.patientId, patient.id),
				),
			),
		tx
			.select()
			.from(orthodonticHandoverActs)
			.where(
				and(
					eq(orthodonticHandoverActs.organizationId, params.organizationId),
					eq(orthodonticHandoverActs.patientId, patient.id),
				),
			),
		tx
			.select()
			.from(medicalRecordCopyRequests)
			.where(
				and(
					eq(medicalRecordCopyRequests.organizationId, params.organizationId),
					eq(medicalRecordCopyRequests.patientId, patient.id),
				),
			),
		params.body.includeMediaManifest
			? tx
					.select({
						id: imagingStudies.id,
						visitId: imagingStudies.visitId,
						modality: imagingStudies.modality,
						createdAt: imagingStudies.createdAt,
					})
					.from(imagingStudies)
					.where(
						and(
							eq(imagingStudies.organizationId, params.organizationId),
							eq(imagingStudies.patientId, patient.id),
						),
					)
			: Promise.resolve([]),
		params.body.includeAuditChain
			? verifyAuditHashChain(tx, {
					table: "audit_events",
					organizationId: params.organizationId,
				})
			: Promise.resolve({
					valid: true,
					checkedCount: 0,
					brokenRowId: null,
					reason: null,
				}),
	]);

	const diaryIds = new Set(diaries.map((d) => d.id));
	const patientDiaryRevisions = diaryRevisions.filter((r) =>
		diaryIds.has(r.diaryId),
	);

	return {
		patient,
		visits: visitList,
		diaries,
		diaryRevisions: patientDiaryRevisions,
		documents: docs,
		signatures,
		agreements,
		evidenceSnapshots,
		warranties,
		checkupCycles,
		claims,
		reclamations,
		orthoActs,
		copyRequests,
		imaging,
		auditChainCheck,
	};
}

/**
 * Streams Judicial Dossier ZIP directly to disk via yazl (0 full-archive Buffer.concat,
 * strict streaming to stay well under 32 MB RSS delta even with large frozen PDFs).
 */
export async function streamJudicialDossierZipOffTx(input: {
	organizationId: string;
	dossierId: string;
	body: CreateJudicialDossierBody;
	source: Awaited<ReturnType<typeof gatherJudicialDossierSourceInTx>>;
	vaultRootDir?: string | undefined;
}): Promise<{
	zipStoragePath: string;
	zipSha256: string;
	zipSizeBytes: number;
	peakRssDeltaBytes: number;
	manifestJson: Record<string, unknown>;
}> {
	const rssStart = process.memoryUsage().rss;
	let peakRss = rssStart;

	const zipStoragePath = `${input.organizationId}/judicial-dossiers/${input.dossierId}.zip`;
	const absZipPath = resolveJudicialDossierZipPath(
		zipStoragePath,
		input.vaultRootDir,
	);
	await fsp.mkdir(path.dirname(absZipPath), { recursive: true });
	const tmpPath = `${absZipPath}.${randomUUID()}.tmp`;

	const frozenPdfFilesIncluded: Array<{
		documentId: string;
		zipEntry: string;
		frozenPdfSha256: string;
	}> = [];

	const zipfile = new yazl.ZipFile();

	for (const doc of input.source.documents) {
		if (!doc.frozenPdfPath || !doc.frozenPdfSha256) continue;
		try {
			const absPdf = resolveMedlegalPdfPath(
				doc.frozenPdfPath,
				input.vaultRootDir,
			);
			if (fs.existsSync(absPdf)) {
				const entryName = `documents/${doc.id}_${doc.kind}.pdf`;
				zipfile.addFile(absPdf, entryName);
				frozenPdfFilesIncluded.push({
					documentId: doc.id,
					zipEntry: entryName,
					frozenPdfSha256: doc.frozenPdfSha256,
				});
			}
		} catch (pdfErr: unknown) {
			dossierLog.warn(
				{ err: safeLogError(pdfErr), documentId: doc.id },
				"Пропущен повреждённый или недоступный frozenPdfPath при сборке судебного сейфа",
			);
		}
	}

	const auditChainVerified = input.source.auditChainCheck.valid;
	const manifestJson: Record<string, unknown> = {
		dossierId: input.dossierId,
		organizationId: input.organizationId,
		patientId: input.source.patient.id,
		purpose: input.body.purpose,
		caseReference: input.body.caseReference ?? null,
		generatedAt: new Date().toISOString(),
		auditChainVerified,
		auditChainCheckedRows: input.source.auditChainCheck.checkedCount,
		auditChainBrokenReason: input.source.auditChainCheck.valid
			? null
			: input.source.auditChainCheck.reason,
		counts: {
			visits: input.source.visits.length,
			diaries: input.source.diaries.length,
			diaryRevisions: input.source.diaryRevisions.length,
			documents: input.source.documents.length,
			frozenPdfFilesIncluded: frozenPdfFilesIncluded.length,
			signatures: input.source.signatures.length,
			pepAgreements: input.source.agreements.length,
			warranties: input.source.warranties.length,
			claims: input.source.claims.length,
			reclamations: input.source.reclamations.length,
			orthoHandoverActs: input.source.orthoActs.length,
			emkCopyRequests: input.source.copyRequests.length,
			imagingStudies: input.source.imaging.length,
		},
		frozenPdfFilesIncluded,
	};

	const addJsonEntry = (name: string, data: unknown) => {
		const json = JSON.stringify(
			data,
			(_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v),
			2,
		);
		zipfile.addBuffer(Buffer.from(json, "utf8"), name);
	};

	addJsonEntry("00-manifest.json", manifestJson);
	addJsonEntry("01-audit-chain-verification.json", input.source.auditChainCheck);
	addJsonEntry("02-patient-and-visits.json", {
		patient: {
			id: input.source.patient.id,
			fullName: input.source.patient.fullName,
			birthDate: input.source.patient.birthDate,
		},
		visits: input.source.visits,
		evidenceSnapshots: input.source.evidenceSnapshots,
	});
	addJsonEntry("03-diary-and-revisions-chain.json", {
		diaries: input.source.diaries,
		revisions: input.source.diaryRevisions,
	});
	addJsonEntry("04-documents-and-signatures.json", {
		pepAgreements: input.source.agreements,
		documents: input.source.documents.map((d) => ({
			id: d.id,
			kind: d.kind,
			title: d.title,
			status: d.status,
			issuedAt: d.issuedAt,
			issuedSnapshotSha256: d.issuedSnapshotSha256,
			frozenPdfPath: d.frozenPdfPath,
			frozenPdfSha256: d.frozenPdfSha256,
			stampedPdfPath: d.stampedPdfPath,
			legalSignatureClass: d.legalSignatureClass,
			doctorCertSerial: d.doctorCertSerial,
		})),
		signatures: input.source.signatures,
	});
	addJsonEntry("05-warranties-claims-reclamations.json", {
		warranties: input.source.warranties,
		checkupCycles: input.source.checkupCycles,
		claims: input.source.claims,
		reclamations: input.source.reclamations,
		orthoHandoverActs: input.source.orthoActs,
		emkCopyRequests: input.source.copyRequests,
	});
	if (input.body.includeMediaManifest) {
		addJsonEntry("06-imaging-manifest.json", input.source.imaging);
	}

	zipfile.end();

	const hash = createHash("sha256");
	await new Promise<void>((resolve, reject) => {
		const out = fs.createWriteStream(tmpPath);
		zipfile.outputStream.on("data", (chunk: Buffer) => {
			hash.update(chunk);
			const currentRss = process.memoryUsage().rss;
			if (currentRss > peakRss) peakRss = currentRss;
		});
		zipfile.outputStream.on("error", reject);
		out.on("error", reject);
		out.on("finish", resolve);
		zipfile.outputStream.pipe(out);
	});

	await fsp.rename(tmpPath, absZipPath);
	const stat = await fsp.stat(absZipPath);
	const peakAfter = process.memoryUsage().rss;
	if (peakAfter > peakRss) peakRss = peakAfter;

	return {
		zipStoragePath,
		zipSha256: hash.digest("hex"),
		zipSizeBytes: stat.size,
		peakRssDeltaBytes: Math.max(0, peakRss - rssStart),
		manifestJson,
	};
}

export async function recordJudicialDossierExportInTx(
	tx: TenantDb,
	params: {
		dossierId: string;
		organizationId: string;
		patientId: string;
		actorUserId?: string | null | undefined;
		body: CreateJudicialDossierBody;
		auditChainCheck: Awaited<
			ReturnType<typeof gatherJudicialDossierSourceInTx>
		>["auditChainCheck"];
		zipResult: Awaited<ReturnType<typeof streamJudicialDossierZipOffTx>>;
	},
) {
	const [created] = await tx
		.insert(judicialDossierExports)
		.values({
			id: params.dossierId,
			organizationId: params.organizationId,
			patientId: params.patientId,
			caseReference: params.body.caseReference ?? null,
			purpose: params.body.purpose,
			status: "ready",
			zipStoragePath: params.zipResult.zipStoragePath,
			zipSha256: params.zipResult.zipSha256,
			zipSizeBytes: BigInt(params.zipResult.zipSizeBytes),
			manifestJson: params.zipResult.manifestJson,
			auditChainVerified: params.auditChainCheck.valid,
			auditChainCheckedRows: params.auditChainCheck.checkedCount,
			auditChainBrokenReason: params.auditChainCheck.valid
				? null
				: params.auditChainCheck.reason,
			peakRssDeltaBytes: BigInt(params.zipResult.peakRssDeltaBytes),
			createdByUserId: params.actorUserId ?? null,
		})
		.returning();

	if (!created) {
		throw new MedLegalDomainError(
			500,
			"JudicialDossierInsertFailed",
			"Не удалось сохранить запись о судебном сейфе.",
		);
	}

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "judicial_dossier_export",
			entityId: created.id,
			action: "judicial_dossier.created",
			reason: `auditVerified:${params.auditChainCheck.valid};sha256:${params.zipResult.zipSha256.slice(0, 16)}`,
			actorUserId: params.actorUserId ?? null,
		},
		tx,
	);

	return created;
}

export async function getJudicialDossierByIdInTx(
	tx: TenantDb,
	organizationId: string,
	dossierId: string,
) {
	const [row] = await tx
		.select()
		.from(judicialDossierExports)
		.where(
			and(
				eq(judicialDossierExports.organizationId, organizationId),
				eq(judicialDossierExports.id, dossierId),
			),
		)
		.limit(1);
	return row ?? null;
}

export async function listJudicialDossiersInTx(
	tx: TenantDb,
	organizationId: string,
	patientId?: string | undefined,
) {
	return tx
		.select()
		.from(judicialDossierExports)
		.where(
			patientId
				? and(
						eq(judicialDossierExports.organizationId, organizationId),
						eq(judicialDossierExports.patientId, patientId),
					)
				: eq(judicialDossierExports.organizationId, organizationId),
		)
		.orderBy(desc(judicialDossierExports.createdAt))
		.limit(50);
}
