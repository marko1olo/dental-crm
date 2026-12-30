import { Eye, ShieldCheck } from "lucide-react";
import { useState } from "react";
import {
	fetchCampaignConsentsByPatientApi,
	renderCommunicationTemplateApi,
} from "../../../services/communicationsApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { useAppStore } from "../../../store/appStore";
import { showToast } from "../../GlobalToast";
import { DenteBadge, DenteButton, DenteInput, DenteSelect } from "../../ui";
import { CampaignAudienceFilter, CampaignQuickPresets } from "./CampaignAudienceFilter.js";
import { type TemplateOption, type TemplateVariable, channelLabels } from "./types.js";

export type CampaignEditorProps = {
	templates: TemplateOption[];
	title: string; setTitle: (title: string) => void;
	templateId: string; setTemplateId: (id: string) => void;
	scope: "service" | "marketing"; setScope: (scope: "service" | "marketing") => void;
	monthsSinceVisit: string; setMonthsSinceVisit: (months: string) => void;
	excludeBooked: boolean; setExcludeBooked: (exclude: boolean) => void;
	busy: boolean; createCampaign: () => Promise<void>; variables: TemplateVariable[];
};

export function CampaignEditor({
	templates, title, setTitle, templateId, setTemplateId,
	scope, setScope, monthsSinceVisit, setMonthsSinceVisit,
	excludeBooked, setExcludeBooked, busy, createCampaign, variables,
}: CampaignEditorProps) {
	const patients = useAppStore((s) => s.dashboard?.patients ?? []);
	const [renderedPreviewText, setRenderedPreviewText] = useState<string | null>(null);
	const [previewLoading, setPreviewLoading] = useState(false);
	const [consentPatientId, setConsentPatientId] = useState("");
	const [consentsResult, setConsentsResult] = useState<readonly Record<string, unknown>[] | null>(null);
	const [consentsLoading, setConsentsLoading] = useState(false);

	const handleRenderTemplatePreview = async () => {
		const selected = templates.find((t) => t.id === templateId) ?? templates[0];
		if (!selected) {
			showToast("Выберите шаблон сообщения для предпросмотра", "info");
			return;
		}
		setPreviewLoading(true);
		try {
			const res = await renderCommunicationTemplateApi({
				templateId: selected.id,
				channel: selected.channel,
				allowPreviewFallback: true,
			});
			const text =
				typeof res.result.renderedText === "string"
					? res.result.renderedText
					: typeof res.result.text === "string"
						? res.result.text
						: "Шаблон проверен сервером и готов к отправке.";
			setRenderedPreviewText(text);
		} catch (err: unknown) {
			clientLogger.warn("[CampaignEditor] Template render preview failed", err);
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось сформировать предпросмотр шаблона.",
				"error",
			);
		} finally {
			setPreviewLoading(false);
		}
	};

	const handleCheckPatientConsents = async () => {
		const targetId = consentPatientId || patients[0]?.id || "";
		if (!targetId) {
			showToast("Выберите пациента для проверки согласий", "info");
			return;
		}
		setConsentPatientId(targetId);
		setConsentsLoading(true);
		try {
			const res = await fetchCampaignConsentsByPatientApi(targetId);
			setConsentsResult(res.consents);
		} catch (err: unknown) {
			clientLogger.warn("[CampaignEditor] Check consents failed", err);
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось проверить согласия пациента на рассылки.",
				"error",
			);
		} finally {
			setConsentsLoading(false);
		}
	};

	return (
		<>
			<h3 className="ops-section-title">Новая рассылка</h3>
			{templates.length === 0 ? (
				<p className="ops-empty">
					Нет активных шаблонов — сначала создайте шаблон для нужного канала.
				</p>
			) : (
				<>
					<CampaignQuickPresets
						onApplyPreset={({ title: t, scope: s, months: m, excludeBooked: e }) => {
							setTitle(t); setScope(s); setMonthsSinceVisit(m); setExcludeBooked(e);
						}}
					/>
					<div className="ops-toolbar">
						<div className="ops-field ops-field--grow min-w-[200px]">
							<DenteInput
								id="campaign-title"
								label="Название"
								type="text"
								value={title}
								onChange={(e) => setTitle(e.target.value)}
								placeholder="Приглашение на осмотр"
							/>
						</div>
						<div className="ops-field min-w-[200px]">
							<DenteSelect
								id="campaign-template"
								label="Шаблон"
								value={templateId}
								placeholder="Выберите шаблон"
								options={templates.map((template) => ({
									value: template.id,
									label: `${template.title} · ${channelLabels[template.channel] ?? template.channel}`,
								}))}
								onChange={setTemplateId}
							/>
						</div>
						<CampaignAudienceFilter
							scope={scope} setScope={setScope}
							monthsSinceVisit={monthsSinceVisit} setMonthsSinceVisit={setMonthsSinceVisit}
							excludeBooked={excludeBooked} setExcludeBooked={setExcludeBooked}
						/>
						<DenteButton
							variant="secondary"
							type="button"
							size="sm"
							loading={previewLoading}
							onClick={() => void handleRenderTemplatePreview()}
							data-testid="campaign-render-preview-btn"
							leftIcon={<Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							Предпросмотр шаблона
						</DenteButton>
						<DenteButton
							variant="secondary"
							type="button"
							loading={busy}
							disabled={busy}
							clinicalAutonomy={false}
							onClick={() => void createCampaign()}
						>
							Создать и посмотреть получателей
						</DenteButton>
						{renderedPreviewText ? (
							<div
								className="w-full rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 text-xs text-[var(--ink)]"
								data-testid="campaign-rendered-preview-box"
							>
								<strong className="block mb-1 text-[var(--ink-muted)]">
									Пример текста сообщения для пациента:
								</strong>
								<p className="m-0 whitespace-pre-wrap">{renderedPreviewText}</p>
							</div>
						) : null}
						{variables.length > 0 && (
							<p className="ops-hint ops-variable-catalog__title">
								<strong>Доступные переменные шаблонов:</strong>{" "}
								{variables.map((v) => `{${v.key}} (${v.label})`).join(", ")}
							</p>
						)}
					</div>
					<details className="mt-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3">
						<summary className="cursor-pointer text-xs font-semibold text-[var(--ink)] inline-flex items-center gap-1.5 select-none">
							<ShieldCheck className="w-3.5 h-3.5 text-[var(--primary-text)]" aria-hidden="true" />
							<span>Проверить согласие пациента перед рассылкой</span>
						</summary>
						<div className="mt-2.5 flex flex-wrap items-end gap-2">
							<div className="min-w-[220px] flex-1">
								<DenteSelect
									label="Пациент"
									ariaLabel="Выберите пациента для проверки согласий"
									value={consentPatientId}
									placeholder="Выберите пациента"
									onChange={setConsentPatientId}
									options={patients
										.slice(0, 50)
										.map((p) => ({
											value: p.id,
											label: p.fullName?.trim() || p.phone?.trim() || "",
										}))
										.filter((opt) => opt.label.length > 0)}
								/>
							</div>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={consentsLoading}
								onClick={() => void handleCheckPatientConsents()}
								data-testid="campaign-check-consents-btn"
							>
								Проверить согласия
							</DenteButton>
						</div>
						{consentsResult !== null ? (
							<div className="mt-2 flex flex-wrap gap-1.5" data-testid="campaign-consents-result">
								{consentsResult.length === 0 ? (
									<span className="text-xs text-[var(--ink-muted)]">
										Отдельных записей о согласии на рассылки у пациента пока нет.
									</span>
								) : (
									consentsResult.map((c, idx) => {
										const ch = typeof c.channel === "string" ? c.channel : "канал";
										const granted = c.granted === true || c.status === "granted";
										return (
											<DenteBadge
												key={`${ch}-${idx}`}
												tone={granted ? "success" : "warning"}
											>
												{channelLabels[ch] ?? ch}: {granted ? "разрешено" : "отозвано"}
											</DenteBadge>
										);
									})
								)}
							</div>
						) : null}
					</details>
				</>
			)}
		</>
	);
}

export default CampaignEditor;
