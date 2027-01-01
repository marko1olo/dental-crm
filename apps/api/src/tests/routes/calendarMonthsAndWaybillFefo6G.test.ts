import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { generateUuidV7 } from "@dental/shared";
import {
	addCalendarMonthsInClinicTz,
	formatDateIsoInTimeZone,
} from "@dental/shared/time/clinicTime";
import { handleManageDocumentsConsents } from "../../ai/dentalTools/databaseModules/manageDocumentsConsentsTool.js";
import {
	computeNextCronFireMs,
	parseCronExpression,
} from "../../ai/dentalTools/desktopModules/cronScheduleParser.js";
import {
	clinicSettingsV2,
	clinics,
	inventoryItems,
	inventorySupplierInvoiceItems,
	inventorySupplierInvoices,
	inventoryTransactions,
	organizations,
	patientImplantInstallations,
	patients,
	stockBatches,
	users,
	visits,
	warrantyCertificates,
} from "../../db/schema.js";
import { inventoryQuery } from "../../db/inventoryQuery.js";
import { restoreStockAndBatchesForMaterial } from "../../routes/inventory/storno/stornoBatchRestoration.js";
import { registerClinicalImplantRoutes } from "../../routes/clinicalImplants/index.js";
import { inventoryRoutes } from "../../routes/inventory.js";
import { registerWarrantyRoutes } from "../../routes/warranty/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { buildWarrantyCertificateSpec } from "../../services/implantsOrtho/implantPassportModules/implantPassport.pure.js";
import {
	getDefaultExpirationDate,
	resolveUnknownExpirationPlaceholder,
} from "../../services/inventory/fefo/dateUtils.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "calendarMonthsAndWaybillFefo6G";
const ORG_MSK = fixtureUuid(NS, 1);
const STAFF_MSK = fixtureUuid(NS, 2);
const PATIENT_MSK = fixtureUuid(NS, 3);
const VISIT_MSK = fixtureUuid(NS, 4);
const IMPLANT_INV_MSK = fixtureUuid(NS, 5);

const ORG_VLAT = fixtureUuid(NS, 11);
const STAFF_VLAT = fixtureUuid(NS, 12);
const PATIENT_VLAT = fixtureUuid(NS, 13);

describe("Calendar Months SSOT & Honest Waybill FEFO (6G PG18 Regression Suite)", () => {
	let app: FastifyInstance;
	let tokenMsk = "";
	let tokenVlat = "";

	function headers(token: string, extra: Record<string, string> = {}) {
		return {
			Authorization: `Bearer ${token}`,
			[STAFF_TOKEN_HEADER]: token,
			[CLINIC_TOKEN_HEADER]: token,
			"content-type": "application/json",
			...extra,
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		await purgeFixtureOrganizations([ORG_MSK, ORG_VLAT]);

		await withFixtureTenant(ORG_MSK, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_MSK,
				name: "Клиника МСК Календарь",
			});
			await tx.insert(clinics).values({
				organizationId: ORG_MSK,
				name: "Филиал МСК",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: STAFF_MSK,
				organizationId: ORG_MSK,
				fullName: "Главный Врач МСК",
				role: "chief_doctor",
			});
			await tx.insert(patients).values({
				id: PATIENT_MSK,
				organizationId: ORG_MSK,
				fullName: "Тестов Пациент Календарь МСК",
			});
			await tx.insert(visits).values({
				id: VISIT_MSK,
				organizationId: ORG_MSK,
				patientId: PATIENT_MSK,
				status: "draft",
			});
			await tx.insert(inventoryItems).values({
				id: IMPLANT_INV_MSK,
				organizationId: ORG_MSK,
				name: "Имплантат Тест Ø4.0x10.0мм",
				category: "Имплантология",
				unit: "шт.",
				stockQuantity: "10",
				currentQty: "10",
				criticalThreshold: null,
				unitCostKopecks: 500_000n,
				pricePerUnitKopecks: 500_000n,
			});
			await tx.insert(clinicSettingsV2).values({
				organizationId: ORG_MSK,
				scopeType: "org",
				scopeId: ORG_MSK,
				settingKey: "implantology.warranty",
				valueJson: { warrantyMonths: 24, serviceLifeMonths: 120 },
			});
		});

		await withFixtureTenant(ORG_VLAT, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_VLAT,
				name: "Клиника ВЛАД Календарь",
			});
			await tx.insert(clinics).values({
				organizationId: ORG_VLAT,
				name: "Филиал ВЛАД",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(users).values({
				id: STAFF_VLAT,
				organizationId: ORG_VLAT,
				fullName: "Главный Врач ВЛАД",
				role: "chief_doctor",
			});
			await tx.insert(patients).values({
				id: PATIENT_VLAT,
				organizationId: ORG_VLAT,
				fullName: "Тестов Пациент Календарь ВЛАД",
			});
		});

		app = createTenantTestApp();
		await app.register(registerWarrantyRoutes);
		await app.register(registerClinicalImplantRoutes);
		await app.register(inventoryRoutes, { prefix: "/api/inventory" });
		await app.ready();

		tokenMsk = signToken(
			{ organizationId: ORG_MSK, userId: STAFF_MSK, role: "chief_doctor" },
			authTokenSecret(),
		);
		tokenVlat = signToken(
			{ organizationId: ORG_VLAT, userId: STAFF_VLAT, role: "chief_doctor" },
			authTokenSecret(),
		);
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_MSK, ORG_VLAT]);
	});

	it("1. computeNextCronFireMs skips months without day-31 overflow and honors explicit clinic timezone", () => {
		const marchFirst = parseCronExpression("0 9 1 3 *");
		assert.ok(marchFirst);
		const fromJan31Msk = computeNextCronFireMs(
			marchFirst,
			Date.parse("2026-01-31T10:00:00.000Z"),
			"Europe/Moscow",
		);
		// 2026-03-01 09:00 MSK = 2026-03-01T06:00:00.000Z
		assert.equal(fromJan31Msk, Date.parse("2026-03-01T06:00:00.000Z"));

		const leapFeb29 = parseCronExpression("0 12 29 2 *");
		assert.ok(leapFeb29);
		const fromSep2027 = computeNextCronFireMs(
			leapFeb29,
			Date.parse("2027-09-30T10:00:00.000Z"),
			"Europe/Moscow",
		);
		// 2028-02-29 12:00 MSK = 2028-02-29T09:00:00.000Z
		assert.equal(fromSep2027, Date.parse("2028-02-29T09:00:00.000Z"));

		// Next Feb 29 is > 366 days away from 2026-03-01 -> null
		assert.equal(
			computeNextCronFireMs(
				leapFeb29,
				Date.parse("2026-03-01T00:00:00.000Z"),
				"Europe/Moscow",
			),
			null,
		);

		// Same UTC instant 2026-12-31T14:30Z is 2027-01-01 00:30 in Vladivostok vs 2026-12-31 17:30 in Moscow
		const janFirstMorning = parseCronExpression("0 9 1 1 *");
		assert.ok(janFirstMorning);
		const vlatFire = computeNextCronFireMs(
			janFirstMorning,
			Date.parse("2026-12-31T14:30:00.000Z"),
			"Asia/Vladivostok",
		);
		const mskFire = computeNextCronFireMs(
			janFirstMorning,
			Date.parse("2026-12-31T14:30:00.000Z"),
			"Europe/Moscow",
		);
		// VLAT 09:00 = 2026-12-31T23:00:00.000Z; MSK 09:00 = 2027-01-01T06:00:00.000Z
		assert.equal(vlatFire, Date.parse("2026-12-31T23:00:00.000Z"));
		assert.equal(mskFire, Date.parse("2027-01-01T06:00:00.000Z"));

		// Impossible calendar date Feb 31 -> null
		const feb31 = parseCronExpression("0 0 31 2 *");
		assert.ok(feb31);
		assert.equal(
			computeNextCronFireMs(feb31, Date.parse("2028-01-01T00:00:00.000Z"), "UTC"),
			null,
		);
	});

	it("2. buildWarrantyCertificateSpec clamps leap years, month ends, and respects clinic timezone", () => {
		const leapPlus24 = buildWarrantyCertificateSpec({
			organizationId: ORG_MSK,
			patientId: PATIENT_MSK,
			toothNumber: 36,
			resolvedGtin: "04601234567893",
			resolvedLot: "REAL-LOT-1",
			resolvedSerial: "SN-1",
			warrantyMonths: 24,
			now: new Date("2024-02-29T10:00:00.000Z"),
			timeZone: "Europe/Moscow",
		});
		assert.equal(leapPlus24.expiresAt.toISOString(), "2026-02-28T10:00:00.000Z");

		const sep30Plus5 = buildWarrantyCertificateSpec({
			organizationId: ORG_MSK,
			patientId: PATIENT_MSK,
			toothNumber: 36,
			resolvedGtin: "04601234567893",
			resolvedLot: "REAL-LOT-2",
			resolvedSerial: "SN-2",
			warrantyMonths: 5,
			now: new Date("2027-09-30T10:00:00.000Z"),
			timeZone: "Europe/Moscow",
		});
		assert.equal(sep30Plus5.expiresAt.toISOString(), "2028-02-29T10:00:00.000Z");

		const jan31Plus1 = buildWarrantyCertificateSpec({
			organizationId: ORG_MSK,
			patientId: PATIENT_MSK,
			toothNumber: 36,
			resolvedGtin: "04601234567893",
			resolvedLot: "REAL-LOT-31A",
			resolvedSerial: "SN-31A",
			warrantyMonths: 1,
			now: new Date("2026-01-31T10:00:00.000Z"),
			timeZone: "Europe/Moscow",
		});
		assert.equal(jan31Plus1.expiresAt.toISOString(), "2026-02-28T10:00:00.000Z");

		const jan31Plus3 = buildWarrantyCertificateSpec({
			organizationId: ORG_MSK,
			patientId: PATIENT_MSK,
			toothNumber: 36,
			resolvedGtin: "04601234567893",
			resolvedLot: "REAL-LOT-31B",
			resolvedSerial: "SN-31B",
			warrantyMonths: 3,
			now: new Date("2026-01-31T10:00:00.000Z"),
			timeZone: "Europe/Moscow",
		});
		assert.equal(jan31Plus3.expiresAt.toISOString(), "2026-04-30T10:00:00.000Z");

		const zeroMonths = buildWarrantyCertificateSpec({
			organizationId: ORG_MSK,
			patientId: PATIENT_MSK,
			toothNumber: 36,
			resolvedGtin: "04601234567893",
			resolvedLot: "REAL-LOT-0",
			resolvedSerial: "SN-0",
			warrantyMonths: 0,
			now: new Date("2028-02-29T10:00:00.000Z"),
			timeZone: "Europe/Moscow",
		});
		assert.equal(zeroMonths.expiresAt.toISOString(), "2028-02-29T10:00:00.000Z");

		const negOneMonth = buildWarrantyCertificateSpec({
			organizationId: ORG_MSK,
			patientId: PATIENT_MSK,
			toothNumber: 36,
			resolvedGtin: "04601234567893",
			resolvedLot: "REAL-LOT-NEG",
			resolvedSerial: "SN-NEG",
			warrantyMonths: -1,
			now: new Date("2028-03-31T10:00:00.000Z"),
			timeZone: "Europe/Moscow",
		});
		assert.equal(negOneMonth.expiresAt.toISOString(), "2028-02-29T10:00:00.000Z");

		// 2026-01-30T15:00Z = 2026-01-31 01:00 VLAT (+1m -> 2026-02-28 01:00 VLAT = 2026-02-27T15:00Z)
		//                    = 2026-01-30 18:00 MSK  (+1m -> 2026-02-28 18:00 MSK  = 2026-02-28T15:00Z)
		const vlatSpec = buildWarrantyCertificateSpec({
			organizationId: ORG_VLAT,
			patientId: PATIENT_VLAT,
			toothNumber: 36,
			resolvedGtin: "04601234567893",
			resolvedLot: "REAL-LOT-3",
			resolvedSerial: "SN-3",
			warrantyMonths: 1,
			now: new Date("2026-01-30T15:00:00.000Z"),
			timeZone: "Asia/Vladivostok",
		});
		const mskSpec = buildWarrantyCertificateSpec({
			organizationId: ORG_MSK,
			patientId: PATIENT_MSK,
			toothNumber: 36,
			resolvedGtin: "04601234567893",
			resolvedLot: "REAL-LOT-3",
			resolvedSerial: "SN-3",
			warrantyMonths: 1,
			now: new Date("2026-01-30T15:00:00.000Z"),
			timeZone: "Europe/Moscow",
		});
		assert.equal(vlatSpec.expiresAt.toISOString(), "2026-02-27T15:00:00.000Z");
		assert.equal(mskSpec.expiresAt.toISOString(), "2026-02-28T15:00:00.000Z");
	});

	it("3. POST /api/warranty/certificates persists clamped leap-year, month-end, and clinic-TZ expirations in PG18", async () => {
		const cases = [
			{
				token: tokenMsk,
				patientId: PATIENT_MSK,
				certNumber: "WAR-LEAP-24M",
				issuedAt: "2024-02-29T10:00:00.000Z",
				warrantyMonths: 24,
				expectedExpiresIso: "2026-02-28T10:00:00.000Z",
			},
			{
				token: tokenMsk,
				patientId: PATIENT_MSK,
				certNumber: "WAR-SEP30-5M",
				issuedAt: "2027-09-30T10:00:00.000Z",
				warrantyMonths: 5,
				expectedExpiresIso: "2028-02-29T10:00:00.000Z",
			},
			{
				token: tokenVlat,
				patientId: PATIENT_VLAT,
				certNumber: "WAR-TZ-VLAT",
				issuedAt: "2026-01-30T15:00:00.000Z",
				warrantyMonths: 1,
				expectedExpiresIso: "2026-02-27T15:00:00.000Z",
			},
			{
				token: tokenMsk,
				patientId: PATIENT_MSK,
				certNumber: "WAR-TZ-MSK",
				issuedAt: "2026-01-30T15:00:00.000Z",
				warrantyMonths: 1,
				expectedExpiresIso: "2026-02-28T15:00:00.000Z",
			},
		] as const;

		for (const c of cases) {
			const res = await app.inject({
				method: "POST",
				url: "/api/warranty/certificates",
				headers: headers(c.token, { "Idempotency-Key": generateUuidV7() }),
				payload: {
					patientId: c.patientId,
					certificateNumber: c.certNumber,
					status: "active",
					items: [{ toothNumber: "36", clinicalWorkTitle: "Коронка цирконий" }],
					warrantyMonths: c.warrantyMonths,
					serviceLifeMonths: 120,
					issuedAt: c.issuedAt,
					integritySha256: "a".repeat(64),
				},
			});
			assert.equal(res.statusCode, 201, `${c.certNumber}: ${res.body}`);
			const parsed = res.json<{
				certificate?: {
					expiresAt: string;
					itemsJson?: Array<{
						laboratoryName?: string | null;
						lot?: string | null;
						lotNumber?: string | null;
						batchCode?: string | null;
					}>;
				};
			}>();
			assert.equal(parsed.certificate?.expiresAt, c.expectedExpiresIso, c.certNumber);
			assert.equal(parsed.certificate?.itemsJson?.[0]?.laboratoryName, null, c.certNumber);
			assert.notEqual(
				parsed.certificate?.itemsJson?.[0]?.laboratoryName,
				"Цифровая зуботехническая лаборатория CAD/CAM",
				c.certNumber,
			);
			assert.equal(parsed.certificate?.itemsJson?.[0]?.lot, null, `${c.certNumber}: lot must stay null`);
			assert.equal(parsed.certificate?.itemsJson?.[0]?.lotNumber, null, `${c.certNumber}: lotNumber must stay null`);
			assert.equal(parsed.certificate?.itemsJson?.[0]?.batchCode, null, `${c.certNumber}: batchCode must stay null`);
			assert.notEqual(parsed.certificate?.itemsJson?.[0]?.lotNumber, c.certNumber, c.certNumber);
		}

		const explicitLabRes = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: headers(tokenMsk, { "Idempotency-Key": generateUuidV7() }),
			payload: {
				patientId: PATIENT_MSK,
				certificateNumber: "WAR-EXPLICIT-LAB",
				status: "active",
				items: [
					{
						toothNumber: "36",
						clinicalWorkTitle: "Коронка цирконий",
						laboratoryName: "Лаборатория Клиники",
						lotNumber: "REAL-BATCH-9",
					},
				],
				warrantyMonths: 24,
				serviceLifeMonths: 120,
				issuedAt: "2026-06-01T10:00:00.000Z",
				integritySha256: "b".repeat(64),
			},
		});
		assert.equal(explicitLabRes.statusCode, 201, explicitLabRes.body);
		const explicitLabParsed = explicitLabRes.json<{
			certificate?: {
				itemsJson?: Array<{
					laboratoryName?: string | null;
					lot?: string | null;
					lotNumber?: string | null;
					batchCode?: string | null;
				}>;
			};
		}>();
		assert.equal(explicitLabParsed.certificate?.itemsJson?.[0]?.laboratoryName, "Лаборатория Клиники");
		assert.equal(explicitLabParsed.certificate?.itemsJson?.[0]?.lotNumber, "REAL-BATCH-9");
		assert.equal(explicitLabParsed.certificate?.itemsJson?.[0]?.batchCode, "REAL-BATCH-9");
	});

	it("4. manage_documents_and_consents create_warranty_passport uses clinicTimezone calendar math (2026-01-30T15:00Z +1m VLAT vs MSK)", async (t) => {
		const fixedNow = new Date("2026-01-30T15:00:00.000Z");
		t.mock.timers.enable({ apis: ["Date"], now: fixedNow });
		try {
			const vlatResult = await handleManageDocumentsConsents(
				{
					action: "create_warranty_passport",
					patientId: PATIENT_VLAT,
					warrantyMonths: 1,
					serviceLifeMonths: 60,
					items: [{ title: "Пломба композит", toothCode: "16" }],
					confirmed: true,
				},
				{
					organizationId: ORG_VLAT,
					userId: STAFF_VLAT,
					userRole: "chief_doctor",
					runtimeMode: "web_browser",
				},
			);
			const mskResult = await handleManageDocumentsConsents(
				{
					action: "create_warranty_passport",
					patientId: PATIENT_MSK,
					warrantyMonths: 1,
					serviceLifeMonths: 60,
					items: [{ title: "Пломба композит", toothCode: "16" }],
					confirmed: true,
				},
				{
					organizationId: ORG_MSK,
					userId: STAFF_MSK,
					userRole: "chief_doctor",
					runtimeMode: "web_browser",
				},
			);

			assert.ok(typeof vlatResult === "object" && vlatResult !== null && "warranty" in vlatResult);
			assert.ok(typeof mskResult === "object" && mskResult !== null && "warranty" in mskResult);
			const vlatCert = vlatResult.warranty as { expiresAt: Date };
			const mskCert = mskResult.warranty as { expiresAt: Date };
			assert.equal(vlatCert.expiresAt.toISOString(), "2026-02-27T15:00:00.000Z");
			assert.equal(mskCert.expiresAt.toISOString(), "2026-02-28T15:00:00.000Z");
		} finally {
			t.mock.timers.reset();
		}
	});

	it("5. POST /api/clinical/implants/installations sets warranty expiresAt via addCalendarMonthsInClinicTz", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/clinical/implants/installations",
			headers: headers(tokenMsk, { "idempotency-key": generateUuidV7() }),
			payload: {
				patientId: PATIENT_MSK,
				visitId: VISIT_MSK,
				toothNumberFdi: 36,
				implantBrand: "testbrand",
				implantDiameterMm: 4.0,
				implantLengthMm: 10.0,
				inventoryItemId: IMPLANT_INV_MSK,
				finalInsertionTorqueNcm: 40,
				baselineIsqMesiodistal: 74,
				baselineIsqBuccolingual: 76,
				boneDensityClass: "D2",
				operationPriceKopecks: 2_500_000,
			},
		});
		assert.equal(res.statusCode, 201, res.body);
		const body = res.json<{ installation?: { id: string; toothNumberFdi: number } }>();
		assert.ok(body.installation?.id);
		const installationId = body.installation.id;

		await withFixtureTenant(ORG_MSK, async (tx) => {
			const [inst] = await tx
				.select()
				.from(patientImplantInstallations)
				.where(eq(patientImplantInstallations.id, installationId))
				.limit(1);
			assert.ok(inst);
			const passportNumber = `IMP-PASSPORT-${inst.toothNumberFdi}-${inst.id.slice(0, 8).toUpperCase()}`;
			const [cert] = await tx
				.select()
				.from(warrantyCertificates)
				.where(
					and(
						eq(warrantyCertificates.organizationId, ORG_MSK),
						eq(warrantyCertificates.certificateNumber, passportNumber),
					),
				)
				.limit(1);
			assert.ok(cert);
			const expected = addCalendarMonthsInClinicTz(inst.installedAt, 24, "Europe/Moscow");
			assert.equal(cert.expiresAt.toISOString(), expected.toISOString());
			assert.equal(
				formatDateIsoInTimeZone(cert.expiresAt, "Europe/Moscow"),
				formatDateIsoInTimeZone(expected, "Europe/Moscow"),
			);
		});
	});

	it("6. POST /api/inventory/:orgId/acceptance-waybill stores null on nullable cols and avoids fake LOT- when omitted", async () => {
		const wbNum = `WB-HONEST-${randomUUID().slice(0, 8)}`;
		const postRes = await app.inject({
			method: "POST",
			url: `/api/inventory/${ORG_VLAT}/acceptance-waybill`,
			headers: headers(tokenVlat, { "Idempotency-Key": generateUuidV7() }),
			payload: {
				waybillNumber: wbNum,
				supplierName: "ООО Честный Поставщик",
				receiptDate: "2026-12-29",
				items: [
					{
						name: "Перчатки без серии и срока",
						unit: "упак",
						quantity: 4,
						unitPriceKopecks: 50000,
					},
				],
			},
		});
		assert.equal(postRes.statusCode, 201, postRes.body);
		const postJson = postRes.json<{
			items: Array<{ inventoryItemId: string; batchId: string; batchNumber: string; expirationDate: string | null }>;
		}>();
		const created = postJson.items[0];
		assert.ok(created);
		assert.equal(created.batchNumber, "");
		assert.equal(created.expirationDate, null);

		const expectedStockSentinelDate = resolveUnknownExpirationPlaceholder("Asia/Vladivostok");
		const fakePlus3Years = getDefaultExpirationDate(3, "Asia/Vladivostok");

		await withFixtureTenant(ORG_VLAT, async (tx) => {
			const [item] = await tx
				.select()
				.from(inventoryItems)
				.where(eq(inventoryItems.id, created.inventoryItemId))
				.limit(1);
			assert.ok(item);
			assert.equal(item.lotNumber, null);
			assert.equal(item.expirationDate, null);

			const [batch] = await tx
				.select()
				.from(stockBatches)
				.where(eq(stockBatches.id, created.batchId))
				.limit(1);
			assert.ok(batch);
			assert.equal(batch.batchNumber, "");
			assert.equal(batch.expirationDate, expectedStockSentinelDate);
			assert.notEqual(batch.expirationDate, fakePlus3Years);

			const [inv] = await tx
				.select()
				.from(inventorySupplierInvoices)
				.where(
					and(
						eq(inventorySupplierInvoices.organizationId, ORG_VLAT),
						eq(inventorySupplierInvoices.invoiceNumber, wbNum),
					),
				)
				.limit(1);
			assert.ok(inv);
			const [invItem] = await tx
				.select()
				.from(inventorySupplierInvoiceItems)
				.where(eq(inventorySupplierInvoiceItems.invoiceId, inv.id))
				.limit(1);
			assert.ok(invItem);
			assert.equal(invItem.batchNumber, null);
			assert.equal(invItem.expirationDate, null);

			const [txRow] = await tx
				.select()
				.from(inventoryTransactions)
				.where(eq(inventoryTransactions.batchId, batch.id))
				.limit(1);
			assert.ok(txRow);
			assert.equal((txRow.notes ?? "").includes("LOT-"), false);
			assert.equal(txRow.metadata?.batchNumber, null);
			assert.equal(txRow.metadata?.expirationDate, null);
			assert.equal(txRow.metadata?.expirationUnknown, true);
		});

		const getWbRes = await app.inject({
			method: "GET",
			url: `/api/inventory/${ORG_VLAT}/waybills`,
			headers: headers(tokenVlat),
		});
		assert.equal(getWbRes.statusCode, 200, getWbRes.body);
		const getWbJson = getWbRes.json<{
			waybills: Array<{ waybillNumber: string; items: Array<{ batchNumber: string; expirationDate: string }> }>;
		}>();
		const honestWb = getWbJson.waybills.find((w) => w.waybillNumber === wbNum);
		assert.ok(honestWb);
		assert.equal(honestWb.items[0]?.batchNumber, "");
		assert.equal(honestWb.items[0]?.expirationDate, "");

		// Real lot & expiration must NOT be overwritten when a subsequent waybill omits them
		const wbWithReal = `WB-REAL-${randomUUID().slice(0, 8)}`;
		const realRes = await app.inject({
			method: "POST",
			url: `/api/inventory/${ORG_VLAT}/acceptance-waybill`,
			headers: headers(tokenVlat, { "Idempotency-Key": generateUuidV7() }),
			payload: {
				waybillNumber: wbWithReal,
				supplierName: "ООО Честный Поставщик",
				receiptDate: "2026-12-29",
				items: [
					{
						inventoryItemId: created.inventoryItemId,
						name: "Перчатки без серии и срока",
						unit: "упак",
						quantity: 2,
						unitPriceKopecks: 50000,
						batchNumber: "REAL-LOT-42",
						expirationDate: "2029-05-15",
					},
				],
			},
		});
		assert.equal(realRes.statusCode, 201, realRes.body);

		const wbOmitAgain = `WB-OMIT2-${randomUUID().slice(0, 8)}`;
		const omitAgainRes = await app.inject({
			method: "POST",
			url: `/api/inventory/${ORG_VLAT}/acceptance-waybill`,
			headers: headers(tokenVlat, { "Idempotency-Key": generateUuidV7() }),
			payload: {
				waybillNumber: wbOmitAgain,
				supplierName: "ООО Честный Поставщик",
				receiptDate: "2026-12-29",
				items: [
					{
						inventoryItemId: created.inventoryItemId,
						name: "Перчатки без серии и срока",
						unit: "упак",
						quantity: 1,
						unitPriceKopecks: 50000,
					},
				],
			},
		});
		assert.equal(omitAgainRes.statusCode, 201, omitAgainRes.body);

		await withFixtureTenant(ORG_VLAT, async (tx) => {
			const [itemAfter] = await tx
				.select()
				.from(inventoryItems)
				.where(eq(inventoryItems.id, created.inventoryItemId))
				.limit(1);
			assert.ok(itemAfter);
			assert.equal(itemAfter.lotNumber, "REAL-LOT-42");
			assert.equal(itemAfter.expirationDate, "2029-05-15");
		});
	});

	it("7. receive-batch, stock PATCH, batch-adjust, receiveGoodsReceiptInvoice, and storno omit fake LOT-/BATCH-/INV-/STORNO- prefixes", async () => {
		const expectedSentinelVlat = resolveUnknownExpirationPlaceholder("Asia/Vladivostok");
		const fakePlus3YearsVlat = getDefaultExpirationDate(3, "Asia/Vladivostok");
		const createdItemIds: string[] = [];

		await withFixtureTenant(ORG_VLAT, async (tx) => {
			for (const name of ["Без серии A", "Без серии B", "Без серии C", "Без серии D"]) {
				const [inserted] = await tx
					.insert(inventoryItems)
					.values({
						organizationId: ORG_VLAT,
						name,
						unit: "шт",
						stockQuantity: "0",
						currentQty: "0",
						lotNumber: null,
						expirationDate: null,
					})
					.returning();
				assert.ok(inserted);
				createdItemIds.push(inserted.id);
			}
		});

		const [itemRecv, itemPatch, itemBatchAdj, itemStorno] = createdItemIds;
		assert.ok(itemRecv && itemPatch && itemBatchAdj && itemStorno);

		// 1. POST /api/inventory/receive-batch
		const recvRes = await app.inject({
			method: "POST",
			url: "/api/inventory/receive-batch",
			headers: headers(tokenVlat, { "Idempotency-Key": generateUuidV7() }),
			payload: { inventoryItemId: itemRecv, quantity: 2 },
		});
		assert.equal(recvRes.statusCode, 201, recvRes.body);
		const recvBody = recvRes.json<{
			message: string;
			expirationUnknown: boolean;
			batch: { id: string; batchNumber: string; expirationDate: string | null; expirationUnknown: boolean };
		}>();
		assert.equal(recvBody.batch.batchNumber, "");
		assert.equal(recvBody.expirationUnknown, true);
		assert.equal(recvBody.batch.expirationUnknown, true);
		assert.equal(recvBody.batch.expirationDate, null);
		assert.equal(recvBody.message.includes("  "), false);

		// 2. PATCH /api/inventory/:orgId/:itemId/stock (+3)
		const patchRes = await app.inject({
			method: "PATCH",
			url: `/api/inventory/${ORG_VLAT}/${itemPatch}/stock`,
			headers: headers(tokenVlat, { "Idempotency-Key": generateUuidV7() }),
			payload: { adjustment: 3 },
		});
		assert.equal(patchRes.statusCode, 200, patchRes.body);

		// 3. POST /api/inventory/:orgId/stock/batch-adjust (+4)
		const adjRes = await app.inject({
			method: "POST",
			url: `/api/inventory/${ORG_VLAT}/stock/batch-adjust`,
			headers: headers(tokenVlat, { "Idempotency-Key": generateUuidV7() }),
			payload: { items: [{ itemId: itemBatchAdj, adjustment: 4 }] },
		});
		assert.equal(adjRes.statusCode, 200, adjRes.body);

		// 4. inventoryQuery.receiveGoodsReceiptInvoice + 5. restoreStockAndBatchesForMaterial
		await withFixtureTenant(ORG_VLAT, async (tx) => {
			const invResult = await inventoryQuery.receiveGoodsReceiptInvoice(tx, {
				organizationId: ORG_VLAT,
				invoiceNumber: "WB-DIRECT-NO-LOT",
				items: [
					{
						inventoryItemId: itemRecv,
						batchNumber: "",
						expirationDate: "",
						quantity: 1,
						unitCostRub: 100,
					},
				],
			});
			assert.equal(invResult.batches[0]?.batchNumber, "");
			assert.equal(invResult.batches[0]?.expirationDate, expectedSentinelVlat);
			assert.notEqual(invResult.batches[0]?.expirationDate, fakePlus3YearsVlat);

			const [stornoItem] = await tx
				.select()
				.from(inventoryItems)
				.where(eq(inventoryItems.id, itemStorno))
				.limit(1);
			assert.ok(stornoItem);
			await restoreStockAndBatchesForMaterial(tx, {
				organizationId: ORG_VLAT,
				targetItem: stornoItem,
				material: { inventoryItemId: itemStorno, name: "Без серии D", quantity: 2 },
				safeVisitId: null,
				effectiveUserId: STAFF_VLAT,
				preferredBatchesByItem: new Map(),
				prelockedMap: new Map([[itemStorno, stornoItem]]),
			});

			for (const id of createdItemIds) {
				const batches = await tx
					.select()
					.from(stockBatches)
					.where(
						and(
							eq(stockBatches.organizationId, ORG_VLAT),
							eq(stockBatches.inventoryItemId, id),
						),
					);
				assert.ok(batches.length >= 1, `Expected batch for item ${id}`);
				for (const b of batches) {
					assert.equal(b.batchNumber, "");
					assert.ok(
						b.expirationDate === expectedSentinelVlat || /^\d{4}-\d{2}-\d{2}$/.test(b.expirationDate),
						`Expected valid sentinel or fallback expirationDate, got ${b.expirationDate}`,
					);
					assert.notEqual(b.expirationDate, fakePlus3YearsVlat);
				}
				const [itemRow] = await tx
					.select()
					.from(inventoryItems)
					.where(eq(inventoryItems.id, id))
					.limit(1);
				assert.equal(itemRow?.lotNumber, null);
			}
		});
	});
});
