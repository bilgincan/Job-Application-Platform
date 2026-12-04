<script setup lang="ts">
import { ref } from 'vue';
import { api } from '../api.ts';
import type { SubmitControl, SubmittedValues } from '../fields.ts';
import type { SectionConfig } from '../sections.ts';
import type { AnyEntry, Saved } from '../types.ts';
import EntryForm from './EntryForm.vue';

const props = defineProps<{
  section: SectionConfig;
  entries: Saved<AnyEntry>[];
}>();
const emit = defineEmits<{ changed: [] }>();

const adding = ref(false);
const editingId = ref<string | null>(null);

async function create(data: SubmittedValues, { resolve, reject }: SubmitControl) {
  try {
    await api.addEntry(props.section.key, data);
    adding.value = false;
    emit('changed');
    resolve();
  } catch (e) { reject(e); }
}

async function update(id: string, data: SubmittedValues, { resolve, reject }: SubmitControl) {
  try {
    await api.updateEntry(props.section.key, id, data);
    editingId.value = null;
    emit('changed');
    resolve();
  } catch (e) { reject(e); }
}

async function remove(entry: Saved<AnyEntry>) {
  const name = props.section.card(entry).title;
  if (!confirm(`Delete "${name}"?`)) return;
  await api.deleteEntry(props.section.key, entry.id);
  emit('changed');
}
</script>

<template>
  <section>
    <div class="section-head">
      <h2>{{ section.title }}</h2>
      <button v-if="!adding" @click="adding = true; editingId = null">+ Add {{ section.singular }}</button>
    </div>

    <div v-if="adding" class="card">
      <EntryForm :fields="section.fields" submit-label="Add" @submit="create" @cancel="adding = false" />
    </div>

    <p v-if="!entries.length && !adding" class="empty">{{ section.empty }}</p>

    <article v-for="entry in entries" :key="entry.id" class="card entry">
      <EntryForm
        v-if="editingId === entry.id"
        :fields="section.fields"
        :initial="entry"
        @submit="(data, p) => update(entry.id, data, p)"
        @cancel="editingId = null"
      />
      <template v-else>
        <div class="entry-head">
          <div>
            <h3>{{ section.card(entry).title }}</h3>
            <p v-if="section.card(entry).subtitle" class="subtitle">{{ section.card(entry).subtitle }}</p>
            <p v-if="section.card(entry).meta" class="meta">{{ section.card(entry).meta }}</p>
          </div>
          <div class="entry-actions">
            <button class="link inline" @click="editingId = entry.id; adding = false">Edit</button>
            <button class="link inline danger" @click="remove(entry)">Delete</button>
          </div>
        </div>
        <p v-if="section.card(entry).body" class="body">{{ section.card(entry).body }}</p>
        <div v-if="section.card(entry).tags?.length" class="tags">
          <span v-for="t in section.card(entry).tags" :key="t" class="tag">{{ t }}</span>
        </div>
        <a v-if="section.card(entry).link" :href="section.card(entry).link" target="_blank" rel="noopener" class="ext">
          {{ section.card(entry).link }}
        </a>
      </template>
    </article>
  </section>
</template>
