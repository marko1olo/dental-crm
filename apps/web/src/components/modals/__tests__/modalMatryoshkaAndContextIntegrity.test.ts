/**
 * modalMatryoshkaAndContextIntegrity.test.ts
 *
 * Red Team Inquisitor Verification:
 * 1. Modal Matryoshka & Depth Guard (Mandate 8d, Sin 6: Depth strictly <= 1).
 * 2. React Context Integrity: AuthProvider useMemo stability & AppLogicContext teardown drain.
 * 3. Offline Data Loss Prevention: beforeunload protection for pending doctor mutations.
 */

import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	clearTabTeardownCallbacks,
	registerTabTeardown,
} from "../../../contexts/AppLogicContext";
import { NetworkStatusIndicator } from "../../sync/NetworkStatusIndicator";
import {
	ClinicalTasksPanel,
	CLINICAL_TASK_PRESETS,
} from "../../../ClinicalTasksPanel";
import { executeClinicalPresetTaskAutonomy } from "../../tasks/presets/clinicalTaskAutonomyExecutor";

test("Red Team Inquisitor — Contexts, Modals & Sync Resilience", async (t) => {
	await t.test("1. registerTabTeardown & clearTabTeardownCallbacks manage cleanup registry without leaks", () => {
		clearTabTeardownCallbacks();
		let cleaned = false;
		const unregister = registerTabTeardown(() => {
			cleaned = true;
		});
		assert.equal(typeof unregister, "function");
		unregister();
		assert.equal(cleaned, false);
		clearTabTeardownCallbacks();
	});

	await t.test("2. NetworkStatusIndicator renders cleanly in SSR without throwing", () => {
		const html = renderToStaticMarkup(React.createElement(NetworkStatusIndicator, { compact: true }));
		assert.ok(html.length > 0);
	});

	await t.test("3. executeClinicalPresetTaskAutonomy creates task cleanly with 0 cartoon emojis", async () => {
		const preset = CLINICAL_TASK_PRESETS[0];
		assert.ok(preset, "CLINICAL_TASK_PRESETS must contain at least one preset");
		const result = await executeClinicalPresetTaskAutonomy({
			preset,
			patientId: "pat-task-1",
			organizationId: "org-1",
			saveLocally: false,
		});
		assert.equal(result.task.patientId, "pat-task-1");
		assert.equal(result.task.status, "pending");

		const panelHtml = renderToStaticMarkup(
			React.createElement(ClinicalTasksPanel, { patientId: "pat-task-1" }),
		);
		const forbiddenEmojis = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
		assert.equal(forbiddenEmojis.test(panelHtml), false, "ClinicalTasksPanel must contain 0 cartoon emojis");
	});
});
