import type {
	ClinicalEvidenceEvaluationResult,
	ClinicalEvidenceMissingItem,
	LegalClinicalProfile,
} from "@dental/shared";
import { and, desc, eq, gte, isNull, lte, or } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import {
	appointments,
	dmsRegistryItems,
	documentSignatures,
	generatedDocuments,
	imagingStudies,
	labOrders,
	orthoTreatmentCourses,
	patientConsents,
	patientDrugAllergies,
	patientImplantInstallations,
	patientRelationships,
	patients,
	pepAgreements,
	visitDiaries,
	visitExaminationPhotoLinks,
	visitLegalEvidenceSnapshots,
	visits,
	warrantyCertificates,
} from "../../db/schema.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../reports/managerReports/timezone.js";
import { MedLegalDomainError, resolvePatientAgeRegime } from "./signingEngine/types.js";

function resolveLocalDayBoundsUtc(dateYmd: string, timeZone: string): {
	startUtc: Date;
	endUtc: Date;
} {
	const [yearStr, monthStr, dayStr] = dateYmd.split("-");
	const year = Number(yearStr);
	const month = Number(monthStr);
	const day = Number(dayStr);

	const approxMiddayUtc = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone,
		timeZoneName: "longOffset",
	}).formatToParts(approxMiddayUtc);
	const tzPart = parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT+00:00";
	const offsetMatch = /GMT([+-])(\d{2}):(\d{2})/.exec(tzPart);
	let offsetMinutes = 0;
	if (offsetMatch) {
		const sign = offsetMatch[1] === "-" ? -1 : 1;
		offsetMinutes =
			sign * (Number(offsetMatch[2]) * 60 + Number(offsetMatch[3]));
	}
	const startMs =
		Date.UTC(year, month - 1, day, 0, 0, 0, 0) - offsetMinutes * 60_000;
	const endMs =
		Date.UTC(year, month - 1, day, 23, 59, 59, 999) - offsetMinutes * 60_000;
	return { startUtc: new Date(startMs), endUtc: new Date(endMs) };
}

export function formatDateYmdInTimezone(date: Date, timeZone: string): string {
	const parts = new Intl.DateTimeFormat("en-CA", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).formatToParts(date);
	const y = parts.find((p) => p.type === "year")?.value ?? "1970";
	const m = parts.find((p) => p.type === "month")?.value ?? "01";
	const d = parts.find((p) => p.type === "day")?.value ?? "01";
	return `${y}-${m}-${d}`;
}

export async function evaluateVisitClinicalEvidenceInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		visitId: string;
		actorUserId?: string | null | undefined;
		persistSnapshot?: boolean | undefined;
	},
): Promise<ClinicalEvidenceEvaluationResult> {
	const [visit] = await tx
		.select()
		.from(visits)
		.where(
			and(
				eq(visits.organizationId, params.organizationId),
				eq(visits.id, params.visitId),
			),
		)
		.limit(1);

	if (!visit) {
		throw new MedLegalDomainError(404, "VisitNotFound", "Визит не найден.");
	}

	const [patient] = await tx
		.select()
		.from(patients)
		.where(
			and(
				eq(patients.organizationId, params.organizationId),
				eq(patients.id, visit.patientId),
			),
		)
		.limit(1);

	if (!patient) {
		throw new MedLegalDomainError(404, "PatientNotFound", "Пациент не найден.");
	}

	const [
		appointmentRow,
		reps,
		docs,
		signatures,
		consents,
		pepList,
		diaries,
		allergies,
		imaging,
		photos,
		implants,
		orthoCourses,
		visitLabOrders,
		warranties,
		dmsClaims,
	] = await Promise.all([
		visit.appointmentId
			? tx
					.select()
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, params.organizationId),
							eq(appointments.id, visit.appointmentId),
						),
					)
					.limit(1)
					.then((rows) => rows[0] ?? null)
			: Promise.resolve(null),
		tx
			.select({ id: patientRelationships.id })
			.from(patientRelationships)
			.where(
				and(
					eq(patientRelationships.organizationId, params.organizationId),
					eq(patientRelationships.patientId, patient.id),
					eq(patientRelationships.isLegalRepresentative, true),
				),
			),
		tx
			.select()
			.from(generatedDocuments)
			.where(
				and(
					eq(generatedDocuments.organizationId, params.organizationId),
					eq(generatedDocuments.patientId, patient.id),
				),
			),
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
			.from(patientConsents)
			.where(
				and(
					eq(patientConsents.organizationId, params.organizationId),
					eq(patientConsents.patientId, patient.id),
					isNull(patientConsents.revokedAt),
				),
			),
		tx
			.select()
			.from(pepAgreements)
			.where(
				and(
					eq(pepAgreements.organizationId, params.organizationId),
					eq(pepAgreements.patientId, patient.id),
					isNull(pepAgreements.revokedAt),
				),
			),
		tx
			.select()
			.from(visitDiaries)
			.where(
				and(
					eq(visitDiaries.organizationId, params.organizationId),
					eq(visitDiaries.visitId, visit.id),
				),
			),
		tx
			.select({ id: patientDrugAllergies.id })
			.from(patientDrugAllergies)
			.where(
				and(
					eq(patientDrugAllergies.organizationId, params.organizationId),
					eq(patientDrugAllergies.patientId, patient.id),
				),
			),
		tx
			.select({ id: imagingStudies.id, modality: imagingStudies.modality })
			.from(imagingStudies)
			.where(
				and(
					eq(imagingStudies.organizationId, params.organizationId),
					or(
						eq(imagingStudies.visitId, visit.id),
						eq(imagingStudies.patientId, patient.id),
					),
				),
			),
		tx
			.select({ id: visitExaminationPhotoLinks.id })
			.from(visitExaminationPhotoLinks)
			.where(
				and(
					eq(visitExaminationPhotoLinks.organizationId, params.organizationId),
					eq(visitExaminationPhotoLinks.visitId, visit.id),
				),
			),
		tx
			.select({ id: patientImplantInstallations.id })
			.from(patientImplantInstallations)
			.where(
				and(
					eq(
						patientImplantInstallations.organizationId,
						params.organizationId,
					),
					eq(patientImplantInstallations.visitId, visit.id),
				),
			),
		tx
			.select({ id: orthoTreatmentCourses.id })
			.from(orthoTreatmentCourses)
			.where(
				and(
					eq(orthoTreatmentCourses.organizationId, params.organizationId),
					eq(orthoTreatmentCourses.patientId, patient.id),
				),
			),
		tx
			.select({ id: labOrders.id, appointmentId: labOrders.appointmentId })
			.from(labOrders)
			.where(
				and(
					eq(labOrders.organizationId, params.organizationId),
					eq(labOrders.patientId, patient.id),
				),
			),
		tx
			.select({ id: warrantyCertificates.id })
			.from(warrantyCertificates)
			.where(
				and(
					eq(warrantyCertificates.organizationId, params.organizationId),
					eq(warrantyCertificates.patientId, patient.id),
				),
			),
		tx
			.select({
				id: dmsRegistryItems.id,
				guaranteeLetterId: dmsRegistryItems.guaranteeLetterId,
			})
			.from(dmsRegistryItems)
			.where(
				and(
					eq(dmsRegistryItems.organizationId, params.organizationId),
					eq(dmsRegistryItems.patientId, patient.id),
				),
			),
	]);

	const ageResolution = resolvePatientAgeRegime(
		patient.birthDate,
		reps.length > 0,
	);
	const isDmsVisit = dmsClaims.length > 0;

	const refusalDoc = docs.find(
		(d) =>
			d.kind === "medical_intervention_refusal" &&
			(d.visitId === visit.id || d.visitId === null) &&
			(d.status === "issued" ||
				signatures.some((s) => s.documentId === d.id)),
	);
	const refusalOverrideApplied = Boolean(refusalDoc);

	let profile: LegalClinicalProfile = "therapeutic_caries";
	const diag = (visit.diagnosis ?? "").toLowerCase();
	const plan = (visit.treatmentPlan ?? "").toLowerCase();
	const apptNotes = `${appointmentRow?.reason ?? ""} ${appointmentRow?.comment ?? ""}`.toLowerCase();
	const combinedText = `${diag} ${plan} ${apptNotes}`;
	const hasLabOrderForVisit = visitLabOrders.some(
		(lo) => !visit.appointmentId || lo.appointmentId === visit.appointmentId || lo.appointmentId === null,
	);

	if (refusalOverrideApplied) {
		profile = "refusal_override";
	} else if (isDmsVisit) {
		profile = "dms_visit";
	} else if (ageResolution.ageRegime === "minor_under_15") {
		profile = "pediatric_under_15";
	} else if (ageResolution.ageRegime === "minor_15_to_17") {
		profile = "pediatric_15_to_17";
	} else if (/пульпит|периодонтит|эндо|канал|k04/.test(combinedText)) {
		profile = "endodontics";
	} else if (/удален|хирург|экстракц|резекц/.test(combinedText)) {
		profile = "surgery_extraction";
	} else if (implants.length > 0 || /имплант|implant/.test(combinedText)) {
		profile = "implantation";
	} else if (hasLabOrderForVisit || /коронк|ортопед|винир|протез/.test(combinedText)) {
		profile = "prosthetics_ortho_prep";
	} else if (orthoCourses.length > 0 || /ортодонт|брекет|элайнер/.test(combinedText)) {
		profile = "orthodontics";
	}

	const hasSignedDocKind = (kinds: readonly string[]): boolean =>
		docs.some(
			(d) =>
				kinds.includes(d.kind) &&
				d.status !== "voided" &&
				(d.status === "issued" ||
					signatures.some((s) => s.documentId === d.id)),
		);

	const hasPd152 =
		hasSignedDocKind(["personal_data_processing_consent"]) ||
		consents.some((c) => c.kind === "pd_152" || c.kind === "personal_data_processing_consent");

	const hasContractOrPlan = hasSignedDocKind([
		"treatment_contract",
		"paid_services_contract",
		"treatment_plan",
		"price_estimate",
	]);

	const hasIdsAdult =
		hasSignedDocKind([
			"informed_consent",
			"procedure_specific_consent_packet",
			"anesthesia_consent_log",
		]) ||
		consents.some((c) => c.kind === "ids_treatment" || c.kind === "ids_anesthesia");

	const hasMinorRepConsent = hasSignedDocKind([
		"minor_legal_representative_consent",
	]);

	const hasDiaryLocked =
		Boolean(visit.signedAt) ||
		diaries.some((d) => Boolean(d.lockedAt) || Boolean(d.diaryHash));

	const items: ClinicalEvidenceMissingItem[] = [
		{
			code: "pd_152",
			titleRu: "Согласие на обработку ПДн (152-ФЗ)",
			weightPercent: 15,
			severity: "mandatory",
			satisfied: hasPd152,
			statutoryBasis: "152-ФЗ ст. 9, 10",
		},
		{
			code: "contract_or_plan",
			titleRu:
				ageResolution.isMinor
					? "Договор/план с подписью законного представителя"
					: "Договор платных медуслуг или согласованная смета",
			weightPercent: 20,
			severity: "mandatory",
			satisfied:
				hasContractOrPlan &&
				(!ageResolution.isMinor ||
					signatures.some((s) => s.signerRole === "legal_representative")),
			statutoryBasis: "ПП РФ № 736, ст. 26/28 ГК РФ",
		},
		{
			code: "informed_consent",
			titleRu:
				ageResolution.ageRegime === "minor_under_15"
					? "ИДС законного представителя (пациент <15 лет)"
					: "Информированное добровольное согласие (ИДС)",
			weightPercent: 25,
			severity: "mandatory",
			satisfied:
				ageResolution.ageRegime === "minor_under_15"
					? hasMinorRepConsent ||
						(hasIdsAdult &&
							signatures.some((s) => s.signerRole === "legal_representative"))
					: hasIdsAdult,
			statutoryBasis: "323-ФЗ ст. 20, 54; Приказ 1051н",
		},
		{
			code: "pep_agreement",
			titleRu: "Согласие о применении ПЭП (если подписано электронно)",
			weightPercent: 10,
			severity: "recommended",
			satisfied: pepList.length > 0 || signatures.length === 0,
			statutoryBasis: "63-ФЗ ст. 6, 9",
		},
		{
			code: "diary_signed",
			titleRu: "Протокол осмотра (дневник приёма) зафиксирован врачом",
			weightPercent: 20,
			severity: "mandatory",
			satisfied: hasDiaryLocked,
			statutoryBasis: "Приказ 530н / 834н",
		},
	];

	if (profile === "endodontics") {
		items.push({
			code: "endo_imaging",
			titleRu: "Рентгенологический контроль / КЛКТ эндодонтии",
			weightPercent: 10,
			severity: "mandatory",
			satisfied: imaging.length > 0,
			statutoryBasis: "КР СтАР (Пульпит/Периодонтит)",
		});
	} else if (profile === "surgery_extraction") {
		items.push({
			code: "surgery_allergy_check",
			titleRu: "Скрининг аллергоанамнеза / анестезии перед хирургией",
			weightPercent: 10,
			severity: "recommended",
			satisfied:
				allergies.length > 0 ||
				Boolean(visit.anamnesis && visit.anamnesis.trim().length > 0),
			statutoryBasis: "323-ФЗ ст. 20",
		});
	} else if (profile === "implantation") {
		items.push({
			code: "implant_passport_and_ct",
			titleRu: "КЛКТ-планирование и паспорт имплантата (серия/лот)",
			weightPercent: 10,
			severity: "mandatory",
			satisfied: imaging.length > 0 && implants.length > 0,
			statutoryBasis: "323-ФЗ, КР СтАР",
		});
	} else if (profile === "prosthetics_ortho_prep") {
		items.push({
			code: "prosthetic_warranty_and_photos",
			titleRu: "Гарантийный паспорт / фотопротокол ортопедии",
			weightPercent: 10,
			severity: "recommended",
			satisfied: warranties.length > 0 || photos.length > 0,
			statutoryBasis: "ЗоЗПП ст. 29",
		});
	} else if (profile === "orthodontics") {
		items.push({
			code: "ortho_diagnostics",
			titleRu: "Ортодонтический курс / диагностические снимки",
			weightPercent: 10,
			severity: "mandatory",
			satisfied: orthoCourses.length > 0 && imaging.length > 0,
			statutoryBasis: "КР СтАР",
		});
	} else if (profile === "dms_visit") {
		items.push({
			code: "dms_guarantee_letter",
			titleRu: "Гарантийное письмо СМО по визиту ДМС",
			weightPercent: 10,
			severity: "mandatory",
			satisfied: dmsClaims.some((c) => Boolean(c.guaranteeLetterId)),
			statutoryBasis: "Договор ДМС",
		});
	} else {
		items.push({
			code: "clinical_evidence_extra",
			titleRu: "Дополнительный клинический архив (фото/снимок/гарантия)",
			weightPercent: 10,
			severity: "recommended",
			satisfied:
				imaging.length > 0 ||
				photos.length > 0 ||
				warranties.length > 0 ||
				hasDiaryLocked,
			statutoryBasis: "Внутренний стандарт качества",
		});
	}

	let scorePercent: number;
	if (refusalOverrideApplied) {
		scorePercent = 100;
	} else {
		const totalWeight = items.reduce((sum, item) => sum + item.weightPercent, 0);
		const earnedWeight = items
			.filter((item) => item.satisfied)
			.reduce((sum, item) => sum + item.weightPercent, 0);
		scorePercent =
			totalWeight > 0 ? Math.round((earnedWeight * 100) / totalWeight) : 100;
	}

	const missingRequired = refusalOverrideApplied
		? []
		: items.filter((item) => !item.satisfied);
	const evaluatedAt = new Date();

	if (params.persistSnapshot !== false) {
		await tx.insert(visitLegalEvidenceSnapshots).values({
			organizationId: params.organizationId,
			visitId: visit.id,
			patientId: patient.id,
			clinicalProfile: profile,
			ageRegime: ageResolution.ageRegime,
			isDmsVisit,
			refusalOverrideApplied,
			scorePercent,
			missingItemsJson: missingRequired.map((m) => ({
				code: m.code,
				titleRu: m.titleRu,
				weightPercent: m.weightPercent,
				severity: m.severity,
				statutoryBasis: m.statutoryBasis,
			})),
			allItemsJson: items.map((m) => ({
				code: m.code,
				titleRu: m.titleRu,
				weightPercent: m.weightPercent,
				severity: m.severity,
				satisfied: m.satisfied,
				statutoryBasis: m.statutoryBasis,
			})),
			evaluatedByUserId: params.actorUserId ?? null,
			evaluatedAt,
		});
	}

	return {
		visitId: visit.id,
		patientId: patient.id,
		profile,
		ageRegime: ageResolution.ageRegime,
		ageYears: ageResolution.ageYears,
		isMinor: ageResolution.isMinor,
		requiresRepresentativeSigner: ageResolution.requiresRepresentativeSigner,
		representativeSignAvailable: ageResolution.representativeSignAvailable,
		isDmsVisit,
		refusalOverrideApplied,
		scorePercent,
		ctaDisabled: false,
		items,
		missingRequiredCodes: missingRequired.map((m) => m.code),
		missingRequiredTitlesRu: missingRequired.map((m) => m.titleRu),
		evaluatedAt: evaluatedAt.toISOString(),
	};
}

export async function getDailyEvidenceDigestInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		dateYmd?: string | undefined;
		thresholdPercent?: number | undefined;
	},
) {
	const timeZone =
		(await clinicTimeZone(params.organizationId, tx)) ??
		DEFAULT_CLINIC_TIME_ZONE;
	const targetDateYmd =
		params.dateYmd ?? formatDateYmdInTimezone(new Date(), timeZone);
	const threshold = params.thresholdPercent ?? 100;
	const { startUtc, endUtc } = resolveLocalDayBoundsUtc(
		targetDateYmd,
		timeZone,
	);

	const dayVisits = await tx
		.select({ id: visits.id, patientId: visits.patientId, createdAt: visits.createdAt })
		.from(visits)
		.where(
			and(
				eq(visits.organizationId, params.organizationId),
				gte(visits.createdAt, startUtc),
				lte(visits.createdAt, endUtc),
			),
		)
		.orderBy(desc(visits.createdAt))
		.limit(200);

	const incompleteVisits: ClinicalEvidenceEvaluationResult[] = [];
	for (const v of dayVisits) {
		const score = await evaluateVisitClinicalEvidenceInTx(tx, {
			organizationId: params.organizationId,
			visitId: v.id,
			persistSnapshot: false,
		});
		if (score.scorePercent < threshold) {
			incompleteVisits.push(score);
		}
	}

	return {
		dateYmd: targetDateYmd,
		timeZone,
		thresholdPercent: threshold,
		totalVisitsEvaluated: dayVisits.length,
		incompleteCount: incompleteVisits.length,
		incompleteVisits,
	};
}
