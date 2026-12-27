import type { LabTopology } from '@ccna-sim/engine';

/** Diagrams a new lab can start from. */
export const LAB_TEMPLATES: Record<string, { labelVi: string; labelEn: string; topology: LabTopology }> = {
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
