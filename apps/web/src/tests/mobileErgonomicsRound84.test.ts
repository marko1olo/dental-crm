/**
 * Unit Test Suite for Round 84: Mobile Adaptability (375px–414px) & Touch-First Ergonomics
 * (DOMAIN: MOBILE TOUCH TARGETS & ADAPTIVE ODONTOGRAM ARCH)
 */

import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import {
	ALL_ADULT_TEETH_NUMBERS,
	BOTTOM_TEETH,
	MIN_ARCH_SCALE,
	TOP_TEETH,
	executeWisdomMissingAction,
} from "../components/odontogram/ToothChart";
import { CLINICAL_PRESETS, ClinicalQuickPresetsBar } from "../components/visit/ClinicalQuickPresetsBar";
import { ScheduleMobileBottomBar, extractToothBadge } from "../components/schedule/mobile/ScheduleMobileAgendaView";
import { MobileBottomSheet, MobileSegmentedControl } from "../components/mobile";

test("Round 84: Mobile Adaptability (375px-414px) & Touch-First Ergonomics Suite", async (t) => {
	await t.test("1. Dental arch scaling covers all 32 teeth without clipping edge molars (18, 28, 38, 48)", () => {
		assert.equal(ALL_ADULT_TEETH_NUMBERS.length, 32, "Must contain all 32 adult teeth");
		assert.equal(TOP_TEETH.includes(18), true, "Upper arch must include tooth 18");
		assert.equal(TOP_TEETH.includes(28), true, "Upper arch must include tooth 28");
		assert.equal(BOTTOM_TEETH.includes(48), true, "Lower arch must include tooth 48");
		assert.equal(BOTTOM_TEETH.includes(38), true, "Lower arch must include tooth 38");
		assert.equal(ALL_ADULT_TEETH_NUMBERS.includes(99), false, "Non-FDI tooth 99 must be excluded");
		assert.equal(MIN_ARCH_SCALE <= 0.35 && MIN_ARCH_SCALE > 0, true, "MIN_ARCH_SCALE must fit 375px mobile viewport");

		const recorded: number[][] = [];
		const applied = executeWisdomMissingAction({
			teethData: ALL_ADULT_TEETH_NUMBERS.map((toothNumber) => ({ toothNumber, state: "Healthy" })),
			onQuickStateChange: (targets) => {
				recorded.push(targets);
			},
			notify: () => {},
		});
		assert.equal(applied, true);
		assert.deepEqual(recorded, [[18, 28, 38, 48]]);
	});

	await t.test("2. ScheduleMobileBottomBar & extractToothBadge render mobile CTA and clean tooth parsing", () => {
		const visibleHtml = renderToString(
			React.createElement(ScheduleMobileBottomBar, {
				isVisible: true,
				onAction: () => {},
				label: "Записать пациента",
			}),
		);
		assert.equal(visibleHtml.includes("schedule-mobile-primary-action-btn"), true);
		assert.equal(visibleHtml.includes('data-testid="schedule-mobile-add-btn"'), true);
		assert.equal(visibleHtml.includes("Записать пациента"), true);

		const hiddenHtml = renderToString(
			React.createElement(ScheduleMobileBottomBar, {
				isVisible: false,
				onAction: () => {},
			}),
		);
		assert.equal(hiddenHtml, "");
		assert.equal(extractToothBadge("Лечение кариеса зуб 36"), "36");
		assert.equal(extractToothBadge("Осмотр без указания номера"), null);
	});

	await t.test("3. ClinicalQuickPresetsBar renders grid-cols-2 layout and >= 48-50px touch targets", () => {
		assert.equal(CLINICAL_PRESETS.length >= 10, true, "Must have comprehensive library of clinical presets");
		for (const preset of CLINICAL_PRESETS) {
			assert.equal(typeof preset.id, "string");
			assert.equal(preset.id.length > 0, true, "Preset must have non-empty id");
			assert.equal(preset.title.length > 0, true, "Preset must have title");
			assert.equal(preset.shortBadge.length > 0, true, "Preset must have shortBadge");
			assert.equal(preset.icd10.length > 0, true, "Preset must have icd10");
			assert.equal(preset.treatmentDescription.length > 0, true, "Preset must have treatmentDescription");
		}

		const barHtml = renderToString(
			React.createElement(ClinicalQuickPresetsBar, {
				onSelectPreset: () => {},
				defaultCollapsed: false,
			}),
		);
		assert.equal(barHtml.includes('data-testid="clinical-quick-presets-bar"'), true);
		assert.equal(barHtml.includes("grid-cols-2"), true, "ClinicalQuickPresetsBar must render 2-column grid");
		assert.equal(
			barHtml.includes("min-h-[50px]") || barHtml.includes("min-h-[48px]"),
			true,
			"Preset bar must expose >= 48-50px touch height",
		);
	});

	await t.test("4. MobileBottomSheet & MobileSegmentedControl enforce touch-first HIG markup", () => {
		const sheetHtml = renderToString(
			React.createElement(
				MobileBottomSheet,
				{
					isOpen: true,
					onClose: () => {},
					title: "Приём пациента",
				},
				React.createElement(MobileSegmentedControl, {
					options: [
						{ id: "day", label: "День" },
						{ id: "week", label: "Неделя" },
					],
					activeId: "day",
					onChange: () => {},
				}),
			),
		);
		assert.equal(sheetHtml.includes("mobile-bottom-sheet-surface"), true);
		assert.equal(sheetHtml.includes("mobile-bottom-sheet-close"), true);
		assert.equal(sheetHtml.includes('role="tablist"'), true);
		assert.equal(sheetHtml.includes('aria-selected="true"'), true);
	});
});
