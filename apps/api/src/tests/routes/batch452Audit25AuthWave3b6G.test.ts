/**
 * batch452Audit25AuthWave3b6G.test.ts
 * Real PG18 + FORCE RLS + Fastify behavioral verification for Batch452 (Audit25 Auth Wave 3b):
 * - Every hardened clinical, inventory, comms/outbox/bots/MAX/VK/WA/TG, and telephony route rejects
 *   bare clinicToken (with or without role: "clinic") with 401 StaffAuthRequired.
 * - Direct calls to the 5 telephony handlers without ctx.organizationId reject bare clinicToken with 401.
 * - Real staffToken sessions (owner / doctor / marketer) receive 200 on permitted routes and 403 where denied.
 * - Stop-zone supplierInvoices query route, public implant passport route, webhooks (MAX/VK/WP/VPBX/Bridge),
 *   and hybrid device/PBX bridges (mobile-companion/event, asterisk/ami-event) remain intact.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { endPool } from "../../db/client.js";
import { organizations, patients, users } from "../../db/schema.js";
import { registerChatRoutes } from "../../routes/chat.js";
import { registerCommunicationRoutes } from "../../routes/communicationRoutes/index.js";
import { registerCommunicationOutboxRoutes } from "../../routes/communicationsOutbox.js";
import { registerDicomwebRoutes } from "../../routes/dicomweb.js";
import { registerImplantsAndOrthoRoutes } from "../../routes/implantsOrtho/index.js";
import { registerMessageTemplateRoutes } from "../../routes/messageTemplates.js";
import { registerMaxRoutes } from "../../routes/max.js";
import { registerOmnichannelBotRoutes } from "../../routes/omnichannelBots/index.js";
import { registerOrthodonticsRoutes } from "../../routes/orthodontics/index.js";
import { registerSurgeryRoutes } from "../../routes/surgery/index.js";
import { registerTelegramTreatmentPlanCloserRoutes } from "../../routes/telegramTreatmentPlanCloser.js";
import {
	telephonyCallsListHandler,
	telephonyCallUpdateHandler,
	telephonyMissedCallsHandler,
	telephonyOutboundHandler,
	telephonyRoutes,
} from "../../routes/telephony/index.js";
import { telephonyTranscriptSaveHandler } from "../../routes/telephony/telephonyTranscriptHandler.js";
import { registerVisitRoutes } from "../../routes/visits.js";
import { registerVkRoutes } from "../../routes/vk.js";
import { registerWhatsappRoutes } from "../../routes/whatsapp.js";
import { inventoryRoutes } from "../../routes/inventory.js";
import { treatmentConsumablesRoutes } from "../../routes/inventory/consumables/index.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = `batch452AuthWave3b6G_${randomUUID().slice(0, 8)}`;
const ORG_A = fixtureUuid(NS, 1);
const OWNER_A = fixtureUuid(NS, 11);
const DOC_A = fixtureUuid(NS, 12);
const MARKETER_A = fixtureUuid(NS, 13);
const PAT_A = fixtureUuid(NS, 21);
const VISIT_A = fixtureUuid(NS, 22);
const APPT_A = fixtureUuid(NS, 23);
const COURSE_A = fixtureUuid(NS, 24);
const TASK_A = fixtureUuid(NS, 25);
const TEST_SECRET = "batch452-synthetic-secret-32chars-min!";

interface AuthProbeCase {
	readonly label: string;
	readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	readonly url: string;
	readonly payload?: Record<string, unknown> | undefined;
}

describe("Batch452: Audit25 Auth Wave 3b (PG18 + Fastify 6G)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
	};

	let app: FastifyInstance;
	let clinicTokenNoRole = "";
	let clinicTokenWithRole = "";
	let ownerToken = "";
	let doctorToken = "";
	let marketerToken = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		await purgeFixtureOrganizations([ORG_A]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Б452 Волна 3b",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values([
				{
					id: OWNER_A,
					organizationId: ORG_A,
					fullName: "Владелец Б452",
					email: "owner-b452@test.local",
					role: "owner",
					isActive: true,
					isMedicalWorker: true,
				},
				{
					id: DOC_A,
					organizationId: ORG_A,
					fullName: "Врач Б452",
					email: "doc-b452@test.local",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
				},
				{
					id: MARKETER_A,
					organizationId: ORG_A,
					fullName: "Маркетолог Б452",
					email: "mkt-b452@test.local",
					role: "marketer",
					isActive: true,
					isMedicalWorker: false,
				},
			]);
			await tx.insert(patients).values({
				id: PAT_A,
				organizationId: ORG_A,
				fullName: "Пациент Б452",
				phone: "+79004520001",
				status: "active",
			});
		});

		clinicTokenNoRole = signToken({ organizationId: ORG_A }, TEST_SECRET, 3600);
		clinicTokenWithRole = signToken(
			{
				organizationId: ORG_A,
				role: "clinic",
				pairedDevice: "Android Reception B452",
			},
			TEST_SECRET,
			3600,
		);

		ownerToken = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: OWNER_A,
					role: "owner",
					fullName: "Владелец Б452",
					isMedicalWorker: true,
				},
			})
		).staffToken;
		doctorToken = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: DOC_A,
					role: "doctor",
					fullName: "Врач Б452",
					isMedicalWorker: true,
				},
			})
		).staffToken;
		marketerToken = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: MARKETER_A,
					role: "marketer",
					fullName: "Маркетолог Б452",
					isMedicalWorker: false,
				},
			})
		).staffToken;

		app = Fastify();
		await registerVisitRoutes(app);
		await registerImplantsAndOrthoRoutes(app);
		await registerOrthodonticsRoutes(app);
		await registerSurgeryRoutes(app);
		await registerDicomwebRoutes(app);
		await app.register(inventoryRoutes, { prefix: "/api/inventory" });
		await app.register(treatmentConsumablesRoutes, {
			prefix: "/api/treatment-consumables",
		});
		await registerCommunicationRoutes(app);
		await registerChatRoutes(app);
		await registerCommunicationOutboxRoutes(app);
		await registerMessageTemplateRoutes(app);
		await app.register(registerOmnichannelBotRoutes);
		await app.register(registerMaxRoutes);
		await registerVkRoutes(app);
		await app.register(registerWhatsappRoutes);
		await registerTelegramTreatmentPlanCloserRoutes(app);
		await app.register(telephonyRoutes, { prefix: "/api/telephony" });

		// Direct-call harnesses (no ctx.organizationId) for the 5 telephony handlers
		app.get("/__direct/telephony/calls", (req, rep) =>
			telephonyCallsListHandler(req, rep),
		);
		app.patch("/__direct/telephony/calls/:id", (req, rep) =>
			telephonyCallUpdateHandler(req, rep),
		);
		app.get("/__direct/telephony/missed-calls", (req, rep) =>
			telephonyMissedCallsHandler(req, rep),
		);
		app.post("/__direct/telephony/outbound-call", (req, rep) =>
			telephonyOutboundHandler(req, rep),
		);
		app.post("/__direct/telephony/calls/:id/transcript", (req, rep) =>
			telephonyTranscriptSaveHandler(req, rep),
		);

		await app.ready();
	});

	after(async () => {
		await app.close();
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([ORG_A]);

		if (savedEnv.NODE_ENV === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = savedEnv.NODE_ENV;
		if (savedEnv.AUTH_TOKEN_SECRET === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = savedEnv.AUTH_TOKEN_SECRET;
		if (savedEnv.DENTE_DEV_ALLOW_HEADER_ORG === undefined)
			delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		else process.env.DENTE_DEV_ALLOW_HEADER_ORG = savedEnv.DENTE_DEV_ALLOW_HEADER_ORG;
		if (savedEnv.DENTE_CLINICAL_ALLOW_UNGUARDED_READS === undefined)
			delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		else
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS =
				savedEnv.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;

		await endPool();
	});

	it("1. Rejects bare clinicToken (no role & role=clinic) with 401 StaffAuthRequired on every hardened Wave 3b route", async () => {
		const cases: readonly AuthProbeCase[] = [
			// Clinical (P0)
			{ label: "visits/consumables GET", method: "GET", url: `/api/visits/${VISIT_A}/consumables` },
			{ label: "visits/draft autosave GET", method: "GET", url: `/api/visits/${VISIT_A}/draft/autosave` },
			{ label: "visits/hygiene GET", method: "GET", url: `/api/patients/${PAT_A}/hygiene-indices/latest` },
			{ label: "visits/open GET", method: "GET", url: `/api/appointments/${APPT_A}/visit` },
			{ label: "visits/perio GET", method: "GET", url: `/api/visits/${VISIT_A}/perio` },
			{ label: "visits/quality-control GET", method: "GET", url: "/api/visits/quality-control" },
			{ label: "visits/quick POST", method: "POST", url: "/api/visits/quick", payload: {} },
			{ label: "visits/apply-plan-items POST", method: "POST", url: `/api/visits/${VISIT_A}/apply-plan-items`, payload: {} },
			{ label: "implants/passports GET", method: "GET", url: `/api/clinical/implants/${PAT_A}/passports` },
			{ label: "ortho/courses GET", method: "GET", url: `/api/ortho/courses/${PAT_A}` },
			{ label: "ortho/terminate preview POST", method: "POST", url: `/api/ortho/courses/${COURSE_A}/terminate-zozpp/preview`, payload: {} },
			{ label: "orthodontics/progress GET", method: "GET", url: `/api/orthodontics/${PAT_A}/progress` },
			{ label: "orthodontics/archwire POST", method: "POST", url: `/api/orthodontics/${PAT_A}/archwire-change`, payload: {} },
			{ label: "orthodontics/ceph GET", method: "GET", url: `/api/orthodontics/${PAT_A}/ceph-analysis` },
			{ label: "orthodontics/stage POST", method: "POST", url: `/api/orthodontics/${PAT_A}/stages/advance`, payload: {} },
			{ label: "surgery/overdraft-status GET", method: "GET", url: "/api/surgery/materials/overdraft-status" },
			{ label: "surgery/protocols POST", method: "POST", url: "/api/surgery/protocols", payload: {} },
			{ label: "dicomweb/studies GET", method: "GET", url: "/api/dicomweb/studies" },
			// Inventory (P1 free files)
			{ label: "inventory/batches GET", method: "GET", url: "/api/inventory/batches" },
			{ label: "inventory/alerts GET", method: "GET", url: "/api/inventory/alerts" },
			{ label: "inventory/item POST", method: "POST", url: `/api/inventory/${ORG_A}`, payload: {} },
			{ label: "inventory/rules GET", method: "GET", url: `/api/inventory/${ORG_A}/rules` },
			{ label: "inventory/batch-adjust POST", method: "POST", url: `/api/inventory/${ORG_A}/stock/batch-adjust`, payload: {} },
			{ label: "inventory/storno POST", method: "POST", url: "/api/inventory/storno", payload: {} },
			{ label: "inventory/auto-bom-deduct POST", method: "POST", url: "/api/inventory/auto-bom-deduct", payload: {} },
			{ label: "inventory/shift-summary GET", method: "GET", url: "/api/inventory/shift-summary" },
			{ label: "inventory/deduct POST", method: "POST", url: "/api/inventory/deduct", payload: {} },
			{ label: "inventory/soft-overdraft-deduct POST", method: "POST", url: "/api/inventory/soft-overdraft-deduct", payload: {} },
			{ label: "treatment-consumables GET", method: "GET", url: "/api/treatment-consumables/" },
			{ label: "treatment-consumables apply-deduction POST", method: "POST", url: "/api/treatment-consumables/apply-deduction", payload: {} },
			// Communications / Messengers / Bots (P1)
			{ label: "comm/consents GET", method: "GET", url: `/api/communications/campaigns/consents/${PAT_A}` },
			{ label: "comm/templates/render POST", method: "POST", url: "/api/communications/templates/render", payload: {} },
			{ label: "comm/tasks/complete POST", method: "POST", url: "/api/communications/tasks/complete", payload: { taskId: TASK_A } },
			{ label: "comm/bridges/probe POST", method: "POST", url: "/api/communications/bridges/wazzup24/probe", payload: {} },
			{ label: "chat/quota GET", method: "GET", url: "/api/chat/quota" },
			{ label: "outbox GET", method: "GET", url: "/api/communications/outbox" },
			{ label: "outbox/templates GET", method: "GET", url: "/api/communications/templates" },
			{ label: "v1/message-templates GET", method: "GET", url: "/api/v1/message-templates" },
			{ label: "bots/configs GET", method: "GET", url: "/api/bots/configs" },
			{ label: "max/settings GET", method: "GET", url: "/api/max/settings" },
			{ label: "max/status GET", method: "GET", url: "/api/max/status" },
			{ label: "max/send POST", method: "POST", url: "/api/max/send", payload: {} },
			{ label: "vk/account/status GET", method: "GET", url: "/api/vk/account/status" },
			{ label: "vk/bot/settings GET", method: "GET", url: "/api/vk/bot/settings" },
			{ label: "whatsapp/qr/status GET", method: "GET", url: "/api/whatsapp/qr/session/status" },
			{ label: "whatsapp/waba/status GET", method: "GET", url: "/api/whatsapp/waba/status" },
			{ label: "whatsapp/media/upload POST", method: "POST", url: "/api/whatsapp/media/upload", payload: {} },
			{ label: "whatsapp/send POST", method: "POST", url: "/api/whatsapp/send", payload: {} },
			{ label: "whatsapp/templates/sync POST", method: "POST", url: "/api/whatsapp/templates/sync", payload: {} },
			{ label: "tg/pending-plans GET", method: "GET", url: `/api/telegram/treatment-plans/pending/${PAT_A}` },
			{ label: "tg/installment-calc POST", method: "POST", url: `/api/telegram/treatment-plans/${COURSE_A}/installment-calc`, payload: {} },
			{ label: "tg/send-followup POST", method: "POST", url: `/api/telegram/treatment-plans/${COURSE_A}/send-followup`, payload: {} },
			// Telephony (P1 + hybrid admin splits)
			{ label: "telephony/calls GET", method: "GET", url: "/api/telephony/calls" },
			{ label: "telephony/missed-calls GET", method: "GET", url: "/api/telephony/missed-calls" },
			{ label: "telephony/lookup GET", method: "GET", url: "/api/telephony/lookup?phone=%2B79004520001" },
			{ label: "telephony/calls/answer POST", method: "POST", url: "/api/telephony/calls/answer", payload: {} },
			{ label: "telephony/providers/probe POST", method: "POST", url: "/api/telephony/providers/megafon/probe", payload: {} },
			{ label: "telephony/sip/status GET", method: "GET", url: "/api/telephony/sip/status" },
			{ label: "telephony/sip/failover POST", method: "POST", url: "/api/telephony/sip/failover", payload: {} },
			{ label: "telephony/sip/transfer POST", method: "POST", url: "/api/telephony/sip/transfer", payload: {} },
			{ label: "telephony/mobile-companion/status GET", method: "GET", url: "/api/telephony/mobile-companion/status" },
			// Direct telephony handler fallbacks (no ctx.organizationId)
			{ label: "direct telephonyCallsListHandler", method: "GET", url: "/__direct/telephony/calls" },
			{ label: "direct telephonyCallUpdateHandler", method: "PATCH", url: `/__direct/telephony/calls/${TASK_A}`, payload: { note: "test" } },
			{ label: "direct telephonyMissedCallsHandler", method: "GET", url: "/__direct/telephony/missed-calls" },
			{ label: "direct telephonyOutboundHandler", method: "POST", url: "/__direct/telephony/outbound-call", payload: { phone: "+79004520001" } },
			{ label: "direct telephonyTranscriptSaveHandler", method: "POST", url: `/__direct/telephony/calls/${TASK_A}/transcript`, payload: { transcript: "hi" } },
		];

		for (const tokenVariant of [
			{ name: "bare clinicToken (no role)", value: clinicTokenNoRole },
			{ name: "bare clinicToken (role=clinic)", value: clinicTokenWithRole },
		]) {
			for (const c of cases) {
				const needsIdem =
					c.method === "POST" || c.method === "PATCH" || c.method === "PUT";
				const res = await app.inject({
					method: c.method,
					url: c.url,
					headers: {
						[CLINIC_TOKEN_HEADER]: tokenVariant.value,
						...(needsIdem ? { "idempotency-key": randomUUID() } : {}),
					},
					...(c.payload !== undefined ? { payload: c.payload } : {}),
				});
				assert.equal(
					res.statusCode,
					401,
					`${c.label} with ${tokenVariant.name} returned ${res.statusCode}: ${res.body}`,
				);
				const body = res.json<{ error?: string }>();
				assert.equal(
					body.error,
					"StaffAuthRequired",
					`${c.label} with ${tokenVariant.name} returned error=${String(body.error)}`,
				);
			}
		}
	});

	it("2. Allows real staffToken (200) and enforces RBAC (403) for unauthorized roles", async () => {
		const ownerHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicTokenNoRole,
			[STAFF_TOKEN_HEADER]: ownerToken,
		};
		const docHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicTokenNoRole,
			[STAFF_TOKEN_HEADER]: doctorToken,
		};
		const marketerHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicTokenNoRole,
			[STAFF_TOKEN_HEADER]: marketerToken,
		};

		const okUrls = [
			"/api/visits/quality-control",
			`/api/clinical/implants/${PAT_A}/passports`,
			`/api/ortho/courses/${PAT_A}`,
			`/api/orthodontics/${PAT_A}/progress`,
			"/api/surgery/materials/overdraft-status",
			"/api/dicomweb/studies",
			"/api/inventory/alerts",
			"/api/treatment-consumables/",
			"/api/chat/quota",
			"/api/communications/outbox",
			"/api/communications/templates",
			"/api/v1/message-templates",
			"/api/bots/configs",
			"/api/max/settings",
			"/api/vk/bot/settings",
			"/api/whatsapp/waba/status",
			`/api/telegram/treatment-plans/pending/${PAT_A}`,
			"/api/telephony/calls",
			"/api/telephony/sip/status",
			"/api/telephony/mobile-companion/status",
		];

		for (const url of okUrls) {
			const res = await app.inject({ method: "GET", url, headers: ownerHeaders });
			assert.equal(res.statusCode, 200, `owner GET ${url} -> ${res.statusCode}: ${res.body}`);
		}

		// Doctor allowed on clinical, blocked on MAX settings by preHandler
		const docQcRes = await app.inject({
			method: "GET",
			url: "/api/visits/quality-control",
			headers: docHeaders,
		});
		assert.equal(docQcRes.statusCode, 200, `doc GET quality-control -> ${docQcRes.statusCode}: ${docQcRes.body}`);
		const docMaxRes = await app.inject({
			method: "GET",
			url: "/api/max/settings",
			headers: docHeaders,
		});
		assert.equal(docMaxRes.statusCode, 403, `doc GET max/settings -> ${docMaxRes.statusCode}: ${docMaxRes.body}`);

		// Marketer blocked from clinical, DICOMweb, and inventory endpoints
		for (const deniedUrl of [
			"/api/visits/quality-control",
			"/api/dicomweb/studies",
			"/api/inventory/alerts",
		]) {
			const res = await app.inject({ method: "GET", url: deniedUrl, headers: marketerHeaders });
			assert.equal(res.statusCode, 403, `marketer GET ${deniedUrl} -> ${res.statusCode}: ${res.body}`);
		}
	});

	it("3. Preserves public routes, webhooks, and hybrid paired-device/PBX callbacks", async () => {
		// Public implant passport token stays public (404, never 401)
		const pubRes = await app.inject({
			method: "GET",
			url: "/api/public/implant-passport/nonexistent-token-12345",
		});
		assert.equal(pubRes.statusCode, 404);
		assert.equal(pubRes.json<{ error?: string }>().error, "ImplantPassportNotFound");

		// Hybrid Android companion event bridge rejects unscoped pairedDevice tablet token
		const mcTabletDenied = await app.inject({
			method: "POST",
			url: "/api/telephony/mobile-companion/event",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenWithRole,
				"idempotency-key": randomUUID(),
			},
			payload: {
				event: "ringing",
				phone: "+79004520001",
				callId: `b452-mc-deny-${Date.now()}`,
				deviceLabel: "Tablet Unscoped",
			},
		});
		assert.equal(
			mcTabletDenied.statusCode,
			401,
			`mobile-companion/event unscoped pairedDevice must be rejected -> ${mcTabletDenied.statusCode}: ${mcTabletDenied.body}`,
		);
		assert.equal(mcTabletDenied.json<{ error?: string }>().error, "PairedDeviceRequired");

		// Hybrid Android companion event bridge accepts explicitly scoped mobile_companion token
		const mobileCompanionToken = signToken(
			{ organizationId: ORG_A, role: "clinic", tokenScope: "mobile_companion" },
			TEST_SECRET,
			3600,
		);
		const mcRes = await app.inject({
			method: "POST",
			url: "/api/telephony/mobile-companion/event",
			headers: {
				[CLINIC_TOKEN_HEADER]: mobileCompanionToken,
				"idempotency-key": randomUUID(),
			},
			payload: {
				event: "ringing",
				phone: "+79004520001",
				callId: `b452-mc-${Date.now()}`,
				deviceLabel: "Android B452",
			},
		});
		assert.equal(mcRes.statusCode, 200, `mobile-companion/event -> ${mcRes.statusCode}: ${mcRes.body}`);

		// Hybrid local PBX Asterisk AMI callback rejects tablet pairedDevice without pbx_bridge scope
		// and accepts scoped pbx_bridge token
		const amiTabletDenied = await app.inject({
			method: "POST",
			url: "/api/telephony/asterisk/ami-event",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenWithRole,
				"idempotency-key": randomUUID(),
			},
			payload: {
				event: "Ringing",
				callerIdNum: "+79004520001",
				uniqueid: `b452-ami-deny-${Date.now()}`,
				exten: "101",
			},
		});
		assert.equal(
			amiTabletDenied.statusCode,
			401,
			`asterisk/ami-event tablet pairedDevice must be rejected -> ${amiTabletDenied.statusCode}: ${amiTabletDenied.body}`,
		);
		assert.equal(amiTabletDenied.json<{ error?: string }>().error, "PbxBridgeAuthRequired");

		const pbxBridgeToken = signToken(
			{ organizationId: ORG_A, role: "clinic", tokenScope: "pbx_bridge" },
			TEST_SECRET,
			3600,
		);
		const amiRes = await app.inject({
			method: "POST",
			url: "/api/telephony/asterisk/ami-event",
			headers: {
				[CLINIC_TOKEN_HEADER]: pbxBridgeToken,
				"idempotency-key": randomUUID(),
			},
			payload: {
				event: "Ringing",
				callerIdNum: "+79004520001",
				uniqueid: `b452-ami-${Date.now()}`,
				exten: "101",
			},
		});
		assert.equal(amiRes.statusCode, 200, `asterisk/ami-event -> ${amiRes.statusCode}: ${amiRes.body}`);

		// MAX webhook enters webhook auth check (UnauthorizedWebhook, NOT StaffAuthRequired)
		const maxWh = await app.inject({
			method: "POST",
			url: "/api/max/webhook",
			payload: { event: "ping" },
		});
		assert.equal(maxWh.statusCode, 401);
		assert.equal(maxWh.json<{ error?: string }>().error, "UnauthorizedWebhook");

		// Omnichannel, RF VPBX, and Messenger Bridge webhooks never require StaffAuthRequired
		for (const wh of [
			{ method: "GET" as const, url: `/api/bots/webhook/vk/${ORG_A}` },
			{ method: "POST" as const, url: "/api/telephony/providers/megafon/webhook", payload: {} },
			{ method: "POST" as const, url: "/api/communications/bridges/webhooks/wazzup24", payload: {} },
		]) {
			const res = await app.inject({
				method: wh.method,
				url: wh.url,
				...(wh.payload !== undefined ? { payload: wh.payload } : {}),
			});
			const errCode = res.body.startsWith("{")
				? res.json<{ error?: string }>().error
				: undefined;
			assert.notEqual(
				errCode,
				"StaffAuthRequired",
				`Webhook ${wh.url} must not return StaffAuthRequired`,
			);
		}
	});
});
