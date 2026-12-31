import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import { pool } from "../../db/client.js";
import { communicationCampaigns } from "../../db/communicationsSchema.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	appointments,
	autopilotSequences,
	clinics,
	clinicSettingsV2,
	communicationEvents,
	communicationOutbox,
	communicationSettings,
	communicationTemplates,
	organizations,
	patientCommunicationConsents,
	patients,
	systemBackgroundJobs,
} from "../../db/schema.js";
import { cleanupStaleRingingCalls } from "../../routes/telephony/telephonyCallLifecycleHandler.js";
import {
	buildAppointmentReminderDedupeKey,
	scheduleAppointmentReminders,
} from "../../services/communications/appointmentReminders.js";
import {
	completeFinishedCampaigns,
	launchScheduledCampaigns,
} from "../../services/communications/campaigns.js";
import { tickDueAutopilotSequences } from "../../services/revenue/planHunter/planHunterEngine.js";
import { telephonyOutboxService } from "../../services/telephonyOutboxService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = "p2SweepersCrossTenantProof";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_C = fixtureUuid(NS, 3);
const CLINIC_A = fixtureUuid(NS, 10);
const CLINIC_B = fixtureUuid(NS, 11);
const PATIENT_A = fixtureUuid(NS, 20);
const PATIENT_A_ARCHIVED = fixtureUuid(NS, 21);
const PATIENT_B = fixtureUuid(NS, 22);
const APPT_A = fixtureUuid(NS, 30);
const APPT_B = fixtureUuid(NS, 31);
const TEMPLATE_REMINDER_A = fixtureUuid(NS, 40);
const TEMPLATE_REMINDER_B = fixtureUuid(NS, 41);
const TEMPLATE_CAMPAIGN_A = fixtureUuid(NS, 42);
const TEMPLATE_CAMPAIGN_B = fixtureUuid(NS, 43);
const CAMPAIGN_RUNNING_DRAINED_A = fixtureUuid(NS, 50);
const CAMPAIGN_RUNNING_PENDING_A = fixtureUuid(NS, 51);
const CAMPAIGN_SCHEDULED_DUE_A = fixtureUuid(NS, 52);
const CAMPAIGN_SCHEDULED_FUTURE_B = fixtureUuid(NS, 53);
const JOB_WITH_ORG_A = fixtureUuid(NS, 60);
const JOB_WITHOUT_LOOKUP_ORG_B = fixtureUuid(NS, 61);
const SEQ_ACTIVE_ARCHIVED_A = fixtureUuid(NS, 70);
const SEQ_SNOOZED_DUE_A = fixtureUuid(NS, 71);
const SEQ_FUTURE_B = fixtureUuid(NS, 72);
const CALL_STALE_A1 = fixtureUuid(NS, 80);
const CALL_STALE_A2 = fixtureUuid(NS, 81);
const CALL_NEEDS_CALL_A = fixtureUuid(NS, 82);
const CALL_FRESH_A = fixtureUuid(NS, 83);
const CALL_STALE_B = fixtureUuid(NS, 84);
const MISSING_UUID = fixtureUuid(NS, 999);

const ALL_ORGS = [ORG_A, ORG_B, ORG_C];

describe("Wave 3 P2 cross-tenant sweepers & explicit organizationId WHERE (PG18)", () => {
	const now = new Date();
	const apptStart = new Date(now.getTime() + 24 * 60 * 60 * 1000);
	const staleCallAt = new Date(now.getTime() - 600 * 1000);
	const freshCallAt = new Date(now.getTime() - 30 * 1000);
	// Far-past anchor (year 2003) keeps global cross-tenant autopilot sweep ahead of any
	// stale 2025/2026 rows left by other suites in the shared PG18 database.
	const autopilotAnchorNow = new Date("2003-06-15T12:00:00.000Z");

	before(async () => {
		await purgeFixtureOrganizations(ALL_ORGS);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_A, name: "P2 Sweeper Org A" });
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Клиника А",
				phone: "+7 495 100-00-01",
				timezone: "Europe/Moscow",
			});
			await tx.insert(patients).values([
				{
					id: PATIENT_A,
					organizationId: ORG_A,
					fullName: "Иванова Мария Петровна",
					phone: "+7 916 100-00-01",
					status: "active",
				},
				{
					id: PATIENT_A_ARCHIVED,
					organizationId: ORG_A,
					fullName: "Архивный Пётр Ильич",
					phone: "+7 916 100-00-02",
					status: "archived",
				},
			]);
			await tx.insert(appointments).values({
				id: APPT_A,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				status: "planned",
				startsAt: apptStart,
				endsAt: new Date(apptStart.getTime() + 3_600_000),
			});
			await tx.insert(communicationSettings).values({
				organizationId: ORG_A,
				appointmentReminderEnabled: true,
				appointmentReminderLeadHoursJson: "[24]",
				appointmentReminderWindowMinutes: 90,
				channelFallbackJson: '["sms"]',
				timezone: "Europe/Moscow",
			});
			await tx.insert(communicationTemplates).values([
				{
					id: TEMPLATE_REMINDER_A,
					organizationId: ORG_A,
					title: "Напоминание А",
					channel: "sms",
					intent: "appointment_confirmation",
					audienceRole: "patient",
					body: "{patient}, ждём вас {date} в {time}, {clinic}.",
					variablesJson: '["patient","date","time","clinic"]',
					isActive: true,
				},
				{
					id: TEMPLATE_CAMPAIGN_A,
					organizationId: ORG_A,
					title: "Рассылка А",
					channel: "sms",
					intent: "recall",
					audienceRole: "patient",
					body: "{patient}, приглашаем на осмотр.",
					variablesJson: '["patient"]',
					isActive: true,
				},
			]);
			await tx.insert(patientCommunicationConsents).values({
				organizationId: ORG_A,
				patientId: PATIENT_A,
				channel: "sms",
				scope: "marketing",
				state: "granted",
				source: "contract",
			});
			await tx.insert(communicationCampaigns).values([
				{
					id: CAMPAIGN_RUNNING_DRAINED_A,
					organizationId: ORG_A,
					title: "Завершённая по очереди",
					templateId: TEMPLATE_CAMPAIGN_A,
					channel: "sms",
					scope: "marketing",
					status: "running",
					audienceJson: '{"status":"active"}',
				},
				{
					id: CAMPAIGN_RUNNING_PENDING_A,
					organizationId: ORG_A,
					title: "Ещё отправляется",
					templateId: TEMPLATE_CAMPAIGN_A,
					channel: "sms",
					scope: "marketing",
					status: "running",
					audienceJson: '{"status":"active"}',
				},
				{
					id: CAMPAIGN_SCHEDULED_DUE_A,
					organizationId: ORG_A,
					title: "Созревшая рассылка",
					templateId: TEMPLATE_CAMPAIGN_A,
					channel: "sms",
					scope: "marketing",
					status: "scheduled",
					scheduledAt: new Date(now.getTime() - 60_000),
					audienceJson: '{"status":"active"}',
				},
			]);
			await tx.insert(communicationOutbox).values({
				organizationId: ORG_A,
				patientId: PATIENT_A,
				campaignId: CAMPAIGN_RUNNING_PENDING_A,
				channel: "sms",
				intent: "recall",
				scope: "marketing",
				recipientAddress: "79161000001",
				body: "В очереди",
				status: "queued",
				dedupeKey: `p2-pending-${CAMPAIGN_RUNNING_PENDING_A}`,
			});
			await tx.insert(systemBackgroundJobs).values({
				id: JOB_WITH_ORG_A,
				organizationId: ORG_A,
				queueName: "communications",
				taskName: "telephony.webhook",
				status: "dead_letter",
				payload: { test: "orgA" },
			});
			await tx.insert(clinicSettingsV2).values([
				{
					organizationId: ORG_A,
					scopeType: "org",
					scopeId: ORG_A,
					settingKey: "autopilot.general.master_enabled",
					valueJson: true,
				},
				{
					organizationId: ORG_A,
					scopeType: "org",
					scopeId: ORG_A,
					settingKey: "autopilot.plan_hunter.enabled",
					valueJson: true,
				},
			]);
			await tx.insert(autopilotSequences).values([
				{
					id: SEQ_ACTIVE_ARCHIVED_A,
					organizationId: ORG_A,
					patientId: PATIENT_A_ARCHIVED,
					sequenceKind: "plan_proposal",
					entityType: "patient",
					entityId: PATIENT_A_ARCHIVED,
					status: "active",
					nextStepAt: new Date(autopilotAnchorNow.getTime() - 60_000),
				},
				{
					id: SEQ_SNOOZED_DUE_A,
					organizationId: ORG_A,
					patientId: PATIENT_A_ARCHIVED,
					sequenceKind: "plan_price_freeze",
					entityType: "patient",
					entityId: PATIENT_A_ARCHIVED,
					status: "snoozed",
					snoozeUntil: new Date(autopilotAnchorNow.getTime() - 60_000),
				},
			]);
			await tx.insert(communicationEvents).values([
				{
					id: CALL_STALE_A1,
					organizationId: ORG_A,
					providerCallId: `p2-stale-a1-${Date.now()}`,
					providerName: "telephony",
					callerPhone: "+79161000001",
					channel: "phone",
					direction: "outbound",
					status: "queued",
					message: "Зависший 1",
					createdAt: staleCallAt,
				},
				{
					id: CALL_STALE_A2,
					organizationId: ORG_A,
					providerCallId: `p2-stale-a2-${Date.now()}`,
					providerName: "telephony",
					callerPhone: "+79161000002",
					channel: "phone",
					direction: "outbound",
					status: "queued",
					message: "Зависший 2",
					createdAt: staleCallAt,
				},
				{
					id: CALL_NEEDS_CALL_A,
					organizationId: ORG_A,
					providerCallId: `p2-needs-a-${Date.now()}`,
					providerName: "telephony",
					callerPhone: "+79161000003",
					channel: "phone",
					direction: "inbound",
					status: "needs_call",
					message: "Пропущенный",
					createdAt: staleCallAt,
				},
				{
					id: CALL_FRESH_A,
					organizationId: ORG_A,
					providerCallId: `p2-fresh-a-${Date.now()}`,
					providerName: "telephony",
					callerPhone: "+79161000004",
					channel: "phone",
					direction: "outbound",
					status: "queued",
					message: "Свежий",
					createdAt: freshCallAt,
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_B, name: "P2 Sweeper Org B" });
			await tx.insert(clinics).values({
				id: CLINIC_B,
				organizationId: ORG_B,
				name: "Клиника Б",
				timezone: "Europe/Moscow",
			});
			await tx.insert(patients).values({
				id: PATIENT_B,
				organizationId: ORG_B,
				fullName: "Петров Олег Игоревич",
				phone: "+7 916 200-00-01",
				status: "active",
			});
			await tx.insert(appointments).values({
				id: APPT_B,
				organizationId: ORG_B,
				patientId: PATIENT_B,
				status: "planned",
				startsAt: apptStart,
				endsAt: new Date(apptStart.getTime() + 3_600_000),
			});
			await tx.insert(communicationSettings).values({
				organizationId: ORG_B,
				appointmentReminderEnabled: false,
				appointmentReminderLeadHoursJson: "[24]",
				appointmentReminderWindowMinutes: 90,
				channelFallbackJson: '["sms"]',
				timezone: "Europe/Moscow",
			});
			await tx.insert(communicationTemplates).values([
				{
					id: TEMPLATE_REMINDER_B,
					organizationId: ORG_B,
					title: "Напоминание Б",
					channel: "sms",
					intent: "appointment_confirmation",
					audienceRole: "patient",
					body: "{patient}, ждём вас {date} в {time}.",
					variablesJson: '["patient","date","time"]',
					isActive: true,
				},
				{
					id: TEMPLATE_CAMPAIGN_B,
					organizationId: ORG_B,
					title: "Рассылка Б",
					channel: "sms",
					intent: "recall",
					audienceRole: "patient",
					body: "{patient}, будущая рассылка.",
					variablesJson: '["patient"]',
					isActive: true,
				},
			]);
			await tx.insert(communicationCampaigns).values({
				id: CAMPAIGN_SCHEDULED_FUTURE_B,
				organizationId: ORG_B,
				title: "Будущая рассылка",
				templateId: TEMPLATE_CAMPAIGN_B,
				channel: "sms",
				scope: "marketing",
				status: "scheduled",
				scheduledAt: new Date(now.getTime() + 3_600_000),
				audienceJson: '{"status":"active"}',
			});
			await tx.insert(systemBackgroundJobs).values({
				id: JOB_WITHOUT_LOOKUP_ORG_B,
				organizationId: ORG_B,
				queueName: "communications",
				taskName: "telephony.webhook",
				status: "dead_letter",
				payload: { test: "orgB" },
			});
			await tx.insert(autopilotSequences).values({
				id: SEQ_FUTURE_B,
				organizationId: ORG_B,
				patientId: PATIENT_B,
				sequenceKind: "plan_proposal",
				entityType: "patient",
				entityId: PATIENT_B,
				status: "active",
				nextStepAt: new Date(autopilotAnchorNow.getTime() + 3_600_000),
			});
			await tx.insert(communicationEvents).values({
				id: CALL_STALE_B,
				organizationId: ORG_B,
				providerCallId: `p2-stale-b-${Date.now()}`,
				providerName: "telephony",
				callerPhone: "+79162000001",
				channel: "phone",
				direction: "outbound",
				status: "queued",
				message: "Зависший Б",
				createdAt: staleCallAt,
			});
		});

		await withFixtureTenant(ORG_C, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_C, name: "P2 Sweeper Idle Org C" });
		});
	});

	after(async () => {
		await purgeFixtureOrganizations(ALL_ORGS);
	});

	test("purgeDlqCall returns honest boolean, blocks cross-tenant/invalid ids, and deletes in 1 lookup", async () => {
		assert.equal(await telephonyOutboxService.purgeDlqCall("not-a-uuid"), false);
		assert.equal(await telephonyOutboxService.purgeDlqCall(JOB_WITH_ORG_A, "invalid-org"), false);
		assert.equal(await telephonyOutboxService.purgeDlqCall(MISSING_UUID), false);
		assert.equal(await telephonyOutboxService.purgeDlqCall(MISSING_UUID, ORG_A), false);

		// Cross-tenant mismatch must fail closed without deleting
		assert.equal(await telephonyOutboxService.purgeDlqCall(JOB_WITH_ORG_A, ORG_B), false);

		// Explicit matching orgId deletes once, then returns false
		assert.equal(await telephonyOutboxService.purgeDlqCall(JOB_WITH_ORG_A, ORG_A), true);
		assert.equal(await telephonyOutboxService.purgeDlqCall(JOB_WITH_ORG_A, ORG_A), false);

		// Omitted orgId performs single cross-tenant lookup then deletes under owning org context
		assert.equal(await telephonyOutboxService.purgeDlqCall(JOB_WITHOUT_LOOKUP_ORG_B), true);
		assert.equal(await telephonyOutboxService.purgeDlqCall(JOB_WITHOUT_LOOKUP_ORG_B), false);
	});

	test("campaigns sweepers complete drained running campaigns and launch only due scheduled campaigns", async () => {
		const completedCount = await completeFinishedCampaigns(null, now);
		assert.ok(completedCount >= 1);

		const orgACampaignsAfterComplete = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ id: communicationCampaigns.id, status: communicationCampaigns.status })
				.from(communicationCampaigns)
				.where(eq(communicationCampaigns.organizationId, ORG_A)),
		);
		const statusById = new Map(orgACampaignsAfterComplete.map((c) => [c.id, c.status]));
		assert.equal(statusById.get(CAMPAIGN_RUNNING_DRAINED_A), "completed");
		assert.equal(statusById.get(CAMPAIGN_RUNNING_PENDING_A), "running");
		assert.equal(statusById.get(CAMPAIGN_SCHEDULED_DUE_A), "scheduled");

		const launchRes = await launchScheduledCampaigns(now);
		assert.ok(launchRes.launched >= 1, JSON.stringify(launchRes));

		const [launchedA, futureB] = await Promise.all([
			withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select({ status: communicationCampaigns.status })
					.from(communicationCampaigns)
					.where(
						and(
							eq(communicationCampaigns.organizationId, ORG_A),
							eq(communicationCampaigns.id, CAMPAIGN_SCHEDULED_DUE_A),
						),
					)
					.limit(1),
			),
			withTenantReadCtx(ORG_B, (tx) =>
				tx
					.select({ status: communicationCampaigns.status })
					.from(communicationCampaigns)
					.where(
						and(
							eq(communicationCampaigns.organizationId, ORG_B),
							eq(communicationCampaigns.id, CAMPAIGN_SCHEDULED_FUTURE_B),
						),
					)
					.limit(1),
			),
		]);
		assert.equal(launchedA[0]?.status, "running");
		assert.equal(futureB[0]?.status, "scheduled");
	});

	test("scheduleAppointmentReminders cross-tenant pre-filter skips disabled orgs", async () => {
		await scheduleAppointmentReminders({ now });

		const [remindersA, remindersB] = await Promise.all([
			withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select({ id: communicationOutbox.id })
					.from(communicationOutbox)
					.where(
						and(
							eq(communicationOutbox.organizationId, ORG_A),
							eq(
								communicationOutbox.dedupeKey,
								buildAppointmentReminderDedupeKey(APPT_A, 24, apptStart),
							),
						),
					),
			),
			withTenantReadCtx(ORG_B, (tx) =>
				tx
					.select({ id: communicationOutbox.id })
					.from(communicationOutbox)
					.where(
						and(
							eq(communicationOutbox.organizationId, ORG_B),
							eq(
								communicationOutbox.dedupeKey,
								buildAppointmentReminderDedupeKey(APPT_B, 24, apptStart),
							),
						),
					),
			),
		]);
		assert.equal(remindersA.length, 1);
		assert.equal(remindersB.length, 0);
	});

	test("tickDueAutopilotSequences wakes snoozed & stops archived sequences without touching future orgs", async () => {
		await tickDueAutopilotSequences(undefined, { now: autopilotAnchorNow });

		const [rowsA, rowsB] = await Promise.all([
			withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select({
						id: autopilotSequences.id,
						status: autopilotSequences.status,
						stopReason: autopilotSequences.stopReason,
					})
					.from(autopilotSequences)
					.where(
						and(
							eq(autopilotSequences.organizationId, ORG_A),
							inArray(autopilotSequences.id, [SEQ_ACTIVE_ARCHIVED_A, SEQ_SNOOZED_DUE_A]),
						),
					),
			),
			withTenantReadCtx(ORG_B, (tx) =>
				tx
					.select({ id: autopilotSequences.id, status: autopilotSequences.status })
					.from(autopilotSequences)
					.where(
						and(
							eq(autopilotSequences.organizationId, ORG_B),
							eq(autopilotSequences.id, SEQ_FUTURE_B),
						),
					),
			),
		]);

		const mapA = new Map(rowsA.map((r) => [r.id, r]));
		assert.equal(mapA.get(SEQ_ACTIVE_ARCHIVED_A)?.status, "stopped_manual");
		assert.equal(mapA.get(SEQ_ACTIVE_ARCHIVED_A)?.stopReason, "patient_archived_or_merged");
		assert.equal(mapA.get(SEQ_SNOOZED_DUE_A)?.status, "stopped_manual");
		assert.equal(rowsB[0]?.status, "active");
	});

	test("cleanupStaleRingingCalls uses SKIP LOCKED, batch UPDATE, and cross-tenant pre-filter", async () => {
		const lockClient = await pool.connect();
		try {
			await lockClient.query("BEGIN");
			await lockClient.query("SELECT set_config('app.current_tenant', $1, true)", [ORG_A]);
			await lockClient.query(
				"SELECT id FROM communication_events WHERE organization_id = $1 AND id = $2 FOR UPDATE",
				[ORG_A, CALL_STALE_A1],
			);

			// Must skip locked CALL_STALE_A1 and batch-clean only CALL_STALE_A2
			const partial = await cleanupStaleRingingCalls(ORG_A, 300);
			assert.equal(partial.cleanedCount, 1);

			const midRowsA = await withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select({ id: communicationEvents.id, status: communicationEvents.status })
					.from(communicationEvents)
					.where(eq(communicationEvents.organizationId, ORG_A)),
			);
			const midMapA = new Map(midRowsA.map((r) => [r.id, r.status]));
			assert.equal(midMapA.get(CALL_STALE_A1), "queued");
			assert.equal(midMapA.get(CALL_STALE_A2), "failed");
			assert.equal(midMapA.get(CALL_NEEDS_CALL_A), "needs_call");
			assert.equal(midMapA.get(CALL_FRESH_A), "queued");

			await lockClient.query("ROLLBACK");
		} finally {
			lockClient.release();
		}

		// Cross-tenant sweep cleans unlocked CALL_STALE_A1 + CALL_STALE_B, leaves needs_call and fresh intact
		const swept = await cleanupStaleRingingCalls(undefined, 300);
		assert.ok(swept.cleanedCount >= 2);

		const [rowsA, rowsB] = await Promise.all([
			withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select({ id: communicationEvents.id, status: communicationEvents.status })
					.from(communicationEvents)
					.where(eq(communicationEvents.organizationId, ORG_A)),
			),
			withTenantReadCtx(ORG_B, (tx) =>
				tx
					.select({ id: communicationEvents.id, status: communicationEvents.status })
					.from(communicationEvents)
					.where(eq(communicationEvents.organizationId, ORG_B)),
			),
		]);
		const finalMapA = new Map(rowsA.map((r) => [r.id, r.status]));
		assert.equal(finalMapA.get(CALL_STALE_A1), "failed");
		assert.equal(finalMapA.get(CALL_STALE_A2), "failed");
		assert.equal(finalMapA.get(CALL_NEEDS_CALL_A), "needs_call");
		assert.equal(finalMapA.get(CALL_FRESH_A), "queued");
		assert.equal(rowsB[0]?.status, "failed");
	});
});
