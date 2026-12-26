import { z } from "zod";
import type {
	MigrationLocalSourceDiscoveryCandidate,
	MigrationLocalSourceHandoff,
	MigrationLocalSourceWorkupStep,
	MigrationReadinessItem,
	SmartImportPublicLookupTarget,
	SmartImportRequest,
	SmartImportRequestInput,
} from "./smartImportAndIngestionSchemas.js";
import type { ClinicScheduleDefaults, NullableDocumentDateLikeString } from "../index.js";
import {
	migrationExtractableEntitySchema,
	migrationLocalSourceDiscoveryCandidateSchema,
	migrationLocalSourceHandoffSchema,
	migrationLocalSourceWorkupStepSchema,
	migrationReadinessItemSchema,
	smartImportLegacySourceAutomationLevelSchema,
	smartImportLegacySourceKindSchema,
	smartImportPublicLookupTargetSchema,
	smartImportRequestSchema,
} from "./smartImportAndIngestionSchemas.js";
import { updateClinicProfileSchema } from "./clinicScaleAndPreviewSchemas.js";

export const migrationReadinessSchema: z.ZodType<MigrationReadiness> = z.object({
	level: z.enum([
		"ready_for_preview",
		"needs_bridge",
		"needs_export",
		"manual_review",
		"blocked",
	]),
	score: z.number().min(0).max(1),
	blockers: z.array(migrationReadinessItemSchema),
	warnings: z.array(migrationReadinessItemSchema),
	ready: z.array(migrationReadinessItemSchema),
	nextAction: z.string(),
}).strict();

export type MigrationReadiness = {
	level: "ready_for_preview" | "needs_bridge" | "needs_export" | "manual_review" | "blocked";
	score: number;
	blockers: MigrationReadinessItem[];
	warnings: MigrationReadinessItem[];
	ready: MigrationReadinessItem[];
	nextAction: string;
};

export const migrationBridgeKitActionSchema: z.ZodType<MigrationBridgeKitAction> = z.object({
	id: z.string(),
	owner: z.enum(["administrator", "doctor", "assistant", "system"]),
	title: z.string(),
	detail: z.string(),
	safety: z.string(),
	doneWhen: z.string(),
}).strict();

export type MigrationBridgeKitAction = {
	id: string;
	owner: "administrator" | "doctor" | "assistant" | "system";
	title: string;
	detail: string;
	safety: string;
	doneWhen: string;
};

export const migrationBridgeKitSchema: z.ZodType<MigrationBridgeKit> = z.object({
	kind: z.enum([
		"none",
		"file_upload",
		"local_db_bridge",
		"dicom_export",
		"image_manifest",
		"network_share_bridge",
		"browser_manifest_bridge",
		"manual_manifest",
	]),
	title: z.string(),
	status: z.enum(["ready", "needs_admin", "needs_export", "manual", "blocked"]),
	requiredTools: z.array(z.string()),
	parserTargets: z.array(migrationExtractableEntitySchema),
	adminActions: z.array(migrationBridgeKitActionSchema),
	doctorActions: z.array(migrationBridgeKitActionSchema),
	outputManifest: z.object({
		format: z.string(),
		endpoint: z.string(),
		requiredColumns: z.array(z.string()),
		optionalColumns: z.array(z.string()),
		forbiddenFields: z.array(z.string()),
	}),
	privacyBoundary: z.string(),
	nextAction: z.string(),
}).strict();

export type MigrationBridgeKit = {
	status: "needs_export" | "blocked" | "ready" | "needs_admin" | "manual";
	nextAction: string;
	title: string;
	kind: "none" | "file_upload" | "local_db_bridge" | "dicom_export" | "image_manifest" | "network_share_bridge" | "browser_manifest_bridge" | "manual_manifest";
	requiredTools: string[];
	parserTargets: ("unknown" | "clinic_profile" | "patients" | "appointments" | "visits" | "payments" | "documents" | "service_catalog" | "imaging" | "dicom_series")[];
	adminActions: {
		id: string;
		owner: "administrator" | "doctor" | "assistant" | "system";
		title: string;
		detail: string;
		safety: string;
		doneWhen: string;
	}[];
	doctorActions: {
		id: string;
		owner: "administrator" | "doctor" | "assistant" | "system";
		title: string;
		detail: string;
		safety: string;
		doneWhen: string;
	}[];
	outputManifest: {
		format: string;
		endpoint: string;
		requiredColumns: string[];
		optionalColumns: string[];
		forbiddenFields: string[];
	};
	privacyBoundary: string;
};

export const migrationLocalSourceWorkupResponseSchema: z.ZodType<MigrationLocalSourceWorkupResponse> = z.object({
	version: z.literal("dental-crm-migration-source-workup-v1"),
	generatedAt: z.string(),
	safeDisplayName: z.string(),
	sourceKind: smartImportLegacySourceKindSchema,
	sourceFingerprint: z.string(),
	sourceLabel: z.string(),
	sourceExists: z.boolean(),
	sourceIsDirectory: z.boolean(),
	fileExtension: z.string().nullable(),
	automationLevel: smartImportLegacySourceAutomationLevelSchema,
	extractableEntities: z.array(migrationExtractableEntitySchema),
	requiredArtifacts: z.array(z.string()),
	recommendedRoute: z.string(),
	readiness: migrationReadinessSchema,
	bridgeKit: migrationBridgeKitSchema,
	handoffs: z.array(migrationLocalSourceHandoffSchema),
	steps: z.array(migrationLocalSourceWorkupStepSchema),
	warnings: z.array(z.string()),
	privacyWarnings: z.array(z.string()),
	smartImportLine: z.string(),
	nextAction: z.string(),
}).strict();

export type MigrationLocalSourceWorkupResponse = {
	warnings: string[];
	nextAction: string;
	version: "dental-crm-migration-source-workup-v1";
	generatedAt: string;
	safeDisplayName: string;
	sourceKind: "mis_database" | "firebird_database" | "access_database" | "sqlite_database" | "sql_dump" | "spreadsheet_export" | "csv_export"
		| "archive_export" | "pacs_dicom" | "dicom_folder" | "xray_image_archive" | "vendor_imaging_system" | "network_share"
		| "unknown_legacy_source";
	sourceFingerprint: string;
	sourceLabel: string;
	sourceExists: boolean;
	sourceIsDirectory: boolean;
	fileExtension: string | null;
	automationLevel: "ready_for_preview" | "manual_review" | "needs_file_upload" | "needs_local_bridge";
	extractableEntities: ("unknown" | "clinic_profile" | "patients" | "appointments" | "visits" | "payments" | "documents" | "service_catalog" | "imaging" | "dicom_series")[];
	requiredArtifacts: string[];
	recommendedRoute: string;
	readiness: {
		level: "ready_for_preview" | "needs_bridge" | "needs_export" | "manual_review" | "blocked";
		score: number;
		blockers: MigrationReadinessItem[];
		warnings: MigrationReadinessItem[];
		ready: MigrationReadinessItem[];
		nextAction: string;
	};
	bridgeKit: {
		status: "needs_export" | "blocked" | "ready" | "needs_admin" | "manual";
		nextAction: string;
		title: string;
		kind: "none" | "file_upload" | "local_db_bridge" | "dicom_export" | "image_manifest" | "network_share_bridge" | "browser_manifest_bridge" | "manual_manifest";
		requiredTools: string[];
		parserTargets: ("unknown" | "clinic_profile" | "patients" | "appointments" | "visits" | "payments" | "documents" | "service_catalog" | "imaging" | "dicom_series")[];
		adminActions: {
			id: string;
			owner: "administrator" | "doctor" | "assistant" | "system";
			title: string;
			detail: string;
			safety: string;
			doneWhen: string;
		}[];
		doctorActions: {
			id: string;
			owner: "administrator" | "doctor" | "assistant" | "system";
			title: string;
			detail: string;
			safety: string;
			doneWhen: string;
		}[];
		outputManifest: {
			format: string;
			endpoint: string;
			requiredColumns: string[];
			optionalColumns: string[];
			forbiddenFields: string[];
		};
		privacyBoundary: string;
	};
	handoffs: MigrationLocalSourceHandoff[];
	steps: MigrationLocalSourceWorkupStep[];
	privacyWarnings: string[];
	smartImportLine: string;
};

export const migrationLocalSourceProbeRequestSchema: z.ZodType<MigrationLocalSourceProbeRequest, z.ZodTypeDef, MigrationLocalSourceProbeRequestInput> = z.object({
	sourceRef: z.string().min(1),
	sourceKind: smartImportLegacySourceKindSchema.optional(),
	safeDisplayName: z.string().trim().max(160).optional(),
	maxDepth: z.number().int().min(0).max(4).default(2),
	maxFolders: z.number().int().positive().max(500).default(120),
	maxFiles: z.number().int().positive().max(3000).default(600),
	maxSampleArtifacts: z.number().int().positive().max(80).default(18),
	readHeaderBytes: z.number().int().positive().max(65536).default(4096),
}).strict();

export type MigrationLocalSourceProbeRequest = {
	sourceRef: string;
	maxDepth: number;
	maxFolders: number;
	maxFiles: number;
	maxSampleArtifacts: number;
	readHeaderBytes: number;
	safeDisplayName?: string | undefined;
	sourceKind?: "mis_database" | "firebird_database" | "access_database" | "sqlite_database" | "sql_dump" | "spreadsheet_export"
		| "csv_export" | "archive_export" | "pacs_dicom" | "dicom_folder" | "xray_image_archive" | "vendor_imaging_system" | "network_share"
		| "unknown_legacy_source" | undefined;
};
export type MigrationLocalSourceProbeRequestInput = {
	sourceRef: string;
	safeDisplayName?: string | undefined;
	sourceKind?: "mis_database" | "firebird_database" | "access_database" | "sqlite_database" | "sql_dump" | "spreadsheet_export"
		| "csv_export" | "archive_export" | "pacs_dicom" | "dicom_folder" | "xray_image_archive" | "vendor_imaging_system" | "network_share"
		| "unknown_legacy_source" | undefined;
	maxDepth?: number | undefined;
	maxFolders?: number | undefined;
	maxFiles?: number | undefined;
	maxSampleArtifacts?: number | undefined;
	readHeaderBytes?: number | undefined;
};

export const migrationProbeArtifactKindSchema = z.enum([
	"database",
	"dump",
	"table",
	"archive",
	"dicom",
	"image",
	"model",
	"folder",
	"unknown",
]);

export type MigrationProbeArtifactKind = z.infer<
	typeof migrationProbeArtifactKindSchema
>;

export const migrationProbeArtifactSchema: z.ZodType<MigrationProbeArtifact> = z.object({
	id: z.string(),
	safeName: z.string(),
	kind: migrationProbeArtifactKindSchema,
	extension: z.string().nullable(),
	byteSize: z.number().int().nonnegative().nullable(),
	modifiedAt: z.string().nullable(),
	depth: z.number().int().nonnegative(),
	signals: z.array(z.string()),
}).strict();

export type MigrationProbeArtifact = {
	id: string;
	kind: "unknown" | "database" | "dump" | "table" | "archive" | "dicom" | "image" | "model" | "folder";
	safeName: string;
	extension: string | null;
	byteSize: number | null;
	modifiedAt: string | null;
	depth: number;
	signals: string[];
};

export const migrationProbeAdapterSchema: z.ZodType<MigrationProbeAdapter> = z.object({
	id: z.string(),
	title: z.string(),
	status: z.enum([
		"built_in",
		"needs_local_bridge",
		"needs_export",
		"manual",
		"blocked",
	]),
	confidence: z.number().min(0).max(1),
	input: z.string(),
	output: z.string(),
	privacy: z.string(),
	nextAction: z.string(),
}).strict();

export type MigrationProbeAdapter = {
	status: "needs_export" | "blocked" | "manual" | "needs_local_bridge" | "built_in";
	nextAction: string;
	id: string;
	title: string;
	confidence: number;
	input: string;
	output: string;
	privacy: string;
};

export const migrationLocalSourceProbeResponseSchema: z.ZodType<MigrationLocalSourceProbeResponse> = z.object({
	version: z.literal("dental-crm-migration-source-probe-v1"),
	generatedAt: z.string(),
	safeDisplayName: z.string(),
	sourceKind: smartImportLegacySourceKindSchema,
	sourceFingerprint: z.string(),
	sourceLabel: z.string(),
	sourceExists: z.boolean(),
	sourceIsDirectory: z.boolean(),
	sourceByteSize: z.number().int().nonnegative().nullable(),
	latestModifiedAt: z.string().nullable(),
	scannedFolders: z.number().int().nonnegative(),
	scannedFiles: z.number().int().nonnegative(),
	counts: z.object({
		databases: z.number().int().nonnegative(),
		dumps: z.number().int().nonnegative(),
		tables: z.number().int().nonnegative(),
		archives: z.number().int().nonnegative(),
		dicom: z.number().int().nonnegative(),
		images: z.number().int().nonnegative(),
		models: z.number().int().nonnegative(),
		unknown: z.number().int().nonnegative(),
	}),
	formatSignals: z.array(z.string()),
	detectedVendors: z.array(z.string()),
	artifactSamples: z.array(migrationProbeArtifactSchema),
	adapters: z.array(migrationProbeAdapterSchema),
	handoffs: z.array(migrationLocalSourceHandoffSchema),
	warnings: z.array(z.string()),
	privacyWarnings: z.array(z.string()),
	recommendedRoute: z.string(),
	readiness: migrationReadinessSchema,
	bridgeKit: migrationBridgeKitSchema,
	nextAction: z.string(),
}).strict();

export type MigrationLocalSourceProbeResponse = {
	warnings: string[];
	nextAction: string;
	version: "dental-crm-migration-source-probe-v1";
	generatedAt: string;
	safeDisplayName: string;
	sourceKind: "mis_database" | "firebird_database" | "access_database" | "sqlite_database" | "sql_dump" | "spreadsheet_export" | "csv_export"
		| "archive_export" | "pacs_dicom" | "dicom_folder" | "xray_image_archive" | "vendor_imaging_system" | "network_share"
		| "unknown_legacy_source";
	sourceFingerprint: string;
	sourceLabel: string;
	sourceExists: boolean;
	sourceIsDirectory: boolean;
	recommendedRoute: string;
	readiness: {
		level: "ready_for_preview" | "needs_bridge" | "needs_export" | "manual_review" | "blocked";
		score: number;
		blockers: MigrationReadinessItem[];
		warnings: MigrationReadinessItem[];
		ready: MigrationReadinessItem[];
		nextAction: string;
	};
	bridgeKit: {
		status: "needs_export" | "blocked" | "ready" | "needs_admin" | "manual";
		nextAction: string;
		title: string;
		kind: "none" | "file_upload" | "local_db_bridge" | "dicom_export" | "image_manifest" | "network_share_bridge" | "browser_manifest_bridge" | "manual_manifest";
		requiredTools: string[];
		parserTargets: ("unknown" | "clinic_profile" | "patients" | "appointments" | "visits" | "payments" | "documents" | "service_catalog" | "imaging" | "dicom_series")[];
		adminActions: {
			id: string;
			owner: "administrator" | "doctor" | "assistant" | "system";
			title: string;
			detail: string;
			safety: string;
			doneWhen: string;
		}[];
		doctorActions: {
			id: string;
			owner: "administrator" | "doctor" | "assistant" | "system";
			title: string;
			detail: string;
			safety: string;
			doneWhen: string;
		}[];
		outputManifest: {
			format: string;
			endpoint: string;
			requiredColumns: string[];
			optionalColumns: string[];
			forbiddenFields: string[];
		};
		privacyBoundary: string;
	};
	handoffs: MigrationLocalSourceHandoff[];
	privacyWarnings: string[];
	sourceByteSize: number | null;
	latestModifiedAt: string | null;
	scannedFolders: number;
	scannedFiles: number;
	counts: {
		unknown: number;
		dicom: number;
		databases: number;
		dumps: number;
		tables: number;
		archives: number;
		images: number;
		models: number;
	};
	formatSignals: string[];
	detectedVendors: string[];
	artifactSamples: {
		id: string;
		kind: "unknown" | "database" | "dump" | "table" | "archive" | "dicom" | "image" | "model" | "folder";
		safeName: string;
		extension: string | null;
		byteSize: number | null;
		modifiedAt: string | null;
		depth: number;
		signals: string[];
	}[];
	adapters: {
		status: "needs_export" | "blocked" | "manual" | "needs_local_bridge" | "built_in";
		nextAction: string;
		id: string;
		title: string;
		confidence: number;
		input: string;
		output: string;
		privacy: string;
	}[];
};

export const clinicPublicLookupRequestSchema: z.ZodType<ClinicPublicLookupRequest> = z
	.object({
		inn: z.string().trim().max(32).optional(),
		kpp: z.string().trim().max(32).optional(),
		ogrn: z.string().trim().max(32).optional(),
		clinicName: z.string().trim().max(240).optional(),
		legalName: z.string().trim().max(240).optional(),
		address: z.string().trim().max(500).optional(),
		medicalLicenseNumber: z.string().trim().max(120).optional(),
	})
	.strict()
	.refine(
		(value) =>
			[
				value.inn,
				value.kpp,
				value.ogrn,
				value.clinicName,
				value.legalName,
				value.address,
				value.medicalLicenseNumber,
			].some((item) => item && item.trim()),
		"Укажите ИНН, КПП, ОГРН, название, адрес или номер медицинской лицензии клиники.",
	);

export type ClinicPublicLookupRequest = {
	inn?: string | undefined;
	kpp?: string | undefined;
	ogrn?: string | undefined;
	clinicName?: string | undefined;
	legalName?: string | undefined;
	address?: string | undefined;
	medicalLicenseNumber?: string | undefined;
};

export const clinicPublicLookupSuggestionSchema: z.ZodType<ClinicPublicLookupSuggestion> = z.object({
	source: z.enum(["dadata", "manual_public_targets"]),
	confidence: z.number().min(0).max(1),
	fields: updateClinicProfileSchema.partial(),
	warnings: z.array(z.string()),
}).strict();

export type ClinicPublicLookupSuggestion = {
	warnings: string[];
	confidence: number;
	source: "dadata" | "manual_public_targets";
	fields: {
		inn?: string | null | undefined;
		kpp?: string | null | undefined;
		ogrn?: string | null | undefined;
		clinicName?: string | undefined;
		legalName?: string | null | undefined;
		address?: string | null | undefined;
		medicalLicenseNumber?: string | null | undefined;
		branchId?: string | null | undefined;
		clinicId?: string | null | undefined;
		phone?: string | null | undefined;
		email?: string | null | undefined;
		website?: string | null | undefined;
		medicalLicenseIssuedAt?: NullableDocumentDateLikeString;
		medicalLicenseIssuer?: string | null | undefined;
		bankDetails?: string | null | undefined;
		signatoryName?: string | null | undefined;
		signatoryTitle?: string | null | undefined;
		timezone?: string | undefined;
		defaultVisitMinutes?: number | undefined;
		scheduleDefaults?: ClinicScheduleDefaults | undefined;
		egiszEnabled?: boolean | undefined;
		egiszAutonomousMode?: boolean | undefined;
		logoUrl?: string | null | undefined;
		stampUrl?: string | null | undefined;
		currencyCode?: "RUB" | "KZT" | "BYN" | "UZS" | "AMD" | "KGS" | undefined;
		minorUnitDigits?: 0 | 2 | 3 | undefined;
		displayFractionDigits?: 0 | 2 | 3 | undefined;
		regulatoryProfile?: "custom" | "rf_323fz" | "kz_mz" | "by_mz" | "uz_mz" | "am_mz" | undefined;
	};
};

export const clinicPublicLookupResponseSchema: z.ZodType<ClinicPublicLookupResponse> = z.object({
	version: z.literal("dental-crm-clinic-public-lookup-v1"),
	generatedAt: z.string(),
	providerStatus: z.enum([
		"not_configured",
		"ready",
		"error",
		"skipped_no_safe_query",
	]),
	provider: z.string(),
	safeQuery: z.string(),
	suggestions: z.array(clinicPublicLookupSuggestionSchema),
	publicLookupTargets: z.array(smartImportPublicLookupTargetSchema),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type ClinicPublicLookupResponse = {
	warnings: string[];
	nextAction: string;
	version: "dental-crm-clinic-public-lookup-v1";
	generatedAt: string;
	providerStatus: "ready" | "not_configured" | "error" | "skipped_no_safe_query";
	provider: string;
	safeQuery: string;
	suggestions: {
		warnings: string[];
		confidence: number;
		source: "dadata" | "manual_public_targets";
		fields: {
			inn?: string | null | undefined;
			kpp?: string | null | undefined;
			ogrn?: string | null | undefined;
			clinicName?: string | undefined;
			legalName?: string | null | undefined;
			address?: string | null | undefined;
			medicalLicenseNumber?: string | null | undefined;
			branchId?: string | null | undefined;
			clinicId?: string | null | undefined;
			phone?: string | null | undefined;
			email?: string | null | undefined;
			website?: string | null | undefined;
			medicalLicenseIssuedAt?: NullableDocumentDateLikeString;
			medicalLicenseIssuer?: string | null | undefined;
			bankDetails?: string | null | undefined;
			signatoryName?: string | null | undefined;
			signatoryTitle?: string | null | undefined;
			timezone?: string | undefined;
			defaultVisitMinutes?: number | undefined;
			scheduleDefaults?: ClinicScheduleDefaults | undefined;
			egiszEnabled?: boolean | undefined;
			egiszAutonomousMode?: boolean | undefined;
			logoUrl?: string | null | undefined;
			stampUrl?: string | null | undefined;
			currencyCode?: "RUB" | "KZT" | "BYN" | "UZS" | "AMD" | "KGS" | undefined;
			minorUnitDigits?: 0 | 2 | 3 | undefined;
			displayFractionDigits?: 0 | 2 | 3 | undefined;
			regulatoryProfile?: "custom" | "rf_323fz" | "kz_mz" | "by_mz" | "uz_mz" | "am_mz" | undefined;
		};
	}[];
	publicLookupTargets: SmartImportPublicLookupTarget[];
};

export const migrationAutopilotRequestSchema: z.ZodType<MigrationAutopilotRequest, z.ZodTypeDef, MigrationAutopilotRequestInput> = z.object({
	rootPaths: z.array(z.string().min(1)).max(16).optional(),
	maxDepth: z.number().int().min(0).max(8).default(5),
	maxFolders: z.number().int().positive().max(5000).default(1600),
	maxFilesPerFolder: z.number().int().positive().max(500).default(160),
	maxCandidates: z.number().int().positive().max(80).default(18),
	maxProbeCandidates: z.number().int().positive().max(8).default(4),
	includeWorkstationSignals: z.boolean().default(true),
	maxWorkstationSignals: z.number().int().nonnegative().max(80).default(24),
	knownSources: z
		.array(migrationLocalSourceDiscoveryCandidateSchema)
		.max(80)
		.optional(),
	knownScannedFolders: z.number().int().nonnegative().max(5000).optional(),
	smartImport: smartImportRequestSchema.optional(),
	clinic: clinicPublicLookupRequestSchema.optional(),
}).strict();

export type MigrationAutopilotRequest = {
	maxDepth: number;
	maxFolders: number;
	maxFilesPerFolder: number;
	maxCandidates: number;
	maxProbeCandidates: number;
	includeWorkstationSignals: boolean;
	maxWorkstationSignals: number;
	rootPaths?: string[] | undefined;
	knownSources?: MigrationLocalSourceDiscoveryCandidate[] | undefined;
	knownScannedFolders?: number | undefined;
	smartImport?: SmartImportRequest | undefined;
	clinic?: {
		inn?: string | undefined;
		kpp?: string | undefined;
		ogrn?: string | undefined;
		clinicName?: string | undefined;
		legalName?: string | undefined;
		address?: string | undefined;
		medicalLicenseNumber?: string | undefined;
	} | undefined;
};
export type MigrationAutopilotRequestInput = {
	maxDepth?: number | undefined;
	maxFolders?: number | undefined;
	rootPaths?: string[] | undefined;
	maxFilesPerFolder?: number | undefined;
	maxCandidates?: number | undefined;
	maxProbeCandidates?: number | undefined;
	includeWorkstationSignals?: boolean | undefined;
	maxWorkstationSignals?: number | undefined;
	knownSources?: MigrationLocalSourceDiscoveryCandidate[] | undefined;
	knownScannedFolders?: number | undefined;
	smartImport?: SmartImportRequestInput | undefined;
	clinic?: {
		inn?: string | undefined;
		kpp?: string | undefined;
		ogrn?: string | undefined;
		clinicName?: string | undefined;
		legalName?: string | undefined;
		address?: string | undefined;
		medicalLicenseNumber?: string | undefined;
	} | undefined;
};

export const migrationAutopilotSourceSchema: z.ZodType<MigrationAutopilotSource> = z.object({
	candidate: migrationLocalSourceDiscoveryCandidateSchema,
	probe: migrationLocalSourceProbeResponseSchema.nullable(),
	score: z.number().min(0).max(1),
	priority: z.enum(["critical", "high", "normal", "low"]),
	owner: z.enum(["administrator", "doctor", "assistant", "system"]),
	readiness: migrationReadinessSchema,
	bridgeKit: migrationBridgeKitSchema,
	recommendedAction: z.string(),
	riskFlags: z.array(z.string()),
}).strict();

export type MigrationAutopilotSource = {
	score: number;
	owner: "administrator" | "doctor" | "assistant" | "system";
	readiness: {
		level: "ready_for_preview" | "needs_bridge" | "needs_export" | "manual_review" | "blocked";
		score: number;
		blockers: MigrationReadinessItem[];
		warnings: MigrationReadinessItem[];
		ready: MigrationReadinessItem[];
		nextAction: string;
	};
	bridgeKit: {
		status: "needs_export" | "blocked" | "ready" | "needs_admin" | "manual";
		nextAction: string;
		title: string;
		kind: "none" | "file_upload" | "local_db_bridge" | "dicom_export" | "image_manifest" | "network_share_bridge" | "browser_manifest_bridge" | "manual_manifest";
		requiredTools: string[];
		parserTargets: ("unknown" | "clinic_profile" | "patients" | "appointments" | "visits" | "payments" | "documents" | "service_catalog" | "imaging" | "dicom_series")[];
		adminActions: {
			id: string;
			owner: "administrator" | "doctor" | "assistant" | "system";
			title: string;
			detail: string;
			safety: string;
			doneWhen: string;
		}[];
		doctorActions: {
			id: string;
			owner: "administrator" | "doctor" | "assistant" | "system";
			title: string;
			detail: string;
			safety: string;
			doneWhen: string;
		}[];
		outputManifest: {
			format: string;
			endpoint: string;
			requiredColumns: string[];
			optionalColumns: string[];
			forbiddenFields: string[];
		};
		privacyBoundary: string;
	};
	candidate: MigrationLocalSourceDiscoveryCandidate;
	probe: {
		warnings: string[];
		nextAction: string;
		version: "dental-crm-migration-source-probe-v1";
		generatedAt: string;
		safeDisplayName: string;
		sourceKind: "mis_database" | "firebird_database" | "access_database" | "sqlite_database" | "sql_dump" | "spreadsheet_export"
			| "csv_export" | "archive_export" | "pacs_dicom" | "dicom_folder" | "xray_image_archive" | "vendor_imaging_system" | "network_share"
			| "unknown_legacy_source";
		sourceFingerprint: string;
		sourceLabel: string;
		sourceExists: boolean;
		sourceIsDirectory: boolean;
		recommendedRoute: string;
		readiness: {
			level: "ready_for_preview" | "needs_bridge" | "needs_export" | "manual_review" | "blocked";
			score: number;
			blockers: MigrationReadinessItem[];
			warnings: MigrationReadinessItem[];
			ready: MigrationReadinessItem[];
			nextAction: string;
		};
		bridgeKit: {
			status: "needs_export" | "blocked" | "ready" | "needs_admin" | "manual";
			nextAction: string;
			title: string;
			kind: "none" | "file_upload" | "local_db_bridge" | "dicom_export" | "image_manifest" | "network_share_bridge" | "browser_manifest_bridge" | "manual_manifest";
			requiredTools: string[];
			parserTargets: ("unknown" | "clinic_profile" | "patients" | "appointments" | "visits" | "payments" | "documents" | "service_catalog" | "imaging" | "dicom_series")[];
			adminActions: {
				id: string;
				owner: "administrator" | "doctor" | "assistant" | "system";
				title: string;
				detail: string;
				safety: string;
				doneWhen: string;
			}[];
			doctorActions: {
				id: string;
				owner: "administrator" | "doctor" | "assistant" | "system";
				title: string;
				detail: string;
				safety: string;
				doneWhen: string;
			}[];
			outputManifest: {
				format: string;
				endpoint: string;
				requiredColumns: string[];
				optionalColumns: string[];
				forbiddenFields: string[];
			};
			privacyBoundary: string;
		};
		handoffs: MigrationLocalSourceHandoff[];
		privacyWarnings: string[];
		sourceByteSize: number | null;
		latestModifiedAt: string | null;
		scannedFolders: number;
		scannedFiles: number;
		counts: {
			unknown: number;
			dicom: number;
			databases: number;
			dumps: number;
			tables: number;
			archives: number;
			images: number;
			models: number;
		};
		formatSignals: string[];
		detectedVendors: string[];
		artifactSamples: {
			id: string;
			kind: "unknown" | "database" | "dump" | "table" | "archive" | "dicom" | "image" | "model" | "folder";
			safeName: string;
			extension: string | null;
			byteSize: number | null;
			modifiedAt: string | null;
			depth: number;
			signals: string[];
		}[];
		adapters: {
			status: "needs_export" | "blocked" | "manual" | "needs_local_bridge" | "built_in";
			nextAction: string;
			id: string;
			title: string;
			confidence: number;
			input: string;
			output: string;
			privacy: string;
		}[];
	} | null;
	priority: "critical" | "high" | "normal" | "low";
	recommendedAction: string;
	riskFlags: string[];
};

export const migrationAutopilotStepSchema: z.ZodType<MigrationAutopilotStep> = z.object({
	order: z.number().int().positive(),
	owner: z.enum(["administrator", "doctor", "assistant", "system"]),
	title: z.string(),
	detail: z.string(),
	blocking: z.boolean(),
}).strict();

export type MigrationAutopilotStep = {
	owner: "administrator" | "doctor" | "assistant" | "system";
	title: string;
	detail: string;
	order: number;
	blocking: boolean;
};

export const migrationAutopilotPacketStatusSchema = z.enum([
	"ready_for_preview",
	"needs_admin",
	"needs_bridge",
	"needs_export",
	"manual_review",
	"blocked",
	"empty",
]);

export type MigrationAutopilotPacketStatus = z.infer<
	typeof migrationAutopilotPacketStatusSchema
>;

export const migrationAutopilotPacketLaneSchema: z.ZodType<MigrationAutopilotPacketLane> = z.object({
	id: z.string(),
	title: z.string(),
	owner: z.enum(["administrator", "doctor", "assistant", "system"]),
	status: migrationAutopilotPacketStatusSchema,
	score: z.number().min(0).max(1),
	detail: z.string(),
	nextAction: z.string(),
}).strict();

export type MigrationAutopilotPacketLane = {
	status: "ready_for_preview" | "needs_bridge" | "needs_export" | "manual_review" | "blocked" | "needs_admin" | "empty";
	score: number;
	nextAction: string;
	id: string;
	owner: "administrator" | "doctor" | "assistant" | "system";
	title: string;
	detail: string;
};

export const migrationAutopilotHandoffPhaseSchema = z.enum([
	"clinic_requisites",
	"source_access",
	"export_or_bridge",
	"staging_preview",
	"doctor_control",
]);

export type MigrationAutopilotHandoffPhase = z.infer<
	typeof migrationAutopilotHandoffPhaseSchema
>;

export const migrationAutopilotHandoffChecklistItemSchema: z.ZodType<MigrationAutopilotHandoffChecklistItem> = z.object({
	id: z.string(),
	phase: migrationAutopilotHandoffPhaseSchema,
	owner: z.enum(["administrator", "doctor", "assistant", "system"]),
	status: migrationAutopilotPacketStatusSchema,
	title: z.string(),
	detail: z.string(),
	requiredArtifact: z.string(),
	sourceFingerprint: z.string().nullable(),
	sourceKind: smartImportLegacySourceKindSchema.nullable(),
	privacy: z.string(),
	doneWhen: z.string(),
	blocking: z.boolean(),
}).strict();

export type MigrationAutopilotHandoffChecklistItem = {
	status: "ready_for_preview" | "needs_bridge" | "needs_export" | "manual_review" | "blocked" | "needs_admin" | "empty";
	id: string;
	owner: "administrator" | "doctor" | "assistant" | "system";
	title: string;
	detail: string;
	doneWhen: string;
	sourceKind: "mis_database" | "firebird_database" | "access_database" | "sqlite_database" | "sql_dump" | "spreadsheet_export" | "csv_export"
		| "archive_export" | "pacs_dicom" | "dicom_folder" | "xray_image_archive" | "vendor_imaging_system" | "network_share"
		| "unknown_legacy_source" | null;
	sourceFingerprint: string | null;
	privacy: string;
	blocking: boolean;
	phase: "clinic_requisites" | "source_access" | "export_or_bridge" | "staging_preview" | "doctor_control";
	requiredArtifact: string;
};

export const migrationAutopilotOperatorScriptActionSchema = z.enum([
	"discover_sources",
	"pick_source",
	"open_plan",
	"open_probe",
	"add_to_parser",
	"prepare_export",
	"run_clinic_lookup",
	"build_preview",
	"doctor_review",
	"manual",
]);

export type MigrationAutopilotOperatorScriptAction = z.infer<
	typeof migrationAutopilotOperatorScriptActionSchema
>;

export const migrationAutopilotOperatorScriptStepSchema: z.ZodType<MigrationAutopilotOperatorScriptStep> = z.object({
	id: z.string(),
	owner: z.enum(["administrator", "doctor", "assistant", "system"]),
	title: z.string(),
	buttonLabel: z.string(),
	detail: z.string(),
	action: migrationAutopilotOperatorScriptActionSchema,
	sourceFingerprint: z.string().nullable(),
	sourceKind: smartImportLegacySourceKindSchema.nullable(),
	estimatedMinutes: z.number().int().nonnegative(),
	blocking: z.boolean(),
}).strict();

export type MigrationAutopilotOperatorScriptStep = {
	id: string;
	owner: "administrator" | "doctor" | "assistant" | "system";
	title: string;
	detail: string;
	sourceKind: "mis_database" | "firebird_database" | "access_database" | "sqlite_database" | "sql_dump" | "spreadsheet_export" | "csv_export"
		| "archive_export" | "pacs_dicom" | "dicom_folder" | "xray_image_archive" | "vendor_imaging_system" | "network_share"
		| "unknown_legacy_source" | null;
	sourceFingerprint: string | null;
	blocking: boolean;
	buttonLabel: string;
	action: "manual" | "discover_sources" | "pick_source" | "open_plan" | "open_probe" | "add_to_parser" | "prepare_export" | "run_clinic_lookup" | "build_preview" | "doctor_review";
	estimatedMinutes: number;
};

export const migrationAutopilotOperatorScriptSchema: z.ZodType<MigrationAutopilotOperatorScript> = z.object({
	title: z.string(),
	headline: z.string(),
	totalEstimatedMinutes: z.number().int().nonnegative(),
	steps: z.array(migrationAutopilotOperatorScriptStepSchema),
}).strict();

export type MigrationAutopilotOperatorScript = {
	title: string;
	steps: {
		id: string;
		owner: "administrator" | "doctor" | "assistant" | "system";
		title: string;
		detail: string;
		sourceKind: "mis_database" | "firebird_database" | "access_database" | "sqlite_database" | "sql_dump" | "spreadsheet_export"
			| "csv_export" | "archive_export" | "pacs_dicom" | "dicom_folder" | "xray_image_archive" | "vendor_imaging_system" | "network_share"
			| "unknown_legacy_source" | null;
		sourceFingerprint: string | null;
		blocking: boolean;
		buttonLabel: string;
		action: "manual" | "discover_sources" | "pick_source" | "open_plan" | "open_probe" | "add_to_parser" | "prepare_export" | "run_clinic_lookup" | "build_preview" | "doctor_review";
		estimatedMinutes: number;
	}[];
	headline: string;
	totalEstimatedMinutes: number;
};

export const migrationAutopilotDryRunSummarySchema: z.ZodType<MigrationAutopilotDryRunSummary> = z.object({
	previewableSources: z.number().int().nonnegative(),
	adminBlockedSources: z.number().int().nonnegative(),
	doctorReviewRequiredSources: z.number().int().nonnegative(),
	estimatedOperatorMinutes: z.number().int().nonnegative(),
	estimatedClinicDowntimeMinutes: z.number().int().nonnegative(),
	fastestRoute: z.string(),
	nextBestAction: z.string(),
}).strict();

export type MigrationAutopilotDryRunSummary = {
	previewableSources: number;
	adminBlockedSources: number;
	doctorReviewRequiredSources: number;
	estimatedOperatorMinutes: number;
	estimatedClinicDowntimeMinutes: number;
	fastestRoute: string;
	nextBestAction: string;
};

export const migrationAutopilotOperatorPacketSchema: z.ZodType<MigrationAutopilotOperatorPacket> = z.object({
	overallStatus: migrationAutopilotPacketStatusSchema,
	score: z.number().min(0).max(1),
	dataClasses: z.object({
		clinicRequisites: z.boolean(),
		oldDatabases: z.boolean(),
		imaging: z.boolean(),
		documents: z.boolean(),
		serviceCatalog: z.boolean(),
		payments: z.boolean(),
		workstationHints: z.boolean(),
		browserManifests: z.boolean(),
		smartPreviewSources: z.boolean(),
	}),
	totals: z.object({
		sources: z.number().int().nonnegative(),
		probed: z.number().int().nonnegative(),
		readyForPreview: z.number().int().nonnegative(),
		needsBridge: z.number().int().nonnegative(),
		needsExport: z.number().int().nonnegative(),
		manualReview: z.number().int().nonnegative(),
		blocked: z.number().int().nonnegative(),
		databaseSources: z.number().int().nonnegative(),
		mediaSources: z.number().int().nonnegative(),
		tableSources: z.number().int().nonnegative(),
		workstationHints: z.number().int().nonnegative(),
		browserManifests: z.number().int().nonnegative(),
		smartPreviewSources: z.number().int().nonnegative(),
		publicLookupTargets: z.number().int().nonnegative(),
		clinicSuggestions: z.number().int().nonnegative(),
	}),
	dryRun: migrationAutopilotDryRunSummarySchema,
	lanes: z.array(migrationAutopilotPacketLaneSchema),
	handoffChecklist: z.array(migrationAutopilotHandoffChecklistItemSchema),
	firstActions: z.array(z.string()),
	operatorScript: migrationAutopilotOperatorScriptSchema,
	onlineLookupPolicy: z.object({
		allowed: z.array(z.string()),
		forbidden: z.array(z.string()),
		safeQuery: z.string().nullable(),
		providerStatus: z
			.enum(["not_configured", "ready", "error", "skipped_no_safe_query"])
			.nullable(),
	}),
}).strict();

export type MigrationAutopilotOperatorPacket = {
	score: number;
	overallStatus: "ready_for_preview" | "needs_bridge" | "needs_export" | "manual_review" | "blocked" | "needs_admin" | "empty";
	dataClasses: {
		payments: boolean;
		documents: boolean;
		imaging: boolean;
		clinicRequisites: boolean;
		oldDatabases: boolean;
		serviceCatalog: boolean;
		workstationHints: boolean;
		browserManifests: boolean;
		smartPreviewSources: boolean;
	};
	totals: {
		blocked: number;
		publicLookupTargets: number;
		workstationHints: number;
		browserManifests: number;
		smartPreviewSources: number;
		sources: number;
		probed: number;
		readyForPreview: number;
		needsBridge: number;
		needsExport: number;
		manualReview: number;
		databaseSources: number;
		mediaSources: number;
		tableSources: number;
		clinicSuggestions: number;
	};
	dryRun: {
		previewableSources: number;
		adminBlockedSources: number;
		doctorReviewRequiredSources: number;
		estimatedOperatorMinutes: number;
		estimatedClinicDowntimeMinutes: number;
		fastestRoute: string;
		nextBestAction: string;
	};
	lanes: {
		status: "ready_for_preview" | "needs_bridge" | "needs_export" | "manual_review" | "blocked" | "needs_admin" | "empty";
		score: number;
		nextAction: string;
		id: string;
		owner: "administrator" | "doctor" | "assistant" | "system";
		title: string;
		detail: string;
	}[];
	handoffChecklist: {
		status: "ready_for_preview" | "needs_bridge" | "needs_export" | "manual_review" | "blocked" | "needs_admin" | "empty";
		id: string;
		owner: "administrator" | "doctor" | "assistant" | "system";
		title: string;
		detail: string;
		doneWhen: string;
		sourceKind: "mis_database" | "firebird_database" | "access_database" | "sqlite_database" | "sql_dump" | "spreadsheet_export"
			| "csv_export" | "archive_export" | "pacs_dicom" | "dicom_folder" | "xray_image_archive" | "vendor_imaging_system" | "network_share"
			| "unknown_legacy_source" | null;
		sourceFingerprint: string | null;
		privacy: string;
		blocking: boolean;
		phase: "clinic_requisites" | "source_access" | "export_or_bridge" | "staging_preview" | "doctor_control";
		requiredArtifact: string;
	}[];
	firstActions: string[];
	operatorScript: {
		title: string;
		steps: {
			id: string;
			owner: "administrator" | "doctor" | "assistant" | "system";
			title: string;
			detail: string;
			sourceKind: "mis_database" | "firebird_database" | "access_database" | "sqlite_database" | "sql_dump" | "spreadsheet_export"
				| "csv_export" | "archive_export" | "pacs_dicom" | "dicom_folder" | "xray_image_archive" | "vendor_imaging_system" | "network_share"
				| "unknown_legacy_source" | null;
			sourceFingerprint: string | null;
			blocking: boolean;
			buttonLabel: string;
			action: "manual" | "discover_sources" | "pick_source" | "open_plan" | "open_probe" | "add_to_parser" | "prepare_export" | "run_clinic_lookup" | "build_preview" | "doctor_review";
			estimatedMinutes: number;
		}[];
		headline: string;
		totalEstimatedMinutes: number;
	};
	onlineLookupPolicy: {
		providerStatus: "ready" | "not_configured" | "error" | "skipped_no_safe_query" | null;
		safeQuery: string | null;
		allowed: string[];
		forbidden: string[];
	};
};

export const migrationAutopilotResponseSchema: z.ZodType<MigrationAutopilotResponse> = z.object({
	version: z.literal("dental-crm-migration-autopilot-v1"),
	generatedAt: z.string(),
	discovery: z.object({
		roots: z.array(z.string()),
		scannedFolders: z.number().int().nonnegative(),
		candidateCount: z.number().int().nonnegative(),
		probedCount: z.number().int().nonnegative(),
	}),
	sources: z.array(migrationAutopilotSourceSchema),
	clinicLookup: clinicPublicLookupResponseSchema.nullable(),
	operatorPacket: migrationAutopilotOperatorPacketSchema,
	steps: z.array(migrationAutopilotStepSchema),
	warnings: z.array(z.string()),
	privacyWarnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type MigrationAutopilotResponse = {
	warnings: string[];
	nextAction: string;
	version: "dental-crm-migration-autopilot-v1";
	generatedAt: string;
	steps: {
		owner: "administrator" | "doctor" | "assistant" | "system";
		title: string;
		detail: string;
		order: number;
		blocking: boolean;
	}[];
	privacyWarnings: string[];
	sources: {
		score: number;
		owner: "administrator" | "doctor" | "assistant" | "system";
		readiness: {
			level: "ready_for_preview" | "needs_bridge" | "needs_export" | "manual_review" | "blocked";
			score: number;
			blockers: MigrationReadinessItem[];
			warnings: MigrationReadinessItem[];
			ready: MigrationReadinessItem[];
			nextAction: string;
		};
		bridgeKit: {
			status: "needs_export" | "blocked" | "ready" | "needs_admin" | "manual";
			nextAction: string;
			title: string;
			kind: "none" | "file_upload" | "local_db_bridge" | "dicom_export" | "image_manifest" | "network_share_bridge" | "browser_manifest_bridge" | "manual_manifest";
			requiredTools: string[];
			parserTargets: ("unknown" | "clinic_profile" | "patients" | "appointments" | "visits" | "payments" | "documents" | "service_catalog" | "imaging" | "dicom_series")[];
			adminActions: {
				id: string;
				owner: "administrator" | "doctor" | "assistant" | "system";
				title: string;
				detail: string;
				safety: string;
				doneWhen: string;
			}[];
			doctorActions: {
				id: string;
				owner: "administrator" | "doctor" | "assistant" | "system";
				title: string;
				detail: string;
				safety: string;
				doneWhen: string;
			}[];
			outputManifest: {
				format: string;
				endpoint: string;
				requiredColumns: string[];
				optionalColumns: string[];
				forbiddenFields: string[];
			};
			privacyBoundary: string;
		};
		candidate: MigrationLocalSourceDiscoveryCandidate;
		probe: {
			warnings: string[];
			nextAction: string;
			version: "dental-crm-migration-source-probe-v1";
			generatedAt: string;
			safeDisplayName: string;
			sourceKind: "mis_database" | "firebird_database" | "access_database" | "sqlite_database" | "sql_dump" | "spreadsheet_export"
				| "csv_export" | "archive_export" | "pacs_dicom" | "dicom_folder" | "xray_image_archive" | "vendor_imaging_system" | "network_share"
				| "unknown_legacy_source";
			sourceFingerprint: string;
			sourceLabel: string;
			sourceExists: boolean;
			sourceIsDirectory: boolean;
			recommendedRoute: string;
			readiness: {
				level: "ready_for_preview" | "needs_bridge" | "needs_export" | "manual_review" | "blocked";
				score: number;
				blockers: MigrationReadinessItem[];
				warnings: MigrationReadinessItem[];
				ready: MigrationReadinessItem[];
				nextAction: string;
			};
			bridgeKit: {
				status: "needs_export" | "blocked" | "ready" | "needs_admin" | "manual";
				nextAction: string;
				title: string;
				kind: "none" | "file_upload" | "local_db_bridge" | "dicom_export" | "image_manifest" | "network_share_bridge" | "browser_manifest_bridge" | "manual_manifest";
				requiredTools: string[];
				parserTargets: ("unknown" | "clinic_profile" | "patients" | "appointments" | "visits" | "payments" | "documents" | "service_catalog" | "imaging" | "dicom_series")[];
				adminActions: {
					id: string;
					owner: "administrator" | "doctor" | "assistant" | "system";
					title: string;
					detail: string;
					safety: string;
					doneWhen: string;
				}[];
				doctorActions: {
					id: string;
					owner: "administrator" | "doctor" | "assistant" | "system";
					title: string;
					detail: string;
					safety: string;
					doneWhen: string;
				}[];
				outputManifest: {
					format: string;
					endpoint: string;
					requiredColumns: string[];
					optionalColumns: string[];
					forbiddenFields: string[];
				};
				privacyBoundary: string;
			};
			handoffs: MigrationLocalSourceHandoff[];
			privacyWarnings: string[];
			sourceByteSize: number | null;
			latestModifiedAt: string | null;
			scannedFolders: number;
			scannedFiles: number;
			counts: {
				unknown: number;
				dicom: number;
				databases: number;
				dumps: number;
				tables: number;
				archives: number;
				images: number;
				models: number;
			};
			formatSignals: string[];
			detectedVendors: string[];
			artifactSamples: {
				id: string;
				kind: "unknown" | "database" | "dump" | "table" | "archive" | "dicom" | "image" | "model" | "folder";
				safeName: string;
				extension: string | null;
				byteSize: number | null;
				modifiedAt: string | null;
				depth: number;
				signals: string[];
			}[];
			adapters: {
				status: "needs_export" | "blocked" | "manual" | "needs_local_bridge" | "built_in";
				nextAction: string;
				id: string;
				title: string;
				confidence: number;
				input: string;
				output: string;
				privacy: string;
			}[];
		} | null;
		priority: "critical" | "high" | "normal" | "low";
		recommendedAction: string;
		riskFlags: string[];
	}[];
	discovery: {
		scannedFolders: number;
		roots: string[];
		candidateCount: number;
		probedCount: number;
	};
	clinicLookup: {
		warnings: string[];
		nextAction: string;
		version: "dental-crm-clinic-public-lookup-v1";
		generatedAt: string;
		providerStatus: "ready" | "not_configured" | "error" | "skipped_no_safe_query";
		provider: string;
		safeQuery: string;
		suggestions: {
			warnings: string[];
			confidence: number;
			source: "dadata" | "manual_public_targets";
			fields: {
				inn?: string | null | undefined;
				kpp?: string | null | undefined;
				ogrn?: string | null | undefined;
				clinicName?: string | undefined;
				legalName?: string | null | undefined;
				address?: string | null | undefined;
				medicalLicenseNumber?: string | null | undefined;
				branchId?: string | null | undefined;
				clinicId?: string | null | undefined;
				phone?: string | null | undefined;
				email?: string | null | undefined;
				website?: string | null | undefined;
				medicalLicenseIssuedAt?: NullableDocumentDateLikeString;
				medicalLicenseIssuer?: string | null | undefined;
				bankDetails?: string | null | undefined;
				signatoryName?: string | null | undefined;
				signatoryTitle?: string | null | undefined;
				timezone?: string | undefined;
				defaultVisitMinutes?: number | undefined;
				scheduleDefaults?: ClinicScheduleDefaults | undefined;
				egiszEnabled?: boolean | undefined;
				egiszAutonomousMode?: boolean | undefined;
				logoUrl?: string | null | undefined;
				stampUrl?: string | null | undefined;
				currencyCode?: "RUB" | "KZT" | "BYN" | "UZS" | "AMD" | "KGS" | undefined;
				minorUnitDigits?: 0 | 2 | 3 | undefined;
				displayFractionDigits?: 0 | 2 | 3 | undefined;
				regulatoryProfile?: "custom" | "rf_323fz" | "kz_mz" | "by_mz" | "uz_mz" | "am_mz" | undefined;
			};
		}[];
		publicLookupTargets: SmartImportPublicLookupTarget[];
	} | null;
	operatorPacket: {
		score: number;
		overallStatus: "ready_for_preview" | "needs_bridge" | "needs_export" | "manual_review" | "blocked" | "needs_admin" | "empty";
		dataClasses: {
			payments: boolean;
			documents: boolean;
			imaging: boolean;
			clinicRequisites: boolean;
			oldDatabases: boolean;
			serviceCatalog: boolean;
			workstationHints: boolean;
			browserManifests: boolean;
			smartPreviewSources: boolean;
		};
		totals: {
			blocked: number;
			publicLookupTargets: number;
			workstationHints: number;
			browserManifests: number;
			smartPreviewSources: number;
			sources: number;
			probed: number;
			readyForPreview: number;
			needsBridge: number;
			needsExport: number;
			manualReview: number;
			databaseSources: number;
			mediaSources: number;
			tableSources: number;
			clinicSuggestions: number;
		};
		dryRun: {
			previewableSources: number;
			adminBlockedSources: number;
			doctorReviewRequiredSources: number;
			estimatedOperatorMinutes: number;
			estimatedClinicDowntimeMinutes: number;
			fastestRoute: string;
			nextBestAction: string;
		};
		lanes: {
			status: "ready_for_preview" | "needs_bridge" | "needs_export" | "manual_review" | "blocked" | "needs_admin" | "empty";
			score: number;
			nextAction: string;
			id: string;
			owner: "administrator" | "doctor" | "assistant" | "system";
			title: string;
			detail: string;
		}[];
		handoffChecklist: {
			status: "ready_for_preview" | "needs_bridge" | "needs_export" | "manual_review" | "blocked" | "needs_admin" | "empty";
			id: string;
			owner: "administrator" | "doctor" | "assistant" | "system";
			title: string;
			detail: string;
			doneWhen: string;
			sourceKind: "mis_database" | "firebird_database" | "access_database" | "sqlite_database" | "sql_dump" | "spreadsheet_export"
				| "csv_export" | "archive_export" | "pacs_dicom" | "dicom_folder" | "xray_image_archive" | "vendor_imaging_system" | "network_share"
				| "unknown_legacy_source" | null;
			sourceFingerprint: string | null;
			privacy: string;
			blocking: boolean;
			phase: "clinic_requisites" | "source_access" | "export_or_bridge" | "staging_preview" | "doctor_control";
			requiredArtifact: string;
		}[];
		firstActions: string[];
		operatorScript: {
			title: string;
			steps: {
				id: string;
				owner: "administrator" | "doctor" | "assistant" | "system";
				title: string;
				detail: string;
				sourceKind: "mis_database" | "firebird_database" | "access_database" | "sqlite_database" | "sql_dump" | "spreadsheet_export"
					| "csv_export" | "archive_export" | "pacs_dicom" | "dicom_folder" | "xray_image_archive" | "vendor_imaging_system" | "network_share"
					| "unknown_legacy_source" | null;
				sourceFingerprint: string | null;
				blocking: boolean;
				buttonLabel: string;
				action: "manual" | "discover_sources" | "pick_source" | "open_plan" | "open_probe" | "add_to_parser" | "prepare_export" | "run_clinic_lookup" | "build_preview" | "doctor_review";
				estimatedMinutes: number;
			}[];
			headline: string;
			totalEstimatedMinutes: number;
		};
		onlineLookupPolicy: {
			providerStatus: "ready" | "not_configured" | "error" | "skipped_no_safe_query" | null;
			safeQuery: string | null;
			allowed: string[];
			forbidden: string[];
		};
	};
};

export const mprProjectionSchema = z.enum([
	"axial",
	"coronal",
	"sagittal",
	"panoramic",
	"3d_reconstruction",
	"oblique",
	"panoramic_reconstruction",
	"three_d_volume",
	"mip",
]);

export type MprProjection = z.infer<typeof mprProjectionSchema>;

export const mprWindowPresetSchema = z.enum([
	"bone",
	"soft_tissue",
	"teeth",
	"implant",
	"custom",
]);

export type MprWindowPreset = z.infer<typeof mprWindowPresetSchema>;

export const imagingViewerStateSchema: z.ZodType<ImagingViewerState, z.ZodTypeDef, ImagingViewerStateInput> = z.object({
	zoom: z.number().default(1),
	panX: z.number().default(0),
	panY: z.number().default(0),
	brightness: z.number().default(100),
	contrast: z.number().default(100),
	inverted: z.boolean().default(false),
	rotationDeg: z.number().default(0),
	flipHorizontal: z.boolean().default(false),
	projection: mprProjectionSchema.default("axial"),
	preset: mprWindowPresetSchema.default("bone"),
}).strict();

export type ImagingViewerState = {
	zoom: number;
	panX: number;
	panY: number;
	brightness: number;
	contrast: number;
	inverted: boolean;
	rotationDeg: number;
	flipHorizontal: boolean;
	projection: "axial" | "coronal" | "sagittal" | "panoramic" | "3d_reconstruction" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip";
	preset: "custom" | "bone" | "soft_tissue" | "teeth" | "implant";
};
export type ImagingViewerStateInput = {
	zoom?: number | undefined;
	panX?: number | undefined;
	panY?: number | undefined;
	brightness?: number | undefined;
	contrast?: number | undefined;
	inverted?: boolean | undefined;
	rotationDeg?: number | undefined;
	flipHorizontal?: boolean | undefined;
	projection?: "axial" | "coronal" | "sagittal" | "panoramic" | "3d_reconstruction" | "oblique" | "panoramic_reconstruction" | "three_d_volume" | "mip" | undefined;
	preset?: "custom" | "bone" | "soft_tissue" | "teeth" | "implant" | undefined;
};
