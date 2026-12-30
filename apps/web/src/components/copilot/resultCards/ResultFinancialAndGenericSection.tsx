import { kopecksToRubles, rublesToKopecks } from '@dental/shared';
import React from 'react';
import { CreditCard } from 'lucide-react';
import { isPlainRecord } from '../../../utils/typeGuards';
import { formatMoney } from '../useCopilotFormat';
import {
  CopilotCashboxInvoiceCard,
  type CopilotCashboxInvoiceData,
} from '../cards/CopilotCashboxInvoiceCard';

type Obj = Record<string, unknown>;

export function renderFinancialAndGenericSection(tool: string, obj: Obj, result: unknown): React.ReactNode {
  // Cashbox & 54-FZ Invoice Action Card
  if (
    tool.includes('invoice') ||
    tool.includes('cashbox') ||
    tool.includes('createinvoicedraft') ||
    obj.amountKopecks !== undefined ||
    obj.totalKopecks !== undefined ||
    obj.totalPriceKopecks !== undefined
  ) {
    const pickFiniteKopecks = (val: unknown): number | undefined => {
      if (typeof val === 'number' && Number.isFinite(val)) return Math.round(val);
      if (typeof val === 'string' && /^-?\d+$/.test(val.trim())) {
        const parsed = Number(val.trim());
        return Number.isFinite(parsed) ? Math.round(parsed) : undefined;
      }
      return undefined;
    };
    const resolvedKopecks =
      pickFiniteKopecks(obj.amountKopecks) ??
      pickFiniteKopecks(obj.totalKopecks) ??
      pickFiniteKopecks(obj.totalPriceKopecks) ??
      pickFiniteKopecks(obj.netAmountKopecks) ??
      pickFiniteKopecks(obj.balanceDueKopecks) ??
      (typeof obj.total_rub === 'number' && Number.isFinite(obj.total_rub)
        ? rublesToKopecks(obj.total_rub)
        : undefined);
    const rawItems = Array.isArray(obj.items)
      ? obj.items.filter(isPlainRecord).map((it) => ({
          name: String(it.name || it.procedureName || 'Стоматологическая процедура'),
          tooth: typeof it.tooth === 'number' ? it.tooth : undefined,
          priceRub: Number(
            it.priceRub || (typeof it.priceKopecks === 'number' ? Math.round(kopecksToRubles(it.priceKopecks)) : 0)
          ),
        }))
      : [];
    if (resolvedKopecks === undefined && rawItems.length === 0) {
      return null;
    }

    const invoiceData: CopilotCashboxInvoiceData = {
      patientId: typeof obj.patientId === 'string' ? obj.patientId : undefined,
      patientName: typeof obj.patientName === 'string' ? obj.patientName : undefined,
      invoiceNumber: typeof obj.invoiceNumber === 'string' ? obj.invoiceNumber : undefined,
      items: rawItems,
      totalKopecks: resolvedKopecks ?? 0,
      doctorDiscountPercent:
        typeof obj.doctorDiscountPercent === 'number'
          ? obj.doctorDiscountPercent
          : undefined,
      isFiscalized: Boolean(obj.isFiscalized || obj.paid),
    };
    return <CopilotCashboxInvoiceCard data={invoiceData} />;
  }
  // Financial summary
  if (tool.includes('revenue') || tool.includes('debt') || tool.includes('finance') || typeof obj.total_rub === 'number' || typeof obj.total === 'number') {
    const total = typeof obj.total_rub === 'number' ? obj.total_rub : typeof obj.total === 'number' ? obj.total : null;
    return (
      <div className="p-3 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] space-y-1 text-xs shadow-sm">
        <div className="font-bold text-[var(--ink)] flex items-center gap-1.5">
          <CreditCard className="w-3.5 h-3.5 text-[var(--teal-text)]" />
          <span>Финансовый отчёт</span>
        </div>
        {total !== null && (
          <div className="text-sm font-extrabold text-[var(--teal-text)] tabular-nums">{formatMoney(total)}</div>
        )}
        {typeof obj.summary === 'string' && <div className="text-[var(--muted)]">{obj.summary}</div>}
      </div>
    );
  }

  // Generic structured KV
  const rows: { label: string; value: string }[] = [];
  const currency = typeof obj.currency === 'string' ? obj.currency : 'RUB';
  const moneyPattern = /total|collected|invoiced|net|refunded|amount|balance|cost|price/i;

  for (const [key, value] of Object.entries(obj)) {
    if (value === null || value === undefined) {
      continue;
    }
    let display = "";
    if (Array.isArray(value)) {
      display = value.map((item) => (typeof item === "object" && item !== null ? Object.entries(item).map(([k, v]) => `${k}: ${v}`).join(", ") : String(item))).join(", ");
    } else if (typeof value === "object") {
      display = Object.entries(value).map(([k, v]) => `${k}: ${v}`).join("; ");
    } else {
      display = String(value);
      if (typeof value === "number" && moneyPattern.test(key)) {
        display = formatMoney(value, currency);
      }
    }
    rows.push({ label: key.replace(/_/g, " "), value: display });
  }

  if (rows.length > 0) {
    return (
      <div className="rounded-lg border border-[var(--line)] bg-[var(--paper-strong)] p-3 text-xs shadow-sm">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          {rows.map((r) => (
            <React.Fragment key={r.label}>
              <dt className="text-[var(--muted)] capitalize font-medium">{r.label}:</dt>
              <dd className="text-right font-semibold text-[var(--ink)] tabular-nums">{r.value}</dd>
            </React.Fragment>
          ))}
        </dl>
      </div>
    );
  }

  // Fallback human view
  const entries = isPlainRecord(result) ? Object.entries(result) : [];
  if (entries.length > 0) {
    return (
      <div className="rounded-lg border border-[var(--line)] bg-[var(--paper-strong)] p-3 text-xs shadow-sm space-y-1.5">
        {entries.map(([k, v]) => (
          <div key={k} className="flex items-start justify-between gap-2 text-xs">
            <span className="text-[var(--muted)] font-medium capitalize">{k.replace(/_/g, " ")}:</span>
            <span className="text-[var(--ink)] font-semibold text-right">
              {Array.isArray(v)
                ? v.join(", ")
                : typeof v === "object" && v !== null
                ? Object.entries(v).map(([subK, subV]) => `${subK}: ${subV}`).join("; ")
                : String(v ?? "—")}
            </span>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="p-2.5 rounded-md bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--ink)]">
      {String(result ?? "Действие выполнено успешно")}
    </div>
  );
}
