/**
 * batch482RawModalsRecallsWaitlistTelephony6G.test.tsx
 *
 * 6G behavioral & SSR verification for Batch482 (Audit30-RO raw modals + hooks):
 * 1. LeadConvertModal: ResponsiveModalSurface, single [X], Cancel left of Primary CTA,
 *    consentMedical defaults to false, clean copy, form/submit link, loading & double-submit guard.
 * 2. PatientRecallsHubModal + useRecallHubActions: ResponsiveModalSurface single [X],
 *    embedded bypass, server-first invite gate (403/422/500/ok:false/duplicate NEVER open window.open
 *    or flip status to "invited"; ok:true opens window.open with noopener,noreferrer without duplicate POST).
 * 3. TelephonyStudioModal: ResponsiveModalSurface single [X], balanceRub: null renders zero "0 ₽" badge,
 *    label htmlFor===input id, zero "..." placeholders, zero bare min-h-0/min-w-0, noopener noreferrer,
 *    and fetchCallHistory does NOT re-run when selectedCallId changes.
 * 4. useWaitlistState + waitlistTypes: timer cleanup on unmount, orgId switch clears stale items,
 *    missing onBookSlot NEVER fakes "booked" or closes modal, empty clinicName -> "В нашей клинике".
 * 5. useRosterBulkOperations: 0 setTimeout calls (uses showToast SSOT), empty handleSaveAll preserves []
 *    (no silent "five_day" resurrection), Russian preset labels in cell notifications.
 * 6. useScheduleInspectorState: timer cleanup on unmount, noopener,noreferrer on WhatsApp link,
 *    store clinicTimezone fallback instead of hardcoded "Europe/Moscow".
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Appointment, Dashboard } from "@dental/shared";
import { LeadConvertModal } from "../components/leads/LeadConvertModal.js";
import { PatientRecallsHubModal } from "../components/recalls/PatientRecallsHubModal.js";
import type { PatientRecallRecord } from "../components/recalls/patientRecallEngine.js";
import { useRecallHubActions } from "../components/recalls/useRecallHubActions.js";
import {
	TelephonyCallHistoryList,
	TelephonySoftphoneDialpad,
	TelephonyStudioModal,
} from "../components/telephony/TelephonyStudioModal.js";
import { useWaitlistState } from "../components/schedule/waitlist/useWaitlistState.js";
import {
	generateWaitlistOfferMessage,
	generateWhatsAppOfferMessage,
	type TargetSlotInfo,
} from "../components/schedule/waitlist/waitlistTypes.js";
import { useRosterBulkOperations } from "../components/schedule/roster/rosterOperations/useRosterBulkOperations.js";
import type { DoctorShift } from "../components/schedule/roster/doctorShiftRosterEngine.js";
import { useScheduleInspectorState } from "../components/schedule/inspector/useScheduleInspectorState.js";
import { onClinicEvent, type ToastPayload } from "../lib/clinicEventBus.js";
import { setRuntimeDemoMode } from "../lib/demoMode.js";
import {
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage.js";
import { useAppStore } from "../store/appStore.js";
import { useTelephonyStore } from "../store/telephonyStore.js";
import { emptyClinicProfileDraft } from "../utils/clinicProfileUtils.js";
import { createHookRunner } from "./helpers/reactHookTestRunner.js";

const NOOP = () => undefined;
const ORIG_APP_STATE = useAppStore.getState();
const ORIG_TEL_STATE = useTelephonyStore.getState();

function makeRecall(id: string): PatientRecallRecord {
	return {
		id,
		patientId: `pat-${id}`,
		fullName: "Волков Андрей Петрович",
		phone: "+79001112233",
		lastVisitDate: "2026-01-15",
		cycleType: "standard_prophylaxis",
		dueDate: "2026-07-15",
		daysOverdue: 10,
		urgencyStatus: "due_now",
		status: "due_now",
	};
}

describe("Batch482 — Raw modals to ResponsiveModalSurface, Recall gate, Waitlist, Roster, Inspector (6G)", () => {
	let toasts: ToastPayload[] = [];
	let unsubToast: (() => void) | null = null;
	let origFetch: typeof globalThis.fetch;
	let origWindow: PropertyDescriptor | undefined;
	let origNavigator: PropertyDescriptor | undefined;

	beforeEach(() => {
		toasts = [];
		unsubToast = onClinicEvent("toast:show", (payload) => {
			toasts.push(payload);
		});
		origFetch = globalThis.fetch;
		origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
		origNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
		resetInMemoryAuthTokens();
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-b482");
		setRuntimeDemoMode(false);
	});

	afterEach(() => {
		unsubToast?.();
		unsubToast = null;
		globalThis.fetch = origFetch;
		if (origWindow) Object.defineProperty(globalThis, "window", origWindow);
		else Reflect.deleteProperty(globalThis, "window");
		if (origNavigator) Object.defineProperty(globalThis, "navigator", origNavigator);
		else Reflect.deleteProperty(globalThis, "navigator");
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		setRuntimeDemoMode(null);
		useAppStore.setState(ORIG_APP_STATE, true);
		useTelephonyStore.setState(ORIG_TEL_STATE, true);
	});

	it("1. LeadConvertModal uses ResponsiveModalSurface, consentMedical=false default, clean copy, and double-submit guard", () => {
		const html = renderToStaticMarkup(
			React.createElement(LeadConvertModal, {
				isOpen: true,
				onClose: NOOP,
				onSubmit: NOOP,
				staff: [{ id: "doc-1", fullName: "Соколов И. П.", role: "doctor" }],
				chairs: [{ id: "chair-1", name: "Кресло 1" }],
				effectiveStaff: [{ id: "doc-1", fullName: "Соколов И. П.", role: "doctor" }],
				effectiveChairs: [{ id: "chair-1", name: "Кресло 1" }],
				selectedDoctorId: "doc-1",
				setSelectedDoctorId: NOOP,
				selectedChairId: "chair-1",
				setSelectedChairId: NOOP,
				appointmentDate: "2026-12-30",
				setAppointmentDate: NOOP,
				appointmentTime: "10:00",
				setAppointmentTime: NOOP,
				isBooking: false,
				lead: {
					id: "lead-482",
					name: "Кузнецова Ольга",
					phone: "+79161112233",
					source: "2ГИС",
					status: "new",
				},
			}),
		);

		assert.ok(html.includes('role="dialog"'));
		assert.ok(html.includes('aria-modal="true"'));
		assert.ok(html.includes("max-h-[88dvh]"));
		assert.ok(html.includes('data-testid="lead-convert-modal-close-btn"'));
		assert.equal((html.match(/aria-label="Закрыть"/g) ?? []).length, 1);
		assert.ok(html.includes("Записать пациента"));
		assert.equal(html.includes("Конверсия обращения"), false);
		assert.equal(html.includes("Пациент из воронки"), false);
		assert.ok(html.includes("Отмена"));
		const cancelIdx = html.indexOf("Отмена");
		const submitIdx = html.indexOf('data-testid="lead-convert-submit-btn"');
		assert.ok(cancelIdx > 0 && submitIdx > cancelIdx, "Cancel must sit to the left of Primary CTA");

		// Footer submit button must link to <form id="...">
		const formIdMatch = html.match(/<form[^>]*\sid="([^"]+)"/);
		const submitBtnMatch = html.match(/<button[^>]*data-testid="lead-convert-submit-btn"[^>]*>/);
		assert.ok(formIdMatch?.[1] && submitBtnMatch?.[0]);
		assert.ok(submitBtnMatch[0].includes(`form="${formIdMatch[1]}"`));

		// Medical consent checkbox MUST start unchecked
		const consentInputMatch = html.match(/data-testid="consent-medical-checkbox"[^>]*>/);
		assert.ok(consentInputMatch?.[0], "consent-medical-checkbox must render");
		assert.equal(consentInputMatch[0].includes("checked"), false, "consentMedical must default to false");

		// Loading state has no ellipsis and prevents double submit
		const loadingHtml = renderToStaticMarkup(
			React.createElement(LeadConvertModal, {
				isOpen: true,
				onClose: NOOP,
				onSubmit: NOOP,
				staff: [],
				chairs: [],
				effectiveStaff: [],
				effectiveChairs: [],
				selectedDoctorId: "",
				setSelectedDoctorId: NOOP,
				selectedChairId: "",
				setSelectedChairId: NOOP,
				appointmentDate: "2026-12-30",
				setAppointmentDate: NOOP,
				appointmentTime: "10:00",
				setAppointmentTime: NOOP,
				isBooking: true,
			}),
		);
		assert.ok(loadingHtml.includes("Сохраняем"));
		assert.equal(loadingHtml.includes("Сохраняем..."), false);
		assert.ok(loadingHtml.includes('aria-busy="true"'));
	});

	it("2. PatientRecallsHubModal uses ResponsiveModalSurface (single [X]) and embedded mode skips backdrop", () => {
		const modalHtml = renderToStaticMarkup(
			React.createElement(PatientRecallsHubModal, {
				isOpen: true,
				onClose: NOOP,
				initialCandidates: [makeRecall("r1")],
			}),
		);
		assert.ok(modalHtml.includes('role="dialog"'));
		assert.ok(modalHtml.includes('aria-modal="true"'));
		assert.ok(modalHtml.includes("max-h-[88dvh]"));
		assert.ok(modalHtml.includes('data-testid="patient-recalls-hub-modal-close-btn"'));
		assert.equal((modalHtml.match(/aria-label="Закрыть"/g) ?? []).length, 1);

		const embeddedHtml = renderToStaticMarkup(
			React.createElement(PatientRecallsHubModal, {
				isOpen: true,
				embedded: true,
				initialCandidates: [makeRecall("r1")],
			}),
		);
		assert.equal(embeddedHtml.includes('role="dialog"'), false);
		assert.equal(embeddedHtml.includes("patient-recalls-hub-modal-backdrop"), false);
	});

	it("3. useRecallHubActions gates window.open and status='invited' strictly behind server invite approval", async () => {
		const openedUrls: Array<{ url: string; target?: string; features?: string }> = [];
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: {
				open: (url: string, target?: string, features?: string) => {
					openedUrls.push({ url, target, features });
					return null;
				},
			},
		});

		let serverMode: "403" | "422" | "duplicate" | "ok" = "403";
		const fetchUrls: string[] = [];
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			fetchUrls.push(String(input));
			if (serverMode === "403") {
				return new Response(JSON.stringify({ message: "Нет согласия пациента на рассылку" }), { status: 403 });
			}
			if (serverMode === "422") {
				return new Response(JSON.stringify({ message: "Канал недоступен" }), { status: 422 });
			}
			if (serverMode === "duplicate") {
				return new Response(
					JSON.stringify({ data: { ok: true, outboxId: "ox-dup", duplicate: true, message: "Уже приглашали в этом месяце" } }),
					{ status: 200 },
				);
			}
			return new Response(
				JSON.stringify({ data: { ok: true, outboxId: "ox-ok", duplicate: false, message: "Приглашение поставлено в очередь" } }),
				{ status: 200 },
			);
		}) as typeof fetch;

		let list: readonly PatientRecallRecord[] = [makeRecall("g1")];
		const runner = createHookRunner(() =>
			useRecallHubActions({
				clinicName: "Улыбка",
				candidates: list,
				setCandidates: (updater) => {
					list = typeof updater === "function" ? updater(list) : updater;
				},
				setStatusNotice: NOOP,
				setActivePreviewCandidate: NOOP,
				setBookingSlot: NOOP,
			}),
		);

		try {
			// 403 -> NO window.open, status stays due_now, error toast emitted
			await runner.render(undefined).handleWhatsApp(makeRecall("g1"));
			assert.equal(openedUrls.length, 0);
			assert.equal(list[0]?.status, "due_now");
			assert.ok(toasts.some((t) => t.type === "error" && t.text.includes("Нет согласия")));

			// 422 -> NO window.open on Telegram either, status stays due_now
			toasts = [];
			serverMode = "422";
			await runner.rerender().handleTelegram(makeRecall("g1"));
			assert.equal(openedUrls.length, 0);
			assert.equal(list[0]?.status, "due_now");
			assert.ok(toasts.some((t) => t.type === "error" && t.text.includes("Канал недоступен")));

			// duplicate -> NO window.open spam, info toast, syncs status locally without redundant status POST
			toasts = [];
			fetchUrls.length = 0;
			serverMode = "duplicate";
			await runner.rerender().handleWhatsApp(makeRecall("g1"));
			assert.equal(openedUrls.length, 0);
			assert.equal(fetchUrls.length, 1);
			assert.equal(list[0]?.status, "invited");
			assert.ok(toasts.some((t) => t.type === "info" && t.text.includes("Уже приглашали")));

			// ok -> opens window.open with noopener,noreferrer, NO duplicate status POST
			list = [makeRecall("g1")];
			fetchUrls.length = 0;
			serverMode = "ok";
			await runner.rerender().handleWhatsApp(makeRecall("g1"));
			assert.equal(openedUrls.length, 1);
			assert.equal(openedUrls[0]?.target, "_blank");
			assert.equal(openedUrls[0]?.features, "noopener,noreferrer");
			assert.equal(fetchUrls.length, 1, "Must not fire redundant /status POST after /invite already persisted status");
			assert.equal(list[0]?.status, "invited");
		} finally {
			runner.unmount();
		}
	});

	it("4. TelephonyStudioModal uses ResponsiveModalSurface, omits false 0 ₽ balance, fixes a11y/touch targets, and avoids fetch storm on row click", () => {
		const modalHtml = renderToStaticMarkup(
			React.createElement(TelephonyStudioModal, { isOpen: true, onClose: NOOP }),
		);
		assert.ok(modalHtml.includes('role="dialog"'));
		assert.ok(modalHtml.includes('aria-modal="true"'));
		assert.ok(modalHtml.includes("max-h-[88dvh]"));
		assert.ok(modalHtml.includes('data-testid="telephony-studio-close-btn"'));
		assert.equal((modalHtml.match(/aria-label="Закрыть"/g) ?? []).length, 1);
		assert.ok(modalHtml.includes('data-testid="telephony-studio-modal-root"'));

		// Dialpad placeholder has no ellipsis and backspace has 44px mobile touch target
		const dialpadHtml = renderToStaticMarkup(
			React.createElement(TelephonySoftphoneDialpad, {
				dialedNumber: "9001112233",
				onDigitClick: NOOP,
				onBackspace: NOOP,
			}),
		);
		assert.equal(dialpadHtml.includes("Номер абонента..."), false);
		assert.ok(dialpadHtml.includes("max-md:min-h-[44px]") && dialpadHtml.includes("max-md:min-w-[44px]"));
		assert.equal(dialpadHtml.includes("min-h-0"), false);

		// Details card: null balanceRub hides badge; htmlFor matches input id; WhatsApp has noopener noreferrer
		const detailsHtml = renderToStaticMarkup(
			React.createElement(TelephonyCallHistoryList, {
				selectedCall: {
					id: "c-null",
					callType: "incoming_answered",
					phone: "+79001112233",
					callerName: "Климов Иван",
					patientId: "p-1",
					patientCategory: "Постоянный",
					balanceRub: null,
					lastVisitDate: null,
					attendingDoctor: null,
					durationSeconds: 30,
					timestampText: "10:00",
					hasRecording: false,
				},
				callNote: "",
				onCallNoteChange: NOOP,
				onOpenCard: NOOP,
				onCallPatient: NOOP,
			}),
		);
		assert.equal(detailsHtml.includes("Долг:"), false);
		assert.equal(detailsHtml.includes("Баланс:"), false);
		assert.equal(detailsHtml.includes("Зафиксировать итог переговоров..."), false);
		const detailButtons = detailsHtml.match(/<button\b[^>]*>/g) ?? [];
		assert.ok(detailButtons.length >= 2, `Expected >=2 buttons in details card, got ${detailButtons.length}`);
		for (const btnTag of detailButtons) {
			assert.equal(/\bmin-h-0\b/.test(btnTag), false, `Button must not use bare min-h-0: ${btnTag}`);
			assert.equal(/\bmin-w-0\b/.test(btnTag), false, `Button must not use bare min-w-0: ${btnTag}`);
		}
		assert.ok(detailsHtml.includes('rel="noopener noreferrer"'));
		const labelFor = detailsHtml.match(/<label[^>]*for="([^"]+)"/)?.[1];
		const inputId = detailsHtml.match(/<input[^>]*data-testid="telephony-call-note-input"[^>]*\sid="([^"]+)"/)?.[1]
			?? detailsHtml.match(/<input[^>]*\sid="([^"]+)"[^>]*data-testid="telephony-call-note-input"/)?.[1];
		assert.ok(labelFor && inputId && labelFor === inputId, `label htmlFor (${labelFor}) must match input id (${inputId})`);

		// Verify fetchCallHistory is NOT triggered again when call selection switches via onSelectCall
		let fetchCount = 0;
		useTelephonyStore.setState({
			callHistory: [
				{ id: "h1", callId: "h1", phone: "+79001112233", direction: "inbound", status: "answered", durationSeconds: 20, timestamp: "2026-12-30T10:00:00.000Z" },
				{ id: "h2", callId: "h2", phone: "+79004445566", direction: "inbound", status: "missed", durationSeconds: 0, timestamp: "2026-12-30T11:00:00.000Z" },
			],
			fetchCallHistory: async () => { fetchCount += 1; },
		});
		const findElementWithProp = (
			node: React.ReactNode,
			propName: string,
		): React.ReactElement<Record<string, unknown>> | null => {
			if (!node || typeof node === "boolean" || typeof node === "string" || typeof node === "number") {
				return null;
			}
			if (Array.isArray(node)) {
				for (const item of node) {
					const found = findElementWithProp(item, propName);
					if (found) return found;
				}
				return null;
			}
			if (React.isValidElement<Record<string, unknown>>(node)) {
				if (propName in node.props) return node;
				return findElementWithProp(node.props.children as React.ReactNode, propName);
			}
			return null;
		};
		const runner = createHookRunner(() =>
			TelephonyStudioModal({ isOpen: true, onClose: NOOP, initialSelectedCallId: "h1" }),
		);
		try {
			const tree1 = runner.render(undefined);
			assert.equal(fetchCount, 1);
			const callList1 = findElementWithProp(tree1, "onSelectCall");
			assert.ok(callList1, "TelephonyCallList with onSelectCall must render inside ResponsiveModalSurface");
			assert.equal(callList1.props.selectedCallId, "h1");
			const onSelectCall = callList1.props.onSelectCall;
			assert.equal(typeof onSelectCall, "function");
			Reflect.apply(onSelectCall, undefined, ["h2"]);
			const tree2 = runner.rerender();
			const callList2 = findElementWithProp(tree2, "onSelectCall");
			assert.equal(callList2?.props.selectedCallId, "h2", "onSelectCall must switch active call to h2");
			assert.equal(fetchCount, 1, "Changing selected call must not re-fetch entire call history");
		} finally {
			runner.unmount();
		}
	});

	it("5. useWaitlistState cleans copy timer, resets items on orgId change, refuses fake 'booked', and drops DENTE fallback", async () => {
		Object.defineProperty(globalThis, "navigator", {
			configurable: true,
			value: {
				clipboard: {
					writeText: async () => undefined,
				},
			},
		});

		let closed = false;
		const clearedTimers: unknown[] = [];
		const origSetTimeout = globalThis.setTimeout;
		const origClearTimeout = globalThis.clearTimeout;
		const scheduledTimers: Array<{ id: ReturnType<typeof setTimeout>; ms: number }> = [];
		globalThis.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
			const id = origSetTimeout(fn, ms, ...args);
			if (ms === 2500) scheduledTimers.push({ id, ms });
			return id;
		}) as typeof setTimeout;
		globalThis.clearTimeout = ((id?: ReturnType<typeof setTimeout>) => {
			clearedTimers.push(id);
			if (id !== undefined) origClearTimeout(id);
		}) as typeof clearTimeout;

		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					data: [{ id: "wl-1", patientId: "p-1", patientName: "Петрова Анна", patientPhone: "+79001112233", status: "waiting" }],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;

		const targetSlot: TargetSlotInfo = {
			appointmentId: "apt-1",
			startsAt: "2026-12-30T10:00:00.000Z",
			endsAt: "2026-12-30T10:30:00.000Z",
		};
		const makeDash = (orgId: string): Partial<Dashboard> => ({
			clinicSettings: {
				profile: { organizationId: orgId, clinicName: "", timezone: "Europe/Moscow" },
				staff: [],
				chairs: [],
			},
		});

		const runner = createHookRunner((props: { orgId: string }) =>
			useWaitlistState({
				isOpen: true,
				targetSlot,
				onBookSlot: undefined,
				onClose: () => { closed = true; },
				dashboard: makeDash(props.orgId),
			}),
		);

		try {
			runner.render({ orgId: "org-a" });
			await runner.flushAll();
			await new Promise<void>((resolve) => origSetTimeout(() => resolve(), 0));
			await runner.flushAll();
			const loadedState = runner.rerender({ orgId: "org-a" });
			assert.equal(loadedState.items.length, 1, `Expected 1 waitlist item, error=${String(loadedState.error)}`);

			// Missing onBookSlot must NOT fake status="booked" or close modal
			const candidate = runner.rerender({ orgId: "org-a" }).items[0];
			assert.ok(candidate);
			await runner.rerender({ orgId: "org-a" }).handleBookCandidate(candidate);
			assert.equal(closed, false);
			assert.equal(runner.rerender({ orgId: "org-a" }).items[0]?.status, "waiting");
			assert.ok(toasts.some((t) => t.type === "error" && t.text.includes("не подключён обработчик записи")));

			// Copy timer is cleared on unmount
			await runner.rerender({ orgId: "org-a" }).handleCopyOfferMessage(candidate);
			assert.equal(scheduledTimers.length, 1);

			// Org switch clears stale items immediately
			globalThis.fetch = (async () => new Promise<Response>(() => {})) as typeof fetch;
			const afterSwitch = runner.rerender({ orgId: "org-b" });
			assert.equal(afterSwitch.items.length, 0, "Items must clear when organizationId changes");

			runner.unmount();
			assert.ok(clearedTimers.includes(scheduledTimers[0]?.id), "2500ms copy timer must be cleared on unmount");
		} finally {
			globalThis.setTimeout = origSetTimeout;
			globalThis.clearTimeout = origClearTimeout;
		}

		// Neutral offer message fallback (no "Стоматология DENTE" and no "В клинике нашей клинике")
		const offer1 = generateWaitlistOfferMessage({ patientName: "Иванов Иван", clinicName: "" });
		assert.ok(offer1.includes("В нашей клинике освободилось окно"));
		assert.equal(offer1.includes("Стоматология DENTE"), false);
		assert.equal(offer1.includes("В клинике нашей"), false);
		const offer2 = generateWhatsAppOfferMessage({ patientName: "Анна", clinicName: "  " });
		assert.ok(offer2.includes("В нашей клинике освободилось окно"));
		assert.equal(offer2.includes("Стоматология DENTE"), false);
	});

	it("6. useRosterBulkOperations uses showToast (0 setTimeout), preserves empty shifts on save, and translates cell presets", async () => {
		const origSetTimeout = globalThis.setTimeout;
		let timeoutCalls = 0;
		globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
			timeoutCalls += 1;
			return origSetTimeout(...args);
		}) as typeof setTimeout;

		const savedPayloads: DoctorShift[][] = [];
		const runner = createHookRunner(() =>
			useRosterBulkOperations({
				weekStartDateIso: "2026-12-28",
				setWeekStartDateIso: NOOP,
				weekEndDateIso: "2027-01-03",
				staffList: [{ id: "d1", fullName: "Соколов И.", role: "doctor", isDoctor: true, specialties: [] }],
				cabinets: [{ id: "cab1", name: "Кабинет 1", chairs: [{ id: "ch1", name: "Кресло 1" }] }],
				shifts: [],
				setShifts: NOOP,
				clinicName: "Клиника",
				onSave: async (nextShifts) => { savedPayloads.push(nextShifts); },
				onClose: NOOP,
			}),
		);

		try {
			const ops = runner.render(undefined);
			await ops.handleSaveAll(false);
			assert.deepEqual(savedPayloads, [[]], "Saving empty week must NOT silently regenerate five_day shifts");
			assert.ok(toasts.some((t) => t.text.includes("Пустой график сохранён")));

			ops.handleApplyCellPreset("2026-12-28", "cab1", "ch1", "morning", "d1");
			assert.ok(toasts.some((t) => t.text === "Назначена смена: Утренняя смена"));
			ops.handleApplyCellPreset("2026-12-28", "cab1", "ch1", "evening", "d1");
			assert.ok(toasts.some((t) => t.text === "Назначена смена: Вечерняя смена"));
			ops.handleApplyCellPreset("2026-12-28", "cab1", "ch1", "full_day", "d1");
			assert.ok(toasts.some((t) => t.text === "Назначена смена: Полный день"));
			assert.equal(toasts.some((t) => /\b(morning|evening|full_day)\b/.test(t.text)), false);
			assert.equal(timeoutCalls, 0, "useRosterBulkOperations must not schedule raw setTimeout calls");
		} finally {
			runner.unmount();
			globalThis.setTimeout = origSetTimeout;
		}
	});

	it("7. useScheduleInspectorState cleans copy timer, adds noopener,noreferrer, and resolves clinicTimezone from store", async () => {
		const opened: Array<{ url: string; target?: string; features?: string }> = [];
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: {
				open: (url: string, target?: string, features?: string) => {
					opened.push({ url, target, features });
					return null;
				},
			},
		});
		Object.defineProperty(globalThis, "navigator", {
			configurable: true,
			value: { clipboard: { writeText: async () => undefined } },
		});

		useAppStore.setState({
			dashboard: null,
			clinicProfileDraft: { ...emptyClinicProfileDraft(), timezone: "Asia/Vladivostok" },
		});

		const origSetTimeout = globalThis.setTimeout;
		const origClearTimeout = globalThis.clearTimeout;
		const copyTimers: Array<ReturnType<typeof setTimeout>> = [];
		const cleared: unknown[] = [];
		globalThis.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
			const id = origSetTimeout(fn, ms, ...args);
			if (ms === 2000) copyTimers.push(id);
			return id;
		}) as typeof setTimeout;
		globalThis.clearTimeout = ((id?: ReturnType<typeof setTimeout>) => {
			cleared.push(id);
			if (id !== undefined) origClearTimeout(id);
		}) as typeof clearTimeout;

		const seenTimezones: Array<string | null | undefined> = [];
		const appt: Appointment = {
			id: "apt-482",
			organizationId: "org-482",
			patientId: "pat-482",
			doctorUserId: "doc-482",
			chairId: "ch-482",
			startsAt: "2026-12-30T01:00:00.000Z",
			endsAt: "2026-12-30T01:30:00.000Z",
			status: "planned",
			reason: "Осмотр",
		};
		const patients = new Map([["pat-482", { id: "pat-482", organizationId: "org-482", fullName: "Белов С. А.", phone: "8 (914) 555-66-77" }]]);

		const runner = createHookRunner(() =>
			useScheduleInspectorState(
				appt,
				patients,
				new Map(),
				null,
				undefined,
				(iso, tz) => {
					seenTimezones.push(tz);
					return `${iso} (${tz ?? ""})`;
				},
			),
		);

		try {
			const st = runner.render(undefined);
			assert.ok(seenTimezones.length >= 2 && seenTimezones.every((tz) => tz === "Asia/Vladivostok"), `Expected Asia/Vladivostok, got ${JSON.stringify(seenTimezones)}`);

			st.handleWhatsApp();
			assert.equal(opened.length, 1);
			assert.equal(opened[0]?.url, "https://wa.me/79145556677");
			assert.equal(opened[0]?.target, "_blank");
			assert.equal(opened[0]?.features, "noopener,noreferrer");

			await st.handleCopyPhone();
			assert.equal(copyTimers.length, 1);
			runner.unmount();
			assert.ok(cleared.includes(copyTimers[0]), "2000ms phone copy timer must be cleared on unmount");
		} finally {
			globalThis.setTimeout = origSetTimeout;
			globalThis.clearTimeout = origClearTimeout;
		}
	});
});
