import { useState } from 'react';
import { isValidIp, PORT_TYPES, prefixToMask, typeOfPort, type Interface, type Server } from '@ccna-sim/engine';
import { maskToPrefixSafe, type HostProps } from '../shared';

/** The ports of extra network cards, each with an address of its own. */
export function NetworkCards({ srv, isVi, notify }: Omit<HostProps, 'pc'> & { srv: Server }) {
  if (!srv.cards.length) return null;
  return (
    <div className="devcfg-section" data-testid="cfg-cards">
      <div className="devcfg-section-head">
        <h3>{isVi ? 'Card mạng lắp thêm' : 'Extra network cards'}</h3>
        <span className="muted small">{isVi ? 'Cổng mặc định và DNS dùng chung với eth0' : 'The gateway and DNS are those of eth0'}</span>
      </div>
      {srv.cards.map((port, k) => (
        <Card key={`${port.name}:${port.ip?.address}/${port.ip?.prefix}`} srv={srv} port={port} name={`eth${k + 1}`} isVi={isVi} notify={notify} />
      ))}
    </div>
  );
}

function Card({ srv, port, name, isVi, notify }: Omit<HostProps, 'pc'> & { srv: Server; port: Interface; name: string }) {
  const [ip, setIp] = useState(port.ip?.address ?? '');
  const [mask, setMask] = useState(port.ip ? prefixToMask(port.ip.prefix) : '255.255.255.0');
  const [wrong, setWrong] = useState('');
  const apply = (e: React.FormEvent) => {
    e.preventDefault();
    const prefix = maskToPrefixSafe(mask);
    const address = ip.trim();
    if (address && (!isValidIp(address) || prefix === null)) return setWrong(isVi ? 'Địa chỉ IP hoặc mặt nạ không hợp lệ.' : 'That address or mask is not valid.');
    setWrong('');
    srv.addressCard(port, address || undefined, prefix ?? 24);
    srv.network?.converge();
    if (address) notify(isVi ? `Đã đặt IP ${address}/${prefix} cho ${name}` : `${name} is ${address}/${prefix}`, `ip addr add ${address}/${prefix} dev ${name}`);
    else notify(isVi ? `Đã xóa IP của ${name}` : `${name} has no address now`, `ip addr flush dev ${name}`);
  };
  return (
    <form onSubmit={apply} data-testid={`cfg-card-${name}`}>
      <div className="devcfg-grid-2">
        <label className="devcfg-field">
          {name} · {PORT_TYPES[typeOfPort(port)].label} · {port.isUp ? (isVi ? 'đang nối' : 'up') : isVi ? 'chưa nối' : 'down'}
          <input type="text" value={ip} placeholder="10.0.0.10" onChange={(e) => setIp(e.target.value)} />
        </label>
        <label className="devcfg-field">
          {isVi ? 'Mặt nạ mạng' : 'Subnet Mask'}
          <input type="text" value={mask} onChange={(e) => setMask(e.target.value)} />
        </label>
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
        <button type="submit" className="btn-xs">{isVi ? `Áp dụng ${name}` : `Apply ${name}`}</button>
        {wrong && <span className="warn-text small" role="alert">{wrong}</span>}
      </div>
    </form>
  );
}
