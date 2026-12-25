import {
	evaluateIprSafety,
	hammingDistanceHex64,
	type CreateOrthoActivationInput,
	type CreateOrthoTimelapseInput,
	type SubmitDoctorCheckinVerdictInput,
	type SubmitPatientAlignerCheckinInput,
} from "@dental/shared";
import { and, asc, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import {
	documentSignatures,
	orthoActivationLogs,
	orthoTimelapseExports,
	orthoTreatmentCourses,
	patientAlignerHomeCheckins,
	patients,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { sendZeroPhiPushToPatient } from "../whitelabel/webPushService.js";
import { AestheticPerioServiceError } from "./perioTimelineAndRecallService.js";

const logger = createApiLogger("orthoCockpitAndMonitoringService");

async function assertOrthoPatient(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
) {
	const [pat] = await tx
		.select({ id: patients.id, fullName: patients.fullName })
		.from(patients)
		.where(and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)))
		.limit(1);
	if (!pat) {
		throw new AestheticPerioServiceError(
			404,
			"PatientNotFound",
			"Пациент не найден.",
		);
	}
	return pat;
}

async function assertOrthoCourseBelongsToPatient(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
	courseId: string,
) {
	const [course] = await tx
		.select({ id: orthoTreatmentCourses.id })
		.from(orthoTreatmentCourses)
		.where(
			and(
				eq(orthoTreatmentCourses.id, courseId),
				eq(orthoTreatmentCourses.organizationId, organizationId),
				eq(orthoTreatmentCourses.patientId, patientId),
			),
		)
		.limit(1);
	if (!course) {
		throw new AestheticPerioServiceError(
			404,
			"OrthoCourseNotFound",
			"Ортодонтический курс не найден в карте этого пациента.",
		);
	}
}

export async function listOrthoActivations(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
) {
	await assertOrthoPatient(tx, organizationId, patientId);
	return tx
		.select()
		.from(orthoActivationLogs)
		.where(
			and(
				eq(orthoActivationLogs.organizationId, organizationId),
				eq(orthoActivationLogs.patientId, patientId),
			),
		)
		.orderBy(desc(orthoActivationLogs.activationDate))
		.limit(60);
}

export async function createOrthoActivation(
	tx: TenantDb,
	organizationId: string,
	userId: string | null,
	patientId: string,
	input: CreateOrthoActivationInput,
) {
	await assertOrthoPatient(tx, organizationId, patientId);
	if (input.courseId) {
		await assertOrthoCourseBelongsToPatient(tx, organizationId, patientId, input.courseId);
	}
	const iprSafety = evaluateIprSafety(input.iprPerformedJson);

	const [created] = await tx
		.insert(orthoActivationLogs)
		.values({
			organizationId,
			patientId,
			courseId: input.courseId ?? null,
			visitId: input.visitId ?? null,
			performedByUserId: userId,
			arch: input.arch,
			activationDate: input.activationDate ? new Date(input.activationDate) : new Date(),
			upperWireSpec: input.upperWireSpec ?? null,
			lowerWireSpec: input.lowerWireSpec ?? null,
			alignerStepNumber: input.alignerStepNumber ?? null,
			elasticsConfig: input.elasticsConfig ?? null,
			iprPerformedJson: input.iprPerformedJson,
			iprTotalMm: iprSafety.totalMm.toFixed(2),
			iprSoftWarning: iprSafety.hasExcessSiteWarning,
			attachmentsJson: input.attachmentsJson,
			tadPositionsFdi: input.tadPositionsFdi,
			retentionPlan: input.retentionPlan ?? null,
			milestoneFeeKopecks: BigInt(input.milestoneFeeKopecks),
			consumablesWrittenOff: input.consumablesWrittenOff,
			nextActivationDueAt: input.nextActivationDueAt
				? new Date(input.nextActivationDueAt)
				: null,
			notes: input.notes ?? null,
		})
		.returning();

	if (!created) {
		throw new AestheticPerioServiceError(
			500,
			"OrthoActivationCreateFailed",
			"Не удалось сохранить запись об активации.",
		);
	}

	return {
		activation: created,
		iprSafety,
	};
}

export async function submitPatientAlignerCheckin(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
	input: SubmitPatientAlignerCheckinInput,
) {
	await assertOrthoPatient(tx, organizationId, patientId);
	if (input.orthoCourseId) {
		await assertOrthoCourseBelongsToPatient(tx, organizationId, patientId, input.orthoCourseId);
	}

	const [prev] = await tx
		.select({
			id: patientAlignerHomeCheckins.id,
			dhashFront: patientAlignerHomeCheckins.dhashFront,
			dhashLeft: patientAlignerHomeCheckins.dhashLeft,
			dhashRight: patientAlignerHomeCheckins.dhashRight,
		})
		.from(patientAlignerHomeCheckins)
		.where(
			and(
				eq(patientAlignerHomeCheckins.organizationId, organizationId),
				eq(patientAlignerHomeCheckins.patientId, patientId),
			),
		)
		.orderBy(desc(patientAlignerHomeCheckins.createdAt))
		.limit(1);

	let duplicatePhotoWarning = false;
	if (prev) {
		const comparisons: Array<[string | undefined, string | null]> = [
			[input.front.dHash, prev.dhashFront],
			[input.left.dHash, prev.dhashLeft],
			[input.right.dHash, prev.dhashRight],
		];
		for (const [currHash, prevHash] of comparisons) {
			if (currHash && prevHash) {
				const dist = hammingDistanceHex64(currHash, prevHash);
				if (dist !== null && dist <= 4) {
					duplicatePhotoWarning = true;
					break;
				}
			}
		}
	}

	const [created] = await tx
		.insert(patientAlignerHomeCheckins)
		.values({
			organizationId,
			patientId,
			orthoCourseId: input.orthoCourseId ?? null,
			alignerStep: input.alignerStep,
			deviceType: input.deviceType,
			photoFrontKey: input.front.imageDataUri,
			photoLeftKey: input.left.imageDataUri,
			photoRightKey: input.right.imageDataUri,
			angleFrontStorageKey: input.front.imageDataUri,
			angleLeftStorageKey: input.left.imageDataUri,
			angleRightStorageKey: input.right.imageDataUri,
			dhashFront: input.front.dHash ?? null,
			dhashLeft: input.left.dHash ?? null,
			dhashRight: input.right.dHash ?? null,
			blurVarianceFront:
				input.front.blurVariance !== undefined
					? input.front.blurVariance.toFixed(2)
					: null,
			blurVarianceLeft:
				input.left.blurVariance !== undefined
					? input.left.blurVariance.toFixed(2)
					: null,
			blurVarianceRight:
				input.right.blurVariance !== undefined
					? input.right.blurVariance.toFixed(2)
					: null,
			patientPainScore: input.patientPainScore ?? null,
			fitStatus: "pending_review",
			trackingStatus: "pending_review",
			doctorComment: input.notes ?? null,
		})
		.returning();

	if (!created) {
		throw new AestheticPerioServiceError(
			500,
			"CheckinSaveFailed",
			"Не удалось сохранить фотоотчёт.",
		);
	}

	return {
		checkin: created,
		duplicatePhotoWarning,
	};
}

export async function listOrthoRemoteInbox(
	tx: TenantDb,
	organizationId: string,
	statusFilter?: string,
) {
	const trackingStatusFilterSchema = z.enum([
		"pending_review",
		"approved_next_stage",
		"hold_wear_extra_days",
		"urgent_visit_required",
		"retake_photo",
	]);
	const parsedStatus =
		statusFilter && statusFilter !== "all"
			? trackingStatusFilterSchema.safeParse(statusFilter)
			: null;

	const rows = await tx
		.select({
			id: patientAlignerHomeCheckins.id,
			patientId: patientAlignerHomeCheckins.patientId,
			patientName: patients.fullName,
			orthoCourseId: patientAlignerHomeCheckins.orthoCourseId,
			alignerStep: patientAlignerHomeCheckins.alignerStep,
			deviceType: patientAlignerHomeCheckins.deviceType,
			angleFrontStorageKey: patientAlignerHomeCheckins.angleFrontStorageKey,
			angleLeftStorageKey: patientAlignerHomeCheckins.angleLeftStorageKey,
			angleRightStorageKey: patientAlignerHomeCheckins.angleRightStorageKey,
			blurVarianceFront: patientAlignerHomeCheckins.blurVarianceFront,
			blurVarianceLeft: patientAlignerHomeCheckins.blurVarianceLeft,
			blurVarianceRight: patientAlignerHomeCheckins.blurVarianceRight,
			patientPainScore: patientAlignerHomeCheckins.patientPainScore,
			trackingStatus: patientAlignerHomeCheckins.trackingStatus,
			doctorVerdict: patientAlignerHomeCheckins.doctorVerdict,
			doctorComment: patientAlignerHomeCheckins.doctorComment,
			annotationsJson: patientAlignerHomeCheckins.annotationsJson,
			nextStageUnlocked: patientAlignerHomeCheckins.nextStageUnlocked,
			createdAt: patientAlignerHomeCheckins.createdAt,
		})
		.from(patientAlignerHomeCheckins)
		.innerJoin(patients, eq(patientAlignerHomeCheckins.patientId, patients.id))
		.where(
			parsedStatus?.success
				? and(
						eq(patientAlignerHomeCheckins.organizationId, organizationId),
						eq(patientAlignerHomeCheckins.trackingStatus, parsedStatus.data),
					)
				: eq(patientAlignerHomeCheckins.organizationId, organizationId),
		)
		.orderBy(desc(patientAlignerHomeCheckins.createdAt))
		.limit(60);

	// Load historical checkins for all patients in a single batched window query (0 N+1 queries)
	const allPatientIds = Array.from(new Set(rows.map((r) => r.patientId)));
	const previousByCheckinId = new Map<
		string,
		{
			id: string;
			alignerStep: number;
			front: string | null;
			left: string | null;
			right: string | null;
			createdAt: Date;
		}
	>();

	if (allPatientIds.length > 0) {
		const rankedHistory = tx.$with("ranked_ortho_checkin_history").as(
			tx
				.select({
					id: patientAlignerHomeCheckins.id,
					patientId: patientAlignerHomeCheckins.patientId,
					alignerStep: patientAlignerHomeCheckins.alignerStep,
					front: patientAlignerHomeCheckins.angleFrontStorageKey,
					left: patientAlignerHomeCheckins.angleLeftStorageKey,
					right: patientAlignerHomeCheckins.angleRightStorageKey,
					createdAt: patientAlignerHomeCheckins.createdAt,
					rn: sql<number>`row_number() over (partition by ${patientAlignerHomeCheckins.patientId} order by ${patientAlignerHomeCheckins.createdAt} desc, ${patientAlignerHomeCheckins.id} desc)`.as(
						"rn",
					),
				})
				.from(patientAlignerHomeCheckins)
				.where(
					and(
						eq(patientAlignerHomeCheckins.organizationId, organizationId),
						inArray(patientAlignerHomeCheckins.patientId, allPatientIds),
					),
				),
		);

		const batchedHistory = await tx
			.with(rankedHistory)
			.select({
				id: rankedHistory.id,
				patientId: rankedHistory.patientId,
				alignerStep: rankedHistory.alignerStep,
				front: rankedHistory.front,
				left: rankedHistory.left,
				right: rankedHistory.right,
				createdAt: rankedHistory.createdAt,
			})
			.from(rankedHistory)
			.where(lte(rankedHistory.rn, 12))
			.orderBy(
				asc(rankedHistory.patientId),
				desc(rankedHistory.createdAt),
				desc(rankedHistory.id),
			);

		const historyByPatient = new Map<string, typeof batchedHistory>();
		for (const entry of batchedHistory) {
			const bucket = historyByPatient.get(entry.patientId);
			if (bucket) {
				bucket.push(entry);
			} else {
				historyByPatient.set(entry.patientId, [entry]);
			}
		}

		for (const history of historyByPatient.values()) {
			for (let i = 0; i < history.length; i += 1) {
				const cur = history[i];
				const prev = history[i + 1];
				if (cur && prev) {
					previousByCheckinId.set(cur.id, {
						id: prev.id,
						alignerStep: prev.alignerStep,
						front: prev.front,
						left: prev.left,
						right: prev.right,
						createdAt: prev.createdAt,
					});
				}
			}
		}
	}

	return rows.map((row) => {
		const prev = previousByCheckinId.get(row.id) ?? null;
		return {
			...row,
			createdAt: row.createdAt.toISOString(),
			previousCheckin: prev
				? {
						id: prev.id,
						alignerStep: prev.alignerStep,
						angleFrontStorageKey: prev.front,
						angleLeftStorageKey: prev.left,
						angleRightStorageKey: prev.right,
						createdAt: prev.createdAt.toISOString(),
					}
				: null,
		};
	});
}

function getZeroPhiPushBodyForVerdict(
	verdict: SubmitDoctorCheckinVerdictInput["verdict"],
): string {
	switch (verdict) {
		case "approved_next_stage":
			return "Фото проверено — можно переходить к следующему этапу";
		case "hold_wear_extra_days":
			return "Врач рекомендовал продолжить текущий этап ещё несколько дней";
		case "urgent_visit_required":
			return "Врач просит записаться на очный осмотр в клинику";
		case "retake_photo":
			return "Врач попросил переснять фотоотчёт в личном кабинете";
	}
}

export async function decideCheckinVerdict(params: {
	organizationId: string;
	checkinId: string;
	userId: string | null;
	input: SubmitDoctorCheckinVerdictInput;
}) {
	const now = new Date();
	const nextUnlocked = params.input.verdict === "approved_next_stage";

	const updated = await withTenantWriteCtx(params.organizationId, async (tx) => {
		const [row] = await tx
			.update(patientAlignerHomeCheckins)
			.set({
				doctorVerdict: params.input.verdict,
				trackingStatus: params.input.verdict,
				fitStatus: params.input.verdict,
				doctorComment: params.input.comment ?? null,
				doctorFeedback: params.input.comment ?? null,
				annotationsJson: params.input.annotations,
				verdictDecidedAt: now,
				verdictDecidedBy: params.userId,
				reviewedAt: now,
				reviewedBy: params.userId,
				nextStageUnlocked: nextUnlocked,
				updatedAt: now,
			})
			.where(
				and(
					eq(patientAlignerHomeCheckins.id, params.checkinId),
					eq(patientAlignerHomeCheckins.organizationId, params.organizationId),
				),
			)
			.returning();

		if (!row) {
			throw new AestheticPerioServiceError(
				404,
				"CheckinNotFound",
				"Фотоотчёт не найден.",
			);
		}

		if (nextUnlocked && row.orthoCourseId) {
			await tx
				.update(orthoTreatmentCourses)
				.set({
					completedStepsCount: row.alignerStep,
					updatedAt: now,
				})
				.where(
					and(
						eq(orthoTreatmentCourses.id, row.orthoCourseId),
						eq(orthoTreatmentCourses.organizationId, params.organizationId),
					),
				);
		}

		return row;
	});

	// Dispatch 0-PHI WebPush notification strictly AFTER PG TX commit
	let pushDispatched = false;
	try {
		const pushRes = await sendZeroPhiPushToPatient({
			organizationId: params.organizationId,
			patientId: updated.patientId,
			trigger: {
				title: "Кабинет клиники",
				body: getZeroPhiPushBodyForVerdict(params.input.verdict),
				url: "/portal",
				tag: "ortho-checkin-verdict",
			},
		});
		pushDispatched = pushRes.sentCount > 0;
	} catch (pushErr) {
		logger.warn(
			{ err: safeLogError(pushErr), organizationId: params.organizationId, checkinId: updated.id },
			"Failed to dispatch 0-PHI patient push for ortho check-in verdict",
		);
		pushDispatched = false;
	}

	return {
		checkin: updated,
		pushDispatched,
	};
}

export async function listOrthoTimelapseExports(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
) {
	await assertOrthoPatient(tx, organizationId, patientId);
	return tx
		.select()
		.from(orthoTimelapseExports)
		.where(
			and(
				eq(orthoTimelapseExports.organizationId, organizationId),
				eq(orthoTimelapseExports.patientId, patientId),
			),
		)
		.orderBy(desc(orthoTimelapseExports.createdAt))
		.limit(20);
}

export async function createOrthoTimelapseExport(
	tx: TenantDb,
	organizationId: string,
	userId: string | null,
	patientId: string,
	input: CreateOrthoTimelapseInput,
) {
	await assertOrthoPatient(tx, organizationId, patientId);

	if (input.audienceScope === "clinic_portfolio_public") {
		if (!input.consentSignatureId) {
			throw new AestheticPerioServiceError(
				422,
				"CONSENT_152_1_GK_RF_REQUIRED",
				"Для публикации в портфолио клиники требуется действующее согласие пациента (ст. 152.1 ГК РФ).",
			);
		}
		const [sig] = await tx
			.select({
				id: documentSignatures.id,
				revokedAt: documentSignatures.revokedAt,
				patientId: documentSignatures.patientId,
			})
			.from(documentSignatures)
			.where(
				and(
					eq(documentSignatures.id, input.consentSignatureId),
					eq(documentSignatures.organizationId, organizationId),
					isNull(documentSignatures.revokedAt),
				),
			)
			.limit(1);

		if (!sig || (sig.patientId && sig.patientId !== patientId)) {
			throw new AestheticPerioServiceError(
				422,
				"CONSENT_152_1_GK_RF_REVOKED_OR_INVALID",
				"Согласие на публикацию (ст. 152.1 ГК РФ) отсутствует или было отозвано.",
			);
		}
	}

	const [created] = await tx
		.insert(orthoTimelapseExports)
		.values({
			organizationId,
			patientId,
			courseId: input.courseId ?? null,
			audienceScope: input.audienceScope,
			consentSignatureId: input.consentSignatureId ?? null,
			consentRevokedAt: null,
			eyeBlurApplied: input.eyeBlurApplied,
			cropPreset: input.cropPreset,
			frameIdsJson: input.frameIds,
			exportFormat: input.exportFormat,
			storageKey: `timelapse:${patientId}:${Date.now()}.${input.exportFormat}`,
			createdBy: userId,
		})
		.returning();

	if (!created) {
		throw new AestheticPerioServiceError(
			500,
			"TimelapseExportFailed",
			"Не удалось сформировать таймлапс.",
		);
	}

	return created;
}
