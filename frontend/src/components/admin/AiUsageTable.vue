<template>
  <p v-if="!rows.length" class="text-gray-500 text-sm">沒有資料。</p>
  <div v-else class="overflow-x-auto border rounded">
    <table class="w-full text-sm whitespace-nowrap">
      <thead>
        <tr class="bg-gray-100 text-gray-700 text-left">
          <th class="px-3 py-2 font-bold">{{ keyLabel }}</th>
          <th class="px-3 py-2 font-bold text-right">次數</th>
          <th class="px-3 py-2 font-bold text-right">輸入</th>
          <th class="px-3 py-2 font-bold text-right">輸出</th>
          <th class="px-3 py-2 font-bold text-right">合計</th>
          <th class="px-3 py-2 font-bold text-right">估計費用</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="r in rows" :key="r.key" class="border-t">
          <td class="px-3 py-2">{{ r.key || '—' }}</td>
          <td class="px-3 py-2 text-right tabular-nums">{{ fmt(r.calls) }}</td>
          <td class="px-3 py-2 text-right tabular-nums">{{ fmt(r.promptTokens) }}</td>
          <td class="px-3 py-2 text-right tabular-nums">{{ fmt(r.completionTokens) }}</td>
          <td class="px-3 py-2 text-right tabular-nums font-medium">{{ fmt(r.totalTokens) }}</td>
          <td class="px-3 py-2 text-right tabular-nums">{{ fmtUsd(r.costPartial && !r.cost ? null : r.cost) }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<script setup>
import { fmt, fmtUsd } from '@/utils/monitor.js'

// AI 用量頁：各功能 / 各使用者的 token 用量表
defineProps({
  rows: { type: Array, required: true },
  keyLabel: { type: String, required: true },
})
</script>
