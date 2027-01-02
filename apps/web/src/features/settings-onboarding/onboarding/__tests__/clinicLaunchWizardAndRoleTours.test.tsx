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
import { rublesToKopecks, type OnboardingV2ChecklistResponse } from "@dental/shared";
import { hasDisabledButtonAttr } from "../../../../tests/helpers/htmlButtonAssertions";
import {
	ClinicLaunchStep1Profile,
	ClinicLaunchStep2Services,
	ClinicLaunchSuccessScreen,
	ClinicLaunchWizardForkScreen,
	ProgressiveSetupChecklistWidget,
	RoleWelcomeSheet,
	TrainingSandboxBanner,
	buildClinicLaunchCompletePayload,
	buildClinicLaunchSchedulePayload,
	buildInitialEditableServices,
	buildStarterDocumentsPackageHtml,
	createTrainingSandboxV2,
	deleteTrainingSandboxV2,
	inferRussianTimezoneFromClinicRequisites,
	lookupClinicByInnOrQueryV2,
	parseClinicLaunchPrompt,
	previewOnboardingAiSetupV2,
	resolveRoleWelcomeProfile,
	shouldRedirectQuickStartToSetupInit,
	summarizeClinicRequisitesReadiness,
	toggleSpecialtyPreservingManualServices,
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
		assert.equal(clinic.staff.length, 0, "Unnamed counts must never synthesize phantom staff actors");
		assert.equal(clinic.plannedDoctorsCount, 2);
		assert.equal(clinic.plannedHasAdministrator, true);
		assert.equal(clinic.parsedFromLocalText, true);

		const unnamed = parseClinicLaunchPrompt("3 кресла, терапия, с 9 до 20");
		assert.equal(unnamed.clinicName, "", "Must never fabricate phantom clinic name");
		assert.equal("clinicName" in unnamed.aiPreviewRequest, false, "Empty clinic name must be omitted from preview request");

		const namedStaff = parseClinicLaunchPrompt("Клиника «Улыбка» в Казани, врач Смирнов терапевт, администратор Петрова");
		assert.equal(namedStaff.clinicName, "Улыбка");
		assert.equal(namedStaff.timezone, "Europe/Moscow");
		assert.equal(namedStaff.staff.length, 2);
		assert.equal(namedStaff.staff.some((s) => /Врач-стоматолог 1|Администратор стойки/i.test(s.fullName)), false);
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
		assert.equal(inferRussianTimezoneFromClinicRequisites("1655000001", ""), "Europe/Moscow");
		assert.equal(inferRussianTimezoneFromClinicRequisites("", "г. Казань, ул. Баумана, 10"), "Europe/Moscow");
		assert.equal(inferRussianTimezoneFromClinicRequisites("6316000001", ""), "Europe/Samara");
		assert.equal(inferRussianTimezoneFromClinicRequisites("6670000001", ""), "Asia/Yekaterinburg");
		assert.equal(inferRussianTimezoneFromClinicRequisites("2536000001", ""), "Asia/Vladivostok");
		assert.equal(inferRussianTimezoneFromClinicRequisites("5401000001", ""), "Asia/Novosibirsk");
		assert.equal(inferRussianTimezoneFromClinicRequisites("7017000001", ""), "Asia/Tomsk");
		assert.equal(
			inferRussianTimezoneFromClinicRequisites("", "г. Новосибирск, ул. Ленина, 1"),
			"Asia/Novosibirsk",
		);
		assert.equal(
			inferRussianTimezoneFromClinicRequisites("", "г. Томск, пр. Ленина, 10"),
			"Asia/Tomsk",
		);
		assert.equal(parseClinicLaunchPrompt("Клиника в Казани, 2 кресла").timezone, "Europe/Moscow");
		assert.equal(parseClinicLaunchPrompt("Клиника в Новосибирске, 2 кресла").timezone, "Asia/Novosibirsk");
		assert.equal(parseClinicLaunchPrompt("Клиника в Томске, 2 кресла").timezone, "Asia/Tomsk");
		assert.equal(parseClinicLaunchPrompt("Клиника в Калининграде, 1 кресло").timezone, "Europe/Kaliningrad");
		assert.equal(parseClinicLaunchPrompt("Клиника в Сочи, 1 кресло").timezone, "Europe/Moscow");
		assert.equal(parseClinicLaunchPrompt("Клиника в Уфе, 1 кресло").timezone, "Asia/Yekaterinburg");
		assert.equal(parseClinicLaunchPrompt("Клиника в Омске, 1 кресло").timezone, "Asia/Omsk");
		assert.equal(parseClinicLaunchPrompt("Клиника в Красноярске, 1 кресло").timezone, "Asia/Krasnoyarsk");
		assert.equal(parseClinicLaunchPrompt("Клиника в Иркутске, 1 кресло").timezone, "Asia/Irkutsk");
		assert.equal(parseClinicLaunchPrompt("Клиника в Якутске, 1 кресло").timezone, "Asia/Yakutsk");
		assert.equal(parseClinicLaunchPrompt("Клиника в Хабаровске, 1 кресло").timezone, "Asia/Vladivostok");
		assert.equal(parseClinicLaunchPrompt("Клиника в Магадане, 1 кресло").timezone, "Asia/Magadan");
		assert.equal(parseClinicLaunchPrompt("Клиника на Камчатке, 1 кресло").timezone, "Asia/Kamchatka");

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
		assert.equal(html.includes('type="time"'), false, "ClinicLaunchStep2Services must use 24h DenteSelect instead of native type=time");
		assert.equal(/коп\)/i.test(html), false, "Must NEVER render raw kopecks like (150 000 коп)");
		assert.equal(/804н/i.test(html), false);
		assert.equal(/043\/у/i.test(html), false);
		assert.equal(/1\s*клик/i.test(html), false);

		// Verify custom non-half-hour schedule time (08:15 / 14:45) is preserved in 24h DenteSelect
		const customTimeHtml = renderToStaticMarkup(
			React.createElement(ClinicLaunchStep2Services, {
				scaleMode: "small_clinic",
				schedule: {
					workdayStart: "08:15",
					workdayEnd: "14:45",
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
		assert.equal(customTimeHtml.includes('type="time"'), false);
		assert.ok(customTimeHtml.includes("08:15"), "Custom workdayStart 08:15 must be preserved");
		assert.ok(customTimeHtml.includes("14:45"), "Custom workdayEnd 14:45 must be preserved");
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
			assert.ok(settingsHtml.includes("Настройка клиники: 1 из 2"));

			const sidebarHtml = renderWithQuery(
				React.createElement(ProgressiveSetupChecklistWidget, {
					role,
					variant: "sidebar",
					initialChecklist: sampleChecklist,
					forceVisible: true,
				}),
			);
			assert.ok(sidebarHtml.includes('data-testid="setup-checklist-sidebar-pill"'));
			assert.ok(sidebarHtml.includes("Настройка клиники: 1 из 2"));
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

	it("8. ClinicLaunchSuccessScreen renders StarterDocumentsPackageCard with substituted requisites and unlocked CTAs", () => {
		const completeResult = {
			success: true,
			clinicId: "11111111-1111-4111-8111-111111111111",
			mode: "solo_doctor" as const,
			timezone: "Europe/Moscow",
			chairsCount: 1,
			servicesCreatedCount: 4,
			staffCreatedCount: 0,
			onboardingCompleted: true,
		};

		const fullHtml = renderToStaticMarkup(
			React.createElement(ClinicLaunchSuccessScreen, {
				result: completeResult,
				clinicProfile: {
					name: "Кабинет доктора Воробьёвой",
					legalName: "ООО «Стоматология Север»",
					inn: "7810002233",
					kpp: "781001001",
					ogrn: "1217800022334",
					phone: "+7 (812) 444-55-66",
					address: "г. Санкт-Петербург, ул. Садовая, д. 12",
					timezone: "Europe/Moscow",
				},
				doctorFullName: "Воробьёва Анна Игоревна",
				onOpenDocumentsSection: () => {},
				onStartTrainingSandbox: () => {},
				isStartingSandbox: false,
				sandboxError: null,
			}),
		);

		assert.ok(fullHtml.includes('data-testid="clinic-launch-starter-docs-card"'));
		assert.ok(fullHtml.includes("Стартовый пакет документов клиники"));
		assert.ok(fullHtml.includes("ООО «Стоматология Север»"));
		assert.ok(fullHtml.includes("ИНН 7810002233"));
		assert.ok(fullHtml.includes("ОГРН/ОГРНИП 1217800022334"));
		assert.ok(fullHtml.includes("г. Санкт-Петербург, ул. Садовая, д. 12"));
		assert.ok(fullHtml.includes("Реквизиты подставлены"));
		assert.ok(fullHtml.includes("ИДС"));
		assert.ok(fullHtml.includes("Договор"));
		assert.ok(fullHtml.includes("ПДн"));
		assert.ok(fullHtml.includes("Отказ от передачи в госреестр"));
		assert.ok(fullHtml.includes("Формат А5"));
		assert.ok(fullHtml.includes("2 бланка на А4"));
		assert.ok(fullHtml.includes('data-testid="clinic-launch-starter-tile-consent"'));
		assert.ok(fullHtml.includes('data-testid="clinic-launch-starter-tile-memos_2xa5"'));
		assert.ok(fullHtml.includes('data-testid="clinic-launch-print-starter-docs-btn"'));
		assert.ok(fullHtml.includes('data-testid="clinic-launch-preview-starter-docs-btn"'));
		assert.ok(fullHtml.includes('data-testid="clinic-launch-open-documents-btn"'));
		const visibleText = fullHtml.replace(/<[^>]+>/g, " ");
		assert.equal(hasDisabledButtonAttr(fullHtml), false);
		assert.equal(/043\/у|804н|54-ФЗ|1\s*клик|Сидоркин|Тверск|PDF\/A|\bSVG\b|2xA5\s*landscape/i.test(visibleText), false);
		assert.equal(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u.test(visibleText), false);

		const partialHtml = renderToStaticMarkup(
			React.createElement(ClinicLaunchSuccessScreen, {
				result: completeResult,
				clinicProfile: {
					name: "Мой кабинет",
					legalName: "",
					inn: "",
					kpp: "",
					ogrn: "",
					phone: "",
					address: "",
					timezone: "Europe/Moscow",
				},
				onStartTrainingSandbox: () => {},
				isStartingSandbox: false,
				sandboxError: null,
			}),
		);
		assert.ok(partialHtml.includes("Дополните в Настройках"));
		assert.ok(partialHtml.includes("ИНН: строка ____"));
		assert.equal(hasDisabledButtonAttr(partialHtml), false);
	});

	it("9. Starter documents package builder substitutes requisites, renders A5 & 2xA5 SVG cut-line without emoji or XSS", () => {
		const readiness = summarizeClinicRequisitesReadiness({
			name: "Стоматология Восток",
			inn: "",
			ogrn: "",
			address: "",
		});
		assert.equal(readiness.isFullyFilled, false);
		assert.deepEqual(readiness.missingLabels, ["ИНН", "ОГРНИП/ОГРН", "адрес"]);

		const profileWithXss = {
			name: 'Клиника <script>alert(1)</script>',
			legalName: 'ООО «Альфа Мед»',
			inn: "6316000001",
			kpp: "631601001",
			ogrn: "1196313000001",
			phone: "+7 (846) 200-00-01",
			address: "г. Самара, ул. Ленина, д. 5",
			timezone: "Europe/Samara",
		};

		const allHtml = buildStarterDocumentsPackageHtml({
			templateId: "all",
			profile: profileWithXss,
			doctorFullName: "Орлова Светлана Петровна",
		});
		assert.ok(allHtml.includes("ООО «Альфа Мед»"));
		assert.ok(allHtml.includes("6316000001"));
		assert.ok(allHtml.includes("1196313000001"));
		assert.ok(allHtml.includes("ИНФОРМИРОВАННОЕ ДОБРОВОЛЬНОЕ СОГЛАСИЕ"));
		assert.ok(allHtml.includes("Стр. 1 из 2"));
		assert.ok(allHtml.includes("Стр. 2 из 2"));
		assert.ok(allHtml.includes("СОГЛАСИЕ НА ОБРАБОТКУ ПЕРСОНАЛЬНЫХ ДАННЫХ"));
		assert.ok(allHtml.includes("ЗАЯВЛЕНИЕ ОБ ОТКАЗЕ ОТ ПЕРЕДАЧИ ДАННЫХ В ГОСУДАРСТВЕННЫЙ РЕЕСТР"));
		assert.ok(allHtml.includes("АКТ ОКАЗАННЫХ СТОМАТОЛОГИЧЕСКИХ УСЛУГ"));
		assert.ok(allHtml.includes("ПАМЯТКА ПАЦИЕНТУ ПОСЛЕ ПРИЁМА"));
		assert.ok(allHtml.includes("<svg"));
		assert.equal(allHtml.includes("<script>alert(1)</script>"), false);
		assert.equal(allHtml.includes("\u2702"), false);
		assert.equal(/Segoe\s*UI\s*Emoji/i.test(allHtml), false);
		assert.equal(/Сидоркин|Тверск/i.test(allHtml), false);

		const actA5Html = buildStarterDocumentsPackageHtml({
			templateId: "act_a5",
			profile: profileWithXss,
		});
		assert.match(actA5Html, /size:\s*A5 portrait/);
		assert.ok(actA5Html.includes("АКТ ОКАЗАННЫХ СТОМАТОЛОГИЧЕСКИХ УСЛУГ"));

		const memos2xA5Html = buildStarterDocumentsPackageHtml({
			templateId: "memos_2xa5",
			profile: {
				name: "ООО «Стоматологическая клиника имени Профессора Александровского-Воронова и партнёры»",
				inn: "",
				ogrn: "",
				address: "",
				phone: "",
			},
		});
		assert.match(memos2xA5Html, /size:\s*A4 landscape/);
		assert.equal((memos2xA5Html.match(/class="memo-half-card"/g) ?? []).length, 2);
		assert.ok(memos2xA5Html.includes("overflow-wrap: anywhere"));
		assert.ok(memos2xA5Html.includes("box-sizing: border-box"));
		assert.ok(memos2xA5Html.includes('class="vector-cut-line"'));
		assert.ok(memos2xA5Html.includes("<svg"));
		assert.ok(memos2xA5Html.includes("«____________________»"));
		assert.equal(memos2xA5Html.includes("\u2702"), false);

		const neutralContractHtml = buildStarterDocumentsPackageHtml({
			templateId: "contract",
			profile: {
				name: "",
				legalName: "ООО «Стоматология Север»",
				inn: "7810002233",
				ogrn: "1217800022334",
				address: "г. Санкт-Петербург, ул. Садовая, д. 12",
				timezone: "Europe/Moscow",
			},
		});
		assert.match(neutralContractHtml, /ДОГОВОР № \d{4}-____<\/h1>/);
		assert.match(neutralContractHtml, /Договор № \d{4}-____<\/div>/);
		assert.equal(neutralContractHtml.includes("ДЕНТЕ-"), false);

		const brandedContractHtml = buildStarterDocumentsPackageHtml({
			templateId: "contract",
			clinicCode: "sev-med/26",
			profile: profileWithXss,
		});
		assert.match(brandedContractHtml, /ДОГОВОР № SEVMED26-\d{4}-____<\/h1>/);
		assert.match(brandedContractHtml, /Договор № SEVMED26-\d{4}-____<\/div>/);
		assert.equal(brandedContractHtml.includes("ДЕНТЕ-"), false);
	});

	it("10. Batch464: ClinicLaunchWizard preserves imaging/manual services, builds schedule payload, and gates quick-start without staff token", () => {
		const initial = buildInitialEditableServices(["therapy", "hygiene"]);
		// Manually enable surgery service before toggling hygiene off
		const withManualSurgery = initial.map((s) =>
			s.category === "surgery" ? { ...s, selected: true } : s,
		);
		const afterToggleHygieneOff = toggleSpecialtyPreservingManualServices(
			withManualSurgery,
			"hygiene",
			true,
		);
		const imaging = afterToggleHygieneOff.find((s) => s.code === "A06.07.003");
		const surgery = afterToggleHygieneOff.find((s) => s.category === "surgery");
		const hygiene = afterToggleHygieneOff.find((s) => s.category === "hygiene");
		assert.equal(imaging?.selected, true, "Imaging service A06.07.003 must remain selected");
		assert.equal(surgery?.selected, true, "Manual service toggle in another specialty must not be wiped");
		assert.equal(hygiene?.selected, false, "Toggled-off specialty services must deselect");

		const schedulePayload = buildClinicLaunchSchedulePayload({
			workdayStart: "08:30",
			workdayEnd: "21:00",
			workingDays: [1, 2, 3, 4, 5, 6],
			defaultVisitMinutes: 45,
		});
		assert.deepEqual(schedulePayload, {
			workdayStart: "08:30",
			workdayEnd: "21:00",
			workingDays: [1, 2, 3, 4, 5, 6],
			defaultVisitMinutes: 45,
		});

		const completePayload = buildClinicLaunchCompletePayload({
			scaleMode: "small_clinic",
			profile: {
				name: "Клиника Казань",
				legalName: "",
				inn: "1655000001",
				kpp: "",
				ogrn: "",
				phone: "+78432000000",
				address: "г. Казань",
				timezone: "Europe/Moscow",
			},
			chairs: [{ id: "c1", name: "Кресло 1", roomNumber: "1" }],
			schedule: {
				workdayStart: "08:30",
				workdayEnd: "21:00",
				workingDays: [1, 2, 3, 4, 5, 6],
				defaultVisitMinutes: 45,
			},
			services: afterToggleHygieneOff,
			staff: [],
		});
		assert.equal(completePayload.profile.timezone, "Europe/Moscow");
		assert.equal(completePayload.chairs[0]?.name, "Кресло 1");
		assert.deepEqual(completePayload.schedule, {
			workdayStart: "08:30",
			workdayEnd: "21:00",
			workingDays: [1, 2, 3, 4, 5, 6],
			defaultVisitMinutes: 45,
		});

		assert.equal(shouldRedirectQuickStartToSetupInit(null), true);
		assert.equal(shouldRedirectQuickStartToSetupInit(""), true);
		assert.equal(shouldRedirectQuickStartToSetupInit("   "), true);
		assert.equal(shouldRedirectQuickStartToSetupInit("staff-jwt-token"), false);

		const forkErrorHtml = renderToStaticMarkup(
			React.createElement(ClinicLaunchWizardForkScreen, {
				aiPromptText: "",
				onChangeAiPromptText: () => {},
				onRunAiPreview: () => {},
				isAiPreviewLoading: false,
				aiPreviewError: null,
				aiPreviewResult: null,
				onEditAiPreviewInWizard: () => {},
				onApplyAiPreview: () => {},
				isApplyingAi: false,
				submitError: "Не удалось сохранить график работы клиники.",
				onRetrySubmit: () => {},
				onStartStepByStep: () => {},
				onOpenOmniMigrator: () => {},
				onQuickInstantStart: () => {},
				isQuickStarting: false,
				detectedLegacyCrmName: null,
			}),
		);
		assert.ok(forkErrorHtml.includes("Не удалось сохранить график работы клиники."));
		assert.ok(forkErrorHtml.includes("Повторить запуск"));
	});
});
