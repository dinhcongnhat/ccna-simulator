import { DeviceProfileSchema, type CageType, type DeviceProfile, type PortSpec } from '@ccna-sim/contracts';

const RACK_W = 482.6;

/** Builds evenly spaced front RJ45 network ports for switches/routers. */
function makeFrontEthernetPorts(
  count: number,
  startIndex: number,
  options: {
    startXMm: number;
    pitchMm: number;
    zMm: number;
    rows?: 1 | 2;
    labelPrefix: string;
    labelBase: number;
  },
): PortSpec[] {
  const rows = options.rows ?? 1;
  const ports: PortSpec[] = [];
  for (let i = 0; i < count; i++) {
    const col = rows === 2 ? Math.floor(i / 2) : i;
    const row = rows === 2 ? i % 2 : 0;
    const x = options.startXMm + col * options.pitchMm;
    const y = rows === 2 ? (row === 0 ? 7.5 : -7.5) : 0;
    const portNum = options.labelBase + i;
    ports.push({
      id: `eth${startIndex + i}`,
      label: `${options.labelPrefix}${portNum}`,
      role: 'network',
      connector: 'rj45',
      media: ['copper-straight', 'copper-crossover'],
      face: 'front',
      anchorMm: [Number(x.toFixed(2)), y, options.zMm],
      outwardNormal: [0, 0, 1],
      engineInterfaceSelector: `physical-ethernet:${startIndex + i}`,
      supported: true,
      socketCapacity: 1,
    });
  }
  return ports;
}

/** Builds a 24-port passive Cat6 patch panel (front01..24 paired 1-to-1 with rear01..24). */
function buildPatchPanelProfile(id: string, portCount: number, displayName: string, displayNameVi: string): DeviceProfile {
  const depthMm = 150;
  const halfZ = depthMm / 2;
  const ports: PortSpec[] = [];
  const internalPairs: { a: string; b: string }[] = [];
  const startX = portCount <= 8 ? -140 : -195;
  const pitch = portCount <= 8 ? 36 : 16.5;

  for (let i = 1; i <= portCount; i++) {
    const pad = String(i).padStart(2, '0');
    // Small group gap every 6 ports on 24-port panels for clean realistic spacing
    const groupGap = portCount >= 24 ? Math.floor((i - 1) / 6) * 8 : 0;
    const x = Number((startX + (i - 1) * pitch + groupGap).toFixed(2));
    const frontId = `front${pad}`;
    const rearId = `rear${pad}`;
    ports.push({
      id: frontId,
      label: `${pad} FRONT`,
      role: 'passive',
      connector: 'rj45',
      media: ['copper-straight', 'copper-crossover'],
      face: 'front',
      anchorMm: [x, 0, halfZ],
      outwardNormal: [0, 0, 1],
      supported: true,
      socketCapacity: 1,
    });
    ports.push({
      id: rearId,
      label: `${pad} REAR`,
      role: 'passive',
      connector: 'rj45',
      media: ['copper-straight', 'copper-crossover'],
      face: 'rear',
      anchorMm: [x, 0, -halfZ],
      outwardNormal: [0, 0, -1],
      supported: true,
      socketCapacity: 1,
    });
    internalPairs.push({ a: frontId, b: rearId });
  }

  return DeviceProfileSchema.parse({
    id,
    version: 1,
    displayName,
    displayNameVi,
    category: 'patch-panel',
    engineFactoryKey: null,
    rackMountable: true,
    heightU: 1,
    widthMm: RACK_W,
    depthMm,
    defaultMountFace: 'front',
    estimatedWatts: 0,
    chassisColor: '#1e293b',
    accentColor: '#64748b',
    assetSource: 'procedural-original-mit',
    notes: 'Passive copper patch panel. Front ports pair 1-to-1 with rear ports; does not create a switch or L2/L3 hop.',
    ports,
    internalPairs,
  });
}

function buildPduProfile(): DeviceProfile {
  const depthMm = 140;
  const halfZ = depthMm / 2;
  const ports: PortSpec[] = [];
  for (let i = 1; i <= 8; i++) {
    const pad = String(i).padStart(2, '0');
    const x = Number((-160 + (i - 1) * 44).toFixed(2));
    ports.push({
      id: `out${pad}`,
      label: `OUT ${pad}`,
      role: 'power',
      connector: 'iec-c13',
      media: ['power'],
      face: 'rear',
      anchorMm: [x, 0, -halfZ],
      outwardNormal: [0, 0, -1],
      supported: true,
      socketCapacity: 1,
    });
  }
  return DeviceProfileSchema.parse({
    id: 'rack-pdu-8',
    version: 1,
    displayName: 'Rack PDU 1U (8 Outlets)',
    displayNameVi: 'Thanh nguồn PDU 1U (8 ổ cắm)',
    category: 'pdu',
    engineFactoryKey: null,
    rackMountable: true,
    heightU: 1,
    widthMm: RACK_W,
    depthMm,
    defaultMountFace: 'rear',
    estimatedWatts: 0,
    chassisColor: '#1f2937',
    accentColor: '#b45309',
    assetSource: 'procedural-original-mit',
    notes: 'Simulated 1U rack PDU with 8 switchable IEC-C13 outlets. Educational on/off power model only; not electrical safety certification.',
    ports,
    internalPairs: [],
  });
}

const CAGE_NAME: Record<CageType, string> = { sfp: 'SFP', 'sfp+': 'SFP+', sfp28: 'SFP28', qsfp28: 'QSFP28' };

/** Two rows of cages. `before` counts the cages already on the panel, so that every port id stays unique. */
function optics(first:number,count:number,x:number,z:number,cage:CageType='sfp',before=0,pitch=19):PortSpec[] {
  return Array.from({length:count},(_,i)=>({
    id:'sfp'+(before+i+1), label:CAGE_NAME[cage]+' '+(before+i+1), ...(cage==='sfp'?{}:{cage}), role:'network', connector:'sfp',
    media:['fiber-mm','fiber-sm','sfp-dac'], face:'front', outwardNormal:[0,0,1],
    anchorMm:[Number((x+Math.floor(i/2)*pitch).toFixed(2)),i%2?-8:8,z],
    engineInterfaceSelector:'physical-ethernet:'+(first+i),supported:true,socketCapacity:1,
  }));
}

const RAW_PROFILES: DeviceProfile[] = [
  DeviceProfileSchema.parse({
    id: 'generic-router-1u',
    version: 1,
    displayName: 'Enterprise Router 1U (3x GE)',
    displayNameVi: 'Router doanh nghiệp 1U (3 cổng GE)',
    category: 'router',
    engineFactoryKey: 'router',
    enginePortCount: 3,
    rackMountable: true,
    heightU: 1,
    widthMm: RACK_W,
    depthMm: 300,
    defaultMountFace: 'front',
    estimatedWatts: 45,
    chassisColor: '#334155',
    accentColor: '#2563eb',
    assetSource: 'procedural-original-mit',
    notes: 'Original generic 1U 3-port Gigabit router chassis bound to verified upstream Router (Gi0/0..Gi0/2).',
    ports: [
      ...makeFrontEthernetPorts(3, 0, {
        startXMm: -110,
        pitchMm: 32,
        zMm: 150,
        labelPrefix: 'Gi0/',
        labelBase: 0,
      }),
      {
        id: 'console',
        label: 'CON',
        role: 'console',
        connector: 'rj45-console',
        media: ['console'],
        face: 'front',
        anchorMm: [140, 0, 150],
        outwardNormal: [0, 0, 1],
        supported: true,
        socketCapacity: 1,
      },
      {
        id: 'psu1',
        label: 'PSU 1',
        role: 'power',
        connector: 'iec-c14',
        media: ['power'],
        face: 'rear',
        anchorMm: [165, 0, -150],
        outwardNormal: [0, 0, -1],
        supported: true,
        socketCapacity: 1,
      },
    ],
    internalPairs: [],
  }),

  DeviceProfileSchema.parse({
    id: 'generic-switch-8',
    version: 1,
    displayName: 'Access Switch 1U (8x GE)',
    displayNameVi: 'Switch truy cập 1U (8 cổng GE)',
    category: 'switch',
    engineFactoryKey: 'switch',
    enginePortCount: 8,
    rackMountable: true,
    heightU: 1,
    widthMm: RACK_W,
    depthMm: 280,
    defaultMountFace: 'front',
    estimatedWatts: 35,
    chassisColor: '#374151',
    accentColor: '#0284c7',
    assetSource: 'procedural-original-mit',
    notes: 'Original generic 1U 8-port Gigabit L2/L3 switch chassis bound to verified upstream Switch (Gi0/1..Gi0/8).',
    ports: [
      ...makeFrontEthernetPorts(8, 0, {
        startXMm: -135,
        pitchMm: 26,
        zMm: 140,
        labelPrefix: 'Gi0/',
        labelBase: 1,
      }),
      {
        id: 'console',
        label: 'CON',
        role: 'console',
        connector: 'rj45-console',
        media: ['console'],
        face: 'front',
        anchorMm: [155, 0, 140],
        outwardNormal: [0, 0, 1],
        supported: true,
        socketCapacity: 1,
      },
      {
        id: 'psu1',
        label: 'PSU 1',
        role: 'power',
        connector: 'iec-c14',
        media: ['power'],
        face: 'rear',
        anchorMm: [165, 0, -140],
        outwardNormal: [0, 0, -1],
        supported: true,
        socketCapacity: 1,
      },
    ],
    internalPairs: [],
  }),

  DeviceProfileSchema.parse({
    id: 'generic-switch-24',
    version: 1,
    displayName: 'Distribution Switch 1U (24x GE + 2 SFP)',
    displayNameVi: 'Switch phân phối 1U (24 cổng GE + 2 SFP)',
    category: 'switch',
    engineFactoryKey: 'switch',
    enginePortCount: 26,
    rackMountable: true,
    heightU: 1,
    widthMm: RACK_W,
    depthMm: 340,
    defaultMountFace: 'front',
    estimatedWatts: 65,
    chassisColor: '#374151',
    accentColor: '#0369a1',
    assetSource: 'procedural-original-mit',
    notes: '24 verified Gigabit copper ports (Gi0/1..Gi0/24). Two SFP uplinks at Gi0/25 and Gi0/26. Dual redundant PSU inputs.',
    ports: [
      ...makeFrontEthernetPorts(24, 0, {
        startXMm: -165,
        pitchMm: 22,
        zMm: 170,
        rows: 2,
        labelPrefix: 'Gi0/',
        labelBase: 1,
      }),
      ...optics(24,2,156,170),
      {
        id: 'console',
        label: 'CON',
        role: 'console',
        connector: 'rj45-console',
        media: ['console'],
        face: 'rear',
        anchorMm: [-155, 0, -170],
        outwardNormal: [0, 0, -1],
        supported: true,
        socketCapacity: 1,
      },
      {
        id: 'psu1',
        label: 'PSU 1',
        role: 'power',
        connector: 'iec-c14',
        media: ['power'],
        face: 'rear',
        anchorMm: [130, 0, -170],
        outwardNormal: [0, 0, -1],
        supported: true,
        socketCapacity: 1,
      },
      {
        id: 'psu2',
        label: 'PSU 2',
        role: 'power',
        connector: 'iec-c14',
        media: ['power'],
        face: 'rear',
        anchorMm: [175, 0, -170],
        outwardNormal: [0, 0, -1],
        supported: true,
        socketCapacity: 1,
      },
    ],
    internalPairs: [],
  }),

  DeviceProfileSchema.parse({
    id: 'generic-server-2u',
    version: 1,
    displayName: 'Rack Server 2U (Linux Services)',
    displayNameVi: 'Máy chủ Rack 2U (Dịch vụ Linux)',
    category: 'server',
    engineFactoryKey: 'server',
    rackMountable: true,
    heightU: 2,
    widthMm: RACK_W,
    depthMm: 620,
    defaultMountFace: 'front',
    estimatedWatts: 220,
    chassisColor: '#1f2937',
    accentColor: '#15803d',
    assetSource: 'procedural-original-mit',
    notes: 'Generic 2U rack server supporting AAA, DNS, TFTP/FTP/SCP/SFTP, SNMP, and Ansible automation.',
    ports: [
      {
        id: 'eth0',
        label: 'Eth0',
        role: 'network',
        connector: 'rj45',
        media: ['copper-straight', 'copper-crossover'],
        face: 'rear',
        anchorMm: [-120, 0, -310],
        outwardNormal: [0, 0, -1],
        engineInterfaceSelector: 'physical-ethernet:0',
        supported: true,
        socketCapacity: 1,
      },
      {
        id: 'console',
        label: 'SER',
        role: 'console',
        connector: 'rj45-console',
        media: ['console'],
        face: 'front',
        anchorMm: [165, 0, 310],
        outwardNormal: [0, 0, 1],
        supported: true,
        socketCapacity: 1,
      },
      {
        id: 'psu1',
        label: 'PSU 1',
        role: 'power',
        connector: 'iec-c14',
        media: ['power'],
        face: 'rear',
        anchorMm: [130, 0, -310],
        outwardNormal: [0, 0, -1],
        supported: true,
        socketCapacity: 1,
      },
      {
        id: 'psu2',
        label: 'PSU 2',
        role: 'power',
        connector: 'iec-c14',
        media: ['power'],
        face: 'rear',
        anchorMm: [175, 0, -310],
        outwardNormal: [0, 0, -1],
        supported: true,
        socketCapacity: 1,
      },
    ],
    internalPairs: [],
  }),

  DeviceProfileSchema.parse({
    id: 'generic-wlc-1u',
    version: 1,
    displayName: 'Wireless LAN Controller 1U',
    displayNameVi: 'Bộ điều khiển Wi-Fi WLC 1U',
    category: 'wlc',
    engineFactoryKey: 'wlc',
    rackMountable: true,
    heightU: 1,
    widthMm: RACK_W,
    depthMm: 340,
    defaultMountFace: 'front',
    estimatedWatts: 55,
    chassisColor: '#334155',
    accentColor: '#0e7490',
    assetSource: 'procedural-original-mit',
    notes: 'Generic 1U WLC bound to verified upstream WirelessController (GigabitEthernet1).',
    ports: [
      {
        id: 'eth0',
        label: 'Gi1',
        role: 'network',
        connector: 'rj45',
        media: ['copper-straight', 'copper-crossover'],
        face: 'front',
        anchorMm: [-110, 0, 170],
        outwardNormal: [0, 0, 1],
        engineInterfaceSelector: 'physical-ethernet:0',
        supported: true,
        socketCapacity: 1,
      },
      {
        id: 'console',
        label: 'CON',
        role: 'console',
        connector: 'rj45-console',
        media: ['console'],
        face: 'front',
        anchorMm: [140, 0, 170],
        outwardNormal: [0, 0, 1],
        supported: true,
        socketCapacity: 1,
      },
      {
        id: 'psu1',
        label: 'PSU 1',
        role: 'power',
        connector: 'iec-c14',
        media: ['power'],
        face: 'rear',
        anchorMm: [165, 0, -170],
        outwardNormal: [0, 0, -1],
        supported: true,
        socketCapacity: 1,
      },
    ],
    internalPairs: [],
  }),

  DeviceProfileSchema.parse({
    id: 'generic-pc',
    version: 1,
    displayName: 'Workstation PC (External)',
    displayNameVi: 'Máy trạm PC (Bàn làm việc)',
    category: 'pc',
    engineFactoryKey: 'pc',
    rackMountable: false,
    heightU: 0,
    widthMm: 200,
    depthMm: 380,
    defaultMountFace: 'front',
    estimatedWatts: 85,
    chassisColor: '#475569',
    accentColor: '#2563eb',
    assetSource: 'procedural-original-mit',
    notes: 'External desktop workstation placed on workbench outside rack. Provides Ethernet0 and RS-232 console cable port.',
    ports: [
      {
        id: 'eth0',
        label: 'Eth0',
        role: 'network',
        connector: 'rj45',
        media: ['copper-straight', 'copper-crossover'],
        face: 'rear',
        anchorMm: [112, -24, 71],
        outwardNormal: [0, 0, 1],
        engineInterfaceSelector: 'physical-ethernet:0',
        supported: true,
        socketCapacity: 1,
      },
      {
        id: 'console',
        label: 'COM1',
        role: 'console',
        connector: 'rj45-console',
        media: ['console'],
        face: 'front',
        anchorMm: [78, -24, 71],
        outwardNormal: [0, 0, 1],
        supported: true,
        socketCapacity: 1,
      },
      {
        id: 'psu1',
        label: 'AC IN',
        role: 'power',
        connector: 'iec-c14',
        media: ['power'],
        face: 'rear',
        anchorMm: [95, -20, -111],
        outwardNormal: [0, 0, -1],
        supported: true,
        socketCapacity: 1,
      },
    ],
    internalPairs: [],
  }),

  DeviceProfileSchema.parse({
    id: 'generic-laptop',
    version: 1,
    displayName: 'Wireless Laptop (External)',
    displayNameVi: 'Laptop Wi-Fi (Bàn làm việc)',
    category: 'laptop',
    engineFactoryKey: 'laptop',
    rackMountable: false,
    heightU: 0,
    widthMm: 320,
    depthMm: 220,
    defaultMountFace: 'front',
    estimatedWatts: 30,
    chassisColor: '#64748b',
    accentColor: '#0284c7',
    assetSource: 'procedural-original-mit',
    notes: 'External laptop: Wi-Fi, a network adapter for a cable (the wire then takes over from the Wi-Fi), and a USB-serial console port.',
    ports: [
      {
        id: 'eth0',
        label: 'Eth0',
        role: 'network',
        connector: 'rj45',
        media: ['copper-straight', 'copper-crossover'],
        face: 'front',
        anchorMm: [-90, -25, 101],
        outwardNormal: [0, 0, 1],
        engineInterfaceSelector: 'Ethernet0',
        supported: true,
        socketCapacity: 1,
      },
      {
        id: 'wifi0',
        label: 'Wi-Fi 0 (Radio)',
        role: 'network',
        connector: 'wifi',
        media: [],
        face: 'front',
        anchorMm: [0, -25, 101],
        outwardNormal: [0, 0, 1],
        supported: false,
        unsupportedReason: 'Wireless radio connects over the air (netsh wlan connect), not via physical cable.',
        socketCapacity: 1,
      },
      {
        id: 'console',
        label: 'USB-CON',
        role: 'console',
        connector: 'rj45-console',
        media: ['console'],
        face: 'front',
        anchorMm: [90, -25, 101],
        outwardNormal: [0, 0, 1],
        supported: true,
        socketCapacity: 1,
      },
    ],
    internalPairs: [],
  }),

  DeviceProfileSchema.parse({
    id: 'generic-ip-camera',
    version: 1,
    displayName: 'IP Security Camera (PoE)',
    displayNameVi: 'Camera IP (PoE)',
    category: 'camera',
    engineFactoryKey: 'camera',
    rackMountable: false,
    heightU: 0,
    widthMm: 140,
    depthMm: 160,
    defaultMountFace: 'front',
    estimatedWatts: 12,
    chassisColor: '#0f1e36',
    accentColor: '#0ea5e9',
    assetSource: 'procedural-original-mit',
    notes: 'External PoE IP security camera with Ethernet0 RJ45 uplink supporting Static/DHCP IPv4, IPv6, HTTP/RTSP status and GUI configuration.',
    ports: [
      {
        id: 'eth0',
        label: 'Eth0 (PoE)',
        role: 'network',
        connector: 'rj45',
        media: ['copper-straight', 'copper-crossover'],
        face: 'rear',
        anchorMm: [0, -30, 26],
        outwardNormal: [0, 0, 1],
        engineInterfaceSelector: 'physical-ethernet:0',
        supported: true,
        socketCapacity: 1,
      },
      {
        id: 'psu1',
        label: 'DC 12V',
        role: 'power',
        connector: 'iec-c14',
        media: ['power'],
        face: 'rear',
        anchorMm: [25, -30, 26],
        outwardNormal: [0, 0, 1],
        supported: true,
        socketCapacity: 1,
      },
    ],
    internalPairs: [],
  }),

  DeviceProfileSchema.parse({
    id: 'generic-network-printer',
    version: 1,
    displayName: 'Network Printer (IPP / JetDirect)',
    displayNameVi: 'Máy in mạng (Network Printer)',
    category: 'printer',
    engineFactoryKey: 'printer',
    rackMountable: false,
    heightU: 0,
    widthMm: 260,
    depthMm: 240,
    defaultMountFace: 'front',
    estimatedWatts: 35,
    chassisColor: '#e2e8f0',
    accentColor: '#0ea5e9',
    assetSource: 'procedural-original-mit',
    notes: 'Network office laser printer with Ethernet0 RJ45 port supporting IPP (631), JetDirect (9100), Static/DHCP IPv4 & IPv6.',
    ports: [
      {
        id: 'eth0',
        label: 'Eth0',
        role: 'network',
        connector: 'rj45',
        media: ['copper-straight', 'copper-crossover'],
        face: 'rear',
        anchorMm: [100, -28, 111],
        outwardNormal: [0, 0, 1],
        engineInterfaceSelector: 'physical-ethernet:0',
        supported: true,
        socketCapacity: 1,
      },
      {
        id: 'psu1',
        label: 'AC Power',
        role: 'power',
        connector: 'iec-c14',
        media: ['power'],
        face: 'rear',
        anchorMm: [60, -28, -111],
        outwardNormal: [0, 0, -1],
        supported: true,
        socketCapacity: 1,
      },
    ],
    internalPairs: [],
  }),

  DeviceProfileSchema.parse({
    id: 'generic-ip-phone',
    version: 1,
    displayName: 'IP Phone (VoIP / PoE)',
    displayNameVi: 'Điện thoại IP (VoIP)',
    category: 'voip',
    engineFactoryKey: 'voip',
    rackMountable: false,
    heightU: 0,
    widthMm: 180,
    depthMm: 170,
    defaultMountFace: 'front',
    estimatedWatts: 10,
    chassisColor: '#1e293b',
    accentColor: '#0ea5e9',
    assetSource: 'procedural-original-mit',
    notes: 'Enterprise VoIP desk phone with PoE Ethernet0 uplink, SIP/SCCP call manager config, Voice VLAN & DSCP EF (46) QoS marking.',
    ports: [
      {
        id: 'eth0',
        label: 'SW (PoE)',
        role: 'network',
        connector: 'rj45',
        media: ['copper-straight', 'copper-crossover'],
        face: 'rear',
        anchorMm: [0, -30, 62],
        outwardNormal: [0, 0, 1],
        engineInterfaceSelector: 'physical-ethernet:0',
        supported: true,
        socketCapacity: 1,
      },
      {
        id: 'psu1',
        label: 'DC 48V',
        role: 'power',
        connector: 'iec-c14',
        media: ['power'],
        face: 'rear',
        anchorMm: [45, 0, -85],
        outwardNormal: [0, 0, -1],
        supported: true,
        socketCapacity: 1,
      },
    ],
    internalPairs: [],
  }),

  DeviceProfileSchema.parse({
    id: 'generic-ap',
    version: 1,
    displayName: 'Lightweight Access Point (External)',
    displayNameVi: 'Điểm truy cập Wi-Fi AP (Gắn trần)',
    category: 'ap',
    engineFactoryKey: 'ap',
    rackMountable: false,
    heightU: 0,
    widthMm: 180,
    depthMm: 180,
    defaultMountFace: 'front',
    estimatedWatts: 15,
    chassisColor: '#cbd5e1',
    accentColor: '#0ea5e9',
    assetSource: 'procedural-original-mit',
    notes: 'External CAPWAP access point with verified GigabitEthernet0 uplink.',
    ports: [
      {
        id: 'eth0',
        label: 'Gi0',
        role: 'network',
        connector: 'rj45',
        media: ['copper-straight', 'copper-crossover'],
        face: 'rear',
        anchorMm: [0, 0, 106],
        outwardNormal: [0, 0, 1],
        engineInterfaceSelector: 'physical-ethernet:0',
        supported: true,
        socketCapacity: 1,
      },
      {
        id: 'psu1',
        label: 'DC/PoE',
        role: 'power',
        connector: 'iec-c14',
        media: ['power'],
        face: 'rear',
        anchorMm: [40, 0, -90],
        outwardNormal: [0, 0, -1],
        supported: true,
        socketCapacity: 1,
      },
    ],
    internalPairs: [],
  }),

  buildPatchPanelProfile('passive-patch-24', 24, 'Cat6 Patch Panel 1U (24-Port)', 'Bảng đấu nối Patch Panel 1U (24 cổng)'),
  buildPatchPanelProfile('passive-patch-1', 8, 'Compact Patch Panel 1U (8-Port)', 'Bảng đấu nối Patch Panel 1U (8 cổng)'),
  buildPduProfile(),

  DeviceProfileSchema.parse({
    id: 'cable-manager-1u',
    version: 1,
    displayName: 'Horizontal Cable Manager 1U',
    displayNameVi: 'Thanh quản lý cáp ngang 1U',
    category: 'cable-manager',
    engineFactoryKey: null,
    rackMountable: true,
    heightU: 1,
    widthMm: RACK_W,
    depthMm: 100,
    defaultMountFace: 'front',
    estimatedWatts: 0,
    chassisColor: '#0f172a',
    accentColor: '#475569',
    assetSource: 'procedural-original-mit',
    notes: '1U finger-duct horizontal cable guide for tidy routing between switches and patch panels.',
    ports: [],
    internalPairs: [],
  }),

  DeviceProfileSchema.parse({
    id: 'blank-panel-1u',
    version: 1,
    displayName: 'Airflow Blanking Panel 1U',
    displayNameVi: 'Tấm che khe trống 1U',
    category: 'blank-panel',
    engineFactoryKey: null,
    rackMountable: true,
    heightU: 1,
    widthMm: RACK_W,
    depthMm: 20,
    defaultMountFace: 'front',
    estimatedWatts: 0,
    chassisColor: '#1e293b',
    accentColor: '#334155',
    assetSource: 'procedural-original-mit',
    notes: '1U blanking panel for rack airflow management and thermal separation.',
    ports: [],
    internalPairs: [],
  }),
];

/** Canonical alias map so fixtures like `examples/rack-lab.example.json` resolve cleanly. */
const printer = RAW_PROFILES.find(p=>p.id==='generic-network-printer')!;
RAW_PROFILES.push(DeviceProfileSchema.parse({
  ...printer,id:'generic-network-scanner',displayName:'Network scanner (eSCL)',displayNameVi:'Máy quét mạng (eSCL)',
  notes:'Flatbed document scanner on Ethernet0. Simulated eSCL scan via TCP port 80.',
  ports:printer.ports.map(p=>p.role==='network'?{...p,anchorMm:[100,-20,121]}:p),
}));
const sw24 = RAW_PROFILES.find(p=>p.id==='generic-switch-24')!;
RAW_PROFILES.splice(RAW_PROFILES.indexOf(sw24) + 1, 0, DeviceProfileSchema.parse({
  ...sw24, id: 'generic-core-switch-24', accentColor: '#3448bc',
  displayName: 'Core Switch L3 (24 GE + 2 SFP)', displayNameVi: 'Core Switch L3 (24 GE + 2 SFP)',
  notes: 'Multilayer switch with IP routing enabled. Gi0/1 to Gi0/24 copper and Gi0/25 to Gi0/26 SFP.',
}));
const router = RAW_PROFILES.find(p=>p.id==='generic-router-1u')!;
RAW_PROFILES.push(DeviceProfileSchema.parse({
  ...sw24,id:'generic-switch-48',enginePortCount:52,
  displayName:'Access switch 48 GE + 4 SFP',displayNameVi:'Switch 48 GE + 4 SFP',
  notes:'Odd ports above even ports, four optical uplinks.',
  ports:[...makeFrontEthernetPorts(48,0,{startXMm:-192,pitchMm:14.5,zMm:170,rows:2,labelPrefix:'Gi0/',labelBase:1}),
    ...optics(48,4,166,170),...sw24.ports.filter(p=>p.role!=='network')],
}),DeviceProfileSchema.parse({
  ...router,id:'generic-router-sfp',enginePortCount:5,displayName:'Router 3 GE + 2 SFP',displayNameVi:'Router 3 GE + 2 SFP',
  ports:[...router.ports,...optics(3,2,100,150)],notes:'SFP uplinks at Gi0/3 and Gi0/4.',
}));

const serverPower = RAW_PROFILES.find(p=>p.id==='generic-server-2u')!.ports.filter(p=>p.role==='power');
const at = (ports: PortSpec[], x: number, y: number, z: number): PortSpec[] => ports.map((p,i)=>({...p,anchorMm:[x-i*45,y,z]}));
RAW_PROFILES.splice(RAW_PROFILES.indexOf(router) + 1, 0, DeviceProfileSchema.parse({
  ...router,id:'generic-firewall-1u',category:'firewall',engineFactoryKey:'firewall',enginePortCount:8,depthMm:320,estimatedWatts:60,
  displayName:'Next-Gen Firewall 1U (8 GE)',displayNameVi:'Tường lửa 1U (8 cổng GE)',chassisColor:'#3b2a2a',accentColor:'#dc2626',
  notes:'Stateful firewall: zones, policies, NAT, inspection, web filter, IPsec VPN and failover. Gi0/0 to Gi0/7.',
  ports:[...makeFrontEthernetPorts(8,0,{startXMm:-110,pitchMm:28,zMm:160,labelPrefix:'Gi0/',labelBase:0}),
    ...at(router.ports.filter(p=>p.role==='console'),150,0,160),...at(router.ports.filter(p=>p.role==='power'),165,0,-160)],
}),DeviceProfileSchema.parse({
  ...router,id:'generic-firewall-2u',category:'firewall',engineFactoryKey:'firewall',enginePortCount:16,heightU:2,depthMm:450,estimatedWatts:220,
  displayName:'Data Center Firewall 2U (12 GE + 4 SFP)',displayNameVi:'Tường lửa trung tâm 2U (12 GE + 4 SFP)',chassisColor:'#3b2a2a',accentColor:'#dc2626',
  notes:'The same firewall with more ports and two power supplies. Gi0/0 to Gi0/11 copper, Gi0/12 to Gi0/15 SFP.',
  ports:[...makeFrontEthernetPorts(12,0,{startXMm:-110,pitchMm:22,zMm:225,rows:2,labelPrefix:'Gi0/',labelBase:0}),...optics(12,4,60,225),
    ...at(router.ports.filter(p=>p.role==='console'),160,0,225),...at(serverPower,165,0,-225)],
}));

// Models with 10G, 25G and 100G ports. Port numbers run on across the types, as on the CLI.
const switchBack = sw24.ports.filter((p) => p.role !== 'network');
const routerBack = router.ports.filter((p) => p.role !== 'network');
const insertAfter = (id: string, ...profiles: DeviceProfile[]) => RAW_PROFILES.splice(RAW_PROFILES.findIndex((p) => p.id === id) + 1, 0, ...profiles);

insertAfter('generic-switch-24', DeviceProfileSchema.parse({
  ...sw24,id:'generic-switch-24x',enginePortCount:undefined,engineLayout:'24ge+4sfp+',
  displayName:'Access Switch 24 GE + 4 SFP+ 10G',displayNameVi:'Switch truy cập 24 GE + 4 SFP+ 10G',
  notes:'24 copper ports for users (Gi0/1 to Gi0/24) and four 10G uplinks (Te0/25 to Te0/28).',
  ports:[...makeFrontEthernetPorts(24,0,{startXMm:-180,pitchMm:22,zMm:170,rows:2,labelPrefix:'Gi0/',labelBase:1}),...optics(24,4,140,170,'sfp+'),...switchBack],
}));
insertAfter('generic-core-switch-24', DeviceProfileSchema.parse({
  ...sw24,id:'generic-core-switch-fiber',enginePortCount:undefined,engineLayout:'24sfp++6qsfp28',icon:'core-chassis',accentColor:'#4338ca',estimatedWatts:320,
  displayName:'Core Switch L3 24 SFP+ 10G + 6 QSFP28 100G',displayNameVi:'Core Switch L3 24 SFP+ 10G + 6 QSFP28 100G',
  notes:'Multilayer core with IP routing. Te0/1 to Te0/24 at 10G, Hu0/25 to Hu0/30 at 100G.',
  ports:[...optics(0,24,-195,170,'sfp+',0,22),...optics(24,6,120,170,'qsfp28',24,26),...switchBack],
}), DeviceProfileSchema.parse({
  ...sw24,id:'generic-leaf-switch',enginePortCount:undefined,engineLayout:'48sfp28+6qsfp28',accentColor:'#4338ca',estimatedWatts:380,
  displayName:'Leaf Switch 48 SFP28 25G + 6 QSFP28 100G',displayNameVi:'Switch Leaf 48 SFP28 25G + 6 QSFP28 100G',
  notes:'Top of a server rack: Twe0/1 to Twe0/48 at 25G for servers, Hu0/49 to Hu0/54 at 100G to the spines.',
  ports:[...optics(0,48,-215,170,'sfp28',0,14.6),...optics(48,6,146,170,'qsfp28',48,26),...switchBack],
}), DeviceProfileSchema.parse({
  ...sw24,id:'generic-spine-switch',enginePortCount:undefined,engineLayout:'32qsfp28',icon:'core-chassis',accentColor:'#4338ca',estimatedWatts:450,
  displayName:'Spine Switch L3 32 QSFP28 100G',displayNameVi:'Switch Spine L3 32 QSFP28 100G',
  notes:'Joins every leaf at 100G with IP routing. Hu0/1 to Hu0/32.',
  ports:[...optics(0,32,-192,170,'qsfp28',0,25.6),...switchBack],
}));
/** Switches in one stack: a chassis and a power supply each, the stack cables already in place behind them. */
function stackProfile(id: string, members: number, member: { ge: number; sfp: number }, name: string, nameVi: string): DeviceProfile {
  const each = member.ge + member.sfp;
  const rows = Array.from({ length: members }, (_, k) => {
    const y = ((members - 1) / 2 - k) * 44.45;
    const base = k * each;
    const wide = member.ge > 24;
    const uplinks = member.ge
      ? optics(base + member.ge, member.sfp, wide ? 166 : 140, 170, 'sfp+', k * member.sfp)
      : optics(base, member.sfp, -170, 170, 'sfp+', k * member.sfp, 24);
    const ports = [
      ...makeFrontEthernetPorts(member.ge, base, { startXMm: wide ? -192 : -180, pitchMm: wide ? 14.5 : 22, zMm: 170, rows: 2, labelPrefix: `Gi${k + 1}/0/`, labelBase: 1 }),
      ...uplinks.map((p, i) => ({ ...p, label: `Te${k + 1}/${member.ge ? 1 : 0}/${i + 1}` })),
      ...switchBack.filter((p) => p.id === 'psu1').map((p) => ({ ...p, id: `psu${k + 1}`, label: `PSU ${k + 1}` })),
      ...(k ? [] : switchBack.filter((p) => p.role === 'console')),
    ];
    return ports.map((p) => ({ ...p, anchorMm: [p.anchorMm[0], Number((p.anchorMm[1] + y).toFixed(2)), p.anchorMm[2]] }));
  });
  const layout = [...(member.ge ? [`${member.ge}ge`] : []), `${member.sfp}sfp+`].join('+');
  return DeviceProfileSchema.parse({
    ...sw24, id, enginePortCount: undefined, engineLayout: Array(members).fill(layout).join('|'), heightU: members, icon: 'core-stack', accentColor: '#0f766e', estimatedWatts: members * 120,
    displayName: name, displayNameVi: nameVi,
    notes: `${members} switches that act as one over a StackWise ring. Ports are named by member: ${member.ge ? 'Gi2/0/1 and Te2/1/1 are' : 'Te2/0/1 is'} on the second one. Each member has its own power supply.`,
    ports: rows.flat(),
  });
}
insertAfter('generic-switch-24x',
  ...[2, 3, 4].map((n) => stackProfile(`generic-switch-stack-${n}`, n, { ge: 24, sfp: 4 }, `Switch Stack ${n} × 24 GE + 4 SFP+ 10G`, `Cụm switch xếp chồng ${n} × 24 GE + 4 SFP+ 10G`)),
  stackProfile('generic-switch-stack-48', 2, { ge: 48, sfp: 4 }, 'Switch Stack 2 × 48 GE + 4 SFP+ 10G', 'Cụm switch xếp chồng 2 × 48 GE + 4 SFP+ 10G'),
  stackProfile('generic-switch-stack-fiber', 2, { ge: 0, sfp: 24 }, 'Core Switch Stack 2 × 24 SFP+ 10G', 'Cụm core xếp chồng 2 × 24 SFP+ 10G'));
/** A switch with two stack ports at the back: on its own until a stack cable joins it to the next one. */
function stackableProfile(id: string, member: { ge: number; sfp: number }, name: string, nameVi: string): DeviceProfile {
  const wide = member.ge > 24;
  const uplinks = member.ge ? optics(member.ge, member.sfp, wide ? 166 : 140, 170, 'sfp+') : optics(0, member.sfp, -170, 170, 'sfp+', 0, 24);
  const layout = [...(member.ge ? [`${member.ge}ge`] : []), `${member.sfp}sfp+`].join('+');
  return DeviceProfileSchema.parse({
    ...sw24, id, enginePortCount: undefined, engineLayout: `${layout}|`, accentColor: '#0f766e', estimatedWatts: 120,
    displayName: name, displayNameVi: nameVi,
    notes: `StackWise: join up to eight with stack cables, STACK 2 to STACK 1 of the next, and they act as one switch. Ports are named by member: ${member.ge ? 'Gi1/0/1 and Te1/1/1' : 'Te1/0/1'}.`,
    ports: [
      ...makeFrontEthernetPorts(member.ge, 0, { startXMm: wide ? -192 : -180, pitchMm: wide ? 14.5 : 22, zMm: 170, rows: 2, labelPrefix: 'Gi1/0/', labelBase: 1 }),
      ...uplinks.map((p, i) => ({ ...p, label: `Te1/${member.ge ? 1 : 0}/${i + 1}` })),
      ...switchBack,
      ...[1, 2].map((n): PortSpec => ({
        id: `stack${n}`, label: `STACK ${n}`, role: 'stack', connector: 'stack', media: ['stack'], face: 'rear',
        anchorMm: [n === 1 ? -88 : -34, 0, -170], outwardNormal: [0, 0, -1], supported: true, socketCapacity: 1,
      })),
    ],
  });
}
insertAfter('generic-switch-24x',
  stackableProfile('generic-switch-stackable', { ge: 24, sfp: 4 }, 'Stackable Switch 24 GE + 4 SFP+ 10G', 'Switch có cổng Stack 24 GE + 4 SFP+ 10G'),
  stackableProfile('generic-switch-stackable-48', { ge: 48, sfp: 4 }, 'Stackable Switch 48 GE + 4 SFP+ 10G', 'Switch có cổng Stack 48 GE + 4 SFP+ 10G'),
  stackableProfile('generic-switch-stackable-fiber', { ge: 0, sfp: 24 }, 'Stackable Core Switch 24 SFP+ 10G', 'Core switch có cổng Stack 24 SFP+ 10G'));
insertAfter('generic-router-1u', DeviceProfileSchema.parse({
  ...router,id:'generic-router-10g',enginePortCount:undefined,engineLayout:'4ge+4sfp++2qsfp28',estimatedWatts:180,
  displayName:'WAN Router 4 GE + 4 SFP+ 10G + 2 QSFP28 100G',displayNameVi:'Router WAN 4 GE + 4 SFP+ 10G + 2 QSFP28 100G',
  notes:'Head office or provider edge. Gi0/0 to Gi0/3, Te0/4 to Te0/7, Hu0/8 and Hu0/9.',
  ports:[...makeFrontEthernetPorts(4,0,{startXMm:-170,pitchMm:28,zMm:150,labelPrefix:'Gi0/',labelBase:0}),...optics(4,4,-30,150,'sfp+'),...optics(8,2,40,150,'qsfp28',4,26),...routerBack],
}));
const firewall2u = RAW_PROFILES.find((p) => p.id === 'generic-firewall-2u')!;
insertAfter('generic-firewall-1u', DeviceProfileSchema.parse({
  ...RAW_PROFILES.find((p) => p.id === 'generic-firewall-1u')!,id:'generic-firewall-1u-sfp',enginePortCount:undefined,engineLayout:'8ge+2sfp+2sfp+',icon:'firewall-flame',
  displayName:'Next-Gen Firewall 1U 8 GE + 2 SFP + 2 SFP+ 10G',displayNameVi:'Tường lửa 1U 8 GE + 2 SFP + 2 SFP+ 10G',
  notes:'Office firewall with optical uplinks. Gi0/0 to Gi0/7 copper, Gi0/8 and Gi0/9 SFP, Te0/10 and Te0/11 at 10G.',
  ports:[...makeFrontEthernetPorts(8,0,{startXMm:-150,pitchMm:24,zMm:160,labelPrefix:'Gi0/',labelBase:0}),...optics(8,2,60,160),...optics(10,2,90,160,'sfp+',2),
    ...at(router.ports.filter(p=>p.role==='console'),150,0,160),...at(router.ports.filter(p=>p.role==='power'),165,0,-160)],
}));
insertAfter('generic-firewall-2u', DeviceProfileSchema.parse({
  ...firewall2u,id:'generic-firewall-dc',enginePortCount:undefined,engineLayout:'8ge+8sfp++4qsfp28',icon:'firewall-chassis',estimatedWatts:650,
  displayName:'Data Center Firewall 2U 8 GE + 8 SFP+ 10G + 4 QSFP28 100G',displayNameVi:'Tường lửa Data Center 2U 8 GE + 8 SFP+ 10G + 4 QSFP28 100G',
  notes:'For the core of a data center. Gi0/0 to Gi0/7, Te0/8 to Te0/15, Hu0/16 to Hu0/19.',
  ports:[...makeFrontEthernetPorts(8,0,{startXMm:-190,pitchMm:22,zMm:225,rows:2,labelPrefix:'Gi0/',labelBase:0}),...optics(8,8,-75,225,'sfp+'),...optics(16,4,35,225,'qsfp28',8,26),
    ...at(router.ports.filter(p=>p.role==='console'),160,0,225),...at(serverPower,165,0,-225)],
}));
const server2u = RAW_PROFILES.find((p) => p.id === 'generic-server-2u')!;
insertAfter('generic-server-2u', ...([['10g','sfp+','10G'],['25g','sfp28','25G']] as const).map(([id, cage, rate]) => DeviceProfileSchema.parse({
  ...server2u,id:`generic-server-${id}`,engineNic:cage,
  displayName:`Rack Server 2U · ${CAGE_NAME[cage]} ${rate}`,displayNameVi:`Máy chủ Rack 2U · ${CAGE_NAME[cage]} ${rate}`,
  notes:`The same server with a ${rate} network card.`,
  ports:server2u.ports.map((p) => (p.id === 'eth0' ? { ...p, connector:'sfp', media:['fiber-mm','fiber-sm','sfp-dac'], cage } : p)),
})));

const PROFILE_ALIASES: Record<string, string> = {
  'generic-router': 'generic-router-1u',
  'generic-switch': 'generic-switch-8',
  'generic-firewall': 'generic-firewall-1u',
  firewall: 'generic-firewall-1u',
  'generic-server': 'generic-server-2u',
  'generic-wlc': 'generic-wlc-1u',
  'generic-camera': 'generic-ip-camera',
  camera: 'generic-ip-camera',
  'generic-printer': 'generic-network-printer',
  printer: 'generic-network-printer',
  'generic-phone': 'generic-ip-phone',
  voip: 'generic-ip-phone',
  phone: 'generic-ip-phone',
  'patch-panel': 'passive-patch-24',
  pdu: 'rack-pdu-8',
};

export const DEVICE_PROFILES: readonly DeviceProfile[] = Object.freeze(RAW_PROFILES);

const PROFILE_MAP = new Map<string, DeviceProfile>(DEVICE_PROFILES.map((p) => [p.id, p]));

export function resolveProfileId(profileId: string): string {
  return PROFILE_ALIASES[profileId] ?? profileId;
}

export function getDeviceProfile(profileId: string): DeviceProfile | undefined {
  return PROFILE_MAP.get(resolveProfileId(profileId));
}

// ---------------------------------------------------------------- expansion modules

/** What a chassis takes: the modules on offer, and the most ports it carries of copper and in all. */
const EXPANDABLE: Partial<Record<DeviceProfile['category'], { modules: string[]; copper: number; total: number }>> = {
  switch: { modules: ['8ge', '4sfp', '4sfp+', '4sfp28', '2qsfp28'], copper: 48, total: 60 },
  router: { modules: ['1ge', '2sfp', '2sfp+', '2sfp28', '2qsfp28'], copper: 8, total: 24 },
  firewall: { modules: ['1ge', '2sfp', '2sfp+', '2sfp28', '2qsfp28'], copper: 8, total: 24 },
  server: { modules: ['2ge', '4ge', '2sfp+', '2sfp28', '1qsfp28'], copper: 9, total: 9 },
};

const splitModule = (module: string): [count: number, type: 'ge' | CageType] => {
  const m = /^(\d+)(.+)$/.exec(module)!;
  return [Number(m[1]), m[2] as 'ge' | CageType];
};

type Fitted = { profileId: string; modules?: string[] };
const FITTED = new Map<string, PortSpec[]>();

/** Every port of a device: its model's, then those of its expansion modules. */
export function portsOf(device: Fitted): PortSpec[] {
  const profile = getDeviceProfile(device.profileId);
  if (!profile) return [];
  if (!device.modules?.length) return profile.ports;
  const key = `${profile.id}|${device.modules.join(',')}`;
  let ports = FITTED.get(key);
  if (!ports) {
    if (FITTED.size > 500) FITTED.clear();
    FITTED.set(key, (ports = withModules(profile, device.modules)));
  }
  return ports;
}

function withModules(profile: DeviceProfile, modules: string[]): PortSpec[] {
  const ports = [...profile.ports];
  let engine = ports.filter((p) => p.role === 'network' && p.supported).length;
  // The network cards of a server go into its slots at the back.
  const face = profile.category === 'server' ? 'rear' : 'front';
  const front = ports.filter((p) => p.face === face).flatMap((p) => (p.role === 'power' ? [p.anchorMm[0] - 14, p.anchorMm[0], p.anchorMm[0] + 14] : [p.anchorMm[0]]));
  const z = ports.find((p) => p.face === face)?.anchorMm[2] ?? (face === 'front' ? 1 : -1) * profile.depthMm / 2;
  // New ports go where the panel is still empty, from the right; a full panel gets a second row above.
  const edge = Math.min(profile.widthMm, RACK_W) / 2 - 18;
  const free: number[] = [];
  for (let x = edge; x > -edge; x -= 1) if (front.every((f) => Math.abs(f - x) >= 17) && free.every((f) => Math.abs(f - x) >= 17)) free.push(x);
  let n = 0;
  modules.forEach((module, slot) => {
    const [count, type] = splitModule(module);
    for (let i = 0; i < count; i++, n++, engine++) {
      const col = Math.floor(n / 2);
      const x = free[col] ?? edge - ((col - free.length) % 26) * 17;
      const optical = type !== 'ge';
      ports.push({
        id: `m${slot + 1}p${i + 1}`,
        label: `${optical ? CAGE_NAME[type] : 'GE'} M${slot + 1}/${i + 1}`,
        role: 'network',
        connector: optical ? 'sfp' : 'rj45',
        media: optical ? ['fiber-mm', 'fiber-sm', 'sfp-dac'] : ['copper-straight', 'copper-crossover'],
        ...(optical && type !== 'sfp' ? { cage: type } : {}),
        face,
        anchorMm: [Number(x.toFixed(2)), (n % 2 ? -8 : 8) + (free[col] === undefined ? 12 : 0), z],
        outwardNormal: [0, 0, face === 'front' ? 1 : -1],
        engineInterfaceSelector: `physical-ethernet:${engine}`,
        supported: true,
        socketCapacity: 1,
      });
    }
  });
  return ports;
}

/** Whether a model has slots for expansion modules at all. */
export const takesModules = (profileId: string): boolean => {
  const profile = getDeviceProfile(profileId);
  return Boolean(profile?.engineFactoryKey && EXPANDABLE[profile.category] && !profile.engineLayout?.includes('|'));
};

/** The expansion modules that still fit in a device. */
export function modulesFor(device: Fitted): string[] {
  const profile = getDeviceProfile(device.profileId);
  // A stack grows by a whole switch.
  if (profile?.engineLayout?.includes('|')) return [];
  const rule = EXPANDABLE[profile?.category ?? 'pc'];
  const have = portsOf(device).filter((p) => p.role === 'network' && p.supported).length;
  return (device.modules?.length ?? 0) >= 16 ? [] : (rule?.modules ?? []).filter((m) => {
    const [count, type] = splitModule(m);
    return have + count <= (type === 'ge' ? rule!.copper : rule!.total);
  });
}

export function requireDeviceProfile(profileId: string): DeviceProfile {
  const profile = getDeviceProfile(profileId);
  if (!profile) {
    throw new Error(`Unknown device profile "${profileId}"`);
  }
  return profile;
}

/** Maps upstream engine device kind + wireless/portCount options to a verified Academy profile. */
export function defaultProfileForKind(
  kind: 'router' | 'firewall' | 'switch' | 'pc' | 'laptop' | 'camera' | 'printer' | 'voip' | 'server' | 'wlc' | 'ap',
  portCount?: number,
  /** The ports in full, for models with more than RJ45 and 1G SFP. */
  layout?: string,
): DeviceProfile {
  const exact = layout ? DEVICE_PROFILES.find((p) => p.engineFactoryKey === kind && (p.engineLayout === layout || (p.engineNic && `1${p.engineNic}` === layout))) : undefined;
  if (exact) return exact;
  if (kind==='switch' && portCount && portCount>26) return requireDeviceProfile('generic-switch-48');
  if (kind==='firewall' && portCount && portCount>8) return requireDeviceProfile('generic-firewall-2u');
  if (kind==='router' && portCount===5) return requireDeviceProfile('generic-router-sfp');
  if (kind === 'switch' && portCount && portCount > 8) return requireDeviceProfile('generic-switch-24');
  switch (kind) {
    case 'router':
      return requireDeviceProfile('generic-router-1u');
    case 'firewall':
      return requireDeviceProfile('generic-firewall-1u');
    case 'switch':
      return requireDeviceProfile('generic-switch-8');
    case 'server':
      return requireDeviceProfile('generic-server-2u');
    case 'wlc':
      return requireDeviceProfile('generic-wlc-1u');
    case 'ap':
      return requireDeviceProfile('generic-ap');
    case 'laptop':
      return requireDeviceProfile('generic-laptop');
    case 'camera':
      return requireDeviceProfile('generic-ip-camera');
    case 'printer':
      return requireDeviceProfile('generic-network-printer');
    case 'voip':
      return requireDeviceProfile('generic-ip-phone');
    default:
      return requireDeviceProfile('generic-pc');
  }
}

/** The model whose ports begin a given list of ports, and the expansion modules that make up the rest. */
export function modelForPorts(kind: Parameters<typeof defaultProfileForKind>[0], types: string[], layout?: string): { profile: DeviceProfile; modules: string[] } {
  const usual = defaultProfileForKind(kind, types.length, layout);
  const typesOf = (p: DeviceProfile) => p.ports.filter((x) => x.role === 'network' && x.supported).map((x) => (x.connector === 'sfp' ? (x.cage ?? 'sfp') : 'ge'));
  const starts = (list: string[], whole: string[]) => list.length <= whole.length && list.every((t, i) => t === whole[i]);
  if (!EXPANDABLE[usual.category] || starts(types, typesOf(usual))) return { profile: usual, modules: [] };
  const base = DEVICE_PROFILES.filter((p) => p.engineFactoryKey === kind && starts(typesOf(p), types)).sort((a, b) => typesOf(b).length - typesOf(a).length)[0];
  if (!base) return { profile: usual, modules: [] };
  const groups: [number, string][] = [];
  for (const type of types.slice(typesOf(base).length)) {
    const last = groups.at(-1);
    if (last?.[1] === type && last[0] < 24) last[0]++;
    else groups.push([1, type]);
  }
  return { profile: base, modules: groups.slice(0, 16).map(([n, type]) => `${n}${type}`) };
}

/** Resolves semantic selectors from fixtures (e.g. `first-supported-physical-ethernet`) into profile port IDs. */
export function resolveSemanticPortSelector(profile: DeviceProfile, selector: string): PortSpec | undefined {
  const networkPorts = profile.ports.filter((p) => p.role === 'network' && p.supported);
  const ordinals: Record<string, number> = {
    'first-supported-physical-ethernet': 0,
    'second-supported-physical-ethernet': 1,
    'third-supported-physical-ethernet': 2,
    'fourth-supported-physical-ethernet': 3,
  };
  if (selector in ordinals) {
    return networkPorts[ordinals[selector]!];
  }
  const idxMatch = /^physical-ethernet:(\d+)$/.exec(selector);
  if (idxMatch) {
    return networkPorts[Number(idxMatch[1])];
  }
  return profile.ports.find(
    (p) => p.id.toLowerCase() === selector.toLowerCase() || p.label.toLowerCase() === selector.toLowerCase(),
  );
}
