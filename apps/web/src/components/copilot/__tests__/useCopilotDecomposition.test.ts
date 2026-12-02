import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useCopilotStore } from "../../../store/copilotStore";
import { useCopilot } from "../useCopilot";
import {
	useCopilot as useCopilotFromModules,
	useCopilotState,
	useCopilotActions,
	useCopilotStream,
	useCopilotContextBuilder,
} from "../useCopilotModules";
import type { UseCopilotReturn } from "../useCopilotModules/types";

function captureUseCopilot(): UseCopilotReturn {
	let captured: UseCopilotReturn | null = null;
	const Harness: React.FC = () => {
		captured = useCopilot();
		return React.createElement("div", {
			"data-open": String(captured.isOpen),
			"data-tab": captured.activeTab,
		});
	};
	const html = renderToStaticMarkup(React.createElement(Harness));
	assert.equal(html.includes('data-tab="chat"'), true);
	if (!captured) {
		assert.fail("useCopilot did not return a value during render");
	}
	assert.equal((captured as UseCopilotReturn).phase, null);
	return captured;
}

describe("useCopilot Decomposed Architecture & AST Parity", () => {
	it("re-exports useCopilot identically and mutates studio store via openDrawer/closeDrawer", () => {
		assert.strictEqual(useCopilot, useCopilotFromModules);
		assert.notEqual(useCopilotState, undefined);
		assert.notEqual(useCopilotActions, undefined);
		assert.notEqual(useCopilotStream, undefined);
		assert.notEqual(useCopilotContextBuilder, undefined);

		const hookResult = captureUseCopilot();
		useCopilotStore.getState().setStudioOpen(false);
		hookResult.openDrawer();
		assert.equal(useCopilotStore.getState().isStudioOpen, true);
		hookResult.closeDrawer();
		assert.equal(useCopilotStore.getState().isStudioOpen, false);
	});

	it("returns 100% of canonical hook keys with zero regressions", () => {
		const hookResult = captureUseCopilot();
		const actualKeys = Object.keys(hookResult).sort();
		const expectedKeys = [
			"isOpen",
			"conversationId",
			"messages",
			"busy",
			"pending",
			"phase",
			"nameCache",
			"nudges",
			"proactiveAlerts",
			"whatsappHitLCards",
			"activeTab",
			"setActiveTab",
			"toggle",
			"toggleOpen",
			"setIsOpen",
			"openDrawer",
			"closeDrawer",
			"send",
			"sendMessage",
			"confirm",
			"confirmAction",
			"reset",
			"resetSession",
			"loadNudges",
			"dismissNudge",
			"applyNudgeProtocol",
			"loadProactivePending",
			"approveWhatsAppCard",
			"rejectWhatsAppCard",
			"dismissProactiveAlert",
		].sort();

		assert.deepEqual(actualKeys, expectedKeys);
		assert.equal(hookResult.messages.length, 0);
		assert.equal(hookResult.busy, false);
	});
});
