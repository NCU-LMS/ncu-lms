<template>
  <div>
    <div class="flex items-center justify-between mb-4">
      <h2 class="text-lg font-bold text-gray-800 border-l-4 border-[#337ab7] pl-3">
        討論區
      </h2>
    </div>

    <button
      @click="showAddModal = true"
      class="bg-[#337ab7] text-white px-4 py-1.5 rounded text-sm font-bold tracking-wide hover:bg-[#285e8e] shadow-sm transition-colors flex items-center gap-1 mb-4"
    >
      ＋ 新增討論主題
    </button>

    <div class="bg-white border rounded shadow-sm overflow-hidden">
      <div class="flex bg-gray-100 text-sm font-bold text-gray-700 p-3 border-b">
        <div class="flex-1">主題標題</div>
        <div class="w-32 text-center">發布者</div>
        <div class="w-32 text-center">發布日期</div>
      </div>

      <ul class="divide-y divide-gray-200">
        <li 
          v-for="item in discussions" 
          :key="item.id" 
          class="flex p-3 hover:bg-blue-50 cursor-pointer transition-colors items-center text-[15px]"
          @click="goToDetail(item.id)"
        >
          <div class="flex-1 text-[#337ab7] hover:underline truncate pr-4">
            {{ item.title }}
          </div>
          <div class="w-32 text-center text-gray-600 text-sm">{{ item.author || '未知' }}</div>
          <div class="w-32 text-center text-gray-500 text-sm">{{ formatDate(item.date) }}</div>

          <button
            v-if="['teacher', 'ta'].includes(user.role)"
            @click.stop="deleteDiscussion(item.id)"
            class="ml-2 text-red-500 hover:text-red-700 text-sm"
          >
            刪除
          </button>
        </li>
      </ul>

      <div v-if="discussions.length === 0" class="p-10 text-center text-gray-500">
        目前尚無討論資料
      </div>
    </div>

    <div v-if="showAddModal" class="fixed inset-0 bg-black bg-opacity-40 flex items-center justify-center p-4 z-50">
        <div class="bg-white rounded shadow-lg w-full max-w-[480px] max-h-[90vh] flex flex-col text-sm" @click.stop>
            <div class="px-6 pt-5 pb-3 border-b shrink-0">
              <h3 class="font-bold text-lg text-gray-800">新增討論主題</h3>
            </div>

            <div class="px-6 py-4 overflow-y-auto flex-1">
              <div class="mb-4">
              <label class="block text-gray-700 font-bold mb-1">主題名稱</label>
              <input
                  v-model="newDiscussion.title"
                  placeholder="例如：第一週課程內容提問"
                  class="border p-2 w-full rounded focus:ring-2 focus:ring-blue-500 outline-none"
              />
              </div>

              <div class="mb-4">
              <label class="block text-gray-700 font-bold mb-1">內容</label>
              <textarea
                  v-model="newDiscussion.content"
                  placeholder="請輸入此討論區的說明或規則..."
                  class="border p-2 w-full rounded h-32 focus:ring-2 focus:ring-blue-500 outline-none"
              ></textarea>
              </div>

              <div class="mb-4">
                <label class="block text-gray-700 font-bold mb-1">上傳 PDF 附件 (選填)</label>
                <input
                  type="file"
                  accept=".pdf"
                  ref="fileInputRef"
                  @change="handleFileChange"
                  class="border p-2 w-full rounded block w-full text-sm text-gray-500 file:mr-3 file:py-2 file:px-3 file:rounded file:border-0 file:text-sm file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100 cursor-pointer"
                />
              </div>

              <div class="mb-4">
                <SensitiveFileToggle
                  v-model="newDiscussion.containsSensitiveData"
                  name="discussion-create-sensitive"
                  label="此討論主題（含標題、內容與附件）是否包含敏感資料？"
                />
              </div>

              <div v-if="['teacher', 'ta'].includes(user.role)" class="space-y-3">
                <div>
                  <label class="block text-gray-700 font-bold mb-1">AI Prompt</label>
                  <textarea
                      v-model="newDiscussion.ai_prompt"
                      placeholder="請輸入此討論區AI助手的提示詞..."
                      class="border p-2 w-full rounded h-32 focus:ring-2 focus:ring-blue-500 outline-none"
                  ></textarea>
                </div>
                <label class="flex items-start gap-2 text-xs text-gray-700">
                  <input v-model="newDiscussion.deidentifyClassmates" type="checkbox" class="mt-0.5" />
                  <span>
                    去識別化同課程同學姓名與學號（AI 上雲）
                    <span class="block text-gray-500">開啟後，此討論主題觸發雲端 AI 回覆時，會一併匿名化本課程修課同學的姓名與學號。</span>
                  </span>
                </label>
              </div>
            </div>

            <div class="px-6 py-3 border-t flex justify-end gap-2 shrink-0">
              <button @click="showAddModal = false" class="px-4 py-2 border rounded hover:bg-gray-50 transition">
                  取消
              </button>
              <button 
                  @click="createDiscussion" 
                  class="px-4 py-2 bg-[#337ab7] text-white rounded hover:bg-[#285e8e] transition font-bold"
              >
                  確認建立
              </button>
            </div>
        </div>
      </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import api from '@/api/client.js'
import { useRoute, useRouter } from 'vue-router'
import SensitiveFileToggle from '@/components/SensitiveFileToggle.vue'

const route = useRoute()
const router = useRouter()

const courseCode = route.params.id

// 狀態管理
const discussions = ref([])
const showAddModal = ref(false)
const user = ref({
  user_id: '',
  role: '',
  name: ''
})
const fileInputRef = ref(null)

const newDiscussion = ref({
  title: '',
  content: '',
  ai_prompt: '',
  file: null,
  containsSensitiveData: null,
  deidentifyClassmates: false
})

const handleFileChange = (event) => {
  const file = event.target.files[0]
  if (file) {
    if (file.type !== 'application/pdf') {
      alert('請上傳 PDF 格式的檔案')
      event.target.value = '' // 清除不合法的檔案
      newDiscussion.value.file = null
      return
    }
    newDiscussion.value.file = file
  } else {
    newDiscussion.value.file = null
  }
}

// 取得使用者資訊
const loadUser = async () => {
  const stored = localStorage.getItem("user")
  if (!stored) {
    router.push('/')
    return
  }
  user.value.user_id = stored

  try {
    const res = await api.get('/api/auth/me')
    user.value.role = res.data.role
    if (res.data.user) {
      user.value.name = res.data.user.name
    }
  } catch (err) {
    console.error('取得使用者資訊失敗', err)
  }
}

// 取得討論列表
const fetchDiscussions = async () => {
  try {
    const res = await api.get(`/api/courses/${courseCode}/discussions`)
    discussions.value = res.data
  } catch (err) {
    console.error("載入討論區失敗", err)
  }
}

// 建立討論主題
const createDiscussion = async () => {
  if (!newDiscussion.value.title.trim()) {
    alert('請填寫標題')
    return
  }
  if (newDiscussion.value.containsSensitiveData === null) {
    alert('請先選擇此討論主題（含標題、內容與附件）是否包含敏感資料（是或否）')
    return
  }

  try {
    const formData = new FormData()
    formData.append('course_code', courseCode)
    formData.append('title', newDiscussion.value.title)
    formData.append('content', newDiscussion.value.content)
    formData.append('ai_prompt', newDiscussion.value.ai_prompt)
    formData.append('containsSensitiveData', String(Boolean(newDiscussion.value.containsSensitiveData)))
    if (['teacher', 'ta'].includes(user.value.role)) {
      formData.append('deidentifyClassmates', String(Boolean(newDiscussion.value.deidentifyClassmates)))
    }

    if (newDiscussion.value.file) {
      formData.append('file', newDiscussion.value.file)
    }

    await api.post(`/api/courses/${courseCode}/discussions`, formData, {
      headers: {
        'Content-Type': 'multipart/form-data'
      }
    })

    alert('討論主題建立成功')
    showAddModal.value = false

    newDiscussion.value.title = ''
    newDiscussion.value.content = ''
    newDiscussion.value.ai_prompt = ''
    newDiscussion.value.file = null
    newDiscussion.value.containsSensitiveData = null
    newDiscussion.value.deidentifyClassmates = false
    if (fileInputRef.value) {
      fileInputRef.value.value = ''
    }

    fetchDiscussions()
  } catch (err) {
    console.error('建立討論主題失敗', err)
    alert('建立失敗，請稍後再試')
  }
}

//刪除
const deleteDiscussion = async (id) => {
  if (!confirm('確定要刪除這個討論嗎？')) return

  try {
    await api.delete(`/api/discussions/${id}`)

    alert('刪除成功')
    fetchDiscussions()
  } catch (err) {
    console.error('刪除失敗', err)
    alert('刪除失敗')
  }
}

// 格式化日期
const formatDate = (dateStr) => {
  if (!dateStr) return ''
  const date = new Date(dateStr)
  return `${date.getFullYear()}.${(date.getMonth() + 1).toString().padStart(2, '0')}.${date.getDate().toString().padStart(2, '0')}`
}

const goToDetail = (id) => {
  router.push(`/course/${courseCode}/discussion/${id}`)
}

onMounted(async () => {
  await loadUser()
  fetchDiscussions()
})
</script>