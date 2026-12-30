/**
 * SSOT helpers for inspecting real HTML `disabled` attributes on SSR `<button>` tags.
 *
 * Unlike brittle string checks (`includes('disabled=""')`, `includes('<button disabled')`)
 * or raw regexes (`/<button[^>]*\bdisabled\b/i`), these helpers parse `<button ...>`
 * opening tags respecting quoted attribute values and strip all quoted attribute
 * values before testing for the boolean HTML `disabled` attribute.
 *
 * Guarantees:
 * - Catches: `<button disabled>`, `<button data-x="1" disabled>`, `<button disabled="">`,
 *   `<button disabled="disabled">`, `<button disabled="true">`, `<button disabled="false">`,
 *   `<button class="x" disabled/>`, `<button\n\tdisabled>`.
 * - Ignores: `<button class="disabled:opacity-45">`, `<button class='disabled:opacity-45'>`,
 *   `<button data-info="disabled">`, `<button data-testid="btn-disabled-hint">`,
 *   `<button data-disabled="true">`, `<button aria-disabled="true">`.
 */

const BUTTON_OPEN_TAG_RE = /<button\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
const QUOTED_ATTR_VALUE_RE = /=\s*(?:"[^"]*"|'[^']*')/g;
const DISABLED_ATTR_RE = /\sdisabled(?:\s|>|\/|$)/i;

/** Returns every `<button ...>` opening tag in the provided HTML string. */
export function findButtonTags(html: string): string[] {
	return html.match(BUTTON_OPEN_TAG_RE) ?? [];
}

/** Checks whether a single `<button ...>` opening tag carries a real HTML `disabled` attribute. */
export function hasDisabledAttrOnTag(tag: string): boolean {
	if (!/^<button\b/i.test(tag)) {
		return false;
	}
	const withoutAttrValues = tag.replace(QUOTED_ATTR_VALUE_RE, "");
	return DISABLED_ATTR_RE.test(withoutAttrValues);
}

/** Returns all `<button ...>` opening tags in `html` that carry a real HTML `disabled` attribute. */
export function findDisabledButtonTags(html: string): string[] {
	return findButtonTags(html).filter(hasDisabledAttrOnTag);
}

/** Returns true if any `<button ...>` in `html` carries a real HTML `disabled` attribute. */
export function hasDisabledButtonAttr(html: string): boolean {
	return findDisabledButtonTags(html).length > 0;
}

/**
 * Matches bare `bg-[var(--teal)]` or `bg-[var(--teal, <fallback>)]` (including variant/! prefixes)
 * without an alpha slash (`/10`, `/15`) and without matching semantic tokens like
 * `bg-[var(--teal-soft)]`, `bg-[var(--teal-surface)]`, or `bg-[var(--teal-border)]`.
 */
export const BARE_TEAL_BG_RE =
	/(?:^|[\s:!])bg-\[var\(--teal(?:\s*,(?:[^()[\]]|\([^()]*\))*)?\)\](?!\/)/;

/** Same as `BARE_TEAL_BG_RE`, excluding pseudo/state variants (`hover:`, `focus:`) for resting CTA counts. */
export const RESTING_BARE_TEAL_BG_RE =
	/(?:^|[\s!])bg-\[var\(--teal(?:\s*,(?:[^()[\]]|\([^()]*\))*)?\)\](?!\/)/;

/** Returns the `class="..."` attribute value from a `<button ...>` opening tag or attrs slice. */
export function getTagClassAttr(attrsOrTag: string): string {
	const match = attrsOrTag.match(/\bclass="([^"]*)"/i);
	return match ? match[1] : "";
}

/** True when a button class string represents a filled Primary CTA button. */
export function isPrimaryButtonClass(cls: string): boolean {
	return (
		/(?:^|\s)bg-\[var\(--primary\)\](?:\s|$)/.test(cls) ||
		cls.includes("primary-button") ||
		cls.includes("dente-btn-primary") ||
		RESTING_BARE_TEAL_BG_RE.test(cls)
	);
}
