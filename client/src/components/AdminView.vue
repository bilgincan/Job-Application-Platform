<script setup lang="ts">
import { ref, reactive, computed, onMounted, watch } from 'vue';
import { api } from '../api.ts';
import { auth, setSession, startImpersonation } from '../auth.ts';
import { errorMessage } from '../fields.ts';
import type { AdminStatus, AdminUser, AuditEntry, Role, UserInput } from '../types.ts';
import AdminLlmUsage from './AdminLlmUsage.vue';

// Admin dashboard: user management (add, edit, delete, reset password, impersonate), AI usage and limits,
// and an activity log.

const users = ref<AdminUser[]>([]);
const status = ref<AdminStatus | null>(null);
const audit = ref<AuditEntry[]>([]);
type Tab = 'users' | 'ai' | 'activity';
const TABS: { key: Tab; label: string }[] = [{ key: 'users', label: 'Users' }, { key: 'ai', label: 'AI usage' }, { key: 'activity', label: 'Activity log' }];
const tab = ref<Tab>('users');
const loading = ref(true);
const error = ref('');
const notice = ref('');
const search = ref('');
const busy = ref<string | null>(null); // id of the user an action is running for

type DialogMode = 'create' | 'edit' | 'reset';
const dialog = ref<{ mode: DialogMode; user: AdminUser | null } | null>(null);
const form = reactive({ name: '', email: '', username: '', role: 'user' as Role, password: '', generate: true });
const formError = ref('');
const saving = ref(false);
const generated = ref<{ user: string; password: string } | null>(null); // shown once
const copied = ref(false);

async function load() {
  error.value = '';
  try {
    [users.value, status.value] = await Promise.all([api.adminUsers(search.value), api.adminStatus()]);
    if (tab.value === 'activity') audit.value = await api.adminAudit();
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    loading.value = false;
  }
}

let searchTimer: ReturnType<typeof setTimeout> | undefined;
watch(search, () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(load, 250);
});

async function selectTab(key: Tab) {
  tab.value = key;
  notice.value = '';
  if (key === 'activity') {
    try { audit.value = await api.adminAudit(); } catch (e) { error.value = errorMessage(e); }
  }
}

// The signed-in admin. Taken from the session when a search hides them from the list, so the
// default-password warning and "Change my password" don't depend on what is shown in the table.
const me = computed<AdminUser | null>(() => users.value.find((u) => u.isSelf)
  ?? (auth.user ? { ...auth.user, lastLoginAt: null, applications: 0, documents: 0, gmailConnected: false, isSelf: true } : null));

function open(mode: DialogMode, user: AdminUser | null = null) {
  formError.value = '';
  Object.assign(form, {
    name: user?.name ?? '', email: user?.email ?? '', username: user?.username ?? '', role: user?.role ?? 'user', password: '', generate: true,
  });
  dialog.value = { mode, user };
}

async function submit() {
  if (!dialog.value) return;
  const { mode, user } = dialog.value;
  formError.value = '';
  if ((mode === 'create' || mode === 'reset') && !form.generate && form.password.length < 8) {
    formError.value = 'Password must be at least 8 characters.';
    return;
  }
  saving.value = true;
  try {
    const password = form.generate ? '' : form.password;
    if (mode === 'create') {
      const data: UserInput = { name: form.name, email: form.email, username: form.username, role: form.role, password };
      const res = await api.adminCreateUser(data);
      notice.value = `Added ${res.user.name}.`;
      if (res.generatedPassword) generated.value = { user: res.user.email, password: res.generatedPassword };
    } else if (mode === 'edit' && user) {
      await api.adminUpdateUser(user.id, { name: form.name, email: form.email, username: form.username, role: form.role });
      notice.value = `Saved changes to ${form.name}.`;
    } else if (mode === 'reset' && user) {
      const res = await api.adminResetPassword(user.id, password);
      if (res.token && auth.user) setSession({ token: res.token, user: auth.user }); // own password: stay signed in
      notice.value = user.isSelf
        ? 'Your password was changed.'
        : `Password reset for ${user.name}. They were signed out of all sessions.`;
      if (res.generatedPassword) generated.value = { user: user.email, password: res.generatedPassword };
    }
    dialog.value = null;
    await load();
  } catch (e) {
    formError.value = errorMessage(e);
  } finally {
    saving.value = false;
  }
}

async function remove(user: AdminUser) {
  const detail = [user.applications && `${user.applications} applications`, user.documents && `${user.documents} documents`].filter(Boolean).join(' and ');
  if (!confirm(`Delete ${user.name} (${user.email})?\n\nThis permanently deletes the account${detail ? ` with ${detail}` : ''}, profile, uploaded files and email data. It cannot be undone.`)) return;
  busy.value = user.id;
  error.value = '';
  try {
    await api.adminDeleteUser(user.id);
    notice.value = `Deleted ${user.name}.`;
    await load();
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    busy.value = null;
  }
}

async function impersonate(user: AdminUser) {
  if (!auth.user) return;
  busy.value = user.id;
  error.value = '';
  try {
    const session = await api.adminImpersonate(user.id);
    startImpersonation(session, { id: auth.user.id, name: auth.user.name });
    location.hash = '#/applications';
  } catch (e) {
    error.value = errorMessage(e);
    busy.value = null;
  }
}

async function copyPassword() {
  if (!generated.value) return;
  try {
    await navigator.clipboard.writeText(generated.value.password);
    copied.value = true;
    setTimeout(() => (copied.value = false), 2000);
  } catch {
    // clipboard blocked: the password is still selectable on screen
  }
}

const date = (v: string | null) => (v ? new Date(v).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const dateTime = (v: string) => new Date(v).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const ACTION_LABEL: Record<AuditEntry['action'], string> = {
  'user.create': 'Added user', 'user.update': 'Edited user', 'user.delete': 'Deleted user',
  'user.reset_password': 'Reset password', 'user.impersonate': 'Signed in as user', 'admin.seed': 'Default admin created',
  'user.llm_limit': 'Set AI limit', 'llm.settings': 'Changed AI limits',
};
const dialogTitle = computed(() => {
  if (!dialog.value) return '';
  const { mode, user } = dialog.value;
  if (mode === 'create') return 'Add user';
  if (mode === 'edit') return `Edit ${user?.name}`;
  return user?.isSelf ? 'Change your password' : `Reset password for ${user?.name}`;
});

onMounted(load);
</script>

<template>
  <section class="admin">
    <div class="section-head">
      <div>
        <h2>Admin</h2>
        <p class="meta" v-if="status">{{ status.users }} user{{ status.users === 1 ? '' : 's' }} · {{ status.admins }} admin{{ status.admins === 1 ? '' : 's' }}</p>
      </div>
      <div class="admin-actions">
        <button v-if="tab === 'users'" @click="open('create')">+ Add user</button>
      </div>
    </div>

    <div class="tabs admin-tabs" role="tablist">
      <button
        v-for="t in TABS"
        :key="t.key"
        role="tab"
        :aria-selected="tab === t.key"
        :class="{ active: tab === t.key }"
        @click="selectTab(t.key)"
      >{{ t.label }}</button>
    </div>

    <div v-if="status?.usingDefaultPassword && me" class="warning-box" role="alert">
      <strong>You are using the default admin password.</strong>
      Anyone who knows it can sign in as admin. Change it now.
      <button class="secondary small-btn" @click="open('reset', me)">Change my password</button>
    </div>

    <p v-if="notice" class="notice">{{ notice }}</p>
    <p v-if="error" class="error">{{ error }}</p>

    <div v-if="generated" class="card generated-password" role="status">
      <p><strong>New password for {{ generated.user }}</strong>. It is shown only once; share it securely.</p>
      <div class="password-row">
        <code>{{ generated.password }}</code>
        <button class="secondary small-btn" @click="copyPassword">{{ copied ? 'Copied ✓' : 'Copy' }}</button>
        <button class="link inline" @click="generated = null">Done</button>
      </div>
    </div>

    <AdminLlmUsage v-if="tab === 'ai'" />

    <div v-if="tab === 'activity'" class="card">
      <h3 class="audit-title">Activity log</h3>
      <p v-if="!audit.length" class="empty">No admin activity yet.</p>
      <table v-else class="apps-table audit-table">
        <thead><tr><th>When</th><th>Admin</th><th>Action</th><th>User</th><th>Details</th></tr></thead>
        <tbody>
          <tr v-for="a in audit" :key="a.id">
            <td class="nowrap">{{ dateTime(a.createdAt) }}</td>
            <td>{{ a.actorName || 'system' }}</td>
            <td>{{ ACTION_LABEL[a.action] }}</td>
            <td>{{ a.targetName }}</td>
            <td class="meta">{{ a.details }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="tab === 'users'" class="card">
      <div class="toolbar compact-toolbar">
        <input v-model="search" type="search" placeholder="Search name, email or username" aria-label="Search users" class="admin-search" />
      </div>
      <p v-if="loading" class="empty">Loading…</p>
      <p v-else-if="!users.length" class="empty">No users found.</p>
      <div v-else class="table-scroll">
        <table class="apps-table users-table">
          <thead>
            <tr><th>User</th><th>Role</th><th class="num" title="Applications">Apps</th><th class="num" title="Documents">Docs</th><th>Last login</th><th><span class="sr-only">Actions</span></th></tr>
          </thead>
          <tbody>
            <tr v-for="u in users" :key="u.id">
              <td>
                <strong>{{ u.name }}</strong><span v-if="u.isSelf" class="pill">You</span>
                <div class="meta user-email">{{ u.email }}</div>
                <div class="meta">
                  <span v-if="u.username">@{{ u.username }} · </span>joined {{ date(u.createdAt) }}<span v-if="u.gmailConnected" title="Gmail connected"> · ✉ Gmail</span>
                </div>
              </td>
              <td><span class="cat" :class="u.role === 'admin' ? 'status-purple' : 'status-gray'">{{ u.role === 'admin' ? 'Admin' : 'User' }}</span></td>
              <td class="num">{{ u.applications }}</td>
              <td class="num">{{ u.documents }}</td>
              <td class="nowrap">{{ date(u.lastLoginAt) }}</td>
              <td class="row-actions">
                <button class="link inline" :disabled="busy === u.id" @click="open('edit', u)">Edit</button>
                <button class="link inline" :disabled="busy === u.id" @click="open('reset', u)">{{ u.isSelf ? 'Change password' : 'Reset password' }}</button>
                <button v-if="!u.isSelf && u.role !== 'admin'" class="link inline" :disabled="busy === u.id" @click="impersonate(u)">Sign in as</button>
                <button v-if="!u.isSelf" class="link inline danger" :disabled="busy === u.id" @click="remove(u)">Delete</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div v-if="dialog" class="modal-backdrop" @click.self="!saving && (dialog = null)">
      <form class="modal admin-modal" role="dialog" aria-modal="true" aria-labelledby="admin-dialog-title" @submit.prevent="submit">
        <header class="modal-head">
          <h2 id="admin-dialog-title">{{ dialogTitle }}</h2>
          <button type="button" class="link" aria-label="Close" @click="dialog = null">✕</button>
        </header>

        <div class="stack">
          <template v-if="dialog.mode !== 'reset'">
            <label>Name <input v-model="form.name" required maxlength="100" autocomplete="off" /></label>
            <label>Email <input v-model="form.email" type="email" required autocomplete="off" /></label>
            <label>
              Username <span class="optional">(optional)</span>
              <input v-model="form.username" pattern="[a-zA-Z0-9][a-zA-Z0-9._\-]{2,29}" autocomplete="off" placeholder="Lets the user log in with a name instead of the email" />
            </label>
            <label>
              Role
              <select v-model="form.role" :disabled="dialog.user?.isSelf">
                <option value="user">User</option>
                <option value="admin">Admin (full access to all users)</option>
              </select>
              <small v-if="dialog.user?.isSelf">You can't change your own role.</small>
              <small v-else-if="dialog.mode === 'edit' && form.role !== dialog.user?.role">Changing the role signs the user out of all sessions.</small>
            </label>
          </template>

          <template v-if="dialog.mode !== 'edit'">
            <label class="check-inline">
              <input v-model="form.generate" type="checkbox" />
              Generate a secure password
            </label>
            <label v-if="!form.generate">
              {{ dialog.mode === 'create' ? 'Password' : 'New password' }}
              <input v-model="form.password" type="password" minlength="8" required autocomplete="new-password" />
              <small>At least 8 characters</small>
            </label>
            <small v-if="dialog.mode === 'reset' && !dialog.user?.isSelf">The user is signed out of all sessions and must log in with the new password.</small>
          </template>
        </div>

        <p v-if="formError" class="error">{{ formError }}</p>
        <div class="actions">
          <button type="button" class="secondary" :disabled="saving" @click="dialog = null">Cancel</button>
          <button type="submit" :disabled="saving">
            {{ saving ? 'Saving…' : dialog.mode === 'create' ? 'Add user' : dialog.mode === 'edit' ? 'Save' : 'Set password' }}
          </button>
        </div>
      </form>
    </div>
  </section>
</template>
