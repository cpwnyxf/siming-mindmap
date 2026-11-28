<template>
  <div
    class="sidebarContainer"
    @click.stop
    :class="{ show: show, isDark: isDark }"
    :style="{ zIndex: zIndex }"
  >
    <div class="xmindInspectorTabs" v-if="isFormatTab">
      <button
        v-for="tab in formatTabs"
        :key="tab.value"
        class="xmindTabBtn"
        :class="{ active: activeSidebar === tab.value }"
        @click="setActiveSidebar(tab.value)"
      >
        {{ tab.label }}
      </button>
    </div>
    <span class="closeBtn el-icon-close" @click="close"></span>
    <div class="sidebarHeader" v-if="title && !isFormatTab">
      {{ title }}
    </div>
    <div class="sidebarContent customScrollbar" ref="sidebarContent">
      <slot></slot>
    </div>
  </div>
</template>

<script>
import { store } from '@/config'
import { mapState, mapMutations } from 'vuex'

const FORMAT_TABS = [
  { value: 'nodeStyle', label: '样式' },
  { value: 'baseStyle', label: '画布' },
  { value: 'theme', label: '主题' },
  { value: 'structure', label: '结构' },
  { value: 'setting', label: '偏好' }
]

// 侧边栏容器（XMind 风格右侧停靠格式面板）
export default {
  props: {
    title: {
      type: String,
      default: ''
    }
  },
  data() {
    return {
      show: false,
      zIndex: 0,
      formatTabs: FORMAT_TABS
    }
  },
  computed: {
    ...mapState({
      isDark: state => state.localConfig.isDark,
      activeSidebar: state => state.activeSidebar
    }),
    isFormatTab() {
      return FORMAT_TABS.some(t => t.value === this.activeSidebar)
    }
  },
  watch: {
    show(val, oldVal) {
      if (val && !oldVal) {
        this.zIndex = store.sidebarZIndex++
      }
    }
  },
  created() {
    this.$bus.$on('closeSideBar', this.handleCloseSidebar)
  },
  beforeDestroy() {
    this.$bus.$off('closeSideBar', this.handleCloseSidebar)
  },
  methods: {
    ...mapMutations(['setActiveSidebar']),

    handleCloseSidebar() {
      this.close()
    },

    close() {
      this.show = false
      this.setActiveSidebar(null)
    },

    getEl() {
      return this.$refs.sidebarContent
    }
  }
}
</script>

<style lang="less" scoped>
.sidebarContainer {
  position: fixed;
  right: -300px;
  top: 84px;
  bottom: 0;
  width: 296px;
  background-color: #ffffff;
  border-left: 1px solid #e5e7eb;
  box-shadow: -4px 0 18px rgba(15, 23, 42, 0.05);
  display: flex;
  flex-direction: column;
  transition: right 0.2s ease;

  .xmindInspectorTabs {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 8px 34px 8px 10px;
    border-bottom: 1px solid #e5e7eb;
    background: #fafafa;
    flex-shrink: 0;

    .xmindTabBtn {
      flex: 1;
      border: none;
      background: transparent;
      color: #475569;
      font-size: 12px;
      padding: 5px 4px;
      border-radius: 6px;
      cursor: pointer;
      transition: all 0.12s;

      &:hover {
        background: #eef2f7;
        color: #0f172a;
      }

      &.active {
        background: #ffffff;
        color: #2563eb;
        font-weight: 600;
        box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
      }
    }
  }

  &.isDark {
    background-color: #262a2e;
    border-left-color: hsla(0, 0%, 100%, 0.1);

    .xmindInspectorTabs {
      background: #1f2327;
      border-bottom-color: hsla(0, 0%, 100%, 0.08);

      .xmindTabBtn {
        color: hsla(0, 0%, 100%, 0.65);

        &.active {
          background: #33393f;
          color: #60a5fa;
        }
      }
    }

    .sidebarHeader {
      border-bottom-color: hsla(0, 0%, 100%, 0.1);
      color: #fff;
    }

    .closeBtn {
      color: #fff;
    }
  }

  &.show {
    right: 0;
  }

  .closeBtn {
    position: absolute;
    right: 10px;
    top: 11px;
    font-size: 16px;
    color: #64748b;
    cursor: pointer;
    z-index: 2;
  }

  .sidebarHeader {
    width: 100%;
    height: 44px;
    border-bottom: 1px solid #e8e8e8;
    display: flex;
    justify-content: center;
    align-items: center;
    flex-grow: 0;
    flex-shrink: 0;
  }

  .sidebarContent {
    width: 100%;
    height: 100%;
    overflow: auto;
  }
}
</style>
