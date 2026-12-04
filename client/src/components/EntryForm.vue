<script setup lang="ts">
import { reactive, ref, useId } from 'vue';
import { errorMessage, optionLabel, optionValue, type FieldConfig, type FormValues, type SubmitControl, type SubmittedValues } from '../fields.ts';

const props = withDefaults(defineProps<{
  fields: FieldConfig[];
  initial?: object | null; // the entry being edited
  submitLabel?: string;
}>(), { initial: null, submitLabel: 'Save' });
const emit = defineEmits<{ submit: [data: SubmittedValues, control: SubmitControl]; cancel: [] }>();
defineSlots<{ [name: `after-${string}`]: (props: { values: FormValues }) => unknown }>();

// Local copy of the values; tags are edited as a comma-separated string
const values = reactive<FormValues>({});
const ongoing = reactive<Record<string, boolean>>({});
const initial = props.initial as Record<string, unknown> | null;
for (const f of props.fields) {
  const v = initial ? initial[f.key] : f.default;
  values[f.key] = f.type === 'tags' ? ((v as string[] | undefined) || []).join(', ') : ((v as string | number | null | undefined) ?? '');
  if (f.ongoing) ongoing[f.key] = !!initial && !v;
}

const uid = useId();
const error = ref('');
const saving = ref(false);

async function submit() {
  error.value = '';
  const data: SubmittedValues = { ...values };
  for (const f of props.fields) {
    if (f.ongoing && ongoing[f.key]) data[f.key] = '';
    if (f.type === 'tags') data[f.key] = String(data[f.key]).split(',').map((t) => t.trim()).filter(Boolean);
  }
  saving.value = true;
  try {
    await new Promise<void>((resolve, reject) => emit('submit', data, { resolve, reject }));
  } catch (e) {
    error.value = errorMessage(e);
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
            :key="optionValue(o)"
            :value="optionValue(o)"
          >{{ optionLabel(o) }}</option>
        </select>
        <input
          v-else
          :id="`f-${uid}-${f.key}`"
          v-model="values[f.key]"
          :type="f.type && ['month', 'url', 'date', 'number'].includes(f.type) ? f.type : 'text'"
          :placeholder="f.type === 'month' ? 'YYYY-MM' : f.placeholder"
          :required="f.required"
          :min="f.type === 'number' ? 0 : undefined"
          :step="f.type === 'number' ? 'any' : undefined"
          :disabled="!!f.ongoing && ongoing[f.key]"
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
