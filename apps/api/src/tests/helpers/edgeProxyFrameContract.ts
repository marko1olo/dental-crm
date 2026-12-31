import { readFile } from "node:fs/promises";
import path from "node:path";

export interface CaddyHandlerBlock {
	readonly matcher: string;
	readonly body: string;
}

export interface EdgeProxyFrameContractReport {
	readonly nginxHasRequireCorp: boolean;
	readonly nginxIndexBlock: string;
	readonly nginxHasEmbedLocation: boolean;
	readonly nginxEmbedBlock: string;
	readonly nginxHasPortalLocation: boolean;
	readonly nginxPortalBlock: string;
	readonly nginxSseBlock: string;
	readonly nginxSseBeforeApi: boolean;
	readonly caddyDefaultHeadersBlock: string;
	readonly caddyEmbedHeadersBlock: string;
	readonly caddyDemoEmbedHeadersBlock: string;
	readonly caddyAppSiteBlock: string;
	readonly caddyAppHandlers: readonly CaddyHandlerBlock[];
	readonly caddyAppPortalPaths: readonly string[];
	readonly caddyPortalSiteBlock: string;
	readonly caddyDemoSiteBlock: string;
}

function parseCaddyHandlers(siteBlock: string): CaddyHandlerBlock[] {
	const handlers: CaddyHandlerBlock[] = [];
	let cursor = 0;
	while (cursor < siteBlock.length) {
		const matchIdx = siteBlock.indexOf("handle", cursor);
		if (matchIdx < 0) break;
		const lineEnd = siteBlock.indexOf("{", matchIdx);
		if (lineEnd < 0) break;
		const header = siteBlock.slice(matchIdx, lineEnd).trim();
		if (/^handle(?:\s|$)/.test(header)) {
			let depth = 0;
			let endIdx = lineEnd;
			for (let i = lineEnd; i < siteBlock.length; i += 1) {
				if (siteBlock[i] === "{") depth += 1;
				else if (siteBlock[i] === "}") {
					depth -= 1;
					if (depth === 0) {
						endIdx = i;
						break;
					}
				}
			}
			handlers.push({
				matcher: header,
				body: siteBlock.slice(lineEnd, endIdx + 1),
			});
			cursor = endIdx + 1;
		} else {
			cursor = lineEnd + 1;
		}
	}
	return handlers;
}

function extractBraceBlock(src: string, marker: string): string {
	const idx = src.indexOf(marker);
	if (idx < 0) {
		throw new Error(`Missing block marker: ${marker}`);
	}
	const openIdx = src.indexOf("{", idx);
	if (openIdx < 0) {
		throw new Error(`Missing opening brace for: ${marker}`);
	}
	let depth = 0;
	for (let i = openIdx; i < src.length; i += 1) {
		if (src[i] === "{") depth += 1;
		else if (src[i] === "}") {
			depth -= 1;
			if (depth === 0) return src.slice(openIdx, i + 1);
		}
	}
	throw new Error(`Unclosed block for: ${marker}`);
}

/**
 * Loads and parses nginx.conf and Caddyfile security header blocks for contract testing.
 * Mirrors deploySplitBrainContractScanner.ts (non-JS infrastructure config verification).
 */
export async function inspectEdgeProxyFrameContract(
	repoRoot: string,
): Promise<EdgeProxyFrameContractReport> {
	const [nginxConf, caddyfile] = await Promise.all([
		readFile(path.join(repoRoot, "apps/web/nginx.conf"), "utf8"),
		readFile(path.join(repoRoot, "deploy/rf-prod/Caddyfile"), "utf8"),
	]);

	const caddyAppSiteBlock = extractBraceBlock(caddyfile, "app.dentecrm.ru {");
	const portalMatcherLine = /@app_portal_paths\s+path\s+([^\n]+)/.exec(caddyAppSiteBlock)?.[1] ?? "";
	const sseMarker = "location ~ ^/api/(?:agent|speech|events/sse)(?:/|$)";
	const ssePos = nginxConf.indexOf(sseMarker);
	const apiPos = nginxConf.indexOf("location /api/ {");

	return {
		nginxHasRequireCorp: nginxConf.includes('"require-corp"'),
		nginxIndexBlock: extractBraceBlock(nginxConf, "location = /index.html"),
		nginxHasEmbedLocation: nginxConf.includes("location ~ ^/embed(?:/|$)"),
		nginxEmbedBlock: extractBraceBlock(nginxConf, "location @embed_spa"),
		nginxHasPortalLocation: nginxConf.includes(
			"location ~ ^/(?:p|portal|booking|consent-sign|tgapp)(?:/|$)",
		),
		nginxPortalBlock: extractBraceBlock(nginxConf, "location @portal_spa"),
		nginxSseBlock: extractBraceBlock(nginxConf, sseMarker),
		nginxSseBeforeApi: ssePos >= 0 && apiPos > ssePos,
		caddyDefaultHeadersBlock: extractBraceBlock(caddyfile, "(dente_security_headers)"),
		caddyEmbedHeadersBlock: extractBraceBlock(caddyfile, "(dente_embed_security_headers)"),
		caddyDemoEmbedHeadersBlock: extractBraceBlock(
			caddyfile,
			"(dente_demo_embed_security_headers)",
		),
		caddyAppSiteBlock,
		caddyAppHandlers: parseCaddyHandlers(caddyAppSiteBlock),
		caddyAppPortalPaths: portalMatcherLine.trim() ? portalMatcherLine.trim().split(/\s+/) : [],
		caddyPortalSiteBlock: extractBraceBlock(caddyfile, "portal.dentecrm.ru {"),
		caddyDemoSiteBlock: extractBraceBlock(caddyfile, "demo.dentecrm.ru {"),
	};
}
