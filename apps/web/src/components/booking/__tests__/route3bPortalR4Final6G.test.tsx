import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PublicBookingPage } from "../../../pages/PublicBookingPage";
import { BookingFloatingBottomBar } from "../publicWidget/BookingFloatingBottomBar";
import { BookingConfirmationView } from "../BookingConfirmationView";
import { DenteSwitch } from "../../ui/DenteSwitch";
import { shouldHydrateDashboardOnBoot } from "../../../hooks/domains/useDashboardLoaderLogic";
import { QuickNotesAndConflictSection } from "../../schedule/quickBookingService/QuickNotesAndConflictSection";
import { SlotConflictModal } from "../../schedule/SlotConflictModal";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { setRuntimeDemoMode } from "../../../utils/demoModeEngine";
import { mockConfirmationData } from "./bookingConfirmation/mockConfirmationData";

const noop = () => {};

const SAMPLE_CATEGORY = {
	id: "therapy",
	title: "Консультация",
	subtitle: "Первичный осмотр врача",
	durationMinutes: 30,
	priceLabel: "Бесплатно",
	iconName: "Stethoscope" as const,
};

const SAMPLE_SLOT = {
	time: "10:30",
	startsAt: "2026-12-27T07:30:00.000Z",
	endsAt: "2026-12-27T08:00:00.000Z",
	period: "morning" as const,
};

function findReactElementByType(
	node: React.ReactNode,
	targetType: unknown,
): React.ReactElement<Record<string, unknown>> | null {
	if (!node || typeof node !== "object") return null;
	if (Array.isArray(node)) {
		for (const item of node) {
			const found = findReactElementByType(item, targetType);
			if (found) return found;
		}
		return null;
	}
	if (React.isValidElement(node)) {
		if (node.type === targetType) {
			return node as React.ReactElement<Record<string, unknown>>;
		}
		const props = node.props as { children?: React.ReactNode };
		return findReactElementByType(props.children, targetType);
	}
	return null;
}

describe("Route 3B + Portal R4 Final Fixes (6G)", () => {
	it("1. PublicBookingPage cabinet mode renders concise 'Демо-кабинет пациента' without '(Тест-драйв)' or ellipses", () => {
		setRuntimeDemoMode(true);
		try {
			const html = renderToStaticMarkup(
				React.createElement(PublicBookingPage, {
					organizationId: "org-r4-test",
					defaultMode: "cabinet",
				}),
			);
			assert.ok(html.includes('data-testid="open-demo-cabinet-btn"'));
			assert.ok(html.includes("Демо-кабинет пациента"));
			assert.equal(html.includes("Тест-драйв"), false);
			assert.equal(html.includes("Отправка кода..."), false);
			assert.equal(html.includes("Проверка..."), false);
		} finally {
			setRuntimeDemoMode(null);
		}
	});

	it("2. BookingFloatingBottomBar uses contextual step verbs and eliminates 'Оформление...' / bare 'Далее'", () => {
		const needSlotHtml = renderToStaticMarkup(
			React.createElement(BookingFloatingBottomBar, {
				selectedCategory: SAMPLE_CATEGORY,
				selectedDate: "2026-12-27",
				selectedSlot: null,
				patientName: "",
				patientPhone: "",
				isSubmitting: false,
				onSubmit: noop,
			}),
		);
		assert.ok(needSlotHtml.includes("Выбрать время"));
		assert.ok(needSlotHtml.includes('aria-label="Выбрать время приёма"'));
		assert.equal(needSlotHtml.includes(">Далее<"), false);

		const unconfirmedSlotHtml = renderToStaticMarkup(
			React.createElement(BookingFloatingBottomBar, {
				selectedCategory: SAMPLE_CATEGORY,
				selectedDate: "2026-12-27",
				selectedSlot: SAMPLE_SLOT,
				patientName: "",
				patientPhone: "",
				isSubmitting: false,
				onSubmit: noop,
				slotConfirmed: false,
			}),
		);
		assert.ok(unconfirmedSlotHtml.includes("К дате и времени"));
		assert.ok(unconfirmedSlotHtml.includes(">Далее</span>"));
		assert.ok(unconfirmedSlotHtml.includes('aria-label="Перейти к выбору даты и времени"'));
		assert.equal(unconfirmedSlotHtml.includes("К контактам"), false);
		assert.equal(unconfirmedSlotHtml.includes(">·<"), false);
		assert.equal(unconfirmedSlotHtml.includes("27 дек"), false);
		assert.equal(unconfirmedSlotHtml.includes("27 декабря"), false);
		assert.ok(unconfirmedSlotHtml.includes("30 мин"));

		const needContactsHtml = renderToStaticMarkup(
			React.createElement(BookingFloatingBottomBar, {
				selectedCategory: SAMPLE_CATEGORY,
				selectedDate: "2026-12-27",
				selectedSlot: SAMPLE_SLOT,
				patientName: "",
				patientPhone: "",
				isSubmitting: false,
				onSubmit: noop,
			}),
		);
		assert.ok(needContactsHtml.includes("К контактам"));
		assert.ok(needContactsHtml.includes('aria-label="Перейти к контактным данным"'));
		assert.equal(needContactsHtml.includes(">Далее<"), false);

		const readyHtml = renderToStaticMarkup(
			React.createElement(BookingFloatingBottomBar, {
				selectedCategory: SAMPLE_CATEGORY,
				selectedDate: "2026-12-27",
				selectedSlot: SAMPLE_SLOT,
				patientName: "Анна",
				patientPhone: "+7 999 123-45-67",
				isSubmitting: false,
				onSubmit: noop,
			}),
		);
		assert.ok(readyHtml.includes("Записаться"));
		assert.ok(readyHtml.includes('aria-label="Записаться на приём"'));

		const submittingHtml = renderToStaticMarkup(
			React.createElement(BookingFloatingBottomBar, {
				selectedCategory: SAMPLE_CATEGORY,
				selectedDate: "2026-12-27",
				selectedSlot: SAMPLE_SLOT,
				patientName: "Анна",
				patientPhone: "+7 999 123-45-67",
				isSubmitting: true,
				onSubmit: noop,
			}),
		);
		assert.ok(submittingHtml.includes("Записываем"));
		assert.ok(submittingHtml.includes('aria-busy="true"'));
		assert.equal(submittingHtml.includes("Оформление..."), false);
	});

	it("3. DenteSwitch disabled state removes double-opacity multiplication (0.60x0.45) and keeps crisp Light/Dark contrast and geometry", () => {
		const disabledOffHtml = renderToStaticMarkup(
			React.createElement(DenteSwitch, {
				checked: false,
				disabled: true,
				onCheckedChange: noop,
				label: "Автозапись",
				testId: "sw-disabled-off",
			}),
		);
		assert.equal(disabledOffHtml.includes("opacity-60"), false, "Wrapper must not stack opacity-60 on disabled switch");
		assert.equal(disabledOffHtml.includes("disabled:opacity-45"), false, "Button must not stack disabled:opacity-45");
		assert.equal(disabledOffHtml.includes("opacity-70"), false, "Label must not apply opacity-70 (drops description contrast below 4.5:1)");
		assert.ok(disabledOffHtml.includes("disabled:opacity-100"), "Switch button must override global button:disabled opacity");
		assert.ok(disabledOffHtml.includes("bg-[var(--paper)] border-[var(--muted)]"), "Disabled unchecked track must keep >= 3:1 border");
		assert.ok(disabledOffHtml.includes("bg-[var(--muted)]"), "Disabled unchecked thumb must stay visible on both Light and Dark --paper track");
		assert.ok(disabledOffHtml.includes("text-[var(--ink-muted)]"), "Disabled label uses solid high-contrast --ink-muted token");
		assert.ok(disabledOffHtml.includes("min-h-[28px]"));
		assert.ok(disabledOffHtml.includes("max-md:min-h-[44px]"));
		assert.ok(disabledOffHtml.includes("max-md:min-w-[44px]"));

		const disabledOnHtml = renderToStaticMarkup(
			React.createElement(DenteSwitch, {
				checked: true,
				disabled: true,
				onCheckedChange: noop,
				label: "Запись звонков",
				testId: "sw-disabled-on",
			}),
		);
		assert.equal(disabledOnHtml.includes("opacity-60"), false);
		assert.equal(disabledOnHtml.includes("disabled:opacity-45"), false);
		assert.equal(disabledOnHtml.includes("opacity-70"), false);
		assert.ok(disabledOnHtml.includes("disabled:opacity-100"));
		assert.ok(disabledOnHtml.includes("bg-[var(--primary)] border-[var(--primary)]"));
		assert.ok(disabledOnHtml.includes("bg-[var(--switch-thumb)]"));

		const standaloneDisabledHtml = renderToStaticMarkup(
			React.createElement(DenteSwitch, {
				checked: false,
				disabled: true,
				onCheckedChange: noop,
				ariaLabel: "Выключено",
				testId: "sw-disabled-standalone",
			}),
		);
		assert.equal(standaloneDisabledHtml.includes("disabled:opacity-45"), false);
		assert.ok(standaloneDisabledHtml.includes("disabled:opacity-100"));
		assert.ok(standaloneDisabledHtml.includes("bg-[var(--paper)] border-[var(--muted)]"));
	});

	it("4. shouldHydrateDashboardOnBoot refreshes fallback/cached dashboard once when real auth tokens exist, without unauthed demo 401 or loops", () => {
		assert.equal(
			shouldHydrateDashboardOnBoot({
				clinicAuthed: false,
				staffAuthed: true,
				hasDashboard: false,
				hasAttempted: false,
				hasAuthToken: true,
			}),
			false,
		);
		assert.equal(
			shouldHydrateDashboardOnBoot({
				clinicAuthed: true,
				staffAuthed: false,
				hasDashboard: false,
				hasAttempted: false,
				hasAuthToken: true,
			}),
			false,
		);
		assert.equal(
			shouldHydrateDashboardOnBoot({
				clinicAuthed: true,
				staffAuthed: true,
				hasDashboard: true,
				hasAttempted: true,
				hasAuthToken: true,
			}),
			false,
		);
		assert.equal(
			shouldHydrateDashboardOnBoot({
				clinicAuthed: true,
				staffAuthed: true,
				hasDashboard: false,
				hasAttempted: false,
				hasAuthToken: false,
			}),
			true,
		);
		assert.equal(
			shouldHydrateDashboardOnBoot({
				clinicAuthed: true,
				staffAuthed: true,
				hasDashboard: true,
				hasAttempted: false,
				hasAuthToken: true,
			}),
			true,
		);
		assert.equal(
			shouldHydrateDashboardOnBoot({
				clinicAuthed: true,
				staffAuthed: true,
				hasDashboard: true,
				hasAttempted: false,
				hasAuthToken: false,
			}),
			false,
		);
	});

	it("5. QuickNotesAndConflictSection emits 'Записать на приём' with 'ё' across shift, chair, and slot selection toasts", () => {
		const emittedToasts: string[] = [];
		const unsub = onClinicEvent("toast:show", (detail) => {
			if (detail && typeof detail === "object" && "text" in detail && typeof detail.text === "string") {
				emittedToasts.push(detail.text);
			}
		});
		try {
			const tree = QuickNotesAndConflictSection({
				status: "planned",
				setStatus: noop,
				reason: "Консультация",
				setReason: noop,
				teethInput: "",
				setTeethInput: noop,
				comment: "",
				setComment: noop,
				submitError: null,
				slotConflict: { message: "Время занято", suggestedSlots: ["12:00"] },
				setSlotConflict: noop,
				handleSubmitBooking: async () => {},
				selectedPatientName: "Иванов И.",
				doctors: [{ id: "doc-1", fullName: "Соколов А.В." }],
				doctorUserId: "doc-1",
				chairs: [
					{ id: "chair-1", name: "Кресло 1" },
					{ id: "chair-2", name: "Кресло 2" },
				],
				chairId: "chair-1",
				setChairId: noop,
				startsAtLocal: "2026-12-27T10:00",
				setStartsAtLocal: noop,
			});

			const conflictModal = findReactElementByType(tree, SlotConflictModal);
			assert.ok(conflictModal, "SlotConflictModal must be rendered inside QuickNotesAndConflictSection");
			const onShiftMinutes = conflictModal.props.onShiftMinutes;
			const onMoveToChair = conflictModal.props.onMoveToChair;
			const onSelectSlot = conflictModal.props.onSelectSlot;
			assert.equal(typeof onShiftMinutes, "function");
			assert.equal(typeof onMoveToChair, "function");
			assert.equal(typeof onSelectSlot, "function");
			if (typeof onShiftMinutes === "function") onShiftMinutes(30);
			if (typeof onMoveToChair === "function") onMoveToChair("chair-2");
			if (typeof onSelectSlot === "function") onSelectSlot("12:00");

			assert.equal(emittedToasts.length, 3);
			for (const text of emittedToasts) {
				assert.ok(text.includes("«Записать на приём»"), `Expected 'ё' in toast: ${text}`);
				assert.equal(text.includes("на прием"), false, `Unexpected 'е' without 'ё' in toast: ${text}`);
			}
		} finally {
			unsub();
		}
	});

	it("6. BookingConfirmationView forwards confirmationData.branch.phone to WhatsApp link and hides broken link when absent", () => {
		const withPhoneHtml = renderToStaticMarkup(
			React.createElement(BookingConfirmationView, {
				confirmationData: mockConfirmationData,
			}),
		);
		assert.ok(withPhoneHtml.includes("Написать в WhatsApp клиники"));
		assert.ok(withPhoneHtml.includes("https://wa.me/74951002030"));

		const withoutPhoneHtml = renderToStaticMarkup(
			React.createElement(BookingConfirmationView, {
				confirmationData: {
					...mockConfirmationData,
					branch: {
						id: "b-empty",
						name: "DENTE Центр",
						address: "г. Москва, ул. Тверская, д. 12",
						phone: "",
						workHours: "09:00 - 21:00",
					},
				},
			}),
		);
		assert.equal(withoutPhoneHtml.includes("Написать в WhatsApp клиники"), false);
		assert.equal(withoutPhoneHtml.includes("wa.me"), false);
	});
});
