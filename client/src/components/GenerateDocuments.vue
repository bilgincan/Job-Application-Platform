<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.ts';
import { errorMessage, type FormValues } from '../fields.ts';
import type { DocumentType, LlmStatus, StoredDocument } from '../types.ts';

// Shown under the job description in the application form.
const props = withDefaults(defineProps<{
  values: FormValues; // live form values (company, position, jobDescription)
  applicationId?: string;
}>(), { applicationId: '' });

const llm = ref<LlmStatus>({ configured: true });
const busy = ref<DocumentType | null>(null);
const error = ref('');
const created = ref<StoredDocument[]>([]); // documents generated from this form

const text = (key: string) => String(props.values[key] ?? '');
const ready = computed(() => text('jobDescription').trim().length >= 50);

async function generate(type: DocumentType) {
  error.value = '';
  busy.value = type;
  try {
    const doc = await api.generateDocument({
      type,
      jobDescription: text('jobDescription'),
      company: text('company'),
      position: text('position'),
      applicationId: props.applicationId || undefined,
    });
    created.value.unshift(doc);
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    busy.value = null;
  }
}

async function open(doc: StoredDocument) {
  const url = URL.createObjectURL(await api.documentBlob(doc.id));
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function download(doc: StoredDocument) {
  const url = URL.createObjectURL(await api.documentBlob(doc.id, true));
  Object.assign(document.createElement('a'), { href: url, download: doc.originalName }).click();
  URL.revokeObjectURL(url);
}

onMounted(() => api.llmStatus().then((s) => (llm.value = s)).catch(() => {}));
</script>

<template>
  <div v-if="ready" class="generate-docs">
    <div class="generate-buttons">
      <button type="button" class="ai-btn" :disabled="!!busy || !llm.configured" @click="generate('cv')">
        {{ busy === 'cv' ? 'Writing CV…' : '✨ Generate CV' }}
      </button>
      <button type="button" class="ai-btn" :disabled="!!busy || !llm.configured" @click="generate('cover_letter')">
        {{ busy === 'cover_letter' ? 'Writing cover letter…' : '✨ Generate Cover Letter' }}
      </button>
    </div>
    <small v-if="!llm.configured">Set up an AI provider in server/.env to enable.</small>
    <small v-else-if="busy">Tailoring it to this job from your “About me” data… this takes 20–60 seconds.</small>
    <small v-else>Uses this job description and your “About me” data. Saved to About me → CVs &amp; cover letters.</small>
    <p v-if="error" class="error">{{ error }}</p>
    <ul v-if="created.length" class="generated-list">
      <li v-for="d in created" :key="d.id">
        <span class="file-badge small">PDF</span>
        <span class="generated-name">{{ d.label }}</span>
        <button type="button" class="link inline" @click="open(d)">View</button>
        <button type="button" class="link inline" @click="download(d)">Download</button>
      </li>
    </ul>
  </div>
</template>
