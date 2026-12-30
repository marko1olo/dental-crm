/**
 * batch158PublicHtmlContrast6G.test.ts — 6G PG18 + Fastify HTTP test verifying
 * public HTML action/offer buttons use WCAG AA teal #0f766e on #fff (>= 5.4:1)
 * instead of failing #0d9488 (3.74:1).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	appointments,
	chairs,
	clinics,
	organizations,
	patients,
	users,
	waitlistSlotOfferClaims,
	waitlistSlotOffers,
} from "../../db/schema.js";
import { registerPublicAppointmentActionRoutes } from "../../routes/publicAppointmentActions.js";
import { registerPublicGapOfferRoutes } from "../../routes/publicGapOfferRoutes.js";
import { issueAppointmentActionLinks } from "../../services/communications/appointmentActionLinks.js";
import { createOrGetWaitlistOfferInTx } from "../../services/revenue/gapFiller/gapFillerWaveService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch158PublicHtmlContrast6G";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const DOCTOR_ID = fixtureUuid(NS, 3);
const CHAIR_ID = fixtureUuid(NS, 4);
const PATIENT_ID = fixtureUuid(NS, 5);
const APPT_CONFIRM_ID = fixtureUuid(NS, 6);
const APPT_CANCELLED_ID = fixtureUuid(NS, 7);

function relativeLuminance(hex: string): number {
	const clean = hex.trim().replace(/^#/, "");
	const full =
		clean.length === 3
			? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
			: clean;
	const r = Number.parseInt(full.slice(0, 2), 16) / 255;
	const g = Number.parseInt(full.slice(2, 4), 16) / 255;
	const b = Number.parseInt(full.slice(4, 6), 16) / 255;
	const toLinear = (c: number) =>
		c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(fgHex: string, bgHex: string): number {
	const l1 = relativeLuminance(fgHex);
	const l2 = relativeLuminance(bgHex);
	const lighter = Math.max(l1, l2);
	const darker = Math.min(l1, l2);
	return (lighter + 0.05) / (darker + 0.05);
}

describe("Batch158 — Public HTML Button Contrast WCAG AA (PG18, 6G)", () => {
	let app: FastifyInstance;
	let confirmCode = "";
	let gapShortCode = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		app = createTenantTestApp();
		await registerPublicAppointmentActionRoutes(app);
		await registerPublicGapOfferRoutes(app);

		const soon = new Date(Date.now() + 24 * 60 * 60 * 1000);
		const slotStart = new Date(Date.now() + 36 * 60 * 60 * 1000);
		const slotEnd = new Date(slotStart.getTime() + 45 * 60 * 1000);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Контраст Тест",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Клиника Контраст",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				fullName: "Тестовый Врач Контраста",
				role: "doctor",
				isActive: true,
			});
			await tx.insert(chairs).values({
				id: CHAIR_ID,
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				name: "Кресло 1",
				active: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Тестовый Пациент Контраста",
			});
			await tx.insert(appointments).values([
				{
					id: APPT_CONFIRM_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					status: "planned",
					startsAt: soon,
					endsAt: new Date(soon.getTime() + 30 * 60 * 1000),
				},
				{
					id: APPT_CANCELLED_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					status: "cancelled",
					startsAt: slotStart,
					endsAt: slotEnd,
				},
			]);

			const links = await issueAppointmentActionLinks(
				{
					organizationId: ORG_ID,
					appointmentId: APPT_CONFIRM_ID,
					startsAt: soon,
				},
				new Date(),
				{ DENTE_PUBLIC_BASE_URL: "https://clinic.example" },
				tx,
			);
			const confirmUrl = links?.confirmLink ?? "";
			confirmCode = confirmUrl.split("/").pop() ?? "";

			const offer = await createOrGetWaitlistOfferInTx(tx, {
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				sourceAppointmentId: APPT_CANCELLED_ID,
				cancelledPatientId: PATIENT_ID,
				doctorUserId: DOCTOR_ID,
				chairId: CHAIR_ID,
				slotStartsAt: slotStart,
				slotEndsAt: slotEnd,
				sourceTrigger: "crm_mutation",
			});
			await tx
				.update(waitlistSlotOffers)
				.set({ status: "open", currentWave: 1 })
				.where(eq(waitlistSlotOffers.id, offer.id));

			gapShortCode = `B158${randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`;
			await tx.insert(waitlistSlotOfferClaims).values({
				organizationId: ORG_ID,
				offerId: offer.id,
				patientId: PATIENT_ID,
				candidatePool: "waitlist",
				priorityScore: 100,
				waveNumber: 1,
				shortCode: gapShortCode,
				channel: "telegram",
				status: "sent",
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await app.close();
	});

	it("GET /api/p/:code renders confirm button with #0f766e on #fff (contrast >= 5.4:1)", async () => {
		assert.ok(confirmCode.length > 0, "confirmCode must be issued");
		const res = await app.inject({
			method: "GET",
			url: `/api/p/${confirmCode}`,
		});
		assert.equal(res.statusCode, 200);
		assert.equal(res.body.includes("#0d9488"), false, "Legacy failing #0d9488 must be removed");
		const match = res.body.match(
			/<button\b[^>]*style="[^"]*background:\s*(#[0-9a-fA-F]{3,6});\s*color:\s*(#[0-9a-fA-F]{3,6})/,
		);
		assert.ok(match, "Button background and foreground colors must be present");
		const bg = match[1] ?? "";
		const fg = match[2] ?? "";
		assert.equal(bg.toLowerCase(), "#0f766e");
		assert.ok(contrastRatio(fg, bg) >= 5.4, `Expected contrast >= 5.4, got ${contrastRatio(fg, bg)}`);
	});

	it("GET /api/g/:shortCode renders claim button with #0f766e on #fff (contrast >= 5.4:1)", async () => {
		assert.ok(gapShortCode.length > 0, "gapShortCode must be created");
		const res = await app.inject({
			method: "GET",
			url: `/api/g/${gapShortCode}`,
		});
		assert.equal(res.statusCode, 200);
		assert.equal(res.body.includes("#0d9488"), false, "Legacy failing #0d9488 must be removed");
		const match = res.body.match(
			/<button\b[^>]*style="[^"]*background:\s*(#[0-9a-fA-F]{3,6});\s*color:\s*(#[0-9a-fA-F]{3,6})/,
		);
		assert.ok(match, "Claim button background and foreground colors must be present");
		const bg = match[1] ?? "";
		const fg = match[2] ?? "";
		assert.equal(bg.toLowerCase(), "#0f766e");
		assert.ok(contrastRatio(fg, bg) >= 5.4, `Expected contrast >= 5.4, got ${contrastRatio(fg, bg)}`);
	});
});
