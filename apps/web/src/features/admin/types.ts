export type Count = { key: string; count: number };
export interface TrafficDay {
  day: string;
  visitors: number;
  views: number;
  requests: number;
  refused: number;
  limited: number;
  failed: number;
  /** Failures at the AI providers of learners who use their own key. */
  provider: number;
  questions: number;
  ownKey: number;
  inputTokens: number;
  outputTokens: number;
}
export interface TrafficReport {
  activeNow: number;
  totals: { visitors: number; views: number; requests: number; bytes: number };
  days: TrafficDay[];
  views: Count[];
  from: Count[];
  devices: Count[];
  languages: Count[];
  requests: Count[];
  nori: Count[];
  providers: Count[];
}
export interface Numbers {
  googleSignIns: number;
  passwordSignIns: number;
  totalUsers: number;
  newUsers: number;
  recentUsers: number;
  totalQuestions: number;
  pendingImportsCount: number;
  siteLabs: number;
  learnerLabs: number;
  examAttemptsCount: number;
  avgExamScaledScore: number;
}
export interface Settings {
  values: Record<string, string>;
  aiKey: boolean;
  serviceAccount: string | null;
}
export interface Integrations {
  google: boolean;
  callback: string;
  error?: string;
  books: number;
}
export type Row = { key: string; values: number[] };
export interface GoogleReport {
  error: string | null;
  tables: Record<string, Row[]>;
}
export interface Change {
  kind: string;
  key: string;
  hidden: boolean;
  titleVi: string;
  titleEn: string;
}
export interface AuditEvent {
  id: string;
  createdAtUtc: string;
  actorEmail: string;
  action: string;
  summary: string;
}
