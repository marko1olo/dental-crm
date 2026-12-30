/**
 * batch301ReceiptLedgerTrim6G.test.ts — PG18 integration proof for Batch 301.
 *
 * Verifies all 6 `tx.insert(cashOperations)` points across all 3 routing branches of
 * `applyCashBoxFiscalReceipt`:
 * 1. Explicit non-cashless `cashBoxId` (mainBox): cash -> mainBox, electronic -> cashlessBox
 * 2. Explicit cashless `cashBoxId` (cashlessBox): cash -> mainBox, electronic -> cashlessBox
 * 3. Automatic routing (`cashBoxId: undefined`): cash -> mainBox, electronic -> cashlessBox
 *
 * Each branch tests whitespace-only (`"   \t  "` -> `null`), empty string (`""` -> `null`),
 * and padded non-empty strings (`"  Кассир Тест  "` -> `"Кассир Тест"`,
 * `"  https://ofd.test/r/1  "` -> `"https://ofd.test/r/1"`), while verifying exact `BigInt`
 * drawer balances and shift totals.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { and, asc, eq } from "drizzle-orm";
import {
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { applyCashBoxFiscalReceipt } from "../../routes/fiscal/receiptRoutes/receiptCashBoxLedger.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

interface SeededFixture {
	readonly orgId: string;
	readonly userId: string;
	readonly patientId: string;
	readonly mainBoxId: string;
	readonly cashlessBoxId: string;
	readonly mainShiftId: string;
	readonly cashlessShiftId: string;
}

function makeFixture(tag: string, offset: number): SeededFixture {
	return {
		orgId: fixtureUuid(tag, offset + 1),
		userId: fixtureUuid(tag, offset + 2),
		patientId: fixtureUuid(tag, offset + 3),
		mainBoxId: fixtureUuid(tag, offset + 4),
		cashlessBoxId: fixtureUuid(tag, offset + 5),
		mainShiftId: fixtureUuid(tag, offset + 6),
		cashlessShiftId: fixtureUuid(tag, offset + 7),
	};
}

async function seedLedgerFixture(
	tx: Parameters<Parameters<typeof withFixtureTenant>[1]>[0],
	f: SeededFixture,
): Promise<void> {
	await tx.insert(organizations).values({ id: f.orgId, name: "B301 Ledger Trim Clinic" }).onConflictDoNothing();
	await tx.insert(users).values({
		id: f.userId,
		organizationId: f.orgId,
		fullName: "Тестовый Кассир",
		role: "owner",
		isActive: true,
	});
	await tx.insert(patients).values({
		id: f.patientId,
		organizationId: f.orgId,
		fullName: "Тестовый Плательщик",
		phone: "+79005550101",
	});
	await tx.insert(cashBoxes).values([
		{
			id: f.mainBoxId,
			organizationId: f.orgId,
			name: "Основная касса",
			type: "main",
			isMain: true,
			isCashless: false,
			balanceKopecks: 10000n,
		},
		{
			id: f.cashlessBoxId,
			organizationId: f.orgId,
			name: "Эквайринг",
			type: "cashless",
			isMain: false,
			isCashless: true,
			balanceKopecks: 20000n,
		},
	]);
	await tx.insert(cashBoxShifts).values([
		{
			id: f.mainShiftId,
			organizationId: f.orgId,
			cashBoxId: f.mainBoxId,
			openedByUserId: f.userId,
			status: "open",
			startBalanceKopecks: 10000n,
			incomeTotalKopecks: 0n,
		},
		{
			id: f.cashlessShiftId,
			organizationId: f.orgId,
			cashBoxId: f.cashlessBoxId,
			openedByUserId: f.userId,
			status: "open",
			startBalanceKopecks: 20000n,
			incomeTotalKopecks: 0n,
		},
	]);
}

const ROUTING_CASES = [
	{ name: "explicit non-cashless box", cashBoxKind: "main" as const, tag: "b301Main" },
	{ name: "explicit cashless box", cashBoxKind: "cashless" as const, tag: "b301Cashless" },
	{ name: "automatic routing (no cashBoxId)", cashBoxKind: "auto" as const, tag: "b301Auto" },
] as const;

describe("Batch 301: receiptCashBoxLedger trims cashierFullName and ofdVerificationUrl across all 6 insert sites", () => {
	for (let idx = 0; idx < ROUTING_CASES.length; idx += 1) {
		const routingCase = ROUTING_CASES[idx]!;
		it(`persists trimmed values and normalizes whitespace/empty to null (${routingCase.name})`, async () => {
			const f = makeFixture(routingCase.tag, idx * 20);
			const chosenCashBoxId =
				routingCase.cashBoxKind === "main"
					? f.mainBoxId
					: routingCase.cashBoxKind === "cashless"
						? f.cashlessBoxId
						: undefined;

			await purgeFixtureOrganizations([f.orgId]);
			try {
				await withFixtureTenant(f.orgId, async (tx) => {
					await seedLedgerFixture(tx, f);

					// 1) Whitespace-only strings -> must store SQL NULL in both cash and electronic rows
					await applyCashBoxFiscalReceipt(
						tx,
						f.orgId,
						{
							...(chosenCashBoxId ? { cashBoxId: chosenCashBoxId } : {}),
							patientId: f.patientId,
							operationType: "income",
							cashKopecks: 150000,
							electronicCardKopecks: 250000,
							sbpKopecks: 0,
							prepaidKopecks: 0,
							creditKopecks: 0,
							totalKopecks: 400000,
							cashierFullName: "   \t  ",
						},
						{
							fiscalDocumentNumber: "3011",
							ofdVerificationUrl: "  \n\t ",
						},
						{ skipDuplicatePaymentCheck: true },
					);

					// 2) Empty strings -> must store SQL NULL
					await applyCashBoxFiscalReceipt(
						tx,
						f.orgId,
						{
							...(chosenCashBoxId ? { cashBoxId: chosenCashBoxId } : {}),
							patientId: f.patientId,
							operationType: "income",
							cashKopecks: 100000,
							electronicCardKopecks: 0,
							sbpKopecks: 200000,
							prepaidKopecks: 0,
							creditKopecks: 0,
							totalKopecks: 300000,
							cashierFullName: "",
						},
						{
							fiscalDocumentNumber: "3012",
							ofdVerificationUrl: "",
						},
						{ skipDuplicatePaymentCheck: true },
					);

					// 3) Padded valid strings -> must store trimmed values
					await applyCashBoxFiscalReceipt(
						tx,
						f.orgId,
						{
							...(chosenCashBoxId ? { cashBoxId: chosenCashBoxId } : {}),
							patientId: f.patientId,
							operationType: "income",
							cashKopecks: 50000,
							electronicCardKopecks: 70000,
							sbpKopecks: 0,
							prepaidKopecks: 0,
							creditKopecks: 0,
							totalKopecks: 120000,
							cashierFullName: "  Кассир Тест  ",
						},
						{
							fiscalDocumentNumber: "3013",
							ofdVerificationUrl: "  https://ofd.test/r/1  ",
						},
						{ skipDuplicatePaymentCheck: true },
					);

					const ops = await tx
						.select()
						.from(cashOperations)
						.where(eq(cashOperations.organizationId, f.orgId))
						.orderBy(asc(cashOperations.kkmDocNumber), asc(cashOperations.cashBoxId));

					assert.equal(ops.length, 6, `${routingCase.name}: expected 3 cash + 3 electronic rows`);

					const byDoc = (docNum: string) => ops.filter((r) => r.kkmDocNumber === docNum);
					for (const docNum of ["3011", "3012"]) {
						const pair = byDoc(docNum);
						assert.equal(pair.length, 2, `${routingCase.name} doc ${docNum}: expected cash & electronic rows`);
						assert.ok(pair.some((r) => r.cashBoxId === f.mainBoxId));
						assert.ok(pair.some((r) => r.cashBoxId === f.cashlessBoxId));
						for (const row of pair) {
							assert.equal(row.operatorName, null, `${routingCase.name} doc ${docNum} box=${row.cashBoxId} operatorName must be null`);
							assert.equal(row.kkmReceiptUrl, null, `${routingCase.name} doc ${docNum} box=${row.cashBoxId} kkmReceiptUrl must be null`);
						}
					}

					const paddedPair = byDoc("3013");
					assert.equal(paddedPair.length, 2, `${routingCase.name} doc 3013: expected cash & electronic rows`);
					assert.ok(paddedPair.some((r) => r.cashBoxId === f.mainBoxId));
					assert.ok(paddedPair.some((r) => r.cashBoxId === f.cashlessBoxId));
					for (const row of paddedPair) {
						assert.equal(row.operatorName, "Кассир Тест");
						assert.equal(row.kkmReceiptUrl, "https://ofd.test/r/1");
					}

					const [mainBoxAfter] = await tx
						.select()
						.from(cashBoxes)
						.where(and(eq(cashBoxes.id, f.mainBoxId), eq(cashBoxes.organizationId, f.orgId)));
					const [cashlessBoxAfter] = await tx
						.select()
						.from(cashBoxes)
						.where(and(eq(cashBoxes.id, f.cashlessBoxId), eq(cashBoxes.organizationId, f.orgId)));
					assert.equal(mainBoxAfter?.balanceKopecks, 310000n);
					assert.equal(cashlessBoxAfter?.balanceKopecks, 540000n);

					const [mainShiftAfter] = await tx
						.select()
						.from(cashBoxShifts)
						.where(and(eq(cashBoxShifts.id, f.mainShiftId), eq(cashBoxShifts.organizationId, f.orgId)));
					const [cashlessShiftAfter] = await tx
						.select()
						.from(cashBoxShifts)
						.where(and(eq(cashBoxShifts.id, f.cashlessShiftId), eq(cashBoxShifts.organizationId, f.orgId)));
					assert.equal(mainShiftAfter?.incomeTotalKopecks, 300000n);
					assert.equal(cashlessShiftAfter?.incomeTotalKopecks, 520000n);
				});
			} finally {
				await purgeFixtureOrganizations([f.orgId]);
			}
		});
	}
});
