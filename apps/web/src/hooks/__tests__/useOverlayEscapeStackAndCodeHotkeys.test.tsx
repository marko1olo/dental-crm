import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
	HotkeyScopeRegistry,
	matchesHotkeyCombo,
	normalizeEventKey,
} from "../../lib/hotkeys/HotkeyScopeRegistry";
import {
	OVERLAY_PRIORITY,
	clearModalBackStack,
	getModalBackStackDepth,
	getOverlayStackSnapshot,
	initCapacitorHardwareBackStack,
	peekTopOverlayId,
	popTopOverlay,
	pushModalBackHandler,
} from "../../native/mobile/modalBackStack";

function makeKeyboardEvent(init: {
	key?: string;
	code?: string;
	ctrlKey?: boolean;
	metaKey?: boolean;
	shiftKey?: boolean;
	altKey?: boolean;
	defaultPrevented?: boolean;
	isComposing?: boolean;
	target?: EventTarget | { readonly tagName?: string; readonly type?: string; readonly isContentEditable?: boolean } | null;
}) {
	let prevented = init.defaultPrevented ?? false;
	let stopped = false;
	let stoppedImmediate = false;
	const event = {
		key: init.key ?? "",
		code: init.code ?? "",
		ctrlKey: init.ctrlKey ?? false,
		metaKey: init.metaKey ?? false,
		shiftKey: init.shiftKey ?? false,
		altKey: init.altKey ?? false,
		defaultPrevented: init.defaultPrevented ?? false,
		isComposing: init.isComposing ?? false,
		target: (init.target ?? null) as EventTarget | null,
		preventDefault: () => {
			prevented = true;
		},
		stopPropagation: () => {
			stopped = true;
		},
		stopImmediatePropagation: () => {
			stoppedImmediate = true;
		},
	} satisfies Partial<KeyboardEvent>;

	return {
		event: event as KeyboardEvent,
		isPrevented: () => prevented,
		isStopped: () => stopped,
		isStoppedImmediate: () => stoppedImmediate,
	};
}

describe("10-Sec Admin: physical event.code on RU/CIS layouts + SSOT LIFO Escape stack", () => {
	const registry = new HotkeyScopeRegistry();

	afterEach(() => {
		registry.clearForTest();
		clearModalBackStack();
	});

	it("normalizes RU, KK, and EN physical event.code keys consistently", () => {
		const ruCtrlK = makeKeyboardEvent({ key: "л", code: "KeyK", ctrlKey: true });
		assert.equal(normalizeEventKey(ruCtrlK.event), "k");
		assert.equal(matchesHotkeyCombo(ruCtrlK.event, "mod+k"), true);

		const ruCtrlC = makeKeyboardEvent({ key: "с", code: "KeyC", ctrlKey: true, shiftKey: true });
		assert.equal(normalizeEventKey(ruCtrlC.event), "c");
		assert.equal(matchesHotkeyCombo(ruCtrlC.event, "mod+shift+c"), true);

		const ruNewN = makeKeyboardEvent({ key: "т", code: "KeyN" });
		assert.equal(normalizeEventKey(ruNewN.event), "n");
		assert.equal(matchesHotkeyCombo(ruNewN.event, "n"), true);

		const ruBracket = makeKeyboardEvent({ key: "х", code: "BracketLeft" });
		assert.equal(normalizeEventKey(ruBracket.event), "[");
		assert.equal(matchesHotkeyCombo(ruBracket.event, "["), true);

		const ruSlash = makeKeyboardEvent({ key: ".", code: "Slash" });
		assert.equal(normalizeEventKey(ruSlash.event), "/");
		assert.equal(matchesHotkeyCombo(ruSlash.event, "/"), true);

		// EN Shift+7 (&) must NOT falsely fire Shift+?
		const enAmpersand = makeKeyboardEvent({ key: "&", code: "Digit7", shiftKey: true });
		assert.equal(matchesHotkeyCombo(enAmpersand.event, "shift+?"), false);
	});

	it("ignores letter shortcuts when typing in input/textarea/contentEditable but keeps mod+K active", () => {
		const fired: string[] = [];
		registry.registerMany([
			{
				id: "new-appt",
				combo: "n",
				scope: "view",
				allowInInputs: false,
				handler: () => {
					fired.push("n");
					return true;
				},
			},
			{
				id: "omnibar",
				combo: "mod+k",
				scope: "global",
				allowInInputs: true,
				handler: () => {
					fired.push("mod+k");
					return true;
				},
			},
		]);

		const inputTarget = { tagName: "INPUT", type: "text" };
		const textareaTarget = { tagName: "TEXTAREA" };
		const editableTarget = { tagName: "DIV", isContentEditable: true };

		assert.equal(
			registry.dispatchKeyEvent(makeKeyboardEvent({ key: "т", code: "KeyN", target: inputTarget }).event),
			false,
		);
		assert.equal(
			registry.dispatchKeyEvent(makeKeyboardEvent({ key: "т", code: "KeyN", target: textareaTarget }).event),
			false,
		);
		assert.equal(
			registry.dispatchKeyEvent(makeKeyboardEvent({ key: "т", code: "KeyN", target: editableTarget }).event),
			false,
		);
		assert.deepEqual(fired, []);

		assert.equal(
			registry.dispatchKeyEvent(
				makeKeyboardEvent({ key: "л", code: "KeyK", ctrlKey: true, target: inputTarget }).event,
			),
			true,
		);
		assert.deepEqual(fired, ["mod+k"]);
	});

	it("closes strictly one topmost overlay per Escape press in LIFO + priority order", () => {
		const closed: string[] = [];
		pushModalBackHandler("orchestrator", () => {
			closed.push("orchestrator");
			return true;
		}, OVERLAY_PRIORITY.ORCHESTRATOR_FALLBACK);
		pushModalBackHandler("drawer-help", () => {
			closed.push("drawer-help");
			return true;
		}, OVERLAY_PRIORITY.DRAWER);
		pushModalBackHandler("modal-patient", () => {
			closed.push("modal-patient");
			return true;
		}, OVERLAY_PRIORITY.MODAL);
		pushModalBackHandler("popover-select", () => {
			closed.push("popover-select");
			return true;
		}, OVERLAY_PRIORITY.POPOVER);
		pushModalBackHandler("menu-context", () => {
			closed.push("menu-context");
			return true;
		}, OVERLAY_PRIORITY.MENU);
		pushModalBackHandler("global-omnibar", () => {
			closed.push("global-omnibar");
			return true;
		}, OVERLAY_PRIORITY.OMNIBAR);

		assert.equal(getModalBackStackDepth(), 6);
		assert.equal(peekTopOverlayId(), "global-omnibar");

		assert.equal(popTopOverlay(), true);
		assert.deepEqual(closed, ["global-omnibar"]);
		assert.equal(peekTopOverlayId(), "menu-context");

		assert.equal(popTopOverlay(), true);
		assert.deepEqual(closed, ["global-omnibar", "menu-context"]);
		assert.equal(peekTopOverlayId(), "popover-select");

		assert.equal(popTopOverlay(), true);
		assert.equal(peekTopOverlayId(), "modal-patient");

		assert.equal(popTopOverlay(), true);
		assert.equal(peekTopOverlayId(), "drawer-help");

		assert.equal(popTopOverlay(), true);
		assert.equal(peekTopOverlayId(), "orchestrator");

		assert.equal(popTopOverlay(), true);
		assert.equal(getModalBackStackDepth(), 0);
		assert.equal(popTopOverlay(), false);
	});

	it("preserves declined handlers (returning false) while falling through to lower layers", () => {
		const closed: string[] = [];
		pushModalBackHandler("modal-base", () => {
			closed.push("modal-base");
			return true;
		}, OVERLAY_PRIORITY.MODAL);
		pushModalBackHandler("popover-declining", () => false, OVERLAY_PRIORITY.POPOVER);

		assert.equal(popTopOverlay(), true);
		assert.deepEqual(closed, ["modal-base"]);
		const snapshot = getOverlayStackSnapshot();
		assert.deepEqual(snapshot.map((s) => s.id), ["popover-declining"]);
	});

	it("handles window capture Escape via event.code and stops sibling listeners", () => {
		const targetWindow = new EventTarget();
		const originalWindow = (globalThis as { window?: unknown }).window;
		(globalThis as { window?: unknown }).window = targetWindow;

		let cleanupBack: (() => void) | null = null;
		try {
			cleanupBack = initCapacitorHardwareBackStack();
			const log: string[] = [];
			pushModalBackHandler("top-popover", () => {
				log.push("top-popover");
				return true;
			}, OVERLAY_PRIORITY.POPOVER);
			pushModalBackHandler("bottom-modal", () => {
				log.push("bottom-modal");
				return true;
			}, OVERLAY_PRIORITY.MODAL);

			let siblingCalled = false;
			targetWindow.addEventListener(
				"keydown",
				() => {
					siblingCalled = true;
				},
				true,
			);

			const evt = Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), {
				key: "Esc",
				code: "Escape",
				isComposing: false,
			});
			targetWindow.dispatchEvent(evt);

			assert.deepEqual(log, ["top-popover"]);
			assert.equal(siblingCalled, false);
			assert.equal(evt.defaultPrevented, true);
			assert.equal(peekTopOverlayId(), "bottom-modal");

			// Composing or already-prevented Escape events must not close overlays
			const composingEvt = Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), {
				key: "Escape",
				code: "Escape",
				isComposing: true,
			});
			targetWindow.dispatchEvent(composingEvt);
			assert.equal(peekTopOverlayId(), "bottom-modal");
		} finally {
			cleanupBack?.();
			(globalThis as { window?: unknown }).window = originalWindow;
		}
	});
});
