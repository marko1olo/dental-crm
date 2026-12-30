import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { endPool } from "../../db/client.js";
import {
	chairs,
	clinics,
	clinicSettingsV2,
	communicationOutbox,
	communicationTasks,
	egiszLogs,
	egiszOutbox,
	organizations,
	patients,
	portalOtpCodes,
	portalRevokedTokens,
	scheduleSlotLeases,
	staffSessions,
	users,
	visits,
} from "../../db/schema.js";
import { withCrossTenantInfra } from "../../security/publicTokenResolver.js";
import { dispatchDueCareTasks } from "../../services/communications/dispatchWorker.js";
import { runEphemeralRecordsRetentionBatch } from "../../services/daemons/ephemeralRecordsRetentionService.js";
import { EgiszOutboxDispatcher } from "../../services/egisz/dispatcher/outboxQueueProcessor.js";
import { syncPendingStatuses } from "../../services/egisz/dispatcher/statusSyncer.js";
import { OiisGatewayClient } from "../../services/egisz/OiisGatewayClient.js";
import { hashCredential } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const FIXTURE = "batch307CrossTenantFairness";

function sortedPair(seedA: number, seedB: number): readonly [string, string] {
	const pair = [fixtureUuid(FIXTURE, seedA), fixtureUuid(FIXTURE, seedB)].sort();
	const low = pair[0];
	const high = pair[1];
	if (!low || !high) {
		throw new Error("Failed to construct sorted fixture UUID pair");
	}
	return [low, high];
}

function sortedQuad(seedStart: number): readonly [string, string, string, string] {
	const items = [0, 1, 2, 3].map((offset) => fixtureUuid(FIXTURE, seedStart + offset)).sort();
	const a = items[0];
	const b = items[1];
	const c = items[2];
	const d = items[3];
	if (!a || !b || !c || !d) {
		throw new Error("Failed to construct sorted fixture UUID quad");
	}
	return [a, b, c, d];
}

// Sorted UUID groups so "newer org has smaller UUID" tests really fail under UUID-ordered or unordered queries.
const [ORG_DIS_1, ORG_DIS_2, ORG_TIE_ACTIVE, ORG_ACTIVE_4] = sortedQuad(0x01);
const [ORG_SMALL_UUID, ORG_LARGE_UUID] = sortedPair(0x11, 0x12);
const ORG_NULL_TX = fixtureUuid(FIXTURE, 0x13);

const ALL_ORGS = [
	ORG_DIS_1,
	ORG_DIS_2,
	ORG_TIE_ACTIVE,
	ORG_ACTIVE_4,
	ORG_SMALL_UUID,
	ORG_LARGE_UUID,
	ORG_NULL_TX,
] as const;

const ENV_KEYS = [
	"DENTE_AUTOPILOT_GLOBAL_KILL",
	"DENTE_DEMO_MODE",
	"DENTE_DEMO_SHOWCASE",
] as const;

interface SeededClinicalOrg {
	readonly orgId: string;
	readonly clinicId: string;
	readonly chairId: string;
	readonly doctorId: string;
	readonly patientId: string;
	readonly visitId: string;
	readonly logVisitId: string;
}

const ORG_REFS = new Map<string, SeededClinicalOrg>();
for (let i = 0; i < ALL_ORGS.length; i += 1) {
	const orgId = ALL_ORGS[i];
	if (!orgId) continue;
	const base = 0x100 + i * 0x10;
	ORG_REFS.set(orgId, {
		orgId,
		clinicId: fixtureUuid(FIXTURE, base + 1),
		chairId: fixtureUuid(FIXTURE, base + 2),
		doctorId: fixtureUuid(FIXTURE, base + 3),
		patientId: fixtureUuid(FIXTURE, base + 4),
		visitId: fixtureUuid(FIXTURE, base + 5),
		logVisitId: fixtureUuid(FIXTURE, base + 6),
	});
}

function getOrgRef(orgId: string): SeededClinicalOrg {
	const ref = ORG_REFS.get(orgId);
	if (!ref) throw new Error(`Missing fixture ref for ${orgId}`);
	return ref;
}

async function seedClinicalOrgs(): Promise<void> {
	for (let i = 0; i < ALL_ORGS.length; i += 1) {
		const orgId = ALL_ORGS[i];
		if (!orgId) continue;
		const ref = getOrgRef(orgId);
		const label = `B307-${i + 1}`;
		await withFixtureTenant(orgId, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: orgId, name: label })
				.onConflictDoUpdate({ target: organizations.id, set: { name: label } });
			await tx
				.insert(clinics)
				.values({
					id: ref.clinicId,
					organizationId: orgId,
					name: `${label} Филиал`,
					timezone: "Europe/Moscow",
				})
				.onConflictDoUpdate({ target: clinics.id, set: { name: `${label} Филиал` } });
			await tx
				.insert(chairs)
				.values({
					id: ref.chairId,
					organizationId: orgId,
					clinicId: ref.clinicId,
					name: `Кабинет ${i + 1}`,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: ref.doctorId,
					organizationId: orgId,
					fullName: `Доктор ${label}`,
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: ref.patientId,
					organizationId: orgId,
					fullName: `Пациент ${label}`,
					phone: `+7 916 307-00-0${i + 1}`,
				})
				.onConflictDoNothing();
			await tx
				.insert(visits)
				.values([
					{
						id: ref.visitId,
						organizationId: orgId,
						patientId: ref.patientId,
						status: "signed",
					},
					{
						id: ref.logVisitId,
						organizationId: orgId,
						patientId: ref.patientId,
						status: "signed",
					},
				])
				.onConflictDoNothing();
		});
	}
}

async function computeEarliestAnchor(queryFn: () => Promise<Date | string | null>): Promise<Date> {
	const raw = await queryFn();
	const parsedMs = raw ? new Date(raw).getTime() : Date.now();
	const safeMs = Number.isFinite(parsedMs) ? Math.min(parsedMs, Date.now()) : Date.now();
	// Truncate to whole second and step well before any leftover rows in shared PG18.
	return new Date(Math.floor((safeMs - 10 * 86_400_000) / 1000) * 1000);
}

function createMockStatusClient(tag: string): OiisGatewayClient {
	const client = new OiisGatewayClient({
		baseUrl: "http://127.0.0.1:19998",
		guid: fixtureUuid(FIXTURE, 0x900),
		lpuId: `LPU-${tag}`,
		clinicOid: "1.2.643.5.1.13.13.12.2.77030700",
		isSandbox: false,
	});
	client.sendRemdDocument = async (pkg) => ({
		success: true,
		transactionId: `TX-${tag}-${pkg.documentId}`,
		status: "Registered",
		remdDocumentId: `REMD-${tag}-${pkg.documentId}`,
		registrationDate: new Date().toISOString(),
		rawResponse: { receiptId: `RCP-${tag}-${pkg.documentId}` },
	});
	client.getRemdDocumentStatus = async (txId) => ({
		status: "Registered",
		remdDocumentId: `REMD-${txId}`,
		registrationDate: new Date().toISOString(),
		statusDescription: "Registered by test gateway",
		statusCodeNsi: "1",
	});
	return client;
}

describe("Batch 307: cross-tenant fairness, dispatch head-of-line keyset, and FORCE RLS (6G)", () => {
	let dbAvailable = true;
	let syntheticOtpHash = "";
	const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

	before(async () => {
		for (const key of ENV_KEYS) {
			savedEnv[key] = process.env[key];
		}
		delete process.env.DENTE_AUTOPILOT_GLOBAL_KILL;
		delete process.env.DENTE_DEMO_MODE;
		delete process.env.DENTE_DEMO_SHOWCASE;
		syntheticOtpHash = await hashCredential("307307");

		try {
			await purgeFixtureOrganizations([...ALL_ORGS]);
			await seedClinicalOrgs();
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				dbAvailable = false;
			} else {
				throw err;
			}
		}
	});

	after(async () => {
		if (dbAvailable) {
			await purgeFixtureOrganizations([...ALL_ORGS]);
		}
		for (const key of ENV_KEYS) {
			const prev = savedEnv[key];
			if (prev === undefined) delete process.env[key];
			else process.env[key] = prev;
		}
		await endPool();
	});

	test("1. dispatchDueCareTasks pages past disabled head clinics with microsecond due_at precision and exact tie-break", async () => {
		assert.equal(dbAvailable, true, "PG18 is required for Batch 307 fairness tests");
		assert.ok(ORG_DIS_1 < ORG_DIS_2 && ORG_DIS_2 < ORG_TIE_ACTIVE && ORG_TIE_ACTIVE < ORG_ACTIVE_4);

		const now = new Date();
		const anchor = await computeEarliestAnchor(() =>
			withCrossTenantInfra(async (tx) => {
				const rows = await tx
					.select({ minDueAt: sql<Date | string | null>`MIN(${communicationTasks.dueAt})` })
					.from(communicationTasks)
					.where(eq(communicationTasks.status, "scheduled"));
				return rows[0]?.minDueAt ?? null;
			}),
		);
		const isoBaseSec = anchor.toISOString().slice(0, 19); // YYYY-MM-DDTHH:mm:ss

		// All 4 timestamps fall inside the SAME JavaScript millisecond (.000), differing only in microseconds!
		// ORG_DIS_2 and ORG_TIE_ACTIVE share the exact same microsecond (.000200Z) across the page-1/page-2 boundary.
		const dueByOrg: ReadonlyArray<{
			readonly orgId: string;
			readonly taskId: string;
			readonly enabled: boolean;
			readonly dueIsoMicro: string;
		}> = [
			{ orgId: ORG_DIS_1, taskId: fixtureUuid(FIXTURE, 0x201), enabled: false, dueIsoMicro: `${isoBaseSec}.000100Z` },
			{ orgId: ORG_DIS_2, taskId: fixtureUuid(FIXTURE, 0x202), enabled: false, dueIsoMicro: `${isoBaseSec}.000200Z` },
			{ orgId: ORG_TIE_ACTIVE, taskId: fixtureUuid(FIXTURE, 0x203), enabled: true, dueIsoMicro: `${isoBaseSec}.000200Z` },
			{ orgId: ORG_ACTIVE_4, taskId: fixtureUuid(FIXTURE, 0x204), enabled: true, dueIsoMicro: `${isoBaseSec}.000300Z` },
		];

		for (const item of dueByOrg) {
			const ref = getOrgRef(item.orgId);
			await withFixtureTenant(item.orgId, async (tx) => {
				await tx
					.insert(clinicSettingsV2)
					.values({
						organizationId: item.orgId,
						scopeType: "org",
						scopeId: item.orgId,
						settingKey: "autopilot.general.master_enabled",
						valueJson: item.enabled,
					})
					.onConflictDoUpdate({
						target: [
							clinicSettingsV2.organizationId,
							clinicSettingsV2.scopeType,
							clinicSettingsV2.scopeId,
							clinicSettingsV2.settingKey,
						],
						set: { valueJson: item.enabled },
					});

				await tx.execute(sql`
					INSERT INTO communication_tasks (
						id, organization_id, clinic_id, patient_id, assigned_role,
						channel, intent, status, priority, due_at, title, body
					) VALUES (
						${item.taskId}::uuid,
						${item.orgId}::uuid,
						${ref.clinicId}::uuid,
						${ref.patientId}::uuid,
						'reception',
						'sms',
						'post_visit_instruction',
						'scheduled',
						'normal',
						${item.dueIsoMicro}::timestamptz,
						'Контроль состояния',
						'Напоминаем о контрольном визите.'
					)
				`);
			});
		}

		try {
			// Guard ceiling: maxScannedOrgs=2 stops after page 1 (both disabled) without reaching active clinics.
			const cappedPass = await dispatchDueCareTasks(now, {
				maxOrgs: 2,
				maxTasks: 1,
				maxScannedOrgs: 2,
			});
			assert.deepEqual(cappedPass.problems, []);
			assert.equal(cappedPass.queued, 0);
			assert.equal(cappedPass.scannedOrgs, 2);
			assert.equal(cappedPass.scanLimitReached, true);

			// Full keyset sweep with maxOrgs=2 must cross the microsecond tie boundary and queue ORG_TIE_ACTIVE first.
			const pass1 = await dispatchDueCareTasks(now, {
				maxOrgs: 2,
				maxTasks: 1,
				maxScannedOrgs: 10,
			});
			assert.deepEqual(pass1.problems, []);
			assert.equal(pass1.queued, 1);
			assert.equal(pass1.scanLimitReached, false);
			assert.ok(pass1.scannedOrgs >= 3, `Expected pass1 to scan past disabled page 1, got ${pass1.scannedOrgs}`);

			// Second pass must cross .000200Z -> .000300Z (same JS millisecond!) and queue ORG_ACTIVE_4 without skipping or looping.
			const pass2 = await dispatchDueCareTasks(now, {
				maxOrgs: 2,
				maxTasks: 1,
				maxScannedOrgs: 10,
			});
			assert.deepEqual(pass2.problems, []);
			assert.equal(pass2.queued, 1);

			const statuses = new Map<string, string>();
			for (const item of dueByOrg) {
				const row = await withFixtureTenant(item.orgId, async (tx) => {
					const [task] = await tx
						.select({ status: communicationTasks.status })
						.from(communicationTasks)
						.where(eq(communicationTasks.id, item.taskId));
					return task;
				});
				statuses.set(item.orgId, row?.status ?? "missing");
			}

			assert.equal(statuses.get(ORG_DIS_1), "scheduled");
			assert.equal(statuses.get(ORG_DIS_2), "scheduled");
			assert.equal(statuses.get(ORG_TIE_ACTIVE), "queued");
			assert.equal(statuses.get(ORG_ACTIVE_4), "queued");
		} finally {
			for (const item of dueByOrg) {
				await withFixtureTenant(item.orgId, async (tx) => {
					await tx.delete(communicationOutbox).where(eq(communicationOutbox.taskId, item.taskId));
					await tx.delete(communicationTasks).where(eq(communicationTasks.id, item.taskId));
					await tx
						.delete(clinicSettingsV2)
						.where(
							and(
								eq(clinicSettingsV2.organizationId, item.orgId),
								eq(clinicSettingsV2.settingKey, "autopilot.general.master_enabled"),
							),
						);
				});
			}
		}
	});

	test("2. outboxQueueProcessor stale recovery and batch claim serve oldest org first with organization_id ASC tie-break", async () => {
		assert.equal(dbAvailable, true, "PG18 is required for Batch 307 fairness tests");
		assert.ok(ORG_SMALL_UUID < ORG_LARGE_UUID);

		const staleAnchor = await computeEarliestAnchor(() =>
			withCrossTenantInfra(async (tx) => {
				const rows = await tx
					.select({ minAge: sql<Date | string | null>`MIN(COALESCE(${egiszOutbox.lockedAt}, ${egiszOutbox.updatedAt}))` })
					.from(egiszOutbox)
					.where(
						and(
							eq(egiszOutbox.status, "sending"),
							sql`${egiszOutbox.remdTransactionId} IS NULL`,
						),
					);
				return rows[0]?.minAge ?? null;
			}),
		);
		const claimAnchor = await computeEarliestAnchor(() =>
			withCrossTenantInfra(async (tx) => {
				const rows = await tx
					.select({ minDue: sql<Date | string | null>`MIN(COALESCE(${egiszOutbox.nextAttemptAt}, ${egiszOutbox.createdAt}))` })
					.from(egiszOutbox)
					.where(inArray(egiszOutbox.status, ["queued", "ready_for_dispatch", "failed"]));
				return rows[0]?.minDue ?? null;
			}),
		);

		const smallRef = getOrgRef(ORG_SMALL_UUID);
		const largeRef = getOrgRef(ORG_LARGE_UUID);
		const staleSmallId = fixtureUuid(FIXTURE, 0x301);
		const staleLargeId = fixtureUuid(FIXTURE, 0x302);
		const claimSmallId = fixtureUuid(FIXTURE, 0x303);
		const claimLargeId = fixtureUuid(FIXTURE, 0x304);

		const insertOutbox = async (
			ref: SeededClinicalOrg,
			values: {
				readonly id: string;
				readonly status: "sending" | "ready_for_dispatch";
				readonly lockedAt: Date | null;
				readonly nextAttemptAt: Date;
				readonly updatedAt: Date;
				readonly dedupeKey: string;
			},
		) => {
			await withFixtureTenant(ref.orgId, async (tx) => {
				await tx.insert(egiszOutbox).values({
					id: values.id,
					organizationId: ref.orgId,
					visitId: ref.visitId,
					patientId: ref.patientId,
					doctorId: ref.doctorId,
					docTypeNsiCode: "108",
					status: values.status,
					payloadXml: `<ClinicalDocument>${values.dedupeKey}</ClinicalDocument>`,
					payloadHashSha256: "a".repeat(64),
					doctorSignaturePkcs7: "MIIFakeSig==",
					doctorCertSerial: "CERT-307",
					doctorCertSubject: "CN=Test",
					doctorSignedAt: values.updatedAt,
					attempts: 0,
					maxAttempts: 5,
					scheduledAt: values.nextAttemptAt,
					nextAttemptAt: values.nextAttemptAt,
					lockedAt: values.lockedAt,
					remdTransactionId: null,
					dedupeKey: values.dedupeKey,
					createdAt: values.updatedAt,
					updatedAt: values.updatedAt,
				});
			});
		};

		const dispatcher = new EgiszOutboxDispatcher(createMockStatusClient("B307"));
		dispatcher.resolveClientForOrg = async () => dispatcher.getClient();

		try {
			// 2a. Stale lock recovery: ORG_LARGE has OLDER lockedAt, ORG_SMALL has newer lockedAt.
			await insertOutbox(smallRef, {
				id: staleSmallId,
				status: "sending",
				lockedAt: new Date(staleAnchor.getTime() + 60_000),
				nextAttemptAt: new Date(Date.now() + 86_400_000),
				updatedAt: new Date(staleAnchor.getTime() + 60_000),
				dedupeKey: "b307-stale-small",
			});
			await insertOutbox(largeRef, {
				id: staleLargeId,
				status: "sending",
				lockedAt: staleAnchor,
				nextAttemptAt: new Date(Date.now() + 86_400_000),
				updatedAt: staleAnchor,
				dedupeKey: "b307-stale-large",
			});

			await dispatcher.processPendingQueue(undefined, 1, 1);

			const [staleLargeAfter] = await withFixtureTenant(ORG_LARGE_UUID, (tx) =>
				tx.select({ status: egiszOutbox.status, attempts: egiszOutbox.attempts }).from(egiszOutbox).where(eq(egiszOutbox.id, staleLargeId)),
			);
			const [staleSmallAfter] = await withFixtureTenant(ORG_SMALL_UUID, (tx) =>
				tx.select({ status: egiszOutbox.status, attempts: egiszOutbox.attempts }).from(egiszOutbox).where(eq(egiszOutbox.id, staleSmallId)),
			);
			assert.equal(staleLargeAfter?.status, "ready_for_dispatch");
			assert.equal(staleLargeAfter?.attempts, 1);
			assert.equal(staleSmallAfter?.status, "sending");
			assert.equal(staleSmallAfter?.attempts, 0);

			// 2b. Equal lockedAt tie-break -> smaller UUID wins maxOrgs=1.
			await withFixtureTenant(ORG_LARGE_UUID, (tx) =>
				tx
					.update(egiszOutbox)
					.set({ status: "sending", attempts: 0, lockedAt: staleAnchor, updatedAt: staleAnchor })
					.where(eq(egiszOutbox.id, staleLargeId)),
			);
			await withFixtureTenant(ORG_SMALL_UUID, (tx) =>
				tx
					.update(egiszOutbox)
					.set({ status: "sending", attempts: 0, lockedAt: staleAnchor, updatedAt: staleAnchor })
					.where(eq(egiszOutbox.id, staleSmallId)),
			);
			await dispatcher.processPendingQueue(undefined, 1, 1);
			const [tieSmallStale] = await withFixtureTenant(ORG_SMALL_UUID, (tx) =>
				tx.select({ status: egiszOutbox.status }).from(egiszOutbox).where(eq(egiszOutbox.id, staleSmallId)),
			);
			const [tieLargeStale] = await withFixtureTenant(ORG_LARGE_UUID, (tx) =>
				tx.select({ status: egiszOutbox.status }).from(egiszOutbox).where(eq(egiszOutbox.id, staleLargeId)),
			);
			assert.equal(tieSmallStale?.status, "ready_for_dispatch");
			assert.equal(tieLargeStale?.status, "sending");

			// 2c. Claim queue: ORG_LARGE has OLDER nextAttemptAt than ORG_SMALL.
			await insertOutbox(smallRef, {
				id: claimSmallId,
				status: "ready_for_dispatch",
				lockedAt: null,
				nextAttemptAt: new Date(claimAnchor.getTime() + 60_000),
				updatedAt: claimAnchor,
				dedupeKey: "b307-claim-small",
			});
			await insertOutbox(largeRef, {
				id: claimLargeId,
				status: "ready_for_dispatch",
				lockedAt: null,
				nextAttemptAt: claimAnchor,
				updatedAt: claimAnchor,
				dedupeKey: "b307-claim-large",
			});

			const claimRes = await dispatcher.processPendingQueue(undefined, 1, 1);
			assert.equal(claimRes.processedCount, 1);
			assert.equal(claimRes.results[0]?.outboxId, claimLargeId);

			const [claimSmallAfter] = await withFixtureTenant(ORG_SMALL_UUID, (tx) =>
				tx.select({ status: egiszOutbox.status }).from(egiszOutbox).where(eq(egiszOutbox.id, claimSmallId)),
			);
			assert.equal(claimSmallAfter?.status, "ready_for_dispatch");
		} finally {
			await withFixtureTenant(ORG_SMALL_UUID, (tx) =>
				tx.delete(egiszOutbox).where(inArray(egiszOutbox.id, [staleSmallId, claimSmallId])),
			);
			await withFixtureTenant(ORG_LARGE_UUID, (tx) =>
				tx.delete(egiszOutbox).where(inArray(egiszOutbox.id, [staleLargeId, claimLargeId])),
			);
		}
	});

	test("3. statusSyncer serves oldest org first for egisz_outbox and egisz_logs and ignores NULL transaction IDs", async () => {
		assert.equal(dbAvailable, true, "PG18 is required for Batch 307 fairness tests");
		assert.ok(ORG_SMALL_UUID < ORG_LARGE_UUID);

		const outboxAnchor = await computeEarliestAnchor(() =>
			withCrossTenantInfra(async (tx) => {
				const rows = await tx
					.select({ minUpd: sql<Date | string | null>`MIN(${egiszOutbox.updatedAt})` })
					.from(egiszOutbox)
					.where(and(eq(egiszOutbox.status, "sending"), isNotNull(egiszOutbox.remdTransactionId)));
				return rows[0]?.minUpd ?? null;
			}),
		);
		const logsAnchor = await computeEarliestAnchor(() =>
			withCrossTenantInfra(async (tx) => {
				const rows = await tx
					.select({ minCreated: sql<Date | string | null>`MIN(${egiszLogs.createdAt})` })
					.from(egiszLogs)
					.where(and(eq(egiszLogs.status, "Sent"), isNotNull(egiszLogs.transactionId)));
				return rows[0]?.minCreated ?? null;
			}),
		);

		const nullRef = getOrgRef(ORG_NULL_TX);
		const smallRef = getOrgRef(ORG_SMALL_UUID);
		const largeRef = getOrgRef(ORG_LARGE_UUID);

		const nullOutboxId = fixtureUuid(FIXTURE, 0x401);
		const smallOutboxId = fixtureUuid(FIXTURE, 0x402);
		const largeOutboxId = fixtureUuid(FIXTURE, 0x403);
		const nullLogId = fixtureUuid(FIXTURE, 0x404);
		const smallLogId = fixtureUuid(FIXTURE, 0x405);
		const largeLogId = fixtureUuid(FIXTURE, 0x406);

		const seedSending = async (ref: SeededClinicalOrg, id: string, txId: string | null, updatedAt: Date) => {
			await withFixtureTenant(ref.orgId, async (tx) => {
				await tx.insert(egiszOutbox).values({
					id,
					organizationId: ref.orgId,
					visitId: ref.visitId,
					patientId: ref.patientId,
					doctorId: ref.doctorId,
					docTypeNsiCode: "108",
					status: "sending",
					payloadXml: `<ClinicalDocument>${id}</ClinicalDocument>`,
					payloadHashSha256: "b".repeat(64),
					doctorSignaturePkcs7: "MIIFakeSig==",
					doctorCertSerial: "CERT-307",
					doctorCertSubject: "CN=Test",
					doctorSignedAt: updatedAt,
					remdTransactionId: txId,
					dedupeKey: `b307-sync-${id}`,
					createdAt: updatedAt,
					updatedAt,
				});
			});
		};

		const seedSentLog = async (ref: SeededClinicalOrg, id: string, txId: string | null, createdAt: Date) => {
			await withFixtureTenant(ref.orgId, async (tx) => {
				await tx.insert(egiszLogs).values({
					id,
					organizationId: ref.orgId,
					patientId: ref.patientId,
					// Use dedicated logVisitId so step 1 (egisz_outbox sync) does not side-effect step 2's egisz_logs row.
					visitId: ref.logVisitId,
					status: "Sent",
					transactionId: txId,
					createdAt,
				});
			});
		};

		try {
			await seedSending(nullRef, nullOutboxId, null, new Date(outboxAnchor.getTime() - 60_000));
			await seedSending(smallRef, smallOutboxId, "TX-SMALL-307", new Date(outboxAnchor.getTime() + 60_000));
			await seedSending(largeRef, largeOutboxId, "TX-LARGE-307", outboxAnchor);

			await seedSentLog(nullRef, nullLogId, null, new Date(logsAnchor.getTime() - 60_000));
			await seedSentLog(smallRef, smallLogId, "LOG-SMALL-307", new Date(logsAnchor.getTime() + 60_000));
			await seedSentLog(largeRef, largeLogId, "LOG-LARGE-307", logsAnchor);

			const updated = await syncPendingStatuses(
				async (orgId) => createMockStatusClient(orgId.slice(0, 6)),
				undefined,
				{ maxOrgs: 1, limit: 1 },
			);
			assert.equal(updated, 2);

			const [largeOutboxAfter] = await withFixtureTenant(ORG_LARGE_UUID, (tx) =>
				tx.select({ status: egiszOutbox.status }).from(egiszOutbox).where(eq(egiszOutbox.id, largeOutboxId)),
			);
			const [smallOutboxAfter] = await withFixtureTenant(ORG_SMALL_UUID, (tx) =>
				tx.select({ status: egiszOutbox.status }).from(egiszOutbox).where(eq(egiszOutbox.id, smallOutboxId)),
			);
			const [largeLogAfter] = await withFixtureTenant(ORG_LARGE_UUID, (tx) =>
				tx.select({ status: egiszLogs.status }).from(egiszLogs).where(eq(egiszLogs.id, largeLogId)),
			);
			const [smallLogAfter] = await withFixtureTenant(ORG_SMALL_UUID, (tx) =>
				tx.select({ status: egiszLogs.status }).from(egiszLogs).where(eq(egiszLogs.id, smallLogId)),
			);

			assert.equal(largeOutboxAfter?.status, "registered_in_remd");
			assert.equal(smallOutboxAfter?.status, "sending");
			assert.equal(largeLogAfter?.status, "Accepted");
			assert.equal(smallLogAfter?.status, "Sent");
		} finally {
			await withFixtureTenant(ORG_NULL_TX, async (tx) => {
				await tx.delete(egiszOutbox).where(eq(egiszOutbox.id, nullOutboxId));
				await tx.delete(egiszLogs).where(eq(egiszLogs.id, nullLogId));
			});
			await withFixtureTenant(ORG_SMALL_UUID, async (tx) => {
				await tx.delete(egiszOutbox).where(eq(egiszOutbox.id, smallOutboxId));
				await tx.delete(egiszLogs).where(eq(egiszLogs.id, smallLogId));
			});
			await withFixtureTenant(ORG_LARGE_UUID, async (tx) => {
				await tx.delete(egiszOutbox).where(eq(egiszOutbox.id, largeOutboxId));
				await tx.delete(egiszLogs).where(eq(egiszLogs.id, largeLogId));
			});
		}
	});

	test("4. ephemeralRecordsRetentionService serves oldest expired org across all 4 tables, honoring staffSessions.revokedAt < expiresAt", async () => {
		assert.equal(dbAvailable, true, "PG18 is required for Batch 307 fairness tests");
		assert.ok(ORG_SMALL_UUID < ORG_LARGE_UUID);

		const now = new Date();
		const smallRef = getOrgRef(ORG_SMALL_UUID);
		const largeRef = getOrgRef(ORG_LARGE_UUID);

		const globalAnchor = await computeEarliestAnchor(() =>
			withCrossTenantInfra(async (tx) => {
				const res = await tx.execute<{ min_ts: string | null }>(sql`
					SELECT LEAST(
						(SELECT MIN(expires_at) FROM portal_otp_codes),
						(SELECT MIN(expires_at) FROM portal_revoked_tokens),
						(SELECT MIN(expires_at) FROM schedule_slot_leases),
						(SELECT MIN(LEAST(expires_at, COALESCE(revoked_at, expires_at))) FROM staff_sessions)
					)::text AS min_ts
				`);
				return res.rows[0]?.min_ts ?? null;
			}),
		);
		const olderTs = new Date(globalAnchor.getTime() - 2 * 3600_000);
		const newerTs = new Date(globalAnchor.getTime() - 1 * 3600_000);

		const otpSmall = fixtureUuid(FIXTURE, 0x501);
		const otpLarge = fixtureUuid(FIXTURE, 0x502);
		const revSmall = fixtureUuid(FIXTURE, 0x503);
		const revLarge = fixtureUuid(FIXTURE, 0x504);
		const leaseSmall = fixtureUuid(FIXTURE, 0x505);
		const leaseLarge = fixtureUuid(FIXTURE, 0x506);
		const sessSmall = fixtureUuid(FIXTURE, 0x507);
		const sessLarge = fixtureUuid(FIXTURE, 0x508);

		try {
			// 4a. portal_otp_codes
			await withFixtureTenant(ORG_SMALL_UUID, (tx) =>
				tx.insert(portalOtpCodes).values({
					id: otpSmall,
					organizationId: ORG_SMALL_UUID,
					patientId: smallRef.patientId,
					phone: "79163070001",
					codeHash: syntheticOtpHash,
					channel: "sms",
					deliveryStatus: "sent",
					expiresAt: newerTs,
				}),
			);
			await withFixtureTenant(ORG_LARGE_UUID, (tx) =>
				tx.insert(portalOtpCodes).values({
					id: otpLarge,
					organizationId: ORG_LARGE_UUID,
					patientId: largeRef.patientId,
					phone: "79163070002",
					codeHash: syntheticOtpHash,
					channel: "sms",
					deliveryStatus: "sent",
					expiresAt: olderTs,
				}),
			);
			const rOtp = await runEphemeralRecordsRetentionBatch({ now, maxOrgs: 1, batchSize: 10 });
			assert.equal(rOtp.deletedPortalOtpCodes, 1);
			const [otpSmallLeft] = await withFixtureTenant(ORG_SMALL_UUID, (tx) =>
				tx.select({ id: portalOtpCodes.id }).from(portalOtpCodes).where(eq(portalOtpCodes.id, otpSmall)),
			);
			assert.ok(otpSmallLeft, "Newer OTP org must remain untouched under maxOrgs=1");
			await withFixtureTenant(ORG_SMALL_UUID, (tx) => tx.delete(portalOtpCodes).where(eq(portalOtpCodes.id, otpSmall)));

			// 4b. portal_revoked_tokens
			await withFixtureTenant(ORG_SMALL_UUID, (tx) =>
				tx.insert(portalRevokedTokens).values({
					id: revSmall,
					organizationId: ORG_SMALL_UUID,
					patientId: smallRef.patientId,
					tokenHash: "b307-rev-small",
					expiresAt: newerTs,
				}),
			);
			await withFixtureTenant(ORG_LARGE_UUID, (tx) =>
				tx.insert(portalRevokedTokens).values({
					id: revLarge,
					organizationId: ORG_LARGE_UUID,
					patientId: largeRef.patientId,
					tokenHash: "b307-rev-large",
					expiresAt: olderTs,
				}),
			);
			const rRev = await runEphemeralRecordsRetentionBatch({ now, maxOrgs: 1, batchSize: 10 });
			assert.equal(rRev.deletedPortalRevokedTokens, 1);
			const [revSmallLeft] = await withFixtureTenant(ORG_SMALL_UUID, (tx) =>
				tx.select({ id: portalRevokedTokens.id }).from(portalRevokedTokens).where(eq(portalRevokedTokens.id, revSmall)),
			);
			assert.ok(revSmallLeft, "Newer revoked-token org must remain untouched under maxOrgs=1");
			await withFixtureTenant(ORG_SMALL_UUID, (tx) => tx.delete(portalRevokedTokens).where(eq(portalRevokedTokens.id, revSmall)));

			// 4c. schedule_slot_leases
			await withFixtureTenant(ORG_SMALL_UUID, (tx) =>
				tx.insert(scheduleSlotLeases).values({
					id: leaseSmall,
					organizationId: ORG_SMALL_UUID,
					chairId: smallRef.chairId,
					doctorUserId: smallRef.doctorId,
					startsAt: newerTs,
					endsAt: new Date(newerTs.getTime() + 1800_000),
					leaseToken: "b307-lease-small",
					holderSessionId: "sess-small",
					expiresAt: newerTs,
				}),
			);
			await withFixtureTenant(ORG_LARGE_UUID, (tx) =>
				tx.insert(scheduleSlotLeases).values({
					id: leaseLarge,
					organizationId: ORG_LARGE_UUID,
					chairId: largeRef.chairId,
					doctorUserId: largeRef.doctorId,
					startsAt: olderTs,
					endsAt: new Date(olderTs.getTime() + 1800_000),
					leaseToken: "b307-lease-large",
					holderSessionId: "sess-large",
					expiresAt: olderTs,
				}),
			);
			const rLease = await runEphemeralRecordsRetentionBatch({ now, maxOrgs: 1, batchSize: 10 });
			assert.equal(rLease.deletedScheduleSlotLeases, 1);
			const [leaseSmallLeft] = await withFixtureTenant(ORG_SMALL_UUID, (tx) =>
				tx.select({ id: scheduleSlotLeases.id }).from(scheduleSlotLeases).where(eq(scheduleSlotLeases.id, leaseSmall)),
			);
			assert.ok(leaseSmallLeft, "Newer slot-lease org must remain untouched under maxOrgs=1");
			await withFixtureTenant(ORG_SMALL_UUID, (tx) => tx.delete(scheduleSlotLeases).where(eq(scheduleSlotLeases.id, leaseSmall)));

			// 4d. staff_sessions: ORG_LARGE has FUTURE expiresAt but VERY OLD revokedAt (< newerTs).
			await withFixtureTenant(ORG_SMALL_UUID, (tx) =>
				tx.insert(staffSessions).values({
					id: sessSmall,
					organizationId: ORG_SMALL_UUID,
					userId: smallRef.doctorId,
					sessionKey: "b307-sess-small",
					tokenHash: "b307-sess-hash-small",
					expiresAt: newerTs,
					revokedAt: null,
				}),
			);
			await withFixtureTenant(ORG_LARGE_UUID, (tx) =>
				tx.insert(staffSessions).values({
					id: sessLarge,
					organizationId: ORG_LARGE_UUID,
					userId: largeRef.doctorId,
					sessionKey: "b307-sess-large",
					tokenHash: "b307-sess-hash-large",
					expiresAt: new Date(now.getTime() + 10 * 86_400_000),
					revokedAt: olderTs,
				}),
			);
			const rSess = await runEphemeralRecordsRetentionBatch({ now, maxOrgs: 1, batchSize: 10 });
			assert.equal(rSess.deletedStaffSessions, 1);
			const [sessSmallLeft] = await withFixtureTenant(ORG_SMALL_UUID, (tx) =>
				tx.select({ id: staffSessions.id }).from(staffSessions).where(eq(staffSessions.id, sessSmall)),
			);
			const [sessLargeLeft] = await withFixtureTenant(ORG_LARGE_UUID, (tx) =>
				tx.select({ id: staffSessions.id }).from(staffSessions).where(eq(staffSessions.id, sessLarge)),
			);
			assert.equal(sessLargeLeft, undefined, "Old revokedAt session MUST win even when expiresAt is in the future");
			assert.ok(sessSmallLeft, "Newer expired session org must remain untouched under maxOrgs=1");
			await withFixtureTenant(ORG_SMALL_UUID, (tx) => tx.delete(staffSessions).where(eq(staffSessions.id, sessSmall)));

			// 4e. Cross-table fairness: newer OTP in ORG_SMALL must NOT starve older staff_sessions in ORG_LARGE.
			await withFixtureTenant(ORG_SMALL_UUID, (tx) =>
				tx.insert(portalOtpCodes).values({
					id: otpSmall,
					organizationId: ORG_SMALL_UUID,
					patientId: smallRef.patientId,
					phone: "79163070001",
					codeHash: syntheticOtpHash,
					channel: "sms",
					deliveryStatus: "sent",
					expiresAt: newerTs,
				}),
			);
			await withFixtureTenant(ORG_LARGE_UUID, (tx) =>
				tx.insert(staffSessions).values({
					id: sessLarge,
					organizationId: ORG_LARGE_UUID,
					userId: largeRef.doctorId,
					sessionKey: "b307-sess-cross",
					tokenHash: "b307-sess-hash-cross",
					expiresAt: olderTs,
					revokedAt: null,
				}),
			);
			const rCross = await runEphemeralRecordsRetentionBatch({ now, maxOrgs: 1, batchSize: 10 });
			assert.equal(rCross.deletedStaffSessions, 1);
			assert.equal(rCross.deletedPortalOtpCodes, 0);
		} finally {
			await withFixtureTenant(ORG_SMALL_UUID, async (tx) => {
				await tx.delete(portalOtpCodes).where(eq(portalOtpCodes.id, otpSmall));
				await tx.delete(portalRevokedTokens).where(eq(portalRevokedTokens.id, revSmall));
				await tx.delete(scheduleSlotLeases).where(eq(scheduleSlotLeases.id, leaseSmall));
				await tx.delete(staffSessions).where(eq(staffSessions.id, sessSmall));
			});
			await withFixtureTenant(ORG_LARGE_UUID, async (tx) => {
				await tx.delete(portalOtpCodes).where(eq(portalOtpCodes.id, otpLarge));
				await tx.delete(portalRevokedTokens).where(eq(portalRevokedTokens.id, revLarge));
				await tx.delete(scheduleSlotLeases).where(eq(scheduleSlotLeases.id, leaseLarge));
				await tx.delete(staffSessions).where(eq(staffSessions.id, sessLarge));
			});
		}
	});

	test("5. FORCE RLS under NOSUPERUSER NOBYPASSRLS isolates all 7 tables involved in Batch 307", async () => {
		assert.equal(dbAvailable, true, "PG18 is required for Batch 307 fairness tests");

		const selectTables = [
			"communication_tasks",
			"egisz_outbox",
			"egisz_logs",
			"portal_otp_codes",
			"portal_revoked_tokens",
			"schedule_slot_leases",
			"staff_sessions",
		] as const;

		const smallRef = getOrgRef(ORG_SMALL_UUID);
		const largeRef = getOrgRef(ORG_LARGE_UUID);
		const ts = new Date(Date.now() + 86_400_000);
		const idsA = {
			task: fixtureUuid(FIXTURE, 0x611),
			outbox: fixtureUuid(FIXTURE, 0x612),
			log: fixtureUuid(FIXTURE, 0x613),
			otp: fixtureUuid(FIXTURE, 0x614),
			revoked: fixtureUuid(FIXTURE, 0x615),
			lease: fixtureUuid(FIXTURE, 0x616),
			session: fixtureUuid(FIXTURE, 0x617),
		};
		const idsB = {
			task: fixtureUuid(FIXTURE, 0x621),
			outbox: fixtureUuid(FIXTURE, 0x622),
			log: fixtureUuid(FIXTURE, 0x623),
			otp: fixtureUuid(FIXTURE, 0x624),
			revoked: fixtureUuid(FIXTURE, 0x625),
			lease: fixtureUuid(FIXTURE, 0x626),
			session: fixtureUuid(FIXTURE, 0x627),
		};

		const seedSeven = async (ref: SeededClinicalOrg, ids: typeof idsA, tag: string) => {
			await withFixtureTenant(ref.orgId, async (tx) => {
				await tx.insert(communicationTasks).values({
					id: ids.task,
					organizationId: ref.orgId,
					clinicId: ref.clinicId,
					patientId: ref.patientId,
					assignedRole: "reception",
					channel: "sms",
					intent: "post_visit_instruction",
					status: "scheduled",
					priority: "normal",
					dueAt: ts,
					title: "RLS check",
					body: "RLS check",
				});
				await tx.insert(egiszOutbox).values({
					id: ids.outbox,
					organizationId: ref.orgId,
					visitId: ref.visitId,
					patientId: ref.patientId,
					doctorId: ref.doctorId,
					docTypeNsiCode: "108",
					status: "ready_for_dispatch",
					payloadXml: "<ClinicalDocument/>",
					payloadHashSha256: "c".repeat(64),
					doctorSignaturePkcs7: "MIIFake==",
					doctorCertSerial: "CERT",
					doctorCertSubject: "CN=RLS",
					doctorSignedAt: ts,
					dedupeKey: `b307-rls-${tag}`,
				});
				await tx.insert(egiszLogs).values({
					id: ids.log,
					organizationId: ref.orgId,
					patientId: ref.patientId,
					visitId: ref.visitId,
					status: "Sent",
					transactionId: `TX-RLS-${tag}`,
				});
				await tx.insert(portalOtpCodes).values({
					id: ids.otp,
					organizationId: ref.orgId,
					patientId: ref.patientId,
					phone: "79163070099",
					codeHash: syntheticOtpHash,
					channel: "sms",
					deliveryStatus: "sent",
					expiresAt: ts,
				});
				await tx.insert(portalRevokedTokens).values({
					id: ids.revoked,
					organizationId: ref.orgId,
					patientId: ref.patientId,
					tokenHash: `b307-rls-rev-${tag}`,
					expiresAt: ts,
				});
				await tx.insert(scheduleSlotLeases).values({
					id: ids.lease,
					organizationId: ref.orgId,
					chairId: ref.chairId,
					doctorUserId: ref.doctorId,
					startsAt: ts,
					endsAt: new Date(ts.getTime() + 1800_000),
					leaseToken: `b307-rls-lease-${tag}`,
					holderSessionId: `sess-rls-${tag}`,
					expiresAt: ts,
				});
				await tx.insert(staffSessions).values({
					id: ids.session,
					organizationId: ref.orgId,
					userId: ref.doctorId,
					sessionKey: `b307-rls-sess-${tag}`,
					tokenHash: `b307-rls-sess-hash-${tag}`,
					expiresAt: ts,
				});
			});
		};

		const cleanupSeven = async (orgId: string, ids: typeof idsA) => {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.delete(communicationTasks).where(eq(communicationTasks.id, ids.task));
				await tx.delete(egiszOutbox).where(eq(egiszOutbox.id, ids.outbox));
				await tx.delete(egiszLogs).where(eq(egiszLogs.id, ids.log));
				await tx.delete(portalOtpCodes).where(eq(portalOtpCodes.id, ids.otp));
				await tx.delete(portalRevokedTokens).where(eq(portalRevokedTokens.id, ids.revoked));
				await tx.delete(scheduleSlotLeases).where(eq(scheduleSlotLeases.id, ids.lease));
				await tx.delete(staffSessions).where(eq(staffSessions.id, ids.session));
			});
		};

		await seedSeven(smallRef, idsA, "small");
		await seedSeven(largeRef, idsB, "large");

		try {
			const isolated = await withTxLocalRlsTesterRole(
				{ tenantId: ORG_SMALL_UUID, selectTables },
				async (tx) => {
					const role = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
						sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
					);
					assert.deepEqual(role.rows[0], { rolsuper: false, rolbypassrls: false });

					const [tRows, oRows, lRows, otpRows, rRows, lsRows, sRows] = [
						await tx.select({ id: communicationTasks.id }).from(communicationTasks).where(or(eq(communicationTasks.id, idsA.task), eq(communicationTasks.id, idsB.task))),
						await tx.select({ id: egiszOutbox.id }).from(egiszOutbox).where(or(eq(egiszOutbox.id, idsA.outbox), eq(egiszOutbox.id, idsB.outbox))),
						await tx.select({ id: egiszLogs.id }).from(egiszLogs).where(or(eq(egiszLogs.id, idsA.log), eq(egiszLogs.id, idsB.log))),
						await tx.select({ id: portalOtpCodes.id }).from(portalOtpCodes).where(or(eq(portalOtpCodes.id, idsA.otp), eq(portalOtpCodes.id, idsB.otp))),
						await tx.select({ id: portalRevokedTokens.id }).from(portalRevokedTokens).where(or(eq(portalRevokedTokens.id, idsA.revoked), eq(portalRevokedTokens.id, idsB.revoked))),
						await tx.select({ id: scheduleSlotLeases.id }).from(scheduleSlotLeases).where(or(eq(scheduleSlotLeases.id, idsA.lease), eq(scheduleSlotLeases.id, idsB.lease))),
						await tx.select({ id: staffSessions.id }).from(staffSessions).where(or(eq(staffSessions.id, idsA.session), eq(staffSessions.id, idsB.session))),
					];
					return {
						task: tRows.map((r) => r.id),
						outbox: oRows.map((r) => r.id),
						log: lRows.map((r) => r.id),
						otp: otpRows.map((r) => r.id),
						revoked: rRows.map((r) => r.id),
						lease: lsRows.map((r) => r.id),
						session: sRows.map((r) => r.id),
					};
				},
			);
			assert.deepEqual(isolated, {
				task: [idsA.task],
				outbox: [idsA.outbox],
				log: [idsA.log],
				otp: [idsA.otp],
				revoked: [idsA.revoked],
				lease: [idsA.lease],
				session: [idsA.session],
			});
		} finally {
			await cleanupSeven(ORG_SMALL_UUID, idsA);
			await cleanupSeven(ORG_LARGE_UUID, idsB);
		}
	});
});
