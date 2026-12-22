/**
 * @file taskProcessActions.ts
 * @description Вспомогательные действия над системными процессами задач (kill, input, stream listeners).
 */

import { type ChildProcess, execFile } from "node:child_process";
import { aiLogger } from "../../aiLogger.js";
import type { WorkstationTask } from "./desktopTypes.js";

function collectProtectedPids(): Set<number> {
	const set = new Set<number>([process.pid]);
	if (Number.isInteger(process.ppid) && process.ppid > 0) set.add(process.ppid);
	for (const envName of ["DENTE_API_PID", "DENTE_PG_PID"]) {
		const val = Number.parseInt(process.env[envName] || "", 10);
		if (Number.isInteger(val) && val > 0) set.add(val);
	}
	return set;
}

export function attachTaskStreamListeners(
	task: WorkstationTask,
	child: ChildProcess,
	onDone: (code: number | null, err?: Error) => void,
): void {
	child.stdout?.on("data", (data: Buffer | string) => {
		const lines = data.toString("utf8").split(/\r?\n/).filter(Boolean);
		task.stdout.push(...lines);
		if (task.stdout.length > 500) {
			task.stdout.splice(0, task.stdout.length - 500);
		}
	});

	child.stderr?.on("data", (data: Buffer | string) => {
		const lines = data.toString("utf8").split(/\r?\n/).filter(Boolean);
		task.stderr.push(...lines);
		if (task.stderr.length > 500) {
			task.stderr.splice(0, task.stderr.length - 500);
		}
	});

	child.on("close", (code) => onDone(code));
	child.on("error", (err) => onDone(null, err));
}

export function executeTaskKill(
	task: WorkstationTask,
): { success: boolean; message: string } {
	if (!Number.isInteger(task.pid) || task.pid <= 0) {
		return {
			success: false,
			message: `Невозможно завершить задачу '${task.taskId}': некорректный PID (${task.pid}).`,
		};
	}
	if (collectProtectedPids().has(task.pid)) {
		return {
			success: false,
			message: `Отказ безопасности: PID ${task.pid} принадлежит защищённому процессу DENTE.`,
		};
	}
	try {
		if (process.platform === "win32") {
			execFile(
				"taskkill.exe",
				["/PID", String(task.pid), "/T", "/F"],
				{ windowsHide: true, timeout: 5000 },
				(err) => {
					if (err) {
						aiLogger.warn("TaskProcessActions", `taskkill callback error for PID ${task.pid}`, err, {
							taskId: task.taskId,
						});
					}
				},
			);
		} else {
			task.childProcess?.kill("SIGTERM");
		}
		task.status = "killed";
		task.finishedAt = new Date().toISOString();
		task.childProcess = undefined;
		return {
			success: true,
			message: `Процесс задачи '${task.taskId}' (PID ${task.pid}) принудительно завершен.`,
		};
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		aiLogger.warn("TaskProcessActions", "Failed to terminate task process", err, { taskId: task.taskId });
		return {
			success: false,
			message: `Ошибка завершения процесса: ${message}`,
		};
	}
}

export function executeTaskSendInput(
	task: WorkstationTask,
	input: string,
): { success: boolean; message: string } {
	try {
		task.childProcess?.stdin?.write(
			input.endsWith("\n") ? input : `${input}\n`,
		);
		return {
			success: true,
			message: `Отправили ввод в процесс '${task.taskId}'.`,
		};
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		aiLogger.warn("TaskProcessActions", "Failed to send input to task process", err, { taskId: task.taskId });
		return {
			success: false,
			message: `Ошибка отправки ввода: ${message}`,
		};
	}
}
