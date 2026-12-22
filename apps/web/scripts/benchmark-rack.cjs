const { chromium } = require('playwright');
const path = require('node:path');
const assert = require('node:assert/strict');
const base = process.env.VITE_URL || 'http://127.0.0.1:5182';
const domain = '/@fs' + path.resolve(__dirname, '../../../packages/lab-domain/src/index.ts');
const output = process.env.OUTPUT_DIR || path.resolve(__dirname, '../test-results');
(async () => {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') console.log(m.text().slice(0, 170));
    });
    await page.goto(base + '/#/datacenter');
    await page.waitForFunction(() => document.querySelector('.r3d-container canvas')?.studioRenderer?.().controls, null, { timeout: 60000 });
    await page.waitForTimeout(1800);
    const sample = await page.evaluate(async () => {
      const { useStudio } = await import('/src/state/studio.ts');
      const { useUiPrefs } = await import('/src/i18n/locale.ts');
      window.studio = useStudio;
      window.theme = useUiPrefs;
      window.scene = () => document.querySelector('.r3d-container canvas').studioRenderer();
      const store = useStudio.getState();
      store.loadVerticalSliceDemo();
      const dispatch = store.dispatch;
      for (const d of useStudio.getState().projection.devices) dispatch({ type: 'device.remove', deviceId: d.id });
      for (let i = 1; i <= 10; i++)
        dispatch({
          type: 'device.create',
          deviceId: 's' + i,
          hostname: 'ACC' + i,
          profileId: 'generic-switch-48',
          placement: { rackId: 'rack1', startU: 15 + i, mountFace: 'front' },
        });
      for (let i = 1; i <= 2; i++) dispatch({ type: 'device.optic', deviceId: 's' + i, portId: 'sfp1', fiber: 'sm' });
      for (const [portId, media] of [
        ['sfp1', 'fiber-sm'],
        ['eth43', 'copper-crossover'],
      ])
        dispatch({ type: 'cable.connect', cableId: 'c' + portId, a: { deviceId: 's1', portId }, b: { deviceId: 's2', portId }, media });
      const state = useStudio.getState();
      return [state.lastError, state.projection.devices.length, state.projection.cables.length, state.projection.racks[0]];
    });
    assert.deepEqual(sample.slice(0, 3), [undefined, 10, 2]);
    assert.equal(sample[3].units, 42);
    await page.waitForTimeout(1800);
    for (const low of [false, true]) {
      await page.evaluate((low) => window.studio.getState().setLowQuality(low), low);
      await page.waitForTimeout(1100);
      const stats = await page.evaluate(async () => {
        const { gl, scene: world, camera, controls } = window.scene();
        const start = performance.now();
        let draws = 0;
        for (let i = 0; i < 15; i++) {
          await new Promise(requestAnimationFrame);
          camera.position.x += 0.001;
          camera.lookAt(controls.target);
          gl.render(world, camera);
          draws = Math.max(draws, gl.info.render.calls);
        }
        return { draws, fps: 15000 / (performance.now() - start) };
      });
      console.log({ low, ...stats });
      assert(stats.draws > 0 && stats.draws < 300);
    }
    await page.evaluate(() => window.studio.getState().setLowQuality(false));
    await page.waitForTimeout(1100);
    await page.evaluate(async (moduleUrl) => {
      const { placementCenterYMm, RAIL_FRONT_INSET_MM } = await import(moduleUrl);
      const { controls, camera, invalidate } = window.scene();
      const y = placementCenterYMm(16, 1) / 1000 + 0.012;
      const z = (window.studio.getState().projection.racks[0].depthMm / 2 - RAIL_FRONT_INSET_MM) / 1000;
      controls.minDistance = 0.05;
      controls.target.set(0.135, y, z);
      camera.position.set(0.199, y + 0.025, z + 0.185);
      controls.update();
      invalidate();
    }, domain);
    for (const theme of ['light', 'dark']) {
      await page.evaluate((theme) => window.theme.getState().setTheme(theme), theme);
      await page.waitForTimeout(1200);
      await page.locator('.r3d-container').screenshot({ path: path.join(output, 'rack-' + theme + '.png'), timeout: 20000 });
    }
    console.log('close', await page.evaluate(() => window.scene().gl.info.render.calls));
    await page.goto(base + '/#/login');
    await page.waitForTimeout(1000);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
