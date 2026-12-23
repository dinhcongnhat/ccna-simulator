import { LABS } from '@ccna-sim/engine';
import { pathLabs } from './pathLabs';

const stages: [string, string, string, string[]?][] = [
  ['cli', 'Làm quen với CLI', 'Meet the CLI'],
  ['foundations', 'Nền tảng mạng', 'Network foundations'],
  ['switching', 'Chuyển mạch', 'Switching'],
  ['routing', 'Định tuyến', 'Routing'],
  ['services', 'Dịch vụ IP', 'IP services', ['dhcp-server', 'dhcp-relay', 'nat-pat', 'nat-static']],
  ['security', 'Bảo mật mạng', 'Network security', ['acl-standard', 'acl-extended', 'port-security', 'dhcp-snooping', 'ssh-remote-access']],
  ['automation', 'Tự động hóa', 'Automation', ['restconf-api', 'ansible-playbook']],
  ['capstone', 'Bài tổng hợp', 'Capstone', ['capstone-two-sites', 'capstone-branch-internet']],
];

const domains: Record<string, string> = { cli: '1.0', switching: '2.0', routing: '3.0' };

export function pathStages(locale: keyof typeof pathLabs, hidden: readonly string[]) {
  return stages.map(([slug, vi, en, ids]) => {
    const labs = ids
      ? LABS.filter((l) => ids.includes(l.id) && !hidden.includes(l.id))
      : pathLabs[locale].filter((l) => l.domain === domains[slug] && !hidden.includes(l.id));
    return { slug, title: locale === 'vi' ? vi : en, labs };
  });
}
