/**
 * batch612Audit58Day1PresetsPendingRetry6G.test.tsx
 *
 * Batch612 (Audit58-RO) web 6G behavioral tests:
 * 1. [F-24] Checklist href round-trip: API hrefs resolve via settingsTabFromHash to exact settingsTabs IDs.
 * 2. [F-20] useChairDutyStaff separates one_chair from solo_doctor, drops `|| doctors.length === 1`,
 *    and avoids phantom DEFAULT_SOLO_CHAIR when rawChairs is explicitly [].
 * 3. [F-20 & F-27] isSoloClinicContext, getClinicProfileLabelByMode, createOfflineFallbackDashboard,
 *    and EditorStaffChairSection keep one_chair distinct and drop truncate on DenteButton labels.
 * 4. [F-19] onboardingStore.setOperationalMode preserves chairs & schedule; finishWizard surfaces
 *    seedStarterPricelist failure honestly; hasDentalLab is detached from one_chair.
 * 5. [F-23] inferRussianTimezoneFromClinicRequisites never maps non-RU clinics to RU timezones.
 * 6. [F-26] useHardwareSettings.setLowSpecMode/setNodeRole skip includeProtectedFields without staffToken.
 * 7. [F-22] readDocumentSnapshotOutcome, useUkepSignLogic, and signPortalConsentViaOtpApi surface pending_retry warnings.
 * 8. [F-17] onboardingV2CompleteResponseSchema accepts one_chair/pendingInvites/pendingCredentials,
 *    and ClinicLaunchSuccessScreen displays tempPin & invite links with zero disabled buttons.
 * 9. [F-27] settingsTabs exposes insurance as "Страховые компании" outside "stock".
 * 10. [F-27] useLoungeQueueState sets connectionError on 200 OK with malformed queue JSON.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard } from "@dental/shared";
import { settingsTabs } from "../constants/uiPreferencesConstants";
import { onClinicEvent, type ToastPayload } from "../lib/clinicEventBus";
import { getClinicProfileLabelByMode } from "../lib/clinicProfileCatalog";
import { DENTE_CLINIC_TOKEN_KEY, DENTE_STAFF_TOKEN_KEY, safeLocalStorageRemoveItem, safeLocalStorageSetItem } from "../lib/safeLocalStorage";
import { isPlainRecord } from "../lib/apiResponseHandler";
import { readDocumentSnapshotOutcome } from "../components/documents/services/documentsApiClient";
import { useLoungeQueueState } from "../components/lounge/useLoungeQueueState";
import { EditorStaffChairSection } from "../components/schedule/appointmentEditor/EditorStaffChairSection";
import { DEFAULT_SOLO_CHAIR } from "../components/schedule/grid/gridConstants";
import { useChairDutyStaff } from "../components/schedule/grid/chairDuty/useChairDutyStaff";
import { createTestDashboard } from "../components/schedule/__tests__/scheduleTestFixtures";
import { ClinicLaunchSuccessScreen } from "../features/settings-onboarding/onboarding/ClinicLaunchStep3TeamAndLaunch";
import { inferRussianTimezoneFromClinicRequisites } from "../features/settings-onboarding/onboarding/onboardingV2Api";
import { onboardingV2CompleteResponseSchema } from "../features/settings-onboarding/onboarding/onboardingV2Types";
import { isSoloClinicContext } from "../features/settings-onboarding/shell/types";
import { useTreatmentContractActions } from "../hooks/domains/documents/useTreatmentContractActions";
import { useHardwareSettings } from "../hooks/useHardwareSettings";
import { useWorkspaceProfileStore } from "../hooks/useWorkspaceProfile";
import { createOfflineFallbackDashboard } from "../services/offline/storage/idbClinicDashboard";
import { signPortalConsentViaOtpApi } from "../services/portalApi";
import { useOnboardingStore } from "../store/onboardingStore";
import { settingsTabFromHash } from "../utils/routeUtils";
import { createHookRunner } from "./helpers/reactHookTestRunner";
import { hasDisabledButtonAttr } from "./helpers/htmlButtonAssertions";

function makeStaff(id: string, fullName: string, role: "doctor" | "assistant" = "doctor") {
	return {
		id,
		organizationId: "org-b612",
		fullName,
		role,
		specialties: [],
		phone: null,
		email: null,
		active: true,
		canSignMedicalRecords: role === "doctor",
		canManageMoney: false,
		canManageImports: false,
		color: "#0d9488",
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
	};
}

function makeChair(id: string, name: string) {
	return {
		id,
		organizationId: "org-b612",
		name,
		color: "#0d9488",
		active: true,
		room: null,
		notes: null,
		specialization: null,
		hasXraySensor: false,
		hasMicroscope: false,
		hasSurgeryKit: false,
	};
}

async function flushMicrotasks(ticks = 6): Promise<void> {
	for (let i = 0; i < ticks; i++) {
		await Promise.resolve();
	}
}

describe("Batch612 (Audit58-RO): Day-1 presets, one_chair, checklist hrefs, pending_retry, hardware auth", () => {
	const origFetch = globalThis.fetch;

	beforeEach(() => {
		useOnboardingStore.getState().resetWizard();
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
	});

	afterEach(() => {
		globalThis.fetch = origFetch;
		useOnboardingStore.getState().resetWizard();
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
	});

	it("1. [F-24] canonical onboarding checklist hrefs round-trip to valid settingsTabs IDs", () => {
		const validIds = new Set<string>(settingsTabs.map((t) => t.id));
		const expectedPairs: ReadonlyArray<readonly [string, string]> = [
			["/settings/clinic", "clinic"],
			["/settings/prices", "prices"],
			["/settings/staff", "staff"],
			["/settings/hardware", "hardware"],
		];
		for (const [href, expectedId] of expectedPairs) {
			const normalized = href.replace(/^\/+/, "");
			const subTab = normalized.split("/")[1];
			assert.ok(subTab && validIds.has(subTab), `${href} must map to a registered settingsTabs id`);
			assert.equal(settingsTabFromHash(`#settings?subTab=${subTab}`), expectedId);
			assert.equal(settingsTabFromHash(`#${normalized}`), expectedId);
		}
	});

	it("2. [F-20] useChairDutyStaff never collapses 3-chair/one_chair clinics to solo_doctor or creates phantom chairs for []", () => {
		const threeChairOneDoctor: Dashboard = createTestDashboard({
			clinicSettings: {
				profile: { mode: "small_clinic" },
				chairs: [makeChair("c1", "Кресло 1"), makeChair("c2", "Кресло 2"), makeChair("c3", "Кресло 3")],
				staff: [makeStaff("d1", "Орлова А. В.", "doctor")],
			},
		});
		const r1 = createHookRunner(() => useChairDutyStaff(threeChairOneDoctor));
		try {
			r1.render(undefined);
			assert.equal(r1.getResult().isSoloMode, false);
			assert.equal(r1.getResult().isSoloDoctor, false, "3-chair small_clinic with 1 doctor must NOT be solo_doctor");
			assert.equal(r1.getResult().isZeroChairs, false);
			assert.equal(r1.getResult().effectiveChairs.length, 3);
		} finally {
			r1.unmount();
		}

		const oneChairOneDoctor: Dashboard = createTestDashboard({
			clinicSettings: {
				profile: { mode: "one_chair" },
				chairs: [makeChair("c1", "Кабинет 1")],
				staff: [makeStaff("d1", "Орлова А. В.", "doctor")],
			},
		});
		const r2 = createHookRunner(() => useChairDutyStaff(oneChairOneDoctor));
		try {
			r2.render(undefined);
			assert.equal(r2.getResult().isSoloMode, false, "one_chair is NOT solo_doctor");
			assert.equal(r2.getResult().isSoloDoctor, false);
		} finally {
			r2.unmount();
		}

		const explicitZeroChairsSolo: Dashboard = createTestDashboard({
			clinicSettings: {
				profile: { mode: "solo_doctor" },
				chairs: [],
				staff: [makeStaff("d1", "Орлова А. В.", "doctor")],
			},
		});
		const r3 = createHookRunner(() => useChairDutyStaff(explicitZeroChairsSolo));
		try {
			r3.render(undefined);
			assert.equal(r3.getResult().isZeroChairs, true, "Explicit chairs: [] must show empty state");
			assert.deepEqual(r3.getResult().effectiveChairs, [], "Explicit chairs: [] must not invent DEFAULT_SOLO_CHAIR");
		} finally {
			r3.unmount();
		}

		const undefinedChairsSolo: Dashboard = createTestDashboard({
			clinicSettings: {
				profile: { mode: "solo_doctor" },
				staff: [makeStaff("d1", "Орлова А. В.", "doctor")],
			},
		});
		const undefinedRawChairsSolo: Dashboard = {
			...undefinedChairsSolo,
			clinicSettings: Object.assign({}, undefinedChairsSolo.clinicSettings, { chairs: undefined }),
		};
		const r4 = createHookRunner(() => useChairDutyStaff(undefinedRawChairsSolo));
		try {
			r4.render(undefined);
			assert.equal(r4.getResult().isZeroChairs, false);
			assert.equal(r4.getResult().effectiveChairs[0]?.id, DEFAULT_SOLO_CHAIR.id);
			assert.equal(r4.getResult().isSoloDoctor, true);
		} finally {
			r4.unmount();
		}
	});

	it("3. [F-20 & F-27] one_chair stays separate in settings shell, labels, offline dashboard & EditorStaffChairSection", () => {
		assert.equal(isSoloClinicContext({ clinicMode: "one_chair" }), false);
		assert.equal(isSoloClinicContext({ clinicMode: "solo_doctor" }), true);
		assert.equal(getClinicProfileLabelByMode("one_chair"), "Один кабинет");
		assert.equal(getClinicProfileLabelByMode("solo_doctor"), "Личная практика");

		const offlineOneChair = createOfflineFallbackDashboard({
			organizationId: "org-real-b612",
			clinicName: "Кабинет Б612",
			mode: "one_chair",
			withDemoData: false,
		});
		assert.equal(offlineOneChair.clinicSettings?.profile?.mode, "one_chair");
		assert.equal(offlineOneChair.shiftIntelligence?.modeFit?.mode, "one_chair");
		assert.equal(offlineOneChair.shiftIntelligence?.modeFit?.title, "Один кабинет");

		const html = renderToStaticMarkup(
			React.createElement(EditorStaffChairSection, {
				appointment: {
					id: "appt-1",
					organizationId: "org-b612",
					patientId: "pat-1",
					doctorUserId: "d1",
					chairId: "c1",
					startsAt: "2027-01-10T09:00:00.000Z",
					endsAt: "2027-01-10T10:00:00.000Z",
					status: "planned",
					reason: "Осмотр",
					createdAt: "2027-01-01T00:00:00.000Z",
					updatedAt: "2027-01-01T00:00:00.000Z",
				},
				dashboard: createTestDashboard({
					clinicSettings: { profile: { mode: "one_chair" } },
				}),
				appointmentDraft: {
					doctorUserId: "d1",
					assistantUserId: "",
					chairId: "c1",
					startsAt: "2027-01-10T09:00",
					endsAt: "2027-01-10T10:00",
					status: "planned",
					reason: "Осмотр",
				},
				activeAssistants: [makeStaff("a1", "Смирнова Мария", "assistant")],
				activeChairs: [makeChair("c1", "Кабинет 1")],
				updateAppointmentScheduleDraft: () => {},
			}),
		);
		assert.ok(html.includes("Ассистент"), "one_chair with real assistant must render assistant selector");
		assert.ok(html.includes("Смирнова Мария"));
		assert.equal(html.includes("truncate"), false, "EditorStaffChairSection buttons must not truncate labels");
	});

	it("4. [F-19] onboardingStore preserves chairs/schedule on mode switch, surfaces seed failure & keeps lab on one_chair", async () => {
		const store = useOnboardingStore.getState();
		store.addChair("Кресло 2", "surgeon");
		store.addChair("Кресло 3", "orthopedist");
		store.updateSchedule({ workdayStart: "08:15", workdayEnd: "19:30" });
		store.setOperationalMode("solo_doctor");
		const afterSwitch = useOnboardingStore.getState();
		assert.equal(afterSwitch.chairs.length, 3, "Mode switch must NOT delete existing chairs");
		assert.equal(afterSwitch.schedule.workdayStart, "08:15", "Mode switch must NOT overwrite schedule start");
		assert.equal(afterSwitch.schedule.workdayEnd, "19:30", "Mode switch must NOT overwrite schedule end");

		const toasts: ToastPayload[] = [];
		const unsub = onClinicEvent("toast:show", (payload) => toasts.push(payload));
		const calledUrls: string[] = [];
		useOnboardingStore.getState().updateProfile({ clinicName: "Один Кабинет ЗТЛ", mode: "one_chair" });
		globalThis.fetch = (async (input) => {
			const url = String(input);
			calledUrls.push(url);
			if (url === "/api/pricelist/seed-standard-catalog") {
				return new Response(JSON.stringify({ message: "Хранилище недоступно" }), {
					status: 503,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(JSON.stringify({ success: true }), { status: 200 });
		}) as typeof fetch;

		try {
			const ok = await useOnboardingStore.getState().finishWizard();
			assert.equal(ok, true);
			assert.equal(calledUrls[0], "/api/pricelist/seed-standard-catalog");
			assert.equal(useOnboardingStore.getState().seedStatus, "error");
			assert.ok(useOnboardingStore.getState().submitError?.includes("прайс-лист не загрузился"));
			assert.equal(useWorkspaceProfileStore.getState().hasDentalLab, true, "one_chair must NOT disable Dental Lab");
			assert.ok(
				toasts.some((t) => t.type === "warning" && t.text.includes("прайс-лист не загрузился")),
				"Must warn honestly instead of showing only green success toast",
			);
		} finally {
			unsub();
		}
	});

	it("5. [F-23] inferRussianTimezoneFromClinicRequisites never maps non-RU clinics to Russian timezones", () => {
		assert.equal(inferRussianTimezoneFromClinicRequisites("390123456789", "ул. Абая 10", "Asia/Almaty", "KZ"), "Asia/Almaty");
		assert.equal(inferRussianTimezoneFromClinicRequisites("720123456789", "Tashkent", "Asia/Tashkent", "UZ"), "Asia/Tashkent");
		assert.equal(inferRussianTimezoneFromClinicRequisites("390123456789", "Berlin", "Europe/Berlin", "DE"), "Europe/Berlin");
		assert.equal(inferRussianTimezoneFromClinicRequisites("390123456789", "Dubai", "Asia/Dubai", "AE"), "Asia/Dubai");
		assert.equal(inferRussianTimezoneFromClinicRequisites("720123456789", "г. Алматы, пр. Достык", "Asia/Almaty"), "Asia/Almaty");
		assert.equal(inferRussianTimezoneFromClinicRequisites("6316000001", "г. Самара", "Europe/Moscow"), "Europe/Samara");
		assert.equal(inferRussianTimezoneFromClinicRequisites("6316000001", "", "Europe/Moscow", "RU"), "Europe/Samara");
	});

	it("6. [F-26] useHardwareSettings.setLowSpecMode & setNodeRole never send protected fields without staffToken", async () => {
		const origWindow = Reflect.get(globalThis, "window");
		const origNavigator = Reflect.get(globalThis, "navigator");
		const fakeWin = {
			addEventListener: () => {},
			removeEventListener: () => {},
			localStorage: {
				getItem: () => null,
				setItem: () => {},
				removeItem: () => {},
			},
		};
		Reflect.set(globalThis, "window", fakeWin);
		if (!origNavigator) {
			Reflect.set(globalThis, "navigator", { userAgent: "node-test" });
		}
		safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, "clinic-only-token-b612");
		const sentBodies: Array<Record<string, unknown>> = [];
		const toasts: ToastPayload[] = [];
		const unsub = onClinicEvent("toast:show", (payload) => toasts.push(payload));
		globalThis.fetch = (async (input, init) => {
			if (String(input).includes("/workstations/heartbeat") && typeof init?.body === "string") {
				const parsedBody: unknown = JSON.parse(init.body);
				if (isPlainRecord(parsedBody)) {
					sentBodies.push(parsedBody);
				}
				return new Response(
					JSON.stringify({
						workstation: {
							id: "ws-1",
							displayName: "ПК",
							nodeRole: "kiosk",
							lowSpecOverride: "force_low_spec",
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ success: true, devices: [] }), { status: 200 });
		}) as typeof fetch;

		const runner = createHookRunner(() => useHardwareSettings());
		try {
			runner.render(undefined);
			await flushMicrotasks();
			const prePinCount = sentBodies.length;
			await runner.getResult().setLowSpecMode("force_low_spec");
			await runner.getResult().setNodeRole("kiosk");
			assert.equal(sentBodies.length, prePinCount, "Must not send protected workstation PATCH without staffToken");
			assert.ok(toasts.some((t) => t.type === "info" && t.text.includes("PIN")));

			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-token-b612");
			await runner.getResult().setLowSpecMode("force_low_spec");
			await runner.getResult().setNodeRole("kiosk");
			const last = sentBodies.at(-1);
			assert.ok(last && last.lowSpecOverride === "force_low_spec" && last.nodeRole === "kiosk");
		} finally {
			unsub();
			runner.unmount();
			if (origWindow === undefined) Reflect.deleteProperty(globalThis, "window");
			else Reflect.set(globalThis, "window", origWindow);
			if (origNavigator === undefined) Reflect.deleteProperty(globalThis, "navigator");
		}
	});

	it("7. [F-22] document snapshotStatus=pending_retry surfaces warnings across helper, portalApi, and hook", async () => {
		const outcome = readDocumentSnapshotOutcome({
			success: true,
			data: { snapshotStatus: "pending_retry", snapshotWarning: "Копия отложена" },
		});
		assert.deepEqual(outcome, { status: "pending_retry", warning: "Копия отложена" });

		const fallbackOutcome = readDocumentSnapshotOutcome({ snapshotStatus: "pending_retry" });
		assert.equal(fallbackOutcome.status, "pending_retry");
		assert.ok(fallbackOutcome.warning && fallbackOutcome.warning.includes("архивная копия"));

		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					success: true,
					snapshotStatus: "pending_retry",
					snapshotWarning: "Согласие подписано, архив ожидает повторной записи.",
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;

		const portalRes = await signPortalConsentViaOtpApi("consent-1", "123456", "portal-tok");
		assert.equal(portalRes.success, true);
		assert.equal(portalRes.snapshotStatus, "pending_retry");
		assert.equal(portalRes.snapshotWarning, "Согласие подписано, архив ожидает повторной записи.");

		// Verify useTreatmentContractActions emits warning toast (not plain success) on pending_retry
		const toasts: ToastPayload[] = [];
		const unsub = onClinicEvent("toast:show", (payload) => toasts.push(payload));
		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					success: true,
					snapshotStatus: "pending_retry",
					snapshotWarning: "Подпись УКЭП сохранена, печатная копия ожидает повтора.",
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;

		const runner = createHookRunner(() =>
			useTreatmentContractActions({
				dashboard: null,
				auth: {
					denteClinicalMutationHeaders: (extra) => ({ ...(extra ?? {}) }),
					denteClinicalReadHeaders: (extra) => ({ ...(extra ?? {}) }),
				},
				activeDoctor: null,
				documentStatusSavingId: null,
				setDocumentStatusSavingId: () => {},
				documentIssueConfirmation: null,
				documentIssueSignedAt: "",
				setDocumentIssueSignedAt: () => {},
				documentIssueRecipientFullName: "",
				setDocumentIssueRecipientFullName: () => {},
				documentIssueRecipientRole: "",
				setDocumentIssueRecipientRole: () => {},
				documentIssueStaffFullName: "",
				setDocumentIssueStaffFullName: () => {},
				documentIssueStaffRole: "",
				setDocumentIssueStaffRole: () => {},
				setDocumentIssueIdentityChecked: () => {},
				setDocumentIssueDocumentOpenedAndChecked: () => {},
				setDocumentIssueRecipientSigned: () => {},
				setDocumentIssueClinicSigned: () => {},
				documentIssueNote: "",
				setDocumentIssueNote: () => {},
				setDocumentIssueConfirmationId: () => {},
				documentIssueSignatureMode: "paper_signed",
				setDocumentAuditFacts: () => {},
				setError: () => {},
				setDocumentVoidConfirmationId: () => {},
				documentVoidReason: "",
				setDocumentVoidReason: () => {},
			}),
		);
		try {
			runner.render(undefined);
			const okTablet = await runner.getResult().signDocumentWithTablet("doc-b612", "<svg/>");
			assert.equal(okTablet, true);
			const okUkep = await runner.getResult().signDocumentUkep("doc-b612", { pkcs7Signature: "MIIB" });
			assert.equal(okUkep, true);
			assert.equal(toasts.length, 2);
			assert.equal(toasts[0]?.type, "warning");
			assert.equal(toasts[1]?.type, "warning");
			assert.ok(toasts[0]?.text.includes("ожидает повтора"));
			assert.ok(toasts[1]?.text.includes("ожидает повтора"));
		} finally {
			unsub();
			runner.unmount();
		}
	});

	it("8. [F-17] onboardingV2CompleteResponseSchema accepts one_chair/invites/tempPins and SuccessScreen renders them", () => {
		const parsed = onboardingV2CompleteResponseSchema.parse({
			success: true,
			clinicId: "11111111-1111-4111-8111-111111111111",
			mode: "one_chair",
			timezone: "Europe/Moscow",
			chairsCount: 1,
			servicesCreatedCount: 2,
			staffCreatedCount: 2,
			pendingInvites: [
				{
					email: "doc@clinic.example",
					role: "doctor",
					inviteLink: "/#/auth/accept-invite?token=abc",
					expiresAt: "2027-01-20T00:00:00.000Z",
				},
			],
			pendingCredentials: [
				{
					fullName: "Соколова Елена",
					role: "doctor",
					tempPin: "482913",
					note: "Передайте сотруднику один раз",
				},
			],
			onboardingCompleted: true,
		});

		const html = renderToStaticMarkup(
			React.createElement(ClinicLaunchSuccessScreen, {
				result: parsed,
				clinicProfile: { name: "Клиника Б612", timezone: "Europe/Moscow" },
				onStartTrainingSandbox: () => {},
				isStartingSandbox: false,
				sandboxError: null,
			}),
		);
		assert.ok(html.includes('data-testid="clinic-launch-pending-credentials-card"'));
		assert.ok(html.includes("482913"));
		assert.ok(html.includes('data-testid="clinic-launch-pending-invites-card"'));
		assert.ok(html.includes("/#/auth/accept-invite?token=abc"));
		assert.equal(hasDisabledButtonAttr(html), false);
	});

	it("9. [F-27] settingsTabs exposes insurance as 'Страховые компании' in group 'main'", () => {
		const ins = settingsTabs.find((t) => t.id === "insurance");
		assert.ok(ins);
		assert.equal(ins.title, "Страховые компании");
		assert.equal(ins.group, "main");
	});

	it("10. [F-27] useLoungeQueueState sets connectionError when 200 OK returns malformed payload", async () => {
		const origDoc = Reflect.get(globalThis, "document");
		Reflect.set(globalThis, "document", {
			fullscreenElement: null,
			addEventListener: () => {},
			removeEventListener: () => {},
			documentElement: { requestFullscreen: async () => {} },
			exitFullscreen: async () => {},
		});
		safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, "clinic-lounge-b612");
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;

		const runner = createHookRunner(() => useLoungeQueueState());
		try {
			runner.render(undefined);
			await flushMicrotasks(10);
			runner.render(undefined);
			assert.ok(
				runner.getResult().connectionError?.includes("некорректный ответ"),
				`Expected connectionError on malformed 200 JSON, got: ${String(runner.getResult().connectionError)}`,
			);
		} finally {
			runner.unmount();
			if (origDoc === undefined) Reflect.deleteProperty(globalThis, "document");
			else Reflect.set(globalThis, "document", origDoc);
		}
	});
});
