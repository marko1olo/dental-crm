/**
 * @file processExecutionHelper.ts
 * @description Вспомогательные функции резолвинга диагностических команд и spawn с таймаутом.
 */

import { type ChildProcess, spawn } from "node:child_process";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { aiLogger } from "../../aiLogger.js";
import type { RunWorkstationCommandInput } from "./processExecutionTools.js";
import { ALLOWED_CUSTOM_DIAGNOSTIC_BINARIES } from "./securityConstants.js";
import { workstationTasks } from "./taskManager.js";

const UTF8_PS_PREFIX = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ";

export interface ResolvedDiagnosticCommandSpec {
	readonly file: string;
	readonly args: readonly string[];
	readonly displayCommand: string;
}

function tokenizeCommandLine(raw: string): string[] | null {
	if (!raw || raw.includes("\0") || /[\r\n]/.test(raw)) return null;
	const tokens: string[] = [];
	let current = "";
	let quote: "'" | '"' | null = null;
	let hasToken = false;

	for (let i = 0; i < raw.length; i += 1) {
		const ch = raw[i];
		if (ch === undefined) break;
		if (quote) {
			if (ch === quote) {
				quote = null;
			} else {
				current += ch;
			}
			continue;
		}
		if (ch === '"' || ch === "'") {
			quote = ch;
			hasToken = true;
			continue;
		}
		if (ch === ";" || ch === "|" || ch === "&" || ch === "<" || ch === ">" || ch === "`" || ch === "$") {
			return null;
		}
		if (ch === " " || ch === "\t") {
			if (hasToken) {
				tokens.push(current);
				current = "";
				hasToken = false;
			}
			continue;
		}
		current += ch;
		hasToken = true;
	}
	if (quote !== null) return null;
	if (hasToken) tokens.push(current);
	return tokens.length > 0 ? tokens : null;
}

export function resolveDiagnosticCommandSpec(
	args: RunWorkstationCommandInput,
	platform: NodeJS.Platform = process.platform,
): { readonly ok: true; readonly spec: ResolvedDiagnosticCommandSpec } | { readonly ok: false; readonly error: string } {
	const isWin = platform === "win32";
	const isMac = platform === "darwin";

	if (args.diagnosticTarget === "com_ports") {
		if (isWin) {
			const psCmd = `${UTF8_PS_PREFIX}Get-CimInstance Win32_SerialPort | Select-Object DeviceID, Name, Description`;
			return {
				ok: true,
				spec: {
					file: "powershell.exe",
					args: ["-NoProfile", "-NonInteractive", "-Command", psCmd],
					displayCommand: `powershell.exe -NoProfile -NonInteractive -Command "${psCmd}"`,
				},
			};
		}
		const findArgs = isMac
			? ["/dev", "-maxdepth", "1", "(", "-name", "cu.*", "-o", "-name", "tty.*", ")"]
			: ["/dev", "-maxdepth", "1", "(", "-name", "ttyUSB*", "-o", "-name", "ttyACM*", ")"];
		return {
			ok: true,
			spec: { file: "find", args: findArgs, displayCommand: `find ${findArgs.join(" ")}` },
		};
	}

	if (args.diagnosticTarget === "kkt_service_status") {
		if (isWin) {
			const psCmd = `${UTF8_PS_PREFIX}Get-Service -Name *atol*, *kkt*, *shtrih* -ErrorAction SilentlyContinue | Select-Object Name, Status, StartType`;
			return {
				ok: true,
				spec: {
					file: "powershell.exe",
					args: ["-NoProfile", "-NonInteractive", "-Command", psCmd],
					displayCommand: `powershell.exe -NoProfile -NonInteractive -Command "${psCmd}"`,
				},
			};
		}
		return isMac
			? { ok: true, spec: { file: "launchctl", args: ["list"], displayCommand: "launchctl list" } }
			: {
					ok: true,
					spec: {
						file: "systemctl",
						args: ["list-units", "--type=service", "--all"],
						displayCommand: "systemctl list-units --type=service --all",
					},
			  };
	}

	if (args.diagnosticTarget === "xray_device_status") {
		if (isWin) {
			const psCmd = `${UTF8_PS_PREFIX}Get-PnpDevice -Class USB, Camera -Status OK -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -match 'vatech|sensor|dental|camera' } | Select-Object FriendlyName, Status, InstanceId`;
			return {
				ok: true,
				spec: {
					file: "powershell.exe",
					args: ["-NoProfile", "-NonInteractive", "-Command", psCmd],
					displayCommand: `powershell.exe -NoProfile -NonInteractive -Command "${psCmd}"`,
				},
			};
		}
		return isMac
			? {
					ok: true,
					spec: { file: "system_profiler", args: ["SPUSBDataType"], displayCommand: "system_profiler SPUSBDataType" },
			  }
			: { ok: true, spec: { file: "lsusb", args: [], displayCommand: "lsusb" } };
	}

	if (args.diagnosticTarget === "twain_devices") {
		if (isWin) {
			const psCmd = `${UTF8_PS_PREFIX}Get-PnpDevice -Class Image -Status OK -ErrorAction SilentlyContinue | Select-Object FriendlyName, Status, InstanceId`;
			return {
				ok: true,
				spec: {
					file: "powershell.exe",
					args: ["-NoProfile", "-NonInteractive", "-Command", psCmd],
					displayCommand: `powershell.exe -NoProfile -NonInteractive -Command "${psCmd}"`,
				},
			};
		}
		return isMac
			? {
					ok: true,
					spec: {
						file: "system_profiler",
						args: ["SPImageCaptureDataType", "SPUSBDataType"],
						displayCommand: "system_profiler SPImageCaptureDataType SPUSBDataType",
					},
			  }
			: { ok: true, spec: { file: "scanimage", args: ["-L"], displayCommand: "scanimage -L" } };
	}

	if (args.diagnosticTarget === "ping_printer") {
		const host = (args.targetHostOrPort || "127.0.0.1").trim();
		if (!/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(host)) {
			return { ok: false, error: "Команда не указана или неверный хост." };
		}
		const pingArgs = isWin ? ["-n", "2", host] : ["-c", "2", host];
		const pingBin = isWin ? "ping.exe" : "ping";
		return {
			ok: true,
			spec: { file: pingBin, args: pingArgs, displayCommand: `${pingBin} ${pingArgs.join(" ")}` },
		};
	}

	const rawCustom = (args.commandLine || "").trim();
	if (!rawCustom) {
		return { ok: false, error: "Команда не указана или неверный хост." };
	}
	const tokens = tokenizeCommandLine(rawCustom);
	if (!tokens || !tokens[0]) {
		return {
			ok: false,
			error: "Отказ безопасности: команда содержит запрещённые символы оболочки или незакрытые кавычки.",
		};
	}
	const fileToken = tokens[0];
	const baseName = path.basename(fileToken).toLowerCase();
	if (fileToken !== baseName || !ALLOWED_CUSTOM_DIAGNOSTIC_BINARIES.has(baseName)) {
		return {
			ok: false,
			error: `Отказ безопасности: утилита "${baseName}" не входит в разрешённый список диагностики.`,
		};
	}
	return {
		ok: true,
		spec: {
			file: baseName,
			args: tokens.slice(1),
			displayCommand: tokens.join(" "),
		},
	};
}

export function ensureWin32Utf8Command(
	command: string,
	platform: NodeJS.Platform = process.platform,
): string {
	const trimmed = command.trim();
	if (!trimmed || platform !== "win32") {
		return command;
	}
	if (/chcp\s+65001/i.test(trimmed) || /OutputEncoding/i.test(trimmed)) {
		return command;
	}
	return `chcp 65001 >nul & ${command}`;
}

export function killProcessTree(
	child: ChildProcess,
	platform: NodeJS.Platform = process.platform,
): void {
	const pid = child.pid;
	if (platform === "win32" && typeof pid === "number" && Number.isInteger(pid) && pid > 0) {
		try {
			const killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
				windowsHide: true,
				stdio: "ignore",
			});
			killer.on("error", () => {
				try {
					child.kill();
				} catch (fallbackErr: unknown) {
					aiLogger.warn("ProcessExecutionHelper", "Fallback child.kill() failed after taskkill error", fallbackErr, { pid });
				}
			});
			killer.unref?.();
			return;
		} catch (err: unknown) {
			aiLogger.warn("ProcessExecutionHelper", "taskkill spawn failed, falling back to child.kill()", err, { pid });
		}
	}
	try {
		child.kill();
	} catch (err: unknown) {
		aiLogger.warn("ProcessExecutionHelper", "Failed to kill workstation child process", err, { pid });
	}
}

export function resolveDiagnosticCommand(
	args: RunWorkstationCommandInput,
	platform: NodeJS.Platform = process.platform,
): string {
	const isWin = platform === "win32";
	const isMac = platform === "darwin";
	if (args.diagnosticTarget === "com_ports") {
		if (isWin) {
			return `powershell -NoProfile -NonInteractive -Command "${UTF8_PS_PREFIX}Get-CimInstance Win32_SerialPort | Select-Object DeviceID, Name, Description"`;
		}
		return isMac
			? "ls -1 /dev/cu.* /dev/tty.* 2>/dev/null || true"
			: "ls -1 /dev/ttyUSB* /dev/ttyACM* /dev/serial/by-id/* 2>/dev/null || true";
	}
	if (args.diagnosticTarget === "kkt_service_status") {
		if (isWin) {
			return `powershell -NoProfile -NonInteractive -Command "${UTF8_PS_PREFIX}Get-Service -Name *atol*, *kkt*, *shtrih* -ErrorAction SilentlyContinue | Select-Object Name, Status, StartType"`;
		}
		return isMac
			? "launchctl list 2>/dev/null | grep -iE 'atol|kkt|shtrih|fptr|kkm' || true"
			: "systemctl list-units --type=service --all 2>/dev/null | grep -iE 'atol|kkt|shtrih|fptr|kkm' || true";
	}
	if (args.diagnosticTarget === "xray_device_status") {
		if (isWin) {
			return `powershell -NoProfile -NonInteractive -Command "${UTF8_PS_PREFIX}Get-PnpDevice -Class USB, Camera -Status OK -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -match 'vatech|sensor|dental|camera' } | Select-Object FriendlyName, Status, InstanceId"`;
		}
		return isMac
			? "system_profiler SPUSBDataType 2>/dev/null | grep -iE -B2 -A4 'vatech|sensor|dental|camera|sirona|planmeca' || true"
			: "lsusb 2>/dev/null | grep -iE 'vatech|sensor|dental|camera|sirona|planmeca' || lsusb 2>/dev/null || true";
	}
	if (args.diagnosticTarget === "twain_devices") {
		if (isWin) {
			return `powershell -NoProfile -NonInteractive -Command "${UTF8_PS_PREFIX}Get-PnpDevice -Class Image -Status OK -ErrorAction SilentlyContinue | Select-Object FriendlyName, Status, InstanceId"`;
		}
		return isMac
			? "system_profiler SPImageCaptureDataType SPUSBDataType 2>/dev/null | grep -iE 'scanner|twain|camera|ica' || true"
			: "command -v scanimage >/dev/null 2>&1 && scanimage -L || echo 'scanimage (SANE) не установлен'";
	}
	if (args.diagnosticTarget === "ping_printer") {
		const host = args.targetHostOrPort || "127.0.0.1";
		if (!/^[a-zA-Z0-9.-]+$/.test(host)) return "";
		return isWin
			? ensureWin32Utf8Command(`ping -n 2 ${host}`, platform)
			: `ping -c 2 ${host}`;
	}
	return ensureWin32Utf8Command(args.commandLine || "", platform);
}

export type CommandExecutionResult =
	| {
			success: false;
			status?: "failed" | undefined;
			error: string;
	  }
	| {
			success: true;
			status: "background";
			taskId: string;
			pid?: number | undefined;
			waitMsElapsed: number;
			message: string;
	  }
	| {
			success: boolean;
			status: "completed";
			exitCode: number | null;
			durationMs: number;
			stdout: string;
			stderr: string;
			rawOutput: string;
	  };

export function executeCommandArgvWithTimeout(
	spec: ResolvedDiagnosticCommandSpec,
	workingDir: string,
	waitMs: number,
	options?: {
		signal?: AbortSignal | undefined;
		hardTimeoutMs?: number | undefined;
	},
): Promise<CommandExecutionResult> {
	return runSpawnedProcessWithTimeout(
		() => spawn(spec.file, [...spec.args], { shell: false, cwd: workingDir, windowsHide: true }),
		spec.displayCommand,
		workingDir,
		waitMs,
		options,
	);
}

export function executeCommandWithTimeout(
	command: string,
	workingDir: string,
	waitMs: number,
	options?: {
		signal?: AbortSignal | undefined;
		hardTimeoutMs?: number | undefined;
	},
): Promise<CommandExecutionResult> {
	const effectiveCommand = ensureWin32Utf8Command(command);
	return runSpawnedProcessWithTimeout(
		() => spawn(effectiveCommand, { shell: true, cwd: workingDir, windowsHide: true }),
		effectiveCommand,
		workingDir,
		waitMs,
		options,
	);
}

function runSpawnedProcessWithTimeout(
	spawnProcess: () => ChildProcess,
	effectiveCommand: string,
	workingDir: string,
	waitMs: number,
	options?: {
		signal?: AbortSignal | undefined;
		hardTimeoutMs?: number | undefined;
	},
): Promise<CommandExecutionResult> {
	const startTime = Date.now();
	return new Promise((resolve) => {
		let child: ChildProcess;
		try {
			child = spawnProcess();
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			aiLogger.warn("ProcessExecutionHelper", "Failed to spawn workstation command", err, { workingDir });
			return resolve({ success: false, error: `Сбой spawn: ${message}` });
		}
		const MAX_OUTPUT_BYTES = 512 * 1024;
		const stdoutDecoder = new StringDecoder("utf8");
		const stderrDecoder = new StringDecoder("utf8");
		let stdoutBuf = "";
		let stderrBuf = "";
		let isCompleted = false;
		let isSettled = false;

		const appendChunk = (current: string, text: string): string =>
			current.length < MAX_OUTPUT_BYTES
				? current + text.slice(0, MAX_OUTPUT_BYTES - current.length)
				: current;

		child.stdout?.on("data", (d: Buffer) => {
			stdoutBuf = appendChunk(stdoutBuf, stdoutDecoder.write(d));
		});
		child.stderr?.on("data", (d: Buffer) => {
			stderrBuf = appendChunk(stderrBuf, stderrDecoder.write(d));
		});

		let hardTimer: ReturnType<typeof setTimeout> | undefined;
		const cleanupListeners = () => {
			clearTimeout(timer);
			if (hardTimer) clearTimeout(hardTimer);
			if (options?.signal) {
				options.signal.removeEventListener("abort", onAbort);
			}
		};

		const onAbort = () => {
			if (isCompleted) return;
			isCompleted = true;
			cleanupListeners();
			killProcessTree(child);
			if (!isSettled) {
				isSettled = true;
				resolve({
					success: false,
					status: "failed",
					error: "Команда остановлена по отмене запроса (дерево процессов завершено).",
				});
			}
		};

		if (options?.signal) {
			if (options.signal.aborted) {
				onAbort();
				return;
			}
			options.signal.addEventListener("abort", onAbort, { once: true });
		}

		if (typeof options?.hardTimeoutMs === "number" && options.hardTimeoutMs > 0) {
			hardTimer = setTimeout(() => {
				if (isCompleted) return;
				isCompleted = true;
				cleanupListeners();
				killProcessTree(child);
				if (!isSettled) {
					isSettled = true;
					resolve({
						success: false,
						status: "failed",
						error: `Команда превысила лимит ${options.hardTimeoutMs} мс — мы остановили её вместе с дочерними процессами.`,
					});
				}
			}, options.hardTimeoutMs);
			hardTimer.unref?.();
		}

		const timer = setTimeout(() => {
			if (!isCompleted && !isSettled) {
				isSettled = true;
				const task = workstationTasks.register(effectiveCommand, workingDir, child, false);
				if (stdoutBuf) task.stdout.push(...stdoutBuf.split(/\r?\n/).filter(Boolean));
				if (stderrBuf) task.stderr.push(...stderrBuf.split(/\r?\n/).filter(Boolean));
				resolve({
					success: true,
					status: "background",
					taskId: task.taskId,
					pid: task.pid,
					waitMsElapsed: waitMs,
					message: `Команда выполняется дольше ${waitMs} мс и отправлена в фоновый режим. taskId: '${task.taskId}'.`,
				});
			}
		}, waitMs);
		timer.unref?.();

		child.on("close", (exitCode) => {
			if (isCompleted) return;
			isCompleted = true;
			stdoutBuf = appendChunk(stdoutBuf, stdoutDecoder.end());
			stderrBuf = appendChunk(stderrBuf, stderrDecoder.end());
			cleanupListeners();
			if (!isSettled) {
				isSettled = true;
				resolve({
					success: exitCode === 0,
					status: "completed",
					exitCode,
					durationMs: Date.now() - startTime,
					stdout: stdoutBuf.trim(),
					stderr: stderrBuf.trim(),
					rawOutput: stdoutBuf.trim() || stderrBuf.trim() || "Команда завершилась без вывода.",
				});
			}
		});

		child.on("error", (err) => {
			if (isCompleted) return;
			isCompleted = true;
			cleanupListeners();
			if (!isSettled) {
				isSettled = true;
				resolve({ success: false, status: "failed", error: `Ошибка процесса: ${err.message}` });
			}
		});
	});
}
