import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { pool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	accountingPeriods,
	appointments,
	bankStatements,
	bankStatementTransactions,
	clinics,
	dentalLabPartners,
	labOrderRevisions,
	labOrders,
	labPartnerAccessTokens,
	labSettlementActs,
	organizations,
	patients,
	proactiveClinicalAlerts,
	users,
} from "../../db/schema.js";
import { registerLabExchangeRoutes } from "../../routes/labExchange/index.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "waveV3B2DentalLabExchange";
const ORG_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);

const CLINIC_A_ID = fixtureUuid(NS, 10);
const CLINIC_B_ID = fixtureUuid(NS, 11);

const OWNER_A_ID = fixtureUuid(NS, 20);
const DOCTOR_A_ID = fixtureUuid(NS, 21);
const OWNER_B_ID = fixtureUuid(NS, 22);

const SESSION_OWNER_A_ID = fixtureUuid(NS, 30);
const SESSION_OWNER_B_ID = fixtureUuid(NS, 31);

const PATIENT_A_ID = fixtureUuid(NS, 40);
const ORDER_A1_ID = fixtureUuid(NS, 50);
const ORDER_A2_ID = fixtureUuid(NS, 51);
const ORDER_A3_ID = fixtureUuid(NS, 52);

const APPT_SOON_ID = fixtureUuid(NS, 60);
const APPT_LATE_ID = fixtureUuid(NS, 61);
const APPT_DONE_ORDER_ID = fixtureUuid(NS, 62);

const CLOSED_PERIOD_ID = fixtureUuid(NS, 70);
const BANK_STMT_ID = fixtureUuid(NS, 80);
const BANK_TX_ID = fixtureUuid(NS, 81);
const BANK_TX_MISMATCH_ID = fixtureUuid(NS, 82);

function authHeaders(
	token: string,
	idempotencyKey?: string,
): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
	};
}

function partnerHeaders(
	token: string,
	idempotencyKey?: string,
): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
	};
}

function getCurrentMonthYm(): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone: "UTC",
		year: "numeric",
		month: "2-digit",
	})
		.format(new Date())
		.slice(0, 7);
}

const partnerCreatedSchema = z.object({
	partner: z.object({
		id: z.string().uuid(),
		name: z.string(),
		anonymizePatientFio: z.boolean(),
		defaultSlaDays: z.number(),
	}),
});

const tokenIssuedSchema = z.object({
	token: z.object({
		id: z.string().uuid(),
		tokenPrefix: z.string(),
		labPartnerId: z.string().uuid(),
	}),
	rawToken: z.string().min(10),
});

const partnerOrdersListSchema = z.object({
	partner: z.object({
		id: z.string().uuid(),
		name: z.string(),
		anonymizePatientFio: z.boolean(),
	}),
	orders: z.array(
		z.object({
			id: z.string().uuid(),
			orderNumber: z.string().nullable(),
			patientCipher: z.string(),
			patientDisplayLabel: z.string(),
			patientBirthYear: z.number().nullable(),
			toothFdi: z.string().nullable(),
			colorVita: z.string().nullable(),
			status: z.string(),
			stage: z.string().nullable(),
			clinicalNotes: z.string().nullable(),
			labCostKopecks: z.number(),
		}),
	),
});

const revisionResponseSchema = z.object({
	revision: z.object({
		id: z.string().uuid(),
		revisionNumber: z.number(),
		stage: z.string(),
		faultParty: z.string(),
		deltaCostKopecks: z.number(),
		actorKind: z.string(),
	}),
});

const actResponseSchema = z.object({
	act: z.object({
		id: z.string().uuid(),
		actNumber: z.string(),
		periodYm: z.string(),
		postingPeriodYm: z.string(),
		status: z.string(),
		ordersCount: z.number(),
		warrantyRevisionsCount: z.number(),
		grossCostKopecks: z.number(),
		warrantyDeductionKopecks: z.number(),
		netPayableKopecks: z.number(),
		bankStatementTxId: z.string().uuid().nullable(),
	}),
});

const cadUploadResponseSchema = z.object({
	cadUpload: z.object({
		revisionId: z.string().uuid(),
		revisionNumber: z.number(),
		cadFileAssetId: z.string().uuid(),
		cadFileName: z.string(),
		cadFileFormat: z.string(),
		cadFileSizeBytes: z.number(),
		cadSha256: z.string().length(64),
	}),
});

const slaAlertsResponseSchema = z.object({
	alerts: z.array(
		z.object({
			labOrderId: z.string().uuid(),
			appointmentId: z.string().uuid(),
			hoursUntilAppointment: z.number(),
			orderStatus: z.string(),
			severity: z.enum(["warning", "critical"]),
		}),
	),
});

describe("Wave V3-B2: Digital Dental Lab B2B Exchange (DDL 0318, PG18 6G)", () => {
	let app: FastifyInstance;
	let ownerAToken = "";
	let ownerBToken = "";
	let partnerId = "";
	let partnerRawToken = "";
	let partnerTokenId = "";

	const currentPeriodYm = getCurrentMonthYm();
	const closedPeriodYm = "2024-02";

	before(async () => {
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		app = await createIdempotentTenantTestApp();
		await registerLabExchangeRoutes(app);
		await app.ready();

		await purgeFixtureOrganizations([ORG_ID, ORG_B_ID]);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "ООО Ортодонт Плюс",
					inn: "7705000111",
					clinicMode: "network_clinic",
				})
				.onConflictDoNothing();

			await tx
				.insert(clinics)
				.values({
					id: CLINIC_A_ID,
					organizationId: ORG_ID,
					name: "Клиника А",
					timezone: "Europe/Moscow",
					legalInn: "7705000111",
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values([
					{
						id: OWNER_A_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Клиники А",
						role: "owner",
						email: `owner_a_${ORG_ID.slice(0, 8)}@dente.test`,
						isActive: true,
					},
					{
						id: DOCTOR_A_ID,
						organizationId: ORG_ID,
						fullName: "Ортопед Смирнов И.В.",
						role: "doctor",
						email: `doctor_a_${ORG_ID.slice(0, 8)}@dente.test`,
						isActive: true,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values({
					id: PATIENT_A_ID,
					organizationId: ORG_ID,
					fullName: "Иванов Пётр Сергеевич",
					birthDate: "1985-05-10",
					phone: "+79991112233",
					email: "ivanov.petr@example.ru",
					homeClinicId: CLINIC_A_ID,
					isTrainingSandbox: false,
				})
				.onConflictDoNothing();

			const nowMs = Date.now();
			const soonStart = new Date(nowMs + 8 * 60 * 60 * 1000);
			const lateStart = new Date(nowMs + 48 * 60 * 60 * 1000);
			const doneStart = new Date(nowMs + 4 * 60 * 60 * 1000);

			await tx
				.insert(appointments)
				.values([
					{
						id: APPT_SOON_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_A_ID,
						doctorUserId: DOCTOR_A_ID,
						status: "confirmed",
						startsAt: soonStart,
						endsAt: new Date(soonStart.getTime() + 60 * 60 * 1000),
						diagnosisMkb10: "K02.1",
						isTrainingSandbox: false,
					},
					{
						id: APPT_LATE_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_A_ID,
						doctorUserId: DOCTOR_A_ID,
						status: "planned",
						startsAt: lateStart,
						endsAt: new Date(lateStart.getTime() + 60 * 60 * 1000),
						isTrainingSandbox: false,
					},
					{
						id: APPT_DONE_ORDER_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_A_ID,
						doctorUserId: DOCTOR_A_ID,
						status: "confirmed",
						startsAt: doneStart,
						endsAt: new Date(doneStart.getTime() + 60 * 60 * 1000),
						isTrainingSandbox: false,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(labOrders)
				.values([
					{
						id: ORDER_A1_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_A_ID,
						doctorId: DOCTOR_A_ID,
						doctorName: "Ортопед Смирнов И.В.",
						orderNumber: "ORD-2026-001",
						secureToken: `sec_${ORDER_A1_ID}`,
						toothFdi: "16",
						material: "Диоксид циркония",
						colorVita: "A2",
						status: "in_progress",
						stage: "modeling",
						clinicalNotes:
							"Пациент Иванов Пётр Сергеевич, тел +7 999 111-22-33, email ivanov.petr@example.ru, диагноз K02.1, уступ круговой",
						priceKopecks: 3_500_000n,
						labCostKopecks: 1_500_000n,
						linkedAppointmentId: APPT_SOON_ID,
					},
					{
						id: ORDER_A2_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_A_ID,
						doctorId: DOCTOR_A_ID,
						doctorName: "Ортопед Смирнов И.В.",
						orderNumber: "ORD-2026-002",
						secureToken: `sec_${ORDER_A2_ID}`,
						toothFdi: "16",
						material: "Диоксид циркония (переделка)",
						colorVita: "A2",
						status: "in_progress",
						parentLabOrderId: ORDER_A1_ID,
						isWarranty: true,
						warrantyLiabilityType: "lab_defect",
						priceKopecks: 0n,
						labCostKopecks: 400_000n,
						linkedAppointmentId: APPT_LATE_ID,
					},
					{
						id: ORDER_A3_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_A_ID,
						doctorId: DOCTOR_A_ID,
						doctorName: "Ортопед Смирнов И.В.",
						orderNumber: "ORD-2026-003",
						secureToken: `sec_${ORDER_A3_ID}`,
						toothFdi: "26",
						material: "E.max",
						colorVita: "A1",
						status: "received",
						priceKopecks: 2_500_000n,
						labCostKopecks: 0n,
						linkedAppointmentId: APPT_DONE_ORDER_ID,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(accountingPeriods)
				.values({
					id: CLOSED_PERIOD_ID,
					organizationId: ORG_ID,
					periodMonth: closedPeriodYm,
					startDate: "2024-02-01",
					endDate: "2024-02-29",
					status: "closed",
					closedBy: OWNER_A_ID,
					closedAt: new Date("2024-03-05T10:00:00Z"),
				})
				.onConflictDoNothing();

			await tx
				.insert(bankStatements)
				.values({
					id: BANK_STMT_ID,
					organizationId: ORG_ID,
					uploadedByUserId: OWNER_A_ID,
					sourceFilename: "ztl_statement.txt",
					sourceHash: `hash_${BANK_STMT_ID}`,
					bankAccountNumber: "40702810000000000001",
					periodStart: "2026-01-01",
					periodEnd: "2026-12-31",
				})
				.onConflictDoNothing();

			await tx
				.insert(bankStatementTransactions)
				.values([
					{
						id: BANK_TX_ID,
						organizationId: ORG_ID,
						statementId: BANK_STMT_ID,
						txFingerprint: `fp_${BANK_TX_ID}`,
						documentNumber: "PP-104",
						documentDate: `${currentPeriodYm}-15`,
						direction: "outgoing",
						amountKopecks: 1_800_000n,
						payerName: "ООО Ортодонт Плюс",
						receiverName: "ООО Цифровая ЗТЛ",
						paymentPurpose: "Оплата по акту сверки ЗТЛ",
						matchStatus: "unmatched",
					},
					{
						id: BANK_TX_MISMATCH_ID,
						organizationId: ORG_ID,
						statementId: BANK_STMT_ID,
						txFingerprint: `fp_${BANK_TX_MISMATCH_ID}`,
						documentNumber: "PP-105",
						documentDate: `${currentPeriodYm}-15`,
						direction: "outgoing",
						amountKopecks: 999_999n,
						payerName: "ООО Ортодонт Плюс",
						receiverName: "ООО Цифровая ЗТЛ",
						paymentPurpose: "Ошибочная сумма",
						matchStatus: "unmatched",
					},
				])
				.onConflictDoNothing();
		});

		await withTenantWriteCtx(ORG_B_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_B_ID,
					name: "ООО Чужая Клиника Б",
					inn: "7706000222",
					clinicMode: "solo_doctor",
				})
				.onConflictDoNothing();

			await tx
				.insert(clinics)
				.values({
					id: CLINIC_B_ID,
					organizationId: ORG_B_ID,
					name: "Клиника Б",
					timezone: "Europe/Moscow",
					legalInn: "7706000222",
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values({
					id: OWNER_B_ID,
					organizationId: ORG_B_ID,
					fullName: "Владелец Клиники Б",
					role: "owner",
					email: `owner_b_${ORG_B_ID.slice(0, 8)}@dente.test`,
					isActive: true,
				})
				.onConflictDoNothing();
		});

		ownerAToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				sessionId: SESSION_OWNER_A_ID,
				user: {
					id: OWNER_A_ID,
					fullName: "Владелец Клиники А",
					role: "owner",
				},
			})
		).staffToken;

		ownerBToken = (
			await issueStaffSession({
				organizationId: ORG_B_ID,
				sessionId: SESSION_OWNER_B_ID,
				user: {
					id: OWNER_B_ID,
					fullName: "Владелец Клиники Б",
					role: "owner",
				},
			})
		).staffToken;
	});

	after(async () => {
		await app.close();
		for (const orgId of [ORG_ID, ORG_B_ID]) {
			const orgCadDir = path.resolve(
				process.cwd(),
				".data",
				"lab_exchange_cad",
				orgId,
			);
			try {
				await fs.promises.rm(orgCadDir, { recursive: true, force: true });
			} catch (err: unknown) {
				process.stderr.write(
					`Failed to cleanup test CAD directory ${orgCadDir}: ${String(err)}\n`,
				);
			}
		}
		await purgeFixtureOrganizations([ORG_ID, ORG_B_ID]);
	});

	test("1. Partner CRUD, public_route_index token auth, cross-tenant HTTP & PG18 FORCE RLS isolation", async () => {
		const createPartnerRes = await app.inject({
			method: "POST",
			url: "/api/lab-exchange/partners",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				name: "ООО Цифровая ЗТЛ Эталон",
				inn: "7707888999",
				defaultSlaDays: 4,
				anonymizePatientFio: true,
				catalogPricesJson: [
					{ code: "ZIRCON_CROWN", title: "Коронка диоксид циркония", priceKopecks: 1_500_000, slaDays: 4 },
				],
			},
		});
		assert.equal(createPartnerRes.statusCode, 201);
		const parsedPartner = partnerCreatedSchema.parse(createPartnerRes.json());
		partnerId = parsedPartner.partner.id;
		assert.equal(parsedPartner.partner.anonymizePatientFio, true);

		const issueTokenRes = await app.inject({
			method: "POST",
			url: `/api/lab-exchange/partners/${partnerId}/tokens`,
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				label: "CAD/CAM станок лаборатории",
				scopes: ["orders:read", "orders:write", "cad:read", "cad:write"],
				expiresInDays: 30,
			},
		});
		assert.equal(issueTokenRes.statusCode, 201);
		const parsedToken = tokenIssuedSchema.parse(issueTokenRes.json());
		partnerRawToken = parsedToken.rawToken;
		partnerTokenId = parsedToken.token.id;
		assert.ok(partnerRawToken.startsWith("dlp_"));

		// Проверяем, что триггер синхронизировал токен в public_route_index
		const priCountRes = await pool.query(
			`SELECT COUNT(*)::int AS cnt FROM public.public_route_index WHERE kind = 'lab_partner_token' AND organization_id = $1 AND resource_id = $2`,
			[ORG_ID, partnerTokenId],
		);
		assert.equal(Number(priCountRes.rows[0]?.cnt ?? 0), 1);

		// Привязываем все 3 тестовых наряда клиники А к партнёру
		for (const orderId of [ORDER_A1_ID, ORDER_A2_ID, ORDER_A3_ID]) {
			const assignRes = await app.inject({
				method: "PATCH",
				url: `/api/lab-exchange/orders/${orderId}/assign`,
				headers: authHeaders(ownerAToken, crypto.randomUUID()),
				payload: { labPartnerId: partnerId },
			});
			assert.equal(assignRes.statusCode, 200);
		}

		// Отказ при невалидном или отсутствующем токене партнёра
		const noAuthRes = await app.inject({
			method: "GET",
			url: "/api/lab-exchange/partner/orders",
		});
		assert.equal(noAuthRes.statusCode, 401);

		const badAuthRes = await app.inject({
			method: "GET",
			url: "/api/lab-exchange/partner/orders",
			headers: partnerHeaders("dlp_invalid_token_12345"),
		});
		assert.equal(badAuthRes.statusCode, 401);

		// Изоляция Клиники Б через HTTP
		const crossOrgTokensRes = await app.inject({
			method: "GET",
			url: `/api/lab-exchange/partners/${partnerId}/tokens`,
			headers: authHeaders(ownerBToken),
		});
		assert.equal(crossOrgTokensRes.statusCode, 200);
		assert.deepEqual(crossOrgTokensRes.json(), { tokens: [] });

		const crossOrgAssignRes = await app.inject({
			method: "PATCH",
			url: `/api/lab-exchange/orders/${ORDER_A1_ID}/assign`,
			headers: authHeaders(ownerBToken, crypto.randomUUID()),
			payload: { labCostKopecks: 100 },
		});
		assert.equal(crossOrgAssignRes.statusCode, 404);

		// Проверка FORCE RLS под tx-local не-суперпользователем
		const labTables = [
			"dental_lab_partners",
			"lab_partner_access_tokens",
			"lab_settlement_acts",
			"lab_order_revisions",
		] as const;

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: labTables },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				assert.ok((await tx.select().from(dentalLabPartners)).length >= 1);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B_ID, selectTables: labTables },
			async (tx) => {
				assert.equal((await tx.select().from(dentalLabPartners)).length, 0);
				assert.equal((await tx.select().from(labPartnerAccessTokens)).length, 0);
				assert.equal((await tx.select().from(labSettlementActs)).length, 0);
				assert.equal((await tx.select().from(labOrderRevisions)).length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: labTables },
			async (tx) => {
				const unscoped = await tx
					.select({ id: dentalLabPartners.id })
					.from(dentalLabPartners)
					.where(eq(dentalLabPartners.organizationId, ORG_ID));
				assert.equal(unscoped.length, 0);
			},
		);
	});

	test("2. 152-FZ patient PII anonymization on partner B2B portal", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/lab-exchange/partner/orders",
			headers: partnerHeaders(partnerRawToken),
		});
		assert.equal(res.statusCode, 200);
		const body = partnerOrdersListSchema.parse(res.json());
		assert.equal(body.orders.length, 3);

		const rawText = JSON.stringify(body);
		assert.equal(rawText.includes("Иванов"), false);
		assert.equal(rawText.includes("Пётр"), false);
		assert.equal(rawText.includes("Сергеевич"), false);
		assert.equal(rawText.includes("9991112233"), false);
		assert.equal(rawText.includes("111-22-33"), false);
		assert.equal(rawText.includes("ivanov.petr@example.ru"), false);
		assert.equal(rawText.includes("K02.1"), false);
		assert.equal(rawText.includes("1985-05-10"), false);

		const order1 = body.orders.find((o) => o.id === ORDER_A1_ID);
		assert.ok(order1);
		assert.ok(order1.patientCipher.startsWith("ЗТЛ-"));
		assert.ok(order1.patientDisplayLabel.startsWith("Пациент "));
		assert.equal(order1.patientBirthYear, null);
		assert.equal(order1.toothFdi, "16");
		assert.equal(order1.colorVita, "A2");
		assert.ok(order1.clinicalNotes?.includes("уступ круговой"));

		// Этап изготовления обновляется партнёром
		const stageRes = await app.inject({
			method: "PATCH",
			url: `/api/lab-exchange/partner/orders/${ORDER_A1_ID}/stage`,
			headers: partnerHeaders(partnerRawToken, crypto.randomUUID()),
			payload: {
				stage: "glaze",
				labComments: "Глазуровка завершена, готово к отправке",
			},
		});
		assert.equal(stageRes.statusCode, 200);
	});

	test("3. Warranty remake (fault_party='lab', delta=0), settlement acts, closed accounting period & bank reconciliation", async () => {
		// Мутационная защита: гарантийная переделка по вине лаборатории с ненулевой ценой ЗАПРЕЩЕНА
		const badWarrantyRes = await app.inject({
			method: "POST",
			url: `/api/lab-exchange/orders/${ORDER_A1_ID}/revisions`,
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				stage: "remake_warranty",
				faultParty: "lab",
				deltaCostKopecks: 250_000,
				comment: "Попытка выставить плату за брак лаборатории",
			},
		});
		assert.equal(badWarrantyRes.statusCode, 400);

		// Доплата за дополнительную примерку (коррекция клиники +300_000 коп.)
		const corrRevRes = await app.inject({
			method: "POST",
			url: `/api/lab-exchange/orders/${ORDER_A1_ID}/revisions`,
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				stage: "correction",
				faultParty: "clinic_doctor",
				deltaCostKopecks: 300_000,
				comment: "Индивидуальный абатмент по согласованию",
			},
		});
		assert.equal(corrRevRes.statusCode, 201);
		assert.equal(revisionResponseSchema.parse(corrRevRes.json()).revision.deltaCostKopecks, 300_000);

		// Честная гарантийная переделка от партнёра: fault_party='lab', delta_cost_kopecks=0
		const warrantyRevRes = await app.inject({
			method: "POST",
			url: `/api/lab-exchange/partner/orders/${ORDER_A1_ID}/revisions`,
			headers: partnerHeaders(partnerRawToken, crypto.randomUUID()),
			payload: {
				stage: "remake_warranty",
				faultParty: "lab",
				deltaCostKopecks: 0,
				comment: "Бесплатная переделка скола керамики по гарантии ЗТЛ",
			},
		});
		assert.equal(warrantyRevRes.statusCode, 201);
		const parsedWarrantyRev = revisionResponseSchema.parse(warrantyRevRes.json());
		assert.equal(parsedWarrantyRev.revision.deltaCostKopecks, 0);
		assert.equal(parsedWarrantyRev.revision.faultParty, "lab");

		// Отказ при попытке сформировать акт прямо в закрытом периоде 2024-02 (нельзя переписывать прошлый P&L!)
		const closedActRes = await app.inject({
			method: "POST",
			url: "/api/lab-exchange/acts/generate",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				labPartnerId: partnerId,
				periodYm: closedPeriodYm,
			},
		});
		assert.equal(closedActRes.statusCode, 409);
		assert.equal(closedActRes.json().error, "AccountingPeriodClosed");

		// Формируем акт за открытый текущий месяц:
		// Order 1 (1_500_000) + correction (+300_000) + Order 2 warranty lab_defect (400_000, deducted!)
		// => gross = 2_200_000, warrantyDeduction = 400_000, netPayable = 1_800_000
		const genActRes = await app.inject({
			method: "POST",
			url: "/api/lab-exchange/acts/generate",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {
				labPartnerId: partnerId,
				periodYm: currentPeriodYm,
				notes: "Ежемесячный акт сверки",
			},
		});
		assert.equal(genActRes.statusCode, 201);
		const generated = actResponseSchema.parse(genActRes.json()).act;
		assert.equal(generated.grossCostKopecks, 2_200_000);
		assert.equal(generated.warrantyDeductionKopecks, 400_000);
		assert.equal(generated.netPayableKopecks, 1_800_000);
		assert.equal(generated.status, "draft");
		assert.ok(generated.warrantyRevisionsCount >= 1);

		// Утверждаем акт
		const approveRes = await app.inject({
			method: "POST",
			url: `/api/lab-exchange/acts/${generated.id}/approve`,
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: {},
		});
		assert.equal(approveRes.statusCode, 200);
		assert.equal(actResponseSchema.parse(approveRes.json()).act.status, "approved");

		// Несовпадающая сумма банковской выписки отклоняется
		const mismatchReconcileRes = await app.inject({
			method: "POST",
			url: `/api/lab-exchange/acts/${generated.id}/reconcile-payment`,
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: { bankStatementTxId: BANK_TX_MISMATCH_ID },
		});
		assert.equal(mismatchReconcileRes.statusCode, 409);

		// Точное сопоставление платежа по выписке
		const reconcileRes = await app.inject({
			method: "POST",
			url: `/api/lab-exchange/acts/${generated.id}/reconcile-payment`,
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: { bankStatementTxId: BANK_TX_ID },
		});
		assert.equal(reconcileRes.statusCode, 200);
		const paidAct = actResponseSchema.parse(reconcileRes.json()).act;
		assert.equal(paidAct.status, "paid");
		assert.equal(paidAct.bankStatementTxId, BANK_TX_ID);

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [bankTx] = await tx
				.select({ matchStatus: bankStatementTransactions.matchStatus })
				.from(bankStatementTransactions)
				.where(eq(bankStatementTransactions.id, BANK_TX_ID));
			assert.equal(bankTx?.matchStatus, "matched");
		});
	});

	test("4. Streaming 64 KiB CAD STL upload & download via pipeline with SHA-256 and <15 MB heap delta", async () => {
		const totalBytes = 24 * 1024 * 1024;
		const chunkSize = 64 * 1024;
		const chunkTemplate = Buffer.alloc(chunkSize, 0x5a);
		const expectedHasher = crypto.createHash("sha256");

		let emitted = 0;
		const uploadStream = new Readable({
			highWaterMark: chunkSize,
			read() {
				if (emitted >= totalBytes) {
					this.push(null);
					return;
				}
				const toSend = Math.min(chunkSize, totalBytes - emitted);
				const slice = toSend === chunkSize ? chunkTemplate : chunkTemplate.subarray(0, toSend);
				expectedHasher.update(slice);
				emitted += toSend;
				this.push(slice);
			},
		});

		const heapBefore = process.memoryUsage().heapUsed;
		const uploadRes = await app.inject({
			method: "POST",
			url: `/api/lab-exchange/partner/orders/${ORDER_A1_ID}/cad-stream?fileName=crown_16.stl&stage=try_in`,
			headers: {
				...partnerHeaders(partnerRawToken, crypto.randomUUID()),
				"content-type": "model/stl",
			},
			payload: uploadStream,
		});
		const heapAfterUpload = process.memoryUsage().heapUsed;
		const heapDeltaMb = (heapAfterUpload - heapBefore) / (1024 * 1024);

		assert.equal(uploadRes.statusCode, 201);
		const parsedUpload = cadUploadResponseSchema.parse(uploadRes.json()).cadUpload;
		const expectedSha256 = expectedHasher.digest("hex");
		assert.equal(parsedUpload.cadFileSizeBytes, totalBytes);
		assert.equal(parsedUpload.cadSha256, expectedSha256);
		assert.equal(parsedUpload.cadFileFormat, "stl");
		assert.ok(
			heapDeltaMb < 15,
			`Expected streaming heap delta < 15 MB, got ${heapDeltaMb.toFixed(2)} MB`,
		);

		const downloadRes = await app.inject({
			method: "GET",
			url: `/api/lab-exchange/partner/orders/${ORDER_A1_ID}/cad-stream?assetId=${parsedUpload.cadFileAssetId}`,
			headers: partnerHeaders(partnerRawToken),
		});
		assert.equal(downloadRes.statusCode, 200);
		assert.equal(downloadRes.headers["x-cad-sha256"], expectedSha256);
		assert.equal(Number(downloadRes.headers["content-length"]), totalBytes);
		const downloadedSha256 = crypto
			.createHash("sha256")
			.update(downloadRes.rawPayload)
			.digest("hex");
		assert.equal(downloadedSha256, expectedSha256);

		// Клиника также получает поток по defineStreamRoute с проверкой прав и SHA-256
		const clinicDownloadRes = await app.inject({
			method: "GET",
			url: `/api/lab-exchange/orders/${ORDER_A1_ID}/cad-stream?assetId=${parsedUpload.cadFileAssetId}`,
			headers: authHeaders(ownerAToken),
		});
		assert.equal(clinicDownloadRes.statusCode, 200);
		assert.equal(clinicDownloadRes.headers["x-cad-sha256"], expectedSha256);
	});

	test("5. 24h SLA detector & partner token revocation via public_route_index", async () => {
		const scanRes = await app.inject({
			method: "POST",
			url: "/api/lab-exchange/sla-alerts/scan",
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
			payload: { windowHours: 24 },
		});
		assert.equal(scanRes.statusCode, 200);
		const parsedAlerts = slaAlertsResponseSchema.parse(scanRes.json());
		assert.equal(parsedAlerts.alerts.length, 1);
		assert.equal(parsedAlerts.alerts[0]?.labOrderId, ORDER_A1_ID);
		assert.equal(parsedAlerts.alerts[0]?.appointmentId, APPT_SOON_ID);

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const persisted = await tx
				.select()
				.from(proactiveClinicalAlerts)
				.where(
					and(
						eq(proactiveClinicalAlerts.organizationId, ORG_ID),
						eq(proactiveClinicalAlerts.appointmentId, APPT_SOON_ID),
					),
				);
			assert.equal(persisted.length, 1);
		});

		// Отзываем токен партнёра: триггер обязан мгновенно удалить его из public_route_index
		const revokeRes = await app.inject({
			method: "POST",
			url: `/api/lab-exchange/tokens/${partnerTokenId}/revoke`,
			headers: authHeaders(ownerAToken, crypto.randomUUID()),
		});
		assert.equal(revokeRes.statusCode, 200);

		const priAfterRevoke = await pool.query(
			`SELECT COUNT(*)::int AS cnt FROM public.public_route_index WHERE kind = 'lab_partner_token' AND organization_id = $1 AND resource_id = $2`,
			[ORG_ID, partnerTokenId],
		);
		assert.equal(Number(priAfterRevoke.rows[0]?.cnt ?? 0), 0);

		const rejectedAfterRevokeRes = await app.inject({
			method: "GET",
			url: "/api/lab-exchange/partner/orders",
			headers: partnerHeaders(partnerRawToken),
		});
		assert.equal(rejectedAfterRevokeRes.statusCode, 401);
	});
});
