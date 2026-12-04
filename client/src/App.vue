<script setup>
import { ref, onMounted } from 'vue';
import { api } from './api.js';
import { auth, clearSession } from './auth.js';
import AuthForm from './components/AuthForm.vue';
import ProfileView from './components/ProfileView.vue';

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
      <span class="badge" :class="status === 'ok' ? 'ok' : 'bad'">API: {{ status }}</span>
    </header>

    <template v-if="auth.ready">
      <template v-if="auth.user">
        <div class="userbar">
          <span>Signed in as <strong>{{ auth.user.name }}</strong> ({{ auth.user.email }})</span>
          <button class="link inline" @click="clearSession">Log out</button>
        </div>
        <ProfileView />
      </template>
      <AuthForm v-else />
    </template>
  </main>
</template>
