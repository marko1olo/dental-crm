/**
 * apps/web/src/components/onboarding/ContextualScreenHint.tsx
 *
 * Слой 3б Онбординга 2.0 (Wave W81, 08T §2.1): деликатная 1-разовая контекстная подсказка в ПОТОКЕ документа.
 * ФИКС R2-01 + VH-05 + 04b_sanpin (ZERO OVERLAP ПО КОНСТРУКЦИИ):
 * - НОЛЬ `position: fixed` и НОЛЬ плавающих наездов на сайдбар («Планшет пациенту»),
 *   табы (`[ Журналы стерилизации | Сканер ]`), `steps-nav` (`#visit`), графики (`#analytics`) и Thumb Zone Sticky CTA!
 * - Монтируется строго в нормальный flex-поток в конец `#workspace-content` через `createPortal`
 *   (с прямым inline-фоллбэком в SSR/тестах, когда `#workspace-content` отсутствует в DOM).
 * - Добавляет `0px` к высоте верхних шапок (`topChromeHeightPx`) и не перекрывает ни один элемент экрана.
 * - Кнопка «Понятно» / `[X]` навсегда скрывает подсказку для экрана (до нажатия «Показать подсказки снова» в Базе знаний).
 */

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpen, Lightbulb, X } from "lucide-react";
import { safeLocalStorageGetItem, safeLocalStorageSetItem } from "../../lib/safeLocalStorage";
import { clientLogger } from "../../services/logging/clientLogger";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import type { AppView } from "../../utils/routeUtils";
import type { KnowledgeArticleId } from "../help/knowledgeArticlesData";
import { ClinicalHelpHotkeyBadge } from "../help/helpCatalog/ClinicalHelpHotkeyBadge";
import { DenteButton } from "../ui";

export const CONTEXTUAL_HINTS_STORAGE_KEY = "dente_contextual_screen_hints_dismissed_v1";

export interface ContextualScreenHintSpec {
	readonly view: AppView;
	readonly title: string;
	readonly body: string;
	readonly hotkey?: string | undefined;
	readonly articleId: KnowledgeArticleId;
}

export const CONTEXTUAL_SCREEN_HINTS: Readonly<Partial<Record<AppView, ContextualScreenHintSpec>>> = {
	schedule: {
		view: "schedule",
		title: "Быстрая работа с расписанием",
		body: "Нажмите на свободный слот, чтобы создать запись, или перетащите карточку на другое время.",
		articleId: "schedule",
	},
	finance: {
		view: "finance",
		title: "Оплата частями и возврат",
		body: "Разделите сумму между наличными, картой, СБП и депозитом. Физлицам ИНН не нужен.",
		articleId: "cashbox",
	},
	imaging: {
		view: "imaging",
		title: "Очередь снимков и тёмный просмотрщик",
		body: "Спорные фамилии попадают в очередь непривязанных без дублей. В Darkroom линейка измеряет высоту кости.",
		articleId: "imaging_cbct",
	},
	inventory: {
		view: "inventory",
		title: "Тихое списание по техкарте",
		body: "Расходники списываются в фоне после приёма. Минусовой остаток не мешает врачу — внесите приход в конце смены.",
		articleId: "warehouse_sanpin",
	},
	scanner: {
		view: "scanner",
		title: "Пакетное закрытие цикла автоклава",
		body: "После проверки сухости пакетов и индикатора отметьте всю партию одной записью в журнале автоклавирования.",
		articleId: "warehouse_sanpin",
	},
};

type HintsResetListener = () => void;
const resetListeners = new Set<HintsResetListener>();

function readDismissedViews(): Set<string> {
	const raw = safeLocalStorageGetItem(CONTEXTUAL_HINTS_STORAGE_KEY);
	if (!raw) return new Set();
	try {
		const parsed: unknown = JSON.parse(raw);
		if (Array.isArray(parsed)) {
			return new Set(parsed.filter((item): item is string => typeof item === "string"));
		}
	} catch (err: unknown) {
		clientLogger.warn("[ContextualScreenHint] Failed to parse dismissed hints list", err);
		return new Set();
	}
	return new Set();
}

function writeDismissedViews(views: ReadonlySet<string>): void {
	safeLocalStorageSetItem(CONTEXTUAL_HINTS_STORAGE_KEY, JSON.stringify(Array.from(views)));
}

export function isContextualHintDismissed(view: AppView): boolean {
	return readDismissedViews().has(view);
}

export function dismissContextualHint(view: AppView): void {
	const next = readDismissedViews();
	next.add(view);
	writeDismissedViews(next);
}

export function resetAllContextualScreenHints(): void {
	safeLocalStorageSetItem(CONTEXTUAL_HINTS_STORAGE_KEY, "[]");
	for (const listener of Array.from(resetListeners)) {
		listener();
	}
}

export function subscribeContextualHintsReset(listener: HintsResetListener): () => void {
	resetListeners.add(listener);
	return () => {
		resetListeners.delete(listener);
	};
}

export interface ContextualScreenHintProps {
	readonly activeView: AppView;
	readonly suppressed?: boolean | undefined;
	readonly onOpenArticle?: ((articleId: KnowledgeArticleId) => void) | undefined;
	readonly onDismiss?: ((view: AppView) => void) | undefined;
}

export const ContextualScreenHint: React.FC<ContextualScreenHintProps> = React.memo(({
	activeView,
	suppressed = false,
	onOpenArticle,
	onDismiss,
}) => {
	const [dismissedViews, setDismissedViews] = useState<Set<string>>(() => readDismissedViews());
	const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

	useEffect(() => {
		return subscribeContextualHintsReset(() => {
			setDismissedViews(new Set());
		});
	}, []);

	const spec = CONTEXTUAL_SCREEN_HINTS[activeView];
	const isSuppressedInLiveWorkspace =
		activeView === "finance" &&
		typeof document !== "undefined" &&
		Boolean(document.getElementById("workspace-content"));
	const shouldMountSlot = Boolean(
		spec && !suppressed && !isSuppressedInLiveWorkspace && !dismissedViews.has(activeView),
	);

	useEffect(() => {
		if (typeof document === "undefined") return;
		if (!shouldMountSlot) {
			setPortalTarget(null);
			return;
		}

		let createdSlot: HTMLDivElement | null = null;

		const mountSlotInWorkspace = (workspace: HTMLElement) => {
			const existingSlot = workspace.querySelector<HTMLDivElement>(
				'[data-dente-contextual-hint-slot="true"]',
			);
			if (existingSlot) {
				setPortalTarget(existingSlot);
				return;
			}
			const slot = document.createElement("div");
			slot.setAttribute("data-dente-contextual-hint-slot", "true");
			slot.className = "w-full shrink-0 empty:hidden max-md:hidden";

			// Mount into dedicated empty React-owned slot (#workspace-inline-notices)
			// so React never reconciles foreign insertBefore/remove mutations inside #workspace-content.
			const dedicatedSlot = document.getElementById("workspace-inline-notices");
			if (dedicatedSlot) {
				dedicatedSlot.appendChild(slot);
				createdSlot = slot;
				setPortalTarget(slot);
				return;
			}
			const children = Array.from(workspace.children);
			let insertAfterIndex = -1;
			for (let i = 0; i < Math.min(children.length, 3); i += 1) {
				const child = children[i];
				if (!child) continue;
				const tag = child.tagName.toLowerCase();
				const cls = typeof child.className === "string" ? child.className : "";
				const testId = child.getAttribute("data-testid") ?? "";
				if (
					tag === "header" ||
					cls.includes("topbar") ||
					testId.includes("topbar") ||
					testId.includes("training-sandbox")
				) {
					insertAfterIndex = i;
				}
			}

			const referenceNode = children[insertAfterIndex + 1] ?? null;
			workspace.insertBefore(slot, referenceNode);
			createdSlot = slot;
			setPortalTarget(slot);
		};

		const existingWorkspace = document.getElementById("workspace-content");
		if (existingWorkspace) {
			mountSlotInWorkspace(existingWorkspace);
		} else if (typeof MutationObserver !== "undefined") {
			const observer = new MutationObserver(() => {
				const found = document.getElementById("workspace-content");
				if (found) {
					mountSlotInWorkspace(found);
					observer.disconnect();
				}
			});
			observer.observe(document.body, { childList: true, subtree: true });
			return () => {
				observer.disconnect();
				if (createdSlot) {
					createdSlot.remove();
				}
			};
		}

		return () => {
			if (createdSlot) {
				createdSlot.remove();
			}
		};
	}, [activeView, shouldMountSlot]);

	if (!spec || !shouldMountSlot) {
		return null;
	}

	const handleDismiss = () => {
		dismissContextualHint(activeView);
		setDismissedViews((prev) => {
			const next = new Set(prev);
			next.add(activeView);
			return next;
		});
		onDismiss?.(activeView);
	};

	const handleOpenDetails = () => {
		if (onOpenArticle) {
			onOpenArticle(spec.articleId);
			return;
		}
		useModalOrchestratorStore.getState().openStudio({
			kind: "knowledge_base",
			initialTab: spec.articleId,
		});
	};

	/* Строго в нормальном потоке под шапкой (#workspace-content): 0px overlap по конструкции, виден сразу без прокрутки */
	const inFlowBanner = (
		<aside
			role="note"
			aria-label={spec.title}
			data-testid={`contextual-screen-hint-${activeView}`}
			data-hint-mode="in-flow"
			className="mx-4 mt-1.5 mb-0.5 max-[769px]:hidden shrink-0 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-1 flex flex-wrap lg:flex-nowrap items-center justify-between gap-2"
		>
			<div className="flex items-center gap-2 min-w-0 flex-1">
				<Lightbulb className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
				<div className="min-w-0 flex-1 flex flex-wrap lg:flex-nowrap items-baseline gap-x-2 gap-y-0.5">
					<span className="text-xs font-semibold text-[var(--ink)] leading-snug shrink-0">
						{spec.title}
					</span>
					{spec.hotkey ? <ClinicalHelpHotkeyBadge hotkey={spec.hotkey} /> : null}
					<p className="m-0 text-xs text-[var(--ink-muted)] leading-snug min-w-0">
						{spec.body}
					</p>
				</div>
			</div>

			<div className="flex items-center gap-1 shrink-0 max-sm:w-full max-sm:justify-end">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={handleOpenDetails}
					leftIcon={<BookOpen className="w-3.5 h-3.5 shrink-0" />}
					className="text-[var(--primary)] max-[769px]:min-h-[44px] max-[769px]:h-11"
					data-testid={`contextual-hint-more-${activeView}`}
				>
					Подробнее
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleDismiss}
					className="max-[769px]:min-h-[44px] max-[769px]:h-11"
					data-testid={`contextual-hint-ok-${activeView}`}
				>
					Понятно
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={handleDismiss}
					aria-label="Скрыть подсказку"
					className="max-[769px]:min-h-[44px] max-[769px]:h-11 max-[769px]:min-w-[44px] max-[769px]:w-11"
					data-testid={`contextual-hint-close-${activeView}`}
					leftIcon={<X className="w-3.5 h-3.5 shrink-0" />}
				/>
			</div>
		</aside>
	);

	if (portalTarget) {
		return createPortal(inFlowBanner, portalTarget);
	}

	// Avoid 1-frame flash outside #workspace-content while slot mounts in live browser DOM;
	// keep direct inline fallback in SSR/jsdom unit tests where #workspace-content is absent.
	if (typeof document !== "undefined" && document.getElementById("workspace-content")) {
		return null;
	}

	return inFlowBanner;
});

ContextualScreenHint.displayName = "ContextualScreenHint";
