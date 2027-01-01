import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { build } from "vite";
import { z } from "zod";
import { COMPETITOR_MIGRATIONS } from "../src/data/competitorMigrations";
import { COMPETITOR_COMPARISONS } from "../src/data/competitorPricingAtlas";
import { LEGAL_DOCUMENTS } from "../src/data/legalDocuments";
import { CASE_STUDIES, FEATURE_PAGES, SUITABLE_ROLES } from "../src/data/siteCatalog";
import { BaseLayout } from "../src/layouts/BaseLayout";
import { auditWebsiteBuiltCss, scanWebsiteHtmlForCspViolations } from "../src/shell/cspAudit";
import {
	VariantAPage,
	VariantBPage,
	VariantCPage,
	VariantDPage,
} from "../src/pages/AbVariantPages";
import { CompetitorComparisonPage } from "../src/pages/CompetitorComparisonPage";
import { DownloadPage } from "../src/pages/DownloadPage";
import { HomePage } from "../src/pages/HomePage";
import { LegalDocumentPage } from "../src/pages/LegalDocumentPage";
import {
	CaseStudyView,
	CompetitorMigrationView,
	FeatureView,
	SuitableRoleView,
} from "../src/pages/SeoClusterPages";
import {
	ChangelogPage,
	DemoPage,
	PartnerPage,
	TariffsPage,
	TrustPage,
} from "../src/pages/TariffsAndDemoPages";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const DIST_DIR = path.resolve(ROOT_DIR, "dist");

const ManifestEntrySchema = z.object({
	file: z.string(),
	css: z.array(z.string()).optional(),
});
const ViteManifestSchema = z.record(z.string(), ManifestEntrySchema);

interface RouteSpec {
	readonly routePath: string;
	readonly canonicalPath?: string | undefined;
	readonly robotsMeta?: string | undefined;
	readonly includeInSitemap?: boolean | undefined;
	readonly title: string;
	readonly description: string;
	readonly needsIslands: boolean;
	readonly jsonLd?: Record<string, unknown> | undefined;
	readonly element: React.ReactElement;
}

function collectHtmlFiles(dir: string, acc: string[]): void {
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			collectHtmlFiles(fullPath, acc);
		} else if (entry.isFile() && entry.name.toLowerCase().endsWith(".html")) {
			acc.push(fullPath);
		}
	}
}

function writeHashedShellScript(): string {
	const shellSrcPath = path.resolve(ROOT_DIR, "src", "shell", "siteShell.js");
	const shellSource = fs.readFileSync(shellSrcPath, "utf8");
	const hash = createHash("sha256").update(shellSource, "utf8").digest("hex").slice(0, 10);
	const fileName = `site-shell-${hash}.js`;
	const assetsDir = path.join(DIST_DIR, "assets");
	fs.mkdirSync(assetsDir, { recursive: true });
	fs.writeFileSync(path.join(assetsDir, fileName), shellSource, "utf8");
	return `/assets/${fileName}`;
}

function assertDistCspCompliance(requiredShellJsHref: string): number {
	const htmlFiles: string[] = [];
	collectHtmlFiles(DIST_DIR, htmlFiles);
	if (htmlFiles.length === 0) {
		throw new Error(`В ${DIST_DIR} не найдено ни одного HTML-файла для проверки CSP`);
	}
	const distPrefix = `${path.resolve(DIST_DIR)}${path.sep}`;
	for (const htmlFile of htmlFiles) {
		const relPath = path.relative(DIST_DIR, htmlFile).replace(/\\/g, "/");
		const html = fs.readFileSync(htmlFile, "utf8");
		const result = scanWebsiteHtmlForCspViolations(html, relPath);
		if (result.violations.length > 0) {
			const formatted = result.violations
				.map((v) => `${v.file} [${v.kind}] ${v.detail}`)
				.join("\n  - ");
			throw new Error(`Нарушение CSP script-src 'self':\n  - ${formatted}`);
		}
		if (!result.scriptSrcs.includes(requiredShellJsHref)) {
			throw new Error(`Страница ${relPath} не подключает ${requiredShellJsHref}`);
		}
		for (const src of result.scriptSrcs) {
			const resolved = path.resolve(DIST_DIR, src.replace(/^\/+/, ""));
			if (!resolved.startsWith(distPrefix) || !fs.existsSync(resolved) || fs.statSync(resolved).size === 0) {
				throw new Error(`Страница ${relPath} ссылается на отсутствующий или пустой скрипт ${src}`);
			}
		}
	}
	return htmlFiles.length;
}

function writePage(
	spec: RouteSpec,
	cssHref: string,
	shellJsHref: string,
	islandsJsHref: string,
): void {
	const html =
		"<!doctype html>" +
		renderToStaticMarkup(
			<BaseLayout
				title={spec.title}
				description={spec.description}
				canonicalPath={spec.canonicalPath ?? spec.routePath}
				robotsMeta={spec.robotsMeta}
				cssHref={cssHref}
				shellJsHref={shellJsHref}
				islandsJsHref={spec.needsIslands ? islandsJsHref : undefined}
				currentPath={spec.routePath}
				jsonLd={spec.jsonLd}
			>
				{spec.element}
			</BaseLayout>,
		);

	if (spec.routePath === "/") {
		fs.mkdirSync(DIST_DIR, { recursive: true });
		fs.writeFileSync(path.join(DIST_DIR, "index.html"), html, "utf8");
		return;
	}

	const cleanRoute = spec.routePath.replace(/^\//, "");
	const outDir = path.join(DIST_DIR, cleanRoute);
	fs.mkdirSync(outDir, { recursive: true });
	fs.writeFileSync(path.join(outDir, "index.html"), html, "utf8");
	fs.writeFileSync(path.join(DIST_DIR, `${cleanRoute}.html`), html, "utf8");
}

async function runBuild(): Promise<void> {
	fs.rmSync(DIST_DIR, { recursive: true, force: true });

	await build({
		configFile: path.resolve(ROOT_DIR, "vite.config.ts"),
		logLevel: "warn",
	});

	const manifestPath = path.join(DIST_DIR, ".vite", "manifest.json");
	const rawManifest: unknown = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
	const parsedManifest = ViteManifestSchema.safeParse(rawManifest);
	if (!parsedManifest.success) {
		throw new Error(`Некорректный Vite manifest: ${parsedManifest.error.message}`);
	}

	const manifest = parsedManifest.data;
	const cssEntry = manifest["src/styles/website.css"] ?? manifest["style.css"];
	const islandsEntry = manifest["src/islands/hydrateIslands.tsx"];

	if (!cssEntry || !islandsEntry) {
		throw new Error(
			`Отсутствуют обязательные ассеты в manifest.json: ${Object.keys(manifest).join(", ")}`,
		);
	}

	const cssHref = `/${cssEntry.file}`;
	const shellJsHref = writeHashedShellScript();
	const publicAssetPaths = [
		"favicon.svg",
		"site.webmanifest",
		"og-preview.svg",
		"og-preview.png",
		"showcase/chairside-odontogram.webp",
		"showcase/chairside-odontogram-dark.webp",
		"showcase/cbct-mpr-studio.webp",
		"showcase/cbct-panoramic.webp",
		"showcase/treatment-plans.webp",
		"showcase/cashbox-checkout.webp",
		"showcase/schedule-grid.webp",
		"showcase/patient-portal-dark.webp",
	];
	for (const relAsset of publicAssetPaths) {
		const dstAsset = path.join(DIST_DIR, relAsset);
		if (!fs.existsSync(dstAsset) || fs.statSync(dstAsset).size === 0) {
			throw new Error(`Отсутствует или пуст статический файл в dist/: ${relAsset}`);
		}
		if (relAsset.endsWith(".webp")) {
			const sz = fs.statSync(dstAsset).size;
			if (sz <= 5 * 1024 || sz > 180 * 1024) {
				throw new Error(`WebP-ассет ${relAsset} вне бюджета (5..180 KB): ${(sz / 1024).toFixed(1)} KB`);
			}
		}
	}
	const ogPngBuf = fs.readFileSync(path.join(DIST_DIR, "og-preview.png"));
	const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	if (ogPngBuf.byteLength < 24 || !ogPngBuf.subarray(0, 8).equals(pngSig)) {
		throw new Error("og-preview.png не является валидным PNG-файлом");
	}
	const ogWidth = ogPngBuf.readUInt32BE(16);
	const ogHeight = ogPngBuf.readUInt32BE(20);
	if (ogWidth !== 1200 || ogHeight !== 630) {
		throw new Error(`og-preview.png должен быть 1200x630, получено ${ogWidth}x${ogHeight}`);
	}
	const islandsJsHref = `/${islandsEntry.file}`;

	// Проверяем бюджет размера WheelerHeroIsland <= 38 КБ gzip
	const wheelerEntry = Object.entries(manifest).find(([key]) =>
		key.includes("WheelerHeroIsland"),
	);
	if (wheelerEntry) {
		const chunkPath = path.join(DIST_DIR, wheelerEntry[1].file);
		const gzBytes = gzipSync(fs.readFileSync(chunkPath)).byteLength;
		const gzKb = (gzBytes / 1024).toFixed(2);
		process.stdout.write(`[website-ssg] WheelerHeroIsland chunk: ${gzKb} KB gzip\n`);
		if (gzBytes > 38 * 1024) {
			throw new Error(`WheelerHeroIsland превысил бюджет 38 KB gzip (${gzKb} KB)`);
		}
	}

	const routes: RouteSpec[] = [
		{
			routePath: "/",
			title: "DENTE CRM — карта, 3D КЛКТ и касса для стоматологии без доплат",
			description:
				"Стоматологическая CRM от 1 кресла до сети: норма уже в карте, 2.5D-формула, встроенный КЛКТ, сметы в трёх вариантах, касса, зарплата врачей и работа без интернета.",
			needsIslands: true,
			jsonLd: {
				"@context": "https://schema.org",
				"@type": "SoftwareApplication",
				name: "DENTE CRM",
				applicationCategory: "BusinessApplication",
				operatingSystem: "Windows, macOS, Web, iOS, Android",
				offers: {
					"@type": "Offer",
					price: "0",
					priceCurrency: "RUB",
				},
			},
			element: <HomePage />,
		},
		{
			routePath: "/solo",
			title: "DENTE для частного кабинета (1–3 кресла) — приём, карта и смета без лишних экранов",
			description:
				"Режим для соло-врача без обязательного администратора и ассистента: 2.5D зубная формула, голосовой ввод карты, 3 варианта сметы и работа без интернета.",
			needsIslands: true,
			element: <VariantBPage />,
		},
		{
			routePath: "/pereezd",
			title: "Переезд с IDENT, DentalPRO, 1С и Excel на DENTE CRM со сверкой сумм",
			description:
				"Пробный прогон на копии базы, сверка авансов и долгов до копейки, перенос снимков в фоне и старая программа в режиме чтения на первую неделю.",
			needsIslands: false,
			element: <VariantCPage />,
		},
		{
			routePath: "/klkt-i-ai",
			title: "2.5D зубная формула, 3D КЛКТ и голосовой ввод карты — DENTE CRM",
			description:
				"Зубная формула, просмотр томограмм рядом с картой и голосовой черновик дневника в одном окне. Врач всегда проверяет и утверждает запись.",
			needsIslands: true,
			element: <VariantDPage />,
		},
		{
			routePath: "/ab/a",
			canonicalPath: "/",
			robotsMeta: "noindex,follow",
			includeInSitemap: false,
			title: "DENTE CRM — касса, зарплата врачей и контроль планов лечения",
			description: "Вариант A главной страницы для владельцев стоматологий на 2–10 кресел.",
			needsIslands: true,
			element: <VariantAPage />,
		},
		{
			routePath: "/ab/b",
			canonicalPath: "/",
			robotsMeta: "noindex,follow",
			includeInSitemap: false,
			title: "DENTE CRM — программа для кабинета на 1–3 кресла",
			description: "Вариант B главной страницы для частнопрактикующих врачей.",
			needsIslands: true,
			element: <VariantBPage />,
		},
		{
			routePath: "/ab/c",
			canonicalPath: "/",
			robotsMeta: "noindex,follow",
			includeInSitemap: false,
			title: "DENTE CRM — переезд с IDENT, DentalPRO, 1С и Excel",
			description: "Вариант C главной страницы о безопасном переносе базы.",
			needsIslands: false,
			element: <VariantCPage />,
		},
		{
			routePath: "/ab/d",
			canonicalPath: "/",
			robotsMeta: "noindex,follow",
			includeInSitemap: false,
			title: "DENTE CRM — 2.5D зубная формула, 3D КЛКТ и голосовой ввод",
			description: "Вариант D главной страницы о клинической скорости и снимках.",
			needsIslands: true,
			element: <VariantDPage />,
		},
		{
			routePath: "/tariffs",
			title: "Тарифы DENTE CRM — честная цена за клинику от 0 ₽ и счёт по ИНН",
			description:
				"Открытые тарифы DENTE для частного кабинета (1–3 кресла), клиники и сети. Бесплатный старт до 30 пациентов, оплата по СБП или счётом по ИНН.",
			needsIslands: true,
			element: <TariffsPage />,
		},
		{
			routePath: "/demo",
			title: "Живое демо DENTE CRM — вход без телефона и регистрации",
			description:
				"Откройте готовую демонстрационную клинику DENTE в браузере в роли врача, владельца или администратора.",
			needsIslands: false,
			element: <DemoPage />,
		},
		{
			routePath: "/download",
			title: "Скачать DENTE CRM для Windows или открыть в браузере",
			description:
				"Установщик DENTE-Setup-0.1.0.exe, переносная версия DENTE-Portable-0.1.0.exe, честный статус публикации сборки и мгновенное живое демо без регистрации.",
			needsIslands: false,
			element: <DownloadPage />,
		},
		{
			routePath: "/trust",
			title: "Безопасность данных, 152-ФЗ РФ и работа без интернета — DENTE CRM",
			description:
				"Серверы строго в России, защита клиентской базы от выгрузки, обезличенные уведомления пациентам и локальная работа при отключении сети.",
			needsIslands: false,
			element: <TrustPage />,
		},
		{
			routePath: "/changelog",
			title: "Журнал обновлений DENTE CRM",
			description:
				"Регулярные обновления 2.5D зубной формулы, финансов, печати и мобильного кабинета пациента.",
			needsIslands: false,
			element: <ChangelogPage />,
		},
		{
			routePath: "/partner",
			title: "Партнёрская программа DENTE CRM — 20% с каждого продления",
			description:
				"Партнёрство для дилеров оборудования, сисадминов клиник, инженеров кассовых центров, зубных техников и учебных центров.",
			needsIslands: true,
			element: <PartnerPage />,
		},
	];

	for (const legalDoc of LEGAL_DOCUMENTS) {
		routes.push({
			routePath: legalDoc.routePath,
			title: `${legalDoc.title} — DENTE CRM`,
			description: legalDoc.metaDescription,
			needsIslands: false,
			element: <LegalDocumentPage doc={legalDoc} />,
		});
	}

	for (const migration of COMPETITOR_MIGRATIONS) {
		routes.push({
			routePath: `/pereezd-s-${migration.slug}`,
			title: `Переезд с ${migration.vendorName} на DENTE CRM`,
			description: migration.heroSubtitle,
			needsIslands: false,
			jsonLd: {
				"@context": "https://schema.org",
				"@type": "FAQPage",
				mainEntity: migration.faq.map((f) => ({
					"@type": "Question",
					name: f.question,
					acceptedAnswer: {
						"@type": "Answer",
						text: f.answer,
					},
				})),
			},
			element: <CompetitorMigrationView page={migration} />,
		});
	}

	for (const comparison of COMPETITOR_COMPARISONS) {
		routes.push({
			routePath: comparison.routePath,
			title: comparison.title,
			description: comparison.metaDescription,
			needsIslands: true,
			element: <CompetitorComparisonPage spec={comparison} />,
		});
	}

	for (const feature of FEATURE_PAGES) {
		routes.push({
			routePath: `/features/${feature.slug}`,
			title: `${feature.title} — DENTE CRM`,
			description: feature.summary,
			needsIslands: false,
			element: <FeatureView feature={feature} />,
		});
	}

	for (const role of SUITABLE_ROLES) {
		routes.push({
			routePath: `/suitable/${role.slug}`,
			title: `${role.title} — DENTE CRM`,
			description: role.summary,
			needsIslands: false,
			element: <SuitableRoleView role={role} />,
		});
	}

	for (const item of CASE_STUDIES) {
		routes.push({
			routePath: `/cases/${item.slug}`,
			title: `${item.clinicTitle}: ${item.netGainRubles} — DENTE CRM`,
			description: `Иллюстративный расчёт (${item.assumptionsSummary}): ${item.netGainRubles}.`,
			needsIslands: false,
			element: <CaseStudyView item={item} />,
		});
	}

	for (const spec of routes) {
		writePage(spec, cssHref, shellJsHref, islandsJsHref);
	}

	const checkedHtmlCount = assertDistCspCompliance(shellJsHref);
	process.stdout.write(
		`[website-ssg] CSP check passed: ${checkedHtmlCount} HTML files, 0 inline executable scripts, 0 inline handlers (${shellJsHref})\n`,
	);

	// Copy static public assets? Vite copies public/ automatically, assert above confirmed presence.
	// Validate internal links, editorial guardrails, and mobile table guard across dist/.
	const htmlFilesForLinks: string[] = [];
	collectHtmlFiles(DIST_DIR, htmlFilesForLinks);
	const brokenLinks: string[] = [];
	const distEditorialViolations: string[] = [];
	const bannedDistCopyPatterns: readonly RegExp[] = [
		/прайс-переопределени/i,
		/сервер\s+биллинга/i,
		/рекуррентн/i,
		/White-Label/i,
		/автовозврат/i,
		/Предпочитаемый\s+режим/i,
		/Сформируйте\s+заказ/i,
		/Сформировать\s+счёт/i,
		/\bMPR\b/,
		/откатыва(?:ет|ют)/i,
		/(?<![\p{L}\p{N}_])ИНН\s*[:№]?\s*\d{10,12}(?![\p{L}\p{N}_])/iu,
		/(?<![\p{L}\p{N}_])ОГРН(?:ИП)?\s*[:№]?\s*\d{13,15}(?![\p{L}\p{N}_])/iu,
	];
	for (const htmlFile of htmlFilesForLinks) {
		const relHtml = path.relative(DIST_DIR, htmlFile).replace(/\\/g, "/");
		const html = fs.readFileSync(htmlFile, "utf8");
		if (/aggregateRating/i.test(html)) {
			distEditorialViolations.push(`${relHtml} -> fabricated aggregateRating`);
		}
		if (/<table[^>]*min-w-\[(?:[6-9]\d\d|\d{4,})px\]/i.test(html)) {
			distEditorialViolations.push(`${relHtml} -> wide min-w-[600+px] <table>`);
		}
		const visibleText = html
			.replace(/<script[\s\S]*?<\/script>/gi, " ")
			.replace(/<style[\s\S]*?<\/style>/gi, " ")
			.replace(/<[^>]+>/g, " ")
			.replace(/\s+/g, " ");
		for (const pat of bannedDistCopyPatterns) {
			if (pat.test(visibleText)) {
				distEditorialViolations.push(`${relHtml} -> ${pat}`);
			}
		}
		for (const match of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
			const rawUrl = match[1] ?? "";
			if (!rawUrl || rawUrl.startsWith("mailto:") || rawUrl.startsWith("tel:")) continue;
			if (rawUrl === "#") {
				brokenLinks.push(`${relHtml} -> # (заглушка)`);
				continue;
			}
			if (rawUrl.startsWith("#")) continue;
			if (/^https?:\/\//i.test(rawUrl)) continue;
			const cleanUrl = (rawUrl.split("#")[0] ?? "").split("?")[0] ?? "";
			if (!cleanUrl) continue;
			const relTarget = cleanUrl.replace(/^\/+/, "");
			const c1 = path.join(DIST_DIR, relTarget);
			const c2 = path.join(DIST_DIR, relTarget, "index.html");
			const c3 = path.join(DIST_DIR, `${relTarget}.html`);
			if (!fs.existsSync(c1) && !fs.existsSync(c2) && !fs.existsSync(c3)) {
				brokenLinks.push(`${relHtml} -> ${rawUrl}`);
			}
		}
	}
	if (brokenLinks.length > 0) {
		throw new Error(`Обнаружены битые внутренние ссылки в dist/:\n  - ${brokenLinks.slice(0, 20).join("\n  - ")}`);
	}
	if (distEditorialViolations.length > 0) {
		throw new Error(
			`Нарушены редактурные/UX сторожа в dist/:\n  - ${distEditorialViolations.slice(0, 20).join("\n  - ")}`,
		);
	}
	const builtCssPath = path.join(DIST_DIR, cssEntry.file);
	const builtCss = fs.readFileSync(builtCssPath, "utf8");
	const cssAudit = auditWebsiteBuiltCss(builtCss);
	if (!cssAudit.hasScrollMarginTop || !cssAudit.hasAccentTextToken) {
		throw new Error(`Собранный CSS (${cssEntry.file}) должен содержать scroll-margin-top: 84px и --accent-text`);
	}
	if (!cssAudit.hasButtonModifiers) {
		throw new Error(
			`Собранный CSS (${cssEntry.file}) не содержит @layer модификаторы кнопок: ${cssAudit.missingButtonModifiers.join(", ")}`,
		);
	}
	process.stdout.write(`[website-ssg] Internal link & editorial guard passed: ${htmlFilesForLinks.length} HTML files, 0 broken refs, 0 slop\n`);

	const sitemapUrls = routes
		.filter((r) => r.includeInSitemap !== false)
		.map((r) => `  <url><loc>https://dentecrm.ru${r.routePath === "/" ? "/" : r.routePath}</loc></url>`)
		.join("\n");
	fs.writeFileSync(
		path.join(DIST_DIR, "sitemap.xml"),
		`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapUrls}\n</urlset>\n`,
		"utf8",
	);
	process.stdout.write(`[website-ssg] Built ${routes.length} static pages into ${DIST_DIR}\n`);
	// Keep /ab/ crawlable so search engines read <meta name="robots" content="noindex,follow"> and canonical.
	fs.writeFileSync(
		path.join(DIST_DIR, "robots.txt"),
		"User-agent: *\nAllow: /\nSitemap: https://dentecrm.ru/sitemap.xml\n",
		"utf8",
	);
}

runBuild().catch((err) => {
	process.stderr.write(`[website-ssg] Build failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
	process.exitCode = 1;
});
