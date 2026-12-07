import { generateUuidV7, type Dashboard, type Patient } from "@dental/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { logger } from "../../utils/logger";
import { normalizePhoneToNational } from "../../utils/patientSearchUtils";
import { showToast } from "../GlobalToast";
import { useDebounce } from "../../hooks/useDebounce";
import {
  findPotentialDuplicates,
  searchPatientsQuick,
  type PotentialDuplicateItem,
} from "./patientSearchEngine";
import {
  calculatePatientReliability,
  type PatientReliabilityAssessment,
} from "./patientReliabilityScore";
import type { QuickBookingSlotInfo } from "./QuickBookingDrawerTypes";
import type { Appointment } from "@dental/shared";

export function isPatientPayload(value: unknown): value is Patient {
  return isPlainRecord(value) && typeof value.id === "string" && typeof value.fullName === "string";
}

export function buildMinimalSchedulePatient(params: {
  id: string;
  fullName: string;
  phone?: string | null | undefined;
  birthDate?: string | null | undefined;
  organizationId?: string | undefined;
}): Patient {
  const now = new Date().toISOString();
  return {
    id: params.id,
    organizationId: params.organizationId ?? "",
    status: "active",
    fullName: params.fullName,
    birthDate: params.birthDate ?? null,
    gender: null,
    phone: params.phone ?? null,
    email: null,
    notes: null,
    administrativeProfile: null,
    balanceRub: 0,
    balanceKopecks: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export interface UseQuickBookingPatientSearchOptions {
  dashboard?: Dashboard | null | undefined;
  initialSlot?: QuickBookingSlotInfo | null | undefined;
  editingAppt?: Appointment | null | undefined;
  initialMatchedPatient?: Patient | null | undefined;
  setDashboard?:
    | React.Dispatch<React.SetStateAction<Dashboard>>
    | ((dashboard: Dashboard) => void)
    | undefined;
  isOpen: boolean;
  onQuickCreatePatient?:
    | ((data: { fullName: string; phone?: string | null }) => Promise<{ id: string; fullName: string; phone?: string | null } | null | void>)
    | undefined;
}

export function useQuickBookingPatientSearch({
  dashboard,
  initialSlot,
  editingAppt,
  initialMatchedPatient,
  setDashboard,
  isOpen,
  onQuickCreatePatient,
}: UseQuickBookingPatientSearchOptions) {
  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(
    () => initialMatchedPatient || null,
  );
  const [patientId, setPatientId] = useState<string>(
    () => initialMatchedPatient?.id || editingAppt?.patientId || initialSlot?.patientId || "",
  );
  const [searchQuery, setSearchQuery] = useState(() => {
    if (initialMatchedPatient) return initialMatchedPatient.fullName;
    if (initialSlot?.patientName) return initialSlot.patientName;
    if (initialSlot?.patientPhone) return initialSlot.patientPhone;
    return "";
  });
  const [isTypeaheadOpen, setIsTypeaheadOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const [showInlineNewPatient, setShowInlineNewPatient] = useState(() => {
    return Boolean(!initialMatchedPatient && (initialSlot?.patientName || initialSlot?.patientPhone));
  });
  const [newPatientFullName, setNewPatientFullName] = useState(() => {
    return !initialMatchedPatient && initialSlot?.patientName ? initialSlot.patientName : "";
  });
  const [newPatientPhone, setNewPatientPhone] = useState(() => initialSlot?.patientPhone || "");
  const [newPatientBirthDate, setNewPatientBirthDate] = useState("");
  const [isCreatingPatient, setIsCreatingPatient] = useState(false);
  const [potentialDuplicates, setPotentialDuplicates] = useState<PotentialDuplicateItem[]>([]);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const newPatientFullNameInputRef = useRef<HTMLInputElement>(null);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Synchronize patient state on initialSlot or open change
  useEffect(() => {
    if (!isOpen) return;

    const effPatientId = initialSlot?.patientId || editingAppt?.patientId;
    if (effPatientId) {
      const found = (dashboard?.patients ?? []).find((p) => p.id === effPatientId);
      if (found) {
        setPatientId(found.id);
        setSelectedPatient(found);
        setSearchQuery(found.fullName);
      } else {
        setPatientId(effPatientId);
        const fallbackName = initialSlot?.patientName?.trim() || "";
        if (fallbackName) {
          setSelectedPatient(
            buildMinimalSchedulePatient({
              id: effPatientId,
              fullName: fallbackName,
            }),
          );
          setSearchQuery(fallbackName);
        } else {
          setSelectedPatient(null);
          setSearchQuery("");
        }
      }
      setShowInlineNewPatient(false);
      setNewPatientFullName("");
      setNewPatientPhone("");
    } else if (initialSlot?.patientName || initialSlot?.patientPhone) {
      const candidateName = initialSlot.patientName?.trim() || "";
      const candidatePhone = initialSlot.patientPhone?.trim() || "";
      const found = candidateName
        ? (dashboard?.patients ?? []).find(
            (p) => p.status === "active" && p.fullName.toLowerCase() === candidateName.toLowerCase(),
          )
        : null;
      if (found) {
        setPatientId(found.id);
        setSelectedPatient(found);
        setSearchQuery(found.fullName);
        setShowInlineNewPatient(false);
        setNewPatientFullName("");
        setNewPatientPhone("");
      } else {
        setPatientId("");
        setSelectedPatient(null);
        setSearchQuery(candidateName || candidatePhone);
        setShowInlineNewPatient(true);
        setNewPatientFullName(candidateName);
        setNewPatientPhone(candidatePhone);
      }
    } else {
      setPatientId("");
      setSelectedPatient(null);
      setSearchQuery("");
      setShowInlineNewPatient(false);
      setNewPatientFullName("");
      setNewPatientPhone("");
    }
  }, [isOpen, initialSlot, editingAppt, dashboard?.patients]);

  const debouncedSearchQuery = useDebounce(searchQuery);

  const searchResults = useMemo(() => {
    if (!debouncedSearchQuery || typeof debouncedSearchQuery !== "string" || !debouncedSearchQuery.trim() || selectedPatient) {
      return [];
    }
    return searchPatientsQuick(dashboard?.patients || [], debouncedSearchQuery);
  }, [debouncedSearchQuery, selectedPatient, dashboard?.patients]);

  const selectPatient = useCallback((p: Patient) => {
    setSelectedPatient(p);
    setPatientId(p.id);
    setSearchQuery(p.fullName);
    setIsTypeaheadOpen(false);
    setShowInlineNewPatient(false);
  }, []);

  useEffect(() => {
    if (!showInlineNewPatient) {
      setPotentialDuplicates([]);
      return;
    }
    const qName = newPatientFullName.trim();
    const qPhone = newPatientPhone.trim();
    if (!qName && !qPhone) {
      setPotentialDuplicates([]);
      return;
    }
    const duplicates = findPotentialDuplicates(
      dashboard?.patients || [],
      { fullName: qName, phone: qPhone },
    );
    setPotentialDuplicates(duplicates);
  }, [showInlineNewPatient, newPatientFullName, newPatientPhone, dashboard?.patients]);

  const patientReliability = useMemo<PatientReliabilityAssessment | null>(() => {
    if (!selectedPatient) return null;
    return calculatePatientReliability(selectedPatient, dashboard?.appointments);
  }, [selectedPatient, dashboard?.appointments]);

  const hasActivePatientVisit = useMemo(() => {
    if (!dashboard?.activeVisit) return false;
    const activeV = dashboard.activeVisit;
    if (selectedPatient && activeV.patientId === selectedPatient.id) return true;
    if (editingAppt?.patientId && activeV.patientId === editingAppt.patientId) return true;
    if (editingAppt?.id && activeV.appointmentId === editingAppt.id) return true;
    if (initialSlot?.patientId && activeV.patientId === initialSlot.patientId) return true;
    if (initialSlot?.appointmentId && activeV.appointmentId === initialSlot.appointmentId) return true;
    return false;
  }, [selectedPatient, dashboard?.activeVisit, editingAppt, initialSlot]);

  const handleCreateInlinePatient = async (e: React.FormEvent) => {
    e.preventDefault();
    const nameCandidate =
      newPatientFullName.trim() ||
      (newPatientPhone.trim() ? `Пациент (${newPatientPhone.trim()})` : "") ||
      searchQuery.trim();

    if (!nameCandidate) {
      showToast("Укажите имя или телефон нового пациента", "warning");
      newPatientFullNameInputRef.current?.focus();
      return;
    }

    setIsCreatingPatient(true);
    try {
      const cleanPhone = newPatientPhone.trim()
        ? normalizePhoneToNational(newPatientPhone.trim())
        : null;

      let createdPatient: Patient | null = null;
      if (typeof onQuickCreatePatient === "function") {
        try {
          const customCreated = await onQuickCreatePatient({
            fullName: nameCandidate,
            phone: newPatientPhone.trim() || cleanPhone || null,
          });
          if (customCreated && customCreated.id) {
            createdPatient = buildMinimalSchedulePatient({
              id: customCreated.id,
              fullName: customCreated.fullName || nameCandidate,
              phone: customCreated.phone || cleanPhone || newPatientPhone.trim() || null,
            });
          }
        } catch (e) {
          logger.error("[QuickBookingPatientSearch] onQuickCreatePatient custom handler error:", e);
        }
      }

      if (!createdPatient) {
        try {
          const resp = await fetch("/api/patients", {
            method: "POST",
            headers: denteClinicalMutationHeaders({
              "Content-Type": "application/json",
              "Idempotency-Key": generateUuidV7(),
            }),
            body: JSON.stringify({
              fullName: nameCandidate,
              phone: cleanPhone || newPatientPhone.trim() || null,
              birthDate: newPatientBirthDate.trim() || null,
              allowDuplicate: true,
            }),
          });
          if (resp.ok) {
            const rawBody: unknown = await resp.json();
            const body = unwrapApiEnvelope(rawBody);
            const candidate = isPlainRecord(body) && "patient" in body ? body.patient : body;
            if (isPatientPayload(candidate)) {
              createdPatient = candidate;
            }
          } else if (resp.status === 409) {
            let existingPatient: Patient | null = null;
            let existingPatientId: string | undefined;
            try {
              const parsed: unknown = await resp.json();
              const payload = unwrapApiEnvelope(parsed);
              if (isPlainRecord(payload)) {
                if (isPatientPayload(payload.existingPatient)) {
                  existingPatient = payload.existingPatient;
                }
                if (typeof payload.existingPatientId === "string") {
                  existingPatientId = payload.existingPatientId;
                }
              }
            } catch (parseErr) {
              clientLogger.warn("[useQuickBookingPatientSearch] Failed to parse 409 JSON", parseErr);
            }
            const existing =
              existingPatient ??
              (existingPatientId
                ? buildMinimalSchedulePatient({
                    id: existingPatientId,
                    fullName: nameCandidate,
                    phone: cleanPhone || newPatientPhone.trim() || null,
                    birthDate: newPatientBirthDate.trim() || null,
                  })
                : null);
            if (existing?.id) {
              createdPatient = existing;
            }
          } else {
            showToast(`Не удалось создать пациента (HTTP ${resp.status})`, "error");
          }
        } catch (err) {
          clientLogger.warn("[useQuickBookingPatientSearch] POST /api/patients failed:", err);
          showToast("Ошибка сети при создании пациента", "error");
        }
      }

      if (!createdPatient || !createdPatient.id) {
        return;
      }

      if (typeof setDashboard === "function" && dashboard) {
        const updatedPatients = [createdPatient, ...(dashboard.patients || [])];
        setDashboard({ ...dashboard, patients: updatedPatients });
      }

      setSelectedPatient(createdPatient);
      setPatientId(createdPatient.id);
      setSearchQuery(createdPatient.fullName);
      setShowInlineNewPatient(false);
      showToast(`Пациент «${createdPatient.fullName}» создан!`, "success");
    } catch (err) {
      logger.error("Failed to create inline patient", err);
      showToast("Не удалось создать пациента", "error");
    } finally {
      setIsCreatingPatient(false);
    }
  };

  return {
    selectedPatient,
    setSelectedPatient,
    patientId,
    setPatientId,
    searchQuery,
    setSearchQuery,
    isTypeaheadOpen,
    setIsTypeaheadOpen,
    highlightedIndex,
    setHighlightedIndex,
    showInlineNewPatient,
    setShowInlineNewPatient,
    newPatientFullName,
    setNewPatientFullName,
    newPatientPhone,
    setNewPatientPhone,
    newPatientBirthDate,
    setNewPatientBirthDate,
    isCreatingPatient,
    setIsCreatingPatient,
    potentialDuplicates,
    setPotentialDuplicates,
    searchInputRef,
    newPatientFullNameInputRef,
    focusTimerRef,
    searchResults,
    selectPatient,
    patientReliability,
    hasActivePatientVisit,
    handleCreateInlinePatient,
    onQuickCreatePatient,
  };
}
