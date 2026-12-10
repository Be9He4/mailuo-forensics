export type Theme = 'dark' | 'light';
export function loadTheme(initial: Theme = 'dark'): Theme {
  try {
    const saved = localStorage.getItem('mailuo.theme');
    return saved === 'light' || saved === 'dark' ? saved : initial;
  } catch {
    return initial;
  }
}
export function saveTheme(theme: Theme) {
  try {
    localStorage.setItem('mailuo.theme', theme);
  } catch {
    /* Session theme remains usable. */
  }
}
