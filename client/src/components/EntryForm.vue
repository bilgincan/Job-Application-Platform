<script setup>
import { reactive, ref, useId } from 'vue';

const props = defineProps({
  fields: { type: Array, required: true },
  initial: { type: Object, default: null },
  submitLabel: { type: String, default: 'Save' },
});
const emit = defineEmits(['submit', 'cancel']);

// Local copy of the values; tags are edited as a comma-separated string
const values = reactive({});
const ongoing = reactive({});
for (const f of props.fields) {
  const v = props.initial ? props.initial[f.key] : f.default;
  values[f.key] = f.type === 'tags' ? (v || []).join(', ') : (v ?? '');
  if (f.ongoing) ongoing[f.key] = !!props.initial && !v;
}

const uid = useId();
const error = ref('');
const saving = ref(false);

async function submit() {
  error.value = '';
  const data = { ...values };
  for (const f of props.fields) {
    if (f.ongoing && ongoing[f.key]) data[f.key] = '';
    if (f.type === 'tags') data[f.key] = data[f.key].split(',').map((t) => t.trim()).filter(Boolean);
  }
  saving.value = true;
  try {
    await new Promise((resolve, reject) => emit('submit', data, { resolve, reject }));
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <form class="entry-form" @submit.prevent="submit">
    <div class="grid">
      <div v-for="f in fields" :key="f.key" class="field" :class="{ half: f.half }">
        <label :for="`f-${uid}-${f.key}`">{{ f.label }}<em v-if="f.required"> *</em></label>
        <textarea v-if="f.type === 'textarea'" :id="`f-${uid}-${f.key}`" v-model="values[f.key]" :rows="f.rows || 4" :placeholder="f.placeholder" />
        <select v-else-if="f.type === 'select'" :id="`f-${uid}-${f.key}`" v-model="values[f.key]">
          <option
            v-for="o in f.options"
            :key="o.value ?? o"
            :value="o.value ?? o"
          >{{ o.label ?? (o || '—') }}</option>
        </select>
        <input
          v-else
          :id="`f-${uid}-${f.key}`"
          v-model="values[f.key]"
          :type="['month', 'url', 'date', 'number'].includes(f.type) ? f.type : 'text'"
          :placeholder="f.type === 'month' ? 'YYYY-MM' : f.placeholder"
          :required="f.required"
          :min="f.type === 'number' ? 0 : undefined"
          :step="f.type === 'number' ? 'any' : undefined"
          :disabled="f.ongoing && ongoing[f.key]"
        />
        <small v-if="f.type === 'tags'">Separate with commas</small>
        <small v-else-if="f.hint">{{ f.hint }}</small>
        <label v-if="f.ongoing" class="check">
          <input type="checkbox" v-model="ongoing[f.key]" />
          {{ f.ongoing }}
        </label>
        <slot :name="`after-${f.key}`" :values="values" />
      </div>
    </div>
    <p v-if="error" class="error">{{ error }}</p>
    <div class="actions">
      <button type="button" class="secondary" @click="emit('cancel')">Cancel</button>
      <button type="submit" :disabled="saving">{{ saving ? 'Saving…' : submitLabel }}</button>
    </div>
  </form>
</template>
