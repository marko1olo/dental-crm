import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { familyGroups, organizations, users } from "../../db/schema.js";
import {
	executeCreateFamilyGroup,
	registerFamilyGroupWriteRoutes,
} from "../../routes/family/familyGroupWriteRoutes.js";
import { registerOmnichannelBotRoutes } from "../../routes/omnichannelBots/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { omnichannelBotEngine } from "../../services/bots/OmnichannelBotEngine.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "botConfigsBolaAndFamilyTrim";
const ORG_A = fixtureUuid(NAMESPACE, 1);
const ORG_B = fixtureUuid(NAMESPACE, 2);
const ORG_MIXED = fixtureUuid(NAMESPACE, 3);
const ADMIN_A = fixtureUuid(NAMESPACE, 10);
const ADMIN_MIXED = fixtureUuid(NAMESPACE, 11);
const FAMILY_A = fixtureUuid(NAMESPACE, 20);

describe("Bot BOLA & RFC 5987 Content-Disposition + Family Group Name Trim", () => {
	let app: FastifyInstance;
	let adminAToken = "";
	let adminMixedToken = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_MIXED]);

		const secret = authTokenSecret();
		adminAToken = signToken(
			{
				organizationId: ORG_A,
				userId: ADMIN_A,
				role: "admin",
				clinicalRole: null,
				canSignMedicalRecords: false,
			},
			secret,
		);
		adminMixedToken = signToken(
			{
				organizationId: ORG_MIXED,
				userId: ADMIN_MIXED,
				role: "admin",
				clinicalRole: null,
				canSignMedicalRecords: false,
			},
			secret,
		);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Стоматология Улыбка",
				loginId: `bot_bola_a_${Date.now()}`,
			});
			await tx.insert(users).values({
				id: ADMIN_A,
				organizationId: ORG_A,
				role: "admin",
				fullName: "Админ А",
			});
			await tx.insert(familyGroups).values({
				id: FAMILY_A,
				organizationId: ORG_A,
				name: "Семья Исходная",
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Чужая Клиника Бета",
				loginId: `bot_bola_b_${Date.now()}`,
			});
		});

		await withFixtureTenant(ORG_MIXED, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_MIXED,
				name: "Dente Клиника Плюс",
				loginId: `bot_bola_m_${Date.now()}`,
			});
			await tx.insert(users).values({
				id: ADMIN_MIXED,
				organizationId: ORG_MIXED,
				role: "admin",
				fullName: "Админ Микс",
			});
		});

		omnichannelBotEngine.registerBot({
			channel: "telegram",
			organizationId: ORG_A,
			botConfigId: "default",
			token: "synthetic_tok_a",
			isActive: true,
		});
		omnichannelBotEngine.registerBot({
			channel: "telegram",
			organizationId: ORG_B,
			botConfigId: "default",
			token: "synthetic_tok_b",
			isActive: true,
		});

		app = createTenantTestApp();
		await registerOmnichannelBotRoutes(app);
		registerFamilyGroupWriteRoutes(app);
		await app.ready();
	});

	after(async () => {
		omnichannelBotEngine.unregisterBot(`telegram:${ORG_A}:default`);
		omnichannelBotEngine.unregisterBot(`telegram:${ORG_B}:default`);
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_MIXED]);
	});

	it("blocks cross-tenant botId in status and export-zip (3-segment, 2-segment, and 1-segment runtime mismatch)", async () => {
		const cross3ResStatus = await app.inject({
			method: "GET",
			url: `/api/bots/telegram:${ORG_B}:default/status`,
			headers: { "x-dente-staff-token": adminAToken },
		});
		assert.equal(cross3ResStatus.statusCode, 403);
		assert.equal(cross3ResStatus.json().error, "AccessDenied");

		const cross2ResStatus = await app.inject({
			method: "GET",
			url: `/api/bots/telegram:${ORG_B}/status`,
			headers: { "x-dente-staff-token": adminAToken },
		});
		assert.equal(cross2ResStatus.statusCode, 403);
		assert.equal(cross2ResStatus.json().error, "AccessDenied");

		const cross2ResZip = await app.inject({
			method: "GET",
			url: `/api/bots/telegram:${ORG_B}/export-zip`,
			headers: { "x-dente-staff-token": adminAToken },
		});
		assert.equal(cross2ResZip.statusCode, 403);
		assert.equal(cross2ResZip.json().error, "AccessDenied");

		// Simulate a legacy/custom 1-segment botId stored under ORG_B in runtime registry
		const origGetBot = omnichannelBotEngine.getBot.bind(omnichannelBotEngine);
		const foreignRuntime = origGetBot(`telegram:${ORG_B}:default`);
		assert.ok(foreignRuntime);
		omnichannelBotEngine.getBot = (id: string) => {
			if (id === "legacy-single-segment-b") return foreignRuntime;
			return origGetBot(id);
		};
		try {
			const statusRes = await app.inject({
				method: "GET",
				url: "/api/bots/legacy-single-segment-b/status",
				headers: { "x-dente-staff-token": adminAToken },
			});
			assert.equal(statusRes.statusCode, 403);
			assert.equal(statusRes.json().error, "AccessDenied");
			assert.equal(statusRes.body.includes(ORG_B), false);

			const zipRes = await app.inject({
				method: "GET",
				url: "/api/bots/legacy-single-segment-b/export-zip",
				headers: { "x-dente-staff-token": adminAToken },
			});
			assert.equal(zipRes.statusCode, 403);
			assert.equal(zipRes.json().error, "AccessDenied");
		} finally {
			omnichannelBotEngine.getBot = origGetBot;
		}

		// Own tenant access still works
		const ownStatus = await app.inject({
			method: "GET",
			url: `/api/bots/telegram:${ORG_A}:default/status`,
			headers: { "x-dente-staff-token": adminAToken },
		});
		assert.equal(ownStatus.statusCode, 200);
		assert.equal(ownStatus.json().organizationId, ORG_A);
		assert.equal(ownStatus.json().status, "running");
	});

	it("emits valid RFC 5987 Content-Disposition with ASCII fallback and UTF-8 Cyrillic filename*", async () => {
		const cyrillicRes = await app.inject({
			method: "GET",
			url: `/api/bots/telegram:${ORG_A}:default/export-zip`,
			headers: { "x-dente-staff-token": adminAToken },
		});
		assert.equal(cyrillicRes.statusCode, 200);
		assert.equal(cyrillicRes.headers["content-type"], "application/zip");

		const cd = String(cyrillicRes.headers["content-disposition"] ?? "");
		assert.ok(/^[\x20-\x7e]+$/.test(cd), `Content-Disposition must be ASCII-safe: ${cd}`);
		assert.ok(cd.includes('filename="bot.zip"'), `Expected ASCII fallback filename="bot.zip": ${cd}`);
		const match = cd.match(/filename\*=UTF-8''([^;]+)/);
		assert.ok(match && match[1], `Expected RFC 5987 filename*=UTF-8'': ${cd}`);
		const decoded = decodeURIComponent(match[1]);
		assert.ok(decoded.includes("стоматология-улыбка"), `Decoded filename* mismatch: ${decoded}`);
		assert.ok(decoded.endsWith("-telegram.zip"), `Decoded filename* suffix mismatch: ${decoded}`);
		assert.ok(cyrillicRes.rawPayload.length > 0);

		const mixedRes = await app.inject({
			method: "GET",
			url: `/api/bots/telegram:${ORG_MIXED}:default/export-zip`,
			headers: { "x-dente-staff-token": adminMixedToken },
		});
		assert.equal(mixedRes.statusCode, 200);
		const mixedCd = String(mixedRes.headers["content-disposition"] ?? "");
		assert.ok(/^[\x20-\x7e]+$/.test(mixedCd), `Mixed Content-Disposition must be ASCII-safe: ${mixedCd}`);
		assert.ok(mixedCd.includes('filename="dente-bot-dente-telegram.zip"'), `Unexpected ASCII fallback: ${mixedCd}`);
		const mixedMatch = mixedCd.match(/filename\*=UTF-8''([^;]+)/);
		assert.ok(mixedMatch && mixedMatch[1]);
		assert.ok(decodeURIComponent(mixedMatch[1]).includes("dente-клиника-плюс"));
	});

	it("rejects whitespace-only family group names with 400 and trims padded names on POST and PUT", async () => {
		const blankPut = await app.inject({
			method: "PUT",
			url: `/api/finance/family/${FAMILY_A}`,
			headers: { "x-dente-staff-token": adminAToken },
			payload: { name: "   \t  " },
		});
		assert.equal(blankPut.statusCode, 400);
		assert.equal(blankPut.json().error, "ValidationError");

		const paddedPut = await app.inject({
			method: "PUT",
			url: `/api/finance/family/${FAMILY_A}`,
			headers: { "x-dente-staff-token": adminAToken },
			payload: { name: "  Семья Обновлённая  " },
		});
		assert.equal(paddedPut.statusCode, 200);
		assert.equal(paddedPut.json().name, "Семья Обновлённая");

		await withFixtureTenant(ORG_A, async (tx) => {
			const [row] = await tx
				.select({ name: familyGroups.name })
				.from(familyGroups)
				.where(eq(familyGroups.id, FAMILY_A))
				.limit(1);
			assert.equal(row?.name, "Семья Обновлённая");
		});

		const blankPost = await app.inject({
			method: "POST",
			url: "/api/finance/family",
			headers: { "x-dente-staff-token": adminAToken },
			payload: { name: "   " },
		});
		assert.equal(blankPost.statusCode, 400);
		assert.equal(blankPost.json().error, "ValidationError");

		const paddedPost = await app.inject({
			method: "POST",
			url: "/api/finance/family",
			headers: { "x-dente-staff-token": adminAToken },
			payload: { name: "  Семья Новая  " },
		});
		assert.equal(paddedPost.statusCode, 200);
		assert.equal(paddedPost.json().name, "Семья Новая");

		await withFixtureTenant(ORG_A, async (tx) => {
			const directBlank = await executeCreateFamilyGroup({
				organizationId: ORG_A,
				data: { name: "   \n  " },
				txClient: tx,
			});
			assert.equal(directBlank.success, false);
			if (!directBlank.success) {
				assert.equal(directBlank.status, 400);
				assert.equal(directBlank.error, "ValidationError");
			}
		});
	});
});
