import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { build } from "vite";
import { z } from "zod";
import { COMPETITOR_MIGRATIONS } from "../src/data/competitorMigrations";
import { CASE_STUDIES, FEATURE_PAGES, SUITABLE_ROLES } from "../src/data/siteCatalog";
import { BaseLayout } from "../src/layouts/BaseLayout";
import { SITE_URL } from "../src/lib/siteConfig";
import { HomePage } from "../src/pages/HomePage";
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

/** Постоянные редиректы со старых адресов (Static-хостинг: alias-страница с canonical + refresh). */
const REDIRECT_ALIASES: Readonly<Record<string, string>> = {
	"/cases/klinitka-3-kresla-vozvrashchenie-planov": "/cases/klinika-3-kresla-vozvrashchenie-planov",
};

const ManifestEntrySchema = z.object({
	file: z.string(),
	css: z.array(z.string()).optional(),
});
const ViteManifestSchema = z.record(z.string(), ManifestEntrySchema);

interface RouteSpec {
	readonly routePath: string;
	readonly title: string;
	readonly description: string;
	readonly needsIslands: boolean;
	readonly jsonLd?: Record<string, unknown> | undefined;
	readonly element: React.ReactElement;
}

function writePage(
	spec: RouteSpec,
	cssHref: string,
	islandsJsHref: string,
): void {
	const html =
		"<!doctype html>" +
		renderToStaticMarkup(
			<BaseLayout
				title={spec.title}
				description={spec.description}
				canonicalPath={spec.routePath}
				cssHref={cssHref}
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
			title: "DENTE CRM — стоматологическая CRM с 2.5D зубной формулой и бесплатным приложением клиники",
			description:
				"Стоматологическая система, где врач ведёт приём за 30 секунд. Живое демо без регистрации, работа без интернета, расчёт зарплаты, справки 13% и переезд за 1 вечер.",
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
			routePath: "/tariffs",
			title: "Тарифы DENTE CRM — честная цена за клинику от 0 ₽ и автосчёт по ИНН",
			description:
				"Открытые тарифы DENTE для частного кабинета (1–3 кресла), клиники и сети. Бесплатный старт до 30 пациентов, оплата по СБП или счётом по ИНН.",
			needsIslands: true,
			element: <TariffsPage />,
		},
		{
			routePath: "/demo",
			title: "Живое демо DENTE CRM — вход без телефона и регистрации",
			description:
				"Откройте готовую демонстрационную клинику DENTE за 2 секунды в роли врача, владельца или администратора.",
			needsIslands: false,
			element: <DemoPage />,
		},
		{
			routePath: "/trust",
			title: "Безопасность данных, 152-ФЗ РФ и работа без интернета — DENTE CRM",
			description:
				"Серверы строго в России, защита клиентской базы от выгрузки, обезличенные уведомления пациентам и локальная устойчивость при отключении сети.",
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
			title: "Партнёрская программа DENTE CRM — 20% рекуррентных выплат",
			description:
				"Партнёрство для дилеров оборудования, сисадминов клиник, инженеров кассовых центров, зубных техников и учебных центров.",
			needsIslands: false,
			element: <PartnerPage />,
		},
	];

	for (const migration of COMPETITOR_MIGRATIONS) {
		routes.push({
			routePath: `/pereezd-s-${migration.slug}`,
			title: `Переезд с ${migration.vendorName} на DENTE CRM за 1 вечер`,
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
			title: `${item.clinicTitle}: ${item.netGainRubles} — кейс DENTE CRM`,
			description: `Результат за ${item.period}: ${item.netGainRubles}.`,
			needsIslands: false,
			element: <CaseStudyView item={item} />,
		});
	}

	for (const spec of routes) {
		writePage(spec, cssHref, islandsJsHref);
	}

	const sitemapUrls = routes
		.map((r) => `  <url><loc>https://dentecrm.ru${r.routePath === "/" ? "/" : r.routePath}</loc></url>`)
		.join("\n");
	fs.writeFileSync(
		path.join(DIST_DIR, "sitemap.xml"),
		`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapUrls}\n</urlset>\n`,
		"utf8",
	);
	fs.writeFileSync(
		path.join(DIST_DIR, "robots.txt"),
		"User-agent: *\nAllow: /\nSitemap: https://dentecrm.ru/sitemap.xml\n",
		"utf8",
	);

	process.stdout.write(`[website-ssg] Built ${routes.length} static pages into ${DIST_DIR}\n`);
}

runBuild().catch((err) => {
	process.stderr.write(`[website-ssg] Build failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
	process.exitCode = 1;
});
