import { hasPermission, type Appointment, type Dashboard } from "@dental/shared";
import {
	AlertTriangle,
	Clock,
	Copy,
	CreditCard,
	FileText,
	ListPlus,
	Play,
} from "lucide-react";
import React, { memo, useCallback, useEffect, useMemo, useRef } from "react";
import { copyToClinicClipboard } from "../ui/CopyableValue";
import {
	DenteContextMenu,
	type DenteContextMenuItem,
	useContextMenuTrigger,
} from "../ui/DenteContextMenu";
import { useAppStore } from "../../store/appStore";
import { usePatientStore } from "../../store/patientStore";
import { useSettingsStore } from "../../store/settingsStore";
import { getFilteredAppViews } from "../../utils/routeUtils";
import { showToast } from "../GlobalToast";
import {
	formatDoctorShortName,
	formatPatientDisplayFio,
	getDoctorSpecialtyTheme,
	isAppointmentCito,
	resolvePatientBalance,
	getPatientAllergyAlert,
	getGridAppointmentCardContainerClasses,
	formatCompactProcedureLabel,
	formatProcedureAndTeethDisplay,
	calculateProportionalCardHeight,
	sanitizeScheduleCardText,
	isRedundantScheduleComment,
	getNormalizedAppointmentStatusLabel,
	buildLabOrderLookupMaps,
	findLabOrderO1,
	resolveAppointmentLabStatus,
} from "./appointmentCardHelpers";
import { openVisitWithBackendSync } from "./appointmentCardActions/visitSyncHelper";
import { GridAppointmentHoverHud } from "./GridAppointmentHoverHud";
import { dragGhostManager, setEmptyDragImage } from "./grid/DecoupledDragGhost";
import type { GridAppointmentCardProps } from "./appointmentCardModules/appointmentCardTypes";
import { areGridAppointmentCardPropsEqual } from "./appointmentCardModules/appointmentCardTypes";
import { AppointmentStatusMarker } from "./appointmentCardModules/AppointmentStatusMarker";
import { AppointmentQuickActionsMenu } from "./appointmentCardModules/AppointmentQuickActionsMenu";
import { AppointmentCardWaitlistRecovery } from "./appointmentCardModules/AppointmentCardWaitlistRecovery";
import {
	AppointmentAdvanceChip,
	AppointmentAllergyChip,
	AppointmentCitoChip,
	AppointmentDebtChip,
	AppointmentLabChip,
	AppointmentPlanChip,
	AppointmentSourceChip,
	AppointmentToothChip,
	resolveAppointmentSourceBadge,
} from "./appointmentCardModules/AppointmentCardChips";
import { resolveClinicMode } from "../../lib/clinicCapabilities";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { isPlainRecord, readOptionalStringProp } from "../../utils/typeGuards";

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

export function formatCompactSchedulePatientName(
	fullName: string,
	compact = false,
): string {
	const trimmed = fullName.trim();
	if (!trimmed) return "";
	const parts = trimmed.split(/\s+/);
	if (compact && parts.length >= 2) {
		const firstInitial = parts[1]?.[0];
		return firstInitial ? `${parts[0]} ${firstInitial}.` : (parts[0] ?? trimmed);
	}
	if (parts.length >= 3 && trimmed.length > 26) {
		return `${parts[0]} ${parts[1]?.[0] ?? ""}. ${parts[2]?.[0] ?? ""}.`.trim();
	}
	return trimmed;
}

export function resolveAppointmentCardContextPermissions(params: {
	readonly role: Parameters<typeof getFilteredAppViews>[0];
	readonly clinicMode: ReturnType<typeof resolveClinicMode>;
}): { readonly canOpenFinance: boolean; readonly canWriteSchedule: boolean } {
	const isSoloDoctor = params.clinicMode === "solo_doctor";
	const canOpenFinance = getFilteredAppViews(params.role, {
		clinicMode: params.clinicMode,
	}).includes("finance");
	const canWriteSchedule = hasPermission(params.role, "schedule.manage", "own", {
		isSoloDoctor,
	});
	return { canOpenFinance, canWriteSchedule };
}

export function buildAppointmentCardContextMenuItems(params: {
	readonly appointment: Appointment;
	readonly pName: string;
	readonly patObj?: Dashboard["patients"][number] | undefined;
	readonly canOpenFinance: boolean;
	readonly canWriteSchedule: boolean;
	readonly onAppointmentClick: (a: Appointment) => void;
	readonly onQuickStatusChange?: ((id: string, status: Appointment["status"]) => void) | undefined;
	readonly onAdjustDuration: (a: Appointment, deltaMin: number) => void;
	readonly onFreeSlotToWaitlist: (a: Appointment) => void;
}): DenteContextMenuItem[] {
	const {
		appointment: a,
		pName,
		patObj,
		canOpenFinance,
		canWriteSchedule,
		onAppointmentClick,
		onQuickStatusChange,
		onAdjustDuration,
		onFreeSlotToWaitlist,
	} = params;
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
	];

	if (canWriteSchedule) {
		items.push(
			{
				id: "toggle-chair",
				label:
					a.status === "in_treatment"
						? "Завершить приём"
						: "Пригласить в кресло",
				icon: a.status === "in_treatment" ? <FileText /> : <Play />,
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
		);
	}

	if (canOpenFinance) {
		items.push({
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
		});
	}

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

	if (canWriteSchedule) {
		items.push({
			id: "waitlist",
			label: "Перенести в лист ожидания",
			icon: <ListPlus />,
			dividerBefore: !patObj?.phone,
			onSelect: () => onFreeSlotToWaitlist(a),
		});
	}

	return items;
}

/**
 * AppointmentGridCard — Canonical SSOT for Desktop Schedule Grid Cards (Mandate 8b, 8e, 8am).
 * Consolidates slot time (13px bold mono), patient FIO (14px semibold), reason (12px muted),
 * 1-click quick status transitions, and direct navigation to Visit Record / Medical Diary.
 */
export const AppointmentGridCard = memo(function AppointmentGridCard(props: GridAppointmentCardProps) {
	const {
		densityMode, gridStep, baseSlotHeightPx, exactCardHeightPx, appointment: a, chair, effectiveChairs, doctors, patientLookupMap,
		staffLookupMap, labOrderLookupMap, collisionMap, patientNameFn, getPatientName, dashboard, timezone,
		toDateTimeLocalValue, appointmentLabels, isHovered, isStatusPickerOpen, isMenuOpen,
		isNearBottom, isNearRightEdge, onAppointmentClick, onAppointmentDoubleClick, onSelectMobileAppt, onQuickStatusChange,
		onAdjustDuration, onShiftLateness, onReassignChair, onReassignDoctor, onFreeSlotToWaitlist,
		onMouseEnter, onMouseLeave, onKeepHovered, onToggleStatusPicker, onToggleMenu,
		onCloseStatusPicker, onCloseMenu,
	} = props;
	const cardRef = useRef<HTMLDivElement | null>(null);
	const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const contextMenu = useContextMenuTrigger();

	useEffect(() => {
		return () => {
			if (longPressTimerRef.current) {
				clearTimeout(longPressTimerRef.current);
				longPressTimerRef.current = null;
			}
		};
	}, []);

	const patObj = a.patientId ? patientLookupMap?.get(a.patientId) : undefined;
	const resolveNameFn = getPatientName || patientNameFn;
	const rawResolvedName = patObj?.fullName || readNestedPatientFullName(a) || readOptionalStringProp(a, "patientName") ||
		(resolveNameFn ? resolveNameFn(dashboard.patients, a.patientId ?? null) : undefined);
	const rawName = rawResolvedName && rawResolvedName.trim() && rawResolvedName.trim() !== "Пациент"
		? rawResolvedName.trim() : (patObj?.fullName?.trim() || "");
	const pName = rawName ? formatPatientDisplayFio(rawName) : "";
	const aStart = toDateTimeLocalValue(a.startsAt, timezone).slice(11, 16);
	const aEnd = toDateTimeLocalValue(a.endsAt, timezone).slice(11, 16);

	const docObj = a.doctorUserId ? staffLookupMap?.get(a.doctorUserId) : undefined;
	const doctorSpecialty = readOptionalStringProp(docObj, "specialty") || (Array.isArray(docObj?.specialties) ? docObj?.specialties[0] : undefined) || docObj?.role;
	const docTheme = getDoctorSpecialtyTheme(doctorSpecialty);
	// Mandate 8n: Solo Doctor Scale Sovereignty.
	// If an appointment has no assistant assigned (!a.assistantUserId),
	// collision on assistant (sameAssistant) is irrelevant and must be ignored.
	const rawCollision = collisionMap?.get(a.id);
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
	const explicitLabOrderId = readOptionalStringProp(a, "labOrderId");
	const matchedLabOrder = effectiveLabMap
		? findLabOrderO1(effectiveLabMap, a.id, explicitLabOrderId, undefined)
		: undefined;
	const activeClinicId =
		useAppStore((s) => s.activeClinicId) ?? useAppStore.getState().activeClinicId;
	const effectiveClinicTimezone = useEffectiveClinicTimezone(
		timezone ??
			(activeClinicId && activeClinicId !== "all"
				? undefined
				: dashboard?.clinicSettings?.profile?.timezone),
	);
	const labStatus = useMemo(
		() =>
			resolveAppointmentLabStatus(
				a,
				matchedLabOrder,
				a.startsAt ? new Date(a.startsAt) : new Date(),
				effectiveClinicTimezone,
			),
		[a, matchedLabOrder, effectiveClinicTimezone],
	);

	const rawDuration = readCardProp(a, "durationMinutes");
	const diffMs = Date.parse(a.endsAt) - Date.parse(a.startsAt);
	const durationMin = (Number.isFinite(diffMs) && diffMs > 0 ? Math.round(diffMs / 60000) : 0) || (typeof rawDuration === "number" ? rawDuration : undefined) || 30;
	const proportionalHeight = exactCardHeightPx ?? calculateProportionalCardHeight(durationMin, gridStep, baseSlotHeightPx);

	const {
		procedureLabel,
		nonDuplicateTeeth,
		fullTeethTitle,
	} = formatProcedureAndTeethDisplay(a, { sanitizeFn: sanitizeScheduleCardText });
	const compactProcedureLabel = formatCompactProcedureLabel(procedureLabel);
	const rawFullReason = sanitizeScheduleCardText(a.reason);
	const cleanComment = sanitizeScheduleCardText(a.comment);
	const normalizedStatusLabel = getNormalizedAppointmentStatusLabel(a.status, appointmentLabels);
	const isCommentRedundant = isRedundantScheduleComment(cleanComment, procedureLabel, normalizedStatusLabel);
	const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);
	const effectiveClinicMode =
		resolveClinicMode(dashboard.clinicSettings?.profile?.mode) ?? storeClinicMode;
	const isSoloDoctor = effectiveClinicMode === "solo_doctor";
	const { canOpenFinance, canWriteSchedule } = resolveAppointmentCardContextPermissions({
		role: selectedWorkspaceRole,
		clinicMode: effectiveClinicMode,
	});
	const sourceBadge = resolveAppointmentSourceBadge(a, staffLookupMap, isSoloDoctor);

	const isCancelledOrNoShow = (a.status === "cancelled" || a.status === "no_show") &&
		Boolean(a.startsAt) && new Date(a.startsAt).getTime() > Date.now();

	const isTightCard = proportionalHeight <= 68;
	const isMediumCard = proportionalHeight > 68 && proportionalHeight <= 90;
	const isStandardCard = !isTightCard && !isMediumCard && !isCancelledOrNoShow && proportionalHeight >= 96;
	const hasDebt = typeof pBalance === "number" && Number.isFinite(pBalance) && pBalance < 0;
	const hasAdvance = typeof pBalance === "number" && Number.isFinite(pBalance) && pBalance > 0;
	const hasMetaSignals = Boolean(pAllergyAlert) || hasDebt || hasAdvance || Boolean(labStatus);
	const hasSeparateSignalsRow = !isTightCard && !isCancelledOrNoShow && proportionalHeight >= 96 && hasMetaSignals;
	const isCompactFourRowCard = isStandardCard && hasSeparateSignalsRow && proportionalHeight >= 116 && proportionalHeight < 140;
	const isFourRowStandardCard = isStandardCard && (!hasSeparateSignalsRow || proportionalHeight >= 116);
	const isCompactStandardHeader = isStandardCard && hasSeparateSignalsRow && proportionalHeight < 140;
	const hasInlineMediumSignals = isMediumCard && !isCancelledOrNoShow && hasMetaSignals;
	const showComment =
		Boolean(cleanComment) &&
		!isCommentRedundant &&
		!isCancelledOrNoShow &&
		(hasSeparateSignalsRow
			? (exactCardHeightPx !== undefined ? exactCardHeightPx >= 156 : durationMin >= 120)
			: (exactCardHeightPx !== undefined ? exactCardHeightPx >= 136 : durationMin >= 105));

	const cardContextMenuItems = useMemo(
		(): DenteContextMenuItem[] =>
			buildAppointmentCardContextMenuItems({
				appointment: a,
				pName,
				patObj,
				canOpenFinance,
				canWriteSchedule,
				onAppointmentClick,
				onQuickStatusChange,
				onAdjustDuration,
				onFreeSlotToWaitlist,
			}),
		[
			a,
			pName,
			patObj,
			canOpenFinance,
			canWriteSchedule,
			onAppointmentClick,
			onQuickStatusChange,
			onAdjustDuration,
			onFreeSlotToWaitlist,
		],
	);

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
			onTouchStart={(e) => {
				const touch = e.touches[0];
				if (!touch) return;
				const clientX = touch.clientX;
				const clientY = touch.clientY;
				if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
				longPressTimerRef.current = setTimeout(() => {
					onMouseLeave();
					onToggleMenu(a.id);
				}, 480);
				void clientX;
				void clientY;
			}}
			onTouchEnd={() => {
				if (longPressTimerRef.current) {
					clearTimeout(longPressTimerRef.current);
					longPressTimerRef.current = null;
				}
			}}
			onTouchMove={() => {
				if (longPressTimerRef.current) {
					clearTimeout(longPressTimerRef.current);
					longPressTimerRef.current = null;
				}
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
				height: isCancelledOrNoShow ? "auto" : `${proportionalHeight}px`,
				minHeight: isCancelledOrNoShow ? "auto" : `${proportionalHeight}px`,
				willChange: "transform",
				...(isMenuOpen || isStatusPickerOpen || isCancelledOrNoShow
					? { zIndex: 60, position: "relative", contain: "none", contentVisibility: "visible", overflow: "visible" }
					: { contentVisibility: "auto" }),
			}}
			data-proportional-height={proportionalHeight}
			data-density={densityMode || "unified"}
			data-hovered={isHovered || isMenuOpen || isStatusPickerOpen ? "true" : undefined}
			className={`appointment-card @container m-0 mb-0 w-full h-full text-left rounded-lg text-xs font-semibold hover:shadow-[0_4px_12px_rgba(15,23,42,0.08)] dark:hover:shadow-[0_4px_12px_rgba(0,0,0,0.4)] flex flex-col justify-start transition-all duration-150 cursor-grab active:cursor-grabbing relative transform-gpu px-2 ${
				isTightCard
					? "py-[2px] gap-[1px] leading-none"
					: isMediumCard
						? "py-1 gap-0.5 leading-tight"
						: isCompactStandardHeader
							? "py-1 gap-0.5 leading-tight"
							: proportionalHeight >= 140
								? "py-2 gap-1 leading-tight"
								: proportionalHeight >= 96
									? "py-1.5 gap-0.5 leading-tight"
									: "py-1 gap-1"
			} ${
				isMenuOpen || isStatusPickerOpen || isCancelledOrNoShow ? "overflow-visible z-50" : "overflow-hidden z-10"
			} ${getGridAppointmentCardContainerClasses(
				a.status, { collision: Boolean(collision), isCito, docTheme },
			)}`}
		>
			{isHovered && !isMenuOpen && !isStatusPickerOpen && !contextMenu.isOpen && (
				<GridAppointmentHoverHud
					appointment={a} pName={pName} pBalance={pBalance} patObj={patObj} docObj={docObj}
					docTheme={docTheme} pAllergyAlert={pAllergyAlert} chair={chair} aStart={aStart} aEnd={aEnd}
					appointmentLabels={appointmentLabels} isNearRightEdge={isNearRightEdge} isNearBottom={isNearBottom}
					dashboard={dashboard} staffLookupMap={staffLookupMap} labOrderLookupMap={effectiveLabMap ?? undefined}
					timezone={effectiveClinicTimezone}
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
				className={`cursor-pointer w-full h-full min-w-0 flex-1 flex flex-col justify-start ${isTightCard ? "gap-[2px]" : "gap-1"}`}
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
					className={`appointment-card-grid-unified w-full h-full min-w-0 flex-1 min-h-0 flex flex-row items-stretch gap-1 select-none ${
						isMenuOpen || isStatusPickerOpen || isCancelledOrNoShow ? "overflow-visible" : "overflow-hidden"
					}`}
					data-density={densityMode || "unified"}
				>
					<div
						className={`flex-1 min-h-0 min-w-0 flex flex-col ${
							isTightCard
								? "justify-center gap-[2px] [&_.appointment-card-row-footer_.dente-ui-btn]:!h-[18px] [&_.appointment-card-row-footer_.dente-ui-btn]:!min-h-[18px] [&_.appointment-card-row-footer_.dente-ui-btn]:!max-h-[18px] [&_.appointment-card-row-footer_.dente-ui-btn]:!px-1.5 [&_.appointment-card-row-footer_.dente-ui-btn]:!text-[10.5px]"
								: isMediumCard || isCompactStandardHeader
									? "justify-between gap-0.5"
									: "justify-between gap-1"
						} ${isMenuOpen || isStatusPickerOpen || isCancelledOrNoShow ? "overflow-visible" : "overflow-hidden"}`}
					>
						{/* ROW 1 (CLEAN HEADER): Tight = inline; Standard = time+status top row & full-width patient name so multi-chair columns never crush FIO to 'Во...' */}
						{isTightCard || isCancelledOrNoShow ? (
							<div
								className="appointment-card-row-header flex items-center justify-between gap-1 w-full min-w-0 h-[18px] min-h-[18px] [&_.dente-ui-btn]:!h-[18px] [&_.dente-ui-btn]:!min-h-[18px] [&_.dente-ui-btn]:!max-h-[18px] [&_.dente-ui-btn]:!px-1.5 [&_.dente-ui-btn]:!text-[10.5px] [&_.dente-ui-btn]:!leading-none"
								data-testid={`appointment-card-header-${a.id}`}
							>
								<div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
									<span className="text-[11px] font-medium text-[var(--muted)] tracking-tight shrink-0 tabular-nums select-text">
										{aStart}
									</span>
									<span
										className="text-[12px] font-semibold text-[var(--ink)] truncate min-w-0 tracking-tight"
										data-testid={`appointment-card-patient-row-${a.id}`}
										title={rawName}
									>
										{formatCompactSchedulePatientName(pName, isTightCard)}
									</span>
									{isCito && <AppointmentCitoChip />}
								</div>

								<div className="flex items-center gap-1 min-w-0 shrink-0">
									<AppointmentStatusMarker
										appointment={a} appointmentLabels={appointmentLabels} isStatusPickerOpen={isStatusPickerOpen}
										pName={pName} compact={isTightCard} onToggleStatusPicker={onToggleStatusPicker} onCloseStatusPicker={onCloseStatusPicker}
										onQuickStatusChange={onQuickStatusChange}
									/>
								</div>
							</div>
						) : (
							<div
								className={`flex flex-col shrink-0 ${isCompactStandardHeader ? "gap-[1px]" : "gap-0.5"} w-full min-w-0`}
								data-testid={`appointment-card-header-${a.id}`}
							>
								<div className={`appointment-card-row-header flex items-center justify-between gap-1.5 w-full min-w-0 shrink-0 ${
									isMediumCard
										? "h-5 min-h-[20px] [&_.dente-ui-btn]:!h-5 [&_.dente-ui-btn]:!min-h-[20px] [&_.dente-ui-btn]:!max-h-[20px] [&_.dente-ui-btn]:!px-1.5 [&_.dente-ui-btn]:!text-[11px]"
										: isCompactStandardHeader
											? "h-[22px] min-h-[22px] [&_.dente-ui-btn]:!h-[22px] [&_.dente-ui-btn]:!min-h-[22px] [&_.dente-ui-btn]:!max-h-[22px] [&_.dente-ui-btn]:!px-2 [&_.dente-ui-btn]:!text-[11px] [&_.dente-ui-btn]:!leading-none"
											: "h-7 min-h-[28px]"
								}`}>
									<div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
										<span className="text-[11px] font-medium text-[var(--muted)] tracking-tight shrink-0 tabular-nums select-text">
											{aEnd ? `${aStart}–${aEnd}` : aStart}
										</span>
										{isCito && <AppointmentCitoChip />}
									</div>

									<div className="flex items-center gap-1 min-w-0 shrink-0">
										<AppointmentStatusMarker
											appointment={a} appointmentLabels={appointmentLabels} isStatusPickerOpen={isStatusPickerOpen}
											pName={pName} compact={false} onToggleStatusPicker={onToggleStatusPicker} onCloseStatusPicker={onCloseStatusPicker}
											onQuickStatusChange={onQuickStatusChange}
										/>
									</div>
								</div>

								<div className="flex items-center justify-between gap-1.5 w-full min-w-0">
									<span
										className={`block text-[13px] font-semibold ${isCompactStandardHeader ? "leading-[15px]" : "leading-[16px]"} text-[var(--ink)] truncate min-w-0 flex-1 tracking-tight`}
										data-testid={`appointment-card-patient-row-${a.id}`}
										title={rawName}
									>
										{formatCompactSchedulePatientName(pName, hasInlineMediumSignals)}
									</span>
									{hasInlineMediumSignals && (
										<div className="inline-flex items-center gap-1 shrink-0 max-w-[65%] overflow-hidden">
											{labStatus && (
												<AppointmentLabChip labStatus={labStatus} appointmentId={a.id} />
											)}
											{pAllergyAlert && (
												<AppointmentAllergyChip allergyAlert={pAllergyAlert} appointmentId={a.id} />
											)}
											{hasAdvance && typeof pBalance === "number" && (
												<AppointmentAdvanceChip balanceRub={pBalance} appointmentId={a.id} />
											)}
											{hasDebt && typeof pBalance === "number" && (
												<AppointmentDebtChip balanceRub={pBalance} appointmentId={a.id} />
											)}
										</div>
									)}
								</div>
							</div>
						)}

						{isCancelledOrNoShow ? (
							<AppointmentCardWaitlistRecovery
								appointment={a}
								onOpenSmartRecovery={() => onFreeSlotToWaitlist(a)}
							/>
						) : (
							<>
								{/* Dedicated quiet clinical & finance signals row so header FIO and allergen never truncate */}
								{hasSeparateSignalsRow && (
									<div
										className="appointment-card-row-signals flex items-center flex-nowrap overflow-hidden gap-1.5 w-full min-w-0 h-5 shrink-0"
										data-testid={`appointment-card-signals-row-${a.id}`}
									>
										{labStatus && (
											<AppointmentLabChip labStatus={labStatus} appointmentId={a.id} />
										)}
										{pAllergyAlert && (
											<AppointmentAllergyChip allergyAlert={pAllergyAlert} appointmentId={a.id} />
										)}
										{hasAdvance && typeof pBalance === "number" && (
											<AppointmentAdvanceChip balanceRub={pBalance} appointmentId={a.id} />
										)}
										{hasDebt && typeof pBalance === "number" && (
											<AppointmentDebtChip balanceRub={pBalance} appointmentId={a.id} />
										)}
									</div>
								)}

								{/* Standard cards with vertical room for 4 rows: full-width procedure + tooth/plan above doctor/CTA footer */}
								{isFourRowStandardCard && (compactProcedureLabel || nonDuplicateTeeth.length > 0 || Boolean(a.treatmentPlanId) || Boolean(sourceBadge)) && (
									<div
										className={`appointment-card-row-procedure flex items-center ${
											isCompactFourRowCard ? "flex-nowrap h-5 shrink-0" : "flex-wrap shrink-0"
										} gap-1.5 w-full min-w-0 text-xs text-[var(--muted)] overflow-hidden`}
										data-testid={`appointment-card-procedure-row-${a?.id || "default"}`}
									>
										{compactProcedureLabel && (
											<span
												className={`font-normal text-[var(--ink-soft,var(--ink))] min-w-0 flex-1 ${
													!hasSeparateSignalsRow && proportionalHeight >= 118
														? "line-clamp-2 leading-[14px]"
														: "truncate leading-[16px]"
												}`}
												title={rawFullReason || procedureLabel}
											>
												{compactProcedureLabel}
											</span>
										)}
										<div className="flex items-center gap-1 shrink-0">
											{nonDuplicateTeeth.length > 0 && (
												<AppointmentToothChip
													teethList={nonDuplicateTeeth}
													fullTeethTitle={fullTeethTitle}
													appointmentId={a.id}
												/>
											)}
											{Boolean(a.treatmentPlanId) && (
												<AppointmentPlanChip appointmentId={a.id} />
											)}
											{sourceBadge && (
												<AppointmentSourceChip source={sourceBadge} appointmentId={a.id} />
											)}
										</div>
									</div>
								)}

								{/* Optional clinical note only when card has ample vertical room */}
								{showComment && cleanComment && (
									<div className="text-xs text-[var(--muted)] font-normal truncate min-w-0 shrink-0" title={cleanComment}>
										{cleanComment}
									</div>
								)}

								{/* ROW 2: Tight/Medium/Compact-with-signals = procedure+tooth inline; 4-row standard = doctor/duration | unclipped CTA */}
								<AppointmentQuickActionsMenu
									variant="footer"
									appointment={a} pName={pName} patObj={patObj} docObj={docObj}
									effectiveChairs={effectiveChairs} doctors={doctors} dashboard={dashboard}
									isHovered={isHovered} isMenuOpen={isMenuOpen} onAppointmentClick={onAppointmentClick}
									onToggleMenu={onToggleMenu} onCloseMenu={onCloseMenu} onQuickStatusChange={onQuickStatusChange}
									onAdjustDuration={onAdjustDuration} onShiftLateness={onShiftLateness} onReassignChair={onReassignChair}
									onReassignDoctor={onReassignDoctor} onFreeSlotToWaitlist={onFreeSlotToWaitlist}
									leftSlot={
										isFourRowStandardCard ? (
											<div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden text-xs text-[var(--muted)]">
												{!labStatus && !(compactProcedureLabel && aEnd) && (
													<span className="text-xs tabular-nums text-[var(--muted)] shrink-0 whitespace-nowrap">
														{`${durationMin} мин`}
													</span>
												)}
												{!isSoloDoctor && docObj && (
													<span
														className="text-xs text-[var(--muted)] truncate min-w-0"
														title={`Врач: ${docObj.fullName}`}
													>
														{formatDoctorShortName(docObj.fullName)}
													</span>
												)}
											</div>
										) : (
											<div
												className={`appointment-card-row-procedure flex items-center flex-nowrap ${isTightCard ? "gap-1 @[320px]:gap-1.5" : "gap-1 @[320px]:gap-1.5"} min-w-0 flex-1 overflow-hidden ${isTightCard ? "text-[11px] [&_[data-testid^=appointment-]>span]:!px-1 [&_[data-testid^=appointment-]>span]:!gap-0.5" : "text-xs"} text-[var(--muted)]`}
												data-testid={`appointment-card-procedure-row-${a?.id || "default"}`}
											>
												{compactProcedureLabel && (
													<span
														className="font-normal text-[var(--ink-soft,var(--ink))] truncate min-w-0 flex-1 basis-auto"
														title={rawFullReason || procedureLabel}
													>
														{compactProcedureLabel}
													</span>
												)}
												{nonDuplicateTeeth.length > 0 && (
													<AppointmentToothChip
														teethList={nonDuplicateTeeth}
														fullTeethTitle={fullTeethTitle}
														appointmentId={a.id}
													/>
												)}
												{Boolean(a.treatmentPlanId) && (
													<AppointmentPlanChip appointmentId={a.id} />
												)}
												{!hasSeparateSignalsRow && !hasInlineMediumSignals && labStatus && (
													<AppointmentLabChip labStatus={labStatus} appointmentId={a.id} />
												)}
												{!hasSeparateSignalsRow && !hasInlineMediumSignals && pAllergyAlert && (
													<AppointmentAllergyChip allergyAlert={pAllergyAlert} appointmentId={a.id} />
												)}
												{!hasSeparateSignalsRow && !hasInlineMediumSignals && hasDebt && typeof pBalance === "number" && (
													<AppointmentDebtChip balanceRub={pBalance} appointmentId={a.id} />
												)}
												{!isTightCard && sourceBadge && (
													<AppointmentSourceChip source={sourceBadge} appointmentId={a.id} />
												)}
												{!isTightCard && !labStatus && !(compactProcedureLabel && aEnd) && (
													<span className="text-xs tabular-nums text-[var(--muted)] shrink-0 whitespace-nowrap">
														{`${durationMin} мин`}
													</span>
												)}
											</div>
										)
									}
								/>
							</>
						)}
					</div>

					{/* Right action rail spans both rows so status pill and footer CTA share one exact right edge */}
					<div className={`appointment-card-right-rail flex items-center shrink-0 ${isTightCard ? "[&_.appointment-action-more]:!w-5 [&_.appointment-action-more]:!min-w-[20px] [&_.appointment-action-more]:!max-w-[20px]" : ""}`}>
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

