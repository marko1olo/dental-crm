/**
 * ============================================================================
 * SANPIN AUTOCLAVE & STERILIZATION TYPES (LAYER 0)
 * ============================================================================
 */

// ─────────────────────────────────────────────────────────────────────────────
// 2. STERILIZATION & AUTOCLAVE TYPES (Контроль работы стерилизаторов / автоклавирование)
// ─────────────────────────────────────────────────────────────────────────────

export type SterilizationRegimeId =
	| "steam_134_5min"
	| "steam_134_20min"
	| "steam_134_20min_prion"
	| "steam_132_20min"
	| "steam_121_20min"
	| "dry_heat_180_60min";

export interface SterilizationRegimeDefinition {
	readonly id: SterilizationRegimeId;
	readonly nameRu: string;
	readonly methodType: "steam_autoclave" | "dry_heat";
	readonly targetTemperatureCelsius: number;
	readonly targetPressureBar: number;
	readonly exposureTimeMinutes: number;
	readonly tempToleranceCelsius: { readonly min: number; readonly max: number };
	readonly pressureToleranceBar: { readonly min: number; readonly max: number };
	readonly recommendedUsageRu: string;
	readonly sanpinStandardClauseRu: string;
}

export interface ChamberControlPointDefinition {
	readonly pointIndex: 1 | 2 | 3 | 4 | 5;
	readonly code: string;
	readonly nameRu: string;
	readonly locationDescriptionRu: string;
}

export interface ChamberPointEvaluation {
	readonly pointIndex: 1 | 2 | 3 | 4 | 5;
	readonly code: string;
	readonly nameRu: string;
	readonly indicatorId: string;
	readonly indicatorTradeNameRu: string;
	readonly status: "passed" | "failed" | "untested";
	readonly initialColorRu: string;
	readonly actualColorRu: string;
	readonly notes?: string | undefined;
}

export interface PhysicalSensorsData {
	readonly actualTemperatureCelsius: number;
	readonly actualPressureBar: number;
	readonly actualExposureMinutes: number;
}

export interface SterilizationCycleCompliance {
	readonly isCompliant: boolean;
	readonly isTempCompliant: boolean;
	readonly isPressureCompliant: boolean;
	readonly isTimeCompliant: boolean;
	readonly tempDelta: number;
	readonly pressureDelta: number;
	readonly timeDelta: number;
	readonly failureReasons: readonly string[];
}

export interface BiologicalControlTestRecord {
	readonly id: string;
	readonly sterilizerId: string;
	readonly sterilizerCode: string;
	readonly datePlaced: string;
	readonly dateReadout: string;
	readonly bioIndicatorId: string;
	readonly sporeCultureNameRu: string;
	readonly lotNumber: string;
	readonly incubationHours: number;
	readonly incubationTempCelsius: number;
	readonly testPointIndex: 1 | 2 | 3 | 4 | 5;
	readonly result: "sterile_passed" | "growth_failed" | "pending";
	readonly laboratoryName: string;
	readonly protocolNumber: string;
	readonly responsibleSpecialistFullName: string;
	readonly notes?: string | undefined;
}

export interface AutoclaveCycleRecord {
	readonly id: string;
	readonly date: string; // YYYY-MM-DD
	readonly cycleNumber: number;
	readonly sterilizerId: string;
	readonly sterilizerCode: string;
	readonly sterilizerBrandModel: string;
	readonly sterilizerSerialNumber: string;
	readonly regimeId: SterilizationRegimeId;
	readonly regimeNameRu: string;
	readonly targetTemperatureCelsius: number;
	readonly targetPressureBar: number;
	readonly targetExposureMinutes: number;
	readonly actualTemperatureCelsius: number;
	readonly actualPressureBar: number;
	readonly actualExposureMinutes: number;
	readonly itemsDescriptionRu: string;
	readonly packsCount: number;
	readonly packagingType: string;
	readonly packagingNameRu: string;
	readonly shelfLifeDays: number;
	readonly chamberPoints: readonly ChamberPointEvaluation[];
	readonly areAllPointsPassed: boolean;
	readonly chemicalIndicatorNameRu: string;
	readonly bioTestId?: string | undefined;
	readonly bioTestResult?: "sterile_passed" | "growth_failed" | "pending" | undefined;
	readonly isCyclePassed: boolean;
	readonly status: "sterile_passed" | "rejected_defect" | "quarantine";
	readonly rejectionReason?: string | undefined;
	readonly operatorStaffFullName: string;
	readonly operatorStaffPosition: string;
	readonly headNurseSignatureFullName?: string | undefined;
	readonly isHeadNurseVerified: boolean;
	readonly verificationTimestamp?: string | undefined;
	readonly digitalStampHash: string;
	readonly notes?: string | undefined;
	readonly createdAt: string;
}

export type Form257Record = AutoclaveCycleRecord;

// ─────────────────────────────────────────────────────────────────────────────
// 3. CLINIC LEGAL & DOSSIER TYPES
// ─────────────────────────────────────────────────────────────────────────────

export interface ClinicLegalInfo {
	readonly name: string;
	readonly ogrn: string;
	readonly inn: string;
	readonly address: string;
	readonly chiefDoctor: string;
	readonly headNurse: string;
	readonly licenseNumber?: string | undefined;
	readonly volumeNumber?: number | string | undefined;
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. CONSOLIDATED DOSSIER & FLEET TYPES
// ─────────────────────────────────────────────────────────────────────────────

export interface SterilizerEquipmentRecord {
	readonly id: string;
	readonly name: string;
	readonly brandModel: string;
	readonly serialNumber: string;
	readonly inventoryNumber?: string | null | undefined;
	readonly deviceType: string;
	readonly deviceClass?: string | null | undefined;
	readonly chamberVolumeLiters?: number | string | null | undefined;
	readonly locationRoom?: string | null | undefined;
	readonly verificationExpiryDate?: string | null | undefined;
	readonly lastMaintenanceDate?: string | null | undefined;
	readonly nextMaintenanceDate?: string | null | undefined;
	readonly status?: string | null | undefined;
	readonly notes?: string | null | undefined;
}

export interface ConsolidatedSanpinJournalData {
	readonly clinicInfo?: ClinicLegalInfo | undefined;
	readonly clinicLegalInfo?: ClinicLegalInfo | undefined;
	readonly periodLabelRu?: string | undefined;
	readonly dateRange?: { readonly from: string; readonly to: string } | undefined;
	readonly volumeNumber?: number | string | undefined;
	readonly totalPagesCount?: number | undefined;
	readonly generatedDateRu?: string | undefined;
	readonly responsibleHeadNurseRu?: string | undefined;
	readonly form257Records?: readonly Form257Record[] | undefined;
	readonly autoclaveRecords?: readonly AutoclaveCycleRecord[] | undefined;
	readonly sterilizationCycles?: readonly (Form257Record | Record<string, unknown>)[] | undefined;
	readonly sterilizerEquipments?: readonly SterilizerEquipmentRecord[] | undefined;
}
