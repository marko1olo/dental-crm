import React from "react";
import { Eye, EyeOff, Key, RefreshCw, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../../../ui";

interface BotTokenInputSectionProps {
	botTokenInput: string;
	setBotTokenInput: (val: string) => void;
	showBotToken: boolean;
	setShowBotToken: (val: boolean | ((prev: boolean) => boolean)) => void;
	isConnectingBot: boolean;
	onConnectBot: () => void;
}

export function BotTokenInputSection({
	botTokenInput,
	setBotTokenInput,
	showBotToken,
	setShowBotToken,
	isConnectingBot,
	onConnectBot,
}: BotTokenInputSectionProps) {
	return (
		<div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
			<div className="tg-form-group">
				<label
					htmlFor="tg-bot-token-input"
					style={{
						fontSize: "13px",
						fontWeight: 600,
						color: "var(--ink)",
						display: "flex",
						alignItems: "center",
						gap: "6px",
					}}
				>
					<Key size={14} />
					<span>HTTP API токен бота от @BotFather</span>
				</label>
				<div className="tg-input-wrapper">
					<input
						id="tg-bot-token-input"
						type={showBotToken ? "text" : "password"}
						className="tg-text-input"
						placeholder="1234567890:ABCdefGhIJKlmNoPQRsTUVwxyZ_1234567"
						value={botTokenInput}
						onChange={(e) => setBotTokenInput(e.target.value)}
						autoComplete="off"
						style={{ minHeight: "44px", fontSize: "14px" }}
						data-testid="tg-bot-token-input"
					/>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className="tg-input-icon-btn min-w-[44px] min-h-[44px] sm:min-w-[32px] sm:min-h-[32px]"
						onClick={() => setShowBotToken((prev) => !prev)}
						title={showBotToken ? "Скрыть токен" : "Показать токен"}
						aria-label={showBotToken ? "Скрыть токен" : "Показать токен"}
					>
						{showBotToken ? <EyeOff size={18} /> : <Eye size={18} />}
					</DenteButton>
				</div>
				<div style={{ fontSize: "12px", color: "var(--muted)" }}>
					Токен шифруется персональным мастер-ключом клиники по стандарту AES-256-GCM.
				</div>
			</div>

			<div className="flex gap-2.5 items-center">
				<DenteButton
					type="button"
					variant="primary"
					clinicalAutonomy={false}
					onClick={onConnectBot}
					disabled={isConnectingBot}
					className="min-h-[44px] sm:min-h-[36px]"
					data-testid="tg-bot-connect-btn"
					leftIcon={isConnectingBot ? <RefreshCw size={16} className="animate-spin" /> : <ShieldCheck size={16} />}
				>
					<span>
						{isConnectingBot ? "Проверка и подключение..." : "Проверить и подключить бота"}
					</span>
				</DenteButton>
			</div>
		</div>
	);
}
