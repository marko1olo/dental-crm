import React from "react";
import { FaqAccordion } from "../components/FaqAccordion";
import {
	ArrowRight,
	Check,
	Download,
	Globe,
	HardDrive,
	Monitor,
	ShieldCheck,
} from "../components/Icons";
import {
	DESKTOP_DOWNLOAD_OPTIONS,
	DESKTOP_RELEASE_VERSION,
	DOWNLOAD_FAQ_ITEMS,
	OTHER_PLATFORMS_STATUS,
	WINDOWS_INSTALL_GUIDE_STEPS,
	resolveDesktopDownloadState,
} from "../data/downloadConfig";
import { buildDemoPageUrl, buildLiveDemoUrl } from "../lib/demoLinks";

export const DownloadPage: React.FC = () => {
	const instantDemoUrl = buildLiveDemoUrl({
		role: "solo_doctor",
		scale: "solo",
		preset: "implant",
	});

	return (
		<div
			className="max-w-7xl mx-auto px-4 sm:px-6 py-10 flex flex-col gap-12"
			data-testid="download-page"
		>
			{/* Hero */}
			<section className="max-w-3xl space-y-4">
				<span className="dente-badge w-fit">
					<Download className="w-3.5 h-3.5" />
					<span>Версия {DESKTOP_RELEASE_VERSION} · Без телефона и регистрации</span>
				</span>
				<h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink)] tracking-tight leading-[1.12]">
					Скачайте DENTE для Windows или откройте сразу в браузере
				</h1>
				<p className="text-base text-[var(--ink-2)] leading-relaxed">
					Выберите установщик для клиники, переносную версию для теста или откройте программу сразу в браузере.
				</p>
			</section>

			{/* Честный статус публикации сборки */}
			<section
				className="dente-card-soft p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 border-[var(--primary-border)]"
				data-testid="download-release-status"
			>
				<div className="flex items-start gap-3 max-w-3xl">
					<ShieldCheck className="w-5 h-5 text-[var(--accent-text)] shrink-0 mt-0.5" />
					<div className="space-y-1">
						<h2 className="text-sm font-bold text-[var(--ink)]">
							Сборка публикуется перед открытым релизом
						</h2>
						<p className="text-xs sm:text-sm text-[var(--ink-2)] leading-relaxed">
							Прямые ссылки на файлы DENTE-Setup-{DESKTOP_RELEASE_VERSION}.exe и DENTE-Portable-{DESKTOP_RELEASE_VERSION}.exe и их контрольные суммы появятся здесь после подписания открытой сборки. Прямо сейчас вы можете открыть живое демо в браузере — без телефона, почты и ожидания менеджера.
						</p>
					</div>
				</div>
				<a
					href="#install-guide"
					className="dente-btn-secondary w-fit shrink-0 text-xs sm:text-sm"
				>
					<span>Инструкция по установке</span>
					<ArrowRight className="w-4 h-4" />
				</a>
			</section>

			{/* 3 варианта запуска и установки */}
			<section
				className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch"
				aria-label="Варианты загрузки и запуска DENTE CRM"
				data-testid="download-options-grid"
			>
				{DESKTOP_DOWNLOAD_OPTIONS.map((option) => {
					const isWeb = option.id === "web";
					const releaseState = resolveDesktopDownloadState(option);
					const Icon =
						option.id === "setup"
							? Monitor
							: option.id === "portable"
								? HardDrive
								: Globe;

					return (
						<article
							key={option.id}
							id={option.anchorId}
							data-testid={`download-card-${option.id}`}
							className={`dente-card p-6 flex flex-col justify-between gap-5 ${
								isWeb ? "border-[var(--primary)] ring-1 ring-[var(--primary)]" : ""
							}`}
						>
							<div className="space-y-3">
								<div className="flex items-center justify-between gap-2">
									<span className="dente-badge">
										<Icon className="w-3.5 h-3.5" />
										<span>{option.badge}</span>
									</span>
								</div>

								<div className="space-y-1">
									<h2 className="text-xl font-bold text-[var(--ink)]">{option.title}</h2>
									{option.fileName && (
										<p className="font-mono text-xs text-[var(--accent-text)] font-semibold break-all">
											{option.fileName}
										</p>
									)}
								</div>

								<p className="text-sm text-[var(--ink-2)] leading-relaxed">
									{option.summary}
								</p>

								<ul className="space-y-2 pt-3 border-t border-[var(--line)] text-xs sm:text-sm text-[var(--ink-2)]">
									{option.highlights.map((item) => (
										<li key={item} className="flex items-start gap-2">
											<Check className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
											<span>{item}</span>
										</li>
									))}
								</ul>

								<p className="text-xs text-[var(--ink-muted)] pt-1">{option.bestFor}</p>
							</div>

							<div className="pt-4 border-t border-[var(--line)] flex flex-col gap-2.5">
								{isWeb ? (
									<>
										<a
											href={option.liveDemoUrl ?? instantDemoUrl}
											className="dente-btn-primary w-full"
											data-testid="download-web-demo-cta"
										>
											<span>Открыть живое демо</span>
											<ArrowRight className="w-4 h-4" />
										</a>
										<a
											href={buildDemoPageUrl()}
											className="dente-btn-secondary w-full text-xs sm:text-sm"
										>
											<span>Выбрать роль (врач, владелец, админ)</span>
										</a>
									</>
								) : releaseState.kind === "published" ? (
									<>
										<a
											href={releaseState.safeUrl}
											rel="noopener noreferrer"
											className="dente-btn-secondary w-full"
											data-testid={`download-link-${option.id}`}
										>
											<Download className="w-4 h-4" />
											<span>Скачать {option.fileName}</span>
										</a>
										{(releaseState.sizeLabel || releaseState.verifiedSha256) && (
											<div className="text-[11px] text-[var(--ink-muted)] font-mono break-all">
												{releaseState.sizeLabel ? `Размер: ${releaseState.sizeLabel}` : ""}
												{releaseState.sizeLabel && releaseState.verifiedSha256 ? " · " : ""}
												{releaseState.verifiedSha256 ? `SHA-256: ${releaseState.verifiedSha256}` : ""}
											</div>
										)}
									</>
								) : (
									<div
										className="rounded-xl bg-[var(--paper-soft)] px-3.5 py-3 text-xs text-[var(--ink-2)] space-y-1.5"
										data-testid={`download-pending-${option.id}`}
									>
										<div className="font-semibold text-[var(--ink)]">
											{releaseState.label}
										</div>
										<p className="leading-snug">
											Ссылка и контрольная сумма добавятся после подписания файла. Пока можно{" "}
											<a
												href={instantDemoUrl}
												className="text-[var(--accent-text)] font-semibold underline underline-offset-2"
											>
												открыть демо в браузере
											</a>
											.
										</p>
									</div>
								)}
							</div>
						</article>
					);
				})}
			</section>

			{/* Другие платформы */}
			<section id="platforms" className="space-y-4">
				<div className="space-y-1">
					<span className="dente-eyebrow">Остальные устройства</span>
					<h2 className="text-2xl font-bold text-[var(--ink)] tracking-tight">
						macOS, Linux и планшеты у кресла
					</h2>
				</div>
				<div className="grid grid-cols-1 md:grid-cols-3 gap-4">
					{OTHER_PLATFORMS_STATUS.map((plat) => (
						<article key={plat.id} className="dente-hairline-box p-5 space-y-2">
							<div className="flex items-center justify-between gap-2">
								<h3 className="text-base font-bold text-[var(--ink)] shrink-0">{plat.title}</h3>
								<span className="text-[11px] font-medium text-[var(--ink-muted)] text-right shrink-0 whitespace-nowrap">
									{plat.status}
								</span>
							</div>
							<p className="font-mono text-xs text-[var(--accent-text)]">{plat.packageHint}</p>
							<p className="text-xs sm:text-sm text-[var(--ink-2)] leading-relaxed">
								{plat.detail}
							</p>
						</article>
					))}
				</div>
			</section>

			{/* Памятка по установке Windows */}
			<section id="install-guide" className="space-y-5" data-testid="download-install-guide">
				<div className="max-w-3xl space-y-1.5">
					<span className="dente-eyebrow">Установка, база данных и сеть клиники</span>
					<h2 className="text-2xl sm:text-3xl font-bold text-[var(--ink)] tracking-tight">
						Как поставить DENTE на Windows, сохранить базу и подключить кабинеты
					</h2>
					<p className="text-sm text-[var(--ink-2)]">
						Четыре коротких шага для руководителя, администратора или врача — те же правила лежат внутри Базы знаний программы.
					</p>
				</div>

				<ol className="grid grid-cols-1 md:grid-cols-2 gap-4">
					{WINDOWS_INSTALL_GUIDE_STEPS.map((step) => (
						<li key={step.number} className="dente-hairline-box p-5 sm:p-6 space-y-2.5">
							<div className="flex items-center gap-2.5">
								<span className="dente-badge">Шаг {step.number}</span>
								<h3 className="text-base font-bold text-[var(--ink)] leading-snug">
									{step.title}
								</h3>
							</div>
							<p className="text-sm text-[var(--ink-2)] leading-relaxed">{step.detail}</p>
						</li>
					))}
				</ol>
			</section>

			{/* Короткие ответы */}
			<div className="-mx-4 sm:-mx-6">
				<FaqAccordion
					id="faq"
					eyebrow="Вопросы перед запуском"
					title="Частые вопросы о загрузке и установке"
					items={DOWNLOAD_FAQ_ITEMS}
				/>
			</div>

			{/* Спокойный нижний мост */}
			<section className="dente-card p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
				<div className="space-y-1.5 max-w-2xl">
					<h2 className="text-xl font-bold text-[var(--ink)]">
						Нужен постоянный локальный старт на своей базе до 30 пациентов?
					</h2>
					<p className="text-sm text-[var(--ink-2)]">
						Тариф «Старт 0 ₽» работает без ограничения по времени. Сначала можно посмотреть живую песочницу в браузере или почитать про защиту данных и локальную сеть клиники.
					</p>
				</div>
				<div className="flex flex-col sm:flex-row gap-3 shrink-0">
					<a href="/tariffs#checkout" className="dente-btn-secondary">
						<span>Тарифы от 0 ₽</span>
					</a>
					<a href="/trust" className="dente-btn-secondary">
						<span>Безопасность и 152-ФЗ</span>
						<ArrowRight className="w-4 h-4" />
					</a>
				</div>
			</section>
		</div>
	);
};
