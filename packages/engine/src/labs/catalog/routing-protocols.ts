import type { LabDefinition } from '../types';

/** RIPv2, EIGRP and BGP: the other ways routers learn from each other (blueprint 3.1 to 3.3). */
export const routingProtocolLabs: LabDefinition[] = [
  {
    id: 'rip-to-the-edge',
    title: 'RIPv2 with a default route',
    domain: '3.0',
    blueprint: ['3.1', '3.2'],
    kind: 'guided',
    difficulty: 2,
    summary: 'Run RIPv2 between three routers, stop it from summarizing, and hand out a default route.',
    briefing: `Three routers in a row serve two offices and an Internet edge. Run RIP version 2 so that every router learns every subnet.

1. On **R1, R2 and R3**, start RIP with \`router rip\`, choose \`version 2\` and turn off \`auto-summary\`.
2. Add the networks. RIP takes classful networks: \`network 10.0.0.0\` covers all links, and \`network 172.16.0.0\` covers both offices.
3. R1 and R3 have PCs behind Gi0/0. Nobody there speaks RIP, so make those ports passive.
4. R2 leads to the Internet (its static default route is ready). Advertise it with \`default-information originate\`.

Check with \`show ip route rip\`, \`show ip protocols\` and \`show ip rip database\`. To watch the updates, use \`debug ip rip\` and turn it off with \`undebug all\`.`,
    addressing: [
      { device: 'R1', interface: 'Gi0/0', address: '172.16.1.1/24', note: 'Office A' },
      { device: 'R1', interface: 'Gi0/1', address: '10.0.12.1/30' },
      { device: 'R2', interface: 'Gi0/0', address: '10.0.12.2/30' },
      { device: 'R2', interface: 'Gi0/1', address: '10.0.23.1/30' },
      { device: 'R2', interface: 'Lo0', address: '198.51.100.1/24', note: 'Stands in for the Internet' },
      { device: 'R3', interface: 'Gi0/1', address: '10.0.23.2/30' },
      { device: 'R3', interface: 'Gi0/0', address: '172.16.3.1/24', note: 'Office B' },
      { device: 'PC1', interface: 'Eth0', address: '172.16.1.10/24', gateway: '172.16.1.1' },
      { device: 'PC2', interface: 'Eth0', address: '172.16.3.10/24', gateway: '172.16.3.1' },
    ],
    topology: {
      devices: [
        { hostname: 'R1', kind: 'router', at: [0, 0], config: 'conf t\nint g0/0\nip address 172.16.1.1 255.255.255.0\nno shut\nint g0/1\nip address 10.0.12.1 255.255.255.252\nno shut' },
        { hostname: 'R2', kind: 'router', at: [260, 0], config: 'conf t\nint g0/0\nip address 10.0.12.2 255.255.255.252\nno shut\nint g0/1\nip address 10.0.23.1 255.255.255.252\nno shut\nint lo0\nip address 198.51.100.1 255.255.255.0\nip route 0.0.0.0 0.0.0.0 lo0' },
        { hostname: 'R3', kind: 'router', at: [520, 0], config: 'conf t\nint g0/0\nip address 172.16.3.1 255.255.255.0\nno shut\nint g0/1\nip address 10.0.23.2 255.255.255.252\nno shut' },
        { hostname: 'PC1', kind: 'pc', at: [0, 180], ip: '172.16.1.10/24', gateway: '172.16.1.1' },
        { hostname: 'PC2', kind: 'pc', at: [520, 180], ip: '172.16.3.10/24', gateway: '172.16.3.1' },
      ],
      links: [
        ['PC1 Eth0', 'R1 Gi0/0'],
        ['R1 Gi0/1', 'R2 Gi0/0'],
        ['R2 Gi0/1', 'R3 Gi0/1'],
        ['PC2 Eth0', 'R3 Gi0/0'],
      ],
    },
    objectives: [
      { text: 'R1 learns Office B (172.16.3.0/24) from RIP', check: { type: 'route', device: 'R1', network: '172.16.3.0', prefix: 24, code: 'R', nextHop: '10.0.12.2' }, hint: 'If you see 172.16.0.0/16 instead, `no auto-summary` is missing somewhere.' },
      { text: 'R3 learns Office A (172.16.1.0/24) from RIP', check: { type: 'route', device: 'R3', network: '172.16.1.0', prefix: 24, code: 'R', nextHop: '10.0.23.1' } },
      { text: 'R1 has a default route from RIP', check: { type: 'route', device: 'R1', network: '0.0.0.0', prefix: 0, code: 'R' }, hint: 'On R2: `default-information originate` under `router rip`.' },
      { text: 'R3 has a default route from RIP', check: { type: 'route', device: 'R3', network: '0.0.0.0', prefix: 0, code: 'R' } },
      { text: 'PC1 reaches PC2', check: { type: 'ping', from: 'PC1', to: '172.16.3.10', expect: 'success' } },
      { text: 'PC1 reaches the Internet address 198.51.100.1', check: { type: 'ping', from: 'PC1', to: '198.51.100.1', expect: 'success' } },
      {
        text: 'The metric',
        check: {
          type: 'quiz',
          question: 'R1 shows 172.16.3.0/24 as [120/2]. What do the two numbers mean?',
          options: ['Administrative distance 120, two routers away', 'Metric 120, two equal paths', 'Updated 120 seconds ago, version 2', 'Cost 120 over two links'],
          answer: 0,
          explain: 'The first number is the administrative distance of RIP (120), the second its metric, the hop count. 16 hops means unreachable.',
        },
      },
    ],
    solution: {
      R1: 'enable\nconf t\nrouter rip\nversion 2\nno auto-summary\nnetwork 10.0.0.0\nnetwork 172.16.0.0\npassive-interface g0/0\nend',
      R2: 'enable\nconf t\nrouter rip\nversion 2\nno auto-summary\nnetwork 10.0.0.0\ndefault-information originate\nend',
      R3: 'enable\nconf t\nrouter rip\nversion 2\nno auto-summary\nnetwork 10.0.0.0\nnetwork 172.16.0.0\npassive-interface g0/0\nend',
    },
    debrief: 'RIP is simple: every 30 seconds a router tells its neighbors all it knows, and each adds a hop. Split horizon and hold-down keep bad news from chasing its own tail, at the price of slow convergence on real hardware. With `auto-summary` on, both offices would be announced as 172.16.0.0/16 from two sides, and R2 would send half the traffic the wrong way.',
  },
  {
    id: 'eigrp-feasible-successor',
    title: 'EIGRP and its backup path',
    domain: '3.0',
    blueprint: ['3.1', '3.2'],
    kind: 'guided',
    difficulty: 3,
    summary: 'Bring up EIGRP on a triangle, steer traffic with delay, and read the topology table.',
    briefing: `R1, R2 and R3 form a triangle. The branch LAN 192.168.3.0/24 sits behind R3.

1. Run \`router eigrp 100\` on all three routers. Enable it on the links with \`network 10.0.0.0\`, and on R3 also \`network 192.168.3.0\`; on R1 also \`network 192.168.1.0\`.
2. The direct circuit **R1 to R3** is a slow satellite link in real life. Tell EIGRP: on **R1 Gi0/2** set \`delay 1000\` (tens of microseconds). Traffic should now go through R2.
3. Look at \`show ip eigrp topology\` on R1. The path through R2 is the **successor**; the direct path is still listed as a **feasible successor**, because R3 itself is closer to the LAN than R1 has ever been.

Then try it: unplug the cable between R1 and R2 and watch \`show ip route\`. The backup takes over at once.`,
    addressing: [
      { device: 'R1', interface: 'Gi0/0', address: '192.168.1.1/24' },
      { device: 'R1', interface: 'Gi0/1', address: '10.0.12.1/30' },
      { device: 'R1', interface: 'Gi0/2', address: '10.0.13.1/30', note: 'Slow circuit' },
      { device: 'R2', interface: 'Gi0/0', address: '10.0.12.2/30' },
      { device: 'R2', interface: 'Gi0/1', address: '10.0.23.1/30' },
      { device: 'R3', interface: 'Gi0/0', address: '192.168.3.1/24' },
      { device: 'R3', interface: 'Gi0/1', address: '10.0.23.2/30' },
      { device: 'R3', interface: 'Gi0/2', address: '10.0.13.2/30' },
      { device: 'PC1', interface: 'Eth0', address: '192.168.1.10/24', gateway: '192.168.1.1' },
      { device: 'PC3', interface: 'Eth0', address: '192.168.3.10/24', gateway: '192.168.3.1' },
    ],
    topology: {
      devices: [
        { hostname: 'R1', kind: 'router', at: [0, 200], config: 'conf t\nint g0/0\nip address 192.168.1.1 255.255.255.0\nno shut\nint g0/1\nip address 10.0.12.1 255.255.255.252\nno shut\nint g0/2\nip address 10.0.13.1 255.255.255.252\nno shut' },
        { hostname: 'R2', kind: 'router', at: [260, 0], config: 'conf t\nint g0/0\nip address 10.0.12.2 255.255.255.252\nno shut\nint g0/1\nip address 10.0.23.1 255.255.255.252\nno shut' },
        { hostname: 'R3', kind: 'router', at: [520, 200], config: 'conf t\nint g0/0\nip address 192.168.3.1 255.255.255.0\nno shut\nint g0/1\nip address 10.0.23.2 255.255.255.252\nno shut\nint g0/2\nip address 10.0.13.2 255.255.255.252\nno shut' },
        { hostname: 'PC1', kind: 'pc', at: [0, 380], ip: '192.168.1.10/24', gateway: '192.168.1.1' },
        { hostname: 'PC3', kind: 'pc', at: [520, 380], ip: '192.168.3.10/24', gateway: '192.168.3.1' },
      ],
      links: [
        ['PC1 Eth0', 'R1 Gi0/0'],
        ['R1 Gi0/1', 'R2 Gi0/0'],
        ['R2 Gi0/1', 'R3 Gi0/1'],
        ['R1 Gi0/2', 'R3 Gi0/2', undefined, { distanceKm: 3000, extraDelayMs: 20 }],
        ['PC3 Eth0', 'R3 Gi0/0'],
      ],
    },
    objectives: [
      { text: 'R1 and R2 are EIGRP neighbors', check: { type: 'eigrpNeighbor', device: 'R1', as: 100, neighbor: '10.0.12.2' } },
      { text: 'R1 and R3 are EIGRP neighbors', check: { type: 'eigrpNeighbor', device: 'R1', as: 100, neighbor: '10.0.13.2' } },
      { text: 'R2 and R3 are EIGRP neighbors', check: { type: 'eigrpNeighbor', device: 'R2', as: 100, neighbor: '10.0.23.2' } },
      { text: 'R1 reaches 192.168.3.0/24 through R2', check: { type: 'route', device: 'R1', network: '192.168.3.0', prefix: 24, code: 'D', nextHop: '10.0.12.2' }, hint: 'Raise the delay of R1 Gi0/2: `interface g0/2`, then `delay 1000`.' },
      { text: 'PC1 reaches PC3 by way of R2', check: { type: 'traceroute', from: 'PC1', to: '192.168.3.10', via: ['192.168.1.1', '10.0.12.2'] } },
      {
        text: 'The feasibility condition',
        check: {
          type: 'quiz',
          question: 'Why may R1 keep the direct path to R3 as a feasible successor?',
          options: ['The distance R3 reports is lower than R1\'s feasible distance', 'It has the lowest total metric', 'R3 has the highest router ID', 'Both paths have the same metric'],
          answer: 0,
          explain: 'A neighbor that is closer to the destination than R1 has ever been cannot be routing through R1, so the path is free of loops and can be used without asking anyone.',
        },
      },
    ],
    solution: {
      R1: 'enable\nconf t\nrouter eigrp 100\nnetwork 10.0.0.0\nnetwork 192.168.1.0\nint g0/2\ndelay 1000\nend',
      R2: 'enable\nconf t\nrouter eigrp 100\nnetwork 10.0.0.0\nend',
      R3: 'enable\nconf t\nrouter eigrp 100\nnetwork 10.0.0.0\nnetwork 192.168.3.0\nend',
    },
    debrief: 'EIGRP keeps every neighbor\'s view of a destination, not just the winner. When the successor fails and a feasible successor exists, the switch is a local decision and takes no time. When there is none, the route goes active and the router queries its neighbors, which `debug eigrp packets` and the capture both show.',
  },
  {
    id: 'bgp-two-providers',
    title: 'BGP to two providers',
    domain: '3.0',
    blueprint: ['3.1', '3.2'],
    kind: 'challenge',
    difficulty: 3,
    summary: 'Announce your network to two ISPs and choose which one carries your outbound traffic.',
    briefing: `Your company, **AS 65001**, owns 203.0.113.0/24 and buys Internet access from **ISP1 (AS 64501)** and **ISP2 (AS 64502)**. Both providers are configured and waiting; you only manage **EDGE**.

- Peer with ISP1 at 10.1.0.1 and with ISP2 at 10.2.0.1.
- Announce 203.0.113.0/24 (use \`network ... mask ...\`).
- Both providers offer the content network 198.51.100.0/24 with the same AS path length. ISP2 is the cheaper contract: make its path the best with a route map that sets \`local-preference 200\` on what you receive from it.

Useful: \`show ip bgp summary\`, \`show ip bgp\`, \`show ip bgp 198.51.100.0\` (it says why a path lost).`,
    addressing: [
      { device: 'EDGE', interface: 'Gi0/0', address: '203.0.113.1/24', note: 'AS 65001' },
      { device: 'EDGE', interface: 'Gi0/1', address: '10.1.0.2/30' },
      { device: 'EDGE', interface: 'Gi0/2', address: '10.2.0.2/30' },
      { device: 'ISP1', interface: 'Gi0/0', address: '10.1.0.1/30', note: 'AS 64501' },
      { device: 'ISP2', interface: 'Gi0/0', address: '10.2.0.1/30', note: 'AS 64502' },
      { device: 'CDN', interface: 'Lo0', address: '198.51.100.1/24', note: 'AS 64510' },
      { device: 'PC1', interface: 'Eth0', address: '203.0.113.10/24', gateway: '203.0.113.1' },
    ],
    topology: {
      devices: [
        { hostname: 'EDGE', kind: 'router', at: [260, 220], config: 'conf t\nint g0/0\nip address 203.0.113.1 255.255.255.0\nno shut\nint g0/1\nip address 10.1.0.2 255.255.255.252\nno shut\nint g0/2\nip address 10.2.0.2 255.255.255.252\nno shut' },
        { hostname: 'ISP1', kind: 'router', at: [60, 80], config: 'conf t\nint g0/0\nip address 10.1.0.1 255.255.255.252\nno shut\nint g0/1\nip address 10.9.1.1 255.255.255.252\nno shut\nrouter bgp 64501\nneighbor 10.1.0.2 remote-as 65001\nneighbor 10.9.1.2 remote-as 64510' },
        { hostname: 'ISP2', kind: 'router', at: [460, 80], config: 'conf t\nint g0/0\nip address 10.2.0.1 255.255.255.252\nno shut\nint g0/1\nip address 10.9.2.1 255.255.255.252\nno shut\nrouter bgp 64502\nneighbor 10.2.0.2 remote-as 65001\nneighbor 10.9.2.2 remote-as 64510' },
        { hostname: 'CDN', kind: 'router', at: [260, -60], config: 'conf t\nint g0/0\nip address 10.9.1.2 255.255.255.252\nno shut\nint g0/1\nip address 10.9.2.2 255.255.255.252\nno shut\nint lo0\nip address 198.51.100.1 255.255.255.0\nrouter bgp 64510\nneighbor 10.9.1.1 remote-as 64501\nneighbor 10.9.2.1 remote-as 64502\nnetwork 198.51.100.0' },
        { hostname: 'PC1', kind: 'pc', at: [260, 400], ip: '203.0.113.10/24', gateway: '203.0.113.1' },
      ],
      links: [
        ['PC1 Eth0', 'EDGE Gi0/0'],
        ['EDGE Gi0/1', 'ISP1 Gi0/0', undefined, { distanceKm: 40 }],
        ['EDGE Gi0/2', 'ISP2 Gi0/0', undefined, { distanceKm: 60 }],
        ['ISP1 Gi0/1', 'CDN Gi0/0', undefined, { distanceKm: 900 }],
        ['ISP2 Gi0/1', 'CDN Gi0/1', undefined, { distanceKm: 700 }],
      ],
    },
    objectives: [
      { text: 'The session with ISP1 is established', check: { type: 'bgpNeighbor', device: 'EDGE', neighbor: '10.1.0.1', remoteAs: 64501 } },
      { text: 'The session with ISP2 is established', check: { type: 'bgpNeighbor', device: 'EDGE', neighbor: '10.2.0.1', remoteAs: 64502 } },
      { text: 'The CDN learns 203.0.113.0/24', check: { type: 'route', device: 'CDN', network: '203.0.113.0', prefix: 24, code: 'B' }, hint: 'Under `router bgp 65001`: `network 203.0.113.0 mask 255.255.255.0`.' },
      { text: 'EDGE prefers ISP2 for 198.51.100.0/24', check: { type: 'bgpBestPath', device: 'EDGE', prefix: '198.51.100.0/24', via: '10.2.0.1' }, hint: '`route-map CHEAP permit 10`, `set local-preference 200`, then `neighbor 10.2.0.1 route-map CHEAP in`.' },
      { text: 'PC1 reaches the content network', check: { type: 'ping', from: 'PC1', to: '198.51.100.1', expect: 'success' } },
      {
        text: 'Direction',
        check: {
          type: 'quiz',
          question: 'You raised local preference for ISP2. Which traffic does that move?',
          options: ['Traffic leaving your AS', 'Traffic entering your AS', 'Both directions', 'Only BGP keepalives'],
          answer: 0,
          explain: 'Local preference stays inside your AS and decides how you leave it. To influence how others reach you, prepend your AS number or send a MED.',
        },
      },
    ],
    solution: {
      EDGE: 'enable\nconf t\nroute-map CHEAP permit 10\nset local-preference 200\nrouter bgp 65001\nneighbor 10.1.0.1 remote-as 64501\nneighbor 10.2.0.1 remote-as 64502\nneighbor 10.2.0.1 route-map CHEAP in\nnetwork 203.0.113.0 mask 255.255.255.0\nend',
    },
    debrief: 'BGP does not look for the fastest path; it applies policy. Weight and local preference come first because they are yours to set, and only then does the length of the AS path matter. Remember that BGP announces a network only when that exact prefix is in the routing table.',
  },
];
