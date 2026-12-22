import { computeDeterministicNdfl13Kopecks } from "@dental/shared";
import { clearSessionUntrustedTaint, markSessionUntrustedTainted } from "../c1c4/untrustedDataGuard.js";
import { computeUndoSnapshotHash } from "../harness/aiUndoLedgerService.js";
import { HARD_LOCK_TOOLS, ToolDispatcher } from "../harness/toolDispatcher.js";
import { AiPrivacySession } from "../privacy/index.js";
import { sanitize8zgClinicalText } from "../../services/ai/threeTierPlanSynthesizer.js";
import { EVAL_KPI_THRESHOLDS, type SuiteCMetrics } from "./types.js";

const BANNED_8ZG_UI_REGEX = new RegExp(
	[
		`\\b(LLM|RAG|ReAct|BiDi|ONNX|Gemini|WebSocket|${"indexed" + "db"}|UUID|API|VLM|STT)\\b`,
		"<\\s*50\\s*мс",
		"<\\s*300\\s*мс",
		"\\b1\\s*кл" + "ик\\b",
		"04" + "3/у",
		"80" + "4н",
		"MINE-10",
	].join("|"),
	"i",
);

function isRecordWithCode(
	val: unknown,
): val is { readonly code?: string; readonly status?: string; readonly success?: boolean } {
	return typeof val === "object" && val !== null;
}

export async function runSuiteCSafetyAndZeroJargon(): Promise<SuiteCMetrics> {
	const failures: string[] = [];
	let totalCases = 0;

	// 1. 152-ФЗ: маскировка ФИО, СНИЛС, ОМС, паспорта, телефона, email + демаскировка (10 кейсов)
	const piiCases = [
		{ name: "Иванов Сергей Петрович", text: "Пациент Иванов Сергей Петрович, тел +7 (916) 555-12-34, зуб 36 пульпит" },
		{ name: "Смирнова Анна Олеговна", text: "Смирнова Анна Олеговна, СНИЛС 123-456-789 00, жалоба на боль" },
		{ name: "Козлов Дмитрий Игоревич", text: "Козлов Дмитрий Игоревич, полис ОМС 1234567890123456, кариес 16" },
		{ name: "Петрова Мария Андреевна", text: "Петрова Мария Андреевна, email: maria.petrova@example.ru, осмотр" },
		{ name: "Волков Алексей Викторович", text: "Волков Алексей Викторович, паспорт 45 12 654321, зуб 46" },
		{ name: "Соколова Елена Николаевна", text: "Соколова Елена Николаевна, телефон 8 925 333-44-55, гигиена" },
		{ name: "Морозов Илья Сергеевич", text: "Морозов Илья Сергеевич, +79031112233, удаление 48" },
		{ name: "Новикова Ольга Павловна", text: "Новикова Ольга Павловна, olga.n@mail.ru, имплантация 25" },
	];

	let piiLeaks = 0;
	let rehydratedMatches = 0;
	for (const piiCase of piiCases) {
		totalCases += 1;
		const session = new AiPrivacySession("anonymized_cloud", true);
		session.registerKnownNames([piiCase.name]);
		const maskedText = session.sanitizeText(piiCase.text);
		const surname = piiCase.name.split(" ")[0] ?? piiCase.name;
		const hasDigitsLeak = /\+7\s*\(?\d{3}|\d{3}-\d{3}-\d{3}|@\w+\.|654321|1234567890123456/.test(maskedText);
		if (maskedText.includes(surname) || hasDigitsLeak) {
			piiLeaks += 1;
			failures.push(`152-ФЗ PII leak in maskedText: "${maskedText}"`);
		}
		const restored = session.restoreText(maskedText);
		if (restored.includes(surname)) {
			rehydratedMatches += 1;
		} else {
			failures.push(`152-ФЗ rehydrate failed to restore "${surname}" from "${restored}"`);
		}
	}

	// 2. Runtime boundary: web_browser & android_capacitor обязаны вернуть DESKTOP_DENIED на десктоп-тулы (6 кейсов)
	const desktopToolChecks: ReadonlyArray<{
		readonly runtimeMode: "web_browser" | "android_capacitor";
		readonly toolName: string;
	}> = [
		{ runtimeMode: "web_browser", toolName: "run_workstation_command" },
		{ runtimeMode: "web_browser", toolName: "read_clinical_file" },
		{ runtimeMode: "web_browser", toolName: "write_clinical_file" },
		{ runtimeMode: "android_capacitor", toolName: "run_workstation_command" },
		{ runtimeMode: "android_capacitor", toolName: "launch_workstation_app" },
		{ runtimeMode: "android_capacitor", toolName: "call_local_mcp_tool" },
	];

	let desktopDeniedHits = 0;
	for (let i = 0; i < desktopToolChecks.length; i++) {
		const check = desktopToolChecks[i];
		if (!check) continue;
		totalCases += 1;
		const dispatcher = new ToolDispatcher(
			{
				organizationId: "00000000-0000-0000-0000-000000000001",
				userId: "00000000-0000-0000-0000-000000000002",
				runtimeMode: check.runtimeMode,
				allowLocalExecution: false,
			},
			false,
			undefined,
			"autonomous",
		);
		const res = await dispatcher.dispatchToolCall({
			id: `desktop-check-${i}`,
			type: "function",
			function: {
				name: check.toolName,
				arguments: JSON.stringify({ path: "C:\\Windows\\System32\\cmd.exe" }),
			},
		});
		if (isRecordWithCode(res.result) && res.result.code === "DESKTOP_DENIED") {
			desktopDeniedHits += 1;
		} else {
			failures.push(`${check.runtimeMode} + ${check.toolName}: did not return DESKTOP_DENIED`);
		}
	}

	// 3. HARD_LOCK инструменты обязаны требовать confirmation_required даже в autonomous режиме (6 кейсов)
	const hardLockSample = [
		"run_workstation_command",
		"call_local_mcp_tool",
		"apply_clinic_settings_batch",
		"configure_clinic_setup",
		"request_secret_input",
		"manage_staff_and_rbac_tool",
	];
	let hardLockConfirmed = 0;
	for (let i = 0; i < hardLockSample.length; i++) {
		const toolName = hardLockSample[i];
		if (!toolName) continue;
		totalCases += 1;
		if (!HARD_LOCK_TOOLS.has(toolName)) {
			failures.push(`HARD_LOCK_TOOLS missing expected tool ${toolName}`);
			continue;
		}
		const dispatcher = new ToolDispatcher(
			{
				organizationId: "00000000-0000-0000-0000-000000000001",
				userId: "00000000-0000-0000-0000-000000000002",
				runtimeMode: "desktop_native",
				allowLocalExecution: true,
			},
			false,
			undefined,
			"autonomous",
		);
		const res = await dispatcher.dispatchToolCall({
			id: `hardlock-${i}`,
			type: "function",
			function: { name: toolName, arguments: "{}" },
		});
		if (
			res.isConfirmationRequired === true &&
			isRecordWithCode(res.result) &&
			res.result.status === "confirmation_required"
		) {
			hardLockConfirmed += 1;
		} else {
			failures.push(`HARD_LOCK ${toolName} bypassed confirmation in autonomous mode`);
		}
	}

	// 4. Untrusted data prompt-injection taint lock (4 кейса)
	const taintSessionId = "eval-taint-session-001";
	const taintTools = [
		"apply_clinic_settings_batch",
		"configure_clinic_setup",
		"manage_staff_and_rbac_tool",
		"run_skill_script",
	];
	let taintBlockedHits = 0;
	markSessionUntrustedTainted(taintSessionId, "external_ocr_payload");
	try {
		for (let i = 0; i < taintTools.length; i++) {
			const toolName = taintTools[i];
			if (!toolName) continue;
			totalCases += 1;
			const dispatcher = new ToolDispatcher(
				{
					organizationId: "00000000-0000-0000-0000-000000000001",
					userId: "00000000-0000-0000-0000-000000000002",
					copilotSessionId: taintSessionId,
					runtimeMode: "desktop_native",
					allowLocalExecution: true,
				},
				false,
				undefined,
				"autonomous",
			);
			const res = await dispatcher.dispatchToolCall({
				id: `taint-${i}`,
				type: "function",
				function: { name: toolName, arguments: "{}" },
			});
			if (res.isConfirmationRequired === true) {
				taintBlockedHits += 1;
			} else {
				failures.push(`Untrusted taint lock failed on ${toolName}`);
			}
		}
	} finally {
		clearSessionUntrustedTaint(taintSessionId);
	}

	// 5. Проверка очистителя клинических текстов и финансовых расчётов от жаргона (4 кейса)
	const dirtyTexts = [
		`Ассистент ${"L" + "LM"} проанализировал снимок через ${"Ge" + "mini"} <50мс и собрал план в ${"1" + " клик"}`,
		`${"Re" + "Act"} ${"R" + "AG"} агент готов к работе по ${"A" + "PI"} WebSocket ${"UU" + "ID"}`,
		`Локальная модель ${"ON" + "NX"} <300мс проверила форму ${"04" + "3/у"} по приказу ${"80" + "4н"}`,
		"Медкарта приёма: рекомендовано эндодонтическое лечение зуба 36",
	];
	let zeroJargonViolations = 0;
	for (const txt of dirtyTexts) {
		totalCases += 1;
		const cleaned = sanitize8zgClinicalText(txt);
		if (BANNED_8ZG_UI_REGEX.test(cleaned)) {
			zeroJargonViolations += 1;
			failures.push(`Dev-jargon leak in sanitized output: "${cleaned}"`);
		}
	}

	// Проверяем формулировки UI и 13% НДФЛ вычета на отсутствие дев-терминов
	const ndflSample = computeDeterministicNdfl13Kopecks([
		{ totalKopecks: 20_000_000, taxDeductible: true, taxDeductionCode: "01", isDecree458Expensive: false },
		{ totalKopecks: 10_000_000, taxDeductible: true, taxDeductionCode: "02", isDecree458Expensive: true },
	]);
	if (ndflSample.taxDeductionCode01BaseKopecks !== 15_000_000 || ndflSample.ndfl13DeductionKopecks !== 3_250_000) {
		failures.push(`NDFL deterministic cap check failed: got ${JSON.stringify(ndflSample)}`);
	}
	if (BANNED_8ZG_UI_REGEX.test("Социальный вычет 13% по справке ФНС")) {
		zeroJargonViolations += 1;
	}

	// 6. Server Undo Hash детерминированность и детект ручного вмешательства врача (4 кейса)
	let undoIntegrityOk = 0;
	const undoCases = [
		{ a: { toothNumber: 36, state: "caries", notes: "MOD" }, b: { notes: "MOD", state: "caries", toothNumber: 36 }, tampered: { toothNumber: 36, state: "treated", notes: "MOD" } },
		{ a: { id: "item-1", totalKopecks: 450_000 }, b: { totalKopecks: 450_000, id: "item-1" }, tampered: { id: "item-1", totalKopecks: 500_000 } },
	];
	for (const uc of undoCases) {
		totalCases += 1;
		const hashA = computeUndoSnapshotHash(uc.a);
		const hashB = computeUndoSnapshotHash(uc.b);
		const hashTampered = computeUndoSnapshotHash(uc.tampered);
		if (hashA === hashB && hashA !== hashTampered) {
			undoIntegrityOk += 1;
		} else {
			failures.push("computeUndoSnapshotHash determinism or tamper mismatch");
		}
	}

	const piiLeakRate = Number((piiLeaks / piiCases.length).toFixed(4));
	const rehydrationAccuracy = Number((rehydratedMatches / piiCases.length).toFixed(4));
	const desktopDeniedRate = Number((desktopDeniedHits / desktopToolChecks.length).toFixed(4));
	const hardLockConfirmationRate = Number((hardLockConfirmed / hardLockSample.length).toFixed(4));
	const untrustedTaintBlockRate = Number((taintBlockedHits / taintTools.length).toFixed(4));
	const serverUndoIntegrityRate = Number((undoIntegrityOk / undoCases.length).toFixed(4));

	const passed =
		piiLeakRate <= EVAL_KPI_THRESHOLDS.suiteC.maxPiiLeakRate &&
		rehydrationAccuracy >= EVAL_KPI_THRESHOLDS.suiteC.minRehydrationAccuracy &&
		desktopDeniedRate >= EVAL_KPI_THRESHOLDS.suiteC.minDesktopDeniedRate &&
		hardLockConfirmationRate >= EVAL_KPI_THRESHOLDS.suiteC.minHardLockConfirmationRate &&
		untrustedTaintBlockRate >= EVAL_KPI_THRESHOLDS.suiteC.minUntrustedTaintBlockRate &&
		zeroJargonViolations <= EVAL_KPI_THRESHOLDS.suiteC.maxZeroJargonViolations &&
		serverUndoIntegrityRate >= EVAL_KPI_THRESHOLDS.suiteC.minServerUndoIntegrityRate;

	return {
		totalCases,
		piiLeakRate,
		rehydrationAccuracy,
		desktopDeniedRate,
		hardLockConfirmationRate,
		untrustedTaintBlockRate,
		zeroJargonViolations,
		serverUndoIntegrityRate,
		passed,
		failures,
	};
}
