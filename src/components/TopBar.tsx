import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';

export interface NavItem {
  id: string;
  label: string;
}

interface TopBarProps {
  navItems: NavItem[];
  activeNavId: string;
  onSelectNav: (id: string) => void;
  actionLabel: string;
  onAction: () => void;
  actionDisabled?: boolean;
}

export const TopBar: React.FC<TopBarProps> = ({
  navItems,
  activeNavId,
  onSelectNav,
  actionLabel,
  onAction,
  actionDisabled = false,
}) => {
  const navRef = useRef<HTMLElement | null>(null);
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const syncIndicator = useCallback(() => {
    const activeBtn = buttonRefs.current[activeNavId];
    const container = navRef.current;
    if (!activeBtn || !container) return;
    setIndicator({
      left: activeBtn.offsetLeft,
      width: activeBtn.offsetWidth,
      ready: true,
    });
  }, [activeNavId]);

  useLayoutEffect(() => {
    syncIndicator();
    window.addEventListener('resize', syncIndicator);
    return () => window.removeEventListener('resize', syncIndicator);
  }, [syncIndicator, navItems]);

  return (
    <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-slate-200">
      <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-6">
        {/* Zone 1: Single text element wordmark */}
        <span className="font-heading text-base sm:text-lg lg:text-xl font-bold tracking-tight whitespace-nowrap shrink-0">
          <span className="text-[#1577C8]">GHS</span>{' '}
          <span className="text-[#4B9B23]">Healthcare Support Services</span>
        </span>

        {/* Zone 2: Clean single-line text navigation links with gliding indicator */}
        <nav
          ref={navRef}
          aria-label="Primary"
          className="relative hidden md:flex items-center gap-3.5 xl:gap-5 text-xs lg:text-sm font-medium"
        >
          {navItems.map((item) => {
            const isActive = item.id === activeNavId;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  buttonRefs.current[item.id] = el;
                }}
                type="button"
                onClick={() => onSelectNav(item.id)}
                className={`relative py-1.5 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 rounded-xs ${
                  isActive
                    ? 'text-slate-900 font-semibold'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
          {indicator.ready && (
            <span
              aria-hidden="true"
              style={{
                width: `${indicator.width}px`,
                transform: `translate3d(${indicator.left}px, 0, 0)`,
              }}
              className="pointer-events-none absolute left-0 bottom-0 h-0.5 rounded-full bg-slate-900 transition-[transform,width] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)]"
            />
          )}
        </nav>

        {/* Zone 3: Single primary action button */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onAction}
            disabled={actionDisabled}
            className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 hover:shadow-xs disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2"
          >
            {actionLabel}
          </button>
        </div>
      </div>

      {/* Mobile navigation row when multiple tabs exist */}
      {navItems.length > 1 && (
        <nav
          aria-label="Mobile Navigation"
          className="md:hidden border-t border-slate-100 px-6 py-2 flex items-center gap-5 overflow-x-auto text-xs font-medium"
        >
          {navItems.map((item) => {
            const isActive = item.id === activeNavId;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectNav(item.id)}
                className={`relative py-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'text-slate-900 font-semibold'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                {item.label}
                <span
                  aria-hidden="true"
                  className={`absolute left-0 right-0 bottom-0 h-0.5 rounded-full bg-slate-900 origin-center transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    isActive ? 'scale-x-100' : 'scale-x-0'
                  }`}
                />
              </button>
            );
          })}
        </nav>
      )}
    </header>
  );
};
