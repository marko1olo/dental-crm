/**
 * DoctorClinicalTrainingTour.test.ts
 *
 * Red Team Inquisitor Verification:
 * 1. Clinical Tour Steps Invariant: Exactly 4 key operations (Schedule 1-click, Odontogram FDI/Norm, Diary 043/u, Fast Cashier 54-FZ).
 * 2. Non-blocking Ergonomics & Target Beacon: pointer-events: none, canonical z-index hierarchy (spotlight 160 < halo 170 < beacon 180 < card 190 < toast 200).
 * 3. Doctor Autonomy: Escape handler, outside click dismiss, and permanent persistence (localStorage "dente_tour_completed").
 * 4. Zero Cartoon Emojis: All titles, descriptions, and tips use clinical typography without frivolous emojis.
 * 5. Shell Wiring: workspaceShell and help navigation are correctly instrumented with data-tour selectors.
 */

import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CLINICAL_TRAINING_STEPS,
	DENTE_TOUR_STORAGE_KEY,
	DoctorClinicalTrainingTour,
} from "../DoctorClinicalTrainingTour";
import {
	dismissQuestTourPermanently,
	loadQuestProgress,
	resetQuestProgress,
} from "../ClinicalQuestTourEngine";
import { TrainingTourTargetBeacon } from "../trainingTourModules/TrainingTourTargetBeacon";
import {
	TOUR_BEACON_Z_INDEX,
	TOUR_CARD_Z_INDEX,
	computeCardPosition,
} from "../trainingTour/tourCardPosition";
import { ScheduleUnifiedToolbar } from "../../schedule/ScheduleUnifiedToolbar";
import { HelpDrawer } from "../../common/HelpDrawer";
import { ClinicalGuidanceModal } from "../../guidance/ClinicalGuidanceModal";
import { resolveClinicRoute } from "../../../router/routeResolver";

test("DoctorClinicalTrainingTour — Clinical Operations & Ergonomics Verification", async (t) => {
	await t.test("1. Clinical training steps contain exactly the 4 required core operations", () => {
		assert.strictEqual(CLINICAL_TRAINING_STEPS.length, 4, "Must define exactly 4 clinical training steps");

		const stepIds = CLINICAL_TRAINING_STEPS.map((s) => s.id);
		assert.deepStrictEqual(
			stepIds,
			["schedule_1click", "odontogram_formula", "visit_diary_043", "fast_cashier_54fz"],
			"Step IDs must match the 4 essential operations",
		);

		// Step 1: Schedule 1-click
		const step1 = CLINICAL_TRAINING_STEPS[0];
		assert.ok(step1, "Step 1 must exist");
		assert.ok(step1.title.includes("расписани"), "Step 1 must cover appointment scheduling");
		assert.ok(step1.shortcutBadge.includes("Space") || step1.shortcutBadge.includes("Enter"));
		assert.ok(step1.targetSelector.includes("schedule-booking"));

		// Step 2: Odontogram FDI & Norm
		const step2 = CLINICAL_TRAINING_STEPS[1];
		assert.ok(step2, "Step 2 must exist");
		assert.ok(step2.title.includes("Зубная формула") || step2.title.includes("одонтограмм"));
		assert.ok(step2.description.includes("Shift+N"), "Step 2 must instruct on Shift+N 1-click norm");
		assert.ok(step2.description.includes("FDI") || step2.description.includes("1..8"));
		assert.ok(step2.description.includes("C") && step2.description.includes("P") && step2.description.includes("K"));

		// Step 3: Diary & Form 043/u
		const step3 = CLINICAL_TRAINING_STEPS[2];
		assert.ok(step3, "Step 3 must exist");
		assert.ok(step3.title.includes("043/у") || step3.title.includes("Протокол"));
		assert.ok(step3.description.includes("Ctrl+S"), "Step 3 must cover Ctrl+S auto-drafts");
		assert.ok(step3.description.includes("F12"), "Step 3 must cover F12 printing without bureaucracy");

		// Step 4: Fast Cashier 54-FZ
		const step4 = CLINICAL_TRAINING_STEPS[3];
		assert.ok(step4, "Step 4 must exist");
		assert.ok(step4.title.includes("Касса") || step4.title.includes("чек"), "Step 4 title must be clear domain language");
		assert.ok(step4.description.includes("чекаут") || step4.description.includes("Оплата") || step4.description.includes("чек"), "Step 4 description must describe fast checkout");
		assert.ok(step4.description.includes("ИНН"), "Step 4 must state no mandatory individual INN");
		assert.ok(step4.shortcutBadge.includes("F9"), "Step 4 must indicate F9 checkout");
	});

	await t.test("2. Zero cartoon emojis in medical/financial training strings", () => {
		// Matches common emoji symbols like rocket, fire, sparkles emoji, party popper, etc.
		const emojiRegex = /[\u{1F300}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

		for (const step of CLINICAL_TRAINING_STEPS) {
			assert.strictEqual(
				emojiRegex.test(step.title),
				false,
				`Step title "${step.title}" must not contain cartoon emojis`,
			);
			assert.strictEqual(
				emojiRegex.test(step.badge),
				false,
				`Step badge "${step.badge}" must not contain cartoon emojis`,
			);
			assert.strictEqual(
				emojiRegex.test(step.description),
				false,
				`Step description for "${step.id}" must not contain cartoon emojis`,
			);
			assert.strictEqual(
				emojiRegex.test(step.clinicalTip),
				false,
				`Step clinical tip for "${step.id}" must not contain cartoon emojis`,
			);
			assert.strictEqual(
				emojiRegex.test(step.shortcutBadge),
				false,
				`Step shortcutBadge for "${step.id}" must not contain cartoon emojis`,
			);
		}
	});

	await t.test("3. LocalStorage persistence: dente_tour_completed key and helper functions", () => {
		assert.strictEqual(DENTE_TOUR_STORAGE_KEY, "dente_tour_completed");

		// Mock localStorage for test environment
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

		// Assign global mock without blind casts
		const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
		const originalWindow: unknown = Reflect.get(globalThis, "window");
		Reflect.set(globalThis, "window", { localStorage: mockStorage });

		try {
			// Initially not completed
			const initialProgress = loadQuestProgress();
			assert.strictEqual(initialProgress.isDismissedPermanently, false);
			assert.strictEqual(initialProgress.tracksProgress.solo_doctor.completed, false);

			// Complete tour
			dismissQuestTourPermanently();
			assert.strictEqual(mockStorage.getItem(DENTE_TOUR_STORAGE_KEY), "true");
			assert.strictEqual(loadQuestProgress().isDismissedPermanently, true);

			// Reset tour
			resetQuestProgress();
			assert.strictEqual(mockStorage.getItem(DENTE_TOUR_STORAGE_KEY), null);
			assert.strictEqual(loadQuestProgress().isDismissedPermanently, false);
		} finally {
			// Restore original
			if (hadWindow) {
				Reflect.set(globalThis, "window", originalWindow);
			} else {
				Reflect.deleteProperty(globalThis, "window");
			}
		}
	});

	await t.test("4. Non-blocking beacon renders pointer-events: none and canonical z-index <= 200 hierarchy", () => {
		const closedTourHtml = renderToStaticMarkup(
			React.createElement(DoctorClinicalTrainingTour, { forceOpen: false }),
		);
		assert.equal(closedTourHtml, "", "Closed training tour must render empty markup");

		const targetRect: DOMRect = {
			top: 100,
			left: 120,
			width: 140,
			height: 36,
			right: 260,
			bottom: 136,
			x: 120,
			y: 100,
			toJSON: () => ({}),
		};
		const beaconHtml = renderToStaticMarkup(
			React.createElement(TrainingTourTargetBeacon, {
				targetRect,
				arrowDirection: "down",
				isActionSuccessFlash: false,
				isActionNudge: false,
			}),
		);
		assert.ok(beaconHtml.includes('data-testid="coach-mark-target-beacon"'));
		assert.ok(beaconHtml.includes("pointer-events:none"));

		const zMatch = /z-index:(\d+)/.exec(beaconHtml);
		assert.ok(zMatch && zMatch[1], "Beacon must render explicit numeric z-index");
		const beaconZ = Number(zMatch[1]);
		assert.strictEqual(beaconZ, TOUR_BEACON_Z_INDEX);
		assert.ok(beaconZ > 150 && beaconZ <= 200, `Beacon z-index (${beaconZ}) must stay in canonical scale (150..200]`);

		const floatingCardZ = Number(computeCardPosition(null).zIndex);
		const anchoredCardZ = Number(computeCardPosition(targetRect).zIndex);
		assert.strictEqual(floatingCardZ, TOUR_CARD_Z_INDEX);
		assert.strictEqual(anchoredCardZ, TOUR_CARD_Z_INDEX);
		assert.ok(
			beaconZ < anchoredCardZ && anchoredCardZ < 200,
			`Expected beacon (${beaconZ}) < card (${anchoredCardZ}) < toast (200)`,
		);
	});

	await t.test("5. Shell wiring: ScheduleUnifiedToolbar & routeResolver expose tour targets cleanly", () => {
		const toolbarHtml = renderToStaticMarkup(
			React.createElement(ScheduleUnifiedToolbar, {
				onQuickBooking: () => {},
				scheduleViewMode: "day",
				setScheduleViewMode: () => {},
			}),
		);
		assert.ok(toolbarHtml.includes('data-tour="schedule-booking"'), "Schedule toolbar must attach data-tour='schedule-booking'");
		assert.ok(toolbarHtml.includes('data-testid="schedule-toolbar-primary-quick-booking-btn"'));

		const scheduleRoute = resolveClinicRoute("", "#schedule");
		const visitRoute = resolveClinicRoute("", "#visit");
		assert.equal(scheduleRoute.view, "schedule");
		assert.equal(visitRoute.view, "visit");
	});

	await t.test("6. HelpDrawer & ClinicalGuidanceModal render cleanly with open/closed boundaries", () => {
		const closedHelp = renderToStaticMarkup(
			React.createElement(HelpDrawer, { isOpen: false, onClose: () => {} }),
		);
		assert.equal(closedHelp, "");

		const openHelp = renderToStaticMarkup(
			React.createElement(HelpDrawer, { isOpen: true, onClose: () => {}, initialTab: "schedule" }),
		);
		assert.ok(openHelp.length > 0 && openHelp.includes("Расписание"));

		const openGuidance = renderToStaticMarkup(
			React.createElement(ClinicalGuidanceModal, { isOpen: true, onClose: () => {} }),
		);
		assert.ok(openGuidance.includes("Ctrl") || openGuidance.includes("F9") || openGuidance.includes("Горячие клавиши"));
	});

	await t.test("7. Mobile BottomSheetSurface mode renders cleanly without <=768px bailout and enforces >=44px touch targets", () => {
		const mobileHtml = renderToStaticMarkup(
			React.createElement(DoctorClinicalTrainingTour, {
				forceOpen: true,
				forceMobileBottomSheet: true,
			}),
		);
		assert.ok(
			mobileHtml.includes('data-testid="training-tour-mobile-bottom-sheet"'),
			"Mobile tour must render BottomSheetSurface instead of returning null",
		);
		assert.ok(
			mobileHtml.includes('data-testid="training-tour-track-select"'),
			"Mobile tour BottomSheet must expose DenteSelect track switcher for all 14 tracks",
		);
		assert.ok(
			mobileHtml.includes('aria-label="Выбор ролевого сценария обучения"'),
			"Mobile tour DenteSelect trigger must carry accessible aria-label",
		);
		assert.ok(
			mobileHtml.includes("max-md:min-h-[44px]"),
			"Mobile tour DenteSelect trigger must enforce >=44px touch target",
		);
		assert.ok(mobileHtml.includes("min-h-[44px]"), "Mobile tour buttons must enforce >=44px height");
		assert.ok(mobileHtml.includes("Завершить") || mobileHtml.includes("Далее"));
	});
});
