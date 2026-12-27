import { Glyph } from '../../components/Glyph';
import { pagePath } from '../../seo/pages';

const topics = [
  {
    icon: 'layers',
    vi: ['Chuyển mạch', 'Chia máy tính thành các VLAN, nối hai switch bằng trunk rồi kiểm tra đường dự phòng với STP và EtherChannel.'],
    en: ['Switching', 'Separate PCs into VLANs, trunk two switches and check redundant paths with STP and EtherChannel.'],
    labs: [['vlans-basic', 'VLAN'], ['trunk-two-switches', 'Trunk 802.1Q'], ['stp-root-bridge', 'STP'], ['etherchannel-lacp', 'LACP']],
  },
  {
    icon: 'router',
    vi: ['Địa chỉ IP và định tuyến', 'Chia subnet, đặt địa chỉ IPv4 và IPv6, rồi so sánh đường đi giữa các chi nhánh với định tuyến tĩnh, OSPF và BGP.'],
    en: ['IP addressing and routing', 'Plan subnets, assign IPv4 and IPv6 addresses and compare branch routes using static routing, OSPF and BGP.'],
    labs: [['subnetting-hosts', 'Subnetting'], ['ipv6-addressing', 'IPv6'], ['ospf-single-area', 'OSPF'], ['bgp-two-providers', 'BGP']],
  },
  {
    icon: 'wifi',
    vi: ['Wi-Fi và dịch vụ mạng', 'Tạo mạng khách trên bộ điều khiển Wi-Fi, cấp IP qua DHCP, phân giải tên miền và thử truy cập qua NAT.'],
    en: ['Wi-Fi and network services', 'Set up guest access on a wireless controller, lease addresses with DHCP, resolve names and test NAT.'],
    labs: [['wlan-enterprise-guest', 'WLAN'], ['dhcp-relay', 'DHCP'], ['dns-records', 'DNS'], ['nat-pat', 'NAT/PAT']],
  },
  {
    icon: 'shield',
    vi: ['Bảo mật và truy cập từ xa', 'Giới hạn thiết bị trên cổng switch, kiểm soát lưu lượng bằng ACL và cấu hình đăng nhập SSH. Thử tường lửa và VPN trong mô phỏng.'],
    en: ['Security and remote access', 'Limit devices on a switch port, filter traffic with ACLs and configure SSH access. Try firewalls and VPNs in the simulator.'],
    labs: [['port-security', 'Port Security'], ['acl-extended', 'ACL'], ['ssh-remote-access', 'SSH'], ['aaa-radius-troubleshoot', 'RADIUS']],
  },
  {
    icon: 'tools',
    vi: ['Bắt gói tin và xử lý sự cố', 'Theo dõi bắt tay TCP, tìm gói bị mất và đọc nhật ký thiết bị. Thử thay đổi độ trễ đường truyền để xem ứng dụng phản hồi ra sao.'],
    en: ['Packet capture and troubleshooting', 'Follow a TCP handshake, find lost packets and read device logs. Change link latency to see how applications respond.'],
    labs: [['tcp-handshake', 'TCP'], ['capture-the-fault', 'Packet capture'], ['syslog-read', 'Syslog'], ['qos-congestion', 'QoS']],
  },
  {
    icon: 'code',
    vi: ['Giám sát và tự động hóa', 'Đọc trạng thái thiết bị qua SNMP, truy vấn cấu hình bằng API và thực hành triển khai thay đổi với Ansible trong lab.'],
    en: ['Monitoring and automation', 'Inspect device status over SNMP, query configuration through APIs and practise rolling out changes with Ansible in the lab.'],
    labs: [['snmpv3-secure', 'SNMPv3'], ['netconf-yang', 'NETCONF'], ['restconf-api', 'RESTCONF'], ['ansible-playbook', 'Ansible']],
  },
] as const;

export function PracticeGuide({ vi }: { vi: boolean }) {
  const locale = vi ? 'vi' : 'en';
  return (
    <section className="home-wrap practice-guide" aria-labelledby="practice-title">
      <div className="practice-heading">
        <h2 id="practice-title">{vi ? 'Thực hành theo chủ đề' : 'Practise by topic'}</h2>
        <a href={pagePath(locale, 'labs')}>{vi ? 'Xem tất cả 157 lab' : 'Browse all 157 labs'} <Glyph name="chevron" /></a>
      </div>
      <div className="practice-topics">
        {topics.map(topic => {
          const [title, summary] = topic[locale];
          return (
            <section key={topic.icon}>
              <Glyph name={topic.icon} size={26} />
              <div>
                <h3>{title}</h3>
                <p>{summary}</p>
                <div className="practice-links">
                  {topic.labs.map(([id, name]) => (
                    <a key={id} href={pagePath(locale, 'labs/' + id)}>{name}</a>
                  ))}
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </section>
  );
}
