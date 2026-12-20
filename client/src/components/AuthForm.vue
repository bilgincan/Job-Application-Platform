<script setup lang="ts">
import { ref, computed } from 'vue';
import { api } from '../api.ts';
import { setSession } from '../auth.ts';
import { errorMessage } from '../fields.ts';

const mode = ref<'login' | 'register'>('login');
const name = ref('');
const email = ref('');
const password = ref('');
const error = ref('');
const loading = ref(false);

const isRegister = computed(() => mode.value === 'register');

function switchMode() {
  mode.value = isRegister.value ? 'login' : 'register';
  error.value = '';
}

async function submit() {
  error.value = '';
  loading.value = true;
  try {
    const session = isRegister.value
      ? await api.register(name.value, email.value, password.value)
      : await api.login(email.value, password.value);
    setSession(session);
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <section class="card">
    <h2>{{ isRegister ? 'Create an account' : 'Log in' }}</h2>
    <form @submit.prevent="submit" class="stack">
      <label v-if="isRegister">
        Name
        <input v-model="name" autocomplete="name" required />
      </label>
      <label>
        {{ isRegister ? 'Email' : 'Email or username' }}
        <input v-model="email" :type="isRegister ? 'email' : 'text'" :autocomplete="isRegister ? 'email' : 'username'" required />
      </label>
      <label>
        Password
        <input
          v-model="password"
          type="password"
          :autocomplete="isRegister ? 'new-password' : 'current-password'"
          :minlength="isRegister ? 8 : undefined"
          required
        />
        <small v-if="isRegister">At least 8 characters</small>
      </label>
      <p v-if="error" class="error">{{ error }}</p>
      <button type="submit" :disabled="loading">
        {{ loading ? 'Please wait…' : isRegister ? 'Register' : 'Log in' }}
      </button>
    </form>
    <p class="switch">
      {{ isRegister ? 'Already have an account?' : "Don't have an account?" }}
      <button class="link inline" @click="switchMode">{{ isRegister ? 'Log in' : 'Register' }}</button>
    </p>
  </section>
</template>
