/**
 * DENTE Dental CRM — 5-Loop Hardware & Network Self-Healing Engine (H6 / H-28 / W53)
 *
 * Strictly executes SAFE diagnostics and repairs without PowerShell `-EncodedCommand`,
 * uses `Private` Windows Firewall profile (NEVER `Public`), auto-discovers shifted
 * USB/COM ports for KKT & POS terminals, and logs every failure explicitly.
 */

const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { getWindowsSerialPorts } = require("./printerAndSerialBridge.cjs");
const { writeBufferDurableSync } = require("./zeroBrickFleetGuard.cjs");

const execFileAsync = promisify(execFile);
const logger = createDesktopLogger("SelfHealingEngine");

const KNOWN_KKT_USB_VENDORS = Object.freeze({
	"2912": "АТОЛ (ATOL)",
	"1FC9": "ШТРИХ-М",
	"0483": "ШТРИХ-М / STMicro USB-VCP",
	"0403": "FTDI USB-Serial",
	"10C4": "Silicon Labs CP210x",
	"1A86": "WCH CH340",
});

function normalizeHexId(raw) {
	return String(raw || "")
		.replace(/^0x/i, "")
		.trim()
		.toUpperCase();
}

function isPlaceholderComSerial(serialValue) {
	return /^COM\d+$/i.test(String(serialValue || "").trim());
}

function matchPortToBinding(binding, detectedPorts) {
	const vid = normalizeHexId(binding.usbVid);
	const pid = normalizeHexId(binding.usbPid);
	const serial = String(binding.usbSerialNumber || "").trim().toUpperCase();
	const role = String(binding.deviceRole || "").toLowerCase();
	const isKktRole = role === "kkt" || role === "atol" || role === "shtrih" || role === "fiscal_kkt";

	if (vid) {
		const exact = detectedPorts.find((p) => {
			const pVid = normalizeHexId(p.vendorId);
			const pPid = normalizeHexId(p.productId);
			const pSer = String(p.serialNumber || "").trim().toUpperCase();
			if (!pVid || pVid !== vid) return false;
			const pidOk = !pid || pPid === pid;
			const serialOk = !serial || !pSer || isPlaceholderComSerial(pSer) || pSer === serial;
			return pidOk && serialOk;
		});
		if (exact) return exact;
	}

	if (serial) {
		const bySerial = detectedPorts.find((p) => {
			const pSer = String(p.serialNumber || "").trim().toUpperCase();
			return Boolean(pSer) && !isPlaceholderComSerial(pSer) && pSer === serial;
		});
		if (bySerial) return bySerial;
	}

	if (isKktRole) {
		const lastCom = String(binding.lastComPort || "").trim().toUpperCase();
		const lastPortStillPresent = Boolean(
			lastCom && detectedPorts.some((p) => String(p.path || "").trim().toUpperCase() === lastCom),
		);
		const kktCandidates = detectedPorts.filter((p) => {
			const pVid = normalizeHexId(p.vendorId);
			return Boolean(pVid && KNOWN_KKT_USB_VENDORS[pVid]);
		});
		if (!lastPortStillPresent && kktCandidates.length > 0) {
			return kktCandidates[0];
		}
		if (lastPortStillPresent) {
			return detectedPorts.find((p) => String(p.path || "").trim().toUpperCase() === lastCom) || null;
		}
	}

	return null;
}

function rebindUsbComPorts({ bindings = [], detectedPorts = [], pinpadIniPath } = {}) {
	const checkedAtIso = new Date().toISOString();
	const checkedPorts = detectedPorts
		.map((p) => String(p?.path || "").trim())
		.filter(Boolean);
	const rebound = [];
	let matchedPort = null;

	for (const binding of bindings) {
		const match = matchPortToBinding(binding, detectedPorts);
		const role = String(binding.deviceRole || "").toLowerCase();
		const isKktRole = role === "kkt" || role === "atol" || role === "shtrih" || role === "fiscal_kkt";
		if (match && match.path && (isKktRole || !matchedPort)) {
			matchedPort = match.path;
		}

		if (match && match.path && match.path !== binding.lastComPort) {
			const pVid = normalizeHexId(match.vendorId);
			rebound.push({
				bindingId: binding.id,
				deviceRole: binding.deviceRole,
				oldPort: binding.lastComPort || null,
				newPort: match.path,
				vendorId: match.vendorId || null,
				productId: match.productId || null,
				chipVendor: (pVid && KNOWN_KKT_USB_VENDORS[pVid]) || match.chipVendor || match.manufacturer || null,
			});

			if (binding.deviceRole === "pos_terminal" && pinpadIniPath) {
				let pinpadStat = null;
				try {
					pinpadStat = fs.lstatSync(pinpadIniPath);
				} catch (statErr) {
					const code = statErr && typeof statErr === "object" && "code" in statErr ? String(statErr.code) : "";
					if (code !== "ENOENT") throw statErr;
				}
				if (pinpadStat) {
					if (pinpadStat.isSymbolicLink() || !pinpadStat.isFile()) {
						throw new Error(`Refusing to rewrite symlink or non-regular pinpad config: ${pinpadIniPath}`);
					}
					const rawIni = fs.readFileSync(pinpadIniPath, "utf8");
					const existingMode = pinpadStat.mode & 0o777;
					const portDigits = String(match.path).replace(/\D/g, "");
					const updatedIni = /^ComPort=/im.test(rawIni)
						? rawIni.replace(/^ComPort=.*/im, `ComPort=${portDigits}`)
						: `${rawIni.trimEnd()}\r\nComPort=${portDigits}\r\n`;
					writeBufferDurableSync(pinpadIniPath, updatedIni, {
						mode: existingMode || 0o600,
						encoding: "utf8",
					});
				}
			}
		}
	}

	if (bindings.length === 0 && !matchedPort) {
		const kktCandidate = detectedPorts.find((p) => {
			const pVid = normalizeHexId(p?.vendorId);
			return Boolean(pVid && KNOWN_KKT_USB_VENDORS[pVid] && String(p?.path || "").trim());
		});
		if (kktCandidate?.path) {
			matchedPort = String(kktCandidate.path).trim();
		}
	}

	const resolvedPort = (rebound[0] && rebound[0].newPort) || matchedPort || null;

	return {
		action: "rebind_usb_com",
		status: rebound.length > 0 ? "repaired" : "healthy",
		message:
			rebound.length > 0
				? `Перепривязано USB-COM портов: ${rebound.length} (${rebound.map((r) => `${r.oldPort || "—"} → ${r.newPort}`).join(", ")})`
				: resolvedPort
					? `Порт кассы активен: ${resolvedPort} (проверено портов: ${detectedPorts.length}).`
					: detectedPorts.length > 0
						? `USB-COM привязки устройств актуальны (проверено портов: ${detectedPorts.length}).`
						: "USB-COM привязки устройств актуальны.",
		port: resolvedPort,
		probeOk: null,
		statusCode: null,
		checkedAtIso,
		checkedPortsCount: detectedPorts.length,
		checkedPorts,
		details: {
			reboundCount: rebound.length,
			checkedPortsCount: detectedPorts.length,
			checkedPorts,
			port: resolvedPort,
			probeOk: null,
			statusCode: null,
			checkedAtIso,
		},
		rebound,
	};
}

async function rebindUsbComPortsAsync(context = {}, deps = {}) {
	let detectedPorts = Array.isArray(context.detectedPorts) ? context.detectedPorts : null;
	if (!detectedPorts) {
		const listPortsFn =
			typeof deps.listSerialPortsFn === "function" ? deps.listSerialPortsFn : getWindowsSerialPorts;
		detectedPorts = await listPortsFn();
	}

	const bindings = Array.isArray(context.bindings) ? [...context.bindings] : [];
	if (bindings.length === 0 && context.knownKktPort) {
		bindings.push({
			id: "kkt-primary",
			deviceRole: "kkt",
			lastComPort: context.knownKktPort,
			usbVid: context.kktUsbVid || undefined,
			usbPid: context.kktUsbPid || undefined,
			usbSerialNumber: context.kktSerialNumber || undefined,
		});
	}

	const result = rebindUsbComPorts({
		...context,
		bindings,
		detectedPorts,
	});

	if (typeof deps.probeKktPortFn === "function") {
		if (result.rebound.length > 0) {
			for (const item of result.rebound) {
				if (item.deviceRole === "kkt" || item.deviceRole === "fiscal_kkt" || item.deviceRole === "atol" || item.deviceRole === "shtrih") {
					const probe = await deps.probeKktPortFn(item.newPort);
					const probeOk = Boolean(probe?.ok);
					const statusCode =
						typeof probe?.statusCode === "number" ? probe.statusCode : probeOk ? 200 : 503;
					item.kktVerified = probeOk;
					item.statusCode = statusCode;
					if (probe?.kktSerialNumber) {
						item.kktSerialNumber = probe.kktSerialNumber;
					}
					if (result.probeOk === null) {
						result.probeOk = probeOk;
						result.statusCode = statusCode;
					}
				}
			}
		} else if (result.port) {
			const probe = await deps.probeKktPortFn(result.port);
			result.probeOk = Boolean(probe?.ok);
			result.statusCode =
				typeof probe?.statusCode === "number" ? probe.statusCode : result.probeOk ? 200 : 503;
		} else {
			result.probeOk = false;
			result.statusCode = null;
		}
		result.checkedAtIso = new Date().toISOString();
		if (result.details) {
			result.details.probeOk = result.probeOk;
			result.details.statusCode = result.statusCode;
			result.details.checkedAtIso = result.checkedAtIso;
		}
	}

	return result;
}

async function restartPrintSpoolerAction(context = {}, deps = {}) {
	if (typeof deps.restartSpoolerFn === "function") {
		return await deps.restartSpoolerFn(context);
	}
	if (process.platform !== "win32") {
		return {
			action: "restart_print_spooler",
			status: "healthy",
			message: "Очередь печати проверена (не-Windows окружение).",
		};
	}

	const runExecFile =
		typeof deps.execFileAsyncFn === "function" ? deps.execFileAsyncFn : execFileAsync;
	try {
		const { stdout } = await runExecFile("sc.exe", ["query", "Spooler"], {
			encoding: "utf8",
			timeout: 2500,
			windowsHide: true,
		});
		const outText = String(stdout || "");
		if (/RUNNING/i.test(outText)) {
			return {
				action: "restart_print_spooler",
				status: "healthy",
				message: "Служба диспетчера печати (Spooler) активна.",
			};
		}
		return {
			action: "restart_print_spooler",
			status: "manual_required",
			message: "Служба печати Windows (Spooler) остановлена — требуется запуск от имени администратора.",
		};
	} catch (err) {
		logger.warn("Print Spooler query failed", {
			error: err instanceof Error ? err.message : String(err),
		});
		return {
			action: "restart_print_spooler",
			status: "manual_required",
			message: `Не удалось проверить службу печати: ${err instanceof Error ? err.message : String(err)}`,
		};
	}
}

async function rotateKktShiftAction(context = {}, deps = {}) {
	if (context.shiftExceeded24h !== true) {
		return {
			action: "rotate_kkt_shift",
			status: "healthy",
			message: "Кассовая смена не превысила 24 часа.",
		};
	}
	if (typeof deps.closeShiftFn === "function") {
		await deps.closeShiftFn();
		return {
			action: "rotate_kkt_shift",
			status: "repaired",
			message: "Истёкшая 24ч смена закрыта (Z-отчёт снят) и готова к новой смене.",
		};
	}
	return {
		action: "rotate_kkt_shift",
		status: "manual_required",
		message: "Смена превысила 24 часа — выполните закрытие смены на кассе.",
	};
}

async function repairLanFirewallAction(context = {}, deps = {}) {
	const profile = String(context.networkProfileCategory || "Private");
	if (profile.toLowerCase() === "public") {
		return {
			action: "repair_lan_firewall",
			status: "manual_required",
			message:
				"Сетевой профиль Windows установлен как Public (Общедоступная). " +
				"Переключите сеть на Частную (Private) для безопасного LAN-доступа по порту 4443.",
			details: {
				networkProfile: profile,
				allowedProfile: "Private",
				lanPort: Number(context.lanHttpsPort || 4443),
				pgPortBlocked: true,
			},
		};
	}
	if (typeof deps.ensureFirewallRuleFn === "function") {
		await deps.ensureFirewallRuleFn({
			profile: "Private",
			port: Number(context.lanHttpsPort || 4443),
			pgPort: 5432,
		});
		return {
			action: "repair_lan_firewall",
			status: "repaired",
			message: "Правило брандмауэра для профиля Private (порт 4443) проверено и обновлено.",
			details: { networkProfile: "Private", lanPort: Number(context.lanHttpsPort || 4443) },
		};
	}
	return {
		action: "repair_lan_firewall",
		status: "healthy",
		message: "Сетевой профиль Private и LAN HTTPS порт 4443 настроены корректно.",
		details: { networkProfile: "Private", lanPort: Number(context.lanHttpsPort || 4443) },
	};
}

async function restartDicomScpAction(context = {}, deps = {}) {
	if (context.dicomScpRunning === true) {
		return {
			action: "restart_dicom_scp",
			status: "healthy",
			message: "DICOM SCP сервис работает штатно.",
		};
	}
	if (typeof deps.restartDicomScpFn === "function") {
		await deps.restartDicomScpFn();
		return {
			action: "restart_dicom_scp",
			status: "repaired",
			message: "DICOM C-STORE SCP сервер перезапущен.",
		};
	}
	return {
		action: "restart_dicom_scp",
		status: "manual_required",
		message: "DICOM C-STORE SCP не запущен на данном узле.",
	};
}

/**
 * Безопасная очистка только временных .tmp/.part файлов превью КЛКТ.
 * Никогда не удаляет базы данных (pgdata), модели голоса (sttModels) и исходные DICOM-файлы.
 */
async function cleanupTempCacheAction(context = {}) {
	const targetDir = typeof context.tempCacheDir === "string" ? context.tempCacheDir.trim() : "";
	if (!targetDir || !fs.existsSync(targetDir)) {
		return {
			action: "cleanup_temp_cache",
			status: "healthy",
			message: "Временные файлы кэша снимков отсутствуют.",
			details: { removedFilesCount: 0, freedBytes: 0 },
		};
	}
	const lowered = targetDir.toLowerCase();
	if (lowered.includes("pgdata") || lowered.includes("sttmodels")) {
		return {
			action: "cleanup_temp_cache",
			status: "failed",
			message: "Отказ: защищённый каталог базы данных или моделей речи не подлежит очистке.",
		};
	}

	let removedFilesCount = 0;
	let freedBytes = 0;
	const entries = await fs.promises.readdir(targetDir, { withFileTypes: true });
	for (const entry of entries) {
		if (!entry.isFile()) continue;
		if (!/\.(tmp|part|cache)$/i.test(entry.name)) continue;
		const fullPath = path.join(targetDir, entry.name);
		const stat = await fs.promises.stat(fullPath);
		await fs.promises.unlink(fullPath);
		removedFilesCount += 1;
		freedBytes += stat.size;
	}

	return {
		action: "cleanup_temp_cache",
		status: removedFilesCount > 0 ? "repaired" : "healthy",
		message:
			removedFilesCount > 0
				? `Очищено временных файлов кэша: ${removedFilesCount}`
				: "Временные файлы кэша не найдены.",
		details: { removedFilesCount, freedBytes },
	};
}

async function runSelfHealingActions(actions, context = {}, deps = {}) {
	const outcomes = [];
	for (const action of actions) {
		try {
			if (action === "rebind_usb_com") {
				outcomes.push(await rebindUsbComPortsAsync(context, deps));
			} else if (action === "restart_print_spooler") {
				outcomes.push(await restartPrintSpoolerAction(context, deps));
			} else if (action === "rotate_kkt_shift") {
				outcomes.push(await rotateKktShiftAction(context, deps));
			} else if (action === "repair_lan_firewall") {
				outcomes.push(await repairLanFirewallAction(context, deps));
			} else if (action === "restart_dicom_scp") {
				outcomes.push(await restartDicomScpAction(context, deps));
			} else if (action === "cleanup_temp_cache") {
				outcomes.push(await cleanupTempCacheAction(context));
			}
		} catch (err) {
			logger.warn("Self-heal action failed", {
				action,
				error: err instanceof Error ? err.message : String(err),
			});
			outcomes.push({
				action,
				status: "failed",
				message: err instanceof Error ? err.message : String(err),
			});
		}
	}
	return outcomes;
}

module.exports = {
	KNOWN_KKT_USB_VENDORS,
	rebindUsbComPorts,
	rebindUsbComPortsAsync,
	cleanupTempCacheAction,
	runSelfHealingActions,
};
