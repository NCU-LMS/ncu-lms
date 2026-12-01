<template>
  <p v-if="!entries.length" class="text-gray-500 text-sm">沒有紀錄。</p>
  <div v-else class="overflow-x-auto border rounded max-h-[480px] overflow-y-auto bg-white">
    <table class="w-full text-sm whitespace-nowrap">
      <thead class="sticky top-0">
        <tr class="bg-gray-100 text-gray-700 text-left">
          <th class="px-3 py-2 font-bold">時間</th>
          <th class="px-3 py-2 font-bold">狀態</th>
          <th class="px-3 py-2 font-bold">API</th>
          <th v-if="showActor" class="px-3 py-2 font-bold">帳號 / IP</th>
          <th class="px-3 py-2 font-bold text-right">耗時</th>
          <th class="px-3 py-2 font-bold">訊息</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(e, i) in entries" :key="i" class="border-t align-top">
          <td class="px-3 py-2 whitespace-nowrap text-gray-600 tabular-nums">{{ e.ts.slice(11) }}</td>
          <td class="px-3 py-2">
            <span class="inline-block px-1.5 py-0.5 rounded text-xs font-bold" :class="statusClass(e.status)">
              {{ e.status }}
            </span>
          </td>
          <td class="px-3 py-2">
            <div class="font-mono text-xs whitespace-normal break-all max-w-[480px]">{{ e.method }} {{ e.path }}</div>
            <div v-if="e.route && e.route !== e.path" class="text-xs text-gray-400 font-mono">{{ e.route }}</div>
            <div v-if="e.targetUser" class="text-xs text-gray-600">嘗試的帳號／信箱：{{ e.targetUser }}</div>
            <div v-if="e.audit" class="text-xs text-gray-500">管理員查看監控資料（稽核紀錄）</div>
          </td>
          <td v-if="showActor" class="px-3 py-2 text-xs">
            <div>{{ e.user || '未登入' }}</div>
            <div class="text-gray-500">{{ e.ip }}</div>
          </td>
          <td class="px-3 py-2 text-right tabular-nums text-gray-600">{{ fmt(e.ms) }} ms</td>
          <td class="px-3 py-2 text-xs whitespace-normal min-w-[220px]">
            <div v-if="e.message">{{ e.message }}</div>
            <div v-if="e.error" class="text-red-700 font-mono break-all">{{ e.error }}</div>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<script setup>
import { fmt, statusClass } from '@/utils/monitor.js'

// log 檔的請求明細（錯誤紀錄、異常用戶明細共用）
defineProps({
  entries: { type: Array, required: true },
  showActor: { type: Boolean, default: true },
})
</script>
