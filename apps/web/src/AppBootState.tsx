import React, { type FormEvent, useCallback, useEffect, useState } from "react";
import { Radio, RefreshCw, ShieldCheck, Stethoscope } from "lucide-react";
import { DenteButton } from "./components/ui/DenteButton";
import { DenteInput } from "./components/ui/DenteInput";
import {
	getCachedClinicDashboard,
	setOfflineAutonomyMode,
} from "./services/offline/offlineStorage";
import { logger } from "./utils/logger";

export type AppLoadingStateProps = {
	actionLabel?: string;
	message: string;
	onAction?: () => void;
	timeoutMs?: number;
	onSwitchToOffline?: () => void;
	onOpenCachedData?: () => void;
};

export const DEFAULT_BOOT_TIMEOUT_MS = 10_000;

export function AppLoadingState({
	actionLabel,
	message,
	onAction,
	timeoutMs = DEFAULT_BOOT_TIMEOUT_MS,
	onSwitchToOffline,
	onOpenCachedData,
}: AppLoadingStateProps) {
	const [isSlowResponse, setIsSlowResponse] = useState(false);
	const [hasCachedData, setHasCachedData] = useState(false);

	useEffect(() => {
		try {
			const cached = getCachedClinicDashboard();
			if (cached) {
				setHasCachedData(true);
			}
		} catch (err: unknown) {
			logger.warn("[AppBootState] Failed to read cached clinic dashboard", err);
		}

		const timer = setTimeout(() => {
			setIsSlowResponse(true);
		}, timeoutMs);

		return () => clearTimeout(timer);
	}, [timeoutMs]);

	const handleSwitchToOffline = useCallback(() => {
		setOfflineAutonomyMode(true);
		if (onSwitchToOffline) {
			onSwitchToOffline();
			return;
		}
		if (onOpenCachedData) {
			onOpenCachedData();
			return;
		}
		if (onAction) {
			onAction();
			return;
		}
		if (typeof window !== "undefined") {
			window.location.reload();
		}
	}, [onSwitchToOffline, onOpenCachedData, onAction]);

	return (
		<main
			className="boot-state"
			data-testid="app-boot-splash"
			aria-busy={onAction && !isSlowResponse ? undefined : "true"}
			style={{
				background: "var(--paper, var(--boot-bg, #f0f5f3))",
				color: "var(--ink, var(--boot-title, #0f172a))",
				minHeight: "100dvh",
				display: "flex",
				flexDirection: "column",
				alignItems: "center",
				justifyContent: "center",
				padding: "24px",
				gap: "12px",
				textAlign: "center",
				boxSizing: "border-box",
			}}
		>
			<div
				className="boot-logo-box"
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					width: "56px",
					height: "56px",
					borderRadius: "14px",
					background: "var(--teal-surface, var(--boot-logo-bg, rgba(13, 148, 136, 0.10)))",
					borderWidth: "1px",
					borderStyle: "solid",
					borderColor: "var(--line, var(--boot-logo-border, rgba(13, 148, 136, 0.28)))",
					color: "var(--teal-text, var(--boot-logo, #134e4a))",
				}}
			>
				<Stethoscope aria-hidden="true" className="boot-logo" size={32} />
			</div>
			<h1
				className="boot-title"
				style={{
					fontSize: "1.75rem",
					fontWeight: 800,
					margin: 0,
					color: "var(--ink, var(--boot-title, #0f172a))",
					letterSpacing: "-0.02em",
				}}
			>
				Dental CRM
			</h1>
			<p
				className="boot-subtitle"
				style={{
					fontSize: "14px",
					fontWeight: 500,
					margin: 0,
					color: "var(--muted, var(--boot-subtitle, #134e4a))",
					maxWidth: "380px",
					lineHeight: 1.4,
				}}
			>
				{message || "Подготовка рабочего пространства"}
			</p>

			{/* Обычная кнопка повтора, если задана и таймер медленного ответа ещё не сработал */}
			{onAction && !isSlowResponse ? (
				<DenteButton
					variant="secondary"
					size="md"
					className="boot-retry-button mt-2"
					type="button"
					onClick={onAction}
					leftIcon={<RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />}
				>
					{actionLabel ?? "Повторить"}
				</DenteButton>
			) : null}

			{/* Защита от белого экрана и зависаний: предложение автономного режима при длительном холодном старте */}
			{isSlowResponse ? (
				<div
					className="boot-offline-fallback-banner"
					role="alert"
					aria-live="polite"
					style={{
						marginTop: "16px",
						padding: "16px 20px",
						borderRadius: "10px",
						background: "var(--paper-soft, rgba(255, 255, 255, 0.05))",
						borderWidth: "1px",
						borderStyle: "solid",
						borderColor: "var(--line, rgba(255, 255, 255, 0.1))",
						maxWidth: "420px",
						width: "100%",
						display: "flex",
						flexDirection: "column",
						gap: "10px",
						textAlign: "center",
						boxShadow: "var(--shadow-1, 0 4px 12px rgba(0, 0, 0, 0.1))",
					}}
				>
					<div
						style={{
							display: "flex",
							alignItems: "center",
							justifyContent: "center",
							gap: "8px",
							color: "var(--warn-fg, #f59e0b)",
							fontWeight: 700,
							fontSize: "13.5px",
						}}
					>
						<Radio size={16} aria-hidden="true" />
						<span>Сервер отвечает дольше обычного</span>
					</div>
					<p
						style={{
							fontSize: "12.5px",
							color: "var(--muted, #94a3b8)",
							margin: 0,
							lineHeight: 1.45,
						}}
					>
						Связь замедлена или сервер недоступен. Чтобы не задерживать пациентов у
						кресла, перейдите в автономный режим.
					</p>
					<div
						style={{
							display: "flex",
							alignItems: "center",
							justifyContent: "center",
							gap: "8px",
							flexWrap: "wrap",
							marginTop: "4px",
						}}
					>
						<DenteButton
							variant="primary"
							size="md"
							className="boot-offline-action-button"
							type="button"
							onClick={handleSwitchToOffline}
							leftIcon={<Radio className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							{hasCachedData
								? "Открыть офлайн-копию"
								: "Перейти в автономный режим"}
						</DenteButton>
						{onAction ? (
							<DenteButton
								variant="secondary"
								size="md"
								className="boot-retry-button"
								type="button"
								onClick={onAction}
								leftIcon={
									<RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />
								}
							>
								{actionLabel ?? "Повторить"}
							</DenteButton>
						) : null}
					</div>
				</div>
			) : null}
		</main>
	);
}

export type AppUnlockStateProps = {
	accessMessage: string;
	adminSecretDraft: string;
	onAdminSecretChange: (value: string) => void;
	onUnlock: () => void;
};

export function AppUnlockState({
	accessMessage,
	adminSecretDraft,
	onAdminSecretChange,
	onUnlock,
}: AppUnlockStateProps) {
	const secretReady = adminSecretDraft.trim().length > 0;

	const submitUnlock = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (!secretReady) return;
		onUnlock();
	};

	return (
		<main
			className="boot-state boot-unlock-state"
			style={{
				background: "var(--paper, var(--boot-bg, #f0f5f3))",
				color: "var(--ink, var(--boot-title, #0f172a))",
				minHeight: "100dvh",
			}}
		>
			<ShieldCheck aria-hidden="true" className="boot-logo" />
			<h1 className="boot-title">Dental CRM</h1>
			<form className="boot-unlock-form" onSubmit={submitUnlock}>
				<div>
					<strong>Нужен доступ к данным клиники</strong>
					<p>
						{accessMessage ||
							"Сервер защищает медицинские данные. Введите секрет администратора для этой сессии."}
					</p>
				</div>
				<DenteInput
					type="password"
					autoComplete="current-password"
					value={adminSecretDraft}
					onChange={(event) => onAdminSecretChange(event.target.value)}
					placeholder="введите секрет администратора"
					aria-label="Секрет доступа к данным клиники"
					aria-describedby={!secretReady ? "boot-unlock-guidance" : undefined}
				/>
				{!secretReady ? (
					<p
						className="boot-unlock-guidance"
						id="boot-unlock-guidance"
						role="status"
						aria-live="polite"
					>
						Введите секрет доступа, который выдал администратор клиники.
					</p>
				) : null}
				<DenteButton
					variant="primary"
					size="md"
					type="submit"
					leftIcon={<ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />}
				>
					Открыть смену
				</DenteButton>
				<small>
					Секрет хранится только в памяти вкладки и сбрасывается после
					перезагрузки.
				</small>
			</form>
		</main>
	);
}
