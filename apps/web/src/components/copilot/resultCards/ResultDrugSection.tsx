import type React from 'react';

type Obj = Record<string, unknown>;

export function renderDrugSection(_tool: string, _obj: Obj, _result: unknown): React.ReactNode | null {
  // DDI/allergy simulator cards were purged under Mandates 8y/8ba (0px noise).
  return null;
}
