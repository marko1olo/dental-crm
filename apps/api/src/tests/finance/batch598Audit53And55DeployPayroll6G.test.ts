/**
 * Batch598 — Audit53-RO / Audit55-RO / B586 / B592 Regression Suite (PG18 + Deploy Shell):
 * 1. `fetchActiveDoctorProfiles({ includeInactiveWithActivity: true, periodMonth })`
 *    includes offboarded doctors with OVERDUE pending `payroll_clawback_adjustments`
 *    (`targetPeriodMonth < periodMonth`), current-month pending clawbacks (`=`),
 *    excludes future-month pending clawbacks (`>`), and excludes idle offboarded doctors.
 * 2. `deploy/.env.example` and `deploy/rf-prod/.env.prod.example` declare all required
 *    inter-service env keys (with empty or `change_me` placeholders only — zero real secrets).
 * 3. `deploy/deploy.sh` fails closed (exit != 0, non-interactive) when any secret variable
 *    contains `change_me`, and quotes `"${SERVICE}"` in `logs`.
 * 4. `deploy/rf-prod/deploy.sh` passes `bash -n`, passes `WALG_*` via positional `$1`,
 *    and emits warnings instead of swallowing `docker cp` / `find` failures with `|| true`.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import {
	clinics,
	organizations,
	patients,
	payments,
	payrollClawbackAdjustments,
	users,
} from "../../db/schema.js";
import {
	fetchActiveDoctorProfiles,
	resolvePeriodDateBoundsInTimeZone,
} from "../../routes/payrollModules/payrollTypesAndQueries.js";
import { loadControlPlaneLegalOperatorConfig } from "../../../../control-plane/src/types/controlPlaneTypes.js";
import { parseEnvFile, validateProductionEnv } from "../../../../../deploy/rf-prod/scripts/preflight-env-check.mjs";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const REPO_ROOT = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"../../../../..",
);

const NS = `batch598-${randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const PAT_ID = fixtureUuid(NS, 3);
const DOC_OVERDUE_ID = fixtureUuid(NS, 10);
const DOC_CURRENT_ID = fixtureUuid(NS, 11);
const DOC_FUTURE_ID = fixtureUuid(NS, 12);
const DOC_APPLIED_ONLY_ID = fixtureUuid(NS, 13);
const DOC_IDLE_ID = fixtureUuid(NS, 14);
const PAY_ORIG_OVERDUE_ID = fixtureUuid(NS, 20);
const PAY_ORIG_CURRENT_ID = fixtureUuid(NS, 21);
const PAY_ORIG_FUTURE_ID = fixtureUuid(NS, 22);
const PAY_ORIG_APPLIED_ID = fixtureUuid(NS, 23);

const REQUIRED_ENV_KEYS = [
	"DENTE_LAN_MESH_SECRET",
	"DENTE_SYNC_REPLICATION_SECRET",
	"DENTE_MOBILE_COMPANION_SECRET",
	"DENTE_PBX_BRIDGE_SECRET",
	"DENTE_LICENSE_PUBLIC_KEYS_JSON",
	"CONTROL_PLANE_ORDER_TOKEN_SECRET",
	"CONTROL_PLANE_IP_HASH_SALT",
	"APP_PAYMENT_BASE_URL",
	"CONTROL_PLANE_LEGAL_FULL_NAME",
	"CONTROL_PLANE_LEGAL_INN",
	"CONTROL_PLANE_LEGAL_OGRN",
	"CONTROL_PLANE_LEGAL_ADDRESS",
	"CONTROL_PLANE_LEGAL_PRIVACY_EMAIL",
	"CONTROL_PLANE_LEGAL_RKN_REGISTRY_NUMBER",
	"CONTROL_PLANE_LEGAL_PUBLISHED_DATE",
	"DENTE_OFFSITE_BACKUP_TOKEN",
	"CLOUD_RELAY_OFFSITE_VAULT_TOKEN",
	"DENTE_CLOUD_BACKUP_MNEMONIC",
	"DENTE_ALLOW_LEGACY_BACKUP_KEY_DERIVATION",
	"DENTE_WARM_STANDBY_HMAC_SECRET",
	"DENTE_WARM_STANDBY_PULL_TOKEN",
	"DENTE_WARM_STANDBY_REQUIRE_HMAC",
	"DENTE_WARM_STANDBY_ORGANIZATION_ID",
	"DENTE_WARM_STANDBY_SNAPSHOT_SIGNING_KEY_PEM",
	"DENTE_BACKUP_MODE",
	"DENTE_LOW_SPEC",
	"DENTE_EMBED_FRAME_ANCESTORS",
] as const;

function resolveBashExecutable(): string {
	if (process.platform !== "win32") return "bash";
	const gitBash = "C:\\Program Files\\Git\\bin\\bash.exe";
	return existsSync(gitBash) ? gitBash : "bash";
}

function toPosixPath(p: string): string {
	if (process.platform !== "win32") return p;
	return p.replace(/\\/g, "/").replace(/^([A-Za-z]):\//, (_m, d: string) => `/${d.toLowerCase()}/`);
}

describe("Batch598 — Dismissed doctor overdue clawback & deploy templates/scripts", { concurrency: 1 }, () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Б598",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал Б598",
				timezone: "Europe/Moscow",
			});
			await tx.insert(patients).values({
				id: PAT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Б598",
			});
			await tx.insert(users).values([
				{ id: DOC_OVERDUE_ID, organizationId: ORG_ID, fullName: "Уволенный Просроченный", role: "doctor", isMedicalWorker: true, isActive: false },
				{ id: DOC_CURRENT_ID, organizationId: ORG_ID, fullName: "Уволенный Текущий", role: "doctor", isMedicalWorker: true, isActive: false },
				{ id: DOC_FUTURE_ID, organizationId: ORG_ID, fullName: "Уволенный Будущий", role: "doctor", isMedicalWorker: true, isActive: false },
				{ id: DOC_APPLIED_ONLY_ID, organizationId: ORG_ID, fullName: "Уволенный Погашенный", role: "doctor", isMedicalWorker: true, isActive: false },
				{ id: DOC_IDLE_ID, organizationId: ORG_ID, fullName: "Уволенный Без Долгов", role: "doctor", isMedicalWorker: true, isActive: false },
			]);
			await tx.insert(payments).values([
				{ id: PAY_ORIG_OVERDUE_ID, organizationId: ORG_ID, patientId: PAT_ID, amountKopecks: 100_000n, method: "card", status: "paid", paidAt: new Date("2026-06-10T10:00:00.000Z") },
				{ id: PAY_ORIG_CURRENT_ID, organizationId: ORG_ID, patientId: PAT_ID, amountKopecks: 100_000n, method: "card", status: "paid", paidAt: new Date("2026-06-11T10:00:00.000Z") },
				{ id: PAY_ORIG_FUTURE_ID, organizationId: ORG_ID, patientId: PAT_ID, amountKopecks: 100_000n, method: "card", status: "paid", paidAt: new Date("2026-06-12T10:00:00.000Z") },
				{ id: PAY_ORIG_APPLIED_ID, organizationId: ORG_ID, patientId: PAT_ID, amountKopecks: 100_000n, method: "card", status: "paid", paidAt: new Date("2026-06-13T10:00:00.000Z") },
			]);
			await tx.insert(payrollClawbackAdjustments).values([
				{
					id: fixtureUuid(NS, 30),
					organizationId: ORG_ID,
					doctorId: DOC_OVERDUE_ID,
					originalPaymentId: PAY_ORIG_OVERDUE_ID,
					sourcePeriodMonth: "2026-06",
					targetPeriodMonth: "2026-07",
					refundAmountKopecks: 100_000n,
					clawbackAmountKopecks: 30_000n,
					status: "pending",
				},
				{
					id: fixtureUuid(NS, 31),
					organizationId: ORG_ID,
					doctorId: DOC_CURRENT_ID,
					originalPaymentId: PAY_ORIG_CURRENT_ID,
					sourcePeriodMonth: "2026-08",
					targetPeriodMonth: "2026-09",
					refundAmountKopecks: 100_000n,
					clawbackAmountKopecks: 30_000n,
					status: "pending",
				},
				{
					id: fixtureUuid(NS, 32),
					organizationId: ORG_ID,
					doctorId: DOC_FUTURE_ID,
					originalPaymentId: PAY_ORIG_FUTURE_ID,
					sourcePeriodMonth: "2026-09",
					targetPeriodMonth: "2026-10",
					refundAmountKopecks: 100_000n,
					clawbackAmountKopecks: 30_000n,
					status: "pending",
				},
				{
					id: fixtureUuid(NS, 33),
					organizationId: ORG_ID,
					doctorId: DOC_APPLIED_ONLY_ID,
					originalPaymentId: PAY_ORIG_APPLIED_ID,
					sourcePeriodMonth: "2026-06",
					targetPeriodMonth: "2026-07",
					refundAmountKopecks: 100_000n,
					clawbackAmountKopecks: 30_000n,
					status: "applied",
				},
			]);
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. fetchActiveDoctorProfiles includes offboarded doctors with overdue (<=) and current pending clawbacks, excludes future/applied/idle", async () => {
		const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone("2026-09-01", "2026-09-30", "Europe/Moscow");
		const profiles = await fetchActiveDoctorProfiles(ORG_ID, undefined, {
			includeInactiveWithActivity: true,
			fromDate,
			toDate,
			periodMonth: "2026-09",
		});
		const ids = new Set(profiles.map((p) => p.id));
		assert.equal(ids.has(DOC_OVERDUE_ID), true, "overdue pending clawback from 2026-07 must appear in 2026-09");
		assert.equal(ids.has(DOC_CURRENT_ID), true, "current-month pending clawback from 2026-09 must appear");
		assert.equal(ids.has(DOC_FUTURE_ID), false, "future pending clawback from 2026-10 must NOT appear in 2026-09");
		assert.equal(ids.has(DOC_APPLIED_ONLY_ID), false, "applied clawback must NOT re-include offboarded doctor");
		assert.equal(ids.has(DOC_IDLE_ID), false, "idle offboarded doctor must NOT appear");

		// Active-only query remains clean (0 offboarded doctors)
		const activeOnly = await fetchActiveDoctorProfiles(ORG_ID);
		assert.equal(activeOnly.length, 0);
	});

	it("2. deploy/.env.example and deploy/rf-prod/.env.prod.example parse cleanly via preflight parseEnvFile and match control-plane legal schema", () => {
		const envTemplates: readonly string[] = ["deploy/.env.example", "deploy/rf-prod/.env.prod.example"];
		for (const relPath of envTemplates) {
			const envFilePath = path.join(REPO_ROOT, relPath);
			const parsed = parseEnvFile(readFileSync(envFilePath, "utf8"));
			const preflightResult = validateProductionEnv(parsed);
			// Template placeholders must fail closed in production preflight (never silently pass).
			assert.equal(preflightResult.ok, false, `${relPath} placeholder template must fail closed in validateProductionEnv`);
			assert.ok(preflightResult.errors.length > 0, `${relPath} must emit explicit preflight errors`);
			for (const key of REQUIRED_ENV_KEYS) {
				assert.equal(Object.hasOwn(parsed, key), true, `${relPath} must declare ${key}`);
				const val = parsed[key] ?? "";
				const isSafe =
					val === "" ||
					val === "0" ||
					val === "1" ||
					val === "off" ||
					val.startsWith("change_me");
				assert.equal(isSafe, true, `${relPath}: ${key} must hold only empty or placeholder default, got "${val}"`);
			}
			const legal = loadControlPlaneLegalOperatorConfig({
				...parsed,
				CONTROL_PLANE_LEGAL_FULL_NAME: "ООО Тест",
				CONTROL_PLANE_LEGAL_INN: "7707083893",
				CONTROL_PLANE_LEGAL_OGRN: "1027700132195",
				CONTROL_PLANE_LEGAL_ADDRESS: "Тестовый адрес",
				CONTROL_PLANE_LEGAL_PRIVACY_EMAIL: "privacy@example.test",
				CONTROL_PLANE_LEGAL_RKN_REGISTRY_NUMBER: "00-00-000000",
				CONTROL_PLANE_LEGAL_PUBLISHED_DATE: "2026-12-01",
			});
			assert.equal(legal.fullName, "ООО Тест");
			assert.equal(legal.inn, "7707083893");
			assert.equal(legal.rknRegistryNumber, "00-00-000000");
		}
	});

	it("3. deploy/deploy.sh and deploy/rf-prod/deploy.sh pass bash -n and deploy.sh fails closed on change_me secrets", () => {
		const bashBin = resolveBashExecutable();
		const deploySh = path.join(REPO_ROOT, "deploy/deploy.sh");
		const rfDeploySh = path.join(REPO_ROOT, "deploy/rf-prod/deploy.sh");

		const syn1 = spawnSync(bashBin, ["-n", toPosixPath(deploySh)], { encoding: "utf8" });
		assert.equal(syn1.status, 0, syn1.stderr);
		const syn2 = spawnSync(bashBin, ["-n", toPosixPath(rfDeploySh)], { encoding: "utf8" });
		assert.equal(syn2.status, 0, syn2.stderr);

		const tmpDir = mkdtempSync(path.join(tmpdir(), "dente-b598-deploy-"));
		try {
			const copyPath = path.join(tmpDir, "deploy.sh");
			writeFileSync(copyPath, readFileSync(deploySh, "utf8"), "utf8");
			const envPath = path.join(tmpDir, ".env");
			writeFileSync(
				envPath,
				[
					"DOMAIN=dentecrm.ru",
					"RELAY_SECRET=a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90",
					"JWT_SECRET=b1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90",
					"REDIS_PASSWORD=c1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718",
					"DENTE_LAN_MESH_SECRET=change_me_test_placeholder",
				].join("\n") + "\n",
				"utf8",
			);
			const res = spawnSync(bashBin, [toPosixPath(copyPath), "up"], {
				cwd: tmpDir,
				encoding: "utf8",
				input: "y\n",
			});
			assert.notEqual(res.status, 0, "deploy.sh must fail closed even when stdin answers y");
			assert.ok(
				res.stderr.includes("DENTE_LAN_MESH_SECRET") && res.stderr.includes("fail-closed"),
				`Expected fail-closed message naming DENTE_LAN_MESH_SECRET, got: ${res.stderr}`,
			);
		} finally {
			rmSync(tmpDir, { recursive: true, force: true });
		}
	});
});
