/**
 * useWaitlistState.ts — Единый хук управления состоянием листа ожидания и умного подбора
 * (Мандат 8b: Sweet Spot ~150-200 строк, строгая типизация, 0% рекурсивных ре-рендеров).
 */

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import type { Dashboard } from "@dental/shared";
import type { AppLogicContextType } from "../../../contexts/AppLogicContext";
import {
  createScheduleWaitlistEntry,
  deleteWaitlistEntryApi,
  fetchScheduleWaitlist,
} from "../../../services/scheduleApi";
import type { TargetSlotInfo, WaitlistCandidateItem, WaitlistUrgency } from "./waitlistTypes";
import { filterWaitlistCandidates, generateWaitlistOfferMessage } from "./waitlistTypes";
import { readDenteClinicToken, readDenteStaffToken } from "../../../lib/safeLocalStorage";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard } from "../../ui/CopyableValue";

function isWaitlistCandidateItem(value: unknown): value is WaitlistCandidateItem {
  return isPlainRecord(value) && typeof value.id === "string";
}

function readWaitlistClinicName(dashboard: UseWaitlistOptions["dashboard"]): string | null {
  if (!isPlainRecord(dashboard)) return null;
  if (typeof dashboard.clinicName === "string") return dashboard.clinicName;
  const settings = dashboard.clinicSettings;
  if (!isPlainRecord(settings)) return null;
  const directName = readOptionalStringProp(settings, "name");
  if (directName) return directName;
  const profile = settings.profile;
  return readOptionalStringProp(profile, "clinicName") ?? null;
}

function readWaitlistOrgId(dashboard: UseWaitlistOptions["dashboard"]): string {
  if (!isPlainRecord(dashboard)) return "";
  const settings = dashboard.clinicSettings;
  if (!isPlainRecord(settings)) return "";
  return readOptionalStringProp(settings.profile, "organizationId") ?? "";
}

export interface UseWaitlistOptions {
  isOpen: boolean;
  targetSlot?: TargetSlotInfo | null | undefined;
  onBookSlot?: ((patient: WaitlistCandidateItem, slot: TargetSlotInfo) => Promise<void> | void) | undefined;
  onClose?: (() => void) | undefined;
  dashboard?: Dashboard | Partial<Dashboard> | Record<string, unknown> | null | undefined;
  auth?: AppLogicContextType["auth"] | null | undefined;
}

export function useWaitlistState(options: UseWaitlistOptions) {
  const { isOpen, targetSlot, onBookSlot, onClose, dashboard, auth } = options;
  const authRef = useRef(auth);
  authRef.current = auth;
  const orgId = readWaitlistOrgId(dashboard);
  const staffToken = readDenteStaffToken();
  const clinicToken = readDenteClinicToken();
  const waitlistAbortRef = useRef<AbortController | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevOrgIdRef = useRef<string>(orgId);

  const [items, setItems] = useState<WaitlistCandidateItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Фильтры
  const [searchQuery, setSearchQuery] = useState("");
  const [sameDoctorOnly, setSameDoctorOnly] = useState(Boolean(targetSlot?.doctorUserId));
  const [urgencyFilter, setUrgencyFilter] = useState<string>("all");
  const [activeTab, setActiveTab] = useState<"smart_match" | "all_patients" | "add_new">(
    targetSlot ? "smart_match" : "all_patients",
  );

  // Состояние создания новой заявки
  const [newPatientId, setNewPatientId] = useState("");
  const [newPatientName, setNewPatientName] = useState("");
  const [newPatientPhone, setNewPatientPhone] = useState("");
  const [newDoctorId, setNewDoctorId] = useState(targetSlot?.doctorUserId || "");
  const [newUrgency, setNewUrgency] = useState<WaitlistUrgency>("routine");
  const [newCategory, setNewCategory] = useState("therapy");
  const [newNotes, setNewNotes] = useState("");
  const [newTimeOfDay, setNewTimeOfDay] = useState("any");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (prevOrgIdRef.current !== orgId) {
      prevOrgIdRef.current = orgId;
      setItems([]);
      setError(null);
      setCopiedId(null);
    }
  }, [orgId]);

  // Сброс вкладки при смене слота
  useEffect(() => {
    if (targetSlot) {
      setActiveTab("smart_match");
      if (targetSlot.doctorUserId) setSameDoctorOnly(true);
    }
  }, [targetSlot]);

  // Загрузка листа ожидания с бэкенда
  const loadWaitlist = useCallback(async () => {
    waitlistAbortRef.current?.abort();
    const controller = new AbortController();
    waitlistAbortRef.current = controller;
    setIsLoading(true);
    setError(null);
    try {
      const currentAuth = authRef.current;
      const data = await fetchScheduleWaitlist({
        headers: currentAuth?.denteClinicalReadHeaders
          ? currentAuth.denteClinicalReadHeaders()
          : undefined,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setItems(data.filter(isWaitlistCandidateItem));
    } catch (err: unknown) {
      if (
        controller.signal.aborted ||
        (typeof err === "object" && err !== null && "name" in err && err.name === "AbortError")
      ) {
        return;
      }
      const msg = err instanceof Error ? err.message : "Не удалось загрузить лист ожидания";
      setError(msg);
    } finally {
      if (waitlistAbortRef.current === controller) {
        waitlistAbortRef.current = null;
        setIsLoading(false);
      }
    }
  }, [orgId, staffToken, clinicToken]);

  useEffect(() => {
    if (isOpen) {
      void loadWaitlist();
    }
    return () => {
      waitlistAbortRef.current?.abort();
    };
  }, [isOpen, loadWaitlist]);

  // Фильтрация и умный скоринг кандидатов
  const rankedCandidates = useMemo(() => {
    return filterWaitlistCandidates(items, targetSlot, {
      searchQuery,
      sameDoctorOnly: activeTab === "smart_match" ? sameDoctorOnly : false,
      urgencyFilter,
    });
  }, [items, targetSlot, searchQuery, sameDoctorOnly, urgencyFilter, activeTab]);

  // Количество пациентов, идеально подходящих под окно
  const matchedCount = useMemo(() => {
    if (!targetSlot) return 0;
    return items.filter((item) => {
      if (item.status && item.status !== "active" && item.status !== "waiting") return false;
      if (targetSlot.doctorUserId && item.preferredDoctorId && item.preferredDoctorId !== targetSlot.doctorUserId) {
        return false;
      }
      return true;
    }).length;
  }, [items, targetSlot]);

  // Бронирование слота
  const handleBookCandidate = useCallback(
    async (candidate: WaitlistCandidateItem) => {
      if (!targetSlot) return;
      if (!onBookSlot) {
        const msg = "Не удалось записать пациента: не подключён обработчик записи. Откройте расписание и выберите слот вручную.";
        setError(msg);
        showToast(msg, "error");
        return;
      }
      try {
        await onBookSlot(candidate, targetSlot);
        // Обновляем локальный статус только после реального сохранения записи
        setItems((prev) =>
          prev.map((it) => (it.id === candidate.id ? { ...it, status: "booked" } : it)),
        );
        if (onClose) onClose();
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Ошибка при записи пациента в слот";
        setError(msg);
      }
    },
    [targetSlot, onBookSlot, onClose],
  );

  // Добавление новой заявки в лист ожидания
  const handleCreateEntry = useCallback(
    async (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      if (!newPatientId && !newPatientName.trim()) {
        setError("Укажите пациента для добавления в лист ожидания");
        return;
      }

      setIsSubmitting(true);
      setError(null);
      try {
        const payload = {
          patientId: newPatientId || undefined,
          patientName: newPatientName.trim() || undefined,
          patientPhone: newPatientPhone.trim() || undefined,
          preferredDoctorId: newDoctorId || null,
          priorityLevel: newUrgency === "urgent" || newUrgency === "acute_pain" ? "high" : "medium",
          urgency: newUrgency,
          treatmentCategory: newCategory,
          notes: newNotes.trim() || undefined,
          preferredTimeRanges: [
            {
              day: "Любой",
              slot: newTimeOfDay === "any" ? "any" : newTimeOfDay,
              notes: newNotes.trim() || undefined,
              urgency: newUrgency,
              treatmentCategory: newCategory,
            },
          ],
        };
        const currentAuth = authRef.current;
        const createdRaw = await createScheduleWaitlistEntry(payload, {
          headers: currentAuth?.denteClinicalMutationHeaders
            ? currentAuth.denteClinicalMutationHeaders()
            : undefined,
        });
        if (isWaitlistCandidateItem(createdRaw)) {
          setItems((prev) => [createdRaw, ...prev]);
        }

        // Сброс формы и возврат на список
        setNewPatientId("");
        setNewPatientName("");
        setNewPatientPhone("");
        setNewNotes("");
        setActiveTab(targetSlot ? "smart_match" : "all_patients");
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Не удалось сохранить заявку в лист ожидания";
        setError(msg);
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      newPatientId,
      newPatientName,
      newPatientPhone,
      newDoctorId,
      newUrgency,
      newCategory,
      newNotes,
      newTimeOfDay,
      targetSlot,
    ],
  );

  // Копирование вежливого сообщения в буфер
  const handleCopyOfferMessage = useCallback(
    async (candidate: WaitlistCandidateItem) => {
      const clinicName = readWaitlistClinicName(dashboard) || "";
      const message = generateWaitlistOfferMessage({
        patientName: candidate.patientName,
        doctorName: targetSlot?.doctorName || candidate.preferredDoctorName,
        startsAt: targetSlot?.startsAt,
        clinicName,
      });

      const ok = await copyToClinicClipboard(message);
      if (ok) {
        setCopiedId(candidate.id);
        showToast("Текст предложения скопирован", "success");
        if (copiedTimerRef.current) {
          clearTimeout(copiedTimerRef.current);
        }
        copiedTimerRef.current = setTimeout(() => {
          setCopiedId(null);
          copiedTimerRef.current = null;
        }, 2500);
      } else {
        showToast(
          "Не удалось скопировать — выделите и скопируйте вручную",
          "warning",
        );
      }
    },
    [targetSlot, dashboard],
  );

  const handleDeleteEntry = useCallback(
    async (candidate: WaitlistCandidateItem) => {
      setDeletingId(candidate.id);
      setError(null);
      try {
        const currentAuth = authRef.current;
        await deleteWaitlistEntryApi(candidate.id, {
          headers: currentAuth?.denteClinicalMutationHeaders
            ? currentAuth.denteClinicalMutationHeaders()
            : undefined,
        });
        setItems((prev) => prev.filter((item) => item.id !== candidate.id));
        showToast(`Заявка «${candidate.patientName}» удалена из листа ожидания`, "success");
      } catch (err: unknown) {
        const msg =
          err instanceof Error && err.message.trim()
            ? err.message
            : "Не удалось удалить заявку из листа ожидания";
        setError(msg);
        showToast(msg, "error");
      } finally {
        setDeletingId(null);
      }
    },
    [],
  );

  return {
    items,
    rankedCandidates,
    matchedCount,
    isLoading,
    isSubmitting,
    deletingId,
    error,
    setError,
    activeTab,
    setActiveTab,
    searchQuery,
    setSearchQuery,
    sameDoctorOnly,
    setSameDoctorOnly,
    urgencyFilter,
    setUrgencyFilter,
    copiedId,
    // Поля создания
    newPatientId,
    setNewPatientId,
    newPatientName,
    setNewPatientName,
    newPatientPhone,
    setNewPatientPhone,
    newDoctorId,
    setNewDoctorId,
    newUrgency,
    setNewUrgency,
    newCategory,
    setNewCategory,
    newNotes,
    setNewNotes,
    newTimeOfDay,
    setNewTimeOfDay,
    // Экшены
    loadWaitlist,
    handleBookCandidate,
    handleCreateEntry,
    handleDeleteEntry,
    handleCopyOfferMessage,
  };
}
