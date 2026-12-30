/**
 * batch196LastToTimeStringRadTzCommsAndCancel6G.test.tsx
 *
 * Batch196 6G behavioral tests (zero any / ! / as unknown as / source-grep, 100% synthetic):
 * 1. shiftApiUtils.buildEmergencyAppointment formats startsAtIso/endsAtIso strictly in
 *    clinicTimezone across New Year midnight (2026-12-31T21:30:00Z -> Vladivostok 07:30,
 *    Moscow 00:30, Kaliningrad 23:30->00:00 rollover) and reads store fallback.
 * 2. timelineFilterUtils.filterTimelineStudies and radiologyStudyFilters.filterAndSortStudies
 *    propagate clinicTimezone into matchesDatePreset across midnight boundaries + store fallback.
 * 3. DeliveryQueueList renders full >80-char body text in DOM (desktop + mobile) with CSS
 *    line-clamp-2 and zero JS slice(0, 80) + "…" truncation.
 * 4. useDeliveryEnqueueMessage emits calm active-voice RU toasts without "..." or passive
 *    "Выполняется..." when busy or when enqueue fails.
 * 5. sourceLoadPipelines.executeImageIdsCbctLoad cancels res.body on HTTP 500, HTTP 404,
 *    survives rejecting body.cancel(), and cancels res.body on mid-flight abort race.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ImagingStudy } from "@dental/shared";
import { buildEmergencyAppointment } from "../components/doctor-portal/mobileShiftModal/shiftApiUtils";
import { filterTimelineStudies } from "../components/patients/patientTimeline/timelineFilterUtils";
import { filterAndSortStudies } from "../components/patients/tabs/radiology/radiologyStudyFilters";
import { DeliveryQueueList } from "../components/communications/deliveryConsole/DeliveryQueueList";
import { useDeliveryEnqueueMessage } from "../components/communications/deliveryConsole/useDeliveryEnqueueMessage";
import type { OutboxItem } from "../components/communications/deliveryConsole/types";
import { executeImageIdsCbctLoad } from "../components/radiology/mpr/dicomLoader/sourceLoadPipelines";
import type { CbctLoaderVolumeCallbacks } from "../components/radiology/mpr/dicomLoader/dicomLoaderPrimitives";
import {
	buildDentalArchCurve,
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
} from "../components/radiology/dentalCurveEngine";
import type { CbctVoxelVolume } from "../components/radiology/cbctMprMath";
import { onClinicEvent, type ToastPayload } from "../lib/clinicEventBus";
import { useAppStore } from "../store/appStore";
import { createHookRunner } from "./helpers/reactHookTestRunner";

const ORIGINAL_DRAFT = useAppStore.getState().clinicProfileDraft;

afterEach(() => {
	useAppStore.setState({ clinicProfileDraft: ORIGINAL_DRAFT });
});

function makeSyntheticStudy(overrides: Partial<ImagingStudy> = {}): ImagingStudy {
	return {
		id: "01950000-0000-7000-8000-00000000b196",
		organizationId: "01950000-0000-7000-8000-000000000001",
		patientId: "01950000-0000-7000-8000-000000000002",
		visitId: null,
		kind: "periapical",
		title: "Прицельный снимок зуба 16",
		toothCode: "16",
		region: "maxilla",
		capturedAt: "",
		studyDate: "2026-12-31",
		sourceKind: "folder_watch",
		sourceName: "RVG",
		status: "available",
		aiSummary: null,
		previewUrl: "/radiology/test.jpg",
		viewerUrl: null,
		...overrides,
	};
}

function makeTrackableResponse(
	status: number,
	bodyText = "error",
	options?: { readonly rejectCancel?: boolean },
): { readonly res: Response; readonly wasCanceled: () => boolean } {
	let canceled = false;
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			if (bodyText.length > 0) {
				controller.enqueue(new TextEncoder().encode(bodyText));
			}
			controller.close();
		},
		cancel() {
			canceled = true;
			if (options?.rejectCancel) {
				return Promise.reject(new Error("cancel failed"));
			}
			return Promise.resolve();
		},
	});
	return {
		res: new Response(stream, { status }),
		wasCanceled: () => canceled,
	};
}

function createLoaderCallbacksSpy(): {
	readonly callbacks: CbctLoaderVolumeCallbacks;
	readonly read: () => {
		readonly dicomLoadingStatus: string | null;
		readonly dicomProgress: number;
		readonly dicomLoadError: string | null;
		readonly volume: CbctVoxelVolume | null;
	};
} {
	let volume: CbctVoxelVolume | null = null;
	let dicomLoadingStatus: string | null = null;
	let dicomProgress = 0;
	let dicomLoadError: string | null = null;

	const callbacks: CbctLoaderVolumeCallbacks = {
		setVolume: (updater) => {
			volume = typeof updater === "function" ? updater(volume) : updater;
		},
		setLoadedSliceCount: () => {},
		setPatientDisplayName: () => {},
		setWindowWidth: () => {},
		setWindowLevel: () => {},
		setDicomLoadingStatus: (updater) => {
			dicomLoadingStatus = typeof updater === "function" ? updater(dicomLoadingStatus) : updater;
		},
		setDicomProgress: (updater) => {
			dicomProgress = typeof updater === "function" ? updater(dicomProgress) : updater;
		},
		setDicomLoadError: (updater) => {
			dicomLoadError = typeof updater === "function" ? updater(dicomLoadError) : updater;
		},
		alignArchAndCrosshair: () =>
			buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible"),
		handleProgressiveVolumeReady: () => {},
		clearRetry: () => {},
	};

	return {
		callbacks,
		read: () => ({ dicomLoadingStatus, dicomProgress, dicomLoadError, volume }),
	};
}

describe("Batch196 — shiftApiUtils clinicTimezone (zero OS toTimeString)", () => {
	it("1. formats emergency appointment across New Year midnight in Vladivostok, Moscow, and Kaliningrad", () => {
		const instant = new Date("2026-12-31T21:30:00.000Z");

		const vdk = buildEmergencyAppointment("doc-1", "Врач Тестовый", undefined, 0, "Asia/Vladivostok", instant);
		assert.equal(vdk.startsAtIso, "2027-01-01T07:30:00");
		assert.equal(vdk.endsAtIso, "2027-01-01T08:00:00");

		const msk = buildEmergencyAppointment("doc-1", "Врач Тестовый", undefined, 0, "Europe/Moscow", instant);
		assert.equal(msk.startsAtIso, "2027-01-01T00:30:00");
		assert.equal(msk.endsAtIso, "2027-01-01T01:00:00");

		const kgd = buildEmergencyAppointment("doc-1", "Врач Тестовый", undefined, 0, "Europe/Kaliningrad", instant);
		assert.equal(kgd.startsAtIso, "2026-12-31T23:30:00");
		assert.equal(kgd.endsAtIso, "2027-01-01T00:00:00");

		// Explicit shiftDateIso still rolls endDate forward when +30min crosses midnight
		const explicitMskRollover = buildEmergencyAppointment(
			"doc-1",
			"Врач Тестовый",
			"2026-12-31",
			0,
			"Europe/Moscow",
			new Date("2026-12-31T20:30:00.000Z"),
		);
		assert.equal(explicitMskRollover.startsAtIso, "2026-12-31T23:30:00");
		assert.equal(explicitMskRollover.endsAtIso, "2027-01-01T00:00:00");

		// Fallback to store timezone when explicit clinicTimezone is omitted
		useAppStore.setState({
			clinicProfileDraft: {
				...ORIGINAL_DRAFT,
				timezone: "Asia/Vladivostok",
			},
		});
		const fromStore = buildEmergencyAppointment("doc-1", "Врач Тестовый", undefined, 0, undefined, instant);
		assert.equal(fromStore.startsAtIso, "2027-01-01T07:30:00");
		assert.equal(fromStore.endsAtIso, "2027-01-01T08:00:00");
	});
});

describe("Batch196 — timelineFilterUtils & radiologyStudyFilters clinicTimezone", () => {
	it("2. matchesDatePreset('today') diverges by 1 calendar day between Asia/Vladivostok and Europe/Moscow", () => {
		// 2026-12-30T20:30:00Z -> Moscow 30.12 23:30, Vladivostok 31.12 06:30
		const ref2030 = new Date("2026-12-30T20:30:00.000Z");
		const studies = [
			makeSyntheticStudy({ id: "s-dec30", studyDate: "2026-12-30", capturedAt: "" }),
			makeSyntheticStudy({ id: "s-dec31", studyDate: "2026-12-31", capturedAt: "" }),
		];

		const timelineVdk = filterTimelineStudies(studies, {
			modality: "all",
			date: "all",
			datePreset: "today",
			tooth: "all",
			clinicTimezone: "Asia/Vladivostok",
			referenceDate: ref2030,
		});
		assert.deepEqual(
			timelineVdk.map((s) => s.id),
			["s-dec31"],
		);

		const timelineMsk = filterTimelineStudies(studies, {
			modality: "all",
			date: "all",
			datePreset: "today",
			tooth: "all",
			clinicTimezone: "Europe/Moscow",
			referenceDate: ref2030,
		});
		assert.deepEqual(
			timelineMsk.map((s) => s.id),
			["s-dec30"],
		);

		const radVdk = filterAndSortStudies(
			studies,
			{ mode: "all", datePreset: "today", customDateFrom: "", customDateTo: "", query: "" },
			{ clinicTimezone: "Asia/Vladivostok", referenceDate: ref2030 },
		);
		assert.deepEqual(
			radVdk.filteredStudies.map((s) => s.id),
			["s-dec31"],
		);

		const radMsk = filterAndSortStudies(
			studies,
			{ mode: "all", datePreset: "today", customDateFrom: "", customDateTo: "", query: "" },
			{ clinicTimezone: "Europe/Moscow", referenceDate: ref2030 },
		);
		assert.deepEqual(
			radMsk.filteredStudies.map((s) => s.id),
			["s-dec30"],
		);

		// Full UTC ISO timestamp interpreted strictly in clinicTimezone (ref = 21:30Z)
		const ref2130 = new Date("2026-12-30T21:30:00.000Z");
		const isoStudy = [
			makeSyntheticStudy({
				id: "s-iso",
				studyDate: "",
				capturedAt: "2026-12-30T20:30:00.000Z",
			}),
		];
		assert.equal(
			filterTimelineStudies(isoStudy, {
				modality: "all",
				date: "all",
				datePreset: "yesterday",
				tooth: "all",
				clinicTimezone: "Europe/Moscow",
				referenceDate: ref2130,
			}).length,
			1,
		);
		assert.equal(
			filterTimelineStudies(isoStudy, {
				modality: "all",
				date: "all",
				datePreset: "yesterday",
				tooth: "all",
				clinicTimezone: "Asia/Vladivostok",
				referenceDate: ref2130,
			}).length,
			0,
		);
		assert.equal(
			filterAndSortStudies(
				isoStudy,
				{ mode: "all", datePreset: "today", customDateFrom: "", customDateTo: "", query: "" },
				{ clinicTimezone: "Asia/Vladivostok", referenceDate: ref2130 },
			).filteredStudies.length,
			1,
		);

		// Store fallback when explicit clinicTimezone is omitted
		useAppStore.setState({
			clinicProfileDraft: {
				...ORIGINAL_DRAFT,
				timezone: "Asia/Vladivostok",
			},
		});
		assert.deepEqual(
			filterTimelineStudies(studies, {
				modality: "all",
				date: "all",
				datePreset: "today",
				tooth: "all",
				referenceDate: ref2030,
			}).map((s) => s.id),
			["s-dec31"],
		);
		assert.deepEqual(
			filterAndSortStudies(
				studies,
				{ mode: "all", datePreset: "today", customDateFrom: "", customDateTo: "", query: "" },
				{ referenceDate: ref2030 },
			).filteredStudies.map((s) => s.id),
			["s-dec31"],
		);
	});
});

describe("Batch196 — DeliveryQueueList full text & useDeliveryEnqueueMessage copy", () => {
	it("3. renders full >80-char message body with CSS line-clamp-2 and zero JS slice(0, 80) + '…'", () => {
		const longBody =
			"Напоминаем о контрольном осмотре завтра в 14:30. Если планы изменятся, позвоните или напишите нам заранее — подберём удобное другое время для визита.";
		assert.ok(longBody.length > 120);
		const truncatedLegacy = `${longBody.slice(0, 80)}…`;

		const item: OutboxItem = {
			id: "outbox-b196-1",
			channel: "sms",
			intent: "appointment_reminder",
			scope: "service",
			recipientAddress: "+79000000001",
			body: longBody,
			status: "queued",
			attempts: 0,
			maxAttempts: 3,
			lastErrorMessage: null,
			createdAt: "2026-12-30T10:00:00.000Z",
		};

		const html = renderToStaticMarkup(
			React.createElement(DeliveryQueueList, {
				outbox: [item],
				summary: { queued: 1 },
				statusFilter: "",
				setStatusFilter: () => {},
				busy: false,
				outboxAction: async () => {},
			}),
		);

		assert.equal(html.includes(truncatedLegacy), false, "Legacy JS slice(0, 80) + '…' must not appear");
		const occurrences = html.split(longBody).length - 1;
		assert.ok(
			occurrences >= 3,
			`Expected full body in title attribute, desktop cell, and mobile card; found ${occurrences}`,
		);
		assert.ok(html.includes("line-clamp-2 whitespace-normal break-words"), "Desktop cell must clamp via CSS");
		assert.equal(html.includes('class="block truncate"'), false, "Desktop cell must not use single-line truncate");
	});

	it("4. emits calm active-voice toast without '...' or passive 'Выполняется' when busy or failing", async () => {
		const toasts: ToastPayload[] = [];
		const unsub = onClinicEvent("toast:show", (payload) => {
			toasts.push(payload);
		});
		try {
			const notices: Array<{ kind: string; text: string } | null> = [];
			const busyRunner = createHookRunner(() =>
				useDeliveryEnqueueMessage(
					null,
					async () => {},
					(n) => {
						notices.push(n);
					},
					true,
					[],
				),
			);
			const busyState = busyRunner.render(undefined);
			await busyState.enqueueMessage();
			assert.equal(toasts.length, 1);
			const busyToast = toasts[0];
			assert.ok(busyToast !== undefined);
			assert.equal(busyToast.type, "info");
			assert.equal(busyToast.text.includes("..."), false, "No raw '...' in busy toast");
			assert.equal(busyToast.text.includes("Выполняется"), false, "No passive 'Выполняется' in busy toast");
			assert.ok(busyToast.text.includes("Обновляем журнал отправки"));

			toasts.length = 0;
			const failRunner = createHookRunner(() =>
				useDeliveryEnqueueMessage(
					{
						addOutboxMessage: async () => {
							throw Object.assign(new Error("Gateway unavailable"), { status: 503 });
						},
					},
					async () => {},
					(n) => {
						notices.push(n);
					},
					false,
					[],
				),
			);
			const failState = failRunner.render(undefined);
			failState.setEnqueueRecipient("+79000000002");
			const updated = failRunner.rerender();
			await updated.enqueueMessage();
			assert.equal(toasts.length, 1);
			const errToast = toasts[0];
			assert.ok(errToast !== undefined);
			assert.equal(errToast.type, "error");
			assert.equal(errToast.text.includes("Ошибка выполнения операции"), false);
			assert.ok(errToast.text.includes("Сообщение не поставлено в очередь"));
			busyRunner.unmount();
			failRunner.unmount();
		} finally {
			unsub();
		}
	});
});

describe("Batch196 — executeImageIdsCbctLoad cancels failed/aborted response bodies", () => {
	it("5. cancels response body on HTTP 500 and HTTP 404 without leaking sockets or raw errors", async () => {
		for (const status of [500, 404] as const) {
			const tracked = makeTrackableResponse(status, `error-${status}`);
			const spy = createLoaderCallbacksSpy();
			const ctrl = new AbortController();

			await executeImageIdsCbctLoad(
				["wadouri:https://example.invalid/slice-1.dcm"],
				{
					loadId: status,
					signal: ctrl.signal,
					resolvedPatientName: "Тестовый пациент",
					isCurrentLoad: () => true,
					...spy.callbacks,
				},
				async () => tracked.res,
			);

			assert.equal(tracked.wasCanceled(), true, `HTTP ${status} must cancel res.body`);
			const state = spy.read();
			assert.equal(state.dicomLoadingStatus, null);
			assert.equal(state.dicomProgress, 0);
			assert.ok(state.dicomLoadError !== null && state.dicomLoadError.length > 0);
		}
	});

	it("6. survives rejecting body.cancel() on HTTP 500 and cancels body on mid-flight abort race", async () => {
		const rejectingTracked = makeTrackableResponse(500, "boom", { rejectCancel: true });
		const rejectSpy = createLoaderCallbacksSpy();
		const ctrl = new AbortController();

		await executeImageIdsCbctLoad(
			["https://example.invalid/slice-reject.dcm"],
			{
				loadId: 10,
				signal: ctrl.signal,
				resolvedPatientName: "Тестовый пациент",
				isCurrentLoad: () => true,
				...rejectSpy.callbacks,
			},
			async () => rejectingTracked.res,
		);

		assert.equal(rejectingTracked.wasCanceled(), true, "cancel() must still be invoked");
		assert.ok(rejectSpy.read().dicomLoadError !== null, "Original HTTP error must still surface");

		// Mid-flight abort right as fetch resolves with 200 OK
		const raceCtrl = new AbortController();
		const okTracked = makeTrackableResponse(200, "dicom-bytes");
		const raceSpy = createLoaderCallbacksSpy();

		await executeImageIdsCbctLoad(
			["https://example.invalid/slice-abort.dcm"],
			{
				loadId: 11,
				signal: raceCtrl.signal,
				resolvedPatientName: "Тестовый пациент",
				isCurrentLoad: () => true,
				...raceSpy.callbacks,
			},
			async () => {
				raceCtrl.abort(new Error("user closed viewer"));
				return okTracked.res;
			},
		);

		assert.equal(okTracked.wasCanceled(), true, "Aborted 200 OK response body must be canceled");
	});
});
