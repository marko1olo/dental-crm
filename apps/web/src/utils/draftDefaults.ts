import type {
	Appointment,
	DenteTelegramVisualCardUrls,
	MprProjection,
	MprWindowPreset,
	PatientAdministrativeProfile,
} from "@dental/shared";

export type PatientCoreDraft = {
	fullName: string;
	birthDate: string;
	phone: string;
	email: string;
	notes: string;
};

export function emptyPatientCoreDraft(): PatientCoreDraft {
	return {
		fullName: "",
		birthDate: "",
		phone: "",
		email: "",
		notes: "",
	};
}

import type {
	AppointmentScheduleDraft,
	PatientAdministrativeProfileDraft,
} from "../constants/onboardingConstants";
export type { AppointmentScheduleDraft, PatientAdministrativeProfileDraft };

export function emptyPatientAdministrativeProfileDraft(): PatientAdministrativeProfileDraft {
	return {
		identityDocument: "",
		identityDocumentType: "",
		taxpayerInn: "",
		registrationAddress: "",
		residentialAddress: "",
		insurancePolicyNumber: "",
		snils: "",
		legalRepresentativeFullName: "",
		legalRepresentativeRelationship: "",
		legalRepresentativeIdentityDocument: "",
		legalRepresentativePhone: "",
		preferredDocumentRecipient: "",
		preferredAppointmentWeekdays: [],
		preferredAppointmentStart: "",
		preferredAppointmentEnd: "",
		preferredAppointmentNote: "",
		dataProcessingBasisNote: "",
		orthodonticProgress: "",
		loyaltyTier: "standard",
		curatorId: "",
		curatorFullName: "",
		curatorAssignedAt: "",
		curatorFunnelStage: "consultation",
		curatorCommissionPercent: "",
		curatorNotes: "",
		curatorNextContactDate: "",
		isAnonymous: false,
		anonymousCode: null,
		gender: "",
		insuranceContractId: "",
		dmsInsuranceCompany: "",
		dmsPolicyNumber: "",
		dmsGuaranteeLetterNumber: "",
		dmsCoverageLimitKopecks: null,
		utmSource: "",
		utmMedium: "",
		utmCampaign: "",
		utmContent: "",
		utmTerm: "",
		leadSource: "",
		advertisingSource: "",
		telegramUserId: null,
		telegramUsername: null,
		familyRelation: "",
		legacyExternalId: "",
		legacyCardNumber: "",
		legacyMetadata: null,
		discountPercent: null,
		referralSource: "",
		allergies: "",
		chronicConditions: "",
		needsProfileCompletion: null,
	};
}



export function emptyAppointmentScheduleDraft(): AppointmentScheduleDraft {
	return {
		patientId: "",
		doctorUserId: "",
		assistantUserId: "",
		chairId: "",
		status: "planned",
		startsAt: "",
		endsAt: "",
		reason: "",
		comment: "",
	};
}

export const emptyTelegramVisualCardUrlDrafts =
	(): DenteTelegramVisualCardUrls => ({
		mainMenu: null,
		appointment: null,
		documents: null,
		tax: null,
		billing: null,
		care: null,
		review: null,
		staff: null,
	});

export type VisitNoteField =
	| "complaint"
	| "anamnesis"
	| "objectiveStatus"
	| "diagnosis"
	| "treatmentPlan";
export type VisitNoteForm = Record<VisitNoteField, string> & {
	recommendations?: string;
	treatment?: string;
};

export const emptyVisitNoteForm: VisitNoteForm = {
	complaint: "",
	anamnesis: "",
	objectiveStatus: "",
	diagnosis: "",
	treatmentPlan: "",
};

export const defaultClinicalToothRowsText =
	"36 | окклюзионная, дистальная | кариес | кариес дентина 36 зуба по осмотру и снимку | восстановление функции и профилактика осложнений | лечение кариеса и композитная реставрация | прогноз зависит от гигиены и контроля | десна без острого воспаления | | ";

export type ImagingViewerState = {
	rotationDeg: number;
	flipHorizontal: boolean;
	inverted: boolean;
	brightness: number;
	contrast: number;
	zoom: number;
	panX: number;
	panY: number;
	projection: MprProjection;
	preset: MprWindowPreset;
};

export const defaultImagingViewerState: ImagingViewerState = {
	rotationDeg: 0,
	flipHorizontal: false,
	inverted: false,
	brightness: 1,
	contrast: 1.08,
	zoom: 1,
	panX: 0,
	panY: 0,
	projection: "axial",
	preset: "bone",
};

export const defaultDicomFirstFrameViewerState: ImagingViewerState = {
	rotationDeg: 0,
	flipHorizontal: false,
	inverted: false,
	brightness: 1,
	contrast: 1,
	zoom: 1,
	panX: 0,
	panY: 0,
	projection: "axial",
	preset: "bone",
};

export type ClinicalMaterialPreferencesDraft = {
	defaultImplantSystemId: string;
	defaultBoneMaterialId: string;
	defaultEndoFileId: string;
	defaultEndoSealerId: string;
	defaultBracketSystemId: string;
	defaultProsthoImpressionId: string;
	defaultProsthoCementId: string;
};

export const defaultClinicalMaterialPreferences: ClinicalMaterialPreferencesDraft = {
	defaultImplantSystemId: "implant_osstem",
	defaultBoneMaterialId: "bone_bio_oss",
	defaultEndoFileId: "endo_protaper_gold",
	defaultEndoSealerId: "endo_sealer_ah_plus",
	defaultBracketSystemId: "ortho_bracket_damon_q2",
	defaultProsthoImpressionId: "prostho_asilicone_elite_hd",
	defaultProsthoCementId: "prostho_cement_relyx_u200",
};
