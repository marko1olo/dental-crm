/**
 * S23-05 · usePatientHistory must not swallow load errors.
 *
 * Invariants (E6 error-state, pattern: ExecutiveReceivablesPanel.tsx):
 * 1. Network failure → hook exposes a recordsError, NOT a silent empty set.
 * 2. Error state is distinct from the empty state (empty only after a successful load).
 * 3. Retry (Повторить) re-issues the request and clears the error on success.
 * 4. Successful-but-empty response still yields no error (empty state preserved).
 */

import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { usePatientHistory } from "../usePatientHistory";
import { PatientHistoryTab } from "../../PatientHistoryTab";
import {
	setupMockDom,
	type MockDomNode,
} from "../../../schedule/__tests__/scheduleMockDomHarness";

type HookState = ReturnType<typeof usePatientHistory>;

const realFetch = globalThis.fetch;

function okJsonResponse(payload: unknown): Response {
	return {
		ok: true,
		status: 200,
		text: async () => JSON.stringify(payload),
	} as unknown as Response;
}

function makeVisitRow(id: string): Record<string, unknown> {
	return {
		id,
		patientId: "p-1",
		status: "completed",
		createdAt: "2026-12-01T10:00:00.000Z",
		diagnosis: "K02.1",
	};
}

interface ProbeHandle {
	root: Root;
	container: HTMLElement;
	latest: { current: HookState | null };
}

function mountHookProbe(patientId: string): ProbeHandle {
	const container = document.createElement("div");
	document.body.appendChild(container);
	const handle: ProbeHandle = {
		root: null as unknown as Root,
		container,
		latest: { current: null },
	};
	const capture = (state: HookState): void => {
		handle.latest.current = state;
	};
	const probe: React.FC = function Probe() {
		const state = usePatientHistory({ patientId });
		capture(state);
		return null;
	};
	handle.root = createRoot(container);
	act(() => {
		handle.root.render(React.createElement(probe));
	});
	return handle;
}

function findNodesWithRole(node: MockDomNode, role: string): MockDomNode[] {
	const res: MockDomNode[] = [];
	function walk(n: MockDomNode): void {
		if (n.getAttribute?.("role") === role) res.push(n);
		for (const child of n.children ?? []) walk(child);
	}
	walk(node);
	return res;
}

function findRetryButton(node: MockDomNode): MockDomNode | null {
	function walk(n: MockDomNode): MockDomNode | null {
		if (n.tagName === "BUTTON" && (n.textContent ?? "").includes("Повторить")) return n;
		for (const child of n.children ?? []) {
			const hit = walk(child);
			if (hit) return hit;
		}
		return null;
	}
	return walk(node);
}

describe("S23-05 · usePatientHistory error state", () => {
	afterEach(() => {
		globalThis.fetch = realFetch;
	});

	test("hook exposes recordsError (not a silent empty set) when records fetch fails", async () => {
		setupMockDom();
		globalThis.fetch = async (): Promise<Response> => {
			throw new TypeError("Failed to fetch");
		};
		const handle = mountHookProbe("p-1");
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
		});
		const state = handle.latest.current;
		assert.ok(state, "hook state captured");
		assert.ok(state.recordsError, "recordsError must be set on fetch failure");
		assert.match(state.recordsError, /Не удалось загрузить/i);
		assert.equal(state.isLoadingRecords, false, "loading finished");
		handle.root.unmount();
	});

	test("Повторить re-issues the request and clears the error on success", async () => {
		setupMockDom();
		let fail = true;
		globalThis.fetch = async (): Promise<Response> => {
			if (fail) throw new TypeError("Failed to fetch");
			return okJsonResponse({
				success: true,
				data: { visits: [makeVisitRow("v-1")], diaries: [] },
			});
		};
		const handle = mountHookProbe("p-1");
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
		});
		let state = handle.latest.current;
		assert.ok(state, "hook state captured");
		assert.ok(state.recordsError, "error present before retry");
		assert.equal(state.rawVisitsList.length, 0, "no visits while failed");

		fail = false;
		await act(async () => {
			state?.reloadRecords();
			await new Promise((resolve) => setTimeout(resolve, 20));
		});
		state = handle.latest.current;
		assert.ok(state, "hook state captured after retry");
		assert.equal(state.recordsError, null, "error cleared after successful retry");
		assert.equal(state.rawVisitsList.length, 1, "visits loaded after retry");
		handle.root.unmount();
	});

	test("successful empty response yields no error (empty state preserved)", async () => {
		setupMockDom();
		globalThis.fetch = async (): Promise<Response> =>
			okJsonResponse({ success: true, data: { visits: [], diaries: [] } });
		const handle = mountHookProbe("p-1");
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
		});
		const state = handle.latest.current;
		assert.ok(state, "hook state captured");
		assert.equal(state.recordsError, null, "no error on successful empty load");
		assert.equal(state.rawVisitsList.length, 0);
		handle.root.unmount();
	});

	test("PatientHistoryTab renders role=alert error banner with Повторить, not the empty state", async () => {
		setupMockDom();
		globalThis.fetch = async (): Promise<Response> => {
			throw new TypeError("Failed to fetch");
		};
		const container = document.createElement("div");
		document.body.appendChild(container);
		const root = createRoot(container);
		act(() => {
			root.render(React.createElement(PatientHistoryTab, { patientId: "p-1" }));
		});
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
		});
		const tree = (container as unknown as MockDomNode).children?.[0] as unknown as MockDomNode;
		assert.ok(tree, "tab rendered");
		const alerts = findNodesWithRole(tree, "alert");
		assert.ok(alerts.length > 0, "error banner with role=alert must be rendered");
		assert.match(
			alerts.map((a) => a.textContent ?? "").join(" "),
			/Не удалось загрузить историю/i,
		);
		assert.ok(findRetryButton(tree), "Повторить button must be rendered in the error banner");
		root.unmount();
	});
});
