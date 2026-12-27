import React, { useState } from "react";
import {
	Flame,
	Hourglass,
	Info,
	PauseCircle,
	ShieldCheck,
} from "lucide-react";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing.js";
import { showToast } from "../../GlobalToast.js";
import { DenteInput, DenteSwitch } from "../../ui";
import {
	DEFAULT_ANTIBAN_LIMITS,
	type WhatsappAntiBanLimits,
} from "./types.js";

export interface WhatsappAntiBanLimitsSectionProps {
	limits?: WhatsappAntiBanLimits;
	onUpdateLimits?: (limits: WhatsappAntiBanLimits) => void;
}

export function WhatsappAntiBanLimitsSection({
	limits = DEFAULT_ANTIBAN_LIMITS,
	onUpdateLimits,
}: WhatsappAntiBanLimitsSectionProps) {
	const [localLimits, setLocalLimits] = useState<WhatsappAntiBanLimits>(limits);
	const isPersisted = typeof onUpdateLimits === "function";

	const updateField = <K extends keyof WhatsappAntiBanLimits>(
		key: K,
		val: WhatsappAntiBanLimits[K],
	) => {
		if (!onUpdateLimits) return;
		const updated = { ...localLimits, [key]: val };
		setLocalLimits(updated);
		onUpdateLimits(updated);
	};

	const parseBoundedLimit = (
		rawValue: string,
		min: number,
		max: number,
	): number | null => {
		const parsed = parseStrictFiniteNumber(rawValue);
		if (parsed === null || !Number.isInteger(parsed)) return null;
		return Math.min(max, Math.max(min, parsed));
	};

	return (
		<div
			className="whatsapp-antiban-section"
			data-testid="whatsapp-antiban-section"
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
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					flexWrap: "wrap",
					gap: "8px",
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
						<ShieldCheck size={16} className="text-[var(--primary)]" />
						<span>Паузы и лимиты рассылок WhatsApp</span>
					</div>
					<div style={{ fontSize: "12px", color: "var(--muted)" }}>
						Паузы между отправками, постепенный запуск нового номера и суточные ограничения
					</div>
				</div>

				<div
					data-testid="whatsapp-antiban-status-badge"
					style={{
						display: "inline-flex",
						alignItems: "center",
						gap: "6px",
						padding: "4px 10px",
						borderRadius: "6px",
						background: isPersisted ? "rgba(16, 185, 129, 0.1)" : "var(--paper)",
						border: isPersisted ? "1px solid rgba(16, 185, 129, 0.25)" : "1px solid var(--line)",
						fontSize: "12px",
						fontWeight: 500,
						color: isPersisted ? "var(--teal)" : "var(--muted)",
					}}
				>
					<Info size={13} />
					<span>
						{isPersisted
							? `Лимит: ${localLimits.minDelaySeconds}–${localLimits.maxDelaySeconds} сек`
							: "Только просмотр — сохранение на сервере не подключено"}
					</span>
				</div>
			</div>

			{!isPersisted ? (
				<p className="m-0 text-xs text-[var(--muted)]" data-testid="whatsapp-antiban-readonly-notice">
					Эти параметры сейчас не сохраняются на сервере. Управляйте доставкой сообщений через официальный канал WhatsApp Business или шлюз Wazzup24.
				</p>
			) : null}

			<div
				style={{
					display: "grid",
					gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
					gap: "12px",
				}}
			>
				{/* Настройка интервалов */}
				<div
					style={{
						padding: "12px",
						background: "var(--paper)",
						borderRadius: "8px",
						border: "1px solid var(--line)",
						display: "flex",
						flexDirection: "column",
						gap: "8px",
					}}
				>
					<div style={{ display: "flex", alignItems: "center", gap: "6px", fontWeight: 600 }}>
						<Hourglass size={14} className="text-amber-500" />
						<span>Пауза между отправками</span>
					</div>
					<p style={{ margin: 0, fontSize: "11px", color: "var(--muted)" }}>
						Снижает риск ограничения номера при массовых напоминаниях
					</p>

					<div className="flex items-center gap-2 mt-1">
						<div className="flex-1">
							<DenteInput
								label="Мин. (сек)"
								type="number"
								min={5}
								max={60}
								disabled={!isPersisted}
								value={localLimits.minDelaySeconds}
								onChange={(e) => {
									const next = parseBoundedLimit(e.target.value, 5, 60);
									if (next !== null) updateField("minDelaySeconds", next);
								}}
							/>
						</div>
						<span className="mt-5 text-[var(--muted)]">—</span>
						<div className="flex-1">
							<DenteInput
								label="Макс. (сек)"
								type="number"
								min={10}
								max={120}
								disabled={!isPersisted}
								value={localLimits.maxDelaySeconds}
								onChange={(e) => {
									const next = parseBoundedLimit(e.target.value, 10, 120);
									if (next !== null) updateField("maxDelaySeconds", next);
								}}
							/>
						</div>
					</div>
				</div>

				{/* Суточный лимит и паузы пачек */}
				<div
					style={{
						padding: "12px",
						background: "var(--paper)",
						borderRadius: "8px",
						border: "1px solid var(--line)",
						display: "flex",
						flexDirection: "column",
						gap: "8px",
					}}
				>
					<div style={{ display: "flex", alignItems: "center", gap: "6px", fontWeight: 600 }}>
						<PauseCircle size={14} className="text-sky-500" />
						<span>Пакетная отправка и суточный лимит</span>
					</div>
					<p style={{ margin: 0, fontSize: "11px", color: "var(--muted)" }}>
						Передышка очереди после отправки партии сообщений
					</p>

					<div className="flex items-center gap-2 mt-1">
						<div className="flex-1">
							<DenteInput
								label="Лимит в день"
								type="number"
								min={50}
								max={1000}
								disabled={!isPersisted}
								value={localLimits.dailyMessageLimit}
								onChange={(e) => {
									const next = parseBoundedLimit(e.target.value, 50, 1000);
									if (next !== null) updateField("dailyMessageLimit", next);
								}}
							/>
						</div>
						<div className="flex-1">
							<DenteInput
								label="Пауза пачки (мин)"
								type="number"
								min={1}
								max={30}
								disabled={!isPersisted}
								value={localLimits.pauseDurationMinutes}
								onChange={(e) => {
									const next = parseBoundedLimit(e.target.value, 1, 30);
									if (next !== null) updateField("pauseDurationMinutes", next);
								}}
							/>
						</div>
					</div>
				</div>

				{/* Режим прогрева нового номера */}
				<div
					style={{
						padding: "12px",
						background: "var(--paper)",
						borderRadius: "8px",
						border: "1px solid var(--line)",
						display: "flex",
						flexDirection: "column",
						gap: "8px",
					}}
				>
					<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
						<div style={{ display: "flex", alignItems: "center", gap: "6px", fontWeight: 600 }}>
							<Flame size={14} className="text-amber-600" />
							<span>Прогрев нового номера</span>
						</div>
						<DenteSwitch
							checked={localLimits.warmupModeEnabled}
							disabled={!isPersisted}
							onCheckedChange={(checked) => {
								if (!isPersisted) return;
								updateField("warmupModeEnabled", checked);
								showToast(
									checked
										? "Режим прогрева нового номера включён"
										: "Режим прогрева нового номера выключен",
									"info",
								);
							}}
							ariaLabel="Прогрев нового номера"
						/>
					</div>
					<p style={{ margin: 0, fontSize: "11px", color: "var(--muted)" }}>
						Постепенное увеличение объёма рассылок с 30 до 200 сообщений в день
					</p>

					{isPersisted && localLimits.warmupModeEnabled ? (
						<div style={{ marginTop: "4px" }}>
							<div style={{ display: "flex", justifyContent: "space-between", fontSize: "11px", marginBottom: "3px" }}>
								<span>Прогресс за сегодня:</span>
								<strong>{localLimits.warmupCurrentDailySent} из {localLimits.warmupTargetLimit}</strong>
							</div>
							<div
								style={{
									width: "100%",
									height: "6px",
									borderRadius: "3px",
									background: "var(--line)",
									overflow: "hidden",
								}}
							>
								<div
									style={{
										width: `${localLimits.warmupTargetLimit > 0 ? Math.min(100, (localLimits.warmupCurrentDailySent / localLimits.warmupTargetLimit) * 100) : 0}%`,
										height: "100%",
										background: "var(--teal)",
										borderRadius: "3px",
									}}
								/>
							</div>
						</div>
					) : null}
				</div>
			</div>
		</div>
	);
}
