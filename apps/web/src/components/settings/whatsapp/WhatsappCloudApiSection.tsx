import React, { useState } from "react";
import {
	Check,
	ChevronDown,
	ChevronUp,
	Copy,
	ExternalLink,
	RefreshCw,
	WifiOff,
} from "lucide-react";
import { DenteButton, DenteInput } from "../../ui";
import type { WabaTestResult } from "./types.js";

export interface WhatsappCloudApiSectionProps {
	phoneNumberIdDraft: string;
	onPhoneNumberIdChange: (val: string) => void;
	accessTokenDraft: string;
	onAccessTokenChange: (val: string) => void;
	hasToken?: boolean | undefined;
	wabaAccountIdDraft: string;
	onWabaAccountIdChange: (val: string) => void;
	webhookVerifyTokenDraft: string;
	onWebhookVerifyTokenChange: (val: string) => void;
	webhookUrl: string;
	onCopyWebhook: () => void;
	isTestingWaba: boolean;
	wabaTestResult: WabaTestResult | null;
	onTestWaba: () => void;
}

export function WhatsappCloudApiSection({
	phoneNumberIdDraft,
	onPhoneNumberIdChange,
	accessTokenDraft,
	onAccessTokenChange,
	hasToken,
	wabaAccountIdDraft,
	onWabaAccountIdChange,
	webhookVerifyTokenDraft,
	onWebhookVerifyTokenChange,
	webhookUrl,
	onCopyWebhook,
	isTestingWaba,
	wabaTestResult,
	onTestWaba,
}: WhatsappCloudApiSectionProps) {
	const [openWabaStep, setOpenWabaStep] = useState<number | null>(1);

	return (
		<div className="whatsapp-cloud-api-section">
			<div className="form-group">
				<DenteInput
					id="wa-phone-number-id"
					label="Идентификатор номера телефона"
					type="text"
					placeholder="Из кабинета бизнеса WhatsApp"
					value={phoneNumberIdDraft}
					onChange={(e) => onPhoneNumberIdChange(e.target.value)}
					autoComplete="off"
				/>
			</div>

			<div className="form-group">
				<label htmlFor="wa-access-token">
					Постоянный ключ доступа{" "}
					{hasToken && (
						<span className="token-set-badge">установлен</span>
					)}
				</label>
				<DenteInput
					id="wa-access-token"
					type="password"
					placeholder={
						hasToken
							? "Оставьте пустым, чтобы не менять"
							: "Ключ системного пользователя из кабинета бизнеса"
					}
					value={accessTokenDraft}
					onChange={(e) => onAccessTokenChange(e.target.value)}
					autoComplete="new-password"
				/>
			</div>

			<div className="form-group">
				<DenteInput
					id="wa-account-id"
					label="Идентификатор аккаунта WhatsApp Business"
					type="text"
					placeholder="Из настроек бизнес-аккаунта"
					value={wabaAccountIdDraft}
					onChange={(e) => onWabaAccountIdChange(e.target.value)}
					autoComplete="off"
					data-testid="input-waba-account-id"
				/>
			</div>

			<div className="form-group">
				<DenteInput
					id="wa-verify-token"
					label="Проверочный ключ уведомлений"
					type="text"
					placeholder="Любая строка — укажите то же значение в кабинете бизнеса"
					value={webhookVerifyTokenDraft}
					onChange={(e) => onWebhookVerifyTokenChange(e.target.value)}
					autoComplete="off"
				/>
			</div>

			<div className="form-group">
				<span>Адрес входящих событий</span>
				<div className="webhook-url-row">
					<code className="webhook-url-code">{webhookUrl}</code>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onCopyWebhook}
						aria-label="Скопировать адрес входящих событий"
						title="Скопировать"
						leftIcon={<Copy className="w-4 h-4 shrink-0 text-current" />}
					/>
					<a
						href="https://developers.facebook.com/docs/whatsapp/cloud-api/guides/set-up-webhooks"
						target="_blank"
						rel="noopener noreferrer"
						className="btn-icon"
						aria-label="Открыть документацию WhatsApp"
						title="Документация WhatsApp"
					>
						<ExternalLink size={14} />
					</a>
				</div>
			</div>

			{/* Кнопка проверки связи с WhatsApp Business */}
			<div className="flex items-center gap-2.5 mt-1">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onTestWaba}
					disabled={isTestingWaba}
					data-testid="btn-test-waba"
					leftIcon={<RefreshCw size={13} className={isTestingWaba ? "animate-spin" : ""} />}
				>
					<span>Проверить подключение</span>
				</DenteButton>

				{wabaTestResult && (
					<div
						style={{
							display: "flex",
							alignItems: "center",
							gap: "6px",
							fontSize: "12px",
							fontWeight: 500,
							color: wabaTestResult.ok ? "var(--teal)" : "var(--danger, #991b1b)",
							background: wabaTestResult.ok ? "rgba(16, 185, 129, 0.1)" : "rgba(239, 68, 68, 0.1)",
							padding: "4px 10px",
							borderRadius: "6px",
						}}
						data-testid="waba-test-result"
					>
						{wabaTestResult.ok ? <Check size={14} /> : <WifiOff size={14} />}
						<span>
							{wabaTestResult.ok
								? `Канал подключён: ${wabaTestResult.verifiedName || "подтверждено"} (рейтинг: ${wabaTestResult.qualityRating?.trim() || "не указан"})`
								: wabaTestResult.message}
						</span>
					</div>
				)}
			</div>

			{/* Пошаговая инструкция по подключению */}
			<div className="whatsapp-instructions-box mt-3 border border-[var(--line)] rounded-lg overflow-hidden">
				<div className="border-b border-[var(--line)]">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						multiline={true}
						className="whatsapp-instruction-header h-auto min-h-[40px] w-full justify-between px-3.5 py-2.5 bg-[var(--paper-soft)] rounded-none"
						onClick={() => setOpenWabaStep(openWabaStep === 1 ? null : 1)}
						rightIcon={openWabaStep === 1 ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
					>
						<div className="flex items-center gap-2">
							<span className="w-5 h-5 rounded-full bg-[var(--primary)] text-white text-[11px] font-bold inline-flex items-center justify-center shrink-0">1</span>
							<span>Создание бизнес-приложения WhatsApp</span>
						</div>
					</DenteButton>
					{openWabaStep === 1 && (
						<div style={{ padding: "10px 14px 12px 42px", background: "var(--paper)", fontSize: "12px", color: "var(--muted)", lineHeight: 1.5 }}>
							Откройте <a href="https://developers.facebook.com" target="_blank" rel="noopener noreferrer">портал разработчика WhatsApp</a>, создайте приложение с типом «Бизнес» и подключите раздел <strong>WhatsApp</strong>.
						</div>
					)}
				</div>

				<div className="border-b border-[var(--line)]">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						multiline={true}
						className="whatsapp-instruction-header h-auto min-h-[40px] w-full justify-between px-3.5 py-2.5 bg-[var(--paper-soft)] rounded-none"
						onClick={() => setOpenWabaStep(openWabaStep === 2 ? null : 2)}
						rightIcon={openWabaStep === 2 ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
					>
						<div className="flex items-center gap-2">
							<span className="w-5 h-5 rounded-full bg-[var(--primary)] text-white text-[11px] font-bold inline-flex items-center justify-center shrink-0">2</span>
							<span>Копирование идентификатора номера и аккаунта</span>
						</div>
					</DenteButton>
					{openWabaStep === 2 && (
						<div style={{ padding: "10px 14px 12px 42px", background: "var(--paper)", fontSize: "12px", color: "var(--muted)", lineHeight: 1.5 }}>
							В меню приложения откройте <strong>WhatsApp → Начало работы</strong>. Скопируйте идентификатор номера телефона и идентификатор бизнес-аккаунта в поля выше.
						</div>
					)}
				</div>

				<div>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						multiline={true}
						className="whatsapp-instruction-header h-auto min-h-[40px] w-full justify-between px-3.5 py-2.5 bg-[var(--paper-soft)] rounded-none"
						onClick={() => setOpenWabaStep(openWabaStep === 3 ? null : 3)}
						rightIcon={openWabaStep === 3 ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
					>
						<div className="flex items-center gap-2">
							<span className="w-5 h-5 rounded-full bg-[var(--primary)] text-white text-[11px] font-bold inline-flex items-center justify-center shrink-0">3</span>
							<span>Выпуск постоянного ключа системного пользователя</span>
						</div>
					</DenteButton>
					{openWabaStep === 3 && (
						<div style={{ padding: "10px 14px 12px 42px", background: "var(--paper)", fontSize: "12px", color: "var(--muted)", lineHeight: 1.5 }}>
							В <a href="https://business.facebook.com/settings" target="_blank" rel="noopener noreferrer">настройках компании</a> откройте <strong>Пользователи системы</strong>, добавьте пользователя и выпустите бессрочный ключ с доступом к сообщениям WhatsApp.
						</div>
					)}
				</div>
			</div>
		</div>
	);
}
