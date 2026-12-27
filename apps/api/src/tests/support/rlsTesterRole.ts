import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { dbRaw, type TenantTransaction } from "../../db/client.js";

const SAFE_PG_IDENTIFIER_RE = /^[a-z_][a-z0-9_]*$/;

class RollbackSentinel<T> extends Error {
	constructor(readonly value: T) {
		super("TX_LOCAL_RLS_ROLLBACK_SENTINEL");
		this.name = "RollbackSentinel";
	}
}

export interface TxLocalRlsRoleOptions {
	readonly tenantId: string;
	/** Tables granted `SELECT` to the temporary role (if omitted, grants `SELECT` on all public tables). */
	readonly selectTables?: readonly string[] | undefined;
	/** Tables granted `INSERT` so PG18 evaluates `FORCE RLS WITH CHECK` instead of failing on table ACL `42501`. */
	readonly insertTables?: readonly string[] | undefined;
	/** Tables granted `UPDATE` so PG18 evaluates `FORCE RLS USING/WITH CHECK` instead of failing on table ACL `42501`. */
	readonly updateTables?: readonly string[] | undefined;
}

function assertSafeIdentifiers(tables: readonly string[], optionName: string): void {
	for (const table of tables) {
		if (!SAFE_PG_IDENTIFIER_RE.test(table)) {
			throw new Error(
				`withTxLocalRlsTesterRole: invalid SQL table identifier "${table}" in ${optionName}`,
			);
		}
	}
}

/**
 * Runs a callback under a transaction-local `NOLOGIN NOSUPERUSER NOBYPASSRLS` role
 * and always rolls back the transaction afterward so:
 * 1) tests never race with suites that `DROP ROLE` global probe roles;
 * 2) clean PG18 databases need no pre-created global role;
 * 3) `FORCE RLS` policies are genuinely enforced even when the pool connects as a superuser.
 */
export async function withTxLocalRlsTesterRole<T>(
	options: TxLocalRlsRoleOptions,
	fn: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
	const selectTables = options.selectTables;
	const insertTables = options.insertTables ?? [];
	const updateTables = options.updateTables ?? [];
	if (selectTables) {
		assertSafeIdentifiers(selectTables, "selectTables");
	}
	assertSafeIdentifiers(insertTables, "insertTables");
	assertSafeIdentifiers(updateTables, "updateTables");

	const suffix = randomUUID().replace(/-/g, "").slice(0, 8);
	const tempRole = `dente_rls_probe_${process.pid}_${suffix}`;
	const roleIdent = sql.identifier(tempRole);

	try {
		await dbRaw.transaction(async (tx) => {
			await tx.execute(sql`CREATE ROLE ${roleIdent} NOLOGIN NOSUPERUSER NOBYPASSRLS`);
			await tx.execute(sql`GRANT USAGE ON SCHEMA public TO ${roleIdent}`);
			if (selectTables && selectTables.length > 0) {
				const list = sql.join(
					selectTables.map((table) => sql.identifier(table)),
					sql`, `,
				);
				await tx.execute(sql`GRANT SELECT ON TABLE ${list} TO ${roleIdent}`);
			} else if (!selectTables) {
				await tx.execute(sql`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${roleIdent}`);
			}
			if (insertTables.length > 0) {
				const list = sql.join(
					insertTables.map((table) => sql.identifier(table)),
					sql`, `,
				);
				await tx.execute(sql`GRANT INSERT ON TABLE ${list} TO ${roleIdent}`);
			}
			if (updateTables.length > 0) {
				const list = sql.join(
					updateTables.map((table) => sql.identifier(table)),
					sql`, `,
				);
				await tx.execute(sql`GRANT UPDATE ON TABLE ${list} TO ${roleIdent}`);
			}
			await tx.execute(sql`SELECT set_config('app.current_tenant', ${options.tenantId}, true)`);
			await tx.execute(sql`SELECT set_config('app.superuser_bypass', 'off', true)`);
			await tx.execute(sql`SET LOCAL ROLE ${roleIdent}`);
			const value = await fn(tx);
			throw new RollbackSentinel(value);
		});
		throw new Error("withTxLocalRlsTesterRole: unreachable post-rollback path");
	} catch (err) {
		if (err instanceof RollbackSentinel) {
			return err.value;
		}
		throw err;
	}
}
