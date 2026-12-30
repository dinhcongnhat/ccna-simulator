import { expect, test, type Page } from '@playwright/test';
import { openCatalog, openDetails, openDock } from './studio';

/** The configuration window lists its sections beside the form, or in a drop-down where it is narrow. */
async function goToSection(page: Page, id: string): Promise<void> {
  const jump = page.locator('.ioscfg-jump');
  await expect(page.getByTestId('ios-config')).toBeVisible();
  if (await jump.isVisible()) await jump.selectOption(id);
  else await page.getByTestId(`cfg-nav-${id}`).click();
}

test.describe('OneNetLab Login Page, Uniform Theme, Centered Navbar & Real-Time Synced GUI/CLI', () => {
  test('renders the OneNetLab sign-in page without demo shortcuts, with registration terms and legal pages', async ({ page }) => {
    await page.goto('./#/login');
    await expect(page.getByTestId('cnetlab-login-view')).toBeVisible();
    await expect(page.getByTestId('login-email-input')).toBeVisible();
    await expect(page.getByTestId('login-password-input')).toBeVisible();
    // No demo credentials or offline "guest login" on a production sign-in page.
    await expect(page.getByRole('button', { name: /Demo/ })).toHaveCount(0);
    await expect(page.getByTestId('login-guest-btn')).toHaveCount(0);

    // Registration requires accepting the Terms of Use.
    await page.getByTestId('switch-register').click();
    await expect(page.getByTestId('auth-submit')).toBeDisabled();
    await page.getByTestId('accept-terms').check();
    await expect(page.getByTestId('auth-submit')).toBeEnabled();

    await page.goto('./#/terms');
    await expect(page.locator('#legal-title')).toBeVisible();
    await page.goto('./#/privacy');
    await expect(page.locator('#legal-title')).toBeVisible();
  });

  test('keeps sign-in in the header only and lists My Lab alongside the CCNA path', async ({ page }) => {
    await page.goto('./#/dashboard');
    await expect(page.getByTestId('sidebar-toggle')).toHaveCount(0);
    await expect(page.locator('.academy-nav-drawer')).toHaveCount(0);
    await page.getByRole('link',{name:'CCNA path',exact:true}).click();
    await expect(page.getByRole('button',{name:'My Lab',exact:true})).toBeVisible();
    await page.getByTestId('header-login-btn').click();
    await expect(page).toHaveURL(/#\/login\?next=/);
  });

  test('keeps the Home navbar across the workspace and honors an explicit light theme', async ({page}) => {
    await page.setViewportSize({width:1366,height:768});
    await page.goto('./#/home');
    const header = page.locator('header.home-header');
    const color = () => header.evaluate(el=>getComputedStyle(el).backgroundColor);
    const home = await color();
    const links = () => header.locator('nav > a').allTextContents();
    const menu = await links();
    await header.getByRole('link',{name:'Labs',exact:true}).click();
    await expect(page.getByTestId('lab-catalog')).toBeVisible();
    expect(await color()).toBe(home);
    expect(await links()).toEqual(menu);
    await page.goto('./#/labs/stp-root-bridge');
    await expect(page.locator('aside.console')).toBeVisible();
    expect(await color()).toBe(home);
    expect(await links()).toEqual(menu);
    await page.getByRole('button',{name:'Switch to light theme'}).click();
    await expect(page.locator('aside.console')).toHaveCSS('background-color','rgb(255, 255, 255)');
    expect(await color()).toBe('rgb(255, 255, 255)');
    expect(await color()).not.toBe(home);
  });

  test('supports collapsible lab briefing panel and real-time bidirectional GUI <-> CLI sync for STP & Host/Router', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('./#/labs/stp-root-bridge');

    // 1. Collapse and re-expand the Lab Briefing panel
    await expect(page.getByTestId('lab-panel-collapse-btn')).toBeVisible();
    await page.getByTestId('lab-panel-collapse-btn').click();
    await expect(page.locator('aside.lab-panel')).toHaveCount(0);
    await expect(page.getByTestId('lab-panel-expand-btn')).toBeVisible();
    await page.getByTestId('lab-panel-expand-btn').click();
    await expect(page.locator('aside.lab-panel')).toBeVisible();

    // 2. GUI -> CLI sync on Switch SW2 (STP Rapid PVST+ & Root Primary/Backup)
    await page.locator('.device-node', { has: page.locator('.name', { hasText: /^SW2$/ }) }).click();
    await page.getByTestId('panel-mode-gui').click();
    await goToSection(page, 'stp');
    await page.getByTestId('cfg-stp-mode').selectOption('rapid-pvst');
    const rows = page.locator('.ioscfg-item.list .ioscfg-row');
    for (const [vlan, priority] of [['10', '24576'], ['20', '28672']] as const) {
      const n = await rows.count();
      await page.getByTestId('cfg-stp-prio-add').click();
      await page.getByTestId(`cfg-stp-prio-${n}-vlans`).fill(vlan);
      await page.getByTestId(`cfg-stp-prio-${n}-prio`).selectOption(priority);
    }
    await page.getByTestId('cfg-apply').click();
    await expect(page.getByTestId('devcfg-feedback')).toContainText(/Đã áp dụng|Applied/);

    // Switch back to CLI and verify live IOS spanning-tree commands reflect EVERY GUI action!
    await page.getByTestId('panel-mode-cli').click();
    await page.locator('.console .xterm-screen').click();
    // One command at a time: together they are longer than the screen.
    await page.keyboard.type('en\rshow spanning-tree summary | include mode|VLAN0010\r');
    await expect(page.locator('.console .xterm-rows')).toContainText('rapid-pvst');
    await expect(page.locator('.console .xterm-rows')).toContainText('VLAN0010');
    await page.keyboard.type('show spanning-tree vlan 20\r');
    await expect(page.locator('.console .xterm-rows')).toContainText('28672');

    // 3. CLI -> GUI sync on Sandbox PC1 and Router R1
    await page.goto('./#/');
    await page.locator('.device-node', { has: page.locator('.name', { hasText: /^PC1$/ }) }).click();
    await page.locator('.console .xterm-screen').click();
    await page.keyboard.type('ipconfig 192.168.10.77 255.255.255.0 192.168.10.1\r');
    await expect(page.locator('.console .xterm-rows')).toContainText('192.168.10.77');

    // Switch inline panel to GUI -> IPv4 field must IMMEDIATELY reflect CLI value!
    await page.getByTestId('panel-mode-gui').click();
    await expect(page.getByTestId('gui-ipv4-input')).toHaveValue('192.168.10.77');

    // Now test CLI -> GUI hostname sync on R1
    await page.getByTestId('panel-mode-cli').click();
    await page.locator('.device-node', { has: page.locator('.name', { hasText: /^R1$/ }) }).click();
    await page.locator('.console .xterm-screen').click();
    await page.keyboard.type('en\rconf t\rhostname CORE-R1\rend\r');
    await expect(page.locator('.console .xterm-rows')).toContainText('CORE-R1#');
    await page.getByTestId('panel-mode-gui').click();
    await goToSection(page, 'system');
    await expect(page.getByTestId('cfg-system-hostname')).toHaveValue('CORE-R1');
  });

  test('configures PC IP & runs visual Ping, adds & configures IP Camera, Laptop Wi-Fi, and Router via GUI Modal', async ({ page }) => {
    await page.goto('./#/');
    await expect(page.locator('.device-node')).toHaveCount(18);

    // 1. Open PC1 GUI Config Modal and test visual Ping + IP reconfiguration
    await page.locator('.device-node', { has: page.locator('.name', { hasText: /^PC1$/ }) }).click();
    await page.getByTestId('sandbox-open-gui-btn').click();
    await expect(page.getByTestId('device-config-modal')).toBeVisible();
    await expect(page.getByTestId('gui-ipv4-input')).toHaveValue('192.168.10.10');

    // Test invalid IP validation (unhappy path)
    await page.getByTestId('gui-ipv4-input').fill('999.999.1.1');
    await page.getByTestId('gui-apply-ip-btn').click();
    await expect(page.getByTestId('devcfg-feedback')).toContainText(/không hợp lệ|Invalid/i);

    // Restore valid IP and apply
    await page.getByTestId('gui-ipv4-input').fill('192.168.10.15');
    await page.getByTestId('gui-apply-ip-btn').click();
    await expect(page.getByTestId('devcfg-feedback')).toContainText('192.168.10.15/24');

    // Switch to Tools tab and run visual Ping to PC3 (192.168.30.10)
    await page.getByTestId('devcfg-tab-tools').click();
    await page.getByTestId('gui-tool-target').fill('192.168.30.10');
    await page.getByTestId('gui-tool-ping-btn').click();
    await expect(page.getByTestId('gui-tool-output')).toContainText('Ping statistics for 192.168.30.10');
    await page.getByTestId('devcfg-close-btn').click();

    // Verify PC1 node displays updated IP immediately on canvas!
    await expect(page.locator('.device-node', { has: page.locator('.name', { hasText: /^PC1$/ }) })).toContainText('192.168.10.15/24');

    // 2. Add IP Camera (+ Camera), open GUI Config Modal, configure Static IP
    await page.getByTestId('add-camera-btn').click();
    await expect(page.locator('.device-node')).toHaveCount(19);
    await page.getByTestId('sandbox-open-gui-btn').click();
    await expect(page.getByTestId('camera-status-card')).toBeVisible();
    await page.getByTestId('gui-ipv4-input').fill('192.168.10.88');
    await page.getByTestId('gui-mask-input').fill('255.255.255.0');
    await page.getByTestId('gui-gateway-input').fill('192.168.10.1');
    await page.getByTestId('gui-apply-ip-btn').click();
    await expect(page.getByTestId('camera-status-card')).toContainText('rtsp://192.168.10.88:554/stream1');
    await page.getByTestId('devcfg-close-btn').click();

    // 3. Add Laptop (+ Laptop), open GUI Config Modal -> Wi-Fi tab & IP Config tab work cleanly
    await page.getByRole('button', { name: '+ Laptop' }).click();
    await page.getByTestId('sandbox-open-gui-btn').click();
    await expect(page.getByTestId('wifi-scan-btn')).toBeVisible();
    await expect(page.getByTestId('wifi-ssid-input')).toBeVisible();
    await page.getByTestId('devcfg-tab-ip').click();
    await page.getByTestId('gui-ipv4-input').fill('192.168.20.44');
    await page.getByTestId('gui-apply-ip-btn').click();
    await expect(page.getByTestId('devcfg-feedback')).toContainText('192.168.20.44/24');
    await page.getByTestId('devcfg-close-btn').click();

    // 4. Open R1 GUI Config Modal -> verify Interfaces, Routing, NAT & ACL tabs work
    await page.locator('.device-node', { has: page.locator('.name', { hasText: /^R1$/ }) }).click();
    await page.getByTestId('sandbox-open-gui-btn').click();
    for (const [section, field] of [['interfaces', 'cfg-pick-Gi0/0'], ['static', 'cfg-static-routes-add'], ['nat', 'cfg-nat-rules-add'], ['acl', 'cfg-add-ext']] as const) {
      await page.getByTestId(`cfg-nav-${section}`).click();
      await expect(page.getByTestId(field)).toBeVisible();
    }
    await page.getByTestId('devcfg-close-btn').click();
  });

  test('DataCenter Studio toolbar stays single-row with inline GUI dock + IP Camera support', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('./#/datacenter?lab=rack-42u');
    await expect(page.getByTestId('datacenter-studio')).toBeVisible();

    const toolbarMetrics = await page.evaluate(() => {
      const tb = document.querySelector('.dc-toolbar') as HTMLElement;
      return { height: tb.getBoundingClientRect().height, scrollW: tb.scrollWidth, clientW: tb.clientWidth };
    });
    expect(toolbarMetrics.height).toBeLessThanOrEqual(56);
    expect(toolbarMetrics.scrollW).toBeLessThanOrEqual(toolbarMetrics.clientW + 2);

    // Inline GUI tab in DataCenter dock works seamlessly
    await openDock(page);
    await page.getByTestId('dc-dock-tab-gui').click();
    await expect(page.locator('.dc-dock .devcfg-inline')).toBeVisible();

    // Add IP Camera from catalog and configure its IP via Inspector GUI Config modal -> verify BOTH modal AND inline dock update live!
    await openCatalog(page);
    await page.getByTestId('catalog-add-generic-ip-camera').click();
    await openDetails(page);
    await page.getByTestId('inspector-open-gui-btn').click();
    const modal = page.getByTestId('device-config-modal');
    await expect(modal.getByTestId('camera-status-card')).toBeVisible();
    await modal.getByTestId('gui-ipv4-input').fill('192.168.10.99');
    await modal.getByTestId('gui-apply-ip-btn').click();
    await expect(modal.getByTestId('camera-status-card')).toContainText('192.168.10.99');
    await modal.getByTestId('devcfg-close-btn').click();
    await expect(page.locator('.dc-dock').getByTestId('camera-status-card')).toContainText('192.168.10.99');
  });

  test('supports full Server DHCP/DNS Services, Network Printer, VoIP IP Phone, and saving/running Personal Custom Labs', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('./#/');

    // 1. Add Server -> configure DHCP Server pool + DNS record via GUI, verify CLI sync
    await page.getByRole('button', { name: '+ Server' }).click();
    await page.getByTestId('panel-mode-gui').click();
    await expect(page.getByTestId('srv-svc-dhcp')).toBeVisible();
    await page.getByTestId('srv-dhcp-pool-name').fill('OFFICE_VLAN10');
    await page.getByTestId('srv-dhcp-net').fill('192.168.10.0');
    await page.getByTestId('srv-dhcp-mask').fill('255.255.255.0');
    await page.getByTestId('srv-dhcp-gw').fill('192.168.10.1');
    await page.getByTestId('srv-dhcp-save-pool').click();
    await expect(page.getByTestId('devcfg-feedback')).toContainText('OFFICE_VLAN10');

    // Add DNS A record
    await page.getByTestId('srv-svc-dns').click();
    await page.getByTestId('srv-dns-zone').fill('office.lab');
    await page.getByTestId('srv-dns-host').fill('portal');
    await page.getByTestId('srv-dns-value').fill('192.168.10.50');
    await page.getByTestId('srv-dns-add-btn').click();
    await expect(page.getByTestId('devcfg-feedback')).toContainText('portal.office.lab');

    // Verify Server CLI reflects DHCP service ACTIVE immediately!
    await page.getByTestId('panel-mode-cli').click();
    await page.locator('.console .xterm-screen').click();
    await page.keyboard.type('dhcp status\r');
    await expect(page.locator('.console .xterm-rows')).toContainText('DHCP service: ACTIVE');

    // 2. Add Network Printer (+ Printer) & configure IP via GUI
    await page.getByTestId('add-printer-btn').click();
    await page.getByTestId('panel-mode-gui').click();
    await expect(page.getByTestId('printer-status-card')).toBeVisible();
    await page.getByTestId('gui-ipv4-input').fill('192.168.10.60');
    await page.getByTestId('gui-apply-ip-btn').click();
    await expect(page.getByTestId('printer-status-card')).toContainText('ipp://192.168.10.60:631');

    // 3. An unpowered handset cannot assign itself an extension or place a call
    await page.getByTestId('add-voip-btn').click();
    await expect(page.getByTestId('voip-status-card')).toBeVisible();
    await page.getByTestId('voip-ext-input').fill('2005');
    await expect(page.getByTestId('voip-ext-input')).toHaveValue('2005');
    await expect(page.getByTestId('voip-status-card')).toContainText('Unregistered');
    await expect(page.getByTestId('voip-status-card')).not.toContainText('Ext 2005');
    await expect(page.getByRole('button',{name:'Call',exact:true})).toBeDisabled();

    // 4. Save Sandbox topology as Personal Custom Lab -> opens live in Lab Runner & lists in My Labs!
    await page.getByTestId('sandbox-save-lab-btn').click();
    await expect(page.getByTestId('save-custom-lab-modal')).toBeVisible();
    await page.getByTestId('custom-lab-title').fill('My Office DHCP VoIP Printer Lab');
    await page.getByTestId('save-custom-lab-submit').click();
    await expect(page.locator('aside.lab-panel')).toContainText('My Office DHCP VoIP Printer Lab');

    // Verify personal lab appears inside Kho Lab -> Lab cá nhân tab!
    await page.goto('./#/labs');
    await page.getByTestId('lab-track-personal').click();
    await expect(page.getByTestId('lab-catalog')).toContainText('My Office DHCP VoIP Printer Lab');
  });
});
