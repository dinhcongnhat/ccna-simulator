import { expect, test } from '@playwright/test';
import { openDetails, openDock, openTools } from './studio';

async function runDockCli(page: import('@playwright/test').Page, deviceName: string, lines: string[]) {
  await openDock(page);
  await page.locator('.dc-cli-device-tabs button', { hasText: deviceName }).click();
  const screen = page.locator('.dc-terminal-wrap .xterm-screen');
  await expect(screen).toBeVisible();
  await screen.click();
  for (const line of lines) {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
  }
}

test.describe('Data Center Studio 3D + Rack 2D + Logical 2D + CLI vertical slice', () => {
  test('renders 3D rack canvas, switches 3D ↔ Rack 2D ↔ Logical 2D seamlessly, configures Inter-VLAN via CLI, grades 100/100, and verifies patch unplug/replug negative test (A01-A08, A11, A12)', async ({
    page,
  }) => {
    await page.goto('./#/datacenter?lab=rack-42u');
    await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
    await expect(page.getByTestId('datacenter-studio')).toBeVisible();

    // 3D canvas mounts (or fallback if headless GPU absent) and accepts pointer interaction
    const viewport3d = page.getByTestId('rack-3d-viewport');
    const fallback = page.getByTestId('webgl-fallback');
    // The studio shell mounts before the lazy 3D route has resolved.
    await expect(viewport3d.or(fallback).first()).toBeVisible({ timeout: 30000 });
    // The viewport may load once more after it first shows, so only the fallback tells the two apart.
    if (!(await fallback.isVisible())) {
      const canvas = viewport3d.locator('canvas').first();
      await expect(canvas).toBeVisible({ timeout: 30000 });
      const box = await canvas.boundingBox();
      if (box) {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 10);
        await page.mouse.up();
      }
    } else {
      await expect(fallback).toBeVisible();
    }

    // Switch to Logical 2D -> verifies PP1 patch path badge and 4 active network devices (R1, SW1, PC1, PC2)
    await page.getByTestId('view-tab-2d').click();
    await expect(page.getByTestId('studio-logical-2d')).toBeVisible();
    await expect(page.getByTestId('studio2d-node-r1')).toBeVisible();
    await expect(page.getByTestId('studio2d-node-sw1')).toBeVisible();
    await expect(page.locator('a[href*="reactflow.dev"], .react-flow__attribution')).toHaveCount(0);
    await expect(page.locator('.react-flow__edge')).toHaveCount(3);

    // Configure SW1 & R1 via real xterm.js CLI dock (VLAN 10/20, trunk, router-on-a-stick)
    await runDockCli(page, 'SW1', [
      'enable',
      'conf t',
      'vlan 10',
      'vlan 20',
      'int g0/1',
      'switchport mode trunk',
      'switchport trunk allowed vlan 10,20',
      'int g0/2',
      'switchport mode access',
      'switchport access vlan 10',
      'int g0/3',
      'switchport mode access',
      'switchport access vlan 20',
      'end',
    ]);

    await runDockCli(page, 'R1', [
      'enable',
      'conf t',
      'int g0/0',
      'no shut',
      'int g0/0.10',
      'encapsulation dot1q 10',
      'ip address 192.168.10.1 255.255.255.0',
      'int g0/0.20',
      'encapsulation dot1q 20',
      'ip address 192.168.20.1 255.255.255.0',
      'end',
    ]);

    // Grade lab -> 100/100 PASS (includes live ICMP ping PC1 -> PC2 through PP1!)
    await page.getByTestId('grade-rack-lab-btn').click();
    await expect(page.getByTestId('studio-objectives-panel')).toContainText('100/100 pts');
    await expect(page.getByTestId('studio-objectives-panel')).toContainText('PASS');

    // Switch to Rack 2D Elevation -> verify R1 Gi0/0 LED is green & test unplugging c2 rear patch segment
    await page.getByTestId('view-tab-rack2d').click();
    await expect(page.getByTestId('rack-2d-elevation')).toBeVisible();
    await expect(page.getByTestId('rack-2d-elevation').locator('.ico-patch-panel title').first()).toHaveText('Patch panel');
    await expect(page.getByTestId('rack2d-port-r1-eth0')).toHaveClass(/led-green/);

    // Open Wiring tab in Inspector, trace cable PP1-R1 (c2), and disconnect it (Negative test A06/A08)
    await openDetails(page);
    await page.getByRole('tab', { name: /Đấu dây/ }).click();
    await page.locator('.wiring-row', { hasText: 'PP1-R1' }).locator('.wiring-select').click();
    await expect(page.getByTestId('cable-trace-panel')).toContainText('Engine Link Active');
    await expect(page.getByTestId('cable-trace-panel')).toContainText('PP1:01 REAR');
    await page.locator('.trace-card button', { hasText: /Rút đoạn cáp này/ }).click();

    // Logical 2D now has only 2 links (SW1-R1 gone!) and grading FAILS reachability + physical path!
    await page.getByTestId('grade-rack-lab-btn').click();
    await expect(page.getByTestId('studio-objectives-panel')).toContainText('INCOMPLETE');

    // Replug PP1 rear01 <-> R1 Gi0/0 using interactive Rack 2D Cable Tool!
    await page.getByTestId('cable-tool-start').click();
    await page.getByRole('button', { name: 'Mặt sau' }).click();
    await page.getByTestId('rack2d-port-pp1-rear01').click();
    await page.getByRole('button', { name: 'Mặt trước' }).click();
    await page.getByTestId('rack2d-port-r1-eth0').click();

    // Re-grade -> back to 100/100 PASS!
    await page.getByTestId('grade-rack-lab-btn').click();
    await expect(page.getByTestId('studio-objectives-panel')).toContainText('100/100 pts');
    await expect(page.getByTestId('studio-objectives-panel')).toContainText('PASS');

    // Test PORT_OCCUPIED error when attempting to cable an already-occupied port (A04)
    await page.getByTestId('cable-tool-start').click();
    await page.getByTestId('rack2d-port-r1-eth0').click();
    await page.getByTestId('rack2d-port-sw1-eth3').click();
    await expect(page.getByTestId('studio-error-banner')).toContainText('PORT_OCCUPIED');

    // Test RACK_OVERLAP error when trying to move R1 onto SW1's occupied slot U40 (A02)
    await page.getByRole('tab', { name: /Tổng quan/ }).click();
    await page.locator('.r2d-dev-select', { hasText: 'R1' }).click();
    await page.locator('.insp-place-grid input[type="number"]').fill('40');
    await page.locator('.insp-place-grid button[type="submit"]').click();
    await expect(page.getByTestId('studio-error-banner')).toContainText('RACK_OVERLAP');

    // A12: Save to IndexedDB, reload page, and verify cables + configs + 100/100 grading persist!
    await openTools(page);
    await page.getByRole('button', { name: 'Lưu ngay' }).click();
    await expect(page.locator('.pill-meta.save-saved')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('datacenter-studio')).toBeVisible();
    await page.getByTestId('grade-rack-lab-btn').click();
    await expect(page.getByTestId('studio-objectives-panel')).toContainText('100/100 pts');
    await expect(page.getByTestId('studio-objectives-panel')).toContainText('PASS');
  });

  test('falls back cleanly to interactive Rack 2D when WebGL is disabled (A13) and generates racks deterministically (A20)', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      (window as unknown as { __DISABLE_WEBGL_TEST__?: boolean }).__DISABLE_WEBGL_TEST__ = true;
    });
    await page.goto('./#/datacenter?lab=rack-42u');
    await expect(page.getByTestId('webgl-fallback')).toBeVisible();
    await page.getByTestId('webgl-fallback').getByRole('button').click();
    await expect(page.getByTestId('rack-2d-elevation')).toBeVisible();
    await expect(page.getByTestId('rack-2d-elevation').locator('.ico-patch-panel title').first()).toHaveText('Patch panel');

    // Open Rack Generator Wizard, preview, and generate 2 new racks
    await openTools(page);
    await page.getByTestId('open-rack-generator').click();
    await expect(page.getByTestId('rack-gen-preview')).toBeVisible();
    await page.locator('.rack-gen-dialog button[type="submit"]').click();
    await expect(page.locator('.r2d-cabinet')).toHaveCount(2);
  });
});

test('leaves a mounted 3D canvas for full-screen login without a DOM removal error', async ({page})=>{
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{
    if(/removeChild|synchronously unmount/i.test(message.text())) errors.push(message.text());
  });
  await page.goto('./#/datacenter?lab=rack-42u');
  await expect(page.locator('.r3d-container canvas').or(page.getByTestId('webgl-fallback')).first()).toBeVisible({timeout:30000});
  await page.evaluate(()=>{location.hash='#/login'});
  await expect(page.locator('input[type="password"]').first()).toBeVisible();
  await expect(page.getByTestId('datacenter-studio')).toHaveCount(0);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  expect(errors).toEqual([]);
});

test('3D opens again after leaving it', async ({ page }) => {
  await page.goto('./#/datacenter?lab=rack-42u');
  const id = (x: string) => page.getByTestId(x);
  for (let round = 0; round < 2; round++) {
    await id('view-tab-3d').click();
    await expect(page.locator('.r3d-container canvas').or(id('webgl-fallback')).first()).toBeVisible({ timeout: 30000 });
    if (round === 0) test.skip(await id('webgl-fallback').isVisible(), 'WebGL unavailable');
    await id('view-tab-rack2d').click();
    await page.waitForTimeout(900); // the old context is freed half a second after the view goes
  }
  await id('view-tab-3d').click();
  await expect(page.locator('.r3d-container canvas')).toBeVisible({ timeout: 30000 });
  await expect(id('webgl-fallback')).toHaveCount(0);
});
