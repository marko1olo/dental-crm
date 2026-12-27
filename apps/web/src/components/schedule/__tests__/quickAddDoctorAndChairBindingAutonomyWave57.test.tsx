/**
 * quickAddDoctorAndChairBindingAutonomyWave57.test.tsx
 *
 * Targeted Unit & Integration Test Suite for Feature 246 (Wave 57).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard, Appointment } from "@dental/shared";

import QuickAddDoctorModal, {
	formatDoctorShortName,
	DOCTOR_COLOR_PRESETS,
} from "../QuickAddDoctorModal";
import { buildOrgScopedStorageKey } from "../../../lib/orgScope";
import { clearInMemoryStorageCache } from "../../../lib/safeLocalStorage";
import { executeQuickAddDoctorSubmit } from "../quickDoctor/useQuickAddDoctorSubmit";
import { ScheduleGrid } from "../ScheduleGrid";
import { DoctorPopoverActions } from "../grid/chairDoctorPopover/DoctorPopoverActions";
import { QuickBookingDrawer } from "../QuickBookingDrawer";
import { isPlainRecord } from "../../../utils/typeGuards";
import { createTestAppointment, createTestDashboard } from "./scheduleTestFixtures";

const CARTOON_EMOJI_REGEX = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

const mockDashboard: Dashboard = createTestDashboard({
	stats: {},
	todayAppointments: [],
	patients: [],
	clinicSettings: {
		profile: {
			organizationId: "clinic-test",
			clinicName: "Стоматология DENTE",
			timezone: "Europe/Moscow",
			mode: "small_clinic",
		},
		chairs: [{ id: "chair-1", name: "Кресло 1", active: true, color: "#0d9488" }],
		staff: [{ id: "doc-1", fullName: "Терапевт Тест", role: "doctor", active: true }],
	},
});

describe("Wave 57 (Feature 246) — Quick Add Doctor & Chair Binding Autonomy", () => {
	it("Short name auto-formatting produces standard Russian initials", () => {
		assert.equal(formatDoctorShortName("Иванов Иван Иванович"), "Иванов И.И.");
		assert.equal(formatDoctorShortName("Петрова Анна"), "Петрова А.");
		assert.equal(formatDoctorShortName("Сидоров"), "Сидоров");
		assert.equal(formatDoctorShortName(""), "");
	});

	it("QuickAddDoctorModal: renders core controls with 0 disabled buttons, 0 emojis, and omits markup when closed", () => {
		const closedHtml = renderToStaticMarkup(
			<QuickAddDoctorModal isOpen={false} onClose={() => {}} chairs={[]} onDoctorAdded={() => {}} />,
		);
		assert.equal(closedHtml, "");

		const chairs = [
			{ id: "chair-1", name: "Кресло 1 (Хирургия)", room: "Кабинет 101" },
			{ id: "chair-2", name: "Кресло 2 (Терапия)", room: "Кабинет 102" },
		];

		const html = renderToStaticMarkup(
			<QuickAddDoctorModal
				isOpen={true}
				onClose={() => {}}
				chairs={chairs}
				onDoctorAdded={() => {}}
			/>,
		);

		for (const testId of [
			"quick-doctor-modal",
			"quick-doctor-name",
			"quick-doctor-specialty",
			"quick-doctor-phone",
			"quick-doctor-preferred-chair",
			"quick-doctor-submit-btn",
			"quick-doctor-modal-close-btn",
			"quick-doctor-cancel-btn",
			"quick-doctor-color",
		]) {
			assert.ok(html.includes(`data-testid="${testId}"`), `${testId} must exist in rendered modal`);
		}

		for (const preset of DOCTOR_COLOR_PRESETS) {
			assert.ok(
				html.includes(`data-testid="quick-doctor-color-${preset.id}"`),
				`Color button for ${preset.id} (${preset.label}) must exist`,
			);
		}

		// Mandate 8e: 0 disabled buttons
		const buttonTags = html.match(/<button\b[^>]*>/g) ?? [];
		assert.ok(buttonTags.length > 0);
		for (const tag of buttonTags) {
			assert.equal(/\bdisabled(?:=|[\s>])/.test(tag), false, `Button must never be disabled: ${tag}`);
		}

		// Mandate 8d: 0 cartoon emojis
		assert.equal(CARTOON_EMOJI_REGEX.test(html.replace(/[✓✕]/g, "")), false);
	});

	it("executeQuickAddDoctorSubmit creates doctor with shortName, persists preferredChair, handles fallback & error safely", async () => {
		const storageMap = new Map<string, string>();
		const prevWin = Reflect.get(globalThis, "window");
		const prevStorage = Reflect.get(globalThis, "localStorage");
		const fakeStorage = {
			getItem: (k: string) => storageMap.get(k) ?? null,
			setItem: (k: string, v: string) => {
				storageMap.set(k, v);
			},
			removeItem: (k: string) => {
				storageMap.delete(k);
			},
			clear: () => storageMap.clear(),
			key: (i: number) => Array.from(storageMap.keys())[i] ?? null,
			get length() {
				return storageMap.size;
			},
		};
		Reflect.set(globalThis, "window", { localStorage: fakeStorage });
		Reflect.set(globalThis, "localStorage", fakeStorage);

		try {
			type AddedDoctor = Parameters<React.ComponentProps<typeof QuickAddDoctorModal>["onDoctorAdded"]>[0];
			let addedDoctor: AddedDoctor | null = null;
			let closeCount = 0;

			await executeQuickAddDoctorSubmit({
				fullName: "Смирнов Алексей Викторович",
				specialty: "therapist",
				phone: "",
				preferredChairId: "chair-1",
				selectedColor: "#0d9488",
				defaultDoctorName: "Врач 1",
				onDoctorAdded: (doc) => {
					addedDoctor = doc;
				},
				onClose: () => {
					closeCount++;
				},
			});

			assert.ok(addedDoctor, "Doctor must be created");
			assert.equal(addedDoctor.fullName, "Смирнов Алексей Викторович");
			assert.equal(addedDoctor.shortName, "Смирнов А.В.");
			assert.equal(addedDoctor.preferredChairId, "chair-1");
			assert.equal(closeCount, 1);

			clearInMemoryStorageCache();
			const storedRaw: unknown = JSON.parse(
				storageMap.get(buildOrgScopedStorageKey("dente_doctor_preferred_chairs")) ?? "{}",
			);
			assert.ok(isPlainRecord(storedRaw));
			assert.equal(storedRaw[addedDoctor.id], "chair-1");

			// Empty fullName automatically defaults to defaultDoctorName (Mandate 8e)
			const fallbackDoc = await executeQuickAddDoctorSubmit({
				fullName: "   ",
				specialty: "therapist",
				phone: "",
				preferredChairId: "",
				selectedColor: "#0d9488",
				defaultDoctorName: "Врач 2",
				onDoctorAdded: () => {},
				onClose: () => {
					closeCount++;
				},
			});
			assert.ok(fallbackDoc);
			assert.equal(fallbackDoc.fullName, "Врач 2");
			assert.equal(closeCount, 2);

			// Negative case: failing persistence keeps modal open
			const failedDoc = await executeQuickAddDoctorSubmit({
				fullName: "Иванов И.И.",
				specialty: "therapist",
				phone: "",
				preferredChairId: "",
				selectedColor: "#0d9488",
				defaultDoctorName: "Врач 3",
				onDoctorAdded: async () => {
					throw new Error("API unavailable");
				},
				onClose: () => {
					closeCount++;
				},
			});
			assert.equal(failedDoc, null);
			assert.equal(closeCount, 2);
		} finally {
			Reflect.set(globalThis, "window", prevWin);
			Reflect.set(globalThis, "localStorage", prevStorage);
		}
	});

	it("ScheduleGrid renders btn-grid-quick-add-doctor, chair popover trigger, and DoctorPopoverActions bind button", () => {
		const gridHtml = renderToStaticMarkup(
			<ScheduleGrid
				dashboard={mockDashboard}
				dateKey="2026-09-08"
				appointments={[]}
				onSlotClick={() => {}}
				onAppointmentClick={() => {}}
				patientName={(_, id) => id || "Пациент"}
				formatTime={(iso) => iso.slice(11, 16)}
				toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
				appointmentLabels={{
					planned: "Запланирован",
					confirmed: "Подтвержден",
					arrived: "Прибыл",
					in_treatment: "В кресле",
					completed: "Завершен",
					cancelled: "Отменен",
					no_show: "Не явился",
				}}
			/>,
		);

		const quickAddMatch = gridHtml.match(/<button[^>]*data-testid="btn-grid-quick-add-doctor"[^>]*>/);
		assert.ok(quickAddMatch, "btn-grid-quick-add-doctor must exist in ScheduleGrid toolbar");
		assert.equal(/\bdisabled(?:=|[\s>])/.test(quickAddMatch[0]), false);
		assert.ok(gridHtml.includes('data-testid="btn-chair-doctor-popover-chair-1"'));

		const actionsHtml = renderToStaticMarkup(
			<DoctorPopoverActions
				chair={{ id: "chair-1", name: "Кресло 1" }}
				targetDocId="doc-1"
				hasDoctor={true}
				handleBindDoctorToChair={() => {}}
				handleUnassignDoctor={() => {}}
				openAssignModal={() => {}}
				onClose={() => {}}
			/>,
		);
		assert.ok(actionsHtml.includes('data-testid="chair-popover-bind-doctor-chair-1"'));
		assert.ok(actionsHtml.includes('data-testid="chair-popover-unassign-chair-1"'));
	});

	it("QuickBookingDrawer renders safely with 0 chairs under solo doctor fallback (Mandate 8n)", () => {
		const mockAppointment: Appointment = createTestAppointment({
			id: "new-solo-1",
			patientId: "pat-1",
			doctorUserId: "solo-doc-1",
			chairId: "",
			startsAt: "2026-09-08T10:00:00.000Z",
			endsAt: "2026-09-08T10:30:00.000Z",
			status: "planned",
			type: "consultation",
		});

		const soloHtml = renderToStaticMarkup(
			<QuickBookingDrawer
				isOpen={true}
				onClose={() => {}}
				dashboard={createTestDashboard({
					appointments: [mockAppointment],
					clinicSettings: {
						staff: [{ id: "solo-doc-1", fullName: "Доктор Соло", role: "doctor", active: true }],
						chairs: [],
					},
					patients: [{ id: "pat-1", fullName: "Тестовый Пациент" }],
				})}
				editingAppointment={mockAppointment}
				toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
				fromDateTimeLocalValue={(val) => new Date(val).toISOString()}
			/>,
		);

		assert.ok(soloHtml.includes('data-testid="quick-booking-drawer"'));
		assert.ok(soloHtml.includes('role="dialog"'));
		assert.ok(soloHtml.includes('aria-modal="true"'));
	});
});
