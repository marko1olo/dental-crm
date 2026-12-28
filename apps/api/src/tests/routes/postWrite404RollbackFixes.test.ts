import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { pool } from "../../db/client.js";
import { runDetachedInTenantCtx, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	auditEvents,
	clinicalAuditLogs,
	clinics,
	crmLeadStageHistory,
	crmLeads,
	idempotencyKeys,
	inventoryItems,
	organizations,
	patientCommunicationConsents,
	patients,
	procedureMaterialRules,
	procedureTechCardItems,
	procedureTechCards,
	proactiveClinicalAlerts,
	serviceCatalogItems,
	users,
} from "../../db/schema.js";
import { clearInMemoryIdempotencyCache } from "../../plugins/idempotencyModules/idempotencyStorageEngine.js";
import { procedureRuleRoutes } from "../../routes/inventory/procedureRuleRoutes.js";
import { registerLeadCrudRoutes } from "../../routes/leadsModules/leadCrudRoutes.js";
import { registerEndoRoutes } from "../../routes/odontogram/endoRoutes.js";
import { registerRevenueAutopilotRoutes } from "../../routes/revenueAutopilotRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `postWrite404RollbackFixes-${crypto.randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 10);
const ADMIN_ID = fixtureUuid(NS, 20);
const INVESTOR_OWNER_ID = fixtureUuid(NS, 21);
const SESSION_ADMIN_ID = fixtureUuid(NS, 30);
const SESSION_INVESTOR_ID = fixtureUuid(NS, 31);
const PATIENT_ID = fixtureUuid(NS, 40);
const SERVICE_ID = fixtureUuid(NS, 50);
const ITEM_ID = fixtureUuid(NS, 51);
const TECH_CARD_ID = fixtureUuid(NS, 52);
const TECH_CARD_ITEM_ID = fixtureUuid(NS, 53);
const RULE_ID = fixtureUuid(NS, 54);
const ALERT_ID = fixtureUuid(NS, 60);
const LEAD_ID = fixtureUuid(NS, 70);
const LEAD_HISTORY_ID = fixtureUuid(NS, 71);

function headers(token: string, idempotencyKey: string): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		"content-type": "application/json",
		"idempotency-key": idempotencyKey,
	};
}

function deleteHeaders(token: string, idempotencyKey: string): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		"idempotency-key": idempotencyKey,
	};
}

function readJsonRecord(raw: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(raw);
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		return {};
	}
	return Object.fromEntries(Object.entries(parsed));
}

function extractSqlText(arg: unknown): string {
	if (typeof arg === "string") return arg;
	if (typeof arg === "object" && arg !== null && "text" in arg) {
		return String(Reflect.get(arg, "text"));
	}
	return "";
}

async function withRealPoolQueryHook<T>(
	options: {
		match: RegExp;
		once?: boolean;
		onMatch: (
			origQuery: (...qArgs: unknown[]) => unknown,
			client: object,
			qArgs: unknown[],
		) => unknown;
	},
	fn: () => Promise<T>,
): Promise<{ result: T; triggeredCount: number; totalConnects: number }> {
	let triggeredCount = 0;
	let totalConnects = 0;
	const origConnect = pool.connect.bind(pool);
	const origQueryByClient = new WeakMap<object, (...qArgs: unknown[]) => unknown>();
	const patchedClients: object[] = [];

	Reflect.set(pool, "connect", async (...args: unknown[]) => {
		totalConnects += 1;
		const client = await Reflect.apply(origConnect, pool, args);
		if (
			client &&
			typeof client === "object" &&
			"query" in client &&
			typeof Reflect.get(client, "query") === "function" &&
			!origQueryByClient.has(client)
		) {
			const origQuery = Reflect.get(client, "query") as (...qArgs: unknown[]) => unknown;
			origQueryByClient.set(client, origQuery);
			patchedClients.push(client);
			Reflect.set(client, "query", (...qArgs: unknown[]) => {
				const sqlText = extractSqlText(qArgs[0]);
				const shouldTrigger =
					options.match.test(sqlText) && (!options.once || triggeredCount === 0);
				if (shouldTrigger) {
					triggeredCount += 1;
					return options.onMatch(origQuery, client, qArgs);
				}
				return Reflect.apply(origQuery, client, qArgs);
			});
		}
		return client;
	});

	try {
		const result = await fn();
		return { result, triggeredCount, totalConnects };
	} finally {
		for (const client of patchedClients) {
			const origQuery = origQueryByClient.get(client);
			if (origQuery) {
				Reflect.set(client, "query", origQuery);
			}
		}
		Reflect.set(pool, "connect", origConnect);
	}
}

async function countPoolConnects<T>(fn: () => Promise<T>): Promise<{ result: T; connects: number }> {
	let connects = 0;
	const origConnect = pool.connect.bind(pool);
	Reflect.set(pool, "connect", async (...args: unknown[]) => {
		connects += 1;
		return Reflect.apply(origConnect, pool, args);
	});
	try {
		const result = await fn();
		return { result, connects };
	} finally {
		Reflect.set(pool, "connect", origConnect);
	}
}

async function countIdempotencyKeyRows(key: string): Promise<number> {
	return withTenantReadCtx(ORG_ID, async (tx) => {
		const rows = await tx
			.select({ id: idempotencyKeys.id })
			.from(idempotencyKeys)
			.where(
				and(
					eq(idempotencyKeys.clinicId, ORG_ID),
					eq(idempotencyKeys.key, key),
				),
			);
		return rows.length;
	});
}

describe("Post-write 404 rollback fixes & endoRoutes nested TX removal (live PG18)", () => {
	let app: FastifyInstance;
	let adminToken = "";
	let investorOwnerToken = "";
	let clinicOnlyToken = "";
	const origBroadcast = wsBroker.broadcastToOrganization.bind(wsBroker);
	let leadUpdatedBroadcasts = 0;
	let leadDeletedBroadcasts = 0;

	before(async () => {
		clearInMemoryIdempotencyCache();
		await purgeFixtureOrganizations([ORG_ID]);

		wsBroker.broadcastToOrganization = (orgId, message, branchId) => {
			const msgType = Reflect.get(message, "type");
			if (msgType === "LEAD_UPDATED") leadUpdatedBroadcasts += 1;
			if (msgType === "LEAD_DELETED") leadDeletedBroadcasts += 1;
			return origBroadcast(orgId, message, branchId);
		};

		app = await createIdempotentTenantTestApp();
		await app.register(procedureRuleRoutes, { prefix: "/api/inventory" });
		await registerRevenueAutopilotRoutes(app);
		registerLeadCrudRoutes(app);
		registerEndoRoutes(app);
		await app.ready();

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Тест PostWrite404",
				inn: "7701234599",
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал Основной PostWrite404",
				legalInn: "7701234599",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: ADMIN_ID,
					organizationId: ORG_ID,
					email: `admin-${ORG_ID.slice(0, 8)}@dente.local`,
					fullName: "Администратор PostWrite404",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				},
				{
					id: INVESTOR_OWNER_ID,
					organizationId: ORG_ID,
					email: `inv-${ORG_ID.slice(0, 8)}@dente.local`,
					fullName: "Владелец Инвестор PostWrite404",
					role: "owner",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент PostWrite404",
				phone: "+79005551100",
				status: "active",
			});
			await tx.insert(serviceCatalogItems).values({
				id: SERVICE_ID,
				organizationId: ORG_ID,
				code: "TEST-BOM-01",
				title: "Тестовая услуга BOM",
				priceKopecks: 200_000n,
				basePriceKopecks: 200_000n,
				durationMinutes: 30,
				isActive: true,
			});
			await tx.insert(inventoryItems).values({
				id: ITEM_ID,
				organizationId: ORG_ID,
				name: "Тестовый расходник BOM",
				category: "material",
				unit: "шт",
			});
			await tx.insert(procedureTechCards).values({
				id: TECH_CARD_ID,
				organizationId: ORG_ID,
				serviceId: SERVICE_ID,
				serviceCode: "TEST-BOM-01",
				title: "Техкарта TEST-BOM-01",
				status: "active",
				version: 1,
			});
			await tx.insert(procedureTechCardItems).values({
				id: TECH_CARD_ITEM_ID,
				techCardId: TECH_CARD_ID,
				inventoryItemId: ITEM_ID,
				quantity: "1.0000",
				unit: "шт",
			});
			await tx.insert(procedureMaterialRules).values({
				id: RULE_ID,
				organizationId: ORG_ID,
				serviceId: SERVICE_ID,
				inventoryItemId: ITEM_ID,
				serviceCode: "TEST-BOM-01",
				materialItemId: ITEM_ID,
				materialName: "Тестовый расходник BOM",
				quantityToDeduct: "1.0000",
				requiredQty: "1.0000",
			});
			await tx.insert(patientCommunicationConsents).values({
				id: fixtureUuid(NS, 61),
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				channel: "telegram",
				scope: "marketing",
				state: "revoked",
				source: "inbound_stop_decisions",
				evidence: "Стоп-слово пациента",
			});
			await tx.insert(proactiveClinicalAlerts).values({
				id: ALERT_ID,
				organizationId: ORG_ID,
				alertDomain: "patient_reply_opt_out",
				dedupeKey: `pw404-optout:${ALERT_ID}`,
				patientId: PATIENT_ID,
				severity: "warning",
				title: "Автоотписка пациента",
				message: "Пациент отправил СТОП",
				payloadJson: { channel: "telegram" },
				status: "active",
			});
			await tx.insert(crmLeads).values({
				id: LEAD_ID,
				organizationId: ORG_ID,
				name: "Лид PostWrite404",
				phone: "+79005551122",
				status: "new",
			});
			await tx.insert(crmLeadStageHistory).values({
				id: LEAD_HISTORY_ID,
				organizationId: ORG_ID,
				leadId: LEAD_ID,
				fromStage: null,
				toStage: "new",
				changedByUserId: ADMIN_ID,
				durationSeconds: 0,
			});
		});

		adminToken = (
			await issueStaffSession({
				sessionId: SESSION_ADMIN_ID,
				organizationId: ORG_ID,
				user: {
					id: ADMIN_ID,
					fullName: "Администратор PostWrite404",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		investorOwnerToken = (
			await issueStaffSession({
				sessionId: SESSION_INVESTOR_ID,
				organizationId: ORG_ID,
				user: {
					id: INVESTOR_OWNER_ID,
					fullName: "Владелец Инвестор PostWrite404",
					role: "owner",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				},
			})
		).staffToken;
		clinicOnlyToken = signToken({ organizationId: ORG_ID }, authTokenSecret(), 3600);
	});

	after(async () => {
		wsBroker.broadcastToOrganization = origBroadcast;
		await app.close();
		clearInMemoryIdempotencyCache();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. procedureRuleRoutes DELETE /:orgId/rules/:ruleId rolls back on concurrent-delete 404 and mid-TX failure (idempotency_keys === 0)", async () => {
		// 1a. Concurrent delete race: rule deleted right before DELETE procedure_material_rules
		const raceKey = crypto.randomUUID();
		const raceRes = await withRealPoolQueryHook(
			{
				match: /delete\s+from\s+"?procedure_material_rules"?/i,
				once: true,
				onMatch: async (origQuery, client, qArgs) => {
					await runDetachedInTenantCtx(ORG_ID, async (otherTx) => {
						await otherTx
							.delete(procedureMaterialRules)
							.where(
								and(
									eq(procedureMaterialRules.id, RULE_ID),
									eq(procedureMaterialRules.organizationId, ORG_ID),
								),
							);
					});
					return Reflect.apply(origQuery, client, qArgs);
				},
			},
			() =>
				app.inject({
					method: "DELETE",
					url: `/api/inventory/${ORG_ID}/rules/${RULE_ID}`,
					headers: deleteHeaders(adminToken, raceKey),
				}),
		);
		assert.equal(raceRes.triggeredCount, 1);
		assert.equal(raceRes.result.statusCode, 404, raceRes.result.body);
		assert.equal(readJsonRecord(raceRes.result.body).error, "Rule not found");
		assert.equal(
			await countIdempotencyKeyRows(raceKey),
			0,
			"404 on DELETE rule MUST roll back idempotency_keys",
		);
		const cardItemsAfterRace = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: procedureTechCardItems.id })
				.from(procedureTechCardItems)
				.where(eq(procedureTechCardItems.techCardId, TECH_CARD_ID)),
		);
		assert.equal(
			cardItemsAfterRace.length,
			1,
			"procedure_tech_card_items MUST remain intact when rule delete returns 404",
		);

		// Restore rule for post-write failure test & happy-path delete
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(procedureMaterialRules).values({
				id: RULE_ID,
				organizationId: ORG_ID,
				serviceId: SERVICE_ID,
				inventoryItemId: ITEM_ID,
				serviceCode: "TEST-BOM-01",
				materialItemId: ITEM_ID,
				materialName: "Тестовый расходник BOM",
				quantityToDeduct: "1.0000",
				requiredQty: "1.0000",
			});
		});

		// 1b. Mid-TX failure on DELETE procedure_tech_card_items rolls back DELETE procedure_material_rules
		const faultKey = crypto.randomUUID();
		const faultRes = await withRealPoolQueryHook(
			{
				match: /delete\s+from\s+"?procedure_tech_card_items"?/i,
				once: true,
				onMatch: () => Promise.reject(new Error("Simulated mid-TX tech card delete failure")),
			},
			() =>
				app.inject({
					method: "DELETE",
					url: `/api/inventory/${ORG_ID}/rules/${RULE_ID}`,
					headers: deleteHeaders(adminToken, faultKey),
				}),
		);
		assert.equal(faultRes.triggeredCount, 1);
		assert.equal(faultRes.result.statusCode, 500, faultRes.result.body);
		assert.equal(await countIdempotencyKeyRows(faultKey), 0);
		const rulesAfterFault = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: procedureMaterialRules.id })
				.from(procedureMaterialRules)
				.where(eq(procedureMaterialRules.id, RULE_ID)),
		);
		assert.equal(rulesAfterFault.length, 1, "procedure_material_rules MUST roll back on mid-TX error");

		// 1c. Happy path deletes both rule and tech card item atomically
		const okRes = await app.inject({
			method: "DELETE",
			url: `/api/inventory/${ORG_ID}/rules/${RULE_ID}`,
			headers: deleteHeaders(adminToken, faultKey),
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		const [rulesAfterOk, cardItemsAfterOk] = await withTenantReadCtx(ORG_ID, async (tx) => [
			await tx
				.select({ id: procedureMaterialRules.id })
				.from(procedureMaterialRules)
				.where(eq(procedureMaterialRules.id, RULE_ID)),
			await tx
				.select({ id: procedureTechCardItems.id })
				.from(procedureTechCardItems)
				.where(eq(procedureTechCardItems.techCardId, TECH_CARD_ID)),
		]);
		assert.equal(rulesAfterOk.length, 0);
		assert.equal(cardItemsAfterOk.length, 0);
	});

	it("2. revenueAutopilotRoutes POST /alerts/:id/acknowledge protects 38-FZ consent on concurrent-delete 404 and mid-TX failure", async () => {
		// 2a. Concurrent delete race: alert vanishes right before UPDATE proactive_clinical_alerts
		const raceKey = crypto.randomUUID();
		const raceRes = await withRealPoolQueryHook(
			{
				match: /update\s+"?proactive_clinical_alerts"?/i,
				once: true,
				onMatch: async (origQuery, client, qArgs) => {
					await runDetachedInTenantCtx(ORG_ID, async (otherTx) => {
						await otherTx
							.delete(proactiveClinicalAlerts)
							.where(
								and(
									eq(proactiveClinicalAlerts.id, ALERT_ID),
									eq(proactiveClinicalAlerts.organizationId, ORG_ID),
								),
							);
					});
					return Reflect.apply(origQuery, client, qArgs);
				},
			},
			() =>
				app.inject({
					method: "POST",
					url: `/api/revenue/alerts/${ALERT_ID}/acknowledge`,
					headers: headers(adminToken, raceKey),
					payload: { resolution: "restore_consent" },
				}),
		);
		assert.equal(raceRes.triggeredCount, 1);
		assert.equal(raceRes.result.statusCode, 404, raceRes.result.body);
		assert.equal(readJsonRecord(raceRes.result.body).error, "NotFound");
		assert.equal(
			await countIdempotencyKeyRows(raceKey),
			0,
			"404 on acknowledge alert MUST roll back idempotency_keys",
		);
		const [consentAfterRace] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ state: patientCommunicationConsents.state, source: patientCommunicationConsents.source })
				.from(patientCommunicationConsents)
				.where(
					and(
						eq(patientCommunicationConsents.organizationId, ORG_ID),
						eq(patientCommunicationConsents.patientId, PATIENT_ID),
					),
				),
		);
		assert.equal(
			consentAfterRace?.state,
			"revoked",
			"38-FZ consent MUST stay revoked when alert acknowledge returns 404",
		);
		assert.equal(consentAfterRace?.source, "inbound_stop_decisions");

		// Restore alert for mid-TX failure test & happy path
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(proactiveClinicalAlerts).values({
				id: ALERT_ID,
				organizationId: ORG_ID,
				alertDomain: "patient_reply_opt_out",
				dedupeKey: `pw404-optout:${ALERT_ID}`,
				patientId: PATIENT_ID,
				severity: "warning",
				title: "Автоотписка пациента",
				message: "Пациент отправил СТОП",
				payloadJson: { channel: "telegram" },
				status: "active",
			});
		});

		// 2b. Mid-TX failure on UPDATE patient_communication_consents rolls back alert acknowledge
		const faultKey = crypto.randomUUID();
		const faultRes = await withRealPoolQueryHook(
			{
				match: /update\s+"?patient_communication_consents"?/i,
				once: true,
				onMatch: () => Promise.reject(new Error("Simulated mid-TX consent update failure")),
			},
			() =>
				app.inject({
					method: "POST",
					url: `/api/revenue/alerts/${ALERT_ID}/acknowledge`,
					headers: headers(adminToken, faultKey),
					payload: { resolution: "restore_consent" },
				}),
		);
		assert.equal(faultRes.triggeredCount, 1);
		assert.equal(faultRes.result.statusCode, 500, faultRes.result.body);
		assert.equal(await countIdempotencyKeyRows(faultKey), 0);
		const [alertAfterFault] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ status: proactiveClinicalAlerts.status })
				.from(proactiveClinicalAlerts)
				.where(eq(proactiveClinicalAlerts.id, ALERT_ID)),
		);
		assert.equal(alertAfterFault?.status, "active", "Alert MUST remain active when consent update fails");

		// 2c. Happy path acknowledges alert AND restores 38-FZ consent atomically
		const okRes = await app.inject({
			method: "POST",
			url: `/api/revenue/alerts/${ALERT_ID}/acknowledge`,
			headers: headers(adminToken, faultKey),
			payload: { resolution: "restore_consent" },
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		const [alertAfterOk, consentAfterOk] = await withTenantReadCtx(ORG_ID, async (tx) => [
			(
				await tx
					.select({ status: proactiveClinicalAlerts.status })
					.from(proactiveClinicalAlerts)
					.where(eq(proactiveClinicalAlerts.id, ALERT_ID))
			)[0],
			(
				await tx
					.select({ state: patientCommunicationConsents.state, source: patientCommunicationConsents.source })
					.from(patientCommunicationConsents)
					.where(eq(patientCommunicationConsents.patientId, PATIENT_ID))
			)[0],
		]);
		assert.equal(alertAfterOk?.status, "acknowledged");
		assert.equal(consentAfterOk?.state, "granted");
		assert.equal(consentAfterOk?.source, "staff_alert_review");
	});

	it("3. leadCrudRoutes DELETE & PATCH roll back crm_lead_stage_history & idempotency_keys on 404 and mid-TX failure", async () => {
		// 3a. DELETE missing lead returns 404 and does NOT poison idempotency_keys
		const missingKey = crypto.randomUUID();
		const missingRes = await app.inject({
			method: "DELETE",
			url: `/api/leads/${crypto.randomUUID()}`,
			headers: deleteHeaders(adminToken, missingKey),
		});
		assert.equal(missingRes.statusCode, 404, missingRes.body);
		assert.equal(readJsonRecord(missingRes.body).error, "LeadNotFound");
		assert.equal(
			await countIdempotencyKeyRows(missingKey),
			0,
			"DELETE missing lead 404 MUST NOT poison idempotency_keys",
		);

		// 3b. PATCH stage transition failure after INSERT crm_lead_stage_history rolls back history & WS
		leadUpdatedBroadcasts = 0;
		const patchFaultKey = crypto.randomUUID();
		const patchFaultRes = await withRealPoolQueryHook(
			{
				match: /update\s+"?crm_leads"?/i,
				once: true,
				onMatch: () => Promise.reject(new Error("Simulated mid-TX lead update failure")),
			},
			() =>
				app.inject({
					method: "PATCH",
					url: `/api/leads/${LEAD_ID}`,
					headers: headers(adminToken, patchFaultKey),
					payload: { status: "contacted" },
				}),
		);
		assert.equal(patchFaultRes.triggeredCount, 1);
		assert.equal(patchFaultRes.result.statusCode, 500, patchFaultRes.result.body);
		assert.equal(leadUpdatedBroadcasts, 0);
		assert.equal(await countIdempotencyKeyRows(patchFaultKey), 0);
		const historyAfterPatchFault = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: crmLeadStageHistory.id })
				.from(crmLeadStageHistory)
				.where(eq(crmLeadStageHistory.leadId, LEAD_ID)),
		);
		assert.equal(
			historyAfterPatchFault.length,
			1,
			"crm_lead_stage_history INSERT MUST roll back on PATCH failure",
		);

		// 3c. DELETE failure on crm_leads after DELETE crm_lead_stage_history rolls back history deletion & WS
		leadDeletedBroadcasts = 0;
		const delFaultKey = crypto.randomUUID();
		const delFaultRes = await withRealPoolQueryHook(
			{
				match: /delete\s+from\s+"?crm_leads"?/i,
				once: true,
				onMatch: () => Promise.reject(new Error("Simulated mid-TX lead delete failure")),
			},
			() =>
				app.inject({
					method: "DELETE",
					url: `/api/leads/${LEAD_ID}`,
					headers: deleteHeaders(adminToken, delFaultKey),
				}),
		);
		assert.equal(delFaultRes.triggeredCount, 1);
		assert.equal(delFaultRes.result.statusCode, 500, delFaultRes.result.body);
		assert.equal(leadDeletedBroadcasts, 0);
		assert.equal(await countIdempotencyKeyRows(delFaultKey), 0);
		const [historyAfterDelFault, leadsAfterDelFault] = await withTenantReadCtx(ORG_ID, async (tx) => [
			await tx
				.select({ id: crmLeadStageHistory.id })
				.from(crmLeadStageHistory)
				.where(eq(crmLeadStageHistory.leadId, LEAD_ID)),
			await tx
				.select({ id: crmLeads.id })
				.from(crmLeads)
				.where(eq(crmLeads.id, LEAD_ID)),
		]);
		assert.equal(historyAfterDelFault.length, 1, "crm_lead_stage_history DELETE MUST roll back");
		assert.equal(leadsAfterDelFault.length, 1);

		// 3d. Happy path DELETE removes history and lead atomically & emits LEAD_DELETED once
		const okRes = await app.inject({
			method: "DELETE",
			url: `/api/leads/${LEAD_ID}`,
			headers: deleteHeaders(adminToken, delFaultKey),
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		assert.equal(leadDeletedBroadcasts, 1);
		const [historyAfterOk, leadsAfterOk] = await withTenantReadCtx(ORG_ID, async (tx) => [
			await tx
				.select({ id: crmLeadStageHistory.id })
				.from(crmLeadStageHistory)
				.where(eq(crmLeadStageHistory.leadId, LEAD_ID)),
			await tx
				.select({ id: crmLeads.id })
				.from(crmLeads)
				.where(eq(crmLeads.id, LEAD_ID)),
		]);
		assert.equal(historyAfterOk.length, 0);
		assert.equal(leadsAfterOk.length, 0);
	});

	it("4. endoRoutes POST /endo reuses outer write TX for ACCESS_DENIED_ENDO_WRITE audit (single pool.connect)", async () => {
		const endoPayload = {
			canals: [{ canalName: "MB", workingLengthMm: 21 }],
		};

		// 4a. Clinic-only token (role="clinic" -> !evalAccess.hasClinicalAccess, zero session/role lookup, strictly 1 pool.connect!)
		const clinicKey = crypto.randomUUID();
		const clinicRun = await countPoolConnects(() =>
			app.inject({
				method: "POST",
				url: `/api/patients/${PATIENT_ID}/tooth-states/16/endo`,
				headers: headers(clinicOnlyToken, clinicKey),
				payload: endoPayload,
			}),
		);
		assert.equal(clinicRun.result.statusCode, 403, clinicRun.result.body);
		assert.equal(readJsonRecord(clinicRun.result.body).error, "PermissionDenied");
		assert.equal(
			clinicRun.connects,
			1,
			`Expected single pool.connect when passing tx to auditMedicalAccessFromRequest (clinic token), got ${clinicRun.connects}`,
		);
		assert.equal(await countIdempotencyKeyRows(clinicKey), 0);

		// 4b. Warm caches for non-medical owner (passes clinical.write gate, rejected inside postEndoHandler by evaluateClinicalAccess)
		await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/tooth-states/16/endo`,
			headers: headers(investorOwnerToken, crypto.randomUUID()),
			payload: endoPayload,
		});
		const investorKey = crypto.randomUUID();
		const investorRun = await countPoolConnects(() =>
			app.inject({
				method: "POST",
				url: `/api/patients/${PATIENT_ID}/tooth-states/16/endo`,
				headers: headers(investorOwnerToken, investorKey),
				payload: endoPayload,
			}),
		);
		assert.equal(investorRun.result.statusCode, 403, investorRun.result.body);
		assert.equal(readJsonRecord(investorRun.result.body).error, "PermissionDenied");
		assert.equal(
			investorRun.connects,
			1,
			`Expected single pool.connect when passing tx to auditMedicalAccessFromRequest (owner isMedicalWorker=false), got ${investorRun.connects}`,
		);
		assert.equal(await countIdempotencyKeyRows(investorKey), 0);

		// Verify 152-FZ audit rows actually persisted on the single committed 403 TX
		const [auditRows, clinicalRows] = await withTenantReadCtx(ORG_ID, async (tx) => [
			await tx
				.select({ id: auditEvents.id, action: auditEvents.action })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.action, "ACCESS_DENIED_ENDO_WRITE"),
					),
				),
			await tx
				.select({ id: clinicalAuditLogs.id, action: clinicalAuditLogs.action })
				.from(clinicalAuditLogs)
				.where(
					and(
						eq(clinicalAuditLogs.organizationId, ORG_ID),
						eq(clinicalAuditLogs.action, "ACCESS_DENIED_ENDO_WRITE"),
					),
				),
		]);
		assert.equal(auditRows.length, 3, "All 3 ACCESS_DENIED_ENDO_WRITE events must persist in audit_events");
		assert.equal(clinicalRows.length, 3, "All 3 ACCESS_DENIED_ENDO_WRITE events must persist in clinical_audit_logs");
	});
});
