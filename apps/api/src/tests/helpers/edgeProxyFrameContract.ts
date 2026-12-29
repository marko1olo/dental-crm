import { readFile } from "node:fs/promises";
import path from "node:path";

export interface EdgeProxyFrameContractReport {
	readonly nginxHasRequireCorp: boolean;
	readonly nginxIndexBlock: string;
	readonly nginxHasEmbedLocation: boolean;
	readonly nginxEmbedBlock: string;
	readonly nginxHasPortalLocation: boolean;
	readonly nginxPortalBlock: string;
	readonly caddyDefaultHeadersBlock: string;
	readonly caddyEmbedHeadersBlock: string;
	readonly caddyDemoEmbedHeadersBlock: string;
	readonly caddyAppSiteBlock: string;
	readonly caddyPortalSiteBlock: string;
	readonly caddyDemoSiteBlock: string;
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

	return {
		nginxHasRequireCorp: nginxConf.includes('"require-corp"'),
		nginxIndexBlock: extractBraceBlock(nginxConf, "location = /index.html"),
		nginxHasEmbedLocation: nginxConf.includes("location ~ ^/embed(?:/|$)"),
		nginxEmbedBlock: extractBraceBlock(nginxConf, "location @embed_spa"),
		nginxHasPortalLocation: nginxConf.includes(
			"location ~ ^/(?:p|portal|booking|consent-sign|tgapp)(?:/|$)",
		),
		nginxPortalBlock: extractBraceBlock(nginxConf, "location @portal_spa"),
		caddyDefaultHeadersBlock: extractBraceBlock(caddyfile, "(dente_security_headers)"),
		caddyEmbedHeadersBlock: extractBraceBlock(caddyfile, "(dente_embed_security_headers)"),
		caddyDemoEmbedHeadersBlock: extractBraceBlock(
			caddyfile,
			"(dente_demo_embed_security_headers)",
		),
		caddyAppSiteBlock: extractBraceBlock(caddyfile, "app.dentecrm.ru {"),
		caddyPortalSiteBlock: extractBraceBlock(caddyfile, "portal.dentecrm.ru {"),
		caddyDemoSiteBlock: extractBraceBlock(caddyfile, "demo.dentecrm.ru {"),
	};
}
