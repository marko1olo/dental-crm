import { and, eq, sql } from "drizzle-orm";
import { withTenantWriteCtx } from "../../../db/rls.js";
import * as schema from "../../../db/schema.js";
import { resolveUnmatchedImagingTaskInTx } from "../../../services/tasks/actionTaskMaterializer.js";
import type { StowStoreResult } from "./stowTypes.js";
import { persistStowSeriesAndInstance } from "./stowSeriesInstanceStorage.js";

export interface StowPersistParams {
	organizationId: string;
	parsed: {
		studyUid: string;
		seriesUid: string;
		sopInstanceUid: string;
		sopClassUid?: string | null | undefined;
		rows?: number | null | undefined;
		columns?: number | null | undefined;
		dicomPatientName?: string | null | undefined;
		dicomPatientId?: string | null | undefined;
		dicomBirthDate?: string | null | undefined;
	};
	resolvedPatientId: string | null;
	validDoctorId: string | null;
	validVisitId: string | null;
	staffId: string | null;
	operatorLabel: string;
	bindingStatus: "auto_bound" | "manual_bound" | "pending_review" | "unassigned";
	bindingConfidence: number;
	matchMethod: string;
	matchDetailsText: string;
	normalizedRelativePath: string;
	fileSizeOnDisk: number | undefined;
}

export async function persistStowDicomEntities(p: StowPersistParams): Promise<StowStoreResult> {
	return withTenantWriteCtx(p.organizationId, async (tx) => {
		// Serialize concurrent STOW-RS writes for the same study until DDL adds UNIQUE (org, dicom_study_uid).
		const studyLockKey = `dente_imaging_study:${p.organizationId}:${p.parsed.studyUid}`;
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtextextended(${studyLockKey}, 0))`,
		);

		// 1. Study
		let [study] = await tx
			.select({
				id: schema.imagingStudies.id,
				patientId: schema.imagingStudies.patientId,
			})
			.from(schema.imagingStudies)
			.where(
				and(
					eq(schema.imagingStudies.organizationId, p.organizationId),
					eq(schema.imagingStudies.dicomStudyUid, p.parsed.studyUid),
				),
			)
			.limit(1);

		const isResolvedBind =
			p.resolvedPatientId !== null &&
			(p.bindingStatus === "manual_bound" || p.bindingStatus === "auto_bound");

		if (!study) {
			const [createdStudy] = await tx
				.insert(schema.imagingStudies)
				.values({
					organizationId: p.organizationId,
					patientId: p.resolvedPatientId,
					doctorId: p.validDoctorId,
					visitId: p.validVisitId,
					kind: "cbct",
					title: `Исследование КЛКТ ${p.parsed.studyUid}`,
					capturedAt: new Date(),
					sourceKind: "dicomweb",
					sourceName: `STOW-RS${p.operatorLabel}`,
					status: isResolvedBind ? "available" : "needs_review",
					dicomStudyUid: p.parsed.studyUid,
					studyInstanceUid: p.parsed.studyUid,
					seriesInstanceUid: p.parsed.seriesUid,
					modality: "CT",
					seriesDescription: "STOW-RS CBCT Series",
					dimensions: p.parsed.rows && p.parsed.columns ? `${p.parsed.columns}x${p.parsed.rows}` : null,
					bindingStatus: p.bindingStatus,
					bindingConfidence: p.bindingConfidence,
					dicomPatientName: p.parsed.dicomPatientName,
					dicomPatientId: p.parsed.dicomPatientId,
					dicomBirthDate: p.parsed.dicomBirthDate,
					storagePath: p.normalizedRelativePath,
					fileSizeBytes: p.fileSizeOnDisk !== undefined ? BigInt(Math.round(p.fileSizeOnDisk)) : null,
					aiSummary: `Загружено через STOW-RS. Врач/Оператор: ${p.staffId ?? p.validDoctorId ?? "Клинический персонал"}. Сопоставление: ${p.matchMethod} (${p.matchDetailsText}).`,
				})
				.onConflictDoNothing()
				.returning({
					id: schema.imagingStudies.id,
					patientId: schema.imagingStudies.patientId,
				});

			if (createdStudy) {
				study = createdStudy;
			} else {
				const [winnerStudy] = await tx
					.select({
						id: schema.imagingStudies.id,
						patientId: schema.imagingStudies.patientId,
					})
					.from(schema.imagingStudies)
					.where(
						and(
							eq(schema.imagingStudies.organizationId, p.organizationId),
							eq(schema.imagingStudies.dicomStudyUid, p.parsed.studyUid),
						),
					)
					.limit(1);
				if (!winnerStudy) throw new Error("Не удалось создать запись исследования");
				study = winnerStudy;
			}
		} else {
			const shouldApplyBinding =
				isResolvedBind && (study.patientId === null || p.bindingStatus === "manual_bound");
			await tx
				.update(schema.imagingStudies)
				.set({
					storagePath: p.normalizedRelativePath,
					studyInstanceUid: p.parsed.studyUid,
					seriesInstanceUid: p.parsed.seriesUid,
					modality: "CT",
					...(shouldApplyBinding
						? {
								patientId: p.resolvedPatientId,
								bindingStatus: p.bindingStatus,
								bindingConfidence: p.bindingConfidence,
								status: "available" as const,
							}
						: {}),
					...(p.fileSizeOnDisk !== undefined
						? { fileSizeBytes: BigInt(Math.round(p.fileSizeOnDisk)) }
						: {}),
					dimensions:
						p.parsed.rows && p.parsed.columns ? `${p.parsed.columns}x${p.parsed.rows}` : undefined,
				})
				.where(
					and(
						eq(schema.imagingStudies.id, study.id),
						eq(schema.imagingStudies.organizationId, p.organizationId),
					),
				);
		}

		if (isResolvedBind) {
			await resolveUnmatchedImagingTaskInTx(tx, p.organizationId, study.id, "bound");
		}

		// 2. Series & Instance in the same atomic transaction
		const { seriesId, instanceId } = await persistStowSeriesAndInstance({
			tx,
			organizationId: p.organizationId,
			studyId: study.id,
			seriesUid: p.parsed.seriesUid,
			sopInstanceUid: p.parsed.sopInstanceUid,
			sopClassUid: p.parsed.sopClassUid,
			normalizedRelativePath: p.normalizedRelativePath,
			rows: p.parsed.rows ?? undefined,
			columns: p.parsed.columns ?? undefined,
		});

		return {
			studyUid: p.parsed.studyUid,
			seriesUid: p.parsed.seriesUid,
			sopInstanceUid: p.parsed.sopInstanceUid,
			sopClassUid: p.parsed.sopClassUid ?? "1.2.840.10008.5.1.4.1.1.1",
			storagePath: p.normalizedRelativePath,
			studyId: study.id,
			seriesId,
			instanceId,
			patientId: p.resolvedPatientId,
			matchMethod: p.matchMethod,
			bindingStatus: p.bindingStatus,
			bindingConfidence: p.bindingConfidence,
		};
	});
}
