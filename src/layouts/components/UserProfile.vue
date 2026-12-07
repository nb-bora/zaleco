<template>
  <VAvatar
    class="cursor-pointer"
    color="primary"
    variant="tonal"
  >
    <VIcon icon="ri-user-line" />

    <VMenu
      activator="parent"
      width="230"
      location="bottom end"
      offset="14px"
    >
      <VList>
        <VListItem to="/login">
          <template #prepend>
            <VIcon
              class="me-2"
              icon="ri-logout-box-r-line"
              size="22"
            />
          </template>

          <VListItemTitle>Déconnexion</VListItemTitle>
        </VListItem>
      </VList>
    </VMenu>
  </VAvatar>
</template>
