import React, { useEffect, useState, useCallback } from "react";
import { AlertTriangle, Camera, RefreshCw, Sparkles, ExternalLink } from "lucide-react";
import { resolveClinicTimeZone } from "@dental/shared";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { fetchPatientPhotosApi } from "../../../services/patientsApi";
import { useAppStore } from "../../../store/appStore";
import { DenteButton } from "../../ui";

export function formatPatientPhotoDate(
	iso: string | null | undefined,
	clinicTimezone?: string | null | undefined,
): string {
	if (!iso) return "";
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return "";
	return new Intl.DateTimeFormat("ru-RU", {
		timeZone: resolveClinicTimeZone(clinicTimezone),
		day: "numeric",
		month: "short",
	}).format(parsed);
}

export interface PatientPhotoItem {
	id: string;
	url: string;
	name: string;
	label?: string;
	type?: string;
	createdAt?: string;
}

export interface PatientPhotosTabProps {
	readonly patientId?: string | null | undefined;
	readonly patientName?: string | null | undefined;
	readonly cardNumber?: string | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly onOpenPhotoStudio: () => void;
}

export const PatientPhotosTab: React.FC<PatientPhotosTabProps> = ({
	patientId,
	patientName,
	cardNumber,
	clinicTimezone: propClinicTimezone,
	onOpenPhotoStudio,
}) => {
	const storeClinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const resolvedClinicTimezone = resolveClinicTimeZone(propClinicTimezone ?? storeClinicTimezone);
	const [isLoading, setIsLoading] = useState<boolean>(false);
	const [error, setError] = useState<string | null>(null);
	const [photos, setPhotos] = useState<readonly PatientPhotoItem[]>([]);

	const loadPhotos = useCallback(async () => {
		if (!patientId) {
			setPhotos([]);
			return;
		}

		setIsLoading(true);
		setError(null);

		try {
			const data = await fetchPatientPhotosApi(patientId);
			const combined: PatientPhotoItem[] = [];

			// 1. Извлекаем слоты из фотопротокола
			const protocol = isPlainRecord(data.protocol) ? data.protocol : null;
			const protocolCreatedAt =
				protocol && typeof protocol.createdAt === "string" ? protocol.createdAt : undefined;
			const protocolUpdatedAt =
				protocol && typeof protocol.updatedAt === "string" ? protocol.updatedAt : undefined;
			if (protocol && isPlainRecord(protocol.slots)) {
				for (const [slotId, slotVal] of Object.entries(protocol.slots)) {
					if (typeof slotVal === "string" && slotVal.trim()) {
						const slotCreatedAt = protocolUpdatedAt ?? protocolCreatedAt;
						combined.push({
							id: `slot-${slotId}`,
							url: slotVal,
							name: slotId,
							label: slotId,
							...(slotCreatedAt !== undefined ? { createdAt: slotCreatedAt } : {}),
						});
					} else if (isPlainRecord(slotVal)) {
						const url =
							typeof slotVal.url === "string"
								? slotVal.url
								: typeof slotVal.imageUrl === "string"
									? slotVal.imageUrl
									: "";
						const slotLabel = typeof slotVal.label === "string" ? slotVal.label : slotId;
						const createdAt =
							typeof slotVal.timestamp === "string" ? slotVal.timestamp : protocolUpdatedAt;
						if (url) {
							combined.push({
								id: `slot-${slotId}`,
								url,
								name: slotLabel,
								label: slotLabel,
								...(createdAt !== undefined ? { createdAt } : {}),
							});
						}
					}
				}
			}

			// 2. Извлекаем прикрепленные снимки визитов и attachments
			if (Array.isArray(data.photos)) {
				for (const entry of data.photos) {
					if (!isPlainRecord(entry) || typeof entry.url !== "string") continue;
					const url = entry.url;
					if (url && !combined.some((item) => item.url === url)) {
						const name = typeof entry.name === "string" ? entry.name : "Клинический снимок";
						const label = typeof entry.name === "string" ? entry.name : "Снимок приёма";
						combined.push({
							id: typeof entry.id === "string" ? entry.id : `photo-${combined.length}`,
							url,
							name,
							label,
							...(typeof entry.type === "string" ? { type: entry.type } : {}),
							...(typeof entry.createdAt === "string" ? { createdAt: entry.createdAt } : {}),
						});
					}
				}
			}

			setPhotos(combined);
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось загрузить галерею снимков";
			setError(msg);
			setPhotos([]);
		} finally {
			setIsLoading(false);
		}
	}, [patientId]);

	useEffect(() => {
		loadPhotos();
	}, [loadPhotos]);

	return (
		<div
			className="p-4 sm:p-6 flex flex-col gap-4 min-h-[320px] bg-[var(--paper-soft)] rounded-2xl border border-[var(--line)]"
			data-testid="patient-photos-panel"
		>
			{/* Верхний тулбар действий */}
			<div className="flex items-center justify-between flex-wrap gap-3 pb-2 border-b border-[var(--line-subtle)]">
				<div className="flex items-center gap-2.5">
					<div className="w-9 h-9 rounded-xl bg-[var(--teal-soft,rgba(13,148,136,0.12))] text-[var(--teal,#0d9488)] flex items-center justify-center shrink-0">
						<Camera className="w-5 h-5" />
					</div>
					<div>
						<h3 className="text-sm sm:text-base font-bold text-[var(--ink)] m-0 flex items-center gap-2">
							<span>Клинический фотопротокол</span>
							{photos.length > 0 && (
								<span className="text-xs px-2 py-0.5 rounded-full bg-[var(--teal-soft,rgba(13,148,136,0.12))] text-[var(--teal,#0d9488)] font-bold">
									{photos.length} снимков
								</span>
							)}
						</h3>
						<p className="text-xs text-[var(--muted)] m-0">
							12 стандартных проекций, цифровая эстетика DSD и сопоставление До / После
						</p>
					</div>
				</div>

				<div className="flex items-center gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={loadPhotos}
						className="w-8 px-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
						title="Обновить снимки"
						aria-label="Обновить снимки"
						leftIcon={<RefreshCw className={`w-4 h-4 shrink-0 ${isLoading ? "animate-spin text-[var(--teal,#0d9488)]" : ""}`} />}
					/>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						onClick={onOpenPhotoStudio}
						className="rounded-xl shadow-xs"
						data-testid="open-photo-protocol-modal-btn"
						leftIcon={<Camera className="w-4 h-4 shrink-0" />}
					>
						<span>Открыть студию фотопротокола</span>
					</DenteButton>
				</div>
			</div>

			{/* Тело вкладки */}
			{isLoading ? (
				<div className="flex flex-col items-center justify-center p-12 text-[var(--muted)] gap-3">
					<RefreshCw className="w-6 h-6 animate-spin text-[var(--teal,#0d9488)]" />
					<span className="text-xs font-semibold">Загрузка снимков пациента...</span>
				</div>
			) : error ? (
				<div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-900 dark:text-rose-100 flex items-center justify-between gap-3">
					<div className="flex items-center gap-2 min-w-0">
						<AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
						<span className="text-xs font-medium">{error}</span>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={loadPhotos}
						className="shrink-0"
					>
						Повторить
					</DenteButton>
				</div>
			) : photos.length === 0 ? (
				<div className="flex flex-col items-center justify-center gap-3 text-center py-10 px-4">
					<div className="w-14 h-14 rounded-2xl bg-[var(--teal-soft,rgba(13,148,136,0.1))] text-[var(--teal,#0d9488)] flex items-center justify-center">
						<Camera className="w-7 h-7 opacity-80" />
					</div>
					<div className="max-w-md">
						<h4 className="text-sm sm:text-base font-bold text-[var(--ink)] m-0">
							Клинический фотопротокол формируется
						</h4>
						<p className="text-xs text-[var(--muted)] mt-1.5 mb-4 leading-relaxed">
							В карте пациента пока нет сохраненных дентальных снимков. Запустите студию фотопротокола для пакетной загрузки, разметки FDI или съёмки с мобильного моста.
						</p>
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							onClick={onOpenPhotoStudio}
							className="rounded-xl shadow-xs"
							leftIcon={<Sparkles className="w-4 h-4 shrink-0" />}
						>
							<span>Загрузить первые снимки</span>
						</DenteButton>
					</div>
				</div>
			) : (
				<div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 overflow-y-auto max-h-[480px] p-1">
					{photos.map((item) => (
						<div
							key={item.id}
							onClick={onOpenPhotoStudio}
							className="group relative rounded-xl overflow-hidden border border-[var(--line)] bg-[var(--paper)] hover:border-[var(--teal,#0d9488)] transition-all cursor-pointer shadow-xs flex flex-col"
						>
							<div className="relative aspect-4/3 w-full bg-[var(--paper-soft)] overflow-hidden flex items-center justify-center">
								<img
									src={item.url}
									alt={item.name}
									className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
									loading="lazy"
								/>
								<div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
									<span className="text-[11px] font-bold text-white bg-black/60 px-2 py-1 rounded-md backdrop-blur-xs flex items-center gap-1">
										<ExternalLink className="w-3 h-3" />
										<span>Студия</span>
									</span>
								</div>
							</div>
							<div className="p-2 flex flex-col justify-between gap-1 grow">
								<span className="text-xs font-semibold text-[var(--ink)] line-clamp-1" title={item.name}>
									{item.name}
								</span>
								{item.createdAt && (
									<span className="text-[10px] text-[var(--muted)]">
										{formatPatientPhotoDate(item.createdAt, resolvedClinicTimezone)}
									</span>
								)}
							</div>
						</div>
					))}
				</div>
			)}
		</div>
	);
};

export default PatientPhotosTab;
