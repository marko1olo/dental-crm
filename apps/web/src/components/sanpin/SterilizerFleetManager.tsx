/**
 * apps/web/src/components/sanpin/SterilizerFleetManager.tsx
 *
 * Паспорт оборудования стерилизационной клиники (Мандаты 8b, 8e, 8n, 8x, 8am).
 * Реальный CRUD автоклавов через API /api/sanpin/sterilization/equipments.
 * Запрет потемкинских деревень (Мандат 8z/8wy).
 */

import React, { useState, useEffect, useCallback } from "react";
import { CheckCircle2, ShieldCheck, AlertTriangle, Plus, Pencil, Archive, RefreshCw } from "lucide-react";
import { generateUuidV7, type SterilizerEquipment } from "@dental/shared";
import { DenteBadge, DenteButton, DenteCard, DenteEmptyState } from "../ui/index.js";
import { SterilizerEquipmentModal } from "./SterilizerEquipmentModal";
import { SterilizerDecommissionModal } from "./SterilizerDecommissionModal";
import { denteClinicalMutationHeaders, denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import { readApiErrorMessage, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";

export { SterilizerDecommissionModal } from "./SterilizerDecommissionModal";
export { SterilizerEquipmentModal } from "./SterilizerEquipmentModal";

export interface SterilizerFleetManagerProps {
	readonly onEquipmentsChange?: (equipments: SterilizerEquipment[]) => void;
	readonly compactMode?: boolean;
}

const DEMO_FALLBACK_EQUIPMENT: SterilizerEquipment[] = [
	{
		id: "11111111-1111-4111-a111-111111111101",
		organizationId: "demo-org-id",
		name: "АК-01 • Melag Vacuklav 23 B+",
		brandModel: "Melag Vacuklav 23 B+ (Германия)",
		serialNumber: "SN-MV23B-4081",
		inventoryNumber: "ИНВ-ЦСО-001",
		deviceType: "autoclave_steam",
		deviceClass: "autoclave_class_b",
		chamberVolumeLiters: 22,
		locationRoom: "ЦСО №1 (Стерилизационная)",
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
		name: "АК-02 • W&H Lina 17",
		brandModel: "W&H Lina 17 (Австрия)",
		serialNumber: "SN-WHL17-1904",
		inventoryNumber: "ИНВ-ЦСО-002",
		deviceType: "autoclave_steam",
		deviceClass: "autoclave_class_b",
		chamberVolumeLiters: 17,
		locationRoom: "ЦСО №2 (Стерилизационная)",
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
	const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
	const [editingEquipment, setEditingEquipment] = useState<SterilizerEquipment | null>(null);
	const [decommissionTarget, setDecommissionTarget] = useState<SterilizerEquipment | null>(null);
	const [decommissionReason, setDecommissionReason] = useState<string>("");
	const [isDecommissioning, setIsDecommissioning] = useState<boolean>(false);

	const fetchEquipments = useCallback(async () => {
		setIsLoading(true);
		try {
			const res = await fetch("/api/sanpin/sterilization/equipments", {
				headers: { ...denteClinicalReadHeaders() },
			});
			if (res.ok) {
				const raw: unknown = await res.json();
				const dtoPayload =
					typeof raw === "object" && raw !== null && "data" in raw ? raw.data : raw;
				const unwrapped = unwrapApiEnvelope(dtoPayload);
				const list = Array.isArray(unwrapped)
					? unwrapped.filter((item): item is SterilizerEquipment => typeof item === "object" && item !== null)
					: [];
				if (list.length > 0) {
					setEquipments(list);
					onEquipmentsChange?.(list);
					return;
				}
			} else {
				const errMsg = await readApiErrorMessage(res, "Ошибка загрузки оборудования ЦСО");
				clientLogger.warn("[SterilizerFleetManager] Failed to load equipment:", errMsg);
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
			const res = await fetch(`/api/sanpin/sterilization/equipments/${decommissionTarget.id}`, {
				method: "DELETE",
				headers: {
					...denteClinicalMutationHeaders({ "Content-Type": "application/json" }),
					"Idempotency-Key": generateUuidV7(),
				},
				body: JSON.stringify({ reason: decommissionReason || "Вывод из эксплуатации" }),
			});
			if (!res.ok) {
				const putRes = await fetch(`/api/sanpin/sterilization/equipments/${decommissionTarget.id}`, {
					method: "PUT",
					headers: {
						...denteClinicalMutationHeaders({ "Content-Type": "application/json" }),
						"Idempotency-Key": generateUuidV7(),
					},
					body: JSON.stringify({
						status: "decommissioned",
						isCommissioned: false,
						decommissioningDate: new Date().toISOString().slice(0, 10),
						notes: `${decommissionTarget.notes || ""} [Списан: ${decommissionReason || "по регламенту"}]`.trim(),
					}),
				});
				if (!putRes.ok) {
					throw new Error(await readApiErrorMessage(putRes, "Не удалось списать аппарат"));
				}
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
		<div className="sanpin-fleet-container flex flex-col gap-3.5 w-full text-xs">
			<div className="flex items-center justify-between flex-wrap gap-2">
				<div className="flex items-center gap-2">
					<span className="font-semibold text-sm text-[var(--ink)]">Парк стерилизаторов клиники</span>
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
					variant="secondary"
					size="sm"
					onClick={handleOpenAdd}
					leftIcon={<Plus strokeWidth={1.75} />}
					data-testid="add-sterilizer-btn"
				>
					Добавить аппарат
				</DenteButton>
			</div>

			{equipments.length === 0 && !isLoading && (
				<DenteEmptyState
					icon={<ShieldCheck className="w-10 h-10 opacity-40" strokeWidth={1.5} />}
					title="Нет зарегистрированных автоклавов в клинике"
					description="Добавьте стерилизационное оборудование для ведения журналов ЦСО."
					actionLabel="Зарегистрировать первый автоклав"
					onAction={handleOpenAdd}
				/>
			)}

			<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
				{equipments.map((eq) => {
					const isActive = eq.status === "active";
					const isExp = eq.isVerificationExpired;
					return (
						<DenteCard key={eq.id} className="flex flex-col gap-2.5">
							<div className="flex items-start justify-between gap-2">
								<div className="flex items-center gap-2.5 min-w-0">
									<div className="w-8 h-8 rounded-lg bg-[var(--paper-soft)] text-[var(--primary)] flex items-center justify-center shrink-0">
										<ShieldCheck className="w-4 h-4" strokeWidth={1.75} />
									</div>
									<div className="min-w-0">
										<h4 className="text-sm font-semibold m-0 text-[var(--ink)] truncate">{eq.name}</h4>
										<p className="text-xs text-[var(--ink-muted)] m-0 truncate">
											{eq.brandModel} • {eq.locationRoom || "ЦСО"}
										</p>
									</div>
								</div>

								<DenteBadge
									tone={isActive && !isExp ? "success" : isExp ? "danger" : "neutral"}
									icon={isActive && !isExp ? <CheckCircle2 strokeWidth={1.75} /> : <AlertTriangle strokeWidth={1.75} />}
								>
									{isActive ? (isExp ? "Поверка истекла" : "Годен к работе") : "Выведен из эксплуатации"}
								</DenteBadge>
							</div>

							<div className="p-2.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs space-y-1">
								<div className="flex justify-between">
									<span className="text-[var(--ink-muted)]">Серийный номер:</span>
									<strong className="text-[var(--ink)] font-mono">{eq.serialNumber}</strong>
								</div>
								<div className="flex justify-between">
									<span className="text-[var(--ink-muted)]">Класс аппарата:</span>
									<span className="text-[var(--ink)] font-medium">
										{eq.deviceClass === "autoclave_class_b" ? "Класс B (Паровой фракционный)" : eq.deviceClass}
									</span>
								</div>
								<div className="flex justify-between">
									<span className="text-[var(--ink-muted)]">Объем камеры:</span>
									<span className="text-[var(--ink)] font-medium">{eq.chamberVolumeLiters} л</span>
								</div>
								{eq.verificationExpiryDate && (
									<div className="flex justify-between">
										<span className="text-[var(--ink-muted)]">Поверка действительна:</span>
										<strong className={isExp ? "text-[var(--bad-fg)]" : "text-[var(--ok-fg)]"}>
											{eq.verificationExpiryDate}
										</strong>
									</div>
								)}
								{eq.nextMaintenanceDate && (
									<div className="flex justify-between">
										<span className="text-[var(--ink-muted)]">Следующее плановое ТО:</span>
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
									leftIcon={<Pencil strokeWidth={1.75} />}
								>
									Паспорт / Изменить
								</DenteButton>
								{isActive && (
									<DenteButton
										type="button"
										variant="destructive-ghost"
										size="sm"
										onClick={() => handleOpenDecommission(eq)}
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
