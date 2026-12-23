/**
 * apps/web/src/components/help/helpCatalog/IllustratedKnowledgeArticleView.tsx
 *
 * Единый рендерер иллюстрированной статьи Базы знаний (SSOT для KnowledgeBaseHubModal и HelpDrawer).
 * 6 блоков по канону dente-editorial-copy:
 * 1) Роль + время чтения + горячие клавиши
 * 2) 1-абзацный итог
 * 3) Векторная SVG-схема с выносками 1–2–3
 * 4) 3–5 пошаговых действий
 * 5) «Если что-то пошло не так» (2–3 жизненные ситуации)
 * 6) Кнопка «Перейти в раздел» (navigateClinicHash) + «Тренажёр по разделу»
 */

import React from "react";
import { AlertCircle, ArrowUpRight, Clock, Gamepad2 } from "lucide-react";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { DenteBadge, DenteButton } from "../../ui";
import { KnowledgeIllustration } from "../illustrations/KnowledgeIllustrations";
import type { KnowledgeArticle } from "../knowledgeArticlesData";
import { ClinicalHelpHotkeyBadge } from "./ClinicalHelpHotkeyBadge";

export interface IllustratedKnowledgeArticleViewProps {
	readonly article: KnowledgeArticle;
	readonly compact?: boolean | undefined;
	readonly onNavigateComplete?: (() => void) | undefined;
	readonly onLaunchTour?: ((trackId?: string) => void) | undefined;
}

export const IllustratedKnowledgeArticleView: React.FC<IllustratedKnowledgeArticleViewProps> = React.memo(({
	article,
	compact = false,
	onNavigateComplete,
	onLaunchTour,
}) => {
	const handleOpenSection = () => {
		navigateClinicHash({
			view: article.targetView,
			...(article.targetSubTab ? { subTab: article.targetSubTab } : {}),
			preserveParams: true,
		});
		onNavigateComplete?.();
	};

	return (
		<article
			className="space-y-4 text-sm text-[var(--ink)]"
			data-testid={`kb-article-${article.id}`}
		>
			{/* 1. Метаданные: роли, время чтения, горячие клавиши */}
			<div className="space-y-2">
				<div className="flex flex-wrap items-center gap-1.5">
					{article.roleLabels.map((roleLabel) => (
						<DenteBadge key={roleLabel} tone="accent">
							{roleLabel}
						</DenteBadge>
					))}
					<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)]">
						<Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
						<span>{article.readTimeLabel}</span>
					</span>
					{article.hotkeys.length > 0 ? (
						<div className="flex items-center gap-1 flex-wrap ml-auto">
							{article.hotkeys.map((key) => (
								<ClinicalHelpHotkeyBadge key={key} hotkey={key} />
							))}
						</div>
					) : null}
				</div>

				{/* 2. Заголовок + 1-абзацный итог */}
				<h2 className="m-0 text-base sm:text-lg font-semibold text-[var(--ink)] leading-snug">
					{article.title}
				</h2>
				<p className="m-0 text-sm text-[var(--ink-muted)] leading-relaxed">
					{article.summary}
				</p>
			</div>

			{/* 3. Иллюстрация с выносками 1–2–3 */}
			<section aria-label="Схема экрана" className="space-y-1.5">
				<KnowledgeIllustration id={article.illustrationId} />
				<p className="m-0 text-xs text-[var(--ink-muted)]">
					Цифры 1, 2 и 3 на схеме соответствуют первым трём шагам инструкции ниже.
				</p>
			</section>

			{/* 4. Пошаговые действия */}
			<section aria-label="Пошаговый порядок действий" className="space-y-2.5">
				<h3 className="m-0 text-sm font-semibold text-[var(--ink)]">
					Как работать в разделе
				</h3>
				<ol className="m-0 p-0 list-none space-y-2">
					{article.steps.map((step) => (
						<li
							key={step.number}
							className="flex items-start gap-3 p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]"
						>
							<span
								className={[
									"w-6 h-6 rounded-full inline-flex items-center justify-center text-xs font-bold shrink-0 mt-0.5",
									step.number <= 3
										? "bg-[var(--primary)] text-[var(--primary-fg)]"
										: "bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)]",
								].join(" ")}
								aria-hidden="true"
							>
								{step.number}
							</span>
							<div className="min-w-0 flex-1 space-y-0.5">
								<div className="text-sm font-semibold text-[var(--ink)] leading-snug">
									{step.title}
								</div>
								<p className="m-0 text-xs sm:text-sm text-[var(--ink-muted)] leading-relaxed">
									{step.detail}
								</p>
							</div>
						</li>
					))}
				</ol>
			</section>

			{/* 5. Если что-то пошло не так */}
			<section
				aria-label="Если что-то пошло не так"
				className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 space-y-2.5"
			>
				<div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
					<AlertCircle className="w-4 h-4 text-[var(--warning)] shrink-0" aria-hidden="true" />
					<span>Если что-то пошло не так</span>
				</div>
				<div className="divide-y divide-[var(--line)]">
					{article.troubleshooting.map((item) => (
						<div key={item.symptom} className="py-2 first:pt-0 last:pb-0 space-y-0.5">
							<div className="text-xs sm:text-sm font-semibold text-[var(--ink)]">
								{item.symptom}
							</div>
							<p className="m-0 text-xs sm:text-sm text-[var(--ink-muted)] leading-relaxed">
								{item.action}
							</p>
						</div>
					))}
				</div>
			</section>

			{/* 6. Перейти в раздел + тренажёр */}
			<div
				className={[
					"flex flex-wrap items-center gap-2 pt-1",
					compact ? "justify-start" : "justify-between",
				].join(" ")}
			>
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={handleOpenSection}
					rightIcon={<ArrowUpRight className="w-4 h-4 shrink-0" />}
					className="max-md:w-full"
					data-testid={`kb-go-to-section-${article.id}`}
				>
					Перейти в раздел
				</DenteButton>

				{onLaunchTour ? (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={() => onLaunchTour(article.tourTrack)}
						leftIcon={<Gamepad2 className="w-4 h-4 shrink-0" />}
						className="max-md:w-full"
						data-testid={`kb-launch-tour-${article.id}`}
					>
						Интерактивный тренажёр
					</DenteButton>
				) : null}
			</div>
		</article>
	);
});

IllustratedKnowledgeArticleView.displayName = "IllustratedKnowledgeArticleView";
