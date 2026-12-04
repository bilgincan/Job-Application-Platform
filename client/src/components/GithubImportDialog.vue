<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.ts';
import { formatRange } from '../sections.ts';
import { errorMessage } from '../fields.ts';
import type { GithubUser, ImportResult, RepoProposal } from '../types.ts';

const props = withDefaults(defineProps<{ initial?: string }>(), { initial: '' });
const emit = defineEmits<{ close: []; imported: [result: ImportResult] }>();

const github = ref(props.initial);
const state = ref<'input' | 'loading' | 'review' | 'importing'>('input');
const error = ref('');
const user = ref<GithubUser | null>(null);
const repos = ref<(RepoProposal & { selected: boolean })[]>([]);
const showForks = ref(false);

const visible = computed(() => repos.value.filter((r) => showForks.value || !r.meta.fork));
const selectedCount = computed(() => repos.value.filter((r) => r.selected).length);
const forkCount = computed(() => repos.value.filter((r) => r.meta.fork).length);

async function fetchRepos() {
  error.value = '';
  state.value = 'loading';
  try {
    const res = await api.githubPreview(github.value);
    user.value = res.user;
    github.value = res.user.login;
    // Preselect own, active repos; skip forks, archived, the profile README repo and ones already added
    repos.value = res.repos.map((r) => ({
      ...r,
      selected: !r.meta.fork && !r.meta.archived && !r.meta.isProfileReadme && !r.meta.alreadyAdded,
    }));
    state.value = 'review';
  } catch (e) {
    error.value = errorMessage(e);
    state.value = 'input';
  }
}

function setAll(value: boolean) {
  for (const r of visible.value) if (!r.meta.alreadyAdded) r.selected = value;
}

async function importSelected() {
  state.value = 'importing';
  try {
    const projects = repos.value.filter((r) => r.selected).map((r) => r.project);
    const res = await api.importProfile({ mode: 'append', projects });
    emit('imported', res);
  } catch (e) {
    error.value = errorMessage(e);
    state.value = 'review';
  }
}

const formatDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });

onMounted(() => {
  if (props.initial) fetchRepos();
});
</script>

<template>
  <div class="modal-backdrop" @click.self="state !== 'importing' && emit('close')">
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="gh-title">
      <header class="modal-head">
        <h2 id="gh-title">Import projects from GitHub</h2>
        <button class="link" aria-label="Close" @click="emit('close')">✕</button>
      </header>

      <form class="gh-form" @submit.prevent="fetchRepos">
        <input
          v-model="github"
          placeholder="https://github.com/your-username"
          aria-label="GitHub profile link or username"
          :disabled="state === 'loading' || state === 'importing'"
          required
        />
        <button type="submit" :disabled="state === 'loading' || state === 'importing'">
          {{ state === 'loading' ? 'Loading…' : user ? 'Reload' : 'Fetch repos' }}
        </button>
      </form>
      <p class="meta">Only public repositories are read. Nothing is added until you confirm.</p>
      <p v-if="error" class="error">{{ error }}</p>

      <div v-if="state === 'loading'" class="analyzing">
        <span class="spinner" aria-hidden="true" />
        <p>Fetching repositories from GitHub…</p>
      </div>

      <template v-if="user && (state === 'review' || state === 'importing')">
        <div class="gh-user">
          <img :src="user.avatarUrl" alt="" width="40" height="40" />
          <div>
            <strong>{{ user.name || user.login }}</strong>
            <a :href="user.profileUrl" target="_blank" rel="noopener" class="meta">github.com/{{ user.login }}</a>
          </div>
        </div>

        <p v-if="!repos.length" class="empty">This account has no public repositories.</p>
        <template v-else>
          <div class="gh-toolbar">
            <span class="meta">{{ selectedCount }} selected of {{ repos.length }}</span>
            <div class="entry-actions">
              <label v-if="forkCount" class="check-inline"><input type="checkbox" v-model="showForks" /> Show forks ({{ forkCount }})</label>
              <button class="link inline" @click="setAll(true)">Select all</button>
              <button class="link inline" @click="setAll(false)">Select none</button>
            </div>
          </div>

          <div class="review">
            <label
              v-for="r in visible"
              :key="r.project.url"
              class="review-item"
              :class="{ disabled: r.meta.alreadyAdded }"
            >
              <input type="checkbox" v-model="r.selected" :disabled="r.meta.alreadyAdded" />
              <div class="gh-repo">
                <strong>{{ r.project.name }}</strong>
                <span v-if="r.meta.alreadyAdded" class="pill">Already in your projects</span>
                <span v-if="r.meta.fork" class="pill">Fork</span>
                <span v-if="r.meta.archived" class="pill">Archived</span>
                <span v-if="r.meta.stars" class="pill">★ {{ r.meta.stars }}</span>
                <p v-if="r.project.description" class="clamp">{{ r.project.description }}</p>
                <p class="meta">
                  {{ formatRange(r.project.startDate, r.project.endDate, 'Active') }} · last push {{ formatDate(r.meta.pushedAt) }}
                </p>
                <div v-if="r.project.technologies.length" class="tags">
                  <span v-for="t in r.project.technologies.slice(0, 6)" :key="t" class="tag">{{ t }}</span>
                </div>
              </div>
            </label>
          </div>
        </template>

        <div class="actions">
          <button class="secondary" :disabled="state === 'importing'" @click="emit('close')">Cancel</button>
          <button :disabled="state === 'importing' || !selectedCount" @click="importSelected">
            {{ state === 'importing' ? 'Adding…' : `Add ${selectedCount} project${selectedCount === 1 ? '' : 's'}` }}
          </button>
        </div>
      </template>
    </div>
  </div>
</template>
