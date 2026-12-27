/**
 * f5ThreeEnvAndInteractionMode.test.ts — 6G Backend Tests for:
 * 1. Strict 3-environment tool isolation (web_browser, desktop_native, android_capacitor).
 * 2. Primary Agent mode (tools enabled) vs secondary Chat mode (tools omitted).
 * 3. Server runtime mode resolution (resolveRuntimeMode) for Android Capacitor vs Desktop vs Browser.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";
import { executeDentalTool, getDentalTools } from "../dentalTools.js";
import { runAgentHarness } from "../agentHarness.js";
import { ToolDispatcher } from "../harness/toolDispatcher.js";
import { resolveRuntimeMode } from "../../routes/agent/agentChatRoutes.js";
import { AgentRouterClient } from "../agentRouterClient.js";

const TEST_ORG_ID = "01945000-0000-7000-8000-000000000201";
const TEST_USER_ID = "01945000-0000-7000-8000-000000000202";

describe("F5 3-Environment Permissions & Agent/Chat Interaction Mode (6G)", () => {
	it("filters desktop workstation tools out of web_browser and android_capacitor while retaining them in desktop_native", () => {
		const desktopToolNames = new Set(getDentalTools("desktop_native").map((t) => t.function.name));
		const webToolNames = new Set(getDentalTools("web_browser").map((t) => t.function.name));
		const androidToolNames = new Set(getDentalTools("android_capacitor").map((t) => t.function.name));

		// Workstation FS/process tools strictly desktop_native only
		for (const sysTool of [
			"read_clinical_file",
			"search_workstation_files",
			"run_workstation_command",
			"launch_workstation_app",
			"capture_workstation_screen",
		]) {
			assert.strictEqual(desktopToolNames.has(sysTool), true, `Expected ${sysTool} in desktop_native`);
			assert.strictEqual(webToolNames.has(sysTool), false, `Forbidden ${sysTool} in web_browser`);
			assert.strictEqual(androidToolNames.has(sysTool), false, `Forbidden ${sysTool} in android_capacitor`);
		}

		// Core clinical & CRM tools present in all 3 environments (8y: no calculate_anesthesia or somatic screener)
		for (const crmTool of ["generate_clinical_protocol_entry", "update_tooth_status", "create_invoice_draft", "manage_task_plan"]) {
			assert.strictEqual(desktopToolNames.has(crmTool), true);
			assert.strictEqual(webToolNames.has(crmTool), true);
			assert.strictEqual(androidToolNames.has(crmTool), true);
		}
		assert.strictEqual(webToolNames.has("calculate_anesthesia"), false);
		assert.strictEqual(webToolNames.has("check_somatic_risks_and_contraindications"), false);
	});

	it("blocks desktop system calls from android_capacitor in both ToolDispatcher and executeDentalTool", async () => {
		const dispatcher = new ToolDispatcher({
			organizationId: TEST_ORG_ID,
			userId: TEST_USER_ID,
			runtimeMode: "android_capacitor",
			allowLocalExecution: false,
		});
		const dispatchRes = await dispatcher.dispatchToolCall({
			id: "call_android_denied_1",
			type: "function",
			function: { name: "search_workstation_files", arguments: '{"query":"DICOM"}' },
		});
		const resObj = dispatchRes.result as Record<string, unknown>;
		assert.strictEqual(resObj.success, false);
		assert.strictEqual(resObj.code, "DESKTOP_DENIED");
		assert.strictEqual(resObj.availableInAndroid, false);

		const directRes = (await executeDentalTool(
			"run_workstation_command",
			{ command: "dir" },
			{ organizationId: TEST_ORG_ID, userId: TEST_USER_ID, runtimeMode: "android_capacitor" },
		)) as Record<string, unknown>;
		assert.strictEqual(directRes.success, false);
		assert.strictEqual(directRes.code, "DESKTOP_DENIED");
	});

	it("omits tools in secondary 'chat' mode and forwards tools in default 'agent' mode", async () => {
		let capturedChatTools: unknown = "UNSET";
		let capturedAgentTools: unknown = "UNSET";

		const makeClient = (onTools: (tools: unknown) => void): AgentRouterClient => {
			const client = new AgentRouterClient({ apiKeys: ["test-key"] });
			client.createChatCompletion = async (req) => {
				onTools(req.tools);
				return {
					id: "resp-1",
					object: "chat.completion",
					created: Math.floor(Date.now() / 1000),
					model: "gemini-3.6-flash",
					choices: [{ index: 0, message: { role: "assistant", content: "Ответ готов." }, finish_reason: "stop" }],
				};
			};
			return client;
		};

		await runAgentHarness({
			messages: [{ role: "user", content: "Что лучше для ирригации каналов?" }],
			context: { organizationId: TEST_ORG_ID, userId: TEST_USER_ID, runtimeMode: "web_browser" },
			interactionMode: "chat",
			stream: false,
			client: makeClient((tools) => {
				capturedChatTools = tools;
			}),
		});
		assert.strictEqual(capturedChatTools, undefined, "Secondary 'chat' mode must not send tools to LLM");

		await runAgentHarness({
			messages: [{ role: "user", content: "Рассчитай анестезию для 70 кг" }],
			context: { organizationId: TEST_ORG_ID, userId: TEST_USER_ID, runtimeMode: "web_browser" },
			interactionMode: "agent",
			stream: false,
			client: makeClient((tools) => {
				capturedAgentTools = tools;
			}),
		});
		assert.ok(
			Array.isArray(capturedAgentTools) && capturedAgentTools.length > 0,
			"Primary 'agent' mode must pass filtered Dental Tool Arsenal to LLM",
		);
	});

	it("resolveRuntimeMode enforces server boundaries for android_capacitor, web_browser, and desktop_native", async () => {
		const app = Fastify();
		let resolvedResult: string | null = null;
		app.get("/probe", async (request) => {
			const qMode =
				typeof (request.query as Record<string, unknown>).mode === "string"
					? String((request.query as Record<string, unknown>).mode)
					: undefined;
			resolvedResult = resolveRuntimeMode(request, qMode);
			return { resolvedResult };
		});

		const prevDesktopExe = process.env.IS_DESKTOP_EXE;
		try {
			process.env.IS_DESKTOP_EXE = "false";
			await app.inject({ method: "GET", url: "/probe?mode=android_capacitor", remoteAddress: "127.0.0.1" });
			assert.strictEqual(resolvedResult, "android_capacitor");
			await app.inject({ method: "GET", url: "/probe?mode=desktop_native", remoteAddress: "127.0.0.1" });
			assert.strictEqual(resolvedResult, "web_browser");

			process.env.IS_DESKTOP_EXE = "true";
			await app.inject({ method: "GET", url: "/probe?mode=desktop_native", remoteAddress: "127.0.0.1" });
			assert.strictEqual(resolvedResult, "desktop_native");
			await app.inject({ method: "GET", url: "/probe?mode=desktop_native", remoteAddress: "192.168.1.50" });
			assert.strictEqual(resolvedResult, "web_browser");
			await app.inject({
				method: "GET",
				url: "/probe",
				remoteAddress: "192.168.1.50",
				headers: { "x-capacitor-platform": "android" },
			});
			assert.strictEqual(resolvedResult, "android_capacitor");
		} finally {
			if (prevDesktopExe === undefined) delete process.env.IS_DESKTOP_EXE;
			else process.env.IS_DESKTOP_EXE = prevDesktopExe;
			await app.close();
		}
	});
});
