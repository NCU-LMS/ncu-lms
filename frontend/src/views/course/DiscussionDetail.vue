<template>
  <div class="max-w-4xl mx-auto p-4">
    <div class="bg-white p-6 rounded shadow-sm border mb-6">
      <div class="flex items-start justify-between gap-3">
        <h1 class="text-2xl font-bold text-gray-800 mb-2">{{ room.title }}</h1>
        <button
          v-if="isStaff && !editingRoom"
          type="button"
          class="text-sm font-bold text-[#337ab7] shrink-0"
          @click="startEditRoom"
        >
          修改主題
        </button>
      </div>
      <form v-if="editingRoom" class="space-y-3" @submit.prevent="saveRoom">
        <input v-model="roomDraft.title" class="w-full border rounded px-3 py-2" placeholder="主題名稱" />
        <textarea v-model="roomDraft.content" rows="4" class="w-full border rounded px-3 py-2" placeholder="內容" />
        <textarea v-model="roomDraft.ai_prompt" rows="3" class="w-full border rounded px-3 py-2" placeholder="AI Prompt" />
        <label class="block text-sm text-gray-600">
          更換 PDF（留空則保留原附件）
          <input type="file" accept=".pdf" class="mt-1 block w-full text-sm" @change="onRoomFile" />
        </label>
        <label v-if="room.file_path" class="flex items-center gap-2 text-sm text-red-600">
          <input v-model="roomDraft.clearFile" type="checkbox" />
          移除現有附件
        </label>
        <label class="flex items-start gap-2 text-xs text-gray-700">
          <input v-model="roomDraft.deidentifyClassmates" type="checkbox" class="mt-0.5" />
          <span>
            去識別化同課程同學姓名與學號（AI 上雲）
            <span class="block text-gray-500">開啟後，此討論主題觸發雲端 AI 回覆時，會一併匿名化本課程修課同學的姓名與學號。</span>
          </span>
        </label>
        <SensitiveFileToggle
          v-model="roomDraft.containsSensitiveData"
          name="discussion-edit-sensitive"
          label="此討論主題（含標題、內容與附件）是否包含敏感資料？"
        />
        <div class="flex gap-2">
          <button type="submit" class="px-4 py-2 bg-[#337ab7] text-white rounded font-bold" :disabled="savingRoom">
            {{ savingRoom ? '儲存中...' : '儲存' }}
          </button>
          <button type="button" class="px-4 py-2 border rounded" @click="editingRoom = false">取消</button>
        </div>
      </form>
      <p v-else class="text-gray-600 whitespace-pre-line">{{ room.content }}</p>

      <div v-if="room.file_path" class="mt-5 pt-4 border-t border-gray-100">
        <span class="text-sm font-bold text-gray-700 mr-3">附件：</span>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 text-sm font-bold text-[#337ab7] bg-blue-50 hover:bg-blue-100 px-3 py-1.5 rounded transition-colors disabled:opacity-60"
          :disabled="attachmentLoading"
          @click="onViewAttachment"
        >
          <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
          </svg>
          {{ attachmentLoading ? '載入中...' : '檢視 PDF 檔案' }}
        </button>
      </div>
    </div>

    <div class="mb-8">
      <textarea
        v-model="newPost"
        class="w-full p-3 border rounded-lg focus:ring-2 focus:ring-blue-500 outline-none disabled:bg-gray-100"
        rows="3"
        placeholder="發表你的看法..."
        :disabled="isSubmitting"
      ></textarea>
      <SensitiveFileToggle
        v-model="newPostContainsSensitive"
        :disabled="isSubmitting"
        name="discussion-post-sensitive"
        label="此則留言是否包含敏感資料？"
      />
      <div class="mt-2 flex items-center gap-4">
        <label
          v-if="aiAvailable"
          class="flex items-center gap-2 text-sm text-gray-700 select-none"
        >
          <input
            v-model="requestAi"
            type="checkbox"
            class="rounded border-gray-300 text-[#337ab7] focus:ring-[#337ab7]"
            :disabled="isSubmitting"
          />
          請 AI 回覆
        </label>
        <button
          @click="submitThread(null, newPost, requestAi, newPostContainsSensitive)"
          :disabled="isSubmitting"
          class="text-white px-6 py-2 rounded font-bold transition-colors"
          :class="{
            'bg-gray-400 cursor-not-allowed opacity-70': isSubmitting,
            'bg-[#337ab7] hover:bg-[#285e8e]': !isSubmitting,
          }"
        >
          {{ isSubmitting ? '發表中，請稍候...' : '發表留言' }}
        </button>
      </div>
    </div>

    <div class="relative">
      <div class="space-y-6" :class="{ 'pointer-events-none opacity-60': isSubmitting }">
        <div
          v-for="rootThread in threadTree"
          :key="rootThread.id"
          class="bg-gray-50 p-4 rounded-lg border"
        >
          <ThreadItem
            :node="rootThread"
            :is-submitting="isSubmitting"
            :ai-available="aiAvailable"
            :username="currentUser"
            :role="currentRole"
            @submit-reply="submitThread"
            @changed="fetchData"
          />
        </div>

        <div v-if="threadTree.length === 0" class="text-center text-gray-500 py-10">
          目前尚無留言，成為第一個發表看法的人吧！
        </div>
      </div>

      <div
        v-if="isSubmitting"
        class="absolute inset-0 bg-white/60 flex items-center justify-center z-10 rounded-lg"
      >
        <div class="flex flex-col items-center gap-2 bg-white border shadow-sm rounded-lg px-5 py-4">
          <svg class="animate-spin h-6 w-6 text-[#337ab7]" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
            <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"></path>
          </svg>
          <span class="text-sm text-gray-700 font-bold">發表中，請稍候...</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import api from '@/api/client.js'
import { openFileInNewTab } from '@/utils/files.js'
import { getRoleFromToken } from '@/utils/auth.js'
import ThreadItem from './DiscussionThread.vue'
import SensitiveFileToggle from '@/components/SensitiveFileToggle.vue'

const route = useRoute()
const roomId = route.params.discussionId

const room = ref({})
const allThreads = ref([])
const newPost = ref('')
const newPostContainsSensitive = ref(null)
const requestAi = ref(false)
const isSubmitting = ref(false)
const attachmentLoading = ref(false)
const currentUser = ref(localStorage.getItem('user') || '')
const currentRole = ref(getRoleFromToken() || '')
const isStaff = computed(() => ['teacher', 'ta'].includes(currentRole.value))
const editingRoom = ref(false)
const savingRoom = ref(false)
const roomDraft = ref({
  title: '',
  content: '',
  ai_prompt: '',
  file: null,
  clearFile: false,
  containsSensitiveData: null,
  deidentifyClassmates: false,
})

const startEditRoom = () => {
  const existingSensitive =
    room.value.contains_sensitive_data != null
      ? Boolean(room.value.contains_sensitive_data)
      : room.value.file_contains_sensitive_data != null
        ? Boolean(room.value.file_contains_sensitive_data)
        : null
  roomDraft.value = {
    title: room.value.title || '',
    content: room.value.content || '',
    ai_prompt: room.value.ai_prompt || '',
    file: null,
    clearFile: false,
    containsSensitiveData: existingSensitive,
    deidentifyClassmates: Boolean(room.value.deidentify_classmates),
  }
  editingRoom.value = true
}

const onRoomFile = (event) => {
  const file = event.target.files?.[0] || null
  if (file && file.type !== 'application/pdf') {
    alert('請上傳 PDF')
    event.target.value = ''
    roomDraft.value.file = null
    return
  }
  roomDraft.value.file = file
  if (file) {
    roomDraft.value.containsSensitiveData = null
  }
}

const saveRoom = async () => {
  if (!roomDraft.value.title.trim()) {
    alert('請填寫標題')
    return
  }
  if (roomDraft.value.containsSensitiveData === null) {
    alert('請先選擇此討論主題（含標題、內容與附件）是否包含敏感資料（是或否）')
    return
  }
  savingRoom.value = true
  try {
    const formData = new FormData()
    formData.append('title', roomDraft.value.title.trim())
    formData.append('content', roomDraft.value.content || '')
    formData.append('ai_prompt', roomDraft.value.ai_prompt || '')
    if (roomDraft.value.clearFile) formData.append('clearFile', 'true')
    if (roomDraft.value.file) formData.append('file', roomDraft.value.file)
    formData.append('containsSensitiveData', String(Boolean(roomDraft.value.containsSensitiveData)))
    formData.append('deidentifyClassmates', String(Boolean(roomDraft.value.deidentifyClassmates)))
    await api.put(`/api/discussions/${roomId}`, formData)
    editingRoom.value = false
    await fetchData()
  } catch (error) {
    alert(error.response?.data?.message || '修改失敗')
  } finally {
    savingRoom.value = false
  }
}

const aiAvailable = computed(() => Boolean(room.value?.ai_prompt?.trim()))

const onViewAttachment = () => {
  if (!room.value.file_path) return
  attachmentLoading.value = true
  try {
    openFileInNewTab(room.value.file_path)
  } finally {
    attachmentLoading.value = false
  }
}

// 核心邏輯：將扁平陣列轉化為無限層級的樹狀結構 (Tree)
const threadTree = computed(() => {
  const map = new Map()
  const roots = []

  // 1. 初始化 map，並為每個節點加上一個空的 children 陣列
  allThreads.value.forEach(t => {
    map.set(t.id, { ...t, children: [] })
  })

  // 2. 建立父子關聯
  allThreads.value.forEach(t => {
    if (t.parent_thread_id) {
      // 如果有 parent_thread_id，就把它塞進父節點的 children 陣列中
      const parent = map.get(t.parent_thread_id)
      if (parent) {
        parent.children.push(map.get(t.id))
      }
    } else {
      // 沒有 parent_thread_id 的就是最頂層的留言
      roots.push(map.get(t.id))
    }
  })

  return roots
})

const fetchData = async () => {
  try {
    const res = await api.get(`/api/discussions/${roomId}/threads`)
    room.value = res.data.room
    allThreads.value = res.data.threads
  } catch (error) {
    console.error('讀取討論區失敗', error)
  }
}

// 統一處理發送 API 的邏輯 (不論是主留言還是幾層下的子留言，都透過這個 function)
const submitThread = async (parentId, contentText, wantAi = false, containsSensitiveData = null) => {
  if (!contentText || !contentText.trim()) return
  if (containsSensitiveData === null) {
    alert('請先選擇此則留言是否包含敏感資料（是或否）')
    return
  }
  isSubmitting.value = true

  try {
    await api.post(`/api/discussions/${roomId}/threads`, {
      content: contentText.trim(),
      parent_thread_id: parentId,
      request_ai: Boolean(wantAi) && aiAvailable.value,
      containsSensitiveData: Boolean(containsSensitiveData),
    })

    // 如果是全新的主留言，清空主輸入框 (子留言框會在 ThreadItem 內自行清空)
    if (!parentId) {
      newPost.value = ''
      newPostContainsSensitive.value = null
      requestAi.value = false
    }

    await fetchData()
  } catch (error) {
    console.error('發表留言失敗', error)
    alert('發表失敗，請稍後再試！')
  } finally {
    isSubmitting.value = false
  }
}

onMounted(fetchData)
</script>
