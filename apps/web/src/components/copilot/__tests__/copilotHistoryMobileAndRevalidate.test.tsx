/**
 * copilotHistoryMobileAndRevalidate.test.tsx — Regressions for:
 * - Mobile history button visible in CopilotStudioHeaderAndTabs (no max-md:hidden, >=44px hit target)
 * - CopilotHistoryDrawer getThreadDateCategory prioritizes updatedAtIso over stale createdAt
 * - copilotStore hydrateSessionsFromBackend drops server-deleted UUID threads
 * - copilotStore loadThreadMessages always revalidates from server even when cache is populated
 */

import React from "react";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToString } from "react-dom/server";
import { useCopilotStore } from "../../../store/copilotStore";
import { setRuntimeDemoMode } from "../../../lib/demoMode";
import {
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";
import { CopilotStudioHeaderAndTabs } from "../studio/CopilotStudioHeaderAndTabs";
import { getThreadDateCategory } from "../CopilotHistoryDrawer";

describe("Copilot History Mobile Visibility & Server Revalidation", () => {
	it("renders history trigger button on mobile without max-md:hidden and with 44px touch target", () => {
		const html = renderToString(
			<CopilotStudioHeaderAndTabs
				ctxSnapshot={{
					patientId: null,
					patientName: "Иванов Иван",
					activeVisitId: null,
					activeTooth: 36,
					activeDoctor: "Врач",
					activeView: "visit",
					activeViewLabel: "Приём",
					allergies: undefined,
					somaticHistory: undefined,
					clinicalContextNote: undefined,
				}}
				activeTab="dialog"
				setActiveTab={() => {}}
				onOpenHistory={() => {}}
				onOpenSettings={() => {}}
				onCollapseToHud={() => {}}
				onClose={() => {}}
			/>,
		);
		const match = /<button[^>]*data-testid="copilot-history-trigger"[^>]*>/.exec(html);
		assert.ok(match, "Expected copilot-history-trigger button in header");
		const buttonTag = match[0];
		assert.ok(!buttonTag.includes("max-md:hidden"), `History button must stay visible on mobile: ${buttonTag}`);
		assert.ok(buttonTag.includes("max-md:min-h-[44px]"), `History button must have >=44px mobile height: ${buttonTag}`);
		assert.ok(buttonTag.includes("max-md:min-w-[44px]"), `History button must have >=44px mobile width: ${buttonTag}`);
	});

	it("groups threads by updatedAtIso before stale createdAt", () => {
		const todayIso = new Date().toISOString();
		const oldIso = new Date(Date.now() - 10 * 86_400_000).toISOString();
		assert.equal(
			getThreadDateCategory({
				createdAt: oldIso,
				updatedAtIso: todayIso,
			}),
			"today",
		);
		const yesterdayIso = new Date(Date.now() - 86_400_000).toISOString();
		assert.equal(
			getThreadDateCategory({
				createdAt: oldIso,
				updatedAtIso: yesterdayIso,
			}),
			"yesterday",
		);
		assert.equal(
			getThreadDateCategory({
				createdAt: todayIso,
				updatedAtIso: oldIso,
			}),
			"earlier",
		);
	});

	it("revalidates threads (dropping deleted server UUIDs) and messages (even when cached)", async () => {
		const originalFetch = globalThis.fetch;
		const deletedUuid = "01945000-0000-7000-8000-000000000771";
		const activeUuid = "01945000-0000-7000-8000-000000000772";
		const staleCreatedAt = new Date(Date.now() - 120_000).toISOString();

		try {
			setRuntimeDemoMode(false);
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "test-jwt-revalidate");

			useCopilotStore.setState({
				threads: [
					{
						id: deletedUuid,
						title: "Удалённый диалог",
						updatedAt: "09:00",
						createdAt: staleCreatedAt,
						messageCount: 2,
					},
					{
						id: activeUuid,
						title: "Старый заголовок",
						updatedAt: "09:05",
						createdAt: staleCreatedAt,
						messageCount: 1,
					},
				],
				activeThreadId: deletedUuid,
				threadMessages: {
					[activeUuid]: [{ id: "old-1", role: "user", text: "Старое сообщение" }],
				},
			});

			globalThis.fetch = (async (input: RequestInfo | URL) => {
				const rawUrl = String(input);
				if (rawUrl.includes("/messages")) {
					return new Response(
						JSON.stringify({
							data: {
								messages: [
									{ id: "srv-1", role: "user", content: "Свежее сообщение", createdAt: new Date().toISOString() },
									{ id: "srv-2", role: "assistant", content: "Ответ сервера", createdAt: new Date().toISOString() },
								],
							},
						}),
						{ status: 200 },
					);
				}
				if (rawUrl.includes("/api/agent/sessions")) {
					return new Response(
						JSON.stringify({
							data: {
								sessions: [
									{ id: activeUuid, summary: "Обновлённый диалог", updatedAt: new Date().toISOString() },
								],
							},
						}),
						{ status: 200 },
					);
				}
				if (rawUrl.includes("/api/agent/memory")) {
					return new Response(JSON.stringify({ data: { memoryFacts: [] } }), { status: 200 });
				}
				if (rawUrl.includes("/api/agent/settings")) {
					return new Response(JSON.stringify({ data: { settings: {} } }), { status: 200 });
				}
				return new Response("{}", { status: 404 });
			}) as typeof fetch;

			await useCopilotStore.getState().hydrateSessionsFromBackend();
			const stateAfter = useCopilotStore.getState();
			assert.equal(
				stateAfter.threads.some((t) => t.id === deletedUuid),
				false,
				"Server-deleted UUID thread must be removed from local state",
			);
			assert.equal(stateAfter.activeThreadId, activeUuid);

			const refreshedMsgs = await useCopilotStore.getState().loadThreadMessages(activeUuid);
			assert.equal(refreshedMsgs.length, 2, "Cached thread messages must revalidate from server");
			assert.equal(refreshedMsgs[0]?.text, "Свежее сообщение");
		} finally {
			resetInMemoryAuthTokens();
			globalThis.fetch = originalFetch;
		}
	});
});
