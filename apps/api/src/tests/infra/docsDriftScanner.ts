import fs from "node:fs";
import path from "node:path";

export interface DocsDriftIssue {
	readonly kind:
		| "ddl_head_missing"
		| "ddl_metrics_mismatch"
		| "missing_script_ref"
		| "missing_web_path"
		| "missing_app_view"
		| "app_view_metrics_mismatch"
		| "missing_h_card"
		| "duplicate_h_card"
		| "broken_relative_link"
		| "missing_doc_file"
		| "invalid_marker";
	readonly file: string;
	readonly detail: string;
}

export interface LiveRepoFacts {
	readonly ddlTopFiles: string[];
	readonly ddlMaxNumber: string | null;
	readonly ddlMaxFile: string | null;
	readonly schemaFileCount: number;
	readonly pgTableCount: number;
	readonly pgEnumCount: number;
	readonly appViews: string[];
	readonly primaryWorkspaceViews: string[];
}

export interface DocsDriftReport {
	readonly facts: LiveRepoFacts;
	readonly issues: DocsDriftIssue[];
	readonly checkedScriptRefs: number;
	readonly checkedWebRefs: number;
	readonly checkedRelativeLinks: number;
	readonly hCardIds: string[];
}

function walkFiles(dir: string, predicate: (absPath: string) => boolean, acc: string[] = []): string[] {
	if (!fs.existsSync(dir)) return acc;
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const abs = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			walkFiles(abs, predicate, acc);
		} else if (predicate(abs)) {
			acc.push(abs);
		}
	}
	return acc;
}

function readUtf8IfExists(absPath: string): string | null {
	if (!fs.existsSync(absPath)) return null;
	return fs.readFileSync(absPath, "utf8");
}

function parseMetricsMarker(content: string): Record<string, string> | null {
	const match = /<!--\s*DOCS_DRIFT_METRICS:\s*([^>]+?)\s*-->/.exec(content);
	if (!match?.[1]) return null;
	const pairs: Record<string, string> = {};
	for (const token of match[1].trim().split(/\s+/)) {
		const eqIdx = token.indexOf("=");
		if (eqIdx <= 0) continue;
		pairs[token.slice(0, eqIdx)] = token.slice(eqIdx + 1);
	}
	return pairs;
}

export function collectLiveRepoFacts(repoRoot: string): LiveRepoFacts {
	const drizzleDir = path.join(repoRoot, "apps", "api", "drizzle");
	const ddlTopFiles = fs.existsSync(drizzleDir)
		? fs
				.readdirSync(drizzleDir)
				.filter((name) => /^\d{4}_.+\.sql$/.test(name))
				.sort()
		: [];
	const ddlMaxFile = ddlTopFiles.length > 0 ? (ddlTopFiles[ddlTopFiles.length - 1] ?? null) : null;
	const ddlMaxNumber = ddlMaxFile ? ddlMaxFile.slice(0, 4) : null;

	const schemaDir = path.join(repoRoot, "apps", "api", "src", "db", "schema");
	const schemaFiles = walkFiles(
		schemaDir,
		(abs) => abs.endsWith(".ts") && !abs.endsWith(".test.ts"),
	);
	let pgTableCount = 0;
	let pgEnumCount = 0;
	for (const abs of schemaFiles) {
		const text = fs.readFileSync(abs, "utf8");
		pgTableCount += (text.match(/\bpgTable\s*\(/g) ?? []).length;
		pgEnumCount += (text.match(/\bpgEnum\s*\(/g) ?? []).length;
	}

	const routeUtilsText = readUtf8IfExists(
		path.join(repoRoot, "apps", "web", "src", "utils", "routeUtils.ts"),
	);
	const appViews: string[] = [];
	if (routeUtilsText) {
		const block = /export\s+const\s+appViews\s*=\s*\[([\s\S]*?)\]\s*as\s+const/.exec(routeUtilsText);
		if (block?.[1]) {
			for (const m of block[1].matchAll(/"([a-z0-9_]+)"/g)) {
				if (m[1]) appViews.push(m[1]);
			}
		}
	}

	const workspaceRoutesText = readUtf8IfExists(
		path.join(repoRoot, "packages", "shared", "src", "navigation", "workspaceRoutes.ts"),
	);
	const primaryWorkspaceViews: string[] = [];
	if (workspaceRoutesText) {
		const block = /export\s+type\s+PrimaryWorkspaceView\s*=([\s\S]*?);/.exec(workspaceRoutesText);
		if (block?.[1]) {
			for (const m of block[1].matchAll(/\|\s*"([a-z0-9_]+)"/g)) {
				if (m[1]) primaryWorkspaceViews.push(m[1]);
			}
		}
	}

	return {
		ddlTopFiles,
		ddlMaxNumber,
		ddlMaxFile,
		schemaFileCount: schemaFiles.length,
		pgTableCount,
		pgEnumCount,
		appViews,
		primaryWorkspaceViews,
	};
}

function extractScriptRefs(content: string): string[] {
	const refs = new Set<string>();
	for (const match of content.matchAll(/scripts\/((?:check|audit)-[a-z0-9_-]+\.mjs)/g)) {
		if (match[1]) refs.add(`scripts/${match[1]}`);
	}
	return [...refs].sort();
}

function extractWebSourceRefs(content: string): string[] {
	const refs = new Set<string>();
	const patterns = [
		/file:\/\/\/[A-Za-z]:\/[^)#\s]+\/(apps\/web\/src\/[^)#\s"'`]+\.(?:tsx|ts))(?![A-Za-z0-9_])/g,
		/(?<![A-Za-z0-9_/])(apps\/web\/src\/[A-Za-z0-9_./-]+\.(?:tsx|ts))(?![A-Za-z0-9_])/g,
	];
	for (const pattern of patterns) {
		for (const match of content.matchAll(pattern)) {
			const candidate = match[1];
			if (!candidate || candidate.includes("*") || candidate.includes("...")) continue;
			refs.add(candidate);
		}
	}
	return [...refs].sort();
}

function extractRelativeMarkdownLinks(content: string): string[] {
	const links = new Set<string>();
	for (const match of content.matchAll(/\]\((\.\.?\/[^)#\s]+)(?:#[^)]+)?\)/g)) {
		const rel = match[1];
		if (!rel || rel.includes("*")) continue;
		links.add(rel);
	}
	return [...links].sort();
}

function extractCardHeadings(content: string): string[] {
	const ids: string[] = [];
	for (const match of content.matchAll(/^##\s+(?:✅\s+SUPERSEDED[^\n]*?\b)?(H-\d+)\b/gm)) {
		if (match[1]) ids.push(match[1]);
	}
	return ids;
}

export function scanDocsDrift(
	repoRoot: string,
	options?: {
		readonly requiredHCards?: readonly string[] | undefined;
	},
): DocsDriftReport {
	const facts = collectLiveRepoFacts(repoRoot);
	const issues: DocsDriftIssue[] = [];
	const requiredHCards = options?.requiredHCards ?? [
		"H-72",
		"H-73",
		"H-74",
		"H-75",
		"H-76",
		"H-77",
	];

	// 1. DATABASE.md checks
	const dbDocRel = ".agents/DATABASE.md";
	const dbDoc = readUtf8IfExists(path.join(repoRoot, dbDocRel));
	if (dbDoc === null) {
		issues.push({ kind: "missing_doc_file", file: dbDocRel, detail: "File not found" });
	} else {
		const marker = parseMetricsMarker(dbDoc);
		if (!marker) {
			issues.push({
				kind: "invalid_marker",
				file: dbDocRel,
				detail: "Missing DOCS_DRIFT_METRICS marker",
			});
		} else if (facts.ddlMaxNumber !== null) {
			if (marker.ddl_max !== facts.ddlMaxNumber) {
				issues.push({
					kind: "ddl_head_missing",
					file: dbDocRel,
					detail: `DOCS_DRIFT_METRICS ddl_max=${marker.ddl_max ?? "missing"} !== live ${facts.ddlMaxNumber} (${facts.ddlMaxFile ?? ""})`,
				});
			}
			const markerTop = Number(marker.ddl_top_sql);
			if (!Number.isFinite(markerTop) || markerTop !== facts.ddlTopFiles.length) {
				issues.push({
					kind: "ddl_metrics_mismatch",
					file: dbDocRel,
					detail: `DOCS_DRIFT_METRICS ddl_top_sql=${marker.ddl_top_sql ?? "missing"} !== live ${facts.ddlTopFiles.length}`,
				});
			}
			if (facts.schemaFileCount > 0) {
				const markerSchemaFiles = Number(marker.schema_files);
				if (
					!Number.isFinite(markerSchemaFiles) ||
					Math.abs(markerSchemaFiles - facts.schemaFileCount) > 2
				) {
					issues.push({
						kind: "ddl_metrics_mismatch",
						file: dbDocRel,
						detail: `DOCS_DRIFT_METRICS schema_files=${marker.schema_files ?? "missing"} !== live ${facts.schemaFileCount}`,
					});
				}
			}
			if (facts.pgTableCount > 0) {
				const markerTables = Number(marker.pg_tables);
				if (!Number.isFinite(markerTables) || Math.abs(markerTables - facts.pgTableCount) > 5) {
					issues.push({
						kind: "ddl_metrics_mismatch",
						file: dbDocRel,
						detail: `DOCS_DRIFT_METRICS pg_tables=${marker.pg_tables ?? "missing"} !== live ${facts.pgTableCount}`,
					});
				}
			}
		}
		if (facts.ddlMaxNumber && !dbDoc.includes(facts.ddlMaxNumber)) {
			issues.push({
				kind: "ddl_head_missing",
				file: dbDocRel,
				detail: `Max migration ordinal ${facts.ddlMaxNumber} is not mentioned in ${dbDocRel}`,
			});
		}
	}

	// 2. COMMANDS_AND_TESTS.md + API_ROUTES_CATALOG.md script refs
	let checkedScriptRefs = 0;
	for (const docRel of [".agents/COMMANDS_AND_TESTS.md", ".agents/API_ROUTES_CATALOG.md"]) {
		const content = readUtf8IfExists(path.join(repoRoot, docRel));
		if (content === null) {
			issues.push({ kind: "missing_doc_file", file: docRel, detail: "File not found" });
			continue;
		}
		for (const scriptRef of extractScriptRefs(content)) {
			checkedScriptRefs += 1;
			if (!fs.existsSync(path.join(repoRoot, scriptRef))) {
				issues.push({
					kind: "missing_script_ref",
					file: docRel,
					detail: `Referenced script does not exist on disk: ${scriptRef}`,
				});
			}
		}
	}

	// 3. FRONTEND_VIEWS_MAP.md web path refs & AppView coverage
	let checkedWebRefs = 0;
	const viewsDocRel = ".agents/FRONTEND_VIEWS_MAP.md";
	const viewsDoc = readUtf8IfExists(path.join(repoRoot, viewsDocRel));
	if (viewsDoc === null) {
		issues.push({ kind: "missing_doc_file", file: viewsDocRel, detail: "File not found" });
	} else {
		for (const webRef of extractWebSourceRefs(viewsDoc)) {
			checkedWebRefs += 1;
			if (!fs.existsSync(path.join(repoRoot, webRef))) {
				issues.push({
					kind: "missing_web_path",
					file: viewsDocRel,
					detail: `Referenced frontend path does not exist on disk: ${webRef}`,
				});
			}
		}
		for (const viewId of facts.appViews) {
			if (!viewsDoc.includes(`\`${viewId}\``)) {
				issues.push({
					kind: "missing_app_view",
					file: viewsDocRel,
					detail: `AppView "${viewId}" from routeUtils.ts is missing in ${viewsDocRel}`,
				});
			}
		}
		const viewsMarker = parseMetricsMarker(viewsDoc);
		if (facts.appViews.length > 0 && viewsMarker) {
			const markerViews = Number(viewsMarker.app_views);
			if (!Number.isFinite(markerViews) || markerViews !== facts.appViews.length) {
				issues.push({
					kind: "app_view_metrics_mismatch",
					file: viewsDocRel,
					detail: `DOCS_DRIFT_METRICS app_views=${viewsMarker.app_views ?? "missing"} !== live ${facts.appViews.length}`,
				});
			}
		}
	}

	// 4. 07B Hydrogen cards H-72..H-77 + relative links
	let checkedRelativeLinks = 0;
	const hCardIds: string[] = [];
	const cardsDocRel = ".agents/architecture/v2-horizon/07B_OMNI_OFFLINE_AND_MINES_HYDROGEN_CARDS.md";
	const cardsDocAbs = path.join(repoRoot, cardsDocRel);
	const cardsDoc = readUtf8IfExists(cardsDocAbs);
	if (cardsDoc === null) {
		issues.push({ kind: "missing_doc_file", file: cardsDocRel, detail: "File not found" });
	} else {
		const seen = new Set<string>();
		for (const cardId of extractCardHeadings(cardsDoc)) {
			hCardIds.push(cardId);
			if (seen.has(cardId)) {
				issues.push({
					kind: "duplicate_h_card",
					file: cardsDocRel,
					detail: `Duplicate card heading ${cardId}`,
				});
			}
			seen.add(cardId);
		}
		for (const requiredId of requiredHCards) {
			if (!seen.has(requiredId)) {
				issues.push({
					kind: "missing_h_card",
					file: cardsDocRel,
					detail: `Required card ${requiredId} heading is missing`,
				});
			}
		}
		const cardsDir = path.dirname(cardsDocAbs);
		for (const relLink of extractRelativeMarkdownLinks(cardsDoc)) {
			checkedRelativeLinks += 1;
			const resolved = path.resolve(cardsDir, relLink);
			if (!fs.existsSync(resolved)) {
				issues.push({
					kind: "broken_relative_link",
					file: cardsDocRel,
					detail: `Broken relative link: ${relLink}`,
				});
			}
		}
	}

	return {
		facts,
		issues,
		checkedScriptRefs,
		checkedWebRefs,
		checkedRelativeLinks,
		hCardIds,
	};
}
