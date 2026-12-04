<script setup>
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.js';
import { auth } from '../auth.js';
import { SECTIONS } from '../sections.js';
import ProfileSection from './ProfileSection.vue';
import DocumentsSection from './DocumentsSection.vue';

const TABS = [...SECTIONS.map((s) => ({ key: s.key, label: s.title })), { key: 'documents', label: 'CVs & cover letters' }];

function readTab() {
  try { return localStorage.getItem('profile_tab') || 'experiences'; } catch { return 'experiences'; }
}
const tab = ref(readTab());
function selectTab(key) {
  tab.value = key;
  try { localStorage.setItem('profile_tab', key); } catch {}
}

const profile = ref(null);
const error = ref('');
const editingHeader = ref(false);
const header = ref({ headline: '', summary: '' });

const currentSection = computed(() => SECTIONS.find((s) => s.key === tab.value));

async function load() {
  try {
    profile.value = await api.getProfile();
  } catch (e) {
    error.value = e.message;
  }
}

function startHeaderEdit() {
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
            <h2>{{ auth.user.name }}</h2>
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
