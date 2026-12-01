import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { chairSchema } from "@dental/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import { strictUnscopedDbTrapStorage } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { getClinicSettingsFromDb } from "../../db/settingsQuery.js";
import {
	createChairWithTx,
	deactivateChairWithTx,
	updateChairProfileWithTx,
	updateChairWorkingHoursWithTx,
} from "../../routes/settings/chairTxOperations.js";
import { registerChairsRoutes } from "../../routes/settings/chairsRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { getRequestIdentity } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

describe("Chairs routes & explicit tx propagation (S1-A)", () => {
	const orgA = fixtureUuid(import.meta.url, 1);
	const orgB = fixtureUuid(import.meta.url, 2);
	const ownerAId = fixtureUuid(import.meta.url, 11);
	const ownerBId = fixtureUuid(import.meta.url, 12);

	let app: FastifyInstance;
	let ownerAToken: string;
	let ownerBToken: string;

	before(async () => {
		await purgeFixtureOrganizations([orgA, orgB]);

		for (const [orgId, userId, name] of [
			[orgA, ownerAId, "Клиника Кресла А"],
			[orgB, ownerBId, "Клиника Кресла Б"],
		] as const) {
			await withFixtureTenant(orgId, async (tx) => {
				await tx
					.insert(schema.organizations)
					.values({ id: orgId, name, clinicMode: "small_clinic" })
					.onConflictDoNothing();
				await tx
					.insert(schema.clinics)
					.values({ organizationId: orgId, name: `${name} — Отделение` })
					.onConflictDoNothing();
				await tx
					.insert(schema.users)
					.values({
						id: userId,
						organizationId: orgId,
						fullName: `Владелец ${name}`,
						role: "owner",
						isActive: true,
					})
					.onConflictDoNothing();
			});
		}

		const secret = authTokenSecret();
		ownerAToken = signToken(
			{ userId: ownerAId, organizationId: orgA, role: "owner", fullName: "Владелец А" },
			secret,
		);
		ownerBToken = signToken(
			{ userId: ownerBId, organizationId: orgB, role: "owner", fullName: "Владелец Б" },
			secret,
		);

		app = Fastify({ logger: false });
		app.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});
		registerChairsRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([orgA, orgB]);
	});

	it("propagates explicit tx across create, working hours, profile, and deactivate without global db trap", async () => {
		await strictUnscopedDbTrapStorage.run(true, async () => {
			const chairId = await withTenantWriteCtx(orgA, async (tx) => {
				const id = await createChairWithTx(tx, orgA, {
					name: "Кресло TX Тест",
					room: "101",
					specialization: "therapist",
					hasXraySensor: true,
					hasMicroscope: false,
					hasSurgeryKit: false,
				});

				await updateChairWorkingHoursWithTx(tx, orgA, id, {
					workingHours: [
						{ weekday: 1, enabled: true, start: "09:00", end: "18:00" },
					],
				});

				await updateChairProfileWithTx(tx, orgA, id, {
					name: "Кресло TX Обновлено",
					hasMicroscope: true,
				});

				const settings = await getClinicSettingsFromDb(orgA, tx);
				const found = settings.chairs.find((c) => c.id === id);
				assert.ok(found, "Created chair must be visible inside the same tx");
				assert.equal(found.name, "Кресло TX Обновлено");
				assert.equal(found.hasXraySensor, true);
				assert.equal(found.hasMicroscope, true);
				assert.equal(found.workingHours?.length, 1);
				assert.equal(found.workingHours?.[0]?.start, "09:00");
				return id;
			});

			await withTenantWriteCtx(orgA, async (tx) => {
				await deactivateChairWithTx(tx, orgA, chairId);
			});

			const afterDeactivate = await withTenantReadCtx(orgA, async (tx) =>
				getClinicSettingsFromDb(orgA, tx),
			);
			const deactivated = afterDeactivate.chairs.find((c) => c.id === chairId);
			assert.ok(deactivated);
			assert.equal(deactivated.active, false);
		});
	});

	it("enforces HTTP round-trip persistence and strict organizationId isolation across tenants", async () => {
		const createRes = await app.inject({
			method: "POST",
			url: "/api/settings/chairs",
			headers: {
				"content-type": "application/json",
				"x-dente-staff-token": ownerAToken,
			},
			payload: {
				name: "HTTP Кресло A",
				room: "202",
				specialization: "surgeon",
				hasXraySensor: false,
				hasMicroscope: false,
				hasSurgeryKit: true,
			},
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		const created = chairSchema.parse(JSON.parse(createRes.body));
		assert.ok(created.id);

		const hoursRes = await app.inject({
			method: "PUT",
			url: `/api/settings/chairs/${created.id}/working-hours`,
			headers: {
				"content-type": "application/json",
				"x-dente-staff-token": ownerAToken,
			},
			payload: {
				workingHours: [{ weekday: 2, enabled: true, start: "10:00", end: "19:00" }],
			},
		});
		assert.equal(hoursRes.statusCode, 200, hoursRes.body);
		const updatedHours = chairSchema.parse(JSON.parse(hoursRes.body));
		assert.equal(updatedHours.workingHours?.[0]?.weekday, 2);
		assert.equal(updatedHours.workingHours?.[0]?.start, "10:00");

		// Cross-tenant isolation: Org B cannot read or modify Org A's chair
		const listBRes = await app.inject({
			method: "GET",
			url: "/api/settings/chairs",
			headers: { "x-dente-staff-token": ownerBToken },
		});
		assert.equal(listBRes.statusCode, 200);
		const chairsB = z.array(chairSchema).parse(JSON.parse(listBRes.body));
		assert.equal(chairsB.some((c) => c.id === created.id), false);

		const crossUpdateRes = await app.inject({
			method: "PUT",
			url: `/api/settings/chairs/${created.id}`,
			headers: {
				"content-type": "application/json",
				"x-dente-staff-token": ownerBToken,
			},
			payload: { name: "Hijack" },
		});
		assert.equal(crossUpdateRes.statusCode, 404);
	});
});
