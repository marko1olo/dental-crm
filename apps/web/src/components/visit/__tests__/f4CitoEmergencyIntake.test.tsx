import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard } from "@dental/shared";
import { VisitView } from "../../../VisitView";
import {
	CitoEmergencyIntakeModal,
	executeCitoEmergencyIntake,
} from "../CitoEmergencyIntakeModal";

describe("F4 15-sec CITO Emergency Intake", () => {
	it("VisitView cockpit no longer silently selects patients[0] and mounts CitoEmergencyIntakeModal", () => {
		const dashboard: Partial<Dashboard> & {
			clinicName: string;
			todayIso: string;
			patients: Dashboard["patients"];
			appointments: Dashboard["appointments"];
		} = {
			clinicName: "Стоматология",
			todayIso: "2026-12-06",
			patients: [
				{
					id: "pat-first-random",
					organizationId: "org-1",
					fullName: "Первый Случайный Пациент",
					phone: "+79001112233",
					birthDate: null,
					email: null,
					notes: null,
					administrativeProfile: null,
					balanceRub: 0,
					balanceKopecks: 0,
					status: "active",
					createdAt: "2026-01-01T00:00:00Z",
					updatedAt: "2026-01-01T00:00:00Z",
				},
			],
			appointments: [],
		};

		let selectedByVisitView: string | null = null;
		const html = renderToStaticMarkup(
			createElement(VisitView, {
				dashboard: dashboard as Dashboard,
				selectedPatientId: null,
				setSelectedPatientId: (id: string) => {
					selectedByVisitView = id;
				},
			}),
		);

		assert.equal(selectedByVisitView, null);
		assert.ok(html.includes("Острая боль (CITO)"));
	});

	it("CitoEmergencyIntakeModal keeps Primary CTA 'Начать приём' NEVER disabled and renders 2 core fields + clinical chips without dev jargon", () => {
		const html = renderToStaticMarkup(
			createElement(CitoEmergencyIntakeModal, {
				open: true,
				onClose: () => {},
			}),
		);

		assert.ok(html.includes("Острая боль (срочный приём)"));
		assert.ok(html.includes("ФИО пациента"));
		assert.ok(html.includes("Телефон"));
		assert.ok(html.includes("Начать приём"));
		assert.ok(!html.includes("043/у"));
		assert.ok(!html.includes("54-ФЗ"));
		assert.ok(!html.includes("Gemini"));
		assert.ok(!html.includes("<50"));
		assert.ok(!html.includes("1 клик"));

		// Primary CTA must never carry disabled attribute even on blank form (Mandate 8e)
		const ctaMatch = html.match(/<button[^>]*data-testid="cito-start-visit-btn"[^>]*>/);
		assert.ok(ctaMatch, "Primary CTA button must render");
		assert.ok(!ctaMatch[0].includes("disabled="), "Primary CTA must NOT be disabled");
	});

	it("executeCitoEmergencyIntake runs idempotent POST patient -> POST CITO appointment -> POST visit open", async () => {
		const calls: Array<{
			url: string;
			method: string;
			body: Record<string, unknown>;
			idempotencyKey: string | null;
			contentType: string | null;
		}> = [];

		const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
			const url = String(input);
			const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
			const headers = new Headers(init?.headers);
			calls.push({
				url,
				method: init?.method ?? "GET",
				body,
				idempotencyKey: headers.get("Idempotency-Key"),
				contentType: headers.get("Content-Type"),
			});

			if (url === "/api/patients") {
				return new Response(
					JSON.stringify({
						id: "pat-cito-1",
						fullName: "Соколов Алексей",
						phone: "+79161234567",
						status: "active",
					}),
					{ status: 201 },
				);
			}
			if (url === "/api/appointments") {
				return new Response(
					JSON.stringify({
						id: "appt-cito-1",
						patientId: "pat-cito-1",
						status: "in_treatment",
						startsAt: body.startsAt,
						endsAt: body.endsAt,
						isCito: true,
					}),
					{ status: 201 },
				);
			}
			if (url === "/api/appointments/appt-cito-1/visit") {
				return new Response(
					JSON.stringify({
						success: true,
						created: true,
						visit: { id: "visit-cito-1", appointmentId: "appt-cito-1", patientId: "pat-cito-1" },
					}),
					{ status: 200 },
				);
			}
			return new Response(JSON.stringify({ error: "NotFound" }), { status: 404 });
		}) as typeof fetch;

		const result = await executeCitoEmergencyIntake({
			fullName: "Соколов Алексей",
			phone: "+7 (916) 123-45-67",
			complaint: "Острая боль",
			toothNumber: 36,
			fetchImpl: mockFetch,
			idempotencySeed: "seed-123",
		});

		assert.equal(result.patient.id, "pat-cito-1");
		assert.equal(result.appointment.id, "appt-cito-1");
		assert.equal(result.visit?.id, "visit-cito-1");
		assert.equal(calls.length, 3);
		assert.equal(calls[0]?.body.phone, "+79161234567");
		assert.equal(calls[0]?.contentType, "application/json");
		assert.equal(calls[1]?.contentType, "application/json");
		assert.equal(calls[2]?.contentType, "application/json");
		assert.equal(calls[0]?.idempotencyKey, "seed-123-patient");
		assert.equal(calls[1]?.body.isCito, true);
		assert.equal(calls[1]?.body.allowEmergencyOverride, true);
		assert.equal(calls[1]?.body.toothNumber, 36);
		assert.equal(calls[1]?.body.status, "in_treatment");
		assert.equal(calls[2]?.url, "/api/appointments/appt-cito-1/visit");
	});

	it("executeCitoEmergencyIntake recovers cleanly on 409 duplicate patient and throws honest error on 500", async () => {
		const dupFetch = (async (input: RequestInfo | URL): Promise<Response> => {
			const url = String(input);
			if (url === "/api/patients") {
				return new Response(
					JSON.stringify({
						error: "PatientDuplicateError",
						candidate: { id: "pat-existing-99", fullName: "Соколов Алексей", phone: "+79161234567" },
					}),
					{ status: 409 },
				);
			}
			if (url === "/api/appointments") {
				return new Response(JSON.stringify({ id: "appt-99", patientId: "pat-existing-99", status: "in_treatment" }), {
					status: 201,
				});
			}
			return new Response(JSON.stringify({ success: true, visit: { id: "visit-99" } }), { status: 200 });
		}) as typeof fetch;

		const dupResult = await executeCitoEmergencyIntake({
			fullName: "Соколов Алексей",
			phone: "89161234567",
			complaint: "Отёк / флюс",
			fetchImpl: dupFetch,
		});
		assert.equal(dupResult.patient.id, "pat-existing-99");

		const failFetch = (async (): Promise<Response> => {
			return new Response(JSON.stringify({ message: "База недоступна" }), { status: 500 });
		}) as typeof fetch;

		await assert.rejects(
			() =>
				executeCitoEmergencyIntake({
					fullName: "Иванов Иван",
					phone: "",
					complaint: "Острая боль",
					fetchImpl: failFetch,
				}),
			/База недоступна/,
		);
	});
});
