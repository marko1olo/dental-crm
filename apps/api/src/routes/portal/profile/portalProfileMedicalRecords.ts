/**
 * Portal Patient Medical Records, Diagnostic Imaging & Somatic Health Questionnaire
 * (DOMAIN: PATIENT PORTAL - LAYER 2 DATA ACCESS & CLINICAL ENGINE)
 */

import { and, desc, eq, inArray, notInArray } from "drizzle-orm";
import { serializeBigIntsForFastifyPayload } from "../../../lib/moneyBigint.js";
import { withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../../../db/rls.js";
import {
	generatedDocuments,
	imagingStudies,
	patientDrugAllergies,
	patientInvoices,
	patients,
	treatmentPlans,
	users,
	visitDiaries,
	visits as visitsTable,
} from "../../../db/schema.js";
import { formatDoctorSpecialtyLabelForCda } from "../../egisz/helpers.js";
import { sanitizeClinicalTextForPatient } from "../portalOdontogramRoutes.js";
import type { HealthQuestionnaireBody } from "../types.js";

/**
 * Получение медицинских записей пациента: дневники визитов, планы лечения, счета, документы и снимки.
 */
export async function fetchPatientMedicalRecords(
	patientId: string,
	organizationId: string,
	executor?: TenantDb,
) {
	const run = async (tx: TenantDb) => {
		const rawVisits = await tx
			.select({
				id: visitDiaries.id,
				visitId: visitDiaries.visitId,
				createdAt: visitDiaries.createdAt,
				doctorId: visitDiaries.doctorId,
				complaint: visitDiaries.complaint,
				diagnosisIcd10: visitDiaries.diagnosisIcd10,
				diagnosisTooth: visitDiaries.diagnosisTooth,
				treatmentDescription: visitDiaries.treatmentDescription,
				statusLocalis: visitDiaries.statusLocalis,
				content: visitDiaries.content,
			})
			.from(visitDiaries)
			.innerJoin(
				visitsTable,
				and(
					eq(visitsTable.id, visitDiaries.visitId),
					eq(visitsTable.organizationId, organizationId),
				),
			)
			.where(
				and(
					eq(visitDiaries.patientId, patientId),
					eq(visitDiaries.organizationId, organizationId),
					eq(visitsTable.status, "signed"),
				),
			)
			.orderBy(desc(visitDiaries.createdAt))
			.limit(200);

		const rawPlans = await tx
			.select({
				id: treatmentPlans.id,
				organizationId: treatmentPlans.organizationId,
				patientId: treatmentPlans.patientId,
				doctorId: treatmentPlans.doctorId,
				title: treatmentPlans.title,
				name: treatmentPlans.name,
				diagnosisTitle: treatmentPlans.diagnosisTitle,
				status: treatmentPlans.status,
				totalPrice: treatmentPlans.totalPrice,
				totalPriceKopecks: treatmentPlans.totalPriceKopecks,
				planGroupId: treatmentPlans.planGroupId,
				groupName: treatmentPlans.groupName,
				isAlternative: treatmentPlans.isAlternative,
				alternativeTier: treatmentPlans.alternativeTier,
				alternativeStatus: treatmentPlans.alternativeStatus,
				discountMode: treatmentPlans.discountMode,
				planDiscountPercent: treatmentPlans.planDiscountPercent,
				planDiscountKopecks: treatmentPlans.planDiscountKopecks,
				isInstallment: treatmentPlans.isInstallment,
				installmentMonths: treatmentPlans.installmentMonths,
				downPaymentKopecks: treatmentPlans.downPaymentKopecks,
				monthlyPaymentKopecks: treatmentPlans.monthlyPaymentKopecks,
				priceFreezePolicy: treatmentPlans.priceFreezePolicy,
				priceFrozenUntil: treatmentPlans.priceFrozenUntil,
				approvedAt: treatmentPlans.approvedAt,
				createdAt: treatmentPlans.createdAt,
				updatedAt: treatmentPlans.updatedAt,
			})
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.patientId, patientId),
					eq(treatmentPlans.organizationId, organizationId),
					inArray(treatmentPlans.status, ["Active", "Approved", "Completed"]),
				),
			)
			.orderBy(desc(treatmentPlans.updatedAt))
			.limit(100);

		const doctorIdSet = new Set<string>();
		for (const v of rawVisits) {
			if (v.doctorId) doctorIdSet.add(v.doctorId);
		}
		for (const p of rawPlans) {
			if (p.doctorId) doctorIdSet.add(p.doctorId);
		}
		const doctorIds = Array.from(doctorIdSet);
		const doctorRows =
			doctorIds.length > 0
				? await tx
						.select({
							id: users.id,
							fullName: users.fullName,
							specialties: users.specialties,
						})
						.from(users)
						.where(and(eq(users.organizationId, organizationId), inArray(users.id, doctorIds)))
				: [];

		const doctorMap = new Map(doctorRows.map((d) => [d.id, d]));

		const visits = rawVisits.map((v) => {
			const doc = v.doctorId ? doctorMap.get(v.doctorId) : undefined;
			const formattedSpec = formatDoctorSpecialtyLabelForCda(doc?.specialties);
			const docSpecialty = formattedSpec
				? formattedSpec.charAt(0).toUpperCase() + formattedSpec.slice(1)
				: null;
			const safeTooth = sanitizeClinicalTextForPatient(v.diagnosisTooth);
			const safeComplaint = sanitizeClinicalTextForPatient(v.complaint);
			const safeStatusLocalis = sanitizeClinicalTextForPatient(v.statusLocalis);
			const safeTreatment = sanitizeClinicalTextForPatient(v.treatmentDescription);
			const safeContent = sanitizeClinicalTextForPatient(v.content);
			return {
				id: v.id,
				visitId: v.visitId,
				visitDate: v.createdAt ? v.createdAt.toISOString() : null,
				doctorName: doc?.fullName?.trim() || "",
				specialty: docSpecialty,
				complaint: safeComplaint,
				diagnosisDescription: safeTooth ? `Зуб ${safeTooth}` : null,
				patientRecommendations: safeStatusLocalis || safeTreatment || safeContent || null,
				treatmentDescription: safeTreatment,
			};
		});

		const plans = rawPlans.map((plan) => {
			const {
				doctorId: rawDoctorId,
				...safePlan
			} = plan;
			const planDoctor = rawDoctorId ? doctorMap.get(rawDoctorId) : undefined;
			const curatingDoctor = planDoctor?.fullName?.trim() || undefined;
			return serializeBigIntsForFastifyPayload({
				...safePlan,
				title: sanitizeClinicalTextForPatient(safePlan.title) ?? "",
				name: sanitizeClinicalTextForPatient(safePlan.name) ?? "План лечения",
				diagnosisTitle: sanitizeClinicalTextForPatient(safePlan.diagnosisTitle),
				doctorId: planDoctor ? rawDoctorId : null,
				...(curatingDoctor ? { curatingDoctor } : {}),
			});
		});

		const rawInvoices = await tx
			.select({
				id: patientInvoices.id,
				organizationId: patientInvoices.organizationId,
				clinicId: patientInvoices.clinicId,
				patientId: patientInvoices.patientId,
				treatmentPlanId: patientInvoices.treatmentPlanId,
				visitId: patientInvoices.visitId,
				totalPriceKopecks: patientInvoices.totalPriceKopecks,
				status: patientInvoices.status,
				issuedAt: patientInvoices.issuedAt,
				paidAt: patientInvoices.paidAt,
				createdAt: patientInvoices.createdAt,
				updatedAt: patientInvoices.updatedAt,
			})
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.patientId, patientId),
					eq(patientInvoices.organizationId, organizationId),
					notInArray(patientInvoices.status, ["draft", "voided", "cancelled"]),
				),
			)
			.orderBy(desc(patientInvoices.createdAt))
			.limit(500);

		const invoices = rawInvoices.map((invoice) =>
			serializeBigIntsForFastifyPayload(invoice),
		);

		const rawDocuments = await tx
			.select({
				id: generatedDocuments.id,
				organizationId: generatedDocuments.organizationId,
				patientId: generatedDocuments.patientId,
				visitId: generatedDocuments.visitId,
				kind: generatedDocuments.kind,
				status: generatedDocuments.status,
				title: generatedDocuments.title,
				totalAmountKopecks: generatedDocuments.totalAmountKopecks,
				taxYear: generatedDocuments.taxYear,
				payloadJson: generatedDocuments.payloadJson,
				issuedAt: generatedDocuments.issuedAt,
				voidedAt: generatedDocuments.voidedAt,
				createdAt: generatedDocuments.createdAt,
			})
			.from(generatedDocuments)
			.where(
				and(
					eq(generatedDocuments.patientId, patientId),
					eq(generatedDocuments.organizationId, organizationId),
					eq(generatedDocuments.status, "issued"),
				),
			)
			.orderBy(desc(generatedDocuments.issuedAt), desc(generatedDocuments.id))
			.limit(200);

		const documents = rawDocuments.map((doc) => ({
			id: doc.id,
			organizationId: doc.organizationId,
			patientId: doc.patientId,
			visitId: doc.visitId,
			kind: doc.kind,
			status: doc.status,
			title: sanitizeClinicalTextForPatient(doc.title) ?? "Медицинский документ",
			totalAmountKopecks: doc.totalAmountKopecks,
			taxYear: doc.taxYear,
			payloadJson: doc.kind === "prescription_medication_order" ? doc.payloadJson : null,
			issuedAt: doc.issuedAt,
			voidedAt: doc.voidedAt,
			createdAt: doc.createdAt,
		}));

		const scans = await tx
			.select({
				id: imagingStudies.id,
				titleRu: imagingStudies.title,
				modality: imagingStudies.kind,
				toothCode: imagingStudies.toothCode,
				capturedAt: imagingStudies.capturedAt,
				aiSummary: imagingStudies.aiSummary,
			})
			.from(imagingStudies)
			.where(
				and(
					eq(imagingStudies.patientId, patientId),
					eq(imagingStudies.organizationId, organizationId),
					eq(imagingStudies.status, "available"),
				),
			)
			.orderBy(desc(imagingStudies.capturedAt))
			.limit(200);

		const sanitizedScans = scans.map((s) => ({
			id: s.id,
			titleRu: s.titleRu,
			modality: s.modality,
			toothCode: s.toothCode,
			capturedAt: s.capturedAt,
			aiSummary: s.aiSummary,
			downloadUrl: `/api/portal/scans/${s.id}/download`,
			viewUrl: `/api/portal/scans/${s.id}/view`,
		}));

		return {
			visits,
			plans,
			invoices,
			documents,
			scans: sanitizedScans,
		};
	};
	return executor ? await run(executor) : await withTenantReadCtx(organizationId, run);
}

export interface EvaluatedSomaticRiskResult {
	somaticProfile: {
		hasCardiovascularRisk: boolean;
		hasSulfiteAllergy: boolean;
		hasLocalAnestheticsAllergy: boolean;
		hasPenicillinAllergy: boolean;
		hasBronchialAsthma: boolean;
		hasBleedingDisorder: boolean;
		hasDiabetes: boolean;
		isPregnantOrLactating: boolean;
		customNotes?: string | undefined;
	};
	alerts: Array<{
		id: string;
		severity: "danger" | "warning" | "caution" | "info";
		title: string;
		message: string;
		recommendedAction: string;
	}>;
	riskLevel: "high" | "moderate" | "low";
	drugListToInsert: string[];
}

/**
 * Оценка соматических рисков и генерация клинических алертов для врача-стоматолога.
 */
export function evaluateSomaticHealthRisks(
	body: HealthQuestionnaireBody,
): EvaluatedSomaticRiskResult {
	const allergies = body.allergies || {};
	const cardiovascular = body.cardiovascular || {};
	const diabetes = body.diabetes || {};
	const coagulation = body.coagulation || {};
	const pregnancy = body.pregnancy || {};
	const respiratory = body.respiratory || {};

	const hasSulfiteAllergy = Boolean(
		allergies.sulfiteAllergy ||
			(allergies.details && /сульфит|метабисульфит/i.test(allergies.details)),
	);
	const hasLocalAnestheticsAllergy = Boolean(
		allergies.localAnestheticsAllergy ||
			(allergies.details && /анестетик|новокаин|лидокаин|ультракаин/i.test(allergies.details)),
	);
	const hasPenicillinAllergy = Boolean(
		allergies.antibioticsAllergy ||
			(allergies.details &&
				/пенициллин|амоксициллин|амоксиклав|аугментин|ампициллин|цефалоспорин|бета-лактам|penicillin|amoxicillin/i.test(
					allergies.details,
				)) ||
			(Array.isArray(allergies.drugList) &&
				allergies.drugList.some((d) =>
					/пенициллин|амоксициллин|амоксиклав|аугментин|ампициллин|цефалоспорин|бета-лактам|penicillin|amoxicillin/i.test(
						d,
					),
				)),
	);
	const hasBronchialAsthma = Boolean(
		respiratory.bronchialAsthma ||
			(allergies.details && /астма/i.test(allergies.details)),
	);
	const hasCardio = Boolean(
		cardiovascular.hasRisk ||
			cardiovascular.hypertension ||
			cardiovascular.arrhythmia ||
			cardiovascular.ischemicHeartDisease ||
			cardiovascular.heartAttackHistory ||
			cardiovascular.pacemaker,
	);
	const hasCoagulation = Boolean(
		coagulation.hasBleedingDisorder ||
			coagulation.onAnticoagulants ||
			coagulation.hemophilia,
	);
	const hasDiabetes = Boolean(diabetes.hasDiabetes);
	const isPregnantOrLactating = Boolean(pregnancy.isPregnantOrLactating);

	const alerts: EvaluatedSomaticRiskResult["alerts"] = [];

	if (hasSulfiteAllergy || (hasBronchialAsthma && hasSulfiteAllergy)) {
		alerts.push({
			id: "alert_sulfite_asthma",
			severity: "danger",
			title: "АЛЛЕРГОАНАМНЕЗ: Аллергия на сульфиты / риск бронхоспазма",
			message:
				"У пациента аллергия на сульфиты или бронхиальная астма. Противопоказаны анестетики с консервантом метабисульфитом натрия (артикаин 1:200 000 с консервантом).",
			recommendedAction:
				"Применять мепивакаин 3% без сульфитов и адреналина.",
		});
	}

	if (hasLocalAnestheticsAllergy) {
		alerts.push({
			id: "alert_local_anesthetics_allergy",
			severity: "danger",
			title: "АЛЛЕРГОАНАМНЕЗ: Гиперчувствительность к местным анестетикам",
			message:
				"Пациент указывает на реакцию на местные анестетики. Требуется проведение аллергопробы и подбор альтернативного препарата.",
			recommendedAction: "Консультация аллерголога, премедикация, безадреналиновый протокол.",
		});
	}

	if (hasPenicillinAllergy) {
		alerts.push({
			id: "alert_penicillin_allergy",
			severity: "danger",
			title: "АЛЛЕРГОАНАМНЕЗ: Аллергия на пенициллины и бета-лактамы",
			message:
				"Пациент указывает на аллергию к антибиотикам пенициллинового ряда. Категорически противопоказаны Амоксициллин, Амоксиклав, Аугментин, Цефалоспорины.",
			recommendedAction:
				"Препараты выбора при антибиотикопрофилактике: Кларитромицин, Азитромицин, Линкомицин или Клиндамицин.",
		});
	}

	if (hasCoagulation) {
		alerts.push({
			id: "alert_coagulation_anticoagulants",
			severity: "danger",
			title: "ГЕМОСТАЗ: Нарушение свертываемости крови / Антикоагулянты",
			message:
				"Пациент принимает антикоагулянты или имеет гемофилию. Высокий риск луночкового или интраоперационного кровотечения.",
			recommendedAction:
				"Обязательный гемостаз лунки (коллагеновая губка, швы), мониторинг свертываемости.",
		});
	}

	if (hasCardio) {
		alerts.push({
			id: "alert_cardio_pathology",
			severity: "warning",
			title: "КАРДИОВАСКУЛЯРНЫЙ РИСК: Гипертензия / ИБС / Аритмия",
			message:
				"Сердечно-сосудистая патология. Лимит эпинефрина: не более 0.04 мг (макс. 2 карпулы 1:100 000 или 4 карпулы 1:200 000).",
			recommendedAction:
				"Контроль АД перед приемом. При гипертонии — мепивакаин 3% без вазоконстриктора.",
		});
	}

	if (isPregnantOrLactating) {
		alerts.push({
			id: "alert_pregnancy_status",
			severity: "warning",
			title: "АКУШЕРСКИЙ СТАТУС: Беременность / Лактация",
			message:
				"Препарат выбора — артикаин 4% (1:200 000) без консерванта с минимальной дозой. Избегать высокой концентрации адреналина (1:100 000).",
			recommendedAction: "Артикаин 4% (1:200 000) без консерванта в минимально эффективном объеме.",
		});
	}

	if (hasDiabetes) {
		alerts.push({
			id: "alert_diabetes_mellitus",
			severity: "warning",
			title: "ЭНДОКРИНОЛОГИЯ: Сахарный диабет",
			message:
				"Риск замедленной эпителизации, снижения остеоинтеграции имплантатов и инфекционных осложнений.",
			recommendedAction: "Антисептический протокол, атравматичная хирургия, контроль заживления.",
		});
	}

	const hasDanger = alerts.some((a) => a.severity === "danger");
	const hasWarning = alerts.some((a) => a.severity === "warning");
	const riskLevel: "high" | "moderate" | "low" = hasDanger
		? "high"
		: hasWarning
			? "moderate"
			: "low";

	const somaticProfile = {
		hasCardiovascularRisk: hasCardio,
		hasSulfiteAllergy,
		hasLocalAnestheticsAllergy,
		hasPenicillinAllergy,
		hasBronchialAsthma,
		hasBleedingDisorder: hasCoagulation,
		hasDiabetes,
		isPregnantOrLactating,
		customNotes: body.additionalNotes || undefined,
	};

	const drugListToInsert: string[] = Array.isArray(allergies.drugList)
		? [...allergies.drugList]
		: [];

	if (
		hasPenicillinAllergy &&
		!drugListToInsert.some((d) =>
			/пенициллин|амоксициллин|амоксиклав|аугментин|ампициллин/i.test(d),
		)
	) {
		drugListToInsert.push("Антибиотики пенициллинового ряда (Амоксициллин/Амоксиклав)");
	}
	if (
		hasLocalAnestheticsAllergy &&
		!drugListToInsert.some((d) =>
			/анестетик|новокаин|лидокаин|ультракаин/i.test(d),
		)
	) {
		drugListToInsert.push("Местные анестетики");
	}
	if (
		hasSulfiteAllergy &&
		!drugListToInsert.some((d) => /сульфит/i.test(d))
	) {
		drugListToInsert.push("Сульфиты / метабисульфит натрия");
	}

	return {
		somaticProfile,
		alerts,
		riskLevel,
		drugListToInsert,
	};
}

/**
 * Получение анкеты соматического здоровья и алертов рисков пациента.
 */
export async function fetchSomaticHealthQuestionnaire(
	patientId: string,
	organizationId: string,
	executor?: TenantDb,
) {
	const run = async (tx: TenantDb) => {
		const [patientRow] = await tx
			.select({
				id: patients.id,
				fullName: patients.fullName,
				administrativeProfile: patients.administrativeProfile,
			})
			.from(patients)
			.where(
				and(
					eq(patients.id, patientId),
					eq(patients.organizationId, organizationId),
				),
			)
			.limit(1);

		if (!patientRow) return null;

		const rawAdminProfile: unknown = patientRow.administrativeProfile;
		const profile: Record<string, unknown> =
			rawAdminProfile !== null &&
			typeof rawAdminProfile === "object" &&
			!Array.isArray(rawAdminProfile)
				? Object.fromEntries(Object.entries(rawAdminProfile))
				: {};
		return {
			questionnaire: profile.somaticQuestionnaire || null,
			somaticProfile: profile.somaticRiskProfile || null,
			alerts: profile.somaticAlerts || [],
			riskLevel: profile.somaticRiskLevel || "low",
			updatedAt: profile.somaticUpdatedAt || null,
		};
	};
	return executor ? await run(executor) : await withTenantReadCtx(organizationId, run);
}

/**
 * Сохранение анкеты здоровья, оценка рисков и фиксация лекарственных аллергий.
 */
export async function saveSomaticHealthQuestionnaire(
	patientId: string,
	organizationId: string,
	body: HealthQuestionnaireBody,
	executor?: TenantDb,
) {
	const evaluated = evaluateSomaticHealthRisks(body);
	const now = new Date();
	const nowIso = now.toISOString();

	const runSave = async (tx: TenantDb) => {
		const [patientRow] = await tx
			.select()
			.from(patients)
			.where(
				and(
					eq(patients.id, patientId),
					eq(patients.organizationId, organizationId),
				),
			)
			.limit(1);

		if (!patientRow) return null;

		const currentProfile = patientRow.administrativeProfile ?? {};

		await tx
			.update(patients)
			.set({
				administrativeProfile: {
					...currentProfile,
					somaticQuestionnaire: { ...body },
					somaticRiskProfile: evaluated.somaticProfile,
					somaticAlerts: evaluated.alerts,
					somaticRiskLevel: evaluated.riskLevel,
					somaticUpdatedAt: nowIso,
				},
				updatedAt: now,
			})
			.where(
				and(
					eq(patients.id, patientId),
					eq(patients.organizationId, organizationId),
				),
			);

		if (
			evaluated.drugListToInsert.length > 0 &&
			(body.allergies?.hasAllergies ||
				evaluated.somaticProfile.hasPenicillinAllergy ||
				evaluated.somaticProfile.hasLocalAnestheticsAllergy ||
				evaluated.somaticProfile.hasSulfiteAllergy)
		) {
			const existingAllergies = await tx
				.select({ drugInnLatin: patientDrugAllergies.drugInnLatin })
				.from(patientDrugAllergies)
				.where(
					and(
						eq(patientDrugAllergies.organizationId, organizationId),
						eq(patientDrugAllergies.patientId, patientId),
					),
				);
			const existingSet = new Set(
				existingAllergies
					.map((a) => a.drugInnLatin?.trim().toLowerCase())
					.filter((s): s is string => Boolean(s)),
			);

			const itemsToInsert = evaluated.drugListToInsert
				.filter((drugName) => !existingSet.has(drugName.trim().toLowerCase()))
				.map((drugName) => ({
					organizationId,
					patientId,
					allergenGroup: "Лекарственные препараты",
					drugInnLatin: drugName,
					reactionSeverity: "high",
					clinicalManifestations:
						body.allergies?.details || "Указано пациентом при заполнении анкеты здоровья в личном кабинете",
					isConfirmedByAllergist: false,
				}));

			if (itemsToInsert.length > 0) {
				await tx.insert(patientDrugAllergies).values(itemsToInsert);
			}
		}

		return {
			success: true,
			somaticProfile: evaluated.somaticProfile,
			alerts: evaluated.alerts,
			riskLevel: evaluated.riskLevel,
			updatedAt: nowIso,
		};
	};
	return executor ? await runSave(executor) : await withTenantWriteCtx(organizationId, runSave);
}
