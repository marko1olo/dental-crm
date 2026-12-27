import React, { useState } from "react";
import { AlertCircle, Check, RefreshCw, Send } from "lucide-react";
import { isPlainRecord } from "../../../lib/apiResponseHandler.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { settingsRequestRawResult } from "../../../services/settingsApi.js";
import { showToast } from "../../GlobalToast.js";
import { DenteButton, DenteInput } from "../../ui";

export interface WhatsappTestMessageSectionProps {
	serverBaseUrl?: string | undefined;
}

export function WhatsappTestMessageSection({
	serverBaseUrl,
}: WhatsappTestMessageSectionProps) {
	const [testPhone, setTestPhone] = useState("");
	const [testMessage, setTestMessage] = useState(
		"Тестовое сообщение из DENTE CRM",
	);
	const [isSending, setIsSending] = useState(false);
	const [sendResult, setSendResult] = useState<{
		ok: boolean;
		message: string;
	} | null>(null);

	const handleSendTest = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!testPhone.trim()) {
			showToast("Укажите номер телефона получателя (+7...)", "warning");
			return;
		}

		try {
			setIsSending(true);
			setSendResult(null);
			const res = await settingsRequestRawResult(
				"POST",
				"/api/whatsapp/test-message",
				{
					phone: testPhone.trim(),
					message: testMessage.trim(),
				},
				serverBaseUrl ? { apiUrlPrefix: serverBaseUrl } : undefined,
			);

			const dataOk = isPlainRecord(res.data) && res.data.ok === true;
			const dataMessage =
				isPlainRecord(res.data) && typeof res.data.message === "string"
					? res.data.message
					: undefined;
			if (res.ok && dataOk) {
				setSendResult({
					ok: true,
					message: "Тестовое сообщение WhatsApp отправлено!",
				});
				showToast("Сообщение WhatsApp отправлено", "success");
			} else {
				setSendResult({
					ok: false,
					message: dataMessage || "Ошибка отправки WhatsApp",
				});
				showToast(dataMessage || "Ошибка отправки WhatsApp", "error");
			}
		} catch (err) {
			setSendResult({
				ok: false,
				message: `Ошибка сети: ${String(err)}`,
			});
			showToast("Ошибка сети при отправке", "error");
		} finally {
			setIsSending(false);
		}
	};

	return (
		<div
			className="whatsapp-test-message-section"
			data-testid="whatsapp-test-message-section"
			style={{
				display: "flex",
				flexDirection: "column",
				gap: "10px",
				padding: "16px",
				background: "var(--paper-soft)",
				border: "1px solid var(--line)",
				borderRadius: "10px",
				fontSize: "13px",
				marginBottom: "16px",
			}}
		>
			<div>
				<div
					style={{
						fontWeight: 700,
						color: "var(--ink)",
						fontSize: "14px",
						display: "flex",
						alignItems: "center",
						gap: "8px",
					}}
				>
					<Send size={15} className="text-teal-600" />
					<span>Тестовая отправка сообщения WhatsApp</span>
				</div>
				<div style={{ fontSize: "12px", color: "var(--muted)", marginTop: "2px" }}>
					Проверка отправки сообщений пациентам через рабочий номер или официальный WhatsApp Business
				</div>
			</div>

			<form
				onSubmit={handleSendTest}
				className="flex flex-wrap gap-2 items-center mt-1"
			>
				<div className="min-w-[180px]">
					<DenteInput
						type="tel"
						placeholder="+7 (999) 000-00-00"
						value={testPhone}
						onChange={(e) => setTestPhone(e.target.value)}
						aria-label="Номер телефона получателя"
					/>
				</div>

				<div className="flex-1 min-w-[220px]">
					<DenteInput
						type="text"
						placeholder="Текст тестового сообщения"
						value={testMessage}
						onChange={(e) => setTestMessage(e.target.value)}
						aria-label="Текст тестового сообщения"
					/>
				</div>

				<DenteButton
					type="submit"
					variant="secondary"
					disabled={isSending}
					leftIcon={isSending ? <RefreshCw size={14} className="animate-spin" /> : <Send size={14} />}
				>
					<span>Отправить тест</span>
				</DenteButton>
			</form>

			{sendResult && (
				<p
					className={`m-0 text-xs flex items-center gap-1.5 ${
						sendResult.ok ? "text-[var(--primary-text)]" : "text-[var(--bad-fg)]"
					}`}
				>
					{sendResult.ok ? <Check size={14} /> : <AlertCircle size={14} />}
					<span>{sendResult.message}</span>
				</p>
			)}
		</div>
	);
}
