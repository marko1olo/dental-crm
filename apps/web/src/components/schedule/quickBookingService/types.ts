import type { Appointment, Dashboard, DentalSpecialty, DayFreeSlots } from "@dental/shared";
import type React from "react";
import type {
  AppointmentTypePreset,
  DurationPreset,
  QuickBookingAppointmentType,
} from "../patientReliabilityScore";
import type {
  QuickBookingSlotConflictData,
  QuickBookingSlotInfo,
  QuickBookingStageService,
} from "../QuickBookingDrawerTypes";
import type { ChairDoctorShiftAssignment } from "../grid/gridTypes";

export type {
  AppointmentTypePreset,
  DurationPreset,
  QuickBookingAppointmentType,
  QuickBookingSlotConflictData,
  QuickBookingSlotInfo,
  QuickBookingStageService,
};

export interface QuickServicePreset {
  readonly id: string;
  readonly title: string;
  readonly specialty: DentalSpecialty | "general";
  readonly durationMinutes: number;
  readonly appointmentType: QuickBookingAppointmentType;
}

export interface QuickBookingDoctorOption {
  id: string;
  fullName: string;
  role?: string;
  specialties?: DentalSpecialty[];
}

export interface QuickBookingAssistantOption {
  id: string;
  fullName: string;
}

export interface QuickBookingChairOption {
  id: string;
  name: string;
}

export interface QuickBookingServiceSectionProps {
  appointmentType: QuickBookingAppointmentType;
  handleSelectAppointmentType: (type: QuickBookingAppointmentType) => void;
  startsAtLocal: string;
  setStartsAtLocal: (val: string) => void;
  durationMinutes: number;
  handleSelectDuration: (mins: number) => void;
  doctorUserId: string;
  setDoctorUserId: (id: string) => void;
  assistantUserId: string | null;
  setAssistantUserId: (id: string | null) => void;
  chairId: string;
  setChairId: (id: string) => void;
  status: Appointment["status"];
  setStatus: React.Dispatch<React.SetStateAction<Appointment["status"]>> | ((s: Appointment["status"]) => void);
  reason: string;
  setReason: (r: string) => void;
  teethInput?: string | undefined;
  setTeethInput?: ((t: string) => void) | undefined;
  comment: string;
  setComment: (c: string) => void;
  submitError: string | null;
  slotConflict: QuickBookingSlotConflictData | null;
  setSlotConflict: (c: QuickBookingSlotConflictData | null) => void;
  handleSubmitBooking: (
    e?: React.FormEvent,
    opts?: { overbookOverride?: boolean },
  ) => Promise<void>;
  doctors: Array<QuickBookingDoctorOption>;
  assistants: Array<QuickBookingAssistantOption>;
  chairs: Array<QuickBookingChairOption>;
  currentChair: QuickBookingChairOption | null;
  dutyDoc: { id: string; fullName: string } | null;
  dutyDoctorHours: string | null;
  isSoloClinic: boolean;
  selectedPatientName?: string | undefined;
  chairDoctorAssignments?: Record<string, ChairDoctorShiftAssignment> | undefined;
  dashboard?: Dashboard | null | undefined;
  initialSlot?: QuickBookingSlotInfo | null | undefined;
  sectionGroup?: "all" | "primary" | "details" | undefined;
}

export interface QuickPresetChipsBarProps {
  appointmentType: QuickBookingAppointmentType;
  handleSelectAppointmentType: (type: QuickBookingAppointmentType) => void;
  status: Appointment["status"];
  setStatus: React.Dispatch<React.SetStateAction<Appointment["status"]>> | ((s: Appointment["status"]) => void);
  reason: string;
  setReason: (r: string) => void;
  teethInput?: string | undefined;
  setTeethInput?: ((t: string) => void) | undefined;
  comment: string;
  setComment: (c: string) => void;
}

export interface SelectedServicesSummaryCardProps {
  initialSlot?: QuickBookingSlotInfo | null | undefined;
  startsAtLocal: string;
  setStartsAtLocal: (val: string) => void;
  durationMinutes: number;
  handleSelectDuration: (mins: number) => void;
  chairId: string;
  setChairId: (id: string) => void;
  doctorUserId: string;
  setDoctorUserId: (id: string) => void;
  chairDoctorAssignments?: Record<string, ChairDoctorShiftAssignment> | undefined;
  isSearchingSlots: boolean;
  setIsSearchingSlots: (searching: boolean) => void;
  freeSlotsList: DayFreeSlots[];
  handleFindFreeSlots: () => void;
}
