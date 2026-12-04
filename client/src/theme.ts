import { ref, watch } from 'vue';

/** "system" follows the operating system setting. */
export type ThemePreference = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'theme';
const systemDark = window.matchMedia('(prefers-color-scheme: dark)');

function readPreference(): ThemePreference {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  } catch {
    return 'system'; // storage blocked (e.g. private mode)
  }
}

function savePreference(pref: ThemePreference) {
  try {
    if (pref === 'system') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, pref);
  } catch {
    // not saved; the choice still applies until reload
  }
}

/** The user's choice. index.html applies the saved one before the app loads, so the page doesn't flash. */
export const themePreference = ref<ThemePreference>(readPreference());

function applyTheme() {
  const dark = themePreference.value === 'dark' || (themePreference.value === 'system' && systemDark.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

watch(themePreference, (pref) => {
  savePreference(pref);
  applyTheme();
}, { immediate: true });
systemDark.addEventListener('change', applyTheme);
