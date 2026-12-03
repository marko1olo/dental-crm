/**
 * clinicalQuestTourEngine.test.ts
 *
 * Red Team Inquisitor Verification for ClinicalQuestTourEngine:
 * 1. Multi-Track Catalog Invariant: 3 distinct tracks (Solo Doctor, Reception Admin, Imaging Diagnostics).
 * 2. Step Coverage & Selectors: All steps have verified selectors, action triggers, and clinical shortcuts.
 * 3. Zero Cartoon Emojis: Strict audit across all titles, badges, descriptions, tips, and reward badges.
 * 4. State Lifecycle & LocalStorage: Progress loading, advancing, skipping, resets, and dismissal.
 * 5. Action Trigger Evaluation: Verifies click, keyboard (Shift, Ctrl/Cmd), and custom_event triggers.
 * 6. Backward Compatibility: Synchronizes with legacy dente_tour_completed key.
 */

import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VisitBillingActionsFooter } from "../components/visit/billing/VisitBillingActionsFooter";
import { SidebarNavList } from "../workspaceShellModules/SidebarNavList";
import { FinanceToolbarActions } from "../components/finance/toolbar/FinanceToolbarActions";
import {
	ALL_QUEST_TRACK_IDS,
	CLINICAL_QUEST_TRACKS,
	DENTE_QUEST_PROGRESS_STORAGE_KEY,
	DENTE_TOUR_STORAGE_KEY,
	IMAGING_DIAGNOSTICS_TRACK_STEPS,
	RECEPTION_ADMIN_TRACK_STEPS,
	SOLO_DOCTOR_TRACK_STEPS,
	advanceQuestStep,
	dismissQuestTourPermanently,
	getDefaultQuestProgress,
	getNextTrackId,
	isActionTriggerSatisfied,
	loadQuestProgress,
	pauseQuestTour,
	resetQuestProgress,
	resolveQuestTrackForRole,
	saveQuestProgress,
	skipQuestStep,
	startQuestTrack,
} from "../components/workspace/ClinicalQuestTourEngine";

test("ClinicalQuestTourEngine — Interactive Guided Game Tour Verification", async (t) => {
	await t.test("1. Multi-Track Catalog contains all 14 clinical role tracks (12 clinic roles + solo_doctor + imaging_diagnostics)", () => {
		assert.strictEqual(CLINICAL_QUEST_TRACKS.length, 14, "Must define 14 clinical quest tracks");

		const trackIds = CLINICAL_QUEST_TRACKS.map((t) => t.id);
		assert.deepStrictEqual(
			trackIds,
			[...ALL_QUEST_TRACK_IDS],
			"Track IDs must match ALL_QUEST_TRACK_IDS across all 12 roles plus solo_doctor and imaging_diagnostics",
		);

		const soloTrack = CLINICAL_QUEST_TRACKS.find((tr) => tr.id === "solo_doctor");
		assert.ok(soloTrack);
		assert.strictEqual(soloTrack.steps.length, 4, "Solo Doctor track must have 4 steps");
		assert.strictEqual(soloTrack.steps, SOLO_DOCTOR_TRACK_STEPS);
		assert.ok(soloTrack.title.includes("соло-врача"));

		const adminTrack = CLINICAL_QUEST_TRACKS.find((tr) => tr.id === "reception_admin");
		assert.ok(adminTrack);
		assert.strictEqual(adminTrack.steps.length, 4, "Reception Admin track must have 4 steps");
		assert.strictEqual(adminTrack.steps, RECEPTION_ADMIN_TRACK_STEPS);
		assert.ok(adminTrack.title.includes("Регистратура"));

		const imagingTrack = CLINICAL_QUEST_TRACKS.find((tr) => tr.id === "imaging_diagnostics");
		assert.ok(imagingTrack);
		assert.strictEqual(imagingTrack.steps.length, 3, "Imaging Diagnostics track must have 3 steps");
		assert.strictEqual(imagingTrack.steps, IMAGING_DIAGNOSTICS_TRACK_STEPS);
		assert.ok(imagingTrack.title.includes("диагностика") || imagingTrack.title.includes("КТ"));

		assert.strictEqual(resolveQuestTrackForRole("doctor", "solo_doctor"), "solo_doctor");
		assert.strictEqual(resolveQuestTrackForRole("doctor", "clinic"), "doctor");
		assert.strictEqual(resolveQuestTrackForRole("chief_doctor"), "head_doctor");
		assert.strictEqual(resolveQuestTrackForRole("registrar"), "reception_admin");
		assert.strictEqual(resolveQuestTrackForRole("admin"), "senior_admin");
		assert.strictEqual(resolveQuestTrackForRole("marketer"), "marketer");
		assert.strictEqual(resolveQuestTrackForRole("lab_technician"), "lab_technician");
		assert.strictEqual(resolveQuestTrackForRole("senior_nurse"), "senior_nurse");
		assert.strictEqual(resolveQuestTrackForRole("system_admin"), "system_admin");
	});

	await t.test("2. Zero cartoon emojis across all tracks, steps, tips, and reward badges", () => {
		const emojiRegex = /[\u{1F300}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

		for (const track of CLINICAL_QUEST_TRACKS) {
			assert.strictEqual(emojiRegex.test(track.title), false, `Track title "${track.title}" must not contain emojis`);
			assert.strictEqual(emojiRegex.test(track.description), false, `Track description must not contain emojis`);
			assert.strictEqual(emojiRegex.test(track.roleBadge), false, `Track roleBadge must not contain emojis`);

			for (const step of track.steps) {
				assert.strictEqual(emojiRegex.test(step.title), false, `Step title "${step.title}" must not contain emojis`);
				assert.strictEqual(emojiRegex.test(step.badge), false, `Step badge "${step.badge}" must not contain emojis`);
				assert.strictEqual(emojiRegex.test(step.description), false, `Step description must not contain emojis`);
				assert.strictEqual(emojiRegex.test(step.clinicalTip), false, `Step clinicalTip must not contain emojis`);
				assert.strictEqual(emojiRegex.test(step.shortcutBadge), false, `Step shortcutBadge must not contain emojis`);
				assert.strictEqual(emojiRegex.test(step.rewardBadge), false, `Step rewardBadge must not contain emojis`);
			}
		}
	});

	await t.test("3. Step action triggers and target selectors are configured correctly", () => {
		// Solo Doctor Track
		const soloStep1 = SOLO_DOCTOR_TRACK_STEPS[0]!;
		assert.ok(soloStep1.targetSelector.includes("schedule-booking"));
		assert.strictEqual(soloStep1.actionTrigger.type, "click");

		const soloStep2 = SOLO_DOCTOR_TRACK_STEPS[1]!;
		assert.ok(soloStep2.targetSelector.includes("tooth-card") || soloStep2.targetSelector.includes("odontogram-formula"));
		assert.strictEqual(soloStep2.actionTrigger.type, "keyboard");
		assert.strictEqual(soloStep2.actionTrigger.key, "N");
		assert.strictEqual(soloStep2.actionTrigger.shiftKey, true);

		const soloStep3 = SOLO_DOCTOR_TRACK_STEPS[2]!;
		assert.strictEqual(soloStep3.actionTrigger.type, "keyboard");
		assert.strictEqual(soloStep3.actionTrigger.key, "s");
		assert.strictEqual(soloStep3.actionTrigger.ctrlKey, true);

		const soloStep4 = SOLO_DOCTOR_TRACK_STEPS[3]!;
		assert.strictEqual(soloStep4.actionTrigger.type, "keyboard");
		assert.strictEqual(soloStep4.actionTrigger.key, "F9");

		// Reception Admin Track
		const adminStep1 = RECEPTION_ADMIN_TRACK_STEPS[0]!;
		assert.strictEqual(adminStep1.actionTrigger.type, "keyboard");
		assert.strictEqual(adminStep1.actionTrigger.key, "k");
		assert.strictEqual(adminStep1.actionTrigger.ctrlKey, true);

		// Imaging Track
		const imagingStep1 = IMAGING_DIAGNOSTICS_TRACK_STEPS[0]!;
		assert.strictEqual(imagingStep1.actionTrigger.type, "keyboard");
		assert.strictEqual(imagingStep1.actionTrigger.key, "F7");
	});

	await t.test("4. Action Trigger evaluation logic (click, keyboard combinations)", () => {
		// Click trigger
		assert.strictEqual(
			isActionTriggerSatisfied({ type: "click" }, { type: "click" }),
			true,
			"Click trigger must match click event",
		);
		assert.strictEqual(
			isActionTriggerSatisfied({ type: "click" }, { type: "keydown" }),
			false,
			"Click trigger must reject keydown event",
		);

		// Keyboard: Shift+N
		const shiftNTrigger = { type: "keyboard" as const, key: "N", shiftKey: true };
		assert.strictEqual(
			isActionTriggerSatisfied(shiftNTrigger, { type: "keydown", key: "n", shiftKey: true }),
			true,
			"Case-insensitive match for Shift+N",
		);
		assert.strictEqual(
			isActionTriggerSatisfied(shiftNTrigger, { type: "keydown", key: "n", shiftKey: false }),
			false,
			"Must reject Shift+N when shiftKey is false",
		);

		// Keyboard: Ctrl+S or Cmd+S
		const ctrlSTrigger = { type: "keyboard" as const, key: "s", ctrlKey: true };
		assert.strictEqual(
			isActionTriggerSatisfied(ctrlSTrigger, { type: "keydown", key: "S", ctrlKey: true }),
			true,
			"Must match Ctrl+S",
		);
		assert.strictEqual(
			isActionTriggerSatisfied(ctrlSTrigger, { type: "keydown", key: "s", metaKey: true }),
			true,
			"Must match Cmd+S on macOS",
		);
		assert.strictEqual(
			isActionTriggerSatisfied(ctrlSTrigger, { type: "keydown", key: "s", ctrlKey: false, metaKey: false }),
			false,
			"Must reject 's' without Ctrl/Cmd",
		);

		// Custom Event
		const customTrigger = { type: "custom_event" as const, eventName: "dente:tooth-selected" };
		assert.strictEqual(
			isActionTriggerSatisfied(customTrigger, { type: "custom_event", eventName: "dente:tooth-selected" }),
			true,
		);
		assert.strictEqual(
			isActionTriggerSatisfied(customTrigger, { type: "custom_event", eventName: "other-event" }),
			false,
		);
	});

	await t.test("5. Progress state machine and localStorage lifecycle", () => {
		// Mock Storage
		const storageMap = new Map<string, string>();
		const mockStorage: Storage = {
			getItem: (key: string) => storageMap.get(key) ?? null,
			setItem: (key: string, val: string) => {
				storageMap.set(key, String(val));
			},
			removeItem: (key: string) => {
				storageMap.delete(key);
			},
			clear: () => storageMap.clear(),
			key: (idx: number) => Array.from(storageMap.keys())[idx] ?? null,
			length: storageMap.size,
		};

		const originalWindow = (globalThis as unknown as { window?: { localStorage?: Storage } }).window;
		(globalThis as unknown as { window: { localStorage: Storage } }).window = {
			localStorage: mockStorage,
		};

		try {
			// Initially default state
			const initial = loadQuestProgress();
			assert.strictEqual(initial.activeTrackId, "solo_doctor");
			assert.strictEqual(initial.currentStepIndex, 0);
			assert.strictEqual(initial.isTourActive, false);
			assert.strictEqual(initial.isDismissedPermanently, false);

			// Start Solo Doctor Track
			const started = startQuestTrack("solo_doctor");
			assert.strictEqual(started.isTourActive, true);
			assert.strictEqual(started.currentStepIndex, 0);
			assert.strictEqual(mockStorage.getItem(DENTE_TOUR_STORAGE_KEY), null);

			// Advance step 1 -> step 2
			const step2 = advanceQuestStep(started);
			assert.strictEqual(step2.currentStepIndex, 1);
			assert.ok(step2.completedStepIds.includes("schedule_1click"));

			// Skip step 2 -> step 3
			const step3 = skipQuestStep(step2);
			assert.strictEqual(step3.currentStepIndex, 2);

			// Advance step 3 -> step 4
			const step4 = advanceQuestStep(step3);
			assert.strictEqual(step4.currentStepIndex, 3);

			// Advance final step 4 -> completed
			const completed = advanceQuestStep(step4);
			assert.strictEqual(completed.tracksProgress.solo_doctor.completed, true);
			assert.strictEqual(completed.isTourActive, false);
			// Must sync legacy key
			assert.strictEqual(mockStorage.getItem(DENTE_TOUR_STORAGE_KEY), "true");

			// Start reception admin track
			const adminStarted = startQuestTrack("reception_admin");
			assert.strictEqual(adminStarted.activeTrackId, "reception_admin");
			assert.strictEqual(adminStarted.currentStepIndex, 0);
			assert.strictEqual(adminStarted.isTourActive, true);

			// Dismiss permanently
			const dismissed = dismissQuestTourPermanently();
			assert.strictEqual(dismissed.isDismissedPermanently, true);
			assert.strictEqual(dismissed.isTourActive, false);
			assert.strictEqual(mockStorage.getItem(DENTE_TOUR_STORAGE_KEY), "true");

			// Reset progress
			const reset = resetQuestProgress();
			assert.strictEqual(reset.isDismissedPermanently, false);
			assert.strictEqual(reset.tracksProgress.solo_doctor.completed, false);
		} finally {
			if (originalWindow) {
				(globalThis as unknown as { window?: { localStorage?: Storage } }).window = originalWindow;
			} else {
				delete (globalThis as unknown as { window?: unknown }).window;
			}
		}
	});

	await t.test("6. Legacy dente_tour_completed backward compatibility fallback", () => {
		const storageMap = new Map<string, string>();
		storageMap.set(DENTE_TOUR_STORAGE_KEY, "true"); // User previously completed legacy tour

		const mockStorage: Storage = {
			getItem: (key: string) => storageMap.get(key) ?? null,
			setItem: (key: string, val: string) => {
				storageMap.set(key, String(val));
			},
			removeItem: (key: string) => {
				storageMap.delete(key);
			},
			clear: () => storageMap.clear(),
			key: (idx: number) => Array.from(storageMap.keys())[idx] ?? null,
			length: storageMap.size,
		};

		const originalWindow = (globalThis as unknown as { window?: { localStorage?: Storage } }).window;
		(globalThis as unknown as { window: { localStorage: Storage } }).window = {
			localStorage: mockStorage,
		};

		try {
			const loaded = loadQuestProgress();
			assert.strictEqual(loaded.isDismissedPermanently, true, "Legacy true must treat as dismissed permanently");
			assert.strictEqual(loaded.isTourActive, false);
			assert.strictEqual(loaded.tracksProgress.solo_doctor.completed, true);
		} finally {
			if (originalWindow) {
				(globalThis as unknown as { window?: { localStorage?: Storage } }).window = originalWindow;
			} else {
				delete (globalThis as unknown as { window?: unknown }).window;
			}
		}
	});

	await t.test("7. getNextTrackId provides sequential multi-track continuity", () => {
		for (let i = 0; i < ALL_QUEST_TRACK_IDS.length; i += 1) {
			const current = ALL_QUEST_TRACK_IDS[i]!;
			const expectedNext = i + 1 < ALL_QUEST_TRACK_IDS.length ? ALL_QUEST_TRACK_IDS[i + 1]! : null;
			assert.strictEqual(getNextTrackId(current), expectedNext);
		}
	});

	await t.test("8. resetQuestProgress(trackId) selectively resets track progress without wiping other tracks", () => {
		const storageMap = new Map<string, string>();
		const mockStorage: Storage = {
			getItem: (key: string) => storageMap.get(key) ?? null,
			setItem: (key: string, val: string) => storageMap.set(key, String(val)),
			removeItem: (key: string) => { storageMap.delete(key); },
			clear: () => storageMap.clear(),
			key: (idx: number) => Array.from(storageMap.keys())[idx] ?? null,
			length: storageMap.size,
		};

		const originalWindow = (globalThis as unknown as { window?: { localStorage?: Storage } }).window;
		(globalThis as unknown as { window: { localStorage: Storage } }).window = {
			localStorage: mockStorage,
		};

		try {
			// Set up state where solo_doctor has progress
			const initial = startQuestTrack("solo_doctor");
			const step2 = advanceQuestStep(initial); // completed schedule_1click
			const step3 = advanceQuestStep(step2); // completed odontogram_formula

			assert.ok(step3.completedStepIds.includes("schedule_1click"));
			assert.ok(step3.completedStepIds.includes("odontogram_formula"));

			// Reset solo_doctor track specifically
			const resetSolo = resetQuestProgress("solo_doctor");
			assert.strictEqual(resetSolo.tracksProgress.solo_doctor.completed, false);
			assert.strictEqual(resetSolo.tracksProgress.solo_doctor.completedStepIds.length, 0);
			assert.strictEqual(resetSolo.currentStepIndex, 0);
			assert.strictEqual(resetSolo.isTourActive, true);
			// completedStepIds must no longer contain solo_doctor step IDs
			assert.strictEqual(resetSolo.completedStepIds.includes("schedule_1click"), false);
			assert.strictEqual(resetSolo.completedStepIds.includes("odontogram_formula"), false);
		} finally {
			if (originalWindow) {
				(globalThis as unknown as { window?: { localStorage?: Storage } }).window = originalWindow;
			} else {
				delete (globalThis as unknown as { window?: unknown }).window;
			}
		}
	});

	await t.test("9. Selector wiring: VisitBillingActionsFooter, SidebarNavList and FinanceToolbarActions render tour targets", () => {
		const billingHtml = renderToStaticMarkup(
			React.createElement(VisitBillingActionsFooter, {
				isSaving: false,
				totals: {
					rawTotalRub: 1000,
					discountRub: 0,
					totalDueRub: 1000,
					effectiveDiscountPercent: 0,
					isWarranty100: false,
					itemsCount: 1,
				},
				effectiveDmsCoverage: 0,
				onSave: () => {},
				onPrintEstimate: () => {},
				onOpenDmsModal: () => {},
				onOpenPaymentModal: () => {},
			}),
		);
		assert.ok(billingHtml.includes('data-tour="cashier-pay"'), "VisitBillingActionsFooter must render data-tour='cashier-pay'");

		const sidebarHtml = renderToStaticMarkup(
			React.createElement(SidebarNavList, {
				allowedViews: ["schedule", "finance", "visit"],
				currentView: "schedule",
				reorderItemsCount: 0,
			}),
		);
		assert.ok(sidebarHtml.includes('data-tour="fast-cashier"'), "SidebarNavList must render fast-cashier tour selector");

		const financeHtml = renderToStaticMarkup(
			React.createElement(FinanceToolbarActions, {
				billingSummary: { totalDueRub: 5000 } as Parameters<typeof FinanceToolbarActions>[0]["billingSummary"],
				onPayDebtQuick: () => {},
				money: (val) => `${val ?? 0} ₽`,
				onOpenInvoices: () => {},
			}),
		);
		assert.ok(financeHtml.includes('data-tour="cashier-pay"'), "FinanceToolbarActions pay debt button must render data-tour='cashier-pay'");
	});

	await t.test("10. Doctor Autonomy: Pause and Resume continuity preserves progress without restarting from step 0", () => {
		const storageMap = new Map<string, string>();
		const mockStorage: Storage = {
			getItem: (key: string) => storageMap.get(key) ?? null,
			setItem: (key: string, val: string) => storageMap.set(key, String(val)),
			removeItem: (key: string) => { storageMap.delete(key); },
			clear: () => storageMap.clear(),
			key: (idx: number) => Array.from(storageMap.keys())[idx] ?? null,
			length: storageMap.size,
		};

		const originalWindow = (globalThis as unknown as { window?: { localStorage?: Storage } }).window;
		(globalThis as unknown as { window: { localStorage: Storage } }).window = {
			localStorage: mockStorage,
		};

		try {
			// Doctor starts quest track
			const initial = startQuestTrack("solo_doctor");
			assert.strictEqual(initial.isTourActive, true);
			assert.strictEqual(initial.currentStepIndex, 0);

			// Doctor finishes step 1
			const step1Finished = advanceQuestStep(initial);
			assert.strictEqual(step1Finished.currentStepIndex, 1);
			assert.ok(step1Finished.completedStepIds.includes("schedule_1click"));

			// Doctor finishes step 2
			const step2Finished = advanceQuestStep(step1Finished);
			assert.strictEqual(step2Finished.currentStepIndex, 2);
			assert.ok(step2Finished.completedStepIds.includes("odontogram_formula"));

			// Patient walks in! Doctor presses Esc or closes modal (pauseQuestTour)
			const paused = pauseQuestTour();
			assert.strictEqual(paused.isTourActive, false, "Tour must be inactive when paused");
			assert.strictEqual(paused.currentStepIndex, 2, "Current step index must be preserved");
			assert.ok(paused.completedStepIds.includes("odontogram_formula"), "Completed steps must be preserved");

			// Doctor is free later, clicks 'Квест врача (3 мин)' in topbar to resume
			const resumed = startQuestTrack("solo_doctor");
			assert.strictEqual(resumed.isTourActive, true, "Tour becomes active again on resume");
			assert.strictEqual(resumed.currentStepIndex, 2, "Tour must resume from step index 2, NOT 0!");
			assert.ok(resumed.completedStepIds.includes("odontogram_formula"), "Completed step IDs must remain intact");

			// Test explicit reset flag: if doctor explicitly clicks reset, it starts at 0
			const explicitlyReset = startQuestTrack("solo_doctor", { reset: true });
			assert.strictEqual(explicitlyReset.currentStepIndex, 0, "Explicit reset must start from step 0");
		} finally {
			if (originalWindow) {
				(globalThis as unknown as { window?: { localStorage?: Storage } }).window = originalWindow;
			} else {
				delete (globalThis as unknown as { window?: unknown }).window;
			}
		}
	});
});

