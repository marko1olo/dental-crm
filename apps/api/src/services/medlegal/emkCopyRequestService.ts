import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type {
	CreateEmkCopyRequestBody,
	IssueEmkCopyRequestBody,
} from "@dental/shared";
import { and, desc, eq, inArray } from "drizzle-orm";
import yazl from "yazl";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import type { TenantDb } from "../../db/rls.js";
import {
	generatedDocuments,
	medicalRecordCopyRequests,
	patients,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { UPLOADS_DIR } from "../../routes/fileModules/common.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../reports/managerReports/timezone.js";
import { MedLegalDomainError } from "./signingEngine/types.js";

function computeNextBusinessDayUtc(from: Date, timeZone: string): Date {
	const candidate = new Date(from.getTime());
	let added = 0;
	while (added < 1) {
		candidate.setUTCDate(candidate.getUTCDate() + 1);
		const weekday = new Intl.DateTimeFormat("en-US", {
			timeZone,
			weekday: "short",
		}).format(candidate);
		if (weekday !== "Sat" && weekday !== "Sun") {
			added += 1;
		}
	}
	return candidate;
}

export function computeEmkCopyStatutoryDeadline(
	requestedAt: Date,
	urgency: "standard_30d" | "urgent_1bd",
	timeZone: string,
): Date {
	if (urgency === "urgent_1bd") {
		return computeNextBusinessDayUtc(requestedAt, timeZone);
	}
	return new Date(requestedAt.getTime() + 30 * 24 * 3600_000);
}

function getEmkBundleRoot(): string {
	return path.resolve(
		process.env.DENTE_MEDLEGAL_VAULT_DIR ??
			path.join(UPLOADS_DIR, "medlegal-pdfs"),
	);
}

export async function createEmkCopyRequestInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId?: string | null | undefined;
		body: CreateEmkCopyRequestBody;
	},
) {
	const [patient] = await tx
		.select({ id: patients.id })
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

	const tz =
		(await clinicTimeZone(params.organizationId, tx)) ??
		DEFAULT_CLINIC_TIME_ZONE;
	const requestedAt = new Date();
	const statutoryDeadlineAt = computeEmkCopyStatutoryDeadline(
		requestedAt,
		params.body.urgency,
		tz,
	);

	const [created] = await tx
		.insert(medicalRecordCopyRequests)
		.values({
			organizationId: params.organizationId,
			patientId: patient.id,
			requesterKind: params.body.requesterKind,
			requesterFullName: params.body.requesterFullName,
			requesterDocumentRef: params.body.requesterDocumentRef ?? null,
			urgency: params.body.urgency,
			deliveryFormat: params.body.deliveryFormat,
			scopeDescription: params.body.scopeDescription,
			includeDicom: params.body.includeDicom,
			visitIdsJson: params.body.visitIds ?? [],
			status: "requested",
			requestedAt,
			statutoryDeadlineAt,
			createdByUserId: params.actorUserId ?? null,
		})
		.returning();

	if (!created) {
		throw new MedLegalDomainError(
			500,
			"EmkCopyRequestCreateFailed",
			"Не удалось зарегистрировать запрос копии медкарты.",
		);
	}

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "medical_record_copy_request",
			entityId: created.id,
			action: "emk_copy.requested",
			reason: `${params.body.urgency}:${params.body.deliveryFormat}`,
			actorUserId: params.actorUserId ?? null,
		},
		tx,
	);

	return created;
}

export async function loadEmkCopyExportSourceInTx(
	tx: TenantDb,
	organizationId: string,
	requestId: string,
) {
	const [reqRow] = await tx
		.select()
		.from(medicalRecordCopyRequests)
		.where(
			and(
				eq(medicalRecordCopyRequests.organizationId, organizationId),
				eq(medicalRecordCopyRequests.id, requestId),
			),
		)
		.limit(1);

	if (!reqRow) {
		throw new MedLegalDomainError(
			404,
			"EmkCopyRequestNotFound",
			"Запрос на выдачу копии ЭМК не найден.",
		);
	}

	const [patient] = await tx
		.select()
		.from(patients)
		.where(
			and(
				eq(patients.organizationId, organizationId),
				eq(patients.id, reqRow.patientId),
			),
		)
		.limit(1);

	const visitRows =
		reqRow.visitIdsJson.length > 0
			? await tx
					.select()
					.from(visits)
					.where(
						and(
							eq(visits.organizationId, organizationId),
							eq(visits.patientId, reqRow.patientId),
							inArray(visits.id, reqRow.visitIdsJson),
						),
					)
			: await tx
					.select()
					.from(visits)
					.where(
						and(
							eq(visits.organizationId, organizationId),
							eq(visits.patientId, reqRow.patientId),
						),
					);

	const diaryRows = await tx
		.select()
		.from(visitDiaries)
		.where(
			and(
				eq(visitDiaries.organizationId, organizationId),
				eq(visitDiaries.patientId, reqRow.patientId),
			),
		);

	const docRows = await tx
		.select({
			id: generatedDocuments.id,
			kind: generatedDocuments.kind,
			title: generatedDocuments.title,
			status: generatedDocuments.status,
			issuedAt: generatedDocuments.issuedAt,
			frozenPdfSha256: generatedDocuments.frozenPdfSha256,
		})
		.from(generatedDocuments)
		.where(
			and(
				eq(generatedDocuments.organizationId, organizationId),
				eq(generatedDocuments.patientId, reqRow.patientId),
			),
		);

	return { reqRow, patient: patient ?? null, visitRows, diaryRows, docRows };
}

export async function writeEmkCopyBundleOffTx(input: {
	organizationId: string;
	requestId: string;
	watermarkLabel: string;
	source: Awaited<ReturnType<typeof loadEmkCopyExportSourceInTx>>;
}): Promise<{
	copyBundlePath: string;
	copyBundleSha256: string;
	copyBundleSizeBytes: number;
}> {
	const root = getEmkBundleRoot();
	const relativePath = `${input.organizationId}/emk-copies/${input.requestId}.zip`;
	const absPath = path.resolve(root, relativePath);
	await fsp.mkdir(path.dirname(absPath), { recursive: true });
	const tmpPath = `${absPath}.${randomUUID()}.tmp`;

	const zipfile = new yazl.ZipFile();
	const manifest = {
		requestId: input.requestId,
		patientId: input.source.reqRow.patientId,
		requesterKind: input.source.reqRow.requesterKind,
		requesterFullName: input.source.reqRow.requesterFullName,
		watermarkLabel: input.watermarkLabel,
		urgency: input.source.reqRow.urgency,
		generatedAt: new Date().toISOString(),
		visitsCount: input.source.visitRows.length,
		diariesCount: input.source.diaryRows.length,
		documentsCount: input.source.docRows.length,
	};

	zipfile.addBuffer(
		Buffer.from(JSON.stringify(manifest, null, 2), "utf8"),
		"manifest.json",
	);
	zipfile.addBuffer(
		Buffer.from(
			JSON.stringify(
				{
					watermark: input.watermarkLabel,
					visits: input.source.visitRows,
					diaries: input.source.diaryRows,
					documents: input.source.docRows,
				},
				null,
				2,
			),
			"utf8",
		),
		"medical-record-extract.json",
	);
	zipfile.end();

	const hash = createHash("sha256");
	await new Promise<void>((resolve, reject) => {
		const out = fs.createWriteStream(tmpPath);
		zipfile.outputStream.on("data", (chunk: Buffer) => {
			hash.update(chunk);
		});
		zipfile.outputStream.on("error", reject);
		out.on("error", reject);
		out.on("finish", resolve);
		zipfile.outputStream.pipe(out);
	});

	await fsp.rename(tmpPath, absPath);
	const stat = await fsp.stat(absPath);

	return {
		copyBundlePath: relativePath,
		copyBundleSha256: hash.digest("hex"),
		copyBundleSizeBytes: stat.size,
	};
}

export async function finalizeEmkCopyIssueInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		requestId: string;
		actorUserId?: string | null | undefined;
		body: IssueEmkCopyRequestBody;
		watermarkLabel: string;
		bundle: {
			copyBundlePath: string;
			copyBundleSha256: string;
			copyBundleSizeBytes: number;
		};
	},
) {
	const now = new Date();
	const [updated] = await tx
		.update(medicalRecordCopyRequests)
		.set({
			status: "issued",
			issuedAt: now,
			issuedChannel: params.body.issuedChannel,
			watermarkLabel: params.watermarkLabel,
			copyBundlePath: params.bundle.copyBundlePath,
			copyBundleSha256: params.bundle.copyBundleSha256,
			copyBundleSizeBytes: BigInt(params.bundle.copyBundleSizeBytes),
			verificationNotes: params.body.verificationNotes ?? null,
			issuedByUserId: params.actorUserId ?? null,
			updatedAt: now,
		})
		.where(
			and(
				eq(medicalRecordCopyRequests.organizationId, params.organizationId),
				eq(medicalRecordCopyRequests.id, params.requestId),
			),
		)
		.returning();

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "medical_record_copy_request",
			entityId: params.requestId,
			action: "emk_copy.issued",
			reason: `${params.body.issuedChannel}:${params.bundle.copyBundleSha256.slice(0, 16)}`,
			actorUserId: params.actorUserId ?? null,
		},
		tx,
	);

	return updated ?? null;
}

export async function listEmkCopyRequestsInTx(
	tx: TenantDb,
	organizationId: string,
	patientId?: string | undefined,
) {
	return tx
		.select()
		.from(medicalRecordCopyRequests)
		.where(
			patientId
				? and(
						eq(medicalRecordCopyRequests.organizationId, organizationId),
						eq(medicalRecordCopyRequests.patientId, patientId),
					)
				: eq(medicalRecordCopyRequests.organizationId, organizationId),
		)
		.orderBy(desc(medicalRecordCopyRequests.createdAt))
		.limit(100);
}
