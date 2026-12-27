import React from "react";
import { Sparkles } from "lucide-react";
import type { ChairsideThoughtStep } from "./chairsideTypes";

export interface ChairsideThoughtStreamProps {
  thoughts: ChairsideThoughtStep[];
  isExecutingAgent: boolean;
}

export const ChairsideThoughtStream: React.FC<ChairsideThoughtStreamProps> = ({
  thoughts,
  isExecutingAgent,
}) => {
  if (thoughts.length === 0 && !isExecutingAgent) {
    return (
      <div
        className="chairside-thought-stream shrink-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 px-2.5 py-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs leading-snug"
        data-testid="chairside-thought-stream"
      >
        <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ink)] shrink-0">
          <Sparkles size={13} className="text-[var(--primary-text,var(--primary))] shrink-0" />
          <span>Ассистент</span>
        </span>
        <span className="text-[var(--muted)] min-w-0 break-words">Назовите жалобы или выберите подсказку</span>
      </div>
    );
  }

  return (
    <div className="chairside-thought-stream shrink-0 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] p-2.5" data-testid="chairside-thought-stream">
      <div className="flex items-center justify-between text-xs font-medium text-[var(--ink)] mb-1.5">
        <span className="flex items-center gap-1.5">
          <Sparkles size={13} className="text-[var(--primary-text,var(--primary))] shrink-0" /> Ассистент
        </span>
        {isExecutingAgent ? (
          <span className="text-xs text-[var(--ok-fg,var(--primary-text))] bg-[var(--teal-soft)] px-1.5 py-0.5 rounded font-medium inline-flex items-center gap-1 animate-pulse">
            <span>Думаю</span>
          </span>
        ) : (
          <span className="text-xs text-[var(--ok-fg,var(--primary-text))] bg-[var(--teal-soft)] px-1.5 py-0.5 rounded font-medium">
            готово
          </span>
        )}
      </div>
      {thoughts.length > 0 ? (
        <ol className="chairside-thought-steps space-y-1 text-xs text-[var(--ink)]">
          {thoughts.map((s) => (
            <li key={s.id}>
              {s.title.replace(/^\d+\.\s*/, "")}
              {s.detail ? <span className="text-[var(--muted)]"> — {s.detail}</span> : null}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-xs text-[var(--primary-text,var(--primary))] font-medium m-0 animate-pulse">
          Формирую клинический протокол и расчёт сметы
        </p>
      )}
    </div>
  );
};
