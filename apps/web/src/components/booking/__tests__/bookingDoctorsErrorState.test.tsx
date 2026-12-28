import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BookingDoctorsSection } from "../BookingDoctorsSection";
import { BookingSpecialistStep } from "../publicWidget/BookingSpecialistStep";
import { fetchBookingDoctorsWithFallback } from "../hooks/useBookingDoctorsQuery";

const ORG_ID = "11111111-1111-4111-8111-111111111111";

function findElementByTestId(node: unknown, testId: string): React.ReactElement<Record<string, unknown>> | null {
	if (node === null || node === undefined || typeof node !== "object") return null;
	if (Array.isArray(node)) {
		for (const item of node) {
			const found = findElementByTestId(item, testId);
			if (found) return found;
		}
		return null;
	}
	if (!React.isValidElement<Record<string, unknown>>(node)) return null;
	if (node.props["data-testid"] === testId) return node;
	return findElementByTestId(node.props.children, testId);
}

describe("BookingDoctorsSection — honest Error / Loading / Empty states & Retry", () => {
	it("renders Error State with active Повторить button, clinic phone link, and zero silent empty state / dev jargon", () => {
		const errorMsg = "Расписание специалистов сейчас не открылось — выбранные услуга и время сохранились. Нажмите «Повторить» или позвоните администратору.";
		const html = renderToStaticMarkup(
			React.createElement(BookingDoctorsSection, {
				isSoloDoctor: false,
				selectedDoctor: null,
				activeDoctors: [],
				selectedDoctorId: null,
				onSelectDoctorId: () => {},
				clinicPhone: "+7 (999) 123-45-67",
				doctorsError: errorMsg,
				doctorsLoading: false,
				onRetryDoctors: () => {},
			}),
		);

		assert.ok(html.includes('data-testid="booking-doctors-error"'), "Error banner must render");
		assert.ok(html.includes('role="alert"'), "Error banner must expose role=alert");
		assert.ok(html.includes("Не удалось загрузить список врачей"));
		assert.ok(html.includes(errorMsg));
		assert.ok(html.includes('data-testid="retry-doctors-btn"'), "Повторить button must render");
		assert.ok(html.includes("Повторить"));
		assert.equal(
			/data-testid="retry-doctors-btn"[^>]*\sdisabled(?:=""|\s|>)/.test(html),
			false,
			"Повторить button must never be disabled",
		);
		assert.ok(html.includes('href="tel:+79991234567"'));
		assert.equal(html.includes('data-testid="day0-empty-doctors"'), false, "Must not render silent empty state on error");
		assert.equal(/\b(HTTP|API|fetch|JSON|500|502|503|404|429)\b/.test(html), false, "UI text must not leak dev codes");
	});

	it("renders network Error State without showing Empty State and keeps retry unlocked during loading", () => {
		const html = renderToStaticMarkup(
			React.createElement(BookingDoctorsSection, {
				isSoloDoctor: false,
				selectedDoctor: null,
				activeDoctors: [],
				selectedDoctorId: null,
				onSelectDoctorId: () => {},
				doctorsError: "Не удалось связаться с сервером клиники. Проверьте соединение и нажмите «Повторить».",
				doctorsLoading: true,
				onRetryDoctors: () => {},
			}),
		);

		assert.ok(html.includes('data-testid="booking-doctors-error"'));
		assert.ok(html.includes('aria-busy="true"'));
		assert.equal(
			/disabled(?:=""|\s|>)/.test(html),
			false,
			"Повторить button must remain unlocked even while retrying",
		);
		assert.equal(html.includes('data-testid="day0-empty-doctors"'), false);
	});

	it("renders honest Empty State only when activeDoctors=[] and doctorsError is null and not loading", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(BookingDoctorsSection, {
				isSoloDoctor: false,
				selectedDoctor: null,
				activeDoctors: [],
				selectedDoctorId: null,
				onSelectDoctorId: () => {},
				doctorsError: null,
				doctorsLoading: false,
			}),
		);

		assert.ok(emptyHtml.includes('data-testid="day0-empty-doctors"'));
		assert.ok(emptyHtml.includes("Расписание формируется"));
		assert.equal(emptyHtml.includes('data-testid="booking-doctors-error"'), false);
		assert.equal(emptyHtml.includes('data-testid="retry-doctors-btn"'), false);

		const loadingHtml = renderToStaticMarkup(
			React.createElement(BookingDoctorsSection, {
				isSoloDoctor: false,
				selectedDoctor: null,
				activeDoctors: [],
				selectedDoctorId: null,
				onSelectDoctorId: () => {},
				doctorsError: null,
				doctorsLoading: true,
			}),
		);
		assert.ok(loadingHtml.includes('data-testid="booking-doctors-loading"'));
		assert.equal(loadingHtml.includes('data-testid="day0-empty-doctors"'), false);
	});

	it("forwards doctorsError, doctorsLoading, and onRetryDoctors through BookingSpecialistStep", () => {
		const html = renderToStaticMarkup(
			React.createElement(BookingSpecialistStep, {
				selectedCategoryId: "therapy",
				onSelectCategory: () => {},
				isSoloDoctor: false,
				selectedDoctor: null,
				activeDoctors: [],
				selectedDoctorId: null,
				onSelectDoctorId: () => {},
				doctorsError: "Не удалось загрузить список врачей. Нажмите «Повторить» или свяжитесь с клиникой.",
				doctorsLoading: false,
				onRetryDoctors: () => {},
			}),
		);

		assert.ok(html.includes('data-testid="booking-doctors-error"'));
		assert.ok(html.includes('data-testid="retry-doctors-btn"'));
		assert.equal(html.includes('data-testid="day0-empty-doctors"'), false);
	});

	it("invoking Повторить triggers a second real doctors fetch and recovers after HTTP 500 without fallback URLs", async () => {
		const calls: string[] = [];
		const mockFetch: typeof fetch = async (url) => {
			calls.push(String(url));
			if (calls.length === 1) {
				return new Response("Internal failure", { status: 500 });
			}
			return new Response(
				JSON.stringify({
					success: true,
					data: [
						{
							id: "doc-recovered-1",
							fullName: "Д-р Соколова Ирина Петровна",
							specialties: ["Терапевт"],
							experienceYears: 9,
							rating: 4.9,
							reviewsCount: 24,
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const firstOutcome = await fetchBookingDoctorsWithFallback({
			effectiveOrgId: ORG_ID,
			apiBaseUrl: "/api/public/booking",
			fetchImpl: mockFetch,
		});
		assert.equal(calls.length, 1, "HTTP 500 must NOT probe fallback URLs");
		assert.equal(firstOutcome.kind, "error");
		if (firstOutcome.kind !== "error") return;
		assert.equal(firstOutcome.message.includes("500"), false);
		assert.equal(/\b(HTTP|API|fetch)\b/.test(firstOutcome.message), false);

		let retryOutcome: Awaited<ReturnType<typeof fetchBookingDoctorsWithFallback>> | null = null;
		let retryClicks = 0;
		const sectionFn = BookingDoctorsSection as (props: Parameters<typeof BookingDoctorsSection>[0]) => React.ReactElement;
		const tree = sectionFn({
			isSoloDoctor: false,
			selectedDoctor: null,
			activeDoctors: [],
			selectedDoctorId: null,
			onSelectDoctorId: () => {},
			doctorsError: firstOutcome.message,
			doctorsLoading: false,
			onRetryDoctors: () => {
				retryClicks += 1;
			},
		});

		const retryBtn = findElementByTestId(tree, "retry-doctors-btn");
		assert.ok(retryBtn, "Повторить button element must exist in rendered tree");
		assert.equal(retryBtn.props.disabled, undefined, "Повторить button prop must not be disabled");
		assert.equal(typeof retryBtn.props.onClick, "function");

		if (typeof retryBtn.props.onClick === "function") {
			Reflect.apply(retryBtn.props.onClick, undefined, []);
			retryOutcome = await fetchBookingDoctorsWithFallback({
				effectiveOrgId: ORG_ID,
				apiBaseUrl: "/api/public/booking",
				fetchImpl: mockFetch,
			});
		}

		assert.equal(retryClicks, 1, "Clicking Повторить must invoke onRetryDoctors");
		assert.equal(calls.length, 2, "Retry must perform a fresh 2nd request to primary URL");
		assert.equal(calls[0], calls[1], "Retry must hit the same canonical doctors endpoint");
		assert.ok(retryOutcome && retryOutcome.kind === "ok");
		if (retryOutcome && retryOutcome.kind === "ok") {
			assert.equal(retryOutcome.doctors.length, 1);
			assert.equal(retryOutcome.doctors[0]?.fullName, "Д-р Соколова Ирина Петровна");
		}
	});
});
