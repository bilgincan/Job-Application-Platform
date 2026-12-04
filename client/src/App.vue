<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue';
import { api } from './api.ts';
import { auth, clearSession } from './auth.ts';
import AuthForm from './components/AuthForm.vue';
import ProfileView from './components/ProfileView.vue';
import ApplicationsView from './components/ApplicationsView.vue';
import ThemeSwitch from './components/ThemeSwitch.vue';

type Section = 'applications' | 'about';

// Top-level sections, kept in the URL hash so reload and back/forward work
const SECTIONS: { key: Section; label: string }[] = [
  { key: 'applications', label: 'My Applications' },
  { key: 'about', label: 'About me' },
];
const fromHash = (): Section => {
  const key = location.hash.replace(/^#\/?/, '');
  return SECTIONS.find((s) => s.key === key)?.key ?? 'applications';
};
const section = ref<Section>(fromHash());
const onHash = () => (section.value = fromHash());
window.addEventListener('hashchange', onHash);
onUnmounted(() => window.removeEventListener('hashchange', onHash));

const status = ref('checking…');

onMounted(async () => {
  try {
    const health = await api.health();
    status.value = health.db === 'connected' ? 'ok' : 'db down';
  } catch {
    status.value = 'offline';
  }

  // Restore the session from a saved token
  if (auth.token) {
    try {
      auth.user = (await api.me()).user;
    } catch {
      clearSession();
    }
  }
  auth.ready = true;
});
</script>

<template>
  <main class="container">
    <header>
      <h1>Job Applications</h1>
      <div class="header-tools">
        <ThemeSwitch />
        <span class="badge" :class="status === 'ok' ? 'ok' : 'bad'">API: {{ status }}</span>
      </div>
    </header>

    <template v-if="auth.ready">
      <template v-if="auth.user">
        <div class="userbar">
          <span>Signed in as <strong>{{ auth.user.name }}</strong> ({{ auth.user.email }})</span>
          <button class="link inline" @click="clearSession">Log out</button>
        </div>
        <nav class="main-nav" aria-label="Sections">
          <a
            v-for="s in SECTIONS"
            :key="s.key"
            :href="`#/${s.key}`"
            :class="{ active: section === s.key }"
            :aria-current="section === s.key ? 'page' : undefined"
          >{{ s.label }}</a>
        </nav>
        <ApplicationsView v-if="section === 'applications'" />
        <ProfileView v-else />
      </template>
      <AuthForm v-else />
    </template>
  </main>
</template>
