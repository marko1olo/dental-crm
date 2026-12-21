import { z } from "zod";
import { localBridgeKindSchema, localBridgeReadinessItemSchema } from "./dicomHardwareAndBridgeSchemas.js";
import { type DentalSpecialty, dentalSpecialtySchema } from "./aiAndEgiszSchemas.js";
import { structuredAnamnesisSchema } from "./labOrderAndSterilizationSchemas.js";

export type LocalBridgeReadinessItem = z.infer<
	typeof localBridgeReadinessItemSchema
>;

export const localBridgeReadinessResponseSchema: z.ZodType<LocalBridgeReadinessResponse> = z.object({
	generatedAt: z.string(),
	allowRemoteBridgeProbe: z.boolean(),
	configuredCount: z.number().int().nonnegative(),
	readyCount: z.number().int().nonnegative(),
	bridges: z.array(localBridgeReadinessItemSchema),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type LocalBridgeReadinessResponse = {
	generatedAt: string;
	allowRemoteBridgeProbe: boolean;
	configuredCount: number;
	readyCount: number;
	bridges: LocalBridgeReadinessItem[];
	warnings: string[];
	nextAction: string;
};

export const localBridgeUseScenarioSchema = z.enum([
	"visit_dictation",
	"document_ocr",
	"price_photo_ocr",
	"cbct_mpr",
	"imaging_import",
]);

export type LocalBridgeUseScenario = z.infer<
	typeof localBridgeUseScenarioSchema
>;

export const localBridgeUsePathSchema = z.enum([
	"browser_local",
	"server_gateway",
	"local_bridge",
	"cloud_provider",
	"metadata_preview",
	"external_viewer",
	"manual_review",
]);

export type LocalBridgeUsePath = z.infer<typeof localBridgeUsePathSchema>;

export const localBridgeUsePlanStepSchema: z.ZodType<LocalBridgeUsePlanStep> = z.object({
	order: z.number().int().positive(),
	title: z.string(),
	owner: z.enum(["doctor", "administrator", "assistant", "system"]),
	path: localBridgeUsePathSchema,
	storesLocalFirst: z.boolean(),
	blocking: z.boolean(),
	detail: z.string(),
}).strict();

export type LocalBridgeUsePlanStep = {
	path: "browser_local" | "server_gateway" | "local_bridge" | "cloud_provider" | "metadata_preview" | "external_viewer" | "manual_review";
	order: number;
	title: string;
	owner: "doctor" | "administrator" | "assistant" | "system";
	storesLocalFirst: boolean;
	blocking: boolean;
	detail: string;
};

export const localBridgeUsePlanSchema: z.ZodType<LocalBridgeUsePlan> = z.object({
	scenario: localBridgeUseScenarioSchema,
	title: z.string(),
	primaryPath: localBridgeUsePathSchema,
	localBridgeKind: localBridgeKindSchema.nullable(),
	canProceed: z.boolean(),
	doctorBlocking: z.boolean(),
	confidence: z.number().min(0).max(1),
	steps: z.array(localBridgeUsePlanStepSchema),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type LocalBridgeUsePlan = {
	warnings: string[];
	nextAction: string;
	title: string;
	scenario: "visit_dictation" | "document_ocr" | "price_photo_ocr" | "cbct_mpr" | "imaging_import";
	primaryPath: "browser_local" | "server_gateway" | "local_bridge" | "cloud_provider" | "metadata_preview" | "external_viewer" | "manual_review";
	localBridgeKind: "speech_whisper" | "speech_vosk" | "dicom_cbct" | "ocr_vision" | "ohif_viewer" | "migration_staging" | null;
	canProceed: boolean;
	doctorBlocking: boolean;
	confidence: number;
	steps: {
		path: "browser_local" | "server_gateway" | "local_bridge" | "cloud_provider" | "metadata_preview" | "external_viewer" | "manual_review";
		order: number;
		title: string;
		owner: "doctor" | "administrator" | "assistant" | "system";
		storesLocalFirst: boolean;
		blocking: boolean;
		detail: string;
	}[];
};

export const localBridgeUsePlansResponseSchema: z.ZodType<LocalBridgeUsePlansResponse> = z.object({
	generatedAt: z.string(),
	readiness: localBridgeReadinessResponseSchema,
	plans: z.array(localBridgeUsePlanSchema),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type LocalBridgeUsePlansResponse = {
	generatedAt: string;
	warnings: string[];
	nextAction: string;
	readiness: {
		generatedAt: string;
		allowRemoteBridgeProbe: boolean;
		configuredCount: number;
		readyCount: number;
		bridges: LocalBridgeReadinessItem[];
		warnings: string[];
		nextAction: string;
	};
	plans: {
		warnings: string[];
		nextAction: string;
		title: string;
		scenario: "visit_dictation" | "document_ocr" | "price_photo_ocr" | "cbct_mpr" | "imaging_import";
		primaryPath: "browser_local" | "server_gateway" | "local_bridge" | "cloud_provider" | "metadata_preview" | "external_viewer" | "manual_review";
		localBridgeKind: "speech_whisper" | "speech_vosk" | "dicom_cbct" | "ocr_vision" | "ohif_viewer" | "migration_staging" | null;
		canProceed: boolean;
		doctorBlocking: boolean;
		confidence: number;
		steps: {
			path: "browser_local" | "server_gateway" | "local_bridge" | "cloud_provider" | "metadata_preview" | "external_viewer" | "manual_review";
			order: number;
			title: string;
			owner: "doctor" | "administrator" | "assistant" | "system";
			storesLocalFirst: boolean;
			blocking: boolean;
			detail: string;
		}[];
	}[];
};

export const visitNoteDraftRequestSchema: z.ZodType<VisitNoteDraftRequest, z.ZodTypeDef, VisitNoteDraftRequestInput> = z.object({
	patientId: z.string().uuid(),
	transcript: z.string().trim().min(1).max(80_000),
	specialty: dentalSpecialtySchema.default("universal"),
	source: z.enum(["voice", "typed", "image"]).default("voice"),
}).strict();

export type VisitNoteDraftRequest = {
	patientId: string;
	transcript: string;
	specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
	source: "voice" | "typed" | "image";
};
export type VisitNoteDraftRequestInput = {
	patientId: string;
	transcript: string;
	specialty?: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal" | undefined;
	source?: "voice" | "typed" | "image" | undefined;
};

export const visitNoteDraftQualitySchema: z.ZodType<VisitNoteDraftQuality> = z.object({
	level: z.enum(["ready", "review", "needs_more_dictation"]),
	confidence: z.number().min(0).max(1),
	specialty: dentalSpecialtySchema,
	detectedToothCodes: z.array(z.string()),
	detectedToothStates: z
		.record(
			z.enum(["idle", "watch", "planned", "done", "missing", "treatment"]),
		)
		.optional(),
	signals: z.array(z.string()),
	missingCriticalFields: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type VisitNoteDraftQuality = {
	nextAction: string;
	confidence: number;
	specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
	level: "ready" | "review" | "needs_more_dictation";
	detectedToothCodes: string[];
	signals: string[];
	missingCriticalFields: string[];
	detectedToothStates?: Record<string, "idle" | "watch" | "planned" | "done" | "missing" | "treatment"> | undefined;
};

export const visitNoteDraftSchema: z.ZodType<VisitNoteDraft, z.ZodTypeDef, VisitNoteDraftInput> = z.object({
	complaint: z.string().nullable(),
	anamnesis: z.string().nullable(),
	structuredAnamnesis: structuredAnamnesisSchema.nullable().optional(),
	objectiveStatus: z.string().nullable(),
	diagnosis: z.string().nullable(),
	treatmentPlan: z.string().nullable(),
	diagnosisTooth: z.union([z.string(), z.number()]).nullable().optional(),
	toothNumber: z.union([z.string(), z.number()]).nullable().optional(),
	quality: visitNoteDraftQualitySchema.optional(),
	warnings: z.array(z.string()).default([]),
}).strict();

export type VisitNoteDraft = {
	warnings: string[];
	complaint: string | null;
	anamnesis: string | null;
	objectiveStatus: string | null;
	diagnosis: string | null;
	treatmentPlan: string | null;
	structuredAnamnesis?: {
		narrative?: string | null | undefined;
		allergyStatus?: string | null | undefined;
		currentMedications?: string | null | undefined;
		chronicDiseases?: string | null | undefined;
		anticoagulants?: string | null | undefined;
		infectiousDiseases?: string | null | undefined;
		pregnancyStatus?: string | null | undefined;
		pastDentalHistory?: string | null | undefined;
		generalHealthNotes?: string | null | undefined;
	} | null | undefined;
	diagnosisTooth?: string | number | null | undefined;
	toothNumber?: string | number | null | undefined;
	quality?: {
		nextAction: string;
		confidence: number;
		specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
		level: "ready" | "review" | "needs_more_dictation";
		detectedToothCodes: string[];
		signals: string[];
		missingCriticalFields: string[];
		detectedToothStates?: Record<string, "idle" | "watch" | "planned" | "done" | "missing" | "treatment"> | undefined;
	} | undefined;
};
export type VisitNoteDraftInput = {
	complaint: string | null;
	anamnesis: string | null;
	objectiveStatus: string | null;
	diagnosis: string | null;
	treatmentPlan: string | null;
	warnings?: string[] | undefined;
	structuredAnamnesis?: {
		narrative?: string | null | undefined;
		allergyStatus?: string | null | undefined;
		currentMedications?: string | null | undefined;
		chronicDiseases?: string | null | undefined;
		anticoagulants?: string | null | undefined;
		infectiousDiseases?: string | null | undefined;
		pregnancyStatus?: string | null | undefined;
		pastDentalHistory?: string | null | undefined;
		generalHealthNotes?: string | null | undefined;
	} | null | undefined;
	diagnosisTooth?: string | number | null | undefined;
	toothNumber?: string | number | null | undefined;
	quality?: {
		nextAction: string;
		confidence: number;
		specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
		level: "ready" | "review" | "needs_more_dictation";
		detectedToothCodes: string[];
		signals: string[];
		missingCriticalFields: string[];
		detectedToothStates?: Record<string, "idle" | "watch" | "planned" | "done" | "missing" | "treatment"> | undefined;
	} | undefined;
};

export const visitDraftAutosaveSchema = z.object({
	visitId: z.string().uuid(),
	patientId: z.string().uuid(),
	selectedSpecialty: dentalSpecialtySchema,
	transcript: z.string(),
	draft: visitNoteDraftSchema,
	baseRevision: z.number().int().nonnegative().nullable(),
	clientDraftId: z.string().nullable(),
	clientSavedAt: z.string().nullable(),
	serverSavedAt: z.string(),
	transcriptHash: z.string(),
	hygieneIndices: z.record(z.unknown()).nullable().optional(),
}).strict();

export type VisitDraftAutosave = z.infer<typeof visitDraftAutosaveSchema>;

export const visitDraftAutosaveRequestSchema: z.ZodType<VisitDraftAutosaveRequest, z.ZodTypeDef, VisitDraftAutosaveRequestInput> = z.object({
	visitId: z.string().uuid(),
	patientId: z.string().uuid(),
	selectedSpecialty: dentalSpecialtySchema,
	transcript: z.string().max(80_000).default(""),
	draft: visitNoteDraftSchema,
	baseRevision: z.number().int().nonnegative().nullable().optional(),
	clientDraftId: z.string().min(1).max(120).nullable().optional(),
	clientSavedAt: z.string().nullable().optional(),
	hygieneIndices: z.record(z.unknown()).nullable().optional(),
}).strict();

export type VisitDraftAutosaveRequest = {
	patientId: string;
	transcript: string;
	visitId: string;
	selectedSpecialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
	draft: {
		warnings: string[];
		complaint: string | null;
		anamnesis: string | null;
		objectiveStatus: string | null;
		diagnosis: string | null;
		treatmentPlan: string | null;
		structuredAnamnesis?: {
			narrative?: string | null | undefined;
			allergyStatus?: string | null | undefined;
			currentMedications?: string | null | undefined;
			chronicDiseases?: string | null | undefined;
			anticoagulants?: string | null | undefined;
			infectiousDiseases?: string | null | undefined;
			pregnancyStatus?: string | null | undefined;
			pastDentalHistory?: string | null | undefined;
			generalHealthNotes?: string | null | undefined;
		} | null | undefined;
		diagnosisTooth?: string | number | null | undefined;
		toothNumber?: string | number | null | undefined;
		quality?: {
			nextAction: string;
			confidence: number;
			specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
			level: "ready" | "review" | "needs_more_dictation";
			detectedToothCodes: string[];
			signals: string[];
			missingCriticalFields: string[];
			detectedToothStates?: Record<string, "idle" | "watch" | "planned" | "done" | "missing" | "treatment"> | undefined;
		} | undefined;
	};
	baseRevision?: number | null | undefined;
	clientDraftId?: string | null | undefined;
	clientSavedAt?: string | null | undefined;
	hygieneIndices?: Record<string, unknown> | null | undefined;
};
export type VisitDraftAutosaveRequestInput = {
	patientId: string;
	visitId: string;
	selectedSpecialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
	draft: {
		complaint: string | null;
		anamnesis: string | null;
		objectiveStatus: string | null;
		diagnosis: string | null;
		treatmentPlan: string | null;
		warnings?: string[] | undefined;
		structuredAnamnesis?: {
			narrative?: string | null | undefined;
			allergyStatus?: string | null | undefined;
			currentMedications?: string | null | undefined;
			chronicDiseases?: string | null | undefined;
			anticoagulants?: string | null | undefined;
			infectiousDiseases?: string | null | undefined;
			pregnancyStatus?: string | null | undefined;
			pastDentalHistory?: string | null | undefined;
			generalHealthNotes?: string | null | undefined;
		} | null | undefined;
		diagnosisTooth?: string | number | null | undefined;
		toothNumber?: string | number | null | undefined;
		quality?: {
			nextAction: string;
			confidence: number;
			specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
			level: "ready" | "review" | "needs_more_dictation";
			detectedToothCodes: string[];
			signals: string[];
			missingCriticalFields: string[];
			detectedToothStates?: Record<string, "idle" | "watch" | "planned" | "done" | "missing" | "treatment"> | undefined;
		} | undefined;
	};
	transcript?: string | undefined;
	baseRevision?: number | null | undefined;
	clientDraftId?: string | null | undefined;
	clientSavedAt?: string | null | undefined;
	hygieneIndices?: Record<string, unknown> | null | undefined;
};

export const visitDraftAutosaveResponseSchema: z.ZodType<VisitDraftAutosaveResponse, z.ZodTypeDef, VisitDraftAutosaveResponseInput> = z.object({
	serverDraft: visitDraftAutosaveSchema.nullable(),
	error: z.string().optional(),
	reason: z.string().optional(),
	message: z.string().optional(),
}).strict();

export type VisitDraftAutosaveResponse = {
	serverDraft: {
		patientId: string;
		transcript: string;
		visitId: string;
		selectedSpecialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
		draft: {
			warnings: string[];
			complaint: string | null;
			anamnesis: string | null;
			objectiveStatus: string | null;
			diagnosis: string | null;
			treatmentPlan: string | null;
			structuredAnamnesis?: {
				narrative?: string | null | undefined;
				allergyStatus?: string | null | undefined;
				currentMedications?: string | null | undefined;
				chronicDiseases?: string | null | undefined;
				anticoagulants?: string | null | undefined;
				infectiousDiseases?: string | null | undefined;
				pregnancyStatus?: string | null | undefined;
				pastDentalHistory?: string | null | undefined;
				generalHealthNotes?: string | null | undefined;
			} | null | undefined;
			diagnosisTooth?: string | number | null | undefined;
			toothNumber?: string | number | null | undefined;
			quality?: {
				nextAction: string;
				confidence: number;
				specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
				level: "ready" | "review" | "needs_more_dictation";
				detectedToothCodes: string[];
				signals: string[];
				missingCriticalFields: string[];
				detectedToothStates?: Record<string, "idle" | "watch" | "planned" | "done" | "missing" | "treatment"> | undefined;
			} | undefined;
		};
		baseRevision: number | null;
		clientDraftId: string | null;
		clientSavedAt: string | null;
		serverSavedAt: string;
		transcriptHash: string;
		hygieneIndices?: Record<string, unknown> | null | undefined;
	} | null;
	message?: string | undefined;
	error?: string | undefined;
	reason?: string | undefined;
};
export type VisitDraftAutosaveResponseInput = {
	serverDraft: {
		patientId: string;
		transcript: string;
		visitId: string;
		selectedSpecialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
		draft: {
			complaint: string | null;
			anamnesis: string | null;
			objectiveStatus: string | null;
			diagnosis: string | null;
			treatmentPlan: string | null;
			warnings?: string[] | undefined;
			structuredAnamnesis?: {
				narrative?: string | null | undefined;
				allergyStatus?: string | null | undefined;
				currentMedications?: string | null | undefined;
				chronicDiseases?: string | null | undefined;
				anticoagulants?: string | null | undefined;
				infectiousDiseases?: string | null | undefined;
				pregnancyStatus?: string | null | undefined;
				pastDentalHistory?: string | null | undefined;
				generalHealthNotes?: string | null | undefined;
			} | null | undefined;
			diagnosisTooth?: string | number | null | undefined;
			toothNumber?: string | number | null | undefined;
			quality?: {
				nextAction: string;
				confidence: number;
				specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
				level: "ready" | "review" | "needs_more_dictation";
				detectedToothCodes: string[];
				signals: string[];
				missingCriticalFields: string[];
				detectedToothStates?: Record<string, "idle" | "watch" | "planned" | "done" | "missing" | "treatment"> | undefined;
			} | undefined;
		};
		baseRevision: number | null;
		clientDraftId: string | null;
		clientSavedAt: string | null;
		serverSavedAt: string;
		transcriptHash: string;
		hygieneIndices?: Record<string, unknown> | null | undefined;
	} | null;
	message?: string | undefined;
	error?: string | undefined;
	reason?: string | undefined;
};

export const speechTranscriptPolishRequestSchema: z.ZodType<SpeechTranscriptPolishRequest, z.ZodTypeDef, SpeechTranscriptPolishRequestInput> = z.object({
	transcript: z.string().trim().min(1).max(80_000),
	specialty: dentalSpecialtySchema.default("universal"),
	source: z.enum(["voice", "typed", "recording_chunk"]).default("voice"),
}).strict();

export type SpeechTranscriptPolishRequest = {
	transcript: string;
	specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
	source: "voice" | "typed" | "recording_chunk";
};
export type SpeechTranscriptPolishRequestInput = {
	transcript: string;
	specialty?: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal" | undefined;
	source?: "voice" | "typed" | "recording_chunk" | undefined;
};

export const speechTranscriptPolishModeSchema = z.enum([
	"deterministic",
	"deterministic_neural",
]);

export type SpeechTranscriptPolishMode = z.infer<
	typeof speechTranscriptPolishModeSchema
>;

export const speechTranscriptPolishResponseSchema: z.ZodType<SpeechTranscriptPolishResponse, z.ZodTypeDef, SpeechTranscriptPolishResponseInput> = z.object({
	rawTranscript: z.string(),
	normalizedTranscript: z.string(),
	changedPhrases: z.array(z.string()),
	warnings: z.array(z.string()),
	polishMode: speechTranscriptPolishModeSchema,
	modelName: z.string().nullable(),
	neuralWarnings: z.array(z.string()),
	draft: visitNoteDraftSchema,
}).strict();

export type SpeechTranscriptPolishResponse = {
	warnings: string[];
	draft: {
		warnings: string[];
		complaint: string | null;
		anamnesis: string | null;
		objectiveStatus: string | null;
		diagnosis: string | null;
		treatmentPlan: string | null;
		structuredAnamnesis?: {
			narrative?: string | null | undefined;
			allergyStatus?: string | null | undefined;
			currentMedications?: string | null | undefined;
			chronicDiseases?: string | null | undefined;
			anticoagulants?: string | null | undefined;
			infectiousDiseases?: string | null | undefined;
			pregnancyStatus?: string | null | undefined;
			pastDentalHistory?: string | null | undefined;
			generalHealthNotes?: string | null | undefined;
		} | null | undefined;
		diagnosisTooth?: string | number | null | undefined;
		toothNumber?: string | number | null | undefined;
		quality?: {
			nextAction: string;
			confidence: number;
			specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
			level: "ready" | "review" | "needs_more_dictation";
			detectedToothCodes: string[];
			signals: string[];
			missingCriticalFields: string[];
			detectedToothStates?: Record<string, "idle" | "watch" | "planned" | "done" | "missing" | "treatment"> | undefined;
		} | undefined;
	};
	rawTranscript: string;
	normalizedTranscript: string;
	changedPhrases: string[];
	polishMode: "deterministic" | "deterministic_neural";
	modelName: string | null;
	neuralWarnings: string[];
};
export type SpeechTranscriptPolishResponseInput = {
	warnings: string[];
	draft: {
		complaint: string | null;
		anamnesis: string | null;
		objectiveStatus: string | null;
		diagnosis: string | null;
		treatmentPlan: string | null;
		warnings?: string[] | undefined;
		structuredAnamnesis?: {
			narrative?: string | null | undefined;
			allergyStatus?: string | null | undefined;
			currentMedications?: string | null | undefined;
			chronicDiseases?: string | null | undefined;
			anticoagulants?: string | null | undefined;
			infectiousDiseases?: string | null | undefined;
			pregnancyStatus?: string | null | undefined;
			pastDentalHistory?: string | null | undefined;
			generalHealthNotes?: string | null | undefined;
		} | null | undefined;
		diagnosisTooth?: string | number | null | undefined;
		toothNumber?: string | number | null | undefined;
		quality?: {
			nextAction: string;
			confidence: number;
			specialty: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal";
			level: "ready" | "review" | "needs_more_dictation";
			detectedToothCodes: string[];
			signals: string[];
			missingCriticalFields: string[];
			detectedToothStates?: Record<string, "idle" | "watch" | "planned" | "done" | "missing" | "treatment"> | undefined;
		} | undefined;
	};
	rawTranscript: string;
	normalizedTranscript: string;
	changedPhrases: string[];
	polishMode: "deterministic" | "deterministic_neural";
	modelName: string | null;
	neuralWarnings: string[];
};

export const ruleParserSpecialtyLabels: Record<DentalSpecialty, string> = {
	therapist: "терапия",
	orthopedist: "ортопедия",
	surgeon: "хирургия",
	orthodontist: "ортодонтия",
	periodontist: "пародонтология",
	hygienist: "профилактика и гигиена",
	pediatric: "детская стоматология",
	implantologist: "имплантология",
	radiologist: "рентгенология",
	universal: "осмотр",
};

export type VisitDraftParserProfile = {
	complaintTokens: string[];
	objectiveTokens: string[];
	diagnosisTokens: string[];
	planTokens: string[];
	objectiveFallback: string;
	diagnosisFallback: string | null;
	planFallback: string;
	reviewHints: string[];
};

export const commonComplaintTokens = [
	"жалоб",
	"без жалоб",
	"беспоко",
	"отмечает",
	"боль",
	"ноет",
	"ноч",
	"самопроиз",
	"накусыв",
	"ирради",
	"холод",
	"горяч",
	"сладк",
	"кисл",
	"застрев",
	"чувств",
	"эстет",
	"скуч",
	"отек",
	"кровоточ",
	"прикус",
	"скол",
	"подвиж",
];

export const commonAnamnesisTokens = [
	"анамнез",
	"со слов",
	"ранее",
	"после лечения",
	"в течение",
	"аллерг",
	"сомат",
	"здоров",
	"препарат",
	"принимает",
	"не принимает",
	"курен",
	"диабет",
	"недел",
	"месяц",
	"беремен",
	"антикоаг",
	"давлен",
	"гиперт",
	"не отягощ",
];

export const commonObjectiveTokens = [
	"объектив",
	"status",
	"статус",
	"localis",
	"praesens",
	"осмотр",
	"слизист",
	"зонд",
	"перкус",
	"пальпац",
	"эод",
	"свищ",
	"инфильтр",
	"карман",
	"рецесс",
	"поддеснев",
	"наддеснев",
	"окклюз",
	"мод",
	"блэк",
	"класс по блэку",
	"мезиаль",
	"дисталь",
	"апроксим",
	"контакт",
	"вестибуляр",
	"оральн",
	"пришееч",
	"иропз",
	"кпу",
	"фиссур",
	"гермет",
	"дефект",
	"снимок",
	"рентген",
	"визиограф",
	"прицельн",
	"кт",
	"клкт",
	"оптг",
	"rvg",
	"cbct",
	"периапик",
];

export const commonDiagnosisTokens = [
	"диагноз",
	"ds",
	"dx",
	"d/s",
	"мкб",
	"k02",
	"k04",
	"k05",
	"k08",
	"кариес",
	"пульп",
	"периодонт",
	"адент",
	"гингив",
	"пародонт",
	"периост",
	"абсцесс",
	"альвеолит",
	"ретенц",
	"дистоп",
];

export const commonPlanTokens = [
	"план",
	"леч",
	"показан",
	"проведен",
	"выполн",
	"сделан",
	"назнач",
	"анест",
	"изоляц",
	"коффердам",
	"матриц",
	"клин",
	"финир",
	"полиров",
	"мод",
	"блэк",
	"шлиф",
	"коррекц",
	"контакт",
	"артикуляц",
	"карпул",
	"ультракаин",
	"септанест",
	"убистезин",
	"препар",
	"адгезив",
	"рестав",
	"ирригац",
	"пломбир",
	"стеклоиономер",
	"сиц",
	"mta",
	"гермет",
	"удал",
	"контроль",
	"рекоменд",
	"соглас",
	"наблюд",
];
