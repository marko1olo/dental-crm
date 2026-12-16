import React from "react";
import { RefreshCw, WifiOff } from "lucide-react";
import { EmptyState } from "../../EmptyState";
import { DenteButton } from "../../ui";

export interface ScheduleDisconnectedStateProps {
  onRetry: () => void;
}

export function ScheduleDisconnectedState({ onRetry }: ScheduleDisconnectedStateProps) {
  return (
    <div
      className="panel schedule-panel min-w-0 max-w-full overflow-hidden"
      id="schedule"
      data-testid="schedule-view-disconnected-state"
    >
      <div className="panel-heading flex flex-wrap items-center justify-between gap-3 min-w-0">
        <h2 className="truncate min-w-0">Расписание приемов</h2>
        <span className="status-pill status-needs_review">нет связи</span>
      </div>
      <div className="p-8 sm:p-12 flex items-center justify-center min-h-[420px]">
        <EmptyState
          icon={
            <WifiOff className="w-8 h-8 text-[var(--bad-fg,var(--danger))]" />
          }
          title="Нет связи с сервером"
          description="Не удалось подключиться к серверу клиники. Расписание приемов временно недоступно. Проверьте подключение к сети и повторите попытку."
          action={
            <DenteButton
              type="button"
              variant="primary"
              size="lg"
              onClick={onRetry}
              className="px-6 font-bold shadow-md active:scale-95"
              data-testid="btn-retry-schedule-connection"
              leftIcon={<RefreshCw className="h-4 w-4" />}
            >
              Повторить подключение
            </DenteButton>
          }
        />
      </div>
    </div>
  );
}
