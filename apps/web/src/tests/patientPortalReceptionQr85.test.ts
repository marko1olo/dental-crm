/**
 * Unit Test Suite for Round 85: QR-Code Quick Reception Check-in in Patient Mobile Cabinet (375px)
 * (DOMAIN: PORTAL PATIENT CABINET & RECEPTION QR 375PX)
 */

import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
globalThis.React = React;
import { renderToStaticMarkup } from "react-dom/server";
import {
	generateReceptionCheckinQrPayload,
	type ReceptionCheckinQrResult,
} from "../components/portal/patientCabinet/patientCabinetEngine";
import { DEMO_PATIENT_CABINET } from "../components/portal/patientCabinet/patientCabinetPresets";
import { OverviewReceptionQrBanner } from "../components/portal/patientCabinet/tabs/overview/OverviewReceptionQrBanner";
import { OverviewNextAppointmentCard } from "../components/portal/patientCabinet/tabs/overview/OverviewNextAppointmentCard";
import { ReceptionQrSheet } from "../components/portal/patientCabinet/sheets/ReceptionQrSheet";

test("Round 85: Patient Portal Mobile Reception QR Suite (375px)", async (t) => {
	await t.test("1. generateReceptionCheckinQrPayload creates high-contrast SVG QR matrix & check-in data", () => {
		const demo = DEMO_PATIENT_CABINET;
		const result: ReceptionCheckinQrResult = generateReceptionCheckinQrPayload(demo);

		assert.ok(result.qrPayload.startsWith("DENTE:CHECKIN:v1|"), "Payload must have valid DENTE format");
		assert.ok(result.qrPayload.includes(`pid=${demo.patientId}`), "Payload must contain patientId");
		assert.ok(result.qrPayload.includes(`card=${demo.cardNumber}`), "Payload must contain cardNumber");
		assert.ok(result.qrCodeSvg.includes("<svg"), "Must produce valid SVG XML string");
		assert.ok(result.qrCodeSvg.includes('fill="#000000"'), "Must use pure high-contrast black fill for optical barcode scanners");
		assert.ok(result.qrCodeSvg.includes('fill="#ffffff"'), "Must have white background for scanner contrast");
		assert.equal(result.fullName, demo.fullName);
		assert.equal(result.cardNumber, demo.cardNumber);
		assert.ok(result.nextAppointment !== undefined, "Demo cabinet must have an upcoming appointment");
		assert.equal(result.nextAppointment?.timeRu, "14:30");
		assert.ok(result.receptionInstructionsRu.includes("ресепшен"));
	});

	await t.test("2. OverviewReceptionQrBanner renders Reception QR Banner and 'Показать администратору' button", () => {
		const html = renderToStaticMarkup(
			createElement(OverviewReceptionQrBanner, {
				onOpenReceptionQr: () => {},
			}),
		);

		assert.ok(html.includes('data-testid="reception-qr-banner"'), "Must render reception-qr-banner in Overview tab");
		assert.ok(html.includes("Показать администратору"), "Must have button 'Показать администратору'");
		assert.ok(html.includes('data-testid="btn-show-reception-qr"'), "Must have testid for reception QR button");

		// ReceptionQrSheet dialog check
		const sheetHtml = renderToStaticMarkup(
			createElement(ReceptionQrSheet, {
				isOpen: true,
				onClose: () => {},
				data: DEMO_PATIENT_CABINET,
				nextAppointment: DEMO_PATIENT_CABINET.appointments[0] || null,
			}),
		);
		assert.ok(sheetHtml.includes('data-testid="reception-qr-modal"'), "Must render reception-qr-modal dialog");
	});

	await t.test("3. Nearest visit card highlights time with 20px bold font and cabinet room number", () => {
		const demoAppt = DEMO_PATIENT_CABINET.appointments[0];
		assert.ok(demoAppt, "Demo cabinet must have appointments");

		const html = renderToStaticMarkup(
			createElement(OverviewNextAppointmentCard, {
				appt: demoAppt,
				countdown: "1 ч 15 мин",
				onOpenSelfCheckin: () => {},
				onOpenReceptionQr: () => {},
			}),
		);

		assert.ok(html.includes("pc-next-visit-time"), "Must use pc-next-visit-time class");
		assert.ok(html.includes("pc-next-visit-room"), "Must use pc-next-visit-room class");
		assert.ok(html.includes('data-testid="next-appt-qr-btn"'), "Next appointment card must have reception QR button");
		assert.ok(html.includes("14:30") || html.includes("1 ч 15 мин"), "Must render appointment time or countdown");
	});

	await t.test("4. ReceptionQrSheet respects open/closed boundary and renders QR dialog card", () => {
		const closedHtml = renderToStaticMarkup(
			createElement(ReceptionQrSheet, {
				isOpen: false,
				onClose: () => {},
				data: DEMO_PATIENT_CABINET,
				nextAppointment: null,
			}),
		);
		assert.equal(closedHtml, "", "Closed ReceptionQrSheet must render empty markup");

		const openHtml = renderToStaticMarkup(
			createElement(ReceptionQrSheet, {
				isOpen: true,
				onClose: () => {},
				data: DEMO_PATIENT_CABINET,
				nextAppointment: DEMO_PATIENT_CABINET.appointments[0] || null,
			}),
		);
		assert.ok(openHtml.includes('data-testid="reception-qr-modal"'), "Open sheet must render reception-qr-modal");
		assert.ok(openHtml.includes("<svg"), "Open sheet must embed live SVG QR matrix");
		assert.ok(openHtml.includes(DEMO_PATIENT_CABINET.fullName), "Open sheet must show patient full name");
	});
});
