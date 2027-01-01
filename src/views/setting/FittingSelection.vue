<script setup lang="ts" generic="T extends { value: string; title: string }">
import { useResizeObserver } from '@vueuse/core'

/** 按控件的实际宽度显示可容纳的选项，其余以数量呈现。 */
const props = defineProps<{ items: T[] }>()
const container = ref<HTMLElement>()
function measure() {
  const el = container.value
  if (!el?.clientWidth) return
  const items = Array.from(el.querySelectorAll<HTMLElement>('.choice'))
  const count = el.querySelector<HTMLElement>('.remaining')!
  for (const item of items) item.hidden = false
  count.hidden = true
  let size = items.length
  while (
    size > 1 &&
    items.slice(0, size).reduce((width, item) => width + item.scrollWidth + 5, count.hidden ? -5 : count.offsetWidth) >
      el.clientWidth
  ) {
    items[--size].hidden = true
    count.hidden = false
    count.textContent = '+' + (items.length - size)
  }
}
useResizeObserver(container, measure)
watch(() => props.items, measure, { flush: 'post' })
</script>
<template>
  <span ref="container" class="choices" :title="items.map(item => item.title).join('、')">
    <span v-for="item in items" :key="item.value" class="choice"
      ><slot :item="item">{{ item.title }}</slot></span
    >
    <span class="remaining" hidden></span>
  </span>
</template>
<style scoped>
.choices {
  display: flex;
  align-items: center;
  white-space: nowrap;
  overflow: hidden;
  gap: 5px;
  inline-size: 100%;
}
.choice {
  flex: none;
}
.choice:first-child {
  flex-shrink: 1;
  overflow: hidden;
  text-overflow: ellipsis;
}
.remaining {
  flex: none;
  color: var(--mp-primary-fg);
  font-size: var(--mp-text-caption);
}
</style>
