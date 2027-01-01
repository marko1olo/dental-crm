import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { crmLeads, organizations, users } from "../../db/schema.js";
import { registerMarketingRoutes } from "../../routes/marketing.js";
import { formatMarketingReportsCsv } from "../../routes/marketingModules/marketingCampaignCrudHandlers.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const ORG_ID = fixtureUuid("marketingReportsCsvExport", 1);
const MARKETER_ID = fixtureUuid("marketingReportsCsvExport", 2);

describe("Marketing CSV export (SSOT escapeCsvCell & formula neutralization)", () => {
	let app: FastifyInstance;
	let clinicToken: string;
	let marketerToken: string;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника CSV Маркетинг",
			});
			await tx.insert(users).values({
				id: MARKETER_ID,
				organizationId: ORG_ID,
				fullName: "Маркетолог Тестов",
				role: "marketer",
				isActive: true,
			});
			await tx.insert(crmLeads).values([
				{
					organizationId: ORG_ID,
					patientName: "Лид Яндекс",
					phone: "+79001110001",
					source: "Яндекс Карты",
					status: "new",
				},
				{
					organizationId: ORG_ID,
					patientName: "Лид 2ГИС",
					phone: "+79001110002",
					source: "2ГИС",
					status: "new",
				},
				{
					organizationId: ORG_ID,
					patientName: "Лид Формула",
					phone: "+79001110003",
					source: "=CMD|' /C calc'!A0",
					status: "new",
				},
			]);
		});

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: ORG_ID }, secret);
		marketerToken = signToken(
			{ organizationId: ORG_ID, userId: MARKETER_ID, role: "marketer" },
			secret,
		);

		app = createTenantTestApp();
		await registerMarketingRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("neutralizes spreadsheet formula injections and preserves Cyrillic, commas, quotes, and negative numbers", () => {
		const csv = formatMarketingReportsCsv({
			"=CMD|' /C calc'!A0": { leads: 1 },
			" =CMD('calc')": { leads: 2 },
			"+1+1": { leads: 3 },
			"@SUM(1+1)": { leads: 4 },
			"\t=1+1": { leads: 5 },
			"\r=1+1": { leads: 6 },
			"-cmd|'foo'": { leads: 7 },
			"-150.00": { leads: 8 },
			'Канал, "Тест"; кириллица': { leads: 9 },
		});

		assert.ok(csv.startsWith("\uFEFFchannel,leadsCount,revenueKopecks,category\n"));
		assert.ok(csv.includes("\n'=CMD|' /C calc'!A0,1,0,marketing_funnel"));
		assert.ok(csv.includes("\n' =CMD('calc'),2,0,marketing_funnel"));
		assert.ok(csv.includes("\n'+1+1,3,0,marketing_funnel"));
		assert.ok(csv.includes("\n'@SUM(1+1),4,0,marketing_funnel"));
		assert.ok(csv.includes("\n'\t=1+1,5,0,marketing_funnel"));
		assert.ok(csv.includes('\n"\'\r=1+1",6,0,marketing_funnel'));
		assert.ok(csv.includes("\n'-cmd|'foo',7,0,marketing_funnel"));
		assert.ok(csv.includes("\n-150.00,8,0,marketing_funnel"));
		assert.ok(csv.includes('\n"Канал, ""Тест""; кириллица",9,0,marketing_funnel'));
	});

	it("serves GET /api/marketing/reports?format=csv with UTF-8 BOM, headers, and aggregated rows from PG18", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/marketing/reports?format=csv",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": marketerToken,
			},
		});

		assert.equal(res.statusCode, 200, res.body);
		assert.ok(String(res.headers["content-type"] ?? "").includes("text/csv"));
		assert.ok(
			String(res.headers["content-disposition"] ?? "").includes(
				`marketing-report-${ORG_ID}.csv`,
			),
		);
		assert.ok(res.body.startsWith("\uFEFFchannel,leadsCount,revenueKopecks,category\n"));
		assert.ok(res.body.includes("yandex_maps,1,0,marketing_funnel"));
		assert.ok(res.body.includes("gis2,1,0,marketing_funnel"));
		assert.ok(!res.body.includes("=CMD|"));
		assert.ok(res.body.includes("telephony,1,0,marketing_funnel"));
	});
});
