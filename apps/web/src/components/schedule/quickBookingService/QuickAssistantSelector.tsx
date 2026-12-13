import React from "react";
import { DenteSelect } from "../../ui";

export interface QuickAssistantSelectorProps {
  isSoloClinic: boolean;
  assistantUserId: string | null;
  setAssistantUserId: (id: string | null) => void;
  assistants: Array<{ id: string; fullName: string }>;
}

export function QuickAssistantSelector({
  isSoloClinic,
  assistantUserId,
  setAssistantUserId,
  assistants,
}: QuickAssistantSelectorProps) {
  if (isSoloClinic || !assistants || assistants.length === 0) return null;

  const options = [
    { value: "", label: "-- Без ассистента (соло-приём) --" },
    ...assistants.map((a) => ({ value: a.id, label: a.fullName })),
  ];

  return (
    <div className="sm:col-span-2">
      <DenteSelect
        label="Ассистент"
        value={assistantUserId || ""}
        onChange={(val) => setAssistantUserId(val || null)}
        options={options}
        testId="select-booking-assistant"
      />
    </div>
  );
}
