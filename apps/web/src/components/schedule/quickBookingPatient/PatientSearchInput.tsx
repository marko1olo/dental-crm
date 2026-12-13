import { Search } from "lucide-react";
import React from "react";
import type { Patient } from "@dental/shared";
import { DenteInput } from "../../ui";

export interface PatientSearchInputProps {
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  isTypeaheadOpen: boolean;
  setIsTypeaheadOpen: (open: boolean) => void;
  highlightedIndex: number;
  setHighlightedIndex: React.Dispatch<React.SetStateAction<number>>;
  searchResults: Array<{ patient: Patient; isFuzzy?: boolean | undefined; suggestedName?: string | undefined }>;
  selectPatient: (p: Patient) => void;
}

export function PatientSearchInput({
  searchInputRef,
  searchQuery,
  setSearchQuery,
  isTypeaheadOpen,
  setIsTypeaheadOpen,
  highlightedIndex,
  setHighlightedIndex,
  searchResults,
  selectPatient,
}: PatientSearchInputProps) {
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev < searchResults.length - 1 ? prev + 1 : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev > 0 ? prev - 1 : searchResults.length - 1));
    } else if (e.key === "Enter" && searchResults[highlightedIndex]) {
      e.preventDefault();
      const picked = searchResults[highlightedIndex]?.patient;
      if (picked) selectPatient(picked);
    } else if (e.key === "Escape") {
      setIsTypeaheadOpen(false);
    }
  };

  return (
    <DenteInput
      ref={searchInputRef}
      type="text"
      leftIcon={<Search className="w-4 h-4" />}
      data-testid="quick-booking-patient-search-input"
      data-legacy-testid="select-appointment-patient"
      value={searchQuery}
      placeholder="ФИО, телефон или дата рождения"
      onChange={(e) => {
        setSearchQuery(e.target.value);
        setIsTypeaheadOpen(true);
        setHighlightedIndex(0);
      }}
      onFocus={() => setIsTypeaheadOpen(true)}
      onKeyDown={handleKeyDown}
      onClear={
        searchQuery
          ? () => {
              setSearchQuery("");
              setIsTypeaheadOpen(false);
            }
          : undefined
      }
      aria-autocomplete="list"
      aria-expanded={isTypeaheadOpen}
    />
  );
}
