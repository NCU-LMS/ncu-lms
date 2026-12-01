<template>
  <div class="flex flex-col gap-6 mt-6 px-4 pb-10">
    <!-- 查詢區間 -->
    <div class="bg-white p-6 border">
      <h3 class="text-sm font-bold border-b border-dashed pb-2 mb-4">API 監控</h3>
      <div class="flex flex-wrap items-end gap-3 text-sm">
        <div class="flex flex-wrap gap-2">
          <button
            v-for="p in PRESETS"
            :key="p.hours"
            type="button"
            class="px-3 py-1.5 border rounded transition-colors"
            :class="preset === p.hours ? 'bg-[#337ab7] text-white border-[#337ab7]' : 'bg-white hover:bg-gray-50'"
            @click="applyPreset(p.hours)"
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
          @click="loadAll()"
        >
          查詢
        </button>
        <label class="flex items-center gap-2 text-gray-600 ml-auto">
          <input v-model="autoRefresh" type="checkbox" />
          每 30 秒自動更新
        </label>
      </div>
      <p v-if="error" class="text-red-600 text-sm mt-3">{{ error }}</p>
    </div>

    <!-- 總覽數字 -->
    <div class="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
      <div v-for="tile in tiles" :key="tile.label" class="bg-white border p-4">
        <div class="text-xs text-gray-500">{{ tile.label }}</div>
        <div class="text-2xl font-bold mt-1 tabular-nums" :class="tile.alert ? 'text-red-700' : 'text-gray-800'">
          {{ tile.value }}
        </div>
        <div v-if="tile.sub" class="text-xs mt-0.5" :class="tile.alert ? 'text-red-700' : 'text-gray-500'">
          {{ tile.sub }}
        </div>
      </div>
    </div>

    <!-- 折線圖 -->
    <div class="bg-white p-6 border">
      <div class="flex flex-wrap items-center gap-3 border-b border-dashed pb-2 mb-4">
        <h3 class="text-sm font-bold">各時段 API 呼叫量</h3>
        <div class="flex flex-wrap items-center gap-2 ml-auto text-sm">
          <select v-model="chartApi" :class="selectClass" @change="loadTimeline">
            <option value="">全部 API</option>
            <optgroup label="重點監控">
              <option v-for="r in rules.watched" :key="`${r.method} ${r.route}`" :value="`${r.method} ${r.route}`">
                {{ r.label }}
              </option>
            </optgroup>
            <optgroup label="期間內有呼叫的 API">
              <option v-for="r in overview.routes" :key="`${r.method} ${r.route}`" :value="`${r.method} ${r.route}`">
                {{ r.method }} {{ r.route }}
              </option>
            </optgroup>
          </select>
          <select v-model.number="chartInterval" :class="selectClass" @change="loadTimeline">
            <option v-for="i in INTERVALS" :key="i.value" :value="i.value">{{ i.label }}</option>
          </select>
        </div>
      </div>
      <p v-if="timeline.interval && timeline.interval !== chartInterval" class="text-xs text-gray-500 mb-2">
        區間較長，已自動改為每 {{ intervalLabel(timeline.interval) }} 一點。
      </p>
      <LineChart
        :labels="chartLabels"
        :series="chartSeries"
        :height="300"
        aria-label="各時段 API 呼叫數與錯誤數折線圖"
      />
    </div>

    <!-- 異常用戶 -->
    <div class="bg-white p-6 border">
      <h3 class="text-sm font-bold border-b border-dashed pb-2 mb-4">
        異常用戶
        <span class="font-normal text-gray-500">（每分鐘超過門檻；沒登入的請求以 IP 計）</span>
      </h3>
      <p v-if="anomalies.length === 0" class="text-gray-500 text-sm">這段期間沒有超過門檻的用戶。</p>
      <div v-else class="overflow-x-auto border rounded">
        <table class="w-full text-sm">
          <thead>
            <tr class="bg-gray-100 text-gray-700 text-left whitespace-nowrap">
              <th class="px-3 py-2 font-bold">帳號 / IP</th>
              <th class="px-3 py-2 font-bold">身分</th>
              <th class="px-3 py-2 font-bold">觸發規則</th>
              <th class="px-3 py-2 font-bold text-right">期間呼叫數</th>
              <th class="px-3 py-2 font-bold text-right">每分鐘峰值</th>
              <th class="px-3 py-2 font-bold text-right">錯誤數</th>
              <th class="px-3 py-2 font-bold">最常呼叫</th>
              <th class="px-3 py-2 font-bold">最後活動</th>
              <th class="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            <template v-for="item in anomalies" :key="item.actor">
              <tr class="border-t align-top hover:bg-gray-50">
                <td class="px-3 py-2.5">
                  <div class="font-medium">{{ actorLabel(item.actor) }}</div>
                  <div v-if="item.username" class="text-xs text-gray-500 whitespace-normal max-w-[320px]">
                    {{ item.ips.join('、') }}
                    <span v-if="item.ipCount > item.ips.length">…等共 {{ fmt(item.ipCount) }} 個 IP</span>
                  </div>
                  <div v-else class="text-xs text-gray-500">未登入</div>
                </td>
                <td class="px-3 py-2.5 whitespace-nowrap">{{ roleLabel(item.role) }}</td>
                <td class="px-3 py-2.5">
                  <div v-for="v in item.violations" :key="v.rule" class="mb-1.5 last:mb-0 min-w-[220px]">
                    <span class="inline-block px-2 py-0.5 rounded bg-red-50 text-red-700 text-xs font-medium whitespace-nowrap">
                      ⚠ {{ v.rule }}
                    </span>
                    <div v-if="v.kind === 'event'" class="text-xs text-gray-600 mt-0.5 whitespace-nowrap">
                      共 {{ fmt(v.total) }} 次，最近一次 {{ v.lastAt }}
                    </div>
                    <div v-else class="text-xs text-gray-600 mt-0.5 whitespace-nowrap">
                      峰值 {{ fmt(v.peak) }}／分（門檻 {{ v.threshold }}），超標 {{ v.minutes }} 分鐘
                    </div>
                  </div>
                </td>
                <td class="px-3 py-2.5 text-right tabular-nums">{{ fmt(item.calls) }}</td>
                <td class="px-3 py-2.5 text-right tabular-nums">{{ fmt(item.peakPerMinute) }}</td>
                <td class="px-3 py-2.5 text-right tabular-nums">{{ fmt(item.errors) }}</td>
                <td class="px-3 py-2.5 text-xs text-gray-600">
                  <div v-for="r in item.topRoutes" :key="`${r.method} ${r.route}`" class="whitespace-nowrap">
                    {{ r.method }} {{ r.route }} <span class="text-gray-400">×{{ fmt(r.calls) }}</span>
                  </div>
                </td>
                <td class="px-3 py-2.5 whitespace-nowrap text-gray-600">{{ item.lastSeen }}</td>
                <td class="px-3 py-2.5 text-right">
                  <button
                    type="button"
                    class="text-[#337ab7] hover:underline font-bold whitespace-nowrap"
                    @click="toggleDetail(item)"
                  >
                    {{ detail.actor === item.actor ? '收合' : '明細' }}
                  </button>
                </td>
              </tr>
              <tr v-if="detail.actor === item.actor" class="border-t bg-gray-50">
                <td colspan="9" class="px-3 py-3">
                  <div class="flex items-center gap-3 mb-2 text-sm">
                    <span class="text-gray-600">日期</span>
                    <input v-model="detail.date" type="date" :class="inputClass" @change="loadDetail" />
                    <span class="text-gray-500 text-xs">
                      當天共 {{ fmt(detail.matched) }} 筆{{ detail.matched > detail.entries.length ? `，顯示最新 ${detail.entries.length} 筆` : '' }}
                    </span>
                  </div>
                  <p v-if="detail.loading" class="text-gray-500 text-sm">讀取中…</p>
                  <ApiLogTable v-else :entries="detail.entries" :show-actor="false" />
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
    </div>

    <!-- 錯誤紀錄 -->
    <div class="bg-white p-6 border">
      <div class="flex flex-wrap items-center gap-3 border-b border-dashed pb-2 mb-4">
        <h3 class="text-sm font-bold">錯誤紀錄</h3>
        <div class="flex items-center gap-2 ml-auto text-sm">
          <input v-model="errorsQuery.date" type="date" :class="inputClass" @change="loadErrors" />
          <select v-model="errorsQuery.level" :class="selectClass" @change="loadErrors">
            <option value="all">全部錯誤（4xx、5xx）</option>
            <option value="5xx">只看伺服器錯誤（5xx）</option>
          </select>
        </div>
      </div>
      <p class="text-xs text-gray-500 mb-2">
        當天共 {{ fmt(errorsData.matched) }} 筆{{ errorsData.matched > errorsData.entries.length ? `，顯示最新 ${errorsData.entries.length} 筆` : '' }}
      </p>
      <ApiLogTable :entries="errorsData.entries" :show-actor="true" />
    </div>

    <!-- 各 API 呼叫量 -->
    <div class="bg-white p-6 border">
      <h3 class="text-sm font-bold border-b border-dashed pb-2 mb-4">
        各 API 呼叫量 <span class="font-normal text-gray-500">（點一下可在上方折線圖只看這支）</span>
      </h3>
      <p v-if="overview.routes.length === 0" class="text-gray-500 text-sm">這段期間沒有 API 呼叫。</p>
      <div v-else class="overflow-x-auto border rounded">
        <table class="w-full text-sm">
          <thead>
            <tr class="bg-gray-100 text-gray-700 text-left whitespace-nowrap">
              <th class="px-3 py-2 font-bold">API</th>
              <th class="px-3 py-2 font-bold text-right">呼叫數</th>
              <th class="px-3 py-2 font-bold text-right">錯誤數</th>
              <th class="px-3 py-2 font-bold text-right">5xx</th>
              <th class="px-3 py-2 font-bold text-right">平均耗時</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="r in overview.routes"
              :key="`${r.method} ${r.route}`"
              class="border-t hover:bg-gray-50 cursor-pointer"
              @click="focusRoute(r)"
            >
              <td class="px-3 py-2">
                <span class="font-mono text-xs">{{ r.method }} {{ r.route }}</span>
                <span v-if="r.label" class="ml-2 text-xs px-1.5 py-0.5 rounded bg-blue-50 text-[#285e8e]">
                  重點：{{ r.label }}
                </span>
              </td>
              <td class="px-3 py-2 text-right tabular-nums">{{ fmt(r.calls) }}</td>
              <td class="px-3 py-2 text-right tabular-nums">{{ fmt(r.errors) }}</td>
              <td class="px-3 py-2 text-right tabular-nums" :class="r.serverErrors ? 'text-red-700 font-bold' : ''">
                {{ fmt(r.serverErrors) }}
              </td>
              <td class="px-3 py-2 text-right tabular-nums">{{ fmt(r.avgMs) }} ms</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- 門檻設定 -->
    <details class="bg-white p-6 border text-sm">
      <summary class="font-bold cursor-pointer">目前的異常門檻（寫在 backend/src/config/monitorRules.js）</summary>
      <p class="text-xs text-gray-500 mt-3">
        「最後一次呼叫」一直顯示「從未出現」的規則，可能是路由改名了，請確認規則的 route 是否正確。
      </p>
      <div class="mt-4 flex flex-col gap-6">
        <table class="w-full">
          <thead>
            <tr class="text-left text-gray-600 border-b whitespace-nowrap">
              <th class="py-1.5">重點 API</th>
              <th class="py-1.5 text-right">每分鐘上限</th>
              <th class="py-1.5 text-right">最後一次呼叫</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in rules.watched" :key="`${r.method} ${r.route}`" class="border-b last:border-0">
              <td class="py-1.5">
                {{ r.label }}
                <div class="text-xs text-gray-500 font-mono">{{ r.method }} {{ r.route }}</div>
              </td>
              <td class="py-1.5 text-right tabular-nums align-top">
                {{ r.perMinute }}
                <div v-if="r.alertOnSuccess" class="text-xs text-gray-500 whitespace-nowrap">且每次成功都列出</div>
              </td>
              <td class="py-1.5 text-right text-xs align-top whitespace-nowrap">
                <span v-if="r.lastSeen" class="text-gray-600">{{ r.lastSeen }}</span>
                <span v-else class="text-amber-800" title="一直沒出現的話，可能是路由改名了，規則的 route 要跟著改">
                  從未出現
                </span>
              </td>
            </tr>
          </tbody>
        </table>
        <table class="w-full max-w-md">
          <thead>
            <tr class="text-left text-gray-600 border-b whitespace-nowrap">
              <th class="py-1.5">通用門檻（所有 API）</th>
              <th class="py-1.5 text-right">每分鐘上限</th>
            </tr>
          </thead>
          <tbody>
            <tr class="border-b">
              <td class="py-1.5">呼叫數</td>
              <td class="py-1.5 text-right tabular-nums">{{ rules.global.callsPerMinute }}</td>
            </tr>
            <tr class="border-b">
              <td class="py-1.5">驗證失敗（401 / 403）</td>
              <td class="py-1.5 text-right tabular-nums">{{ rules.global.authFailsPerMinute }}</td>
            </tr>
            <tr>
              <td class="py-1.5">伺服器錯誤（5xx）</td>
              <td class="py-1.5 text-right tabular-nums">{{ rules.global.serverErrorsPerMinute }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </details>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import api from '@/api/client.js'
import LineChart from '@/components/admin/LineChart.vue'
import ApiLogTable from '@/components/admin/ApiLogTable.vue'
import { actorLabel, fmt, fmtBytes, lastHours, roleLabel, toInputValue } from '@/utils/monitor.js'

const inputClass =
  'bg-white border border-gray-300 rounded px-2.5 py-1.5 text-sm text-gray-800 focus:outline-none focus:border-blue-400'
const selectClass = inputClass

const PRESETS = [
  { hours: 1, label: '近 1 小時' },
  { hours: 24, label: '近 24 小時' },
  { hours: 24 * 7, label: '近 7 天' },
  { hours: 24 * 30, label: '近 30 天' },
]
const INTERVALS = [
  { value: 1, label: '每 1 分鐘' },
  { value: 5, label: '每 5 分鐘' },
  { value: 15, label: '每 15 分鐘' },
  { value: 60, label: '每 1 小時' },
  { value: 1440, label: '每 1 天' },
]
const intervalLabel = (v) => (v >= 1440 ? '1 天' : v >= 60 ? `${v / 60} 小時` : `${v} 分鐘`)

// 預設間隔跟著區間長度走
const DEFAULT_INTERVAL = { 1: 1, 24: 15, 168: 60, 720: 1440 }

const COLOR_CALLS = '#2a78d6'
const COLOR_ERRORS = '#eb6834'

const preset = ref(24)
const range = ref(lastHours(24))
const loading = ref(false)
const error = ref('')
const autoRefresh = ref(false)

const rules = ref({ watched: [], global: {} })
const overview = ref({ totals: {}, routes: [] })
const timeline = ref({ interval: null, points: [] })
const anomalies = ref([])
const chartApi = ref('')
const chartInterval = ref(15)

const today = () => toInputValue(new Date()).slice(0, 10)
const errorsQuery = ref({ date: today(), level: 'all' })
const errorsData = ref({ matched: 0, entries: [] })

const detail = ref({ actor: null, date: '', loading: false, matched: 0, entries: [] })

const rangeParams = () => ({ from: range.value.from, to: range.value.to })

const tiles = computed(() => {
  const t = overview.value.totals || {}
  return [
    { label: '總呼叫數', value: fmt(t.calls) },
    { label: '錯誤（4xx、5xx）', value: fmt(t.errors) },
    { label: '伺服器錯誤（5xx）', value: fmt(t.serverErrors), alert: t.serverErrors > 0 },
    { label: '呼叫者（帳號 / IP）', value: fmt(t.actors) },
    { label: '異常用戶', value: fmt(anomalies.value.length), alert: anomalies.value.length > 0 },
    storageTile(overview.value.storage),
  ]
})

// log 永久保留：剩不到 LOW_DISK_BYTES、寫入出錯或塞車丟過紀錄就標紅（數字是這次後端啟動以來）
const LOW_DISK_BYTES = 5 * 1024 ** 3

function storageSub(s) {
  if (s.writeErrorsSinceStart > 0) {
    return `寫入失敗 ${fmt(s.writeErrorsSinceStart)} 次，已丟棄 ${fmt(s.droppedSinceStart)} 筆紀錄`
  }
  if (s.droppedSinceStart > 0) return `寫入塞車，已丟棄 ${fmt(s.droppedSinceStart)} 筆紀錄`
  return `log 共 ${fmtBytes(s.logBytes)}（${fmt(s.logFiles)} 個檔）`
}

function storageTile(s) {
  if (!s) return { label: 'Log 所在硬碟剩餘', value: '—' }
  const low = s.freeBytes != null && s.freeBytes < LOW_DISK_BYTES
  return {
    label: 'Log 所在硬碟剩餘',
    value: fmtBytes(s.freeBytes),
    sub: storageSub(s),
    alert: s.writeErrorsSinceStart > 0 || s.droppedSinceStart > 0 || low,
  }
}

const chartLabels = computed(() =>
  timeline.value.points.map((p) => (timeline.value.interval >= 1440 ? p.t.slice(5, 10) : p.t.slice(5))),
)
const chartSeries = computed(() => [
  { label: '呼叫數', data: timeline.value.points.map((p) => p.calls), color: COLOR_CALLS },
  { label: '錯誤數', data: timeline.value.points.map((p) => p.errors), color: COLOR_ERRORS },
])

function apiError(err, fallback) {
  return err.response?.data?.message || fallback
}

async function loadTimeline() {
  try {
    const { data } = await api.get('/api/admin/monitor/timeline', {
      params: { ...rangeParams(), interval: chartInterval.value, api: chartApi.value || undefined },
    })
    timeline.value = data
  } catch (err) {
    error.value = apiError(err, '讀取折線圖資料失敗')
  }
}

async function loadErrors() {
  try {
    const { data } = await api.get('/api/admin/monitor/errors', { params: errorsQuery.value })
    errorsData.value = data
  } catch (err) {
    error.value = apiError(err, '讀取錯誤紀錄失敗')
  }
}

/**
 * withErrors：錯誤紀錄要掃描當天整個 log 檔，被攻擊時檔案最大、最吃資源，
 * 所以自動更新不重讀，只有按「查詢」、換日期或層級時才讀。
 */
async function loadAll(withErrors = true) {
  if (preset.value) range.value = lastHours(preset.value)
  loading.value = true
  error.value = ''
  try {
    const params = rangeParams()
    const [ov, an] = await Promise.all([
      api.get('/api/admin/monitor/overview', { params }),
      api.get('/api/admin/monitor/anomalies', { params }),
      loadTimeline(),
      withErrors ? loadErrors() : null,
    ])
    overview.value = ov.data
    anomalies.value = an.data.items
  } catch (err) {
    error.value = apiError(err, '讀取監控資料失敗')
  } finally {
    loading.value = false
  }
}

function applyPreset(hours) {
  preset.value = hours
  chartInterval.value = DEFAULT_INTERVAL[hours] || 60
  loadAll()
}

function focusRoute(r) {
  chartApi.value = `${r.method} ${r.route}`
  loadTimeline()
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

async function loadDetail() {
  detail.value.loading = true
  try {
    const { data } = await api.get('/api/admin/monitor/actor-logs', {
      params: { actor: detail.value.actor, date: detail.value.date },
    })
    detail.value.entries = data.entries
    detail.value.matched = data.matched
  } catch (err) {
    detail.value.entries = []
    detail.value.matched = 0
    error.value = apiError(err, '讀取明細失敗')
  } finally {
    detail.value.loading = false
  }
}

function toggleDetail(item) {
  if (detail.value.actor === item.actor) {
    detail.value = { actor: null, date: '', loading: false, matched: 0, entries: [] }
    return
  }
  detail.value = {
    actor: item.actor,
    date: (item.lastSeen || today()).slice(0, 10),
    loading: true,
    matched: 0,
    entries: [],
  }
  loadDetail()
}

let timer = null
watch(autoRefresh, (on) => {
  clearInterval(timer)
  timer = on ? setInterval(() => loadAll(false), 30 * 1000) : null
})

onMounted(async () => {
  try {
    const { data } = await api.get('/api/admin/monitor/rules')
    rules.value = data
  } catch {
    // 門檻只是顯示用，讀不到不影響其他區塊
  }
  loadAll()
})

onBeforeUnmount(() => clearInterval(timer))

</script>
