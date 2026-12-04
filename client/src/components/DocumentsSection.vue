<script setup>
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.js';
import CvImportDialog from './CvImportDialog.vue';

const emit = defineEmits(['profile-updated']);

const TYPES = [
  { key: 'cv', title: 'CVs / Résumés', singular: 'CV' },
  { key: 'cover_letter', title: 'Cover letters', singular: 'cover letter' },
];
const ACCEPT = '.pdf,.doc,.docx,.odt,.txt';

const documents = ref([]);
const error = ref('');
const uploading = ref(null); // type currently uploading
const labels = ref({ cv: '', cover_letter: '' });
const fileInputs = ref({});
const editing = ref(null); // { id, label }
const llm = ref({ configured: false });
const importing = ref(null); // document being analyzed
const notice = ref('');
const ANALYZABLE = ['application/pdf', 'text/plain', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];

function onImported({ imported, skipped }) {
  importing.value = null;
  const n = Object.values(imported).reduce((a, b) => a + b, 0);
  notice.value = `Imported ${n} entr${n === 1 ? 'y' : 'ies'} into About me${skipped ? ` (${skipped} skipped)` : ''}.`;
  emit('profile-updated');
}

const byType = computed(() =>
  Object.fromEntries(TYPES.map((t) => [t.key, documents.value.filter((d) => d.type === t.key)]))
);

async function load() {
  try {
    documents.value = await api.listDocuments();
  } catch (e) {
    error.value = e.message;
  }
}

async function upload(type, event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) {
    error.value = 'File is larger than 10 MB';
    return;
  }
  error.value = '';
  uploading.value = type;
  try {
    const doc = await api.uploadDocument(file, type, labels.value[type]);
    documents.value.unshift(doc);
    labels.value[type] = '';
  } catch (e) {
    error.value = e.message;
  } finally {
    uploading.value = null;
  }
}

async function open(doc) {
  const url = URL.createObjectURL(await api.documentBlob(doc.id));
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function download(doc) {
  const url = URL.createObjectURL(await api.documentBlob(doc.id, true));
  const a = Object.assign(document.createElement('a'), { href: url, download: doc.originalName });
  a.click();
  URL.revokeObjectURL(url);
}

async function saveLabel() {
  const { id, label } = editing.value;
  const updated = await api.updateDocument(id, { label });
  Object.assign(documents.value.find((d) => d.id === id), updated);
  editing.value = null;
}

async function remove(doc) {
  if (!confirm(`Delete "${doc.label || doc.originalName}"? This cannot be undone.`)) return;
  await api.deleteDocument(doc.id);
  documents.value = documents.value.filter((d) => d.id !== doc.id);
}

const formatSize = (b) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`);
const formatDate = (d) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const ext = (name) => (name.split('.').pop() || '').toUpperCase().slice(0, 4);

onMounted(() => {
  load();
  api.llmStatus().then((s) => (llm.value = s)).catch(() => {});
});
</script>

<template>
  <section>
    <p v-if="error" class="error">{{ error }}</p>
    <p v-if="notice" class="notice">{{ notice }} <button class="link inline" @click="notice = ''">Dismiss</button></p>
    <p v-if="!llm.configured" class="ai-off">
      ✨ AI CV import is off. Add an Anthropic API key to <code>server/.env</code> to fill “About me” from a CV (see README).
    </p>

    <div v-for="t in TYPES" :key="t.key" class="doc-group">
      <div class="section-head">
        <h2>{{ t.title }}</h2>
      </div>

      <form class="upload card" @submit.prevent>
        <input v-model="labels[t.key]" :placeholder="`Label (optional), e.g. &quot;${t.key === 'cv' ? 'Backend roles, EN' : 'Generic, DE'}&quot;`" />
        <input
          type="file"
          :accept="ACCEPT"
          hidden
          :ref="(el) => (fileInputs[t.key] = el)"
          @change="upload(t.key, $event)"
        />
        <button type="button" :disabled="uploading === t.key" @click="fileInputs[t.key].click()">
          {{ uploading === t.key ? 'Uploading…' : `Upload ${t.singular}` }}
        </button>
      </form>
      <small class="hint">PDF, Word, ODT or TXT · max 10 MB</small>

      <p v-if="!byType[t.key].length" class="empty">No {{ t.singular }}s uploaded yet.</p>

      <article v-for="doc in byType[t.key]" :key="doc.id" class="card doc">
        <span class="file-badge">{{ ext(doc.originalName) }}</span>
        <div class="doc-info">
          <form v-if="editing?.id === doc.id" class="inline-edit" @submit.prevent="saveLabel">
            <input v-model="editing.label" placeholder="Label" autofocus />
            <button type="submit">Save</button>
            <button type="button" class="secondary" @click="editing = null">Cancel</button>
          </form>
          <template v-else>
            <h3>{{ doc.label || doc.originalName }} <span v-if="doc.generated" class="pill ai-pill">✨ AI-generated</span></h3>
            <p class="meta">
              <template v-if="doc.label">{{ doc.originalName }} · </template>
              {{ formatSize(doc.size) }} · uploaded {{ formatDate(doc.createdAt) }}
            </p>
          </template>
        </div>
        <div v-if="editing?.id !== doc.id" class="entry-actions">
          <button
            v-if="doc.type === 'cv' && ANALYZABLE.includes(doc.mimeType)"
            class="ai-btn"
            :disabled="!llm.configured"
            :title="llm.configured ? 'Read this CV with AI and fill your About me section' : 'Set ANTHROPIC_API_KEY in server/.env to enable'"
            @click="importing = doc"
          >✨ Fill About me</button>
          <button class="link inline" @click="open(doc)">View</button>
          <button class="link inline" @click="download(doc)">Download</button>
          <button class="link inline" @click="editing = { id: doc.id, label: doc.label }">Rename</button>
          <button class="link inline danger" @click="remove(doc)">Delete</button>
        </div>
      </article>
    </div>
    <CvImportDialog v-if="importing" :document="importing" @close="importing = null" @imported="onImported" />
  </section>
</template>
