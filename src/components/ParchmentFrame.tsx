import React from 'react';

export const GoldOrthodoxCross: React.FC<{ className?: string }> = ({ className = 'h-10 w-10' }) => (
  <svg
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    {/* Subtle vertical & horizontal filigree shafts */}
    <path
      d="M32 7V57M14 26H50"
      stroke="#C69C43"
      strokeWidth="4.2"
      strokeLinecap="round"
    />
    <path
      d="M32 10V54M17 26H47"
      stroke="#E6CA7A"
      strokeWidth="1.6"
      strokeLinecap="round"
    />
    {/* Trefoil / Maltese flared ends matching Ethiopian Orthodox hand cross */}
    {/* Top finial */}
    <circle cx="32" cy="7" r="2.6" fill="#C69C43" />
    <circle cx="28.5" cy="10.2" r="1.8" fill="#D5B15E" />
    <circle cx="35.5" cy="10.2" r="1.8" fill="#D5B15E" />
    {/* Bottom finial */}
    <circle cx="32" cy="57" r="2.6" fill="#C69C43" />
    <circle cx="28.5" cy="53.6" r="1.8" fill="#D5B15E" />
    <circle cx="35.5" cy="53.6" r="1.8" fill="#D5B15E" />
    {/* Left finial */}
    <circle cx="13.5" cy="26" r="2.6" fill="#C69C43" />
    <circle cx="16.8" cy="22.6" r="1.8" fill="#D5B15E" />
    <circle cx="16.8" cy="29.4" r="1.8" fill="#D5B15E" />
    {/* Right finial */}
    <circle cx="50.5" cy="26" r="2.6" fill="#C69C43" />
    <circle cx="47.2" cy="22.6" r="1.8" fill="#D5B15E" />
    <circle cx="47.2" cy="29.4" r="1.8" fill="#D5B15E" />
    {/* Center diamond filigree */}
    <path
      d="M32 19.5L38.5 26L32 32.5L25.5 26L32 19.5Z"
      fill="#FAF7EF"
      stroke="#C69C43"
      strokeWidth="2"
    />
    <path
      d="M32 22.5L35.5 26L32 29.5L28.5 26L32 22.5Z"
      fill="#C69C43"
    />
  </svg>
);

const GoldCornerOrnament: React.FC<{
  position: 'tl' | 'tr' | 'bl' | 'br';
  compact?: boolean;
}> = ({ position, compact = false }) => {
  const posClass =
    position === 'tl'
      ? compact
        ? 'top-3 left-3'
        : 'top-4 left-4 sm:top-6 sm:left-6'
      : position === 'tr'
        ? compact
          ? 'top-3 right-3'
          : 'top-4 right-4 sm:top-6 sm:right-6'
        : position === 'bl'
          ? compact
            ? 'bottom-3 left-3'
            : 'bottom-4 left-4 sm:bottom-6 sm:left-6'
          : compact
            ? 'bottom-3 right-3'
            : 'bottom-4 right-4 sm:bottom-6 sm:right-6';

  const transform =
    position === 'tl'
      ? ''
      : position === 'tr'
        ? 'scaleX(-1)'
        : position === 'bl'
          ? 'scaleY(-1)'
          : 'scale(-1, -1)';

  return (
    <svg
      viewBox="0 0 96 96"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      style={{ transform }}
      className={`pointer-events-none absolute select-none ${posClass} ${
        compact ? 'h-12 w-12 sm:h-14 sm:w-14' : 'h-16 w-16 sm:h-24 sm:w-24'
      }`}
      aria-hidden="true"
    >
      {/* Outer double L-bracket */}
      <path d="M2 94V2H94" stroke="#D8C28E" strokeWidth="1.2" />
      <path d="M18 94V18H94" stroke="#E2D1A7" strokeWidth="1" />
      {/* 8-point starburst ornament */}
      <g stroke="#CFAF67" strokeWidth="1.35" strokeLinecap="round">
        <line x1="38" y1="29" x2="38" y2="47" />
        <line x1="29" y1="38" x2="47" y2="38" />
        <line x1="31.8" y1="31.8" x2="44.2" y2="44.2" />
        <line x1="44.2" y1="31.8" x2="31.8" y2="44.2" />
      </g>
      <circle cx="38" cy="38" r="2" fill="#CFAF67" />
    </svg>
  );
};

interface ParchmentFrameProps {
  children: React.ReactNode;
  fullScreen?: boolean;
  compact?: boolean;
  className?: string;
}

export const ParchmentFrame: React.FC<ParchmentFrameProps> = ({
  children,
  fullScreen = false,
  compact = false,
  className = '',
}) => {
  return (
    <div
      className={`relative overflow-hidden bg-[#FAF7EF] text-[#1C252C] ${
        fullScreen ? 'min-h-screen flex flex-col' : 'rounded-2xl border border-[#E5DAC0]'
      } ${className}`}
    >
      {/* Subtle archival paper warmth wash */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(255,252,244,0.85),_rgba(246,240,226,0.45)_75%)]"
      />
      <GoldCornerOrnament position="tl" compact={compact} />
      <GoldCornerOrnament position="tr" compact={compact} />
      <GoldCornerOrnament position="bl" compact={compact} />
      <GoldCornerOrnament position="br" compact={compact} />
      <div className={`relative z-10 ${fullScreen ? 'flex flex-1 flex-col' : ''}`}>{children}</div>
    </div>
  );
};
