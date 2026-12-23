import type { DomainId } from '@ccna-sim/engine';

/** A blueprint domain in the one or two words that fit on a faceplate. */
const VI: Record<DomainId, string> = { '1.0': 'Nền tảng', '2.0': 'Chuyển mạch', '3.0': 'Định tuyến', '4.0': 'Dịch vụ & bảo mật', '5.0': 'Tự động hóa' };
const EN: Record<DomainId, string> = { '1.0': 'Fundamentals', '2.0': 'Switching', '3.0': 'Routing', '4.0': 'Services & security', '5.0': 'Automation' };
export const shortDomain = (d: DomainId, vi: boolean) => (vi ? VI : EN)[d];

/** The same signs as the stages of the path. */
export const DOMAIN_ICON = { '1.0': 'browser', '2.0': 'site', '3.0': 'ip', '4.0': 'vpn', '5.0': 'code' } as const satisfies Record<DomainId, string>;
