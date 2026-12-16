#!/usr/bin/env node
/**
 * @file guarded-test.mjs
 * @description Защищённый запуск модульных и интеграционных тестов с выводом Failure Manifesto при ошибках.
 */

import { spawn } from "node:child_process";
import { printAdaptiveFailureDiagnosis } from "./manifests/failure-manifestos.mjs";

const STEPS = [
	{ name: "File limits guard", cmd: "node", args: ["scripts/check_file_limits.cjs"] },
	{ name: "Sandbox hunter guard", cmd: "node", args: ["scripts/sandbox_hunter.cjs"] },
	{ name: "Staged diff safety & wire gates unit tests", cmd: "node", args: ["--test", "scripts/tests/check-staged-safety.test.mjs", "scripts/tests/quality-ratchet.test.mjs", "scripts/tests/backend-rot.test.mjs", "scripts/tests/check-single-doors.test.mjs"] },
	{ name: "Monte Carlo Dice Reality Audit (Кубик Тимаэрта — Мандат 8bq)", cmd: "node", args: ["--max-old-space-size=2048", "scripts/dice-audit.mjs"] },
	{ name: "Dice audit engine unit tests", cmd: "node", args: ["--test", "scripts/tests/dice-audit.test.mjs"] },
	{ name: "@dental/shared unit tests", cmd: "npm", args: ["run", "test", "-w", "@dental/shared"] },
	{ name: "@dental/api integration tests", cmd: "npm", args: ["run", "test", "-w", "@dental/api"] },
	{ name: "@dental/web component tests", cmd: "npm", args: ["run", "test", "-w", "@dental/web"] },
	{ name: "B7 website auth tests (booking-server fail-fast/fail-closed + Android manifest)", cmd: "node", args: ["--test", "--test-timeout=30000", "deploy/services/booking-server/server.auth.test.mjs"] },
];

const MAX_CAPTURE_CHARS = 48_000;

function runStepStreaming(step) {
	return new Promise((resolve) => {
		const child = spawn(step.cmd, step.args, { shell: true, stdio: ["inherit", "pipe", "pipe"] });
		let captured = "";
		const append = (chunk, target) => {
			const text = chunk.toString("utf8");
			target.write(chunk);
			captured += text;
			if (captured.length > MAX_CAPTURE_CHARS) {
				captured = captured.slice(captured.length - MAX_CAPTURE_CHARS);
			}
		};
		child.stdout.on("data", (d) => append(d, process.stdout));
		child.stderr.on("data", (d) => append(d, process.stderr));
		child.on("close", (code) => resolve({ status: code ?? 1, captured }));
		child.on("error", (err) => resolve({ status: 1, captured: `${captured}\n${err.message}` }));
	});
}

console.log("🛡️ [GUARDED TESTS] Запуск сквозного набора тестов монорепозитория...\n");

for (const step of STEPS) {
	console.log(`⏳ Выполнение шага: ${step.name}...`);
	const result = await runStepStreaming(step);

	if (result.status !== 0) {
		console.error(`\n❌ [TESTS FAILED] Шаг '${step.name}' упал с кодом ${result.status}!`);
		printAdaptiveFailureDiagnosis(result.captured, {
			details: `Сбой тестового набора на шаге '${step.name}'. Команда: ${step.cmd} ${step.args.join(" ")}`,
		});
		process.exit(result.status || 1);
	}
}

console.log("\n✅ [GUARDED TESTS: EXIT 0] Все тесты успешно пройдены. Регрессий нет!\n");
