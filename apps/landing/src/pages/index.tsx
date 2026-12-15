const Ic = {
  arrow: () => (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M5 12h14M13 5l7 7-7 7" />
    </svg>
  ),
  xLogo: () => (
    <svg viewBox="0 0 24 24" fill="currentColor">
      <path d="M18.244 2H21.5l-7.45 8.51L23 22h-6.59l-5.16-6.74L5.4 22H2.14l7.97-9.1L1.6 2h6.74l4.66 6.16L18.244 2zm-1.15 18h1.83L7.02 3.9H5.06l12.034 16.1z" />
    </svg>
  ),
};

// ─────────────────────────────────────────────────────────────────────
function Logo() {
  return (
    <div className="brand-mark">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/assets/backspace-icon.png" alt="" />
      <span className="wm">backspace</span>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Network background — floating market/topic nodes + animated bezier
// connections. Ported verbatim from the prototype.
function NetworkBackdrop() {
  const nodes = [
    {
      x: '14%',
      y: '22%',
      w: 160,
      h: 108,
      label: 'BTC/USD',
      image: '/assets/thumbnails/btcusd.png',
      anim: 0,
    },
    {
      x: '46%',
      y: '8%',
      w: 140,
      h: 140,
      label: 'Geopolitics',
      image: '/assets/thumbnails/geopolitics.png',
      anim: 1,
    },
    {
      x: '80%',
      y: '18%',
      w: 140,
      h: 160,
      label: 'Tech',
      image: '/assets/thumbnails/tech.png',
      anim: 2,
    },
    {
      x: '8%',
      y: '56%',
      w: 130,
      h: 170,
      label: 'Fed',
      image: '/assets/thumbnails/fed.png',
      anim: 3,
    },
    {
      x: '74%',
      y: '48%',
      w: 120,
      h: 150,
      label: 'AI',
      image: '/assets/thumbnails/ai.png',
      anim: 4,
    },
    {
      x: '18%',
      y: '82%',
      w: 150,
      h: 118,
      label: 'Defense',
      image: '/assets/thumbnails/defense.png',
      anim: 5,
    },
    {
      x: '52%',
      y: '88%',
      w: 120,
      h: 100,
      label: 'Energy',
      image: '/assets/thumbnails/energy.png',
      anim: 1,
    },
    {
      x: '82%',
      y: '78%',
      w: 150,
      h: 130,
      label: 'Politics',
      image: '/assets/thumbnails/politics.png',
      anim: 2,
    },
    {
      x: '36%',
      y: '66%',
      w: 110,
      h: 96,
      label: 'Culture',
      image: '/assets/thumbnails/culture.png',
      anim: 0,
    },
  ];

  const tags: Array<{
    x: string;
    y: string;
    kind: 'up' | 'down' | 'cat';
    text: string;
    pct?: string;
  }> = [
    { x: '5%', y: '46%', kind: 'down', text: '-25bp' },
    { x: '25%', y: '34%', kind: 'up', text: 'Up', pct: '85%' },
    { x: '68%', y: '30%', kind: 'up', text: 'Yes', pct: '52%' },
    { x: '90%', y: '38%', kind: 'cat', text: 'Crypto' },
    { x: '42%', y: '24%', kind: 'cat', text: 'Macro' },
    { x: '78%', y: '66%', kind: 'cat', text: 'Culture' },
    { x: '14%', y: '72%', kind: 'cat', text: 'Politics' },
    { x: '42%', y: '78%', kind: 'down', text: 'No', pct: '48%' },
    { x: '72%', y: '90%', kind: 'down', text: 'Down', pct: '15%' },
    { x: '58%', y: '58%', kind: 'cat', text: 'AI' },
  ];

  const paths = [
    'M 5,30 C 18,34 24,18 36,22 S 60,18 72,18 88,28 96,30',
    'M 4,60 C 16,70 28,60 42,72 S 64,70 78,62 92,68 98,62',
    'M 12,86 C 28,80 40,92 56,86 S 78,92 92,82',
    'M 50,8 C 50,30 36,50 50,68 S 64,84 50,96',
  ];

  return (
    <div className="net">
      <svg
        className="lines"
        preserveAspectRatio="none"
        viewBox="0 0 100 100"
      >
        {paths.map((d, i) => (
          <path
            key={i}
            d={d}
            style={{
              strokeDasharray: i % 2 ? '2 6' : '0',
              animationDelay: `${i * 0.6}s`,
            }}
          />
        ))}
      </svg>

      {nodes.map((n, i) => (
        <div
          key={i}
          className="node"
          style={{
            left: n.x,
            top: n.y,
            width: n.w,
            height: n.h,
            animationDelay: `${n.anim * 1.1}s`,
            transform: `rotate(${(i % 2 ? -1 : 1) * (1 + (i % 3))}deg)`,
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={n.image} alt="" loading="lazy" decoding="async" />
          <div className="lbl">{n.label}</div>
        </div>
      ))}

      {tags.map((tg, i) => (
        <span
          key={i}
          className={'tag ' + tg.kind}
          style={{ left: tg.x, top: tg.y }}
        >
          {tg.text}
          {tg.pct && <span className="pct">{tg.pct}</span>}
        </span>
      ))}
    </div>
  );
}

function Background() {
  return (
    <div className="bg-wrap">
      <div className="bg-grid" />
      <NetworkBackdrop />
      <div className="bg-scan" />
      <div className="bg-noise" />
    </div>
  );
}


export default function Home() {

  return (
    <>
      <Background />

      <div className="topbar fade">
        <Logo />
        <a
          className="sicon"
          href="https://x.com/backspacehq"
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Backspace on X"
        >
          {Ic.xLogo()}
        </a>
      </div>

      <main className="hero">
        <h1 className="title fade d1">
          The new <span className="accent">social</span>{' '}
          <span className="accent">layer</span> for markets.
        </h1>

        <p className="subtitle fade d2">
          Backspace is the feed where every opinion has a price. Post takes,
          run prediction markets on them, and stack reputation across
          crypto-native communities.
        </p>


        <a className="submit fade d3" style={{ maxWidth: 400, textDecoration: 'none' }} href="https://backspace.to/auth/login">
          Sign in to Backspace <span className="arrow">{Ic.arrow()}</span>
        </a>
      </main>

      <div className="ribbon">
        <span>
          <span className="rd" />
          Prediction Markets
        </span>
        <span>
          <span
            className="rd"
            style={{ background: 'var(--accent-orange)' }}
          />
          Onchain Identity
        </span>
        <span>
          <span className="rd" style={{ background: 'var(--accent-blue)' }} />
          Community Feeds
        </span>
        <span>
          <span
            className="rd"
            style={{ background: 'var(--accent-green)' }}
          />
          Reputation Scoring
        </span>
      </div>

      <footer>
        <div>© 2026 Backspace Labs · v0.4.2-beta</div>
      </footer>

      <div className="giant fill" aria-hidden="true">
        backspace
      </div>
    </>
  );
}
