/**
 * waveB9RlsUsingWithCheckAndCanonicalBypass.test.ts — B9 / S11-02 + S11-04.
 *
 * Два инварианта: один на статике миграций, второй на живой PostgreSQL 18.
 *
 * 1. S11-02: у каждой ЖИВОЙ tenant_isolation-политики (таблица не дропнута
 *    последующими миграциями) есть явный WITH CHECK. USING-конверсия в
 *    FOR SELECT молча уберёт и без того отсутствующую защиту записи —
 *    политика без WITH CHECK не имеет права существовать (DATABASE.md:
 *    «tenant_isolation policy with both USING and WITH CHECK»). Мёртвые
 *    политики дропнутых таблиц (0316) не в счёт: таблицы нет — политики нет.
 *
 * 2. S11-04: обхол superuser читает строки во ВСЕХ шести таблицах 0323
 *    (analytics_daily_facts, accounting_adjustment_notes,
 *    cash_shift_handover_discrepancies, acquiring_shift_reconciliations,
 *    acquiring_reconciliation_items, clinic_anomaly_alerts). Миграция 0323
 *    проверяла несуществующий GUC `app.rls_superuser_bypass = '1'`, поэтому
 *    обход не срабатывал и аналитика/фрод-мониторинг под withSuperuserBypass
 *    видели [] — слепы. Канонический GUC — `app.superuser_bypass = 'on'`.
 *
 * Сид идёт через ТЕНАНТ-КОНТЕКСТ (withFixtureTenant), а не через обход:
 * WITH CHECK у всех шести таблиц байпаса не содержит — запись под обходом
 * и не должна работать (DATABASE.md: WITH CHECK не имеет escape). Чтение —
 * под withSuperuserBypass: до фикса все шесть счётчиков равны 0 (красный),
 * после фикса — по 1 строке в каждой. Негативный контроль: чтение тем же
 * механизмом под ЧУЖИМ тенантом обязано остаться пустым — канонический
 * байпас не превращается в гостевой пропуск.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, test } from "node:test";
import { getTableName } from "drizzle-orm";
import { requireDatabaseUrl } from "../db/client.js";
import { withSuperuserBypass, withTenantReadCtx } from "../db/rls.js";
import {
	acquiringReconciliationItems,
	acquiringShiftReconciliations,
	analyticsDailyFacts,
	accountingAdjustmentNotes,
	cashBoxShifts,
	cashBoxes,
	cashOperations,
	cashShiftHandoverDiscrepancies,
	clinicAnomalyAlerts,
	clinics,
	organizations,
	users,
} from "../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const NAMESPACE = "waveB9RlsUsingWithCheckAndCanonicalBypass";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const USER_ID = fixtureUuid(NAMESPACE, 3);
const OTHER_ORG_ID = fixtureUuid(NAMESPACE, 4);
const CASH_BOX_ID = fixtureUuid(NAMESPACE, 5);
const CASH_SHIFT_ID = fixtureUuid(NAMESPACE, 6);
const CASH_OPERATION_ID = fixtureUuid(NAMESPACE, 7);
const RECONCILIATION_ID = fixtureUuid(NAMESPACE, 8);

const MIGRATIONS_DIR = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"../../drizzle",
);

interface PolicyDef {
	table: string;
	policy: string;
	body: string;
}

/** Живые таблицы на голове миграций: CREATE MINUS DROP. */
function liveTables(): Set<string> {
	const created = new Set<string>();
	const dropped = new Set<string>();
	for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
		const content = readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
		for (const m of content.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?"?([a-z_0-9]+)"?/gi)) {
			const table = m[1];
			if (table !== undefined) created.add(table);
		}
		for (const m of content.matchAll(/DROP TABLE (?:IF EXISTS )?"?([a-z_0-9]+)"?/gi)) {
			const table = m[1];
			if (table !== undefined) dropped.add(table);
		}
	}
	// Set.prototype.difference доступен с Node 22; CI и песочница на Node 20.
	const live = new Set<string>();
	for (const table of created) {
		if (!dropped.has(table)) live.add(table);
	}
	return live;
}

/**
 * Парсит CREATE POLICY верхнего уровня из миграций. Тело — от заголовка до
 * следующего top-level оператора или конца файла. DO-блоки с динамическим
 * CREATE POLICY сюда не попадают: их FORMAT-строки не матчатся на заголовок
 * с началом строки, а факт их WITH CHECK проверен вручную (0344/0345 — обе
 * ветки динамической политики задают WITH CHECK).
 */
function parsePolicies(): PolicyDef[] {
	const policies: PolicyDef[] = [];
	for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
		const content = readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
		const headerRe = /^CREATE POLICY "?([a-zA-Z_0-9]+)"?\s+ON\s+"?([a-z_0-9]+)"?/gm;
		let match: RegExpExecArray | null;
		while ((match = headerRe.exec(content)) !== null) {
			const start = match.index;
			const nextStmt = content
				.slice(start + 1)
				.search(/\n(ALTER TABLE|CREATE INDEX|CREATE POLICY|CREATE TABLE|DROP POLICY|INSERT INTO|UPDATE )/);
			const end = nextStmt === -1 ? content.length : start + 1 + nextStmt;
			const policy = match[1];
			const table = match[2];
			if (policy === undefined || table === undefined) continue;
			policies.push({
				table,
				policy,
				body: content.slice(start, end),
			});
		}
	}
	return policies;
}

test("S11-02: каждая живая tenant_isolation-политика имеет явный WITH CHECK", () => {
	const live = liveTables();
	const offenders = parsePolicies().filter(
		(p) =>
			p.policy === "tenant_isolation" &&
			live.has(p.table) &&
			!/WITH\s+CHECK/i.test(p.body),
	);
	assert.equal(
		offenders.length,
		0,
		`Живые политики без явного WITH CHECK (S11-02):\n${offenders
			.map((p) => `  ${p.table}`)
			.join("\n")}\nУ каждой tenant_isolation-политики USING обязан сопровождаться WITH CHECK.`,
	);
});

describe("S11-04: обхол superuser читает строки в шести таблицах 0323", () => {
	before(async () => {
		requireDatabaseUrl();
		// Уборка на входе: прогон, убитый до after, не оставляет мусора.
		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "ООО «Б9 РЛС Тест»" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({ id: CLINIC_ID, organizationId: ORG_ID, name: "Клиника Б9" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: USER_ID,
					organizationId: ORG_ID,
					role: "doctor",
					fullName: "Д-р Б9",
				})
				.onConflictDoNothing();
			await tx
				.insert(cashBoxes)
				.values({
					id: CASH_BOX_ID,
					organizationId: ORG_ID,
					name: "Касса Б9",
					type: "main",
				})
				.onConflictDoNothing();
			await tx
				.insert(cashBoxShifts)
				.values({
					id: CASH_SHIFT_ID,
					organizationId: ORG_ID,
					cashBoxId: CASH_BOX_ID,
					openedByUserId: USER_ID,
				})
				.onConflictDoNothing();
			await tx
				.insert(cashOperations)
				.values({
					id: CASH_OPERATION_ID,
					organizationId: ORG_ID,
					cashBoxId: CASH_BOX_ID,
					shiftId: CASH_SHIFT_ID,
					operationType: "income",
					amountKopecks: 100n,
				})
				.onConflictDoNothing();

			// Шесть таблиц 0323 — по одной строке тенанта ORG_ID. Столбцы сверх
			// organization_id у всех шести nullable или с дефолтом.
			await tx
				.insert(analyticsDailyFacts)
				.values({ organizationId: ORG_ID, clinicId: CLINIC_ID, factDate: "2026-12-16" });
			await tx.insert(accountingAdjustmentNotes).values({
				organizationId: ORG_ID,
				noteNumber: "B9-1",
				noteKind: "debit_note",
				targetClosedPeriodYm: "2026-11",
				postingOpenPeriodYm: "2026-12",
				referenceEntityType: "payment",
				referenceEntityId: CLINIC_ID,
				signedDeltaKopecks: 100n,
				reason: "b9 repro",
				approvedByUserId: USER_ID,
			});
			await tx.insert(cashShiftHandoverDiscrepancies).values({
				organizationId: ORG_ID,
				cashShiftId: CASH_SHIFT_ID,
				cashBoxId: CASH_BOX_ID,
				expectedCashKopecks: 100n,
				countedCashKopecks: 150n,
				deltaKopecks: 50n,
				adjustingCashOperationId: CASH_OPERATION_ID,
			});
			await tx.insert(acquiringShiftReconciliations).values({
				id: RECONCILIATION_ID,
				organizationId: ORG_ID,
				provider: "manual_csv",
				reconciliationDate: "2026-12-16",
			});
			await tx.insert(acquiringReconciliationItems).values({
				organizationId: ORG_ID,
				reconciliationId: RECONCILIATION_ID,
				matchStatus: "amount_mismatch",
			});
			await tx.insert(clinicAnomalyAlerts).values({
				organizationId: ORG_ID,
				ruleCode: "cash_refund_spike",
				severity: "medium",
				entityType: "payment",
				dedupeKey: "b9-repro-1",
			});
		});

		// Чужой тенант — только организация, строк в шести таблицах у него нет.
		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: OTHER_ORG_ID, name: "ООО «Б9 Чужой»" })
				.onConflictDoNothing();
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
	});

	for (const table of [
		analyticsDailyFacts,
		accountingAdjustmentNotes,
		cashShiftHandoverDiscrepancies,
		acquiringShiftReconciliations,
		acquiringReconciliationItems,
		clinicAnomalyAlerts,
	]) {
		test(`байпас видит строку в ${getTableName(table)}`, async () => {
			const rows = await withSuperuserBypass(async (tx) => tx.select().from(table));
			assert.equal(
				rows.length,
				1,
				`Обхол superuser под withSuperuserBypass не видит строку в ${getTableName(table)}: ` +
					`политика не признаёт канонический GUC app.superuser_bypass (S11-04).`,
			);
		});

		test(`чужой тенант не видит строку в ${getTableName(table)}`, async () => {
			const rows = await withTenantReadCtx(OTHER_ORG_ID, async (tx) =>
				tx.select().from(table),
			);
			assert.equal(
				rows.length,
				0,
				`Чужой тенант видит строки в ${getTableName(table)} — изоляция сломана.`,
			);
		});
	}
});
