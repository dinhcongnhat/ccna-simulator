import { expect, test } from '@playwright/test';

test.describe('Network Academy Platform Modules, Admin Gate & Multi-Module Admin Console', () => {
  test('navigates Overview Dashboard, opens CCNA path, validates Question Bank Import, and enforces Admin RBAC Portal (Overview, Labs, Questions, Users, Authoring Gate)', async ({
    page,
  }) => {
    // 1. Default Vietnamese dashboard
    await page.goto('./#/dashboard');
    await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
    await expect(page.getByTestId('dashboard-view')).toContainText('Tổng quan học tập');

    // Toggle language VI -> EN and back
    await page.getByTestId('locale-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByTestId('dashboard-view')).toContainText('Learning Overview');
    await page.getByTestId('locale-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'vi');

    // 2. CCNA path and lab catalog share the learning navigation
    await page.goto('./#/courses');
    await expect(page.getByTestId('ccna-path')).toBeVisible();
    await page.getByRole('link',{name:'Kho Lab',exact:true}).click();
    await expect(page.getByTestId('lab-catalog')).toBeVisible();

    // 3. Question Bank: staged JSON import with duplicate detection & copyright check
    await page.goto('./#/questions');
    await page.getByTestId('open-pdf-bank').click();
    await page.getByTestId('practice-all').click();
    await page.getByTestId('practice-start').click();
    await expect(page.getByTestId('question-bank-view')).toBeVisible();
    await page.getByTestId('session-btn').click();
    await expect(page.getByRole('button', { name: /Nhập câu hỏi JSON/ })).toHaveCount(0);
    await expect(page.locator('#q-import-text')).toHaveCount(0);
    const payload = JSON.stringify({
      schemaVersion: 1,
      source: 'Original Unit Test Import',
      rightsStatus: 'original-academy',
      questions: [
        {
          externalId: 'e2e-import-001',
          type: 'single-choice',
          language: 'vi',
          domainTag: '1.0',
          difficulty: 'beginner',
          stem: 'Chiều cao tiêu chuẩn 1U của tủ rack 19-inch bằng bao nhiêu milimet?',
          choices: [
            { id: 'a', text: '44.45 mm' },
            { id: 'b', text: '100 mm' },
          ],
          correctChoiceIds: ['a'],
          explanation: '1U = 1.75 inch = 44.45 mm.',
          rightsStatus: 'original-academy',
        },
      ],
    });
    const questions: unknown[] = [];
    const labs: unknown[] = [];
    await page.route('**/api/v1/questions/imports', route => {
      expect(route.request().postDataJSON().rightsConfirmedByAdmin).toBe(true);
      return route.fulfill({json:{accepted:1,duplicates:0,rejected:0}});
    });
    // 4. Admin Portal & Authoring MUST be gated behind Admin Login when not signed in as Admin!
    const mockUsers = [
      { id: 'admin-1', email: 'admin@network-academy.local', displayName: 'Academy Admin', role: 'admin', createdAtUtc: '2026-01-01T00:00:00Z' },
    ];
    await page.route('**/api/v1/exams/history', route => route.fulfill({json: []}));
    await page.route('**/api/v1/me/progress', route => route.fulfill({json: []}));
    await page.route('**/api/v1/auth/login', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          token: 'e2e-admin-jwt',
          user: { id: 'admin-1', email: 'admin@network-academy.local', displayName: 'Academy Admin', role: 'admin' },
        }),
      });
    });
    await page.route('**/api/v1/admin/**', async (route) => {
      const url = route.request().url();
      if (url.endsWith('/bank')) return route.fulfill({json:{questions, labs:[], papers:[]}});
      if (url.endsWith('/questions')) questions.push({...route.request().postDataJSON(),id:'q-new',status:'needs_review'});
      // Labs are kept by the server: what is saved comes back in the list.
      const lab = /\/labs\/(adm-[a-z0-9-]+)$/.exec(url);
      if (lab && route.request().method() === 'PUT') {
        const { definition, published } = route.request().postDataJSON();
        labs.push({ id: lab[1], definition, published, revision: 1, authorEmail: 'admin@network-academy.local', updatedAtUtc: '2026-12-27T00:00:00Z' });
        return route.fulfill({ json: { id: lab[1], revision: 1, published } });
      }
      if (url.endsWith('/labs')) return route.fulfill({ json: labs });
      if (url.includes('/analytics')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            totalUsers: mockUsers.length,
            totalLessons: 0,
            totalQuestions: 260,
            publishedLabTemplates: 84,
            examAttemptsCount: 5,
            labSubmissionsCount: 12,
            avgExamScaledScore: 860,
            pendingImportsCount: 0,
          }),
        });
      }
      if (url.includes('/audit')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: '{"total":0,"items":[]}' });
      }
      if (url.includes('/users') && route.request().method() === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ total: mockUsers.length, items: mockUsers }),
        });
      }
      if (url.includes('/users') && route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as { email: string; displayName: string; role: string };
        const created = { id: `u-${mockUsers.length + 1}`, email: body.email, displayName: body.displayName, role: body.role, createdAtUtc: '2026-12-21T00:00:00Z' };
        mockUsers.push(created);
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(created),
        });
      }
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'q-new', externalId: 'adm-q', status: 'published' }) });
    });

    await page.goto('./#/admin');
    // One sign-in page for everybody: the admin address shows nothing of its own to a visitor.
    await expect(page).toHaveURL(/#\/login\?next=%23%2Fadmin$/);
    await expect(page.getByTestId('admin-nav-labs')).toHaveCount(0);

    // Sign in as Admin -> unlocks the admin modules!
    await page.getByTestId('login-email-input').fill('admin@network-academy.local');
    await page.getByTestId('login-password-input').fill('TestAdminPass123!');
    await page.getByTestId('auth-submit').click();
    await expect(page.getByTestId('admin-module-overview')).toBeVisible();

    // 5. Module: Lab Management -> add & publish a new System Lab + test Publish Gate
    await page.getByTestId('admin-nav-labs').click();
    await expect(page.getByTestId('admin-module-labs')).toBeVisible();
    await page.getByTestId('admin-add-lab-btn').click();
    await page.getByTestId('admin-lab-title-input').fill('Admin Enterprise DHCP & VoIP Lab');
    await page.getByTestId('admin-lab-save-btn').click();
    await expect(page.getByTestId('admin-module-labs')).toContainText('Admin Enterprise DHCP & VoIP Lab');

    // Integrated Publish Gate (Authoring) inside Admin Lab Management
    await page.getByTestId('admin-lab-authoring-tab').click();
    await expect(page.getByTestId('authoring-view')).toBeVisible();
    await page.locator('[data-testid="authoring-view"] textarea').fill('{}');
    await page.getByTestId('author-publish-btn').click();
    await expect(page.getByTestId('author-gate-result')).toContainText('BLOCKED');

    // 6. Module: Question Management -> add new CCNA question & verify it appears in Question Bank
    await page.getByTestId('admin-nav-questions').click();
    await expect(page.getByTestId('admin-module-questions')).toBeVisible();
    await page.getByRole('button', { name: /Nhập câu hỏi JSON/ }).click();
    await page.locator('#q-import-text').fill(payload);
    await page.locator('.import-card input[type="checkbox"]').check();
    await page.locator('.import-card button[type="submit"]').click();
    await expect(page.getByTestId('admin-module-questions').getByRole('status')).toContainText('Chờ duyệt 1');
    await page.getByTestId('admin-add-question-btn').click();
    await page.getByTestId('admin-q-stem-input').fill('DHCP Server lắng nghe trên cổng UDP nào?');
    await page.getByTestId('admin-q-opt-a').fill('UDP 67');
    await page.getByTestId('admin-q-opt-b').fill('TCP 23');
    await page.getByTestId('admin-q-save-btn').click();
    await expect(page.getByTestId('admin-module-questions')).toContainText('DHCP Server lắng nghe trên cổng UDP nào?');

    // 7. Module: User Management -> create a new learner user
    await page.getByTestId('admin-nav-users').click();
    await expect(page.getByTestId('admin-module-users')).toBeVisible();
    await page.getByTestId('admin-add-user-btn').click();
    await page.getByTestId('admin-u-email').fill('hocvien01@onenetlab.local');
    await page.getByTestId('admin-u-name').fill('Học viên CCNA 01');
    await page.getByTestId('admin-u-pass').fill('Password123!');
    await page.getByTestId('admin-u-save-btn').click();
    await expect(page.getByTestId('admin-module-users')).toContainText('hocvien01@onenetlab.local');
  });
});
