export const WORKSPACE_APPEARANCE_KEY = 'feynman-workspace-appearance'
export const WORKSPACE_GLASS_MIN = 78
export const WORKSPACE_GLASS_MAX = 100
export const WORKSPACE_GLASS_DEFAULT = 84

// A local visual hint lets full document navigations paint with the last UI
// preferences before the workspace loads the authoritative account settings.
export const workspaceAppearanceScript = `
(() => {
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
  const syncThemeColor = (isDark) => {
    const color = isDark ? '#0f1626' : '#f6f8fd';
    let meta = document.querySelector('meta[name="theme-color"][data-mac-theme-color="true"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      meta.setAttribute('data-mac-theme-color', 'true');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', color);
  };
  const apply = () => {
    try {
      const settings = JSON.parse(localStorage.getItem(${JSON.stringify(WORKSPACE_APPEARANCE_KEY)}) || 'null');
      if (!settings) return;
      const root = document.documentElement;
      let resolvedTheme = root.dataset.theme || 'light';
      if (settings.followSystem === true) {
        resolvedTheme = systemDark.matches ? 'dark' : 'light';
        root.dataset.theme = resolvedTheme;
      } else if (['light', 'dark', 'cyber'].includes(settings.theme)) {
        resolvedTheme = settings.theme === 'cyber' ? 'dark' : settings.theme;
        root.dataset.theme = resolvedTheme;
      }
      syncThemeColor(resolvedTheme === 'dark');
      root.dataset.macSolid = String(settings.solid === true);
      if (typeof settings.opacity === 'number' && Number.isFinite(settings.opacity)) {
        const opacity = Math.min(${WORKSPACE_GLASS_MAX}, Math.max(${WORKSPACE_GLASS_MIN}, settings.opacity));
        root.style.setProperty('--mac-glass-opacity', opacity + '%');
      }
    } catch {}
  };
  apply();
  systemDark.addEventListener?.('change', apply);
})();`
