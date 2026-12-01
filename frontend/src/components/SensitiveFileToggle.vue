<template>
  <div
    class="rounded border text-xs text-gray-800"
    :class="[
      compact ? 'mt-2 p-2' : 'mt-2 p-2.5',
      modelValue === null ? 'border-amber-300 bg-amber-50/80' : 'border-blue-200 bg-blue-50/40',
    ]"
  >
    <div class="font-bold text-gray-800 mb-1.5 flex items-center justify-between gap-2 flex-wrap">
      <span>
        {{ label }} <span class="text-red-500">*</span>
      </span>
      <span v-if="modelValue === null" class="text-[11px] font-normal text-amber-800">
        請手動選擇「是」或「否」
      </span>
    </div>
    <div :class="compact ? 'flex flex-wrap gap-x-4 gap-y-1' : 'flex flex-col gap-1.5'">
      <label class="flex items-start gap-2 cursor-pointer" :class="{ 'opacity-60 cursor-not-allowed': disabled }">
        <input
          type="radio"
          :name="groupName"
          :checked="modelValue === false"
          :disabled="disabled"
          class="mt-0.5"
          @change="$emit('update:modelValue', false)"
        />
        <span>否，不含其他敏感資料（送往雲端 AI 前仍會自動遮蔽信箱、台灣手機與身分證字號）</span>
      </label>
      <label class="flex items-start gap-2 cursor-pointer" :class="{ 'opacity-60 cursor-not-allowed': disabled }">
        <input
          type="radio"
          :name="groupName"
          :checked="modelValue === true"
          :disabled="disabled"
          class="mt-0.5"
          @change="$emit('update:modelValue', true)"
        />
        <span>是，包含其他敏感資料（除自動遮蔽信箱、台灣手機與身分證字號外，額外掃描中央大學 9 碼學號）</span>
      </label>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  modelValue: {
    type: Boolean,
    default: null,
  },
  disabled: {
    type: Boolean,
    default: false,
  },
  compact: {
    type: Boolean,
    default: false,
  },
  name: {
    type: String,
    default: '',
  },
  label: {
    type: String,
    default: '此內容（含內文與附件）是否包含敏感資料？',
  },
})

defineEmits(['update:modelValue'])

const fallbackName = `sensitive-toggle-${Math.random().toString(36).slice(2, 9)}`
const groupName = computed(() => props.name || fallbackName)
</script>
