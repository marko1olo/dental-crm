import { type Appointment, type Dashboard } from "@dental/shared";
import {
	AlertTriangle,
	ArrowUpRight,
	CheckCircle2,
	Clock,
	Copy,
	CreditCard,
	FileText,
	ListPlus,
	Play,
} from "lucide-react";
import React, { memo, useCallback, useMemo, useRef } from "react";
import { copyToClinicClipboard } from "../ui/CopyableValue";
import {
	DenteContextMenu,
	type DenteContextMenuItem,
	useContextMenuTrigger,
} from "../ui/DenteContextMenu";
import { useAppStore } from "../../store/appStore";
import { usePatientStore } from "../../store/patientStore";
import { showToast } from "../GlobalToast";
import {
	formatDoctorShortName,
	formatPatientDisplayFio,
	getDoctorSpecialtyTheme,
	isAppointmentCito,
	isAppointmentInChair,
	resolvePatientBalance,
	getPatientAllergyAlert,
	getGridAppointmentCardContainerClasses,
	extractTeethList,
	resolveAppointmentLabStatus,
	calculateProportionalCardHeight,
	sanitizeScheduleCardText,
	isRedundantScheduleComment,
	formatRussianAge,
	getNormalizedAppointmentStatusLabel,
	buildLabOrderLookupMaps,
	findLabOrderO1,
} from "./appointmentCardHelpers";
import { openVisitWithBackendSync } from "./appointmentCardActions/visitSyncHelper";
import { GridAppointmentHoverHud } from "./GridAppointmentHoverHud";
import { dragGhostManager, setEmptyDragImage } from "./grid/DecoupledDragGhost";
import type { GridAppointmentCardProps } from "./appointmentCardModules/appointmentCardTypes";
import { areGridAppointmentCardPropsEqual } from "./appointmentCardModules/appointmentCardTypes";
import { AppointmentStatusMarker } from "./appointmentCardModules/AppointmentStatusMarker";
import { AppointmentProcedureBadge } from "./appointmentCardModules/AppointmentProcedureBadge";
import { AppointmentQuickActionsMenu } from "./appointmentCardModules/AppointmentQuickActionsMenu";
import { AppointmentCardWaitlistRecovery } from "./appointmentCardModules/AppointmentCardWaitlistRecovery";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { isPlainRecord, readOptionalStringProp } from "../../utils/typeGuards";
import { useLabSlaAlertsQuery } from "../lab/exchange/useLabExchangeApi";

export * from "./appointmentCardHelpers";
export * from "./appointmentCardModules/appointmentCardTypes";

function readNestedPatientFullName(appt: Appointment): string | undefined {
	if ("patient" in appt && isPlainRecord(appt.patient)) {
		return readOptionalStringProp(appt.patient, "fullName");
	}
	return undefined;
}

function readCardProp(obj: unknown, key: string): unknown {
	return isPlainRecord(obj) ? obj[key] : undefined;
}

/**
 * AppointmentGridCard — Canonical SSOT for Desktop Schedule Grid Cards (Mandate 8b, 8e, 8am).
 * Consolidates slot time (13px bold mono), patient FIO (14px semibold), reason (12px muted),
 * 1-click quick status transitions, and direct navigation to Visit Record / Medical Diary.
 */
export const AppointmentGridCard = memo(function AppointmentGridCard(props: GridAppointmentCardProps) {
	const {
		densityMode, appointment: a, chair, effectiveChairs, doctors, patientLookupMap,
		staffLookupMap, labOrderLookupMap, collisionMap, patientNameFn, getPatientName, dashboard, timezone,
		toDateTimeLocalValue, appointmentLabels, isHovered, isStatusPickerOpen, isMenuOpen,
		isNearBottom, isNearRightEdge, onAppointmentClick, onAppointmentDoubleClick, onSelectMobileAppt, onQuickStatusChange,
		onAdjustDuration, onShiftLateness, onReassignChair, onReassignDoctor, onFreeSlotToWaitlist,
		onMouseEnter, onMouseLeave, onKeepHovered, onToggleStatusPicker, onToggleMenu,
		onCloseStatusPicker, onCloseMenu,
	} = props;
	const cardRef = useRef<HTMLDivElement | null>(null);
	const contextMenu = useContextMenuTrigger();

	const patObj = a.patientId ? patientLookupMap.get(a.patientId) : undefined;
	const resolveNameFn = getPatientName || patientNameFn;
	const rawResolvedName = patObj?.fullName || readNestedPatientFullName(a) || readOptionalStringProp(a, "patientName") ||
		(resolveNameFn ? resolveNameFn(dashboard.patients, a.patientId ?? null) : undefined);
	const rawName = rawResolvedName && rawResolvedName.trim() && rawResolvedName.trim() !== "Пациент"
		? rawResolvedName.trim() : (patObj?.fullName || (a.patientId ? `Пациент (${a.patientId.slice(0, 6)})` : "Пациент"));
	const pName = formatPatientDisplayFio(rawName);
	const aStart = toDateTimeLocalValue(a.startsAt, timezone).slice(11, 16);
	const aEnd = toDateTimeLocalValue(a.endsAt, timezone).slice(11, 16);

	const docObj = a.doctorUserId ? staffLookupMap.get(a.doctorUserId) : undefined;
	const doctorSpecialty = readOptionalStringProp(docObj, "specialty") || (Array.isArray(docObj?.specialties) ? docObj?.specialties[0] : undefined) || docObj?.role;
	const docTheme = getDoctorSpecialtyTheme(doctorSpecialty);
	// Mandate 8n: Solo Doctor Scale Sovereignty.
	// If an appointment has no assistant assigned (!a.assistantUserId),
	// collision on assistant (sameAssistant) is irrelevant and must be ignored.
	const rawCollision = collisionMap.get(a.id);
	const effectiveCollision = rawCollision
		? {
				...rawCollision,
				sameAssistant: Boolean(a.assistantUserId && rawCollision.sameAssistant),
		  }
		: undefined;
	const collision =
		effectiveCollision &&
		(effectiveCollision.sameDoctor ||
			effectiveCollision.sameChair ||
			effectiveCollision.sameAssistant ||
			effectiveCollision.samePatient)
			? effectiveCollision
			: undefined;
	const isCito = isAppointmentCito(a);
	const pBalance = resolvePatientBalance(patObj);
	const pAllergyAlert = getPatientAllergyAlert(patObj, a?.reason);
	const labOrders = dashboard?.labOrders;
	const fallbackLabMap = useMemo(
		() => (labOrderLookupMap ? null : buildLabOrderLookupMaps(labOrders)),
		[labOrderLookupMap, labOrders],
	);
	const effectiveLabMap = labOrderLookupMap ?? fallbackLabMap;
	const matchedLabOrder = effectiveLabMap
		? findLabOrderO1(effectiveLabMap, a.id, readOptionalStringProp(a, "labOrderId"), a.patientId)
		: undefined;
	const labStatusInfo = resolveAppointmentLabStatus(a, matchedLabOrder);
	const slaAlertsQuery = useLabSlaAlertsQuery(24, Boolean(a.patientId));
	const matchedSlaAlert = useMemo(() => {
		const alerts = slaAlertsQuery.data?.alerts;
		if (!alerts || alerts.length === 0) return null;
		return (
			alerts.find(
				(alert) =>
					alert.appointmentId === a.id ||
					(matchedLabOrder?.id && alert.labOrderId === matchedLabOrder.id),
			) ?? null
		);
	}, [a.id, matchedLabOrder?.id, slaAlertsQuery.data?.alerts]);

	const rawDuration = readCardProp(a, "durationMinutes");
	const diffMs = Date.parse(a.endsAt) - Date.parse(a.startsAt);
	const durationMin = (Number.isFinite(diffMs) && diffMs > 0 ? Math.round(diffMs / 60000) : 0) || (typeof rawDuration === "number" ? rawDuration : undefined) || 30;
	const proportionalHeight = calculateProportionalCardHeight(durationMin);

	let patientAgeLabel: string | null = null;
	if (patObj?.birthDate) {
		const bDate = new Date(patObj.birthDate);
		if (!Number.isNaN(bDate.getTime())) {
			const ageYears = Math.floor((Date.now() - bDate.getTime()) / (365.25 * 24 * 3600 * 1000));
			if (ageYears > 0 && ageYears < 120) patientAgeLabel = formatRussianAge(ageYears);
		}
	}

	const teethList = extractTeethList(a);
	const procedureLabel = sanitizeScheduleCardText(a.reason || readOptionalStringProp(a, "serviceTitle") || "Приём") || "Приём";
	const cleanComment = sanitizeScheduleCardText(a.comment);
	const normalizedStatusLabel = getNormalizedAppointmentStatusLabel(a.status, appointmentLabels);
	const isCommentRedundant = isRedundantScheduleComment(cleanComment, procedureLabel, normalizedStatusLabel);

	const isCancelledOrNoShow = (a.status === "cancelled" || a.status === "no_show") &&
		Boolean(a.startsAt) && new Date(a.startsAt).getTime() > Date.now();

	const showRow2 = densityMode === "expanded" || ((!densityMode || densityMode === "informative") && durationMin >= 30);
	const showComment = Boolean(cleanComment) && !isCommentRedundant && showRow2;
	const showRow3 = showRow2;

	const handleOpenVisitRecord = useCallback((e: React.MouseEvent) => {
		e.stopPropagation();
		if (a.patientId) {
			void openVisitWithBackendSync(a, patObj);
			showToast(`Открыта карта приёма: ${pName}`, "info");
		}
	}, [a, patObj, pName]);

	const handle1ClickTransition = useCallback((e: React.MouseEvent) => {
		e.stopPropagation();
		if (a.status === "in_treatment") {
			onQuickStatusChange?.(a.id, "completed");
			showToast(`Приём «${pName}» завершён. Ожидает оплаты`, "success");
		} else if (a.status === "completed") {
			const pid = patObj?.id || a.patientId;
			if (pid) usePatientStore.getState().setSelectedPatientId(pid);
			emitClinicEvent("cashbox:open", { mode: "checkout", patientId: pid, patientName: pName });
		} else {
			onQuickStatusChange?.(a.id, "in_treatment");
			showToast(`Пациент «${pName}» в кресле`, "success");
		}
	}, [a.id, a.status, a.patientId, patObj?.id, pName, onQuickStatusChange]);

	const cardContextMenuItems = useMemo((): DenteContextMenuItem[] => {
		const pid = patObj?.id || a.patientId;
		const items: DenteContextMenuItem[] = [
			{
				id: "open-visit",
				label: "Открыть карту приёма",
				icon: <FileText />,
				shortcutHint: "Двойной клик",
				onSelect: () => {
					if (pid) {
						void openVisitWithBackendSync(a, patObj);
						showToast(`Открыта карта приёма: ${pName}`, "info");
					} else {
						onAppointmentClick(a);
					}
				},
			},
			{
				id: "toggle-chair",
				label:
					a.status === "in_treatment"
						? "Завершить приём"
						: "Пригласить в кресло",
				icon: a.status === "in_treatment" ? <CheckCircle2 /> : <Play />,
				onSelect: () => {
					if (a.status === "in_treatment") {
						onQuickStatusChange?.(a.id, "completed");
						showToast(`Приём «${pName}» завершён`, "success");
					} else {
						onQuickStatusChange?.(a.id, "in_treatment");
						showToast(`Пациент «${pName}» в кресле`, "success");
					}
				},
			},
			{
				id: "extend-15",
				label: "Продлить на +15 мин",
				icon: <Clock />,
				onSelect: () => onAdjustDuration(a, 15),
			},
			{
				id: "checkout",
				label: "Оплата на кассе",
				icon: <CreditCard />,
				onSelect: () => {
					if (pid) usePatientStore.getState().setSelectedPatientId(pid);
					emitClinicEvent("cashbox:open", {
						mode: "checkout",
						patientId: pid,
						patientName: pName,
					});
				},
			},
		];

		if (patObj?.phone) {
			const phoneText = patObj.phone;
			items.push({
				id: "copy-phone",
				label: "Скопировать телефон",
				icon: <Copy />,
				dividerBefore: true,
				onSelect: () => {
					void copyToClinicClipboard(phoneText).then((ok) => {
						if (ok) showToast(`Телефон скопирован: ${phoneText}`, "success");
					});
				},
			});
		}

		items.push({
			id: "waitlist",
			label: "Перенести в лист ожидания",
			icon: <ListPlus />,
			dividerBefore: !patObj?.phone,
			onSelect: () => onFreeSlotToWaitlist(a),
		});

		return items;
	}, [
		a,
		pName,
		patObj,
		onAppointmentClick,
		onQuickStatusChange,
		onAdjustDuration,
		onFreeSlotToWaitlist,
	]);

	return (
		<div
			ref={cardRef}
			key={a.id}
			data-testid={`appointment-card-${a.id}`}
			data-appointment-id={a.id}
			draggable
			{...contextMenu.triggerProps}
			onContextMenu={(e) => {
				onMouseLeave();
				contextMenu.triggerProps.onContextMenu(e);
			}}
			onMouseEnter={() => {
				if (!contextMenu.isOpen) onMouseEnter(a.id);
			}}
			onMouseLeave={onMouseLeave}
			onFocus={() => onMouseEnter(a.id)}
			onBlur={onMouseLeave}
			onDragStart={(e) => {
				const rect = e.currentTarget.getBoundingClientRect();
				dragGhostManager.startDrag(
					{
						appointmentId: a.id, patientName: pName, procedure: procedureLabel,
						doctorName: formatDoctorShortName(docObj?.fullName || a.doctorUserId),
						timeRange: `${aStart} – ${aEnd}`, durationMinutes: durationMin,
						status: a.status, chairName: chair?.name, isCito,
					},
					{ offsetX: e.clientX - rect.left, offsetY: e.clientY - rect.top, startX: e.clientX, startY: e.clientY },
				);
				setEmptyDragImage(e.dataTransfer);
				e.dataTransfer.setData("application/json", JSON.stringify({
					type: "appointment", appointmentId: a.id, doctorUserId: a.doctorUserId, durationMinutes: durationMin,
				}));
				e.dataTransfer.effectAllowed = "move";
			}}
			onDragEnd={() => dragGhostManager.endDrag()}
			style={{
				containIntrinsicSize: "1px 52px",
				minHeight: isCancelledOrNoShow ? "auto" : `${proportionalHeight}px`,
				willChange: "transform",
				...(isMenuOpen || isStatusPickerOpen || isCancelledOrNoShow
					? { zIndex: 60, position: "relative", contain: "none", contentVisibility: "visible", overflow: "visible" }
					: { contentVisibility: "auto" }),
			}}
			data-proportional-height={proportionalHeight}
			data-density={densityMode || (durationMin <= 20 ? "micro" : durationMin <= 30 ? "compact" : "expanded")}
			data-hovered={isHovered || isMenuOpen || isStatusPickerOpen ? "true" : undefined}
			className={`appointment-card m-0 mb-0 w-full h-full text-left rounded-xl border border-[var(--line)] text-xs font-semibold shadow-[0_1px_3px_rgba(0,0,0,0.05)] hover:shadow-[0_4px_12px_rgba(0,0,0,0.08)] flex flex-col justify-between gap-1 transition-all cursor-grab active:cursor-grabbing relative transform-gpu ${
				isMenuOpen || isStatusPickerOpen || isCancelledOrNoShow ? "overflow-visible z-50" : "overflow-hidden z-10"
			} ${densityMode === "compact" || (!densityMode && durationMin <= 20) ? "p-1.5 px-2" : "p-2"} ${getGridAppointmentCardContainerClasses(
				a.status, { collision: Boolean(collision), isCito, docTheme },
			)}`}
		>
			{isHovered && !isMenuOpen && !isStatusPickerOpen && !contextMenu.isOpen && (
				<GridAppointmentHoverHud
					appointment={a} pName={pName} pBalance={pBalance} patObj={patObj} docObj={docObj}
					docTheme={docTheme} pAllergyAlert={pAllergyAlert} chair={chair} aStart={aStart} aEnd={aEnd}
					appointmentLabels={appointmentLabels} isNearRightEdge={isNearRightEdge} isNearBottom={isNearBottom}
					dashboard={dashboard} staffLookupMap={staffLookupMap} labOrderLookupMap={effectiveLabMap ?? undefined}
					anchorRef={cardRef} onKeepHovered={onKeepHovered}
					onMouseLeave={onMouseLeave} onQuickStatusChange={onQuickStatusChange} onAdjustDuration={onAdjustDuration}
					onShiftLateness={onShiftLateness} onFreeSlotToWaitlist={onFreeSlotToWaitlist}
				/>
			)}

			<div
				data-testid={`appointment-card-clickable-${a.id}`}
				onClick={() => {
					if (typeof window !== "undefined" && window.innerWidth < 768) {
						onSelectMobileAppt(a);
					} else {
						if (a.patientId) usePatientStore.getState().setSelectedPatientId(a.patientId);
						onAppointmentClick(a);
					}
				}}
				onDoubleClick={(e) => {
					e.stopPropagation();
					if (onAppointmentDoubleClick) {
						onAppointmentDoubleClick(a);
					} else if (a.patientId) {
						void openVisitWithBackendSync(a, patObj);
						showToast(`Открыта карта приёма: ${pName}`, "info");
					}
				}}
				className="cursor-pointer w-full h-full min-w-0 flex-1 flex flex-col justify-between gap-1"
				role="button"
				tabIndex={0}
				onKeyDown={(e) => {
					if (e.key === "Enter" || e.key === " ") {
						e.preventDefault();
						if (a.patientId) usePatientStore.getState().setSelectedPatientId(a.patientId);
						onAppointmentClick(a);
					}
				}}
			>
				<div
					className="appointment-card-grid-unified w-full h-full min-w-0 flex-1 flex flex-col justify-between gap-1 select-none overflow-hidden"
					data-density={densityMode || (durationMin <= 20 ? "micro" : durationMin <= 30 ? "compact" : "expanded")}
				>
					{/* ROW 1: HEADER (Slot Time 13px bold mono + 1-Click Action + Status Marker) */}
					<div
						className="appointment-card-row-header flex items-center justify-between gap-1 w-full min-w-0"
						data-testid={densityMode === "compact" || (!densityMode && durationMin <= 20)
							? `appointment-card-grid-micro-${a.id}` : `appointment-card-header-${a.id}`}
					>
						<div className="flex items-center gap-1 min-w-0 shrink-0">
							<span className="font-mono text-[13px] font-bold text-[var(--ink)] tracking-tight shrink-0 select-text">
								{aStart}
							</span>
							{isCito && (
								<span
									className="px-1 py-0.2 rounded text-[11px] font-black bg-rose-600 text-white shrink-0 shadow-2xs"
									data-testid="appointment-cito-overbooking-badge"
								>
									CITO
								</span>
							)}
						</div>

						<div className="flex items-center gap-0.5 min-w-0 shrink-0">
							{/* Direct Jump to Medical Record / Diary */}
							<button
								type="button"
								onClick={handleOpenVisitRecord}
								className="p-0 w-6 h-6 min-w-6 min-h-6 flex items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--primary)] hover:bg-[var(--paper-soft)] transition-colors shrink-0"
								title="Перейти в медицинскую карту приёма (/visit)"
								data-testid={`appointment-open-visit-btn-${a.id}`}
							>
								<ArrowUpRight size={13} />
							</button>

							<AppointmentStatusMarker
								appointment={a} appointmentLabels={appointmentLabels} isStatusPickerOpen={isStatusPickerOpen}
								pName={pName} onToggleStatusPicker={onToggleStatusPicker} onCloseStatusPicker={onCloseStatusPicker}
								onQuickStatusChange={onQuickStatusChange}
							/>
							<AppointmentQuickActionsMenu
								variant="header" appointment={a} pName={pName} patObj={patObj} docObj={docObj}
								effectiveChairs={effectiveChairs} doctors={doctors} dashboard={dashboard}
								isHovered={isHovered} isMenuOpen={isMenuOpen} onAppointmentClick={onAppointmentClick}
								onToggleMenu={onToggleMenu} onCloseMenu={onCloseMenu} onQuickStatusChange={onQuickStatusChange}
								onAdjustDuration={onAdjustDuration} onShiftLateness={onShiftLateness} onReassignChair={onReassignChair}
								onReassignDoctor={onReassignDoctor} onFreeSlotToWaitlist={onFreeSlotToWaitlist}
							/>
						</div>
					</div>

					{/* ROW 1.5: PATIENT FIO (100% full width, prominent 13.5px bold, zero clipping) */}
					<div
						className="appointment-card-row-patient flex items-center justify-between gap-1.5 w-full min-w-0"
						data-testid={`appointment-card-patient-row-${a.id}`}
					>
						<span className="text-[13.5px] font-bold text-[var(--ink)] truncate min-w-0 flex-1 pl-0.5 tracking-tight" title={pName}>
							{(() => {
								const parts = pName.trim().split(/\s+/);
								if (parts.length >= 3 && pName.length > 18) {
									return `${parts[0]} ${parts[1]?.[0] ?? ""}. ${parts[2]?.[0] ?? ""}.`.trim();
								}
								return pName;
							})()}
						</span>
						{patientAgeLabel && (
							<span className="text-[11px] text-[var(--muted)] shrink-0 opacity-75">
								{patientAgeLabel}
							</span>
						)}
					</div>

					{isCancelledOrNoShow ? (
						<AppointmentCardWaitlistRecovery
							appointment={a}
							onOpenSmartRecovery={() => onFreeSlotToWaitlist(a)}
						/>
					) : (
						<>
							{/* ROW 2: PROCEDURE (12px muted) & CLINICAL BADGES (Teeth, Lab, Allergy) */}
							{showRow2 && (
								<AppointmentProcedureBadge
									appointment={a}
									procedureLabel={procedureLabel}
									teethList={teethList}
									docTheme={docTheme}
									durationMin={durationMin}
									labStatusInfo={labStatusInfo}
									labSlaAlert={matchedSlaAlert}
								/>
							)}

							{/* Clinical Comment if present */}
							{showComment && cleanComment && (
								<div className="text-[11px] text-[var(--muted)] font-normal line-clamp-1 min-w-0 opacity-80" title={cleanComment}>
									<span className="truncate">{cleanComment}</span>
								</div>
							)}

							{/* ROW 3: DOCTOR, PHONE & SMART ACTION */}
							{showRow3 && (
								<AppointmentQuickActionsMenu
									variant="footer" appointment={a} pName={pName} patObj={patObj} docObj={docObj}
									effectiveChairs={effectiveChairs} doctors={doctors} dashboard={dashboard}
									isHovered={isHovered} isMenuOpen={isMenuOpen} onAppointmentClick={onAppointmentClick}
									onToggleMenu={onToggleMenu} onCloseMenu={onCloseMenu} onQuickStatusChange={onQuickStatusChange}
									onAdjustDuration={onAdjustDuration} onShiftLateness={onShiftLateness} onReassignChair={onReassignChair}
									onReassignDoctor={onReassignDoctor} onFreeSlotToWaitlist={onFreeSlotToWaitlist}
								/>
							)}
						</>
					)}
				</div>
			</div>

			{/* Collision Alert Pill if overlapping */}
			{collision && (
				<div
					className="px-2 py-1 rounded-lg bg-[var(--warning-soft)] border border-[var(--warning-line)] text-[var(--warning-ink)] text-xs font-bold flex items-center gap-1 shadow-xs"
					data-testid="schedule-grid-collision-badge"
					title={collision.sameDoctor && !collision.sameChair ? "Коллизия: врач записан в два кабинета одновременно" : collision.sameDoctor && collision.sameChair ? "Коллизия: двойная запись у врача в одном кабинете" : collision.sameChair ? "Коллизия: два пациента в одном кресле одновременно" : collision.sameAssistant ? "Коллизия: ассистент занят в другом приеме" : "Коллизия: пациент записан на два приема одновременно"}
				>
					<AlertTriangle size={12} className="shrink-0 text-[var(--warning)]" />
					<span className="truncate">
						{collision.sameDoctor && !collision.sameChair ? "Коллизия: врач записан в два кабинета одновременно" : collision.sameDoctor && collision.sameChair ? "Коллизия: врач и кабинет" : collision.sameChair ? "Коллизия: кабинет занят" : collision.sameAssistant ? "Коллизия: ассистент" : "Коллизия: пациент"}
					</span>
				</div>
			)}

			<DenteContextMenu
				open={contextMenu.isOpen}
				anchorPoint={contextMenu.anchorPoint}
				onClose={contextMenu.close}
				title={`${aStart} · ${pName}`}
				items={cardContextMenuItems}
				testId={`appointment-context-menu-${a.id}`}
			/>
		</div>
	);
}, areGridAppointmentCardPropsEqual);

export { AppointmentGridCard as GridAppointmentCard };
export default AppointmentGridCard;

