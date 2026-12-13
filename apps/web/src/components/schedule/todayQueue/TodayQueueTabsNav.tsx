import React from "react";
import { Activity, CalendarDays, CheckCircle2, Clock, CreditCard } from "lucide-react";
import { PATIENT_SHIFT_QUEUE_TABS_META, type PatientShiftQueueTab } from "@dental/shared";
import { DenteSegmented } from "../../ui";

export function TodayQueueTabsNav({
  activeTab,
  setActiveTab,
  counts,
}: {
  activeTab: PatientShiftQueueTab;
  setActiveTab: (tab: PatientShiftQueueTab) => void;
  counts: Record<PatientShiftQueueTab, number>;
}) {
  const tabs: PatientShiftQueueTab[] = ["all", "waiting", "in_chair", "checkout", "completed"];

  return (
    <DenteSegmented<PatientShiftQueueTab>
      size="sm"
      value={activeTab}
      onChange={setActiveTab}
      ariaLabel="Вкладки очереди смены"
      options={tabs.map((tab) => {
        const meta = PATIENT_SHIFT_QUEUE_TABS_META[tab];
        return {
          value: tab,
          label: meta.shortLabelRu,
          count: counts[tab],
          testId: `queue-tab-${tab}`,
          icon:
            tab === "all" ? (
              <CalendarDays className="w-3.5 h-3.5" />
            ) : tab === "waiting" ? (
              <Clock className="w-3.5 h-3.5" />
            ) : tab === "in_chair" ? (
              <Activity className="w-3.5 h-3.5" />
            ) : tab === "checkout" ? (
              <CreditCard className="w-3.5 h-3.5" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            ),
        };
      })}
    />
  );
}
