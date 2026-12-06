import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
	HOTKEY_SCOPE_PRIORITIES,
	HotkeyScopeRegistry,
	matchesHotkeyCombo,
} from "../HotkeyScopeRegistry";

function makeKeyEvent(
	init: Partial<{
		key: string;
		code: string;
		ctrlKey: boolean;
		metaKey: boolean;
		shiftKey: boolean;
		altKey: boolean;
		target: EventTarget | { readonly tagName?: string; readonly type?: string } | null;
	}>,
): { event: KeyboardEvent; isPrevented: () => boolean; isStopped: () => boolean } {
	let prevented = false;
	let stopped = false;
	const event = {
		key: init.key ?? "",
		code: init.code ?? "",
		ctrlKey: init.ctrlKey ?? false,
		metaKey: init.metaKey ?? false,
		shiftKey: init.shiftKey ?? false,
		altKey: init.altKey ?? false,
		target: (init.target ?? null) as EventTarget | null,
		preventDefault: () => {
			prevented = true;
		},
		stopPropagation: () => {
			stopped = true;
		},
	} satisfies Partial<KeyboardEvent>;

	return {
		event: event as KeyboardEvent,
		isPrevented: () => prevented,
		isStopped: () => stopped,
	};
}

describe("HotkeyScopeRegistry (F4 Priority Stack)", () => {
	const registry = new HotkeyScopeRegistry();

	afterEach(() => {
		registry.clearForTest();
	});

	it("enforces strict priority order: global < view < modal < omnibar < text_input", () => {
		assert.ok(HOTKEY_SCOPE_PRIORITIES.global < HOTKEY_SCOPE_PRIORITIES.view);
		assert.ok(HOTKEY_SCOPE_PRIORITIES.view < HOTKEY_SCOPE_PRIORITIES.modal);
		assert.ok(HOTKEY_SCOPE_PRIORITIES.modal < HOTKEY_SCOPE_PRIORITIES.omnibar);
		assert.ok(HOTKEY_SCOPE_PRIORITIES.omnibar < HOTKEY_SCOPE_PRIORITIES.text_input);
	});

	it("dispatches Escape to the highest active scope first (omnibar > modal > view)", () => {
		const calls: string[] = [];
		registry.register({
			id: "view-esc",
			combo: "escape",
			scope: "view",
			allowInInputs: true,
			handler: () => {
				calls.push("view");
			},
		});
		registry.register({
			id: "modal-esc",
			combo: "escape",
			scope: "modal",
			allowInInputs: true,
			handler: () => {
				calls.push("modal");
			},
		});
		const unsubOmnibar = registry.register({
			id: "omnibar-esc",
			combo: "escape",
			scope: "omnibar",
			allowInInputs: true,
			handler: () => {
				calls.push("omnibar");
			},
		});

		const first = makeKeyEvent({ key: "Escape", code: "Escape" });
		assert.equal(registry.dispatchKeyEvent(first.event), true);
		assert.deepEqual(calls, ["omnibar"]);
		assert.equal(first.isPrevented(), true);

		unsubOmnibar();
		const second = makeKeyEvent({ key: "Escape", code: "Escape" });
		assert.equal(registry.dispatchKeyEvent(second.event), true);
		assert.deepEqual(calls, ["omnibar", "modal"]);
	});

	it("suppresses single-key view hotkeys while typing in text_input, but allows allowInInputs: true", () => {
		const testTarget = { tagName: "INPUT", type: "text" };
		const fired: string[] = [];

		registry.register({
			id: "schedule-cito",
			combo: "c",
			scope: "view",
			handler: () => {
				fired.push("cito");
			},
		});
		registry.register({
			id: "global-omnibar",
			combo: "mod+k",
			scope: "global",
			allowInInputs: true,
			handler: () => {
				fired.push("omnibar");
			},
		});

		assert.equal(registry.getTopActiveScope(testTarget), "text_input");

		const typingC = makeKeyEvent({ key: "c", code: "KeyC", target: testTarget });
		assert.equal(registry.dispatchKeyEvent(typingC.event), false);
		assert.deepEqual(fired, []);

		const ctrlKInCyrillic = makeKeyEvent({
			key: "л",
			code: "KeyK",
			ctrlKey: true,
			target: testTarget,
		});
		assert.equal(registry.dispatchKeyEvent(ctrlKInCyrillic.event), true);
		assert.deepEqual(fired, ["omnibar"]);
	});

	it("matches RU/EN layouts for Shift+?, F1, Ctrl+K, and CITO letter keys", () => {
		const ruQuestion = makeKeyEvent({ key: ",", code: "Digit7", shiftKey: true });
		assert.equal(matchesHotkeyCombo(ruQuestion.event, "shift+?"), true);

		const enQuestion = makeKeyEvent({ key: "?", code: "Slash", shiftKey: true });
		assert.equal(matchesHotkeyCombo(enQuestion.event, "shift+?"), true);

		const cyrillicC = makeKeyEvent({ key: "с", code: "KeyC" });
		assert.equal(matchesHotkeyCombo(cyrillicC.event, "c"), true);

		const f1 = makeKeyEvent({ key: "F1", code: "F1" });
		assert.equal(matchesHotkeyCombo(f1.event, "f1"), true);
	});

	it("exposes live cheatsheet entries sorted for Help overlay without silent duplicates", () => {
		registry.registerMany([
			{
				id: "global-f1",
				combo: "f1",
				scope: "global",
				title: "Шпаргалка",
				category: "global",
				handler: () => {},
			},
			{
				id: "schedule-cito",
				combo: "c",
				scope: "view",
				title: "Острая боль",
				category: "visit",
				context: "Расписание",
				handler: () => {},
			},
		]);

		const entries = registry.getCheatsheetEntries();
		assert.equal(entries.length, 2);
		assert.equal(entries[0]?.id, "schedule-cito");
		assert.equal(entries[1]?.id, "global-f1");
	});
});
