/**
 * apps/web/src/tests/batch300TelephonyLabRelEndoPerio6G.test.tsx
 *
 * Behavioral & SSR verification suite for Batch300:
 * 1. CallAudioPlayer — AbortController race protection, error reset on URL swap, bare tokens, no raw 404 copy.
 * 2. TelephonyStudioModal & telephonyCatalogData — clinicTimezone formatting, no phantom clinic fallback,
 *    no empty-note phantom, stable Idempotency-Key reuse, abort handling, strict Zod patientId omission, bare tokens.
 * 3. DentalLabRegistryOrderCard — Asia/Vladivostok vs Europe/Moscow midnight boundary for overdue & formatRuDate,
 *    no light-mode hex fallbacks or ghost --rose-surface/--rose-ink tokens.
 * 4. patientReliability — ё spelling, bare tokens, balanceRub edge cases.
 * 5. EndoCompassPanel — toothFdi undefined guard, active-voice loading text without ellipsis, theme-safe tokens.
 * 6. PerioDetailedProbeSection — ё spelling without "заблокировано", zero raw hex/var fallbacks across active states.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createDefaultPerioTeeth } from "@dental/shared";
import { useAppStore } from "../store/appStore.js";
import { createTestDashboard } from "../components/schedule/__tests__/scheduleTestFixtures.js";
import {
	CallAudioPlayer,
	loadCallAudioStream,
} from "../components/telephony/CallAudioPlayer.js";
import {
	TelephonyStudioModal,
	formatTelephonyCallTimestamp,
	resolveCallNoteIdempotencyKey,
	submitCallNoteRequest,
} from "../components/telephony/TelephonyStudioModal.js";
import {
	TELEPHONY_CALL_TYPES,
	getSmsUrl,
	getWhatsAppUrl,
} from "../components/telephony/telephonyCatalogData.js";
import { DentalLabRegistryOrderCard } from "../components/lab/ordersView/DentalLabRegistryOrderCard.js";
import {
	APPOINTMENT_TYPE_PRESETS,
	classifyReliability,
	formatPatientBalanceBadge,
} from "../components/schedule/waitlist/patientReliability.js";
import { EndoCompassPanel } from "../components/radiology/mpr/workspaces/EndoCompassPanel.js";
import { PerioDetailedProbeSection } from "../components/perio/PerioDetailedProbeSection.js";

const noop = () => {};

const INITIAL_DASHBOARD = useAppStore.getState().dashboard;

afterEach(() => {
	useAppStore.setState({ dashboard: INITIAL_DASHBOARD });
});

describe("Batch300 — CallAudioPlayer, TelephonyModal, LabOverdue, PatientReliability, EndoCompass, PerioDetailed (6G)", () => {
	it("1. CallAudioPlayer: loadCallAudioStream wires AbortSignal, prevents aborted race leaks, resets errors, and SSR uses bare tokens", async () => {
		const controller1 = new AbortController();
		let seenSignal: AbortSignal | undefined;
		let createdCount = 0;
		let revokedCount = 0;
		let errorStates: boolean[] = [];
		let srcs: string[] = [];
		let activeBlobs: string[] = [];

		// Simulate abort arriving after fetch resolved but before blob finished
		const racePromise = loadCallAudioStream({
			recordingUrl: "/api/telephony/recordings/01950000-0000-7000-8000-000000000001/stream",
			streamEndpoint: "/api/telephony/recordings/01950000-0000-7000-8000-000000000001/stream",
			signal: controller1.signal,
			getHeaders: () => ({ Authorization: "Bearer synth" }),
			createObjectUrl: () => {
				createdCount += 1;
				return `blob:synth-${createdCount}`;
			},
			fetchFn: async (_url, init) => {
				seenSignal = init?.signal ?? undefined;
				return new Response(new Blob(["audio"], { type: "audio/mpeg" }), { status: 200 });
			},
			revokeBlob: () => {
				revokedCount += 1;
			},
			onActiveBlob: (u) => activeBlobs.push(u),
			setBlobAudioSrc: (s) => srcs.push(s),
			setPlaybackError: (v) => errorStates.push(v),
		});
		controller1.abort();
		await racePromise;

		assert.equal(seenSignal, controller1.signal, "fetch must receive AbortController.signal");
		assert.equal(createdCount, 0, "aborted stream must not create dangling ObjectURL");
		assert.deepEqual(errorStates, [false], "abort must not trigger playback error");

		// Simulate HTTP failure followed by successful URL switch — error resets cleanly
		errorStates = [];
		srcs = [];
		await loadCallAudioStream({
			recordingUrl: "/api/telephony/recordings/01950000-0000-7000-8000-000000000002/stream",
			streamEndpoint: "/api/telephony/recordings/01950000-0000-7000-8000-000000000002/stream",
			signal: new AbortController().signal,
			getHeaders: () => ({ Authorization: "Bearer synth" }),
			fetchFn: async () => new Response("not found", { status: 404 }),
			revokeBlob: () => {
				revokedCount += 1;
			},
			onActiveBlob: (u) => activeBlobs.push(u),
			setBlobAudioSrc: (s) => srcs.push(s),
			setPlaybackError: (v) => errorStates.push(v),
		});
		assert.equal(errorStates.at(-1), true);
		assert.equal(srcs.at(-1), "");

		errorStates = [];
		srcs = [];
		activeBlobs = [];
		await loadCallAudioStream({
			recordingUrl: "/api/telephony/recordings/01950000-0000-7000-8000-000000000003/stream",
			streamEndpoint: "/api/telephony/recordings/01950000-0000-7000-8000-000000000003/stream",
			signal: new AbortController().signal,
			getHeaders: () => ({ Authorization: "Bearer synth" }),
			createObjectUrl: () => "blob:recovered-3",
			fetchFn: async () => new Response(new Blob(["ok"], { type: "audio/mpeg" }), { status: 200 }),
			revokeBlob: () => {
				revokedCount += 1;
			},
			onActiveBlob: (u) => activeBlobs.push(u),
			setBlobAudioSrc: (s) => srcs.push(s),
			setPlaybackError: (v) => errorStates.push(v),
		});
		assert.equal(errorStates.at(-1), false, "successful stream load must clear prior error");
		assert.equal(srcs.at(-1), "blob:recovered-3");
		assert.equal(activeBlobs.at(-1), "blob:recovered-3");
		assert.ok(revokedCount >= 2);

		// AbortError rejection must stay silent
		errorStates = [];
		const abortErr = new Error("Aborted");
		abortErr.name = "AbortError";
		await loadCallAudioStream({
			recordingUrl: "/api/telephony/recordings/01950000-0000-7000-8000-000000000004/stream",
			streamEndpoint: "/api/telephony/recordings/01950000-0000-7000-8000-000000000004/stream",
			signal: new AbortController().signal,
			getHeaders: () => ({ Authorization: "Bearer synth" }),
			fetchFn: async () => {
				throw abortErr;
			},
			revokeBlob: noop,
			onActiveBlob: noop,
			setBlobAudioSrc: noop,
			setPlaybackError: (v) => errorStates.push(v),
		});
		assert.deepEqual(errorStates, [false]);

		// blob: URL skips fetch and clears error
		let blobFetched = false;
		errorStates = [];
		srcs = [];
		await loadCallAudioStream({
			recordingUrl: "blob:local-preview",
			streamEndpoint: "blob:local-preview",
			signal: new AbortController().signal,
			fetchFn: async () => {
				blobFetched = true;
				return new Response("", { status: 200 });
			},
			revokeBlob: noop,
			onActiveBlob: noop,
			setBlobAudioSrc: (s) => srcs.push(s),
			setPlaybackError: (v) => errorStates.push(v),
		});
		assert.equal(blobFetched, false);
		assert.equal(srcs[0], "blob:local-preview");
		assert.equal(errorStates[0], false);

		// SSR markup uses bare --paper-subtle token without fallback
		const html = renderToStaticMarkup(
			React.createElement(CallAudioPlayer, {
				recordingUrl: "blob:ssr-check",
				durationSeconds: 12,
			}),
		);
		assert.ok(html.includes("bg-[var(--paper-subtle)]"));
		assert.equal(html.includes("--paper-subtle,var(--paper-soft)"), false);
		assert.equal(html.includes("#ef4444"), false);
	});

	it("2. Telephony: zero phantom clinic name, bare tokens, clinicTimezone timestamps, no empty-note phantom, stable Idempotency-Key & strict Zod body", async () => {
		useAppStore.setState({ dashboard: null });
		const waEmpty = decodeURIComponent(getWhatsAppUrl("+7 (926) 555-11-22"));
		const smsEmpty = decodeURIComponent(getSmsUrl("+7 (926) 555-11-22"));
		assert.equal(waEmpty.includes("Стоматологическая клиника"), false);
		assert.equal(smsEmpty.includes("Стоматологическая клиника"), false);
		assert.ok(waEmpty.includes("Здравствуйте! Готовы ответить на ваши вопросы."));
		assert.ok(smsEmpty.includes("Подтверждение визита."));

		useAppStore.setState({
			dashboard: createTestDashboard({
				clinicName: "",
				clinicSettings: {
					profile: { clinicName: "Северный Дент", timezone: "Asia/Vladivostok" },
				},
			}),
		});
		assert.ok(decodeURIComponent(getWhatsAppUrl("+7 (926) 555-11-22")).includes("Северный Дент"));
		assert.ok(decodeURIComponent(getSmsUrl("+7 (926) 555-11-22")).includes("Северный Дент"));

		for (const cfg of Object.values(TELEPHONY_CALL_TYPES)) {
			assert.equal(cfg.badgeClass.includes("#"), false, `${cfg.id} badgeClass leaked raw hex`);
			assert.equal(cfg.dotClass.includes("#"), false, `${cfg.id} dotClass leaked raw hex`);
		}

		// Timezone midnight boundary: 2026-12-27T15:30:00Z -> 28 дек. in Vladivostok (+10), 27 дек. in Moscow (+3)
		const vladText = formatTelephonyCallTimestamp("2026-12-27T15:30:00Z", "Asia/Vladivostok");
		const mskText = formatTelephonyCallTimestamp("2026-12-27T15:30:00Z", "Europe/Moscow");
		assert.ok(vladText.includes("28"), `Expected 28 in Vladivostok, got: ${vladText}`);
		assert.ok(mskText.includes("27"), `Expected 27 in Moscow, got: ${mskText}`);
		assert.equal(formatTelephonyCallTimestamp("invalid-date", "Europe/Moscow"), "");
		assert.equal(formatTelephonyCallTimestamp(null, "Europe/Moscow"), "");

		// Empty note never dispatches fetch or sends phantom text
		let fetchCalls = 0;
		let focusCalls = 0;
		const toasts: string[] = [];
		const idempRef = { current: null as { signature: string; key: string } | null };
		const emptyRes = await submitCallNoteRequest({
			callId: "call-1",
			rawNote: "   ",
			idempotencyRef: idempRef,
			fetchFn: async () => {
				fetchCalls += 1;
				return new Response("{}", { status: 200 });
			},
			onToast: (msg) => toasts.push(msg),
			onFocusNoteInput: () => {
				focusCalls += 1;
			},
		});
		assert.equal(emptyRes.status, "empty_note");
		assert.equal(fetchCalls, 0);
		assert.equal(focusCalls, 1);
		assert.equal(toasts[0], "Введите текст заметки к звонку");

		// Stable Idempotency-Key reused on retry after 500, rotated after success or note change,
		// and non-UUID / null patientId omitted for strict Zod telephonyCallUpdateBodySchema
		let keyCounter = 0;
		const nextKey = () => `01950000-0000-7000-8000-00000000000${++keyCounter}`;
		const capturedKeys: string[] = [];
		const capturedBodies: string[] = [];
		let savedEvents = 0;

		const attempt1 = await submitCallNoteRequest({
			callId: "call-1",
			patientId: null,
			rawNote: "Перезвонить завтра",
			idempotencyRef: idempRef,
			createKey: nextKey,
			buildHeaders: (extra) => ({ ...(extra ?? {}) }),
			fetchFn: async (_url, init) => {
				capturedKeys.push(new Headers(init?.headers).get("Idempotency-Key") ?? "");
				capturedBodies.push(String(init?.body ?? ""));
				return new Response("{}", { status: 500 });
			},
			onSaved: () => {
				savedEvents += 1;
			},
			onToast: noop,
		});
		const attempt2 = await submitCallNoteRequest({
			callId: "call-1",
			patientId: "not-a-uuid",
			rawNote: "Перезвонить завтра",
			idempotencyRef: idempRef,
			createKey: nextKey,
			buildHeaders: (extra) => ({ ...(extra ?? {}) }),
			fetchFn: async (_url, init) => {
				capturedKeys.push(new Headers(init?.headers).get("Idempotency-Key") ?? "");
				capturedBodies.push(String(init?.body ?? ""));
				return new Response("{}", { status: 200 });
			},
			onSaved: () => {
				savedEvents += 1;
			},
			onToast: noop,
		});
		assert.equal(attempt1.status, "error");
		assert.equal(attempt2.status, "saved");
		assert.equal(savedEvents, 1);
		assert.equal(capturedKeys[0], capturedKeys[1], "retry for same (callId, note) must reuse Idempotency-Key");
		assert.equal(idempRef.current, null, "successful save must clear cached Idempotency-Key");
		assert.equal(capturedBodies[0]?.includes("patientId"), false, "null patientId must be omitted");
		assert.equal(capturedBodies[1]?.includes("patientId"), false, "non-UUID patientId must be omitted");

		// New submission after success generates a fresh key
		const keyAfterSuccess = resolveCallNoteIdempotencyKey(idempRef, "call-1", "Перезвонить завтра", nextKey);
		assert.notEqual(keyAfterSuccess, capturedKeys[0]);

		// Aborted save returns aborted without error toast
		const saveAbort = new AbortController();
		const abortErr = new Error("Aborted");
		abortErr.name = "AbortError";
		const abortToasts: string[] = [];
		const abortedRes = await submitCallNoteRequest({
			callId: "call-1",
			rawNote: "Тест отмены",
			idempotencyRef: idempRef,
			signal: saveAbort.signal,
			createKey: nextKey,
			buildHeaders: (extra) => ({ ...(extra ?? {}) }),
			fetchFn: async () => {
				saveAbort.abort();
				throw abortErr;
			},
			onToast: (msg) => abortToasts.push(msg),
		});
		assert.equal(abortedRes.status, "aborted");
		assert.deepEqual(abortToasts, []);

		// 404 yields honest toast
		const notFoundToasts: string[] = [];
		const notFoundRes = await submitCallNoteRequest({
			callId: "call-missing",
			rawNote: "Заметка",
			idempotencyRef: idempRef,
			createKey: nextKey,
			buildHeaders: (extra) => ({ ...(extra ?? {}) }),
			fetchFn: async () => new Response("{}", { status: 404 }),
			onToast: (msg) => notFoundToasts.push(msg),
		});
		assert.equal(notFoundRes.status, "error");
		if (notFoundRes.status === "error") {
			assert.equal(notFoundRes.httpStatus, 404);
		}
		assert.ok(notFoundToasts[0]?.includes("не найден"));

		// SSR check of TelephonyStudioModal header & tokens
		const modalHtml = renderToStaticMarkup(
			React.createElement(TelephonyStudioModal, { isOpen: true, onClose: noop }),
		);
		for (const forbidden of ["#f1f5f9", "#475569", "#e2e8f0", "#ef4444"]) {
			assert.equal(modalHtml.includes(forbidden), false, `TelephonyStudioModal leaked ${forbidden}`);
		}
	});

	it("3. DentalLabRegistryOrderCard: clinicTimezone overdue midnight boundary & zero light-mode hex fallbacks", () => {
		const midnightInstant = "2026-12-27T15:00:00Z";
		const order = {
			id: "lab-b300",
			orderNumber: "ЗТЛ-300",
			patientName: "Пациент Тест",
			doctorName: "Врач Тест",
			teeth: [16],
			materialId: "zirconia_multilayer",
			shadeCode: "A2",
			stage: "in_production" as const,
			labCostKopecks: 500000,
			patientPriceKopecks: 1500000,
			laboratoryName: "Лаб",
			createdAt: "2026-12-20T10:00:00Z",
			dueDate: "2026-12-27",
			isUrgent: true,
			isWarranty: true,
		};

		// In Asia/Vladivostok (+10), 2026-12-27T15:00:00Z is already 2026-12-28 01:00 -> overdue
		const vladHtml = renderToStaticMarkup(
			React.createElement(DentalLabRegistryOrderCard, {
				ord: order,
				clinicTimezone: "Asia/Vladivostok",
				referenceDate: midnightInstant,
				onMarkInClinic: noop,
				onCallPatient: noop,
				onPrintOrder: noop,
				onAdvanceStage: noop,
			}),
		);
		// In Europe/Moscow (+3), it is still 2026-12-27 18:00 -> not overdue
		const mskHtml = renderToStaticMarkup(
			React.createElement(DentalLabRegistryOrderCard, {
				ord: order,
				clinicTimezone: "Europe/Moscow",
				referenceDate: midnightInstant,
				onMarkInClinic: noop,
				onCallPatient: noop,
				onPrintOrder: noop,
				onAdvanceStage: noop,
			}),
		);
		assert.ok(vladHtml.includes("(Просрочен)"));
		assert.equal(mskHtml.includes("(Просрочен)"), false);

		// Instant timestamp dueDate also formats in clinicTimezone
		const instantOrder = { ...order, dueDate: midnightInstant };
		const vladDateHtml = renderToStaticMarkup(
			React.createElement(DentalLabRegistryOrderCard, {
				ord: instantOrder,
				clinicTimezone: "Asia/Vladivostok",
				referenceDate: midnightInstant,
				onMarkInClinic: noop,
				onCallPatient: noop,
				onPrintOrder: noop,
				onAdvanceStage: noop,
			}),
		);
		const mskDateHtml = renderToStaticMarkup(
			React.createElement(DentalLabRegistryOrderCard, {
				ord: instantOrder,
				clinicTimezone: "Europe/Moscow",
				referenceDate: midnightInstant,
				onMarkInClinic: noop,
				onCallPatient: noop,
				onPrintOrder: noop,
				onAdvanceStage: noop,
			}),
		);
		assert.ok(vladDateHtml.includes("28.12.2026"));
		assert.ok(mskDateHtml.includes("27.12.2026"));

		for (const forbidden of ["#fee2e2", "#991b1b", "#ef4444", "#b45309", "#fde68a", "--rose-surface", "--rose-ink", "--warning-line"]) {
			assert.equal(vladHtml.includes(forbidden), false, `DentalLabRegistryOrderCard leaked ${forbidden}`);
		}
		assert.ok(vladHtml.includes("bg-[var(--bad-bg)]"));
		assert.ok(vladHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(vladHtml.includes("border-[var(--warn-border)]"));
	});

	it("4. patientReliability: ё spelling, bare tokens, and balanceRub edge cases", () => {
		const secondary = APPOINTMENT_TYPE_PRESETS.find((p) => p.type === "secondary");
		assert.equal(secondary?.defaultReason, "Повторный приём");

		const samples = [
			formatPatientBalanceBadge(null),
			formatPatientBalanceBadge(0),
			formatPatientBalanceBadge(-500),
			formatPatientBalanceBadge(1200),
			formatPatientBalanceBadge("bad"),
		];
		assert.equal(samples[0]?.status, "unknown");
		assert.equal(samples[0]?.balanceRub, null);
		assert.equal(samples[0]?.label, "Баланс: не рассчитан");
		assert.equal(samples[0]?.isDebt, false);
		assert.equal(samples[0]?.isDeposit, false);
		assert.equal(samples[1]?.shortLabel, "0 ₽");
		assert.equal(samples[2]?.isDebt, true);
		assert.equal(samples[3]?.isDeposit, true);
		assert.equal(samples[4]?.status, "unknown");
		assert.equal(samples[4]?.balanceRub, null);
		assert.equal(samples[4]?.label, "Баланс: не распознан");

		for (const badge of samples) {
			assert.equal(badge.badgeClass.includes("#"), false);
			assert.equal(badge.badgeClass.includes("rgba("), false);
		}

		const newRes = classifyReliability({
			totalFinished: 0,
			completedCount: 0,
			noShowCount: 0,
			consecutiveNoShows: 0,
			maxConsecutiveNoShows: 0,
			lateCount: 0,
			cancelledCount: 0,
			attendanceRatePercent: 100,
			onTimeRatePercent: 100,
			isInsightHighRisk: false,
		});
		const riskRes = classifyReliability({
			totalFinished: 3,
			completedCount: 0,
			noShowCount: 3,
			consecutiveNoShows: 3,
			maxConsecutiveNoShows: 3,
			lateCount: 0,
			cancelledCount: 0,
			attendanceRatePercent: 0,
			onTimeRatePercent: 0,
			isInsightHighRisk: false,
		});
		const attRes = classifyReliability({
			totalFinished: 3,
			completedCount: 2,
			noShowCount: 1,
			consecutiveNoShows: 0,
			maxConsecutiveNoShows: 1,
			lateCount: 0,
			cancelledCount: 0,
			attendanceRatePercent: 67,
			onTimeRatePercent: 67,
			isInsightHighRisk: false,
		});
		const okRes = classifyReliability({
			totalFinished: 4,
			completedCount: 4,
			noShowCount: 0,
			consecutiveNoShows: 0,
			maxConsecutiveNoShows: 0,
			lateCount: 0,
			cancelledCount: 0,
			attendanceRatePercent: 100,
			onTimeRatePercent: 100,
			isInsightHighRisk: false,
		});
		assert.ok(newRes.badge.recommendation.includes("Первичный приём:"));
		for (const r of [newRes, riskRes, attRes, okRes]) {
			assert.equal(r.badge.badgeClass.includes("#"), false);
			assert.equal(r.badge.badgeClass.includes("rgba("), false);
			assert.equal(r.badge.badgeClass.includes("--primary-text,var(--primary)"), false);
		}
	});

	it("5. EndoCompassPanel: guards undefined toothFdi, removes passive/ellipsis loading text, uses theme-safe tokens", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(EndoCompassPanel, {
				data: null,
				isAnalyzing: false,
				activeCanalId: null,
				onSelectCanal: noop,
				onRunAnalysis: noop,
				onExportToEmr: noop,
			}),
		);
		const loadingHtml = renderToStaticMarkup(
			React.createElement(EndoCompassPanel, {
				data: null,
				isAnalyzing: true,
				activeCanalId: null,
				onSelectCanal: noop,
				onRunAnalysis: noop,
				onExportToEmr: noop,
			}),
		);
		const noToothHtml = renderToStaticMarkup(
			React.createElement(EndoCompassPanel, {
				data: {
					rootCount: 2,
					canals: [
						{
							id: "c1",
							name: "MB1",
							anatomicalLengthMm: 20,
							physiologicalLengthMm: 19.5,
							schneiderAngleDeg: 18,
							riskTier: "low",
							minRadiusMm: 8,
							radiusTier: "gentle",
							recommendationRu: "Стандартный протокол",
						},
					],
					vertucciType: "II",
					vertucciNameRu: "Тип II",
					overallRiskTier: "low",
					recommendedTaper: ".04",
					reciprocatingMotion: false,
				},
				isAnalyzing: false,
				activeCanalId: "c1",
				onSelectCanal: noop,
				onRunAnalysis: noop,
				onExportToEmr: noop,
				onExportToPlan: noop,
			}),
		);
		const withToothHtml = renderToStaticMarkup(
			React.createElement(EndoCompassPanel, {
				data: {
					toothFdi: 26,
					rootCount: 3,
					canals: [],
					vertucciType: "IV",
					vertucciNameRu: "Тип IV",
					overallRiskTier: "moderate",
					recommendedTaper: ".04",
					reciprocatingMotion: true,
				},
				isAnalyzing: false,
				activeCanalId: null,
				onSelectCanal: noop,
				onRunAnalysis: noop,
				onExportToEmr: noop,
			}),
		);

		assert.ok(loadingHtml.includes("Идёт трассировка каналов"));
		assert.equal(loadingHtml.includes("Выполняется"), false);
		assert.equal(loadingHtml.includes("..."), false);

		assert.ok(noToothHtml.includes("Компас 3D"));
		assert.equal(noToothHtml.includes("undefined"), false);
		assert.equal(noToothHtml.includes("•"), false);
		assert.ok(noToothHtml.includes("Пересчитать"));

		assert.ok(withToothHtml.includes("Компас 3D · Зуб 26"));

		for (const html of [emptyHtml, loadingHtml, noToothHtml, withToothHtml]) {
			assert.equal(html.includes("rgba(94,234,212"), false);
			assert.equal(html.includes("palette-teal-200"), false);
			assert.equal(html.includes("palette-teal-300"), false);
		}
		assert.ok(emptyHtml.includes("var(--primary-text)"));
		assert.ok(emptyHtml.includes("var(--teal-border)"));
		assert.ok(noToothHtml.includes("var(--teal-soft)"));
	});

	it("6. PerioDetailedProbeSection: uses ё/clean wording and zero raw hex/var fallbacks across all active states", () => {
		const teeth = createDefaultPerioTeeth(2).map((tooth) => {
			if (tooth.toothNumber === 16) {
				return {
					...tooth,
					mobility: 2 as const,
					furcation: 2 as const,
					distoBuccal: {
						probingDepthMm: 6,
						gingivalMarginMm: 2,
						bleedingOnProbing: true,
						plaque: true,
						calculus: false,
						suppuration: true,
						calMm: 8,
					},
					midBuccal: {
						probingDepthMm: 4,
						gingivalMarginMm: 0,
						bleedingOnProbing: false,
						plaque: true,
						calculus: false,
						suppuration: false,
						calMm: 4,
					},
					mesioBuccal: {
						probingDepthMm: 5,
						gingivalMarginMm: 0,
						bleedingOnProbing: false,
						plaque: false,
						calculus: false,
						suppuration: false,
						calMm: 5,
					},
				};
			}
			if (tooth.toothNumber === 17) {
				return {
					...tooth,
					distoBuccal: {
						...tooth.distoBuccal,
						probingDepthMm: 2,
						bleedingOnProbing: false,
						plaque: true,
					},
				};
			}
			if (tooth.toothNumber === 18) {
				return { ...tooth, isMissing: true };
			}
			return tooth;
		});

		const activeHtml = renderToStaticMarkup(
			React.createElement(PerioDetailedProbeSection, {
				isDetailedExpanded: true,
				onToggleDetailedExpanded: noop,
				teeth,
				selectedToothNum: 16,
				onSelectToothNum: noop,
				selectedSiteKey: "distoBuccal",
				onSelectSiteKey: noop,
				onUpdateMobility: noop,
				onUpdateFurcation: noop,
				onUpdateDepth: noop,
				onUpdateGingivalMargin: noop,
				onToggleBop: noop,
				onTogglePlaque: noop,
				onToggleSuppuration: noop,
			}),
		);
		const missingHtml = renderToStaticMarkup(
			React.createElement(PerioDetailedProbeSection, {
				isDetailedExpanded: true,
				onToggleDetailedExpanded: noop,
				teeth,
				selectedToothNum: 18,
				onSelectToothNum: noop,
				selectedSiteKey: "distoBuccal",
				onSelectSiteKey: noop,
				onUpdateMobility: noop,
				onUpdateDepth: noop,
				onToggleBop: noop,
				onTogglePlaque: noop,
			}),
		);

		assert.ok(missingHtml.includes("удалён"));
		assert.ok(missingHtml.includes("Зондирование недоступно"));
		assert.equal(missingHtml.includes("удален"), false);
		assert.equal(missingHtml.includes("заблокировано"), false);
		assert.equal(activeHtml.includes("удален"), false);
		assert.equal(activeHtml.includes("заблокировано"), false);

		for (const html of [activeHtml, missingHtml]) {
			for (const forbidden of [
				"#e11d48",
				"#f59e0b",
				"#d97706",
				"#10b981",
				"rgba(16,185,129,0.15)",
				"var(--line-subtle,var(--line))",
			]) {
				assert.equal(html.includes(forbidden), false, `PerioDetailedProbeSection leaked ${forbidden}`);
			}
		}
		assert.ok(activeHtml.includes("bg-[var(--success-soft)]"));
		assert.ok(activeHtml.includes("text-[var(--success)]"));
		assert.ok(activeHtml.includes("text-[var(--warning)]"));
		assert.ok(activeHtml.includes("text-[var(--danger)]"));
		assert.ok(activeHtml.includes("border-[var(--line-subtle)]"));
	});
});
