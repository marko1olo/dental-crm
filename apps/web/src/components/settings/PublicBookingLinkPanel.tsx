import { AlertCircle, Globe, RefreshCw, Save } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAppLogicContext } from "../../contexts/AppLogicContext";
import { buildPublicBookingPortalUrl } from "../../lib/publicPortalRoute";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui";
import { BookingAntiSpamCard } from "./booking/BookingAntiSpamCard";
import {
	DEFAULT_BOOKING_CONFIG,
	type PublicBookingWidgetConfig,
	fetchBookingConfigFromServer,
	saveBookingConfigToServer,
} from "./booking/bookingConfigTypes";
import { BookingDoctorsAndServicesCard } from "./booking/BookingDoctorsAndServicesCard";
import { BookingLinkShareCard } from "./booking/BookingLinkShareCard";

export const PublicBookingLinkPanel: React.FC = () => {
	const { dashboard } = useAppLogicContext() as {
		dashboard?: {
			clinicSettings?: {
				profile?: { organizationId?: string | null; clinicName?: string } | null;
			} | null;
		} | null;
	};

	const organizationId = dashboard?.clinicSettings?.profile?.organizationId?.trim() ?? "";
	const clinicName = dashboard?.clinicSettings?.profile?.clinicName || "Клиника DENTE";

	const bookingUrl = useMemo(
		() => buildPublicBookingPortalUrl(organizationId) ?? "",
		[organizationId],
	);

	const [config, setConfig] = useState<PublicBookingWidgetConfig>(DEFAULT_BOOKING_CONFIG);
	const [isDirty, setIsDirty] = useState(false);
	const [isLoading, setIsLoading] = useState(false);
	const [isSaving, setIsSaving] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [saveError, setSaveError] = useState<string | null>(null);
	const isDirtyRef = useRef(false);
	const loadAbortRef = useRef<AbortController | null>(null);

	const loadFromServer = useCallback(async () => {
		if (!organizationId) return;
		loadAbortRef.current?.abort();
		const controller = new AbortController();
		loadAbortRef.current = controller;
		setIsLoading(true);
		setLoadError(null);
		try {
			const serverConfig = await fetchBookingConfigFromServer(controller.signal);
			if (controller.signal.aborted) return;
			if (!isDirtyRef.current) {
				setConfig(serverConfig);
			}
		} catch (err: unknown) {
			if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
				return;
			}
			clientLogger.warn("[PublicBookingLinkPanel] Failed to load booking policy from server", err);
			setLoadError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить настройки онлайн-записи с сервера.",
			);
		} finally {
			if (!controller.signal.aborted) {
				setIsLoading(false);
			}
		}
	}, [organizationId]);

	useEffect(() => {
		void loadFromServer();
		return () => {
			loadAbortRef.current?.abort();
		};
	}, [loadFromServer]);

	const handleChange = (updated: PublicBookingWidgetConfig) => {
		isDirtyRef.current = true;
		setIsDirty(true);
		setSaveError(null);
		setConfig(updated);
	};

	const handleSave = async () => {
		if (isSaving) return;
		setIsSaving(true);
		setSaveError(null);
		try {
			await saveBookingConfigToServer(config, organizationId);
			isDirtyRef.current = false;
			setIsDirty(false);
			showToast("Настройки онлайн-записи сохранены на сервере", "success");
		} catch (err: unknown) {
			clientLogger.warn("[PublicBookingLinkPanel] Failed to save booking policy to server", err);
			const message =
				err instanceof Error
					? err.message
					: "Не удалось сохранить настройки онлайн-записи на сервере. Повторите попытку.";
			setSaveError(message);
			showToast(message, "error");
		} finally {
			setIsSaving(false);
		}
	};

	return (
		<div className="space-y-4 animate-fade-in" data-testid="public-booking-panel">
			<div className="flex items-center justify-between flex-wrap gap-2">
				<div>
					<h3 className="text-base font-bold text-[var(--ink)] m-0 flex items-center gap-2">
						<Globe size={18} className="text-[var(--teal)]" />
						<span>Онлайн-запись и виджет</span>
					</h3>
					<p className="text-xs text-[var(--muted)] m-0">
						Прямая ссылка для пациентов, Яндекс.Карт, 2ГИС и виджет для сайта клиники.
					</p>
				</div>
				<div className="flex items-center gap-3 flex-wrap">
					{isDirty && (
						<span className="text-xs text-[var(--ink-muted)]" data-testid="public-booking-dirty-hint">
							Есть несохранённые изменения
						</span>
					)}
					<DenteButton
						type="button"
						variant="primary"
						onClick={() => void handleSave()}
						loading={isSaving}
						className="min-h-[44px] sm:min-h-[36px]"
						leftIcon={<Save size={14} />}
					>
						<span>Сохранить настройки</span>
					</DenteButton>
				</div>
			</div>

			{loadError && (
				<div
					role="alert"
					className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs text-[var(--ink)]"
					data-testid="public-booking-load-error"
				>
					<span className="flex items-center gap-2">
						<AlertCircle size={14} className="text-[var(--danger)] shrink-0" />
						<span>{loadError}</span>
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={isLoading}
						onClick={() => void loadFromServer()}
						leftIcon={<RefreshCw size={13} />}
					>
						<span>Повторить</span>
					</DenteButton>
				</div>
			)}

			{saveError && (
				<div
					role="alert"
					className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft,rgba(220,38,38,0.08))] px-3 py-2 text-xs text-[var(--ink)]"
					data-testid="public-booking-save-error"
				>
					<span className="flex items-center gap-2">
						<AlertCircle size={14} className="text-[var(--danger)] shrink-0" />
						<span>{saveError}</span>
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={isSaving}
						onClick={() => void handleSave()}
					>
						<span>Повторить</span>
					</DenteButton>
				</div>
			)}

			<BookingLinkShareCard bookingUrl={bookingUrl} clinicName={clinicName} />
			<div className="grid grid-cols-1 md:grid-cols-2 gap-4">
				<BookingDoctorsAndServicesCard config={config} onChange={handleChange} />
				<BookingAntiSpamCard config={config} onChange={handleChange} />
			</div>
		</div>
	);
};

export default PublicBookingLinkPanel;
