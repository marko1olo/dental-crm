import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard } from "@dental/shared";
import { VisitView } from "../../../VisitView";
import {
	CitoEmergencyIntakeModal,
	createCitoIntakeIdempotencyKeys,
	executeCitoEmergencyIntake,
} from "../CitoEmergencyIntakeModal";

const STRICT_UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
		assert.ok(html.includes('data-testid="btn-intake-cito-emergency"'));
		assert.ok(html.includes("Острая боль"));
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

		const keys = createCitoIntakeIdempotencyKeys();
		const result = await executeCitoEmergencyIntake({
			fullName: "Соколов Алексей",
			phone: "+7 (916) 123-45-67",
			complaint: "Острая боль",
			toothNumber: 36,
			fetchImpl: mockFetch,
			idempotencyKeys: keys,
		});

		assert.equal(result.patient.id, "pat-cito-1");
		assert.equal(result.appointment.id, "appt-cito-1");
		assert.equal(result.visit?.id, "visit-cito-1");
		assert.equal(calls.length, 3);
		assert.equal(calls[0]?.body.phone, "+79161234567");
		assert.equal(calls[0]?.contentType, "application/json");
		assert.equal(calls[1]?.contentType, "application/json");
		assert.equal(calls[2]?.contentType, "application/json");

		for (const call of calls) {
			assert.ok(
				call.idempotencyKey && STRICT_UUID_RE.test(call.idempotencyKey),
				`Idempotency-Key for ${call.url} must be strict RFC 9562 UUID, got: ${String(call.idempotencyKey)}`,
			);
		}
		assert.equal(calls[0]?.idempotencyKey, keys.patient);
		assert.equal(calls[1]?.idempotencyKey, keys.appointment);
		assert.equal(calls[2]?.idempotencyKey, keys.visit);
		assert.equal(new Set(calls.map((c) => c.idempotencyKey)).size, 3);
		assert.equal(calls[1]?.body.isCito, true);
		assert.equal(calls[1]?.body.allowEmergencyOverride, true);
		assert.equal(calls[1]?.body.toothNumber, 36);
		assert.equal(calls[1]?.body.status, "in_treatment");
		assert.equal(calls[2]?.url, "/api/appointments/appt-cito-1/visit");
	});

	it("executeCitoEmergencyIntake sends strict RFC 9562 UUIDv7 on 409 allowDuplicate retry and rejects invalid non-UUID overrides", async () => {
		const seenKeys: string[] = [];
		let patientAttempts = 0;
		const retryFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
			const url = String(input);
			const key = new Headers(init?.headers).get("Idempotency-Key") ?? "";
			seenKeys.push(key);
			if (url === "/api/patients") {
				patientAttempts += 1;
				if (patientAttempts === 1) {
					return new Response(JSON.stringify({ error: "PatientDuplicateError" }), { status: 409 });
				}
				return new Response(JSON.stringify({ id: "pat-retry-1", fullName: "Тестов Тест" }), { status: 201 });
			}
			if (url === "/api/appointments") {
				return new Response(JSON.stringify({ id: "appt-retry-1", patientId: "pat-retry-1", status: "in_treatment" }), {
					status: 201,
				});
			}
			return new Response(JSON.stringify({ success: true, visit: { id: "visit-retry-1" } }), { status: 200 });
		}) as typeof fetch;

		await executeCitoEmergencyIntake({
			fullName: "Тестов Тест",
			phone: "+79160001122",
			complaint: "Острая боль",
			fetchImpl: retryFetch,
			idempotencyKeys: {
				patient: "bad-suffix-patient",
				patientAllowDuplicate: "bad-suffix-dup",
				appointment: "bad-suffix-appt",
				visit: "bad-suffix-visit",
			},
		});

		assert.equal(seenKeys.length, 4);
		for (const key of seenKeys) {
			assert.ok(STRICT_UUID_RE.test(key), `Expected strict UUIDv7 fallback, got: ${key}`);
		}
		assert.equal(new Set(seenKeys).size, 4);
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
