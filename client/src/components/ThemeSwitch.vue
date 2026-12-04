<script setup lang="ts">
import { themePreference, type ThemePreference } from '../theme.ts';

const OPTIONS: { value: ThemePreference; icon: string; label: string }[] = [
  { value: 'light', icon: '☀', label: 'Light' },
  { value: 'dark', icon: '☾', label: 'Dark' },
  { value: 'system', icon: '◐', label: 'Auto' },
];
</script>

<template>
  <div class="theme-switch" role="group" aria-label="Color theme">
    <button
      v-for="o in OPTIONS"
      :key="o.value"
      type="button"
      :aria-pressed="themePreference === o.value"
      :title="o.value === 'system' ? 'Follow the system setting' : `${o.label} mode`"
      @click="themePreference = o.value"
    >{{ o.icon }}<span> {{ o.label }}</span></button>
  </div>
</template>
