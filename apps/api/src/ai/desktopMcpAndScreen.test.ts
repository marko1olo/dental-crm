/**
 * desktopMcpAndScreen.test.ts — Тестирование аппаратного MCP-моста, захвата экрана и Web Guard:
 * 1. Локальный MCP-мост: кассы Атол (статус, открытие смены, печать чека, Z-отчет).
 * 2. 2D DataMatrix сканеры Честный Знак и TWAIN радиовизиографические сенсоры.
 * 3. capture_workstation_screen: оптический захват экрана визиографа/томографа в desktop_native.
 * 4. Web Browser Security Guard: отказ выполнения десктопных инструментов в web_browser.
 *
 * Все ответы сужаются честными runtime type-guards (0 `as any` / 0 `as unknown as`).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import test, { afterEach, beforeEach, describe } from "node:test";
import {
	handleCallLocalMcpTool,
	handleCaptureWorkstationScreen,
	handleLaunchWorkstationApp,
	handleListLocalMcpTools,
	handleListPatientStudyDirectory,
	handleManageTask,
	handleOpenPatientDropzoneFolder,
	handleReadClinicalFile,
	handleReadLocalMcpResource,
	handleRunWorkstationCommand,
	handleSchedule,
	handleWriteClinicalFile,
} from "./dentalTools/desktopSystemTools.js";
import type { DentalToolContext } from "./dentalTools/types.js";

process.env.KKT_MODEL = "emulator";

const TEST_ORG_ID = "org-test-7777-8888-9999-000000000000";
const TEST_PATIENT_ID = "11111111-2222-3333-4444-555555555555";

const DESKTOP_CTX: DentalToolContext = {
	organizationId: TEST_ORG_ID,
	patientId: TEST_PATIENT_ID,
	runtimeMode: "desktop_native",
	allowLocalExecution: true,
};

const WEB_CTX: DentalToolContext = {
	organizationId: TEST_ORG_ID,
	patientId: TEST_PATIENT_ID,
	runtimeMode: "web_browser",
};

type JsonObject = Record<string, unknown>;

function isPlainRecord(value: unknown): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function expectObject(value: unknown, context: string): JsonObject {
	if (!isPlainRecord(value)) {
		assert.fail(
			`СЛОМАНО [${context}]: ожидался объект ответа инструмента, получено ${String(value)}. Проверь контракт обработчика в desktopModules/*.ts — нельзя подменять тип через as any.`,
		);
	}
	return value;
}

function getString(obj: JsonObject, key: string, context: string): string {
	const value = obj[key];
	if (typeof value !== "string") {
		assert.fail(
			`СЛОМАНО [${context}]: поле "${key}" обязано быть строкой, получено ${typeof value} (${JSON.stringify(value)}).`,
		);
	}
	return value;
}

function getNumber(obj: JsonObject, key: string, context: string): number {
	const value = obj[key];
	if (typeof value !== "number") {
		assert.fail(
			`СЛОМАНО [${context}]: поле "${key}" обязано быть числом, получено ${typeof value} (${JSON.stringify(value)}).`,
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

describe("Desktop Agent Harness — Локальный MCP-мост (Model Context Protocol)", () => {
	let prevIsDesktopExe: string | undefined;

	beforeEach(() => {
		prevIsDesktopExe = process.env.IS_DESKTOP_EXE;
		process.env.IS_DESKTOP_EXE = "true";
	});

	afterEach(() => {
		if (prevIsDesktopExe === undefined) {
			delete process.env.IS_DESKTOP_EXE;
		} else {
			process.env.IS_DESKTOP_EXE = prevIsDesktopExe;
		}
	});

	test("list_local_mcp_tools: возвращает реестр инструментов касс, сканеров и TWAIN", async () => {
		const res = expectObject(
			await handleListLocalMcpTools({}, DESKTOP_CTX),
			"list_local_mcp_tools(all)",
		);
		assert.strictEqual(
			res.success,
			true,
			"СЛОМАНО: list_local_mcp_tools вернул success !== true в режиме desktop_native. Проверь hardwareMcpBridgeTools.ts и desktopSecurity.ts.",
		);
		const totalTools = getNumber(res, "totalTools", "list_local_mcp_tools(all)");
		assert.ok(
			totalTools >= 9,
			`СЛОМАНО: в реестре MCP-оборудования найдено всего ${totalTools} инструментов (< 9). Потеряны инструменты кассы, сканера или TWAIN.`,
		);

		const atolOnly = expectObject(
			await handleListLocalMcpTools({ serverName: "kkt_atol" }, DESKTOP_CTX),
			"list_local_mcp_tools(kkt_atol)",
		);
		assert.strictEqual(
			atolOnly.success,
			true,
			"СЛОМАНО: фильтрация MCP-инструментов по серверу kkt_atol вернула отказ.",
		);
		const atolTools = getArray(atolOnly, "tools", "list_local_mcp_tools(kkt_atol)").map((entry, idx) =>
			expectObject(entry, `atolTools[${idx}]`),
		);
		assert.ok(
			atolTools.length > 0 && atolTools.every((t) => t.serverName === "kkt_atol"),
			"СЛОМАНО: фильтр serverName='kkt_atol' пропустил чужие MCP-инструменты или вернул пустой список. Проверь localMcpBridge.listTools.",
		);
		assert.ok(
			atolTools.some((t) => t.toolName === "print_receipt"),
			"СЛОМАНО: у сервера kkt_atol отсутствует обязательный инструмент print_receipt — клиника не сможет пробивать чеки.",
		);
		assert.ok(
			atolTools.some((t) => t.toolName === "get_kkt_status"),
			"СЛОМАНО: у сервера kkt_atol отсутствует инструмент get_kkt_status — невозможно проверить связь с кассой.",
		);
	});

	test("call_local_mcp_tool: касса Атол (статус, открытие смены, чек, Z-отчет)", async () => {
		const statusRes = expectObject(
			await handleCallLocalMcpTool(
				{ serverName: "kkt_atol", toolName: "get_kkt_status", arguments: {} },
				DESKTOP_CTX,
			),
			"kkt_atol.get_kkt_status",
		);
		assert.strictEqual(statusRes.success, true, "СЛОМАНО: kkt_atol.get_kkt_status не ответил успехом в режиме эмулятора.");
		const statusData = expectObject(statusRes.data, "kkt_atol.get_kkt_status.data");
		assert.strictEqual(statusData.online, true, "СЛОМАНО: эмулятор кассы вернул online !== true при включённом KKT_MODEL=emulator.");
		assert.strictEqual(statusData.fnFiscalized, true, "СЛОМАНО: эмулятор кассы сообщил fnFiscalized !== true.");

		const openRes = expectObject(
			await handleCallLocalMcpTool(
				{
					serverName: "kkt_atol",
					toolName: "open_shift",
					arguments: { cashierName: "Иванов И.И." },
				},
				DESKTOP_CTX,
			),
			"kkt_atol.open_shift",
		);
		assert.strictEqual(openRes.success, true, "СЛОМАНО: открытие кассовой смены завершилось отказом.");
		const openData = expectObject(openRes.data, "kkt_atol.open_shift.data");
		assert.strictEqual(
			openData.cashier,
			"Иванов И.И.",
			`СЛОМАНО: в открытой смене потеряно имя кассира. Ожидалось "Иванов И.И.", получено ${JSON.stringify(openData.cashier)}.`,
		);

		const printRes = expectObject(
			await handleCallLocalMcpTool(
				{
					serverName: "kkt_atol",
					toolName: "print_receipt",
					arguments: {
						totalKopecks: 450000,
						paymentType: "card",
						taxationSystem: "usn_income",
						items: [{ name: "Лечение кариеса 16", priceKopecks: 450000, quantity: 1 }],
					},
				},
				DESKTOP_CTX,
			),
			"kkt_atol.print_receipt",
		);
		assert.strictEqual(
			printRes.success,
			true,
			`СЛОМАНО: печать чека на 450000 коп. (4 500 ₽) завершилась отказом: ${JSON.stringify(printRes.error)}. Проверь mcpFiscalHandlers.ts.`,
		);
		const printData = expectObject(printRes.data, "kkt_atol.print_receipt.data");
		const fdNumberRaw = printData.fiscalDocumentNumber;
		const fdNumber = typeof fdNumberRaw === "string" ? Number(fdNumberRaw) : getNumber(printData, "fiscalDocumentNumber", "print_receipt.data");
		assert.ok(
			typeof fdNumberRaw === "string" && /^\d+$/.test(fdNumberRaw) && fdNumber > 0,
			`СЛОМАНО: фискальный документ (ФД) обязан быть непустой строкой положительных цифр (контракт FiscalReceiptFactory.ts:201), получено ${JSON.stringify(fdNumberRaw)}. В реальной клинике такой чек недействителен.`,
		);
		assert.ok(
			getString(printData, "fiscalSign", "print_receipt.data").length > 0,
			"СЛОМАНО: у пробитого чека пустой фискальный признак (ФП). Проверь FiscalReceiptFactory / LanKktDriverService.",
		);

		const zRes = expectObject(
			await handleCallLocalMcpTool(
				{ serverName: "kkt_atol", toolName: "close_z_report", arguments: {} },
				DESKTOP_CTX,
			),
			"kkt_atol.close_z_report",
		);
		assert.strictEqual(zRes.success, true, "СЛОМАНО: закрытие Z-отчёта завершилось отказом.");
		const zData = expectObject(zRes.data, "kkt_atol.close_z_report.data");
		assert.ok(Boolean(zData.zReportNumber), "СЛОМАНО: в Z-отчёте отсутствует zReportNumber — невозможно сверить смену.");
		assert.ok(Boolean(zData.shiftNumber), "СЛОМАНО: в Z-отчёте отсутствует shiftNumber — смена не связана с отчётом.");
	});

	test("call_local_mcp_tool: возвращает честный статус DEVICE_NOT_CONNECTED при отключенной ККТ", async () => {
		process.env.KKM_FORCE_OFFLINE = "1";
		try {
			const res = expectObject(
				await handleCallLocalMcpTool(
					{ serverName: "kkt_atol", toolName: "get_kkt_status", arguments: {} },
					DESKTOP_CTX,
				),
				"kkt_atol.offline",
			);
			assert.strictEqual(
				res.success,
				false,
				"СЛОМАНО (Анти-враньё I/O): при KKM_FORCE_OFFLINE=1 касса обязана вернуть success: false, а не имитировать рабочий регистратор.",
			);
			assert.strictEqual(
				res.status,
				"DEVICE_NOT_CONNECTED",
				`СЛОМАНО: при отключённой кассе ожидался статус DEVICE_NOT_CONNECTED, получено ${JSON.stringify(res.status)}.`,
			);
			assert.ok(getString(res, "error", "kkt_atol.offline").length > 0, "СЛОМАНО: отказ DEVICE_NOT_CONNECTED пришёл без понятного текста ошибки.");
		} finally {
			delete process.env.KKM_FORCE_OFFLINE;
		}
	});

	test("call_local_mcp_tool: 2D DataMatrix сканер Честный Знак и TWAIN сенсор", async () => {
		const prevHwUrl = process.env.DENTE_HW_AGENT_URL;
		const prevHwToken = process.env.DENTE_HW_AGENT_TOKEN;
		delete process.env.DENTE_HW_AGENT_URL;
		delete process.env.DENTE_HW_AGENT_TOKEN;
		try {
		const emptyBarcodeRes = expectObject(
			await handleCallLocalMcpTool(
				{ serverName: "datamatrix_scanner", toolName: "parse_chestny_znak", arguments: { rawBarcode: "   " } },
				DESKTOP_CTX,
			),
			"datamatrix_scanner.empty",
		);
		assert.strictEqual(
			emptyBarcodeRes.success,
			false,
			"СЛОМАНО: сканер принял пустой штрихкод '   ' вместо честной ошибки валидации.",
		);

		const scanRes = expectObject(
			await handleCallLocalMcpTool(
				{
					serverName: "datamatrix_scanner",
					toolName: "parse_chestny_znak",
					arguments: { rawBarcode: "010460123456789021AB1234XYZ91EE06" },
				},
				DESKTOP_CTX,
			),
			"datamatrix_scanner.parse",
		);
		assert.strictEqual(scanRes.success, true, "СЛОМАНО: валидный DataMatrix не распарсился.");
		const scanData = expectObject(scanRes.data, "datamatrix_scanner.parse.data");
		assert.strictEqual(scanData.gtin, "04601234567890", `СЛОМАНО: неверный GTIN (${String(scanData.gtin)}). Ожидалось 04601234567890.`);
		assert.strictEqual(scanData.serial, "AB1234XYZ", `СЛОМАНО: неверный серийный номер (${String(scanData.serial)}). Ожидалось AB1234XYZ.`);

		const lastBufRes = expectObject(
			await handleCallLocalMcpTool(
				{ serverName: "datamatrix_scanner", toolName: "get_last_scanned_barcode", arguments: {} },
				DESKTOP_CTX,
			),
			"datamatrix_scanner.last",
		);
		assert.strictEqual(lastBufRes.success, true, "СЛОМАНО: после успешного сканирования буфер сканера оказался пуст.");
		const lastBufData = expectObject(lastBufRes.data, "datamatrix_scanner.last.data");
		assert.strictEqual(
			lastBufData.barcode,
			"010460123456789021AB1234XYZ91EE06",
			"СЛОМАНО: буфер сканера вернул чужой или повреждённый штрихкод.",
		);

		const twainRes = expectObject(
			await handleCallLocalMcpTool(
				{ serverName: "twain_sensor", toolName: "list_devices", arguments: {} },
				DESKTOP_CTX,
			),
			"twain_sensor.list_devices",
		);
		assert.strictEqual(
			twainRes.success,
			false,
			"СЛОМАНО: при отсутствии DENTE_HW_AGENT_URL сервер обязан честно вернуть success: false, а не выдумывать подключённый визиограф.",
		);
		assert.strictEqual(twainRes.status, "DESKTOP_AGENT_UNREACHABLE", "СЛОМАНО: ожидался честный статус DESKTOP_AGENT_UNREACHABLE.");
		const twainData = expectObject(twainRes.data, "twain_sensor.list_devices.data");
		assert.deepEqual(
			getArray(twainData, "devices", "twain_sensor.list_devices.data"),
			[],
			"СЛОМАНО: список TWAIN-устройств без нативного моста обязан быть пустым [].",
		);
		} finally {
			if (prevHwUrl !== undefined) process.env.DENTE_HW_AGENT_URL = prevHwUrl;
			if (prevHwToken !== undefined) process.env.DENTE_HW_AGENT_TOKEN = prevHwToken;
		}
	});

	test("read_local_mcp_resource: чтение ресурса кассы, буфера сканера и отказ по неизвестному URI", async () => {
		const kktRes = expectObject(
			await handleReadLocalMcpResource(
				{ serverName: "kkt_atol", uri: "kkt://atol/status" },
				DESKTOP_CTX,
			),
			"read_resource.kkt",
		);
		assert.strictEqual(kktRes.success, true, "СЛОМАНО: ресурс kkt://atol/status недоступен в desktop_native.");
		assert.strictEqual(kktRes.mimeType, "application/json", "СЛОМАНО: неверный mimeType у телеметрии кассы.");
		const parsed: unknown = JSON.parse(getString(kktRes, "content", "read_resource.kkt"));
		const parsedObj = expectObject(parsed, "read_resource.kkt.json");
		assert.strictEqual(parsedObj.status, "READY", `СЛОМАНО: статус телеметрии кассы '${String(parsedObj.status)}' вместо 'READY'.`);

		const scanBufRes = expectObject(
			await handleReadLocalMcpResource(
				{ serverName: "datamatrix_scanner", uri: "scanner://datamatrix/buffer" },
				DESKTOP_CTX,
			),
			"read_resource.scanner",
		);
		assert.strictEqual(scanBufRes.success, true, "СЛОМАНО: ресурс буфера сканера вернул отказ после сканирования.");
		assert.strictEqual(scanBufRes.content, "010460123456789021AB1234XYZ91EE06", "СЛОМАНО: содержимое буфера сканера не совпало со считанным кодом.");

		const missingRes = expectObject(
			await handleReadLocalMcpResource(
				{ serverName: "kkt_atol", uri: "kkt://atol/nonexistent" },
				DESKTOP_CTX,
			),
			"read_resource.unknown",
		);
		assert.strictEqual(missingRes.success, false, "СЛОМАНО: неизвестный URI kkt://atol/nonexistent обязан возвращать success: false.");
	});

	test("call_local_mcp_tool: отказ при отрицательных/дробных/NaN копейках, невалидном способе оплаты и отсутствии пациента", async () => {
		const invalidAmounts: Array<{ label: string; value: unknown }> = [
			{ label: "отрицательные копейки (-500)", value: -500 },
			{ label: "дробные копейки (100.5)", value: 100.5 },
			{ label: "NaN", value: Number.NaN },
			{ label: "Infinity", value: Number.POSITIVE_INFINITY },
		];
		for (const caseItem of invalidAmounts) {
			const res = expectObject(
				await handleCallLocalMcpTool(
					{
						serverName: "kkt_atol",
						toolName: "print_receipt",
						arguments: { totalKopecks: caseItem.value, paymentType: "card" },
					},
					DESKTOP_CTX,
				),
				`print_receipt(${caseItem.label})`,
			);
			assert.strictEqual(
				res.success,
				false,
				`СЛОМАНО (Мандат 8bm): касса приняла некорректную сумму — ${caseItem.label}! Деньги обязаны быть целыми неотрицательными *Kopecks. Не ослабляй валидацию в mcpFiscalHandlers.ts:105.`,
			);
			assert.ok(
				getString(res, "error", `print_receipt(${caseItem.label})`).includes("totalKopecks должен быть целым неотрицательным"),
				`СЛОМАНО: текст отказа для '${caseItem.label}' не объясняет правило целых неотрицательных копеек.`,
			);
		}

		const invalidTender = expectObject(
			await handleCallLocalMcpTool(
				{
					serverName: "kkt_atol",
					toolName: "print_receipt",
					arguments: { totalKopecks: 10000, paymentType: "invalid_unsupported_tender" },
				},
				DESKTOP_CTX,
			),
			"print_receipt(invalid_tender)",
		);
		assert.strictEqual(invalidTender.success, false, "СЛОМАНО: касса приняла несуществующий способ оплаты invalid_unsupported_tender.");
		assert.ok(
			getString(invalidTender, "error", "print_receipt(invalid_tender)").includes("недопустимый способ расчета"),
			"СЛОМАНО: сообщение об отказе для невалидного способа оплаты неинформативно.",
		);

		const noPatientCtx: DentalToolContext = { ...DESKTOP_CTX, patientId: undefined };
		const noPatientRes = expectObject(
			await handleCallLocalMcpTool(
				{
					serverName: "kkt_atol",
					toolName: "print_receipt",
					arguments: { totalKopecks: 10000, paymentType: "card" },
				},
				noPatientCtx,
			),
			"print_receipt(no_patient)",
		);
		assert.strictEqual(noPatientRes.success, false, "СЛОМАНО: касса разрешила пробить чек без выбранного пациента.");
		assert.strictEqual(noPatientRes.error, "Пациент не выбран", "СЛОМАНО: ожидалась ошибка 'Пациент не выбран'.");
	});
});

describe("Desktop Agent Harness — Оптический Захват Экрана и Диагностика", () => {
	let prevIsDesktopExe: string | undefined;

	beforeEach(() => {
		prevIsDesktopExe = process.env.IS_DESKTOP_EXE;
		process.env.IS_DESKTOP_EXE = "true";
	});

	afterEach(() => {
		if (prevIsDesktopExe === undefined) {
			delete process.env.IS_DESKTOP_EXE;
		} else {
			process.env.IS_DESKTOP_EXE = prevIsDesktopExe;
		}
	});

	test("capture_workstation_screen: успешный захват экрана или ROI в desktop_native режиме", async () => {
		const res = expectObject(
			await handleCaptureWorkstationScreen(
				{
					diagnosticReason: "Red Team проверка захвата визиографа",
					targetScreenIndex: 0,
					saveToPatientDropzone: false,
				},
				DESKTOP_CTX,
			),
			"capture_workstation_screen",
		);

		assert.strictEqual(res.success, true, `СЛОМАНО: захват экрана завершился ошибкой: ${JSON.stringify(res.error)}.`);
		const savedPath = getString(res, "savedPath", "capture_workstation_screen");
		assert.ok(fs.existsSync(savedPath), `СЛОМАНО: capture_workstation_screen заявил успех, но файла "${savedPath}" нет на диске.`);
		assert.ok(getNumber(res, "fileSizeBytes", "capture_workstation_screen") > 0, "СЛОМАНО: создан пустой PNG-файл (0 байт).");
		assert.strictEqual(getString(res, "savedPath", "capture_workstation_screen"), getString(res, "filePath", "capture_workstation_screen"));
		assert.match(
			getString(res, "sha256", "capture_workstation_screen"),
			/^[0-9a-f]{64}$/,
			"СЛОМАНО: capture_workstation_screen обязан возвращать потоковый SHA-256 (RT-AG-01..13, без base64 thumbnail в контексте LLM).",
		);
		assert.strictEqual(
			res.dataUriThumbnail,
			undefined,
			"СЛОМАНО: dataUriThumbnail намеренно убран в 9aa58568e1 (экономия токенов и памяти), вместо него возвращается savedPath + sha256.",
		);

		if (fs.existsSync(savedPath)) {
			await fs.promises.unlink(savedPath);
		}
	});
});

describe("Desktop Agent Harness — Отказ выполнения в Web Browser (Security Enforcement)", () => {
	test("Все десктопные инструменты возвращают DESKTOP_DENIED_RESPONSE в режиме web_browser", async () => {
		const toolsToTest: Array<{ name: string; invoke: () => Promise<unknown> }> = [
			{ name: "read_clinical_file", invoke: () => handleReadClinicalFile({ filePath: "test.txt" }, WEB_CTX) },
			{ name: "write_clinical_file", invoke: () => handleWriteClinicalFile({ targetFile: "test.txt", content: "test" }, WEB_CTX) },
			{ name: "list_patient_study_directory", invoke: () => handleListPatientStudyDirectory({ patientId: TEST_PATIENT_ID }, WEB_CTX) },
			{ name: "open_patient_dropzone_folder", invoke: () => handleOpenPatientDropzoneFolder({ patientId: TEST_PATIENT_ID }, WEB_CTX) },
			{ name: "run_workstation_command", invoke: () => handleRunWorkstationCommand({ commandLine: "dir" }, WEB_CTX) },
			{ name: "manage_task", invoke: () => handleManageTask({ action: "list" }, WEB_CTX) },
			{ name: "schedule", invoke: () => handleSchedule({ prompt: "test", durationSeconds: 10 }, WEB_CTX) },
			{ name: "launch_workstation_app", invoke: () => handleLaunchWorkstationApp({ appType: "vatech_ezdent" }, WEB_CTX) },
			{ name: "capture_workstation_screen", invoke: () => handleCaptureWorkstationScreen({ diagnosticReason: "test" }, WEB_CTX) },
			{ name: "call_local_mcp_tool", invoke: () => handleCallLocalMcpTool({ serverName: "kkt_atol", toolName: "status", arguments: {} }, WEB_CTX) },
			{ name: "list_local_mcp_tools", invoke: () => handleListLocalMcpTools({}, WEB_CTX) },
			{ name: "read_local_mcp_resource", invoke: () => handleReadLocalMcpResource({ serverName: "kkt_atol", uri: "kkt://atol/status" }, WEB_CTX) },
		];

		for (const item of toolsToTest) {
			const res = expectObject(await item.invoke(), `web_guard:${item.name}`);
			assert.strictEqual(
				res.success,
				false,
				`СЛОМАНО (КРИТИЧЕСКАЯ ДЫРА ИЗОЛЯЦИИ СРЕД): инструмент "${item.name}" выполнился в режиме web_browser! Облачный браузер не имеет права доступа к ФС, shell и оборудованию ПК врача.`,
			);
			assert.strictEqual(
				res.availableInWeb,
				false,
				`СЛОМАНО: инструмент "${item.name}" не выставил availableInWeb: false в ответе отказа.`,
			);
			assert.ok(
				getString(res, "error", `web_guard:${item.name}`).includes("доступна только в настольном приложении DENTE Desktop (Windows / macOS / Linux)"),
				`СЛОМАНО: отказ инструмента "${item.name}" не содержит понятного объяснения ограничений веб-режима.`,
			);
		}
	});
});
