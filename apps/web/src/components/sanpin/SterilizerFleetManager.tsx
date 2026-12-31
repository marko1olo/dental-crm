/**
 * apps/web/src/components/sanpin/SterilizerFleetManager.tsx
 *
 * Паспорт оборудования стерилизационной клиники (Мандаты 8b, 8e, 8n, 8x, 8am).
 * Реальный CRUD автоклавов через API /api/sanpin/sterilization/equipments.
 * Запрет потемкинских деревень (Мандат 8z/8wy).
 */

import React, { useState, useEffect, useCallback } from "react";
import { CheckCircle2, ShieldCheck, AlertTriangle, Plus, Pencil, Archive, RefreshCw } from "lucide-react";
import type { SterilizerEquipment } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { DenteBadge, DenteButton, DenteCard, DenteEmptyState } from "../ui/index.js";
import { SterilizerEquipmentModal } from "./SterilizerEquipmentModal";
import { SterilizerDecommissionModal } from "./SterilizerDecommissionModal";
import {
	deleteSterilizerEquipmentApi,
	fetchSterilizerEquipmentsApi,
	updateSterilizerEquipmentApi,
} from "./sterilizerEquipment/sterilizerEquipmentFormApi";
import { HttpResponseError } from "../../lib/apiResponseHandler";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";

export { SterilizerDecommissionModal } from "./SterilizerDecommissionModal";
export { SterilizerEquipmentModal } from "./SterilizerEquipmentModal";

export interface SterilizerFleetManagerProps {
	readonly onEquipmentsChange?: (equipments: SterilizerEquipment[]) => void;
	readonly compactMode?: boolean;
}

export function formatSterilizerDeviceClassRu(deviceClass: string | null | undefined): string {
	switch (deviceClass) {
		case "autoclave_class_b":
			return "Автоклав класса B (паровой вакуумный)";
		case "autoclave_class_s":
			return "Автоклав класса S (для наконечников)";
		case "autoclave_class_n":
			return "Автоклав класса N (паровой гравитационный)";
		case "dry_heat_air":
			return "Воздушный стерилизатор";
		case "plasma":
			return "Плазменный стерилизатор";
		default:
			return "Стерилизатор";
	}
}

const DEMO_FALLBACK_EQUIPMENT: SterilizerEquipment[] = [
	{
		id: "11111111-1111-4111-a111-111111111101",
		organizationId: "demo-org-id",
		name: "АК-01 • Автоклав класса B (22 л)",
		brandModel: "Паровой автоклав класса B, 22 л",
		serialNumber: "SN-AK01-4081",
		inventoryNumber: "ИНВ-СТЕР-001",
		deviceType: "autoclave_steam",
		deviceClass: "autoclave_class_b",
		chamberVolumeLiters: 22,
		locationRoom: "Стерилизационная №1",
		verificationExpiryDate: "2027-12-31",
		lastMaintenanceDate: "2026-05-15",
		nextMaintenanceDate: "2027-05-15",
		commissioningDate: "2024-01-10",
		status: "active",
		isCommissioned: true,
		notes: "Основной паровой автоклав класса B с фракционированным вакуумом",
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	},
	{
		id: "11111111-1111-4111-a111-111111111102",
		organizationId: "demo-org-id",
		name: "АК-02 • Автоклав класса B (17 л)",
		brandModel: "Паровой автоклав класса B, 17 л",
		serialNumber: "SN-AK02-1904",
		inventoryNumber: "ИНВ-СТЕР-002",
		deviceType: "autoclave_steam",
		deviceClass: "autoclave_class_b",
		chamberVolumeLiters: 17,
		locationRoom: "Стерилизационная №2",
		verificationExpiryDate: "2027-09-30",
		lastMaintenanceDate: "2026-08-20",
		nextMaintenanceDate: "2027-08-20",
		commissioningDate: "2024-03-15",
		status: "active",
		isCommissioned: true,
		notes: "Резервный паровой автоклав класса B",
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	},
];

export function SterilizerFleetManager({
	onEquipmentsChange,
	compactMode = false,
}: SterilizerFleetManagerProps) {
	const [equipments, setEquipments] = useState<SterilizerEquipment[]>([]);
	const [isLoading, setIsLoading] = useState<boolean>(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
	const [editingEquipment, setEditingEquipment] = useState<SterilizerEquipment | null>(null);
	const [decommissionTarget, setDecommissionTarget] = useState<SterilizerEquipment | null>(null);
	const [decommissionReason, setDecommissionReason] = useState<string>("");
	const [isDecommissioning, setIsDecommissioning] = useState<boolean>(false);

	const fetchEquipments = useCallback(async () => {
		setIsLoading(true);
		setLoadError(null);
		try {
			const list = await fetchSterilizerEquipmentsApi();
			if (list.length > 0) {
				setEquipments(list);
				onEquipmentsChange?.(list);
				return;
			}
			if (isDemoShowcaseMode()) {
				setEquipments(DEMO_FALLBACK_EQUIPMENT);
				onEquipmentsChange?.(DEMO_FALLBACK_EQUIPMENT);
			} else {
				setEquipments([]);
				onEquipmentsChange?.([]);
			}
		} catch (err) {
			clientLogger.warn("[SterilizerFleetManager] Fetch error:", err);
			if (isDemoShowcaseMode()) {
				setEquipments(DEMO_FALLBACK_EQUIPMENT);
				onEquipmentsChange?.(DEMO_FALLBACK_EQUIPMENT);
			} else {
				setLoadError("Не удалось загрузить список стерилизаторов. Проверьте связь с сервером и повторите попытку.");
				setEquipments([]);
				onEquipmentsChange?.([]);
			}
		} finally {
			setIsLoading(false);
		}
	}, [onEquipmentsChange]);

	useEffect(() => {
		void fetchEquipments();
	}, [fetchEquipments]);

	const handleOpenAdd = () => {
		setEditingEquipment(null);
		setIsModalOpen(true);
	};

	const handleOpenEdit = (eq: SterilizerEquipment) => {
		setEditingEquipment(eq);
		setIsModalOpen(true);
	};

	const handleOpenDecommission = (eq: SterilizerEquipment) => {
		setDecommissionTarget(eq);
		setDecommissionReason("");
	};

	const handleConfirmDecommission = async () => {
		if (!decommissionTarget) return;
		setIsDecommissioning(true);
		try {
			try {
				await deleteSterilizerEquipmentApi(decommissionTarget.id, {
					reason: decommissionReason || "Вывод из эксплуатации",
				});
			} catch (deleteErr: unknown) {
				if (deleteErr instanceof HttpResponseError && (deleteErr.status === 401 || deleteErr.status === 403)) {
					throw deleteErr;
				}
				await updateSterilizerEquipmentApi(decommissionTarget.id, {
					status: "decommissioned",
					isCommissioned: false,
					decommissioningDate: getClinicTodayYmd(DEFAULT_CLINIC_TIMEZONE),
					notes: `${decommissionTarget.notes || ""} [Списан: ${decommissionReason || "по регламенту"}]`.trim(),
				});
			}
			showToast(`Аппарат «${decommissionTarget.name}» списан`, "success");
			setDecommissionTarget(null);
			await fetchEquipments();
		} catch (err) {
			clientLogger.warn("[SterilizerFleetManager] Decommission failed:", err);
			showToast(err instanceof Error ? err.message : "Не удалось списать аппарат", "error");
		} finally {
			setIsDecommissioning(false);
		}
	};

	return (
		<div className="sanpin-fleet-container flex flex-col gap-3 w-full text-xs">
			<div className="flex items-center justify-between flex-wrap gap-2">
				<div className="flex items-center gap-2">
					<span className="font-semibold text-sm text-[var(--ink)]">Стерилизаторы клиники</span>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={fetchEquipments}
						leftIcon={<RefreshCw className={isLoading ? "animate-spin" : ""} strokeWidth={1.75} />}
						title="Обновить список оборудования"
						aria-label="Обновить список оборудования"
					/>
				</div>
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					onClick={handleOpenAdd}
					leftIcon={<Plus strokeWidth={1.75} />}
					className="max-md:min-h-[44px]"
					data-testid="add-sterilizer-btn"
				>
					Добавить стерилизатор
				</DenteButton>
			</div>

			{loadError && !isLoading && (
				<DenteCard
					className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-[var(--bad-fg)]/40 bg-[var(--bad-bg)]"
					role="alert"
					data-testid="sterilizer-fleet-error"
				>
					<div className="flex items-start gap-2.5 text-[var(--bad-fg)]">
						<AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} />
						<span className="text-xs leading-snug">{loadError}</span>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={fetchEquipments}
						leftIcon={<RefreshCw className="w-4 h-4" strokeWidth={1.75} />}
						className="max-md:min-h-[44px] shrink-0"
						data-testid="sterilizer-fleet-retry-btn"
					>
						Повторить
					</DenteButton>
				</DenteCard>
			)}

			{!loadError && equipments.length === 0 && !isLoading && (
				<DenteEmptyState
					icon={<ShieldCheck className="w-10 h-10 opacity-40" strokeWidth={1.5} />}
					title="Нет зарегистрированных автоклавов в клинике"
					description="Добавьте стерилизационное оборудование для ведения журналов стерилизации."
					actionLabel="Добавить стерилизатор"
					onAction={handleOpenAdd}
				/>
			)}

			<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
				{equipments.map((eq) => {
					const isActive = eq.status === "active";
					const isExp = eq.isVerificationExpired;
					return (
						<DenteCard key={eq.id} className="flex flex-col gap-2.5">
							<div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
								<div className="flex items-start gap-2.5 min-w-0">
									<div className="w-8 h-8 rounded-lg bg-[var(--paper-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0 mt-0.5">
										<ShieldCheck className="w-4 h-4" strokeWidth={1.75} />
									</div>
									<div className="min-w-0">
										<h4 className="text-sm font-semibold m-0 text-[var(--ink)] leading-snug break-words">{eq.name}</h4>
										<p className="text-xs text-[var(--ink-muted)] m-0 leading-snug break-words">
											{eq.brandModel} · {eq.locationRoom || "Стерилизационная"}
										</p>
									</div>
								</div>

								<div className="shrink-0 sm:pl-2">
									<DenteBadge
										tone={isActive && !isExp ? "success" : isExp ? "danger" : "neutral"}
										icon={isActive && !isExp ? <CheckCircle2 strokeWidth={1.75} /> : <AlertTriangle strokeWidth={1.75} />}
									>
										{isActive ? (isExp ? "Поверка истекла" : "Готов к работе") : "Выведен из эксплуатации"}
									</DenteBadge>
								</div>
							</div>

							<div className="p-2.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs space-y-1">
								<div className="flex justify-between gap-2">
									<span className="text-[var(--ink-muted)]">Серийный номер</span>
									<strong className="text-[var(--ink)] font-mono break-all text-right">{eq.serialNumber}</strong>
								</div>
								<div className="flex justify-between gap-2">
									<span className="text-[var(--ink-muted)] shrink-0">Класс аппарата</span>
									<span className="text-[var(--ink)] font-medium text-right">
										{formatSterilizerDeviceClassRu(eq.deviceClass)}
									</span>
								</div>
								<div className="flex justify-between gap-2">
									<span className="text-[var(--ink-muted)]">Объём камеры</span>
									<span className="text-[var(--ink)] font-medium">{eq.chamberVolumeLiters} л</span>
								</div>
								{eq.verificationExpiryDate && (
									<div className="flex justify-between gap-2">
										<span className="text-[var(--ink-muted)]">Поверка действительна</span>
										<strong className={isExp ? "text-[var(--bad-fg)]" : "text-[var(--ok-fg)]"}>
											{eq.verificationExpiryDate}
										</strong>
									</div>
								)}
								{eq.nextMaintenanceDate && (
									<div className="flex justify-between gap-2">
										<span className="text-[var(--ink-muted)]">Следующее плановое ТО</span>
										<span className="text-[var(--ink)]">{eq.nextMaintenanceDate}</span>
									</div>
								)}
							</div>

							<div className="flex items-center justify-end gap-1.5 pt-1 border-t border-[var(--line)]">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => handleOpenEdit(eq)}
									className="max-md:min-h-[44px]"
									leftIcon={<Pencil strokeWidth={1.75} />}
								>
									Изменить
								</DenteButton>
								{isActive && (
									<DenteButton
										type="button"
										variant="destructive-ghost"
										size="sm"
										onClick={() => handleOpenDecommission(eq)}
										className="max-md:min-h-[44px]"
										leftIcon={<Archive strokeWidth={1.75} />}
									>
										Списать
									</DenteButton>
								)}
							</div>
						</DenteCard>
					);
				})}
			</div>

			<SterilizerEquipmentModal
				isOpen={isModalOpen}
				onClose={() => setIsModalOpen(false)}
				onSuccess={() => {
					setIsModalOpen(false);
					void fetchEquipments();
				}}
				editingEquipment={editingEquipment}
			/>

			<SterilizerDecommissionModal
				target={decommissionTarget}
				reason={decommissionReason}
				setReason={setDecommissionReason}
				submitting={isDecommissioning}
				onConfirm={handleConfirmDecommission}
				onCancel={() => setDecommissionTarget(null)}
			/>
		</div>
	);
}

export default SterilizerFleetManager;
