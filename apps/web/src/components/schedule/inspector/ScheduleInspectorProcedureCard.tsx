import React from "react";
import { Stethoscope } from "lucide-react";
import { DentalToothIcon } from "../DentalToothIcon";

export interface ScheduleInspectorProcedureCardProps {
  procedureLabel: string;
  cleanComment?: string;
  teethList: (string | number)[];
}

export const ScheduleInspectorProcedureCard: React.FC<ScheduleInspectorProcedureCardProps> = ({
  procedureLabel,
  cleanComment,
  teethList,
}) => {
  const hasTeeth = teethList.length > 0;
  const hasAnyInfo = Boolean(procedureLabel || cleanComment || hasTeeth);
  return (
    <div className="p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/40 flex flex-col gap-1.5">
      <div className="flex items-start gap-1.5">
        {hasTeeth ? (
          <DentalToothIcon size={14} className="text-[var(--primary-text)] shrink-0 mt-0.5" />
        ) : (
          <Stethoscope size={14} className="text-[var(--primary-text)] shrink-0 mt-0.5" />
        )}
        <div className="flex flex-col min-w-0 flex-1">
          {procedureLabel ? (
            <span className="font-bold text-[12px] text-[var(--ink)] leading-snug">
              {procedureLabel}
            </span>
          ) : !hasAnyInfo ? (
            <span className="font-medium text-[12px] text-[var(--muted)] leading-snug">
              Причина не указана
            </span>
          ) : null}
          {cleanComment && (
            <p className="text-[11px] text-[var(--muted)] mt-1 whitespace-pre-wrap leading-relaxed">
              {cleanComment}
            </p>
          )}
        </div>
      </div>

      {hasTeeth && (
        <div className={`flex items-center gap-1 flex-wrap ${procedureLabel || cleanComment ? "pt-1 border-t border-[var(--line)]" : ""}`}>
          <span className="text-[11px] text-[var(--muted)] font-medium">
            {teethList.length === 1 && !/[–—-]/.test(String(teethList[0] ?? "")) ? "Зуб FDI:" : "Зубы FDI:"}
          </span>
          {teethList.map((t) => (
            <span
              key={t}
              className="px-1.5 py-0.2 rounded text-[11px] font-bold bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)]"
            >
              {t}
            </span>
          ))}
        </div>
      )}
    </div>
  );
};
