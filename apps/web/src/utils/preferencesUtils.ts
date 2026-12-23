import type {
	AiJobKind,
	AiRecognitionTarget,
	Appointment,
	DentalSpecialty,
	DenteTelegramOutboxDeliveryStatus,
	DenteTelegramSubjectType,
	DenteTelegramTemplateKind,
	DocumentIngestionTarget,
	DocumentIssueSignatureMode,
	GeneratedDocument,
	ImagingSourceKind,
	ImagingStudyKind,
	ImportSourceKind,
	OdontogramViewMode,
	OnboardingStep,
	PaymentMethod,
	PostVisitCareTopic,
	PricelistSourceKind,
	ProcedureSpecificConsentProcedure,
	SmartImportMode,
	StaffRole,
	TaxDeductionApplicationDeliveryChannel,
	TaxDeductionApplicationForm,
	UiLanguage,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
export type { OdontogramViewMode };
import {
	safeLocalStorageGetItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage";
import { clientLogger } from "./logger";
import { isPlainRecord } from "./typeGuards";

export type TelegramLinkSubjectType = DenteTelegramSubjectType;

export type TelegramOutboxStatusFilter =
	| DenteTelegramOutboxDeliveryStatus
	| "all"
	| "due";

export type TelegramOutboxTemplateFilter = "all" | DenteTelegramTemplateKind;

export type UiPreferences = {
	version: 1;
	uiLanguage: UiLanguage;
	selectedWorkspaceRole: StaffRole;
	selectedSpecialty: DentalSpecialty;
	selectedProtocolId: string | null;
	selectedPatientId: string | null;
	scheduleDoctorFilterId: string | null;
	scheduleAssistantFilterId: string | null;
	scheduleChairFilterId: string | null;
	scheduleDefaultDoctorUserId: string | null;
	scheduleDefaultAssistantUserId: string | null;
	scheduleDefaultChairId: string | null;
	scheduleStatusFilter: Appointment["status"] | "all";
	scheduleDateFilter: string;
	paymentMethod: PaymentMethod;
	taxDocumentYear: number;
	selectedDocumentKind: GeneratedDocument["kind"];
	taxApplicationForm: TaxDeductionApplicationForm;
	taxApplicationDeliveryChannel: TaxDeductionApplicationDeliveryChannel;
	paymentReceiptTaxSupportRequested: boolean;
	documentIssueSignatureMode: DocumentIssueSignatureMode;
	documentIssueStaffFullName: string;
	documentIssueStaffRole: string;
	procedureConsentProcedureType: ProcedureSpecificConsentProcedure;
	postVisitCareTopic: PostVisitCareTopic;
	pricelistSourceKind: PricelistSourceKind;
	usePricelistAi: boolean;
	odontogramUseSurfaces: boolean;
	odontogramViewMode: "anatomical_svg" | "compact_clinical" | "classic_gost";
	recognitionKind: AiJobKind;
	recognitionTarget: AiRecognitionTarget;
	importSourceKind: ImportSourceKind;
	documentIngestionTarget: DocumentIngestionTarget;
	imagingImportSourceKind: ImagingSourceKind;
	smartImportMode: SmartImportMode;
	imagingKindFilter: ImagingStudyKind | "all";
	dicomWebEndpointUrl: string;
	ohifBaseUrl: string;
	telegramBotConfigId: string;
	telegramLinkSubjectType: TelegramLinkSubjectType;
	telegramLinkStaffId: string | null;
	telegramOutboxStatusFilter: TelegramOutboxStatusFilter;
	telegramOutboxTemplateFilter: TelegramOutboxTemplateFilter;
	onboardingDismissed: boolean;
	onboardingDismissedAt: string | null;
	onboardingStep: OnboardingStep;
	onboardingDraftMode: boolean;
	soundNotificationsMuted: boolean;
	savedAt: string;
};

export type UiPreferencesInput = Omit<UiPreferences, "version" | "savedAt">;

export const uiPreferencesStorageKey = "dental-crm:web-ui-preferences:v1";

export const defaultUiPreferences: UiPreferences = {
	version: 1,
	uiLanguage: "ru",
	selectedWorkspaceRole: "owner",
	selectedSpecialty: "therapist",
	selectedProtocolId: null,
	selectedPatientId: null,
	scheduleDoctorFilterId: null,
	scheduleAssistantFilterId: null,
	scheduleChairFilterId: null,
	scheduleDefaultDoctorUserId: null,
	scheduleDefaultAssistantUserId: null,
	scheduleDefaultChairId: null,
	scheduleStatusFilter: "all",
	scheduleDateFilter: "",
	paymentMethod: "card",
	taxDocumentYear: Number.parseInt(getClinicTodayYmd(DEFAULT_CLINIC_TIMEZONE).slice(0, 4), 10),
	selectedDocumentKind: "patient_intake_questionnaire",
	taxApplicationForm: "knd_1151156",
	taxApplicationDeliveryChannel: "paper",
	paymentReceiptTaxSupportRequested: false,
	documentIssueSignatureMode: "paper_signed",
	documentIssueStaffFullName: "",
	documentIssueStaffRole: "Врач/администратор",
	procedureConsentProcedureType: "implantation_bone_graft",
	postVisitCareTopic: "filling_restoration",
	pricelistSourceKind: "spreadsheet_copy",
	usePricelistAi: false,
	odontogramUseSurfaces: false,
	odontogramViewMode: "anatomical_svg",
	recognitionKind: "voice_transcription",
	recognitionTarget: "visit_note",
	importSourceKind: "csv_text",
	documentIngestionTarget: "smart_import",
	imagingImportSourceKind: "folder_watch",
	smartImportMode: "auto",
	imagingKindFilter: "all",
	dicomWebEndpointUrl:
		typeof window !== "undefined" && window.location?.hostname
			? `http://${window.location.hostname}:8042/dicom-web`
			: "http://127.0.0.1:8042/dicom-web",
	ohifBaseUrl:
		typeof window !== "undefined" && window.location?.hostname
			? `http://${window.location.hostname}:3000`
			: "http://127.0.0.1:3000",
	telegramBotConfigId: "",
	telegramLinkSubjectType: "patient",
	telegramLinkStaffId: null,
	telegramOutboxStatusFilter: "all",
	telegramOutboxTemplateFilter: "all",
	onboardingDismissed: false,
	onboardingDismissedAt: null,
	onboardingStep: "intro",
	onboardingDraftMode: false,
	soundNotificationsMuted: false,
	savedAt: "",
};

const UI_PREF_KEYS: ReadonlyArray<keyof UiPreferences> = [
	"uiLanguage",
	"selectedWorkspaceRole",
	"selectedSpecialty",
	"selectedProtocolId",
	"selectedPatientId",
	"scheduleDoctorFilterId",
	"scheduleAssistantFilterId",
	"scheduleChairFilterId",
	"scheduleDefaultDoctorUserId",
	"scheduleDefaultAssistantUserId",
	"scheduleDefaultChairId",
	"scheduleStatusFilter",
	"scheduleDateFilter",
	"paymentMethod",
	"taxDocumentYear",
	"selectedDocumentKind",
	"taxApplicationForm",
	"taxApplicationDeliveryChannel",
	"paymentReceiptTaxSupportRequested",
	"documentIssueSignatureMode",
	"documentIssueStaffFullName",
	"documentIssueStaffRole",
	"procedureConsentProcedureType",
	"postVisitCareTopic",
	"pricelistSourceKind",
	"usePricelistAi",
	"odontogramUseSurfaces",
	"odontogramViewMode",
	"recognitionKind",
	"recognitionTarget",
	"importSourceKind",
	"documentIngestionTarget",
	"imagingImportSourceKind",
	"smartImportMode",
	"imagingKindFilter",
	"dicomWebEndpointUrl",
	"ohifBaseUrl",
	"telegramBotConfigId",
	"telegramLinkSubjectType",
	"telegramLinkStaffId",
	"telegramOutboxStatusFilter",
	"telegramOutboxTemplateFilter",
	"onboardingDismissed",
	"onboardingDismissedAt",
	"onboardingStep",
	"onboardingDraftMode",
	"soundNotificationsMuted",
	"savedAt",
];

function mergeStoredUiPreferences(raw: unknown): UiPreferences {
	if (!isPlainRecord(raw)) {
		return { ...defaultUiPreferences };
	}
	const merged: UiPreferences = { ...defaultUiPreferences };
	for (const key of UI_PREF_KEYS) {
		if (!(key in raw)) continue;
		const candidate = raw[key];
		const defVal = defaultUiPreferences[key];
		if (candidate === null && defVal === null) {
			Reflect.set(merged, key, null);
		} else if (defVal === null && typeof candidate === "string") {
			Reflect.set(merged, key, candidate);
		} else if (typeof candidate === typeof defVal) {
			if (typeof candidate === "number" && !Number.isFinite(candidate)) continue;
			Reflect.set(merged, key, candidate);
		}
	}
	return merged;
}

export function loadUiPreferences(): UiPreferences {
	if (typeof window === "undefined") return defaultUiPreferences;
	try {
		const raw = safeLocalStorageGetItem(uiPreferencesStorageKey);
		if (!raw) return defaultUiPreferences;
		const parsed: unknown = JSON.parse(raw);
		const prefs = mergeStoredUiPreferences(parsed);
		// Prevent parasitic yesterday/stale date filter leak into new sessions (Mandates 8d, 8n)
		if (prefs.scheduleDateFilter) {
			const todayIso = getClinicTodayYmd(DEFAULT_CLINIC_TIMEZONE);
			if (prefs.scheduleDateFilter <= todayIso) {
				prefs.scheduleDateFilter = "";
			}
		}
		return prefs;
	} catch (err: unknown) {
		clientLogger.debug("[preferencesUtils] Failed to loadUiPreferences, using default:", err);
		return defaultUiPreferences;
	}
}

export function saveUiPreferences(
	preferences: UiPreferencesInput,
): UiPreferences | null {
	if (typeof window === "undefined") return null;
	try {
		const full: UiPreferences = {
			version: 1,
			...preferences,
			savedAt: new Date().toISOString(),
		};
		safeLocalStorageSetItem(uiPreferencesStorageKey, JSON.stringify(full));
		return full;
	} catch (err: unknown) {
		clientLogger.debug("[preferencesUtils] Failed to saveUiPreferences:", err);
		return null;
	}
}
