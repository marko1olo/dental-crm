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
import { DenteButton, ResponsiveModalSurface } from "../ui";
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
          ? "bg-[var(--bad-bg)] border-[var(--bad-line)] text-[var(--bad-fg)]"
          : "bg-[var(--paper)] border-[var(--line)]"
      }`}
    >
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <div
          className={`p-2.5 rounded-xl border shrink-0 transition-all ${
            isEmergencyMode
              ? "bg-[var(--paper)] text-[var(--bad-fg)] border-[var(--bad-line)] ring-2 ring-[var(--bad-line)]"
              : "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--teal-border)]"
          }`}
        >
          {isEmergencyMode ? (
            <Flame size={22} className="text-current shrink-0" />
          ) : (
            <Sparkles size={20} className="text-current shrink-0" />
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
              <span className="inline-flex rounded-md bg-[var(--paper)] shrink-0">
                <span
                  className="px-2 py-0.5 rounded-md bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)] text-xs font-bold tracking-normal shadow-xs shrink-0"
                  data-testid="cito-header-badge"
                >
                  Острая боль
                </span>
              </span>
            )}
          </div>
          <p
            className={`text-xs m-0 mt-0.5 leading-normal ${isEmergencyMode ? "text-[var(--ink)]" : "text-[var(--muted)]"}`}
            data-testid="quick-booking-time-range"
          >
            <span className="font-medium text-[var(--ink)]">{formatSlotRange(startsAtLocal, durationMinutes)}</span>
            {chairName ? (
              <span className={`block sm:inline sm:before:content-['·_'] break-words ${isEmergencyMode ? "text-[var(--ink)]" : "text-[var(--muted)]"}`}>
                {chairName}
              </span>
            ) : null}
          </p>
        </div>
      </div>
      <DenteButton
        type="button"
        variant="secondary"
        size="md"
        onClick={onClose}
        leftIcon={<X size={18} />}
        aria-label="Закрыть"
        data-testid="quick-booking-close-btn"
      />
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
  onSubmit,
  onRequestClose,
  onDiscardDraft,
  onCopyConfirmation,
}: QuickBookingDrawerFooterProps) {
  return (
    <div className="w-full pb-[env(safe-area-inset-bottom,0px)] flex flex-row-reverse items-center justify-between gap-2">
      <DenteButton
        type="button"
        variant="primary"
        size="md"
        clinicalAutonomy
        loading={isSubmitting}
        onClick={onSubmit}
        leftIcon={<Plus size={16} className="shrink-0 stroke-[2.5]" />}
        data-testid="quick-drawer-save-btn"
        className="primary-button dente-btn dente-btn-primary shrink-0 font-semibold"
      >
        {isSubmitting
          ? "Сохраняю…"
          : hasCollision
            ? "Записать"
            : "Записать на приём"}
      </DenteButton>

      <div className="flex items-center justify-start gap-2 min-w-0">
        <DenteButton
          type="button"
          variant="secondary"
          size="md"
          onClick={onRequestClose}
          aria-busy={isSubmitting}
          data-testid="quick-booking-cancel-btn"
          className="secondary-button"
        >
          Отмена
        </DenteButton>
        <div className="hidden sm:flex items-center gap-2 shrink-0">
          {isDirty && (
            <DenteButton
              type="button"
              variant="destructive-ghost"
              size="md"
              onClick={onDiscardDraft}
              aria-busy={isSubmitting}
              className="danger-button"
              title="Сбросить все введённые данные без сохранения черновика"
              data-testid="quick-booking-discard-draft-btn"
            >
              Сбросить
            </DenteButton>
          )}
          <DenteButton
            type="button"
            variant="secondary"
            size="md"
            onClick={onCopyConfirmation}
            leftIcon={<Copy size={14} className="text-[var(--primary-text)] shrink-0" />}
            data-testid="quick-booking-copy-confirmation-btn"
            className="secondary-button"
            title="Скопировать детали записи для отправки пациенту в WhatsApp/Telegram"
          >
            Памятка
          </DenteButton>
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
    teethInput,
    setTeethInput,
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

  const scrollBodyRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    const bodyEl = scrollBodyRef.current?.closest<HTMLElement>("[data-dente-modal-body='true']");
    if (!bodyEl) return;
    const syncOffscreen = () => {
      const bRect = bodyEl.getBoundingClientRect();
      if (bRect.height <= 0) return;
      const items = bodyEl.querySelectorAll<HTMLElement>(
        "button, input, a, label, p, span, [role='button']",
      );
      items.forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.height <= 0 || r.width <= 0) return;
        const clipped = r.top < bRect.top - 1 || r.bottom > bRect.bottom + 1;
        if (clipped) {
          el.setAttribute("data-xray-offscreen", "true");
        } else {
          el.removeAttribute("data-xray-offscreen");
        }
      });
    };
    syncOffscreen();
    bodyEl.addEventListener("scroll", syncOffscreen, { passive: true });
    window.addEventListener("resize", syncOffscreen);
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame(syncOffscreen) : null;
    return () => {
      if (raf !== null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
      bodyEl.removeEventListener("scroll", syncOffscreen);
      window.removeEventListener("resize", syncOffscreen);
    };
  }, [mobileSectionTab, isLabSectionOpen, isMobile, showPatientAndPrimary, showDetailsAndLab]);

  return (
    <div ref={scrollBodyRef} className="space-y-1.5 sm:space-y-2 max-md:pb-5" data-testid="quick-booking-scroll-body">
      {isMobile && (
        <div
          role="group"
          aria-label="Разделы быстрой записи"
          className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] w-full"
        >
          <DenteButton
            type="button"
            variant="ghost"
            size="md"
            fullWidth
            aria-pressed={mobileSectionTab === "primary"}
            onClick={() => setMobileSectionTab("primary")}
            data-testid="quick-booking-tab-primary"
            className={`border-0 ${mobileSectionTab === "primary" ? "bg-[var(--paper)] shadow-xs font-semibold text-[var(--ink)]" : "text-[var(--ink-muted)]"}`}
          >
            Пациент и время
          </DenteButton>
          <DenteButton
            type="button"
            variant="ghost"
            size="md"
            fullWidth
            aria-pressed={mobileSectionTab === "details"}
            onClick={() => setMobileSectionTab("details")}
            data-testid="quick-booking-tab-details"
            className={`border-0 ${mobileSectionTab === "details" ? "bg-[var(--paper)] shadow-xs font-semibold text-[var(--ink)]" : "text-[var(--ink-muted)]"}`}
          >
            Врач и детали
          </DenteButton>
        </div>
      )}

      {showPatientAndPrimary && (
        <section
          className="px-3 py-2 sm:px-3.5 sm:py-2.5 rounded-xl bg-[var(--paper-soft)]/50 border border-[var(--line)] space-y-1.5 sm:space-y-2"
          aria-label="Пациент"
        >
          <QuickBookingDrawerPatientPart state={state} props={props} />
        </section>
      )}

      {state.leasedByOtherNotice && (
        <div
          className="rounded-xl border border-[var(--warning-line)] bg-[var(--warning-soft)] px-3 py-2 text-xs text-[var(--warning-ink)] flex items-start gap-2"
          role="status"
          data-testid="quick-booking-slot-leased-notice"
        >
          <Clock size={14} className="text-[var(--warning)] shrink-0 mt-0.5" aria-hidden="true" />
          <span className="min-w-0 leading-snug">{state.leasedByOtherNotice}</span>
        </div>
      )}

      {/* Мягкий бейдж/алерт коллизии расписания со сроком готовности работы лаборатории */}
      {state.collision?.labCollision?.hasCollision && (
        <div
          className="rounded-xl border border-[var(--warning-line)] bg-[var(--warning-soft)] p-3.5 text-xs text-[var(--warning-ink)] flex flex-col items-start gap-2.5 shadow-2xs"
          data-testid="quick-booking-lab-collision-alert"
        >
          <div className="flex items-start gap-2.5 min-w-0 w-full">
            <AlertTriangle size={16} className="text-[var(--warning)] shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0 flex-1">
              <div className="font-semibold flex items-center gap-1.5 flex-wrap">
                <span>Заказ из лаборатории ещё не будет готов к этому визиту</span>
                <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--warning-soft)] border border-[var(--warning-line)] text-[var(--warning-ink)]">
                  {state.collision.labCollision.orderNumber}
                </span>
              </div>
              <p className="text-[11px] leading-relaxed text-[var(--warning-ink)]">
                {state.collision.labCollision.message}
              </p>
            </div>
          </div>
          <DenteButton
            type="button"
            variant="secondary"
            size="sm"
            leftIcon={<Clock size={13} />}
            onClick={() => {
              if (state.collision?.labCollision?.dueDateLocal) {
                setStartsAtLocal(state.collision.labCollision.dueDateLocal);
              }
            }}
            data-testid="btn-shift-appointment-to-lab-ready"
          >
            Сдвинуть на готовность работы
          </DenteButton>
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
        teethInput={teethInput}
        setTeethInput={setTeethInput}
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

      {/* Сворачиваемый блок «Лаборатория» */}
      {showDetailsAndLab && (
        <div
          className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/35 px-3 py-1 space-y-1.5"
          data-testid="quick-booking-lab-collapsible"
        >
        <DenteButton
          type="button"
          variant="ghost"
          size="sm"
          fullWidth
          multiline
          onClick={() => setIsLabSectionOpen((prev) => !prev)}
          className="justify-between text-xs font-bold text-[var(--ink)] hover:text-[var(--primary-text)] px-1"
          data-testid="btn-toggle-quick-booking-lab-section"
        >
          <span className="flex w-full items-center justify-between gap-2">
            <span className="flex items-center gap-2 min-w-0">
              <FlaskConical size={14} className="text-[var(--primary-text)] shrink-0" />
              <span>Лаборатория</span>
            </span>
            <span className="text-[11px] text-[var(--muted)] font-normal flex items-center gap-1 shrink-0">
              <span>{isLabSectionOpen ? "Свернуть" : "Развернуть"}</span>
              <ChevronDown size={14} className={`transform transition-transform ${isLabSectionOpen ? "rotate-180" : ""}`} />
            </span>
          </span>
        </DenteButton>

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

  const modalTitle = isEmergencyMode
    ? "Срочная запись: острая боль"
    : state.isEditing
      ? "Редактирование приёма"
      : "Быстрая запись на приём";
  const chairDisplayName = state.currentChair?.name || initialSlot?.chairName;
  const modalSubtitle = `${formatSlotRange(state.startsAtLocal, state.durationMinutes)}${chairDisplayName ? ` · ${chairDisplayName}` : ""}`;

  return (
    <ResponsiveModalSurface
      open={isOpen}
      onClose={state.handleRequestClose}
      title={modalTitle}
      subtitle={modalSubtitle}
      size="lg"
      mobilePresentation="fullscreen-sheet"
      testId="quick-booking-drawer"
      headerActions={
        isEmergencyMode ? (
          <span className="inline-flex rounded-md bg-[var(--paper)] shrink-0">
            <span
              className="px-2 py-0.5 rounded-md bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)] text-xs font-bold tracking-normal shadow-xs shrink-0"
              data-testid="cito-header-badge"
            >
              Острая боль
            </span>
          </span>
        ) : undefined
      }
      footer={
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
      }
    >
      <div onKeyDown={handleKeyDown} className="flex flex-col min-h-0" data-testid="quick-booking-time-range">
        <QuickBookingDrawerBody state={state} props={props} isMobile={isMobile} />
      </div>
    </ResponsiveModalSurface>
  );
}

export const AppointmentBookingModal = QuickBookingDrawer;
export default QuickBookingDrawer;
