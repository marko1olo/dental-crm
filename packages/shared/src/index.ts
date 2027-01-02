/**
 * @file packages/shared/src/index.ts
 * @description Root facade for @dental/shared - Layer 5 Master Coordinator / Facade.
 * Decomposed under Mandate 8b: Schemas modularized into packages/shared/src/schemas/.
 */

import type { DentalMedicalCard043uPayload, DmsSplitLineResult } from "./schemas/index.js";

// --- Core Domain Schemas & DTOs ---
export * from "./schemas/index.js";
// ФОРМА 025/у ЛИКВИДИРОВАНА (МАНДАТЫ 8i, 8s): dental_medical_card_043u
export type OutpatientMedicalCard025uPayload = DentalMedicalCard043uPayload;
export type DmsGuaranteeLineSplit = DmsSplitLineResult;
export type PatientRecord = import("./patients/patientSchemas.js").Patient;
export type DashboardResponse = import("./schemas/documentChainAndDmsSchemas.js").Dashboard;
export type User = import("./schemas/speechProviderSchemas.js").StaffMember;
export type Chair = import("./schemas/speechProviderSchemas.js").Chair;
export type ClinicBranch = import("./branches/multiBranchEngine.js").BranchProfile | {
	id: string;
	name: string;
	address?: string | null;
	phone?: string | null;
	workHours?: string;
	isMain?: boolean;
};
// Explicit re-exports to resolve wildcard collision between schemas and domain modules (TS2308)
export {
	SanPiNSterilizationEngine,
	type PrescriptionFormType,
	type PrescriptionValidityPeriod,
	prescriptionFormTypeSchema,
	prescriptionValidityPeriodSchema,
	type AnestheticDrug,
	anestheticDrugSchema,
	isValidFdiToothNumber,
	type TreatmentPlanItem,
	treatmentPlanItemSchema,
	labOrderStatusSchema,
	vitaShadeSchema,
	isValidVitaShade,
	type AsaClassification,
	type VasoconstrictorRatio,
	type DmsGuaranteeLetter,
	type DmsGuaranteeLetterStatus,
	dmsGuaranteeLetterSchema,
	dentalSpecialtySchema,
	type DentalSpecialty,
	resolveDentalSpecialty,
	staffRoleSchema,
	type StaffRole,
	type GeneratedDocument,
	generatedDocumentSchema,
} from "./schemas/index.js";

// --- Package Module Re-exports ---
export * from "./datetime/index.js";
export {
	CIS_CLINIC_TIMEZONES,
	type CisClinicTimeZone,
	type ClinicDateFormatPattern,
	type ClinicDayBoundsUtc,
	type ClinicWallClockParts,
	addCalendarMonthsInClinicTz,
	addCalendarMonthsYmd,
	formatDateIsoInTimeZone,
	formatInClinicTz,
	getClinicDayBoundsUtc,
	getClinicWallClockParts,
	isValidIanaTimeZone,
	resolveClinicTimeZone,
} from "./time/clinicTime.js";
export * from "./demo/index.js";
export type { Kopecks } from "./money.js";
export {
	kopecksToRubles,
	formatRubles,
	formatKopecksToRubles,
	formatKopecksToRub,
	formatKopecksForInput,
	kopecksToNumericString,
	parseKopecks,
	assertIntegerKopecks,
	toExactKopecks,
	kopecksAdd,
	kopecksSub,
	kopecksMul,
	kopecksDiv,
} from "./money.js";
export { kopecksToRub, rubToKopecks } from "./fiscal/kopecksArithmetic.js";
export * from "./money.js";
export * from "./moneyWordsRu.js";
export * from "./fiscal/index.js";
export * from "./billing/index.js";
export { normalizeInvoiceStatus } from "./billing/invoiceContract.js";
export {
	autoAlignSplitRemainder,
	calculate5050Split,
	isSplitBalanced,
	calculateDmsSplitBill,
	type AutoAlignRemainderInput,
	type AutoAlignRemainderResult,
	type DmsSplitBillInput,
	type DmsSplitBillResult,
} from "./billing/splitPayment.js";
export { parseGs1DataMatrix, GS1_FNC1, GS1_GROUP_SEPARATOR } from "./mdlp/index.js";
export * from "./mdlp/index.js";
export * from "./utils/index.js";
export * from "./mobile/index.js";
export * from "./release/index.js";
export * from "./hardware/index.js";
export * from "./geometry/index.js";
export * from "./imaging/index.js";
export * from "./onboarding/index.js";
export * from "./omniPlatformAdapter.js";
export { formatSnils, isValidSnils, normalizeSnils } from "./utils/snils.js";
export {
	escapeHtml,
	extractCityFromAddress,
	isDangerousPrintUri,
	sanitizePrintCssText,
	sanitizePrintHtml,
	sanitizePrintImageUrl,
	type SanitizePrintImageUrlOptions,
	sanitizeSignatureSvg,
	sanitizeClinicLogoUrl,
	sanitizeImageDataUrl,
} from "./utils/index.js";
import { validateRussianSnils as canonicalValidateRussianSnils } from "./finance/taxDeduction.js";
export const validateRussianSnils = canonicalValidateRussianSnils;
export {
	validateRussianInn, validateRussianOgrn, validateRussianKpp, ANNUAL_TAX_DEDUCTION_LIMIT_RUB,
	ANNUAL_TAX_DEDUCTION_LIMIT_RUB_2024, ANNUAL_TAX_DEDUCTION_LIMIT_RUB_PRE2024,
} from "./finance/taxDeduction.js";
export { formatKopecksRu, moneyRubSchema, nonNegativeMoneyRubSchema, positiveMoneyRubSchema } from "./money.js";
export * from "./sanpin/index.js";
export * from "./legal/index.js";
export * from "./documents/index.js";
export {
	consentCategorySchema,
	type ConsentCategory,
	type SharedConsentContext,
} from "./consents/index.js";
export * from "./clinical/toothCanalsBilling/toothCanalAnatomyMap.js";
export * from "./clinical/toothCanalsBilling/billing804nMatcher.js";
export type * from "./clinical/toothCanalsBilling/types.js";
export * from "./clinical/index.js";
export {
	UPPER_PRIMARY_TEETH,
	LOWER_PRIMARY_TEETH,
	PRIMARY_UPPER_TEETH,
	PRIMARY_LOWER_TEETH,
	ALL_PRIMARY_TEETH,
	PRIMARY_TEETH_SET,
	PRIMARY_TEETH,
} from "./clinical/pediatric/constants.js";
export { PATHOLOGY_STAMPS, type PathologyStampItem } from "./clinical/dentalFormulaStates.js";
export { getLocusTransitionDescription } from "./clinical/dentalFormulaFdi.js";
export {
	DENTAL_ICD10_FULL_CATALOG,
	normalizeDentalIcd10Code,
	isDentalIcd10Code,
	findDentalIcd10,
	searchDentalIcd10Catalog,
	type DentalIcd10Entry,
} from "./clinical/dentalIcd10Catalog.js";
export * from "./clinical/therapyProtocolEngine.js";
export * from "./pricelist/index.js";
export {
	ORDER_804N_CODE_PATTERN,
	ORDER_804N_CODE_INLINE_PATTERN,
	ORDER_804N_CODE_REGEX,
	ORDER_804N_CODE_RE,
	createOrder804nCodeRegex,
	findOrder804nCode,
	PEDIATRIC_804N_CATALOG,
	ORDER_804N_PEDIATRIC_SERVICES,
} from "./pricelist/index.js";
export type { Order804nServiceItem } from "./pricelist/index.js";
export * from "./perio/index.js";
export * from "./emr/index.js";
export * from "./egisz/index.js";
export * from "./types/surgery.js";
export * from "./dicom/index.js";
export {
	consumableUnitSchema,
	type ConsumableUnit,
	TREATMENT_CONSUMABLE_NOTE_MAX_LENGTH,
	treatmentConsumableLinkCreateSchema,
	treatmentConsumableLinkUpdateSchema,
	treatmentConsumableLinkResponseSchema,
	treatmentConsumableLinkDetailedSchema,
	listTreatmentConsumablesQuerySchema,
	treatmentDeductionItemSchema,
	treatmentConsumableDeductionRequestSchema,
	treatmentConsumableDeductionRecordSchema,
	treatmentConsumableDeductionWarningSchema,
	treatmentConsumableDeductionResponseSchema,
} from "./inventory/index.js";
export {
	type ToothState, type CanonicalToothState, type ToothStatus, type ToothClinicalState, type CrmToothState,
	type TimelineCategory, type TimelineCategory as ClinicalTimelineCategory, CLINICAL_TIMELINE_CATEGORIES, TIMELINE_CATEGORY_LABELS_RU,
	PATIENT_TIMELINE_EVENT_TYPES, type PatientTimelineEvent, type TimelineFilter, type TimelineQueryResult,
	createTimelineEvent, filterAndPaginateTimeline, formatTimelineA4Summary, formatPatientTimelineChronology,
	isTimelineCategory, TIMELINE_CATEGORIES, TIMELINE_EVENT_TYPES, type TimelineEventType,
	timelineCategorySchema, timelineEventTypeSchema, patientTimelineEntrySchema, type PatientTimelineEntry,
	createPatientTimelineEntrySchema, type CreatePatientTimelineEntryInput, patientTimelineFilterSchema, type PatientTimelineFilter,
	type TimelineGroupedByDate, type TimelineCategoryMetadata, TIMELINE_CATEGORY_META, groupTimelineEntriesByDate,
	filterTimelineEntries, type RelationshipType, type PatientRelationship, type CreateRelationshipInput,
	RELATIONSHIP_TYPES, RELATIONSHIP_LABELS_RU, relationshipTypeSchema, patientRelationshipSchema,
	createRelationshipInputSchema, getInverseRelationshipType, getRelationshipLabelRu, SEPA_SITE_CODES,
	type SepaSiteCode, SITES_PER_TOOTH, DEEP_POCKET_THRESHOLD_MM, ALL_FDI_TEETH,
	type IsoEndoSize, type IsoEndoColorInfo, ISO_ENDO_COLORS, ISO_ENDO_COLORS_MAP,
	getIsoEndoColorInfo, ALL_ISO_ENDO_OPTIONS, EXTENDED_MAF_ISO_OPTIONS, QUICK_LENGTH_PRESETS,
	type EndoPatientMemoParams, formatEndoPatientMemo,
} from "./clinical/index.js";
export { type MischBoneClass, interpolateNerveSpline3D } from "./radiology/index.js";
export { INVERSE_RELATIONSHIP_MAP } from "./clinical/index.js";
export {
	PURCHASE_ORDER_STATUS_LABELS_RU, type PurchaseOrderStatus, type ReorderSuggestion, computeReorderSuggestion,
	purchaseOrderStatusSchema, reorderSuggestionSchema,
} from "./warehouse/index.js";
export * from "./sync/index.js";
export * from "./finance/index.js";
export * from "./finance/cashFlowCatalogs.js";
export * from "./finance/cashFlowCategories.js";
export * from "./finance/treatmentBudgetEngine.js";
export * from "./finance/accountingExportEngine.js";
export * from "./radiology/index.js";
export * from "./cda/index.js";
export { GOST_CRYPTO_OIDS } from "./egisz/index.js";
export * from "./logging/index.js";
export * from "./inventory/index.js";
export * from "./warehouse/index.js";
export * from "./lab/index.js";
export { type RecallPriority } from "./communications/index.js";
export * from "./communications/index.js";
export * from "./schedule/index.js";
export {
	waitlistTimeRangeSchema,
	waitlistCreateSchema,
	waitlistUpdateSchema,
	waitlistStatusSchema,
	waitlistParamsSchema,
	type WaitlistTimeRange,
	type WaitlistCreateInput,
	type WaitlistUpdateInput,
	type WaitlistStatusInput,
} from "./schedule/waitlistSchemas.js";
export {
	patientOperationalStatusSchema, patientShiftQueueTabSchema, waitSeveritySchema, chairDurationSeveritySchema,
	queueActionRoleSchema, patientQueueActionIdSchema, patientQueueActionSchema, PATIENT_SHIFT_QUEUE_TABS_META,
	OPERATIONAL_STATUS_META, resolveOperationalStatus, mapOperationalStatusToDbStatus, mapOperationalStatusToQueueTab,
	formatWaitTimeRu, calculateWaitTime, formatChairDurationRu, calculateChairDuration,
	getAvailableQueueActions, formatTimeRangeRu, buildPatientShiftQueue, type PatientOperationalStatus,
	type PatientShiftQueueTab, type WaitSeverity, type ChairDurationSeverity, type QueueActionRole,
	type PatientQueueActionId, type PatientQueueAction, type PatientQueueItem, type PatientShiftQueueSummary,
	type PatientShiftQueueResult, type PatientShiftQueueOptions,
} from "./schedule/index.js";
export * from "./types/schedule.js";
export {
	type CanonicalTenderType,
	canonicalTenderTypeSchema,
	type ExtendedTenderType,
	extendedTenderTypeSchema,
	CANONICAL_TENDER_LABELS_RU,
	CANONICAL_TENDER_FFD12_TAGS,
	normalizeTenderType,
	VAT_RATE_LABELS_RU,
	normalizeVatRate,
	calculateVatKopecksFromTotal,
	normalizeCalculationMethod,
	normalizeCalculationSubject,
	calculateCanonicalSplit,
	type CanonicalSplitCalculationInput,
	type CanonicalSplitCalculationResult,
	type CanonicalActiveTenderEntry,
	calculateDenominationsTotalKopecks,
	calculateDenominationsTotalRub,
	type CashDenominationsInput,
	validateTenderParity,
	type ValidateTenderParityInput,
	type ValidateTenderParityResult,
	canonicalTenderItemSchema,
	type CanonicalTenderItem,
	canonicalCashierCheckoutPayloadSchema,
	type CanonicalCashierCheckoutPayload,
	type SplitBalancesResult,
	calculateSplitBalances,
	calculateSplitPaymentBalances,
} from "./types/finance.js";
export * from "./recalls/index.js";
export { type RecallCandidate } from "./recalls/index.js";
export * from "./patients/index.js";
export { DENTE_REPRESENTATIVE_RELATIONSHIP_CATALOG } from "./patients/tagsModules/representativeTypes.js";
export {
	RELATIONSHIP_TO_FNS_TAX_CODE_MAP,
	mapRelationshipKindToFnsTaxCode,
} from "./patients/patientRelationshipsSchema.js";
export * from "./storage/index.js";
export * from "./telephony/index.js";
export * from "./marketing/index.js";
export * from "./leads/index.js";
export * from "./analytics/index.js";
export * from "./insurance/index.js";
/** @deprecated Backward-compat fixture re-export for web test imports; import directly from tests/fixtures instead. */
export {
	DEFAULT_MONTHLY_DMS_REGISTRY_RECORDS,
	SAMPLE_DMS_GUARANTEE_LETTERS,
} from "./tests/fixtures/dmsMockFixtures.js";
export * from "./messaging/index.js";
export * from "./doctor-portal/index.js";
export { DEFAULT_CATEGORY_COMMISSION_PERCENT } from "./doctor-portal/index.js";
export * from "./crypto/index.js";
export * from "./doctor/index.js";
export * from "./treatment-plans/index.js";
export * from "./diagnostics/index.js";
export * from "./orthodontics/index.js";
export type { AngleClass, AngleClassId } from "./orthodontics/index.js";
export { normalizeAngleClass } from "./orthodontics/index.js";
export * from "./branches/index.js";
export * as inventory from "./inventory/index.js";
export * from "./curator/index.js";
export * from "./outpatient/index.js";
export * from "./payroll/index.js";

// --- Utilities & Migration Re-exports ---
export * from "./migration.js";
export * from "./migration/bundleContracts.js";
export * from "./migration/connectorContracts.js";
export * from "./migration/universalSpec.js";
export * from "./migration/humanClarification.js";
export * from "./utils/dates.js";
export * from "./utils/strings.js";

// --- Extended Domain Modules ---
export * from "./security/index.js";
export * from "./types/pricing.js";
export * from "./staff/index.js";
export {
	calculateWarrantyTerms,
	generateProstheticWarrantyPassport,
	type ProstheticWarrantyPassport,
	type WarrantyTermsResult,
} from "./lab/index.js";
export * from "./knowledge/index.js";
export * from "./demo/demoConstants.js";
export * from "./ai/index.js";
export {
	estimateConversationTokens,
	estimateMessageTokens,
} from "./ai/index.js";
export * from "./types/ai.js";
export * from "./fuzzing/index.js";
export { generateUuidV7, sha256Hex } from "./sync/hashing.js";
export {
	fdiToothNumberSchema,
	VALID_FDI_TOOTH_NUMBERS,
} from "./schemas/installmentAndLabOrderSchemas.js";
export * from "./navigation/workspaceRoutes.js";
export * from "./settings/index.js";
export * from "./licensing/index.js";
export * from "./network/networkContracts.js";
export * from "./labExchange/index.js";
export * from "./supplyEdo/index.js";
export * from "./implantsOrtho/index.js";
export * from "./v3b4/index.js";
export * from "./v3b5/index.js";
export * from "./v3b6/index.js";
export * from "./sec6/index.js";
export * from "./r2r3/index.js";
export * from "./r4r5/index.js";
export * from "./medlegal/index.js";
export * from "./speech/index.js";
export * from "./whitelabel/index.js";
export * from "./dental/index.js";
export * from "./intl/countryCompliancePacks.js";
export * from "./intl/dateAndLocaleFormatters.js";
export * from "./aesthetic/index.js";
export * from "./intl/icuMessageEngine.js";
export {
	getCallingCodeForE164,
	normalizeInternationalPhoneToE164,
	formatPhoneForLocale,
	formatPersonFullName,
	formatPersonShortName,
	type PersonNameParts,
} from "./intl/personAndPhoneFormatters.js";
export * from "./errors/index.js";
export * from "./hybrid/index.js";
export * from "./i18n/index.js";

