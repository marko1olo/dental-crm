/**
 * PatientFirstScreenOdontogramCard.tsx — Компактная обзорная одонтограмма 1-го экрана карты пациента (H-49 Phase 3).
 * Без блокировок, мгновенный просмотр хроники зуба при клике, реактивная синхронизация по clinicEventBus.
 */

import React, { memo, useEffect, useMemo, useState } from "react";
import { calculateAge } from "@dental/shared";
import { ChevronDown, ChevronUp, ExternalLink, Smile } from "lucide-react";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { isDemoPatientId, isDemoShowcaseMode } from "../../../lib/demoMode";
import { buildClinicHashUrl } from "../../../router/routeResolver";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { WheelerToothArch } from "../../odontogram/WheelerToothArch";
import { loadStoredTeethData, saveStoredTeethData } from "../../odontogram/odontogramStorage";
import type { ToothData } from "../../odontogram/ToothChart";
import { DenteBadge } from "../../ui/DenteBadge";
import { DenteButton } from "../../ui/DenteButton";
import { fetchPatientToothStates } from "../formula/formulaSyncService";
import {
	calculateKpuStats,
	getBaselineTeeth,
	getInitialDentitionMode,
	mergeServerTeeth,
} from "../formula/formulaUtils";

export interface PatientFirstScreenOdontogramCardProps {
	readonly patientId: string;
	readonly patientBirthDate?: string | null | undefined;
	readonly onOpenPatientCardModal?: (() => void) | undefined;
}

export const PatientFirstScreenOdontogramCard: React.FC<PatientFirstScreenOdontogramCardProps> = memo(({
	patientId,
	patientBirthDate,
	onOpenPatientCardModal,
}) => {
	const patientAge = useMemo(
		() => (patientBirthDate ? calculateAge(patientBirthDate) : null),
		[patientBirthDate],
	);
	const dentitionMode = useMemo(
		() => getInitialDentitionMode(patientAge),
		[patientAge],
	);
	const baselineTeeth = useMemo(
		() => getBaselineTeeth(dentitionMode),
		[dentitionMode],
	);

	const [teethData, setTeethData] = useState<ToothData[]>(() => {
		if (patientId && typeof window !== "undefined") {
			const cached = loadStoredTeethData(patientId);
			if (cached && cached.length > 0) return cached;
		}
		return baselineTeeth;
	});
	const [selectedTooth, setSelectedTooth] = useState<number[]>([]);
	const [isCollapsed, setIsCollapsed] = useState(false);

	useEffect(() => {
		if (!patientId) return;
		const cached = loadStoredTeethData(patientId);
		if (cached && cached.length > 0) {
			setTeethData(cached);
		} else {
			setTeethData(baselineTeeth);
		}

		if (isDemoShowcaseMode() || isDemoPatientId(patientId)) {
			return;
		}

		const controller = new AbortController();
		const load = () => {
			void fetchPatientToothStates(patientId, controller.signal).then((server) => {
				if (controller.signal.aborted || !server) return;
				setTeethData((prev) => {
					const merged = mergeServerTeeth(prev.length > 0 ? prev : baselineTeeth, server);
					saveStoredTeethData(patientId, merged, true);
					return merged;
				});
			});
		};
		load();

		const unsub = onClinicEvent("odontogram:update", (detail) => {
			if (!detail || typeof detail !== "object") return;
			const eventPid = Reflect.get(detail, "patientId");
			if (eventPid !== patientId) return;
			const nextTeeth = Reflect.get(detail, "teethData");
			if (Array.isArray(nextTeeth) && nextTeeth.length > 0) {
				const validTeeth = nextTeeth.filter(
					(t): t is ToothData =>
						Boolean(t) &&
						typeof t === "object" &&
						typeof Reflect.get(t, "toothNumber") === "number" &&
						typeof Reflect.get(t, "state") === "string",
				);
				if (validTeeth.length > 0) {
					setTeethData(validTeeth);
				}
			} else {
				load();
			}
		});

		return () => {
			controller.abort();
			unsub();
		};
	}, [patientId, baselineTeeth]);

	const kpu = useMemo(() => calculateKpuStats(teethData), [teethData]);
	const activeToothFdi = selectedTooth[0];

	const handleOpenFullOdontogram = () => {
		const targetHash = buildClinicHashUrl({
			view: "visit",
			studio: "odontogram_fullscreen",
			entityId: patientId,
			dentitionMode,
			...(typeof activeToothFdi === "number" ? { toothFdi: activeToothFdi } : {}),
		});
		if (typeof window !== "undefined") {
			if (window.history?.replaceState) {
				window.history.replaceState(
					null,
					"",
					`${window.location.pathname ?? "/"}${window.location.search ?? ""}${targetHash}`,
				);
			} else {
				window.location.hash = targetHash;
			}
		}
		useModalOrchestratorStore.getState().openStudio({
			kind: "odontogram_fullscreen",
			patientId,
			dentitionMode,
			...(typeof activeToothFdi === "number" ? { toothFdi: activeToothFdi } : {}),
		});
	};

	return (
		<section
			className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-2 sm:p-4 max-sm:mb-28 space-y-1.5 sm:space-y-2.5 shadow-2xs"
			data-testid="patient-first-screen-odontogram-card"
			aria-label="Обзор зубной формулы пациента"
		>
			<div className="flex flex-wrap items-start sm:items-center justify-between gap-2">
				<div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
					<Smile className="w-4 h-4 text-[var(--primary)] shrink-0" />
					<h3 className="text-sm font-semibold text-[var(--ink)] m-0">
						Зубная формула
					</h3>
					{kpu.c > 0 ? (
						<DenteBadge tone="warning">
							Требует лечения: {kpu.c}
						</DenteBadge>
					) : null}
					{kpu.p > 0 ? (
						<DenteBadge tone="success">
							Пролечено: {kpu.p}
						</DenteBadge>
					) : null}
					{kpu.u > 0 ? (
						<DenteBadge tone="neutral">
							Отсутствует: {kpu.u}
						</DenteBadge>
					) : null}
					{kpu.c === 0 && kpu.p === 0 && kpu.u === 0 ? (
						<DenteBadge tone="neutral">Физиологическая норма</DenteBadge>
					) : null}
				</div>

				<div className="flex flex-wrap items-center gap-1.5 shrink-0">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleOpenFullOdontogram}
						data-testid="btn-patient-panel-open-odontogram"
						leftIcon={<ExternalLink className="w-3.5 h-3.5 shrink-0" />}
					>
						{typeof activeToothFdi === "number" ? `Зуб #${activeToothFdi}` : "Формула"}
					</DenteButton>
					{onOpenPatientCardModal && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onOpenPatientCardModal}
							data-testid="btn-patient-panel-full-formula"
							leftIcon={<ExternalLink className="w-3.5 h-3.5 shrink-0" />}
						>
							Медкарта
						</DenteButton>
					)}
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setIsCollapsed((prev) => !prev)}
						aria-expanded={!isCollapsed}
						aria-label={isCollapsed ? "Развернуть зубную формулу" : "Свернуть зубную формулу"}
						leftIcon={
							isCollapsed ? (
								<ChevronDown className="w-4 h-4 shrink-0" />
							) : (
								<ChevronUp className="w-4 h-4 shrink-0" />
							)
						}
					>
						{isCollapsed ? "Показать" : "Свернуть"}
					</DenteButton>
				</div>
			</div>

			{!isCollapsed && (
				<div className="w-full pt-1">
					<WheelerToothArch
						patientId={patientId}
						teethData={teethData}
						selectedTeeth={selectedTooth}
						mode="compact_preview"
						renderMode="raster3d"
						dentitionMode={dentitionMode}
						zoom={0.33}
						showHistoryChronicleOnSelect={true}
						hideRenderModeSwitcher={true}
						hidePerspectiveSwitcher={true}
						onToothClick={(_, num) => {
							if (num) setSelectedTooth([num]);
						}}
					/>
				</div>
			)}
		</section>
	);
});

PatientFirstScreenOdontogramCard.displayName = "PatientFirstScreenOdontogramCard";
