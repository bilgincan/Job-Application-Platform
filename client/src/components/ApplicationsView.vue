<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.ts';
import { APPLICATION_FIELDS, STATUSES, statusInfo, formatMoney, formatDate, salaryGap } from '../applications.ts';
import { errorMessage, type SubmitControl, type SubmittedValues } from '../fields.ts';
import type { Application, ApplicationStatus } from '../types.ts';
import EntryForm from './EntryForm.vue';
import EmailUpdates from './EmailUpdates.vue';
import CompanyDialog from './CompanyDialog.vue';
import GenerateDocuments from './GenerateDocuments.vue';

const applications = ref<Application[]>([]);
const error = ref('');
const loading = ref(true);
const adding = ref(false);
const editingId = ref<string | null>(null);
const filter = ref<'all' | ApplicationStatus>('all');
const search = ref('');
const expanded = ref<Record<string, boolean>>({}); // id -> show full job description
const company = ref<{ name: string; applicationId: string; research: boolean } | null>(null); // for the company dialog

const counts = computed(() => {
  const c: Record<string, number> = { all: applications.value.length };
  for (const s of STATUSES) c[s.value] = applications.value.filter((a) => a.status === s.value).length;
  return c;
});

const visible = computed(() => {
  const q = search.value.trim().toLowerCase();
  return applications.value.filter(
    (a) =>
      (filter.value === 'all' || a.status === filter.value) &&
      (!q || [a.company, a.position, a.location].some((v) => v?.toLowerCase().includes(q)))
  );
});

async function load() {
  try {
    applications.value = await api.listApplications();
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    loading.value = false;
  }
}

async function create(data: SubmittedValues, { resolve, reject }: SubmitControl) {
  try {
    applications.value.unshift(await api.addApplication(data));
    adding.value = false;
    resolve();
  } catch (e) { reject(e); }
}

async function update(app: Application, data: SubmittedValues, { resolve, reject }: SubmitControl) {
  try {
    Object.assign(app, await api.updateApplication(app.id, data));
    editingId.value = null;
    resolve();
  } catch (e) { reject(e); }
}

async function changeStatus(app: Application, status: ApplicationStatus) {
  const previous = app.status;
  app.status = status;
  try {
    Object.assign(app, await api.setApplicationStatus(app.id, status));
  } catch (e) {
    app.status = previous;
    error.value = errorMessage(e);
  }
}

async function remove(app: Application) {
  if (!confirm(`Delete the application at "${app.company}"?`)) return;
  await api.deleteApplication(app.id);
  applications.value = applications.value.filter((a) => a.id !== app.id);
}

function startAdd() {
  adding.value = true;
  editingId.value = null;
}

const LONG = 280;
const isLong = (text: string) => Boolean(text && text.length > LONG);

onMounted(load);
</script>

<template>
  <section>
    <div class="section-head">
      <h2>My applications</h2>
      <button v-if="!adding" @click="startAdd">+ New application</button>
    </div>

    <EmailUpdates @changed="load" />

    <div v-if="adding" class="card">
      <h3 class="form-title">New application</h3>
      <EntryForm :fields="APPLICATION_FIELDS" submit-label="Add application" @submit="create" @cancel="adding = false">
        <template #after-jobDescription="{ values }"><GenerateDocuments :values="values" /></template>
      </EntryForm>
    </div>

    <p v-if="error" class="error">{{ error }}</p>

    <template v-if="applications.length">
      <div class="toolbar">
        <div class="chips" role="tablist" aria-label="Filter by status">
          <button :class="{ active: filter === 'all' }" @click="filter = 'all'">All <span>{{ counts.all }}</span></button>
          <template v-for="s in STATUSES" :key="s.value">
            <button v-if="counts[s.value]" :class="{ active: filter === s.value }" @click="filter = s.value">
              {{ s.label }} <span>{{ counts[s.value] }}</span>
            </button>
          </template>
        </div>
        <input v-model="search" class="search" type="search" placeholder="Search company, position…" />
      </div>
    </template>

    <p v-if="!loading && !applications.length && !adding" class="empty">
      No applications yet. Click “New application” to add your first one.
    </p>
    <p v-else-if="applications.length && !visible.length" class="empty">No applications match this filter.</p>

    <article v-for="app in visible" :key="app.id" class="card application">
      <template v-if="editingId === app.id">
        <h3 class="form-title">Edit application</h3>
        <EntryForm
          :fields="APPLICATION_FIELDS"
          :initial="app"
          @submit="(data, p) => update(app, data, p)"
          @cancel="editingId = null"
        >
          <template #after-jobDescription="{ values }"><GenerateDocuments :values="values" :application-id="app.id" /></template>
        </EntryForm>
      </template>
      <template v-else>
        <div class="entry-head">
          <div>
            <div class="company-line">
              <h3>
                <button class="company-link" title="Show company details and your applications there" @click="company = { name: app.company, applicationId: app.id, research: false }">
                  {{ app.company }}
                </button>
              </h3>
              <button class="ai-btn" @click="company = { name: app.company, applicationId: app.id, research: true }">
                🔎 Extract information about the company
              </button>
            </div>
            <p v-if="app.position" class="subtitle">{{ app.position }}</p>
            <p v-if="app.location || app.appliedDate" class="meta">
              {{ [app.location, app.appliedDate && `Applied ${formatDate(app.appliedDate)}`].filter(Boolean).join(' · ') }}
            </p>
          </div>
          <select
            class="status-select"
            :class="`status-${statusInfo(app.status).color}`"
            :value="app.status"
            aria-label="Status"
            @change="changeStatus(app, ($event.target as HTMLSelectElement).value as ApplicationStatus)"
          >
            <option v-for="s in STATUSES" :key="s.value" :value="s.value">{{ s.label }}</option>
          </select>
        </div>

        <dl class="facts">
          <div>
            <dt>Expected start</dt>
            <dd>{{ formatDate(app.expectedStartDate) || '—' }}</dd>
          </div>
          <div>
            <dt>My expectation</dt>
            <dd>{{ formatMoney(app.salaryExpectation, app.currency) || '—' }}</dd>
          </div>
          <div>
            <dt>Company's salary</dt>
            <dd>
              {{ formatMoney(app.salaryOffered, app.currency) || '—' }}
              <small
                v-if="salaryGap(app.salaryExpectation, app.salaryOffered)"
                :class="salaryGap(app.salaryExpectation, app.salaryOffered)!.pct >= 0 ? 'gap-up' : 'gap-down'"
              >{{ salaryGap(app.salaryExpectation, app.salaryOffered)!.text }}</small>
            </dd>
          </div>
        </dl>

        <div v-if="app.jobDescription" class="jd">
          <h4>Job description</h4>
          <p class="body">{{
            expanded[app.id] || !isLong(app.jobDescription) ? app.jobDescription : app.jobDescription.slice(0, LONG) + '…'
          }}</p>
          <button v-if="isLong(app.jobDescription)" class="link inline small" @click="expanded[app.id] = !expanded[app.id]">
            {{ expanded[app.id] ? 'Show less' : 'Show more' }}
          </button>
        </div>
        <div v-if="app.notes" class="jd">
          <h4>Notes</h4>
          <p class="body">{{ app.notes }}</p>
        </div>

        <div class="card-foot">
          <a v-if="app.jobUrl" :href="app.jobUrl" target="_blank" rel="noopener" class="ext">View job posting ↗</a>
          <span v-else />
          <div class="entry-actions">
            <button class="link inline" @click="editingId = app.id; adding = false">Edit</button>
            <button class="link inline danger" @click="remove(app)">Delete</button>
          </div>
        </div>
      </template>
    </article>
    <CompanyDialog
      v-if="company"
      :key="company.name + company.research"
      :name="company.name"
      :application-id="company.applicationId"
      :research="company.research"
      @close="company = null"
    />
  </section>
</template>
