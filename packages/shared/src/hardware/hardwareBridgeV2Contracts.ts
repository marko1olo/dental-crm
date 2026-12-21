/**
 * @dental/shared/hardware — Horizon H2-Delta, H5 & H6 Contracts:
 * DICOM AE Routing, Safe External CT Media Import, Autoclave Batch Import,
 * Chairside 2nd Display State, Self-Healing Actions & Dual-Mode Photo Bridge.
 */

import { z } from "zod";

// ============================================================================
// 1. MULTI-STATION DICOM AE ROUTING (H2-Delta / GAP-03)
// ============================================================================

export const dicomCharsetProfileSchema = z.enum([
	"utf8",
	"cyrillic_iso",
	"latin_translit",
]);
export type DicomCharsetProfile = z.infer<typeof dicomCharsetProfileSchema>;

export const dicomAutoBindPolicySchema = z.enum([
	"patient_id_only",
	"patient_id_then_name_dob",
	"unassigned_inbox",
]);
export type DicomAutoBindPolicy = z.infer<typeof dicomAutoBindPolicySchema>;

export const dicomAeRouteUpsertSchema = z
	.object({
		id: z.string().uuid().optional(),
		clinicId: z.string().uuid().nullable().optional(),
		defaultWorkstationId: z.string().uuid().nullable().optional(),
		calledAeTitle: z
			.string()
			.trim()
			.min(1)
			.max(16)
			.regex(/^[A-Za-z0-9._-]+$/),
		callingAeTitle: z
			.string()
			.trim()
			.max(16)
			.regex(/^[A-Za-z0-9._*-]*$/)
			.nullable()
			.optional(),
		displayLabel: z.string().trim().min(1).max(120),
		charsetProfile: dicomCharsetProfileSchema.default("utf8"),
		modalityOverride: z.string().trim().max(16).nullable().optional(),
		autoBindPolicy: dicomAutoBindPolicySchema.default(
			"patient_id_then_name_dob",
		),
		isActive: z.boolean().default(true),
	})
	.strict();
export type DicomAeRouteUpsertInput = z.infer<typeof dicomAeRouteUpsertSchema>;

export interface DicomAeRouteDto {
	readonly id: string;
	readonly organizationId: string;
	readonly clinicId: string | null;
	readonly defaultWorkstationId: string | null;
	readonly calledAeTitle: string;
	readonly callingAeTitle: string | null;
	readonly displayLabel: string;
	readonly charsetProfile: DicomCharsetProfile;
	readonly modalityOverride: string | null;
	readonly autoBindPolicy: DicomAutoBindPolicy;
	readonly isActive: boolean;
	readonly createdAt: string;
	readonly updatedAt: string;
}

// ============================================================================
// 2. SAFE EXTERNAL CT FLASH / CD MEDIA SCAN & IMPORT (H2-Delta)
// ============================================================================

export const externalCtScanRequestSchema = z
	.object({
		rootPath: z.string().trim().min(1).max(512),
		patientId: z.string().uuid().optional(),
		maxFiles: z.number().int().min(1).max(5000).optional(),
	})
	.strict();
export type ExternalCtScanRequest = z.infer<typeof externalCtScanRequestSchema>;

export interface ExternalCtDetectedSeries {
	readonly studyInstanceUid: string;
	readonly seriesInstanceUid: string;
	readonly modality: string;
	readonly dicomPatientName: string | null;
	readonly dicomPatientId: string | null;
	readonly dicomBirthDate: string | null;
	readonly studyDate: string | null;
	readonly seriesDescription: string | null;
	readonly voxelSpacing: string | null;
	readonly fileCount: number;
	readonly totalBytes: number;
	readonly sampleFilePath: string;
	readonly filePaths: readonly string[];
}

export interface ExternalCtPatientCandidate {
	readonly patientId: string;
	readonly fullName: string;
	readonly birthDate: string | null;
	readonly confidence: number;
	readonly matchReason: string;
}

export interface ExternalCtScanResult {
	readonly rootPath: string;
	readonly hasDicomDir: boolean;
	readonly detectedSeries: readonly ExternalCtDetectedSeries[];
	readonly skippedExecutableFilesCount: number;
	readonly skippedSymlinkCount: number;
	readonly skippedArchiveEntriesCount: number;
	readonly patientMismatchWarning: string | null;
	readonly candidatePatients: readonly ExternalCtPatientCandidate[];
}

export const externalCtImportRequestSchema = z
	.object({
		rootPath: z.string().trim().min(1).max(512),
		seriesInstanceUid: z.string().min(1).max(128).optional(),
		patientId: z.string().uuid().optional(),
		visitId: z.string().uuid().optional(),
		confirmMismatch: z.boolean().optional(),
	})
	.strict();
export type ExternalCtImportRequest = z.infer<
	typeof externalCtImportRequestSchema
>;

export interface ExternalCtImportResult {
	readonly studyId: string;
	readonly studyInstanceUid: string;
	readonly seriesInstanceUid: string;
	readonly importedInstancesCount: number;
	readonly skippedExecutableFilesCount: number;
	readonly patientId: string | null;
	readonly bindingStatus:
		| "auto_bound"
		| "pending_review"
		| "ambiguous"
		| "unassigned";
	readonly previewThumbPath: string | null;
	readonly previewViewPath: string | null;
}

// ============================================================================
// 3. AUTOCLAVE BATCH LOG IMPORT (H5 / GAP-05)
// ============================================================================

export const autoclaveVendorSchema = z.enum([
	"melag",
	"wh_lisa",
	"euronda",
	"generic",
]);
export type AutoclaveVendor = z.infer<typeof autoclaveVendorSchema>;

export const autoclaveImportRequestSchema = z
	.object({
		vendor: autoclaveVendorSchema.optional(),
		workstationId: z.string().uuid().optional(),
		sterilizerEquipmentId: z.string().uuid().optional(),
		sourceFileName: z.string().trim().min(1).max(255),
		contentBase64: z.string().min(1).max(16_000_000),
		operatorName: z.string().trim().max(120).optional(),
		printLabels: z.boolean().optional(),
	})
	.strict();
export type AutoclaveImportRequest = z.infer<
	typeof autoclaveImportRequestSchema
>;

export interface ParsedAutoclaveCycleSummary {
	readonly cycleNumber: number;
	readonly programName: string;
	readonly temperatureC: number;
	readonly pressureBar: number;
	readonly holdingMinutes: number;
	readonly startedAt: string;
	readonly result: "passed" | "failed";
	readonly isBowieDickOrHelixTest: boolean;
}

export interface AutoclaveImportResult {
	readonly batchId: string;
	readonly vendor: AutoclaveVendor;
	readonly autoclaveSerial: string;
	readonly sourceFileSha256: string;
	readonly deduplicated: boolean;
	readonly importedCyclesCount: number;
	readonly importedTestsCount: number;
	readonly labelsPrintedCount: number;
	readonly cycles: readonly ParsedAutoclaveCycleSummary[];
}

// ============================================================================
// 4. CHAIRSIDE 2ND DISPLAY & HW AGENT PROTOCOL (H5)
// ============================================================================

export const chairsideDisplayModeSchema = z.enum([
	"idle_clinic_brand",
	"treatment_plan_compare",
	"imaging_preview",
	"sbp_qr_pay",
	"sign_document",
]);
export type ChairsideDisplayMode = z.infer<typeof chairsideDisplayModeSchema>;

export const chairsideDisplaySceneStateSchema = z
	.object({
		mode: chairsideDisplayModeSchema,
		title: z.string().max(160),
		subtitle: z.string().max(240).optional(),
		amountKopecks: z.number().int().nonnegative().optional(),
		qrPayload: z.string().max(2048).optional(),
		imageUrl: z.string().max(2048).optional(),
		documentSummary: z.string().max(500).optional(),
		privacyMasked: z.boolean().optional(),
		updatedAt: z.string(),
	})
	.strict();
export type ChairsideDisplaySceneState = z.infer<
	typeof chairsideDisplaySceneStateSchema
>;

// ============================================================================
// 5. SELF-HEALING & DUAL-MODE PHOTO BRIDGE (H6 / GAP-04 / GAP-06)
// ============================================================================

export const selfHealActionSchema = z.enum([
	"rebind_usb_com",
	"restart_print_spooler",
	"rotate_kkt_shift",
	"repair_lan_firewall",
	"restart_dicom_scp",
]);
export type SelfHealAction = z.infer<typeof selfHealActionSchema>;

export const triggerSelfHealRequestSchema = z
	.object({
		actions: z.array(selfHealActionSchema).min(1).max(5),
		workstationId: z.string().uuid().optional(),
		dryRun: z.boolean().optional(),
	})
	.strict();
export type TriggerSelfHealRequest = z.infer<
	typeof triggerSelfHealRequestSchema
>;

export interface SelfHealStepOutcome {
	readonly action: SelfHealAction;
	readonly status: "repaired" | "healthy" | "manual_required" | "failed";
	readonly message: string;
	readonly details?: Record<string, string | number | boolean> | undefined;
}

export interface TriggerSelfHealResponse {
	readonly workstationId: string | null;
	readonly executedAt: string;
	readonly outcomes: readonly SelfHealStepOutcome[];
}

export const photoBridgePresignRequestSchema = z
	.object({
		sessionToken: z.string().min(16).max(256),
		contentType: z.string().min(3).max(128),
		sizeBytes: z.number().int().positive().max(30 * 1024 * 1024),
		sha256Hex: z.string().regex(/^[0-9a-f]{64}$/i),
		fileName: z.string().min(1).max(255),
	})
	.strict();
export type PhotoBridgePresignRequest = z.infer<
	typeof photoBridgePresignRequestSchema
>;

export interface PhotoBridgeTransportInfo {
	readonly lanHttpsAvailable: boolean;
	readonly lanProbeOrigin: string | null;
	readonly cloudRelayOrigin: string | null;
	readonly s3PresignSupported: boolean;
	readonly raceCheckTimeoutMs: number;
	readonly caFingerprintSha256: string | null;
}

export interface DualBridgeSessionBundle {
	readonly token: string;
	readonly expiresAt: string;
	readonly lanProbeOrigin: string | null;
	readonly cloudRelayOrigin: string | null;
	readonly qrPayloadUrl: string;
}
