<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.ts';
import { auth } from '../auth.ts';
import { SECTIONS } from '../sections.ts';
import { errorMessage } from '../fields.ts';
import type { ImportResult, Profile } from '../types.ts';
import ProfileSection from './ProfileSection.vue';
import DocumentsSection from './DocumentsSection.vue';
import GithubImportDialog from './GithubImportDialog.vue';

const TABS = [...SECTIONS.map((s) => ({ key: s.key as string, label: s.title })), { key: 'documents', label: 'CVs & cover letters' }];

function readTab(): string {
  try { return localStorage.getItem('profile_tab') || 'experiences'; } catch { return 'experiences'; }
}
const tab = ref(readTab());
function selectTab(key: string) {
  tab.value = key;
  try { localStorage.setItem('profile_tab', key); } catch {}
}

const profile = ref<Profile | null>(null);
const error = ref('');
const editingHeader = ref(false);
const header = ref({ headline: '', summary: '' });
const githubOpen = ref(false);
const githubNotice = ref('');

function onGithubImported({ imported }: ImportResult) {
  githubOpen.value = false;
  const n = imported.projects || 0;
  githubNotice.value = `Added ${n} project${n === 1 ? '' : 's'} from GitHub.`;
  load();
}

const currentSection = computed(() => SECTIONS.find((s) => s.key === tab.value));

async function load() {
  try {
    profile.value = await api.getProfile();
  } catch (e) {
    error.value = errorMessage(e);
  }
}

function startHeaderEdit() {
  if (!profile.value) return;
  header.value = { headline: profile.value.headline, summary: profile.value.summary };
  editingHeader.value = true;
}

async function saveHeader() {
  profile.value = await api.updateProfile(header.value);
  editingHeader.value = false;
}

onMounted(load);
</script>

<template>
  <p v-if="error" class="error">{{ error }}</p>
  <div v-else-if="profile">
    <section class="card profile-header">
      <form v-if="editingHeader" class="stack" @submit.prevent="saveHeader">
        <label>Headline <input v-model="header.headline" placeholder="e.g. Full-stack developer · 5 years · Vue & Node" maxlength="200" /></label>
        <label>Summary <textarea v-model="header.summary" rows="4" placeholder="A short pitch about you and what you're looking for" /></label>
        <div class="actions">
          <button type="button" class="secondary" @click="editingHeader = false">Cancel</button>
          <button type="submit">Save</button>
        </div>
      </form>
      <template v-else>
        <div class="entry-head">
          <div>
            <h2>{{ auth.user?.name }}</h2>
            <p class="subtitle">{{ profile.headline || 'Add a headline' }}</p>
          </div>
          <div class="entry-actions">
            <button class="link inline" @click="selectTab('documents')">✨ Fill from CV</button>
            <button class="link inline" @click="startHeaderEdit">Edit</button>
          </div>
        </div>
        <p v-if="profile.summary" class="body">{{ profile.summary }}</p>
        <p class="meta counts">
          {{ profile.experiences.length }} experiences · {{ profile.education.length }} education ·
          {{ profile.projects.length }} projects
        </p>
      </template>
    </section>

    <nav class="tabs" role="tablist">
      <button
        v-for="t in TABS"
        :key="t.key"
        role="tab"
        :aria-selected="tab === t.key"
        :class="{ active: tab === t.key }"
        @click="selectTab(t.key)"
      >{{ t.label }}</button>
    </nav>

    <div v-if="tab === 'projects'" class="card gh-bar">
      <div>
        <strong>Import from GitHub</strong>
        <p class="meta">
          <template v-if="profile.githubUsername">
            Linked: <a :href="`https://github.com/${profile.githubUsername}`" target="_blank" rel="noopener">github.com/{{ profile.githubUsername }}</a>
          </template>
          <template v-else>Add your public repositories as projects.</template>
        </p>
      </div>
      <button @click="githubOpen = true; githubNotice = ''">
        {{ profile.githubUsername ? 'Sync repos' : 'Connect GitHub' }}
      </button>
    </div>
    <p v-if="tab === 'projects' && githubNotice" class="notice">{{ githubNotice }}</p>
    <GithubImportDialog
      v-if="githubOpen"
      :initial="profile.githubUsername"
      @close="githubOpen = false"
      @imported="onGithubImported"
    />

    <DocumentsSection v-if="tab === 'documents'" @profile-updated="load" />
    <ProfileSection
      v-else-if="currentSection"
      :key="currentSection.key"
      :section="currentSection"
      :entries="profile[currentSection.key]"
      @changed="load"
    />
  </div>
</template>
