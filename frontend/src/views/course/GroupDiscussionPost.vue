<template>
  <article>
    <header class="flex flex-wrap items-center gap-2 mb-2">
      <strong class="text-sm text-gray-800">{{ post.authorName }}</strong>
      <span class="text-xs text-gray-400">{{ new Date(post.createdAt).toLocaleString() }}</span>
      <button
        v-if="!post.isDeleted && (isStaff || post.studentId === username)"
        type="button"
        class="ml-auto text-xs font-bold text-red-600 hover:underline"
        @click="$emit('delete', post)"
      >
        刪除
      </button>
    </header>
    <div v-if="post.isDeleted" class="rounded bg-gray-50 border border-dashed px-3 py-2 text-sm text-gray-500">
      <p>此留言已刪除</p>
      <p v-if="post.deletedByName || post.deletedBy || post.deletedAt" class="mt-1 text-xs">
        刪除記錄：{{ post.deletedByName || post.deletedBy || '未知使用者' }}
        <span v-if="post.deletedAt">・{{ new Date(post.deletedAt).toLocaleString() }}</span>
      </p>
      <div v-if="canReviewDeleted" class="mt-2 flex flex-wrap gap-3">
        <button
          type="button"
          class="text-xs font-bold text-[#337ab7] hover:underline disabled:opacity-50"
          :disabled="deletedContentLoadingId === post.id"
          @click="toggleDeletedContent"
        >
          {{ deletedContentLoadingId === post.id
            ? '讀取中...'
            : showDeletedContent ? '隱藏原留言' : '查看原留言' }}
        </button>
        <button
          v-if="canRestoreDeleted"
          type="button"
          class="text-xs font-bold text-green-700 hover:underline disabled:opacity-50"
          :disabled="restoring"
          @click="restore"
        >
          {{ restoring ? '復原中...' : '復原留言' }}
        </button>
      </div>
      <p
        v-if="showDeletedContent"
        class="mt-2 rounded border bg-white px-3 py-2 text-gray-700 whitespace-pre-wrap break-words"
      >
        {{ deletedContent || '（此留言沒有文字內容，可能只有附件）' }}
      </p>
    </div>
    <p v-else class="text-gray-700 whitespace-pre-wrap break-words">{{ post.content }}</p>
    <button
      v-if="!post.isDeleted && post.attachmentFileName"
      type="button"
      class="mt-2 inline-flex items-center gap-1 text-sm font-bold text-[#337ab7] hover:underline disabled:opacity-50"
      :disabled="downloading"
      @click="downloadAttachment"
    >
      {{ downloading ? '下載中...' : `下載附件：${post.attachmentFileName}` }}
    </button>

    <form v-if="!post.isDeleted" class="mt-3 flex flex-wrap items-center gap-2" @submit.prevent="reply">
      <input
        v-model="replyText"
        maxlength="10000"
        class="min-w-0 flex-1 border rounded px-3 py-2 text-sm"
        placeholder="回覆留言（可只附加 PDF）..."
      />
      <label class="flex items-center gap-1 text-xs text-gray-500">
        <span>附加 PDF</span>
        <input
          ref="replyFileInput"
          type="file"
          accept=".pdf,application/pdf"
          class="max-w-[190px]"
          @change="selectReplyAttachment"
        />
      </label>
      <button
        type="submit"
        class="text-sm font-bold text-[#337ab7] hover:underline disabled:opacity-50"
        :disabled="posting"
      >
        回覆
      </button>
    </form>
    <p v-if="!post.isDeleted && replyAttachment" class="mb-2 text-xs text-gray-500">
      已選擇：{{ replyAttachment.name }}
    </p>
    <SensitiveFileToggle
      v-if="!post.isDeleted && (replyText.trim() || replyAttachment)"
      v-model="replyContainsSensitive"
      compact
      :disabled="posting"
      :name="`group-reply-sensitive-${post.id}`"
      label="此則回覆（含內文與附件）是否包含敏感資料？"
    />

    <ul v-if="post.children.length" class="mt-3 ml-3 pl-4 border-l-2 border-gray-200 space-y-3">
      <li v-for="child in post.children" :key="child.id">
        <GroupDiscussionPost
          :post="child"
          :username="username"
          :is-staff="isStaff"
          :posting="posting"
          :on-reply="onReply"
          :deleted-contents="deletedContents"
          :deleted-content-loading-id="deletedContentLoadingId"
          :on-view-deleted-content="onViewDeletedContent"
          :on-restore="onRestore"
          @delete="(item) => $emit('delete', item)"
        />
      </li>
    </ul>
  </article>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { downloadFile } from '@/utils/files.js'
import SensitiveFileToggle from '@/components/SensitiveFileToggle.vue'

defineOptions({ name: 'GroupDiscussionPost' })

const props = defineProps({
  post: { type: Object, required: true },
  username: { type: String, default: '' },
  isStaff: { type: Boolean, default: false },
  posting: { type: Boolean, default: false },
  onReply: { type: Function, required: true },
  deletedContents: { type: Object, required: true },
  deletedContentLoadingId: { type: [Number, String], default: null },
  onViewDeletedContent: { type: Function, required: true },
  onRestore: { type: Function, required: true },
})

const emit = defineEmits(['delete'])
const replyText = ref('')
const replyAttachment = ref(null)
const replyContainsSensitive = ref(null)
const replyFileInput = ref(null)
const downloading = ref(false)
const restoring = ref(false)
const showDeletedContent = ref(false)
const route = useRoute()
const canReviewDeleted = props.isStaff || props.post.studentId === props.username
const canRestoreDeleted = computed(() => (
  props.isStaff
  || (
    props.post.studentId === props.username
    && props.post.deletedBy === props.post.studentId
  )
))
const deletedContent = computed(() => props.deletedContents[props.post.id])

const toggleDeletedContent = async () => {
  if (showDeletedContent.value) {
    showDeletedContent.value = false
    return
  }
  const isLoaded = Object.prototype.hasOwnProperty.call(
    props.deletedContents,
    props.post.id,
  )
  if (!isLoaded && !(await props.onViewDeletedContent(props.post))) return
  showDeletedContent.value = true
}

const restore = async () => {
  restoring.value = true
  try {
    await props.onRestore(props.post)
  } finally {
    restoring.value = false
  }
}

const selectReplyAttachment = (event) => {
  const file = event.target.files?.[0] || null
  if (file && (file.type !== 'application/pdf' || !file.name.toLowerCase().endsWith('.pdf'))) {
    alert('只允許上傳 PDF 檔案')
    event.target.value = ''
    replyAttachment.value = null
    return
  }
  replyAttachment.value = file
}

const reply = async () => {
  const content = replyText.value.trim()
  if (!content && !replyAttachment.value) {
    alert('請輸入回覆或選擇 PDF 附件')
    return
  }
  if (replyContainsSensitive.value === null) {
    alert('請先選擇此則回覆（含內文與附件）是否包含敏感資料（是或否）')
    return
  }
  const submitted = await props.onReply(
    props.post.id,
    content,
    replyAttachment.value,
    replyContainsSensitive.value,
  )
  if (submitted) {
    replyText.value = ''
    replyAttachment.value = null
    replyContainsSensitive.value = null
    if (replyFileInput.value) replyFileInput.value.value = ''
  }
}

const downloadAttachment = async () => {
  downloading.value = true
  try {
    await downloadFile(
      `/api/courses/${route.params.id}/groups/${route.params.groupId}/discussion/attachments/${props.post.id}/download`,
      props.post.attachmentFileName,
    )
  } catch (error) {
    alert(error.response?.data?.message || error.message || '下載附件失敗')
  } finally {
    downloading.value = false
  }
}
</script>
