import { ConsoleDemo } from './ConsoleDemo';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BrandName } from '../../components/BrandLogo';

const slides = [
  { id: 'fabric', width: 1914, vi: ['Tự tay dựng mạng.', 'Tự tin làm chủ.'], en: ['Build your network.', 'Build your confidence.'] },
  {
    id: 'configuration',
    width: 1902,
    vi: ['Từ lệnh ping đầu tiên', 'đến cả một hệ thống.'],
    en: ['From your first ping', 'to a whole network.'],
  },
  { id: 'rack', width: 1900, vi: ['Mỗi lần sửa lỗi,', 'bạn hiểu mạng hơn.'], en: ['Every fix teaches you', 'how networks work.'] },
];
const motionPreference = '(prefers-reduced-motion: reduce)';

export function HeroSlider({ children, vi }: { children: ReactNode; vi: boolean }) {
  const banner = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const [running, setRunning] = useState(false);
  const available = useRef(new Set<number>());

  useEffect(() => {
    const preference = matchMedia(motionPreference);
    let inView = false;
    const update = () => setRunning(inView && !document.hidden && !preference.matches);
    const observer = new IntersectionObserver(([entry]) => {
      inView = !!entry?.isIntersecting;
      update();
    });
    observer.observe(banner.current!);
    document.addEventListener('visibilitychange', update);
    preference.addEventListener('change', update);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', update);
      preference.removeEventListener('change', update);
    };
  }, []);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      for (let step = 1; step < slides.length; step++) {
        const index = (current + step) % slides.length;
        if (available.current.has(index)) {
          setCurrent(index);
          break;
        }
      }
    }, 4000);
    return () => window.clearInterval(timer);
  }, [current, running]);

  return (
    <div className="home-banner" ref={banner}>
      <div className="home-slides" aria-hidden="true" data-running={running}>
        {slides.map(({ id, width }, i) => (
          <img
            key={id}
            data-scene={id}
            alt=""
            draggable={false}
            data-active={current === i}
            src={'./home/' + id + '.webp'}
            srcSet={'./home/' + id + '-small.webp 1200w, ./home/' + id + '.webp ' + width + 'w'}
            sizes="100vw"
            fetchPriority={i === 0 ? 'high' : 'low'}
            decoding="async"
            onLoad={async (e) => {
              const image = e.currentTarget;
              try {
                await image.decode();
              } catch {
                if (!image.naturalWidth) return;
              }
              available.current.add(i);
              setCurrent((previous) => (previous === -1 ? i : previous));
            }}
            onError={() => {
              available.current.delete(i);
              setCurrent((previous) => (previous === i ? (available.current.values().next().value ?? -1) : previous));
            }}
          />
        ))}
      </div>
      <div className="home-wrap home-stage">
        <div className="home-intro">
          <div className="hero-brand">
            <h1 aria-label="OneNetLab"><BrandName /></h1>
            <span>CCNA 200-301</span>
          </div>
          <div className="home-slogan">
            {slides.map((slide, index) => (
              <p key={slide.id} aria-hidden={index !== Math.max(current, 0)}>
                {(vi ? slide.vi : slide.en).map((line) => (
                  <span key={line}>{line}</span>
                ))}
              </p>
            ))}
          </div>
          {children}
        </div>
        <ConsoleDemo running={running} vi={vi} />
      </div>
    </div>
  );
}
