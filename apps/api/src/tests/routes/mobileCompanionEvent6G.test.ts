/**
 * mobileCompanionEvent6G.test.ts — Behavioral 6G tests for Zero-ATS Android Companion:
 * - POST /api/telephony/mobile-companion/event (ringing -> answered -> ended, missed, ended durationSec=0)
 * - Per-(orgId, callId, event) idempotency and invalid transition deduplication
 * - Phone E.164 normalization & 400 validation
 * - Strict tenant isolation (raw x-organization-id ignored, auth required)
 * - GET /api/telephony/mobile-companion/status honest empty state & device aggregation
 * - WS broadcast strictly on commit (TELEPHONY_INCOMING_CALL / TELEPHONY_MISSED_CALL / TELEPHONY_CALL_ENDED)
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import {
	communicationEvents,
	communicationTasks,
	crmLeads,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { wsBroker } from "../../services/websocketBroker.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { telephonyRoutes } from "../../routes/telephony/index.js";

describe("Zero-ATS Mobile Companion API (6G Behavioral)", () => {
	let app: FastifyInstance;
	const orgA = fixtureUuid("mobileCompanion6G", 1);
	const orgB = fixtureUuid("mobileCompanion6G", 2);
	const patientAId = fixtureUuid("mobileCompanion6G", 3);
	const ownerAId = fixtureUuid("mobileCompanion6G", 4);
	const ownerBId = fixtureUuid("mobileCompanion6G", 5);
	let tokenA: string;
	let tokenB: string;
	let staffTokenA: string;
	let staffTokenB: string;
	const broadcasted: Array<{ orgId: string; type: string; payload: unknown }> = [];
	const origBroadcast = wsBroker.broadcastToOrganization.bind(wsBroker);

	before(async () => {
		await purgeFixtureOrganizations([orgA, orgB]);

		await withFixtureTenant(orgA, async (tx) => {
			await tx.insert(organizations).values({
				id: orgA,
				name: "Клиника А (Zero-ATS)",
				loginId: `mc-org-a-${Date.now()}`,
			});
			await tx.insert(users).values({
				id: ownerAId,
				organizationId: orgA,
				fullName: "Владелец А (Zero-ATS)",
				email: "owner-mc-a@test.local",
				role: "owner",
				isActive: true,
				isMedicalWorker: false,
			});
			await tx.insert(patients).values({
				id: patientAId,
				organizationId: orgA,
				fullName: "Тестов Пациент Сергеевич",
				phone: "+79991112233",
				status: "active",
			});
		});

		await withFixtureTenant(orgB, async (tx) => {
			await tx.insert(organizations).values({
				id: orgB,
				name: "Клиника Б (Isolation)",
				loginId: `mc-org-b-${Date.now()}`,
			});
			await tx.insert(users).values({
				id: ownerBId,
				organizationId: orgB,
				fullName: "Владелец Б (Isolation)",
				email: "owner-mc-b@test.local",
				role: "owner",
				isActive: true,
				isMedicalWorker: false,
			});
		});

		tokenA = signToken(
			{
				organizationId: orgA,
				role: "clinic",
				tokenScope: "mobile_companion",
				pairedDevice: "Android Reception A",
			},
			authTokenSecret(),
			3600,
		);
		tokenB = signToken(
			{
				organizationId: orgB,
				role: "clinic",
				tokenScope: "mobile_companion",
				pairedDevice: "Android Reception B",
			},
			authTokenSecret(),
			3600,
		);
		staffTokenA = (
			await issueStaffSession({
				organizationId: orgA,
				user: {
					id: ownerAId,
					role: "owner",
					fullName: "Владелец А (Zero-ATS)",
					isMedicalWorker: false,
				},
			})
		).staffToken;
		staffTokenB = (
			await issueStaffSession({
				organizationId: orgB,
				user: {
					id: ownerBId,
					role: "owner",
					fullName: "Владелец Б (Isolation)",
					isMedicalWorker: false,
				},
			})
		).staffToken;

		wsBroker.broadcastToOrganization = ((orgId: string, event: { type: string; payload: unknown }) => {
			broadcasted.push({ orgId, type: event.type, payload: event.payload });
		}) as typeof wsBroker.broadcastToOrganization;

		app = Fastify();
		await app.register(telephonyRoutes, { prefix: "/api/telephony" });
		await app.ready();
	});

	after(async () => {
		wsBroker.broadcastToOrganization = origBroadcast;
		await app.close();
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([orgA, orgB]);
	});

	it("1. Rejects unauthenticated requests (401) and returns honest empty status for fresh org", async () => {
		const unauth = await app.inject({
			method: "POST",
			url: "/api/telephony/mobile-companion/event",
			payload: { event: "ringing", phone: "+79991112233", callId: "unauth-1" },
		});
		assert.equal(unauth.statusCode, 401);

		const bareTabletToken = signToken(
			{ organizationId: orgA, role: "clinic", pairedDevice: "Tablet Without Scope" },
			authTokenSecret(),
			3600,
		);
		const tabletDenied = await app.inject({
			method: "POST",
			url: "/api/telephony/mobile-companion/event",
			headers: { authorization: `Bearer ${bareTabletToken}` },
			payload: { event: "ringing", phone: "+79991112233", callId: "tablet-deny-1" },
		});
		assert.equal(tabletDenied.statusCode, 401);
		assert.equal(JSON.parse(tabletDenied.body).error, "PairedDeviceRequired");

		const bareStatus = await app.inject({
			method: "GET",
			url: "/api/telephony/mobile-companion/status",
			headers: { authorization: `Bearer ${tokenB}` },
		});
		assert.equal(bareStatus.statusCode, 401);
		assert.equal(JSON.parse(bareStatus.body).error, "StaffAuthRequired");

		const emptyStatus = await app.inject({
			method: "GET",
			url: "/api/telephony/mobile-companion/status",
			headers: {
				[CLINIC_TOKEN_HEADER]: tokenB,
				[STAFF_TOKEN_HEADER]: staffTokenB,
			},
		});
		assert.equal(emptyStatus.statusCode, 200);
		const body = JSON.parse(emptyStatus.body);
		assert.equal(body.success, true);
		assert.deepEqual(body.connectedDevices, []);
		assert.equal(body.totalEvents24h, 0);
		assert.equal(body.missedCalls24h, 0);
		assert.equal(body.lastEventAt, null);
	});

	it("2. Validates payload strictly (extra fields rejected, short phone rejected with 400)", async () => {
		const badPhone = await app.inject({
			method: "POST",
			url: "/api/telephony/mobile-companion/event",
			headers: { authorization: `Bearer ${tokenA}` },
			payload: { event: "ringing", phone: "123", callId: "bad-phone-1" },
		});
		assert.equal(badPhone.statusCode, 400);

		const extraField = await app.inject({
			method: "POST",
			url: "/api/telephony/mobile-companion/event",
			headers: { authorization: `Bearer ${tokenA}` },
			payload: {
				event: "ringing",
				phone: "+79991112233",
				callId: "extra-1",
				organizationId: orgB,
			},
		});
		assert.equal(extraField.statusCode, 400);
	});

	it("3. Handles ringing -> answered -> ended lifecycle, deduplicates retries, and ignores spoofed x-organization-id", async () => {
		broadcasted.length = 0;
		const callId = `life-${Date.now()}`;

		const ring1 = await app.inject({
			method: "POST",
			url: "/api/telephony/mobile-companion/event",
			headers: {
				authorization: `Bearer ${tokenA}`,
				"x-organization-id": orgB,
			},
			payload: {
				event: "ringing",
				phone: "8 (999) 111-22-33",
				callId,
				deviceLabel: "Samsung A54 Стойка",
			},
		});
		assert.equal(ring1.statusCode, 200);
		const ring1Body = JSON.parse(ring1.body);
		assert.equal(ring1Body.success, true);
		assert.equal(ring1Body.duplicate, false);
		assert.equal(ring1Body.phone, "+79991112233");
		assert.equal(ring1Body.patientId, patientAId);

		// Duplicate ringing retry must be idempotent
		const ring2 = await app.inject({
			method: "POST",
			url: "/api/telephony/mobile-companion/event",
			headers: { authorization: `Bearer ${tokenA}` },
			payload: {
				event: "ringing",
				phone: "+79991112233",
				callId,
				deviceLabel: "Samsung A54 Стойка",
			},
		});
		assert.equal(ring2.statusCode, 200);
		assert.equal(JSON.parse(ring2.body).duplicate, true);

		const ans = await app.inject({
			method: "POST",
			url: "/api/telephony/mobile-companion/event",
			headers: { authorization: `Bearer ${tokenA}` },
			payload: {
				event: "answered",
				phone: "+79991112233",
				callId,
				deviceLabel: "Samsung A54 Стойка",
			},
		});
		assert.equal(ans.statusCode, 200);
		assert.equal(JSON.parse(ans.body).duplicate, false);

		const end1 = await app.inject({
			method: "POST",
			url: "/api/telephony/mobile-companion/event",
			headers: { authorization: `Bearer ${tokenA}` },
			payload: {
				event: "ended",
				phone: "+79991112233",
				durationSec: 47,
				callId,
				deviceLabel: "Samsung A54 Стойка",
			},
		});
		assert.equal(end1.statusCode, 200);
		assert.equal(JSON.parse(end1.body).durationSeconds, 47);

		// Late stale ringing after ended must be suppressed as duplicate
		const staleRing = await app.inject({
			method: "POST",
			url: "/api/telephony/mobile-companion/event",
			headers: { authorization: `Bearer ${tokenA}` },
			payload: { event: "ringing", phone: "+79991112233", callId },
		});
		assert.equal(staleRing.statusCode, 200);
		assert.equal(JSON.parse(staleRing.body).duplicate, true);

		// WS events fired strictly for orgA, never spoofed orgB
		assert.equal(broadcasted.some((e) => e.orgId === orgB), false);
		assert.equal(
			broadcasted.some((e) => e.orgId === orgA && e.type === "TELEPHONY_INCOMING_CALL"),
			true,
		);
		assert.equal(
			broadcasted.some((e) => e.orgId === orgA && e.type === "TELEPHONY_CALL_ENDED"),
			true,
		);

		// Verify DB isolation: orgB sees 0 events
		const statusB = await app.inject({
			method: "GET",
			url: "/api/telephony/mobile-companion/status",
			headers: {
				[CLINIC_TOKEN_HEADER]: tokenB,
				[STAFF_TOKEN_HEADER]: staffTokenB,
			},
		});
		assert.equal(JSON.parse(statusB.body).totalEvents24h, 0);

		const statusA = await app.inject({
			method: "GET",
			url: "/api/telephony/mobile-companion/status",
			headers: {
				[CLINIC_TOKEN_HEADER]: tokenA,
				[STAFF_TOKEN_HEADER]: staffTokenA,
			},
		});
		const statusABody = JSON.parse(statusA.body);
		assert.equal(statusABody.connectedDevices.length, 1);
		assert.equal(statusABody.connectedDevices[0].deviceLabel, "Samsung A54 Стойка");
	});

	it("4. Handles missed calls (and ended with durationSec=0) via MissedCallService and creates callback task / lead", async () => {
		const missedKnownId = `missed-known-${Date.now()}`;
		const missedRes = await app.inject({
			method: "POST",
			url: "/api/telephony/mobile-companion/event",
			headers: { authorization: `Bearer ${tokenA}` },
			payload: {
				event: "missed",
				phone: "+79991112233",
				callId: missedKnownId,
				deviceLabel: "Samsung A54 Стойка",
			},
		});
		assert.equal(missedRes.statusCode, 200);
		const missedBody = JSON.parse(missedRes.body);
		assert.equal(missedBody.event, "missed");
		assert.equal(missedBody.patientId, patientAId);
		assert.ok(missedBody.taskId, "Known patient missed call must create callback task");

		const zeroDurId = `zero-dur-${Date.now()}`;
		const zeroRes = await app.inject({
			method: "POST",
			url: "/api/telephony/mobile-companion/event",
			headers: { authorization: `Bearer ${tokenA}` },
			payload: {
				event: "ended",
				phone: "+79995556677",
				durationSec: 0,
				callId: zeroDurId,
				deviceLabel: "Samsung A54 Стойка",
			},
		});
		assert.equal(zeroRes.statusCode, 200);
		const zeroBody = JSON.parse(zeroRes.body);
		assert.equal(zeroBody.event, "missed");
		assert.equal(zeroBody.patientId, null);
		assert.ok(zeroBody.leadId, "Unknown caller missed call must create CRM lead");

		await withFixtureTenant(orgA, async (tx) => {
			const [task] = await tx
				.select({ id: communicationTasks.id, workflowCode: communicationTasks.workflowCode })
				.from(communicationTasks)
				.where(
					and(
						eq(communicationTasks.organizationId, orgA),
						eq(communicationTasks.id, missedBody.taskId),
					),
				);
			assert.equal(task?.workflowCode, "MISSED_CALL_CALLBACK");

			const [lead] = await tx
				.select({ id: crmLeads.id, phone: crmLeads.phone })
				.from(crmLeads)
				.where(
					and(
						eq(crmLeads.organizationId, orgA),
						eq(crmLeads.id, zeroBody.leadId),
					),
				);
			assert.equal(lead?.phone, "+79995556677");

			const [ev] = await tx
				.select({ status: communicationEvents.status })
				.from(communicationEvents)
				.where(
					and(
						eq(communicationEvents.organizationId, orgA),
						eq(communicationEvents.providerCallId, `mc:${zeroDurId}`),
					),
				);
			assert.equal(ev?.status, "needs_call");
		});

		const statusA = await app.inject({
			method: "GET",
			url: "/api/telephony/mobile-companion/status",
			headers: {
				[CLINIC_TOKEN_HEADER]: tokenA,
				[STAFF_TOKEN_HEADER]: staffTokenA,
			},
		});
		const statusABody = JSON.parse(statusA.body);
		assert.ok(statusABody.missedCalls24h >= 2);
	});
});
