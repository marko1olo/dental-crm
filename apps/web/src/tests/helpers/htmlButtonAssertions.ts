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
