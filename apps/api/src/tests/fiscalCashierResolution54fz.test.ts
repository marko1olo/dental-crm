import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { withTenantReadCtx } from "../db/rls.js";
import { organizations, users } from "../db/schema.js";
import { partialRefundBodySchema } from "../routes/billingRoutes/types.js";
import { normalizeTaxSystem as normalizeCloudKktTaxSystem } from "../services/kkt/providers/cloudKktFactory.js";
import { parseFfd12Payload } from "../services/hardware/queueModules/queuePayloadUtils.js";
import { FiscalReceiptFactory } from "../services/kkt/FiscalReceiptFactory.js";
import { resolveEffectiveCashierFullName } from "../services/kkt/resolveCashierFullName.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const ORG_WITH_STAFF = fixtureUuid("fiscalCashierResolution54fz", 1);
const ORG_EMPTY = fixtureUuid("fiscalCashierResolution54fz", 2);

describe("54-FZ Tag 1021 cashier resolution without phantom actors", () => {
	after(async () => {
		await purgeFixtureOrganizations([ORG_WITH_STAFF, ORG_EMPTY]);
	});

	it("FiscalReceiptFactory and queuePayloadUtils preserve explicit cashier and never invent Кассир-администратор", () => {
		const omittedReceipt = FiscalReceiptFactory.buildFfd12Receipt({
			patientId: "pat-54fz-1",
			operationType: "income",
			taxationSystem: "usn_income",
			totalKopecks: 150_000,
			cashKopecks: 150_000,
			items: [
				{
					name: "Осмотр стоматолога",
					priceKopecks: 150_000,
					quantity: 1,
					amountKopecks: 150_000,
					subject: "service",
					method: "full_payment",
					vatRate: "vat_none",
					measure: "piece",
				},
			],
		});
		assert.equal(omittedReceipt.tag1021_cashierName, "");

		const explicitReceipt = FiscalReceiptFactory.buildFfd12Receipt({
			patientId: "pat-54fz-1",
			operationType: "income",
			taxationSystem: "usn_income",
			cashierFullName: "  Смирнова Ольга Ивановна  ",
			totalKopecks: 150_000,
			cashKopecks: 150_000,
			items: [
				{
					name: "Осмотр стоматолога",
					priceKopecks: 150_000,
					quantity: 1,
					amountKopecks: 150_000,
					subject: "service",
					method: "full_payment",
					vatRate: "vat_none",
					measure: "piece",
				},
			],
		});
		assert.equal(explicitReceipt.tag1021_cashierName, "Смирнова Ольга Ивановна");

		const parsedEmpty = parseFfd12Payload({
			totalKopecks: 150_000,
			cashKopecks: 150_000,
		});
		assert.equal(parsedEmpty.tag1021_cashierName, "");

		const parsedExplicit = parseFfd12Payload({
			totalKopecks: 150_000,
			cashKopecks: 150_000,
			cashierFullName: "  Петров Алексей  ",
		});
		assert.equal(parsedExplicit.tag1021_cashierName, "Петров Алексей");
	});

	it("resolveEffectiveCashierFullName resolves real active PG18 staff (owner priority) and returns empty string when tenant has no users", async () => {
		await withFixtureTenant(ORG_WITH_STAFF, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_WITH_STAFF,
					name: "54-FZ Cashier Clinic",
				})
				.onConflictDoNothing();
			await tx.insert(users).values([
				{
					organizationId: ORG_WITH_STAFF,
					fullName: "Докторов Иван Сергеевич",
					role: "doctor",
					isActive: true,
				},
				{
					organizationId: ORG_WITH_STAFF,
					fullName: "Владельцева Елена Петровна",
					role: "owner",
					isActive: true,
				},
				{
					organizationId: ORG_WITH_STAFF,
					fullName: "Уволенный Админ",
					role: "admin",
					isActive: false,
				},
			]);
		});

		const resolvedExplicit = await withTenantReadCtx(ORG_WITH_STAFF, (tx) =>
			resolveEffectiveCashierFullName(tx, ORG_WITH_STAFF, "  Кассирова Мария  "),
		);
		assert.equal(resolvedExplicit, "Кассирова Мария");

		const resolvedFromDb = await withTenantReadCtx(ORG_WITH_STAFF, (tx) =>
			resolveEffectiveCashierFullName(tx, ORG_WITH_STAFF, "   "),
		);
		assert.equal(resolvedFromDb, "Владельцева Елена Петровна");

		await withFixtureTenant(ORG_EMPTY, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_EMPTY,
					name: "54-FZ Empty Staff Clinic",
				})
				.onConflictDoNothing();
		});
		const resolvedEmpty = await withTenantReadCtx(ORG_EMPTY, (tx) =>
			resolveEffectiveCashierFullName(tx, ORG_EMPTY, undefined),
		);
		assert.equal(resolvedEmpty, "");
	});

	it("W7: cloudKktFactory.normalizeTaxSystem fails closed on unknown values and partialRefundBodySchema omits phantom cashier default", async () => {
		assert.equal(normalizeCloudKktTaxSystem("osn"), "osn");
		assert.equal(normalizeCloudKktTaxSystem("osno"), "osn");
		assert.equal(normalizeCloudKktTaxSystem("usn_income_expense"), "usn_income_expense");
		assert.equal(normalizeCloudKktTaxSystem("eshn"), "eshn");
		assert.equal(normalizeCloudKktTaxSystem("esxn"), "eshn");
		assert.equal(normalizeCloudKktTaxSystem("psn"), "patent");
		assert.throws(() => normalizeCloudKktTaxSystem("typo_sno"), RangeError);

		const parsed = partialRefundBodySchema.safeParse({
			invoiceId: "11111111-1111-4111-8111-111111111111",
			patientId: "22222222-2222-4222-8222-222222222222",
			refundRequests: [{ itemId: "item-1", quantityToRefund: 1 }],
		});
		assert.equal(parsed.success, true);
		if (parsed.success) {
			assert.equal(parsed.data.cashierFullName, undefined);
		}
	});
});
