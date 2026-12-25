#!/usr/bin/env node
/**
 * DENTE CRM — External Foreign CDN & Tracker Zero-Dependency Gate (RKN/TSPU & 152-FZ Resilience).
 *
 * Scans apps/web/index.html, apps/web/dist/, and apps/website/dist/ (or custom paths) to guarantee
 * ZERO runtime references to foreign CDNs, trackers, analytics pixels, or video embeds:
 *   - fonts.googleapis.com / fonts.gstatic.com / fonts.bunny.net / ajax.googleapis.com
 *   - cloudflare.com / cdnjs.cloudflare.com / challenges.cloudflare.com
 *   - jsdelivr.net / cdn.jsdelivr.net / unpkg.com / polyfill.io / cdn.tailwindcss.com / bootstrapcdn.com
 *   - github.com / raw.githubusercontent.com / objects.githubusercontent.com / github.io
 *   - google-analytics.com / googletagmanager.com / doubleclick.net / connect.facebook.net
 *   - mc.yandex.ru / metrika.yandex.ru (blocked by default unless --allow-yandex-metrika)
 *   - hotjar.com / amplitude.com / mixpanel.com / intercom.io / youtube.com / youtu.be / vimeo.com
 *
 * Comments (HTML <!-- ... --> and JS/CSS /* ... * / & // ...) are stripped before scanning
 * so upstream OSS license attribution comments in vendored bundles do not cause false positives.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const YANDEX_METRIKA_HOSTS = [
	"mc.yandex.ru",
	"metrika.yandex.ru",
];

export const FORBIDDEN_EXTERNAL_CDN_HOSTS = [
	"fonts.googleapis.com",
	"fonts.gstatic.com",
	"fonts.bunny.net",
	"ajax.googleapis.com",
	"cdnjs.cloudflare.com",
	"challenges.cloudflare.com",
	"cloudflare.com",
	"cdn.jsdelivr.net",
	"jsdelivr.net",
	"unpkg.com",
	"raw.githubusercontent.com",
	"objects.githubusercontent.com",
	"github.com",
	"github.io",
	"cdn.tailwindcss.com",
	"bootstrapcdn.com",
	"polyfill.io",
	"ssl.google-analytics.com",
	"www.google-analytics.com",
	"google-analytics.com",
	"googletagmanager.com",
	"doubleclick.net",
	"connect.facebook.net",
	"hotjar.com",
	"amplitude.com",
	"mixpanel.com",
	"intercom.io",
	"youtube.com",
	"youtu.be",
	"vimeo.com",
	...YANDEX_METRIKA_HOSTS,
];

const SCANNABLE_EXTENSIONS = new Set([".html", ".htm", ".css", ".js", ".mjs", ".cjs", ".webmanifest", ".json", ".svg"]);

function escapeRegex(value) {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildForbiddenHostList(options = {}) {
	if (options.allowYandexMetrika === true) {
		const allowed = new Set(YANDEX_METRIKA_HOSTS);
		return FORBIDDEN_EXTERNAL_CDN_HOSTS.filter((host) => !allowed.has(host));
	}
	return FORBIDDEN_EXTERNAL_CDN_HOSTS;
}

function buildForbiddenCdnUrlRegex(hostList) {
	return new RegExp(
		`(?:https?:)?\\/\\/(?:[a-z0-9-]+\\.)*(?:${hostList.map(escapeRegex).join("|")})(?:[^"'\\s<>)]*)`,
		"gi",
	);
}

// Non-network static metadata identifiers inside vendored DICOM/medical standards (e.g. dcmjs TID 1500 SR)
const ALLOWED_STATIC_METADATA_CONTEXTS = [
	/CodingSchemeResponsibleOrganization\s*:\s*["']https:\/\/github\.com\/dcmjs-org\/dcmjs["']/i,
];

/**
 * Strips HTML comments while preserving exact line count so line numbers remain accurate.
 */
function stripHtmlCommentsPreserveLines(content) {
	return content.replace(/<!--[\s\S]*?-->/g, (match) => match.replace(/[^\n]/g, " "));
}

/**
 * Strips JS/CSS block and line comments without being derailed by regex literals containing quotes.
 * Preserves exact line count so reported file:line coordinates stay exact.
 */
function stripCodeCommentsPreserveLines(content) {
	// Strip /* ... */ block comments first, preserving newlines
	const withoutBlock = content.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "));
	// Strip line comments (// ...) only outside quotes or at start of line, plus JSDoc continuation lines (* ...)
	return withoutBlock
		.split(/\r?\n/)
		.map((line) => {
			const trimmed = line.trimStart();
			if (trimmed.startsWith("//") || trimmed.startsWith("*")) {
				return "";
			}
			// Remove trailing // comment when not part of http:// or https:// or quoted URL
			return line.replace(/(^|[^:"'\\])\/\/.*$/, "$1");
		})
		.join("\n");
}

function isAllowedStaticMetadataContext(lineText, matchIndex) {
	const windowStart = Math.max(0, matchIndex - 64);
	const windowEnd = Math.min(lineText.length, matchIndex + 96);
	const slice = lineText.slice(windowStart, windowEnd);
	return ALLOWED_STATIC_METADATA_CONTEXTS.some((re) => re.test(slice));
}

/**
 * Scans a single file's content for active foreign CDN references.
 */
export function scanHtmlOrAssetContent(content, filePath = "<inline>", options = {}) {
	const hostList = buildForbiddenHostList(options);
	const forbiddenUrlRe = buildForbiddenCdnUrlRegex(hostList);
	const ext = path.extname(filePath).toLowerCase();
	let sanitized = String(content);
	if (ext === ".html" || ext === ".htm" || ext === ".svg") {
		sanitized = stripHtmlCommentsPreserveLines(sanitized);
	} else if (ext === ".js" || ext === ".mjs" || ext === ".cjs" || ext === ".css") {
		sanitized = stripCodeCommentsPreserveLines(sanitized);
	}

	const violations = [];
	const lines = sanitized.split(/\r?\n/);
	for (let idx = 0; idx < lines.length; idx += 1) {
		const lineText = lines[idx];
		forbiddenUrlRe.lastIndex = 0;
		let match = forbiddenUrlRe.exec(lineText);
		while (match !== null) {
			if (isAllowedStaticMetadataContext(lineText, match.index)) {
				match = forbiddenUrlRe.exec(lineText);
				continue;
			}
			const rawHit = match[0].trim();
			const matchedHost = hostList.find((host) => rawHit.toLowerCase().includes(host)) ?? rawHit;
			const snippetStart = Math.max(0, match.index - 40);
			const snippetEnd = Math.min(lineText.length, match.index + rawHit.length + 40);
			violations.push({
				file: filePath,
				line: idx + 1,
				host: matchedHost,
				snippet: lineText.slice(snippetStart, snippetEnd).trim(),
			});
			match = forbiddenUrlRe.exec(lineText);
		}
	}
	return violations;
}

function collectFilesRecursive(targetPath, accumulator) {
	if (!fs.existsSync(targetPath)) {
		return;
	}
	const stat = fs.statSync(targetPath);
	if (stat.isFile()) {
		accumulator.push(targetPath);
		return;
	}
	if (!stat.isDirectory()) {
		return;
	}
	const entries = fs.readdirSync(targetPath, { withFileTypes: true });
	for (const entry of entries) {
		const fullPath = path.join(targetPath, entry.name);
		if (entry.isDirectory()) {
			collectFilesRecursive(fullPath, accumulator);
		} else if (entry.isFile()) {
			const ext = path.extname(entry.name).toLowerCase();
			if (SCANNABLE_EXTENSIONS.has(ext)) {
				accumulator.push(fullPath);
			}
		}
	}
}

/**
 * Scans an array of files and/or directories for forbidden external CDN URLs.
 */
export function scanTargetPaths(targetPaths, options = {}) {
	const files = [];
	for (const target of targetPaths) {
		collectFilesRecursive(path.resolve(target), files);
	}
	const violations = [];
	for (const filePath of files) {
		const content = fs.readFileSync(filePath, "utf8");
		const hits = scanHtmlOrAssetContent(content, filePath, options);
		for (const hit of hits) {
			violations.push(hit);
		}
	}
	return {
		ok: violations.length === 0,
		scannedFiles: files.length,
		violations,
	};
}

function runCli(argv) {
	const allowYandexMetrika = argv.includes("--allow-yandex-metrika");
	const pathArgs = argv.filter((arg) => arg !== "--allow-yandex-metrika");
	const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
	const defaultTargets = [
		path.join(repoRoot, "apps", "web", "index.html"),
		path.join(repoRoot, "apps", "web", "dist"),
		path.join(repoRoot, "apps", "website", "dist"),
	].filter((p) => fs.existsSync(p));

	const targets = pathArgs.length > 0 ? pathArgs.map((arg) => path.resolve(arg)) : defaultTargets;
	if (targets.length === 0) {
		process.stderr.write("FAIL: no scan targets found (pass paths or build apps/web/dist / apps/website/dist first)\n");
		process.exit(1);
	}

	const report = scanTargetPaths(targets, { allowYandexMetrika });
	if (!report.ok) {
		process.stderr.write(
			`FAIL: detected ${report.violations.length} forbidden external CDN/tracker reference(s) across ${report.scannedFiles} file(s):\n`,
		);
		for (const hit of report.violations) {
			process.stderr.write(`  - ${hit.file}:${hit.line} [${hit.host}] ${hit.snippet}\n`);
		}
		process.exit(1);
	}

	process.stdout.write(
		`PASS: 0 external foreign CDN/tracker references found across ${report.scannedFiles} scanned file(s).\n`,
	);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	runCli(process.argv.slice(2));
}
