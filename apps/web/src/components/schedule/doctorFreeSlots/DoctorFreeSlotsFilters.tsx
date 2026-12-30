import React, { useState } from "react";
import { Armchair, Calendar, ChevronDown, ChevronUp, Clock, SlidersHorizontal, Sun, User } from "lucide-react";
import { dentalSpecialtySchema } from "@dental/shared";
import { DenteButton, DenteSegmented } from "../../ui";
import { specialtyLabels } from "../../../workspaceUiLabels";
import type { useDoctorFreeSlotsController } from "./useDoctorFreeSlotsController";

export interface DoctorFreeSlotsFiltersProps {
  ctrl: ReturnType<typeof useDoctorFreeSlotsController>;
}

export function DoctorFreeSlotsFilters({ ctrl }: DoctorFreeSlotsFiltersProps) {
  const {
    activeRangeLabel, setActiveRangeLabel, setStartDateOffsetDays, setCustomStartDateIso, setHorizonDays,
    selectedDoctorId, setSelectedDoctorId, staffDoctors, clinicChairs,
    selectedChairId, setSelectedChairId, selectedChair, durationMinutes, setDurationMinutes,
    timeOfDayFilter, setTimeOfDayFilter,
  } = ctrl;
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  return (
    <div className="border-b border-[var(--line)] bg-[var(--paper)] shrink-0">
      <div className="md:hidden px-4 py-2.5 flex items-center justify-between gap-2 bg-[var(--paper)]">
        <div className="min-w-0 flex-1 text-xs text-[var(--ink-muted)] leading-snug break-words">
          <span className="font-medium text-[var(--ink)]">{activeRangeLabel}</span>
          {" • "}
          <span>{selectedChair?.name || "Любое кресло"}</span>
          {" • "}
          <span>{durationMinutes} мин</span>
        </div>
        <DenteButton
          variant="secondary"
          size="sm"
          onClick={() => setMobileFiltersOpen((prev) => !prev)}
          aria-expanded={mobileFiltersOpen}
          data-testid="toggle-mobile-free-slots-filters"
          leftIcon={<SlidersHorizontal />}
          rightIcon={mobileFiltersOpen ? <ChevronUp /> : <ChevronDown />}
          className="shrink-0"
        >
          {mobileFiltersOpen ? "Скрыть" : "Фильтры"}
        </DenteButton>
      </div>

      <div
        className={`${
          mobileFiltersOpen ? "block border-t border-[var(--line)]" : "hidden md:block"
        } p-4 sm:p-5 space-y-3.5`}
      >
        <div className="space-y-1.5">
          <span className="text-xs font-semibold text-[var(--ink-muted)] flex items-center gap-1.5">
            <Calendar size={13} className="text-[var(--primary-text)]" />
            Диапазон поиска:
          </span>
          <div className="flex flex-wrap gap-1.5 pb-1">
            {[
              { label: "Сегодня", offset: 0, horizon: 1 },
              { label: "Завтра", offset: 1, horizon: 1 },
              { label: "Ближайшие 3 дня", offset: 0, horizon: 3 },
              { label: "На этой неделе", offset: 0, horizon: 7 },
              { label: "+ Через 14 дней", offset: 14, horizon: 7 },
              { label: "+ Через 1 месяц (30 дн.)", offset: 30, horizon: 7 },
            ].map((r) => (
              <DenteButton
                key={r.label}
                variant={activeRangeLabel === r.label ? "primary" : "secondary"}
                size="sm"
                onClick={() => {
                  setCustomStartDateIso(null);
                  setActiveRangeLabel(r.label);
                  setStartDateOffsetDays(r.offset);
                  setHorizonDays(r.horizon);
                }}
                data-testid={`quick-range-btn-${r.offset}-${r.horizon}`}
              >
                {r.label}
              </DenteButton>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="text-xs font-semibold text-[var(--ink-muted)] flex items-center gap-1.5">
            <User size={13} className="text-[var(--primary-text)]" />
            Врач:
          </span>
          <div className="flex flex-wrap gap-1.5 pb-1">
            <DenteButton
              variant={selectedDoctorId === "" ? "primary" : "secondary"}
              size="sm"
              onClick={() => setSelectedDoctorId("")}
              data-testid="filter-doc-any"
            >
              Любой врач клиники
            </DenteButton>
            {staffDoctors.map((doc) => {
              const firstSpec = doc.specialties?.[0];
              const parsed = firstSpec ? dentalSpecialtySchema.safeParse(firstSpec) : null;
              const specLabel = parsed?.success ? specialtyLabels[parsed.data] : firstSpec;
              return (
                <DenteButton
                  key={doc.id}
                  variant={selectedDoctorId === doc.id ? "primary" : "secondary"}
                  size="sm"
                  onClick={() => setSelectedDoctorId(doc.id)}
                  data-testid={`filter-doc-${doc.id}`}
                >
                  {doc.fullName}
                  {specLabel ? (
                    <span className={`ml-1 font-normal ${selectedDoctorId === doc.id ? "opacity-85" : "opacity-75"}`}>
                      ({specLabel})
                    </span>
                  ) : null}
                </DenteButton>
              );
            })}
          </div>
        </div>

        {clinicChairs.length > 1 && (
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-[var(--ink-muted)] flex items-center gap-1.5">
              <Armchair size={13} className="text-[var(--primary-text)]" />
              Установка / Кресло:
            </span>
            <div className="flex flex-wrap gap-1.5 pb-1">
              <DenteButton
                variant={selectedChairId === "" ? "primary" : "secondary"}
                size="sm"
                onClick={() => setSelectedChairId("")}
                data-testid="filter-chair-any"
              >
                Любое свободное кресло
              </DenteButton>
              {clinicChairs.map((chair) => (
                <DenteButton
                  key={chair.id}
                  variant={selectedChairId === chair.id ? "primary" : "secondary"}
                  size="sm"
                  className={selectedChairId === chair.id ? "dente-filter-chip active" : "dente-filter-chip"}
                  onClick={() => setSelectedChairId(chair.id)}
                  data-testid={`filter-chair-${chair.id}`}
                >
                  {chair.name}
                </DenteButton>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div className="space-y-1">
            <span className="text-xs font-semibold text-[var(--ink-muted)] flex items-center gap-1">
              <Clock size={13} className="text-[var(--primary-text)]" /> Длительность приёма:
            </span>
            <DenteSegmented
              size="sm"
              fullWidth
              value={String(durationMinutes)}
              onChange={(val) => setDurationMinutes(Number(val))}
              ariaLabel="Длительность приёма"
              options={[15, 30, 45, 60, 90, 120].map((dur) => ({
                value: String(dur),
                label: `${dur}м`,
                testId: `duration-chip-${dur}`,
              }))}
            />
          </div>

          <div className="space-y-1">
            <span className="text-xs font-semibold text-[var(--ink-muted)] flex items-center gap-1">
              <Sun size={13} className="text-[var(--primary-text)]" /> Время суток:
            </span>
            <DenteSegmented<"all" | "morning" | "day" | "evening">
              size="sm"
              fullWidth
              value={timeOfDayFilter}
              onChange={setTimeOfDayFilter}
              ariaLabel="Время суток"
              options={[
                { value: "all", label: "Все", testId: "tod-filter-all" },
                { value: "morning", label: "Утро", testId: "tod-filter-morning" },
                { value: "day", label: "День", testId: "tod-filter-day" },
                { value: "evening", label: "Вечер", testId: "tod-filter-evening" },
              ]}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
