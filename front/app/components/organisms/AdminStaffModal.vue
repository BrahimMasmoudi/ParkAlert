<template>
  <UModal
    v-model:open="isOpen"
    :title="isEdit ? $t('admin.modal.edit_title') : $t('admin.modal.add_title')"
  >
    <template #body>
      <div class="space-y-4">
        <UFormField
          :label="$t('admin.modal.email_label')"
          :help="isEdit ? undefined : $t('admin.modal.email_help')"
          required
        >
          <div class="relative">
            <UInput
              id="admin-staff-email-input"
              v-model="email"
              type="email"
              autocomplete="off"
              :loading="searching"
              :disabled="isEdit || saving"
              :placeholder="$t('admin.modal.email_placeholder')"
              class="w-full"
              @focus="showSuggestions = true"
              @blur="onEmailBlur"
            />

            <div
              v-if="!isEdit && showSuggestions && suggestions.length > 0"
              class="absolute z-20 mt-1 w-full rounded-xl border border-default bg-elevated shadow-lg max-h-52 overflow-y-auto divide-y divide-default"
            >
              <button
                v-for="item in suggestions"
                :key="item.uid"
                type="button"
                class="w-full text-start px-3 py-2.5 hover:bg-muted/40 transition-colors flex items-center justify-between gap-2"
                @mousedown.prevent="selectSuggestion(item)"
              >
                <div class="min-w-0">
                  <p class="text-sm font-medium text-highlighted truncate">
                    {{ item.name || item.email }}
                  </p>
                  <p v-if="item.name" class="text-xs text-muted truncate">
                    {{ item.email }}
                  </p>
                </div>
                <UBadge
                  v-if="item.status === 'disabled'"
                  color="error"
                  variant="subtle"
                  size="xs"
                >
                  {{ $t('admin.status.disabled') }}
                </UBadge>
              </button>
            </div>
          </div>
        </UFormField>

        <UFormField
          :label="$t('admin.modal.role_label')"
          required
        >
          <USelect
            id="admin-staff-role-select"
            v-model="selectedRole"
            :items="roleOptions"
            :disabled="saving"
            class="w-full"
          />
        </UFormField>

        <div
          v-if="selectedRole === 'owner'"
          class="p-3 rounded-lg bg-warning/10 border border-warning/25 text-xs text-warning flex items-start gap-2"
        >
          <UIcon name="lucide:alert-triangle" class="w-4 h-4 shrink-0 mt-0.5" />
          <p class="leading-relaxed">
            {{ isPending ? $t('admin.modal.cancel_invite_notice') : $t('admin.modal.revoke_notice') }}
          </p>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-end gap-2 w-full">
        <UButton
          color="neutral"
          variant="ghost"
          :disabled="saving"
          @click="isOpen = false"
        >
          {{ $t('common.cancel') }}
        </UButton>
        <UButton
          id="admin-staff-save-btn"
          :color="selectedRole === 'owner' ? 'warning' : 'primary'"
          :loading="saving"
          :disabled="!email.trim()"
          @click="submit"
        >
          {{ isEdit ? $t('common.save') : $t('admin.modal.add_confirm') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { httpsCallable } from 'firebase/functions'

export interface StaffRow {
  uid: string | null
  email: string
  name: string | null
  roles: string[]
  status: 'active' | 'disabled' | 'pending'
  createdAt: string | null
}

interface UserSuggestion {
  uid: string
  email: string
  name: string | null
  status: 'active' | 'disabled'
}

const props = defineProps<{
  open: boolean
  staff: StaffRow | null
  saving: boolean
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  'submit': [payload: { email: string, role: 'agent' | 'police' | 'owner' }]
}>()

const { t } = useI18n()

const isOpen = computed({
  get: () => props.open,
  set: val => emit('update:open', val),
})

const isEdit = computed(() => Boolean(props.staff))
const isPending = computed(() => props.staff?.status === 'pending')

const email = ref('')
const selectedRole = ref<'agent' | 'police' | 'owner'>('agent')
const suggestions = ref<UserSuggestion[]>([])
const searching = ref(false)
const showSuggestions = ref(false)
let searchTimer: ReturnType<typeof setTimeout> | null = null

const roleOptions = computed(() => {
  const base = [
    { label: t('roles.agent'), value: 'agent' as const },
    { label: t('roles.police'), value: 'police' as const },
  ]
  if (isEdit.value) {
    base.push({
      label: isPending.value ? t('admin.modal.cancel_invite') : t('admin.modal.revoke_to_owner'),
      value: 'owner' as const,
    })
  }
  return base
})

watch(
  () => [props.open, props.staff] as const,
  ([open, staff]) => {
    if (!open) {
      suggestions.value = []
      showSuggestions.value = false
      return
    }
    if (staff) {
      email.value = staff.email
      selectedRole.value = staff.roles.includes('police') ? 'police' : 'agent'
    }
    else {
      email.value = ''
      selectedRole.value = 'agent'
    }
  },
  { immediate: true },
)

watch(email, (value) => {
  if (isEdit.value || !props.open) return
  if (searchTimer) clearTimeout(searchTimer)

  const trimmed = value.trim()
  if (trimmed.length < 2) {
    suggestions.value = []
    return
  }

  searchTimer = setTimeout(async () => {
    searching.value = true
    try {
      const { $functions } = useNuxtApp()
      const res = await httpsCallable($functions, 'searchUsers')({ query: trimmed, limit: 8 })
      suggestions.value = (res.data as { items: UserSuggestion[] }).items ?? []
    }
    catch {
      suggestions.value = []
    }
    finally {
      searching.value = false
    }
  }, 250)
})

function selectSuggestion(item: UserSuggestion) {
  email.value = item.email
  showSuggestions.value = false
}

function onEmailBlur() {
  setTimeout(() => {
    showSuggestions.value = false
  }, 150)
}

function submit() {
  const trimmed = email.value.trim()
  if (!trimmed) return
  emit('submit', { email: trimmed, role: selectedRole.value })
}
</script>
