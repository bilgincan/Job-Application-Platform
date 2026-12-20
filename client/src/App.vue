<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { api } from './api.ts';
import { auth, clearSession, stopImpersonation } from './auth.ts';
import AuthForm from './components/AuthForm.vue';
import ProfileView from './components/ProfileView.vue';
import ApplicationsView from './components/ApplicationsView.vue';
import AdminView from './components/AdminView.vue';
import LlmUsageBadge from './components/LlmUsageBadge.vue';
import ThemeSwitch from './components/ThemeSwitch.vue';

type Section = 'applications' | 'about' | 'admin';

// Top-level sections, kept in the URL hash so reload and back/forward work
const ALL_SECTIONS: { key: Section; label: string; admin?: boolean }[] = [
  { key: 'applications', label: 'My Applications' },
  { key: 'about', label: 'About me' },
  { key: 'admin', label: 'Admin', admin: true },
];
// The Admin section is only shown to admins, and never while impersonating someone
const isAdmin = computed(() => auth.user?.role === 'admin' && !auth.impersonator);
const SECTIONS = computed(() => ALL_SECTIONS.filter((s) => !s.admin || isAdmin.value));
const fromHash = (): Section => {
  const key = location.hash.replace(/^#\/?/, '').split('?')[0];
  return ALL_SECTIONS.find((s) => s.key === key)?.key ?? 'applications';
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

  await restoreSession();
  auth.ready = true;
});

// Restore the session from a saved token
async function restoreSession() {
  if (!auth.token) return;
  try {
    const me = await api.me();
    auth.user = me.user;
    auth.impersonator = me.impersonator;
  } catch {
    // An expired impersonation falls back to the admin's own session; otherwise sign out
    if (stopImpersonation()) await restoreSession();
  }
}

async function endImpersonation() {
  auth.ready = false;
  if (stopImpersonation()) {
    await restoreSession();
    location.hash = '#/admin';
  }
  auth.ready = true;
}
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
        <div v-if="auth.impersonator" class="impersonation-bar" role="status">
          <span>👤 You are viewing the app as <strong>{{ auth.user.name }}</strong> ({{ auth.user.email }}). Changes you make are saved to their account.</span>
          <span class="userbar-right">
            <LlmUsageBadge :key="auth.user.id" />
            <button class="secondary" @click="endImpersonation">Return to admin ({{ auth.impersonator.name }})</button>
          </span>
        </div>
        <div v-else class="userbar">
          <span>
            Signed in as <strong>{{ auth.user.name }}</strong> ({{ auth.user.email }})
            <span v-if="auth.user.role === 'admin'" class="pill admin-pill">Admin</span>
          </span>
          <span class="userbar-right">
            <LlmUsageBadge :key="auth.user.id" />
            <button class="link inline" @click="clearSession">Log out</button>
          </span>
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
        <AdminView v-if="section === 'admin' && isAdmin" />
        <ProfileView v-else-if="section === 'about'" />
        <ApplicationsView v-else />
      </template>
      <AuthForm v-else />
    </template>
  </main>
</template>
