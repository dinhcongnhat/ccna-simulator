import { describe, expect, it } from 'vitest';
import { CliSession, LABS, LabRun, Pc, Router, Switch, Topology, createShell } from '@ccna-sim/engine';
import { LabSessionRuntime } from '@ccna-sim/lab-runtime';
import {
  LLM_PROVIDERS,
  askNori,
  compactRunningConfig,
  compileDataCenterContextFile,
  compileTopologyContextFile,
  fetchProviderModels,
  hideSecrets,
  networkFindings,
  networkScreen,
  questionScreen,
  redactSecrets,
  testProvider,
  type LlmProviderProfile,
  type NoriQuestion,
} from '../src/index';

describe('@ccna-sim/ai-gateway', () => {
  it('registers all 17 multi-provider definitions with valid protocols and models', () => {
    const ids = new Set(LLM_PROVIDERS.map((p) => p.id));
    for (const required of [
      'openai',
      'gemini',
      'anthropic',
      'openrouter',
      'deepinfra',
      'groq',
      'together',
      'deepseek',
      'mistral',
      'xai',
      'fireworks',
      'cerebras',
      'perplexity',
      'cohere',
      'moonshot',
      'ollama',
      'custom',
    ] as const) {
      expect(ids.has(required)).toBe(true);
    }
    for (const p of LLM_PROVIDERS) {
      expect(() => new URL(p.defaultBaseUrl)).not.toThrow();
      expect(p.models.length).toBeGreaterThan(0);
      expect(p.defaultModel.length).toBeGreaterThan(0);
    }
  });

});

const errors = (t: Topology) => networkFindings(t).filter((f) => f.severity === 'error').map((f) => f.message);

describe('what Nori sees of a network', () => {
  it('puts the marks, the findings and the devices that matter first, without secrets', () => {
    const net = new Topology();
    const r1 = net.add(new Router('R1'));
    const sw1 = net.add(new Switch('SW1'));
    const pc1 = net.add(new Pc('PC1'));
    net.connect(r1.iface('g0/0'), sw1.iface('g0/1'));
    net.connect(pc1.nic, sw1.iface('g0/2'));
    const cli = new CliSession(r1, { loggedIn: true });
    for (const l of ['enable', 'conf t', 'enable secret MySuperSecret123', 'int g0/0', 'ip address 192.168.10.1 255.255.255.0']) cli.execute(l);
    pc1.configure('192.168.10.10', 24);
    const file = compileTopologyContextFile(net, { revision: 3 });
    const text = networkScreen(file, { selected: 'R1', console: 'R1(config)#enable secret MySuperSecret123\nR1(config)#int g0/0' });
    expect(text).not.toContain('MySuperSecret123');
    expect(text).toContain('[REDACTED]');
    expect(text).toContain("R1 GigabitEthernet0/0 is cabled to SW1:GigabitEthernet0/1 but is administratively down (needs 'no shutdown').");
    expect(text).toContain('PC1 (192.168.10.10/24) has no default gateway');
    expect(text).toContain('192.168.10.1/24');
    expect(compactRunningConfig('!\nversion 15.0\nhostname SW1\n!\nenable secret abc\nend')).toBe('hostname SW1\nenable secret [REDACTED]');
    expect(hideSecrets('username a privilege 15 secret 9 x$y\nsnmp-server community pub RO\nkey chain K\n key 1\n  key-string hush\nip ospf message-digest-key 1 md5 hush')).not.toMatch(/hush|pub|x\$y/);
    expect(hideSecrets('key chain K\n key 1')).toBe('key chain K\n key 1');
  });

  it('reads the 3D room with its patch panels', () => {
    const rt = LabSessionRuntime.createVerticalSliceDemo();
    const file = compileDataCenterContextFile(rt, rt.getProjection(), null);
    expect(file.source).toBe('datacenter');
    expect(file.patchPaths?.length).toBeGreaterThan(0);
    expect(networkScreen(file)).toContain('through a patch panel');
  });

  it('keeps a large network inside the limit and still names every device', () => {
    const net = new Topology();
    for (let i = 1; i <= 60; i++) {
      const r = net.add(new Router(`R${i}`));
      const cli = new CliSession(r, { loggedIn: true });
      for (const l of ['enable', 'conf t', 'int lo0', `ip address 10.0.${i}.1 255.255.255.0`]) cli.execute(l);
    }
    const text = networkScreen(compileTopologyContextFile(net, { revision: 1 }), { question: 'Vì sao R57 không có route?' });
    expect(text.length).toBeLessThanOrEqual(22_000);
    for (let i = 1; i <= 60; i++) expect(text).toMatch(new RegExp(`\\bR${i}\\b`));
    expect(text.indexOf('### R57 ')).toBeLessThan(text.indexOf('### R1 '));
  });

  it('finds faults at both ends of a cable, between a host and its gateway, and between neighbours', () => {
    const lab = (id: string) => {
      const run = new LabRun(LABS.find((l) => l.id === id)!);
      run.applySolution();
      return run;
    };
    const ospf = lab('ospf-single-area');
    expect(errors(ospf.topology)).toEqual([]);
    const net = new Topology();
    const [a, b] = [net.add(new Switch('SW1')), net.add(new Switch('SW2'))];
    const r = net.add(new Router('R1'));
    const pc = net.add(new Pc('PC1'));
    net.connect(a.iface('g0/1'), b.iface('g0/1'));
    net.connect(r.iface('g0/0'), a.iface('g0/2'));
    net.connect(pc.nic, a.iface('g0/3'));
    const run = (d: Switch | Router, lines: string[]) => {
      const c = new CliSession(d, { loggedIn: true });
      for (const l of ['enable', 'conf t', ...lines]) c.execute(l);
    };
    run(a, ['vlan 10', 'int g0/1', 'switchport mode trunk', 'switchport trunk native vlan 99', 'int g0/3', 'switchport mode access', 'switchport access vlan 1']);
    run(b, ['vlan 10', 'int g0/1', 'switchport mode trunk', 'switchport trunk allowed vlan 1,99']);
    run(r, ['int g0/0', 'no shutdown', 'int g0/0.10', 'encapsulation dot1q 10', 'ip address 10.0.10.1 255.255.255.0']);
    pc.configure('10.0.10.5', 25, '10.0.10.1');
    const found = networkFindings(net).map((f) => f.message).join('\n');
    expect(found).toContain('Native VLAN mismatch');
    expect(found).toContain('does not carry VLAN 10');
    expect(found).toContain('has to be a trunk');
    expect(found).toContain('Mask mismatch: PC1 uses /25');
    expect(found).toContain('PC1 is plugged into SW1 GigabitEthernet0/3 in VLAN 1, but its gateway 10.0.10.1 is R1 GigabitEthernet0/0.10 in VLAN 10');
  });

  it('reports no fault in a lab that is solved', () => {
    const wrong: string[] = [];
    for (const lab of LABS) {
      const run = new LabRun(lab);
      run.applySolution();
      run.settle(60);
      run.grade({ probes: true });
      const file = compileTopologyContextFile(run.topology, { revision: 1, run });
      for (const f of file.autoFindings) if (f.severity === 'error') wrong.push(`${lab.id}: ${f.message}`);
    }
    expect(wrong).toEqual([]);
  }, 120_000);

  it('shows the official answer of a question only once it is checked', () => {
    const q = { source: 'question-bank' as const, questionId: 'q', type: 'single-choice', domainTag: '1.0', stem: 'Hosts in /26?', choices: [{ id: 'a', text: '30' }, { id: 'b', text: '62' }], correctAnswerSummary: 'B. 62' };
    expect(questionScreen({ ...q, isChecked: false })).not.toContain('Official answer: ');
    expect(questionScreen({ ...q, isChecked: true, isCorrect: false })).toContain('Official answer: B. 62');
  });
});

describe('asking Nori', () => {
  const question: NoriQuestion = { place: 'lab', action: 'diagnose', language: 'vi', question: '', context: 'SW1', history: [] };
  const own: LlmProviderProfile = { id: 'p', label: 'Groq', providerId: 'groq', model: 'm', apiKey: 'gsk_supersecretkey9988776655', transport: 'auto', temperature: 0.2, maxTokens: 800 };
  const stream = (text: string, cut = 7) =>
    new Response(new ReadableStream({
      start(c) {
        const bytes = new TextEncoder().encode(text);
        for (let i = 0; i < bytes.length; i += cut) c.enqueue(bytes.slice(i, i + cut));
        c.close();
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } });
  const fake = (reply: () => Response) => {
    const calls: { url: string; init: RequestInit }[] = [];
    return { calls, fetchImpl: (async (url: string, init: RequestInit) => (calls.push({ url, init }), reply())) as unknown as typeof fetch };
  };

  it('joins text cut anywhere, and reports the turns that are left', async () => {
    const { calls, fetchImpl } = fake(() => stream('data: {"t":"Cổng "}\n\ndata: {"t":"đúng ✓"}\n\ndata: {"done":true,"remaining":7}\n\n', 3));
    let text = '';
    expect(await askNori(question, { apiBase: '/api/v1', token: 'T', fetchImpl, onText: (t) => (text += t) })).toEqual({ ok: true, remaining: 7 });
    expect(text).toBe('Cổng đúng ✓');
    expect(calls[0]!.url).toBe('/api/v1/ai/chat');
    expect(calls[0]!.init.headers).not.toHaveProperty('X-LLM-API-Key');
    expect(String(calls[0]!.init.body)).not.toMatch(/system|instruction/i);
  });

  it('names what went wrong, and never shows the key', async () => {
    const used = fake(() => Response.json({ code: 'TRIAL_USED_UP', message: 'x' }, { status: 429 }));
    expect(await askNori(question, { apiBase: '/api/v1', fetchImpl: used.fetchImpl, onText: () => {} })).toMatchObject({ ok: false, code: 'TRIAL_USED_UP' });
    const gateway = fake(() => new Response('<html>429</html>', { status: 429 }));
    expect(await askNori(question, { apiBase: '/api/v1', fetchImpl: gateway.fetchImpl, onText: () => {} })).toMatchObject({ ok: false, code: 'TOO_FAST' });
    const cut = fake(() => stream('data: {"t":"Một nửa"}\n\n'));
    expect(await askNori(question, { apiBase: '/api/v1', fetchImpl: cut.fetchImpl, onText: () => {} })).toMatchObject({ ok: false, code: 'UPSTREAM_ERROR' });
    const bad = fake(() => Response.json({ code: 'AUTH_INVALID', message: `Bad key ${own.apiKey}` }, { status: 401 }));
    const res = await askNori(question, { apiBase: '/api/v1', own, fetchImpl: bad.fetchImpl, onText: () => {} });
    expect(res).toMatchObject({ ok: false, code: 'AUTH_INVALID' });
    expect(JSON.stringify(res)).not.toContain('supersecret');
    expect((bad.calls[0]!.init.headers as Record<string, string>)['X-LLM-API-Key']).toBe(own.apiKey);
    expect(String(bad.calls[0]!.init.body)).not.toContain('supersecret');
    expect(redactSecrets('Bearer sk-proj-abc1234567890123')).not.toContain('abc123');
  });

  it('sends a local model straight to the computer of the learner, and nothing else', async () => {
    const { calls, fetchImpl } = fake(() => stream('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n'));
    const local = { ...own, providerId: 'ollama' as const, apiKey: '' };
    let text = '';
    expect(await askNori(question, { apiBase: '/api/v1', own: local, fetchImpl, onText: (t) => (text += t) })).toEqual({ ok: true });
    expect(text).toBe('OK');
    expect(calls[0]!.url).toBe('http://localhost:11434/v1/chat/completions');
    const setup = fake(() => Response.json({ ok: true, models: [{ id: 'm1' }] }));
    expect(await testProvider(own, { apiBase: '/api/v1', fetchImpl: setup.fetchImpl })).toEqual({ ok: true });
    expect(await fetchProviderModels(own, { apiBase: '/api/v1', fetchImpl: setup.fetchImpl })).toEqual({ ok: true, models: [{ id: 'm1' }] });
    expect(setup.calls.map((c) => c.url)).toEqual(['/api/v1/llm/test', '/api/v1/llm/models']);
    const off = async () => { throw new TypeError('Failed to fetch'); };
    expect(await testProvider(local, { apiBase: '/api/v1', fetchImpl: off })).toMatchObject({ ok: false, code: 'LOCAL_UNREACHABLE' });
    expect(await testProvider(own, { apiBase: '/api/v1', fetchImpl: off })).toMatchObject({ ok: false, code: 'NETWORK_ERROR' });
  });

  it('says that the key is wrong when it cannot be one, and sends nothing', async () => {
    const { calls, fetchImpl } = fake(() => Response.json({ ok: true }));
    const typed = { ...own, apiKey: 'khóa của mình' };
    for (const res of [await testProvider(typed, { apiBase: '/api/v1', fetchImpl }), await fetchProviderModels(typed, { apiBase: '/api/v1', fetchImpl }), await askNori(question, { apiBase: '/api/v1', own: typed, fetchImpl, onText: () => {} })]) expect(res).toMatchObject({ ok: false, code: 'AUTH_INVALID' });
    expect(calls).toHaveLength(0);
  });
});
