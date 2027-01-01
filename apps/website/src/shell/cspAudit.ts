export interface CspViolation {
	readonly kind:
		| "inline-script"
		| "external-script-src"
		| "invalid-jsonld"
		| "unclosed-script"
		| "inline-event-handler"
		| "unsafe-url-scheme";
	readonly file: string;
	readonly detail: string;
}

export interface CspAuditResult {
	readonly scriptSrcs: string[];
	readonly violations: CspViolation[];
}

interface HtmlAttribute {
	readonly name: string;
	readonly value: string;
}

const ATTR_REGEX = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const INLINE_HANDLER_REGEX = /^on[a-z]+$/i;
const URL_ATTR_NAMES = new Set(["href", "src", "action", "formaction"]);
const UNSAFE_URL_SCHEME_REGEX = /^\s*(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/i;
const SCRIPT_TAG_REGEX = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const OPEN_TAG_REGEX = /<([a-zA-Z][a-zA-Z0-9:-]*)(\s[^>]*)?\/?>/g;

function parseAttributes(rawAttrs: string): HtmlAttribute[] {
	const attrs: HtmlAttribute[] = [];
	ATTR_REGEX.lastIndex = 0;
	let match = ATTR_REGEX.exec(rawAttrs);
	while (match !== null) {
		const name = (match[1] ?? "").toLowerCase();
		if (name && name !== "/") {
			const value = match[2] ?? match[3] ?? match[4] ?? "";
			attrs.push({ name, value });
		}
		match = ATTR_REGEX.exec(rawAttrs);
	}
	return attrs;
}

function isSameOriginScriptPath(src: string): boolean {
	if (!src || src.startsWith("//")) return false;
	return src.startsWith("/");
}

/**
 * Validates rendered SSG HTML against Caddy's strict `script-src 'self'` CSP:
 * - No executable inline `<script>` tags (only valid `application/ld+json` data blocks).
 * - No external or non-path `<script src="...">` URLs.
 * - No inline `on*=` event handler attributes in HTML opening tags.
 */
export function scanWebsiteHtmlForCspViolations(
	html: string,
	file = "<inline>",
): CspAuditResult {
	const violations: CspViolation[] = [];
	const scriptSrcs: string[] = [];

	const withoutComments = html.replace(/<!--[\s\S]*?-->/g, "");
	const openScriptCount = (withoutComments.match(/<script\b/gi) ?? []).length;
	const closeScriptCount = (withoutComments.match(/<\/script\s*>/gi) ?? []).length;
	if (openScriptCount !== closeScriptCount) {
		violations.push({
			kind: "unclosed-script",
			file,
			detail: `Mismatch between <script> (${openScriptCount}) and </script> (${closeScriptCount})`,
		});
	}

	SCRIPT_TAG_REGEX.lastIndex = 0;
	let scriptMatch = SCRIPT_TAG_REGEX.exec(withoutComments);
	while (scriptMatch !== null) {
		const attrs = parseAttributes(scriptMatch[1] ?? "");
		const body = scriptMatch[2] ?? "";
		const srcAttr = attrs.find((a) => a.name === "src");
		const typeAttr = attrs.find((a) => a.name === "type");
		const scriptType = (typeAttr?.value ?? "").trim().toLowerCase();

		for (const attr of attrs) {
			if (INLINE_HANDLER_REGEX.test(attr.name)) {
				violations.push({
					kind: "inline-event-handler",
					file,
					detail: `<script ${attr.name}=...>`,
				});
			}
		}

		if (srcAttr !== undefined) {
			const srcValue = srcAttr.value.trim();
			if (!isSameOriginScriptPath(srcValue)) {
				violations.push({
					kind: "external-script-src",
					file,
					detail: srcValue || "<empty src>",
				});
			} else {
				scriptSrcs.push(srcValue);
			}
		} else if (scriptType === "application/ld+json") {
			try {
				JSON.parse(body);
			} catch (err) {
				violations.push({
					kind: "invalid-jsonld",
					file,
					detail: err instanceof Error ? err.message : String(err),
				});
			}
		} else {
			const snippet = body.trim().slice(0, 60);
			violations.push({
				kind: "inline-script",
				file,
				detail: `type="${scriptType || "default"}" body="${snippet}"`,
			});
		}

		scriptMatch = SCRIPT_TAG_REGEX.exec(withoutComments);
	}

	// Strip <script> and <style> raw-text bodies before scanning HTML opening tags.
	const markupOnly = withoutComments
		.replace(SCRIPT_TAG_REGEX, "")
		.replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "");

	OPEN_TAG_REGEX.lastIndex = 0;
	let tagMatch = OPEN_TAG_REGEX.exec(markupOnly);
	while (tagMatch !== null) {
		const tagName = tagMatch[1] ?? "";
		const rawAttrs = tagMatch[2] ?? "";
		if (rawAttrs) {
			const attrs = parseAttributes(rawAttrs);
			for (const attr of attrs) {
				if (INLINE_HANDLER_REGEX.test(attr.name)) {
					violations.push({
						kind: "inline-event-handler",
						file,
						detail: `<${tagName} ${attr.name}=...>`,
					});
				}
				if (URL_ATTR_NAMES.has(attr.name) && UNSAFE_URL_SCHEME_REGEX.test(attr.value)) {
					violations.push({
						kind: "unsafe-url-scheme",
						file,
						detail: `<${tagName} ${attr.name}="${attr.value.trim().slice(0, 60)}">`,
					});
				}
			}
		}
		tagMatch = OPEN_TAG_REGEX.exec(markupOnly);
	}

	return { scriptSrcs, violations };
}

export interface BuiltCssAuditResult {
	readonly hasScrollMarginTop: boolean;
	readonly hasAccentTextToken: boolean;
	readonly hasButtonModifiers: boolean;
	readonly missingButtonModifiers: readonly string[];
}

export const REQUIRED_WEBSITE_BUTTON_MODIFIERS = [
	".dente-btn-xs",
	".dente-btn-sm",
	".dente-btn-md",
	".dente-btn-chip",
	".dente-btn-wrap",
	".dente-segmented-btn-compact",
	".dente-segmented-grid-mobile",
] as const;

function escapeRegex(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasCssClassSelector(cssText: string, selector: string): boolean {
	return new RegExp(`${escapeRegex(selector)}(?![a-zA-Z0-9_-])`).test(cssText);
}

/**
 * Verifies critical layout/WCAG invariants in compiled website CSS:
 * - sticky-header anchor offset (`scroll-margin-top: 84px`)
 * - high-contrast Dark/Light text accent token (`--accent-text`)
 * - clean `@layer components` button/segmented modifiers (no Tailwind `!important` hacks)
 */
export function auditWebsiteBuiltCss(cssText: string): BuiltCssAuditResult {
	const missingButtonModifiers = REQUIRED_WEBSITE_BUTTON_MODIFIERS.filter(
		(cls) => !hasCssClassSelector(cssText, cls),
	);
	return {
		hasScrollMarginTop: /scroll-margin-top:\s*84px/.test(cssText),
		hasAccentTextToken: cssText.includes("--accent-text"),
		hasButtonModifiers: missingButtonModifiers.length === 0,
		missingButtonModifiers,
	};
}
