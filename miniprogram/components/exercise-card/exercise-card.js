// components/exercise-card/exercise-card.js
Component({
  properties: {
    exercise: {
      type: Object,
      value: {}
    },
    showActions: {
      type: Boolean,
      value: false
    },
    mode: {
      type: String,
      value: 'display' // 'display' | 'edit' | 'select'
    }
  },

  methods: {
    onTap() {
      this.triggerEvent('tap', { exercise: this.data.exercise })
    },

    onEdit(e) {
      e.stopPropagation()
      this.triggerEvent('edit', { exercise: this.data.exercise })
    },

    onDelete(e) {
      e.stopPropagation()
      this.triggerEvent('delete', { exercise: this.data.exercise })
    },

    onMoveUp(e) {
      e.stopPropagation()
      this.triggerEvent('moveup', { exercise: this.data.exercise })
    },

    onMoveDown(e) {
      e.stopPropagation()
      this.triggerEvent('movedown', { exercise: this.data.exercise })
    }
  }
})
