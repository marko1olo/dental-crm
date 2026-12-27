import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	findButtonTags,
	findDisabledButtonTags,
	hasDisabledAttrOnTag,
	hasDisabledButtonAttr,
} from "./htmlButtonAssertions.js";

describe("htmlButtonAssertions SSOT", () => {
	it("detects real HTML disabled attribute across valid and edge-case button tags", () => {
		const disabledSamples = [
			"<button disabled>Save</button>",
			'<button data-x="1" disabled>Save</button>',
			'<button disabled="">Save</button>',
			'<button disabled="disabled">Save</button>',
			'<button disabled="true">Save</button>',
			'<button disabled="false">Save</button>',
			'<button class="px-3 disabled:opacity-45" disabled>Save</button>',
			"<button\n\tdisabled\n>Save</button>",
			'<button data-testid="btn-save" disabled/>',
			'<button title="a > b" disabled>Save</button>',
			"<button DISABLED>Save</button>",
		];

		for (const html of disabledSamples) {
			assert.equal(hasDisabledButtonAttr(html), true, `Expected disabled detection for: ${html}`);
			assert.equal(findDisabledButtonTags(html).length, 1, `Expected 1 disabled tag for: ${html}`);
		}
	});

	it("ignores Tailwind disabled:* classes and attribute values mentioning disabled", () => {
		const enabledSamples = [
			'<button class="disabled:opacity-45 disabled:cursor-not-allowed">Save</button>',
			"<button class='disabled:opacity-45'>Save</button>",
			'<button data-info="disabled">Save</button>',
			'<button data-testid="btn-disabled-hint" title="button is never disabled">Save</button>',
			'<button data-disabled="true" aria-label="not disabled">Save</button>',
			'<button title="a > b disabled">Save</button>',
			'<button data-info="a disabled b" class="btn">Save</button>',
			'<input disabled type="text" />',
		];

		for (const html of enabledSamples) {
			assert.equal(hasDisabledButtonAttr(html), false, `False positive detected for: ${html}`);
			assert.deepEqual(findDisabledButtonTags(html), [], `Expected 0 disabled tags for: ${html}`);
		}
	});

	it("returns exact disabled tags in mixed markup without leaking enabled buttons", () => {
		const html = [
			'<button class="disabled:opacity-45" data-testid="enabled-1">OK</button>',
			'<button data-info="disabled" data-testid="enabled-2">Cancel</button>',
			'<button data-testid="bad-1" disabled="">Blocked</button>',
			'<button data-testid="bad-2" disabled>Also blocked</button>',
		].join("\n");

		assert.equal(findButtonTags(html).length, 4);
		assert.deepEqual(findDisabledButtonTags(html), [
			'<button data-testid="bad-1" disabled="">',
			'<button data-testid="bad-2" disabled>',
		]);
		assert.equal(hasDisabledAttrOnTag('<div disabled></div>'), false);
		assert.equal(hasDisabledAttrOnTag('<button data-x="1" disabled>'), true);
		assert.equal(hasDisabledAttrOnTag('<button class="disabled:opacity-45">'), false);
	});
});
