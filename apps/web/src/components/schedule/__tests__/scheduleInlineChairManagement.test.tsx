/**
 * scheduleInlineChairManagement.test.tsx
 *
 * Schedule Inline Chair Management & Quick Add Modal Parity Suite.
 * Uses SSR renderToStaticMarkup + pure exported helpers (Mandate 8wx, 0 createRoot / setupMockDom).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	QuickAddChairModal,
	CHAIR_COLOR_PRESETS,
	CHAIR_SPECIALTY_PRESETS,
	type QuickAddChairData,
} from "../QuickAddChairModal";
import {
	buildQuickAddChairPayload,
	resolveQuickAddChairDefaults,
} from "../quickAddChairModalModules/useQuickAddChairForm";
import { submitChairData } from "../quickAddChairModalModules/quickAddChairApi";
import {
	ScheduleUnifiedToolbar as ScheduleFilterStrip,
	type ScheduleUnifiedToolbarProps as ScheduleFilterStripProps,
} from "../ScheduleUnifiedToolbar";
import { DURATION_PRESETS } from "../patientReliabilityScore";

const noop = () => {};

function createDefaultFilterStripProps(
	overrides: Partial<ScheduleFilterStripProps> = {},
): ScheduleFilterStripProps {
	return {
		scheduleDateFilter: "2026-09-07",
		setScheduleDateFilter: noop,
		stepScheduleDay: noop,
		activeScheduleFilterCount: 0,
		resetScheduleFilters: noop,
		staffMembers: [
			{ id: "doc-1", fullName: "Д-р Иванов И.И.", active: true, role: "doctor" },
		],
		chairs: [
			{ id: "chair-1", name: "Кресло 1", active: true, specialization: "therapist", room: "Каб. 1" },
			{ id: "chair-2", name: "Кресло 2", active: true, specialization: "surgeon", room: "Каб. 2" },
		],
		isSoloDoctor: false,
		scheduleDoctorFilterId: null,
		setScheduleDoctorFilterId: noop,
		scheduleChairFilterId: null,
		setScheduleChairFilterId: noop,
		...overrides,
	};
}

describe("Schedule Inline Chair Management & Quick Add Modal (Schedule & Chair Grid Parity)", () => {
	it("1. renders '+ Кресло' button and options item in ScheduleFilterStrip with >=44px mobile touch target", () => {
		const html = renderToStaticMarkup(<ScheduleFilterStrip {...createDefaultFilterStripProps()} />);

		const addChairMatch = html.match(/<button[^>]*data-testid="schedule-add-chair-btn"[^>]*>/);
		assert.ok(addChairMatch, "schedule-add-chair-btn must render");
		assert.ok(addChairMatch[0].includes("min-h-[44px]"));
		assert.ok(addChairMatch[0].includes("min-w-[44px]"));
		assert.ok(html.includes("+ Кресло"));

		const optionsAddMatch = html.match(/<button[^>]*data-testid="schedule-options-add-chair-btn"[^>]*>/);
		assert.ok(optionsAddMatch, "schedule-options-add-chair-btn must render");
		assert.ok(
			optionsAddMatch[0].includes("max-md:min-h-[44px]") || optionsAddMatch[0].includes("min-h-[44px]"),
		);
		assert.ok(html.includes("Добавить кресло"));
		assert.equal(html.includes("(+ Кресло)"), false);
	});

	it("2. QuickAddChairModal omits markup when closed and renders unlocked submit CTA when open", () => {
		const closedHtml = renderToStaticMarkup(
			<QuickAddChairModal isOpen={false} onClose={noop} existingChairsCount={2} />,
		);
		assert.strictEqual(closedHtml, "", "Closed modal must render empty markup");

		const openHtml = renderToStaticMarkup(
			<QuickAddChairModal isOpen={true} onClose={noop} existingChairsCount={0} />,
		);
		assert.ok(openHtml.includes("Новое стоматологическое кресло"));
		assert.ok(openHtml.includes("Добавление кабинета и привязка дежурного врача в расписание"));
		assert.ok(openHtml.includes("+ Добавить кресло"));

		const submitMatch = openHtml.match(/<button[^>]*data-testid="quick-add-chair-submit-btn"[^>]*>/);
		assert.ok(submitMatch, "Submit button must render");
		assert.strictEqual(
			/\bdisabled(?:=|[\s>])/.test(submitMatch[0]),
			false,
			"Submit button must NEVER be disabled even with empty name (Mandate 8e)",
		);
	});

	it("3. resolveQuickAddChairDefaults and buildQuickAddChairPayload generate safe defaults and handle negative/edit cases", () => {
		assert.deepEqual(resolveQuickAddChairDefaults(0), {
			isEditMode: false,
			defaultChairName: "Кресло 1",
			defaultRoomName: "Кабинет 1",
		});
		assert.deepEqual(resolveQuickAddChairDefaults(3), {
			isEditMode: false,
			defaultChairName: "Кресло 4",
			defaultRoomName: "Кабинет 4",
		});
		// Negative/invalid count clamps safely to 0 -> "Кресло 1"
		assert.deepEqual(resolveQuickAddChairDefaults(-5), {
			isEditMode: false,
			defaultChairName: "Кресло 1",
			defaultRoomName: "Кабинет 1",
		});
		assert.deepEqual(resolveQuickAddChairDefaults(Number.NaN), {
			isEditMode: false,
			defaultChairName: "Кресло 1",
			defaultRoomName: "Кабинет 1",
		});

		const built = buildQuickAddChairPayload({
			chairName: "   ",
			roomNumber: "",
			defaultChairName: "Кресло 1",
			defaultRoomName: "Кабинет 1",
			selectedSpecialty: "therapist",
			selectedColor: "#0d9488",
			isActive: true,
			defaultDoctorId: "  ",
			branchId: "",
		});
		assert.equal(built.finalName, "Кресло 1");
		assert.equal(built.finalRoom, "Кабинет 1");
		assert.equal(built.payload.defaultDoctorId, null);
		assert.equal(built.payload.color, "#0d9488");
	});

	it("4. submitChairData calls onAddChair on success and does NOT call onClose when callback rejects", async () => {
		const created: QuickAddChairData[] = [];
		let closeCalls = 0;
		const payload: QuickAddChairData = {
			name: "Кресло 1",
			room: "Кабинет 1",
			specialization: "therapist",
			color: "#0d9488",
			isActive: true,
			defaultDoctorId: null,
		};

		await submitChairData({
			isEditMode: false,
			finalName: payload.name,
			payload,
			onAddChair: async (d) => {
				created.push(d);
			},
			onClose: () => {
				closeCalls += 1;
			},
		});
		assert.equal(created.length, 1);
		assert.equal(closeCalls, 1);

		// Negative case: API/callback failure keeps modal open (no fake close)
		let closeAfterFail = 0;
		await submitChairData({
			isEditMode: false,
			finalName: payload.name,
			payload,
			onAddChair: async () => {
				throw new Error("Simulated save error");
			},
			onClose: () => {
				closeAfterFail += 1;
			},
		});
		assert.equal(closeAfterFail, 0, "Modal must stay open when save fails");
	});

	it("5. all interactive controls in QuickAddChairModal meet >=44px mobile touch target requirement", () => {
		const html = renderToStaticMarkup(
			<QuickAddChairModal isOpen={true} onClose={noop} existingChairsCount={1} onAddChair={noop} />,
		);

		const closeMatch = html.match(
			/<button[^>]*data-testid="quick-add-chair-(?:modal-)?close-btn"[^>]*>/,
		);
		assert.ok(closeMatch, "Close button must render");
		assert.ok(closeMatch[0].includes("min-h-[44px]") && closeMatch[0].includes("min-w-[44px]"));

		const nameInputMatch = html.match(/<input[^>]*data-testid="quick-add-chair-name-input"[^>]*>/);
		assert.ok(nameInputMatch && nameInputMatch[0].includes("44px"));

		const roomInputMatch = html.match(/<input[^>]*data-testid="quick-add-chair-room-input"[^>]*>/);
		assert.ok(roomInputMatch && roomInputMatch[0].includes("44px"));

		for (const spec of CHAIR_SPECIALTY_PRESETS) {
			const match = html.match(new RegExp(`<button[^>]*data-testid="quick-add-chair-spec-${spec.id}"[^>]*>`));
			assert.ok(match && match[0].includes("min-h-[44px]"), `Spec button ${spec.id} must be >=44px`);
		}
		for (const color of CHAIR_COLOR_PRESETS) {
			const match = html.match(new RegExp(`<button[^>]*data-testid="quick-add-chair-color-${color.id}"[^>]*>`));
			assert.ok(match, `Color button ${color.id} must render`);
			const hasInline44 =
				match[0].includes("min-height:44px") && match[0].includes("min-width:44px");
			const hasClass44 =
				match[0].includes("min-h-[44px]") && match[0].includes("min-w-[44px]");
			assert.ok(
				hasInline44 || hasClass44,
				`Color button ${color.id} must be >=44x44px, got: ${match[0]}`,
			);
		}

		const cancelMatch = html.match(/<button[^>]*data-testid="quick-add-chair-cancel-btn"[^>]*>/);
		assert.ok(cancelMatch && cancelMatch[0].includes("44px"));

		const submitMatch = html.match(/<button[^>]*data-testid="quick-add-chair-submit-btn"[^>]*>/);
		assert.ok(submitMatch && submitMatch[0].includes("44px"));
	});

	it("6. 'Моё кресло' chip renders at >=4 chairs, stays hidden at <4 chairs, and marks active state", () => {
		const fourChairs = [
			{ id: "chair-1", name: "Кресло 1", active: true, specialization: "therapist", room: "Каб. 1" },
			{ id: "chair-2", name: "Кресло 2", active: true, specialization: "surgeon", room: "Каб. 2" },
			{ id: "chair-3", name: "Кресло 3", active: true, specialization: "orthodontist", room: "Каб. 3" },
			{ id: "chair-4", name: "Кресло 4", active: true, specialization: "orthopedist", room: "Каб. 4" },
		];
		const baseFourProps = createDefaultFilterStripProps({
			chairs: fourChairs,
			currentDoctorId: "doc-1",
			chairDoctorAssignments: {
				"chair-2": {
					chairId: "chair-2",
					doctorId: "doc-1",
					doctorName: "Д-р Иванов И.И.",
					shiftPreset: "full",
					shiftLabel: "Полный день",
					shiftHours: "08:00–20:00",
				},
			},
		});

		const lessThanFourHtml = renderToStaticMarkup(
			<ScheduleFilterStrip {...baseFourProps} chairs={fourChairs.slice(0, 3)} />,
		);
		assert.strictEqual(
			lessThanFourHtml.includes('data-testid="schedule-my-chair-btn"'),
			false,
			"'Моё кресло' chip must stay hidden when fewer than 4 chairs",
		);

		const fourInactiveHtml = renderToStaticMarkup(<ScheduleFilterStrip {...baseFourProps} />);
		const myChairMatch = fourInactiveHtml.match(/<button[^>]*data-testid="schedule-my-chair-btn"[^>]*>/);
		assert.ok(myChairMatch, "'Моё кресло' button must render at >=4 chairs");
		assert.ok(fourInactiveHtml.includes("Моё кресло (Кресло 2)"));
		assert.ok(myChairMatch[0].includes("min-h-[44px]"));

		const fourActiveHtml = renderToStaticMarkup(
			<ScheduleFilterStrip {...baseFourProps} scheduleChairFilterId="chair-2" />,
		);
		const activeMatch = fourActiveHtml.match(/<button[^>]*data-testid="schedule-my-chair-btn"[^>]*>/);
		assert.ok(activeMatch && activeMatch[0].includes("active"));
	});

	it("7. DURATION_PRESETS includes 45-minute therapy preset (Mandates 8e, 8k)", () => {
		const preset45 = DURATION_PRESETS.find((p) => p.minutes === 45);
		assert.ok(preset45, "45 min preset must exist");
		assert.equal(preset45.label, "45 мин");
		assert.equal(preset45.serviceHint, "Терапия");
	});
});
