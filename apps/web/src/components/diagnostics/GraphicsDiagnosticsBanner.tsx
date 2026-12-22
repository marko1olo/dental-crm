import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import { getDesktopNativeApi } from "../../native/desktop/platformDetection";
import type { DesktopGraphicsDiagnostics } from "../../native/desktop/types";
import { clientLogger } from "../../services/logging/clientLogger";
import { DenteButton, DenteStatusBanner } from "../ui";

export interface GraphicsDiagnosticsBannerProps {
	readonly initialDiagnostics?: DesktopGraphicsDiagnostics | null | undefined;
	readonly className?: string | undefined;
}

/**
 * Pure helper mapping desktop graphics diagnostics to a calm Russian message.
 * Returns null (0px noise) for normal hardware acceleration or missing diagnostics.
 */
export function resolveGraphicsWarningMessageRu(
	diagnostics: DesktopGraphicsDiagnostics | null | undefined,
): string | null {
	if (!diagnostics) return null;
	if (!diagnostics.isSoftwareFallback && !diagnostics.isRemoteSession && !diagnostics.isVirtualGpu) {
		return null;
	}
	if (typeof diagnostics.warningMessageRu === "string" && diagnostics.warningMessageRu.trim().length > 0) {
		return diagnostics.warningMessageRu.trim();
	}
	if (diagnostics.isSoftwareFallback) {
		return "Включён программный режим графики — 3D и снимки могут открываться медленнее.";
	}
	if (diagnostics.isRemoteSession) {
		return "Сеанс открыт через удалённый рабочий стол — 3D и снимки могут открываться медленнее.";
	}
	return "Обнаружена виртуальная видеокарта — 3D-снимки могут открываться медленнее.";
}

/**
 * Passive non-blocking banner warning when Electron fell back to software rendering,
 * RDP remote session, or a virtual GPU. Renders null (0px) in browsers and normal PCs.
 */
export const GraphicsDiagnosticsBanner: React.FC<GraphicsDiagnosticsBannerProps> = ({
	initialDiagnostics = null,
	className = "",
}) => {
	const [diagnostics, setDiagnostics] = useState<DesktopGraphicsDiagnostics | null>(
		initialDiagnostics,
	);
	const [dismissed, setDismissed] = useState(false);

	useEffect(() => {
		if (initialDiagnostics) {
			setDiagnostics(initialDiagnostics);
			return;
		}
		const nativeApi = getDesktopNativeApi();
		if (!nativeApi) return;

		let cancelled = false;
		if (typeof nativeApi.getRuntimeGraphicsDiagnostics === "function") {
			void nativeApi
				.getRuntimeGraphicsDiagnostics()
				.then((result) => {
					if (!cancelled && result) {
						setDiagnostics(result);
					}
				})
				.catch((err: unknown) => {
					clientLogger.warn("[GraphicsDiagnosticsBanner] Failed to read runtime graphics diagnostics", err, {
						module: "GraphicsDiagnosticsBanner",
					});
				});
		}

		const unsubscribe =
			typeof nativeApi.onGraphicsDiagnostics === "function"
				? nativeApi.onGraphicsDiagnostics((nextDiag) => {
						if (!cancelled && nextDiag) {
							setDiagnostics(nextDiag);
							setDismissed(false);
						}
					})
				: undefined;

		return () => {
			cancelled = true;
			unsubscribe?.();
		};
	}, [initialDiagnostics]);

	if (dismissed) return null;
	const message = resolveGraphicsWarningMessageRu(diagnostics);
	if (!message) return null;

	return (
		<div
			data-testid="desktop-graphics-diagnostics-banner"
			className={`relative flex items-start gap-2 ${className}`.trim()}
		>
			<DenteStatusBanner
				tone="info"
				message={message}
				detail="Все разделы доступны без ограничений."
				className="flex-1 min-w-0 pr-10"
			/>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => setDismissed(true)}
				aria-label="Скрыть уведомление о режиме графики"
				title="Скрыть уведомление"
				data-testid="desktop-graphics-diagnostics-dismiss"
				className="absolute right-1.5 top-1.5 h-7 w-7 min-h-0 px-0 max-md:h-11 max-md:w-11 max-md:min-h-[44px] max-md:min-w-[44px] shrink-0"
				leftIcon={<X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
			/>
		</div>
	);
};
