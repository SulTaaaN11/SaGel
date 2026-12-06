import type { SlotKind, StaffRole } from '@/lib/database.types';

export const SULTEX_DAILY_LIMIT = 7;
export const SULTEX_MAX_MESSAGE_LENGTH = 500;

export type SulTeXSlotCard = {
  id: string;
  kind: SlotKind;
  subjectName: string;
  staffName: string;
  staffRole: StaffRole;
  dayIndex: number;
  dayName: string;
  periodBlockLabel: string;
  timeRange: string;
  room: string;
  groupName: string;
  sectionNumber: number | null;
  badge?: string;
  isNearest?: boolean;
  isLiveNow?: boolean;
  isEnrolled?: boolean;
  isOpen?: boolean;
};

export type SulTeXQuotaState = {
  used: number;
  remaining: number;
  limit: number;
  cairoDate: string;
  exhausted: boolean;
};

export type SulTeXContextBar = {
  cairoDate: string;
  cairoDayLabel: string;
  cairoTimeLabel: string;
  isHoliday: boolean;
  authenticated: boolean;
  studentFirstName?: string;
  groupName?: string;
  sectionNumber?: number | null;
};

export type SulTeXStatusPayload = {
  ok: true;
  authenticated: boolean;
  context: SulTeXContextBar;
  quota: SulTeXQuotaState | null;
  suggestions: string[];
};

export type SulTeXChatPayload = {
  ok: true;
  authenticated: boolean;
  language: 'ar' | 'en';
  reply: string;
  cards: SulTeXSlotCard[];
  suggestions: string[];
  quota: SulTeXQuotaState | null;
  context: SulTeXContextBar;
};
