import type {
	ClinicMode,
	DenteTelegramPostVisitCheckupDelayHoursByTopic,
	DenteTelegramVisualCardKey,
} from "@dental/shared";

export interface OnboardingStepItem {
	id: string;
	title: string;
	detail: string;
}

export interface WeekdayOption {
	value: number;
	label: string;
}

export interface UiLanguageOption {
	value: string;
	label: string;
	detail: string;
}

export interface TelegramPostVisitCheckupDelayField {
	key: keyof DenteTelegramPostVisitCheckupDelayHoursByTopic;
	label: string;
	help: string;
}

export interface TelegramVisualCardField {
	key: DenteTelegramVisualCardKey;
	label: string;
	placeholder: string;
	help: string;
}

export interface DocumentFactoryGroup {
	kinds: readonly unknown[] | unknown[];
}

export interface StaffScheduleDraft {
	start: string;
	end: string;
	workingDays: number[];
}

export interface ClinicProfileDraft {
	mode?: ClinicMode | string | undefined;
	clinicName?: string;
	phone?: string;
	timezone?: string;
	defaultVisitMinutes?: string;
	workdayStart?: string;
	workdayEnd?: string;
	appointmentBufferMinutes?: string;
	workingDays?: number[];
	legalName?: string;
	inn?: string;
	kpp?: string;
	ogrn?: string;
	taxOfficeCode?: string;
	address?: string;
	medicalLicenseNumber?: string;
	medicalLicenseIssuedAt?: string;
	medicalLicenseIssuer?: string;
	signatoryName?: string;
}
