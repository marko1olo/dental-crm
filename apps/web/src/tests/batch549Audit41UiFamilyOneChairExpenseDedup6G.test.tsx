/**
 * apps/web/src/tests/batch549Audit41UiFamilyOneChairExpenseDedup6G.test.tsx
 *
 * Batch549 — Audit41-RO 6G verification suite:
 * 1. FamilyWallet fail-closed permissions (`!== false` -> `=== true`, `?? true` -> `?? false`),
 *    initialFamilyData hydration + live refresh, opt-in join, honest Error/Retry UI.
 * 2. `one_chair != solo_doctor` across useClinicCapabilities, ClinicOperatingModeSelector,
 *    useQuickBookingStaff (Day-1 0/0), RoleWelcomeSheet, ClinicGeneralInfoSection (+ Intl TZ),
 *    and onboardingStore.
 * 3. duplicateScorer E.164 international isolation (+1-916 vs +7-916) while preserving RU matching.
 * 4. QuickExpenseModal zero RU-dogma in KZT/EUR, dente-money, and handleSafeClose blocking close during submit.
 * 5. AnalyticsReportsOverviewSubtab partial failure banner, honest "—" per failed card, localized weekdays, zero font-mono.
 * 6. taxXmlStatus / taxXmlWarning UI handling in executeDocumentIssueAndSign + ConsentSignersRow.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { Patient } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	AnalyticsReportsOverviewSubtab,
	buildPartialReportsErrorSummary,
	formatWeekdayLabel,
} from "../components/analytics/insights/AnalyticsReportsOverviewSubtab.js";
import {
	applyDocumentIssueSuccess,
	executeDocumentIssueAndSign,
	type UseDocumentStudioSignAndIssueOptions,
} from "../components/documents/hooks/useDocumentStudioSignAndIssue.js";
import { ConsentSignersRow } from "../components/documents/studio/ConsentSignersRow.js";
import {
	QuickExpenseModal,
	validateQuickExpenseDraft,
} from "../components/finance/QuickExpenseModal.js";
import { FamilyMemberAddSection } from "../components/patients/family/familyWalletModal/FamilyMemberAddSection.js";
import { FamilyMembersBalanceList } from "../components/patients/family/familyWalletModal/FamilyMembersBalanceList.js";
import { FamilyWalletHistoryTable } from "../components/patients/family/familyWalletModal/FamilyWalletHistoryTable.js";
import { useFamilyWalletData } from "../components/patients/family/familyWalletModal/useFamilyWalletData.js";
import { scorePhoneDuplicate } from "../components/patients/patientSearch/duplicateScorer.js";
import { useQuickBookingStaff } from "../components/schedule/useQuickBookingStaff.js";
import { ClinicOperatingModeSelector } from "../components/settings/clinic/scheduleModules/ClinicOperatingModeSelector.js";
import { ClinicGeneralInfoSection } from "../components/settings/clinicTabModules/ClinicGeneralInfoSection.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import { resolveRoleWelcomeProfile } from "../features/settings-onboarding/onboarding/RoleWelcomeSheet.js";
import { useClinicCapabilities } from "../hooks/useClinicCapabilities.js";
import { ClinicLocaleProvider } from "../i18n/ClinicLocaleContext.js";
import { useOnboardingStore } from "../store/onboardingStore.js";
import { useSettingsStore } from "../store/settingsStore.js";
import { createComponentRunner, createHookRunner, extractReactTreeText } from "./helpers/reactHookTestRunner.js";

const ORIGINAL_FETCH = globalThis.fetch;

function makePatient(overrides: Partial<Patient> = {}): Patient {
	return {
		id: "pat-b549-1",
		organizationId: "00000000-0000-4000-8000-000000000549",
		status: "active",
		fullName: "Тестовый Пациент",
		birthDate: "1990-01-01",
		gender: "male",
		phone: "+7 (916) 555-01-00",
		email: null,
		notes: null,
		administrativeProfile: null,
		balanceRub: 0,
		balanceKopecks: 0,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		...overrides,
	};
}

function makeDocOptions(
	overrides: Partial<UseDocumentStudioSignAndIssueOptions> = {},
) {
	const toasts: Array<{ msg: string; type?: string }> = [];
	const taxNotices: Array<{ status: "ready" | "unavailable"; warning: string | null } | null> = [];
	const options: UseDocumentStudioSignAndIssueOptions = {
		activePackage: "tax_certificate",
		activeConsentSubKind: "therapy",
		currentConsentKey: "tax_certificate",
		isSignPadOpen: false,
		effectivePatientId: "pat-tax-549",
		effectiveDoctorName: "Др. Тестов",
		patient: {
			fullName: "Тестовый Пациент",
			birthDate: "1990-01-01",
			phone: "+79165550100",
			address: "Город",
			passportSeriesNumber: "1234 567890",
			passportIssuedBy: "ОВД",
			inn: "770123456789",
		},
		clinicRequisites: {
			name: "Клиника Тест",
			inn: "7701234567",
			license: "ЛО-77-01-000549",
			address: "Адрес",
			phone: "+74951234567",
		},
		currentDate: "02.01.2027",
		taxYear: 2026,
		totalAmountKopecks: 500000,
		taxTotalAmountKopecks: 500000,
		taxCode01Kopecks: 500000,
		taxCode02Kopecks: 0,
		taxReceiptItems: [],
		renderedDocumentText: "Справка",
		legalContext: {
			documentNumber: "СПР-2026/01",
			legalDateStr: "02.01.2027",
			patientFullName: "Тестовый Пациент",
			doctorFullName: "Др. Тестов",
			clinicTitle: "Клиника Тест",
			clinicInn: "7701234567",
			clinicLicense: "ЛО-77-01-000549",
		},
		getSignatureDataUrl: () => undefined,
		recordConsentLocally: () => {},
		setHasSigned: () => {},
		showToast: (msg, type) => toasts.push({ msg, type }),
		onTaxXmlStatus: (notice) => taxNotices.push(notice),
		...overrides,
	};
	return { options, toasts, taxNotices };
}

function jsonResponse(payload: unknown, status = 200): Response {
	return new Response(JSON.stringify(payload), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
	useSettingsStore.getState().setClinicMode(null);
	useOnboardingStore.getState().resetWizard();
});

describe("Batch549 — Audit41-RO Disjoint Fixes (6G)", () => {
	it("1. useFamilyWalletData keeps revoked canSpendFamilyWallet=false on save, defaults join to false, and exposes Retry errors", async () => {
		const capturedPermissionsPayloads: unknown[] = [];
		const capturedJoinPayloads: unknown[] = [];
		let failDetails = true;
		let failHistory = true;

		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const method = (init?.method ?? "GET").toUpperCase();
			if (url.includes("/relationships")) {
				if (failDetails) return jsonResponse({ message: "db error" }, 500);
				return jsonResponse({
					relationships: [
						{ id: "rel-revoked", patientId: "pat-head", relatedPatientId: "pat-revoked", canSpendFamilyWallet: false },
						{ id: "rel-missing", patientId: "pat-head", relatedPatientId: "pat-missing" },
					],
				});
			}
			if (url.includes("/history")) {
				if (failHistory) return jsonResponse({ message: "history down" }, 500);
				return jsonResponse({ data: [] });
			}
			if (url.includes("/family/permissions") && method === "PATCH") {
				capturedPermissionsPayloads.push(JSON.parse(String(init?.body ?? "{}")));
				return jsonResponse({ ok: true });
			}
			if (url.includes("/members") && method === "POST") {
				capturedJoinPayloads.push(JSON.parse(String(init?.body ?? "{}")));
				return jsonResponse({ ok: true });
			}
			if (url.includes("/family")) {
				if (failDetails) return jsonResponse({ message: "family down" }, 500);
				return jsonResponse({
					data: {
						id: "fam-549",
						name: "Семья Тест",
						balance: 10000,
						headPatientId: "pat-head",
						members: [
							{ id: "pat-head", fullName: "Глава Семьи", canSpendFromPool: true },
							{ id: "pat-revoked", fullName: "Отозванный Участник", canSpendFromPool: false },
							{ id: "pat-missing", fullName: "Без Флага" },
						],
					},
				});
			}
			return jsonResponse({ ok: true });
		}) as typeof fetch;

		const initialFamilyData = {
			id: "fam-549",
			name: "Семья Тест",
			balance: 10000,
			headPatientId: "pat-head",
			members: [
				{ id: "pat-head", fullName: "Глава Семьи", canSpendFromPool: true },
				{ id: "pat-revoked", fullName: "Отозванный Участник", canSpendFromPool: false },
				{ id: "pat-missing", fullName: "Без Флага" },
			],
		};

		const hook = createHookRunner((props: Parameters<typeof useFamilyWalletData>[0]) =>
			useFamilyWalletData(props),
		);
		try {
			hook.render({
				isOpen: true,
				onClose: () => {},
				patientId: "pat-head",
				familyData: initialFamilyData,
			});
			await new Promise((resolve) => setTimeout(resolve, 15));
			await hook.flushAll();

			// When details/history fail, honest error strings are populated
			assert.ok(hook.getResult().detailsLoadError, "detailsLoadError must be set on fetch failure");
			assert.ok(hook.getResult().historyLoadError, "historyLoadError must be set on history failure");
			assert.equal(hook.getResult().permissionsLoadFailed, true);

			// Revoked & missing permissions MUST stay false (never coerced to true)
			assert.equal(hook.getResult().spendingPermissions["pat-revoked"], false);
			assert.equal(hook.getResult().spendingPermissions["pat-missing"], false);

			// Pressing Save without touching toggles must NOT restore revoked rights
			failDetails = false;
			failHistory = false;
			await hook.getResult().handleSavePermissions();
			await new Promise((resolve) => setTimeout(resolve, 15));
			await hook.flushAll();

			const savedPayload = capturedPermissionsPayloads[0] as {
				permissions: Array<{ memberId: string; canSpendFamilyWallet: boolean }>;
			};
			assert.ok(savedPayload, "PATCH /family/permissions must be called");
			const revokedEntry = savedPayload.permissions.find((p) => p.memberId === "pat-revoked");
			const missingEntry = savedPayload.permissions.find((p) => p.memberId === "pat-missing");
			const headEntry = savedPayload.permissions.find((p) => p.memberId === "pat-head");
			assert.equal(revokedEntry?.canSpendFamilyWallet, false, "Revoked member MUST stay false");
			assert.equal(missingEntry?.canSpendFamilyWallet, false, "Member without flag MUST stay false");
			assert.equal(headEntry?.canSpendFamilyWallet, true, "Explicitly allowed head stays true");

			// After successful reload, errors clear
			assert.equal(hook.getResult().detailsLoadError, null);
			assert.equal(hook.getResult().historyLoadError, null);

			// Direct save while a member is absent from hydrated permissions map must stay fail-closed (false)
			failDetails = true;
			hook.render({
				isOpen: true,
				onClose: () => {},
				patientId: "pat-head",
				familyData: {
					...initialFamilyData,
					members: [
						...(initialFamilyData.members ?? []),
						{ id: "pat-unhydrated", fullName: "Негидратированный" },
					],
				},
			});
			const prevPermissions = hook.getResult().spendingPermissions;
			assert.equal(prevPermissions["pat-unhydrated"], false, "Unhydrated member initialized fail-closed");
			// Now simulate missing key in spendingPermissions (e.g. race before effect hydrates) and press Save
			delete prevPermissions["pat-unhydrated"];
			await hook.getResult().handleSavePermissions();
			await new Promise((resolve) => setTimeout(resolve, 15));
			await hook.flushAll();
			const savedUnhydrated = capturedPermissionsPayloads.at(-1) as {
				permissions: Array<{ memberId: string; canSpendFamilyWallet: boolean }>;
			};
			const unhydratedEntry = savedUnhydrated.permissions.find((p) => p.memberId === "pat-unhydrated");
			assert.equal(unhydratedEntry?.canSpendFamilyWallet, false, "Missing key in spendingPermissions MUST save as false");

			// Reset failDetails before join & switch tests
			failDetails = false;
			failHistory = false;

			// Join without explicit opt-in must send canSpendFamilyWallet: false
			await hook.getResult().handleJoinExistingFamilyGroup("fam-target-1");
			await hook.getResult().handleJoinExistingFamilyGroup("fam-target-2", true);
			assert.deepEqual(capturedJoinPayloads[0], { patientId: "pat-head", canSpendFamilyWallet: false });
			assert.deepEqual(capturedJoinPayloads[1], { patientId: "pat-head", canSpendFamilyWallet: true });

			// Zero-Leak Draft: dirty toggle on patient A must clear when switching to patient B
			hook.getResult().handleTogglePermission("pat-revoked");
			await hook.flushAll();
			assert.equal(hook.getResult().spendingPermissions["pat-revoked"], true);

			let resolveSlowHistoryA: ((res: Response) => void) | null = null;
			globalThis.fetch = (async (input: RequestInfo | URL) => {
				const url = String(input);
				if (url.includes("/history") && url.includes("fam-slow-a")) {
					return new Promise<Response>((resolve) => {
						resolveSlowHistoryA = resolve;
					});
				}
				if (url.includes("/history") && url.includes("fam-fast-b")) {
					return jsonResponse({
						data: [
							{
								id: "tx-b-1",
								date: "2027-01-02T10:00:00.000Z",
								operationType: "topup",
								amountRub: 5000,
								note: "Пополнение группы B",
							},
						],
					});
				}
				if (url.includes("/relationships")) {
					return jsonResponse({
						relationships: [
							{ id: "rel-b", patientId: "pat-b", relatedPatientId: "pat-revoked", canSpendFamilyWallet: false },
						],
					});
				}
				if (url.includes("/family")) {
					return jsonResponse({
						data: {
							id: "fam-fast-b",
							name: "Семья B",
							balance: 5000,
							headPatientId: "pat-b",
							members: [
								{ id: "pat-b", fullName: "Глава B", canSpendFromPool: true },
								{ id: "pat-revoked", fullName: "Отозванный B", canSpendFromPool: false },
							],
						},
					});
				}
				return jsonResponse({ ok: true });
			}) as typeof fetch;

			// Trigger slow history request for group A, then immediately switch to patient B
			const slowPromise = hook.getResult().loadFamilyHistory("fam-slow-a");
			hook.render({
				isOpen: true,
				onClose: () => {},
				patientId: "pat-b",
				familyData: {
					id: "fam-fast-b",
					name: "Семья B",
					balance: 5000,
					headPatientId: "pat-b",
					members: [
						{ id: "pat-b", fullName: "Глава B", canSpendFromPool: true },
						{ id: "pat-revoked", fullName: "Отозванный B", canSpendFromPool: false },
					],
				},
			});
			await new Promise((resolve) => setTimeout(resolve, 20));
			await hook.flushAll();
			assert.equal(hook.getResult().spendingPermissions["pat-revoked"], false, "Dirty toggle from patient A MUST clear on switch to patient B");
			assert.equal(hook.getResult().transactions[0]?.id, "tx-b-1");

			// Slow stale error from group A MUST NOT overwrite group B transactions or set historyLoadError
			assert.ok(resolveSlowHistoryA);
			(resolveSlowHistoryA as (res: Response) => void)(jsonResponse({ message: "stale A error" }, 500));
			await slowPromise;
			await hook.flushAll();
			assert.equal(hook.getResult().transactions[0]?.id, "tx-b-1", "Stale history from A MUST NOT overwrite B");
			assert.equal(hook.getResult().historyLoadError, null, "Stale history error from A MUST NOT overwrite B");
		} finally {
			hook.unmount();
		}

		// UI components render fail-closed status and Retry button (never false empty state)
		const listHtml = renderToStaticMarkup(
			React.createElement(FamilyMembersBalanceList, {
				familyData: initialFamilyData,
				familyBalanceNumeric: 10000,
				patientId: "pat-head",
				spendingPermissions: {},
				onTogglePermission: () => {},
				onNavigateTab: () => {},
			}),
		);
		assert.ok(listHtml.includes("Списание закрыто"), "Empty permissions map must render fail-closed");
		assert.equal(listHtml.includes("Списание разрешено"), false);

		const historyErrHtml = renderToStaticMarkup(
			React.createElement(FamilyWalletHistoryTable, {
				transactions: [],
				loadError: "Нет связи",
				onRetry: () => {},
			}),
		);
		assert.ok(historyErrHtml.includes('data-testid="family-wallet-history-error"'));
		assert.ok(historyErrHtml.includes("Повторить"));
		assert.equal(historyErrHtml.includes("История операций пуста"), false);

		// Add member section defaults to unchecked opt-in and passes false when joining
		const joinCalls: Array<[string, boolean | undefined]> = [];
		const addRunner = createComponentRunner(() =>
			React.createElement(FamilyMemberAddSection, {
				currentPatientId: "pat-head",
				existingMemberIds: [],
				onSearchFamilyGroups: async () => [{ id: "fam-x", name: "Семья Икс" }],
				onJoinFamilyGroup: async (gid, canSpend) => {
					joinCalls.push([gid, canSpend]);
				},
			}),
		);
		try {
			addRunner.render(undefined);
			const searchBtn = addRunner.findByTestId("btn-search-existing-family-groups");
			assert.ok(searchBtn);
			await addRunner.click(searchBtn);
			await addRunner.flushAll();
			const joinBtn = addRunner.findByTestId("btn-join-family-group-fam-x");
			assert.ok(joinBtn);
			await addRunner.click(joinBtn);
			await addRunner.flushAll();
			assert.deepEqual(joinCalls, [["fam-x", false]]);
		} finally {
			addRunner.unmount();
		}
	});

	it("2. separates one_chair from solo_doctor across hooks, selectors, Day-1 booking, onboardingStore, and formats all timezones", () => {
		useSettingsStore.getState().setClinicMode("one_chair");
		let capResult: ReturnType<typeof useClinicCapabilities> | null = null;
		function CapProbe() {
			capResult = useClinicCapabilities();
			return null;
		}
		renderToStaticMarkup(React.createElement(CapProbe));
		assert.ok(capResult);
		const caps: ReturnType<typeof useClinicCapabilities> = capResult;
		assert.equal(caps.scalePreset, "standard_clinic");
		assert.equal(caps.presetLabel, "1 кресло с командой");
		assert.equal(caps.isOneChair, true);
		assert.equal(caps.isSoloDoctor, false);

		const selectorHtml = renderToStaticMarkup(
			React.createElement(ClinicOperatingModeSelector, {
				mode: "one_chair",
				onSelectMode: () => {},
			}),
		);
		assert.ok(selectorHtml.includes('data-testid="clinic-operating-mode-one-chair-note"'));
		assert.equal(selectorHtml.includes('aria-pressed="true"'), false);

		// Day-1 empty clinic (0 doctors, 0 chairs) != solo_doctor
		const makeBookingDash = (mode: "small_clinic" | "one_chair" | "solo_doctor"): Parameters<typeof useQuickBookingStaff>[0] => ({
			clinicSettings: {
				profile: { mode },
				staff: [],
				chairs: [],
			},
		});
		let day1Solo: boolean | null = null;
		let oneChairSolo: boolean | null = null;
		let realSolo: boolean | null = null;
		function BookingProbe() {
			day1Solo = useQuickBookingStaff(makeBookingDash("small_clinic")).isSoloClinic;
			oneChairSolo = useQuickBookingStaff(makeBookingDash("one_chair")).isSoloClinic;
			realSolo = useQuickBookingStaff(makeBookingDash("solo_doctor")).isSoloClinic;
			return null;
		}
		renderToStaticMarkup(React.createElement(BookingProbe));
		assert.equal(day1Solo, false, "Day-1 empty clinic with 0 doctors/0 chairs must NOT become solo_doctor");
		assert.equal(oneChairSolo, false, "one_chair must NOT become solo_doctor");
		assert.equal(realSolo, true);

		assert.equal(resolveRoleWelcomeProfile("owner", "one_chair").roleId, "owner");
		assert.equal(resolveRoleWelcomeProfile("owner", "solo_doctor").roleId, "solo_doctor");

		// ClinicGeneralInfoSection: one_chair != "Личная практика", readable timezone for Vladivostok & NY
		const generalVlad = renderToStaticMarkup(
			React.createElement(ClinicGeneralInfoSection, {
				dashboard: {
					clinicSettings: {
						profile: { clinicName: "", timezone: "Asia/Vladivostok" },
					},
				},
				clinicProfileDraft: {},
				capabilities: {
					mode: "one_chair",
					scalePreset: "standard_clinic",
					presetLabel: "1 кресло с командой",
					capabilities: [],
					hiddenCapabilities: [],
					isSoloDoctor: false,
					isOneChair: true,
					isSmallClinic: false,
					isNetworkClinic: false,
					hasCapability: () => true,
				},
			}),
		);
		assert.ok(generalVlad.includes("1 кресло с командой"));
		assert.equal(generalVlad.includes("Личная практика"), false);
		assert.match(generalVlad, /Владивосток.*UTC\+10/);
		assert.ok(generalVlad.includes('data-timezone="Asia/Vladivostok"'));

		const generalNy = renderToStaticMarkup(
			React.createElement(ClinicGeneralInfoSection, {
				dashboard: {
					clinicSettings: {
						profile: { clinicName: "NY Dental", timezone: "America/New_York" },
					},
				},
				clinicProfileDraft: {},
				capabilities: {
					mode: "small_clinic",
					scalePreset: "standard_clinic",
					presetLabel: "Небольшая клиника",
					capabilities: [],
					hiddenCapabilities: [],
					isSoloDoctor: false,
					isOneChair: false,
					isSmallClinic: true,
					isNetworkClinic: false,
					hasCapability: () => true,
				},
			}),
		);
		assert.match(generalNy, /Восточная Америка.*UTC-4/);

		// onboardingStore preserves custom schedule when switching to one_chair
		useOnboardingStore.getState().updateSchedule({ workdayStart: "07:30", workdayEnd: "21:30" });
		useOnboardingStore.getState().setOperationalMode("one_chair");
		assert.equal(useOnboardingStore.getState().schedule.workdayStart, "07:30");
		assert.equal(useOnboardingStore.getState().schedule.workdayEnd, "21:30");
	});

	it("3. duplicateScorer isolates E.164 country codes (+1-916 vs +7-916) and keeps RU & partial search working", () => {
		const ruPatient = makePatient({
			phone: "+7 (916) 555-01-00",
			administrativeProfile: { legalRepresentativePhone: "+7 (925) 777-01-00" },
		});
		const usPatient = makePatient({
			id: "pat-us",
			phone: "+1-916-555-0100",
			administrativeProfile: { legalRepresentativePhone: "+1-925-777-0100" },
		});

		assert.equal(scorePhoneDuplicate(usPatient, "79165550100", "+7-916-555-0100"), 0);
		assert.equal(scorePhoneDuplicate(ruPatient, "19165550100", "+1-916-555-0100"), 0);
		assert.equal(scorePhoneDuplicate(usPatient, "89165550100", "89165550100"), 0);
		assert.equal(scorePhoneDuplicate(usPatient, "79257770100", "+7-925-777-0100"), 0);

		assert.equal(scorePhoneDuplicate(ruPatient, "89165550100", "89165550100"), 100);
		assert.equal(scorePhoneDuplicate(ruPatient, "79165550100", "+7 916 555-01-00"), 100);
		assert.equal(scorePhoneDuplicate(ruPatient, "9165550100", "9165550100"), 100);
		assert.equal(scorePhoneDuplicate(ruPatient, "5550100", "5550100"), 85);
		assert.equal(scorePhoneDuplicate(ruPatient, "89257770100", "89257770100"), 90);
	});

	it("4. QuickExpenseModal removes RU dogmas for KZT/EUR, uses dente-money, and blocks Cancel while submitting", async () => {
		for (const cur of ["KZT", "EUR"] as const) {
			const html = renderToStaticMarkup(
				React.createElement(
					AppLogicProvider,
					{ value: { dashboard: { clinicSettings: { profile: { timezone: "Asia/Almaty" } } } } },
					React.createElement(QuickExpenseModal, {
						isOpen: true,
						onClose: () => {},
						currencyCode: cur,
						locale: cur === "KZT" ? "kk-KZ" : "de-DE",
					}),
				),
			);
			for (const banned of ["Мосэнергосбыт", "Яндекс Директ", "ООО Дентал Маркет", "в рублях", "Europe/Moscow"]) {
				assert.equal(html.includes(banned), false, `${cur}: must not contain "${banned}"`);
			}
			const amountInputTag = html.match(/<input[^>]*id="quick-expense-amount"[^>]*>/)?.[0] ?? "";
			assert.ok(amountInputTag.includes("dente-money"), `${cur}: amount input must use dente-money`);
			assert.equal(amountInputTag.includes("font-mono"), false, `${cur}: amount input must not use font-mono`);
		}
		assert.deepEqual(validateQuickExpenseDraft("0", "2027-01-02"), {
			ok: false,
			message: "Укажите корректную сумму расхода.",
		});

		// Verify Cancel button calls handleSafeClose and does NOT close during active POST
		let resolvePost: ((res: Response) => void) | null = null;
		let closeCalls = 0;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			if (url.includes("/expenses") && (init?.method ?? "GET").toUpperCase() === "POST") {
				return new Promise<Response>((resolve) => {
					resolvePost = resolve;
				});
			}
			return jsonResponse({ data: [], total: 0 });
		}) as typeof fetch;

		const prevDocument = globalThis.document;
		const prevWindow = Reflect.get(globalThis, "window") as unknown;
		const prevHtmlElement = Reflect.get(globalThis, "HTMLElement") as unknown;
		class MockHtmlElement {}
		const mockDoc = {
			activeElement: null,
			body: { nodeType: 1, style: { overflow: "" } },
			getElementById: () => null,
			querySelector: () => null,
			addEventListener: () => {},
			removeEventListener: () => {},
		};
		const mockWin = {
			innerWidth: 1440,
			setTimeout: globalThis.setTimeout.bind(globalThis),
			clearTimeout: globalThis.clearTimeout.bind(globalThis),
			addEventListener: () => {},
			removeEventListener: () => {},
			matchMedia: () => ({
				matches: false,
				addEventListener: () => {},
				removeEventListener: () => {},
			}),
		};
		Object.defineProperty(globalThis, "document", {
			value: mockDoc,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "window", {
			value: mockWin,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "HTMLElement", {
			value: MockHtmlElement,
			configurable: true,
			writable: true,
		});
		const runner = createComponentRunner(() =>
			React.createElement(
				AppLogicProvider,
				{
					value: {
						auth: { denteClinicalMutationHeaders: () => ({ "Content-Type": "application/json" }) },
						dashboard: { clinicSettings: { profile: { timezone: "Asia/Almaty" } } },
					},
				},
				React.createElement(QuickExpenseModal, {
					isOpen: true,
					onClose: () => {
						closeCalls += 1;
					},
					currencyCode: "KZT",
				}),
			),
		);
		try {
			runner.render(undefined);
			const amountInput = runner.findById("quick-expense-amount");
			assert.ok(amountInput);
			await runner.change(amountInput, "1500");

			const form = runner.findById("quick-expense-form");
			assert.ok(form && typeof form.props.onSubmit === "function");
			const submitPromise = (form.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({
				preventDefault: () => {},
			});
			runner.rerender();

			const cancelBtn = runner.findButtonByText("Отмена");
			assert.ok(cancelBtn, "Cancel button must exist in footer");
			await runner.click(cancelBtn);
			assert.equal(closeCalls, 0, "Cancel MUST NOT close modal while POST is in flight");

			assert.ok(resolvePost);
			(resolvePost as (res: Response) => void)(
				jsonResponse(
					{
						success: true,
						data: {
							id: "00000000-0000-4000-8000-000000000550",
							organizationId: "00000000-0000-4000-8000-000000000549",
							category: "supplies",
							amountKopecks: 150000,
							expenseDate: "2027-01-02",
							periodicity: "one_time",
							paymentMethod: "cashless_invoice",
						},
					},
					201,
				),
			);
			await submitPromise;
			await runner.flushAll();
			assert.equal(closeCalls, 1, "Modal closes once POST succeeds");
		} finally {
			runner.unmount();
			Object.defineProperty(globalThis, "document", {
				value: prevDocument,
				configurable: true,
				writable: true,
			});
			Object.defineProperty(globalThis, "window", {
				value: prevWindow,
				configurable: true,
				writable: true,
			});
			Object.defineProperty(globalThis, "HTMLElement", {
				value: prevHtmlElement,
				configurable: true,
				writable: true,
			});
		}
	});

	it("5. AnalyticsReportsOverviewSubtab surfaces partial failure banner + '—' instead of false zeros and localizes weekdays", async () => {
		assert.equal(formatWeekdayLabel(1, "en-US"), "Monday");
		assert.equal(formatWeekdayLabel(1, "ru-RU"), "Понедельник");
		assert.equal(formatWeekdayLabel(99, "ru-RU"), "День");
		assert.ok(
			buildPartialReportsErrorSummary(["выручка", "воронка записей"], 11).includes("2 из 11"),
		);

		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes("/reports/appointments")) {
				return jsonResponse({ message: "appointments down" }, 500);
			}
			if (url.includes("/reports/patient-flow")) {
				return jsonResponse({ points: [], newTotal: 5, returningTotal: 7, isEmpty: false });
			}
			if (url.includes("/reports/schedule-load")) {
				return jsonResponse({
					cells: [{ weekday: 2, hour: 14, appointments: 4, bookedMinutes: 120 }],
					busiestWeekday: 2,
					busiestHour: 14,
					isEmpty: false,
				});
			}
			if (url.includes("/reports/reminder-effect")) {
				return jsonResponse({
					reminded: { appointments: 0, completed: 0, cancelled: 0, noShow: 0, lost: 0, lostRate: null },
					notReminded: { appointments: 0, completed: 0, cancelled: 0, noShow: 0, lost: 0, lostRate: null },
					lostRateDifference: null,
					caveat: "",
					smallestGroupSize: 0,
					enoughData: false,
					isEmpty: true,
				});
			}
			if (url.includes("/reports/chairs")) {
				return jsonResponse({
					rows: [],
					basis: { workingDays: 22, minutesPerDay: 480, totalMinutesPerChair: 10560, note: "norm" },
					isEmpty: true,
				});
			}
			if (url.includes("/analytics/ai-diagnostics")) {
				return jsonResponse({ aiExaminedCount: 3, reportsCount: 2, findingsCount: 1 });
			}
			if (url.includes("/reports/doctors")) {
				return jsonResponse({
					rows: [],
					unattributedRevenueRub: 0,
					attributionNote: "",
					isEmpty: true,
				});
			}
			if (url.includes("/reports/financial-summary")) {
				const zeroMethod = (method: "cash" | "card" | "sbp" | "deposit") => ({
					method,
					label: method,
					amountRub: 0,
					amountKopecks: 0,
					percent: 0,
					count: 0,
				});
				return jsonResponse({
					totalRevenueRub: 2500,
					totalRevenueKopecks: 250000,
					cashInflowRub: 2500,
					cashInflowKopecks: 250000,
					depositRealizedRub: 0,
					depositRealizedKopecks: 0,
					invoicesCount: 1,
					totalInvoicedRub: 2500,
					totalInvoicedKopecks: 250000,
					averageCheckRub: 2500,
					averageCheckKopecks: 250000,
					paymentBreakdown: {
						cash: zeroMethod("cash"),
						card: zeroMethod("card"),
						sbp: zeroMethod("sbp"),
						deposit: zeroMethod("deposit"),
					},
					isEmpty: false,
				});
			}
			if (url.includes("/reports/revenue")) {
				return jsonResponse({ granularity: "day", points: [], totalRub: 2500, totalKopecks: 250000, isEmpty: false });
			}
			if (url.includes("/analytics/dashboard")) {
				return jsonResponse({
					kpis: {
						totalPatients: 12,
						totalRevenue: 2500,
						totalRevenueKopecks: 250000,
						totalAppointments: 10,
						averageCheck: 2500,
						averageCheckKopecks: 250000,
						primaryPatientsCount: 5,
						repeatPatientsCount: 7,
						chairOccupancyRatePercent: 45,
					},
					planFunnelJson: [],
					tierAcceptance: {
						totalConsultations: 4,
						consultationToPlanConversionPercent: 50,
						totalPlansCount: 2,
						acceptedPlansCount: 1,
						overallAcceptancePercent: 50,
						tiers: [],
					},
					isEmpty: false,
				});
			}
			if (url.includes("/analytics/utilization")) {
				return jsonResponse({
					chairUtilizationJson: [],
					chairOccupancyRatePercent: 45,
					chairHourlyCostRub: 1000,
					chairHourlyNominalCostRub: 1000,
					chairHourlyCostKopecks: 100000,
				});
			}
			return jsonResponse({ ok: true });
		}) as typeof fetch;

		const runner = createComponentRunner(() =>
			React.createElement(
				ClinicLocaleProvider,
				null,
				React.createElement(AnalyticsReportsOverviewSubtab, {
					period: "month",
					showFinancialTab: true,
					isSoloDoctor: false,
					clinicTimezone: "Asia/Vladivostok",
				}),
			),
		);
		try {
			runner.render(undefined);
			await new Promise((resolve) => setTimeout(resolve, 25));
			await runner.flushAll();
			const partialBanner = runner.findByTestId("analytics-reports-partial-error");
			assert.ok(partialBanner, "Partial failure (1/11) MUST render partial error banner");
			const retryBtn = runner.findByTestId("analytics-reports-retry-btn");
			assert.ok(retryBtn, "Partial failure banner MUST include Retry button");
			const treeText = extractReactTreeText(runner.getTree());
			assert.ok(treeText.includes("1 из 11"), `Expected '1 из 11', got: ${treeText.slice(0, 260)}`);
			assert.ok(treeText.includes("воронка записей"));
			assert.ok(treeText.includes("Ошибка загрузки"));
			assert.ok(treeText.includes("12"), "Healthy patientFlow card must still render total 12");
			assert.equal(treeText.includes("Завершено: —"), false, "Failed appointments card must show Error instead of fake 0/— summary");
			assert.equal(treeText.includes("font-mono"), false);
		} finally {
			runner.unmount();
		}
	});

	it("6. taxXmlStatus='unavailable' warns calmly in executeDocumentIssueAndSign and ConsentSignersRow", async () => {
		const ctx = makeDocOptions();
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url === "/api/documents") {
				return jsonResponse({ data: { id: "doc-tax-549" } }, 201);
			}
			if (url.includes("/issue")) {
				return jsonResponse({
					ok: true,
					taxXmlStatus: "unavailable",
					taxXmlWarning: "Не указан 4-значный код ИФНС клиники",
				});
			}
			return jsonResponse({ ok: true });
		}) as typeof fetch;

		const res = await executeDocumentIssueAndSign(ctx.options);
		assert.equal(res.taxXmlStatus, "unavailable");
		assert.equal(res.taxXmlWarning, "Не указан 4-значный код ИФНС клиники");
		assert.ok(
			ctx.toasts.some((t) => t.msg.includes("XML для ФНС не сформировался") && t.msg.includes("код ИФНС")),
			"Toast must warn calmly that XML was not generated",
		);
		assert.equal(
			ctx.toasts.some((t) => t.type === "success"),
			false,
			"Must NOT show pure success toast when taxXmlStatus is unavailable",
		);
		applyDocumentIssueSuccess(ctx.options, res);
		assert.deepEqual(ctx.taxNotices, [
			{ status: "unavailable", warning: "Не указан 4-значный код ИФНС клиники" },
		]);

		const bannerHtml = renderToStaticMarkup(
			React.createElement(ConsentSignersRow, {
				isSignPadOpen: false,
				onToggleSignPad: () => {},
				hasSigned: true,
				onClearCanvas: () => {},
				canvasRef: { current: null },
				onStartDrawing: () => {},
				onDraw: () => {},
				onStopDrawing: () => {},
				clinicName: "Клиника Тест",
				clinicLicense: "ЛО-77-01-000549",
				doctorFullName: "Др. Тестов",
				taxXmlNotice: { status: "unavailable", warning: "Не указан код ИФНС" },
				onRetryTaxXml: () => {},
			}),
		);
		assert.ok(bannerHtml.includes('data-testid="tax-xml-warning-banner"'));
		assert.ok(bannerHtml.includes("XML для ФНС не сформировался"));
		assert.ok(bannerHtml.includes("Не указан код ИФНС"));
		assert.ok(bannerHtml.includes('data-testid="btn-retry-tax-xml"'));
		assert.ok(bannerHtml.includes("Повторить XML"));
	});
});
