import type { ExamQuestionClientDto, LabGradeReport, QuestionImportPayload } from '@ccna-sim/contracts';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '/api/v1';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: 'learner' | 'instructor' | 'editor' | 'admin';
}

export interface ServerExamAttemptResponse {
  attemptId: string;
  templateId: string;
  seed: number;
  startedAtUtc: string;
  expiresAtUtc: string;
  durationSeconds: number;
  status: 'in_progress' | 'submitted' | 'expired';
  questions: ExamQuestionClientDto[];
  savedAnswers: Record<string, string[]>;
}

export interface ServerExamResultResponse {
  attemptId: string;
  submittedAtUtc: string;
  earnedScore: number;
  maxScore: number;
  scaledScore: number;
  passed: boolean;
  domainBreakdown: { domain: string; correct: number; total: number; percentage: number }[];
  items: {
    questionId: string;
    correct: boolean;
    chosenIds: string[];
    correctChoiceIds: string[];
    explanation: string;
  }[];
}

export interface AdminAnalyticsDto {
  totalUsers: number;
  totalLessons: number;
  totalQuestions: number;
  publishedLabTemplates: number;
  examAttemptsCount: number;
  labSubmissionsCount: number;
  avgExamScaledScore: number;
  pendingImportsCount: number;
}

export interface AuditEventDto {
  id: string;
  createdAtUtc: string;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
}

class AcademyApiClient {
  private token: string | null = null;

  constructor() {
    try {
      this.token = sessionStorage.getItem('academy:authToken');
    } catch {
      this.token = null;
    }
  }

  setToken(token: string | null) {
    this.token = token;
    try {
      if (token) sessionStorage.setItem('academy:authToken', token);
      else sessionStorage.removeItem('academy:authToken');
    } catch {
      // ignore
    }
  }

  get hasToken(): boolean {
    return Boolean(this.token);
  }

  getToken(): string | null {
    return this.token;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<{ ok: true; data: T } | { ok: false; status: number; message: string }> {
    const headers = new Headers(init.headers);
    if (!headers.has('Content-Type') && init.body) {
      headers.set('Content-Type', 'application/json');
    }
    if (this.token) {
      headers.set('Authorization', `Bearer ${this.token}`);
    }
    try {
      const resp = await fetch(`${API_BASE}${path}`, {
        ...init,
        headers,
        credentials: 'include',
      });
      if (!resp.ok) {
        let message = `HTTP ${resp.status}`;
        try {
          const body = (await resp.json()) as { message?: string; title?: string };
          message = body.message ?? body.title ?? message;
        } catch {
          // ignore
        }
        return { ok: false, status: resp.status, message };
      }
      if (resp.status === 204) return { ok: true, data: undefined as T };
      const data = (await resp.json()) as T;
      return { ok: true, data };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        message: `Backend API unreachable (${(err as Error).message}). Operating in local browser mode.`,
      };
    }
  }

  health() {
    return this.request<{ status: string; version: string; database: string; grader: string }>('/health');
  }

  login(email: string, password: string) {
    return this.request<{ token: string; user: AuthUser }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  }

  register(email: string, password: string, displayName: string) {
    return this.request<{ token: string; user: AuthUser }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, displayName }),
    });
  }

  me() {
    return this.request<AuthUser>('/auth/me');
  }

  startServerExam(payload: { domainFilter?: string; questionCount: number; durationMinutes: number; seed?: number }) {
    return this.request<ServerExamAttemptResponse>('/exams/attempts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  saveExamAnswer(attemptId: string, questionId: string, selectedIds: string[]) {
    return this.request<{ saved: boolean }>(`/exams/attempts/${encodeURIComponent(attemptId)}/answers`, {
      method: 'PUT',
      body: JSON.stringify({ questionId, selectedIds }),
    });
  }

  submitServerExam(attemptId: string) {
    return this.request<ServerExamResultResponse>(`/exams/attempts/${encodeURIComponent(attemptId)}/submit`, {
      method: 'POST',
    });
  }

  stageQuestionImport(payload: QuestionImportPayload) {
    return this.request<{ importJobId: string; accepted: number; duplicates: number; rejected: number; status: string }>(
      '/questions/imports',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  }

  submitAuthoritativeLab(payload: { templateId: string; templateVersion: number; snapshotJson: string }) {
    return this.request<{ submissionId: string; status: string; report?: LabGradeReport }>('/lab-submissions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  getAdminAnalytics() {
    return this.request<AdminAnalyticsDto>('/admin/analytics');
  }

  getAuditEvents() {
    return this.request<AuditEventDto[]>('/admin/audit');
  }

  askAiTutor(payload: { question: string; contextSummary: string; mode: 'practice' | 'exam' }) {
    return this.request<{ answer: string; citations: string[]; provider: string }>('/tutor/ask', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
}

export const apiClient = new AcademyApiClient();
