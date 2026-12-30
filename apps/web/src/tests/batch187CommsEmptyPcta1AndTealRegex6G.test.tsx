import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CommunicationsConversationsList } from "../components/communications/communicationsViewModules/CommunicationsConversationsList.js";
import {
	DEFAULT_COMMUNICATION_CHANNEL_LABELS,
	DEFAULT_COMMUNICATION_INTENT_LABELS,
	DEFAULT_COMMUNICATION_PRIORITY_LABELS,
	DEFAULT_COMMUNICATION_STATUS_LABELS,
	DEFAULT_STAFF_ROLE_LABELS,
} from "../components/communications/communicationsViewModules/communicationsConstants.js";
import type {
	CommunicationEvent,
	CommunicationsConversationsListProps,
} from "../components/communications/communicationsViewModules/types.js";
import { summarizeJournal } from "../components/communications/journalDigest.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import { mockAppContext } from "../components/communications/__tests__/messageDeliveryTestFixtures.js";
import { buildQuickActionDefs } from "../components/schedule/appointmentQuickActions/quickActionConfig.js";
import { documentLabels } from "../workspaceUiLabels.js";
import {
	BARE_TEAL_BG_RE,
	RESTING_BARE_TEAL_BG_RE,
	findButtonTags,
	getTagClassAttr,
	isPrimaryButtonClass,
} from "./helpers/htmlButtonAssertions.js";

function makeEmptyListProps(
	overrides: Partial<CommunicationsConversationsListProps> = {},
): CommunicationsConversationsListProps {
	return {
		dashboard: undefined,
		clinicMode: "regular_clinic",
		effectiveTasks: [],
		tasksSlice: { visibleItems: [], hasMore: false, totalCount: 0 },
		onShowMoreTasks: () => {},
		journal: summarizeJournal<CommunicationEvent>([]),
		journalSlice: { visibleItems: [], hasMore: false, totalCount: 0 },
		onShowMoreJournal: () => {},
		communicationSummaryHasNumbers: false,
		communicationChannelLabels: DEFAULT_COMMUNICATION_CHANNEL_LABELS,
		communicationDocumentTaskActionLabels: {},
		communicationIntentLabels: DEFAULT_COMMUNICATION_INTENT_LABELS,
		communicationPriorityLabels: DEFAULT_COMMUNICATION_PRIORITY_LABELS,
		communicationSavingTaskId: null,
		communicationStatusLabels: DEFAULT_COMMUNICATION_STATUS_LABELS,
		completeCommunicationTask: () => {},
		documentKindsForCommunicationTask: () => [],
		documentLabels,
		formatDateTime: (val: string) => val,
		onGoToSchedule: () => {},
		openCommunicationTaskDocumentWorkflow: () => {},
		staffRoleLabels: DEFAULT_STAFF_ROLE_LABELS,
		communicationNoteDescriptionId: "comm-note-desc",
		...overrides,
	};
}

function renderList(overrides: Partial<CommunicationsConversationsListProps> = {}): string {
	return renderToStaticMarkup(
		React.createElement(
			AppLogicProvider,
			{ value: mockAppContext },
			React.createElement(CommunicationsConversationsList, makeEmptyListProps(overrides)),
		),
	);
}

describe("Batch187: Communications empty state pCTA=1, bare teal regex SSOT & quickActionConfig hygiene", () => {
	it("1. Empty state with showDeliveryTools=false renders strictly 1 Primary CTA (communications-empty-connect-btn)", () => {
		const html = renderList({ initialShowDeliveryTools: false });
		const buttons = findButtonTags(html);
		const primaryButtons = buttons.filter((tag) => isPrimaryButtonClass(getTagClassAttr(tag)));
		const connectBtn = buttons.find((tag) => tag.includes('data-testid="communications-empty-connect-btn"')) ?? "";
		const enqueueBtn = buttons.find((tag) => tag.includes('data-testid="outbox-enqueue-submit"'));

		assert.ok(html.includes('data-testid="communications-unified-empty-state"'));
		assert.ok(connectBtn.length > 0, "Connect channel button must render");
		assert.equal(enqueueBtn, undefined, "Delivery console must stay collapsed when showDeliveryTools=false");
		assert.equal(primaryButtons.length, 1, `Expected pCTA=1, got ${primaryButtons.length}: ${primaryButtons.join(" | ")}`);
		assert.ok(isPrimaryButtonClass(getTagClassAttr(connectBtn)), "connect-btn must be Primary when delivery tools are hidden");
	});

	it("2. Empty state with showDeliveryTools=true demotes connect-btn to Secondary so outbox-enqueue-submit is the sole Primary CTA (pCTA=1)", () => {
		const html = renderList({ initialShowDeliveryTools: true });
		const buttons = findButtonTags(html);
		const primaryButtons = buttons.filter((tag) => isPrimaryButtonClass(getTagClassAttr(tag)));
		const connectBtn = buttons.find((tag) => tag.includes('data-testid="communications-empty-connect-btn"')) ?? "";
		const enqueueBtn = buttons.find((tag) => tag.includes('data-testid="outbox-enqueue-submit"')) ?? "";

		assert.ok(connectBtn.length > 0, "Connect channel button must still render");
		assert.ok(enqueueBtn.length > 0, "DeliveryEnqueueForm submit button must render");
		assert.equal(primaryButtons.length, 1, `Expected pCTA=1, got ${primaryButtons.length}: ${primaryButtons.join(" | ")}`);
		assert.equal(isPrimaryButtonClass(getTagClassAttr(connectBtn)), false, "connect-btn must be demoted to Secondary when delivery tools are open");
		assert.ok(getTagClassAttr(connectBtn).includes("bg-[var(--paper)]"), "connect-btn must use Secondary surface token bg-[var(--paper)]");
		assert.ok(isPrimaryButtonClass(getTagClassAttr(enqueueBtn)), "outbox-enqueue-submit must own the sole Primary CTA");
		assert.ok(html.includes("Скрыть пульт рассылок"), "Toggle button must reflect expanded state");
	});

	it("3. Non-empty state (journal non-empty) renders MessageDeliveryConsole with strictly 1 Primary CTA (outbox-enqueue-submit)", () => {
		const sampleEvent: CommunicationEvent = {
			id: "01933e70-0000-7000-8000-000000000187",
			organizationId: "01933e70-0000-7000-8000-000000000001",
			taskId: null,
			patientId: "01933e70-0000-7000-8000-000000000002",
			actorUserId: null,
			channel: "sms",
			direction: "outbound",
			status: "sent",
			message: "Напоминание о записи",
			createdAt: "2026-12-30T10:00:00.000Z",
		};
		const html = renderList({
			journal: summarizeJournal<CommunicationEvent>([sampleEvent]),
		});
		const buttons = findButtonTags(html);
		const primaryButtons = buttons.filter((tag) => isPrimaryButtonClass(getTagClassAttr(tag)));
		const enqueueBtn = buttons.find((tag) => tag.includes('data-testid="outbox-enqueue-submit"')) ?? "";

		assert.equal(html.includes('data-testid="communications-unified-empty-state"'), false);
		assert.ok(enqueueBtn.length > 0);
		assert.equal(primaryButtons.length, 1, `Expected pCTA=1, got ${primaryButtons.length}`);
		assert.ok(isPrimaryButtonClass(getTagClassAttr(enqueueBtn)));
	});

	it("4. BARE_TEAL_BG_RE and RESTING_BARE_TEAL_BG_RE accurately separate semantic teal tokens from bare neon fills", () => {
		// Positives: bare teal backgrounds (including fallback & !important)
		for (const cls of [
			"bg-[var(--teal)]",
			"px-3 bg-[var(--teal,#0d9488)] text-white",
			"!bg-[var(--teal)]",
			"bg-[var(--teal,var(--brand-primary))]",
		]) {
			assert.equal(BARE_TEAL_BG_RE.test(cls), true, `BARE_TEAL_BG_RE must catch "${cls}"`);
			assert.equal(RESTING_BARE_TEAL_BG_RE.test(cls), true, `RESTING_BARE_TEAL_BG_RE must catch "${cls}"`);
			assert.equal(isPrimaryButtonClass(cls), true, `isPrimaryButtonClass must catch "${cls}"`);
		}

		// Hover-only bare teal: BARE catches, RESTING ignores
		const hoverBare = "bg-[var(--paper)] hover:bg-[var(--teal)]";
		assert.equal(BARE_TEAL_BG_RE.test(hoverBare), true, "BARE_TEAL_BG_RE must catch hover:bg-[var(--teal)]");
		assert.equal(RESTING_BARE_TEAL_BG_RE.test(hoverBare), false, "RESTING_BARE_TEAL_BG_RE must ignore hover:bg-[var(--teal)]");
		assert.equal(isPrimaryButtonClass(hoverBare), false, "Hover-only teal must not count as resting Primary CTA");

		// Negatives: semantic tokens and alpha-slashed tints
		for (const cls of [
			"bg-[var(--teal-surface)] text-[var(--teal-text)]",
			"bg-[var(--teal-soft)] text-[var(--primary-text)]",
			"bg-[var(--teal-soft,#ccfbf1)]",
			"bg-[var(--teal-border)]",
			"bg-[var(--teal)]/10 text-[var(--primary-text)]",
			"bg-[var(--teal,#0d9488)]/15",
		]) {
			assert.equal(BARE_TEAL_BG_RE.test(cls), false, `BARE_TEAL_BG_RE must allow semantic/alpha token "${cls}"`);
			assert.equal(RESTING_BARE_TEAL_BG_RE.test(cls), false, `RESTING_BARE_TEAL_BG_RE must allow semantic/alpha token "${cls}"`);
			assert.equal(isPrimaryButtonClass(cls), false, `isPrimaryButtonClass must ignore "${cls}"`);
		}
	});

	it("5. buildQuickActionDefs emits semantic --bad-bg/--bad-fg tokens (zero raw bg-rose-500/15) across all 7 statuses", () => {
		const defs = buildQuickActionDefs("Иванов Пётр");
		assert.equal(defs.length, 7);
		for (const def of defs) {
			assert.equal(def.activeClass.includes("bg-rose-500/15"), false, `Dead raw rose class leaked in ${def.key}`);
		}
		const destructiveKeys = ["late", "no_show", "cancelled"] as const;
		for (const key of destructiveKeys) {
			const def = defs.find((d) => d.key === key);
			assert.ok(def, `Missing quick action ${key}`);
			assert.ok(def.activeClass.includes("bg-[var(--bad-bg)]"), `${key} must use semantic bg-[var(--bad-bg)]`);
			assert.ok(def.activeClass.includes("text-[var(--bad-fg)]"), `${key} must use semantic text-[var(--bad-fg)]`);
		}
	});
});
