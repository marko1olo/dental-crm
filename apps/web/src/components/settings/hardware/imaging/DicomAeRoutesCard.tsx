import React, { useCallback, useEffect, useState } from "react";
import { FolderSearch, Play, Plus, Radio, RefreshCw, Save, Square, Trash2 } from "lucide-react";
import type {
	DicomAeRouteUpsertInput,
	DicomAutoBindPolicy,
	DicomCharsetProfile,
} from "@dental/shared";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { showToast } from "../../../GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteCheckbox,
	DenteEmptyState,
	DenteInput,
	DenteSelect,
	DenteStatusBanner,
} from "../../../ui/index.js";
import {
	AUTOBIND_LABELS,
	CHARSET_LABELS,
	fetchDicomAeRoutes,
	fetchDicomServerStatus,
	fetchWorkstationOptions,
	saveDicomAeRoutes,
	scanHotFolderBridgeNow,
	startDicomServer,
	startHotFolderBridge,
	stopDicomServer,
	stopHotFolderBridge,
	type DicomServerStatusSummary,
	type WorkstationOption,
} from "./dicomAndCtApi";

interface EditableAeRoute {
	readonly localKey: string;
	readonly id?: string | undefined;
	readonly calledAeTitle: string;
	readonly callingAeTitle: string;
	readonly displayLabel: string;
	readonly defaultWorkstationId: string;
	readonly charsetProfile: DicomCharsetProfile;
	readonly modalityOverride: string;
	readonly autoBindPolicy: DicomAutoBindPolicy;
	readonly isActive: boolean;
}

function createEmptyRoute(defaultWsId: string): EditableAeRoute {
	return {
		localKey: `new-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
		calledAeTitle: "",
		callingAeTitle: "",
		displayLabel: "Рентген-кабинет",
		defaultWorkstationId: defaultWsId,
		charsetProfile: "utf8",
		modalityOverride: "",
		autoBindPolicy: "patient_id_then_name_dob",
		isActive: true,
	};
}

export const DicomAeRoutesCard: React.FC = () => {
	const [routes, setRoutes] = useState<EditableAeRoute[]>([]);
	const [workstations, setWorkstations] = useState<readonly WorkstationOption[]>([]);
	const [serverStatus, setServerStatus] = useState<DicomServerStatusSummary | null>(null);
	const [isLoading, setIsLoading] = useState(true);
	const [isSaving, setIsSaving] = useState(false);
	const [isTogglingServer, setIsTogglingServer] = useState(false);
	const [isTogglingBridge, setIsTogglingBridge] = useState(false);
	const [isScanningBridge, setIsScanningBridge] = useState(false);
	const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);

	const loadAll = useCallback(async () => {
		setIsLoading(true);
		setErrorMessage(null);
		try {
			const [loadedRoutes, loadedWs, loadedStatus] = await Promise.all([
				fetchDicomAeRoutes(),
				fetchWorkstationOptions(),
				fetchDicomServerStatus(),
			]);
			setWorkstations(loadedWs);
			setServerStatus(loadedStatus);
			setRoutes(
				loadedRoutes.map((r) => ({
					localKey: r.id,
					id: r.id,
					calledAeTitle: r.calledAeTitle,
					callingAeTitle: r.callingAeTitle ?? "",
					displayLabel: r.displayLabel,
					defaultWorkstationId: r.defaultWorkstationId ?? "",
					charsetProfile: r.charsetProfile,
					modalityOverride: r.modalityOverride ?? "",
					autoBindPolicy: r.autoBindPolicy,
					isActive: r.isActive,
				})),
			);
			setHasUnsavedChanges(false);
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось загрузить маршруты приёма снимков";
			clientLogger.warn("[DicomAeRoutesCard] Load failed", err, {
				module: "HardwareImaging",
			});
			setErrorMessage(msg);
		} finally {
			setIsLoading(false);
		}
	}, []);

	useEffect(() => {
		void loadAll();
	}, [loadAll]);

	const handleAddRoute = () => {
		const firstWs = workstations[0]?.id ?? "";
		setRoutes((prev) => [...prev, createEmptyRoute(firstWs)]);
		setHasUnsavedChanges(true);
	};

	const handleUpdateRoute = (
		localKey: string,
		patch: Partial<EditableAeRoute>,
	) => {
		setRoutes((prev) =>
			prev.map((row) => (row.localKey === localKey ? { ...row, ...patch } : row)),
		);
		setHasUnsavedChanges(true);
	};

	const handleRemoveRoute = (localKey: string) => {
		setRoutes((prev) => prev.filter((row) => row.localKey !== localKey));
		setHasUnsavedChanges(true);
	};

	const handleSaveRoutes = async () => {
		const invalidAeRoute = routes.find(
			(r) => !/^[A-Za-z0-9._-]{1,16}$/.test(r.calledAeTitle.trim()),
		);
		if (invalidAeRoute) {
			const msg =
				"Укажите корректный AE Title приёмника (1–16 латинских букв, цифр, точек, дефисов или подчёркиваний).";
			setErrorMessage(msg);
			showToast(msg, "error");
			return;
		}
		setIsSaving(true);
		setErrorMessage(null);
		try {
			const payload: DicomAeRouteUpsertInput[] = routes.map((r) => ({
				...(r.id ? { id: r.id } : {}),
				calledAeTitle: r.calledAeTitle.trim(),
				callingAeTitle: r.callingAeTitle.trim() || null,
				displayLabel: r.displayLabel.trim() || "Кабинет",
				defaultWorkstationId: r.defaultWorkstationId || null,
				charsetProfile: r.charsetProfile,
				modalityOverride: r.modalityOverride.trim() || null,
				autoBindPolicy: r.autoBindPolicy,
				isActive: r.isActive,
			}));
			const saved = await saveDicomAeRoutes(payload);
			setRoutes(
				saved.map((r) => ({
					localKey: r.id,
					id: r.id,
					calledAeTitle: r.calledAeTitle,
					callingAeTitle: r.callingAeTitle ?? "",
					displayLabel: r.displayLabel,
					defaultWorkstationId: r.defaultWorkstationId ?? "",
					charsetProfile: r.charsetProfile,
					modalityOverride: r.modalityOverride ?? "",
					autoBindPolicy: r.autoBindPolicy,
					isActive: r.isActive,
				})),
			);
			setHasUnsavedChanges(false);
			showToast("Маршруты приёма снимков сохранены", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось сохранить маршруты приёма снимков";
			clientLogger.warn("[DicomAeRoutesCard] Save failed", err, {
				module: "HardwareImaging",
			});
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setIsSaving(false);
		}
	};

	const handleToggleServer = async () => {
		const isRunning = Boolean(serverStatus?.isRunning);
		setIsTogglingServer(true);
		setErrorMessage(null);
		try {
			const next = isRunning ? await stopDicomServer() : await startDicomServer();
			setServerStatus((prev) => ({
				...next,
				...(prev?.bridge ? { bridge: prev.bridge } : {}),
			}));
			showToast(
				isRunning ? "Сетевой приёмник снимков остановлен" : `Сетевой приёмник снимков запущен на порту ${next.port}`,
				"success",
			);
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось переключить состояние приёмника снимков";
			clientLogger.warn("[DicomAeRoutesCard] Toggle server failed", err, { module: "HardwareImaging" });
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setIsTogglingServer(false);
		}
	};

	const handleToggleBridge = async () => {
		const isWatching = Boolean(serverStatus?.bridge?.isWatching);
		setIsTogglingBridge(true);
		setErrorMessage(null);
		try {
			const nextBridge = isWatching ? await stopHotFolderBridge() : await startHotFolderBridge();
			setServerStatus((prev) => (prev ? { ...prev, bridge: nextBridge } : prev));
			showToast(
				isWatching ? "Наблюдение за папкой снимков остановлено" : "Наблюдение за папкой снимков запущено",
				"success",
			);
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось переключить наблюдение за папкой снимков";
			clientLogger.warn("[DicomAeRoutesCard] Toggle bridge failed", err, { module: "HardwareImaging" });
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setIsTogglingBridge(false);
		}
	};

	const handleScanBridgeNow = async () => {
		setIsScanningBridge(true);
		setErrorMessage(null);
		try {
			const res = await scanHotFolderBridgeNow();
			if (res.status) {
				setServerStatus((prev) => (prev ? { ...prev, bridge: res.status } : prev));
			}
			showToast(res.message || `Проверка завершена: найдено файлов ${res.scannedCount}`, "success");
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось проверить папку снимков";
			clientLogger.warn("[DicomAeRoutesCard] Bridge scan-now failed", err, { module: "HardwareImaging" });
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setIsScanningBridge(false);
		}
	};

	const workstationSelectOptions = [
		{ value: "", label: "Любое рабочее место клиники" },
		...workstations.map((w) => ({
			value: w.id,
			label: w.displayName,
			description: w.platform,
		})),
	];

	return (
		<DenteCard
			title="Маршруты приёма снимков"
			subtitle="AE Title · Кабинет · Порт · Рабочая станция"
			headerActions={
				<div className="flex items-center gap-2 flex-wrap">
					{serverStatus ? (
						<div className="flex items-center gap-1.5 flex-wrap">
							<DenteBadge tone={serverStatus.isRunning ? "success" : "neutral"}>
								{serverStatus.isRunning
									? `Приёмник активен · Порт ${serverStatus.port}`
									: `Порт ${serverStatus.port} · Остановлен`}
							</DenteBadge>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={isTogglingServer}
								onClick={() => void handleToggleServer()}
								leftIcon={
									serverStatus.isRunning
										? <Square className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
										: <Play className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
								}
								className="max-md:min-h-[44px]"
								data-testid="btn-toggle-dicom-server"
							>
								<span>{serverStatus.isRunning ? "Остановить" : "Запустить"}</span>
							</DenteButton>
						</div>
					) : null}
					{routes.length > 0 && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={handleAddRoute}
							leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							className="max-md:min-h-[44px]"
							data-testid="btn-add-dicom-ae-route"
						>
							<span>Добавить маршрут</span>
						</DenteButton>
					)}
					{(routes.length > 0 || hasUnsavedChanges) && (
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							loading={isSaving}
							onClick={() => void handleSaveRoutes()}
							leftIcon={<Save className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							className="max-md:min-h-[44px]"
							data-testid="btn-save-dicom-ae-routes"
						>
							<span>{isSaving ? "Сохранение..." : "Сохранить маршруты"}</span>
						</DenteButton>
					)}
				</div>
			}
			data-testid="dicom-ae-routes-card"
		>
			<div className="space-y-3">
				{errorMessage ? (
					<DenteStatusBanner
						tone="warning"
						message="Ошибка работы с маршрутами приёма снимков"
						detail={errorMessage}
						actionLabel="Повторить"
						onAction={() => void loadAll()}
					/>
				) : null}

				{serverStatus?.bridge ? (
					<div className="p-3 rounded-xl bg-[var(--paper-soft)] flex items-center justify-between gap-3 flex-wrap">
						<div className="flex items-center gap-2 min-w-0">
							<FolderSearch className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
							<div className="min-w-0">
								<div className="text-xs font-semibold text-[var(--ink)]">
									Папка автоприёма снимков
								</div>
								<div className="text-xs text-[var(--ink-muted)] truncate">
									{serverStatus.bridge.isWatching
										? `Активно${serverStatus.bridge.watchedDirectory ? ` · ${serverStatus.bridge.watchedDirectory}` : ""}`
										: "Наблюдение остановлено"}
								</div>
							</div>
						</div>
						<div className="flex items-center gap-2 flex-wrap">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={isScanningBridge}
								onClick={() => void handleScanBridgeNow()}
								leftIcon={<RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isScanningBridge ? "animate-spin" : ""}`} aria-hidden="true" />}
								className="max-md:min-h-[44px]"
								data-testid="btn-scan-hot-folder-bridge"
							>
								<span>Проверить папку</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={isTogglingBridge}
								onClick={() => void handleToggleBridge()}
								leftIcon={
									serverStatus.bridge.isWatching
										? <Square className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
										: <Play className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
								}
								className="max-md:min-h-[44px]"
								data-testid="btn-toggle-hot-folder-bridge"
							>
								<span>{serverStatus.bridge.isWatching ? "Остановить" : "Запустить"}</span>
							</DenteButton>
						</div>
					</div>
				) : null}

				{isLoading ? (
					<div className="py-6 flex items-center justify-center gap-2 text-xs text-[var(--ink-muted)]">
						<RefreshCw className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
						<span>Загрузка маршрутов приёма снимков...</span>
					</div>
				) : routes.length === 0 ? (
					<DenteEmptyState
						icon={<Radio className="w-8 h-8 stroke-1" aria-hidden="true" />}
						title="Сетевые маршруты не заданы"
						description="Добавьте маршрут для приёма снимков с аппаратов."
						actionLabel="Добавить маршрут"
						actionIcon={<Plus className="w-4 h-4 shrink-0" aria-hidden="true" />}
						onAction={handleAddRoute}
						compact
						className="!border-0"
						testId="btn-add-dicom-ae-route"
					/>
				) : (
					<div className="space-y-3">
						{routes.map((route) => (
							<div
								key={route.localKey}
								className="p-3 rounded-xl bg-[var(--paper-soft)] space-y-3"
								data-testid={`dicom-ae-route-row-${route.calledAeTitle}`}
							>
								<div className="grid grid-cols-1 md:grid-cols-4 gap-3">
									<DenteInput
										label="AE Title приёмника"
										value={route.calledAeTitle}
										onChange={(e) =>
											handleUpdateRoute(route.localKey, {
												calledAeTitle: e.target.value,
											})
										}
										placeholder="DENTE_PACS"
									/>
									<DenteInput
										label="AE Title аппарата (необяз.)"
										value={route.callingAeTitle}
										onChange={(e) =>
											handleUpdateRoute(route.localKey, {
												callingAeTitle: e.target.value,
											})
										}
										placeholder="VATECH_CBCT"
									/>
									<DenteInput
										label="Кабинет или название"
										value={route.displayLabel}
										onChange={(e) =>
											handleUpdateRoute(route.localKey, {
												displayLabel: e.target.value,
											})
										}
										placeholder="Кабинет 2 — Томограф"
									/>
									<DenteInput
										label="Порт приёмника"
										value={String(serverStatus?.port ?? 11112)}
										readOnly
									/>
								</div>

								<div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
									<DenteSelect
										label="Рабочая станция"
										value={route.defaultWorkstationId}
										onChange={(val) =>
											handleUpdateRoute(route.localKey, {
												defaultWorkstationId: val,
											})
										}
										options={workstationSelectOptions}
									/>

									<DenteSelect
										label="Кодировка ФИО"
										value={route.charsetProfile}
										onChange={(val) => {
											if (
												val === "utf8" ||
												val === "cyrillic_iso" ||
												val === "latin_translit"
											) {
												handleUpdateRoute(route.localKey, {
													charsetProfile: val,
												});
											}
										}}
										options={[
											{ value: "utf8", label: CHARSET_LABELS.utf8 },
											{
												value: "cyrillic_iso",
												label: CHARSET_LABELS.cyrillic_iso,
											},
											{
												value: "latin_translit",
												label: CHARSET_LABELS.latin_translit,
											},
										]}
									/>

									<DenteSelect
										label="Привязка к карте пациента"
										value={route.autoBindPolicy}
										onChange={(val) => {
											if (
												val === "patient_id_then_name_dob" ||
												val === "patient_id_only" ||
												val === "unassigned_inbox"
											) {
												handleUpdateRoute(route.localKey, {
													autoBindPolicy: val,
												});
											}
										}}
										options={[
											{
												value: "patient_id_then_name_dob",
												label: AUTOBIND_LABELS.patient_id_then_name_dob,
											},
											{
												value: "patient_id_only",
												label: AUTOBIND_LABELS.patient_id_only,
											},
											{
												value: "unassigned_inbox",
												label: AUTOBIND_LABELS.unassigned_inbox,
											},
										]}
									/>
								</div>

								<div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--line)] flex-wrap">
									<DenteCheckbox
										checked={route.isActive}
										onCheckedChange={(checked) =>
											handleUpdateRoute(route.localKey, {
												isActive: checked,
											})
										}
										label="Маршрут активен"
									/>

									<DenteButton
										type="button"
										variant="destructive"
										size="sm"
										onClick={() => handleRemoveRoute(route.localKey)}
										leftIcon={<Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
										className="max-md:min-h-[44px]"
									>
										<span>Удалить маршрут</span>
									</DenteButton>
								</div>
							</div>
						))}
					</div>
				)}
			</div>
		</DenteCard>
	);
};
