// Original drawings for the textbooks. Every figure is generated from a few lines of text in the chapter.
export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const inline = (s) =>
  esc(s)
    .replace(/`([^`]+)`/g, (_, c) => `<code>${c}</code>`)
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/__([^_]+)__/g, '<i>$1</i>');
const strip = (s) => s.replace(/`|\*\*|__/g, '');
const C = { ink: '#10233f', mut: '#55708f', line: '#8aa3bf', bg: '#f3f8fe', a: 'var(--accent)', soft: 'var(--soft)' };
const palette = ['#0b72d9', '#0e9f8e', '#7a4fd6', '#d9730b', '#c2356b', '#4b6b8a', '#2f8f3a', '#a07800'];

const box = (w, h, extra = '') => `<rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" rx="6" class="dev"/>${extra}`;
const lamp = (x, y) => `<circle cx="${x}" cy="${y}" r="1.7" class="lamp"/>`;
export function icon(kind) {
  switch (kind) {
    case 'router':
      return box(48, 30, `<path class="dl" d="M-16 -5H4M0 -9L5 -5L0 -1M16 6H-4M0 2L-5 6L0 10"/>${lamp(-18, 9)}${lamp(18, -9)}`);
    case 'switch':
    case 'l3switch':
      return box(62, 22, `<path class="dl" d="${[-24, -16, -8, 0, 8, 16].map((x) => `M${x} -3h5v6h-5z`).join('')}"/>${lamp(26, 0)}${kind === 'l3switch' ? '<text class="tiny" y="-14">L3</text>' : ''}`);
    case 'pc':
      return `<rect x="-19" y="-17" width="38" height="25" rx="3" class="dev"/><path class="dl" d="M-6 8V14M6 8V14M-13 15H13M-13 -10H4M-13 -4H-2"/>`;
    case 'laptop':
      return `<rect x="-16" y="-15" width="32" height="21" rx="3" class="dev"/><path class="dev" d="M-23 9H23L19 15H-19Z"/>`;
    case 'server':
      return `<rect x="-14" y="-20" width="28" height="38" rx="3" class="dev"/><path class="dl" d="M-9 -12H9M-9 -5H9M-9 2H9"/>${lamp(8, 11)}`;
    case 'firewall':
      return box(46, 32, `<path class="dl" d="M-23 -5H23M-23 5H23M-8 -16V-5M8 -16V-5M0 -5V5M-14 -5V5M14 -5V5M-8 5V16M8 5V16"/>`);
    case 'ap':
      return `<rect x="-20" y="2" width="40" height="12" rx="6" class="dev"/><path class="dl" d="M-7 -4A10 10 0 0 1 7 -4M-13 -9A18 18 0 0 1 13 -9M0 1V2"/>${lamp(12, 8)}`;
    case 'wlc':
      return box(54, 24, `<path class="dl" d="M-18 4A8 8 0 0 1 -6 4M-22 0A14 14 0 0 1 -2 0M6 -4H20M6 3H16"/>`);
    case 'phone':
      return `<rect x="-17" y="-14" width="34" height="28" rx="4" class="dev"/><path class="dl" d="M-12 -9V9M-6 -8H12V-1H-6ZM-5 4H-2M2 4H5M9 4H12M-5 9H-2M2 9H5M9 9H12"/>`;
    case 'printer':
      return `<rect x="-20" y="-7" width="40" height="18" rx="3" class="dev"/><path class="dl" d="M-12 -7V-17H12V-7M-12 5H12V16H-12Z"/>`;
    case 'cloud':
    case 'internet':
      return `<path class="dev" d="M-24 13A11 11 0 0 1 -24 -8A15 15 0 0 1 3 -16A12 12 0 0 1 24 -6A10 10 0 0 1 24 13Z"/>`;
    case 'mobile':
      return `<rect x="-9" y="-17" width="18" height="33" rx="3" class="dev"/><path class="dl" d="M-3 12H3"/>`;
    case 'hub':
      return box(56, 20, `<path class="dl" d="M-18 0H18M-13 -4L-18 0L-13 4M13 -4L18 0L13 4"/>`);
    case 'user':
      return `<circle cx="0" cy="-9" r="7" class="dev"/><path class="dev" d="M-14 15A14 14 0 0 1 14 15Z"/>`;
    case 'attacker':
      return `<circle cx="0" cy="-9" r="7" class="dev bad"/><path class="dev bad" d="M-14 15A14 14 0 0 1 14 15Z"/><path class="dl" d="M-7 -10H7"/>`;
    default:
      return box(52, 28);
  }
}
const GX = 165, GY = 104;
/** Reads "NAME kind x,y ..." and "A p - B p" lines. Coordinates are grid cells. */
export function readNet(lines) {
  const net = { devices: [], links: [], zones: [], notes: [], extra: new Map() };
  let seed, file;
  for (const raw of lines) {
    const l = raw.trimEnd();
    // `@S file=site.yml`: the lines below are a file on that server, kept as they are.
    if (file && !/^@/.test(l)) { file.files[file.name] += l + '\n'; continue; }
    file = undefined;
    if (seed && !/^@/.test(l)) { seed.config = (seed.config ? seed.config + '\n' : '') + l.trim(); continue; }
    const t = l.trim();
    if (!t) continue;
    let m;
    if ((m = /^@(\S+) file=(\S+)$/.exec(t))) {
      const d = net.devices.find((x) => x.hostname === m[1]);
      if (!d) throw Error('Unknown device ' + t);
      d.files ??= {};
      d.files[m[2]] = '';
      file = { files: d.files, name: m[2] };
      seed = undefined;
      continue;
    }
    if ((m = /^@(\S*)$/.exec(t))) {
      seed = m[1] ? net.devices.find((d) => d.hostname === m[1]) : undefined;
      if (m[1] && !seed) throw Error('Unknown device ' + t);
      continue;
    }
    if ((m = /^zone\s+([\d.-]+),([\d.-]+),([\d.-]+),([\d.-]+)\s*(\d?)\s*(.*)$/.exec(t))) { net.zones.push({ x1: +m[1], y1: +m[2], x2: +m[3], y2: +m[4], c: +(m[5] || 0), label: m[6] }); continue; }
    if ((m = /^note\s+([\d.-]+),([\d.-]+)\s+(.*)$/.exec(t))) { net.notes.push({ x: +m[1], y: +m[2], text: m[3] }); continue; }
    if ((m = /^(\S+)(?:\s+([^\s-]\S*))?\s+(-|=|\.\.|~)\s+(\S+)(?:\s+([^\s:]\S*))?(?:\s*:\s*(.*))?$/.exec(t))) { net.links.push({ a: m[1], ap: m[2], style: m[3], b: m[4], bp: m[5], label: m[6] }); continue; }
    if ((m = /^(\S+)\s+(\w+)\s+([\d.-]+),([\d.-]+)\s*(.*)$/.exec(t))) {
      const d = { hostname: m[1], kind: m[2], at: [Math.round(+m[3] * GX), Math.round(+m[4] * GY)] };
      const x = { label: undefined, look: undefined };
      for (const w of m[5].match(/\w+="[^"]*"|\S+/g) ?? []) {
        const kv = /^(\w+)=(.*)$/.exec(w);
        if (!kv) d.ip = w;
        else {
          const v = kv[2].replace(/^"|"$/g, '');
          const k = { gw: 'gateway', gw6: 'gateway6', v6: 'ipv6' }[kv[1]] ?? kv[1];
          if (k === 'label' || k === 'look') x[k] = v;
          else d[k] = /^[[{]/.test(v) ? JSON.parse(v) : v === 'true' ? true : /^\d+$/.test(v) && k !== 'dns' ? +v : v;
        }
      }
      net.extra.set(d.hostname, x);
      net.devices.push(d);
      continue;
    }
    throw Error('Bad network line: ' + t);
  }
  return net;
}
export function drawNet(net, { maxH = 300, compact = false } = {}) {
  const at = new Map(net.devices.map((d) => [d.hostname, d.at]));
  const xs = net.devices.map((d) => d.at[0]), ys = net.devices.map((d) => d.at[1]);
  for (const z of net.zones) xs.push(z.x1 * GX, z.x2 * GX), ys.push(z.y1 * GY, z.y2 * GY - 18);
  for (const n of net.notes) xs.push(n.x * GX), ys.push(n.y * GY);
  const x0 = Math.min(...xs) - 74, y0 = Math.min(...ys) - 36, w = Math.max(...xs) - x0 + 74, h = Math.max(...ys) - y0 + 52;
  let s = '';
  for (const z of net.zones) {
    const c = palette[z.c % palette.length];
    s += `<rect x="${z.x1 * GX}" y="${z.y1 * GY}" width="${(z.x2 - z.x1) * GX}" height="${(z.y2 - z.y1) * GY}" rx="12" fill="${c}" fill-opacity=".08" stroke="${c}" stroke-opacity=".6" stroke-dasharray="5 4"/><text x="${z.x1 * GX + 9}" y="${z.y1 * GY + 16}" class="zone" fill="${c}">${esc(z.label)}</text>`;
  }
  let labels = '';
  for (const l of net.links) {
    const A = at.get(l.a), B = at.get(l.b);
    if (!A || !B) throw Error(`Link to unknown device: ${l.a} - ${l.b}`);
    const twins = net.links.filter((o) => (o.a === l.a && o.b === l.b) || (o.a === l.b && o.b === l.a));
    const k = twins.indexOf(l) - (twins.length - 1) / 2, len = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1;
    const flat = Math.abs(B[0] - A[0]) >= Math.abs(B[1] - A[1]);
    const nx = (-(B[1] - A[1]) / len) * 22 * k, ny = ((B[0] - A[0]) / len) * 22 * k;
    const a = [A[0] + nx, A[1] + ny], b = [B[0] + nx, B[1] + ny];
    s += `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" class="lk ${{ '=': 'thick', '..': 'dash', '~': 'air' }[l.style] ?? ''}"/>`;
    const f = Math.min(0.42, (flat ? 52 : 40) / len);
    const put = (t, name) => name && (labels += `<text x="${a[0] + (b[0] - a[0]) * t + (flat ? 0 : 5)}" y="${a[1] + (b[1] - a[1]) * t + (flat ? -5 : 4)}" class="pt" text-anchor="${flat ? 'middle' : 'start'}">${esc(name)}</text>`);
    put(f, l.ap); put(1 - f, l.bp);
    if (l.label) labels += `<text x="${(a[0] + b[0]) / 2 + (flat ? 0 : 8)}" y="${(a[1] + b[1]) / 2 + (flat ? 15 : 4)}" class="ll" text-anchor="${flat ? 'middle' : 'start'}">${esc(l.label)}</text>`;
  }
  for (const d of net.devices) {
    const x = net.extra?.get(d.hostname) ?? {};
    const sub = x.label ?? (typeof d.ip === 'string' ? d.ip : undefined);
    const look = x.look ?? (d.printer ? 'printer' : d.voip ? 'phone' : d.wireless ? 'laptop' : d.kind);
    s += `<g transform="translate(${d.at[0]} ${d.at[1]})">${icon(look)}<text y="31" class="nm">${esc(d.hostname.replace(/_/g, ' '))}</text>${sub ? sub.split('\\n').map((t, i) => `<text y="${43 + i * 12}" class="sb">${esc(t)}</text>`).join('') : ''}</g>`;
  }
  for (const n of net.notes) labels += `<text x="${n.x * GX}" y="${n.y * GY}" class="ll" text-anchor="middle">${esc(n.text)}</text>`;
  const scale = Math.min(compact ? 420 / w : 864 / w, maxH / h, 1.25);
  return `<svg class="net" viewBox="${x0} ${y0} ${w} ${h}" width="${w * scale}" height="${h * scale}">${s}${labels}</svg>`;
}

const wrap = (text, max) => {
  const out = [];
  for (const part of strip(text).split('\\n')) {
    let line = '';
    for (const w of part.split(' ')) {
      if (line && (line + ' ' + w).length > max) out.push(line), (line = w);
      else line = line ? line + ' ' + w : w;
    }
    out.push(line);
  }
  return out;
};
const text = (x, y, lines, cls, anchor = 'middle', lh = 15) => lines.map((t, i) => `<text x="${x}" y="${y + i * lh}" class="${cls}" text-anchor="${anchor}">${esc(t)}</text>`).join('');

const kinds = {
  topo: (lines, o) => drawNet(readNet(lines), { maxH: +(o.h ?? 300) }),
  /** Header layout: "name | bits | note", "--" starts a new row. */
  fields(lines, o) {
    const rows = [[]];
    for (const l of lines) l.trim() === '--' ? rows.push([]) : rows.at(-1).push(l.split('|').map((x) => x.trim()));
    const unit = o.unit ?? 'bit', W = 860;
    let n = 0;
    return `<div class="fields">${rows.map((r) => {
      const total = r.reduce((s, f) => s + (+f[1] || 1), 0) || 1;
      return `<div class="frow">${r.map((f) => {
        const share = Math.max((+f[1] || 1) / total, 0.075);
        return `<div style="flex:${share} 1 0;--c:${palette[n++ % palette.length]}"><b>${inline(f[0])}</b>${f[1] && unit !== 'none' ? `<small>${f[1]} ${unit}</small>` : ''}${f[2] ? `<span>${inline(f[2])}</span>` : ''}</div>`;
      }).join('')}</div>`;
    }).join('')}</div>`;
  },
  /** Message sequence. */
  seq(lines) {
    const who = lines[0].split(',').map((x) => x.trim()), W = 860, step = W / who.length, X = (n) => { const i = who.indexOf(n); if (i < 0) throw Error('seq: unknown ' + n); return step * (i + 0.5); };
    let y = 48, s = '', msgs = '';
    for (const l of lines.slice(1)) {
      let m;
      if ((m = /^note (.+?):\s*(.*)$/.exec(l.trim()))) {
        const t = wrap(m[2], Math.min(60, Math.floor(step * 1.1 / 6.6))), wd = Math.max(...t.map((x) => x.length)) * 6.7 + 18, cx = Math.min(W - wd / 2 - 2, Math.max(wd / 2 + 2, X(m[1])));
        msgs += `<rect x="${cx - wd / 2}" y="${y - 8}" width="${wd}" height="${t.length * 15 + 8}" rx="5" class="nb"/>${text(cx, y + 6, t, 'nt')}`;
        y += t.length * 15 + 18;
      } else if ((m = /^(?:x )?(.+?)\s*(>>|>)\s*(.+?):\s*(.*)$/.exec(l.trim()))) {
        const a = X(m[1]), b = X(m[3]), d = b > a ? 1 : -1, t = wrap(m[4], Math.max(18, Math.floor(Math.abs(b - a) / 6.6)));
        msgs += text((a + b) / 2, y, t, 'nt');
        y += (t.length - 1) * 15 + 7;
        // `x A > B: …` is a message that never arrives: the arrow stops at a cross.
        if (/^x /.test(l.trim())) { const c = a + (b - a) * 0.62; msgs += `<path class="ar" d="M${a} ${y}H${c}"/><path class="lost" d="M${c - 6} ${y - 6}l12 12m0 -12l-12 12"/>`; }
        else msgs += `<path class="ar ${m[2] === '>>' ? 'dash' : ''}" d="M${a} ${y}H${b - 2 * d}"/><path class="hd" d="M${b} ${y}l${-9 * d} -5v10z"/>`;
        y += 21;
      } else throw Error('Bad seq line ' + l);
    }
    who.forEach((n, i) => { const x = step * (i + 0.5), w = Math.max(70, n.length * 8 + 22); s += `<line x1="${x}" y1="28" x2="${x}" y2="${y}" class="life"/><rect x="${x - w / 2}" y="2" width="${w}" height="26" rx="6" class="who"/><text x="${x}" y="20" class="wn" text-anchor="middle">${esc(n)}</text>`; });
    const k = Math.min(1, 372 / (y + 6));
    return `<svg class="seq" viewBox="0 0 ${W} ${y + 6}" width="${W * k}" height="${(y + 6) * k}">${s}${msgs}</svg>`;
  },
  /** Stacked layers: "name | description | tag". */
  layers: (lines) => `<div class="layers">${lines.map((l, i) => { const [a, b, c] = l.split('|').map((x) => x.trim()); return `<div style="--c:${palette[i % palette.length]}"><b>${inline(a)}</b><span>${inline(b ?? '')}</span>${c ? `<em>${inline(c)}</em>` : ''}</div>`; }).join('')}</div>`,
  /** Boxes joined by arrows: "title | description". */
  chain: (lines) => `<div class="chain">${lines.map((l, i) => { const [a, b] = l.split('|').map((x) => x.trim()); return `<div><i>${i + 1}</i><b>${inline(a)}</b>${b ? `<span>${inline(b)}</span>` : ''}</div>`; }).join('<u></u>')}</div>`,
  bars(lines, o) {
    const rows = lines.map((l) => l.split('|').map((x) => x.trim())), top = Math.max(...rows.map((r) => (o.log ? Math.log10(+r[1] + 1) : +r[1])));
    return `<div class="bars">${rows.map((r, i) => `<div><b>${inline(r[0])}</b><span><i style="width:${Math.max(1.5, ((o.log ? Math.log10(+r[1] + 1) : +r[1]) / top) * 100)}%;background:${palette[i % palette.length]}"></i></span><em>${inline(r[2] ?? r[1])}</em></div>`).join('')}</div>`;
  },
  /** "label | 192.168.10.14/26": the address in binary, network part and host part apart. */
  bits: (lines) => `<table class="bits">${lines.map((l) => {
    const [label, v] = l.split('|').map((x) => x.trim()), [ip, p] = v.split('/');
    const b = ip.split('.').map((x) => (+x).toString(2).padStart(8, '0')).join(''), n = p === undefined ? 32 : +p;
    return `<tr><th>${inline(label)}</th><td>${[...b].map((c, i) => `<s class="${p === undefined ? '' : i < n ? 'n' : 'h'}${i && i % 8 === 0 ? ' g' : ''}">${c}</s>`).join('')}</td><td class="dec">${ip}${p === undefined ? '' : '/' + p}</td></tr>`;
  }).join('')}</table>`,
  /** Indented outline as a tree. */
  tree(lines) {
    const rows = lines.map((l) => ({ d: /^ */.exec(l)[0].length / 2, t: l.trim() }));
    return `<div class="tree">${rows.map((r) => { const [a, b] = r.t.split('|').map((x) => x.trim()); return `<div style="margin-left:${r.d * 44}px" class="t${Math.min(r.d, 3)}"><b>${inline(a)}</b>${b ? ` <span>${inline(b)}</span>` : ''}</div>`; }).join('')}</div>`;
  },
};
export function figure(kind, lines, opts, caption) {
  if (!kinds[kind]) throw Error('Unknown figure ' + kind);
  return `<figure data-kind="${kind}">${kinds[kind](lines, opts)}${caption ? `<figcaption>${inline(caption)}</figcaption>` : ''}</figure>`;
}
