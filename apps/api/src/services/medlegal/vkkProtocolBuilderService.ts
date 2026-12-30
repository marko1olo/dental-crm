import { createHash } from "node:crypto";
import {
	computeReclamationDeadlines,
	DISPUTE_BASIS_LABELS_RU,
	findClinicalGuidelinesForIcd10,
	formatFdiToothDisplay,
	formatKopecksRu,
	getDisputeDomainProfile,
	normalizeFdiToothCode,
	scrubMedLegalPiiForAi,
	verifyClinicalGuidelineCitations,
	type DisputeBasisCode,
	type VkkCommissionMemberInput,
	type VkkProtocolGenerateBody,
} from "@dental/shared";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import type { TenantDb } from "../../db/rls.js";
import {
	dmsRegistryItems,
	documentSignatures,
	generatedDocuments,
	imagingStudies,
	invoiceItems,
	labOrders,
	organizations,
	orthoTreatmentCourses,
	orthodonticHandoverActs,
	patientConsents,
	patientImplantInstallations,
	patientInvoices,
	patientPhotoProtocols,
	patientReclamations,
	patients,
	payments,
	sterilizationLogs,
	toothStates,
	treatmentItems,
	users,
	visitDiaries,
	visitExaminationPhotoLinks,
	visits,
	warrantyCheckupCycles,
} from "../../db/schema.js";
import { MedLegalDomainError } from "./signingEngine/types.js";
import { auditReclamationFinancialSources } from "./vkkModules/vkkFinancialAudit.js";
import { evaluateVkkRiskPreflight } from "./vkkModules/vkkRiskPreflightAudit.js";
import {
	buildTargetToothMatcher,
	computeRoleLabelRu,
	computeTreatmentItemTotalKopecks,
	normalizePersonName,
	type VkkChronologyVisitItem,
	type VkkProtocolAssemblyResult,
} from "./vkkModules/vkkTypes.js";

export type {
	VkkChronologyVisitItem,
	VkkFinancialComparison,
	VkkPaymentMethodBreakdown,
	VkkProtocolAssemblyResult,
	VkkRiskPreflightSummary,
	VkkVulnerableDefect,
} from "./vkkModules/vkkTypes.js";
export { issueMedicalRecordExtractInTx } from "./vkkModules/vkkMedicalExtractService.js";

export async function assembleVkkProtocolDraftInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		reclamationId: string;
		body: VkkProtocolGenerateBody;
	},
): Promise<VkkProtocolAssemblyResult> {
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

	const [org] = await tx
		.select({
			id: organizations.id,
			name: organizations.name,
			medicalLicenseNumber: organizations.medicalLicenseNumber,
		})
		.from(organizations)
		.where(eq(organizations.id, params.organizationId))
		.limit(1);

	const orgName = org?.name?.trim() ?? "";
	if (!orgName) {
		throw new MedLegalDomainError(
			409,
			"VkkClinicNameRequired",
			"Укажите наименование клиники в настройках организации.",
		);
	}

	const domainProfile = getDisputeDomainProfile(params.body.domainId);
	const disputeBasis: DisputeBasisCode =
		params.body.disputeBasis ?? domainProfile.defaultBasis;

	const effectiveSpeakerDoctorId =
		params.body.speakerDoctorId ?? reclamation.doctorId ?? null;
	let speakerUserFullName: string | null = null;
	if (effectiveSpeakerDoctorId) {
		const [speakerUser] = await tx
			.select({ id: users.id, fullName: users.fullName })
			.from(users)
			.where(
				and(
					eq(users.organizationId, params.organizationId),
					eq(users.id, effectiveSpeakerDoctorId),
				),
			)
			.limit(1);
		if (!speakerUser && params.body.speakerDoctorId) {
			throw new MedLegalDomainError(
				404,
				"SpeakerDoctorNotFound",
				"Указанный лечащий врач-докладчик не найден в организации.",
			);
		}
		speakerUserFullName = speakerUser?.fullName ?? null;
	}

	const speakerDoctorName =
		params.body.speakerDoctorName?.trim() ||
		speakerUserFullName?.trim() ||
		"";
	const normalizedSpeakerName = normalizePersonName(speakerDoctorName);

	// Контроль кворума ВК по Приказу МЗ № 502н: лечащий врач-докладчик не голосует (409 Conflict)
	const nonSpeakerMembers: VkkCommissionMemberInput[] = [];
	const seenVoterKeys = new Set<string>();
	let speakerIncludedInVotingList = false;

	for (const member of params.body.commissionMembers) {
		const matchesId =
			Boolean(effectiveSpeakerDoctorId) &&
			Boolean(member.doctorId) &&
			member.doctorId === effectiveSpeakerDoctorId;
		const matchesName =
			Boolean(normalizedSpeakerName) &&
			normalizePersonName(member.name) === normalizedSpeakerName;

		if (matchesId || matchesName) {
			speakerIncludedInVotingList = true;
			continue;
		}
		const voterKey = member.doctorId
			? `id:${member.doctorId}`
			: `name:${normalizePersonName(member.name)}`;
		if (seenVoterKeys.has(voterKey)) {
			continue;
		}
		seenVoterKeys.add(voterKey);
		nonSpeakerMembers.push(member);
	}

	if (speakerIncludedInVotingList) {
		throw new MedLegalDomainError(
			409,
			"QUORUM_CONFLICT_SPEAKER_CANNOT_VOTE",
			"Лечащий врач-докладчик не может учитываться в числе голосующих членов врачебной комиссии (Приказ МЗ № 502н).",
		);
	}

	if (nonSpeakerMembers.length < 3) {
		throw new MedLegalDomainError(
			400,
			"VKK_QUORUM_INSUFFICIENT",
			"Для правомочности заседания врачебной комиссии требуется кворум не менее 3 голосующих врачей.",
		);
	}

	const rawTeethList =
		params.body.targetTeeth.length > 0
			? params.body.targetTeeth
			: reclamation.toothNumber
				? [String(reclamation.toothNumber)]
				: [];

	const normalizedTeeth = [
		...new Set(
			rawTeethList
				.map((t) => normalizeFdiToothCode(t))
				.filter((t): t is string => t !== null),
		),
	];

	if (domainProfile.requiresTargetTeeth && normalizedTeeth.length === 0) {
		throw new MedLegalDomainError(
			400,
			"InvalidTargetTeeth",
			"Для данного клинического профиля укажите хотя бы один зуб в формате FDI (например, 1.6 или 16).",
		);
	}

	const { targetToothNumbersInt, matchesTargetTooth } =
		buildTargetToothMatcher(normalizedTeeth);

	const visitRows = await tx
		.select()
		.from(visits)
		.where(
			and(eq(visits.organizationId, params.organizationId), eq(visits.patientId, patient.id)),
		)
		.orderBy(asc(visits.createdAt));
	const diaryRows = await tx
		.select()
		.from(visitDiaries)
		.where(
			and(
				eq(visitDiaries.organizationId, params.organizationId),
				eq(visitDiaries.patientId, patient.id),
			),
		)
		.orderBy(asc(visitDiaries.createdAt));
	const itemRows = await tx
		.select()
		.from(treatmentItems)
		.where(
			and(
				eq(treatmentItems.organizationId, params.organizationId),
				eq(treatmentItems.patientId, patient.id),
			),
		);
	const toothRows =
		targetToothNumbersInt.length > 0
			? await tx
					.select()
					.from(toothStates)
					.where(
						and(
							eq(toothStates.organizationId, params.organizationId),
							eq(toothStates.patientId, patient.id),
							inArray(toothStates.toothNumber, targetToothNumbersInt),
						),
					)
			: await tx
					.select()
					.from(toothStates)
					.where(
						and(
							eq(toothStates.organizationId, params.organizationId),
							eq(toothStates.patientId, patient.id),
						),
					);
	const imagingRows = await tx
		.select()
		.from(imagingStudies)
		.where(
			and(
				eq(imagingStudies.organizationId, params.organizationId),
				eq(imagingStudies.patientId, patient.id),
			),
		)
		.orderBy(asc(imagingStudies.capturedAt));
	const photoLinkRows = await tx
		.select()
		.from(visitExaminationPhotoLinks)
		.where(
			and(
				eq(visitExaminationPhotoLinks.organizationId, params.organizationId),
				eq(visitExaminationPhotoLinks.patientId, patient.id),
			),
		);
	const photoProtocolRows = await tx
		.select()
		.from(patientPhotoProtocols)
		.where(
			and(
				eq(patientPhotoProtocols.organizationId, params.organizationId),
				eq(patientPhotoProtocols.patientId, patient.id),
			),
		);
	const docRows = await tx
		.select()
		.from(generatedDocuments)
		.where(
			and(
				eq(generatedDocuments.organizationId, params.organizationId),
				eq(generatedDocuments.patientId, patient.id),
			),
		)
		.orderBy(asc(generatedDocuments.createdAt));
	const signatureRows = await tx
		.select()
		.from(documentSignatures)
		.where(
			and(
				eq(documentSignatures.organizationId, params.organizationId),
				eq(documentSignatures.patientId, patient.id),
			),
		);
	const consentRows = await tx
		.select()
		.from(patientConsents)
		.where(
			and(
				eq(patientConsents.organizationId, params.organizationId),
				eq(patientConsents.patientId, patient.id),
			),
		);
	const invoiceRows = await tx
		.select()
		.from(patientInvoices)
		.where(
			and(
				eq(patientInvoices.organizationId, params.organizationId),
				eq(patientInvoices.patientId, patient.id),
			),
		);
	const invoiceItemRows = await tx
		.select({
			id: invoiceItems.id,
			invoiceId: invoiceItems.invoiceId,
			name: invoiceItems.name,
			toothCode: invoiceItems.toothCode,
			totalPriceKopecks: invoiceItems.totalPriceKopecks,
		})
		.from(invoiceItems)
		.innerJoin(patientInvoices, eq(invoiceItems.invoiceId, patientInvoices.id))
		.where(
			and(
				eq(invoiceItems.organizationId, params.organizationId),
				eq(patientInvoices.organizationId, params.organizationId),
				eq(patientInvoices.patientId, patient.id),
			),
		);
	const paymentRows = await tx
		.select()
		.from(payments)
		.where(
			and(eq(payments.organizationId, params.organizationId), eq(payments.patientId, patient.id)),
		);
	const implantRows = await tx
		.select()
		.from(patientImplantInstallations)
		.where(
			and(
				eq(patientImplantInstallations.organizationId, params.organizationId),
				eq(patientImplantInstallations.patientId, patient.id),
			),
		);
	const warrantyCycleRows = await tx
		.select()
		.from(warrantyCheckupCycles)
		.where(
			and(
				eq(warrantyCheckupCycles.organizationId, params.organizationId),
				eq(warrantyCheckupCycles.patientId, patient.id),
			),
		);
	const labOrderRows = await tx
		.select()
		.from(labOrders)
		.where(
			and(
				eq(labOrders.organizationId, params.organizationId),
				eq(labOrders.patientId, patient.id),
			),
		);
	const orthoCourseRows = await tx
		.select()
		.from(orthoTreatmentCourses)
		.where(
			and(
				eq(orthoTreatmentCourses.organizationId, params.organizationId),
				eq(orthoTreatmentCourses.patientId, patient.id),
			),
		);
	const orthoHandoverRows = await tx
		.select()
		.from(orthodonticHandoverActs)
		.where(
			and(
				eq(orthodonticHandoverActs.organizationId, params.organizationId),
				eq(orthodonticHandoverActs.patientId, patient.id),
			),
		);
	const dmsItemRows = await tx
		.select()
		.from(dmsRegistryItems)
		.where(
			and(
				eq(dmsRegistryItems.organizationId, params.organizationId),
				eq(dmsRegistryItems.patientId, patient.id),
			),
		);

	const diariesByVisit = new Map<string, typeof diaryRows>();
	for (const d of diaryRows) {
		const list = diariesByVisit.get(d.visitId) ?? [];
		list.push(d);
		diariesByVisit.set(d.visitId, list);
	}

	const itemsByVisit = new Map<string, typeof itemRows>();
	for (const item of itemRows) {
		if (!item.visitId) continue;
		const list = itemsByVisit.get(item.visitId) ?? [];
		list.push(item);
		itemsByVisit.set(item.visitId, list);
	}

	const chronology: VkkChronologyVisitItem[] = visitRows.map((v) => {
		const vDiaries = diariesByVisit.get(v.id) ?? [];
		const vItems = itemsByVisit.get(v.id) ?? [];
		const primaryDiary = vDiaries[vDiaries.length - 1];
		const vImaging = imagingRows.filter(
			(img) => img.visitId === v.id || matchesTargetTooth(img.toothCode),
		);
		const vPhotosCount =
			photoLinkRows.filter((p) => p.visitId === v.id).length +
			photoProtocolRows.filter((p) => p.visitId === v.id).length;

		return {
			visitId: v.id,
			visitDateIso: v.createdAt.toISOString(),
			status: v.status,
			matchesTargetTeeth:
				vItems.some((it) => matchesTargetTooth(it.toothCode)) ||
				vDiaries.some((d) => matchesTargetTooth(d.diagnosisTooth)),
			complaint: primaryDiary?.complaint ?? v.complaint ?? null,
			anamnesis: primaryDiary?.anamnesis ?? v.anamnesis ?? null,
			objectiveStatus: primaryDiary?.statusLocalis ?? v.objectiveStatus ?? null,
			diagnosis: v.diagnosis ?? null,
			diagnosisIcd10: primaryDiary?.diagnosisIcd10 ?? null,
			treatmentDescription:
				primaryDiary?.treatmentDescription ?? v.treatmentPlan ?? null,
			procedures: vItems.map((it) => ({
				id: it.id,
				title: it.title,
				toothCode: it.toothCode ?? null,
				priceKopecks: Number(computeTreatmentItemTotalKopecks(it)),
				status: it.status,
			})),
			imagingCount: vImaging.length,
			photosCount: vPhotosCount,
		};
	});

	const financial = auditReclamationFinancialSources({
		normalizedTeeth,
		matchesTargetTooth,
		claimedAmountKopecks: params.body.claimedAmountKopecks,
		paymentRows,
		dmsItemRows,
		invoiceRows,
		invoiceItemRows,
		treatmentItemRows: itemRows,
	});

	const trayBarcodes = [
		...new Set(
			diaryRows
				.map((d) => d.instrumentTrayBarcode?.trim())
				.filter((b): b is string => Boolean(b)),
		),
	];
	const linkedSterilizationLogs =
		trayBarcodes.length > 0
			? await tx
					.select({
						id: sterilizationLogs.id,
						barcode: sterilizationLogs.barcode,
						status: sterilizationLogs.status,
						passedIndicator: sterilizationLogs.passedIndicator,
					})
					.from(sterilizationLogs)
					.where(
						and(
							eq(sterilizationLogs.organizationId, params.organizationId),
							inArray(sterilizationLogs.barcode, trayBarcodes),
						),
					)
			: [];

	const riskPreflight = evaluateVkkRiskPreflight({
		domainProfile,
		domainId: params.body.domainId,
		disputeBasis,
		body: params.body,
		patientBirthDate: patient.birthDate,
		reclamationDetails: reclamation.complicationDetails,
		targetToothNumbersInt,
		matchesTargetTooth,
		diaryRows,
		toothRows,
		itemRows,
		imagingRows,
		photoLinkCount: photoLinkRows.length,
		photoProtocolCount: photoProtocolRows.length,
		docRows,
		signatureRows,
		consentRows,
		implantRows,
		warrantyCycleRows,
		labOrderRows,
		orthoCourseCount: orthoCourseRows.length,
		orthoHandoverCount: orthoHandoverRows.length,
		trayBarcodes,
		linkedSterilizationLogs,
	});

	const effectiveIcd10Codes =
		params.body.icd10Codes.length > 0
			? params.body.icd10Codes
			: [
					...new Set([
						...diaryRows
							.map((d) => d.diagnosisIcd10?.trim())
							.filter((x): x is string => Boolean(x)),
						...domainProfile.defaultIcd10Codes,
					]),
				];

	const guidelines = findClinicalGuidelinesForIcd10(effectiveIcd10Codes);
	const displayTeeth = normalizedTeeth.map(formatFdiToothDisplay);

	const guidelineSectionLines =
		guidelines.length > 0
			? guidelines.map(
					(g) =>
						`- ${g.titleRu} (ID в реестре: ${g.rubricatorId}, утв. ${g.approvedDateRu}, ${g.approvedBy}). Критерии: ${g.qualityCriteriaRu.slice(0, 3).join("; ")}.`,
				)
			: effectiveIcd10Codes.length > 0
				? [
						`- Применены профильные критерии оценки качества медицинской помощи по кодам: ${effectiveIcd10Codes.join(", ")}.`,
					]
				: ["- Применены требования порядка выдачи медицинской документации (Приказ МЗ № 789н)."];

	const membersLines = nonSpeakerMembers.map(
		(m, idx) =>
			`${idx + 1}. ${m.name} — ${computeRoleLabelRu(m.roleInCommission)} (с правом голоса)`,
	);

	const labResponsibilityNote =
		params.body.domainId === "orthopedics_lab"
			? params.body.labFaultSuspected
				? "Разграничение ответственности: предварительно выявлены признаки производственного дефекта зуботехнической лаборатории (ЗТЛ)."
				: "Разграничение ответственности: клиническая и лабораторная документация сопоставлены."
			: "";

	const rawProtocolText = [
		`ПРОТОКОЛ ЗАСЕДАНИЯ ВРАЧЕБНОЙ КОМИССИИ (Приказ МЗ РФ № 502н)`,
		`Медицинская организация: ${orgName}${org?.medicalLicenseNumber ? ` (Лицензия ${org.medicalLicenseNumber})` : ""}`,
		`Профиль разбора: ${domainProfile.labelRu} | Основание: ${DISPUTE_BASIS_LABELS_RU[disputeBasis]}`,
		`Пациент: ${patient.fullName}${patient.birthDate ? `, д.р. ${patient.birthDate}` : ""}`,
		displayTeeth.length > 0 ? `Спорные зубы: ${displayTeeth.join(", ")}` : "",
		effectiveIcd10Codes.length > 0 ? `Коды МКБ-10: ${effectiveIcd10Codes.join(", ")}` : "",
		speakerDoctorName
			? `Лечащий врач-докладчик (без права голоса): ${speakerDoctorName}`
			: "Лечащий врач-докладчик (без права голоса): не указан",
		`Голосующий состав комиссии (кворум ${nonSpeakerMembers.length} чел.):`,
		...membersLines,
		`Суть обращения: ${reclamation.complicationDetails}`,
		params.body.agendaNotes ? `Дополнительная повестка: ${params.body.agendaNotes}` : "",
		labResponsibilityNote,
		`Методическое заключение профиля: ${domainProfile.neutralConclusionTemplateRu}`,
		`Применённые Клинические рекомендации из верифицированного реестра:`,
		...guidelineSectionLines,
		`Финансовая сверка: заявлено ${formatKopecksRu(financial.claimedKop)}; оплачено по спорным позициям ${formatKopecksRu(financial.paidForTargetTeethKop)}; прямые оплаты пациента ${formatKopecksRu(financial.patientDirectPaidKop)}; оплата ДМС ${formatKopecksRu(financial.effectiveDmsPaidKop)}.`,
		`Оценка доказательной базы: ${riskPreflight.summaryRu}`,
	]
		.filter(Boolean)
		.join("\n");

	const citationCheck = verifyClinicalGuidelineCitations(
		rawProtocolText,
		effectiveIcd10Codes,
	);
	const dlpResult = scrubMedLegalPiiForAi(rawProtocolText, {
		knownNames: [patient.fullName],
		patientBirthDate: patient.birthDate,
	});
	const tripleDeadlines = computeReclamationDeadlines({
		receivedAt: reclamation.receivedAt ?? reclamation.createdAt,
		vkkScheduledAt: reclamation.vkkScheduledAt,
		formalResponseSentAt: reclamation.formalResponseSentAt,
		emkExtractRequested:
			params.body.requestedEmkExtract || domainProfile.requiresEmk30dTimerByDefault,
		hasMonetaryOrWarrantyClaim: domainProfile.requiresZozpp10dTimer,
	});

	return {
		reclamationId: reclamation.id,
		patientId: patient.id,
		domainId: params.body.domainId,
		disputeBasis,
		patientNameMaskedForAi: "[ПАЦИЕНТ]",
		targetTeeth: normalizedTeeth,
		icd10Codes: effectiveIcd10Codes,
		speakerDoctorId: effectiveSpeakerDoctorId,
		speakerDoctorName,
		votingCommissionMembers: nonSpeakerMembers,
		votingQuorumCount: nonSpeakerMembers.length,
		chronology,
		financialComparison: financial.comparison,
		riskPreflight,
		guidelines,
		citationsValid: citationCheck.valid,
		citationWarnings: citationCheck.issues.map((i) => i.messageRu),
		dlpMaskedCount: dlpResult.maskedCount,
		dlpMaskedCategories: dlpResult.maskedCategories,
		scrubbedAiSummary: dlpResult.scrubbedText,
		protocolText: rawProtocolText,
		tripleDeadlines,
	};
}

export async function issueVkkProtocolInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		reclamationId: string;
		actorUserId?: string | null | undefined;
		body: VkkProtocolGenerateBody;
	},
) {
	const assembly = await assembleVkkProtocolDraftInTx(tx, {
		organizationId: params.organizationId,
		reclamationId: params.reclamationId,
		body: params.body,
	});

	if (params.body.issueImmediately === false) {
		return {
			mode: "draft" as const,
			protocolNumber: null,
			document: null,
			...assembly,
		};
	}

	await tx
		.select({ id: organizations.id })
		.from(organizations)
		.where(eq(organizations.id, params.organizationId))
		.orderBy(asc(organizations.id))
		.for("no key update")
		.limit(1);

	const [countRow] = await tx
		.select({ count: sql<number>`count(*)::int` })
		.from(generatedDocuments)
		.where(
			and(
				eq(generatedDocuments.organizationId, params.organizationId),
				eq(generatedDocuments.kind, "warranty_service_memo"),
				sql`${generatedDocuments.payloadJson} LIKE '%"vkk_protocol_502n"%'`,
			),
		);

	const protocolNumber = Number(countRow?.count ?? 0) + 1;
	const now = new Date();
	const finalText = `ПРОТОКОЛ № ${protocolNumber}\n${assembly.protocolText}`;
	const snapshotSha256 = createHash("sha256").update(finalText, "utf8").digest("hex");

	const [doc] = await tx
		.insert(generatedDocuments)
		.values({
			organizationId: params.organizationId,
			patientId: assembly.patientId,
			kind: "warranty_service_memo",
			status: "issued",
			title: `Протокол врачебной комиссии № ${protocolNumber}`,
			issuedAt: now,
			issuedByUserId: params.actorUserId ?? null,
			issuedSnapshotSha256: snapshotSha256,
			payloadJson: JSON.stringify({
				documentSubtype: "vkk_protocol_502n",
				protocolNumber,
				reclamationId: assembly.reclamationId,
				domainId: assembly.domainId,
				disputeBasis: assembly.disputeBasis,
				targetTeeth: assembly.targetTeeth,
				icd10Codes: assembly.icd10Codes,
				speakerDoctorId: assembly.speakerDoctorId,
				speakerDoctorName: assembly.speakerDoctorName,
				votingCommissionMembers: assembly.votingCommissionMembers,
				votingQuorumCount: assembly.votingQuorumCount,
				requestedEmkExtract: params.body.requestedEmkExtract,
				rpoTrackingNumber: params.body.rpoTrackingNumber ?? null,
				patientNoShowAct: params.body.patientNoShowAct,
				labFaultSuspected: params.body.labFaultSuspected,
				financialComparison: assembly.financialComparison,
				riskPreflight: assembly.riskPreflight,
				guidelines: assembly.guidelines.map((g) => ({
					id: g.id,
					rubricatorId: g.rubricatorId,
					titleRu: g.titleRu,
					approvedDateRu: g.approvedDateRu,
				})),
				chronologyCount: assembly.chronology.length,
				chronology: assembly.chronology,
				dlpMaskedCount: assembly.dlpMaskedCount,
				immutable: true,
			}),
		})
		.returning();

	if (!doc) {
		throw new MedLegalDomainError(
			500,
			"VkkProtocolDocFailed",
			"Не удалось сохранить подписанный протокол врачебной комиссии.",
		);
	}

	await tx
		.update(patientReclamations)
		.set({ vkkScheduledAt: now, updatedAt: now })
		.where(
			and(
				eq(patientReclamations.organizationId, params.organizationId),
				eq(patientReclamations.id, assembly.reclamationId),
			),
		);

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "patient_reclamation",
			entityId: assembly.reclamationId,
			action: "reclamation.vkk_protocol_issued",
			reason: `protocol:${protocolNumber}:domain:${assembly.domainId}:doc:${doc.id}`,
			actorUserId: params.actorUserId ?? null,
		},
		tx,
	);

	return {
		mode: "issued" as const,
		protocolNumber,
		document: doc,
		...assembly,
		protocolText: finalText,
	};
}
