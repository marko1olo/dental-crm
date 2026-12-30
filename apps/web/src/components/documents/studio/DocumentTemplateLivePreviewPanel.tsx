/**
 * DocumentTemplateLivePreviewPanel.tsx — Серверный предпросмотр шаблона и справочник полей подстановки.
 * Подключает fetchDocumentTemplateVariablesApi, fetchDocumentTemplateByIdApi и renderDocumentTemplateApi.
 */

import React, { useCallback, useEffect, useState } from "react";
import { FileCode2, RefreshCw, Sparkles } from "lucide-react";
import {
	fetchDocumentTemplateByIdApi,
	fetchDocumentTemplateVariablesApi,
	renderDocumentTemplateApi,
	type DocumentTemplateDetail,
	type DocumentTemplateVariableDomain,
} from "../../../services/documentsApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { DenteButton } from "../../ui/index.js";

export interface DocumentTemplateLivePreviewPanelProps {
	readonly templateAlias: string;
	readonly patientId?: string | undefined;
	readonly onRenderedText?: ((renderedText: string) => void) | undefined;
	readonly onNotify?: ((message: string, type: "success" | "error" | "info") => void) | undefined;
}

function extractRenderedText(payload: Record<string, unknown>): string {
	for (const key of ["renderedText", "text", "renderedHtml", "html", "content"]) {
		const candidate = payload[key];
		if (typeof candidate === "string" && candidate.trim().length > 0) {
			return candidate.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
		}
	}
	return "";
}

export const DocumentTemplateLivePreviewPanel: React.FC<DocumentTemplateLivePreviewPanelProps> = ({
	templateAlias,
	patientId,
	onRenderedText,
	onNotify,
}) => {
	const [isExpanded, setIsExpanded] = useState(false);
	const [templateDetail, setTemplateDetail] = useState<DocumentTemplateDetail | null>(null);
	const [variableDomains, setVariableDomains] = useState<DocumentTemplateVariableDomain[]>([]);
	const [isLoadingMeta, setIsLoadingMeta] = useState(false);
	const [isRendering, setIsRendering] = useState(false);
	const [previewSnippet, setPreviewSnippet] = useState<string | null>(null);
	const [errorText, setErrorText] = useState<string | null>(null);

	const loadTemplateMetadata = useCallback(
		async (signal?: AbortSignal) => {
			setIsLoadingMeta(true);
			setErrorText(null);
			try {
				const [varsResult, detailResult] = await Promise.allSettled([
					fetchDocumentTemplateVariablesApi(signal ? { signal } : undefined),
					fetchDocumentTemplateByIdApi(templateAlias, signal ? { signal } : undefined),
				]);
				if (signal?.aborted) return;
				if (varsResult.status === "fulfilled") {
					setVariableDomains(varsResult.value.domains);
				} else {
					clientLogger.warn("[DocumentTemplateLivePreviewPanel] Failed to fetch template variables", varsResult.reason);
				}
				if (detailResult.status === "fulfilled") {
					setTemplateDetail(detailResult.value);
				} else {
					setTemplateDetail(null);
					clientLogger.warn("[DocumentTemplateLivePreviewPanel] Failed to fetch template detail", detailResult.reason);
				}
				if (varsResult.status === "rejected" && detailResult.status === "rejected") {
					setErrorText("Не удалось загрузить параметры шаблона с сервера. Нажмите «Обновить».");
				}
			} finally {
				if (!signal?.aborted) {
					setIsLoadingMeta(false);
				}
			}
		},
		[templateAlias],
	);

	useEffect(() => {
		if (!isExpanded) return;
		const controller = new AbortController();
		void loadTemplateMetadata(controller.signal);
		return () => controller.abort();
	}, [isExpanded, loadTemplateMetadata]);

	const handleRenderPreview = async () => {
		setIsRendering(true);
		setErrorText(null);
		try {
			const rendered = await renderDocumentTemplateApi(templateAlias, {
				...(patientId?.trim() ? { patientId: patientId.trim() } : {}),
			});
			const plain = extractRenderedText(rendered);
			setPreviewSnippet(plain || "Бланк сформирован сервером без дополнительных замечаний.");
			if (plain && onRenderedText) {
				onRenderedText(plain);
			}
			onNotify?.("Предпросмотр по шаблону обновлён", "success");
		} catch (err: unknown) {
			clientLogger.warn("[DocumentTemplateLivePreviewPanel] Render failed", err, {
				module: "DocumentTemplateLivePreviewPanel",
				templateAlias,
			});
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось сформировать предпросмотр шаблона. Повторите попытку.";
			setErrorText(msg);
			onNotify?.(msg, "error");
		} finally {
			setIsRendering(false);
		}
	};

	const totalVariablesCount = variableDomains.reduce((sum, dom) => sum + dom.variables.length, 0);

	return (
		<div
			className="dente-signature-pad-box"
			data-testid="document-template-live-preview-panel"
		>
			<div className="flex items-center justify-between gap-2">
				<span className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
					<FileCode2 size={14} className="text-[var(--primary-text)] shrink-0" />
					<span>Реквизиты и текст бланка</span>
				</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setIsExpanded((prev) => !prev)}
					data-testid="btn-toggle-template-live-preview"
					className="text-xs text-[var(--primary-text)] hover:underline"
				>
					{isExpanded ? "Скрыть" : "Открыть"}
				</DenteButton>
			</div>

			{isExpanded && (
				<div className="mt-2 space-y-2">
					<div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)]">
						<span className="truncate">
							{templateDetail?.name
								? `Шаблон: ${templateDetail.name}`
								: isLoadingMeta
									? "Загружаем сведения о шаблоне"
									: "Стандартный бланк клиники"}
						</span>
						<div className="flex items-center gap-1.5">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => {
									void loadTemplateMetadata();
								}}
								disabled={isLoadingMeta}
								data-testid="btn-refresh-template-meta"
								leftIcon={<RefreshCw size={12} className={isLoadingMeta ? "animate-spin" : ""} />}
							>
								<span>Обновить</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								disabled={isRendering}
								onClick={() => {
									void handleRenderPreview();
								}}
								data-testid="btn-render-template-preview"
								leftIcon={<Sparkles size={12} />}
							>
								<span>{isRendering ? "Формируем" : "Предпросмотр с сервера"}</span>
							</DenteButton>
						</div>
					</div>

					{variableDomains.length > 0 && (
						<div
							className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-2 space-y-1.5"
							data-testid="template-variables-list"
						>
							<div className="text-[11px] font-semibold text-[var(--ink)]">
								Автополя подстановки ({totalVariablesCount})
							</div>
							<div className="flex flex-wrap gap-1">
								{variableDomains.slice(0, 4).flatMap((domain) =>
									domain.variables.slice(0, 3).map((variable) => (
										<span
											key={`${domain.domain}-${variable.token}`}
											className="px-1.5 py-0.5 rounded bg-[var(--paper)] border border-[var(--line)] text-[10px] text-[var(--ink-muted)]"
											title={variable.description || variable.name}
										>
											{variable.name}
										</span>
									)),
								)}
							</div>
						</div>
					)}

					{previewSnippet && (
						<div
							className="rounded-lg border border-[var(--line)] bg-[var(--paper)] p-2 text-[11px] text-[var(--ink)] max-h-24 overflow-y-auto"
							data-testid="template-rendered-snippet"
						>
							{previewSnippet.slice(0, 360)}
						</div>
					)}

					{errorText && (
						<div
							className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-700 dark:text-rose-300"
							role="alert"
						>
							{errorText}
						</div>
					)}
				</div>
			)}
		</div>
	);
};
