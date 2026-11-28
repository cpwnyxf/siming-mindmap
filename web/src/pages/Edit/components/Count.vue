<template>
  <div class="countContainer" :class="{ isDark: isDark }">
    <div class="viewSwitch">
      <button
        class="switchBtn"
        :class="{ active: !isOutlineEdit }"
        @click="setIsOutlineEdit(false)"
      >
        导图
      </button>
      <button
        class="switchBtn"
        :class="{ active: isOutlineEdit }"
        @click="setIsOutlineEdit(true)"
      >
        大纲
      </button>
    </div>
    <span class="divider"></span>
    <div class="item">
      <span class="value">{{ num }}</span>
      <span class="name">节点</span>
    </div>
    <div class="item">
      <span class="value">{{ words }}</span>
      <span class="name">字</span>
    </div>
  </div>
</template>

<script>
import { mapState, mapMutations } from 'vuex'

const domParser = typeof DOMParser !== 'undefined' ? new DOMParser() : null
export default {
  props: {
    mindMap: {
      type: Object
    }
  },
  data() {
    return {
      textStr: '',
      words: 0,
      num: 0
    }
  },
  computed: {
    ...mapState({
      isDark: state => state.localConfig.isDark,
      isOutlineEdit: state => state.isOutlineEdit
    })
  },
  created() {
    this.$bus.$on('data_change', this.onDataChange)
    if (this.mindMap) {
      this.onDataChange(this.mindMap.getData())
    }
  },
  beforeDestroy() {
    this.$bus.$off('data_change', this.onDataChange)
  },
  methods: {
    ...mapMutations(['setIsOutlineEdit']),

    onDataChange(data) {
      this.textStr = ''
      this.words = 0
      this.num = 0
      this.walk(data)
      if (domParser) {
        const doc = domParser.parseFromString(this.textStr, 'text/html')
        this.words = (doc.body && doc.body.textContent ? doc.body.textContent : '').length
      } else {
        this.words = this.textStr.replace(/<[^>]+>/g, '').length
      }
    },

    walk(data) {
      if (!data) return
      this.num++
      this.textStr += String(data.data.text) || ''
      if (data.children && data.children.length > 0) {
        data.children.forEach(item => {
          this.walk(item)
        })
      }
    }
  }
}
</script>

<style lang="less" scoped>
.countContainer {
  padding: 4px 10px 4px 4px;
  position: fixed;
  left: 16px;
  bottom: 16px;
  background: rgba(255, 255, 255, 0.92);
  backdrop-filter: blur(12px);
  border: 1px solid rgba(15, 23, 42, 0.08);
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.06);
  border-radius: 10px;
  height: 34px;
  font-size: 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  z-index: 200;

  .viewSwitch {
    display: flex;
    background: #f1f5f9;
    padding: 2px;
    border-radius: 7px;

    .switchBtn {
      border: none;
      background: transparent;
      color: #475569;
      font-size: 12px;
      padding: 3px 10px;
      border-radius: 5px;
      cursor: pointer;
      transition: all 0.12s;

      &.active {
        background: #ffffff;
        color: #0f172a;
        font-weight: 600;
        box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
      }
    }
  }

  .divider {
    width: 1px;
    height: 14px;
    background: #e2e8f0;
  }

  &.isDark {
    background: rgba(38, 42, 46, 0.92);
    border-color: hsla(0, 0%, 100%, 0.1);

    .viewSwitch {
      background: #1c1f23;

      .switchBtn {
        color: hsla(0, 0%, 100%, 0.6);

        &.active {
          background: #363b3f;
          color: #ffffff;
        }
      }
    }

    .divider {
      background: hsla(0, 0%, 100%, 0.12);
    }

    .item {
      color: hsla(0, 0%, 100%, 0.65);
    }
  }

  .item {
    color: #64748b;
    display: flex;
    align-items: center;
    gap: 3px;

    .value {
      font-weight: 600;
      color: inherit;
    }
  }
}
</style>
