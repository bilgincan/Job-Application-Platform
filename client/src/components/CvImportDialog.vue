<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue';
import { api } from '../api.ts';
import { SECTIONS } from '../sections.ts';
import { errorMessage } from '../fields.ts';
import type { CvAnalysis, ImportResult, ProfileImport, SectionEntries, SectionKey, StoredDocument } from '../types.ts';

const props = defineProps<{ document: StoredDocument }>();
const emit = defineEmits<{ close: []; imported: [result: ImportResult] }>();

const state = ref<'analyzing' | 'review' | 'importing' | 'error'>('analyzing');
const error = ref('');
const result = ref<CvAnalysis | null>(null);
const mode = ref<ProfileImport['mode']>('append');
const useHeadline = ref(true);
const useSummary = ref(true);
const selected = reactive<Partial<Record<SectionKey, boolean[]>>>({}); // section -> one checkbox per entry

const totalSelected = computed(() =>
  SECTIONS.reduce((n, s) => n + (selected[s.key] || []).filter(Boolean).length, 0)
);

async function analyze() {
  state.value = 'analyzing';
  error.value = '';
  try {
    const analysis = await api.analyzeDocument(props.document.id);
    result.value = analysis;
    for (const s of SECTIONS) selected[s.key] = analysis.proposal[s.key].map(() => true);
    useHeadline.value = !!analysis.proposal.headline;
    useSummary.value = !!analysis.proposal.summary;
    state.value = 'review';
  } catch (e) {
    error.value = errorMessage(e);
    state.value = 'error';
  }
}

async function importSelected() {
  if (!result.value) return;
  state.value = 'importing';
  const p = result.value.proposal;
  const pick = <K extends SectionKey>(key: K) => (p[key] as SectionEntries[K][]).filter((_, i) => selected[key]?.[i]);
  const payload: ProfileImport = {
    mode: mode.value,
    experiences: pick('experiences'),
    education: pick('education'),
    projects: pick('projects'),
  };
  if (useHeadline.value) payload.headline = p.headline;
  if (useSummary.value) payload.summary = p.summary;
  try {
    const res = await api.importProfile(payload);
    emit('imported', res);
  } catch (e) {
    error.value = errorMessage(e);
    state.value = 'review';
  }
}

onMounted(analyze);
</script>

<template>
  <div class="modal-backdrop" @click.self="state !== 'importing' && emit('close')">
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="cv-import-title">
      <header class="modal-head">
        <h2 id="cv-import-title">Fill “About me” from your CV</h2>
        <button class="link" aria-label="Close" @click="emit('close')">✕</button>
      </header>
      <p class="meta">{{ document.label || document.originalName }}</p>

      <div v-if="state === 'analyzing'" class="analyzing">
        <span class="spinner" aria-hidden="true" />
        <p>Reading your CV with AI… this usually takes 20–60 seconds.</p>
      </div>

      <div v-else-if="state === 'error'">
        <p class="error">{{ error }}</p>
        <div class="actions">
          <button class="secondary" @click="emit('close')">Close</button>
          <button @click="analyze">Try again</button>
        </div>
      </div>

      <template v-else-if="result">
        <p class="hint-text">
          Review what was found. Untick anything you don't want, then import. You can edit every entry afterwards.
        </p>
        <p v-if="result.skipped" class="meta">{{ result.skipped }} incomplete entr{{ result.skipped === 1 ? 'y was' : 'ies were' }} left out.</p>

        <div class="review">
          <label v-if="result.proposal.headline" class="review-item">
            <input type="checkbox" v-model="useHeadline" />
            <div><strong>Headline</strong><p>{{ result.proposal.headline }}</p></div>
          </label>
          <label v-if="result.proposal.summary" class="review-item">
            <input type="checkbox" v-model="useSummary" />
            <div><strong>Summary</strong><p class="clamp">{{ result.proposal.summary }}</p></div>
          </label>

          <section v-for="s in SECTIONS" :key="s.key">
            <h3>{{ s.title }} <span class="count">{{ result.proposal[s.key].length }}</span></h3>
            <p v-if="!result.proposal[s.key].length" class="empty">Nothing found.</p>
            <label v-for="(entry, i) in result.proposal[s.key]" :key="i" class="review-item">
              <input type="checkbox" v-model="selected[s.key]![i]" />
              <div>
                <strong>{{ s.card(entry).title }}</strong>
                <p v-if="s.card(entry).subtitle">{{ s.card(entry).subtitle }}</p>
                <p v-if="s.card(entry).meta" class="meta">{{ s.card(entry).meta }}</p>
              </div>
            </label>
          </section>
        </div>

        <fieldset class="mode">
          <legend>How should existing entries be handled?</legend>
          <label><input type="radio" value="append" v-model="mode" /> Add to my existing entries</label>
          <label><input type="radio" value="replace" v-model="mode" /> Replace my existing work experience, education and projects</label>
        </fieldset>

        <p v-if="error" class="error">{{ error }}</p>
        <div class="actions">
          <button class="secondary" :disabled="state === 'importing'" @click="emit('close')">Cancel</button>
          <button :disabled="state === 'importing' || (!totalSelected && !useHeadline && !useSummary)" @click="importSelected">
            {{ state === 'importing' ? 'Importing…' : `Import ${totalSelected} entr${totalSelected === 1 ? 'y' : 'ies'}` }}
          </button>
        </div>
      </template>
    </div>
  </div>
</template>
