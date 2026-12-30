/**
 * Pure TypeScript HTML/SVG/CSS XSS sanitizer for inline QR/barcodes, stamps, and printable documents.
 * Zero DOM dependency: runs identically in Browser, Electron, and Node test runners.
 *
 * Security invariants:
 * - Fixed-point iteration defeats nested tag/attribute resurrection (`<scr<script></script>ipt>`).
 * - Character-level tag & attribute scanner handles quoted `>`, slash separators (`<svg/onload=...>`),
 *   unclosed dangerous tags, self-closing `<script/>`, HTML comments, and ASCII control chars.
 * - URI checks decode HTML entities (up to 2 passes) and allow only safe schemes plus base64 raster
 *   images (`png`, `jpeg`, `webp`, `gif`); blocks `javascript:`, `vbscript:`, `data:text/html`,
 *   `data:image/svg+xml`, and non-raster `data:` payloads.
 * - CSS sanitization strips comments, `@import`, `expression()`, `-moz-binding`, `behavior`,
 *   CSS-escape obfuscation, and dangerous `url(...)` targets while leaving clean print styles intact.
 */

const MAX_FIXED_POINT_PASSES = 8;

const NAMED_ENTITY_MAP: Record<string, string> = {
	colon: ":",
	tab: "\t",
	newline: "\n",
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
};

const DANGEROUS_CONTAINER_TAGS = new Set([
	"script",
	"iframe",
	"object",
	"foreignobject",
	"animate",
	"animatetransform",
	"animatemotion",
	"set",
	"handler",
	"feimage",
	"applet",
	"frameset",
	"noscript",
	"form",
]);

const DANGEROUS_VOID_TAGS = new Set([
	"embed",
	"base",
	"link",
	"frame",
]);

const URI_ATTRS = new Set([
	"href",
	"xlink:href",
	"src",
	"action",
	"formaction",
	"data",
	"poster",
	"background",
	"values",
	"to",
	"from",
	"by",
	"ping",
	"usemap",
	"longdesc",
]);

const SAFE_RASTER_DATA_URI_RE =
	/^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=_-]+$/i;

const SAFE_HTTP_IMAGE_URL_RE = /^https?:\/\/[^\s"'<>\\]+$/i;

const SAFE_RELATIVE_IMAGE_URL_RE = /^\/(?!\/)[^\s"'<>\\]*$/;

const SAFE_BLOB_IMAGE_URL_RE =
	/^blob:(?:https?:\/\/[^\s"'<>\\]+|null\/[^\s"'<>\\]+|[A-Za-z0-9._~-]+(?:\/[^\s"'<>\\]*)?)$/i;

const DANGEROUS_EMBEDDED_URI_RE =
	/(?:javascript|vbscript|livescript|mocha):|data:(?:text\/html|image\/svg\+xml|application\/xhtml\+xml|text\/javascript|application\/javascript)/i;

const SAFE_EXTERNAL_SCHEME_RE = /^(?:https?|mailto|tel|sms|blob):/i;

function decodeHtmlEntitiesOnce(raw: string): string {
	return raw
		.replace(/&#x([0-9a-f]+);?/gi, (_m, hex: string) => {
			const cp = Number.parseInt(hex, 16);
			return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
		})
		.replace(/&#(\d+);?/g, (_m, dec: string) => {
			const cp = Number.parseInt(dec, 10);
			return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
		})
		.replace(/&([a-z]+);/gi, (match, name: string) => {
			const replacement = NAMED_ENTITY_MAP[name.toLowerCase()];
			return replacement !== undefined ? replacement : match;
		});
}

function decodeHtmlEntities(raw: string): string {
	let current = raw;
	for (let i = 0; i < 2; i += 1) {
		const next = decodeHtmlEntitiesOnce(current);
		if (next === current) break;
		current = next;
	}
	return current;
}

function stripControlAndWhitespace(raw: string): string {
	let normalized = "";
	for (let i = 0; i < raw.length; i += 1) {
		const code = raw.charCodeAt(i);
		if (code > 0x20 && code !== 0x7f) {
			normalized += raw[i] ?? "";
		}
	}
	return normalized;
}

function decodeCssEscapes(raw: string): string {
	return raw
		.replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_m, hex: string) => {
			const cp = Number.parseInt(hex, 16);
			return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
		})
		.replace(/\\([^\n])/g, "$1");
}

function isDangerousSingleUri(rawValue: string): boolean {
	const decoded = decodeHtmlEntities(rawValue);
	const compact = stripControlAndWhitespace(decoded);
	if (!compact) return false;
	const lower = compact.toLowerCase();

	if (DANGEROUS_EMBEDDED_URI_RE.test(lower)) {
		return true;
	}
	if (lower.startsWith("data:")) {
		return !SAFE_RASTER_DATA_URI_RE.test(compact);
	}
	// Check explicit URI scheme before path/query/fragment delimiters
	const schemeEnd = lower.search(/[:/?#]/);
	if (schemeEnd > 0 && lower[schemeEnd] === ":") {
		const schemePrefix = lower.slice(0, schemeEnd + 1);
		if (!SAFE_EXTERNAL_SCHEME_RE.test(schemePrefix)) {
			return true;
		}
	}
	return false;
}

/**
 * Checks whether a URI or semicolon-separated animation URI list carries an executable or unsafe scheme.
 */
export function isDangerousPrintUri(rawValue: string): boolean {
	if (!rawValue) return false;
	const decoded = decodeHtmlEntities(rawValue);
	const compact = stripControlAndWhitespace(decoded);
	if (!compact) return false;
	if (SAFE_RASTER_DATA_URI_RE.test(compact)) {
		return false;
	}
	if (isDangerousSingleUri(rawValue)) return true;
	if (rawValue.includes(";")) {
		for (const part of rawValue.split(";")) {
			const trimmed = part.trim();
			if (trimmed && isDangerousSingleUri(trimmed)) return true;
		}
	}
	return false;
}

export interface SanitizePrintImageUrlOptions {
	readonly allowBlob?: boolean | undefined;
}

/**
 * Validates an image URL for printable HTML documents, reports, and previews.
 * Allows raster base64/base64url `data:image/*`, `https://`, `http://`, single-slash
 * relative paths (rejecting protocol-relative `//`), and (unless `allowBlob: false`)
 * safe `blob:` URLs. Rejects control characters, whitespace, quotes, angle brackets,
 * backslashes, HTML-entity-obfuscated schemes, `javascript:`, `vbscript:`,
 * `data:image/svg+xml`, and `data:text/html`. Returns the validated unescaped URL
 * (or `null`); callers MUST wrap it with `escapeHtml(...)` when interpolating into
 * HTML attributes.
 */
export function sanitizePrintImageUrl(
	rawUrl: string | null | undefined,
	options?: SanitizePrintImageUrlOptions,
): string | null {
	if (typeof rawUrl !== "string") return null;
	const trimmed = rawUrl.trim();
	if (!trimmed || /[\x00-\x20\x7F"'<>\\]/.test(trimmed) || isDangerousPrintUri(trimmed)) {
		return null;
	}
	const allowBlob = options?.allowBlob !== false;
	if (
		SAFE_RASTER_DATA_URI_RE.test(trimmed) ||
		SAFE_HTTP_IMAGE_URL_RE.test(trimmed) ||
		SAFE_RELATIVE_IMAGE_URL_RE.test(trimmed) ||
		(allowBlob && SAFE_BLOB_IMAGE_URL_RE.test(trimmed))
	) {
		return trimmed;
	}
	return null;
}

function isDangerousSrcset(rawValue: string): boolean {
	for (const candidate of rawValue.split(",")) {
		const trimmed = candidate.trim();
		if (!trimmed) continue;
		const urlToken = trimmed.split(/\s+/)[0] ?? "";
		if (urlToken && isDangerousPrintUri(urlToken)) return true;
	}
	return false;
}

function stripCssExpressions(css: string): string {
	const lower = css.toLowerCase();
	let out = "";
	let i = 0;
	while (i < css.length) {
		const idx = lower.indexOf("expression", i);
		if (idx === -1) {
			out += css.slice(i);
			break;
		}
		const prevChar = idx > 0 ? lower.charCodeAt(idx - 1) : 0;
		const isWordBoundary = !(
			(prevChar >= 97 && prevChar <= 122) ||
			(prevChar >= 48 && prevChar <= 57) ||
			prevChar === 45 ||
			prevChar === 95
		);
		let j = idx + 10;
		while (j < css.length && css.charCodeAt(j) <= 0x20) j += 1;
		if (!isWordBoundary || j >= css.length || css.charCodeAt(j) !== 40) {
			out += css.slice(i, idx + 10);
			i = idx + 10;
			continue;
		}
		out += css.slice(i, idx);
		let depth = 0;
		while (j < css.length) {
			const ch = css.charCodeAt(j);
			if (ch === 40) depth += 1;
			else if (ch === 41) {
				depth -= 1;
				if (depth === 0) {
					j += 1;
					break;
				}
			}
			j += 1;
		}
		i = j;
	}
	return out;
}

/**
 * Sanitizes CSS text inside `<style>` blocks or inline `style` attributes.
 * Preserves clean print stylesheets byte-for-byte when no dangerous constructs or comments are present.
 */
export function sanitizePrintCssText(rawCss: string): string {
	let css = String(rawCss ?? "");
	if (!css) return "";

	// Iteratively drop CSS comments so `@im/*x*/port` and `java/*x*/script:` cannot split tokens
	let prev = "";
	for (let i = 0; i < MAX_FIXED_POINT_PASSES && css !== prev; i += 1) {
		prev = css;
		css = css.replace(/\/\*[\s\S]*?\*\//g, "");
	}

	// If CSS contains backslash escapes and the decoded probe hits a dangerous construct, decode before stripping
	if (css.includes("\\")) {
		const probe = decodeCssEscapes(css);
		if (
			/@import\b|expression\s*\(|-moz-binding\s*:|behavior\s*:|url\s*\(/i.test(probe) &&
			(/@import\b|expression\s*\(|-moz-binding\s*:|behavior\s*:/i.test(probe) ||
				DANGEROUS_EMBEDDED_URI_RE.test(stripControlAndWhitespace(probe)) ||
				/\bdata:/i.test(probe))
		) {
			css = probe;
		}
	}

	prev = "";
	for (let i = 0; i < MAX_FIXED_POINT_PASSES && css !== prev; i += 1) {
		prev = css;
		css = stripCssExpressions(css)
			.replace(/@import\b[^;}\n]*;?/gi, "")
			.replace(/-moz-binding\s*:[^;}\n]*/gi, "")
			.replace(/behavior\s*:[^;}\n]*/gi, "")
			.replace(
				/url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi,
				(match, d?: string, s?: string, u?: string) => {
					const cleaned = (d ?? s ?? u ?? "").trim();
					return isDangerousPrintUri(cleaned) ? "none" : match;
				},
			);
	}
	return css;
}

function sanitizeInlineStyleValue(rawStyle: string): { readonly value: string; readonly changed: boolean } {
	const decoded = decodeHtmlEntities(rawStyle);
	const sanitized = sanitizePrintCssText(decoded);
	if (sanitized !== decoded) {
		return { value: sanitized, changed: true };
	}
	return { value: rawStyle, changed: false };
}

function isTagNameStart(code: number): boolean {
	return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isTagNameChar(code: number): boolean {
	return (
		(code >= 65 && code <= 90) ||
		(code >= 97 && code <= 122) ||
		(code >= 48 && code <= 57) ||
		code === 45 ||
		code === 58
	);
}

function isAttrSeparator(code: number): boolean {
	return code <= 0x20 || code === 0x7f || code === 47; // whitespace, control chars, '/'
}

function isAttrNameChar(code: number): boolean {
	return code > 0x20 && code !== 0x7f && code !== 60 && code !== 61 && code !== 62 && code !== 47 && code !== 34 && code !== 39;
}

interface ParsedAttr {
	readonly name: string;
	readonly rawValue: string;
	readonly hasValue: boolean;
	readonly quote: string;
	readonly rawSlice: string;
}

interface ParsedOpeningTag {
	readonly tagName: string;
	readonly tagEnd: number;
	readonly selfClosing: boolean;
	readonly attrs: readonly ParsedAttr[];
}

function parseOpeningTag(input: string, ltIndex: number): ParsedOpeningTag | null {
	const len = input.length;
	let i = ltIndex + 1;
	if (i >= len || !isTagNameStart(input.charCodeAt(i))) return null;

	const nameStart = i;
	while (i < len && isTagNameChar(input.charCodeAt(i))) i += 1;
	const tagName = input.slice(nameStart, i);
	const attrs: ParsedAttr[] = [];
	let selfClosing = false;

	while (i < len) {
		const code = input.charCodeAt(i);
		if (code === 62) {
			return { tagName, tagEnd: i, selfClosing: false, attrs };
		}
		// Nested `<` before `>` (outside quotes) indicates a malformed / smuggled tag like `<scr<script>`
		if (code === 60) {
			return null;
		}
		if (code === 47 && i + 1 < len && input.charCodeAt(i + 1) === 62) {
			selfClosing = true;
			return { tagName, tagEnd: i + 1, selfClosing, attrs };
		}
		if (isAttrSeparator(code)) {
			i += 1;
			continue;
		}

		// Handle stray quotes before attribute names (e.g. `<svg "onload=alert(1)>`)
		if (code === 34 || code === 39) {
			i += 1;
			continue;
		}

		const attrStart = i;
		while (i < len && isAttrNameChar(input.charCodeAt(i))) i += 1;
		if (i === attrStart) {
			i += 1;
			continue;
		}
		const attrName = input.slice(attrStart, i);

		while (i < len && input.charCodeAt(i) <= 0x20) i += 1;
		if (i < len && input.charCodeAt(i) === 61) {
			i += 1; // skip '='
			while (i < len && input.charCodeAt(i) <= 0x20) i += 1;
			if (i >= len) return null;

			const valFirst = input.charCodeAt(i);
			if (valFirst === 34 || valFirst === 39) {
				const quote = input[i] ?? '"';
				i += 1;
				const valStart = i;
				while (i < len && input[i] !== quote) i += 1;
				const rawValue = input.slice(valStart, i);
				if (i < len) i += 1; // skip closing quote
				attrs.push({
					name: attrName,
					rawValue,
					hasValue: true,
					quote,
					rawSlice: input.slice(attrStart, i),
				});
			} else {
				const valStart = i;
				while (i < len) {
					const c = input.charCodeAt(i);
					if (c <= 0x20 || c === 62) break;
					// Allow '/' inside unquoted URLs unless immediately followed by '>'
					if (c === 47 && i + 1 < len && input.charCodeAt(i + 1) === 62) break;
					i += 1;
				}
				const rawValue = input.slice(valStart, i);
				if (rawValue.includes("<")) return null;
				attrs.push({
					name: attrName,
					rawValue,
					hasValue: true,
					quote: "",
					rawSlice: input.slice(attrStart, i),
				});
			}
		} else {
			attrs.push({
				name: attrName,
				rawValue: "",
				hasValue: false,
				quote: "",
				rawSlice: input.slice(attrStart, i),
			});
		}
	}

	return null;
}

function findClosingTagEnd(input: string, fromIndex: number, lowerTagName: string): number {
	const len = input.length;
	let pos = fromIndex;
	while (pos < len) {
		const idx = input.indexOf("</", pos);
		if (idx === -1) return -1;
		let i = idx + 2;
		const nameStart = i;
		while (i < len && isTagNameChar(input.charCodeAt(i))) i += 1;
		const found = input.slice(nameStart, i).toLowerCase();
		if (found === lowerTagName) {
			while (i < len && input.charCodeAt(i) <= 0x20) i += 1;
			if (i < len && input.charCodeAt(i) === 62) {
				return i + 1;
			}
			// Handle malformed closing tag like `</script foo>`
			const gt = input.indexOf(">", i);
			return gt === -1 ? len : gt + 1;
		}
		pos = idx + 2;
	}
	return -1;
}

function sanitizeOpeningTag(
	input: string,
	ltIndex: number,
	parsed: ParsedOpeningTag,
	mode: "html" | "svg",
): string {
	const lowerTag = parsed.tagName.toLowerCase();
	let modified = false;
	const keptAttrs: string[] = [];

	for (const attr of parsed.attrs) {
		const lowerAttr = stripControlAndWhitespace(attr.name).toLowerCase();
		if (!lowerAttr) {
			modified = true;
			continue;
		}
		if (lowerAttr.startsWith("on") || lowerAttr === "srcdoc") {
			modified = true;
			continue;
		}
		if (lowerAttr === "style") {
			const cleanStyle = sanitizeInlineStyleValue(attr.rawValue);
			if (cleanStyle.changed) {
				modified = true;
				const escapedQuoteVal = cleanStyle.value.replace(/"/g, "&quot;");
				keptAttrs.push(`style="${escapedQuoteVal}"`);
			} else {
				keptAttrs.push(attr.rawSlice);
			}
			continue;
		}
		if (lowerAttr === "srcset") {
			if (isDangerousSrcset(attr.rawValue)) {
				modified = true;
				continue;
			}
			keptAttrs.push(attr.rawSlice);
			continue;
		}
		if (URI_ATTRS.has(lowerAttr)) {
			const decodedCompact = stripControlAndWhitespace(decodeHtmlEntities(attr.rawValue));
			const isExternalUseHref =
				mode === "svg" &&
				lowerTag === "use" &&
				(lowerAttr === "href" || lowerAttr === "xlink:href") &&
				decodedCompact.length > 0 &&
				!decodedCompact.startsWith("#");
			if (isExternalUseHref || isDangerousPrintUri(attr.rawValue)) {
				modified = true;
				continue;
			}
			keptAttrs.push(attr.rawSlice);
			continue;
		}
		keptAttrs.push(attr.rawSlice);
	}

	if (!modified) {
		return input.slice(ltIndex, parsed.tagEnd + 1);
	}
	const attrsStr = keptAttrs.length > 0 ? ` ${keptAttrs.join(" ")}` : "";
	return `<${parsed.tagName}${attrsStr}${parsed.selfClosing ? "/>" : ">"}`;
}

function sanitizeMarkupOnce(input: string, mode: "html" | "svg"): string {
	const len = input.length;
	let out = "";
	let i = 0;

	while (i < len) {
		const lt = input.indexOf("<", i);
		if (lt === -1) {
			out += input.slice(i);
			break;
		}
		out += input.slice(i, lt);

		// HTML comment: drop completely to remove conditional comments & parser smuggling
		if (input.startsWith("<!--", lt)) {
			const endComment = input.indexOf("-->", lt + 4);
			i = endComment === -1 ? len : endComment + 3;
			continue;
		}

		// Preserve <!DOCTYPE html> in HTML mode only
		if (mode === "html" && /^<!doctype\s+html\b[^>]*>/i.test(input.slice(lt, lt + 64))) {
			const gt = input.indexOf(">", lt);
			if (gt === -1) {
				i = len;
				break;
			}
			out += input.slice(lt, gt + 1);
			i = gt + 1;
			continue;
		}

		// Drop processing instructions & CDATA / declaration blocks
		if (lt + 1 < len && (input[lt + 1] === "?" || input[lt + 1] === "!")) {
			const gt = input.indexOf(">", lt);
			i = gt === -1 ? len : gt + 1;
			continue;
		}

		// Closing tag
		if (lt + 1 < len && input[lt + 1] === "/") {
			let j = lt + 2;
			const nameStart = j;
			while (j < len && isTagNameChar(input.charCodeAt(j))) j += 1;
			const closeName = input.slice(nameStart, j).toLowerCase();
			const gt = input.indexOf(">", j);
			const nextPos = gt === -1 ? len : gt + 1;
			if (!closeName || DANGEROUS_CONTAINER_TAGS.has(closeName) || DANGEROUS_VOID_TAGS.has(closeName) || (mode === "svg" && closeName === "meta")) {
				i = nextPos;
				continue;
			}
			out += input.slice(lt, nextPos);
			i = nextPos;
			continue;
		}

		const parsed = parseOpeningTag(input, lt);
		if (!parsed) {
			// Unclosed dangerous tag prefix (e.g. `<script>alert(1)` without `>` or `<svg onload=1`)
			const tailMatch = input.slice(lt + 1, lt + 32).match(/^([a-zA-Z][a-zA-Z0-9:-]*)/);
			const tailTag = tailMatch?.[1]?.toLowerCase() ?? "";
			if (tailTag && (DANGEROUS_CONTAINER_TAGS.has(tailTag) || DANGEROUS_VOID_TAGS.has(tailTag) || tailTag === "style" || tailTag === "meta")) {
				i = len;
				break;
			}
			out += "<";
			i = lt + 1;
			continue;
		}

		const lowerTag = parsed.tagName.toLowerCase();

		if (DANGEROUS_VOID_TAGS.has(lowerTag)) {
			i = parsed.tagEnd + 1;
			continue;
		}

		if (lowerTag === "meta") {
			if (mode === "svg") {
				i = parsed.tagEnd + 1;
				continue;
			}
			const hasHttpEquiv = parsed.attrs.some((a) => stripControlAndWhitespace(a.name).toLowerCase() === "http-equiv");
			const hasCharsetOnly =
				parsed.attrs.length === 1 &&
				stripControlAndWhitespace(parsed.attrs[0]?.name ?? "").toLowerCase() === "charset";
			if (hasHttpEquiv || !hasCharsetOnly) {
				i = parsed.tagEnd + 1;
				continue;
			}
			out += input.slice(lt, parsed.tagEnd + 1);
			i = parsed.tagEnd + 1;
			continue;
		}

		if (DANGEROUS_CONTAINER_TAGS.has(lowerTag)) {
			if (parsed.selfClosing) {
				i = parsed.tagEnd + 1;
				continue;
			}
			const closeEnd = findClosingTagEnd(input, parsed.tagEnd + 1, lowerTag);
			i = closeEnd === -1 ? len : closeEnd;
			continue;
		}

		if (lowerTag === "style") {
			if (parsed.selfClosing) {
				i = parsed.tagEnd + 1;
				continue;
			}
			const styleOpenEnd = parsed.tagEnd + 1;
			const closeIdx = (() => {
				let pos = styleOpenEnd;
				while (pos < len) {
					const idx = input.indexOf("</", pos);
					if (idx === -1) return -1;
					let j = idx + 2;
					const ns = j;
					while (j < len && isTagNameChar(input.charCodeAt(j))) j += 1;
					if (input.slice(ns, j).toLowerCase() === "style") {
						return idx;
					}
					pos = idx + 2;
				}
				return -1;
			})();
			if (closeIdx === -1) {
				i = len;
				break;
			}
			const closeEnd = findClosingTagEnd(input, closeIdx, "style");
			const rawCss = input.slice(styleOpenEnd, closeIdx);
			let safeCss = sanitizePrintCssText(rawCss);
			if (mode === "svg" && safeCss.includes("<")) {
				// Prevent SVG XML parser from interpreting `<script>` (or its body) inside `<style>`
				safeCss = sanitizeMarkupFixedPoint(safeCss, "svg").replace(/<[^>]*>/g, "");
			}
			const safeOpenTag = sanitizeOpeningTag(input, lt, parsed, mode);
			out += `${safeOpenTag}${safeCss}</style>`;
			i = closeEnd === -1 ? len : closeEnd;
			continue;
		}

		out += sanitizeOpeningTag(input, lt, parsed, mode);
		i = parsed.tagEnd + 1;
	}

	return out;
}

function sanitizeMarkupFixedPoint(raw: string, mode: "html" | "svg"): string {
	let current = raw;
	for (let pass = 0; pass < MAX_FIXED_POINT_PASSES; pass += 1) {
		const next = sanitizeMarkupOnce(current, mode);
		if (next === current) {
			return next;
		}
		current = next;
	}
	// Fail closed if markup fails to converge after MAX_FIXED_POINT_PASSES
	return "";
}

/**
 * Санитизация векторного SVG (подписи, QR-коды, штрихкоды, штампы) перед вставкой в DOM/HTML.
 * Удаляет скрипты, foreignObject, iframe/object/embed/animate/set/handler/feImage/link/meta/form,
 * любые on*= обработчики, опасные URI (`javascript:`, `vbscript:`, `data:text/html`, `data:image/svg+xml`)
 * и опасный CSS (`@import`, `expression()`, `-moz-binding`, `behavior`, опасные `url(...)`),
 * сохраняя валидные QR-матрицы, штрихкоды, подписи и PNG data-URI до байта.
 */
export function sanitizeSignatureSvg(rawSvg: string): string {
	const trimmed = String(rawSvg ?? "").trim();
	if (!/^<svg[\s/>]/i.test(trimmed)) return "";
	const sanitized = sanitizeMarkupFixedPoint(trimmed, "svg").trim();
	if (!/^<svg[\s/>]/i.test(sanitized)) return "";
	return sanitized;
}

/**
 * Санитизация печатного HTML (превью А4/А5, памятки, штампы ЭП, медкарта, спулер печати).
 * Сохраняет безопасную разметку, таблицы, `<meta charset>`, `@media print` стили и встроенные SVG,
 * удаляя все исполняемые теги, обработчики событий, опасные URI (с учётом HTML-сущностей) и опасный CSS.
 */
export function sanitizePrintHtml(rawHtml: string): string {
	const source = String(rawHtml ?? "");
	if (!source) return "";
	return sanitizeMarkupFixedPoint(source, "html");
}
