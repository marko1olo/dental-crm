/**
 * scheduleTestFixtures.ts — Typed test fixture builders for schedule unit/integration tests.
 * Eliminates `as any` and `as unknown as` casts across schedule tests while preserving
 * strict `@dental/shared` Zod-inferred schemas (`exactOptionalPropertyTypes: true`).
 */

import { createRef } from "react";
import {
	patientAdministrativeProfileSchema,
	type Appointment,
	type Chair,
	type ClinicProfile,
	type ClinicSettings,
	type Dashboard,
	type Invoice,
	type Patient,
	type PatientAdministrativeProfile,
	type StaffMember,
	type Visit,
} from "@dental/shared";
import type { AppLogicContextType } from "../../../contexts/AppLogicContext";
import type { UseQuickBookingSubmitParams } from "../QuickBookingDrawerTypes";
import type { useQuickBookingPatientSearch } from "../useQuickBookingPatientSearch";

export const TEST_ORG_ID = "00000000-0000-4000-8000-000000000001";
export const TEST_VISIT_ID = "00000000-0000-4000-8000-000000000099";

export interface TestClinicProfileOverrides extends Partial<ClinicProfile> {
	readonly name?: string | undefined;
	readonly clinicMode?: string | undefined;
}

export interface TestClinicSettingsOverrides {
	readonly profile?: TestClinicProfileOverrides | undefined;
	readonly staff?: TestStaffOverrides[] | StaffMember[] | undefined;
	readonly chairs?: TestChairOverrides[] | Chair[] | undefined;
	readonly integrationPresets?: ClinicSettings["integrationPresets"] | undefined;
	readonly workspaceProfiles?: ClinicSettings["workspaceProfiles"] | undefined;
	readonly roleAccessPolicies?: ClinicSettings["roleAccessPolicies"] | undefined;
	readonly modeHints?: ClinicSettings["modeHints"] | undefined;
	readonly soloDoctorMode?: boolean | undefined;
}

export interface TestStaffOverrides extends Partial<StaffMember> {
	readonly specialty?: string | undefined;
}

export interface TestChairOverrides extends Partial<Chair> {
	readonly roomNumber?: string | undefined;
}

export interface TestPatientOverrides extends Partial<Omit<Patient, "administrativeProfile">> {
	readonly administrativeProfile?: Partial<PatientAdministrativeProfile> | null | undefined;
	readonly telegramUsername?: string | null | undefined;
	readonly cardNumber?: string | undefined;
	readonly balance?: number | undefined;
	readonly contractSigned?: boolean | undefined;
	readonly hasInformedConsent?: boolean | undefined;
	readonly hasInstallment?: boolean | undefined;
	readonly insurancePolicy?: string | undefined;
	readonly hasXrays?: boolean | undefined;
	readonly discountPercent?: number | undefined;
}

export interface TestAppointmentOverrides extends Partial<Appointment> {
	readonly notes?: string | undefined;
	readonly actualStartTime?: string | undefined;
	readonly teeth?: unknown;
	readonly tooth?: unknown;
	readonly toothNumber?: number | undefined;
	readonly doctorId?: string | undefined;
	readonly durationMinutes?: number | undefined;
	readonly isEmergency?: boolean | undefined;
	readonly labOrderId?: string | null | undefined;
	readonly treatmentPlanId?: string | null | undefined;
	readonly whatsappConfirmed?: boolean | undefined;
}

export interface TestActiveVisitOverrides extends Partial<Visit> {
	readonly doctorId?: string | undefined;
}

export interface TestDashboardOverrides
	extends Partial<Omit<Dashboard, "clinicSettings" | "activeVisit" | "patients" | "appointments">> {
	readonly clinicSettings?: TestClinicSettingsOverrides | undefined;
	readonly activeVisit?: TestActiveVisitOverrides | null | undefined;
	readonly patients?: TestPatientOverrides[] | Patient[] | undefined;
	readonly appointments?: TestAppointmentOverrides[] | Appointment[] | undefined;
	readonly staff?: TestStaffOverrides[] | StaffMember[] | undefined;
	readonly doctors?: TestStaffOverrides[] | StaffMember[] | undefined;
	readonly activeChairsCount?: number | undefined;
}

export function createTestClinicProfile(
	overrides: TestClinicProfileOverrides = {},
): ClinicProfile {
	return {
		organizationId: TEST_ORG_ID,
		clinicName: "Клиника ДЕНТЕ",
		legalName: null,
		inn: null,
		address: null,
		phone: null,
		medicalLicenseIssuedAt: null,
		mode: "small_clinic",
		timezone: "Europe/Moscow",
		defaultVisitMinutes: 30,
		scheduleDefaults: {
			workdayStart: "09:00",
			workdayEnd: "21:00",
			slotStepMinutes: 30,
			bufferMinutes: 0,
			allowOverbooking: true,
			requireAssistantForBooking: false,
		},
		networkEnabled: false,
		egiszEnabled: false,
		updatedAt: "2026-01-01T00:00:00.000Z",
		...overrides,
	};
}

export function createTestStaffMember(
	overrides: TestStaffOverrides = {},
): StaffMember {
	return {
		id: "doc-1",
		organizationId: TEST_ORG_ID,
		fullName: "Д-р Иванов И.И.",
		role: "doctor",
		specialties: ["therapist"],
		phone: null,
		email: null,
		active: true,
		canSignMedicalRecords: true,
		canManageMoney: false,
		canManageImports: false,
		color: "#0d9488",
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		...overrides,
	};
}

export function createTestChair(
	overrides: TestChairOverrides = {},
): Chair {
	return {
		id: "chair-1",
		organizationId: TEST_ORG_ID,
		name: "Кабинет 1",
		room: "1",
		color: "#0d9488",
		specialization: "therapist",
		active: true,
		hasXraySensor: false,
		hasMicroscope: false,
		hasSurgeryKit: false,
		notes: null,
		...overrides,
	};
}

export function createTestClinicSettings(
	overrides: TestClinicSettingsOverrides = {},
): ClinicSettings {
	const {
		profile,
		staff,
		chairs,
		integrationPresets,
		workspaceProfiles,
		roleAccessPolicies,
		modeHints,
		soloDoctorMode,
	} = overrides;
	return {
		profile: createTestClinicProfile(profile),
		staff: (staff ?? []).map((member) => createTestStaffMember(member)),
		chairs: (chairs ?? []).map((chair) => createTestChair(chair)),
		integrationPresets: integrationPresets ?? [],
		workspaceProfiles: workspaceProfiles ?? [],
		roleAccessPolicies: roleAccessPolicies ?? [],
		modeHints: modeHints ?? [],
		...(soloDoctorMode !== undefined ? { soloDoctorMode } : {}),
	};
}

export function createTestAdministrativeProfile(
	overrides: Partial<PatientAdministrativeProfile> = {},
): PatientAdministrativeProfile {
	return patientAdministrativeProfileSchema.parse(overrides);
}

export function createTestPatient(
	overrides: TestPatientOverrides = {},
): Patient {
	const { administrativeProfile, ...rest } = overrides;
	const balanceRub = overrides.balanceRub ?? 0;
	const balanceKopecks = overrides.balanceKopecks ?? Math.round(balanceRub * 100);
	const resolvedAdminProfile =
		administrativeProfile === undefined || administrativeProfile === null
			? null
			: createTestAdministrativeProfile(administrativeProfile);
	return {
		id: "pat-1",
		organizationId: TEST_ORG_ID,
		status: "active",
		fullName: "Иванов Иван Иванович",
		birthDate: "1990-01-01",
		gender: null,
		phone: "+7 999 000-00-00",
		email: null,
		notes: null,
		balanceRub,
		balanceKopecks,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		...rest,
		administrativeProfile: resolvedAdminProfile,
	};
}

export function createTestAppointment(
	overrides: TestAppointmentOverrides = {},
): Appointment {
	return {
		id: "appt-1",
		organizationId: TEST_ORG_ID,
		patientId: "pat-1",
		doctorUserId: "doc-1",
		chairId: "chair-1",
		assistantUserId: null,
		status: "planned",
		startsAt: "2026-08-20T10:00:00.000Z",
		endsAt: "2026-08-20T10:30:00.000Z",
		reason: "Консультация",
		comment: null,
		...overrides,
	};
}

export function createTestVisit(
	overrides: TestActiveVisitOverrides = {},
): Visit {
	return {
		id: TEST_VISIT_ID,
		organizationId: TEST_ORG_ID,
		patientId: "pat-1",
		appointmentId: "appt-1",
		status: "draft",
		revision: 1,
		complaint: null,
		anamnesis: null,
		objectiveStatus: null,
		diagnosis: null,
		treatmentPlan: null,
		doctorSummary: null,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		...overrides,
	};
}

export function createTestDashboard(
	overrides: TestDashboardOverrides = {},
): Dashboard {
	const {
		clinicSettings,
		activeVisit,
		patients,
		appointments,
		staff,
		doctors,
		activeChairsCount,
		...rest
	} = overrides;
	const resolvedClinicSettings = createTestClinicSettings(clinicSettings);
	const resolvedProfile = resolvedClinicSettings.profile;
	return {
		clinicName: resolvedProfile.clinicName,
		todayIso: "2026-08-20",
		clinicSettings: resolvedClinicSettings,
		shiftIntelligence: {
			modeFit: {
				mode: resolvedProfile.mode,
				title: "Клиника",
				fitScore: 100,
				blockers: [],
				upgrades: [],
				lowFrictionNextStep: "Готово к приёму",
			},
			doctorLoads: [],
			assistantLoads: [],
			chairLoads: [],
			roleQueues: [],
			scheduleWarnings: [],
		},
		patients: (patients ?? []).map((p) => createTestPatient(p)),
		patientInsights: [],
		recommendedActions: [],
		appointments: (appointments ?? []).map((a) => createTestAppointment(a)),
		appointmentReadiness: [],
		scheduleSuggestions: [],
		activeVisit: activeVisit ? createTestVisit(activeVisit) : null,
		visitCloseChecklist: {
			visitId: TEST_VISIT_ID,
			readyToSign: true,
			score: 100,
			nextAction: "Готово",
			blockingItems: 0,
			items: [],
		},
		documents: [],
		imagingStudies: [],
		protocolTemplates: [],
		serviceCatalog: [],
		treatmentPlanItems: [],
		treatmentPlanScenarios: [],
		clinicalRules: [],
		clinicalRuleEvaluations: [],
		clinicalRuleSummary: {
			activeRules: 0,
			evaluatedRules: 0,
			unresolved: 0,
			blockers: 0,
			warnings: 0,
			requiredServices: 0,
			coveredRules: 0,
		},
		payments: [],
		billingSummary: {
			totalPlannedRub: 0,
			totalDiscountRub: 0,
			totalPaidRub: 0,
			totalDueRub: 0,
			taxDeductionEligibleRub: 0,
			draftDocumentAmountRub: 0,
			openTreatmentItems: 0,
			unpaidDocuments: 0,
		},
		communicationTemplates: [],
		communicationTasks: [],
		communicationEvents: [],
		communicationSummary: {
			openTasks: 0,
			urgentTasks: 0,
			dueToday: 0,
			overdue: 0,
			completedToday: 0,
			appointmentConfirmations: 0,
			paymentReminders: 0,
			postVisitInstructions: 0,
		},
		importBatches: [],
		speechProviders: [],
		auditEvents: [],
		complianceWarnings: [],
		...rest,
		...(staff !== undefined ? { staff: staff.map((s) => createTestStaffMember(s)) } : {}),
		...(doctors !== undefined ? { doctors: doctors.map((d) => createTestStaffMember(d)) } : {}),
		...(activeChairsCount !== undefined ? { activeChairsCount } : {}),
	};
}

export function createTestInvoice(
	overrides: Partial<Invoice> = {},
): Invoice {
	return {
		id: "inv-1",
		organizationId: TEST_ORG_ID,
		patientId: "pat-1",
		visitId: null,
		status: "issued",
		totalAmountRub: 0,
		paidAmountRub: 0,
		items: [],
		createdAt: "2026-01-01T00:00:00.000Z",
		...overrides,
	};
}

export function createTestQuickBookingPatientSearch(
	overrides: Partial<ReturnType<typeof useQuickBookingPatientSearch>> = {},
): ReturnType<typeof useQuickBookingPatientSearch> {
	return {
		selectedPatient: null,
		setSelectedPatient: () => {},
		patientId: "",
		setPatientId: () => {},
		searchQuery: "",
		setSearchQuery: () => {},
		isTypeaheadOpen: false,
		setIsTypeaheadOpen: () => {},
		highlightedIndex: 0,
		setHighlightedIndex: () => {},
		showInlineNewPatient: false,
		setShowInlineNewPatient: () => {},
		newPatientFullName: "",
		setNewPatientFullName: () => {},
		newPatientPhone: "",
		setNewPatientPhone: () => {},
		newPatientBirthDate: "",
		setNewPatientBirthDate: () => {},
		isCreatingPatient: false,
		setIsCreatingPatient: () => {},
		potentialDuplicates: [],
		setPotentialDuplicates: () => {},
		searchInputRef: createRef<HTMLInputElement>(),
		newPatientFullNameInputRef: createRef<HTMLInputElement>(),
		focusTimerRef: { current: null },
		searchResults: [],
		selectPatient: () => {},
		patientReliability: null,
		hasActivePatientVisit: false,
		handleCreateInlinePatient: async () => {},
		onQuickCreatePatient: undefined,
		...overrides,
	};
}

export function createTestQuickBookingSubmitParams(
	overrides: Partial<UseQuickBookingSubmitParams> = {},
): UseQuickBookingSubmitParams {
	return {
		patientSearch: createTestQuickBookingPatientSearch(),
		appointmentType: "primary",
		doctorUserId: "doc-1",
		dutyDoctorId: null,
		doctors: [{ id: "doc-1", fullName: "Д-р Иванов И.И." }],
		dutyDoc: null,
		chairId: "chair-1",
		chairs: [createTestChair({ id: "chair-1", name: "Кабинет 1" })],
		currentChair: { id: "chair-1", name: "Кабинет 1" },
		assistantUserId: null,
		startsAtLocal: "2026-11-06T10:00",
		durationMinutes: 30,
		reason: "Консультация",
		comment: "",
		status: "planned",
		isSoloClinic: false,
		collision: {
			hasCollision: false,
			hasDoubleBooking: false,
			doctorBusy: false,
			chairBusy: false,
			assistantBusy: false,
			conflictingAppt: null,
			suggestedSlots: [],
			isTimeBlocked: false,
			maintenanceConflict: null,
			labCollision: null,
		},
		setSlotConflict: () => {},
		setSubmitError: () => {},
		initialSlot: null,
		isEditing: false,
		editingAppointmentId: null,
		dashboard: null,
		setDashboard: undefined,
		loadDashboard: undefined,
		onAppointmentCreated: undefined,
		onAppointmentUpdated: undefined,
		onClose: () => {},
		fromLocal: (local: string) => local,
		...overrides,
	};
}

export function createTestAppContext(
	overrides: Partial<AppLogicContextType> = {},
): Partial<AppLogicContextType> {
	return {
		dashboard: createTestDashboard(),
		...overrides,
	};
}

export function createTestJsonResponse(
	body: unknown,
	status = 200,
): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

export function createTestMockFetch(
	handler: (url: string, init?: RequestInit) => Promise<Response> | Response,
): typeof fetch {
	return Object.assign(
		async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			return handler(url, init);
		},
		{ preconnect: () => {} },
	);
}
