import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";
import {
	collectRlsCensus,
	findRlsGaps,
	getTenantTableNames,
} from "./rlsDdlCensus.js";

const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), "../../../drizzle");

describe("FORCE RLS coverage: every tenant table in the DDL queue (fail-closed contract)", () => {
	test("every tenant-scoped table has ENABLE + FORCE + tenant_isolation in migrations", () => {
		const census = collectRlsCensus(drizzleDir);
		const tenantTables = getTenantTableNames();
		const gaps = findRlsGaps(census, tenantTables);

		assert.deepEqual(
			gaps,
			[],
			`Мультитенантные таблицы без полной тройки ENABLE+FORCE ROW LEVEL SECURITY+tenant_isolation ` +
				`(контракт fail-closed rls.ts на них не действует — запрос без withTenantCtx возвращает чужие строки):\n${gaps.join(", ")}`,
		);
	});

	test("census is non-trivial: the schema exposes tenant tables to protect", () => {
		const tenantTables = getTenantTableNames();
		assert.ok(
			tenantTables.length > 250,
			`ожидаем >250 тенантных таблиц по схеме, получено ${tenantTables.length}`,
		);
		for (const mustExist of ["patients", "payments", "organization_api_keys"]) {
			assert.ok(tenantTables.includes(mustExist), `${mustExist} обязан быть в тенантном реестре`);
		}
	});
});
