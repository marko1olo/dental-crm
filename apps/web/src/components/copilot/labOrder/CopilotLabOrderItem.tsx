import React from 'react';
import { Package, Clock, Sparkles } from 'lucide-react';
import type { LabOrderItem, SelectIdHandler } from '../copilotTypes';
import { formatDateTime } from '../useCopilotFormat';
import { LAB_STATUS_MAP } from './labOrderStatusMap';
import { DenteButton } from '../../ui/index.js';

export interface CopilotLabOrderItemProps {
  order: LabOrderItem;
  index: number;
  onSelectOrder?: SelectIdHandler;
}

export const CopilotLabOrderItem: React.FC<CopilotLabOrderItemProps> = ({ order, index, onSelectOrder }) => {
  const orderId = order.id || order.order_id || order.order_number || `lab-${index + 1}`;
  const prosthesis = order.prosthesis_kind || order.prosthesis_type || order.kind || 'Ортопедическая конструкция';
  const shade = order.vita_shade || order.shade;
  const statusKey = (order.status || 'in_production').toLowerCase();
  const statusConfig = LAB_STATUS_MAP[statusKey] || {
    label: order.status || 'В работе',
    bg: 'var(--paper-soft)',
    fg: 'var(--muted)',
    icon: <Package className="w-3 h-3 text-current shrink-0" />,
  };
  const etaText = order.eta || order.delivery_date ? formatDateTime(String(order.eta || order.delivery_date)) : null;
  const teethText = order.teeth ? order.teeth.join(', ') : order.tooth_number || order.tooth;

  return (
    <div className="p-3 rounded-lg border border-[var(--line)] bg-[var(--paper-strong)] hover:border-[var(--primary)] transition-all shadow-sm space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-[var(--primary-text)] bg-[var(--primary-soft)] px-1.5 py-0.5 rounded border border-[var(--primary)]/25">
              № {orderId}
            </span>
            <span className="font-semibold text-xs text-[var(--ink)] truncate">{prosthesis}</span>
          </div>
          {order.patient_name && <p className="text-xs text-[var(--muted)] mt-0.5">Пациент: {order.patient_name}</p>}
        </div>

        {shade && (
          <span
            className="px-2 py-0.5 text-xs font-bold rounded-md bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)] shrink-0 shadow-xs flex items-center gap-1"
            title={`VITA расцветка: ${shade}`}
          >
            <Sparkles className="w-3 h-3 text-current shrink-0" aria-hidden="true" />
            <span>{`VITA ${shade}`}</span>
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[var(--line)] text-xs">
        <span
          className="px-2 py-0.5 rounded-full font-medium flex items-center gap-1.5"
          style={{ backgroundColor: statusConfig.bg, color: statusConfig.fg }}
        >
          {statusConfig.icon}
          <span>{statusConfig.label}</span>
        </span>

        {teethText && (
          <span className="text-[var(--muted)] bg-[var(--paper-soft)] px-1.5 py-0.5 rounded border border-[var(--line)]">
            Зуб: <strong className="text-[var(--ink)]">{teethText}</strong>
          </span>
        )}

        {etaText && (
          <span className="text-[var(--muted)] ml-auto flex items-center gap-1">
            <Clock className="w-3 h-3 text-[var(--primary-text)] shrink-0" />
            <span>Готовность: <strong className="text-[var(--ink)]">{etaText}</strong></span>
          </span>
        )}
      </div>

      {order.lab_name && (
        <div className="text-xs text-[var(--muted)] truncate">
          Лаборатория: <span className="text-[var(--ink)] font-medium">{order.lab_name}</span>
        </div>
      )}

      {onSelectOrder && (
        <DenteButton
          variant="secondary"
          size="sm"
          fullWidth
          onClick={() => onSelectOrder(orderId)}
          className="mt-1"
        >
          Открыть наряд в ортопедии
        </DenteButton>
      )}
    </div>
  );
};
