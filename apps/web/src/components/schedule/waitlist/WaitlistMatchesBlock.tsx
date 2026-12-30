/**
 * WaitlistMatchesBlock.tsx — Инлайн-виджет подбора кандидатов из листа ожидания
 * (Мандат 8b: Sweet Spot ~180 строк, Мандат 8am: 1 Primary CTA, Мандат 8ap: SSOT backend matching).
 */

import React, { useState, useEffect, useCallback } from "react";
import { Check, ChevronRight, ClipboardList, Loader2, Zap } from "lucide-react";
import type { Appointment, StaffMember, Chair } from "@dental/shared";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { copyToClinicClipboard } from "../../ui/CopyableValue";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
  fetchAppointmentWaitlistMatchesRaw,
  fetchScheduleWaitlist,
} from "../../../services/scheduleApi";
import { handleBookWaitlistSlot } from "../view/scheduleModalsModules/waitlistSlotBookingHandler";
import type { WaitlistCandidateItem, TargetSlotInfo } from "./waitlistTypes";
import {
  generateWaitlistOfferMessage,
  openWhatsAppChat,
  filterWaitlistCandidates,
} from "./waitlistTypes";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { isPlainRecord } from "../../../utils/typeGuards";

export interface WaitlistMatchesBlockProps {
  appointmentId?: string;
  initialSlot?: TargetSlotInfo | null;
  compact?: boolean;
  onBookCandidate?: (candidate: WaitlistCandidateItem) => void;
  onOpenWaitlist?: (slot: TargetSlotInfo | null) => void;
  className?: string;
}

interface BackendMatchItem {
  entryId: string;
  patientId: string;
  patientName: string;
  phone?: string | null;
  patientPhone?: string | null;
  priorityLevel: string;
  waitingDays: number;
  sameDoctor: boolean;
  timeFits: boolean;
  reason: string;
  alreadyBooked: boolean;
}

interface BackendMatchReport {
  appointmentId?: string;
  slot?: { from: string; to: string; doctorName: string | null };
  matches: BackendMatchItem[];
  examinedEntries: number;
  note?: string;
}

function parseBackendMatchReport(raw: unknown): BackendMatchReport | null {
  if (!isPlainRecord(raw)) return null;
  const payload = isPlainRecord(raw.data) ? raw.data : raw;
  if (!Array.isArray(payload.matches)) return null;
  const matches: BackendMatchItem[] = [];
  for (const item of payload.matches) {
    if (!isPlainRecord(item)) continue;
    const entryId = typeof item.entryId === "string" ? item.entryId : "";
    const patientId = typeof item.patientId === "string" ? item.patientId : "";
    const patientName = typeof item.patientName === "string" ? item.patientName : "";
    if (!entryId || !patientId) continue;
    matches.push({
      entryId,
      patientId,
      patientName,
      phone: typeof item.phone === "string" ? item.phone : null,
      patientPhone: typeof item.patientPhone === "string" ? item.patientPhone : null,
      priorityLevel: typeof item.priorityLevel === "string" ? item.priorityLevel : "normal",
      waitingDays: typeof item.waitingDays === "number" ? item.waitingDays : 0,
      sameDoctor: Boolean(item.sameDoctor),
      timeFits: Boolean(item.timeFits),
      reason: typeof item.reason === "string" ? item.reason : "",
      alreadyBooked: Boolean(item.alreadyBooked),
    });
  }
  return {
    ...(typeof payload.appointmentId === "string" ? { appointmentId: payload.appointmentId } : {}),
    matches,
    examinedEntries: typeof payload.examinedEntries === "number" ? payload.examinedEntries : matches.length,
    ...(typeof payload.note === "string" ? { note: payload.note } : {}),
  };
}

function parseWaitlistCandidatesArray(raw: unknown): WaitlistCandidateItem[] | null {
  const payload = isPlainRecord(raw) && "data" in raw ? raw.data : raw;
  if (!Array.isArray(payload)) return null;
  return payload.filter((item): item is WaitlistCandidateItem => isPlainRecord(item) && typeof item.id === "string");
}

export function WaitlistMatchesBlock({
  appointmentId,
  initialSlot,
  compact = false,
  onBookCandidate,
  onOpenWaitlist,
  className = "",
}: WaitlistMatchesBlockProps) {
  const ctx = useOptionalAppLogicContext();
  const [report, setReport] = useState<BackendMatchReport | null>(null);
  const [fallbackCandidates, setFallbackCandidates] = useState<WaitlistCandidateItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [bookingEntryId, setBookingEntryId] = useState<string | null>(null);

  // Находим целевой приём в расписании (если есть)
  const appt = (ctx?.dashboard?.appointments || []).find((a: Appointment) => a.id === appointmentId);
  const doctor = (ctx?.dashboard?.clinicSettings?.staff || []).find(
    (s: StaffMember) => s.id === appt?.doctorUserId,
  );
  const chair = (ctx?.dashboard?.clinicSettings?.chairs || []).find(
    (c: Chair) => c.id === appt?.chairId,
  );

  const targetSlot: TargetSlotInfo | null = appt
    ? {
        appointmentId: appt.id,
        startsAt: appt.startsAt,
        endsAt: appt.endsAt,
        doctorUserId: appt.doctorUserId,
        doctorName: doctor?.fullName || null,
        chairId: appt.chairId,
        chairName: chair?.name || null,
        freedBecause: "Отмена приёма",
      }
    : (initialSlot || null);

  const effectiveApptId = appointmentId || targetSlot?.appointmentId;

  const handleOpenList = useCallback(() => {
    if (onOpenWaitlist) {
      onOpenWaitlist(targetSlot);
    }
    emitClinicEvent("schedule:open-waitlist-for-slot", targetSlot);
  }, [onOpenWaitlist, targetSlot]);

  useEffect(() => {
    let isMounted = true;
    async function fetchMatches() {
      setLoading(true);
      try {
        const customHeaders = ctx?.auth?.denteClinicalReadHeaders
          ? ctx.auth.denteClinicalReadHeaders()
          : undefined;

        // 1. Приоритетный путь: боевой бэкенд-роут GET /api/appointments/:appointmentId/waitlist-matches
        if (effectiveApptId && effectiveApptId !== "freed-slot" && !effectiveApptId.startsWith("demo-")) {
          try {
            const raw = await fetchAppointmentWaitlistMatchesRaw(effectiveApptId, {
              headers: customHeaders,
            });
            const parsed = parseBackendMatchReport(raw);
            if (isMounted && parsed) {
              setReport(parsed);
              setLoading(false);
              return;
            }
          } catch (matchErr) {
            clientLogger.warn("Primary waitlist-matches endpoint failed, falling back to /api/waitlist", matchErr, {
              module: "WaitlistMatchesBlock",
            });
          }
        }

        // 2. Fallback: загрузка общего листа ожидания GET /api/waitlist при отсутствии appointmentId в БД
        const rawFallback = await fetchScheduleWaitlist({ headers: customHeaders });
        const parsedCandidates = parseWaitlistCandidatesArray(rawFallback);
        if (isMounted && parsedCandidates) {
          setFallbackCandidates(parsedCandidates);
          setReport(null);
        }
      } catch (err: unknown) {
        clientLogger.warn("Failed to load waitlist matches", err, { module: "WaitlistMatchesBlock" });
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    void fetchMatches();
    return () => {
      isMounted = false;
    };
  }, [effectiveApptId, ctx]);

  // Консолидированный список кандидатов
  const candidateRows = React.useMemo(() => {
    if (report && Array.isArray(report.matches)) {
      return report.matches.map((m) => {
        const cand: WaitlistCandidateItem = {
          id: m.entryId,
          patientId: m.patientId,
          patientName: m.patientName,
          patientPhone: m.phone ?? m.patientPhone ?? null,
          preferredDoctorName: report.slot?.doctorName ?? null,
          priorityLevel: m.priorityLevel,
          notes: m.reason,
          status: "waiting",
        };
        return {
          candidate: cand,
          reasonText: m.reason,
          alreadyBooked: m.alreadyBooked,
        };
      });
    }

    // Fallback клиентский скоринг при отсутствии отчета бэкенда
    const ranked = filterWaitlistCandidates(fallbackCandidates, targetSlot, {
      sameDoctorOnly: Boolean(targetSlot?.doctorUserId),
    });
    return ranked.map((r) => ({
      candidate: r.candidate,
      reasonText: r.scoring.matchReasons.join(" • ") || r.scoring.urgencyLabel,
      alreadyBooked: false,
    }));
  }, [report, fallbackCandidates, targetSlot]);

  const topCandidates = candidateRows.slice(0, compact ? 1 : 3);

  if (loading) {
    return (
      <div className={`p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-xs text-[var(--ink-muted)] flex items-center gap-2.5 ${className}`}>
        <Loader2 size={16} className="animate-spin text-[var(--primary-text)] shrink-0" />
        <span>Поиск подходящих пациентов в листе ожидания...</span>
      </div>
    );
  }

  // Честное пустое состояние (Empty State) без белых дыр
  if (topCandidates.length === 0) {
    return (
      <div
        data-testid="waitlist-matches-empty"
        className={`py-5 px-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-center flex flex-col items-center justify-center gap-2 ${className}`}
      >
        <ClipboardList size={22} className="text-[var(--ink-muted)] shrink-0" />
        <div>
          <p className="text-xs font-medium text-[var(--ink)]">
            В листе ожидания нет подходящих пациентов
          </p>
          <p className="text-[11px] text-[var(--ink-muted)] mt-0.5">
            {report?.examinedEntries
              ? `Проверено заявок в очереди: ${report.examinedEntries}`
              : "Окно можно занять новой записью или оставить под экстренный приём"}
          </p>
        </div>
        <DenteButton
          type="button"
          variant="secondary"
          size="md"
          onClick={handleOpenList}
          className="text-[var(--primary-text)]"
        >
          Открыть лист ожидания
        </DenteButton>
      </div>
    );
  }

  const clinicName = ctx?.dashboard?.clinicSettings?.profile?.clinicName || "Стоматология DENTE";

  return (
    <div
      data-testid="waitlist-matches-block"
      className={`space-y-2.5 p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-sm ${className}`}
    >
      <div className="flex items-center justify-between text-xs pb-1 border-b border-[var(--line-subtle)]">
        <span className="font-semibold text-[var(--primary-text)] flex items-center gap-1.5">
          <Zap size={15} className="text-[var(--primary-text)] shrink-0" />
          <span>Подходящие пациенты из очереди ({candidateRows.length})</span>
        </span>
        <DenteButton
          type="button"
          variant="ghost"
          size="sm"
          rightIcon={<ChevronRight size={13} className="shrink-0" aria-hidden="true" />}
          onClick={handleOpenList}
          className="text-[var(--primary-text)]"
        >
          Все ({candidateRows.length})
        </DenteButton>
      </div>

      <div className="space-y-2" data-testid="waitlist-matches-list">
        {topCandidates.map(({ candidate, reasonText, alreadyBooked }, index) => {
          const isTopCandidate = index === 0;
          const offerText = generateWaitlistOfferMessage({
            patientName: candidate.patientName,
            doctorName: targetSlot?.doctorName || candidate.preferredDoctorName,
            startsAt: targetSlot?.startsAt,
            clinicName,
          });

          return (
            <div
              key={candidate.id}
              className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-[var(--ink)] truncate">
                    {candidate.patientName}
                  </span>
                  {alreadyBooked && (
                    <span className="px-1.5 py-0.5 text-xs font-medium rounded bg-[var(--warning-soft)] text-[var(--warning-ink)] border border-[var(--warning-line)] shrink-0">
                      Уже записан на будущее
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-[var(--ink-muted)] truncate">
                  {candidate.patientPhone || "Без телефона"}
                </div>
                {reasonText && (
                  <div className="text-[11px] text-[var(--primary-text)] leading-tight pt-0.5">
                    {reasonText}
                  </div>
                )}
              </div>

              {/* Кнопки действий: Secondary для мессенджеров, ровно 1 Primary CTA для бронирования */}
              <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                {candidate.patientPhone ? (
                  <DenteButton
                    type="button"
                    variant="secondary"
                    size="md"
                    title="Написать в WhatsApp"
                    onClick={() => openWhatsAppChat(candidate.patientPhone ?? "", offerText)}
                  >
                    WA
                  </DenteButton>
                ) : null}

                <DenteButton
                  type="button"
                  variant="secondary"
                  size="md"
                  title="Скопировать текст предложения"
                  aria-label="Скопировать текст предложения"
                  leftIcon={
                    copiedId === candidate.id ? (
                      <Check size={14} className="text-[var(--primary-text)]" />
                    ) : (
                      <ClipboardList size={14} />
                    )
                  }
                  onClick={async () => {
                    const ok = await copyToClinicClipboard(offerText);
                    if (ok) {
                      setCopiedId(candidate.id);
                      showToast("Текст предложения скопирован", "success");
                    } else {
                      showToast(
                        "Не удалось скопировать — выделите и скопируйте вручную",
                        "warning",
                      );
                    }
                  }}
                  onBlur={() => setCopiedId((prev) => (prev === candidate.id ? null : prev))}
                />

                {/* Primary CTA на топ-1 кандидате, Secondary на остальных (Мандат 8am / Грех №3) */}
                <DenteButton
                  type="button"
                  variant={isTopCandidate ? "primary" : "secondary"}
                  size="md"
                  loading={bookingEntryId === candidate.id}
                  onClick={async () => {
                    if (onBookCandidate) {
                      onBookCandidate(candidate);
                      return;
                    }
                    if (targetSlot) {
                      setBookingEntryId(candidate.id);
                      try {
                        await handleBookWaitlistSlot({
                          candidate,
                          slot: targetSlot,
                          dashboard: ctx?.dashboard,
                          auth: ctx?.auth,
                          loadDashboard: ctx?.loadDashboard,
                          showToast,
                          onSuccess: () => {
                            emitClinicEvent("schedule:book-waitlist-candidate", { candidate, slot: targetSlot });
                          },
                        });
                      } catch (bookingErr: unknown) {
                        clientLogger.warn("Booking candidate failed", bookingErr, { module: "WaitlistMatchesBlock" });
                        showToast(
                          bookingErr instanceof Error ? bookingErr.message : "Не удалось записать пациента из листа ожидания",
                          "error",
                        );
                      } finally {
                        setBookingEntryId(null);
                      }
                    }
                  }}
                >
                  {bookingEntryId === candidate.id ? "Запись..." : "Записать"}
                </DenteButton>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default WaitlistMatchesBlock;
