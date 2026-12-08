<template>
  <UModal
    v-model:open="isOpen"
    :title="willDisable ? $t('admin.status_modal.disable_title') : $t('admin.status_modal.enable_title')"
  >
    <template #body>
      <div class="space-y-3">
        <p class="text-sm text-highlighted font-medium">
          {{ staff?.name || staff?.email }}
          <span v-if="staff?.name" class="text-muted font-normal">({{ staff?.email }})</span>
        </p>
        <p class="text-sm text-muted leading-relaxed">
          {{ willDisable ? $t('admin.status_modal.disable_description') : $t('admin.status_modal.enable_description') }}
        </p>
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
          id="admin-staff-status-confirm-btn"
          :color="willDisable ? 'error' : 'success'"
          :loading="saving"
          @click="emit('confirm')"
        >
          {{ willDisable ? $t('admin.actions.disable') : $t('admin.actions.enable') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { StaffRow } from './AdminStaffModal.vue'

const props = defineProps<{
  open: boolean
  staff: StaffRow | null
  saving: boolean
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  'confirm': []
}>()

const isOpen = computed({
  get: () => props.open,
  set: val => emit('update:open', val),
})

const willDisable = computed(() => props.staff?.status !== 'disabled')
</script>
