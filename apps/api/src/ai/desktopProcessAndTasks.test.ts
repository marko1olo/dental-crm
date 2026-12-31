/**
 * desktopProcessAndTasks.test.ts — Тестирование выполнения процессов, менеджера задач и планировщика:
 * 1. run_workstation_command: синхронный возврат быстрых команд, авто-переход в фон по WaitMsBeforeAsync, защита от опасных команд.
 * 2. manage_task: list, status, kill, send_input + негативные проверки отсутствующего taskId/input.
 * 3. schedule: однократный таймер, cron-расписание, раннее пробуждение по завершению задачи, взаимоисключение параметров.
 *
 * Все ответы сужаются честными runtime type-guards (0 `as any` / 0 `as unknown as`).
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test, { afterEach, beforeEach, describe } from "node:test";
import {
	handleManageTask,
	handleRunWorkstationCommand,
	handleSchedule,
	workstationSchedules,
	workstationTasks,
} from "./dentalTools/desktopSystemTools.js";
import type { DentalToolContext } from "./dentalTools/types.js";

const TEST_ORG_ID = "org-test-7777-8888-9999-000000000000";
const TEST_PATIENT_ID = "11111111-2222-3333-4444-555555555555";

const DESKTOP_CTX: DentalToolContext = {
	organizationId: TEST_ORG_ID,
	patientId: TEST_PATIENT_ID,
	runtimeMode: "desktop_native",
	allowLocalExecution: true,
};

type JsonObject = Record<string, unknown>;

function isPlainRecord(value: unknown): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function expectObject(value: unknown, context: string): JsonObject {
	if (!isPlainRecord(value)) {
		assert.fail(
			`СЛОМАНО [${context}]: ожидался объект ответа инструмента, получено ${String(value)}. Не глуши контракт через as any.`,
		);
	}
	return value;
}

function getString(obj: JsonObject, key: string, context: string): string {
	const value = obj[key];
	if (typeof value !== "string") {
		assert.fail(
			`СЛОМАНО [${context}]: поле "${key}" обязано быть строкой, получено ${typeof value}.`,
		);
	}
	return value;
}

function getNumber(obj: JsonObject, key: string, context: string): number {
	const value = obj[key];
	if (typeof value !== "number") {
		assert.fail(
			`СЛОМАНО [${context}]: поле "${key}" обязано быть числом, получено ${typeof value}.`,
		);
	}
	return value;
}

function getArray(obj: JsonObject, key: string, context: string): unknown[] {
	const value = obj[key];
	assert.ok(
		Array.isArray(value),
		`СЛОМАНО [${context}]: поле "${key}" обязано быть массивом, получено ${typeof value}.`,
	);
	return value;
}

describe("Desktop Agent Harness — Процессы и Менеджер Задач (Task Engine)", () => {
	let prevIsDesktopExe: string | undefined;

	beforeEach(() => {
		workstationTasks.clear();
		prevIsDesktopExe = process.env.IS_DESKTOP_EXE;
		process.env.IS_DESKTOP_EXE = "true";
	});

	afterEach(() => {
		for (const task of workstationTasks.list()) {
			if (task.status === "running") {
				workstationTasks.kill(task.taskId);
			}
		}
		if (prevIsDesktopExe === undefined) {
			delete process.env.IS_DESKTOP_EXE;
		} else {
			process.env.IS_DESKTOP_EXE = prevIsDesktopExe;
		}
	});

	test("run_workstation_command: синхронное выполнение разрешённой диагностической команды (shell: false)", async () => {
		const cmd = process.platform === "win32" ? "ping -n 1 127.0.0.1" : "ping -c 1 127.0.0.1";
		const res = expectObject(
			await handleRunWorkstationCommand(
				{
					commandLine: cmd,
					diagnosticTarget: "custom",
					waitMsBeforeAsync: 5000,
					isDaemon: false,
				},
				DESKTOP_CTX,
			),
			"run_workstation_command.sync",
		);

		assert.strictEqual(res.success, true, "СЛОМАНО: разрешённая диагностическая команда ping не выполнилась синхронно.");
		assert.strictEqual(res.status, "completed", `СЛОМАНО: ожидался status='completed', получено ${JSON.stringify(res.status)}.`);
		assert.strictEqual(res.exitCode, 0, `СЛОМАНО: команда завершилась с ненулевым exitCode=${String(res.exitCode)}.`);
		assert.ok(
			getString(res, "stdout", "run_workstation_command.sync").includes("127.0.0.1"),
			"СЛОМАНО: stdout не содержит адрес 127.0.0.1.",
		);
	});

	test("run_workstation_command: блокирует деструктивные команды, интерпретаторы (node -e / cmd / powershell) и пустой ввод", async () => {
		const emptyRes = expectObject(
			await handleRunWorkstationCommand(
				{ commandLine: "", diagnosticTarget: "custom", waitMsBeforeAsync: 1000, isDaemon: false },
				DESKTOP_CTX,
			),
			"run_workstation_command.empty",
		);
		assert.strictEqual(emptyRes.success, false, "СЛОМАНО: пустая команда не была отклонена.");

		for (const blocked of [
			"rm -rf /",
			"node -e \"console.log('RCE')\"",
			"cmd /c whoami",
			"powershell -Command \"Get-Date\"",
			"ping 127.0.0.1 & whoami",
			"C:\\Windows\\System32\\ping.exe 127.0.0.1",
		]) {
			const destructiveRes = expectObject(
				await handleRunWorkstationCommand(
					{ commandLine: blocked, diagnosticTarget: "custom", waitMsBeforeAsync: 1000, isDaemon: false },
					DESKTOP_CTX,
				),
				`run_workstation_command.blocked.${blocked}`,
			);
			assert.strictEqual(
				destructiveRes.success,
				false,
				`СЛОМАНО (КРИТИЧЕСКАЯ ДЫРА БЕЗОПАСНОСТИ): команда '${blocked}' прошла Red Team Guard!`,
			);
			assert.ok(
				getString(destructiveRes, "error", "run_workstation_command.blocked").includes("Отказ безопасности"),
				`СЛОМАНО: блокировка '${blocked}' вернула сообщение без метки 'Отказ безопасности'.`,
			);
		}

		const deniedFlagRes = expectObject(
			await handleRunWorkstationCommand(
				{ commandLine: "whoami", diagnosticTarget: "custom", waitMsBeforeAsync: 1000, isDaemon: false },
				{ ...DESKTOP_CTX, allowLocalExecution: false },
			),
			"run_workstation_command.allowLocalExecution_false",
		);
		assert.strictEqual(
			deniedFlagRes.success,
			false,
			"СЛОМАНО: allowLocalExecution=false не заблокировал запуск команды на рабочей станции!",
		);
	});

	test("run_workstation_command: авто-переход в фоновый режим по таймауту WaitMsBeforeAsync", async () => {
		const cmd = process.platform === "win32" ? "ping -n 4 127.0.0.1" : "ping -c 4 127.0.0.1";
		const res = expectObject(
			await handleRunWorkstationCommand(
				{
					commandLine: cmd,
					diagnosticTarget: "custom",
					waitMsBeforeAsync: 200,
					isDaemon: false,
				},
				DESKTOP_CTX,
			),
			"run_workstation_command.bg",
		);

		assert.strictEqual(res.success, true, "СЛОМАНО: долгая команда не перешла корректно в фон.");
		assert.strictEqual(res.status, "background", `СЛОМАНО: ожидался статус 'background', получено ${JSON.stringify(res.status)}.`);
		const taskId = getString(res, "taskId", "run_workstation_command.bg");
		assert.ok(getNumber(res, "pid", "run_workstation_command.bg") > 0, "СЛОМАНО: фоновая задача не получила валидный PID (> 0).");

		const tasks = workstationTasks.list();
		assert.ok(
			tasks.some((t) => t.taskId === taskId),
			`СЛОМАНО: созданная фоновая задача ${taskId} не зарегистрирована в workstationTasks.`,
		);

		workstationTasks.kill(taskId);
	});

	test("manage_task: list, status, kill, send_input и негативные проверки taskId/input", async () => {
		const missingTaskId = expectObject(
			await handleManageTask({ action: "status" }, DESKTOP_CTX),
			"manage_task.missing_id",
		);
		assert.strictEqual(missingTaskId.success, false, "СЛОМАНО: manage_task(status) без taskId не вернул ошибку.");

		const unknownTask = expectObject(
			await handleManageTask({ action: "status", taskId: "nonexistent-task-id" }, DESKTOP_CTX),
			"manage_task.unknown_id",
		);
		assert.strictEqual(unknownTask.success, false, "СЛОМАНО: запрос несуществующей задачи вернул успех.");

		const daemonChild = spawn(
			process.execPath,
			["-e", "process.stdin.on('data', d => { if (d.toString().trim() === 'exit') process.exit(0); }); setInterval(() => {}, 1000);"],
			{ shell: false, windowsHide: true },
		);
		const registered = workstationTasks.register("test-stdin-daemon", process.cwd(), daemonChild, true);
		const taskId = registered.taskId;

		const listRes = expectObject(
			await handleManageTask({ action: "list" }, DESKTOP_CTX),
			"manage_task.list",
		);
		assert.strictEqual(listRes.success, true, "СЛОМАНО: manage_task(list) вернул отказ.");
		const listedTasks = getArray(listRes, "tasks", "manage_task.list").map((entry, idx) =>
			expectObject(entry, `manage_task.list[${idx}]`),
		);
		assert.ok(listedTasks.some((t) => t.taskId === taskId), "СЛОМАНО: запущенный демон отсутствует в списке manage_task(list).");

		const statusRes = expectObject(
			await handleManageTask({ action: "status", taskId }, DESKTOP_CTX),
			"manage_task.status",
		);
		assert.strictEqual(statusRes.success, true, "СЛОМАНО: manage_task(status) вернул отказ для живого демона.");
		const runningTask = expectObject(statusRes.task, "manage_task.status.task");
		assert.strictEqual(runningTask.taskId, taskId, "СЛОМАНО: status вернул чужой taskId.");
		assert.strictEqual(runningTask.status, "running", "СЛОМАНО: только что запущенный демон не в статусе 'running'.");

		const missingInputRes = expectObject(
			await handleManageTask({ action: "send_input", taskId }, DESKTOP_CTX),
			"manage_task.send_input_missing",
		);
		assert.strictEqual(missingInputRes.success, false, "СЛОМАНО: send_input без поля input обязан возвращать ошибку.");

		const inputRes = expectObject(
			await handleManageTask({ action: "send_input", taskId, input: "ping_stdin" }, DESKTOP_CTX),
			"manage_task.send_input",
		);
		assert.strictEqual(inputRes.success, true, "СЛОМАНО: send_input не смог передать данные в stdin живого процесса.");

		const killRes = expectObject(
			await handleManageTask({ action: "kill", taskId }, DESKTOP_CTX),
			"manage_task.kill",
		);
		assert.strictEqual(killRes.success, true, "СЛОМАНО: manage_task(kill) не смог завершить тестовый процесс.");

		const finalStatus = expectObject(
			await handleManageTask({ action: "status", taskId }, DESKTOP_CTX),
			"manage_task.final_status",
		);
		const killedTask = expectObject(finalStatus.task, "manage_task.final_status.task");
		assert.strictEqual(killedTask.status, "killed", "СЛОМАНО: после kill статус задачи не перешёл в 'killed'.");
	});
});

describe("Desktop Agent Harness — Планировщик Таймеров (Schedule Engine)", () => {
	let prevIsDesktopExe: string | undefined;

	beforeEach(() => {
		workstationSchedules.clear();
		prevIsDesktopExe = process.env.IS_DESKTOP_EXE;
		process.env.IS_DESKTOP_EXE = "true";
	});

	afterEach(() => {
		workstationSchedules.clear();
		if (prevIsDesktopExe === undefined) {
			delete process.env.IS_DESKTOP_EXE;
		} else {
			process.env.IS_DESKTOP_EXE = prevIsDesktopExe;
		}
	});

	test("schedule: установка однократного таймера durationSeconds", async () => {
		const res = expectObject(
			await handleSchedule(
				{
					prompt: "Напомнить врачу проверить результаты КЛКТ 3D",
					durationSeconds: 30,
					timerCondition: "never",
				},
				DESKTOP_CTX,
			),
			"schedule.one_shot",
		);

		assert.strictEqual(res.success, true, "СЛОМАНО: однократный таймер не создался.");
		assert.strictEqual(res.mode, "one_shot", "СЛОМАНО: режим таймера обязан быть 'one_shot'.");
		assert.strictEqual(res.durationSeconds, 30, "СЛОМАНО: потеряно значение durationSeconds=30.");
		const scheduleId = getString(res, "scheduleId", "schedule.one_shot");
		assert.ok(getString(res, "firesAtIso", "schedule.one_shot").includes("T"), "СЛОМАНО: firesAtIso не похож на ISO-дату.");

		const list = workstationSchedules.list();
		assert.ok(list.some((s) => s.scheduleId === scheduleId), "СЛОМАНО: созданный таймер отсутствует в workstationSchedules.list().");
	});

	test("schedule: установка периодического cron-расписания", async () => {
		const res = expectObject(
			await handleSchedule(
				{
					prompt: "Регламентная калибровка датчика визиографа",
					cronExpression: "0 9 * * *",
					maxIterations: 5,
				},
				DESKTOP_CTX,
			),
			"schedule.cron",
		);

		assert.strictEqual(res.success, true, "СЛОМАНО: cron-расписание не создалось.");
		assert.strictEqual(res.mode, "cron", "СЛОМАНО: режим периодического таймера обязан быть 'cron'.");
		assert.strictEqual(res.cronExpression, "0 9 * * *", "СЛОМАНО: потеряно cron-выражение '0 9 * * *'.");
	});

	test("schedule: раннее пробуждение (early_cancelled) при завершении целевой задачи taskId", async () => {
		const targetTaskId = "task-dent-mock-12345";
		const sched = expectObject(
			await handleSchedule(
				{
					prompt: "Ждем завершения тяжелого импорта снимков КЛКТ",
					durationSeconds: 300,
					timerCondition: targetTaskId,
				},
				DESKTOP_CTX,
			),
			"schedule.early_cancel",
		);

		assert.strictEqual(sched.success, true, "СЛОМАНО: таймер с timerCondition не создался.");
		assert.strictEqual(sched.timerCondition, targetTaskId, "СЛОМАНО: timerCondition потерян при создании таймера.");
		const scheduleId = getString(sched, "scheduleId", "schedule.early_cancel");

		const cancelled = workstationSchedules.notifyTaskFinished(targetTaskId);
		assert.ok(
			cancelled.includes(scheduleId),
			`СЛОМАНО: notifyTaskFinished('${targetTaskId}') не разбудил/не отменил ожидающий таймер ${scheduleId}.`,
		);

		const found = workstationSchedules.list().find((s) => s.scheduleId === scheduleId);
		assert.ok(found, "СЛОМАНО: отменённый таймер пропал из реестра.");
		assert.strictEqual(found.status, "early_cancelled", "СЛОМАНО: статус таймера после завершения целевой задачи обязан быть 'early_cancelled'.");
	});

	test("schedule: валидация взаимоисключающих параметров", async () => {
		const emptyRes = expectObject(
			await handleSchedule({ prompt: "Пустой таймер" }, DESKTOP_CTX),
			"schedule.empty",
		);
		assert.strictEqual(emptyRes.success, false, "СЛОМАНО: таймер без durationSeconds и cronExpression обязан отклоняться.");

		const bothRes = expectObject(
			await handleSchedule(
				{
					prompt: "Конфликтный таймер",
					durationSeconds: 60,
					cronExpression: "*/5 * * * *",
				},
				DESKTOP_CTX,
			),
			"schedule.conflict",
		);
		assert.strictEqual(bothRes.success, false, "СЛОМАНО: одновременная передача durationSeconds и cronExpression обязана отклоняться.");
	});
});
