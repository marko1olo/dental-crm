#!/usr/bin/env node
/**
 * .agents/skills/visual-audit-pipeline/scripts/inventoryAdhocCaptures.mjs
 *
 * Read-only инвентаризация одноразовых скриптов захвата в scratch/ и apps/web/.
 * Ничего не удаляет: формирует сводный реестр ADHOC_CAPTURE_INVENTORY.md
 * с доменом, заменой в едином конвейере и проверкой внешних ссылок (2FP).
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..", "..");
const DEFAULT_OUT = path.join(REPO_ROOT, ".agents", "skills", "visual-audit-pipeline", "references", "ADHOC_CAPTURE_INVENTORY.md");
const CAPTURE_NAME_RE = /^(?:capture|recapture|fast_capture|run_.*capture|test[-_].*capture|instant_capture|perfect_capture|self_contained_capture|slice\d+_.*capture|demo-modal-capture|diagnose_capture)/i;
const SCRIPT_EXT_RE = /\.(?:mjs|cjs|js|ts|py|sh|ps1)$/i;

const DOMAIN_RULES = [
	{ domain: "cbct_radiology", preset: "--screens 009,047,073", re: /cbct|mpr|xray|rvg|radiology|visiograph|opg|panoram|arch/i },
	{ domain: "odontogram", preset: "--screens 035,036,037,038,040,041,043", re: /odontogram|tooth|teeth|perio|endo|ortho|pediatric|chromascop/i },
	{ domain: "copilot_ai", preset: "--screens 049", re: /copilot|voice|speech|gemini|ai_|agent_tools/i },
	{ domain: "finance_cashbox", preset: "--screens 006,032,048,055,056,063", re: /cash|billing|finance|payroll|dms|loyalty|zreport|receipt|tax|accounting|payment/i },
	{ domain: "documents_consents", preset: "--screens 010,050,052,053,054,070", re: /doc|consent|prescription|warranty|ukep|form043|egisz|print/i },
	{ domain: "warehouse_sanpin", preset: "--screens 007,021,057", re: /warehouse|inventory|consumable|bom|sanpin|steril|autoclave/i },
	{ domain: "schedule_booking", preset: "--screens 002,033,060,061,080", re: /schedule|booking|waitlist|reminder|appointment/i },
	{ domain: "patients_emr", preset: "--screens 003,004,030,031,034,062", re: /patient|emr|emk|visit|diary|soap|anesthesia|bundle|hygiene|surgery|implant/i },
	{ domain: "lab_ztl", preset: "--screens 008,075", re: /lab|ztl/i },
	{ domain: "analytics_marketing", preset: "--screens 012,013,014", re: /analytic|marketing|lead|romi|cohort/i },
	{ domain: "communications_telephony", preset: "--screens 011,051,058", re: /telephon|softphone|comm|recall|telegram|whatsapp/i },
	{ domain: "settings_auth", preset: "--screens 015,016,017,018,019,020,071", re: /setting|catalog|pricelist|auth|onboarding|migration/i },
	{ domain: "design_buttons_4state", preset: "--preset core", re: /button|4state|4_state|4proof|all_4|clean_4|canonical|neon|mobile|pc_dark|pc_light|wave\d+|preview/i },
];

function classifyScript(name) {
	if (/preview/i.test(name)) {
		return { domain: "preview_obsolete", replacement: "Снос кандидата (песочница запрещена)" };
	}
	for (const rule of DOMAIN_RULES) {
		if (rule.re.test(name)) {
			return { domain: rule.domain, replacement: `qa:capture -- ${rule.preset}` };
		}
	}
	return { domain: "misc_one_off", replacement: "qa:capture -- --preset core" };
}

function collectSourceText(dir, out = []) {
	if (!existsSync(dir)) return out;
	for (const ent of readdirSync(dir, { withFileTypes: true })) {
		if (ent.name === "node_modules" || ent.name === "dist" || ent.name === ".git") continue;
		const full = path.join(dir, ent.name);
		if (ent.isDirectory()) collectSourceText(full, out);
		else if (/\.(?:mjs|cjs|js|ts|tsx|json|yml|yaml)$/i.test(ent.name)) {
			if (statSync(full).size < 2 * 1024 * 1024) out.push(full);
		}
	}
	return out;
}

export function buildAdhocCaptureInventory(repoRoot = REPO_ROOT) {
	const scratchDir = path.join(repoRoot, "scratch");
	const appsWebDir = path.join(repoRoot, "apps", "web");
	const candidates = [];

	if (existsSync(scratchDir)) {
		for (const name of readdirSync(scratchDir).sort()) {
			const full = path.join(scratchDir, name);
			if (!statSync(full).isFile()) continue;
			if (CAPTURE_NAME_RE.test(name) && (SCRIPT_EXT_RE.test(name) || /\.log$/i.test(name))) {
				candidates.push({ dir: "scratch", name, relPath: `scratch/${name}` });
			}
		}
	}
	if (existsSync(appsWebDir)) {
		for (const name of readdirSync(appsWebDir).sort()) {
			const full = path.join(appsWebDir, name);
			if (!statSync(full).isFile()) continue;
			if (/^(?:capture|debug).*?\.(?:mjs|cjs|js|ts)$/i.test(name)) {
				candidates.push({ dir: "apps/web", name, relPath: `apps/web/${name}` });
			}
		}
	}

	const scanFiles = [
		path.join(repoRoot, "package.json"),
		...collectSourceText(path.join(repoRoot, "scripts")),
		...collectSourceText(path.join(repoRoot, ".github")),
	].filter((p) => existsSync(p) && !/visual-audit-pipeline\.test\.mjs$/i.test(p));
	const corpus = scanFiles.map((p) => ({
		rel: path.relative(repoRoot, p).replaceAll("\\", "/"),
		content: readFileSync(p, "utf8"),
	}));

	const rows = candidates.map((c) => {
		const isLog = /\.log$/i.test(c.name);
		const cls = isLog
			? { domain: "stale_log", replacement: "Архив/удаление после проверки" }
			: classifyScript(c.name);
		const refs = corpus.filter((s) => s.content.includes(c.name)).map((s) => s.rel);
		return { ...c, ...cls, refCount: refs.length, refs: refs.slice(0, 3) };
	});

	const byDomain = new Map();
	for (const r of rows) {
		byDomain.set(r.domain, (byDomain.get(r.domain) || 0) + 1);
	}
	const referenced = rows.filter((r) => r.refCount > 0);
	const unreferenced = rows.filter((r) => r.refCount === 0);
	const previewCount = rows.filter((r) => r.domain === "preview_obsolete").length;

	const lines = [
		"# Инвентаризация одноразовых скриптов захвата",
		"",
		`Найдено файлов: ${rows.length} (из них \`scratch/\`: ${rows.filter((r) => r.dir === "scratch").length}, \`apps/web/\`: ${rows.filter((r) => r.dir === "apps/web").length}).`,
		`Без ссылок в \`package.json\`, \`scripts/\` и \`.github/\`: ${unreferenced.length}. Со ссылками: ${referenced.length}. Песочниц \`*preview*\`: ${previewCount}.`,
		"Файлы не удалялись: список служит картой замены на `npm run qa:capture` и `npm run qa:critic:*`.",
		"",
		"## Сводка по доменам",
		"",
		"| Домен | Кол-во | Единая замена |",
		"| --- | ---: | --- |",
		...[...byDomain.entries()]
			.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
			.map(([domain, count]) => {
				const sample = rows.find((r) => r.domain === domain)?.replacement || "qa:capture -- --preset core";
				return `| \`${domain}\` | ${count} | \`${sample}\` |`;
			}),
		"",
		"## Файлы со ссылками (перед сносом проверить вручную)",
		"",
		...(referenced.length === 0
			? ["Ссылок в `package.json`, `scripts/` и `.github/` нет."]
			: [
				"| Файл | Ссылки |",
				"| --- | --- |",
				...referenced.map((r) => `| \`${r.relPath}\` | ${r.refs.map((x) => `\`${x}\``).join(", ")} |`),
			]),
		"",
		"## Полный список кандидатов на архивацию",
		"",
		"| Файл | Домен | Замена | Ссылки |",
		"| --- | --- | --- | ---: |",
		...rows.map((r) => `| \`${r.relPath}\` | \`${r.domain}\` | \`${r.replacement}\` | ${r.refCount} |`),
		"",
	];

	return { rows, byDomain: Object.fromEntries(byDomain), referencedCount: referenced.length, unreferencedCount: unreferenced.length, markdown: lines.join("\n") };
}

function main() {
	const outArgIdx = process.argv.indexOf("--out");
	const outPath = outArgIdx >= 0 && process.argv[outArgIdx + 1]
		? path.resolve(process.argv[outArgIdx + 1])
		: DEFAULT_OUT;
	const inv = buildAdhocCaptureInventory(REPO_ROOT);
	mkdirSync(path.dirname(outPath), { recursive: true });
	writeFileSync(outPath, inv.markdown, "utf8");
	console.log(`Инвентаризация сохранена: ${outPath} (всего=${inv.rows.length}, без ссылок=${inv.unreferencedCount}, со ссылками=${inv.referencedCount})`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
	main();
}
