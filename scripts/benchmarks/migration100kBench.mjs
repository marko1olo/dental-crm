/**
 * CLI-обёртка бенчмарка волны M6 (F-12 `scale_100k_lowspec_bench`):
 * 100 000 строк (20K пациентов + 40K визитов + 40K платежей) на реальном PG18
 * под `node --max-old-space-size=1536` без overhead транспилятора `tsx`.
 *
 * Предварительная сборка: `npm run build -w @dental/api`
 * Запуск:
 *   node --max-old-space-size=1536 scripts/benchmarks/migration100kBench.mjs
 */

import { pool } from "../../apps/api/dist/db/client.js";
import {
	cleanBenchmarkOrgFast,
	runMigration100kBenchmark,
	SCALE_100K_BENCH_ORG_ID,
} from "../../apps/api/dist/migration/scaleBenchmarkRunner.js";

if (process.argv.includes("--clean-only")) {
	cleanBenchmarkOrgFast(SCALE_100K_BENCH_ORG_ID)
		.then(async () => {
			console.log("BENCH_ORG_CLEANED");
			await pool.end();
		})
		.catch(async (err) => {
			console.error("BENCH_CLEAN_FAILED:", err);
			await pool.end();
			process.exitCode = 1;
		});
} else {
	runMigration100kBenchmark()
		.then(async (metrics) => {
			console.log("MIGRATION_100K_BENCH_RESULT=" + JSON.stringify(metrics));
			if (metrics.elapsedSeconds >= 60) {
				throw new Error(`100K benchmark exceeded 60s gate: ${metrics.elapsedSeconds}s`);
			}
			if (metrics.peakRssMb >= 450) {
				throw new Error(`100K benchmark exceeded 450 MB RSS gate: ${metrics.peakRssMb} MB`);
			}
			await pool.end();
		})
		.catch(async (err) => {
			console.error("MIGRATION_100K_BENCH_FAILED:", err);
			await pool.end();
			process.exitCode = 1;
		});
}
