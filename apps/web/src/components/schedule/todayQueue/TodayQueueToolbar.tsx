import React, { useMemo } from "react";
import { Monitor, RotateCcw, Search } from "lucide-react";
import type { PatientShiftQueueTab } from "@dental/shared";
import { DenteButton, DenteInput, DenteSelect } from "../../ui";
import { TodayQueueTabsNav } from "./TodayQueueTabsNav";

export interface TodayQueueToolbarProps {
  activeTab: PatientShiftQueueTab;
  setActiveTab: (tab: PatientShiftQueueTab) => void;
  counts: Record<PatientShiftQueueTab, number>;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  doctorFilter: string | null;
  setDoctorFilter: (id: string | null) => void;
  chairFilter: string | null;
  setChairFilter: (id: string | null) => void;
  staffList: Array<{ id: string; name?: string; fullName?: string }>;
  chairsList: Array<{ id: string; name?: string; title?: string }>;
  setShowLobbyBillboard: (show: boolean) => void;
}

export function TodayQueueToolbar({
  activeTab,
  setActiveTab,
  counts,
  searchQuery,
  setSearchQuery,
  doctorFilter,
  setDoctorFilter,
  chairFilter,
  setChairFilter,
  staffList,
  chairsList,
  setShowLobbyBillboard,
}: TodayQueueToolbarProps) {
  const doctorOptions = useMemo(
    () => [
      { value: "", label: "Все врачи" },
      ...staffList.map((doc) => ({ value: doc.id, label: doc.name || doc.fullName || "Врач" })),
    ],
    [staffList],
  );

  const chairOptions = useMemo(
    () => [
      { value: "", label: "Все кабинеты" },
      ...chairsList.map((chair) => ({ value: chair.id, label: chair.name || chair.title || "Кабинет" })),
    ],
    [chairsList],
  );

  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <TodayQueueTabsNav activeTab={activeTab} setActiveTab={setActiveTab} counts={counts} />

      <div className="flex flex-wrap items-center gap-1.5">
        <DenteInput
          placeholder="Поиск по очереди..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onClear={() => setSearchQuery("")}
          leftIcon={<Search />}
          containerClassName="w-44 sm:w-48"
        />

        {staffList.length > 0 && (
          <DenteSelect
            value={doctorFilter || ""}
            onChange={(val) => setDoctorFilter(val || null)}
            options={doctorOptions}
            ariaLabel="Фильтр по врачу"
            className="w-40"
          />
        )}

        {chairsList.length > 0 && (
          <DenteSelect
            value={chairFilter || ""}
            onChange={(val) => setChairFilter(val || null)}
            options={chairOptions}
            ariaLabel="Фильтр по креслу"
            className="w-40"
          />
        )}

        {(doctorFilter || chairFilter || searchQuery) && (
          <DenteButton
            variant="secondary"
            size="sm"
            onClick={() => { setDoctorFilter(null); setChairFilter(null); setSearchQuery(""); }}
            title="Сбросить фильтры"
            leftIcon={<RotateCcw />}
          >
            Сброс
          </DenteButton>
        )}

        <DenteButton
          variant="secondary"
          size="sm"
          data-testid="queue-toggle-tv-billboard-btn"
          onClick={() => setShowLobbyBillboard(true)}
          title="Открыть ТВ-табло холла для пациентов"
          leftIcon={<Monitor />}
        >
          ТВ-табло холла
        </DenteButton>
      </div>
    </div>
  );
}
