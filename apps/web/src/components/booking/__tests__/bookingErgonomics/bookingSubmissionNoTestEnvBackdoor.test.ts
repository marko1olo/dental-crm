/**
 * bookingSubmissionNoTestEnvBackdoor.test.ts
 *
 * 6Г-сторож (R7 п.8): сабмит брони/waitlist при !organizationId уходит в сеть,
 * даже если NODE_ENV === "test". Демо-шорткат легален ТОЛЬКО по явному
 * флагу isDemoShowcaseMode() (setRuntimeDemoMode), не по окружению.
 * До фикса оба теста с сетью падали: движок молча возвращал сфабрикованное
 * подтверждение, увидев NODE_ENV === "test".
 */

import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { submitBookingRequest, submitWaitlistRequest } from "../../engine/bookingSubmissionEngine.js";
import { setRuntimeDemoMode } from "../../../../lib/demoMode.js";
import type { BookingDoctorData, BookingSlotItem, ClinicBranch } from "../../contracts/bookingContracts.js";

const doctor: BookingDoctorData = {
	id: "doc-1",
	fullName: "Д-р Смирнов А.В.",
	specialties: ["Терапевт"],
	experienceYears: 10,
	rating: 4.9,
	reviewsCount: 24,
	categoryIds: ["all"],
};

const slot: BookingSlotItem = {
	time: "10:00",
	startsAt: "2026-10-15T10:00:00.000Z",
	endsAt: "2026-10-15T10:30:00.000Z",
	period: "morning",
	availableDoctorIds: [doctor.id],
};

const branch: ClinicBranch = {
	id: "main-branch",
	name: "Стоматологический центр DENTE",
	address: "Москва",
	phone: "+7 (800) 000-00-00",
	workHours: "09:00-20:00",
	isMain: true,
};

describe("bookingSubmissionEngine: no NODE_ENV backdoor (6Г)", () => {
	const originalFetch = globalThis.fetch;
	const originalNodeEnv = process.env.NODE_ENV;

	afterEach(() => {
		globalThis.fetch = originalFetch;
		if (originalNodeEnv === undefined) {
			delete process.env.NODE_ENV;
		} else {
			process.env.NODE_ENV = originalNodeEnv;
		}
		setRuntimeDemoMode(null);
	});

	it("NODE_ENV=test и organizationId=null: бронь всё равно уходит в сеть (без тихой фабрикации)", async () => {
		process.env.NODE_ENV = "test";
		let fetchCalled = 0;
		globalThis.fetch = (async () => {
			fetchCalled++;
			return new Response(
				JSON.stringify({ data: { referenceNumber: "SRV-1" } }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const confirmation = await submitBookingRequest({
			organizationId: null,
			apiBaseUrl: "/api/public/booking",
			patientName: "Иванов И.И.",
			patientPhone: "+79990001122",
			selectedDate: "2026-10-15",
			selectedSlot: slot,
			selectedDoctor: doctor,
			selectedBranch: branch,
			bookingStatus: "confirmed",
			isPreBookingMode: false,
			referenceNumber: "LOCAL-REF",
			hasAgreedToPrivacy: true,
		});

		assert.equal(fetchCalled, 1, "демо-шорткат не должен срабатывать от NODE_ENV=test");
		assert.equal(confirmation.referenceNumber, "SRV-1", "номер приходит от сервера, не сфабрикован");
	});

	it("NODE_ENV=test и organizationId=null: waitlist-заявка тоже уходит в сеть", async () => {
		process.env.NODE_ENV = "test";
		let fetchCalled = 0;
		globalThis.fetch = (async () => {
			fetchCalled++;
			return new Response(
				JSON.stringify({ data: { waitlistId: "WL-1" } }),
				{ status: 201, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const result = await submitWaitlistRequest({
			organizationId: null,
			apiBaseUrl: "/api/public/booking",
			patientName: "Петров П.П.",
			patientPhone: "+79990001122",
			selectedDate: "2026-10-16",
			selectedDoctor: null,
			selectedBranch: branch,
			referenceNumber: "WL-LOCAL",
			hasAgreedToPrivacy: true,
		});

		assert.equal(fetchCalled, 1, "демо-шорткат не должен срабатывать от NODE_ENV=test");
		assert.equal(result.referenceNumber, "WL-1");
	});

	it("демо-стенд: явный флаг isDemoShowcaseMode по-прежнему возвращает подтверждение без сети", async () => {
		process.env.NODE_ENV = "test";
		setRuntimeDemoMode(true);
		let fetchCalled = 0;
		globalThis.fetch = (async () => {
			fetchCalled++;
			return new Response(JSON.stringify({ data: {} }), { status: 200 });
		}) as typeof fetch;

		const confirmation = await submitBookingRequest({
			organizationId: null,
			apiBaseUrl: "/api/public/booking",
			patientName: "Иванов И.И.",
			patientPhone: "+79990001122",
			selectedDate: "2026-10-15",
			selectedSlot: slot,
			selectedDoctor: doctor,
			selectedBranch: branch,
			bookingStatus: "confirmed",
			isPreBookingMode: false,
			referenceNumber: "LOCAL-REF",
			hasAgreedToPrivacy: true,
		});

		assert.equal(fetchCalled, 0, "поведение демо-стенда сохранено: сети нет");
		assert.equal(confirmation.referenceNumber, "LOCAL-REF");
	});
});
