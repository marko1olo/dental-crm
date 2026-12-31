/**
 * @file CopilotSettingsVoicePrivacyTab.tsx
 * @description Voice recognition & clinical privacy settings:
 * Engine selection (Gemini Live / Whisper / Web Speech), sensitivity,
 * Clinical diary autosave debouncing, PHI data masking, and chairside microphone (Mandate 8b <= 200 lines).
 */

import React from "react";
import { Radio, Shield, Volume2, Command, Mic, RotateCcw } from "lucide-react";
import type { SpeechEngine, WebSpeechSensitivity } from "../../../store/copilotStore";
import { DenteButton, DenteCheckbox, DenteInput, DenteSegmented, DenteSelect } from "../../ui/index.js";

export type VoiceGatewayUiStatus = "checking" | "ready" | "rate_limited" | "unconfigured" | "unavailable";

export interface CopilotSettingsVoicePrivacyTabProps {
	speechEngine?: SpeechEngine;
	setSpeechEngine?: (e: SpeechEngine) => void;
	webSpeechSensitivity: WebSpeechSensitivity;
	setSpeechSensitivity: (v: WebSpeechSensitivity) => void;
	autoSaveDrafts: boolean;
	setAutoSaveDrafts: (v: boolean) => void;
	maskPhiData: boolean;
	setMaskPhiData: (v: boolean) => void;
	autoMicOnAppointmentOpen: boolean;
	setAutoMic: (v: boolean) => void;
	ttsAutoSpeak?: boolean | undefined;
	setTtsAutoSpeak?: ((v: boolean) => void) | undefined;
	globalDictationHotkey?: string;
	setGlobalHotkey?: (v: string) => void;
	localDropzonePath?: string;
	setLocalDropzonePath?: (v: string) => void;
	voiceGatewayStatus?: VoiceGatewayUiStatus | undefined;
	voiceGatewayDetail?: string | undefined;
	onRetryVoiceGateway?: (() => void) | undefined;
}

function isWebSpeechSensitivity(val: string): val is WebSpeechSensitivity {
	return val === "high" || val === "normal" || val === "low";
}

export function CopilotSettingsVoicePrivacyTab({
	speechEngine = "gemini_live",
	setSpeechEngine,
	webSpeechSensitivity,
	setSpeechSensitivity,
	autoSaveDrafts,
	setAutoSaveDrafts,
	maskPhiData,
	setMaskPhiData,
	autoMicOnAppointmentOpen,
	setAutoMic,
	ttsAutoSpeak = false,
	setTtsAutoSpeak,
	globalDictationHotkey = "F9",
	setGlobalHotkey,
	voiceGatewayStatus,
	voiceGatewayDetail,
	onRetryVoiceGateway,
}: CopilotSettingsVoicePrivacyTabProps) {
	const isWarnStatus =
		voiceGatewayStatus === "rate_limited" ||
		voiceGatewayStatus === "unconfigured" ||
		voiceGatewayStatus === "unavailable";

	const voiceStatusText =
		voiceGatewayStatus === "rate_limited"
			? "Сервис временно недоступен — повторите позже"
			: voiceGatewayStatus === "unconfigured"
				? "Ключ не настроен администратором — доступен резервный режим устройства"
				: voiceGatewayStatus === "unavailable"
					? "Сервис диктовки временно недоступен — доступен резервный режим устройства"
					: voiceGatewayStatus === "ready"
						? "Облачная медицинская диктовка активна (резерв устройства на случай сбоя)"
						: voiceGatewayStatus === "checking"
							? "Проверяем доступность голосового сервиса клиники..."
							: "Приоритет — облачная медицинская диктовка; встроенная на устройстве — крайний резерв.";

	return (
		<div className="space-y-4 text-xs" data-testid="copilot-settings-voice-privacy-tab">
			<div
				data-testid="copilot-voice-gateway-status"
				data-status={voiceGatewayStatus ?? "idle"}
				className={
					isWarnStatus
						? "p-3 rounded-xl border border-[var(--warn)]/35 bg-[var(--warn-soft)] flex items-start gap-2.5"
						: voiceGatewayStatus === "ready"
							? "p-3 rounded-xl border border-[var(--primary)]/30 bg-[var(--primary-soft)] flex items-start gap-2.5"
							: "p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex items-start gap-2.5"
				}
			>
				<Mic
					size={18}
					className={isWarnStatus ? "text-[var(--warn)] shrink-0 mt-0.5" : "text-[var(--primary-text)] shrink-0 mt-0.5"}
				/>
				<div className="min-w-0 flex-1">
					<div className="font-bold text-[var(--ink)]">Голосовое управление и безопасность данных</div>
					<p className="text-xs text-[var(--muted)] leading-relaxed m-0 mt-0.5">
						{voiceGatewayDetail || voiceStatusText}
					</p>
				</div>
				{onRetryVoiceGateway && (voiceGatewayStatus === "unavailable" || voiceGatewayStatus === "rate_limited") ? (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="shrink-0 max-md:min-h-[44px]"
						data-testid="copilot-voice-gateway-retry-btn"
						onClick={onRetryVoiceGateway}
						leftIcon={<RotateCcw size={13} className="shrink-0" />}
					>
						Повторить
					</DenteButton>
				) : null}
			</div>

			{setSpeechEngine && (
				<section className="space-y-2">
					<span className="font-bold text-[var(--ink)] flex items-center gap-1.5">
						<Radio size={14} className="text-[var(--primary-text)]" />
						<span>Режим распознавания речи</span>
					</span>
					<DenteSegmented<SpeechEngine>
						fullWidth
						size="sm"
						value={speechEngine}
						onChange={setSpeechEngine}
						ariaLabel="Режим распознавания речи"
						options={[
							{ value: "gemini_live", label: "Потоковая", testId: "copilot-speech-engine-gemini_live" },
							{ value: "whisper", label: "Медицинская", testId: "copilot-speech-engine-whisper" },
							{ value: "web_speech", label: "Встроенная", testId: "copilot-speech-engine-web_speech" },
						]}
					/>
					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 space-y-1 text-xs text-[var(--muted)]">
						<div className={speechEngine === "gemini_live" ? "font-semibold text-[var(--ink)]" : undefined}>
							Потоковая диктовка — распознавание речи в реальном времени
						</div>
						<div className={speechEngine === "whisper" ? "font-semibold text-[var(--ink)]" : undefined}>
							Медицинская диктовка — клинический словарь терминов
						</div>
						<div className={speechEngine === "web_speech" ? "font-semibold text-[var(--ink)]" : undefined}>
							Встроенная диктовка — резервный режим устройства
						</div>
					</div>
				</section>
			)}

			<section className="space-y-1.5">
				<span className="font-bold text-[var(--ink)] flex items-center gap-1.5">
					<Volume2 size={14} className="text-[var(--primary-text)]" />
					<span>Чувствительность распознавания речи</span>
				</span>
				<DenteSelect
					ariaLabel="Чувствительность распознавания речи"
					value={webSpeechSensitivity}
					onChange={(val) => {
						if (isWebSpeechSensitivity(val)) setSpeechSensitivity(val);
					}}
					options={[
						{ value: "high", label: "Высокая (у изголовья кресла, тихая диктовка)" },
						{ value: "normal", label: "Стандартная (сбалансированная фильтрация шума)" },
						{ value: "low", label: "Умеренная (подавление шума слюноотсоса и компрессора)" },
					]}
				/>
			</section>

			{setGlobalHotkey && (
				<section className="space-y-1.5">
					<span className="font-bold text-[var(--ink)] flex items-center gap-1.5">
						<Command size={14} className="text-[var(--primary-text)]" />
						<span>Горячая клавиша быстрой диктовки</span>
					</span>
					<div className="flex flex-wrap items-center gap-2">
						<DenteInput
							type="text"
							value={globalDictationHotkey}
							onChange={(e) => setGlobalHotkey(e.target.value)}
							placeholder="F9"
							aria-label="Горячая клавиша быстрой диктовки"
							containerClassName="w-32 shrink-0"
							className="font-mono text-xs"
						/>
						<span className="text-xs text-[var(--muted)]">
							{`Нажатие ${globalDictationHotkey || "F9"} мгновенно включает микрофон`}
						</span>
					</div>
				</section>
			)}

			<section className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
				<DenteCheckbox
					checked={autoSaveDrafts}
					onCheckedChange={setAutoSaveDrafts}
					label="Автосохранение черновиков дневников приёма"
					description="Сохраняет набранный врачом текст при переключении вкладок."
				/>
			</section>

			<section className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
				<DenteCheckbox
					checked={maskPhiData}
					onCheckedChange={setMaskPhiData}
					label={
						<span className="inline-flex items-center gap-1.5">
							<Shield size={13} className="text-[var(--primary-text)] shrink-0" />
							<span>Обезличивать ФИО и телефоны перед отправкой (опционально)</span>
						</span>
					}
					description="По умолчанию выключено, чтобы даты приёмов и имена не искажались. При включении ФИО и контакты заменяются кодом."
				/>
			</section>

			<section className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
				<DenteCheckbox
					checked={autoMicOnAppointmentOpen}
					onCheckedChange={setAutoMic}
					label={
						<span className="inline-flex items-center gap-1.5">
							<Mic size={13} className="text-[var(--primary-text)] shrink-0" />
							<span>Автоматический старт микрофона в карте приёма</span>
						</span>
					}
					description="Сразу включает голосовую диктовку при переходе врача в активный приём."
				/>
			</section>

			{setTtsAutoSpeak && (
				<section className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
					<DenteCheckbox
						checked={ttsAutoSpeak}
						onCheckedChange={setTtsAutoSpeak}
						label={
							<span className="inline-flex items-center gap-1.5">
								<Volume2 size={13} className="text-[var(--primary-text)] shrink-0" />
								<span>Озвучивать ответы ассистента вслух</span>
							</span>
						}
						description="По умолчанию выключено. При включении ассистент коротко зачитывает итог, приглушая фоновую музыку."
					/>
				</section>
			)}
		</div>
	);
}
