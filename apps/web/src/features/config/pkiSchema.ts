/** Keys, certificates and being an authority, on routers (`crypto pki`) and firewalls (`crypto ca`). */
import { NAME, flag, p, value } from './fields';
import type { DeviceClass, Section } from './schema';

export function pkiSection(word: 'ca' | 'pki', only: DeviceClass): Section {
  const server = word === 'pki' ? { header: 'crypto pki server {name}', keys: [p('name', NAME, 'text', 'GOC')] } : { header: 'crypto ca server' };
  const cn = { pattern: '[Cc][Nn]=.+' };
  return {
    id: `${only}-pki`, group: 'security', only, label: ['Chứng chỉ (PKI)', 'Certificates (PKI)'],
    intro: ['Tạo nơi cấp chứng chỉ trên một thiết bị, rồi các thiết bị khác xin chứng chỉ từ đó. Sau khi áp dụng, mở Theo dõi, mục Chứng chỉ để lấy chứng chỉ và cấp cho thiết bị khác.', 'Make one device the authority, and let the others ask it for certificates. After applying, open Certificates under the live views to fetch certificates and to grant requests.'],
    blocks: [
      {
        id: 'point', label: ['Nơi tin cậy (trustpoint)', 'Trustpoint'], header: `crypto ${word} trustpoint {name}`, keys: [p('name', NAME, 'text', 'CONG-TY')], editable: true,
        items: [
          value('url', ['Xin chứng chỉ từ (để trống: tự ký, là CA gốc)', 'Ask for a certificate at (empty: signs itself, a root)'], 'enrollment url {url}', [p('url', ['Địa chỉ', 'Address'], 'text', 'http://10.99.0.9', { pattern: 'http://\\S+' })], { clear: 'enrollment self' }),
          value('subject', ['Tên trên chứng chỉ', 'Name on the certificate'], 'subject-name {cn}', [p('cn', NAME, 'rest', 'CN=vpn.congty.lab', cn)], { clear: 'no subject-name' }),
          value('san', ['Tên và địa chỉ khác', 'Other names and addresses'], 'subject-alt-name {names}', [p('names', ['Cách nhau dấu cách', 'Separated by spaces'], 'rest', '203.0.113.2 vpn2.congty.lab')], { clear: 'no subject-alt-name' }),
          flag('sub', ['Xin làm CA con (được ký cho thiết bị khác)', 'Ask to be an authority below that one'], 'ca-certificate'),
          flag('crl', ['Kiểm tra danh sách thu hồi (CRL)', 'Check the revocation list (CRL)'], 'revocation-check crl'),
        ],
      },
      {
        id: 'server', label: ['Thiết bị này là nơi cấp chứng chỉ', 'This device is the authority'], ...server, editable: true, removeFirst: true,
        items: [
          value('days', ['Thời hạn chứng chỉ (ngày)', 'Certificates last (days)'], 'lifetime certificate {n}', [p('n', ['Ngày', 'Days'], 'number', '730')], { clear: 'lifetime certificate 365' }),
          flag('auto', ['Tự động cấp (CA con vẫn phải duyệt)', 'Grant by itself (other authorities still wait)'], 'grant auto'),
          flag('on', ['Đang chạy', 'Running'], 'no shutdown'),
        ],
      },
    ],
  };
}
