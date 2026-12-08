<template>
  <div class="space-y-6">
    <!-- Top Header & Primary CTA -->
    <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
      <div>
        <h1 class="text-2xl font-bold text-highlighted tracking-tight">
          {{ $t('admin.title') }}
        </h1>
        <p class="text-sm text-muted mt-1">
          {{ $t('admin.subtitle') }}
        </p>
      </div>
      <div class="flex items-center gap-2">
        <UButton
          id="admin-refresh-btn"
          icon="lucide:refresh-cw"
          color="neutral"
          variant="outline"
          size="md"
          class="min-h-[44px]"
          :loading="loading"
          @click="fetchStaff"
        >
          {{ $t('common.retry') }}
        </UButton>
        <UButton
          id="admin-add-staff-btn"
          icon="lucide:user-plus"
          color="primary"
          size="md"
          class="min-h-[44px] font-semibold"
          @click="openAddModal"
        >
          {{ $t('admin.add_staff') }}
        </UButton>
      </div>
    </div>

    <!-- Summary Strip -->
    <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
      <div class="p-4 rounded-xl bg-elevated border border-default">
        <p class="text-xs font-medium text-muted uppercase tracking-wider">
          {{ $t('admin.stats.agents') }}
        </p>
        <p class="text-2xl font-bold text-highlighted mt-1 tabular-nums">
          {{ stats.agents }}
        </p>
      </div>
      <div class="p-4 rounded-xl bg-elevated border border-default">
        <p class="text-xs font-medium text-muted uppercase tracking-wider">
          {{ $t('admin.stats.police') }}
        </p>
        <p class="text-2xl font-bold text-highlighted mt-1 tabular-nums">
          {{ stats.police }}
        </p>
      </div>
      <div class="p-4 rounded-xl bg-elevated border border-default">
        <p class="text-xs font-medium text-muted uppercase tracking-wider">
          {{ $t('admin.stats.pending') }}
        </p>
        <p class="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1 tabular-nums">
          {{ stats.pending }}
        </p>
      </div>
      <div class="p-4 rounded-xl bg-elevated border border-default">
        <p class="text-xs font-medium text-muted uppercase tracking-wider">
          {{ $t('admin.stats.disabled') }}
        </p>
        <p class="text-2xl font-bold text-error mt-1 tabular-nums">
          {{ stats.disabled }}
        </p>
      </div>
    </div>

    <!-- Filters & Search -->
    <UCard class="bg-elevated border border-default">
      <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-4">
        <div class="flex flex-wrap items-center gap-1.5">
          <UButton
            v-for="filter in filterOptions"
            :id="`admin-filter-${filter.key}`"
            :key="filter.key"
            size="sm"
            :color="activeFilter === filter.key ? 'primary' : 'neutral'"
            :variant="activeFilter === filter.key ? 'solid' : 'ghost'"
            class="min-h-[36px]"
            @click="activeFilter = filter.key"
          >
            {{ filter.label }}
          </UButton>
        </div>

        <UInput
          id="admin-search-input"
          v-model="searchQuery"
          icon="lucide:search"
          :placeholder="$t('admin.search_placeholder')"
          class="w-full md:w-72"
        />
      </div>

      <!-- Unified Staff Data Table -->
      <UTable
        :data="filteredStaff"
        :columns="columns"
        :loading="loading"
        :empty="$t('admin.empty')"
      >
        <template #email-cell="{ row }">
          <div class="min-w-0">
            <p class="font-medium text-highlighted truncate">
              {{ row.original.name || row.original.email }}
            </p>
            <p v-if="row.original.name" class="text-xs text-muted truncate">
              {{ row.original.email }}
            </p>
          </div>
        </template>

        <template #roles-cell="{ row }">
          <div class="flex flex-wrap gap-1.5">
            <UBadge
              v-for="role in row.original.roles"
              :key="role"
              :color="roleBadgeColor(role)"
              variant="subtle"
              size="sm"
            >
              {{ $t(`roles.${role}`) }}
            </UBadge>
          </div>
        </template>

        <template #status-cell="{ row }">
          <UBadge :color="statusBadgeColor(row.original.status)" variant="subtle" size="sm">
            {{ $t(`admin.status.${row.original.status}`) }}
          </UBadge>
        </template>

        <template #actions-cell="{ row }">
          <div class="flex items-center justify-end gap-1.5">
            <UButton
              :disabled="row.original.status === 'disabled'"
              size="xs"
              color="neutral"
              variant="outline"
              icon="lucide:pencil"
              @click="openEditModal(row.original)"
            >
              {{ $t('common.edit') }}
            </UButton>
            <UButton
              v-if="row.original.uid"
              size="xs"
              :color="row.original.status === 'disabled' ? 'success' : 'error'"
              variant="soft"
              :icon="row.original.status === 'disabled' ? 'lucide:user-check' : 'lucide:user-x'"
              @click="openStatusModal(row.original)"
            >
              {{ row.original.status === 'disabled' ? $t('admin.actions.enable') : $t('admin.actions.disable') }}
            </UButton>
          </div>
        </template>
      </UTable>
    </UCard>

    <OrganismsAdminStaffModal
      v-model:open="staffModalOpen"
      :staff="selectedStaff"
      :saving="mutating"
      @submit="handleUpsertStaff"
    />

    <OrganismsAdminStaffStatusModal
      v-model:open="statusModalOpen"
      :staff="selectedStaff"
      :saving="mutating"
      @confirm="handleToggleStatus"
    />
  </div>
</template>

<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import { httpsCallable } from 'firebase/functions'
import type { StaffRow } from '~/components/organisms/AdminStaffModal.vue'

definePageMeta({
  role: 'admin',
  title: 'admin.title',
})

type FilterKey = 'all' | 'agent' | 'police' | 'pending' | 'disabled'

const { t } = useI18n()
const toast = useToast()

const staffList = ref<StaffRow[]>([])
const loading = ref(false)
const mutating = ref(false)
const activeFilter = ref<FilterKey>('all')
const searchQuery = ref('')

const staffModalOpen = ref(false)
const statusModalOpen = ref(false)
const selectedStaff = ref<StaffRow | null>(null)

const filterOptions = computed<Array<{ key: FilterKey, label: string }>>(() => [
  { key: 'all', label: t('admin.filters.all') },
  { key: 'agent', label: t('roles.agent') },
  { key: 'police', label: t('roles.police') },
  { key: 'pending', label: t('admin.status.pending') },
  { key: 'disabled', label: t('admin.status.disabled') },
])

const columns = computed<TableColumn<StaffRow>[]>(() => [
  { accessorKey: 'email', header: t('admin.columns.staff') },
  { accessorKey: 'roles', header: t('admin.columns.roles') },
  { accessorKey: 'status', header: t('admin.columns.status') },
  { id: 'actions', header: t('admin.columns.actions') },
])

const stats = computed(() => ({
  agents: staffList.value.filter(s => s.roles.includes('agent')).length,
  police: staffList.value.filter(s => s.roles.includes('police')).length,
  pending: staffList.value.filter(s => s.status === 'pending').length,
  disabled: staffList.value.filter(s => s.status === 'disabled').length,
}))

const filteredStaff = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  return staffList.value.filter((row) => {
    if (activeFilter.value === 'agent' && !row.roles.includes('agent')) return false
    if (activeFilter.value === 'police' && !row.roles.includes('police')) return false
    if (activeFilter.value === 'pending' && row.status !== 'pending') return false
    if (activeFilter.value === 'disabled' && row.status !== 'disabled') return false
    if (!q) return true
    return row.email.toLowerCase().includes(q) || (row.name?.toLowerCase().includes(q) ?? false)
  })
})

function roleBadgeColor(role: string) {
  if (role === 'police') return 'info'
  if (role === 'agent') return 'warning'
  return 'neutral'
}

function statusBadgeColor(status: StaffRow['status']) {
  if (status === 'active') return 'success'
  if (status === 'pending') return 'warning'
  return 'error'
}

async function fetchStaff() {
  loading.value = true
  try {
    const { $functions } = useNuxtApp()
    const res = await httpsCallable($functions, 'listStaffUsers')({})
    staffList.value = (res.data as { items: StaffRow[] }).items ?? []
  }
  catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Failed to load staff list'
    toast.add({ title: t('admin.errors.load_failed'), description: msg, color: 'error' })
  }
  finally {
    loading.value = false
  }
}

function openAddModal() {
  selectedStaff.value = null
  staffModalOpen.value = true
}

function openEditModal(staff: StaffRow) {
  selectedStaff.value = staff
  staffModalOpen.value = true
}

function openStatusModal(staff: StaffRow) {
  selectedStaff.value = staff
  statusModalOpen.value = true
}

async function handleUpsertStaff(payload: { email: string, role: 'agent' | 'police' | 'owner' }) {
  mutating.value = true
  try {
    const { $functions } = useNuxtApp()
    await httpsCallable($functions, 'upsertStaffMember')(payload)
    toast.add({ title: t('admin.notifications.saved'), color: 'success' })
    staffModalOpen.value = false
    await fetchStaff()
  }
  catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Failed to save staff member'
    toast.add({ title: t('admin.errors.save_failed'), description: msg, color: 'error' })
  }
  finally {
    mutating.value = false
  }
}

async function handleToggleStatus() {
  if (!selectedStaff.value?.uid) return
  mutating.value = true
  try {
    const { $functions } = useNuxtApp()
    const disabled = selectedStaff.value.status !== 'disabled'
    await httpsCallable($functions, 'setStaffAccountStatus')({
      uid: selectedStaff.value.uid,
      disabled,
    })
    toast.add({
      title: disabled ? t('admin.notifications.disabled') : t('admin.notifications.enabled'),
      color: 'success',
    })
    statusModalOpen.value = false
    await fetchStaff()
  }
  catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Failed to update status'
    toast.add({ title: t('admin.errors.status_failed'), description: msg, color: 'error' })
  }
  finally {
    mutating.value = false
  }
}

onMounted(() => {
  fetchStaff()
})
</script>
