import {
	calculateKopecksSharePercent,
	cleanDigits,
	type DmsPreflightLegalBody,
	type GenerateVkkAuditBody,
	type VkkAuditMode,
} from "@dental/shared";
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import type { TenantDb } from "../../db/rls.js";
import {
	dmsBillingRegistries,
	dmsGuaranteeLetters,
	dmsRegistryItems,
	imagingStudies,
	organizations,
	treatmentItems,
	users,
	visits,
	vkkQualityAudits,
	type VkkQualityAuditRow,
} from "../../db/schema.js";
import { getClinicSettingsFromDb } from "../../db/settingsQuery.js";
import { serializeBigIntValue, toSafeKopecksNumber } from "../../core/safeJson.js";
import {
	BOOKABLE_CLINICAL_ROLES,
	isBookableClinician,
} from "../../routes/publicBooking/slotAvailabilityEngine.js";
import { evaluateVisitClinicalEvidenceInTx } from "./clinicalEvidenceScorer.js";
import { MedLegalDomainError } from "./signingEngine/types.js";

export async function listVkkQualityAuditsInTx(
	tx: TenantDb,
	organizationId: string,
): Promise<VkkQualityAuditRow[]> {
	return tx
		.select()
		.from(vkkQualityAudits)
		.where(eq(vkkQualityAudits.organizationId, organizationId))
		.orderBy(desc(vkkQualityAudits.quarterKey), desc(vkkQualityAudits.createdAt))
		.limit(24);
}

export async function generateVkkAuditInTx(
	tx: TenantDb,
	organizationId: string,
	actorUserId: string | null,
	body: GenerateVkkAuditBody,
): Promise<VkkQualityAuditRow> {
	const settings = await getClinicSettingsFromDb(organizationId, tx);
	const [orgRow] = await tx
		.select({ clinicMode: organizations.clinicMode })
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);
	const candidateDoctors = await tx
		.select({
			role: users.role,
			specialties: users.specialties,
			isMedicalWorker: users.isMedicalWorker,
		})
		.from(users)
		.where(
			and(
				eq(users.organizationId, organizationId),
				eq(users.isActive, true),
				inArray(users.role, [...BOOKABLE_CLINICAL_ROLES]),
			),
		)
		.orderBy(asc(users.createdAt), asc(users.id))
		.limit(100);

	const innDigits = cleanDigits(settings.profile.inn);
	const activeDoctorsCount = candidateDoctors.filter(
		(doc) =>
			doc.isMedicalWorker !== false &&
			isBookableClinician(doc.role, orgRow?.clinicMode, doc.specialties),
	).length;
	const resolvedMode: VkkAuditMode =
		body.auditMode ??
		(innDigits.length === 12 && activeDoctorsCount <= 1
			? "solo_ip"
			: "committee");

	const sampledVisits = await tx
		.select({
			id: visits.id,
			patientId: visits.patientId,
			createdAt: visits.createdAt,
		})
		.from(visits)
		.where(eq(visits.organizationId, organizationId))
		.orderBy(desc(visits.createdAt))
		.limit(body.sampleSize);

	const findings: Array<Record<string, unknown>> = [];
	let scoreSum = 0;

	for (const v of sampledVisits) {
		const score = await evaluateVisitClinicalEvidenceInTx(tx, {
			organizationId,
			visitId: v.id,
			actorUserId,
			persistSnapshot: false,
		});
		scoreSum += score.scorePercent;
		if (score.missingRequiredCodes.length > 0 || score.scorePercent < 100) {
			findings.push({
				visitId: v.id,
				patientId: v.patientId,
				scorePercent: score.scorePercent,
				missingRequiredCodes: score.missingRequiredCodes,
				missingRequiredTitlesRu: score.missingRequiredTitlesRu,
			});
		}
	}

	const meanScore =
		sampledVisits.length > 0
			? Number((scoreSum / sampledVisits.length).toFixed(2))
			: 100;

	const dmsRegistries = await tx
		.select({
			id: dmsBillingRegistries.id,
			status: dmsBillingRegistries.status,
			totalInsurerClaimedKopecks: dmsBillingRegistries.totalInsurerClaimedKopecks,
			totalMeeDeductedKopecks: dmsBillingRegistries.totalMeeDeductedKopecks,
		})
		.from(dmsBillingRegistries)
		.where(eq(dmsBillingRegistries.organizationId, organizationId))
		.orderBy(desc(dmsBillingRegistries.createdAt))
		.limit(50);

	let totalClaimedKopecks = 0n;
	let totalMeeDeductedKopecks = 0n;
	for (const reg of dmsRegistries) {
		totalClaimedKopecks += reg.totalInsurerClaimedKopecks;
		totalMeeDeductedKopecks += reg.totalMeeDeductedKopecks;
	}

	const dmsMeeSummary: Record<string, unknown> = {
		registriesCount: dmsRegistries.length,
		totalClaimedKopecks: serializeBigIntValue(totalClaimedKopecks),
		totalMeeDeductedKopecks: serializeBigIntValue(totalMeeDeductedKopecks),
		meeDeductionSharePercent: calculateKopecksSharePercent(
			totalMeeDeductedKopecks,
			totalClaimedKopecks,
			2,
		),
	};

	const autoMeasures: Array<Record<string, unknown>> = (
		body.correctiveMeasures ?? []
	).map((title) => ({ title, source: "manual" }));
	if (findings.length > 0 && autoMeasures.length === 0) {
		autoMeasures.push({
			title: `Дозаполнить клинико-правовой профиль по ${findings.length} приёмам выборки (ИДС, МКБ-10, снимки).`,
			source: "auto_vkk_785n",
		});
	}

	const now = new Date();
	const [existing] = await tx
		.select()
		.from(vkkQualityAudits)
		.where(
			and(
				eq(vkkQualityAudits.organizationId, organizationId),
				eq(vkkQualityAudits.quarterKey, body.quarterKey),
			),
		)
		.limit(1);

	const nextStatus = body.signImmediately ? "signed" : "draft";
	const [saved] = existing
		? await tx
				.update(vkkQualityAudits)
				.set({
					auditMode: resolvedMode,
					status: nextStatus,
					sampledVisitsCount: sampledVisits.length,
					meanEvidenceScore: meanScore.toFixed(2),
					findingsJson: findings,
					dmsMeeSummaryJson: dmsMeeSummary,
					correctivePlanJson: autoMeasures,
					signedByUserId: body.signImmediately ? actorUserId : existing.signedByUserId,
					signedAt: body.signImmediately ? now : existing.signedAt,
					updatedAt: now,
				})
				.where(
					and(
						eq(vkkQualityAudits.organizationId, organizationId),
						eq(vkkQualityAudits.id, existing.id),
					),
				)
				.returning()
		: await tx
				.insert(vkkQualityAudits)
				.values({
					organizationId,
					quarterKey: body.quarterKey,
					auditMode: resolvedMode,
					status: nextStatus,
					sampledVisitsCount: sampledVisits.length,
					meanEvidenceScore: meanScore.toFixed(2),
					findingsJson: findings,
					dmsMeeSummaryJson: dmsMeeSummary,
					correctivePlanJson: autoMeasures,
					signedByUserId: body.signImmediately ? actorUserId : null,
					signedAt: body.signImmediately ? now : null,
				})
				.returning();

	if (!saved) {
		throw new MedLegalDomainError(
			500,
			"VkkAuditSaveFailed",
			"Не удалось сохранить квартальный протокол ВКК (Приказ МЗ № 785н).",
		);
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "vkk_quality_audit",
			entityId: saved.id,
			action: "VKK_785N_QUARTERLY_AUDIT_GENERATED",
			reason: `Квартал=${body.quarterKey}, режим=${resolvedMode}, выборка=${sampledVisits.length}, ср.балл=${meanScore}%`,
			actorUserId,
		},
		tx,
	);

	return saved;
}

export interface DmsPreflightDefect {
	itemId: string;
	patientFullName: string;
	serviceName: string;
	severity: "blocker" | "warning";
	code: string;
	message: string;
	estimatedMeeRiskKopecks: number;
}

const ENDO_OR_SURGERY_PATTERN =
	/(пульпит|эндодонт|канал|удален|имплант|резекц|синус|остеопласт|хирург)/i;

export async function preflightDmsRegistryLegalInTx(
	tx: TenantDb,
	organizationId: string,
	registryId: string,
	actorUserId: string | null,
	body: DmsPreflightLegalBody,
): Promise<{
	registryId: string;
	registryNumber: string;
	itemsChecked: number;
	readyForSubmission: boolean;
	totalClaimedKopecks: number;
	totalMeeRiskKopecks: number;
	defects: DmsPreflightDefect[];
}> {
	const [registry] = await tx
		.select()
		.from(dmsBillingRegistries)
		.where(
			and(
				eq(dmsBillingRegistries.organizationId, organizationId),
				eq(dmsBillingRegistries.id, registryId),
			),
		)
		.limit(1);

	if (!registry) {
		throw new MedLegalDomainError(
			404,
			"DmsRegistryNotFound",
			"Реестр ДМС не найден.",
		);
	}

	const items = await tx
		.select()
		.from(dmsRegistryItems)
		.where(
			and(
				eq(dmsRegistryItems.organizationId, organizationId),
				eq(dmsRegistryItems.registryId, registryId),
			),
		);

	const treatmentItemIds = items
		.map((i) => i.treatmentItemId)
		.filter((v): v is string => typeof v === "string" && v.length > 0);
	const visitByTreatmentItem = new Map<string, string>();
	if (treatmentItemIds.length > 0) {
		const tiRows = await tx
			.select({ id: treatmentItems.id, visitId: treatmentItems.visitId })
			.from(treatmentItems)
			.where(
				and(
					eq(treatmentItems.organizationId, organizationId),
					inArray(treatmentItems.id, treatmentItemIds),
				),
			);
		for (const row of tiRows) {
			if (row.visitId) visitByTreatmentItem.set(row.id, row.visitId);
		}
	}

	const guaranteeIds = items
		.map((i) => i.guaranteeLetterId)
		.filter((v): v is string => typeof v === "string" && v.length > 0);
	const guaranteeMap = new Map<
		string,
		{ status: string; remainingKopecks: number }
	>();
	if (guaranteeIds.length > 0) {
		const glRows = await tx
			.select({
				id: dmsGuaranteeLetters.id,
				status: dmsGuaranteeLetters.status,
				maxCoverageKopecks: dmsGuaranteeLetters.maxCoverageKopecks,
				usedAmountKopecks: dmsGuaranteeLetters.usedAmountKopecks,
			})
			.from(dmsGuaranteeLetters)
			.where(
				and(
					eq(dmsGuaranteeLetters.organizationId, organizationId),
					inArray(dmsGuaranteeLetters.id, guaranteeIds),
				),
			);
		for (const gl of glRows) {
			guaranteeMap.set(gl.id, {
				status: gl.status,
				remainingKopecks: Math.max(
					0,
					Number(gl.maxCoverageKopecks - gl.usedAmountKopecks),
				),
			});
		}
	}

	const defects: DmsPreflightDefect[] = [];
	const visitScoreCache = new Map<
		string,
		Awaited<ReturnType<typeof evaluateVisitClinicalEvidenceInTx>>
	>();
	const visitImagingCache = new Map<string, number>();

	let totalClaimedKopecksBig = 0n;

	for (const item of items) {
		totalClaimedKopecksBig += item.insurerClaimedKopecks;
		const itemClaimedNum = toSafeKopecksNumber(item.insurerClaimedKopecks);

		if (!item.diagnosisMkb10.trim()) {
			defects.push({
				itemId: item.id,
				patientFullName: item.patientFullName,
				serviceName: item.serviceName,
				severity: "blocker",
				code: "DMS_MISSING_MKB10",
				message: "Не указан код диагноза МКБ-10 (риск 100% снятия при МЭЭ).",
				estimatedMeeRiskKopecks: itemClaimedNum,
			});
		}

		if (!item.serviceCode804n.trim()) {
			defects.push({
				itemId: item.id,
				patientFullName: item.patientFullName,
				serviceName: item.serviceName,
				severity: "blocker",
				code: "DMS_MISSING_804N_CODE",
				message: "Не указан код номенклатуры медицинских услуг.",
				estimatedMeeRiskKopecks: itemClaimedNum,
			});
		}

		if (!item.letterNumber.trim() && !item.guaranteeLetterId) {
			defects.push({
				itemId: item.id,
				patientFullName: item.patientFullName,
				serviceName: item.serviceName,
				severity: "warning",
				code: "DMS_NO_GUARANTEE_LETTER",
				message: "Отсутствует ссылка на гарантийное письмо (ГП) страховой компании.",
				estimatedMeeRiskKopecks: itemClaimedNum,
			});
		} else if (item.guaranteeLetterId) {
			const gl = guaranteeMap.get(item.guaranteeLetterId);
			if (gl && item.insurerClaimedKopecks > BigInt(gl.remainingKopecks)) {
				defects.push({
					itemId: item.id,
					patientFullName: item.patientFullName,
					serviceName: item.serviceName,
					severity: "blocker",
					code: "DMS_GUARANTEE_LIMIT_EXCEEDED",
					message: `Сумма к выставлению (${item.insurerClaimedKopecks} коп.) превышает остаток лимита по ГП (${gl.remainingKopecks} коп.).`,
					estimatedMeeRiskKopecks: itemClaimedNum - gl.remainingKopecks,
				});
			}
		}

		const visitId = item.treatmentItemId
			? visitByTreatmentItem.get(item.treatmentItemId)
			: undefined;

		if (visitId) {
			let score = visitScoreCache.get(visitId);
			if (!score) {
				score = await evaluateVisitClinicalEvidenceInTx(tx, {
					organizationId,
					visitId,
					actorUserId,
					persistSnapshot: false,
				});
				visitScoreCache.set(visitId, score);
			}

			if (
				body.requireSignedIds &&
				score.missingRequiredCodes.some((c) => c.includes("ids") || c.includes("consent"))
			) {
				defects.push({
					itemId: item.id,
					patientFullName: item.patientFullName,
					serviceName: item.serviceName,
					severity: "blocker",
					code: "DMS_MISSING_SIGNED_IDS",
					message: "В карте приёма отсутствует подписанное ИДС на медицинское вмешательство.",
					estimatedMeeRiskKopecks: itemClaimedNum,
				});
			}

			if (
				body.requireImagingForEndoAndSurgery &&
				ENDO_OR_SURGERY_PATTERN.test(item.serviceName)
			) {
				let imgCount = visitImagingCache.get(visitId);
				if (imgCount === undefined) {
					const [imgRow] = await tx
						.select({ value: count() })
						.from(imagingStudies)
						.where(
							and(
								eq(imagingStudies.organizationId, organizationId),
								eq(imagingStudies.visitId, visitId),
							),
						);
					imgCount = Number(imgRow?.value ?? 0);
					visitImagingCache.set(visitId, imgCount);
				}
				if (imgCount === 0) {
					defects.push({
						itemId: item.id,
						patientFullName: item.patientFullName,
						serviceName: item.serviceName,
						severity: "blocker",
						code: "DMS_MISSING_IMAGING_PROOF",
						message:
							"Для эндодонтии / хирургии / имплантации отсутствует прикреплённый рентген-снимок или КЛКТ (дефект МЭЭ).",
						estimatedMeeRiskKopecks: itemClaimedNum,
					});
				}
			}
		}
	}

	const blockerCount = defects.filter((d) => d.severity === "blocker").length;
	const riskedItemIds = new Set<string>();
	let totalMeeRiskKopecks = 0;
	for (const d of defects) {
		if (!riskedItemIds.has(d.itemId)) {
			riskedItemIds.add(d.itemId);
			totalMeeRiskKopecks += d.estimatedMeeRiskKopecks;
		}
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "dms_billing_registry",
			entityId: registry.id,
			action: "DMS_REGISTRY_LEGAL_PREFLIGHT",
			reason: `Реестр ${registry.registryNumber}: позиций=${items.length}, блокеров=${blockerCount}, риск_МЭЭ=${totalMeeRiskKopecks} коп.`,
			actorUserId,
		},
		tx,
	);

	return {
		registryId: registry.id,
		registryNumber: registry.registryNumber,
		itemsChecked: items.length,
		readyForSubmission: blockerCount === 0,
		totalClaimedKopecks: toSafeKopecksNumber(totalClaimedKopecksBig),
		totalMeeRiskKopecks,
		defects,
	};
}
