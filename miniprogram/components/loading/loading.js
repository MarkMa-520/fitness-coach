// components/loading/loading.js
Component({
  properties: {
    visible: {
      type: Boolean,
      value: false
    },
    text: {
      type: String,
      value: '加载中...'
    },
    fullscreen: {
      type: Boolean,
      value: false
    }
  }
})
