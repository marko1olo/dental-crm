import React from "react";
import { renderToString } from "react-dom/server";
import { Menu, Moon, Sun, X } from "../components/Icons";
import { NAV_LINKS } from "../data/siteCatalog";

export interface BaseLayoutProps {
	readonly title: string;
	readonly description: string;
	readonly canonicalPath: string;
	readonly robotsMeta?: string | undefined;
	readonly cssHref: string;
	readonly islandsJsHref?: string | undefined;
	readonly currentPath: string;
	readonly jsonLd?: Record<string, unknown> | undefined;
	readonly children: React.ReactNode;
}

const THEME_AND_MENU_SCRIPT = `
(function () {
  var root = document.documentElement;
  try {
    var saved = localStorage.getItem('dente-site-theme');
    var theme = saved === 'dark' || saved === 'light'
      ? saved
      : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    root.setAttribute('data-theme', theme);
  } catch (readErr) {
    root.setAttribute('data-theme', 'light');
    if (typeof console !== 'undefined' && console.warn) {
      console.warn('[dente-website] theme preference read fallback', readErr);
    }
  }
  document.addEventListener('DOMContentLoaded', function () {
    var themeBtn = document.querySelector('[data-theme-toggle]');
    if (themeBtn) {
      themeBtn.addEventListener('click', function () {
        var cur = root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
        var next = cur === 'dark' ? 'light' : 'dark';
        root.setAttribute('data-theme', next);
        try {
          localStorage.setItem('dente-site-theme', next);
        } catch (writeErr) {
          if (typeof console !== 'undefined' && console.warn) {
            console.warn('[dente-website] theme preference persist skipped', writeErr);
          }
        }
      });
    }
    var navBtn = document.querySelector('[data-mobile-nav-toggle]');
    var navPanel = document.querySelector('[data-mobile-nav-panel]');
    var closeBtn = document.querySelector('[data-mobile-nav-close]');
    function setOpen(open) {
      if (!navPanel || !navBtn) return;
      navPanel.classList.toggle('hidden', !open);
      navBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    if (navBtn && navPanel) {
      navBtn.addEventListener('click', function () {
        setOpen(navPanel.classList.contains('hidden'));
      });
    }
    if (closeBtn) {
      closeBtn.addEventListener('click', function () { setOpen(false); });
    }
  });
})();
`.trim();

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
	islandsJsHref,
	currentPath,
	jsonLd,
	children,
}) => {
	const canonicalUrl = canonicalPath === "/" ? "https://dentecrm.ru/" : `https://dentecrm.ru${canonicalPath}`;

	return (
		<html lang="ru" data-theme="light">
			<head>
				<meta charSet="utf-8" />
				<meta name="viewport" content="width=device-width, initial-scale=1, interactive-widget=resizes-content" />
				<title>{title}</title>
				<meta name="description" content={description} />
				{robotsMeta && <meta name="robots" content={robotsMeta} />}
				<link rel="canonical" href={canonicalUrl} />
				<meta property="og:title" content={title} />
				<meta property="og:description" content={description} />
				<meta property="og:type" content="website" />
				<link rel="stylesheet" href={cssHref} />
				{jsonLd && (
					<script
						type="application/ld+json"
						dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
					/>
				)}
				<script dangerouslySetInnerHTML={{ __html: THEME_AND_MENU_SCRIPT }} />
			</head>
			<body className="dente-site-shell antialiased flex flex-col min-h-dvh">
				<header className="sticky top-0 z-30 border-b border-[var(--line)] bg-[var(--paper)]/95 backdrop-blur-md">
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

						<nav className="hidden lg:flex items-center gap-1" aria-label="Основная навигация">
							{NAV_LINKS.map((item) => {
								const isActive = currentPath === item.href;
								return (
									<a
										key={item.href}
										href={item.href}
										className={`dente-btn-ghost text-sm ${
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
								className="dente-btn-secondary !px-0 w-11 sm:w-10"
							>
								<Sun className="w-4 h-4 hidden [html[data-theme='dark']_&]:block" />
								<Moon className="w-4 h-4 block [html[data-theme='dark']_&]:hidden" />
							</button>

							<a href="/demo" className="dente-btn-secondary hidden sm:inline-flex">
								Живое демо
							</a>

							<button
								type="button"
								data-mobile-nav-toggle=""
								aria-label="Открыть меню"
								aria-expanded="false"
								className="lg:hidden dente-btn-secondary !px-0 w-11"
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
								className="dente-btn-ghost !px-0 w-11"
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
							<a href="/demo" className="dente-btn-primary w-full mt-2">
								Открыть живое демо
							</a>
						</div>
					</div>
				</header>

				<main className="flex-1">{children}</main>

				<footer className="border-t border-[var(--line)] bg-[var(--paper)] mt-16">
					<div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 text-sm">
						<div className="space-y-3">
							<div className="flex items-center gap-2">
								<span className="w-7 h-7 rounded-lg bg-[var(--primary)] text-white font-bold text-xs flex items-center justify-center">
									D
								</span>
								<span className="font-bold text-[var(--ink)]">DENTE CRM</span>
							</div>
							<p className="text-xs text-[var(--ink-muted)] leading-relaxed">
								Стоматологическая система для частных врачей и клиник: 2.5D зубная формула, голосовая карта, сметы, касса, расчёт зарплаты и собственное приложение для пациентов.
							</p>
						</div>

						<div className="space-y-2">
							<div className="font-semibold text-[var(--ink)]">Продукт и тарифы</div>
							<ul className="space-y-0.5 md:space-y-1.5 text-xs text-[var(--ink-2)]">
								<li><a href="/demo" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--primary)]">Живая песочница без регистрации</a></li>
								<li><a href="/tariffs" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--primary)]">Тарифы и автосчёт по ИНН</a></li>
								<li><a href="/features/zubnaya-formula" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--primary)]">2.5D зубная формула</a></li>
								<li><a href="/features/kassa-i-zarplata" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--primary)]">Касса, справки 13% и зарплата</a></li>
								<li><a href="/changelog" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--primary)]">Журнал обновлений</a></li>
							</ul>
						</div>

						<div className="space-y-2">
							<div className="font-semibold text-[var(--ink)]">Переезд с другой CRM</div>
							<ul className="space-y-0.5 md:space-y-1.5 text-xs text-[var(--ink-2)]">
								<li><a href="/pereezd-s-ident" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--primary)]">Переезд с IDENT</a></li>
								<li><a href="/pereezd-s-dentalpro" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--primary)]">Переход с DentalPRO</a></li>
								<li><a href="/pereezd-s-1c" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--primary)]">Замена 1С:Стоматология</a></li>
								<li><a href="/pereezd-s-macdent" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--primary)]">Переезд с MacDent</a></li>
								<li><a href="/pereezd-s-infodent" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--primary)]">Переход с Инфодент и D4W</a></li>
							</ul>
						</div>

						<div className="space-y-2">
							<div className="font-semibold text-[var(--ink)]">Доверие и партнёрство</div>
							<ul className="space-y-0.5 md:space-y-1.5 text-xs text-[var(--ink-2)]">
								<li><a href="/trust" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--primary)]">Защита данных по 152-ФЗ и локальная работа</a></li>
								<li><a href="/suitable/solo-vrach" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--primary)]">Для частного кабинета (1–3 кресла)</a></li>
								<li><a href="/cases/raschet-3-kresla-plany-lecheniya" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--primary)]">Расчёт для клиники на 3 кресла</a></li>
								<li><a href="/partner" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--primary)]">Партнёрская программа (20% от платежей)</a></li>
								<li><a href="/legal/privacy" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--primary)]">Политика обработки ПДн</a></li>
								<li><a href="/legal/offer" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--primary)]">Лицензионная оферта</a></li>
								<li><a href="/legal/pdn-consent" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--primary)]">Согласие на ПДн</a></li>
								<li><a href="/legal/dpa" className="inline-flex items-center min-h-[44px] md:min-h-0 hover:text-[var(--primary)]">Поручение (ч. 3 ст. 6 152-ФЗ)</a></li>
							</ul>
						</div>
					</div>

					<div className="border-t border-[var(--line)] py-5 px-4 sm:px-6 text-xs text-[var(--ink-muted)] max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
						<span>© 2026 DENTE CRM. Серверы и персональные данные размещаются в РФ по 152-ФЗ.</span>
						<span>На этом сайте не собираются и не хранятся медицинские данные пациентов.</span>
					</div>
				</footer>

				{islandsJsHref && <script type="module" src={islandsJsHref} />}
			</body>
		</html>
	);
};
