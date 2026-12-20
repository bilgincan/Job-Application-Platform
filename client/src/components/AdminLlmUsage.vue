<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue';
import { api } from '../api.ts';
import { errorMessage } from '../fields.ts';
import { FEATURE_LABEL, formatTokens, parseTokenLimit } from '../tokens.ts';
import type { AdminLlmUsage, LlmLimitMode } from '../types.ts';

// Admin → AI usage: monthly token usage per user and feature, the app-wide limits and per-user limits.

type UserRow = AdminLlmUsage['users'][number];

const data = ref<AdminLlmUsage | null>(null);
const month = ref(''); // '' = current month
const error = ref('');
const notice = ref('');

// App-wide limits form (empty = no limit)
const settings = reactive({ defaultUserMonthlyLimit: '', totalMonthlyLimit: '' });
const savingSettings = ref(false);

// Per-user limit dialog
const editing = ref<UserRow | null>(null);
const limitForm = reactive({ mode: 'default' as LlmLimitMode, tokens: '' });
const limitError = ref('');
const savingLimit = ref(false);

const toField = (v: number | null) => (v == null ? '' : String(v));

async function load() {
  error.value = '';
  try {
    data.value = await api.adminLlmUsage(month.value || undefined);
    settings.defaultUserMonthlyLimit = toField(data.value.settings.defaultUserMonthlyLimit);
    settings.totalMonthlyLimit = toField(data.value.settings.totalMonthlyLimit);
  } catch (e) {
    error.value = errorMessage(e);
  }
}

async function saveSettings() {
  error.value = '';
  notice.value = '';
  // Invalid input is rejected here; it must never be sent as "no limit"
  const perUser = parseTokenLimit(settings.defaultUserMonthlyLimit);
  if ('error' in perUser) return void (error.value = `Default limit per user: ${perUser.error}`);
  const total = parseTokenLimit(settings.totalMonthlyLimit);
  if ('error' in total) return void (error.value = `Total limit: ${total.error}`);
  savingSettings.value = true;
  try {
    await api.adminSaveLlmSettings({ defaultUserMonthlyLimit: perUser.value, totalMonthlyLimit: total.value });
    notice.value = 'Limits saved. They apply from the next AI request.';
    await load();
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    savingSettings.value = false;
  }
}

function openLimit(user: UserRow) {
  limitError.value = '';
  limitForm.mode = user.limitMode;
  limitForm.tokens = toField(user.customLimit);
  editing.value = user;
}

async function saveLimit() {
  if (!editing.value) return;
  limitError.value = '';
  let tokens: number | null = null;
  if (limitForm.mode === 'custom') {
    const parsed = parseTokenLimit(limitForm.tokens);
    if ('error' in parsed) return void (limitError.value = parsed.error);
    if (parsed.value == null) return void (limitError.value = 'Enter a number of tokens (0 turns AI off for this user).');
    tokens = parsed.value;
  }
  savingLimit.value = true;
  try {
    await api.adminSetLlmLimit(editing.value.id, limitForm.mode, tokens);
    notice.value = `Saved the AI limit for ${editing.value.name}.`;
    editing.value = null;
    await load();
  } catch (e) {
    limitError.value = errorMessage(e);
  } finally {
    savingLimit.value = false;
  }
}

// The last 12 months for the month picker
const months = computed(() => {
  const now = new Date();
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    return { value: i === 0 ? '' : d.toISOString().slice(0, 7), label: d.toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }) };
  });
});

const pct = (used: number, limit: number | null) => (limit == null ? null : limit === 0 ? 100 : Math.min(100, Math.round((used / limit) * 100)));
const level = (p: number | null) => (p == null ? '' : p >= 100 ? 'over' : p >= 80 ? 'high' : '');
const fmt = (n: number) => n.toLocaleString();
const totalPct = computed(() => (data.value ? pct(data.value.total.tokens, data.value.settings.totalMonthlyLimit) : null));
const resets = computed(() => (data.value ? new Date(data.value.resetsAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', timeZone: 'UTC' }) : ''));
const limitLabel = (u: UserRow) =>
  u.limitSource === 'unlimited' ? 'Unlimited' : u.limitSource === 'custom' ? `${formatTokens(u.limit)} (custom)` : u.limit == null ? 'No limit (default)' : `${formatTokens(u.limit)} (default)`;

onMounted(load);
</script>

<template>
  <div class="llm-admin">
    <p v-if="notice" class="notice">{{ notice }}</p>
    <p v-if="error" class="error">{{ error }}</p>

    <!-- App-wide limits -->
    <form class="card" @submit.prevent="saveSettings">
      <h3 class="card-title">Monthly limits</h3>
      <p class="meta">Tokens = input + output tokens of every Claude request. Limits reset on the 1st of each month (UTC). Leave a field empty for no limit.</p>
      <div class="limit-grid">
        <label>
          Default limit per user
          <input v-model="settings.defaultUserMonthlyLimit" inputmode="numeric" placeholder="No limit" />
          <small>Applies to every user without their own limit. 0 turns AI off for them.</small>
        </label>
        <label>
          Total limit for all users
          <input v-model="settings.totalMonthlyLimit" inputmode="numeric" placeholder="No limit" />
          <small>When reached, AI is paused for everyone until next month.</small>
        </label>
      </div>
      <div class="actions"><button type="submit" :disabled="savingSettings">{{ savingSettings ? 'Saving…' : 'Save limits' }}</button></div>
    </form>

    <template v-if="data">
      <!-- Totals -->
      <div class="card">
        <div class="section-head compact">
          <h3 class="card-title">Usage</h3>
          <select v-model="month" aria-label="Month" @change="load">
            <option v-for="m in months" :key="m.value" :value="m.value">{{ m.label }}</option>
          </select>
        </div>
        <div class="usage-stats">
          <div><span class="stat">{{ formatTokens(data.total.tokens) }}</span><span class="meta">tokens</span></div>
          <div><span class="stat">{{ fmt(data.total.calls) }}</span><span class="meta">AI requests</span></div>
          <div><span class="stat">{{ fmt(data.total.webSearches) }}</span><span class="meta">web searches</span></div>
          <div><span class="stat">{{ formatTokens(data.total.inputTokens) }} / {{ formatTokens(data.total.outputTokens) }}</span><span class="meta">input / output</span></div>
        </div>
        <div v-if="data.settings.totalMonthlyLimit != null && data.isCurrentMonth" class="meter-row">
          <div class="meter" :class="level(totalPct)"><span :style="{ width: `${totalPct}%` }" /></div>
          <span class="meta">{{ totalPct }}% of the total limit ({{ formatTokens(data.settings.totalMonthlyLimit) }}) · resets {{ resets }}</span>
        </div>
        <table class="apps-table feature-table">
          <thead><tr><th>Feature</th><th class="num">Requests</th><th class="num">Tokens</th></tr></thead>
          <tbody>
            <tr v-for="f in data.byFeature" :key="f.feature">
              <td>{{ FEATURE_LABEL[f.feature] }}</td><td class="num">{{ fmt(f.calls) }}</td><td class="num">{{ fmt(f.tokens) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Per user -->
      <div class="card">
        <h3 class="card-title">Per user</h3>
        <div class="table-scroll">
          <table class="apps-table users-table">
            <thead><tr><th>User</th><th class="num">Tokens</th><th>Limit</th><th class="usage-col">{{ data.isCurrentMonth ? 'Used' : '' }}</th><th><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>
              <tr v-for="u in data.users" :key="u.id">
                <td><strong>{{ u.name }}</strong><span v-if="u.role === 'admin'" class="pill admin-pill">Admin</span><div class="meta user-email">{{ u.email }}</div></td>
                <td class="num" :title="`${fmt(u.inputTokens)} input + ${fmt(u.outputTokens)} output · ${u.calls} requests`">{{ fmt(u.tokens) }}</td>
                <td class="nowrap">{{ limitLabel(u) }}</td>
                <td class="usage-col">
                  <template v-if="data.isCurrentMonth && pct(u.tokens, u.limit) != null">
                    <div class="meter" :class="level(pct(u.tokens, u.limit))"><span :style="{ width: `${pct(u.tokens, u.limit)}%` }" /></div>
                    <span class="meta">{{ u.limit === 0 ? 'AI off' : `${pct(u.tokens, u.limit)}%` }}</span>
                  </template>
                </td>
                <td class="row-actions"><button class="link inline" @click="openLimit(u)">Set limit</button></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>

    <div v-if="editing" class="modal-backdrop" @click.self="!savingLimit && (editing = null)">
      <form class="modal admin-modal" role="dialog" aria-modal="true" aria-labelledby="limit-title" @submit.prevent="saveLimit">
        <header class="modal-head">
          <h2 id="limit-title">AI limit for {{ editing.name }}</h2>
          <button type="button" class="link" aria-label="Close" @click="editing = null">✕</button>
        </header>
        <p class="meta">Used this month: {{ fmt(editing.tokens) }} tokens.</p>
        <div class="stack">
          <label class="check-inline"><input v-model="limitForm.mode" type="radio" value="default" />
            Use the default limit ({{ data?.settings.defaultUserMonthlyLimit == null ? 'no limit' : `${fmt(data.settings.defaultUserMonthlyLimit)} tokens` }})</label>
          <label class="check-inline"><input v-model="limitForm.mode" type="radio" value="custom" /> Custom monthly limit</label>
          <label v-if="limitForm.mode === 'custom'">
            Tokens per month
            <input v-model="limitForm.tokens" inputmode="numeric" required placeholder="e.g. 200000" />
            <small>0 turns AI features off for this user.</small>
          </label>
          <label class="check-inline"><input v-model="limitForm.mode" type="radio" value="unlimited" /> Unlimited (only the total limit applies)</label>
        </div>
        <p v-if="limitError" class="error">{{ limitError }}</p>
        <div class="actions">
          <button type="button" class="secondary" :disabled="savingLimit" @click="editing = null">Cancel</button>
          <button type="submit" :disabled="savingLimit">{{ savingLimit ? 'Saving…' : 'Save' }}</button>
        </div>
      </form>
    </div>
  </div>
</template>
