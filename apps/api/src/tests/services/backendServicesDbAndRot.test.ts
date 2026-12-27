/**
 * backendServicesDbAndRot.test.ts — 6Г-верификация не-роутовых сервисов, DB-запросов и безопасности:
 * 1) staffChat (`channelQueries`, `intercomQueries`, `messageQueries`) с явными `withTenantReadCtx`/`withTenantWriteCtx` + RLS-изоляция.
 * 2) Детерминированный порядок блокировки `.orderBy(asc(id)).for("update")` при конкурентном приходе на склад и списании МДЛП.
 * 3) Честная Zod-валидация на I/O-границах (`backupCryptoContainer`, `syncStreamTransport`, `webAppValidator`, `scannerMetadataParsers`).
 */

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import { inventoryQuery } from "../../db/inventoryQuery.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	chairs,
	clinics,
	inventoryItems,
	mdlpItems,
	organizations,
	users,
} from "../../db/schema.js";
import {
	ensureDefaultStaffChannels,
	getOrCreateDirectStaffChannel,
	getStaffChannelById,
	getStaffChannelBySlug,
	listStaffChannels,
} from "../../db/staffChat/channelQueries.js";
import {
	listClinicIntercomLocations,
	listStaffMembersForChat,
	recordIntercomAck,
} from "../../db/staffChat/intercomQueries.js";
import {
	insertStaffMessage,
	listStaffMessages,
	markStaffChannelAsRead,
} from "../../db/staffChat/messageQueries.js";
import {
	parseContainerHeader,
	serializeContainerHeader,
} from "../../services/cloudBackup/backupCryptoContainer.js";
import {
	DENTE_ZK_MAGIC,
	DENTE_ZK_VERSION,
} from "../../services/cloudBackup/types.js";
import { mdlpDisposalService } from "../../services/mdlp/MdlpDisposalService.js";
import { parseMetadataContent } from "../../services/scanner/scannerMetadataParsers.js";
import {
	decodeSyncPullCursor,
	encodeSyncPullCursor,
} from "../../services/sync/syncGateway/syncStreamTransport.js";
import { validateTelegramWebAppData } from "../../services/telegram/referralLoyalty/webAppValidator.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const ORG_PRIMARY = fixtureUuid("backendServicesDbAndRot", 1);
const ORG_OTHER = fixtureUuid("backendServicesDbAndRot", 2);
const CLINIC_ID = fixtureUuid("backendServicesDbAndRot", 10);
const CHAIR_ID = fixtureUuid("backendServicesDbAndRot", 11);
const USER_DOCTOR = fixtureUuid("backendServicesDbAndRot", 20);
const USER_ADMIN = fixtureUuid("backendServicesDbAndRot", 21);
const ITEM_A_ID = fixtureUuid("backendServicesDbAndRot", 30);
const ITEM_B_ID = fixtureUuid("backendServicesDbAndRot", 31);

describe("Backend Services, DB & Security Rot 6G Suite", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_PRIMARY, ORG_OTHER]);
		await withFixtureTenant(ORG_PRIMARY, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_PRIMARY,
				name: "Backend Rot Primary Org",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_PRIMARY,
				name: "Филиал Проверочный",
				timezone: "Europe/Samara",
			});
			await tx.insert(chairs).values({
				id: CHAIR_ID,
				organizationId: ORG_PRIMARY,
				clinicId: CLINIC_ID,
				name: "Кресло Рота 1",
				room: "Каб. 105",
				isActive: true,
			});
			await tx.insert(users).values([
				{
					id: USER_DOCTOR,
					organizationId: ORG_PRIMARY,
					fullName: "Д-р Смирнов",
					role: "doctor",
				},
				{
					id: USER_ADMIN,
					organizationId: ORG_PRIMARY,
					fullName: "Админ Петрова",
					role: "admin",
				},
			]);
			await tx.insert(inventoryItems).values([
				{
					id: ITEM_A_ID,
					organizationId: ORG_PRIMARY,
					name: "Анестетик А",
					unit: "шт",
					currentQty: "0",
					minQty: "1",
				},
				{
					id: ITEM_B_ID,
					organizationId: ORG_PRIMARY,
					name: "Перчатки Б",
					unit: "шт",
					currentQty: "0",
					minQty: "1",
				},
			]);
		});

		await withFixtureTenant(ORG_OTHER, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_OTHER,
				name: "Backend Rot Isolated Org",
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_PRIMARY, ORG_OTHER]);
	});

	test("staffChat queries: явные read/write ctx и строгая RLS-изоляция", async () => {
		await ensureDefaultStaffChannels(ORG_PRIMARY);
		// Повторный вызов попадает в early-exit без лишнего INSERT
		await ensureDefaultStaffChannels(ORG_PRIMARY);

		const channels = await listStaffChannels(ORG_PRIMARY, USER_DOCTOR);
		assert.ok(channels.length >= 4);

		const general = await getStaffChannelBySlug(ORG_PRIMARY, "general");
		assert.ok(general !== null);
		assert.equal(general.slug, "general");

		const byId = await getStaffChannelById(ORG_PRIMARY, general.id);
		assert.ok(byId !== null);
		assert.equal(byId.id, general.id);

		const direct = await getOrCreateDirectStaffChannel(
			ORG_PRIMARY,
			USER_DOCTOR,
			USER_ADMIN,
		);
		const directSame = await getOrCreateDirectStaffChannel(
			ORG_PRIMARY,
			USER_ADMIN,
			USER_DOCTOR,
		);
		assert.equal(direct.id, directSame.id);

		const msg = await insertStaffMessage({
			organizationId: ORG_PRIMARY,
			channelId: general.id,
			senderUserId: USER_DOCTOR,
			senderName: "Д-р Смирнов",
			senderRole: "doctor",
			messageType: "intercom_ping",
			content: "Нужен ассистент",
			urgency: "urgent",
		});
		assert.equal(msg.channelId, general.id);

		const listed = await listStaffMessages(ORG_PRIMARY, general.id, 10);
		assert.ok(listed.some((m) => m.id === msg.id));

		const acked = await recordIntercomAck({
			organizationId: ORG_PRIMARY,
			messageId: msg.id,
			staffId: USER_ADMIN,
			staffName: "Админ Петрова",
			staffRole: "admin",
			ackType: "on_my_way",
		});
		assert.ok(acked !== null);
		assert.equal(acked.intercomAcks.length, 1);

		const readCount = await markStaffChannelAsRead(
			ORG_PRIMARY,
			general.id,
			USER_ADMIN,
		);
		assert.ok(readCount >= 1);

		const locations = await listClinicIntercomLocations(ORG_PRIMARY);
		assert.equal(locations.length, 1);
		assert.equal(locations[0]?.id, CHAIR_ID);

		const staffMembers = await listStaffMembersForChat(ORG_PRIMARY);
		assert.equal(staffMembers.length, 2);

		// Чужой тенант не видит каналы ORG_PRIMARY под FORCE RLS
		const foreignLookup = await getStaffChannelById(ORG_OTHER, general.id);
		assert.equal(foreignLookup, null);
	});

	test("inventoryQuery.receiveGoodsReceiptInvoice: конкурентная приёмка в разном порядке позиций без deadlock 40P01", async () => {
		const [res1, res2] = await Promise.all([
			withTenantWriteCtx(ORG_PRIMARY, (tx) =>
				inventoryQuery.receiveGoodsReceiptInvoice(tx, {
					organizationId: ORG_PRIMARY,
					invoiceNumber: "INV-ROT-01",
					invoiceDate: "2026-12-01",
					supplierName: "Поставщик 1",
					items: [
						{
							inventoryItemId: ITEM_A_ID,
							batchNumber: "LOT-A1",
							expirationDate: "2028-12-01",
							quantity: 5,
							unitCostRub: 100,
						},
						{
							inventoryItemId: ITEM_B_ID,
							batchNumber: "LOT-B1",
							expirationDate: "2028-12-01",
							quantity: 7,
							unitCostRub: 50,
						},
					],
				}),
			),
			withTenantWriteCtx(ORG_PRIMARY, (tx) =>
				inventoryQuery.receiveGoodsReceiptInvoice(tx, {
					organizationId: ORG_PRIMARY,
					invoiceNumber: "INV-ROT-02",
					invoiceDate: "2026-12-01",
					supplierName: "Поставщик 2",
					items: [
						{
							inventoryItemId: ITEM_B_ID,
							batchNumber: "LOT-B2",
							expirationDate: "2028-12-01",
							quantity: 3,
							unitCostRub: 50,
						},
						{
							inventoryItemId: ITEM_A_ID,
							batchNumber: "LOT-A2",
							expirationDate: "2028-12-01",
							quantity: 4,
							unitCostRub: 100,
						},
					],
				}),
			),
		]);

		assert.equal(res1.totalQuantity, 12);
		assert.equal(res2.totalQuantity, 7);

		const rows = await withFixtureTenant(ORG_PRIMARY, (tx) =>
			tx
				.select()
				.from(inventoryItems)
				.where(inArray(inventoryItems.id, [ITEM_A_ID, ITEM_B_ID])),
		);
		const map = new Map(rows.map((r) => [r.id, Number(r.currentQty)]));
		assert.equal(map.get(ITEM_A_ID), 9);
		assert.equal(map.get(ITEM_B_ID), 10);
	});

	test("MdlpDisposalService.disposeBatch: конкурентное пакетное выбытие в обратном порядке без deadlock 40P01 и без двойного списания", async () => {
		const barcode1 =
			"010366479800001621ROTITEM0000001\x1d17280531\x1d10LOT2026\x1d91ABCD\x1d92SIG1234567890abcdefghijklmnopqrstuvwxyz1234";
		const barcode2 =
			"010340093000001421ROTITEM0000002\x1d17280531\x1d91ABCD\x1d92SIG1234567890abcdefghijklmnopqrstuvwxyz1234";

		const scan1 = await mdlpDisposalService.scanBarcode(
			ORG_PRIMARY,
			barcode1,
			true,
		);
		const scan2 = await mdlpDisposalService.scanBarcode(
			ORG_PRIMARY,
			barcode2,
			true,
		);
		assert.equal(scan1.isRegistered, true);
		assert.equal(scan2.isRegistered, true);
		assert.ok(scan1.parsed.sgtin);
		assert.ok(scan2.parsed.sgtin);

		const settled = await Promise.allSettled([
			mdlpDisposalService.disposeBatch(ORG_PRIMARY, {
				docNum: "ROT-ACT-01A",
				reason: "medical_use",
				items: [{ rawBarcode: barcode1 }, { rawBarcode: barcode2 }],
			}),
			mdlpDisposalService.disposeBatch(ORG_PRIMARY, {
				docNum: "ROT-ACT-01B",
				reason: "medical_use",
				items: [{ rawBarcode: barcode2 }, { rawBarcode: barcode1 }],
			}),
		]);

		const fulfilled = settled.filter((r) => r.status === "fulfilled");
		const rejected = settled.filter((r) => r.status === "rejected");
		assert.equal(fulfilled.length, 1, `Expected exactly 1 winning disposal batch, got ${JSON.stringify(settled.map((s) => s.status))}`);
		assert.equal(rejected.length, 1);
		assert.equal(fulfilled[0]?.value.disposedCount, 2);
		assert.match(String(rejected[0]?.reason), /Повторное выбытие заблокировано/);

		const dbItems = await withFixtureTenant(ORG_PRIMARY, (tx) =>
			tx
				.select()
				.from(mdlpItems)
				.where(
					inArray(mdlpItems.sgtin, [
						scan1.parsed.sgtin ?? "",
						scan2.parsed.sgtin ?? "",
					]),
				),
		);
		assert.equal(dbItems.length, 2);
		for (const item of dbItems) {
			assert.equal(item.status, "disposed");
		}
	});

	test("Zod & boundary checks: backupCryptoContainer, syncStreamTransport, webAppValidator, scannerMetadataParsers", () => {
		// 1. backupCryptoContainer
		const headerBuf = serializeContainerHeader({
			magic: "DENTE_ZK_BACKUP_V1",
			version: DENTE_ZK_VERSION,
			backupId: "bk-1",
			orgId: ORG_PRIMARY,
			ogrn: "1027700132195",
			backupType: "daily",
			createdAt: "2026-12-01T10:00:00.000Z",
			ivHex: "00112233445566778899aabb",
			algorithm: "aes-256-gcm",
			kdf: { algorithm: "scrypt", salt: "salt-hex", n: 32768, r: 8, p: 1 },
		});
		const parsedHeader = parseContainerHeader(headerBuf);
		assert.equal(parsedHeader.header.backupId, "bk-1");

		const badPayload = Buffer.from(
			JSON.stringify({ magic: "DENTE_ZK_BACKUP_V1", version: "bad" }),
			"utf8",
		);
		const badLenBuf = Buffer.alloc(4);
		badLenBuf.writeUInt32BE(badPayload.length, 0);
		const invalidHeaderBuf = Buffer.concat([
			Buffer.from(DENTE_ZK_MAGIC, "utf8"),
			badLenBuf,
			badPayload,
		]);
		assert.throws(
			() => parseContainerHeader(invalidHeaderBuf),
			/CORRUPTED_BACKUP_HEADER/,
		);

		// 2. syncStreamTransport cursor
		const encodedCursor = encodeSyncPullCursor({
			sinceIso: "2026-12-01T00:00:00.000Z",
			patients: {
				ts: "2026-12-01T10:00:00.000Z",
				id: "entity-1",
			},
		});
		assert.deepEqual(decodeSyncPullCursor(encodedCursor), {
			sinceIso: "2026-12-01T00:00:00.000Z",
			patients: {
				ts: "2026-12-01T10:00:00.000Z",
				id: "entity-1",
			},
		});
		assert.equal(
			decodeSyncPullCursor(
				Buffer.from(JSON.stringify({ sinceIso: 123 })).toString("base64url"),
			),
			null,
		);

		// 3. webAppValidator
		const botToken = "123456:TEST-BOT-TOKEN";
		const authDate = Math.floor(Date.now() / 1000);
		const buildSignedInitData = (userRaw: string): string => {
			const pairs = [`auth_date=${authDate}`, `user=${userRaw}`].sort();
			const secretKey = createHmac("sha256", "WebAppData")
				.update(botToken)
				.digest();
			const hash = createHmac("sha256", secretKey)
				.update(pairs.join("\n"))
				.digest("hex");
			return `${pairs.join("&")}&hash=${hash}`;
		};

		const validInit = validateTelegramWebAppData(
			buildSignedInitData(
				JSON.stringify({ id: 42, first_name: "Ivan", is_premium: true }),
			),
			botToken,
		);
		assert.equal(validInit.isValid, true);
		assert.equal(validInit.user?.id, 42);
		assert.equal(validInit.user?.first_name, "Ivan");
		assert.equal("username" in (validInit.user ?? {}), false);

		const malformedUserInit = validateTelegramWebAppData(
			buildSignedInitData("{not-json"),
			botToken,
		);
		assert.equal(malformedUserInit.isValid, true);
		assert.equal(malformedUserInit.user, null);

		const shortHashInit = validateTelegramWebAppData(
			`auth_date=${authDate}&hash=abcd`,
			botToken,
		);
		assert.equal(shortHashInit.isValid, false);

		// 4. scannerMetadataParsers
		const validJsonMeta = parseMetadataContent(
			"scan.json",
			Buffer.from(
				JSON.stringify({
					patientName: "Иванов И.",
					teeth: [16],
					materials: { "16": "Zirconia" },
				}),
				"utf8",
			),
		);
		assert.equal(validJsonMeta.patientName, "Иванов И.");
		assert.deepEqual(validJsonMeta.fdiTeeth, [16]);
		assert.deepEqual(validJsonMeta.materialsPlanned, { "16": "Zirconia" });

		const invalidJsonMeta = parseMetadataContent(
			"corrupt.json",
			Buffer.from("{broken", "utf8"),
		);
		assert.deepEqual(invalidJsonMeta, {
			fdiTeeth: [],
			implantTeeth: [],
			materialsPlanned: {},
		});
	});
});
