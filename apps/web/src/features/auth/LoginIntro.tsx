import { BrandName } from '../../components/BrandLogo';
import router from './art/router.svg';
import network from './art/network.webp';

export function LoginIntro({ vi }: { vi: boolean }) {
  const links = [
    ['#/courses', vi ? 'Lộ trình CCNA' : 'CCNA path', vi ? '8 chặng' : '8 stages'],
    ['#/labs', vi ? 'Kho Lab' : 'Lab library', vi ? '157 bài lab' : '157 labs'],
    ['#/', vi ? 'Mô phỏng' : 'Sandbox', vi ? 'Thực hành tự do' : 'Open practice'],
  ];
  return (
    <div className="login-intro">
      <a className="login-title" href="#/home" aria-label="OneNetLab" translate="no">
        <img src={router} alt="" width="210" height="184" />
        <BrandName />
      </a>
      <nav className="login-console" aria-label={vi ? 'Truy cập nhanh' : 'Quick links'}>
        <div className="login-console-bar">
          <i aria-hidden="true" />
          <span>
            <BrandName /> Console
          </span>
        </div>
        <div className="login-console-content">
          <p>
            <b aria-hidden="true">&gt;_ </b>
            {vi ? 'Bắt đầu ngay trên trình duyệt' : 'Start right in your browser'}
          </p>
          {links.map(([href, title, detail]) => (
            <a href={href} key={href}>
              <span aria-hidden="true">[↗]</span>
              {title}
              <strong>{detail}</strong>
            </a>
          ))}
        </div>
      </nav>
      <img className="login-network" src={network} alt="" width="1881" height="836" />
    </div>
  );
}
