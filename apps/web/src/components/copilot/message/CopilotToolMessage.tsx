/**
 * @file CopilotToolMessage.tsx
 * @description Agentic Tool Execution Card with Two-Phase Guard & Contiguous Diff (Mandate 8b <= 200 lines).
 */

import React, { useState } from 'react';
import {
  Loader2, CheckCircle2, XCircle, AlertCircle, ChevronDown,
  Activity, FileText, Receipt, Calendar, Camera, Wrench, Check, X, Zap
} from 'lucide-react';
import { formatCurrency, formatKopecksCompactSpacedRu } from '@dental/shared';
import { parseStrictKopecksBigInt } from '../../../utils/strictNumberParsing.js';
import type { CopilotUiMessage, SelectIdHandler, BookSlotHandler, ConfirmHandler } from '../copilotTypes';
import { CopilotResultCard } from '../CopilotResultCard';
import { resolveActionDiff } from '../actionConfirm/actionConfirmDiff';
import { DenteButton } from '../../ui/index.js';

export interface CopilotToolMessageProps {
  message: Extract<CopilotUiMessage, { kind: 'tool' }>;
  onSelectPatient?: SelectIdHandler | undefined;
  onSelectAppointment?: SelectIdHandler | undefined;
  onBookSlot?: BookSlotHandler | undefined;
  onConfirm?: ConfirmHandler | undefined;
}

function resolveToolMeta(toolName: string, args?: Record<string, unknown>) {
  const lower = toolName.toLowerCase();
  let Icon = Wrench;
  let cleanName = toolName.replace(/Tool$/, '').split('.').pop() || toolName;
  let paramHint = '';

  if (lower.includes('tooth') || lower.includes('odontogram')) {
    Icon = Activity;
    cleanName = 'updateToothStatusTool';
    if (args?.tooth) paramHint = `Зуб ${args.tooth}`;
  } else if (lower.includes('soap') || lower.includes('diary') || lower.includes('protocol')) {
    Icon = FileText;
    cleanName = 'generateClinicalProtocolEntryTool';
    if (args?.tooth) paramHint = `Зуб ${args.tooth}`;
  } else if (lower.includes('invoice') || lower.includes('billing') || lower.includes('estimate')) {
    Icon = Receipt;
    cleanName = 'createInvoiceDraftTool';
    if (args?.amountKopecks !== undefined && args?.amountKopecks !== null) {
      const rawKop = args.amountKopecks;
      const parsedKop =
        typeof rawKop === 'bigint' || typeof rawKop === 'number' || typeof rawKop === 'string'
          ? parseStrictKopecksBigInt(rawKop)
          : null;
      if (parsedKop !== null && parsedKop !== 0n) paramHint = formatKopecksCompactSpacedRu(parsedKop).replace(/\u00A0/g, ' ');
    } else if (args?.amount_rub !== undefined && args?.amount_rub !== null) {
      const rawRub = Number(args.amount_rub);
      if (Number.isFinite(rawRub) && rawRub !== 0) paramHint = formatCurrency(rawRub).replace(/\u00A0/g, ' ');
    }
  } else if (lower.includes('appointment') || lower.includes('slot') || lower.includes('agenda')) {
    Icon = Calendar;
    cleanName = 'createAppointmentTool';
    if (args?.date) paramHint = String(args.date);
  } else if (lower.includes('capture') || lower.includes('screen') || lower.includes('visio') || lower.includes('dicom')) {
    Icon = Camera;
    cleanName = 'captureWorkstationScreenTool';
    if (args?.targetApp) paramHint = String(args.targetApp);
  }

  const title = `Вызов: ${cleanName}${paramHint ? ` (${paramHint})` : ''}`;
  return { Icon, title };
}

export const CopilotToolMessage: React.FC<CopilotToolMessageProps> = ({
  message,
  onSelectPatient,
  onSelectAppointment,
  onBookSlot,
  onConfirm,
}) => {
  const [showArgs, setShowArgs] = useState(false);
  const [showResult, setShowResult] = useState(true);
  const isRunning = message.status === 'running';
  const isDone = message.status === 'done';
  const isConfirmation = message.status === 'confirmation_required';
  const isError = message.status === 'failed' || message.status === 'error';
  const hasCard = Boolean(isDone && message.result !== undefined && message.result !== null);
  const hasArgs = Boolean(message.args && Object.keys(message.args).length > 0);

  const { Icon, title } = resolveToolMeta(message.name, message.args);
  const durationText = message.durationMs
    ? message.durationMs < 1000 ? `${message.durationMs}мс` : `${(message.durationMs / 1000).toFixed(1)}с`
    : null;

  const clinicalDiff = resolveActionDiff(message.name, message.args ?? {}, title);
  const diffFrom = clinicalDiff?.from ?? 'Текущее состояние';
  const diffTo = clinicalDiff?.to ?? 'Применение изменений';
  const diffTarget = clinicalDiff?.target ?? title;
  const displayFrom = diffTarget && !diffFrom.includes(diffTarget) ? `${diffTarget}: ${diffFrom}` : diffFrom;
  const displayTo = diffTarget && !diffTo.includes(diffTarget) ? `${diffTarget}: ${diffTo}` : diffTo;

  return (
    <div className="copilot-tool-box my-2 p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-sm text-xs">
      {/* Шапка карточки инструмента */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-6 h-6 rounded-lg bg-[var(--teal-soft)] border border-[var(--teal)]/25 flex items-center justify-center text-[var(--teal-text)] shrink-0">
            <Icon size={13} />
          </div>
          <span className="font-semibold text-[var(--ink)] truncate" title={title}>{title}</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isRunning && (
            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[var(--teal-soft)] text-[var(--teal-text)] border border-[var(--teal)]/25 flex items-center gap-1">
              <Loader2 size={11} className="animate-spin" />
              <span>Выполняется...</span>
            </span>
          )}
          {isDone && (
            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[var(--success-soft)] text-[var(--success)] border border-[var(--success)]/25 flex items-center gap-1">
              <CheckCircle2 size={11} />
              <span>{`Готово ${durationText ? `(${durationText})` : ''}`}</span>
            </span>
          )}
          {isError && (
            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[var(--danger-soft)] text-[var(--danger)] border border-[var(--danger)]/25 flex items-center gap-1">
              <XCircle size={11} />
              <span>Ошибка</span>
            </span>
          )}
          {isConfirmation && (
            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[var(--warn-soft)] text-[var(--warn)] border border-[var(--warn)]/25 flex items-center gap-1">
              <AlertCircle size={11} />
              <span>Требуется подтверждение</span>
            </span>
          )}
        </div>
      </div>

      {/* Ошибка при исполнении */}
      {isError && message.error && (
        <div className="mt-2 p-2 rounded bg-[var(--danger-soft)] border border-[var(--danger)]/25 text-[var(--danger)] font-mono text-[11px]">
          {message.error}
        </div>
      )}

      {/* Двухфазный визуальный дифф изменений (Two-Phase Contiguous Diff) */}
      {isConfirmation && (
        <div className="mt-2.5 pt-2 border-t border-[var(--line)] space-y-2">
          {diffTarget && (
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--ink)]">
              <Zap size={12} className="text-[var(--primary-text)]" />
              <span>{diffTarget}</span>
              {clinicalDiff?.badge && (
                <span className="ml-auto text-[10px] px-1.5 py-0.5 rounded-full bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)]">
                  {clinicalDiff.badge}
                </span>
              )}
            </div>
          )}
          <div className="copilot-contiguous-diff p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] font-mono text-[11px] space-y-1">
            <div className="diff-line diff-del flex items-center gap-1.5 text-[var(--danger)] bg-[var(--danger-soft)] px-2 py-1 rounded">
              <span className="font-bold select-none">-</span>
              <span className="line-through opacity-85">{displayFrom}</span>
            </div>
            <div className="diff-line diff-add flex items-center gap-1.5 text-[var(--success)] bg-[var(--success-soft)] px-2 py-1 rounded font-medium">
              <span className="font-bold select-none">+</span>
              <span>{displayTo}</span>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <DenteButton
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onConfirm?.(message.callId, 'reject')}
              className="text-[var(--muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)]"
              leftIcon={<X size={13} />}
            >
              Отклонить
            </DenteButton>
            <DenteButton
              type="button"
              variant="primary"
              size="sm"
              onClick={() => onConfirm?.(message.callId, 'confirm', message.args)}
              leftIcon={<Check size={13} />}
            >
              Применить в карту
            </DenteButton>
          </div>
        </div>
      )}

      {/* Сворачиваемые аргументы вызова (JSON / параметры) */}
      {hasArgs && (
        <div className="mt-2 pt-1.5 border-t border-[var(--line)]">
          <DenteButton
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowArgs(!showArgs)}
            className="h-auto min-h-0 px-0 text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)]"
            rightIcon={<ChevronDown size={11} className={`transition-transform duration-200 ${showArgs ? 'rotate-180' : ''}`} />}
          >
            Параметры ({Object.keys(message.args || {}).length})
          </DenteButton>
          {showArgs && (
            <pre className="mt-1.5 p-2 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-xs font-mono text-[var(--muted)] overflow-x-auto whitespace-pre-wrap">
              {JSON.stringify(message.args, null, 2)}
            </pre>
          )}
        </div>
      )}

      {/* Результат исполнения */}
      {hasCard && (
        <div className="mt-2 pt-1.5 border-t border-[var(--line)]">
          <DenteButton
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowResult(!showResult)}
            className="h-auto min-h-0 px-0 text-xs font-medium text-[var(--primary-text)] hover:underline mb-1"
            rightIcon={<ChevronDown size={11} className={`transition-transform duration-200 ${showResult ? 'rotate-180' : ''}`} />}
          >
            {showResult ? 'Скрыть карточку результата' : 'Показать карточку результата'}
          </DenteButton>
          {showResult && (
            <CopilotResultCard
              toolName={message.name}
              result={message.result}
              onSelectPatient={onSelectPatient}
              onSelectAppointment={onSelectAppointment}
              onBookSlot={onBookSlot}
            />
          )}
        </div>
      )}
    </div>
  );
};
