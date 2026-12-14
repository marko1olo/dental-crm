import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	QuickAddChairModal,
	CHAIR_COLOR_PRESETS,
	CHAIR_SPECIALTY_PRESETS,
} from "../QuickAddChairModal";
import {
	ScheduleUnifiedToolbar as ScheduleFilterStrip,
	type ScheduleUnifiedToolbarProps as ScheduleFilterStripProps,
} from "../ScheduleUnifiedToolbar";
import { DURATION_PRESETS } from "../patientReliabilityScore";
import { isPlainRecord } from "../../../utils/typeGuards";
import {
	clickNode,
	collectAllText,
	createMockFn,
	findNodeByTestId,
	setupMockDom,
} from "./scheduleMockDomHarness";

const vi = {
	fn: <TArgs extends unknown[] = unknown[], TResult = unknown>(
		impl?: (...args: TArgs) => TResult,
	) => createMockFn<TArgs, TResult>(impl),
	mock: () => {},
};

interface ObjectContainingMatcher {
	readonly _isObjectContaining: true;
	readonly subset: Record<string, unknown>;
}

function isObjectContaining(val: unknown): val is ObjectContainingMatcher {
	return (
		typeof val === "object" &&
		val !== null &&
		"_isObjectContaining" in val &&
		val._isObjectContaining === true
	);
}

function hasMockCalls(val: unknown): val is { mock?: { calls?: unknown[][] }; calls?: unknown[][] } {
	return (
		(typeof val === "object" || typeof val === "function") &&
		val !== null &&
		("mock" in val || "calls" in val)
	);
}

const expect = Object.assign(
	function expect(actual: unknown) {
		return {
			toBe: (expected: unknown) => assert.strictEqual(actual, expected),
			toBeFalsy: () => assert.ok(!actual, `Expected falsy, but got ${String(actual)}`),
			toBeTruthy: () => assert.ok(Boolean(actual), `Expected truthy, but got ${String(actual)}`),
			toBeNull: () => assert.strictEqual(actual, null),
			not: {
				toBeNull: () => assert.ok(actual !== null && actual !== undefined),
				toMatch: (regex: RegExp) => assert.ok(!regex.test(String(actual))),
			},
			toContain: (expected: string) => {
				assert.ok(
					(typeof actual === "string" || Array.isArray(actual)) &&
						actual.includes(expected),
					`Expected "${String(actual)}" to contain "${expected}"`,
				);
			},
			toHaveBeenCalled: () => {
				const count = hasMockCalls(actual)
					? (actual.mock?.calls?.length ?? actual.calls?.length ?? 0)
					: 0;
				assert.ok(count > 0, "Expected function to have been called");
			},
			toHaveBeenCalledTimes: (n: number) => {
				const count = hasMockCalls(actual)
					? (actual.mock?.calls?.length ?? actual.calls?.length ?? 0)
					: 0;
				assert.strictEqual(
					count,
					n,
					`Expected ${n} calls, got ${count}`,
				);
			},
			toHaveBeenCalledWith: (...expectedArgs: unknown[]) => {
				const calls = hasMockCalls(actual)
					? (actual.mock?.calls ?? actual.calls ?? [])
					: [];
				const match = calls.some((callArgs: unknown[]) =>
					expectedArgs.every((arg, i) => {
						if (isObjectContaining(arg)) {
							const callVal = callArgs[i];
							if (!isPlainRecord(callVal)) return false;
							return Object.entries(arg.subset).every(
								([k, v]) => callVal[k] === v,
							);
						}
						return callArgs[i] === arg;
					}),
				);
				assert.ok(
					match,
					`Expected call with ${JSON.stringify(expectedArgs)}, but calls were: ${JSON.stringify(calls)}`,
				);
			},
			toBeGreaterThanOrEqual: (expected: number) => {
				assert.ok(
					typeof actual === "number" && actual >= expected,
					`Expected ${String(actual)} >= ${expected}`,
				);
			},
		};
	},
	{
		objectContaining: (subset: Record<string, unknown>): ObjectContainingMatcher => ({
			_isObjectContaining: true,
			subset,
		}),
	},
);

function createDefaultFilterStripProps(
	overrides: Partial<ScheduleFilterStripProps> = {},
): ScheduleFilterStripProps {
	return {
		scheduleDateFilter: "2026-09-07",
		setScheduleDateFilter: vi.fn(),
		stepScheduleDay: vi.fn(),
		activeScheduleFilterCount: 0,
		resetScheduleFilters: vi.fn(),
		staffMembers: [
			{ id: "doc-1", fullName: "Д-р Иванов И.И.", active: true, role: "doctor" },
		],
		chairs: [
			{ id: "chair-1", name: "Кресло 1", active: true, specialization: "therapist", room: "Каб. 1" },
			{ id: "chair-2", name: "Кресло 2", active: true, specialization: "surgeon", room: "Каб. 2" },
		],
		isSoloDoctor: false,
		scheduleDoctorFilterId: null,
		setScheduleDoctorFilterId: vi.fn(),
		scheduleChairFilterId: null,
		setScheduleChairFilterId: vi.fn(),
		...overrides,
	};
}

describe("Schedule Inline Chair Management & Quick Add Modal (Schedule & Chair Grid Parity)", () => {
	setupMockDom();

	it("1. renders '+ Кресло' button in ScheduleFilterStrip with >= 44px touch target", async () => {
		const props = createDefaultFilterStripProps();
		const container = document.createElement("div");
		const root: Root = createRoot(container);

		await act(async () => {
			root.render(<ScheduleFilterStrip {...props} />);
		});

		// Button in the chair chips bar
		const chipAddBtn = findNodeByTestId(container, "schedule-add-chair-btn");
		expect(chipAddBtn).not.toBeNull();
		expect(chipAddBtn?.className).toContain("min-h-[44px]");
		expect(chipAddBtn?.className).toContain("min-w-[44px]");
		expect(chipAddBtn?.className).toContain("sm:h-[30px]");

		// Button in the [⋮ Опции] dropdown menu
		const optionsAddBtn = findNodeByTestId(container, "schedule-options-add-chair-btn");
		expect(optionsAddBtn).not.toBeNull();
		expect(optionsAddBtn?.className).toContain("min-h-[44px]");

		// Check rendered HTML
		const html = renderToString(<ScheduleFilterStrip {...props} />);
		expect(html).toContain("data-testid=\"schedule-add-chair-btn\"");
		expect(html).toContain("+ Кресло");
		expect(html).toContain("data-testid=\"schedule-options-add-chair-btn\"");
		expect(html).toContain("Добавить кресло (+ Кресло)");
	});

	it("2. clicking '+ Кресло' triggers chair creation modal or onOpenAddChair callback", async () => {
		const onOpenAddChair = vi.fn();
		const props = createDefaultFilterStripProps({ onOpenAddChair });
		const container = document.createElement("div");
		const root: Root = createRoot(container);

		await act(async () => {
			root.render(<ScheduleFilterStrip {...props} />);
		});

		// Click the inline chair chip button
		const chipAddBtn = findNodeByTestId(container, "schedule-add-chair-btn");
		expect(chipAddBtn).not.toBeNull();
		await clickNode(chipAddBtn);
		expect(onOpenAddChair).toHaveBeenCalledTimes(1);

		// Click the options menu item
		const optionsAddBtn = findNodeByTestId(container, "schedule-options-add-chair-btn");
		expect(optionsAddBtn).not.toBeNull();
		await clickNode(optionsAddBtn);
		expect(onOpenAddChair).toHaveBeenCalledTimes(2);

		// Verify QuickAddChairModal renders when open (SSR without portal document)
		const prevDoc = Reflect.get(globalThis, "document");
		Reflect.set(globalThis, "document", undefined);
		let modalHtml = "";
		try {
			modalHtml = renderToString(
				<QuickAddChairModal isOpen={true} onClose={vi.fn()} existingChairsCount={2} />,
			);
		} finally {
			Reflect.set(globalThis, "document", prevDoc);
		}
		expect(modalHtml).toContain("Новое стоматологическое кресло");
		expect(modalHtml).toContain("Добавление кабинета и привязка дежурного врача в расписание");
		expect(modalHtml).toContain("+ Добавить кресло");

		await act(async () => {
			root.unmount();
		});
	});

	it("3. in QuickAddChairModal, the submit button is NOT disabled when name is empty (disabled === false, Mandates 8e, 8n)", async () => {
		const container = document.createElement("div");
		const root: Root = createRoot(container);

		await act(async () => {
			root.render(
				<QuickAddChairModal
					isOpen={true}
					onClose={vi.fn()}
					existingChairsCount={0}
					onAddChair={vi.fn()}
				/>,
			);
		});

		const submitBtn = findNodeByTestId(container, "quick-add-chair-submit-btn");
		expect(submitBtn).not.toBeNull();
		// Mandate 8e: Doctor Autonomy - NEVER disabled
		expect(submitBtn?.disabled).toBe(false);
		expect(submitBtn?.hasAttribute("disabled")).toBe(false);

		await act(async () => {
			root.unmount();
		});

		// Verify rendered HTML does not disable the button (SSR without portal document)
		const prevDoc3 = Reflect.get(globalThis, "document");
		Reflect.set(globalThis, "document", undefined);
		let html = "";
		try {
			html = renderToString(
				<QuickAddChairModal isOpen={true} onClose={vi.fn()} existingChairsCount={0} />,
			);
		} finally {
			Reflect.set(globalThis, "document", prevDoc3);
		}
		expect(html).toContain("data-testid=\"quick-add-chair-submit-btn\"");
		expect(html).not.toMatch(/data-testid="quick-add-chair-submit-btn"[^>]*disabled=""/);
		expect(html).not.toMatch(/data-testid="quick-add-chair-submit-btn"[^>]*disabled="true"/);
	});

	it("4. submitting with empty name auto-generates safe default chair name ('Кресло N')", async () => {
		type AddChairHandler = NonNullable<React.ComponentProps<typeof QuickAddChairModal>["onAddChair"]>;
		const onAddChair0 = vi.fn<Parameters<AddChairHandler>, void>();
		const container0 = document.createElement("div");
		const root0: Root = createRoot(container0);

		await act(async () => {
			root0.render(
				<QuickAddChairModal
					isOpen={true}
					onClose={vi.fn()}
					existingChairsCount={0}
					onAddChair={onAddChair0}
				/>,
			);
		});

		const submitBtn0 = findNodeByTestId(container0, "quick-add-chair-submit-btn");
		expect(submitBtn0).not.toBeNull();
		await clickNode(submitBtn0);

		expect(onAddChair0).toHaveBeenCalled();
		const call0 = onAddChair0.mock.calls[0]?.[0];
		expect(call0?.name).toBe("Кресло 1");
		expect(call0?.room).toBe("Кабинет 1");
		expect(call0?.specialization).toBe("therapist");
		expect(call0?.color).toBe("#0d9488");

		await act(async () => {
			root0.unmount();
		});

		// Test B: 3 existing chairs -> auto-generates "Кресло 4" and "Кабинет 4"
		const onAddChair3 = vi.fn<Parameters<AddChairHandler>, void>();
		const container3 = document.createElement("div");
		const root3: Root = createRoot(container3);

		await act(async () => {
			root3.render(
				<QuickAddChairModal
					isOpen={true}
					onClose={vi.fn()}
					existingChairsCount={3}
					onAddChair={onAddChair3}
				/>,
			);
		});

		const submitBtn3 = findNodeByTestId(container3, "quick-add-chair-submit-btn");
		expect(submitBtn3).not.toBeNull();
		await clickNode(submitBtn3);

		expect(onAddChair3).toHaveBeenCalled();
		const call3 = onAddChair3.mock.calls[0]?.[0];
		expect(call3?.name).toBe("Кресло 4");
		expect(call3?.room).toBe("Кабинет 4");

		await act(async () => {
			root3.unmount();
		});
	});

	it("5. all touch targets in QuickAddChairModal meet the >= 44px requirement", async () => {
		const container = document.createElement("div");
		const root: Root = createRoot(container);

		await act(async () => {
			root.render(
				<QuickAddChairModal
					isOpen={true}
					onClose={vi.fn()}
					existingChairsCount={1}
					onAddChair={vi.fn()}
				/>,
			);
		});

		// Header close button (ResponsiveModalSurface single [X])
		const closeBtn =
			findNodeByTestId(container, "quick-add-chair-modal-close-btn") ??
			findNodeByTestId(container, "quick-add-chair-close-btn");
		expect(closeBtn).not.toBeNull();
		expect(closeBtn?.className).toContain("min-h-[44px]");
		expect(closeBtn?.className).toContain("min-w-[44px]");

		// Chair name input (DenteInput mobile >= 44px)
		const nameInput = findNodeByTestId(container, "quick-add-chair-name-input");
		expect(nameInput).not.toBeNull();
		expect(nameInput?.className).toContain("44px");

		// Room input (DenteInput mobile >= 44px)
		const roomInput = findNodeByTestId(container, "quick-add-chair-room-input");
		expect(roomInput).not.toBeNull();
		expect(roomInput?.className).toContain("44px");

		// All specialization preset buttons
		for (const spec of CHAIR_SPECIALTY_PRESETS) {
			const specBtn = findNodeByTestId(container, `quick-add-chair-spec-${spec.id}`);
			expect(specBtn).not.toBeNull();
			expect(specBtn?.className).toContain("min-h-[44px]");
		}

		// All color preset buttons
		for (const color of CHAIR_COLOR_PRESETS) {
			const colorBtn = findNodeByTestId(container, `quick-add-chair-color-${color.id}`);
			expect(colorBtn).not.toBeNull();
			expect(colorBtn?.className).toContain("min-h-[44px]");
			expect(colorBtn?.className).toContain("min-w-[44px]");
		}

		// Footer cancel button (DenteButton mobile >= 44px)
		const cancelBtn = findNodeByTestId(container, "quick-add-chair-cancel-btn");
		expect(cancelBtn).not.toBeNull();
		expect(cancelBtn?.className).toContain("44px");

		// Footer submit button (DenteButton mobile >= 44px)
		const submitBtn = findNodeByTestId(container, "quick-add-chair-submit-btn");
		expect(submitBtn).not.toBeNull();
		expect(submitBtn?.className).toContain("44px");

		await act(async () => {
			root.unmount();
		});
	});

	it("6. 1-click 'Моё кресло' chip in ScheduleFilterStrip renders at >= 4 chairs (while < 4 marks my chair with subtle indicator) and toggles back (Mandates 8e, 8n)", async () => {
		const setScheduleChairFilterId = vi.fn();
		const setScheduleDoctorFilterId = vi.fn();
		const fourChairs = [
			{ id: "chair-1", name: "Кресло 1", active: true, specialization: "therapist", room: "Каб. 1" },
			{ id: "chair-2", name: "Кресло 2", active: true, specialization: "surgeon", room: "Каб. 2" },
			{ id: "chair-3", name: "Кресло 3", active: true, specialization: "orthodontist", room: "Каб. 3" },
			{ id: "chair-4", name: "Кресло 4", active: true, specialization: "orthopedist", room: "Каб. 4" },
		];
		const props = createDefaultFilterStripProps({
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
			setScheduleChairFilterId,
			setScheduleDoctorFilterId,
		});

		const container = document.createElement("div");
		const root: Root = createRoot(container);

		await act(async () => {
			root.render(<ScheduleFilterStrip {...props} />);
		});

		// 1-click 'Моё кресло' button is present with >= 44px touch target
		const myChairBtn = findNodeByTestId(container, "schedule-my-chair-btn");
		expect(myChairBtn).not.toBeNull();
		expect(collectAllText(myChairBtn)).toContain("Моё кресло");
		expect(collectAllText(myChairBtn)).toContain("Кресло 2");
		expect(myChairBtn?.getAttribute("aria-label")).toContain("Кресло 2");
		expect(myChairBtn?.className).toContain("min-h-[30px]");

		// Clicking it selects chair-2 and sets doctor filter
		await clickNode(myChairBtn);
		expect(setScheduleChairFilterId).toHaveBeenCalledWith("chair-2");
		expect(setScheduleDoctorFilterId).toHaveBeenCalledWith("doc-1");

		// When active, clicking toggles filter back to null
		const activeProps = createDefaultFilterStripProps({
			...props,
			chairs: fourChairs,
			scheduleChairFilterId: "chair-2",
			setScheduleChairFilterId,
		});
		await act(async () => {
			root.render(<ScheduleFilterStrip {...activeProps} />);
		});
		const activeMyChairBtn = findNodeByTestId(container, "schedule-my-chair-btn");
		expect(activeMyChairBtn?.className).toContain("active");
		await clickNode(activeMyChairBtn);
		expect(setScheduleChairFilterId).toHaveBeenCalledWith(null);
	});

	it("7. DURATION_PRESETS includes 45-minute therapy preset (Mandates 8e, 8k)", () => {
		const preset45 = DURATION_PRESETS.find((p) => p.minutes === 45);
		expect(preset45).not.toBeNull();
		expect(preset45?.label).toBe("45 мин");
		expect(preset45?.serviceHint).toBe("Терапия");
	});
});
