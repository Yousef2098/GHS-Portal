export interface DesktopDeviceCheck {
  allowed: boolean;
  reason?: string;
}

interface NavigatorWithUaData extends Navigator {
  userAgentData?: {
    mobile?: boolean;
  };
}

export function checkDesktopPcEnvironment(): DesktopDeviceCheck {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { allowed: true };
  }

  const nav = navigator as NavigatorWithUaData;
  const ua = nav.userAgent || '';

  const mobileOrTabletUa =
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet|Silk|Kindle/i.test(
      ua
    );
  const isIpadDesktopMode = nav.platform === 'MacIntel' && nav.maxTouchPoints > 1;
  const isUaMobileHint = nav.userAgentData?.mobile === true;

  const isTouchOnlyScreen =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: none) and (pointer: coarse)').matches;

  const isHandheldScreen =
    window.screen &&
    window.screen.width > 0 &&
    window.screen.height > 0 &&
    window.screen.width < 960 &&
    window.screen.height < 960;

  if (
    mobileOrTabletUa ||
    isIpadDesktopMode ||
    isUaMobileHint ||
    isTouchOnlyScreen ||
    isHandheldScreen
  ) {
    return {
      allowed: false,
      reason:
        'This attendance link only works on a desktop PC or laptop. Mobile phones and tablets are not supported.',
    };
  }

  return { allowed: true };
}
