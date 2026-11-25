<template>
  <div class="relative w-full" :style="{ height: `${height}px` }">
    <canvas ref="canvas" role="img" :aria-label="ariaLabel"></canvas>
  </div>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Chart,
  LineController,
  LineElement,
  PointElement,
  LinearScale,
  CategoryScale,
  Tooltip,
  Legend,
} from 'chart.js'

Chart.register(LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip, Legend)

/**
 * 簡單的折線圖。series: [{ label, data: number[], color }]，所有線共用同一個 Y 軸。
 */
const props = defineProps({
  labels: { type: Array, required: true },
  series: { type: Array, required: true },
  height: { type: Number, default: 280 },
  ariaLabel: { type: String, default: '折線圖' },
})

const canvas = ref(null)
let chart = null

const TEXT_SECONDARY = '#52514e'
const GRID = '#e8e7e3'

function datasets() {
  return props.series.map((s) => ({
    label: s.label,
    data: s.data,
    borderColor: s.color,
    backgroundColor: s.color,
    borderWidth: 2,
    tension: 0.25,
    pointRadius: props.labels.length > 60 ? 0 : 3,
    pointHoverRadius: 5,
    pointHitRadius: 8,
  }))
}

function build() {
  chart = new Chart(canvas.value, {
    type: 'line',
    data: { labels: props.labels, datasets: datasets() },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          display: props.series.length > 1,
          position: 'top',
          align: 'end',
          labels: { color: TEXT_SECONDARY, boxWidth: 12, boxHeight: 2, font: { size: 12 } },
        },
        tooltip: {
          backgroundColor: '#ffffff',
          titleColor: '#0b0b0b',
          bodyColor: TEXT_SECONDARY,
          borderColor: GRID,
          borderWidth: 1,
          padding: 10,
          callbacks: {
            label: (ctx) => ` ${ctx.dataset.label}：${Number(ctx.parsed.y).toLocaleString('zh-TW')}`,
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          border: { color: GRID },
          ticks: { color: TEXT_SECONDARY, maxRotation: 0, autoSkip: true, maxTicksLimit: 8, font: { size: 11 } },
        },
        y: {
          beginAtZero: true,
          grid: { color: GRID },
          border: { display: false },
          ticks: { color: TEXT_SECONDARY, precision: 0, font: { size: 11 } },
        },
      },
    },
  })
}

onMounted(build)

watch(
  () => [props.labels, props.series],
  () => {
    if (!chart) return
    chart.data.labels = props.labels
    chart.data.datasets = datasets()
    chart.update()
  },
  { deep: true },
)

onBeforeUnmount(() => {
  chart?.destroy()
  chart = null
})
</script>
