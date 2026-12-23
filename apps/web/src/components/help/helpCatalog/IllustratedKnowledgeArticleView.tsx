/**
 * apps/web/src/components/help/helpCatalog/IllustratedKnowledgeArticleView.tsx
 *
 * Единый рендерер иллюстрированной статьи Базы знаний 2.0 (SSOT для KnowledgeBaseHubModal и HelpDrawer).
 * 6 блоков по канону dente-editorial-copy:
 * 1) Роль + время чтения + горячие клавиши
 * 2) 1-абзацный итог
 * 3) Реальный аннотированный WebP-скриншот (Light/Dark + Zoom Lightbox + выноски ① ② ③ + честный SVG fallback)
 * 4) Пошаговые действия, двусторонне синхронизированные с выносками на экране
 * 5) «Если что-то пошло не так» (2–3 жизненные ситуации)
 * 6) 1 Primary CTA «Перейти в раздел» + «Спросить ассистента по этому разделу» + «Интерактивный тренажёр»
 */

import React, { useEffect, useState } from "react";
import { AlertCircle, ArrowUpRight, Clock, Gamepad2, Sparkles } from "lucide-react";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { safeLocalStorageSetItem } from "../../../lib/safeLocalStorage";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { DenteBadge, DenteButton } from "../../ui";
import { AnnotatedScreenIllustration } from "../illustrations/AnnotatedScreenIllustration";
import type { KnowledgeArticle } from "../knowledgeArticlesData";
import { ClinicalHelpHotkeyBadge } from "./ClinicalHelpHotkeyBadge";

export interface IllustratedKnowledgeArticleViewProps {
	readonly article: KnowledgeArticle;
	readonly compact?: boolean | undefined;
	readonly onNavigateComplete?: (() => void) | undefined;
	readonly onLaunchTour?: ((trackId?: string) => void) | undefined;
	readonly onAskAssistant?: ((prompt: string, article: KnowledgeArticle) => void) | undefined;
	readonly onIllustrationZoomChange?: ((expanded: boolean) => void) | undefined;
}

export const IllustratedKnowledgeArticleView: React.FC<IllustratedKnowledgeArticleViewProps> = React.memo(({
	article,
	compact = false,
	onNavigateComplete,
	onLaunchTour,
	onAskAssistant,
	onIllustrationZoomChange,
}) => {
	const [activeStepNumber, setActiveStepNumber] = useState<number | null>(1);

	useEffect(() => {
		setActiveStepNumber(1);
	}, [article.id]);

	const handleOpenSection = () => {
		navigateClinicHash({
			view: article.targetView,
			...(article.targetSubTab ? { subTab: article.targetSubTab } : {}),
			preserveParams: true,
		});
		onNavigateComplete?.();
	};

	const handleAskAssistant = () => {
		if (onAskAssistant) {
			onAskAssistant(article.assistantPrompt, article);
			return;
		}
		const cleanedPrompt = article.assistantPrompt.trim();
		safeLocalStorageSetItem("dente_copilot_draft_text", cleanedPrompt);

		if (
			typeof document === "undefined" ||
			typeof window === "undefined" ||
			typeof MutationObserver === "undefined"
		) {
			onNavigateComplete?.();
			emitClinicEvent("copilot:open", { tab: "dialog", prompt: cleanedPrompt });
			emitClinicEvent("copilot:fill-input", { prompt: cleanedPrompt });
			return;
		}

		// D5 fix: wait for lazy DentaAssistantDrawer chunk mount (may take >2s on cold load/HDD)
		// and re-apply prompt only if input is still empty after mount-time resetDraft().
		const COPILOT_INPUT_SELECTOR =
			'input.copilot-text-input, input[aria-label="Запрос ассистенту"], textarea';

		const isCopilotMounted = (): boolean => {
			if (!document.body.classList.contains("copilot-studio-open")) return false;
			const root = document.querySelector('[data-testid="chairside-copilot-studio-root"]');
			return Boolean(root?.querySelector(COPILOT_INPUT_SELECTOR));
		};

		const hasCopilotInputValue = (): boolean => {
			const root = document.querySelector('[data-testid="chairside-copilot-studio-root"]');
			if (!root) return false;
			const field = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(COPILOT_INPUT_SELECTOR);
			return Boolean(field && field.value.trim().length > 0);
		};

		const dispatchFilled = () => {
			window.requestAnimationFrame(() => {
				if (document.body.classList.contains("copilot-studio-open")) {
					emitClinicEvent("copilot:fill-input", { prompt: cleanedPrompt });
				}
			});
			window.setTimeout(() => {
				if (document.body.classList.contains("copilot-studio-open") && !hasCopilotInputValue()) {
					emitClinicEvent("copilot:fill-input", { prompt: cleanedPrompt });
				}
			}, 180);
			window.setTimeout(() => {
				if (document.body.classList.contains("copilot-studio-open") && !hasCopilotInputValue()) {
					emitClinicEvent("copilot:fill-input", { prompt: cleanedPrompt });
				}
			}, 480);
		};

		const alreadyMounted = isCopilotMounted();
		let settled = false;
		let safetyTimer = 0;
		const observer = alreadyMounted
			? null
			: new MutationObserver(() => {
					if (isCopilotMounted() && !settled) {
						settled = true;
						observer?.disconnect();
						window.clearTimeout(safetyTimer);
						dispatchFilled();
					}
			  });

		if (observer) {
			observer.observe(document.body, {
				attributes: true,
				attributeFilter: ["class"],
				childList: true,
				subtree: true,
			});
			safetyTimer = window.setTimeout(() => {
				if (!settled) {
					settled = true;
					observer.disconnect();
					if (document.body.classList.contains("copilot-studio-open") && !hasCopilotInputValue()) {
						dispatchFilled();
					}
				}
			}, 10000);
		}

		onNavigateComplete?.();
		emitClinicEvent("copilot:open", { tab: "dialog", prompt: cleanedPrompt });

		if (alreadyMounted) {
			dispatchFilled();
		}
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
					<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)] whitespace-nowrap">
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

			{/* 3. Реальный аннотированный скриншот экрана с выносками и Zoom Lightbox */}
			<section aria-label="Скриншот экрана с выносками" className="space-y-1.5">
				<AnnotatedScreenIllustration
					screenId={article.illustrationId}
					fallbackIllustrationId={article.illustrationId}
					alt={`Экран раздела «${article.title}»`}
					callouts={article.callouts}
					activeStepNumber={activeStepNumber}
					onSelectStep={setActiveStepNumber}
					onExpandedChange={onIllustrationZoomChange}
				/>
				<p className="m-0 text-xs text-[var(--ink-muted)]">
					Нажимайте на цифры на экране или на шаги ниже — область подсветится. Клик по скриншоту откроет увеличенный просмотр.
				</p>
			</section>

			{/* 4. Пошаговые действия, синхронизированные с маркерами */}
			<section aria-label="Пошаговый порядок действий" className="space-y-2.5">
				<h3 className="m-0 text-sm font-semibold text-[var(--ink)]">
					Как работать в разделе
				</h3>
				<ol className="m-0 p-0 list-none space-y-2">
					{article.steps.map((step) => {
						const isActive = activeStepNumber === step.number;
						return (
							<li
								key={step.number}
								data-testid={`kb-article-step-${article.id}-${step.number}`}
								data-active={isActive ? "true" : "false"}
								onMouseEnter={() => setActiveStepNumber(step.number)}
								onClick={() => setActiveStepNumber(step.number)}
								className={[
									"flex items-start gap-3 p-3 rounded-xl border transition-colors cursor-pointer",
									isActive
										? "border-[var(--primary)] bg-[var(--primary-soft)]/35"
										: "border-[var(--line)] bg-[var(--paper-soft)] hover:border-[var(--line-strong)]",
								].join(" ")}
							>
								<span
									className={[
										"w-6 h-6 rounded-full inline-flex items-center justify-center text-xs font-bold shrink-0 mt-0.5",
										isActive || step.number <= 3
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
						);
					})}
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

			{/* 6. 1 Primary CTA + Спросить ассистента + Тренажёр */}
			<div
				className={[
					"flex flex-wrap items-center gap-2 pt-1",
					compact ? "justify-start" : "justify-between",
				].join(" ")}
			>
				<div className="flex flex-wrap items-center gap-2 max-md:w-full">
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

					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={handleAskAssistant}
						leftIcon={<Sparkles className="w-4 h-4 shrink-0" />}
						className="max-md:w-full"
						data-testid={`kb-ask-assistant-${article.id}`}
					>
						Спросить ассистента по этому разделу
					</DenteButton>
				</div>

				{onLaunchTour ? (
					<DenteButton
						type="button"
						variant="ghost"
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
