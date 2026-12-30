import React from "react";
import { CheckCircle2, CreditCard, DoorOpen, RotateCcw, UserCheck, UserX, XCircle } from "lucide-react";
import type { PatientQueueAction, PatientQueueItem } from "@dental/shared";
import { DenteButton } from "../../ui";

export interface TodayQueueItemActionButtonsProps {
  item: PatientQueueItem;
  inFlightActionId: string | null;
  onOpenVisit?: ((appointmentId: string) => void) | undefined;
  onOpenPayment?: ((appointmentId: string) => void) | undefined;
  handleActionClick: (item: PatientQueueItem, action: PatientQueueAction) => Promise<void>;
}

export function TodayQueueItemActionButtons({
  item,
  inFlightActionId,
  onOpenVisit,
  onOpenPayment,
  handleActionClick,
}: TodayQueueItemActionButtonsProps) {
  const isPrimaryBusy = inFlightActionId === `${item.id}-${item.primaryAction?.actionId}`;

  return (
    <div className="flex items-center gap-1.5 shrink-0">
      {onOpenVisit && (
        <DenteButton
          variant="secondary"
          size="sm"
          onClick={() => onOpenVisit(item.id)}
          title="Открыть медицинскую карту / дневник визита"
        >
          Приём
        </DenteButton>
      )}

      {onOpenPayment && item.operationalStatus === "ready_for_checkout" && (
        <DenteButton
          variant="secondary"
          size="sm"
          onClick={() => onOpenPayment(item.id)}
          className="border-[var(--warning-line)] bg-[var(--warning-soft)] text-[var(--warning-ink)]"
          title="Оформить оплату"
          leftIcon={<CreditCard />}
        >
          Касса
        </DenteButton>
      )}

      {item.primaryAction ? (
        <DenteButton
          variant="secondary"
          size="sm"
          loading={isPrimaryBusy}
          data-testid={`queue-primary-action-${item.id}`}
          onClick={() => {
            if (isPrimaryBusy || !item.primaryAction) return;
            handleActionClick(item, item.primaryAction);
          }}
          className={
            item.primaryAction.buttonVariant === "primary"
              ? "border-[var(--primary)]/40 bg-[var(--primary-soft)] text-[var(--primary-text)]"
              : item.primaryAction.buttonVariant === "success"
                ? "border-[var(--success-line)] bg-[var(--success-soft)] text-[var(--success-ink)]"
                : item.primaryAction.buttonVariant === "warning"
                  ? "border-[var(--warning-line)] bg-[var(--warning-soft)] text-[var(--warning-ink)]"
                  : ""
          }
          title={item.primaryAction.descriptionRu}
          leftIcon={
            item.primaryAction.iconName === "UserCheck" ? (
              <UserCheck />
            ) : item.primaryAction.iconName === "DoorOpen" ? (
              <DoorOpen />
            ) : item.primaryAction.iconName === "CreditCard" ? (
              <CreditCard />
            ) : item.primaryAction.iconName === "CheckCircle2" ? (
              <CheckCircle2 />
            ) : item.primaryAction.iconName === "RotateCcw" ? (
              <RotateCcw />
            ) : undefined
          }
        >
          {item.primaryAction.labelRu}
        </DenteButton>
      ) : null}

      {item.secondaryActions.length > 0 &&
        item.secondaryActions.slice(0, 1).map((secAction) => (
          <DenteButton
            key={secAction.actionId}
            variant="ghost"
            size="sm"
            data-testid={`queue-secondary-action-${item.id}-${secAction.actionId}`}
            onClick={() => handleActionClick(item, secAction)}
            title={secAction.labelRu}
            leftIcon={
              secAction.iconName === "RotateCcw" ? (
                <RotateCcw />
              ) : secAction.iconName === "UserX" ? (
                <UserX />
              ) : secAction.iconName === "XCircle" ? (
                <XCircle />
              ) : secAction.iconName === "CheckCircle2" ? (
                <CheckCircle2 />
              ) : undefined
            }
          >
            {secAction.labelRu}
          </DenteButton>
        ))}
    </div>
  );
}
