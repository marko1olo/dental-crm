import { normalizePhoneToNational, type Appointment, type Dashboard, type Patient } from "@dental/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isPlainRecord } from "../../lib/apiResponseHandler";
import { quickCreateSchedulePatient } from "../../services/scheduleApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { logger } from "../../utils/logger";
import { showToast } from "../GlobalToast";
import { useDebounce } from "../../hooks/useDebounce";
import { activeStaffUiLocaleState } from "../../i18n/activeLocaleState";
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

export interface ExecuteCreateInlinePatientParams {
  readonly newPatientFullName: string;
  readonly newPatientPhone: string;
  readonly newPatientBirthDate: string;
  readonly searchQuery: string;
  readonly dashboard?: Dashboard | null | undefined;
  readonly setDashboard?: ((next: Dashboard) => void) | undefined;
  readonly setSelectedPatient: (p: Patient | null) => void;
  readonly setPatientId: (id: string) => void;
  readonly setSearchQuery: (q: string) => void;
  readonly setShowInlineNewPatient: (show: boolean) => void;
  readonly focusNameInput?: (() => void) | undefined;
  readonly onQuickCreatePatient?:
    | ((data: { fullName: string; phone?: string | null }) => Promise<{ id: string; fullName: string; phone?: string | null } | null | void>)
    | undefined;
}

export async function executeCreateInlinePatient(
  params: ExecuteCreateInlinePatientParams,
): Promise<Patient | null> {
  const {
    newPatientFullName, newPatientPhone, newPatientBirthDate, searchQuery,
    dashboard, setDashboard, setSelectedPatient, setPatientId,
    setSearchQuery, setShowInlineNewPatient, focusNameInput, onQuickCreatePatient,
  } = params;
  const nameCandidate =
    newPatientFullName.trim() ||
    (newPatientPhone.trim() ? `Пациент (${newPatientPhone.trim()})` : "") ||
    searchQuery.trim();

  if (!nameCandidate) {
    showToast("Укажите имя или телефон нового пациента", "warning");
    focusNameInput?.();
    return null;
  }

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
      const result = await quickCreateSchedulePatient({
        fullName: nameCandidate,
        phone: cleanPhone || newPatientPhone.trim() || null,
        birthDate: newPatientBirthDate.trim() || null,
        allowDuplicate: true,
      });
      if (result.patient) {
        createdPatient = result.patient;
      } else if (result.wasConflict && result.existingPatientId) {
        createdPatient = buildMinimalSchedulePatient({
          id: result.existingPatientId,
          fullName: nameCandidate,
          phone: cleanPhone || newPatientPhone.trim() || null,
          birthDate: newPatientBirthDate.trim() || null,
        });
      }
    } catch (err) {
      clientLogger.warn("[useQuickBookingPatientSearch] POST /api/patients failed:", err);
      showToast(
        err instanceof Error ? err.message : "Ошибка сети при создании пациента",
        "error",
      );
    }
  }

  if (!createdPatient || !createdPatient.id) {
    return null;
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
  return createdPatient;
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
  const lastOpenSessionKeyRef = useRef<string | null>(null);
  const patientsRef = useRef(dashboard?.patients);
  patientsRef.current = dashboard?.patients;

  const openSessionKey = isOpen
    ? [
        editingAppt?.id ?? "",
        initialSlot?.appointmentId ?? "",
        initialSlot?.dateKey ?? "",
        initialSlot?.startTime ?? "",
        initialSlot?.chairId ?? "",
        initialSlot?.patientId ?? "",
        initialSlot?.patientName ?? "",
        initialSlot?.patientPhone ?? "",
      ].join("|")
    : null;

  // Synchronize patient state strictly on drawer open / target slot change — never wipe draft on background dashboard refetch
  useEffect(() => {
    if (!isOpen || !openSessionKey) {
      lastOpenSessionKeyRef.current = null;
      return;
    }
    if (lastOpenSessionKeyRef.current === openSessionKey) {
      return;
    }
    lastOpenSessionKeyRef.current = openSessionKey;

    const currentPatients = patientsRef.current ?? [];
    const effPatientId = initialSlot?.patientId || editingAppt?.patientId;
    if (effPatientId) {
      const found = currentPatients.find((p) => p.id === effPatientId);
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
        ? currentPatients.find(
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
  }, [isOpen, openSessionKey, initialSlot, editingAppt]);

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
      {
        fullName: qName,
        phone: qPhone,
        clinicCountryCode: activeStaffUiLocaleState.countryCode,
      },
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
    setIsCreatingPatient(true);
    try {
      await executeCreateInlinePatient({
        newPatientFullName, newPatientPhone, newPatientBirthDate, searchQuery,
        dashboard, setDashboard, setSelectedPatient, setPatientId,
        setSearchQuery, setShowInlineNewPatient,
        focusNameInput: () => newPatientFullNameInputRef.current?.focus(),
        onQuickCreatePatient,
      });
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
