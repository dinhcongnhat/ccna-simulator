import Dexie, { type Table } from 'dexie';
import type { LabSnapshotV1 } from '@ccna-sim/contracts';
import type { UserLabActivity, UserLabDetail, UserLabVersion } from '../services/apiClient';

export interface SavedLabDraft {
  sessionId: string;
  title: string;
  updatedAt: number;
  revision: number;
  snapshotJson: string;
}

export interface LessonProgressRecord {
  lessonId: string;
  completed: boolean;
  bookmarked: boolean;
  quizScore?: number;
  updatedAt: number;
}

export interface SpacedReviewRecord {
  questionId: string;
  domainTag: string;
  lastCorrect: boolean;
  intervalDays: number;
  streak: number;
  dueAt: number;
  attempts: number;
  updatedAt: number;
}

export interface LocalAuthoredTemplate {
  id: string;
  title: string;
  domain: string;
  status: 'draft' | 'needs_review' | 'published';
  version: number;
  rightsConfirmed: boolean;
  snapshotJson: string;
  solutionCommands: Record<string, string[]>;
  negativeDisconnectCableId?: string;
  updatedAt: number;
}

/** A lab of a visitor without an account. What it was in earlier versions is kept apart, so saving stays quick. */
export interface GuestLab extends UserLabDetail {
  versions: UserLabVersion[];
  activity: UserLabActivity[];
}
export interface GuestLabVersion {
  labId: string;
  revision: number;
  size: number;
  definitionJson: string;
}

class NetworkAcademyDB extends Dexie {
  guestLabs!: Table<GuestLab, string>;
  guestLabVersions!: Table<GuestLabVersion, [string, number]>;
  labDrafts!: Table<SavedLabDraft, string>;
  lessonProgress!: Table<LessonProgressRecord, string>;
  spacedReviews!: Table<SpacedReviewRecord, string>;
  authoredTemplates!: Table<LocalAuthoredTemplate, string>;

  constructor() {
    super('NetworkAcademyDB_v1');
    this.version(1).stores({
      labDrafts: 'sessionId, updatedAt',
      lessonProgress: 'lessonId, completed, bookmarked, updatedAt',
      spacedReviews: 'questionId, domainTag, dueAt',
      authoredTemplates: 'id, status, updatedAt',
    });
    this.version(2).stores({ guestLabs: 'id', guestLabVersions: '[labId+revision], labId' });
  }
}

export const academyDb = new NetworkAcademyDB();

/** Safely persists a lab snapshot draft in IndexedDB with quota/private-mode resilience. */
export async function saveLabDraft(sessionId: string, snapshot: LabSnapshotV1): Promise<{ ok: true; savedAt: number } | { ok: false; error: string }> {
  try {
    const savedAt = Date.now();
    await academyDb.labDrafts.put({
      sessionId,
      title: snapshot.title,
      updatedAt: savedAt,
      revision: snapshot.revision,
      snapshotJson: JSON.stringify(snapshot),
    });
    return { ok: true, savedAt };
  } catch (err) {
    return { ok: false, error: `Local storage unavailable or quota exceeded: ${(err as Error).message}` };
  }
}

export async function loadLabDraft(sessionId: string): Promise<SavedLabDraft | undefined> {
  try {
    return await academyDb.labDrafts.get(sessionId);
  } catch {
    return undefined;
  }
}

export async function listLabDrafts(): Promise<SavedLabDraft[]> {
  try {
    return await academyDb.labDrafts.orderBy('updatedAt').reverse().toArray();
  } catch {
    return [];
  }
}

export async function deleteLabDraft(sessionId: string): Promise<void> {
  try {
    await academyDb.labDrafts.delete(sessionId);
  } catch {
    // ignore
  }
}

export async function recordSpacedReview(
  questionId: string,
  domainTag: string,
  correct: boolean,
): Promise<SpacedReviewRecord | undefined> {
  try {
    const existing = await academyDb.spacedReviews.get(questionId);
    const prevStreak = existing?.streak ?? 0;
    const streak = correct ? prevStreak + 1 : 0;
    // Simple deterministic spaced-repetition intervals: 1d -> 3d -> 7d -> 14d -> 30d; wrong resets to immediate review (12h)
    const scheduleDays = [0.5, 1, 3, 7, 14, 30];
    const intervalDays = correct ? scheduleDays[Math.min(streak, scheduleDays.length - 1)]! : 0.5;
    const now = Date.now();
    const record: SpacedReviewRecord = {
      questionId,
      domainTag,
      lastCorrect: correct,
      intervalDays,
      streak,
      dueAt: now + Math.round(intervalDays * 86_400_000),
      attempts: (existing?.attempts ?? 0) + 1,
      updatedAt: now,
    };
    await academyDb.spacedReviews.put(record);
    return record;
  } catch {
    return undefined;
  }
}
