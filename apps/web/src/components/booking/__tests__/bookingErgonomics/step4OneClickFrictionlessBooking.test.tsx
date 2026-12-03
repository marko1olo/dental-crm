import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, it } from "node:test";
import type { BookingDoctorData, ClinicBranch } from "../../contracts/bookingContracts.js";
import { PublicOnlineBookingWidget } from "../../PublicBookingWidget.js";
import { submitBookingRequest } from "../../engine/bookingSubmissionEngine.js";
import { validatePublicBookingForm } from "../../engine/bookingWorkflowHelpers.js";

describe("Booking Ergonomics: Step 4 Frictionless Booking & Callback Notice (Mandate 8k)", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it("Step 4 displays clean callback notice in SSR and submits frictionless booking without SMS barriers", async () => {
		const html = renderToString(
			<PublicOnlineBookingWidget organizationId="org-test-123" initialStep={4} />,
		);

		assert.ok(html.includes('data-testid="patient-callback-notice"'));
		assert.ok(html.includes("Администратор клиники перезвонит вам по номеру"));
		assert.equal(html.includes("[DEV / Отладка"), false);

		const validation = validatePublicBookingForm({
			patientName: "Смирнова Анна Сергеевна",
			patientPhone: "+7 (999) 123-45-67",
			hasAgreedToPrivacy: true,
		});
		assert.equal(validation.ok, true);

		let postedBody: Record<string, unknown> | null = null;
		globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
			postedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
			return new Response(
				JSON.stringify({ organizationId: "org-test-123", bookingId: "book-test-123" }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const doctor: BookingDoctorData = {
			id: "doc-1",
			fullName: "Д-р Смирнов Алексей Васильевич",
			specialties: ["Терапевт-эндодонтист"],
			experienceYears: 12,
			rating: 4.9,
			reviewsCount: 38,
			categoryIds: ["all"],
		};
		const branch: ClinicBranch = {
			id: "main-branch",
			name: "Стоматологический центр DENTE",
			address: "Москва",
			phone: "+7 (800) 000-00-00",
			workHours: "09:00-20:00",
			isMain: true,
		};

		const confirmation = await submitBookingRequest({
			organizationId: "org-test-123",
			apiBaseUrl: "/api/public/booking",
			patientName: "Смирнова Анна Сергеевна",
			patientPhone: "+7 (999) 123-45-67",
			selectedDate: "2026-10-15",
			selectedSlot: {
				time: "10:00",
				startsAt: "2026-10-15T10:00:00.000Z",
				endsAt: "2026-10-15T10:30:00.000Z",
				period: "morning",
				availableDoctorIds: [doctor.id],
			},
			selectedDoctor: doctor,
			selectedBranch: branch,
			bookingStatus: "unconfirmed",
			isPreBookingMode: true,
			referenceNumber: "BK-INIT",
			hasAgreedToPrivacy: true,
		});

		assert.ok(postedBody);
		assert.equal((postedBody as Record<string, unknown>).patientName, "Смирнова Анна Сергеевна");
		assert.equal(confirmation.referenceNumber, "book-test-123");
		assert.equal(confirmation.isPreBooking, true);
	});
});
