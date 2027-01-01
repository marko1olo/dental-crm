import React from "react";
import { renderToString } from "react-dom/server";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicYear,
} from "../../../../packages/shared/src/time/clinicTime";
import { Menu, Moon, Sun, X } from "../components/Icons";
import { NAV_LINKS } from "../data/siteCatalog";

/**
 * Resolves the copyright year in Europe/Moscow clinic timezone for deterministic SSG rendering
 * without client hydration mismatch (BaseLayout is rendered statically at build time).
 */
export function resolveSiteCopyrightYear(now: Date = new Date()): number {
	return getClinicYear(DEFAULT_CLINIC_TIMEZONE, now);
}

export interface BaseLayoutProps {
	readonly title: string;
	readonly description: string;
	readonly canonicalPath: string;
	readonly robotsMeta?: string | undefined;
	readonly cssHref: string;
	readonly shellJsHref: string;
	readonly islandsJsHref?: string | undefined;
	readonly currentPath: string;
	readonly jsonLd?: Record<string, unknown> | undefined;
	readonly copyrightYear?: number | undefined;
	readonly children: React.ReactNode;
}

export const IslandSlot: React.FC<{
	readonly name: string;
	readonly hydrate: "load" | "visible";
	readonly props?: Record<string, unknown> | undefined;
	readonly children: React.ReactElement;
}> = ({ name, hydrate, props, children }) => (
	<div
		data-island={name}
		data-hydrate={hydrate}
		data-props={props ? JSON.stringify(props) : "{}"}
		dangerouslySetInnerHTML={{ __html: renderToString(children) }}
	/>
);

export const BaseLayout: React.FC<BaseLayoutProps> = ({
	title,
	description,
	canonicalPath,
	robotsMeta,
	cssHref,
	shellJsHref,
	islandsJsHref,
	currentPath,
	jsonLd,
	copyrightYear,
	children,
}) => {
	const resolvedCopyrightYear = copyrightYear ?? resolveSiteCopyrightYear();
	const canonicalUrl = canonicalPath === "/" ? "https://dentecrm.ru/" : `https://dentecrm.ru${canonicalPath}`;

	const normalizedPath = currentPath.split("?")[0] ?? currentPath;
	return (
		<html lang="ru" data-theme="light">
			<head>
				<meta charSet="utf-8" />
				<meta name="viewport" content="width=device-width, initial-scale=1, interactive-widget=resizes-content" />
				<title>{title}</title>
				<meta name="description" content={description} />
				{robotsMeta && <meta name="robots" content={robotsMeta} />}
				<link rel="canonical" href={canonicalUrl} />
				<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
				<link rel="manifest" href="/site.webmanifest" />
				<meta name="theme-color" content="#0d9488" />
				<meta property="og:site_name" content="DENTE CRM" />
				<meta property="og:locale" content="ru_RU" />
				<meta property="og:url" content={canonicalUrl} />
				<meta property="og:title" content={title} />
				<meta property="og:description" content={description} />
				<meta property="og:type" content="website" />
				<meta property="og:image" content="https://dentecrm.ru/og-preview.png" />
				<meta property="og:image:type" content="image/png" />
				<meta property="og:image:width" content="1200" />
				<meta property="og:image:height" content="630" />
				<meta property="og:image:alt" content="DENTE CRM — 2.5D зубная формула, 3D КЛКТ и касса" />
				<meta name="twitter:card" content="summary_large_image" />
				<meta name="twitter:title" content={title} />
				<meta name="twitter:description" content={description} />
				<meta name="twitter:image" content="https://dentecrm.ru/og-preview.png" />
				<link rel="stylesheet" href={cssHref} />
				{jsonLd && (
					<script
						type="application/ld+json"
						dangerouslySetInnerHTML={{
							__html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
						}}
					/>
				)}
				<script src={shellJsHref} />
			</head>
			<body className="dente-site-shell antialiased flex flex-col min-h-dvh">
				<header className="sticky top-0 z-30 border-b border-[var(--line)] bg-[var(--header-glass)] backdrop-blur-md">
					<div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
						<a href="/" className="flex items-center gap-2.5 shrink-0 no-underline min-h-[44px]">
							<span className="w-9 h-9 rounded-xl bg-[var(--primary)] text-white font-bold text-base flex items-center justify-center shadow-xs">
								D
							</span>
							<div className="leading-tight">
								<span className="block font-bold text-base tracking-tight text-[var(--ink)]">
									DENTE
								</span>
								<span className="block text-[11px] text-[var(--ink-muted)]">
									Стоматологическая CRM
								</span>
							</div>
						</a>

						<nav className="hidden lg:flex items-center gap-0.5 xl:gap-1" aria-label="Основная навигация">
							{NAV_LINKS.map((item) => {
								const isActive = normalizedPath === item.href;
								return (
									<a
										key={item.href}
										href={item.href}
										className={`dente-btn-ghost text-sm lg:px-2.5 xl:px-3 ${
											isActive ? "bg-[var(--paper-soft)] text-[var(--ink)] font-semibold" : ""
										}`}
									>
										{item.label}
									</a>
								);
							})}
						</nav>

						<div className="flex items-center gap-2 shrink-0">
							<button
								type="button"
								data-theme-toggle=""
								aria-label="Переключить светлую или тёмную тему"
								className="dente-btn-secondary px-0 w-11 min-[769px]:w-10"
							>
								<Sun className="w-4 h-4 hidden [html[data-theme='dark']_&]:block" />
								<Moon className="w-4 h-4 block [html[data-theme='dark']_&]:hidden" />
							</button>

							<a href="/demo" className="dente-btn-accent-outline hidden sm:inline-flex" data-testid="header-live-demo-cta">
								Открыть демо
							</a>

							<button
								type="button"
								data-mobile-nav-toggle=""
								aria-label="Открыть меню"
								aria-expanded="false"
								className="lg:hidden dente-btn-secondary px-0 w-11"
							>
								<Menu className="w-5 h-5" />
							</button>
						</div>
					</div>

					{/* Мобильное меню (Apple HIG >=44px) */}
					<div
						data-mobile-nav-panel=""
						className="hidden lg:hidden border-t border-[var(--line)] bg-[var(--paper)] px-4 py-4 space-y-2"
					>
						<div className="flex items-center justify-between pb-2 border-b border-[var(--line)]">
							<span className="text-sm font-semibold text-[var(--ink)]">Разделы сайта</span>
							<button
								type="button"
								data-mobile-nav-close=""
								aria-label="Закрыть меню"
								className="dente-btn-ghost px-0 w-11"
							>
								<X className="w-5 h-5" />
							</button>
						</div>
						<div className="grid grid-cols-1 gap-1.5">
							{NAV_LINKS.map((item) => (
								<a
									key={item.href}
									href={item.href}
									className="min-h-[44px] px-3 rounded-xl flex items-center text-base font-medium text-[var(--ink)] hover:bg-[var(--paper-soft)] no-underline"
								>
									{item.label}
								</a>
							))}
							<div className="grid grid-cols-1 gap-2 pt-2">
								<a href="/demo" className="dente-btn-primary w-full">
									Открыть живое демо
								</a>
								<a href="/tariffs" className="dente-btn-secondary w-full">
									Тарифы от 0 ₽
								</a>
							</div>
						</div>
					</div>
				</header>

				<main className="flex-1">{children}</main>

				<footer className="border-t border-[var(--line)] bg-[var(--paper)] mt-16">
					<div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-8 sm:gap-8 text-sm">
						<div className="space-y-3 col-span-2 lg:col-span-1">
							<div className="flex items-center gap-2">
								<span className="w-7 h-7 rounded-lg bg-[var(--primary)] text-white font-bold text-xs flex items-center justify-center">
									D
								</span>
								<span className="font-bold text-[var(--ink)]">DENTE CRM</span>
							</div>
							<p className="text-xs text-[var(--ink-muted)] leading-relaxed">
								Стоматологическая система для частных врачей и клиник: 2.5D зубная формула, голосовая карта, сметы, касса, расчёт зарплаты и веб-приложение (PWA) для пациентов.
							</p>
						</div>

						<div className="space-y-2">
							<div className="font-semibold text-[var(--ink)]">Продукт и тарифы</div>
							<ul className="space-y-0.5 md:space-y-1.5 text-xs text-[var(--ink-2)]">
								<li><a href="/demo" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Живая песочница без регистрации</a></li>
								<li><a href="/download" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Скачать для Windows</a></li>
								<li><a href="/tariffs" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Тарифы и автосчёт по ИНН</a></li>
								<li><a href="/features/zubnaya-formula" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">2.5D зубная формула</a></li>
								<li><a href="/features/kassa-i-zarplata" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Касса, справки 13% и зарплата</a></li>
								<li><a href="/changelog" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Журнал обновлений</a></li>
							</ul>
						</div>

						<div className="space-y-2">
							<div className="font-semibold text-[var(--ink)]">Переезд и сравнения</div>
							<ul className="space-y-0.5 md:space-y-1.5 text-xs text-[var(--ink-2)]">
								<li><a href="/vs-ident" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">DENTE vs IDENT</a></li>
								<li><a href="/vs-dentalpro" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">DENTE vs DentalPRO</a></li>
								<li><a href="/vs-renovatio" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">DENTE vs Renovatio</a></li>
								<li><a href="/vs-stomx" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">DENTE vs StomX</a></li>
								<li><a href="/vs-1c" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">DENTE vs 1С:Стоматология</a></li>
								<li><a href="/pereezd-s-ident" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Переезд с IDENT</a></li>
								<li><a href="/pereezd-s-dentalpro" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Переход с DentalPRO</a></li>
								<li><a href="/pereezd-s-renovatio" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Переезд с Renovatio</a></li>
								<li><a href="/pereezd-s-stomx" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Переход со StomX</a></li>
								<li><a href="/pereezd-s-medesk" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Переход с Medesk</a></li>
								<li><a href="/pereezd-s-1c" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Замена 1С:Стоматология</a></li>
								<li><a href="/pereezd-s-macdent" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Переезд с MacDent</a></li>
								<li><a href="/pereezd-s-infodent" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Переход с Инфодент и D4W</a></li>
							</ul>
						</div>

						<div className="space-y-2">
							<div className="font-semibold text-[var(--ink)]">Доверие и партнёрство</div>
							<ul className="space-y-0.5 md:space-y-1.5 text-xs text-[var(--ink-2)]">
								<li><a href="/trust" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Защита данных по 152-ФЗ и локальная работа</a></li>
								<li><a href="/suitable/solo-vrach" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Для частного кабинета (1–3 кресла)</a></li>
								<li><a href="/cases/raschet-3-kresla-plany-lecheniya" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Расчёт для клиники на 3 кресла</a></li>
								<li><a href="/partner" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Партнёрская программа (20% от платежей)</a></li>
								<li><a href="/legal/privacy" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Политика обработки персональных данных</a></li>
								<li><a href="/legal/offer" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Лицензионная оферта</a></li>
								<li><a href="/legal/pdn-consent" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Согласие на обработку данных</a></li>
								<li><a href="/legal/dpa" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Поручение (ч. 3 ст. 6 152-ФЗ)</a></li>
								<li><a href="/legal/consent-comms" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--accent-text)]">Согласие на новости и акции</a></li>
							</ul>
						</div>
					</div>

					<div className="border-t border-[var(--line)] py-5 px-4 sm:px-6 text-xs text-[var(--ink-muted)] max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
						<span>© {resolvedCopyrightYear} DENTE CRM. Серверы и персональные данные размещаются в РФ по 152-ФЗ.</span>
						<span>На этом сайте не собираются и не хранятся медицинские данные пациентов.</span>
					</div>
				</footer>

				{islandsJsHref && <script type="module" src={islandsJsHref} />}
			</body>
		</html>
	);
};
