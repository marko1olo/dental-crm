import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BookingCategoryCard } from "../components/booking/BookingCategoryCard";
import { CANONICAL_BOOKING_CATEGORIES } from "../components/booking/presets/bookingCategoryPresets";
import { BookingContactsSection } from "../components/booking/BookingContactsSection";
import {
	BookingSlotConflictError,
	submitBookingRequest,
} from "../components/booking/engine/bookingSubmissionEngine";
import { generatePatientTaxCertificate1151156 } from "../components/portal/patientCabinet/documents/documentsTaxCertificate";
import type { PatientPersonalCabinetData } from "../components/portal/patientCabinet/patientCabinetEngine";

const noop = () => {};

describe("Batch516 Web — Booking OTP Proof, Alternative Slots, Zero Fake Prices & Tax Cert TZ (6G)", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it("1. CANONICAL_BOOKING_CATEGORIES omits fabricated prices and BookingCategoryCard renders cleanly without empty separator", () => {
		for (const cat of CANONICAL_BOOKING_CATEGORIES) {
			assert.equal(cat.priceLabel, "", `Category ${cat.id} must not hardcode fake Day-1 price`);
			assert.equal(cat.priceLabel.includes("₽"), false);
		}
		const firstCategory = CANONICAL_BOOKING_CATEGORIES[0];
		assert.ok(firstCategory, "Expected at least one canonical booking category");
		const cardHtml = renderToStaticMarkup(
			React.createElement(BookingCategoryCard, {
				category: firstCategory,
				isSelected: false,
				onSelect: noop,
			}),
		);
		assert.equal(cardHtml.includes("₽"), false);
		assert.equal(cardHtml.includes("•"), false, "Must not render dangling separator bullet when priceLabel is empty");
		assert.ok(cardHtml.includes("45 мин"));
	});

	it("2. submitBookingRequest sends bookingOtpProofToken, surfaces nearestAlternativeSlots on 409, and avoids dangling 'Позвоните: ' when branch phone is empty", async () => {
		let sentBody: Record<string, unknown> | null = null;
		globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
			sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
			return new Response(
				JSON.stringify({ referenceNumber: "BK-516" }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const commonParams = {
			organizationId: "11111111-1111-4111-8111-111111111111",
			apiBaseUrl: "/api/public/booking",
			patientName: "Тест Пациент",
			patientPhone: "+7 (914) 555-66-77",
			selectedDate: "2029-09-12",
			selectedSlot: {
				time: "12:00",
				startsAt: "2029-09-12T02:00:00.000Z",
				endsAt: "2029-09-12T02:30:00.000Z",
				period: "afternoon" as const,
			},
			selectedDoctor: {
				id: "22222222-2222-4222-8222-222222222222",
				fullName: "Врач Тест",
				specialties: ["Терапевт"],
				experienceYears: 5,
				rating: 0,
				reviewsCount: 0,
				categoryIds: ["therapy"],
			},
			selectedBranch: {
				id: "b-1",
				name: "Клиника",
				address: "",
				phone: "",
				workHours: "",
			},
			bookingStatus: "confirmed" as const,
			isPreBookingMode: false,
			referenceNumber: "LOCAL-1",
			bookingOtpProofToken: "proof-token-payload.signature-xyz",
			hasAgreedToPrivacy: true,
		};

		const ok = await submitBookingRequest(commonParams);
		assert.equal(ok.referenceNumber, "BK-516");
		assert.equal(sentBody?.bookingOtpProofToken, "proof-token-payload.signature-xyz");
		assert.equal(sentBody?.verificationCode, undefined, "Must prefer proof token over re-sending consumed raw OTP");

		// 409 conflict with nearestAlternativeSlots
		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					error: "SlotConflict",
					message: "Это время занято",
					nearestAlternativeSlots: [
						{
							time: "12:30",
							startsAt: "2029-09-12T02:30:00.000Z",
							endsAt: "2029-09-12T03:00:00.000Z",
							availableDoctorIds: ["22222222-2222-4222-8222-222222222222"],
						},
					],
				}),
				{ status: 409, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;

		await assert.rejects(
			() => submitBookingRequest(commonParams),
			(err: unknown) => {
				assert.ok(err instanceof BookingSlotConflictError);
				assert.equal(err.nearestAlternativeSlots.length, 1);
				assert.equal(err.nearestAlternativeSlots[0]?.time, "12:30");
				return true;
			},
		);

		// 500 with empty branch phone must NOT print dangling "Позвоните: "
		globalThis.fetch = (async () =>
			new Response("{}", { status: 500, headers: { "Content-Type": "application/json" } })) as typeof fetch;

		await assert.rejects(
			() => submitBookingRequest(commonParams),
			(err: unknown) => {
				assert.ok(err instanceof Error);
				assert.equal(err.message.includes("Позвоните:"), false);
				return true;
			},
		);

		// BookingContactsSection renders alternative slot chips
		const sectionHtml = renderToStaticMarkup(
			React.createElement(BookingContactsSection, {
				isTelegramContext: false,
				patientName: "Анна",
				setPatientName: noop,
				patientPhone: "+79145556677",
				handlePhoneChange: noop,
				patientComment: "",
				setPatientComment: noop,
				hasAgreedToPrivacy: true,
				setHasAgreedToPrivacy: noop,
				showSmsVerification: false,
				smsCodeSent: false,
				enteredSmsCode: "",
				setEnteredSmsCode: noop,
				isSmsVerified: false,
				smsResendCountdown: 0,
				smsError: null,
				handleSendSmsCode: noop,
				handleVerifySmsCode: noop,
				handleTelegramShareContact: noop,
				submitError: "Время заняли",
				setSubmitError: noop,
				alternativeSlots: [
					{
						time: "12:30",
						startsAt: "2029-09-12T02:30:00.000Z",
						endsAt: "2029-09-12T03:00:00.000Z",
						period: "afternoon",
					},
				],
				onSelectAlternativeSlot: noop,
				isSubmitting: false,
				onSubmit: noop,
			}),
		);
		assert.ok(sectionHtml.includes('data-testid="booking-alternative-slots"'));
		assert.ok(sectionHtml.includes("12:30"));
	});

	it("3. generatePatientTaxCertificate1151156 assigns New Year boundary payment using clinicTimezone (Asia/Vladivostok UTC+10)", () => {
		const data: PatientPersonalCabinetData = {
			patientId: "11111111-1111-4111-8111-111111111111",
			fullName: "Иванов Сергей Петрович",
			phone: "+79145556677",
			curatingDoctor: "Врач Тест",
			loyaltyBonusBalance: 0,
			loyaltyTierRu: "Базовый",
			appointments: [],
			treatmentPlans: [],
			warranties: [],
			clinicInfo: {
				legalName: "ООО Клиника Восток",
				nameRu: "Клиника Восток",
				inn: "2536000014",
				timezone: "Asia/Vladivostok",
			},
			invoices: [
				{
					id: "inv-newyear",
					invoiceNumber: "INV-2026-NY",
					titleRu: "Оплата лечения",
					totalAmountRub: 5000,
					paidAmountRub: 5000,
					remainingAmountRub: 0,
					status: "paid",
					// 2026-12-31T15:30:00Z = 2027-01-01 01:30 Asia/Vladivostok (+10)
					paidAtIso: "2026-12-31T15:30:00.000Z",
					issueDateIso: "2026-12-31",
					items: [
						{
							code: "A16.07.002",
							titleRu: "Лечение кариеса",
							quantity: 1,
							priceRub: 5000,
							totalRub: 5000,
						},
					],
				},
			],
		};

		const html2026 = generatePatientTaxCertificate1151156(data, 2026).replace(/[\u00a0\u202f]/g, " ");
		const html2027 = generatePatientTaxCertificate1151156(data, 2027).replace(/[\u00a0\u202f]/g, " ");
		assert.equal(html2026.includes("5 000"), false, "2027 Vladivostok payment must NOT fall into 2026 tax certificate");
		assert.ok(html2027.includes("5 000") || html2027.includes("5000"), `2027 Vladivostok payment MUST appear in 2027 tax certificate: ${html2027.slice(0, 600)}`);
		assert.ok(html2027.includes("01.01.2027") || html2027.includes("2027-01-01"));
	});
});
