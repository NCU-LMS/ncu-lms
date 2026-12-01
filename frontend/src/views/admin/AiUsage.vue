<template>
  <div class="flex flex-col gap-6 mt-6 px-4 pb-10">
    <!-- 查詢區間 -->
    <div class="bg-white p-6 border">
      <h3 class="text-sm font-bold border-b border-dashed pb-2 mb-4">AI Token 用量</h3>
      <div class="flex flex-wrap items-end gap-3 text-sm">
        <div class="flex flex-wrap gap-2">
          <button
            v-for="p in PRESETS"
            :key="p.days"
            type="button"
            class="px-3 py-1.5 border rounded transition-colors"
            :class="preset === p.days ? 'bg-[#337ab7] text-white border-[#337ab7]' : 'bg-white hover:bg-gray-50'"
            @click="applyPreset(p.days)"
          >
            {{ p.label }}
          </button>
        </div>
        <label class="flex flex-col gap-1">
          <span class="text-gray-600">開始</span>
          <input v-model="range.from" type="datetime-local" :class="inputClass" @change="preset = null" />
        </label>
        <label class="flex flex-col gap-1">
          <span class="text-gray-600">結束</span>
          <input v-model="range.to" type="datetime-local" :class="inputClass" @change="preset = null" />
        </label>
        <button
          type="button"
          class="bg-[#337ab7] text-white px-5 py-2 rounded hover:bg-[#285e8e] transition-colors disabled:opacity-60"
          :disabled="loading"
          @click="load"
        >
          查詢
        </button>
      </div>
      <p class="text-xs text-gray-500 mt-3">
        只統計本系統送出的 OpenAI 呼叫（每次回應附帶的 usage）。費用依 backend/src/config/monitorRules.js
        的單價估算，實際金額以 OpenAI 帳單為準。
      </p>
      <p v-if="error" class="text-red-600 text-sm mt-2">{{ error }}</p>
    </div>

    <!-- 總覽數字 -->
    <div class="grid grid-cols-2 md:grid-cols-5 gap-4">
      <div v-for="tile in tiles" :key="tile.label" class="bg-white border p-4">
        <div class="text-xs text-gray-500">{{ tile.label }}</div>
        <div class="text-2xl font-bold mt-1 tabular-nums text-gray-800">{{ tile.value }}</div>
        <div v-if="tile.sub" class="text-xs text-gray-500 mt-0.5">{{ tile.sub }}</div>
      </div>
    </div>

    <!-- 每日用量 -->
    <div class="bg-white p-6 border">
      <h3 class="text-sm font-bold border-b border-dashed pb-2 mb-4">每日 token 用量</h3>
      <LineChart
        :labels="data.daily.map((d) => d.date.slice(5))"
        :series="chartSeries"
        :height="280"
        aria-label="每日輸入與輸出 token 數折線圖"
      />
    </div>

    <!-- 上下排列：並排時欄位太窄，右側的合計、估計費用會被切掉 -->
    <div class="flex flex-col gap-6">
      <!-- 各功能 -->
      <div class="bg-white p-6 border">
        <h3 class="text-sm font-bold border-b border-dashed pb-2 mb-4">各功能用量</h3>
        <AiUsageTable :rows="data.byFeature" key-label="功能" />
      </div>
      <!-- 各使用者 -->
      <div class="bg-white p-6 border">
        <h3 class="text-sm font-bold border-b border-dashed pb-2 mb-4">
          使用者用量排行 <span class="font-normal text-gray-500">（前 50 名）</span>
        </h3>
        <AiUsageTable :rows="data.byUser" key-label="帳號" />
      </div>
    </div>

    <!-- 最近的呼叫 -->
    <div class="bg-white p-6 border">
      <h3 class="text-sm font-bold border-b border-dashed pb-2 mb-4">
        每次呼叫明細 <span class="font-normal text-gray-500">（期間內最新 100 筆）</span>
      </h3>
      <p v-if="data.recent.length === 0" class="text-gray-500 text-sm">這段期間沒有 AI 呼叫。</p>
      <div v-else class="overflow-x-auto border rounded max-h-[520px] overflow-y-auto">
        <table class="w-full text-sm whitespace-nowrap">
          <thead class="sticky top-0">
            <tr class="bg-gray-100 text-gray-700 text-left">
              <th class="px-3 py-2 font-bold">時間</th>
              <th class="px-3 py-2 font-bold">功能</th>
              <th class="px-3 py-2 font-bold">帳號</th>
              <th class="px-3 py-2 font-bold">模型</th>
              <th class="px-3 py-2 font-bold text-right">輸入</th>
              <th class="px-3 py-2 font-bold text-right">輸出</th>
              <th class="px-3 py-2 font-bold text-right">合計</th>
              <th class="px-3 py-2 font-bold text-right">估計費用</th>
              <th class="px-3 py-2 font-bold text-right">耗時</th>
              <th class="px-3 py-2 font-bold">狀態</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(r, i) in data.recent" :key="i" class="border-t align-top">
              <td class="px-3 py-2 whitespace-nowrap text-gray-600 tabular-nums">{{ r.ts.slice(5) }}</td>
              <td class="px-3 py-2">{{ r.feature }}</td>
              <td class="px-3 py-2">
                {{ r.username || '—' }}
                <span v-if="r.role" class="text-xs text-gray-500">（{{ roleLabel(r.role) }}）</span>
              </td>
              <td class="px-3 py-2 text-xs text-gray-600">{{ r.model }}</td>
              <td class="px-3 py-2 text-right tabular-nums">
                {{ fmt(r.promptTokens) }}
                <div v-if="r.cachedTokens" class="text-xs text-gray-500">快取 {{ fmt(r.cachedTokens) }}</div>
              </td>
              <td class="px-3 py-2 text-right tabular-nums">{{ fmt(r.completionTokens) }}</td>
              <td class="px-3 py-2 text-right tabular-nums font-medium">{{ fmt(r.totalTokens) }}</td>
              <td class="px-3 py-2 text-right tabular-nums">{{ fmtUsd(r.cost) }}</td>
              <td class="px-3 py-2 text-right tabular-nums text-gray-600">{{ (r.durationMs / 1000).toFixed(1) }} 秒</td>
              <td class="px-3 py-2 text-xs whitespace-normal min-w-[180px]">
                <span v-if="r.success" class="text-gray-600">成功</span>
                <span v-else class="text-red-700" :title="r.errorMessage">⚠ 失敗：{{ r.errorMessage }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import api from '@/api/client.js'
import LineChart from '@/components/admin/LineChart.vue'
import AiUsageTable from '@/components/admin/AiUsageTable.vue'
import { fmt, fmtUsd, lastHours, roleLabel } from '@/utils/monitor.js'

const inputClass =
  'bg-white border border-gray-300 rounded px-2.5 py-1.5 text-sm text-gray-800 focus:outline-none focus:border-blue-400'

const PRESETS = [
  { days: 1, label: '近 24 小時' },
  { days: 7, label: '近 7 天' },
  { days: 30, label: '近 30 天' },
  { days: 90, label: '近 90 天' },
]

const COLOR_INPUT = '#2a78d6'
const COLOR_OUTPUT = '#eb6834'

const preset = ref(30)
const range = ref(lastHours(24 * 30))
const loading = ref(false)
const error = ref('')
const data = ref({ totals: {}, daily: [], byFeature: [], byUser: [], recent: [] })

const tiles = computed(() => {
  const t = data.value.totals || {}
  return [
    { label: '呼叫次數', value: fmt(t.calls), sub: t.failed ? `其中失敗 ${fmt(t.failed)} 次` : '' },
    { label: '總 token', value: fmt(t.totalTokens) },
    { label: '輸入 token', value: fmt(t.promptTokens), sub: t.cachedTokens ? `快取 ${fmt(t.cachedTokens)}` : '' },
    { label: '輸出 token', value: fmt(t.completionTokens) },
    { label: '估計費用（USD）', value: fmtUsd(t.cost || 0), sub: t.costPartial ? '有模型查不到單價，未計入' : '' },
  ]
})

const chartSeries = computed(() => [
  { label: '輸入 token', data: data.value.daily.map((d) => d.promptTokens), color: COLOR_INPUT },
  { label: '輸出 token', data: data.value.daily.map((d) => d.completionTokens), color: COLOR_OUTPUT },
])

async function load() {
  if (preset.value) range.value = lastHours(preset.value * 24)
  loading.value = true
  error.value = ''
  try {
    const res = await api.get('/api/admin/monitor/ai-usage', { params: range.value })
    data.value = res.data
  } catch (err) {
    error.value = err.response?.data?.message || '讀取 AI 用量失敗'
  } finally {
    loading.value = false
  }
}

function applyPreset(days) {
  preset.value = days
  load()
}

onMounted(load)

</script>
