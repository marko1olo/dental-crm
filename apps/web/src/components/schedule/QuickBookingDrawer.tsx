import React from "react";
import { createPortal } from "react-dom";
import { appointmentStatusSchema, type Appointment } from "@dental/shared";
import { readOptionalStringProp } from "../../utils/typeGuards";
import {
  AlertTriangle,
  ChevronDown,
  Clock,
  Copy,
  Flame,
  FlaskConical,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import { resolveChairDutyDoctor } from "./chairRosterMath";
import type {
  QuickBookingDrawerProps,
  QuickBookingSlotInfo,
} from "./QuickBookingDrawerTypes";
import {
  useQuickBookingDrawerState,
  type QuickBookingDrawerState,
} from "./useQuickBookingDrawerState";
import { useUiSurfaceStore } from "../../store/uiSurfaceStore";
import { useIsMobile } from "../../hooks/useIsMobile";
import { DenteSegmented } from "../ui";
import { QuickBookingDrawerPatientPart } from "./quickBookingDrawer/QuickBookingDrawerPatientPart";
import { QuickBookingServiceSection } from "./QuickBookingServiceSection";
import { AppointmentModalLabSection, type ActiveLabOrderInput } from "./AppointmentModalLabSection";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { SEED_LAB_ORDERS } from "../lab/dentalLabCatalogData";

// Anti-Matryoshka Law (Mandate 8d): <SlotConflictModal inline={true} /> renders non-blocking conflict options inside QuickBookingServiceSection.

export { resolveChairDutyDoctor };
export type { QuickBookingDrawerProps, QuickBookingSlotInfo };

// --- 1. HEADER COMPONENT & HELPERS (Mandate 8b / 8zi Sweet Spot) ---

export interface QuickBookingDrawerHeaderProps {
  isEmergencyMode: boolean;
  isEditing?: boolean | undefined;
  startsAtLocal: string;
  durationMinutes: number;
  chairName?: string | null | undefined;
  onClose: () => void;
}

export function formatSlotRange(startsAtLocal: string, durationMinutes: number) {
  if (!startsAtLocal) return "Быстрая запись";
  const [datePart, timePart] = startsAtLocal.split("T");
  if (!timePart) return startsAtLocal;
  const timeSub = timePart.slice(0, 5);
  const colonIdx = timeSub.indexOf(":");
  const hh = colonIdx > -1 ? Number(timeSub.slice(0, colonIdx)) : 0;
  const mm = colonIdx > -1 ? Number(timeSub.slice(colonIdx + 1)) : 0;
  const startTotal = (Number.isFinite(hh) ? hh : 0) * 60 + (Number.isFinite(mm) ? mm : 0);
  const endTotal = startTotal + (durationMinutes || 30);
  const endH = Math.floor(endTotal / 60) % 24;
  const endM = endTotal % 60;
  const endTimeStr = `${String(endH).padStart(2, "0")}:${String(endM).padStart(2, "0")}`;
  const formattedDate =
    datePart && /^\d{4}-\d{2}-\d{2}$/.test(datePart)
      ? `${datePart.slice(8, 10)}.${datePart.slice(5, 7)}.${datePart.slice(0, 4)}`
      : (datePart ?? "");
  return `${formattedDate} · ${timeSub} – ${endTimeStr} (${durationMinutes} мин)`;
}

export function QuickBookingDrawerHeader({
  isEmergencyMode,
  isEditing,
  startsAtLocal,
  durationMinutes,
  chairName,
  onClose,
}: QuickBookingDrawerHeaderProps) {
  return (
    <div
      className={`px-3.5 py-2 sm:px-5 sm:py-2 border-b flex items-center justify-between gap-3 transition-colors ${
        isEmergencyMode
          ? "bg-rose-500/15 dark:bg-rose-950/50 border-rose-500/40 text-rose-900 dark:text-rose-100"
          : "bg-[var(--paper)] border-[var(--line)]"
      }`}
    >
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <div
          className={`p-2.5 rounded-xl border shrink-0 transition-all ${
            isEmergencyMode
              ? "bg-rose-500/20 text-rose-600 dark:text-rose-400 border-rose-500/50 ring-2 ring-rose-500/40"
              : "bg-[var(--primary-soft,var(--paper-soft))] text-[var(--primary)] border-[var(--primary)]/20"
          }`}
        >
          {isEmergencyMode ? (
            <Flame size={22} className="text-rose-600 dark:text-rose-400" />
          ) : (
            <Sparkles size={20} />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-base font-bold tracking-tight text-[var(--ink)] m-0 leading-tight">
              {isEmergencyMode
                ? "Срочная запись: острая боль"
                : isEditing
                  ? "Редактирование приёма"
                  : "Быстрая запись на приём"}
            </h3>
            {isEmergencyMode && (
              <span
                className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-xs font-bold tracking-normal shadow-xs shrink-0"
                data-testid="cito-header-badge"
              >
                Острая боль
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--muted)] m-0 mt-0.5 leading-normal" data-testid="quick-booking-time-range">
            <span className="font-medium text-[var(--ink)]">{formatSlotRange(startsAtLocal, durationMinutes)}</span>
            {chairName ? (
              <span className="block sm:inline sm:before:content-['·_'] text-[var(--muted)]">
                {chairName.replace(/^Кабинет\s*/i, "Кресло ")}
              </span>
            ) : null}
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={onClose}
        className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] sm:h-9 sm:w-9 shrink-0 inline-flex items-center justify-center rounded-xl text-[var(--ink)] bg-[var(--paper)] border border-[var(--line)] hover:bg-[var(--paper-soft)] transition-colors cursor-pointer"
        aria-label="Закрыть"
        data-testid="quick-booking-close-btn"
      >
        <X size={18} />
      </button>
    </div>
  );
}

// --- 2. FOOTER COMPONENT (Strictly 1 Primary CTA + Canonical Secondary Buttons) ---

export interface QuickBookingDrawerFooterProps {
  isSubmitting: boolean;
  hasCollision: boolean;
  isDirty: boolean;
  isMobile?: boolean | undefined;
  onSubmit: () => void;
  onRequestClose: () => void;
  onDiscardDraft: () => void;
  onCopyConfirmation: () => void;
}

export function QuickBookingDrawerFooter({
  isSubmitting,
  hasCollision,
  isDirty,
  isMobile = false,
  onSubmit,
  onRequestClose,
  onDiscardDraft,
  onCopyConfirmation,
}: QuickBookingDrawerFooterProps) {
  return (
    <div
      className="sticky bottom-0 z-20 px-4 py-2.5 sm:px-5 sm:h-14 sm:py-0 border-t border-[var(--line)] bg-[var(--paper-soft)]/95 backdrop-blur-md flex flex-col sm:flex-row-reverse sm:items-center sm:justify-between gap-1.5 sm:gap-2 shrink-0 shadow-lg"
      style={{ paddingBottom: "max(10px, env(safe-area-inset-bottom, 10px))" }}
    >
      <button
        type="button"
        disabled={false}
        onClick={onSubmit}
        aria-busy={isSubmitting}
        data-testid="quick-drawer-save-btn"
        className="primary-button dente-btn dente-btn-primary w-full sm:w-auto h-[52px] sm:h-9 min-h-[44px] sm:min-h-[36px] sm:px-4 font-semibold text-sm transition-all cursor-pointer select-none active:scale-[0.99] inline-flex items-center justify-center gap-2 bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white shadow-xs shrink-0"
      >
        <Plus size={16} className="shrink-0 stroke-[2.5]" />
        <span className="whitespace-nowrap font-bold">
          {isSubmitting ? (
            "Сохраняю запись…"
          ) : hasCollision ? (
            "Записать на это время"
          ) : (
            <>
              Записать на приём
            </>
          )}
        </span>
      </button>

      <div className="flex items-center justify-between sm:justify-start gap-1.5 sm:gap-2 w-full sm:w-auto">
        <button
          type="button"
          onClick={onRequestClose}
          aria-busy={isSubmitting}
          data-testid="quick-booking-cancel-btn"
          className="secondary-button min-h-[44px] sm:min-h-[36px] sm:h-9 px-3 border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-[var(--ink)] text-xs sm:text-sm whitespace-nowrap shrink-0"
        >
          Отмена
        </button>
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {isDirty && (
            <span className="hidden sm:inline-flex">
              <button
                type="button"
                onClick={onDiscardDraft}
                aria-busy={isSubmitting}
                className="danger-button inline-flex min-h-[36px] h-9 px-3 text-xs shrink-0"
                title="Сбросить все введенные данные без сохранения черновика"
                data-testid="quick-booking-discard-draft-btn"
              >
                Сбросить
              </button>
            </span>
          )}
          <button
            type="button"
            onClick={onCopyConfirmation}
            data-testid="quick-booking-copy-confirmation-btn"
            className="secondary-button min-h-[44px] sm:min-h-[36px] sm:h-9 px-2.5 sm:px-3 inline-flex items-center gap-1.5 text-xs shrink-0 border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-soft)]"
            title="Скопировать детали записи для отправки пациенту в WhatsApp/Telegram"
          >
            <Copy size={14} className="text-[var(--primary)] shrink-0" />
            <span>Памятка</span>
          </button>
        </div>
      </div>
    </div>
  );
}

// --- 3. BODY COMPONENT (Patient Search/Create + Service & Resource Matrix) ---

export interface QuickBookingDrawerBodyProps {
  state: QuickBookingDrawerState;
  props: QuickBookingDrawerProps;
  isMobile?: boolean | undefined;
}

export function QuickBookingDrawerBody({ state, props, isMobile = false }: QuickBookingDrawerBodyProps) {
  const [mobileSectionTab, setMobileSectionTab] = React.useState<"primary" | "details">("primary");
  const { dashboard, initialSlot, chairDoctorAssignments } = props;
  const {
    appointmentType,
    handleSelectAppointmentType,
    selectedPatient,
    doctors,
    assistants,
    chairs,
    isSoloClinic,
    currentChair,
    doctorUserId,
    setDoctorUserId,
    assistantUserId,
    setAssistantUserId,
    chairId,
    setChairId,
    startsAtLocal,
    setStartsAtLocal,
    durationMinutes,
    handleSelectDuration,
    status,
    setStatus,
    reason,
    setReason,
    comment,
    setComment,
    submitError,
    slotConflict,
    setSlotConflict,
    dutyDoc,
    dutyDoctorHours,
    handleSubmitBooking,
  } = state;

  const [isLabSectionOpen, setIsLabSectionOpen] = React.useState<boolean>(() => {
    const rawAppt = initialSlot?.appointment || initialSlot?.editingAppointment;
    const rawLabOrderId = initialSlot?.labOrderId || readOptionalStringProp(rawAppt, "labOrderId");
    const labOrders = dashboard?.labOrders;
    return Boolean(
      rawLabOrderId ||
      labOrders?.some(
        (lo) => selectedPatient?.id && lo.patientId === selectedPatient.id && lo.status !== "delivered",
      )
    );
  });

  const effectiveOrgId = React.useMemo(() => {
    const clinicProfile = dashboard?.clinicSettings?.profile;
    const rootOrgId = dashboard && "organizationId" in dashboard && typeof dashboard.organizationId === "string" ? dashboard.organizationId : undefined;
    return (
      clinicProfile?.organizationId ||
      rootOrgId ||
      initialSlot?.appointment?.organizationId ||
      ""
    );
  }, [dashboard, initialSlot?.appointment?.organizationId]);

  const appointmentForLab: Appointment = React.useMemo(() => {
    const rawAppt = initialSlot?.appointment || initialSlot?.editingAppointment;
    if (rawAppt) {
      return rawAppt;
    }
    const parsedStatus = appointmentStatusSchema.safeParse(status);
    return {
      id: initialSlot?.appointmentId || "draft-booking-lab",
      patientId: selectedPatient?.id || null,
      doctorUserId: doctorUserId || null,
      chairId: chairId || null,
      startsAt: startsAtLocal ? new Date(startsAtLocal).toISOString() : new Date().toISOString(),
      endsAt: startsAtLocal
        ? new Date(new Date(startsAtLocal).getTime() + (durationMinutes || 30) * 60000).toISOString()
        : new Date(Date.now() + 1800000).toISOString(),
      status: parsedStatus.success ? parsedStatus.data : "planned",
      reason: reason || "",
      comment: comment || "",
      organizationId: effectiveOrgId,
    };
  }, [initialSlot, selectedPatient?.id, doctorUserId, chairId, startsAtLocal, durationMinutes, status, reason, comment, effectiveOrgId]);

  const activeLabOrders = React.useMemo<readonly ActiveLabOrderInput[]>(() => {
    if (!selectedPatient?.id) return [];
    const allLab: readonly ActiveLabOrderInput[] = dashboard?.labOrders ?? [];
    const directMatches = allLab.filter((lo) => lo.patientId === selectedPatient.id);
    if (directMatches.length > 0) return directMatches;
    if (isDemoShowcaseMode()) {
      return SEED_LAB_ORDERS.filter((lo) => lo.patientId === selectedPatient.id).map((lo) => ({
        id: lo.id,
        orderNumber: lo.orderNumber ? String(lo.orderNumber) : null,
        patientId: lo.patientId ?? null,
        stage: lo.stage ?? null,
        dueDate: lo.dueDate ?? null,
        workType: lo.workType ?? null,
        toothNumber: lo.teeth?.[0] !== undefined ? lo.teeth[0] : null,
        shade: lo.shadeCode ?? null,
      }));
    }
    return [];
  }, [dashboard?.labOrders, selectedPatient?.id]);

  // Реактивное раскрытие секции ЗТЛ при выборе пациента с активным нарядом (SEV-1 Fix / Мандат 8e / 8bd)
  React.useEffect(() => {
    if (!selectedPatient?.id) return;
    const allLab: readonly ActiveLabOrderInput[] = dashboard?.labOrders ?? [];
    const fallbackDemo: readonly ActiveLabOrderInput[] = isDemoShowcaseMode()
      ? SEED_LAB_ORDERS.filter((lo) => lo.patientId === selectedPatient.id).map((lo) => ({
          id: lo.id,
          orderNumber: lo.orderNumber ? String(lo.orderNumber) : null,
          patientId: lo.patientId ?? null,
          stage: lo.stage ?? null,
          dueDate: lo.dueDate ?? null,
          workType: lo.workType ?? null,
          toothNumber: lo.teeth?.[0] !== undefined ? lo.teeth[0] : null,
          shade: lo.shadeCode ?? null,
        }))
      : [];
    const combined = [...allLab, ...fallbackDemo];
    const hasActiveUpcomingOrder = combined.some((lo) => {
      if (lo.patientId !== selectedPatient.id) return false;
      const rawStatus = lo.status || lo.stage || "";
      const st = (rawStatus || "").toLowerCase();
      if (st === "delivered" || st === "completed" || st === "cancelled" || st === "installed" || st === "seated") return false;
      return true;
    });
    if (hasActiveUpcomingOrder || activeLabOrders.length > 0) {
      setIsLabSectionOpen(true);
    }
  }, [selectedPatient?.id, activeLabOrders.length, dashboard?.labOrders]);

  React.useEffect(() => {
    if (isMobile && (slotConflict || submitError)) {
      setMobileSectionTab("details");
    }
  }, [isMobile, slotConflict, submitError]);

  const showPatientAndPrimary = !isMobile || mobileSectionTab === "primary";
  const showDetailsAndLab = !isMobile || mobileSectionTab === "details";

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-2 sm:px-4 sm:pt-1 sm:pb-3 space-y-1.5 sm:space-y-1" data-testid="quick-booking-scroll-body">
      {isMobile && (
        <DenteSegmented<"primary" | "details">
          size="md"
          ariaLabel="Разделы быстрой записи"
          value={mobileSectionTab}
          onChange={setMobileSectionTab}
          className="w-full"
          options={[
            {
              value: "primary",
              label: "Пациент и время",
              testId: "quick-booking-tab-primary",
            },
            {
              value: "details",
              label: "Врач и детали",
              testId: "quick-booking-tab-details",
            },
          ]}
        />
      )}

      {showPatientAndPrimary && <QuickBookingDrawerPatientPart state={state} props={props} />}

      {/* Мягкий бейдж/алерт коллизии расписания со сроком готовности ЗТЛ (Мандат 8e) */}
      {state.collision?.labCollision?.hasCollision && (
        <div
          className="rounded-xl border border-[var(--warning-line)] bg-[var(--warning-soft)] p-3.5 text-xs text-[var(--warning-ink)] flex flex-col items-start gap-2.5 shadow-2xs"
          data-testid="quick-booking-lab-collision-alert"
        >
          <div className="flex items-start gap-2.5 min-w-0 w-full">
            <AlertTriangle size={16} className="text-[var(--warning)] shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0 flex-1">
              <div className="font-semibold flex items-center gap-1.5 flex-wrap">
                <span>Внимание: заказ ЗТЛ еще не будет готов к этому визиту!</span>
                <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--warning-soft)] border border-[var(--warning-line)] text-[var(--warning-ink)]">
                  {state.collision.labCollision.orderNumber}
                </span>
              </div>
              <p className="text-[11px] leading-relaxed text-[var(--warning-ink)]">
                {state.collision.labCollision.message}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (state.collision?.labCollision?.dueDateLocal) {
                setStartsAtLocal(state.collision.labCollision.dueDateLocal);
              }
            }}
            className="h-8 px-3 rounded-lg bg-[var(--warning)] hover:opacity-90 text-white font-medium text-xs inline-flex items-center gap-1.5 cursor-pointer self-start transition-opacity shadow-2xs"
            data-testid="btn-shift-appointment-to-lab-ready"
          >
            <Clock size={13} />
            <span>Сдвинуть визит на дату готовности ЗТЛ</span>
          </button>
        </div>
      )}

      <QuickBookingServiceSection
        appointmentType={appointmentType}
        handleSelectAppointmentType={handleSelectAppointmentType}
        startsAtLocal={startsAtLocal}
        setStartsAtLocal={setStartsAtLocal}
        durationMinutes={durationMinutes}
        handleSelectDuration={handleSelectDuration}
        doctorUserId={doctorUserId}
        setDoctorUserId={setDoctorUserId}
        assistantUserId={assistantUserId}
        setAssistantUserId={setAssistantUserId}
        chairId={chairId}
        setChairId={setChairId}
        status={status}
        setStatus={setStatus}
        reason={reason}
        setReason={setReason}
        comment={comment}
        setComment={setComment}
        submitError={submitError}
        slotConflict={slotConflict}
        setSlotConflict={setSlotConflict}
        handleSubmitBooking={handleSubmitBooking}
        doctors={doctors}
        assistants={assistants}
        chairs={chairs}
        currentChair={currentChair ? { id: currentChair.id, name: currentChair.name || "Кресло" } : null}
        dutyDoc={dutyDoc}
        dutyDoctorHours={dutyDoctorHours}
        isSoloClinic={isSoloClinic}
        selectedPatientName={selectedPatient?.fullName}
        chairDoctorAssignments={chairDoctorAssignments}
        dashboard={dashboard}
        initialSlot={initialSlot}
        sectionGroup={isMobile ? mobileSectionTab : "all"}
      />

      {/* Сворачиваемый блок «Зуботехническая лаборатория (ЗТЛ)» (Мандат 8aq — исключение компонентов-сирот) */}
      {showDetailsAndLab && (
        <div
          className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-2 sm:px-3 sm:py-1.5 space-y-1.5 shadow-2xs"
          data-testid="quick-booking-lab-collapsible"
        >
        <button
          type="button"
          onClick={() => setIsLabSectionOpen((prev) => !prev)}
          className="w-full flex items-center justify-between text-xs font-bold text-[var(--ink)] hover:text-[var(--primary)] bg-transparent transition-colors cursor-pointer py-0.5 select-none"
          data-testid="btn-toggle-quick-booking-lab-section"
        >
          <span className="flex items-center gap-2">
            <FlaskConical size={14} className="text-[var(--primary)]" />
            <span>Зуботехническая лаборатория (ЗТЛ)</span>
          </span>
          <span className="text-[11px] text-[var(--muted)] font-normal flex items-center gap-1">
            <span>{isLabSectionOpen ? "Свернуть" : "Развернуть"}</span>
            <ChevronDown size={14} className={`transform transition-transform ${isLabSectionOpen ? "rotate-180" : ""}`} />
          </span>
        </button>

        {isLabSectionOpen && (
          <div className="pt-2 border-t border-[var(--line-subtle)]">
            <AppointmentModalLabSection
              appointment={appointmentForLab}
              activeLabOrders={activeLabOrders}
              startsAtLocal={startsAtLocal}
              setStartsAtLocal={setStartsAtLocal}
              setEndsAtLocal={(val) => {
                if (startsAtLocal && val) {
                  const diffMin = Math.round((new Date(val).getTime() - new Date(startsAtLocal).getTime()) / 60000);
                  if (diffMin > 0) {
                    handleSelectDuration(diffMin);
                  }
                }
              }}
              onClose={props.onClose}
            />
          </div>
        )}
        </div>
      )}
    </div>
  );
}

// --- 4. MAIN CANONICAL COMPONENT (Unified Fast Booking Drawer / Modal) ---

export function QuickBookingDrawer(props: QuickBookingDrawerProps) {
  const { isOpen, initialSlot } = props;
  const isMobile = useIsMobile();
  const state = useQuickBookingDrawerState(props);

  const isEmergencyMode =
    state.appointmentType === "emergency" ||
    Boolean(
      initialSlot?.isCitoEmergency ||
        initialSlot?.reason?.includes("CITO") ||
        initialSlot?.reason?.includes("Острая боль"),
    );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      state.handleRequestClose();
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void state.handleSubmitBooking(
        undefined,
        state.collision.hasCollision ? { overbookOverride: true } : undefined,
      );
    }
  };

  const isFullScreenStudioActive = useUiSurfaceStore(
    (s) => s.isFullScreenStudioActive,
  );
  if (!isOpen || isFullScreenStudioActive) return null;

  const drawerElement = (
    <div
      className={`dente-modal-backdrop fixed inset-0 z-[50] flex ${isMobile ? "flex-col justify-end" : "justify-end"} bg-black/45 backdrop-blur-[2px] transition-opacity quick-booking-drawer-overlay`}
      data-testid="quick-booking-drawer"
      onKeyDown={handleKeyDown}
      role="dialog"
      aria-modal="true"
      aria-label="Быстрая запись на приём"
    >
      <div
        className="absolute inset-0 cursor-default"
        onClick={state.handleRequestClose}
        aria-hidden="true"
      />

      <div
        className={`relative w-full max-w-[100vw] overflow-x-clip bg-[var(--paper)] flex flex-col z-10 text-[var(--ink)] overflow-hidden ${
          isMobile
            ? "max-h-[92dvh] rounded-t-[24px] border-t border-[var(--line)] shadow-[0_-12px_40px_rgba(0,0,0,0.25)] animate-slide-up"
            : "sm:w-[700px] sm:max-w-[700px] h-full border-l border-[var(--line)] shadow-2xl animate-slide-in"
        }`}
      >
        {isMobile && (
          <div
            className="w-full flex items-center justify-center pt-3 pb-1 shrink-0 bg-[var(--paper-soft)] cursor-grab active:cursor-grabbing border-b border-[var(--line-subtle,#e2e8f0)]/30"
            aria-hidden="true"
          >
            <div className="w-[36px] h-[5px] rounded-full bg-[var(--line-strong,var(--line))] hover:bg-[var(--muted)]/60 transition-colors" />
          </div>
        )}

        <QuickBookingDrawerHeader
          isEmergencyMode={isEmergencyMode}
          isEditing={state.isEditing}
          startsAtLocal={state.startsAtLocal}
          durationMinutes={state.durationMinutes}
          chairName={state.currentChair?.name || initialSlot?.chairName}
          onClose={state.handleRequestClose}
        />

        <QuickBookingDrawerBody state={state} props={props} isMobile={isMobile} />

        <QuickBookingDrawerFooter
          isSubmitting={state.isSubmitting}
          hasCollision={state.collision.hasCollision}
          isDirty={state.isDirty}
          isMobile={isMobile}
          onSubmit={() =>
            void state.handleSubmitBooking(
              undefined,
              state.collision.hasCollision ? { overbookOverride: true } : undefined,
            )
          }
          onRequestClose={state.handleRequestClose}
          onDiscardDraft={state.handleDiscardDraftAndClose}
          onCopyConfirmation={state.handleCopyBookingConfirmation}
        />
      </div>
    </div>
  );

  return typeof document !== "undefined" && document.body
    ? createPortal(drawerElement, document.body)
    : drawerElement;
}

export const AppointmentBookingModal = QuickBookingDrawer;
export default QuickBookingDrawer;
