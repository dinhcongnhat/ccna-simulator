import type { ExamQuestionClientDto, LabGradeReport, QuestionImportPayload } from '@ccna-sim/contracts';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '/api/v1';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: 'learner' | 'instructor' | 'editor' | 'admin';
  avatarUrl?: string | null;
  hasPassword?: boolean;
  googleLinked?: boolean;
  createdAtUtc?: string | null;
}

export interface AuthProviders {
  password: boolean;
  google: boolean;
  passwordReset: boolean;
  registration: boolean;
  termsVersion: string;
}

export interface UserLabSummary {
  id: string;
  title: string;
  description: string;
  tags: string;
  deviceCount: number;
  linkCount: number;
  revision: number;
  createdAtUtc: string;
  updatedAtUtc: string;
  lastOpenedAtUtc?: string | null;
}

export interface UserLabDetail extends UserLabSummary {
  definitionJson: string;
}

export interface UserLabVersion {
  revision: number;
  note: string;
  deviceCount: number;
  linkCount: number;
  createdAtUtc: string;
}

export interface UserLabActivity {
  kind: string;
  summary: string;
  createdAtUtc: string;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string };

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

export interface AdminUserDto {
  id: string;
  email: string;
  displayName: string;
  role: 'learner' | 'instructor' | 'editor' | 'admin';
  createdAtUtc: string;
}

const TOKEN_KEY = 'academy:authToken';

class AcademyApiClient {
  private token: string | null = null;
  /** Called when the server rejects the stored token (expired or revoked). */
  onUnauthorized?: () => void;

  constructor() {
    try {
      this.token = localStorage.getItem(TOKEN_KEY) ?? sessionStorage.getItem(TOKEN_KEY);
    } catch {
      this.token = null;
    }
  }

  /** Stores the token in localStorage when the user asked to be remembered, otherwise for this tab only. */
  setToken(token: string | null, remember = true) {
    this.token = token;
    try {
      localStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(TOKEN_KEY);
      if (token) (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, token);
    } catch {
      // storage unavailable (private mode): keep the token in memory only
    }
  }

  get hasToken(): boolean {
    return Boolean(this.token);
  }

  getToken(): string | null {
    return this.token;
  }

  async request<T>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> {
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
      if (resp.status === 401 && this.token && !path.startsWith('/auth/login')) this.onUnauthorized?.();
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
        message: `Không kết nối được máy chủ (${(err as Error).message}).`,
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

  register(email: string, password: string, displayName: string, acceptTerms: boolean) {
    return this.request<{ token: string; user: AuthUser }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, displayName, acceptTerms }),
    });
  }

  me() {
    return this.request<AuthUser>('/auth/me');
  }

  providers() {
    return this.request<AuthProviders>('/auth/providers');
  }

  /** Full-page navigation target that starts Google sign-in on the server. */
  googleStartUrl(returnTo = '#/dashboard') {
    return `${API_BASE}/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`;
  }

  exchangeOAuthCode(code: string) {
    return this.request<{ token: string; user: AuthUser }>('/auth/exchange', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  }

  updateProfile(displayName: string) {
    return this.request<AuthUser>('/auth/me', { method: 'PUT', body: JSON.stringify({ displayName }) });
  }

  changePassword(currentPassword: string | null, newPassword: string) {
    return this.request<void>('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  }

  forgotPassword(email: string) {
    return this.request<{ message: string }>('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) });
  }

  resetPassword(token: string, password: string) {
    return this.request<void>('/auth/reset-password', { method: 'POST', body: JSON.stringify({ token, password }) });
  }

  // ---- My Lab ----------------------------------------------------------------
  listMyLabs() {
    return this.request<UserLabSummary[]>('/my-labs');
  }

  getMyLab(id: string) {
    return this.request<UserLabDetail>(`/my-labs/${encodeURIComponent(id)}`);
  }

  createMyLab(payload: { title: string; description?: string; tags?: string; definitionJson: string }) {
    return this.request<UserLabDetail>('/my-labs', { method: 'POST', body: JSON.stringify(payload) });
  }

  updateMyLab(
    id: string,
    payload: { title?: string; description?: string; tags?: string; definitionJson?: string; createVersion?: boolean; note?: string },
  ) {
    // The lab that was just sent does not come back with the answer.
    const { definitionJson } = payload;
    return this.request<UserLabDetail>(`/my-labs/${encodeURIComponent(id)}${definitionJson === undefined ? '' : '?echo=false'}`, { method: 'PUT', body: JSON.stringify(payload) }).then(
      (res) => (res.ok && definitionJson !== undefined ? { ...res, data: { ...res.data, definitionJson } } : res),
    );
  }

  deleteMyLab(id: string) {
    return this.request<void>(`/my-labs/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  duplicateMyLab(id: string) {
    return this.request<UserLabDetail>(`/my-labs/${encodeURIComponent(id)}/duplicate`, { method: 'POST' });
  }

  listMyLabVersions(id: string) {
    return this.request<UserLabVersion[]>(`/my-labs/${encodeURIComponent(id)}/versions`);
  }

  getMyLabVersion(id: string, revision: number) {
    return this.request<{ revision: number; note: string; definitionJson: string; createdAtUtc: string }>(
      `/my-labs/${encodeURIComponent(id)}/versions/${revision}`,
    );
  }

  restoreMyLabVersion(id: string, revision: number) {
    return this.request<UserLabDetail>(`/my-labs/${encodeURIComponent(id)}/versions/${revision}/restore`, { method: 'POST' });
  }

  listMyLabActivity(id: string) {
    return this.request<UserLabActivity[]>(`/my-labs/${encodeURIComponent(id)}/activity`);
  }

  addMyLabActivity(id: string, kind: string, summary: string) {
    return this.request<void>(`/my-labs/${encodeURIComponent(id)}/activity`, {
      method: 'POST',
      body: JSON.stringify({ kind, summary }),
    });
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

  getAdminUsers() {
    return this.request<AdminUserDto[]>('/admin/users');
  }

  createAdminUser(payload: { email: string; password: string; displayName: string; role: AuthUser['role'] }) {
    return this.request<AdminUserDto>('/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  updateAdminUserRole(userId: string, role: AuthUser['role']) {
    return this.request<AuthUser>(`/admin/users/${encodeURIComponent(userId)}/role`, {
      method: 'PUT',
      body: JSON.stringify({ role }),
    });
  }

  deleteAdminUser(userId: string) {
    return this.request<void>(`/admin/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    });
  }

  createAdminQuestion(payload: {
    externalId: string;
    type: string;
    language: string;
    domainTag: string;
    difficulty: string;
    stem: string;
    cliExhibit?: string;
    choices: { id: string; text: string }[];
    correctChoiceIds: string[];
    explanation: string;
  }) {
    return this.request<{ id: string; externalId: string; status: string }>('/admin/questions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  askAiTutor(payload: { question: string; contextSummary: string; mode: 'practice' | 'exam' }) {
    return this.request<{ answer: string; citations: string[]; provider: string }>('/tutor/ask', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
}

export const apiClient = new AcademyApiClient();
