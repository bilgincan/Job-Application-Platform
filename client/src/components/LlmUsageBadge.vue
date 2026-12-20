<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { api } from '../api.ts';
import { FEATURE_LABEL, formatTokens } from '../tokens.ts';
import type { MyLlmUsage } from '../types.ts';

// The signed-in user's AI token usage this month, shown in the top bar when AI is configured.
const usage = ref<MyLlmUsage | null>(null);
const configured = ref(false);

async function load() {
  try {
    usage.value = await api.myLlmUsage();
  } catch {
    usage.value = null;
  }
}

const pct = computed(() => {
  const u = usage.value;
  if (!u || u.limit == null) return null;
  return u.limit === 0 ? 100 : Math.min(100, Math.round((u.used / u.limit) * 100));
});
const tone = computed(() => (usage.value?.blocked ? 'bad' : pct.value != null && pct.value >= 80 ? 'warn' : ''));
const title = computed(() => {
  const u = usage.value;
  if (!u) return '';
  const lines = Object.entries(u.byFeature).map(([f, n]) => `${FEATURE_LABEL[f] ?? f}: ${n?.toLocaleString()} tokens`);
  const resets = new Date(u.resetsAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', timeZone: 'UTC' });
  return [`AI usage this month: ${u.used.toLocaleString()} tokens`, ...lines, `Resets on ${resets}`].join('\n');
});

onMounted(async () => {
  configured.value = (await api.llmStatus().catch(() => ({ configured: false }))).configured;
  if (configured.value) load();
  window.addEventListener('llm-usage-changed', load);
});
onUnmounted(() => window.removeEventListener('llm-usage-changed', load));
</script>

<template>
  <span v-if="configured && usage" class="llm-badge" :class="tone" :title="title">
    <template v-if="usage.blocked">{{ usage.blockedBy === 'total' ? 'AI paused for everyone this month' : usage.limit === 0 ? 'AI off for your account' : 'AI limit reached' }}</template>
    <template v-else-if="usage.limit != null">AI: {{ formatTokens(usage.used) }} of {{ formatTokens(usage.limit) }} tokens</template>
    <template v-else>AI: {{ formatTokens(usage.used) }} tokens this month</template>
  </span>
</template>
