import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../../db/rls.js";
import {
	appointments,
	clinics,
	organizations,
	patients,
	scheduleTimeReservations,
	users,
} from "../../../../db/schema.js";
import { clinicEncryptedSecrets } from "../../../../db/schema/settingsV2.js";
import { vaultKeyForDoctor } from "../calendarFeedToken.pure.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../../../tests/support/fixtureOrganizations.js";
import {
	CaldavClient,
	CaldavGatewayError,
	type CaldavReportResult,
} from "../../caldavClient.js";
import {
	createSignedCalendarFeedToken,
	generateDoctorZeroPhiFeedInTx,
	loadDoctorCaldavContextInTx,
	probeDoctorCaldavHealth,
	rotateDoctorCalendarFeedTokenInTx,
	saveDoctorCaldavConfigInTx,
	syncDoctorCaldavInbound,
	syncDoctorCaldavOutbound,
	verifySignedCalendarFeedToken,
} from "../../calendarSyncService.js";
import {
	buildZeroPhiCalendarEventInput,
	findConflictingClinicAppointmentIds,
} from "../calendarFeedToken.pure.js";

const FIXTURE = "calendarSyncModules6G";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const CLINIC_ID = fixtureUuid(FIXTURE, 2);
const DOCTOR_ID = fixtureUuid(FIXTURE, 3);
const PATIENT_ID = fixtureUuid(FIXTURE, 4);
const APPT_ID = fixtureUuid(FIXTURE, 5);
const CANCELLED_APPT_ID = fixtureUuid(FIXTURE, 6);

describe("calendarSyncModules 6G: pure tokens/Zero-PHI & PG18 TX-split sync under STRICT_TENANT_DB_TRAP", () => {
	before(async () => {
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Calendar Sync 6G Clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Клиника Календарь 6G",
				timezone: "Asia/Yekaterinburg",
			});
			await tx.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				fullName: "Доктор Мельников Игорь",
				email: "melnikov.cal6g@dente.local",
				role: "doctor",
				passwordHash: "synthetic-hash-cal6g",
			});
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Секретный Пациент Тестович",
				phone: "+79001112233",
			});
			const baseStart = new Date(Date.now() + 3_600_000);
			const baseEnd = new Date(baseStart.getTime() + 1_800_000);
			await tx.insert(appointments).values([
				{
					id: APPT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorUserId: DOCTOR_ID,
					startsAt: baseStart,
					endsAt: baseEnd,
					status: "confirmed",
					reason: "Пульпит K04.0",
				},
				{
					id: CANCELLED_APPT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorUserId: DOCTOR_ID,
					startsAt: new Date(baseStart.getTime() + 7_200_000),
					endsAt: new Date(baseEnd.getTime() + 7_200_000),
					status: "cancelled",
					reason: "Отменён",
				},
			]);
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("signed feed tokens verify cleanly and reject tampering, expiry, or version < 1", () => {
		const secret = "unit-secret-cal-6g-1234567890";
		const token = createSignedCalendarFeedToken({
			doctorId: DOCTOR_ID,
			organizationId: ORG_ID,
			tokenVersion: 3,
			zeroPhiMode: true,
			expiresInSeconds: 600,
			secretOverride: secret,
		});

		const verified = verifySignedCalendarFeedToken(`${token}.ics`, secret);
		assert.ok(verified);
		assert.equal(verified.doctorId, DOCTOR_ID);
		assert.equal(verified.organizationId, ORG_ID);
		assert.equal(verified.v, 3);
		assert.equal(verified.zeroPhi, true);

		const tampered = `${token.slice(0, -2)}AA`;
		assert.equal(verifySignedCalendarFeedToken(tampered, secret), null);
		assert.equal(
			verifySignedCalendarFeedToken(token, secret, Date.now() + 900_000),
			null,
		);
		assert.equal(verifySignedCalendarFeedToken("bad.token", secret), null);
	});

	test("pure Zero-PHI redaction and conflict overlap detector respect cancelled/boundary cases", () => {
		const t0 = new Date("2026-10-10T10:00:00.000Z");
		const t1 = new Date("2026-10-10T10:30:00.000Z");
		const redacted = buildZeroPhiCalendarEventInput(
			{
				id: APPT_ID,
				startsAt: t0,
				endsAt: t1,
				status: "confirmed",
				reason: "K04.0 Пульпит",
				updatedAt: t0,
				chairName: "Кабинет 1",
				patientFullName: "Иванов Иван",
			},
			"zero_phi",
		);
		assert.equal(redacted.reason, null);
		assert.equal(redacted.patientFullName, null);

		const conflicts = findConflictingClinicAppointmentIds(
			t0.getTime(),
			t1.getTime(),
			[
				{ id: "active-overlap", startsAt: t0, endsAt: t1, status: "confirmed" },
				{
					id: "touching-edge",
					startsAt: t1,
					endsAt: new Date(t1.getTime() + 1_800_000),
					status: "confirmed",
				},
				{ id: "cancelled-overlap", startsAt: t0, endsAt: t1, status: "cancelled" },
			],
		);
		assert.deepEqual(conflicts, ["active-overlap"]);
	});

	test("PG18 config save/rotate, Zero-PHI ICS feed, and TX-split outbound/inbound sync work under STRICT_TENANT_DB_TRAP=1", async () => {
		const saved = await withTenantWriteCtx(ORG_ID, (tx) =>
			saveDoctorCaldavConfigInTx(tx, {
				organizationId: ORG_ID,
				doctorUserId: DOCTOR_ID,
				actorUserId: DOCTOR_ID,
				provider: "apple_icloud",
				calendarUrl: "https://caldav.icloud.com/123/calendars/work/",
				username: "doctor@icloud.com",
				passwordOrToken: "app-specific-secret",
				zeroPhiMode: true,
				syncEnabled: true,
			}),
		);
		assert.equal(saved.provider, "apple_icloud");
		assert.equal(saved.zeroPhiMode, true);

		const rotated = await withTenantWriteCtx(ORG_ID, (tx) =>
			rotateDoctorCalendarFeedTokenInTx(tx, ORG_ID, DOCTOR_ID, DOCTOR_ID),
		);
		assert.equal(rotated.tokenVersion, 2);

		const feed = await withTenantReadCtx(ORG_ID, (tx) =>
			generateDoctorZeroPhiFeedInTx(tx, {
				organizationId: ORG_ID,
				doctorUserId: DOCTOR_ID,
			}),
		);
		assert.equal(feed.eventCount, 2);
		assert.equal(feed.clinicTimezone, "Asia/Yekaterinburg");
		assert.equal(feed.ics.includes("Секретный Пациент"), false);
		assert.equal(feed.ics.includes("K04.0"), false);

		const txRunner = {
			runReadTx: <T>(fn: Parameters<typeof withTenantReadCtx<T>>[1]) =>
				withTenantReadCtx(ORG_ID, fn),
			runWriteTx: <T>(fn: Parameters<typeof withTenantWriteCtx<T>>[1]) =>
				withTenantWriteCtx(ORG_ID, fn),
		};

		const loadedAppt = await withTenantReadCtx(ORG_ID, (tx) =>
			loadDoctorCaldavContextInTx(tx, ORG_ID, DOCTOR_ID),
		);
		assert.equal(loadedAppt.credential, "app-specific-secret");

		let conflictTriggered = false;
		class StubCaldavClient extends CaldavClient {
			override async propfindCollection() {
				return { ok: true, status: 207, ctag: "ctag-1", syncToken: "sync-1" };
			}
			override async putEvent(input: {
				readonly uid: string;
				readonly icsBody: string;
				readonly ifMatchEtag?: string | undefined;
				readonly ifNoneMatchCreateOnly?: boolean | undefined;
			}) {
				if (!conflictTriggered) {
					conflictTriggered = true;
					throw new CaldavGatewayError("CALDAV_ETAG_CONFLICT", "ETag conflict", 412);
				}
				return {
					href: `https://caldav.icloud.com/123/calendars/work/${input.uid}.ics`,
					etag: '"etag-2"',
					status: 201,
				};
			}
			override async reportEvents(): Promise<CaldavReportResult> {
				return {
					syncToken: "sync-2",
					deletedHrefs: [],
					events: [
						{
							uid: "external-busy-1",
							startsAtUtc: new Date(Date.now() + 3_700_000),
							endsAtUtc: new Date(Date.now() + 4_500_000),
							status: "confirmed",
							isBusy: true,
							isAllDay: false,
						},
						{
							uid: `dente-apt-${APPT_ID}@dente-crm`,
							startsAtUtc: new Date(Date.now() + 3_600_000),
							endsAtUtc: new Date(Date.now() + 5_400_000),
							status: "confirmed",
							isBusy: true,
							isAllDay: false,
						},
					],
				};
			}
		}

		const deps = {
			createCaldavClient: (p: ConstructorParameters<typeof CaldavClient>[0]) =>
				new StubCaldavClient(p),
		};

		const outbound = await syncDoctorCaldavOutbound(
			txRunner,
			{ organizationId: ORG_ID, doctorUserId: DOCTOR_ID, actorUserId: DOCTOR_ID },
			deps,
		);
		assert.equal(outbound.conflictCount, 1);
		assert.equal(outbound.pushedCount, 1);
		assert.equal(outbound.syncToken, "sync-1");

		const inbound = await syncDoctorCaldavInbound(
			txRunner,
			{ organizationId: ORG_ID, doctorUserId: DOCTOR_ID, actorUserId: DOCTOR_ID },
			deps,
		);
		assert.equal(inbound.blockedSlotsCreated, 1);
		assert.equal(inbound.conflictsDetected, 1);
		assert.deepEqual(inbound.conflictAppointmentIds, [APPT_ID]);

		const reservations = await withTenantReadCtx(ORG_ID, (tx) =>
			tx.select().from(scheduleTimeReservations),
		);
		assert.equal(reservations.length, 1);
		assert.equal(reservations[0]?.reservationType, "caldav_busy");

		const health = await probeDoctorCaldavHealth(txRunner, ORG_ID, DOCTOR_ID, deps);
		assert.equal(health.ok, true);
		assert.equal(health.syncToken, "sync-1");
	});

	test("loadDoctorCaldavContextInTx fails closed with 500 CALDAV_SECRET_DECRYPT_FAILED on corrupted vault secret (no deps.resolveCredential fallback)", async () => {
		const orgCorrupt = fixtureUuid("calendarVaultFailClosedW4", 1);
		const docCorrupt = fixtureUuid("calendarVaultFailClosedW4", 2);
		let fallbackCalled = false;

		await purgeFixtureOrganizations([orgCorrupt]);
		try {
			await withFixtureTenant(orgCorrupt, async (tx) => {
				await tx.insert(organizations).values({
					id: orgCorrupt,
					name: "Клиника битого ключа календаря",
				});
				await tx.insert(users).values({
					id: docCorrupt,
					organizationId: orgCorrupt,
					fullName: "Врач Календарь Битый Ключ",
					role: "doctor",
					isActive: true,
				});
				await tx.insert(clinicEncryptedSecrets).values({
					organizationId: orgCorrupt,
					scopeType: "org",
					scopeId: orgCorrupt,
					secretKey: vaultKeyForDoctor(docCorrupt),
					providerGroup: "network",
					encryptedPayload: "corrupted:not-valid-aes-gcm-payload",
					encryptionKid: "corrupt-kid",
					maskedHint: "***bad",
				});
			});

			await assert.rejects(
				() =>
					withTenantReadCtx(orgCorrupt, (tx) =>
						loadDoctorCaldavContextInTx(tx, orgCorrupt, docCorrupt, {
							resolveCredential: async () => {
								fallbackCalled = true;
								return "injected-fallback-must-not-run";
							},
						}),
					),
				(err: unknown) => {
					if (!(err instanceof CaldavGatewayError)) return false;
					assert.equal(err.code, "CALDAV_SECRET_DECRYPT_FAILED");
					assert.equal(err.statusCode, 500);
					assert.equal(err.message.includes("calendar"), false);
					return true;
				},
			);
			assert.equal(fallbackCalled, false);

			// Missing vault row -> undefined credential + not_configured status (no 500)
			const orgMissing = fixtureUuid("calendarVaultFailClosedW4", 3);
			const docMissing = fixtureUuid("calendarVaultFailClosedW4", 4);
			await purgeFixtureOrganizations([orgMissing]);
			try {
				await withFixtureTenant(orgMissing, async (tx) => {
					await tx.insert(organizations).values({
						id: orgMissing,
						name: "Клиника без ключа календаря",
					});
					await tx.insert(users).values({
						id: docMissing,
						organizationId: orgMissing,
						fullName: "Врач Без Ключа Календаря",
						role: "doctor",
						isActive: true,
					});
				});
				const missingCtx = await withTenantReadCtx(orgMissing, (tx) =>
					loadDoctorCaldavContextInTx(tx, orgMissing, docMissing),
				);
				assert.equal(missingCtx.credential, undefined);
				assert.equal(missingCtx.config.connectionStatus, "not_configured");
			} finally {
				await purgeFixtureOrganizations([orgMissing]);
			}
		} finally {
			await purgeFixtureOrganizations([orgCorrupt]);
		}
	});
});
