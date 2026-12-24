/**
 * apps/web/src/tests/role6SysadminStaffSecurityUiAndQuickBooking6G.test.tsx
 *
 * 6G Behavioral SUT Tests for Package E (UI Security & Quick Booking, Mandate 8wx: 0 createRoot / JSDOM):
 * - StaffSecurityPasswordSection renders clean UI (0 banned 8zg jargon) and submitStaffSecurityPasswordUpdate
 *   surfaces real server 403/400 Russian error messages while stripping raw HTTP/SQL leaks.
 * - StaffSecurityPinSection renders maxLength=12 input (4–12 digits), accepts 6-digit PINs, rejects <4 or >12,
 *   and submitStaffSecurityPinUpdate surfaces real server 403 error message when mutating owner account.
 * - useQuickBookingStaff includes active head_doctor (plus doctor & owner) and excludes inactive staff & system_admin.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { StaffProfileExtended } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestDashboard } from "../components/schedule/__tests__/scheduleTestFixtures";
import {
	StaffSecurityPasswordSection,
	resolveServerPasswordError,
	submitStaffSecurityPasswordUpdate,
} from "../components/settings/staff/security/StaffSecurityPasswordSection";
import {
	MAX_PIN_DIGITS,
	MIN_PIN_DIGITS,
	StaffSecurityPinSection,
	isValidStaffPinDraft,
	resolveServerPinError,
	sanitizeStaffPinDraft,
	submitStaffSecurityPinUpdate,
} from "../components/settings/staff/security/StaffSecurityPinSection";
import { useQuickBookingStaff } from "../components/schedule/useQuickBookingStaff";

const SAMPLE_OWNER_STAFF: StaffProfileExtended = {
	id: "01945000-0000-7000-8000-000000000601",
	organizationId: "01945000-0000-7000-8000-000000000600",
	fullName: "Владелец Клиники",
	role: "owner",
	specialties: ["universal"],
	phone: "+79001112233",
	email: "owner@clinic.local",
	active: true,
	canSignMedicalRecords: true,
	canManageMoney: true,
	canManageImports: true,
	color: "#0d9488",
	baseSalaryRub: 0,
	baseSalaryKopecks: 0,
	commissionPct: 0,
	materialCostDeductionPct: 0,
	labCostDeductionPct: 0,
	priceCategory: "standard",
	assignedBranches: [],
	assignedCabinetRooms: [],
	assignedChairIds: [],
	hasPinCode: true,
	hasPassword: true,
	isSessionActive: true,
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
};

const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
});

describe("Package E (Role 6 UI Security & Quick Booking head_doctor) — 6G", () => {
	it("1. StaffSecurityPasswordSection renders clean UI and surfaces real server 403 message without SQL/HTTP leaks", async () => {
		const html = renderToStaticMarkup(
			React.createElement(StaffSecurityPasswordSection, { staffMember: SAMPLE_OWNER_STAFF }),
		);
		assert.ok(html.includes("Пароль для входа"));
		assert.ok(html.includes("Сменить пароль"));
		assert.equal(html.includes("Сохранение..."), false);

		const server403Text = "Изменять пароль и PIN-код владельца клиники может только владелец.";
		const capturedRequests: Array<{ url: string; body: string }> = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			capturedRequests.push({
				url: String(input),
				body: typeof init?.body === "string" ? init.body : "",
			});
			return new Response(
				JSON.stringify({ error: "Forbidden", message: server403Text }),
				{ status: 403, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const denied = await submitStaffSecurityPasswordUpdate({
			staffId: SAMPLE_OWNER_STAFF.id,
			password: "StrongPassword!2026",
		});
		assert.equal(denied.ok, false);
		if (!denied.ok) {
			assert.equal(denied.toastText, server403Text);
		}
		assert.equal(capturedRequests.length, 1);
		assert.equal(
			capturedRequests[0]?.url,
			`/api/settings/staff/${SAMPLE_OWNER_STAFF.id}/credentials`,
		);

		// Raw technical server message (SQL / HTTP 500 / ECONNREFUSED) must be sanitized
		const sanitized500 = resolveServerPasswordError(
			500,
			"SQL error HTTP 500 ECONNREFUSED connection refused",
		);
		assert.equal(/SQL|HTTP 500|ECONNREFUSED/i.test(sanitized500), false);
		assert.ok(/[А-Яа-яЁё]/.test(sanitized500));
	});

	it("2. StaffSecurityPinSection accepts 4–12 digit PINs (incl. 6 digits), renders maxLength=12, and surfaces server 403 error", async () => {
		const html = renderToStaticMarkup(
			React.createElement(StaffSecurityPinSection, { staffMember: SAMPLE_OWNER_STAFF }),
		);
		assert.ok(html.includes('maxLength="12"') || html.includes('maxlength="12"'));
		assert.ok(html.includes("От 4 до 12 цифр"));
		assert.equal(html.includes("Сохранение..."), false);

		assert.equal(MIN_PIN_DIGITS, 4);
		assert.equal(MAX_PIN_DIGITS, 12);
		assert.equal(isValidStaffPinDraft("123"), false);
		assert.equal(isValidStaffPinDraft("1234"), true);
		assert.equal(isValidStaffPinDraft("123456"), true);
		assert.equal(isValidStaffPinDraft("123456789012"), true);
		assert.equal(isValidStaffPinDraft("1234567890123"), false);
		assert.equal(sanitizeStaffPinDraft("12ab345678901234"), "123456789012");

		// Reject short PIN without hitting server
		let fetchCalled = false;
		globalThis.fetch = (async () => {
			fetchCalled = true;
			return new Response("{}", { status: 200 });
		}) as typeof fetch;
		const shortResult = await submitStaffSecurityPinUpdate({
			staffId: SAMPLE_OWNER_STAFF.id,
			pinCode: "123",
		});
		assert.equal(shortResult.ok, false);
		assert.equal(fetchCalled, false);

		// 6-digit PIN sends to server and surfaces server 403 message verbatim
		const server403Text = "Изменять пароль и PIN-код владельца клиники может только владелец.";
		const sentBodies: string[] = [];
		globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			if (typeof init?.body === "string") sentBodies.push(init.body);
			return new Response(
				JSON.stringify({ error: "Forbidden", message: server403Text }),
				{ status: 403, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const sixDigitResult = await submitStaffSecurityPinUpdate({
			staffId: SAMPLE_OWNER_STAFF.id,
			pinCode: "123456",
		});
		assert.equal(sixDigitResult.ok, false);
		if (!sixDigitResult.ok) {
			assert.equal(sixDigitResult.toastText, server403Text);
		}
		assert.deepEqual(sentBodies, [JSON.stringify({ pinCode: "123456" })]);

		// Technical leak filtered
		const sanitizedPinErr = resolveServerPinError(500, "FastifyError SQL constraint HTTP 500");
		assert.equal(/SQL|HTTP 500|FastifyError/i.test(sanitizedPinErr), false);
	});

	it("3. useQuickBookingStaff includes active head_doctor, doctor, owner and excludes inactive head_doctor & system_admin", () => {
		let captured: ReturnType<typeof useQuickBookingStaff> | null = null;

		const mockDashboard = createTestDashboard({
			clinicSettings: {
				profile: { mode: "small_clinic" },
				chairs: [
					{ id: "chair-1", name: "Кресло 1", active: true },
					{ id: "chair-2", name: "Кресло 2 (выкл)", active: false },
				],
				staff: [
					{
						id: "u-head-active",
						fullName: "Главврач Активный",
						role: "head_doctor",
						active: true,
						specialties: ["therapist"],
					},
					{
						id: "u-head-inactive",
						fullName: "Главврач Архивный",
						role: "head_doctor",
						active: false,
						specialties: ["therapist"],
					},
					{
						id: "u-doc-active",
						fullName: "Врач Активный",
						role: "doctor",
						active: true,
						specialties: ["surgeon"],
					},
					{
						id: "u-owner-active",
						fullName: "Владелец Активный",
						role: "owner",
						active: true,
						specialties: ["universal"],
					},
					{
						id: "u-sysadmin-active",
						fullName: "Сисадмин Активный",
						role: "system_admin",
						active: true,
						specialties: [],
					},
					{
						id: "u-asst-active",
						fullName: "Ассистент Активный",
						role: "assistant",
						active: true,
						specialties: [],
					},
				],
			},
		});

		function HookProbe() {
			captured = useQuickBookingStaff(mockDashboard);
			return React.createElement("div", { "data-count": captured.doctors.length });
		}

		renderToStaticMarkup(React.createElement(HookProbe));
		assert.ok(captured !== null);
		const result: ReturnType<typeof useQuickBookingStaff> = captured;
		const doctorIds = result.doctors.map((d) => d.id);
		assert.equal(doctorIds.includes("u-head-active"), true, "Active head_doctor must be in quick booking doctors");
		assert.equal(doctorIds.includes("u-head-inactive"), false, "Inactive head_doctor must be excluded");
		assert.equal(doctorIds.includes("u-doc-active"), true);
		assert.equal(doctorIds.includes("u-owner-active"), true);
		assert.equal(doctorIds.includes("u-sysadmin-active"), false, "system_admin must not appear as doctor");
		assert.equal(result.assistants.map((a) => a.id).includes("u-asst-active"), true);
		assert.equal(result.chairs.length, 1);
	});
});
