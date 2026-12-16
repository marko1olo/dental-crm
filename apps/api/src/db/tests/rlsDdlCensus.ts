/**
 * rlsDdlCensus.ts — тестовый инвентарь RLS-покрытия по живой очереди DDL Drizzle.
 *
 * Зачем: контракт rls.ts — «все RLS-политики fail-closed: запрос к тенантной
 * таблице без withTenantCtx возвращает 0 строк». Контракт держится только если
 * У КАЖДОЙ мультитенантной таблицы (есть organization_id) в очереди миграций
 * есть неразрывная тройка: ENABLE + FORCE ROW LEVEL SECURITY + политика
 * tenant_isolation. Этот модуль сверяет Drizzle-схему с *.sql миграциями и
 * возвращает список таблиц-нарушителей. Выброс новой таблицы без RLS — красный
 * тест, а не тихая дыра изоляции тенантов.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { getTableColumns, getTableName, is, Table } from "drizzle-orm";
import * as schema from "../schema.js";

const ENABLE_RLS_RE =
	/ALTER TABLE\s+(?:IF NOT EXISTS\s+)?"?(?:public"?\."?)?([a-z0-9_]+)"?\s+ENABLE ROW LEVEL SECURITY/gi;
const FORCE_RLS_RE =
	/ALTER TABLE\s+(?:IF NOT EXISTS\s+)?"?(?:public"?\."?)?([a-z0-9_]+)"?\s+FORCE ROW LEVEL SECURITY/gi;
const TENANT_POLICY_RE =
	/CREATE POLICY\s+"?[a-z0-9_]*tenant_isolation[a-z0-9_]*"?\s+ON\s+(?:ONLY\s+)?"?(?:public"?\."?)?([a-z0-9_]+)"?/gi;

/** Осознанно non-RLS исключение (аудит S1): индекс публичных маршрутов. */
export const RLS_EXEMPT_TABLES: ReadonlySet<string> = new Set(["public_route_index"]);

export interface RlsCensus {
	readonly enabled: ReadonlySet<string>;
	readonly forced: ReadonlySet<string>;
	readonly tenantPolicy: ReadonlySet<string>;
}

/** Собирает RLS-покрытие по всем *.sql миграциям каталога Drizzle. */
export function collectRlsCensus(drizzleDir: string): RlsCensus {
	const enabled = new Set<string>();
	const forced = new Set<string>();
	const tenantPolicy = new Set<string>();

	for (const file of readdirSync(drizzleDir)) {
		if (!file.endsWith(".sql")) continue;
		const sql = readFileSync(join(drizzleDir, file), "utf-8");

		for (const match of sql.matchAll(ENABLE_RLS_RE)) enabled.add(match[1]);
		for (const match of sql.matchAll(FORCE_RLS_RE)) forced.add(match[1]);
		for (const match of sql.matchAll(TENANT_POLICY_RE)) tenantPolicy.add(match[1]);

		// DO-циклы: FOREACH tbl IN ARRAY ARRAY['a','b',...] с ENABLE/FORCE/policy в теле.
		for (const loop of sql.matchAll(
			/FOREACH\s+\w+\s+IN\s+ARRAY\s+ARRAY\[(.*?)\]\s*(.*?)END\s+LOOP/gis,
		)) {
			const names = Array.from(loop[1].matchAll(/'([a-z0-9_]+)'/g), (m) => m[1]);
			const body = loop[2];
			if (/ENABLE ROW LEVEL SECURITY/i.test(body)) for (const n of names) enabled.add(n);
			if (/FORCE ROW LEVEL SECURITY/i.test(body)) for (const n of names) forced.add(n);
			if (/CREATE POLICY/i.test(body)) for (const n of names) tenantPolicy.add(n);
		}
	}

	return { enabled, forced, tenantPolicy };
}

/** Мультитенантные таблицы Drizzle-схемы: pgTable с колонкой organization_id. */
export function getTenantTableNames(): string[] {
	const names: string[] = [];
	for (const value of Object.values(schema)) {
		if (!is(value, Table)) continue;
		const columns = getTableColumns(value);
		if (columns.organizationId) names.push(getTableName(value));
	}
	return names.sort();
}

/** Таблицы-нарушители: мультитенантные без полной тройки ENABLE+FORCE+политики. */
export function findRlsGaps(census: RlsCensus, tenantTables: readonly string[]): string[] {
	return tenantTables.filter(
		(t) =>
			!RLS_EXEMPT_TABLES.has(t) &&
			(!census.enabled.has(t) || !census.forced.has(t) || !census.tenantPolicy.has(t)),
	);
}
