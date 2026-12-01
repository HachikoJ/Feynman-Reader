export const WORKSPACE_APPEARANCE_KEY = 'feynman-workspace-appearance'
export const WORKSPACE_GLASS_MIN = 58
export const WORKSPACE_GLASS_MAX = 100
export const WORKSPACE_GLASS_DEFAULT = 76

// A local visual hint lets full document navigations paint with the last UI
// preferences before the workspace loads the authoritative account settings.
export const workspaceAppearanceScript = `
(() => {
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
  const apply = () => {
    try {
      const settings = JSON.parse(localStorage.getItem(${JSON.stringify(WORKSPACE_APPEARANCE_KEY)}) || 'null');
      if (!settings) return;
      const root = document.documentElement;
      if (settings.followSystem === true) root.dataset.theme = systemDark.matches ? 'dark' : 'light';
      else if (['light', 'dark', 'cyber'].includes(settings.theme)) root.dataset.theme = settings.theme;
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
