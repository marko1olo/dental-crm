import React, { useState } from "react";
import {
	Clock,
	Copy,
	FileText,
	MessageSquare,
	Sparkles,
	ToggleLeft,
	ToggleRight,
} from "lucide-react";
import { showToast } from "../../GlobalToast.js";
import { DenteButton, DenteTextarea } from "../../ui";
import {
	DEFAULT_WHATSAPP_TEMPLATES,
	type WhatsappNotificationTemplate,
} from "./types.js";

export interface WhatsappTemplatesSectionProps {
	templates?: WhatsappNotificationTemplate[];
	onUpdateTemplate?: (template: WhatsappNotificationTemplate) => void;
	clinicPhone?: string | null | undefined;
}

export function WhatsappTemplatesSection({
	templates = DEFAULT_WHATSAPP_TEMPLATES,
	onUpdateTemplate,
	clinicPhone,
}: WhatsappTemplatesSectionProps) {
	const [activeTemplateId, setActiveTemplateId] = useState<string>("reminder_24h");
	const [localTemplates, setLocalTemplates] =
		useState<WhatsappNotificationTemplate[]>(templates);
	const isPersisted = typeof onUpdateTemplate === "function";

	const activeTemplate: WhatsappNotificationTemplate | undefined =
		localTemplates.find((t) => t.id === activeTemplateId) ??
		localTemplates[0] ??
		DEFAULT_WHATSAPP_TEMPLATES[0];
	if (!activeTemplate) return null;

	const handleContentChange = (newContent: string) => {
		if (!onUpdateTemplate) return;
		const updated = localTemplates.map((t) =>
			t.id === activeTemplate.id ? { ...t, content: newContent } : t,
		);
		setLocalTemplates(updated);
		const current = updated.find((t) => t.id === activeTemplate.id);
		if (current) {
			onUpdateTemplate(current);
		}
	};

	const handleToggleButtons = () => {
		if (!onUpdateTemplate) return;
		const updated = localTemplates.map((t) =>
			t.id === activeTemplate.id
				? { ...t, interactiveButtonsEnabled: !t.interactiveButtonsEnabled }
				: t,
		);
		setLocalTemplates(updated);
		const current = updated.find((t) => t.id === activeTemplate.id);
		if (current) {
			onUpdateTemplate(current);
		}
	};

	const insertVariable = (variable: string) => {
		if (!isPersisted) return;
		const newContent = `${activeTemplate.content} ${variable}`;
		handleContentChange(newContent);
		showToast(`Переменная ${variable} добавлена в шаблон`, "info");
	};

	// Рендер живого предпросмотра с подстановкой реального телефона клиники или явной метки переменной
	const resolvedClinicPhone =
		typeof clinicPhone === "string" && clinicPhone.trim().length > 0
			? clinicPhone.trim()
			: "[Телефон клиники из карточки]";

	const renderPreview = (content: string) => {
		return content
			.replace(/\{\{patient_name\}\}/g, "[Имя пациента]")
			.replace(/\{\{doctor\}\}/g, "[ФИО врача]")
			.replace(/\{\{time\}\}/g, "[Дата и время визита]")
			.replace(/\{\{clinic_phone\}\}/g, resolvedClinicPhone);
	};

	return (
		<div
			className="whatsapp-templates-section"
			data-testid="whatsapp-templates-section"
			style={{
				display: "flex",
				flexDirection: "column",
				gap: "14px",
				padding: "16px",
				background: "var(--paper-soft)",
				border: "1px solid var(--line)",
				borderRadius: "10px",
				fontSize: "13px",
				marginBottom: "16px",
			}}
		>
			<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
				<div>
					<div style={{ fontWeight: 700, color: "var(--ink)", fontSize: "14px", display: "flex", alignItems: "center", gap: "8px" }}>
						<MessageSquare size={16} className="text-teal-600" />
						<span>Шаблоны сервисных напоминаний и подтверждений</span>
					</div>
					<div style={{ fontSize: "12px", color: "var(--muted)" }}>
						Примеры текстов для напоминаний о визите и ухода после приёма
					</div>
				</div>

				<div className="flex gap-1.5">
					{localTemplates.map((tpl) => (
						<DenteButton
							key={tpl.id}
							type="button"
							variant={activeTemplateId === tpl.id ? "secondary" : "ghost"}
							size="sm"
							className={activeTemplateId === tpl.id ? "border-[var(--primary)] bg-[var(--paper)] font-semibold" : ""}
							onClick={() => setActiveTemplateId(tpl.id)}
							leftIcon={<Clock size={12} />}
						>
							<span>{tpl.timing === "24h_before" ? "24 часа" : tpl.timing === "2h_before" ? "2 часа" : "Памятка"}</span>
						</DenteButton>
					))}
				</div>
			</div>

			{!isPersisted ? (
				<p className="m-0 text-xs text-[var(--muted)]" data-testid="whatsapp-templates-readonly-notice">
					Режим просмотра образцов. Изменить и сохранить боевые шаблоны рассылок можно в разделе «Интеграции → Шаблоны».
				</p>
			) : null}

			<div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "14px" }}>
				{/* Левая колонка: Текстовый редактор шаблона */}
				<div className="flex flex-col gap-2">
					<DenteTextarea
						label={`Текст сообщения (${activeTemplate.title})`}
						rows={4}
						readOnly={!isPersisted}
						value={activeTemplate.content}
						onChange={(e) => handleContentChange(e.target.value)}
						data-testid="template-textarea"
					/>

					{/* Быстрые чипы вставки переменных */}
					{isPersisted ? (
						<div>
							<span style={{ fontSize: "11px", color: "var(--muted)", marginRight: "6px" }}>Вставить переменную:</span>
							<div className="flex flex-wrap gap-1.5 mt-1">
								{["{{patient_name}}", "{{doctor}}", "{{time}}", "{{clinic_phone}}"].map((variable) => (
									<DenteButton
										key={variable}
										type="button"
										variant="secondary"
										size="sm"
										className="!h-7 !min-h-0 px-2 text-[11px]"
										onClick={() => insertVariable(variable)}
									>
										{variable}
									</DenteButton>
								))}
							</div>
						</div>
					) : null}

					{/* Переключатель интерактивных кнопок Да/Нет */}
					<div
						style={{
							display: "flex",
							alignItems: "center",
							justifyContent: "space-between",
							padding: "8px 12px",
							background: "var(--paper)",
							borderRadius: "6px",
							border: "1px solid var(--line)",
							marginTop: "4px",
						}}
					>
						<span style={{ fontSize: "12px", fontWeight: 500 }}>Кнопки ответа (Да / Перенести)</span>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							disabled={!isPersisted}
							onClick={handleToggleButtons}
							className={`!p-1 ${activeTemplate.interactiveButtonsEnabled ? "text-[var(--primary)]" : "text-[var(--muted)]"}`}
							aria-label="Включить кнопки ответа"
						>
							{activeTemplate.interactiveButtonsEnabled ? (
								<ToggleRight size={26} />
							) : (
								<ToggleLeft size={26} />
							)}
						</DenteButton>
					</div>
				</div>

				{/* Правая колонка: Предпросмотр бабла WhatsApp */}
				<div
					data-testid="template-preview-box"
					style={{
						display: "flex",
						flexDirection: "column",
						gap: "8px",
						padding: "12px",
						background: "var(--paper)",
						borderRadius: "8px",
						border: "1px solid var(--line)",
					}}
				>
					<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
						<span style={{ fontSize: "11px", color: "var(--muted)", fontWeight: 600 }}>
							Предпросмотр сообщения у пациента
						</span>
						<span style={{ fontSize: "11px", color: "var(--teal)", fontWeight: 500 }}>WhatsApp</span>
					</div>

					{/* Имитация зеленого бабла мессенджера */}
					<div
						style={{
							padding: "12px 14px",
							background: "rgba(16, 185, 129, 0.08)",
							border: "1px solid rgba(16, 185, 129, 0.25)",
							borderRadius: "10px 10px 10px 2px",
							fontSize: "13px",
							lineHeight: 1.45,
							color: "var(--ink)",
							marginTop: "4px",
						}}
					>
						{renderPreview(activeTemplate.content)}
						<div style={{ textAlign: "right", fontSize: "10px", color: "var(--muted)", marginTop: "4px" }}>
							12:00 ✓✓
						</div>
					</div>

					{/* Интерактивные кнопки WhatsApp */}
					{activeTemplate.interactiveButtonsEnabled && (
						<div style={{ display: "flex", flexDirection: "column", gap: "4px", marginTop: "4px" }}>
							<div
								style={{
									padding: "6px 12px",
									background: "var(--paper-soft)",
									border: "1px solid var(--line)",
									borderRadius: "6px",
									textAlign: "center",
									fontSize: "12px",
									fontWeight: 600,
									color: "var(--teal)",
								}}
							>
								✅ Да, подтверждаю визит
							</div>
							<div
								style={{
									padding: "6px 12px",
									background: "var(--paper-soft)",
									border: "1px solid var(--line)",
									borderRadius: "6px",
									textAlign: "center",
									fontSize: "12px",
									fontWeight: 500,
									color: "var(--muted)",
								}}
							>
								🔄 Перенести приём
							</div>
						</div>
					)}
				</div>
			</div>
		</div>
	);
}
