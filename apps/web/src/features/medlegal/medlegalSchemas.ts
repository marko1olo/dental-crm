import { z } from "zod";

export const clinicalEvidenceItemSchema = z.object({
	code: z.string(),
	titleRu: z.string(),
	weightPercent: z.number(),
	severity: z.enum(["mandatory", "recommended"]),
	satisfied: z.boolean(),
	statutoryBasis: z.string(),
});

export const clinicalEvidenceEvaluationSchema = z.object({
	visitId: z.string(),
	patientId: z.string(),
	profile: z.string(),
	ageRegime: z.string(),
	ageYears: z.number().nullable(),
	isMinor: z.boolean(),
	requiresRepresentativeSigner: z.boolean(),
	representativeSignAvailable: z.boolean(),
	isDmsVisit: z.boolean(),
	refusalOverrideApplied: z.boolean(),
	scorePercent: z.number(),
	ctaDisabled: z.boolean(),
	items: z.array(clinicalEvidenceItemSchema),
	missingRequiredCodes: z.array(z.string()),
	missingRequiredTitlesRu: z.array(z.string()),
	evaluatedAt: z.string(),
});

export type ClinicalEvidenceEvaluation = z.infer<typeof clinicalEvidenceEvaluationSchema>;
export type ClinicalEvidenceItem = z.infer<typeof clinicalEvidenceItemSchema>;

export const dailyDigestIncompleteVisitSchema = z.object({
	visitId: z.string(),
	patientId: z.string(),
	patientName: z.string().optional(),
	doctorId: z.string().optional(),
	doctorName: z.string().optional(),
	profile: z.string(),
	ageRegime: z.string().optional(),
	scorePercent: z.number(),
	missingRequiredCodes: z.array(z.string()),
	missingRequiredTitlesRu: z.array(z.string()),
	refusalOverrideApplied: z.boolean(),
});

export const dailyEvidenceDigestSchema = z.object({
	dateYmd: z.string(),
	timeZone: z.string(),
	thresholdPercent: z.number(),
	totalVisitsEvaluated: z.number(),
	incompleteCount: z.number(),
	incompleteVisits: z.array(dailyDigestIncompleteVisitSchema),
});

export type DailyEvidenceDigest = z.infer<typeof dailyEvidenceDigestSchema>;
export type DailyDigestIncompleteVisit = z.infer<typeof dailyDigestIncompleteVisitSchema>;

export const pepAgreementSchema = z.object({
	id: z.string(),
	patientId: z.string(),
	signerRole: z.string(),
	trustedPhoneE164: z.string(),
	establishedVia: z.string(),
	agreementVersion: z.string(),
	status: z.string(),
	signedAt: z.string().nullable().optional(),
	createdAt: z.string(),
});

export type PepAgreementRecord = z.infer<typeof pepAgreementSchema>;

export const pepAgreementResponseSchema = z.object({
	agreement: pepAgreementSchema,
});

export const signingPacketSchema = z.object({
	id: z.string(),
	patientId: z.string(),
	visitId: z.string().nullable().optional(),
	status: z.string(),
	channel: z.string(),
	signerRole: z.string(),
	signerAgeRegime: z.string().optional(),
	documentIdsJson: z.array(z.string()).optional(),
	packetSha256: z.string().optional(),
	expiresAt: z.string(),
	completedAt: z.string().nullable().optional(),
	createdAt: z.string().optional(),
});

export const ageResolutionSchema = z.object({
	ageYears: z.number().nullable(),
	ageRegime: z.string(),
	signerRole: z.string(),
	requiresRepresentativeSigner: z.boolean(),
});

export const signingPacketResponseSchema = z.object({
	packet: signingPacketSchema,
	publicToken: z.string(),
	ageResolution: ageResolutionSchema.optional(),
});

export type SigningPacketResponse = z.infer<typeof signingPacketResponseSchema>;

export const freezeDocumentResponseSchema = z.object({
	documentId: z.string(),
	frozenPdfPath: z.string(),
	frozenPdfSha256: z.string(),
	frozenPdfSizeBytes: z.number(),
	reusedExisting: z.boolean(),
});

export type FreezeDocumentResponse = z.infer<typeof freezeDocumentResponseSchema>;

export const diaryRevisionItemSchema = z.object({
	id: z.string(),
	previousVersion: z.number(),
	previousDiaryHash: z.string().nullable(),
	newDiaryHash: z.string().nullable(),
	previousCryptoSignaturePkcs7: z.string().nullable(),
	previousCertSerial: z.string().nullable(),
	previousSignedAt: z.string().nullable(),
	prevRevisionChainHash: z.string().nullable(),
	revisionChainHash: z.string().nullable(),
	revisionReason: z.string(),
	revisedAt: z.string(),
	revisedByFullName: z.string().nullable().optional(),
});

export const diaryRevisionsResponseSchema = z.object({
	revisions: z.array(diaryRevisionItemSchema),
});

export type DiaryRevisionItem = z.infer<typeof diaryRevisionItemSchema>;

export const warrantyCertificateSummarySchema = z.object({
	id: z.string(),
	certificateNumber: z.string(),
	patientId: z.string().optional(),
	status: z.string().optional(),
	baseWarrantyMonths: z.number().optional(),
	extendedWarrantyMonths: z.number().optional(),
	extendedStatus: z.string().optional(),
	checkupIntervalMonths: z.number().optional(),
	warrantyMonths: z.number().optional(),
	serviceLifeMonths: z.number().optional(),
	issuedAt: z.string().nullable().optional(),
	expiresAt: z.string().nullable().optional(),
});

export type WarrantyCertificateSummary = z.infer<typeof warrantyCertificateSummarySchema>;

export const warrantyCertificatesListResponseSchema = z.object({
	certificates: z.array(warrantyCertificateSummarySchema),
});

export const warrantyCheckupCycleSchema = z.object({
	id: z.string(),
	warrantyCertificateId: z.string().optional(),
	patientId: z.string().optional(),
	cycleNumber: z.number(),
	windowStartDate: z.string(),
	windowEndDate: z.string(),
	status: z.string(),
	notice1SentAt: z.string().nullable().optional(),
	notice2SentAt: z.string().nullable().optional(),
	deliveredNoticesCount: z.number().optional(),
	completedAt: z.string().nullable().optional(),
	missedEvaluatedAt: z.string().nullable().optional(),
	notes: z.string().nullable().optional(),
});

export const warrantyCyclesListResponseSchema = z.object({
	certificate: warrantyCertificateSummarySchema,
	cycles: z.array(warrantyCheckupCycleSchema),
});

export type WarrantyCheckupCycle = z.infer<typeof warrantyCheckupCycleSchema>;
export type WarrantyCyclesListResponse = z.infer<typeof warrantyCyclesListResponseSchema>;

export const warrantyCycleMutationResponseSchema = z.object({
	cycle: warrantyCheckupCycleSchema.optional(),
	extendedStatus: z.string().optional(),
	decisionReason: z.string().optional(),
});

export const warrantyClaimSchema = z.object({
	id: z.string(),
	warrantyCertificateId: z.string().nullable().optional(),
	patientId: z.string(),
	visitId: z.string().nullable().optional(),
	toothNumberFdi: z.number().nullable().optional(),
	defectDescription: z.string(),
	responsibility: z.string(),
	status: z.string(),
	materialLossKopecks: z.number(),
	labRemakeCostKopecks: z.number(),
	clawbackAmountKopecks: z.number(),
	resolutionNotes: z.string().nullable().optional(),
	createdAt: z.string(),
});

export const warrantyClaimsListResponseSchema = z.object({
	claims: z.array(warrantyClaimSchema),
});

export const warrantyClaimCreateResponseSchema = z.object({
	claim: warrantyClaimSchema,
	clawbackNote: z.string().nullable().optional(),
});

export type WarrantyClaimRecord = z.infer<typeof warrantyClaimSchema>;

export const reclamationDeadlineWindowSchema = z.object({
	deadlineAtIso: z.string(),
	daysRemaining: z.number(),
	isOverdue: z.boolean(),
	isUrgent: z.boolean(),
});

export const reclamationTripleDeadlinesSchema = z.object({
	receivedAtIso: z.string(),
	zozpp10d: reclamationDeadlineWindowSchema.extend({
		applicable: z.boolean().optional(),
		formalResponseSentAtIso: z.string().nullable(),
	}),
	vkkRecommended: reclamationDeadlineWindowSchema.extend({
		applicable: z.boolean().optional(),
		scheduledAtIso: z.string().nullable(),
	}),
	emkExtract30d: reclamationDeadlineWindowSchema.extend({
		requested: z.boolean(),
		issuedAtIso: z.string().nullable(),
	}),
});

export const reclamationActionResponseSchema = z.object({
	reclamation: z.record(z.string(), z.unknown()),
	document: z
		.object({
			id: z.string(),
			title: z.string(),
			kind: z.string(),
		})
		.nullable()
		.optional(),
	zozppDeadlineAt: z.string().nullable().optional(),
	outcomeStatus: z.string().optional(),
	patientNoShowAct: z.boolean().optional(),
	rpoTrackingNumber: z.string().nullable().optional(),
	tripleDeadlines: reclamationTripleDeadlinesSchema.optional(),
});

export type ReclamationActionResponse = z.infer<typeof reclamationActionResponseSchema>;

export const vkkProtocolGenerateResponseSchema = z.object({
	mode: z.enum(["draft", "issued"]),
	protocolNumber: z.number().nullable(),
	document: z
		.object({
			id: z.string(),
			title: z.string(),
			kind: z.string(),
		})
		.nullable(),
	reclamationId: z.string(),
	patientId: z.string(),
	domainId: z.string().optional(),
	disputeBasis: z.string().optional(),
	targetTeeth: z.array(z.string()),
	icd10Codes: z.array(z.string()),
	speakerDoctorId: z.string().nullable(),
	speakerDoctorName: z.string(),
	votingCommissionMembers: z.array(
		z.object({
			name: z.string(),
			roleInCommission: z.enum(["chair", "deputy", "member", "secretary"]),
			doctorId: z.string().nullable().optional(),
		}),
	),
	votingQuorumCount: z.number(),
	chronology: z.array(
		z.object({
			visitId: z.string(),
			visitDateIso: z.string(),
			status: z.string(),
			matchesTargetTeeth: z.boolean(),
			complaint: z.string().nullable(),
			anamnesis: z.string().nullable(),
			objectiveStatus: z.string().nullable(),
			diagnosis: z.string().nullable(),
			diagnosisIcd10: z.string().nullable(),
			treatmentDescription: z.string().nullable(),
			procedures: z.array(
				z.object({
					id: z.string(),
					title: z.string(),
					toothCode: z.string().nullable(),
					priceKopecks: z.number(),
					status: z.string(),
				}),
			),
			imagingCount: z.number(),
			photosCount: z.number(),
		}),
	),
	financialComparison: z.object({
		claimedAmountKopecks: z.number(),
		billedForTargetTeethKopecks: z.number(),
		paidForTargetTeethKopecks: z.number(),
		otherTeethPaidKopecks: z.number().optional(),
		dmsPaidKopecks: z.number().optional(),
		patientDirectPaidKopecks: z.number().optional(),
		totalPatientPaidKopecks: z.number(),
		overclaimKopecks: z.number(),
		hasOverclaim: z.boolean(),
		cashRefundProhibitedForCashless: z.boolean().optional(),
		byMethodKopecks: z
			.object({
				cashKopecks: z.number(),
				cardKopecks: z.number(),
				bankOrOnlineKopecks: z.number(),
				dmsInsuranceKopecks: z.number(),
				installmentKopecks: z.number(),
				otherKopecks: z.number(),
			})
			.optional(),
		warningsRu: z.array(z.string()).optional(),
	}),
	riskPreflight: z.object({
		domainId: z.string().optional(),
		disputeBasis: z.string().optional(),
		recommendedStrategy: z.enum([
			"defensible_position",
			"settlement_or_rework",
			"art32_incurred_settlement",
			"extract_only_compliance",
		]),
		summaryRu: z.string(),
		checkedRules: z.array(z.string()).optional(),
		vulnerableDefects: z.array(
			z.object({
				code: z.string(),
				severity: z.enum(["high", "medium"]),
				titleRu: z.string(),
				recommendationRu: z.string(),
			}),
		),
		missingEvidenceGaps: z
			.array(
				z.object({
					code: z.string(),
					severity: z.enum(["high", "medium"]),
					titleRu: z.string(),
					recommendationRu: z.string(),
				}),
			)
			.optional(),
	}),
	guidelines: z.array(
		z.object({
			id: z.string(),
			rubricatorId: z.string(),
			titleRu: z.string(),
			approvedBy: z.string(),
			approvedDateRu: z.string(),
			qualityCriteriaRu: z.array(z.string()),
		}),
	),
	citationsValid: z.boolean(),
	citationWarnings: z.array(z.string()),
	dlpMaskedCount: z.number(),
	dlpMaskedCategories: z.array(z.string()),
	scrubbedAiSummary: z.string(),
	protocolText: z.string(),
	tripleDeadlines: reclamationTripleDeadlinesSchema,
});

export type VkkProtocolGenerateResponse = z.infer<
	typeof vkkProtocolGenerateResponseSchema
>;

export const medicalExtractIssueResponseSchema = z.object({
	document: z.object({
		id: z.string(),
		title: z.string(),
		kind: z.string(),
	}),
	extractSha256: z.string(),
	totalSheetsCount: z.number(),
	inventoryItems: z.array(
		z.object({
			title: z.string(),
			sheetsCount: z.number(),
		}),
	),
	visitsCount: z.number(),
	imagingLinks: z.array(
		z.object({
			id: z.string(),
			title: z.string(),
			modality: z.string(),
			toothCode: z.string().nullable(),
			capturedAtIso: z.string(),
			downloadPath: z.string(),
		}),
	),
	deliveryMethod: z.enum(["hand_receipt", "registered_mail", "portal"]),
	requesterRole: z.enum(["patient", "legal_representative"]).optional(),
	recipientRepresentative: z.string().nullable(),
	representativeDocumentRef: z.string().nullable().optional(),
	rpoTrackingNumber: z.string().nullable(),
	tripleDeadlines: reclamationTripleDeadlinesSchema,
});

export type MedicalExtractIssueResponse = z.infer<
	typeof medicalExtractIssueResponseSchema
>;

export const publicReviewReplyViolationSchema = z.object({
	category: z.enum([
		"pii",
		"visit_fact",
		"tooth_reference",
		"diagnosis",
		"procedure",
		"financial_amount",
		"medical_card",
	]),
	descriptionRu: z.string(),
	matchedText: z.string(),
});

export const publicReviewReplyResponseSchema = z.object({
	document: z.object({
		id: z.string(),
		title: z.string(),
		kind: z.string(),
	}),
	platform: z.enum(["prodoctorov", "yandex_maps", "2gis", "other"]),
	isCompliant: z.boolean(),
	piiMaskedCount: z.number(),
	secrecyViolationCount: z.number(),
	violations: z.array(publicReviewReplyViolationSchema),
	maskedCategories: z.array(z.string()),
	scrubbedText: z.string(),
	safeTemplateText: z.string(),
});

export type PublicReviewReplyResponse = z.infer<
	typeof publicReviewReplyResponseSchema
>;

export const orthoHandoverActSchema = z.object({
	id: z.string(),
	patientId: z.string(),
	courseId: z.string(),
	handoverType: z.string(),
	reason: z.string(),
	totalCoursePriceKopecks: z.number(),
	totalPaidKopecks: z.number(),
	incurredActualCostKopecks: z.number(),
	doctorEarnedKopecks: z.number(),
	doctorAlreadyPaidKopecks: z.number(),
	refundDueToPatientKopecks: z.number(),
	patientAdditionalDueKopecks: z.number(),
	doctorClawbackOrHoldKopecks: z.number().optional(),
	unearnedAdvanceBalanceKopecks: z.number().optional(),
	newDoctorPoolKopecks: z.number().optional(),
	clinicalSnapshotJson: z.record(z.string(), z.unknown()).optional(),
	createdAt: z.string(),
});

export const orthoHandoverActsListResponseSchema = z.object({
	acts: z.array(orthoHandoverActSchema),
});

export const orthoHandoverActCreateResponseSchema = z.object({
	act: orthoHandoverActSchema,
	financials: z.object({
		totalCoursePriceKopecks: z.number(),
		totalPaidKopecks: z.number(),
		incurredActualCostKopecks: z.number(),
		doctorEarnedKopecks: z.number(),
		refundDueToPatientKopecks: z.number(),
		patientAdditionalDueKopecks: z.number(),
	}),
});

export type OrthoHandoverAct = z.infer<typeof orthoHandoverActSchema>;

export const emkCopyRequestSchema = z.object({
	id: z.string(),
	patientId: z.string(),
	requesterKind: z.string(),
	requesterFullName: z.string(),
	urgency: z.string(),
	deliveryFormat: z.string(),
	scopeDescription: z.string(),
	includeDicom: z.boolean(),
	status: z.string(),
	requestedAt: z.string(),
	statutoryDeadlineAt: z.string(),
	issuedAt: z.string().nullable().optional(),
	watermarkLabel: z.string().nullable().optional(),
	copyBundleSha256: z.string().nullable().optional(),
});

export const emkCopyRequestsListResponseSchema = z.object({
	requests: z.array(emkCopyRequestSchema),
});

export const emkCopyRequestSingleResponseSchema = z.object({
	request: emkCopyRequestSchema,
});

export type EmkCopyRequestRecord = z.infer<typeof emkCopyRequestSchema>;

export const judicialDossierSchema = z.object({
	id: z.string(),
	patientId: z.string(),
	caseReference: z.string().nullable().optional(),
	purpose: z.string(),
	status: z.string(),
	zipSha256: z.string(),
	zipSizeBytes: z.number(),
	manifestJson: z.record(z.string(), z.unknown()).optional(),
	auditChainVerified: z.boolean(),
	auditChainCheckedRows: z.number().optional(),
	createdAt: z.string(),
});

export const judicialDossiersListResponseSchema = z.object({
	dossiers: z.array(judicialDossierSchema),
});

export const judicialDossierBuildResponseSchema = z.object({
	dossier: judicialDossierSchema,
	auditChainCheck: z.object({
		valid: z.boolean(),
		checkedCount: z.number(),
		brokenRowId: z.string().nullable().optional(),
		reason: z.string().nullable().optional(),
	}),
	downloadUrl: z.string(),
});

export type JudicialDossierRecord = z.infer<typeof judicialDossierSchema>;
export type JudicialDossierBuildResponse = z.infer<typeof judicialDossierBuildResponseSchema>;

export const taxDeductionSubmissionSchema = z.object({
	id: z.string(),
	patientId: z.string(),
	taxYear: z.number(),
	certificateNumber: z.string(),
	correctionNumber: z.number(),
	payerFullName: z.string(),
	payerInn: z.string().nullable().optional(),
	patientKinshipCode: z.string(),
	code1Kopecks: z.number(),
	code2Kopecks: z.number(),
	xmlEncoding: z.string(),
	xmlFileName: z.string().nullable().optional(),
	xmlSha256: z.string().nullable().optional(),
	submissionChannel: z.string(),
	submissionStatus: z.string(),
	fnsReceiptId: z.string().nullable().optional(),
	createdAt: z.string(),
	updatedAt: z.string().optional(),
});

export const taxDeductionsListResponseSchema = z.object({
	submissions: z.array(taxDeductionSubmissionSchema),
});

export const taxBatchPrepareItemSchema = z.object({
	submission: taxDeductionSubmissionSchema,
	xmlFileName: z.string(),
	xmlSha256: z.string(),
	ndflEstimate: z.object({
		code1RefundKopecks: z.number(),
		code2RefundKopecks: z.number(),
		totalEstimatedRefundKopecks: z.number(),
		appliedRatePercent: z.number(),
	}),
	xmlPreviewUtf8: z.string(),
});

export const taxBatchPrepareResponseSchema = z.object({
	taxYear: z.number(),
	xmlEncoding: z.enum(["windows-1251", "UTF-8"]),
	submissions: z.array(taxBatchPrepareItemSchema),
});

export const taxCorrectionResponseSchema = z.object({
	correction: taxDeductionSubmissionSchema,
});

export const taxExportJsonResponseSchema = z.object({
	submission: taxDeductionSubmissionSchema,
	xmlFileName: z.string(),
	xmlSha256: z.string(),
	tksChannel: z.string(),
	tksReceiptId: z.string().nullable(),
	signatureAttached: z.boolean(),
	zipBase64: z.string(),
});

export type TaxDeductionSubmissionRecord = z.infer<typeof taxDeductionSubmissionSchema>;
export type TaxBatchPrepareResponse = z.infer<typeof taxBatchPrepareResponseSchema>;

export const patientPaymentSummarySchema = z.object({
	id: z.string(),
	amountKopecks: z.number(),
	status: z.string(),
	method: z.string(),
	patientId: z.string().nullable().optional(),
	paidAt: z.string().optional(),
	createdAt: z.string().optional(),
});

export const patientPaymentsListResponseSchema = z.object({
	data: z.array(patientPaymentSummarySchema),
});

export type PatientPaymentSummary = z.infer<typeof patientPaymentSummarySchema>;

export const egiszSlaItemSchema = z.object({
	outboxId: z.string(),
	visitId: z.string().nullable(),
	patientId: z.string(),
	docTypeNsiCode: z.string(),
	status: z.string(),
	signingMode: z.string().nullable().optional(),
	signedAtIso: z.string(),
	slaDeadlineAtIso: z.string(),
	remainingMinutes: z.number(),
	slaState: z.string(),
	flkErrorCode: z.string().nullable().optional(),
	flkHumanHint: z.string().nullable().optional(),
});

export const egiszSlaMonitorResponseSchema = z.object({
	summary: z.object({
		total: z.number(),
		withinSla: z.number(),
		warning: z.number(),
		breached: z.number(),
		registered: z.number(),
		skippedOptOut: z.number(),
	}),
	items: z.array(egiszSlaItemSchema),
});

export const egiszBatchSignResponseSchema = z.object({
	signedCount: z.number(),
	signingMode: z.string().optional(),
	outboxIds: z.array(z.string()),
});

export type EgiszSlaMonitorResponse = z.infer<typeof egiszSlaMonitorResponseSchema>;
export type EgiszSlaItem = z.infer<typeof egiszSlaItemSchema>;

export const mdlpBatchRouteResponseSchema = z.object({
	routed: z.object({
		outboxId: z.string(),
		schemaCode: z.string(),
		status: z.enum(["pending", "queued_offline_pending_gateway"]),
		registrarDeviceId: z.string().nullable(),
		offlineHoldReason: z.string().nullable(),
		docNum: z.string(),
		docDate: z.string(),
	}),
	dispatchResult: z.record(z.string(), z.unknown()).nullable(),
});

export type MdlpBatchRouteResponse = z.infer<typeof mdlpBatchRouteResponseSchema>;

export const pdnIncidentSchema = z.object({
	id: z.string(),
	title: z.string(),
	description: z.string(),
	severity: z.string(),
	affectedPatientsCount: z.number(),
	status: z.string(),
	detectedAt: z.string().optional(),
	primaryRknDeadlineAt: z.string(),
	investigationRknDeadlineAt: z.string(),
	rknPrimaryNotifiedAt: z.string().nullable().optional(),
	rknPrimaryRefNumber: z.string().nullable().optional(),
	rknFinalNotifiedAt: z.string().nullable().optional(),
	rknFinalRefNumber: z.string().nullable().optional(),
	createdAt: z.string(),
});

export const pdnDestructionActSchema = z.object({
	id: z.string(),
	actNumber: z.string(),
	subjectPatientId: z.string().nullable().optional(),
	subjectDisplayMasked: z.string(),
	legalBasis: z.string(),
	destroyedCategoriesJson: z.array(z.string()),
	destructionMethod: z.string(),
	auditChainVerified: z.boolean(),
	commissionMembersJson: z
		.array(
			z.object({
				fullName: z.string(),
				roleTitle: z.string(),
			}),
		)
		.optional(),
	destroyedAt: z.string(),
	retainUntil: z.string(),
});

export const pdnComplianceOverviewSchema = z.object({
	profile: z
		.object({
			id: z.string(),
			entityLegalForm: z.string(),
			dpoFullName: z.string().nullable().optional(),
			rknRegistryNumber: z.string().nullable().optional(),
			lnaBundleVersion: z.number().nullable().optional(),
			lastLnaGeneratedAt: z.string().nullable().optional(),
		})
		.nullable(),
	inferredLegalForm: z.enum(["ip_solo", "ip_with_staff", "ooo"]),
	patientsCount: z.number(),
	aiPrivacyMode: z.string(),
	incidents: z.array(pdnIncidentSchema),
	destructionActs: z.array(pdnDestructionActSchema),
});

export const generatedLnaDocSchema = z.object({
	code: z.string(),
	title: z.string(),
	statutoryBasis: z.string(),
	applicableFor: z.string(),
	contentMarkdown: z.string(),
});

export const pdnGenerateLnaResponseSchema = z.object({
	profile: z.object({
		id: z.string(),
		entityLegalForm: z.string(),
		lnaBundleVersion: z.number().nullable().optional(),
		lastLnaGeneratedAt: z.string().nullable().optional(),
	}),
	legalForm: z.enum(["ip_solo", "ip_with_staff", "ooo"]),
	documents: z.array(generatedLnaDocSchema),
});

export const pdnIncidentSingleResponseSchema = z.object({
	incident: pdnIncidentSchema,
});

export const pdnDestructionActSingleResponseSchema = z.object({
	act: pdnDestructionActSchema,
});

export type PdnComplianceOverview = z.infer<typeof pdnComplianceOverviewSchema>;
export type PdnIncidentRecord = z.infer<typeof pdnIncidentSchema>;
export type PdnDestructionActRecord = z.infer<typeof pdnDestructionActSchema>;
export type GeneratedLnaDoc = z.infer<typeof generatedLnaDocSchema>;

export const vkkQualityAuditSchema = z.object({
	id: z.string(),
	quarterKey: z.string(),
	auditMode: z.string(),
	status: z.string(),
	sampledVisitsCount: z.number(),
	meanEvidenceScore: z.union([z.string(), z.number()]),
	findingsJson: z.array(z.record(z.string(), z.unknown())),
	dmsMeeSummaryJson: z.record(z.string(), z.unknown()),
	correctivePlanJson: z.array(z.record(z.string(), z.unknown())),
	signedAt: z.string().nullable().optional(),
	createdAt: z.string(),
});

export const vkkAuditsListResponseSchema = z.object({
	audits: z.array(vkkQualityAuditSchema),
});

export const vkkAuditSingleResponseSchema = z.object({
	audit: vkkQualityAuditSchema,
});

export type VkkQualityAuditRecord = z.infer<typeof vkkQualityAuditSchema>;

export const dmsRegistrySummarySchema = z.object({
	id: z.string(),
	registryNumber: z.string(),
	insurerName: z.string().optional(),
	status: z.string(),
	totalInsurerClaimedKopecks: z.number().optional(),
	createdAt: z.string().optional(),
});

export const dmsRegistriesListResponseSchema = z.object({
	registries: z.array(dmsRegistrySummarySchema),
});

export const dmsPreflightDefectSchema = z.object({
	itemId: z.string(),
	patientFullName: z.string(),
	serviceName: z.string(),
	severity: z.enum(["blocker", "warning"]),
	code: z.string(),
	message: z.string(),
	estimatedMeeRiskKopecks: z.number(),
});

export const dmsPreflightResponseSchema = z.object({
	registryId: z.string(),
	registryNumber: z.string(),
	itemsChecked: z.number(),
	readyForSubmission: z.boolean(),
	totalClaimedKopecks: z.number(),
	totalMeeRiskKopecks: z.number(),
	defects: z.array(dmsPreflightDefectSchema),
});

export type DmsRegistrySummary = z.infer<typeof dmsRegistrySummarySchema>;
export type DmsPreflightResponse = z.infer<typeof dmsPreflightResponseSchema>;

export const orthoCourseRowSchema = z.object({
	id: z.string(),
	patientId: z.string(),
	status: z.string().optional(),
	totalCoursePriceKopecks: z.number().optional(),
	totalPaidKopecks: z.number().optional(),
	orthodontistAdvancePaidKopecks: z.number().optional(),
});

export const orthoCoursesListResponseSchema = z.object({
	courses: z.array(orthoCourseRowSchema),
});

export type OrthoCourseRow = z.infer<typeof orthoCourseRowSchema>;

const LEADERSHIP_AND_ADMIN_SHIELD_ROLES = new Set([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"manager",
	"accountant",
	"senior_admin",
	"administrator",
	"registrar",
	"receptionist",
	"system_admin",
]);

/**
 * Mandate 8n: non-solo doctors, assistants, nurses, curators and technicians
 * never see back-office legal/tax/regulatory queues. Solo doctors & leadership do.
 */
export function canAccessMedLegalShield(
	rawRole?: string | null,
	clinicMode?: string | null,
): boolean {
	if (clinicMode === "solo_doctor") {
		return true;
	}
	const role = (rawRole ?? "").trim().toLowerCase();
	if (!role) return false;
	return LEADERSHIP_AND_ADMIN_SHIELD_ROLES.has(role);
}

export function canReviewClinicQuality(
	rawRole?: string | null,
	clinicMode?: string | null,
): boolean {
	if (clinicMode === "solo_doctor") return true;
	const role = (rawRole ?? "").trim().toLowerCase();
	return (
		role === "owner" ||
		role === "director" ||
		role === "admin" ||
		role === "head_doctor" ||
		role === "manager" ||
		role === "system_admin"
	);
}
