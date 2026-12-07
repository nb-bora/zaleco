<script lang="ts" setup>
import VerticalNavLink from '@layouts/components/VerticalNavLink.vue'
</script>

<template>
  <VerticalNavLink
    :item="{
      title: 'Tableau de bord',
      icon: 'ri-home-smile-line',
      to: '/dashboard',
    }"
  />
</template>
