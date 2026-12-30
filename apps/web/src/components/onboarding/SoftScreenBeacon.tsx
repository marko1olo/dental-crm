/**
 * apps/web/src/components/onboarding/SoftScreenBeacon.tsx
 *
 * Слой 3а Онбординга 2.0 (Wave W81, 08T §2.1): добровольный мягкий маячок «Показать на экране».
 * ЖЕЛЕЗНЫЕ ПРАВИЛА (ZERO-OVERLAP ПО КОНСТРУКЦИИ):
 * - НИКАКОГО затемняющего backdrop на весь экран и НИКАКОГО перехвата кликов.
 * - Сама карточка маячка рендерится строго В ПОТОКЕ (position: static) под TopBar внутри `#workspace-content`
 *   через `createPortal` (с прямым inline-фоллбэком в SSR/тестах) — 0px перекрытия фильтров, KPI-карточек,
 *   осей графиков и Thumb Zone CTA на 1440×900 и 390×844!
 * - Спокойная неблокирующая рамка `pointer-events-none` подсвечивает целевой элемент, если он найден.
 * - Уважает `.low-spec-mode` (без пульсирующих анимаций в экономном режиме).
 * - Мгновенно исчезает при любом клике по экрану или нажатии `Esc`.
 */

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpen, Sparkles, X } from "lucide-react";
import { emitClinicEvent, onClinicEvent } from "../../lib/clinicEventBus";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import {
	resolveKnowledgeArticleId,
	type KnowledgeArticleId,
} from "../help/knowledgeArticlesData";
import { DenteButton } from "../ui";

export interface SoftScreenBeaconRequest {
	readonly id: string;
	readonly title: string;
	readonly description: string;
	readonly targetSelector?: string | undefined;
	readonly articleId?: KnowledgeArticleId | undefined;
}

type BeaconListener = (request: SoftScreenBeaconRequest | null) => void;

let activeBeaconRequest: SoftScreenBeaconRequest | null = null;

export function triggerSoftScreenBeacon(request: SoftScreenBeaconRequest): void {
	activeBeaconRequest = request;
	emitClinicEvent("ui:soft-screen-beacon", {
		id: request.id,
		title: request.title,
		description: request.description,
		...(request.targetSelector !== undefined ? { targetSelector: request.targetSelector } : {}),
		...(request.articleId !== undefined ? { articleId: request.articleId } : {}),
	});
}

export function dismissSoftScreenBeacon(): void {
	if (activeBeaconRequest === null) return;
	activeBeaconRequest = null;
	emitClinicEvent("ui:soft-screen-beacon", null);
}

export function getActiveSoftScreenBeacon(): SoftScreenBeaconRequest | null {
	return activeBeaconRequest;
}

export function subscribeSoftScreenBeacon(listener: BeaconListener): () => void {
	return onClinicEvent("ui:soft-screen-beacon", (payload) => {
		if (!payload) {
			activeBeaconRequest = null;
			listener(null);
			return;
		}
		const normalized: SoftScreenBeaconRequest = {
			id: payload.id,
			title: payload.title,
			description: payload.description,
			...(payload.targetSelector !== undefined ? { targetSelector: payload.targetSelector } : {}),
			...(payload.articleId !== undefined
				? { articleId: resolveKnowledgeArticleId(payload.articleId) }
				: {}),
		};
		activeBeaconRequest = normalized;
		listener(normalized);
	});
}

interface TargetBox {
	readonly top: number;
	readonly left: number;
	readonly width: number;
	readonly height: number;
}

function measureTargetSelector(selector: string | undefined): TargetBox | null {
	if (typeof document === "undefined" || typeof window === "undefined" || !selector) {
		return null;
	}
	const parts = selector
		.split(",")
		.map((part) => part.trim())
		.filter((part) => part.length > 0);

	for (const part of parts) {
		const el = document.querySelector(part);
		if (!el) continue;
		const rect = el.getBoundingClientRect();
		if (rect.width >= 24 && rect.height >= 20) {
			return {
				top: Math.max(8, rect.top - 4),
				left: Math.max(8, rect.left - 4),
				width: Math.min(window.innerWidth - 16, rect.width + 8),
				height: Math.min(window.innerHeight - 16, rect.height + 8),
			};
		}
	}
	return null;
}

export interface SoftScreenBeaconProps {
	readonly initialRequest?: SoftScreenBeaconRequest | null | undefined;
	readonly onOpenArticle?: ((articleId: KnowledgeArticleId) => void) | undefined;
}

export const SoftScreenBeacon: React.FC<SoftScreenBeaconProps> = React.memo(({
	initialRequest = null,
	onOpenArticle,
}) => {
	const [request, setRequest] = useState<SoftScreenBeaconRequest | null>(
		() => initialRequest ?? activeBeaconRequest,
	);
	const [targetBox, setTargetBox] = useState<TargetBox | null>(null);
	const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

	useEffect(() => {
		if (initialRequest !== undefined && initialRequest !== null) {
			setRequest(initialRequest);
		}
	}, [initialRequest]);

	useEffect(() => {
		return subscribeSoftScreenBeacon((next) => {
			setRequest(next);
		});
	}, []);

	useEffect(() => {
		if (!request || typeof document === "undefined") {
			setPortalTarget(null);
			return;
		}

		let createdSlot: HTMLDivElement | null = null;

		const mountSlotInWorkspace = (workspace: HTMLElement) => {
			const existingSlot = workspace.querySelector<HTMLDivElement>(
				'[data-dente-soft-beacon-slot="true"]',
			);
			if (existingSlot) {
				setPortalTarget(existingSlot);
				return;
			}
			const slot = document.createElement("div");
			slot.setAttribute("data-dente-soft-beacon-slot", "true");
			slot.className = "w-full shrink-0 empty:hidden";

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
	}, [request]);

	useEffect(() => {
		if (!request) {
			setTargetBox(null);
			return;
		}
		const updateBox = () => {
			setTargetBox(measureTargetSelector(request.targetSelector));
		};
		updateBox();
		const timerId = window.setTimeout(updateBox, 180);

		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				dismissSoftScreenBeacon();
				setRequest(null);
			}
		};

		const handlePointerDismiss = (event: MouseEvent) => {
			const target = event.target;
			if (
				target instanceof Element &&
				target.closest('[data-testid="soft-screen-beacon-card"]')
			) {
				return;
			}
			dismissSoftScreenBeacon();
			setRequest(null);
		};

		window.addEventListener("keydown", handleKeyDown);
		window.addEventListener("resize", updateBox);
		// Attach on next tick so the opening button click does not immediately dismiss the beacon
		const clickBindId = window.setTimeout(() => {
			document.addEventListener("mousedown", handlePointerDismiss, true);
		}, 120);

		return () => {
			window.clearTimeout(timerId);
			window.clearTimeout(clickBindId);
			window.removeEventListener("keydown", handleKeyDown);
			window.removeEventListener("resize", updateBox);
			document.removeEventListener("mousedown", handlePointerDismiss, true);
		};
	}, [request]);

	if (!request) {
		return null;
	}

	const isLowSpec =
		typeof document !== "undefined" &&
		document.documentElement.classList.contains("low-spec-mode");

	const handleClose = () => {
		dismissSoftScreenBeacon();
		setRequest(null);
	};

	const handleOpenArticle = () => {
		const articleId = request.articleId;
		handleClose();
		if (!articleId) return;
		if (onOpenArticle) {
			onOpenArticle(articleId);
			return;
		}
		useModalOrchestratorStore.getState().openStudio({
			kind: "knowledge_base",
			initialTab: articleId,
		});
	};

	/* Строго в нормальном потоке под TopBar (#workspace-content): 0px перекрытия фильтров, KPI и графиков */
	const inFlowBeaconCard = (
		<aside
			role="status"
			aria-live="polite"
			data-testid="soft-screen-beacon-card"
			data-beacon-mode="in-flow"
			className="mx-4 mt-2 mb-1 max-md:mx-3 max-md:mt-1.5 max-md:mb-1 shrink-0 rounded-xl border-2 border-[var(--primary)] bg-[var(--paper)] shadow-sm px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
		>
			<div className="flex items-start gap-2.5 min-w-0 flex-1">
				<span
					aria-hidden="true"
					className={[
						"w-2.5 h-2.5 rounded-full bg-[var(--primary)] shrink-0 mt-1.5",
						isLowSpec ? "" : "animate-pulse ring-4 ring-[var(--teal-ring)]",
					]
						.filter(Boolean)
						.join(" ")}
				/>
				<Sparkles className="w-4 h-4 text-[var(--primary-text)] shrink-0 mt-0.5" aria-hidden="true" />
				<div className="min-w-0 flex-1 space-y-0.5">
					<h4 className="m-0 text-xs sm:text-sm font-semibold text-[var(--ink)] leading-snug">
						{request.title}
					</h4>
					<p className="m-0 text-xs text-[var(--ink-muted)] leading-snug">
						{request.description}
					</p>
				</div>
			</div>

			<div className="flex items-center gap-1.5 shrink-0 max-sm:w-full max-sm:justify-end">
				{request.articleId ? (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleOpenArticle}
						leftIcon={<BookOpen className="w-3.5 h-3.5 shrink-0" />}
						data-testid="soft-screen-beacon-article-btn"
					>
						Открыть разбор
					</DenteButton>
				) : null}
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={handleClose}
					data-testid="soft-screen-beacon-ok-btn"
				>
					Понятно
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={handleClose}
					aria-label="Скрыть маячок"
					data-testid="soft-screen-beacon-close-btn"
					leftIcon={<X className="w-4 h-4 shrink-0" />}
				/>
			</div>
		</aside>
	);

	const hasLiveWorkspace =
		typeof document !== "undefined" && Boolean(document.getElementById("workspace-content"));

	return (
		<>
			{/* Спокойная неблокирующая рамка вокруг целевого блока (0% затемнения, 0% перехвата кликов) */}
			{targetBox ? (
				<div
					aria-hidden="true"
					data-testid="soft-screen-beacon-ring"
					style={{
						top: `${targetBox.top}px`,
						left: `${targetBox.left}px`,
						width: `${targetBox.width}px`,
						height: `${targetBox.height}px`,
					}}
					className={[
						"pointer-events-none fixed z-[185] rounded-xl border-2 border-[var(--primary)] shadow-md",
						isLowSpec ? "" : "ring-4 ring-[var(--teal-ring)] animate-pulse",
					]
						.filter(Boolean)
						.join(" ")}
				/>
			) : null}

			{portalTarget
				? createPortal(inFlowBeaconCard, portalTarget)
				: hasLiveWorkspace
					? null
					: inFlowBeaconCard}
		</>
	);
});

SoftScreenBeacon.displayName = "SoftScreenBeacon";
