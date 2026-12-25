import { brandText } from '../../components/BrandLogo';
import { useEffect, useMemo, useState } from 'react';
import { DOMAINS, LABS, type DomainId, type LabDefinition, type LabTopology } from '@ccna-sim/engine';
import type { ImportQuestionItem } from '@ccna-sim/contracts';
import {
  apiClient,
  type AdminAnalyticsDto,
  type AuditEventDto,
} from '../../services/apiClient';
import { useAuth } from '../../state/auth';
import { useCustomContent, type ManagedUserRecord, type StoredCustomLab } from '../../state/customContent';
import { useUiPrefs } from '../../i18n/locale';
import { FULL_CCNA_QUESTION_BANK } from './curriculumData';
import { getLabVi } from './ccnaLabsVi';
import { AuthoringView } from './AuthoringView';

type AdminModule = 'overview' | 'labs' | 'questions' | 'users';

const LAB_STARTER_TEMPLATES: Record<string, { labelVi: string; labelEn: string; topology: LabTopology }> = {
  'office-services': {
    labelVi: 'Văn phòng (Router + Switch + Server DHCP/DNS + PC + Printer + VoIP)',
    labelEn: 'Office (Router + Switch + DHCP/DNS Server + PC + Printer + VoIP)',
    topology: {
      devices: [
        { hostname: 'R1', kind: 'router', at: [220, 20], config: 'conf t\nint g0/0\nip address 192.168.10.1 255.255.255.0\nno shut\nend' },
        { hostname: 'SW1', kind: 'switch', at: [220, 170] },
        { hostname: 'SRV1', kind: 'server', at: [0, 320], ip: '192.168.10.5/24', gateway: '192.168.10.1' },
        { hostname: 'PC1', kind: 'pc', at: [150, 320], ip: '192.168.10.10/24', gateway: '192.168.10.1' },
        { hostname: 'PRT1', kind: 'pc', printer: true, at: [300, 320], ip: '192.168.10.60/24', gateway: '192.168.10.1' },
        { hostname: 'PHONE1', kind: 'pc', voip: true, at: [450, 320], ip: '192.168.10.70/24', gateway: '192.168.10.1' },
      ],
      links: [
        ['R1 Gi0/0', 'SW1 Gi0/8'],
        ['SRV1 Eth0', 'SW1 Gi0/1'],
        ['PC1 Eth0', 'SW1 Gi0/2'],
        ['PRT1 Eth0', 'SW1 Gi0/3'],
        ['PHONE1 Eth0', 'SW1 Gi0/4'],
      ],
    },
  },
  'roas': {
    labelVi: 'Router-on-a-Stick (R1 + SW1 + PC1 + PC2)',
    labelEn: 'Router-on-a-Stick (R1 + SW1 + PC1 + PC2)',
    topology: {
      devices: [
        { hostname: 'R1', kind: 'router', at: [180, 20] },
        { hostname: 'SW1', kind: 'switch', at: [180, 170] },
        { hostname: 'PC1', kind: 'pc', at: [60, 320], ip: '192.168.10.10/24', gateway: '192.168.10.1' },
        { hostname: 'PC2', kind: 'pc', at: [300, 320], ip: '192.168.20.10/24', gateway: '192.168.20.1' },
      ],
      links: [
        ['R1 Gi0/0', 'SW1 Gi0/8'],
        ['PC1 Eth0', 'SW1 Gi0/1'],
        ['PC2 Eth0', 'SW1 Gi0/2'],
      ],
    },
  },
  'dual-router': {
    labelVi: 'Định tuyến 2 Router (R1 — R2 + 2 LAN)',
    labelEn: 'Dual-Router Routing (R1 — R2 + 2 LANs)',
    topology: {
      devices: [
        { hostname: 'R1', kind: 'router', at: [60, 40] },
        { hostname: 'R2', kind: 'router', at: [380, 40] },
        { hostname: 'SW1', kind: 'switch', at: [60, 190] },
        { hostname: 'SW2', kind: 'switch', at: [380, 190] },
        { hostname: 'PC1', kind: 'pc', at: [60, 330], ip: '192.168.10.10/24', gateway: '192.168.10.1' },
        { hostname: 'PC2', kind: 'pc', at: [380, 330], ip: '192.168.20.10/24', gateway: '192.168.20.1' },
      ],
      links: [
        ['R1 Gi0/1', 'R2 Gi0/1'],
        ['R1 Gi0/0', 'SW1 Gi0/8'],
        ['R2 Gi0/0', 'SW2 Gi0/8'],
        ['PC1 Eth0', 'SW1 Gi0/1'],
        ['PC2 Eth0', 'SW2 Gi0/1'],
      ],
    },
  },
};

export function AdminView({ onNavigate }: { onNavigate?: (hash: string) => void } = {}) {
  const locale = useUiPrefs((s) => s.locale);
  const isVi = locale === 'vi';
  const { user, login, logout, error: authError, loading } = useAuth();
  const {
    customLabs,
    hiddenBuiltinLabIds,
    adminQuestions,
    deletedQuestionIds,
    localUsers,
    saveCustomLab,
    deleteCustomLab,
    toggleCustomLabPublished,
    toggleBuiltinLabHidden,
    upsertAdminQuestion,
    deleteQuestion,
    upsertLocalUser,
    deleteLocalUser,
  } = useCustomContent();

  const [activeModule, setActiveModule] = useState<AdminModule>('overview');
  const [apiHealth, setApiHealth] = useState<{ online: boolean; text: string }>({
    online: false,
    text: 'Checking API…',
  });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [analytics, setAnalytics] = useState<AdminAnalyticsDto | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditEventDto[]>([]);
  const [apiUsers, setApiUsers] = useState<ManagedUserRecord[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // ---------------- Lab Management state ----------------
  const [labSubTab, setLabSubTab] = useState<'list' | 'authoring'>('list');
  const [labSearch, setLabSearch] = useState('');
  const [labSourceFilter, setLabSourceFilter] = useState<'all' | 'admin' | 'builtin' | 'personal'>('all');
  const [showAddLab, setShowAddLab] = useState(false);
  const [newLabTitle, setNewLabTitle] = useState('');
  const [newLabDomain, setNewLabDomain] = useState<DomainId>('4.0');
  const [newLabKind, setNewLabKind] = useState<LabDefinition['kind']>('guided');
  const [newLabDiff, setNewLabDiff] = useState<1 | 2 | 3>(1);
  const [newLabTemplate, setNewLabTemplate] = useState<string>('office-services');
  const [newLabSummary, setNewLabSummary] = useState('');
  const [newLabBriefing, setNewLabBriefing] = useState('');
  const [newLabPingFrom, setNewLabPingFrom] = useState('PC1');
  const [newLabPingTo, setNewLabPingTo] = useState('192.168.10.5');

  // ---------------- Question Management state ----------------
  const [qSearch, setQSearch] = useState('');
  const [qDomainFilter, setQDomainFilter] = useState('all');
  const [showAddQ, setShowAddQ] = useState(false);
  const [qId, setQId] = useState('');
  const [qDomain, setQDomain] = useState('1.0');
  const [qType, setQType] = useState<'single-choice' | 'multi-choice'>('single-choice');
  const [qDiff, setQDiff] = useState<'beginner' | 'intermediate' | 'advanced'>('beginner');
  const [qStem, setQStem] = useState('');
  const [qCli, setQCli] = useState('');
  const [qOptA, setQOptA] = useState('');
  const [qOptB, setQOptB] = useState('');
  const [qOptC, setQOptC] = useState('');
  const [qOptD, setQOptD] = useState('');
  const [qCorrect, setQCorrect] = useState<string[]>(['a']);
  const [qExplain, setQExplain] = useState('');
  const [qTags, setQTags] = useState('ccna, admin');

  // ---------------- User Management state ----------------
  const [uSearch, setUSearch] = useState('');
  const [uRoleFilter, setURoleFilter] = useState<'all' | ManagedUserRecord['role']>('all');
  const [showAddUser, setShowAddUser] = useState(false);
  const [uEmail, setUEmail] = useState('');
  const [uName, setUName] = useState('');
  const [uPass, setUPass] = useState('');
  const [uRole, setURole] = useState<ManagedUserRecord['role']>('learner');

  const isAdmin = user?.role === 'admin';

  const loadProtectedData = async () => {
    if (!apiClient.hasToken) return;
    const [an, au, us] = await Promise.all([
      apiClient.getAdminAnalytics(),
      apiClient.getAuditEvents(),
      apiClient.getAdminUsers(),
    ]);
    if (an.ok) setAnalytics(an.data);
    if (au.ok) setAuditLogs(au.data);
    if (us.ok) {
      setApiUsers(
        us.data.map((u) => ({
          id: u.id,
          email: u.email,
          displayName: u.displayName,
          role: u.role,
          active: true,
          createdAtUtc: u.createdAtUtc,
        })),
      );
    }
  };

  useEffect(() => {
    let ignore = false;
    apiClient.health().then((res) => {
      if (ignore) return;
      if (res.ok) {
        setApiHealth({ online: true, text: `Online · ${res.data.database}` });
        if (isAdmin) void loadProtectedData();
      } else {
        setApiHealth({ online: false, text: isVi ? 'Chế độ cục bộ (Offline)' : 'Local mode' });
      }
    });
    return () => {
      ignore = true;
    };
  }, [isVi, isAdmin, user?.id]);

  // Combined live data for Admin tables
  const allManagedLabs = useMemo(() => {
    const hiddenSet = new Set(hiddenBuiltinLabIds);
    const customRows = customLabs.map((c) => ({
      id: c.id,
      title: c.definition.title,
      domain: c.definition.domain,
      kind: c.definition.kind,
      difficulty: c.definition.difficulty,
      deviceCount: c.definition.topology.devices.length,
      source: c.scope as 'admin' | 'personal',
      visible: c.published,
      ownerEmail: c.ownerEmail,
    }));
    const builtinRows = LABS.map((l) => ({
      id: l.id,
      title: isVi ? (getLabVi(l.id)?.titleVi ?? l.title) : l.title,
      domain: l.domain,
      kind: l.kind,
      difficulty: l.difficulty,
      deviceCount: l.topology.devices.length,
      source: 'builtin' as const,
      visible: !hiddenSet.has(l.id),
      ownerEmail: 'system',
    }));
    return [...customRows, ...builtinRows];
  }, [customLabs, hiddenBuiltinLabIds, isVi]);

  const filteredLabs = useMemo(() => {
    const q = labSearch.trim().toLowerCase();
    return allManagedLabs.filter((l) => {
      if (labSourceFilter !== 'all' && l.source !== labSourceFilter) return false;
      if (!q) return true;
      return `${l.id} ${l.title} ${l.domain}`.toLowerCase().includes(q);
    });
  }, [allManagedLabs, labSearch, labSourceFilter]);

  const allQuestions = useMemo(() => {
    const del = new Set(deletedQuestionIds);
    const seen = new Set<string>();
    const out: (ImportQuestionItem & { isAdminAdded: boolean })[] = [];
    for (const q of adminQuestions) {
      if (del.has(q.externalId) || seen.has(q.externalId)) continue;
      seen.add(q.externalId);
      out.push({ ...q, isAdminAdded: true });
    }
    for (const q of FULL_CCNA_QUESTION_BANK) {
      if (del.has(q.externalId) || seen.has(q.externalId)) continue;
      seen.add(q.externalId);
      out.push({ ...q, isAdminAdded: false });
    }
    return out;
  }, [adminQuestions, deletedQuestionIds]);

  const filteredQuestions = useMemo(() => {
    const q = qSearch.trim().toLowerCase();
    return allQuestions.filter((item) => {
      if (qDomainFilter !== 'all' && item.domainTag !== qDomainFilter) return false;
      if (!q) return true;
      return `${item.externalId} ${item.stem} ${item.tags.join(' ')}`.toLowerCase().includes(q);
    });
  }, [allQuestions, qSearch, qDomainFilter]);

  const managedUsers = apiUsers ?? localUsers;
  const filteredUsers = useMemo(() => {
    const q = uSearch.trim().toLowerCase();
    return managedUsers.filter((u) => {
      if (uRoleFilter !== 'all' && u.role !== uRoleFilter) return false;
      if (!q) return true;
      return `${u.displayName} ${u.email} ${u.role}`.toLowerCase().includes(q);
    });
  }, [managedUsers, uSearch, uRoleFilter]);

  // ---------------- Handlers ----------------
  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await login(email, password, true);
    if (ok) {
      setPassword('');
      await loadProtectedData();
    }
  };

  const handleCreateAdminLab = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabTitle.trim()) return;
    const tpl = LAB_STARTER_TEMPLATES[newLabTemplate] ?? LAB_STARTER_TEMPLATES['office-services']!;
    const slug = newLabTitle
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32);
    const id = `adm-${slug || 'lab'}-${Date.now().toString(36).slice(-4)}`;
    const definition: LabDefinition = {
      id,
      title: newLabTitle.trim(),
      domain: newLabDomain,
      blueprint: [newLabDomain],
      difficulty: newLabDiff,
      kind: newLabKind,
      summary: newLabSummary.trim() || newLabTitle.trim(),
      briefing: newLabBriefing.trim() || newLabSummary.trim() || newLabTitle.trim(),
      topology: tpl.topology,
      objectives: newLabPingFrom && newLabPingTo.trim()
        ? [
            {
              text: `Ping thành công từ ${newLabPingFrom} đến ${newLabPingTo.trim()}`,
              check: { type: 'ping', from: newLabPingFrom, to: newLabPingTo.trim(), expect: 'success' },
            },
          ]
        : [],
      solution: {},
    };
    const now = new Date().toISOString();
    const record: StoredCustomLab = {
      id,
      scope: 'admin',
      ownerEmail: user?.email ?? 'admin',
      createdAt: now,
      updatedAt: now,
      published: true,
      definition,
    };
    saveCustomLab(record);
    setNewLabTitle('');
    setNewLabSummary('');
    setNewLabBriefing('');
    setShowAddLab(false);
    setNotice(isVi ? `Đã xuất bản bài Lab "${definition.title}" vào Kho Lab.` : `Published lab "${definition.title}".`);
  };

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qStem.trim() || !qOptA.trim() || !qOptB.trim() || qCorrect.length === 0) {
      setNotice(isVi ? 'Vui lòng nhập nội dung câu hỏi, tối thiểu 2 đáp án và chọn đáp án đúng.' : 'Fill stem, options, and correct answer.');
      return;
    }
    const extId = qId.trim() || `adm-q-${Date.now().toString(36)}`;
    const choices = [
      { id: 'a', text: qOptA.trim() },
      { id: 'b', text: qOptB.trim() },
      ...(qOptC.trim() ? [{ id: 'c', text: qOptC.trim() }] : []),
      ...(qOptD.trim() ? [{ id: 'd', text: qOptD.trim() }] : []),
    ];
    const item: ImportQuestionItem = {
      externalId: extId,
      type: qType,
      language: isVi ? 'vi' : 'en',
      domainTag: qDomain,
      difficulty: qDiff,
      stem: qStem.trim(),
      cliExhibit: qCli.trim() || undefined,
      choices,
      correctChoiceIds: qCorrect.filter((id) => choices.some((c) => c.id === id)),
      explanation: qExplain.trim() || (isVi ? 'Đáp án chuẩn theo giáo trình CCNA 200-301.' : 'Official CCNA 200-301 answer.'),
      tags: qTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      references: [],
      rightsStatus: 'admin-authored',
      status: 'published',
    };
    upsertAdminQuestion(item);
    if (apiClient.hasToken) {
      await apiClient.createAdminQuestion({
        externalId: item.externalId,
        type: item.type,
        language: item.language,
        domainTag: item.domainTag,
        difficulty: item.difficulty,
        stem: item.stem,
        cliExhibit: item.cliExhibit,
        choices: item.choices,
        correctChoiceIds: item.correctChoiceIds,
        explanation: item.explanation,
      });
    }
    setQId('');
    setQStem('');
    setQCli('');
    setQOptA('');
    setQOptB('');
    setQOptC('');
    setQOptD('');
    setQCorrect(['a']);
    setQExplain('');
    setShowAddQ(false);
    setNotice(isVi ? `Đã lưu câu hỏi ${extId} vào Ngân hàng câu hỏi.` : `Saved question ${extId}.`);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = uEmail.trim().toLowerCase();
    if (!cleanEmail || !uName.trim() || uPass.length < 8) {
      setNotice(isVi ? 'Nhập email hợp lệ, họ tên và mật khẩu >= 8 ký tự.' : 'Valid email, name, and 8+ char password required.');
      return;
    }
    if (apiClient.hasToken) {
      const res = await apiClient.createAdminUser({
        email: cleanEmail,
        password: uPass,
        displayName: uName.trim(),
        role: uRole,
      });
      if (!res.ok) {
        setNotice(res.message);
        return;
      }
      await loadProtectedData();
    } else {
      upsertLocalUser({
        id: `usr-${Date.now().toString(36)}`,
        email: cleanEmail,
        displayName: uName.trim(),
        role: uRole,
        active: true,
        createdAtUtc: new Date().toISOString(),
      });
    }
    setUEmail('');
    setUName('');
    setUPass('');
    setURole('learner');
    setShowAddUser(false);
    setNotice(isVi ? `Đã tạo tài khoản ${cleanEmail} (${uRole}).` : `Created user ${cleanEmail}.`);
  };

  const handleRoleChange = async (target: ManagedUserRecord, nextRole: ManagedUserRecord['role']) => {
    if (apiClient.hasToken && apiUsers) {
      const res = await apiClient.updateAdminUserRole(target.id, nextRole);
      if (res.ok) {
        setApiUsers((prev) => prev?.map((u) => (u.id === target.id ? { ...u, role: nextRole } : u)) ?? null);
        setNotice(`${target.email} → ${nextRole}`);
      } else {
        setNotice(res.message);
      }
    } else {
      upsertLocalUser({ ...target, role: nextRole });
      setNotice(`${target.email} → ${nextRole}`);
    }
  };

  const handleDeleteUser = async (target: ManagedUserRecord) => {
    if (target.email === user?.email) {
      setNotice(isVi ? 'Không thể xóa tài khoản Admin đang đăng nhập.' : 'Cannot delete active admin account.');
      return;
    }
    if (!window.confirm(isVi ? `Xóa tài khoản ${target.email}?` : `Delete ${target.email}?`)) return;
    if (apiClient.hasToken && apiUsers) {
      const res = await apiClient.deleteAdminUser(target.id);
      if (res.ok) {
        setApiUsers((prev) => prev?.filter((u) => u.id !== target.id) ?? null);
        setNotice(`Deleted ${target.email}`);
      } else {
        setNotice(res.message);
      }
    } else {
      deleteLocalUser(target.id);
      setNotice(`Deleted ${target.email}`);
    }
  };

  const handleExportCsv = () => {
    const rows = [
      ['metric', 'value'],
      ['totalUsers', String(analytics?.totalUsers ?? managedUsers.length)],
      ['totalLabs', String(allManagedLabs.length)],
      ['totalQuestions', String(allQuestions.length)],
      ['examAttempts', String(analytics?.examAttemptsCount ?? 0)],
      ['labSubmissions', String(analytics?.labSubmissionsCount ?? 0)],
    ];
    const blob = new Blob([rows.map((r) => r.join(',')).join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'onenetlab-admin-report.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  // =========================================================================
  // STRICT ADMIN ACCESS GATE (Non-Admin / Unauthenticated)
  // =========================================================================
  if (!isAdmin) {
    return (
      <div className="academy-page" data-testid="admin-view">
        <div className="admin-gate-wrap" data-testid="admin-auth-gate">
          <form className="panel-card auth-card" onSubmit={(e) => void handleAdminLogin(e)}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <h2>{isVi ? '🔐 Khu vực Quản trị (Admin Only)' : '🔐 Administrator Portal'}</h2>
              <span className={`pill-meta ${apiHealth.online ? 'save-saved' : 'save-unsaved'}`}>
                {apiHealth.text}
              </span>
            </div>
            <p className="muted small" style={{ margin: 0 }}>
              {user
                ? isVi
                  ? `Bạn đang đăng nhập với tài khoản "${user.email}" (quyền ${user.role}). Tính năng quản trị bài Lab, câu hỏi và người dùng yêu cầu tài khoản Quản trị viên (admin).`
                  : `Signed in as "${user.email}" (${user.role}). Administrator privileges are required.`
                : isVi
                  ? 'Vui lòng đăng nhập bằng tài khoản Quản trị viên (Admin) để quản lý bài Lab, Ngân hàng câu hỏi và Người dùng.'
                  : 'Sign in with an Administrator account to manage Labs, Question Bank, and Users.'}
            </p>

            {user && (
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn-sm" onClick={logout}>
                  {isVi ? 'Đăng xuất tài khoản hiện tại' : 'Sign Out Current Account'}
                </button>
                {onNavigate && (
                  <button type="button" className="btn-sm" onClick={() => onNavigate('#/dashboard')}>
                    {isVi ? '← Về Tổng quan' : '← Back to Dashboard'}
                  </button>
                )}
              </div>
            )}

            <div className="form-stack">
              <label>
                Email Admin
                <input
                  type="email"
                  name="email"
                  data-testid="admin-login-email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <label>
                {isVi ? 'Mật khẩu' : 'Password'}
                <input
                  type="password"
                  name="password"
                  data-testid="admin-login-password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              {authError && (
                <div className="dc-alert dc-alert-error" role="alert">
                  {authError}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="submit" className="btn-primary" data-testid="admin-login-submit" disabled={loading}>
                  {loading ? '…' : isVi ? 'Đăng nhập Quản trị' : 'Sign In as Admin'}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // =========================================================================
  // FULL MULTI-MODULE ADMIN SHELL
  // =========================================================================
  const domainBreakdown = (Object.keys(DOMAINS) as DomainId[]).map((d) => ({
    domain: d,
    name: DOMAINS[d],
    labs: allManagedLabs.filter((l) => l.domain === d && l.visible).length,
    questions: allQuestions.filter((q) => q.domainTag === d).length,
  }));

  return (
    <div className="admin-shell" data-testid="admin-view">
      {/* Admin Left Module Sidebar */}
      <aside className="admin-sidebar" aria-label="Admin Modules">
        <div className="admin-sidebar-head">
          <strong>{brandText(isVi ? 'Quản trị OneNetLab' : 'OneNetLab Admin')}</strong>
          <span className="pill-meta save-saved">ADMIN</span>
        </div>

        <nav className="admin-nav">
          <button
            type="button"
            data-testid="admin-nav-overview"
            className={activeModule === 'overview' ? 'active' : ''}
            onClick={() => setActiveModule('overview')}
          >
            <span>{isVi ? 'Tổng quan hệ thống' : 'System Overview'}</span>
          </button>
          <button
            type="button"
            data-testid="admin-nav-labs"
            className={activeModule === 'labs' ? 'active' : ''}
            onClick={() => setActiveModule('labs')}
          >
            <span>{isVi ? 'Quản lý bài Lab' : 'Lab Management'}</span>
            <span className="tag num">{allManagedLabs.length}</span>
          </button>
          <button
            type="button"
            data-testid="admin-nav-questions"
            className={activeModule === 'questions' ? 'active' : ''}
            onClick={() => setActiveModule('questions')}
          >
            <span>{isVi ? 'Quản lý câu hỏi' : 'Question Bank'}</span>
            <span className="tag num">{allQuestions.length}</span>
          </button>
          <button
            type="button"
            data-testid="admin-nav-users"
            className={activeModule === 'users' ? 'active' : ''}
            onClick={() => setActiveModule('users')}
          >
            <span>{isVi ? 'Quản lý người dùng' : 'User Management'}</span>
            <span className="tag num">{managedUsers.length}</span>
          </button>
        </nav>

        <div className="admin-sidebar-foot">
          <div className="small">
            <strong>{user.displayName}</strong>
            <div className="muted" style={{ overflowWrap: 'anywhere' }}>{user.email}</div>
          </div>
          <span className={`pill-meta ${apiHealth.online ? 'save-saved' : 'save-unsaved'}`}>
            API: {apiHealth.text}
          </span>
          <button type="button" className="btn-sm" onClick={logout}>
            {isVi ? 'Đăng xuất' : 'Sign Out'}
          </button>
        </div>
      </aside>

      {/* Admin Main Module Workspace */}
      <section className="admin-main">
        {notice && (
          <div className="devcfg-feedback" role="status" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>{notice}</span>
            <button type="button" className="btn-xs" onClick={() => setNotice(null)}>✕</button>
          </div>
        )}

        {/* ==================== MODULE 1: OVERVIEW ==================== */}
        {activeModule === 'overview' && (
          <div className="admin-module" data-testid="admin-module-overview">
            <div className="page-header">
              <div>
                <h1>{isVi ? 'Tổng quan hệ thống' : 'System Overview'}</h1>
                <p className="muted">{isVi ? 'Theo dõi toàn bộ người dùng, kho Lab, ngân hàng câu hỏi và hoạt động.' : 'Monitor users, labs, questions, and audit events.'}</p>
              </div>
              <div className="page-header-actions">
                <button type="button" className="btn-primary btn-sm" onClick={() => { setActiveModule('labs'); setShowAddLab(true); }}>
                  {isVi ? '+ Thêm bài Lab' : '+ Add Lab'}
                </button>
                <button type="button" className="btn-active-soft btn-sm" onClick={() => { setActiveModule('questions'); setShowAddQ(true); }}>
                  {isVi ? '+ Thêm câu hỏi' : '+ Add Question'}
                </button>
                <button type="button" className="btn-sm" onClick={handleExportCsv}>
                  {isVi ? 'Xuất CSV' : 'Export CSV'}
                </button>
              </div>
            </div>

            <div className="kpi-grid">
              <div className="kpi-card">
                <span className="kpi-label">{isVi ? 'Tổng người dùng' : 'Total Users'}</span>
                <strong className="kpi-value num">{analytics?.totalUsers ?? managedUsers.length}</strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">{isVi ? 'Tổng bài Lab' : 'Total Labs'}</span>
                <strong className="kpi-value num">{allManagedLabs.length}</strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">{isVi ? 'Ngân hàng câu hỏi' : 'Questions'}</span>
                <strong className="kpi-value num">{allQuestions.length}</strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">{isVi ? 'Lượt thi / Chấm Lab' : 'Exams & Grades'}</span>
                <strong className="kpi-value num">
                  {(analytics?.examAttemptsCount ?? 0) + (analytics?.labSubmissionsCount ?? 0)}
                </strong>
              </div>
            </div>

            <div className="panel-card">
              <h2>{isVi ? 'Phân bổ nội dung theo chủ đề CCNA 200-301' : 'Content Distribution by CCNA Domain'}</h2>
              <div className="mastery-list">
                {domainBreakdown.map((d) => (
                  <div key={d.domain}>
                    <div className="mastery-head">
                      <span><strong>{d.domain}</strong> {d.name}</span>
                      <span className="small muted num">{d.labs} labs · {d.questions} câu hỏi</span>
                    </div>
                    <div className="progress-track">
                      <div className="progress-fill" style={{ width: `${Math.min(100, Math.round((d.labs / 30) * 100))}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="panel-card">
              <h2>{isVi ? 'Nhật ký hoạt động gần đây (Audit Log)' : 'Recent Audit Events'}</h2>
              {auditLogs.length === 0 ? (
                <p className="muted small">{isVi ? 'Chưa có sự kiện kiểm toán trên API.' : 'No audit events recorded.'}</p>
              ) : (
                <table className="academy-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Actor</th>
                      <th>Action</th>
                      <th>Summary</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditLogs.slice(0, 12).map((ev) => (
                      <tr key={ev.id}>
                        <td className="num">{ev.createdAtUtc.slice(0, 19).replace('T', ' ')}</td>
                        <td>{ev.actorEmail}</td>
                        <td><span className="tag">{ev.action}</span></td>
                        <td>{ev.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {/* ==================== MODULE 2: LAB MANAGEMENT ==================== */}
        {activeModule === 'labs' && (
          <div className="admin-module" data-testid="admin-module-labs">
            <div className="page-header">
              <div>
                <h1>{isVi ? 'Quản lý bài Lab' : 'Lab Management'}</h1>
                <p className="muted">{isVi ? 'Thêm mới, xuất bản, ẩn/hiện hoặc kiểm duyệt các bài Lab thực hành.' : 'Create, publish, hide, and validate CCNA labs.'}</p>
              </div>
              <div className="page-header-actions">
                <div className="segmented-control" role="tablist">
                  <button type="button" className={labSubTab === 'list' ? 'active' : ''} onClick={() => setLabSubTab('list')}>
                    {isVi ? 'Danh sách Lab' : 'Lab List'}
                  </button>
                  <button type="button" className={labSubTab === 'authoring' ? 'active' : ''} data-testid="admin-lab-authoring-tab" onClick={() => setLabSubTab('authoring')}>
                    {isVi ? 'Publish Gate (Authoring)' : 'Publish Gate'}
                  </button>
                </div>
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  data-testid="admin-add-lab-btn"
                  onClick={() => {
                    setLabSubTab('list');
                    setShowAddLab(!showAddLab);
                  }}
                >
                  {isVi ? '+ Thêm bài Lab mới' : '+ Add New Lab'}
                </button>
                {onNavigate && (
                  <button type="button" className="btn-sm" onClick={() => onNavigate('#/')}>
                    {isVi ? 'Thiết kế trong mô phỏng →' : 'Design in Sandbox →'}
                  </button>
                )}
              </div>
            </div>

            {labSubTab === 'authoring' ? (
              <AuthoringView onNavigate={onNavigate ?? ((h) => { window.location.hash = h; })} />
            ) : (
              <>
                {showAddLab && (
                  <form className="panel-card" onSubmit={handleCreateAdminLab} data-testid="admin-add-lab-form">
                    <h2>{isVi ? 'Tạo & Xuất bản bài Lab mới vào hệ thống' : 'Create & Publish New System Lab'}</h2>
                    <div className="devcfg-grid-2">
                      <label className="devcfg-field">
                        {isVi ? 'Tên bài Lab *' : 'Lab Title *'}
                        <input
                          type="text"
                          required
                          data-testid="admin-lab-title-input"
                          value={newLabTitle}
                          onChange={(e) => setNewLabTitle(e.target.value)}
                          placeholder="VD: Triển khai DHCP Server, DNS & VoIP doanh nghiệp"
                        />
                      </label>
                      <label className="devcfg-field">
                        {isVi ? 'Chủ đề CCNA' : 'Domain'}
                        <select value={newLabDomain} onChange={(e) => setNewLabDomain(e.target.value as DomainId)}>
                          {(Object.keys(DOMAINS) as DomainId[]).map((d) => (
                            <option key={d} value={d}>{d} {DOMAINS[d]}</option>
                          ))}
                        </select>
                      </label>
                      <label className="devcfg-field">
                        {isVi ? 'Mẫu sơ đồ thiết bị' : 'Starter Topology'}
                        <select value={newLabTemplate} onChange={(e) => setNewLabTemplate(e.target.value)}>
                          {Object.entries(LAB_STARTER_TEMPLATES).map(([k, v]) => (
                            <option key={k} value={k}>{isVi ? v.labelVi : v.labelEn}</option>
                          ))}
                        </select>
                      </label>
                      <div className="devcfg-grid-2">
                        <label className="devcfg-field">
                          {isVi ? 'Loại bài' : 'Kind'}
                          <select value={newLabKind} onChange={(e) => setNewLabKind(e.target.value as LabDefinition['kind'])}>
                            <option value="guided">Hướng dẫn</option>
                            <option value="troubleshoot">Gỡ lỗi</option>
                            <option value="challenge">Thử thách</option>
                          </select>
                        </label>
                        <label className="devcfg-field">
                          {isVi ? 'Độ khó' : 'Difficulty'}
                          <select value={newLabDiff} onChange={(e) => setNewLabDiff(Number(e.target.value) as 1 | 2 | 3)}>
                            <option value={1}>1 · Cơ bản</option>
                            <option value={2}>2 · Trung bình</option>
                            <option value={3}>3 · Nâng cao</option>
                          </select>
                        </label>
                      </div>
                    </div>
                    <label className="devcfg-field">
                      {isVi ? 'Tóm tắt' : 'Summary'}
                      <input type="text" value={newLabSummary} onChange={(e) => setNewLabSummary(e.target.value)} placeholder="Mô tả ngắn hiển thị ngoài thẻ Kho Lab" />
                    </label>
                    <label className="devcfg-field">
                      {isVi ? 'Nội dung đề bài' : 'Briefing'}
                      <textarea rows={3} value={newLabBriefing} onChange={(e) => setNewLabBriefing(e.target.value)} placeholder="Chi tiết yêu cầu cấu hình cho học viên..." />
                    </label>
                    <div className="devcfg-grid-2">
                      <label className="devcfg-field">
                        {isVi ? 'Mục tiêu Ping — Thiết bị nguồn' : 'Ping Objective — Source'}
                        <input type="text" value={newLabPingFrom} onChange={(e) => setNewLabPingFrom(e.target.value)} />
                      </label>
                      <label className="devcfg-field">
                        {isVi ? 'Mục tiêu Ping — IP đích' : 'Ping Objective — Target IP'}
                        <input type="text" value={newLabPingTo} onChange={(e) => setNewLabPingTo(e.target.value)} />
                      </label>
                    </div>
                    <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                      <button type="button" onClick={() => setShowAddLab(false)}>{isVi ? 'Hủy' : 'Cancel'}</button>
                      <button type="submit" className="btn-primary" data-testid="admin-lab-save-btn">
                        {isVi ? 'Xuất bản bài Lab' : 'Publish Lab'}
                      </button>
                    </div>
                  </form>
                )}

                <div className="panel-card">
                  <div className="panel-head-row">
                    <input
                      type="search"
                      value={labSearch}
                      onChange={(e) => setLabSearch(e.target.value)}
                      placeholder={isVi ? 'Tìm bài Lab theo tên, mã, domain…' : 'Search labs…'}
                      style={{ flex: 1, minWidth: 200 }}
                    />
                    <select value={labSourceFilter} onChange={(e) => setLabSourceFilter(e.target.value as typeof labSourceFilter)}>
                      <option value="all">{isVi ? 'Tất cả nguồn' : 'All Sources'}</option>
                      <option value="admin">{isVi ? 'Admin tạo' : 'Admin Created'}</option>
                      <option value="builtin">{isVi ? 'Chuẩn CCNA (87)' : 'Built-in (87)'}</option>
                      <option value="personal">{isVi ? 'Lab cá nhân' : 'Personal'}</option>
                    </select>
                  </div>
                  <div style={{ overflowX: 'auto' }}>
                    <table className="academy-table">
                      <thead>
                        <tr>
                          <th>{isVi ? 'Bài Lab' : 'Lab'}</th>
                          <th>Domain</th>
                          <th>{isVi ? 'Thiết bị' : 'Devices'}</th>
                          <th>{isVi ? 'Nguồn' : 'Source'}</th>
                          <th>{isVi ? 'Trạng thái' : 'Status'}</th>
                          <th>{isVi ? 'Thao tác' : 'Actions'}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredLabs.slice(0, 60).map((row) => (
                          <tr key={row.id}>
                            <td>
                              <strong>{row.title}</strong>
                              <div className="muted small"><code>{row.id}</code></div>
                            </td>
                            <td><span className="tag">{row.domain}</span></td>
                            <td className="num">{row.deviceCount}</td>
                            <td><span className="tag">{row.source}</span></td>
                            <td>
                              <span className={`pill-meta ${row.visible ? 'save-saved' : ''}`}>
                                {row.visible ? (isVi ? 'Hiển thị' : 'Published') : (isVi ? 'Đang ẩn' : 'Hidden')}
                              </span>
                            </td>
                            <td>
                              <div style={{ display: 'flex', gap: 4 }}>
                                {onNavigate && (
                                  <button type="button" className="btn-xs btn-primary" onClick={() => onNavigate(`#/labs/${row.id}`)}>
                                    {isVi ? 'Mở' : 'Open'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn-xs"
                                  onClick={() =>
                                    row.source === 'builtin' ? toggleBuiltinLabHidden(row.id) : toggleCustomLabPublished(row.id)
                                  }
                                >
                                  {row.visible ? (isVi ? 'Ẩn' : 'Hide') : (isVi ? 'Hiện' : 'Show')}
                                </button>
                                {row.source !== 'builtin' && (
                                  <button
                                    type="button"
                                    className="btn-xs"
                                    onClick={() => window.confirm(`Xóa Lab "${row.title}"?`) && deleteCustomLab(row.id)}
                                  >
                                    ✕
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* ==================== MODULE 3: QUESTION BANK MANAGEMENT ==================== */}
        {activeModule === 'questions' && (
          <div className="admin-module" data-testid="admin-module-questions">
            <div className="page-header">
              <div>
                <h1>{isVi ? 'Quản lý câu hỏi' : 'Question Bank Management'}</h1>
                <p className="muted">{isVi ? 'Thêm, chỉnh sửa hoặc xóa câu hỏi trắc nghiệm trong toàn bộ hệ thống.' : 'Add, edit, and remove CCNA exam questions.'}</p>
              </div>
              <div className="page-header-actions">
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  data-testid="admin-add-question-btn"
                  onClick={() => setShowAddQ(!showAddQ)}
                >
                  {isVi ? '+ Thêm câu hỏi mới' : '+ Add Question'}
                </button>
              </div>
            </div>

            {showAddQ && (
              <form className="panel-card" onSubmit={(e) => void handleSaveQuestion(e)} data-testid="admin-add-question-form">
                <h2>{isVi ? 'Soạn thảo câu hỏi mới' : 'Create / Edit Question'}</h2>
                <div className="devcfg-grid-3">
                  <label className="devcfg-field">
                    {isVi ? 'Mã câu hỏi (tùy chọn)' : 'External ID'}
                    <input type="text" value={qId} onChange={(e) => setQId(e.target.value)} placeholder="adm-q-001" />
                  </label>
                  <label className="devcfg-field">
                    Domain
                    <select value={qDomain} onChange={(e) => setQDomain(e.target.value)}>
                      <option value="1.0">1.0 Network Fundamentals</option>
                      <option value="2.0">2.0 Network Access</option>
                      <option value="3.0">3.0 IP Connectivity</option>
                      <option value="4.0">4.0 IP Services</option>
                      <option value="5.0">5.0 Security Fundamentals</option>
                      <option value="6.0">6.0 Automation & Programmability</option>
                    </select>
                  </label>
                  <label className="devcfg-field">
                    {isVi ? 'Loại & Độ khó' : 'Type'}
                    <select value={qType} onChange={(e) => setQType(e.target.value as 'single-choice' | 'multi-choice')}>
                      <option value="single-choice">Một đáp án đúng</option>
                      <option value="multi-choice">Nhiều đáp án đúng</option>
                    </select>
                  </label>
                </div>

                <label className="devcfg-field">
                  {isVi ? 'Nội dung câu hỏi *' : 'Question Stem *'}
                  <textarea
                    rows={3}
                    required
                    data-testid="admin-q-stem-input"
                    value={qStem}
                    onChange={(e) => setQStem(e.target.value)}
                    placeholder="VD: Giao thức DHCP sử dụng cổng UDP nào ở phía Server và Client?"
                  />
                </label>

                <label className="devcfg-field">
                  {isVi ? 'Đoạn lệnh CLI minh họa (tùy chọn)' : 'CLI Exhibit (optional)'}
                  <textarea rows={2} value={qCli} onChange={(e) => setQCli(e.target.value)} placeholder="R1# show ip route ..." />
                </label>

                <div className="devcfg-grid-2">
                  {(
                    [
                      ['a', qOptA, setQOptA],
                      ['b', qOptB, setQOptB],
                      ['c', qOptC, setQOptC],
                      ['d', qOptD, setQOptD],
                    ] as const
                  ).map(([letter, val, setter]) => (
                    <div key={letter} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input
                        type={qType === 'single-choice' ? 'radio' : 'checkbox'}
                        name="admin-q-correct"
                        checked={qCorrect.includes(letter)}
                        onChange={(e) => {
                          if (qType === 'single-choice') setQCorrect([letter]);
                          else
                            setQCorrect((prev) =>
                              e.target.checked ? [...new Set([...prev, letter])] : prev.filter((x) => x !== letter),
                            );
                        }}
                        title={`Đánh dấu đáp án ${letter.toUpperCase()} đúng`}
                      />
                      <input
                        type="text"
                        data-testid={`admin-q-opt-${letter}`}
                        value={val}
                        onChange={(e) => setter(e.target.value)}
                        placeholder={`Đáp án ${letter.toUpperCase()}${letter === 'a' || letter === 'b' ? ' *' : ''}`}
                        style={{ flex: 1 }}
                      />
                    </div>
                  ))}
                </div>

                <div className="devcfg-grid-2">
                  <label className="devcfg-field">
                    {isVi ? 'Giải thích đáp án' : 'Official Explanation'}
                    <input type="text" data-testid="admin-q-explain" value={qExplain} onChange={(e) => setQExplain(e.target.value)} />
                  </label>
                  <label className="devcfg-field">
                    {isVi ? 'Độ khó' : 'Difficulty'}
                    <select value={qDiff} onChange={(e) => setQDiff(e.target.value as 'beginner' | 'intermediate' | 'advanced')}>
                      <option value="beginner">Cơ bản</option>
                      <option value="intermediate">Trung bình</option>
                      <option value="advanced">Nâng cao</option>
                    </select>
                  </label>
                </div>

                <label className="devcfg-field">
                  Tags (cách nhau dấu phẩy)
                  <input type="text" value={qTags} onChange={(e) => setQTags(e.target.value)} />
                </label>

                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button type="button" onClick={() => setShowAddQ(false)}>{isVi ? 'Hủy' : 'Cancel'}</button>
                  <button type="submit" className="btn-primary" data-testid="admin-q-save-btn">
                    {isVi ? 'Lưu vào Ngân hàng câu hỏi' : 'Save Question'}
                  </button>
                </div>
              </form>
            )}

            <div className="panel-card">
              <div className="panel-head-row">
                <input
                  type="search"
                  value={qSearch}
                  onChange={(e) => setQSearch(e.target.value)}
                  placeholder={isVi ? 'Tìm câu hỏi theo nội dung, mã, tag…' : 'Search questions…'}
                  style={{ flex: 1, minWidth: 200 }}
                />
                <select value={qDomainFilter} onChange={(e) => setQDomainFilter(e.target.value)}>
                  <option value="all">{isVi ? 'Tất cả Domain' : 'All Domains'}</option>
                  {['1.0', '2.0', '3.0', '4.0', '5.0', '6.0'].map((d) => (
                    <option key={d} value={d}>Domain {d}</option>
                  ))}
                </select>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table className="academy-table">
                  <thead>
                    <tr>
                      <th>Mã</th>
                      <th>Domain</th>
                      <th>{isVi ? 'Nội dung câu hỏi' : 'Stem'}</th>
                      <th>{isVi ? 'Đáp án' : 'Key'}</th>
                      <th>{isVi ? 'Thao tác' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredQuestions.slice(0, 50).map((item) => (
                      <tr key={item.externalId}>
                        <td>
                          <code>{item.externalId}</code>
                          {item.isAdminAdded && <div className="ok-text small">Admin</div>}
                        </td>
                        <td><span className="tag">{item.domainTag}</span></td>
                        <td style={{ maxWidth: 420 }}>{item.stem.slice(0, 140)}{item.stem.length > 140 ? '…' : ''}</td>
                        <td><strong>{item.correctChoiceIds.join(', ').toUpperCase() || item.numericAnswer || '—'}</strong></td>
                        <td>
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button
                              type="button"
                              className="btn-xs"
                              onClick={() => {
                                setQId(item.externalId);
                                setQDomain(item.domainTag);
                                setQType(item.type === 'multi-choice' ? 'multi-choice' : 'single-choice');
                                setQDiff(item.difficulty);
                                setQStem(item.stem);
                                setQCli(item.cliExhibit ?? '');
                                setQOptA(item.choices[0]?.text ?? '');
                                setQOptB(item.choices[1]?.text ?? '');
                                setQOptC(item.choices[2]?.text ?? '');
                                setQOptD(item.choices[3]?.text ?? '');
                                setQCorrect(item.correctChoiceIds.length ? item.correctChoiceIds : ['a']);
                                setQExplain(item.explanation);
                                setQTags(item.tags.join(', '));
                                setShowAddQ(true);
                              }}
                            >
                              {isVi ? 'Sửa' : 'Edit'}
                            </button>
                            <button
                              type="button"
                              className="btn-xs"
                              onClick={() => window.confirm(`Xóa câu hỏi ${item.externalId}?`) && deleteQuestion(item.externalId)}
                            >
                              ✕
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ==================== MODULE 4: USER MANAGEMENT ==================== */}
        {activeModule === 'users' && (
          <div className="admin-module" data-testid="admin-module-users">
            <div className="page-header">
              <div>
                <h1>{isVi ? 'Quản lý người dùng' : 'User Management'}</h1>
                <p className="muted">{isVi ? 'Xem danh sách, tạo tài khoản, phân quyền Admin/Instructor/Learner và quản lý trạng thái.' : 'Create accounts, update RBAC roles, and manage users.'}</p>
              </div>
              <div className="page-header-actions">
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  data-testid="admin-add-user-btn"
                  onClick={() => setShowAddUser(!showAddUser)}
                >
                  {isVi ? '+ Tạo người dùng mới' : '+ Add User'}
                </button>
              </div>
            </div>

            {showAddUser && (
              <form className="panel-card" onSubmit={(e) => void handleCreateUser(e)} data-testid="admin-add-user-form">
                <h2>{isVi ? 'Tạo tài khoản người dùng mới' : 'Create New User Account'}</h2>
                <div className="devcfg-grid-2">
                  <label className="devcfg-field">
                    Email *
                    <input type="email" required data-testid="admin-u-email" value={uEmail} onChange={(e) => setUEmail(e.target.value)} placeholder="student@onenetlab.local" />
                  </label>
                  <label className="devcfg-field">
                    {isVi ? 'Họ tên *' : 'Display Name *'}
                    <input type="text" required data-testid="admin-u-name" value={uName} onChange={(e) => setUName(e.target.value)} placeholder="Nguyễn Văn A" />
                  </label>
                  <label className="devcfg-field">
                    {isVi ? 'Mật khẩu (>= 8 ký tự) *' : 'Password (8+ chars) *'}
                    <input type="password" required minLength={8} data-testid="admin-u-pass" value={uPass} onChange={(e) => setUPass(e.target.value)} />
                  </label>
                  <label className="devcfg-field">
                    {isVi ? 'Vai trò (Role)' : 'Role'}
                    <select value={uRole} data-testid="admin-u-role" onChange={(e) => setURole(e.target.value as ManagedUserRecord['role'])}>
                      <option value="learner">Learner (Học viên)</option>
                      <option value="instructor">Instructor (Giảng viên)</option>
                      <option value="editor">Editor (Biên tập)</option>
                      <option value="admin">Admin (Quản trị viên)</option>
                    </select>
                  </label>
                </div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button type="button" onClick={() => setShowAddUser(false)}>{isVi ? 'Hủy' : 'Cancel'}</button>
                  <button type="submit" className="btn-primary" data-testid="admin-u-save-btn">
                    {isVi ? 'Tạo tài khoản' : 'Create Account'}
                  </button>
                </div>
              </form>
            )}

            <div className="panel-card">
              <div className="panel-head-row">
                <input
                  type="search"
                  value={uSearch}
                  onChange={(e) => setUSearch(e.target.value)}
                  placeholder={isVi ? 'Tìm theo tên hoặc email…' : 'Search by name or email…'}
                  style={{ flex: 1, minWidth: 200 }}
                />
                <select value={uRoleFilter} onChange={(e) => setURoleFilter(e.target.value as typeof uRoleFilter)}>
                  <option value="all">{isVi ? 'Tất cả vai trò' : 'All Roles'}</option>
                  <option value="admin">Admin</option>
                  <option value="instructor">Instructor</option>
                  <option value="editor">Editor</option>
                  <option value="learner">Learner</option>
                </select>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table className="academy-table">
                  <thead>
                    <tr>
                      <th>{isVi ? 'Người dùng' : 'User'}</th>
                      <th>{isVi ? 'Vai trò (RBAC)' : 'Role'}</th>
                      <th>{isVi ? 'Ngày tạo' : 'Created'}</th>
                      <th>{isVi ? 'Thao tác' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredUsers.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <strong>{u.displayName}</strong>
                          <div className="muted small">{u.email}</div>
                        </td>
                        <td>
                          <select
                            aria-label={`Role for ${u.email}`}
                            value={u.role}
                            onChange={(e) => void handleRoleChange(u, e.target.value as ManagedUserRecord['role'])}
                          >
                            <option value="learner">learner</option>
                            <option value="instructor">instructor</option>
                            <option value="editor">editor</option>
                            <option value="admin">admin</option>
                          </select>
                        </td>
                        <td className="num small muted">{u.createdAtUtc.slice(0, 10)}</td>
                        <td>
                          <button
                            type="button"
                            className="btn-xs"
                            disabled={u.email === user.email}
                            onClick={() => void handleDeleteUser(u)}
                          >
                            {isVi ? 'Xóa' : 'Delete'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
