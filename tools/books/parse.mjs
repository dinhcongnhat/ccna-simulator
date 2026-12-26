import { figure, inline, esc, readNet, drawNet } from './figures.mjs';
import { Bench, definition, grade, readCheck } from './run.mjs';

const cliBlock = (dev, out, cap) =>
  `<div class="cli split" data-dev="${esc(dev)}"><header>${esc(cap ?? dev)}</header><div class="rows">${out.map((r) =>
    r.kind === 'cmd' ? `<p class="c"><span>${esc(r.prompt)}</span> <b>${esc(r.text)}</b></p>` : r.kind === 'note' ? `<p class="n">${inline(r.text)}</p>` : r.kind === 'gap' ? '<p class="g">…</p>' : `<p>${esc(r.text) || ' '}</p>`).join('')}</div></div>`;

export function chapter(source, id) {
  const [, head, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source);
  const meta = { goals: [], id };
  for (const l of head.split('\n')) {
    const m = /^(\w+):\s*(.*)$/.exec(l);
    if (m) meta[m[1]] = m[1] === 'goals' ? [] : m[2];
    else if (/^- /.test(l)) meta.goals.push(l.slice(2));
  }
  const sections = [], nets = [], labs = [], answers = [];
  const state = { demo: undefined };
  let questions = 0;
  let cur;
  const open = (title, kind = '', use) => sections.push((cur = { title, kind, use, blocks: [], cmds: [] }));
  const add = (html) => { if (!cur) throw Error('Text before the first heading: ' + html); cur.blocks.push(html); };
  const lines = body.split('\n');
  let i = 0;
  const block = (rows, push) => {
    let k = 0;
    while (k < rows.length) {
      const l = rows[k];
      if (!l.trim()) { k++; continue; }
      let m;
      if (/^\s*([-*]|\d+\.)\s/.test(l)) {
        const items = [];
        while (k < rows.length && (/^\s*([-*]|\d+\.)\s/.test(rows[k]) || /^\s{2,}\S/.test(rows[k]))) {
          const x = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(rows[k]);
          if (x) items.push({ d: x[1].length >= 2 ? 1 : 0, n: /\d/.test(x[2]), v: parseInt(x[2]), t: x[3] });
          else items.at(-1).t += ' ' + rows[k].trim();
          k++;
        }
        const ord = items[0].n;
        let html = '', sub = '';
        const top = [];
        for (const it of items) it.d && top.length ? top.at(-1).sub.push(it) : top.push({ ...it, sub: [] });
        html = top.map((t) => `<li${ord ? ` value="${t.v}"` : ''}>${inline(t.t)}${t.sub.length ? `<ul>${t.sub.map((s) => `<li>${inline(s.t)}</li>`).join('')}</ul>` : ''}</li>`).join('');
        push(`<${ord ? 'ol' : 'ul'} class="split">${html}</${ord ? 'ol' : 'ul'}>`);
        continue;
      }
      if (/^\|/.test(l)) {
        const t = [];
        while (k < rows.length && /^\|/.test(rows[k])) t.push(rows[k++].trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|')));
        const [h, ...r] = t;
        push(`<table class="split"><thead><tr>${h.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${r.map((x) => `<tr>${x.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
        continue;
      }
      if ((m = /^!([!wtx]) (.*)$/.exec(l))) {
        let text = m[2];
        k++;
        while (k < rows.length && rows[k].trim() && !/^(!|[-*|]|#|\d+\.)/.test(rows[k])) text += ' ' + rows[k++].trim();
        const [cls, name] = { '!': ['note', 'Ghi nhớ'], w: ['warn', 'Cẩn thận'], t: ['tip', 'Mẹo'], x: ['real', 'Thực tế'] }[m[1]];
        push(`<aside class="${cls}"><b>${name}</b><span>${inline(text)}</span></aside>`);
        continue;
      }
      if (/^### /.test(l)) { push(`<h3>${inline(l.slice(4))}</h3>`); k++; continue; }
      let text = l.trim();
      k++;
      while (k < rows.length && rows[k].trim() && !/^(!([!wtx]) |[-*|] ?|#|\d+\. )/.test(rows[k])) text += ' ' + rows[k++].trim();
      push(`<p>${inline(text)}</p>`);
    }
  };
  const fence = (info, rows, push) => {
    const [kind, ...rest] = info.split(' ');
    const arg = rest.join(' ');
    if (kind === 'net') {
      const [name, ...cap] = rest, hidden = cap[0] === 'hidden';
      if (hidden) cap.shift();
      const net = readNet(rows);
      const demo = { id: `${id}-${name}`, title: cap.join(' ') || meta.title, net };
      demo.lab = definition(demo.id, demo.title, net);
      demo.bench = new Bench(demo.lab);
      nets.push(demo);
      state.demo = demo;
      if (cur) cur.use ??= demo.id;
      if (!hidden) push(`<figure data-kind="net">${drawNet(net, { maxH: 285 })}${cap.length ? `<figcaption>${inline(cap.join(' '))}</figcaption>` : ''}</figure>`);
      return;
    }
    if (kind === 'cli') {
      let dev = rest[0], raw = rest.includes('raw');
      let demo = state.demo;
      const other = rest.find((x) => x.startsWith('net='));
      if (other) state.demo = demo = nets.find((n) => n.id === `${id}-${other.slice(4)}`);
      if (!demo) throw Error('cli without a network');
      cur.use = demo.id;
      if (!raw) demo.bench.privileged(dev);
      const { out, commands } = demo.bench.type(dev, rows);
      cur.cmds.push(...commands.map((c) => [dev, c]));
      if (out.length) push(cliBlock(dev, out));
      return;
    }
    if (kind === 'text') { push(`<pre class="plain">${esc(rows.join('\n'))}</pre>`); return; }
    if (kind === 'code') { push(`<div class="cli split"><header>${esc(arg)}</header><div class="rows">${rows.map((r) => `<p>${esc(r) || ' '}</p>`).join('')}</div></div>`); return; }
    if (kind === 'fig') {
      const [type, ...more] = rest, opts = {};
      const cap = more.filter((w) => { const m = /^(h|log|unit)=(.*)$/.exec(w); if (m) opts[m[1]] = m[2]; return !m; }).join(' ');
      push(figure(type, rows.filter((r) => r.trim()), opts, cap));
      return;
    }
    if (kind === 'quiz') { quiz(rows); return; }
    if (kind === 'lab') { lab(arg, rows); return; }
    throw Error('Unknown block ' + info);
  };
  function quiz(rows) {
    if (!sections.some((s) => s.kind === 'quiz')) open('Câu hỏi ôn tập', 'quiz');
    else { cur = sections.find((s) => s.kind === 'quiz'); }
    for (const q of rows.join('\n').trim().split(/\n\s*\n/)) {
      const ls = q.split('\n');
      const n = ++questions;
      const opts = ls.filter((l) => /^\*?[a-f]\) /.test(l)), why = ls.filter((l) => /^= /.test(l)).map((l) => l.slice(2)).join(' ');
      const ask = ls.filter((l) => !/^(\*?[a-f]\) |= )/.test(l)).join(' ');
      const right = opts.map((o, k) => (o[0] === '*' ? 'ABCDEF'[k] : '')).filter(Boolean);
      if (!right.length || !why || opts.length < 3) throw Error('Quiz without key or explanation: ' + ask);
      cur.blocks.push(`<div class="q"><p><b>Câu ${n}.</b> ${inline(ask)}${right.length > 1 ? ` <i>(chọn ${right.length})</i>` : ''}</p><ol type="A">${opts.map((o) => `<li>${inline(o.replace(/^\*?[a-f]\) /, ''))}</li>`).join('')}</ol></div>`);
      answers.push(`<p class="ans"><b>${n}. ${right.join(', ')}</b> ${inline(why)}</p>`);
    }
  }
  function lab(info, rows) {
    const [short, title, level, minutes] = info.split('|').map((x) => x.trim());
    const parts = rows.join('\n').split(/\n---\n/);
    if (parts.length < 4) throw Error('Lab needs network, story, steps and goals: ' + short);
    const [netText, story, stepText, goals, after] = parts;
    const net = readNet(netText.split('\n').filter((l, k) => !(k === 0 && !l.trim())));
    const labId = `${id}-${short}`;
    const objectives = goals.trim().split('\n').map((g) => { const m = /^\* (.*?)\s+::\s+(.*)$/.exec(g); if (!m) throw Error('Bad goal ' + g); return { text: m[1], check: readCheck(m[2]) }; });
    const def = definition(labId, title, net, { objectives, difficulty: +level || 1, kind: +level > 2 ? 'challenge' : 'guided', briefing: story.trim(), minutes: +minutes });
    const fresh = grade(new Bench(def));
    if (fresh.complete) throw Error(`Lab ${labId} is complete before any work`);
    const no = labs.length + 1;
    open(`Lab ${no}. ${title}`, 'lab', labId);
    add(`<div class="labmeta"><span>Mã ${labId}</span><span>Mức ${'●'.repeat(+level || 1)}${'○'.repeat(3 - (+level || 1))}</span><span>${minutes} phút</span><span class="open">Mở console ngay trên trang này</span></div>`);
    block(story.trim().split('\n'), add);
    add(`<figure data-kind="net">${drawNet(net, { maxH: 235 })}</figure>`);
    add(`<ul class="goals split">${objectives.map((o) => `<li>${inline(o.text)}</li>`).join('')}</ul>`);
    const bench = new Bench(def), steps = [];
    const chunks = stepText.trim().split(/^# /m).filter((s) => s.trim());
    chunks.forEach((c, k) => {
      const [name, ...rest] = c.split('\n');
      if (!k) open(`Lab ${no} · Các bước`, 'lab', labId);
      add(`<h3 data-step="${k + 1}">Bước ${k + 1}. ${inline(name.trim())}</h3>`);
      const step = { title: name.trim(), text: '', cmds: [] };
      let buf = [], dev;
      const flush = () => {
        if (dev) {
          let raw = false, d = dev;
          if (d.endsWith('+')) (raw = true), (d = d.slice(0, -1));
          if (!raw) bench.privileged(d);
          const { out, commands } = bench.type(d, buf);
          step.cmds.push([d, commands]);
          cur.cmds.push(...commands.map((x) => [d, x]));
          if (out.length) add(cliBlock(d, out));
        } else {
          block(buf, add);
          step.text += buf.join('\n').trim() + '\n';
        }
        buf = [];
      };
      for (const l of rest) {
        const m = /^@(\S*)$/.exec(l);
        if (m) { flush(); dev = m[1] || undefined; } else buf.push(l);
      }
      flush();
      step.text = step.text.trim();
      steps.push(step);
    });
    for (const s of bench.shells.keys()) bench.privileged(s);
    bench.run.lab.objectives.forEach((o, k) => o.check.type === 'quiz' && bench.run.answers.set(k, o.check.answer));
    const { results, complete } = grade(bench);
    if (!complete) throw Error(`Lab ${labId} fails:\n` + results.filter((r) => r.status !== 'pass').map((r) => `- ${r.objective.text}: ${r.detail}`).join('\n'));
    open(`Lab ${no} · Đối chiếu kết quả`, 'lab', labId);
    add('<p>Bấm <b>Kiểm tra</b> trong khung console. Hệ thống đọc cấu hình bạn vừa làm, chạy phép thử trên chính mạng của bạn rồi so với các mục dưới đây.</p>');
    add(`<table class="split check"><thead><tr><th>Mục kiểm tra</th><th>Khi chưa làm</th><th>Khi hoàn thành</th></tr></thead><tbody>${results.map((r, k) => `<tr><td>${inline(r.objective.text)}</td><td class="${fresh.results[k].status === 'pass' ? 'ok' : 'no'}">${fresh.results[k].status === 'pass' ? 'Đạt' : fresh.results[k].status === 'untested' ? 'Chưa trả lời' : 'Chưa đạt'}</td><td class="ok">Đạt</td></tr>`).join('')}</tbody></table>`);
    if (after) { if (after.trim().length > 260) open(`Lab ${no} · Nhìn lại`, 'lab', labId); block(after.trim().split('\n'), add); }
    labs.push({ ...def, steps });
  }
  const read = (stop, push) => {
    let buf = [];
    const flush = () => { block(buf, push); buf = []; };
    while (i < lines.length) {
      const l = lines[i];
      if (stop && l.trim() === stop) break;
      const f = /^(`{3,})(\w.*)$/.exec(l);
      if (f) {
        flush();
        const rows = [];
        i++;
        while (i < lines.length && lines[i] !== f[1]) rows.push(lines[i++]);
        if (i >= lines.length) throw Error('Unclosed block ' + l);
        i++;
        fence(f[2].trim(), rows, push);
        continue;
      }
      if (!stop && /^## /.test(l)) { flush(); open(l.slice(3).trim()); i++; continue; }
      const c = /^\{\{cols ?(\d*)\}\}$/.exec(l.trim());
      if (c) {
        flush();
        i++;
        const left = [], right = [];
        read('{{|}}', (h) => left.push(h));
        i++;
        read('{{/cols}}', (h) => right.push(h));
        i++;
        push(`<div class="cols" style="grid-template-columns:${c[1] || 50}fr ${100 - (c[1] || 50)}fr"><div>${left.join('')}</div><div>${right.join('')}</div></div>`);
        continue;
      }
      if (l.trim() === '{{page}}') { flush(); push('<hr class="brk">'); i++; continue; }
      buf.push(l);
      i++;
    }
    flush();
  };
  read(undefined, add);
  // Questions go to the end, followed by their answers.
  const qi = sections.findIndex((s) => s.kind === 'quiz');
  if (qi >= 0) {
    const [q] = sections.splice(qi, 1);
    sections.push(q, { title: 'Đáp án và giải thích', kind: 'quiz', blocks: answers, cmds: [] });
  }
  return { meta, sections, nets, labs, questions };
}
