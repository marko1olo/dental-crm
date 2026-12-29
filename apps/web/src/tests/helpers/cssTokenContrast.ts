/**
 * Shared parser & WCAG 2.1 contrast evaluator for live CSS token stylesheets.
 *
 * Parses `:root` and `:root[data-theme="..."]` blocks straight from `layers/01-tokens.css`,
 * resolves nested `var(...)` references, composites translucent `rgba(...)` backgrounds
 * over `--paper`, and computes exact WCAG 2.1 relative luminance and contrast ratios.
 */

export type Rgba = readonly [number, number, number, number];
export type TokenEntry = { readonly value: string; readonly line: number };
export type ParsedTokens = {
	readonly rootVars: Record<string, TokenEntry>;
	readonly themeVars: Record<string, Record<string, TokenEntry>>;
};

export const WCAG_AA_PAIRS: readonly (readonly [string, string])[] = [
	["--ink", "--paper"],
	["--ink", "--paper-soft"],
	["--ink", "--paper-strong"],
	["--ink-2", "--paper"],
	["--ink-2", "--paper-soft"],
	["--ink-2", "--paper-strong"],
	["--muted", "--paper"],
	["--muted", "--paper-soft"],
	["--primary-text", "--paper"],
	["--primary-text", "--paper-soft"],
	["--primary-text", "--teal-soft"],
	["--primary-text", "--teal-surface"],
	["--primary-fg", "--primary"],
	["--primary-fg", "--primary-hover"],
	["--on-teal", "--teal-fill"],
	["--on-teal", "--teal"],
	["--teal-text", "--teal-soft"],
	["--teal-2", "--elev"],
	["--ok-fg", "--ok-bg"],
	["--warn-fg", "--warn-bg"],
	["--bad-fg", "--bad-bg"],
	["--info-fg", "--info-bg"],
];

function stripCommentsPreservingLines(source: string): string {
	return source.replace(/\/\*[\s\S]*?\*\//g, (match) =>
		match.replace(/[^\n]/g, " "),
	);
}

function parseDeclarations(body: string, baseLine: number): Record<string, TokenEntry> {
	const map: Record<string, TokenEntry> = {};
	let offset = 0;
	for (const chunk of body.split(";")) {
		const colon = chunk.indexOf(":");
		if (colon >= 0) {
			const name = chunk.slice(0, colon).trim();
			const value = chunk.slice(colon + 1).trim();
			if (name.startsWith("--") && value.length > 0) {
				const line = baseLine + body.slice(0, offset + colon).split("\n").length - 1;
				map[name] = { value, line };
			}
		}
		offset += chunk.length + 1;
	}
	return map;
}

export function parseTokensCss(source: string): ParsedTokens {
	const clean = stripCommentsPreservingLines(source);
	const rootVars: Record<string, TokenEntry> = {};
	const themeVars: Record<string, Record<string, TokenEntry>> = {};

	for (const match of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		const selectorList = match[1]?.trim() ?? "";
		const body = match[2] ?? "";
		const matchIndex = match.index ?? 0;
		const baseLine = clean.slice(0, matchIndex + (match[1]?.length ?? 0) + 1).split("\n").length;
		const declarations = parseDeclarations(body, baseLine);

		for (const selector of selectorList.split(",").map((s) => s.trim())) {
			if (selector === ":root") {
				Object.assign(rootVars, declarations);
				continue;
			}
			const themeMatch = /^:root\[data-theme="([^"]+)"\]$/.exec(selector);
			const themeName = themeMatch?.[1];
			if (themeName) {
				themeVars[themeName] = { ...(themeVars[themeName] ?? {}), ...declarations };
			}
		}
	}

	return { rootVars, themeVars };
}

export function resolveToken(
	parsed: ParsedTokens,
	token: string,
	themeName: string | null,
	depth = 0,
): TokenEntry | null {
	if (depth > 8) return null;
	const entry =
		(themeName !== null ? parsed.themeVars[themeName]?.[token] : undefined) ??
		parsed.rootVars[token];
	if (!entry) return null;
	const varMatch = /^var\(\s*(--[\w-]+)(?:\s*,\s*([^)]+))?\s*\)$/.exec(entry.value);
	if (varMatch) {
		const targetToken = varMatch[1];
		const fallback = varMatch[2]?.trim();
		if (targetToken) {
			const resolved = resolveToken(parsed, targetToken, themeName, depth + 1);
			if (resolved) return resolved;
		}
		return fallback ? { value: fallback, line: entry.line } : null;
	}
	return entry;
}

export function parseColor(colorStr: string): Rgba {
	const trimmed = colorStr.trim();
	const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
	if (hexMatch?.[1]) {
		const digits =
			hexMatch[1].length === 3
				? [...hexMatch[1]].map((c) => c + c).join("")
				: hexMatch[1];
		return [
			Number.parseInt(digits.slice(0, 2), 16),
			Number.parseInt(digits.slice(2, 4), 16),
			Number.parseInt(digits.slice(4, 6), 16),
			1,
		];
	}
	const rgbMatch =
		/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/i.exec(
			trimmed,
		);
	if (rgbMatch) {
		return [
			Number(rgbMatch[1]),
			Number(rgbMatch[2]),
			Number(rgbMatch[3]),
			rgbMatch[4] === undefined ? 1 : Number(rgbMatch[4]),
		];
	}
	throw new Error(`Unsupported CSS color value in 01-tokens.css: "${colorStr}"`);
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function srgbToLinear(channel: number): number {
	const scaled = channel / 255;
	return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(rgba: Rgba): number {
	return (
		0.2126 * srgbToLinear(rgba[0]) +
		0.7152 * srgbToLinear(rgba[1]) +
		0.0722 * srgbToLinear(rgba[2])
	);
}

export function contrastRatio(fg: Rgba, bg: Rgba): number {
	const lum1 = relativeLuminance(fg);
	const lum2 = relativeLuminance(bg);
	return (Math.max(lum1, lum2) + 0.05) / (Math.min(lum1, lum2) + 0.05);
}

export function collectWcagFailures(
	parsed: ParsedTokens,
	themeName: string | null,
	pairs: readonly (readonly [string, string])[] = WCAG_AA_PAIRS,
	backdropTokens: readonly string[] = ["--paper"],
): string[] {
	const label = themeName ?? ":root";
	const backdrops = backdropTokens.map((backdropTok) => {
		const entry = resolveToken(parsed, backdropTok, themeName);
		if (!entry) {
			throw new Error(`Missing ${backdropTok} token for ${label}`);
		}
		return { name: backdropTok, color: parseColor(entry.value) };
	});

	const failures: string[] = [];
	for (const [fgTok, bgTok] of pairs) {
		const fgEntry = resolveToken(parsed, fgTok, themeName);
		const bgEntry = resolveToken(parsed, bgTok, themeName);
		if (!fgEntry) {
			throw new Error(`Missing foreground token ${fgTok} for ${label}`);
		}
		if (!bgEntry) {
			throw new Error(`Missing background token ${bgTok} for ${label}`);
		}

		const rawFg = parseColor(fgEntry.value);
		const rawBg = parseColor(bgEntry.value);
		if (rawBg[3] < 1) {
			for (const backdrop of backdrops) {
				const bg = alphaOver(rawBg, backdrop.color);
				const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
				const ratio = contrastRatio(fg, bg);
				if (ratio < 4.5) {
					const via = backdrops.length > 1 ? ` over ${backdrop.name}` : "";
					failures.push(
						`${label}: ${fgTok} (${fgEntry.value} L${fgEntry.line}) on ${bgTok} (${bgEntry.value} L${bgEntry.line})${via} = ${ratio.toFixed(2)}:1 < 4.5:1`,
					);
				}
			}
			continue;
		}
		const fg = rawFg[3] < 1 ? alphaOver(rawFg, rawBg) : rawFg;
		const ratio = contrastRatio(fg, rawBg);
		if (ratio < 4.5) {
			failures.push(
				`${label}: ${fgTok} (${fgEntry.value} L${fgEntry.line}) on ${bgTok} (${bgEntry.value} L${bgEntry.line}) = ${ratio.toFixed(2)}:1 < 4.5:1`,
			);
		}
	}
	return failures;
}
