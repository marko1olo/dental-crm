import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { BookingDoctorData } from "../../contracts/bookingContracts.js";
import { submitBookingRequest } from "../../engine/bookingSubmissionEngine.js";
import { fetchDefaultClinicInfo, fetchDefaultClinicOrgId, fetchPublicClinicInfoBootstrap } from "../../engine/bookingWorkflowHelpers.js";

describe("PublicBookingWidget effectiveOrgId hydration & submission", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it("fetches /default-clinic?allowDefault=1 when organizationId is null and forwards effectiveOrgId to POST /book", async () => {
		const resolvedClinicOrgId = "99999999-9999-4999-8999-999999999999";
		const fetchUrls: string[] = [];
		let submittedBookingBody: Record<string, unknown> | null = null;

		globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
			const urlStr = String(url);
			fetchUrls.push(urlStr);

			if (urlStr.includes("/api/public/booking/default-clinic?allowDefault=1")) {
				return new Response(
					JSON.stringify({
						organizationId: resolvedClinicOrgId,
						name: "Тестовая Клиника",
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}

			if (urlStr.endsWith(`/api/public/booking/${resolvedClinicOrgId}/book`)) {
				submittedBookingBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
				return new Response(
					JSON.stringify({
						success: true,
						bookingId: "bk-1",
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}

			return new Response(JSON.stringify({}), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		const resolvedOrgId = await fetchDefaultClinicOrgId("/api/public/booking");
		assert.equal(resolvedOrgId, resolvedClinicOrgId);
		assert.ok(
			fetchUrls.some((u) => u.includes("/api/public/booking/default-clinic?allowDefault=1")),
			`Expected default-clinic?allowDefault=1 fetch, got: ${fetchUrls.join(", ")}`,
		);

		const doctor: BookingDoctorData = {
			id: "doc-1",
			fullName: "Д-р Смирнов А.В.",
			specialties: ["Терапевт"],
			experienceYears: 10,
			rating: 4.9,
			reviewsCount: 24,
			categoryIds: ["all"],
		};

		const confirmation = await submitBookingRequest({
			organizationId: resolvedOrgId,
			apiBaseUrl: "/api/public/booking",
			patientName: "Иван Петров",
			patientPhone: "+79161234567",
			selectedDate: "2029-10-10",
			selectedSlot: {
				time: "10:00",
				startsAt: "2029-10-10T10:00:00.000Z",
				endsAt: "2029-10-10T10:30:00.000Z",
				period: "morning",
				availableDoctorIds: [doctor.id],
			},
			selectedDoctor: doctor,
			selectedBranch: {
				id: "main-branch",
				name: "Клиника",
				address: "Москва",
				phone: "+78000000000",
				workHours: "09:00-20:00",
				isMain: true,
			},
			bookingStatus: "unconfirmed",
			isPreBookingMode: true,
			referenceNumber: "BK-1001",
			hasAgreedToPrivacy: true,
		});

		assert.ok(
			submittedBookingBody,
			`POST /api/public/booking/${resolvedClinicOrgId}/book must be called (urls=${fetchUrls.join(" | ")})`,
		);
		assert.equal((submittedBookingBody as Record<string, unknown>).organizationId, resolvedClinicOrgId);
		assert.equal(confirmation.referenceNumber, "bk-1");
	});

	it("hydrates countryCode from /default-clinic and /:orgId/clinic-info for non-RU clinics", async () => {
		const orgId = "88888888-8888-4888-8888-888888888888";
		globalThis.fetch = (async (url: RequestInfo | URL) => {
			const urlStr = String(url);
			if (urlStr.includes("/default-clinic?allowDefault=1")) {
				return new Response(
					JSON.stringify({ organizationId: orgId, countryCode: "de" }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (urlStr.endsWith(`/${orgId}/clinic-info`)) {
				return new Response(
					JSON.stringify({ data: { organizationId: orgId, countryCode: "kz" } }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({}), { status: 404 });
		}) as typeof fetch;

		const defaultInfo = await fetchDefaultClinicInfo("/api/public/booking");
		assert.deepEqual(defaultInfo, { organizationId: orgId, countryCode: "DE" });

		const bootstrapInfo = await fetchPublicClinicInfoBootstrap("/api/public/booking", orgId);
		assert.deepEqual(bootstrapInfo, { organizationId: orgId, countryCode: "KZ" });
	});
});
