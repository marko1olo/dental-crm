#!/usr/bin/env node
/**
 * scripts/check-date-sentinels.mjs
 *
 * S57/M5 — верификационный отчёт по сентинелам даты после миграции
 * 0342_normalize_text_dates_and_tz.sql.
 *
 * 0342 переводила 30 TEXT-колонок в DATE через pg_temp.safe_parse_date_or_null:
 * неразбираемый текст в NOT NULL колонке превращался в сентинел
 * '1970-01-01'/'1900-01-01' (fallback_ymd), а в nullable — в NULL БЕЗ СЛЕДА
 * (patients.birth_date). Карантинной колонки с исходным текстом 0342 не
 * создавала — историческую миграцию править запрещено, поэтому этот скрипт
 * делает ОТЧЁТ по живой базе: где стоят сентинелы и сколько карт потеряли
 * birth_date.
 *
 * Скрипт ТОЛЬКО читает (SELECT count), ничего не пишет. EXIT=0 — база чиста
 * или сентинелов нет; найденные сентинелы печатаются в отчёт построчно.
 * Регламент обработки — drizzle/README.md, раздел про 0342.
 *
 * Запуск: npm run db:check-date-sentinels
 */

import pg from "pg";
import { resolveDatabaseUrl, normalizeDatabaseUrl } from "./dente-cli.mjs";

// Точные пары (таблица, колонка, сентинел) из fallback_ymd-таблицы 0342
// (apps/api/drizzle/0342_normalize_text_dates_and_tz.sql, VALUES-список Phase 1).
// NOT NULL колонки с COALESCE на created_at могли уйти в created_at-дату —
// сентинел 1970/1900 означает неразбираемый исходный текст.
const SENTINEL_COLUMNS = [
	["agent_scheduled_tasks", "spent_today_date", "1970-01-01"],
	["bank_statement_transactions", "document_date", "1970-01-01"],
	["bank_statements", "period_start", "1970-01-01"],
	["bank_statements", "period_end", "1970-01-01"],
	["dms_billing_registries", "period_start", "1970-01-01"],
	["dms_billing_registries", "period_end", "1970-01-01"],
	["dms_billing_registries", "reconciliation_act_date", "1970-01-01"],
	["dms_guarantee_letters", "issue_date", "1970-01-01"],
	["dms_guarantee_letters", "patient_birth_date", "1900-01-01"],
	["dms_guarantee_letters", "valid_from", "1970-01-01"],
	["dms_guarantee_letters", "valid_until", "1970-01-01"],
	["dms_registry_items", "service_date", "1970-01-01"],
	["doctor_shift_rosters", "date_iso", "1970-01-01"],
	["electronic_prescriptions", "patient_birth_date", "1900-01-01"],
	["imaging_studies", "dicom_birth_date", "1900-01-01"],
	["imaging_studies", "study_date", "1970-01-01"],
	["implant_osseointegration_checkpoints", "due_date", "1970-01-01"],
	["inventory_supplier_invoice_items", "expiration_date", "1970-01-01"],
	["inventory_supplier_invoices", "invoice_date", "1970-01-01"],
	["mdlp_items", "expiration_date", "1970-01-01"],
	["organizations", "medical_license_issued_at", "1970-01-01"],
	["ortho_course_milestones", "due_date", "1970-01-01"],
	["patient_implant_installations", "expiration_date", "1970-01-01"],
	["patient_implant_passports", "expected_loading_date", "1970-01-01"],
	["patient_implant_passports", "expiry_date", "1970-01-01"],
	["patients", "birth_date", "1900-01-01"],
	["payments", "payer_birth_date", "1900-01-01"],
	["portal_budget_tokens", "patient_birth_date", "1900-01-01"],
	["rebooking_conversion_rules", "appointment_date", "1970-01-01"],
	["treatment_plans", "curator_next_contact_date", "1970-01-01"],
];

export async function collectSentinelReport(client) {
	const findings = [];
	for (const [table, column, sentinel] of SENTINEL_COLUMNS) {
		const exists = await client.query(
			`SELECT 1 FROM information_schema.columns
			 WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2
			   AND data_type = 'date'`,
			[table, column],
		);
		if (exists.rowCount === 0) continue; // колонка уже удалена или не DATE — не наш случай
		const res = await client.query(
			`SELECT count(*)::int AS n FROM public."${table}" WHERE "${column}" = DATE $1`,
			[sentinel],
		);
		const count = res.rows[0].n;
		if (count > 0) findings.push({ table, column, sentinel, count });
	}
	// Отдельно: patients.birth_date nullable — молчаливые NULL после 0342.
	const nullBirth = await client.query(
		`SELECT count(*)::int AS n
		 FROM public.patients
		 WHERE birth_date IS NULL AND created_at >= DATE '2026-12-01'`,
	);
	const lostBirthDates = await client.query(
		`SELECT count(*)::int AS n FROM public.patients WHERE birth_date IS NULL`,
	);
	return { findings, recentNullBirthDates: nullBirth.rows[0].n, totalNullBirthDates: lostBirthDates.rows[0].n };
}

async function main() {
	const connectionString = normalizeDatabaseUrl(resolveDatabaseUrl(process.env, process.cwd()));
	const pool = new pg.Pool({ connectionString });
	try {
		const { findings, recentNullBirthDates, totalNullBirthDates } = await collectSentinelReport(await pool.connect());
		if (findings.length === 0 && totalNullBirthDates === 0) {
			process.stdout.write("[date-sentinels] ЧИСТО: сентинелов 1970/1900 нет, NULL birth_date у пациентов нет.\n");
			process.exitCode = 0;
			return;
		}
		process.stdout.write("[date-sentinels] ОТЧЁТ: обнаружены сентинелы/NULL после нормализации 0342:\n");
		for (const f of findings) {
			process.stdout.write(
				`[date-sentinels]   ${f.table}.${f.column} = ${f.sentinel}: ${f.count} строк(а) — исходный текст был неразбираем, значение заменено молча.\n`,
			);
		}
		process.stdout.write(
			`[date-sentinels]   patients.birth_date IS NULL: всего ${totalNullBirthDates}` +
			(recentNullBirthDates > 0 ? `, из них ${recentNullBirthDates} создано после 2026-12-01 (вероятная потеря от 0342 или нового ввода)` : "") +
			"\n",
		);
		process.stdout.write(
			"[date-sentinels] Регламент: восстановите исходные значения из backup-дампа (WAL-G) до 0342; " +
			"для нового ввода — карантин исходного текста на приёме (валидация формы), миграции без карантина больше не принимать.\n",
		);
		process.exitCode = 0; // отчёт, а не блокер: решение по данным — за человеком
	} finally {
		await pool.end();
	}
}

// Запуск напрямую: node scripts/check-date-sentinels.mjs
if (process.argv[1] && process.argv[1].endsWith("check-date-sentinels.mjs")) {
	main().catch((err) => {
		process.stderr.write(`[date-sentinels] ОШИБКА подключения/запроса: ${err.message}\n`);
		process.exitCode = 1;
	});
}
