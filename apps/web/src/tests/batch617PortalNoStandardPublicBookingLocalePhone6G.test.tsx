import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	BookingDoctorsSection,
	BookingMainFlow,
	BookingSuccessConfirmation,
	type BookingDoctorData,
	type usePublicBookingState,
} from "../components/booking/PublicBookingWidget";
import { validatePublicBookingForm } from "../components/booking/engine/bookingWorkflowHelpers";
import { buildTaxCertificateHtml } from "../components/patients/family/familyWalletModal/FamilyWalletTaxSection";
import { executePatientCreate } from "../components/patients/patientCreation/executePatientCreate";
import { PatientPhoneBirthRow } from "../components/patients/patientCreation/PatientPhoneBirthRow";
import { PatientPhoneOnlyRow } from "../components/patients/patientCreation/PatientPhoneOnlyRow";
import { DEFAULT_PATIENT_FIELD_REQUIREMENTS } from "../components/patients/patientFieldRequirementsConfig";
import { DEMO_PATIENT_CABINET } from "../components/portal/patientCabinet/patientCabinetPresets";
import { generatePatientDentalPassport } from "../components/portal/patientCabinet/patientCabinetEngine";
import { TreatmentPlanTab } from "../components/portal/patientCabinet/tabs/TreatmentPlanTab";
import { TreatmentPlanTierSelector } from "../components/portal/patientCabinet/tabs/treatmentPlan/TreatmentPlanTierSelector";
import { MobileShiftSectionTabs } from "../components/shift/mobileCockpit/MobileShiftSectionTabs";
import { activeStaffUiLocaleState } from "../i18n/activeLocaleState";
import { ClinicLocaleProvider } from "../i18n/ClinicLocaleContext";
import { arAeNav } from "../i18n/dictionaries/ar-AE/nav";
import { deDeNav } from "../i18n/dictionaries/de-DE/nav";
import { enUsNav } from "../i18n/dictionaries/en-US/nav";
import { esEsNav } from "../i18n/dictionaries/es-ES/nav";
import { kkKzNav } from "../i18n/dictionaries/kk-KZ/nav";
import { ruRuNav } from "../i18n/dictionaries/ru-RU/nav";
import { uzLatnUzNav } from "../i18n/dictionaries/uz-Latn-UZ/nav";
import { createI18nStore } from "../i18n/i18nStore";
import { formatPhoneInputForLocale, isValidPhoneForLocale } from "../i18n/phoneSample";
import { usePatientStore } from "../store/patientStore";

const SAMPLE_DOCTORS: BookingDoctorData[] = [
	{
		id: "doc-1",
		fullName: "Д-р Соколова Анна",
		specialties: ["therapy"],
		experienceYears: 8,
		rating: 4.9,
		reviewsCount: 12,
		categoryIds: ["all"],
	},
];

function makeMockBookingState(
	overrides: Partial<ReturnType<typeof usePublicBookingState>>,
): ReturnType<typeof usePublicBookingState> {
	const base: ReturnType<typeof usePublicBookingState> = {
		widgetInstanceId: "test-widget",
		clinicTimezone: "Europe/Berlin",
		countryCode: null,
		step: 1,
		setStep: () => {},
		isWaitlistMode: false,
		setIsWaitlistMode: () => {},
		hasUserSelectedSlot: false,
		setHasUserSelectedSlot: () => {},
		handleJoinWaitlist: () => {},
		isTelegramContext: false,
		effectiveEmbedMode: "standalone",
		handleTelegramShareContact: () => {},
		selectedDate: "2027-01-15",
		setSelectedDate: () => {},
		calendarMonth: new Date(2027, 0, 1),
		calendarDays: [],
		monthLabel: "Январь 2027",
		handlePrevMonth: () => {},
		handleNextMonth: () => {},
		selectedCategoryId: "therapy",
		setSelectedCategoryId: () => {},
		selectedCategory: {
			id: "therapy",
			title: "Консультация",
			subtitle: "Осмотр",
			durationMinutes: 30,
			priceLabel: "",
			iconName: "Stethoscope",
		},
		allowedCategories: [],
		activeDoctors: SAMPLE_DOCTORS,
		isSoloDoctor: false,
		selectedDoctorId: null,
		setSelectedDoctorId: () => {},
		selectedDoctor: SAMPLE_DOCTORS[0] ?? null,
		selectedBranch: {
			id: "branch-1",
			name: "Praxis Berlin",
			address: "Friedrichstraße 10",
			phone: "030 1234567",
			workHours: "09:00–18:00",
			isMain: true,
		},
		patientName: "",
		setPatientName: () => {},
		patientPhone: "",
		setPatientPhone: () => {},
		handlePhoneChange: () => {},
		patientComment: "",
		setPatientComment: () => {},
		hasAgreedToPrivacy: true,
		setHasAgreedToPrivacy: () => {},
		showDoctorExperience: true,
		showDoctorPhoto: false,
		bookingHorizonDays: 30,
		honeypotSpamShield: false,
		websiteHoneypot: "",
		setWebsiteHoneypot: () => {},
		showSmsVerification: false,
		smsCodeSent: false,
		enteredSmsCode: "",
		setEnteredSmsCode: () => {},
		isSmsVerified: false,
		isSmsFallbackActive: false,
		smsResendCountdown: 0,
		smsError: null,
		bookingOtpProofToken: null,
		setBookingOtpProofToken: () => {},
		setSmsCodeSent: () => {},
		setIsSmsVerified: () => {},
		setIsSmsFallbackActive: () => {},
		setEnteredSmsCode: () => {},
		handleEnableSmsFallback: () => {},
		handleSendSmsCode: async () => {},
		handleVerifySmsCode: async () => {},
		effectiveOrgId: "11111111-1111-4111-8111-111111111111",
		resolvedCountryCode: null,
		loadedDoctors: [],
		doctorsLoading: false,
		doctorsError: null,
		reloadDoctors: () => {},
		slots: [],
		selectedSlot: null,
		slotsLoading: false,
		slotError: null,
		closedDayMessage: null,
		nextOpenDate: null,
		setSlotError: () => {},
		setSelectedSlot: () => {},
		refetch: () => {},
		isSubmitting: false,
		submitError: null,
		setSubmitError: () => {},
		alternativeSlots: [],
		setAlternativeSlots: () => {},
		confirmationData: null,
		handleStepChange: () => {},
		handleFinalSubmit: async () => {},
		handleResetBooking: () => {},
	};
	return { ...base, ...overrides };
}

describe("Batch617 — Portal no-'standard', PublicBooking countryCode, locale phone, and yo copy", () => {
	it("1. TreatmentPlanTierSelector and TreatmentPlanTab keep selectedTier=null without falling back to 'standard' or tiers[0]", () => {
		const baseThreeTier = DEMO_PATIENT_CABINET.threeTierModel;
		assert.ok(baseThreeTier, "Demo fixture must expose threeTierModel");
		const unselectedModel = {
			...baseThreeTier,
			selectedTier: null,
		};

		const selectorHtml = renderToStaticMarkup(
			React.createElement(TreatmentPlanTierSelector, {
				threeTierModel: unselectedModel,
				selectedTier: null,
				onSelectTier: () => {},
			}),
		);
		assert.ok(selectorHtml.includes("Не выбран"), "Null selectedTier must display 'Не выбран'");
		assert.equal(selectorHtml.includes("<strong>Оптимум</strong>"), false);
		assert.equal(selectorHtml.includes('aria-selected="true"'), false);
		assert.equal(selectorHtml.includes("pc-tier-details-box"), false);
		assert.ok(
			selectorHtml.includes('data-testid="btn-tier-basic"') && selectorHtml.includes('tabindex="0"'),
			"First enabled segmented tab must stay keyboard focusable when selectedTier is null",
		);

		const basicHtml = renderToStaticMarkup(
			React.createElement(TreatmentPlanTierSelector, {
				threeTierModel: unselectedModel,
				selectedTier: "basic",
				onSelectTier: () => {},
			}),
		);
		assert.ok(basicHtml.includes("<strong>Эконом</strong>"));
		assert.ok(basicHtml.includes('aria-selected="true"'));
		assert.ok(basicHtml.includes("pc-tier-details-box"));

		const basePlan = DEMO_PATIENT_CABINET.treatmentPlans[0];
		assert.ok(basePlan);
		const nullData = {
			...DEMO_PATIENT_CABINET,
			threeTierModel: unselectedModel,
			treatmentPlans: [
				{
					...basePlan,
					titleRu: "Исходный план врача",
					totalCostRub: 111000,
					stages: [
						{
							id: "st-base-only",
							orderIndex: 1,
							titleRu: "Первичная санация",
							categoryRu: "Терапия" as const,
							teethFdi: ["1.6"],
							costRub: 111000,
							status: "planned" as const,
							procedures: ["Осмотр и пломба"],
						},
					],
				},
			],
		};
		const tabHtml = renderToStaticMarkup(
			React.createElement(TreatmentPlanTab, {
				data: nullData,
				dentalPassport: generatePatientDentalPassport(nullData),
				onPayStageWithSbp: () => {},
				onBookAppointment: () => {},
			}),
		);
		assert.ok(tabHtml.includes("Не выбран"), "TreatmentPlanTab must show 'Не выбран' when selectedTier is null");
		for (const tierTestId of ["btn-tier-basic", "btn-tier-standard", "btn-tier-premium"]) {
			const match = tabHtml.match(new RegExp(`<button[^>]*data-testid="${tierTestId}"[^>]*>`));
			assert.ok(match, `Tier button ${tierTestId} must render`);
			assert.ok(
				match[0].includes('aria-selected="false"'),
				`Tier button ${tierTestId} must not be pre-selected when selectedTier is null`,
			);
		}
		assert.ok(tabHtml.includes("Первичная санация"), "Tab must render basePlan stages instead of standard tier");
		assert.equal(
			tabHtml.includes("Навигационная имплантация"),
			false,
			"Must not silently substitute standard tier stages when selectedTier is null",
		);
	});

	it("2. BookingMainFlow, BookingDoctorsSection, and BookingSuccessConfirmation forward countryCode for DE and KZ", () => {
		const deMainHtml = renderToStaticMarkup(
			React.createElement(BookingMainFlow, {
				state: makeMockBookingState({
					countryCode: "DE",
					activeDoctors: [],
					doctorsError: "Не удалось загрузить расписание",
					slotError: "Свободное время временно недоступно",
					selectedBranch: {
						id: "de-1",
						name: "Praxis Mitte",
						address: "Torstraße 1",
						phone: "030 1234567",
						workHours: "09:00–18:00",
						isMain: true,
					},
				}),
			}),
		);
		assert.equal(
			(deMainHtml.match(/href="tel:\+49301234567"/g) ?? []).length,
			2,
			"Both BookingDoctorsSection and BookingSlotsErrorFallback must emit tel:+49301234567 for DE",
		);

		const kzMainHtml = renderToStaticMarkup(
			React.createElement(BookingMainFlow, {
				state: makeMockBookingState({
					countryCode: "KZ",
					activeDoctors: [],
					doctorsError: "Не удалось загрузить расписание",
					slotError: "Свободное время временно недоступно",
					selectedBranch: {
						id: "kz-1",
						name: "Clinic Almaty",
						address: "Dostyk 10",
						phone: "8 701 123 45 67",
						workHours: "09:00–18:00",
						isMain: true,
					},
				}),
			}),
		);
		assert.equal(
			(kzMainHtml.match(/href="tel:\+77011234567"/g) ?? []).length,
			2,
			"Both BookingDoctorsSection and BookingSlotsErrorFallback must emit tel:+77011234567 for KZ",
		);

		const doctorsEmptyDeHtml = renderToStaticMarkup(
			React.createElement(BookingDoctorsSection, {
				isSoloDoctor: false,
				selectedDoctor: null,
				activeDoctors: [],
				selectedDoctorId: null,
				onSelectDoctorId: () => {},
				clinicPhone: "030 1234567",
				countryCode: "DE",
			}),
		);
		assert.ok(doctorsEmptyDeHtml.includes('href="tel:+49301234567"'));

		const deConfirmHtml = renderToStaticMarkup(
			React.createElement(BookingSuccessConfirmation, {
				confirmationData: null,
				selectedDate: "2027-01-15",
				selectedSlot: null,
				selectedDoctor: SAMPLE_DOCTORS[0] ?? null,
				selectedBranch: {
					id: "de-1",
					name: "Praxis Mitte",
					address: "Torstraße 1",
					phone: "+49301234567",
					workHours: "09:00–18:00",
					isMain: true,
				},
				patientName: "Max Mustermann",
				patientPhone: "+49301234567",
				onReset: () => {},
				countryCode: "DE",
			}),
		);
		assert.equal(
			deConfirmHtml.includes("yandex.ru/maps"),
			false,
			"BookingSuccessConfirmation must propagate countryCode='DE' so Yandex Maps does not leak",
		);

		const ruConfirmHtml = renderToStaticMarkup(
			React.createElement(BookingSuccessConfirmation, {
				confirmationData: null,
				selectedDate: "2027-01-15",
				selectedSlot: null,
				selectedDoctor: SAMPLE_DOCTORS[0] ?? null,
				selectedBranch: {
					id: "ru-1",
					name: "Клиника Центр",
					address: "Тверская 1",
					phone: "+79991234567",
					workHours: "09:00–20:00",
					isMain: true,
				},
				patientName: "Иван Петров",
				patientPhone: "+79991234567",
				onReset: () => {},
				countryCode: "RU",
			}),
		);
		assert.ok(
			ruConfirmHtml.includes("yandex.ru/maps"),
			"BookingSuccessConfirmation must propagate countryCode='RU' for RU clinic maps link",
		);
	});

	it("3. formatPhoneInputForLocale preserves DE/UZ/AE/KZ numbers and foreign expat numbers in RU clinics", async () => {
		assert.equal(formatPhoneInputForLocale("+49 30 123456", "DE"), "+4930123456");
		assert.equal(formatPhoneInputForLocale("+49 151 ", "DE"), "+49 151 ");
		assert.equal(formatPhoneInputForLocale("01512345678", "DE"), "+491512345678");
		assert.equal(formatPhoneInputForLocale("0151 ", "DE"), "0151 ");

		assert.equal(formatPhoneInputForLocale("+998 90 123 45 67", "UZ"), "+998901234567");
		assert.equal(formatPhoneInputForLocale("901234567", "UZ"), "+998901234567");
		assert.equal(formatPhoneInputForLocale("+998 90 ", "UZ"), "+998 90 ");

		assert.equal(formatPhoneInputForLocale("+971 50 123 4567", "AE"), "+971501234567");
		assert.equal(formatPhoneInputForLocale("0501234567", "AE"), "+971501234567");

		assert.equal(formatPhoneInputForLocale("+1 415 555 2671", "US"), "+1 (415) 555-2671");
		assert.equal(formatPhoneInputForLocale("+1 415 555 2671", "RU"), "+1 (415) 555-2671");
		assert.equal(formatPhoneInputForLocale("0049301234567", "RU"), "+49301234567");
		assert.equal(formatPhoneInputForLocale("0049301234567", "DE"), "+49301234567");
		assert.equal(formatPhoneInputForLocale("87011234567", "DE"), "+4987011234567");
		assert.equal(formatPhoneInputForLocale("123", "DE"), "123");

		assert.equal(formatPhoneInputForLocale("+77011234567", "KZ"), "+7 (701) 123-45-67");
		assert.equal(formatPhoneInputForLocale("7011234567", "KZ"), "+7 (701) 123-45-67");
		assert.equal(formatPhoneInputForLocale("87011234567", "KZ"), "+7 (701) 123-45-67");

		assert.equal(isValidPhoneForLocale("+49 30 1234567", "DE"), true);
		assert.equal(isValidPhoneForLocale("+49 30 1234567", "RU"), true);
		assert.equal(isValidPhoneForLocale("0049301234567", "RU"), true);
		assert.equal(isValidPhoneForLocale("+998 90 123 45 67", "UZ"), true);
		assert.equal(isValidPhoneForLocale("+971 50 123 4567", "AE"), true);
		assert.equal(isValidPhoneForLocale("+1 415 555 2671", "US"), true);
		assert.equal(isValidPhoneForLocale("+77011234567", "KZ"), true);
		assert.equal(isValidPhoneForLocale("87011234567", "KZ"), true);
		assert.equal(isValidPhoneForLocale("87011234567", "US"), false);
		assert.equal(isValidPhoneForLocale("123", "DE"), false);
		assert.equal(isValidPhoneForLocale("+7 (999) 123-45-6", "RU"), false);

		assert.equal(
			validatePublicBookingForm({
				patientName: "Max Mustermann",
				patientPhone: "+49 30 1234567",
				hasAgreedToPrivacy: true,
				countryCode: "DE",
			}).ok,
			true,
		);
		assert.equal(
			validatePublicBookingForm({
				patientName: "Azizbek",
				patientPhone: "+998 90 123 45 67",
				hasAgreedToPrivacy: true,
				countryCode: "UZ",
			}).ok,
			true,
		);
		assert.equal(
			validatePublicBookingForm({
				patientName: "Omar",
				patientPhone: "+971 50 123 4567",
				hasAgreedToPrivacy: true,
				countryCode: "AE",
			}).ok,
			true,
		);
		assert.equal(
			validatePublicBookingForm({
				patientName: "John",
				patientPhone: "+1 415 555 2671",
				hasAgreedToPrivacy: true,
				countryCode: "US",
			}).ok,
			true,
		);
		assert.equal(
			validatePublicBookingForm({
				patientName: "Aidos",
				patientPhone: "+77011234567",
				hasAgreedToPrivacy: true,
				countryCode: "KZ",
			}).ok,
			true,
		);
		assert.equal(
			validatePublicBookingForm({
				patientName: "Hans Expat",
				patientPhone: "0049301234567",
				hasAgreedToPrivacy: true,
				countryCode: "RU",
			}).ok,
			true,
		);
		const invalidDe = validatePublicBookingForm({
			patientName: "Max",
			patientPhone: "123",
			hasAgreedToPrivacy: true,
			countryCode: "DE",
		});
		assert.equal(invalidDe.ok, false);
		if (!invalidDe.ok) {
			assert.equal(invalidDe.message.includes("11 цифр"), false);
		}

		assert.equal(formatPhoneInputForLocale("89123456789", "RU"), "+7 (912) 345-67-89");
		assert.equal(formatPhoneInputForLocale("79", "RU"), "+7 (9");
		assert.equal(formatPhoneInputForLocale("+", "RU"), "+");
		assert.equal(formatPhoneInputForLocale("+49 30 123456", "RU"), "+4930123456");
		assert.equal(formatPhoneInputForLocale("+998 90 1234567", "RU"), "+998901234567");
		assert.equal(formatPhoneInputForLocale("+971 50 1234567", "RU"), "+971501234567");

		assert.equal(formatPhoneInputForLocale("", "DE"), "");
		assert.equal(formatPhoneInputForLocale("   ", "RU"), "");

		const deStore = createI18nStore({ countryCode: "DE", staffUiLocale: "ru-RU" });
		const birthRowHtml = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: deStore, syncDocumentDir: false },
				React.createElement(PatientPhoneBirthRow, {
					effectivePhone: "+49 30 123456",
					onPhoneChange: () => {},
					effectiveBirthDate: "",
					onBirthDateChange: () => {},
					isChild: false,
					onToggleChild: () => {},
					fieldRequirements: DEFAULT_PATIENT_FIELD_REQUIREMENTS,
				}),
			),
		);
		assert.ok(birthRowHtml.includes('placeholder="+4915123456789"'));
		assert.ok(birthRowHtml.includes('value="+49 30 123456"'));

		const onlyRowHtml = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: deStore, syncDocumentDir: false },
				React.createElement(PatientPhoneOnlyRow, {
					effectivePhone: "+998 90 1234567",
					onPhoneChange: () => {},
					fieldRequirements: DEFAULT_PATIENT_FIELD_REQUIREMENTS,
				}),
			),
		);
		assert.ok(onlyRowHtml.includes('placeholder="+4915123456789"'));
		assert.ok(onlyRowHtml.includes('value="+998 90 1234567"'));

		const prevCountry = activeStaffUiLocaleState.countryCode;
		const prevStorePhone = usePatientStore.getState().newPatientPhone;
		let capturedPhone: string | null = null;
		activeStaffUiLocaleState.countryCode = "DE";
		try {
			await executePatientCreate({
				isPatientCreating: false,
				newPatientName: "Hans Müller",
				newPatientPhone: " +49 30 123456 ",
				advertisingSource: "",
				isEmergencyOrPrimary: false,
				isSomaticNorm: true,
				isChild: false,
				parentRole: "",
				parentName: "",
				parentPhone: "",
				createPatient: async () => null,
				onClose: () => {},
				setDuplicateConflict: () => {},
				validationResult: {},
				setNewPatientName: () => {},
				setNewPatientPhone: (phone) => {
					capturedPhone = phone;
				},
			});
		} finally {
			activeStaffUiLocaleState.countryCode = prevCountry;
			usePatientStore.getState().setNewPatientPhone(prevStorePhone);
		}
		assert.equal(capturedPhone, "+4930123456");
	});

	it("4. Tax certificate print HTML uses proper Russian 'ё' spelling", () => {
		const html = buildTaxCertificateHtml(
			{
				certificateNumber: "СН-2026-1",
				taxYear: "2026",
				payerPatientId: "pat-1",
				payerFullName: "Иванов Пётр",
				patientId: "pat-1",
				patientFullName: "Иванов Пётр",
				kinshipCode: "self",
				kinshipNameRu: "Пациент",
				code01AmountRub: 10000,
				code02AmountRub: 0,
				grandTotalRub: 10000,
				estimated13PercentRefundRub: 1300,
				xmlPayload: "<xml/>",
				xmlFileName: "cert.xml",
			},
			{ currencyCode: "RUB", locale: "ru-RU", timezone: "Europe/Moscow" },
			"2026-12-20T12:00:00.000Z",
		);
		assert.ok(html.includes("Расчётный налоговый вычет 13% к возврату"));
		assert.ok(html.includes("строгой отчётности"));
		assert.equal(html.includes("Расчетный налоговый вычет"), false);
		assert.equal(html.includes("строгой отчетности"), false);
	});

	it("5. MobileShiftSectionTabs renders neutral 'Аренда' across all 7 locales without 'Субаренда' / 'Sublease'", () => {
		const ruStore = createI18nStore({
			countryCode: "RU",
			staffUiLocale: "ru-RU",
			initialDictionaries: { "ru-RU": { nav: ruRuNav } },
		});
		const html = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: ruStore, syncDocumentDir: false },
				React.createElement(MobileShiftSectionTabs, {
					mobileSection: "queue",
					onSelectSection: () => {},
					totalAppointmentsCount: 3,
					rentalNetProfitRub: 12000,
				}),
			),
		);
		assert.ok(html.includes("Аренда ("));
		assert.equal(html.includes("Субаренда"), false);
		assert.equal(ruRuNav.shiftMobileTabRental, "Аренда ({amount})");
		assert.equal(deDeNav.shiftMobileTabRental, "Miete ({amount})");
		assert.equal(enUsNav.shiftMobileTabRental, "Rental ({amount})");
		assert.equal(esEsNav.shiftMobileTabRental, "Alquiler ({amount})");
		assert.equal(kkKzNav.shiftMobileTabRental, "Жалдау ({amount})");
		assert.ok(arAeNav.shiftMobileTabRental.includes("{amount}"));
		assert.ok(uzLatnUzNav.shiftMobileTabRental.includes("{amount}"));
	});
});
