import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BookingConfirmationView } from "../../BookingConfirmationView";
import { PublicOnlineBookingWidget } from "../../PublicBookingWidget";

describe("Booking Steps: Confirmation Ticket & Respectful Callback Notice (Mandate 8p)", () => {
	it("renders Step 5: Booking Confirmation Ticket without dev embed code leaks (valid interval shows .ICS)", () => {
		const html = renderToStaticMarkup(
			createElement(BookingConfirmationView, {
				confirmationData: {
					referenceNumber: "DNT-132001",
					date: "2026-12-30",
					time: "14:00",
					startsAt: "2026-12-30T11:00:00.000Z",
					endsAt: "2026-12-30T11:45:00.000Z",
					patientName: "Павел",
					patientPhone: "+79001112233",
					createdAt: "2026-12-30T09:00:00.000Z",
					doctor: {
						id: "doc-132",
						fullName: "Морозова Е. И.",
						specialties: ["Терапевт"],
						experienceYears: 8,
						rating: 4.9,
						reviewsCount: 12,
						categoryIds: ["all"],
					},
				},
			}),
		);

		assert.ok(html.includes("Запись создана"));
		assert.equal(html.includes("успешно"), false);
		assert.ok(html.includes("dbw-ticket-pill"));
		assert.ok(html.includes("Скачать .ICS файл"));
		assert.ok(html.includes("Google Календарь"));
		assert.ok(html.includes("Яндекс Календарь"));

		assert.equal(html.includes("Получить HTML-код для вставки на сайт"), false);
		assert.equal(html.includes("dbw-embed-snippet-box"), false);
		assert.equal(html.includes("dente-booking-container"), false);
	});

	it("hides .ICS and calendar export links when startsAt/endsAt interval is missing or invalid", () => {
		const missingRangeHtml = renderToStaticMarkup(
			createElement(PublicOnlineBookingWidget, { initialStep: 5 }),
		);
		assert.ok(missingRangeHtml.includes("Запись создана"));
		assert.equal(missingRangeHtml.includes("dbw-ticket-pill"), false);
		assert.equal(missingRangeHtml.includes("DNT-"), false);
		assert.equal(missingRangeHtml.includes("Скачать .ICS файл"), false);
		assert.equal(missingRangeHtml.includes("Google Календарь"), false);
		assert.equal(missingRangeHtml.includes("Яндекс Календарь"), false);

		const invertedRangeHtml = renderToStaticMarkup(
			createElement(BookingConfirmationView, {
				confirmationData: {
					referenceNumber: "DNT-132002",
					date: "2026-12-30",
					time: "14:00",
					startsAt: "2026-12-30T12:00:00.000Z",
					endsAt: "2026-12-30T11:00:00.000Z",
					patientName: "Павел",
					patientPhone: "+79001112233",
					createdAt: "2026-12-30T09:00:00.000Z",
					doctor: {
						id: "doc-132",
						fullName: "Морозова Е. И.",
						specialties: ["Терапевт"],
						experienceYears: 8,
						rating: 4.9,
						reviewsCount: 12,
						categoryIds: ["all"],
					},
				},
			}),
		);
		assert.equal(invertedRangeHtml.includes("Скачать .ICS файл"), false);
	});

	it("renders respectful callback notice without fake SMS blocking", () => {
		const html = renderToStaticMarkup(
			createElement(PublicOnlineBookingWidget, { initialStep: 1 }),
		);

		assert.ok(html.includes("dbw-callback-notice"));
		assert.ok(html.includes("Администратор клиники перезвонит вам по номеру"));
		assert.equal(html.includes("Демо-СМС"), false);
		assert.equal(html.includes("DEV / Отладка"), false);
	});
});
