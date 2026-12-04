<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.ts';
import { STATUSES, statusInfo, formatDate } from '../applications.ts';
import { errorMessage } from '../fields.ts';
import type { CompanyOverview } from '../types.ts';

const props = withDefaults(defineProps<{
  name: string;
  applicationId?: string; // gives the research context (role, location, job link)
  research?: boolean; // start research right away
}>(), { applicationId: '', research: false });
const emit = defineEmits<{ close: [] }>();

const data = ref<CompanyOverview | null>(null);
const error = ref('');
const researching = ref(false);
const researchError = ref('');

const info = computed(() => data.value?.profile?.info);
const statusChips = computed(() => {
  const byStatus = data.value?.byStatus ?? {};
  return STATUSES.filter((s) => byStatus[s.value]).map((s) => ({ ...s, count: byStatus[s.value] ?? 0 }));
});

async function load() {
  try {
    data.value = await api.getCompany(props.name);
  } catch (e) {
    error.value = errorMessage(e);
  }
}

async function research() {
  researching.value = true;
  researchError.value = '';
  try {
    const { profile } = await api.researchCompany(props.name, props.applicationId);
    if (data.value) data.value = { ...data.value, profile };
  } catch (e) {
    researchError.value = errorMessage(e);
  } finally {
    researching.value = false;
  }
}

const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };
const monthLabel = (v: string) => {
  if (!/^\d{4}-\d{2}$/.test(v)) return v;
  const [y, m] = v.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
};

onMounted(async () => {
  await load();
  if (props.research && data.value?.aiConfigured) research();
});
</script>

<template>
  <div class="modal-backdrop" @click.self="!researching && emit('close')">
    <div class="modal company-modal" role="dialog" aria-modal="true" aria-labelledby="company-title">
      <header class="modal-head">
        <h2 id="company-title">{{ name }}</h2>
        <button class="link" aria-label="Close" @click="emit('close')">✕</button>
      </header>
      <p v-if="error" class="error">{{ error }}</p>

      <template v-if="data">
        <!-- The user's own history with this company -->
        <section class="company-section">
          <h3>
            Your applications
            <span class="count">{{ data.applications.length }}</span>
          </h3>
          <p class="meta">
            You applied to {{ name }} {{ data.applications.length }} time{{ data.applications.length === 1 ? '' : 's' }}.
          </p>
          <div v-if="statusChips.length" class="tags">
            <span v-for="s in statusChips" :key="s.value" class="cat" :class="`status-${s.color}`">{{ s.count }} × {{ s.label }}</span>
          </div>
          <table v-if="data.applications.length" class="apps-table">
            <thead><tr><th>Role</th><th>Status</th><th>Applied</th></tr></thead>
            <tbody>
              <tr v-for="a in data.applications" :key="a.id">
                <td>{{ a.position || '—' }}<span v-if="a.company !== name" class="meta"> ({{ a.company }})</span></td>
                <td><span class="cat" :class="`status-${statusInfo(a.status).color}`">{{ statusInfo(a.status).label }}</span></td>
                <td>{{ formatDate(a.appliedDate) || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </section>

        <!-- Web research -->
        <section class="company-section">
          <div class="section-head compact">
            <h3>About the company</h3>
            <button
              v-if="data.aiConfigured && !researching"
              class="ai-btn"
              @click="research"
            >🔎 {{ info ? 'Refresh' : 'Extract information about the company' }}</button>
          </div>

          <p v-if="!data.aiConfigured" class="ai-off">
            ✨ Company research needs AI. Add an Anthropic API key to <code>server/.env</code> (see README).
          </p>
          <div v-if="researching" class="analyzing">
            <span class="spinner" aria-hidden="true" />
            <p>Searching the web and summarizing… this usually takes 30–90 seconds.</p>
          </div>
          <p v-if="researchError" class="error">{{ researchError }}</p>

          <template v-if="info && !researching">
            <p class="body">{{ info.overview }}</p>
            <p v-if="info.caveats" class="caveat">⚠️ {{ info.caveats }}</p>

            <dl class="facts company-facts">
              <div v-if="info.industry"><dt>Industry</dt><dd>{{ info.industry }}</dd></div>
              <div v-if="info.headquarters"><dt>Headquarters</dt><dd>{{ info.headquarters }}</dd></div>
              <div v-if="info.founded"><dt>Founded</dt><dd>{{ info.founded }}</dd></div>
              <div v-if="info.size"><dt>Size</dt><dd>{{ info.size }}</dd></div>
              <div v-if="info.website"><dt>Website</dt><dd><a :href="info.website" target="_blank" rel="noopener">{{ host(info.website) }}</a></dd></div>
            </dl>

            <div v-if="info.products.length" class="jd">
              <h4>Products & services</h4>
              <div class="tags"><span v-for="p in info.products" :key="p" class="tag">{{ p }}</span></div>
            </div>
            <div v-if="info.recentNews.length" class="jd">
              <h4>Recent news</h4>
              <ul class="news">
                <li v-for="n in info.recentNews" :key="n.headline">
                  <strong>{{ n.headline }}</strong>
                  <span v-if="n.date" class="meta"> · {{ monthLabel(n.date) }}</span>
                  <p>{{ n.summary }}</p>
                </li>
              </ul>
            </div>
            <div v-if="info.culture" class="jd">
              <h4>Culture & working there</h4>
              <p class="body">{{ info.culture }}</p>
            </div>
            <div v-if="info.talkingPoints.length" class="jd">
              <h4>Talking points for your interview</h4>
              <ul class="points"><li v-for="t in info.talkingPoints" :key="t">{{ t }}</li></ul>
            </div>
            <div v-if="data.profile?.sources.length" class="jd">
              <h4>Sources</h4>
              <ol class="sources">
                <li v-for="s in data.profile?.sources" :key="s.url">
                  <a :href="s.url" target="_blank" rel="noopener">{{ s.title }}</a> <span class="meta">{{ host(s.url) }}</span>
                </li>
              </ol>
            </div>
            <p class="meta">Researched {{ new Date(data.profile?.researchedAt ?? '').toLocaleString() }} with AI web search. Check important facts in the sources.</p>
          </template>
          <p v-else-if="!researching && data.aiConfigured && !researchError" class="empty">
            No information yet. Click “Extract information about the company” to search the web.
          </p>
        </section>
      </template>
    </div>
  </div>
</template>
