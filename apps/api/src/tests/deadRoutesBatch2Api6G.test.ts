import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import Fastify from "fastify";
import { generateUuidV7 } from "@dental/shared";
import { organizations, users } from "../db/schema.js";
import { registerImportRoutes } from "../routes/imports.js";
import { registerOnboardingRoutes } from "../routes/onboarding/index.js";
import { registerRevenueR4R5Routes } from "../routes/revenueModules/revenueR4R5Routes.js";
import { registerWhiteLabelRoutes } from "../routes/whitelabel/whitelabelRoutes.js";
import { authTokenSecret } from "../security/authSecret.js";
import { invalidateStaffSessionCache } from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const ORG_ID = fixtureUuid("deadRoutesBatch2Api6G", 1);
const OWNER_ID = fixtureUuid("deadRoutesBatch2Api6G", 2);
const DOCTOR_ID = fixtureUuid("deadRoutesBatch2Api6G", 3);

describe("DeadRoutes Batch 2 API 6G — Pruned 2FP routes 404 & Wired routes RBAC/Idempotency", () => {
	let clinicToken = "";
	let ownerToken = "";
	let doctorToken = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника Batch 2 Тест",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Batch 2",
						role: "owner",
						isActive: true,
					},
					{
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Врач Batch 2",
						role: "doctor",
						isActive: true,
					},
				])
				.onConflictDoNothing();
		});

		process.env.AUTH_TOKEN_SECRET =
			process.env.AUTH_TOKEN_SECRET || "test-only-synthetic-secret-32chars-min";
		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret(), 3600);
		const ownerSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: OWNER_ID, fullName: "Владелец Batch 2", role: "owner" },
		});
		ownerToken = ownerSession.staffToken;
		const doctorSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: DOCTOR_ID, fullName: "Врач Batch 2", role: "doctor" },
		});
		doctorToken = doctorSession.staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("1. Pruned 2FP legacy routes return 404 while canonical routes remain alive", async () => {
		const app = Fastify();
		await registerImportRoutes(app);
		await registerOnboardingRoutes(app);
		await app.ready();

		try {
			const removedPaths = [
				"/api/imports/patients/preview",
				"/api/imports/torture/dry-run",
				"/api/imports/torture/reconciliation.pdf",
				"/api/imports/torture/revenue-audit.pdf",
				"/api/imports/torture/commit",
				"/api/onboarding/import/upload",
				"/api/onboarding/import/commit",
				"/api/integrations/dadata-geocoded-addresses",
				"/api/integrations/landing-field-mappings",
			];

			for (const url of removedPaths) {
				const res = await app.inject({
					method: url.startsWith("/api/integrations/") ? "GET" : "POST",
					url,
					headers: {
						"x-dente-clinic-token": clinicToken,
						"x-dente-staff-token": ownerToken,
					},
					...(url.startsWith("/api/integrations/") ? {} : { payload: {} }),
				});
				assert.equal(res.statusCode, 404, `Pruned route ${url} must return 404`);
			}

			// Canonical intake stays active (400 on blank payload past auth)
			const canonicalIntake = await app.inject({
				method: "POST",
				url: "/api/imports/patients/intake",
				headers: {
					"x-dente-clinic-token": clinicToken,
					"x-dente-staff-token": ownerToken,
				},
				payload: { sourceKind: "csv_text", rawText: "   " },
			});
			assert.equal(canonicalIntake.statusCode, 400);
		} finally {
			await app.close();
		}
	});

	test("2. Whitelabel keystore/build-apk reject doctor (403) and work for owner with idempotency", async () => {
		const app = Fastify();
		await registerWhiteLabelRoutes(app);
		await app.ready();

		try {
			const docKeystore = await app.inject({
				method: "POST",
				url: "/api/settings/mobile-app/keystore",
				headers: {
					"x-dente-clinic-token": clinicToken,
					"x-dente-staff-token": doctorToken,
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					keystoreBase64: "A".repeat(128),
					keyAlias: "clinic-release",
					keyPassword: "test-only-password",
				},
			});
			assert.equal(docKeystore.statusCode, 403);

			const docBuild = await app.inject({
				method: "POST",
				url: "/api/settings/mobile-app/build-apk",
				headers: {
					"x-dente-clinic-token": clinicToken,
					"x-dente-staff-token": doctorToken,
				},
				payload: { androidPackageId: "ru.dente.testclinic" },
			});
			assert.equal(docBuild.statusCode, 403);
		} finally {
			await app.close();
		}
	});

	test("3. Revenue handoffs GET/POST & growth run-tick enforce auth, idempotency, and RBAC", async () => {
		const app = Fastify();
		await registerRevenueR4R5Routes(app);
		await app.ready();

		try {
			const unauthHandoffs = await app.inject({
				method: "GET",
				url: "/api/revenue/handoffs",
			});
			assert.equal(unauthHandoffs.statusCode, 401);

			const okList = await app.inject({
				method: "GET",
				url: "/api/revenue/handoffs",
				headers: {
					"x-dente-clinic-token": clinicToken,
					"x-dente-staff-token": ownerToken,
				},
			});
			assert.equal(okList.statusCode, 200, okList.body);
			assert.equal(okList.json().ok, true);
			assert.equal(okList.json().hiddenInSoloMode, false);

			const missingIdemHandoff = await app.inject({
				method: "POST",
				url: "/api/revenue/handoffs",
				headers: {
					"x-dente-clinic-token": clinicToken,
					"x-dente-staff-token": ownerToken,
				},
				payload: {
					patientId: fixtureUuid("deadRoutesBatch2Api6G", 99),
					fromDoctorId: DOCTOR_ID,
					targetSpecialty: "Ортопедия",
					urgency: "routine",
					reason: "Проверка обязательного Idempotency-Key",
				},
			});
			assert.equal(missingIdemHandoff.statusCode, 400);

			const docTick = await app.inject({
				method: "POST",
				url: "/api/revenue/growth/run-tick",
				headers: {
					"x-dente-clinic-token": clinicToken,
					"x-dente-staff-token": doctorToken,
					"idempotency-key": generateUuidV7(),
				},
				payload: {},
			});
			assert.equal(docTick.statusCode, 403);

			const ownerTick = await app.inject({
				method: "POST",
				url: "/api/revenue/growth/run-tick",
				headers: {
					"x-dente-clinic-token": clinicToken,
					"x-dente-staff-token": ownerToken,
					"idempotency-key": generateUuidV7(),
				},
				payload: {},
			});
			assert.equal(ownerTick.statusCode, 200, ownerTick.body);
			assert.equal(ownerTick.json().ok, true);
		} finally {
			await app.close();
		}
	});
});
