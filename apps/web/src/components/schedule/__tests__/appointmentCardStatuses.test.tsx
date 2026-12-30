import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Appointment } from "@dental/shared";
import { AppointmentCard } from "../AppointmentCard";
import {
	baseAppointment,
	mockAppointmentLabels,
	createCardProps,
} from "./appointmentCardTestFixtures";

describe("AppointmentCard Statuses", () => {
	it("renders distinct status indicators for confirmed, in_treatment, arrived and completed", () => {
		const expectedByStatus: Record<string, { label: string; stripeClass: string }> = {
			confirmed: { label: "Подтверждён", stripeClass: "bg-emerald-500" },
			in_treatment: { label: "В кресле", stripeClass: "bg-[var(--primary)]" },
			arrived: { label: "Прибыл", stripeClass: "bg-amber-500" },
			completed: { label: "Завершен", stripeClass: "bg-slate-400" },
		};

		for (const st of ["confirmed", "in_treatment", "arrived", "completed"] as Array<Appointment["status"]>) {
			const stAppointment = { ...baseAppointment, id: `app-${st}`, status: st };
			const html = renderToStaticMarkup(
				React.createElement(AppointmentCard, createCardProps(stAppointment)),
			);
			const expected = expectedByStatus[st];
			assert.ok(expected, `missing expected mapping for ${st}`);
			assert.ok(html.includes(expected.label), `должен содержать лейбл статуса ${st}: ${expected.label}`);
			assert.ok(html.includes(expected.stripeClass), `должен содержать полосу статуса ${st}: ${expected.stripeClass}`);
			assert.ok(!html.includes("animate-ping"), "unified timeline row must avoid animate-ping circus noise");
		}
	});

	it("renders direct patient CT / X-ray radiology action button in appointment card", () => {
		const html = renderToStaticMarkup(
			React.createElement(AppointmentCard, createCardProps(baseAppointment)),
		);
		assert.ok(html.includes("appointment-context-menu-btn"));
	});
});
