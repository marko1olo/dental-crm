import { Cable, RefreshCw, Send } from "lucide-react";
import React, { useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteSelect,
	DenteStatusBanner,
} from "../../../../components/ui";
import {
	probeMessengerBridgeApi,
	sendViaMessengerBridgeApi,
	type MessengerBridgeProvider,
} from "../../../../services/communicationsApi";
import { clientLogger } from "../../../../services/logging/clientLogger";

const BRIDGE_PROVIDER_OPTIONS: ReadonlyArray<{
	readonly value: MessengerBridgeProvider;
	readonly label: string;
}> = [
	{ value: "wazzup24", label: "Wazzup24" },
	{ value: "radist", label: "Radist.Online" },
	{ value: "pact", label: "Pact" },
	{ value: "green_api", label: "Green-API" },
];

export const MessengerBridgesSettingsCard: React.FC = () => {
	const [provider, setProvider] = useState<MessengerBridgeProvider>("wazzup24");
	const [probing, setProbing] = useState(false);
	const [probeSummary, setProbeSummary] = useState<string | null>(null);
	const [probeError, setProbeError] = useState<string | null>(null);

	const [recipientDraft, setRecipientDraft] = useState("");
	const [messageDraft, setMessageDraft] = useState("");
	const [sending, setSending] = useState(false);

	const handleProbeBridge = async () => {
		setProbing(true);
		setProbeError(null);
		try {
			const res = await probeMessengerBridgeApi(provider);
			const ok = res.ok !== false;
			const msg =
				typeof res.humanMessageRu === "string" && res.humanMessageRu.trim()
					? res.humanMessageRu.trim()
					: ok
						? "Соединение со шлюзом подтверждено."
						: "Шлюз не ответил. Проверьте ключ доступа в хранилище.";
			setProbeSummary(msg);
			showToast(msg, ok ? "success" : "warning");
		} catch (err: unknown) {
			clientLogger.warn("[MessengerBridgesSettingsCard] Bridge probe failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось проверить соединение со шлюзом. Повторите попытку.";
			setProbeError(msg);
			showToast(msg, "error");
		} finally {
			setProbing(false);
		}
	};

	const handleSendTest = async () => {
		const recipient = recipientDraft.trim();
		const text = messageDraft.trim();
		if (!recipient || !text) {
			showToast("Укажите номер получателя и текст сообщения", "warning");
			return;
		}
		setSending(true);
		setProbeError(null);
		try {
			await sendViaMessengerBridgeApi(provider, {
				recipient,
				text,
				channel: "whatsapp",
				scope: "service",
			});
			setMessageDraft("");
			showToast("Тестовое сообщение отправлено через выбранный шлюз", "success");
		} catch (err: unknown) {
			clientLogger.warn("[MessengerBridgesSettingsCard] Bridge send failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось отправить сообщение через шлюз. Проверьте настройки и повторите.";
			setProbeError(msg);
			showToast(msg, "error");
		} finally {
			setSending(false);
		}
	};

	return (
		<DenteCard padding="md">
			<details data-testid="whatsapp-messenger-bridges-section">
				<summary className="cursor-pointer select-none flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-[var(--ink)]">
					<span className="inline-flex items-center gap-2">
						<Cable className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
						<span>Внешние мессенджер-шлюзы (Wazzup24, Radist, Pact, Green-API)</span>
					</span>
					<DenteBadge tone="neutral">Дополнительно</DenteBadge>
				</summary>

				<div className="mt-3 flex flex-col gap-3">
					<p className="text-xs text-[var(--ink-muted)] m-0">
						Проверьте соединение с внешним провайдером и отправьте пробное сервисное сообщение пациенту.
					</p>

					{probeError ? (
						<DenteStatusBanner
							tone="warning"
							message="Ошибка работы с внешним шлюзом"
							detail={probeError}
							actionLabel="Повторить"
							onAction={() => void handleProbeBridge()}
						/>
					) : null}

					<div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
						<div className="flex-1 min-w-0">
							<DenteSelect
								label="Провайдер шлюза"
								ariaLabel="Выберите провайдера мессенджер-шлюза"
								value={provider}
								onChange={(val) => {
									setProvider(val);
									setProbeSummary(null);
								}}
								options={BRIDGE_PROVIDER_OPTIONS.map((o) => ({
									value: o.value,
									label: o.label,
								}))}
							/>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={probing}
							onClick={() => void handleProbeBridge()}
							data-testid="messenger-bridge-probe-btn"
							className="max-sm:min-h-[44px]"
							leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							<span>Проверить шлюз</span>
						</DenteButton>
					</div>

					{probeSummary ? (
						<p className="text-xs font-medium text-[var(--ink)] m-0" data-testid="messenger-bridge-probe-result">
							{probeSummary}
						</p>
					) : null}

					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2.5">
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
							<DenteInput
								label="Телефон получателя"
								placeholder="+7 999 123-45-67"
								value={recipientDraft}
								onChange={(e) => setRecipientDraft(e.target.value)}
								data-testid="messenger-bridge-recipient-input"
								className="max-sm:min-h-[44px]"
							/>
							<DenteInput
								label="Текст пробного сообщения"
								placeholder="Напоминаем о визите завтра"
								value={messageDraft}
								onChange={(e) => setMessageDraft(e.target.value)}
								data-testid="messenger-bridge-message-input"
								className="max-sm:min-h-[44px]"
							/>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={sending}
							onClick={() => void handleSendTest()}
							data-testid="messenger-bridge-send-btn"
							className="max-sm:min-h-[44px]"
							leftIcon={<Send className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							<span>Отправить через шлюз</span>
						</DenteButton>
					</div>
				</div>
			</details>
		</DenteCard>
	);
};
