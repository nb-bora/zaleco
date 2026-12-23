<script setup lang="ts">
import { mdiFolder, mdiFileWord, mdiFileExcel, mdiFilePowerpoint, mdiFilePdfBox, mdiFileImage, mdiFileMusic, mdiFileVideo, mdiFileDocumentOutline, mdiFolderZip, mdiFileOutline } from '@mdi/js'
import { driveType, type DriveType } from '../../../shared/utils/drive'

const props = withDefaults(defineProps<{ item: { kind: string, name: string, mime?: string | null }, size?: number }>(), { size: 24 })
const ICONS: Record<DriveType, [icon: string, color: string, label: string]> = {
  folder: [mdiFolder, 'var(--zk-drive-folder)', 'Dossier'], word: [mdiFileWord, '#2b6fd6', 'Document'], excel: [mdiFileExcel, '#1d8a4e', 'Classeur'], powerpoint: [mdiFilePowerpoint, '#d2572b', 'Présentation'],
  pdf: [mdiFilePdfBox, '#d23b3b', 'PDF'], image: [mdiFileImage, '#8a5cc2', 'Image'], audio: [mdiFileMusic, '#b7791f', 'Audio'], video: [mdiFileVideo, '#b23a6b', 'Vidéo'],
  text: [mdiFileDocumentOutline, '#5f7285', 'Texte'], archive: [mdiFolderZip, '#8a6d3b', 'Archive'], other: [mdiFileOutline, '#6b7c85', 'Fichier'],
}
const i = computed(() => ICONS[driveType(props.item)])
</script>

<template><v-icon :icon="i[0]" :size="size" :style="{ color: i[1] }" :aria-label="i[2]" role="img" class="zk-di" /></template>

<style scoped>.zk-di { --zk-drive-folder: rgb(var(--v-theme-primary)); flex: none; }</style>
