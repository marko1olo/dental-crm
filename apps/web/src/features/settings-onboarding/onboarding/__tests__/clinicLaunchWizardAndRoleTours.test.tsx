import {
	loadOnboardingDismissalState,
	saveOnboardingDismissed,
} from "../../../../utils/AuthOnboardingHelpers";
import { hydrateStoresFromBootstrap } from "../../../../lib/query/useClinicBootstrapQuery";
import {
	loadUiPreferences,
	saveUiPreferences,
} from "../../../../utils/preferencesUtils";
/**
 * clinicLaunchWizardAndRoleTours.test.tsx
 * DENTE Dental CRM — 6G comprehensive verification for Wave S2-B:
 * - Screen 0 AI prompt parser + POST /api/onboarding/v2/ai-preview + editable preview
 * - Step 1 INN lookup (POST /api/settings/v2/clinic-public-lookup) + timezone inference
 * - Step 2 inline ruble->kopecks pricelist editing without kopeck leaks or 804н/043/у/1 клик slang
 * - ProgressiveSetupChecklistWidget role-based 0px hiding & sidebar/settings rendering
 * - RoleWelcomeSheet across all 12+ roles + sandbox activation
 * - TrainingSandboxBanner isolated patient card & 2-step inline purge without window.confirm
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	bootstrapResponseSchema,
	rublesToKopecks,
	type BootstrapResponse,
	type OnboardingV2ChecklistResponse,
} from "@dental/shared";
import {
	ClinicLaunchStep1Profile,
	ClinicLaunchStep2Services,
	ClinicLaunchWizardForkScreen,
	ProgressiveSetupChecklistWidget,
	RoleWelcomeSheet,
	TrainingSandboxBanner,
	buildInitialEditableServices,
	createTrainingSandboxV2,
	deleteTrainingSandboxV2,
	inferRussianTimezoneFromClinicRequisites,
	lookupClinicByInnOrQueryV2,
	parseClinicLaunchPrompt,
	previewOnboardingAiSetupV2,
	resolveRoleWelcomeProfile,
} from "../index";

function renderWithQuery(node: React.ReactElement): string {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	return renderToStaticMarkup(
		React.createElement(QueryClientProvider, { client }, node),
	);
}

describe("Wave S2-B: ClinicLaunchWizard, Checklist, RoleWelcomeSheet & TrainingSandbox", () => {
	it("1. AI prompt parser extracts mode, INN, chairs, working hours, specialties & staff", () => {
		const solo = parseClinicLaunchPrompt("Частный кабинет доктора Соколова, 1 кресло, терапия, с 10 до 19");
		assert.equal(solo.mode, "solo_doctor");
		assert.equal(solo.chairsCount, 1);
		assert.equal(solo.workStartHour, 10);
		assert.equal(solo.workEndHour, 19);
		assert.ok(solo.specialties.includes("therapy"));

		const clinic = parseClinicLaunchPrompt(
			"Клиника ДентЛайн в Самаре, ИНН 6316000001, 3 кресла, хирургия и ортодонтия, 2 врача и администратор",
		);
		assert.equal(clinic.mode, "small_clinic");
		assert.equal(clinic.inn, "6316000001");
		assert.equal(clinic.chairsCount, 3);
		assert.ok(clinic.specialties.includes("surgery"));
		assert.ok(clinic.specialties.includes("orthodontics"));
		assert.equal(clinic.staff.filter((s) => s.role === "doctor").length, 2);
		assert.equal(clinic.staff.filter((s) => s.role === "administrator").length, 1);
	});

	it("2. previewOnboardingAiSetupV2 calls POST /api/onboarding/v2/ai-preview and ForkScreen renders preview", async () => {
		const originalFetch = globalThis.fetch;
		const calls: Array<{ url: string; method: string; idempotency: string | null }> = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const hdrs = new Headers(init?.headers);
			calls.push({
				url: typeof input === "string" ? input : input.toString(),
				method: init?.method ?? "GET",
				idempotency: hdrs.get("idempotency-key"),
			});
			return new Response(
				JSON.stringify({
					success: true,
					data: {
						dryRun: true,
						clinicName: "Клиника ДентЛайн",
						timezone: "Europe/Samara",
						chairsCount: 3,
						chairs: ["Кресло 1", "Кресло 2", "Кресло 3"],
						doctorsCount: 2,
						shifts30DaysCount: 60,
						servicesCount: 1,
						services: [
							{
								code: "A01.07.001",
								title: "Первичный осмотр",
								category: "consultation",
								specialty: "therapist",
								basePriceKopecks: 150000,
								durationMinutes: 30,
							},
						],
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		try {
			const parsed = parseClinicLaunchPrompt("Клиника ДентЛайн в Самаре, 3 кресла, 2 врача");
			const preview = await previewOnboardingAiSetupV2(parsed.aiPreviewRequest);
			assert.equal(calls.length, 1);
			assert.equal(calls[0]?.url, "/api/onboarding/v2/ai-preview");
			assert.equal(calls[0]?.method, "POST");
			assert.ok(calls[0]?.idempotency && calls[0].idempotency.length > 10);
			assert.equal(preview.clinicName, "Клиника ДентЛайн");
			assert.equal(preview.chairs.length, 3);

			const forkHtml = renderToStaticMarkup(
				React.createElement(ClinicLaunchWizardForkScreen, {
					aiPromptText: "Клиника ДентЛайн в Самаре, 3 кресла",
					onChangeAiPromptText: () => {},
					onRunAiPreview: () => {},
					isAiPreviewLoading: false,
					aiPreviewError: null,
					aiPreviewResult: preview,
					onEditAiPreviewInWizard: () => {},
					onApplyAiPreview: () => {},
					isApplyingAi: false,
					onStartStepByStep: () => {},
					onOpenOmniMigrator: () => {},
					onQuickInstantStart: () => {},
					isQuickStarting: false,
					detectedLegacyCrmName: null,
				}),
			);
			assert.ok(forkHtml.includes('data-testid="clinic-launch-ai-preview-card"'));
			assert.ok(forkHtml.includes("Клиника ДентЛайн"));
			assert.ok(forkHtml.includes("Применить план"));
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("3. INN lookup calls POST /api/settings/v2/clinic-public-lookup and infers Russian timezones", async () => {
		assert.equal(inferRussianTimezoneFromClinicRequisites("6316000001", ""), "Europe/Samara");
		assert.equal(inferRussianTimezoneFromClinicRequisites("6670000001", ""), "Asia/Yekaterinburg");
		assert.equal(inferRussianTimezoneFromClinicRequisites("2536000001", ""), "Asia/Vladivostok");
		assert.equal(
			inferRussianTimezoneFromClinicRequisites("", "г. Новосибирск, ул. Ленина, 1"),
			"Asia/Krasnoyarsk",
		);

		const originalFetch = globalThis.fetch;
		let capturedUrl = "";
		let capturedMethod = "";
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			capturedUrl = typeof input === "string" ? input : input.toString();
			capturedMethod = init?.method ?? "GET";
			return new Response(
				JSON.stringify({
					success: true,
					data: {
						version: "dental-crm-clinic-public-lookup-v1",
						generatedAt: "2026-12-03T12:00:00.000Z",
						providerStatus: "ready",
						provider: "dadata",
						safeQuery: "6316000001",
						suggestions: [
							{
								source: "dadata",
								confidence: 0.98,
								fields: {
									inn: "6316000001",
									kpp: "631601001",
									ogrn: "1026300000001",
									legalName: "ООО «ДентЛайн»",
									clinicName: "ДентЛайн",
									address: "г. Самара, ул. Московское шоссе, 15",
								},
								warnings: [],
							},
						],
						publicLookupTargets: [],
						warnings: [],
						nextAction: "apply_suggestion",
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		try {
			const lookup = await lookupClinicByInnOrQueryV2({ inn: "6316000001" });
			assert.equal(capturedUrl, "/api/settings/v2/clinic-public-lookup");
			assert.equal(capturedMethod, "POST");
			assert.equal(lookup.suggestions.length, 1);

			const step1Html = renderToStaticMarkup(
				React.createElement(ClinicLaunchStep1Profile, {
					scaleMode: "solo_doctor",
					onChangeScaleMode: () => {},
					profile: {
						name: "ДентЛайн",
						legalName: "ООО «ДентЛайн»",
						inn: "6316000001",
						kpp: "631601001",
						ogrn: "1026300000001",
						phone: "",
						address: "г. Самара",
						timezone: "Europe/Samara",
					},
					onChangeProfile: () => {},
					selectedSpecialties: ["therapy"],
					onToggleSpecialty: () => {},
					onLookupByInn: () => {},
					isLookupLoading: false,
					lookupError: null,
					lookupResponse: lookup,
					onApplyLookupSuggestion: () => {},
				}),
			);
			assert.ok(step1Html.includes('data-testid="clinic-launch-step-1"'));
			assert.ok(step1Html.includes('data-testid="clinic-launch-inn-lookup-btn"'));
			assert.ok(step1Html.includes("ДентЛайн"));
			assert.ok(step1Html.includes("6316000001"));
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("4. Step 2 inline pricelist editor preserves integer *Kopecks and hides forbidden slang/kopeck leaks", () => {
		const services = buildInitialEditableServices(["therapy", "hygiene"]);
		const updated = services.map((svc, idx) =>
			idx === 0 ? { ...svc, basePriceKopecks: rublesToKopecks(2400) } : svc,
		);

		const html = renderToStaticMarkup(
			React.createElement(ClinicLaunchStep2Services, {
				scaleMode: "solo_doctor",
				schedule: {
					workdayStart: "09:00",
					workdayEnd: "20:00",
					workingDays: [1, 2, 3, 4, 5],
					defaultVisitMinutes: 30,
				},
				onChangeSchedule: () => {},
				onToggleWorkingDay: () => {},
				services: updated,
				onToggleService: () => {},
				onUpdateServicePriceKopecks: () => {},
				onSelectAllServices: () => {},
				onDeselectAllServices: () => {},
			}),
		);

		assert.ok(html.includes('data-testid="clinic-launch-step-2"'));
		assert.ok(html.includes('value="2400"'));
		assert.equal(/коп\)/i.test(html), false, "Must NEVER render raw kopecks like (150 000 коп)");
		assert.equal(/804н/i.test(html), false);
		assert.equal(/043\/у/i.test(html), false);
		assert.equal(/1\s*клик/i.test(html), false);
	});

	it("5. ProgressiveSetupChecklistWidget renders 0px for non-managing roles and renders card/pill for managing roles", () => {
		const sampleChecklist: OnboardingV2ChecklistResponse = {
			clinicId: "11111111-1111-4111-8111-111111111111",
			onboardingCompleted: false,
			clinicMode: "small_clinic",
			completionPercent: 40,
			items: [
				{
					key: "profile",
					title: "Профиль клиники",
					completed: true,
					href: "/settings/clinic",
					required: true,
				},
				{
					key: "pricelist",
					title: "Стартовый прейскурант",
					completed: false,
					href: "/settings/pricelist",
					required: true,
				},
			],
		};

		const hiddenRoles = [
			"doctor",
			"assistant",
			"registrar",
			"administrator",
			"accountant",
			"curator",
			"marketer",
			"lab_technician",
			"senior_nurse",
		];
		for (const role of hiddenRoles) {
			const html = renderWithQuery(
				React.createElement(ProgressiveSetupChecklistWidget, {
					role,
					variant: "settings",
					initialChecklist: sampleChecklist,
					forceVisible: true,
				}),
			);
			assert.equal(html, "", `Role ${role} must render 0px empty checklist`);
		}

		const managingRoles = ["owner", "head_doctor", "chief_doctor", "senior_admin", "admin", "manager", "system_admin"];
		for (const role of managingRoles) {
			const settingsHtml = renderWithQuery(
				React.createElement(ProgressiveSetupChecklistWidget, {
					role,
					variant: "settings",
					initialChecklist: sampleChecklist,
					forceVisible: true,
				}),
			);
			assert.ok(
				settingsHtml.includes('data-testid="setup-checklist-settings-widget"'),
				`Role ${role} must render settings checklist widget`,
			);
			assert.ok(settingsHtml.includes("Запуск клиники: 1 из 2"));

			const sidebarHtml = renderWithQuery(
				React.createElement(ProgressiveSetupChecklistWidget, {
					role,
					variant: "sidebar",
					initialChecklist: sampleChecklist,
					forceVisible: true,
				}),
			);
			assert.ok(sidebarHtml.includes('data-testid="setup-checklist-sidebar-pill"'));
			assert.ok(sidebarHtml.includes("Запуск: 1 из 2"));
		}
	});

	it("6. RoleWelcomeSheet covers all 12+ clinic roles cleanly without emojis or slang", () => {
		const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
		const allRoles = [
			"owner",
			"head_doctor",
			"chief_doctor",
			"senior_admin",
			"admin",
			"manager",
			"administrator",
			"registrar",
			"doctor",
			"assistant",
			"accountant",
			"curator",
			"marketer",
			"lab_technician",
			"senior_nurse",
			"system_admin",
		];

		for (const role of allRoles) {
			const profile = resolveRoleWelcomeProfile(role, role === "doctor" ? "clinic" : undefined);
			assert.ok(profile.actions.length >= 3, `Role ${role} must define welcome actions`);

			const html = renderWithQuery(
				React.createElement(RoleWelcomeSheet, {
					open: true,
					onClose: () => {},
					role,
					clinicMode: role === "doctor" ? "clinic" : undefined,
				}),
			);
			assert.ok(html.includes('data-testid="role-welcome-sheet"'));
			assert.ok(html.includes('data-testid="role-welcome-start-tour-btn"'));
			assert.equal(emojiRegex.test(html), false, `RoleWelcomeSheet for ${role} must have 0 emojis`);
			assert.equal(/804н|043\/у|1\s*клик/i.test(html), false);
		}

		const soloProfile = resolveRoleWelcomeProfile("doctor", "solo_doctor");
		assert.equal(soloProfile.trackId, "solo_doctor");
		assert.equal(soloProfile.supportsSandbox, true);
	});

	it("7. TrainingSandboxBanner renders active sandbox controls and exercises POST/DELETE /api/onboarding/v2/training-sandbox", async () => {
		const emptyHtml = renderWithQuery(
			React.createElement(TrainingSandboxBanner, { sandboxPatientIdOverride: null }),
		);
		assert.equal(emptyHtml, "", "Must render 0px when no sandbox patient exists");

		const activeHtml = renderWithQuery(
			React.createElement(TrainingSandboxBanner, { sandboxPatientIdOverride: "pat-sandbox-1" }),
		);
		assert.ok(activeHtml.includes('data-testid="training-sandbox-banner"'));
		assert.ok(activeHtml.includes('data-testid="training-sandbox-open-patient-btn"'));
		assert.ok(activeHtml.includes('data-testid="training-sandbox-purge-btn"'));
		assert.ok(activeHtml.includes("Учебный режим"));

		const originalFetch = globalThis.fetch;
		const methods: string[] = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input.toString();
			const method = init?.method ?? "GET";
			methods.push(`${method} ${url}`);
			if (method === "POST") {
				return new Response(
					JSON.stringify({
						success: true,
						data: {
							active: true,
							patientId: "22222222-2222-4222-8222-222222222222",
							appointmentId: "33333333-3333-4333-8333-333333333333",
							visitId: null,
							treatmentPlanId: null,
							invoiceId: null,
							expiresAt: "2026-12-04T12:00:00.000Z",
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({
					success: true,
					data: {
						cleared: true,
						deletedPatientsCount: 1,
						deletedAppointmentsCount: 1,
						deletedVisitsCount: 0,
						deletedInvoicesCount: 0,
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		try {
			const created = await createTrainingSandboxV2();
			assert.equal(created.patientId, "22222222-2222-4222-8222-222222222222");
			assert.equal(created.active, true);

			const purged = await deleteTrainingSandboxV2();
			assert.equal(purged.cleared, true);
			assert.equal(purged.deletedPatientsCount, 1);

			assert.deepEqual(methods, [
				"POST /api/onboarding/v2/training-sandbox",
				"DELETE /api/onboarding/v2/training-sandbox",
			]);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	/**
	 * ON-4/ON-5 regression harness (F33). Server is the single source of
	 * "onboarding completed"; local keys (UiPreferences + org-scoped dismissal)
	 * are a cache mirror that must reset when the server reports completed.
	 */
	function buildBootstrapResponse(completed: boolean): BootstrapResponse {
		return bootstrapResponseSchema.parse({
			ok: true,
			organization: {
				id: "11111111-1111-4111-8111-111111111111",
				name: "Клиника ДентЛайн",
				legalName: "ООО ДентЛайн",
				inn: null,
				clinicMode: "solo_doctor",
				onboardingCompleted: completed,
				timezone: "Europe/Samara",
				activeClinicId: null,
				activeClinicName: "Клиника ДентЛайн",
			},
			branding: {
				clinicDisplayName: "Клиника ДентЛайн",
				portalAccentHex: null,
				brandLogoUrl: null,
			},
			capabilities: {
				isSoloDoctor: true,
				multiChair: false,
				multiBranch: false,
				hasAssistants: false,
				hasCurators: false,
				hasPayroll: false,
				hasPnl: true,
				requireInnForWalkin: false,
				egiszEnabled: false,
				onlineBookingEnabled: false,
				telephonyEnabled: false,
				familyWalletEnabled: false,
			},
			staff: {
				userId: null,
				fullName: null,
				role: null,
				permissions: [],
				authorityFlags: {
					canSignMedicalRecords: true,
					canManageMoney: true,
					canManageImports: true,
				},
			},
			onboarding: {
				completed,
				myProgressStatus: null,
				trainingSandboxActive: false,
			},
			workstation: null,
			catalogVersions: {
				icd10Catalog: "v1",
				consentTemplates: "v1",
				warrantyPresets: "v1",
				clinicalBundles: "v1",
			},
			serverTimeIso: new Date().toISOString(),
		});
	}

	const MIRROR_ORG_ID = "11111111-1111-4111-8111-111111111111";

	/**
	 * Node has no window/localStorage; the safe-storage facade resolves
	 * window.localStorage when present. A minimal in-memory stub lets the
	 * REAL production write/read paths (saveOnboardingDismissed,
	 * saveUiPreferences, loadOnboardingDismissalState, loadUiPreferences)
	 * run unmocked — the mirror assertions below exercise actual code.
	 */
	const memoryStore = new Map<string, string>();
	const localStorageStub: Storage = {
		get length() {
			return memoryStore.size;
		},
		clear: () => memoryStore.clear(),
		getItem: (k: string) => (memoryStore.has(k) ? (memoryStore.get(k) as string) : null),
		key: (i: number) => (Array.from(memoryStore.keys())[i] ?? null),
		removeItem: (k: string) => void memoryStore.delete(k),
		setItem: (k: string, v: string) => void memoryStore.set(k, String(v)),
	};
	const globalScope = globalThis as unknown as {
		window?: Record<string, unknown>;
		localStorage?: Storage;
	};
	globalScope.window = globalScope.window ?? {};
	globalScope.window.localStorage = localStorageStub;
	globalScope.localStorage = localStorageStub;

	function seedLocalOnboardingMirrorNotDismissed(): void {
		saveOnboardingDismissed(false, new Date().toISOString(), false, MIRROR_ORG_ID);
		const prefs = loadUiPreferences();
		saveUiPreferences({
			...prefs,
			onboardingDismissed: false,
			onboardingDismissedAt: null,
			onboardingDraftMode: false,
		});
	}

	it("8. ON-5: checklist widget hides when ALL items completed even if server flag is not yet set (no eternal widget)", () => {
		const allDoneUnflagged: OnboardingV2ChecklistResponse = {
			clinicId: "11111111-1111-4111-8111-111111111111",
			onboardingCompleted: false,
			clinicMode: "solo_doctor",
			completionPercent: 100,
			items: [
				{ key: "profile", title: "Профиль клиники", completed: true, href: "/settings/clinic", required: true },
				{ key: "pricelist", title: "Стартовый прейскурант", completed: true, href: "/settings/pricelist", required: true },
			],
		};
		const html = renderWithQuery(
			React.createElement(ProgressiveSetupChecklistWidget, {
				role: "owner",
				variant: "settings",
				initialChecklist: allDoneUnflagged,
			}),
		);
		assert.equal(
			html,
			"",
			"Widget must hide when every checklist item is completed, even without onboardingCompleted flag",
		);
	});

	it("9. ON-5: checklist widget hides whenever server reports onboardingCompleted=true, even with incomplete items", () => {
		const flaggedIncomplete: OnboardingV2ChecklistResponse = {
			clinicId: "11111111-1111-4111-8111-111111111111",
			onboardingCompleted: true,
			clinicMode: "solo_doctor",
			completionPercent: 50,
			items: [
				{ key: "profile", title: "Профиль клиники", completed: true, href: "/settings/clinic", required: true },
				{ key: "pricelist", title: "Стартовый прейскурант", completed: false, href: "/settings/pricelist", required: true },
			],
		};
		const html = renderWithQuery(
			React.createElement(ProgressiveSetupChecklistWidget, {
				role: "owner",
				variant: "settings",
				initialChecklist: flaggedIncomplete,
			}),
		);
		assert.equal(
			html,
			"",
			"Server flag onboardingCompleted=true is the single source of completion and must hide the widget",
		);
	});

	it("10. ON-4 device B: bootstrap hydrate with onboarding.completed=true resets the local mirror keys", () => {
		seedLocalOnboardingMirrorNotDismissed();
		assert.equal(loadOnboardingDismissalState(MIRROR_ORG_ID)?.dismissed, false);

		hydrateStoresFromBootstrap(buildBootstrapResponse(true));

		assert.equal(
			loadOnboardingDismissalState(MIRROR_ORG_ID)?.dismissed,
			true,
			"Org-scoped dismissal mirror must reset to dismissed when server reports completed",
		);
		const prefs = loadUiPreferences();
		assert.equal(prefs.onboardingDismissed, true, "UiPreferences mirror must reset to dismissed");
		assert.equal(prefs.onboardingDraftMode, false, "Draft mode must reset when server reports completed");
		assert.ok(
			typeof prefs.onboardingDismissedAt === "string" && prefs.onboardingDismissedAt.length > 0,
			"DismissedAt mirror must be stamped",
		);
	});

	it("11. ON-4: bootstrap hydrate with onboarding.completed=false leaves local mirrors untouched; mirror reset is idempotent", () => {
		seedLocalOnboardingMirrorNotDismissed();

		hydrateStoresFromBootstrap(buildBootstrapResponse(false));

		assert.equal(
			loadOnboardingDismissalState(MIRROR_ORG_ID)?.dismissed,
			false,
			"A not-completed bootstrap must not dismiss local onboarding state",
		);
		assert.equal(loadUiPreferences().onboardingDismissed, false);

		// Idempotency: repeated completion hydrate keeps the same stable mirror outcome.
		hydrateStoresFromBootstrap(buildBootstrapResponse(true));
		hydrateStoresFromBootstrap(buildBootstrapResponse(true));
		assert.equal(loadOnboardingDismissalState(MIRROR_ORG_ID)?.dismissed, true);
		assert.equal(loadUiPreferences().onboardingDismissed, true);
	});
});
