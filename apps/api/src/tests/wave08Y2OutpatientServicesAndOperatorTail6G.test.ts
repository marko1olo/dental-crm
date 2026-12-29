import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	autoclaveImportBatches,
	clinics,
	communicationEvents,
	organizations,
	outpatientVerifications,
	patients,
	periodontogramSites,
	periodontogramTeeth,
	portalBudgetTokens,
	sterilizationLogs,
	toothStates,
	users,
	visits,
} from "../db/schema.js";
import { registerCommunicationRoutes } from "../routes/communications.js";
import { createZipArchiveAsync } from "../routes/mobileOta.js";
import { registerOutpatientRoutes } from "../routes/outpatient.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { BotOutboundDelivery } from "../services/bots/omnichannel/botOutboundDelivery.js";
import { PortalBudgetService } from "../services/budget/budgetSigningService.js";
import {
	batchUpsertSites,
	batchUpsertTeeth,
	createDraftWithInitialTeeth,
	upsertPatientFullPeriodontogram,
} from "../services/periodontogram/periodontogramMutationService.js";
import { resolveExistingPerioUserId } from "../services/periodontogram/periodontogramDemoHelper.js";
import {
	createSessionToken,
	validateSessionToken,
} from "../services/portalBudget/budgetTokenManager.js";
import {
	computeDocumentHash,
	createSignatureRecord,
	validateSignaturePng,
} from "../services/portalBudget/pepSignatureEngine.js";
import { generateLod1Mesh } from "../services/scanner/scannerLodGenerator.js";
import { parseMetadataContent } from "../services/scanner/scannerMetadataParsers.js";
import { extractScanFilesFromZipAsync } from "../services/scanner/scannerZipExtractor.js";
import { UniversalScannerHub } from "../services/scanner/universalScannerHub.js";
import {
	importAutoclaveLogBatch,
	parseAutoclaveLogContent,
} from "../services/sterilization/autoclaveLogParser.js";
import { wsBroker } from "../services/websocketBroker.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const NS = "wave08Y2OutpatientServicesAndOperatorTail6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const CLINIC_B = fixtureUuid(NS, 4);
const USER_DOC_A = fixtureUuid(NS, 10);
const USER_NAMELESS_A = fixtureUuid(NS, 11);
const USER_NO_CLAIM_NAME_A = fixtureUuid(NS, 12);
const USER_DOC_B = fixtureUuid(NS, 13);
const PATIENT_HOMONYM_1 = fixtureUuid(NS, 20);
const PATIENT_HOMONYM_2 = fixtureUuid(NS, 21);
const PATIENT_B = fixtureUuid(NS, 22);
const VISIT_A1 = fixtureUuid(NS, 30);
const VISIT_A2 = fixtureUuid(NS, 31);
const VISIT_A_OTHER_PATIENT = fixtureUuid(NS, 32);
const VERIF_A1 = fixtureUuid(NS, 40);
const VERIF_A2 = fixtureUuid(NS, 41);
const CHAT_ID = fixtureUuid(NS, 50);

const VALID_PNG_DATA_URL =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("Wave 08Y-2: Outpatient, Periodontogram, PortalBudget, Scanner, Sterilization & Operator Tails (PG18 6G)", () => {
	const originalEnv = { ...process.env };
	let app: FastifyInstance;
	let clinicTokenA = "";
	let clinicTokenB = "";
	let doctorAToken = "";
	let namelessAToken = "";
	let noClaimNameAToken = "";
	let doctorBToken = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_A, name: "08Y-2 Клиника А" });
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал Владивосток",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(users).values([
				{
					id: USER_DOC_A,
					organizationId: ORG_A,
					fullName: "Смирнов Алексей Олегович",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				},
				{
					id: USER_NAMELESS_A,
					organizationId: ORG_A,
					fullName: "   ",
					role: "admin",
					isActive: true,
				},
				{
					id: USER_NO_CLAIM_NAME_A,
					organizationId: ORG_A,
					fullName: "Реальный Оператор В.В.",
					role: "admin",
					isActive: true,
				},
			]);
			await tx.insert(patients).values([
				{
					id: PATIENT_HOMONYM_1,
					organizationId: ORG_A,
					fullName: "Иванов Сергей Петрович",
					phone: "+79001110001",
				},
				{
					id: PATIENT_HOMONYM_2,
					organizationId: ORG_A,
					fullName: "Иванов Андрей Викторович",
					phone: "+79001110002",
				},
			]);
			await tx.insert(visits).values([
				{
					id: VISIT_A1,
					organizationId: ORG_A,
					patientId: PATIENT_HOMONYM_1,
					status: "draft",
					complaint: "Боль в 16",
					diagnosis: "K02.1",
				},
				{
					id: VISIT_A2,
					organizationId: ORG_A,
					patientId: PATIENT_HOMONYM_1,
					status: "draft",
					complaint: "Осмотр",
					diagnosis: "Z01.2",
				},
				{
					id: VISIT_A_OTHER_PATIENT,
					organizationId: ORG_A,
					patientId: PATIENT_HOMONYM_2,
					status: "draft",
				},
			]);
			await tx.insert(outpatientVerifications).values([
				{
					id: VERIF_A1,
					organizationId: ORG_A,
					visitId: VISIT_A1,
					patientId: PATIENT_HOMONYM_1,
					doctorId: USER_DOC_A,
					status: "review",
					editableDeadline: new Date("2026-12-26T10:00:00.000Z"),
					submittedAt: new Date("2026-12-25T10:00:00.000Z"),
				},
				{
					id: VERIF_A2,
					organizationId: ORG_A,
					visitId: VISIT_A2,
					patientId: PATIENT_HOMONYM_1,
					doctorId: USER_DOC_A,
					status: "review",
					editableDeadline: new Date("2026-12-25T10:00:00.000Z"),
					submittedAt: new Date("2026-12-25T09:00:00.000Z"),
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_B, name: "08Y-2 Клиника Б" });
			await tx.insert(clinics).values({
				id: CLINIC_B,
				organizationId: ORG_B,
				name: "Филиал Москва",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: USER_DOC_B,
				organizationId: ORG_B,
				fullName: "Врач Б",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_B,
				organizationId: ORG_B,
				fullName: "Пациент Чужой Б",
			});
		});

		const secret = authTokenSecret();
		clinicTokenA = signToken({ organizationId: ORG_A, type: "clinic" }, secret, 3600);
		clinicTokenB = signToken({ organizationId: ORG_B, type: "clinic" }, secret, 3600);
		doctorAToken = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: USER_DOC_A,
					fullName: "Смирнов Алексей Олегович",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		namelessAToken = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: USER_NAMELESS_A, fullName: "   ", role: "admin" },
			})
		).staffToken;
		const noClaimSession = await issueStaffSession({
			organizationId: ORG_A,
			user: { id: USER_NO_CLAIM_NAME_A, fullName: "Реальный Оператор В.В.", role: "admin" },
		});
		// Simulate legacy staff JWT omitting fullName claim while sessionId is real in PG18
		noClaimNameAToken = signToken(
			{
				organizationId: ORG_A,
				userId: USER_NO_CLAIM_NAME_A,
				role: "admin",
				sessionId: noClaimSession.sessionId,
			},
			secret,
			3600,
		);
		doctorBToken = (
			await issueStaffSession({
				organizationId: ORG_B,
				user: {
					id: USER_DOC_B,
					fullName: "Врач Б",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;

		app = Fastify({ logger: false });
		await registerCommunicationRoutes(app);
		await registerOutpatientRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache();
		await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		process.env = { ...originalEnv };
		resetAuthSecretCacheForTests();
	});

	test("chatLockHandlers rejects clinic-only / blank-name identities and resolves real fullName from PG18 users", async () => {
		const clinicOnlyLock = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${CHAT_ID}/lock`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA },
			payload: { durationMinutes: 5 },
		});
		assert.equal(clinicOnlyLock.statusCode, 401, clinicOnlyLock.body);
		assert.equal(clinicOnlyLock.json<{ error: string }>().error, "OperatorIdentityRequired");

		const clinicOnlyHb = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${CHAT_ID}/heartbeat`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA },
			payload: { durationMinutes: 5 },
		});
		assert.equal(clinicOnlyHb.statusCode, 401, clinicOnlyHb.body);
		assert.equal(clinicOnlyHb.json<{ error: string }>().error, "OperatorIdentityRequired");

		const blankNameLock = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${CHAT_ID}/lock`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: namelessAToken,
			},
			payload: { durationMinutes: 5 },
		});
		assert.equal(blankNameLock.statusCode, 400, blankNameLock.body);
		assert.equal(blankNameLock.json<{ error: string }>().error, "OperatorNameRequired");

		const dbResolvedLock = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${CHAT_ID}/lock`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: noClaimNameAToken,
			},
			payload: { durationMinutes: 5 },
		});
		assert.equal(dbResolvedLock.statusCode, 200, dbResolvedLock.body);
		assert.equal(
			dbResolvedLock.json<{ lockedByAgent: string }>().lockedByAgent,
			"Реальный Оператор В.В.",
		);

		const dbResolvedHb = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${CHAT_ID}/heartbeat`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: noClaimNameAToken,
			},
			payload: { durationMinutes: 5 },
		});
		assert.equal(dbResolvedHb.statusCode, 200, dbResolvedHb.body);
		assert.equal(
			dbResolvedHb.json<{ lockedByAgent: string }>().lockedByAgent,
			"Реальный Оператор В.В.",
		);
	});

	test("BotOutboundDelivery emits operatorName=null (no phantom 'Оператор') and trims real names", async () => {
		const emittedPayloads: Array<Record<string, unknown>> = [];
		const origBroadcast = wsBroker.broadcastToOrganization.bind(wsBroker);
		wsBroker.broadcastToOrganization = (orgId, event) => {
			if (
				"type" in event &&
				event.type === "INBOX_NEW_MESSAGE" &&
				"payload" in event &&
				event.payload !== null &&
				typeof event.payload === "object"
			) {
				emittedPayloads.push(event.payload as Record<string, unknown>);
			}
			return origBroadcast(orgId, event);
		};
		try {
			await BotOutboundDelivery.sendOperatorMessage({
				channel: "telegram",
				organizationId: ORG_A,
				senderId: "tg-08y2-test-1",
				message: "Напоминание о записи завтра в 10:00",
			});
			await BotOutboundDelivery.sendOperatorMessage({
				channel: "telegram",
				organizationId: ORG_A,
				senderId: "tg-08y2-test-1",
				message: "Подтвердите визит",
				operatorName: "  Анна  ",
			});
		} finally {
			wsBroker.broadcastToOrganization = origBroadcast;
		}
		assert.equal(emittedPayloads.length, 2);
		assert.equal(emittedPayloads[0]?.operatorName, null);
		assert.equal(emittedPayloads[1]?.operatorName, "Анна");

		const saved = await withFixtureTenant(ORG_A, (tx) =>
			tx.select().from(communicationEvents).where(eq(communicationEvents.organizationId, ORG_A)),
		);
		assert.ok(saved.length >= 2);
	});

	test("outpatient: cursor validation, keyset pagination, BOLA isolation, trimmed rejectionReason, and escaped ILIKE", async () => {
		const badCursor = await app.inject({
			method: "GET",
			url: "/api/outpatient/verify?cursor=garbage-cursor",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: doctorAToken },
		});
		assert.equal(badCursor.statusCode, 400, badCursor.body);

		const page1Res = await app.inject({
			method: "GET",
			url: "/api/outpatient/verify?limit=1",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: doctorAToken },
		});
		assert.equal(page1Res.statusCode, 200, page1Res.body);
		const page1 = page1Res.json<{
			count: number;
			hasMore: boolean;
			nextCursor: string | null;
			queue: Array<{ id: string }>;
		}>();
		assert.equal(page1.count, 1);
		assert.equal(page1.hasMore, true);
		assert.ok(page1.nextCursor);
		assert.equal(page1.queue[0]?.id, VERIF_A1);

		const page2Res = await app.inject({
			method: "GET",
			url: `/api/outpatient/verify?limit=1&cursor=${encodeURIComponent(page1.nextCursor ?? "")}`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: doctorAToken },
		});
		assert.equal(page2Res.statusCode, 200, page2Res.body);
		const page2 = page2Res.json<{
			count: number;
			hasMore: boolean;
			nextCursor: string | null;
			queue: Array<{ id: string }>;
		}>();
		assert.equal(page2.count, 1);
		assert.equal(page2.hasMore, false);
		assert.equal(page2.nextCursor, null);
		assert.equal(page2.queue[0]?.id, VERIF_A2);

		const foreignQueue = await app.inject({
			method: "GET",
			url: "/api/outpatient/verify",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenB, [STAFF_TOKEN_HEADER]: doctorBToken },
		});
		assert.equal(foreignQueue.statusCode, 200, foreignQueue.body);
		assert.equal(foreignQueue.json<{ count: number }>().count, 0);

		const rejectRes = await app.inject({
			method: "PUT",
			url: `/api/outpatient/verify/${VERIF_A1}/status`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: doctorAToken,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { status: "rejected", rejectionReason: "  Не указан снимок  " },
		});
		assert.equal(rejectRes.statusCode, 200, rejectRes.body);
		assert.equal(
			rejectRes.json<{ verification: { rejectionReason: string | null } }>().verification
				.rejectionReason,
			"Не указан снимок",
		);

		const approveRes = await app.inject({
			method: "PUT",
			url: `/api/outpatient/verify/${VERIF_A1}/status`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: doctorAToken,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { status: "approved", rejectionReason: "устаревший комментарий" },
		});
		assert.equal(approveRes.statusCode, 200, approveRes.body);
		assert.equal(
			approveRes.json<{ verification: { rejectionReason: string | null } }>().verification
				.rejectionReason,
			null,
		);

		const mkbWildcard = await app.inject({
			method: "GET",
			url: "/api/catalogs/mkb/categories/tree?search=%25%25%25",
		});
		assert.equal(mkbWildcard.statusCode, 200);
		assert.equal(mkbWildcard.json<{ count: number }>().count, 0);

		const mkbHugeOffset = await app.inject({
			method: "GET",
			url: "/api/catalogs/mkb/categories/tree?offset=9999",
		});
		assert.equal(mkbHugeOffset.statusCode, 200);
		assert.equal(mkbHugeOffset.json<{ count: number }>().count, 0);

		const tplWildcard = await app.inject({
			method: "GET",
			url: "/api/outpatient/templates?search=%25%25%25",
		});
		assert.equal(tplWildcard.statusCode, 200);
		assert.equal(tplWildcard.json<{ count: number }>().count, 0);
	});

	test("periodontogram: non-UUID user does not poison TX, partial batch preserves omitted fields, dedups MB/MV, blocks cross-patient visit", async () => {
		const validAfterBadUser = await withTenantReadCtx(ORG_A, async (tx) => {
			const resolved = await resolveExistingPerioUserId(ORG_A, "not-a-uuid", tx);
			assert.equal(resolved, null);
			const [row] = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(eq(patients.id, PATIENT_HOMONYM_1))
				.limit(1);
			return row?.id ?? null;
		});
		assert.equal(validAfterBadUser, PATIENT_HOMONYM_1);

		await assert.rejects(
			() =>
				upsertPatientFullPeriodontogram({
					orgId: ORG_A,
					patientId: PATIENT_HOMONYM_1,
					visitId: VISIT_A_OTHER_PATIENT,
					recordedByUserId: USER_DOC_A,
				}),
			(err: unknown) => err instanceof Error && err.message.includes("Визит не найден"),
		);

		const snap = await withFixtureTenant(ORG_A, async (tx) => {
			const created = await createDraftWithInitialTeeth(
				ORG_A,
				PATIENT_HOMONYM_1,
				USER_DOC_A,
				VISIT_A1,
				null,
				tx,
			);
			await batchUpsertTeeth(tx, created.id, [
				{ toothNumber: 16, isImplant: true, furcationBuccal: "II", keratinizedGingivaMm: 4, mobility: 1 },
				{ toothNumber: 16, mobility: 2 },
			]);
			const [afterToothPartial] = await tx
				.select()
				.from(periodontogramTeeth)
				.where(
					and(
						eq(periodontogramTeeth.snapshotId, created.id),
						eq(periodontogramTeeth.toothNumber, 16),
					),
				);
			assert.equal(afterToothPartial?.isImplant, true);
			assert.equal(afterToothPartial?.furcationBuccal, "II");
			assert.equal(afterToothPartial?.keratinizedGingivaMm, 4);
			assert.equal(afterToothPartial?.mobility, 2);

			await batchUpsertTeeth(tx, created.id, [{ toothNumber: 16, mobility: null }]);
			const [afterClear] = await tx
				.select()
				.from(periodontogramTeeth)
				.where(
					and(
						eq(periodontogramTeeth.snapshotId, created.id),
						eq(periodontogramTeeth.toothNumber, 16),
					),
				);
			assert.equal(afterClear?.mobility, null);
			assert.equal(afterClear?.isImplant, true);

			await batchUpsertSites(tx, created.id, [
				{ toothNumber: 16, siteCode: "MB", probingDepthMm: 4, gingivalMarginMm: 1, plaque: true },
				{ toothNumber: 16, siteCode: "MV", probingDepthMm: 6 },
			]);
			await batchUpsertSites(tx, created.id, [
				{ toothNumber: 16, siteCode: "MV", bleedingOnProbing: true },
			]);
			const [afterSitePartial] = await tx
				.select()
				.from(periodontogramSites)
				.where(
					and(
						eq(periodontogramSites.snapshotId, created.id),
						eq(periodontogramSites.toothNumber, 16),
						eq(periodontogramSites.siteCode, "MV"),
					),
				);
			assert.equal(afterSitePartial?.probingDepthMm, 6);
			assert.equal(afterSitePartial?.gingivalMarginMm, 1);
			assert.equal(afterSitePartial?.plaque, true);
			assert.equal(afterSitePartial?.bleedingOnProbing, true);
			return created;
		});
		assert.ok(snap.id);

		await upsertPatientFullPeriodontogram({
			orgId: ORG_A,
			patientId: PATIENT_HOMONYM_1,
			recordedByUserId: USER_DOC_A,
			teeth: [
				{ toothNumber: 17, mobility: 1 },
				{ toothNumber: 17, mobility: 3 },
			],
		});
		const [toothStateRow] = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select()
				.from(toothStates)
				.where(
					and(
						eq(toothStates.organizationId, ORG_A),
						eq(toothStates.patientId, PATIENT_HOMONYM_1),
						eq(toothStates.toothNumber, 17),
					),
				),
		);
		const clinicalData = toothStateRow?.clinicalData as { mobility?: number } | null;
		assert.equal(clinicalData?.mobility, 3);
	});

	test("portalBudget & budgetSigningService: strict token/SVG XSS/TZ checks and exact BigInt kopecks", async () => {
		assert.throws(() => createSessionToken("bad:id", "tok123"), /InvalidSessionTokenInput/);
		const tok = createSessionToken(PATIENT_HOMONYM_1, "pbt_test");
		assert.equal(validateSessionToken(tok, PATIENT_HOMONYM_1, "pbt_test"), true);
		const decoded = Buffer.from(tok, "base64url").toString("utf8").split(":");
		const tamperedTok = Buffer.from(
			`${decoded[0]}:${decoded[1]}:${decoded[2]}abc:${decoded[3]}`,
		).toString("base64url");
		assert.equal(validateSessionToken(tamperedTok, PATIENT_HOMONYM_1, "pbt_test"), false);

		const hashWithBadTz = computeDocumentHash({
			token: "pbt_hash",
			totalPriceKopecks: 12345n,
			items: [{ id: "i1", totalKopecks: 12345n }],
			signedByName: "Тест",
			signedAt: "2026-12-25T10:00:00.000Z",
			ipHash: "abc",
			timeZone: "INVALID_TZ",
		});
		assert.equal(hashWithBadTz.length, 64);

		assert.equal(
			validateSignaturePng("data:image/svg+xml;utf8,<svg onload=alert(1)></svg>").valid,
			false,
		);
		const xssSvgB64 = Buffer.from("<svg><script>alert(1)</script></svg>", "utf8").toString("base64");
		assert.equal(validateSignaturePng(`data:image/svg+xml;base64,${xssSvgB64}`).valid, false);
		assert.equal(validateSignaturePng(VALID_PNG_DATA_URL).valid, true);
		assert.throws(
			() =>
				createSignatureRecord({
					signaturePng: `data:image/svg+xml;base64,${xssSvgB64}`,
					signedByName: "Иванов",
					clientIp: "127.0.0.1",
					ipHash: "h",
					signedAtIso: "2026-12-25T10:00:00.000Z",
					documentHash: "d",
					verifiedPepAttestation: true,
				}),
			/InvalidSignature/,
		);

		await assert.rejects(
			() =>
				PortalBudgetService.generateBudgetPortalToken({
					organizationId: ORG_A,
					patientId: PATIENT_HOMONYM_1,
					items: [{ title: "Осмотр", quantity: 0, priceRub: 100 }],
				}),
			RangeError,
		);
		await assert.rejects(
			() =>
				PortalBudgetService.generateBudgetPortalToken({
					organizationId: ORG_A,
					patientId: PATIENT_HOMONYM_1,
					items: [{ title: "Осмотр", quantity: 1, priceRub: 100, discountRub: -50 }],
				}),
			RangeError,
		);
		await assert.rejects(
			() =>
				PortalBudgetService.generateBudgetPortalToken({
					organizationId: ORG_A,
					patientId: PATIENT_HOMONYM_1,
					totalPriceKopecks: -1n,
				}),
			RangeError,
		);

		const exact = await PortalBudgetService.generateBudgetPortalToken({
			organizationId: ORG_A,
			patientId: PATIENT_HOMONYM_1,
			items: [
				{ title: "Пломба", quantity: 3, priceRub: 19.99, discountRub: 0.01 },
				{ title: "Скидка сверх цены", quantity: 1, priceRub: 10, discountRub: 99 },
			],
		});
		const [budgetRow] = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({
					totalPriceKopecks: portalBudgetTokens.totalPriceKopecks,
					discountKopecks: portalBudgetTokens.discountKopecks,
					netTotalKopecks: portalBudgetTokens.netTotalKopecks,
					doctorName: portalBudgetTokens.doctorName,
				})
				.from(portalBudgetTokens)
				.where(eq(portalBudgetTokens.token, exact.token)),
		);
		assert.equal(budgetRow?.totalPriceKopecks, 6997n);
		assert.equal(budgetRow?.discountKopecks, 1001n);
		assert.equal(budgetRow?.netTotalKopecks, 5996n);
		assert.equal(budgetRow?.doctorName, "");
	});

	test("scanner: ZIP exe block & disambiguation, LOD bounds, metadata cap & proto-pollution, zipFilePath jail & ambiguous homonym block", async () => {
		const zipBuf = await createZipArchiveAsync([
			{ name: "upper/scan.stl", data: Buffer.from("upper") },
			{ name: "lower/scan.stl", data: Buffer.from("lower") },
			{ name: "payload/evil.exe", data: Buffer.from("MZ") },
		]);
		const extracted = await extractScanFilesFromZipAsync(zipBuf);
		assert.deepEqual(
			extracted.map((e) => e.name),
			["scan.stl", "scan_2.stl"],
		);

		const corrupt = await extractScanFilesFromZipAsync(Buffer.from("not-a-valid-zip-payload-at-all"));
		assert.deepEqual(corrupt, []);

		assert.equal(await generateLod1Mesh("a\0b.stl", "out.stl", 50000), false);
		assert.equal(await generateLod1Mesh("in.stl", "out.stl", 50), false);
		assert.equal(await generateLod1Mesh("in.stl", "out.stl", 2_000_000), false);

		const oversized = parseMetadataContent("huge.json", Buffer.alloc(2 * 1024 * 1024 + 10, 0x20));
		assert.deepEqual(oversized.fdiTeeth, []);
		const polluted = parseMetadataContent(
			"proto.json",
			Buffer.from('{"materials":{"__proto__":"evil","constructor":"bad","16":"Emax"}}', "utf8"),
		);
		assert.equal(Object.prototype.hasOwnProperty.call(polluted.materialsPlanned, "__proto__"), false);
		assert.equal(Object.prototype.hasOwnProperty.call(polluted.materialsPlanned, "constructor"), false);
		assert.equal(polluted.materialsPlanned["16"], "Emax");

		const outsideZip = path.resolve(path.dirname(os.homedir()), "nonexistent-outside.zip");
		await assert.rejects(
			() =>
				UniversalScannerHub.processIncomingScanSession({
					organizationId: ORG_A,
					patientId: PATIENT_HOMONYM_1,
					zipFilePath: outsideZip,
				}),
			/за пределами|не найден|Запрещ|PathTraversal/i,
		);

		await assert.rejects(
			() =>
				UniversalScannerHub.processIncomingScanSession({
					organizationId: ORG_A,
					files: [
						{
							name: "meta.json",
							buffer: Buffer.from(JSON.stringify({ patientName: "Иванов" }), "utf8"),
						},
					],
				}),
			/Ambiguous patient name/,
		);

		const tmpDir = path.join(os.tmpdir(), `dente-08y2-scan-${crypto.randomUUID()}`);
		await fs.mkdir(tmpDir, { recursive: true });
		try {
			const session = await UniversalScannerHub.processIncomingScanSession({
				organizationId: ORG_A,
				patientId: PATIENT_HOMONYM_1,
				visitId: VISIT_A_OTHER_PATIENT,
				files: [{ name: "upper.stl", buffer: Buffer.from("solid u\nendsolid u\n") }],
			});
			assert.equal(session.visitId, VISIT_A2);
			await assert.rejects(
				() =>
					UniversalScannerHub.processIncomingScanSession({
						organizationId: ORG_A,
						patientId: PATIENT_HOMONYM_1,
						files: [{ name: "dropper.exe", buffer: Buffer.from("MZ") }],
					}),
				/Недопустимое имя файла/,
			);
			await fs.rm(path.dirname(session.upperJawMasterPath ?? ""), { recursive: true, force: true });
		} finally {
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});

	test("sterilization/autoclaveLogParser: clinic timezone, invalid date guard, empty rejection, concurrent advisory-lock dedup", async () => {
		const vladiParsed = parseAutoclaveLogContent({
			fileName: "vladi.pro",
			vendor: "melag",
			timeZone: "Asia/Vladivostok",
			rawText: [
				"Cycle: 10",
				"Program: Universal-B 134",
				"Date: 06.12.2026 02:30",
				"Result: OK",
			].join("\r\n"),
		});
		assert.equal(vladiParsed.cycles[0]?.startedAt, "2026-12-05T16:30:00.000Z");

		const badDateParsed = parseAutoclaveLogContent({
			fileName: "bad.pro",
			vendor: "melag",
			timeZone: "Asia/Vladivostok",
			rawText: "Cycle: 1\nDate: 31.02.2026 10:00\nResult: OK",
		});
		assert.ok(!badDateParsed.cycles[0]?.startedAt.startsWith("2026-03-03"));

		const fallbackBrak = parseAutoclaveLogContent({
			fileName: "note.txt",
			rawText: "Цикл прерван, обнаружен брак индикатора",
		});
		assert.equal(fallbackBrak.cycles[0]?.result, "failed");

		await assert.rejects(
			() =>
				importAutoclaveLogBatch(ORG_A, {
					vendor: "melag",
					sourceFileName: "empty.pro",
					contentBase64: Buffer.from("   ", "utf8").toString("base64"),
				}),
			/не распознано ни одного цикла/,
		);

		const racePayload = {
			vendor: "melag" as const,
			sourceFileName: "race.pro",
			contentBase64: Buffer.from(
				"Cycle: 77\r\nProgram: Universal-B 134\r\nTemp: 134.1\r\nPress: 2.15\r\nHold: 5\r\nDate: 06.12.2026 02:30\r\nResult: OK",
				"utf8",
			).toString("base64"),
		};
		const [r1, r2] = await Promise.all([
			importAutoclaveLogBatch(ORG_A, racePayload),
			importAutoclaveLogBatch(ORG_A, racePayload),
		]);
		const flags = [r1.deduplicated, r2.deduplicated].sort();
		assert.deepEqual(flags, [false, true]);
		assert.equal(r1.cycles[0]?.startedAt, "2026-12-05T16:30:00.000Z");

		const logsInA = await withFixtureTenant(ORG_A, (tx) =>
			tx.select().from(sterilizationLogs).where(eq(sterilizationLogs.organizationId, ORG_A)),
		);
		const batchesInA = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select()
				.from(autoclaveImportBatches)
				.where(eq(autoclaveImportBatches.organizationId, ORG_A)),
		);
		assert.equal(logsInA.length, 1);
		assert.equal(logsInA[0]?.deviceName, "Автоклав");
		assert.equal(/Melag|Vacuklav|W&H|Euronda/i.test(logsInA[0]?.deviceName ?? ""), false);
		assert.equal(batchesInA.length, 1);

		const bRes = await importAutoclaveLogBatch(ORG_B, racePayload);
		assert.equal(bRes.deduplicated, false);
		assert.equal(bRes.cycles[0]?.startedAt, "2026-12-05T23:30:00.000Z");
	});
});
