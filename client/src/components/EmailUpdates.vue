<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.ts';
import { statusInfo, formatDate, type StatusColor } from '../applications.ts';
import { errorMessage } from '../fields.ts';
import type { EmailCategory, EmailEvent, GmailStatus, Suggestion } from '../types.ts';

const emit = defineEmits<{ changed: [] }>();

const status = ref<GmailStatus | null>(null);
const events = ref<EmailEvent[]>([]);
const syncing = ref(false);
const busy = ref<Record<string, boolean>>({}); // event id -> true while applying/dismissing
const message = ref<{ type: 'ok' | 'error'; text: string } | null>(null);
const expanded = ref(true);

const actionable = computed(() => events.value.filter((e) => e.suggestion?.type !== 'none'));

// Result of the Google redirect: #/applications?gmail=connected|error&reason=…
function readRedirectResult() {
  const [path, query] = location.hash.split('?');
  if (!query) return;
  const params = new URLSearchParams(query);
  if (params.get('gmail') === 'connected') message.value = { type: 'ok', text: 'Gmail connected. Click “Check emails” to look for application updates.' };
  if (params.get('gmail') === 'error') message.value = { type: 'error', text: params.get('reason') || 'Connecting Gmail failed.' };
  history.replaceState(null, '', path || '#/applications');
}

async function load() {
  const current = await api.gmailStatus();
  status.value = current;
  events.value = current.connected ? await api.emailEvents() : [];
}

async function connect() {
  try {
    const { url } = await api.gmailConnectUrl();
    window.location.href = url;
  } catch (e) {
    message.value = { type: 'error', text: errorMessage(e) };
  }
}

async function disconnect() {
  if (!confirm('Disconnect Gmail? The app will lose access to your mailbox.')) return;
  const deleteData = confirm('Also delete the email updates the app has stored? (OK = delete, Cancel = keep)');
  await api.gmailDisconnect(deleteData);
  message.value = { type: 'ok', text: 'Gmail disconnected.' };
  await load();
}

async function sync() {
  syncing.value = true;
  message.value = null;
  try {
    const r = await api.gmailSync();
    const parts = [`Checked ${r.scanned} new email${r.scanned === 1 ? '' : 's'}`, `${r.relevant} about applications`, `${r.discarded} not relevant (ignored)`];
    if (r.limitReached) parts.push('stopped early because your monthly AI limit was reached');
    else if (r.remaining) parts.push(`${r.remaining} more left — click again to continue`);
    message.value = { type: 'ok', text: parts.join(' · ') + '.' };
  } catch (e) {
    message.value = { type: 'error', text: errorMessage(e) };
  } finally {
    syncing.value = false;
    await load();
  }
}

async function apply(e: EmailEvent) {
  busy.value[e.id] = true;
  try {
    await api.applyEmailEvent(e.id);
    events.value = events.value.filter((x) => x.id !== e.id);
    emit('changed');
  } catch (err) {
    message.value = { type: 'error', text: errorMessage(err) };
  } finally {
    delete busy.value[e.id];
  }
}

async function dismiss(e: EmailEvent) {
  busy.value[e.id] = true;
  try {
    await api.dismissEmailEvent(e.id);
    events.value = events.value.filter((x) => x.id !== e.id);
  } finally {
    delete busy.value[e.id];
  }
}

async function applyAll() {
  // Oldest first, so later emails (e.g. a rejection after an interview) win
  for (const e of [...actionable.value]) await apply(e);
  await load();
}

function describe(s: Suggestion | null): string {
  if (!s) return '';
  const label = (v: string) => statusInfo(v).label;
  if (s.type === 'update') return `Move “${s.company}” from ${label(s.from)} to ${label(s.to)}`;
  if (s.type === 'note') return `Add as a note to “${s.company}”`;
  if (s.type === 'create') return `Add new application “${s.company}”${s.position ? ` (${s.position})` : ''} as ${label(s.status)}`;
  return 'No matching application';
}

const CATEGORY_COLOR: Record<EmailCategory, StatusColor> = {
  application_received: 'blue', interview_invitation: 'purple', assessment: 'purple',
  offer: 'green', rejection: 'red', recruiter_outreach: 'amber', other_update: 'gray',
};

onMounted(async () => {
  readRedirectResult();
  try { await load(); } catch (e) { message.value = { type: 'error', text: errorMessage(e) }; }
});
</script>

<template>
  <section v-if="status" class="card email-panel">
    <div class="email-head">
      <div>
        <h3>📬 Email updates</h3>
        <p class="meta" v-if="status.connected">
          {{ status.email }} · {{ status.lastSyncAt ? `checked ${new Date(status.lastSyncAt).toLocaleString()}` : 'not checked yet' }}
        </p>
        <p class="meta" v-else-if="status.configured">Connect Gmail to detect confirmations, interview invites, offers and rejections.</p>
        <p class="meta" v-else>Gmail integration is not set up on the server (see README → Gmail integration).</p>
      </div>
      <div class="email-actions">
        <template v-if="status.connected">
          <button :disabled="syncing || !status.aiConfigured" :title="status.aiConfigured ? '' : 'Set ANTHROPIC_API_KEY in server/.env'" @click="sync">
            {{ syncing ? 'Checking…' : 'Check emails' }}
          </button>
          <button class="link inline" @click="disconnect">Disconnect</button>
        </template>
        <button v-else-if="status.configured" class="gmail-btn" @click="connect">Connect Gmail</button>
      </div>
    </div>

    <p v-if="status.connected && !status.aiConfigured" class="ai-off">
      ✨ Email analysis needs AI. Add an Anthropic API key to <code>server/.env</code>.
    </p>
    <p v-if="syncing" class="meta">Reading and analyzing your emails… this can take a minute.</p>
    <p v-if="message" :class="message.type === 'error' ? 'error' : 'notice'">{{ message.text }}</p>

    <template v-if="events.length">
      <div class="email-toolbar">
        <button class="link inline" @click="expanded = !expanded">
          {{ expanded ? '▾' : '▸' }} {{ events.length }} update{{ events.length === 1 ? '' : 's' }} to review
        </button>
        <button v-if="expanded && actionable.length > 1" class="secondary small-btn" @click="applyAll">Apply all {{ actionable.length }}</button>
      </div>

      <ul v-if="expanded" class="email-list">
        <li v-for="e in events" :key="e.id" class="email-item">
          <div class="email-main">
            <div class="email-title">
              <span class="cat" :class="`status-${CATEGORY_COLOR[e.category]}`">{{ e.categoryLabel }}</span>
              <strong>{{ e.company || 'Unknown company' }}</strong>
              <span v-if="e.position" class="meta">· {{ e.position }}</span>
            </div>
            <p class="email-summary">{{ e.summary }}</p>
            <p class="meta">
              “{{ e.subject }}” · {{ new Date(e.receivedAt).toLocaleDateString() }}
              <template v-if="e.eventDate"> · 📅 {{ formatDate(e.eventDate) }}</template>
              · <a :href="e.gmailUrl" target="_blank" rel="noopener">Open in Gmail</a>
            </p>
            <p class="suggestion">→ {{ describe(e.suggestion) }}</p>
          </div>
          <div class="email-buttons">
            <button v-if="e.suggestion?.type !== 'none'" class="small-btn" :disabled="busy[e.id]" @click="apply(e)">Apply</button>
            <button class="secondary small-btn" :disabled="busy[e.id]" @click="dismiss(e)">Dismiss</button>
          </div>
        </li>
      </ul>
    </template>
    <p v-else-if="status.connected && status.lastSyncAt && !syncing" class="meta">No new application updates.</p>
  </section>
</template>
